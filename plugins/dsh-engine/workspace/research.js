/**
 * Juscite workspace — 法规深研服务（P05-W16 / P05-W17 / P10-W02 / P11-W06 / P13-W07）。
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractIntakeDocument } from './intake-document.js'
import { nowIso } from './lib/shared.js'
import { completeTurn } from './research/pi-adapter.js'
import { buildCaseReadinessNote } from './research/research-runner.js'
import { createResearchRecordStore, atomicJson } from './research-record.js'
import { createDurableResearch } from './research/durable.js'
import {
  DEFAULT_SCOPE, applyResearchQualityGate, caseDocuments, delegateRole, loopback,
  mountResearchJobs, mountResearchOutbound, rejectCitationContract, researchError,
  resolveResearchScope, resumeResearchRun, routeMaterialQuestion, scopeToToolPolicy,
  deliverAnswerEnvelope,
} from './research/r-quality.js'
import {
  locateExcerptImpl, normalizeTaskStatus, readAllLocalRuns, runDocumentsOf,
  startLawReviewImpl, startMaterialQuestionImpl,
} from './research/r-service-mat.js'
import {
  prepareResearchMaterials, startAgentManagedRun, startResearchRunImpl, startStrictRun,
} from './research/r-service-runs.js'
import { createResearchJobs, createResearchQueryChain } from './research/r-jobs-chain.js'
import { factArticleKey, factChineseNumber, parseFactSearchIntent } from './research/r-fact-intent.js'
import { runFactSearchStage } from './research/r-fact-stage.js'
import { runCaseRetrievalStage } from './research/r-case-stage.js'
import {
  ARTIFACT_CONTRACT_PROMPT, artifactIntentFromUserMessage, artifactPromptContract,
  artifactRequires, containsSaveNegation, createResearchDelivery, shouldCreateArtifactFallback,
} from './research/r-delivery.js'

export {
  loopback, caseDocuments, applyResearchQualityGate, resolveResearchScope, rejectCitationContract,
  DEFAULT_SCOPE, createResearchJobs, createResearchQueryChain, routeMaterialQuestion,
  deliverAnswerEnvelope, mountResearchJobs, mountResearchOutbound, resumeResearchRun, delegateRole,
  factChineseNumber, factArticleKey, parseFactSearchIntent, runFactSearchStage, runCaseRetrievalStage,
  ARTIFACT_CONTRACT_PROMPT, containsSaveNegation, artifactIntentFromUserMessage, artifactRequires,
  artifactPromptContract, shouldCreateArtifactFallback, createResearchDelivery,
}
export {
  parseMentionBindings, mentionToolScope, parseModelJson, evaluateTaskQuality, buildStageTrace, claimStage,
  mountResearchExtensions, STAGE_LABELS, UNKNOWN_STAGE_LABEL, WORKFLOW_STEPS, DEFAULT_STEP_KEYS,
} from './research/workflow.js'
export { mountResearchExtensions as mountResearchRoutes } from './research/workflow.js'

function createTaskHistoryApi(sctx) {
  return {
    listTaskHistory({ caseId = '' } = {}) {
      const wanted = String(caseId ?? '').trim()
      return readAllLocalRuns(sctx.runsDir)
        .filter((r) => !wanted || String(r.caseId ?? '') === wanted)
        .map((r) => ({
          taskId: r.id, question: typeof r.request === 'string' ? r.request : '', status: normalizeTaskStatus(r.status),
          mode: r.mode ?? 'single', caseId: r.caseId ?? '', createdAt: r.createdAt ?? null,
          hasBody: typeof r.request === 'string' && r.request.trim() !== '', documents: runDocumentsOf(r),
          memoryClues: r.memoryClues ? { enabled: r.memoryClues.enabled === true, used: r.memoryClues.used === true, count: r.memoryClues.count ?? 0 } : null,
        }))
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')) || a.taskId.localeCompare(b.taskId))
    },
    getTaskHistory(taskId) {
      let run
      try { run = sctx.loadRun(taskId) } catch (err) { throw researchError(err?.message || '任务不存在', 404) }
      if ((run.owner && run.owner !== 'local_single_user') || (run.mode !== 'material-question' && run.owner !== 'local_single_user')) throw researchError('任务不存在', 404)
      return {
        taskId: run.id, question: typeof run.request === 'string' ? run.request : '', status: normalizeTaskStatus(run.status),
        mode: run.mode ?? 'single', caseId: run.caseId ?? '', createdAt: run.createdAt ?? null,
        hasBody: typeof run.request === 'string' && run.request.trim() !== '', documents: runDocumentsOf(run),
        documentIds: Array.isArray(run.documentIds) ? [...run.documentIds] : [], manifest: Array.isArray(run.manifest) ? run.manifest : null,
        memoryClues: run.memoryClues ?? null, error: run.error ?? '', reportDocId: run.reportDocId ?? '',
      }
    },
  }
}

function createMemoryClueApi(records) {
  const reqCaseId = (v) => { const k = String(v ?? '').trim(); if (!k) throw researchError('缺少案件 id', 400); return k }
  return {
    memoryClueSwitchState(caseId, cid = '') {
      const k = String(caseId ?? '').trim()
      return k ? records.memoryClueSwitchState(k, cid) : { caseId: '', conversationId: String(cid ?? ''), enabled: false, updatedAt: null }
    },
    setMemoryClueSwitch: (input = {}) => records.setMemoryClueSwitch(reqCaseId(input.caseId ?? input.case_id), { conversationId: input.conversationId ?? input.conversation_id ?? '', enabled: input.enabled === true }),
    saveMemoryClues: (caseId, clues) => records.saveMemoryClues(reqCaseId(caseId), clues),
    listMemoryClues: (caseId) => records.readMemoryClues(reqCaseId(caseId)),
    recordSearchEvent: (event) => records.appendSearchRecord(event),
  }
}

function createResearchServiceContext({ catalog, documents, reviewTurn, reviewWorker, modelText, dataDir, readWorkspacePath, readResearch, saveResearch, delivery, materialToolAllow }) {
  const runsDir = join(dataDir, 'workspace-data', 'legal-research', 'runs')
  mkdirSync(runsDir, { recursive: true })
  const records = createResearchRecordStore({
    dataDir,
    patchResearchNotes: async (caseId, notes) => {
      if (!caseId) return
      const cur = await readResearch(caseId)
      await saveResearch(caseId, { notes: `${cur.notes ? `${cur.notes}\n\n` : ''}${notes}` })
    },
  })
  const runs = new Map(), controllers = new Map()
  const persistRun = (run) => atomicJson(join(runsDir, `${run.id}.json`), run)
  const durable = createDurableResearch({
    runsDir, records, controllers, persistRun, loopback, reviewWorker, readWorkspacePath, modelText,
    policyFor(scope, requested) {
      const policy = scopeToToolPolicy(resolveResearchScope(scope))
      if (policy === 'none') return policy
      if (requested !== undefined && !Array.isArray(requested)) throw researchError('工具许可应为列表')
      const allow = policy.allow.filter((t) => t !== 'update_research_record' && (!requested || requested.includes(t)))
      return allow.length ? { allow } : 'none'
    },
  })
  const loadRun = (runId) => {
    const key = String(runId ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(key)) throw researchError('runId 无效', 400)
    if (runs.has(key)) return runs.get(key)
    try {
      const run = JSON.parse(readFileSync(join(runsDir, `${key}.json`), 'utf8'))
      if (run.owner) return durable.read(key)
      runs.set(key, run); return run
    } catch { throw researchError(`研究任务不存在: ${key}`, 404) }
  }
  return {
    catalog, documents, reviewTurn, reviewWorker, readWorkspacePath, materialToolAllow,
    researchDelivery: delivery ?? createResearchDelivery(), runsDir, records, runs, controllers, persistRun, durable, loadRun,
  }
}

export function createResearchService({ catalog, documents = caseDocuments, reviewTurn = completeTurn, reviewWorker = extractIntakeDocument, modelText, dataDir, readWorkspacePath, readResearch, saveResearch, delivery = null, materialToolAllow = null } = {}) {
  if (!dataDir) throw researchError('缺少 dataDir', 400)
  const sctx = createResearchServiceContext({ catalog, documents, reviewTurn, reviewWorker, modelText, dataDir, readWorkspacePath, readResearch, saveResearch, delivery, materialToolAllow })
  const { durable, records, controllers, loadRun, persistRun } = sctx
  return {
    durable,
    startLawReview: (opts) => startLawReviewImpl(sctx, opts),
    startMaterialQuestion: (input, headers, signal) => startMaterialQuestionImpl(sctx, input, headers, signal),
    locateExcerpt: (input, headers, signal) => locateExcerptImpl(sctx, input, headers, signal),
    startResearchRun: (input) => startResearchRunImpl(sctx, input),
    getResearchRun(runId) {
      const run = loadRun(runId)
      if (run.owner) return run
      return {
        ...run, caseReadinessNote: buildCaseReadinessNote(run.caseReadiness, run.request),
        sources: [
          ...(run.caseReadiness ? [{ kind: 'case-readiness', ready: run.caseReadiness.ready === true, issue: run.caseReadiness.issue ?? '', providers: run.caseReadiness.providers ?? [] }] : []),
          ...(run.reportDocId ? [{ kind: 'report-doc', id: run.reportDocId }] : []),
          ...(run.scope?.jurisdictionStatus ? [{ kind: 'jurisdiction', status: run.scope.jurisdictionStatus, jurisdiction: run.scope.jurisdiction }] : []),
        ],
      }
    },
    stopResearchRun(runId) {
      const run = loadRun(runId), controller = controllers.get(runId)
      if (!controller) return { ok: run.status !== 'running', status: run.status }
      controller.abort('user-stop'); return { ok: true, status: 'stopping' }
    },
    async resumeResearchRun(runId, input, headers, signal) {
      const run = loadRun(runId)
      if (run.owner) return durable.resume(runId, input ?? {}, headers, signal)
      if (run.mode === 'material-question') throw researchError('材料问答须按当前材料重新检索', 409)
      if (run.receipts?.some((r) => r.status !== 'injected')) throw researchError('方法注入未确认，请从原问题重新发起', 409)
      if (controllers.has(runId) || run.status === 'running') throw researchError('研究仍在进行，不能重复恢复', 409)
      await prepareResearchMaterials(sctx, run, headers, signal)
      run.status = 'running'; run.error = ''; run.resumedAt = nowIso(); run.resumeCount = (run.resumeCount ?? 0) + 1
      persistRun(run)
      const job = run.mode === 'strict' ? startStrictRun(sctx, run, { request: run.request, resume: true }) : startAgentManagedRun(sctx, run, { request: run.request, resume: Boolean(run.rrId) })
      job.catch(() => {}); return { ...run }
    },
    listResearchEvents: (runId, { offset, limit } = {}) => { const r = loadRun(runId); return r.rrId ? records.listResearchEvents(r.rrId, { offset, limit }) : { items: [], next_offset: null, total_chars: 0, total: 0 } },
    async appendNoteRevision(runId, note, expectedRevision) { const r = loadRun(runId); if (!r.rrId) throw researchError('研究记录尚未创建', 409); return records.appendNoteRevision(r.rrId, note, expectedRevision) },
    readRunTruth(runId) { const r = loadRun(runId); return { runId: r.id, status: r.status, reportDocId: r.reportDocId, error: r.error ?? '', quality: r.quality ?? null, lastSeq: r.lastSeq ?? 0 } },
    ...createMemoryClueApi(records),
    ...createTaskHistoryApi(sctx),
    async dispose() { for (const c of controllers.values()) c.abort('disposed'); await durable.dispose(); controllers.clear(); await records.dispose() },
  }
}
