/**
 * P13-W152 A1298：文书侧栏运行流投影（游标重放 / 多端附着 / 掉线续接）。
 *
 * 约束（与施工单一致）：
 *  - 只消费宿主事件投影（经 docs 已鉴权 SSE 路由或注入 transport），不向 webview 发
 *    runtime 凭据；连接关闭/组件卸载只停订阅，不停止运行、不重新 POST 回合。
 *  - 游标以「末已应用 seq」为准：from = 首个欲读帧（适配 since_seq = from - 1）。
 *  - 帧所属 turnId 在入批前绑定（不从累计 delta 反推）；只投影绑定回合的事件，
 *    其他回合/未授权文档事件一律丢弃；线程序号自然间隙不视为错误。
 *  - 终态只输出一份：Stop（interrupt reason=user-stop）才映射用户取消；错误、
 *    预算、超时、退出等 turn_aborted 不伪装成用户取消。
 *  - 待答工具调用按真实 pending callId + 文档/回合谓词重放，已答/超时/撤销跳过；
 *    双订阅同时看到 pending 时由同一文档 owner 对 callId 单执行、重复返同回执。
 */

export const REVISION_RUN_RETENTION_MS = 60000
const USER_CANCEL_REASONS = new Set(['user-stop', 'user_stop', 'user-cancel', 'user_cancel', 'cancelled_by_user'])

const fail = (code, message) => {
  const error = new Error(message)
  error.code = code
  return error
}

function normalizeFrame(raw) {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') {
    let data = raw
    try { data = JSON.parse(raw) } catch { return null }
    return normalizeFrame(data)
  }
  if (typeof raw !== 'object') return null
  // 兼容 SSE 解析出的 {id, event, data} 形状
  if (raw.kind === undefined && raw.type === undefined && raw.data !== undefined) {
    let payload = raw.data
    if (typeof payload === 'string') { try { payload = JSON.parse(payload) } catch { return null } }
    if (!payload || typeof payload !== 'object') return null
    const seq = Number(raw.id ?? payload.seq)
    return { ...payload, seq: Number.isFinite(seq) ? seq : payload.seq, kind: payload.kind ?? raw.event ?? payload.type }
  }
  return { ...raw }
}

/** 极简 SSE 增量解析：按空行分帧，注释行丢弃；解析 {id,event,data}。 */
export function createSseParser(onFrame) {
  let buffer = ''
  const emitBlock = block => {
    const frame = {}
    const dataLines = []
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue
      const index = line.indexOf(':')
      const field = index < 0 ? line : line.slice(0, index)
      let value = index < 0 ? '' : line.slice(index + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'data') dataLines.push(value)
      else if (field === 'id') frame.id = value
      else if (field === 'event') frame.event = value
    }
    if (!dataLines.length) return
    frame.data = dataLines.join('\n')
    onFrame(frame)
  }
  return {
    push(chunk) {
      buffer += String(chunk ?? '')
      let match = /\r?\n\r?\n/.exec(buffer)
      while (match) {
        const block = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        emitBlock(block)
        match = /\r?\n\r?\n/.exec(buffer)
      }
    },
    end() { if (buffer.trim()) emitBlock(buffer); buffer = '' },
  }
}

/**
 * 文档 owner 侧的待答调用单执行器：以 (documentId, callId) 为键，同一 callId 并发/重复
 * 调用共享同一 Promise 与同一回执；已答/超时/撤销标记后重放直接跳过。
 */
export function createClientToolCallOwner({ now = () => Date.now(), timeoutMs = 30000, execute } = {}) {
  const calls = new Map()
  const keyOf = ({ documentId, callId }) => `${documentId ?? ''}:${callId}`
  return {
    async dispatch(input = {}) {
      const { documentId, callId, turnId, frame } = input
      if (typeof callId !== 'string' || !callId) return { callId: null, status: 'invalid', skipped: true }
      const key = keyOf({ documentId, callId })
      const existing = calls.get(key)
      if (existing) {
        if (['answered', 'expired', 'cancelled', 'failed'].includes(existing.status)) {
          return { callId, documentId, turnId, status: existing.status, skipped: true, duplicate: true, ...(existing.receipt !== undefined ? { receipt: existing.receipt } : {}) }
        }
        const receipt = await existing.promise
        return { callId, documentId, turnId, status: 'answered', duplicate: true, receipt }
      }
      const createdAt = now()
      const record = { status: 'pending', createdAt, expiresAt: createdAt + timeoutMs, receipt: undefined, promise: null }
      calls.set(key, record)
      if (timeoutMs === 0 || record.expiresAt <= createdAt) {
        record.status = 'expired'
        record.promise = Promise.resolve(null)
        return { callId, documentId, turnId, status: 'expired', skipped: true }
      }
      const runner = typeof input.execute === 'function' ? input.execute : execute
      if (typeof runner !== 'function') throw fail('client_tool_executor_missing', '待答工具调用缺少执行器')
      record.status = 'running'
      record.promise = Promise.resolve().then(() => runner({ documentId, callId, turnId, frame }))
        .then(receipt => {
          record.status = 'answered'
          record.receipt = receipt
          return receipt
        }, error => {
          record.status = 'failed'
          record.error = error
          throw error
        })
      const receipt = await record.promise
      return { callId, documentId, turnId, status: 'answered', duplicate: false, executed: true, receipt }
    },
    resolve(callId, status = 'answered', extra = {}, documentId = undefined) {
      const keys = documentId === undefined
        ? [...calls.keys()].filter(key => key.endsWith(':' + callId))
        : [keyOf({ documentId, callId })]
      for (const key of keys) {
        const record = calls.get(key)
        if (!record) {
          calls.set(key, { status, createdAt: now(), expiresAt: now() + timeoutMs, receipt: extra.receipt, promise: Promise.resolve(extra.receipt ?? null) })
          continue
        }
        if (record.status === 'running' || record.status === 'pending') record.status = status
        if (extra.receipt !== undefined) record.receipt = extra.receipt
      }
    },
    statusOf(callId, documentId = undefined) {
      const record = documentId === undefined
        ? [...calls.entries()].find(([key]) => key.endsWith(':' + callId))?.[1]
        : calls.get(keyOf({ documentId, callId }))
      return record ? record.status : 'unknown'
    },
    size() { return calls.size },
  }
}

/** 默认 transport：用已鉴权 docs 插件路由（SSE 或 JSON 回放 GET）；不带 runtime 凭据。 */
export function createRevisionRunTransport({ basePath = '/v1/dsh/plugin-api/api/juscite-docs', fetchImpl, requestJson, query = 'docx/chat/events' } = {}) {
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null)
  const eventUrl = ({ documentId, threadId, turnId, sinceSeq, format }) => {
    const params = new URLSearchParams()
    if (documentId) params.set('documentId', documentId)
    params.set('threadId', threadId)
    if (turnId) params.set('turnId', turnId)
    params.set('since_seq', String(Math.max(0, Number(sinceSeq ?? 1) - 1)))
    if (format) params.set('format', format)
    return `${basePath}/${query}?${params.toString()}`
  }
  return {
    async fetchEvents(binding) {
      const path = eventUrl({ ...binding, format: 'json' })
      if (requestJson) return requestJson(path, 'GET')
      if (!doFetch) throw fail('revision_run_transport_missing', '缺少事件回放传输（fetch/requestJson）')
      const response = await doFetch(path, { method: 'GET', headers: { accept: 'application/json' } })
      if (!response.ok) throw fail('revision_run_replay_failed', `事件回放失败 HTTP ${response.status}`)
      return response.json()
    },
    subscribe(binding, handlers) {
      if (!doFetch) {
        if (requestJson) {
          let stopped = false
          const timer = setInterval(async () => {
            if (stopped) return
            try {
              const page = await requestJson(eventUrl({ ...binding, format: 'json' }), 'GET')
              for (const ev of page?.events ?? page?.frames ?? []) handlers.onFrame(ev)
            } catch (error) { handlers.onError?.(error) }
          }, binding.pollMs ?? 500)
          return () => { stopped = true; clearInterval(timer); handlers.onClose?.() }
        }
        throw fail('revision_run_transport_missing', '缺少事件订阅传输')
      }
      const controller = new AbortController()
      let closed = false
      const parser = createSseParser(frame => handlers.onFrame(frame))
      doFetch(eventUrl(binding), { method: 'GET', headers: { accept: 'text/event-stream' }, signal: controller.signal })
        .then(async response => {
          if (!response.ok) { handlers.onError?.(fail('revision_run_stream_failed', `事件流失败 HTTP ${response.status}`)); return }
          if (!response.body) return
          const reader = response.body.getReader()
          const decoder = new TextDecoder()
          for (;;) {
            const { done, value } = await reader.read()
            if (done || closed) break
            parser.push(decoder.decode(value, { stream: true }))
          }
          parser.end()
        })
        .catch(error => { if (!closed && error?.name !== 'AbortError') handlers.onError?.(error) })
        .finally(() => { if (!closed) handlers.onClose?.() })
      return () => { closed = true; controller.abort(); handlers.onClose?.() }
    },
  }
}

/**
 * createRevisionRun({threadId, turnId, fromSeq}) — attach / replay / onFrame / detach。
 * fromSeq = 首个欲读帧（默认 1）；适配服务端 since_seq = fromSeq - 1。
 */
export function createRevisionRun({
  threadId, turnId, fromSeq = 1, documentId, transport = null,
  onFrame = null, onTerminal = null, onClientToolCall = null, onError = null,
  clientToolCallOwner = null, reconnectDelayMs = 1000, maxReconnectAttempts = 3,
  now = () => Date.now(),
} = {}) {
  if (typeof threadId !== 'string' || !threadId.trim()) throw fail('revision_run_binding_required', 'threadId is required')
  if (typeof turnId !== 'string' || !turnId.trim()) throw fail('revision_run_binding_required', 'turnId is required')
  if (!Number.isSafeInteger(fromSeq) || fromSeq < 1) throw fail('revision_run_cursor_invalid', 'fromSeq 必须是 >=1 的整数')

  let nextFromSeq = fromSeq
  let lastAppliedSeq = fromSeq - 1
  const appliedSeqs = new Set()
  const appliedFrames = []
  const queue = []
  let flushing = false
  let terminal = null
  let status = 'pending'
  let text = ''
  let detached = true
  let disposed = false
  let activeTransport = transport
  let detachSubscription = null
  let reconnectTimer = null
  let reconnectAttempts = 0
  let resumePromise = null
  const subscribers = new Set()
  const dispatchedCalls = new Set()

  const emitFrame = bound => {
    for (const listener of subscribers) {
      try { listener(bound) } catch { /* 订阅者异常不影响游标 */ }
    }
  }

  const attachBinding = frame => ({
    ...frame,
    boundThreadId: threadId,
    boundTurnId: turnId,
    frameTurnId: frame.turnId ?? null,
    boundSeq: frame.seq,
  })

  const pendingOf = frame => {
    const kind = frame.kind
    if (!['client_tool_call', 'tool_call_ready', 'tool_call_started', 'item_created', 'item_updated', 'item_completed'].includes(kind)) return null
    const item = frame.item ?? frame.data?.item
    if (kind === 'client_tool_call' || kind === 'tool_call_ready') {
      const callId = frame.callId ?? frame.data?.callId ?? item?.callId
      if (typeof callId !== 'string' || !callId) return null
      return { callId, status: frame.status ?? frame.data?.status ?? item?.status ?? 'pending', documentId: frame.documentId ?? frame.data?.documentId ?? item?.documentId }
    }
    if (!item || item.kind !== 'tool_call') return null
    const callId = item.callId ?? frame.callId ?? frame.data?.callId
    if (typeof callId !== 'string' || !callId) return null
    const rawStatus = item.status ?? frame.status ?? frame.data?.status
    if (!['pending', 'running', 'completed', 'failed', 'aborted', 'cancelled', 'expired', 'answered'].includes(rawStatus)) return null
    return { callId, status: rawStatus, documentId: item.documentId ?? frame.documentId ?? frame.data?.documentId }
  }

  const mapPendingStatus = value => {
    if (value === 'answered' || value === 'completed' || value === 'failed') return 'answered'
    if (value === 'expired') return 'expired'
    if (value === 'cancelled' || value === 'aborted' || value === 'revoked') return 'cancelled'
    return null
  }

  const handlePending = bound => {
    const pending = pendingOf(bound)
    if (!pending) return
    const closed = mapPendingStatus(pending.status)
    if (closed) {
      if (clientToolCallOwner) clientToolCallOwner.resolve(pending.callId, closed, {}, pending.documentId ?? documentId)
      return
    }
    if (pending.status !== 'pending' && pending.status !== 'running') return
    if (documentId && pending.documentId && pending.documentId !== documentId) return
    if (dispatchedCalls.has(pending.callId)) return
    dispatchedCalls.add(pending.callId)
    const payload = { callId: pending.callId, documentId: pending.documentId ?? documentId, turnId, frame: bound }
    if (clientToolCallOwner) {
      const result = clientToolCallOwner.dispatch({
        ...payload,
        ...(typeof onClientToolCall === 'function' ? { execute: input => onClientToolCall(input) } : {}),
      })
      if (result && typeof result.catch === 'function') result.catch(error => onError?.(error))
    } else if (typeof onClientToolCall === 'function') {
      Promise.resolve().then(() => onClientToolCall(payload)).catch(error => onError?.(error))
    }
  }

  const mapTerminal = bound => {
    if (bound.kind === 'turn_completed') return { status: 'completed', userCancelled: false, seq: bound.seq }
    if (bound.kind === 'turn_failed') return { status: 'failed', userCancelled: false, error: bound.error ?? bound.message ?? bound.data?.error ?? 'turn_failed', seq: bound.seq }
    if (bound.kind === 'turn_aborted') {
      const reason = bound.reason ?? bound.data?.reason ?? ''
      if (USER_CANCEL_REASONS.has(reason)) return { status: 'cancelled', userCancelled: true, reason, seq: bound.seq }
      return { status: 'error', userCancelled: false, reason: reason || 'aborted', error: reason || 'aborted', seq: bound.seq }
    }
    return null
  }

  const applyFrame = bound => {
    if (Number.isFinite(bound.seq)) {
      if (bound.seq < fromSeq) return { applied: false, reason: 'before_cursor' }
      if (appliedSeqs.has(bound.seq)) return { applied: false, reason: 'duplicate' }
      if (bound.seq <= lastAppliedSeq) return { applied: false, reason: 'duplicate' }
    }
    appliedSeqs.add(bound.seq)
    lastAppliedSeq = Math.max(lastAppliedSeq, bound.seq)
    nextFromSeq = lastAppliedSeq + 1
    appliedFrames.push(bound)
    if (bound.kind === 'assistant_text_delta') {
      const delta = bound.text ?? bound.delta ?? bound.data?.delta ?? bound.data?.text ?? bound.item?.text ?? ''
      if (typeof delta === 'string') text += delta
    }
    if (status === 'pending' || status === 'running') status = 'running'
    handlePending(bound)
    const mapped = mapTerminal(bound)
    if (mapped && !terminal) {
      terminal = mapped
      status = mapped.status
      if (typeof onTerminal === 'function') {
        try { onTerminal({ ...mapped, turnId, threadId }) } catch (error) { onError?.(error) }
      }
    }
    if (typeof onFrame === 'function') {
      try { onFrame(bound) } catch (error) { onError?.(error) }
    }
    emitFrame(bound)
    return { applied: true, seq: bound.seq }
  }

  const acceptFiltered = bound => {
    if (typeof bound.threadId === 'string' && bound.threadId !== threadId) return false
    if (bound.frameTurnId !== turnId) return false
    if (documentId && typeof bound.documentId === 'string' && bound.documentId !== documentId) return false
    if (typeof bound.seq !== 'number' || !Number.isFinite(bound.seq)) return false
    return true
  }

  const processRaw = (raw, { defer = false } = {}) => {
    const normalized = normalizeFrame(raw)
    if (!normalized) return { applied: false, reason: 'invalid_frame' }
    const bound = attachBinding(normalized) // 入批前绑定所属回合
    if (!acceptFiltered(bound)) {
      return { applied: false, reason: typeof bound.threadId === 'string' && bound.threadId !== threadId ? 'thread_mismatch' : bound.frameTurnId !== turnId ? 'other_turn' : documentId && typeof bound.documentId === 'string' && bound.documentId !== documentId ? 'document_mismatch' : 'seq_missing' }
    }
    if (defer) { queue.push(bound); return { applied: false, queued: true } }
    return applyFrame(bound)
  }

  const flush = () => {
    if (flushing) return
    flushing = true
    try {
      while (queue.length) applyFrame(queue.shift())
    } finally { flushing = false }
  }

  const replay = frames => {
    const list = Array.isArray(frames) ? frames : Array.isArray(frames?.events) ? frames.events : Array.isArray(frames?.frames) ? frames.frames : []
    const results = []
    for (const raw of list) {
      const normalized = normalizeFrame(raw)
      if (!normalized) continue
      const bound = attachBinding(normalized)
      if (!acceptFiltered(bound)) continue
      results.push(applyFrame(bound))
    }
    return results
  }

  const bindingOf = () => ({ threadId, turnId, ...(documentId ? { documentId } : {}) })

  const clearReconnect = () => { if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null } }

  const scheduleReconnect = () => {
    if (detached || disposed || terminal || reconnectTimer) return
    if (reconnectAttempts >= maxReconnectAttempts) {
      if (typeof onError === 'function') onError(fail('revision_run_reconnect_exhausted', '事件流重连次数已用尽'))
      return
    }
    reconnectAttempts += 1
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (detached || disposed || terminal) return
      void resume().catch(error => { if (typeof onError === 'function') onError(error) })
    }, reconnectDelayMs)
    if (reconnectTimer && typeof reconnectTimer.unref === 'function') reconnectTimer.unref()
  }

  const subscribeOnce = () => {
    if (detached || disposed || terminal || !activeTransport) return
    detachSubscription = activeTransport.subscribe(
      { ...bindingOf(), sinceSeq: nextFromSeq },
      {
        onFrame: raw => { processRaw(raw) },
        onClose: () => {
          detachSubscription = null
          if (!detached && !disposed && !terminal) scheduleReconnect()
        },
        onError: error => { if (typeof onError === 'function') onError(error) },
      },
    )
    if (typeof detachSubscription !== 'function') detachSubscription = null
  }

  /** 掉线/刷新/第二页签：先回放现账本（from=末已应用 seq+1），再重新附着；不重新 POST、不停止运行。 */
  function resume() {
    if (resumePromise) return resumePromise
    resumePromise = (async () => {
      if (detached || disposed || terminal) return 0
      if (typeof detachSubscription === 'function') {
        const stop = detachSubscription
        detachSubscription = null
        try { stop() } catch { /* 已断开 */ }
      }
      let applied = 0
      if (activeTransport && typeof activeTransport.fetchEvents === 'function') {
        const page = await activeTransport.fetchEvents({ ...bindingOf(), sinceSeq: nextFromSeq })
        applied = replay(page).filter(result => result.applied).length
      }
      if (!detached && !disposed && !terminal) subscribeOnce()
      return applied
    })().finally(() => { resumePromise = null })
    return resumePromise
  }

  const detach = () => {
    detached = true
    clearReconnect()
    if (typeof detachSubscription === 'function') {
      const stop = detachSubscription
      detachSubscription = null
      try { stop() } catch { /* 幂等 */ }
    }
  }

  const attach = ({ subscribe } = {}) => {
    detached = false
    disposed = false
    clearReconnect()
    if (typeof subscribe === 'function') {
      const priorFetch = activeTransport?.fetchEvents
      activeTransport = { subscribe: (binding, handlers) => subscribe(binding, handlers), ...(priorFetch ? { fetchEvents: priorFetch } : {}) }
    }
    if (terminal) return { detach: () => {}, resume: async () => 0, unsubscribe: () => {} }
    if (activeTransport && typeof activeTransport.fetchEvents === 'function') {
      void resume().catch(error => { if (typeof onError === 'function') onError(error) })
    } else {
      subscribeOnce()
    }
    return { detach, resume, unsubscribe: detach }
  }

  const state = () => ({
    threadId, turnId, ...(documentId ? { documentId } : {}),
    status, terminal: terminal ? { ...terminal } : null,
    nextFromSeq, sinceSeq: nextFromSeq - 1, lastAppliedSeq,
    appliedSeqs: [...appliedSeqs].sort((a, b) => a - b),
    appliedCount: appliedFrames.length, text, detached,
  })

  return {
    threadId, turnId, ...(documentId ? { documentId } : {}),
    attach,
    replay,
    onFrame: (raw, options) => processRaw(raw, options),
    batch: frames => {
      const results = []
      if (!Array.isArray(frames)) return results
      for (const raw of frames) results.push(processRaw(raw, { defer: true }))
      flush()
      return results
    },
    flush,
    detach,
    dispose: () => { detach(); disposed = true; subscribers.clear(); queue.length = 0 },
    resume,
    getCursor: () => nextFromSeq,
    sinceSeq: () => nextFromSeq - 1,
    lastAppliedSeq: () => lastAppliedSeq,
    getState: state,
    getTerminal: () => terminal ? { ...terminal } : null,
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener) },
    now,
  }
}
