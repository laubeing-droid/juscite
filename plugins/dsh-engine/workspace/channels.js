import { openChannelStore } from './channels/store.js'
import { createChannelWorker } from './channels/worker.js'
import { mountChannelPendingStore } from './channels/channel-actions.js'
import { account, assertReady, authorized, bindingOp, decideOp, endJob, fail, installOp, mirrorOp, reason, retryOutboxOp } from './infra/channels/service-outbound.js'
import { configureOp, deliverOp, inboxOp, listMessagesOp } from './infra/channels/service-inbound.js'

async function handleRoute(ctx, path, input, req) {
  if (ctx.shutdown.signal.aborted) fail('channel_closed', 503)
  const owner = await authorized(ctx, req, req.method === 'POST')
  if (path === 'accounts') {
    const accounts = ctx.all("SELECT id,provider,label,status,sourceVersion,createdAt,threadBinding,caseId,peer FROM channel_accounts WHERE owner=? AND credentialsRef<>'' ORDER BY createdAt DESC", owner)
    return { accounts }
  }
  if (path.startsWith('install/')) return installOp(ctx, path.slice(8), input, owner, req)
  if (path === 'enable' || path === 'disable') return bindingOp(ctx, path, input, owner, req)
  if (path === 'mirror') return mirrorOp(ctx, input, owner, req)
  if (path === 'decide') return decideOp(ctx, input, owner, req)
  if (path === 'receive') return inboxOp(ctx, input, owner, req)
  if (path === 'bindings') return configureOp(ctx, input, owner, req)
  if (path === 'outbox') {
    if (input.provider === 'graph') return { status: 'unsupported', results: [] }
    if (input.action === 'propose') return mirrorOp(ctx, input, owner, req)
    if (input.action === 'retry') return retryOutboxOp(ctx, input, owner, req)
    return decideOp(ctx, input, owner, req)
  }
  if (path === 'inbox' && req.method === 'POST') {
    if (input.confirmed !== true || !input.sourceId) fail('channel_consent_required')
    const row = account(ctx, input.accountId, owner)
    if (input.threadId !== row.threadBinding) fail('channel_scope_denied', 403)
    assertReady(ctx, row)
    return deliverOp(ctx, row, input.sourceId, req, true)
  }
  if (path === 'messages' || path === 'inbox') return listMessagesOp(ctx, path, input, owner, req)
  fail('channel_action_unavailable')
}

export function createChannelsService({
  dataDir, keychain, assertOutbound, materials, sessions, auditOutbound,
  requestOwner, authorize, access, worker = createChannelWorker({ assertOutbound }), timeoutMs = 45000, now = Date.now,
}) {
  const { run, get, all, close, transaction } = openChannelStore(dataDir)
  const jobs = new Map(), pending = new Map(), active = new Map(), delivery = new Map(), shutdown = new AbortController()
  const channelPending = mountChannelPendingStore({ run, get }, { now })
  const ctx = { run, get, all, transaction, jobs, pending, active, delivery, shutdown, channelPending, keychain, materials, sessions, auditOutbound, requestOwner, authorize, access, worker, timeoutMs, now }
  const resolveYuanbaoBinding = threadId => {
    if (!threadId) return null
    const row = get("SELECT id,peer,caseId,sourceVersion FROM channel_accounts WHERE provider='yuanbao' AND threadBinding=? AND status='ready' ORDER BY createdAt DESC LIMIT 1", threadId)
    return row ? { accountId: row.id, peer: row.peer, caseId: row.caseId, sourceVersion: row.sourceVersion } : null
  }
  return {
    handle: (path, input, req) => handleRoute(ctx, path, input, req),
    resolveYuanbaoBinding,
    close() { shutdown.abort(); for (const job of jobs.values()) endJob(ctx, job, 'cancelled'); close() },
  }
}

export function mountChannelRoutes(ctx, { service, apiRoute, json }) {
  for (const path of ['accounts', 'messages', 'install/qr', 'install/poll', 'install/cancel', 'enable', 'disable', 'receive', 'mirror', 'decide', 'bindings', 'inbox', 'outbox']) {
    apiRoute('/channels/' + path, path === 'inbox' ? ['GET', 'POST'] : ['accounts', 'messages'].includes(path) ? ['GET', 'HEAD'] : ['POST'], async request => {
      try {
        const origin = request.headers.get('origin')
        if (origin && origin !== new URL(request.url).origin) fail('channel_origin_denied', 403)
        const data = await service.handle(path, request.method === 'POST' ? await request.json() : Object.fromEntries(new URL(request.url).searchParams), request)
        return json({ ok: true, ...data })
      } catch (error) { return json({ ok: false, error: reason(error) }, error.workspaceStatus || error.status || 400) }
    })
  }
  ctx.effect(() => () => service.close())
}
