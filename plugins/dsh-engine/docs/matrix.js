// Matrix service coordinator: structured presets, multi-doc extraction runs, reviews, content, lifecycle, concepts, decisions, and builtin workflows.
import BUILTIN_WORKFLOWS_DATA from './upstream/review-anchor/builtinWorkflowsData.json' with { type: 'json' }
import { ensureMatrixTables, interruptPiTurn } from './matrix/schema.js'
import {
  applyOutputLanguage, RESPONSE_MODELS, PRESETS, extractDocumentPreset, suggestDocumentPreset,
  refineDocumentPreset, normalizeMatrixType, validateMatrixOutput, locateQuoteInText, extractJsonObjectFromText,
} from './matrix/presets.js'
import { resolveModelCatalog, catalogModelIds, validateModelChain, resolveFallbackChain, pickLane } from './matrix/models.js'
import { readPresetSource, runPresetOp, latestPresetOp, confirmPresetOp, draftColumnPromptOp } from './matrix/preset-runner.js'
import { serializeRun, getSourceOriginalOp, recordSourcePreviewOp } from './matrix/service-sources.js'
import { callTextJsonOp, callRealTurnOp, attachPipelineWatch, executeStepOp } from './matrix/service-exec.js'
import { recoverOnceOp, createRunOp, startRunOp, cancelRunOp, retryStepOp, listRunsOp, mountMatrixRuns, registerMatrixTools } from './matrix/service-runs.js'
import { WORKFLOW_COLUMN_FORMATS, MATRIX_COLUMN_FORMATS, validateWorkflowColumns, parseColumnsYaml } from './matrix/columns-yaml.js'
import { createMatrixReviews, mountMatrixReviews, registerMatrixReviewTools } from './matrix/reviews.js'
import {
  parseCellContent, parseGeneratedCellContent, formatPromptSuffix, draftColumnPrompt, sanitizeFilename,
  extractCitationMarkers, stripCitationsForExport, formatCellForExport, hasInlineCitation, checkCellFormat,
  listColumnPresets, importColumnPresets, consumeCellResultLines,
} from './matrix/cell-format.js'
import { citationRecorderKey, citeReviewCells, exportMatrixReview, mountMatrixContent, registerMatrixContentTools } from './matrix/content.js'
import { parseNdjsonLines, buildTabularMessages, generateChatTitle } from './matrix/ndjson.js'
import {
  createMatrixLifecycle, startMatrixGenerate, stopMatrixGenerate, clearMatrixCells, regenerateMatrixCell,
  ensureMatrixChat, readTableCells, extractRowColumns, mountMatrixLifecycle, registerMatrixLifecycleTools,
} from './matrix/lifecycle.js'
import { defineConceptColumn, extractConceptsForColumn } from './matrix/concepts.js'
import { segmentSourceText } from './matrix/segmentation.js'
import { normalizeDecisionProfile, resolveDecisionProfileConfig, decisionColumnConfig } from './matrix/decisions-transport.js'
import { runDecisionColumn } from './matrix/decisions.js'

export {
  applyOutputLanguage, RESPONSE_MODELS, PRESETS, extractDocumentPreset, suggestDocumentPreset, refineDocumentPreset,
  normalizeMatrixType, validateMatrixOutput, locateQuoteInText, extractJsonObjectFromText,
  resolveModelCatalog, catalogModelIds, validateModelChain, resolveFallbackChain, pickLane,
  mountMatrixRuns, registerMatrixTools, WORKFLOW_COLUMN_FORMATS, MATRIX_COLUMN_FORMATS,
  validateWorkflowColumns, parseColumnsYaml, createMatrixReviews, mountMatrixReviews, registerMatrixReviewTools,
  parseCellContent, parseGeneratedCellContent, formatPromptSuffix, draftColumnPrompt, sanitizeFilename,
  extractCitationMarkers, stripCitationsForExport, formatCellForExport, hasInlineCitation, checkCellFormat,
  listColumnPresets, importColumnPresets, consumeCellResultLines, citeReviewCells, exportMatrixReview,
  mountMatrixContent, registerMatrixContentTools, parseNdjsonLines, buildTabularMessages, generateChatTitle,
  startMatrixGenerate, stopMatrixGenerate, clearMatrixCells, regenerateMatrixCell, ensureMatrixChat,
  readTableCells, extractRowColumns, mountMatrixLifecycle, registerMatrixLifecycleTools,
  defineConceptColumn, extractConceptsForColumn, segmentSourceText,
  resolveDecisionProfileConfig, decisionColumnConfig, runDecisionColumn,
}

function createTurnRegistry(pipelineThreads, pipelineTurns) {
  return {
    bindThread(threadId, stepId) { if (threadId) pipelineThreads.set(String(threadId), { stepId: String(stepId), turnId: '' }) },
    bindTurn(threadId, turnId, stepId) {
      const key = String(turnId ?? '')
      if (key) pipelineTurns.set(key, { stepId: String(stepId), threadId: String(threadId ?? '') })
      const b = threadId ? pipelineThreads.get(String(threadId)) : null
      if (b && b.stepId === String(stepId) && key) b.turnId = key
    },
    release(stepId) {
      const id = String(stepId)
      for (const [k, v] of pipelineThreads) if (v.stepId === id) pipelineThreads.delete(k)
      for (const [k, v] of pipelineTurns) if (v.stepId === id) pipelineTurns.delete(k)
    },
  }
}

function attachReviewAndLifecycleMethods(service, { db, docs, docx, modelText, http, modelCatalog, taskPreferences, matrixReviews }) {
  const citationRecorders = new Map()
  Object.assign(service, {
    listReviews: matrixReviews.listReviews, createReview: matrixReviews.createReview, updateReview: matrixReviews.updateReview,
    deleteReview: matrixReviews.deleteReview, reviewDetail: matrixReviews.reviewDetail, importWorkflowColumns: matrixReviews.importWorkflowColumns,
    validateWorkflowColumns: matrixReviews.validateWorkflowColumns, syncRowsForDocumentChange: matrixReviews.syncRowsForDocumentChange,
    listColumnPresets, importColumnPresets, buildMatrixExportProjection: matrixReviews.buildMatrixExportProjection, formatPromptSuffix,
    draftColumnPrompt: (input = {}, options = {}) => draftColumnPromptOp({ modelText, modelCatalog, taskPreferences }, input, options),
    exportReview: (input = {}, options = {}) => exportMatrixReview(service, input, { ...options, docx, executeSkill: options.executeSkill }),
    citeTableCells: (input = {}, context = {}) => citeReviewCells(service, input, context, citationRecorders),
  })
  const lifecycle = createMatrixLifecycle({
    service, reviews: matrixReviews, db, docs, docx, modelText, http,
    getCitations: (threadId, reviewId) => {
      try { return citationRecorders.get(citationRecorderKey(threadId, reviewId))?.recorder?.citations?.() ?? [] } catch { return [] }
    },
  })
  service._matrixLifecycle = lifecycle
  for (const key of ['startMatrixGenerate', 'stopMatrixGenerate', 'clearMatrixCells', 'regenerateMatrixCell', 'ensureMatrixChat', 'readTableCells', 'askMatrixChat', 'listMatrixChats', 'getMatrixChatMessages', 'extractRowColumns']) {
    service[key] = (input = {}, options = {}) => lifecycle[key](input, options)
  }
}

export function createMatrixService({ db, docs, docx, modelText, http, modelCatalog, subscribePipeline, taskPreferences }) {
  ensureMatrixTables(db)
  const matrixReviews = createMatrixReviews({ db, docs, docx })
  const activeRuns = new Map(), pipelineThreads = new Map(), pipelineTurns = new Map(), stepStopInfo = new Map()
  const turnRegistry = createTurnRegistry(pipelineThreads, pipelineTurns)
  const stopPipelineWatch = attachPipelineWatch({ db, subscribePipeline, activeRuns, pipelineThreads, pipelineTurns, stepStopInfo })
  const catalogResolver = () => {
    try { return (typeof modelCatalog === 'function' ? modelCatalog() : modelCatalog) ?? resolveModelCatalog(process.env) }
    catch { return resolveModelCatalog(process.env) }
  }
  const callTextJson = args => callTextJsonOp(modelText, args)
  const callRealTurn = args => callRealTurnOp(http, args)
  const execCtx = { db, docs, modelText, http, taskPreferences, catalogResolver, activeRuns, stepStopInfo, turnRegistry, callTextJson, callRealTurn, recoveryPromise: null }
  const service = {
    run: (input = {}, options = {}) => runPresetOp({ db, docs, docx, modelText }, input, options),
    latest: (input = {}) => latestPresetOp({ db, docs }, input),
    confirm: (input = {}, options = {}) => confirmPresetOp({ db, docs, docx }, input, options),
    createRun: (input = {}) => createRunOp(execCtx, input),
    startRun: (runId, options = {}) => startRunOp(execCtx, runId, options),
    cancelRun: runId => cancelRunOp(execCtx, runId),
    retryStep: (runIdOrStepId, stepId, options = {}) => retryStepOp(execCtx, runIdOrStepId, stepId, options),
    runStep: (stepRow, chunk, env) => executeStepOp(execCtx, stepRow, chunk, env),
    pickLane,
    validateModelChain: (chain, catalog, defaults) => validateModelChain(chain, catalog ?? catalogResolver(), defaults),
    callTextJson, callRealTurn, defineConceptColumn, segmentSourceText,
    extractConceptsForColumn: (input = {}, options = {}) => extractConceptsForColumn(input, {
      callTextJson, callRealTurn, http,
      resolveModel: () => { try { const r = service.resolveFallbackChain?.('review.matrix'); return r?.ok && r.primary?.modelId ? r.primary.modelId : '' } catch { return '' } },
      ...options,
    }),
    resolveDecisionProfile: () => resolveDecisionProfileConfig(process.env) ?? undefined,
    decisionColumnConfig: (columnDef, options = {}) => {
      const profile = normalizeDecisionProfile(options?.decisionProfile) ?? resolveDecisionProfileConfig(process.env)
      return decisionColumnConfig(columnDef, { ...options, ...(profile ? { decisionProfile: profile, decisionReady: true } : {}) })
    },
    runDecisionColumn: (input = {}, runOptions = {}) => {
      const profile = normalizeDecisionProfile(runOptions?.decisionProfile) ?? normalizeDecisionProfile(input?.decisionProfile) ?? resolveDecisionProfileConfig(process.env)
      return runDecisionColumn({ ...input }, { db, callTextJson, http, ...(modelText !== undefined ? { modelText } : {}), ...runOptions, ...(profile ? { decisionProfile: profile } : {}) })
    },
    interruptStepTurn: (threadId, turnId, options = {}) => {
      if (typeof http !== 'function') return Promise.reject(Object.assign(new Error('本机业务接口未接通'), { code: 'http_unavailable' }))
      return http(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`, { discard: false, reason: options.reason ?? 'user-stop' }, undefined, undefined)
    },
    stopPipelineEvents: () => { try { stopPipelineWatch?.() } catch {} },
    resolveFallbackChain: (task, explicitModel, options = {}) => resolveFallbackChain(task, explicitModel, { catalog: catalogResolver(), preferences: taskPreferences?.all?.() ?? {}, ...options }),
    getRun: async runId => { await recoverOnceOp(execCtx); return serializeRun(execCtx, runId) },
    listRuns: (options = {}) => listRunsOp(execCtx, options),
    getSourceOriginal: (input = {}) => getSourceOriginalOp({ db }, input),
    recordSourcePreview: (input = {}) => recordSourcePreviewOp({ db, docs }, input),
    _readSource: (document, input) => readPresetSource(docx, document, input),
  }
  attachReviewAndLifecycleMethods(service, { db, docs, docx, modelText, http, modelCatalog, taskPreferences, matrixReviews })
  void interruptPiTurn
  return service
}

export function mountMatrix({ apiRoute, json, service }) {
  apiRoute('/matrix/run', ['POST'], async request => {
    const result = await service.run((await request.json()) ?? {}, { signal: request.signal })
    const status = result.ok ? 200
      : (result.code === 'invalid_prompt_type' || result.code === 'invalid_output_language') ? 400
        : result.code === 'revision_conflict' ? 409 : result.code === 'cancelled' ? 499
          : result.code === 'model_unavailable' ? 503 : 422
    return json(result, status)
  })
  apiRoute('/matrix/latest', ['GET', 'HEAD'], async request => {
    const result = service.latest(Object.fromEntries(new URL(request.url).searchParams))
    return json(result, result.ok ? 200 : 400)
  })
  apiRoute('/matrix/confirm', ['POST'], async request => {
    const result = await service.confirm((await request.json()) ?? {}, { signal: request.signal })
    const status = result.ok ? 200
      : result.code === 'invalid_prompt_type' ? 400
        : (result.code === 'revision_conflict' || result.code === 'ambiguous_quote') ? 409
          : (result.code === 'no_draft' || result.code === 'document_not_found') ? 404 : 422
    return json(result, status)
  })
  return service
}

export const CHAT_BUILTIN_IDS = Object.freeze(['builtin-cp-checklist', 'builtin-credit-summary', 'builtin-sha-summary'])
export const BUILTIN_PRACTICE_OPTIONS = Object.freeze([
  'General Transactions', 'Corporate', 'Finance', 'Litigation', 'Real Estate', 'Tax',
  'Employment', 'IP', 'Competition', 'Tech Transactions', 'Project Finance', 'EC/VC',
  'Private Equity', 'Private Credit', 'ECM', 'DCM', 'Lev Fin', 'Arbitration', 'Others',
])
const BUILTIN_WORKFLOW_ZH_TITLES = Object.freeze({
  'builtin-cp-checklist': '先决条件（CP）清单',
  'builtin-credit-summary': '信贷协议摘要',
  'builtin-sha-summary': '股东协议（SHA）摘要',
})
const CHAT_ID_SET = new Set(CHAT_BUILTIN_IDS)

function normalizeBuiltinItem(wf) {
  return {
    id: wf.id, title: wf.title, titleZh: BUILTIN_WORKFLOW_ZH_TITLES[wf.id] || wf.title,
    type: wf.type, practice: wf.practice || 'Others', version: wf.version || '1.0.0',
    tags: Array.isArray(wf.tags) ? wf.tags : [],
    ...(wf.columns ? { columns: wf.columns } : {}), ...(wf.format ? { format: wf.format } : {}),
    ...(wf.prompt_md ? { prompt_md: wf.prompt_md } : {}), ...(wf.description ? { description: wf.description } : {}),
    chatExposed: CHAT_ID_SET.has(wf.id), jurisdictionNote: '源示例仅限原法域参考，未核转为中国法结论',
  }
}

export function listBuiltinWorkflows({ type, practice, scope } = {}) {
  let rows = BUILTIN_WORKFLOWS_DATA.map(normalizeBuiltinItem)
  if (scope === 'chat') rows = rows.filter(r => CHAT_ID_SET.has(r.id))
  if (type) rows = rows.filter(r => r.type === String(type).trim().toLowerCase())
  if (practice) rows = rows.filter(r => r.practice === String(practice).trim())
  const byPractice = Object.fromEntries(BUILTIN_PRACTICE_OPTIONS.map(p => [p, BUILTIN_WORKFLOWS_DATA.filter(w => (w.practice || 'Others') === p).length]))
  return {
    ok: true, total: BUILTIN_WORKFLOWS_DATA.length, filteredCount: rows.length,
    counts: {
      all: BUILTIN_WORKFLOWS_DATA.length,
      assistant: BUILTIN_WORKFLOWS_DATA.filter(w => w.type === 'assistant').length,
      tabular: BUILTIN_WORKFLOWS_DATA.filter(w => w.type === 'tabular').length,
      chat: CHAT_BUILTIN_IDS.length,
    },
    practices: BUILTIN_PRACTICE_OPTIONS, practiceCounts: byPractice, items: rows,
  }
}

export function getBuiltinWorkflow(id) {
  const wanted = String(id || '').trim(), raw = BUILTIN_WORKFLOWS_DATA.find(w => w.id === wanted)
  if (!raw) throw Object.assign(new Error(`内置工作流不存在: ${wanted}`), { code: 'builtin_workflow_not_found', status: 404 })
  return { ok: true, workflow: normalizeBuiltinItem(raw), raw }
}

export function mountBuiltinWorkflows({ apiRoute, json }) {
  apiRoute('/matrix/builtin-workflows', ['GET', 'HEAD'], async request => {
    try {
      const q = new URL(request.url).searchParams, id = q.get('id')
      if (id) return json(getBuiltinWorkflow(id))
      return json(listBuiltinWorkflows({ type: q.get('type') || undefined, practice: q.get('practice') || undefined, scope: q.get('scope') || undefined }))
    } catch (error) {
      return json({ ok: false, code: error?.code || 'builtin_workflow_error', error: error?.message || String(error) }, Number(error?.status) || 400)
    }
  })
}
