/** P07-W01 笔记空间：三本（收件箱/案件本/自定义本）+ 双链 + 知识库副本台账。
 *
 * 挂载：cases/index.js apply 内 mountCouriers 之后 mountNotes(ctx, registry)。
 * 库 = registry.cases.db（node:sqlite，同 cases 主档物理库）；DDL 按施工单闭集
 * （notebooks/notes/note_links_v2/note_fts/note_kb_imports，外键不启用——删除
 * 收尾由 noteSpaceService 手工等价执行）。规则层在
 * upstream/case-notes-engine/main/services/noteSpaceService.js（UpstreamDoc 原件换仓口），
 * 本文件只做：DDL、旧 case_notes 迁移、路由（/api/juscite-cases/notes/*）、
 * note_read/note_write 工具、知识库公开接口接线（businessRequest loopback →
 * /api/juscite-knowledge/upload）与 K0211 错误信封（未知异常转通用具名错误，
 * 不透出底层路径/请求正文；已知校验错误与主动取消不变未知失败）。
 *
 * 乐观锁：notes.content_revision 单条 CAS（UPDATE ... WHERE id=? AND
 * content_revision=?），失败抛 NamedApiError('revision_conflict', …, 409)。
 * 删除语义：删笔记本须指定迁移目标（原 deleteNeedsDestination 保留）；
 * 删案件默认同事务清本案笔记，显式保留动作在 registry.js /cases/delete keepNotes。
 */
import { randomUUID, randomBytes } from 'node:crypto'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'
import { createNoteSpaceService, INBOX_NOTEBOOK_ID } from './upstream/case-notes-engine/main/services/noteSpaceService.js'
import { createNoteKbImportService } from './upstream/case-notes-engine/main/services/noteKbImportService.js'
import { legacyTextToJson, serializeNoteProjection } from './upstream/case-notes-engine/shared/noteProjection.shared.js'
import { resolveNoteExportName, buildNoteBodyHtml, buildNoteExportHtml } from './upstream/case-notes-engine/main/services/noteExport.shared.js'
import { NoteApiError } from './upstream/case-notes-engine/main/services/noteApiError.shared.js'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** 26 位 ULID 形状 id（Crockford 大写；48bit 时间 + 80bit 随机，UpstreamDoc generateId 同形状）。 */
function newUlid() {
  const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
  let time = Date.now()
  let timePart = ''
  for (let i = 0; i < 10; i++) { timePart = ENCODING[time % 32] + timePart; time = Math.floor(time / 32) }
  let randomPart = ''
  for (const byte of randomBytes(8)) { randomPart += ENCODING[byte % 32] }
  return (timePart + randomPart).slice(0, 26)
}

const CASE_NOTEBOOK_PREFIX = 'nb_'
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

/** 旧案本构造：nb_<caseId> 笔记本（幂等；name=案件标题，重名合法——case 本不参与重名校验）。 */
function ensureCaseNotebook(db, caseId, caseTitle) {
  const id = `${CASE_NOTEBOOK_PREFIX}${caseId}`
  const now = Date.now()
  const existing = db.prepare('SELECT id FROM notebooks WHERE id = ?').get(id)
  if (!existing) {
    db.prepare("INSERT INTO notebooks (id, name, kind, case_id, created_at, updated_at) VALUES (?, ?, 'case', ?, ?, ?)")
      .run(id, caseTitle || caseId, caseId, now, now)
  } else {
    db.prepare('UPDATE notebooks SET name = ?, updated_at = ? WHERE id = ? AND kind = ?').run(caseTitle || caseId, now, id, 'case')
  }
  return id
}

/** 旧 case_notes → notes 主档一次性迁移（幂等；旧表保留为迁移底稿，不长期双写）。 */
function migrateLegacyCaseNotes(db) {
  const hasLegacy = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='case_notes'").get()
  if (!hasLegacy) return { migrated: 0 }
  const rows = db.prepare('SELECT id, case_id, body, created_at FROM case_notes ORDER BY created_at ASC, id').all()
  let migrated = 0
  for (const row of rows) {
    if (db.prepare('SELECT id FROM notes WHERE id = ?').get(row.id)) continue
    const caseRow = db.prepare('SELECT title FROM cases WHERE id = ?').get(row.case_id)
    const notebookId = ensureCaseNotebook(db, row.case_id, caseRow?.title ?? '')
    const contentJson = legacyTextToJson(row.body ?? '')
    const content = safeProjection(contentJson, row.body ?? '')
    const now = Date.now()
    db.prepare(`INSERT INTO notes (id, notebook_id, title, content_json, content, content_revision, case_id, base_revision, source_json, created_at, updated_at)
        VALUES (?, ?, '', ?, ?, 1, ?, NULL, '', ?, ?)`)
      .run(row.id, notebookId, contentJson, content, row.case_id, row.created_at, row.created_at || now)
    migrated += 1
  }
  return { migrated }
}

/** 投影序列化（迁移同事务语义）；异常回退原文（迁移不因历史脏正文失败）。 */
function safeProjection(contentJson, fallback) {
  try {
    return serializeNoteProjection(contentJson)
  } catch {
    return fallback
  }
}

/** NoteApiError → HTTP（code/status 映射；GP 文案 message 原样）。 */
function noteErrorStatus(error) {
  const status = error.httpStatus
  if (status) return status
  switch (error.code) {
    case 'BAD_REQUEST': return 400
    case 'DUPLICATE_NAME': return 409
    case 'NOT_FOUND': return 404
    case 'CONFLICT': return 409
    case 'PRECONDITION_FAILED': return 409
    default: return 500
  }
}

/** 请求体读取（buffered JSON；坏体 = validation_error 400；同 registry.readBody 口径）。 */
async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined
  const text = await request.text()
  if (text === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new NamedApiError('validation_error', 'request body must be valid JSON')
  }
}

const q = (request, key) => new URL(request.url).searchParams.get(key)

/**
 * 笔记空间挂载。ctx = cases 插件 registrant context；registry = mountRegistryFace 返回值。
 * 副作用：同库 DDL、旧笔记迁移、registry.cases.notesStore 挂载（registry.js 旧入口
 * 切换用）、notes 路由与 note_read/note_write 工具。
 */
export function mountNotes(ctx, registry) {
  const db = registry.cases.db
  db.exec(`
    CREATE TABLE IF NOT EXISTS notebooks (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'custom',
      case_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      notebook_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content_json TEXT,
      content TEXT NOT NULL DEFAULT '',
      content_revision INTEGER NOT NULL DEFAULT 1,
      case_id TEXT,
      base_revision INTEGER,
      source_json TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS note_links_v2 (
      source_note_id TEXT NOT NULL,
      target_raw TEXT NOT NULL,
      target_note_id TEXT,
      status TEXT NOT NULL DEFAULT 'broken',
      resolved_at INTEGER
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS note_fts USING fts5(note_id UNINDEXED, title, content);
    CREATE TABLE IF NOT EXISTS note_kb_imports (
      id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL,
      note_revision INTEGER NOT NULL,
      wiki_id TEXT NOT NULL,
      import_doc_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'imported',
      error TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notebooks_case ON notebooks(case_id) WHERE case_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_notes_notebook_created ON notes(notebook_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at);
    CREATE INDEX IF NOT EXISTS idx_notes_case ON notes(case_id) WHERE case_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_note_links_v2_source ON note_links_v2(source_note_id);
    CREATE INDEX IF NOT EXISTS idx_note_links_v2_target ON note_links_v2(target_note_id);
    CREATE INDEX IF NOT EXISTS idx_note_kb_imports_note ON note_kb_imports(note_id);
  `)
  const noteSpace = createNoteSpaceService({ db, newId: newUlid })
  const ledger = createNoteKbImportService({ db, newId: newUlid })
  // 旧笔记入口切换（registry.addNote/listNotes 读同新主档）+ 一次性迁移
  registry.cases.notesStore = noteSpace
  const migration = migrateLegacyCaseNotes(db)
  // 每个已有案件补案本（建案时也由 registry.create 补，此处兜存量库）
  for (const row of db.prepare('SELECT id, title FROM cases ORDER BY created_at ASC, id').all()) {
    ensureCaseNotebook(db, row.id, row.title)
  }

  /** K0211 错误信封：NamedApiError/NoteApiError 具名透传；未知异常统一通用具名错误。 */
  const noteRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/notes${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        }
        if (error instanceof NoteApiError) {
          // 施工单：CAS 失败抛 NamedApiError('revision_conflict',…,409)——UpstreamDoc
          // PRECONDITION_FAILED（GP 文案保留）映射为具名 revision_conflict
          if (error.code === 'PRECONDITION_FAILED') {
            return json({ code: 'revision_conflict', message: error.message, ...(error.conflict ?? {}) }, 409)
          }
          return json({ code: error.code, message: error.message, ...(error.conflict ?? {}) }, noteErrorStatus(error))
        }
        if (request.signal?.aborted || error?.name === 'AbortError') {
          // 主动取消不得变未知失败（K0211）；已完成阶段（台账/副本）保留
          return json({ code: 'cancelled', message: '操作已取消，未继续写入；已完成的部分保留。' }, 400)
        }
        // 未知异常统一转通用具名错误：不向 UI 或常规日志透出底层路径、请求正文
        return json({ code: 'internal_error', message: '笔记操作未能完成，请重试。' }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases/notes${path}`)

  /** 笔记行读取（404 具名）；kb 视图用当前 revision 判定副本落后。 */
  const requireNote = (id) => {
    const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '这篇笔记已被删除。', 404)
    return row
  }

  /* ---- notebooks ---- */
  noteRoute('/notebooks', ['GET', 'HEAD'], async () => noteSpace.listNotebooks())
  noteRoute('/notebooks/create', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.name !== 'string') throw new NamedApiError('validation_error', 'notebook needs a string name')
    return noteSpace.createNotebook({ name: b.name })
  })
  noteRoute('/notebooks/rename', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.id !== 'string' || typeof b.name !== 'string') {
      throw new NamedApiError('validation_error', 'notebook rename needs string id and name')
    }
    return noteSpace.renameNotebook({ id: b.id, name: b.name })
  })
  noteRoute('/notebooks/delete', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'notebook delete needs a string id')
    return noteSpace.deleteNotebook({ id: b.id, ...(b.moveToNotebookId !== undefined ? { moveToNotebookId: b.moveToNotebookId } : {}) })
  })

  /* ---- notes CRUD + move + 链接 + 检索 ---- */
  noteRoute('/list', ['GET', 'HEAD'], async (request) => {
    const params = {}
    const notebookId = q(request, 'notebookId')
    if (notebookId) params.notebookId = notebookId
    const query = q(request, 'q')
    if (query) params.query = query
    const limit = q(request, 'limit')
    if (limit !== null && Number.isFinite(Number(limit))) params.limit = Number(limit)
    const cursor = q(request, 'cursor')
    if (cursor) params.cursor = cursor
    const sortBy = q(request, 'sortBy')
    if (sortBy === 'createdAt' || sortBy === 'updatedAt') params.sortBy = sortBy
    return noteSpace.listNotes(params)
  })
  noteRoute('/get', ['GET', 'HEAD'], async (request) => noteSpace.getNote({ id: q(request, 'id') ?? '' }))
  noteRoute('/create', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.notebookId !== 'string' || typeof b.title !== 'string' || typeof b.contentJson !== 'string') {
      throw new NamedApiError('validation_error', 'note create needs string notebookId/title/contentJson')
    }
    if (b.sourceRef !== undefined) {
      if (!b.sourceRef || typeof b.sourceRef !== 'object') {
        throw new NamedApiError('validation_error', 'note sourceRef must be an object {materialId, page, revision}')
      }
      for (const key of ['materialId', 'page']) {
        if (b.sourceRef[key] !== undefined && typeof b.sourceRef[key] !== 'string' && typeof b.sourceRef[key] !== 'number') {
          throw new NamedApiError('validation_error', `note sourceRef.${key} must be a string or number`)
        }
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
  noteRoute('/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'note update needs a string id')
    if (b.title === undefined && b.contentJson === undefined) {
      throw new NamedApiError('validation_error', 'note update needs title or contentJson')
    }
    return noteSpace.updateNote({
      id: b.id,
      ...(b.title !== undefined ? { title: b.title } : {}),
      ...(b.contentJson !== undefined ? { contentJson: b.contentJson } : {}),
      ...(b.baseRevision !== undefined ? { baseRevision: b.baseRevision } : {}),
    })
  })
  noteRoute('/move', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.id !== 'string' || typeof b.notebookId !== 'string') {
      throw new NamedApiError('validation_error', 'note move needs string id and notebookId')
    }
    return noteSpace.moveNote({ id: b.id, notebookId: b.notebookId })
  })
  noteRoute('/delete', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'note delete needs a string id')
    return noteSpace.deleteNote({ id: b.id })
  })
  noteRoute('/links', ['GET', 'HEAD'], async (request) => {
    const note = requireNote(q(request, 'noteId') ?? '')
    return {
      noteId: note.id,
      outgoing: noteSpace.getNote({ id: note.id }).outgoing,
      backlinks: noteSpace.listBacklinks({ noteId: note.id }).items,
    }
  })

  /* ---- 导出（Markdown / HTML）---- */
  noteRoute('/export/md', ['GET', 'HEAD'], async (request) => {
    const row = requireNote(q(request, 'noteId') ?? '')
    const markdown = row.content_json ? String(row.content ?? '') : String(row.content ?? '')
    return {
      filename: `${resolveNoteExportName(row.title)}.md`,
      contentType: 'text/markdown; charset=utf-8',
      content: markdown,
    }
  })
  noteRoute('/export/html', ['GET', 'HEAD'], async (request) => {
    const row = requireNote(q(request, 'noteId') ?? '')
    const note = { format: 'rich', contentJson: row.content_json, content: row.content }
    const html = buildNoteExportHtml(row.title, buildNoteBodyHtml(note))
    return {
      filename: `${resolveNoteExportName(row.title)}.html`,
      contentType: 'text/html; charset=utf-8',
      content: html,
    }
  })

  /* ---- 知识库副本（现 knowledge 插件公开接口：businessRequest loopback）---- */
  noteRoute('/kb/import', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b.noteId !== 'string') throw new NamedApiError('validation_error', 'kb import needs a string noteId')
    const row = requireNote(b.noteId)
    const markdown = row.content_json ? String(row.content ?? '') : String(row.content ?? '')
    const filename = `${b.noteId}.md`
    const requestHeaders = ctx.connection.requestHeaders?.() ?? {}
    let receipt
    try {
      receipt = await businessRequest(
        '/v1/dsh/plugin-api/api/juscite-knowledge/upload',
        { ...(typeof b.wikiId === 'string' && b.wikiId !== '' ? { wiki_id: b.wikiId } : {}), files: [{ filename, content: markdown }] },
        requestHeaders,
        request.signal,
      )
    } catch (error) {
      if (error instanceof NamedApiError) throw error
      // 导入失败任务可重试，原笔记始终可读（失败不落台账成功态）
      throw new NamedApiError('dependency_unavailable', `知识库导入未完成，可重试；笔记未受影响：${error instanceof Error ? error.message : String(error)}`, 502)
    }
    const wikiId = typeof receipt.wiki_id === 'string' && receipt.wiki_id !== '' ? receipt.wiki_id : 'local'
    const existing = ledger.getNoteKbImport(b.noteId)
    const recorded = existing
      ? ledger.touchNoteKbCopy({ noteId: b.noteId, noteRevision: row.content_revision, importDocId: filename, status: 'imported' })
      : ledger.recordNoteKbImport({ noteId: b.noteId, noteRevision: row.content_revision, wikiId, importDocId: filename, status: 'imported', createdAt: Date.now() })
    return {
      ok: true,
      noteId: b.noteId,
      noteRevision: row.content_revision,
      wikiId,
      importDocId: filename,
      created: existing ? false : Boolean(recorded?.created ?? true),
      queued: receipt.queued === true,
      status: receipt.status ?? null,
    }
  })
  noteRoute('/kb/imports', ['GET', 'HEAD'], async (request) => {
    const note = requireNote(q(request, 'noteId') ?? '')
    const items = ledger.listNoteKbImports(note.id).map((row) => ({
      noteId: row.note_id,
      noteRevision: Number(row.note_revision),
      wikiId: row.wiki_id,
      importDocId: row.import_doc_id,
      status: row.status,
      stale: Number(row.note_revision) < note.content_revision,
      importedAt: row.created_at,
    }))
    return { items, count: items.length }
  })

  /* ---- U0144 阅卷定位：写入/读取笔记的原材料定位（{materialId, page, revision}）---- */
  noteRoute('/source', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b.noteId !== 'string' || !b.sourceRef || typeof b.sourceRef !== 'object') {
        throw new NamedApiError('validation_error', 'note source needs string noteId and object sourceRef {materialId, page, revision}')
      }
      const row = requireNote(b.noteId)
      if (b.caseId !== undefined && b.caseId !== null && b.caseId !== row.case_id) {
        throw new NamedApiError('validation_error', 'note source caseId 与笔记所属案件不一致')
      }
      db.prepare('UPDATE notes SET source_json = ?, base_revision = ? WHERE id = ?')
        .run(JSON.stringify(b.sourceRef), typeof b.sourceRef.revision === 'number' ? b.sourceRef.revision : row.base_revision, row.id)
      const updated = requireNote(row.id)
      return { ok: true, noteId: updated.id, sourceRef: JSON.parse(updated.source_json || '{}') }
    }
    const row = requireNote(q(request, 'noteId') ?? '')
    return { noteId: row.id, caseId: row.case_id, sourceRef: row.source_json ? JSON.parse(row.source_json) : null, baseRevision: row.base_revision }
  })

  /* ---- 模型工具：note_read / note_write ---- */
  ctx.tools.register(defineTool({
    name: 'note_read',
    description: '读笔记空间：列出笔记本/笔记、读单篇正文（Markdown 投影）或查双链与知识库台账。用户问「我的笔记」「收件箱里有什么」时使用。',
    parameters: {
      action: { type: 'string', required: true, description: 'list_notebooks | list_notes | get | links | kb_imports.' },
      notebook_id: { type: 'string', description: '笔记本 id（list_notes 用）.' },
      query: { type: 'string', description: '检索词（list_notes 用）.' },
      note_id: { type: 'string', description: '笔记 id（get/links/kb_imports 用）.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          items: { type: 'array', required: false, items: { type: 'object', additionalProperties: true } },
          note: { type: 'object', required: false, additionalProperties: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: JSON.stringify(value).slice(0, 4000),
      }],
    },
    execute(args) {
      const action = String(args?.action ?? '')
      if (action === 'list_notebooks') return Promise.resolve(noteSpace.listNotebooks())
      if (action === 'list_notes') {
        return Promise.resolve(noteSpace.listNotes({
          ...(args?.notebook_id ? { notebookId: String(args.notebook_id) } : {}),
          ...(args?.query ? { query: String(args.query) } : {}),
        }))
      }
      if (action === 'get') return Promise.resolve(noteSpace.getNote({ id: String(args?.note_id ?? '') }))
      if (action === 'links') {
        const id = String(args?.note_id ?? '')
        return Promise.resolve({ outgoing: noteSpace.getNote({ id }).outgoing, backlinks: noteSpace.listBacklinks({ noteId: id }).items })
      }
      if (action === 'kb_imports') {
        const id = String(args?.note_id ?? '')
        const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(id)
        if (!row) throw new Error(`笔记不存在: ${id}`)
        return Promise.resolve({ items: ledger.listNoteKbImports(id) })
      }
      throw new Error(`note_read action 无效: ${action}`)
    },
    presentCall: () => ({ card: 'generic', title: '读笔记', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'note_write',
    description: '写笔记空间：在指定笔记本新建/更新/移动/删除笔记；更新须携带读取时的 baseRevision，版本冲突会拒绝并保留原文。用户说「记一条笔记」「把这条笔记改成…」时使用。',
    parameters: {
      action: { type: 'string', required: true, description: 'create | update | move | delete.' },
      notebook_id: { type: 'string', description: '笔记本 id（create/move 用）.' },
      note_id: { type: 'string', description: '笔记 id（update/move/delete 用）.' },
      title: { type: 'string', description: '标题（create 必填；update 可选）.' },
      content_json: { type: 'string', description: 'Tiptap doc JSON 字符串（create 必填；update 可选）.' },
      base_revision: { type: 'integer', description: '读取时的版本号（update 乐观锁）.' },
      case_id: { type: 'string', description: '关联案件 id（create 用）.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean', required: true },
          id: { type: 'string', required: false },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.ok ? `已保存：${value.id ?? ''}` : JSON.stringify(value).slice(0, 2000) }],
    },
    execute(args) {
      const action = String(args?.action ?? '')
      if (action === 'create') {
        const notebookId = String(args?.notebook_id ?? '')
        const created = noteSpace.createNote({
          notebookId,
          title: String(args?.title ?? ''),
          contentJson: String(args?.content_json ?? '{"type":"doc","content":[{"type":"paragraph"}]}'),
        })
        if (args?.case_id) {
          db.prepare('UPDATE notes SET case_id = ? WHERE id = ?').run(String(args.case_id), created.id)
        }
        return Promise.resolve({ ok: true, id: created.id })
      }
      if (action === 'update') {
        return Promise.resolve(noteSpace.updateNote({
          id: String(args?.note_id ?? ''),
          ...(args?.title !== undefined ? { title: String(args.title) } : {}),
          ...(args?.content_json !== undefined ? { contentJson: String(args.content_json) } : {}),
          ...(args?.base_revision !== undefined ? { baseRevision: Number(args.base_revision) } : {}),
        })).then((note) => ({ ok: true, id: note.id, revision: note.revision }))
      }
      if (action === 'move') {
        return Promise.resolve(noteSpace.moveNote({ id: String(args?.note_id ?? ''), notebookId: String(args?.notebook_id ?? '') }))
          .then((result) => ({ ok: true, id: result.note.id, brokenIncomingLinks: result.brokenIncomingLinks }))
      }
      if (action === 'delete') {
        return Promise.resolve(noteSpace.deleteNote({ id: String(args?.note_id ?? '') })).then(() => ({ ok: true }))
      }
      throw new Error(`note_write action 无效: ${action}`)
    },
    presentCall: () => ({ card: 'generic', title: '写笔记', kind: 'other' }),
  }))

  // 建案钩子挂载点：registry.create 之后的案本补建由 notesStore.onCaseCreated 触发
  noteSpace.onCaseCreated = (caseId, caseTitle) => ensureCaseNotebook(db, caseId, caseTitle)

  return { noteSpace, ledger, migratedNotes: migration.migrated, INBOX_NOTEBOOK_ID }
}
