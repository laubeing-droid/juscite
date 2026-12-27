import { WORKSPACE_PREFIX } from './lib/shared.js'
import { noStoreJson } from './infra/auth/utils.js'

const path = WORKSPACE_PREFIX + '/security-events'
const safe = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null

export function createSecurityEvents({ team }) {
  const db = team.securityConnection()
  db.exec('CREATE TABLE IF NOT EXISTS security_events(id INTEGER PRIMARY KEY,event_type TEXT NOT NULL,outcome TEXT NOT NULL,actor TEXT,resource_id TEXT,case_ref TEXT,time INTEGER NOT NULL,request_path TEXT,reason_short TEXT)')
  db.exec('CREATE INDEX IF NOT EXISTS security_case_ref ON security_events(case_ref,id)')
  function recordSecurityEvent({ eventType, actor, resourceId, caseId, outcome = 'ok', reason, route }) {
    try {
      if (!/^(access|team)\.[a-z.-]{1,64}$/.test(eventType)) throw new Error('invalid_security_type')
      const [scope, action] = eventType.split('.')
      const requestPath = `${WORKSPACE_PREFIX}/${scope}/${/^[a-z/-]+$/.test(route || '') ? route : action}`
      const short = /^access_[a-z_]{1,48}$/.test(reason) ? reason : null
      db.prepare('INSERT INTO security_events VALUES(NULL,?,?,?,?,?,?,?,?)')
        .run(eventType, outcome, safe(actor), safe(resourceId), safe(caseId), Date.now(), requestPath, short)
    } catch (cause) {
      throw Object.assign(new Error('security_event_write_failed', { cause }), { status: 503, code: 'security_event_write_failed' })
    }
  }
  team.securityRecorder(recordSecurityEvent)
  function change(event, commit, undo) {
    let changed = false
    try {
      db.exec('BEGIN IMMEDIATE')
      recordSecurityEvent(event)
      const value = commit()
      changed = true
      db.exec('COMMIT')
      return value
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      if (changed) undo?.()
      throw error
    }
  }
  function list(caseId, before) {
    if (caseId && !safe(caseId) || !Number.isSafeInteger(before) || before < 1) throw new RangeError()
    const rows = db.prepare('SELECT * FROM security_events WHERE id<?' + (caseId ? ' AND case_ref=?' : '') + ' ORDER BY id DESC LIMIT 51')
      .all(before, ...(caseId ? [caseId] : []))
    return { events: rows.slice(0, 50), before: rows.length > 50 ? rows[49].id : null }
  }
  return { change, list, recordSecurityEvent }
}

export function mountSecurityEventRoutes(ctx, events, access, team) {
  ctx.effect(() => ctx.connection.fetch.register({
    path, methods: ['GET', 'HEAD'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const session = await access.authorizeRequest(request, { stepUp: true })
        if (!session.ok || !session.authenticated || !session.stepUp ||
          !(team.config() ? ['owner', 'admin'].includes(team.role(session.principalId)) : access.isLocalOwner(session.principalId)))
          return noStoreJson({ ok: false, error: 'security_events_forbidden' }, 403)
        const q = new URL(request.url).searchParams
        return noStoreJson({ ok: true, ...events.list(q.get('caseId'), Number(q.get('before') ?? Number.MAX_SAFE_INTEGER)) })
      } catch (error) {
        return error instanceof RangeError
          ? noStoreJson({ ok: false, error: 'security_cursor_invalid' }, 400)
          : noStoreJson({ ok: false, error: 'security_event_read_failed' }, 503)
      }
    },
  }))
}
