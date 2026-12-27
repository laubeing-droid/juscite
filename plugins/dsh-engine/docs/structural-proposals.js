/** Structural revision proposals (paragraph insert / table row insert+delete / paragraph spacing). */
import { randomUUID } from 'node:crypto'
import { fail, nowIso } from './shared/utils.js'
import {
  authorDocxTableRowDeletionReview, authorDocxTableRowReview, authorExactParagraphSpacingReview,
  authorParagraphInsertionReview, docxTableRowDeletionTargets, docxTableRowInsertionTargets,
  inspectExactParagraphSpacing, paragraphInsertionTargets, resolveDocxTableRowDeletionReview,
  resolveDocxTableRowReview, resolveExactParagraphSpacingReview, resolveParagraphInsertionReview,
  validateDocxRowReviewReason,
} from './upstream/ooxml-redline/structural-leaf.mjs'

const SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS docx_structural_proposals(id TEXT PRIMARY KEY,document_id TEXT NOT NULL,base_revision INTEGER NOT NULL,kind TEXT NOT NULL,operation_json TEXT NOT NULL,view_json TEXT NOT NULL,reason TEXT NOT NULL,author TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'prepared',applied_revision INTEGER,tracked_attachment_path TEXT NOT NULL DEFAULT '',change_event_id TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_docx_structural_proposals_document ON docx_structural_proposals(document_id,status);`

const KINDS = ['paragraph_insert', 'table_row_insert', 'table_row_delete', 'paragraph_spacing_after']
const NATIVE_SPACING_REASONS = ['unresolved_spacing', 'unsupported_empty_properties']

const KIND_FACES = {
  paragraph_insert: { targets: paragraphInsertionTargets, author: authorParagraphInsertionReview, resolve: resolveParagraphInsertionReview },
  table_row_insert: { targets: docxTableRowInsertionTargets, author: authorDocxTableRowReview, resolve: resolveDocxTableRowReview },
  table_row_delete: { targets: docxTableRowDeletionTargets, author: authorDocxTableRowDeletionReview, resolve: resolveDocxTableRowDeletionReview },
  paragraph_spacing_after: { author: authorExactParagraphSpacingReview, resolve: resolveExactParagraphSpacingReview },
}

const proposalJson = (row) => row && {
  id: row.id, documentId: row.document_id, baseRevision: row.base_revision, kind: row.kind,
  operation: JSON.parse(row.operation_json), view: JSON.parse(row.view_json),
  reason: row.reason, author: row.author, status: row.status, appliedRevision: row.applied_revision,
  trackedAttachmentPath: row.tracked_attachment_path, changeEventId: row.change_event_id,
  createdAt: row.created_at, updatedAt: row.updated_at,
}

const rowById = (db, id) => db.prepare('SELECT * FROM docx_structural_proposals WHERE id=?').get(String(id || ''))

function setStatus(db, id, fields) {
  const sets = ['updated_at=?'], values = [nowIso()]
  for (const [col, val] of fields) { sets.push(`${col}=?`); values.push(val) }
  values.push(String(id))
  db.prepare(`UPDATE docx_structural_proposals SET ${sets.join(',')} WHERE id=?`).run(...values)
}

function activeDoc(docs, id) {
  const value = docs.getDocument(String(id || ''))
  if (!value) fail('文书不存在', 404)
  if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
  return value
}

function openBytes(docx, documentId, revision) {
  const opened = docx.open({ documentId, revision })
  return { document: opened.document, revision: opened.revision, bytes: Buffer.from(opened.contentBase64, 'base64') }
}

function spacingPointsOf(req) {
  if (req.spacingAfterPoints !== undefined) {
    const pts = Number(req.spacingAfterPoints)
    if (!Number.isFinite(pts) || pts < 0 || pts > 48 || !Number.isInteger(pts * 20)) fail('spacingAfterPoints 需为 0–48 的半点整数（0..48）')
    return pts
  }
  if (req.spacingAfterTwips !== undefined || req.after_direct_after_twips !== undefined) {
    const twips = Number(req.spacingAfterTwips ?? req.after_direct_after_twips)
    if (!Number.isFinite(twips)) fail('spacingAfterTwips 需为数字')
    const pts = twips / 20
    if (!Number.isInteger(pts) || pts < 0 || pts > 48) fail('twips 换算后需为 0–48 的整数半点值')
    return pts
  }
  fail('缺少 spacingAfterPoints（或 spacingAfterTwips）字段')
}

async function buildSpacingDraft(input, req, bytes, baseRevision, author, reason) {
  const spacingPoints = spacingPointsOf(req)
  const packet = await inspectExactParagraphSpacing(bytes, String(input.query ?? req.paragraphText ?? ''))
  const match = packet.matches.find((r) => r.paragraphHandle === req.paragraphHandle) ?? (packet.matches.length === 1 ? packet.matches[0] : undefined)
  if (!match) fail('未找到匹配的段距目标（paragraphHandle 不在当前匹配里）')
  const operation = { sourceSha256: packet.sourceSha256, paragraphHandle: match.paragraphHandle, paragraphText: match.text, tableContext: match.tableContext, spacingAfterPoints: spacingPoints, author }
  const targetMeta = { paragraphHandle: match.paragraphHandle, text: match.text, scope: match.scope, tableContext: match.tableContext, directAfter: match.directAfter }
  if (match.eligibility?.eligible === false) {
    if (!NATIVE_SPACING_REASONS.includes(match.eligibility.reason)) fail(`该段距目标不受支持（${match.eligibility.reason}），已具名拒绝，不假 ok`)
    operation.nativeOperation = {
      operation: 'paragraph_spacing',
      payload: { documentId: String(input.documentId), baseRevision, target: { paragraphHandle: match.paragraphHandle, text: match.text, scope: match.scope }, afterTwips: spacingPoints * 20, afterAutoSpacing: false },
    }
    return { operation, view: { target: targetMeta, eligibility: match.eligibility } }
  }
  const previewed = await authorExactParagraphSpacingReview(bytes, operation, reason)
  return { operation, view: { target: targetMeta, commentId: previewed.commentId, physicalRevisionId: previewed.physicalRevisionId, beforeDirect: previewed.beforeDirect, afterDirect: previewed.afterDirect, revisions: previewed.revisions } }
}

async function buildStandardDraft(kind, req, bytes, author, reason) {
  const face = KIND_FACES[kind]
  if (kind === 'table_row_delete' && req.cells !== undefined) fail('table_row_delete 不接受 cells 字段（原行完整空格另存于 view 供核对）')
  const packet = await face.targets(bytes)
  const targetView = packet.targets.find((r) => r.target_handle === req.target_handle)
  if (!targetView) fail('目标句柄不存在或已不受支持（请重新读取结构目标）')
  const operation = kind === 'paragraph_insert'
    ? { source_sha256: packet.source_sha256, target_handle: req.target_handle, position: req.position, text: req.text, author }
    : kind === 'table_row_insert'
      ? { source_sha256: packet.source_sha256, target_handle: req.target_handle, position: req.position, cells: req.cells, runs: req.runs, author }
      : { source_sha256: packet.source_sha256, target_handle: req.target_handle, author }
  const previewed = await face.author(bytes, operation, reason)
  return { operation, view: { target: targetView, commentId: previewed.commentId, revisions: previewed.revisions } }
}

async function prepareProposal(db, docs, docx, input, exec = {}) {
  const kind = String(input.kind || ''), baseRevision = Number(input.baseRevision)
  if (!KINDS.includes(kind)) fail(`不支持的结构提案类型：${kind || '（空）'}`)
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('结构提案需要有效的基准版本 baseRevision')
  const reason = validateDocxRowReviewReason(String(input.reason ?? '')), author = String(input.author ?? '').trim()
  if (!author || author.length > 100) fail('结构提案需要 1–100 字的作者身份（当前真实 Agent/律师）')
  const req = input.engineRequest && typeof input.engineRequest === 'object' ? input.engineRequest : {}
  if (req.author !== undefined && String(req.author).trim() !== author) fail('engineRequest.author 与提案作者不一致')
  const { bytes } = openBytes(docx, input.documentId, baseRevision)
  const doc = activeDoc(docs, input.documentId)
  if (doc.revision !== baseRevision) fail(`文书已是版本 ${doc.revision}，基准版本 ${baseRevision} 已过期`, 409)
  const { operation, view } = kind === 'paragraph_spacing_after'
    ? await buildSpacingDraft(input, req, bytes, baseRevision, author, reason)
    : await buildStandardDraft(kind, req, bytes, author, reason)
  if (exec.signal?.aborted) fail('结构提案准备已取消', 499)
  const id = randomUUID(), ts = nowIso(), documentId = String(input.documentId)
  db.exec('SAVEPOINT structural_prepare')
  try {
    const now = activeDoc(docs, input.documentId)
    if (now.revision !== baseRevision) fail(`文书已升到版本 ${now.revision}，基准版本 ${baseRevision} 已过期（提案作 stale）`, 409)
    for (const r of db.prepare("SELECT id,base_revision FROM docx_structural_proposals WHERE document_id=? AND status='prepared'").all(documentId)) {
      if (Number(r.base_revision) < now.revision) setStatus(db, r.id, [['status', 'stale']])
    }
    if (db.prepare("SELECT id FROM docx_structural_proposals WHERE document_id=? AND status='prepared'").get(documentId)) fail('同一文书已有待定的结构提案，请先应用或拒绝', 409)
    db.prepare(`INSERT INTO docx_structural_proposals (id,document_id,base_revision,kind,operation_json,view_json,reason,author,status,applied_revision,tracked_attachment_path,change_event_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'prepared',NULL,'','',?,?)`)
      .run(id, documentId, baseRevision, kind, JSON.stringify(operation), JSON.stringify(view), reason, author, ts, ts)
    db.exec('RELEASE structural_prepare')
  } catch (err) { db.exec('ROLLBACK TO structural_prepare'); db.exec('RELEASE structural_prepare'); throw err }
  return { ok: true, proposal: proposalJson(rowById(db, id)) }
}

async function applyProposal(db, docs, docx, input, exec = {}) {
  const row = rowById(db, input.proposalId)
  if (!row) fail('结构提案不存在', 404)
  if (['applied', 'accepted', 'rejected'].includes(row.status)) {
    return { ok: true, status: 'applied', proposalId: row.id, revision: row.applied_revision, documentId: row.document_id, kind: row.kind, changeEventId: row.change_event_id }
  }
  if (row.status === 'stale') fail('结构提案已过期（文书已升版），请重新准备', 409)
  const expectedRevision = Number(input.expectedRevision)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('应用结构提案需要读取时的文书版本')
  const doc = activeDoc(docs, row.document_id)
  if (doc.revision !== row.base_revision) {
    if (row.status === 'prepared') setStatus(db, row.id, [['status', 'stale']])
    fail(`文书已是版本 ${doc.revision}，提案基准版本 ${row.base_revision} 已过期`, 409)
  }
  if (expectedRevision !== row.base_revision) fail('expectedRevision 与提案基准版本不一致', 409)
  const op = JSON.parse(row.operation_json)
  if (op.nativeOperation) return { ok: true, status: 'native_operation', proposalId: row.id, documentId: row.document_id, kind: row.kind, native: op.nativeOperation }
  const face = KIND_FACES[row.kind]
  if (!face) fail(`结构提案类型无法应用：${row.kind}`)
  const { bytes: source } = openBytes(docx, row.document_id, row.base_revision)
  const artifact = Buffer.from((await face.author(source, op, row.reason)).bytes)
  if (exec.signal?.aborted) fail('结构提案应用已取消（未写入任何内容）', 499)
  const view = JSON.parse(row.view_json), tv = view.target || {}
  const saved = docx.save({
    documentId: row.document_id, expectedRevision: row.base_revision, contentBase64: artifact.toString('base64'), note: '结构提案应用',
    changes: [{
      author: row.author, status: 'applied', reason: row.reason, before: tv.previous_paragraph ?? '', after: tv.next_paragraph ?? '',
      changeIds: (view.revisions ?? []).map((e) => e.id), contextBefore: tv.previous_paragraph ?? '', contextAfter: tv.next_paragraph ?? '',
      paragraphIndex: Number.isSafeInteger(tv.ordinal) ? tv.ordinal : Number.isSafeInteger(tv.body_paragraph_number) ? tv.body_paragraph_number - 1 : undefined, callId: exec.callId,
    }],
  }, exec)
  if (activeDoc(docs, row.document_id).revision !== saved.revision) fail('结构提案应用后版本校验失败', 409)
  setStatus(db, row.id, [['status', 'applied'], ['applied_revision', String(saved.revision)], ['change_event_id', String(saved.changeIds?.[0] || '')]])
  return { ok: true, status: 'applied', proposalId: row.id, revision: saved.revision, documentId: row.document_id, kind: row.kind, changeIds: saved.changeIds }
}

async function decideProposal(db, docs, docx, input, exec = {}) {
  const row = rowById(db, input.proposalId)
  if (!row) fail('结构提案不存在', 404)
  const action = String(input.action || '')
  if (!['accept', 'reject'].includes(action)) fail('需要 accept 或 reject 动作')
  if (['accepted', 'rejected'].includes(row.status)) {
    return { ok: true, status: row.status, proposalId: row.id, revision: row.applied_revision, documentId: row.document_id, kind: row.kind, changeEventId: row.change_event_id }
  }
  if (row.status !== 'applied') fail('结构提案尚未应用（先 structural-apply 再决定）', 409)
  const appliedRev = Number(row.applied_revision), expectedRev = Number(input.expectedRevision)
  if (!Number.isSafeInteger(expectedRev) || expectedRev !== appliedRev) fail('expectedRevision 与提案应用版本不一致', 409)
  if (activeDoc(docs, row.document_id).revision !== appliedRev) fail('文书已有别的写入，决定被拒以保护提案卡（请刷新后重试）', 409)
  const face = KIND_FACES[row.kind]
  if (!face) fail(`结构提案类型无法决定：${row.kind}`)
  const { bytes: source } = openBytes(docx, row.document_id, row.base_revision)
  const { bytes: artifact } = openBytes(docx, row.document_id, appliedRev)
  const resolved = Buffer.from(await face.resolve(source, artifact, JSON.parse(row.operation_json), row.reason, action))
  if (exec.signal?.aborted) fail('结构提案决定已取消（未写入任何内容）', 499)
  const view = JSON.parse(row.view_json), nextStatus = action === 'accept' ? 'accepted' : 'rejected'
  const saved = docx.save({
    documentId: row.document_id, expectedRevision: appliedRev, contentBase64: resolved.toString('base64'),
    note: action === 'accept' ? '接受结构提案' : '拒绝结构提案',
    changes: [{ author: row.author, status: nextStatus, reason: row.reason, changeIds: (view.revisions ?? []).map((e) => e.id), paragraphIndex: Number.isSafeInteger(view.target?.ordinal) ? view.target.ordinal : undefined, callId: exec.callId }],
  }, exec)
  if (activeDoc(docs, row.document_id).revision !== saved.revision) fail('结构提案决定后版本校验失败', 409)
  setStatus(db, row.id, [['status', nextStatus], ['applied_revision', String(saved.revision)], ['change_event_id', String(saved.changeIds?.[0] || row.change_event_id || '')]])
  return { ok: true, status: nextStatus, proposalId: row.id, revision: saved.revision, documentId: row.document_id, kind: row.kind, changeIds: saved.changeIds }
}

export function createStructuralProposalService({ db, docs, docx }) {
  db.exec(SCHEMA_SQL)
  return {
    async targets(input) {
      const kind = String(input.kind || '')
      if (!KINDS.includes(kind)) fail(`不支持的结构目标类型：${kind || '（空）'}（paragraph_insert|table_row_insert|table_row_delete|paragraph_spacing_after）`)
      const { revision, bytes } = openBytes(docx, input.documentId, input.revision === undefined ? undefined : Number(input.revision))
      if (kind === 'paragraph_spacing_after') {
        const packet = await inspectExactParagraphSpacing(bytes, String(input.query ?? input.exactText ?? ''))
        return { ok: true, documentId: String(input.documentId), revision, kind, sourceSha256: packet.sourceSha256, matches: packet.matches }
      }
      const packet = await KIND_FACES[kind].targets(bytes)
      return { ok: true, documentId: String(input.documentId), revision, kind, sourceSha256: packet.source_sha256, source_sha256: packet.source_sha256, targets: packet.targets }
    },
    prepare: (input, exec) => prepareProposal(db, docs, docx, input, exec),
    apply: (input, exec) => applyProposal(db, docs, docx, input, exec),
    decide: (input, exec) => decideProposal(db, docs, docx, input, exec),
    list(input) {
      const doc = activeDoc(docs, input.documentId)
      const rows = db.prepare('SELECT * FROM docx_structural_proposals WHERE document_id=? ORDER BY updated_at DESC LIMIT 200').all(doc.id)
      return { ok: true, documentId: doc.id, revision: doc.revision, items: rows.map(proposalJson) }
    },
  }
}
