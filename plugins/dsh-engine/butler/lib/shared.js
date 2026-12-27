/** Shared helpers and SSOT constants for @juscite/dsh-butler. */
export const PROVIDER_BASE = '/v1/dsh/plugin-api/api/juscite-data-provider'
export const PLUGIN_API_PREFIX = '/v1/dsh/plugin-api'
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
export const PRIORITIES = Object.freeze(['low', 'normal', 'high'])
export const DAY_MS = 86_400_000

export function butlerError(message, status = 400, code) {
  const error = new Error(message)
  error.butlerStatus = status
  if (code) error.code = code
  return error
}

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export async function readJsonBody(request, message = '请求体必须是 JSON', onError) {
  try {
    return await request.json()
  } catch {
    throw onError ? onError(message) : butlerError(message, 400)
  }
}

export function todayIso(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export const compactAsOf = (dateIso) => dateIso.replaceAll('-', '')
export const validDailyTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
export const datePartOf = (iso) => {
  const s = String(iso ?? '')
  return DATE_RE.test(s.slice(0, 10)) ? s.slice(0, 10) : ''
}

export function validDateString(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export function dayDiff(toIso, fromIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS)
}

export function dailyTimeReached(dailyTime, now = new Date()) {
  const [h, m] = String(dailyTime).split(':').map(Number)
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m
}

export function isoWeekKeyOf(today) {
  if (!validDateString(today)) throw butlerError('today 须为 YYYY-MM-DD', 400)
  const date = new Date(`${today}T00:00:00Z`)
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((date - yearStart) / DAY_MS) + 1) / 7)
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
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

export function resolveBaseUrl(config) {
  if (typeof config?.baseUrl === 'string' && config.baseUrl.trim() !== '') {
    return config.baseUrl.trim().replace(/\/+$/, '')
  }
  const fromEnv = typeof process.env.JUSCITE_RUNTIME_URL === 'string' ? process.env.JUSCITE_RUNTIME_URL.trim() : ''
  return fromEnv === '' ? '' : fromEnv.replace(/\/+$/, '')
}

function isLoopbackHttp(url) {
  return url.protocol === 'http:' && !url.username && !url.password && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
}

export async function providerRead(baseUrl, path, credentials = {}, prefix = PROVIDER_BASE, method = 'GET') {
  if (baseUrl === '') throw butlerError('提供方回环地址不可用：JUSCITE_RUNTIME_URL 未设置（serve-entry 注入面缺失）', 503)
  const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
  const base = new URL(baseUrl)
  if (!isLoopbackHttp(base)) throw butlerError('提供方只允许本机 HTTP', 503)
  let res
  try {
    const cookie = new Headers(credentials).get('cookie')
    res = await fetch(`${baseUrl}${prefix}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
        ...(cookie ? { cookie } : {}),
      },
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    })
  } catch (error) {
    throw butlerError(`提供方读失败 ${path}: ${error instanceof Error ? error.message : String(error)}`, 502)
  }
  return { status: res.status, body: await res.json().catch(() => null) }
}

export async function safeProviderRead(config, path, request, bodyData) {
  const base = resolveBaseUrl(config)
  if (base === '') return { status: 0, body: null }
  let url
  try { url = new URL(path, base) } catch { return { status: 0, body: null } }
  if (!isLoopbackHttp(url)) return { status: 0, body: null }
  const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
  try {
    const res = await fetch(url, {
      method: bodyData ? 'POST' : 'GET',
      ...(bodyData ? { body: JSON.stringify(bodyData) } : {}),
      headers: {
        accept: 'application/json',
        ...(bodyData ? { 'content-type': 'application/json' } : {}),
        ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
        ...(request?.headers.get('cookie') ? { cookie: request.headers.get('cookie') } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return { status: 0, body: null }
  }
}
