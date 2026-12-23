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

const hashOf = (val) => createHash('sha256').update(typeof val === 'string' ? val : JSON.stringify(val)).digest('hex')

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
  db.exec(`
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
  `)

  // Restart recovery: any draft still 'running' from a crashed/restarted process -> 'interrupted' (explicitly retryable)
  const tsInit = new Date(now()).toISOString()
  db.prepare("UPDATE distill_drafts SET status = 'interrupted', updated_at = ? WHERE status = 'running'").run(tsInit)

  let inFlightRequestId = null
  const cancelledRequests = new Set()

  const toRow = (r) => r ? ({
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
  }) : null

  function getStatus() {
    return {
      enabled: enabled === true,
      inFlight: inFlightRequestId !== null,
      activeRequestId: inFlightRequestId,
      modelAvailable: typeof piTurn === 'function',
    }
  }

  function previewProjection(input = {}) {
    const texts = Array.isArray(input.projectionTexts) ? input.projectionTexts : []
    const names = Array.isArray(input.names) ? input.names : []
    return buildRedactedProjection(texts, { names, maxChars: input.maxChars })
  }

  async function startDraft(input = {}) {
    if (enabled !== true) {
      return { ok: false, reason: 'distill_disabled' }
    }
    if (inFlightRequestId !== null) {
      return { ok: false, reason: 'task_in_progress', activeRequestId: inFlightRequestId }
    }
    const requestId = String(input.requestId || `dist_${randomUUID().slice(0, 12)}`).trim()
    const sourceRefs = Array.isArray(input.sourceRefs) ? input.sourceRefs : []
    const rawTexts = Array.isArray(input.projectionTexts) ? input.projectionTexts : []
    if (rawTexts.length === 0) {
      return { ok: false, reason: 'missing_projection_texts' }
    }
    const projectionRes = buildRedactedProjection(rawTexts, { names: input.names || [], maxChars: input.maxChars })
    const sourceHash = String(input.sourceHash || hashOf({ sourceRefs, projected: projectionRes.projected }))

    // CAS duplicate check: UNIQUE(request_id, source_hash)
    const dup = db.prepare('SELECT * FROM distill_drafts WHERE request_id = ? AND source_hash = ?').get(requestId, sourceHash)
    if (dup && dup.status !== 'interrupted') {
      return { ok: false, reason: 'task_in_progress', duplicate: true, draft: toRow(dup) }
    }

    // Check local provider BEFORE writing running row (never fall back to cloud!)
    if (typeof piTurn !== 'function') {
      return { ok: false, reason: 'model_unavailable' }
    }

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

    inFlightRequestId = requestId
    cancelledRequests.delete(requestId)
    let repairAttempts = 0
    try {
      // Strictly local turn with toolPolicy: 'none' (no tool execution allowed)
      const turnRes = await piTurn({
        requestId,
        toolPolicy: 'none',
        projectionTexts: projectionRes.projected,
        sourceRefs,
        candidateOverride: input.candidateOverride,
      })

      // Cancelled while in-flight -> discard late packet completely, do NOT overwrite cancelled status
      if (cancelledRequests.has(requestId)) {
        return { ok: false, reason: 'cancelled', discardedLatePacket: true, draft: toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(id)) }
      }

      // Source version staleness check during generation
      const latestHash = typeof getCurrentSourceHash === 'function'
        ? getCurrentSourceHash(sourceRefs, input)
        : (typeof input.latestSourceHash === 'string' ? input.latestSourceHash : sourceHash)
      if (latestHash && latestHash !== sourceHash) {
        const tsStale = new Date(now()).toISOString()
        db.prepare("UPDATE distill_drafts SET status = 'stale', reject_reason = 'source_version_stale', updated_at = ? WHERE id = ?")
          .run(tsStale, id)
        return { ok: false, reason: 'source_version_stale', status: 'stale', draft: toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(id)) }
      }

      // Scan & validate candidate (with bounded repair count if caller supplies repairedCandidate)
      let rawCandidate = turnRes?.candidate ?? turnRes?.text ?? turnRes
      let scanned = scanDistilledCandidate(rawCandidate, projectionRes.projected)
      while (!scanned.ok && scanned.reason && repairAttempts < MAX_REPAIR_ATTEMPTS && typeof input.repair === 'function') {
        repairAttempts += 1
        const repaired = await input.repair({ previous: rawCandidate, reason: scanned.reason, attempt: repairAttempts })
        if (!repaired) break
        rawCandidate = repaired
        scanned = scanDistilledCandidate(rawCandidate, projectionRes.projected)
      }

      const endIso = new Date(now()).toISOString()
      if (!scanned.ok) {
        db.prepare(`UPDATE distill_drafts SET status = 'rejected', reject_reason = ?, hints_json = ?, repair_attempts = ?, updated_at = ? WHERE id = ?`)
          .run(scanned.reason || 'schema_invalid', JSON.stringify([...new Set([...projectionRes.hints, ...scanned.hints])]), repairAttempts, endIso, id)
        return { ok: false, reason: scanned.reason, draft: toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(id)) }
      }

      const candJson = JSON.stringify(scanned.candidate)
      const candHash = hashOf(candJson)
      const version = `v${scanned.candidate.schemaVersion}`
      db.prepare(`UPDATE distill_drafts SET status = 'draft', candidate_hash = ?, candidate_json = ?, version = ?, reject_reason = NULL,
        review_only = ?, hints_json = ?, repair_attempts = ?, updated_at = ? WHERE id = ?`).run(
        candHash, candJson, version, scanned.reviewOnly ? 1 : 0,
        JSON.stringify([...new Set([...projectionRes.hints, ...scanned.hints])]), repairAttempts, endIso, id,
      )
      return {
        ok: true,
        toolCallsTriggered: 0,
        draft: toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(id)),
      }
    } catch (err) {
      if (cancelledRequests.has(requestId)) {
        return { ok: false, reason: 'cancelled', discardedLatePacket: true, draft: toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(id)) }
      }
      db.prepare("UPDATE distill_drafts SET status = 'failed', reject_reason = ?, updated_at = ? WHERE id = ?")
        .run(String(err?.code || 'distill_error'), new Date(now()).toISOString(), id)
      return { ok: false, reason: String(err?.code || 'distill_error'), error: String(err?.message || err) }
    } finally {
      if (inFlightRequestId === requestId) inFlightRequestId = null
    }
  }

  async function cancelDraft(requestId) {
    const reqId = String(requestId || '').trim()
    cancelledRequests.add(reqId)
    if (typeof cancelTurn === 'function') {
      try { await cancelTurn(reqId) } catch { /* ignore interrupt errors */ }
    }
    const row = db.prepare('SELECT * FROM distill_drafts WHERE request_id = ? ORDER BY updated_at DESC LIMIT 1').get(reqId)
    if (row) {
      db.prepare("UPDATE distill_drafts SET status = 'cancelled', updated_at = ? WHERE id = ?")
        .run(new Date(now()).toISOString(), row.id)
    }
    if (inFlightRequestId === reqId) inFlightRequestId = null
    return { ok: true, cancelled: true, requestId: reqId, draft: row ? toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(row.id)) : null }
  }

  function listDrafts() {
    return db.prepare('SELECT * FROM distill_drafts ORDER BY updated_at DESC').all().map(toRow)
  }

  function markStale(draftId, reason = 'source_version_stale') {
    const row = db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(String(draftId || ''))
    if (!row) return { ok: false, reason: 'not_found' }
    db.prepare("UPDATE distill_drafts SET status = 'stale', reject_reason = ?, updated_at = ? WHERE id = ?")
      .run(reason, new Date(now()).toISOString(), row.id)
    return { ok: true, draft: toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(row.id)) }
  }

  function adoptDraft({ draftId, skillName, category = '蒸馏方法' } = {}) {
    const row = db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(String(draftId || ''))
    if (!row) return { ok: false, reason: 'not_found', status: 404 }
    if (row.status === 'stale') return { ok: false, reason: 'stale_cannot_adopt', status: 409 }
    if (row.status !== 'draft') return { ok: false, reason: 'invalid_draft_status', status: 409 }
    if (row.review_only) return { ok: false, reason: 'v1_review_only_cannot_adopt', status: 409 }
    if (typeof saveCustom !== 'function') return { ok: false, reason: 'save_custom_unavailable', status: 503 }
    const candidate = JSON.parse(row.candidate_json || '{}')
    const task = candidate.task || {}
    const name = String(skillName || task.title || row.id).trim()
    const instruction = [
      `# ${task.title || name}`,
      '',
      `> 来源：本机离线蒸馏草稿（${row.id} / ${row.source_hash.slice(0, 12)}），经律师人工采纳。`,
      '',
      `## 目标`,
      String(task.objective || ''),
      '',
      `## 触发条件`,
      ...(task.triggers || []).map((x) => `- ${x}`),
      '',
      `## 执行步骤`,
      ...(task.steps || []).map((s, i) => `${i + 1}. **${s.action}**${s.instruction ? `：${s.instruction}` : ''}`),
      '',
      `## 输出与检查`,
      ...(task.outputs || []).map((x) => `- 输出：${x}`),
      ...(task.checks || []).map((x) => `- 检查：${x}`),
      '',
      `## 边界`,
      ...(task.boundaries || []).map((x) => `- ${x}`),
    ].join('\n')
    try {
      const saved = saveCustom({ name, description: candidate.summary || task.objective, instruction, category })
      db.prepare("UPDATE distill_drafts SET status = 'adopted', adopted_skill = ?, updated_at = ? WHERE id = ?")
        .run(String(saved?.name || name), new Date(now()).toISOString(), row.id)
      onAdopted?.(saved)
      return { ok: true, skill: saved, draft: toRow(db.prepare('SELECT * FROM distill_drafts WHERE id = ?').get(row.id)) }
    } catch (err) {
      return { ok: false, reason: 'adopt_failed', error: String(err?.message || err), status: 400 }
    }
  }

  function close() { db.close() }

  return {
    dbPath,
    getStatus,
    previewProjection,
    startDraft,
    cancelDraft,
    listDrafts,
    markStale,
    adoptDraft,
    close,
  }
}

export function mountDistillFace(ctx, service, { apiRoute, json } = {}) {
  const readJson = async (req) => { try { return await req.json() } catch { return {} } }
  apiRoute('/distill/status', ['GET', 'HEAD'], async () => json({ ok: true, ...service.getStatus() }))
  apiRoute('/distill/preview', ['POST'], async (req) => json({ ok: true, ...service.previewProjection(await readJson(req)) }))
  apiRoute('/distill/list', ['GET', 'HEAD'], async () => json({ ok: true, drafts: service.listDrafts() }))
  apiRoute('/distill/start', ['POST'], async (req) => {
    const res = await service.startDraft(await readJson(req))
    return json(res, res.ok ? 200 : (res.reason === 'task_in_progress' ? 409 : res.reason === 'model_unavailable' ? 503 : res.reason === 'distill_disabled' ? 403 : 400))
  })
  apiRoute('/distill/cancel', ['POST'], async (req) => {
    const b = await readJson(req)
    return json(await service.cancelDraft(b.requestId))
  })
  apiRoute('/distill/adopt', ['POST'], async (req) => {
    const res = service.adoptDraft(await readJson(req))
    return json(res, res.ok ? 200 : (res.status || 400))
  })
}
