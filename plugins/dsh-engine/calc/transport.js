import { calcError } from './arithmetic.js'

/** Local platform relay only. Account headers are captured by the admitted caller. */
export async function runtimeJson(path, body, signal, requestHeaders = {}) {
  const base = process.env.JUSCITE_RUNTIME_URL
  if (!base) throw calcError('JUSCITE_RUNTIME_URL 缺失，既有计算器/案件接口未接线', 503)
  const url = new URL(path, base)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw calcError('本机业务回环仅允许 http://127.0.0.1，拒绝向外部目标发送请求', 503)
  const headers = { 'content-type': 'application/json' }
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const cookie = new Headers(requestHeaders).get('cookie')
  if (cookie) headers.cookie = cookie
  const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, redirect: 'error' })
  const payload = await response.json()
  if (!response.ok) throw calcError(payload.error?.message ?? payload.message ?? payload.error ?? `计算接口错误 HTTP ${response.status}`, response.status)
  return payload
}
