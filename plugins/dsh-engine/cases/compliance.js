/**
 * Compliance matters（P02-W13）——PIPL/GDPR/EU AI Act/NIS2 合规分诊与事件应对事项。
 *
 * 方法资产 = 九份 mike-workflows SKILL.md 逐字复制件
 * （packaging/assets-src/skills/<framework>/SKILL.md；来源与许可见各目录 SOURCE.md
 * 与 plugins/dsh-engine/PROVENANCE.md）。本模块只保存结构化状态：
 * 事实输入（facts）/判断草稿（draft）/法源引用（citations）/人工决定（decision）
 * 分开存（设计规则 SD02），每字段法源引用与 [TO VERIFY] 旗随行；
 * 缺关键事实记 gap 不闭合结论（缺口卡而非结论）；导出只产数据不产 DOCX
 * （文书归 docs 插件）；外发沿现 cases/mail 确认/队列行为，本模块不发送。
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { NamedApiError, invalid } from './lib/shared.js'
import { checkRevision, createBufferedRoute, notFound, patchTexts, pickTexts, revConflict, runImmediate } from './lib/contracts/http.js'
import { businessRequest } from './leads.js'

/** 九个方法（framework = SKILL 目录名）：具名字段沿施工单记录卡；
 * required = 缺失即记 gap 的关键事实；conclusions = 依赖 required 的结论字段。 */
export const COMPLIANCE_METHODS = {
  'pipl-cross-border-triage': {
    label: 'PIPL 个人信息出境路径分诊（Art.38–40 与 2024 出境规定）',
    facts: ['CIIO', 'sensitive', 'important', 'annualCount', 'FTZ', 'exemption', 'sourceAsOf'],
    draft: ['path', 'Art39', 'Art55'], required: ['CIIO', 'annualCount'], conclusions: ['path'],
    citations: ['PIPL Art.4', 'PIPL Art.28', 'PIPL Art.38', 'PIPL Art.39', 'PIPL Art.40', 'PIPL Art.55(4)', '出境规定 Art.3/5/6/7/8/9'],
  },
  'pipl-impact-assessment': {
    label: 'PIPL 55-56 条影响评估（PIPIA）',
    facts: ['trigger5'], draft: ['purposeNecessity', 'rightsRisk', 'measures', 'residualAcceptance', 'processingRecord', 'retention'],
    required: ['trigger5'], conclusions: ['purposeNecessity', 'rightsRisk', 'measures'],
    citations: ['PIPL Art.55', 'PIPL Art.56', 'PIPL Art.5（豁免出境仍评估）'],
  },
  'pipl-incident-notification': {
    label: 'PIPL 57 条事件通知树',
    facts: ['occurredOrMay', 'type', 'remedial', 'authority', 'individualException', 'overlays'],
    draft: ['notices', 'internalRecord'], required: ['occurredOrMay', 'authority'], conclusions: ['notices'],
    citations: ['PIPL Art.57', 'PIPL Art.57 例外（有效避免损害）'],
  },
  'pipl-individual-rights-requests': {
    label: 'PIPL 44-50 条权利请求处理',
    facts: ['receiptDate', 'right', 'identityEvidence', 'Article47', 'refusalBasis', 'deadlineSource'],
    draft: ['actualAction', 'reply'], required: ['receiptDate', 'right'], conclusions: ['actualAction', 'reply'],
    citations: ['PIPL Art.44–50', 'PIPL Art.47（删除事由）', 'PIPL Art.50（拒绝须说明）'],
  },
  'gdpr-breach-notification': {
    label: 'GDPR 33-34 条泄露通知决策树',
    facts: ['incident', 'awareness', 'timezone', 'risk'], draft: ['Article33', 'Article34', 'phases', 'register', 'actualReceipt'],
    required: ['awareness'], conclusions: ['Article33', 'Article34'],
    citations: ['GDPR Art.4(12)', 'GDPR Art.33', 'GDPR Art.34', 'EDPB Guidelines 9/2022'],
  },
  'gdpr-data-subject-requests': {
    label: 'GDPR 数据主体请求处理（Art.12、15–22）',
    facts: ['originalReceipt', 'identityNeeded', 'right', 'exemption', 'exportSource'],
    draft: ['monthDeadline', 'extensionNotice', 'outcome'], required: ['originalReceipt', 'right'], conclusions: ['outcome'],
    citations: ['GDPR Art.12', 'GDPR Art.15–22', 'EDPB Guidelines 01/2022', 'Reg (EEC) No 1182/71'],
  },
  'gdpr-dpia': {
    label: 'GDPR DPIA 阈值判定与起草（Art.35）',
    facts: ['thresholdRoutes', 'nationalList', 'criteria9'], draft: ['pillars4', 'DPO', 'consultation', 'residualRisk'],
    required: ['thresholdRoutes'], conclusions: ['consultation', 'residualRisk'],
    citations: ['GDPR Art.35(3)', 'GDPR Art.35(7)', 'GDPR Art.36', 'WP248'],
  },
  'eu-ai-act-triage': {
    label: 'EU AI Act 八问分流（Reg (EU) 2024/1689）',
    facts: ['systemPurpose', 'definition', 'prohibitions', 'highRisk', 'GPAI', 'transparency', 'operator', 'Article25', 'FRIA'],
    draft: ['dateMap'], required: ['definition'], conclusions: ['dateMap'],
    citations: ['Art.3(1)', 'Art.5', 'Art.6+Annex I/III', 'Chapter V (GPAI)', 'Art.50', 'Art.25', 'Art.27 (FRIA)'],
  },
  'nis2-compliance-triage': {
    label: 'NIS2 范围与义务分诊（Directive (EU) 2022/2555）',
    facts: ['memberState', 'transposition', 'sector', 'size', 'essentialOrImportant', 'measures10', 'awareness', 'parallelClocks'],
    draft: ['management'], required: ['memberState', 'sector'], conclusions: ['management'],
    citations: ['NIS2 Art.2+Annex I/II', 'Art.21(2)', 'Art.23', 'Art.20', 'Art.34'],
  },
}

const FINAL_DECISIONS = ['decided', 'sent']
const ROLE_FIELDS = {
  controller: ['controller', 'jointController', 'purpose', 'subjects', 'dataCategories', 'recipients', 'erasure'],
  processor: ['processor', 'controllers', 'processingCategories'],
}
const COMMON_FIELDS = ['ownerRole', 'contact', 'representative', 'dpo', 'transfer', 'safeguards', 'security']
const EXCEPTIONS = ['risk', 'regular', 'special', 'criminal']
const SIGNALS = [...EXCEPTIONS, 'profiling', 'largeScaleSpecial', 'monitoring', 'contractGap']
const flagOf = (v) => (typeof v === 'boolean' ? v : 'unknown')

/** GDPR Art.33(1)：72 小时自知悉（awareness）起算而非事故发生时点。 */
export function gdprBreachDeadline(awarenessIso) {
  const at = new Date(String(awarenessIso ?? ''))
  if (Number.isNaN(at.getTime())) return null
  return {
    awareness: at.toISOString(), deadline: new Date(at.getTime() + 72 * 3600 * 1000).toISOString(),
    basis: 'GDPR Art.33(1)：72 小时自 controller 知悉（awareness）起算，非自事故发生时点起算',
  }
}

/** GDPR Art.12(3)：自收件起一个月（可再延两个月），沿 Reg (EEC) No 1182/71 第 3 条。 */
export function gdprMonthDeadline(receiptDate, months = 1) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(receiptDate ?? ''))
  if (!m) return null
  const year = Number(m[1]), month = Number(m[2]), dayIn = Number(m[3])
  const target = new Date(Date.UTC(year, month - 1 + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  const pad = (n) => String(n).padStart(2, '0')
  return {
    deadline: `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(Math.min(dayIn, lastDay))}`,
    basis: `GDPR Art.12(3)：自收件起 ${months} 个日历月（Reg (EEC) No 1182/71 第 3 条：${year}-${m[2]}-${m[3]} 收件${dayIn > lastDay ? '，该月无对应日取月末' : ''}）`,
  }
}

const rowOf = (row) => row && {
  id: row.id, caseId: row.case_id, framework: row.framework, title: row.title,
  facts: JSON.parse(row.facts_json), draft: JSON.parse(row.draft_json),
  citations: JSON.parse(row.citations_json), decision: JSON.parse(row.decision_json),
  sourceRevision: row.source_revision, createdBy: row.created_by,
  revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
}
const getMatter = (db, id) => {
  const row = db.prepare('SELECT * FROM compliance_matters WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('合规事项不存在')
  return row
}
const toVerify = (value) => JSON.stringify(value).includes('[TO VERIFY]')

function clockOf(framework, facts) {
  if (framework === 'gdpr-breach-notification' && String(facts.awareness ?? '').trim()) {
    const clock = gdprBreachDeadline(facts.awareness)
    if (clock) return { breachDeadline: clock }
  }
  if (framework === 'gdpr-data-subject-requests' && String(facts.originalReceipt ?? '').trim()) {
    const month = gdprMonthDeadline(facts.originalReceipt, 1)
    if (month) return { monthDeadline: month, extensionDeadline: gdprMonthDeadline(facts.originalReceipt, 3) }
  }
  return null
}

function gateCompliance(framework, facts, draft, decision) {
  const spec = COMPLIANCE_METHODS[framework]
  for (const key of spec.conclusions) {
    if (!String(draft[key] ?? '').trim()) continue
    const missing = spec.required.filter((r) => !String(facts[r] ?? '').trim())
    if (missing.length) throw invalid(`缺关键事实 ${missing.join('/')}，先补事实或留缺口，不能给 ${key} 结论`)
  }
  if (FINAL_DECISIONS.includes(decision?.state) && toVerify({ facts, draft })) {
    throw invalid('存在 [TO VERIFY] 待核项，不能标记已决定/已外发；消除待核或保留缺口后再核销')
  }
}

function presentMatter(db, id) {
  const row = rowOf(getMatter(db, id))
  const gaps = COMPLIANCE_METHODS[row.framework].required.filter((key) => !String(row.facts[key] ?? '').trim())
  return { ...row, gaps, toVerify: toVerify({ facts: row.facts, draft: row.draft }), computed: clockOf(row.framework, row.facts) }
}

function addComplianceMatter(db, cases, input) {
  return runImmediate(db, () => {
    const framework = String(input?.framework ?? ''), spec = COMPLIANCE_METHODS[framework]
    if (!spec) throw invalid(`framework 必须是九个方法之一：${Object.keys(COMPLIANCE_METHODS).join('/')}`)
    const caseId = String(input?.caseId ?? '').trim()
    if (caseId && !cases.get(caseId)) throw invalid('关联案件不存在')
    const title = String(input?.title ?? '').trim()
    if (!title) throw invalid('请填写事项标题')
    const facts = pickTexts(input?.facts ?? {}, spec.facts, 'facts')
    const draft = pickTexts(input?.draft ?? {}, spec.draft, 'draft')
    const decision = input?.decision && typeof input.decision === 'object' ? input.decision : { state: '' }
    gateCompliance(framework, facts, draft, decision)
    const now = Date.now(), id = `comp_${randomUUID()}`
    db.prepare(`INSERT INTO compliance_matters(id,case_id,framework,title,facts_json,draft_json,citations_json,decision_json,source_revision,created_by,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?)`)
      .run(id, caseId, framework, title, JSON.stringify(facts), JSON.stringify(draft), JSON.stringify(input?.citations ?? spec.citations), JSON.stringify(decision),
        String(input?.sourceRevision ?? 'mike-workflows@20bed204/skill@1.0.0'), String(input?.createdBy ?? '').trim(), now, now)
    cases.appendAudit('compliance.create', id, { caseId, framework })
    return presentMatter(db, id)
  })
}

function updateComplianceMatter(db, cases, input) {
  return runImmediate(db, () => {
    const row = getMatter(db, input?.id)
    checkRevision(row, input?.expectedRevision, '修改须携带 expectedRevision 版本号', '记录已被另一窗口修改，请刷新核对后保稿')
    const spec = COMPLIANCE_METHODS[row.framework], prior = rowOf(row)
    const facts = { ...prior.facts, ...patchTexts(input?.facts ?? {}, spec.facts, 'facts') }
    const draft = { ...prior.draft, ...patchTexts(input?.draft ?? {}, spec.draft, 'draft') }
    let decision = prior.decision
    if (input?.decision && typeof input.decision === 'object') {
      if (input.decision.state !== undefined && input.decision.state !== '' && !FINAL_DECISIONS.includes(input.decision.state)) throw invalid('decision.state 只能是 decided/sent 或留空')
      decision = { ...prior.decision, ...input.decision }
    }
    gateCompliance(row.framework, facts, draft, decision)
    if (input?.citations !== undefined && !Array.isArray(input.citations)) throw invalid('citations 须为法源引用字符串数组')
    const citations = input?.citations ?? prior.citations
    db.prepare('UPDATE compliance_matters SET facts_json=?,draft_json=?,citations_json=?,decision_json=?,source_revision=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(JSON.stringify(facts), JSON.stringify(draft), JSON.stringify(citations), JSON.stringify(decision), String(input?.sourceRevision ?? prior.sourceRevision), Date.now(), row.id)
    cases.appendAudit('compliance.update', row.id, { caseId: row.case_id, framework: row.framework })
    return presentMatter(db, row.id)
  })
}

function listComplianceMatters(db, filters = {}) {
  return db.prepare('SELECT * FROM compliance_matters ORDER BY updated_at DESC,id').all()
    .filter((row) => (!filters.framework || row.framework === filters.framework)
      && (filters.caseId === undefined || filters.caseId === null || filters.caseId === '' || row.case_id === filters.caseId))
    .map((row) => presentMatter(db, row.id))
}

/**
 * 合规事项服务：存现 cases registry 同一 node:sqlite 物理库。
 * @param {{ cases: { db: import('node:sqlite').DatabaseSync, get: (id: string) => unknown, appendAudit: (kind: string, subject: string, payload?: unknown) => unknown } }} deps - registry 装配段传入的 cases 服务。
 */
export function createComplianceService({ cases }) {
  const db = cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS compliance_matters(
    id TEXT PRIMARY KEY,case_id TEXT NOT NULL,framework TEXT NOT NULL,title TEXT NOT NULL,
    facts_json TEXT NOT NULL,draft_json TEXT NOT NULL,citations_json TEXT NOT NULL,decision_json TEXT NOT NULL,
    source_revision TEXT NOT NULL,created_by TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_compliance_case ON compliance_matters(case_id,framework)`)
  return {
    db, methods: COMPLIANCE_METHODS,
    matterAdd: (input) => addComplianceMatter(db, cases, input),
    matterUpdate: (input) => updateComplianceMatter(db, cases, input),
    matterGet: (id) => presentMatter(db, id),
    listByFramework: (filters) => listComplianceMatters(db, filters),
    matterExport: (filters = {}) => {
      const matters = listComplianceMatters(db, filters)
      return {
        ok: true, count: matters.length, contentType: 'application/json',
        filename: `compliance-matters-${new Date().toISOString().slice(0, 10)}.json`,
        base64: Buffer.from(JSON.stringify({ exportedAt: new Date().toISOString(), matters }, null, 1), 'utf8').toString('base64'),
      }
    },
  }
}

/** 挂载合规面：五条 exact 路由 + compliance_matter_update 工具。 */
export function mountCompliance(ctx, service) {
  const route = createBufferedRoute(ctx, '/api/juscite-cases/compliance')
  route('/matters', ['GET', 'HEAD', 'POST'], (request, input) => {
    if (request.method === 'POST') return { matter: service.matterAdd(input) }
    const q = new URL(request.url).searchParams
    return { matters: service.listByFramework({ framework: q.get('framework') ?? '', caseId: q.get('caseId') ?? '' }) }
  })
  route('/methods', ['GET', 'HEAD'], () => ({ methods: service.methods }))
  route('/matters/update', ['POST'], (_req, input) => ({ matter: service.matterUpdate(input) }))
  route('/matters/item', ['GET', 'HEAD'], (req) => ({ matter: service.matterGet(new URL(req.url).searchParams.get('id')) }))
  route('/matters/export', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams
    return service.matterExport({ framework: q.get('framework') ?? '', caseId: q.get('caseId') ?? '' })
  })
  ctx.tools.register(defineTool({
    name: 'compliance_matter_update',
    description: '更新案件非诉页合规事项（PIPL 出境/影响评估/事件通知/权利请求、GDPR 泄露/数据主体/DPIA、EU AI Act、NIS2）：按方法具名字段写入事实与判断草稿，缺关键事实记缺口，CAS 版本冲突返回 409。不外发、不下法律结论。',
    parameters: {
      id: { type: 'string', required: true, description: '合规事项 id.' },
      expectedRevision: { type: 'integer', required: true, description: '当前版本号（CAS）.' },
      facts: { type: 'object', required: false, additionalProperties: true, description: '事实输入字段（方法具名字段→文本；非文本服务端具名拒绝）.' },
      draft: { type: 'object', required: false, additionalProperties: true, description: '判断草稿字段（方法具名字段→文本）.' },
      decision: {
        type: 'object', required: false, additionalProperties: false,
        properties: { state: { type: 'string', required: false, description: 'decided / sent / 留空.' }, by: { type: 'string', required: false, description: '决定人.' }, note: { type: 'string', required: false, description: '备注.' } },
        description: '人工决定；存在 [TO VERIFY] 时禁止终态.',
      },
    },
    async execute(args) {
      const matter = service.matterUpdate({ id: args?.id, expectedRevision: args?.expectedRevision, facts: args?.facts, draft: args?.draft, decision: args?.decision })
      return { matter, gaps: matter.gaps, toVerify: matter.toVerify }
    },
    presentCall: () => ({ card: 'generic', title: '合规事项更新', kind: 'write' }),
  }))
}

function assessActivity(input) {
  const role = input.role
  if (!Object.hasOwn(ROLE_FIELDS, role) || !input.activityId?.trim()) throw invalid('请指定活动编号和角色')
  const fields = {}, states = {}
  for (const key of [...COMMON_FIELDS, ...ROLE_FIELDS[role]]) {
    const value = input.fields?.[key]?.trim()
    fields[key] = value || ''
    states[key] = !value ? 'missing' : /^unknown$|^未知$/i.test(value) ? 'unknown' : input.checked?.includes(key) ? 'checked' : 'unverified'
  }
  const checks = Object.fromEntries(SIGNALS.map((key) => [key, flagOf(input.checks?.[key])]))
  const staff = input.staff ?? ''
  if (staff !== '' && (!Number.isSafeInteger(staff) || staff < 0)) throw invalid('员工人数需要非负整数或留空')
  const conditions = { atLeast250: staff === '' ? 'unknown' : staff >= 250 }
  for (const key of EXCEPTIONS) conditions[key] = checks[key]
  const flags = Object.values(conditions)
  const exemption = flags.includes(true) ? 'excluded' : flags.includes('unknown') ? 'unknown' : 'review'
  const tasks = []
  if ([checks.risk, checks.profiling, checks.largeScaleSpecial, checks.monitoring].includes(true)) tasks.push('DPIA')
  if (checks.contractGap === true || (role === 'processor' && checks.contractGap === 'unknown')) tasks.push('DPA')
  return { activityId: input.activityId.trim(), role, fields, states, staff, checks, conditions, exemption, tasks, status: Object.values(states).every((v) => v === 'checked') ? 'checked' : 'review' }
}

const caseProjects = (db, id) => db.prepare('SELECT id,title FROM nonlit_projects WHERE case_id=?').all(id)
const assertCaseProject = (db, input) => { if (!caseProjects(db, input.caseId).some((p) => p.id === input.projectId)) throw notFound('本案无该项目') }
const listGdprActivities = (db, input) => db.prepare('SELECT snapshot FROM gdpr_activities WHERE project_id=? AND case_id=? ORDER BY activity_id,controller_or_processor')
  .all(input.projectId, input.caseId).map((r) => JSON.parse(r.snapshot))

function saveGdprActivity(db, input, { actor }) {
  assertCaseProject(db, input)
  const facts = assessActivity(input)
  return runImmediate(db, () => {
    const old = listGdprActivities(db, input).find((row) => row.activityId === facts.activityId && row.role === facts.role)
    if ((old?.revision ?? 0) !== input.expectedRevision || (input.id && input.id !== old?.id)) throw revConflict('活动版本已变更')
    const activity = { ...facts, id: old?.id ?? randomUUID(), projectId: input.projectId, revision: input.expectedRevision + 1 }
    const { id, revision } = activity, snapshot = JSON.stringify(activity), now = Date.now()
    db.prepare('INSERT INTO gdpr_activities VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,status=excluded.status,revision=excluded.revision,updated_at=excluded.updated_at')
      .run(id, input.projectId, input.caseId, facts.activityId, facts.role, snapshot, facts.status, revision, now, now)
    db.prepare('INSERT INTO gdpr_activity_revisions VALUES(?,?,?,?,?)').run(id, revision, snapshot, actor.principalId, now)
    db.prepare("UPDATE gdpr_review_tasks SET status='superseded' WHERE activity_id=? AND status='pending'").run(id)
    for (const kind of facts.tasks) db.prepare("INSERT INTO gdpr_review_tasks VALUES(?,?,?,'pending')").run(id, revision, kind)
    return { activity }
  })
}

async function exportGdprReport(db, input, { headers, signal, check }) {
  assertCaseProject(db, input)
  const reportId = input.reportId || randomUUID()
  const prior = input.reportId && db.prepare('SELECT snapshot FROM gdpr_reports WHERE id=? AND case_id=? AND project_id=?').get(reportId, input.caseId, input.projectId)
  if (input.reportId && !prior) throw notFound('报告不存在')
  const activities = prior ? JSON.parse(prior.snapshot) : listGdprActivities(db, input)
  if (!activities.length) throw invalid('尚无处理活动')
  const rows = [['活动', '角色', '版本', '字段', '登记值', '核验状态', '30(5)待核', '关联待办']]
  for (const a of activities) {
    for (const [key, value] of Object.entries({ ...a.fields, staff: a.staff, ...a.checks, ...a.conditions })) {
      rows.push([a.activityId, a.role, String(a.revision), key, String(value), a.states[key] ?? (value === 'unknown' || value === '' ? 'unknown' : 'recorded'), a.exemption, a.tasks.join('、')])
    }
  }
  const markdown = ['# 处理活动登记 · 仅核对字段，不认定措施有效或个人实际数据', '', ...rows.map((row) => '| ' + row.map((s) => s.replace(/[\\|<>]/g, '\\$&').replace(/\r?\n/g, ' ')).join(' | ') + ' |')]
  markdown.splice(3, 0, '|' + rows[0].map(() => '---').join('|') + '|')
  const xlsx = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/write/export', { format: 'xlsx', sheets: [{ name: '处理活动', rows }] }, headers, signal)
  if (!xlsx.contentBase64) throw new NamedApiError('dependency_unavailable', 'XLSX 生成失败', 502)
  await check(); assertCaseProject(db, input)
  if (!prior) db.prepare('INSERT INTO gdpr_reports VALUES(?,?,?,?,?)').run(reportId, input.caseId, input.projectId, JSON.stringify(activities), Date.now())
  return { reportId, activities, markdown: markdown.join('\n'), contentBase64: xlsx.contentBase64 }
}

export function mountCaseCompliance({ db }, route) {
  db.exec("CREATE TABLE IF NOT EXISTS gdpr_activities(id TEXT PRIMARY KEY,project_id TEXT,case_id TEXT,activity_id TEXT,controller_or_processor TEXT CHECK(controller_or_processor IN ('controller','processor')),snapshot TEXT,status TEXT,revision INTEGER,created_at INTEGER,updated_at INTEGER,UNIQUE(project_id,activity_id,controller_or_processor));" +
    'CREATE TABLE IF NOT EXISTS gdpr_activity_revisions(id TEXT,revision INTEGER,snapshot TEXT,actor TEXT,created_at INTEGER,PRIMARY KEY(id,revision));' +
    'CREATE TABLE IF NOT EXISTS gdpr_review_tasks(activity_id TEXT,revision INTEGER,kind TEXT,status TEXT,PRIMARY KEY(activity_id,revision,kind));' +
    'CREATE TABLE IF NOT EXISTS gdpr_reports(id TEXT PRIMARY KEY,case_id TEXT,project_id TEXT,snapshot TEXT,created_at INTEGER)')
  route('/compliance', 'view', (input) => {
    if (input.projectId) assertCaseProject(db, input)
    return {
      projects: caseProjects(db, input.caseId), activities: input.projectId ? listGdprActivities(db, input) : [],
      commonFields: COMMON_FIELDS, roleFields: ROLE_FIELDS, signals: SIGNALS,
      reports: input.projectId ? db.prepare('SELECT id,created_at FROM gdpr_reports WHERE case_id=? AND project_id=? ORDER BY created_at DESC').all(input.caseId, input.projectId) : [],
    }
  })
  route('/compliance/item', 'view', (input) => {
    assertCaseProject(db, input)
    const activity = listGdprActivities(db, input).find((row) => row.id === input.id)
    if (!activity) throw notFound('活动不存在')
    return { activity, history: db.prepare('SELECT * FROM gdpr_activity_revisions WHERE id=? ORDER BY revision').all(activity.id).map((r) => ({ ...r, snapshot: JSON.parse(r.snapshot) })) }
  })
  route('/compliance/activities/save', 'edit', (input, extra) => saveGdprActivity(db, input, extra))
  route('/compliance/report', 'export', (input, extra) => exportGdprReport(db, input, extra))
}
