/**
 * LlamaParse Parser — OpenContracts 机械移植。
 *
 * 来源仓库与版本：OpenContracts（20261206_克隆，MIT）
 * 原文件路径：opencontractserver/pipeline/parsers/llamaparse_parser.py
 * 改了什么（类型擦除范围）：
 *   - 结果转换（_convert_json_to_opencontracts / _convert_text_to_opencontracts /
 *     _create_pawls_tokens_from_bbox / _create_annotation / ELEMENT_TYPE_MAPPING）
 *     按原逻辑逐函数对译（ESM，无 Django Document）。
 *   - 原 parser.get_json_result / load_data 走 llama-parse SDK；HTTP/轮询部分按
 *     llama-parse 0.5.16 SDK（PyPI wheel 源码，MIT）的 REST 协议原样对译：
 *     POST {base}/api/parsing/upload（multipart，Authorization: Bearer）→ {"id"}，
 *     轮询 GET {base}/api/parsing/job/{id}（check_interval=1s，max_timeout=2000s，
 *     状态 PENDING/SUCCESS/ERROR/CANCELED），成功后 GET
 *     {base}/api/parsing/job/{id}/result/{json|text|markdown}。
 *   - 类型擦除不搬：PDF 侧 token/图像抽取（pdfplumber + shapely STRtree +
 *     pdf_token_extraction 平台件；Juscite 的逐页 token 走本地 worker）——
 *     annotation 因此保持原语义「无 token 数据时不造坐标」：tokensJsons 为空数组。
 */

import { DocumentParsingError } from './shared.mjs'

/** Mapping from LlamaParse element types to OpenContracts annotation labels（原样）. */
export const ELEMENT_TYPE_MAPPING = Object.freeze({
  title: 'Title',
  section_header: 'Section Header',
  heading: 'Heading',
  text: 'Text Block',
  paragraph: 'Paragraph',
  table: 'Table',
  figure: 'Figure',
  image: 'Image',
  list: 'List',
  list_item: 'List Item',
  caption: 'Caption',
  footnote: 'Footnote',
  header: 'Page Header',
  footer: 'Page Footer',
  page_number: 'Page Number',
  equation: 'Equation',
  code: 'Code Block',
})

/** Settings schema 默认值（原 Settings dataclass 字段原样）. */
export const llamaparseDefaultSettings = Object.freeze({
  api_key: '',
  base_url: 'https://api.cloud.llamaindex.ai',
  check_interval: 1,
  max_timeout: 2000,
  result_type: 'json',
  extract_layout: true,
  num_workers: 4,
  language: 'en',
  verbose: false,
})

// llama-parse SDK ResultType（text / markdown / json / structured）
const RESULT_TYPES = new Set(['text', 'markdown', 'json', 'structured'])

const TOKEN_LABEL = 'TOKEN_LABEL'

/**
 * Parse a document via the LlamaParse REST API.
 * （对译 `_parse_document_impl` 的 json-with-layout 与 markdown/text 两分支）
 *
 * @param {object} args
 * @param {Buffer|Uint8Array} args.fileBytes
 * @param {string} [args.filename] - multipart 文件名.
 * @param {string} [args.title]
 * @param {object} [args.settings] - api_key/base_url/result_type/extract_layout/
 *   language/check_interval/max_timeout.
 * @param {(url: string, init: RequestInit) => Promise<Response>} args.fetchExternal
 * @param {AbortSignal} [args.signal]
 * @returns {Promise<object>} OpenContractDocExport 形 JSON.
 */
export async function parseLlamaParse({ fileBytes, filename = 'document.pdf', title = '', settings = {}, fetchExternal, signal }) {
  const resolved = { ...llamaparseDefaultSettings, ...settings }
  const apiKey = resolved.api_key ?? resolved.apiKey ?? ''
  const baseUrl = (resolved.base_url ?? resolved.baseUrl ?? 'https://api.cloud.llamaindex.ai').replace(/\/+$/, '')
  const resultType = resolved.result_type ?? resolved.resultType ?? 'json'
  const extractLayout = resolved.extract_layout ?? resolved.extractLayout ?? true

  if (!apiKey) {
    // 原 logger.error + return None；Juscite 侧按具名失败处理（不假成功）。
    throw new DocumentParsingError(
      'LlamaParse API key not configured（LLAMAPARSE_API_KEY / ctx.keychain 引用）',
      { isTransient: false },
    )
  }
  if (!RESULT_TYPES.has(resultType)) {
    throw new DocumentParsingError(`LlamaParse result_type 非法: ${resultType}`, { isTransient: false })
  }
  if (typeof fetchExternal !== 'function') {
    throw new DocumentParsingError('缺少出站授权 fetchExternal，未发出任何请求', { isTransient: false })
  }

  if (resultType === 'json' && extractLayout) {
    // For JSON with layout, use the async job API（对译 get_json_result 路径）
    const jsonResults = await getJsonResult({ fileBytes, filename, settings: resolved, baseUrl, apiKey, fetchExternal, signal })
    if (!jsonResults || jsonResults.length === 0) {
      throw new DocumentParsingError('LlamaParse returned empty results', { isTransient: true })
    }
    return convertJsonToOpenContracts({ jsonResults, title })
  }
  // For markdown/text output, use load_data 等价路径
  const text = await loadTextResult({ fileBytes, filename, settings: resolved, baseUrl, apiKey, resultType, fetchExternal, signal })
  return convertTextToOpenContracts({ text, title })
}

/**
 * Upload → poll → fetch JSON result.（对译 SDK `_create_job` + `_get_job_result` +
 * parser.py 的 get_json_result 组合）
 */
async function getJsonResult({ fileBytes, filename, settings, baseUrl, apiKey, fetchExternal, signal }) {
  const jobId = await createParsingJob({ fileBytes, filename, settings, baseUrl, apiKey, fetchExternal, signal })
  const result = await getJobResult({ jobId, resultType: 'json', settings, baseUrl, apiKey, fetchExternal, signal })
  result.job_id = jobId
  return [result]
}

/** markdown/text 输出（对译 load_data 的 text 通道；不按页拆分，合并为一份）. */
async function loadTextResult({ fileBytes, filename, settings, baseUrl, apiKey, resultType, fetchExternal, signal }) {
  const jobId = await createParsingJob({ fileBytes, filename, settings, baseUrl, apiKey, fetchExternal, signal })
  const result = await getJobResult({ jobId, resultType, settings, baseUrl, apiKey, fetchExternal, signal })
  return String(result[resultType] ?? result.text ?? '')
}

async function createParsingJob({ fileBytes, filename, settings, baseUrl, apiKey, fetchExternal, signal }) {
  // headers = {"Authorization": f"Bearer {self.api_key}"}; url = f"{base}/api/parsing/upload"
  const headers = { Authorization: `Bearer ${apiKey}` }
  const data = new FormData()
  const mime = filename.toLowerCase().endsWith('.docx')
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    : 'application/pdf'
  data.append('file', new Blob([new Uint8Array(fileBytes)], { type: mime }), filename)
  // data["from_python_package"] = True 之后的可选字段里，parser.py 实际会传的是 language；
  // SDK 只在非默认时携带（原样保留该形状：默认值不发送）。
  const language = settings.language ?? 'en'
  if (language) data.append('language', language)
  let response
  try {
    response = await fetchExternal(`${baseUrl}/api/parsing/upload`, {
      method: 'POST',
      headers,
      body: data,
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(30_000),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new DocumentParsingError(`Failed to upload file to LlamaParse: ${error?.message ?? error}`, { isTransient: true })
  }
  if (!response.ok) {
    let bodyText = ''
    try { bodyText = (await response.text()).slice(0, 500) } catch {}
    throw new DocumentParsingError(`Failed to parse the file: ${bodyText || response.status}`, { isTransient: true })
  }
  let payload
  try { payload = await response.json() } catch (error) {
    throw new DocumentParsingError(`LlamaParse upload returned a malformed response: ${error?.message ?? error}`, { isTransient: true })
  }
  return payload.id
}

/**
 * Poll a parsing job and fetch the typed result.（对译 SDK `_get_job_result`：
 * 先 sleep 一个 check_interval，再查 status；PENDING 继续且超时判 max_timeout；
 * SUCCESS 取 result_url；其余状态带 error_code/error_message 具名失败）
 */
async function getJobResult({ jobId, resultType, settings, baseUrl, apiKey, fetchExternal, signal }) {
  const checkInterval = (settings.check_interval ?? 1) * 1000
  const maxTimeout = (settings.max_timeout ?? 2000) * 1000
  const resultUrl = `${baseUrl}/api/parsing/job/${jobId}/result/${resultType}`
  const statusUrl = `${baseUrl}/api/parsing/job/${jobId}`
  const headers = { Authorization: `Bearer ${apiKey}` }

  const start = Date.now()
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, checkInterval))
    if (signal?.aborted) throw signal.reason ?? new DOMException('aborted', 'AbortError')
    let result
    try {
      result = await fetchExternal(statusUrl, { method: 'GET', headers, redirect: 'error', signal })
    } catch (error) {
      if (signal?.aborted) throw error
      if (Date.now() - start > maxTimeout) throw new DocumentParsingError(`Timeout while parsing the file: ${jobId}`, { isTransient: true })
      continue
    }
    if (result.status !== 200) {
      if (Date.now() - start > maxTimeout) throw new DocumentParsingError(`Timeout while parsing the file: ${jobId}`, { isTransient: true })
      continue
    }
    // Allowed values "PENDING", "SUCCESS", "ERROR", "CANCELED"
    const resultJson = await result.json()
    const status = resultJson.status
    if (status === 'SUCCESS') {
      const parsed = await fetchExternal(resultUrl, { method: 'GET', headers, redirect: 'error', signal })
      if (!parsed.ok) throw new DocumentParsingError(`Failed to fetch LlamaParse result: ${parsed.status}`, { isTransient: true })
      return await parsed.json()
    } else if (status === 'PENDING') {
      if (Date.now() - start > maxTimeout) throw new DocumentParsingError(`Timeout while parsing the file: ${jobId}`, { isTransient: true })
    } else {
      const errorCode = resultJson.error_code ?? 'No error code found'
      const errorMessage = resultJson.error_message ?? 'No error message found'
      throw new DocumentParsingError(
        `Job ID: ${jobId} failed with status: ${status}, Error code: ${errorCode}, Error message: ${errorMessage}`,
        { isTransient: false },
      )
    }
  }
}

let annotationIdCounter = 0

/** Reset the module-level annotation id counter (tests use this). */
export function resetAnnotationIds() {
  annotationIdCounter = 0
}

/**
 * Convert LlamaParse JSON results to OpenContracts format.
 * （对译 `_convert_json_to_opencontracts`：PDF 侧 token/图像抽取类型擦除后，
 * annotation 一律走「无 token 数据不造坐标」分支——tokensJsons 恒为空数组）
 */
export function convertJsonToOpenContracts({ jsonResults, title = '' }) {
  // The first result contains the parsed document
  const result = jsonResults?.[0] ?? {}
  const pages = result.pages ?? []

  // Build the full text content and collect page dimensions
  const fullTextParts = []
  const annotations = []
  const pageDimensions = new Map()

  // Default page dimensions
  const DEFAULT_WIDTH = 612
  const DEFAULT_HEIGHT = 792

  // First pass: collect page dimensions from LlamaParse
  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    const page = pages[pageIdx] ?? {}
    fullTextParts.push(page.text ?? '')

    // Get page dimensions
    let pageWidth = page.width ?? page.w ?? page.pageWidth
    let pageHeight = page.height ?? page.h ?? page.pageHeight

    // Validate dimensions - must be positive numbers
    if (pageWidth === undefined || pageWidth === null || pageWidth <= 0) {
      pageWidth = DEFAULT_WIDTH
    }
    if (pageHeight === undefined || pageHeight === null || pageHeight <= 0) {
      pageHeight = DEFAULT_HEIGHT
    }
    pageDimensions.set(pageIdx, [Number(pageWidth), Number(pageHeight)])
  }

  // PDF 侧 token 抽取类型擦除：pawls_pages 建空页（原「token 抽取失败或未尝试
  // 时建空 PAWLS 页」分支原样）。
  const pawlsPages = pages.map((_, pageIdx) => {
    const [width, height] = pageDimensions.get(pageIdx) ?? [DEFAULT_WIDTH, DEFAULT_HEIGHT]
    return { page: { width, height, index: pageIdx }, tokens: [] }
  })

  // Second pass: process items and create annotations with token references
  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    const page = pages[pageIdx] ?? {}
    const [pageWidth, pageHeight] = pageDimensions.get(pageIdx) ?? [DEFAULT_WIDTH, DEFAULT_HEIGHT]

    // Extract layout elements if available
    const items = page.items ?? []
    for (const item of items) {
      const itemText = item.text ?? item.value ?? ''
      const itemType = String(item.type ?? 'text').toLowerCase()
      const bbox = item.bBox ?? item.bbox ?? item.bounding_box ?? {}
      const isImageType = ['figure', 'image', 'chart', 'diagram'].includes(itemType)

      // For non-image types, require text content
      if (!String(itemText).trim() && !isImageType) continue

      // PDF 图像裁剪类型擦除：image 分支不建伪 token 引用（tokensJsons 为空）。
      const bounds = boundsFromBBox(String(itemText) || `[${itemType}]`, bbox, pageWidth, pageHeight)
      const label = ELEMENT_TYPE_MAPPING[itemType] ?? 'Text Block'
      annotations.push(createAnnotation({
        label,
        rawText: String(itemText) || `[${itemType}]`,
        pageIdx,
        bounds,
        tokenRefs: [],
        hasTextTokens: false,
        hasImageTokens: false,
      }))
    }
  }

  // Combine all text
  const fullText = fullTextParts.join('\n\n')

  // Build the export（原字段原样）
  return {
    title,
    content: fullText,
    description: '',
    pawls_file_content: pawlsPages,
    page_count: pages.length,
    doc_labels: [],
    labelled_text: annotations,
    relationships: [],
  }
}

/**
 * Convert simple text/markdown LlamaParse output to OpenContracts format.
 * （对译 `_convert_text_to_opencontracts` 原样）
 */
export function convertTextToOpenContracts({ text, title = '' }) {
  // Without layout data, we create a minimal export
  return {
    title,
    content: String(text ?? ''),
    description: '',
    pawls_file_content: [],
    page_count: 1,
    doc_labels: [],
    labelled_text: [],
    relationships: [],
  }
}

/**
 * Parse a LlamaParse bbox into absolute page bounds.
 * （对译 `_create_pawls_tokens_from_bbox` 的 bbox 解析与校验段原样；token 数组
 * 按「We do NOT create fake tokens here」的源注释保持为空）
 */
export function boundsFromBBox(text, bbox, pageWidth, pageHeight, _startTokenIdx = 0) {
  // Default margin constant (1 inch = 72 points)
  const DEFAULT_MARGIN = 72.0
  // Default bottom position for fallback bounding boxes (~1.4 inches from top)
  const DEFAULT_BOTTOM = 100.0

  let left, top, right, bottom

  if (!bbox || typeof bbox !== 'object') {
    // No bbox, create a default one with standard margins
    left = DEFAULT_MARGIN
    top = DEFAULT_MARGIN
    right = pageWidth - DEFAULT_MARGIN
    bottom = DEFAULT_BOTTOM
  } else if ('x1' in bbox && 'y1' in bbox) {
    // Format: {x1, y1, x2, y2} - corner coordinates
    const x1 = Number(bbox.x1 ?? 0)
    const y1 = Number(bbox.y1 ?? 0)
    const x2 = Number(bbox.x2 ?? 0)
    const y2 = Number(bbox.y2 ?? 0)
    const isFractional = [x1, y1, x2, y2].every((v) => v >= 0 && v <= 1.0)
    if (isFractional) {
      left = x1 * pageWidth
      top = y1 * pageHeight
      right = x2 * pageWidth
      bottom = y2 * pageHeight
    } else {
      left = x1
      top = y1
      right = x2
      bottom = y2
    }
  } else if ('x' in bbox && 'y' in bbox) {
    // Format: {x, y, width/w, height/h}（LlamaParse 用 w/h 简写）
    const x = Number(bbox.x ?? 0)
    const y = Number(bbox.y ?? 0)
    const w = Number(bbox.w ?? bbox.width ?? 0.1)
    const h = Number(bbox.h ?? bbox.height ?? 0.02)
    const isFractional = x >= 0 && x <= 1.0 && y >= 0 && y <= 1.0 && (x + w) >= 0 && (x + w) <= 1.0 && (y + h) >= 0 && (y + h) <= 1.0
    if (isFractional) {
      left = x * pageWidth
      top = y * pageHeight
      right = (x + w) * pageWidth
      bottom = (y + h) * pageHeight
    } else {
      left = x
      top = y
      right = x + w
      bottom = y + h
    }
  } else if ('left' in bbox) {
    // Format: {left, top, right, bottom}
    const bboxL = Number(bbox.left ?? 0)
    const bboxT = Number(bbox.top ?? 0)
    const bboxR = Number(bbox.right ?? 1)
    const bboxB = Number(bbox.bottom ?? 0.05)
    const isFractional = [bboxL, bboxT, bboxR, bboxB].every((v) => v >= 0 && v <= 1.0)
    if (isFractional) {
      left = bboxL * pageWidth
      top = bboxT * pageHeight
      right = bboxR * pageWidth
      bottom = bboxB * pageHeight
    } else {
      left = bboxL
      top = bboxT
      right = bboxR
      bottom = bboxB
    }
  } else if (Array.isArray(bbox) && bbox.length >= 4) {
    // Format: [x1, y1, x2, y2] or [left, top, right, bottom]
    const vals = bbox.slice(0, 4).map((v) => Number(v))
    const isFractional = vals.every((v) => v >= 0 && v <= 1.0)
    if (isFractional) {
      left = vals[0] * pageWidth
      top = vals[1] * pageHeight
      right = vals[2] * pageWidth
      bottom = vals[3] * pageHeight
    } else {
      left = vals[0]
      top = vals[1]
      right = vals[2]
      bottom = vals[3]
    }
  } else {
    // Unknown format, use defaults with standard margins
    left = DEFAULT_MARGIN
    top = DEFAULT_MARGIN
    right = pageWidth - DEFAULT_MARGIN
    bottom = DEFAULT_BOTTOM
  }

  // Sanity checks and bounds validation（原样：交换+夹页界+最小 1pt）
  if (left > right) [left, right] = [right, left]
  if (top > bottom) [top, bottom] = [bottom, top]
  left = Math.max(0, Math.min(left, pageWidth))
  right = Math.max(0, Math.min(right, pageWidth))
  top = Math.max(0, Math.min(top, pageHeight))
  bottom = Math.max(0, Math.min(bottom, pageHeight))
  if (right - left < 1) right = left + 1
  if (bottom - top < 1) bottom = top + 1

  return { left, top, right, bottom }
}

/**
 * Create an OpenContracts annotation.（对译 `_create_annotation` 原样；token_refs
 * 恒空时 tokensJsons 为空数组，content_modalities 不写）
 */
export function createAnnotation({ label, rawText, pageIdx, bounds, tokenRefs, hasTextTokens = false, hasImageTokens = false }) {
  const tokensJsons = tokenRefs ?? []
  const pageAnnotation = {
    bounds,
    tokensJsons,
    rawText,
  }
  const contentModalities = []
  if (hasTextTokens) contentModalities.push('TEXT')
  if (hasImageTokens) contentModalities.push('IMAGE')

  const annotationJson = { [String(pageIdx)]: pageAnnotation }
  const annotation = {
    id: String(annotationIdCounter),
    annotationLabel: label,
    rawText,
    page: pageIdx,
    annotation_json: annotationJson,
    parent_id: null,
    annotation_type: TOKEN_LABEL,
    structural: true,
  }
  if (contentModalities.length > 0) annotation.content_modalities = contentModalities
  annotationIdCounter += 1
  return annotation
}
