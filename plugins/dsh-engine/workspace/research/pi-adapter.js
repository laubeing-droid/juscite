/**
 * Juscite workspace — 法规深研 Pi 回合薄适配器（P05-W16 / A0307-A0346）。
 *
 * 职责：把原 Research client.chat(text, opts) 调用面薄映射到现产品 Pi 回合链：
 *   POST /v1/threads → POST /v1/threads/:id/turns →（SSE GET
 *   /v1/threads/:id/events?since_seq= 实读事件流）→ GET 真实 turn 终态；
 *   取消走现 POST /v1/threads/:id/turns/:turnId/interrupt（真实终结后台
 *   turn，不是只断 SSE）。
 *
 * 传输：仅本机 127.0.0.1 loopback（cases/leads.js businessRequest 纯运输段
 * 同款约束；本文件只取运输段，不引 leads 业务）。凭据带 JUSCITE_RUNTIME_TOKEN
 * bearer；无 Key 的失效响应原样透传错误（不冒充、不补造）。
 *
 * outputSchema（DSH-SCHEMA-PAYLOAD-02 拟新增）：runtime 尚未支持
 * responseSchema 透传 → 本适配器不发送该参数、不假称 strict 输出；调用方的
 * 结构校验照原算法在其后自行执行（原 raw-json + validate 链不变）。
 */

const LOOPBACK_HOST = '127.0.0.1'
/** DSH-SCHEMA-PAYLOAD-02 就位（runtime 支持 turn.responseSchema 透传）后置 true。 */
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

function runtimeBase() {
  const base = process.env.JUSCITE_RUNTIME_URL
  if (!base) throw new ResearchTransportError('本机业务接口未接通（JUSCITE_RUNTIME_URL 缺失）', { status: 503 })
  const url = new URL('/', base)
  if (url.protocol !== 'http:' || url.hostname !== LOOPBACK_HOST) {
    throw new ResearchTransportError('业务请求仅允许本机127.0.0.1', { status: 503 })
  }
  return base
}

function headers() {
  const out = { 'content-type': 'application/json' }
  if (process.env.JUSCITE_RUNTIME_TOKEN) out.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  return out
}

async function callJson(path, { method = 'GET', body, signal } = {}) {
  let response
  try {
    response = await fetch(new URL(path, runtimeBase()), {
      method,
      headers: headers(),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      redirect: 'error',
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw new ResearchTransportError('已取消', { cancelled: true })
    throw new ResearchTransportError(`业务接口连接失败：${error instanceof Error ? error.message : String(error)}`, { status: 503 })
  }
  let payload = null
  try { payload = await response.json() } catch { /* 非 JSON 原样按空体处理 */ }
  if (!response.ok) {
    const message = String(payload?.message ?? payload?.error?.message ?? `业务接口HTTP ${response.status}`)
    throw new ResearchTransportError(message, { status: response.status })
  }
  return payload
}

/** 读 SSE 帧流；每帧 data JSON 交给 onData，连接关闭或 signal 中止即返回。 */
async function readSseEvents(path, onData, signal) {
  const response = await fetch(new URL(path, runtimeBase()), { headers: headers(), signal, redirect: 'error' })
  if (!response.ok) throw new ResearchTransportError(`事件流HTTP ${response.status}`, { status: response.status })
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const pump = async () => {
    for (; ;) {
      const { done, value } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data:')) continue
          const raw = line.slice(5).trim()
          if (!raw) continue
          let decoded
          try { decoded = JSON.parse(raw) } catch { continue }
          for (const event of Array.isArray(decoded) ? decoded : [decoded]) onData(event)
        }
      }
    }
  }
  try {
    await pump()
  } catch (error) {
    if (error?.name !== 'AbortError') throw error
  }
}

/**
 * 运行一个真实 Pi 回合到终态。原 client.chat 调用点的薄映射。
 * @param {object} input
 * @param {string} input.prompt - 本回合提示词（原 text）。
 * @param {string[]} [input.tools] - 本回合允许的真实 toolId 白名单（allow 形态）。
 * @param {'none'|{allow:string[]}} [input.toolPolicy] - 原样透传；tools 与
 *   toolPolicy 并存时以 toolPolicy 为准。
 * @param {string} [input.modelId] - 回合模型选择（served catalog 内 id）。
 * @param {string} [input.threadId] - 复用已有线程（多阶段同 run 串行时给）。
 * @param {AbortSignal} [input.signal]
 * @param {number} [input.timeoutMs] - 首内容/空闲超时：超时即真实 interrupt。
 * @param {(tool,input,output,isError)=>void} [input.onToolResult] - 工具结果实时回调。
 * @param {(tool,output,input)=>boolean} [input.stopAfterToolResult] - 返回 true 即 interrupt。
 * @returns {Promise<{threadId,turnId,text,usage,toolEvents,status,error?}>}
 *   status: completed | failed | aborted | cancelled。
 */
export async function completeTurn(input = {}) {
  const { prompt, tools, toolPolicy, memoryPolicy, modelId, signal, timeoutMs, threadId, onToolResult, stopAfterToolResult } = input
  signal?.throwIfAborted()
  const abort = new AbortController()
  const onAbort = () => abort.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const controller = { threadId: threadId ?? '', turnId: '', text: '', usage: null, toolEvents: [], status: 'failed', error: undefined }
  let stoppedByToolResult = false
  // 技术储备原型语义：取消/超时先真实终结后台 turn，再把取消结果返回给调用方。
  const finalizeCancel = async (reason) => {
    if (controller.turnId && controller.threadId) {
      try { await callJson(`/v1/threads/${controller.threadId}/turns/${controller.turnId}/interrupt`, { method:'POST', body:{discard:false,reason} }) }
      catch (error) { controller.interruptError=error.message }
    }
  }
  try {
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
        // P07-W13（A0898/A1050）：严格仅选材料回合的 memoryPolicy 闭集透传（runtime 门校验 none）。
        ...(memoryPolicy !== undefined ? { memoryPolicy } : {}),
        ...(typeof modelId === 'string' && modelId && modelId !== 'auto' ? { model: modelId } : {}),
      },
      // 等启动回执取到真实 turnId，取消才能真正送达后台。
      signal: input.awaitStart ? AbortSignal.timeout(30000) : abort.signal,
    })
    controller.turnId = turn.turnId ?? turn.id
    input.onTurn?.({threadId:thread.id,turnId:controller.turnId})
    if(signal?.aborted) throw signal.reason
    let lastSeq = -1, itemId
    const toolInputs = new Map()
    let idleTimer = null
    let idleFired = false
    const resetIdle = () => {
      if (!timeoutMs || idleFired) return
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => {
        idleFired = true
        abort.abort()
      }, timeoutMs)
    }
    try {
      resetIdle()
      await readSseEvents(`/v1/threads/${thread.id}/events?since_seq=0`, (event) => {
        if (abort.signal.aborted) return
        if (event.turnId && controller.turnId && event.turnId !== controller.turnId) return
        if (event.threadId && event.threadId !== thread.id) return
        if (Number.isSafeInteger(event.seq)) {
          if (event.seq <= lastSeq) return
          lastSeq = event.seq
        }
        const data = event.data ?? event
        if (typeof data.modelId==='string') controller.modelId=data.modelId
        if (event.kind === 'assistant_text_delta') {
          const text = data.item?.text
          if (typeof text === 'string' && text) {
            const nextId = data.item.id ?? event.itemId
            if (itemId !== nextId) controller.text = ''
            itemId = nextId
            controller.text += text
            input.onDelta?.({text:controller.text,seq:event.seq,itemId})
            resetIdle()
          }
          return
        }
        if (event.kind === 'item_created' && data.item?.kind === 'tool_call') {
          toolInputs.set(data.item.callId, data.item.arguments ?? null)
          resetIdle()
          return
        }
        if (event.kind === 'tool_call_finished') {
          resetIdle()
          const toolEvent = {
            tool: data.toolName,
            input: toolInputs.get(data.callId) ?? null,
            output: data.item?.output,
            isError: data.item?.isError === true,
          }
          if(input.captureResult) input.captureResult(toolEvent,data.callId)
          controller.toolEvents.push(toolEvent)
          try { onToolResult?.(toolEvent.tool, toolEvent.output, toolEvent.input, toolEvent.isError) } catch { /* 回调错误不掩盖回合终态 */ }
          if (stopAfterToolResult?.(toolEvent.tool, toolEvent.output, toolEvent.input) === true) {
            stoppedByToolResult = true
            abort.abort()
          }
          return
        }
        if (event.kind === 'usage' && data.usage) { controller.usage = data.usage; return }
        if (['turn_completed', 'turn_failed', 'turn_aborted'].includes(event.kind)) {
          controller.status = event.kind === 'turn_completed' ? 'completed' : event.kind === 'turn_failed' ? 'failed' : 'aborted'
          if (event.kind === 'turn_failed') controller.error = String(data.error ?? data.message ?? '回合失败')
          if (idleTimer) clearTimeout(idleTimer)
          abort.abort()
        }
      }, abort.signal)
    } finally {
      if (idleTimer) clearTimeout(idleTimer)
    }
    if (idleFired && controller.status === 'failed') {
      await finalizeCancel('guardrail-timeout')
      controller.error = `连续 ${Math.ceil((timeoutMs ?? 0) / 1000)} 秒无实质活动，已停止该慢请求`
      return controller
    }
    if (signal?.aborted) {
      // 取消经 signal：先确认后台 turn 真实终结，再如实标 cancelled。
      await finalizeCancel(signal.reason === 'user-stop' ? 'user-stop' : 'disposed')
      controller.status = 'cancelled'
      return controller
    }
    if (stoppedByToolResult) {
      // stopAfterToolResult 触发的主动取消（非外部取消）：照技术储备原型 ChatAbortedError 语义上抛。
      await finalizeCancel('disposed')
      const error = new ResearchTransportError('已停止', { cancelled: true })
      error.stoppedAfterToolResult = true
      throw error
    }
    if (controller.status === 'completed') return controller
    if (controller.status === 'failed' && controller.error === undefined) {
      if(input.awaitStart)await finalizeCancel('disposed')
      controller.error = '模型回合失败'
    }
    return controller
  } catch (error) {
    if (signal?.aborted) {
      await finalizeCancel(signal.reason === 'user-stop' ? 'user-stop' : 'disposed')
      controller.status = 'cancelled'
      return controller
    }
    if(input.awaitStart&&controller.turnId&&!error?.stoppedAfterToolResult){
      await finalizeCancel('disposed')
      controller.error='回合连接中断'
      return controller
    }
    if (error instanceof ResearchTransportError && error.cancelled) {
      await finalizeCancel('disposed')
      controller.status = 'aborted'
      controller.error = error.message
      throw error
    }
    throw error
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

export const responseSchemaTransportSupported = () => RESPONSE_SCHEMA_TRANSPORT_SUPPORTED
