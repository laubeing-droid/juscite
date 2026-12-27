import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createCourtAccountsService, redactSecrets } from './infra/cloud/court-accounts.js'

export { createCourtAccountsService }

export function rejectIntegration(message, status = 400) {
  throw Object.assign(new Error(message), { integrationError: true, status })
}

export function openRegistry(dataDir, name) {
  const dir = join(resolve(dataDir), 'modules')
  mkdirSync(dir, { recursive: true })
  return new DatabaseSync(join(dir, name + '.sqlite'))
}

// Only expose schema fields. Never serialize provider errors, keychain handles or request bodies.
export function mountRegistry(ctx, prefix, authorize, reads, writes) {
  for (const [action, handle] of Object.entries({ ...reads, ...writes })) {
    const methods = Object.hasOwn(reads, action) ? ['GET', 'HEAD'] : ['POST']
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/juscite-workspace/' + prefix + '/' + action, methods, requestBody: 'buffered',
      async fetch(request) {
        const headers = { 'cache-control': 'no-store' }
        const reply = (value, status) => request.method === 'HEAD'
          ? new Response(null, { status, headers }) : Response.json(value, { status, headers })
        try {
          const url = new URL(request.url), write = request.method === 'POST'
          if (!methods.includes(request.method)) rejectIntegration('method_not_allowed', 405)
          if (request.headers.get('sec-fetch-site') === 'cross-site' ||
            (request.headers.has('origin') && request.headers.get('origin') !== url.origin))
            rejectIntegration('origin_rejected', 403)
          if (write && !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || ''))
            rejectIntegration('json_required', 415)
          const input = write ? await request.json() : Object.fromEntries(url.searchParams)
          if (!input || typeof input !== 'object' || Array.isArray(input)) rejectIntegration('invalid_request')
          const scope = await authorize(request, write)
          return reply({ ok: true, data: await handle(input, scope) }, 200)
        } catch (error) {
          return error.integrationError ? reply({ error: error.message }, error.status)
            : reply({ error: 'integration_unavailable' }, 503)
        }
      },
    }))
  }
}

export function integrationAccess(team, access) {
  return async (request, write) => {
    const identity = await access.authorizeRequest(request, { enrolledMfa: write })
    const org = team.config()?.organizationId
    if (!identity.ok || team.verify(request)) rejectIntegration('integration_access_denied', identity.status || 403)
    if (org && !(identity.authenticated && ['admin', 'owner'].includes(identity.teamRole))) rejectIntegration('team_forbidden', 403)
    if (!org && identity.enabled && !(identity.authenticated && identity.localOwner)) rejectIntegration('personal_forbidden', 403)
    return org || 'personal'
  }
}

const safeId = value => typeof value === 'string' && /^[\w.-]{1,96}$/.test(value)

function locateIntegration(st, provider, scope, profile = 'default') {
  const spec = st.providers.find(s => s.provider === provider)
  if (!spec || !safeId(profile) || scope !== st.currentScope()) rejectIntegration('integration_scope_invalid')
  const id = JSON.stringify([scope, profile, provider])
  const row = st.db.prepare('SELECT * FROM integrations WHERE id=?').get(id)
  return {
    id, spec, handler: st.handlers.get(provider), config: JSON.parse(row?.publicConfig || '{}'),
    refs: JSON.parse(row?.credentialRefs || '{}'), row, enabled: !!row?.enabled,
  }
}

const isSubscribed = (st, id, event) => !!st.db.prepare('SELECT 1 FROM event_subscriptions WHERE id=? AND event=? AND enabled=1').get(id, event)

function stopIntegration(st, id) {
  st.operations.get(id)?.abort(); st.operations.delete(id)
  st.sessions.get(id)?.controller.abort(); st.sessions.delete(id)
}

function invalidateIntegration(st, id) {
  stopIntegration(st, id)
  for (const fn of st.listeners) fn(id)
}

async function readCredentials(st, state) {
  const values = {}
  for (const [name, kind] of Object.entries(state.spec.configSchema)) {
    if (kind === 'public') { if (!state.config[name]) return null }
    else {
      if (!state.refs[name] || !st.keychain) return null
      values[name] = await st.keychain.get(state.refs[name])
      if (!values[name]) return null
    }
  }
  return values
}

async function getIntegration(st, provider, scope = st.currentScope(), profile) {
  const state = locateIntegration(st, provider, scope, profile)
  const { row, handler, enabled, config, spec, id } = state
  let configured = false, lastError = row?.lastError || null
  try { configured = !!await readCredentials(st, state) } catch { lastError = 'keychain_unavailable' }
  const available = configured && enabled && handler && row?.status === 'available'
  return {
    ...spec, handlerImplemented: !!handler, publicConfig: config, configured, enabled,
    status: !handler ? 'not_implanted' : available ? 'available' : 'needs_config',
    needsReconnect: !!(handler && enabled && configured && !available),
    pending: st.db.prepare('SELECT id,event,receivedAt FROM pending_inbound WHERE binding=? ORDER BY rowid DESC LIMIT 50').all(id),
    lastRefreshAt: row?.lastRefreshAt || null, lastError, pairing: !!handler?.pair,
    capabilities: { authorize: !!handler?.pair, refresh: !!handler?.refresh, revoke: !!handler?.revoke },
    subscriptions: spec.events.filter(event => isSubscribed(st, id, event)),
  }
}

async function applyConfigChange(st, { id, spec, refs, config: pub, provider }, config, status) {
  const changes = Object.entries(config).filter(([name]) => Object.hasOwn(spec.configSchema, name))
  for (const [name, value] of changes) {
    if (typeof value !== 'string' || value.length > 4096 || (spec.configSchema[name] === 'public' && value && !safeId(value)))
      rejectIntegration('config_invalid')
  }
  st.db.prepare('UPDATE integrations SET status=?,lastError=NULL WHERE id=?').run(status, id)
  for (const [name, value] of changes) {
    if (spec.configSchema[name] === 'public') pub[name] = value
    else {
      if (!st.keychain) rejectIntegration('keychain_unavailable', 503)
      if (value) {
        refs[name] ||= 'workspace.integrations.' + provider + '.' + name + '.' + randomUUID()
        await st.keychain.set(refs[name], value)
      } else if (refs[name]) {
        await st.keychain.delete(refs[name])
        delete refs[name]
      }
      st.db.prepare('UPDATE integrations SET credentialRefs=? WHERE id=?').run(JSON.stringify(refs), id)
    }
  }
  st.db.prepare('UPDATE integrations SET publicConfig=? WHERE id=?').run(JSON.stringify(pub), id)
}

async function changeIntegration(st, action, { provider, profileId, config = {}, event, enabled }, scope) {
  const loc = locateIntegration(st, provider, scope, profileId)
  const { id, spec, refs, handler } = loc
  if (st.pending.has(id)) rejectIntegration('integration_busy', 409)
  st.pending.add(id)
  try {
    if (action === 'dismiss') st.db.prepare('DELETE FROM pending_inbound WHERE id=? AND binding=?').run(event, id)
    else if (action === 'subscribe') {
      if (!spec.events.includes(event) || typeof enabled !== 'boolean') rejectIntegration('event_invalid')
      st.db.prepare('INSERT OR REPLACE INTO event_subscriptions VALUES (?,?,?,?)').run(id, provider, event, +enabled)
      if (!enabled) invalidateIntegration(st, id)
    } else {
      const status = handler ? 'needs_config' : 'not_implanted'
      st.db.prepare("INSERT OR IGNORE INTO integrations VALUES(?,?,0,'{}','{}',?,NULL,NULL)").run(id, provider, status)
      invalidateIntegration(st, id)
      if (action === 'delete') {
        st.db.prepare('UPDATE integrations SET enabled=0 WHERE id=?').run(id)
        st.db.prepare('DELETE FROM pending_inbound WHERE binding=?').run(id)
        st.db.prepare('DELETE FROM event_subscriptions WHERE id=?').run(id)
        for (const key of Object.values(refs)) await st.keychain.delete(key)
        st.db.prepare('DELETE FROM integrations WHERE id=?').run(id)
      } else if (action === 'config') await applyConfigChange(st, { ...loc, provider }, config, status)
      else st.db.prepare('UPDATE integrations SET enabled=?, status=?, lastError=NULL WHERE id=?').run(+(action === 'enable'), status, id)
    }
    return await getIntegration(st, provider, scope, profileId)
  } finally { st.pending.delete(id) }
}

async function refreshIntegration(st, provider, scope = st.currentScope(), profileId) {
  const state = locateIntegration(st, provider, scope, profileId)
  const { id, handler, config } = state
  if (state.enabled && !st.operations.has(id) && !st.pending.has(id)) {
    const controller = new AbortController()
    st.operations.set(id, controller)
    let error = 'refresh_not_implemented'
    try {
      if (handler?.refresh) {
        const secrets = await readCredentials(st, state)
        error = 'credentials_missing'
        if (secrets && !controller.signal.aborted && st.currentScope() === scope) {
          const result = await handler.refresh({ scope, profileId, config, secrets, assertOutbound: st.assertOutbound, signal: controller.signal })
          error = result?.ok === true ? null : 'refresh_failed'
        }
      }
    } catch { error = 'refresh_failed' }
    if (!controller.signal.aborted) {
      st.operations.delete(id)
      st.db.prepare('UPDATE integrations SET status=?, lastRefreshAt=?, lastError=? WHERE id=?')
        .run(!handler ? 'not_implanted' : error ? 'needs_config' : 'available', new Date().toISOString(), error, id)
    }
  }
  return getIntegration(st, provider, scope, profileId)
}

async function pairIntegration(st, { provider, profileId, action, userId, sessionId }, scope = st.currentScope()) {
  const { id, handler, enabled, config } = locateIntegration(st, provider, scope, profileId)
  if (!enabled || !handler?.pair || st.pending.has(id)) rejectIntegration('pairing_unavailable', 409)
  let session = st.sessions.get(id)
  if (action === 'start') {
    if (!safeId(sessionId)) rejectIntegration('pairing_id_required')
    stopIntegration(st, id)
    session = { sessionId, controller: new AbortController(), state: 'starting' }
    st.sessions.set(id, session)
  }
  if (!session || sessionId !== session.sessionId) rejectIntegration('pairing_session_changed', 409)
  if (action === 'cancel') { stopIntegration(st, id); return { state: 'cancelled' } }
  if (session.busy || !({ start: ['starting'], poll: ['waiting'], apply: ['ready'], approve: ['success'], revoke: ['success'] })[action]?.includes?.(session.state))
    rejectIntegration('pairing_state_invalid')
  if (['approve', 'revoke'].includes(action) && !session.users.some(u => u.id === userId)) rejectIntegration('pairing_user_invalid')
  session.busy = true
  try {
    const result = await handler.pair({ action, scope, profileId, sessionId, userId, config, assertOutbound: st.assertOutbound, signal: session.controller.signal })
    if (st.sessions.get(id) !== session || scope !== st.currentScope()) return { state: 'cancelled' }
    const states = ['start', 'poll'].includes(action) ? ['waiting', 'ready', 'expired', 'error'] : ['success', 'expired', 'error']
    if (!states.includes(result.state) || result.state === 'error') rejectIntegration('pairing_failed')
    const users = (result.users || []).map(u => {
      if (!safeId(u.id)) rejectIntegration('pairing_user_invalid')
      return { id: u.id, approved: u.approved === true }
    })
    session.state = result.state; session.users = users
    return { state: session.state, users, qr: session.state === 'waiting' ? String(result.qr || '').slice(0, 2048) : '' }
  } finally { session.busy = false }
}

export function createIntegrationsService({ dataDir, keychain, assertOutbound, assets, currentScope = () => 'personal' }) {
  const catalog = assets ?? JSON.parse(readFileSync(new URL('./assets/integrations.json', import.meta.url)))
  const providers = [...catalog.providers, ...(catalog.channels || [])]
  const db = openRegistry(dataDir, 'integrations')
  db.exec("CREATE TABLE IF NOT EXISTS integrations(id TEXT PRIMARY KEY, provider TEXT, enabled INTEGER, publicConfig TEXT, credentialRefs TEXT, status TEXT CHECK(status IN('available','needs_config','not_implanted')), lastRefreshAt TEXT, lastError TEXT);" +
    "CREATE TABLE IF NOT EXISTS pending_inbound(id TEXT PRIMARY KEY, binding TEXT, event TEXT, receivedAt TEXT);" +
    "CREATE TABLE IF NOT EXISTS event_subscriptions(id TEXT, provider TEXT, event TEXT, enabled INTEGER, PRIMARY KEY(id,event));")
  const st = { db, keychain, assertOutbound, providers, currentScope, handlers: new Map(), sessions: new Map(), operations: new Map(), listeners: new Set(), pending: new Set() }
  return {
    currentScope,
    get: (p, s, pr) => getIntegration(st, p, s, pr),
    refresh: (p, s, pr) => refreshIntegration(st, p, s, pr),
    pairing: (i, s) => pairIntegration(st, i, s),
    list: (scope, profile) => Promise.all(providers.map(p => getIntegration(st, p.provider, scope, profile))),
    registerHandler(provider, handler) {
      locateIntegration(st, provider, currentScope())
      if (!handler?.refresh && !handler?.pair) rejectIntegration('handler_invalid')
      st.handlers.set(provider, handler)
    },
    onInvalidate(fn) { st.listeners.add(fn); return () => st.listeners.delete(fn) },
    binding(provider, event, scope, profileId) {
      const state = locateIntegration(st, provider, scope, profileId)
      if (!state.spec.events.includes(event)) rejectIntegration('event_invalid')
      return state.id
    },
    async active(provider, event, scope, profileId) {
      const { id } = locateIntegration(st, provider, scope, profileId)
      const item = await getIntegration(st, provider, scope, profileId)
      return !st.pending.has(id) && isSubscribed(st, id, event) && item.status === 'available' &&
        locateIntegration(st, provider, scope, profileId).row?.status === 'available'
    },
    async inbound(provider, event, profileId) {
      const scope = currentScope()
      if (!await this.active(provider, event, scope, profileId)) rejectIntegration('subscription_disabled')
      const binding = this.binding(provider, event, scope, profileId), id = randomUUID()
      db.prepare('INSERT INTO pending_inbound VALUES(?,?,?,?)').run(id, binding, event, new Date().toISOString())
      return { id, provider, event, state: 'pending', requiresUserAction: true }
    },
    change: (action, input, scope = currentScope()) => changeIntegration(st, action, input, scope),
    close() { for (const id of [...st.operations.keys(), ...st.sessions.keys()]) stopIntegration(st, id); db.close() },
  }
}

export function mountIntegrationsRoutes(ctx, { service, authorize }) {
  const writes = {}
  for (const action of ['config', 'enable', 'disable', 'subscribe', 'delete', 'dismiss'])
    writes[action] = (input, scope) => service.change(action, input, scope)
  mountRegistry(ctx, 'integrations', authorize, {
    list: (q, s) => service.list(s, q.profileId), get: (q, s) => service.get(q.provider, s, q.profileId),
  }, {
    ...writes, pairing: service.pairing,
    async refresh(q, s) {
      if (q.provider) return service.refresh(q.provider, s, q.profileId)
      return Promise.all((await service.list(s, q.profileId)).map(p => service.refresh(p.provider, s, q.profileId)))
    },
  })
}

export function mountIntegrations(ctx, { dataDir, keychain, loginPlugin, openLoginPage, authorize } = {}) {
  const accounts = createCourtAccountsService({ dataDir, keychain, loginPlugin, openLoginPage })
  const resolveActor = async (req, write = false) => {
    const headerActor = req.headers.get('x-juscite-actor')
    if (headerActor && safeId(headerActor)) return headerActor
    return typeof authorize === 'function' ? String((await authorize(req, write)) || 'local-owner') : 'local-owner'
  }
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      const reply = (val, status = 200) => request.method === 'HEAD' ? new Response(null, { status, headers }) : Response.json(val, { status, headers })
      try {
        const write = request.method === 'POST', actorId = await resolveActor(request, write)
        const input = write ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
        return reply({ ok: true, ...(await fn(input, actorId, request)) }, 200)
      } catch (err) {
        if (err?.integrationError) return reply({ ok: false, error: err.message, code: err.message }, err.status || 400)
        return reply({ ok: false, error: redactSecrets(err?.message || 'integrations_error') }, 500)
      }
    },
  }))
  // 闭集限制：runtime connection.fetch 只允许 GET/HEAD/POST，且同一精确路径只能注册一次；删除走 POST /integrations/accounts/delete。
  route('/integrations/accounts', ['GET', 'HEAD', 'POST'], async (input, actorId, request) => {
    if (request.method === 'POST') {
      if (input?.action === 'delete') return await accounts.deleteAccount({ id: input.id, actorId })
      if (input?.action === 'update' && input?.id) return { account: await accounts.updateAccount({ ...input, actorId }) }
      return { account: await accounts.upsertAccount({ ...input, actorId }) }
    }
    return { accounts: accounts.listAccounts({ actorId }), logs: accounts.getLogs().slice(-50) }
  })
  route('/integrations/accounts/delete', ['POST'], (input, actorId) => accounts.deleteAccount({ id: input?.id, actorId }))
  route('/integrations/login/batch', ['GET', 'HEAD', 'POST'], async (input, actorId, request) => {
    if (request.method === 'POST') return { batch: await accounts.startBatchLogin(input?.accountIds, { actorId }) }
    const batch = accounts.getBatchStatus(input?.id)
    if (!batch) rejectIntegration('batch_not_found', 404)
    return { batch }
  })
  route('/integrations/login/cancel', ['POST'], input => ({ batch: accounts.cancelBatchLogin(input?.id ?? input?.batchId) }))
  return accounts
}
