/**
 * Juscite workspace — 研究作业管线（P13-W07 / A1240、A1294、A1295、A1321、A0814、A0908）。
 * 所有模型执行经现本机 Pi 回合 HTTP 面（POST /v1/threads/:id/turns + SSE + interrupt）。
 */

import { createResearchRecordStore } from '../research-record.js'
import { wsFail } from './core-utils.js'
import {
  STAGE_LABELS, UNKNOWN_STAGE_LABEL, WORKFLOW_STEPS, DEFAULT_STEP_KEYS,
  parseModelJson, parseMentionBindings, mentionToolScope,
  buildStageTrace, evaluateTaskQuality, claimStage,
} from './workflow-pure.js'
import { initWorkflowDb, snapshotRun } from './workflow-db.js'
import {
  finalizeRun, startRun, resumeRun, traceRun, rawRun, qualityOfRun, getRun,
} from './wf-exec.js'
import {
  delegateSnapshot, delegationContext, startDelegate, delegateRoleTurn,
  waitDelegate, getDelegate, pinDelegate, cancelTarget, cancelCase,
  disposeWorkflow, registerWorkflowRoutes, registerDelegateTool,
} from './wf-delegate.js'

export {
  STAGE_LABELS, UNKNOWN_STAGE_LABEL, WORKFLOW_STEPS, DEFAULT_STEP_KEYS,
  parseModelJson, parseMentionBindings, mentionToolScope,
  buildStageTrace, evaluateTaskQuality, claimStage,
}

export function createResearchWorkflow({
  dataDir, sessions, records, loopback, requestHeaders = () => ({}), timeoutMs = 120000,
} = {}) {
  if (!dataDir) throw wsFail('data_dir_required', '缺少 dataDir', 400)
  if (typeof loopback !== 'function') throw wsFail('loopback_required', '缺少 loopback 依赖', 400)
  const db = initWorkflowDb(dataDir)
  const recordStore = records ?? createResearchRecordStore({ dataDir })
  const ctx = {
    db, dataDir, sessions, loopback, recordStore, ownsRecords: !records,
    requestHeaders, timeoutMs, disposed: false,
    activeRuns: new Map(), delegates: new Map(), delegateInternals: new Map(), delegationContexts: new Map(),
  }
  return {
    db,
    start: (input, headers, signal) => startRun(ctx, input, headers, signal),
    resume: (runId, input, headers, signal) => resumeRun(ctx, runId, input, headers, signal),
    getRun: (runId) => getRun(ctx, runId),
    trace: (runId) => traceRun(ctx, runId),
    raw: (runId, opts) => rawRun(ctx, runId, opts),
    qualityOf: (runId) => qualityOfRun(ctx, runId),
    finalize: (runId, opts, headers) => finalizeRun(ctx, runId, opts, headers),
    delegate: (input, headers, signal) => delegateRoleTurn(ctx, input, headers, signal),
    waitDelegate: (delegateId, signal) => waitDelegate(ctx, delegateId, signal),
    getDelegate: (delegateId) => getDelegate(ctx, delegateId),
    pinDelegate: (delegateId, headers) => pinDelegate(ctx, delegateId, headers),
    startDelegate: (input, headers, signal, trusted) => startDelegate(ctx, input, headers, signal, trusted),
    delegationContext: (threadId, turnId) => delegationContext(ctx, threadId, turnId),
    cancel: (input) => cancelTarget(ctx, input),
    cancelCase: (caseId, reason, headers) => cancelCase(ctx, caseId, reason, headers),
    dispose: () => disposeWorkflow(ctx),
    claimStage: (runId, stepKey, fromState = 'failed') => claimStage(db, runId, stepKey, fromState),
    listDelegates: () => [...ctx.delegates.values()].map(delegateSnapshot),
    listRuns: () => db.prepare('SELECT * FROM research_runs ORDER BY created_at DESC').all().map((row) => snapshotRun(db, row)),
  }
}

/* ── 路由与工具挂载 ── */

export function mountResearchExtensions(ctx, { dataDir, sessions, defineTool, apiRoute, json, loopback, requestHeaders } = {}) {
  const records = createResearchRecordStore({ dataDir })
  const workflow = createResearchWorkflow({ dataDir, sessions, records, loopback, requestHeaders })
  const headersOf = (req) => new Headers(requestHeaders?.() ?? req?.headers ?? {})
  registerWorkflowRoutes(workflow, { apiRoute, json, headersOf })
  registerDelegateTool(ctx, workflow, defineTool, headersOf)
  ctx.effect?.(() => () => { void workflow.dispose() })
  return workflow
}
