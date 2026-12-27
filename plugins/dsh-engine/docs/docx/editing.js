// DOCX read, section projection, tracked-changes, patch preview, edit, decide, ack, digest backfill, and redact ops.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { resolveTrackedChange, extractTrackedChangeDetails, extractTrackedChangeIds, readDocxParagraphTexts } from '../upstream/mike/docx-tracked-changes.mjs'
import { applyDocxEdits } from '../upstream/mike/docx-edit-engine.mjs'
import { findPastListLabel } from '../upstream/ooxml-redline/list-label.js'
import { readComparisonParagraphs } from '../upstream/ooxml-redline/version-compare.js'
import { validateEnvelope } from '../editor-context.mjs'
import { cleanCopy } from '../docx-metadata.js'
import { extractDocxCitationStories } from '../index.js'
import { DOCX_MIME, MAX_BYTES } from '../shared/constants.js'
import { fail, nowIso } from '../shared/utils.js'
import { docFormatOfDocument, OFFICE_MIME, resolveDownloadFilename } from './container.js'

const patchIdOf = (documentId, expectedRevision, edits) =>
  'patch_' + createHash('sha256').update(JSON.stringify({ document_id: documentId, expected_revision: expectedRevision, edits })).digest('hex').slice(0, 32)

async function normalizeNumberedEdits(bytes, edits) {
  if (!bytes.includes(Buffer.from('word/numbering.xml')) || !edits.some(e => typeof e.find === 'string' && typeof e.replace === 'string' && !e.type)) return edits
  const paragraphs = (await readComparisonParagraphs(bytes)).map((p, i) => ({ id: String(i), text: p.text, autoNumberPrefix: p.number }))
  const search = text => paragraphs.filter(row => row.text.includes(text))
  return edits.map(edit => {
    if (edit.type || typeof edit.find !== 'string' || typeof edit.replace !== 'string') return edit
    const located = findPastListLabel(edit.find, edit.replace, search, id => paragraphs[Number(id)]?.text, { recorded: true })
    if (located.error) fail(located.error, 422)
    const adjusted = located.find !== edit.find || located.replace !== edit.replace
    if (adjusted && located.targets.length !== 1) fail('自动编号后的文字必须唯一定位到同一段落', 422)
    return adjusted ? { ...edit, find: located.find, replace: located.replace } : edit
  })
}

function validateEditsInput(edits) {
  edits.forEach((value, index) => {
    const where = `第${index + 1}条修改`
    if (!value || typeof value !== 'object') fail(`${where}无效`)
    if (value.type === 'insert_paragraph') {
      if (typeof value.anchor !== 'string' || !value.anchor.trim() || !['before', 'after'].includes(value.position) || typeof value.text !== 'string' || !value.text.trim()) fail(`${where} 需要 anchor、position（before/after）与 text`)
    } else if (value.type === 'delete_paragraph') {
      if (typeof value.anchor !== 'string' || !value.anchor.trim()) fail(`${where} 需要 anchor（引用要删除的段落原文）`)
    } else if (value.type === 'format') {
      if (typeof value.find !== 'string' || !value.find || !value.font || typeof value.font !== 'object') fail(`${where} 需要 find 与 font（family/size/bold/italic/underline 至少一项）`)
    } else if (typeof value.find !== 'string' || typeof value.replace !== 'string') {
      fail('每条修改都需要find/replace文本')
    }
  })
}

function projectSections({ db, extractDocxParagraphs }, documentId, revision, bytes, persist = true) {
  const paragraphs = extractDocxParagraphs(bytes), sections = []
  let current = null
  const close = endIndex => { if (current) { current.endParagraphIndex = endIndex; sections.push(current); current = null } }
  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i], text = String(p?.text ?? '')
    if (p?.type === 'heading' && text.trim()) {
      close(i - 1)
      current = { seq: sections.length, kind: 'heading', title: text.trim().slice(0, 200), level: Number(p.level) || 1, paragraphIndex: i, endParagraphIndex: i }
      continue
    }
    if (!current) current = { seq: sections.length, kind: 'body', title: '正文', level: 0, paragraphIndex: i, endParagraphIndex: i }
  }
  close(paragraphs.length - 1)
  const rows = sections.map(s => {
    const texts = paragraphs.slice(s.paragraphIndex, s.endParagraphIndex + 1).map(p => String(p?.text ?? ''))
    return { seq: s.seq, kind: s.kind, title: s.title, level: s.level, paragraphIndex: s.paragraphIndex, endParagraphIndex: s.endParagraphIndex, baseRevision: revision, quote: texts.find(v => v.trim()) ?? '', text: texts.join('\n'), anchor: { paragraphIndex: s.paragraphIndex, endParagraphIndex: s.endParagraphIndex, revision } }
  })
  if (persist) {
    db.prepare('DELETE FROM docx_sections WHERE document_id=?').run(documentId)
    const insert = db.prepare('INSERT INTO docx_sections (document_id, seq, kind, title, anchor_json) VALUES (?,?,?,?,?)')
    for (const row of rows) insert.run(documentId, row.seq, row.kind, row.title, JSON.stringify(row.anchor))
  }
  return rows
}

function buildEnvelopeLimitedRead(document, source, envelope, trackedChangeIds) {
  let checked
  try { checked = validateEnvelope(envelope, { expectedDocumentId: document.id, currentRevision: source.version }) }
  catch (error) { error.docsStatus = error?.code === 'editor_context_stale_selection' ? 409 : 400; throw error }
  if (checked.selected_text === null) throw Object.assign(new Error('封套未附选区，不能限定读取范围'), { code: 'editor_context_empty_selection', docsStatus: 400 })
  const fullText = source.paragraphs.map(v => String(v?.text ?? '')).join('\n'), points = Array.from(fullText)
  const { start, end } = checked.selection_range, slice = points.slice(start, end).join('')
  if (slice !== checked.selected_text) throw Object.assign(new Error('封套选区与当前文书版本内容不一致，拒绝返回错位范围'), { code: 'editor_context_selection_mismatch', docsStatus: 409 })
  const limitedParagraphs = []
  let offset = 0
  for (const p of source.paragraphs) {
    const text = String(p?.text ?? ''), len = Array.from(text).length, pStart = offset, pEnd = offset + len
    if (pEnd > start && pStart < end) limitedParagraphs.push({ ...p, text: Array.from(text).slice(Math.max(0, start - pStart), Math.min(len, end - pStart)).join('') })
    offset = pEnd + 1
  }
  return {
    document, documentId: document.id, revision: source.version, paragraphs: limitedParagraphs, text: slice,
    selected_text: slice, selection_range: checked.selection_range, selection_anchor: checked.selection_anchor,
    selectionLimited: true, trackedChangeIds, editableCoordinates: [slice],
    editScope: '封套选区限定读取：仅返回选区范围文本；接受改写仍走 docx_edit 的 expected_revision 与既有修订审阅',
  }
}

function createRedactDeps({ docs, documentOf, assertDocxFormat, readBytes, writeBlob, transaction, plainTextFor, event }) {
  return {
    async readRevision(input) {
      const document = documentOf(input.docId ?? input.documentId)
      assertDocxFormat(document, 'docx_redact')
      const current = document.revision
      const expected = input.expectedRevision === undefined || input.expectedRevision === null || input.expectedRevision === ''
        ? (input.revision === undefined || input.revision === null || input.revision === '' ? current : Number(input.revision)) : Number(input.expectedRevision)
      if (!Number.isSafeInteger(expected) || expected !== current) fail('文书已有新版本，请重新读取后再生成脱敏副本', 409)
      const revision = input.revision === undefined || input.revision === null || input.revision === '' ? current : Number(input.revision)
      if (!Number.isSafeInteger(revision) || revision < 1) fail('脱敏源版本无效')
      if (revision !== current) fail('脱敏只能基于当前版本生成副本，请重新读取当前版本', 409)
      return { bytes: readBytes(document, revision), revision, documentId: document.id, title: document.title, caseId: document.case_id || '' }
    },
    async registerCopy({ bytes, source }) {
      const path = writeBlob(bytes, '.docx')
      try {
        return transaction(() => {
          const stem = String(source.title || '文书').replace(/\.docx$/i, '')
          const document = docs.createDocument({ title: `${stem}（脱敏副本）.docx`, content: plainTextFor(bytes, 'docx'), attachment_path: path, case_id: source.caseId || '', kind: '其他', artifact_role: 'deliverable', source_of: `redact:${source.documentId}@r${source.revision}` })
          event(document, 0, { status: 'imported', author: '脱敏副本', reason: `redact:${source.documentId}@r${source.revision}` })
          return { documentId: document.id, revision: document.revision, title: document.title }
        })
      } catch (error) { try { unlinkSync(path) } catch {} throw error }
    },
  }
}

async function doEdit({ documentOf, assertDocxFormat, docLock, original, save }, input, exec = {}) {
  const entry = documentOf(input.document_id)
  assertDocxFormat(entry, 'docx_edit')
  return docLock.run(entry.id, async () => {
    const document = documentOf(input.document_id)
    assertDocxFormat(document, 'docx_edit')
    if (document.revision !== input.expected_revision) fail('文书已有新版本，请先docx_read再修改', 409)
    if (!Array.isArray(input.edits) || !input.edits.length || input.edits.length > 100) fail('请提供1至100条定向修改')
    if (input.patchId !== undefined && input.patchId !== patchIdOf(document.id, input.expected_revision, input.edits)) {
      fail('补丁预览与执行内容不一致：请按批准时的原始修改重新执行', 409)
    }
    validateEditsInput(input.edits)
    const bytes = original(document, undefined, exec).bytes
    const result = await applyDocxEdits(bytes, await normalizeNumberedEdits(bytes, input.edits), { author: input.author || 'Juscite Agent' })
    if (exec.signal?.aborted) return { ok: true, document, revision: document.revision, status: 'cancelled', changes: [], errors: [] }
    if (!result.changes.length) return { ok: true, document, revision: document.revision, status: 'not_applied', changes: [], errors: result.errors }
    const paraOfWId = new Map((await extractTrackedChangeDetails(result.bytes)).map(row => [String(row.id), row.paragraphIndex]))
    const saved = save({
      documentId: document.id, expectedRevision: input.expected_revision, contentBase64: result.bytes.toString('base64'), note: 'Agent定向修订',
      changes: result.changes.map(c => ({
        before: c.deletedText, after: c.insertedText, author: input.author || 'Juscite Agent', status: 'applied',
        changeIds: Array.isArray(c.wIds) && c.wIds.length ? c.wIds : [c.delId, c.insId].filter(Boolean),
        contextBefore: c.contextBefore, contextAfter: c.contextAfter,
        paragraphIndex: c.paragraphIndex ?? (Array.isArray(c.wIds) ? c.wIds.map(id => paraOfWId.get(String(id))).find(v => v !== undefined) : undefined) ?? null,
        reason: c.reason, callId: exec.callId, turnId: exec.turnId,
      })),
    }, exec)
    return { ...saved, status: result.errors.length ? 'partial' : 'applied', changes: result.changes, errors: result.errors }
  })
}

function doSectionTarget(env, input = {}) {
  const { db, extractDocxParagraphs, documentOf, readBytes } = env
  const document = documentOf(input.documentId ?? input.document_id), seq = Number(input.seq)
  if (!Number.isSafeInteger(seq) || seq < 0) fail('需要有效的段序号（seq）')
  if (input.expectedRevision !== undefined && Number(input.expectedRevision) !== document.revision) fail('分段基线已过期：文书已有新版本，请重新读取分段后再定位或应用', 409)
  const bytes = readBytes(document)
  let rows = db.prepare('SELECT * FROM docx_sections WHERE document_id=? ORDER BY seq').all(document.id).map(r => ({ seq: r.seq, kind: r.kind, title: r.title, ...JSON.parse(r.anchor_json || '{}') }))
  if (!rows.length || rows.some(r => r.revision !== document.revision)) rows = projectSections(env, document.id, document.revision, bytes)
  const found = rows.find(r => r.seq === seq)
  if (!found) fail('分段序号不存在，请重新读取分段投影', 404)
  const slice = extractDocxParagraphs(bytes).slice(found.paragraphIndex, found.endParagraphIndex + 1)
  const bodyOffset = slice.findIndex(p => p?.type !== 'heading' && String(p?.text ?? '').trim()), quoteOffset = bodyOffset >= 0 ? bodyOffset : 0
  return {
    ok: true, documentId: document.id, revision: document.revision, seq: found.seq, kind: found.kind, title: found.title, baseRevision: document.revision,
    anchor: { paragraphIndex: found.paragraphIndex, endParagraphIndex: found.endParagraphIndex, revision: document.revision },
    quote: String(slice[quoteOffset]?.text ?? ''), text: slice.map(p => String(p?.text ?? '')).join('\n'),
    target: { documentId: document.id, revision: document.revision, paragraphIndex: found.paragraphIndex + quoteOffset, sectionParagraphIndex: found.paragraphIndex, expectedRevision: document.revision, mode: 'docx_edit', note: '改章节走原件目标（docx_edit find/context），不做 Markdown 替换' },
  }
}

async function doRead({ documentOf, assertDocxFormat, original, turnOriginals }, input, exec = {}) {
  const document = documentOf(input.document_id ?? input.documentId)
  assertDocxFormat(document, 'docx_read')
  const source = original(document, input.revision, exec)
  source.scope ??= Promise.all([extractTrackedChangeIds(source.bytes), readDocxParagraphTexts(source.bytes)])
  let trackedChangeIds, editableCoordinates
  try { [trackedChangeIds, editableCoordinates] = await source.scope } catch (error) {
    const originals = turnOriginals.get(exec.turnSignal)
    if (originals?.get(document.id) === source) originals.delete(document.id)
    throw error
  }
  if (input.envelope !== undefined && input.envelope !== null) return buildEnvelopeLimitedRead(document, source, input.envelope, trackedChangeIds)
  return {
    document, documentId: document.id, revision: source.version, paragraphs: source.paragraphs,
    text: source.paragraphs.map(v => v.text).join('\n'), trackedChangeIds, editableCoordinates,
    ...(input.citation_stories === '1' ? { stories: extractDocxCitationStories(source.bytes) } : {}),
    editScope: '原件正文及表格中的段落（含替换、整段插入/删除与字体修改，皆写原生修订）；应用编辑器提供版式和其他受支持对象编辑；超链接、域、图片等对象不可定向写——此类内容照常读取，写入会逐项具名拒绝，不删读到的内容冒充已齐',
  }
}

async function doPreparePatch({ documentOf, assertDocxFormat, readBytes }, input) {
  const document = documentOf(input.document_id)
  assertDocxFormat(document, 'docx_edit')
  if (document.revision !== input.expected_revision) fail('文书已有新版本，请先docx_read再修改', 409)
  if (!Array.isArray(input.edits) || !input.edits.length || input.edits.length > 100) fail('请提供1至100条定向修改')
  const bytes = readBytes(document)
  const result = await applyDocxEdits(bytes, await normalizeNumberedEdits(bytes, input.edits), { author: input.author || 'Juscite Agent' })
  const fidelity = result.replay ? 'exact' : 'content_only'
  const paraOfWId = new Map((await extractTrackedChangeDetails(result.bytes)).map(r => [String(r.id), r.paragraphIndex]))
  const items = result.changes.map(c => ({ index: c.index, op: c.op, before: c.deletedText, after: c.insertedText, fidelity, wIds: c.wIds, reason: c.reason, paragraphIndex: c.paragraphIndex ?? (Array.isArray(c.wIds) ? c.wIds.map(id => paraOfWId.get(String(id))).find(v => v !== undefined) : undefined) ?? null }))
  return { ok: true, patchId: patchIdOf(document.id, input.expected_revision, input.edits), documentId: document.id, baseRevision: input.expected_revision, author: input.author || 'Juscite Agent', items, errors: result.errors }
}

async function doDecide({ documentOf, assertDocxFormat, readBytes, save }, input) {
  const document = documentOf(input.document_id)
  assertDocxFormat(document, 'docx_decide')
  if (document.revision !== input.expected_revision) fail('文书已有新版本，请重新读取修订', 409)
  if (!['accept', 'reject'].includes(input.action) || !Array.isArray(input.change_ids) || !input.change_ids.length) fail('需要修订编号及accept/reject动作')
  let bytes = readBytes(document)
  for (const id of input.change_ids) {
    const result = await resolveTrackedChange(bytes, [String(id)], input.action)
    if (!result.found) fail('修订已不存在，请重新读取后核对', 409)
    bytes = result.bytes
  }
  return save({ documentId: document.id, expectedRevision: input.expected_revision, contentBase64: bytes.toString('base64'), note: input.action === 'accept' ? '接受修订' : '拒绝修订', boundDecision: { ids: input.change_ids, action: input.action }, changes: [{ status: input.action === 'accept' ? 'accepted' : 'rejected', author: '用户', changeIds: input.change_ids, reason: input.action === 'accept' ? '接受修订' : '拒绝修订' }] })
}

function doAck({ db, documentOf, event }, input) {
  const document = documentOf(input.documentId)
  if (!['pending', 'applied', 'accepted', 'rejected'].includes(input.status)) fail('修改状态无效')
  if (input.revision !== document.revision) fail('文书已有新版本，请重新核对修订状态', 409)
  const row = db.prepare('SELECT * FROM docx_changes WHERE document_id=? AND seq=?').get(document.id, Number(input.id))
  if (!row) fail('修改记录不存在', 404)
  db.prepare('UPDATE docx_changes SET status=?,change_ids=? WHERE seq=?').run(input.status, JSON.stringify(input.changeIds || JSON.parse(row.change_ids)), row.seq)
  const decisionSeq = event(document, row.base_revision, { author: input.author || '用户', status: 'decision', reason: `ack:${row.status}→${input.status}`, changeIds: JSON.parse(row.change_ids || '[]').map(String) })
  return { ok: true, document, revision: document.revision, decisionEvent: decisionSeq }
}

function doBackfillContentDigest(db) {
  const rows = db.prepare("SELECT id, attachment_path FROM doc_versions WHERE attachment_path <> ''").all(), migratedAt = nowIso()
  let digested = 0, missing = 0
  for (const row of rows) {
    let bytes = null
    try { bytes = existsSync(row.attachment_path) ? readFileSync(row.attachment_path) : null } catch { bytes = null }
    if (!bytes || !bytes.length || bytes.length > MAX_BYTES) { missing += 1; continue }
    db.prepare('UPDATE doc_versions SET content_sha256=?, migrated_at=? WHERE id=?').run(createHash('sha256').update(bytes).digest('hex'), migratedAt, row.id)
    digested += 1
  }
  return { ok: true, scanned: rows.length, digested, missing, migrated_at: migratedAt }
}

export function createDocxReadEditOps(env) {
  const { db, documentOf, assertDocxFormat, readBytes, writeBlob, recordRendition } = env
  const redactDeps = createRedactDeps(env)
  return {
    redactPreview: (input = {}) => cleanCopy({ ...(input ?? {}), preview: true }, redactDeps),
    redactApply: (input = {}) => cleanCopy({ ...(input ?? {}), preview: false }, redactDeps),
    sections(input = {}) {
      const document = documentOf(input.documentId ?? input.document_id)
      assertDocxFormat(document, 'docx_sections')
      const revision = input.revision === undefined || input.revision === null || input.revision === '' ? document.revision : Number(input.revision)
      if (!Number.isSafeInteger(revision) || revision < 1) fail('分段投影版本无效')
      const rows = projectSections(env, document.id, revision, readBytes(document, revision), revision === document.revision)
      return { ok: true, documentId: document.id, document_id: document.id, revision, baseRevision: revision, contentComplete: true, note: '分段为原件段落投影（anchor=段落 index+revision）；原件 DOCX 仍为 canonical，不转 Markdown 主稿', sections: rows.map(r => ({ ...r, anchor: { ...r.anchor, revision } })) }
    },
    sectionTarget: (input = {}) => doSectionTarget(env, input),
    open(input) {
      const document = documentOf(input.documentId), revision = input.revision === undefined ? document.revision : Number(input.revision)
      const bytes = readBytes(document, input.revision), format = docFormatOfDocument(document)
      const versionTitle = revision !== document.revision ? (db.prepare('SELECT title FROM doc_versions WHERE document_id=? AND revision=? ORDER BY created_at DESC LIMIT 1').get(document.id, revision)?.title ?? '') : ''
      return { ok: true, document, documentId: document.id, revision, contentBase64: bytes.toString('base64'), mimeType: OFFICE_MIME[format] || DOCX_MIME, format, filename: resolveDownloadFilename({ ...document, title: versionTitle || document.title }, revision) }
    },
    derivative(documentId, revision, bytes) {
      if (documentOf(documentId).revision !== revision) fail('文书版本已更新', 409)
      const pdfPath = writeBlob(bytes, '.pdf')
      try { return recordRendition({ documentId, revision, kind: 'pdf-lo', pdfPath, status: 'ok', engine: 'libreoffice' }) }
      catch (error) { unlinkSync(pdfPath); throw error }
    },
    async trackedChanges(input) {
      const document = documentOf(input.document_id ?? input.documentId)
      assertDocxFormat(document, 'docx_tracked_changes')
      const kinds = String(input.kinds || '').split(',').filter(k => ['ins', 'del'].includes(k))
      const items = await extractTrackedChangeDetails(readBytes(document, input.revision), { author: input.author || undefined, kinds: kinds.length ? kinds : undefined })
      return { ok: true, document_id: document.id, revision: document.revision, scope: 'word/document.xml（页眉/页脚修订不在 body 枚举内）', items }
    },
    read: (input, exec) => doRead(env, input, exec),
    changes(input) {
      const document = documentOf(input.documentId), after = Number(input.after || 0)
      if (!Number.isSafeInteger(after) || after < 0) fail('修改游标无效')
      const rows = db.prepare('SELECT * FROM docx_changes WHERE document_id=? AND seq>? ORDER BY seq LIMIT 200').all(document.id, after)
      return { ok: true, revision: document.revision, items: rows.map(r => ({ id: String(r.seq), document_id: r.document_id, base_revision: r.base_revision, revision: r.revision, before: r.before_text, after: r.after_text, author: r.author, status: r.status, changeIds: JSON.parse(r.change_ids), reason: r.reason, callId: r.call_id, turnId: r.turn_id, contextBefore: r.context_before, contextAfter: r.context_after, paragraphIndex: r.paragraph_index, created_at: r.created_at })), cursor: rows.at(-1)?.seq || after }
    },
    ack: input => doAck(env, input),
    backfillContentDigest: () => doBackfillContentDigest(db),
    preparePatch: input => doPreparePatch(env, input),
    edit: (input, exec) => doEdit(env, input, exec),
    decide: input => doDecide(env, input),
  }
}
