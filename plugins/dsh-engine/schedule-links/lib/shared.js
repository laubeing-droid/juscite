/** Shared SSOT constants and helpers for @juscite/dsh-schedule-links. */
export const DAY_MS = 86_400_000
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export const SCHEDULE_API_PREFIX = '/api/juscite-schedule-links'
export const PLUGIN_API_PREFIX = '/v1/dsh/plugin-api'

export const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
export const nowIso = () => new Date().toISOString()
export const iso = (ms) => new Date(ms).toISOString()
export const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export function scheduleLinksError(message, status = 400) {
  const error = new Error(message)
  error.scheduleLinksStatus = status
  return error
}

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export const dayKey = (now = new Date()) => new Date(now.getTime() + 28_800_000).toISOString().slice(0, 10)
export const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10)

export function trueDate(value) {
  return typeof value === 'string' && DATE_RE.test(value)
    && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
}

export function isoDateTime(v) {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v))
    && (!/^\d{4}-\d{2}-\d{2}T/.test(v) || new Date(`${v.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) === v.slice(0, 10))
}

export function atomicTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function withSavepoint(db, name, fn) {
  db.exec(`SAVEPOINT ${name}`)
  try {
    const out = fn()
    db.exec(`RELEASE ${name}`)
    return out
  } catch (error) {
    db.exec(`ROLLBACK TO ${name}`)
    db.exec(`RELEASE ${name}`)
    throw error
  }
}
