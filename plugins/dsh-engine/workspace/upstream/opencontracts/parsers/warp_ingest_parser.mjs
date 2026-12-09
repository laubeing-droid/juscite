/**
 * Warp-Ingest PDF parser (REST client) — OpenContracts 机械移植。
 *
 * 来源仓库与版本：OpenContracts（20261206_克隆，MIT）
 * 原文件路径：opencontractserver/pipeline/parsers/warp_ingest_parser.py
 * 改了什么（类型擦除范围）：
 *   - HTTP（multipart/X-API-Key/互斥 OCR 开关）与结果转换按原逻辑逐函数对译（ESM）。
 *   - 类型擦除不搬：Django default_storage 读取（Juscite 侧直接传字节）、
 *     Cloud Run IAM（maybe_add_cloud_run_auth，Juscite 密钥走 ctx.keychain 引用）。
 *   - max_file_size_mb 默认按施工单 A1320 改为沿用现产品 20MiB 上限（原源 200MB）。
 */

import { DocumentParsingError, isTransientHttpStatus, MAX_EXTRACT_BYTES } from './shared.mjs'

// Header Warp-Ingest reads the API key from. We send the key here (rather than
// ``Authorization: Bearer <key>``, which Warp-Ingest also accepts) so the
// ``Authorization`` header stays free for alternate gateway auth.
export const WARP_INGEST_API_KEY_HEADER = 'X-API-Key'

// render_format the client requests: Warp-Ingest emits an OpenContractDocExport
// directly under the ``result`` key for this value.
export const WARP_INGEST_RENDER_FORMAT = 'opencontracts'

// WARP_INGEST_PARSER_REQUEST_TIMEOUT_SECONDS = 3600（原 constants 值）
export const WARP_INGEST_PARSER_REQUEST_TIMEOUT_SECONDS = 3600

/** Settings schema 默认值（原 Settings dataclass；max_file_size_mb 按施工单改 20）. */
export const warpDefaultSettings = Object.freeze({
  service_url: 'http://warp-ingest:5001/api/parse',
  api_key: '',
  request_timeout: WARP_INGEST_PARSER_REQUEST_TIMEOUT_SECONDS,
  apply_ocr: false,
  disable_ocr: false,
  semantic_units: false,
  include_images: false,
  max_file_size_mb: Math.floor(MAX_EXTRACT_BYTES / (1024 * 1024)),
})

/**
 * Parse raw PDF bytes via a Warp-Ingest microservice.
 * （对译 `parse_pdf_bytes`：先解析 per-call 覆盖，再校验互斥与大小，然后 multipart POST）
 *
 * @param {object} args
 * @param {Buffer|Uint8Array} args.pdfBytes
 * @param {string} [args.title] - 用于安全文件名（原 document.title）.
 * @param {object} [args.settings] - service_url/api_key/request_timeout/apply_ocr/
 *   disable_ocr/semantic_units/include_images/max_file_size_mb.
 * @param {(url: string, init: RequestInit) => Promise<Response>} args.fetchExternal
 * @param {AbortSignal} [args.signal]
 * @returns {Promise<object>} OpenContractDocExport 形 JSON.
 */
export async function parseWarpIngest({ pdfBytes, title = '', settings = {}, fetchExternal, signal }) {
  const resolved = { ...warpDefaultSettings, ...settings }
  const applyOcr = resolved.apply_ocr ?? resolved.applyOcr ?? false
  const disableOcr = resolved.disable_ocr ?? resolved.disableOcr ?? false
  const semanticUnits = resolved.semantic_units ?? resolved.semanticUnits ?? false
  const includeImages = resolved.include_images ?? resolved.includeImages ?? false
  const apiKey = resolved.api_key ?? resolved.apiKey ?? ''
  const serviceUrl = resolved.service_url ?? resolved.serviceUrl
  const requestTimeout = resolved.request_timeout ?? resolved.requestTimeout ?? WARP_INGEST_PARSER_REQUEST_TIMEOUT_SECONDS
  const maxFileSizeMb = resolved.max_file_size_mb ?? resolved.maxFileSizeMb ?? 20

  // Warp-Ingest returns 422 when both are set; fail fast with a clear,
  // non-transient message instead of round-tripping to the service.
  if (applyOcr && disableOcr) {
    throw new DocumentParsingError(
      'WarpIngestParser misconfigured: apply_ocr and disable_ocr are mutually exclusive.',
      { isTransient: false },
    )
  }

  if (pdfBytes.length > maxFileSizeMb * 1024 * 1024) {
    throw new DocumentParsingError(
      `PDF exceeds the ${maxFileSizeMb} MB Warp-Ingest limit. Adjust max_file_size_mb to raise it.`,
      { isTransient: false },
    )
  }
  if (typeof fetchExternal !== 'function') {
    throw new DocumentParsingError('缺少出站授权 fetchExternal，未发出任何请求', { isTransient: false })
  }

  // A ``.pdf`` filename + explicit content type satisfy Warp-Ingest's
  // media-type check (it returns 415 for non-PDF uploads).
  const filename = safePdfFilename(title, 0)

  const query = new URLSearchParams({
    render_format: WARP_INGEST_RENDER_FORMAT,
    // Serialize as lowercase strings so FastAPI's bool coercion is unambiguous.
    apply_ocr: String(applyOcr).toLowerCase(),
    disable_ocr: String(disableOcr).toLowerCase(),
    semantic_units: String(semanticUnits).toLowerCase(),
    include_images: String(includeImages).toLowerCase(),
  })

  const headers = {}
  if (apiKey) headers[WARP_INGEST_API_KEY_HEADER] = apiKey

  const target = `${serviceUrl}${serviceUrl.includes('?') ? '&' : '?'}${query}`
  let response
  try {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }), filename)
    response = await fetchExternal(target, {
      method: 'POST',
      headers,
      body: form,
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(requestTimeout * 1000),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    const timedOut = error?.name === 'TimeoutError' || error?.code === 'ABORT_ERR'
    const msg = timedOut
      ? `Request to Warp-Ingest parser service timed out after ${requestTimeout}s`
      : `Failed to connect to Warp-Ingest parser service at ${serviceUrl}: ${error?.message ?? error}`
    throw new DocumentParsingError(msg, { isTransient: true })
  }
  if (!response.ok) {
    // 4xx (bad request, unsupported media type, auth) are permanent,
    // except 408/429 (service busy); 5xx are transient.
    let status
    let responseText = ''
    try { status = response.status } catch {}
    try { responseText = (await response.text()).slice(0, 500) } catch {}
    const isTransient = status === undefined ? true : isTransientHttpStatus(status)
    let msg = `Request to Warp-Ingest parser service failed`
    if (status !== undefined) msg += ` (status=${status})`
    if (responseText) msg += ` - Response: ${responseText}`
    throw new DocumentParsingError(msg, { isTransient })
  }

  // A 200 with a truncated/corrupt body would otherwise raise a raw,
  // unclassified JSONDecodeError; wrap it so the failure is a classified
  // (transient) DocumentParsingError like every other error path here.
  let payload
  try {
    payload = await response.json()
  } catch (error) {
    throw new DocumentParsingError(
      `Warp-Ingest returned a malformed (non-JSON) response: ${error?.message ?? error}`,
      { isTransient: true },
    )
  }

  return extractWarpExport(payload)
}

/**
 * Build a safe multipart filename ending in ``.pdf``.（对译 `_safe_pdf_filename` 原样）
 *
 * ``title`` is user-controlled and flows into the multipart part's
 * Content-Disposition header, so strip CR/LF, other control characters, quotes
 * and path separators. Falls back to ``doc_{id}.pdf`` when empty or sanitized
 * to nothing.
 */
export function safePdfFilename(title, docId = 0) {
  const raw = (title ?? '').trim()
  // Replace control chars (incl. CR/LF via \x00-\x1f), DEL, quotes and
  // path separators — anything that could break out of the header value.
  let cleaned = raw.replace(/[\x00-\x1f\x7f"\\/]+/g, '_').replace(/^_+|_+$/g, '').trim()
  if (cleaned === '') cleaned = `doc_${docId}`
  if (!cleaned.toLowerCase().endsWith('.pdf')) cleaned = `${cleaned}.pdf`
  return cleaned
}

/**
 * Pull the OpenContractDocExport out of a Warp-Ingest response.
 * （对译 `_extract_export` 原样：result 包裹回退 + export 形浅检）
 */
export function extractWarpExport(responseData) {
  if (typeof responseData !== 'object' || responseData === null || Array.isArray(responseData)) {
    throw new DocumentParsingError('Warp-Ingest returned a non-object response', { isTransient: false })
  }

  const exportData = responseData.result ?? responseData

  const exportKeys = ['content', 'pawls_file_content', 'labelled_text']
  if (typeof exportData !== 'object' || exportData === null || !exportKeys.some((key) => key in exportData)) {
    const snippet = JSON.stringify(responseData).slice(0, 500)
    throw new DocumentParsingError(
      `Warp-Ingest response is missing the OpenContracts export payload. Response: ${snippet}`,
      { isTransient: false },
    )
  }
  return exportData
}
