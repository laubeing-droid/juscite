import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fail, nowIso } from '../shared/utils.js'
import { newId } from '../shared/server-utils.js'

const SPECIALIZED_TEMPLATE_LABELS = {
  '授权委托书.docx': '授权委托书', '所函.docx': '所函', '法定代表人身份证明书.docx': '法定代表人身份证明书',
  '财产保全申请书.docx': '财产保全申请书', '暂缓送达申请书.docx': '暂缓送达申请书', '补充协议.docx': '补充协议',
}
const SPECIALIZED_REQUIRED_CERTS = {
  our: { legal: ['营业执照', '法定代表人身份证'], natural: ['身份证'] },
  opposing: { legal: ['营业执照'], natural: ['身份证'] },
}
const SPECIALIZED_KINDS = ['authorization', 'preservation', 'supplementary']
const PENDING_VALUE = '【待核实】'

let specializedTemplatesRootCache
function specializedTemplatesRoot() {
  if (specializedTemplatesRootCache) return specializedTemplatesRootCache
  const relative = join('packaging', 'assets-src', 'skills', 'legal_document_formatting', 'templates', 'cn-specialized')
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let level = 0; level < 10; level++) {
    const candidate = join(dir, relative)
    if (existsSync(candidate)) { specializedTemplatesRootCache = candidate; return candidate }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

const todayStamp = () => {
  const d = new Date(), pad = (v) => String(v).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
}

const fillValue = (value, missing, label) => {
  const text = value === undefined || value === null ? '' : String(value).trim()
  if (text === '') { if (label && !missing.includes(label)) missing.push(label); return PENDING_VALUE }
  return text
}

const rowToView = (row) => ({
  ok: true, packageId: row.id, caseId: row.case_id, kind: row.kind, status: row.status,
  externalSendBlocked: !!row.external_send_blocked,
  files: JSON.parse(row.files_json || '[]'), missing: JSON.parse(row.missing_json || '[]'),
  createdAt: row.created_at, updatedAt: row.updated_at,
})

async function renderSpecialized(executeTemplateFill, templateName, values, exec) {
  const root = specializedTemplatesRoot()
  if (!root) fail('专用材料模板目录缺失（cn-specialized）', 503, 'specialized_templates_missing')
  const available = Array.isArray(exec?.availableTemplates) ? exec.availableTemplates : null
  if (available && !available.includes(templateName)) {
    fail(`未绑定模板「${SPECIALIZED_TEMPLATE_LABELS[templateName] ?? templateName}」`, 409, 'specialized_template_missing')
  }
  const dir = mkdtempSync(join(tmpdir(), 'juscite-specialized-'))
  const src = join(dir, templateName), out = join(dir, 'out.docx'), valuesPath = join(dir, 'values.json')
  try {
    writeFileSync(src, readFileSync(join(root, templateName)), { flag: 'wx' })
    writeFileSync(valuesPath, JSON.stringify(values ?? {}), { flag: 'wx' })
    const outcome = await executeTemplateFill({
      kind: 'docx', operation: 'template-fill',
      args: ['--engine', 'docxtpl', '--input', src, '--values', valuesPath, '--output', out],
    }, exec?.exec)
    if (outcome?.isError || outcome?.output?.status !== 'ok') {
      fail(String(outcome?.output?.error || outcome?.output?.reason || 'docxtpl 渲染未完成'), 422, String(outcome?.output?.code || 'specialized_render_failed'))
    }
    const bytes = readFileSync(out)
    if (!bytes.length || bytes.subarray(0, 2).toString('ascii') !== 'PK') fail('docxtpl 未产出可读 DOCX', 422, 'specialized_render_failed')
    return bytes
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function trySpecializedFile(deps, packageId, caseId, filename, label, tplName, values, exec) {
  try {
    const bytes = await renderSpecialized(deps.executeTemplateFill, tplName, values, exec)
    const written = await deps.docx.registerGenerated({
      filename, contentBase64: bytes.toString('base64'), caseId,
      sourceOf: `专用材料包：${label}（${packageId}）`, deliverableBatch: packageId,
    })
    return { label, filename, documentId: written.document.id, revision: written.revision, status: 'ok' }
  } catch (error) {
    return { label, filename, status: 'failed', code: String(error?.code || 'specialized_render_failed'),
      error: error instanceof Error ? error.message : String(error) }
  }
}

function checkAuthCerts(clients, opponents, certificates, missing) {
  const hasCert = (name, label) => certificates.some((r) => r && String(r.holder ?? '').trim() === name && String(r.type ?? '') === label && r.present === true)
  for (const [groupKey, group] of [['our', clients], ['opposing', opponents]]) {
    for (const party of group) {
      const name = String(party?.name ?? '').trim()
      if (!name) fail('当事人缺少姓名/名称', 400, 'party_name_required')
      for (const label of SPECIALIZED_REQUIRED_CERTS[groupKey][party.type === 'legal' ? 'legal' : 'natural']) {
        if (!hasCert(name, label)) missing.push(`缺少${name}的${label}`)
      }
    }
  }
}

const formatClientInfo = (party) => [
  String(party.name ?? '').trim(),
  party.idNumber ? `身份证号/信用代码：${String(party.idNumber).trim()}` : '',
  party.address ? `住所地：${String(party.address).trim()}` : '',
].filter(Boolean).join('，')

async function buildAuthorization(deps, input, missing, files, exec, packageId) {
  const clients = Array.isArray(input.clients) ? input.clients : []
  if (!clients.length) fail('没有我方当事人，无法生成授权委托材料', 400, 'no_our_parties')
  const opponents = Array.isArray(input.opponents) ? input.opponents : []
  const lawyer = input.lawyer && typeof input.lawyer === 'object' ? input.lawyer : {}
  const cause = String(input.cause ?? '').trim(), court = String(input.court ?? '').trim(), today = todayStamp()
  checkAuthCerts(clients, opponents, Array.isArray(input.certificates) ? input.certificates : [], missing)
  const clientNames = clients.map((p) => String(p.name).trim())
  const opponentNames = opponents.map((p) => String(p.name).trim()).filter(Boolean)
  const poaValuesFor = (clientLabel) => ({
    授权委托书_委托人信息: clientLabel,
    授权委托书_受托人信息: fillValue(lawyer.name, missing, '受托律师（不得从附件猜测）') + (lawyer.license ? `（执业证号：${String(lawyer.license).trim()}）` : ''),
    案件对方当事人名称: opponentNames.join('、') || PENDING_VALUE,
    案件案由: fillValue(cause, missing, '案件案由'),
    授权委托书_代理事项: fillValue(input.matters, missing, '授权权限（代理事项）——空白不外发'),
    授权委托书_委托人签名盖章信息: '（待委托人签名/盖章）',
  })
  const poaEntries = input.mode === 'combined'
    ? [[`授权委托书V1_${today}.docx`, clients.map(formatClientInfo).join('；')]]
    : clients.map((p) => [clients.length === 1 ? `授权委托书V1_${today}.docx` : `授权委托书（${String(p.name ?? '').trim()}）V1_${today}.docx`, formatClientInfo(p)])
  for (const [fn, label] of poaEntries) {
    files.push(await trySpecializedFile(deps, packageId, input.caseId, fn, '授权委托书', '授权委托书.docx', poaValuesFor(label), exec))
  }
  const letterValues = {
    年份: String(new Date().getFullYear()), 案件审理机构: fillValue(court, missing, '案件审理机构'),
    案件委托人名称: clientNames.join('、') || PENDING_VALUE, 案件律师姓名: fillValue(lawyer.name, missing, '案件律师姓名'),
    案件对方当事人名称: opponentNames.join('、') || PENDING_VALUE, 案件案由: fillValue(cause, missing, '案件案由'),
    案件当前阶段: fillValue(input.stage, missing, '案件当前阶段'),
    律师姓名及联系方式: fillValue(lawyer.name, missing, '案件律师姓名') + (lawyer.phone ? `，电话 ${String(lawyer.phone).trim()}` : ''),
    指定日期: fillValue(input.issueDate, missing, '签发日期（律师确认）'),
  }
  files.push(await trySpecializedFile(deps, packageId, input.caseId, `所函V1_${today}.docx`, '所函', '所函.docx', letterValues, exec))
  for (const party of clients.filter((p) => p.type === 'legal')) {
    const vals = {
      法定代表人姓名: fillValue(party.legalRep, missing, `${party.name}的法定代表人姓名`),
      法人名称: String(party.name ?? '').trim(), 指定日期: fillValue(input.issueDate, missing, '签发日期（律师确认）'),
    }
    files.push(await trySpecializedFile(deps, packageId, input.caseId, `法定代表人身份证明书（${party.name}）V1_${today}.docx`, '法定代表人身份证明书', '法定代表人身份证明书.docx', vals, exec))
  }
  return { externalSendBlocked: String(input.matters ?? '').trim() === '' }
}

async function buildPreservation(deps, input, missing, files, exec, packageId) {
  const respondents = (Array.isArray(input.respondents) ? input.respondents : []).map((r) => String(r?.name ?? r ?? '').trim()).filter(Boolean)
  if (!respondents.length) fail('案件没有被申请人，无法生成财产保全材料', 400, 'no_respondents')
  const today = todayStamp(), court = String(input.court ?? '').trim(), clues = Array.isArray(input.clues) ? input.clues : []
  const clueText = (name) => clues.filter((r) => String(r?.respondent ?? '').trim() === name).map((r) => String(r.clue ?? '').trim()).filter(Boolean).join('；')
  const partyInfo = (Array.isArray(input.applicants) ? input.applicants : []).map((r) => String(r ?? '').trim()).filter(Boolean).join('；')
    || fillValue(input.applicant, missing, '申请人（我方当事人）')
  for (const name of respondents) if (!clueText(name)) missing.push(`被申请人${name}暂无财产线索，请补充`)
  const pVals = {
    财产保全申请书当事人信息: `申请人：${partyInfo}；被申请人：${respondents.join('、')}`,
    财产保全申请书保全金额: fillValue(input.preserveAmount, missing, '保全金额（律师确认，不自动决定冻结额）'),
    审理机构: fillValue(court, missing, '案件审理机构'), 财产保全申请书签名盖章信息: '（待申请人签名/盖章）',
    财产保全申请书财产线索: respondents.map((n) => `${n}：${clueText(n) || PENDING_VALUE}`).join('\n'),
  }
  files.push(await trySpecializedFile(deps, packageId, input.caseId, `财产保全申请书V1_${today}.docx`, '财产保全申请书', '财产保全申请书.docx', pVals, exec))
  if (exec.availableTemplates && !exec.availableTemplates.includes('暂缓送达申请书.docx')) missing.push('暂缓送达申请书（案件未绑定模板）')
  const dVals = { 财产保全申请书当事人信息: pVals['财产保全申请书当事人信息'], 审理机构: pVals['审理机构'], 财产保全申请书签名盖章信息: '（待申请人签名/盖章）' }
  files.push(await trySpecializedFile(deps, packageId, input.caseId, `暂缓送达申请书V1_${today}.docx`, '暂缓送达申请书', '暂缓送达申请书.docx', dVals, exec))
  return {}
}

async function buildSupplementary(deps, input, missing, files, exec, packageId) {
  const today = todayStamp(), agreementName = String(input.agreementName ?? '').trim()
  if (!agreementName) fail('请提供补充协议名称', 400, 'agreement_name_required')
  const principals = Array.isArray(input.principals) ? input.principals : [], opposing = Array.isArray(input.opposing) ? input.opposing : []
  if (!principals.length || !opposing.length) fail('请确认补充协议双方参与方（独立于主合同，如实照录）', 400, 'parties_required')
  const fmtParty = (r) => (typeof r === 'object' && r !== null ? [String(r.name ?? '').trim(), r.info ? String(r.info).trim() : ''].filter(Boolean).join('，') : String(r ?? ''))
  const principalNames = principals.map((r) => String(r?.name ?? r ?? '').trim()).filter(Boolean)
  const values = {
    补充协议名称: agreementName, 年份: String(new Date().getFullYear()),
    补充协议委托人信息: principals.map(fmtParty).join('；') || PENDING_VALUE,
    补充协议委托人主体信息条款: fillValue(input.principalClause, missing, '委托人主体信息条款'),
    补充协议对方当事人主体信息条款: fillValue(input.opposingClause || opposing.map(fmtParty).join('；'), missing, '对方当事人主体信息条款'),
    补充协议份数: fillValue(input.copies, missing, '补充协议份数'), 补充协议委托人数量: String(principalNames.length),
    补充协议委托人签名盖章信息: '（待委托人签名/盖章）', 指定日期: fillValue(input.signDate, missing, '签署日期'),
  }
  const filename = `补充协议${agreementName}（${String(input.contractName ?? '').trim() || '未命名合同'}）V1_${today}.docx`
  files.push(await trySpecializedFile(deps, packageId, input.caseId, filename, '补充协议', '补充协议.docx', values, exec))
  return {}
}

const SPECIALIZED_BUILDERS = { authorization: buildAuthorization, preservation: buildPreservation, supplementary: buildSupplementary }
const MISSING_TITLES = { authorization: '当前授权手续所缺材料', preservation: '当前保全手续所缺材料', supplementary: '本次补充协议所缺信息' }

export function createSpecializedPackagesService({ db, docs, docx, executeTemplateFill }) {
  db.exec(`CREATE TABLE IF NOT EXISTS doc_specialized_packages(id TEXT PRIMARY KEY, case_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, status TEXT NOT NULL, external_send_blocked INTEGER NOT NULL DEFAULT 0, files_json TEXT NOT NULL DEFAULT '[]', missing_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
  const deps = { db, docs, docx, executeTemplateFill }
  return {
    async buildSpecializedPackage(input = {}, exec = {}) {
      const kind = String(input.kind ?? '')
      if (!SPECIALIZED_KINDS.includes(kind)) fail(`kind 只支持 ${SPECIALIZED_KINDS.join('/')}（收到 ${kind}）`)
      const caseId = String(input.caseId ?? ''), packageId = newId('sp'), files = [], missing = [], startedAt = nowIso()
      const renderExec = { availableTemplates: Array.isArray(input.availableTemplates) ? input.availableTemplates : null, exec: { signal: exec.signal } }
      const flags = await SPECIALIZED_BUILDERS[kind](deps, input, missing, files, renderExec, packageId)
      const externalSendBlocked = Boolean(flags.externalSendBlocked)
      if (missing.length) {
        const title = MISSING_TITLES[kind]
        const created = docs.createDocument({ title, kind: '清单', case_id: caseId, content: `# ${title}\n\n${missing.map((l) => `- ${l}`).join('\n')}\n`, artifact_role: 'deliverable', source_of: `专用材料包缺件清单（${packageId}）`, deliverable_batch: packageId })
        files.push({ label: '缺件清单', filename: `${title}.md`, documentId: created.id, revision: created.revision, status: 'ok' })
      }
      const status = missing.length || files.some((r) => r.status !== 'ok') ? 'partial' : 'complete', stamp = nowIso()
      db.prepare(`INSERT INTO doc_specialized_packages (id, case_id, kind, status, external_send_blocked, files_json, missing_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(packageId, caseId, kind, status, externalSendBlocked ? 1 : 0, JSON.stringify(files), JSON.stringify(missing), startedAt, stamp)
      return { ok: true, packageId, kind, caseId, status, externalSendBlocked, files, missing, savedAt: stamp }
    },
    getSpecializedPackage(query = {}) {
      const row = db.prepare('SELECT * FROM doc_specialized_packages WHERE id = ?').get(String(query.id ?? ''))
      if (!row) fail(`专用材料包不存在: ${query.id ?? ''}`, 404)
      return rowToView(row)
    },
    listSpecializedPackages(query = {}) {
      const caseId = String(query.caseId ?? '')
      const rows = caseId === ''
        ? db.prepare('SELECT * FROM doc_specialized_packages ORDER BY created_at DESC LIMIT 200').all()
        : db.prepare('SELECT * FROM doc_specialized_packages WHERE case_id = ? ORDER BY created_at DESC LIMIT 200').all(caseId)
      return { ok: true, items: rows.map(rowToView) }
    },
  }
}
