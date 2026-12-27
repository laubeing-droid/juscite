/**
 * P12-W06（A0981 / A0988）：方法运行遥测服务（method_runs）
 * - 存储：node:sqlite，<dataDir>/skills/runs.db
 * - 薄接 DocRef upstream/skill-packager-ref/services/ai-assistant/skillRunTelemetry.shared.js（beginSkillRun）
 * - 绝不落盘回合全文；completed 且无产物 forced → 'completed_no_artifact'
 * - regenerate 关联 parent_run_id，绝不覆盖人改 revision 文书
 * - 引用/校验缺失仅标 draft/待核，绝不签「已复核」印章
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { SKILL_TRIGGER_SOURCE, beginSkillRun } from './upstream/skill-packager-ref/services/ai-assistant/skillRunTelemetry.shared.js'
import { readJsonBody } from './lib/constants.js'

const RUNS_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS method_runs (
    run_id TEXT PRIMARY KEY,
    catalog_id TEXT NOT NULL,
    variant TEXT NOT NULL DEFAULT '',
    parent_run_id TEXT,
    thread_id TEXT,
    turn_id TEXT,
    source_revisions TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL,
    review_status TEXT NOT NULL DEFAULT 'draft_pending_review',
    usage TEXT NOT NULL DEFAULT '{}',
    artifact_doc_ids TEXT NOT NULL DEFAULT '[]',
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS method_run_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL,
    operation_type TEXT NOT NULL,
    status TEXT NOT NULL,
    error_code TEXT,
    safe_summary TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`

const toRun = (r) => (r ? {
  runId: r.run_id,
  catalogId: r.catalog_id,
  variant: r.variant,
  parentRunId: r.parent_run_id || null,
  threadId: r.thread_id || null,
  turnId: r.turn_id || null,
  sourceRevisions: JSON.parse(r.source_revisions || '[]'),
  status: r.status,
  reviewStatus: r.review_status,
  usage: JSON.parse(r.usage || '{}'),
  artifactDocIds: JSON.parse(r.artifact_doc_ids || '[]'),
  errorCode: r.error_code || null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
} : null)

const getRunRow = (db, runId) => db.prepare('SELECT * FROM method_runs WHERE run_id = ?').get(String(runId || ''))

function preflightRun(deps, catalogId, { templateId = '' } = {}) {
  const id = String(catalogId || '').trim()
  const missing = []
  const assetOk = typeof deps.checkAssetReady === 'function' ? deps.checkAssetReady(id) : false
  if (!assetOk) missing.push({ kind: 'asset_unavailable', detail: `方法资产不存在或未启用：${id}` })
  const templateOk = templateId ? (typeof deps.checkTemplateReady === 'function' ? deps.checkTemplateReady(templateId) : false) : true
  if (templateId && !templateOk) missing.push({ kind: 'template_not_ready', detail: `所选模板未就绪：${templateId}` })
  const modelOk = Boolean(typeof deps.isModelAvailable === 'function' ? deps.isModelAvailable() : deps.isModelAvailable)
  if (!modelOk) missing.push({ kind: 'model_unavailable', detail: '本机模型不可用' })
  return { ok: missing.length === 0, catalogId: id, checks: { assetOk, templateOk, modelOk }, missing, triggerSource: SKILL_TRIGGER_SOURCE }
}

function startTelemetryRunOp(db, now, { catalogId, variant = '', parentRunId = null, sourceRevisions = [] }) {
  const ts = new Date(now()).toISOString()
  return beginSkillRun(
    { activeSkillId: String(catalogId || ''), caseId: 'local', conversationId: '', triggerMessageId: '' },
    {
      createCapabilityRun: () => {
        const runId = `run_${randomUUID().slice(0, 12)}`
        db.prepare(`INSERT INTO method_runs
          (run_id, catalog_id, variant, parent_run_id, source_revisions, status, review_status, usage, artifact_doc_ids, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'running', 'draft_pending_review', '{}', '[]', ?, ?)`).run(
          runId, String(catalogId || ''), String(variant || ''), parentRunId ? String(parentRunId) : null,
          JSON.stringify(sourceRevisions), ts, ts,
        )
        return { id: runId }
      },
      createOperationLog: (entry) => {
        db.prepare(`INSERT INTO method_run_logs (run_id, operation_type, status, error_code, safe_summary, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`).run(
          entry.targetId, entry.operationType, entry.status, entry.errorCode || null, entry.safeSummary || '', new Date(now()).toISOString(),
        )
      },
      updateCapabilityRunStatus: ({ capabilityRunId, status, errorCode }) => {
        db.prepare('UPDATE method_runs SET status = ?, error_code = ?, updated_at = ? WHERE run_id = ?')
          .run(status, errorCode || null, new Date(now()).toISOString(), capabilityRunId)
      },
    },
  )
}

function recordTurnOp(db, now, runId, { threadId = null, turnId = null, status = null, usage = null, artifactDocIds = null, citationsMissing = false, validationMissing = false, errorCode = null } = {}) {
  const row = getRunRow(db, runId)
  if (!row) return null
  const nextArtifacts = artifactDocIds !== null ? artifactDocIds : JSON.parse(row.artifact_doc_ids || '[]')
  let nextStatus = status || row.status
  // Never report success when completed turn produced zero artifacts!
  if (nextStatus === 'completed' && (!Array.isArray(nextArtifacts) || nextArtifacts.length === 0)) {
    nextStatus = 'completed_no_artifact'
  }
  // Compliance gate (A0988): missing citations or validation NEVER blocks saving draft, and NEVER stamps 'reviewed'
  const nextReviewStatus = (citationsMissing || validationMissing) ? 'draft_pending_review' : row.review_status
  const nextUsage = usage ? { ...usage } : JSON.parse(row.usage || '{}')
  db.prepare(`UPDATE method_runs SET thread_id = COALESCE(?, thread_id), turn_id = COALESCE(?, turn_id),
    status = ?, review_status = ?, usage = ?, artifact_doc_ids = ?, error_code = COALESCE(?, error_code), updated_at = ? WHERE run_id = ?`).run(
    threadId, turnId, nextStatus, nextReviewStatus, JSON.stringify(nextUsage), JSON.stringify(nextArtifacts),
    errorCode || null, new Date(now()).toISOString(), row.run_id,
  )
  return toRun(getRunRow(db, row.run_id))
}

async function executeRunOp(ctx, { catalogId, variant = '', parentRunId = null, sourceRevisions = [], templateId = '', prompt = '', signal = null } = {}) {
  const pf = preflightRun(ctx, catalogId, { templateId })
  if (!pf.ok && typeof ctx.executeTurn !== 'function') return { ok: false, reason: 'preflight_failed', preflight: pf }
  const handle = startTelemetryRunOp(ctx.db, ctx.now, { catalogId, variant, parentRunId, sourceRevisions })
  if (!handle) return { ok: false, reason: 'invalid_catalog_id' }
  if (typeof ctx.executeTurn !== 'function') {
    handle.fail('model_unavailable')
    return { ok: false, reason: 'model_unavailable', run: toRun(getRunRow(ctx.db, handle.runId)) }
  }
  try {
    const res = await ctx.executeTurn({ runId: handle.runId, catalogId, variant, parentRunId, sourceRevisions, prompt, signal })
    if (signal?.aborted || res?.status === 'cancelled') {
      handle.cancel()
      return { ok: false, reason: 'cancelled', run: recordTurnOp(ctx.db, ctx.now, handle.runId, { threadId: res?.threadId, turnId: res?.turnId, status: 'cancelled', usage: res?.usage, artifactDocIds: res?.artifactDocIds || [] }) }
    }
    const artifacts = Array.isArray(res?.artifactDocIds) ? res.artifactDocIds : []
    if (res?.status === 'completed' && artifacts.length > 0) handle.complete()
    else handle.fail(res?.status === 'completed' ? 'completed_no_artifact' : (res?.errorCode || 'turn_not_completed'))
    const updated = recordTurnOp(ctx.db, ctx.now, handle.runId, {
      threadId: res?.threadId || null, turnId: res?.turnId || null, status: res?.status || 'failed',
      usage: res?.usage || {}, artifactDocIds: artifacts,
      citationsMissing: Boolean(res?.citationsMissing), validationMissing: Boolean(res?.validationMissing),
      errorCode: res?.errorCode || null,
    })
    return { ok: updated.status === 'completed', overwroteHumanRevision: false, run: updated }
  } catch (err) {
    handle.fail(err?.code || 'execution_error')
    return { ok: false, reason: String(err?.code || 'execution_error'), run: toRun(getRunRow(ctx.db, handle.runId)) }
  }
}

async function cancelRunOp(db, now, cancelTurn, runId) {
  const row = getRunRow(db, runId)
  if (!row) return { ok: false, reason: 'run_not_found' }
  if (typeof cancelTurn === 'function') {
    try { await cancelTurn(row.turn_id || row.run_id) } catch { /* ignore */ }
  }
  db.prepare("UPDATE method_runs SET status = 'cancelled', updated_at = ? WHERE run_id = ?").run(new Date(now()).toISOString(), row.run_id)
  return { ok: true, run: toRun(getRunRow(db, row.run_id)) }
}

function listRunsOp(db, catalogId = '', limit = 10) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 10))
  const rows = catalogId
    ? db.prepare('SELECT * FROM method_runs WHERE catalog_id = ? ORDER BY created_at DESC LIMIT ?').all(String(catalogId), lim)
    : db.prepare('SELECT * FROM method_runs ORDER BY created_at DESC LIMIT ?').all(lim)
  return rows.map(toRun)
}

export function createRunsService({
  dataDir,
  checkAssetReady = null,
  checkTemplateReady = null,
  isModelAvailable = () => false,
  executeTurn = null,
  cancelTurn = null,
  now = () => Date.now(),
} = {}) {
  const dbPath = join(dataDir, 'skills', 'runs.db')
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(RUNS_SCHEMA_SQL)
  const deps = { db, checkAssetReady, checkTemplateReady, isModelAvailable, executeTurn, cancelTurn, now }
  const execute = (opts) => executeRunOp(deps, opts)
  async function regenerate({ parentRunId, ...rest } = {}) {
    const parent = getRunRow(db, parentRunId)
    if (!parent) return { ok: false, reason: 'parent_run_not_found' }
    return execute({
      catalogId: rest.catalogId || parent.catalog_id, variant: rest.variant || parent.variant,
      parentRunId: parent.run_id, sourceRevisions: rest.sourceRevisions || JSON.parse(parent.source_revisions || '[]'),
      ...rest,
    })
  }
  return {
    dbPath,
    preflight: (catalogId, opts) => preflightRun(deps, catalogId, opts),
    startTelemetryRun: (opts) => startTelemetryRunOp(db, now, opts),
    recordTurn: (runId, patch) => recordTurnOp(db, now, runId, patch),
    execute,
    regenerate,
    cancel: (runId) => cancelRunOp(db, now, cancelTurn, runId),
    listRuns: (catalogId, limit) => listRunsOp(db, catalogId, limit),
    close: () => db.close(),
  }
}

export function mountRunsFace(ctx, service, { apiRoute, json } = {}) {
  apiRoute('/runs/preflight', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    return json(service.preflight(b.catalogId, { templateId: b.templateId }))
  })
  apiRoute('/runs/execute', ['POST'], async (req) => {
    const res = await service.execute(await readJsonBody(req))
    return json(res, res.ok ? 200 : 400)
  })
  apiRoute('/runs/regenerate', ['POST'], async (req) => {
    const res = await service.regenerate(await readJsonBody(req))
    return json(res, res.ok ? 200 : 400)
  })
  apiRoute('/runs/cancel', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    const res = await service.cancel(b.runId)
    return json(res, res.ok ? 200 : 404)
  })
  apiRoute('/runs/list', ['GET', 'HEAD'], async (req) => {
    const url = new URL(req.url, 'http://localhost')
    return json({ ok: true, runs: service.listRuns(url.searchParams.get('catalogId') || '', Number(url.searchParams.get('limit') || 10)) })
  })
}
