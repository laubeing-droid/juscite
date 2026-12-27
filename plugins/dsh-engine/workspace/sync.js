/**
 * 案卷文件四态清单与工作空间同步适配：
 * 复用 upstream/workspace-sync/sync.js（UNLICENSED，不得标为 MIT）。
 * 未配置远端端点时本地条目按 local-only 单态返回，不阻本机功能。
 */
import { join } from 'node:path'
import { guardedFetch } from './web-network.mjs'
import { loadWorkspaceSyncModules, mountJsonRoutes } from './infra/sync/adapter.js'

export { judgeFileState, fetchFiles } from './infra/sync/files-state.js'
export { createSyncAdapter } from './infra/sync/adapter.js'

function createWorkspaceTransport(authorize, fetchImpl) {
  return {
    async request(url, init = {}) {
      if (typeof authorize === 'function' && await authorize(url) === false) {
        throw Object.assign(new Error(`同步目标域未授权: ${url}`), { code: 'OUTBOUND_DENIED', status: 403 })
      }
      const fn = typeof fetchImpl === 'function' ? fetchImpl : guardedFetch
      return fn(url, { ...init, redirect: 'error' })
    },
  }
}

function configureWorkspaceScope(st, scope) {
  if (!scope || !scope.accountId || !scope.root) {
    throw Object.assign(new Error('同步需要明确指定账号与本机根目录（拒绝复用上一记录）'), { code: 'sync_scope_invalid', status: 400 })
  }
  st.store.flush()
  const clean = v => String(v).replace(/[^a-zA-Z0-9_-]/g, '_')
  const scopeKey = `${clean(scope.accountId)}/${clean(scope.folderKey || 'root')}`
  st.currentScope = { ...scope, enabled: scope.enabled !== false, scopeKey }
  if (!st.engine) st.engine = new st.WorkspaceSync({ store: st.store, getScope: () => st.currentScope, transport: st.transport })
  return { ok: true, scopeKey }
}

function requireWorkspaceEngine(st) {
  const origin = String(st.currentScope?.origin ?? st.currentScope?.endpoint ?? '').trim()
  if (!st.currentScope || !origin) {
    throw Object.assign(new Error('未配置远端工作区同步服务地址（origin）'), { code: 'workspace_sync_unconfigured', status: 503 })
  }
  if (!st.currentScope.origin) st.currentScope.origin = origin
  if (!st.engine) st.engine = new st.WorkspaceSync({ store: st.store, getScope: () => st.currentScope, transport: st.transport })
  return st.engine
}

async function resolveWorkspaceConflict(st, b = {}) {
  const eng = requireWorkspaceEngine(st)
  const relPath = String(b.path || '').trim()
  if (!relPath) throw Object.assign(new Error('缺少冲突文件路径 path'), { code: 'sync_conflict_path_required', status: 400 })
  const rec = typeof st.store.getConflict === 'function' ? st.store.getConflict(st.currentScope.scopeKey, relPath) : null
  if (!rec) throw Object.assign(new Error(`未找到待裁决冲突记录: ${relPath}`), { code: 'sync_conflict_not_found', status: 404 })
  const choice = b.choice || 'keep_local'
  if (typeof eng.resolveConflict === 'function') await eng.resolveConflict(relPath, choice)
  else if (typeof st.store.clearConflict === 'function') st.store.clearConflict(st.currentScope.scopeKey, relPath)
  return { ok: true, resolved: true, path: relPath, choice }
}

export function registerWorkspaceSync(ctx, { dataDir, keychain = null, authorize = null, fetchImpl = null } = {}) {
  const { SyncStore, WorkspaceSync } = loadWorkspaceSyncModules()
  const store = new SyncStore(join(dataDir, 'workspace-sync-store'))
  const transport = createWorkspaceTransport(authorize, fetchImpl)
  const st = { store, WorkspaceSync, keychain, transport, currentScope: null, engine: null }
  ctx?.effect?.(() => () => { store.flush() })
  return {
    store,
    transport,
    getEngine: () => st.engine,
    configure: scope => configureWorkspaceScope(st, scope),
    async start(scope) {
      const cfg = configureWorkspaceScope(st, scope)
      await requireWorkspaceEngine(st).trigger(scope?.mode || 'full')
      return { ok: true, ...cfg, status: 'started' }
    },
    async retry() {
      await requireWorkspaceEngine(st).trigger('full')
      return { ok: true, status: 'retried', lastError: store.lastError || null }
    },
    resolve: b => resolveWorkspaceConflict(st, b),
    status: () => ({
      ok: true,
      configured: Boolean(st.currentScope && (st.currentScope.origin || st.currentScope.endpoint)),
      scopeKey: st.currentScope?.scopeKey || null,
      enabled: Boolean(st.currentScope?.enabled),
      lastError: store.lastError || null,
    }),
    async stop() { store.flush(); if (st.engine?.stop) await st.engine.stop(); return { ok: true, stopped: true } },
  }
}

export function mountWorkspaceSyncRoutes(ctx, service) {
  mountJsonRoutes(ctx, 'workspace-sync', 'workspace_sync_failed', [
    ['status', ['GET', 'HEAD'], () => service.status()],
    ['start', ['POST'], b => service.start(b)],
    ['stop', ['POST'], () => service.stop()],
    ['retry', ['POST'], () => service.retry()],
    ['resolve', ['POST'], b => service.resolve(b)],
  ])
}

export function mountSyncRoutes(ctx, adapter) {
  mountJsonRoutes(ctx, 'sync', 'sync_failed', [
    ['start', ['POST'], b => adapter.start(b)],
    ['stop', ['POST'], () => adapter.stop()],
    ['status', ['GET', 'HEAD'], () => adapter.status()],
    ['conflict/resolve', ['POST'], b => adapter.resolveConflict(b)],
  ])
}
