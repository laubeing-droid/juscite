// Shared pure helpers (browser & Node safe) to eliminate duplication across docs modules.

export const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)

export const nowIso = (ms) => (ms === undefined ? new Date() : new Date(ms)).toISOString()

export function docsError(message, status = 400, code = '') {
  const err = new Error(message)
  err.docsStatus = status
  if (code) err.code = code
  return err
}

export function fail(message, status = 400, code = '') {
  throw docsError(message, status, code)
}

export function failCode(code, status = 400, message = code) {
  throw docsError(message, status, code)
}

export function parseJson(text, fallback = null) {
  if (typeof text !== 'string' || !text.trim()) return fallback
  try {
    const value = JSON.parse(text)
    return value ?? fallback
  } catch {
    return fallback
  }
}

export function parseJsonObject(text) {
  const value = parseJson(text, null)
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function parseJsonArray(text) {
  const value = parseJson(text, null)
  return Array.isArray(value) ? value : []
}

export function xmlEscape(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export async function readJson(req, fallback = {}) {
  try {
    return await req.json()
  } catch {
    return fallback
  }
}

export function jsonResp(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } })
}

export function errorResp(error, fallbackStatus = 400) {
  const status = Number.isInteger(error?.docsStatus) ? error.docsStatus : fallbackStatus
  const body = { ok: false, error: error?.code || error?.message || String(error) }
  if (error?.message && body.error !== error.message) body.message = error.message
  if (error?.details) body.details = error.details
  return jsonResp(body, status)
}
