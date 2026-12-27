/**
 * Group discussion SQLite schema, CRUD, cancel, adopt, and retry helpers
 * (split from group-discussion.js).
 */
import { randomUUID } from 'node:crypto'
import {
  DiscussionValidationError,
  MAX_DISCUSSION_CONTINUES,
  MAX_DISCUSSION_MESSAGES,
  MAX_DISCUSSION_ROUNDS,
  MAX_USER_TEXT_BYTES,
  continueCount,
  deriveMemberWatermarks,
  identifier,
  positiveInt,
  validateRoster,
} from './planner.js'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS discussions (
  id TEXT PRIMARY KEY, room_name TEXT NOT NULL DEFAULT '审校讨论', thread_id TEXT NOT NULL,
  doc_snapshot_id TEXT NOT NULL, doc_revision INTEGER NOT NULL DEFAULT 1, doc_title TEXT NOT NULL DEFAULT '',
  doc_text TEXT NOT NULL DEFAULT '', question TEXT NOT NULL, members_json TEXT NOT NULL,
  max_rounds INTEGER NOT NULL DEFAULT 3, max_messages INTEGER NOT NULL DEFAULT 10, continues INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', strict_memory INTEGER NOT NULL DEFAULT 1, last_error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS discussion_tasks (
  task_id TEXT PRIMARY KEY, discussion_id TEXT NOT NULL, turn_id TEXT NOT NULL, member_id TEXT NOT NULL,
  member_handle TEXT NOT NULL, member_thread_id TEXT NOT NULL DEFAULT '', member_index INTEGER NOT NULL,
  round_index INTEGER NOT NULL, seen_through_seq INTEGER NOT NULL, source_event_seq INTEGER NOT NULL,
  discussion_event_id TEXT NOT NULL, prompt TEXT NOT NULL, client_request_id TEXT NOT NULL,
  runtime_turn_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', result_text TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS discussion_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, event_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL, actor_json TEXT NOT NULL, payload_json TEXT NOT NULL,
  authority_epoch INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_discussion_events_room ON discussion_events(room_id, seq);
CREATE TABLE IF NOT EXISTS discussion_checkpoints (
  discussion_id TEXT NOT NULL, member_id TEXT NOT NULL, thread_id TEXT NOT NULL,
  watermark_seq INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
  PRIMARY KEY (discussion_id, member_id, thread_id)
);
CREATE TABLE IF NOT EXISTS discussion_opinions (
  id TEXT PRIMARY KEY, discussion_id TEXT NOT NULL, task_id TEXT NOT NULL, member_id TEXT NOT NULL,
  member_handle TEXT NOT NULL, round_index INTEGER NOT NULL, doc_revision INTEGER NOT NULL,
  opinion TEXT NOT NULL, diff TEXT NOT NULL DEFAULT '', citations TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active', adopted_at TEXT NOT NULL DEFAULT '', adopted_doc_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);`

export const initDiscussionSchema = (db) => db.exec(SCHEMA_SQL)

export const rowToRoom = (row) => ({
  room_id: row.id, name: row.room_name || '审校讨论', gateway_id: 'local', authority_epoch: 1, members: JSON.parse(row.members_json),
})

export function loadEvents(st, roomId) {
  return st.ensureDb().prepare('SELECT * FROM discussion_events WHERE room_id=? ORDER BY seq').all(roomId).map((r) => {
    const payload = JSON.parse(r.payload_json)
    return {
      seq: r.seq, room_id: r.room_id, event_id: r.event_id, kind: r.kind,
      actor: JSON.parse(r.actor_json), payload, authority_epoch: r.authority_epoch,
      member_handle: r.kind === 'message.member' ? (payload.member_handle ?? null) : null,
    }
  })
}

export function appendEvent(st, roomId, ev) {
  const conn = st.ensureDb()
  const payload = ev.kind === 'message.member' && ev.member_handle ? { ...ev.payload } : ev.payload
  conn.prepare(
    'INSERT OR IGNORE INTO discussion_events(room_id,event_id,kind,actor_json,payload_json,authority_epoch,created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(roomId, ev.event_id, ev.kind, JSON.stringify(ev.actor), JSON.stringify(payload), ev.authority_epoch ?? 1, st.now())
  const row = conn.prepare('SELECT * FROM discussion_events WHERE event_id=?').get(ev.event_id)
  return row ? { seq: row.seq, ...ev } : null
}

export function saveCheckpoints(st, discussionId, events) {
  const stmt = st.ensureDb().prepare(
    'INSERT INTO discussion_checkpoints(discussion_id,member_id,thread_id,watermark_seq,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(discussion_id,member_id,thread_id) DO UPDATE SET watermark_seq=MAX(watermark_seq,excluded.watermark_seq),updated_at=excluded.updated_at',
  )
  const ts = st.now()
  for (const [key, wm] of deriveMemberWatermarks(events)) {
    const [threadId, memberId] = key.split('::')
    stmt.run(discussionId, memberId, threadId, wm, ts)
  }
}

export function loadInitialWatermarks(st, discussionId) {
  const rows = st.ensureDb().prepare('SELECT thread_id,member_id,watermark_seq FROM discussion_checkpoints WHERE discussion_id=?').all(discussionId)
  return new Map(rows.map((r) => [`${r.thread_id}::${r.member_id}`, r.watermark_seq]))
}

export function getRow(st, id) {
  const row = st.ensureDb().prepare('SELECT * FROM discussions WHERE id=?').get(String(id ?? ''))
  if (!row) throw new DiscussionValidationError('审校讨论不存在', 'discussion_not_found', 404)
  return row
}

export function getDiscussion(st, id) {
  const row = getRow(st, id)
  const conn = st.ensureDb()
  const tasks = conn.prepare('SELECT * FROM discussion_tasks WHERE discussion_id=? ORDER BY round_index,member_index,updated_at').all(row.id)
  const opinions = conn.prepare('SELECT * FROM discussion_opinions WHERE discussion_id=? ORDER BY created_at,id').all(row.id)
    .map((o) => ({ ...o, untrusted: true, majorityIsLegalTruth: false }))
  const watermarks = Object.fromEntries(
    conn.prepare('SELECT thread_id,member_id,watermark_seq FROM discussion_checkpoints WHERE discussion_id=?').all(row.id)
      .map((w) => [`${w.thread_id}::${w.member_id}`, w.watermark_seq]),
  )
  return {
    ok: true,
    discussion: {
      id: row.id, roomName: row.room_name, threadId: row.thread_id, docSnapshotId: row.doc_snapshot_id,
      docRevision: row.doc_revision, docTitle: row.doc_title, question: row.question, members: JSON.parse(row.members_json),
      maxRounds: row.max_rounds, maxMessages: row.max_messages, continues: row.continues, status: row.status,
      strictMemory: Boolean(row.strict_memory), lastError: row.last_error, createdAt: row.created_at, updatedAt: row.updated_at,
    },
    tasks, opinions, watermarks, events: loadEvents(st, row.id),
  }
}

export function startDiscussion(st, input = {}) {
  const conn = st.ensureDb()
  const threadId = identifier(input.threadId ?? `disc-thread-${randomUUID().slice(0, 8)}`, 'threadId')
  const docSnapshotId = identifier(input.docSnapshotId ?? `snap-${randomUUID().slice(0, 8)}`, 'docSnapshotId')
  const docRevision = Number.isInteger(input.docRevision) && input.docRevision >= 1 ? input.docRevision : 1
  const question = typeof input.question === 'string' ? input.question.trim() : ''
  if (!question) throw new DiscussionValidationError('请填写审校问题（question）')
  if (Buffer.byteLength(question, 'utf8') > MAX_USER_TEXT_BYTES) throw new DiscussionValidationError('审校问题超过字节上限')
  const members = validateRoster(input.members, { localProfiles: input.localProfiles })
  const maxRounds = positiveInt(input.maxRounds ?? MAX_DISCUSSION_ROUNDS, 'maxRounds')
  const maxMessages = positiveInt(input.maxMessages ?? MAX_DISCUSSION_MESSAGES, 'maxMessages')
  const roomName = typeof input.roomName === 'string' && input.roomName.trim() ? input.roomName.trim() : '审校讨论'
  const id = `disc_${randomUUID().slice(0, 12)}`, ts = st.now()
  conn.prepare(
    'INSERT INTO discussions(id,room_name,thread_id,doc_snapshot_id,doc_revision,doc_title,doc_text,question,members_json,max_rounds,max_messages,continues,status,strict_memory,last_error,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(id, roomName, threadId, docSnapshotId, docRevision, typeof input.docTitle === 'string' ? input.docTitle.trim() : '', typeof input.docText === 'string' ? input.docText : '', question, JSON.stringify(members), maxRounds, maxMessages, 0, 'active', input.strictMemory !== false ? 1 : 0, '', ts, ts)
  appendEvent(st, id, {
    event_id: `duser:${id}:r${docRevision}:${randomUUID().slice(0, 8)}`, kind: 'message.user',
    actor: { kind: 'user', id: 'local' }, payload: { thread_id: threadId, text: question, doc_snapshot_id: docSnapshotId, doc_revision: docRevision }, authority_epoch: 1,
  })
  return getDiscussion(st, id)
}

export function updateDocumentSnapshot(st, discussionId, input = {}) {
  const conn = st.ensureDb(), row = getRow(st, discussionId), ts = st.now()
  const nextRev = Number.isInteger(input.docRevision) && input.docRevision >= 1 ? input.docRevision : row.doc_revision + 1
  const nextSnap = identifier(input.docSnapshotId ?? `snap-r${nextRev}-${randomUUID().slice(0, 6)}`, 'docSnapshotId')
  const nextText = typeof input.docText === 'string' ? input.docText : row.doc_text
  const nextTitle = typeof input.docTitle === 'string' ? input.docTitle : row.doc_title
  const nextQuestion = typeof input.question === 'string' && input.question.trim() ? input.question.trim() : `${row.question}（稿件已更新至 rev ${nextRev}）`
  conn.prepare("UPDATE discussion_opinions SET status='cancelled' WHERE discussion_id=? AND status='active' AND doc_revision<?").run(row.id, nextRev)
  conn.prepare("UPDATE discussion_tasks SET status='cancelled',error='superseded_by_newer_user_event',updated_at=? WHERE discussion_id=? AND status IN ('pending','dispatched')").run(ts, row.id)
  conn.prepare('UPDATE discussions SET doc_snapshot_id=?,doc_revision=?,doc_title=?,doc_text=?,question=?,status=?,updated_at=? WHERE id=?')
    .run(nextSnap, nextRev, nextTitle, nextText, nextQuestion, 'active', ts, row.id)
  appendEvent(st, row.id, {
    event_id: `duser:${row.id}:r${nextRev}:${randomUUID().slice(0, 8)}`, kind: 'message.user',
    actor: { kind: 'user', id: 'local' }, payload: { thread_id: row.thread_id, text: nextQuestion, doc_snapshot_id: nextSnap, doc_revision: nextRev }, authority_epoch: 1,
  })
  return getDiscussion(st, row.id)
}

export function continueDiscussion(st, discussionId) {
  const conn = st.ensureDb(), row = getRow(st, discussionId), events = loadEvents(st, row.id)
  const discEv = [...events].reverse().find((e) => e.kind === 'message.user')
  if (!discEv) throw new DiscussionValidationError('缺少用户发起事件')
  const current = continueCount(events, discEv.event_id)
  if (current >= MAX_DISCUSSION_CONTINUES) throw new DiscussionValidationError(`已达最大续预算次数（${MAX_DISCUSSION_CONTINUES}）`, 'discussion_continue_limit', 409)
  const grant = current + 1
  appendEvent(st, row.id, { event_id: `dcont:${row.id}:${grant}`, kind: 'room.continued', actor: { kind: 'gateway', id: 'local' }, payload: { discussion_event_id: discEv.event_id, thread_id: row.thread_id, grant }, authority_epoch: 1 })
  conn.prepare("UPDATE discussions SET status='active',continues=?,updated_at=? WHERE id=?").run(grant, st.now(), row.id)
  return getDiscussion(st, row.id)
}

export async function cancelDiscussion(st, discussionId) {
  const conn = st.ensureDb(), row = getRow(st, discussionId), ts = st.now()
  const activeTasks = conn.prepare("SELECT * FROM discussion_tasks WHERE discussion_id=? AND status IN ('pending','dispatched')").all(row.id)
  appendEvent(st, row.id, { event_id: `dstop:${row.id}:${randomUUID().slice(0, 8)}`, kind: 'room.stop_requested', actor: { kind: 'gateway', id: 'local' }, payload: { cancel_id: `cancel-${randomUUID().slice(0, 8)}` }, authority_epoch: 1 })
  const interrupted = []
  for (const t of activeTasks) {
    if (t.member_thread_id && t.runtime_turn_id) {
      try {
        await st.loopback(`/v1/threads/${encodeURIComponent(t.member_thread_id)}/turns/${encodeURIComponent(t.runtime_turn_id)}/interrupt`, { method: 'POST', body: { discard: false, reason: 'discussion-stop' } })
        interrupted.push(t.runtime_turn_id)
      } catch {}
    }
    conn.prepare("UPDATE discussion_tasks SET status='cancelled',error='discussion_stopped',updated_at=? WHERE task_id=?").run(ts, t.task_id)
  }
  conn.prepare("UPDATE discussions SET status='cancelled',updated_at=? WHERE id=?").run(ts, row.id)
  return { ok: true, cancelled: true, interrupted, ...getDiscussion(st, row.id) }
}

export async function adoptOpinion(st, discussionId, opinionId, { docId = '', author = '律师' } = {}) {
  const conn = st.ensureDb(), row = getRow(st, discussionId)
  const op = conn.prepare('SELECT * FROM discussion_opinions WHERE id=? AND discussion_id=?').get(String(opinionId ?? ''), row.id)
  if (!op) throw new DiscussionValidationError('意见记录不存在', 'opinion_not_found', 404)
  if (op.status !== 'active') throw new DiscussionValidationError(`该意见状态为 ${op.status}，不得采纳`, 'opinion_not_adoptable', 409)
  if (op.doc_revision !== row.doc_revision) throw new DiscussionValidationError('旧版本意见不得写入当前新稿', 'opinion_stale_revision', 409)
  if (!st.docsWrite) throw new DiscussionValidationError('文书写入服务未接通', 'docs_unavailable', 503)
  let targetDocId = docId || row.doc_snapshot_id, savedDoc = null
  const addition = `\n\n[审校讨论采纳 · @${op.member_handle} · rev ${op.doc_revision}]\n意见：${op.opinion}\n差异：${op.diff || '无'}\n出处：${op.citations || '待核'}`
  if (typeof st.docsWrite.get === 'function' && typeof st.docsWrite.update === 'function') {
    const existing = await st.docsWrite.get(targetDocId)
    if (existing) savedDoc = await st.docsWrite.update(targetDocId, { content: `${existing.content || ''}${addition}`, expectedRevision: existing.revision, note: `采纳审校讨论意见 ${op.id}（${author}）` })
  }
  if (!savedDoc && typeof st.docsWrite.create === 'function') {
    savedDoc = await st.docsWrite.create({ title: `${row.doc_title || '审校意见'}（已采纳 @${op.member_handle}）`, content: addition.trim(), kind: 'derived' })
  }
  targetDocId = savedDoc?.id || targetDocId
  const adoptedAt = new Date(st.now()).toISOString()
  conn.prepare("UPDATE discussion_opinions SET status='adopted',adopted_at=?,adopted_doc_id=? WHERE id=?").run(adoptedAt, targetDocId, op.id)
  return { ok: true, adopted: true, opinionId: op.id, adoptedDocId: targetDocId, adoptedAt, document: savedDoc, majorityIsLegalTruth: false }
}

export function retryTask(st, discussionId, taskId) {
  const conn = st.ensureDb(), row = getRow(st, discussionId)
  const t = conn.prepare('SELECT * FROM discussion_tasks WHERE task_id=? AND discussion_id=?').get(String(taskId ?? ''), row.id)
  if (!t) throw new DiscussionValidationError('任务不存在', 'task_not_found', 404)
  if (t.status !== 'failed') throw new DiscussionValidationError('仅失败任务可重试', 'task_not_retryable', 409)
  conn.prepare("DELETE FROM discussion_events WHERE room_id=? AND kind='turn.failed' AND json_extract(payload_json,'$.task_id')=?").run(row.id, t.task_id)
  conn.prepare("DELETE FROM discussion_opinions WHERE task_id=? AND status='failed'").run(t.task_id)
  conn.prepare("UPDATE discussion_tasks SET status='pending',runtime_turn_id='',error='',updated_at=? WHERE task_id=?").run(st.now(), t.task_id)
  conn.prepare("UPDATE discussions SET status='active',updated_at=? WHERE id=?").run(st.now(), row.id)
  return { ok: true, retried: true, taskId: t.task_id }
}
