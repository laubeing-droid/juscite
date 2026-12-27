/** #161/#164: backup jobs on the existing workspace plugin and owned stores. */
import { createSyncHub, createWebDavAdapter, savePreferences } from './backup-sync.js'
import { createMaintenanceService } from './maintenance.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { errorOf } from './infra/backup/config.js'
import { MATERIAL_EXPORT_WORKER, backupRequestOwner, backupStores, collectBackupAssets, runBackupWorker } from './infra/backup/assets.js'
import { readPortableState, runPortableImportApply, runPortableImportPreview, runScopedExport, verifyDeliveryReadable } from './infra/backup/portable.js'

export { sanitizeBackupConfiguration, sanitizeMcpPreferences, readRestoredConfiguration, mergeRestoredConfiguration } from './infra/backup/config.js'
export { backupRequestOwner, backupStores, runBackupWorker, prepareBackupRollback, collectBackupAssets } from './infra/backup/assets.js'

const defaultSchedule = () => ({
  enabled: false, cadence: 'daily', hour: 2, minute: 0, dayOfWeek: 0, retentionCount: 2,
  lastEnqueuedPeriod: null, lastSuccessAt: null, nextRunAt: null, retryAt: null, pendingId: null,
  error: null, cleanupError: false, lastStatus: 'idle',
  timeZoneNote: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local', outputDirectory: null,
})

function isTargetInsideSource(stores, targetDir) {
  const lowerTarget = resolve(targetDir).toLowerCase()
  for (const spec of Object.values(stores || {})) {
    if (!spec || spec.kind !== 'directory' || !spec.path) continue
    const srcBase = resolve(spec.path).toLowerCase()
    if (lowerTarget === srcBase || lowerTarget.startsWith(srcBase + sep)) return { inside: true, source: spec.path }
  }
  return { inside: false, source: null }
}

function scanBackupJobs(ctx, persistDead) {
  if (!existsSync(ctx.stateDir)) return { ok: true, jobs: [] }
  const jobs = []
  for (const name of readdirSync(ctx.stateDir)) {
    if (!/^backup_[a-f0-9-]{36}\.json$/.test(name)) continue
    try {
      const job = JSON.parse(readFileSync(join(ctx.stateDir, name), 'utf8'))
      if (job.status === 'running' && !ctx.live.has(job.id)) {
        job.status = 'interrupted'
        if (persistDead) { job.interruptedAt = job.interruptedAt || new Date().toISOString(); ctx.persist(job) }
      }
      jobs.push(job)
    } catch {}
  }
  jobs.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
  return { ok: true, jobs }
}

function pruneCompletedJobs(ctx, keepCount = 2) {
  const keep = Math.max(1, Math.floor(Number(keepCount) || 2))
  const completed = scanBackupJobs(ctx, true).jobs.filter(j => j.operation === 'export' && j.status === 'completed' && j.target && existsSync(j.target))
  const valid = [], skipped = [], removed = [], errors = []
  for (const job of completed) {
    let okArchive = false
    try { const z = join(job.target, 'Juscite-backup.zip'); okArchive = existsSync(z) && statSync(z).size > 22 } catch {}
    if (!okArchive) { skipped.push({ id: job.id, reason: 'corrupt_or_missing_archive' }); continue }
    valid.push(job)
  }
  for (const old of valid.slice(keep)) {
    try { rmSync(old.target, { recursive: true, force: true }); removed.push(old.id) }
    catch (err) { errors.push({ id: old.id, error: err instanceof Error ? err.message : String(err) }) }
  }
  return { ok: errors.length === 0, keep, preserved: valid.slice(0, keep).map(j => j.id), skipped, removed, errors }
}

function launchWorkerJob(ctx, { id = `backup_${randomUUID()}`, operation, target, extraJob = {}, run, statusOf = () => 'completed', onFinally }) {
  const job = { id, operation, status: 'running', target, ...extraJob, startedAt: new Date().toISOString() }
  ctx.persist(job)
  const holder = { child: null, job, done: null, exited: Promise.resolve() }
  ctx.live.set(id, holder)
  const onChild = child => {
    holder.child = child
    holder.exited = new Promise(resolveExit => child.once('close', resolveExit))
  }
  holder.done = Promise.resolve().then(() => run(job, onChild)).then(
    result => { Object.assign(job, { status: statusOf(result), result }) },
    error => { Object.assign(job, { status: job.status === 'cancelled' ? 'cancelled' : 'failed', error: error.message, code: error.code }) },
  ).finally(() => {
    job.finishedAt = new Date().toISOString()
    ctx.live.delete(id)
    onFinally?.(job)
    ctx.persist(job)
  })
  return { id, target }
}

function startCoreJob(ctx, operation, params, owner) {
  if (ctx.live.size) throw errorOf('backup_busy', '已有备份或校验作业正在运行，请等待完成。', 409)
  const defaultDocDir = params.outputDirectory || ctx.documentsDir || process.env.JUSCITE_DOCUMENTS_DIR || join(homedir(), 'Documents')
  if (operation === 'export') {
    const nested = isTargetInsideSource(ctx.stores, resolve(defaultDocDir))
    if (nested.inside) throw errorOf('backup_target_inside_source', `备份输出目录不能位于受备份源目录（${nested.source}）之内，防止递归自嵌套。`, 400)
  }
  const id = `backup_${randomUUID()}`
  const target = operation === 'export'
    ? join(resolve(defaultDocDir), `Juscite-backup-${new Date().toISOString().replace(/[:.]/g, '-')}-${id.slice(-8)}`)
    : join(ctx.stateDir, id + '-restore')
  const request = operation === 'export'
    ? { operation, stores: ctx.stores, target }
    : { operation: 'prepare', stores: ctx.stores, staging: target, archive: params.archivePath, mode: params.mode }
  launchWorkerJob(ctx, {
    id, operation, target,
    run: async (job, onChild) => {
      request.stores = await ctx.captureStores(params.shellSettingsSnapshot, owner, params.mcpSettingsSnapshot)
      if (operation === 'prepare' && !request.stores['shell-settings']) request.stores['shell-settings'] = { kind: 'configuration', restoreKey: 'shell-settings', value: {} }
      if (job.status === 'cancelled') throw errorOf('backup_cancelled', '备份作业已取消。')
      return runBackupWorker(request, { python: ctx.python, onChild })
    },
    onFinally: () => rmSync(join(target, 'Juscite-backup.zip.part'), { force: true }),
  })
  return { ok: true, job: id, target }
}

function startMaterialExport(ctx, selection = {}, allowPartial = false) {
  const items = Array.isArray(selection) ? selection : (Array.isArray(selection?.items) ? selection.items : [])
  const partial = typeof selection === 'object' && selection !== null && !Array.isArray(selection) ? Boolean(selection.allowPartial ?? allowPartial) : Boolean(allowPartial)
  const archiveName = (selection && !Array.isArray(selection) && selection.archiveName) || `materials-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const id = `backup_${randomUUID()}`
  const outDir = join(ctx.exportsDir, id)
  mkdirSync(outDir, { recursive: true })
  launchWorkerJob(ctx, {
    id, operation: 'material-export', target: outDir, extraJob: { allowPartial: partial },
    run: async (job, onChild) => {
      if (job.status === 'cancelled') throw errorOf('backup_cancelled', '材料导出已取消。')
      return runBackupWorker({ operation: 'material-export', items, outDir, archiveName, allowPartial: partial }, { python: ctx.python, scriptPath: MATERIAL_EXPORT_WORKER, onChild })
    },
    statusOf: result => (result.status === 'PARTIAL' ? 'PARTIAL' : 'completed'),
    onFinally: job => {
      if (job.status !== 'completed' && job.status !== 'PARTIAL') {
        try { for (const entry of readdirSync(outDir)) if (entry.endsWith('.part')) rmSync(join(outDir, entry), { force: true }) } catch {}
      }
    },
  })
  return { ok: true, job: id, target: outDir, allowPartial: partial }
}

function startPortableExport(ctx, params = {}) {
  const id = `backup_${randomUUID()}`
  const outDir = params.outDir && isAbsolute(params.outDir) ? params.outDir : join(ctx.exportsDir, id)
  mkdirSync(outDir, { recursive: true })
  launchWorkerJob(ctx, {
    id, operation: 'portable-export', target: outDir,
    run: (_job, onChild) => runBackupWorker({
      operation: 'portable-export', scope: params.scope || { cases: true, documents: true, knowledge: true, conversations: true },
      outDir, archiveName: params.archiveName || `portable-v3-${id.slice(-8)}`,
      entities: params.entities || [], relations: params.relations || [], folders: params.folders || [],
      pathTree: params.pathTree || [], structuralSets: params.structuralSets || [], conversations: params.conversations || [],
      actionTrail: params.actionTrail || [], agentConfig: params.agentConfig || {}, sidecar: params.sidecar || {},
    }, { python: ctx.python, onChild }),
  })
  return { ok: true, job: id, target: outDir }
}

function buildServiceContext({ dataDir, documentsDir, python, stores, manifestPath, requestOwner, portableOwners }) {
  const stateDir = join(dataDir, 'backup-jobs')
  const live = new Map()
  const pathOf = id => {
    if (!/^backup_[a-f0-9-]{36}$/.test(id)) throw errorOf('invalid_request', '备份作业编号无效。')
    return join(stateDir, id + '.json')
  }
  const persist = job => { mkdirSync(stateDir, { recursive: true }); writeFileSync(pathOf(job.id), JSON.stringify(job), { encoding: 'utf8', mode: 0o600 }) }
  const status = id => {
    const p = pathOf(id)
    if (!existsSync(p)) throw errorOf('backup_job_not_found', '未找到此备份作业。', 404)
    const job = JSON.parse(readFileSync(p, 'utf8'))
    if (job.status === 'running' && !live.has(id)) job.status = 'interrupted'
    return { ok: true, job }
  }
  const captureStores = (shellSettingsSnapshot, owner = requestOwner, mcpSettingsSnapshot) => (manifestPath || process.env.JUSCITE_PLUGINS_MANIFEST)
    ? collectBackupAssets({ dataDir, manifestPath, shellSettingsSnapshot, mcpSettingsSnapshot, requestOwner: owner, baseStores: stores })
    : Promise.resolve(stores)
  return {
    dataDir, documentsDir, python, stores, stateDir, live, portableOwners, persist, status, captureStores,
    rollbackDirectory: join(dataDir, 'rollback-points'),
    exportsDir: join(dataDir, 'material-exports'),
    portableStatePath: join(dataDir, 'portable-state.json'),
    exitFile: join(stateDir, 'exit.json'),
    scheduleFile: join(stateDir, 'backup-schedules.json'),
  }
}

async function waitForLiveIdle(live, timeoutMs = 30000) {
  let timer
  try {
    return await Promise.race([
      Promise.all([...live.values()].map(h => h.done)).then(() => ({ waited: true })),
      new Promise(r => { timer = setTimeout(() => r({ waited: false }), timeoutMs) }),
    ])
  } finally { clearTimeout(timer) }
}

function listRollbackPoints(rollbackDirectory) {
  const items = existsSync(rollbackDirectory)
    ? readdirSync(rollbackDirectory).filter(n => /^rollback-\d+-[a-f0-9]{8}$/.test(n)).map(n => join(rollbackDirectory, n, 'Juscite-backup.zip')).filter(existsSync).sort().reverse()
    : []
  return { ok: true, directory: rollbackDirectory, keep: 3, items }
}

function cancelBackupJob(ctx, id) {
  const holder = ctx.live.get(id)
  if (!holder) throw errorOf('backup_job_not_running', '此作业已结束或已中断。', 409)
  holder.job.status = 'cancelled'
  holder.child?.kill()
  ctx.persist(holder.job)
  return { ok: true }
}

export function createBackupService({ dataDir, documentsDir, python, stores = backupStores(dataDir), manifestPath, requestOwner, cleanup = null, portableOwners = null }) {
  const ctx = buildServiceContext({ dataDir, documentsDir, python, stores, manifestPath, requestOwner, portableOwners })
  const settings = () => existsSync(ctx.exitFile) ? JSON.parse(readFileSync(ctx.exitFile, 'utf8')) : { enabled: false }
  const saveExit = value => { mkdirSync(ctx.stateDir, { recursive: true }); savePreferences(ctx.exitFile, value); return value }
  const getSchedule = () => {
    if (!existsSync(ctx.scheduleFile)) return defaultSchedule()
    try { return { ...defaultSchedule(), ...JSON.parse(readFileSync(ctx.scheduleFile, 'utf8')) } } catch { return { ...defaultSchedule(), error: 'schedule_corrupt' } }
  }
  const saveSchedule = (patch = {}) => { mkdirSync(ctx.stateDir, { recursive: true }); const next = { ...getSchedule(), ...patch }; savePreferences(ctx.scheduleFile, next); return next }
  const cancel = id => cancelBackupJob(ctx, id)
  return {
    stores, getSchedule, saveSchedule, captureStores: ctx.captureStores, rollbackDirectory: ctx.rollbackDirectory, stateDir: ctx.stateDir, settings, status: ctx.status, cancel,
    isTargetInsideSource: targetDir => isTargetInsideSource(stores, targetDir),
    history: () => scanBackupJobs(ctx, true),
    listJobs: () => scanBackupJobs(ctx, false),
    pruneCompleted: keepCount => pruneCompletedJobs(ctx, keepCount),
    get exitEnabled() { return settings().enabled === true },
    enableExitBackup(enabled, dir = settings().dir) {
      if (typeof enabled !== 'boolean' || enabled && (!isAbsolute(dir || '') || !statSync(dir).isDirectory())) throw errorOf('invalid_request', '请选择备份目录。')
      return saveExit({ ...settings(), enabled, dir: enabled ? realpathSync(dir) : undefined })
    },
    recordExit(result) { saveExit({ ...settings(), last: { ...result, at: new Date().toISOString() } }); return result },
    current: () => ctx.live.values().next().value?.job,
    waitForIdle: timeoutMs => waitForLiveIdle(ctx.live, timeoutMs),
    exportMaterials: (selection, allowPartial) => startMaterialExport(ctx, selection, allowPartial),
    portableExport: params => startPortableExport(ctx, params),
    portableImportPreview: zipPath => runPortableImportPreview(ctx, zipPath),
    portableImportApply: (jobId, opts) => runPortableImportApply(ctx, jobId, opts),
    portableState: () => readPortableState(ctx.portableStatePath),
    cleanupPreview(domains) { if (typeof cleanup?.preview !== 'function') throw errorOf('cleanup_unavailable', '数据清理服务未接线。', 503); return cleanup.preview(domains) },
    cleanupExecute(params = {}) { if (typeof cleanup?.execute !== 'function') throw errorOf('cleanup_unavailable', '数据清理服务未接线。', 503); return cleanup.execute(params) },
    scopedExport: (params, owner) => runScopedExport(ctx, params, owner),
    verifyDeliveryReadable: (id, actor) => verifyDeliveryReadable(ctx.stateDir, id, actor),
    export(params = {}, owner) {
      if (params.outputDirectory !== undefined && (typeof params.outputDirectory !== 'string' || !isAbsolute(params.outputDirectory))) throw errorOf('invalid_request', '备份输出目录须使用绝对路径。')
      return startCoreJob(ctx, 'export', params, owner)
    },
    prepare(params, owner) {
      if (!params || typeof params.archivePath !== 'string' || !isAbsolute(params.archivePath) || !existsSync(params.archivePath)) throw errorOf('invalid_request', '请选择存在的备份归档文件。')
      if (!['merge', 'replace'].includes(params.mode)) throw errorOf('invalid_request', '请选择合并或整库恢复模式。')
      return startCoreJob(ctx, 'prepare', params, owner)
    },
    rollbacks: () => listRollbackPoints(ctx.rollbackDirectory),
    async dispose() { const pending = [...ctx.live.values()]; for (const [id] of ctx.live) cancel(id); for (const h of pending) { await h.done; await h.exited } },
  }
}

const exiting = new WeakMap()
export async function runExitBackup(service, { authorized = false, timeoutMs = 30000, owner, ...snapshots } = {}) {
  if (!authorized || !service.exitEnabled) return { triggered: false }
  if (exiting.has(service)) return exiting.get(service)
  const run = async () => {
    const previous = service.current()
    let id = previous?.id
    try {
      const dir = service.settings().dir
      if (!previous) {
        if (!dir || realpathSync(dir) !== dir || !statSync(dir).isDirectory()) throw errorOf('backup_directory_missing', '备份目录不可用')
        id = service.export({ ...snapshots, outputDirectory: dir }, owner).job
      }
      const { waited } = await service.waitForIdle(timeoutMs)
      if (!waited && !previous && service.current()?.id === id) service.cancel(id)
      const { job } = service.status(id)
      const completed = waited && job.operation === 'export' && job.status === 'completed'
      return service.recordExit({ triggered: !previous, reused: !!previous, completed, job: id, error: completed ? undefined : !waited ? 'backup_exit_timeout' : job.code || 'backup_exit_incomplete' })
    } catch (error) { return service.recordExit({ triggered: !previous, completed: false, error: error.code || 'backup_exit_failed' }) }
  }
  const pending = run()
  exiting.set(service, pending)
  try { return await pending } finally { exiting.delete(service) }
}

function registerBackupEndpoint(ctx, getService, options, { path, tag, methods, handler, restricted = false, okStatus = () => 200, richError = true }) {
  ctx.effect(() => ctx.connection.fetch.register({
    path, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        if (restricted) {
          const identity = await options.access?.authorizeRequest(request)
          if (!identity?.ok || !identity.authenticated || !identity.localOwner) throw errorOf('backup_login_required', '请使用本机所有者登录。', 403)
        }
        const result = await handler(getService(), request)
        return Response.json(result, { status: okStatus(result) })
      } catch (error) {
        const body = richError
          ? { ok: false, error: error.message, code: error.code || 'invalid_request', retryable: false, action: 'check_request' }
          : { ok: false, error: error.message, code: error.code || 'invalid_request' }
        return Response.json(body, { status: error.status || 400 })
      }
    },
  }), tag)
}

export function mountBackupRoutes(ctx, options = {}) {
  let service, sync
  const getService = () => service ??= createBackupService({ dataDir: process.env.JUSCITE_DATA_DIR, ...options })
  const getSync = () => {
    const s = getService()
    mkdirSync(s.stateDir, { recursive: true })
    return sync ??= createSyncHub({ dir: s.stateDir, keychain: ctx.keychain, getArchive: id => s.status(id).job, adapter: createWebDavAdapter({ fetch: options.fetchExternal }) })
  }
  const maintenance = createMaintenanceService({ dataDir: process.env.JUSCITE_DATA_DIR, busy: options.busy })
  ctx.effect(() => async () => { await sync?.run('cancel'); await service?.dispose() })
  const route = (suffix, methods, handler, restricted = false) => registerBackupEndpoint(ctx, getService, options, {
    path: `/api/juscite-workspace/${suffix.startsWith('maintenance') ? '' : 'backup/'}${suffix}`, tag: `juscite-workspace: backup/${suffix}`,
    methods, handler, restricted, okStatus: () => (['export', 'prepare'].includes(suffix) ? 202 : 200),
  })
  const direct = (absSuffix, methods, handler, defaultStatus = 200) => registerBackupEndpoint(ctx, getService, options, {
    path: `/api/juscite-workspace/${absSuffix}`, tag: `juscite-workspace: ${absSuffix}`,
    methods, handler, richError: false, okStatus: r => (r?.ok === false ? (r.statusCode || 400) : defaultStatus),
  })
  route('export', ['POST'], async (s, r) => s.export(await r.json(), backupRequestOwner(r)))
  route('scoped-export', ['POST'], async (s, r) => s.scopedExport(await r.json(), backupRequestOwner(r)))
  route('prepare', ['POST'], async (s, r) => s.prepare(await r.json(), backupRequestOwner(r)))
  route('status', ['GET', 'HEAD'], (s, r) => s.status(new URL(r.url).searchParams.get('job') || ''))
  route('cancel', ['POST'], async (s, r) => s.cancel((await r.json()).job))
  route('rollback', ['GET', 'HEAD'], s => s.rollbacks())
  route('schedule', ['GET', 'HEAD', 'POST'], async (s, r) => ({ ok: true, schedule: r.method === 'POST' ? s.saveSchedule(await r.json()) : s.getSchedule() }))
  route('history', ['GET', 'HEAD'], s => s.history())
  route('exit-config', ['GET', 'POST'], async (s, r) => { if (r.method === 'POST') { const { enabled, dir } = await r.json(); s.enableExitBackup(enabled, dir) } return { ok: true, ...s.settings() } }, true)
  route('exit', ['POST'], async (s, r) => { const { shellSettingsSnapshot, mcpSettingsSnapshot } = await r.json(); return { ok: true, ...await runExitBackup(s, { authorized: true, timeoutMs: 27500, owner: backupRequestOwner(r), shellSettingsSnapshot, mcpSettingsSnapshot }) } }, true)
  route('sync/config', ['GET', 'POST'], async (_, r) => r.method === 'GET' ? getSync().status() : getSync().run('config', await r.json()), true)
  for (const action of ['list', 'upload', 'download', 'cancel']) route('sync/' + action, ['POST'], async (_, r) => getSync().run(action, await r.json()), true)
  route('maintenance', ['GET'], () => maintenance.getDiskUsage(), true)
  route('maintenance/clean', ['POST'], async (_, r) => maintenance.cleanCache((await r.json()).id), true)
  direct('export/materials', ['POST'], async (s, r) => s.exportMaterials(await r.json()), 202)
  direct('export/portable', ['POST'], async (s, r) => s.portableExport(await r.json()), 202)
  direct('import/portable/prepare', ['POST'], async (s, r) => s.portableImportPreview(await r.json()), 200)
  direct('import/portable/apply', ['POST'], async (s, r) => s.portableImportApply(await r.json()), 200)
  direct('cleanup/preview', ['POST'], async (s, r) => s.cleanupPreview((await r.json().catch(() => ({}))).domains), 200)
  direct('cleanup/execute', ['POST'], async (s, r) => s.cleanupExecute(await r.json()), 200)
  direct('jobs', ['GET', 'HEAD'], (s, r) => { const id = new URL(r.url).searchParams.get('id') || new URL(r.url).searchParams.get('job') || ''; return id ? s.status(id) : s.listJobs() }, 200)
}
