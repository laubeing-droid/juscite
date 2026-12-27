// Shelf SQLite schema, document/version/AI-turn/catalog/audit CRUD operations.
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso, parseJsonObject } from '../shared/utils.js'
import { DOCUMENTS_MAX_CONTENT_CHARS, NamedApiError } from './cas-and-check.js'

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const escapeLike = (raw) => raw.replace(/[\\%_]/g, (c) => `\\${c}`)
const clampLimit = (raw) => { const n = Number(raw); return (!Number.isFinite(n) || n <= 0) ? 200 : Math.min(Math.floor(n), 500) }
export const rowToDocument = (r) => ({ id: r.id, caseId: r.case_id, title: r.title, content: r.content, deletedAt: r.deleted_at, createdAt: r.created_at, updatedAt: r.updated_at })
export const summarizeDocument = (d) => { const { content, ...rest } = d; return { ...rest, contentChars: content.length } }

export function initShelfSchema(db) {
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS shelf_deletion_events(id TEXT PRIMARY KEY, docId TEXT NOT NULL, eventType TEXT NOT NULL, occurredAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS document (id TEXT PRIMARY KEY, case_id TEXT, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', deleted_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_document_case ON document(case_id, updated_at);
    CREATE TABLE IF NOT EXISTS document_version (id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE, version INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_document_version_doc ON document_version(document_id, version);
    CREATE TABLE IF NOT EXISTS doc_ai_turn (id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE, output TEXT NOT NULL, applied_at INTEGER, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_doc_ai_turn_doc ON doc_ai_turn(document_id, created_at);
    CREATE TABLE IF NOT EXISTS evidence_catalog (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, version INTEGER NOT NULL, items TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_evidence_catalog_case ON evidence_catalog(case_id, version);
    CREATE TABLE IF NOT EXISTS audit_events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT, payload_json TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS template_provenance (template_id TEXT PRIMARY KEY, commit_pin TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', license TEXT NOT NULL DEFAULT '', acquired_version TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', attribution TEXT NOT NULL DEFAULT '', redistribution_grant TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS work_product_headers (doc_id TEXT PRIMARY KEY, source_note TEXT NOT NULL DEFAULT '', confidentiality TEXT NOT NULL DEFAULT '', legal_status TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS research_report_states (doc_id TEXT PRIMARY KEY, structure_state TEXT NOT NULL DEFAULT 'partial', continue_count INTEGER NOT NULL DEFAULT 0, source_scope_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS export_destinations (doc_id TEXT PRIMARY KEY, destination TEXT NOT NULL DEFAULT '', audience TEXT NOT NULL DEFAULT '', confidentiality TEXT NOT NULL DEFAULT 'internal', confirmed INTEGER NOT NULL DEFAULT 0, auto_send INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
  `)
}

function doApplyAiTurn({ db, getRow, mirrorPath, auditAppend }, documentId, turnId, expected = null) {
  const appliedRow = db.prepare('SELECT * FROM doc_ai_turn WHERE id = ? AND document_id = ?').get(turnId, documentId)
  if (!appliedRow) throw new NamedApiError('not_found', `doc ai turn not found: ${turnId}`, 404)
  if (appliedRow.applied_at !== null) {
    const current = getRow(documentId, { includeTrashed: true })
    if (!current) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
    return { ok: true, document: current, turn: { id: appliedRow.id, documentId, output: appliedRow.output, appliedAt: appliedRow.applied_at, createdAt: appliedRow.created_at }, applied: 'already' }
  }
  const now = Date.now()
  db.exec('SAVEPOINT apply_ai_turn')
  try {
    const turn = db.prepare('SELECT * FROM doc_ai_turn WHERE id = ? AND document_id = ?').get(turnId, documentId)
    const cur = getRow(documentId, { includeTrashed: true })
    if (!turn) throw new NamedApiError('not_found', `doc ai turn not found: ${turnId}`, 404)
    if (!cur) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
    if (expected && expected.updatedAt !== undefined && Number(expected.updatedAt) !== Number(cur.updatedAt)) {
      throw Object.assign(new NamedApiError('conflict', '文档已有新版本（另一窗口/会话已保存），请重读后再并入该 AI 产出', 409), { code: 'ai_turn_conflict' })
    }
    const merged = cur.content ? `${cur.content}\n\n${turn.output}` : turn.output
    if (merged.length > DOCUMENTS_MAX_CONTENT_CHARS) throw new NamedApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400)
    db.prepare('UPDATE document SET content = ?, updated_at = ? WHERE id = ?').run(merged, now, documentId)
    db.prepare('UPDATE doc_ai_turn SET applied_at = ? WHERE id = ?').run(now, turnId)
    auditAppend({ kind: 'ai_turn_applied', subject: turnId, payload: { documentId, chars: merged.length } })
    db.exec('RELEASE apply_ai_turn')
  } catch (error) {
    try { db.exec('ROLLBACK TO apply_ai_turn') } catch {}
    try { db.exec('RELEASE apply_ai_turn') } catch {}
    throw error
  }
  const row = getRow(documentId, { includeTrashed: true })
  const applied = db.prepare('SELECT applied_at FROM doc_ai_turn WHERE id = ?').get(turnId)
  let mirrored = true
  try { writeFileSync(mirrorPath(row.id), row.content, 'utf8') } catch { mirrored = false }
  const result = { ok: true, document: row, turn: { id: appliedRow.id, documentId, output: appliedRow.output, appliedAt: applied?.applied_at ?? now, createdAt: appliedRow.created_at }, applied: 'fresh' }
  return mirrored ? { ...result, mirrored: true } : { ...result, mirrored: false, message: '库已存、镜像待重建' }
}

function doCreateDocument({ db, getRow, writeMirror, auditAppend }, body) {
  if (!isObj(body) || typeof body.title !== 'string' || !body.title.trim()) throw new NamedApiError('validation_error', 'document needs a non-empty string title', 400)
  if (body.content !== undefined && typeof body.content !== 'string') throw new NamedApiError('validation_error', 'document content must be a string', 400)
  if (typeof body.content === 'string' && body.content.length > DOCUMENTS_MAX_CONTENT_CHARS) throw new NamedApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400)
  const now = Date.now(), id = `doc_${randomUUID()}`
  db.prepare('INSERT INTO document (id, case_id, title, content, deleted_at, created_at, updated_at) VALUES (?, ?, ?, ?, NULL, ?, ?)')
    .run(id, (typeof body.caseId === 'string' && body.caseId.trim()) ? body.caseId.trim() : null, body.title.trim(), typeof body.content === 'string' ? body.content : '', now, now)
  const row = getRow(id)
  writeMirror(row); auditAppend({ kind: 'document_created', subject: row.id, payload: { caseId: row.caseId, title: row.title } })
  return row
}

function doTrashDocument({ db, getRow, auditAppend }, id) {
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!getRow(id)) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
    const now = Date.now()
    db.prepare('UPDATE document SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id)
    const trashed = getRow(id, { includeTrashed: true })
    auditAppend({ kind: 'document_trashed', subject: trashed.id, payload: { title: trashed.title } })
    db.prepare("INSERT INTO shelf_deletion_events VALUES(?,?,'trash',?)").run(randomUUID(), id, nowIso())
    db.exec('COMMIT')
    return { trashed: true, id: trashed.id, deletedAt: trashed.deletedAt }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

function doPurgeDocument({ db, getRow, removeMirror, auditAppend }, id) {
  const cur = getRow(id, { includeTrashed: true })
  if (!cur) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
  const versions = Number(db.prepare('SELECT COUNT(*) AS n FROM document_version WHERE document_id = ?').get(id).n)
  const aiTurns = Number(db.prepare('SELECT COUNT(*) AS n FROM doc_ai_turn WHERE document_id = ?').get(id).n)
  db.prepare('DELETE FROM document_version WHERE document_id = ?').run(id)
  db.prepare('DELETE FROM doc_ai_turn WHERE document_id = ?').run(id)
  db.prepare('DELETE FROM document WHERE id = ?').run(id)
  removeMirror(id); auditAppend({ kind: 'document_purged', subject: cur.id, payload: { versionsRemoved: versions, aiTurnsRemoved: aiTurns } })
  return { purged: true, id: cur.id, versionsRemoved: versions, aiTurnsRemoved: aiTurns }
}

function doListAuditEvents(db, opts = {}) {
  const limit = clampLimit(opts.limit ?? 200), where = [], args = []
  for (const field of ['kind', 'subject']) if (opts[field]) { where.push(`${field} = ?`); args.push(opts[field]) }
  if (opts.before != null) {
    const ts = Number(opts.before)
    if (!Number.isSafeInteger(ts)) throw Error('日志游标无效')
    if (opts.beforeId) { where.push('(created_at < ? OR (created_at = ? AND id > ?))'); args.push(ts, ts, opts.beforeId) }
    else { where.push('created_at < ?'); args.push(ts) }
  }
  const sql = 'SELECT * FROM audit_events ' + (where.length ? 'WHERE ' + where.join(' AND ') : '') + ' ORDER BY created_at DESC,id ASC LIMIT ?'
  return db.prepare(sql).all(...args, limit).map(r => ({ id: r.id, kind: r.kind, subject: r.subject, payload: parseJsonObject(r.payload_json), createdAt: r.created_at }))
}

function createCoreDocOps(env) {
  const { db, getRow, requireDoc, writeMirror, auditAppend } = env
  const updateDocumentContent = (id, body) => {
    if (!isObj(body) || typeof body.content !== 'string') throw new NamedApiError('validation_error', 'updateContent needs a string content', 400)
    if (body.content.length > DOCUMENTS_MAX_CONTENT_CHARS) throw new NamedApiError('validation_error', `document content exceeds ${DOCUMENTS_MAX_CONTENT_CHARS} chars`, 400)
    if (!getRow(id, { includeTrashed: true })) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
    db.prepare('UPDATE document SET content = ?, updated_at = ? WHERE id = ?').run(body.content, Date.now(), id)
    const row = getRow(id, { includeTrashed: true })
    writeMirror(row); auditAppend({ kind: 'document_content_updated', subject: row.id, payload: { chars: body.content.length } })
    return row
  }
  return {
    getForBridge: (id) => getRow(id) ?? null,
    getDocument: (id) => requireDoc(id),
    createDocument: (body) => doCreateDocument(env, body),
    listDocuments(opts = {}) {
      const limit = clampLimit(opts.limit ?? 200)
      const rows = opts.trashedOnly
        ? db.prepare('SELECT * FROM document WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id LIMIT ?').all(limit)
        : opts.caseId
          ? db.prepare('SELECT * FROM document WHERE deleted_at IS NULL AND case_id = ? ORDER BY updated_at DESC, id LIMIT ?').all(opts.caseId, limit)
          : db.prepare('SELECT * FROM document WHERE deleted_at IS NULL ORDER BY updated_at DESC, id LIMIT ?').all(limit)
      return rows.map(rowToDocument)
    },
    searchDocuments(query, limit = 50) {
      const q = query.trim()
      if (!q) return []
      const like = `%${escapeLike(q)}%`, out = new Map(), cap = clampLimit(limit)
      for (const r of db.prepare("SELECT * FROM document WHERE deleted_at IS NULL AND title LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?").all(like, cap)) out.set(r.id, rowToDocument(r))
      for (const r of db.prepare("SELECT * FROM document WHERE deleted_at IS NULL AND content LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?").all(like, cap)) if (!out.has(r.id)) out.set(r.id, rowToDocument(r))
      return [...out.values()].slice(0, cap)
    },
    renameDocument(id, body) {
      if (!isObj(body) || typeof body.title !== 'string' || !body.title.trim()) throw new NamedApiError('validation_error', 'rename needs a non-empty string title', 400)
      if (!getRow(id)) throw new NamedApiError('not_found', `document not found: ${id}`, 404)
      db.prepare('UPDATE document SET title = ?, updated_at = ? WHERE id = ?').run(body.title.trim(), Date.now(), id)
      const updated = getRow(id, { includeTrashed: true })
      auditAppend({ kind: 'document_renamed', subject: updated.id, payload: { title: updated.title } })
      return updated
    },
    updateDocumentContent,
    trashDocument: (id) => doTrashDocument(env, id),
    restoreDocument(id) {
      const cur = getRow(id, { includeTrashed: true })
      if (!cur || cur.deletedAt === null) throw new NamedApiError('not_found', `trashed document not found: ${id}`, 404)
      db.prepare('UPDATE document SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(Date.now(), id)
      const restored = getRow(id, { includeTrashed: true })
      writeMirror(restored); auditAppend({ kind: 'document_restored', subject: restored.id, payload: {} })
      return restored
    },
    purgeDocument: (id) => doPurgeDocument(env, id),
  }
}

function createVersionAndCatalogOps({ db, getRow, requireDoc, mirrorPath, auditAppend, updateDocumentContent }) {
  return {
    listVersions(documentId) {
      requireDoc(documentId)
      return db.prepare('SELECT * FROM document_version WHERE document_id = ? ORDER BY version DESC, created_at DESC').all(documentId)
        .map(r => ({ id: r.id, documentId: r.document_id, version: r.version, title: r.title, content: r.content, createdAt: r.created_at }))
    },
    saveVersion(documentId) {
      const cur = getRow(documentId, { includeTrashed: true })
      if (!cur) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
      const prev = db.prepare('SELECT MAX(version) AS v FROM document_version WHERE document_id = ?').get(documentId)
      const row = { id: `docver_${randomUUID()}`, documentId, version: Number(prev?.v ?? 0) + 1, title: cur.title, content: cur.content, createdAt: Date.now() }
      db.prepare('INSERT INTO document_version (id, document_id, version, title, content, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, row.documentId, row.version, row.title, row.content, row.createdAt)
      return row
    },
    rollbackVersion(documentId, versionRowId) {
      const target = db.prepare('SELECT * FROM document_version WHERE id = ? AND document_id = ?').get(versionRowId, documentId)
      if (!target) throw new NamedApiError('not_found', `version not found for document: ${documentId}/${versionRowId}`, 404)
      return updateDocumentContent(documentId, { content: target.content })
    },
    listAiTurns(documentId) {
      requireDoc(documentId)
      return db.prepare('SELECT * FROM doc_ai_turn WHERE document_id = ? ORDER BY created_at DESC, id').all(documentId)
        .map(r => ({ id: r.id, documentId: r.document_id, output: r.output, appliedAt: r.applied_at, createdAt: r.created_at }))
    },
    putAiTurn(documentId, body) {
      if (!isObj(body) || typeof body.output !== 'string' || !body.output) throw new NamedApiError('validation_error', 'doc ai turn needs a non-empty string output', 400)
      if (!getRow(documentId, { includeTrashed: true })) throw new NamedApiError('not_found', `document not found: ${documentId}`, 404)
      const row = { id: `docai_${randomUUID()}`, documentId, output: body.output, appliedAt: null, createdAt: Date.now() }
      db.prepare('INSERT INTO doc_ai_turn (id, document_id, output, applied_at, created_at) VALUES (?, ?, ?, NULL, ?)').run(row.id, row.documentId, row.output, row.createdAt)
      return row
    },
    applyAiTurn: (documentId, turnId, expected = null) => doApplyAiTurn({ db, getRow, mirrorPath, auditAppend }, documentId, turnId, expected),
    clearAiTurn(documentId, turnId) {
      const info = db.prepare('DELETE FROM doc_ai_turn WHERE id = ? AND document_id = ?').run(turnId, documentId)
      if (Number(info.changes) === 0) throw new NamedApiError('not_found', `doc ai turn not found: ${turnId}`, 404)
      return { cleared: true, id: turnId }
    },
    saveCatalog(body) {
      if (!isObj(body) || typeof body.caseId !== 'string' || !body.caseId.trim()) throw new NamedApiError('validation_error', 'evidence catalog needs a non-empty string caseId', 400)
      if (body.items !== undefined && !Array.isArray(body.items)) throw new NamedApiError('validation_error', 'evidence catalog items must be an array', 400)
      const caseId = body.caseId.trim(), prev = db.prepare('SELECT MAX(version) AS v FROM evidence_catalog WHERE case_id = ?').get(caseId)
      const row = { id: `evcat_${randomUUID()}`, caseId, version: Number(prev?.v ?? 0) + 1, items: body.items ?? [], createdAt: Date.now() }
      db.prepare('INSERT INTO evidence_catalog (id, case_id, version, items, created_at) VALUES (?, ?, ?, ?, ?)').run(row.id, row.caseId, row.version, JSON.stringify(row.items ?? []), row.createdAt)
      auditAppend({ kind: 'evidence_catalog_saved', subject: row.id, payload: { caseId: row.caseId, version: row.version } })
      return row
    },
    listCatalogs(caseId) {
      if (typeof caseId !== 'string' || !caseId.trim()) throw new NamedApiError('validation_error', 'evidence catalogs list needs ?caseId=', 400)
      return db.prepare('SELECT * FROM evidence_catalog WHERE case_id = ? ORDER BY version DESC, created_at DESC').all(caseId.trim())
        .map(r => ({ id: r.id, caseId: r.case_id, version: r.version, items: JSON.parse(r.items), createdAt: r.created_at }))
    },
    getCatalog(id) {
      const r = db.prepare('SELECT * FROM evidence_catalog WHERE id = ?').get(id)
      if (!r) throw new NamedApiError('not_found', `evidence catalog not found: ${id}`, 404)
      return { id: r.id, caseId: r.case_id, version: r.version, items: JSON.parse(r.items), createdAt: r.created_at }
    },
    listAuditEvents: (opts = {}) => doListAuditEvents(db, opts),
  }
}

export function createShelfDocOps({ db, mirrorRoot }) {
  const mirrorPath = (docId) => join(mirrorRoot, `${docId}.md`)
  const writeMirror = (row) => { try { writeFileSync(mirrorPath(row.id), row.content, 'utf8') } catch {} }
  const removeMirror = (docId) => { try { rmSync(mirrorPath(docId), { force: true }) } catch {} }
  const auditAppend = (input) => {
    if (!input || typeof input.kind !== 'string' || !input.kind) return
    db.prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(`aud_${randomUUID()}`, input.kind, input.subject ?? null, JSON.stringify(input.payload ?? {}), Date.now())
  }
  const getRow = (id, opts = {}) => {
    const r = db.prepare('SELECT * FROM document WHERE id = ?').get(id)
    if (!r) return undefined
    const row = rowToDocument(r)
    return (row.deletedAt !== null && !opts.includeTrashed) ? undefined : row
  }
  const requireDoc = (id) => { const cur = getRow(id); if (!cur) throw new NamedApiError('not_found', `document not found: ${id}`, 404); return cur }
  const core = createCoreDocOps({ db, getRow, requireDoc, writeMirror, removeMirror, auditAppend })
  const extra = createVersionAndCatalogOps({ db, getRow, requireDoc, mirrorPath, auditAppend, updateDocumentContent: core.updateDocumentContent })
  return { ...core, ...extra, auditAppend }
}
