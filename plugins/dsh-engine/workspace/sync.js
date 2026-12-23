/**
 * P13-W11 案卷文件四态清单与 AI 取件适配（K0005）。
 *
 * 复用 upstream/workspace-sync/sync.js 的 WorkspaceSync 执行器与 held 语义；本模块补
 * 纯函数四态判定（local-only / cloud-only / both / conflict）与 fetchFiles(root, options)。
 * 远端端点仅在 options.endpoint 显式配置时才发请求（经 guardedFetch，redirect:'error'），
 * 未配置时远端恒为 null，全部条目按 local-only 单态返回，不阻本机功能。
 *
 * 来源：juscite-workspace-syncAI-261206-v1.2.3（UNLICENSED，不得标为 MIT）。
 */
import { lstat, readdir } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { guardedFetch } from './web-network.mjs'
import { resolveInRoot, realpathGuard } from './files.js'

const DEFAULT_SKIP = new Set(['.git', 'node_modules', '.svn', '__pycache__', '.idea', '.vscode', '.DS_Store'])
const DEFAULT_LIMIT = 500
const DEFAULT_DEPTH = 5

/**
 * 判定单个文件在本地与远端间的四态：
 * - local-only: 仅本地存在
 * - cloud-only: 仅远端存在
 * - both: 两端均存在且一致（mtime/size/etag/sha256 未冲突）
 * - conflict: 两端均存在但版本/大小/指纹不一致（不自动覆盖；held 时保留本地暂存）
 */
export function judgeFileState(local, remote) {
  const hasLocal = Boolean(local && typeof local === 'object')
  const hasRemote = Boolean(remote && typeof remote === 'object')
  if (hasLocal && !hasRemote) {
    return {
      state: 'local-only',
      path: local.path,
      local,
      remote: null,
      held: Boolean(local.held),
      conflict: false,
      conflictReason: null,
      overwriteAllowed: false,
    }
  }
  if (!hasLocal && hasRemote) {
    return {
      state: 'cloud-only',
      path: remote.path,
      local: null,
      remote,
      held: Boolean(remote.held),
      conflict: false,
      conflictReason: null,
      overwriteAllowed: false,
    }
  }
  if (!hasLocal && !hasRemote) {
    return {
      state: 'local-only',
      path: null,
      local: null,
      remote: null,
      held: false,
      conflict: false,
      conflictReason: null,
      overwriteAllowed: false,
    }
  }

  const held = Boolean(local.held || remote.held)
  const localHash = local.sha256 || local.etag || null
  const remoteHash = remote.sha256 || remote.etag || null
  let conflictReason = null

  if (localHash && remoteHash) {
    if (localHash !== remoteHash) conflictReason = 'digest_mismatch'
  } else if (
    local.size !== undefined &&
    remote.size !== undefined &&
    Number(local.size) !== Number(remote.size)
  ) {
    conflictReason = 'size_mismatch'
  } else if (
    local.mtimeMs !== undefined &&
    remote.mtimeMs !== undefined &&
    Math.abs(Number(local.mtimeMs) - Number(remote.mtimeMs)) > 1000
  ) {
    conflictReason = 'mtime_diverged'
  }

  if (conflictReason) {
    return {
      state: 'conflict',
      path: local.path || remote.path,
      local,
      remote,
      held,
      conflict: true,
      conflictReason,
      overwriteAllowed: false,
      action: held ? 'hold_local_pending' : 'manual_choose_version',
    }
  }

  return {
    state: 'both',
    path: local.path || remote.path,
    local,
    remote,
    held,
    conflict: false,
    conflictReason: null,
    overwriteAllowed: false,
  }
}

async function scanLocalEntries(root, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || DEFAULT_LIMIT, 1), 5000)
  const maxDepth = Math.min(Math.max(Number(options.depth) || DEFAULT_DEPTH, 1), 20)
  const collected = []
  const queue = [{ dir: root, depth: 0 }]
  let truncated = false

  while (queue.length > 0) {
    if (collected.length >= limit) {
      truncated = true
      break
    }
    const { dir, depth } = queue.shift()
    const safeDir = resolveInRoot(root, relative(root, dir))
    if (!safeDir || !realpathGuard(root, safeDir)) continue
    let children
    try {
      children = await readdir(safeDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      if (child.name.startsWith('.') || DEFAULT_SKIP.has(child.name)) continue
      const full = join(safeDir, child.name)
      let info
      try {
        info = await lstat(full)
      } catch {
        continue
      }
      if (info.isSymbolicLink()) continue
      const rel = relative(root, full).split(sep).join('/')
      if (info.isDirectory()) {
        if (depth + 1 < maxDepth) queue.push({ dir: full, depth: depth + 1 })
        continue
      }
      if (!info.isFile()) continue
      if (collected.length >= limit) {
        truncated = true
        break
      }
      collected.push({
        path: rel,
        name: child.name,
        size: info.size,
        mtimeMs: info.mtimeMs,
        modified_at: info.mtime.toISOString(),
        held: options.heldPaths ? Boolean(options.heldPaths[rel]) : false,
      })
    }
  }
  collected.sort((a, b) => a.path.localeCompare(b.path))
  return { entries: collected, truncated }
}

/**
 * 汇总本地与可选远端文件清单（四态 + cursor/next_cursor/held/truncated）。
 * 未显式配置 options.endpoint 时，remote 恒为 null，全部本地文件返回 local-only。
 */
export async function fetchFiles(root, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit) || DEFAULT_LIMIT, 1), 5000)
  const cursorOffset = Number.isFinite(Number(options.cursor)) && Number(options.cursor) >= 0
    ? Math.floor(Number(options.cursor))
    : 0
  const heldPaths = options.held && typeof options.held === 'object' ? options.held : null
  const localScan = await scanLocalEntries(root, {
    limit: options.endpoint ? 5000 : Math.max(limit + cursorOffset + 1, DEFAULT_LIMIT),
    depth: options.depth,
    heldPaths,
  })

  let remoteList = null
  let remoteCursor = null
  if (typeof options.endpoint === 'string' && options.endpoint.trim()) {
    const fetchFn = typeof options.fetchImpl === 'function' ? options.fetchImpl : guardedFetch
    const url = new URL(options.endpoint)
    if (options.cursor !== undefined && options.cursor !== null && options.cursor !== '') {
      url.searchParams.set('cursor', String(options.cursor))
    }
    const resp = await fetchFn(url.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: options.signal,
      headers: options.headers || undefined,
    })
    if (!resp || !resp.ok) {
      const status = resp ? resp.status : 0
      throw Object.assign(new Error(`远端文件清单拉取失败（HTTP ${status}）`), {
        code: 'remote_list_failed',
        workspaceStatus: status || 502,
      })
    }
    const payload = await resp.json()
    remoteList = Array.isArray(payload?.files) ? payload.files : []
    remoteCursor = payload?.cursor ?? payload?.next_cursor ?? null
  }

  const localMap = new Map(localScan.entries.map((entry) => [entry.path, entry]))
  const remoteMap = new Map()
  if (Array.isArray(remoteList)) {
    for (const row of remoteList) {
      if (!row || typeof row.path !== 'string' || !row.path.trim()) continue
      const normPath = row.path.replace(/\\/g, '/').replace(/^\.\//, '')
      remoteMap.set(normPath, {
        ...row,
        path: normPath,
        held: Boolean(row.held || (heldPaths && heldPaths[normPath])),
      })
    }
  }

  const allPaths = [...new Set([...localMap.keys(), ...remoteMap.keys()])].sort((a, b) => a.localeCompare(b))
  const judged = allPaths.map((p) => judgeFileState(localMap.get(p) ?? null, remoteMap.get(p) ?? null))

  const paged = options.endpoint
    ? judged.slice(0, limit)
    : judged.slice(cursorOffset, cursorOffset + limit)
  const hasMore = options.endpoint
    ? Boolean(remoteCursor) || judged.length > limit
    : cursorOffset + limit < judged.length
  const nextCursor = hasMore
    ? (options.endpoint ? (remoteCursor ?? String(limit)) : String(cursorOffset + limit))
    : null

  const summary = {
    total: judged.length,
    returned: paged.length,
    'local-only': 0,
    'cloud-only': 0,
    both: 0,
    conflict: 0,
    held: 0,
  }
  for (const row of judged) {
    summary[row.state] = (summary[row.state] || 0) + 1
    if (row.held) summary.held += 1
  }

  return {
    ok: true,
    mode: remoteList === null ? 'local-only' : 'synced',
    cursor: options.cursor ?? null,
    next_cursor: nextCursor,
    truncated: Boolean(localScan.truncated || hasMore),
    held: paged.filter((row) => row.held).map((row) => row.path),
    entries: paged,
    summary,
  }
}

/* ── P13-W05 (A0927/A0577): WorkspaceSync 薄适配器与 /workspace-sync/* 路由 ── */
import { createRequire as _createRequireSync } from 'node:module'
import { join as _joinSync, resolve as _resolveSync } from 'node:path'

const _requireSync = _createRequireSync(import.meta.url)

export function registerWorkspaceSync(ctx, { dataDir, keychain = null, authorize = null, fetchImpl = null } = {}) {
  const { SyncStore } = _requireSync('./upstream/workspace-sync/syncstore.js')
  const { WorkspaceSync } = _requireSync('./upstream/workspace-sync/sync.js')
  const storeDir = _joinSync(dataDir, 'workspace-sync-store')
  const store = new SyncStore(storeDir)
  let currentScope = null
  let engine = null
  const guardedTransport = {
    async request(url, init = {}) {
      if (typeof authorize === 'function') {
        const ok = await authorize(url)
        if (ok === false) {
          throw Object.assign(new Error(`同步目标域未授权: ${url}`), { code: 'OUTBOUND_DENIED', status: 403 })
        }
      }
      const fn = typeof fetchImpl === 'function' ? fetchImpl : guardedFetch
      return fn(url, { ...init, redirect: 'error' })
    },
  }
  const getScope = () => currentScope
  const configure = (scope) => {
    if (!scope || !scope.accountId || !scope.root) {
      throw Object.assign(new Error('同步需要明确指定账号与本机根目录（拒绝复用上一记录）'), { code: 'sync_scope_invalid', status: 400 })
    }
    store.flush()
    const scopeKey = `${String(scope.accountId).replace(/[^a-zA-Z0-9_-]/g, '_')}/${String(scope.folderKey || 'root').replace(/[^a-zA-Z0-9_-]/g, '_')}`
    currentScope = { ...scope, enabled: scope.enabled !== false, scopeKey }
    if (!engine) {
      engine = new WorkspaceSync({ store, getScope, transport: guardedTransport })
    }
    return { ok: true, scopeKey }
  }
  const requireConfiguredEngine = () => {
    const origin = String(currentScope?.origin ?? currentScope?.endpoint ?? '').trim()
    if (!currentScope || !origin) {
      throw Object.assign(new Error('未配置远端工作区同步服务地址（origin）'), {
        code: 'workspace_sync_unconfigured',
        status: 503,
      })
    }
    if (!currentScope.origin) currentScope.origin = origin
    if (!engine) {
      engine = new WorkspaceSync({ store, getScope, transport: guardedTransport })
    }
    return engine
  }
  const start = async (scope) => {
    const cfg = configure(scope)
    const eng = requireConfiguredEngine()
    await eng.trigger(scope?.mode || 'full')
    return { ok: true, ...cfg, status: 'started' }
  }
  const retry = async () => {
    const eng = requireConfiguredEngine()
    await eng.trigger('full')
    return { ok: true, status: 'retried', lastError: store.lastError || null }
  }
  const resolve = async (b = {}) => {
    const eng = requireConfiguredEngine()
    const relPath = String(b.path || '').trim()
    if (!relPath) {
      throw Object.assign(new Error('缺少冲突文件路径 path'), { code: 'sync_conflict_path_required', status: 400 })
    }
    const rec = typeof store.getConflict === 'function' ? store.getConflict(currentScope.scopeKey, relPath) : null
    if (!rec) {
      throw Object.assign(new Error(`未找到待裁决冲突记录: ${relPath}`), { code: 'sync_conflict_not_found', status: 404 })
    }
    const choice = b.choice || 'keep_local'
    if (typeof eng.resolveConflict === 'function') {
      await eng.resolveConflict(relPath, choice)
    } else if (typeof store.clearConflict === 'function') {
      store.clearConflict(currentScope.scopeKey, relPath)
    }
    return { ok: true, resolved: true, path: relPath, choice }
  }
  const status = () => ({
    ok: true,
    configured: Boolean(currentScope && (currentScope.origin || currentScope.endpoint)),
    scopeKey: currentScope?.scopeKey || null,
    enabled: Boolean(currentScope?.enabled),
    lastError: store.lastError || null,
  })
  const stop = async () => {
    store.flush()
    if (engine?.stop) await engine.stop()
    return { ok: true, stopped: true }
  }
  ctx?.effect?.(() => () => { store.flush() })
  return { store, getEngine: () => engine, configure, start, retry, resolve, status, stop, transport: guardedTransport }
}

export function mountWorkspaceSyncRoutes(ctx, service) {
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/workspace-sync/${suffix}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const body = request.method === 'POST' ? (await request.json().catch(() => ({}))) : {}
        const result = await handler(body, request)
        return Response.json(result?.ok === undefined ? { ok: true, ...result } : result, {
          status: result?.ok === false ? (result.status || 400) : 200,
        })
      } catch (error) {
        return Response.json({ ok: false, code: error?.code || 'workspace_sync_failed', error: error instanceof Error ? error.message : String(error) }, { status: Number(error?.status) || 400 })
      }
    },
  }), `juscite-workspace: workspace-sync/${suffix}`)

  route('status', ['GET', 'HEAD'], () => service.status())
  route('start', ['POST'], (b) => service.start(b))
  route('stop', ['POST'], () => service.stop())
  route('retry', ['POST'], () => service.retry())
  route('resolve', ['POST'], (b) => service.resolve(b))
}

/* ── P12-W83 (A0925/A1288): 工作空间双向同步 adapter 与 /sync/* 路由 ── */
const _P12W83_GLOBAL_ROOT_LOCKS = new Map() // rootAbs(lower on win32) -> adapterId

function _p12w83NormRoot(root) {
  const abs = _resolveSync(String(root || ''))
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

export function createSyncAdapter({
  dataDir,
  keychain = null,
  getActiveRoot = null,
  getRemoteProfile = null,
  authorize = null,
  notify = null,
  fetchImpl = null,
  fsp = null,
  now = null,
} = {}) {
  const { SyncStore } = _requireSync('./upstream/workspace-sync/syncstore.js')
  const { WorkspaceSync } = _requireSync('./upstream/workspace-sync/sync.js')
  const wsfetch = _requireSync('./upstream/workspace-sync/wsfetch.js')
  const storeDir = _joinSync(dataDir, 'workspace-sync-store')
  const store = new SyncStore(storeDir)
  const adapterId = `sync-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  const notifications = []
  let activeProfile = null
  let currentScope = null
  let engine = null
  let lockRootKey = ''

  const pushNotice = (payload) => {
    const item = { at: new Date().toISOString(), ...payload }
    notifications.unshift(item)
    if (notifications.length > 50) notifications.length = 50
    try { notify?.(item) } catch { /* ignore */ }
  }

  const checkOutbound = async (target, ctx) => {
    if (typeof authorize !== 'function') return true
    const host = ctx?.remoteHost || (() => {
      try { return new URL(String(target)).hostname } catch { return String(target || '') }
    })()
    const ok = await authorize(host, target, ctx)
    return ok !== false
  }

  const guardedTransport = {
    async fetch(url, init = {}) {
      const host = (() => { try { return new URL(String(url)).hostname } catch { return '' } })()
      const allowed = await checkOutbound(url, { remoteHost: host, url })
      if (!allowed) {
        throw Object.assign(new Error(`出站未授权: ${host || url}`), { code: 'OUTBOUND_DENIED', status: 403 })
      }
      const fn = typeof fetchImpl === 'function' ? fetchImpl : guardedFetch
      return fn(url, { ...init, redirect: 'error' })
    },
    async put(url, abs, size, contentType, onProgress, signal, opts = {}) {
      return wsfetch.putFile(url, abs, size, contentType, onProgress, signal, {
        ...opts,
        authorize: async (hostname) => {
          const allowed = await checkOutbound(hostname, { remoteHost: hostname, url })
          if (!allowed) {
            throw Object.assign(new Error(`出站未授权: ${hostname}`), { code: 'OUTBOUND_DENIED', status: 403 })
          }
          return true
        },
      })
    },
  }

  const resolveProfile = async (profileId) => {
    if (typeof getRemoteProfile === 'function') {
      const p = await getRemoteProfile(profileId)
      if (p) return p
    }
    if (activeProfile && (!profileId || activeProfile.id === profileId)) return activeProfile
    return null
  }

  const configureProfile = (profile) => {
    if (!profile || !profile.origin) {
      throw Object.assign(new Error('远端 profile 缺少 origin'), { code: 'sync_profile_invalid', status: 400 })
    }
    activeProfile = {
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
        id: activeProfile.id,
        origin: activeProfile.origin,
        version: activeProfile.version,
        outboundHost: (() => { try { return new URL(activeProfile.origin).hostname } catch { return '' } })(),
      },
    }
  }

  const releaseLock = () => {
    if (lockRootKey && _P12W83_GLOBAL_ROOT_LOCKS.get(lockRootKey) === adapterId) {
      _P12W83_GLOBAL_ROOT_LOCKS.delete(lockRootKey)
    }
    lockRootKey = ''
  }

  const getScope = () => currentScope

  const ensureEngine = () => {
    if (!engine) {
      engine = new WorkspaceSync({
        store,
        getScope,
        transport: guardedTransport,
        fsp: fsp || undefined,
        now: now || undefined,
        authorize: async (relPath, ctx) => checkOutbound(relPath, { ...ctx, remoteHost: ctx?.remoteHost || (currentScope?.origin ? new URL(currentScope.origin).hostname : '') }),
        onNotify: (payload) => pushNotice(payload),
        onConflict: (payload) => pushNotice({ event: 'conflict', ...payload }),
        onStatus: (st) => {
          try { notify?.({ event: 'status', state: st.state, stage: st.stage, scopeKey: st.scopeKey }) } catch { /* ignore */ }
        },
      })
    }
    return engine
  }

  const start = async (body = {}) => {
    const profile = body.remoteProfile?.origin ? configureProfile(body.remoteProfile) && activeProfile : await resolveProfile(body.remoteProfileId)
    if (!profile || !profile.origin) {
      return {
        ok: false,
        code: 'sync_unavailable',
        status: 503,
        error: '未配置云端工作空间 profile，同步不可用（本地导入与整理照常）',
      }
    }
    const activeRoot = (typeof getActiveRoot === 'function' ? await getActiveRoot(body.rootId) : null)
      || (body.root ? { workspaceId: body.rootId || 'explicit', root: body.root } : null)
    if (!activeRoot || !activeRoot.root) {
      return {
        ok: false,
        code: 'sync_unavailable',
        status: 503,
        error: '未选择活动工作区根，同步不可用（本地导入与整理照常）',
      }
    }
    const rk = _p12w83NormRoot(activeRoot.root)
    const holder = _P12W83_GLOBAL_ROOT_LOCKS.get(rk)
    if (holder && holder !== adapterId) {
      return {
        ok: false,
        code: 'sync_executor_busy',
        status: 409,
        error: '同一工作区根已有同步执行器运行中（单执行器互斥）',
      }
    }
    const token = profile.token || (keychain && typeof keychain.get === 'function' ? await keychain.get(`workspace.sync.token.${profile.id}`).catch(() => '') : '') || ''
    const scopeKey = `${profile.id}/${activeRoot.workspaceId || profile.workspaceId || 'root'}`
    const switching = Boolean(currentScope && currentScope.scopeKey !== scopeKey)
    if (switching && engine) {
      engine.stop()
      releaseLock()
    }
    _P12W83_GLOBAL_ROOT_LOCKS.set(rk, adapterId)
    lockRootKey = rk
    currentScope = {
      enabled: true,
      root: activeRoot.root,
      origin: profile.origin,
      token,
      profileId: profile.id,
      workspaceId: activeRoot.workspaceId || profile.workspaceId || 'root',
      remoteHost: (() => { try { return new URL(profile.origin).hostname } catch { return '' } })(),
      headers: { ...(profile.headers || {}), ...(token ? { 'X-workspace-sync-Token': token } : {}) },
      scopeKey,
      allowedPaths: Array.isArray(body.paths) ? body.paths.map(String).filter(Boolean) : [],
      watch: Boolean(body.watch),
    }
    const eng = ensureEngine()
    const mode = body.mode || 'full'
    if (body.wait !== false) {
      await eng.trigger(mode)
    } else {
      void eng.start()
    }
    return { ok: true, started: true, mode, status: status() }
  }

  const stop = async () => {
    if (engine) engine.stop()
    releaseLock()
    return { ok: true, stopped: true, status: status() }
  }

  const status = () => {
    if (!currentScope) {
      return {
        ok: true,
        configured: false,
        available: Boolean(activeProfile),
        state: 'unavailable',
        stage: 'unavailable',
        code: activeProfile ? null : 'sync_unavailable',
        pending: [],
        pendingCount: 0,
        conflicts: [],
        notifications: notifications.slice(0, 20),
        offlineNotice: '未配置云端同步；本地文件导入与整理不受影响',
      }
    }
    const engStatus = engine ? engine.status() : { state: 'idle', stage: 'idle', pending: [], pendingCount: 0, conflicts: [], unresolvedConflicts: [] }
    return {
      ok: true,
      configured: true,
      available: true,
      profile: {
        id: currentScope.profileId,
        origin: currentScope.origin,
        version: activeProfile?.version || 'compatible-workspace-v1',
        outboundHost: currentScope.remoteHost,
      },
      root: currentScope.root,
      workspaceId: currentScope.workspaceId,
      allowedPaths: currentScope.allowedPaths,
      ...engStatus,
      notifications: notifications.slice(0, 20),
      offlineNotice: engStatus.pendingCount > 0 ? '待同步项已保留、未外发' : null,
    }
  }

  const resolveConflict = async (body = {}) => {
    if (!engine) {
      return { ok: false, code: 'sync_unavailable', status: 503, error: '同步未启动，无待裁决冲突' }
    }
    const res = await engine.resolveConflict(body.relPath || body.path, body.choice)
    pushNotice({ event: 'conflict_resolved', ...res })
    return { ...res, status: status() }
  }

  return {
    store,
    getEngine: () => engine,
    configureProfile,
    start,
    stop,
    status,
    resolveConflict,
    getNotifications: () => notifications.slice(0, 50),
  }
}

export function mountSyncRoutes(ctx, adapter) {
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/sync/${suffix}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const body = request.method === 'POST' ? (await request.json().catch(() => ({}))) : {}
        const result = await handler(body, request)
        return Response.json(result?.ok === undefined ? { ok: true, ...result } : result, {
          status: result?.ok === false ? (result.status || 400) : 200,
        })
      } catch (error) {
        return Response.json(
          { ok: false, code: error?.code || 'sync_failed', error: error instanceof Error ? error.message : String(error) },
          { status: Number(error?.status) || 400 },
        )
      }
    },
  }), `juscite-workspace: sync/${suffix}`)

  route('start', ['POST'], (b) => adapter.start(b))
  route('stop', ['POST'], () => adapter.stop())
  route('status', ['GET', 'HEAD'], () => adapter.status())
  route('conflict/resolve', ['POST'], (b) => adapter.resolveConflict(b))
}
