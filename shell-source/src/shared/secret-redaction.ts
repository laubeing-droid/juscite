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
