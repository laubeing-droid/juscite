/**
 * P13-W152 A1298：文书侧栏运行流投影（游标重放 / 多端附着 / 掉线续接）。
 */
import { createSseParser, createRevisionRunTransport, revErr } from './revision/transport.js'
import { createClientToolCallOwner, extractPendingCall, mapPendingCloseStatus, mapTerminalFrame, normalizeFrame } from './revision/frame-utils.js'

export const REVISION_RUN_RETENTION_MS = 60000
export { createSseParser, createRevisionRunTransport, createClientToolCallOwner }

function createRunState(cfg) {
  return {
    ...cfg,
    nextFromSeq: cfg.fromSeq, lastAppliedSeq: cfg.fromSeq - 1,
    appliedSeqs: new Set(), appliedFrames: [], queue: [], flushing: false,
    terminal: null, status: 'pending', text: '', detached: true, disposed: false,
    activeTransport: cfg.transport, detachSubscription: null, reconnectTimer: null,
    reconnectAttempts: 0, resumePromise: null, subscribers: new Set(), dispatchedCalls: new Set(),
  }
}

function handlePendingFrame(st, bound) {
  const pending = extractPendingCall(bound)
  if (!pending) return
  const closed = mapPendingCloseStatus(pending.status)
  if (closed) { st.clientToolCallOwner?.resolve(pending.callId, closed, {}, pending.documentId ?? st.documentId); return }
  if ((pending.status !== 'pending' && pending.status !== 'running') || (st.documentId && pending.documentId && pending.documentId !== st.documentId) || st.dispatchedCalls.has(pending.callId)) return
  st.dispatchedCalls.add(pending.callId)
  const payload = { callId: pending.callId, documentId: pending.documentId ?? st.documentId, turnId: st.turnId, frame: bound }
  if (st.clientToolCallOwner) {
    const res = st.clientToolCallOwner.dispatch({ ...payload, ...(typeof st.onClientToolCall === 'function' ? { execute: (inp) => st.onClientToolCall(inp) } : {}) })
    if (res && typeof res.catch === 'function') res.catch((err) => st.onError?.(err))
  } else if (typeof st.onClientToolCall === 'function') {
    Promise.resolve().then(() => st.onClientToolCall(payload)).catch((err) => st.onError?.(err))
  }
}

function applyBoundFrame(st, bound) {
  if (Number.isFinite(bound.seq)) {
    if (bound.seq < st.fromSeq) return { applied: false, reason: 'before_cursor' }
    if (st.appliedSeqs.has(bound.seq) || bound.seq <= st.lastAppliedSeq) return { applied: false, reason: 'duplicate' }
  }
  st.appliedSeqs.add(bound.seq); st.lastAppliedSeq = Math.max(st.lastAppliedSeq, bound.seq); st.nextFromSeq = st.lastAppliedSeq + 1
  st.appliedFrames.push(bound)
  if (bound.kind === 'assistant_text_delta') {
    const delta = bound.text ?? bound.delta ?? bound.data?.delta ?? bound.data?.text ?? bound.item?.text ?? ''
    if (typeof delta === 'string') st.text += delta
  }
  if (st.status === 'pending' || st.status === 'running') st.status = 'running'
  handlePendingFrame(st, bound)
  const mapped = mapTerminalFrame(bound)
  if (mapped && !st.terminal) {
    st.terminal = mapped; st.status = mapped.status
    if (typeof st.onTerminal === 'function') try { st.onTerminal({ ...mapped, turnId: st.turnId, threadId: st.threadId }) } catch (e) { st.onError?.(e) }
  }
  if (typeof st.onFrame === 'function') try { st.onFrame(bound) } catch (e) { st.onError?.(e) }
  for (const listener of st.subscribers) try { listener(bound) } catch { /* ignore */ }
  return { applied: true, seq: bound.seq }
}

function processRawFrame(st, raw, defer = false) {
  const normalized = normalizeFrame(raw)
  if (!normalized) return { applied: false, reason: 'invalid_frame' }
  const bound = { ...normalized, boundThreadId: st.threadId, boundTurnId: st.turnId, frameTurnId: normalized.turnId ?? null, boundSeq: normalized.seq }
  if (typeof bound.threadId === 'string' && bound.threadId !== st.threadId) return { applied: false, reason: 'thread_mismatch' }
  if (bound.frameTurnId !== st.turnId) return { applied: false, reason: 'other_turn' }
  if (st.documentId && typeof bound.documentId === 'string' && bound.documentId !== st.documentId) return { applied: false, reason: 'document_mismatch' }
  if (typeof bound.seq !== 'number' || !Number.isFinite(bound.seq)) return { applied: false, reason: 'seq_missing' }
  if (defer) { st.queue.push(bound); return { applied: false, queued: true } }
  return applyBoundFrame(st, bound)
}

function stopSub(st) {
  if (typeof st.detachSubscription === 'function') {
    const stop = st.detachSubscription; st.detachSubscription = null
    try { stop() } catch { /* 幂等 */ }
  }
}

function createTransportController(st, replay) {
  const bindingOf = () => ({ threadId: st.threadId, turnId: st.turnId, ...(st.documentId ? { documentId: st.documentId } : {}) })
  const clearReconnect = () => { if (st.reconnectTimer) { clearTimeout(st.reconnectTimer); st.reconnectTimer = null } }
  const scheduleReconnect = () => {
    if (st.detached || st.disposed || st.terminal || st.reconnectTimer) return
    if (st.reconnectAttempts >= st.maxReconnectAttempts) { st.onError?.(revErr('revision_run_reconnect_exhausted', '事件流重连次数已用尽')); return }
    st.reconnectAttempts += 1
    st.reconnectTimer = setTimeout(() => { st.reconnectTimer = null; if (!st.detached && !st.disposed && !st.terminal) void resume().catch((e) => st.onError?.(e)) }, st.reconnectDelayMs)
    if (st.reconnectTimer && typeof st.reconnectTimer.unref === 'function') st.reconnectTimer.unref()
  }
  const subscribeOnce = () => {
    if (st.detached || st.disposed || st.terminal || !st.activeTransport) return
    st.detachSubscription = st.activeTransport.subscribe({ ...bindingOf(), sinceSeq: st.nextFromSeq }, {
      onFrame: (raw) => { processRawFrame(st, raw) },
      onClose: () => { st.detachSubscription = null; if (!st.detached && !st.disposed && !st.terminal) scheduleReconnect() },
      onError: (err) => { st.onError?.(err) },
    })
    if (typeof st.detachSubscription !== 'function') st.detachSubscription = null
  }
  function resume() {
    if (st.resumePromise) return st.resumePromise
    st.resumePromise = (async () => {
      if (st.detached || st.disposed || st.terminal) return 0
      stopSub(st)
      let applied = 0
      if (st.activeTransport && typeof st.activeTransport.fetchEvents === 'function') {
        const page = await st.activeTransport.fetchEvents({ ...bindingOf(), sinceSeq: st.nextFromSeq })
        applied = replay(page).filter((r) => r.applied).length
      }
      if (!st.detached && !st.disposed && !st.terminal) subscribeOnce()
      return applied
    })().finally(() => { st.resumePromise = null })
    return st.resumePromise
  }
  const detach = () => { st.detached = true; clearReconnect(); stopSub(st) }
  const attach = ({ subscribe } = {}) => {
    st.detached = false; st.disposed = false; clearReconnect()
    if (typeof subscribe === 'function') {
      const priorFetch = st.activeTransport?.fetchEvents
      st.activeTransport = { subscribe: (b, h) => subscribe(b, h), ...(priorFetch ? { fetchEvents: priorFetch } : {}) }
    }
    if (st.terminal) return { detach: () => {}, resume: async () => 0, unsubscribe: () => {} }
    if (st.activeTransport && typeof st.activeTransport.fetchEvents === 'function') void resume().catch((e) => st.onError?.(e))
    else subscribeOnce()
    return { detach, resume, unsubscribe: detach }
  }
  return { attach, detach, resume }
}

/** createRevisionRun({threadId, turnId, fromSeq}) — attach / replay / onFrame / detach。 */
export function createRevisionRun({
  threadId, turnId, fromSeq = 1, documentId, transport = null,
  onFrame = null, onTerminal = null, onClientToolCall = null, onError = null,
  clientToolCallOwner = null, reconnectDelayMs = 1000, maxReconnectAttempts = 3,
  now = () => Date.now(),
} = {}) {
  if (typeof threadId !== 'string' || !threadId.trim()) throw revErr('revision_run_binding_required', 'threadId is required')
  if (typeof turnId !== 'string' || !turnId.trim()) throw revErr('revision_run_binding_required', 'turnId is required')
  if (!Number.isSafeInteger(fromSeq) || fromSeq < 1) throw revErr('revision_run_cursor_invalid', 'fromSeq 必须是 >=1 的整数')
  const st = createRunState({ threadId, turnId, fromSeq, documentId, transport, onFrame, onTerminal, onClientToolCall, onError, clientToolCallOwner, reconnectDelayMs, maxReconnectAttempts })
  const flush = () => { if (st.flushing) return; st.flushing = true; try { while (st.queue.length) applyBoundFrame(st, st.queue.shift()) } finally { st.flushing = false } }
  const replay = (frames) => {
    const list = Array.isArray(frames) ? frames : Array.isArray(frames?.events) ? frames.events : Array.isArray(frames?.frames) ? frames.frames : []
    const results = []
    for (const raw of list) { const r = processRawFrame(st, raw, false); if (r.applied || r.reason === 'before_cursor' || r.reason === 'duplicate') results.push(r) }
    return results
  }
  const ctrl = createTransportController(st, replay)
  return {
    threadId, turnId, ...(documentId ? { documentId } : {}),
    attach: ctrl.attach, replay, onFrame: (raw, opts) => processRawFrame(st, raw, Boolean(opts?.defer)),
    batch: (frames) => { const res = []; if (!Array.isArray(frames)) return res; for (const r of frames) res.push(processRawFrame(st, r, true)); flush(); return res },
    flush, detach: ctrl.detach, dispose: () => { ctrl.detach(); st.disposed = true; st.subscribers.clear(); st.queue.length = 0 },
    resume: ctrl.resume, getCursor: () => st.nextFromSeq, sinceSeq: () => st.nextFromSeq - 1, lastAppliedSeq: () => st.lastAppliedSeq,
    getState: () => ({ threadId, turnId, ...(documentId ? { documentId } : {}), status: st.status, terminal: st.terminal ? { ...st.terminal } : null, nextFromSeq: st.nextFromSeq, sinceSeq: st.nextFromSeq - 1, lastAppliedSeq: st.lastAppliedSeq, appliedSeqs: [...st.appliedSeqs].sort((a, b) => a - b), appliedCount: st.appliedFrames.length, text: st.text, detached: st.detached }),
    getTerminal: () => (st.terminal ? { ...st.terminal } : null),
    subscribe(listener) { st.subscribers.add(listener); return () => st.subscribers.delete(listener) }, now,
  }
}
