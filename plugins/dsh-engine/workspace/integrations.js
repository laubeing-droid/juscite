import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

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
    if (org && !(identity.authenticated && ['admin', 'owner'].includes(identity.teamRole)))
      rejectIntegration('team_forbidden', 403)
    if (!org && identity.enabled && !(identity.authenticated && identity.localOwner))
      rejectIntegration('personal_forbidden', 403)
    return org || 'personal'
  }
}

const safeId = value => typeof value === 'string' && /^[\w.-]{1,96}$/.test(value)
export function createIntegrationsService({ dataDir, keychain, assertOutbound, assets, currentScope = () => 'personal' }) {
  const catalog = assets ?? JSON.parse(readFileSync(new URL('./assets/integrations.json', import.meta.url)))
  const providers = [...catalog.providers, ...(catalog.channels || [])]
  const db = openRegistry(dataDir, 'integrations')
  db.exec("CREATE TABLE IF NOT EXISTS integrations(id TEXT PRIMARY KEY, provider TEXT, enabled INTEGER, publicConfig TEXT, credentialRefs TEXT, status TEXT CHECK(status IN('available','needs_config','not_implanted')), lastRefreshAt TEXT, lastError TEXT);" +
    "CREATE TABLE IF NOT EXISTS pending_inbound(id TEXT PRIMARY KEY, binding TEXT, event TEXT, receivedAt TEXT);" +
    "CREATE TABLE IF NOT EXISTS event_subscriptions(id TEXT, provider TEXT, event TEXT, enabled INTEGER, PRIMARY KEY(id,event));")
  const handlers = new Map(), sessions = new Map(), operations = new Map()
  function locate(provider, scope, profile = 'default') {
    const spec = providers.find(s => s.provider === provider)
    if (!spec || !safeId(profile) || scope !== currentScope()) rejectIntegration('integration_scope_invalid')
    const id = JSON.stringify([scope, profile, provider])
    const row = db.prepare('SELECT * FROM integrations WHERE id=?').get(id)
    return { id, spec, handler: handlers.get(provider), config: JSON.parse(row?.publicConfig || '{}'),
      refs: JSON.parse(row?.credentialRefs || '{}'), row, enabled: !!row?.enabled }
  }
  const subscribed = (id, event) => !!db.prepare('SELECT 1 FROM event_subscriptions WHERE id=? AND event=? AND enabled=1').get(id, event)
  function stop(id) {
    operations.get(id)?.abort()
    operations.delete(id)
    sessions.get(id)?.controller.abort()
    sessions.delete(id)
  }
  async function credentials(state) {
    const values = {}
    for (const [name, kind] of Object.entries(state.spec.configSchema)) {
      if (kind === 'public') {
        if (!state.config[name]) return null
      } else {
        if (!state.refs[name] || !keychain) return null
        values[name] = await keychain.get(state.refs[name])
        if (!values[name]) return null
      }
    }
    return values
  }
  async function get(provider, scope = currentScope(), profile) {
    const state = locate(provider, scope, profile)
    const { row, handler, enabled, config, spec, id } = state
    let configured = false, lastError = row?.lastError || null
    try { configured = !!await credentials(state) }
    catch { lastError = 'keychain_unavailable' }
    const available = configured && enabled && handler && row?.status === 'available'
    return { ...spec, handlerImplemented: !!handler, publicConfig: config, configured, enabled,
      status: !handler ? 'not_implanted' : available ? 'available' : 'needs_config',
      needsReconnect: !!(handler && enabled && configured && !available),
      pending: db.prepare('SELECT id,event,receivedAt FROM pending_inbound WHERE binding=? ORDER BY rowid DESC LIMIT 50').all(id),
      lastRefreshAt: row?.lastRefreshAt || null, lastError, pairing: !!handler?.pair,
      capabilities: { authorize: !!handler?.pair, refresh: !!handler?.refresh, revoke: !!handler?.revoke },
      subscriptions: spec.events.filter(event => subscribed(id, event)) }
  }
  const listeners = new Set()
  function invalidate(id) {
    stop(id)
    for (const fn of listeners) fn(id)
  }
  const pending = new Set()
  async function change(action, { provider, profileId, config = {}, event, enabled }, scope) {
    const { id, spec, refs, config: pub, handler } = locate(provider, scope, profileId)
    if (pending.has(id)) rejectIntegration('integration_busy', 409)
    pending.add(id)
    try {
      if (action === 'dismiss') {
        db.prepare('DELETE FROM pending_inbound WHERE id=? AND binding=?').run(event,id)
      } else if (action === 'subscribe') {
        if (!spec.events.includes(event) || typeof enabled !== 'boolean') rejectIntegration('event_invalid')
        db.prepare('INSERT OR REPLACE INTO event_subscriptions VALUES (?,?,?,?)').run(id, provider, event, +enabled)
        if (!enabled) invalidate(id)
      } else {
        const status = handler ? 'needs_config' : 'not_implanted'
        db.prepare("INSERT OR IGNORE INTO integrations VALUES(?,?,0,'{}','{}',?,NULL,NULL)").run(id, provider, status)
        invalidate(id)
        if (action === 'delete') {
          db.prepare('UPDATE integrations SET enabled=0 WHERE id=?').run(id)
          db.prepare('DELETE FROM pending_inbound WHERE binding=?').run(id)
          db.prepare('DELETE FROM event_subscriptions WHERE id=?').run(id)
          for (const key of Object.values(refs)) await keychain.delete(key)
          db.prepare('DELETE FROM integrations WHERE id=?').run(id)
        } else if (action === 'config') {
          const changes = Object.entries(config).filter(([name]) => Object.hasOwn(spec.configSchema, name))
          for (const [name, value] of changes) {
            if (typeof value !== 'string' || value.length > 4096 ||
              (spec.configSchema[name] === 'public' && value && !safeId(value))) rejectIntegration('config_invalid')
          }
          db.prepare('UPDATE integrations SET status=?,lastError=NULL WHERE id=?').run(status, id)
          for (const [name, value] of changes) {
            if (spec.configSchema[name] === 'public') pub[name] = value
            else {
              if (!keychain) rejectIntegration('keychain_unavailable', 503)
              if (value) {
                refs[name] ||= 'workspace.integrations.' + provider + '.' + name + '.' + randomUUID()
                await keychain.set(refs[name], value)
              } else if (refs[name]) {
                await keychain.delete(refs[name])
                delete refs[name]
              }
              db.prepare('UPDATE integrations SET credentialRefs=? WHERE id=?').run(JSON.stringify(refs), id)
            }
          }
          db.prepare('UPDATE integrations SET publicConfig=? WHERE id=?').run(JSON.stringify(pub), id)
        } else {
          db.prepare('UPDATE integrations SET enabled=?, status=?, lastError=NULL WHERE id=?').run(+(action === 'enable'), status, id)
        }
      }
      return await get(provider, scope, profileId)
    } finally { pending.delete(id) }
  }
  async function refresh(provider, scope = currentScope(), profileId) {
    const state = locate(provider, scope, profileId)
    const { id, handler, config } = state
    if (state.enabled && !operations.has(id) && !pending.has(id)) {
      const controller = new AbortController()
      operations.set(id, controller)
      let error = 'refresh_not_implemented'
      try {
        if (handler?.refresh) {
          const secrets = await credentials(state)
          error = 'credentials_missing'
          if (secrets && !controller.signal.aborted && currentScope() === scope) {
            const result = await handler.refresh({ scope, profileId, config, secrets, assertOutbound, signal: controller.signal })
            error = result?.ok === true ? null : 'refresh_failed'
          }
        }
      } catch { error = 'refresh_failed' }
      if (!controller.signal.aborted) {
        operations.delete(id)
        db.prepare('UPDATE integrations SET status=?, lastRefreshAt=?, lastError=? WHERE id=?')
          .run(!handler ? 'not_implanted' : error ? 'needs_config' : 'available', new Date().toISOString(), error, id)
      }
    }
    return get(provider, scope, profileId)
  }
  async function pairing({ provider, profileId, action, userId, sessionId }, scope = currentScope()) {
    const { id, handler, enabled, config } = locate(provider, scope, profileId)
    if (!enabled || !handler?.pair || pending.has(id)) rejectIntegration('pairing_unavailable', 409)
    let session = sessions.get(id)
    if (action === 'start') {
      if (!safeId(sessionId)) rejectIntegration('pairing_id_required')
      stop(id)
      session = { sessionId, controller: new AbortController(), state: 'starting' }
      sessions.set(id, session)
    }
    if (!session || sessionId !== session.sessionId) rejectIntegration('pairing_session_changed', 409)
    if (action === 'cancel') {
      stop(id)
      return { state: 'cancelled' }
    }
    if (session.busy || !({ start:['starting'], poll:['waiting'], apply:['ready'],
      approve:['success'], revoke:['success'] })[action]?.includes?.(session.state)) rejectIntegration('pairing_state_invalid')
    if (['approve','revoke'].includes(action) && !session.users.some(u => u.id === userId)) rejectIntegration('pairing_user_invalid')
    session.busy = true
    try {
      const result = await handler.pair({ action, scope, profileId, sessionId, userId, config, assertOutbound, signal: session.controller.signal })
      if (sessions.get(id) !== session || scope !== currentScope()) return { state: 'cancelled' }
      const states = ['start','poll'].includes(action) ? ['waiting','ready','expired','error'] : ['success','expired','error']
      if (!states.includes(result.state) || result.state === 'error') rejectIntegration('pairing_failed')
      const users = (result.users || []).map(u => {
        if (!safeId(u.id)) rejectIntegration('pairing_user_invalid')
        return { id: u.id, approved: u.approved === true }
      })
      session.state = result.state
      session.users = users
      return { state: session.state, users, qr: session.state === 'waiting' ? String(result.qr || '').slice(0,2048) : '' }
    } finally { session.busy = false }
  }
  return {
    currentScope, get, refresh, pairing,
    list: (scope, profile) => Promise.all(providers.map(p => get(p.provider, scope, profile))),
    registerHandler(provider, handler) {
      locate(provider, currentScope())
      if (!handler?.refresh && !handler?.pair) rejectIntegration('handler_invalid')
      handlers.set(provider, handler)
    },
    onInvalidate(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    binding(provider, event, scope, profileId) {
      const state = locate(provider, scope, profileId)
      if (!state.spec.events.includes(event)) rejectIntegration('event_invalid')
      return state.id
    },
    async active(provider, event, scope, profileId) {
      const { id } = locate(provider, scope, profileId)
      const item = await get(provider, scope, profileId)
      return !pending.has(id) && subscribed(id, event) && item.status === 'available' &&
        locate(provider,scope,profileId).row?.status === 'available'
    },
    async inbound(provider, event, profileId) {
      const scope = currentScope()
      if (!await this.active(provider, event, scope, profileId)) rejectIntegration('subscription_disabled')
      const binding = this.binding(provider,event,scope,profileId), id = randomUUID()
      db.prepare('INSERT INTO pending_inbound VALUES(?,?,?,?)').run(id,binding,event,new Date().toISOString())
      return { id, provider, event, state: 'pending', requiresUserAction: true }
    },
    change: (action, input, scope = currentScope()) => change(action, input, scope),
    close() {
      for (const id of [...operations.keys(), ...sessions.keys()]) stop(id)
      db.close()
    },
  }
}

export function mountIntegrationsRoutes(ctx, { service, authorize }) {
  const writes = {}
  for (const action of ['config','enable','disable','subscribe','delete','dismiss'])
    writes[action] = (input, scope) => service.change(action, input, scope)
  mountRegistry(ctx, 'integrations', authorize, {
    list: (q,s) => service.list(s,q.profileId), get: (q,s) => service.get(q.provider,s,q.profileId),
  }, {
    ...writes, pairing: service.pairing,
    async refresh(q,s) {
      if (q.provider) return service.refresh(q.provider,s,q.profileId)
      return Promise.all((await service.list(s,q.profileId)).map(p => service.refresh(p.provider,s,q.profileId)))
    },
  })
}
