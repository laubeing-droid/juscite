import { randomUUID } from 'node:crypto'
import { loopback } from './research.js'
import { registerCrossCaseToolGuard, mountQuotes } from './selected-materials.js'
import { mountAnswerEnvelopes } from './answer-envelopes.js'
import { assertSameOrigin, runTx, workspaceError } from './infra/auth/utils.js'

const fail = (code, status = 400) => { throw workspaceError(code, code, status) }
const actions = ['save_draft', 'export_xlsx']
const dto = r => ({
  id: r.id, kind: r.kind, payload: JSON.parse(r.payload_json), state: r.state,
  revision: r.revision, expiresAt: r.created_at + 1800000, receipt: JSON.parse(r.receipt_json),
})

function proposal(kind, input) {
  if (!actions.includes(kind) || typeof input?.text !== 'string' || !input.text.trim() || input.text.length > 30000)
    fail('confirmation_invalid')
  if (kind === 'save_draft') {
    if (!Number.isSafeInteger(input.revision) || input.revision < 0) fail('confirmation_draft_revision')
    return { text: input.text, revision: input.revision }
  }
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 100) fail('confirmation_title')
  return { text: input.text, title: input.title.trim() }
}

function readCard(db, s, id) {
  const row = db.prepare('SELECT * FROM confirmations WHERE case_id=? AND thread_id=? AND id=?').get(s.caseId, s.threadId, id)
  if (!row) fail('confirmation_missing', 404)
  return row
}

async function executeCard(st, s, row, payload, input, headers) {
  const { db, sessions, now, request, active } = st
  active.set(row.id, s.threadId)
  try {
    s.signal?.throwIfAborted()
    let outcome, file
    if (row.kind === 'export_xlsx') {
      const result = await request('/v1/dsh/plugin-api/api/juscite-docs/write/export', {
        method: 'POST', requestHeaders: headers, signal: s.signal,
        body: { format: 'xlsx', sheets: [{ name: '本机副本', rows: [[payload.title], [payload.text]] }] },
      })
      if (result.ok !== true || !result.contentBase64?.startsWith('UEs')) fail('confirmation_export_failed')
      file = { name: row.id + '.xlsx', contentBase64: result.contentBase64 }
      outcome = { name: file.name, title: payload.title }
    }
    s.signal?.throwIfAborted()
    runTx(db, () => {
      if (row.kind === 'save_draft') {
        const current = sessions.listDrafts(s.threadId).draft
        if (current.revision !== payload.revision) fail('draft_conflict', 409)
        const { draft } = sessions.saveDraft({ threadId: s.threadId, text: payload.text, revision: payload.revision, resourceIds: JSON.parse(current.resources || '[]') })
        outcome = { threadId: draft.threadId, revision: draft.revision }
      }
      const receipt = { id: row.id, kind: row.kind, executedAt: now(), ...outcome }
      if (!db.prepare("UPDATE confirmations SET receipt_json=?,state='executed',revision=revision+1 WHERE id=? AND state='executing'")
        .run(JSON.stringify(receipt), row.id).changes) fail('confirmation_conflict', 409)
      if (row.kind === 'export_xlsx' && input.remember === true)
        db.prepare('INSERT OR IGNORE INTO confirmation_preferences VALUES(?,?,?)').run(s.caseId, s.threadId, row.kind)
    })
    return { card: dto(readCard(db, s, row.id)), file }
  } catch {
    if (db.isOpen) db.prepare("UPDATE confirmations SET state='failed',revision=revision+1 WHERE id=? AND state='executing'").run(row.id)
    fail('confirmation_execution_failed', 409)
  } finally { active.delete(row.id) }
}

async function decideConfirmation(st, s, input, headers) {
  const { db, now } = st
  const { id, action, expectedRevision } = input
  const row = readCard(db, s, id)
  if (row.kind === 'channel_mirror') fail('channel_approval_route_required', 403)
  if (row.state !== 'pending' || row.revision !== expectedRevision) fail('confirmation_conflict', 409)
  if (!['modify', 'approve', 'reject', 'cancel'].includes(action)) fail('confirmation_invalid')
  const expired = now() >= row.created_at + 1800000
  const next = expired ? 'expired' : ({ modify: 'pending', approve: 'executing', reject: 'rejected', cancel: 'cancelled' })[action]
  const payload = next === 'pending' ? proposal(row.kind, input.payload) : JSON.parse(row.payload_json)
  const changed = db.prepare("UPDATE confirmations SET state=?,revision=revision+1,payload_json=?,decided_at=? WHERE id=? AND state='pending' AND revision=?")
    .run(next, JSON.stringify(payload), next === 'pending' ? null : now(), id, expectedRevision)
  if (!changed.changes) fail('confirmation_conflict', 409)
  if (expired) fail('confirmation_expired', 409)
  if (next !== 'executing') return { card: dto(readCard(db, s, id)) }
  return executeCard(st, s, row, payload, input, headers)
}

function applyMirrorDecision(st, s, id, action, receipt) {
  const { db, now } = st
  const row = readCard(db, s, id)
  if (row.kind !== 'channel_mirror') fail('confirmation_missing', 404)
  if (!action) return dto(row)
  const entering = action === 'approve' || action === 'reject'
  const expired = entering && now() >= row.created_at + 1800000
  const state = expired ? 'expired' : ({ approve: 'executing', reject: 'rejected', finish: 'executed', fail: 'failed' })[action]
  if (!state || !db.prepare('UPDATE confirmations SET state=?,revision=revision+1,decided_at=?,receipt_json=? WHERE id=? AND state=?')
    .run(state, now(), JSON.stringify(receipt ?? null), id, entering ? 'pending' : 'executing').changes) fail('confirmation_conflict', 409)
  if (expired) fail('confirmation_expired', 409)
  return dto(readCard(db, s, id))
}

export function createConfirmationsService({ sessions, now = Date.now, request = loopback }) {
  const db = sessions.db
  db.exec("CREATE TABLE IF NOT EXISTS confirmations(id TEXT PRIMARY KEY,case_id TEXT,thread_id TEXT,kind TEXT,payload_json TEXT,state TEXT,revision INTEGER,created_at INTEGER,decided_at INTEGER,receipt_json TEXT);" +
    "CREATE TABLE IF NOT EXISTS confirmation_preferences(case_id TEXT,thread_id TEXT,kind TEXT,PRIMARY KEY(case_id,thread_id,kind));" +
    "UPDATE confirmations SET state='failed',revision=revision+1 WHERE state='executing'")
  const st = { db, sessions, now, request, active: new Map() }
  const preference = s => !!db.prepare("SELECT 1 FROM confirmation_preferences WHERE case_id=? AND thread_id=? AND kind='export_xlsx'").get(s.caseId, s.threadId)
  const decide = (s, input, headers) => decideConfirmation(st, s, input, headers)
  return {
    decide, active: st.active,
    proposeMirror(s, payload) {
      const id = randomUUID()
      db.prepare("INSERT INTO confirmations VALUES(?,?,?,'channel_mirror',?,'pending',1,?,NULL,NULL)").run(id, s.caseId, s.threadId, JSON.stringify(payload), now())
      return dto(readCard(db, s, id))
    },
    mirrorDecision: (s, id, action, receipt) => applyMirrorDecision(st, s, id, action, receipt),
    list(s) {
      db.prepare("UPDATE confirmations SET state='expired',revision=revision+1 WHERE case_id=? AND thread_id=? AND state='pending' AND created_at<=?").run(s.caseId, s.threadId, now() - 1800000)
      return {
        cards: db.prepare("SELECT * FROM confirmations WHERE case_id=? AND thread_id=? AND kind<>'channel_mirror' ORDER BY rowid DESC").all(s.caseId, s.threadId).map(dto),
        draft: sessions.listDrafts(s.threadId).draft, remember: preference(s),
      }
    },
    forget(s) { db.prepare('DELETE FROM confirmation_preferences WHERE case_id=? AND thread_id=?').run(s.caseId, s.threadId); return { forgotten: true } },
    async create(s, input, headers) {
      const id = randomUUID(), payload = proposal(input.kind, input.payload)
      db.prepare("INSERT INTO confirmations VALUES(?,?,?,?,?,'pending',1,?,NULL,NULL)").run(id, s.caseId, s.threadId, input.kind, JSON.stringify(payload), now())
      if (input.kind === 'export_xlsx' && preference(s)) return decide(s, { id, action: 'approve', expectedRevision: 1 }, headers)
      return { card: dto(readCard(db, s, id)) }
    },
    receipt(s, input) {
      const row = readCard(db, s, input.id)
      if (row.kind === 'channel_mirror') fail('channel_approval_route_required', 403)
      return { card: dto(row) }
    },
  }
}

export function mountWorkspaceGovernance(ctx, { materials, sessions, apiRoute, json, privacyService, video }) {
  const authority = registerCrossCaseToolGuard(ctx, { sessions, materials })
  const service = createConfirmationsService({ sessions })
  const route = (path, fn) => apiRoute(path, ['POST'], async req => {
    try {
      assertSameOrigin(req, fail, 'scope_origin_invalid')
      const input = await req.json()
      const s = await materials.scope(input.threadId, req.headers, req.signal)
      if (input.caseId && input.caseId !== s.caseId) fail('workspace_scope_denied', 403)
      const { meta } = await sessions.perform('info', { threadId: s.threadId }, req.headers, req.signal)
      if (meta.deleted) fail('session_not_found', 404)
      return json({ ok: true, ...await fn({ ...s, meta }, input, req.headers) })
    } catch (error) {
      const code = error.code && /^[a-z_]+$/.test(error.code) ? error.code : 'workspace_operation_unavailable'
      return json({ ok: false, error: code }, error.workspaceStatus || error.status || 400)
    }
  })
  for (const name of ['create', 'list', 'receipt', 'forget']) route('/confirmations/' + name, service[name])
  for (const action of ['approve', 'reject', 'cancel', 'modify']) route('/confirmations/' + action, (s, input, h) => service.decide(s, { ...input, action }, h))
  route('/governance/tools', async (s, input, headers) => {
    const { tools } = await loopback('/v1/runtime/mcp/refresh', { method: 'POST', body: { action: 'workspace-impact' }, signal: s.signal, requestHeaders: headers })
    const scope = input.action === 'save' ? authority.save(s, input, tools) : authority.current(s)
    const visible = new Set(materials.list(s).selections.filter(item => item.kind === 'video').map(item => item.sourceId))
    const running = [...video.list().jobs.filter(j => visible.has(j.id) && ['running', 'cancelling'].includes(j.status)).map(j => j.id),
      ...[...service.active].filter(([, thread]) => thread === s.threadId).map(([id]) => id)]
    return { scope, tools, running, condition: input.snapshot === true ? (tools.length ? 'available' : 'invalid') : 'not_requested' }
  })
  apiRoute('/governance/exposure', ['POST'], async request => {
    assertSameOrigin(request, fail, 'scope_origin_invalid')
    const { serverId, toolName, exposure } = await request.json()
    const result = await loopback('/v1/runtime/mcp/refresh', {
      method: 'POST', requestHeaders: request.headers, signal: request.signal,
      body: exposure ? { action: 'set-exposure', serverId, toolName, exposure } : { action: 'exposure' },
    })
    return json({ ok: true, tools: result.tools })
  })
  mountQuotes({ route, sessions, materials, video })
  mountAnswerEnvelopes({ route, sessions, materials })
  return service
}
