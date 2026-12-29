/** SQLite EvidenceStore, path guards, and streaming copy-with-SHA256 helper. */
import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dirname, extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { NamedApiError } from './shared.js'
import { installIntegrity, invalidateSource } from '../evidence-integrity.js'
import { scopedAudit } from '../registry.js'

export const EVIDENCE_TEXT_EXTENSIONS = ['.txt', '.md', '.markdown']
export const EVIDENCE_MAX_TEXT_CHARS = 5_000_000

export function assertSafeSegment(raw, what) {
  if (typeof raw !== 'string' || !raw.trim()) throw new NamedApiError('validation_error', `${what} must be a non-empty string`)
  if (raw.length > 120 || !/^[A-Za-z0-9\u4e00-\u9fff._-]+$/.test(raw) || raw.startsWith('.') || raw.includes('..')) {
    throw new NamedApiError('validation_error', `${what} is not a safe path segment: ${JSON.stringify(raw.slice(0, 40))}`)
  }
  return raw
}

export const escapeLike = (raw) => raw.replace(/[\\%_]/g, (c) => `\\${c}`)
export function snippetOf(text, query) {
  const first = query.split(/\s+/).filter(Boolean)[0] ?? '', at = first ? text.indexOf(first) : -1
  const start = at < 0 ? 0 : Math.max(0, at - 30)
  return `${start > 0 ? '…' : ''}${text.slice(start, start + 100)}${text.length > start + 100 ? '…' : ''}`
}
export const clampLimit = (raw, dflt) => {
  const n = Number(raw)
  return !Number.isFinite(n) || n <= 0 ? dflt : Math.min(Math.floor(n), 500)
}

export function rowToEvidence(r) {
  return {
    id: r.id, caseId: r.case_id, name: r.name, fileName: r.file_name, sourcePath: r.source_path,
    tag: r.tag, size: Number(r.size), sha256: r.sha256 ?? null, hasText: false,
    revision: Number(r.revision ?? 1), approvedBy: r.approved_by || '', approvedAt: r.approved_at || null,
    kind: r.kind ?? null, runId: r.run_id ?? null, derivedSha256: r.derived_sha256 ?? null,
    summary: r.summary ?? '', reviewStatus: r.review_status ?? null, reviewNote: r.review_note ?? '',
    reviewedBy: r.reviewed_by ?? '', reviewedAt: r.reviewed_at ?? null,
    confirmed: r.review_status === 'confirmed' || (r.review_status == null && !!r.approved_by),
    createdAt: r.created_at, updatedAt: r.updated_at,
  }
}

function initEvidenceSchema(db) {
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec(`
    CREATE TABLE IF NOT EXISTS evidence (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, file_name TEXT NOT NULL,
      source_path TEXT, tag TEXT, size INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_evidence_case ON evidence(case_id, created_at);
    CREATE TABLE IF NOT EXISTS evidence_text (
      evidence_id TEXT PRIMARY KEY REFERENCES evidence(id) ON DELETE CASCADE,
      text TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT, payload_json TEXT, created_at INTEGER NOT NULL
    );
  `)
  const existingCols = new Set(db.prepare('PRAGMA table_info(evidence)').all().map((c) => c.name))
  const extraCols = [
    ['sha256', 'TEXT'], ['revision', 'INTEGER NOT NULL DEFAULT 1'], ['approved_by', "TEXT NOT NULL DEFAULT ''"],
    ['approved_at', 'INTEGER'], ['kind', 'TEXT'], ['run_id', 'TEXT'], ['derived_sha256', 'TEXT'],
    ['summary', "TEXT NOT NULL DEFAULT ''"], ['review_status', 'TEXT'], ['review_note', "TEXT NOT NULL DEFAULT ''"],
    ['reviewed_by', "TEXT NOT NULL DEFAULT ''"], ['reviewed_at', 'INTEGER'],
  ]
  for (const [col, def] of extraCols) {
    if (!existingCols.has(col)) db.exec(`ALTER TABLE evidence ADD COLUMN ${col} ${def}`)
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_evidence_forensic_dedupe
    ON evidence(case_id, run_id, derived_sha256) WHERE run_id IS NOT NULL AND derived_sha256 IS NOT NULL`)
  installIntegrity(db)
}

function formatArchivedRow(mapped, cid, rid, deduplicated) {
  return {
    evId: mapped.id, id: mapped.id, caseId: cid, runId: rid,
    status: mapped.reviewStatus || 'pending_review', reviewStatus: mapped.reviewStatus || 'pending_review',
    confirmed: mapped.confirmed, deduplicated, fileName: mapped.fileName, sha256: mapped.sha256,
  }
}

function revokeEvidenceRecordsForSource(db, sid, oldRev, texts, now, result) {
  const hasTable = (name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  const hasVersions = hasTable('evidence_record_versions')
  const records = hasTable('evidence_records') ? db.prepare('SELECT * FROM evidence_records WHERE deleted_at IS NULL').all() : []
  for (const row of records) {
    let detail = {}
    try { detail = JSON.parse(row.detail || '{}') } catch {}
    if (!(detail.sourceId === sid || row.fid === sid)) continue
    if (oldRev !== null) {
      const rev = detail.sourceRevision ?? detail.ocrRevision
      if (rev !== undefined && rev !== null && String(rev) !== oldRev) { result.skipped.push({ evidenceId: row.id, reason: 'revision_mismatch' }); continue }
    }
    const quote = typeof detail.quote === 'string' ? detail.quote.trim() : ''
    if (quote.length > 0 && texts.some((t) => t.includes(quote))) { result.keptEvidenceIds.push(row.id); continue }
    const baseSnap = { id: row.id, caseId: row.case_id, fid: row.fid, name: row.name }
    if (hasVersions) db.prepare('INSERT OR IGNORE INTO evidence_record_versions VALUES(?,?,?)').run(row.id, row.revision, JSON.stringify({ ...detail, ...baseSnap, revision: row.revision }))
    const nextDetail = { ...detail, approvalStatus: 'pending', statusReason: quote ? 'source_corrected_quote_mismatch' : 'source_corrected_empty_quote' }
    if (Number(db.prepare('UPDATE evidence_records SET detail = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?').run(JSON.stringify(nextDetail), now, row.id, row.revision).changes) !== 1) continue
    result.revokedEvidenceIds.push(row.id)
    if (!hasVersions) continue
    db.prepare('INSERT OR IGNORE INTO evidence_record_versions VALUES(?,?,?)').run(row.id, row.revision + 1, JSON.stringify({ ...nextDetail, ...baseSnap, revision: row.revision + 1 }))
    for (const snap of db.prepare('SELECT revision, snapshot FROM evidence_record_versions WHERE id = ?').all(row.id)) {
      let parsed = null
      try { parsed = JSON.parse(snap.snapshot) } catch { continue }
      if (parsed?.approvalStatus === 'approved' && snap.revision < row.revision + 1) {
        parsed.approvalStatus = 'pending'; parsed.staleApproval = true; parsed.statusReason = 'approval_revoked_by_source_correction'
        db.prepare('UPDATE evidence_record_versions SET snapshot = ? WHERE id = ? AND revision = ?').run(JSON.stringify(parsed), row.id, snap.revision)
      }
    }
  }
}

export class EvidenceStore {
  constructor(dbPath) {
    this.dbPath = dbPath
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    initEvidenceSchema(this.db)
  }

  insert(row) {
    this.db.prepare(`INSERT INTO evidence (id, case_id, name, file_name, source_path, tag, size, created_at, updated_at, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(row.id, row.caseId, row.name, row.fileName, row.sourcePath, row.tag, row.size, row.createdAt, row.updatedAt, row.sha256 ?? null)
  }

  get(id) {
    const r = this.db.prepare('SELECT * FROM evidence WHERE id = ?').get(id)
    return r ? this.enrich(rowToEvidence(r)) : undefined
  }

  listByCase(caseId) {
    return this.db.prepare('SELECT * FROM evidence WHERE case_id = ? ORDER BY created_at DESC, id').all(caseId).map((r) => this.enrich(rowToEvidence(r)))
  }

  listAll(limit = 200) {
    return this.db.prepare('SELECT * FROM evidence ORDER BY created_at DESC, id LIMIT ?').all(clampLimit(limit, 200)).map((r) => this.enrich(rowToEvidence(r)))
  }

  enrich(row) {
    const out = { ...row, hasText: this.hasText(row.id) }
    if (typeof this._cloudSourceLookup === 'function') {
      const cloudSource = this._cloudSourceLookup(row.id)
      if (cloudSource) out.cloudSource = cloudSource
    }
    return out
  }

  setTag(id, tag) {
    if (!this.get(id)) return undefined
    this.db.prepare('UPDATE evidence SET tag = ?, updated_at = ? WHERE id = ?').run(tag, Date.now(), id)
    return this.get(id)
  }

  putText(evidenceId, text, pageUpdate = false) {
    if (!pageUpdate && this.getText(evidenceId) !== text) {
      if (this.db.prepare('SELECT 1 FROM page_text_revisions WHERE evidence_id=?').get(evidenceId)) {
        throw new NamedApiError('page_review_required', '本件已有逐页纠错，请按页更新', 409)
      }
      invalidateSource(this.db, evidenceId, '原件识别正文已更新')
    }
    const now = Date.now()
    this.db.prepare(`INSERT INTO evidence_text (evidence_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(evidence_id) DO UPDATE SET text = excluded.text, updated_at = MAX(evidence_text.updated_at + 1, excluded.updated_at)`).run(evidenceId, text, now)
    this.db.prepare('UPDATE evidence SET updated_at = ? WHERE id = ?').run(now, evidenceId)
  }

  getText(evidenceId) {
    if (this.db.prepare('SELECT 1 FROM evidence_text_rebuild WHERE evidence_id=?').get(evidenceId)) {
      return this.db.prepare('SELECT text FROM page_text_revisions WHERE evidence_id=? AND (page_no,revision) IN (SELECT page_no,max(revision) FROM page_text_revisions WHERE evidence_id=? GROUP BY page_no) ORDER BY page_no').all(evidenceId, evidenceId).map((r) => r.text).join('\f')
    }
    return this.db.prepare('SELECT text FROM evidence_text WHERE evidence_id = ?').get(evidenceId)?.text
  }

  hasText(evidenceId) { return !!this.db.prepare('SELECT 1 FROM evidence_text WHERE evidence_id = ?').get(evidenceId) }

  search(query, limit = 50) {
    const trimmed = query.trim()
    if (!trimmed) return []
    const rows = this.db.prepare(`SELECT evidence_id, text FROM evidence_text WHERE evidence_id NOT IN (SELECT evidence_id FROM evidence_text_rebuild) AND text LIKE ? ESCAPE '\\' LIMIT ?`).all(`%${escapeLike(trimmed)}%`, clampLimit(limit, 50))
    return rows.map((tr) => ({ ev: this.get(tr.evidence_id), text: tr.text })).filter((x) => x.ev).map((x) => ({ evidence: x.ev, snippet: snippetOf(x.text, trimmed) }))
  }

  delete(id) {
    this.db.prepare('DELETE FROM evidence_text WHERE evidence_id = ?').run(id)
    this.db.prepare('DELETE FROM evidence WHERE id = ?').run(id)
  }

  archiveEvidenceRun({ caseId, runId, resultSha256, sourcePath, sourceSha256, summary = '', purpose = '', evidenceDir, name } = {}) {
    const cid = assertSafeSegment(String(caseId ?? ''), 'caseId'), rid = assertSafeSegment(String(runId ?? ''), 'runId')
    const derivedSha = String(resultSha256 ?? '').trim().toLowerCase()
    if (!/^[a-f0-9]{64}$/.test(derivedSha)) throw new NamedApiError('validation_error', 'resultSha256 must be a 64-char lowercase hex SHA-256', 400)
    if (typeof sourcePath !== 'string' || !sourcePath.trim() || !existsSync(sourcePath) || !lstatSync(sourcePath).isFile()) throw new NamedApiError('forensic_source_missing', '归档原件不存在或不可读取', 409)
    const bytes = readFileSync(sourcePath), actualSha = createHash('sha256').update(bytes).digest('hex')
    if (sourceSha256 !== undefined && String(sourceSha256).trim().toLowerCase() !== actualSha) throw new NamedApiError('forensic_source_changed', '原件内容已变化，拒绝归档', 409)
    const db = this.db, lookup = () => db.prepare('SELECT * FROM evidence WHERE case_id = ? AND run_id = ? AND derived_sha256 = ?').get(cid, rid, derivedSha)
    db.exec('BEGIN IMMEDIATE')
    try {
      const existing = lookup()
      if (existing) { db.exec('COMMIT'); return formatArchivedRow(this.enrich(rowToEvidence(existing)), cid, rid, true) }
      const evId = `ev_${randomUUID()}`, fileName = `${evId}${extname(sourcePath) || '.bin'}`
      const targetDir = evidenceDir || join(dirname(this.dbPath), 'juscite.evidence.board', 'cases', cid, 'evidence')
      mkdirSync(targetDir, { recursive: true })
      const targetPath = join(targetDir, fileName), tmpPath = `${targetPath}.${randomUUID()}.part`
      writeFileSync(tmpPath, bytes, { mode: 0o600 }); renameSync(tmpPath, targetPath)
      const now = Date.now(), displayName = typeof name === 'string' && name.trim() ? name.trim() : `取证归档 · ${rid}`
      db.prepare(`INSERT INTO evidence (id, case_id, name, file_name, source_path, tag, size, created_at, updated_at, sha256, kind, run_id, derived_sha256, summary, review_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'forensic_run', ?, ?, ?, 'pending_review')`)
        .run(evId, cid, displayName, fileName, sourcePath, 'forensic_run', bytes.byteLength, now, now, actualSha, rid, derivedSha, String(summary || purpose || '').slice(0, 2000))
      this.appendAudit('forensic_run_archived', evId, { caseId: cid, runId: rid, derivedSha256: derivedSha, sourceSha256: actualSha, status: 'pending_review' })
      db.exec('COMMIT')
      return { evId, id: evId, caseId: cid, runId: rid, status: 'pending_review', reviewStatus: 'pending_review', confirmed: false, deduplicated: false, fileName, sha256: actualSha }
    } catch (error) {
      try { db.exec('ROLLBACK') } catch {}
      if (String(error?.message || '').includes('UNIQUE constraint failed')) {
        const winner = lookup()
        if (winner) return formatArchivedRow(this.enrich(rowToEvidence(winner)), cid, rid, true)
      }
      throw error
    }
  }

  reviewEvidenceRun({ evidenceId, status, reviewer = '', note = '' } = {}) {
    const id = String(evidenceId ?? '').trim()
    if (!id) throw new NamedApiError('validation_error', 'evidenceId is required', 400)
    if (!['pending_review', 'confirmed', 'rejected'].includes(status)) throw new NamedApiError('validation_error', 'review status must be pending_review|confirmed|rejected', 400)
    const existing = this.get(id)
    if (!existing) throw new NamedApiError('not_found', `evidence not found: ${id}`, 404)
    const now = Date.now(), actor = String(reviewer ?? '').trim(), memo = String(note ?? '').trim().slice(0, 2000)
    if (status === 'confirmed') {
      this.db.prepare(`UPDATE evidence SET review_status = 'confirmed', review_note = ?, reviewed_by = ?, reviewed_at = ?, approved_by = ?, approved_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ?`).run(memo, actor, now, actor || 'manual', now, now, id)
    } else {
      this.db.prepare(`UPDATE evidence SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, approved_by = '', approved_at = NULL, updated_at = ?, revision = revision + 1 WHERE id = ?`).run(status, memo, actor, now, now, id)
    }
    this.appendAudit('forensic_run_reviewed', id, { caseId: existing.caseId, runId: existing.runId, status, reviewer: actor })
    return this.get(id)
  }

  count() { return Number(this.db.prepare('SELECT COUNT(*) AS n FROM evidence').get().n) }

  appendAudit(kind, subject, payload) {
    const id = `aud_${randomUUID()}`
    this.db.prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)').run(id, kind, subject ?? null, payload === undefined ? null : JSON.stringify(payload), Date.now())
    return id
  }

  listAudit(opts = {}) {
    if (opts.caseId) return scopedAudit(this.db, opts)
    const limit = clampLimit(opts.limit, 200)
    const rows = opts.kind
      ? this.db.prepare('SELECT * FROM audit_events WHERE kind = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.kind, limit)
      : this.db.prepare('SELECT * FROM audit_events ORDER BY created_at DESC, id LIMIT ?').all(limit)
    return rows.map((r) => ({ id: r.id, kind: r.kind, subject: r.subject, payload: r.payload_json ? JSON.parse(r.payload_json) : null, createdAt: r.created_at }))
  }

  invalidateSourceApproval(sourceId, oldRevision, quotes) {
    const sid = typeof sourceId === 'string' ? sourceId.trim() : ''
    if (!sid) throw new NamedApiError('validation_error', 'invalidateSourceApproval needs a non-empty sourceId')
    const texts = (Array.isArray(quotes) ? quotes : quotes == null ? [] : [quotes]).map((v) => (typeof v === 'string' ? v : typeof v?.text === 'string' ? v.text : '')).filter(Boolean)
    const oldRev = oldRevision === undefined || oldRevision === null || oldRevision === '' ? null : String(oldRevision), now = Date.now()
    const result = { sourceId: sid, oldRevision: oldRev, at: now, revokedEvidenceIds: [], keptEvidenceIds: [], revokedSource: false, auditId: null, skipped: [] }
    const db = this.db
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS evidence_source_corrections(id TEXT PRIMARY KEY, source_id TEXT NOT NULL, old_revision TEXT, text TEXT, quotes_json TEXT, result_json TEXT, created_at INTEGER NOT NULL)`)
      revokeEvidenceRecordsForSource(db, sid, oldRev, texts, now, result)
      const ev = db.prepare('SELECT id, approved_by FROM evidence WHERE id = ?').get(sid)
      if (ev?.approved_by) { db.prepare("UPDATE evidence SET approved_by = '', approved_at = NULL, revision = revision + 1, updated_at = ? WHERE id = ?").run(now, sid); result.revokedSource = true }
      result.projectionId = `cor_${randomUUID()}`
      db.prepare('INSERT INTO evidence_source_corrections VALUES(?,?,?,?,?,?,?)').run(result.projectionId, sid, oldRev, texts[0] ?? '', JSON.stringify(quotes ?? null), JSON.stringify(result), now)
      result.auditId = this.appendAudit('evidence_source_approval_revoked', sid, { sourceId: sid, oldRevision: oldRev, revokedEvidenceIds: result.revokedEvidenceIds, keptEvidenceIds: result.keptEvidenceIds, revokedSource: result.revokedSource, at: now })
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    return result
  }

  close() { try { this.db.close() } catch {} }
}

export function resolveEvidencePaths(config) {
  const envDb = typeof process.env.JUSCITE_EVIDENCE_DB === 'string' ? process.env.JUSCITE_EVIDENCE_DB.trim() : ''
  const envRoot = typeof process.env.JUSCITE_EVIDENCE_ROOT === 'string' ? process.env.JUSCITE_EVIDENCE_ROOT.trim() : ''
  if (envDb !== '') return { dbPath: envDb, caseRoot: envRoot !== '' ? envRoot : join(dirname(envDb), 'juscite.evidence.board') }
  if (envRoot !== '') return { dbPath: join(envRoot, 'juscite.evidence.board.db'), caseRoot: envRoot }
  const base = typeof config?.dataDir === 'string' && config.dataDir.trim() !== '' ? config.dataDir.trim() : (typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : '')
  if (base === '') throw new Error('evidence storage location unresolved: need config.dataDir / env JUSCITE_EVIDENCE_DB / env JUSCITE_DATA_DIR')
  const modulesDir = join(base, 'modules')
  return { dbPath: join(modulesDir, 'juscite.evidence.board.db'), caseRoot: join(modulesDir, 'juscite.evidence.board') }
}

export async function copyEvidenceFile(source, target, expectedSha256) {
  if (expectedSha256 !== undefined && (typeof expectedSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expectedSha256))) {
    throw new NamedApiError('invalid_request', 'expectedSha256 必须是 64 位小写十六进制摘要')
  }
  const temporary = `${target}.${randomUUID()}.part`, hash = createHash('sha256')
  let bytes = 0
  const digest = new Transform({ transform(chunk, _enc, done) { hash.update(chunk); bytes += chunk.length; done(null, chunk) } })
  try {
    await pipeline(createReadStream(source, { highWaterMark: 64 * 1024 }), digest, createWriteStream(temporary, { flags: 'wx', highWaterMark: 64 * 1024, flush: true }))
    const sha256 = hash.digest('hex')
    if (expectedSha256 !== undefined && sha256 !== expectedSha256) throw new NamedApiError('attachment_hash_mismatch', '原件摘要不匹配，未导入。', 400)
    renameSync(temporary, target)
    return { sha256, bytes }
  } finally { rmSync(temporary, { force: true }) }
}
