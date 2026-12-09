/**
 * 远程解析器共享错误分类（OpenContracts 对译）。
 *
 * 来源仓库与版本：OpenContracts（20261206_克隆，MIT）
 * 原文件路径：opencontractserver/pipeline/base/exceptions.py（is_transient_http_status）
 *            opencontractserver/constants/document_processing.py（TRANSIENT_HTTP_CLIENT_ERROR_STATUSES）
 * 改了什么：Python 源逐值对译为 ESM；DocumentParsingError 换成带 is_transient 字段的
 *           Error 子类；其余原样。
 */

/** TRANSIENT_HTTP_CLIENT_ERROR_STATUSES = frozenset({408, 429}) */
const TRANSIENT_HTTP_CLIENT_ERROR_STATUSES = new Set([408, 429])

/**
 * Whether an HTTP error status from a pipeline service may succeed on retry.
 * 4xx means the request itself was rejected, so retrying cannot help, except
 * for the capacity/timing statuses (408, 429). 5xx and anything else are transient.
 */
export function isTransientHttpStatus(statusCode) {
  if (statusCode >= 400 && statusCode < 500) return TRANSIENT_HTTP_CLIENT_ERROR_STATUSES.has(statusCode)
  return true
}

/**
 * Raised when document parsing fails (source: DocumentParsingError).
 * Captures both the message and whether the error is transient (retryable).
 */
export class DocumentParsingError extends Error {
  constructor(message, { isTransient = true } = {}) {
    super(message)
    this.name = 'DocumentParsingError'
    this.isTransient = isTransient
  }
}

/** Chunking defaults shared by docling/text_chunkers（来源 constants 原值）. */
export const DEFAULT_MAX_PAGES_PER_CHUNK = 50
export const DEFAULT_MIN_PAGES_FOR_CHUNKING = 75
export const DEFAULT_CHUNK_OVERLAP = 2
export const DEFAULT_MAX_CONCURRENT_CHUNKS = 3
export const DEFAULT_MAX_CHORD_TASKS = 10
export const DEFAULT_SENTENCE_CHUNKER_MODEL = 'en_core_web_lg'
export const DEFAULT_SLIDING_WINDOW_SIZE = 1000
export const DEFAULT_SLIDING_WINDOW_OVERLAP = 200
export const MAX_WORD_BOUNDARY_SCAN_CHARS = 512

/** 与产品现统一门一致的随包上限（A1320：沿用现 20MiB 上限）。 */
export const MAX_EXTRACT_BYTES = 20 * 1024 * 1024

/**
 * Classify a fetch failure the way the Python parsers' Timeout/ConnectionError/
 * RequestException handlers do. `status` comes from the HTTP response
 * when the request completed but was rejected (4xx/5xx).
 */
export function classifyFetchFailure({ message, status }) {
  const isTransient = status === undefined ? true : isTransientHttpStatus(status)
  return new DocumentParsingError(message, { isTransient })
}
