/**
 * Docling Parser (REST) — OpenContracts 机械移植。
 *
 * 来源仓库与版本：OpenContracts（20261206_克隆，MIT）
 * 原文件路径：opencontractserver/pipeline/parsers/docling_parser_rest.py
 * 改了什么（类型擦除范围）：
 *   - HTTP/错误分类/结果转换按原逻辑逐函数对译（ESM，无 Django/Celery）。
 *   - 类型擦除不搬：BaseChunkedParser 的 Celery chord 编排与 _post_reassemble_hook
 *     的 PDF 图像抽取（依赖平台 pdf_token_extraction / Cloud Run IAM，
 *     Juscite 图像页走本地 worker 的 extractPages 路径）。多 chunk 编排由调用方
 *     （extract.mjs）用 upstream/opencontracts/pdf_splitting.py 完成后逐块调
 *     parseDoclingChunk；本模块保持单 chunk（full）语义与原超时/重试分类。
 *   - maybe_add_cloud_run_auth（google.auth IAM）不适用，密钥经 ctx.keychain 引用。
 */

import { DocumentParsingError, classifyFetchFailure } from './shared.mjs'

// Substrings (matched case-insensitively against the microservice's response
// body) that identify a *permanent* docling content-conversion failure — a
// malformed / unparseable PDF, e.g. "could not find the page-dimensions" —
// rather than a transient infrastructure problem (overload, cold start, OOM).
//
// The microservice returns HTTP 500 for BOTH classes, so status code alone
// can't distinguish them. Retrying a content failure is pointless and, at
// bulk-import scale, produces a retry storm that overloads the parser service
// (the 503 cascade behind the "stuck in processing" import incident). When the
// 5xx body carries one of these markers we classify it as non-transient so it
// fails on the first attempt instead of exhausting retries.
//
// Maintenance note: these signatures match the docling microservice's current
// error-body format (Docling 2.x ``ConversionStatus``/``ConversionError``
// strings). A docling upgrade that changes the error format would silently
// regress to the retry storm — re-verify these markers when bumping the
// docling-parser service image.
const DOCLING_PERMANENT_FAILURE_SIGNATURES = Object.freeze([
  'conversionstatus.failure',
  'conversionerror',
  'could not find the page-dimensions',
])

/** DOCLING_PARSER_REQUEST_TIMEOUT_SECONDS = 600（原 constants 值）. */
export const DOCLING_PARSER_REQUEST_TIMEOUT_SECONDS = 600

/** Settings schema 默认值（原 Settings dataclass 字段原样）. */
export const doclingDefaultSettings = Object.freeze({
  service_url: '',
  request_timeout: DOCLING_PARSER_REQUEST_TIMEOUT_SECONDS,
  extract_images: true,
  image_format: 'jpeg',
  image_quality: 85,
  image_dpi: 150,
  min_image_width: 50,
  min_image_height: 50,
  max_pages_per_chunk: 50,
  min_pages_for_chunking: 75,
  max_concurrent_chunks: 3,
  max_chord_tasks: 10,
  chunk_overlap: 2,
  force_ocr: false,
  roll_up_groups: true,
  llm_enhanced_hierarchy: false,
})

/**
 * Send a single PDF chunk to the Docling microservice and return the parsed result.
 *
 * 对译 `_parse_single_chunk_impl`：当处理大文档时分块方把每块字节交到这里；
 * 小文档时整份字节作为单块（chunkIndex=0）。图像抽取不在此处（原样保留该分工）。
 *
 * @param {object} args
 * @param {Buffer|Uint8Array} args.pdfBytes - 该 chunk 的 PDF 字节.
 * @param {string} args.filename - 发给服务的描述性文件名（原 f"doc_{doc_id}_chunk{chunk_index}.pdf"）.
 * @param {object} args.settings - service_url / request_timeout / force_ocr /
 *   roll_up_groups / llm_enhanced_hierarchy（缺省用 doclingDefaultSettings）.
 * @param {(url: string, init: RequestInit) => Promise<Response>} args.fetchExternal -
 *   出站授权 fetch（ctx.connection.assertOutbound + redirect:'error'）；本目录不自建 HTTP 客户端.
 * @param {AbortSignal} [args.signal]
 * @returns {Promise<object>} 规范化后的 OpenContractDocExport 形 JSON.
 */
export async function parseDoclingChunk({ pdfBytes, filename, settings = {}, fetchExternal, signal }) {
  const resolved = { ...doclingDefaultSettings, ...settings }
  const { serviceUrl, requestTimeout, forceOcr, rollUpGroups, llmEnhancedHierarchy }
    = collapseSettingNames(resolved)
  if (!serviceUrl) {
    throw new DocumentParsingError('Docling 解析服务的 service_url 未配置（原 Settings.service_url REQUIRED）', { isTransient: false })
  }
  if (typeof fetchExternal !== 'function') {
    throw new DocumentParsingError('缺少出站授权 fetchExternal，未发出任何请求', { isTransient: false })
  }

  const chunkLabel = 'full'
  // Convert PDF bytes to base64 for JSON request
  const pdfBase64 = Buffer.from(pdfBytes).toString('base64')

  // Prepare the request payload（原字段原样）
  const payload = {
    filename,
    pdf_base64: pdfBase64,
    force_ocr: forceOcr,
    roll_up_groups: rollUpGroups,
    llm_enhanced_hierarchy: llmEnhancedHierarchy,
  }

  let response
  try {
    const headers = { 'Content-Type': 'application/json' }
    response = await fetchExternal(serviceUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(requestTimeout * 1000),
    })
  } catch (error) {
    // Timeout / ConnectionError → transient（原两分支同型）；AbortError 透传给取消方
    if (signal?.aborted) throw error
    const timedOut = error?.name === 'TimeoutError' || error?.code === 'ABORT_ERR'
    const msg = timedOut
      ? `Request to Docling parser service timed out after ${requestTimeout} seconds (${chunkLabel})`
      : `Failed to connect to Docling parser service at ${serviceUrl} (${chunkLabel}): ${error?.message ?? error}`
    throw classifyFetchFailure({ message: msg })
  }
  if (!response.ok) {
    // RequestException 分支：按状态码与 body 永久失败签名分类
    let status
    let responseText = ''
    try { status = response.status } catch { status = undefined }
    try { responseText = (await response.text()).slice(0, 500) } catch {}
    let isTransient = true
    if (status !== undefined && !isTransientHttpStatusLocal(status)) isTransient = false
    else if (
      status !== undefined && status >= 500 && responseText
      && DOCLING_PERMANENT_FAILURE_SIGNATURES.some((sig) => responseText.toLowerCase().includes(sig))
    ) {
      // 5xx whose body is a docling content-conversion failure: the PDF itself
      // is unparseable, so retrying only storms the service. Fail fast.
      isTransient = false
    }
    let msg = `Request to Docling parser service failed (${chunkLabel})`
    if (status !== undefined) msg += ` (status=${status})`
    if (responseText) msg += ` - Response: ${responseText}`
    throw classifyFetchFailure({ message: msg, status })
  }

  // Parse the response
  let result
  try {
    result = await response.json()
  } catch (error) {
    throw classifyFetchFailure({ message: `Docling parser service returned a malformed (non-JSON) response (${chunkLabel}): ${error?.message ?? error}` })
  }

  // Handle potential differences in field names (snake_case vs camelCase)
  return normalizeDoclingResponse(result)
}

function isTransientHttpStatusLocal(statusCode) {
  // 见 shared.mjs isTransientHttpStatus（4xx 永久、408/429 例外；5xx 临时）
  if (statusCode >= 400 && statusCode < 500) return statusCode === 408 || statusCode === 429
  return true
}

function collapseSettingNames(resolved) {
  // Juscite 侧调用用 snake_case（对译 Settings 字段名）；同时接受 camelCase。
  return {
    serviceUrl: resolved.service_url ?? resolved.serviceUrl,
    requestTimeout: resolved.request_timeout ?? resolved.requestTimeout ?? 600,
    forceOcr: resolved.force_ocr ?? resolved.forceOcr ?? false,
    rollUpGroups: resolved.roll_up_groups ?? resolved.rollUpGroups ?? true,
    llmEnhancedHierarchy: resolved.llm_enhanced_hierarchy ?? resolved.llmEnhancedHierarchy ?? false,
  }
}

/**
 * Normalize the response to ensure compatibility with both snake_case and
 * camelCase field names.（对译 `_normalize_response` 原样）
 */
export function normalizeDoclingResponse(responseData) {
  // Dictionary of field name mappings: camelCase -> snake_case
  const fieldMappings = {
    pawlsFileContent: 'pawls_file_content',
    pageCount: 'page_count',
    docLabels: 'doc_labels',
    labelledText: 'labelled_text',
  }

  // Create a normalized response with both snake_case and camelCase keys
  const normalizedData = {}
  for (const [key, value] of Object.entries(responseData ?? {})) {
    const normalizedKey = fieldMappings[key] ?? key
    normalizedData[normalizedKey] = value

    // If we have a snake_case name but the response used camelCase,
    // ensure we also include the camelCase name for backwards compatibility
    if (key !== normalizedKey) normalizedData[key] = value
  }
  return normalizedData
}
