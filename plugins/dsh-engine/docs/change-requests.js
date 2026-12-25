/**
 * Document change-request flow on the docs database (P03-W09 / A0025).
 *
 * 来源=doc-context（AGPL-3.0，20261206_克隆在档）changeRequests.ts + documents.changes.service.ts
 * 四函数语义照搬适配（createDocumentChangeRequest/approveChangeRequest/rejectChangeRequest/
 * listPendingChangeRequests；Drizzle 写面改同 docs 主库 node:sqlite；来源登记见
 * plugins/dsh-engine/PROVENANCE.md P03-W09 节；按主审集中令本文件不设文件头来源声明）。
 *
 * 适配（A0025 差异条）：
 *   - pending 条件更新（UPDATE … WHERE status='pending'）保持一次决策；重复/并发第二决定
 *     返回具名 409（原 ChangeRequestError 400 → 本产品冲突协议 409）；
 *   - approve/reject 仅命中本请求+本文件（id+document_id 双条件；只转状态，不改原 DOCX 字节）；
 *   - 拒绝不写正文；批准后由律师发起原生修订写入（走 P03-W04 docx_edit），新版本事件
 *     reason 绑定同请求 id（docx_changes.reason 写请求 id）——本服务只转状态并返回请求 id；
 *   - 意见分类闭集 实质/格式/文字（LW26：实质、格式、文字等）；requester/reviewer/scope
 *     随请求保存（复核仅转状态）。
 */

import { randomUUID } from 'node:crypto'

const fail = (message, status = 400, code) => {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  throw error
}

/** 意见分类闭集（实质/格式/文字；LW26 分类要求）。 */
export const CHANGE_REQUEST_CATEGORIES = ['实质', '格式', '文字']

export function createChangeRequestService({ db, docs }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_change_requests (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    requester TEXT NOT NULL, reviewer TEXT NOT NULL, scope_json TEXT NOT NULL,
    category TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
    decision_note TEXT, decided_at TEXT, created_at TEXT, updated_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_docx_change_requests_document ON docx_change_requests(document_id, status)`)
  const transaction = work => {
    db.exec('SAVEPOINT change_requests_write')
    try { const result = work(); db.exec('RELEASE change_requests_write'); return result }
    catch (error) { db.exec('ROLLBACK TO change_requests_write'); db.exec('RELEASE change_requests_write'); throw error }
  }
  const rowOf = id => db.prepare('SELECT * FROM docx_change_requests WHERE id=?').get(String(id || '')) ?? null
  const present = row => ({
    id: row.id, documentId: row.document_id, baseRevision: Number(row.base_revision),
    requester: row.requester, reviewer: row.reviewer, scope: JSON.parse(row.scope_json || '[]'),
    category: row.category, note: row.note, status: row.status,
    decisionNote: row.decision_note ?? '', decidedAt: row.decided_at ?? '',
    createdAt: row.created_at, updatedAt: row.updated_at,
  })

  /** 创建 → pending；创建时校验 version 属于 document（A0025 exact_changes）。 */
  const create = input => {
    const documentId = String(input?.documentId ?? '').trim()
    const baseRevision = Number(input?.baseRevision)
    const requester = String(input?.requester ?? '').trim()
    const reviewer = String(input?.reviewer ?? '').trim()
    const category = String(input?.category ?? '').trim()
    const scope = Array.isArray(input?.scope) ? input.scope.map(String).map(value => value.trim()).filter(Boolean) : []
    if (!documentId) fail('创建变更请求需要 documentId')
    if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('创建变更请求需要 baseRevision（请求所基于的稿件版本）')
    if (!requester) fail('创建变更请求需要 requester（请求人）')
    if (!reviewer) fail('创建变更请求需要 reviewer（复核人）')
    if (!CHANGE_REQUEST_CATEGORIES.includes(category)) fail('category 必须是 ' + CHANGE_REQUEST_CATEGORIES.join('/') + '（意见分类闭集）')
    const document = docs.getDocument(documentId)
    if (!document || document.deleted_at) fail('文书不存在', 404)
    // 当前版本恒属本文书；历史版本以 doc_versions 快照为准（r1 导入技术储备原型在首次保存前无快照行）。
    const versionRow = baseRevision === Number(document.revision)
      ? { revision: baseRevision }
      : db.prepare('SELECT revision FROM doc_versions WHERE document_id=? AND revision=?').get(documentId, baseRevision)
    if (!versionRow) fail(`版本 r${baseRevision} 不属于该文书：请按真实稿件版本发起请求`, 404, 'base_revision_not_found')
    const now = new Date().toISOString(), id = `cr_${randomUUID()}`
    transaction(() => {
      db.prepare(`INSERT INTO docx_change_requests
        (id, document_id, base_revision, requester, reviewer, scope_json, category, note, status, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?, 'pending', ?, ?)`)
        .run(id, documentId, baseRevision, requester, reviewer, JSON.stringify(scope), category,
          String(input?.note ?? '').trim(), now, now)
    })
    return { ok: true, request: present(rowOf(id)) }
  }

  /** approve/reject 共用：仅命中本请求+本文件，pending 条件原子更新；第二次决定具名 409。 */
  const decide = (action, input) => {
    const id = String(input?.id ?? '').trim()
    const documentId = String(input?.documentId ?? '').trim()
    const by = String(input?.by ?? '').trim()
    if (!id) fail(`${action} 需要请求 id`)
    if (!documentId) fail(`${action} 需要 documentId（仅命中本请求/本文件）`)
    if (!by) fail(`${action} 需要 by（复核人）`)
    const row = rowOf(id)
    if (!row || row.document_id !== documentId) fail('变更请求不存在（或不在该文书名下）', 404)
    const now = new Date().toISOString()
    const decisionNote = String(input?.decisionNote ?? input?.note ?? '').trim()
    const updated = transaction(() => db.prepare(
      `UPDATE docx_change_requests SET status=?, decision_note=?, reviewer=?, decided_at=?, updated_at=?
       WHERE id=? AND document_id=? AND status='pending'`)
      .run(action, decisionNote, by, now, now, id, documentId).changes > 0
      ? rowOf(id)
      : null)
    if (!updated) fail(`该请求已处理（当前状态 ${row.status}）：一次决策，不能重复或并发第二决定`, 409, 'change_request_decided')
    return { ok: true, request: present(updated),
      ...(action === 'approved'
        ? { nextStep: `请求已批准：由律师发起原生修订写入（docx_edit），修订事件 reason 绑定请求 id ${id}，新版本即视为该请求的落实记录` }
        : { nextStep: '请求已拒绝：不写正文、原件字节不变' }) }
  }

  const approve = input => decide('approved', input)
  const reject = input => decide('rejected', input)

  /** pending 列表（按 reviewer/document 过滤；原 listPendingChangeRequests 文档过滤扩展）。 */
  const listPending = (filters = {}) => {
    const rows = db.prepare("SELECT * FROM docx_change_requests WHERE status='pending' ORDER BY created_at DESC, id").all()
      .filter(row => (!filters.documentId || row.document_id === filters.documentId)
        && (!filters.reviewer || row.reviewer === filters.reviewer))
    return { ok: true, items: rows.map(present), count: rows.length }
  }

  /** 已决定请求读取（批准后修订绑定核对用：新版本事件 reason 绑定请求 id 的可查依据）。 */
  const get = input => {
    const row = rowOf(input?.id)
    if (!row) fail('变更请求不存在', 404)
    return { ok: true, request: present(row) }
  }

  return { create, approve, reject, listPending, get }
}
