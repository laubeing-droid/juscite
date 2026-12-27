/** #175: the independent public rules CLI owns validation and the one configured store. */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, basename, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cleanChildEnv } from './infra/privacy/helpers.js'

const failures = new Set(['rules_bad_rule', 'rules_bad_document', 'rules_revision_conflict', 'rules_add_exists', 'rules_update_missing', 'rules_remove_missing', 'rules_enable_missing', 'rules_list_conflict', 'rules_bad_store', 'rules_schema_unsupported', 'rules_bad_pattern'])
export class PrivacyRulesError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status }
}

/** Whitelisted child environment: no provider/account credentials, .env loading or logs. */
export function privacyCliRuntime(configuration) {
  if (!configuration || !isAbsolute(configuration.anonymizerRoot || '') || !isAbsolute(configuration.vaultDir || '')) throw new PrivacyRulesError('privacy_document_not_configured', 503)
  const entry = join(configuration.anonymizerRoot, 'packages/engine/dist/cli/lca.js')
  if (!existsSync(entry)) throw new PrivacyRulesError('privacy_document_cli_unavailable', 503)
  const executable = configuration.nodeExecutable || (Number(process.versions.node.split('.')[0]) >= 26 ? process.execPath : '')
  if (!isAbsolute(executable) || !existsSync(executable) || (resolve(executable) !== resolve(process.execPath) && !/^node(?:\.exe)?$/i.test(basename(executable)))) throw new PrivacyRulesError('privacy_document_node26_required', 503)
  const env = cleanChildEnv()
  if (resolve(executable) === resolve(process.execPath) && process.versions.electron) {
    if (process.env.ELECTRON_RUN_AS_NODE !== '1') throw new PrivacyRulesError('privacy_document_node26_required', 503)
    env.ELECTRON_RUN_AS_NODE = '1'
  }
  if (resolve(executable) === resolve(process.execPath)) {
    if (Number(process.versions.node.split('.')[0]) < 26) throw new PrivacyRulesError('privacy_document_node26_required', 503)
  } else {
    const v = spawnSync(executable, ['-p', 'process.versions.node'], { env, windowsHide: true, encoding: 'utf8', timeout: 5000 })
    if (v.status !== 0 || !/^\d+\.\d+\.\d+$/.test(v.stdout.trim()) || Number(v.stdout.trim().split('.')[0]) < 26) throw new PrivacyRulesError('privacy_document_node26_required', 503)
  }
  env.LCA_VAULT_ROOT = configuration.vaultDir
  if (configuration.releaseChannel) env.LCA_RELEASE_CHANNEL = configuration.releaseChannel
  return { entry: realpathSync(entry), executable, env }
}

/** This runner is internal to P. Original values go over stdin, never argv or diagnostics. */
export async function runPrivacyRulesCli(configuration, rulesFile, command, input, { signal, timeoutMs = 30000 } = {}) {
  if (!isAbsolute(rulesFile || '')) throw new PrivacyRulesError('privacy_rules_not_configured', 503)
  if (!['list', 'apply'].includes(command)) throw new PrivacyRulesError('privacy_rules_command_invalid')
  const runtime = privacyCliRuntime(configuration)
  mkdirSync(dirname(rulesFile), { recursive: true }); mkdirSync(configuration.vaultDir, { recursive: true })
  const child = spawn(runtime.executable, [runtime.entry, 'rules', command, '--rules', rulesFile], { env: runtime.env, cwd: configuration.vaultDir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let output = '', errorCode = '', stopped = '', killTimer, oversized = false
  const stop = reason => { if (!stopped) { stopped = reason; child.kill(); killTimer = setTimeout(() => child.kill('SIGKILL'), 1000) } }
  const abort = () => stop('privacy_rules_cancelled'), timeout = setTimeout(() => stop('privacy_rules_timeout'), timeoutMs)
  signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort()
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
  child.stdout.on('data', chunk => { if (output.length + chunk.length > 8 * 1024 * 1024) { oversized = true; stop('privacy_rules_output_too_large') } else output += chunk })
  child.stderr.on('data', chunk => { const candidate = chunk.match(/\brules_[a-z_]+\b/)?.[0]; if (failures.has(candidate)) errorCode = candidate })
  // EPIPE is an owned-child early exit; the close result remains authoritative.
  child.stdin.on('error', err => { if (err.code !== 'EPIPE') stop('privacy_rules_input_failed') })
  child.stdin.end(input === undefined ? '' : JSON.stringify(input))
  let code
  try { code = await new Promise((done, reject) => { child.once('error', () => reject(new PrivacyRulesError('privacy_rules_process_unavailable', 503))); child.once('close', done) }) }
  finally { clearTimeout(timeout); clearTimeout(killTimer); signal?.removeEventListener('abort', abort) }
  if (stopped || oversized) throw new PrivacyRulesError(stopped || 'privacy_rules_output_too_large', 409)
  if (code !== 0) throw new PrivacyRulesError(errorCode || 'privacy_rules_operation_failed', errorCode === 'rules_revision_conflict' ? 409 : 400)
  let result; try { result = JSON.parse(output) } catch { throw new PrivacyRulesError('privacy_rules_contract_invalid', 503) }
  if (command === 'list' && (result.schemaVersion !== 'custom-rules-v1' || !Number.isSafeInteger(result.revision) || !Array.isArray(result.rules) || !Array.isArray(result.blacklist) || !Array.isArray(result.whitelist))) throw new PrivacyRulesError('privacy_rules_contract_invalid', 503)
  return result
}

export function getRulesCollaborationHelp() {
  return {
    title: 'AI 协作改规则（防泄密指导）',
    rulesApplyEntry: 'Juscite 规则页（rules apply）',
    warnings: ['只共享规则和虚构样本', '不新增每轮确认弹窗', '试改失败可恢复旧 revision'],
    steps: [
      '先在 Juscite 规则页备份当前规则版本，再复制规则内容发给 AI Agent，说明想修改的地方。',
      '只共享规则和虚构样本，不发送真实合同、客户信息或原文映射。',
      '请 AI Agent 返回修改后的完整规则文件；改完规则在 Juscite 的规则页点应用（调用 rules apply），不要手工覆盖规则文件，也不要混入解释文字。',
      '回到 Juscite 重新上传虚构样例，核对识别与导出结果；试改失败可恢复旧 revision。旧识别结果不会自动更新。',
    ],
    prompt: '我想修改 Juscite 的合同脱敏规则。请只按我的要求修改下面的规则清单，保留其他规则、表格结构和程序需要的字段，不修改程序代码。请返回可以直接回填并经规则页应用的完整 Markdown 内容，不要省略未修改的部分，不要用代码围栏包裹全文；最后单独说明改动和用虚构信息测试的方法。只共享规则和虚构样本，不含真实合同。我的修改要求是：【在这里填写】。以下是当前规则文件的全部内容：【在这里粘贴】。',
  }
}

export function createPrivacyRulesOwner(configuration, { runCli = runPrivacyRulesCli } = {}) {
  const file = configuration?.rulesFile
  let tail = Promise.resolve(), closed = false, lastErrorCode = null
  const serial = op => {
    if (closed) throw new PrivacyRulesError('privacy_rules_closed', 503)
    const cur = tail.then(op)
    tail = cur.then(() => { lastErrorCode = null }, err => { lastErrorCode = err.code || 'privacy_rules_operation_failed' })
    return cur
  }
  return {
    state: () => ({ configured: isAbsolute(file || ''), closed, storage: 'independent-public-cli', scope: 'explicit-rules-file', rulesFile: isAbsolute(file || '') ? file : null, cliReview: true, dshTextRules: false, lastErrorCode }),
    getCollaborationHelp: getRulesCollaborationHelp,
    list: options => serial(() => runCli(configuration, file, 'list', undefined, options)),
    apply(change, options) {
      if (!change || typeof change !== 'object' || Array.isArray(change) || !Number.isSafeInteger(change.revision) || change.revision < 0) throw new PrivacyRulesError('rules_revision_required')
      return serial(() => runCli(configuration, file, 'apply', change, options))
    },
    async close() { closed = true; await tail },
  }
}

/** Public doctor is the owner of model-file availability; no private manifest or mapping is read by P. */
export async function privacyEngineReadiness(configuration) {
  const runtime = privacyCliRuntime(configuration), child = spawn(runtime.executable, [runtime.entry, 'doctor'], { env: runtime.env, cwd: configuration.anonymizerRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  let output = '', exceeded = false
  child.stdout.on('data', chunk => { if (output.length + chunk.length > 1024 * 1024) { exceeded = true; child.kill() } else output += chunk.toString('utf8') })
  const timer = setTimeout(() => child.kill(), 30000); let code
  try { code = await new Promise((done, reject) => { child.once('error', () => reject(new PrivacyRulesError('privacy_engine_probe_unavailable', 503))); child.once('close', done) }) } finally { clearTimeout(timer) }
  let report; try { report = JSON.parse(output) } catch { throw new PrivacyRulesError('privacy_engine_probe_unavailable', 503) }
  if (exceeded || report.schemaVersion !== 'doctor-report-v0') throw new PrivacyRulesError('privacy_engine_probe_unavailable', 503)
  const rulesOnly = code === 0 && report.engine?.mode === 'offline-rules'
  const nerAvailable = rulesOnly || (code === 0 && report.nerModel?.integrity === 'ok'), runtimeAvailable = rulesOnly || report.ep?.onnxruntimeNode === 'present'
  return { configured: true, nerAvailable, runtimeAvailable, deliveryPrerequisitesAvailable: nerAvailable && runtimeAvailable, reason: !nerAvailable ? 'model_unavailable' : !runtimeAvailable ? 'runtime_dependency_absent' : null, modelOrigin: rulesOnly ? 'none' : ['master', 'vault', 'none'].includes(report.nerModel?.origin) ? report.nerModel.origin : 'unknown', readiness: 'owner-doctor-only; actual-review-and-signature-still-required', manualReviewRequired: true }
}

/** Exact public CLI validation primitives, isolated with stdin; no rule value is written to a validation cache. */
export async function validatePrivacyRules(configuration, document) {
  const runtime = privacyCliRuntime(configuration), child = spawn(runtime.executable, [fileURLToPath(import.meta.url), '--privacy-rules-validate', configuration.anonymizerRoot], { env: runtime.env, cwd: configuration.anonymizerRoot, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
  let codeName = 'privacy_rules_invalid'
  child.stderr.on('data', chunk => { const code = chunk.toString().match(/\brules_[a-z_]+\b/)?.[0]; if (failures.has(code)) codeName = code })
  child.stdin.on('error', err => { if (err.code !== 'EPIPE') child.kill() })
  child.stdin.end(JSON.stringify(document))
  const timer = setTimeout(() => child.kill(), 30000); let code
  try { code = await new Promise((done, reject) => { child.once('error', () => reject(new PrivacyRulesError('privacy_rules_process_unavailable', 503))); child.once('close', done) }) } finally { clearTimeout(timer) }
  if (code !== 0) throw new PrivacyRulesError(codeName)
}

if (process.argv[2] === '--privacy-rules-validate' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk)
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const { applyRulesChange, compileCustomRules } = await import(pathToFileURL(realpathSync(join(process.argv[3], 'packages/engine/dist/index.js'))).href)
    const empty = { schemaVersion: 'custom-rules-v1', revision: 0, rules: [], blacklist: [], whitelist: [] }
    for (const doc of Array.isArray(input) ? input : [input]) {
      const { store } = applyRulesChange(empty, { revision: 0, add: doc.rules, blacklist: { add: doc.blacklist }, whitelist: { add: doc.whitelist }, ...(doc.spreadsheetHeaderSearchRows ? { spreadsheetHeaderSearchRows: doc.spreadsheetHeaderSearchRows } : {}) })
      compileCustomRules(store)
    }
  } catch (err) {
    const code = String(err?.message || '').split(':', 1)[0]
    process.stderr.write((failures.has(code) ? code : 'privacy_rules_invalid') + '\n'); process.exitCode = 1
  }
}

// LegalTech CC v1.4.1 _support/tool/contract_sensitive_detector.py:2542-2608.
// Adapted table/fence parsing for the public JSON rule owner.
const severityNames = { 高: 'high', 中: 'medium', 低: 'low', high: 'high', medium: 'medium', low: 'low' }
const sourceTypeIds = {
  ID_CARD: 'id_card', PERSON_NAME: 'person_name', PHONE_MOBILE: 'mobile', PHONE_LANDLINE: 'landline',
  EMAIL: 'email', ADDRESS: 'address', PASSPORT: 'passport', PLATE: 'vehicle_plate', BANK_CARD: 'bank_card',
  ORG_NAME: 'organization', USCC: 'credit_code', CASE_NO: 'case_number', SECRET: 'secret',
  ID_CARD_15: null, HK_ID_CARD: null, HK_MO_TW_PERMIT: null, POSTCODE: null, SOCIAL_ACCOUNT: null, BANK_ACCOUNT: null,
  TAX_ID: null, LICENSE_NO: null, AMOUNT: null, CONTRACT_NO: null, DATE: null, IPV4: null, MAC_ADDRESS: null, URL: null,
}
const maskNames = new Set(['person', 'passport', 'hk_id', 'landline', 'address', 'ipv4', 'mac', 'secret', 'amount', 'email'])
const TRUTH_VALUES = ['是', '✓', 'x', 'true', 'y', 'yes', '1', '开', '启用']
const BOOL_VALUES = [...TRUTH_VALUES, '否', 'false', 'n', 'no', '0', '关', '停用']
const mdTableHeader = '| ID | 严重度 | 掩码 | 启用 | 规则（JSON） |'
const mdListHeader = '| 名单 | 值（JSON） |'
const escapeCell = value => String(value).replace(/[\\|]/g, ch => '\\' + ch)
const readCells = (line, legacy) => {
  const cells = ['']
  for (const ch of line.slice(1, -1).match(legacy ? /\\\||[^]/g : /\\[\\|]|[^]/g) || []) {
    if (ch === '|') cells.push('')
    else cells[cells.length - 1] += ch.length === 2 ? ch.slice(1) : ch
  }
  return cells.map(c => c.trim())
}

function parseMdRuleRow(cells, table, state, report) {
  let id, severity, mask, enabled, rule
  if (table === 'legacy') {
    if (cells[0] === '#' && cells.length >= 8) { state.recognized = true; return }
    if (cells.length < 8) return
    state.recognized = true
    let label, pattern
    ;[, id, , severity, label, , mask, enabled, pattern] = cells
    if (Object.hasOwn(sourceTypeIds, id)) { report('rules_builtin_override_unsupported'); return }
    rule = { label, pattern }
  } else {
    let payload
    ;[id, severity, mask, enabled, payload] = cells
    try { rule = JSON.parse(payload) } catch { report('rules_bad_md_row'); return }
    if (cells.length !== 5 || !rule || typeof rule !== 'object' || Array.isArray(rule)) { report('rules_bad_md_row'); return }
  }
  const before = state.errors.length
  if (!id) report('rules_bad_rule')
  else if (state.ids.has(id)) report('rules_duplicate_id')
  else state.ids.add(id)
  severity = severity?.toLowerCase()
  if (severity && !Object.hasOwn(severityNames, severity)) report('rules_unknown_severity')
  else if (table === 'legacy' && severity && severityNames[severity] !== 'medium') report('rules_severity_unsupported')
  if (mask && mask !== 'replacement=[已脱敏]') {
    const v = /^mask=(.+)$/.exec(mask)?.[1]
    report((v && maskNames.has(v)) || /^(?:replacement=|keep_(?:head|tail)=)/.test(mask) ? 'rules_mask_unsupported' : 'rules_unknown_mask')
  }
  if (enabled && !BOOL_VALUES.includes(enabled.toLowerCase())) report('rules_bad_enabled')
  if (typeof rule.pattern !== 'string' || !rule.pattern) report('rules_bad_pattern')
  else { try { new RegExp(rule.pattern) } catch { report('rules_bad_pattern') } }
  if (state.errors.length === before) {
    state.document.rules.push({ ...rule, id, ...(severity ? { severity: severityNames[severity] } : {}), ...(enabled ? { enabled: TRUTH_VALUES.includes(enabled.toLowerCase()) } : {}) })
  }
}

export function parseRulesMd(text) {
  const state = { document: { schemaVersion: 'custom-rules-v1', rules: [], blacklist: [], whitelist: [] }, errors: [], ids: new Set(), recognized: false }
  let fence = null, table = 'legacy'
  const lines = String(text).split(/\r?\n/)
  for (const [index, raw] of lines.entries()) {
    const line = index + 1, content = raw.trim(), marker = /^(\x60{3,}|~{3,})/.exec(content)?.[1]
    if (fence) { if (marker?.[0] === fence[0] && marker.length >= fence.length && content === marker) fence = null; continue }
    if (marker) { fence = marker; continue }
    const report = code => state.errors.push({ line, code })
    if (content === mdTableHeader) { table = 'rules'; state.recognized = true; continue }
    if (content === mdListHeader) { table = 'lists'; state.recognized = true; continue }
    const hdr = /^<!-- spreadsheetHeaderSearchRows: (-?\d+) -->$/.exec(content)
    if (hdr) { const size = Number(hdr[1]); if (Number.isSafeInteger(size)) state.document.spreadsheetHeaderSearchRows = size; else report('rules_bad_document'); continue }
    if (!content.startsWith('|') || !content.endsWith('|')) continue
    const cells = readCells(content, table === 'legacy')
    if (cells.every(cell => /^:?-+:?$/.test(cell))) continue
    if (table === 'lists') {
      const [kind, value] = cells
      if (cells.length !== 2 || !['blacklist', 'whitelist'].includes(kind)) { report('rules_bad_md_row'); continue }
      try { const parsed = JSON.parse(value); if (typeof parsed !== 'string' || !parsed) throw Error(); state.document[kind].push(parsed) } catch { report('rules_bad_md_value') }
      continue
    }
    parseMdRuleRow(cells, table, state, report)
  }
  if (fence) state.errors.push({ line: lines.length, code: 'rules_unclosed_fence' })
  if (!state.recognized && !state.errors.length) state.errors.push({ line: 1, code: 'rules_md_table_required' })
  return { document: state.document, errors: state.errors }
}

export function renderRulesMd(document) {
  const rows = document.rules.map(({ id, severity, enabled, ...rule }) =>
    '| ' + [id, severity ?? '', '', enabled === undefined ? '' : String(enabled), JSON.stringify(rule)].map(escapeCell).join(' | ') + ' |')
  return ['# 脱敏规则清单', '', ...(document.spreadsheetHeaderSearchRows === undefined ? [] : [
    '<!-- spreadsheetHeaderSearchRows: ' + document.spreadsheetHeaderSearchRows + ' -->', '']),
    mdTableHeader, '| --- | --- | --- | --- | --- |', ...rows, '', mdListHeader, '| --- | --- |',
    ...['blacklist', 'whitelist'].flatMap(kind => document[kind].map(value => '| ' + kind + ' | ' + escapeCell(JSON.stringify(value)) + ' |')), ''].join('\n')
}
