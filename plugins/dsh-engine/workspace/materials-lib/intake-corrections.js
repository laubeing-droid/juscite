import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { intakeFail } from './intake-offline.js'

const OWNER = '/v1/dsh/plugin-api/api/juscite-cases'

function pageCorrectionDb() {
  const dataDir = process.env.JUSCITE_DATA_DIR
  if (!dataDir) throw intakeFail('intake_dependency_unavailable', '纠错存储目录未配置', 503)
  const dir = join(dataDir, 'workspace-data')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'page-corrections.sqlite'))
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS page_corrections(
      id TEXT PRIMARY KEY, case_id TEXT, source_id TEXT NOT NULL, page INTEGER,
      old_revision TEXT, new_text TEXT NOT NULL, revision INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS evidence_acks(
      correction_id TEXT NOT NULL, evidence_id TEXT NOT NULL, status TEXT NOT NULL,
      detail TEXT, attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      PRIMARY KEY(correction_id,evidence_id));
    CREATE TABLE IF NOT EXISTS page_review_status(
      source_id TEXT NOT NULL, page INTEGER NOT NULL DEFAULT 0, correction_id TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY(source_id,page,correction_id));`)
  return db
}

async function casesEvidenceCall(cookie, path, body, method = 'POST') {
  const root = process.env.JUSCITE_RUNTIME_URL
  if (!root) throw intakeFail('intake_dependency_unavailable', '本机服务地址未接通', 503)
  const response = await fetch(new URL(OWNER + path, root), {
    method,
    headers: {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    redirect: 'error', signal: AbortSignal.timeout(20000),
  })
  let value = {}
  try { value = await response.json() } catch { /* ignore */ }
  if (!response.ok || value.ok === false) {
    const error = intakeFail('intake_dependency_unavailable', 'cases 证据 API 未完成请求（' + response.status + '）', response.status)
    error.casesStatus = response.status
    error.casesBody = value
    throw error
  }
  return value
}

const mapCorrectionRow = (r) => ({
  id: r.id, caseId: r.case_id, sourceId: r.source_id, page: r.page,
  sourceRevision: r.old_revision, newText: r.new_text, revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at,
})

async function syncCorrectionAck(db, row, { cookie, sourceId, oldRevision, page, caseId, quotes, now }) {
  if (!db.prepare('SELECT 1 FROM evidence_acks WHERE correction_id=? AND evidence_id=?').get(row.id, 'cases-sync')) {
    db.prepare('INSERT INTO evidence_acks(correction_id,evidence_id,status,detail,attempts,created_at,updated_at) VALUES(?,?,?,?,0,?,?)').run(row.id, 'cases-sync', 'pending', null, now, now)
  }
  const attempts = Number(db.prepare('SELECT attempts FROM evidence_acks WHERE correction_id=? AND evidence_id=?').get(row.id, 'cases-sync')?.attempts ?? 0) + 1
  const upsertAck = db.prepare('INSERT INTO evidence_acks(correction_id,evidence_id,status,detail,attempts,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(correction_id,evidence_id) DO UPDATE SET status=excluded.status,detail=excluded.detail,attempts=excluded.attempts,updated_at=excluded.updated_at')
  try {
    const res = await casesEvidenceCall(cookie, '/evidence/source-approval', {
      evidenceId: sourceId, sourceId, oldRevision: oldRevision === null ? null : String(oldRevision), quotes, correctionRevision: row.revision, page, caseId,
    })
    const revoked = Array.isArray(res.revokedEvidenceIds) ? res.revokedEvidenceIds : []
    const kept = Array.isArray(res.keptEvidenceIds) ? res.keptEvidenceIds : []
    const ack = { status: 'acked', attempts, revokedEvidenceIds: revoked, keptEvidenceIds: kept, revokedSource: res.revokedSource === true, auditId: res.auditId ?? null }
    const updated = Date.now()
    db.prepare('UPDATE evidence_acks SET status=?,detail=?,attempts=?,updated_at=? WHERE correction_id=? AND evidence_id=?').run('acked', JSON.stringify(ack), attempts, updated, row.id, 'cases-sync')
    for (const id of kept) upsertAck.run(row.id, id, 'acked', JSON.stringify({ approvalStatus: 'kept', quoteMatched: true }), attempts, now, updated)
    for (const id of revoked) upsertAck.run(row.id, id, 'acked', JSON.stringify({ approvalStatus: 'pending', revoked: true }), attempts, now, updated)
    return ack
  } catch (error) {
    const ack = { status: 'pending', attempts, code: error.code || 'cases_unavailable', message: error.message }
    db.prepare('UPDATE evidence_acks SET status=?,detail=?,attempts=?,updated_at=? WHERE correction_id=? AND evidence_id=?').run('pending', JSON.stringify(ack), attempts, Date.now(), row.id, 'cases-sync')
    return ack
  }
}

export async function savePageCorrection(input = {}, cookie = '') {
  const sourceId = String(input?.sourceId ?? input?.source_id ?? input?.materialId ?? '').trim()
  if (!sourceId) throw intakeFail('intake_input_invalid', '缺少来源 ID')
  const newText = input?.text ?? input?.newText ?? input?.new_text
  if (typeof newText !== 'string' || newText.length === 0) throw intakeFail('intake_input_invalid', '纠错正文须为非空字符串')
  const page = Number.isSafeInteger(input?.page) && input.page > 0 ? input.page : null
  const oldRevision = input?.oldRevision ?? input?.sourceRevision ?? input?.source_revision ?? null
  const caseId = input?.caseId ?? input?.case_id ?? null
  const db = pageCorrectionDb()
  try {
    const now = Date.now()
    let row = db.prepare("SELECT * FROM page_corrections WHERE source_id=? AND COALESCE(page,0)=COALESCE(?,0) AND COALESCE(old_revision,'')=? AND new_text=? ORDER BY revision DESC LIMIT 1")
      .get(sourceId, page, oldRevision === null ? '' : String(oldRevision), newText)
    if (!row) {
      const max = db.prepare('SELECT COALESCE(MAX(revision),0) AS n FROM page_corrections WHERE source_id=? AND COALESCE(page,0)=COALESCE(?,0)').get(sourceId, page)?.n ?? 0
      const id = 'cor_' + randomUUID()
      db.prepare('INSERT INTO page_corrections(id,case_id,source_id,page,old_revision,new_text,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id, caseId, sourceId, page, oldRevision === null ? null : String(oldRevision), newText, Number(max) + 1, now, now)
      row = db.prepare('SELECT * FROM page_corrections WHERE id=?').get(id)
    }
    const quotes = [newText, ...(Array.isArray(input?.quotes) ? input.quotes.filter((q) => typeof q === 'string') : [])]
    const evidenceAck = await syncCorrectionAck(db, row, { cookie, sourceId, oldRevision, page, caseId, quotes, now })
    const pendingAck = db.prepare("SELECT COUNT(*) AS n FROM evidence_acks a JOIN page_corrections c ON c.id=a.correction_id WHERE c.source_id=? AND COALESCE(c.page,0)=COALESCE(?,0) AND a.status<>'acked'").get(sourceId, page)?.n ?? 0
    const allAcked = Number(pendingAck) === 0
    db.prepare('INSERT INTO page_review_status(source_id,page,correction_id,verified,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(source_id,page,correction_id) DO UPDATE SET verified=excluded.verified,updated_at=excluded.updated_at')
      .run(sourceId, page ?? 0, row.id, allAcked ? 1 : 0, Date.now())
    return { ok: true, correctionId: row.id, revision: row.revision, correction: mapCorrectionRow(row), evidenceAck, allAcked, pageVerified: allAcked, retryable: !allAcked }
  } finally { db.close() }
}

export async function pageCorrectionAckStatus(query = {}, cookie = '') {
  const sourceId = String(query?.sourceId ?? query?.source_id ?? '').trim()
  const page = Number.isSafeInteger(Number(query?.page)) && Number(query.page) > 0 ? Number(query.page) : null
  const correctionId = query?.correctionId ?? query?.correction_id ?? null
  const caseId = query?.caseId ?? query?.case_id ?? null
  if (!sourceId && !correctionId) throw intakeFail('intake_input_invalid', '缺少来源 ID 或纠错 ID')
  const db = pageCorrectionDb()
  try {
    const corrections = correctionId
      ? db.prepare('SELECT * FROM page_corrections WHERE id=?').all(String(correctionId))
      : db.prepare('SELECT * FROM page_corrections WHERE source_id=? AND (? IS NULL OR COALESCE(page,0)=?) ORDER BY revision DESC').all(sourceId, page, page ?? 0)
    const ids = corrections.map((r) => r.id)
    const acks = ids.length ? db.prepare(`SELECT * FROM evidence_acks WHERE correction_id IN (${ids.map(() => '?').join(',')}) ORDER BY correction_id,evidence_id`).all(...ids)
      .map((r) => ({ correctionId: r.correction_id, evidenceId: r.evidence_id, status: r.status, attempts: r.attempts, detail: r.detail ? JSON.parse(r.detail) : null, updatedAt: r.updated_at })) : []
    const effectiveSource = sourceId || corrections[0]?.source_id || ''
    const effectivePage = page ?? corrections[0]?.page ?? null
    const pending = Number(db.prepare("SELECT COUNT(*) AS n FROM evidence_acks a JOIN page_corrections c ON c.id=a.correction_id WHERE c.source_id=? AND COALESCE(c.page,0)=COALESCE(?,0) AND a.status<>'acked'").get(effectiveSource, effectivePage)?.n ?? 0)
    const allAcked = pending === 0 && corrections.length > 0
    const verifiedRow = db.prepare('SELECT verified FROM page_review_status WHERE source_id=? AND page=? ORDER BY updated_at DESC LIMIT 1').get(effectiveSource, effectivePage ?? 0)
    let evidence = null, evidenceStatus = 'unavailable', evidenceError = null
    if (effectiveSource) {
      try {
        const params = new URLSearchParams({ evidenceId: effectiveSource })
        if (caseId) params.set('caseId', String(caseId))
        evidence = await casesEvidenceCall(cookie, '/evidence/source-approval-status?' + params.toString(), undefined, 'GET')
        evidenceStatus = 'ok'
      } catch (error) { evidenceError = error.message }
    }
    return {
      ok: true, sourceId: effectiveSource || null, page: effectivePage,
      corrections: corrections.map(mapCorrectionRow), acks, allAcked,
      pageVerified: allAcked && Number(verifiedRow?.verified ?? 0) === 1,
      evidence, evidenceStatus, ...(evidenceError ? { evidenceError } : {}),
    }
  } finally { db.close() }
}
