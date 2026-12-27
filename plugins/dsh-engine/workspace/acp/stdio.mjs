/**
 * ACP (Agent Client Protocol) stdio bridge to an existing local Juscite runtime.
 *
 * Adapted from @deepseek-ai/dsh-acp 0.2.2-rc.5 (MIT, Copyright (c) 2026 DeepSeek)
 * Original paths: src/index.ts, src/session.ts, src/codec.ts, src/updates.ts
 * Behavior differences referenced (no code copied): hermes-acp-a58c96e (no license file).
 */
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { buildBridgeHandlers, cancelSessionSubscriptions } from '../infra/acp/bridge-ops.mjs'
import { historyItemsToAcpUpdates, mapRuntimeEventToAcpUpdates, turnEndToStopReason } from '../infra/acp/events.mjs'

export { historyItemsToAcpUpdates, mapRuntimeEventToAcpUpdates, turnEndToStopReason }
export const ACP_PROTOCOL_VERSION = 1
export const JSONRPC_VERSION = '2.0'
const ERR_INVALID_PARAMS = -32602
const ERR_METHOD_NOT_FOUND = -32601
const ERR_INTERNAL = -32603
const DEFAULT_APPROVAL_TIMEOUT_MS = 120_000

const RPC_METHODS = {
  initialize: 'initialize',
  authenticate: 'authenticate',
  'session/new': 'newSession',
  'session/list': 'listSessions',
  'session/load': 'loadSession',
  'session/resume': 'resumeSession',
  'session/prompt': 'prompt',
  'session/cancel': 'cancel',
  'session/close': 'closeSession',
}

async function tryLoadAcpSdk() {
  try {
    const sdk = await import('@agentclientprotocol/sdk')
    if (sdk && typeof sdk.agent === 'function' && sdk.methods && typeof sdk.ndJsonStream === 'function') return { loaded: true, sdk }
  } catch {}
  return { loaded: false, sdk: null }
}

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

function isLoopbackUrl(raw) {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1')
  } catch { return false }
}

function createApiJson(baseUrl, headers, fetchImpl) {
  return async function apiJson(path, { method = 'GET', body = undefined, signal = undefined } = {}) {
    const resp = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: headers(body !== undefined ? { 'content-type': 'application/json' } : {}),
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
    const text = await resp.text()
    let data = {}
    if (text) { try { data = JSON.parse(text) } catch { data = { raw: text } } }
    if (!resp.ok) {
      const err = new Error(data.message || data.error || `HTTP ${resp.status}`)
      err.status = resp.status
      err.code = data.code
      throw err
    }
    return data
  }
}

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
  const headers = (extra = {}) => ({ ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra })
  const state = {
    baseUrl,
    headers,
    fetchImpl,
    apiJson: createApiJson(baseUrl, headers, fetchImpl),
    allowlist: new Set((Array.isArray(allowedThreadIds) ? allowedThreadIds : []).map(String).filter(Boolean)),
    sessions: new Map(),
    imageEnabled,
    approvalTimeoutMs,
    notify,
    requestPermission,
    logger,
    closed: false,
    assertOpen() { if (state.closed) throw AcpRequestError.internalError('the ACP bridge has been disposed') },
  }
  const handlers = buildBridgeHandlers(state, { ACP_PROTOCOL_VERSION, AcpRequestError })
  const handleRpc = async (method, params) => {
    const key = RPC_METHODS[method]
    if (!key) throw AcpRequestError.methodNotFound(`method not found: ${method}`)
    return handlers[key](params)
  }
  const dispose = () => {
    if (state.closed) return
    state.closed = true
    for (const rec of state.sessions.values()) {
      cancelSessionSubscriptions(state, rec, 'client_disconnected')
      rec.turnDone?.resolve('cancelled')
    }
    state.sessions.clear()
  }
  return {
    handlers,
    handleRpc,
    dispose,
    allowlist: state.allowlist,
    getPendingApprovalIds: (sessionId) => [...(state.sessions.get(sessionId)?.pendingApprovals.keys() ?? [])],
    isClosed: () => state.closed,
  }
}

export function loadPrivateRuntimeConfig(configPath) {
  if (!configPath) return {}
  const parsed = JSON.parse(readFileSync(configPath, 'utf8'))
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

async function handleStdioLine(line, { bridge, pendingClientReqs, writeOut }) {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try { msg = JSON.parse(trimmed) } catch {
    return writeOut({ jsonrpc: JSONRPC_VERSION, id: null, error: { code: -32700, message: 'Parse error' } })
  }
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
    if (msg.id !== undefined) writeOut({ jsonrpc: JSONRPC_VERSION, id: msg.id, result: result ?? {} })
  } catch (err) {
    if (msg.id !== undefined) {
      const code = err instanceof AcpRequestError ? err.code : ERR_INTERNAL
      writeOut({ jsonrpc: JSONRPC_VERSION, id: msg.id, error: { code, message: err?.message ?? String(err) } })
    }
  }
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv)
  const fileCfg = opts.configPath ? loadPrivateRuntimeConfig(opts.configPath) : {}
  const runtimeUrl = opts.runtimeUrl || fileCfg.runtimeUrl || process.env.JUSCITE_RUNTIME_URL || ''
  let token = opts.token || fileCfg.token || process.env.JUSCITE_RUNTIME_TOKEN || ''
  if (!token && opts.tokenFile) token = readFileSync(opts.tokenFile, 'utf8').trim()
  const threads = opts.threads.length ? opts.threads : (Array.isArray(fileCfg.threads) ? fileCfg.threads : [])
  const { loaded: sdkLoaded } = await tryLoadAcpSdk()
  process.stderr.write(`[acp] starting stdio bridge (sdkLoaded=${sdkLoaded}, runtimeUrl=${runtimeUrl})\n`)
  const writeOut = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
  let nextClientReqId = 1
  const pendingClientReqs = new Map()
  const bridge = createAcpBridge({
    runtimeUrl,
    token,
    allowedThreadIds: threads,
    imageEnabled: opts.imageEnabled || fileCfg.imageEnabled === true,
    approvalTimeoutMs: opts.approvalTimeoutMs,
    notify: async (params) => writeOut({ jsonrpc: JSONRPC_VERSION, method: 'session/update', params }),
    requestPermission: (params) => new Promise((resolve, reject) => {
      const id = `acp_perm_${nextClientReqId++}`
      pendingClientReqs.set(id, { resolve, reject })
      writeOut({ jsonrpc: JSONRPC_VERSION, id, method: 'session/request_permission', params })
    }),
  })
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => void handleStdioLine(line, { bridge, pendingClientReqs, writeOut }))
  rl.on('close', () => {
    for (const waiter of pendingClientReqs.values()) waiter.reject(new Error('client disconnected'))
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
