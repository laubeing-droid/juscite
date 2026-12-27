/** P07-W01 笔记空间：三本（收件箱/案件本/自定义本）+ 双链 + 知识库副本台账。 */
import { randomBytes } from 'node:crypto'
import { NamedApiError, apiError, jsonResponse as json, missing, queryOf } from './lib/shared.js'
import { businessRequest } from './leads.js'
import { createNoteSpaceService, INBOX_NOTEBOOK_ID } from './upstream/case-notes-engine/main/services/noteSpaceService.js'
import { createNoteKbImportService } from './upstream/case-notes-engine/main/services/noteKbImportService.js'
import { legacyTextToJson, serializeNoteProjection } from './upstream/case-notes-engine/shared/noteProjection.shared.js'
import { resolveNoteExportName, buildNoteBodyHtml, buildNoteExportHtml } from './upstream/case-notes-engine/main/services/noteExport.shared.js'
import { NoteApiError } from './upstream/case-notes-engine/main/services/noteApiError.shared.js'
import { registerNoteTools } from './lib/domain/notes-tools.js'

const CASE_NOTEBOOK_PREFIX = 'nb_'
const NOTE_ERR_STATUS = { BAD_REQUEST: 400, DUPLICATE_NAME: 409, NOT_FOUND: 404, CONFLICT: 409, PRECONDITION_FAILED: 409 }
const q = (request, key) => queryOf(request).get(key)
const valErr = (message) => apiError('validation_error', message)

function newUlid() {
  const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let time = Date.now(), timePart = '', randomPart = ''
  for (let i = 0; i < 10; i++) { timePart = ENCODING[time % 32] + timePart; time = Math.floor(time / 32) }
  for (const byte of randomBytes(8)) randomPart += ENCODING[byte % 32]
  return (timePart + randomPart).slice(0, 26)
}

function ensureNotesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notebooks (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'custom', case_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, notebook_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', content_json TEXT, content TEXT NOT NULL DEFAULT '', content_revision INTEGER NOT NULL DEFAULT 1, case_id TEXT, base_revision INTEGER, source_json TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS note_links_v2 (source_note_id TEXT NOT NULL, target_raw TEXT NOT NULL, target_note_id TEXT, status TEXT NOT NULL DEFAULT 'broken', resolved_at INTEGER);
    CREATE VIRTUAL TABLE IF NOT EXISTS note_fts USING fts5(note_id UNINDEXED, title, content);
    CREATE TABLE IF NOT EXISTS note_kb_imports (id TEXT PRIMARY KEY, note_id TEXT NOT NULL, note_revision INTEGER NOT NULL, wiki_id TEXT NOT NULL, import_doc_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'imported', error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notebooks_case ON notebooks(case_id) WHERE case_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_notes_notebook_created ON notes(notebook_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at);
    CREATE INDEX IF NOT EXISTS idx_notes_case ON notes(case_id) WHERE case_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_note_links_v2_source ON note_links_v2(source_note_id);
    CREATE INDEX IF NOT EXISTS idx_note_links_v2_target ON note_links_v2(target_note_id);
    CREATE INDEX IF NOT EXISTS idx_note_kb_imports_note ON note_kb_imports(note_id);
  `)
}

function ensureCaseNotebook(db, caseId, caseTitle) {
  const id = `${CASE_NOTEBOOK_PREFIX}${caseId}`, now = Date.now()
  if (!db.prepare('SELECT id FROM notebooks WHERE id = ?').get(id)) {
    db.prepare("INSERT INTO notebooks (id, name, kind, case_id, created_at, updated_at) VALUES (?, ?, 'case', ?, ?, ?)").run(id, caseTitle || caseId, caseId, now, now)
  } else {
    db.prepare('UPDATE notebooks SET name = ?, updated_at = ? WHERE id = ? AND kind = ?').run(caseTitle || caseId, now, id, 'case')
  }
  return id
}

function migrateLegacyCaseNotes(db) {
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='case_notes'").get()) return { migrated: 0 }
  const rows = db.prepare('SELECT id, case_id, body, created_at FROM case_notes ORDER BY created_at ASC, id').all()
  let migrated = 0
  for (const row of rows) {
    if (db.prepare('SELECT id FROM notes WHERE id = ?').get(row.id)) continue
    const caseRow = db.prepare('SELECT title FROM cases WHERE id = ?').get(row.case_id)
    const notebookId = ensureCaseNotebook(db, row.case_id, caseRow?.title ?? '')
    const contentJson = legacyTextToJson(row.body ?? '')
    let content = row.body ?? ''
    try { content = serializeNoteProjection(contentJson) } catch {}
    db.prepare(`INSERT INTO notes (id, notebook_id, title, content_json, content, content_revision, case_id, base_revision, source_json, created_at, updated_at)
        VALUES (?, ?, '', ?, ?, 1, ?, NULL, '', ?, ?)`).run(row.id, notebookId, contentJson, content, row.case_id, row.created_at, row.created_at || Date.now())
    migrated += 1
  }
  return { migrated }
}

async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined
  const text = await request.text()
  if (text === '') return undefined
  try { return JSON.parse(text) } catch { throw valErr('request body must be valid JSON') }
}

function requireNote(db, id) {
  const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(String(id ?? ''))
  if (!row) throw missing('这篇笔记已被删除。')
  return row
}

function makeNoteRouter(ctx) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/notes${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return json(await handler(request)) } catch (error) {
        if (error instanceof NamedApiError) return json({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        if (error instanceof NoteApiError) {
          if (error.code === 'PRECONDITION_FAILED') return json({ code: 'revision_conflict', message: error.message, ...(error.conflict ?? {}) }, 409)
          return json({ code: error.code, message: error.message, ...(error.conflict ?? {}) }, error.httpStatus || NOTE_ERR_STATUS[error.code] || 500)
        }
        if (request.signal?.aborted || error?.name === 'AbortError') return json({ code: 'cancelled', message: '操作已取消，未继续写入；已完成的部分保留。' }, 400)
        return json({ code: 'internal_error', message: '笔记操作未能完成，请重试。' }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases/notes${path}`)
}

function registerNotebookRoutes(noteRoute, noteSpace) {
  noteRoute('/notebooks', ['GET', 'HEAD'], async () => noteSpace.listNotebooks())
  noteRoute('/notebooks/create', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b.name !== 'string') throw valErr('notebook needs a string name')
    return noteSpace.createNotebook({ name: b.name })
  })
  noteRoute('/notebooks/rename', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b.id !== 'string' || typeof b.name !== 'string') throw valErr('notebook rename needs string id and name')
    return noteSpace.renameNotebook({ id: b.id, name: b.name })
  })
  noteRoute('/notebooks/delete', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b.id !== 'string') throw valErr('notebook delete needs a string id')
    return noteSpace.deleteNotebook({ id: b.id, ...(b.moveToNotebookId !== undefined ? { moveToNotebookId: b.moveToNotebookId } : {}) })
  })
}

function registerNoteCrudRoutes(noteRoute, db, noteSpace) {
  registerNotebookRoutes(noteRoute, noteSpace)
  noteRoute('/list', ['GET', 'HEAD'], async (req) => {
    const params = {}, notebookId = q(req, 'notebookId'), query = q(req, 'q'), limit = q(req, 'limit'), cursor = q(req, 'cursor'), sortBy = q(req, 'sortBy')
    if (notebookId) params.notebookId = notebookId
    if (query) params.query = query
    if (limit !== null && Number.isFinite(Number(limit))) params.limit = Number(limit)
    if (cursor) params.cursor = cursor
    if (sortBy === 'createdAt' || sortBy === 'updatedAt') params.sortBy = sortBy
    return noteSpace.listNotes(params)
  })
  noteRoute('/get', ['GET', 'HEAD'], async (req) => noteSpace.getNote({ id: q(req, 'id') ?? '' }))
  noteRoute('/create', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b.notebookId !== 'string' || typeof b.title !== 'string' || typeof b.contentJson !== 'string') throw valErr('note create needs string notebookId/title/contentJson')
    if (b.sourceRef !== undefined) {
      if (!b.sourceRef || typeof b.sourceRef !== 'object') throw valErr('note sourceRef must be an object {materialId, page, revision}')
      for (const key of ['materialId', 'page']) {
        if (b.sourceRef[key] !== undefined && typeof b.sourceRef[key] !== 'string' && typeof b.sourceRef[key] !== 'number') throw valErr(`note sourceRef.${key} must be a string or number`)
      }
    }
    const created = noteSpace.createNote({ notebookId: b.notebookId, title: b.title, contentJson: b.contentJson })
    if (b.caseId !== undefined || b.baseRevision !== undefined || b.sourceRef !== undefined) {
      db.prepare('UPDATE notes SET case_id = COALESCE(?, case_id), base_revision = COALESCE(?, base_revision), source_json = ? WHERE id = ?')
        .run(b.caseId ?? null, b.baseRevision ?? null, b.sourceRef ? JSON.stringify(b.sourceRef) : '', created.id)
      return noteSpace.getNote({ id: created.id })
    }
    return created
  })
  noteRoute('/update', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b.id !== 'string') throw valErr('note update needs a string id')
    if (b.title === undefined && b.contentJson === undefined) throw valErr('note update needs title or contentJson')
    return noteSpace.updateNote({ id: b.id, ...(b.title !== undefined ? { title: b.title } : {}), ...(b.contentJson !== undefined ? { contentJson: b.contentJson } : {}), ...(b.baseRevision !== undefined ? { baseRevision: b.baseRevision } : {}) })
  })
  noteRoute('/move', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b.id !== 'string' || typeof b.notebookId !== 'string') throw valErr('note move needs string id and notebookId')
    return noteSpace.moveNote({ id: b.id, notebookId: b.notebookId })
  })
  noteRoute('/delete', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b.id !== 'string') throw valErr('note delete needs a string id')
    return noteSpace.deleteNote({ id: b.id })
  })
}

async function handleKbImport(ctx, db, ledger, request) {
  const b = await readBody(request)
  if (!b || typeof b.noteId !== 'string') throw valErr('kb import needs a string noteId')
  const row = requireNote(db, b.noteId), filename = `${b.noteId}.md`, markdown = String(row.content ?? '')
  let receipt
  try {
    receipt = await businessRequest('/v1/dsh/plugin-api/api/juscite-knowledge/upload',
      { ...(typeof b.wikiId === 'string' && b.wikiId !== '' ? { wiki_id: b.wikiId } : {}), files: [{ filename, content: markdown }] },
      ctx.connection.requestHeaders?.() ?? {}, request.signal)
  } catch (error) {
    if (error instanceof NamedApiError) throw error
    throw apiError('dependency_unavailable', `知识库导入未完成，可重试；笔记未受影响：${error instanceof Error ? error.message : String(error)}`, 502)
  }
  const wikiId = typeof receipt.wiki_id === 'string' && receipt.wiki_id !== '' ? receipt.wiki_id : 'local'
  const existing = ledger.getNoteKbImport(b.noteId)
  const recorded = existing
    ? ledger.touchNoteKbCopy({ noteId: b.noteId, noteRevision: row.content_revision, importDocId: filename, status: 'imported' })
    : ledger.recordNoteKbImport({ noteId: b.noteId, noteRevision: row.content_revision, wikiId, importDocId: filename, status: 'imported', createdAt: Date.now() })
  return { ok: true, noteId: b.noteId, noteRevision: row.content_revision, wikiId, importDocId: filename, created: existing ? false : Boolean(recorded?.created ?? true), queued: receipt.queued === true, status: receipt.status ?? null }
}

function registerNoteExtraRoutes(ctx, noteRoute, db, noteSpace, ledger) {
  noteRoute('/links', ['GET', 'HEAD'], async (req) => {
    const note = requireNote(db, q(req, 'noteId') ?? '')
    return { noteId: note.id, outgoing: noteSpace.getNote({ id: note.id }).outgoing, backlinks: noteSpace.listBacklinks({ noteId: note.id }).items }
  })
  noteRoute('/export/md', ['GET', 'HEAD'], async (req) => {
    const row = requireNote(db, q(req, 'noteId') ?? '')
    return { filename: `${resolveNoteExportName(row.title)}.md`, contentType: 'text/markdown; charset=utf-8', content: String(row.content ?? '') }
  })
  noteRoute('/export/html', ['GET', 'HEAD'], async (req) => {
    const row = requireNote(db, q(req, 'noteId') ?? '')
    const html = buildNoteExportHtml(row.title, buildNoteBodyHtml({ format: 'rich', contentJson: row.content_json, content: row.content }))
    return { filename: `${resolveNoteExportName(row.title)}.html`, contentType: 'text/html; charset=utf-8', content: html }
  })
  noteRoute('/kb/import', ['POST'], (req) => handleKbImport(ctx, db, ledger, req))
  noteRoute('/kb/imports', ['GET', 'HEAD'], async (req) => {
    const note = requireNote(db, q(req, 'noteId') ?? '')
    const items = ledger.listNoteKbImports(note.id).map((r) => ({ noteId: r.note_id, noteRevision: Number(r.note_revision), wikiId: r.wiki_id, importDocId: r.import_doc_id, status: r.status, stale: Number(r.note_revision) < note.content_revision, importedAt: r.created_at }))
    return { items, count: items.length }
  })
  noteRoute('/source', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const b = await readBody(req)
      if (!b || typeof b.noteId !== 'string' || !b.sourceRef || typeof b.sourceRef !== 'object') throw valErr('note source needs string noteId and object sourceRef {materialId, page, revision}')
      const row = requireNote(db, b.noteId)
      if (b.caseId !== undefined && b.caseId !== null && b.caseId !== row.case_id) throw valErr('note source caseId 与笔记所属案件不一致')
      db.prepare('UPDATE notes SET source_json = ?, base_revision = ? WHERE id = ?').run(JSON.stringify(b.sourceRef), typeof b.sourceRef.revision === 'number' ? b.sourceRef.revision : row.base_revision, row.id)
      const updated = requireNote(db, row.id)
      return { ok: true, noteId: updated.id, sourceRef: JSON.parse(updated.source_json || '{}') }
    }
    const row = requireNote(db, q(req, 'noteId') ?? '')
    return { noteId: row.id, caseId: row.case_id, sourceRef: row.source_json ? JSON.parse(row.source_json) : null, baseRevision: row.base_revision }
  })
}

export function mountNotes(ctx, registry) {
  const db = registry.cases.db
  ensureNotesSchema(db)
  const noteSpace = createNoteSpaceService({ db, newId: newUlid })
  const ledger = createNoteKbImportService({ db, newId: newUlid })
  registry.cases.notesStore = noteSpace
  const migration = migrateLegacyCaseNotes(db)
  for (const row of db.prepare('SELECT id, title FROM cases ORDER BY created_at ASC, id').all()) ensureCaseNotebook(db, row.id, row.title)
  const noteRoute = makeNoteRouter(ctx)
  registerNoteCrudRoutes(noteRoute, db, noteSpace)
  registerNoteExtraRoutes(ctx, noteRoute, db, noteSpace, ledger)
  registerNoteTools(ctx, db, noteSpace, ledger)
  noteSpace.onCaseCreated = (caseId, caseTitle) => ensureCaseNotebook(db, caseId, caseTitle)
  return { noteSpace, ledger, migratedNotes: migration.migrated, INBOX_NOTEBOOK_ID }
}
