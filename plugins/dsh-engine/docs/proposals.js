/**
 * Juscite docs — 提案去重服务（P02-W10 / U0070）。
 *
 * Agent 对同一文书可能在不同轮次重复提出同一处建议（相同 anchor+kind），也可能在
 * 同一轮里对四处不同位置提出金额相同的建议。本服务把提案作为独立记录落库（沿
 * docx_changes/原件版本语义：document_id + base_revision + before/after/author/
 * reason/call_id/created_at），并做三件去重/核验：
 *
 *   1. 幂等去重：相同 document_id + anchor + kind 的 pending 提案不重复建卡
 *      （同 base_revision 直接返回已有行，响应标 deduped）；
 *   2. base_revision 重核：同 anchor+kind 但 base_revision 变化 → 旧行标记
 *      recheck（须重核），新行以新 base_revision 入库，不静默沿用旧定位；
 *   3. 批表格回读失败：登记时带 readBack 失败的提案标 verification='partial'
 *      （部分验证未完成），不标全成功。
 *
 * anchor 是调用方给定的定位锚（段落/上下文摘要），服务层只做原样比较：
 * 同一作者四处相同金额建议只要 anchor 不同就各自独立定位、独立接受/拒绝。
 * 不复制来源 JSON 存储；存储用现 docs SQLite（表 docx_proposals）。
 *
 * HTTP（挂现 apiRoute，认证沿 docs 同一通道）：
 *   POST /api/juscite-docs/proposals/register  登记提案（去重后）
 *   GET  /api/juscite-docs/proposals           列待建议（pending/recheck）
 *   POST /api/juscite-docs/proposals/decide    接受/拒绝（revision 校验）
 *
 * @module @juscite/dsh-docs/proposals
 */

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

const PROPOSAL_STATUSES = ['pending', 'recheck', 'accepted', 'rejected']

export function createProposalService({ db, docs }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_proposals (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, anchor TEXT NOT NULL,
    kind TEXT NOT NULL, before_text TEXT NOT NULL DEFAULT '', after_text TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
    base_revision INTEGER NOT NULL, revision INTEGER, verification TEXT NOT NULL DEFAULT 'verified',
    verification_error TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
    call_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS idx_docx_proposals_document ON docx_proposals(document_id, status, seq)`)

  // docId/revision 限定：文书必须真实存在（getDocument 对缺失/回收站已具名 404）。
  const documentOf = id => docs.getDocument(String(id || ''))
  // 事务包装与 docx.js 同款（node:sqlite 无内建 transaction）。
  const transaction = work => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = work(); db.exec('COMMIT'); return result }
    catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const rowOf = seq => db.prepare('SELECT * FROM docx_proposals WHERE seq=?').get(Number(seq))
  const toItem = row => ({
    id: String(row.seq), document_id: row.document_id, anchor: row.anchor, kind: row.kind,
    before: row.before_text, after: row.after_text, author: row.author, status: row.status,
    base_revision: row.base_revision, revision: row.revision, verification: row.verification,
    verification_error: row.verification_error, reason: row.reason, call_id: row.call_id,
    created_at: row.created_at,
  })

  /** 登记（去重）一条提案：相同 anchor+kind 的 pending 幂等不重复建；变 base_revision 重核。 */
  const registerProposal = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    if (documentId === '') fail('缺少文书 id（documentId）')
    const document = documentOf(documentId)
    const anchor = String(input?.anchor ?? '').trim()
    if (anchor === '') fail('缺少提案定位锚（anchor）')
    const kind = String(input?.kind ?? '').trim()
    if (kind === '') fail('缺少提案类别（kind）')
    const baseRevision = Number(input?.baseRevision ?? input?.base_revision)
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('提案需带有效的来源版本（baseRevision）')
    const before = String(input?.before ?? ''), after = String(input?.after ?? '')
    const author = String(input?.author ?? 'Juscite Agent'), reason = String(input?.reason ?? '')
    const callId = String(input?.callId ?? '')
    // 批表格修改回读失败：verification='partial'（部分验证未完成），不标全成功。
    const readBackOk = input?.readBack === undefined || input?.readBack === null ? true : input?.readBack?.ok !== false
    const verification = readBackOk ? 'verified' : 'partial'
    const verificationError = readBackOk ? '' : String(input?.readBack?.error ?? '批表格回读未完成，无法确认全部生效')
    const existing = db.prepare("SELECT * FROM docx_proposals WHERE document_id=? AND anchor=? AND kind=? AND status IN ('pending','recheck') ORDER BY seq DESC LIMIT 1")
      .get(documentId, anchor, kind)
    const timestamp = new Date().toISOString()
    if (existing && Number(existing.base_revision) === baseRevision) {
      // 幂等：同 anchor+kind 同 base_revision 的 pending 提案不重复建卡。
      return { ok: true, deduped: true, proposal: toItem(existing) }
    }
    const id = transaction(() => {
      if (existing) {
        // 变 base_revision 须重核：旧行标 recheck（不再当可用待建议），新行按新版本入库。
        db.prepare("UPDATE docx_proposals SET status='recheck', updated_at=? WHERE seq=?").run(timestamp, existing.seq)
      }
      const result = db.prepare(`INSERT INTO docx_proposals
        (document_id,anchor,kind,before_text,after_text,author,status,base_revision,revision,verification,verification_error,reason,call_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(documentId, anchor, kind, before, after, author, 'pending', baseRevision, document.revision,
          verification, verificationError, reason, callId, timestamp)
      return result.lastInsertRowid
    })
    return { ok: true, deduped: false, reverified: Boolean(existing), proposal: toItem(rowOf(id)) }
  }

  /** 列待建议（pending/recheck；includeResolved=1 时带 accepted/rejected）。 */
  const listPendingProposals = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    if (documentId === '') fail('缺少文书 id（documentId）')
    const document = documentOf(documentId)
    const includeResolved = input?.includeResolved === true || input?.includeResolved === '1'
    const scope = includeResolved ? "('pending','recheck','accepted','rejected')" : "('pending','recheck')"
    const rows = db.prepare(`SELECT * FROM docx_proposals WHERE document_id=? AND status IN ${scope} ORDER BY seq LIMIT 500`)
      .all(documentId)
    return { ok: true, document_id: documentId, revision: document.revision,
      pending_count: rows.filter(row => row.status === 'pending').length,
      recheck_count: rows.filter(row => row.status === 'recheck').length,
      items: rows.map(toItem) }
  }

  /** 接受/拒绝一条提案（revision 校验沿 docx/changes/ack 同款：版本推进必须重读）。 */
  const decide = input => {
    const documentId = String(input?.documentId ?? input?.document_id ?? '')
    const document = documentOf(documentId)
    const action = String(input?.action ?? '')
    if (!['accept', 'reject'].includes(action)) fail('需要 accept/reject 动作')
    const row = rowOf(input?.id)
    if (!row || row.document_id !== documentId) fail('提案不存在', 404)
    if (row.status !== 'pending' && row.status !== 'recheck') fail('提案已处理，不能重复决定', 409)
    if (Number(input?.revision) !== document.revision) fail('文书已有新版本，请重新核对提案状态', 409)
    db.prepare('UPDATE docx_proposals SET status=?, revision=?, updated_at=? WHERE seq=?')
      .run(action === 'accept' ? 'accepted' : 'rejected', document.revision, new Date().toISOString(), row.seq)
    return { ok: true, proposal: toItem(rowOf(row.seq)), document, revision: document.revision }
  }

  return { registerProposal, listPendingProposals, decide, PROPOSAL_STATUSES }
}

/** 挂 /proposals/* 路由（现 apiRoute；认证沿 docs 同一通道）。 */
export function mountProposals(ctx, { db, apiRoute, json, docs }) {
  const service = createProposalService({ db, docs })
  apiRoute('/proposals/register', ['POST'], async request => json(service.registerProposal(await request.json())))
  apiRoute('/proposals', ['GET', 'HEAD'], async request => json(service.listPendingProposals(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/proposals/decide', ['POST'], async request => json(service.decide(await request.json())))
  return service
}
