/** Single source of truth for shared legal/patent/calc constants and helpers. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

export const NO_STORE_HEADERS = Object.freeze({ 'cache-control': 'no-store' })
export const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
})

export const API_PREFIX = Object.freeze({
  legal: '/api/juscite-legal',
  calc: '/api/juscite-calc',
  patent: '/api/juscite-patent',
  pluginApi: '/v1/dsh/plugin-api',
})

export const SUPERSEDED_CODES = new Set(['03', '04', '05'])
export const SUPERSEDED_STATUS_WORDS = new Set([
  ...SUPERSEDED_CODES,
  '已修改', '已废止', '已失效', 'amended', 'repealed', 'expired',
])
export const DATE8_RE = /^\d{8}$/
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export const WAL_PRAGMAS = 'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;'

export const dshHome = () => process.env.DSH_HOME || join(homedir(), '.dsh')

export function jsonResponse(body, status = 200, extraHeaders) {
  const headers = extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS
  return new Response(JSON.stringify(body), { status, headers })
}

export const codedError = (message, code, status = 400) => Object.assign(new Error(message), { code, status })
export function throwCode(code, status = 422) { throw codedError(code, code, status) }

export const trimText = (value) => (typeof value === 'string' ? value.trim() : '')
export const asPlainObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null)

export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false
  const parsed = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
}

export function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'))
}

export function assertNotAborted(signal, message = '操作已取消') {
  if (signal?.aborted) throw Object.assign(new Error(message), { name: 'AbortError', code: 'aborted' })
}

export function loadJsonFile(file, fallback) {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

export function saveJsonFile(file, data) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
}

export function registerJsonRoute(ctx, path, methods, handler, mapError) {
  return ctx.effect(() => ctx.connection.fetch.register({
    path,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const res = await handler(request)
        return res instanceof Response ? res : jsonResponse(res)
      } catch (err) {
        if (mapError) return mapError(err)
        const status = err instanceof SyntaxError ? 400 : (err?.status || 500)
        return jsonResponse({ ok: false, code: err?.code || 'internal_error', message: err?.message || String(err) }, status)
      }
    },
  }))
}
