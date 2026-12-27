/**
 * P11-W05 案卷文件整理与安全边界（workspace 唯一文件操作 owner）。
 */
import { basename, join, resolve } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountCaseActions } from './case-actions.js'
import { collectOriginalSet, localfs, normKey, pathnorm, wsError } from './materials-lib/files-common.js'
import {
  listFileLinks, listUpdateDiagnostics, openLibraryDb, recordCloudReceipt,
  recordUpdateDiagnostic, registerFileLink, resolveFileLink,
} from './materials-lib/files-library.js'
import {
  cancelRun, cleanupState, confirmPlan, editText, executeAsTool, executePlan,
  planWith, startRun, statusRun, writeText,
} from './materials-lib/files-ops.js'
import { activateSyncProfile, configureSync, createSyncState, syncRun, syncStatusView } from './materials-lib/files-sync.js'
import { buildFileActionRoutes, mountFileApiRoutes, registerFileTools } from './materials-lib/files-routes.js'

const MODE_NEW = pathnorm.MODE_NEW
const MODE_EXISTING = pathnorm.MODE_EXISTING
const CHUNK = 1024 * 1024
const TTL = 900000

export { MODE_NEW, MODE_EXISTING, pathnorm, localfs }
export const { splitLocal, resolveInRoot, realpathGuard } = localfs

export function pathnormReject(reason) {
  const e = new Error(reason)
  e.name = 'PathRejected'
  e.reason = reason
  return e
}

export function folderMoveIsAcyclic(fromRel, toRel) {
  const norm = (v) => pathnorm.nfc(String(v ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')).toLowerCase()
  const from = norm(fromRel), to = norm(toRel)
  if (!from || !to) return false
  return to !== from && !to.startsWith(`${from}/`)
}

export function newRelpath(rel) { return pathnorm.normRelpath(rel, MODE_NEW) }
export function existingRelpath(rel) { return pathnorm.normRelpath(rel, MODE_EXISTING) }

export const pathGuard = {
  MODE_NEW, MODE_EXISTING, normRelpath: pathnorm.normRelpath, checkSegment: pathnorm.checkSegment,
  extOf: pathnorm.extOf, sameRelpath: pathnorm.sameRelpath, nfc: pathnorm.nfc, winTrim: pathnorm.winTrim,
  newRelpath, existingRelpath,
}

export async function streamSha256(abs, { signal } = {}) {
  const handle = await open(abs, 'r')
  try {
    const before = await handle.stat()
    if (!before.isFile()) throw wsError('not_a_file', '目标不是普通文件', 422)
    const hash = createHash('sha256')
    const buf = Buffer.allocUnsafe(CHUNK)
    let pos = 0
    while (pos < before.size) {
      if (signal?.aborted) throw Object.assign(new Error('已取消'), { code: 'cancelled' })
      const { bytesRead } = await handle.read(buf, 0, Math.min(CHUNK, before.size - pos), pos)
      if (bytesRead <= 0) break
      hash.update(buf.subarray(0, bytesRead))
      pos += bytesRead
    }
    const after = await handle.stat()
    const pathStat = await stat(abs).catch(() => null)
    if (pos !== before.size || after.size !== before.size || Math.round(after.mtimeMs) !== Math.round(before.mtimeMs) ||
        !pathStat || pathStat.size !== before.size || Math.round(pathStat.mtimeMs) !== Math.round(before.mtimeMs) ||
        pathStat.dev !== before.dev || pathStat.ino !== before.ino) {
      throw Object.assign(new Error('读取期间文件发生变化，不能把拼接字节当作某一固定版本'), { code: 'changed_during_read' })
    }
    return { sha256: hash.digest('hex'), size: before.size, mtimeMs: before.mtimeMs }
  } finally {
    await handle.close()
  }
}

function bindRoot(state, caseId, actor) {
  if (typeof caseId !== 'string' || !caseId.trim()) throw wsError('case_required', '缺少案件 id', 400)
  const found = state.readWorkspacePath(caseId)
  const token = randomBytes(16).toString('hex')
  state.rootTokens.set(token, { key: actor.key, caseId: found.caseId, root: found.root, rootName: basename(found.root), expires: Date.now() + TTL })
  return { rootToken: token, caseId: found.caseId, rootName: basename(found.root) }
}

function requireRoot(state, rootToken, actor) {
  const row = state.rootTokens.get(String(rootToken ?? ''))
  if (!row || row.expires <= Date.now() || !actor || row.key !== actor.key) throw wsError('root_token_invalid', '案卷根绑定无效或已过期，请重新绑定', 403)
  let found
  try { found = state.readWorkspacePath(row.caseId) } catch (e) { throw wsError('root_unavailable', e.message, e.workspaceStatus || 404) }
  if (resolve(found.root) !== resolve(row.root)) throw wsError('root_changed', '案卷根已变化，请重新绑定', 409)
  return { key: row.key, caseId: row.caseId, root: row.root, rootName: row.rootName }
}

function bindingForCase(state, caseId) {
  if (typeof caseId !== 'string' || !caseId.trim()) throw wsError('case_required', '缺少案件 id', 400)
  const found = state.readWorkspacePath(caseId)
  return { key: null, caseId: found.caseId, root: found.root, rootName: basename(found.root) }
}

export function createFilesService({ dataDir, readWorkspacePath, materialJobs, keychain, assertOutbound, fetchImpl, localfsDeps } = {}) {
  if (typeof readWorkspacePath !== 'function') throw wsError('files_dependency_missing', '案卷根解析未接线', 500)
  const manifestDir = dataDir ? join(dataDir, 'workspace-data', 'material-jobs', 'cases') : null
  const originalSet = (cid) => collectOriginalSet(cid, materialJobs, manifestDir)
  const isOriginal = (cid, rel) => originalSet(cid).has(normKey(rel))
  const state = {
    readWorkspacePath, originalSet, isOriginal,
    rootTokens: new Map(), plans: new Map(), confirms: new Map(), runs: new Map(), activeRoots: new Map(), edits: new Map(),
    actionsDir: dataDir ? join(dataDir, 'workspace-data', 'file-actions') : null,
    localDeps: localfsDeps && typeof localfsDeps === 'object' ? localfsDeps : {},
    libraryDb: openLibraryDb(dataDir),
  }
  const syncCtx = createSyncState({ syncDir: dataDir ? join(dataDir, 'workspace-data', 'sync') : null, keychain, assertOutbound, fetchImpl })
  return {
    bindRoot: (cid, actor) => bindRoot(state, cid, actor),
    requireRoot: (tok, actor) => requireRoot(state, tok, actor),
    bindingForCase: (cid) => bindingForCase(state, cid),
    planWith: (b, k, q) => planWith(state, b, k, q),
    confirmPlan: (b, _k, q) => confirmPlan(state, b, q),
    executePlan: (b, _k, q) => executePlan(state, b, q),
    executeAsTool: (cid, args) => executeAsTool(state, bindingForCase(state, cid), args),
    startRun: (b, plan, _k, q) => startRun(state, b, plan, q),
    statusRun: (b, q) => statusRun(state, b, q),
    cancelRun: (b, q) => cancelRun(state, b, q),
    writeText: (b, _k, q) => writeText(state, b, q),
    editText: (b, k, q) => editText(state, b, k, q),
    originalSet, isOriginal,
    registerFileLink: (cid, inp) => registerFileLink(state, cid, inp),
    listFileLinks: (cid, opts) => listFileLinks(state, cid, opts),
    resolveFileLink: (cid, q) => resolveFileLink(state, cid, q),
    recordCloudReceipt: (cid, fid, r) => recordCloudReceipt(state, cid, fid, r),
    recordUpdateDiagnostic: (ev) => recordUpdateDiagnostic(state, ev),
    listUpdateDiagnostics: (lim) => listUpdateDiagnostics(state, lim),
    configureSync: (b, _k, q) => configureSync(syncCtx, b, q),
    syncStatusView: () => syncStatusView(syncCtx),
    syncRun: (b, q) => syncRun(syncCtx, b, q),
    syncCancel: () => { if (syncCtx.sync) syncCtx.sync.cancel(); return { sync: syncStatusView(syncCtx), cancelled: true } },
    sync: syncCtx.sync,
    close() {
      for (const run of state.runs.values()) if (run.active) run.controller.abort(Object.assign(new Error('插件已卸载'), { code: 'cancelled' }))
      try { syncCtx.sync?.stop?.() } catch { /* ignore */ }
      try { state.libraryDb?.close?.() } catch { /* ignore */ }
      state.libraryDb = null
      cleanupState(state)
    },
    _sync: { getConfig: () => syncCtx.syncConfig, activateSyncProfile: () => activateSyncProfile(syncCtx), syncDir: syncCtx.syncDir },
  }
}

export function registerFiles(ctx, deps) {
  const { defineTool: tool = defineTool, dataDir, readWorkspacePath, materialJobs, batch, team, access, keychain, apiRoute, assertOutbound } = deps
  const service = createFilesService({ dataDir, readWorkspacePath, materialJobs, batch, keychain, assertOutbound: assertOutbound || ctx.connection?.assertOutbound })
  registerFileTools(ctx, tool, service)
  mountCaseActions(ctx, { team, access }, 'file-actions', buildFileActionRoutes(service, batch))
  if (typeof apiRoute === 'function') mountFileApiRoutes(apiRoute, service, { readWorkspacePath, materialJobs, streamSha256 })
  ctx.effect(() => () => service.close())
  return service
}
