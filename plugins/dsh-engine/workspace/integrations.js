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

// ── P11-W55（A0410）：外部账号凭证引用分组 + 成功统计 + 批量登录（最多 5 账号）──
// 语义来源：element-templatesHybridSystem backend/apps/organization/models/credential.py 与 manual_captcha_service.py
// 许可：MIT + 附加限制条款 · ADDITIONAL RESTRICTIONS（2026-11-29 起适用）；原密文 DB 与 private token 历史不迁。
import { existsSync as p11Exists, readFileSync as p11Read, renameSync as p11Rename, writeFileSync as p11Write } from 'node:fs'
import { createHash as p11Hash } from 'node:crypto'

const COURT_ZXFW_LOGIN_URL = 'https://zxfw.court.gov.cn/zxfw/'
const MAX_BATCH_ACCOUNTS = 5

function redactSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) {
      out = out.split(s).join('[REDACTED]')
      if (s.length >= 6) out = out.split(s.slice(0, 6)).join('[REDACTED_PREFIX]')
    }
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(password|passwd|pwd|token|secret)\s*[:=]\s*["']?[^\s"',;}]+/gi, '$1=[REDACTED]')
}

function accountIdOf(owner, provider, account) {
  return 'acct_' + p11Hash('sha256').update(`${owner}\0${provider}\0${account}`).digest('hex').slice(0, 16)
}

function sanitizeAccountPublic(row, actorId) {
  const isOwner = row.owner === actorId
  return {
    id: row.id,
    owner: row.owner,
    provider: row.provider,
    account: row.account,
    scope: row.scope,
    hasSecret: Boolean(row.secretRef),
    lastAttemptAt: row.lastAttemptAt || null,
    lastResult: row.lastResult || null,
    successCount: Number(row.successCount || 0),
    attemptCount: Number(row.attemptCount || 0),
    successRate: row.attemptCount > 0 ? Number((row.successCount / row.attemptCount).toFixed(4)) : 0,
    canEdit: isOwner,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    manualLoginUrl: row.provider === 'court_zxfw' ? COURT_ZXFW_LOGIN_URL : '',
  }
}

export function createCourtAccountsService({ dataDir, keychain, loginPlugin = null, openLoginPage = null } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) rejectIntegration('integrations_data_dir_required', 503)
  const storePath = join(resolve(dataDir), 'integrations.json')
  const batches = new Map()
  const logs = []

  function loadStore() {
    if (!p11Exists(storePath)) return { version: 1, accounts: [] }
    try {
      const parsed = JSON.parse(p11Read(storePath, 'utf8'))
      return { version: 1, accounts: Array.isArray(parsed?.accounts) ? parsed.accounts : [] }
    } catch {
      rejectIntegration('integrations_store_corrupt', 500)
    }
  }

  function saveStore(state) {
    mkdirSync(resolve(dataDir), { recursive: true })
    const tmp = storePath + '.tmp'
    p11Write(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
    p11Rename(tmp, storePath)
  }

  function appendLog(entry, secrets = []) {
    logs.push({
      at: new Date().toISOString(),
      ...entry,
      message: redactSecrets(entry.message || '', secrets),
    })
    if (logs.length > 500) logs.splice(0, logs.length - 500)
  }

  function listAccounts({ actorId = 'local-owner' } = {}) {
    const state = loadStore()
    return state.accounts
      .filter((row) => row.owner === actorId || row.scope === 'team-visible')
      .map((row) => sanitizeAccountPublic(row, actorId))
  }

  async function upsertAccount({ actorId = 'local-owner', provider = 'court_zxfw', account, secret, scope = 'private' } = {}) {
    const acc = String(account ?? '').trim()
    const prov = String(provider ?? 'court_zxfw').trim()
    const vis = scope === 'team-visible' ? 'team-visible' : 'private'
    if (!acc) rejectIntegration('account_required', 400)
    if (!safeId(prov)) rejectIntegration('provider_invalid', 400)

    const state = loadStore()
    const id = accountIdOf(actorId, prov, acc)
    const existingByAcc = state.accounts.find((r) => r.provider === prov && r.account === acc && r.owner !== actorId && r.scope === 'team-visible')
    if (existingByAcc && !state.accounts.some((r) => r.id === id)) {
      rejectIntegration('credential_owner_only', 403)
    }
    const existing = state.accounts.find((r) => r.id === id)
    if (existing && existing.owner !== actorId) {
      rejectIntegration('credential_owner_only', 403)
    }

    const secretStr = secret === undefined || secret === null ? '' : String(secret)
    let secretRef = existing?.secretRef || ''
    if (secretStr) {
      if (!keychain || typeof keychain.set !== 'function') rejectIntegration('keychain_unavailable', 503)
      secretRef = `workspace.integrations.${prov}.${id}`
      await keychain.set(secretRef, secretStr)
    }

    const now = new Date().toISOString()
    const row = existing || {
      id,
      owner: actorId,
      provider: prov,
      account: acc,
      secretRef: '',
      scope: vis,
      lastAttemptAt: null,
      lastResult: null,
      successCount: 0,
      attemptCount: 0,
      createdAt: now,
      updatedAt: now,
    }
    row.secretRef = secretRef
    row.scope = vis
    row.updatedAt = now
    if (!existing) state.accounts.push(row)
    saveStore(state)
    appendLog({ level: 'info', action: 'account_saved', accountId: id, provider: prov, message: `账号已保存（凭据仅存 keychain 引用）` }, secretStr ? [secretStr] : [])
    return sanitizeAccountPublic(row, actorId)
  }

  async function updateAccount({ id, actorId = 'local-owner', secret, scope } = {}) {
    const state = loadStore()
    const row = state.accounts.find((r) => r.id === String(id ?? ''))
    if (!row) rejectIntegration('account_not_found', 404)
    if (row.owner !== actorId) rejectIntegration('credential_owner_only', 403)
    if (scope !== undefined) row.scope = scope === 'team-visible' ? 'team-visible' : 'private'
    const secretStr = secret === undefined || secret === null ? '' : String(secret)
    if (secretStr) {
      if (!keychain || typeof keychain.set !== 'function') rejectIntegration('keychain_unavailable', 503)
      row.secretRef ||= `workspace.integrations.${row.provider}.${row.id}`
      await keychain.set(row.secretRef, secretStr)
    }
    row.updatedAt = new Date().toISOString()
    saveStore(state)
    appendLog({ level: 'info', action: 'account_updated', accountId: row.id, message: `账号已更新` }, secretStr ? [secretStr] : [])
    return sanitizeAccountPublic(row, actorId)
  }

  async function deleteAccount({ id, actorId = 'local-owner' } = {}) {
    const state = loadStore()
    const idx = state.accounts.findIndex((r) => r.id === String(id ?? ''))
    if (idx < 0) rejectIntegration('account_not_found', 404)
    const row = state.accounts[idx]
    if (row.owner !== actorId) rejectIntegration('credential_owner_only', 403)
    const ref = row.secretRef
    if (ref && keychain && typeof keychain.delete === 'function') {
      await keychain.delete(ref)
    }
    state.accounts.splice(idx, 1)
    saveStore(state)
    appendLog({ level: 'info', action: 'account_deleted', accountId: row.id, message: `账号已删除并清理 keychain 引用` })
    return { deleted: true, id: row.id, keychainCleared: Boolean(ref) }
  }

  async function startBatchLogin(accountIds, { actorId = 'local-owner', plugin = loginPlugin } = {}) {
    const ids = Array.isArray(accountIds) ? [...new Set(accountIds.map(String).filter(Boolean))] : []
    if (!ids.length) rejectIntegration('batch_accounts_required', 400)
    if (ids.length > MAX_BATCH_ACCOUNTS) rejectIntegration('batch_limit_exceeded', 400)

    const batchId = 'bl_' + randomUUID().slice(0, 12)
    const controller = new AbortController()
    const batch = {
      id: batchId,
      owner: actorId,
      status: 'running',
      cancelled: false,
      createdAt: new Date().toISOString(),
      finishedAt: null,
      items: ids.map((id) => ({
        accountId: id,
        status: 'pending',
        verified: false,
        manualLoginUrl: COURT_ZXFW_LOGIN_URL,
        error: null,
      })),
      controller,
    }
    batches.set(batchId, batch)

    const state = loadStore()
    for (const item of batch.items) {
      if (controller.signal.aborted || batch.cancelled) {
        item.status = 'cancelled'
        item.error = 'batch_cancelled'
        continue
      }
      const row = state.accounts.find((r) => r.id === item.accountId)
      if (!row) {
        item.status = 'failed'
        item.error = 'account_not_found'
        continue
      }
      if (row.owner !== actorId) {
        item.status = 'failed'
        item.error = 'credential_owner_only'
        continue
      }
      item.status = 'running'
      item.account = row.account
      item.provider = row.provider

      if (typeof plugin !== 'function') {
        item.status = 'pending_integration'
        item.verified = false
        item.error = '无自动化登录插件，待接入；请在真实登录页完成人工登录'
        row.lastAttemptAt = new Date().toISOString()
        row.lastResult = 'pending_integration'
        row.attemptCount = Number(row.attemptCount || 0) + 1
        appendLog({ level: 'info', batchId, accountId: row.id, message: `待接入：保持人工登录会话 ${COURT_ZXFW_LOGIN_URL}` })
        if (typeof openLoginPage === 'function') {
          try { await openLoginPage(COURT_ZXFW_LOGIN_URL) } catch { /* ignore */ }
        }
        continue
      }

      let secret = ''
      try {
        if (row.secretRef && keychain && typeof keychain.get === 'function') {
          secret = String((await keychain.get(row.secretRef)) ?? '')
        }
      } catch {
        item.status = 'failed'
        item.error = 'keychain_unavailable'
        continue
      }

      row.attemptCount = Number(row.attemptCount || 0) + 1
      row.lastAttemptAt = new Date().toISOString()
      try {
        const res = await plugin({
          batchId,
          accountId: row.id,
          provider: row.provider,
          account: row.account,
          secret,
          signal: controller.signal,
        })
        if (controller.signal.aborted || batch.cancelled) {
          item.status = 'cancelled'
          item.error = 'batch_cancelled'
          row.lastResult = 'cancelled'
        } else if (res && res.ok === true && res.verified === true) {
          item.status = 'success'
          item.verified = true
          row.successCount = Number(row.successCount || 0) + 1
          row.lastResult = 'success'
        } else if (res && res.status === 'captcha_required') {
          item.status = 'captcha_required'
          item.verified = false
          item.error = res.message || '等待人工输入验证码'
          row.lastResult = 'captcha_required'
        } else {
          item.status = 'failed'
          item.verified = false
          item.error = redactSecrets(res?.error || res?.message || 'login_unverified', [secret, res?.token])
          row.lastResult = 'failed'
        }
        appendLog({ level: item.status === 'success' ? 'info' : 'warning', batchId, accountId: row.id, message: `登录结果=${item.status} ${item.error || ''}` }, [secret, res?.token])
      } catch (err) {
        if (controller.signal.aborted || batch.cancelled) {
          item.status = 'cancelled'
          item.error = 'batch_cancelled'
          row.lastResult = 'cancelled'
        } else {
          item.status = 'failed'
          item.error = redactSecrets(err?.message || 'login_error', [secret])
          row.lastResult = 'failed'
        }
        appendLog({ level: 'error', batchId, accountId: row.id, message: `登录异常=${item.error}` }, [secret])
      }
    }

    saveStore(state)
    batch.status = batch.cancelled ? 'cancelled' : 'completed'
    batch.finishedAt = new Date().toISOString()
    return getBatchStatus(batchId)
  }

  function getBatchStatus(batchId) {
    const batch = batches.get(String(batchId ?? ''))
    if (!batch) return null
    return {
      id: batch.id,
      status: batch.status,
      cancelled: batch.cancelled,
      createdAt: batch.createdAt,
      finishedAt: batch.finishedAt,
      items: batch.items.map((it) => ({ ...it })),
    }
  }

  function cancelBatchLogin(batchId) {
    const batch = batches.get(String(batchId ?? ''))
    if (!batch) rejectIntegration('batch_not_found', 404)
    batch.cancelled = true
    batch.controller.abort()
    for (const item of batch.items) {
      if (item.status === 'pending' || item.status === 'running') {
        item.status = 'cancelled'
        item.error = 'batch_cancelled'
      }
    }
    batch.status = 'cancelled'
    batch.finishedAt = new Date().toISOString()
    appendLog({ level: 'info', batchId: batch.id, message: '批次登录已取消' })
    return getBatchStatus(batch.id)
  }

  function getLogs() {
    return logs.map((l) => ({ ...l }))
  }

  return {
    listAccounts,
    upsertAccount,
    updateAccount,
    deleteAccount,
    startBatchLogin,
    getBatchStatus,
    cancelBatchLogin,
    getLogs,
    storePath,
  }
}

export function mountIntegrations(ctx, { dataDir, keychain, loginPlugin, openLoginPage, authorize } = {}) {
  const accounts = createCourtAccountsService({ dataDir, keychain, loginPlugin, openLoginPage })
  const resolveActor = async (req, write = false) => {
    const headerActor = req.headers.get('x-juscite-actor')
    if (headerActor && safeId(headerActor)) return headerActor
    if (typeof authorize === 'function') {
      try { return String((await authorize(req, write)) || 'local-owner') } catch (e) { throw e }
    }
    return 'local-owner'
  }
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace' + path,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      const reply = (val, status = 200) => request.method === 'HEAD'
        ? new Response(null, { status, headers })
        : Response.json(val, { status, headers })
      try {
        const write = request.method === 'POST'
        const actorId = await resolveActor(request, write)
        const url = new URL(request.url)
        const input = write ? await request.json() : Object.fromEntries(url.searchParams)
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
    return {
      accounts: accounts.listAccounts({ actorId }),
      logs: accounts.getLogs().slice(-50),
    }
  })
  route('/integrations/accounts/delete', ['POST'], async (input, actorId) => await accounts.deleteAccount({ id: input?.id, actorId }))
  route('/integrations/login/batch', ['GET', 'HEAD', 'POST'], async (input, actorId, request) => {
    if (request.method === 'POST') {
      return { batch: await accounts.startBatchLogin(input?.accountIds, { actorId }) }
    }
    const batch = accounts.getBatchStatus(input?.id)
    if (!batch) rejectIntegration('batch_not_found', 404)
    return { batch }
  })
  route('/integrations/login/cancel', ['POST'], async (input) => ({
    batch: accounts.cancelBatchLogin(input?.id ?? input?.batchId),
  }))
  return accounts
}
