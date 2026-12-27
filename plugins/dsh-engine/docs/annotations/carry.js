import { randomUUID } from 'node:crypto'
import { str, nowIso, parseJsonObject } from '../shared/utils.js'
import { annotationError, toAnnotation, readableDoc, resolveRevision, normalizeBbox } from './common.js'
import { createCandidateAnnotations } from './candidates-outline.js'

function initCarrySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_annotation_carry (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, annotation_id TEXT NOT NULL,
      from_revision INTEGER NOT NULL, target_revision INTEGER NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('auto','stale','reapproved','corrected','dropped')),
      successor_id TEXT, reviewer TEXT NOT NULL DEFAULT '', reviewed_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_carry_unique ON doc_annotation_carry(document_id, annotation_id, target_revision);
    CREATE INDEX IF NOT EXISTS idx_doc_carry_doc ON doc_annotation_carry(document_id, decision);`)
}

function proposeMatch(needle, text) {
  const raw = String(needle ?? '').trim()
  if (raw === '') return null
  const start = text.indexOf(raw)
  if (start < 0 || text.indexOf(raw, start + 1) >= 0) return null
  return { start, end: start + raw.length, raw: text.slice(start, start + raw.length) }
}

function annotationText(row) {
  const payload = parseJsonObject(row.payload_json)
  return String(payload?.text ?? payload?.rawText ?? payload?.raw_text ?? '')
}

function ensureSuccessor(db, document, targetRevision, sourceRow) {
  const existing = db.prepare("SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL")
    .get(document.id, targetRevision, sourceRow.annotation_id)
  if (existing) return existing.id
  const payload = parseJsonObject(sourceRow.payload_json), id = `da-${randomUUID()}`, ts = nowIso()
  db.prepare(`INSERT INTO doc_annotations (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
    VALUES (?, ?, ?, ?, 'user', ?, 'null', '', ?, ?)`).run(
    id, document.id, targetRevision, sourceRow.annotation_id, 1,
    JSON.stringify({ ...payload, carried: { from_revision: Number(sourceRow.revision), target_revision: targetRevision, proposed_at: ts } }), ts,
  )
  return id
}

const removeSuccessor = (db, id) => { if (id) db.prepare('DELETE FROM doc_annotations WHERE id = ? AND analysis_id IS NULL').run(id) }

function upsertCarryRow(db, document, row, targetRevision) {
  const pending = db.prepare("SELECT * FROM doc_annotation_carry WHERE document_id = ? AND annotation_id = ? AND decision IN ('auto','stale') ORDER BY created_at DESC LIMIT 1")
    .get(document.id, row.annotation_id)
  if (pending && Number(pending.target_revision) !== targetRevision) {
    db.prepare('UPDATE doc_annotation_carry SET from_revision=?, target_revision=? WHERE id=?').run(Number(row.revision), targetRevision, pending.id)
    return db.prepare('SELECT * FROM doc_annotation_carry WHERE id=?').get(pending.id)
  }
  if (pending && Number(pending.from_revision) !== Number(row.revision)) {
    db.prepare('UPDATE doc_annotation_carry SET from_revision=? WHERE id=?').run(Number(row.revision), pending.id)
    return db.prepare('SELECT * FROM doc_annotation_carry WHERE id=?').get(pending.id)
  }
  if (pending) return pending
  const id = `dac-${randomUUID()}`
  db.prepare(`INSERT INTO doc_annotation_carry (id, document_id, annotation_id, from_revision, target_revision, decision, created_at) VALUES (?,?,?,?,?, 'stale', ?)`)
    .run(id, document.id, row.annotation_id, Number(row.revision), targetRevision, nowIso())
  return db.prepare('SELECT * FROM doc_annotation_carry WHERE id=?').get(id)
}

function carryVersionOp(db, docs, input) {
  const document = readableDoc(docs, input?.documentId ?? input?.document_id)
  const targetRevision = resolveRevision(db, document, input?.revision, 'annotation_revision_not_found', 404, '目标版本号无效')
  const text = String(document.content ?? '')
  const sourceRows = db.prepare(`
    SELECT d.* FROM doc_annotations d
    JOIN (SELECT annotation_id, MAX(revision) AS max_rev FROM doc_annotations
          WHERE document_id = ? AND kind = 'user' AND analysis_id IS NULL AND revision < ? GROUP BY annotation_id) m
      ON d.document_id = ? AND d.annotation_id = m.annotation_id AND d.revision = m.max_rev AND d.kind = 'user' AND d.analysis_id IS NULL
    ORDER BY d.annotation_id`).all(document.id, targetRevision, document.id)
  let proposed = 0, stale = 0
  const decisions = []
  for (const row of sourceRows) {
    const decisionRow = upsertCarryRow(db, document, row, targetRevision)
    const proposal = proposeMatch(annotationText(row), text)
    if (proposal) {
      const successorId = ensureSuccessor(db, document, targetRevision, row)
      db.prepare('UPDATE doc_annotation_carry SET decision=?, successor_id=? WHERE id=?').run('auto', successorId, decisionRow.id)
      proposed += 1
      decisions.push({ annotation_id: row.annotation_id, decision: 'auto', successor_id: successorId })
    } else {
      const cur = db.prepare('SELECT successor_id, decision FROM doc_annotation_carry WHERE id=?').get(decisionRow.id)
      if (cur?.successor_id && cur.decision === 'auto') removeSuccessor(db, cur.successor_id)
      db.prepare("UPDATE doc_annotation_carry SET decision='stale', successor_id=NULL WHERE id=?").run(decisionRow.id)
      stale += 1
      decisions.push({ annotation_id: row.annotation_id, decision: 'stale', successor_id: null })
    }
  }
  return { ok: true, document_id: document.id, revision: targetRevision, carried: sourceRows.length, proposed, stale, decisions }
}

function proposeOp(db, docs, input) {
  const document = readableDoc(docs, input?.documentId ?? input?.document_id)
  const annotationId = str(input?.annotationId ?? input?.annotation_id)
  if (annotationId === '') throw annotationError('annotation_not_found', '缺少标注 id（annotationId）', 400)
  const action = input?.action === 'drop' ? 'drop' : input?.action === 'approve' ? 'approve' : ''
  if (action === '') throw annotationError('validation_error', 'propose 需要 action=approve/drop')
  const docRev = Number(document.revision)
  const decision = db.prepare("SELECT * FROM doc_annotation_carry WHERE document_id = ? AND annotation_id = ? AND target_revision = ? AND decision IN ('auto','stale') ORDER BY created_at DESC LIMIT 1")
    .get(document.id, annotationId, docRev)
  if (!decision) throw annotationError('carry_not_pending', '该标注在当前版本没有待决继承记录', 409)
  const reviewer = str(input?.reviewer ?? input?.by) || '用户', timestamp = nowIso()
  if (action === 'drop') {
    removeSuccessor(db, decision.successor_id)
    db.prepare("UPDATE doc_annotation_carry SET decision='dropped', successor_id=NULL, reviewer=?, reviewed_at=? WHERE id=?").run(reviewer, timestamp, decision.id)
    return { ok: true, document_id: document.id, annotation_id: annotationId, decision: 'dropped' }
  }
  const outcome = (input?.page !== undefined || input?.bbox !== undefined) ? 'corrected' : 'reapproved'
  let successorId = decision.successor_id
  if (!successorId) {
    const row = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY revision DESC LIMIT 1").get(document.id, annotationId)
    if (!row) throw annotationError('annotation_not_found', '源标注不存在，无法批准', 404)
    successorId = ensureSuccessor(db, document, docRev, row)
  }
  const successor = db.prepare('SELECT * FROM doc_annotations WHERE id=? AND analysis_id IS NULL').get(successorId)
  if (successor && Number(successor.revision) !== docRev) db.prepare('UPDATE doc_annotations SET revision=? WHERE id=? AND analysis_id IS NULL').run(docRev, successorId)
  if (input?.page !== undefined && successor) db.prepare('UPDATE doc_annotations SET page=? WHERE id=? AND analysis_id IS NULL').run(Number(input.page), successorId)
  if (input?.bbox !== undefined && successor) db.prepare('UPDATE doc_annotations SET bbox_json=? WHERE id=? AND analysis_id IS NULL').run(JSON.stringify(normalizeBbox(input.bbox)), successorId)
  db.prepare('UPDATE doc_annotation_carry SET decision=?, successor_id=?, reviewer=?, reviewed_at=? WHERE id=?').run(outcome, successorId, reviewer, timestamp, decision.id)
  return { ok: true, document_id: document.id, annotation_id: annotationId, decision: outcome, successor_id: successorId }
}

function humanAnnotationsOp(db, docs, input) {
  const document = readableDoc(docs, input?.documentId ?? input?.document_id)
  const revision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? Number(document.revision) : Number(input.revision)
  const users = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at, id").all(document.id, revision)
  const stateByAnnotation = new Map()
  for (const row of db.prepare('SELECT * FROM doc_annotation_carry WHERE document_id = ? ORDER BY created_at, id').all(document.id)) stateByAnnotation.set(row.annotation_id, row)
  const pendingCount = [...stateByAnnotation.values()].filter(row => ['auto', 'stale'].includes(row.decision) && Number(row.target_revision) === Number(document.revision)).length
  const carryView = row => ({ decision: row.decision, from_revision: Number(row.from_revision), target_revision: Number(row.target_revision), reviewer: row.reviewer, reviewed_at: row.reviewed_at })
  const items = users.map(row => { const s = stateByAnnotation.get(row.annotation_id); return { ...toAnnotation(row), carry: s ? carryView(s) : null } })
  const atTarget = new Set(users.map(row => row.annotation_id))
  for (const row of db.prepare("SELECT * FROM doc_annotation_carry WHERE document_id = ? AND target_revision = ? AND decision IN ('auto','stale')").all(document.id, Number(document.revision))) {
    if (atTarget.has(row.annotation_id)) continue
    const source = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY revision DESC LIMIT 1").get(document.id, row.annotation_id)
    items.push({
      ...(source ? toAnnotation(source) : { id: `carry-${row.id}`, document_id: document.id, revision: row.from_revision, annotation_id: row.annotation_id, kind: 'user', page: 1, bbox: null, parser_version: '', payload: {}, created_at: row.created_at }),
      carried_from_source_revision: source ? Number(source.revision) : undefined, carry: carryView(row),
    })
  }
  return { ok: true, document_id: document.id, revision, pending_count: pendingCount, items }
}

export function createAnnotationsService({ db, docs }) {
  initCarrySchema(db)
  const importFromAnalysis = (rows, manifest) => {
    const insert = db.prepare(`INSERT INTO doc_annotations (id,document_id,revision,annotation_id,kind,page,bbox_json,payload_json,created_at,analysis_id,manifest_id,source_revision)
      VALUES(?,?,?,?,'user',?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`)
    let inserted = 0
    for (const row of rows) {
      if (row.error) continue
      const document = readableDoc(docs, row.documentId)
      if (!manifest.documents.some(doc => doc.id === document.id && doc.revision === row.revision) || document.revision !== row.revision || document.case_id !== manifest.libraryId) {
        throw annotationError('scope_changed', '文书已变化', 409)
      }
      const id = 'analysis-' + randomUUID()
      inserted += insert.run(id, document.id, row.revision, id, row.page, JSON.stringify(row.bbox), JSON.stringify({ label: row.label, text: row.text }), nowIso(), manifest.analysisId, manifest.manifestId, row.revision).changes
    }
    return inserted
  }
  const analysisAnnotations = (manifest, visible) => manifest.documents.flatMap(doc =>
    visible.get(doc.id) !== doc.revision ? [] : db.prepare(`SELECT * FROM doc_annotations WHERE analysis_id=? AND manifest_id=? AND source_revision=? AND document_id=? AND revision=? ORDER BY page,id`)
      .all(manifest.analysisId, manifest.manifestId, doc.revision, doc.id, doc.revision).map(toAnnotation))
  const candidateWriter = createCandidateAnnotations({ db, docs })
  return {
    carryVersion: (input) => carryVersionOp(db, docs, input),
    propose: (input) => proposeOp(db, docs, input),
    humanAnnotations: (input) => humanAnnotationsOp(db, docs, input),
    importFromAnalysis, analysisAnnotations,
    addCandidateAnnotations: candidateWriter.addCandidateAnnotations,
  }
}
