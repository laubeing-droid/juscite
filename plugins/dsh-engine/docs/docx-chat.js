// P03-W06（A1000/A0963）：文书内 AI 侧栏会话宿主服务。
import { randomUUID } from 'node:crypto'
import { docsError, str } from './shared/utils.js'

export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024
export const MAX_SNAPSHOT_CHARS = 400_000
const RECEIPT_TTL_MS = 10 * 60 * 1000

const fail = (msg, code, status = 400) => { const e = docsError(msg, status, code); e.status = status; throw e }
const fromHostError = (err) => ({ ok: false, code: err?.code || 'document_host_error', error: String(err?.message ?? err), status: Number(err?.docsStatus ?? err?.status) || 502 })
const threadIdOf = (b) => (b ? (b.thread_id ?? b.threadId) : undefined)
const revisionOf = (b) => (b ? (b.base_revision ?? b.baseRevision) : undefined)

function documentOf(docs, id) {
  const value = id ? docs.getDocument(String(id)) : undefined
  if (!value || value.deleted_at) fail('文书不存在或已删除', 'document_not_found', 404)
  return value
}

function hostDocument(modelText) {
  const face = modelText?.document
  if (!face || typeof face.createThread !== 'function' || typeof face.turn !== 'function') {
    fail('文书会话宿主入口不可用（ctx.modelText.document 未接线）', 'document_host_unavailable', 503)
  }
  return face
}

async function ensureThread(c, document) {
  const existing = c.docx.threadOf({ documentId: document.id }).thread
  if (existing) return existing
  const created = await hostDocument(c.modelText).createThread({ documentId: document.id, title: `${document.title || '文书'} · AI 会话` })
  if (!created || typeof created.threadId !== 'string' || !created.threadId) fail('宿主未返回文书专属线程 ID', 'document_thread_create_failed', 502)
  c.docx.bindThread({ documentId: document.id, threadId: created.threadId, baseRevision: document.revision })
  return c.docx.threadOf({ documentId: document.id }).thread ?? { thread_id: created.threadId, base_revision: document.revision }
}

function recentChanges(docx, documentId) {
  try {
    return docx.changes({ documentId, after: 0 }).items.slice(-100).map((r) => ({
      id: r.id, revision: r.revision, base_revision: r.base_revision, before: r.before, after: r.after,
      author: r.author, status: r.status, changeIds: r.changeIds, reason: r.reason, callId: r.callId,
      turnId: r.turnId, paragraphIndex: r.paragraphIndex, created_at: r.created_at,
    }))
  } catch { return [] }
}

async function readThread(c, input = {}) {
  const document = documentOf(c.docs, input.documentId ?? input.document_id)
  try {
    const binding = await ensureThread(c, document)
    const state = await hostDocument(c.modelText).read({ documentId: document.id, threadId: threadIdOf(binding) })
    return {
      ok: true, documentId: document.id, document_id: document.id, revision: document.revision,
      baseRevision: revisionOf(binding), boundRevision: revisionOf(binding), threadId: threadIdOf(binding),
      status: state.status, turns: state.turns, changes: recentChanges(c.docx, document.id),
    }
  } catch (error) { return fromHostError(error) }
}

async function readState(c, input = {}) {
  const document = documentOf(c.docs, input.documentId ?? input.document_id)
  const binding = c.docx.threadOf({ documentId: document.id }).thread
  if (!binding) {
    return { ok: true, documentId: document.id, document_id: document.id, revision: document.revision, bound: false, status: 'idle', turns: [], changes: recentChanges(c.docx, document.id) }
  }
  try {
    const state = await hostDocument(c.modelText).read({ documentId: document.id, threadId: threadIdOf(binding) })
    return {
      ok: true, documentId: document.id, document_id: document.id, revision: document.revision, bound: true,
      threadId: threadIdOf(binding), boundRevision: revisionOf(binding), baseRevision: revisionOf(binding),
      status: state.status, turns: state.turns, changes: recentChanges(c.docx, document.id),
    }
  } catch (error) { return fromHostError(error) }
}

async function askDoc(c, input = {}, options = {}) {
  const document = documentOf(c.docs, input.documentId ?? input.document_id)
  const question = String(input.question ?? input.prompt ?? '').trim()
  if (!question) return { ok: false, code: 'question_required', error: '请输入问题', status: 400 }
  if (question.length > 20_000) return { ok: false, code: 'question_too_long', error: '问题不能超过 20000 字', status: 400 }
  if (input.revision !== undefined && input.revision !== null && Number(input.revision) !== document.revision) {
    return { ok: false, code: 'revision_conflict', error: '文书已有新版本，请刷新后再提问（不拿旧快照继续）', status: 409, currentRevision: document.revision, expectedRevision: Number(input.revision) }
  }
  let binding
  try { binding = await ensureThread(c, document) } catch (error) { return fromHostError(error) }
  let snapshotText = ''
  if (document.attachment_path) {
    try { snapshotText = String((await c.docx.read({ document_id: document.id, revision: document.revision }, { signal: options.signal })).text ?? '') }
    catch (error) { return { ok: false, code: error?.code || 'source_read_failed', error: `读取文书快照失败：${String(error?.message ?? error)}`, status: Number(error?.docsStatus) || 422 } }
  } else snapshotText = String(document.content ?? '')
  const contentComplete = snapshotText.length <= MAX_SNAPSHOT_CHARS
  if (!contentComplete) snapshotText = snapshotText.slice(0, MAX_SNAPSHOT_CHARS)
  try {
    const started = await hostDocument(c.modelText).turn({
      documentId: document.id, threadId: threadIdOf(binding), prompt: question, displayText: question,
      documentContext: { documentId: document.id, revision: document.revision, title: document.title || '', text: snapshotText, contentComplete },
    })
    c.docx.bindThread({ documentId: document.id, threadId: threadIdOf(binding), baseRevision: document.revision })
    return { ok: true, documentId: document.id, document_id: document.id, revision: document.revision, threadId: threadIdOf(binding), turnId: started.turnId, contentComplete }
  } catch (error) { return fromHostError(error) }
}

async function openCall(c, input = {}) {
  const document = documentOf(c.docs, input.documentId ?? input.document_id), turnId = str(input.turnId)
  if (!turnId) return { ok: false, code: 'turn_required', error: '需要绑定回合 ID', status: 400 }
  const binding = c.docx.threadOf({ documentId: document.id }).thread
  if (!binding) return { ok: false, code: 'document_thread_not_found', error: '该文书尚未打开 AI 会话', status: 404 }
  let state
  try { state = await hostDocument(c.modelText).read({ documentId: document.id, threadId: threadIdOf(binding) }) }
  catch (error) { return fromHostError(error) }
  if (!state.turns.some((t) => t.id === turnId)) return { ok: false, code: 'turn_not_bound', error: '该回合不属于当前文书的会话', status: 404 }
  const expectedRevision = input.expectedRevision === undefined || input.expectedRevision === null ? document.revision : Number(input.expectedRevision)
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) return { ok: false, code: 'invalid_revision', error: 'expectedRevision 无效', status: 400 }
  const edits = Array.isArray(input.edits) ? input.edits : []
  if (edits.length > 20) return { ok: false, code: 'too_many_edits', error: '一次回执最多 20 条修订', status: 400 }
  const callId = `call_${randomUUID()}`, createdAt = new Date(), expiresAt = new Date(createdAt.getTime() + RECEIPT_TTL_MS)
  c.db.prepare(`INSERT INTO docx_receipt_calls (call_id, document_id, turn_id, expected_revision, edits_json, status, created_at, expires_at) VALUES (?,?,?,?,?,'pending',?,?)`)
    .run(callId, document.id, turnId, expectedRevision, JSON.stringify(edits), createdAt.toISOString(), expiresAt.toISOString())
  return { ok: true, callId, documentId: document.id, turnId, expectedRevision, expiresAt: expiresAt.toISOString() }
}

async function applyReceipt(c, input = {}, options = {}) {
  const notFound = () => ({ ok: false, code: 'receipt_not_found', error: '回执未知、已过期或与文书/回合/主体不匹配', status: 404 })
  if (!input || typeof input !== 'object' || Array.isArray(input)) return notFound()
  const documentId = str(input.documentId), turnId = str(input.turnId), callId = str(input.callId)
  if (!documentId || !turnId || !callId) return notFound()
  const row = c.db.prepare('SELECT * FROM docx_receipt_calls WHERE call_id=?').get(callId)
  if (!row || row.document_id !== documentId || row.turn_id !== turnId) return notFound()
  let document
  try { document = c.docs.getDocument(documentId) } catch { document = undefined }
  if (!document || document.deleted_at) return notFound()
  if (row.status === 'completed') return { ok: true, callId, documentId, turnId, duplicate: true, ...JSON.parse(row.result_json || '{}') }
  if (row.status !== 'pending' || Date.parse(row.expires_at) <= Date.now()) {
    c.db.prepare("UPDATE docx_receipt_calls SET status='expired' WHERE call_id=? AND status='pending'").run(callId)
    return notFound()
  }
  const status = input.status === undefined ? 'ok' : String(input.status)
  if (status !== 'ok') {
    const result = { status, applied: false, revision: document.revision }
    c.db.prepare("UPDATE docx_receipt_calls SET status='completed', result_json=?, bound_revision=? WHERE call_id=? AND status='pending'").run(JSON.stringify(result), document.revision, callId)
    return { ok: true, callId, documentId, turnId, duplicate: false, ...result }
  }
  const edits = Array.isArray(input.edits) ? input.edits : JSON.parse(row.edits_json || '[]')
  let outcome = { status: 'recorded', applied: false, revision: document.revision, expectedRevision: row.expected_revision }
  if (edits.length > 0) {
    if (!document.attachment_path) return { ok: false, code: 'no_docx_attachment', error: '该文书没有 DOCX 原件，回执不可写修订', status: 422 }
    try {
      const saved = await c.docx.edit({ document_id: documentId, expected_revision: row.expected_revision, author: str(input.author) || 'Juscite Agent', edits }, { callId, turnId, signal: options.signal })
      outcome = { status: saved.status, applied: saved.status === 'applied' || saved.status === 'partial', revision: saved.revision, expectedRevision: row.expected_revision, changeIds: saved.changeIds ?? [], changes: saved.changes ?? [], errors: saved.errors ?? [] }
    } catch (error) {
      const codeNum = Number(error?.docsStatus ?? error?.status) || 400
      return { ok: false, code: error?.code || (codeNum === 409 ? 'revision_conflict' : 'receipt_apply_failed'), error: String(error?.message ?? error), status: codeNum }
    }
  }
  const changed = c.db.prepare("UPDATE docx_receipt_calls SET status='completed', result_json=?, bound_revision=? WHERE call_id=? AND status='pending'").run(JSON.stringify(outcome), outcome.revision ?? document.revision, callId).changes
  if (!changed) {
    const latest = c.db.prepare('SELECT result_json FROM docx_receipt_calls WHERE call_id=?').get(callId)
    return { ok: true, callId, documentId, turnId, duplicate: true, ...JSON.parse(latest?.result_json || '{}') }
  }
  return { ok: true, callId, documentId, turnId, duplicate: false, ...outcome }
}

export function createDocxChatService({ db, docs, docx, modelText }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_receipt_calls (
    call_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, turn_id TEXT NOT NULL,
    expected_revision INTEGER NOT NULL, edits_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending', result_json TEXT NOT NULL DEFAULT '',
    bound_revision INTEGER, created_at TEXT NOT NULL, expires_at TEXT NOT NULL)`)
  const c = { db, docs, docx, modelText }
  return {
    thread: (input) => readThread(c, input),
    state: (input) => readState(c, input),
    ask: (input, opts) => askDoc(c, input, opts),
    async cancel(input = {}) {
      const doc = documentOf(docs, input.documentId ?? input.document_id), binding = docx.threadOf({ documentId: doc.id }).thread
      if (!binding) return { ok: false, code: 'document_thread_not_found', error: '该文书尚未打开 AI 会话', status: 404 }
      const turnId = str(input.turnId)
      if (!turnId) return { ok: false, code: 'turn_required', error: '需要取消的回合 ID', status: 400 }
      try {
        await hostDocument(modelText).interrupt({ documentId: doc.id, threadId: threadIdOf(binding), turnId, reason: 'user-stop' })
        return { ok: true, documentId: doc.id, revision: doc.revision, threadId: threadIdOf(binding), turnId, cancelled: true }
      } catch (error) { return fromHostError(error) }
    },
    async clear(input = {}) {
      const doc = documentOf(docs, input.documentId ?? input.document_id), binding = docx.threadOf({ documentId: doc.id }).thread
      if (!binding) return { ok: true, documentId: doc.id, revision: doc.revision, cleared: 0, note: '尚无绑定对话；文书内容/版本与分段未改动' }
      try {
        const res = await hostDocument(modelText).clear({ documentId: doc.id, threadId: threadIdOf(binding) })
        return { ok: true, documentId: doc.id, revision: doc.revision, threadId: threadIdOf(binding), cleared: res.cleared ?? 0, sectionsUntouched: true, note: '仅清空该文书对话消息/回合；文书正文、版本与分段投影未改动' }
      } catch (error) { return fromHostError(error) }
    },
    openCall: (input) => openCall(c, input),
    receipt: (input, opts) => applyReceipt(c, input, opts),
  }
}

const statusOf = (res) => (res.ok ? 200 : Number(res.status) || 400)

export function mountDocxChat({ apiRoute, json, service }) {
  const send = async (promise) => { const r = await promise; return json(r, statusOf(r)) }
  apiRoute('/docx/chat/thread', ['GET', 'POST'], async (req) => send(service.thread(req.method === 'POST' ? ((await req.json()) ?? {}) : Object.fromEntries(new URL(req.url).searchParams))))
  apiRoute('/docx/chat/state', ['GET', 'HEAD'], async (req) => send(service.state(Object.fromEntries(new URL(req.url).searchParams))))
  apiRoute('/docx/chat/ask', ['POST'], async (req) => send(service.ask((await req.json()) ?? {}, { signal: req.signal })))
  apiRoute('/docx/chat/cancel', ['POST'], async (req) => send(service.cancel((await req.json()) ?? {})))
  apiRoute('/docx/chat/clear', ['POST'], async (req) => send(service.clear((await req.json()) ?? {})))
  apiRoute('/docx/chat/call/open', ['POST'], async (req) => send(service.openCall((await req.json()) ?? {})))
  apiRoute('/docx/chat/receipt', ['POST'], async (req) => {
    const raw = await req.text()
    if (Buffer.byteLength(raw, 'utf8') > MAX_RECEIPT_BYTES) {
      return json({ ok: false, code: 'receipt_too_large', error: '回执超过 2 MiB 专用回执车道上限（未写入，未改变普通请求限制）' }, 413)
    }
    let body
    try { body = raw ? JSON.parse(raw) : {} } catch { return json({ ok: false, code: 'invalid_json', error: '回执不是有效 JSON' }, 400) }
    return send(service.receipt(body, { signal: req.signal }))
  })
  return service
}
