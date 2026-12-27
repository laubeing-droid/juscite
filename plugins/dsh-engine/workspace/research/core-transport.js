import { wsError } from './core-utils.js'

export const LOOPBACK_HOST = '127.0.0.1'

export function runtimeBase(makeError = (msg) => wsError(msg, 503)) {
  const base = process.env.JUSCITE_RUNTIME_URL
  if (!base) throw makeError('本机业务接口未接通（JUSCITE_RUNTIME_URL 缺失）')
  const url = new URL('/', base)
  if (url.protocol !== 'http:' || url.hostname !== LOOPBACK_HOST) {
    throw makeError('业务请求仅允许本机127.0.0.1')
  }
  return base
}

export function runtimeHeaders(extra = {}, requestHeaders) {
  const out = { 'content-type': 'application/json' }
  const cookie = requestHeaders?.get?.('cookie')
  if (cookie) out.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) {
    out.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  }
  return { ...out, ...extra }
}

/** 本机 loopback JSON 请求（仅 127.0.0.1 + runtime bearer）。 */
export async function loopback(path, { method = 'GET', body, signal, requestHeaders } = {}) {
  const url = new URL(path, runtimeBase())
  let response
  try {
    response = await fetch(url, {
      method,
      headers: runtimeHeaders({}, requestHeaders),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      redirect: 'error',
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw wsError(`业务接口连接失败：${error instanceof Error ? error.message : String(error)}`, 503)
  }
  let payload = null
  try { payload = await response.json() } catch { /* 非 JSON 按空体 */ }
  if (!response.ok) {
    const fallback = typeof payload?.error === 'string' ? payload.error : undefined
    const msg = String(payload?.message ?? payload?.error?.message ?? fallback ?? `业务接口HTTP ${response.status}`)
    throw wsError(msg, response.status)
  }
  return payload
}

/** 交付服务默认本机回环 fetch（只许 127.0.0.1）。 */
export function defaultDeliveryFetch(url, init = {}) {
  const base = process.env.JUSCITE_RUNTIME_URL
  if (!base) return Promise.reject(new Error('docs 服务不可达：JUSCITE_RUNTIME_URL 缺失'))
  const target = new URL(url, base)
  if (target.protocol !== 'http:' || target.hostname !== LOOPBACK_HOST) {
    return Promise.reject(new Error('docs 服务仅允许本机 127.0.0.1'))
  }
  return fetch(target, { ...init, headers: runtimeHeaders(init.headers ?? {}), redirect: 'error' })
}

function dispatchSseFrame(frame, onData) {
  for (const line of frame.split('\n')) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw) continue
    let decoded
    try { decoded = JSON.parse(raw) } catch { continue }
    for (const event of Array.isArray(decoded) ? decoded : [decoded]) {
      if (onData(event) === true) return true
    }
  }
  return false
}

/** 读 SSE 帧流；每帧 data JSON 交给 onData（返回 true 即提前结束）。 */
export async function readSseStream(path, onData, signal, { accept = false, makeError } = {}) {
  const extra = accept ? { accept: 'text/event-stream' } : {}
  let response
  try {
    response = await fetch(new URL(path, runtimeBase(makeError)), {
      headers: runtimeHeaders(extra),
      signal,
      redirect: 'error',
    })
  } catch (error) {
    if (error?.name === 'AbortError') return
    throw error
  }
  if (!response.ok) {
    const err = makeError ? makeError(`事件流HTTP ${response.status}`, response.status) : wsError(`事件流HTTP ${response.status}`, response.status)
    throw err
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      let idx
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 2)
        if (dispatchSseFrame(frame, onData)) return
      }
    }
  } catch (error) {
    if (error?.name !== 'AbortError') throw error
  } finally {
    try { await reader.cancel() } catch { /* 已结束 */ }
  }
}
