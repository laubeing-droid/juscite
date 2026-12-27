import { randomUUID } from 'node:crypto'
import { loopback } from './research.js'

export function fail(code, status = 400, detail) {
  throw Object.assign(new Error(code), { code, status, detail })
}

function id(value) {
  if (typeof value !== 'string' || !/^[\w-]{1,160}$/.test(value)) fail('session_invalid_id')
  return value
}

function take(text, offset = 0, length = 1600) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > text.length || !Number.isSafeInteger(length) || length < 2 ||
    (offset && /[\uDC00-\uDFFF]/.test(text[offset] ?? ''))) fail('session_invalid_offset')
  let end = Math.min(text.length, offset + Math.min(length, 8000))
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end--
  return { text: text.slice(offset, end), offset, nextOffset: end < text.length ? end : null, total: text.length }
}

const words = (value) => String(value ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
const contains = (value, terms) => terms.every((word) => value.toLowerCase().includes(word))
const messages = (t) => t.turns.flatMap((turn) => turn.items.filter((i) => !i.background && ['user_message', 'assistant_text'].includes(i.kind) && i.status !== 'failed'))
const archived = (t) => t.status === 'archived'
const key = (t) => t.caseId ?? ''
const safeThread = (t) => ({
  id: t.id, title: t.title, caseId: key(t), status: t.status, updatedAt: t.updatedAt,
  parentThreadId: t.parentThreadId, forkedFromThreadId: t.forkedFromThreadId, forkedFromMessageCount: t.forkedFromMessageCount,
})

function initLibrarySchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS session_links(
    thread TEXT PRIMARY KEY,caseId TEXT NOT NULL,pin INTEGER DEFAULT 0,tags TEXT DEFAULT '[]',deleted INTEGER DEFAULT 0,
    revision INTEGER DEFAULT 0,scope TEXT DEFAULT '[]',locked INTEGER DEFAULT 0,context TEXT DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS session_refs(src TEXT,dst TEXT,caseId TEXT,untilId TEXT,PRIMARY KEY(src,dst));
    CREATE TABLE IF NOT EXISTS reference_snapshots(
    referenceId TEXT PRIMARY KEY,thread TEXT,caseId TEXT,message TEXT,position INTEGER,sourceThread TEXT,
    sourceMessageId TEXT,sourceRevision TEXT,kind TEXT,text TEXT,UNIQUE(thread,message,position));
    CREATE TABLE IF NOT EXISTS acknowledged_drafts(message TEXT PRIMARY KEY,thread TEXT NOT NULL,draft TEXT NOT NULL,revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS session_receipts(id INTEGER PRIMARY KEY,thread TEXT,caseId TEXT,action TEXT,status TEXT,at TEXT,batchId TEXT,reason TEXT);
    CREATE TABLE IF NOT EXISTS session_cursors(cursor TEXT PRIMARY KEY,filter TEXT,lastKey TEXT,revision INTEGER,issuedAt INTEGER);`)
}

function readMeta(store, thread) {
  const row = store.get('SELECT * FROM session_links WHERE thread=?', thread.id)
  if (!row) return { pin: 0, tags: [], deleted: 0, revision: 0, scope: [], locked: 0, context: [] }
  if (row.caseId !== key(thread)) fail('session_case_changed', 409)
  const decode = (field) => {
    let value
    try { value = JSON.parse(row[field]) } catch { fail('session_metadata_invalid', 409) }
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) fail('session_metadata_invalid', 409)
    return value
  }
  return { ...row, tags: decode('tags'), scope: decode('scope'), context: decode('context') }
}

function updateMeta(store, t, fields) {
  const prior = store.meta(t)
  if (fields.revision !== prior.revision) fail('session_revision_conflict', 409)
  const next = { ...prior, ...fields }
  for (const values of [next.tags, next.scope, next.context]) {
    if (!Array.isArray(values) || values.length > 256 || values.some((v) => typeof v !== 'string' || !v.trim() || v.length > 512)) fail('session_invalid_metadata')
  }
  if (prior.locked && (!next.locked || JSON.stringify(next.scope) !== JSON.stringify(prior.scope))) fail('session_scope_locked', 409)
  store.sql('INSERT OR IGNORE INTO session_links(thread,caseId) VALUES(?,?)', t.id, key(t))
  const { changes } = store.sql(
    `UPDATE session_links SET pin=?,tags=?,scope=?,locked=?,context=?,deleted=?,revision=revision+1 WHERE thread=? AND revision=? AND caseId=?`,
    next.pin, JSON.stringify([...new Set(next.tags)]), JSON.stringify(next.scope), Number(!!next.locked),
    JSON.stringify(next.context), next.deleted, t.id, prior.revision, key(t))
  if (changes !== 1) fail('session_revision_conflict', 409)
  return store.meta(t)
}

async function listAction(store, call, input) {
  const { threads } = await call('?limit=-1')
  const filter = JSON.stringify([input.caseId ?? '', input.view ?? 'active', input.tag ?? '', input.query ?? ''])
  const terms = words(input.query), rows = []
  for (const thread of threads) {
    if (key(thread) !== (input.caseId ?? '') || thread.relation === 'side') continue
    const row = store.meta(thread)
    if (input.view === 'deleted' ? !row.deleted : row.deleted || archived(thread) !== (input.view === 'archived')) continue
    if (input.tag && !row.tags.includes(input.tag)) continue
    if (!contains([thread.title, ...row.tags].join(' '), terms)) continue
    rows.push({ ...safeThread(thread), ...row })
  }
  rows.sort((a, b) => b.pin - a.pin || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  const version = store.epoch(), marker = (t) => JSON.stringify([t.pin, t.updatedAt, t.id])
  let offset = 0
  if (input.cursor) {
    const cursor = store.get('SELECT * FROM session_cursors WHERE cursor=?', id(input.cursor))
    if (!cursor || cursor.filter !== filter || cursor.revision !== version || !(offset = rows.findIndex((t) => marker(t) === cursor.lastKey) + 1)) fail('session_cursor_stale', 409)
  }
  const limit = Number.isSafeInteger(input.limit) ? Math.max(1, Math.min(input.limit, 100)) : 30
  const page = rows.slice(offset, offset + limit)
  let next = null
  if (offset + limit < rows.length) {
    next = randomUUID()
    store.sql('DELETE FROM session_cursors WHERE issuedAt<?', Date.now() - 3600000)
    store.sql('INSERT INTO session_cursors VALUES(?,?,?,?,?)', next, filter, marker(page.at(-1)), version, Date.now())
  }
  return { threads: page, next, total: rows.length, automaticDeletion: false }
}

async function historyAction(store, call, detail, input, signal) {
  const terms = words(input.query)
  if (!terms.length) fail('session_search_empty')
  const filter = JSON.stringify(['history', input.caseId ?? '', terms, input.view ?? 'active'])
  const cursor = input.cursor ? store.get('SELECT * FROM session_cursors WHERE cursor=?', id(input.cursor)) : null
  if (input.cursor && (!cursor || cursor.revision !== store.epoch() || cursor.filter !== filter)) fail('session_cursor_stale', 409)
  const { threads } = await call('?limit=-1')
  const rows = threads.filter((t) => key(t) === (input.caseId ?? '') && t.relation !== 'side' && !store.meta(t).deleted &&
    archived(t) === (input.view === 'archived')).sort((a, b) => a.id.localeCompare(b.id))
  const [startId, firstIndex] = cursor ? JSON.parse(cursor.lastKey) : [rows[0]?.id, 0]
  const first = rows.findIndex((t) => t.id === startId)
  if (cursor && first < 0) fail('session_cursor_stale', 409)
  let scanned = 0
  const hits = []
  for (const [n, row] of rows.entries()) {
    if (n < first) continue
    const items = messages(await detail(row.id))
    for (let index = n === first ? firstIndex : 0; index < items.length; index++) {
      if (scanned === 50000 || hits.length === 30) {
        const next = randomUUID()
        store.sql('DELETE FROM session_cursors WHERE issuedAt<?', Date.now() - 3600000)
        store.sql('INSERT INTO session_cursors VALUES(?,?,?,?,?)', next, filter, JSON.stringify([row.id, index]), store.epoch(), Date.now())
        return { hits, scanned, next }
      }
      if (scanned % 500 === 0) { await new Promise((done) => setImmediate(done)); signal?.throwIfAborted() }
      scanned++
      if (contains(items[index].text ?? '', terms)) hits.push({ threadId: row.id, messageId: items[index].id, ...take(items[index].text, 0, 300) })
    }
  }
  return { hits, scanned, next: null }
}

async function cleanupAction(store, call, owner, input, signal) {
  const batchId = input.batchId ? id(input.batchId) : randomUUID()
  const latest = new Map(store.all('SELECT * FROM session_receipts WHERE batchId=? AND caseId=? ORDER BY id', batchId, input.caseId ?? '').map((r) => [r.thread, r.status]))
  if (!input.batchId) {
    if (!Array.isArray(input.threadIds) || !input.threadIds.length || input.threadIds.length > 100) fail('session_invalid_batch')
    for (const thread of new Set(input.threadIds.map(id))) { store.receipt({ id: thread, caseId: input.caseId }, 'cleanup', 'pending', batchId); latest.set(thread, 'pending') }
  } else if (!latest.size) fail('session_batch_not_found', 404)
  const results = []
  for (const [thread, status] of latest) {
    if ((input.onlyThread && thread !== input.onlyThread) || status === 'deleted' || (input.onlyFailed && status !== 'failed')) { results.push({ threadId: thread, status }); continue }
    if (signal?.aborted) { results.push({ threadId: thread, status: 'pending' }); continue }
    const target = { id: thread, caseId: input.caseId }
    try {
      const t = await owner(thread)
      if (!archived(t) || !store.meta(t).deleted) {
        results.push(store.receipt(t, 'cleanup', 'blocked', batchId, ['running', 'queued'].includes(t.status) ? 'busy' : 'archive_and_trash_first')); continue
      }
      if (input.confirm !== true) { results.push({ threadId: thread, status: 'pending' }); continue }
      const result = await call('/' + id(thread) + '?archivedOnly=1&caseId=' + encodeURIComponent(key(t)), 'DELETE')
      if (result?.ok !== true) fail('session_delete_unconfirmed', 409)
      store.sql('DELETE FROM session_refs WHERE src=? OR dst=?', thread, thread)
      for (const [tbl, col] of [['reference_snapshots', 'thread'], ['drafts', 'threadId'], ['question_refs', 'threadId'],
        ['pending_messages', 'threadId'], ['acknowledged_drafts', 'thread'], ['workspace_quotes', 'thread'],
        ['workspace_tool_scope', 'thread'], ['confirmations', 'thread_id'], ['confirmation_preferences', 'thread_id'], ['answer_envelopes', 'thread']]) {
        if (store.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", tbl)) store.sql('DELETE FROM ' + tbl + ' WHERE ' + col + '=?', thread)
      }
      results.push(store.receipt(t, 'cleanup', 'deleted', batchId))
    } catch (error) { results.push(store.receipt(target, 'cleanup', signal?.aborted ? 'pending' : 'failed', batchId, error.code || 'session_cleanup_failed')) }
  }
  return { batchId, results }
}

function buildTimeline(store, root) {
  const rows = store.all('SELECT * FROM session_receipts WHERE thread=? AND caseId=?', root.id, key(root))
  for (const turn of root.turns) {
    rows.push({ action: 'turn', turnId: turn.id, at: turn.startedAt ?? turn.createdAt, status: turn.status })
    for (const item of turn.items) {
      if (item.kind !== 'tool_result') continue
      const row = { action: item.toolName, turnId: turn.id, at: item.finishedAt ?? item.createdAt, status: item.status }
      if (!item.isError && item.status === 'completed' && typeof item.output === 'string') {
        let output = null; try { output = JSON.parse(item.output) } catch {}
        const doc = output?.document
        if (doc?.id && doc.revision && ['document_create', 'document_update', 'document_restore_version'].includes(item.toolName)) Object.assign(row, { documentId: doc.id, revision: doc.revision })
      }
      rows.push(row)
    }
  }
  return { events: rows.sort((a, b) => String(b.at).localeCompare(String(a.at))) }
}

async function buildRefGraph(store, root, current, detail, signal) {
  const graph = new Map([[root.id, { thread: root, items: messages(root), depth: -1 }]])
  let truncated = false
  for (const [src, node] of graph) {
    for (const ref of store.all('SELECT * FROM session_refs WHERE src=? AND caseId=? ORDER BY dst', src, key(root))) {
      if (graph.has(ref.dst)) continue
      if (node.depth >= 3 || graph.size >= 25) { truncated = true; break }
      let thread
      try { thread = await detail(ref.dst) } catch (error) { if (error.status === 404 || error.workspaceStatus === 404) continue; throw error }
      const items = messages(thread), last = items.findIndex((i) => i.id === ref.untilId)
      if (last >= 0) graph.set(thread.id, { thread, items: items.slice(0, last + 1), depth: node.depth + 1, src, untilId: ref.untilId })
    }
  }
  const verify = () => {
    if (store.meta(root).revision !== current.revision) fail('session_scope_changed', 409)
    for (const [dst, node] of graph) {
      if (store.meta(node.thread).deleted || (node.src && !store.get('SELECT 1 FROM session_refs WHERE src=? AND dst=? AND caseId=? AND untilId=?', node.src, dst, key(root), node.untilId)))
        fail('session_reference_revoked', 403)
    }
    signal?.throwIfAborted()
  }
  verify()
  return { graph, truncated, verify }
}

async function handleGraphAction(store, action, root, current, input, detail, requestHeaders, signal) {
  const { graph, truncated, verify } = await buildRefGraph(store, root, current, detail, signal)
  if (action === 'references') return { truncated, threads: [...graph.values()].slice(1).map((n) => ({ ...safeThread(n.thread), depth: n.depth, via: n.src })) }
  if (action === 'snapshots' || action === 'snapshot') {
    for (const item of messages(root)) {
      if (item.kind !== 'user_message') continue
      for (const [index, quote] of (item.quoted ?? []).entries()) {
        const original = graph.get(quote.sourceThread)?.items[quote.sourceSeq - 1]
        if (!quote.text || !original?.text?.includes(quote.text)) continue
        store.sql('INSERT OR IGNORE INTO reference_snapshots VALUES(?,?,?,?,?,?,?,?,?,?)',
          randomUUID(), root.id, key(root), item.id, index, quote.sourceThread, original.id, original.finishedAt ?? original.createdAt, 'quote', quote.text)
      }
    }
    const snapshots = store.all('SELECT * FROM reference_snapshots WHERE thread=? AND caseId=?', root.id, key(root))
      .filter((row) => graph.get(row.sourceThread)?.items.some((m) => m.id === row.sourceMessageId))
    if (action === 'snapshots') return { snapshots: snapshots.map(({ text, ...row }) => ({ ...row, length: text.length })) }
    const found = snapshots.find((s) => s.referenceId === input.referenceId)
    if (!found) fail('session_reference_denied', 403)
    if (input.sourceRevision && input.sourceRevision !== found.sourceRevision) fail('session_snapshot_stale', 409)
    return { ...found, ...take(found.text, input.offset, input.length) }
  }
  if (action === 'read') {
    const target = graph.get(input.targetId)
    if (!target || input.targetId === root.id) fail('session_reference_denied', 403)
    const index = target.items.findIndex((i) => i.id === input.messageId)
    if (index < 0) fail('session_message_missing', 404)
    return { threadId: input.targetId, messageId: input.messageId, ...take(target.items[index].text ?? '', input.offset, input.length),
      context: target.items.slice(Math.max(index - 2, 0), index + 3).map((i) => ({ messageId: i.id, kind: i.kind, ...take(i.text ?? '', 0, 300) })) }
  }
  if (action !== 'search') fail('session_action_unknown')
  const terms = words(input.query)
  if (!terms.length) fail('session_search_empty')
  const resources = input.kind === 'resources', hits = [], start = input.offset ?? 0
  if (!Number.isSafeInteger(start) || start < 0) fail('session_invalid_offset')
  let position = 0, scanned = 0
  for (const [threadId, node] of graph) {
    if (threadId === root.id) continue
    for (const message of node.items) {
      for (const resourceId of resources ? (message.attachmentIds ?? []) : [null]) {
        if (resources && current.locked && !current.scope.includes(resourceId)) continue
        if (position++ < start) continue
        if (scanned >= 500 || hits.length === 8) { verify(); return { hits, truncated, scanned, nextOffset: position - 1 } }
        signal?.throwIfAborted(); scanned++
        const text = resources ? ((await loopback('/v1/attachments/' + id(resourceId), { requestHeaders, signal })).attachment?.name ?? '') : (message.text ?? '')
        if (contains(text, terms)) hits.push({ threadId, messageId: message.id, kind: resources ? 'resource_name_only' : 'message', resourceId, ...take(text, 0, 1600) })
      }
    }
  }
  verify()
  return { hits, truncated, scanned, nextOffset: null }
}

async function handleThreadAction(store, perform, call, detail, action, root, current, input, requestHeaders, signal) {
  if (action === 'info') return { thread: safeThread(root), meta: current }
  if (action === 'sent') {
    const item = root.turns.find((t) => t.id === input.turnId)?.items.find((i) => i.id === input.messageId && i.kind === 'user_message')
    if (!item) fail('session_message_missing', 409)
    if (item.quoted?.length) await perform('snapshots', { threadId: root.id, caseId: key(root) }, requestHeaders, signal)
    const draftKey = input.draftKey ?? root.id
    if (draftKey !== root.id && draftKey !== 'new:' + (root.workspace ?? '')) fail('session_draft_scope_mismatch', 409)
    if (!Number.isSafeInteger(input.revision) || input.revision < 1) fail('invalid_draft')
    store.db.exec('BEGIN IMMEDIATE')
    try {
      const first = store.sql('INSERT OR IGNORE INTO acknowledged_drafts VALUES(?,?,?,?)', item.id, root.id, draftKey, input.revision)
      const cleared = first.changes === 1 && store.sql("UPDATE drafts SET text='',resources='[]',updatedAt=?,revision=revision+1 WHERE threadId=? AND revision=?", new Date().toISOString(), draftKey, input.revision).changes === 1
      store.db.exec('COMMIT'); return { cleared }
    } catch (error) { store.db.exec('ROLLBACK'); throw error }
  }
  if (action === 'restore' || action === 'archive' || action === 'trash') {
    const restore = action === 'restore'
    if (restore && !archived(root)) fail('session_not_archived', 409)
    if (!restore && current.deleted) return { thread: safeThread(root), meta: current }
    if (!restore && root.turns.some((turn) => ['running', 'queued'].includes(turn.status))) fail('turn_in_progress', 409)
    const value = await call('/' + root.id, 'PATCH', { status: restore ? 'idle' : 'archived', expectedCaseId: key(root), expectedStatus: root.status })
    if (value.id !== root.id || value.status !== (restore ? 'idle' : 'archived')) fail('session_write_unconfirmed', 409)
    const updated = store.change(root, { revision: current.revision, deleted: action === 'trash' ? Date.now() : 0 })
    store.receipt(root, action, 'completed')
    return { thread: safeThread(value), meta: updated }
  }
  if (current.deleted) fail('session_not_found', 404)
  if (action === 'metadata') {
    const patch = { revision: input.revision }
    if (input.locked !== undefined && typeof input.locked !== 'boolean') fail('session_invalid_metadata')
    if (typeof input.pinned === 'boolean') patch.pin = input.pinned ? Date.now() : 0
    for (const name of ['tags', 'scope', 'locked', 'context']) if (input[name] !== undefined) patch[name] = input[name]
    return { meta: store.change(root, patch) }
  }
  if (input.turnId && !root.turns.some((t) => t.id === input.turnId && t.status === 'running' && !t.background)) fail('session_inactive_turn', 403)
  if (action === 'link' || action === 'unlink') {
    if (input.targetId === root.id) fail('session_self_reference')
    if (action === 'unlink') store.sql('DELETE FROM session_refs WHERE src=? AND dst=?', root.id, id(input.targetId))
    else {
      const target = await detail(input.targetId), last = messages(target).at(-1)
      if (!last) fail('session_empty_reference')
      store.sql('INSERT OR REPLACE INTO session_refs VALUES(?,?,?,?)', root.id, target.id, key(root), last.id)
    }
    return { ok: true }
  }
  if (action === 'timeline') return buildTimeline(store, root)
  return handleGraphAction(store, action, root, current, input, detail, requestHeaders, signal)
}

export function createSessionLibrary(db) {
  initLibrarySchema(db)
  const store = {
    db,
    sql: (q, ...a) => db.prepare(q).run(...a),
    all: (q, ...a) => db.prepare(q).all(...a),
    get: (q, ...a) => db.prepare(q).get(...a),
    epoch: () => db.prepare('SELECT coalesce(sum(revision),0) AS n FROM session_links').get().n,
    receipt(t, action, status, batch = '', reason = '') {
      db.prepare('INSERT INTO session_receipts(thread,caseId,action,status,at,batchId,reason) VALUES(?,?,?,?,?,?,?)')
        .run(t.id, key(t), action, status, new Date().toISOString(), batch, reason)
      return { threadId: t.id, status, reason }
    },
  }
  store.meta = (t) => readMeta(store, t)
  store.change = (t, f) => updateMeta(store, t, f)
  async function perform(action, input, requestHeaders, signal) {
    signal?.throwIfAborted()
    const call = (path, method = 'GET', body) => loopback('/v1/threads' + path, { method, body, signal, requestHeaders })
    const owner = async (threadId) => {
      const thread = await call('/' + id(threadId))
      if (thread.id !== threadId || (action !== 'info' && key(thread) !== (input.caseId ?? ''))) fail('session_not_found', 404)
      return thread
    }
    const detail = async (threadId) => { const t = await owner(threadId); if (store.meta(t).deleted) fail('session_not_found', 404); return t }
    if (action === 'list') return listAction(store, call, input)
    if (action === 'history') return historyAction(store, call, detail, input, signal)
    if (action === 'cleanup') return cleanupAction(store, call, owner, input, signal)
    if (action === 'pending') {
      const rows = store.all("SELECT * FROM session_receipts r WHERE caseId=? AND batchId<>'' AND id=(SELECT max(id) FROM session_receipts WHERE batchId=r.batchId AND thread=r.thread) ORDER BY id DESC", input.caseId ?? '')
      const batchId = rows.find((r) => ['pending', 'failed'].includes(r.status))?.batchId
      return { batch: batchId ? { batchId, results: rows.filter((r) => r.batchId === batchId).map((r) => ({ threadId: r.thread, status: r.status, reason: r.reason })) } : null }
    }
    const root = await owner(input.threadId)
    return handleThreadAction(store, perform, call, detail, action, root, store.meta(root), input, requestHeaders, signal)
  }
  return { perform }
}
