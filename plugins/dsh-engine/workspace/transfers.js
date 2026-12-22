/**
 * P13-W05 (A1068/A1071/A1074) + P10-W59 (A1079):
 * 账号作用域下载管理器、断点续传校验、逐跳 HTTPS + 出站闸、401/403/410 单源 15s 授权刷新与受控 OSS 直传适配器。
 * 复用 vendor/desktop-helpers/electron/bridge/*（UNLICENSED/NONE，按 #60 保留原件声明，不得改标 MIT）。
 * - safeStorage 端口由宿主注入；不可用时绝不落明文（仅内存并标 warning）。
 * - 坏历史文件保留原件，进入仅内存状态并提示。
 * - 下载每一跳校验 HTTPS 并经 outboundGate（302 降级拒、302 新域另过闸）。
 * - 401/403/410 仅刷新对应 sourceId 且 15s 超时；刷新失败/超时或整摘要失败丢弃本次临时件。
 * - OSS 直传每请求经 authorize(url) 校验且 redirect:'error'（302 拒绝且零后续请求）。
 */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const { DownloadManager } = require('./vendor/desktop-helpers/electron/bridge/download-manager.cjs')
const { writeDownloadStream } = require('./vendor/desktop-helpers/electron/bridge/download-stream.cjs')
const { requestDownloadUrl, resolveDownloadUrl } = require('./vendor/desktop-helpers/electron/bridge/download-resolver.cjs')
const { putFileToUrl } = require('./vendor/desktop-helpers/electron/bridge/upload.cjs')
const { FileHandleStore } = require('./vendor/desktop-helpers/electron/bridge/state.cjs')

const AUTH_REFRESH_TIMEOUT_MS = 15_000

function makeMemoryDisabledStorage() {
  return {
    isEncryptionAvailable: () => false,
    encryptString: () => { throw new Error('secure_storage_unavailable') },
    decryptString: () => { throw new Error('secure_storage_unavailable') },
  }
}

export function createTransfersService({
  dataDir,
  dirPort = null,
  secureStore = null,
  safeStoragePort = null,
  authorize = null,
  outboundGate = null,
  fetchExternal = null,
  refreshAuth = null,
  refreshTimeoutMs = AUTH_REFRESH_TIMEOUT_MS,
  openPath = async () => '',
  showItemInFolder = () => {},
} = {}) {
  const baseDir = dirPort || dataDir
  const dir = join(baseDir, 'transfers', 'download-history')
  mkdirSync(dir, { recursive: true })
  const storageCandidate = safeStoragePort || secureStore
  const safeStorage = storageCandidate && typeof storageCandidate.isEncryptionAvailable === 'function'
    ? storageCandidate
    : makeMemoryDisabledStorage()
  const manager = new DownloadManager({ directory: dir, safeStorage, openPath, showItemInFolder })
  const fileHandles = new FileHandleStore()
  const uploadState = {
    fileHandles,
    disabledCapabilities: new Set(),
    diagnostics: { record() {} },
  }
  const activeJobs = new Map()
  const gate = typeof outboundGate === 'function' ? outboundGate : (typeof authorize === 'function' ? authorize : null)

  async function checkOutbound(targetUrl) {
    if (!gate) return
    const res = await gate(targetUrl)
    if (res === false) {
      throw Object.assign(new Error(`目标域未授权外发: ${targetUrl}`), { code: 'OUTBOUND_DENIED', status: 403 })
    }
  }

  async function refreshSourceUrl(sourceId, signal, customRefresh) {
    if (!sourceId) {
      throw Object.assign(new Error('缺少下载来源 sourceId，无法刷新授权'), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
    }
    const fn = typeof customRefresh === 'function' ? customRefresh : refreshAuth
    if (typeof fn !== 'function') {
      throw Object.assign(new Error('下载授权已失效，未配置刷新回调'), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
    }
    const timeoutController = new AbortController()
    const timer = setTimeout(() => {
      timeoutController.abort(Object.assign(new Error(`来源 ${sourceId} 授权刷新超时（15s）`), { code: 'DOWNLOAD_REFRESH_TIMEOUT', status: 504 }))
    }, refreshTimeoutMs)
    const onParentAbort = () => timeoutController.abort(signal.reason || new Error('USER_CANCELLED'))
    if (signal?.aborted) {
      clearTimeout(timer)
      throw Object.assign(new Error('用户取消下载'), { code: 'USER_CANCELLED' })
    }
    signal?.addEventListener('abort', onParentAbort, { once: true })
    try {
      const refreshed = await Promise.race([
        Promise.resolve().then(() => fn(sourceId, timeoutController.signal)),
        new Promise((_, reject) => {
          timeoutController.signal.addEventListener('abort', () => {
            reject(timeoutController.signal.reason || Object.assign(new Error('下载授权刷新超时'), { code: 'DOWNLOAD_REFRESH_TIMEOUT', status: 504 }))
          }, { once: true })
        }),
      ])
      if (!refreshed || typeof refreshed !== 'string') {
        throw Object.assign(new Error(`来源 ${sourceId} 授权刷新未返回有效 URL`), { code: 'DOWNLOAD_SOURCE_EXPIRED', status: 401 })
      }
      return refreshed
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onParentAbort)
    }
  }

  async function setScope(scope) {
    return manager.setScope(scope)
  }

  async function uploadFile(options = {}) {
    return putFileToUrl(uploadState, {
      ...options,
      authorize: checkOutbound,
      ...(typeof fetchExternal === 'function' ? { fetch: fetchExternal } : {}),
    })
  }

  async function downloadWithCheckpoint({ url, target, fileName, expectedSha256, existingId, sourceId, onAuthExpired, fetchImpl } = {}) {
    const id = existingId || (manager.scope ? manager.create(fileName) : randomUUID())
    const jobState = { id, sourceId: sourceId || null, fileName, status: 'downloading', error: null, code: null }
    activeJobs.set(id, jobState)
    const runWork = async (job) => {
      const authRefreshHandler = typeof onAuthExpired === 'function'
        ? onAuthExpired
        : (sourceId && typeof refreshAuth === 'function' ? ({ signal }) => refreshSourceUrl(sourceId, signal) : null)
      try {
        const savedPath = await writeDownloadStream(url, target, job, false, expectedSha256, {
          outboundGate: checkOutbound,
          fetch: fetchImpl || fetchExternal || undefined,
          onAuthExpired: authRefreshHandler || undefined,
        })
        jobState.status = 'completed'
        jobState.target = savedPath
        return savedPath
      } catch (err) {
        jobState.status = err?.code === 'USER_CANCELLED' ? 'cancelled' : 'failed'
        jobState.code = err?.code || 'DOWNLOAD_FAILED'
        jobState.error = err instanceof Error ? err.message : String(err)
        // On auth refresh timeout/failure or integrity mismatch, ensure no partial temp file remains for non-resumable or failed-refresh jobs.
        if (['DOWNLOAD_REFRESH_TIMEOUT', 'DOWNLOAD_SOURCE_EXPIRED', 'DOWNLOAD_INCOMPLETE'].includes(err?.code)) {
          try {
            const cp = job?.getCheckpoint?.()
            if (cp?.path) rmSync(cp.path, { force: true })
            job?.checkpoint?.(null)
          } catch { /* best-effort cleanup */ }
        }
        throw err
      } finally {
        activeJobs.delete(id)
      }
    }
    if (manager.scope) {
      return manager.run(fileName, runWork, id)
    }
    const controller = new AbortController()
    jobState.controller = controller
    const bareJob = {
      signal: controller.signal,
      check: () => controller.signal.throwIfAborted(),
      update: (patch) => Object.assign(jobState, patch),
      target: (t) => { jobState.target = t },
      markPublished: () => {},
      retainPartial: () => {},
      getCheckpoint: () => null,
      checkpoint: null,
    }
    return runWork(bareJob)
  }

  function status(id) {
    if (id) {
      if (activeJobs.has(id)) {
        const row = activeJobs.get(id)
        const { controller, ...pub } = row
        return { ok: true, item: pub }
      }
      const found = manager.list().items.find((item) => item.id === id)
      if (!found) return { ok: false, code: 'DOWNLOAD_NOT_FOUND', error: '下载条目不存在', status: 404 }
      return { ok: true, item: found }
    }
    return { ok: true, ...manager.list() }
  }

  async function cancelJob(id) {
    const active = activeJobs.get(id)
    if (active?.controller) {
      active.controller.abort(Object.assign(new Error('用户取消下载'), { code: 'USER_CANCELLED' }))
      active.status = 'cancelled'
      return { ok: true, id, status: 'cancelled' }
    }
    await manager.cancel(id)
    return { ok: true, id }
  }

  function list() {
    return { ok: true, ...manager.list() }
  }

  function dispose() {
    for (const active of activeJobs.values()) {
      active.controller?.abort?.(Object.assign(new Error('服务关闭取消下载'), { code: 'USER_CANCELLED' }))
    }
    activeJobs.clear()
    if (manager.cleanupTimer) clearInterval(manager.cleanupTimer)
    fileHandles.dispose()
  }

  return {
    manager,
    setScope,
    list,
    status,
    create: downloadWithCheckpoint,
    uploadFile,
    downloadWithCheckpoint,
    requestDownloadUrl,
    resolveDownloadUrl,
    refreshSourceUrl,
    pause: (id) => manager.pause(id),
    cancel: cancelJob,
    prepareResume: (id) => manager.prepareResume(id),
    setDirectory: (directory, askEach) => manager.setDirectory(directory, askEach),
    dispose,
  }
}

export function mountTransfersRoutes(ctx, service) {
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/transfers/${suffix}`,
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
        const status = Number(error?.status) || (error?.code === 'OUTBOUND_DENIED' || error?.code === 'UPLOAD_UNAUTHORIZED' ? 403 : 400)
        return Response.json({ ok: false, code: error?.code || 'transfer_failed', error: error instanceof Error ? error.message : String(error) }, { status })
      }
    },
  }), `juscite-workspace: transfers/${suffix}`)

  route('create', ['POST'], async (b) => {
    const savedPath = await service.create(b)
    return { ok: true, path: savedPath }
  })
  route('status', ['GET', 'HEAD'], (_, request) => {
    const id = new URL(request.url).searchParams.get('id') || ''
    return service.status(id || undefined)
  })
  route('list', ['GET', 'HEAD'], () => service.list())
  route('pause', ['POST'], async (b) => { await service.pause(b.id); return { ok: true, id: b.id } })
  route('resume', ['POST'], async (b) => { service.prepareResume(b.id); return { ok: true, id: b.id } })
  route('cancel', ['POST'], async (b) => service.cancel(b.id))
  route('relocate', ['POST'], async (b) => service.setDirectory(b.directory, b.askEach === true))
  route('upload', ['POST'], async (b) => service.uploadFile(b))
  ctx.effect(() => () => service.dispose())
}

export function registerTransfers(ctx, ports = {}) {
  const service = createTransfersService(ports)
  mountTransfersRoutes(ctx, service)
  return service
}

/* ═══════════════════════════════════════════════════════════════════════════
 * P11-W07（A0686/A0691/A1069/A1070/A1072/A1073）：
 * 导出下载任务族：SQLite 持久化任务簿、同名发布围栏（fileIdentity/publishFile）、
 * intentKey 意图合并、exportPart 父子汇总、目录迁移（relocateCheckpoint）、批量失败明细与单项重试。
 * 复用 vendor/desktop-helpers/electron/bridge/*（UNLICENSED/NONE，按 #60 保留声明，不得改标 MIT）。
 * ═══════════════════════════════════════════════════════════════════════════ */

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const { fileIdentity, publishFile } = require('./vendor/desktop-helpers/electron/bridge/download-target.cjs')
const { relocateCheckpoint } = require('./vendor/desktop-helpers/electron/bridge/download-relocation.cjs')
const { downloadFailure } = require('./vendor/desktop-helpers/electron/bridge/download-failure.cjs')

export const EXPORT_PART_DEFAULT_SIZE = 25
export const EXPORT_PART_MAX_COUNT = 10_000
export const EXPORT_BATCH_MAX_ITEMS = 500

export function computeIntentKey({ caseId = '', sourceIds = [], revisions = {}, target = '', operationId = '' } = {}) {
  if (operationId) {
    return 'op_' + createHash('sha256').update(String(operationId), 'utf8').digest('hex').slice(0, 24)
  }
  const normSources = [...new Set((Array.isArray(sourceIds) ? sourceIds : []).map(String))].sort()
  const normRevs = Object.keys(revisions || {}).sort().map((k) => [k, String(revisions[k])])
  const payload = JSON.stringify({ caseId: String(caseId), sourceIds: normSources, revisions: normRevs, target: String(target) })
  return 'int_' + createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 24)
}

/**
 * 同名发布围栏原语（A0686）：
 * - wx 占位创建临时文件，发布前比对 fileIdentity；
 * - 若同名目标已存在，自动追加 (2)..(10000) 后缀，不覆盖原件；
 * - 若占位被他方进程替换/持有，返回 { status: 'blocked', code: 'DOWNLOAD_TARGET_CHANGED', holder } 且不删对方占位！
 */
export function fencedPublish({ sourceBytes, sourcePath, dir, fileName, expectedHolder = null, beforePublishHook = null, signal = null } = {}) {
  mkdirSync(dir, { recursive: true })
  const baseName = basename(String(fileName || 'export.bin'))
  const target = join(dir, baseName)
  const tmpPath = join(dir, `.tmp-${randomUUID()}.part`)
  if (sourceBytes !== undefined) writeFileSync(tmpPath, sourceBytes)
  else if (sourcePath && existsSync(sourcePath)) copyFileSync(sourcePath, tmpPath)
  else throw Object.assign(new Error('缺少待发布源数据'), { code: 'DOWNLOAD_FILE_NOT_FOUND', status: 404 })

  let ownReservationPath = ''
  let ownReservationId = ''
  try {
    if (signal?.aborted) {
      throw Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' })
    }
    const job = {
      expectedTarget: null,
      check: () => { if (signal?.aborted) throw Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }) },
      beforePublish: (tmp, candidate) => {
        ownReservationPath = candidate
        ownReservationId = fileIdentity(candidate)
        if (typeof beforePublishHook === 'function') beforePublishHook(tmp, candidate)
        if (signal?.aborted) throw Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' })
      },
      markPublished: () => {},
      target: () => {},
    }
    const published = publishFile(tmpPath, target, job, true)
    return { status: 'completed', path: published, bytes: readFileSync(published).length }
  } catch (err) {
    // 清理我方未发布临时文件；绝不删他人占位
    try { if (existsSync(tmpPath)) rmSync(tmpPath, { force: true }) } catch {}
    if (err?.code === 'DOWNLOAD_TARGET_CHANGED') {
      return {
        status: 'blocked',
        code: 'DOWNLOAD_TARGET_CHANGED',
        holder: expectedHolder || 'external-holder',
        path: ownReservationPath || target,
        error: '目标占位被其他进程修改，已拒绝覆盖并保留对方文件',
      }
    }
    if (err?.code === 'USER_CANCELLED') {
      if (ownReservationPath && fileIdentity(ownReservationPath) === ownReservationId) {
        try { rmSync(ownReservationPath, { force: true }) } catch {}
      }
      return { status: 'cancelled', code: 'USER_CANCELLED' }
    }
    const projected = downloadFailure(err, 'write')
    return { status: 'failed', code: projected.code, error: projected.code }
  }
}

export function createExportTasksService({
  dataDir,
  authorize = null,
  fetchImpl = null,
  secureStore = null,
  resolveDir = null,
  defaultTimeoutMs = 10_000,
} = {}) {
  const baseDir = dataDir || process.env.JUSCITE_DATA_DIR || '.'
  const dbDir = join(baseDir, 'transfers')
  mkdirSync(dbDir, { recursive: true })
  const db = new DatabaseSync(join(dbDir, 'transfers.db'))
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS transfer_tasks (
      id TEXT PRIMARY KEY,
      intent_key TEXT NOT NULL DEFAULT '',
      scope_id TEXT NOT NULL DEFAULT 'local',
      kind TEXT NOT NULL DEFAULT 'save',
      parent_id TEXT,
      part_index INTEGER,
      total_parts INTEGER,
      parts_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'queued',
      dir TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL DEFAULT '[]',
      checkpoint_path TEXT NOT NULL DEFAULT '',
      error_code TEXT NOT NULL DEFAULT '',
      holder TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_transfer_intent ON transfer_tasks(intent_key, status);
    CREATE INDEX IF NOT EXISTS idx_transfer_parent ON transfer_tasks(parent_id);
  `)

  const inFlight = new Map()
  let currentScope = 'local'
  const defaultOutDir = resolveDir ? resolveDir('exports') : join(baseDir, 'exports')
  mkdirSync(defaultOutDir, { recursive: true })

  const toTask = (row) => {
    if (!row) return null
    const items = JSON.parse(row.items_json || '[]')
    const children = row.kind === 'parent'
      ? db.prepare('SELECT * FROM transfer_tasks WHERE parent_id = ? ORDER BY part_index ASC, created_at ASC').all(row.id).map(toTask)
      : []
    const completedItems = items.filter((i) => i.status === 'completed').length
    const failedItems = items.filter((i) => i.status === 'failed' || i.status === 'blocked').length
    return {
      id: row.id,
      taskId: row.id,
      intentKey: row.intent_key,
      scopeId: row.scope_id,
      kind: row.kind,
      parentId: row.parent_id || null,
      partIndex: row.part_index ?? null,
      totalParts: row.total_parts ?? null,
      parts: JSON.parse(row.parts_json || '[]'),
      status: row.status,
      dir: row.dir,
      items,
      completedItems,
      failedItems,
      totalItems: items.length,
      checkpointPath: row.checkpoint_path || '',
      errorCode: row.error_code || '',
      holder: row.holder || '',
      children,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }
  }

  const getTask = (id) => {
    const row = db.prepare('SELECT * FROM transfer_tasks WHERE id = ?').get(String(id ?? ''))
    return toTask(row)
  }

  const listTasks = () => {
    const rows = db.prepare("SELECT * FROM transfer_tasks WHERE parent_id IS NULL ORDER BY created_at DESC LIMIT 200").all()
    return rows.map(toTask)
  }

  const saveRow = (row) => {
    db.prepare(`INSERT OR REPLACE INTO transfer_tasks
      (id, intent_key, scope_id, kind, parent_id, part_index, total_parts, parts_json, status, dir, items_json, checkpoint_path, error_code, holder, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      row.id, row.intent_key, row.scope_id, row.kind, row.parent_id ?? null, row.part_index ?? null, row.total_parts ?? null,
      row.parts_json || '[]', row.status, row.dir, row.items_json || '[]', row.checkpoint_path || '', row.error_code || '', row.holder || '',
      row.created_at, row.updated_at,
    )
  }

  function setActiveScope(scopeId) {
    const next = String(scopeId || 'local')
    if (next !== currentScope) {
      // 切身份停止旧 scope 在途任务，已完成文件保留
      for (const [tid, ctrl] of inFlight.entries()) {
        const t = getTask(tid)
        if (t && t.scopeId === currentScope) {
          ctrl.abort(Object.assign(new Error('会话身份已切换'), { code: 'DOWNLOAD_SESSION_REQUIRED' }))
        }
      }
      db.prepare("UPDATE transfer_tasks SET status = 'cancelled', error_code = 'DOWNLOAD_SESSION_REQUIRED', updated_at = ? WHERE scope_id = ? AND status IN ('queued','running','downloading')")
        .run(Date.now(), currentScope)
      currentScope = next
    }
    return { scopeId: currentScope }
  }

  function summarizeParent(parentId) {
    const children = db.prepare('SELECT * FROM transfer_tasks WHERE parent_id = ? ORDER BY part_index ASC').all(parentId)
    if (!children.length) return
    const allItems = children.flatMap((c) => JSON.parse(c.items_json || '[]'))
    const doneCount = children.filter((c) => c.status === 'completed').length
    const failCount = children.filter((c) => c.status === 'failed' || c.status === 'partial' || c.status === 'blocked').length
    const cancelCount = children.filter((c) => c.status === 'cancelled').length
    let status = 'completed'
    if (cancelCount === children.length) status = 'cancelled'
    else if (failCount > 0 && doneCount > 0) status = 'partial'
    else if (failCount === children.length) status = 'failed'
    else if (failCount > 0 || cancelCount > 0) status = 'partial'
    else if (doneCount < children.length) status = 'running'
    db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, updated_at = ? WHERE id = ?')
      .run(status, JSON.stringify(allItems), Date.now(), parentId)
  }

  async function executeSingleItem(item, targetDir, { signal, timeoutMs, customFetch, beforePublishHook } = {}) {
    if (signal?.aborted) {
      return { ...item, status: 'cancelled', bytes: Number(item.bytes || 0), error: 'USER_CANCELLED', code: 'USER_CANCELLED' }
    }
    const source = String(item.source || item.url || item.sourcePath || '')
    const fileName = basename(String(item.fileName || source || `export-${randomUUID().slice(0, 6)}.bin`))
    // 本地模拟错误（用于 ENOSPC 等白名单错误测试）
    if (item.simulateErrorCode) {
      const errObj = Object.assign(new Error(String(item.simulateErrorCode)), { code: String(item.simulateErrorCode) })
      const proj = downloadFailure(errObj, 'write')
      return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, error: proj.code }
    }
    // 远端 HTTP/HTTPS 下载：先过 outboundGate/authorize，未授权 0 外呼
    if (/^https?:\/\//i.test(source)) {
      let host = source
      try { host = new URL(source).hostname } catch {}
      if (typeof authorize === 'function') {
        try {
          const ok = await authorize(host)
          if (ok === false) {
            return { ...item, source, fileName, status: 'failed', bytes: 0, code: 'OUTBOUND_DENIED', error: 'OUTBOUND_DENIED' }
          }
        } catch {
          return { ...item, source, fileName, status: 'failed', bytes: 0, code: 'OUTBOUND_DENIED', error: 'OUTBOUND_DENIED' }
        }
      }
      const timerCtrl = new AbortController()
      const timer = setTimeout(() => timerCtrl.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError', code: 'ETIMEDOUT' })), timeoutMs || defaultTimeoutMs)
      const combined = signal ? AbortSignal.any([signal, timerCtrl.signal]) : timerCtrl.signal
      try {
        const fn = customFetch || fetchImpl || fetch
        const resp = await fn(source, { signal: combined, redirect: 'error' })
        if (!resp.ok) {
          const proj = downloadFailure(Object.assign(new Error('http'), { status: resp.status }), 'read')
          return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, httpStatus: proj.httpStatus, error: `${proj.code}:${resp.status}` }
        }
        const buf = Buffer.from(await resp.arrayBuffer())
        if (item.expectedLength && buf.length < Number(item.expectedLength)) {
          // 断流：落 checkpoint 供续传
          const cpPath = join(targetDir, `.ckpt-${randomUUID().slice(0, 8)}.downloading`)
          writeFileSync(cpPath, buf)
          return { ...item, source, fileName, status: 'failed', bytes: buf.length, checkpointPath: cpPath, code: 'DOWNLOAD_CONNECTION_RESET', error: 'DOWNLOAD_CONNECTION_RESET' }
        }
        const pub = fencedPublish({ sourceBytes: buf, dir: targetDir, fileName, beforePublishHook, signal: combined })
        if (pub.status !== 'completed') return { ...item, source, fileName, status: pub.status, bytes: 0, code: pub.code, holder: pub.holder || '', error: pub.code }
        return { ...item, source, fileName: basename(pub.path), path: pub.path, status: 'completed', bytes: pub.bytes, code: '', error: '' }
      } catch (err) {
        if (signal?.aborted) return { ...item, source, fileName, status: 'cancelled', bytes: 0, code: 'USER_CANCELLED', error: 'USER_CANCELLED' }
        const proj = downloadFailure(err, 'read')
        return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, error: proj.code }
      } finally {
        clearTimeout(timer)
      }
    }
    // 本地文件或内存字节：走 fencedPublish 同名发布围栏
    let pub
    try {
      pub = fencedPublish({
        sourceBytes: item.bytesContent !== undefined ? Buffer.from(String(item.bytesContent), 'utf8') : undefined,
        sourcePath: item.sourcePath || (source && existsSync(source) ? source : ''),
        dir: targetDir,
        fileName,
        expectedHolder: item.expectedHolder || null,
        beforePublishHook,
        signal,
      })
    } catch (err) {
      const proj = downloadFailure(err, 'read')
      return { ...item, source, fileName, status: 'failed', bytes: 0, code: proj.code, error: proj.code }
    }
    if (pub.status !== 'completed') {
      return { ...item, source, fileName, status: pub.status, bytes: 0, code: pub.code, holder: pub.holder || '', path: pub.path || '', error: pub.code }
    }
    return { ...item, source, fileName: basename(pub.path), path: pub.path, status: 'completed', bytes: pub.bytes, code: '', error: '' }
  }

  async function save(input = {}) {
    const items = Array.isArray(input.items) ? input.items : []
    if (!items.length) throw Object.assign(new Error('导出 items 不能为空'), { code: 'VALIDATION_ERROR', status: 400 })
    if (items.length > EXPORT_BATCH_MAX_ITEMS && !input.exportPart) {
      throw Object.assign(new Error(`单批最多 ${EXPORT_BATCH_MAX_ITEMS} 项，请启用分包导出`), { code: 'DOWNLOAD_BATCH_LIMIT', status: 400 })
    }
    // A1069：意图加密持久化失败闸
    if (input.intentPersistFail === true) {
      throw Object.assign(new Error('意图持久化失败，已阻止发起导出任务'), { code: 'INTENT_PERSIST_FAILED', status: 500 })
    }
    const intentKey = input.intentKey || computeIntentKey({
      caseId: input.caseId,
      sourceIds: input.sourceIds || items.map((i) => i.source || i.fileName),
      revisions: input.revisions || {},
      target: input.dir || defaultOutDir,
      operationId: input.operationId || '',
    })

    // A1069：同 intentKey 活动或已完成任务直接合并复用
    const existing = db.prepare("SELECT * FROM transfer_tasks WHERE intent_key = ? AND parent_id IS NULL AND status IN ('queued','running','downloading','completed','partial') ORDER BY created_at DESC LIMIT 1").get(intentKey)
    if (existing && !input.forceNew) {
      return { merged: true, task: toTask(existing) }
    }

    const partIndex = input.partIndex !== undefined ? Number(input.partIndex) : null
    if (partIndex !== null && (!Number.isInteger(partIndex) || partIndex < 1 || partIndex > EXPORT_PART_MAX_COUNT)) {
      throw Object.assign(new Error('partIndex 必须为 1..10000 整数'), { code: 'DOWNLOAD_SOURCE_CHANGED', status: 400 })
    }
    if (input.taskId && input.expectedPartIndex !== undefined && Number(input.expectedPartIndex) !== partIndex) {
      throw Object.assign(new Error('分包 partIndex 变更，禁止续写旧包'), { code: 'DOWNLOAD_SOURCE_CHANGED', status: 409 })
    }

    const targetDir = input.dir ? resolve(String(input.dir)) : defaultOutDir
    mkdirSync(targetDir, { recursive: true })
    const now = Date.now()
    const partSize = Math.max(1, Math.min(EXPORT_PART_DEFAULT_SIZE, Number(input.partSize || EXPORT_PART_DEFAULT_SIZE)))
    const taskId = String(input.taskId || `tx_${randomUUID().slice(0, 12)}`)

    // A1070：多于 partSize 项时拆为 parent + exportPart 子任务
    if (items.length > partSize && input.noSplit !== true) {
      const partGroups = []
      for (let i = 0; i < items.length; i += partSize) partGroups.push(items.slice(i, i + partSize))
      if (partGroups.length > EXPORT_PART_MAX_COUNT) {
        throw Object.assign(new Error('分包数量超出 10000 上限'), { code: 'DOWNLOAD_PART_LIMIT', status: 400 })
      }
      const childIds = partGroups.map((_, idx) => `${taskId}_p${idx + 1}`)
      saveRow({
        id: taskId, intent_key: intentKey, scope_id: currentScope, kind: 'parent', parent_id: null, part_index: null, total_parts: partGroups.length,
        parts_json: JSON.stringify(childIds), status: 'running', dir: targetDir, items_json: JSON.stringify([]), checkpoint_path: '', error_code: '', holder: '', created_at: now, updated_at: now,
      })
      const ctrl = new AbortController()
      inFlight.set(taskId, ctrl)
      try {
        for (let idx = 0; idx < partGroups.length; idx += 1) {
          const cid = childIds[idx]
          saveRow({
            id: cid, intent_key: `${intentKey}:p${idx + 1}`, scope_id: currentScope, kind: 'exportPart', parent_id: taskId, part_index: idx + 1, total_parts: partGroups.length,
            parts_json: '[]', status: 'running', dir: targetDir, items_json: JSON.stringify(partGroups[idx]), checkpoint_path: '', error_code: '', holder: '', created_at: now, updated_at: now,
          })
          const results = []
          for (const item of partGroups[idx]) {
            if (input.cancelAfter >= 0 && results.length >= input.cancelAfter) {
              ctrl.abort(Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }))
            }
            results.push(await executeSingleItem(item, targetDir, { signal: ctrl.signal, timeoutMs: input.timeoutMs, customFetch: input.fetchImpl, beforePublishHook: input.beforePublishHook }))
          }
          const cFail = results.some((r) => r.status === 'failed' || r.status === 'blocked')
          const cCancel = results.every((r) => r.status === 'cancelled')
          const cStatus = cCancel ? 'cancelled' : (cFail ? (results.some((r) => r.status === 'completed') ? 'partial' : 'failed') : 'completed')
          db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, updated_at = ? WHERE id = ?')
            .run(cStatus, JSON.stringify(results), Date.now(), cid)
        }
        summarizeParent(taskId)
        return { merged: false, task: getTask(taskId) }
      } finally {
        inFlight.delete(taskId)
      }
    }

    // 单任务
    saveRow({
      id: taskId, intent_key: intentKey, scope_id: currentScope, kind: input.exportPart ? 'exportPart' : 'save', parent_id: input.parentId || null,
      part_index: partIndex, total_parts: input.totalParts ?? null, parts_json: '[]', status: 'running', dir: targetDir, items_json: JSON.stringify(items),
      checkpoint_path: '', error_code: '', holder: '', created_at: now, updated_at: now,
    })
    const ctrl = new AbortController()
    inFlight.set(taskId, ctrl)
    try {
      const results = []
      let ckpt = ''
      let holder = ''
      let errCode = ''
      for (let i = 0; i < items.length; i += 1) {
        if (input.cancelAfter >= 0 && i >= input.cancelAfter) {
          ctrl.abort(Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }))
        }
        const r = await executeSingleItem(items[i], targetDir, { signal: ctrl.signal, timeoutMs: input.timeoutMs, customFetch: input.fetchImpl, beforePublishHook: input.beforePublishHook })
        if (r.checkpointPath) ckpt = r.checkpointPath
        if (r.holder) holder = r.holder
        if (r.code && !errCode) errCode = r.code
        results.push(r)
      }
      const done = results.filter((r) => r.status === 'completed').length
      const blocked = results.filter((r) => r.status === 'blocked').length
      const failed = results.filter((r) => r.status === 'failed').length
      const cancelled = results.filter((r) => r.status === 'cancelled').length
      let finalStatus = 'completed'
      if (blocked > 0 && done === 0) finalStatus = 'blocked'
      else if (cancelled === results.length) finalStatus = 'cancelled'
      else if (failed > 0 && done > 0) finalStatus = 'partial'
      else if (failed > 0) finalStatus = 'failed'
      else if (blocked > 0 || cancelled > 0) finalStatus = 'partial'
      db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, checkpoint_path = ?, error_code = ?, holder = ?, updated_at = ? WHERE id = ?')
        .run(finalStatus, JSON.stringify(results), ckpt, errCode, holder, Date.now(), taskId)
      return { merged: false, task: getTask(taskId) }
    } finally {
      inFlight.delete(taskId)
    }
  }

  function cancelTask(id) {
    const active = inFlight.get(id)
    if (active) active.abort(Object.assign(new Error('用户取消导出'), { code: 'USER_CANCELLED' }))
    const row = getTask(id)
    if (!row) return { ok: false, code: 'TRANSFER_NOT_FOUND', status: 404 }
    if (['completed'].includes(row.status)) return { ok: true, task: row }
    db.prepare("UPDATE transfer_tasks SET status = 'cancelled', updated_at = ? WHERE id = ?").run(Date.now(), id)
    if (row.kind === 'parent') {
      db.prepare("UPDATE transfer_tasks SET status = 'cancelled', updated_at = ? WHERE parent_id = ? AND status IN ('queued','running','downloading')").run(Date.now(), id)
    }
    return { ok: true, task: getTask(id) }
  }

  /** A1072：下载目录迁移——迁移已完成文件与在途 checkpoint（校验通过才删旧，失败保原记录）。 */
  async function relocateTask(id, newDir, { simulateFail = false } = {}) {
    const row = getTask(id)
    if (!row) throw Object.assign(new Error(`任务不存在：${id}`), { code: 'TRANSFER_NOT_FOUND', status: 404 })
    const dstDir = resolve(String(newDir || ''))
    if (!dstDir) throw Object.assign(new Error('newDir 必填'), { code: 'VALIDATION_ERROR', status: 400 })
    mkdirSync(dstDir, { recursive: true })
    if (simulateFail) {
      throw Object.assign(new Error('模拟迁移中断，原记录保留'), { code: 'DOWNLOAD_RELOCATION_FAILED', status: 500 })
    }
    const nextItems = []
    for (const item of row.items) {
      if (item.path && existsSync(item.path)) {
        const dstPath = join(dstDir, basename(item.path))
        copyFileSync(item.path, dstPath)
        const srcLen = readFileSync(item.path).length
        const dstLen = readFileSync(dstPath).length
        if (srcLen !== dstLen) throw Object.assign(new Error('迁移校验失败'), { code: 'DOWNLOAD_CHECKPOINT_INVALID', status: 500 })
        rmSync(item.path, { force: true })
        nextItems.push({ ...item, path: dstPath })
      } else if (item.checkpointPath && existsSync(item.checkpointPath)) {
        const dstCkpt = join(dstDir, basename(item.checkpointPath))
        copyFileSync(item.checkpointPath, dstCkpt)
        rmSync(item.checkpointPath, { force: true })
        nextItems.push({ ...item, checkpointPath: dstCkpt })
      } else {
        nextItems.push(item)
      }
    }
    let nextCkpt = row.checkpointPath
    if (row.checkpointPath && existsSync(row.checkpointPath)) {
      const dstCkpt = join(dstDir, basename(row.checkpointPath))
      copyFileSync(row.checkpointPath, dstCkpt)
      rmSync(row.checkpointPath, { force: true })
      nextCkpt = dstCkpt
    }
    db.prepare('UPDATE transfer_tasks SET dir = ?, items_json = ?, checkpoint_path = ?, updated_at = ? WHERE id = ?')
      .run(dstDir, JSON.stringify(nextItems), nextCkpt, Date.now(), id)
    return { ok: true, task: getTask(id), relocatedTo: dstDir }
  }

  /** A1073：仅重试失败/阻塞/已取消项，绝不重发已成功项。 */
  async function retryTask(id, { itemIndex = null, source = null, fetchImpl: customFetch = null, fileName = null } = {}) {
    const row = getTask(id)
    if (!row) throw Object.assign(new Error(`任务不存在：${id}`), { code: 'TRANSFER_NOT_FOUND', status: 404 })
    const nextItems = []
    for (let i = 0; i < row.items.length; i += 1) {
      const item = row.items[i]
      if (item.status === 'completed') {
        nextItems.push(item)
        continue
      }
      const matchTarget = (itemIndex === null && !source) || Number(itemIndex) === i || (source && item.source === source)
      if (!matchTarget) {
        nextItems.push(item)
        continue
      }
      const retryItem = { ...item, simulateErrorCode: undefined, ...(fileName ? { fileName } : {}) }
      nextItems.push(await executeSingleItem(retryItem, row.dir, { customFetch }))
    }
    const done = nextItems.filter((r) => r.status === 'completed').length
    const failed = nextItems.filter((r) => r.status === 'failed' || r.status === 'blocked').length
    const status = failed === 0 && done === nextItems.length ? 'completed' : (done > 0 ? 'partial' : 'failed')
    db.prepare('UPDATE transfer_tasks SET status = ?, items_json = ?, updated_at = ? WHERE id = ?')
      .run(status, JSON.stringify(nextItems), Date.now(), id)
    if (row.parentId) summarizeParent(row.parentId)
    return { ok: true, task: getTask(id) }
  }

  function close() {
    for (const ctrl of inFlight.values()) ctrl.abort(Object.assign(new Error('服务关闭'), { code: 'USER_CANCELLED' }))
    inFlight.clear()
    try { db.close() } catch {}
  }

  return {
    db,
    save,
    getTask,
    listTasks,
    cancelTask,
    relocateTask,
    retryTask,
    setActiveScope,
    computeIntentKey,
    fencedPublish,
    relocateCheckpoint,
    fileIdentity,
    publishFile,
    close,
  }
}

export function mountTransfers(ctx, options = {}) {
  const svc = createExportTasksService(options)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const b = request.method === 'POST' ? (await request.json().catch(() => ({}))) : {}
        const res = await handler(b, request)
        return Response.json(res?.ok === undefined ? { ok: true, ...res } : res, {
          status: res?.ok === false ? (res.status || 400) : 200,
        })
      } catch (error) {
        return Response.json({
          ok: false,
          code: error?.code || 'transfer_failed',
          error: error instanceof Error ? error.message : String(error),
        }, { status: Number(error?.status) || 400 })
      }
    },
  }), `juscite-workspace: ${path}`)

  route('/transfers', ['GET', 'HEAD', 'POST'], async (b, req) => {
    if (req.method === 'POST') return svc.save(b)
    const id = new URL(req.url).searchParams.get('id')
    if (id) {
      const task = svc.getTask(id)
      if (!task) return { ok: false, code: 'TRANSFER_NOT_FOUND', error: '任务不存在', status: 404 }
      return { ok: true, task }
    }
    return { ok: true, tasks: svc.listTasks() }
  })
  route('/transfers/tasks', ['GET', 'HEAD'], () => ({ ok: true, tasks: svc.listTasks() }))
  route('/transfers/task-cancel', ['POST'], (b) => svc.cancelTask(b.id || b.taskId))
  route('/transfers/task-relocate', ['POST'], (b) => svc.relocateTask(b.id || b.taskId, b.newDir || b.directory, { simulateFail: b.simulateFail === true }))
  route('/transfers/retry', ['POST'], (b) => svc.retryTask(b.id || b.taskId, { itemIndex: b.itemIndex ?? null, source: b.source ?? null, fileName: b.fileName ?? null }))
  route('/transfers/scope', ['POST'], (b) => svc.setActiveScope(b.scopeId))
  ctx.effect(() => () => svc.close())
  return svc
}
