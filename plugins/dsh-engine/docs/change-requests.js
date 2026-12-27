/** Document change-request flow on the docs database (P03-W09 / A0025). */
import { randomUUID } from 'node:crypto'
import { fail, nowIso } from './shared/utils.js'

export const CHANGE_REQUEST_CATEGORIES = ['实质', '格式', '文字']

const rowOf = (db, id) => db.prepare('SELECT * FROM docx_change_requests WHERE id=?').get(String(id || '')) ?? null
const presentRequest = (row) => ({
  id: row.id, documentId: row.document_id, baseRevision: Number(row.base_revision),
  requester: row.requester, reviewer: row.reviewer, scope: JSON.parse(row.scope_json || '[]'),
  category: row.category, note: row.note, status: row.status,
  decisionNote: row.decision_note ?? '', decidedAt: row.decided_at ?? '',
  createdAt: row.created_at, updatedAt: row.updated_at,
})

function withSavepoint(db, work) {
  db.exec('SAVEPOINT change_requests_write')
  try { const res = work(); db.exec('RELEASE change_requests_write'); return res }
  catch (err) { db.exec('ROLLBACK TO change_requests_write'); db.exec('RELEASE change_requests_write'); throw err }
}

function createChangeRequest(db, docs, input) {
  const documentId = String(input?.documentId ?? '').trim(), baseRevision = Number(input?.baseRevision)
  const requester = String(input?.requester ?? '').trim(), reviewer = String(input?.reviewer ?? '').trim()
  const category = String(input?.category ?? '').trim()
  const scope = Array.isArray(input?.scope) ? input.scope.map((v) => String(v).trim()).filter(Boolean) : []
  if (!documentId) fail('创建变更请求需要 documentId')
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 1) fail('创建变更请求需要 baseRevision（请求所基于的稿件版本）')
  if (!requester) fail('创建变更请求需要 requester（请求人）')
  if (!reviewer) fail('创建变更请求需要 reviewer（复核人）')
  if (!CHANGE_REQUEST_CATEGORIES.includes(category)) fail(`category 必须是 ${CHANGE_REQUEST_CATEGORIES.join('/')}（意见分类闭集）`)
  const document = docs.getDocument(documentId)
  if (!document || document.deleted_at) fail('文书不存在', 404)
  const versionRow = baseRevision === Number(document.revision)
    ? { revision: baseRevision }
    : db.prepare('SELECT revision FROM doc_versions WHERE document_id=? AND revision=?').get(documentId, baseRevision)
  if (!versionRow) fail(`版本 r${baseRevision} 不属于该文书：请按真实稿件版本发起请求`, 404, 'base_revision_not_found')
  const now = nowIso(), id = `cr_${randomUUID()}`
  withSavepoint(db, () => db.prepare(`INSERT INTO docx_change_requests (id, document_id, base_revision, requester, reviewer, scope_json, category, note, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,'pending',?,?)`)
    .run(id, documentId, baseRevision, requester, reviewer, JSON.stringify(scope), category, String(input?.note ?? '').trim(), now, now))
  return { ok: true, request: presentRequest(rowOf(db, id)) }
}

function decideChangeRequest(db, action, input) {
  const id = String(input?.id ?? '').trim(), documentId = String(input?.documentId ?? '').trim(), by = String(input?.by ?? '').trim()
  if (!id) fail(`${action} 需要请求 id`)
  if (!documentId) fail(`${action} 需要 documentId（仅命中本请求/本文件）`)
  if (!by) fail(`${action} 需要 by（复核人）`)
  const row = rowOf(db, id)
  if (!row || row.document_id !== documentId) fail('变更请求不存在（或不在该文书名下）', 404)
  const now = nowIso(), decisionNote = String(input?.decisionNote ?? input?.note ?? '').trim()
  const updated = withSavepoint(db, () => (db.prepare(`UPDATE docx_change_requests SET status=?, decision_note=?, reviewer=?, decided_at=?, updated_at=? WHERE id=? AND document_id=? AND status='pending'`)
    .run(action, decisionNote, by, now, now, id, documentId).changes > 0 ? rowOf(db, id) : null))
  if (!updated) fail(`该请求已处理（当前状态 ${row.status}）：一次决策，不能重复或并发第二决定`, 409, 'change_request_decided')
  return {
    ok: true, request: presentRequest(updated),
    nextStep: action === 'approved'
      ? `请求已批准：由律师发起原生修订写入（docx_edit），修订事件 reason 绑定请求 id ${id}，新版本即视为该请求的落实记录`
      : '请求已拒绝：不写正文、原件字节不变',
  }
}

export function createChangeRequestService({ db, docs }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_change_requests (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, base_revision INTEGER NOT NULL,
    requester TEXT NOT NULL, reviewer TEXT NOT NULL, scope_json TEXT NOT NULL,
    category TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
    decision_note TEXT, decided_at TEXT, created_at TEXT, updated_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_docx_change_requests_document ON docx_change_requests(document_id, status)`)
  return {
    create: (input) => createChangeRequest(db, docs, input),
    approve: (input) => decideChangeRequest(db, 'approved', input),
    reject: (input) => decideChangeRequest(db, 'rejected', input),
    listPending: (filters = {}) => {
      const rows = db.prepare("SELECT * FROM docx_change_requests WHERE status='pending' ORDER BY created_at DESC, id").all()
        .filter((r) => (!filters.documentId || r.document_id === filters.documentId) && (!filters.reviewer || r.reviewer === filters.reviewer))
      return { ok: true, items: rows.map(presentRequest), count: rows.length }
    },
    get: (input) => {
      const row = rowOf(db, input?.id)
      if (!row) fail('变更请求不存在', 404)
      return { ok: true, request: presentRequest(row) }
    },
  }
}
