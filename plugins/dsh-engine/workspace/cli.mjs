#!/usr/bin/env node
/** P11-W56（A0545）客户端运维 CLI——一次性人工调用入口（bin: juscite-cli）。
 * 来源登记（plugins/dsh-engine/PROVENANCE.md 本包节）：court-directory-org（AGPL-3.0）
 * CommandHandlerFactory.java 的 10 条命令注册语义只作参照，不复制 Swing/JVM 实现；
 * 命令面按现产品服务重接：settings/serverinfo→settings-book 与 workspace 状态面，
 * 联系人迁移/案号→cases（contacts.js migrateContacts / registry store），
 * 文档解锁→docs external-edit release 子集，BOX 同步→现 WebDAV 同步连接
 *（backup-sync.js createSyncHub；BOX 名不假造硬件）。
 * 合同：结构化 JSON 输出；未知命令 exit 2 + usage；业务失败 exit 1；成功 exit 0。
 * 凭据/token/密码一律脱敏不回显；不经 runtime serve-entry，同进程直开库文件与服务工厂。
 */
import { parseArgs } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { cpus, freemem, totalmem } from 'node:os'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { migrateContacts, setExternalId } from '../cases/contacts.js'
import { CasesRegistryStore } from '../cases/registry.js'
import { releaseExternalSession } from '../docs/external-edit.js'
import { createSyncHub, createWebDavAdapter } from './backup-sync.js'

const usage = () => `juscite-cli <command> [options]
命令注册表（10 条）：
  settings get --key <k>                 读取允许设置键（customInstructions / responseStyle.<k> / onboardingVersion）
  settings set --key <k> --value <v>     写允许设置键；值含中文/空格按 argv 原样往返
  server-info                            本机服务连接概览（凭据脱敏）
  sys-info                               系统信息概览（无 token/密码）
  contact-extid --contact <id> --system <s> --value <v> [--expected-revision n]
                                         登记联系人外部系统 ID（同值被占用则拒绝）
  contact-migrate --from <id> --to <id> [--confirm] [--expected-revision n]
                                         联系人迁移：默认预览；--confirm 才执行（外部 ID 冲突整批不改）
  case-ref --case <id> --case-no <no> [--expected-revision n]
                                         设置案件案号（CAS）
  doc-unlock --session <id> [--actor <a>] 释放外部编辑会话（他人活跃会话被拒）
  sync status                            读取当前同步连接状态
  sync enable --endpoint <url> --username <u> --directory <d> [--password <p>]
                                         启用/改配置（密码只入应用内密钥链；CLI 无密钥链时按具名错误拒绝）
  sync disable                           停用同步连接
通用选项：--data-dir <dir>（缺省读 JUSCITE_DATA_DIR；缺省两者皆无则报错）
退出码：成功 0；业务失败 1；未知命令/用法错误 2。`

const fail = (message, code = 'cli_failed', extra = {}) => Object.assign(new Error(message), { code, ...extra })
const readJson = (path) => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
/** CLI 进程无宿主密钥链（safeStorage 在壳进程）：只读探在、不假造就绪、绝不写密钥。 */
const cliKeychain = {
  async get() { return null },
  async has() { return false },
  async set() { throw fail('CLI 进程不可写宿主密钥链（safeStorage 在应用内）；密码请在应用里配置', 'cli_keychain_unavailable') },
  async delete() { /* CLI 不新增凭据；停用时不删应用内凭据（应用内再启用仍可用） */ },
}

const resolvePaths = (values) => {
  const dataDir = values['data-dir'] || process.env.JUSCITE_DATA_DIR || ''
  if (!dataDir) throw fail('需要 --data-dir 或环境变量 JUSCITE_DATA_DIR（不猜默认数据目录）', 'data_dir_missing')
  const modulesDir = join(dataDir, 'modules')
  return {
    dataDir,
    casesDb: process.env.JUSCITE_CASES_REGISTRY_DB || join(modulesDir, 'juscite.cases.registry.db'),
    caseRoot: process.env.JUSCITE_CASES_REGISTRY_ROOT || join(modulesDir, 'juscite.cases.registry', 'cases'),
    clientsDb: process.env.JUSCITE_CLIENTS_BOOK_DB || join(modulesDir, 'juscite.clients.book.db'),
    settingsDb: join(modulesDir, 'juscite.settings.book.db'),
    docsDb: process.env.JUSCITE_DOCS_DB || (process.env.DSH_HOME ? join(process.env.DSH_HOME, 'data', 'juscite-docs', 'docs.db') : ''),
    backupStateDir: join(dataDir, 'backup-jobs'),
  }
}

// settings-book personalisation 允许键（与 runtime mike-personalisation 同一允许面；CLI 侧同规则校验）。
const RESPONSE_STYLE_OPTIONS = {
  length: ['concise', 'balanced', 'detailed'],
  tone: ['neutral', 'professional', 'plain'],
  format: ['paragraphs', 'bullets', 'tables'],
  riskExplanation: ['brief', 'thorough'],
}
const CUSTOM_INSTRUCTIONS_MAX_LENGTH = 8000
const openSettingsDb = (path) => {
  if (!existsSync(path)) throw fail(`设置库不存在（${path}）；请确认 --data-dir 指向应用数据目录`, 'settings_db_missing')
  return new DatabaseSync(path)
}
const readPersonalisation = (db) => {
  const row = db.prepare("SELECT value FROM settings_kv WHERE key='personalisation'").get()
  const current = row ? JSON.parse(row.value) : { customInstructions: '', responseStyle: { length: null, tone: null, format: null, riskExplanation: null }, onboardingVersion: 0, revision: 0 }
  return { customInstructions: '', responseStyle: { length: null, tone: null, format: null, riskExplanation: null }, onboardingVersion: 0, revision: 0, ...current }
}

const cmdSettings = (paths, sub, values) => {
  const key = String(values.key ?? '')
  const styleKey = /^responseStyle\.(\w+)$/.exec(key)
  const allowed = ['customInstructions', 'onboardingVersion'].includes(key) || Boolean(styleKey && RESPONSE_STYLE_OPTIONS[styleKey[1]])
  if (!allowed) throw fail(`key 不在允许设置键内（customInstructions / onboardingVersion / responseStyle.${Object.keys(RESPONSE_STYLE_OPTIONS).join('/')}）`, 'settings_key_not_allowed')
  const db = openSettingsDb(paths.settingsDb)
  try {
    if (sub !== 'set') {
      const current = readPersonalisation(db)
      const value = styleKey ? current.responseStyle[styleKey[1]] : current[key]
      return { key, value }
    }
    const raw = String(values.value ?? '')
    const current = readPersonalisation(db)
    if (values['expected-revision'] !== undefined && Number(values['expected-revision']) !== current.revision)
      throw fail('personalisation_changed（expectedRevision 与当前版本不符）', 'revision_conflict')
    const next = { ...current, responseStyle: { ...current.responseStyle }, revision: current.revision + 1 }
    if (key === 'customInstructions') {
      if (raw.length > CUSTOM_INSTRUCTIONS_MAX_LENGTH) throw fail(`custom_instructions_too_long（≤${CUSTOM_INSTRUCTIONS_MAX_LENGTH}）`, 'validation_error')
      next.customInstructions = raw
    } else if (key === 'onboardingVersion') {
      const n = Number(raw)
      if (!Number.isSafeInteger(n) || n < 0) throw fail('onboardingVersion 须为非负整数', 'validation_error')
      next.onboardingVersion = n
    } else {
      const choice = raw === '' ? null : raw
      if (choice !== null && !RESPONSE_STYLE_OPTIONS[styleKey[1]].includes(choice)) throw fail('response_style_invalid', 'validation_error')
      next.responseStyle[styleKey[1]] = choice
    }
    db.prepare("INSERT INTO settings_kv(key,value) VALUES ('personalisation',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(JSON.stringify(next))
    return { key, value: styleKey ? next.responseStyle[styleKey[1]] : next[key], revision: next.revision }
  } finally { try { db.close() } catch { /* 一次性进程 */ } }
}

const cmdServerInfo = (paths) => {
  let personalisationRevision = null, modelProviderId = null
  if (existsSync(paths.settingsDb)) {
    const db = openSettingsDb(paths.settingsDb)
    try {
      personalisationRevision = readPersonalisation(db).revision
      const primary = db.prepare("SELECT value FROM settings_kv WHERE key='primary'").get()
      modelProviderId = primary ? (JSON.parse(primary.value)?.primary?.providerId ?? null) : null
    } finally { try { db.close() } catch { /* 一次性 */ } }
  }
  const sync = readJson(join(paths.backupStateDir, 'webdav.json'))
  return {
    ok: true, dataDir: paths.dataDir,
    modules: {
      casesRegistry: existsSync(paths.casesDb), clientsBook: existsSync(paths.clientsDb),
      settingsBook: existsSync(paths.settingsDb), docs: Boolean(paths.docsDb) && existsSync(paths.docsDb),
    },
    personalisationRevision,
    modelProviderId,
    backupExitEnabled: readJson(join(paths.backupStateDir, 'exit.json'))?.enabled === true,
    sync: sync ? { enabled: sync.enabled === true, directory: sync.directory ?? '', lastSync: sync.lastSync ?? null } : { enabled: false },
    note: '凭据/token/密码只存应用密钥链，本命令不输出',
  }
}

const cmdSysInfo = () => ({
  ok: true,
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  cpus: cpus().length,
  totalMemBytes: totalmem(),
  freeMemBytes: freemem(),
  uptimeSeconds: Math.round(process.uptime()),
  pid: process.pid,
  note: '环境变量不输出（含 token/密码）',
})

const openClientsDb = (path) => {
  if (!existsSync(path)) throw fail(`当事人档案库不存在（${path}）`, 'clients_db_missing')
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  return db
}

const cmdContactExtId = (paths, values) => {
  const contactId = String(values.contact ?? ''), system = String(values.system ?? ''), value = String(values.value ?? '')
  if (!contactId || !system || !value) throw fail('需要 --contact --system --value', 'usage')
  const db = openClientsDb(paths.clientsDb)
  try {
    let expectedRevision = values['expected-revision'] === undefined ? undefined : Number(values['expected-revision'])
    if (expectedRevision === undefined) {
      const row = db.prepare('SELECT revision FROM client WHERE id=?').get(contactId)
      if (!row) throw fail('当事人档案不存在', 'not_found')
      expectedRevision = row.revision
    }
    return { ok: true, ...setExternalId(db, { contactId, system, value, expectedRevision }) }
  } finally { try { db.close() } catch { /* 一次性进程 */ } }
}

const cmdContactMigrate = (paths, values) => {
  const from = String(values.from ?? ''), to = String(values.to ?? '')
  if (!from || !to) throw fail('需要 --from --to', 'usage')
  if (!existsSync(paths.casesDb)) throw fail(`案件登记库不存在（${paths.casesDb}）`, 'cases_db_missing')
  const db = openClientsDb(paths.clientsDb)
  try {
    let expectedRevision = values['expected-revision'] === undefined ? undefined : Number(values['expected-revision'])
    if (expectedRevision === undefined) {
      const row = db.prepare('SELECT revision FROM client WHERE id=?').get(to)
      if (!row) throw fail('承接联系人不存在', 'not_found')
      expectedRevision = row.revision
    }
    const result = migrateContacts(db, { fromContactId: from, toContactId: to, expectedRevision, partiesDb: paths.casesDb, execute: values.confirm === true })
    return { ok: true, executed: values.confirm === true, ...result }
  } finally { try { db.close() } catch { /* 一次性进程 */ } }
}

const cmdCaseRef = (paths, values) => {
  const caseId = String(values.case ?? ''), caseNo = String(values['case-no'] ?? '')
  if (!caseId || !caseNo) throw fail('需要 --case --case-no', 'usage')
  if (!existsSync(paths.casesDb)) throw fail(`案件登记库不存在（${paths.casesDb}）`, 'cases_db_missing')
  const registry = new CasesRegistryStore(paths.casesDb, paths.caseRoot)
  try {
    const current = registry.get(caseId)
    if (!current) throw fail('案件不存在', 'not_found')
    const expectedRevision = values['expected-revision'] === undefined ? current.revision : Number(values['expected-revision'])
    const updated = registry.update(caseId, { caseNo }, expectedRevision)
    return { ok: true, case: { id: updated.id, title: updated.title, caseNo: updated.caseNo, revision: updated.revision } }
  } finally { try { registry.db.close() } catch { /* 一次性进程 */ } }
}

const cmdDocUnlock = (paths, values) => {
  const session = String(values.session ?? '')
  if (!session) throw fail('需要 --session', 'usage')
  if (!paths.docsDb || !existsSync(paths.docsDb)) throw fail('docs 库不存在（--data-dir/DSH_HOME/JUSCITE_DOCS_DB 任一可定位）', 'docs_db_missing')
  const db = new DatabaseSync(paths.docsDb)
  try {
    return { ok: true, ...releaseExternalSession(db, session, String(values.actor ?? 'local')) }
  } finally { try { db.close() } catch { /* 一次性进程 */ } }
}

const cmdSync = async (paths, sub, values) => {
  if (!existsSync(paths.backupStateDir)) throw fail(`备份状态目录不存在（${paths.backupStateDir}）`, 'backup_state_missing')
  const hub = createSyncHub({ dir: paths.backupStateDir, keychain: cliKeychain, adapter: createWebDavAdapter({ fetch: globalThis.fetch }) })
  if (sub === 'status') return hub.status()
  if (sub === 'disable') return { ok: true, disabled: true, ...await hub.run('config', { enabled: false }) }
  if (sub === 'enable') {
    const params = { enabled: true, endpoint: String(values.endpoint ?? ''), username: String(values.username ?? ''), directory: String(values.directory ?? 'Juscite') }
    if (values.password !== undefined) params.password = String(values.password)
    return { ok: true, ...await hub.run('config', params), note: '凭据只存应用内密钥链；CLI 无密钥链时具名拒绝，不落明文' }
  }
  throw fail(`未知 sync 子命令（${sub}）；status/enable/disable`, 'usage')
}

const main = async () => {
  const argv = process.argv.slice(2)
  if (!argv.length) { process.stderr.write(usage() + '\n'); process.exit(2) }
  const command = argv[0]
  const { values, positionals } = parseArgs({
    args: argv.slice(1), allowPositionals: true,
    options: {
      'data-dir': { type: 'string' }, key: { type: 'string' }, value: { type: 'string' },
      'expected-revision': { type: 'string' }, contact: { type: 'string' }, system: { type: 'string' },
      from: { type: 'string' }, to: { type: 'string' }, case: { type: 'string' }, 'case-no': { type: 'string' },
      session: { type: 'string' }, actor: { type: 'string' }, endpoint: { type: 'string' },
      username: { type: 'string' }, directory: { type: 'string' }, password: { type: 'string' },
      confirm: { type: 'boolean' },
    },
  })
  const paths = resolvePaths(values)
  let result
  if (command === 'settings') result = cmdSettings(paths, String(positionals[0] ?? 'get'), values)
  else if (command === 'server-info') result = cmdServerInfo(paths)
  else if (command === 'sys-info') result = cmdSysInfo()
  else if (command === 'contact-extid') result = cmdContactExtId(paths, values)
  else if (command === 'contact-migrate') result = cmdContactMigrate(paths, values)
  else if (command === 'case-ref') result = cmdCaseRef(paths, values)
  else if (command === 'doc-unlock') result = cmdDocUnlock(paths, values)
  else if (command === 'sync') result = await cmdSync(paths, String(positionals[0] ?? ''), values)
  else { process.stderr.write(usage() + '\n'); process.exit(2) }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  process.exit(0)
}

main().catch(error => {
  const payload = { ok: false, code: error?.code ?? 'cli_failed', message: error instanceof Error ? error.message : String(error) }
  process.stderr.write(JSON.stringify(payload, null, 2) + '\n')
  process.exit(error?.code === 'usage' ? 2 : 1)
})
