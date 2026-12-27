// P13-W152 A1298：帧归一化、待答调用映射与终态映射纯函数 + 单执行 owner。
import { revErr } from './transport.js'

const USER_CANCEL_REASONS = new Set(['user-stop', 'user_stop', 'user-cancel', 'user_cancel', 'cancelled_by_user'])
const PENDING_KINDS = new Set(['client_tool_call', 'tool_call_ready', 'tool_call_started', 'item_created', 'item_updated', 'item_completed'])
const ITEM_STATUSES = new Set(['pending', 'running', 'completed', 'failed', 'aborted', 'cancelled', 'expired', 'answered'])

export function normalizeFrame(raw) {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') {
    try { return normalizeFrame(JSON.parse(raw)) } catch { return null }
  }
  if (typeof raw !== 'object') return null
  if (raw.kind === undefined && raw.type === undefined && raw.data !== undefined) {
    let payload = raw.data
    if (typeof payload === 'string') { try { payload = JSON.parse(payload) } catch { return null } }
    if (!payload || typeof payload !== 'object') return null
    const seq = Number(raw.id ?? payload.seq)
    return { ...payload, seq: Number.isFinite(seq) ? seq : payload.seq, kind: payload.kind ?? raw.event ?? payload.type }
  }
  return { ...raw }
}

export function extractPendingCall(frame) {
  const kind = frame.kind
  if (!PENDING_KINDS.has(kind)) return null
  const item = frame.item ?? frame.data?.item
  if (kind === 'client_tool_call' || kind === 'tool_call_ready') {
    const callId = frame.callId ?? frame.data?.callId ?? item?.callId
    if (typeof callId !== 'string' || !callId) return null
    return { callId, status: frame.status ?? frame.data?.status ?? item?.status ?? 'pending', documentId: frame.documentId ?? frame.data?.documentId ?? item?.documentId }
  }
  if (!item || item.kind !== 'tool_call') return null
  const callId = item.callId ?? frame.callId ?? frame.data?.callId
  const rawStatus = item.status ?? frame.status ?? frame.data?.status
  if (typeof callId !== 'string' || !callId || !ITEM_STATUSES.has(rawStatus)) return null
  return { callId, status: rawStatus, documentId: item.documentId ?? frame.documentId ?? frame.data?.documentId }
}

export function mapPendingCloseStatus(value) {
  if (value === 'answered' || value === 'completed' || value === 'failed') return 'answered'
  if (value === 'expired') return 'expired'
  if (value === 'cancelled' || value === 'aborted' || value === 'revoked') return 'cancelled'
  return null
}

export function mapTerminalFrame(bound) {
  if (bound.kind === 'turn_completed') return { status: 'completed', userCancelled: false, seq: bound.seq }
  if (bound.kind === 'turn_failed') return { status: 'failed', userCancelled: false, error: bound.error ?? bound.message ?? bound.data?.error ?? 'turn_failed', seq: bound.seq }
  if (bound.kind === 'turn_aborted') {
    const reason = bound.reason ?? bound.data?.reason ?? ''
    if (USER_CANCEL_REASONS.has(reason)) return { status: 'cancelled', userCancelled: true, reason, seq: bound.seq }
    return { status: 'error', userCancelled: false, reason: reason || 'aborted', error: reason || 'aborted', seq: bound.seq }
  }
  return null
}

async function dispatchToolCall(calls, keyOf, { now, timeoutMs, execute }, input) {
  const { documentId, callId, turnId, frame } = input
  if (typeof callId !== 'string' || !callId) return { callId: null, status: 'invalid', skipped: true }
  const key = keyOf({ documentId, callId }), existing = calls.get(key)
  if (existing) {
    if (['answered', 'expired', 'cancelled', 'failed'].includes(existing.status)) {
      return { callId, documentId, turnId, status: existing.status, skipped: true, duplicate: true, ...(existing.receipt !== undefined ? { receipt: existing.receipt } : {}) }
    }
    return { callId, documentId, turnId, status: 'answered', duplicate: true, receipt: await existing.promise }
  }
  const createdAt = now()
  const record = { status: 'pending', createdAt, expiresAt: createdAt + timeoutMs, receipt: undefined, promise: null }
  calls.set(key, record)
  if (timeoutMs === 0 || record.expiresAt <= createdAt) {
    record.status = 'expired'; record.promise = Promise.resolve(null)
    return { callId, documentId, turnId, status: 'expired', skipped: true }
  }
  const runner = typeof input.execute === 'function' ? input.execute : execute
  if (typeof runner !== 'function') throw revErr('client_tool_executor_missing', '待答工具调用缺少执行器')
  record.status = 'running'
  record.promise = Promise.resolve().then(() => runner({ documentId, callId, turnId, frame }))
    .then((receipt) => { record.status = 'answered'; record.receipt = receipt; return receipt }, (err) => { record.status = 'failed'; record.error = err; throw err })
  return { callId, documentId, turnId, status: 'answered', duplicate: false, executed: true, receipt: await record.promise }
}

/** 文档 owner 侧的待答调用单执行器：按 (documentId, callId) 去重并共享回执。 */
export function createClientToolCallOwner({ now = () => Date.now(), timeoutMs = 30000, execute } = {}) {
  const calls = new Map()
  const keyOf = ({ documentId, callId }) => `${documentId ?? ''}:${callId}`
  return {
    dispatch: (input = {}) => dispatchToolCall(calls, keyOf, { now, timeoutMs, execute }, input),
    resolve(callId, status = 'answered', extra = {}, documentId = undefined) {
      const keys = documentId === undefined ? [...calls.keys()].filter((k) => k.endsWith(':' + callId)) : [keyOf({ documentId, callId })]
      for (const key of keys) {
        const record = calls.get(key)
        if (!record) { calls.set(key, { status, createdAt: now(), expiresAt: now() + timeoutMs, receipt: extra.receipt, promise: Promise.resolve(extra.receipt ?? null) }); continue }
        if (record.status === 'running' || record.status === 'pending') record.status = status
        if (extra.receipt !== undefined) record.receipt = extra.receipt
      }
    },
    statusOf(callId, documentId = undefined) {
      const record = documentId === undefined ? [...calls.entries()].find(([k]) => k.endsWith(':' + callId))?.[1] : calls.get(keyOf({ documentId, callId }))
      return record ? record.status : 'unknown'
    },
    size: () => calls.size,
  }
}
