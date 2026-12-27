/**
 * Juscite workspace — 法规深研 Pi 回合薄适配器（P05-W16 / A0307-A0346）。
 *
 * 职责：把研究回合调用映射到本机 Pi 回合链：
 *   POST /v1/threads → POST /v1/threads/:id/turns → SSE 事件流 → 终态 / interrupt。
 * 传输仅本机 127.0.0.1 loopback，凭据带 JUSCITE_RUNTIME_TOKEN bearer。
 */
import { runtimeBase, runtimeHeaders, readSseStream } from './core-transport.js'

const RESPONSE_SCHEMA_TRANSPORT_SUPPORTED = false

/** transport error（与验证失败可区分——A0903 分账口径）。 */
export class ResearchTransportError extends Error {
  constructor(message, { status, cancelled = false } = {}) {
    super(message)
    this.name = 'ResearchTransportError'
    this.status = status
    this.cancelled = cancelled
  }
}

const transportErr = (msg, status = 503) => new ResearchTransportError(msg, { status })

async function callJson(path, { method = 'GET', body, signal } = {}) {
  let response
  try {
    response = await fetch(new URL(path, runtimeBase(transportErr)), {
      method,
      headers: runtimeHeaders(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      redirect: 'error',
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw new ResearchTransportError('已取消', { cancelled: true })
    throw transportErr(`业务接口连接失败：${error instanceof Error ? error.message : String(error)}`, 503)
  }
  let payload = null
  try { payload = await response.json() } catch { /* 非 JSON 原样按空体处理 */ }
  if (!response.ok) {
    const message = String(payload?.message ?? payload?.error?.message ?? `业务接口HTTP ${response.status}`)
    throw new ResearchTransportError(message, { status: response.status })
  }
  return payload
}

async function interruptTurn(controller, reason) {
  if (!controller.turnId || !controller.threadId) return
  try {
    await callJson(`/v1/threads/${controller.threadId}/turns/${controller.turnId}/interrupt`, {
      method: 'POST',
      body: { discard: false, reason },
    })
  } catch (error) {
    controller.interruptError = error.message
  }
}

async function startPiTurn(input, abort, controller) {
  const { prompt, tools, toolPolicy, memoryPolicy, modelId, threadId } = input
  const thread = threadId
    ? { id: threadId }
    : await callJson('/v1/threads', { method: 'POST', body: { title: '法规深研', mode: 'agent' }, signal: abort.signal })
  controller.threadId = thread.id
  const policy = toolPolicy !== undefined ? toolPolicy : Array.isArray(tools) && tools.length > 0 ? { allow: tools } : undefined
  const turn = await callJson(`/v1/threads/${thread.id}/turns`, {
    method: 'POST',
    body: {
      prompt,
      ...(policy !== undefined ? { toolPolicy: policy } : {}),
      ...(memoryPolicy !== undefined ? { memoryPolicy } : {}),
      ...(typeof modelId === 'string' && modelId && modelId !== 'auto' ? { model: modelId } : {}),
    },
    signal: input.awaitStart ? AbortSignal.timeout(30000) : abort.signal,
  })
  controller.turnId = turn.turnId ?? turn.id
  input.onTurn?.({ threadId: thread.id, turnId: controller.turnId })
  return thread.id
}

function handlePiSseEvent(event, state) {
  const { abort, controller, threadId, input, toolInputs, resetIdle, clearIdle } = state
  if (abort.signal.aborted) return true
  if (event.turnId && controller.turnId && event.turnId !== controller.turnId) return false
  if (event.threadId && event.threadId !== threadId) return false
  if (Number.isSafeInteger(event.seq)) {
    if (event.seq <= state.lastSeq) return false
    state.lastSeq = event.seq
  }
  const data = event.data ?? event
  if (typeof data.modelId === 'string') controller.modelId = data.modelId
  if (event.kind === 'assistant_text_delta') {
    const text = data.item?.text
    if (typeof text === 'string' && text) {
      const nextId = data.item.id ?? event.itemId
      if (state.itemId !== nextId) controller.text = ''
      state.itemId = nextId
      controller.text += text
      input.onDelta?.({ text: controller.text, seq: event.seq, itemId: state.itemId })
      resetIdle()
    }
    return false
  }
  if (event.kind === 'item_created' && data.item?.kind === 'tool_call') {
    toolInputs.set(data.item.callId, data.item.arguments ?? null)
    resetIdle()
    return false
  }
  if (event.kind === 'tool_call_finished') {
    resetIdle()
    const toolEvent = {
      tool: data.toolName,
      input: toolInputs.get(data.callId) ?? null,
      output: data.item?.output,
      isError: data.item?.isError === true,
    }
    if (input.captureResult) input.captureResult(toolEvent, data.callId)
    controller.toolEvents.push(toolEvent)
    try { input.onToolResult?.(toolEvent.tool, toolEvent.output, toolEvent.input, toolEvent.isError) } catch { /* 不掩盖终态 */ }
    if (input.stopAfterToolResult?.(toolEvent.tool, toolEvent.output, toolEvent.input) === true) {
      state.stoppedByToolResult = true
      abort.abort()
      return true
    }
    return false
  }
  if (event.kind === 'usage' && data.usage) { controller.usage = data.usage; return false }
  if (['turn_completed', 'turn_failed', 'turn_aborted'].includes(event.kind)) {
    controller.status = event.kind === 'turn_completed' ? 'completed' : event.kind === 'turn_failed' ? 'failed' : 'aborted'
    if (event.kind === 'turn_failed') controller.error = String(data.error ?? data.message ?? '回合失败')
    clearIdle()
    abort.abort()
    return true
  }
  return false
}

async function resolveTurnResult(state) {
  const { input, controller, signal, timeoutMs } = state
  if (state.idleFired && controller.status === 'failed') {
    await interruptTurn(controller, 'guardrail-timeout')
    controller.error = `连续 ${Math.ceil((timeoutMs ?? 0) / 1000)} 秒无实质活动，已停止该慢请求`
    return controller
  }
  if (signal?.aborted) {
    await interruptTurn(controller, signal.reason === 'user-stop' ? 'user-stop' : 'disposed')
    controller.status = 'cancelled'
    return controller
  }
  if (state.stoppedByToolResult) {
    await interruptTurn(controller, 'disposed')
    const error = new ResearchTransportError('已停止', { cancelled: true })
    error.stoppedAfterToolResult = true
    throw error
  }
  if (controller.status === 'completed') return controller
  if (controller.status === 'failed' && controller.error === undefined) {
    if (input.awaitStart) await interruptTurn(controller, 'disposed')
    controller.error = '模型回合失败'
  }
  return controller
}

async function handleTurnError(error, input, controller, signal) {
  if (signal?.aborted) {
    await interruptTurn(controller, signal.reason === 'user-stop' ? 'user-stop' : 'disposed')
    controller.status = 'cancelled'
    return controller
  }
  if (input.awaitStart && controller.turnId && !error?.stoppedAfterToolResult) {
    await interruptTurn(controller, 'disposed')
    controller.error = '回合连接中断'
    return controller
  }
  if (error instanceof ResearchTransportError && error.cancelled) {
    await interruptTurn(controller, 'disposed')
    controller.status = 'aborted'
    controller.error = error.message
    throw error
  }
  throw error
}

/** 运行一个真实 Pi 回合到终态。 */
export async function completeTurn(input = {}) {
  const { signal, timeoutMs, threadId } = input
  signal?.throwIfAborted()
  const abort = new AbortController()
  const onAbort = () => abort.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const controller = { threadId: threadId ?? '', turnId: '', text: '', usage: null, toolEvents: [], status: 'failed', error: undefined }
  let idleTimer = null
  const state = {
    input, abort, controller, signal, timeoutMs, threadId: '', lastSeq: -1, itemId: undefined,
    toolInputs: new Map(), idleFired: false, stoppedByToolResult: false,
    clearIdle: () => { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null } },
    resetIdle: () => {
      if (!timeoutMs || state.idleFired) return
      state.clearIdle()
      idleTimer = setTimeout(() => { state.idleFired = true; abort.abort() }, timeoutMs)
    },
  }
  try {
    state.threadId = await startPiTurn(input, abort, controller)
    if (signal?.aborted) throw signal.reason
    try {
      state.resetIdle()
      await readSseStream(`/v1/threads/${state.threadId}/events?since_seq=0`, (ev) => handlePiSseEvent(ev, state), abort.signal, { makeError: transportErr })
    } finally {
      state.clearIdle()
    }
    return await resolveTurnResult(state)
  } catch (error) {
    return await handleTurnError(error, input, controller, signal)
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

export const responseSchemaTransportSupported = () => RESPONSE_SCHEMA_TRANSPORT_SUPPORTED
