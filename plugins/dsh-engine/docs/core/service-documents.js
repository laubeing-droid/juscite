// Document CRUD, version history, trash, attachments, stats & AI session links for DocsService.
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { str, nowIso, docsError } from '../shared/utils.js'
import { bodyText, docsErrorNamed, newDocsId } from './schemas.js'

const DOCUMENT_SELECT = `SELECT id, title, kind, case_id, content, source, render_id, attachment_path,
  revision, deleted_at, created_at, updated_at, artifact_role, source_of, deliverable_batch, display_no FROM documents`
const VERSION_SELECT = 'SELECT id, document_id, revision, title, kind, content, attachment_path, note, display_name, created_at FROM doc_versions'

const toVersion = (row) => !row ? undefined : {
  id: row.id, document_id: row.document_id, revision: Number(row.revision ?? 1),
  title: row.title ?? '', kind: row.kind ?? '', content: row.content ?? '',
  attachment_path: row.attachment_path ?? '', source_mode: row.attachment_path ? 'preserved_original' : 'text_only',
  display_name: row.display_name ?? null, note: row.note ?? '', created_at: row.created_at,
}

const toDocument = (row) => !row ? undefined : {
  id: row.id, title: row.title, kind: row.kind ?? '', case_id: row.case_id ?? '',
  content: row.content ?? '', source: row.source ?? 'manual', render_id: row.render_id ?? '',
  attachment_path: row.attachment_path ?? '', revision: Number(row.revision ?? 1),
  deleted_at: row.deleted_at ?? '', created_at: row.created_at, updated_at: row.updated_at,
  artifact_role: row.artifact_role ?? 'unknown', source_of: row.source_of ?? '',
  deliverable_batch: row.deliverable_batch ?? '', display_no: row.display_no ?? '',
  source_mode: row.attachment_path ? 'preserved_original' : 'text_only',
}

const getDocRow = (db, id) => toDocument(db.prepare(`${DOCUMENT_SELECT} WHERE id = ?`).get(str(id)))

function snapshotDocument(db, doc, note = '') {
  const id = newDocsId('version')
  db.prepare('INSERT INTO doc_versions (id, document_id, revision, title, kind, content, attachment_path, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, doc.id, doc.revision, doc.title, doc.kind, doc.content, doc.attachment_path ?? '', str(note), nowIso())
  return id
}

function collectDocPatch(patch, existing) {
  const fields = [], params = []
  if (patch.title !== undefined) { const t = str(patch.title); if (!t) throw docsError('文书标题不能为空', 400); fields.push('title = ?'); params.push(t.slice(0, 200)) }
  if (patch.kind !== undefined) { fields.push('kind = ?'); params.push(str(patch.kind)) }
  if (patch.case_id !== undefined || patch.caseId !== undefined) { fields.push('case_id = ?'); params.push(str(patch.case_id ?? patch.caseId)) }
  if (patch.content !== undefined) { fields.push('content = ?'); params.push(bodyText(patch.content)) }
  if (patch.attachment_path !== undefined || patch.attachmentPath !== undefined) { fields.push('attachment_path = ?'); params.push(str(patch.attachment_path ?? patch.attachmentPath)) }
  const changed = (patch.content !== undefined && bodyText(patch.content) !== existing.content)
    || (patch.title !== undefined && str(patch.title) !== existing.title)
    || (patch.kind !== undefined && str(patch.kind) !== existing.kind)
    || ((patch.attachment_path !== undefined || patch.attachmentPath !== undefined) && str(patch.attachment_path ?? patch.attachmentPath) !== existing.attachment_path)
  return { fields, params, changed }
}

function withSavepoint(db, name, fn) {
  db.exec(`SAVEPOINT ${name}`)
  try { const res = fn(); db.exec(`RELEASE ${name}`); return res }
  catch (error) { try { db.exec(`ROLLBACK TO ${name}`) } catch {} try { db.exec(`RELEASE ${name}`) } catch {} throw error }
}

function listDocuments(input = {}) {
  const clauses = [input.trashed === true ? "deleted_at <> ''" : "deleted_at = ''"], params = []
  const q = str(input.query ?? input.q)
  if (q) { clauses.push('(instr(lower(title),lower(?))>0 OR instr(lower(content),lower(?))>0)'); params.push(q, q) }
  const cid = str(input.caseId ?? input.case_id)
  if (cid) { clauses.push('case_id = ?'); params.push(cid) }
  const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200)
  const prio = q ? '(instr(lower(title),lower(?))>0) DESC, ' : ''
  if (q) params.push(q)
  return this._db.prepare(`${DOCUMENT_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY ${prio}updated_at DESC, rowid DESC LIMIT ?`).all(...params, limit).map(toDocument)
}

function getDocument(id, options = {}) {
  const docId = str(id); if (!docId) throw docsError('缺少文书 id', 400)
  const doc = getDocRow(this._db, docId); if (!doc) throw docsError(`文书不存在: ${docId}`, 404)
  if (doc.deleted_at && options.includeDeleted !== true) throw docsError(`文书在回收站: ${docId}（先 document_restore_trash 恢复）`, 404)
  return doc
}

function createDocument(input = {}) {
  const db = this._db, extKey = str(input?.externalKey ?? input?.external_key)
  if (extKey) {
    const prior = db.prepare("SELECT * FROM documents WHERE external_key = ? AND deleted_at = '' LIMIT 1").get(extKey)
    if (prior) return getDocRow(db, prior.id)
  }
  const title = str(input?.title); if (!title) throw docsError('文书标题不能为空', 400)
  const roleRaw = str(input?.artifact_role ?? input?.artifactRole)
  if (roleRaw && !['source', 'deliverable', 'unknown'].includes(roleRaw)) throw docsError(`artifact_role 只能是 source/deliverable/unknown: ${roleRaw}`, 400)
  const ts = nowIso(), id = newDocsId('document'), kind = str(input?.kind)
  return withSavepoint(db, 'document_create', () => {
    let displayNo = ''
    if (kind) {
      const prefix = str(input?.displayPrefix) || kind
      const row = db.prepare('INSERT INTO doc_type_sequences (kind, prefix, seq) VALUES (?, ?, 1) ON CONFLICT(kind) DO UPDATE SET seq = seq + 1 RETURNING seq').get(kind, prefix)
      displayNo = `${prefix}${String(Number(row.seq)).padStart(4, '0')}`
    }
    db.prepare(`INSERT INTO documents (id, title, kind, case_id, content, source, render_id, attachment_path,
      artifact_role, source_of, deliverable_batch, display_no, external_key, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, title.slice(0, 200), kind, str(input?.case_id ?? input?.caseId), bodyText(input?.content), 'manual', '',
      str(input?.attachment_path ?? input?.attachmentPath), roleRaw || 'unknown', str(input?.source_of ?? input?.sourceOf),
      str(input?.deliverable_batch ?? input?.deliverableBatch), displayNo, extKey, ts, ts,
    )
    const created = getDocRow(db, id)
    this.actions?.dispatch('document_imported', created)
    return created
  })
}

function updateDocument(id, patchIn = {}) {
  const db = this._db, docId = str(id); if (!docId) throw docsError('缺少文书 id', 400)
  const patch = patchIn ?? {}
  return withSavepoint(db, 'document_version_write', () => {
    const existing = getDocRow(db, docId)
    if (!existing) throw docsError(`文书不存在: ${docId}`, 404)
    if (existing.deleted_at) throw docsError(`文书在回收站，不能编辑: ${docId}`, 400)
    if (patch.expected_revision !== undefined && patch.expected_revision !== existing.revision) throw docsError('文书已有新版本，请重新读取后再修改', 409)
    if (/\.docx$/i.test(existing.attachment_path) && patch.content !== undefined && bodyText(patch.content) !== existing.content && patch.attachment_path === undefined && patch.attachmentPath === undefined) {
      throw docsError('原DOCX的正文须通过docx_edit或应用编辑器保存，不能只改文字副本', 409)
    }
    const { fields, params, changed } = collectDocPatch(patch, existing)
    if (changed) { snapshotDocument(db, existing, str(patch.note) || 'update'); fields.push('revision = ?'); params.push(existing.revision + 1) }
    if (fields.length) {
      fields.push('updated_at = ?'); params.push(nowIso())
      const expected = patch.expected_revision !== undefined ? Number(patch.expected_revision) : existing.revision
      if (db.prepare(`UPDATE documents SET ${fields.join(', ')} WHERE id = ? AND revision = ?`).run(...params, docId, expected).changes !== 1) throw docsError('文书已有新版本，请重新读取后再修改', 409)
    }
    const updated = getDocRow(db, docId)
    if (updated.revision !== existing.revision) this.actions?.dispatch('document_saved', updated)
    return updated
  })
}

function deleteDocument(id) {
  const docId = str(id); if (!docId) throw docsError('缺少文书 id', 400)
  const existing = getDocRow(this._db, docId); if (!existing) throw docsError(`文书不存在: ${docId}`, 404)
  if (existing.deleted_at) return { ok: true, id: docId, already: true }
  const ts = nowIso()
  this._db.prepare('UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, docId)
  return { ok: true, id: docId }
}

function restoreDocument(id) {
  const docId = str(id); if (!docId) throw docsError('缺少文书 id', 400)
  const existing = getDocRow(this._db, docId); if (!existing) throw docsError(`文书不存在: ${docId}`, 404)
  if (!existing.deleted_at) throw docsError(`文书不在回收站: ${docId}`, 400)
  this._db.prepare("UPDATE documents SET deleted_at = '', updated_at = ? WHERE id = ?").run(nowIso(), docId)
  return getDocRow(this._db, docId)
}

function purgeDocument(id) {
  const docId = str(id); if (!docId) throw docsError('缺少文书 id', 400)
  if (!getDocRow(this._db, docId)) throw docsError(`文书不存在: ${docId}`, 404)
  this._db.prepare('DELETE FROM doc_versions WHERE document_id = ?').run(docId)
  this._db.prepare('DELETE FROM documents WHERE id = ?').run(docId)
  return { ok: true, id: docId, purged: true }
}

function listVersions(id, input = {}) {
  const docId = str(id); if (!docId) throw docsError('缺少文书 id', 400)
  const doc = this.getDocument(docId, { includeDeleted: true })
  const limit = Math.min(Math.max(Number(input.limit) || 50, 1), 200)
  return this._db.prepare(`${VERSION_SELECT} WHERE document_id = ? ORDER BY revision DESC, created_at DESC LIMIT ?`).all(docId, limit).map((row) => ({ ...toVersion(row), deleted_at: doc.deleted_at }))
}

function restoreVersion(id, versionId, expectedRevision) {
  const db = this._db, docId = str(id), vKey = str(versionId)
  if (!docId) throw docsError('缺少文书 id', 400)
  if (!vKey) throw docsError('缺少版本 id', 400)
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = this.getDocument(docId)
    if (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || existing.revision !== expectedRevision)) throw docsError('文书版本已变化，请重新列出版本后选择', 409)
    const ver = toVersion(db.prepare(`${VERSION_SELECT} WHERE id = ? AND document_id = ?`).get(vKey, docId))
    if (!ver) throw docsError(`版本不存在: ${vKey}`, 404)
    snapshotDocument(db, existing, `restore r${ver.revision}`)
    db.prepare('UPDATE documents SET title = ?, kind = ?, content = ?, attachment_path = ?, revision = ?, updated_at = ? WHERE id = ?')
      .run(ver.title || existing.title, ver.kind, ver.content, ver.attachment_path || '', existing.revision + 1, nowIso(), docId)
    const restored = getDocRow(db, docId)
    this.actions?.dispatch('document_saved', restored)
    db.exec('COMMIT')
    return restored
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

function documentFromRender(renderId, title = '', batch = '') {
  const render = this.getRender(renderId), ts = nowIso(), id = newDocsId('document')
  this._db.prepare(`INSERT INTO documents (id, title, kind, case_id, content, source, render_id, attachment_path,
    artifact_role, source_of, deliverable_batch, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, str(title) || render.title || '未命名文书', '', render.case_id, render.content, 'render', render.id, '', 'deliverable', `render:${render.id}`, str(batch), ts, ts,
  )
  const created = getDocRow(this._db, id)
  this.actions?.dispatch('document_imported', created)
  return created
}

function documentAttachment(id, options = {}) {
  const doc = this.getDocument(id), p = str(doc.attachment_path)
  if (!p) throw docsError(`文书没有附件: ${doc.id}`, 404)
  const target = resolve(p)
  if (!existsSync(target) || !statSync(target).isFile()) throw docsError(`附件不存在: ${p}`, 404)
  const limit = Math.min(Math.max(Number(options.maxBytes) || 262144, 1024), 1048576)
  const size = statSync(target).size, fd = openSync(target, 'r')
  let buf
  try { buf = Buffer.alloc(Math.min(size, limit)); buf = buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)) } finally { closeSync(fd) }
  return { document_id: doc.id, path: target, bytes: size, preview_bytes: buf.length, truncated: size > buf.length, text: buf.toString('utf8') }
}

function renameVersion(documentId, versionId, name) {
  const label = str(name); if (!label || label.length > 120) throw docsError('版本显示名须为 1 至 120 字', 400)
  this.getDocument(documentId)
  if (this._db.prepare('UPDATE doc_versions SET display_name=? WHERE id=? AND document_id=?').run(label, str(versionId), documentId).changes !== 1) throw docsError('此文书下没有该版本', 404)
  return { versionId, display_name: label }
}

function documentStats(ids) {
  const scoped = ids !== undefined, visible = "deleted_at = ''" + (scoped ? ' AND id IN (SELECT value FROM json_each(?))' : '')
  const args = scoped ? [JSON.stringify(ids)] : []
  const counts = this._db.prepare(`SELECT count(*) total, count(*) FILTER(WHERE date(created_at,'localtime')=date('now','localtime')) today FROM documents WHERE ${visible}`).get(...args)
  const groups = this._db.prepare(`SELECT kind,count(*) n FROM documents WHERE ${visible} GROUP BY kind ORDER BY kind`).all(...args)
  return { ...counts, byKind: Object.fromEntries(groups.map((r) => [r.kind, r.n])), pendingApproval: 'unavailable' }
}

function getDocAiSessionLink(documentId) {
  return this._db.prepare('SELECT document_id AS documentId, case_id AS caseId, thread_id AS threadId, last_turn_id AS lastTurnId, base_revision AS baseRevision, updated_at AS updatedAt FROM doc_ai_sessions WHERE document_id = ?').get(str(documentId))
}

function bindDocAiSession(input = {}) {
  const docId = str(input.documentId ?? input.document_id), tid = str(input.threadId ?? input.thread_id)
  if (!docId) throw docsError('缺少文书 id', 400)
  if (!tid) throw docsError('缺少线程 id（threadId）', 400)
  const doc = this.getDocument(docId, { includeDeleted: true })
  if (doc.deleted_at) throw docsErrorNamed(`文书已删除（回收站），拒绝绑定 AI 会话: ${docId}`, 409, 'document_deleted')
  const cid = str(input.caseId ?? input.case_id)
  if (cid && doc.case_id && cid !== doc.case_id) throw docsErrorNamed('案卷与文书归属不匹配，拒绝串案绑定', 403, 'case_mismatch')
  this._db.prepare(`INSERT INTO doc_ai_sessions (document_id, case_id, thread_id, last_turn_id, base_revision, updated_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(document_id) DO UPDATE SET case_id=excluded.case_id, thread_id=excluded.thread_id,
    last_turn_id=excluded.last_turn_id, base_revision=excluded.base_revision, updated_at=excluded.updated_at`)
    .run(doc.id, cid || doc.case_id || '', tid, str(input.lastTurnId ?? input.last_turn_id), doc.revision, nowIso())
  return { ok: true, link: this.getDocAiSessionLink(docId) }
}

function getDocAiSession(input = {}) {
  const docId = str(input.documentId ?? input.document_id); if (!docId) throw docsError('缺少文书 id', 400)
  const doc = this.getDocument(docId, { includeDeleted: true })
  if (doc.deleted_at) throw docsErrorNamed(`文书已删除（回收站），无 AI 会话可恢复: ${docId}`, 409, 'document_deleted')
  const cid = str(input.caseId ?? input.case_id)
  if (cid && doc.case_id && cid !== doc.case_id) throw docsErrorNamed('案卷与文书归属不匹配，拒绝串案恢复', 403, 'case_mismatch')
  const link = this.getDocAiSessionLink(docId)
  const docSummary = { id: doc.id, revision: doc.revision, case_id: doc.case_id, title: doc.title }
  if (!link) return { ok: true, linked: false, document: docSummary }
  const changed = Number(link.baseRevision) !== Number(doc.revision)
  return {
    ok: true, linked: true, link, resumable: !changed, document: docSummary,
    ...(changed ? { code: 'document_revision_changed', reason: '文档基准 revision 已变更：先核对当前版本再合并，不自动重跑。', currentRevision: doc.revision, baseRevision: link.baseRevision } : {}),
  }
}

export const DOCUMENT_METHODS = {
  listDocuments, getDocument, createDocument, updateDocument, deleteDocument, restoreDocument,
  purgeDocument, listVersions, restoreVersion, documentFromRender, documentAttachment,
  renameVersion, documentStats, bindDocAiSession, getDocAiSessionLink, getDocAiSession,
}
