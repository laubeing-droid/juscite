/** Original DOCX files, revisions and agent edits belong to the existing docs database. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { applyTrackedEdits, resolveTrackedChange } from './upstream/mike/docx-tracked-changes.mjs'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
const MAX_BYTES = 64 * 1024 * 1024
const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export function createDocxService({ db, docs, dbPath, extractDocxParagraphs }) {
  const filesDir = join(dirname(dbPath), 'docx')
  mkdirSync(filesDir, { recursive: true })
  db.exec(`CREATE TABLE IF NOT EXISTS docx_changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    revision INTEGER NOT NULL, before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL, status TEXT NOT NULL, change_ids TEXT NOT NULL DEFAULT '[]',
    reason TEXT NOT NULL DEFAULT '', call_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    context_before TEXT NOT NULL DEFAULT '', context_after TEXT NOT NULL DEFAULT '', paragraph_index INTEGER);
    CREATE INDEX IF NOT EXISTS idx_docx_changes_document ON docx_changes(document_id, seq)`)
  const eventColumns = new Set(db.prepare('PRAGMA table_info(docx_changes)').all().map(column => column.name))
  for (const [name, declaration] of [['context_before', "TEXT NOT NULL DEFAULT ''"], ['context_after', "TEXT NOT NULL DEFAULT ''"], ['paragraph_index', 'INTEGER']]) {
    if (!eventColumns.has(name)) db.exec(`ALTER TABLE docx_changes ADD COLUMN ${name} ${declaration}`)
  }
  const documentOf = id => {
    const value = docs.getDocument(String(id || ''))
    if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
    return value
  }
  const decode = value => {
    if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_BYTES / 3) * 4) fail('请选择不超过64MiB的DOCX原文件', 413)
    const bytes = Buffer.from(value, 'base64')
    if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== value) fail('DOCX文件数据无效')
    // Reuse the existing ZIP/OOXML reader; JSON or a renamed text file is not a DOCX.
    extractDocxParagraphs(bytes)
    return bytes
  }
  const plainText = bytes => extractDocxParagraphs(bytes).map(value => value.text).join('\n')
  const writeBlob = bytes => {
    const path = join(filesDir, randomUUID() + '.docx')
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 })
    return path
  }
  const transaction = work => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = work(); db.exec('COMMIT'); return result }
    catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const event = (document, baseRevision, change = {}) => {
    const result = db.prepare(`INSERT INTO docx_changes
      (document_id,base_revision,revision,before_text,after_text,author,status,change_ids,reason,call_id,created_at,context_before,context_after,paragraph_index)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(document.id, baseRevision, document.revision,
      String(change.before || ''), String(change.after || ''), String(change.author || '用户'),
      String(change.status || 'saved'), JSON.stringify(change.changeIds || []),
      String(change.reason || ''), String(change.callId || ''), new Date().toISOString(),
      String(change.contextBefore || ''), String(change.contextAfter || ''), change.paragraphIndex ?? null)
    return String(result.lastInsertRowid)
  }
  const readBytes = (document, revision) => {
    let filePath = document.attachment_path
    if (revision !== undefined && Number(revision) !== document.revision) {
      const row = db.prepare('SELECT attachment_path FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(document.id, Number(revision))
      if (!row) fail('所选文书版本不存在', 404)
      filePath = row.attachment_path
    }
    if (!filePath) fail('这个历史版本只有正文，没有对应DOCX原件', 409)
    if (!existsSync(filePath)) fail('DOCX原文件已不存在', 404)
    const bytes = readFileSync(filePath)
    if (bytes.length > MAX_BYTES) fail('DOCX超过64MiB', 413)
    extractDocxParagraphs(bytes)
    return bytes
  }
  const save = input => {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) fail('保存需要读取时的文书版本')
    const bytes = decode(input.contentBase64), path = writeBlob(bytes)
    try {
      return transaction(() => {
        let previous = documentOf(input.documentId)
        if (previous.revision !== input.expectedRevision) fail('文书已有新版本；当前编辑已保留，请重新读取或另存', 409)
        // Freeze an old, externally located attachment before its first in-app edit.
        if (previous.attachment_path && !resolve(previous.attachment_path).startsWith(resolve(filesDir) + sep)) {
          const captured = writeBlob(readBytes(previous))
          db.prepare('UPDATE documents SET attachment_path=? WHERE id=?').run(captured, previous.id)
          previous = documentOf(previous.id)
        }
        const document = docs.updateDocument(previous.id, {
          attachment_path: path, content: plainText(bytes), expected_revision: input.expectedRevision,
          note: input.note || '原DOCX编辑',
        })
        const changes = input.changes?.length ? input.changes : [{ author: input.author, status: 'saved', reason: input.note }]
        const changeIds = changes.map(change => event(document, previous.revision, change))
        return { ok: true, document, revision: document.revision, changeIds }
      })
    } catch (error) { unlinkSync(path); throw error }
  }
  return {
    filesDir,
    import(input) {
      if (typeof input.filename !== 'string' || !/\.docx$/i.test(input.filename)) fail('请选择DOCX文件')
      const bytes = decode(input.contentBase64), path = writeBlob(bytes)
      try {
        return transaction(() => {
          const document = docs.createDocument({ title: basename(input.filename.replaceAll('\\', '/')), content: plainText(bytes),
            attachment_path: path, case_id: input.caseId || '', kind: '其他' })
          event(document, 0, { status: 'imported', author: '用户' })
          return { ok: true, document, revision: document.revision }
        })
      } catch (error) { unlinkSync(path); throw error }
    },
    open(input) {
      const document = documentOf(input.documentId), bytes = readBytes(document, input.revision)
      return { ok: true, document, revision: input.revision === undefined ? document.revision : Number(input.revision), contentBase64: bytes.toString('base64'), mimeType: MIME }
    },
    read(input) {
      const document = documentOf(input.document_id), bytes = readBytes(document, input.revision)
      return { document, revision: input.revision === undefined ? document.revision : Number(input.revision), paragraphs: extractDocxParagraphs(bytes),
        text: plainText(bytes), editScope: '原件正文及表格中的段落；应用编辑器提供版式和其他受支持对象编辑' }
    },
    save,
    changes(input) {
      const document = documentOf(input.documentId), after = Number(input.after || 0)
      if (!Number.isSafeInteger(after) || after < 0) fail('修改游标无效')
      const rows = db.prepare('SELECT * FROM docx_changes WHERE document_id=? AND seq>? ORDER BY seq LIMIT 200').all(document.id, after)
      return { ok: true, revision: document.revision, items: rows.map(row => ({ id: String(row.seq), document_id: row.document_id,
        base_revision: row.base_revision, revision: row.revision, before: row.before_text, after: row.after_text,
        author: row.author, status: row.status, changeIds: JSON.parse(row.change_ids), reason: row.reason,
        callId: row.call_id, contextBefore: row.context_before, contextAfter: row.context_after,
        paragraphIndex: row.paragraph_index, created_at: row.created_at })), cursor: rows.at(-1)?.seq || after }
    },
    ack(input) {
      const document = documentOf(input.documentId)
      if (!['pending', 'applied', 'accepted', 'rejected'].includes(input.status)) fail('修改状态无效')
      if (input.revision !== document.revision) fail('文书已有新版本，请重新核对修订状态', 409)
      const row = db.prepare('SELECT * FROM docx_changes WHERE document_id=? AND seq=?').get(document.id, Number(input.id))
      if (!row) fail('修改记录不存在', 404)
      db.prepare('UPDATE docx_changes SET status=?,change_ids=? WHERE seq=?').run(input.status,
        JSON.stringify(input.changeIds || JSON.parse(row.change_ids)), row.seq)
      return { ok: true, document, revision: document.revision }
    },
    async edit(input, exec = {}) {
      const document = documentOf(input.document_id)
      if (document.revision !== input.expected_revision) fail('文书已有新版本，请先docx_read再修改', 409)
      if (!Array.isArray(input.edits) || !input.edits.length || input.edits.length > 100) fail('请提供1至100条定向修改')
      if (input.edits.some(value => !value || typeof value.find !== 'string' || typeof value.replace !== 'string')) fail('每条修改都需要find/replace文本')
      const result = await applyTrackedEdits(readBytes(document), input.edits, { author: input.author || 'Juscite Agent' })
      if (exec.signal?.aborted) return { ok: true, document, revision: document.revision, status: 'cancelled', changes: [], errors: [] }
      if (!result.changes.length) return { ok: true, document, revision: document.revision, status: 'not_applied', changes: [], errors: result.errors }
      const saved = save({ documentId: document.id, expectedRevision: input.expected_revision, contentBase64: result.bytes.toString('base64'),
        note: 'Agent定向修订', changes: result.changes.map(change => ({ before: change.deletedText, after: change.insertedText,
          author: input.author || 'Juscite Agent', status: 'applied', changeIds: [change.delId, change.insId].filter(Boolean),
          contextBefore: change.contextBefore, contextAfter: change.contextAfter, paragraphIndex: change.paragraphIndex,
          reason: change.reason, callId: exec.callId })) })
      return { ...saved, status: result.errors.length ? 'partial' : 'applied', changes: result.changes, errors: result.errors }
    },
    async decide(input) {
      const document = documentOf(input.document_id)
      if (document.revision !== input.expected_revision) fail('文书已有新版本，请重新读取修订', 409)
      if (!['accept', 'reject'].includes(input.action) || !Array.isArray(input.change_ids) || !input.change_ids.length) fail('需要修订编号及accept/reject动作')
      let bytes = readBytes(document)
      for (const id of input.change_ids) {
        const result = await resolveTrackedChange(bytes, [String(id)], input.action)
        if (!result.found) fail('修订已不存在，请重新读取后核对', 409)
        bytes = result.bytes
      }
      return save({ documentId: document.id, expectedRevision: input.expected_revision, contentBase64: bytes.toString('base64'),
        note: input.action === 'accept' ? '接受修订' : '拒绝修订',
        changes: [{ status: input.action === 'accept' ? 'accepted' : 'rejected', author: '用户', changeIds: input.change_ids }] })
    },
  }
}

export function mountDocx(ctx, options) {
  const service = createDocxService(options), { apiRoute, json, defineTool } = options
  const input = request => Object.fromEntries(new URL(request.url).searchParams)
  apiRoute('/docx/import', ['POST'], async request => json(service.import(await request.json())))
  apiRoute('/docx/open', ['GET'], async request => json(service.open(input(request))))
  apiRoute('/docx/save', ['POST'], async request => json(service.save(await request.json())))
  apiRoute('/docx/changes', ['GET'], async request => json(service.changes(input(request))))
  apiRoute('/docx/changes/ack', ['POST'], async request => json(service.ack(await request.json())))
  apiRoute('/docx/decide', ['POST'], async request => json(await service.decide(await request.json())))
  for (const [name, description, parameters, run] of [
    ['docx_read', '读取原DOCX的当前版本与正文/表格段落，编辑前先读。', { document_id: { type: 'string', required: true } }, args => service.read(args)],
    ['docx_edit', '在原DOCX中按原文和上下文写入Word原生修订，应用侧栏显示每项修改；重叠未决修订会拒绝，不覆盖用户新版本。', {
      document_id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true }, author: { type: 'string' },
      edits: { type: 'array', required: true, items: { type: 'object', additionalProperties: false, properties: {
        find: { type: 'string', required: true }, replace: { type: 'string', required: true }, context_before: { type: 'string' }, context_after: { type: 'string' }, reason: { type: 'string' },
      } } },
    }, (args, exec) => service.edit(args, exec)],
  ]) ctx.tools.register(defineTool({ name, description, parameters, policy: 'auto',
    output: { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    execute: (args, exec) => run(args, exec) }))
  return service
}
