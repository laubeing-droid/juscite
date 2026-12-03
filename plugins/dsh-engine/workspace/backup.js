/** #161/#164: backup jobs on the existing workspace plugin and owned stores. */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const WORKER = fileURLToPath(new URL('./backup-worker.py', import.meta.url))
const errorOf = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

const credentialField = name => /(?:apikey|password|passwd|secret|token|authorization|credential|credentials|cookie|cookies|privatekey|keychain)$/i.test(name.replace(/[^a-z0-9]/gi, ''))

/** Only configuration values use this filter; business document text is not rewritten. */
export function sanitizeBackupConfiguration(value) {
  if (Array.isArray(value)) return value.map(sanitizeBackupConfiguration)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !credentialField(key)).map(([key, item]) => [key, sanitizeBackupConfiguration(item)]))
  if (typeof value === 'string' && /^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      url.username = ''; url.password = ''
      for (const key of [...url.searchParams.keys()]) if (credentialField(key)) url.searchParams.delete(key)
      return url.toString()
    } catch { return value }
  }
  return value
}

/** Called by the shell before applying returned public configuration through its owners. */
export function readRestoredConfiguration(item) {
  return { restoreKey: item.restoreKey, mode: item.mode,
    value: sanitizeBackupConfiguration(JSON.parse(readFileSync(item.path, 'utf8'))) }
}

/** Read active owner projections; manifest location is injected by the assembly owner. */
export async function collectBackupAssets({ dataDir, manifestPath = process.env.JUSCITE_PLUGINS_MANIFEST,
  shellSettingsSnapshot, requestOwner, baseStores = backupStores(dataDir) }) {
  if (!manifestPath || !isAbsolute(manifestPath) || !existsSync(manifestPath)) {
    throw errorOf('backup_manifest_authority_missing', '未取得当前插件清单位置，不能完整备份用户资产。', 503)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const stores = { ...baseStores,
    'plugin-configuration': { kind: 'configuration', restoreKey: 'plugins', value: sanitizeBackupConfiguration(manifest) } }
  if (shellSettingsSnapshot !== undefined) stores['shell-settings'] = {
    kind: 'configuration', restoreKey: 'shell-settings', value: sanitizeBackupConfiguration(shellSettingsSnapshot),
  }
  const readOwner = requestOwner || (async path => {
    const base = new URL(process.env.JUSCITE_RUNTIME_URL || '')
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
      throw errorOf('backup_owner_unavailable', '备份存储权威必须来自本机运行时。', 503)
    }
    const response = await fetch(new URL('/v1/dsh/plugin-api' + path, base), {
      headers: process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN } : {},
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw errorOf('backup_owner_unavailable', '用户资产的存储权威尚未就绪，请稍后重试。', 503)
    return response.json()
  })
  const enabled = new Set((manifest.plugins || []).filter(row => row.disabled !== true).map(row => basename(row.source.replaceAll('\\', '/'))))
  if (enabled.has('skills')) {
    const scope = await readOwner('/api/juscite-skills-catalog/backup-scope')
    if (scope.ok !== true || !scope.directories || !['user', 'custom', 'trash'].every(key => typeof scope.directories[key] === 'string')) {
      throw errorOf('backup_owner_unavailable', '技能存储权威尚未提供完整位置。', 503)
    }
    for (const [name, path] of Object.entries(scope.directories || {})) {
      if (typeof path !== 'string' || !isAbsolute(path)) throw errorOf('backup_owner_unavailable', '技能存储位置未完整解析。', 503)
      stores['skills-' + name] = { kind: 'directory', path }
    }
  }
  if (enabled.has('knowledge')) {
    const scope = await readOwner('/api/juscite-knowledge/backup-scope')
    if (scope.ok !== true || ![scope.dataDir, scope.dbPath].every(path => typeof path === 'string' && isAbsolute(path))
      || !Array.isArray(scope.credentialTables) || !['knowledge_source_credential', 'llm_binding'].every(name => scope.credentialTables.includes(name))
      || !Array.isArray(scope.privateDirectories) || !scope.privateDirectories.length || !Array.isArray(scope.nestedDatabaseNames)) {
      throw errorOf('backup_owner_unavailable', '知识库存储位置未完整解析。', 503)
    }
    const exclude = [scope.dbPath, ...(scope.privateDirectories || [])].map(path => relative(scope.dataDir, path))
      .filter(path => path && !path.startsWith('..') && !isAbsolute(path)).map(path => path.replaceAll('\\', '/'))
    stores['knowledge-db'] = { kind: 'database', path: scope.dbPath, ownerPid: scope.pid,
      credentialTables: scope.credentialTables }
    stores['knowledge-files'] = { kind: 'directory', path: scope.dataDir, ownerPid: scope.pid,
      exclude, excludePrefixes: ['.ks-ready-'], nestedDatabaseNames: scope.nestedDatabaseNames, knowledgeWikiFiles: true }
  }
  return stores
}

/** Fixed ownership map, not an archive-controlled filesystem target map. */
export function backupStores(dataDir, env = process.env) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) {
    throw errorOf('backup_data_root_missing', '未取得工作台数据根，不能开始备份。', 503)
  }
  const modulePath = (name) => join(dataDir, 'modules', name)
  const database = path => ({ path, kind: 'database' })
  const directory = path => ({ path, kind: 'directory' })
  const dshHome = env.DSH_HOME || join(homedir(), '.dsh')
  return {
    'session-db': database(join(dataDir, 'juscite.db')),
    'cases-db': database(env.JUSCITE_CASES_REGISTRY_DB || modulePath('juscite.cases.registry.db')),
    'clients-db': database(env.JUSCITE_CLIENTS_BOOK_DB || modulePath('juscite.clients.book.db')),
    'evidence-db': database(env.JUSCITE_EVIDENCE_DB || modulePath('juscite.evidence.board.db')),
    'tasks-db': database(env.JUSCITE_TASKS_BOARD_DB || modulePath('juscite.tasks.board.db')),
    'schedule-db': database(env.JUSCITE_SCHEDULE_BOARD_DB || modulePath('juscite.schedule.board.db')),
    'documents-db': database(env.JUSCITE_DOCUMENTS_SHELF_DB || modulePath('juscite.documents.shelf.db')),
    'audit-db': database(modulePath('juscite.audit.ledger.db')),
    'butler-state': { path: join(dataDir, 'dsh-plugins', 'storages', 'butler_state.json'), kind: 'file' },
    'professional-profile': { path: join(dataDir, 'modules', 'juscite.profile.json'), kind: 'file' },
    'calculations-db': database(env.JUSCITE_CALC_DB || join(dshHome, 'data', 'juscite-calc', 'calc.db')),
    'docs-engine-db': database(env.JUSCITE_DOCS_DB || join(dshHome, 'data', 'juscite-docs', 'docs.db')),
    'cases-engine-db': database(env.JUSCITE_CASES_DB || join(env.JUSCITE_CASES_DIR || join(dshHome, 'data', 'juscite-cases'), 'cases.db')),
    'attachments': directory(join(dataDir, 'attachments')),
    'local-memory': directory(join(dataDir, 'memory')),
    'case-files': directory(env.JUSCITE_CASES_REGISTRY_ROOT || modulePath('juscite.cases.registry')),
    'evidence-files': directory(env.JUSCITE_EVIDENCE_ROOT || modulePath('juscite.evidence.board')),
    'document-files': directory(modulePath('juscite.documents.shelf')),
    'research-files': directory(env.JUSCITE_RESEARCH_DIR || join(dshHome, 'data', 'juscite-research')),
  }
}

/** Reuse the distributed Office Python; development can select its existing launcher. */
function pythonCommand(python) {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { command: shipped, prefix: [] }
  const supplied = python || process.env.JUSCITE_OFFICE_PYTHON || process.env.JUSCITE_PYTHON_LAUNCHER || process.env.JUSCITE_PYTHON
  if (supplied) return { command: supplied, prefix: /(?:^|[\\/])py(?:\.exe)?$/i.test(supplied) ? ['-3'] : [] }
  const marker = `${join('resources', 'app.asar.unpacked')}`
  const at = WORKER.indexOf(marker)
  if (at >= 0 || process.versions.electron) {
    const resources = at >= 0 ? WORKER.slice(0, at) + 'resources' : join(dirname(process.execPath), 'resources')
    const command = join(resources, 'office-runtime', 'python', 'python.exe')
    if (!existsSync(command)) throw errorOf('backup_python_missing', '随包文档运行环境缺失，请修复安装。', 503)
    return { command, prefix: [] }
  }
  return { command: process.platform === 'win32' ? 'py' : 'python3', prefix: process.platform === 'win32' ? ['-3'] : [] }
}

export function runBackupWorker(request, { python, onChild } = {}) {
  const interpreter = pythonCommand(python)
  return new Promise((resolveResult, reject) => {
    const child = spawn(interpreter.command, [...interpreter.prefix, WORKER], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
    })
    onChild?.(child)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-65536) })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-65536) })
    child.on('error', () => reject(errorOf('backup_worker_unavailable', '无法启动本机备份引擎，请检查文档运行环境。', 503)))
    child.stdin.on('error', () => reject(errorOf('backup_worker_unavailable', '无法向本机备份引擎提交作业。', 503)))
    child.on('close', code => {
      let result
      try { result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1)) } catch {
        reject(errorOf('backup_engine_failed', '本机备份引擎未返回有效结果，请重试。', 502))
        return
      }
      if (code !== 0 || result.ok !== true) {
        reject(Object.assign(errorOf(result.code || 'backup_engine_failed', result.error || '本机备份作业失败。', 502), { engineDetail: stderr }))
      } else resolveResult(result)
    })
    child.stdin.end(JSON.stringify(request))
  })
}

export function createBackupService({ dataDir, documentsDir, python, stores = backupStores(dataDir), manifestPath, requestOwner }) {
  const stateDir = join(dataDir, 'backup-jobs')
  const rollbackDirectory = join(dataDir, 'rollback-points')
  const live = new Map()
  const captureStores = shellSettingsSnapshot => (manifestPath || process.env.JUSCITE_PLUGINS_MANIFEST)
    ? collectBackupAssets({ dataDir, manifestPath, shellSettingsSnapshot, requestOwner, baseStores: stores })
    : Promise.resolve(stores)
  const pathOf = id => {
    if (!/^backup_[a-f0-9-]{36}$/.test(id)) throw errorOf('invalid_request', '备份作业编号无效。')
    return join(stateDir, id + '.json')
  }
  const persist = job => {
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(pathOf(job.id), JSON.stringify(job), { encoding: 'utf8', mode: 0o600 })
  }
  const start = (operation, params) => {
    if (live.size) throw errorOf('backup_busy', '已有备份或校验作业正在运行，请等待完成。', 409)
    const id = `backup_${randomUUID()}`
    const target = operation === 'export'
      ? join(resolve(params.outputDirectory || documentsDir || process.env.JUSCITE_DOCUMENTS_DIR || join(homedir(), 'Documents')), `Juscite-backup-${new Date().toISOString().replace(/[:.]/g, '-')}-${id.slice(-8)}`)
      : join(stateDir, id + '-restore')
    const job = { id, operation, status: 'running', target, startedAt: new Date().toISOString() }
    persist(job)
    const holder = { child: null, job }
    live.set(id, holder)
    const request = operation === 'export'
      ? { operation, stores, target }
      : { operation: 'prepare', stores, staging: target, archive: params.archivePath, mode: params.mode }
    Promise.resolve().then(async () => {
      request.stores = await captureStores(params.shellSettingsSnapshot)
      if (job.status === 'cancelled') throw errorOf('backup_cancelled', '备份作业已取消。')
      const result = await runBackupWorker(request, { python, onChild: child => { holder.child = child } })
      return result
    }).then(result => {
      Object.assign(job, { status: 'completed', result })
    }, error => {
      Object.assign(job, { status: job.status === 'cancelled' ? 'cancelled' : 'failed', error: error.message, code: error.code })
    }).finally(() => {
      job.finishedAt = new Date().toISOString()
      live.delete(id)
      rmSync(join(target, 'Juscite-backup.zip.part'), { force: true })
      persist(job)
    })
    return { ok: true, job: id, target }
  }
  return {
    stores,
    captureStores,
    rollbackDirectory,
    export(params = {}) {
      if (params.outputDirectory !== undefined && (typeof params.outputDirectory !== 'string' || !isAbsolute(params.outputDirectory))) {
        throw errorOf('invalid_request', '备份输出目录须使用绝对路径。')
      }
      return start('export', params)
    },
    prepare(params) {
      if (!params || typeof params.archivePath !== 'string' || !isAbsolute(params.archivePath) || !existsSync(params.archivePath)) {
        throw errorOf('invalid_request', '请选择存在的备份归档文件。')
      }
      if (!['merge', 'replace'].includes(params.mode)) throw errorOf('invalid_request', '请选择合并或整库恢复模式。')
      return start('prepare', params)
    },
    status(id) {
      const path = pathOf(id)
      if (!existsSync(path)) throw errorOf('backup_job_not_found', '未找到此备份作业。', 404)
      const job = JSON.parse(readFileSync(path, 'utf8'))
      if (job.status === 'running' && !live.has(id)) job.status = 'interrupted'
      return { ok: true, job }
    },
    cancel(id) {
      const holder = live.get(id)
      if (!holder) throw errorOf('backup_job_not_running', '此作业已结束或已中断。', 409)
      holder.job.status = 'cancelled'
      holder.child?.kill()
      persist(holder.job)
      return { ok: true }
    },
    rollbacks() {
      const items = existsSync(rollbackDirectory)
        ? readdirSync(rollbackDirectory).filter(name => /^rollback-\d+-[a-f0-9]{8}$/.test(name))
          .map(name => join(rollbackDirectory, name, 'Juscite-backup.zip')).filter(existsSync).sort().reverse()
        : []
      return { ok: true, directory: rollbackDirectory, keep: 3, items }
    },
    dispose() {
      for (const [id] of live) this.cancel(id)
    },
  }
}

export function mountBackupRoutes(ctx, options = {}) {
  let service
  const getService = () => service ??= createBackupService({ dataDir: process.env.JUSCITE_DATA_DIR, ...options })
  ctx.effect(() => () => service?.dispose())
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/backup/${suffix}`, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        const result = await handler(getService(), request)
        return Response.json(result, { status: ['export', 'prepare'].includes(suffix) ? 202 : 200 })
      } catch (error) {
        return Response.json({ ok: false, error: error.message, code: error.code || 'invalid_request', retryable: false, action: 'check_request' },
          { status: error.status || 400 })
      }
    },
  }), `juscite-workspace: backup/${suffix}`)
  route('export', ['POST'], async (s, r) => s.export(await r.json()))
  route('prepare', ['POST'], async (s, r) => s.prepare(await r.json()))
  route('status', ['GET', 'HEAD'], (s, r) => s.status(new URL(r.url).searchParams.get('job') || ''))
  route('cancel', ['POST'], async (s, r) => s.cancel((await r.json()).job))
  route('rollback', ['GET', 'HEAD'], s => s.rollbacks())
}
