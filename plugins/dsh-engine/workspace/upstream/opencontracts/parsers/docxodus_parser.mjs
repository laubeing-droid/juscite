/**
 * Docxodus Parser (REST) — OpenContracts 机械移植。
 *
 * 来源仓库与版本：OpenContracts（20261206_克隆，MIT）；
 * 被打包的转换引擎 docxodus-14.3.0（无许可文件，取复制原件仅限微服务包装部分）。
 * 原文件路径：opencontractserver/pipeline/parsers/docxodus_parser.py
 * 改了什么（类型擦除范围）：
 *   - REST POST（JSON filename + docx_base64）、camel/snake 响应规范化、
 *     parent text 覆盖修正与错误分类按原逻辑逐函数对译（ESM）。
 *   - 类型擦除不搬：Django default_storage 读取与 Cloud Run IAM；
 *     LABEL_TYPES 有效值集合按源 models.py 的四个常量原样内置。
 */

import { DocumentParsingError, isTransientHttpStatus } from './shared.mjs'

// opencontractserver/annotations/models.py 的 LABEL_TYPES（choice[0] 集合原样）
const VALID_ANNOTATION_TYPES = new Set([
  'RELATIONSHIP_LABEL',
  'DOC_TYPE_LABEL',
  'TOKEN_LABEL',
  'SPAN_LABEL',
])

/** Settings schema 默认值（原 Settings dataclass 字段原样）. */
export const docxodusDefaultSettings = Object.freeze({
  service_url: 'http://docxodus-parser:8080/parse',
  request_timeout: 120,
  max_file_size_mb: 50,
})

/**
 * Parse raw DOCX bytes via the Docxodus microservice.
 * （对译 `parse_docx_bytes` 原样）
 *
 * @param {object} args
 * @param {Buffer|Uint8Array} args.docxBytes
 * @param {string} [args.title] - 用作 multipart/JSON 的 filename（原 document.title）.
 * @param {object} [args.settings] - service_url/request_timeout/max_file_size_mb.
 * @param {(url: string, init: RequestInit) => Promise<Response>} args.fetchExternal
 * @param {AbortSignal} [args.signal]
 * @returns {Promise<object>} 规范化后的 OpenContractDocExport 形 JSON.
 */
export async function parseDocxodus({ docxBytes, title = '', settings = {}, fetchExternal, signal }) {
  const resolved = { ...docxodusDefaultSettings, ...settings }
  const serviceUrl = resolved.service_url ?? resolved.serviceUrl
  const requestTimeout = resolved.request_timeout ?? resolved.requestTimeout ?? 120
  const maxFileSizeMb = resolved.max_file_size_mb ?? resolved.maxFileSizeMb ?? 50

  // Reject files exceeding the configured size limit
  const fileSizeMb = docxBytes.length / (1024 * 1024)
  if (fileSizeMb > maxFileSizeMb) {
    throw new DocumentParsingError(
      `DOCX file is ${fileSizeMb.toFixed(1)} MB, exceeding the ${maxFileSizeMb} MB limit. `
      + 'Adjust max_file_size_mb to increase the limit.',
      { isTransient: false },
    )
  }
  if (typeof fetchExternal !== 'function') {
    throw new DocumentParsingError('缺少出站授权 fetchExternal，未发出任何请求', { isTransient: false })
  }

  // Base64-encode for JSON transport
  const docxBase64 = Buffer.from(docxBytes).toString('base64')

  const payload = {
    filename: title || 'doc_0.docx',
    docx_base64: docxBase64,
  }

  let response
  try {
    response = await fetchExternal(serviceUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(requestTimeout * 1000),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    const timedOut = error?.name === 'TimeoutError' || error?.code === 'ABORT_ERR'
    const msg = timedOut
      ? `Request to Docxodus parser service timed out after ${requestTimeout}s`
      : `Failed to connect to Docxodus parser service at ${serviceUrl}: ${error?.message ?? error}`
    throw new DocumentParsingError(msg, { isTransient: true })
  }
  if (!response.ok) {
    let status
    let responseText = ''
    try { status = response.status } catch {}
    try { responseText = (await response.text()).slice(0, 500) } catch {}
    const isTransient = status === undefined ? true : isTransientHttpStatus(status)
    let msg = 'Request to Docxodus parser service failed'
    if (status !== undefined) msg += ` (status=${status})`
    if (responseText) msg += ` - Response: ${responseText}`
    throw new DocumentParsingError(msg, { isTransient })
  }

  // Parse and normalize the response
  let result
  try {
    result = await response.json()
  } catch (error) {
    throw new DocumentParsingError(
      `Docxodus service returned a malformed (non-JSON) response: ${error?.message ?? error}`,
      { isTransient: true },
    )
  }
  return normalizeDocxodusResponse(result)
}

/**
 * Normalize the microservice response from camelCase to snake_case field names.
 * （对译 `_normalize_response` 原样：必填字段校验 + 字段映射 + annotation/relationship
 * 嵌套规范化 + parent 的 span text 用 content 精确覆盖）
 */
export function normalizeDocxodusResponse(responseData) {
  const fieldMappings = {
    pawlsFileContent: 'pawls_file_content',
    pageCount: 'page_count',
    docLabels: 'doc_labels',
    labelledText: 'labelled_text',
    textLabels: 'text_labels',
    fileType: 'file_type',
    structuralSetHash: 'structural_set_hash',
  }

  // Validate required fields before normalizing
  const hasContent = 'content' in responseData
  const hasLabelled = 'labelledText' in responseData || 'labelled_text' in responseData
  if (!hasContent || !hasLabelled) {
    const missing = []
    if (!hasContent) missing.push('content')
    if (!hasLabelled) missing.push('labelledText')
    throw new DocumentParsingError(`Docxodus response missing required fields: ${missing.join(', ')}`, { isTransient: false })
  }

  const normalized = {}
  for (const [key, value] of Object.entries(responseData)) {
    const normalizedKey = fieldMappings[key] ?? key
    normalized[normalizedKey] = value
  }

  // Normalize nested annotation fields (camelCase → snake_case)
  if ('labelled_text' in normalized) {
    normalized.labelled_text = normalized.labelled_text.map((ann) => normalizeDocxodusAnnotation(ann))
    // Container rawText is a heading (or empty for an untitled section),
    // while its span covers its children too. Keep that service text,
    // but expose the exact covered text in the documented span field.
    const parentIds = new Set(
      normalized.labelled_text
        .map((ann) => ann.parent_id)
        .filter((parentId) => parentId !== null && parentId !== undefined),
    )
    const content = normalized.content
    normalized.labelled_text = normalized.labelled_text.map((ann) => {
      const span = ann.annotation_json
      if (parentIds.has(ann.id) && span !== null && typeof span === 'object') {
        const start = span.start
        const end = span.end
        if (
          typeof content === 'string'
          && Number.isInteger(start)
          && Number.isInteger(end)
          && start >= 0 && start <= end && end <= content.length
        ) {
          // ann["annotation_json"] = {**span, "text": content[start:end]}（原样：
          // 只覆盖 annotation_json 字段，ann 其余字段保留）
          return { ...ann, annotation_json: { ...span, text: content.slice(start, end) } }
        }
      }
      return ann
    })
  }

  // Normalize relationship fields
  if ('relationships' in normalized) {
    normalized.relationships = normalized.relationships.map((rel) => normalizeDocxodusRelationship(rel))
  }

  return normalized
}

/**
 * Normalize annotation fields to match the OpenContractDocExport format.
 * （对译 `_normalize_annotation` 原样：annotationLabel/rawText 保持 camelCase；
 * annotationType 不在有效集合时丢弃）
 */
export function normalizeDocxodusAnnotation(ann) {
  const annMappings = {
    annotationJson: 'annotation_json',
    parentId: 'parent_id',
    annotationType: 'annotation_type',
    contentModalities: 'content_modalities',
  }

  const normalized = {}
  for (const [key, value] of Object.entries(ann ?? {})) {
    const normalizedKey = annMappings[key] ?? key
    normalized[normalizedKey] = value
  }

  // Drop invalid annotation_type so import falls back to the label_type
  // determined by file type (e.g. SPAN_LABEL for DOCX).
  if (!VALID_ANNOTATION_TYPES.has(normalized.annotation_type)) {
    delete normalized.annotation_type
  }
  return normalized
}

/** Normalize a single relationship dict from camelCase to snake_case.（对译原样） */
export function normalizeDocxodusRelationship(rel) {
  const relMappings = {
    sourceAnnotationIds: 'source_annotation_ids',
    targetAnnotationIds: 'target_annotation_ids',
  }
  const normalized = {}
  for (const [key, value] of Object.entries(rel ?? {})) {
    const normalizedKey = relMappings[key] ?? key
    normalized[normalizedKey] = value
  }
  return normalized
}
