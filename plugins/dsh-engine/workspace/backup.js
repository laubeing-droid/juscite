/** #161/#164: backup jobs on the existing workspace plugin and owned stores. */
import { createSyncHub, createWebDavAdapter, savePreferences } from './backup-sync.js'
import { createMaintenanceService } from './maintenance.js'
import { statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const WORKER = fileURLToPath(new URL('./backup-worker.py', import.meta.url))
const MATERIAL_EXPORT_WORKER = fileURLToPath(new URL('./material-export.py', import.meta.url))
const errorOf = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

const credentialField = name => /(?:apikey|password|passwd|secret|token|authorization|credential|credentials|cookie|cookies|privatekey|keychain)$/i.test(name.replace(/[^a-z0-9]/gi, ''))

/** Only configuration values use this filter; business document text is not rewritten. */
export function sanitizeBackupConfiguration(value) {
  if (Array.isArray(value)) return value.map(sanitizeBackupConfiguration)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !credentialField(key) && !projectionFields.has(key)).map(([key, item]) => [key, sanitizeBackupConfiguration(item)]))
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

/** Closed MCP preferences: no credentials, executable arguments, addresses,
 * workspace authority or activation state may enter an archive. */
export function sanitizeMcpPreferences(value = {}) {
  const search = {}, input = value.search || {}
  if (typeof input.enabled === 'boolean') search.enabled = input.enabled
  if (['direct', 'search', 'auto'].includes(input.mode)) search.mode = input.mode
  for (const key of ['autoThresholdToolCount', 'topKDefault', 'topKMax', 'minScore']) {
    if (typeof input[key] === 'number' && Number.isFinite(input[key]) && input[key] >= 0) search[key] = input[key]
  }
  if (input.bm25 && typeof input.bm25 === 'object') {
    search.bm25 = Object.fromEntries(['k1', 'b'].filter(key => typeof input.bm25[key] === 'number'
      && Number.isFinite(input.bm25[key]) && input.bm25[key] >= 0).map(key => [key, input.bm25[key]]))
  }
  const servers = {}
  for (const [id, server] of Object.entries(value.servers || {})) {
    if (!server || typeof server !== 'object' || Array.isArray(server)) continue
    const row = {}
    if (typeof server.timeoutMs === 'number' && Number.isFinite(server.timeoutMs) && server.timeoutMs > 0) row.timeoutMs = server.timeoutMs
    if (typeof server.prewarm === 'boolean') row.prewarm = server.prewarm
    Object.defineProperty(servers, id, { value: row, enumerable: true, configurable: true, writable: true })
  }
  return { search, servers, ...(['pkulaw', 'wk'].includes(value.primaryLegalSource) ? { primaryLegalSource: value.primaryLegalSource } : {}) }
}

/** Called by the shell before applying returned public configuration through its owners. */
export function readRestoredConfiguration(item) {
  return { restoreKey: item.restoreKey, mode: item.mode,
    value: sanitizeBackupConfiguration(JSON.parse(readFileSync(item.path, 'utf8'))) }
}

/** Captured request credentials live only in this callback, never in a job or archive. */
export function backupRequestOwner(request) {
  const cookie = request?.headers.get('cookie') || ''
  const bearer = process.env.JUSCITE_RUNTIME_TOKEN || ''
  const base = new URL(process.env.JUSCITE_RUNTIME_URL || request?.url || '')
  if (base.protocol !== 'http:' || base.username || base.password || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
    throw errorOf('backup_owner_unavailable', '备份存储权威必须来自本机运行时。', 503)
  }
  return async path => {
    let response
    try {
      response = await fetch(new URL('/v1/dsh/plugin-api' + path, base), {
        headers: { ...(bearer ? { authorization: 'Bearer ' + bearer } : {}), ...(cookie ? { cookie } : {}) },
        redirect: 'error', signal: AbortSignal.timeout(10000),
      })
    } catch { throw errorOf('backup_owner_unavailable', '用户资产的存储权威尚未就绪，请稍后重试。', 503) }
    if (!response.ok) throw errorOf('backup_owner_unavailable', '用户资产的存储权威尚未就绪，请稍后重试。', 503)
    return response.json()
  }
}

// Existing owners' storage/execution/connection authorities must not be rebound by an archive.
const pinnedConfigurationFields = new Set(['source', 'dataDir', 'dbPath', 'sqlitePath', 'binaryPath', 'codexBinaryPath',
  'pythonLauncher', 'nodeExecutable', 'pythonExecutable', 'webRoot', 'packageRoot', 'repoRoot', 'anonymizerRoot', 'vaultDir', 'rulesFile', 'customRoot', 'trashRoot', 'mirrorRoot',
  'workspaceRoot', 'defaultWorkspaceRoot', 'activeWorkspaceRoot', 'workspaces', 'baseUrl', 'endpoint', 'providerId', 'bundledSource', 'installedSource'])
const projectionFields = new Set(['credentialsRedacted', 'credentialStatus', 'accessProtectionConfigured', 'nativeAudit'])
/** Merge public preferences while keeping current credentials and installed identities. */
export function mergeRestoredConfiguration(current, incoming, { restoreKey, mode }) {
  if (!['plugins', 'shell-settings', 'mcp-settings'].includes(restoreKey) || !['merge', 'replace'].includes(mode)) {
    throw errorOf('backup_configuration_invalid', '公共配置恢复类型或模式不受支持。')
  }
  const skipped = []
  if (restoreKey === 'mcp-settings') {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming) || !incoming.servers
      || typeof incoming.servers !== 'object' || Array.isArray(incoming.servers)) throw errorOf('backup_configuration_invalid', 'MCP 公共偏好形态不受支持。')
    const saved = sanitizeMcpPreferences(incoming), value = structuredClone(current)
    const preferences = (local, restored) => {
      const output = { ...local }
      for (const [key, item] of Object.entries(restored)) if (mode === 'replace' || output[key] === undefined) output[key] = structuredClone(item)
      return output
    }
    value.search = preferences(value.search || {}, saved.search)
    if (saved.search.bm25) value.search.bm25 = preferences(current.search?.bm25 || {}, saved.search.bm25)
    for (const [id, row] of Object.entries(saved.servers)) {
      if (!Object.hasOwn(value.servers || {}, id)) skipped.push('mcp.servers:' + id)
      else value.servers[id] = preferences(value.servers[id], row)
    }
    if (saved.primaryLegalSource && (mode === 'replace' || value.primaryLegalSource === undefined)) value.primaryLegalSource = saved.primaryLegalSource
    return { value, skipped }
  }
  const protectedContent = value => value && typeof value === 'object'
    && Object.entries(value).some(([key, item]) => credentialField(key) || pinnedConfigurationFields.has(key) || protectedContent(item))
  const merge = (local, saved, path = '') => {
    if (Array.isArray(saved)) {
      if (Array.isArray(local) && protectedContent(local)) {
        if ([...local, ...saved].every(row => row && typeof row.id === 'string' && row.id.length)) return knownRows(local, saved, 'id', path)
        skipped.push(path)
        return structuredClone(local)
      }
      return mode === 'merge' && local !== undefined ? structuredClone(local) : saved.map(item => merge(undefined, item, path + '[]'))
    }
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const output = local && typeof local === 'object' && !Array.isArray(local) ? structuredClone(local) : {}
      for (const [key, value] of Object.entries(saved)) {
        if (credentialField(key) || pinnedConfigurationFields.has(key) || projectionFields.has(key)
          || restoreKey === 'plugins' && path === 'plugins' && key === 'disabled'
          || ['__proto__', 'constructor', 'prototype'].includes(key)) continue
        if (path === 'provider' && key === 'providers' && Array.isArray(value)) {
          output.providers = knownRows(Array.isArray(output.providers) ? output.providers : [], value, 'id', path + '.providers')
        } else output[key] = merge(output[key], value, path ? path + '.' + key : key)
      }
      return output
    }
    return mode === 'merge' && local !== undefined ? structuredClone(local) : structuredClone(saved)
  }
  const knownRows = (local, saved, identity, path) => {
    if (new Set(local.map(row => row?.[identity])).size !== local.length) throw errorOf('backup_configuration_invalid', '当前公共配置的身份不唯一。')
    const rows = new Map()
    for (const row of saved) {
      const id = row?.[identity]
      if (typeof id !== 'string' || rows.has(id)) throw errorOf('backup_configuration_invalid', '公共配置含缺失或重复的身份。')
      rows.set(id, row)
      if (!local.some(item => item?.[identity] === id)) skipped.push(path + ':' + id)
    }
    return local.map(row => rows.has(row[identity]) ? { ...merge(row, rows.get(row[identity]), path), [identity]: row[identity] } : structuredClone(row))
  }
  const saved = sanitizeBackupConfiguration(incoming)
  let value
  if (restoreKey === 'plugins') {
    if (current?.version !== 1 || saved?.version !== 1 || !Array.isArray(current.plugins) || !Array.isArray(saved.plugins)) {
      throw errorOf('backup_configuration_invalid', '插件清单版本或形态不受支持。')
    }
    const savedPlugins = saved.plugins.map(row => {
      const installed = current.plugins.find(local => local.bundledSource && local.bundledSource === row.bundledSource)
      return installed ? { ...row, source: installed.source } : row
    })
    value = { ...structuredClone(current), plugins: knownRows(current.plugins, savedPlugins, 'source', 'plugins') }
  } else {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw errorOf('backup_configuration_invalid', '设置快照形态不受支持。')
    value = merge(current, saved)
  }
  return { value, skipped }
}

/** Manual rollback uses the SAME apply/configuration/audit path and creates a fresh keep3 point. */
export async function prepareBackupRollback({ stores, path, rollbackDirectory, staging }, options) {
  if (!isAbsolute(path) || path.split(/[\\/]/).includes('..')) throw errorOf('rollback_path_invalid', '回滚点须为无上级目录的绝对路径。')
  const source = realpathSync(path), directory = realpathSync(rollbackDirectory)
  const part = relative(directory, source)
  if (!part || part.startsWith('..') || isAbsolute(part)) throw errorOf('rollback_path_escape', '回滚点必须位于本机回滚目录内。')
  const expected = readFileSync(source.replace(/\.zip$/, '.zip.sha256'), 'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(expected)) throw errorOf('rollback_integrity_failed', '回滚点摘要无效。')
  mkdirSync(dirname(staging), { recursive: true })
  // Pin a private copy: creating the new recovery point may prune this old point.
  const archive = staging + '.archive.zip'
  await copyFile(source, archive)
  try {
    const digest = createHash('sha256')
    for await (const block of createReadStream(archive)) digest.update(block)
    if (digest.digest('hex') !== expected) throw errorOf('rollback_integrity_failed', '回滚点摘要不匹配。')
    const result = await runBackupWorker({ operation: 'prepare', stores, archive, staging, mode: 'replace' }, options)
    return { ...result, release: () => rmSync(archive, { force: true }) }
  } catch (error) { rmSync(archive, { force: true }); throw error }
}

/** Read active owner projections; manifest location is injected by the assembly owner. */
export async function collectBackupAssets({ dataDir, manifestPath = process.env.JUSCITE_PLUGINS_MANIFEST,
  shellSettingsSnapshot, mcpSettingsSnapshot, requestOwner, baseStores = backupStores(dataDir) }) {
  if (!manifestPath || !isAbsolute(manifestPath) || !existsSync(manifestPath)) {
    throw errorOf('backup_manifest_authority_missing', '未取得当前插件清单位置，不能完整备份用户资产。', 503)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const stores = { ...baseStores,
    'plugin-configuration': { kind: 'configuration', restoreKey: 'plugins', value: sanitizeBackupConfiguration(manifest) } }
  if (shellSettingsSnapshot !== undefined) stores['shell-settings'] = {
    kind: 'configuration', restoreKey: 'shell-settings', value: sanitizeBackupConfiguration(shellSettingsSnapshot),
  }
  if (mcpSettingsSnapshot !== undefined) stores['mcp-settings'] = {
    kind: 'configuration', restoreKey: 'mcp-settings', value: sanitizeMcpPreferences(mcpSettingsSnapshot),
  }
  const readOwner = requestOwner || (path => backupRequestOwner()(path))
  const enabled = new Set((manifest.plugins || []).filter(row => row.disabled !== true).map(row => basename(row.source.replaceAll('\\', '/'))))
  if (enabled.has('viz')) {
    const scope = await readOwner('/api/juscite-viz/backup-scope')
    if (scope.ok !== true || typeof scope.artifactsDir !== 'string' || !isAbsolute(scope.artifactsDir)) throw errorOf('backup_owner_unavailable', '图件存储位置尚未完整解析。', 503)
    stores['viz-artifacts'] = { kind: 'directory', path: scope.artifactsDir }
  }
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
  if (enabled.has('workspace')) {
    const scope = await readOwner('/api/juscite-workspace/privacy/backup-scope')
    if (scope.ok !== true || scope.owner !== 'juscite-workspace' || scope.version !== 1) throw errorOf('backup_owner_unavailable', '脱敏自有资产的存储权威尚未就绪。', 503)
    for (const [group, kind, names] of [
      ['databases', 'database', ['privacy-sources', 'privacy-vault']],
      ['directories', 'directory', ['privacy-source-files', 'compliance-tasks']],
    ]) for (const name of names) {
      const spec = scope[group]?.[name]
      if (spec?.kind !== kind || typeof spec.path !== 'string' || !isAbsolute(spec.path)) throw errorOf('backup_owner_unavailable', '脱敏自有资产的位置未完整解析。', 503)
      stores[name] = { kind, path: spec.path }
    }
    const rules = scope.files?.['privacy-global-rules']
    if (rules) {
      if (rules.kind !== 'file' || typeof rules.path !== 'string' || !isAbsolute(rules.path)) throw errorOf('backup_owner_unavailable', '脱敏全局规则位置未完整解析。', 503)
      stores['privacy-global-rules'] = { kind: 'file', path: rules.path }
    }
    // Only the P-owned stores above are collected. Never traverse the independent
    // vault, including when a user located it underneath another backed-up tree.
    const workspace = manifest.plugins.find(row => basename(row.source.replaceAll('\\', '/')) === 'workspace' && row.disabled !== true)
    const privateVault = workspace?.config?.documentReview?.vaultDir
    const excluded = [scope.derivedRules?.path, privateVault, ...(scope.excluded || []).map(row => row.path)]
      .filter(path => typeof path === 'string' && isAbsolute(path))
    for (const spec of Object.values(stores).filter(row => row.kind === 'directory')) for (const path of excluded) {
      const part = relative(spec.path, path)
      if (!part) throw errorOf('backup_scope_conflict', '业务目录与独立脱敏缓存目录重合，请分别设置存储位置。', 409)
      if (!part.startsWith('..') && !isAbsolute(part)) spec.exclude = [...new Set([...(spec.exclude || []), part.replaceAll('\\', '/')])]
    }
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
    'patent-db': database(env.JUSCITE_PATENT_DB || join(dshHome, 'data', 'juscite-patent', 'patent.db')),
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

export function runBackupWorker(request, { python, onChild, scriptPath = WORKER } = {}) {
  const interpreter = pythonCommand(python)
  const inherited = new Set(['systemroot', 'windir', 'temp', 'tmp', 'path', 'pathext', 'localappdata', 'programfiles', 'programfiles(x86)', 'comspec'])
  return new Promise((resolveResult, reject) => {
    const child = spawn(interpreter.command, [...interpreter.prefix, scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => inherited.has(key.toLowerCase()))), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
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

export function createBackupService({ dataDir, documentsDir, python, stores = backupStores(dataDir), manifestPath, requestOwner, cleanup = null, portableOwners = null }) {
  const stateDir = join(dataDir, 'backup-jobs')
  const rollbackDirectory = join(dataDir, 'rollback-points')
  const exportsDir = join(dataDir, 'material-exports')
  const portableStatePath = join(dataDir, 'portable-state.json')
  const live = new Map()
  const readPortableState = () => {
    if (!existsSync(portableStatePath)) return { version: 3, entities: {}, conflicts: [], relations: [], folders: [], pathTree: [], structuralSets: [], conversations: [], actionTrail: [], missing: [], sidecar: {} }
    try { return JSON.parse(readFileSync(portableStatePath, 'utf8')) } catch { return { version: 3, entities: {}, conflicts: [], relations: [], folders: [], pathTree: [], structuralSets: [], conversations: [], actionTrail: [], missing: [], sidecar: {} } }
  }
  const savePortableState = state => {
    mkdirSync(dataDir, { recursive: true })
    const tmp = portableStatePath + '.' + randomUUID() + '.tmp'
    writeFileSync(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, portableStatePath)
    return state
  }
  const exitFile = join(stateDir,'exit.json')
  const scheduleFile = join(stateDir, 'backup-schedules.json')
  const defaultSchedule = () => ({
    enabled: false,
    cadence: 'daily',
    hour: 2,
    minute: 0,
    dayOfWeek: 0,
    retentionCount: 2,
    lastEnqueuedPeriod: null,
    lastSuccessAt: null,
    nextRunAt: null,
    retryAt: null,
    pendingId: null,
    error: null,
    cleanupError: false,
    lastStatus: 'idle',
    timeZoneNote: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
    outputDirectory: null,
  })
  const getSchedule = () => {
    if (!existsSync(scheduleFile)) return defaultSchedule()
    try { return { ...defaultSchedule(), ...JSON.parse(readFileSync(scheduleFile, 'utf8')) } }
    catch { return { ...defaultSchedule(), error: 'schedule_corrupt' } }
  }
  const saveSchedule = (patch = {}) => {
    mkdirSync(stateDir, { recursive: true })
    const next = { ...getSchedule(), ...patch }
    savePreferences(scheduleFile, next)
    return next
  }
  const isTargetInsideSource = (targetDir) => {
    const resolvedTarget = resolve(targetDir)
    const lowerTarget = resolvedTarget.toLowerCase()
    for (const spec of Object.values(stores || {})) {
      if (!spec || spec.kind !== 'directory' || !spec.path) continue
      const srcBase = resolve(spec.path).toLowerCase()
      if (lowerTarget === srcBase || lowerTarget.startsWith(srcBase + sep)) {
        return { inside: true, source: spec.path }
      }
    }
    return { inside: false, source: null }
  }
  const history = () => {
    if (!existsSync(stateDir)) return { ok: true, jobs: [] }
    const jobs = []
    for (const name of readdirSync(stateDir)) {
      if (!/^backup_[a-f0-9-]{36}\.json$/.test(name)) continue
      try {
        const job = JSON.parse(readFileSync(join(stateDir, name), 'utf8'))
        if (job.status === 'running' && !live.has(job.id)) {
          job.status = 'interrupted'
          job.interruptedAt = job.interruptedAt || new Date().toISOString()
          persist(job)
        }
        jobs.push(job)
      } catch { /* skip corrupt job json */ }
    }
    jobs.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
    return { ok: true, jobs }
  }
  const pruneCompleted = (keepCount = 2) => {
    const keep = Math.max(1, Math.floor(Number(keepCount) || 2))
    const completed = history().jobs.filter((j) => j.operation === 'export' && j.status === 'completed' && j.target && existsSync(j.target))
    const valid = []
    const skipped = []
    const removed = []
    const errors = []
    for (const job of completed) {
      const zipPath = join(job.target, 'Juscite-backup.zip')
      let okArchive = false
      try {
        okArchive = existsSync(zipPath) && statSync(zipPath).size > 22
      } catch { okArchive = false }
      if (!okArchive) { skipped.push({ id: job.id, reason: 'corrupt_or_missing_archive' }); continue }
      valid.push(job)
    }
    // Always preserve at least the latest `keep` valid backups
    for (const old of valid.slice(keep)) {
      try {
        rmSync(old.target, { recursive: true, force: true })
        removed.push(old.id)
      } catch (err) {
        errors.push({ id: old.id, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return { ok: errors.length === 0, keep, preserved: valid.slice(0, keep).map((j) => j.id), skipped, removed, errors }
  }
  const settings = () => existsSync(exitFile) ? JSON.parse(readFileSync(exitFile,'utf8')) : {enabled:false}
  const save = value => {
    mkdirSync(stateDir,{recursive:true})
    savePreferences(exitFile,value)
    return value
  }
  const captureStores = (shellSettingsSnapshot, owner = requestOwner, mcpSettingsSnapshot) => (manifestPath || process.env.JUSCITE_PLUGINS_MANIFEST)
    ? collectBackupAssets({ dataDir, manifestPath, shellSettingsSnapshot, mcpSettingsSnapshot, requestOwner: owner, baseStores: stores })
    : Promise.resolve(stores)
  const pathOf = id => {
    if (!/^backup_[a-f0-9-]{36}$/.test(id)) throw errorOf('invalid_request', '备份作业编号无效。')
    return join(stateDir, id + '.json')
  }
  const persist = job => {
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(pathOf(job.id), JSON.stringify(job), { encoding: 'utf8', mode: 0o600 })
  }
  const start = (operation, params, owner) => {
    if (live.size) throw errorOf('backup_busy', '已有备份或校验作业正在运行，请等待完成。', 409)
    if (operation === 'export') {
      const outBase = resolve(params.outputDirectory || documentsDir || process.env.JUSCITE_DOCUMENTS_DIR || join(homedir(), 'Documents'))
      const nested = isTargetInsideSource(outBase)
      if (nested.inside) {
        throw errorOf('backup_target_inside_source', `备份输出目录不能位于受备份源目录（${nested.source}）之内，防止递归自嵌套。`, 400)
      }
    }
    const id = `backup_${randomUUID()}`
    const target = operation === 'export'
      ? join(resolve(params.outputDirectory || documentsDir || process.env.JUSCITE_DOCUMENTS_DIR || join(homedir(), 'Documents')), `Juscite-backup-${new Date().toISOString().replace(/[:.]/g, '-')}-${id.slice(-8)}`)
      : join(stateDir, id + '-restore')
    const job = { id, operation, status: 'running', target, startedAt: new Date().toISOString() }
    persist(job)
    const holder = { child: null, job, done: null, exited: Promise.resolve() }
    live.set(id, holder)
    const request = operation === 'export'
      ? { operation, stores, target }
      : { operation: 'prepare', stores, staging: target, archive: params.archivePath, mode: params.mode }
    holder.done = Promise.resolve().then(async () => {
      request.stores = await captureStores(params.shellSettingsSnapshot, owner, params.mcpSettingsSnapshot)
      // A prepare request may not carry shell preferences. Register its fixed
      // configuration kind for validation only; maintenance captures the actual
      // current shell snapshot before creating any rollback point or writing.
      if (operation === 'prepare' && !request.stores['shell-settings']) request.stores['shell-settings'] = {
        kind: 'configuration', restoreKey: 'shell-settings', value: {},
      }
      if (job.status === 'cancelled') throw errorOf('backup_cancelled', '备份作业已取消。')
      const result = await runBackupWorker(request, { python, onChild: child => {
        holder.child = child
        holder.exited = new Promise(resolveExit => child.once('close', resolveExit))
      } })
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
    getSchedule,
    saveSchedule,
    isTargetInsideSource,
    history,
    pruneCompleted,
    captureStores,
    rollbackDirectory,
    stateDir,
    get exitEnabled() { return settings().enabled === true },
    settings,
    enableExitBackup(enabled,dir = settings().dir) {
      if (typeof enabled !== 'boolean' || enabled && (!isAbsolute(dir || '') || !statSync(dir).isDirectory())) throw errorOf('invalid_request','请选择备份目录。')
      return save({ ...settings(), enabled, dir: enabled ? realpathSync(dir) : undefined })
    },
    recordExit(result) {
      save({ ...settings(), last:{...result,at:new Date().toISOString()} })
      return result
    },
    current: () => live.values().next().value?.job,
    async waitForIdle(timeoutMs=30000) {
      let timer
      try {
        return await Promise.race([
          Promise.all([...live.values()].map(h => h.done)).then(() => ({waited:true})),
          new Promise(resolve => { timer=setTimeout(() => resolve({waited:false}),timeoutMs) }),
        ])
      } finally { clearTimeout(timer) }
    },
    exportMaterials(selection = {}, allowPartial = false) {
      const items = Array.isArray(selection) ? selection : (Array.isArray(selection?.items) ? selection.items : [])
      const partial = typeof selection === 'object' && selection !== null && !Array.isArray(selection)
        ? Boolean(selection.allowPartial ?? allowPartial)
        : Boolean(allowPartial)
      const archiveName = (selection && !Array.isArray(selection) && selection.archiveName) || `materials-${new Date().toISOString().replace(/[:.]/g, '-')}`
      const id = `backup_${randomUUID()}`
      const outDir = join(exportsDir, id)
      mkdirSync(outDir, { recursive: true })
      const job = { id, operation: 'material-export', status: 'running', target: outDir, allowPartial: partial, startedAt: new Date().toISOString() }
      persist(job)
      const holder = { child: null, job, done: null, exited: Promise.resolve() }
      live.set(id, holder)
      holder.done = Promise.resolve().then(async () => {
        if (job.status === 'cancelled') throw errorOf('backup_cancelled', '材料导出已取消。')
        return runBackupWorker({ operation: 'material-export', items, outDir, archiveName, allowPartial: partial }, {
          python,
          scriptPath: MATERIAL_EXPORT_WORKER,
          onChild: child => {
            holder.child = child
            holder.exited = new Promise(resolveExit => child.once('close', resolveExit))
          },
        })
      }).then(result => {
        Object.assign(job, { status: result.status === 'PARTIAL' ? 'PARTIAL' : 'completed', result })
      }, error => {
        Object.assign(job, { status: job.status === 'cancelled' ? 'cancelled' : 'failed', error: error.message, code: error.code })
      }).finally(() => {
        job.finishedAt = new Date().toISOString()
        live.delete(id)
        if (job.status !== 'completed' && job.status !== 'PARTIAL') {
          try {
            for (const entry of readdirSync(outDir)) if (entry.endsWith('.part')) rmSync(join(outDir, entry), { force: true })
          } catch {}
        }
        persist(job)
      })
      return { ok: true, job: id, target: outDir, allowPartial: partial }
    },
    portableExport(params = {}) {
      const id = `backup_${randomUUID()}`
      const outDir = params.outDir && isAbsolute(params.outDir) ? params.outDir : join(exportsDir, id)
      mkdirSync(outDir, { recursive: true })
      const job = { id, operation: 'portable-export', status: 'running', target: outDir, startedAt: new Date().toISOString() }
      persist(job)
      const holder = { child: null, job, done: null, exited: Promise.resolve() }
      live.set(id, holder)
      holder.done = Promise.resolve().then(() => runBackupWorker({
        operation: 'portable-export',
        scope: params.scope || { cases: true, documents: true, knowledge: true, conversations: true },
        outDir,
        archiveName: params.archiveName || `portable-v3-${id.slice(-8)}`,
        entities: params.entities || [],
        relations: params.relations || [],
        folders: params.folders || [],
        pathTree: params.pathTree || [],
        structuralSets: params.structuralSets || [],
        conversations: params.conversations || [],
        actionTrail: params.actionTrail || [],
        agentConfig: params.agentConfig || {},
        sidecar: params.sidecar || {},
      }, {
        python,
        onChild: child => {
          holder.child = child
          holder.exited = new Promise(resolveExit => child.once('close', resolveExit))
        },
      })).then(result => {
        Object.assign(job, { status: 'completed', result })
      }, error => {
        Object.assign(job, { status: job.status === 'cancelled' ? 'cancelled' : 'failed', error: error.message, code: error.code })
      }).finally(() => {
        job.finishedAt = new Date().toISOString()
        live.delete(id)
        persist(job)
      })
      return { ok: true, job: id, target: outDir }
    },
    async portableImportPreview(zipPath) {
      const pathStr = typeof zipPath === 'string' ? zipPath : zipPath?.zipPath
      if (!pathStr || !isAbsolute(pathStr) || !existsSync(pathStr)) {
        throw errorOf('portable_archive_missing', '请选择存在的迁移包 ZIP 文件。', 400)
      }
      const existing = readPortableState().entities
      const result = await runBackupWorker({ operation: 'portable-prepare', zipPath: pathStr, existing }, { python })
      const id = `backup_${randomUUID()}`
      const job = { id, operation: 'portable-prepare', status: 'prepared', zipPath: pathStr, result, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() }
      persist(job)
      return { ok: true, job: id, ...result }
    },
    async portableImportApply(jobId, opts = {}) {
      const targetId = typeof jobId === 'string' ? jobId : jobId?.jobId || jobId?.job
      const failAt = typeof jobId === 'object' && jobId !== null ? (jobId.failAt ?? opts.failAt) : opts.failAt
      const loaded = this.status(targetId).job
      if (loaded.operation !== 'portable-prepare' || !loaded.result?.ok) {
        throw errorOf('portable_plan_invalid', '迁移预览已失效，请重新执行 prepare。', 400)
      }
      const state = readPortableState()
      const preview = loaded.result
      const done = []
      const skipped = []
      const conflicts = []
      const failed = []
      const missing = []
      for (const mapItem of preview.mapping || []) {
        const eid = mapItem.id
        if (failAt && eid === failAt) {
          failed.push({ id: eid, error: 'apply_write_failed' })
          continue
        }
        const sourceEnt = (preview.entities || []).find(e => String(e.id || e.stableId || '') === eid) || mapItem
        if (mapItem.missing) {
          missing.push({ id: eid, revision: mapItem.revision, reason: 'missing_history_bytes' })
        }
        const prev = state.entities[eid]
        if (prev) {
          const sameHash = prev.sha256 && mapItem.sha256 && prev.sha256 === mapItem.sha256
          const sameNoBytes = !prev.sha256 && !mapItem.sha256 && prev.revision === mapItem.revision
          if (sameHash || sameNoBytes) {
            skipped.push({ id: eid, reason: 'idempotent' })
            continue
          }
          const conflictRec = {
            id: eid,
            existingRevision: prev.revision,
            incomingRevision: mapItem.revision,
            existingSha256: prev.sha256 || null,
            incomingSha256: mapItem.sha256 || null,
            conflictRevision: `${mapItem.revision}-conflict`,
            recordedAt: new Date().toISOString(),
          }
          state.conflicts.push(conflictRec)
          conflicts.push(conflictRec)
          continue
        }
        const record = { ...sourceEnt, id: eid, revision: mapItem.revision, sha256: mapItem.sha256 ?? null, missing: Boolean(mapItem.missing), importedAt: new Date().toISOString() }
        if (portableOwners && typeof portableOwners.applyEntity === 'function') {
          try {
            await portableOwners.applyEntity(record)
          } catch (err) {
            failed.push({ id: eid, error: err?.code || 'owner_write_failed', message: err instanceof Error ? err.message : String(err) })
            continue
          }
        }
        state.entities[eid] = record
        done.push(eid)
      }
      // 关系/目录/结构集/对话与只读 action_trail（禁止自动回放）去重并入
      const mergeUnique = (arr, incoming, keyFn) => {
        const seen = new Set(arr.map(keyFn))
        for (const item of incoming || []) {
          const k = keyFn(item)
          if (!seen.has(k)) { arr.push(item); seen.add(k) }
        }
      }
      mergeUnique(state.relations, preview.relations, r => JSON.stringify([r.from || r.sourceId, r.to || r.targetId, r.type || '']))
      mergeUnique(state.folders, preview.folders, f => JSON.stringify(f.id || f.path || f))
      mergeUnique(state.pathTree, preview.pathTree, p => JSON.stringify(p))
      mergeUnique(state.structuralSets, preview.structuralSets, s => JSON.stringify(s.id || s))
      mergeUnique(state.conversations, preview.conversations, c => JSON.stringify(c.id || c))
      mergeUnique(state.actionTrail, (preview.actionTrail || []).map(a => ({ ...a, archiveOnly: true, replayAllowed: false })), a => JSON.stringify(a.id || a))
      state.missing = missing
      state.sidecar = { ...(state.sidecar || {}), ...(preview.sidecar || {}) }
      state.compatMode = preview.compatMode
      state.missingV3Fields = preview.missingV3Fields || []
      savePortableState(state)
      const applyStatus = failed.length > 0 ? 'PARTIAL' : 'completed'
      const result = {
        ok: failed.length === 0,
        status: applyStatus,
        compatMode: preview.compatMode,
        missingV3Fields: preview.missingV3Fields || [],
        done,
        skipped,
        conflicts,
        failed,
        missing,
        replayedActions: 0,
        actionTrailArchiveOnly: (preview.actionTrail || []).length,
      }
      const applyJob = { id: `backup_${randomUUID()}`, operation: 'portable-apply', sourceJob: targetId, status: applyStatus, result, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() }
      persist(applyJob)
      return { ...result, job: applyJob.id }
    },
    portableState() {
      return readPortableState()
    },
    cleanupPreview(domains) {
      if (!cleanup || typeof cleanup.preview !== 'function') throw errorOf('cleanup_unavailable', '数据清理服务未接线。', 503)
      return cleanup.preview(domains)
    },
    cleanupExecute(params = {}) {
      if (!cleanup || typeof cleanup.execute !== 'function') throw errorOf('cleanup_unavailable', '数据清理服务未接线。', 503)
      return cleanup.execute(params)
    },
    async scopedExport(params = {}, owner) {
      // P10-W05 (A0474): selective legal delivery pack (type='legal_delivery'),
      // distinct from recoverable 'system_backup'. Missing or denied items force status='partial'.
      const id = `backup_${randomUUID()}`
      const outDir = params.outDir && isAbsolute(params.outDir) ? params.outDir : join(exportsDir, id)
      mkdirSync(outDir, { recursive: true })
      const scope = params.scope && typeof params.scope === 'object' ? params.scope : {}
      const rawItems = Array.isArray(params.items) ? params.items : []
      const actor = owner ?? params.actor ?? null
      const included = []
      const denied = []
      const missing = []
      const manifestItems = []
      for (const item of rawItems) {
        const itemId = String(item?.id ?? item?.path ?? randomUUID())
        const filePath = item?.path ? String(item.path) : ''
        const base = {
          id: itemId,
          kind: String(item?.kind ?? 'doc'),
          path: filePath,
          revision: item?.revision ?? 1,
          isShared: Boolean(item?.isShared),
          isExternal: Boolean(item?.isExternal),
        }
        if (item?.authorized === false) {
          const entry = { ...base, status: 'denied', reason: String(item?.reason ?? 'permission_denied') }
          denied.push(entry)
          manifestItems.push(entry)
          continue
        }
        if (!filePath || !existsSync(filePath)) {
          const entry = { ...base, status: 'missing', reason: String(item?.reason ?? 'missing_bytes') }
          missing.push(entry)
          manifestItems.push(entry)
          continue
        }
        const entry = { ...base, status: 'included', reason: null }
        included.push(entry)
        manifestItems.push(entry)
      }
      const status = (denied.length > 0 || missing.length > 0) ? 'partial' : 'completed'
      const manifest = {
        id,
        type: 'legal_delivery',
        status,
        scope,
        actor,
        requested: rawItems.length,
        included: included.length,
        denied: denied.length,
        missing: missing.length,
        summary: `${included.length}/${rawItems.length}`,
        items: manifestItems,
        createdAt: new Date().toISOString(),
      }
      const archivePath = join(outDir, `${id}.zip`)
      const workerRes = await runBackupWorker({
        operation: 'scoped-export',
        archive: archivePath,
        manifest,
        items: included,
      }, { python })
      const job = {
        id,
        type: 'legal_delivery',
        operation: 'scoped-export',
        status,
        actor,
        target: outDir,
        archive: workerRes.archive || archivePath,
        manifest,
        startedAt: manifest.createdAt,
        finishedAt: new Date().toISOString(),
      }
      persist(job)
      return { ok: true, id, type: 'legal_delivery', status, archive: job.archive, manifest }
    },
    verifyDeliveryReadable(id, actor) {
      const path = join(stateDir, `${String(id).replace(/[^a-zA-Z0-9_-]/g, '')}.json`)
      if (!existsSync(path)) throw errorOf('delivery_not_found', '未找到交付包记录。', 404)
      const job = JSON.parse(readFileSync(path, 'utf8'))
      if (job.type !== 'legal_delivery') throw errorOf('delivery_type_mismatch', '该作业不是法律交付包。', 400)
      if (job.actor && actor && String(job.actor) !== String(actor)) {
        throw errorOf('delivery_forbidden', '无权下载该交付包。', 403)
      }
      return { ok: true, id: job.id, type: job.type, status: job.status, archive: job.archive, manifest: job.manifest }
    },
    listJobs() {
      if (!existsSync(stateDir)) return { ok: true, jobs: [] }
      const jobs = []
      for (const name of readdirSync(stateDir)) {
        if (!/^backup_[a-f0-9-]{36}\.json$/.test(name)) continue
        try {
          const job = JSON.parse(readFileSync(join(stateDir, name), 'utf8'))
          if (job.status === 'running' && !live.has(job.id)) job.status = 'interrupted'
          jobs.push(job)
        } catch {}
      }
      jobs.sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
      return { ok: true, jobs }
    },
    export(params = {}, owner) {
      if (params.outputDirectory !== undefined && (typeof params.outputDirectory !== 'string' || !isAbsolute(params.outputDirectory))) {
        throw errorOf('invalid_request', '备份输出目录须使用绝对路径。')
      }
      return start('export', params, owner)
    },
    prepare(params, owner) {
      if (!params || typeof params.archivePath !== 'string' || !isAbsolute(params.archivePath) || !existsSync(params.archivePath)) {
        throw errorOf('invalid_request', '请选择存在的备份归档文件。')
      }
      if (!['merge', 'replace'].includes(params.mode)) throw errorOf('invalid_request', '请选择合并或整库恢复模式。')
      return start('prepare', params, owner)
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
    async dispose() {
      const pending = [...live.values()]
      for (const [id] of live) this.cancel(id)
      for (const holder of pending) { await holder.done; await holder.exited }
    },
  }
}

const exiting = new WeakMap()
export async function runExitBackup(service,{authorized=false,timeoutMs=30000,owner,...snapshots}={}) {
  if (!authorized || !service.exitEnabled) return {triggered:false}
  if (exiting.has(service)) return exiting.get(service)
  const run = async () => {
    const previous = service.current()
    let id = previous?.id
    try {
      const dir = service.settings().dir
      if (!previous) {
        if (!dir || realpathSync(dir)!==dir || !statSync(dir).isDirectory()) throw errorOf('backup_directory_missing','备份目录不可用')
        id = service.export({...snapshots,outputDirectory:dir},owner).job
      }
      const {waited} = await service.waitForIdle(timeoutMs)
      if (!waited && !previous && service.current()?.id === id) service.cancel(id)
      const {job} = service.status(id)
      const completed = waited && job.operation === 'export' && job.status === 'completed'
      return service.recordExit({triggered:!previous,reused:!!previous,completed,job:id,
        error:completed ? undefined : !waited ? 'backup_exit_timeout' : job.code || 'backup_exit_incomplete'})
    } catch (error) {
      return service.recordExit({triggered:!previous,completed:false,error:error.code || 'backup_exit_failed'})
    }
  }
  const pending = run()
  exiting.set(service,pending)
  try { return await pending } finally { exiting.delete(service) }
}

export function mountBackupRoutes(ctx, options = {}) {
  let service
  const getService = () => service ??= createBackupService({ dataDir: process.env.JUSCITE_DATA_DIR, ...options })
  let sync
  const getSync = () => {
    const s = getService()
    mkdirSync(s.stateDir,{recursive:true})
    return sync ??= createSyncHub({dir:s.stateDir,keychain:ctx.keychain,getArchive:id=>s.status(id).job,
      adapter:createWebDavAdapter({fetch:options.fetchExternal})})
  }
  const maintenance = createMaintenanceService({ dataDir:process.env.JUSCITE_DATA_DIR,busy:options.busy })
  ctx.effect(() => async () => { await sync?.run('cancel'); await service?.dispose() })
  const route = (suffix, methods, handler, restricted=false) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/${suffix.startsWith('maintenance') ? '' : 'backup/'}${suffix}`, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        if (restricted) {
          const identity = await options.access?.authorizeRequest(request)
          if (!identity?.ok || !identity.authenticated || !identity.localOwner) throw errorOf('backup_login_required','请使用本机所有者登录。',403)
        }
        const result = await handler(getService(), request)
        return Response.json(result, { status: ['export', 'prepare'].includes(suffix) ? 202 : 200 })
      } catch (error) {
        return Response.json({ ok: false, error: error.message, code: error.code || 'invalid_request', retryable: false, action: 'check_request' },
          { status: error.status || 400 })
      }
    },
  }), `juscite-workspace: backup/${suffix}`)
  route('export', ['POST'], async (s, r) => s.export(await r.json(), backupRequestOwner(r)))
  route('scoped-export', ['POST'], async (s, r) => s.scopedExport(await r.json(), backupRequestOwner(r)))
  route('prepare', ['POST'], async (s, r) => s.prepare(await r.json(), backupRequestOwner(r)))
  route('status', ['GET', 'HEAD'], (s, r) => s.status(new URL(r.url).searchParams.get('job') || ''))
  route('cancel', ['POST'], async (s, r) => s.cancel((await r.json()).job))
  route('rollback', ['GET', 'HEAD'], s => s.rollbacks())
  route('schedule', ['GET', 'HEAD', 'POST'], async (s, r) => {
    if (r.method === 'GET' || r.method === 'HEAD') return { ok: true, schedule: s.getSchedule() }
    const patch = await r.json()
    return { ok: true, schedule: s.saveSchedule(patch) }
  })
  route('history', ['GET', 'HEAD'], (s) => s.history())
  route('exit-config',['GET','POST'],async (s,r) => {
    if (r.method === 'POST') {
      const {enabled,dir} = await r.json()
      s.enableExitBackup(enabled,dir)
    }
    return {ok:true,...s.settings()}
  },true)
  route('exit',['POST'],async (s,r) => {
    const {shellSettingsSnapshot,mcpSettingsSnapshot} = await r.json()
    return {ok:true,...await runExitBackup(s,{authorized:true,timeoutMs:27500,owner:backupRequestOwner(r),shellSettingsSnapshot,mcpSettingsSnapshot})}
  },true)
  route('sync/config',['GET','POST'],async (_,r) => r.method === 'GET' ? getSync().status() : getSync().run('config',await r.json()),true)
  for (const action of ['list','upload','download','cancel'])
    route('sync/'+action,['POST'],async (_,r) => getSync().run(action,await r.json()),true)
  route('maintenance',['GET'],() => maintenance.getDiskUsage(),true)
  route('maintenance/clean',['POST'],async (_,r) => maintenance.cleanCache((await r.json()).id),true)
  const directRoute = (absSuffix, methods, handler, defaultStatus = 200) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/${absSuffix}`, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        const result = await handler(getService(), request)
        return Response.json(result, { status: result?.ok === false ? (result.statusCode || 400) : defaultStatus })
      } catch (error) {
        return Response.json({ ok: false, error: error.message, code: error.code || 'invalid_request' }, { status: error.status || 400 })
      }
    },
  }), `juscite-workspace: ${absSuffix}`)
  directRoute('export/materials', ['POST'], async (s, r) => s.exportMaterials(await r.json()), 202)
  directRoute('export/portable', ['POST'], async (s, r) => s.portableExport(await r.json()), 202)
  directRoute('import/portable/prepare', ['POST'], async (s, r) => s.portableImportPreview(await r.json()), 200)
  directRoute('import/portable/apply', ['POST'], async (s, r) => s.portableImportApply(await r.json()), 200)
  directRoute('cleanup/preview', ['POST'], async (s, r) => s.cleanupPreview((await r.json().catch(() => ({}))).domains), 200)
  directRoute('cleanup/execute', ['POST'], async (s, r) => s.cleanupExecute(await r.json()), 200)
  directRoute('jobs', ['GET', 'HEAD'], (s, r) => {
    const id = new URL(r.url).searchParams.get('id') || new URL(r.url).searchParams.get('job') || ''
    return id ? s.status(id) : s.listJobs()
  }, 200)
}
