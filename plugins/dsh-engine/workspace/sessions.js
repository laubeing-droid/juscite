import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso, parseJsonSafe } from './lib/shared.js'
import { createSessionLibrary, fail } from './session-library.js'
import { privacyRequestOwner } from './privacy.js'
import { loopback } from './research.js'

export { fail }

/** K0116 法条检索意图门（纯规则，只作推荐）：命中条文/法条/现行有效/时效返回 {suggest:'law_search'}。 */
export function recommendIntent(text) {
  if (typeof text !== 'string') return null
  const value = text.normalize('NFKC')
  if (value.trim() === '') return null
  const article = /第\s*[0-9零〇一二两三四五六七八九十百千两]+\s*条/u.test(value)
  const legal = /条文|法条|现行有效|法律条文|法条检索|查法条|找法条|诉讼时效|时效/u.test(value)
  return article || legal ? { suggest: 'law_search' } : null
}

function id(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(value)) fail('session_invalid_id')
  return value
}

const pendingKey = (v) => { if (typeof v !== 'string' || !/^[\w:.-]{1,160}$/.test(v)) fail('session_invalid_id'); return v }
const draftKey = (k) => (typeof k === 'string' && k.startsWith('new:') && k.length <= 4096 ? k : id(k))
const queueLabel = (s) => (s === 'queued' ? '已入队待续跑' : s === 'consumed' ? '已续跑' : s === 'failed' ? '续跑失败' : '已入队')
const taskRow = (r) => r && ({ id: Number(r.id), threadId: r.thread_id, caseId: r.case_id, kind: r.kind, turnId: r.turn_id, startedAt: r.started_at, endedAt: r.ended_at, cancelReason: r.cancel_reason })
const pendingRow = (row) => row && ({
  threadId: row.threadId, clientRequestId: row.clientRequestId, text: row.text,
  resourceIds: (() => { const v = parseJsonSafe(row.resourceIds ?? '[]', []); return Array.isArray(v) ? v : [] })(),
  status: row.status, statusLabel: queueLabel(row.status), turnId: row.turnId, detail: row.detail,
  createdAt: row.createdAt, updatedAt: row.updatedAt,
})
const queueResponse = (row, extra = {}) => ({
  accepted: true, read: false, sent: row.status === 'consumed', duplicate: false,
  status: row.status, statusLabel: queueLabel(row.status), message: pendingRow(row), ...extra,
})

function openSessionsDb(dataDir) {
  const dir = join(dataDir, 'sessions')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'composer.sqlite'))
  db.exec(`CREATE TABLE IF NOT EXISTS drafts (threadId TEXT PRIMARY KEY, text TEXT NOT NULL, revision INTEGER NOT NULL, updatedAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS question_refs (threadId TEXT, inputId TEXT, turnId TEXT, itemId TEXT, status TEXT, delivered INTEGER, PRIMARY KEY(threadId, inputId));
    CREATE TABLE IF NOT EXISTS pending_messages (threadId TEXT NOT NULL, clientRequestId TEXT NOT NULL, text TEXT NOT NULL, resourceIds TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'queued', turnId TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, PRIMARY KEY(threadId, clientRequestId));
    CREATE TABLE IF NOT EXISTS task_links (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, case_id TEXT NOT NULL, kind TEXT NOT NULL, turn_id TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL, ended_at TEXT, cancel_reason TEXT);
    CREATE TABLE IF NOT EXISTS committed_messages (id TEXT PRIMARY KEY, threadId TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'committed', refs TEXT NOT NULL DEFAULT '[]', createdAt INTEGER NOT NULL)`)
  if (!db.prepare('PRAGMA table_info(drafts)').all().some((c) => c.name === 'resources'))
    db.exec("ALTER TABLE drafts ADD COLUMN resources TEXT NOT NULL DEFAULT '[]'")
  return db
}

async function threadTurnState(threadId, { requestHeaders, signal } = {}) {
  let thread
  try { thread = await loopback('/v1/threads/' + encodeURIComponent(threadId), { requestHeaders, signal }) }
  catch (error) { if (error?.status === 404 || error?.workspaceStatus === 404) fail('session_not_found', 404); throw error }
  const turns = Array.isArray(thread?.turns) ? thread.turns : []
  const lastStatus = turns.at(-1)?.status ?? thread?.status ?? ''
  return {
    active: turns.some((t) => ['running', 'queued'].includes(t?.status)),
    stoppedOrFailed: ['cancelled', 'failed', 'aborted', 'interrupted', 'stopping'].includes(lastStatus),
    lastStatus,
  }
}

function enqueueMessageImpl(db, readPending, input = {}) {
  const threadId = id(input.threadId), clientRequestId = pendingKey(input.clientRequestId)
  if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20000) fail('invalid_draft')
  const resourceIds = Array.isArray(input.resourceIds) ? input.resourceIds.filter((v) => typeof v === 'string' && v) : []
  const existing = readPending.get(threadId, clientRequestId)
  if (existing) return { ...queueResponse(existing, { duplicate: true }), accepted: true }
  const at = nowIso()
  db.prepare(`INSERT INTO pending_messages(threadId,clientRequestId,text,resourceIds,status,createdAt,updatedAt) VALUES(?,?,?,?, 'queued', ?,?)`)
    .run(threadId, clientRequestId, input.text, JSON.stringify(resourceIds), at, at)
  return queueResponse(readPending.get(threadId, clientRequestId))
}

async function sendMessageImpl(db, readPending, input = {}, { deliver, requestHeaders, signal } = {}) {
  const threadId = id(input.threadId), clientRequestId = pendingKey(input.clientRequestId)
  const existing = readPending.get(threadId, clientRequestId)
  if (existing) return queueResponse(existing, { duplicate: true })
  const state = await threadTurnState(threadId, { requestHeaders, signal })
  if (state.active || state.stoppedOrFailed || typeof deliver !== 'function') {
    return { ...enqueueMessageImpl(db, readPending, input), held: true, reason: state.active ? 'turn_active' : state.stoppedOrFailed ? 'turn_stopped_or_failed' : 'deliver_unavailable' }
  }
  if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 20000) fail('invalid_draft')
  const resourceIds = Array.isArray(input.resourceIds) ? input.resourceIds.filter((v) => typeof v === 'string' && v) : []
  const at = nowIso()
  db.prepare(`INSERT INTO pending_messages(threadId,clientRequestId,text,resourceIds,status,createdAt,updatedAt) VALUES(?,?,?,?, 'delivering', ?,?)`)
    .run(threadId, clientRequestId, input.text, JSON.stringify(resourceIds), at, at)
  try {
    const receipt = await deliver({ threadId, clientRequestId, text: input.text, resourceIds })
    db.prepare(`UPDATE pending_messages SET status='consumed', turnId=?, updatedAt=? WHERE threadId=? AND clientRequestId=? AND status='delivering'`)
      .run(String(receipt?.turnId ?? ''), nowIso(), threadId, clientRequestId)
    return { ...queueResponse(readPending.get(threadId, clientRequestId)), sent: true }
  } catch (error) {
    db.prepare(`UPDATE pending_messages SET status='failed', detail=?, updatedAt=? WHERE threadId=? AND clientRequestId=? AND status='delivering'`)
      .run(String(error?.message ?? error), nowIso(), threadId, clientRequestId)
    return { ...queueResponse(readPending.get(threadId, clientRequestId)), sent: false, error_code: 'send_failed' }
  }
}

async function resumeQueueImpl(db, readPending, listPendingRows, threadId, { deliver } = {}) {
  const key = id(threadId)
  if (typeof deliver !== 'function') fail('queue_deliver_unavailable', 503)
  const delivered = [], failed = []
  for (const row of listPendingRows.all(key)) {
    if (row.status !== 'queued') continue
    if (db.prepare(`UPDATE pending_messages SET status='delivering', updatedAt=? WHERE threadId=? AND clientRequestId=? AND status='queued'`).run(nowIso(), key, row.clientRequestId).changes !== 1) continue
    try {
      const receipt = await deliver({ ...pendingRow(row) })
      db.prepare(`UPDATE pending_messages SET status='consumed', turnId=?, updatedAt=? WHERE threadId=? AND clientRequestId=?`).run(String(receipt?.turnId ?? ''), nowIso(), key, row.clientRequestId)
      delivered.push(pendingRow(readPending.get(key, row.clientRequestId)))
    } catch (error) {
      db.prepare(`UPDATE pending_messages SET status='failed', detail=?, updatedAt=? WHERE threadId=? AND clientRequestId=?`).run(String(error?.message ?? error), nowIso(), key, row.clientRequestId)
      failed.push({ clientRequestId: row.clientRequestId, error: String(error?.message ?? error) }); break
    }
  }
  const items = listPendingRows.all(key).map(pendingRow)
  return { threadId: key, ok: failed.length === 0, delivered, failed, remaining: items.filter((r) => r.status === 'queued') }
}

async function cancelByCaseImpl(db, caseId, reason = 'user-stop', { requestHeaders, signal, request = loopback } = {}) {
  if (typeof caseId !== 'string' || !caseId.trim()) fail('session_invalid_id')
  const normalized = ['user-stop', 'disposed', 'guardrail-timeout', 'replaced'].includes(reason) ? reason : 'user-stop'
  const rows = db.prepare('SELECT * FROM task_links WHERE case_id=? AND ended_at IS NULL ORDER BY id').all(caseId)
  const cancelled = []
  for (const row of rows) {
    let turnId = row.turn_id || ''
    if (!turnId) {
      try { turnId = ((await request('/v1/threads/' + encodeURIComponent(row.thread_id), { requestHeaders, signal }))?.turns ?? []).find((t) => ['running', 'queued'].includes(t.status) && !t.background)?.id ?? '' } catch {}
    }
    let interrupted = false
    if (turnId) {
      try {
        await request('/v1/threads/' + encodeURIComponent(row.thread_id) + '/turns/' + encodeURIComponent(turnId) + '/interrupt', { method: 'POST', body: { discard: false, reason: normalized }, requestHeaders, signal })
        interrupted = true
      } catch {}
    }
    db.prepare('UPDATE task_links SET ended_at=?, cancel_reason=? WHERE id=? AND ended_at IS NULL').run(nowIso(), normalized, row.id)
    cancelled.push({ id: Number(row.id), threadId: row.thread_id, caseId: row.case_id, kind: row.kind, turnId, interrupted })
  }
  const expiredConfirmations = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='confirmations'").get()
    ? Number(db.prepare("UPDATE confirmations SET state='expired', revision=revision+1 WHERE case_id=? AND state='pending'").run(caseId).changes) : 0
  return { caseId, reason: normalized, cancelled, expiredConfirmations, remaining: db.prepare('SELECT * FROM task_links WHERE case_id=? AND ended_at IS NULL').all(caseId).map(taskRow) }
}

async function handleQuestionImpl(db, record, receipt, request, action, input) {
  const threadId = id(input.threadId), threadPath = '/v1/threads/' + threadId
  const qid = action === 'list' ? null : id(input.inputId), path = '/v1/user-inputs/' + qid
  const call = privacyRequestOwner(request, [threadPath, path])
  const load = async () => {
    const thread = await call(threadPath)
    if (thread.id !== threadId) fail('session_thread_mismatch', 409)
    const questions = []
    for (const turn of thread.turns) for (const item of turn.items) {
      if (item.kind !== 'user_input' || (qid && item.inputId !== qid)) continue
      const { inputId, status, questions: prompts, answers, skipped, resolvedAt } = item
      const delivered = receipt.get(threadId, inputId)?.delivered === 1
      record.run(threadId, inputId, turn.id, item.id, status, Number(delivered))
      questions.push({ threadId, inputId, status, questions: prompts, answers, skipped, resolvedAt, delivered })
    }
    return questions
  }
  const questions = await load()
  if (!qid) return { questions }
  const current = questions[0]
  if (!current) fail('question_not_found', 404)
  if (current.status === 'cancelled') fail('question_cancelled', 409, current)
  if (action === 'refresh') return current
  if (current.status === 'submitted') {
    if (action === 'retry' && !current.delivered && db.prepare('UPDATE question_refs SET delivered=1 WHERE threadId=? AND inputId=? AND delivered=0').run(threadId, qid).changes) return { ...current, delivered: true }
    fail('question_already_answered', 409, current)
  }
  if (current.status !== 'pending') fail('question_not_pending', 409)
  if (action === 'retry') fail('question_not_answered', 409)
  try { await call(path, { answers: input.answers, skipped: input.skipped }) } catch (error) {
    const [latest] = await load()
    if (latest?.status === 'submitted') fail('question_already_answered', 409, latest)
    if (latest?.status === 'cancelled') fail('question_cancelled', 409, latest)
    throw error
  }
  const [updated] = await load()
  if (updated?.status !== 'submitted') fail('question_delivery_pending', 409)
  return updated
}

function getCommittedMessagesImpl(db, threadId) {
  const tid = id(threadId)
  const rows = db.prepare("SELECT * FROM committed_messages WHERE threadId=? AND status='committed' ORDER BY createdAt ASC, rowid ASC").all(tid)
  if (rows.length) {
    return rows.map((row) => ({
      id: row.id, threadId: row.threadId, role: row.role, content: row.content, status: row.status, createdAt: Number(row.createdAt),
      refs: (() => { const v = parseJsonSafe(row.refs || '[]', []); return Array.isArray(v) ? v : [] })(),
    }))
  }
  return db.prepare("SELECT * FROM pending_messages WHERE threadId=? AND status='consumed' ORDER BY createdAt ASC, rowid ASC").all(tid).map((row) => ({
    id: row.clientRequestId, threadId: row.threadId, role: 'user', content: row.text, status: 'committed',
    createdAt: Math.floor((Date.parse(row.createdAt) || Date.now()) / 1000),
    refs: (() => { const r = parseJsonSafe(row.resourceIds || '[]', []); return Array.isArray(r) ? r.map((sourceId) => ({ sourceId: String(sourceId), revision: null, locator: null })) : [] })(),
  }))
}

export function createSessionsService({ dataDir }) {
  const db = openSessionsDb(dataDir)
  const readTask = db.prepare('SELECT * FROM task_links WHERE id=?')
  const library = createSessionLibrary(db)
  const read = db.prepare('SELECT * FROM drafts WHERE threadId=?')
  const save = db.prepare(`INSERT INTO drafts(threadId,text,revision,updatedAt,resources) VALUES(?,?,1,?,?) ON CONFLICT(threadId) DO UPDATE SET text=excluded.text, updatedAt=excluded.updatedAt, resources=excluded.resources, revision=revision+1 WHERE revision=? RETURNING *`)
  const record = db.prepare(`INSERT INTO question_refs VALUES(?,?,?,?,?,?) ON CONFLICT(threadId,inputId) DO UPDATE SET status=excluded.status, delivered=max(delivered,excluded.delivered)`)
  const receipt = db.prepare('SELECT delivered FROM question_refs WHERE threadId=? AND inputId=?')
  const readPending = db.prepare('SELECT * FROM pending_messages WHERE threadId=? AND clientRequestId=?')
  const listPendingRows = db.prepare('SELECT * FROM pending_messages WHERE threadId=? ORDER BY createdAt, rowid')
  const get = (key) => read.get(draftKey(key)) ?? { threadId: key, text: '', revision: 0 }
  return {
    db, close: () => db.close(), perform: library.perform,
    enqueueMessage: (input) => enqueueMessageImpl(db, readPending, input),
    sendMessage: (input, opts) => sendMessageImpl(db, readPending, input, opts),
    resumeQueue: (threadId, opts) => resumeQueueImpl(db, readPending, listPendingRows, threadId, opts),
    listQueue(threadId) { const k = id(threadId), items = listPendingRows.all(k).map(pendingRow); return { threadId: k, items, queued: items.filter((r) => r.status === 'queued').length } },
    registerTask(threadId, caseId, kind = 'task', turnId = '') {
      if (typeof threadId !== 'string' || !threadId || typeof caseId !== 'string' || !caseId || typeof kind !== 'string' || !kind) fail('session_invalid_id')
      const res = db.prepare('INSERT INTO task_links(thread_id,case_id,kind,turn_id,started_at) VALUES(?,?,?,?,?)').run(threadId, caseId, kind, String(turnId ?? ''), nowIso())
      return taskRow(readTask.get(Number(res.lastInsertRowid)))
    },
    updateTaskTurn(tid, turnId) {
      if (!Number.isSafeInteger(Number(tid)) || typeof turnId !== 'string' || !turnId) fail('session_invalid_id')
      db.prepare('UPDATE task_links SET turn_id=? WHERE id=? AND ended_at IS NULL').run(turnId, Number(tid))
      return taskRow(readTask.get(Number(tid)))
    },
    finishTask(tid, reason = '') {
      if (!Number.isSafeInteger(Number(tid))) return null
      db.prepare('UPDATE task_links SET ended_at=?, cancel_reason=COALESCE(cancel_reason,?) WHERE id=? AND ended_at IS NULL').run(nowIso(), String(reason ?? ''), Number(tid))
      return taskRow(readTask.get(Number(tid)))
    },
    listTasks: (caseId) => db.prepare('SELECT * FROM task_links WHERE case_id=? ORDER BY id').all(String(caseId ?? '')).map(taskRow),
    cancelByCase: (caseId, reason, opts) => cancelByCaseImpl(db, caseId, reason, opts),
    listDrafts: (key) => (key ? { draft: get(key) } : { drafts: db.prepare("SELECT * FROM drafts WHERE text<>'' OR resources<>'[]' ORDER BY updatedAt DESC").all() }),
    saveDraft({ threadId, text, revision, resourceIds = [] }) {
      if (!Array.isArray(resourceIds) || resourceIds.some((v) => typeof v !== 'string' || !v)) fail('invalid_draft_resources')
      draftKey(threadId)
      if (typeof text !== 'string' || !Number.isSafeInteger(revision) || revision < 0) fail('invalid_draft')
      if (revision && !read.get(threadId)) fail('draft_conflict', 409)
      const draft = save.get(threadId, text, nowIso(), JSON.stringify(resourceIds), revision)
      if (!draft) fail('draft_conflict', 409, { draft: get(threadId) })
      return { draft }
    },
    question: (request, action, input) => handleQuestionImpl(db, record, receipt, request, action, input),
    recordCommittedMessage({ threadId, messageId, role = 'assistant', content = '', status = 'committed', refs = [], createdAt } = {}) {
      const tid = id(threadId)
      const mid = typeof messageId === 'string' && messageId.trim() ? messageId.trim() : `${tid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const ts = Number.isFinite(Number(createdAt)) ? Math.floor(Number(createdAt)) : Math.floor(Date.now() / 1000)
      const normRefs = (Array.isArray(refs) ? refs : []).map((r) => ({
        marker: r?.marker ?? null, sourceId: r?.sourceId ?? null, sourceLabel: r?.sourceLabel ?? null, sourceType: r?.sourceType ?? 'material',
        revision: r?.revision ?? null, locator: r?.locator ?? null, snippet: r?.snippet ?? '', bindingStatus: r?.bindingStatus ?? (r?.revision ? 'bound' : 'unverified'),
      }))
      db.prepare('INSERT OR REPLACE INTO committed_messages(id,threadId,role,content,status,refs,createdAt) VALUES(?,?,?,?,?,?,?)').run(mid, tid, String(role), String(content), String(status), JSON.stringify(normRefs), ts)
      return { id: mid, threadId: tid, role, content, status, refs: normRefs, createdAt: ts }
    },
    getCommittedMessagesWithRefs: (threadId) => getCommittedMessagesImpl(db, threadId),
  }
}
