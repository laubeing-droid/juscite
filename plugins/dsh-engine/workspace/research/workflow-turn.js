import { wsFail } from './core-utils.js'
import { runtimeBase, runtimeHeaders, readSseStream } from './core-transport.js'

const wfBase = () => runtimeBase((msg) => wsFail('runtime_unavailable', msg, 503))

async function ensureTurnThread(givenThreadId, title, signal) {
  if (givenThreadId) return givenThreadId
  const response = await fetch(new URL('/v1/threads', wfBase()), {
    method: 'POST',
    headers: runtimeHeaders(),
    body: JSON.stringify({ title, mode: 'agent' }),
    ...(signal ? { signal } : {}),
    redirect: 'error',
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw wsFail('thread_create_failed', String(payload?.message ?? payload?.error?.message ?? `创建会话HTTP ${response.status}`), 502)
  const threadId = payload?.id ?? ''
  if (!threadId) throw wsFail('thread_create_failed', '创建研究会话未返回 id', 502)
  return threadId
}

async function interruptWorkflowTurn(threadId, result, reason) {
  if (result._interrupted || !result.turnId) return
  result._interrupted = true
  try {
    const response = await fetch(new URL(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(result.turnId)}/interrupt`, wfBase()), {
      method: 'POST',
      headers: runtimeHeaders(),
      body: JSON.stringify({ discard: false, reason }),
      redirect: 'error',
    })
    if (!response.ok) result.interruptError = `interrupt HTTP ${response.status}`
  } catch (error) {
    result.interruptError = String(error?.message ?? error)
  }
}

function handleWorkflowSseEvent(event, state) {
  const { result, threadId, toolInputs, onDelta, onEvent } = state
  if (!event || typeof event !== 'object' || state.ignoreLate) return false
  if (event.turnId && result.turnId && event.turnId !== result.turnId) return false
  if (event.threadId && event.threadId !== threadId) return false
  const data = event.data ?? event
  if (typeof data.modelId === 'string') result.modelId = data.modelId
  if (event.kind === 'assistant_text_delta') {
    const chunk = data.item?.text
    if (typeof chunk === 'string' && chunk) {
      const nextItemId = data.item?.id ?? event.itemId ?? null
      if (nextItemId && state.currentItemId !== nextItemId) { result.text = ''; state.currentItemId = nextItemId }
      result.text += chunk
      onDelta?.(result.text)
    }
    return false
  }
  if (event.kind === 'item_created' && data.item?.kind === 'tool_call') {
    toolInputs.set(data.item.callId, data.item.arguments ?? null)
    return false
  }
  if (event.kind === 'approval_requested') {
    result.approvals.push({ callId: String(data.callId ?? data.item?.callId ?? ''), toolName: String(data.toolName ?? data.item?.toolName ?? '') })
    return false
  }
  if (event.kind === 'tool_call_finished') {
    const entry = {
      tool: String(data.toolName ?? ''), callId: String(data.callId ?? ''),
      input: toolInputs.get(data.callId) ?? data.input ?? null, output: data.item?.output ?? data.output ?? null,
      isError: data.item?.isError === true,
    }
    result.toolEvents.push(entry)
    try { onEvent?.(entry) } catch { /* 回调错误不掩盖回合终态 */ }
    return false
  }
  if (event.kind === 'usage' && data.usage) { result.usage = data.usage; return false }
  if (['turn_completed', 'turn_failed', 'turn_aborted'].includes(event.kind)) {
    result.terminalSeen = true
    if (event.kind === 'turn_completed') result.status = 'completed'
    else if (event.kind === 'turn_failed') { result.status = 'failed'; result.error = String(data.error ?? data.message ?? '回合失败') }
    else { result.status = 'aborted'; result.error = String(data.reason ?? '回合中止') }
    return true
  }
  return false
}

async function finishTurnOutcome(state, threadId, signal, abort, error) {
  const { result, timedOut } = state
  if (timedOut) {
    await interruptWorkflowTurn(threadId, result, 'guardrail-timeout')
    Object.assign(result, { status: 'timeout', code: 'delegate_timeout', error: 'delegate_timeout' })
    return result
  }
  if (signal?.aborted) {
    await interruptWorkflowTurn(threadId, result, signal.reason === 'disposed' ? 'disposed' : 'user-stop')
    Object.assign(result, { status: 'cancelled', code: 'cancelled' })
    return result
  }
  if (error) {
    if (abort.signal.aborted) { Object.assign(result, { status: 'aborted', error: error?.message || '回合中止' }); return result }
    throw error
  }
  if (!result.terminalSeen) {
    result.status = 'failed'
    if (!result.error) result.error = '回合连接中断'
  }
  return result
}

export async function runTurn({
  threadId: givenThreadId, title = '研究作业', prompt, clientRequestId, toolPolicy, memoryPolicy = 'none',
  signal, timeoutMs = 120000, onTurn, onDelta, onEvent,
} = {}) {
  const result = {
    threadId: givenThreadId ?? '', turnId: '', duplicate: false, text: '', toolEvents: [], approvals: [],
    usage: null, modelId: null, status: 'failed', error: '', code: '', terminalSeen: false, interruptError: '',
  }
  const threadId = await ensureTurnThread(givenThreadId, title, signal)
  result.threadId = threadId
  if (signal?.aborted) { Object.assign(result, { status: 'cancelled', code: 'cancelled' }); return result }
  const abort = new AbortController()
  const state = { result, threadId, toolInputs: new Map(), currentItemId: null, ignoreLate: false, timedOut: false, onDelta, onEvent }
  const onAbort = () => { state.ignoreLate = true; abort.abort('abort') }
  signal?.addEventListener('abort', onAbort, { once: true })
  let timer = null
  if (timeoutMs && Number.isFinite(timeoutMs)) {
    timer = setTimeout(() => { state.timedOut = true; state.ignoreLate = true; abort.abort('timeout') }, Math.max(1, timeoutMs))
    timer.unref?.()
  }
  try {
    const response = await fetch(new URL(`/v1/threads/${encodeURIComponent(threadId)}/turns`, wfBase()), {
      method: 'POST', headers: runtimeHeaders(), signal: abort.signal, redirect: 'error',
      body: JSON.stringify({ prompt, ...(clientRequestId ? { clientRequestId } : {}), ...(toolPolicy !== undefined ? { toolPolicy } : {}), ...(memoryPolicy ? { memoryPolicy } : {}) }),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) throw wsFail('turn_rejected', String(payload?.message ?? payload?.error?.message ?? `回合HTTP ${response.status}`), response.status || 502)
    result.turnId = payload?.turnId ?? payload?.id ?? ''
    result.duplicate = payload?.duplicate === true
    if (!result.turnId) throw wsFail('turn_not_accepted', '回合未被接纳', 502)
    onTurn?.({ threadId, turnId: result.turnId, duplicate: result.duplicate })
    if (abort.signal.aborted) return await finishTurnOutcome(state, threadId, signal, abort, null)
    await readSseStream(`/v1/threads/${encodeURIComponent(threadId)}/events?since_seq=0`, (ev) => handleWorkflowSseEvent(ev, state), abort.signal, {
      accept: true,
      makeError: (msg, status) => wsFail('sse_http_error', msg, status),
    })
    return await finishTurnOutcome(state, threadId, signal, abort, null)
  } catch (error) {
    return await finishTurnOutcome(state, threadId, signal, abort, error)
  } finally {
    if (timer) clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    delete result._interrupted
  }
}
