import { randomUUID } from 'node:crypto'
import { str, nowIso, parseJson, parseJsonArray } from '../shared/utils.js'
import { annotationError, readableDoc, resolveRevision } from './common.js'

const VISIBILITIES = ['private', 'case', 'workspace']

function initRelationsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS annotation_relations (
      id TEXT PRIMARY KEY, source_annotation TEXT NOT NULL, target_annotation TEXT NOT NULL,
      sources_json TEXT NOT NULL, targets_json TEXT NOT NULL, pair_key TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '', visibility TEXT NOT NULL DEFAULT 'workspace' CHECK (visibility IN ('private','case','workspace')),
      document_id TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
      target_document_id TEXT NOT NULL DEFAULT '', target_revision INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_annotation_relations_doc ON annotation_relations(document_id, revision, deleted_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_annotation_relations_pair ON annotation_relations(pair_key) WHERE deleted_at = '';`)
}

function listOf(value) {
  const raw = Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value]
  const out = []
  for (const item of raw) {
    const id = str(item)
    if (id === '') throw annotationError('annotation_endpoint_missing', '标注关系端点 ID 不能为空', 400)
    if (id.length > 200) throw annotationError('annotation_endpoint_invalid', '标注关系端点 ID 过长', 400)
    if (!out.includes(id)) out.push(id)
  }
  return out
}

function endpointRow(db, annotationId, documentId, revision) {
  const cols = 'id, document_id, revision, annotation_id, kind, page, bbox_json, created_at'
  if (documentId) {
    if (revision !== undefined && revision !== null) {
      const exact = db.prepare(`SELECT ${cols} FROM doc_annotations WHERE annotation_id = ? AND document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at DESC, id LIMIT 1`).get(annotationId, documentId, Number(revision))
      if (exact) return exact
    }
    return db.prepare(`SELECT ${cols} FROM doc_annotations WHERE annotation_id = ? AND document_id = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY revision DESC, created_at DESC, id LIMIT 1`).get(annotationId, documentId)
  }
  return db.prepare(`SELECT ${cols} FROM doc_annotations WHERE annotation_id = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at DESC, id LIMIT 1`).get(annotationId)
}

function resolveEndpoints(db, ids, documentId, revision) {
  return ids.map((annotationId) => {
    const row = endpointRow(db, annotationId, documentId, revision)
    if (!row) return { annotation_id: annotationId, document_id: documentId || '', revision: revision ?? null, found: false }
    return { annotation_id: annotationId, document_id: row.document_id, revision: Number(row.revision), page: Number(row.page), bbox: parseJson(row.bbox_json, null), found: true }
  })
}

function rowView(db, row, { includeEndpoints = true } = {}) {
  const sources = parseJsonArray(row.sources_json), targets = parseJsonArray(row.targets_json)
  const base = {
    id: row.id, source_annotation: row.source_annotation, target_annotation: row.target_annotation,
    sources, targets, label: row.label, visibility: row.visibility, status: row.status,
    document_id: row.document_id, revision: Number(row.revision),
    target_document_id: row.target_document_id || row.document_id, target_revision: Number(row.target_revision),
    created_at: row.created_at, updated_at: row.updated_at,
  }
  if (includeEndpoints) {
    const sourceEndpoints = resolveEndpoints(db, sources, row.document_id, Number(row.revision))
    const targetEndpoints = resolveEndpoints(db, targets, row.target_document_id || row.document_id, Number(row.target_revision))
    base.sources_detail = sourceEndpoints
    base.targets_detail = targetEndpoints
    if ([...sourceEndpoints, ...targetEndpoints].some((item) => !item.found) && row.status === 'active') base.status = 'pending'
  }
  return base
}

function createRelationOp(db, docs, documentReadable, input = {}) {
  const documentId = str(input.documentId ?? input.document_id)
  if (documentId === '') throw annotationError('annotation_document_required', '标注关系需要 documentId', 400)
  const document = readableDoc(docs, documentId)
  const revision = input.revision === undefined || input.revision === null || input.revision === '' ? Number(document.revision) : Number(input.revision)
  if (!Number.isSafeInteger(revision) || revision < 1) throw annotationError('annotation_revision_not_found', '标注关系版本号无效', 404)
  const sources = listOf(input.sources ?? input.sourceAnnotations ?? input.source_annotation)
  const targets = listOf(input.targets ?? input.targetAnnotations ?? input.target_annotation)
  if (sources.length === 0 || targets.length === 0) throw annotationError('annotation_endpoint_missing', '标注关系需要 source 与 target 标注 ID', 400)
  const label = str(input.label)
  if (label.length > 120) throw annotationError('annotation_relation_invalid', '标注关系 label 过长', 400)
  const visibility = input.visibility === undefined || input.visibility === '' ? 'workspace' : input.visibility
  if (!VISIBILITIES.includes(visibility)) throw annotationError('annotation_relation_invalid', '可见范围须为 private/case/workspace', 400)
  if (sources.length === 1 && targets.length === 1 && sources[0] === targets[0]) throw annotationError('annotation_relation_self_loop', '标注关系不允许自环（source 与 target 相同）', 400)
  for (const endpoint of [...resolveEndpoints(db, sources, documentId, revision), ...resolveEndpoints(db, targets, documentId, revision)]) {
    if (!endpoint.found) throw annotationError('annotation_endpoint_missing', `找不到标注端点：${endpoint.annotation_id}`, 404)
    if (!documentReadable(endpoint.document_id)) throw annotationError('annotation_forbidden', '标注端点所在文书无读取授权', 403)
    if (endpoint.document_id !== documentId) throw annotationError('annotation_endpoint_scope', '标注关系端点须位于同一文书（跨文书请在迁移后建边）', 400)
  }
  const key = JSON.stringify([[...sources].sort(), [...targets].sort(), label])
  if (db.prepare("SELECT id FROM annotation_relations WHERE pair_key = ? AND deleted_at = ''").get(key)) throw annotationError('annotation_relation_conflict', '同一标注关系已存在（重复创建）', 409)
  const id = `arel-${randomUUID()}`, ts = nowIso()
  db.prepare(`INSERT INTO annotation_relations (id, source_annotation, target_annotation, sources_json, targets_json, pair_key, label, visibility, document_id, revision, target_document_id, target_revision, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run(id, sources[0], targets[0], JSON.stringify(sources), JSON.stringify(targets), key, label, visibility, documentId, revision, documentId, revision, ts, ts)
  return rowView(db, db.prepare('SELECT * FROM annotation_relations WHERE id = ?').get(id))
}

function listRelationsOp(db, documentReadable, canSee, input = {}, options = {}) {
  const documentId = str(input.documentId ?? input.document_id)
  const annotationId = str(input.annotationId ?? input.annotation_id)
  const targetAnnotation = str(input.targetAnnotation ?? input.target_annotation ?? input.targetAnnotationId)
  const includePrivate = options.includePrivate === true || input.includePrivate === true
  const clauses = ["deleted_at = ''"], params = []
  if (documentId !== '') { clauses.push('(document_id = ? OR target_document_id = ?)'); params.push(documentId, documentId) }
  const rows = db.prepare(`SELECT * FROM annotation_relations WHERE ${clauses.join(' AND ')} ORDER BY created_at, id`).all(...params)
  const relations = []
  for (const row of rows) {
    if (!canSee(row, { includePrivate })) continue
    if (annotationId !== '') {
      const s = parseJsonArray(row.sources_json), t = parseJsonArray(row.targets_json)
      if (!s.includes(annotationId) && !t.includes(annotationId)) continue
    }
    if (targetAnnotation !== '' && !parseJsonArray(row.targets_json).includes(targetAnnotation)) continue
    const view = rowView(db, row)
    if (view.status === 'pending' && !documentReadable(row.document_id)) continue
    relations.push(view)
  }
  return { relations, counts: { total: relations.length, active: relations.filter((r) => r.status === 'active').length, pending: relations.filter((r) => r.status === 'pending').length } }
}

function migrateRevisionOp(db, docs, input = {}) {
  const document = readableDoc(docs, input.documentId ?? input.document_id)
  const targetRevision = resolveRevision(db, document, input.targetRevision, 'annotation_revision_not_found', 404, '目标版本号无效')
  const rows = db.prepare("SELECT * FROM annotation_relations WHERE deleted_at = '' AND (document_id = ? OR target_document_id = ?) ORDER BY created_at, id").all(document.id, document.id)
  const migrated = [], pending = []
  const existsStmt = db.prepare("SELECT 1 FROM doc_annotations WHERE annotation_id = ? AND document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL")
  for (const row of rows) {
    const sourceReady = parseJsonArray(row.sources_json).every((id) => Boolean(existsStmt.get(id, row.document_id, targetRevision)))
    const targetReady = parseJsonArray(row.targets_json).every((id) => Boolean(existsStmt.get(id, row.target_document_id || row.document_id, targetRevision)))
    if (sourceReady && targetReady) {
      db.prepare("UPDATE annotation_relations SET revision = ?, target_revision = ?, status = 'active', updated_at = ? WHERE id = ?").run(targetRevision, targetRevision, nowIso(), row.id)
      migrated.push(row.id)
    } else {
      db.prepare("UPDATE annotation_relations SET status = 'pending', updated_at = ? WHERE id = ?").run(nowIso(), row.id)
      pending.push({ id: row.id, source_ready: sourceReady, target_ready: targetReady })
    }
  }
  return { ok: true, document_id: document.id, target_revision: targetRevision, migrated, pending }
}

/** P09-W06（A0367 关系标注）：标注间有向关系边。 */
export function annotationRelations({ db, docs, apiRoute, json }) {
  initRelationsSchema(db)
  const documentReadable = (id) => { try { docs.getDocument(str(id)); return true } catch { return false } }
  const canSee = (row, opts = {}) => {
    if (row.visibility === 'private' && opts.includePrivate !== true) return false
    for (const docId of new Set([row.document_id, row.target_document_id || row.document_id])) if (docId && !documentReadable(docId)) return false
    return true
  }
  const create = (input, opts) => createRelationOp(db, docs, documentReadable, input, opts)
  const list = (input, opts) => listRelationsOp(db, documentReadable, canSee, input, opts)
  const setVisibility = (id, visibility) => {
    const row = db.prepare("SELECT * FROM annotation_relations WHERE id = ? AND deleted_at = ''").get(str(id))
    if (!row) throw annotationError('annotation_relation_missing', '标注关系不存在', 404)
    if (!canSee(row, { includePrivate: true })) throw annotationError('annotation_forbidden', '无权修改该标注关系', 403)
    if (!VISIBILITIES.includes(visibility)) throw annotationError('annotation_relation_invalid', '可见范围须为 private/case/workspace', 400)
    db.prepare('UPDATE annotation_relations SET visibility = ?, updated_at = ? WHERE id = ?').run(visibility, nowIso(), row.id)
    return rowView(db, db.prepare('SELECT * FROM annotation_relations WHERE id = ?').get(row.id))
  }
  const remove = (id) => {
    const row = db.prepare("SELECT * FROM annotation_relations WHERE id = ? AND deleted_at = ''").get(str(id))
    if (!row) throw annotationError('annotation_relation_missing', '标注关系不存在', 404)
    if (!canSee(row, { includePrivate: true })) throw annotationError('annotation_forbidden', '无权删除该标注关系', 403)
    const ts = nowIso()
    db.prepare('UPDATE annotation_relations SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, row.id)
    return { ok: true, id: row.id, deleted: true }
  }
  const migrateRevision = (input) => migrateRevisionOp(db, docs, input)
  const respond = (work) => async (req) => {
    try { return json({ ok: true, ...await work(req) }) }
    catch (err) { return json({ ok: false, code: err?.name || 'annotation_relation_failed', error: err.message }, Number(err?.docsStatus) || 400) }
  }
  apiRoute('/annotation-relations/list', ['GET', 'HEAD'], respond(async (req) => {
    const q = new URL(req.url).searchParams
    const input = { documentId: q.get('documentId') ?? q.get('document_id') ?? '', annotationId: q.get('annotationId') ?? q.get('annotation_id') ?? '', targetAnnotation: q.get('targetAnnotation') ?? q.get('target_annotation') ?? '', includePrivate: q.get('includePrivate') === 'true' }
    if (input.documentId !== '') readableDoc(docs, input.documentId)
    return list(input, { includePrivate: input.includePrivate })
  }))
  apiRoute('/annotation-relations/create', ['POST'], respond(async (req) => ({ relation: create((await req.json()) ?? {}) })))
  apiRoute('/annotation-relations/visibility', ['POST'], respond(async (req) => { const b = (await req.json()) ?? {}; return { relation: setVisibility(b.id, b.visibility) } }))
  apiRoute('/annotation-relations/delete', ['POST'], respond(async (req) => remove(((await req.json()) ?? {}).id)))
  apiRoute('/annotation-relations/migrate', ['POST'], respond(async (req) => migrateRevision((await req.json()) ?? {})))
  return { create, list, setVisibility, remove, migrateRevision }
}
