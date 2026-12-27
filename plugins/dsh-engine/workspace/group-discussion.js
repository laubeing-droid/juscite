/**
 * Juscite workspace — 托管房间审校讨论叶子（P12-W85 / A1041）。
 * 来源登记：hermes-selected（MIT，见 ./group-discussion/upstream/LICENSE 与 SOURCE.md）。
 */
import { join } from 'node:path'
import { openSqlite } from './infra/common.js'
import {
  CONTROL_FRAME_OPENERS,
  DiscussionReconstructionError,
  DiscussionValidationError,
  MAX_DISCUSSION_CONTINUES,
  MAX_DISCUSSION_DELTA_LINES,
  MAX_DISCUSSION_MEMBERS,
  MAX_DISCUSSION_MESSAGES,
  MAX_DISCUSSION_ROUNDS,
  MAX_MEMBER_TEXT_BYTES,
  MAX_PROMPT_BYTES,
  MAX_USER_TEXT_BYTES,
  MIN_DISCUSSION_MEMBERS,
  TERMINAL_KINDS,
  buildPrompt,
  deriveMemberWatermarks,
  isPassText,
  parseOpinionColumns,
  planNextTask,
  planPublication,
  reconstructTaskPlan,
  relabelControlFrames,
  resolveMentions,
  validateRoster,
} from './infra/discussion/planner.js'
import {
  adoptOpinion,
  appendEvent,
  cancelDiscussion,
  continueDiscussion,
  getDiscussion,
  getRow,
  initDiscussionSchema,
  loadEvents,
  loadInitialWatermarks,
  retryTask,
  rowToRoom,
  saveCheckpoints,
  startDiscussion,
  updateDocumentSnapshot,
} from './infra/discussion/store.js'

export {
  CONTROL_FRAME_OPENERS,
  DiscussionReconstructionError,
  DiscussionValidationError,
  MAX_DISCUSSION_CONTINUES,
  MAX_DISCUSSION_DELTA_LINES,
  MAX_DISCUSSION_MEMBERS,
  MAX_DISCUSSION_MESSAGES,
  MAX_DISCUSSION_ROUNDS,
  MAX_MEMBER_TEXT_BYTES,
  MAX_PROMPT_BYTES,
  MAX_USER_TEXT_BYTES,
  MIN_DISCUSSION_MEMBERS,
  buildPrompt,
  deriveMemberWatermarks,
  isPassText,
  planNextTask,
  planPublication,
  reconstructTaskPlan,
  relabelControlFrames,
  resolveMentions,
  validateRoster,
}

function extractTurnText(value) {
  const items = Array.isArray(value?.items) ? value.items : []
  const last = items.filter((i) => i?.kind === 'assistant_text').map((i) => i?.text ?? '').filter(Boolean).at(-1)
  return last || (typeof value?.text === 'string' ? value.text : '')
}

async function finalizeTask(st, row, taskRow, outcomeStatus, result) {
  const conn = st.ensureDb(), room = rowToRoom(row), events = loadEvents(st, row.id)
  const member = room.members.find((m) => m.member_id === taskRow.member_id)
  const taskPlan = {
    identity: { room_id: row.id, task_id: taskRow.task_id, thread_id: row.thread_id, turn_id: taskRow.turn_id },
    payload: { target_member_id: taskRow.member_id, target_profile: member?.profile ?? taskRow.member_handle, prompt: taskRow.prompt, source_event_seq: taskRow.source_event_seq },
    discussion_event_id: taskRow.discussion_event_id,
    member: member ?? { member_id: taskRow.member_id, handle: taskRow.member_handle, profile: taskRow.member_handle },
    member_index: taskRow.member_index, round_index: taskRow.round_index, seen_through_seq: taskRow.seen_through_seq,
  }
  const pub = planPublication(room, events, taskPlan, { status: outcomeStatus, result })
  for (const ev of pub.events) appendEvent(st, row.id, ev)
  saveCheckpoints(st, row.id, loadEvents(st, row.id))
  const termEv = pub.events.find((e) => TERMINAL_KINDS.has(e.kind))
  const textRaw = typeof result?.text === 'string' ? result.text.trim() : '', ts = st.now()
  const errStr = pub.effectiveStatus === 'failed' ? (termEv?.payload?.error ?? '') : (pub.effectiveStatus === 'cancelled' ? (termEv?.payload?.reason ?? '') : '')
  conn.prepare('UPDATE discussion_tasks SET status=?,result_text=?,error=?,updated_at=? WHERE task_id=?')
    .run(pub.effectiveStatus, pub.effectiveStatus === 'settled' ? textRaw : '', errStr, ts, taskRow.task_id)
  const opId = `op_${taskRow.task_id.replace(/^dtask:/, '').slice(0, 20)}`
  const insertOp = conn.prepare('INSERT OR IGNORE INTO discussion_opinions(id,discussion_id,task_id,member_id,member_handle,round_index,doc_revision,opinion,diff,citations,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  if (pub.effectiveStatus === 'settled' && textRaw && !isPassText(textRaw)) {
    const cols = parseOpinionColumns(textRaw)
    insertOp.run(opId, row.id, taskRow.task_id, taskRow.member_id, taskRow.member_handle, taskRow.round_index, row.doc_revision, cols.opinion, cols.diff, cols.citations, 'active', ts)
  } else if (pub.effectiveStatus === 'failed' || pub.effectiveStatus === 'cancelled') {
    const msg = pub.effectiveStatus === 'failed' ? `【失败】${termEv?.payload?.error ?? '成员回合失败'}` : `【已取消/旧版本】${termEv?.payload?.reason ?? ''}`
    insertOp.run(opId, row.id, taskRow.task_id, taskRow.member_id, taskRow.member_handle, taskRow.round_index, row.doc_revision, msg, '', '', pub.effectiveStatus, ts)
  }
  return pub
}

async function ensureMemberThread(st, row, member) {
  const prior = st.ensureDb().prepare("SELECT member_thread_id FROM discussion_tasks WHERE discussion_id=? AND member_id=? AND member_thread_id!='' LIMIT 1").get(row.id, member.member_id)
  if (prior?.member_thread_id) return prior.member_thread_id
  const thread = await st.loopback('/v1/threads', { method: 'POST', body: { title: `审校讨论 · ${row.room_name} · @${member.handle}`, mode: 'agent' } })
  if (!thread?.id) throw new DiscussionValidationError('未取得成员 thread ID', 'discussion_thread_missing', 502)
  return String(thread.id)
}

async function pollRuntimeTurn(st, row, taskRow, memberThreadId, runtimeTurnId, baseExtra = {}) {
  const value = await st.loopback(`/v1/threads/${encodeURIComponent(memberThreadId)}/turns/${encodeURIComponent(runtimeTurnId)}`, { method: 'GET' })
  if (value?.status === 'completed') {
    const pub = await finalizeTask(st, row, taskRow, 'settled', { text: extractTurnText(value) })
    return { settled: true, response: { ok: true, status: baseExtra.reconcile ? 'reconciled' : 'completed', discussionId: row.id, taskId: taskRow.task_id, ...baseExtra.fields, publication: pub } }
  }
  if (value?.status === 'failed' || value?.status === 'aborted') {
    const pub = await finalizeTask(st, row, taskRow, value.status === 'aborted' ? 'cancelled' : 'failed', { error: value?.error || `turn ${value.status}`, reason: value?.status })
    return { settled: true, response: { ok: true, status: baseExtra.reconcile ? 'reconciled' : value.status, discussionId: row.id, taskId: taskRow.task_id, ...baseExtra.fields, publication: pub } }
  }
  return { settled: false }
}

async function dispatchPlannedTask(st, row, task) {
  const conn = st.ensureDb()
  const clientRequestId = `task:${row.id}:${task.identity.task_id}`
  const existing = conn.prepare('SELECT * FROM discussion_tasks WHERE task_id=?').get(task.identity.task_id)
  if (existing?.runtime_turn_id) {
    return { ok: true, status: 'already_dispatched', discussionId: row.id, taskId: task.identity.task_id, runtimeTurnId: existing.runtime_turn_id }
  }
  const memberThreadId = existing?.member_thread_id || await ensureMemberThread(st, row, task.member)
  conn.prepare(`
    INSERT INTO discussion_tasks(task_id,discussion_id,turn_id,member_id,member_handle,member_thread_id,member_index,round_index,seen_through_seq,source_event_seq,discussion_event_id,prompt,client_request_id,status,attempts,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',1,?)
    ON CONFLICT(task_id) DO UPDATE SET member_thread_id=excluded.member_thread_id,attempts=attempts+1,updated_at=excluded.updated_at
  `).run(task.identity.task_id, row.id, task.identity.turn_id, task.member.member_id, task.member.handle, memberThreadId, task.member_index, task.round_index, task.seen_through_seq, task.payload.source_event_seq, task.discussion_event_id, task.payload.prompt, clientRequestId, st.now())
  const turn = await st.loopback(`/v1/threads/${encodeURIComponent(memberThreadId)}/turns`, {
    method: 'POST',
    body: {
      prompt: task.payload.prompt, displayText: `审校讨论 · @${task.member.handle} · R${task.round_index + 1}`,
      mode: 'agent', toolPolicy: 'none', ...(row.strict_memory ? { memoryPolicy: 'none' } : {}),
      ...(task.member.model ? { model: task.member.model } : {}), clientRequestId,
    },
  })
  const runtimeTurnId = String(turn?.turnId ?? turn?.id ?? '')
  conn.prepare("UPDATE discussion_tasks SET runtime_turn_id=?,status='dispatched',updated_at=? WHERE task_id=?").run(runtimeTurnId, st.now(), task.identity.task_id)
  const taskRow = conn.prepare('SELECT * FROM discussion_tasks WHERE task_id=?').get(task.identity.task_id)
  const fields = { clientRequestId, runtimeTurnId, memberThreadId }
  if (runtimeTurnId) {
    const polled = await pollRuntimeTurn(st, row, taskRow, memberThreadId, runtimeTurnId, { reconcile: false, fields })
    if (polled.settled) return polled.response
  }
  return { ok: true, status: 'dispatched', discussionId: row.id, taskId: task.identity.task_id, ...fields }
}

async function runTick(st, targetId = null) {
  const conn = st.ensureDb()
  const rows = targetId ? [getRow(st, targetId)] : conn.prepare("SELECT * FROM discussions WHERE status='active' ORDER BY updated_at ASC").all()
  if (!rows.length) return { ok: true, status: 'idle' }
  const row = rows[0]
  if (row.status !== 'active') return { ok: true, status: row.status, discussionId: row.id }
  const inFlight = conn.prepare("SELECT * FROM discussion_tasks WHERE discussion_id=? AND status='dispatched' ORDER BY updated_at ASC LIMIT 1").get(row.id)
  if (inFlight?.runtime_turn_id) {
    const polled = await pollRuntimeTurn(st, row, inFlight, inFlight.member_thread_id, inFlight.runtime_turn_id, { reconcile: true, fields: {} })
    return polled.settled ? polled.response : { ok: true, status: 'waiting', discussionId: row.id, taskId: inFlight.task_id, runtimeTurnId: inFlight.runtime_turn_id }
  }
  const decision = planNextTask(rowToRoom(row), loadEvents(st, row.id), {
    initialWatermarks: loadInitialWatermarks(st, row.id),
    limits: { max_rounds: row.max_rounds, max_messages: row.max_messages },
    docSnapshot: { id: row.doc_snapshot_id, revision: row.doc_revision, title: row.doc_title, text: row.doc_text },
  })
  if (decision.status === 'idle') return { ok: true, status: 'idle', discussionId: row.id }
  if (decision.status === 'settled' || decision.status === 'bounded') {
    appendEvent(st, row.id, {
      event_id: `dact:${decision.discussion_event_id}:c${decision.continues}:${decision.status}`, kind: 'room.activity',
      actor: { kind: 'gateway', id: 'local' }, payload: { status: decision.status, reason_code: decision.reason, thread_id: row.thread_id, discussion_event_id: decision.discussion_event_id }, authority_epoch: 1,
    })
    conn.prepare('UPDATE discussions SET status=?,updated_at=? WHERE id=?').run(decision.status, st.now(), row.id)
    return { ok: true, status: decision.status, reason: decision.reason, discussionId: row.id }
  }
  return dispatchPlannedTask(st, row, decision.task)
}

export function createGroupDiscussionService({
  db: externalDb = null, dataDir = '', loopback, docsWrite = null, enabled = false, tickIntervalMs = 30_000, now = () => Date.now(),
} = {}) {
  let db = externalDb, ownsDb = false, timer = null, ticking = false, disposed = false
  const ensureDb = () => {
    if (db) return db
    if (!dataDir) throw new DiscussionValidationError('group-discussion 缺少 dataDir 或 db', 'discussion_storage_missing', 503)
    db = openSqlite(join(dataDir, 'workspace-data', 'group-discussion', 'discussions.db'), { wal: false, foreignKeys: false, busyTimeout: 0 })
    ownsDb = true; initDiscussionSchema(db)
    return db
  }
  if (db) initDiscussionSchema(db)
  const st = { ensureDb, loopback, docsWrite, now }
  const tick = async (targetId = null) => {
    if (disposed || ticking) return { ok: true, skipped: true, reason: disposed ? 'disposed' : 'busy' }
    if (!db && !dataDir) return { ok: true, skipped: true, reason: 'idle' }
    ticking = true
    try { return await runTick(st, targetId) } finally { ticking = false }
  }
  return {
    enabled: Boolean(enabled),
    hasActiveTimer: () => Boolean(timer),
    startTimer: () => { if (!enabled || timer || disposed) return false; timer = setInterval(() => { void tick().catch(() => {}) }, tickIntervalMs); timer.unref?.(); return true },
    startDiscussion: (input) => startDiscussion(st, input),
    updateDocumentSnapshot: (id, input) => updateDocumentSnapshot(st, id, input),
    continueDiscussion: (id) => continueDiscussion(st, id),
    tick,
    cancel: (id) => cancelDiscussion(st, id),
    adoptOpinion: (id, opinionId, opts) => adoptOpinion(st, id, opinionId, opts),
    retryTask: (id, taskId) => retryTask(st, id, taskId),
    getDiscussion: (id) => getDiscussion(st, id),
    listDiscussions: () => (!db && !dataDir ? [] : ensureDb().prepare('SELECT id,room_name,thread_id,doc_snapshot_id,doc_revision,doc_title,question,status,continues,created_at,updated_at FROM discussions ORDER BY updated_at DESC').all()),
    dispose: () => { disposed = true; if (timer) { clearInterval(timer); timer = null } if (ownsDb && db) { try { db.close() } catch {} db = null } },
  }
}
