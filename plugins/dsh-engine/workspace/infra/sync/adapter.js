/** Bidirectional workspace sync adapter and shared JSON route helper for sync/transfers. */
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { WORKSPACE_PREFIX } from '../../lib/shared.js'
import { guardedFetch } from '../../web-network.mjs'

const requireSync = createRequire(import.meta.url)
const GLOBAL_ROOT_LOCKS = new Map()

export function loadWorkspaceSyncModules() {
  return {
    SyncStore: requireSync('../../upstream/workspace-sync/syncstore.js').SyncStore,
    WorkspaceSync: requireSync('../../upstream/workspace-sync/sync.js').WorkspaceSync,
    wsfetch: requireSync('../../upstream/workspace-sync/wsfetch.js'),
  }
}

export function mountJsonRoutes(ctx, baseSuffix, fallbackCode, defs, mapErrorStatus = null) {
  for (const [suffix, methods, handler] of defs) {
    const fullSuffix = baseSuffix ? `${baseSuffix}/${suffix}` : suffix
    const path = `${WORKSPACE_PREFIX}${fullSuffix.startsWith('/') ? fullSuffix : '/' + fullSuffix}`
    ctx.effect(() => ctx.connection.fetch.register({
      path, methods, requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = request.method === 'POST' ? (await request.json().catch(() => ({}))) : {}
          const result = await handler(body, request)
          return Response.json(result?.ok === undefined ? { ok: true, ...result } : result, {
            status: result?.ok === false ? (result.status || 400) : 200,
          })
        } catch (error) {
          const status = mapErrorStatus ? mapErrorStatus(error) : (Number(error?.status) || 400)
          return Response.json(
            { ok: false, code: error?.code || fallbackCode, error: error instanceof Error ? error.message : String(error) },
            { status },
          )
        }
      },
    }), `juscite-workspace: ${fullSuffix}`)
  }
}

const normRoot = root => {
  const abs = resolve(String(root || ''))
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

const safeHostname = raw => { try { return new URL(String(raw)).hostname } catch { return '' } }

function createAdapterTransport(checkOutbound, fetchImpl, wsfetch) {
  return {
    async fetch(url, init = {}) {
      const host = safeHostname(url)
      if (!await checkOutbound(url, { remoteHost: host, url })) {
        throw Object.assign(new Error(`出站未授权: ${host || url}`), { code: 'OUTBOUND_DENIED', status: 403 })
      }
      const fn = typeof fetchImpl === 'function' ? fetchImpl : guardedFetch
      return fn(url, { ...init, redirect: 'error' })
    },
    async put(url, abs, size, contentType, onProgress, signal, opts = {}) {
      return wsfetch.putFile(url, abs, size, contentType, onProgress, signal, {
        ...opts,
        authorize: async (hostname) => {
          if (!await checkOutbound(hostname, { remoteHost: hostname, url })) {
            throw Object.assign(new Error(`出站未授权: ${hostname}`), { code: 'OUTBOUND_DENIED', status: 403 })
          }
          return true
        },
      })
    },
  }
}

function configureAdapterProfile(st, profile) {
  if (!profile || !profile.origin) {
    throw Object.assign(new Error('远端 profile 缺少 origin'), { code: 'sync_profile_invalid', status: 400 })
  }
  st.activeProfile = {
    id: profile.id || 'default',
    origin: String(profile.origin).replace(/\/+$/, ''),
    token: profile.token || '',
    workspaceId: profile.workspaceId || 'default',
    version: profile.version || 'compatible-workspace-v1',
    headers: profile.headers || {},
  }
  return {
    ok: true,
    profile: {
      id: st.activeProfile.id,
      origin: st.activeProfile.origin,
      version: st.activeProfile.version,
      outboundHost: safeHostname(st.activeProfile.origin),
    },
  }
}

function ensureAdapterEngine(st) {
  if (!st.engine) {
    st.engine = new st.WorkspaceSync({
      store: st.store,
      getScope: () => st.currentScope,
      transport: st.transport,
      fsp: st.fsp || undefined,
      now: st.now || undefined,
      authorize: async (relPath, ctx) => st.checkOutbound(relPath, {
        ...ctx,
        remoteHost: ctx?.remoteHost || (st.currentScope?.origin ? safeHostname(st.currentScope.origin) : ''),
      }),
      onNotify: payload => st.pushNotice(payload),
      onConflict: payload => st.pushNotice({ event: 'conflict', ...payload }),
      onStatus: s => { try { st.notify?.({ event: 'status', state: s.state, stage: s.stage, scopeKey: s.scopeKey }) } catch {} },
    })
  }
  return st.engine
}

function getAdapterStatus(st) {
  if (!st.currentScope) {
    return {
      ok: true, configured: false, available: Boolean(st.activeProfile),
      state: 'unavailable', stage: 'unavailable', code: st.activeProfile ? null : 'sync_unavailable',
      pending: [], pendingCount: 0, conflicts: [], notifications: st.notifications.slice(0, 20),
      offlineNotice: '未配置云端同步；本地文件导入与整理不受影响',
    }
  }
  const engStatus = st.engine ? st.engine.status() : { state: 'idle', stage: 'idle', pending: [], pendingCount: 0, conflicts: [], unresolvedConflicts: [] }
  return {
    ok: true, configured: true, available: true,
    profile: {
      id: st.currentScope.profileId,
      origin: st.currentScope.origin,
      version: st.activeProfile?.version || 'compatible-workspace-v1',
      outboundHost: st.currentScope.remoteHost,
    },
    root: st.currentScope.root,
    workspaceId: st.currentScope.workspaceId,
    allowedPaths: st.currentScope.allowedPaths,
    ...engStatus,
    notifications: st.notifications.slice(0, 20),
    offlineNotice: engStatus.pendingCount > 0 ? '待同步项已保留、未外发' : null,
  }
}

async function resolveProfileAndRoot(st, body) {
  let profile = null
  if (body.remoteProfile?.origin) {
    configureAdapterProfile(st, body.remoteProfile)
    profile = st.activeProfile
  } else if (typeof st.getRemoteProfile === 'function') {
    profile = (await st.getRemoteProfile(body.remoteProfileId)) || null
  }
  if (!profile && st.activeProfile && (!body.remoteProfileId || st.activeProfile.id === body.remoteProfileId)) {
    profile = st.activeProfile
  }
  if (!profile?.origin) {
    return { error: { ok: false, code: 'sync_unavailable', status: 503, error: '未配置云端工作空间 profile，同步不可用（本地导入与整理照常）' } }
  }
  const activeRoot = (typeof st.getActiveRoot === 'function' ? await st.getActiveRoot(body.rootId) : null)
    || (body.root ? { workspaceId: body.rootId || 'explicit', root: body.root } : null)
  if (!activeRoot?.root) {
    return { error: { ok: false, code: 'sync_unavailable', status: 503, error: '未选择活动工作区根，同步不可用（本地导入与整理照常）' } }
  }
  return { profile, activeRoot }
}

async function startSyncAdapter(st, body = {}) {
  const resolved = await resolveProfileAndRoot(st, body)
  if (resolved.error) return resolved.error
  const { profile, activeRoot } = resolved
  const rk = normRoot(activeRoot.root)
  const holder = GLOBAL_ROOT_LOCKS.get(rk)
  if (holder && holder !== st.adapterId) {
    return { ok: false, code: 'sync_executor_busy', status: 409, error: '同一工作区根已有同步执行器运行中（单执行器互斥）' }
  }
  const token = profile.token || (typeof st.keychain?.get === 'function' ? await st.keychain.get(`workspace.sync.token.${profile.id}`).catch(() => '') : '') || ''
  const workspaceId = activeRoot.workspaceId || profile.workspaceId || 'root'
  const scopeKey = `${profile.id}/${workspaceId}`
  if (st.currentScope && st.currentScope.scopeKey !== scopeKey && st.engine) {
    st.engine.stop()
    st.releaseLock()
  }
  GLOBAL_ROOT_LOCKS.set(rk, st.adapterId)
  st.lockRootKey = rk
  st.currentScope = {
    enabled: true, root: activeRoot.root, origin: profile.origin, token, profileId: profile.id,
    workspaceId, remoteHost: safeHostname(profile.origin),
    headers: { ...(profile.headers || {}), ...(token ? { 'X-WorkspaceSync-Token': token } : {}) },
    scopeKey, allowedPaths: Array.isArray(body.paths) ? body.paths.map(String).filter(Boolean) : [], watch: Boolean(body.watch),
  }
  const eng = ensureAdapterEngine(st)
  const mode = body.mode || 'full'
  if (body.wait !== false) await eng.trigger(mode)
  else void eng.start()
  return { ok: true, started: true, mode, status: getAdapterStatus(st) }
}

export function createSyncAdapter({
  dataDir, keychain = null, getActiveRoot = null, getRemoteProfile = null,
  authorize = null, notify = null, fetchImpl = null, fsp = null, now = null,
} = {}) {
  const { SyncStore, WorkspaceSync, wsfetch } = loadWorkspaceSyncModules()
  const store = new SyncStore(join(dataDir, 'workspace-sync-store'))
  const notifications = []
  const pushNotice = payload => {
    const item = { at: new Date().toISOString(), ...payload }
    notifications.unshift(item)
    if (notifications.length > 50) notifications.length = 50
    try { notify?.(item) } catch {}
  }
  const checkOutbound = async (target, ctx) => {
    if (typeof authorize !== 'function') return true
    const host = ctx?.remoteHost || safeHostname(target) || String(target || '')
    return (await authorize(host, target, ctx)) !== false
  }
  const st = {
    store, WorkspaceSync, keychain, getActiveRoot, getRemoteProfile, notify, fsp, now,
    adapterId: `sync-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
    notifications, activeProfile: null, currentScope: null, engine: null, lockRootKey: '',
    pushNotice, checkOutbound, transport: createAdapterTransport(checkOutbound, fetchImpl, wsfetch),
    releaseLock() {
      if (st.lockRootKey && GLOBAL_ROOT_LOCKS.get(st.lockRootKey) === st.adapterId) GLOBAL_ROOT_LOCKS.delete(st.lockRootKey)
      st.lockRootKey = ''
    },
  }
  return {
    store,
    getEngine: () => st.engine,
    configureProfile: profile => configureAdapterProfile(st, profile),
    start: body => startSyncAdapter(st, body),
    async stop() { if (st.engine) st.engine.stop(); st.releaseLock(); return { ok: true, stopped: true, status: getAdapterStatus(st) } },
    status: () => getAdapterStatus(st),
    async resolveConflict(body = {}) {
      if (!st.engine) return { ok: false, code: 'sync_unavailable', status: 503, error: '同步未启动，无待裁决冲突' }
      const res = await st.engine.resolveConflict(body.relPath || body.path, body.choice)
      pushNotice({ event: 'conflict_resolved', ...res })
      return { ...res, status: getAdapterStatus(st) }
    },
    getNotifications: () => notifications.slice(0, 50),
  }
}
