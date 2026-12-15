const SECRET_KEY_PATTERN = /(api[-_]?key|authorization|bearer|client[-_]?secret|password|secret|token)/i
const SECRET_TEXT_PATTERNS = [
  // JSON-quoted credential forms ("password":"hunter2" / 'token':'abc'):
  // PIT #57 (RV-10) - the bare key=value patterns cannot match across the
  // JSON quotes, so SHORT JSON credentials survived into diagnostic text.
  // Capture the key so the shared replacement below renders `key=<redacted>`.
  /"(authorization|api[-_]?key|client[-_]?secret|password|secret|token)"\s*:\s*"[^"]*"/gi,
  /'(authorization|api[-_]?key|client[-_]?secret|password|secret|token)'\s*:\s*'[^']*'/gi,
  /\b(authorization|api[-_]?key|client[-_]?secret|password|token)\s*[:=]\s*((?:Bearer\s+)?[^\s,;]+)/gi,
  /\bbearer\s+([^\s,;]+)/gi
]

export const REDACTED_SECRET = '<redacted>'

export function redactSecrets<T>(value: T): T {
  return redact(value) as T
}

function redact(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => redact(item))
  if (!value || typeof value !== 'object') {
    if (typeof value !== 'string') return value
    if (SECRET_KEY_PATTERN.test(key)) return REDACTED_SECRET
    return redactSecretText(value)
  }
  const out: Record<string, unknown> = {}
  for (const [childKey, childValue] of Object.entries(value)) {
    out[childKey] = SECRET_KEY_PATTERN.test(childKey)
      ? REDACTED_SECRET
      : redact(childValue, childKey)
  }
  return out
}

export function redactSecretText(value: string): string {
  return SECRET_TEXT_PATTERNS.reduce((current, pattern) =>
    current.replace(pattern, (match, key) =>
      match.toLowerCase().startsWith('bearer ')
        ? `Bearer ${REDACTED_SECRET}`
        : `${key}=${REDACTED_SECRET}`
    ), value)
}

// ---------------------------------------------------------------------------
// A1081 diagnostic-text pipeline (adapted from the desktop-helpers review
// `electron/diagnostics/redaction.cjs` pure functions; owner-approved copy).
// Behavior spec: URL slimming -> credential/signature/query redaction ->
// business field values (case_name/file_name ...) redaction -> local path
// redaction -> UTF-8 safe truncation. Route segments opaque to `:id`.
// Pure functions only; the existing redactSecrets/redactSecretText behavior
// above is unchanged.
// ---------------------------------------------------------------------------

/** Default byte cap for diagnostic detail strings. */
export const DIAGNOSTIC_DETAIL_MAX_BYTES = 1024

// P13-W152 集成修复：延迟到首次使用再创建，避免无 web 全局的模块评估沙箱在 import
// 顶层抛 TextEncoder is not defined；编码/解码口径与行为不变。
let UTF8_ENCODER: TextEncoder | undefined
let UTF8_DECODER: TextDecoder | undefined
const utf8Encoder = (): TextEncoder => (UTF8_ENCODER ??= new TextEncoder())
const utf8Decoder = (): TextDecoder => (UTF8_DECODER ??= new TextDecoder('utf-8', { fatal: false }))

/** UTF-8 safe truncation: never splits a multibyte sequence, marks the cut. */
export function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = utf8Encoder().encode(value)
  if (bytes.length <= maxBytes) return value
  const suffix = '...[truncated]'
  const target = Math.max(0, maxBytes - utf8Encoder().encode(suffix).length)
  let end = target
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1
  return `${utf8Decoder().decode(bytes.subarray(0, end))}${suffix}`
}

/** Private-network / loopback hosts must not enter exportable diagnostics. */
function isPrivateNetworkHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  if (normalized === 'localhost' || normalized.endsWith('.local') || normalized === '::1') return true
  const octets = normalized.split('.').map(Number)
  if (octets.length === 4 && octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255)) {
    return (
      octets[0] === 10 ||
      octets[0] === 127 ||
      (octets[0] === 172 && (octets[1] ?? 0) >= 16 && (octets[1] ?? 0) <= 31) ||
      (octets[0] === 192 && octets[1] === 168) ||
      (octets[0] === 169 && octets[1] === 254)
    )
  }
  return normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80:')
}

/**
 * URL slimming (source semantics): userinfo and query/fragment dropped,
 * private-network hosts recorded as `<redacted-host>`; unparseable input
 * collapses to a marker.
 */
export function sanitizeUrl(input: string): string {
  try {
    const url = new URL(input)
    const host = isPrivateNetworkHost(url.hostname) ? '<redacted-host>' : url.host
    return `${url.protocol}//${host}${url.pathname}`
  } catch {
    return '<redacted-url>'
  }
}

/** Route path opaque-ization: numeric/uuid/opaque segments become `:id`. */
export function redactRouteIdentifiers(path: string): string {
  return path
    .split('/')
    .map((segment) => {
      if (!segment) return segment
      const opaque =
        /^\d{3,}$/.test(segment) ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
        /^[A-Za-z0-9_-]{16,}$/.test(segment) ||
        !/^[A-Za-z]+(?:-[A-Za-z]+)*$/.test(segment)
      return opaque ? ':id' : segment
    })
    .join('/')
}

const DIAGNOSTIC_QUERY_SECRET_PATTERN =
  /([?&](?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|signature|sig|x-amz-[^=&#\s]+|credential|password|secret|api[_-]?key)[^=&#\s]*)=([^&#\s]+)/gi
const DIAGNOSTIC_BODY_VALUE_PATTERN =
  /(["']?(?:content|body|text|case_name|caseName|document_name|documentName|file_name|fileName)["']?\s*[:=]\s*)(["'])[^\n]{0,2048}?\2/gi
const DIAGNOSTIC_URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s<>"']+/gi
/** Business identifier keys: values are redacted wholesale on object details. */
const DIAGNOSTIC_NAME_KEY_PATTERN = /(?:case|document|file)_?name/i

function redactDiagnosticUrls(value: string): string {
  return value.replace(DIAGNOSTIC_URL_PATTERN, (match) => sanitizeUrl(match))
}

function redactDiagnosticQuery(value: string): string {
  return value.replace(DIAGNOSTIC_QUERY_SECRET_PATTERN, '$1=<redacted>')
}

function redactDiagnosticBodyValues(value: string): string {
  let result = value.replace(DIAGNOSTIC_BODY_VALUE_PATTERN, '$1<redacted>')
  // Unquoted `case_name=某合成案件` form (quoted form handled above).
  result = result.replace(/\b((?:case|document|file)_?name)\s*[:=]\s*([^\s,;]+)/gi, '$1=<redacted>')
  return result
}

function redactDiagnosticLocalPaths(value: string): string {
  let result = value.replace(/\bfile:\/\/\/??[^\s<>"']*/gi, '<local-path>')
  result = result.replace(/\b[A-Za-z]:[\\/][^\s<>"']*/g, '<local-path>')
  result = result.replace(/(^|[\s("'])(?:\/(?:Users|home|var|private|tmp|etc|opt|Volumes|mnt|root)\/[^\s<>"']*)/g, '$1<local-path>')
  return result
}

/** Full diagnostic-text pass per the A1081 behavior spec, then UTF-8 truncation. */
export function redactDiagnosticText(value: string, maxBytes: number = DIAGNOSTIC_DETAIL_MAX_BYTES): string {
  let result = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
  result = redactDiagnosticUrls(result)
  result = redactSecretText(result)
  result = redactDiagnosticQuery(result)
  result = redactDiagnosticBodyValues(result)
  result = redactDiagnosticLocalPaths(result)
  return truncateUtf8(result, maxBytes)
}

/**
 * Log-detail entry point: strings get the full text pass; object/array details
 * keep their shape while every string leaf (and secret-keyed slot) is redacted
 * with the same pipeline, so shell.log detail and the exportable summary share
 * one sanitization source. Non-string leaves pass through untouched.
 */
export function redactDiagnosticDetail<T>(detail: T, maxBytes: number = DIAGNOSTIC_DETAIL_MAX_BYTES): T {
  const walk = (value: unknown, key: string): unknown => {
    if (SECRET_KEY_PATTERN.test(key)) return REDACTED_SECRET
    if (DIAGNOSTIC_NAME_KEY_PATTERN.test(key)) return '<redacted>'
    if (typeof value === 'string') return redactDiagnosticText(value, maxBytes)
    if (Array.isArray(value)) return value.map((item) => walk(item, ''))
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [childKey, childValue] of Object.entries(value)) out[childKey] = walk(childValue, childKey)
      return out
    }
    return value
  }
  return walk(detail, '') as T
}
