/** Original DOCX files, revisions and agent edits belong to the existing docs database. */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { applyTrackedEdits, resolveTrackedChange } from './upstream/mike/docx-tracked-changes.mjs'
// P01-W12 导入面：.doc 工作副本走现 legacy/convert 通道（review.js 复用 tools.js 同款出线）。
import { documentSkillExecute } from './tools.js'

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
  // P01-W12 派生面：同库附属记录（rendition）——PDF/工作副本派生状态按
  // (document_id, revision, kind) 固定来源版本；原件保存成功不因派生失败回滚，
  // 失败行保留 error 供界面重试。
  db.exec(`CREATE TABLE IF NOT EXISTS doc_renditions (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'pdf', pdf_path TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '', engine TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    UNIQUE(document_id, revision, kind));
    CREATE INDEX IF NOT EXISTS idx_doc_renditions_document ON doc_renditions(document_id, seq)`)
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
  const writeBlob = (bytes, extension = '.docx') => {
    const path = join(filesDir, randomUUID() + extension)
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
  // P01-W12 派生面：rendition 登记/查询（失败可见可重试；成功行固定来源版本与产物路径）。
  const renditionRow = seq => {
    const row = db.prepare('SELECT * FROM doc_renditions WHERE seq=?').get(seq)
    return row && { id: String(row.seq), document_id: row.document_id, revision: row.revision, kind: row.kind,
      status: row.status, pdf_path: row.pdf_path, error: row.error, engine: row.engine, created_at: row.created_at }
  }
  const recordRendition = input => {
    const document = documentOf(input.documentId)
    const revision = Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) fail('rendition 来源版本无效')
    const kind = String(input.kind || 'pdf')
    const status = String(input.status || 'error')
    const timestamp = new Date().toISOString()
    const existing = db.prepare('SELECT seq FROM doc_renditions WHERE document_id=? AND revision=? AND kind=?')
      .get(document.id, revision, kind)
    if (existing) {
      db.prepare('UPDATE doc_renditions SET pdf_path=?,status=?,error=?,engine=?,created_at=? WHERE seq=?')
        .run(String(input.pdfPath || ''), status, String(input.error || ''), String(input.engine || ''), timestamp, existing.seq)
      return { ...renditionRow(existing.seq), updated: true }
    }
    const result = db.prepare(`INSERT INTO doc_renditions (document_id,revision,kind,pdf_path,status,error,engine,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(document.id, revision, kind, String(input.pdfPath || ''), status,
      String(input.error || ''), String(input.engine || ''), timestamp)
    return { ...renditionRow(result.lastInsertRowid), updated: false }
  }
  const listRenditions = input => {
    const document = documentOf(input.documentId)
    const rows = db.prepare('SELECT * FROM doc_renditions WHERE document_id=? ORDER BY seq DESC LIMIT 200').all(document.id)
    return { ok: true, document_id: document.id, revision: document.revision,
      items: rows.map(row => ({ id: String(row.seq), document_id: row.document_id, revision: row.revision, kind: row.kind,
        status: row.status, pdf_path: row.pdf_path, error: row.error, engine: row.engine, created_at: row.created_at })) }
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
  // P01-W12 导入面：旧 .doc 先用现 legacy/convert（本机 soffice）生成 DOCX 工作
  // 副本再进库；.doc 二进制不交 docx.decode/OOXML 解析；原 DOC 来源字节另存并
  // 以 rendition（kind=doc-source）挂到同一版本。无 soffice 具名受限，不改后缀冒充。
  const importLegacyDoc = async input => {
    if (typeof input.contentBase64 !== 'string' || !input.contentBase64
      || input.contentBase64.length > Math.ceil(MAX_BYTES / 3) * 4) fail('请选择不超过64MiB的DOC原文件', 413)
    const sourceBytes = Buffer.from(input.contentBase64, 'base64')
    if (!sourceBytes.length || sourceBytes.length > MAX_BYTES || sourceBytes.toString('base64') !== input.contentBase64) fail('DOC文件数据无效')
    const sourcePath = writeBlob(sourceBytes, '.doc')
    const workingPath = join(filesDir, randomUUID() + '.docx')
    try {
      const outcome = await documentSkillExecute({ kind: 'legacy', operation: 'convert', args: ['--input', sourcePath, '--output', workingPath] }, {})
      if (outcome.output?.status === 'unsupported') {
        if (outcome.output?.detail?.converter_found === false) {
          fail('本机未检测到可用的 LibreOffice（libreoffice_unavailable）：旧 .doc 需先转换为 DOCX 工作副本才能编辑', 503)
        }
        fail(`.doc 本机转换未成功（libreoffice_convert_failed）：${outcome.output?.reason || '请核对文件是否为有效 .doc'}`, 503)
      }
      if (outcome.isError || outcome.output?.status !== 'ok') {
        fail(`.doc 转换未完成：${outcome.output?.error || outcome.output?.reason || 'legacy convert 未产出工作副本'}`, 502)
      }
      const bytes = readFileSync(workingPath)
      if (bytes.length > MAX_BYTES) fail('转换出的DOCX超过64MiB', 413)
      extractDocxParagraphs(bytes)
      let document
      try {
        document = transaction(() => {
          const created = docs.createDocument({ title: basename(input.filename.replaceAll('\\', '/')), content: plainText(bytes),
            attachment_path: workingPath, case_id: input.caseId || '', kind: '其他' })
          event(created, 0, { status: 'imported', author: '用户' })
          return created
        })
      } catch (error) { unlinkSync(workingPath); throw error }
      recordRendition({ documentId: document.id, revision: document.revision, kind: 'doc-source', status: 'ok',
        pdfPath: sourcePath, engine: outcome.output?.converter || 'legacy-convert' })
      return { ok: true, document, revision: document.revision, source_path: sourcePath, source_kind: 'doc' }
    } catch (error) {
      try { unlinkSync(sourcePath) } catch { /* 原件已清理时幂等 */ }
      try { unlinkSync(workingPath) } catch { /* 工作副本未产出时幂等 */ }
      throw error
    }
  }
  return {
    filesDir,
    async import(input) {
      if (typeof input.filename !== 'string' || !/\.(docx|doc)$/i.test(input.filename)) fail('请选择 DOCX 或 DOC 文件')
      if (/\.doc$/i.test(input.filename)) return importLegacyDoc(input)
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
    recordRendition,
    listRenditions,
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
  // P01-W12：import 改 async（.doc 工作副本转换），路由面随 /docx/decide 同款加 await。
  apiRoute('/docx/import', ['POST'], async request => json(await service.import(await request.json())))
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
