import { NamedApiError } from '../shared.js'
import { resolveStance, parseExecJson } from './ei-stance-data.js'
import { YUANDIAN_LICENSE_NOTE, DEFAULT_ENDPOINT_COST } from './ei-yuandian-core.js'

/** 建表（同 cases DB，存发布绑定与多轮深挖任务）。 */
export function ensureYuandianTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS execution_artifact_bindings (
      case_id TEXT PRIMARY KEY,
      version INTEGER NOT NULL DEFAULT 1,
      owner_json TEXT NOT NULL,
      representation_revision INTEGER NOT NULL,
      input_revision INTEGER NOT NULL,
      p1_json TEXT,
      p2_json TEXT,
      full_json TEXT,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS yuandian_runs (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      status TEXT NOT NULL,
      party_id TEXT NOT NULL DEFAULT '',
      party_name TEXT NOT NULL DEFAULT '',
      stance TEXT NOT NULL DEFAULT 'unknown',
      representation_revision INTEGER NOT NULL DEFAULT 1,
      input_revision INTEGER NOT NULL DEFAULT 1,
      round INTEGER NOT NULL DEFAULT 1,
      max_depth INTEGER NOT NULL DEFAULT 2,
      max_calls INTEGER NOT NULL DEFAULT 40,
      calls_used INTEGER NOT NULL DEFAULT 0,
      cost_total REAL NOT NULL DEFAULT 0,
      visited_json TEXT NOT NULL DEFAULT '[]',
      pending_hints_json TEXT NOT NULL DEFAULT '[]',
      pages_json TEXT NOT NULL DEFAULT '[]',
      failures_json TEXT NOT NULL DEFAULT '[]',
      skipped_json TEXT NOT NULL DEFAULT '[]',
      usage_json TEXT NOT NULL DEFAULT '[]',
      stop_reason TEXT NOT NULL DEFAULT '',
      report_doc_id TEXT,
      report_doc_revision INTEGER,
      hints_doc_id TEXT,
      hints_doc_revision INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `)
}

export function sameOwner(a, b) {
  return String(a?.partyId ?? '') === String(b?.partyId ?? '')
    && String(a?.stance ?? '') === String(b?.stance ?? '')
    && Number(a?.representationRevision ?? 0) === Number(b?.representationRevision ?? 0)
    && Number(a?.inputRevision ?? 0) === Number(b?.inputRevision ?? 0)
}

export function computeOwnerSnapshot(db, caseId, input = {}) {
  const caseRow = db.prepare('SELECT id, revision FROM cases WHERE id = ?').get(caseId)
  const repRev = Number(input.representationRevision ?? caseRow?.revision ?? 1)
  const inputRev = Number(input.inputRevision ?? caseRow?.revision ?? 1)
  return {
    partyId: String(input.partyId ?? ''),
    partyName: String(input.partyName ?? ''),
    stance: resolveStance(input.stance),
    representationRevision: repRev,
    inputRevision: inputRev,
    stanceBound: Boolean(input.partyId && input.stance && input.stance !== 'unknown'),
  }
}

/** 对应 artifact_binding.rs:146 load_p1_for_current_owner（严禁 mtime 兜底）。 */
export function loadP1(db, caseId, currentOwner) {
  ensureYuandianTables(db)
  const row = db.prepare('SELECT * FROM execution_artifact_bindings WHERE case_id = ?').get(String(caseId))
  if (!row || !row.p1_json) {
    throw new NamedApiError('investigation_stale_owner', '尚未生成绑定到当前委托人的 P1 报告（禁止 mtime 最新文件兜底）', 409)
  }
  const boundOwner = JSON.parse(row.owner_json)
  if (!sameOwner(boundOwner, currentOwner)) {
    throw new NamedApiError('investigation_stale_owner', '已有 P1 产物不属于当前委托人或材料版本，请重新执行 P1', 409, { boundOwner, currentOwner })
  }
  return { owner: boundOwner, p1: JSON.parse(row.p1_json), p2: row.p2_json ? JSON.parse(row.p2_json) : null, full: row.full_json ? JSON.parse(row.full_json) : null }
}

/** 对应 artifact_binding.rs:75 publish_p1（先写报告与 clues 产物再原子绑定；写失败/空报告/委托人变更一律拒绝发布）。 */
export async function publishP1Atomic(db, caseId, owner, { reportMd, digHints, rawPages, writer, getCurrentOwner }) {
  ensureYuandianTables(db)
  if (typeof reportMd !== 'string' || !reportMd.trim()) throw new NamedApiError('empty_report_md', '报告正文为空，拒绝发布 P1', 400)
  if (typeof getCurrentOwner === 'function' && !sameOwner(getCurrentOwner(), owner))
    throw new NamedApiError('investigation_owner_changed', '生成期间委托人或版本已变更，拒绝发布旧 P1', 409)
  if (typeof writer !== 'function') throw new NamedApiError('docs_writer_unconfigured', '文书落库通道未配置，禁止伪造 docId 发布 P1', 503)
  const reportDoc = await writer({ kind: 'p1_report', content: reportMd, caseId, owner })
  if (!reportDoc?.docId) throw new NamedApiError('artifact_write_failed', 'P1 报告写入未返回 docId', 500)
  const hintsDoc = await writer({ kind: 'p1_dig_hints', content: JSON.stringify(digHints, null, 2), caseId, owner })
  if (!hintsDoc?.docId) throw new NamedApiError('artifact_write_failed', 'P1 dig_hints 写入未返回 docId', 500)
  if (typeof getCurrentOwner === 'function' && !sameOwner(getCurrentOwner(), owner))
    throw new NamedApiError('investigation_owner_changed', '落盘期间委托人或版本已变更，拒绝发布 P1', 409)
  const p1Payload = {
    reportDocId: reportDoc.docId, reportDocRevision: reportDoc.revision ?? 1,
    hintsDocId: hintsDoc.docId, hintsDocRevision: hintsDoc.revision ?? 1,
    digHints, rawPages, publishedAt: Date.now(),
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(`INSERT INTO execution_artifact_bindings (case_id, version, owner_json, representation_revision, input_revision, p1_json, p2_json, full_json, updated_at)
      VALUES (?, 1, ?, ?, ?, ?, NULL, NULL, ?)
      ON CONFLICT(case_id) DO UPDATE SET
        owner_json = excluded.owner_json, representation_revision = excluded.representation_revision,
        input_revision = excluded.input_revision, p1_json = excluded.p1_json,
        p2_json = NULL, full_json = NULL, updated_at = excluded.updated_at`)
      .run(String(caseId), JSON.stringify(owner), owner.representationRevision, owner.inputRevision, JSON.stringify(p1Payload), Date.now())
    db.exec('COMMIT')
  } catch (err) { db.exec('ROLLBACK'); throw err }
  return p1Payload
}

/** 对应 artifact_binding.rs:178 publish_deep（核对 owner 匹配后写入 P2 并清旧 full）。 */
export function publishDeep(db, caseId, owner, deepArtifacts) {
  ensureYuandianTables(db)
  const { owner: boundOwner } = loadP1(db, caseId, owner)
  const payload = { ...deepArtifacts, publishedAt: Date.now() }
  db.prepare('UPDATE execution_artifact_bindings SET p2_json = ?, full_json = NULL, updated_at = ? WHERE case_id = ?')
    .run(JSON.stringify(payload), Date.now(), String(caseId))
  return { owner: boundOwner, p2: payload }
}

/** 对应 artifact_binding.rs:200 load_full_inputs_for_current_owner。 */
export function loadFullInputs(db, caseId, currentOwner) {
  const bound = loadP1(db, caseId, currentOwner)
  if (!bound.p2) throw new NamedApiError('p2_missing', '当前委托人尚未生成 P2 深挖报告，请先执行深挖', 409)
  return { owner: bound.owner, p1: bound.p1, p2: bound.p2 }
}

export function createYuandianRun({ id, caseId, stage, owner, maxDepth, maxCalls, pendingHints = [] }) {
  return {
    id, caseId, stage, status: 'running', partyId: owner.partyId, partyName: owner.partyName, stance: owner.stance,
    representationRevision: owner.representationRevision, inputRevision: owner.inputRevision, round: 1,
    maxDepth, maxCalls, callsUsed: 0, costTotal: 0, visited: [], pendingHints, pages: [], failures: [],
    skipped: [], usage: [], stopReason: '', reportDocId: null, reportDocRevision: null,
    hintsDocId: null, hintsDocRevision: null, createdAt: Date.now(),
  }
}

export function saveYuandianRun(db, run) {
  db.prepare(`INSERT INTO yuandian_runs (
      id, case_id, stage, status, party_id, party_name, stance, representation_revision, input_revision,
      round, max_depth, max_calls, calls_used, cost_total, visited_json, pending_hints_json, pages_json,
      failures_json, skipped_json, usage_json, stop_reason, report_doc_id, report_doc_revision,
      hints_doc_id, hints_doc_revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status, round = excluded.round, calls_used = excluded.calls_used,
      cost_total = excluded.cost_total, visited_json = excluded.visited_json,
      pending_hints_json = excluded.pending_hints_json, pages_json = excluded.pages_json,
      failures_json = excluded.failures_json, skipped_json = excluded.skipped_json,
      usage_json = excluded.usage_json, stop_reason = excluded.stop_reason,
      report_doc_id = excluded.report_doc_id, report_doc_revision = excluded.report_doc_revision,
      hints_doc_id = excluded.hints_doc_id, hints_doc_revision = excluded.hints_doc_revision,
      updated_at = excluded.updated_at`)
    .run(
      run.id, run.caseId, run.stage, run.status, run.partyId, run.partyName, run.stance,
      run.representationRevision, run.inputRevision, run.round, run.maxDepth, run.maxCalls,
      run.callsUsed, run.costTotal, JSON.stringify(run.visited), JSON.stringify(run.pendingHints),
      JSON.stringify(run.pages), JSON.stringify(run.failures), JSON.stringify(run.skipped),
      JSON.stringify(run.usage), run.stopReason || '', run.reportDocId || null,
      run.reportDocRevision || null, run.hintsDocId || null, run.hintsDocRevision || null,
      run.createdAt, Date.now(),
    )
}

export function hydrateYuandianRun(row) {
  if (!row) return null
  return {
    id: row.id, caseId: row.case_id, stage: row.stage, status: row.status,
    partyId: row.party_id, partyName: row.party_name, stance: row.stance,
    representationRevision: row.representation_revision, inputRevision: row.input_revision,
    round: row.round, maxDepth: row.max_depth, maxCalls: row.max_calls,
    callsUsed: row.calls_used, costTotal: row.cost_total,
    visited: parseExecJson(row.visited_json, []), pendingHints: parseExecJson(row.pending_hints_json, []),
    pages: parseExecJson(row.pages_json, []), failures: parseExecJson(row.failures_json, []),
    skipped: parseExecJson(row.skipped_json, []), usage: parseExecJson(row.usage_json, []),
    stopReason: row.stop_reason, reportDocId: row.report_doc_id, reportDocRevision: row.report_doc_revision,
    hintsDocId: row.hints_doc_id, hintsDocRevision: row.hints_doc_revision,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
}

export async function fetchPaginatedEndpoint({ mcpCall, endpoint, subject, entityId, maxPages = 20, run, signal, matchLabel = null }) {
  const collected = []
  let totalPages = 1
  for (let page = 1; page <= totalPages && page <= maxPages; page += 1) {
    if (signal?.aborted) return { cancelled: true, pages: collected, totalPages }
    const key = `${entityId || subject}|${endpoint}|p${page}`
    if (run.visited.includes(key)) continue
    try {
      const res = await mcpCall({ endpoint, subject, entityId, page })
      const cost = Number.isFinite(res?.cost) ? res.cost : (DEFAULT_ENDPOINT_COST[endpoint] ?? 1)
      run.callsUsed += 1
      run.costTotal += cost
      run.usage.push({ key, endpoint, page, cost, usage: res?.usage || null, at: Date.now() })
      run.visited.push(key)
      totalPages = Math.max(1, Number(res?.totalPages ?? 1))
      const entry = {
        subject, entityId: entityId || null, endpoint, page, totalPages,
        docId: res?.docId || `raw_${endpoint}_${page}`, docRevision: res?.docRevision ?? 1,
        records: Array.isArray(res?.records) ? res.records : [], data: res?.data ?? null,
        matchLabel, at: Date.now(),
      }
      collected.push(entry)
      run.pages.push(entry)
    } catch (err) {
      const msg = err?.message || String(err)
      run.callsUsed += 1
      run.usage.push({ key, endpoint, page, cost: 0, error: msg, at: Date.now() })
      run.failures.push({ subject, endpoint, page, error: msg, code: err?.code || 'endpoint_failed' })
      break
    }
  }
  return { cancelled: false, pages: collected, totalPages }
}

export function getYuandianStatus(db, params = {}) {
  ensureYuandianTables(db)
  const caseId = String(params.caseId ?? '').trim()
  if (!caseId) throw new NamedApiError('case_required', '缺少 caseId', 400)
  const runId = String(params.runId ?? '').trim()
  const row = runId
    ? db.prepare('SELECT * FROM yuandian_runs WHERE case_id = ? AND id = ?').get(caseId, runId)
    : db.prepare('SELECT * FROM yuandian_runs WHERE case_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1').get(caseId)
  const bindingRow = db.prepare('SELECT * FROM execution_artifact_bindings WHERE case_id = ?').get(caseId)
  const run = hydrateYuandianRun(row)
  const liveOwner = computeOwnerSnapshot(db, caseId, params)
  const staleReasons = []
  if (bindingRow) {
    const boundOwner = JSON.parse(bindingRow.owner_json)
    if (params.partyId !== undefined || params.stance !== undefined || params.inputRevision !== undefined || params.representationRevision !== undefined) {
      if (!sameOwner(boundOwner, liveOwner)) staleReasons.push('委托人、立场或材料版本已变更，旧报告只读不冒当前')
    }
  }
  return {
    ok: true, run,
    binding: bindingRow ? {
      owner: JSON.parse(bindingRow.owner_json),
      p1: bindingRow.p1_json ? JSON.parse(bindingRow.p1_json) : null,
      p2: bindingRow.p2_json ? JSON.parse(bindingRow.p2_json) : null,
    } : null,
    stale: staleReasons.length > 0, current: Boolean(bindingRow?.p1_json) && staleReasons.length === 0,
    staleReasons, license: YUANDIAN_LICENSE_NOTE,
  }
}
