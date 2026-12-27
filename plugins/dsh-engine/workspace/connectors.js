import { randomBytes, randomUUID } from 'node:crypto'
import { sha256B64u as digest } from './infra/common.js'
import { mountRegistry, openRegistry, rejectIntegration as fail } from './integrations.js'
import { createWebNetwork } from './web-network.mjs'

const nonce = () => randomBytes(32).toString('base64url')
const tokenKey = id => 'workspace.connectors.' + id + '.token'
const validTool = value => typeof value === 'string' && /^[\w.-]{1,128}$/.test(value)
const publicRow = ({ id, name, status, lastError, toolCacheJson, issuer, transport, lastRefreshAt }) =>
  ({ id, name, status, lastError, tools: JSON.parse(toolCacheJson), issuer, transport, lastRefreshAt })

function checked(url, origin) {
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search || (origin && u.origin !== origin))
    fail('connector_invalid_endpoint')
  return u
}

function getConn(st, id, scope) {
  if (st.closed || !scope || !st.active(scope)) fail('connector_access_denied', 403)
  const c = st.db.prepare('SELECT * FROM connectors WHERE id=? AND scopePrincipalId=?').get(id, scope)
  if (!c) fail('connector_missing', 404)
  return c
}

function auditConn(st, c, action, status, tool = null, start = st.now(), bytes = 0) {
  if (!st.closed) st.run('INSERT INTO connector_audit VALUES(?,?,?,?,?,?,?,?,?,?)',
    randomUUID(), c.id, action, tool, c.scopePrincipalId, status, st.now() - start, bytes, c.scopePrincipalId, st.now())
}

function stopConn(st, id) {
  clearTimeout(st.flow.get(id)?.timer)
  st.flow.delete(id)
  st.controllers.get(id)?.abort()
  st.controllers.delete(id)
  st.sessions.delete(id)
  st.run('DELETE FROM connector_oauth_states WHERE connectorId=?', id)
}

function checkConn(st, c) {
  const fresh = getConn(st, c.id, c.scopePrincipalId)
  if (fresh.revision !== c.revision) fail('connector_changed', 409)
  return fresh
}

function resetConn(st, c, error) {
  checkConn(st, c)
  stopConn(st, c.id)
  st.run("UPDATE connectors SET status=?,revision=revision+1,lastError=?,toolCacheJson='[]' WHERE id=?", error ? 'error' : 'disconnected', error, c.id)
  st.run("UPDATE connector_approvals SET status='rejected',argsJson=NULL,consumedAt=? WHERE connectorId=? AND status='pending'", st.now(), c.id)
}

async function sendConn(st, c, url, init = {}) {
  checkConn(st, c)
  const target = checked(url)
  st.assertOutbound(target.hostname)
  if (!st.controllers.has(c.id)) st.controllers.set(c.id, new AbortController())
  const signal = AbortSignal.any([AbortSignal.timeout(15000), st.controllers.get(c.id).signal])
  try {
    const response = await st.fetch(target.href, { ...init, signal, redirect: 'error' })
    const text = await response.text()
    checkConn(st, c)
    if (response.status === 202 && !text) return { response }
    return { response, body: JSON.parse(text.startsWith('data:') ? text.slice(5).trim() : text) }
  } catch {
    fail(signal.aborted ? (signal.reason?.name === 'TimeoutError' ? 'connector_timeout' : 'connector_cancelled') : 'connector_unavailable', 503)
  }
}

async function storeToken(st, c, token) {
  checkConn(st, c)
  await st.keychain.set(tokenKey(c.id), JSON.stringify(token))
  try { checkConn(st, c) } catch (e) {
    await st.keychain.delete(tokenKey(c.id))
    throw e
  }
  st.run('UPDATE connectors SET lastRefreshAt=? WHERE id=?', st.now(), c.id)
}

async function exchangeToken(st, c, fields, previous) {
  const { body, response } = await sendConn(st, c, c.tokenUrl, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, ...fields }).toString(),
  })
  if (['invalid_grant', 'invalid_client', 'unauthorized_client'].includes(body?.error)) {
    resetConn(st, c, 'reconnect_required')
    fail('reconnect_required', 401)
  }
  if (!response.ok || typeof body?.access_token !== 'string' || !body.access_token ||
    (body.token_type && String(body.token_type).toLowerCase() !== 'bearer')) fail('token_unavailable', 503)
  const token = {
    access: body.access_token, refresh: body.refresh_token || previous?.refresh,
    expires: st.now() + 1000 * (Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600),
  }
  checkConn(st, c)
  if (previous) await storeToken(st, c, token)
  return token
}

function singleFlight(st, c, fn) {
  if (!st.flights.has(c.id)) st.flights.set(c.id, fn().finally(() => st.flights.delete(c.id)))
  return st.flights.get(c.id)
}

function freshToken(st, c) {
  if (checkConn(st, c).status !== 'ready') fail('reconnect_required', 409)
  return singleFlight(st, c, async () => {
    const token = JSON.parse(await st.keychain.get(tokenKey(c.id)))
    checkConn(st, c)
    if (token?.access && token.expires > st.now() + 60000) return token
    if (!token?.refresh) { resetConn(st, c, 'reconnect_required'); fail('reconnect_required', 401) }
    return exchangeToken(st, c, { grant_type: 'refresh_token', refresh_token: token.refresh }, token)
  })
}

async function rpcCall(st, c, token, method, params, session) {
  const id = method === 'notifications/initialized' ? undefined : randomUUID()
  const { response, body } = await sendConn(st, c, c.transport, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token.access, accept: 'application/json, text/event-stream', 'content-type': 'application/json',
      ...(session?.id ? { 'mcp-session-id': session.id } : {}), ...(session ? { 'mcp-protocol-version': session.version } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
  if (!response.ok || (id && (body?.id !== id || body.jsonrpc !== '2.0' || !body.result))) fail('mcp_response_invalid', 502)
  return method === 'initialize' ? { id: response.headers.get('mcp-session-id'), version: body.result.protocolVersion } : body?.result
}

async function mcpClient(st, c, token) {
  if (!st.sessions.has(c.id)) st.sessions.set(c.id, (async () => {
    const s = await rpcCall(st, c, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Juscite', version: '1' } })
    await rpcCall(st, c, token, 'notifications/initialized', {}, s)
    return s
  })().catch(e => { st.sessions.delete(c.id); throw e }))
  return st.sessions.get(c.id)
}

async function loadCatalog(st, c, token) {
  const s = await mcpClient(st, c, token), tools = []
  let cursor
  for (let page = 0; page < 10; page++) {
    const list = await rpcCall(st, c, token, 'tools/list', { cursor }, s)
    for (const t of list.tools) {
      if (!validTool(t.name) || [token.access, token.refresh].some(k => k && t.name.includes(k)) || tools.some(x => x.name === t.name)) fail('invalid_tool')
      tools.push({ name: t.name, readOnly: t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint !== true })
    }
    if (!(cursor = list.nextCursor)) break
  }
  if (cursor) fail('tool_catalog_too_large')
  await storeToken(st, c, token)
  checkConn(st, c)
  st.run("UPDATE connectors SET toolCacheJson=?,status='ready',lastError=NULL WHERE id=?", JSON.stringify(tools), c.id)
}

function toolFor(c, tool) {
  const descriptor = JSON.parse(c.toolCacheJson).find(t => t.name === tool)
  if (c.status !== 'ready' || !descriptor) fail('tool_unavailable', 404)
  return descriptor
}

async function invokeTool(st, c, tool, args) {
  const start = st.now()
  let sent = false
  try {
    const token = await freshToken(st, c), session = await mcpClient(st, c, token)
    checkConn(st, c)
    sent = true
    const reply = await rpcCall(st, c, token, 'tools/call', { name: tool, arguments: args }, session)
    checkConn(st, c)
    const result = JSON.stringify(reply)
    auditConn(st, c, 'call', reply.isError ? 'error' : 'ok', tool, start, Buffer.byteLength(result))
    return [token.access, token.refresh].some(v => v && result.includes(v)) ? { redacted: true } : { result: reply }
  } catch (e) {
    auditConn(st, c, 'call', sent ? 'unknown' : 'blocked', tool, start)
    if (sent) fail('result_unknown_do_not_retry', 502)
    throw e
  }
}

function cancelConn(st, c, reason) {
  if (checkConn(st, c).status === 'authorizing') { resetConn(st, c, reason); auditConn(st, c, 'authorize', reason || 'cancelled') }
}

function registerConnector(st, { name, issuer, transport, clientId }, scope) {
  if (!scope || !st.active(scope)) fail('connector_access_denied', 403)
  if (typeof name !== 'string' || !name.trim() || name.length > 100 || typeof clientId !== 'string' || !clientId.trim() || clientId.length > 256)
    fail('invalid_registration')
  const auth = checked(issuer), endpoint = checked(transport)
  st.assertOutbound(auth.hostname)
  st.assertOutbound(endpoint.hostname)
  const id = randomUUID()
  st.run("INSERT INTO connectors(id,scopePrincipalId,name,issuer,transport,clientId,status,toolCacheJson,createdAt) VALUES(?,?,?,?,?,?,'disconnected','[]',?)",
    id, scope, name.trim(), auth.href, endpoint.href, clientId, st.now())
  auditConn(st, getConn(st, id, scope), 'register', 'ok')
  return { id }
}

async function beginAuthorize(st, { connectorId, redirectUri }, scope) {
  const old = getConn(st, connectorId, scope), target = new URL(redirectUri)
  if (target.origin !== 'http://127.0.0.1:' + target.port || !target.port || target.pathname !== '/mcp/callback' || target.href !== target.origin + target.pathname)
    fail('invalid_loopback')
  if (old.status === 'authorizing' || old.lastError === 'removal_pending' || st.flights.has(old.id)) fail('authorization_busy', 409)
  resetConn(st, old, null)
  const c = getConn(st, connectorId, scope)
  st.run("UPDATE connectors SET status='authorizing' WHERE id=?", c.id)
  try {
    const issuer = new URL(c.issuer)
    const { body, response } = await sendConn(st, c, issuer.origin + '/.well-known/oauth-authorization-server' + issuer.pathname.replace(/\/$/, ''))
    if (!response.ok || checked(body.issuer).href !== issuer.href || !body.code_challenge_methods_supported?.includes('S256')) fail('invalid_discovery')
    const url = checked(body.authorization_endpoint, issuer.origin), token = checked(body.token_endpoint, issuer.origin)
    const verifier = nonce(), state = nonce()
    url.search = new URLSearchParams({
      client_id: c.clientId, response_type: 'code', redirect_uri: target.href, state,
      code_challenge_method: 'S256', code_challenge: digest(verifier), resource: c.transport,
    }).toString()
    checkConn(st, c)
    st.run('UPDATE connectors SET tokenUrl=? WHERE id=?', token.href, c.id)
    st.run('INSERT INTO connector_oauth_states VALUES(?,?,NULL,?,NULL)', digest(state), c.id, st.now() + 120000)
    const timer = setTimeout(() => {
      if (st.flow.has(c.id)) { stopConn(st, c.id); st.run("UPDATE connectors SET status='error',lastError='authorization_expired',revision=revision+1 WHERE id=?", c.id) }
    }, 120000)
    timer.unref()
    st.flow.set(c.id, { verifier, redirectUri: target.href, timer })
    return { authorizationUrl: url.href, state }
  } catch (e) {
    if (!st.closed && st.active(scope) && st.all('SELECT 1 FROM connectors WHERE id=? AND revision=?', c.id, c.revision).length) cancelConn(st, c, 'discovery_failed')
    throw e
  }
}

async function completeAuthorize(st, { connectorId, state, code }) {
  if (typeof state !== 'string' || typeof code !== 'string' || !code || code.length > 8192) fail('invalid_callback')
  const hash = digest(state)
  const row = st.all('SELECT c.scopePrincipalId FROM connectors c JOIN connector_oauth_states s ON s.connectorId=c.id WHERE c.id=? AND s.stateHash=?', connectorId, hash)[0]
  const pending = st.flow.get(connectorId)
  if (!row || !pending) fail('authorization_expired', 409)
  const c = getConn(st, connectorId, row.scopePrincipalId)
  if (!st.run('UPDATE connector_oauth_states SET consumedAt=? WHERE connectorId=? AND stateHash=? AND consumedAt IS NULL AND expiresAt>?', st.now(), c.id, hash, st.now()).changes)
    fail('authorization_expired', 409)
  clearTimeout(pending.timer)
  st.flow.delete(c.id)
  try {
    await singleFlight(st, c, async () => {
      const token = await exchangeToken(st, c, { grant_type: 'authorization_code', code, code_verifier: pending.verifier, redirect_uri: pending.redirectUri, resource: c.transport })
      await loadCatalog(st, c, token)
    })
    auditConn(st, c, 'authorize', 'ok')
    return {}
  } catch (e) {
    if (!st.closed && st.all('SELECT 1 FROM connectors WHERE id=? AND revision=?', c.id, c.revision).length) {
      stopConn(st, c.id)
      const reason = e.message === 'connector_timeout' ? 'connector_timeout' : 'reconnect_required'
      st.run("UPDATE connectors SET status='error',lastError=?,revision=revision+1 WHERE id=?", reason, c.id)
      auditConn(st, c, 'authorize', reason)
    }
    throw e
  } finally {
    if (!st.closed) st.run('DELETE FROM connector_oauth_states WHERE stateHash=?', hash)
  }
}

async function requestApproval(st, { connectorId, tool, args }, scope) {
  const c = getConn(st, connectorId, scope), descriptor = toolFor(c, tool)
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('invalid_args')
  const json = JSON.stringify(args)
  if (Buffer.byteLength(json) > 65536) fail('args_too_large')
  if (descriptor.readOnly) return invokeTool(st, c, tool, args)
  const id = randomUUID()
  st.run("INSERT INTO connector_approvals VALUES(?,?,?,?,?,'pending',?,?,NULL,?)", id, c.id, tool, digest(json), json, scope, st.now(), c.revision)
  auditConn(st, c, 'proposal', 'pending', tool)
  return { approvalId: id }
}

function callApproved(st, { connectorId, approvalId, tool, argsDigest }, scope, reject = false) {
  const c = getConn(st, connectorId, scope)
  const a = st.all("SELECT * FROM connector_approvals WHERE id=? AND createdBy=? AND connectorId=? AND status='pending'", approvalId, scope, c.id)[0]
  if (!a || a.tool !== tool || a.revision !== c.revision || a.argsDigest !== argsDigest || digest(a.argsJson) !== argsDigest) {
    auditConn(st, c, 'approval', 'blocked')
    fail('approval_mismatch', 409)
  }
  toolFor(c, tool)
  if (!st.run("UPDATE connector_approvals SET status=?,consumedAt=?,argsJson=NULL WHERE id=? AND status='pending' AND argsDigest=? AND revision=?",
    reject ? 'rejected' : 'consumed', st.now(), approvalId, argsDigest, c.revision).changes) fail('approval_used', 409)
  auditConn(st, c, 'approval', reject ? 'rejected' : 'approved', tool)
  return reject ? {} : invokeTool(st, c, tool, JSON.parse(a.argsJson))
}

async function removeConnector(st, { connectorId }, scope) {
  const c = getConn(st, connectorId, scope)
  resetConn(st, c, 'removal_pending')
  await st.flights.get(c.id)?.catch(() => undefined)
  await st.keychain.delete(tokenKey(c.id))
  st.run('DELETE FROM connector_approvals WHERE connectorId=?', c.id)
  st.run('DELETE FROM connectors WHERE id=? AND scopePrincipalId=?', c.id, scope)
  auditConn(st, c, 'remove', 'ok')
  return {}
}

export function createConnectorsService({ dataDir, keychain, now = Date.now, assertOutbound,
  fetch = createWebNetwork({ loopbackPorts: new Set(), maxResponseBytes: 1024 * 1024 }).fetch,
  active = () => true }) {
  const db = openRegistry(dataDir, 'connectors')
  db.exec("CREATE TABLE IF NOT EXISTS connectors(id TEXT PRIMARY KEY,scopePrincipalId TEXT,name TEXT,issuer TEXT,transport TEXT,clientId TEXT,status TEXT CHECK(status IN('disconnected','authorizing','ready','error')),toolCacheJson TEXT,lastRefreshAt INTEGER,lastError TEXT,createdAt INTEGER,tokenUrl TEXT,revision INTEGER DEFAULT 0);" +
    "CREATE TABLE IF NOT EXISTS connector_oauth_states(stateHash TEXT PRIMARY KEY,connectorId TEXT,verifier TEXT,expiresAt INTEGER,consumedAt INTEGER);" +
    "CREATE TABLE IF NOT EXISTS connector_approvals(id TEXT PRIMARY KEY,connectorId TEXT,tool TEXT,argsDigest TEXT,argsJson TEXT,status CHECK(status IN('pending','approved','rejected','consumed')),createdBy TEXT,createdAt INTEGER,consumedAt INTEGER,revision INTEGER);" +
    "CREATE TABLE IF NOT EXISTS connector_audit(id TEXT PRIMARY KEY,connectorId TEXT,action TEXT,tool TEXT,scope TEXT,status TEXT,durationMs INTEGER,bytes INTEGER,actor TEXT,createdAt INTEGER);" +
    "DELETE FROM connector_oauth_states;UPDATE connectors SET status='error',lastError='authorization_expired' WHERE status='authorizing';")
  const st = {
    db, keychain, now, assertOutbound, fetch, active, closed: false,
    flow: new Map(), flights: new Map(), sessions: new Map(), controllers: new Map(),
    run: (sql, ...args) => db.prepare(sql).run(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args),
  }
  return {
    register: (b, s) => registerConnector(st, b, s),
    list: (_, s) => ({
      connectors: st.all('SELECT * FROM connectors WHERE scopePrincipalId=? ORDER BY createdAt DESC', s).map(publicRow),
      pending: st.all("SELECT id,connectorId,tool,argsJson,argsDigest FROM connector_approvals WHERE createdBy=? AND status='pending'", s)
        .map(({ argsJson, ...row }) => ({ ...row, summary: Object.keys(JSON.parse(argsJson)).slice(0, 20), bytes: Buffer.byteLength(argsJson) })),
    }),
    detail: ({ connectorId }, s) => publicRow(getConn(st, connectorId, s)),
    audit: ({ page }, s) => st.all('SELECT * FROM connector_audit WHERE scope=? ORDER BY rowid DESC LIMIT 20 OFFSET ?', s, 20 * Math.min(100000, Math.max(0, Number(page) | 0))),
    remove: (b, s) => removeConnector(st, b, s),
    beginAuthorize: (b, s) => beginAuthorize(st, b, s),
    cancel: ({ connectorId }, s) => { cancelConn(st, getConn(st, connectorId, s), null); return {} },
    completeAuthorize: b => completeAuthorize(st, b),
    requestApproval: (b, s) => requestApproval(st, b, s),
    callApproved: (b, s, r = false) => callApproved(st, b, s, r),
    async close() {
      st.closed = true
      for (const id of st.controllers.keys()) stopConn(st, id)
      await Promise.allSettled(st.flights.values())
      db.close()
    },
  }
}

export function mountConnectorRoutes(ctx, { service, team, access }) {
  async function authorize(request, write) {
    const identity = await access.authorizeRequest(request, { enrolledMfa: write })
    const org = team.config()?.organizationId
    if (!identity.ok || !identity.authenticated || !identity.principalId || team.verify(request) ||
      !(org ? identity.teamRole : identity.localOwner)) fail('connector_access_denied', 403)
    return JSON.stringify([org || null, identity.principalId])
  }
  mountRegistry(ctx, 'connectors', authorize, { list: service.list, detail: service.detail, audit: service.audit }, {
    register: service.register, authorize: service.beginAuthorize, cancel: service.cancel, callback: service.completeAuthorize,
    remove: service.remove, call: service.requestApproval, approve: service.callApproved, reject: (b, s) => service.callApproved(b, s, true),
  })
  ctx.effect(() => () => service.close())
}
