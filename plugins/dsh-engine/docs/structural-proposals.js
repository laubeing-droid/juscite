/** Structural revision proposals (paragraph insert / table row insert+delete /
 * paragraph spacing) on top of the existing docs CAS version store.
 * Proposal metadata lives beside the original files in the same docs database;
 * it is never a second body store. Authoring/verify/resolve run the original
 * structural-leaf closures on real bytes; Juscite keeps documentId/baseRevision
 * identity (never the source service's integer ids). */
import { randomUUID } from 'node:crypto'
import {
  paragraphInsertionTargets, authorParagraphInsertionReview, resolveParagraphInsertionReview,
  docxTableRowInsertionTargets, authorDocxTableRowReview, resolveDocxTableRowReview,
  docxTableRowDeletionTargets, authorDocxTableRowDeletionReview, resolveDocxTableRowDeletionReview,
  inspectExactParagraphSpacing, authorExactParagraphSpacingReview, resolveExactParagraphSpacingReview,
  validateDocxRowReviewReason,
} from './upstream/ooxml-redline/structural-leaf.mjs'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

// Fixed contract (DOCS-STRUCTURAL-PROPOSAL-01): proposal metadata table in the
// same docs database. docx_changes stays the existing append-only event log.
const SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS docx_structural_proposals(id TEXT PRIMARY KEY,document_id TEXT NOT NULL,base_revision INTEGER NOT NULL,kind TEXT NOT NULL,operation_json TEXT NOT NULL,view_json TEXT NOT NULL,reason TEXT NOT NULL,author TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'prepared',applied_revision INTEGER,tracked_attachment_path TEXT NOT NULL DEFAULT '',change_event_id TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_docx_structural_proposals_document ON docx_structural_proposals(document_id,status);`

const KINDS = ['paragraph_insert', 'table_row_insert', 'table_row_delete', 'paragraph_spacing_after']
// Native typed branch routing (fixed contract ordinary_word_spacing): the safe
// spacing closure refuses grid/stylesWithEffects and empty properties with these
// reasons; the proposal then routes to the client's OnlyOffice typed bridge
// (ApiParagraph.SetSpacingAfter) instead of any rewritten OOXML layout here.
const NATIVE_SPACING_REASONS = ['unresolved_spacing', 'unsupported_empty_properties']

const rowOf = db => id => db.prepare('SELECT * FROM docx_structural_proposals WHERE id=?').get(String(id || ''))

export function createStructuralProposalService({ db, docs, docx }) {
  db.exec(SCHEMA_SQL)
  const rowById = rowOf(db)
  const proposalJson = row => row && {
    id: row.id, documentId: row.document_id, baseRevision: row.base_revision, kind: row.kind,
    operation: JSON.parse(row.operation_json), view: JSON.parse(row.view_json),
    reason: row.reason, author: row.author, status: row.status, appliedRevision: row.applied_revision,
    trackedAttachmentPath: row.tracked_attachment_path, changeEventId: row.change_event_id,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }
  const insert = proposal => db.prepare(`INSERT INTO docx_structural_proposals
    (id,document_id,base_revision,kind,operation_json,view_json,reason,author,status,applied_revision,tracked_attachment_path,change_event_id,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(proposal.id, proposal.documentId, proposal.baseRevision, proposal.kind, JSON.stringify(proposal.operation),
        JSON.stringify(proposal.view), proposal.reason, proposal.author, proposal.status,
        proposal.appliedRevision ?? null, proposal.trackedAttachmentPath || '', proposal.changeEventId || '',
        proposal.createdAt, proposal.createdAt)
  const setStatus = (id, fields) => {
    const sets = ['updated_at=?'], values = [new Date().toISOString()]
    for (const [column, value] of fields) { sets.push(`${column}=?`); values.push(value) }
    values.push(String(id))
    db.prepare(`UPDATE docx_structural_proposals SET ${sets.join(',')} WHERE id=?`).run(...values)
  }

  const documentOf = id => {
    const value = docs.getDocument(String(id || ''))
    if (!value) fail('文书不存在', 404)
    if (value.deleted_at) fail('文书在回收站，请先恢复', 409)
    return value
  }
  const bytesOf = (documentId, revision) => {
    const opened = docx.open({ documentId, revision })
    return { document: opened.document, revision: opened.revision, bytes: Buffer.from(opened.contentBase64, 'base64') }
  }

  // One prepared structural proposal per document at a time; superseded ones
  // become stale inside the same short SAVEPOINT that re-reads the revision.
  const markSupersededStale = (documentId, revision) => {
    const rows = db.prepare("SELECT id,base_revision FROM docx_structural_proposals WHERE document_id=? AND status='prepared'").all(documentId)
    for (const row of rows) if (Number(row.base_revision) < revision) setStatus(row.id, [['status', 'stale']])
    const live = db.prepare("SELECT id FROM docx_structural_proposals WHERE document_id=? AND status='prepared'").get(documentId)
    if (live) fail('同一文书已有待定的结构提案，请先应用或拒绝', 409)
  }

  const KIND_FACES = {
    paragraph_insert: {
      targets: bytes => paragraphInsertionTargets(bytes),
      author: (bytes, request, reason) => authorParagraphInsertionReview(bytes, request, reason),
      resolve: (source, artifact, request, reason, action) => resolveParagraphInsertionReview(source, artifact, request, reason, action),
    },
    table_row_insert: {
      targets: bytes => docxTableRowInsertionTargets(bytes),
      author: (bytes, request, reason) => authorDocxTableRowReview(bytes, request, reason),
      resolve: (source, artifact, request, reason, action) => resolveDocxTableRowReview(source, artifact, request, reason, action),
    },
    table_row_delete: {
      targets: bytes => docxTableRowDeletionTargets(bytes),
      author: (bytes, request, reason) => authorDocxTableRowDeletionReview(bytes, request, reason),
      resolve: (source, artifact, request, reason, action) => resolveDocxTableRowDeletionReview(source, artifact, request, reason, action),
    },
    paragraph_spacing_after: {
      // targets 走 inspectExactParagraphSpacing（targets() 里的 spacing 专支），
      // author/resolve 与其余三族同形分派。
      author: (bytes, request, reason) => authorExactParagraphSpacingReview(bytes, request, reason),
      resolve: (source, artifact, request, reason, action) => resolveExactParagraphSpacingReview(source, artifact, request, reason, action),
    },
  }

  const targets = async input => {
    const kind = String(input.kind || '')
    if (!KINDS.includes(kind)) fail(`不支持的结构目标类型：${kind || '（空）'}（paragraph_insert|table_row_insert|table_row_delete|paragraph_spacing_after）`)
    const { revision, bytes } = bytesOf(input.documentId, input.revision === undefined ? undefined : Number(input.revision))
    if (kind === 'paragraph_spacing_after') {
      const query = String(input.query ?? input.exactText ?? '')
      const packet = await inspectExactParagraphSpacing(bytes, query)
      return { ok: true, documentId: String(input.documentId), revision, kind, sourceSha256: packet.sourceSha256, matches: packet.matches }
    }
    const packet = await KIND_FACES[kind].targets(bytes)
    return { ok: true, documentId: String(input.documentId), revision, kind, sourceSha256: packet.source_sha256, source_sha256: packet.source_sha256, targets: packet.targets }
  }

  // spacingAfterPoints is the original engine request field; when the caller
  // persists twips, the only allowed conversion is Number(twips)/20, kept an
  // integer in 0..48 (the original request validation enforces the same).
  const spacingPointsOf = engineRequest => {
    if (engineRequest.spacingAfterPoints !== undefined) {
      const points = Number(engineRequest.spacingAfterPoints)
      if (!Number.isFinite(points) || points < 0 || points > 48 || !Number.isInteger(points * 20)) fail('spacingAfterPoints 需为 0–48 的半点整数（0..48）')
      return points
    }
    if (engineRequest.spacingAfterTwips !== undefined || engineRequest.after_direct_after_twips !== undefined) {
      const twips = Number(engineRequest.spacingAfterTwips ?? engineRequest.after_direct_after_twips)
      if (!Number.isFinite(twips)) fail('spacingAfterTwips 需为数字')
      const points = twips / 20
      if (!Number.isInteger(points) || points < 0 || points > 48) fail('twips 换算后需为 0–48 的整数半点值')
      return points
    }
    fail('缺少 spacingAfterPoints（或 spacingAfterTwips）字段')
  }

  const prepare = async (input, exec = {}) => {
    const kind = String(input.kind || '')
    if (!KINDS.includes(kind)) fail(`不支持的结构提案类型：${kind || '（空）'}`)
    const baseRevision = Number(input.baseRevision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('结构提案需要有效的基准版本 baseRevision')
    const reason = validateDocxRowReviewReason(String(input.reason ?? ''))
    const author = String(input.author ?? '').trim()
    if (!author || author.length > 100) fail('结构提案需要 1–100 字的作者身份（当前真实 Agent/律师）')
    const engineRequest = input.engineRequest && typeof input.engineRequest === 'object' ? input.engineRequest : {}
    if (engineRequest.author !== undefined && String(engineRequest.author).trim() !== author) fail('engineRequest.author 与提案作者不一致')

    const { revision: currentBefore, bytes } = bytesOf(input.documentId, baseRevision)
    const document = documentOf(input.documentId)
    if (document.revision !== baseRevision) fail(`文书已是版本 ${document.revision}，基准版本 ${baseRevision} 已过期`, 409)

    let operation, view
    if (kind === 'paragraph_spacing_after') {
      const spacingPoints = spacingPointsOf(engineRequest)
      const query = String(input.query ?? engineRequest.paragraphText ?? '')
      const packet = await inspectExactParagraphSpacing(bytes, query)
      const match = packet.matches.find(row => row.paragraphHandle === engineRequest.paragraphHandle)
        ?? (packet.matches.length === 1 ? packet.matches[0] : undefined)
      if (!match) fail('未找到匹配的段距目标（paragraphHandle 不在当前匹配里）')
      operation = {
        sourceSha256: packet.sourceSha256, paragraphHandle: match.paragraphHandle, paragraphText: match.text,
        tableContext: match.tableContext, spacingAfterPoints: spacingPoints, author,
      }
      if (match.eligibility && match.eligibility.eligible === false) {
        if (!NATIVE_SPACING_REASONS.includes(match.eligibility.reason)) fail(`该段距目标不受支持（${match.eligibility.reason}），已具名拒绝，不假 ok`)
        // Native typed branch: payload consumed by the client's OnlyOffice typed
        // bridge (SetSpacingAfter(afterTwips,false)); no OOXML layout rewritten
        // here. Status stays inside the fixed contract's prepared enum; the
        // nativeOperation field on the operation marks the routing.
        view = { target: { paragraphHandle: match.paragraphHandle, text: match.text, scope: match.scope, tableContext: match.tableContext, directAfter: match.directAfter }, eligibility: match.eligibility }
        operation.nativeOperation = {
          operation: 'paragraph_spacing',
          payload: { documentId: String(input.documentId), baseRevision, target: { paragraphHandle: match.paragraphHandle, text: match.text, scope: match.scope }, afterTwips: spacingPoints * 20, afterAutoSpacing: false },
        }
      } else {
        const previewed = await authorExactParagraphSpacingReview(bytes, operation, reason)
        view = { target: { paragraphHandle: match.paragraphHandle, text: match.text, scope: match.scope, tableContext: match.tableContext, directAfter: match.directAfter }, commentId: previewed.commentId, physicalRevisionId: previewed.physicalRevisionId, beforeDirect: previewed.beforeDirect, afterDirect: previewed.afterDirect, revisions: previewed.revisions }
      }
    } else {
      const face = KIND_FACES[kind]
      if (kind === 'table_row_delete' && (engineRequest.cells !== undefined)) fail('table_row_delete 不接受 cells 字段（原行完整空格另存于 view 供核对）')
      const packet = await face.targets(bytes)
      const targetView = packet.targets.find(row => row.target_handle === engineRequest.target_handle)
      if (!targetView) fail('目标句柄不存在或已不受支持（请重新读取结构目标）')
      operation = kind === 'paragraph_insert'
        ? { source_sha256: packet.source_sha256, target_handle: engineRequest.target_handle, position: engineRequest.position, text: engineRequest.text, author }
        : kind === 'table_row_insert'
          ? { source_sha256: packet.source_sha256, target_handle: engineRequest.target_handle, position: engineRequest.position, cells: engineRequest.cells, runs: engineRequest.runs, author }
          : { source_sha256: packet.source_sha256, target_handle: engineRequest.target_handle, author }
      const previewed = await face.author(bytes, operation, reason)
      view = { target: targetView, commentId: previewed.commentId, revisions: previewed.revisions }
    }
    if (exec.signal?.aborted) fail('结构提案准备已取消', 499)

    const proposal = {
      id: randomUUID(), documentId: String(input.documentId), baseRevision, kind, operation, view,
      reason, author, status: 'prepared', appliedRevision: null, trackedAttachmentPath: '', changeEventId: '',
      createdAt: new Date().toISOString(),
    }
    // Short SAVEPOINT: re-read the current revision, retire superseded
    // prepared proposals, enforce the one-prepared-proposal mutex, insert.
    db.exec('SAVEPOINT structural_prepare')
    try {
      const now = documentOf(input.documentId)
      if (now.revision !== baseRevision) fail(`文书已升到版本 ${now.revision}，基准版本 ${baseRevision} 已过期（提案作 stale）`, 409)
      markSupersededStale(proposal.documentId, now.revision)
      insert(proposal)
      db.exec('RELEASE structural_prepare')
    } catch (error) {
      db.exec('ROLLBACK TO structural_prepare')
      db.exec('RELEASE structural_prepare')
      throw error
    }
    return { ok: true, proposal: proposalJson(rowById(proposal.id)) }
  }

  const apply = async (input, exec = {}) => {
    const row = rowById(input.proposalId)
    if (!row) fail('结构提案不存在', 404)
    if (['applied', 'accepted', 'rejected'].includes(row.status)) {
      return { ok: true, status: 'applied', proposalId: row.id, revision: row.applied_revision, documentId: row.document_id, kind: row.kind, changeEventId: row.change_event_id }
    }
    if (row.status === 'stale') fail('结构提案已过期（文书已升版），请重新准备', 409)
    const expectedRevision = Number(input.expectedRevision)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) fail('应用结构提案需要读取时的文书版本')
    const document = documentOf(row.document_id)
    if (document.revision !== row.base_revision) {
      if (row.status === 'prepared') setStatus(row.id, [['status', 'stale']])
      fail(`文书已是版本 ${document.revision}，提案基准版本 ${row.base_revision} 已过期`, 409)
    }
    if (expectedRevision !== row.base_revision) fail('expectedRevision 与提案基准版本不一致', 409)
    const pendingOperation = JSON.parse(row.operation_json)
    if (pendingOperation.nativeOperation) {
      // Native typed branch: the client's OnlyOffice typed bridge executes the
      // tracked spacing with track=true and CAS-saves; the Host does not write
      // the body here, so the proposal stays prepared until that save lands.
      return { ok: true, status: 'native_operation', proposalId: row.id, documentId: row.document_id, kind: row.kind, native: pendingOperation.nativeOperation }
    }
    const { bytes: source } = bytesOf(row.document_id, row.base_revision)
    const face = KIND_FACES[row.kind]
    if (!face) fail(`结构提案类型无法应用：${row.kind}`)
    // author*Review 返回 { bytes, revisions?, commentId? }；落库只取 bytes（Buffer 化保 base64 正确）。
    const authored = await face.author(source, JSON.parse(row.operation_json), row.reason)
    const artifact = Buffer.from(authored.bytes)
    if (exec.signal?.aborted) fail('结构提案应用已取消（未写入任何内容）', 499)
    const view = JSON.parse(row.view_json)
    const targetView = view.target || {}
    const change = {
      author: row.author, status: 'applied', reason: row.reason,
      before: targetView.previous_paragraph ?? '', after: targetView.next_paragraph ?? '',
      changeIds: (view.revisions ?? []).map(entry => entry.id),
      contextBefore: targetView.previous_paragraph ?? '', contextAfter: targetView.next_paragraph ?? '',
      paragraphIndex: Number.isSafeInteger(targetView.ordinal) ? targetView.ordinal : Number.isSafeInteger(targetView.body_paragraph_number) ? targetView.body_paragraph_number - 1 : undefined,
      callId: exec.callId,
    }
    const saved = docx.save({ documentId: row.document_id, expectedRevision: row.base_revision,
      contentBase64: artifact.toString('base64'), note: '结构提案应用', changes: [change] }, exec)
    // Same synchronous turn as the CAS save above: no await between save and
    // the status flip, so a concurrent apply cannot interleave (a later one hits
    // the revision CAS); a torn process leaves the row prepared and the next
    // apply marks it stale against the new revision.
    const now = documentOf(row.document_id)
    if (now.revision !== saved.revision) fail('结构提案应用后版本校验失败', 409)
    setStatus(row.id, [['status', 'applied'], ['applied_revision', String(saved.revision)], ['change_event_id', String(saved.changeIds?.[0] || '')]])
    return { ok: true, status: 'applied', proposalId: row.id, revision: saved.revision, documentId: row.document_id, kind: row.kind, changeIds: saved.changeIds }
  }

  const decide = async (input, exec = {}) => {
    const row = rowById(input.proposalId)
    if (!row) fail('结构提案不存在', 404)
    const action = String(input.action || '')
    if (!['accept', 'reject'].includes(action)) fail('需要 accept 或 reject 动作')
    if (['accepted', 'rejected'].includes(row.status)) {
      return { ok: true, status: row.status, proposalId: row.id, revision: row.applied_revision, documentId: row.document_id, kind: row.kind, changeEventId: row.change_event_id }
    }
    if (row.status !== 'applied') fail('结构提案尚未应用（先 structural-apply 再决定）', 409)
    const appliedRevision = Number(row.applied_revision)
    const expectedRevision = Number(input.expectedRevision)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== appliedRevision) fail('expectedRevision 与提案应用版本不一致', 409)
    const document = documentOf(row.document_id)
    if (document.revision !== appliedRevision) fail('文书已有别的写入，决定被拒以保护提案卡（请刷新后重试）', 409)
    const { bytes: source } = bytesOf(row.document_id, row.base_revision)
    const { bytes: artifact } = bytesOf(row.document_id, appliedRevision)
    const face = KIND_FACES[row.kind]
    if (!face) fail(`结构提案类型无法决定：${row.kind}`)
    const resolved = Buffer.from(await face.resolve(source, artifact, JSON.parse(row.operation_json), row.reason, action))
    if (exec.signal?.aborted) fail('结构提案决定已取消（未写入任何内容）', 499)
    const view = JSON.parse(row.view_json)
    const change = {
      author: row.author, status: action === 'accept' ? 'accepted' : 'rejected', reason: row.reason,
      changeIds: (view.revisions ?? []).map(entry => entry.id),
      paragraphIndex: Number.isSafeInteger(view.target?.ordinal) ? view.target.ordinal : undefined,
      callId: exec.callId,
    }
    const saved = docx.save({ documentId: row.document_id, expectedRevision: appliedRevision,
      contentBase64: resolved.toString('base64'), note: action === 'accept' ? '接受结构提案' : '拒绝结构提案', changes: [change] }, exec)
    const now = documentOf(row.document_id)
    if (now.revision !== saved.revision) fail('结构提案决定后版本校验失败', 409)
    setStatus(row.id, [['status', action === 'accept' ? 'accepted' : 'rejected'], ['applied_revision', String(saved.revision)], ['change_event_id', String(saved.changeIds?.[0] || row.change_event_id || '')]])
    return { ok: true, status: action === 'accept' ? 'accepted' : 'rejected', proposalId: row.id, revision: saved.revision, documentId: row.document_id, kind: row.kind, changeIds: saved.changeIds }
  }

  const list = input => {
    const document = documentOf(input.documentId)
    const rows = db.prepare('SELECT * FROM docx_structural_proposals WHERE document_id=? ORDER BY updated_at DESC LIMIT 200').all(document.id)
    return { ok: true, documentId: document.id, revision: document.revision, items: rows.map(row => proposalJson(row)) }
  }

  return { targets, prepare, apply, decide, list }
}
