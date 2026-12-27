/** Juscite docs — 答案草稿 CAS 与模板草稿会话（P02-W52 / A0037, A0109, A0157）。 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { cleanTemplateCopy, TemplateDraftError } from './upstream/ooxml-redline/template-clean.js'

const SCOPE_RE = /^(session|lean)\.[a-zA-Z0-9_-]+$/
const DRAFT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const MAX_ANSWERS_JSON_LEN = 1_000_000

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const validRevision = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

function withTx(db, fn) {
  const started = !db.isTransaction
  if (started) db.exec('BEGIN IMMEDIATE')
  try {
    const res = fn()
    if (started) db.exec('COMMIT')
    return res
  } catch (err) {
    if (started && db.isTransaction) { try { db.exec('ROLLBACK') } catch {} }
    throw err
  }
}

export function validAnswers(value, lean) {
  if (!isRecord(value)) return false
  let serialized
  try { serialized = JSON.stringify(value) } catch { return false }
  if (serialized.length > MAX_ANSWERS_JSON_LEN) return false
  return Object.entries(value).every(([id, answer]) => id.length > 0 && id.length <= 256 && (
    lean ? typeof answer === 'string' : isRecord(answer) && Object.values(answer).every((f) => (
      typeof f === 'string' || typeof f === 'number' || typeof f === 'boolean' || (Array.isArray(f) && f.every((i) => typeof i === 'string'))
    ))
  ))
}

function assertValidDraftAndScope(draftId, scope) {
  if (typeof draftId !== 'string' || !DRAFT_ID_RE.test(draftId)) throw new TemplateDraftError('Invalid draft id.', 400, 'invalid_draft_id')
  if (typeof scope !== 'string' || !SCOPE_RE.test(scope)) throw new TemplateDraftError('Invalid answer draft scope.', 400, 'invalid_scope')
}

function ensureDraftsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS answer_drafts (
    draft_id TEXT NOT NULL, scope TEXT NOT NULL, answers_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (draft_id, scope));
    CREATE TABLE IF NOT EXISTS template_drafts (
      id TEXT PRIMARY KEY, source_doc_id TEXT NOT NULL DEFAULT '', source_name TEXT NOT NULL,
      source_case_id TEXT NOT NULL DEFAULT '', source_sha256 TEXT NOT NULL, source_bytes BLOB NOT NULL,
      proposal_bytes BLOB NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft', published_template_id TEXT, revision INTEGER NOT NULL DEFAULT 0,
      changes_json TEXT NOT NULL DEFAULT '[]', notes_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]', questions_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`)
}

export function readDraft(db, draftId, scope) {
  assertValidDraftAndScope(draftId, scope)
  ensureDraftsSchema(db)
  const row = db.prepare('SELECT answers_json, revision FROM answer_drafts WHERE draft_id = ? AND scope = ?').get(draftId, scope)
  return row ? { draftId, scope, answers: JSON.parse(row.answers_json), revision: Number(row.revision) } : { draftId, scope, answers: {}, revision: 0 }
}

export function saveDraftAnswers(db, draftId, scope, input = {}) {
  assertValidDraftAndScope(draftId, scope)
  ensureDraftsSchema(db)
  if (!input || !validRevision(input.revision) || !validAnswers(input.answers, scope.startsWith('lean.'))) {
    throw new TemplateDraftError('Invalid answer drafts.', 400, 'invalid_answer_drafts')
  }
  return withTx(db, () => {
    const current = readDraft(db, draftId, scope)
    if (current.revision !== input.revision) {
      throw new TemplateDraftError('These answers changed in another browser. Copy your entries, then reload to reconcile them.', 409, 'answer_draft_conflict')
    }
    const revision = current.revision + 1
    db.prepare(`INSERT INTO answer_drafts (draft_id, scope, answers_json, revision, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(draft_id, scope) DO UPDATE SET answers_json = excluded.answers_json, revision = excluded.revision, updated_at = excluded.updated_at`)
      .run(draftId, scope, JSON.stringify(input.answers), revision, Date.now())
    return { draftId, scope, answers: input.answers, revision }
  })
}

export function clearDraftScope(db, draftId, scope) {
  assertValidDraftAndScope(draftId, scope)
  ensureDraftsSchema(db)
  return { cleared: db.prepare('DELETE FROM answer_drafts WHERE draft_id = ? AND scope = ?').run(draftId, scope).changes > 0, draftId, scope }
}

export function deleteSessionAnswerDrafts(db, draftId, sessionId) {
  if (typeof draftId !== 'string' || !DRAFT_ID_RE.test(draftId)) throw new TemplateDraftError('Invalid draft id.', 400, 'invalid_draft_id')
  const scope = `session.${String(sessionId ?? '').trim()}`
  if (!SCOPE_RE.test(scope)) throw new TemplateDraftError('Invalid session id.', 400, 'invalid_scope')
  ensureDraftsSchema(db)
  return { deleted: db.prepare('DELETE FROM answer_drafts WHERE draft_id = ? AND scope = ?').run(draftId, scope).changes > 0, draftId, scope }
}

function rowToTemplateDraft(row, includeBytes = false) {
  if (!row) return null
  const out = {
    id: row.id, source: { documentId: row.source_doc_id || '', name: row.source_name, caseId: row.source_case_id || '', sha256: row.source_sha256 },
    name: row.name, description: row.description, status: row.status, publishedTemplateId: row.published_template_id || null,
    revision: Number(row.revision), changes: JSON.parse(row.changes_json || '[]'), notes: JSON.parse(row.notes_json || '[]'),
    attachments: JSON.parse(row.attachments_json || '[]'), questions: JSON.parse(row.questions_json || '[]'),
    visibleNamesPendingReview: true, createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }
  if (includeBytes) {
    out.sourceBase64 = Buffer.from(row.source_bytes).toString('base64')
    out.proposalBase64 = Buffer.from(row.proposal_bytes).toString('base64')
  }
  return out
}

function requireCurrentDraft(row, expectedRevision) {
  if (row.status === 'published') throw new TemplateDraftError('This template has already been saved to the library.', 409, 'draft_already_published')
  if (!validRevision(expectedRevision) || Number(row.revision) !== expectedRevision) {
    throw new TemplateDraftError('The proposed template changed. Review the current version before continuing.', 409, 'template_draft_conflict')
  }
}

function createTemplateDraft(db, input = {}) {
  const sourceName = String(input.sourceName || input.name || 'source.docx').trim()
  let sourceBytes = null
  if (input.sourceBase64) sourceBytes = Buffer.from(String(input.sourceBase64), 'base64')
  else if (input.sourcePath) {
    if (!existsSync(input.sourcePath)) throw new TemplateDraftError('Source document not found.', 404, 'file_missing')
    sourceBytes = readFileSync(input.sourcePath)
  } else throw new TemplateDraftError('Provide sourceBase64 or sourcePath for template draft.', 400, 'missing_source')
  const sourceSha = createHash('sha256').update(sourceBytes).digest('hex')
  const cleaned = cleanTemplateCopy(sourceBytes), id = randomUUID(), now = Date.now()
  db.prepare(`INSERT INTO template_drafts (id, source_doc_id, source_name, source_case_id, source_sha256, source_bytes, proposal_bytes,
    name, description, status, published_template_id, revision, changes_json, notes_json, attachments_json, questions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, 0, '[]', ?, '[]', ?, ?, ?)`)
    .run(id, String(input.sourceDocId || ''), sourceName, String(input.sourceCaseId || ''), sourceSha, Buffer.from(sourceBytes), Buffer.from(cleaned.bytes),
      String(input.draftName || 'reusable-template.docx').trim(), String(input.description || '').trim(),
      JSON.stringify(cleaned.notes), JSON.stringify(Array.isArray(input.questions) ? input.questions : []), now, now)
  return { ...rowToTemplateDraft(db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(id)), removedParts: cleaned.removedParts, generalizedBookmarks: cleaned.generalizedBookmarks }
}

function updateTemplateDraft(db, id, patch = {}) {
  return withTx(db, () => {
    const row = db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(String(id ?? ''))
    if (!row) throw new TemplateDraftError('Template draft was not found.', 404, 'draft_not_found')
    requireCurrentDraft(row, patch.revision)
    const nextChanges = Array.isArray(patch.changes) ? [...JSON.parse(row.changes_json || '[]'), ...patch.changes] : JSON.parse(row.changes_json || '[]')
    const nextNotes = Array.isArray(patch.notes) ? [...new Set([...JSON.parse(row.notes_json || '[]'), ...patch.notes.map(String)])] : JSON.parse(row.notes_json || '[]')
    const nextQuestions = Array.isArray(patch.questions) ? patch.questions : JSON.parse(row.questions_json || '[]')
    db.prepare('UPDATE template_drafts SET name = ?, description = ?, revision = ?, changes_json = ?, notes_json = ?, questions_json = ?, updated_at = ? WHERE id = ?')
      .run(patch.name !== undefined ? String(patch.name).trim() : row.name, patch.description !== undefined ? String(patch.description).trim() : row.description,
        Number(row.revision) + 1, JSON.stringify(nextChanges), JSON.stringify(nextNotes), JSON.stringify(nextQuestions), Date.now(), row.id)
    return rowToTemplateDraft(db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(row.id))
  })
}

function attachDraftFile(db, id, attachment = {}) {
  const row = db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(String(id ?? ''))
  if (!row) throw new TemplateDraftError('Template draft was not found.', 404, 'draft_not_found')
  if (row.status === 'published') throw new TemplateDraftError('Published draft cannot be modified.', 409, 'draft_already_published')
  const fileRef = String(attachment.fid || attachment.fileRef || '').trim()
  if (!fileRef) throw new TemplateDraftError('attachment fid/fileRef is required.', 400, 'invalid_attachment')
  const attachments = JSON.parse(row.attachments_json || '[]')
  attachments.push({ id: String(attachment.id || `att_${randomUUID()}`), fid: fileRef, name: String(attachment.name || fileRef || 'attachment').trim(), addedAt: Date.now() })
  db.prepare('UPDATE template_drafts SET attachments_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(attachments), Date.now(), row.id)
  return { draftId: row.id, attachment: attachments.at(-1), attachments }
}

function publishTemplateDraft(db, docs, id, input = {}) {
  const name = String(input.name || '').trim(), description = String(input.description || '').trim()
  if (!name || !description) throw new TemplateDraftError('Supply the reviewed revision, a template name and a short description.', 400, 'validation_error')
  return withTx(db, () => {
    const row = db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(String(id ?? ''))
    if (!row) throw new TemplateDraftError('Template draft was not found.', 404, 'draft_not_found')
    requireCurrentDraft(row, input.revision)
    if (Number(row.revision) === 0) throw new TemplateDraftError('Prepare the reusable template in the conversation before saving it to the library.', 409, 'draft_unreviewed')
    if (!docs?.createTemplate) throw new TemplateDraftError('docs.createTemplate unavailable.', 500, 'docs_unavailable')
    const questions = JSON.parse(row.questions_json || '[]')
    const bodyLines = questions.length ? questions.map((q) => `${q.label || q.id}：{{${q.label || q.id}}}`) : [description]
    const createdTpl = docs.createTemplate({ name, kind: String(input.kind || '共享模板'), body: String(input.body || bodyLines.join('\n')), fieldSchema: { description, questions, sourceDraftId: row.id } })
    db.prepare("UPDATE template_drafts SET name = ?, description = ?, status = 'published', published_template_id = ?, revision = ?, updated_at = ? WHERE id = ?")
      .run(name, description, createdTpl.id, Number(row.revision) + 1, Date.now(), row.id)
    return { draft: rowToTemplateDraft(db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(row.id)), template: { ...createdTpl, description } }
  })
}

function instantiateFromSharedTemplate(docs, { templateId, title, caseId = '', values = {} } = {}) {
  if (!docs?.getTemplate || !docs?.createDocument) throw new TemplateDraftError('docs service unavailable.', 500, 'docs_unavailable')
  const tpl = docs.getTemplate(String(templateId ?? ''))
  if (!tpl) throw new TemplateDraftError('Shared template not found.', 404, 'template_not_found')
  let content = String(tpl.body || '')
  for (const [k, v] of Object.entries(values ?? {})) content = content.replaceAll(`{{${k}}}`, String(v ?? ''))
  const doc = docs.createDocument({
    title: String(title || `${tpl.name}（新事项文书）`), kind: tpl.kind || '共享模板文书',
    caseId: String(caseId || ''), content, sourceOf: `shared-template:${tpl.id}@r${tpl.revision ?? 1}`, artifactRole: 'deliverable',
  })
  return { documentId: doc.id, document: doc, templateId: tpl.id }
}

export function createDraftsService({ db, docs } = {}) {
  if (!db) throw new Error('createDraftsService requires db')
  ensureDraftsSchema(db)
  return {
    readDraft: (draftId, scope) => readDraft(db, draftId, scope),
    saveDraftAnswers: (draftId, scope, input) => saveDraftAnswers(db, draftId, scope, input),
    clearDraftScope: (draftId, scope) => clearDraftScope(db, draftId, scope),
    deleteSessionAnswerDrafts: (draftId, sessionId) => deleteSessionAnswerDrafts(db, draftId, sessionId),
    createTemplateDraft: (input) => createTemplateDraft(db, input),
    listTemplateDrafts: () => ({ drafts: db.prepare('SELECT * FROM template_drafts ORDER BY created_at DESC').all().map((r) => rowToTemplateDraft(r)) }),
    getTemplateDraft: (id, includeBytes = false) => {
      const row = db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(String(id ?? ''))
      if (!row) throw new TemplateDraftError('Template draft was not found.', 404, 'draft_not_found')
      return rowToTemplateDraft(row, includeBytes)
    },
    updateTemplateDraft: (id, patch) => updateTemplateDraft(db, id, patch),
    attachDraftFile: (id, attachment) => attachDraftFile(db, id, attachment),
    detachDraftFile: (id, attachmentId) => {
      const row = db.prepare('SELECT * FROM template_drafts WHERE id = ?').get(String(id ?? ''))
      if (!row) throw new TemplateDraftError('Template draft was not found.', 404, 'draft_not_found')
      const attachments = JSON.parse(row.attachments_json || '[]').filter((a) => a.id !== attachmentId)
      db.prepare('UPDATE template_drafts SET attachments_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(attachments), Date.now(), row.id)
      return { draftId: row.id, removed: attachmentId, attachments }
    },
    publishTemplateDraft: (id, input) => publishTemplateDraft(db, docs, id, input),
    instantiateFromSharedTemplate: (opts) => instantiateFromSharedTemplate(docs, opts),
  }
}
