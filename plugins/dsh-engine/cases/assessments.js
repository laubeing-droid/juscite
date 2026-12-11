/** P04-W07：用工与合规事项方法族的结构化状态面（A0335 分诊 / A0338 漂移 / A0341 diff /
 *  A0642 三段论 / N009 制度实施证据共用同一 assessments 表）。
 *  方法全文执行走现壳侧会话（ownerProps.onAskAgent）；本模块只做结构化登记与闸：
 *  overdue 只认已核法定日且现行有效规则；分诊缺源强制 needs_info 不认定 PROCEED；
 *  制度实施缺发布证据只记待实施、异议保原文不造假记录；建议只生成提案不自动实施。
 *  不新建政策审批平台。 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'
import { requireCalendarDate } from './workbench.js'

const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const KINDS = ['use_case_triage','policy_monitor','policy_diff','legal_syllogism','regulation_implementation']
const INPUT_TYPES = ['policy','rule','material','assessment']
const FOUR_STATES = ['PROCEED','PIA_REQUIRED','DPIA_MANDATORY','STOP','NEEDS_INFO']
const RULE_STATUS = ['in_force','repealed','draft','comment_period','unknown']
const GAPS = ['none','partial','full','unknown']
const FACT_SOURCES = ['document','statement','adjudicated','counsel']
const REG_STEPS = ['drafted','announced_draft','published']
const SWEEP_FACES = ['policy','cmp','store_label','consent','sector_notice']
const SWEEP_RESULTS = ['success','fail','unconfigured']
const STEP_NAMES = { drafted: '起草', announced_draft: '拟公告', published: '发布' }
const today = () => new Date().toLocaleDateString('sv-SE')
const date = (value, label) => value === '' || value === undefined || value === null ? '' : requireCalendarDate(value, label)
const object = (value, what) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(`${what}须为对象`)
  return value
}
const arrayOf = (value, what) => {
  if (!Array.isArray(value)) throw invalid(`${what}须为数组`)
  return value
}
/** input_refs 每项 {type:'policy'|'rule'|'material'|'assessment', documentId, revision, label}。 */
const inputRefs = (value) => arrayOf(value ?? [], '输入材料引用 input_refs').map((row, index) => {
  object(row, `输入材料引用第 ${index + 1} 项`)
  const type = row.type ?? 'material'
  if (!INPUT_TYPES.includes(type)) throw invalid(`输入材料引用第 ${index + 1} 项 type 闭集 ${INPUT_TYPES.join('/')}`)
  const documentId = typeof row.documentId === 'string' ? row.documentId.trim() : ''
  if (!documentId) throw invalid(`输入材料引用第 ${index + 1} 项须带 documentId（稳定引用；缺源按 UNKNOWN 待核另行显示，不阻断登记）`)
  const revision = row.revision === undefined || row.revision === null || row.revision === '' ? null : row.revision
  if (revision !== null && (!Number.isSafeInteger(revision) || revision < 1)) throw invalid(`输入材料引用第 ${index + 1} 项 revision 须为正整数`)
  return { type, documentId, revision, label: typeof row.label === 'string' ? row.label.trim() : '' }
})

export function mountAssessments(ctx, workspace) {
  const db = workspace.db
  const appendAudit = workspace.appendAudit
  db.exec(`CREATE TABLE IF NOT EXISTS assessments(
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
    input_refs_json TEXT NOT NULL DEFAULT '[]', method_ref TEXT NOT NULL DEFAULT '',
    result_json TEXT NOT NULL DEFAULT '{}', coverage_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open', revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS assessments_project ON assessments(project_id,created_at)`)
  const rowOf = (id) => {
    const row = db.prepare('SELECT * FROM assessments WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '评估记录不存在', 404)
    return row
  }
  const revision = (row, expected) => {
    if (!Number.isSafeInteger(expected) || expected < 1) throw invalid('修改须携带expectedRevision版本号')
    if (row.revision !== expected) throw new NamedApiError('revision_conflict', '评估已被另一窗口修改，请刷新核对', 409)
  }
  const transaction = (write) => {
    db.exec('BEGIN IMMEDIATE')
    try { const value = write(); db.exec('COMMIT'); return value } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const parsed = (row) => ({
    ...row,
    input_refs: JSON.parse(row.input_refs_json),
    result: JSON.parse(row.result_json),
    coverage: JSON.parse(row.coverage_json),
  })
  const detail = (id) => parsed(rowOf(id))
  const list = (projectId, kind) => db.prepare('SELECT * FROM assessments ORDER BY updated_at DESC,id').all()
    .filter((row) => (!projectId || row.project_id === projectId) && (!kind || row.kind === kind))
    .map(parsed)
  const requireProject = (projectId) => {
    const value = typeof projectId === 'string' ? projectId.trim() : ''
    if (!value) throw invalid('请指定顾问/非诉事项 project_id')
    if (!db.prepare('SELECT id FROM nonlit_projects WHERE id=?').get(value)) throw new NamedApiError('not_found', '顾问/非诉事项不存在', 404)
    return value
  }
  const requireKind = (value) => {
    if (!KINDS.includes(value)) throw invalid(`评估类别 kind 闭集 ${KINDS.join('/')}`)
    return value
  }
  const saveAssessment = ({ id, projectId, kind, title, inputRefs: refs, methodRef, result, coverage, status }) => {
    const now = Date.now()
    if (id) {
      db.prepare('UPDATE assessments SET title=?,input_refs_json=?,method_ref=?,result_json=?,coverage_json=?,status=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(title, JSON.stringify(refs), methodRef, JSON.stringify(result), JSON.stringify(coverage), status, now, id)
      return id
    }
    const newId = `assess_${randomUUID()}`
    db.prepare('INSERT INTO assessments(id,project_id,kind,title,input_refs_json,method_ref,result_json,coverage_json,status,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?)')
      .run(newId, projectId, kind, title, JSON.stringify(refs), methodRef, JSON.stringify(result), JSON.stringify(coverage), status, now, now)
    return newId
  }
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({ path: '/api/juscite-cases/assessments' + path, methods, requestBody: 'buffered', async fetch(request) {
    try {
      if (request.signal.aborted) throw invalid('操作已取消，未保存')
      let input
      if (request.method === 'POST') {
        try { input = await request.json() } catch (error) { if (error instanceof SyntaxError) throw invalid('JSON请求格式错误'); throw error }
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请提供资料对象')
      }
      const headers = { ...(ctx.connection.requestHeaders?.() ?? {}) }
      return Response.json({ ok: true, ...await handler(request, input, headers) }, { headers: { 'cache-control': 'no-store' } })
    } catch (error) { return Response.json({ ok: false, code: error.code || 'internal_error', message: error.message }, { status: error.status || 500 }) }
  } }, `juscite-cases: /api/juscite-cases/assessments${path}`))

  // ── POST /save：通用保存（五类 kind 共用；登记不校验外部引用存在性——未就绪按 UNKNOWN 待核显示）。──
  route('/save', ['POST'], (_, input) => transaction(() => {
    const projectId = requireProject(input.project_id)
    const kind = requireKind(input.kind)
    const title = typeof input.title === 'string' ? input.title.trim() : ''
    if (!title) throw invalid('请填写评估标题')
    const refs = inputRefs(input.input_refs)
    const methodRef = typeof input.method_ref === 'string' ? input.method_ref.trim() : ''
    let row = null
    if (input.id) {
      row = rowOf(input.id)
      if (row.project_id !== projectId) throw invalid('评估不属于该项目')
      if (row.kind !== kind) throw invalid('评估类别不可变：换类别请新建评估，不覆盖旧记录')
      revision(row, input.expectedRevision)
    }
    const id = saveAssessment({ id: row?.id, projectId, kind, title, inputRefs: refs, methodRef, result: row ? JSON.parse(row.result_json) : {}, coverage: row ? JSON.parse(row.coverage_json) : {}, status: row?.status ?? 'open' })
    appendAudit(row ? 'assessment.update' : 'assessment.create', id, { projectId, kind, title })
    return detail(id)
  }))

  // ── POST /sweep（policy_monitor）：记录本次 sweep 的 artifactId+revision 与每面
  //    success/fail/unconfigured 到 coverage_json；覆盖日期不冒充覆盖面；无新产物只报
  //    「此范围无新增」；任一面失败不前移已审状态。──
  route('/sweep', ['POST'], (_, input) => transaction(() => {
    const row = rowOf(input.assessmentId)
    if (row.kind !== 'policy_monitor') throw invalid('漂移扫描只作用于 policy_monitor 评估')
    revision(row, input.expectedRevision)
    const mode = input.mode ?? 'required'
    if (!['required', 'advisable'].includes(mode)) throw invalid('扫描模式 mode 闭集 required/advisable')
    const faces = arrayOf(input.faces, '扫描面 faces').map((entry, index) => {
      object(entry, `扫描面第 ${index + 1} 项`)
      const name = typeof entry.name === 'string' ? entry.name : ''
      if (!SWEEP_FACES.includes(name)) throw invalid(`扫描面第 ${index + 1} 项 name 闭集 ${SWEEP_FACES.join('/')}`)
      const result = entry.result ?? 'unconfigured'
      if (!SWEEP_RESULTS.includes(result)) throw invalid(`扫描面第 ${index + 1} 项 result 闭集 ${SWEEP_RESULTS.join('/')}`)
      return { name, result }
    })
    if (!faces.length) throw invalid('请至少登记一个扫描面')
    const artifactId = typeof input.artifactId === 'string' ? input.artifactId.trim() : ''
    const artifactRevision = input.revision === undefined || input.revision === null || input.revision === '' ? null : input.revision
    if (artifactRevision !== null && (!Number.isSafeInteger(artifactRevision) || artifactRevision < 1)) throw invalid('artifact revision 须为正整数')
    const coverage = JSON.parse(row.coverage_json)
    coverage.sweeps = [...(coverage.sweeps ?? []), { at: today(), mode, artifactId, revision: artifactRevision, faces }]
    coverage.faces = { ...(coverage.faces ?? {}) }
    for (const face of faces) coverage.faces[face.name] = { lastResult: face.result, lastAt: today() }
    const result = JSON.parse(row.result_json)
    if (artifactId) {
      result.note = `已记录本次扫描产物 ${artifactId}${artifactRevision ? ' rev ' + artifactRevision : ''}。`
    } else {
      result.note = '此范围无新增'
    }
    const failed = faces.filter((face) => face.result === 'fail').map((face) => face.name)
    if (failed.length) {
      result.blockers = failed
      result.blockersNote = `面 ${failed.join('/')} 失败，未前移已审状态；缺面持续列未覆盖。`
    }
    const id = saveAssessment({ id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage, status: row.status })
    appendAudit('assessment.sweep', row.id, { mode, faces: faces.length, artifactId: artifactId || null, failed })
    return detail(id)
  }))

  // ── POST /diff（policy_diff）：要求-政策逐项引用；撤回/草案/评论期与生效分开——
  //    只有 status=in_force 且起算日已核法定日才允许 overdue；排除范围存 coverage 不假 complete。──
  route('/diff', ['POST'], (_, input) => transaction(() => {
    const row = rowOf(input.assessmentId)
    if (row.kind !== 'policy_diff') throw invalid('规则-政策 diff 只作用于 policy_diff 评估')
    revision(row, input.expectedRevision)
    const today0 = today()
    const gaps = arrayOf(input.rules, '规则对照 rules').map((entry, index) => {
      object(entry, `规则第 ${index + 1} 条`)
      const rule = typeof entry.rule === 'string' ? entry.rule.trim() : ''
      const policy = typeof entry.policy === 'string' ? entry.policy.trim() : ''
      if (!rule || !policy) throw invalid(`规则第 ${index + 1} 条须带规则与政策两侧引用`)
      const status = entry.status ?? 'unknown'
      if (!RULE_STATUS.includes(status)) throw invalid(`规则第 ${index + 1} 条 status 闭集 ${RULE_STATUS.join('/')}（未知状态不自动逾期）`)
      const gap = entry.gap ?? 'unknown'
      if (!GAPS.includes(gap)) throw invalid(`规则第 ${index + 1} 条 gap 闭集 ${GAPS.join('/')}`)
      const documentId = typeof entry.documentId === 'string' ? entry.documentId.trim() : ''
      const ruleRevision = entry.revision === undefined || entry.revision === null || entry.revision === '' ? null : entry.revision
      if (ruleRevision !== null && (!Number.isSafeInteger(ruleRevision) || ruleRevision < 1)) throw invalid(`规则第 ${index + 1} 条 revision 须为正整数`)
      const asOf = date(entry.asOf, `规则第 ${index + 1} 条 asOf`)
      const dueDate = date(entry.dueDate, `规则第 ${index + 1} 条起算日`)
      const dueVerified = entry.dueVerified === true
      // overdue 闸：不生效（撤回/草案/评论期）与未知状态一律不当现义务；起算日未核不逾期。
      const overdue = status === 'in_force' && dueVerified && dueDate !== '' && dueDate < today0
      return {
        rule, policy, quoteRule: typeof entry.quoteRule === 'string' ? entry.quoteRule : '',
        quotePolicy: typeof entry.quotePolicy === 'string' ? entry.quotePolicy : '',
        gap, owner: typeof entry.owner === 'string' ? entry.owner.trim() : '',
        documentId, revision: ruleRevision, status, asOf, dueDate, dueVerified, overdue,
      }
    })
    const index0 = object(input.policyIndex ?? { state: 'missing' }, '政策索引声明 policyIndex')
    const state = index0.state ?? 'missing'
    if (!['empty', 'read', 'missing'].includes(state)) throw invalid('政策索引 state 闭集 empty/read/missing（缺失/范围排除/未读与真正无匹配分开）')
    const count = index0.count === undefined || index0.count === null ? null : index0.count
    if (count !== null && (!Number.isSafeInteger(count) || count < 0)) throw invalid('政策索引 count 须为非负整数')
    const excluded = arrayOf(index0.excluded ?? [], '排除范围 excluded').map((entry, index) => {
      object(entry, `排除范围第 ${index + 1} 项`)
      const scope = typeof entry.scope === 'string' ? entry.scope.trim() : ''
      if (!scope) throw invalid(`排除范围第 ${index + 1} 项须带 scope`)
      return { scope, reason: typeof entry.reason === 'string' ? entry.reason.trim() : '' }
    })
    const result = JSON.parse(row.result_json)
    result.gaps = gaps
    result.scope = {
      complete: state === 'read' && excluded.length === 0,
      note: state === 'empty' ? '政策索引为空：无法对照，不是「无匹配」。'
        : state === 'missing' ? '政策库缺失或未读：未对照，不是「无匹配」。'
        : gaps.length ? `已读 ${count ?? gaps.length} 份政策，逐项对照如下。` : `已读 ${count ?? 0} 份政策，此范围内无逐项匹配。`,
    }
    if (excluded.length) result.scope.excluded = excluded
    const coverage = JSON.parse(row.coverage_json)
    coverage.index = { state, count, excluded }
    const id = saveAssessment({ id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage, status: row.status })
    appendAudit('assessment.diff', row.id, { rules: gaps.length, state, excluded: excluded.length })
    return detail(id)
  }))

  // ── POST /triage（use_case_triage）：逐活动四态登记；PROCEED 只有 lawBasis 全部已核才
  //    认定，缺源强制 NEEDS_INFO；house 无触发不降法律 mandatory（mandatory 字段原样保留）。──
  route('/triage', ['POST'], (_, input) => transaction(() => {
    const row = rowOf(input.assessmentId)
    if (row.kind !== 'use_case_triage') throw invalid('用例分诊只作用于 use_case_triage 评估')
    revision(row, input.expectedRevision)
    const activities = arrayOf(input.activities, '处理活动 activities').map((entry, index) => {
      object(entry, `活动第 ${index + 1} 项`)
      const activityId = typeof entry.activityId === 'string' ? entry.activityId.trim() : ''
      if (!activityId) throw invalid(`活动第 ${index + 1} 项须带 activityId`)
      let fourState = entry.fourState ?? 'NEEDS_INFO'
      if (!FOUR_STATES.includes(fourState)) throw invalid(`活动第 ${index + 1} 项 fourState 闭集 ${FOUR_STATES.join('/')}`)
      const lawBasis = arrayOf(entry.lawBasis ?? [], `活动 ${activityId} lawBasis`).map((basis, basisIndex) => {
        object(basis, `活动 ${activityId} 法源第 ${basisIndex + 1} 项`)
        const documentId = typeof basis.documentId === 'string' ? basis.documentId.trim() : ''
        if (!documentId) throw invalid(`活动 ${activityId} 法源第 ${basisIndex + 1} 项须带 documentId`)
        const basisRevision = basis.revision === undefined || basis.revision === null || basis.revision === '' ? null : basis.revision
        if (basisRevision !== null && (!Number.isSafeInteger(basisRevision) || basisRevision < 1)) throw invalid(`活动 ${activityId} 法源 revision 须为正整数`)
        return { documentId, revision: basisRevision, asOf: date(basis.asOf, `活动 ${activityId} 法源 asOf`), verified: basis.verified === true }
      })
      const unchecked = lawBasis.filter((basis) => !basis.verified).length
      let needsInfo = typeof entry.needsInfo === 'string' ? entry.needsInfo.trim() : ''
      if (fourState === 'PROCEED' && (unchecked > 0 || lawBasis.length === 0)) {
        fourState = 'NEEDS_INFO'
        needsInfo = needsInfo ? needsInfo : lawBasis.length === 0 ? '法律依据缺源（工作地/数据不明等未澄清），不认定为可进行。' : `法律依据未核源（${unchecked} 项未核），不认定为可进行。`
      }
      return {
        activityId, fourState,
        mandatory: entry.mandatory === true,
        triggers: arrayOf(entry.triggers ?? [], `活动 ${activityId} triggers`).map((trigger) => typeof trigger === 'string' ? { ref: trigger } : object(trigger, `活动 ${activityId} 触发依据`)),
        lawBasis,
        lawBasisChecked: unchecked === 0 && lawBasis.length > 0,
        ...(needsInfo ? { needsInfo } : {}),
        ...(entry.notes !== undefined ? { notes: String(entry.notes) } : {}),
      }
    })
    const result = JSON.parse(row.result_json)
    result.activities = activities
    const id = saveAssessment({ id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage: JSON.parse(row.coverage_json), status: row.status })
    appendAudit('assessment.triage', row.id, { activities: activities.length })
    return detail(id)
  }))

  // ── POST /syllogism（legal_syllogism）：四步结构登记；要件无证据样本不强行涵摄、
  //    需权衡（balancing）要件不出三段论结论；事实来源四类分字段。──
  route('/syllogism', ['POST'], (_, input) => transaction(() => {
    const row = rowOf(input.assessmentId)
    if (row.kind !== 'legal_syllogism') throw invalid('法律三段论只作用于 legal_syllogism 评估')
    revision(row, input.expectedRevision)
    const issue = typeof input.issue === 'string' ? input.issue.trim() : ''
    if (!issue) throw invalid('请填写争点 issue')
    const facts = arrayOf(input.facts ?? [], '事实 facts').map((entry, index) => {
      object(entry, `事实第 ${index + 1} 项`)
      const factId = typeof entry.factId === 'string' ? entry.factId.trim() : ''
      if (!factId) throw invalid(`事实第 ${index + 1} 项须带 factId`)
      const sourceType = entry.sourceType ?? 'document'
      if (!FACT_SOURCES.includes(sourceType)) throw invalid(`事实第 ${index + 1} 项 sourceType 闭集 ${FACT_SOURCES.join('/')}（材料载明/当事人陈述/裁判已认定/律师判断分字段来源）`)
      return { factId, sourceType }
    })
    const elements = arrayOf(input.elements ?? [], '要件 elements').map((entry, index) => {
      object(entry, `要件第 ${index + 1} 项`)
      const element = typeof entry.element === 'string' ? entry.element.trim() : ''
      if (!element) throw invalid(`要件第 ${index + 1} 项须带 element`)
      const factIds = arrayOf(entry.factIds ?? [], `要件 ${element} factIds`).map(String)
      const ruleSource = typeof entry.ruleSource === 'string' ? entry.ruleSource.trim() : ''
      if (!ruleSource) throw invalid(`要件 ${element} 须带 ruleSource（已核法源+as_of；未就绪标 UNKNOWN 待核）`)
      const ruleDocumentId = typeof entry.ruleDocumentId === 'string' ? entry.ruleDocumentId.trim() : ''
      const ruleRevision = entry.ruleRevision === undefined || entry.ruleRevision === null || entry.ruleRevision === '' ? null : entry.ruleRevision
      if (ruleRevision !== null && (!Number.isSafeInteger(ruleRevision) || ruleRevision < 1)) throw invalid(`要件 ${element} ruleRevision 须为正整数`)
      const unresolved = factIds.length === 0
      return {
        element, factIds,
        ruleSource, ruleDocumentId, ruleRevision, asOf: date(entry.asOf, `要件 ${element} asOf`),
        subsumption: unresolved ? 'unresolved' : (typeof entry.subsumption === 'string' ? entry.subsumption.trim() : ''),
        balancing: entry.balancing === true,
        ...(unresolved ? { unresolvedNote: '要件无证据样本（争议/缺证），涵摄未决，不强行判满足。' } : {}),
      }
    })
    const weakLinks = [...arrayOf(input.weakLinks ?? [], '弱点 weakLinks').map((entry) => object(entry, '弱点项')), ...elements.filter((element) => element.factIds.length === 0).map((element) => ({ element: element.element, reason: element.unresolvedNote }))]
    let conclusion = typeof input.conclusion === 'string' ? input.conclusion.trim() : ''
    const balancingPending = elements.some((element) => element.balancing)
    let balancingNote = ''
    if (balancingPending && conclusion) {
      conclusion = ''
      balancingNote = '存在需权衡（balancing）要件：本面不输出三段论结论；权衡是开放性标准，不称数学证明。'
    } else if (balancingPending) {
      balancingNote = '存在需权衡（balancing）要件：结论留待权衡后由律师给出；本面不代出结论。'
    }
    const result = { issue, majorPremise: typeof input.majorPremise === 'string' ? input.majorPremise.trim() : '', minorPremise: { facts, elements }, conclusion, weakLinks }
    if (balancingNote) result.balancingNote = balancingNote
    const refs = [{ type: 'material', documentId: 'issue', label: issue }, ...facts.map((fact) => ({ type: 'material', documentId: fact.factId, revision: null, label: `事实来源:${fact.sourceType}` })), ...elements.filter((element) => element.ruleDocumentId).map((element) => ({ type: 'rule', documentId: element.ruleDocumentId, revision: element.ruleRevision, label: element.ruleSource + (element.asOf ? ' @' + element.asOf : '') }))]
    const id = saveAssessment({ id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: refs, methodRef: row.method_ref, result, coverage: JSON.parse(row.coverage_json), status: row.status })
    appendAudit('assessment.syllogism', row.id, { issue, elements: elements.length, weakLinks: weakLinks.length, balancing: balancingPending })
    return detail(id)
  }))

  // ── POST /regulation（regulation_implementation，N009）：起草→拟公告→发布证据→实施；
  //    只有带发布证据才 implemented，缺证据 pending_implementation（界面文案「已拟公告待实施」）；
  //    异议逐条保原文与处理记录；不生成同意签名/会议记录字段。──
  route('/regulation', ['POST'], (_, input) => transaction(() => {
    const row = rowOf(input.assessmentId)
    if (row.kind !== 'regulation_implementation') throw invalid('制度实施只作用于 regulation_implementation 评估')
    revision(row, input.expectedRevision)
    const steps = arrayOf(input.steps ?? [], '实施步骤 steps').map((entry, index) => {
      object(entry, `步骤第 ${index + 1} 项`)
      const step = entry.step
      if (!REG_STEPS.includes(step)) throw invalid(`步骤第 ${index + 1} 项 step 闭集 ${REG_STEPS.join('/')}`)
      let evidence = null
      if (entry.evidence !== undefined && entry.evidence !== null) {
        const source = object(entry.evidence, `步骤 ${step} 发布证据`)
        const documentId = typeof source.documentId === 'string' ? source.documentId.trim() : ''
        const evidenceRevision = source.revision
        const kind = typeof source.kind === 'string' ? source.kind.trim() : ''
        if (!documentId || !Number.isSafeInteger(evidenceRevision) || evidenceRevision < 1 || !kind) throw invalid(`步骤 ${step} 的证据须带 documentId、正整数 revision 与 kind（发布证据缺一不可）`)
        evidence = { documentId, revision: evidenceRevision, kind }
      }
      if (step === 'published' && !evidence) throw invalid('published 步须带发布证据（documentId+revision+kind）；缺证据只能登记到拟公告（已拟公告待实施）')
      return { step, date: date(entry.date, `步骤 ${STEP_NAMES[step]} 日期`), ...(evidence ? { evidence } : {}) }
    })
    const published = steps.some((entry) => entry.step === 'published' && entry.evidence)
    const announced = steps.some((entry) => entry.step === 'announced_draft')
    const status = published ? 'implemented' : announced ? 'pending_implementation' : row.status
    const objections = arrayOf(input.objections ?? [], '异议 objections').map((entry, index) => {
      object(entry, `异议第 ${index + 1} 条`)
      const originalText = typeof entry.originalText === 'string' ? entry.originalText.trim() : ''
      if (!originalText) throw invalid(`异议第 ${index + 1} 条须保原文 originalText（有异议保原文不造假记录）`)
      return { originalText, handling: typeof entry.handling === 'string' ? entry.handling.trim() : '' }
    })
    const result = JSON.parse(row.result_json)
    result.steps = steps
    result.objections = objections
    result.implementationState = published ? 'implemented' : announced ? 'pending_implementation' : 'not_started'
    if (announced && !published) result.pendingNote = '已拟公告待实施证据；未显示已公示。'
    const id = saveAssessment({ id: row.id, projectId: row.project_id, kind: row.kind, title: row.title, inputRefs: JSON.parse(row.input_refs_json), methodRef: row.method_ref, result, coverage: JSON.parse(row.coverage_json), status })
    appendAudit('assessment.regulation', row.id, { steps: steps.length, objections: objections.length, status })
    return detail(id)
  }))

  // ── POST /artifact（N009）：制度修订稿经 docs /review/revisions 生成 DOCX 并回填证据；
  //    已有登记则幂等返回，不重复生成、不重复登记（docs 端 wx 拒绝重名）。──
  route('/artifact', ['POST'], async (_, input, headers) => {
    const row = rowOf(input.assessmentId)
    if (row.kind !== 'regulation_implementation') throw invalid('制度修订稿生成只作用于 regulation_implementation 评估')
    const text0 = typeof input.text === 'string' ? input.text : ''
    if (!text0.trim()) throw invalid('请提供制度修订稿全文 text')
    const result = JSON.parse(row.result_json)
    if (result.artifact) return { assessment: parsed(row), artifact: result.artifact, reused: true }
    const author = typeof input.author === 'string' && input.author.trim() ? input.author.trim() : 'Juscite'
    const filename = `制度修订稿-${row.title}.docx`
    const generated = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/review/revisions', { text: text0, edits: [], author, filename }, headers, undefined)
    // docs /review/revisions 产出导出文件（path/filename/bytes），无 documentId/revision——
    // 诚实存导出位置，不伪称文书库稳定 ID（发布证据仍须另行登记真实 documentId）。
    const artifact = { documentId: '', revision: '', kind: 'docx', path: String(generated.path ?? ''), filename: String(generated.filename ?? filename), bytes: Number(generated.bytes ?? 0), at: today() }
    result.artifact = artifact
    const steps = arrayOf(result.steps ?? [], '实施步骤').map((entry) => entry.step === 'announced_draft' && !entry.evidence ? { ...entry, evidence: { documentId: '', revision: '', kind: 'docx', path: artifact.path, filename: artifact.filename } } : entry)
    result.steps = steps
    db.prepare('UPDATE assessments SET result_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(result), Date.now(), row.id)
    appendAudit('assessment.artifact', row.id, { filename: artifact.filename, path: artifact.path })
    return { assessment: detail(row.id), artifact, reused: false }
  })

  // ── POST /index-csv（N009）：按 result_json 生成「实施程序与证据索引」CSV
  //    （列=步骤/日期/证据文件/状态/异议摘要）落 cases 证据面目录并返回路径；
  //    文件名按评估固定，重复生成覆盖同一文件，不重复登记。──
  route('/index-csv', ['POST'], (_, input) => {
    const row = rowOf(input.assessmentId)
    if (row.kind !== 'regulation_implementation') throw invalid('实施索引只作用于 regulation_implementation 评估')
    const result = JSON.parse(row.result_json)
    const steps = arrayOf(result.steps ?? [], '实施步骤')
    if (!steps.length) throw invalid('尚无实施步骤可索引；先登记起草/拟公告/发布步骤')
    const objections = arrayOf(result.objections ?? [], '异议')
    const objectionSummary = objections.length ? objections.map((entry, index) => `${index + 1}. ${entry.originalText}${entry.handling ? `（处理：${entry.handling}）` : '（待处理）'}`).join('；') : '无'
    const csvEscape = (value) => {
      const text1 = String(value ?? '')
      return /[",\r\n]/.test(text1) ? `"${text1.replace(/"/g, '""')}"` : text1
    }
    const stateNames = { implemented: '已实施（发布证据齐备）', pending_implementation: '已拟公告待实施', not_started: '未开始' }
    const lines = [['步骤', '日期', '证据文件', '状态', '异议摘要'].join(',')]
    for (const entry of steps) {
      lines.push([STEP_NAMES[entry.step] ?? entry.step, entry.date ?? '', entry.evidence ? (entry.evidence.filename || entry.evidence.path || entry.evidence.documentId) : '', entry.step === 'published' ? (entry.evidence ? '已公示（发布证据已核）' : '') : entry.step === 'announced_draft' ? (row.status === 'implemented' ? '已公示' : '已拟公告待实施') : '已完成', entry.step === steps[steps.length - 1].step ? objectionSummary : ''].map(csvEscape).join(','))
    }
    const dir = evidenceDirOf(row.project_id)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, `实施程序与证据索引-${row.id}.csv`)
    writeFileSync(path, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8')
    const coverage = JSON.parse(row.coverage_json)
    coverage.indexCsv = { path, generatedAt: today() }
    db.prepare('UPDATE assessments SET coverage_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(coverage), Date.now(), row.id)
    appendAudit('assessment.index_csv', row.id, { path, steps: steps.length, objections: objections.length })
    return { path, assessment: detail(row.id) }
  })

  // GET /list?project_id=&kind= 与 GET /item?id=
  route('/list', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const projectId = q.get('project_id') ?? ''
    const kind = q.get('kind') ?? ''
    if (kind && !KINDS.includes(kind)) throw invalid('kind 筛选无效')
    return { records: list(projectId, kind) }
  })
  route('/item', ['GET', 'HEAD'], (request) => detail(new URL(request.url).searchParams.get('id')))
  return { db, detail, list }
}

/** 证据面目录定位（index.js resolveEvidencePaths 的 caseRoot 链同款；该函数未导出，
 *  本模块按同一 env 链推导：JUSCITE_EVIDENCE_DB > JUSCITE_EVIDENCE_ROOT > JUSCITE_DATA_DIR
 *  派生；全链无着落 fail-closed 抛错，不静默写散目录）。 */
function evidenceRootOf() {
  const envDb = typeof process.env.JUSCITE_EVIDENCE_DB === 'string' ? process.env.JUSCITE_EVIDENCE_DB.trim() : ''
  const envRoot = typeof process.env.JUSCITE_EVIDENCE_ROOT === 'string' ? process.env.JUSCITE_EVIDENCE_ROOT.trim() : ''
  if (envDb !== '') return envRoot !== '' ? envRoot : join(dirname(envDb), 'juscite.evidence.board')
  if (envRoot !== '') return envRoot
  const base = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (base === '') throw new NamedApiError('dependency_unavailable', '证据面目录未定位（JUSCITE_EVIDENCE_DB / JUSCITE_EVIDENCE_ROOT / JUSCITE_DATA_DIR 全缺省），未落盘', 503)
  return join(base, 'modules', 'juscite.evidence.board')
}

/** evidenceDirOf 同款路径：<证据面根>/cases/<段>/evidence；段用案件 ID，无关联案件用事项 ID。 */
function evidenceDirOf(segment) {
  const value = String(segment ?? '').trim()
  if (!value || value.length > 120 || !/^[A-Za-z0-9\u4e00-\u9fff._-]+$/.test(value) || value.startsWith('.') || value.includes('..')) {
    throw invalid(`目录段不合法：${JSON.stringify(String(segment ?? '').slice(0, 40))}`)
  }
  return join(evidenceRootOf(), 'cases', value, 'evidence')
}
