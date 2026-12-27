/** P04-W07：用工与合规事项方法族的结构化状态面（A0335 分诊 / A0338 漂移 / A0341 diff /
 *  A0642 三段论 / N009 制度实施证据共用同一 assessments 表）。 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NamedApiError, invalid } from './lib/shared.js'
import { checkRevision, createBufferedRoute, notFound, runImmediate } from './lib/contracts/http.js'
import { businessRequest } from './leads.js'
import { requireCalendarDate } from './workbench.js'

const KINDS = ['use_case_triage', 'policy_monitor', 'policy_diff', 'legal_syllogism', 'regulation_implementation']
const INPUT_TYPES = ['policy', 'rule', 'material', 'assessment']
const FOUR_STATES = ['PROCEED', 'PIA_REQUIRED', 'DPIA_MANDATORY', 'STOP', 'NEEDS_INFO']
const RULE_STATUS = ['in_force', 'repealed', 'draft', 'comment_period', 'unknown']
const GAPS = ['none', 'partial', 'full', 'unknown']
const FACT_SOURCES = ['document', 'statement', 'adjudicated', 'counsel']
const REG_STEPS = ['drafted', 'announced_draft', 'published']
const SWEEP_FACES = ['policy', 'cmp', 'store_label', 'consent', 'sector_notice']
const SWEEP_RESULTS = ['success', 'fail', 'unconfigured']
const STEP_NAMES = { drafted: '起草', announced_draft: '拟公告', published: '发布' }
const today = () => new Date().toLocaleDateString('sv-SE')
const optDate = (v, label) => (v === '' || v === undefined || v === null ? '' : requireCalendarDate(v, label))
const asObj = (v, what) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid(`${what}须为对象`); return v }
const asArr = (v, what) => { if (!Array.isArray(v)) throw invalid(`${what}须为数组`); return v }
const optPosInt = (v, msg) => {
  const n = v === undefined || v === null || v === '' ? null : v
  if (n !== null && (!Number.isSafeInteger(n) || n < 1)) throw invalid(msg)
  return n
}

const parseInputRefs = (value) => asArr(value ?? [], '输入材料引用 input_refs').map((row, index) => {
  asObj(row, `输入材料引用第 ${index + 1} 项`)
  const type = row.type ?? 'material'
  if (!INPUT_TYPES.includes(type)) throw invalid(`输入材料引用第 ${index + 1} 项 type 闭集 ${INPUT_TYPES.join('/')}`)
  const documentId = typeof row.documentId === 'string' ? row.documentId.trim() : ''
  if (!documentId) throw invalid(`输入材料引用第 ${index + 1} 项须带 documentId（稳定引用；缺源按 UNKNOWN 待核另行显示，不阻断登记）`)
  const revision = optPosInt(row.revision, `输入材料引用第 ${index + 1} 项 revision 须为正整数`)
  return { type, documentId, revision, label: typeof row.label === 'string' ? row.label.trim() : '' }
})

const getRow = (db, id) => {
  const row = db.prepare('SELECT * FROM assessments WHERE id=?').get(String(id ?? ''))
  if (!row) throw notFound('评估记录不存在')
  return row
}
const assessRev = (row, expected) => checkRevision(row, expected, '修改须携带expectedRevision版本号', '评估已被另一窗口修改，请刷新核对')
const parseRow = (row) => ({ ...row, input_refs: JSON.parse(row.input_refs_json), result: JSON.parse(row.result_json), coverage: JSON.parse(row.coverage_json) })
const detailOf = (db, id) => parseRow(getRow(db, id))
const listAssessments = (db, projectId, kind) => db.prepare('SELECT * FROM assessments ORDER BY updated_at DESC,id').all()
  .filter((r) => (!projectId || r.project_id === projectId) && (!kind || r.kind === kind)).map(parseRow)

function saveRow(db, { id, projectId, kind, title, inputRefs, methodRef, result, coverage, status }) {
  const now = Date.now()
  if (id) {
    db.prepare('UPDATE assessments SET title=?,input_refs_json=?,method_ref=?,result_json=?,coverage_json=?,status=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(title, JSON.stringify(inputRefs), methodRef, JSON.stringify(result), JSON.stringify(coverage), status, now, id)
    return id
  }
  const newId = `assess_${randomUUID()}`
  db.prepare('INSERT INTO assessments(id,project_id,kind,title,input_refs_json,method_ref,result_json,coverage_json,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)')
    .run(newId, projectId, kind, title, JSON.stringify(inputRefs), methodRef, JSON.stringify(result), JSON.stringify(coverage), status, now, now)
  return newId
}

function handleSave(db, appendAudit, input) {
  return runImmediate(db, () => {
    const projectId = typeof input.project_id === 'string' ? input.project_id.trim() : ''
    if (!projectId) throw invalid('请指定顾问/非诉事项 project_id')
    if (!db.prepare('SELECT id FROM nonlit_projects WHERE id=?').get(projectId)) throw notFound('顾问/非诉事项不存在')
    const kind = input.kind
    if (!KINDS.includes(kind)) throw invalid(`评估类别 kind 闭集 ${KINDS.join('/')}`)
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (!title) throw invalid('请填写评估标题')
    const refs = parseInputRefs(input.input_refs), methodRef = typeof input.method_ref === 'string' ? input.method_ref.trim() : ''
    let row = null
    if (input.id) {
      row = getRow(db, input.id)
      if (row.project_id !== projectId) throw invalid('评估不属于该项目')
      if (row.kind !== kind) throw invalid('评估类别不可变：换类别请新建评估，不覆盖旧记录')
      assessRev(row, input.expectedRevision)
    }
    const id = saveRow(db, { id: row?.id, projectId, kind, title, inputRefs: refs, methodRef, result: row ? JSON.parse(row.result_json) : {}, coverage: row ? JSON.parse(row.coverage_json) : {}, status: row?.status ?? 'open' })
    appendAudit(row ? 'assessment.update' : 'assessment.create', id, { projectId, kind, title })
    return detailOf(db, id)
  })
}

function handleSweep(db, appendAudit, input) {
  return runImmediate(db, () => {
    const row = getRow(db, input.assessmentId)
    if (row.kind !== 'policy_monitor') throw invalid('漂移扫描只作用于 policy_monitor 评估')
    assessRev(row, input.expectedRevision)
    const mode = input.mode ?? 'required'
    if (!['required', 'advisable'].includes(mode)) throw invalid('扫描模式 mode 闭集 required/advisable')
    const faces = asArr(input.faces, '扫描面 faces').map((entry, i) => {
      asObj(entry, `扫描面第 ${i + 1} 项`)
      const name = typeof entry.name === 'string' ? entry.name : '', result = entry.result ?? 'unconfigured'
      if (!SWEEP_FACES.includes(name)) throw invalid(`扫描面第 ${i + 1} 项 name 闭集 ${SWEEP_FACES.join('/')}`)
      if (!SWEEP_RESULTS.includes(result)) throw invalid(`扫描面第 ${i + 1} 项 result 闭集 ${SWEEP_RESULTS.join('/')}`)
      return { name, result }
    })
    if (!faces.length) throw invalid('请至少登记一个扫描面')
    const artifactId = typeof input.artifactId === 'string' ? input.artifactId.trim() : ''
    const artifactRevision = optPosInt(input.revision, 'artifact revision 须为正整数')
    const coverage = JSON.parse(row.coverage_json), result = JSON.parse(row.result_json)
    coverage.sweeps = [...(coverage.sweeps ?? []), { at: today(), mode, artifactId, revision: artifactRevision, faces }]
    coverage.faces = { ...(coverage.faces ?? {}) }
    for (const face of faces) coverage.faces[face.name] = { lastResult: face.result, lastAt: today() }
    result.note = artifactId ? `已记录本次扫描产物 ${artifactId}${artifactRevision ? ' rev ' + artifactRevision : ''}。` : '此范围无新增'
    const failed = faces.filter((f) => f.result === 'fail').map((f) => f.name)
    if (failed.length) { result.blockers = failed; result.blockersNote = `面 ${failed.join('/')} 失败，未前移已审状态；缺面持续列未覆盖。` }
    const id = saveRow(db, { id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage, status: row.status })
    appendAudit('assessment.sweep', row.id, { mode, faces: faces.length, artifactId: artifactId || null, failed })
    return detailOf(db, id)
  })
}

function handleDiff(db, appendAudit, input) {
  return runImmediate(db, () => {
    const row = getRow(db, input.assessmentId)
    if (row.kind !== 'policy_diff') throw invalid('规则-政策 diff 只作用于 policy_diff 评估')
    assessRev(row, input.expectedRevision)
    const today0 = today()
    const gaps = asArr(input.rules, '规则对照 rules').map((entry, i) => {
      asObj(entry, `规则第 ${i + 1} 条`)
      const rule = typeof entry.rule === 'string' ? entry.rule.trim() : '', policy = typeof entry.policy === 'string' ? entry.policy.trim() : ''
      if (!rule || !policy) throw invalid(`规则第 ${i + 1} 条须带规则与政策两侧引用`)
      const status = entry.status ?? 'unknown', gap = entry.gap ?? 'unknown'
      if (!RULE_STATUS.includes(status)) throw invalid(`规则第 ${i + 1} 条 status 闭集 ${RULE_STATUS.join('/')}（未知状态不自动逾期）`)
      if (!GAPS.includes(gap)) throw invalid(`规则第 ${i + 1} 条 gap 闭集 ${GAPS.join('/')}`)
      const ruleRevision = optPosInt(entry.revision, `规则第 ${i + 1} 条 revision 须为正整数`)
      const asOf = optDate(entry.asOf, `规则第 ${i + 1} 条 asOf`), dueDate = optDate(entry.dueDate, `规则第 ${i + 1} 条起算日`), dueVerified = entry.dueVerified === true
      return {
        rule, policy, quoteRule: typeof entry.quoteRule === 'string' ? entry.quoteRule : '', quotePolicy: typeof entry.quotePolicy === 'string' ? entry.quotePolicy : '',
        gap, owner: typeof entry.owner === 'string' ? entry.owner.trim() : '', documentId: typeof entry.documentId === 'string' ? entry.documentId.trim() : '',
        revision: ruleRevision, status, asOf, dueDate, dueVerified, overdue: status === 'in_force' && dueVerified && dueDate !== '' && dueDate < today0,
      }
    })
    const index0 = asObj(input.policyIndex ?? { state: 'missing' }, '政策索引声明 policyIndex'), state = index0.state ?? 'missing'
    if (!['empty', 'read', 'missing'].includes(state)) throw invalid('政策索引 state 闭集 empty/read/missing（缺失/范围排除/未读与真正无匹配分开）')
    const count = index0.count === undefined || index0.count === null ? null : index0.count
    if (count !== null && (!Number.isSafeInteger(count) || count < 0)) throw invalid('政策索引 count 须为非负整数')
    const excluded = asArr(index0.excluded ?? [], '排除范围 excluded').map((e, i) => {
      asObj(e, `排除范围第 ${i + 1} 项`)
      const scope = typeof e.scope === 'string' ? e.scope.trim() : ''
      if (!scope) throw invalid(`排除范围第 ${i + 1} 项须带 scope`)
      return { scope, reason: typeof e.reason === 'string' ? e.reason.trim() : '' }
    })
    const result = JSON.parse(row.result_json), coverage = JSON.parse(row.coverage_json)
    result.gaps = gaps
    result.scope = {
      complete: state === 'read' && excluded.length === 0,
      note: state === 'empty' ? '政策索引为空：无法对照，不是「无匹配」。' : state === 'missing' ? '政策库缺失或未读：未对照，不是「无匹配」。'
        : gaps.length ? `已读 ${count ?? gaps.length} 份政策，逐项对照如下。` : `已读 ${count ?? 0} 份政策，此范围内无逐项匹配。`,
      ...(excluded.length ? { excluded } : {}),
    }
    coverage.index = { state, count, excluded }
    const id = saveRow(db, { id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage, status: row.status })
    appendAudit('assessment.diff', row.id, { rules: gaps.length, state, excluded: excluded.length })
    return detailOf(db, id)
  })
}

function handleTriage(db, appendAudit, input) {
  return runImmediate(db, () => {
    const row = getRow(db, input.assessmentId)
    if (row.kind !== 'use_case_triage') throw invalid('用例分诊只作用于 use_case_triage 评估')
    assessRev(row, input.expectedRevision)
    const activities = asArr(input.activities, '处理活动 activities').map((entry, i) => {
      asObj(entry, `活动第 ${i + 1} 项`)
      const activityId = typeof entry.activityId === 'string' ? entry.activityId.trim() : ''
      if (!activityId) throw invalid(`活动第 ${i + 1} 项须带 activityId`)
      let fourState = entry.fourState ?? 'NEEDS_INFO'
      if (!FOUR_STATES.includes(fourState)) throw invalid(`活动第 ${i + 1} 项 fourState 闭集 ${FOUR_STATES.join('/')}`)
      const lawBasis = asArr(entry.lawBasis ?? [], `活动 ${activityId} lawBasis`).map((b, bi) => {
        asObj(b, `活动 ${activityId} 法源第 ${bi + 1} 项`)
        const documentId = typeof b.documentId === 'string' ? b.documentId.trim() : ''
        if (!documentId) throw invalid(`活动 ${activityId} 法源第 ${bi + 1} 项须带 documentId`)
        return { documentId, revision: optPosInt(b.revision, `活动 ${activityId} 法源 revision 须为正整数`), asOf: optDate(b.asOf, `活动 ${activityId} 法源 asOf`), verified: b.verified === true }
      })
      const unchecked = lawBasis.filter((b) => !b.verified).length
      let needsInfo = typeof entry.needsInfo === 'string' ? entry.needsInfo.trim() : ''
      if (fourState === 'PROCEED' && (unchecked > 0 || lawBasis.length === 0)) {
        fourState = 'NEEDS_INFO'
        needsInfo = needsInfo || (lawBasis.length === 0 ? '法律依据缺源（工作地/数据不明等未澄清），不认定为可进行。' : `法律依据未核源（${unchecked} 项未核），不认定为可进行。`)
      }
      return {
        activityId, fourState, mandatory: entry.mandatory === true,
        triggers: asArr(entry.triggers ?? [], `活动 ${activityId} triggers`).map((t) => (typeof t === 'string' ? { ref: t } : asObj(t, `活动 ${activityId} 触发依据`))),
        lawBasis, lawBasisChecked: unchecked === 0 && lawBasis.length > 0,
        ...(needsInfo ? { needsInfo } : {}), ...(entry.notes !== undefined ? { notes: String(entry.notes) } : {}),
      }
    })
    const result = JSON.parse(row.result_json); result.activities = activities
    const id = saveRow(db, { id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage: JSON.parse(row.coverage_json), status: row.status })
    appendAudit('assessment.triage', row.id, { activities: activities.length })
    return detailOf(db, id)
  })
}

function handleSyllogism(db, appendAudit, input) {
  return runImmediate(db, () => {
    const row = getRow(db, input.assessmentId)
    if (row.kind !== 'legal_syllogism') throw invalid('法律三段论只作用于 legal_syllogism 评估')
    assessRev(row, input.expectedRevision)
    const issue = typeof input.issue === 'string' ? input.issue.trim() : ''
    if (!issue) throw invalid('请填写争点 issue')
    const facts = asArr(input.facts ?? [], '事实 facts').map((entry, i) => {
      asObj(entry, `事实第 ${i + 1} 项`)
      const factId = typeof entry.factId === 'string' ? entry.factId.trim() : '', sourceType = entry.sourceType ?? 'document'
      if (!factId) throw invalid(`事实第 ${i + 1} 项须带 factId`)
      if (!FACT_SOURCES.includes(sourceType)) throw invalid(`事实第 ${i + 1} 项 sourceType 闭集 ${FACT_SOURCES.join('/')}（材料载明/当事人陈述/裁判已认定/律师判断分字段来源）`)
      return { factId, sourceType }
    })
    const elements = asArr(input.elements ?? [], '要件 elements').map((entry, i) => {
      asObj(entry, `要件第 ${i + 1} 项`)
      const element = typeof entry.element === 'string' ? entry.element.trim() : ''
      if (!element) throw invalid(`要件第 ${i + 1} 项须带 element`)
      const factIds = asArr(entry.factIds ?? [], `要件 ${element} factIds`).map(String)
      const ruleSource = typeof entry.ruleSource === 'string' ? entry.ruleSource.trim() : ''
      if (!ruleSource) throw invalid(`要件 ${element} 须带 ruleSource（已核法源+as_of；未就绪标 UNKNOWN 待核）`)
      const unresolved = factIds.length === 0
      return {
        element, factIds, ruleSource, ruleDocumentId: typeof entry.ruleDocumentId === 'string' ? entry.ruleDocumentId.trim() : '',
        ruleRevision: optPosInt(entry.ruleRevision, `要件 ${element} ruleRevision 须为正整数`), asOf: optDate(entry.asOf, `要件 ${element} asOf`),
        subsumption: unresolved ? 'unresolved' : (typeof entry.subsumption === 'string' ? entry.subsumption.trim() : ''),
        balancing: entry.balancing === true, ...(unresolved ? { unresolvedNote: '要件无证据样本（争议/缺证），涵摄未决，不强行判满足。' } : {}),
      }
    })
    const weakLinks = [...asArr(input.weakLinks ?? [], '弱点 weakLinks').map((e) => asObj(e, '弱点项')), ...elements.filter((e) => e.factIds.length === 0).map((e) => ({ element: e.element, reason: e.unresolvedNote }))]
    let conclusion = typeof input.conclusion === 'string' ? input.conclusion.trim() : '', balancingNote = ''
    const balancingPending = elements.some((e) => e.balancing)
    if (balancingPending && conclusion) { conclusion = ''; balancingNote = '存在需权衡（balancing）要件：本面不输出三段论结论；权衡是开放性标准，不称数学证明。' }
    else if (balancingPending) balancingNote = '存在需权衡（balancing）要件：结论留待权衡后由律师给出；本面不代出结论。'
    const result = { issue, majorPremise: typeof input.majorPremise === 'string' ? input.majorPremise.trim() : '', minorPremise: { facts, elements }, conclusion, weakLinks, ...(balancingNote ? { balancingNote } : {}) }
    const refs = [{ type: 'material', documentId: 'issue', label: issue }, ...facts.map((f) => ({ type: 'material', documentId: f.factId, revision: null, label: `事实来源:${f.sourceType}` })), ...elements.filter((e) => e.ruleDocumentId).map((e) => ({ type: 'rule', documentId: e.ruleDocumentId, revision: e.ruleRevision, label: e.ruleSource + (e.asOf ? ' @' + e.asOf : '') }))]
    const id = saveRow(db, { id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: refs, methodRef: row.method_ref, result, coverage: JSON.parse(row.coverage_json), status: row.status })
    appendAudit('assessment.syllogism', row.id, { issue, elements: elements.length, weakLinks: weakLinks.length, balancing: balancingPending })
    return detailOf(db, id)
  })
}

function handleRegulation(db, appendAudit, input) {
  return runImmediate(db, () => {
    const row = getRow(db, input.assessmentId)
    if (row.kind !== 'regulation_implementation') throw invalid('制度实施只作用于 regulation_implementation 评估')
    assessRev(row, input.expectedRevision)
    const steps = asArr(input.steps ?? [], '实施步骤 steps').map((entry, i) => {
      asObj(entry, `步骤第 ${i + 1} 项`)
      const step = entry.step
      if (!REG_STEPS.includes(step)) throw invalid(`步骤第 ${i + 1} 项 step 闭集 ${REG_STEPS.join('/')}`)
      let evidence = null
      if (entry.evidence !== undefined && entry.evidence !== null) {
        const src = asObj(entry.evidence, `步骤 ${step} 发布证据`)
        const documentId = typeof src.documentId === 'string' ? src.documentId.trim() : '', kind = typeof src.kind === 'string' ? src.kind.trim() : ''
        if (!documentId || !Number.isSafeInteger(src.revision) || src.revision < 1 || !kind) throw invalid(`步骤 ${step} 的证据须带 documentId、正整数 revision 与 kind（发布证据缺一不可）`)
        evidence = { documentId, revision: src.revision, kind }
      }
      if (step === 'published' && !evidence) throw invalid('published 步须带发布证据（documentId+revision+kind）；缺证据只能登记到拟公告（已拟公告待实施）')
      return { step, date: optDate(entry.date, `步骤 ${STEP_NAMES[step]} 日期`), ...(evidence ? { evidence } : {}) }
    })
    const published = steps.some((e) => e.step === 'published' && e.evidence), announced = steps.some((e) => e.step === 'announced_draft')
    const status = published ? 'implemented' : announced ? 'pending_implementation' : row.status
    const objections = asArr(input.objections ?? [], '异议 objections').map((entry, i) => {
      asObj(entry, `异议第 ${i + 1} 条`)
      const originalText = typeof entry.originalText === 'string' ? entry.originalText.trim() : ''
      if (!originalText) throw invalid(`异议第 ${i + 1} 条须保原文 originalText（有异议保原文不造假记录）`)
      return { originalText, handling: typeof entry.handling === 'string' ? entry.handling.trim() : '' }
    })
    const result = JSON.parse(row.result_json)
    Object.assign(result, { steps, objections, implementationState: published ? 'implemented' : announced ? 'pending_implementation' : 'not_started' })
    if (announced && !published) result.pendingNote = '已拟公告待实施证据；未显示已公示。'
    const id = saveRow(db, { id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage: JSON.parse(row.coverage_json), status })
    appendAudit('assessment.regulation', row.id, { steps: steps.length, objections: objections.length, status })
    return detailOf(db, id)
  })
}

async function handleArtifact(db, appendAudit, input, headers) {
  const row = getRow(db, input.assessmentId)
  if (row.kind !== 'regulation_implementation') throw invalid('制度修订稿生成只作用于 regulation_implementation 评估')
  const text0 = typeof input.text === 'string' ? input.text : ''
  if (!text0.trim()) throw invalid('请提供制度修订稿全文 text')
  const result = JSON.parse(row.result_json)
  if (result.artifact) return { assessment: parseRow(row), artifact: result.artifact, reused: true }
  const author = typeof input.author === 'string' && input.author.trim() ? input.author.trim() : 'Juscite', filename = `制度修订稿-${row.title}.docx`
  const generated = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/review/revisions', { text: text0, edits: [], author, filename }, headers, undefined)
  const artifact = { documentId: '', revision: '', kind: 'docx', path: String(generated.path ?? ''), filename: String(generated.filename ?? filename), bytes: Number(generated.bytes ?? 0), at: today() }
  result.artifact = artifact
  result.steps = asArr(result.steps ?? [], '实施步骤').map((e) => (e.step === 'announced_draft' && !e.evidence ? { ...e, evidence: { documentId: '', revision: '', kind: 'docx', path: artifact.path, filename: artifact.filename } } : e))
  db.prepare('UPDATE assessments SET result_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(result), Date.now(), row.id)
  appendAudit('assessment.artifact', row.id, { filename: artifact.filename, path: artifact.path })
  return { assessment: detailOf(db, row.id), artifact, reused: false }
}

function handleIndexCsv(db, appendAudit, input) {
  const row = getRow(db, input.assessmentId)
  if (row.kind !== 'regulation_implementation') throw invalid('实施索引只作用于 regulation_implementation 评估')
  const result = JSON.parse(row.result_json), steps = asArr(result.steps ?? [], '实施步骤')
  if (!steps.length) throw invalid('尚无实施步骤可索引；先登记起草/拟公告/发布步骤')
  const objections = asArr(result.objections ?? [], '异议')
  const objectionSummary = objections.length ? objections.map((e, i) => `${i + 1}. ${e.originalText}${e.handling ? `（处理：${e.handling}）` : '（待处理）'}`).join('；') : '无'
  const csvEscape = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const lines = [['步骤', '日期', '证据文件', '状态', '异议摘要'].join(',')]
  for (const e of steps) {
    lines.push([STEP_NAMES[e.step] ?? e.step, e.date ?? '', e.evidence ? (e.evidence.filename || e.evidence.path || e.evidence.documentId) : '', e.step === 'published' ? (e.evidence ? '已公示（发布证据已核）' : '') : e.step === 'announced_draft' ? (row.status === 'implemented' ? '已公示' : '已拟公告待实施') : '已完成', e.step === steps[steps.length - 1].step ? objectionSummary : ''].map(csvEscape).join(','))
  }
  const dir = evidenceDirOf(row.project_id)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `实施程序与证据索引-${row.id}.csv`)
  writeFileSync(path, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8')
  const coverage = JSON.parse(row.coverage_json)
  coverage.indexCsv = { path, generatedAt: today() }
  db.prepare('UPDATE assessments SET coverage_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(coverage), Date.now(), row.id)
  appendAudit('assessment.index_csv', row.id, { path, steps: steps.length, objections: objections.length })
  return { path, assessment: detailOf(db, row.id) }
}

export function mountAssessments(ctx, workspace) {
  const { db, appendAudit } = workspace
  db.exec(`CREATE TABLE IF NOT EXISTS assessments(
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
    input_refs_json TEXT NOT NULL DEFAULT '[]', method_ref TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '{}', coverage_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open', revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS assessments_project ON assessments(project_id,created_at)`)
  const route = createBufferedRoute(ctx, '/api/juscite-cases/assessments', { abortMessage: '操作已取消，未保存', passHeaders: true })
  route('/save', ['POST'], (_, input) => handleSave(db, appendAudit, input))
  route('/sweep', ['POST'], (_, input) => handleSweep(db, appendAudit, input))
  route('/diff', ['POST'], (_, input) => handleDiff(db, appendAudit, input))
  route('/triage', ['POST'], (_, input) => handleTriage(db, appendAudit, input))
  route('/syllogism', ['POST'], (_, input) => handleSyllogism(db, appendAudit, input))
  route('/regulation', ['POST'], (_, input) => handleRegulation(db, appendAudit, input))
  route('/artifact', ['POST'], (_, input, headers) => handleArtifact(db, appendAudit, input, headers))
  route('/index-csv', ['POST'], (_, input) => handleIndexCsv(db, appendAudit, input))
  route('/list', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams, kind = q.get('kind') ?? ''
    if (kind && !KINDS.includes(kind)) throw invalid('kind 筛选无效')
    return { records: listAssessments(db, q.get('project_id') ?? '', kind) }
  })
  route('/item', ['GET', 'HEAD'], (req) => detailOf(db, new URL(req.url).searchParams.get('id')))
  return { db, detail: (id) => detailOf(db, id), list: (projectId, kind) => listAssessments(db, projectId, kind) }
}

function evidenceRootOf() {
  const envDb = typeof process.env.JUSCITE_EVIDENCE_DB === 'string' ? process.env.JUSCITE_EVIDENCE_DB.trim() : ''
  const envRoot = typeof process.env.JUSCITE_EVIDENCE_ROOT === 'string' ? process.env.JUSCITE_EVIDENCE_ROOT.trim() : ''
  if (envDb !== '') return envRoot !== '' ? envRoot : join(dirname(envDb), 'juscite.evidence.board')
  if (envRoot !== '') return envRoot
  const base = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (base === '') throw new NamedApiError('dependency_unavailable', '证据面目录未定位（JUSCITE_EVIDENCE_DB / JUSCITE_EVIDENCE_ROOT / JUSCITE_DATA_DIR 全缺省），未落盘', 503)
  return join(base, 'modules', 'juscite.evidence.board')
}

function evidenceDirOf(segment) {
  const value = String(segment ?? '').trim()
  if (!value || value.length > 120 || !/^[A-Za-z0-9\u4e00-\u9fff._-]+$/.test(value) || value.startsWith('.') || value.includes('..')) {
    throw invalid(`目录段不合法：${JSON.stringify(String(segment ?? '').slice(0, 40))}`)
  }
  return join(evidenceRootOf(), 'cases', value, 'evidence')
}
