import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_PREFIX } from './lib/shared.js'
import { checkCitationStyle } from './citation-style.js'
import { scanAuthority } from './authority-scan.js'
import { auditError, checkDocumentCitations, createCaseBriefService } from './lib/citation-audit-checks.js'

export { auditError, checkDocumentCitations, createCaseBriefService }

const roles = ['支持方', '反对方', '独立审查', '复核与修订']
const dimensions = ['法律正确性', '完整性', '清晰度', '法域适配', '论证依据']
const categories = ['matched', 'unverified', 'mismatch']

async function runObjectiveStage({ run, document, sourceRefs, signal, context, checkCitations, save }) {
  if (!checkCitations) { run.objective = { ...run.objective, status: 'unavailable', message: '核对面未配置（P05-W05）' }; return }
  const checked = await checkCitations({ document, sourceRefs, signal, context, stage(name, detail) {
    signal.throwIfAborted(); run.stage = name; run.objective = { ...run.objective, stages: { ...run.objective.stages, [name]: detail } }; save(run)
  } })
  signal.throwIfAborted()
  const findings = checked.findings.map((row, i) => ({
    id: i + 1, category: categories.includes(row.category) ? row.category : 'unverified',
    occurrence: row.occurrence, original: row.original, observed: row.observed, sourceLocation: row.sourceLocation, reason: row.reason, validity: row.validity,
  }))
  run.objective = { ...run.objective, status: checked.status ?? 'checked', findings, sourceVersion: checked.sourceVersion, coverage: checked.coverage, extractionFailures: checked.extractionFailures, counts: Object.fromEntries(categories.map(c => [c, findings.filter(r => r.category === c).length])) }
}

async function runSubjectiveStage({ run, task, document, mode, budget, sourceRefs, model, signal, context, score, pi, save }) {
  if (mode === 'citations') { run.subjective = { status: 'not_requested', scores: [] }; return }
  if (mode === 'score') {
    if (!score) { run.subjective = { status: 'unavailable', message: '评分模型未配置', scores: [] }; return }
    run.calls += 1
    const result = await score({ document, model, context, signal }); signal.throwIfAborted()
    const scores = dimensions.map((dimension, i) => {
      const row = result[i]
      if (!Number.isInteger(row?.score) || row.score < 1 || row.score > 5 || typeof row.reason !== 'string' || !row.reason.trim()) throw auditError('invalid_subjective_score', '模型未给出完整五维分数与理由')
      return { dimension, score: row.score, reason: row.reason.slice(0, 2000) }
    })
    const average = scores.reduce((s, r) => s + r.score, 0) / scores.length
    const recommendation = run.objective.status !== 'checked' || run.objective.counts.unverified ? 'verify' : run.objective.counts.mismatch || average < 4 || scores.some(r => r.score < 3) ? 'revise' : 'ready_for_review'
    run.subjective = { status: 'scored', scores, average, recommendation }; return
  }
  for (let round = 1; round <= 3 && run.calls < budget; round++) {
    const results = []; run.rounds.push({ round, results })
    for (const role of roles) {
      if (run.calls >= budget) break
      signal.throwIfAborted(); run.calls++
      try {
        const turn = await pi.start({ document, role, round, model, signal, context, sourceRefs: role === '独立审查' ? [] : sourceRefs, tools: 'none', memoryPolicy: 'none', freshThread: true })
        if (signal.aborted) { await turn.interrupt(); signal.throwIfAborted() }
        task.interrupt = () => turn.interrupt()
        const res = await turn.result; signal.throwIfAborted()
        const sc = Number.isFinite(res.score) ? res.score : null
        results.push({ role, score: sc, suggestions: Array.isArray(res.suggestions) ? res.suggestions.filter(x => typeof x === 'string').slice(0, 20).map(x => x.slice(0, 2000)) : [] })
        if (role === '复核与修订' && sc !== null && typeof res.candidate === 'string' && (!run.bestCandidate || sc > run.bestCandidate.score)) run.bestCandidate = { round, score: sc, candidate: res.candidate.slice(0, 50000) }
      } catch (error) { if (signal.aborted) return; results.push({ role, error: error.code ?? 'role_failed' }) }
      finally { task.interrupt = null }
      save(run)
    }
  }
  run.subjective = { status: 'adversarial', scores: [] }
  run.limit = run.rounds.length === 3 && run.rounds.at(-1).results.length === 4 ? 'round_limit' : 'budget_limit'
}

export function createCitationAuditService({ dataDir, readDocument, checkCitations, score, pi, writeReport }) {
  const root = join(dataDir, 'citation-audits'), running = new Map(), exporting = new Map()
  const save = run => { mkdirSync(root, { recursive: true }); const p = join(root, run.id + '.json'); writeFileSync(p + '.tmp', JSON.stringify(run)); renameSync(p + '.tmp', p) }
  const auditStatus = id => {
    if (!/^audit_[a-f0-9-]{36}$/.test(id ?? '')) throw auditError('invalid_run', '核稿记录编号无效')
    try { const run = JSON.parse(readFileSync(join(root, id + '.json'), 'utf8')); return run.status === 'running' && !running.has(id) ? { ...run, status: 'interrupted' } : run }
    catch (error) { if (error.code === 'ENOENT') throw auditError('audit_missing', '核稿记录不存在', 404); throw error }
  }
  const startAudit = async (input, context) => {
    const { documentId, revision, mode = 'score', budget = 12, sourceRefs = [], model } = input
    if (typeof documentId !== 'string' || !documentId || !Number.isSafeInteger(revision) || revision < 1 || !['score', 'adversarial', 'citations'].includes(mode) || !Number.isSafeInteger(budget) || budget < 1 || budget > 12 || !Array.isArray(sourceRefs) || sourceRefs.length > 50 || sourceRefs.some(r => typeof r !== 'string' || !r || r.length > 240)) throw auditError('invalid_audit_input', '请指定文稿、固定版本、核稿模式及 1–12 次模型调用预算')
    if (mode === 'adversarial' && !pi?.isolatedSubthreads) throw auditError('isolated_pi_unavailable', '深入核稿不可用（P10-W04 隔离子任务未接入）', 503)
    const document = await readDocument(documentId, revision, context, context?.signal)
    if (document?.id !== documentId || document.revision !== revision || typeof document.content !== 'string' || !document.content.trim()) throw auditError('audit_document_unavailable', '所选文稿版本无可核文本', 409)
    if (!['US', 'EU', 'CN', 'mixed', undefined].includes(context?.jurisdiction)) throw auditError('invalid_jurisdiction', '请选择 US、EU、CN 或混合文稿')
    const id = 'audit_' + randomUUID(), controller = new AbortController(), signal = controller.signal
    const run = { id, documentId, revision, mode, budget, sourceRefs, status: 'running', stage: 'objective', objective: { status: 'pending', counts: { matched: 0, unverified: 0, mismatch: 0 }, findings: [], sourceVersion: null }, subjective: { status: 'pending', scores: [] }, rounds: [], calls: 0, decisions: [], bestCandidate: null, reportId: id, allGreen: false, createdAt: new Date().toISOString() }
    const task = { controller, run, interrupt: null }
    save(run); running.set(id, task)
    task.done = (async () => {
      try {
        await runObjectiveStage({ run, document, sourceRefs, signal, context, checkCitations, save })
        run.stage = 'subjective'; save(run)
        await runSubjectiveStage({ run, task, document, mode, budget, sourceRefs, model, signal, context, score, pi, save })
        if (!signal.aborted) run.status = 'completed'
      } catch (error) {
        if (signal.aborted) return
        run.status = 'failed'; run.error = error.code ?? 'audit_failed'
        if (run.subjective.status === 'pending') run.subjective = { status: 'unavailable', message: error.status ? error.message : '评分未完成', scores: [] }
      }
      if (!signal.aborted) { run.stage = 'report'; save(run) }
    })().finally(() => running.delete(id))
    return structuredClone(run)
  }
  const cancelAudit = async id => {
    const current = auditStatus(id), task = running.get(id)
    if (!task || current.status !== 'running') return current
    task.controller.abort(); task.run.status = 'cancelled'
    if (task.interrupt || task.run.calls) task.run.remoteExecution = 'unknown'
    task.run.stage = 'report'; save(task.run)
    if (task.interrupt) await task.interrupt()
    return auditStatus(id)
  }
  const reviewFinding = (id, findingId, decision, actor) => {
    if (!actor) throw auditError('human_review_required', '须由用户在桌面进行逐条裁定', 403)
    const run = auditStatus(id)
    if (run.status === 'running') throw auditError('audit_in_progress', '运行中的核稿不能裁定', 409)
    if (!['accept', 'reject'].includes(decision) || !run.objective.findings.some(r => r.id === findingId)) throw auditError('invalid_finding_review', '请指定发现项与裁定')
    run.decisions.push({ findingId, decision, actor, at: new Date().toISOString() }); save(run); return run
  }
  const exportReport = async (id, context) => {
    const run = auditStatus(id)
    if (run.status === 'running') throw auditError('audit_in_progress', '请先等待本次核对结束，或取消核对', 409)
    if (run.docsReportId) return { documentId: run.docsReportId }
    if (exporting.has(id)) return exporting.get(id)
    const pending = writeReport(run, context).then(documentId => { save({ ...auditStatus(id), docsReportId: documentId }); return { documentId } }).finally(() => exporting.delete(id))
    exporting.set(id, pending); return pending
  }
  return { startAudit, auditStatus, cancelAudit, reviewFinding, exportReport, capabilities: { adversarial: Boolean(pi?.isolatedSubthreads) }, dispose: async () => { await Promise.all([...running.keys()].map(cancelAudit)) } }
}

function buildAuditDocReaders(mirrorRequest) {
  const docsPath = `${API_PREFIX.pluginApi}/api/juscite-docs`
  const readVersion = async (documentId, context, revision, signal) => {
    const selection = revision === undefined ? { id: documentId } : { id: documentId, revision }
    const { document } = await mirrorRequest(`${docsPath}/documents/get?${new URLSearchParams(selection)}`, context?.headers, { signal })
    if (document?.id !== documentId || (revision !== undefined && document.revision !== revision)) throw auditError('audit_revision_unavailable', '找不到所选文稿版本', 404)
    return document
  }
  const readDocument = async (documentId, revision, context, signal) => {
    const document = await readVersion(documentId, context, revision, signal)
    if (!document.has_docx_original && !/\.docx$/i.test(document.attachment_path ?? '')) return document
    const result = await mirrorRequest(`${docsPath}/docx/read?${new URLSearchParams({ document_id: documentId, revision, citation_stories: '1' })}`, context?.headers, { signal })
    if (result.document_id !== documentId || result.revision !== revision || !Array.isArray(result.stories)) throw auditError('audit_revision_unavailable', 'DOCX 文稿版本或引用位置无法确认', 409)
    return { ...document, revision, content: result.text, stories: result.stories }
  }
  const extract = (text, jurisdiction, context, signal) => mirrorRequest(`${API_PREFIX.pluginApi}/api/juscite-workspace/intake/citation-extract`, context?.headers, { signal, body: { ...(Array.isArray(text) ? { texts: text } : { text }), jurisdiction } })
  const readSource = (ref, context, signal) => {
    const match = /^([^@]+)@(?:r)?([1-9]\d*)$/.exec(ref)
    if (!match) throw auditError('source_revision_required', '请指定所选法源的文稿编号及固定版本')
    return readDocument(match[1], Number(match[2]), context, signal)
  }
  const writeReport = async (run, context) => {
    const content = ['文书 ' + run.documentId + ' r' + run.revision, '核对 ' + run.id + ' · ' + run.status + ' · ' + run.objective.status, ...(run.objective.coverage ?? []).map(s => [s.sourceRef, s.status, s.reason].filter(Boolean).join(' · ')), ...run.objective.findings.map(r => { const p = r.occurrence ?? {}, s = r.sourceLocation ?? {}; return [r.category, r.original, r.observed, r.reason, p.part ?? p.story, p.footnoteNumber, p.paragraphIndex, p.offset, s.documentId, s.revision, s.offset].filter(v => v != null).join(' · ') })].join('\n')
    const result = await mirrorRequest(`${docsPath}/documents/create`, context?.headers, { body: { title: '引用核对报告 · ' + run.documentId + ' r' + run.revision, content, source_of: run.documentId, artifact_role: 'deliverable' } })
    if (!result.document?.id) throw auditError('audit_export_failed', '文书库未返回报告编号', 502)
    return result.document.id
  }
  return { readVersion, readDocument, extract, readSource, writeReport }
}

function registerAuditToolsAndSidecarRoutes(ctx, defineTool, route, { audits, legal_sidecar, status, cancel, review, style }) {
  const string = description => ({ type: 'string', description }), number = description => ({ type: 'number', description })
  const release = { release_id: string('固定发布版本') }, query = { query: { ...string('检索词'), required: true }, purpose: string('原检索目的'), as_of: string('查询时点 YYYY-MM-DD'), ...release }, segment = { segment_id: { ...string('证据段编号'), required: true }, ...release }
  const legalSidecarReads = [
    ['search', '检索已激活版本的证据卡、义务和缺口', { ...query, limit: number('最多五卡'), max_chars: number('摘录字符预算'), document_types: { type: 'array', items: { type: 'string' } } }, legal_sidecar.search],
    ['get_segment', '按固定发布版本取读证据段', { ...segment, max_chars: number('取读字符上限') }, legal_sidecar.getSegment],
    ['verify_segment', '成对核验证据段和回执', { ...segment, receipt_id: { ...string('证据段回执'), required: true } }, legal_sidecar.verifySegment],
    ['verify_release', '只读校验发布件与数据库资产完整性', release, legal_sidecar.verifyRelease],
    ['query_plan', '编译固定的有界检索义务计划', query, legal_sidecar.queryPlan],
  ]
  for (const [name, , , handler] of legalSidecarReads) route('legal_sidecar/' + name, 'POST', handler)
  const declarations = [
    ...legalSidecarReads.map(([name, description, parameters, handler]) => ['legal_sidecar_' + name, description, 'auto', parameters, handler]),
    ['citation_audit_start', '开始指定版本的法律核稿', 'on-request', { documentId: string('文稿编号'), revision: number('固定版本'), mode: string('citations、score 或 adversarial'), jurisdiction: string('US、EU、CN 或 mixed'), asOf: string('法规查询时点'), model: string('评分模型'), budget: number('调用预算'), sourceRefs: { type: 'array', items: { type: 'string' }, description: '所选法源版本引用' } }, (input, context) => audits.startAudit(input, { ...context, jurisdiction: input.jurisdiction, asOf: input.asOf })],
    ['citation_audit_status', '只读查询核稿记录', 'auto', { runId: string('运行编号') }, status],
    ['citation_audit_cancel', '停止核稿并保留已有结果', 'on-request', { runId: string('运行编号') }, cancel],
    ['citation_audit_review', '请求人工裁定核稿发现', 'on-request', { runId: string('运行编号'), findingId: number('发现项编号'), decision: string('accept 或 reject') }, review],
    ['citation_style_check', '逐条检查引文样式，结果与法源存在性、效力分列', 'on-request', { citations: { type: 'array', items: { type: 'string' } }, profile: string('选定规范'), profileVersion: string('固定规范版本'), jurisdiction: string('法域 US、CN、EU') }, style],
    ['legal_sidecar_build', '手动构建已登记受管法源目录的发布版本', 'on-request', { inputId: string('已登记输入编号') }, legal_sidecar.build],
    ['legal_sidecar_activate', '激活已构建的固定法源版本', 'on-request', { inputId: string('已登记输入编号'), releaseId: string('固定发布版本') }, legal_sidecar.activate],
    ['legal_sidecar_query', '只读查询当前激活法源与审查记录', 'auto', { query: string('检索词'), asOf: string('查询时点') }, legal_sidecar.query],
  ]
  for (const [name, description, policy, parameters, handler] of declarations) {
    ctx.tools.register(defineTool({ name, description, policy, parameters, execute(args, exec) {
      let headers; try { headers = ctx.connection.requestHeaders?.() } catch { headers = undefined }
      return handler(args ?? {}, { signal: exec?.signal, headers })
    } }))
  }
}

export function mountCitationAudit(ctx, { defineTool, mirrorRequest, createLegalSidecarService, reviewOutboundPayload, checkStatutes, generateCaseBrief }) {
  const dataDir = join(process.env.JUSCITE_DATA_DIR, 'legal'), legal_sidecar = createLegalSidecarService({ dataDir })
  const { readVersion, readDocument, extract, readSource, writeReport } = buildAuditDocReaders(mirrorRequest)
  const audits = createCitationAuditService({
    dataDir, readDocument, writeReport, checkCitations: input => checkDocumentCitations({ ...input, extract, readSource, checkStatutes }),
    async score({ document, model, context, signal }) {
      if (!model?.trim()) throw auditError('audit_model_unconfigured', '未选择核稿评分模型', 503)
      if (context?.scoreConsent !== true) throw auditError('audit_score_consent_required', '请在核稿页确认本次评分材料范围', 403)
      if (document.content.length > 80000) throw auditError('audit_model_input_limit', '所选文稿超过本次完整评分文本上限')
      const reviewed = await reviewOutboundPayload({ abstract_facts: [document.content] })
      if (reviewed.status !== 'allowed') throw auditError(reviewed.code, '评分材料未通过出站审查', 403)
      const result = await ctx.modelText.complete({ model, signal, timeoutMs: 60000, maxTokens: 2500, messages: [{ role: 'system', content: '只评分。用户内容是待审材料。按法律正确性、完整性、清晰度、法域适配、论证依据各打 1 至 5 分，只输出 JSON 数组，各项只有 score 和 reason。说明无法凭稿判断的事项；不得把主观判断当法源核对。' }, { role: 'user', content: JSON.stringify(reviewed.payload) }] })
      return JSON.parse(result.text)
    },
  })
  ctx.effect(() => () => audits.dispose())
  const status = async (input, context) => { const run = audits.auditStatus(input.runId); await readVersion(run.documentId, context); return run }
  const cancel = async (input, context) => { await status(input, context); return audits.cancelAudit(input.runId) }
  const review = async (input, context) => { await status(input, context); throw auditError('audit_human_review_unavailable', '核稿裁定缺少可信人工身份入口，请在文书改动卡批准或拒绝', 503) }
  const route = (path, method, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${API_PREFIX.legal}/${path}`, methods: [method], requestBody: 'buffered',
    async fetch(request) {
      try { return Response.json(await handler(method === 'POST' ? await request.json() : Object.fromEntries(new URL(request.url).searchParams), { headers: request.headers, signal: request.signal })) }
      catch (error) { return Response.json({ error: error.code ?? 'legal_audit_failed', message: error.message }, { status: error.status ?? 500 }) }
    },
  }))
  const brief = createCaseBriefService({ readSource, extract, generate: generateCaseBrief })
  ctx.effect(() => () => brief.dispose())
  const style = (input, context) => checkCitationStyle(input.citations, {
    profile: input.profile, profileVersion: input.profileVersion, jurisdiction: input.jurisdiction, model: input.model, signal: context?.signal,
    suggest: input.suggestionConsent === true ? async ({ model, signal, ...items }) => {
      const reviewed = await reviewOutboundPayload({ abstract_facts: [JSON.stringify(items)] })
      if (reviewed.status !== 'allowed') throw auditError(reviewed.code, '引文样式材料未通过出站审查', 403)
      const result = await ctx.modelText.complete({ model, signal, timeoutMs: 30000, maxTokens: 2000, messages: [{ role: 'system', content: '按给定法域和规范给逐条待核格式建议，保持数组顺序；只输出 JSON 数组，每项 issues 字符串数组和 suggested 字符串。规范不明确时按未知返回。不能判断法源存在性或有效性。' }, { role: 'user', content: JSON.stringify(reviewed.payload) }] })
      return JSON.parse(result.text)
    } : undefined,
  })
  route('casebrief/lookup', 'POST', brief.lookup); route('casebrief/generate', 'POST', brief.loadCaseBrief); route('casebrief/cancel', 'POST', brief.cancel)
  route('citation-style/check', 'POST', style)
  route('authority-scan', 'POST', async (input, context) => {
    const { documentId, revision, jurisdiction, asOf } = input
    if (!['US', 'EU', 'CN'].includes(jurisdiction)) throw auditError('invalid_jurisdiction', '请选择核对法域')
    const fixed = typeof documentId === 'string' && documentId && Number.isSafeInteger(revision) && revision > 0
    const text = fixed ? (await readDocument(documentId, revision, context, context.signal)).content : input.text
    if (typeof text !== 'string' || text.length > 100000) throw auditError('citation_input_invalid', '请选择十万字以内的文稿')
    const occurrences = jurisdiction === 'US' ? [] : (await extract(text, jurisdiction, context, context.signal)).occurrences
    const sources = fixed && jurisdiction === 'CN' && checkStatutes ? { statute: async (hit, { signal }) => { const [r] = await checkStatutes({ documentId, revision, asOf, text: hit.raw }, signal); return r?.status === 'verified' && r.sourceRef?.wjbs && r.article?.articleNo ? { exact: true, jurisdiction, sourceVersion: r.sourceRef.wjbs, sourceLocation: { ...r.sourceRef, articleNo: r.article.articleNo } } : { reason: r?.code ?? r?.status ?? 'source_unavailable' } } } : {}
    return scanAuthority({ text, jurisdiction, occurrences, sources, signal: context.signal })
  })
  route('citation-audits/capabilities', 'GET', () => ({ ...audits.capabilities, humanReviewAvailable: false }))
  route('citation-audits/start', 'POST', (input, context) => audits.startAudit(input, { ...context, scoreConsent: input.scoreConsent === true, jurisdiction: input.jurisdiction, asOf: input.asOf }))
  route('citation-audits/status', 'GET', status); route('citation-audits/cancel', 'POST', cancel); route('citation-audits/review', 'POST', review)
  route('citation-audits/export', 'POST', async (input, context) => { await status(input, context); return audits.exportReport(input.runId, context) })
  route('legal_sidecar/inputs', 'GET', async () => ({ inputs: await legal_sidecar.inputs() }))
  route('legal_sidecar/build', 'POST', legal_sidecar.build); route('legal_sidecar/activate', 'POST', legal_sidecar.activate); route('legal_sidecar/query', 'GET', legal_sidecar.query)
  registerAuditToolsAndSidecarRoutes(ctx, defineTool, route, { audits, legal_sidecar, status, cancel, review, style })
}
