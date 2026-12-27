/** Channel service core helpers, install/binding, mirror/decide, and outbox retry ops. */
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { revisionKey } from '../../extract.mjs'

const TERMINAL = new Set(['ready', 'error', 'expired', 'cancelled'])

export function fail(code, status = 400) { throw Object.assign(Error(code), { workspaceStatus: status }) }
export const reason = e => /^channel_[a-z0-9_]+$/.test(e?.message) ? e.message
  : e?.name === 'TimeoutError' ? 'channel_timeout' : e?.name === 'AbortError' ? 'channel_cancelled' : 'channel_unavailable'

export function textParts(text) {
  const parts = []
  let start = 0, offset = 0, size = 0
  for (const c of text) {
    const width = Buffer.byteLength(c)
    if (size + width > 1800) { parts.push([start, offset]); start = offset; size = 0 }
    size += width; offset += c.length
  }
  parts.push([start, offset])
  return parts
}

export function partItem(item, part) {
  if (!part) return item
  const text = item.text.slice(part[0], part[1])
  return { ...item, text, size: Buffer.byteLength(text) }
}

const publicJob = j => ({
  id: j.id, provider: j.provider, status: j.status, accountId: j.accountId, error: j.error,
  ...(!TERMINAL.has(j.status) ? { url: j.url, userCode: j.userCode, needsPin: !!j.needsPin, interval: j.interval, expiresAt: j.expiresAt } : {}),
})

export async function authorized(ctx, req, write) {
  const scopeVal = await ctx.authorize(req, write)
  const identity = await ctx.access.authorizeRequest(req, { enrolledMfa: write })
  if (!identity.ok || (identity.enabled && !identity.principalId)) fail('channel_unauthorized', 403)
  return JSON.stringify([scopeVal, identity.principalId || 'local'])
}

export function account(ctx, id, owner) {
  const row = ctx.get('SELECT * FROM channel_accounts WHERE id=? AND owner=?', id, owner)
  if (!row) fail('channel_not_found', 404)
  return row
}

export function assertReady(ctx, row) {
  const current = account(ctx, row.id, row.owner)
  if (row.status !== 'ready' || current.status !== 'ready' || current.sourceVersion !== row.sourceVersion) fail('channel_binding_changed', 409)
}

export async function credential(ctx, row) {
  try {
    const raw = await ctx.keychain.get(row.credentialsRef)
    if (raw) return JSON.parse(raw)
  } catch { fail('channel_keychain_unavailable', 503) }
  ctx.run("UPDATE channel_accounts SET status='needs_reconnect',sourceVersion=sourceVersion+1 WHERE id=? AND sourceVersion=?", row.id, row.sourceVersion)
  fail('channel_credential_missing', 409)
}

export function endJob(ctx, j, status, error) {
  if (!TERMINAL.has(j.status)) {
    clearTimeout(j.timer)
    j.status = status; j.error = error
    j.controller.abort()
    delete j.code; delete j.url; delete j.userCode
    if (status !== 'ready' && j.accountId) ctx.run("UPDATE channel_accounts SET status='needs_reconnect' WHERE id=? AND status='installing'", j.accountId)
    if (ctx.jobs.size > 128) for (const [id, old] of ctx.jobs) if (TERMINAL.has(old.status) && ctx.jobs.size > 128) ctx.jobs.delete(id)
  }
  return { job: publicJob(j) }
}

function checkJob(ctx, j) {
  if (!TERMINAL.has(j.status) && ctx.now() >= j.expiresAt) endJob(ctx, j, 'expired', 'channel_expired')
  j.controller.signal.throwIfAborted()
}

async function applyJob(ctx, j, secret, req) {
  checkJob(ctx, j); j.status = 'applying'
  const ref = 'workspace.channels.' + j.provider + '.' + j.accountId
  try {
    await ctx.keychain.set(ref, JSON.stringify(secret))
    if (await authorized(ctx, req, true) !== j.owner) fail('channel_unauthorized', 403)
    checkJob(ctx, j)
    ctx.run("UPDATE channel_accounts SET status='disabled',credentialsRef=?,peer=? WHERE id=?", ref, secret.peer || null, j.accountId)
  } catch (e) {
    try { await ctx.keychain.delete(ref) } catch { return endJob(ctx, j, 'error', 'channel_keychain_cleanup_failed') }
    return endJob(ctx, j, 'error', e.workspaceStatus ? reason(e) : 'channel_keychain_unavailable')
  }
  return endJob(ctx, j, 'ready')
}

export async function installOp(ctx, action, input, owner, req) {
  const { provider } = input
  if (!['feishu', 'weixin', 'qq', 'qqbot', 'yuanbao'].includes(provider) || !ctx.worker[provider]) fail('channel_provider_unavailable', 503)
  if (action === 'qr') {
    for (const old of ctx.jobs.values()) if (old.owner === owner && old.provider === provider && !TERMINAL.has(old.status)) endJob(ctx, old, 'cancelled')
    const j = { id: randomUUID(), provider, owner, status: 'starting', accountId: randomUUID(), controller: new AbortController(), expiresAt: ctx.now() + ctx.timeoutMs }
    ctx.jobs.set(j.id, j)
    ctx.run("INSERT INTO channel_accounts(id,owner,provider,label,status,credentialsRef,sourceVersion,createdAt) VALUES(?,?,?,?,'installing','',1,?)",
      j.accountId, owner, provider, provider + ' · ' + j.accountId.slice(-6), ctx.now())
    try {
      const result = await ctx.worker[provider].begin(input, AbortSignal.any([req.signal, j.controller.signal, AbortSignal.timeout(ctx.timeoutMs)]))
      checkJob(ctx, j)
      if (result.secret) return await applyJob(ctx, j, result.secret, req)
      if (!result.code || !result.url || result.url.length > 4096) fail('channel_qr_unavailable')
      const ttl = Math.min(900, Math.max(1, Number(result.expireIn) || 600)) * 1000
      Object.assign(j, result, { interval: Math.max(1, Math.min(60, Number(result.interval) || 5)), status: 'waiting', expiresAt: ctx.now() + ttl })
      j.timer = setTimeout(() => endJob(ctx, j, 'expired', 'channel_expired'), ttl); j.timer.unref()
      return { job: publicJob(j) }
    } catch (e) { return endJob(ctx, j, 'error', reason(e)) }
  }
  const j = ctx.jobs.get(input.jobId)
  if (!j || j.owner !== owner || provider !== j.provider) fail('channel_job_not_found', 404)
  if (action === 'cancel') return endJob(ctx, j, 'cancelled')
  if (TERMINAL.has(j.status) || j.status === 'applying' || j.polling) return { job: publicJob(j) }
  j.polling = true
  try {
    checkJob(ctx, j)
    const secret = await ctx.worker[provider].poll(j, AbortSignal.any([req.signal, j.controller.signal, AbortSignal.timeout(ctx.timeoutMs)]), input.pin)
    checkJob(ctx, j)
    return secret ? await applyJob(ctx, j, secret, req) : { job: publicJob(j) }
  } catch (e) { return endJob(ctx, j, e.message === 'channel_expired' ? 'expired' : 'error', reason(e)) }
  finally { j.polling = false }
}

export async function scope(ctx, req, threadId, caseId, exporting = false) {
  const s = await ctx.materials.scope(threadId, req.headers, req.signal)
  if (caseId && s.caseId !== caseId) fail('channel_scope_denied', 403)
  const { meta, thread } = await ctx.sessions.perform('info', { threadId }, req.headers, req.signal)
  if (meta.deleted || thread.caseId !== s.caseId) fail('channel_scope_denied', 403)
  const result = await ctx.requestOwner('/v1/dsh/plugin-api/api/juscite-cases/access/check', {
    requestHeaders: req.headers, signal: req.signal, method: 'POST',
    body: { resourceType: 'case', resourceId: s.caseId, caseId: s.caseId, action: exporting ? 'export' : 'view' },
  })
  if (result.allowed !== true || result.caseId !== s.caseId) fail('channel_scope_denied', 403)
  return { ...s, meta }
}

export async function bindingOp(ctx, action, input, owner, req) {
  const row = account(ctx, input.accountId, owner)
  if (!row.credentialsRef || row.sourceVersion !== input.sourceVersion) fail('channel_binding_changed', 409)
  if (action === 'disable') {
    ctx.run("UPDATE channel_accounts SET status='disabled',sourceVersion=sourceVersion+1 WHERE id=?", row.id)
    for (const op of ctx.active.values()) if (op.accountId === row.id) op.controller.abort()
    return { status: 'disabled' }
  }
  if (row.status === 'ready') fail('channel_busy', 409)
  if (input.confirmed !== true || typeof input.conversation !== 'string' || !/^[\w.@:-]{1,180}$/.test(input.conversation)) fail('channel_consent_required')
  const s = await scope(ctx, req, input.threadId, input.caseId)
  const secret = await credential(ctx, row)
  if (row.provider === 'weixin' && secret.peer !== input.conversation) fail('channel_scope_denied', 403)
  if (row.provider === 'feishu' && !/^oc_[\w-]+$/.test(input.conversation)) fail('channel_chat_id_required')
  if (await authorized(ctx, req, true) !== owner) fail('channel_unauthorized', 403)
  const cursor = row.threadBinding === s.threadId && row.caseId === s.caseId && row.peer === input.conversation ? row.cursor || '' : ''
  if (!ctx.run("UPDATE channel_accounts SET status='ready',sourceVersion=sourceVersion+1,threadBinding=?,caseId=?,peer=?,cursor=? WHERE id=? AND sourceVersion=? AND status='disabled'",
    s.threadId, s.caseId, input.conversation, cursor, row.id, row.sourceVersion).changes) fail('channel_binding_changed', 409)
  return { status: 'ready' }
}

export const attachments = (ctx, s) => ctx.materials.list(s).selections.filter(r => ['file', 'pdf', 'document'].includes(r.kind)
  && (!s.meta.locked || s.meta.scope.includes(r.selectionId) || s.meta.scope.includes(r.sourceId)))

export const chat = s => s.thread.turns.filter(t => t.status !== 'failed' && t.status !== 'aborted' && !t.background)
  .flatMap(t => t.items.filter(i => i.id && !i.background && i.status !== 'failed' && ['user_message', 'assistant_text'].includes(i.kind) && i.text?.trim()))

export async function itemFor(ctx, s, ref) {
  if (ref.selectionId) {
    const row = attachments(ctx, s).find(r => r.selectionId === ref.selectionId)
    if (!row || row.revision !== ref.revision) fail('channel_revision_changed', 409)
    const open = await ctx.materials.update(s, { action: 'open', selectionId: row.selectionId })
    if (open.state !== 'available') fail('channel_revision_changed', 409)
    let bytes, title = row.title
    if (row.kind === 'document') {
      const { document: d } = await s.get('/v1/dsh/plugin-api/api/juscite-docs/documents/get?' + new URLSearchParams({ id: row.sourceId, caseId: s.caseId }))
      if (d?.id !== row.sourceId || d.case_id !== s.caseId || String(d.revision) !== row.revision) fail('channel_revision_changed', 409)
      bytes = Buffer.from(d.content); title = d.title + '.txt'
    } else bytes = Buffer.from(open.bytes, 'base64')
    if (!bytes.length || bytes.length > 50 * 1024 * 1024) fail('channel_file_size')
    return { selectionId: row.selectionId, title, revision: row.revision, bytes, size: bytes.length }
  }
  const message = chat(s).find(i => i.id === ref.messageId)
  if (!message || message.text.length > 16000) fail('channel_message_unavailable')
  return { messageId: message.id, revision: revisionKey(Buffer.from(message.text)), title: message.kind, text: message.text, size: Buffer.byteLength(message.text) }
}

export async function operation(ctx, row, req, fn) {
  const id = randomUUID(), controller = new AbortController()
  const signal = AbortSignal.any([req.signal, controller.signal, ctx.shutdown.signal, AbortSignal.timeout(ctx.timeoutMs)])
  ctx.active.set(id, { controller, accountId: row.id })
  try {
    assertReady(ctx, row)
    const secret = await credential(ctx, row)
    signal.throwIfAborted(); assertReady(ctx, row)
    return await fn(secret, signal)
  } catch (error) {
    if (error.message === 'channel_token_expired' && !ctx.shutdown.signal.aborted) {
      ctx.run("UPDATE channel_accounts SET status='needs_reconnect',sourceVersion=sourceVersion+1 WHERE id=? AND sourceVersion=?", row.id, row.sourceVersion)
    }
    throw error
  } finally { ctx.active.delete(id) }
}

export function receipt(ctx, row, id, status, summary, external = null) {
  ctx.run("INSERT INTO channel_messages VALUES(?,?,'outbox',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,summaryJson=excluded.summaryJson,externalMsgId=excluded.externalMsgId",
    id, row.id, external, row.threadBinding, row.caseId, JSON.stringify({ ...summary, recipient: row.peer, sourceVersion: row.sourceVersion }), status, ctx.now())
}

async function compatibilityFile(ctx, s, ref) {
  const path = ref.text?.match(/^SEND_FILE:\s*([^\r\n]+)$/u)?.[1]?.trim()
  if (!path || !isAbsolute(path) || !ref.selectionId || /^(\\\\|\/\/)/u.test(path)) fail('channel_selection_required')
  const chosen = attachments(ctx, s).find(r => r.selectionId === ref.selectionId && r.revision === ref.revision)
  if (!chosen || chosen.kind === 'document' || chosen.storage !== 'registry') fail('channel_selection_required')
  const root = await realpath((await s.registry()).root), expected = resolve(root, chosen.sourceId)
  if (resolve(path) !== expected) fail('channel_selection_required')
  const target = await realpath(expected), local = relative(root, target)
  if (!local || isAbsolute(local) || local.split(/[\\/]/u)[0] === '..' || target !== expected) fail('channel_selection_required')
}

export async function mirrorOp(ctx, input, owner, req) {
  const s = await scope(ctx, req, input.threadId, input.caseId, true)
  let refs = input.items
  if (!input.accountId && typeof input.text === 'string') {
    const rows = ctx.all("SELECT id FROM channel_accounts WHERE owner=? AND provider='feishu' AND threadBinding=? AND caseId=? AND status='ready'", owner, s.threadId, s.caseId)
    if (rows.length !== 1 || !['user', 'assistant'].includes(input.direction)) fail('channel_explicit_binding_required')
    const latest = chat(s).findLast(i => i.kind === (input.direction === 'assistant' ? 'assistant_text' : 'user_message'))
    if (!latest || latest.text !== input.text) fail('channel_current_message_required')
    input.accountId = rows[0].id; refs = [{ messageId: latest.id }]
  }
  const row = account(ctx, input.accountId, owner)
  if (row.threadBinding !== s.threadId || row.caseId !== s.caseId || !ctx.worker[row.provider]?.send) fail('channel_scope_denied', 403)
  if (!Array.isArray(refs) || !refs.length || refs.length > 20) fail('channel_items_required')
  const results = []
  for (const ref of refs) {
    try {
      assertReady(ctx, row)
      if (ref.text !== undefined) await compatibilityFile(ctx, s, ref)
      const item = await itemFor(ctx, s, ref)
      if (item.text && /^SEND_FILE:/mu.test(item.text)) fail('channel_selection_required')
      if (item.bytes && row.provider === 'qq') fail('channel_text_only')
      const parts = row.provider === 'weixin' && item.text ? textParts(item.text) : [null]
      for (const part of parts) {
        assertReady(ctx, row)
        const { bytes, text, ...summary } = partItem(item, part)
        const payload = { ...summary, part, owner, provider: row.provider, accountId: row.id, conversation: row.peer, version: row.sourceVersion }
        const card = ctx.auditOutbound.proposeMirror(s, payload)
        receipt(ctx, row, card.id, 'pending', { ...summary, part })
        results.push({ id: card.id, status: 'pending', ...summary })
      }
    } catch (e) { results.push({ status: 'failed', error: reason(e) }) }
  }
  return { results }
}

async function decideOne(ctx, { row, s, id, action, owner, req }) {
  const card = ctx.auditOutbound.mirrorDecision(s, id), p = card.payload
  if (p.owner !== owner || row.id !== p.accountId || row.peer !== p.conversation || row.sourceVersion !== p.version) fail('channel_binding_changed', 409)
  if (card.state !== 'pending') return { result: { id, status: 'failed', error: 'channel_already_decided' } }
  const summary = { part: p.part, title: p.title, size: p.size, revision: p.revision, messageId: p.messageId, selectionId: p.selectionId }
  if (action === 'reject') { ctx.auditOutbound.mirrorDecision(s, id, 'reject'); receipt(ctx, row, id, 'rejected', summary); return { result: { id, status: 'rejected' } } }
  let claimed = false, dispatched = false
  const recheck = async () => {
    if (await authorized(ctx, req, true) !== owner) fail('channel_unauthorized', 403)
    const current = await scope(ctx, req, s.threadId, s.caseId, true)
    const item = partItem(await itemFor(ctx, current, p), p.part)
    assertReady(ctx, row)
    if (item.revision !== p.revision || item.title !== p.title || item.size !== p.size) fail('channel_revision_changed', 409)
    return item
  }
  try {
    const item = await recheck()
    if (action === 'preview') {
      if (card.expiresAt <= Date.now()) fail('confirmation_expired', 409)
      return { preview: { id, ...summary, text: item.text, bytes: item.bytes?.toString('base64') } }
    }
    ctx.auditOutbound.mirrorDecision(s, id, 'approve'); claimed = true; receipt(ctx, row, id, 'sending', summary)
    const external = await operation(ctx, row, req, (secret, signal) => ctx.worker[row.provider].send(secret, row.peer, { ...item, deliveryId: id, context: secret.context }, signal,
      async (posting = true) => { await recheck(); signal.throwIfAborted(); if (posting) dispatched = true }))
    if (typeof external !== 'string' || !external.trim()) fail('channel_receipt_missing')
    const localReceipt = row.provider === 'weixin' && external === 'accepted:' + id
    const result = { id, status: 'sent', ...(localReceipt ? { clientId: id, receipt: 'accepted' } : { externalMsgId: external }) }
    receipt(ctx, row, id, 'sent', { ...summary, ...result }, localReceipt ? null : external)
    ctx.auditOutbound.mirrorDecision(s, id, 'finish', result)
    return { result }
  } catch (e) {
    const error = e.code === 'confirmation_conflict' ? 'channel_already_decided' : reason(e)
    const status = dispatched && !['channel_send_failed', 'channel_upload_failed', 'channel_token_expired'].includes(error) ? 'unknown' : 'failed'
    const result = { id, status, error }
    if (claimed && !ctx.shutdown.signal.aborted) { receipt(ctx, row, id, status, { ...summary, error }); ctx.auditOutbound.mirrorDecision(s, id, 'fail', result) }
    return { result }
  }
}

export async function decideOp(ctx, input, owner, req) {
  const row = account(ctx, input.accountId, owner), s = await scope(ctx, req, input.threadId, input.caseId, true)
  if (row.threadBinding !== s.threadId || row.caseId !== s.caseId) fail('channel_scope_denied', 403)
  if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 20 || !['approve', 'reject', 'preview'].includes(input.action) || (input.action === 'preview' && input.ids.length !== 1)) fail('channel_decision_required')
  const results = []
  for (const id of input.ids) {
    const outcome = await decideOne(ctx, { row, s, id, action: input.action, owner, req })
    if (outcome.preview) return { preview: outcome.preview }
    results.push(outcome.result)
  }
  const statuses = new Set(results.map(r => r.status))
  return { results, status: statuses.size === 1 ? results[0].status : 'partial' }
}

export async function retryOutboxOp(ctx, input, owner, req) {
  const row = account(ctx, input.accountId, owner), s = await scope(ctx, req, input.threadId, input.caseId, true)
  if (row.caseId !== s.caseId || row.threadBinding !== s.threadId) fail('channel_scope_denied', 403)
  assertReady(ctx, row)
  const old = ctx.get("SELECT * FROM channel_messages WHERE id=? AND accountId=? AND direction='outbox' AND status='failed'", input.id, row.id)
  if (!old) fail('channel_retry_forbidden', 409)
  const p = ctx.auditOutbound.mirrorDecision(s, old.id).payload
  if (p.owner !== owner || p.version !== row.sourceVersion || p.conversation !== row.peer) fail('channel_binding_changed', 409)
  const { text, bytes, ...summary } = partItem(await itemFor(ctx, s, p), p.part)
  if (summary.revision !== p.revision || summary.size !== p.size || summary.title !== p.title) fail('channel_revision_changed', 409)
  assertReady(ctx, row)
  if (!ctx.run("UPDATE channel_messages SET status='replaced' WHERE id=? AND status='failed'", old.id).changes) fail('channel_retry_forbidden', 409)
  try {
    const card = ctx.auditOutbound.proposeMirror(s, p)
    receipt(ctx, row, card.id, 'pending', { ...summary, part: p.part })
    return { results: [{ id: card.id, status: 'pending', ...summary }] }
  } catch (error) { ctx.run("UPDATE channel_messages SET status='failed' WHERE id=?", old.id); throw error }
}
