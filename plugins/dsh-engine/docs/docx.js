/** Original DOCX files, revisions and agent edits belong to the existing docs database. */
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync, realpathSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { createKeyedLock } from './upstream/mike/documentLocks.ts'
import { validateDocx } from './upstream/doc-bridge/docx-validation.js'
import { MAX_BYTES } from './shared/constants.js'
import { fail, nowIso } from './shared/utils.js'
import {
  docFormatOfDocument, extractOfficePlainText, inspectDocxBoundary, officeFormatOf,
  resolveDownloadFilename, validateOfficeContainer, versionedFilename,
} from './docx/container.js'
import { createDocElementsOps, initDocElementsSchema } from './docx/elements.js'
import { createDocxWriteOps } from './docx/operations.js'
import { createDocxReadEditOps } from './docx/editing.js'

export { inspectDocxBoundary, officeFormatOf, validateOfficeContainer, extractOfficePlainText, versionedFilename, resolveDownloadFilename }

function initDocxSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    revision INTEGER NOT NULL, before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL, status TEXT NOT NULL, change_ids TEXT NOT NULL DEFAULT '[]',
    reason TEXT NOT NULL DEFAULT '', call_id TEXT NOT NULL DEFAULT '', turn_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    context_before TEXT NOT NULL DEFAULT '', context_after TEXT NOT NULL DEFAULT '', paragraph_index INTEGER);
    CREATE INDEX IF NOT EXISTS idx_docx_changes_document ON docx_changes(document_id, seq);
    CREATE TABLE IF NOT EXISTS doc_renditions (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'pdf', pdf_path TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '', engine TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    UNIQUE(document_id, revision, kind));
    CREATE INDEX IF NOT EXISTS idx_doc_renditions_document ON doc_renditions(document_id, seq);
    CREATE TABLE IF NOT EXISTS docx_threads (document_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, base_revision INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docx_sections (document_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, anchor_json TEXT NOT NULL, PRIMARY KEY(document_id, seq));
    CREATE TABLE IF NOT EXISTS docx_locks (document_id TEXT PRIMARY KEY, locked_by TEXT NOT NULL, locked_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docx_lock_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, action TEXT NOT NULL, by TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', flow TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_docx_lock_events_document ON docx_lock_events(document_id, seq);
    CREATE TABLE IF NOT EXISTS docx_source_bindings (fid TEXT PRIMARY KEY, document_id TEXT NOT NULL, last_published_revision INTEGER)`)
  const eventCols = new Set(db.prepare('PRAGMA table_info(docx_changes)').all().map(c => c.name))
  for (const [name, decl] of [['context_before', "TEXT NOT NULL DEFAULT ''"], ['context_after', "TEXT NOT NULL DEFAULT ''"], ['paragraph_index', 'INTEGER'], ['turn_id', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!eventCols.has(name)) db.exec(`ALTER TABLE docx_changes ADD COLUMN ${name} ${decl}`)
  }
  const docCols = new Set(db.prepare('PRAGMA table_info(documents)').all().map(c => c.name))
  if (!docCols.has('source_document')) db.exec("ALTER TABLE documents ADD COLUMN source_document TEXT NOT NULL DEFAULT ''")
  if (!docCols.has('source_revision')) db.exec('ALTER TABLE documents ADD COLUMN source_revision INTEGER')
  initDocElementsSchema(db)
}

function archiveContentDigest(db, documentId, revision) {
  const row = db.prepare('SELECT id, attachment_path FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(documentId, Number(revision))
  if (!row || !row.attachment_path || !existsSync(row.attachment_path)) return null
  let bytes
  try {
    const fd = openSync(row.attachment_path, 'r')
    try {
      const size = fstatSync(fd).size
      if (size <= 0 || size > MAX_BYTES) return null
      bytes = Buffer.alloc(size)
      let offset = 0
      while (offset < size) { const n = readSync(fd, bytes, offset, size - offset, offset); if (n <= 0) break; offset += n }
      if (offset !== size) return null
    } finally { closeSync(fd) }
  } catch { return null }
  if (!bytes.length || bytes.length > MAX_BYTES) return null
  db.prepare('UPDATE doc_versions SET content_sha256=? WHERE id=?').run(createHash('sha256').update(bytes).digest('hex'), row.id)
  return row.id
}

function decodeBase64(value, label) {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_BYTES / 3) * 4) fail(`请选择不超过64MiB的${label}原文件`, 413)
  const bytes = Buffer.from(value, 'base64')
  if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== value) fail(`${label}文件数据无效`)
  return bytes
}

function validateFormatBytes(bytes, format, extractDocxParagraphs) {
  if (format === 'docx') {
    const boundary = inspectDocxBoundary(bytes)
    if (!boundary.legacyBackslash) validateDocx(bytes)
    if (boundary.declarationOk === false) fail('DOCX 的 document.xml 缺少合法 XML 声明（OFFICE_INVALID_DOCX_XML_DECLARATION）')
    extractDocxParagraphs(bytes)
    return bytes
  }
  validateOfficeContainer(bytes, format)
  return bytes
}

function createCoreDocxHelpers({ db, docs, filesDir, extractDocxParagraphs }) {
  const documentOf = id => { const v = docs.getDocument(String(id || '')); if (v.deleted_at) fail('文书在回收站，请先恢复', 409); return v }
  const lockRowOf = id => db.prepare('SELECT * FROM docx_locks WHERE document_id=?').get(id) ?? null
  const assertNotLocked = id => { const r = lockRowOf(id); if (r) fail(`文书已被 ${r.locked_by} 锁稿（${r.locked_at}）：保存/修改/恢复被拒绝，请先解锁`, 423) }
  const lastLockFlow = id => db.prepare("SELECT flow FROM docx_lock_events WHERE document_id=? AND action='lock' ORDER BY seq DESC LIMIT 1").get(id)?.flow ?? ''
  const lockEvent = (id, action, by, reason, flow) => db.prepare('INSERT INTO docx_lock_events (document_id, action, by, reason, flow, created_at) VALUES (?,?,?,?,?,?)').run(id, action, String(by || ''), String(reason || ''), String(flow || ''), nowIso())
  const validateByFormat = (bytes, format) => validateFormatBytes(bytes, format, extractDocxParagraphs)
  const plainTextFor = (bytes, format) => (format === 'docx' ? extractDocxParagraphs(bytes).map(v => v.text).join('\n') : extractOfficePlainText(bytes, format))
  const assertDocxFormat = (doc, action) => {
    const fmt = docFormatOfDocument(doc)
    if (fmt !== 'docx') throw Object.assign(new Error(`${fmt.toUpperCase()} 文书不能按 Word 原件打开/编辑（${action} 仅支持 DOCX）：请用对应格式编辑器或现有 xlsx 方法`), { docsStatus: 415, code: 'office_format_not_docx' })
  }
  const writeBlob = (bytes, ext = '.docx') => { const p = join(filesDir, randomUUID() + ext); writeFileSync(p, bytes, { flag: 'wx', mode: 0o600 }); return p }
  const transaction = work => { db.exec('SAVEPOINT docx_write'); try { const r = work(); db.exec('RELEASE docx_write'); return r } catch (e) { db.exec('ROLLBACK TO docx_write'); db.exec('RELEASE docx_write'); throw e } }
  const event = (doc, baseRev, ch = {}) => String(db.prepare('INSERT INTO docx_changes (document_id,base_revision,revision,before_text,after_text,author,status,change_ids,reason,call_id,turn_id,created_at,context_before,context_after,paragraph_index) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(doc.id, baseRev, doc.revision, String(ch.before || ''), String(ch.after || ''), String(ch.author || '用户'), String(ch.status || 'saved'), JSON.stringify(ch.changeIds || []), String(ch.reason || ''), String(ch.callId || ''), String(ch.turnId || ''), nowIso(), String(ch.contextBefore || ''), String(ch.contextAfter || ''), ch.paragraphIndex ?? null).lastInsertRowid)
  const attachmentForRevision = (doc, rev, managedOnly = false) => {
    let filePath = doc.attachment_path
    if (rev !== undefined && Number(rev) !== doc.revision) {
      const row = db.prepare('SELECT attachment_path FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(doc.id, Number(rev))
      if (!row) fail('所选文书版本不存在', 404)
      filePath = row.attachment_path
    }
    if (!filePath) fail('这个历史版本只有正文，没有对应原件', 409)
    if (!existsSync(filePath)) fail('原件文件已不存在', 404)
    if (!managedOnly) return filePath
    const canonical = realpathSync(filePath)
    if (!canonical.startsWith(realpathSync(filesDir) + sep)) fail('原件不在受管文书目录', 403)
    return canonical
  }
  const readAttachmentBytes = (doc, rev) => { const b = readFileSync(attachmentForRevision(doc, rev)); if (b.length > MAX_BYTES) fail('原件超过64MiB', 413); return b }
  const turnOriginals = new WeakMap()
  const original = (doc, rev, exec) => {
    const signal = exec.turnSignal, version = rev === undefined ? doc.revision : Number(rev)
    let originals
    if (signal && !signal.aborted) {
      originals = turnOriginals.get(signal) || (turnOriginals.set(signal, new Map()), turnOriginals.get(signal))
      const prior = originals.get(doc.id)
      if (prior?.version === version) return prior
    }
    const bytes = readAttachmentBytes(doc, rev), source = { bytes, paragraphs: extractDocxParagraphs(bytes), version }
    originals?.set(doc.id, source)
    return source
  }
  return {
    documentOf, lockRowOf, assertNotLocked, lastLockFlow, lockEvent, decodeBase64, validateByFormat,
    plainTextFor, plainText: b => plainTextFor(b, 'docx'), assertDocxFormat, writeBlob, transaction,
    event, archiveContentDigest: (id, rev) => archiveContentDigest(db, id, rev), attachmentForRevision,
    turnOriginals, original, readBytes: (doc, rev) => validateByFormat(readAttachmentBytes(doc, rev), docFormatOfDocument(doc)),
  }
}

function createRenditionAndThreadOps({ db, documentOf }) {
  const toRendition = r => r && { id: String(r.seq), document_id: r.document_id, revision: r.revision, kind: r.kind, status: r.status, pdf_path: r.pdf_path, error: r.error, engine: r.engine, created_at: r.created_at }
  const threadRowOf = id => { const r = db.prepare('SELECT * FROM docx_threads WHERE document_id=?').get(String(id || '')); return r ? { documentId: r.document_id, threadId: r.thread_id, baseRevision: r.base_revision, createdAt: r.created_at, updatedAt: r.updated_at } : null }
  return {
    bindThread(input) {
      const doc = documentOf(input?.documentId ?? input?.document_id), threadId = String(input?.threadId ?? input?.thread_id ?? '').trim()
      if (!threadId || threadId.length > 200) fail('文书会话绑定需要 threadId')
      const baseRev = input?.baseRevision === undefined || input?.baseRevision === null ? doc.revision : Number(input.baseRevision)
      if (!Number.isSafeInteger(baseRev) || baseRev < 1) fail('文书会话绑定的版本无效')
      const ts = nowIso(), existing = threadRowOf(doc.id)
      db.prepare('INSERT INTO docx_threads (document_id, thread_id, base_revision, created_at, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(document_id) DO UPDATE SET thread_id=excluded.thread_id, base_revision=excluded.base_revision, updated_at=excluded.updated_at')
        .run(doc.id, threadId, baseRev, existing?.createdAt ?? ts, ts)
      return { ok: true, ...threadRowOf(doc.id) }
    },
    threadOf: input => ({ ok: true, documentId: String(input?.documentId ?? input?.document_id ?? ''), thread: threadRowOf(input?.documentId ?? input?.document_id) }),
    recordRendition(input) {
      const doc = documentOf(input.documentId), rev = Number(input.revision)
      if (!Number.isSafeInteger(rev) || rev < 1) fail('rendition 来源版本无效')
      const kind = String(input.kind || 'pdf'), status = String(input.status || 'error'), ts = nowIso()
      const ex = db.prepare('SELECT seq FROM doc_renditions WHERE document_id=? AND revision=? AND kind=?').get(doc.id, rev, kind)
      if (ex) {
        db.prepare('UPDATE doc_renditions SET pdf_path=?,status=?,error=?,engine=?,created_at=? WHERE seq=?').run(String(input.pdfPath || ''), status, String(input.error || ''), String(input.engine || ''), ts, ex.seq)
        return { ...toRendition(db.prepare('SELECT * FROM doc_renditions WHERE seq=?').get(ex.seq)), updated: true }
      }
      const res = db.prepare('INSERT INTO doc_renditions (document_id,revision,kind,pdf_path,status,error,engine,created_at) VALUES (?,?,?,?,?,?,?,?)').run(doc.id, rev, kind, String(input.pdfPath || ''), status, String(input.error || ''), String(input.engine || ''), ts)
      return { ...toRendition(db.prepare('SELECT * FROM doc_renditions WHERE seq=?').get(res.lastInsertRowid)), updated: false }
    },
    listRenditions(input) {
      const doc = documentOf(input.documentId)
      return { ok: true, document_id: doc.id, revision: doc.revision, items: db.prepare('SELECT * FROM doc_renditions WHERE document_id=? ORDER BY seq DESC LIMIT 200').all(doc.id).map(toRendition) }
    },
  }
}

export function createDocxService({ db, docs, dbPath, extractDocxParagraphs }) {
  const filesDir = join(dirname(dbPath), 'docx')
  mkdirSync(filesDir, { recursive: true })
  const docLock = createKeyedLock()
  initDocxSchema(db)
  const core = createCoreDocxHelpers({ db, docs, filesDir, extractDocxParagraphs })
  const restoreOrig = docs.restoreVersion.bind(docs)
  docs.restoreVersion = (id, versionId, expectedRevision) => { core.assertNotLocked(String(id || '')); return restoreOrig(id, versionId, expectedRevision) }
  const extra = createRenditionAndThreadOps({ db, documentOf: core.documentOf })
  const env = { db, docs, filesDir, docLock, extractDocxParagraphs, ...core, ...extra }
  const writeOps = createDocxWriteOps(env)
  env.save = writeOps.save
  const readEditOps = createDocxReadEditOps(env)
  const elementsOps = createDocElementsOps({ db, documentOf: core.documentOf })
  return {
    filesDir, attachmentForRevision: core.attachmentForRevision,
    ...extra, ...elementsOps, ...readEditOps,
    lockDocument: writeOps.lockDocument, unlockDocument: writeOps.unlockDocument,
    lockState: writeOps.lockState, lockHistory: writeOps.lockHistory,
    copyTemplate: writeOps.copyTemplate, transferDocument: writeOps.transferDocument,
    import: writeOps.importDocument, save: writeOps.save,
    registerGenerated: input => writeOps.importDocument({
      filename: input.filename, contentBase64: input.contentBase64, caseId: input.caseId || '',
      artifactRole: 'deliverable', sourceOf: input.sourceOf || '', deliverableBatch: input.deliverableBatch || '',
    }),
  }
}

const redactErrorBody = error => ({
  ok: false, error: error instanceof Error ? error.message : String(error), code: error?.code,
  ...(error?.code ? { reason_code: error.code } : {}),
  ...(error?.trackingPrior !== undefined ? { tracking: { prior: error.trackingPrior, restored: error.trackingRestored === true } } : {}),
})

function registerRedactAndExtraRoutes(apiRoute, json, service, input) {
  apiRoute('/docx/redact-preview', ['POST'], async req => {
    try { return json(await service.redactPreview((await req.json()) ?? {})) }
    catch (error) { if (typeof error?.code === 'string' && error.code.startsWith('redact_')) return json(redactErrorBody(error), Number(error.docsStatus) || 400); throw error }
  })
  apiRoute('/docx/redact-apply', ['POST'], async req => {
    try { return json(await service.redactApply((await req.json()) ?? {})) }
    catch (error) {
      if (error?.code === 'redact_residual_blocked') {
        const res = error.residual ?? {}, rev = error.revisions ?? {}
        return json({
          ok: false, error: error.message, code: error.code,
          reasons: [...new Set([...(error.audit?.reasons ?? []), ...(res.hits ?? []).map(h => h.reason)])],
          residual: { parts: res.parts ?? {}, hits: res.hits ?? [], opaqueParts: res.opaqueParts ?? [] },
          revisions: { count: rev.count ?? 0, ins: rev.ins ?? 0, del: rev.del ?? 0, moveFrom: rev.moveFrom ?? 0, moveTo: rev.moveTo ?? 0, parts: rev.parts ?? {} },
          audit: error.audit ?? null,
        }, Number(error.docsStatus) || 409)
      }
      if (typeof error?.code === 'string' && error.code.startsWith('redact_')) return json(redactErrorBody(error), Number(error.docsStatus) || 400)
      throw error
    }
  })
  apiRoute('/docx/sections', ['GET'], async req => {
    const q = input(req)
    if (q.seq !== undefined && q.seq !== '') return json(service.sectionTarget({ ...q, expectedRevision: q.expectedRevision === undefined || q.expectedRevision === '' ? undefined : Number(q.expectedRevision) }))
    return json(service.sections(q))
  })
  apiRoute('/elements/list', ['GET'], async req => json(service.listElements(input(req))))
  apiRoute('/elements/upsert', ['POST'], async req => json(service.upsertElement(await req.json())))
  apiRoute('/elements/delete', ['POST'], async req => json(service.deleteElement(await req.json())))
  apiRoute('/docx/transfer', ['POST'], async req => {
    try { const res = service.transferDocument((await req.json()) ?? {}); return json(res, res.mode === 'copy' ? 201 : 200) }
    catch (error) { if (error?.code) return json({ ok: false, code: error.code, error: error.message }, Number(error.docsStatus) || 400); throw error }
  })
}

export function mountDocx(ctx, options) {
  const service = createDocxService(options), { apiRoute, json, defineTool } = options
  const input = req => Object.fromEntries(new URL(req.url).searchParams)
  apiRoute('/docx/import', ['POST'], async req => json(await service.import(await req.json())))
  apiRoute('/docx/open', ['GET'], async req => json(service.open(input(req))))
  apiRoute('/docx/read', ['GET'], async req => {
    const q = input(req), { document, revision, text, stories } = await service.read({ ...q, document_id: q.documentId ?? q.document_id }, { signal: req.signal })
    return json({ document_id: document.id, revision, text, ...(stories ? { stories } : {}) })
  })
  apiRoute('/docx/save', ['POST'], async req => json(service.save(await req.json(), { signal: req.signal })))
  apiRoute('/docx/changes', ['GET'], async req => json(service.changes(input(req))))
  apiRoute('/docx/changes/ack', ['POST'], async req => json(service.ack(await req.json())))
  apiRoute('/docx/digests/backfill', ['POST'], async () => json(service.backfillContentDigest()))
  apiRoute('/docx/decide', ['POST'], async req => json(await service.decide(await req.json())))
  apiRoute('/docx/tracked-changes', ['GET'], async req => json(await service.trackedChanges(input(req))))
  apiRoute('/docx/patch/prepare', ['POST'], async req => json(await service.preparePatch(await req.json())))
  registerRedactAndExtraRoutes(apiRoute, json, service, input)
  for (const [name, description, parameters, run] of [
    ['docx_read', '读取原DOCX的当前版本、正文/表格段落、正文修订编号清单与可编辑段落坐标，编辑前先读。可带封闭封套 envelope 以只读返回其选区限定范围。', { document_id: { type: 'string', required: true }, envelope: { type: 'object', additionalProperties: true, required: false } }, (args, exec) => service.read(args, exec)],
    ['docx_edit', '在原DOCX中写入Word原生修订：替换（find/replace）、整段插入 insert_paragraph{anchor,position,text,format_like?}、整段删除 delete_paragraph{anchor}、字体 format{find,context_before,context_after,font}；插段续接相邻列表编号，段删含段落标记；重叠未决修订会具名拒绝，不覆盖用户新版本。', {
      document_id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true }, author: { type: 'string' },
      edits: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        type: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' }, context_before: { type: 'string' }, context_after: { type: 'string' }, reason: { type: 'string' },
        anchor: { type: 'string' }, position: { type: 'string' }, text: { type: 'string' }, format_like: { type: 'string' },
        font: { type: 'object', additionalProperties: false, properties: { family: { type: 'string' }, size: { type: 'number' }, bold: { type: 'boolean' }, italic: { type: 'boolean' }, underline: { type: 'boolean' } } },
      } } },
    }, (args, exec) => service.edit(args, exec)],
  ]) ctx.tools.register(defineTool({ name, description, parameters, policy: 'auto', output: { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v) }] }, execute: (a, e) => run(a, e) }))
  return service
}
