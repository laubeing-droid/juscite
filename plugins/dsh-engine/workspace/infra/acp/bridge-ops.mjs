/**
 * ACP bridge session/approval/turn operations (split from acp/stdio.mjs).
 */
import { randomUUID } from 'node:crypto'
import { AcpContentError, fromAcpContent } from '../../acp/content.mjs'
import { consumeSseStream, historyItemsToAcpUpdates, mapRuntimeEventToAcpUpdates, turnEndToStopReason } from './events.mjs'

export function ensureSessionRecord(state, sessionId) {
  let rec = state.sessions.get(sessionId)
  if (!rec) {
    rec = { sessionId, activeTurnId: null, sseAbort: null, pendingApprovals: new Map(), turnDone: null }
    state.sessions.set(sessionId, rec)
  }
  return rec
}

export async function safeNotify(state, sessionId, update) {
  try { await state.notify({ sessionId, update }) } catch (err) { state.logger.warn(`session/update failed: ${err?.message ?? err}`) }
}

export async function decideApproval(state, rec, approvalId, decision, reason, statusLabel) {
  const entry = rec.pendingApprovals.get(approvalId)
  if (!entry || entry.resolved) return
  entry.resolved = true
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null }
  rec.pendingApprovals.delete(approvalId)
  try {
    await state.apiJson(`/v1/approvals/${encodeURIComponent(approvalId)}`, {
      method: 'POST',
      body: { decision, ...(reason ? { reason } : {}) },
    })
  } catch (err) {
    state.logger.warn(`approval ${approvalId} settle failed: ${err?.message ?? err}`)
  }
  await safeNotify(state, rec.sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: approvalId,
    status: decision === 'allow' ? 'in_progress' : 'failed',
    content: [{ type: 'content', content: { type: 'text', text: `[approval:${approvalId} outcome=${statusLabel}]` } }],
  })
}

function resolveApprovalOutcome(result, closed) {
  if (result?.__timeout) return ['deny', 'timeout', 'timeout']
  if (result?.__aborted || closed) return ['deny', 'client_cancelled', 'cancelled']
  const outcome = result?.outcome
  if (!outcome || outcome.outcome === 'cancelled') return ['deny', 'cancelled', 'cancelled']
  if (outcome.outcome === 'selected' && outcome.optionId === 'allow-once') return ['allow', undefined, 'allowed']
  if (outcome.outcome === 'selected' && outcome.optionId === 'reject-once') return ['deny', 'user_denied', 'denied']
  const unknownId = String(outcome.optionId ?? 'missing')
  return ['deny', `unknown_option:${unknownId}`, `unknown_option:${unknownId}`]
}

export async function handleApprovalRequested(state, rec, ev, sessionAbortSignal) {
  if (ev.threadId !== rec.sessionId) return
  const approvalId = ev.data?.approvalId ?? ev.data?.id ?? ev.itemId
  if (typeof approvalId !== 'string' || !approvalId || rec.pendingApprovals.has(approvalId)) return
  const entry = { approvalId, turnId: ev.turnId ?? rec.activeTurnId, resolved: false, timer: null }
  rec.pendingApprovals.set(approvalId, entry)
  const timeoutPromise = new Promise((res) => { entry.timer = setTimeout(() => res({ __timeout: true }), state.approvalTimeoutMs) })
  const abortPromise = new Promise((res) => {
    if (sessionAbortSignal.aborted) return res({ __aborted: true })
    sessionAbortSignal.addEventListener('abort', () => res({ __aborted: true }), { once: true })
  })
  const params = {
    sessionId: rec.sessionId,
    toolCall: { toolCallId: ev.data?.callId ?? approvalId, title: ev.data?.toolName ?? ev.data?.name ?? 'approval' },
    options: [
      { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'reject-once', name: 'Reject once', kind: 'reject_once' },
    ],
  }
  let result
  try { result = await Promise.race([state.requestPermission(params), timeoutPromise, abortPromise]) } catch {
    return decideApproval(state, rec, approvalId, 'deny', 'client_error', 'client_error')
  }
  if (entry.resolved) return
  const [decision, reason, label] = resolveApprovalOutcome(result, state.closed)
  await decideApproval(state, rec, approvalId, decision, reason, label)
}

export function cancelSessionSubscriptions(state, rec, reason = 'cancelled') {
  if (rec.sseAbort) {
    try { rec.sseAbort.abort(new Error(reason)) } catch {}
    rec.sseAbort = null
  }
  for (const [approvalId, entry] of [...rec.pendingApprovals.entries()]) {
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null }
    void decideApproval(state, rec, approvalId, 'deny', reason, reason)
  }
}

async function admitTurnPrompt(state, sessionId, promptBlocks, AcpRequestError) {
  try {
    return await fromAcpContent(promptBlocks, {
      threadId: sessionId,
      imageEnabled: Boolean(state.imageEnabled),
      uploadAttachment: (payload, signal) => state.apiJson('/v1/attachments', { method: 'POST', body: payload, signal }),
    })
  } catch (err) {
    if (err instanceof AcpContentError) {
      throw err.kind === 'internal' ? AcpRequestError.internalError(err.message) : AcpRequestError.invalidParams(err.message)
    }
    throw AcpRequestError.internalError(err.message)
  }
}

async function openTurnSse(state, rec, sessionId, latestSeq, AcpRequestError) {
  const sseAbort = new AbortController()
  rec.sseAbort = sseAbort
  const donePromise = new Promise((res) => { rec.turnDone = { resolve: res } })
  const sseResp = await state.fetchImpl(
    `${state.baseUrl}/v1/threads/${encodeURIComponent(sessionId)}/events?since_seq=${latestSeq}`,
    { headers: state.headers({ accept: 'text/event-stream' }), signal: sseAbort.signal },
  )
  if (!sseResp.ok) {
    sseAbort.abort()
    rec.sseAbort = null
    throw AcpRequestError.internalError(`SSE connect failed: HTTP ${sseResp.status}`)
  }
  const sseTask = consumeSseStream(sseResp, async (ev) => {
    if (ev.threadId && ev.threadId !== sessionId) return
    if (rec.activeTurnId && ev.turnId && ev.turnId !== rec.activeTurnId) return
    if (ev.kind === 'approval_requested') return void handleApprovalRequested(state, rec, ev, sseAbort.signal)
    for (const update of mapRuntimeEventToAcpUpdates(ev)) await safeNotify(state, sessionId, update)
    if (ev.kind === 'turn_completed' || ev.kind === 'turn_aborted' || ev.kind === 'turn_failed') {
      rec.turnDone?.resolve(turnEndToStopReason(ev.kind))
    }
  }, sseAbort.signal).catch(() => {})
  return { sseAbort, donePromise, sseTask }
}

export async function runPromptTurn(state, params, AcpRequestError) {
  state.assertOpen()
  const sessionId = String(params?.sessionId ?? '').trim()
  if (!sessionId || !state.allowlist.has(sessionId)) throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
  const rec = ensureSessionRecord(state, sessionId)
  if (rec.activeTurnId) throw AcpRequestError.invalidParams('a prompt is already in flight for this session')
  const admitted = await admitTurnPrompt(state, sessionId, params.prompt, AcpRequestError)
  const thread = await state.apiJson(`/v1/threads/${encodeURIComponent(sessionId)}`)
  const { sseAbort, donePromise, sseTask } = await openTurnSse(state, rec, sessionId, Number(thread?.latestSeq ?? 0), AcpRequestError)
  let receipt
  try {
    receipt = await state.apiJson(`/v1/threads/${encodeURIComponent(sessionId)}/turns`, {
      method: 'POST',
      body: {
        prompt: admitted.prompt,
        mode: 'agent',
        ...(admitted.attachmentIds.length ? { attachmentIds: admitted.attachmentIds } : {}),
        clientRequestId: `acp_${randomUUID()}`,
      },
      signal: sseAbort.signal,
    })
  } catch (err) {
    cancelSessionSubscriptions(state, rec, 'turn_start_failed')
    rec.turnDone = null
    throw AcpRequestError.internalError(err.message)
  }
  rec.activeTurnId = receipt?.turnId ?? null
  if (!rec.activeTurnId) {
    cancelSessionSubscriptions(state, rec, 'turn_missing_id')
    rec.turnDone = null
    throw AcpRequestError.internalError('runtime did not return turnId')
  }
  if (sseAbort.signal.aborted) {
    await state.apiJson(`/v1/threads/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(rec.activeTurnId)}/interrupt`, {
      method: 'POST', body: { discard: false, reason: 'user-stop' },
    }).catch(() => {})
  }
  const stopReason = await donePromise
  cancelSessionSubscriptions(state, rec, 'turn_finished')
  await sseTask
  rec.activeTurnId = null
  rec.turnDone = null
  return { stopReason }
}

async function fetchAllowedThread(state, params, AcpRequestError) {
  state.assertOpen()
  const sessionId = String(params?.sessionId ?? '').trim()
  if (!sessionId || !state.allowlist.has(sessionId)) throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
  try {
    return { sessionId, thread: await state.apiJson(`/v1/threads/${encodeURIComponent(sessionId)}`) }
  } catch (err) {
    if (err.status === 404) throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
    throw AcpRequestError.internalError(err.message)
  }
}

async function cancelSession(state, params = {}) {
  const sessionId = String(params?.sessionId ?? '').trim()
  const rec = state.sessions.get(sessionId)
  if (!rec) return
  if (rec.activeTurnId) {
    await state.apiJson(`/v1/threads/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(rec.activeTurnId)}/interrupt`, {
      method: 'POST', body: { discard: false, reason: 'user-stop' },
    }).catch((err) => state.logger.warn(`interrupt failed: ${err?.message ?? err}`))
  }
  cancelSessionSubscriptions(state, rec, 'user_cancelled')
  rec.turnDone?.resolve('cancelled')
}

async function closeSessionRecord(state, params = {}, AcpRequestError) {
  state.assertOpen()
  const sessionId = String(params?.sessionId ?? '').trim()
  if (!sessionId || !state.sessions.has(sessionId)) throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
  const rec = state.sessions.get(sessionId)
  cancelSessionSubscriptions(state, rec, 'session_closed')
  rec.turnDone?.resolve('cancelled')
  state.sessions.delete(sessionId)
  return {}
}

export function buildBridgeHandlers(state, { ACP_PROTOCOL_VERSION, AcpRequestError }) {
  return {
    async initialize() {
      return {
        protocolVersion: ACP_PROTOCOL_VERSION,
        agentInfo: { name: 'juscite-acp-bridge', version: '0.1.0' },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: Boolean(state.imageEnabled), audio: false, embeddedContext: false },
          sessionCapabilities: { list: {}, close: {}, resume: {} },
        },
        authMethods: [],
      }
    },
    authenticate: async () => ({}),
    async newSession(params = {}) {
      state.assertOpen()
      const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : 'ACP 会话'
      const thread = await state.apiJson('/v1/threads', { method: 'POST', body: { title, mode: 'agent' } })
      const sessionId = thread?.id
      if (!sessionId) throw AcpRequestError.internalError('runtime did not return thread id')
      state.allowlist.add(sessionId)
      ensureSessionRecord(state, sessionId)
      return { sessionId }
    },
    async listSessions() {
      state.assertOpen()
      const data = await state.apiJson('/v1/threads')
      const list = Array.isArray(data?.threads) ? data.threads : []
      return { sessions: list.filter((t) => state.allowlist.has(t.id)).map((t) => ({ sessionId: t.id, title: t.title || t.id })) }
    },
    async loadSession(params = {}) {
      const { sessionId, thread } = await fetchAllowedThread(state, params, AcpRequestError)
      for (const update of historyItemsToAcpUpdates(thread)) await safeNotify(state, sessionId, update)
      ensureSessionRecord(state, sessionId)
      return { sessionId, replayed: true }
    },
    async resumeSession(params = {}) {
      const { sessionId } = await fetchAllowedThread(state, params, AcpRequestError)
      ensureSessionRecord(state, sessionId)
      return { sessionId }
    },
    prompt: (params = {}) => runPromptTurn(state, params, AcpRequestError),
    cancel: (params = {}) => cancelSession(state, params),
    closeSession: (params = {}) => closeSessionRecord(state, params, AcpRequestError),
  }
}
