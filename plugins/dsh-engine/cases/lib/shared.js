/**
 * Cases domain single-source-of-truth constants, error helpers, HTTP/JSON route
 * wrappers, and SQLite transaction utilities. Pure JS (safe for server & client).
 */

export const API_PREFIX = '/api/juscite-cases'
export const VIZ_API_PREFIX = '/api/juscite-viz'

export const NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'no-store' })
export const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
})

export const EVIDENCE_GAP_TEMPLATES = Object.freeze({
  '刑事': ['询问笔录', '物证', '书证'],
  '经济纠纷': ['合同', '银行流水', '书证'],
  '金融犯罪': ['银行流水', '审计报告', '询问笔录', '电子数据'],
})

export const EVIDENCE_GAP_STATUSES = Object.freeze([
  '缺材料', '未收件', '未核验', '证明目的未覆盖', '已核对',
])

export const COURT_SMS_STATES = Object.freeze([
  'pending', 'parsing', 'downloading', 'download_failed', 'matching',
  'pending_manual', 'renaming', 'notifying', 'completed', 'failed',
])

export class NamedApiError extends Error {
  /**
   * @param {string} code - machine-readable error code.
   * @param {string} message - human-readable message.
   * @param {number} [status] - HTTP status (default 400).
   * @param {Record<string, unknown>} [extra] - extra payload fields.
   */
  constructor(code, message, status = 400, extra = undefined) {
    super(message)
    this.code = code
    this.status = status
    this.extra = extra
  }
}

export const apiError = (code, message, status = 400, extra) => new NamedApiError(code, message, status, extra)
export const invalid = (message, extra) => new NamedApiError('invalid_request', message, 400, extra)
export const conflict = (message, extra) => new NamedApiError('conflict', message, 409, extra)
export const missing = (message, extra) => new NamedApiError('not_found', message, 404, extra)
export const forbidden = (message, extra) => new NamedApiError('forbidden', message, 403, extra)
export const bad = (message, code = 'invalid_request', status = 400, extra) => new NamedApiError(code, message, status, extra)

export const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })

export const okJson = (body = {}, status = 200) =>
  jsonResponse({ ok: true, ...body }, status)

export function errorResponse(error) {
  if (error instanceof NamedApiError) {
    return jsonResponse({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
  }
  if (error?.name === 'AbortError') return jsonResponse({ code: 'aborted', message: '请求已取消' }, 499)
  return jsonResponse({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
}

export async function readJsonBody(request, { allowEmpty = true, invalidMessage = 'JSON请求格式无效' } = {}) {
  const raw = await request.text()
  if (!raw.trim()) {
    if (allowEmpty) return {}
    throw invalid(invalidMessage)
  }
  try {
    return JSON.parse(raw)
  } catch (err) {
    if (err instanceof SyntaxError) throw invalid(invalidMessage)
    throw err
  }
}

export async function readOptionalJson(request) {
  const raw = await request.text()
  if (raw === '') return undefined
  try {
    return JSON.parse(raw)
  } catch (err) {
    if (err instanceof SyntaxError) throw invalid('JSON请求格式无效')
    throw err
  }
}

export const queryOf = (request) => new URL(request.url).searchParams
export const trimStr = (value) => String(value ?? '').trim()

export function requireObject(input, message = '请提供资料对象') {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid(message)
  return input
}

export function parseJsonSafe(raw, fallback = null) {
  if (raw == null || raw === '') return fallback
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return fallback
  }
}

export function runTransaction(db, write) {
  db.exec('BEGIN')
  try {
    const value = write()
    db.exec('COMMIT')
    return value
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

export function assertRevision(row, expected, message = '记录已被更新，请刷新后重试') {
  if (expected === undefined || expected === null || expected === '') return
  if (Number(row?.revision) !== Number(expected)) {
    throw conflict(message, { revision: row?.revision, expected: Number(expected) })
  }
}

/**
 * Creates a route registrar bound to a plugin ctx and prefix (default API_PREFIX).
 * Eliminates duplicated try/catch/NamedApiError/JSON-parsing route boilerplate.
 */
export function createCaseRouter(ctx, { prefix = API_PREFIX, wrapOk = false, parsePost = false } = {}) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${prefix}${path}`,
    methods: Array.isArray(methods) ? methods : [methods],
    fetch: async (request) => {
      try {
        request.signal?.throwIfAborted?.()
        let input
        if (parsePost && request.method === 'POST') input = await readJsonBody(request)
        const result = await handler(request, input)
        if (result instanceof Response) return result
        return wrapOk ? okJson(result ?? {}) : jsonResponse(result)
      } catch (error) {
        return errorResponse(error)
      }
    },
  }))
}

export function mountRouteTable(ctx, routes, opts = {}) {
  const route = createCaseRouter(ctx, opts)
  for (const [path, methods, handler] of routes) route(path, methods, handler)
}
