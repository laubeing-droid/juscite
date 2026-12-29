// Single Source of Truth (SSOT) for constants shared across docs host and client modules.

export const DOCS_API_PREFIX = '/api/juscite-docs'

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
export const PDF_MIME = 'application/pdf'
export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const ODS_MIME = 'application/vnd.oasis.opendocument.spreadsheet'

export const MAX_BYTES = 64 * 1024 * 1024
export const MAX_ROWS = 1000
export const MAX_COLUMNS = 200

export const WORKER_TIMEOUT_MS = 120_000
export const TOOLS_WORKER_TIMEOUT_MS = 5 * 60 * 1000

export const DOCX_READONLY_HINT = '完整编辑请用文书页'
export const DEFAULT_REVIEW_AUTHOR = 'juscite'
export const DEFAULT_DOC_AUTHOR = 'Juscite'

export const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i
export const DATE_PATTERN_RE = /\d{4}[年/-]\d{1,2}[月/-]\d{1,2}日?/
export const DATE_PATTERN_GLOBAL_RE = /\d{4}[年/-]\d{1,2}[月/-]\d{1,2}日?/g

export const WORKFLOW_COLUMN_FORMATS = Object.freeze([
  'text',
  'date',
  'monetary_amount',
  'percentage',
  'bulleted_list',
  'yes_no',
  'tag',
])

export const MATRIX_COLUMN_FORMATS = Object.freeze([
  ...WORKFLOW_COLUMN_FORMATS,
  'number',
  'currency',
])

export const DOCS_ERR = Object.freeze({
  NOT_FOUND: 'not_found',
  VALIDATION_ERROR: 'validation_error',
  INVALID_REQUEST: 'invalid_request',
  INVALID_JSON: 'invalid_json',
  MODEL_UNAVAILABLE: 'model_unavailable',
  FORBIDDEN: 'forbidden',
  CONFLICT: 'conflict',
  INTERNAL_ERROR: 'internal_error',
  UNAUTHORIZED: 'unauthorized',
  NOT_CONFIGURED: 'not_configured',
  BAD_REQUEST: 'bad_request',
})
