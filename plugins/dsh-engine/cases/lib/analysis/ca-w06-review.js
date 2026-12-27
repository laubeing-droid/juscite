import { reject } from '../../communication.js'
import {
  advanceRunVersion, auditRun, inputKeyOf, prepareRun, readMaterial, readRun, viewRun, writeSavepoint,
} from './ca-core.js'
import {
  w06Error, w06KeyText, w06NormalizeIssueOutput, w06NormalizeLegalSource, w06NormalizePatch,
  w06Parse, w06RenderLegalMarkdown, w06Sha, w06SourceRevision, w06StrList,
} from './ca-w06-schemas.js'
import { w06CaseId, w06FactSheet, w06ResolveFactsBasis, w06SheetFacts } from './ca-w06-specs.js'

async function w06ResolveRunForReview(ws, input, expectedKind, notReviewableMsg) {
  const runId = typeof input.runId === 'string' ? input.runId.trim() : ''
  if (!runId) throw w06Error('invalid_request', '需要 runId', 400)
  const caseId = await w06CaseId(ws, input, 'edit', runId)
  const row = readRun(ws, caseId, runId)
  if (row.kind !== expectedKind) throw w06Error('analysis_kind_mismatch', `该记录不是 ${expectedKind}`, 409)
  if (notReviewableMsg && !['completed', 'stale_source'].includes(row.status)) throw w06Error('analysis_not_reviewable', notReviewableMsg, 409)
  return { caseId, row }
}

function commitReviewPatch(ws, caseId, row, payload, expectedRevision, auditEvent, auditData) {
  return writeSavepoint(ws.db, () => {
    const revision = advanceRunVersion(ws.db, row.id, expectedRevision)
    ws.db.prepare('UPDATE case_analysis_runs SET payload_json=?,updated_at=? WHERE id=?').run(JSON.stringify(payload), Date.now(), row.id)
    auditRun(ws, auditEvent, { ...row, revision }, auditData)
    return readRun(ws, caseId, row.id)
  })
}

function selectCandidatesToPublish(row, payload, input, listKey, emptyMsg, missingMsg) {
  const opId = typeof input.operationId === 'string' ? input.operationId.trim() : ''
  payload.adoptions = payload.adoptions && typeof payload.adoptions === 'object' ? payload.adoptions : {}
  if (opId && payload.adoptions[opId]) return { replayed: { run: viewRun(row), adoption: payload.adoptions[opId], replayed: true } }
  if (input.expectedRevision !== row.revision) reject('analysis_revision_conflict', '该分析记录已被并发修改，请刷新', 409)
  const keys = Array.isArray(input.keys) ? [...new Set(input.keys.map((v) => String(v ?? '').trim()).filter(Boolean))] : []
  if (!keys.length) throw w06Error('invalid_request', emptyMsg, 400)
  const candidates = Array.isArray(payload[listKey]) ? payload[listKey] : []
  const adopted = [], missing = []
  for (const key of keys) {
    const candidate = candidates.find((c) => c.key === key)
    if (candidate) adopted.push(candidate)
    else missing.push(key)
  }
  if (missing.length) throw w06Error('candidate_missing', missingMsg, 404, { missing })
  return { opId, adopted }
}

function commitPublishAdoption(ws, caseId, row, payload, adopted, opId, expectedRevision, actor, auditEvent) {
  const adoption = writeSavepoint(ws.db, () => {
    const now = Date.now(), revision = advanceRunVersion(ws.db, row.id, expectedRevision)
    const record = { adoptedAt: now, adoptedBy: actor?.principalId || '', snapshotKey: `${row.id}:${revision}`, keys: adopted.map((c) => c.key), ...(opId ? { operationId: opId } : {}) }
    for (const candidate of adopted) { candidate.status = 'adopted'; candidate.adoptedAt = now }
    payload.adoption = record
    if (opId) payload.adoptions[opId] = record
    payload.updatedAt = now
    ws.db.prepare('UPDATE case_analysis_runs SET payload_json=?,updated_at=? WHERE id=?').run(JSON.stringify(payload), now, row.id)
    auditRun(ws, auditEvent, { ...row, revision }, { keys: record.keys, snapshotKey: record.snapshotKey, actor: actor?.principalId || '' })
    return record
  })
  return { run: viewRun(readRun(ws, caseId, row.id)), adoption }
}

export async function runFactExtractionReview(ws, input) {
  const { caseId, row } = await w06ResolveRunForReview(ws, input, 'fact_extraction', '仅已完成的事实候选可复核')
  if (input.expectedRevision !== row.revision) reject('analysis_revision_conflict', '该分析记录已被并发修改，请刷新', 409)
  const payload = w06Parse(row)
  const candidate = (Array.isArray(payload.candidates) ? payload.candidates : []).find((c) => c.key === input.factKey)
  if (!candidate) throw w06Error('candidate_missing', '事实候选不存在', 404)
  const patch = input.patch && typeof input.patch === 'object' ? input.patch : {}, human = { ...(candidate.human || {}) }
  if (typeof patch.text === 'string') human.text = patch.text
  if (typeof patch.humanText === 'string') human.text = patch.humanText
  if (patch.human && typeof patch.human.text === 'string') human.text = patch.human.text
  if (typeof patch.category === 'string') human.category = patch.category
  if (typeof patch.pendingOnly === 'boolean') human.pendingOnly = patch.pendingOnly
  if (!Object.keys(human).length) throw w06Error('invalid_request', 'patch 无有效字段', 400)
  candidate.human = human; candidate.effective = { ...(candidate.aiOriginal || {}), ...human }
  candidate.text = candidate.effective.text ?? candidate.text; candidate.category = candidate.effective.category ?? candidate.category
  if (typeof candidate.effective.pendingOnly === 'boolean') candidate.pendingOnly = candidate.effective.pendingOnly
  candidate.status = typeof patch.status === 'string' ? patch.status : 'modified'
  candidate.revision = (candidate.revision || 1) + 1; payload.updatedAt = Date.now()
  const saved = commitReviewPatch(ws, caseId, row, payload, input.expectedRevision, 'fact_review', { factKey: input.factKey, reason: typeof patch.reason === 'string' ? patch.reason : '' })
  return { run: viewRun(saved), candidate }
}

export async function publishFacts(ws, input, actor, signal) {
  const { caseId, row } = await w06ResolveRunForReview(ws, input, 'fact_extraction', '仅已完成的事实候选可发布')
  const payload = w06Parse(row)
  const selected = selectCandidatesToPublish(row, payload, input, 'candidates', '发布需勾选事实候选 keys', '部分事实候选不存在')
  if (selected.replayed) return selected.replayed
  for (const candidate of selected.adopted) {
    if (candidate.pendingOnly === true && !(candidate.human && candidate.human.text))
      throw w06Error('candidate_not_publishable', '待补事项不能发布为已确认事实，请先补录人工内容', 409, { factKey: candidate.key })
  }
  const stale = []
  for (const candidate of selected.adopted) {
    for (const ref of candidate.sourceRefs || []) {
      if (!ref.materialId || ref.revision === null || ref.revision === undefined) continue
      let live
      try { live = await readMaterial(ws, caseId, ref.materialId, signal) }
      catch (error) { signal.throwIfAborted(); if (!error.code) throw error; live = { unverified: true } }
      if (inputKeyOf(ref.revision) !== inputKeyOf(live?.version)) {
        stale.push({ factKey: candidate.key, sourceRevision: candidate.sourceRevision, materialId: ref.materialId, expectedRevision: ref.revision, currentRevision: live?.version ?? null, status: live?.unverified ? 'unknown' : 'stale' })
      }
    }
  }
  if (stale.length) throw w06Error('basis_stale', '所选事实的源材料版本已变化（basis_stale），请重新核验后再发布', 409, { stale })
  return commitPublishAdoption(ws, caseId, row, payload, selected.adopted, selected.opId, input.expectedRevision, actor, 'fact_publish')
}

function mergeFactGroup(group) {
  group.runs.sort((a, b) => a.batch - b.batch)
  const merged = [], byText = new Map()
  let duplicateMerged = 0
  for (const run of group.runs) {
    if (run.status !== 'completed' && run.status !== 'stale_source') continue
    for (const candidate of run.payload.candidates || []) {
      const text = w06KeyText(candidate.text)
      if (byText.has(text)) {
        const existing = byText.get(text)
        for (const ref of candidate.sourceRefs || []) if (!existing.sourceRefs.some((r) => r.materialId === ref.materialId && r.quote === ref.quote)) existing.sourceRefs.push(ref)
        existing.sourceCandidateKeys.push({ runId: run.runId, factKey: candidate.key, batch: run.batch })
        existing.sourceRevision = w06SourceRevision(existing.sourceRefs)
        existing.duplicateMerged = (existing.duplicateMerged || 0) + 1
        duplicateMerged += (candidate.duplicateMerged || 0) + 1
        continue
      }
      const copy = { ...candidate, sourceRefs: [...(candidate.sourceRefs || [])], sourceCandidateKeys: [{ runId: run.runId, factKey: candidate.key, batch: run.batch }] }
      byText.set(text, copy); merged.push(copy); duplicateMerged += (candidate.duplicateMerged || 0)
    }
  }
  const doneRuns = group.runs.filter((r) => ['completed', 'stale_source'].includes(r.status))
  const pendingOnly = merged.length > 0 && merged.every((c) => c.pendingOnly === true)
  return {
    extractionKey: group.extractionKey, materialIds: group.materialIds, validation: group.validation,
    runs: group.runs.map((r) => ({ runId: r.runId, batch: r.batch, status: r.status, revision: r.revision })),
    totalBatches: group.totalBatches, completedBatches: doneRuns.length, remainingBatches: Math.max(0, group.totalBatches - doneRuns.length),
    coverage: {
      totalChars: group.totalChars, coveredChars: doneRuns.reduce((sum, r) => sum + (r.payload.coverage?.coveredChars ?? 0), 0),
      batches: group.runs.map((r) => ({ batch: r.batch, status: r.status, chars: r.payload.coverage?.coveredChars ?? 0, ranges: r.payload.coverage?.ranges || [] })),
    },
    candidates: merged, duplicateMerged, totalCandidates: merged.length, pendingOnly, ...(pendingOnly ? { note: '只有待补事项' } : {}),
  }
}

export async function factsMerged(ws, input) {
  const caseId = await w06CaseId(ws, input, 'view')
  const rows = ws.db.prepare("SELECT * FROM case_analysis_runs WHERE case_id=? AND kind='fact_extraction' ORDER BY created_at,id").all(caseId)
  const wanted = Array.isArray(input.runIds) ? input.runIds.filter((v) => typeof v === 'string' && v) : (typeof input.runIds === 'string' && input.runIds ? input.runIds.split(',').filter(Boolean) : null)
  const groups = new Map()
  for (const row of rows) {
    if (wanted && !wanted.includes(row.id)) continue
    const refs = JSON.parse(row.input_refs_json || '{}'), payload = w06Parse(row)
    const extractionKey = `${[...(refs.materialIds || [])].sort().join(',')}|${refs.validation || 'provider'}|${refs.batchCount || 1}`
    if (!groups.has(extractionKey)) groups.set(extractionKey, { extractionKey, materialIds: refs.materialIds || [], validation: refs.validation || 'provider', runs: [], totalBatches: Math.max(1, refs.batchCount || 1), totalChars: payload.totalChars || 0 })
    const group = groups.get(extractionKey)
    group.totalBatches = Math.max(group.totalBatches, refs.batchCount || payload.batchCount || 1)
    group.totalChars = Math.max(group.totalChars, payload.totalChars || payload.coverage?.totalChars || 0)
    group.runs.push({ runId: row.id, batch: refs.batch || payload.batch || 1, status: row.status, revision: row.revision, payload, refs })
  }
  return { groups: [...groups.values()].map(mergeFactGroup) }
}

export async function runIssueIdentificationReview(ws, input) {
  const { caseId, row } = await w06ResolveRunForReview(ws, input, 'issue_identification', '仅已完成的争点候选可复核')
  if (input.expectedRevision !== row.revision) reject('analysis_revision_conflict', '该分析记录已被并发修改，请刷新', 409)
  const payload = w06Parse(row)
  const candidate = (Array.isArray(payload.issues) ? payload.issues : []).find((c) => c.key === input.issueKey || c.key === input.factKey)
  if (!candidate) throw w06Error('candidate_missing', '争点候选不存在', 404)
  const patch = w06NormalizePatch(input.patch)
  if (patch.burden_of_proof !== undefined && patch.burdenOfProof === undefined) patch.burdenOfProof = patch.burden_of_proof
  if (patch.source_quotes !== undefined && patch.sourceQuotes === undefined) patch.sourceQuotes = patch.source_quotes
  const human = { ...(candidate.human || {}) }
  for (const [key, value] of Object.entries(patch)) {
    if (['title', 'description', 'issueType', 'importance', 'analysisHint'].includes(key) && typeof value === 'string') human[key] = value
    else if (['elements', 'burdenOfProof', 'fids', 'sourceQuotes'].includes(key)) human[key] = w06StrList(value)
    else if (key === 'status' && typeof value === 'string') human.status = value
  }
  if (!Object.keys(human).length) throw w06Error('invalid_request', 'patch 无有效字段', 400)
  candidate.human = human; candidate.effective = { ...(candidate.effective || candidate.aiOriginal || {}), ...human }
  for (const field of ['title', 'description', 'elements', 'burdenOfProof', 'fids', 'sourceQuotes', 'issueType', 'importance', 'analysisHint']) {
    if (candidate.effective[field] !== undefined) candidate[field] = candidate.effective[field]
  }
  const allowed = new Set((payload.basisFacts || []).map((f) => f.fid))
  if (human.fids) { const unknown = candidate.fids.filter((fid) => !allowed.has(fid)); candidate.needsReview = unknown.length > 0; candidate.reviewReasons = unknown.map((fid) => `unknown_fid:${fid}`) }
  candidate.status = typeof input.patch?.status === 'string' ? input.patch.status : (typeof input.patch?.reviewStatus === 'string' ? input.patch.reviewStatus : 'modified')
  candidate.revision = (candidate.revision || 1) + 1; payload.updatedAt = Date.now()
  const saved = commitReviewPatch(ws, caseId, row, payload, input.expectedRevision, 'issue_review', { issueKey: candidate.key, reason: typeof input.patch?.reason === 'string' ? input.patch.reason : '' })
  return { run: viewRun(saved), candidate }
}

export async function runIssueIdentificationNormalize(ws, input) {
  const { caseId, row } = await w06ResolveRunForReview(ws, input, 'issue_identification', '仅已完成的争点候选可重新归一化')
  const expected = input.expectedRevision === undefined ? row.revision : input.expectedRevision
  if (expected !== row.revision) reject('analysis_revision_conflict', '该分析记录已被并发修改，请刷新', 409)
  const payload = w06Parse(row), raw = payload.rawOutput && typeof payload.rawOutput === 'object' ? payload.rawOutput : null
  if (!raw) throw w06Error('normalize_source_missing', '缺少可重新归一化的模型原始输出', 409)
  const normalized = w06NormalizeIssueOutput(raw, payload, payload.issues)
  if (normalized.error) throw w06Error(normalized.error, '争点归一化未形成可用候选', 422, { path: normalized.path })
  const nextPayload = { ...payload, ...normalized.payload, updatedAt: Date.now() }
  const saved = commitReviewPatch(ws, caseId, row, nextPayload, expected, 'issue_normalize', { candidateCount: nextPayload.candidateCount, needsReviewCount: nextPayload.needsReviewCount })
  return { run: viewRun(saved), issues: nextPayload.issues, candidateCount: nextPayload.candidateCount, needsReviewCount: nextPayload.needsReviewCount }
}

export async function publishIssues(ws, input, actor) {
  const { caseId, row } = await w06ResolveRunForReview(ws, input, 'issue_identification', '仅已完成的争点候选可发布')
  const payload = w06Parse(row)
  const selected = selectCandidatesToPublish(row, payload, input, 'issues', '发布需勾选争点候选 keys', '部分争点候选不存在')
  if (selected.replayed) return selected.replayed
  const needsReview = selected.adopted.filter((c) => c.needsReview === true)
  if (needsReview.length) throw w06Error('candidate_needs_review', '部分争点候选含未知事实编号或缺失字段，须人工核验后再发布', 409, { items: needsReview.map((c) => ({ issueKey: c.key, reviewReasons: c.reviewReasons || [] })) })
  const stale = []
  if (payload.basisSource === 'facts_sheet') {
    const sheet = w06FactSheet(ws, caseId), current = w06SheetFacts(sheet).map((f) => [f.fid, f.revision])
    if (!sheet || w06Sha(current) !== w06Sha((payload.basisFacts || []).map((f) => [f.fid, f.revision])))
      stale.push({ sourceType: 'factBasis', sourceId: 'facts_sheet', sourceRevision: payload.factBasisRevision, expectedRevision: payload.factBasisRevision, currentRevision: sheet ? `sheet:${sheet.revision}` : null })
  }
  if (stale.length) throw w06Error('basis_stale', '争点所依据的事实快照已变化（basis_stale），请重新核验后再发布', 409, { stale })
  return commitPublishAdoption(ws, caseId, row, payload, selected.adopted, selected.opId, input.expectedRevision, actor, 'issue_publish')
}

export async function runLegalAnalysisManual(ws, input, actor) {
  const caseId = await w06CaseId(ws, input, 'edit')
  const issue = input.issue && typeof input.issue === 'object' ? input.issue : null
  if (!issue || typeof issue.title !== 'string' || !issue.title.trim()) throw w06Error('invalid_request', '需要争点 issue.title', 400)
  const analysisText = typeof input.analysisText === 'string' ? input.analysisText.trim() : ''
  if (!analysisText) throw w06Error('invalid_request', '需要律师手工分析正文', 400)
  const basis = w06ResolveFactsBasis(ws, input, caseId)
  const legalSources = (Array.isArray(input.legalSources) ? input.legalSources : (Array.isArray(input.sources) ? input.sources : [])).map(w06NormalizeLegalSource)
  const sourceEffects = legalSources.map((source) => ({
    sourceId: source.sourceId, title: source.title, articleNumber: source.articleNumber, versionLabel: source.versionLabel,
    sourceStatus: source.sourceStatus, validationStatus: source.validationStatus, validationMessages: source.validationMessages,
    unverified: /unknown|未核|待核|未校验/i.test(`${source.sourceStatus} ${source.validationStatus}`),
  }))
  const unverifiedFlags = sourceEffects.filter((s) => s.unverified).map((s) => `unknown_source:${s.sourceId}`)
  const payload = {
    w06: true, executionMode: 'manual', manual: true, kind: 'legal_analysis',
    factBasisRevision: basis.factBasisRevision, basisSource: basis.basisSource, basisFacts: basis.facts, issue, legalSources,
    analysisBy: 'lawyer', manualAnalysis: analysisText, coreConclusion: analysisText,
    riskLevel: '', mainReasons: [], legalDirections: [], counterArguments: [], uncertainties: [], evidenceNeeds: [], nextActions: [], confidence: '未评估',
    quoteBlocks: [], rejectedQuoteBlocks: [], systemEffect: '', sourceEffects, unverifiedFlags,
    unverified: unverifiedFlags.length > 0, reviewNote: unverifiedFlags.length > 0 ? '待核' : '',
    legalCorrectness: 'NOT_ASSESSED', structuralOnly: true, caseType: String(input.caseType || ws.cases.get(caseId)?.case_type || ''),
  }
  payload.rendered = w06RenderLegalMarkdown(payload)
  const refs = {
    kind: 'legal_analysis', workflowItem: 'legal_analysis', issueKey: String(issue.id || issue.key || issue.title).slice(0, 200),
    factBasisRevision: basis.factBasisRevision, facts: basis.facts.map(({ fid, revision, factVersion }) => ({ fid, revision, factVersion })),
    manualHash: w06Sha(analysisText), sources: legalSources.map((s) => ({ sourceId: s.sourceId, revision: s.versionLabel })),
  }
  const prepared = prepareRun(ws, caseId, 'legal_analysis', refs, payload)
  if (prepared.existing && prepared.run.status === 'completed') return { run: prepared.run, existing: true }
  const saved = writeSavepoint(ws.db, () => {
    ws.db.prepare("UPDATE case_analysis_runs SET status='completed',payload_json=?,error_code='',updated_at=? WHERE id=?").run(JSON.stringify(payload), Date.now(), prepared.run.id)
    const next = readRun(ws, caseId, prepared.run.id)
    auditRun(ws, 'manual_analysis', next, { issue: issue.title, actor: actor?.principalId || '' })
    return next
  })
  return { run: viewRun(saved), existing: false }
}
