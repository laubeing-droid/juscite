import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { keyDigest } from '../../api-keys.js'
import { createSessionSnapshotService } from '../../session-snapshot.js'
import { opaqueToken } from './utils.js'

const ROLES = ['viewer', 'suggestor', 'editor']
const ATTACH_EXTS = new Set(['.pdf', '.docx', '.txt', '.xlsx', '.png', '.jpg', '.jpeg'])
const objectKey = (row) => ({ kind: row.kind, resourceId: row.resourceId })

const GUEST_SCHEMA = `
  CREATE TABLE IF NOT EXISTS guest_grants(
    id TEXT PRIMARY KEY,principalId TEXT,issuer TEXT,kind TEXT,resourceId TEXT,caseId TEXT,role TEXT,
    status TEXT,invitation TEXT UNIQUE,credential TEXT UNIQUE,expiresAt INTEGER,selection TEXT,
    attachment TEXT,generation INTEGER DEFAULT 1);
  CREATE TRIGGER IF NOT EXISTS share_departure AFTER UPDATE OF disabledAt ON principals
    WHEN NEW.disabledAt IS NOT NULL BEGIN
    UPDATE guest_grants SET status='revoked',credential=NULL,invitation=NULL WHERE issuer=NEW.id;
  END;`

const PRIVATE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS private_access(principalId TEXT PRIMARY KEY);
  CREATE TRIGGER IF NOT EXISTS share_demoted AFTER UPDATE OF role ON memberships WHEN NEW.role<>'admin' BEGIN
    DELETE FROM private_access WHERE principalId=NEW.principalId;
    DELETE FROM private_opens WHERE principalId=NEW.principalId;
  END;
  CREATE TRIGGER IF NOT EXISTS share_removed AFTER DELETE ON memberships BEGIN
    DELETE FROM private_access WHERE principalId=OLD.principalId;
    DELETE FROM private_opens WHERE principalId=OLD.principalId;
  END;
  CREATE TRIGGER IF NOT EXISTS share_disabled AFTER UPDATE OF disabledAt ON principals WHEN NEW.disabledAt IS NOT NULL BEGIN
    DELETE FROM private_access WHERE principalId=NEW.id;
    DELETE FROM private_opens WHERE principalId=NEW.id;
  END;
  CREATE TRIGGER IF NOT EXISTS share_acl_removed AFTER DELETE ON resource_acls WHEN OLD.role='owner' BEGIN
    DELETE FROM private_opens WHERE (kind=OLD.kind AND resourceId=OLD.resourceId) OR
      (OLD.kind='case' AND (kind,resourceId) IN (SELECT kind,resourceId FROM resources WHERE caseId=OLD.resourceId));
  END;
  CREATE TRIGGER IF NOT EXISTS share_acl_changed AFTER UPDATE ON resource_acls WHEN OLD.role='owner' BEGIN
    DELETE FROM private_opens WHERE (kind=OLD.kind AND resourceId=OLD.resourceId) OR
      (OLD.kind='case' AND (kind,resourceId) IN (SELECT kind,resourceId FROM resources WHERE caseId=OLD.resourceId));
  END;`

const guestBinding = (g, actor, row, caseId, issuing = false) => ({
  org: g.organization?.(), issuer: actor.id, caseId, issuing,
  id: row.id, principalId: row.principalId, role: row.role, expiresAt: row.expiresAt,
})

function checkOwned(g, actor, row, issuing = false) {
  const { ports } = g
  const parent = ports.resource(row.kind === 'attachment' ? { kind: 'case', resourceId: row.caseId } : row)
  if (ports.roleFor(actor, parent) !== 'owner' || !ports.allowed(actor, 'export', parent)) ports.fail('share_not_owned', 403)
  if (row.kind === 'attachment') return g.readCaseRow(actor, parent.resourceId, 'export').id
  const caseId = parent.caseId || null
  if (caseId) g.readCaseRow(actor, caseId, 'export')
  if (row.kind === 'chat') {
    const chat = g.threadRead.getThread(row.resourceId)
    if (!chat || chat.status === 'archived' || (chat.case_id || null) !== caseId) ports.fail('share_thread_unavailable', 404)
  } else if (row.kind === 'document') {
    if (g.documents().inspect(row.resourceId, guestBinding(g, actor, row, caseId, issuing)).caseId !== caseId) ports.fail('share_document_unavailable', 404)
  } else ports.fail('share_kind_denied', 403)
  return caseId
}

function readAttachment(g, caseId, relative) {
  const { fail } = g.ports
  if (typeof relative !== 'string' || /[:\\\0]/.test(relative) || relative.split('/').some((p) => !p || p === '.' || p === '..')) {
    fail('share_attachment_unavailable', 404)
  }
  const root = resolve(process.env.JUSCITE_CASES_REGISTRY_ROOT || join(g.dataDir, 'modules', 'juscite.cases.registry', 'cases'), caseId)
  const file = g.resolveInside(root, relative)
  if (file !== resolve(root, relative)) fail('share_attachment_unavailable', 404)
  const stats = statSync(file)
  if (!stats.isFile() || stats.size > 64 * 1024 * 1024 || !ATTACH_EXTS.has(extname(file).toLowerCase())) fail('share_attachment_unavailable', 404)
  return readFileSync(file)
}

function guestSnapshot(g, { actor, input }) {
  checkOwned(g, actor, { kind: 'chat', resourceId: input.threadId })
  const result = g.snapshots.exportSnapshot(input)
  return { ...result, previewVersion: keyDigest(JSON.stringify(result.snapshot)) }
}

function guestOwnerRoute(g, { actor, input, write }) {
  const { schema, get, all, run, fail, required, audit } = g.ports
  schema(GUEST_SCHEMA)
  if (!write) return { enabled: g.enabled(), grants: all('SELECT id,principalId,kind,resourceId,role,status,expiresAt FROM guest_grants WHERE issuer=?', actor.id) }
  if (input.action === 'choices') {
    checkOwned(g, actor, { kind: 'chat', resourceId: input.threadId })
    return { messages: g.threadRead.listItemsOfThread(input.threadId).map((item) => ({ id: item.id, kind: item.kind, text: item.text.slice(0, 160) })) }
  }
  if (input.action === 'issue') {
    if (!g.enabled()) fail('share_local_only', 409)
    const caseId = checkOwned(g, actor, input, true)
    if (!ROLES.includes(input.role) || !Number.isSafeInteger(input.expiresAt) || input.expiresAt <= Date.now()) fail('share_invite_invalid')
    const { kind, resourceId, role, expiresAt } = input
    let selection = null, version = null
    if (kind === 'chat') {
      const preview = guestSnapshot(g, { actor, input: { threadId: resourceId, include: input.include } })
      if (input.previewVersion !== preview.previewVersion) fail('share_preview_required', 409)
      selection = JSON.stringify({ include: input.include, version: preview.previewVersion })
    }
    if (kind === 'attachment') version = keyDigest(readAttachment(g, caseId, resourceId))
    const id = randomUUID(), principalId = randomUUID(), token = opaqueToken(32)
    run(`INSERT INTO guest_grants(id,principalId,issuer,kind,resourceId,caseId,role,status,invitation,expiresAt,selection,attachment)
      VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?)`, id, principalId, actor.id, kind, resourceId, caseId, role, keyDigest(token), expiresAt, selection, version)
    audit(actor, 'guest.issue', input, null, { id, role, expiresAt })
    return { id, principalId, token }
  }
  const id = required(input.id)
  const row = get('SELECT * FROM guest_grants WHERE id=? AND issuer=?', id, actor.id)
  if (!row) fail('share_not_found', 404)
  if (input.action === 'revoke') run("UPDATE guest_grants SET credential=NULL,invitation=NULL,status='revoked',generation=generation+1 WHERE id=?", id)
  else if (input.action === 'role' && ROLES.includes(input.role) && row.status !== 'revoked' && row.expiresAt > Date.now()) {
    checkOwned(g, actor, row)
    run('UPDATE guest_grants SET role=?,generation=generation+1 WHERE id=?', input.role, id)
  } else fail('share_action_invalid')
  audit(actor, 'guest.' + input.action, row, null, { id, role: input.role })
  return { id }
}

function verifyGuest(g, token, exchange = false) {
  const { get, member, fail } = g.ports
  if (!g.enabled() || !token) fail('share_credential_required', 401)
  if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='guest_grants'")) fail('share_credential_invalid', 403)
  const row = get('SELECT * FROM guest_grants WHERE ' + (exchange ? 'invitation' : 'credential') + '=?', keyDigest(token))
  if (!row || row.status !== (exchange ? 'pending' : 'accepted') || row.expiresAt <= Date.now()) fail('share_credential_invalid', 403)
  if (checkOwned(g, member(row.issuer), row) !== row.caseId) fail('share_scope_changed', 403)
  return row
}

function exchangeGuest(g, token) {
  if (!g.enabled()) g.ports.fail('share_unavailable', 503)
  return g.ports.transaction(() => {
    const row = verifyGuest(g, token, true), credential = opaqueToken(32)
    g.ports.run("UPDATE guest_grants SET invitation=NULL,credential=?,status='accepted' WHERE id=?", keyDigest(credential), row.id)
    return { credential, role: row.role, ...objectKey(row) }
  })
}

async function operateGuest(g, token, input, write, signal) {
  const { member, fail } = g.ports
  const row = verifyGuest(g, token)
  if (input.kind !== row.kind || input.resourceId !== row.resourceId) fail('share_scope_denied', 403)
  if (write ? (!input.action || input.action === 'read') : input.action !== 'read') fail('share_action_denied', 403)
  if (row.kind === 'document') {
    const result = await g.documents().execute(row.resourceId, input, () => {
      const latest = verifyGuest(g, token)
      if (latest.generation !== row.generation) fail('share_scope_changed', 403)
      return { ...guestBinding(g, member(latest.issuer), latest, latest.caseId), author: '协作者 ' + row.principalId }
    }, signal)
    return { ...result, role: row.role }
  }
  if (write) fail('share_read_only', 403)
  if (row.kind === 'chat') {
    const { include, version } = JSON.parse(row.selection)
    const result = g.snapshots.exportSnapshot({ threadId: row.resourceId, include })
    if (keyDigest(JSON.stringify(result.snapshot)) !== version) fail('share_snapshot_changed', 409)
    return result
  }
  const bytes = readAttachment(g, row.caseId, row.resourceId)
  if (keyDigest(bytes) !== row.attachment) fail('share_attachment_changed', 409)
  return { fileName: basename(row.resourceId), base64: bytes.toString('base64') }
}

function guestEvents(g, token) {
  const initial = verifyGuest(g, token), encode = new TextEncoder()
  let timer
  return new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encode.encode('event: ready\ndata: {}\n\n'))
      timer = setInterval(() => {
        try {
          if (verifyGuest(g, token).generation !== initial.generation) throw Error('share_changed')
          controller.enqueue(encode.encode(': active\n\n'))
        } catch { clearInterval(timer); controller.close() }
      }, 1000)
    },
    cancel() { clearInterval(timer) },
  }), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
}

export function createGuestAccessService(ports, opts) {
  const g = { ports, ...opts, snapshots: createSessionSnapshotService({ threadRead: opts.threadRead }) }
  return {
    ownerRoute: (args) => guestOwnerRoute(g, args),
    snapshot: (args) => guestSnapshot(g, args),
    operate: (token, input, write, signal) => operateGuest(g, token, input, write, signal),
    exchange: (token) => exchangeGuest(g, token),
    events: (token) => guestEvents(g, token),
  }
}

function readPrivateActive(p, actor, row) {
  if (!p.ports.get(`SELECT 1 FROM resource_acls a JOIN principals p ON p.id=a.principalId
    WHERE p.disabledAt IS NULL AND a.kind=? AND a.resourceId=? AND a.role='owner'`,
    row.caseId ? 'case' : row.kind, row.caseId || row.resourceId)) return
  const liveCase = (id) => { const c = p.readCaseRow(actor, id, 'private'); return (!c.deleted_at && c.case_status !== 'archived') ? c : undefined }
  if (row.caseId && !liveCase(row.caseId)) return
  if (row.kind === 'case') {
    const c = liveCase(row.resourceId)
    return c ? { title: c.title, caseNumber: c.case_no, party: c.party, status: c.case_status } : undefined
  }
  if (row.kind === 'document') {
    const doc = p.documents().inspect(row.resourceId)
    return doc.caseId === (row.caseId || null) ? doc : undefined
  }
  if (row.kind === 'chat') {
    const chat = p.threadRead.getThread(row.resourceId)
    return (chat && chat.status !== 'archived' && (chat.case_id || null) === (row.caseId || null)) ? chat : undefined
  }
}

function privateRouteImpl(p, { actor, input, write, session }) {
  const { schema, get, all, run, member, resource, fail, audit, required } = p.ports
  schema(PRIVATE_SCHEMA)
  if (write && input.action === 'permit') {
    if (actor.role !== 'owner' || !session.stepUp) fail('team_forbidden', 403)
    const id = required(input.principalId)
    if (member(id).role !== 'admin' || typeof input.enabled !== 'boolean') fail('private_admin_required', 403)
    if (input.enabled) run('INSERT OR IGNORE INTO private_access VALUES(?)', id)
    else { run('DELETE FROM private_access WHERE principalId=?', id); run('DELETE FROM private_opens WHERE principalId=?', id) }
    audit(actor, 'private.permit', {}, null, { principalId: id, enabled: input.enabled })
    return { principalId: id, enabled: input.enabled }
  }
  if (actor.role !== 'admin' || !get('SELECT 1 FROM private_access WHERE principalId=?', actor.id)) fail('private_access_required', 403)
  if (!write) {
    const rows = all("SELECT rowid,* FROM resources WHERE kind IN ('case','document','chat') AND rowid>? ORDER BY rowid LIMIT 51", Number(input.after) || 0)
    const items = []
    for (const row of rows.slice(0, 50)) {
      try { if (readPrivateActive(p, actor, row)) items.push(objectKey(row)) }
      catch (error) { if (error.status !== 404 && error.workspaceStatus !== 404) throw error }
    }
    return { items, after: rows.length > 50 ? rows[49].rowid : null }
  }
  const row = resource(input), args = [actor.id, row.kind, row.resourceId]
  const where = 'principalId=? AND kind=? AND resourceId=? AND closedAt IS NULL'
  if (input.action === 'close') {
    if (run('UPDATE private_opens SET closedAt=? WHERE ' + where, Date.now(), ...args).changes) audit(actor, 'private.close', row)
    return { opened: false }
  }
  let content
  try { content = readPrivateActive(p, actor, row) } catch (error) { if (error.status !== 404 && error.workspaceStatus !== 404) throw error }
  if (!content) { run('DELETE FROM private_opens WHERE ' + where, ...args); return { denied: true } }
  if (input.action === 'open') {
    if (!get('SELECT 1 FROM private_opens WHERE ' + where, ...args)) { run('INSERT INTO private_opens VALUES(?,?,?,?,NULL)', ...args, Date.now()); audit(actor, 'private.open', row) }
    return { opened: true }
  }
  if (input.action !== 'read' || !get('SELECT 1 FROM private_opens WHERE ' + where, ...args)) fail('private_open_required', 403)
  audit(actor, 'private.read', row)
  if (row.kind === 'chat') return createSessionSnapshotService({ threadRead: p.threadRead }).exportSnapshot({ threadId: row.resourceId, include: input.include ?? p.threadRead.listItemsOfThread(row.resourceId).map((i) => i.id) })
  if (row.kind === 'document') return p.documents().readPrivate(row.resourceId)
  return { content }
}

export function createPrivateContentService(ports, opts) {
  const p = { ports, ...opts }
  return (args) => privateRouteImpl(p, args)
}
