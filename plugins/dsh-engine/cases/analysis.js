import { defineTool } from '@deepseek-ai/dsh-tools'
import { reject } from './communication.js'
import { createEngineEnv, interruptTurn, nowMs, parseJsonText, patchRequest, readRequestRow, requestView, runAnalysisModelJson, safeJson } from './lib/analysis/an-common.js'
import { SRC_ANCHOR_RE, extractSrcAnchors, flagForContext, latestGroundedBlockIds, normalizeGroundedBlocks, sanitizeGroundedAnswer, scanInjection, stripInvalidAnchors } from './lib/analysis/an-guard.js'
import { createOutputs, listAnalysisOutputs, saveAnalysisOutput } from './lib/analysis/an-outputs.js'
import { buildEvidenceCatalog, runEvidenceCatalogGenerator, startEvidenceCatalogPlan } from './lib/analysis/an-catalog.js'
import { startCrossExamGeneration, startCrossExamPlan } from './lib/analysis/an-cross-exam.js'
import { reviseCrossExam, reviseCrossExamOpinion } from './lib/analysis/an-cross-exam-revise.js'
import { runDeepResearch } from './lib/analysis/an-deep.js'
import { adoptPurposeSuggestion, suggestPurposeAndAttributes } from './lib/analysis/an-purpose.js'
import { cancelBriefing, computeCaseMemoryFreshness, readBriefing, scheduleAutoBriefAfterParse, setBriefingAuto, startBriefingJob } from './lib/analysis/an-briefing.js'
import { BRIEF_EDIT_SOURCE_KINDS, createAnalysisService, findSupersedable, renderEditText } from './lib/analysis/an-brief-edits.js'

export {
  scanInjection, flagForContext, createOutputs, parseJsonText,
  startEvidenceCatalogPlan, runEvidenceCatalogGenerator,
  startCrossExamPlan, reviseCrossExamOpinion, startCrossExamGeneration,
  runDeepResearch, suggestPurposeAndAttributes, adoptPurposeSuggestion,
  setBriefingAuto, computeCaseMemoryFreshness, readBriefing, scheduleAutoBriefAfterParse, cancelBriefing,
  saveAnalysisOutput, listAnalysisOutputs, buildEvidenceCatalog, runAnalysisModelJson,
  BRIEF_EDIT_SOURCE_KINDS, renderEditText, findSupersedable, createAnalysisService,
  SRC_ANCHOR_RE, normalizeGroundedBlocks, latestGroundedBlockIds, extractSrcAnchors, stripInvalidAnchors, sanitizeGroundedAnswer,
}

const ROUTE_NAMES = [
  'catalog/plan', 'catalog/generate', 'cross-exam/plan', 'cross-exam/generate', 'cross-exam/revise',
  'deep/run', 'purpose/suggest', 'purpose/adopt', 'briefing', 'briefing/auto', 'outputs', 'requests', 'evidence-catalog',
]
const TOOL_OP_MAP = {
  catalog_plan: 'catalog/plan', catalog_generate: 'catalog/generate',
  cross_exam_plan: 'cross-exam/plan', cross_exam_generate: 'cross-exam/generate', cross_exam_revise: 'cross-exam/revise',
  deep_run: 'deep/run', purpose_suggest: 'purpose/suggest', purpose_adopt: 'purpose/adopt',
  briefing: 'briefing', briefing_auto: 'briefing/auto', outputs: 'outputs',
  requests: 'requests', cancel: 'requests', evidence_catalog: 'evidence-catalog',
}

async function performCancel(env, caseId, input) {
  const row = readRequestRow(env, caseId, input.requestId)
  if (['completed', 'failed', 'cancelled'].includes(row.status)) return { request: requestView(row), cancelled: false }
  const job = env.jobs.get(row.id)
  if (job) {
    job.controller.abort()
    try { await job.promise } catch { /* 任务内部已收尾 */ }
    return { request: requestView(readRequestRow(env, caseId, row.id)), cancelled: true }
  }
  await interruptTurn(env, row.thread_id, row.turn_id)
  patchRequest(env, row.id, { status: 'cancelled', errorCode: 'cancelled', errorMessage: '已取消', cancelledAt: nowMs() })
  return { request: requestView(readRequestRow(env, caseId, row.id)), cancelled: true }
}

function listRequests(env, caseId, input) {
  const kind = input.kind && typeof input.kind === 'string' ? input.kind : null
  const limit = Number.isSafeInteger(input.limit) && input.limit > 0 ? Math.min(input.limit, 100) : 30
  const rows = kind
    ? env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? AND kind=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(caseId, kind, limit)
    : env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(caseId, limit)
  return { requests: rows.map(requestView) }
}

const toolStatus = (env, caseId, input) => ({ requests: listRequests(env, caseId, { kind: input.kind, limit: input.limit }).requests, briefing: readBriefing(env, caseId) })

const isReadOp = (op, input) => (op === 'briefing' && (!input.action || input.action === 'read'))
  || (op === 'outputs' && (!input.action || ['list', 'get', 'latest'].includes(input.action)))
  || (op === 'requests' && (!input.action || input.action === 'get' || input.action === 'list'))
  || (op === 'purpose/suggest' && input.action === 'list')
  || ['catalog/plan', 'cross-exam/plan', 'evidence-catalog'].includes(op)

function dispatchActionSubop(env, op, caseId, input, actor) {
  if (op === 'briefing') {
    const action = input.action || 'read'
    if (action === 'read') return readBriefing(env, caseId)
    if (action === 'build') return startBriefingJob(env, caseId, { trigger: 'manual', actor })
    if (action === 'cancel') return cancelBriefing(env, caseId)
    if (action === 'parse-complete') return scheduleAutoBriefAfterParse(env, caseId)
    reject('briefing_action_invalid', '未知简报操作', 422)
  }
  if (op === 'outputs') {
    const action = input.action || 'save'
    if (action === 'save') return saveAnalysisOutput(env, caseId, input, actor)
    if (['list', 'get', 'latest'].includes(action)) return listAnalysisOutputs(env, caseId, input)
    reject('output_action_invalid', '未知产出操作', 422)
  }
  const action = input.action || 'get'
  if (action === 'get') return { request: requestView(readRequestRow(env, caseId, input.requestId)) }
  if (action === 'list') return listRequests(env, caseId, input)
  if (action === 'cancel') return performCancel(env, caseId, input)
  reject('request_action_invalid', '未知任务操作', 422)
}

async function dispatchAnalysis(env, op, input, actor, signal, toolMode = false) {
  const caseId = typeof input?.caseId === 'string' ? input.caseId : ''
  if (!caseId) reject('invalid_request', '请指定案件', 400)
  if (toolMode && op === 'status') return toolStatus(env, caseId, input)
  await env.access.must(caseId, isReadOp(op, input) ? 'view' : 'edit')
  switch (op) {
    case 'catalog/plan': return { plan: startEvidenceCatalogPlan(env, caseId, input) }
    case 'catalog/generate': return runEvidenceCatalogGenerator(env, caseId, input, actor, signal)
    case 'cross-exam/plan': return startCrossExamPlan(env, caseId, input)
    case 'cross-exam/generate': return startCrossExamGeneration(env, caseId, input, actor, signal)
    case 'cross-exam/revise': return reviseCrossExam(env, caseId, input, actor, signal)
    case 'deep/run': return runDeepResearch(env, caseId, input, actor, signal)
    case 'purpose/suggest': return suggestPurposeAndAttributes(env, caseId, input, actor, signal)
    case 'purpose/adopt': return adoptPurposeSuggestion(env, caseId, input, actor)
    case 'briefing/auto': return setBriefingAuto(env, caseId, input.enabled)
    case 'evidence-catalog': return buildEvidenceCatalog(env, caseId, input)
    case 'briefing': case 'outputs': case 'requests': return dispatchActionSubop(env, op, caseId, input, actor)
    default: reject('analysis_action_unknown', '未知案件分析操作：' + op, 422)
  }
}

function registerAnalysisTools(ctx, env) {
  ctx.tools.register(defineTool({
    name: 'case_analysis_run',
    description: '运行案件 AI 分析操作（举证清单规划/生成、质证意见、深度取证、证明目的与三性建议、简报、五类产出、证据目录）。生成结果一律为候选草稿，需律师采纳；读操作不写档。',
    parameters: {
      caseId: { type: 'string', required: true },
      op: { type: 'string', required: true, description: 'catalog_plan|catalog_generate|cross_exam_plan|cross_exam_generate|cross_exam_revise|deep_run|purpose_suggest|purpose_adopt|briefing|briefing_auto|outputs|requests|cancel' },
      payload: { type: 'string', description: 'JSON 对象，含 action 等业务参数' },
    },
    async execute(args, exec) {
      const op = TOOL_OP_MAP[args.op]
      if (!op) reject('analysis_action_unknown', '未知案件分析操作：' + args.op, 422)
      const input = { ...safeJson(args.payload || '{}', {}), caseId: args.caseId }
      if (args.op === 'cancel') input.action = 'cancel'
      return env.access.asActor(exec.signal, (actor) => dispatchAnalysis(env, op, input, actor, exec.signal, true))
    },
  }))
  ctx.tools.register(defineTool({
    name: 'case_analysis_status',
    description: '读取案件 AI 分析任务状态与最新简报/新鲜度（只读）。',
    parameters: { caseId: { type: 'string', required: true }, payload: { type: 'string', description: '可选 JSON：{kind?,limit?}' } },
    async execute(args, exec) {
      const body = safeJson(args.payload || '{}', {})
      return env.access.asActor(exec.signal, async () => { await env.access.must(args.caseId, 'view'); return toolStatus(env, args.caseId, body) })
    },
  }))
}

export function mountCaseAnalysisEngine(ctx, registry, evidenceWorkbench) {
  if (!evidenceWorkbench || !evidenceWorkbench.comms || !evidenceWorkbench.evidenceStore) reject('analysis_wiring_missing', '案件分析引擎缺少证据工作台接线', 503)
  const env = createEngineEnv(ctx, evidenceWorkbench)
  ctx.effect(() => async () => {
    for (const timer of env.briefingTimers.values()) clearTimeout(timer)
    env.briefingTimers.clear()
    for (const job of env.jobs.values()) job.controller.abort()
    for (const flight of env.briefingFlights.values()) flight.controller.abort()
    await Promise.allSettled([...env.jobs.values(), ...env.briefingFlights.values()].map((job) => job.promise))
  })
  for (const name of ROUTE_NAMES) env.comms.route('/analysis/' + name, 'POST', async (input, actor, signal) => dispatchAnalysis(env, name, input, actor, signal, false))
  registerAnalysisTools(ctx, env)
  return { env, dispatch: dispatchAnalysis }
}
