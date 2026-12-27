/**
 * P12-W06（C007 / A1290）：本机离线方法蒸馏草稿服务（distill-drafts.js）
 * - 存储：node:sqlite，<dataDir>/skills/distill.db（无第二套云数据库）
 * - 约束：默认关（config.distillEnabled !== true → distill_disabled）、单任务互斥（task_in_progress）、
 *        仅接受显式传入的 { sourceRefs, projectionTexts }（不扫历史全部会话）、
 *        无本机 provider 返回 model_unavailable（绝不降级转云，绝不发 eligibility/candidates/report）、
 *        取消调 cancelTurn 并丢弃尾包不写库、进行中重启自动置 interrupted 可显式重试、
 *        源版本 hash 变化标 stale 不可采纳、正式安装仅经既有 saveCustom。
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  buildRedactedProjection,
  scanDistilledCandidate,
  MAX_REPAIR_ATTEMPTS,
} from './upstream/distill-checks/distill-checks.js'
import { readJsonBody } from './lib/constants.js'

const hashOf = (val) => createHash('sha256').update(typeof val === 'string' ? val : JSON.stringify(val)).digest('hex')

const DISTILL_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS distill_drafts (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    source_hash TEXT NOT NULL,
    source_refs TEXT NOT NULL,
    candidate_hash TEXT,
    candidate_json TEXT,
    version TEXT,
    status TEXT NOT NULL,
    reject_reason TEXT,
    review_only INTEGER NOT NULL DEFAULT 0,
    hints_json TEXT NOT NULL DEFAULT '[]',
    projection TEXT,
    name_map_json TEXT NOT NULL DEFAULT '{}',
    adopted_skill TEXT,
    repair_attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(request_id, source_hash)
  );
`

const toDraftRow = (r) => (r ? {
  id: r.id,
  requestId: r.request_id,
  sourceHash: r.source_hash,
  sourceRefs: JSON.parse(r.source_refs || '[]'),
  candidateHash: r.candidate_hash || null,
  candidate: r.candidate_json ? JSON.parse(r.candidate_json) : null,
  version: r.version || null,
  status: r.status,
  rejectReason: r.reject_reason || null,
  reviewOnly: Boolean(r.review_only),
  hints: JSON.parse(r.hints_json || '[]'),
  projection: r.projection ? JSON.parse(r.projection) : [],
  nameMap: JSON.parse(r.name_map_json || '{}'),
  adoptedSkill: r.adopted_skill || null,
  repairAttempts: Number(r.repair_attempts || 0),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
} : null)

const getDraftById = (db, id) => toDraftRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(String(id || '')))

function prepareDraftRow(db, now, { requestId, sourceHash, sourceRefs, projectionRes, dup }) {
  const id = dup ? dup.id : `dd_${randomUUID().slice(0, 12)}`
  const nowIso = new Date(now()).toISOString()
  if (dup) {
    db.prepare("UPDATE distill_drafts SET status = 'running', reject_reason = NULL, updated_at = ? WHERE id = ?").run(nowIso, id)
  } else {
    db.prepare(`INSERT INTO distill_drafts
      (id, request_id, source_hash, source_refs, status, hints_json, projection, name_map_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?, ?)`).run(
      id, requestId, sourceHash, JSON.stringify(sourceRefs),
      JSON.stringify(projectionRes.hints), JSON.stringify(projectionRes.projected),
      JSON.stringify(projectionRes.nameMap), nowIso, nowIso,
    )
  }
  return id
}

async function scanWithRepair(turnRes, projected, repairFn) {
  let repairAttempts = 0
  let rawCandidate = turnRes?.candidate ?? turnRes?.text ?? turnRes
  let scanned = scanDistilledCandidate(rawCandidate, projected)
  while (!scanned.ok && scanned.reason && repairAttempts < MAX_REPAIR_ATTEMPTS && typeof repairFn === 'function') {
    repairAttempts += 1
    const repaired = await repairFn({ previous: rawCandidate, reason: scanned.reason, attempt: repairAttempts })
    if (!repaired) break
    rawCandidate = repaired
    scanned = scanDistilledCandidate(rawCandidate, projected)
  }
  return { scanned, repairAttempts }
}

function finalizeDraftOutcome(db, now, id, projectionRes, scanned, repairAttempts) {
  const endIso = new Date(now()).toISOString()
  const mergedHints = JSON.stringify([...new Set([...projectionRes.hints, ...scanned.hints])])
  if (!scanned.ok) {
    db.prepare('UPDATE distill_drafts SET status = \'rejected\', reject_reason = ?, hints_json = ?, repair_attempts = ?, updated_at = ? WHERE id = ?')
      .run(scanned.reason || 'schema_invalid', mergedHints, repairAttempts, endIso, id)
    return { ok: false, reason: scanned.reason, draft: getDraftById(db, id) }
  }
  const candJson = JSON.stringify(scanned.candidate)
  db.prepare(`UPDATE distill_drafts SET status = 'draft', candidate_hash = ?, candidate_json = ?, version = ?, reject_reason = NULL,
    review_only = ?, hints_json = ?, repair_attempts = ?, updated_at = ? WHERE id = ?`).run(
    hashOf(candJson), candJson, `v${scanned.candidate.schemaVersion}`, scanned.reviewOnly ? 1 : 0,
    mergedHints, repairAttempts, endIso, id,
  )
  return { ok: true, toolCallsTriggered: 0, draft: getDraftById(db, id) }
}

async function runInFlightDraft(state, params) {
  const { db, piTurn, getCurrentSourceHash, now, cancelledRequests } = state
  const { id, requestId, sourceHash, sourceRefs, projectionRes, input } = params
  try {
    const turnRes = await piTurn({
      requestId, toolPolicy: 'none', projectionTexts: projectionRes.projected,
      sourceRefs, candidateOverride: input.candidateOverride,
    })
    if (cancelledRequests.has(requestId)) {
      return { ok: false, reason: 'cancelled', discardedLatePacket: true, draft: getDraftById(db, id) }
    }
    const latestHash = typeof getCurrentSourceHash === 'function'
      ? getCurrentSourceHash(sourceRefs, input)
      : (typeof input.latestSourceHash === 'string' ? input.latestSourceHash : sourceHash)
    if (latestHash && latestHash !== sourceHash) {
      db.prepare("UPDATE distill_drafts SET status = 'stale', reject_reason = 'source_version_stale', updated_at = ? WHERE id = ?")
        .run(new Date(now()).toISOString(), id)
      return { ok: false, reason: 'source_version_stale', status: 'stale', draft: getDraftById(db, id) }
    }
    const { scanned, repairAttempts } = await scanWithRepair(turnRes, projectionRes.projected, input.repair)
    return finalizeDraftOutcome(db, now, id, projectionRes, scanned, repairAttempts)
  } catch (err) {
    if (cancelledRequests.has(requestId)) {
      return { ok: false, reason: 'cancelled', discardedLatePacket: true, draft: getDraftById(db, id) }
    }
    db.prepare("UPDATE distill_drafts SET status = 'failed', reject_reason = ?, updated_at = ? WHERE id = ?")
      .run(String(err?.code || 'distill_error'), new Date(now()).toISOString(), id)
    return { ok: false, reason: String(err?.code || 'distill_error'), error: String(err?.message || err) }
  } finally {
    if (state.inFlightRequestId === requestId) state.inFlightRequestId = null
  }
}

async function startDraftOp(state, input = {}) {
  if (state.enabled !== true) return { ok: false, reason: 'distill_disabled' }
  if (state.inFlightRequestId !== null) return { ok: false, reason: 'task_in_progress', activeRequestId: state.inFlightRequestId }
  const requestId = String(input.requestId || `dist_${randomUUID().slice(0, 12)}`).trim()
  const sourceRefs = Array.isArray(input.sourceRefs) ? input.sourceRefs : []
  const rawTexts = Array.isArray(input.projectionTexts) ? input.projectionTexts : []
  if (rawTexts.length === 0) return { ok: false, reason: 'missing_projection_texts' }
  const projectionRes = buildRedactedProjection(rawTexts, { names: input.names || [], maxChars: input.maxChars })
  const sourceHash = String(input.sourceHash || hashOf({ sourceRefs, projected: projectionRes.projected }))
  const dup = state.db.prepare('SELECT * FROM distill_drafts WHERE request_id = ? AND source_hash = ?').get(requestId, sourceHash)
  if (dup && dup.status !== 'interrupted') {
    return { ok: false, reason: 'task_in_progress', duplicate: true, draft: toDraftRow(dup) }
  }
  if (typeof state.piTurn !== 'function') return { ok: false, reason: 'model_unavailable' }
  const id = prepareDraftRow(state.db, state.now, { requestId, sourceHash, sourceRefs, projectionRes, dup })
  state.inFlightRequestId = requestId
  state.cancelledRequests.delete(requestId)
  return runInFlightDraft(state, { id, requestId, sourceHash, sourceRefs, projectionRes, input })
}

function buildAdoptedInstruction(row, task, name) {
  return [
    `# ${task.title || name}`,
    '',
    `> 来源：本机离线蒸馏草稿（${row.id} / ${row.source_hash.slice(0, 12)}），经律师人工采纳。`,
    '', '## 目标', String(task.objective || ''),
    '', '## 触发条件', ...(task.triggers || []).map((x) => `- ${x}`),
    '', '## 执行步骤', ...(task.steps || []).map((s, i) => `${i + 1}. **${s.action}**${s.instruction ? `：${s.instruction}` : ''}`),
    '', '## 输出与检查', ...(task.outputs || []).map((x) => `- 输出：${x}`), ...(task.checks || []).map((x) => `- 检查：${x}`),
    '', '## 边界', ...(task.boundaries || []).map((x) => `- ${x}`),
  ].join('\n')
}

function adoptDraftOp(state, { draftId, skillName, category = '蒸馏方法' } = {}) {
  const row = state.db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(String(draftId || ''))
  if (!row) return { ok: false, reason: 'not_found', status: 404 }
  if (row.status === 'stale') return { ok: false, reason: 'stale_cannot_adopt', status: 409 }
  if (row.status !== 'draft') return { ok: false, reason: 'invalid_draft_status', status: 409 }
  if (row.review_only) return { ok: false, reason: 'v1_review_only_cannot_adopt', status: 409 }
  if (typeof state.saveCustom !== 'function') return { ok: false, reason: 'save_custom_unavailable', status: 503 }
  const candidate = JSON.parse(row.candidate_json || '{}')
  const task = candidate.task || {}
  const name = String(skillName || task.title || row.id).trim()
  try {
    const saved = state.saveCustom({ name, description: candidate.summary || task.objective, instruction: buildAdoptedInstruction(row, task, name), category })
    state.db.prepare("UPDATE distill_drafts SET status = 'adopted', adopted_skill = ?, updated_at = ? WHERE id = ?")
      .run(String(saved?.name || name), new Date(state.now()).toISOString(), row.id)
    state.onAdopted?.(saved)
    return { ok: true, skill: saved, draft: getDraftById(state.db, row.id) }
  } catch (err) {
    return { ok: false, reason: 'adopt_failed', error: String(err?.message || err), status: 400 }
  }
}

async function cancelDraftOp(state, requestId) {
  const reqId = String(requestId || '').trim()
  state.cancelledRequests.add(reqId)
  if (typeof state.cancelTurn === 'function') {
    try { await state.cancelTurn(reqId) } catch { /* ignore interrupt errors */ }
  }
  const row = state.db.prepare('SELECT * FROM distill_drafts WHERE request_id = ? ORDER BY updated_at DESC LIMIT 1').get(reqId)
  if (row) {
    state.db.prepare("UPDATE distill_drafts SET status = 'cancelled', updated_at = ? WHERE id = ?")
      .run(new Date(state.now()).toISOString(), row.id)
  }
  if (state.inFlightRequestId === reqId) state.inFlightRequestId = null
  return { ok: true, cancelled: true, requestId: reqId, draft: row ? getDraftById(state.db, row.id) : null }
}

export function createDistillDraftsService({
  dataDir,
  enabled = false,
  piTurn = null,
  cancelTurn = null,
  saveCustom = null,
  onAdopted = null,
  getCurrentSourceHash = null,
  now = () => Date.now(),
} = {}) {
  const dbPath = join(dataDir, 'skills', 'distill.db')
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(DISTILL_SCHEMA_SQL)
  db.prepare("UPDATE distill_drafts SET status = 'interrupted', updated_at = ? WHERE status = 'running'").run(new Date(now()).toISOString())
  const state = { db, enabled, piTurn, cancelTurn, saveCustom, onAdopted, getCurrentSourceHash, now, inFlightRequestId: null, cancelledRequests: new Set() }
  return {
    dbPath,
    getStatus: () => ({ enabled: enabled === true, inFlight: state.inFlightRequestId !== null, activeRequestId: state.inFlightRequestId, modelAvailable: typeof piTurn === 'function' }),
    previewProjection: (input = {}) => buildRedactedProjection(Array.isArray(input.projectionTexts) ? input.projectionTexts : [], { names: Array.isArray(input.names) ? input.names : [], maxChars: input.maxChars }),
    startDraft: (input) => startDraftOp(state, input),
    cancelDraft: (requestId) => cancelDraftOp(state, requestId),
    listDrafts: () => db.prepare('SELECT * FROM distill_drafts ORDER BY updated_at DESC').all().map(toDraftRow),
    markStale: (draftId, reason = 'source_version_stale') => {
      const row = db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(String(draftId || ''))
      if (!row) return { ok: false, reason: 'not_found' }
      db.prepare("UPDATE distill_drafts SET status = 'stale', reject_reason = ?, updated_at = ? WHERE id = ?").run(reason, new Date(now()).toISOString(), row.id)
      return { ok: true, draft: getDraftById(db, row.id) }
    },
    adoptDraft: (input) => adoptDraftOp(state, input),
    close: () => db.close(),
  }
}

export function mountDistillFace(ctx, service, { apiRoute, json } = {}) {
  apiRoute('/distill/status', ['GET', 'HEAD'], async () => json({ ok: true, ...service.getStatus() }))
  apiRoute('/distill/preview', ['POST'], async (req) => json({ ok: true, ...service.previewProjection(await readJsonBody(req)) }))
  apiRoute('/distill/list', ['GET', 'HEAD'], async () => json({ ok: true, drafts: service.listDrafts() }))
  apiRoute('/distill/start', ['POST'], async (req) => {
    const res = await service.startDraft(await readJsonBody(req))
    return json(res, res.ok ? 200 : (res.reason === 'task_in_progress' ? 409 : res.reason === 'model_unavailable' ? 503 : res.reason === 'distill_disabled' ? 403 : 400))
  })
  apiRoute('/distill/cancel', ['POST'], async (req) => {
    const b = await readJsonBody(req)
    return json(await service.cancelDraft(b.requestId))
  })
  apiRoute('/distill/adopt', ['POST'], async (req) => {
    const res = service.adoptDraft(await readJsonBody(req))
    return json(res, res.ok ? 200 : (res.status || 400))
  })
}
