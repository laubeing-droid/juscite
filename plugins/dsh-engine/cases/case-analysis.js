import { randomUUID } from 'node:crypto'
import { reject } from './communication.js'
import { NO_STORE_HEADERS } from './lib/shared.js'
// P13-W23：现有 GET /analysis/runs 路由由 P04-W05/W06 注册；P13-W23 的
// case_ai_requests 运行页并入同一响应（runs/total/offset/limit），避免 G2 exact
// 路由重复注册冲突（见 P13-W23 回传偏差说明）。
import { analysisAiRuns, analysisStaleSweep } from './registry.js'
import {
  STANDARD_WORKFLOW, actionBlockers, advanceRunVersion, blockersFor, claimRun, classifyError,
  inputKeyOf, listRuns, prepareRun, readRun, retireUnconfirmed, selectMaterials, validateReview, viewRun,
} from './lib/analysis/ca-core.js'
import { cancelRun, prepareStandard, recoverRun, runLocalTidy, runWorkUnit, staleReasons } from './lib/analysis/ca-runner.js'
import { cancelFactCandidate, decideFactCandidate, getFactCandidates, startFactCandidates } from './lib/analysis/ca-facts.js'
import { w06Prepare } from './lib/analysis/ca-w06-exec.js'
import {
  factsMerged, publishFacts, publishIssues, runFactExtractionReview,
  runIssueIdentificationNormalize, runIssueIdentificationReview, runLegalAnalysisManual,
} from './lib/analysis/ca-w06-review.js'
import {
  adoptReasoningSnapshot, generateReasoningSnapshot, projectReasoningSnapshot,
  reasoningWorkspace, reviseReasoningNode,
} from './lib/analysis/ca-reasoning.js'
import { deliverReport } from './lib/analysis/ca-deliver.js'
import { createCaseAnalysisService, runPureWorker } from './lib/analysis/ca-worker.js'

export {
  actionBlockers, advanceRunVersion, blockersFor, claimRun, classifyError,
  createCaseAnalysisService, inputKeyOf, retireUnconfirmed, runPureWorker, validateReview,
}

const jsonReply = (body, status = 200) => Response.json(body, { status, headers: NO_STORE_HEADERS })

function ensureAnalysisTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_analysis_runs(
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'prepared',
    input_key TEXT NOT NULL, input_refs_json TEXT NOT NULL DEFAULT '{}',payload_json TEXT NOT NULL DEFAULT '{}',
    error_code TEXT NOT NULL DEFAULT '',attempts INTEGER NOT NULL DEFAULT 0,
    thread_id TEXT NOT NULL DEFAULT '',turn_id TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS case_analysis_runs_unique ON case_analysis_runs(case_id,kind,input_key);
    CREATE INDEX IF NOT EXISTS analysis_by_case ON case_analysis_runs(case_id,created_at,id);
    CREATE TABLE IF NOT EXISTS case_analysis_reasoning_projections(
    snapshot_id TEXT NOT NULL,node_id TEXT NOT NULL,case_id TEXT NOT NULL,issue_id TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',created_at INTEGER NOT NULL,
    PRIMARY KEY(snapshot_id,node_id));
    CREATE UNIQUE INDEX IF NOT EXISTS case_analysis_reasoning_projections_unique ON case_analysis_reasoning_projections(snapshot_id,node_id);
    CREATE TABLE IF NOT EXISTS case_analysis_deliveries(
    token TEXT PRIMARY KEY,case_id TEXT NOT NULL,delivery_key TEXT NOT NULL,status TEXT NOT NULL,
    title TEXT NOT NULL,filename TEXT NOT NULL,adopted_ids_json TEXT NOT NULL DEFAULT '[]',
    report_text TEXT NOT NULL DEFAULT '',document_json TEXT NOT NULL DEFAULT '{}',error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS case_analysis_deliveries_key ON case_analysis_deliveries(delivery_key)`)
}

function listRunsWithAi(ws, input) {
  const aiRuns = analysisAiRuns(ws.cases, input)
  const rawLimit = Number(input.limit)
  const itemInput = Number.isSafeInteger(rawLimit) && rawLimit > 100 ? { ...input, limit: 100 } : input
  return {
    ...listRuns(ws, itemInput),
    workflow: STANDARD_WORKFLOW.map((item) => ({ item, available: item === 'material_review' })),
    materials: ws.evidenceStore.listByCase(input.caseId).map(({ id, name }) => ({ id, name })),
    ...aiRuns,
  }
}

function readTraceEvents(ws, { caseId, runId }) {
  const run = viewRun(readRun(ws, caseId, runId))
  const events = ws.db.prepare("SELECT id AS event_id,kind,created_at,payload_json FROM audit_events WHERE subject=? AND kind LIKE 'case.analysis.%' ORDER BY created_at,rowid").all(runId)
  return {
    refs: run.refs,
    events: events.map(({ payload_json, ...event }, i) => {
      const { actor, reason, revision, previousRevision, turnId } = JSON.parse(payload_json)
      return { ...event, actor, reason, source_order: i + 1, old_version: previousRevision, new_version: revision, turnId }
    }),
  }
}

function mountStandardRoutes(ws) {
  const { comms, cases, access, evidenceStore } = ws
  const route = (name, method, operation) => comms.route('/analysis/' + name, method, async (input, actor, signal) => {
    const { caseId } = input
    await access.must(caseId, method === 'GET' ? 'view' : 'edit')
    const master = cases.get(caseId)
    if (!master || master.deleted_at) reject('analysis_case_missing', '案件已不存在', 404)
    const result = await operation(input, actor, signal)
    await comms.recheck(actor, caseId, 'view', signal)
    return result
  })
  const stdRoutes = [
    ['runs', 'GET', (i) => listRunsWithAi(ws, i)],
    ['history', 'GET', (i) => listRuns(ws, i)],
    ['prepare', 'POST', (i, a, s) => prepareStandard(ws, i, a, s)],
    ['standard', 'POST', (i, a, s) => prepareStandard(ws, i, a, s)],
    ['run', 'POST', async (i, a, s) => { const row = await runWorkUnit(ws, i, a, s); return { run: viewRun(row), recovery: row.recovery } }],
    ['cancel', 'POST', async ({ caseId, runId, expectedRevision }) => {
      const row = readRun(ws, caseId, runId)
      if (expectedRevision !== row.revision) reject('analysis_revision_conflict', '运行版本已变，请刷新', 409)
      const current = await cancelRun(ws, row)
      return { run: viewRun(current), recovery: current.recovery }
    }],
    ['item', 'GET', async ({ caseId, runId }, a, s) => {
      const row = await recoverRun(ws, readRun(ws, caseId, runId), s, a)
      return { run: viewRun(row), payload: JSON.parse(row.payload_json), recovery: row.recovery }
    }],
    // P13-W52（C014）：/analysis/stale 双分支共用单注册（带 runId=单产物 reasons，仅 caseId=台账 sweep）
    ['stale', 'GET', async (i, _a, s) => (i.runId ? { reasons: await staleReasons(ws, readRun(ws, i.caseId, i.runId), s) } : analysisStaleSweep(cases, evidenceStore, i.caseId))],
    ['trace', 'GET', (i) => readTraceEvents(ws, i)],
    ['blockers', 'GET', async ({ action, caseId, materialIds }, _a, s) => {
      if (action === 'write_local_doc') return { blockers: [] }
      if (!['material_review', 'fact_extraction', 'issue_identification', 'legal_research', 'legal_analysis', 'publish_analysis', 'deliver'].includes(action))
        reject('analysis_action_invalid', '动作不存在')
      const { refs, unread } = await selectMaterials(ws, { caseId, materialIds: materialIds?.split(',').filter(Boolean) }, s)
      return { blockers: blockersFor(action, { caseReady: !!cases.get(caseId).title, materials: refs.materialIds, unread }) }
    }],
    ['local-tidy', 'POST', (i, a, s) => runLocalTidy(ws, i, a, s)],
  ]
  for (const [name, method, op] of stdRoutes) route(name, method, op)
}

function mountDirectRoutes(ws) {
  const { comms, access, cases } = ws
  const direct = (path, methods, operation) => comms.apiRoute(path, methods, async (request) => {
    try {
      if (request.method === 'POST') {
        if (request.headers.get('sec-fetch-site') === 'cross-site') reject('forbidden', '请求来源无效', 403)
        if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) reject('invalid_request', '需要 JSON', 400)
      }
      const input = request.method === 'POST' ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
      if (!input || typeof input !== 'object' || Array.isArray(input)) reject('invalid_request', '请求体须为对象', 400)
      return jsonReply({ ok: true, ...(await access.asActor(request.signal, (actor) => operation(input, actor, request.signal, request))) })
    } catch (error) {
      const status = Number(error?.status)
      return jsonReply({ ok: false, code: error?.code || 'analysis_failed', message: error?.message || '分析操作未完成', ...(error?.extra || {}) },
        Number.isInteger(status) && status >= 400 && status < 600 ? status : 400)
    }
  })
  const directRoutes = [
    ['/case-analysis/fact-candidates', ['GET', 'HEAD', 'POST'], async (input, actor, signal, request) => {
      if (request.method !== 'POST') return getFactCandidates(ws, input)
      const action = typeof input.action === 'string' ? input.action : 'start'
      if (action === 'cancel') return cancelFactCandidate(ws, input)
      if (['decide', 'adopt', 'reject'].includes(action)) return decideFactCandidate(ws, { ...input, decision: action === 'decide' ? input.decision : action }, actor)
      return startFactCandidates(ws, input, actor, signal)
    }],
    ['/case-analysis/blockers', ['GET', 'HEAD'], async (input) => {
      const action = typeof input.action === 'string' ? input.action : 'issue_identification'
      if (!['material_review', 'fact_candidates', 'fact_extraction', 'issue_identification', 'legal_research', 'legal_analysis', 'publish_analysis', 'deliver', 'write_local_doc', 'docx_create', 'docx_edit', 'search_materials'].includes(action))
        reject('analysis_action_invalid', '动作不存在', 400)
      if (typeof input.caseId !== 'string' || !input.caseId) reject('invalid_request', '需要 caseId', 400)
      await access.must(input.caseId, 'view')
      if (['write_local_doc', 'docx_create', 'docx_edit', 'search_materials'].includes(action)) return { action, blockers: [] }
      const materialIds = Array.isArray(input.materialIds) ? input.materialIds : (typeof input.materialIds === 'string' ? input.materialIds.split(',').filter(Boolean) : undefined)
      const { refs, unread } = await selectMaterials(ws, { caseId: input.caseId, materialIds }, AbortSignal.timeout(15000))
      return { action, blockers: actionBlockers(action, { caseReady: !!cases.get(input.caseId)?.title, materials: refs.materialIds, unread }) }
    }],
    ['/analysis/facts/review', ['POST'], (i) => runFactExtractionReview(ws, i)],
    ['/analysis/facts/publish', ['POST'], (i, a, s) => publishFacts(ws, i, a, s)],
    ['/analysis/facts/merged', ['GET'], (i) => factsMerged(ws, i)],
    ['/analysis/issues/review', ['POST'], (i) => runIssueIdentificationReview(ws, i)],
    ['/analysis/issues/normalize', ['POST'], (i) => runIssueIdentificationNormalize(ws, i)],
    ['/analysis/issues/publish', ['POST'], (i, a) => publishIssues(ws, i, a)],
    ['/analysis/legal-analysis/manual', ['POST'], (i, a) => runLegalAnalysisManual(ws, i, a)],
    ['/analysis/reasoning/generate', ['POST'], (i, a, s) => generateReasoningSnapshot(ws, i, a, s)],
    ['/analysis/reasoning/revise', ['POST'], (i, a) => reviseReasoningNode(ws, i, a)],
    ['/analysis/reasoning/adopt', ['POST'], (i, a) => adoptReasoningSnapshot(ws, i, a)],
    ['/analysis/reasoning/project', ['POST'], (i, a) => projectReasoningSnapshot(ws, i, a)],
    ['/analysis/reasoning/workspace', ['GET'], (i) => reasoningWorkspace(ws, i)],
    ['/analysis/deliver', ['POST'], (i, a, s) => deliverReport(ws, i, a, s)],
  ]
  for (const [path, methods, fn] of directRoutes) direct(path, methods, fn)
}

export function mountCaseAnalysis({ comms, evidenceStore, evPaths, workbench }) {
  const { db, cases, access } = comms
  ensureAnalysisTables(db)
  comms.route('/materials/read-error', 'POST', async ({ caseId, area }, actor, signal) => {
    if (typeof caseId !== 'string' || !caseId.trim() || !['catalog', 'pages', 'evidence'].includes(area)) reject('invalid_area', '须指定案件和有效证据区')
    await access.must(caseId, 'view')
    signal.throwIfAborted()
    const id = randomUUID(), now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare(`INSERT INTO case_analysis_runs
        (id,case_id,kind,status,input_key,input_refs_json,payload_json,error_code,created_at,updated_at)
        VALUES(?,?,'evidence_read','failed',?,?,?,'evidence_read_failed',?,?)`)
        .run(id, caseId, id, JSON.stringify({ area }), JSON.stringify({ actor: actor.principalId }), now, now)
      cases.appendAudit('evidence_read_failed', caseId, { area, id, actor: actor.principalId })
      db.exec('COMMIT')
      return { id }
    } catch (e) { db.exec('ROLLBACK'); throw e }
  })
  const ws = { comms, db, cases, access, evidenceStore, evPaths, workbench, running: new Map(), w06DeliverInFlight: new Map() }
  mountStandardRoutes(ws)
  mountDirectRoutes(ws)
  const deliver = (i, a, s) => deliverReport(ws, i, a, s)
  return {
    prepareRun: (c, k, r, p, a) => prepareRun(ws, c, k, r, p, a),
    runWorkUnit: (i, a, s) => runWorkUnit(ws, i, a, s),
    staleReasons: (r, s) => staleReasons(ws, r, s),
    listRuns: (i) => listRuns(ws, i),
    startFactCandidates: (i, a, s) => startFactCandidates(ws, i, a, s),
    getFactCandidates: (i) => getFactCandidates(ws, i),
    decideFactCandidate: (i, a) => decideFactCandidate(ws, i, a),
    runFactExtraction: (i, a, s) => w06Prepare(ws, 'fact_extraction', i, a, s),
    runIssueIdentification: (i, a, s) => w06Prepare(ws, 'issue_identification', i, a, s),
    runLegalAnalysis: (i, a, s) => w06Prepare(ws, 'legal_analysis', i, a, s),
    filterClaims: (i, a, s) => w06Prepare(ws, 'claims_filter', i, a, s),
    publishFacts: (i, a, s) => publishFacts(ws, i, a, s),
    publishIssues: (i, a) => publishIssues(ws, i, a),
    publishAnalyses: deliver, deliverReport: deliver,
    generateReasoningSnapshot: (i, a, s) => generateReasoningSnapshot(ws, i, a, s),
    reviseReasoningNode: (i, a) => reviseReasoningNode(ws, i, a),
    adoptReasoningSnapshot: (i, a) => adoptReasoningSnapshot(ws, i, a),
    projectReasoningSnapshot: (i, a) => projectReasoningSnapshot(ws, i, a),
    factsMerged: (i) => factsMerged(ws, i),
    reasoningWorkspace: (i) => reasoningWorkspace(ws, i),
  }
}
