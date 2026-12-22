/**
 * ACP (Agent Client Protocol) stdio bridge to an existing local Juscite runtime.
 *
 * Adapted from @deepseek-ai/dsh-acp 0.2.2-rc.5 (MIT, Copyright (c) 2026 DeepSeek)
 * Original paths: src/index.ts, src/session.ts, src/codec.ts, src/updates.ts
 * Behavior differences referenced (no code copied): hermes-acp-a58c96e (no license file).
 *
 * Changes:
 *   - Stripped Cordis plugin inject (`agents`, `llm`, `sessionPersistence`, `sessions`).
 *   - Replaced all four host surfaces with HTTP/SSE calls to the existing local runtime:
 *       1) session list/load/resume -> GET /v1/threads, GET /v1/threads/:id (allowlist enforced)
 *       2) session/new              -> POST /v1/threads (sessionId = thread.id)
 *       3) session/prompt           -> POST /v1/attachments + POST /v1/threads/:id/turns + SSE /v1/threads/:id/events
 *       4) session/cancel           -> POST /v1/threads/:id/turns/:turnId/interrupt (reason: 'user-stop')
 *   - Bridged `approval_requested` -> `session/request_permission` -> POST /v1/approvals/:id
 *     (one-shot allow-once / reject-once only; unknown option / timeout / disconnect fail-closed;
 *      per-session pending map so concurrent sessions never cross-approve).
 *   - stdout is strictly JSON-RPC 2.0 NDJSON; diagnostics go exclusively to stderr.
 *   - Default closed: never opens any HTTP/TCP listening port; only connects to loopback runtime.
 */

import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { AcpContentError, fromAcpContent, toAcpContent } from './content.mjs'

export const ACP_PROTOCOL_VERSION = 1
export const JSONRPC_VERSION = '2.0'
const ERR_INVALID_PARAMS = -32602
const ERR_METHOD_NOT_FOUND = -32601
const ERR_INTERNAL = -32603
const DEFAULT_APPROVAL_TIMEOUT_MS = 120_000

/** Try loading @agentclientprotocol/sdk@1.4.0 when installed; fall back cleanly offline. */
async function tryLoadAcpSdk() {
  try {
    const sdk = await import('@agentclientprotocol/sdk')
    if (sdk && typeof sdk.agent === 'function' && sdk.methods && typeof sdk.ndJsonStream === 'function') {
      return { loaded: true, sdk }
    }
  } catch {
    // Offline/uninstalled SDK uses the built-in JSON-RPC 2.0 NDJSON shim below.
  }
  return { loaded: false, sdk: null }
}

/** Standard JSON-RPC error object. */
export class AcpRequestError extends Error {
  constructor(code, message, data = undefined) {
    super(message)
    this.name = 'AcpRequestError'
    this.code = code
    this.data = data
  }
  static invalidParams(message, data) { return new AcpRequestError(ERR_INVALID_PARAMS, message, data) }
  static methodNotFound(message) { return new AcpRequestError(ERR_METHOD_NOT_FOUND, message) }
  static internalError(message, data) { return new AcpRequestError(ERR_INTERNAL, message, data) }
}

/** Map a Juscite runtime turn terminal event/status to ACP StopReason (from dsh-acp codec.ts). */
export function turnEndToStopReason(reason) {
  switch (reason) {
    case 'completed':
    case 'turn_completed':
      return 'end_turn'
    case 'max-tokens':
    case 'max_tokens':
      return 'max_tokens'
    case 'aborted':
    case 'turn_aborted':
    case 'interrupted':
    case 'cancelled':
      return 'cancelled'
    default:
      return 'end_turn'
  }
}

function isLoopbackUrl(raw) {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1')
  } catch {
    return false
  }
}

/** Parse tool-result artifact metadata (e.g. DOCX revision receipts) without faking edits. */
function formatToolResultContent(data) {
  const content = []
  const text = typeof data?.output === 'string'
    ? data.output
    : (typeof data?.text === 'string' ? data.text : '')
  if (text) content.push({ type: 'content', content: { type: 'text', text } })
  const docId = data?.documentId ?? data?.result?.documentId ?? data?.document?.id
  const rev = data?.revision ?? data?.result?.revision ?? data?.document?.revision
  const artifactPath = data?.filePath ?? data?.path ?? data?.result?.filePath
  if (docId !== undefined || rev !== undefined || artifactPath !== undefined) {
    const meta = {}
    if (docId !== undefined) meta.documentId = docId
    if (rev !== undefined) meta.revision = rev
    if (artifactPath !== undefined) meta.filePath = artifactPath
    content.push({
      type: 'content',
      content: {
        type: 'text',
        text: `[artifact ${JSON.stringify(meta)}]`,
      },
    })
  }
  return content
}

/** Convert one Juscite runtime event (SSE) into zero or more ACP session/update objects. */
export function mapRuntimeEventToAcpUpdates(ev) {
  if (!ev || typeof ev !== 'object') return []
  const d = ev.data || {}
  switch (ev.kind) {
    case 'assistant_text_delta': {
      const content = toAcpContent(d.delta ?? d.text ?? '')
      return content ? [{ sessionUpdate: 'agent_message_chunk', content }] : []
    }
    case 'assistant_reasoning_delta': {
      const content = toAcpContent(d.delta ?? d.text ?? '')
      return content ? [{ sessionUpdate: 'agent_thought_chunk', content }] : []
    }
    case 'item_completed': {
      if (d.kind === 'assistant_text' && typeof d.text === 'string' && d.text.length > 0) {
        return [{ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: d.text } }]
      }
      if (d.kind === 'tool_result') {
        return [{
          sessionUpdate: 'tool_call_update',
          toolCallId: d.toolCallId ?? d.callId ?? d.id ?? ev.itemId,
          status: d.isError === true || d.status === 'failed' ? 'failed' : 'completed',
          content: formatToolResultContent(d),
        }]
      }
      return []
    }
    case 'tool_call_started':
      return [{
        sessionUpdate: 'tool_call',
        toolCallId: d.callId ?? d.toolCallId ?? d.id ?? ev.itemId,
        title: d.toolName ?? d.name ?? 'tool',
        kind: 'other',
        status: 'in_progress',
        rawInput: d.args ?? d.arguments ?? d.input ?? {},
      }]
    case 'tool_call_finished':
      return [{
        sessionUpdate: 'tool_call_update',
        toolCallId: d.callId ?? d.toolCallId ?? d.id ?? ev.itemId,
        status: d.isError === true || d.status === 'failed' ? 'failed' : 'completed',
        content: formatToolResultContent(d),
      }]
    case 'approval_resolved':
      return [{
        sessionUpdate: 'tool_call_update',
        toolCallId: d.callId ?? d.approvalId ?? ev.itemId,
        status: d.status === 'allowed' ? 'in_progress' : 'failed',
        content: [{
          type: 'content',
          content: { type: 'text', text: `[approval:${d.approvalId ?? ''} status=${d.status ?? 'unknown'}${d.reason ? ` reason=${d.reason}` : ''}]` },
        }],
      }]
    default:
      return []
  }
}

/** Convert persisted runtime thread history items into ordered ACP replay updates. */
export function historyItemsToAcpUpdates(thread) {
  const updates = []
  for (const turn of Array.isArray(thread?.turns) ? thread.turns : []) {
    for (const item of Array.isArray(turn?.items) ? turn.items : []) {
      if (item.kind === 'user_message' && typeof item.text === 'string') {
        updates.push({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: item.text } })
      } else if (item.kind === 'assistant_text' && typeof item.text === 'string') {
        updates.push({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: item.text } })
      } else if (item.kind === 'assistant_reasoning' && typeof item.text === 'string') {
        updates.push({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: item.text } })
      } else if (item.kind === 'tool_call') {
        updates.push({
          sessionUpdate: 'tool_call',
          toolCallId: item.callId ?? item.toolCallId ?? item.id,
          title: item.toolName ?? 'tool',
          kind: 'other',
          status: 'in_progress',
          rawInput: item.args ?? {},
        })
      } else if (item.kind === 'tool_result') {
        updates.push({
          sessionUpdate: 'tool_call_update',
          toolCallId: item.callId ?? item.toolCallId ?? item.id,
          status: item.status === 'failed' || item.isError === true ? 'failed' : 'completed',
          content: formatToolResultContent(item),
        })
      }
    }
  }
  return updates
}

/** Parse one SSE chunk stream frame-by-frame. */
async function consumeSseStream(response, onEvent, signal) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  const onAbort = () => { try { reader.cancel().catch(() => {}) } catch {} }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    while (true) {
      if (signal?.aborted) break
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let idx
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const rawFrame = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        let dataLine = ''
        for (const line of rawFrame.split(/\r?\n/)) {
          if (line.startsWith('data:')) dataLine += line.slice(5).trim()
        }
        if (!dataLine) continue
        let ev
        try { ev = JSON.parse(dataLine) } catch { continue }
        await onEvent(ev)
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    try { reader.releaseLock() } catch {}
  }
}

/**
 * Create an ACP stdio bridge wired strictly to one existing local runtime.
 * Does NOT start any model loop and does NOT bind any listening socket.
 */
export function createAcpBridge({
  runtimeUrl,
  token = '',
  allowedThreadIds = [],
  imageEnabled = false,
  approvalTimeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS,
  allowNonLoopback = false,
  fetchImpl = globalThis.fetch,
  notify = async () => {},
  requestPermission = async () => ({ outcome: { outcome: 'cancelled' } }),
  logger = { warn: (msg) => process.stderr.write(`[acp] ${msg}\n`) },
} = {}) {
  if (!runtimeUrl || (!allowNonLoopback && !isLoopbackUrl(runtimeUrl))) {
    throw new Error(`acp: runtimeUrl must be a loopback http:// URL (got ${String(runtimeUrl)})`)
  }
  const baseUrl = String(runtimeUrl).replace(/\/+$/, '')
  const allowlist = new Set((Array.isArray(allowedThreadIds) ? allowedThreadIds : []).map(String).filter(Boolean))
  /** @type {Map<string, { sessionId: string, activeTurnId: string | null, sseAbort: AbortController | null, pendingApprovals: Map<string, { approvalId: string, turnId: string | null, resolved: boolean, timer: NodeJS.Timeout | null }>, turnDone: PromiseWithResolvers<string> | null }>} */
  const sessions = new Map()
  let closed = false

  const headers = (extra = {}) => ({
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...extra,
  })

  async function apiJson(path, { method = 'GET', body = undefined, signal = undefined } = {}) {
    const resp = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: headers(body !== undefined ? { 'content-type': 'application/json' } : {}),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
    const text = await resp.text()
    let data = {}
    if (text) {
      try { data = JSON.parse(text) } catch { data = { raw: text } }
    }
    if (!resp.ok) {
      const err = new Error(data.message || data.error || `HTTP ${resp.status}`)
      err.status = resp.status
      err.code = data.code
      throw err
    }
    return data
  }

  function ensureSessionRecord(sessionId) {
    let rec = sessions.get(sessionId)
    if (!rec) {
      rec = {
        sessionId,
        activeTurnId: null,
        sseAbort: null,
        pendingApprovals: new Map(),
        turnDone: null,
      }
      sessions.set(sessionId, rec)
    }
    return rec
  }

  function assertOpen() {
    if (closed) throw AcpRequestError.internalError('the ACP bridge has been disposed')
  }

  async function safeNotify(sessionId, update) {
    try {
      await notify({ sessionId, update })
    } catch (err) {
      logger.warn(`session/update failed: ${err?.message ?? err}`)
    }
  }

  async function decideApproval(rec, approvalId, decision, reason, statusLabel) {
    const entry = rec.pendingApprovals.get(approvalId)
    if (!entry || entry.resolved) return
    entry.resolved = true
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null }
    rec.pendingApprovals.delete(approvalId)
    try {
      await apiJson(`/v1/approvals/${encodeURIComponent(approvalId)}`, {
        method: 'POST',
        body: { decision, ...(reason ? { reason } : {}) },
      })
    } catch (err) {
      logger.warn(`approval ${approvalId} settle failed: ${err?.message ?? err}`)
    }
    await safeNotify(rec.sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: approvalId,
      status: decision === 'allow' ? 'in_progress' : 'failed',
      content: [{
        type: 'content',
        content: { type: 'text', text: `[approval:${approvalId} outcome=${statusLabel}]` },
      }],
    })
  }

  async function handleApprovalRequested(rec, ev, sessionAbortSignal) {
    // Strict session/thread isolation: ignore approvals owned by another thread.
    if (ev.threadId !== rec.sessionId) return
    const approvalId = ev.data?.approvalId ?? ev.data?.id ?? ev.itemId
    if (typeof approvalId !== 'string' || !approvalId) return
    if (rec.pendingApprovals.has(approvalId)) return

    const entry = { approvalId, turnId: ev.turnId ?? rec.activeTurnId, resolved: false, timer: null }
    rec.pendingApprovals.set(approvalId, entry)

    const timeoutPromise = new Promise((resolve) => {
      entry.timer = setTimeout(() => resolve({ __timeout: true }), approvalTimeoutMs)
    })
    const abortPromise = new Promise((resolve) => {
      if (sessionAbortSignal.aborted) { resolve({ __aborted: true }); return }
      sessionAbortSignal.addEventListener('abort', () => resolve({ __aborted: true }), { once: true })
    })

    // One-shot options ONLY — never advertise fake permanent `allow_session`.
    const params = {
      sessionId: rec.sessionId,
      toolCall: {
        toolCallId: ev.data?.callId ?? approvalId,
        title: ev.data?.toolName ?? ev.data?.name ?? 'approval',
      },
      options: [
        { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'reject-once', name: 'Reject once', kind: 'reject_once' },
      ],
    }

    let result
    try {
      result = await Promise.race([requestPermission(params), timeoutPromise, abortPromise])
    } catch {
      await decideApproval(rec, approvalId, 'deny', 'client_error', 'client_error')
      return
    }
    if (entry.resolved) return
    if (result?.__timeout) {
      await decideApproval(rec, approvalId, 'deny', 'timeout', 'timeout')
      return
    }
    if (result?.__aborted || closed) {
      await decideApproval(rec, approvalId, 'deny', 'client_cancelled', 'cancelled')
      return
    }
    const outcome = result?.outcome
    if (!outcome || outcome.outcome === 'cancelled') {
      await decideApproval(rec, approvalId, 'deny', 'cancelled', 'cancelled')
      return
    }
    if (outcome.outcome === 'selected' && outcome.optionId === 'allow-once') {
      await decideApproval(rec, approvalId, 'allow', undefined, 'allowed')
      return
    }
    if (outcome.outcome === 'selected' && outcome.optionId === 'reject-once') {
      await decideApproval(rec, approvalId, 'deny', 'user_denied', 'denied')
      return
    }
    // Unknown optionId — FAIL CLOSED, NEVER allow.
    const unknownId = String(outcome.optionId ?? 'missing')
    await decideApproval(rec, approvalId, 'deny', `unknown_option:${unknownId}`, `unknown_option:${unknownId}`)
  }

  function cancelSessionSubscriptions(rec, reason = 'cancelled') {
    if (rec.sseAbort) {
      try { rec.sseAbort.abort(new Error(reason)) } catch {}
      rec.sseAbort = null
    }
    for (const [approvalId, entry] of [...rec.pendingApprovals.entries()]) {
      if (entry.timer) { clearTimeout(entry.timer); entry.timer = null }
      void decideApproval(rec, approvalId, 'deny', reason, reason)
    }
  }

  const handlers = {
    async initialize() {
      return {
        protocolVersion: ACP_PROTOCOL_VERSION,
        agentInfo: { name: 'juscite-acp-bridge', version: '0.1.0' },
        // Advertise ONLY capabilities actually bridged to the local runtime.
        // No `fork`, no `mcpCapabilities`, no `audio`, no `embeddedContext`.
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: {
            image: Boolean(imageEnabled),
            audio: false,
            embeddedContext: false,
          },
          sessionCapabilities: {
            list: {},
            close: {},
            resume: {},
          },
        },
        authMethods: [],
      }
    },

    async authenticate() {
      return {}
    },

    async newSession(params = {}) {
      assertOpen()
      const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : 'ACP 会话'
      const thread = await apiJson('/v1/threads', {
        method: 'POST',
        body: { title, mode: 'agent' },
      })
      const sessionId = thread?.id
      if (!sessionId) throw AcpRequestError.internalError('runtime did not return thread id')
      allowlist.add(sessionId)
      ensureSessionRecord(sessionId)
      return { sessionId }
    },

    async listSessions() {
      assertOpen()
      const data = await apiJson('/v1/threads')
      const list = Array.isArray(data?.threads) ? data.threads : []
      return {
        sessions: list
          .filter((t) => allowlist.has(t.id))
          .map((t) => ({ sessionId: t.id, title: t.title || t.id })),
      }
    },

    async loadSession(params = {}) {
      assertOpen()
      const sessionId = String(params?.sessionId ?? '').trim()
      if (!sessionId || !allowlist.has(sessionId)) {
        throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
      }
      let thread
      try {
        thread = await apiJson(`/v1/threads/${encodeURIComponent(sessionId)}`)
      } catch (err) {
        if (err.status === 404) throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
        throw AcpRequestError.internalError(err.message)
      }
      // Replay ALL historical updates synchronously BEFORE returning the load response.
      for (const update of historyItemsToAcpUpdates(thread)) {
        await safeNotify(sessionId, update)
      }
      ensureSessionRecord(sessionId)
      return { sessionId, replayed: true }
    },

    async resumeSession(params = {}) {
      assertOpen()
      const sessionId = String(params?.sessionId ?? '').trim()
      if (!sessionId || !allowlist.has(sessionId)) {
        throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
      }
      try {
        await apiJson(`/v1/threads/${encodeURIComponent(sessionId)}`)
      } catch (err) {
        if (err.status === 404) throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
        throw AcpRequestError.internalError(err.message)
      }
      ensureSessionRecord(sessionId)
      return { sessionId }
    },

    async prompt(params = {}) {
      assertOpen()
      const sessionId = String(params?.sessionId ?? '').trim()
      if (!sessionId || !allowlist.has(sessionId)) {
        throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
      }
      const rec = ensureSessionRecord(sessionId)
      if (rec.activeTurnId) {
        throw AcpRequestError.invalidParams('a prompt is already in flight for this session')
      }

      let admitted
      try {
        admitted = await fromAcpContent(params.prompt, {
          threadId: sessionId,
          imageEnabled: Boolean(imageEnabled),
          uploadAttachment: (payload, signal) => apiJson('/v1/attachments', { method: 'POST', body: payload, signal }),
        })
      } catch (err) {
        if (err instanceof AcpContentError) {
          throw err.kind === 'internal'
            ? AcpRequestError.internalError(err.message)
            : AcpRequestError.invalidParams(err.message)
        }
        throw AcpRequestError.internalError(err.message)
      }

      const thread = await apiJson(`/v1/threads/${encodeURIComponent(sessionId)}`)
      const latestSeq = Number(thread?.latestSeq ?? 0)
      const sseAbort = new AbortController()
      rec.sseAbort = sseAbort

      const donePromise = new Promise((resolve) => {
        rec.turnDone = { resolve }
      })

      // Open SSE subscription BEFORE starting the turn so no early event is dropped.
      const sseResp = await fetchImpl(
        `${baseUrl}/v1/threads/${encodeURIComponent(sessionId)}/events?since_seq=${latestSeq}`,
        { headers: headers({ accept: 'text/event-stream' }), signal: sseAbort.signal },
      )
      if (!sseResp.ok) {
        sseAbort.abort()
        rec.sseAbort = null
        throw AcpRequestError.internalError(`SSE connect failed: HTTP ${sseResp.status}`)
      }

      const sseTask = consumeSseStream(sseResp, async (ev) => {
        if (ev.threadId && ev.threadId !== sessionId) return
        if (rec.activeTurnId && ev.turnId && ev.turnId !== rec.activeTurnId) return
        if (ev.kind === 'approval_requested') {
          void handleApprovalRequested(rec, ev, sseAbort.signal)
          return
        }
        for (const update of mapRuntimeEventToAcpUpdates(ev)) {
          await safeNotify(sessionId, update)
        }
        if (ev.kind === 'turn_completed' || ev.kind === 'turn_aborted' || ev.kind === 'turn_failed') {
          rec.turnDone?.resolve(turnEndToStopReason(ev.kind))
        }
      }, sseAbort.signal).catch(() => {})

      let receipt
      try {
        receipt = await apiJson(`/v1/threads/${encodeURIComponent(sessionId)}/turns`, {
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
        cancelSessionSubscriptions(rec, 'turn_start_failed')
        rec.turnDone = null
        throw AcpRequestError.internalError(err.message)
      }
      rec.activeTurnId = receipt?.turnId ?? null
      if (!rec.activeTurnId) {
        cancelSessionSubscriptions(rec, 'turn_missing_id')
        rec.turnDone = null
        throw AcpRequestError.internalError('runtime did not return turnId')
      }

      // If caller cancelled while turn creation was in flight, interrupt immediately.
      if (sseAbort.signal.aborted) {
        await apiJson(`/v1/threads/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(rec.activeTurnId)}/interrupt`, {
          method: 'POST',
          body: { discard: false, reason: 'user-stop' },
        }).catch(() => {})
      }

      const stopReason = await donePromise
      cancelSessionSubscriptions(rec, 'turn_finished')
      await sseTask
      rec.activeTurnId = null
      rec.turnDone = null
      return { stopReason }
    },

    async cancel(params = {}) {
      const sessionId = String(params?.sessionId ?? '').trim()
      const rec = sessions.get(sessionId)
      if (!rec) return
      const turnId = rec.activeTurnId
      if (turnId) {
        await apiJson(`/v1/threads/${encodeURIComponent(sessionId)}/turns/${encodeURIComponent(turnId)}/interrupt`, {
          method: 'POST',
          body: { discard: false, reason: 'user-stop' },
        }).catch((err) => logger.warn(`interrupt failed: ${err?.message ?? err}`))
      }
      cancelSessionSubscriptions(rec, 'user_cancelled')
      rec.turnDone?.resolve('cancelled')
    },

    async closeSession(params = {}) {
      assertOpen()
      const sessionId = String(params?.sessionId ?? '').trim()
      if (!sessionId || !sessions.has(sessionId)) {
        throw AcpRequestError.invalidParams(`unknown session: ${sessionId}`)
      }
      const rec = sessions.get(sessionId)
      cancelSessionSubscriptions(rec, 'session_closed')
      rec.turnDone?.resolve('cancelled')
      sessions.delete(sessionId)
      return {}
    },
  }

  /** Dispatch one JSON-RPC request/notification. */
  async function handleRpc(method, params) {
    switch (method) {
      case 'initialize': return handlers.initialize(params)
      case 'authenticate': return handlers.authenticate(params)
      case 'session/new': return handlers.newSession(params)
      case 'session/list': return handlers.listSessions(params)
      case 'session/load': return handlers.loadSession(params)
      case 'session/resume': return handlers.resumeSession(params)
      case 'session/prompt': return handlers.prompt(params)
      case 'session/cancel': return handlers.cancel(params)
      case 'session/close': return handlers.closeSession(params)
      default: throw AcpRequestError.methodNotFound(`method not found: ${method}`)
    }
  }

  /** Tear down subscriptions and pending approvals ONLY (never cancels unrelated workbench turns). */
  function dispose() {
    if (closed) return
    closed = true
    for (const rec of sessions.values()) {
      cancelSessionSubscriptions(rec, 'client_disconnected')
      rec.turnDone?.resolve('cancelled')
    }
    sessions.clear()
  }

  return {
    handlers,
    handleRpc,
    dispose,
    allowlist,
    getPendingApprovalIds: (sessionId) => [...(sessions.get(sessionId)?.pendingApprovals.keys() ?? [])],
    isClosed: () => closed,
  }
}

export function loadPrivateRuntimeConfig(configPath) {
  if (!configPath) return {}
  const raw = readFileSync(configPath, 'utf8')
  const parsed = JSON.parse(raw)
  return parsed && typeof parsed === 'object' ? parsed : {}
}

export function parseArgs(argv) {
  const out = { runtimeUrl: '', token: '', tokenFile: '', configPath: '', threads: [], imageEnabled: false, approvalTimeoutMs: DEFAULT_APPROVAL_TIMEOUT_MS }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--runtime-url') out.runtimeUrl = String(argv[++i] ?? '')
    else if (arg === '--token') out.token = String(argv[++i] ?? '')
    else if (arg === '--token-file') out.tokenFile = String(argv[++i] ?? '')
    else if (arg === '--config') out.configPath = String(argv[++i] ?? '')
    else if (arg === '--threads') out.threads = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    else if (arg === '--enable-images') out.imageEnabled = true
    else if (arg === '--approval-timeout-ms') out.approvalTimeoutMs = Math.max(10, Number(argv[++i] ?? DEFAULT_APPROVAL_TIMEOUT_MS))
  }
  return out
}

/**
 * Stdio JSON-RPC 2.0 NDJSON entrypoint.
 * stdout emits strictly JSON-RPC frames; all logs go to stderr.
 */
export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv)
  const fileCfg = opts.configPath ? loadPrivateRuntimeConfig(opts.configPath) : {}
  const runtimeUrl = opts.runtimeUrl || fileCfg.runtimeUrl || process.env.JUSCITE_RUNTIME_URL || ''
  let token = opts.token || fileCfg.token || process.env.JUSCITE_RUNTIME_TOKEN || ''
  if (!token && opts.tokenFile) token = readFileSync(opts.tokenFile, 'utf8').trim()
  const threads = opts.threads.length ? opts.threads : (Array.isArray(fileCfg.threads) ? fileCfg.threads : [])

  const { loaded: sdkLoaded } = await tryLoadAcpSdk()
  process.stderr.write(`[acp] starting stdio bridge (sdkLoaded=${sdkLoaded}, runtimeUrl=${runtimeUrl})\n`)

  const writeOut = (msg) => {
    process.stdout.write(JSON.stringify(msg) + '\n')
  }

  let nextClientReqId = 1
  const pendingClientReqs = new Map()

  const bridge = createAcpBridge({
    runtimeUrl,
    token,
    allowedThreadIds: threads,
    imageEnabled: opts.imageEnabled || fileCfg.imageEnabled === true,
    approvalTimeoutMs: opts.approvalTimeoutMs,
    notify: async (params) => {
      writeOut({ jsonrpc: JSONRPC_VERSION, method: 'session/update', params })
    },
    requestPermission: (params) => new Promise((resolve, reject) => {
      const id = `acp_perm_${nextClientReqId++}`
      pendingClientReqs.set(id, { resolve, reject })
      writeOut({ jsonrpc: JSONRPC_VERSION, id, method: 'session/request_permission', params })
    }),
  })

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', async (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg
    try {
      msg = JSON.parse(trimmed)
    } catch {
      writeOut({ jsonrpc: JSONRPC_VERSION, id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    // Response to an outgoing server->client request (e.g. session/request_permission)
    if (msg.id !== undefined && msg.method === undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const waiter = pendingClientReqs.get(msg.id)
      if (waiter) {
        pendingClientReqs.delete(msg.id)
        if (msg.error) waiter.reject(new Error(msg.error.message || 'client error'))
        else waiter.resolve(msg.result)
      }
      return
    }
    if (typeof msg.method !== 'string') return
    try {
      const result = await bridge.handleRpc(msg.method, msg.params)
      if (msg.id !== undefined) {
        writeOut({ jsonrpc: JSONRPC_VERSION, id: msg.id, result: result ?? {} })
      }
    } catch (err) {
      if (msg.id !== undefined) {
        const code = err instanceof AcpRequestError ? err.code : ERR_INTERNAL
        writeOut({ jsonrpc: JSONRPC_VERSION, id: msg.id, error: { code, message: err?.message ?? String(err) } })
      }
    }
  })

  rl.on('close', () => {
    for (const waiter of pendingClientReqs.values()) {
      waiter.reject(new Error('client disconnected'))
    }
    pendingClientReqs.clear()
    bridge.dispose()
  })
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isEntrypoint) {
  main().catch((err) => {
    process.stderr.write(`[acp] fatal: ${err?.message ?? err}\n`)
    process.exit(1)
  })
}
