// Playbook Pi runtime transport & timeout helpers.
import { newId } from '../shared/server-utils.js'
import { PlaybookRequestError } from '../upstream/playbooks.schemas.js'

const DEFAULT_PLAYBOOK_COMPILATION_TIMEOUT_MS = 300_000

export async function businessRequest(path, body, requestHeaders, signal) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw new PlaybookRequestError('本机业务接口未接通', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new PlaybookRequestError('业务请求仅允许本机127.0.0.1', 503)
  const headers = { 'content-type': 'application/json' }
  const cookie = new Headers(requestHeaders || undefined).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST', headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal, redirect: 'error',
  })
  const result = await response.json()
  if (!response.ok) {
    throw new PlaybookRequestError(typeof result.error === 'string' ? result.error : result.error?.message || result.message || `业务接口HTTP ${response.status}`, response.status)
  }
  return result
}

export async function withCompilationTimeout(promise, timeoutMs) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`模型未在 ${timeoutMs}ms 内响应。`)
          error.name = 'TimeoutError'
          reject(error)
        }, timeoutMs)
      }),
    ])
  } finally { if (timer) clearTimeout(timer) }
}

export function playbookCompilationTimeoutMs(configured = process.env.PLAYBOOK_COMPILATION_TIMEOUT_MS?.trim() || process.env.LLM_REQUEST_TIMEOUT_MS?.trim()) {
  const value = Number(configured)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_PLAYBOOK_COMPILATION_TIMEOUT_MS
}

export async function piBeginTurn(prompt, title, signal) {
  const thread = await businessRequest('/v1/threads', { title, mode: 'agent' }, undefined, signal)
  if (typeof thread.id !== 'string' || !thread.id) throw new PlaybookRequestError('Pi会话接口未返回真实ID', 502)
  const turn = await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns`, {
    prompt, displayText: title, mode: 'agent', toolPolicy: 'none', clientRequestId: newId(),
  }, undefined, signal)
  if (typeof turn.turnId !== 'string' || !turn.turnId) throw new PlaybookRequestError('Pi回合接口未返回真实ID', 502)
  return { threadId: thread.id, turnId: turn.turnId }
}

export async function piTurnStatus(threadId, turnId, signal) {
  return businessRequest(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, undefined, undefined, signal)
}

export async function piInterrupt(threadId, turnId, reason) {
  try {
    await businessRequest(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`, { discard: false, reason })
    return true
  } catch { return false }
}

export async function piWaitTurn(threadId, turnId, signal, deadlineMs = 10 * 60 * 1000) {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    const value = await piTurnStatus(threadId, turnId, signal)
    if (signal?.aborted) throw Object.assign(new Error('审查已停止接收结果'), { name: 'AbortError' })
    if (['failed', 'aborted'].includes(value.status)) throw new PlaybookRequestError(value.error || `Pi回合${value.status}，未取得结果`, 502)
    if (value.status === 'completed') {
      const text = value.items?.filter(item => item.kind === 'assistant_text').map(item => item.text || '').filter(Boolean).at(-1)
      if (!text) throw new PlaybookRequestError('模型完成回合但没有正文，未接纳空结果', 502)
      return text
    }
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error('模型回合超过十分钟，未接纳结果；可核对回合后重试')
}

export async function completeViaPi(prompt, title, signal) {
  const { threadId, turnId } = await piBeginTurn(prompt, title, signal)
  const text = await piWaitTurn(threadId, turnId, signal)
  return { text, threadId, turnId }
}
