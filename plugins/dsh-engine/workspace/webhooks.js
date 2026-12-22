import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { createWebNetwork } from './web-network.mjs'
import { mountRegistry, openRegistry, rejectIntegration as fail } from './integrations.js'

const events = ['document.created','document.sent','document.completed','document.cancelled','document.signed',
  'document.rejected','document.state_updated','document.comment_added','document.deleted','document.reminder_sent',
  'pipeline.completed','pipeline.failed','pipeline.partially_completed','case.completed']
const metadata = ['caseId','documentId','status','revision','count','durationMs','pageCount','sizeBytes']
const delays = [30000, 120000, 600000]
const safeId = x => typeof x === 'string' && /^[\w.-]{1,100}$/.test(x)
const sample = { caseId:'sample-case', documentId:'sample-document', status:'completed', revision:1 }
const secret = () => randomBytes(32).toString('hex')
const unique = (values, valid) => {
  if (!Array.isArray(values) || !values.length || values.length > 100 || !values.every(valid)) fail('webhook_scope_invalid')
  return [...new Set(values)]
}
export function webhookBody(url, envelope) {
  const target = new URL(url)
  if (target.origin !== 'https://discord.com' || !/^\/api\/webhooks\/[^/]+\/[^/]+/.test(target.pathname))
    return JSON.stringify(envelope)
  const fields = Object.entries(envelope.data)
  return JSON.stringify({ allowed_mentions:{parse:[]}, embeds:[{title:envelope.event,
    fields:fields.slice(0,25).map(([name,value]) => ({name,value:String(value)})),
    footer:{text:envelope.eventId + (fields.length > 25 ? ' · 已截断至 25 项' : '')} }] })
}

export function createWebhooksService({ dataDir, keychain, assertOutbound, registry,
  fetchExternal, isAutomationOwner = () => true,
  retryDelays = delays, timeoutMs = 15000 }) {
  const transport = fetchExternal ?? createWebNetwork({ loopbackPorts:new Set(), maxResponseBytes:65536 }).fetch
  const db = openRegistry(dataDir,'webhooks')
  db.exec("CREATE TABLE IF NOT EXISTS hooks(id TEXT PRIMARY KEY, tenant TEXT, url TEXT, events TEXT, scopeJson TEXT, enabled INTEGER, secretRef TEXT, createdAt TEXT, revision INTEGER, binding TEXT);" +
    "CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, tenant TEXT, hookId TEXT, eventId TEXT, attemptNo INTEGER, startedAt TEXT, finishedAt TEXT, durationMs INTEGER, statusCode INTEGER, result TEXT CHECK(result IN('delivered','failed','unknown')), error TEXT, revision INTEGER, payload TEXT, retryAt INTEGER, retryIndex INTEGER, UNIQUE(hookId,eventId,attemptNo));" +
    'CREATE INDEX IF NOT EXISTS attempt_scope ON attempts(tenant,hookId,startedAt)')
  const timers = new Map(), active = new Map(), editing = new Set()
  let closed = false
  const scopeNow = registry.currentScope
  function read(id, scope) {
    const row = db.prepare('SELECT * FROM hooks WHERE id=? AND tenant=?').get(id,scope)
    if (!row || scope !== scopeNow()) fail('webhook_missing',404)
    return { ...row, enabled:!!row.enabled, events:JSON.parse(row.events), scope:JSON.parse(row.scopeJson) }
  }
  function cancel(id) {
    db.prepare('UPDATE attempts SET retryAt=NULL WHERE hookId=?').run(id)
    for (const [key,t] of timers) if (t.id === id) {
      clearTimeout(t.timer)
      timers.delete(key)
    }
    for (const item of active.values()) if (item.id === id) item.controller.abort()
  }
  const unsubscribe = registry.onInvalidate(binding => {
    for (const {id} of db.prepare('SELECT id FROM hooks WHERE binding=?').all(binding)) {
      cancel(id)
      db.prepare('UPDATE hooks SET enabled=0,revision=revision+1 WHERE id=?').run(id)
    }
  })
  const present = ({id,url,events,scope,enabled,createdAt}) => ({id,url,events,scope,enabled,createdAt,
    latest:db.prepare('SELECT result FROM attempts WHERE hookId=? ORDER BY rowid DESC LIMIT 1').get(id)?.result})
  async function vault(ref) {
    const value = await keychain?.get(ref)
    if (!value) fail('keychain_unavailable',503)
    return JSON.parse(value)
  }
  async function edit(action, input, tenant = scopeNow()) {
    const create = action === 'create', id = create ? randomUUID() : input.id
    if (editing.has(id)) fail('webhook_busy',409)
    const before = create ? null : read(id,tenant)
    editing.add(id)
    try {
      if (action === 'delete') {
        cancel(id)
        db.prepare('UPDATE hooks SET enabled=0,revision=revision+1 WHERE id=?').run(id)
        await keychain.delete(before.secretRef)
        db.prepare('DELETE FROM hooks WHERE id=?').run(id)
        return { deleted:true }
      }
      if (action === 'toggle') {
        if (typeof input.enabled !== 'boolean') fail('webhook_toggle_invalid')
        if (input.enabled) {
          const {url} = await vault(before.secretRef)
          await assertOutbound(new URL(url).hostname)
          if (before.binding && !await registry.active(before.scope.provider,before.events[0],tenant,before.scope.profileId))
            fail('subscription_disabled')
        }
        cancel(id)
        db.prepare('UPDATE hooks SET enabled=?,revision=revision+1 WHERE id=? AND revision=?').run(+input.enabled,id,before.revision)
        return present(read(id,tenant))
      }
      const update = action === 'update'
      const requested = create || update ? input.scope ?? before?.scope : before.scope
      const scope = { caseIds:unique(requested?.caseIds,safeId), fields:unique(requested.fields,x => metadata.includes(x)),
        deliver_only:requested.deliver_only !== false,
        skills:requested.skills?.length ? unique(requested.skills,safeId) : [] }
      const selected = create || update ? input.events ?? before?.events : before.events
      let binding = null
      if (requested.provider) {
        scope.provider = requested.provider
        scope.profileId = requested.profileId ?? 'default'
        if (!Array.isArray(selected) || selected.length !== 1) fail('webhook_provider_event_required')
        binding = registry.binding(scope.provider,selected[0],tenant,scope.profileId)
      } else unique(selected,x => events.includes(x))
      const ref = before?.secretRef ?? 'workspace.webhooks.' + id
      const keys = create ? {secret:secret()} : await vault(ref)
      const changedTarget = update && input.url !== undefined && input.url !== keys.url
      const issueSecret = action === 'rotate' || changedTarget
      if (issueSecret) keys.secret = secret()
      if (create || update) {
        if (input.url !== undefined) keys.url = input.url
        if (input.authorization !== undefined) {
          if (typeof input.authorization !== 'string' || input.authorization.length > 4096 || /[\r\n]/.test(input.authorization))
            fail('authorization_invalid')
          keys.authorization = input.authorization
        } else if (changedTarget) delete keys.authorization
      }
      if (typeof keys.url !== 'string' || keys.url.length > 4096 || !URL.canParse(keys.url)) fail('webhook_url_invalid')
      const target = new URL(keys.url)
      if (target.username || target.password || target.hash ||
          !(target.protocol === 'https:' || (fetchExternal && target.protocol === 'http:' && target.hostname === '127.0.0.1')))
        fail('webhook_url_invalid')
      if (!keychain) fail('keychain_unavailable',503)
      cancel(id)
      if (!create) db.prepare('UPDATE hooks SET enabled=0,revision=revision+1 WHERE id=?').run(id)
      await keychain.set(ref,JSON.stringify(keys))
      db.prepare('INSERT OR REPLACE INTO hooks VALUES(?,?,?,?,?,0,?,?,?,?)')
        .run(id,tenant,target.origin,JSON.stringify(selected),JSON.stringify(scope),ref,
          before?.createdAt || new Date().toISOString(),(before?.revision || 0)+1,binding)
      return { ...present(read(id,tenant)), ...(create || issueSecret ? {secret:keys.secret} : {}) }
    } finally { editing.delete(id) }
  }
  function schedule(row) {
    const timer = setTimeout(() => {
      timers.delete(row.id)
      retry({id:row.id},row.tenant,true).catch(() => {
        if (!closed) db.prepare("UPDATE attempts SET retryAt=NULL,error='retry_blocked' WHERE id=?").run(row.id)
      })
    },Math.max(0,row.retryAt-Date.now()))
    timer.unref()
    timers.set(row.id,{id:row.hookId,timer})
  }
  for (const row of db.prepare('SELECT * FROM attempts WHERE retryAt IS NOT NULL').all()) schedule(row)
  async function deliverWebhook(hook, envelope, previous, index = 0) {
    const {id,tenant,revision} = hook
    const key = id + ':' + envelope.eventId
    if (!hook.enabled || active.has(key) || editing.has(id)) fail('webhook_unavailable',409)
    // P14-W53（A0495）：个人多设备同步启用后仅主力设备执行外部 webhook 推送；身份不可读按 false 暂停
    let ownerAllowed = false
    try { ownerAllowed = Boolean(isAutomationOwner()) } catch { ownerAllowed = false }
    if (!ownerAllowed) fail('not_automation_owner', 409)
    const controller = new AbortController()
    active.set(key,{id,controller})
    try {
      const keys = await vault(hook.secretRef)
      const target = new URL(keys.url)
      try { await assertOutbound(target.hostname) }
      catch { fail('webhook_outbound_denied',403) }
      if (hook.binding && !await registry.active(hook.scope.provider,hook.events[0],tenant,hook.scope.profileId))
        fail('subscription_disabled',409)
      if (controller.signal.aborted || read(id,tenant).revision !== revision || editing.has(id)) fail('webhook_changed',409)
      const body = webhookBody(keys.url,envelope)
      const headers = { 'content-type':'application/json',
        'x-juscite-signature':'sha256=' + createHmac('sha256',keys.secret).update(body).digest('hex') }
      if (keys.authorization) headers.authorization = keys.authorization
      const start = Date.now(), attempt = randomUUID(), attemptNo = (previous?.attemptNo || 0)+1
      // A crash after dispatch must never be mistaken for a confirmed failure.
      db.prepare("INSERT INTO attempts VALUES(?,?,?,?,?,?,NULL,NULL,NULL,'unknown','incomplete',?,?,NULL,?)")
        .run(attempt,tenant,id,envelope.eventId,attemptNo,new Date(start).toISOString(),revision,JSON.stringify(envelope),index)
      if (previous) {
        clearTimeout(timers.get(previous.id)?.timer)
        timers.delete(previous.id)
        db.prepare('UPDATE attempts SET retryAt=NULL WHERE id=?').run(previous.id)
      }
      let statusCode = null, result = 'unknown', error = null
      const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(timeoutMs)])
      try {
        const response = await transport(keys.url,{method:'POST',headers,body,signal,redirect:'error'})
        statusCode = response.status
        result = statusCode >= 200 && statusCode < 300 ? 'delivered' : 'failed'
        if (result === 'failed') error = 'http_' + statusCode
      } catch (e) {
        if (['web_private_blocked','web_url_blocked','web_redirect_blocked'].includes(e.message)) {
          result = 'failed'
          error = 'target_blocked'
        } else if ((e.code || e.cause?.code) === 'ECONNREFUSED') { result = 'failed'; error = 'connection_refused' }
        else error = signal.aborted ? controller.signal.aborted ? 'cancelled' : 'timeout' : 'delivery_uncertain'
      }
      if (closed) return {result:'unknown'}
      const end = Date.now(), retryAt = result === 'failed' && error !== 'target_blocked' && !controller.signal.aborted && index < 3 ? end + retryDelays[index] : null
      if (result === 'failed' && index === 3) error += '_retries_exhausted'
      db.prepare('UPDATE attempts SET finishedAt=?,durationMs=?,statusCode=?,result=?,error=?,retryAt=? WHERE id=?')
        .run(new Date(end).toISOString(),end-start,statusCode,result,error,retryAt,attempt)
      if (retryAt) schedule({id:attempt,hookId:id,retryAt,tenant})
      return {id:attempt,eventId:envelope.eventId,attemptNo,result,statusCode,error}
    } finally { active.delete(key) }
  }
  function retry({id}, tenant = scopeNow(), automatic = false) {
    const old = db.prepare('SELECT * FROM attempts WHERE id=? AND tenant=?').get(id,tenant)
    if (!old || old.result === 'delivered' || (automatic && !old.retryAt) ||
      db.prepare('SELECT 1 FROM attempts WHERE hookId=? AND eventId=? AND attemptNo>?').get(old.hookId,old.eventId,old.attemptNo))
      fail('attempt_not_retryable',409)
    const hook = read(old.hookId,tenant)
    if (hook.revision !== old.revision) fail('webhook_changed',409)
    return deliverWebhook(hook,JSON.parse(old.payload),old,automatic ? old.retryIndex + 1 : 0)
  }
  function list(tenant = scopeNow()) {
    return { events, metadata, hooks:db.prepare('SELECT id FROM hooks WHERE tenant=?').all(tenant).map(r => present(read(r.id,tenant))) }
  }
  function stats({hookId = null} = {},tenant = scopeNow()) {
    const filter = ' WHERE a.tenant=? AND (? IS NULL OR a.hookId=?)'
    const totals = db.prepare('SELECT result,count(*) AS count FROM attempts a' + filter + ' GROUP BY result').all(tenant,hookId,hookId)
    const attempts = db.prepare('SELECT a.id,a.hookId,a.eventId,a.attemptNo,a.startedAt,a.finishedAt,a.durationMs,a.statusCode,a.result,a.error,a.retryAt,' +
      "(a.finishedAt IS NOT NULL OR a.error='incomplete') AND a.result!='delivered' AND h.enabled=1 AND h.revision=a.revision AND " +
      'NOT EXISTS(SELECT 1 FROM attempts b WHERE b.hookId=a.hookId AND b.eventId=a.eventId AND b.attemptNo>a.attemptNo) AS retryable ' +
      'FROM attempts a LEFT JOIN hooks h ON a.hookId=h.id' + filter + ' ORDER BY a.rowid DESC LIMIT 200').all(tenant,hookId,hookId)
    return {totals,attempts}
  }
  async function emitEvent(event, payload, tenant = scopeNow()) {
    const delivered = [], eventId = randomUUID()
    for (const view of list(tenant).hooks) {
      const hook = read(view.id,tenant)
      if (!hook.enabled || !hook.events.includes(event) || !hook.scope.caseIds.includes(payload.caseId) ||
          (hook.scope.provider || null) !== (payload.provider || null) ||
          (hook.scope.profileId || 'default') !== (payload.profileId || 'default')) continue
      const data = {}
      for (const field of hook.scope.fields) {
        const value = payload[field]
        if (['caseId','documentId','status'].includes(field) ? safeId(value) : Number.isSafeInteger(value)) data[field] = value
      }
      try { delivered.push(await deliverWebhook(hook,{event,eventId,data})) }
      catch (e) { delivered.push({hookId:hook.id,error:e.integrationError ? e.message : 'delivery_blocked'}) }
    }
    return delivered
  }
  return {
    list, stats, edit, retry, emitEvent,
    async test({id},tenant = scopeNow()) {
      const preview = {event:'test',eventId:randomUUID(),data:sample}
      return {preview,attempt:await deliverWebhook(read(id,tenant),preview)}
    },
    close() {
      closed = true
      unsubscribe()
      for (const item of active.values()) item.controller.abort()
      for (const item of timers.values()) clearTimeout(item.timer)
      db.close()
    },
  }
}

export function mountWebhookRoutes(ctx,{service,authorize}) {
  const writes = {}
  for (const action of ['create','update','delete','toggle','rotate']) writes[action] = (input,scope) => service.edit(action,input,scope)
  mountRegistry(ctx,'webhooks',authorize,{list:(_,s) => service.list(s),stats:service.stats},{
    ...writes, test:service.test, retry:service.retry,
    emit(input,scope) {
      if (input.confirmMetadata !== true || !events.includes(input.event)) fail('manual_confirmation_required',403)
      return service.emitEvent(input.event,input.payload,scope)
    },
  })
}
