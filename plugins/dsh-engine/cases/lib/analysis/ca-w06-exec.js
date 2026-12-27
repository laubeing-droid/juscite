import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import {
  auditRun, bizRequest, claimRun, classifyError, finishRun,
  prepareRun, readRun, selectMaterials, turnTarget, writeSavepoint,
} from './ca-core.js'
import { handleTurnCatch, submitAndPollTurn } from './ca-turn.js'
import { w06Error, w06FactBatches, w06NormalizeLegalSource, w06Parse, w06Sha } from './ca-w06-schemas.js'
import { w06CaseId, w06KindContext, w06ResolveFactsBasis, w06StaleReasons } from './ca-w06-specs.js'
import { runPureWorker } from './ca-worker.js'

const w06MissingError = (msg) => Object.assign(new Error(msg), { code: 'llm_provider_unavailable', status: 502 })

async function finalizeTurnOutcome(ws, row, turn, refs, payload0, spec, actor, signal) {
  if (['cancelled', 'interrupted', 'aborted'].includes(turn.status)) return { done: finishRun(ws, row, 'cancelled', { w06: true }) }
  if (turn.status === 'failed') return { done: finishRun(ws, row, 'failed', { w06: true }, classifyError(turn.error ?? turn).code) }
  const transport = turn.structuredOutput?.transport
  if (transport !== 'native_schema' && !(transport === 'json_text' && refs.validation === 'local'))
    return { done: finishRun(ws, row, 'failed', { ...payload0, w06: true, path: '$', transport: transport || '' }, 'structured_output_unavailable') }
  if ([turn.finishReason, turn.finish_reason, turn.stopReason].includes('length'))
    return { done: finishRun(ws, row, 'failed', { ...payload0, w06: true, path: '$', truncated: true }, 'schema_validation_failed') }
  const text = turn.items?.filter((i) => i.kind === 'assistant_text').map((i) => i.text || '').at(-1) || ''
  const parsed = spec.parse(text)
  if (parsed.error) return { parsedError: parsed }
  const changes = await w06StaleReasons(ws, row)
  signal.throwIfAborted()
  const finalized = await spec.finalize(row, { ...payload0, ...parsed.payload, updatedAt: Date.now() }, changes, actor, signal)
  if (finalized === null) return { done: readRun(ws, row.case_id, row.id) }
  if (finalized.row) return { done: finalized.row }
  return { done: finishRun(ws, row, finalized.status, finalized.payload, finalized.errorCode || '') }
}

export async function w06GenerateKind(ws, initial, actor, controller, outer) {
  const until = AbortSignal.timeout(600000), signal = AbortSignal.any([controller.signal, until, outer])
  const refs = JSON.parse(initial.input_refs_json || '{}'), payload0 = w06Parse(initial)
  let ctx
  try { ctx = await w06KindContext(ws, initial, refs, payload0, signal) }
  catch (error) {
    if (error.status && error.status < 500) {
      finishRun(ws, initial, 'failed', { ...payload0, w06: true, message: error.message || '' }, error.code || 'analysis_source_changed')
      throw error
    }
    return finishRun(ws, initial, 'failed', { ...payload0, w06: true, message: error.message || '' }, 'schema_validation_failed')
  }
  const spec = ctx.spec, state = { row: initial, submitted: false, receiving: false }
  let retry = ''
  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const outcome = await submitAndPollTurn(ws, state, {
        title: attempt === 1 ? spec.title : spec.title + ' · 结构重试',
        prompt: spec.prompt + retry, displayText: spec.displayText, responseSchema: spec.responseSchema,
        allowSchemaFallback: refs.validation === 'local', attempt, actor, pollMs: 100,
        pendingStatuses: ['running', 'queued', 'in_progress', 'pending', 'starting'], missingError: w06MissingError,
      }, signal)
      if (outcome.superseded) return outcome.superseded
      if (outcome.unknown) return outcome.unknown
      const evaluated = await finalizeTurnOutcome(ws, state.row, outcome.turn, refs, payload0, spec, actor, signal)
      if (evaluated.done) return evaluated.done
      const parsed = evaluated.parsedError
      if (parsed.path && attempt === 1) {
        auditRun(ws, 'repair', state.row, { turnId: state.row.turn_id, reason: parsed.path })
        retry = '\n上一次输出未通过校验：' + parsed.path + '。请完整重做。'
        continue
      }
      return finishRun(ws, state.row, 'failed', { ...payload0, ...(parsed.payload || {}), w06: true, path: parsed.path || '$' }, parsed.error)
    }
    return finishRun(ws, state.row, 'failed', { ...payload0, w06: true, path: '$' }, 'schema_validation_failed')
  } catch (error) {
    return handleTurnCatch(ws, state, error, {
      signal, controller, outer,
      onCancel: (row) => finishRun(ws, row, 'cancelled', { w06: true }),
      onFail: (row, err) => (err.code === 'worker_failed'
        ? finishRun(ws, row, 'failed', { ...payload0, w06: true, workerError: err.message }, 'worker_failed')
        : finishRun(ws, row, 'failed', { ...payload0, w06: true, message: err.message || '' }, until.aborted ? 'llm_timeout' : classifyError(err).code)),
    })
  }
}

export async function w06Recover(ws, row, signal, actor) {
  if (!row.turn_id) return { ...row, recovery: 'unknown' }
  let turn
  try { turn = await bizRequest(ws, turnTarget(row), undefined, signal) }
  catch { signal.throwIfAborted(); return { ...row, recovery: 'unknown' } }
  if (['cancelled', 'interrupted', 'aborted'].includes(turn.status)) return finishRun(ws, row, 'cancelled', { w06: true })
  if (turn.status === 'failed') return finishRun(ws, row, 'failed', { w06: true }, classifyError(turn.error ?? turn).code)
  if (turn.status !== 'completed') return row
  const refs = JSON.parse(row.input_refs_json || '{}'), payload0 = w06Parse(row)
  const transport = turn.structuredOutput?.transport
  if (transport !== 'native_schema' && !(transport === 'json_text' && refs.validation === 'local'))
    return finishRun(ws, row, 'failed', { ...payload0, w06: true }, 'structured_output_unavailable')
  const text = turn.items?.filter((i) => i.kind === 'assistant_text').map((i) => i.text || '').at(-1) || ''
  let ctx
  try { ctx = await w06KindContext(ws, row, refs, payload0, signal) } catch { return { ...row, recovery: 'unknown' } }
  const parsed = ctx.spec.parse(text)
  if (parsed.error) return finishRun(ws, row, 'failed', { ...payload0, path: parsed.path || '$' }, parsed.error)
  const changes = await w06StaleReasons(ws, row, signal)
  const finalized = await ctx.spec.finalize(row, { ...payload0, ...parsed.payload, updatedAt: Date.now() }, changes, actor, signal)
  if (finalized === null) return readRun(ws, row.case_id, row.id)
  if (finalized.row) return finalized.row
  return finishRun(ws, row, finalized.status, finalized.payload, finalized.errorCode || '')
}

async function prepareFactExtraction(ws, caseId, input, signal) {
  const validation = ['provider', 'local'].includes(input.validation) ? input.validation : 'provider'
  const { refs, materials, unread } = await selectMaterials(ws, { caseId, materialIds: input.materialIds, validation }, signal)
  if (unread.length || !materials.length) throw w06Error('analysis_material_unread', '所选材料缺少可核文字，请先补录或核对', 409)
  const batches = w06FactBatches(materials), totalChars = batches.reduce((n, b) => n + b.chars, 0)
  const runs = []
  let allExisting = true
  for (const batch of batches) {
    const ranges = batch.ranges.map(({ materialId, start, end, chars }) => ({ materialId, start, end, chars }))
    const batchRefs = { kind: 'fact_extraction', workflowItem: 'fact_extraction', materialIds: refs.materialIds, validation, materials: refs.materials, batch: batch.batch, batchCount: batches.length, ranges }
    const payload = {
      w06: true, executionMode: 'model', kind: 'fact_extraction', batch: batch.batch, batchCount: batches.length, validation, totalChars, materialRanges: ranges,
      coverage: { totalChars, coveredChars: batch.chars, ranges, batch: batch.batch, batchCount: batches.length, remainingBatches: batches.length - batch.batch },
    }
    const result = prepareRun(ws, caseId, 'fact_extraction', batchRefs, payload)
    if (!result.existing) allExisting = false
    runs.push(result.run)
  }
  return {
    run: runs[0], runs, existing: allExisting, batchCount: batches.length,
    coverage: { totalChars, batches: batches.map((b) => ({ batch: b.batch, chars: b.chars, ranges: b.ranges.map(({ materialId, start, end, chars }) => ({ materialId, start, end, chars })) })), totalBatches: batches.length },
  }
}

function prepareIssueOrLegal(ws, kind, caseId, input) {
  const validation = ['provider', 'local'].includes(input.validation) ? input.validation : 'provider'
  if (kind === 'issue_identification') {
    const basis = w06ResolveFactsBasis(ws, input, caseId)
    const batch = Number.isSafeInteger(input.batch) && input.batch > 0 ? input.batch : 1
    const refs = { kind, workflowItem: kind, factBasisRevision: basis.factBasisRevision, facts: basis.facts.map(({ fid, revision, factVersion }) => ({ fid, revision, factVersion })), batch, validation }
    const payload = { w06: true, executionMode: 'model', kind, factBasisRevision: basis.factBasisRevision, basisSource: basis.basisSource, basisFacts: basis.facts, batch, validation, caseType: String(input.caseType || ws.cases.get(caseId)?.case_type || ''), claims: String(input.claims || ''), defenses: String(input.defenses || ''), proceduralPosture: String(input.proceduralPosture || '') }
    return prepareRun(ws, caseId, kind, refs, payload)
  }
  const issue = input.issue && typeof input.issue === 'object' ? input.issue : null
  if (!issue || typeof issue.title !== 'string' || !issue.title.trim()) throw w06Error('invalid_request', '需要争点 issue.title', 400)
  const basis = w06ResolveFactsBasis(ws, input, caseId)
  const rawSources = Array.isArray(input.legalSources) ? input.legalSources : (Array.isArray(input.sources) ? input.sources : [])
  const legalSources = rawSources.map(w06NormalizeLegalSource)
  const refs = { kind, workflowItem: kind, issueKey: String(issue.id || issue.key || issue.title).slice(0, 200), factBasisRevision: basis.factBasisRevision, facts: basis.facts.map(({ fid, revision, factVersion }) => ({ fid, revision, factVersion })), sources: legalSources.map((s) => ({ sourceId: s.sourceId, revision: s.versionLabel })), validation }
  const payload = { w06: true, executionMode: 'model', kind, factBasisRevision: basis.factBasisRevision, basisSource: basis.basisSource, basisFacts: basis.facts, issue, legalSources, validation, caseType: String(input.caseType || ws.cases.get(caseId)?.case_type || '') }
  return prepareRun(ws, caseId, kind, refs, payload)
}

function prepareReasoningOrClaims(ws, kind, caseId, input) {
  if (kind === 'reasoning') {
    const basis = w06ResolveFactsBasis(ws, input, caseId)
    const frameworkCode = String(input.frameworkCode || input.framework || 'contract.breach_liability.v1')
    if (frameworkCode !== 'contract.breach_liability.v1') throw w06Error('reasoning_framework_required', '推理快照需要明确选择合同违约方法框架；其他案型请用手工/通用分析', 400)
    const master = ws.cases.get(caseId), caseRevision = master?.revision ?? 0
    const validation = ['provider', 'local'].includes(input.validation) ? input.validation : 'provider'
    const refs = { kind, workflowItem: kind, factBasisRevision: basis.factBasisRevision, facts: basis.facts.map(({ fid, revision, factVersion }) => ({ fid, revision, factVersion })), frameworkCode, caseRevision, validation, generationNonce: typeof input.generationNonce === 'string' && input.generationNonce ? input.generationNonce : randomUUID() }
    const payload = { w06: true, executionMode: 'model', kind, factBasisRevision: basis.factBasisRevision, basisSource: basis.basisSource, basisFacts: basis.facts, frameworkCode, caseRevision, validation, caseType: String(input.caseType || master?.case_type || 'contract'), claims: String(input.claims || ''), defenses: String(input.defenses || ''), proceduralPosture: String(input.proceduralPosture || '') }
    return prepareRun(ws, caseId, kind, refs, payload)
  }
  const raw = Array.isArray(input.keptClaimKeys) ? input.keptClaimKeys : (Array.isArray(input.kept_claim_keys) ? input.kept_claim_keys : [])
  const kept = raw.map((v) => String(v ?? '').trim()).filter(Boolean)
  if (!kept.length) throw w06Error('claims_none_selected', '律师未勾选任何请求权（keptClaimKeys 为空），请求权过滤未执行，不生成结论。', 409)
  const candidate = input.candidate && typeof input.candidate === 'object' ? input.candidate : null
  if (!candidate) throw w06Error('invalid_request', '需要请求权候选 candidate', 400)
  const caseType = String(input.caseType || input.case_type || ws.cases.get(caseId)?.case_type || '')
  const refs = { kind, workflowItem: kind, candidateHash: w06Sha(candidate), keptClaimKeys: kept, caseType }
  const payload = { w06: true, executionMode: 'pure_worker', kind, candidate, keptClaimKeys: kept, caseType, formalConclusion: false }
  return prepareRun(ws, caseId, kind, refs, payload)
}

export async function w06Prepare(ws, kind, input, _actor, signal) {
  const caseId = await w06CaseId(ws, input, 'edit')
  if (kind === 'fact_extraction') return prepareFactExtraction(ws, caseId, input, signal)
  if (kind === 'issue_identification' || kind === 'legal_analysis') return prepareIssueOrLegal(ws, kind, caseId, input)
  if (kind === 'reasoning' || kind === 'claims_filter') return prepareReasoningOrClaims(ws, kind, caseId, input)
  throw w06Error('analysis_unavailable', '本项尚未接入', 409)
}

async function runClaimsFilter(ws, claimed, controller) {
  const payload = w06Parse(claimed)
  let result
  try { result = await runPureWorker('filter_claims', { candidate: payload.candidate, keptClaimKeys: payload.keptClaimKeys, caseType: payload.caseType }, { signal: controller.signal }) }
  catch (error) { finishRun(ws, claimed, 'failed', { ...payload, workerError: error.message || '', formalConclusion: false }, 'worker_failed'); throw error }
  if (!result || result.ok !== true) {
    const code = result?.code || 'claims_filter_failed'
    finishRun(ws, claimed, 'failed', { ...payload, result: result || null, formalConclusion: false, errorCode: code }, code)
    throw w06Error(code, result?.error || '请求权过滤未通过（fail-closed），不生成结论', 409, { result: result || null })
  }
  return finishRun(ws, claimed, 'completed', { ...payload, result, filteredCandidate: result.candidate, excludedClaims: result.excludedClaims || [], keptClaimKeys: result.keptClaimKeys || [], formalConclusion: false, structuralOnly: true })
}

export async function w06RunWorkUnit(ws, input, actor, signal, row) {
  const { caseId, runId, expectedRevision } = input
  if (!['fact_extraction', 'issue_identification', 'legal_analysis', 'claims_filter', 'reasoning'].includes(row.kind))
    reject('analysis_unavailable', '本项尚未接入', 409)
  if (!['prepared', 'failed'].includes(row.status)) reject('analysis_not_claimable', '已在别处运行或版本已变化，请刷新', 409)
  try {
    if ((await w06StaleReasons(ws, row)).length) reject('analysis_source_changed', '选定输入发生变化，请重新准备', 409)
  } catch (error) {
    if (error.code === 'analysis_source_changed' || !error.code) throw error
  }
  await ws.access.must(caseId, row.kind === 'claims_filter' ? 'edit' : 'export')
  signal.throwIfAborted()
  const claimed = writeSavepoint(ws.db, () => {
    const value = claimRun(ws.db, runId, expectedRevision, row.kind)
    auditRun(ws, 'claim', value)
    return value
  })
  const controller = new AbortController()
  const promise = row.kind === 'claims_filter' ? runClaimsFilter(ws, claimed, controller) : w06GenerateKind(ws, claimed, actor, controller, signal)
  ws.running.set(runId, { controller, promise })
  try { return await promise } finally { ws.running.delete(runId) }
}
