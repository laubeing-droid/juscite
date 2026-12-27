/** Backup store inventory, active owner scope collection, rollback verification, and Python worker launcher. */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256FileStream } from '../common.js'
import { errorOf, sanitizeBackupConfiguration, sanitizeMcpPreferences } from './config.js'

export const WORKER = fileURLToPath(new URL('../../backup-worker.py', import.meta.url))
export const MATERIAL_EXPORT_WORKER = fileURLToPath(new URL('../../material-export.py', import.meta.url))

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

/** Fixed ownership map, not an archive-controlled filesystem target map. */
export function backupStores(dataDir, env = process.env) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) {
    throw errorOf('backup_data_root_missing', '未取得工作台数据根，不能开始备份。', 503)
  }
  const modulePath = name => join(dataDir, 'modules', name)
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
    attachments: directory(join(dataDir, 'attachments')),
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

const INHERITED_ENV = new Set(['systemroot', 'windir', 'temp', 'tmp', 'path', 'pathext', 'localappdata', 'programfiles', 'programfiles(x86)', 'comspec'])

export function runBackupWorker(request, { python, onChild, scriptPath = WORKER } = {}) {
  const interpreter = pythonCommand(python)
  return new Promise((resolveResult, reject) => {
    const child = spawn(interpreter.command, [...interpreter.prefix, scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => INHERITED_ENV.has(key.toLowerCase()))), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
    })
    onChild?.(child)
    let stdout = '', stderr = ''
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

/** Manual rollback uses the SAME apply/configuration/audit path and creates a fresh keep3 point. */
export async function prepareBackupRollback({ stores, path, rollbackDirectory, staging }, options) {
  if (!isAbsolute(path) || path.split(/[\\/]/).includes('..')) throw errorOf('rollback_path_invalid', '回滚点须为无上级目录的绝对路径。')
  const source = realpathSync(path)
  const directory = realpathSync(rollbackDirectory)
  const part = relative(directory, source)
  if (!part || part.startsWith('..') || isAbsolute(part)) throw errorOf('rollback_path_escape', '回滚点必须位于本机回滚目录内。')
  const expected = readFileSync(source.replace(/\.zip$/, '.zip.sha256'), 'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(expected)) throw errorOf('rollback_integrity_failed', '回滚点摘要无效。')
  mkdirSync(dirname(staging), { recursive: true })
  const archive = staging + '.archive.zip'
  await copyFile(source, archive)
  try {
    if (await sha256FileStream(archive) !== expected) throw errorOf('rollback_integrity_failed', '回滚点摘要不匹配。')
    const result = await runBackupWorker({ operation: 'prepare', stores, archive, staging, mode: 'replace' }, options)
    return { ...result, release: () => rmSync(archive, { force: true }) }
  } catch (error) { rmSync(archive, { force: true }); throw error }
}

async function collectSkillsScope(stores, readOwner) {
  const scope = await readOwner('/api/juscite-skills-catalog/backup-scope')
  if (scope.ok !== true || !scope.directories || !['user', 'custom', 'trash'].every(k => typeof scope.directories[k] === 'string')) {
    throw errorOf('backup_owner_unavailable', '技能存储权威尚未提供完整位置。', 503)
  }
  for (const [name, path] of Object.entries(scope.directories || {})) {
    if (typeof path !== 'string' || !isAbsolute(path)) throw errorOf('backup_owner_unavailable', '技能存储位置未完整解析。', 503)
    stores['skills-' + name] = { kind: 'directory', path }
  }
}

async function collectKnowledgeScope(stores, readOwner) {
  const scope = await readOwner('/api/juscite-knowledge/backup-scope')
  if (scope.ok !== true || ![scope.dataDir, scope.dbPath].every(p => typeof p === 'string' && isAbsolute(p))
    || !Array.isArray(scope.credentialTables) || !['knowledge_source_credential', 'llm_binding'].every(n => scope.credentialTables.includes(n))
    || !Array.isArray(scope.privateDirectories) || !scope.privateDirectories.length || !Array.isArray(scope.nestedDatabaseNames)) {
    throw errorOf('backup_owner_unavailable', '知识库存储位置未完整解析。', 503)
  }
  const exclude = [scope.dbPath, ...(scope.privateDirectories || [])]
    .map(p => relative(scope.dataDir, p))
    .filter(p => p && !p.startsWith('..') && !isAbsolute(p))
    .map(p => p.replaceAll('\\', '/'))
  stores['knowledge-db'] = { kind: 'database', path: scope.dbPath, ownerPid: scope.pid, credentialTables: scope.credentialTables }
  stores['knowledge-files'] = {
    kind: 'directory', path: scope.dataDir, ownerPid: scope.pid,
    exclude, excludePrefixes: ['.ks-ready-'], nestedDatabaseNames: scope.nestedDatabaseNames, knowledgeWikiFiles: true,
  }
}

async function collectWorkspacePrivacyScope(stores, manifest, readOwner) {
  const scope = await readOwner('/api/juscite-workspace/privacy/backup-scope')
  if (scope.ok !== true || scope.owner !== 'juscite-workspace' || scope.version !== 1) {
    throw errorOf('backup_owner_unavailable', '脱敏自有资产的存储权威尚未就绪。', 503)
  }
  for (const [group, kind, names] of [
    ['databases', 'database', ['privacy-sources', 'privacy-vault']],
    ['directories', 'directory', ['privacy-source-files', 'compliance-tasks']],
  ]) for (const name of names) {
    const spec = scope[group]?.[name]
    if (spec?.kind !== kind || typeof spec.path !== 'string' || !isAbsolute(spec.path)) {
      throw errorOf('backup_owner_unavailable', '脱敏自有资产的位置未完整解析。', 503)
    }
    stores[name] = { kind, path: spec.path }
  }
  const rules = scope.files?.['privacy-global-rules']
  if (rules) {
    if (rules.kind !== 'file' || typeof rules.path !== 'string' || !isAbsolute(rules.path)) {
      throw errorOf('backup_owner_unavailable', '脱敏全局规则位置未完整解析。', 503)
    }
    stores['privacy-global-rules'] = { kind: 'file', path: rules.path }
  }
  const workspace = manifest.plugins.find(row => basename(row.source.replaceAll('\\', '/')) === 'workspace' && row.disabled !== true)
  const excluded = [scope.derivedRules?.path, workspace?.config?.documentReview?.vaultDir, ...(scope.excluded || []).map(row => row.path)]
    .filter(p => typeof p === 'string' && isAbsolute(p))
  for (const spec of Object.values(stores).filter(row => row.kind === 'directory')) for (const p of excluded) {
    const part = relative(spec.path, p)
    if (!part) throw errorOf('backup_scope_conflict', '业务目录与独立脱敏缓存目录重合，请分别设置存储位置。', 409)
    if (!part.startsWith('..') && !isAbsolute(part)) spec.exclude = [...new Set([...(spec.exclude || []), part.replaceAll('\\', '/')])]
  }
}

/** Read active owner projections; manifest location is injected by the assembly owner. */
export async function collectBackupAssets({
  dataDir, manifestPath = process.env.JUSCITE_PLUGINS_MANIFEST,
  shellSettingsSnapshot, mcpSettingsSnapshot, requestOwner, baseStores = backupStores(dataDir),
}) {
  if (!manifestPath || !isAbsolute(manifestPath) || !existsSync(manifestPath)) {
    throw errorOf('backup_manifest_authority_missing', '未取得当前插件清单位置，不能完整备份用户资产。', 503)
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const stores = {
    ...baseStores,
    'plugin-configuration': { kind: 'configuration', restoreKey: 'plugins', value: sanitizeBackupConfiguration(manifest) },
  }
  if (shellSettingsSnapshot !== undefined) stores['shell-settings'] = { kind: 'configuration', restoreKey: 'shell-settings', value: sanitizeBackupConfiguration(shellSettingsSnapshot) }
  if (mcpSettingsSnapshot !== undefined) stores['mcp-settings'] = { kind: 'configuration', restoreKey: 'mcp-settings', value: sanitizeMcpPreferences(mcpSettingsSnapshot) }
  const readOwner = requestOwner || (path => backupRequestOwner()(path))
  const enabled = new Set((manifest.plugins || []).filter(row => row.disabled !== true).map(row => basename(row.source.replaceAll('\\', '/'))))
  if (enabled.has('cases') || enabled.has('viz')) {
    const scope = await readOwner('/api/juscite-viz/backup-scope')
    if (scope.ok !== true || typeof scope.artifactsDir !== 'string' || !isAbsolute(scope.artifactsDir)) {
      throw errorOf('backup_owner_unavailable', '图件存储位置尚未完整解析。', 503)
    }
    stores['viz-artifacts'] = { kind: 'directory', path: scope.artifactsDir }
  }
  if (enabled.has('skills')) await collectSkillsScope(stores, readOwner)
  if (enabled.has('knowledge')) await collectKnowledgeScope(stores, readOwner)
  if (enabled.has('workspace')) await collectWorkspacePrivacyScope(stores, manifest, readOwner)
  return stores
}
