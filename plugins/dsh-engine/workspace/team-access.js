import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createApiKeyService, fail, keyDigest } from './api-keys.js'
import { documentAccessAllows, documentRequiredRole, accessAllows, accessDenialReason } from './upstream/acl-matrix/access.matrix.js'
import { openSqlite } from './infra/common.js'
import { runTx } from './infra/auth/utils.js'
import { dispatchTeamAction, handleTeamHttpRequest } from './infra/auth/team-handlers.js'

/** A0124: canonical email normalization (trim + lowercase). */
export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase()

const PREFIX = '/api/juscite-workspace/team/'
const ACTIONS = { viewer: ['read', 'export'], editor: ['read', 'write', 'export'], owner: ['read', 'write', 'export', 'manage', 'delete'], deny: [] }
const KINDS = ['case', 'document', 'chat', 'skill', 'tabular_review', 'questionnaire', 'calendar', 'mailbox', 'invoicePool', 'schedule-link', 'calc', 'wiki']
const DOC_ACTION_MAP = { read: 'read_document', view: 'read_document', write: 'edit_document', edit: 'edit_document', export: 'export_document', manage: 'assign_document_role', delete: 'delete_document' }
const MEMBER_QUERY = 'SELECT p.*,m.role FROM principals p JOIN memberships m ON m.principalId=p.id'
const SECURITY_ACTION_RE = /^(enable|disable|role|register|grant|leave|policy|private\.(permit|open|close)|key\.(create|revoke|delete)|invite\.revoke|guest\.(issue|revoke)|group\.(add|remove|delete))$/

const TEAM_SCHEMA = `
  CREATE TABLE IF NOT EXISTS principals(id TEXT PRIMARY KEY,displayName TEXT,emailNorm TEXT UNIQUE,disabledAt INTEGER,createdAt INTEGER);
  CREATE TABLE IF NOT EXISTS memberships(principalId TEXT PRIMARY KEY REFERENCES principals,role TEXT CHECK(role IN ('owner','admin','member')));
  CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY REFERENCES principals,username TEXT COLLATE NOCASE UNIQUE,account TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY,emailNorm TEXT,role TEXT,tokenHash TEXT UNIQUE,generation INTEGER,status TEXT,expiresAt INTEGER,createdAt INTEGER,acceptedBy TEXT,issuedBy TEXT);
  CREATE TABLE IF NOT EXISTS access_requests(id TEXT PRIMARY KEY,principalId TEXT,kind TEXT,resourceId TEXT,status TEXT,decidedBy TEXT,decidedAt INTEGER,createdAt INTEGER);
  CREATE TABLE IF NOT EXISTS role_groups(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS group_members(groupId TEXT REFERENCES role_groups ON DELETE CASCADE,principalId TEXT REFERENCES principals,PRIMARY KEY(groupId,principalId));
  CREATE TABLE IF NOT EXISTS resources(kind TEXT,resourceId TEXT,caseId TEXT,PRIMARY KEY(kind,resourceId));
  CREATE TABLE IF NOT EXISTS resource_acls(kind TEXT,resourceId TEXT,principalId TEXT,role TEXT,grantedBy TEXT,createdAt INTEGER,PRIMARY KEY(kind,resourceId,principalId));
  CREATE TABLE IF NOT EXISTS private_opens(principalId TEXT,kind TEXT,resourceId TEXT,openedAt INTEGER,closedAt INTEGER);
  CREATE TABLE IF NOT EXISTS team_prefs(id INTEGER PRIMARY KEY CHECK(id=1),organizationId TEXT UNIQUE,localAccount TEXT,model TEXT,logo TEXT);
  CREATE TABLE IF NOT EXISTS data_policy(id INTEGER PRIMARY KEY CHECK(id=1),allowMemberExports INTEGER,allowMemberDeletes INTEGER);
  CREATE TABLE IF NOT EXISTS audit_events(id INTEGER PRIMARY KEY,action TEXT,kind TEXT,resourceId TEXT,actor TEXT,declaredAuthor TEXT,before TEXT,after TEXT,result TEXT,createdAt INTEGER);
  CREATE TABLE IF NOT EXISTS api_keys(id TEXT PRIMARY KEY,principalId TEXT,keyHash TEXT UNIQUE,last4 TEXT,scope TEXT,expiresAt INTEGER,revokedAt INTEGER,createdBy TEXT,createdAt INTEGER);
`

const required = (value, limit = 128) => {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0')) fail('team_input_invalid')
  return value.trim()
}
const emailOf = (value) => {
  const email = required(value, 254).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('team_email_invalid')
  return email
}
const objectOf = (input) => {
  if (!KINDS.includes(input.kind)) fail('team_kind_invalid')
  return { kind: input.kind, resourceId: required(input.resourceId) }
}

function openTeamDb(s, create = false) {
  if (s.closed) fail('team_unavailable', 503)
  if (s.db) return true
  if (!create && !existsSync(s.file)) return false
  const connection = openSqlite(s.file, { busyTimeout: 4000 })
  try {
    connection.exec(TEAM_SCHEMA)
    s.keys = createApiKeyService(connection)
    s.db = connection
    return true
  } catch (error) { connection.close(); throw error }
}

function resolveOrgContentRole(s, actor, row, options = {}) {
  const meta = { documentRole: options.documentRole ?? null, documentLifecycle: options.documentLifecycle ?? null }
  if (!row) return { role: 'deny', source: 'none', via: null, ...meta }
  const q = `SELECT role FROM resource_acls WHERE kind=? AND resourceId=? AND (principalId=? OR principalId IN (SELECT groupId FROM group_members WHERE principalId=?))`
  if (!row.caseId) {
    const roles = s.all(q, row.kind, row.resourceId, actor.id, actor.id).map((i) => i.role)
    if (roles.includes('deny')) return { role: 'deny', source: 'direct', via: 'deny', ...meta }
    const direct = ['owner', 'editor', 'viewer'].find((r) => roles.includes(r))
    return direct ? { role: direct, source: direct === 'owner' ? 'personal' : 'direct', via: direct === 'owner' ? 'owner' : 'direct_grant', ...meta }
      : { role: 'deny', source: 'none', via: null, ...meta }
  }
  const roles = s.all(q, 'case', row.caseId, actor.id, actor.id).map((i) => i.role)
  if (roles.includes('deny')) return { role: 'deny', source: 'inherited', caseId: row.caseId, via: 'deny', ...meta }
  const inherited = ['owner', 'editor', 'viewer'].find((r) => roles.includes(r))
  return inherited ? { role: inherited, source: 'inherited', caseId: row.caseId, via: 'project_grant', ...meta }
    : { role: 'deny', source: 'none', caseId: row.caseId, via: null, ...meta }
}

function authorizeResource(s, actor, input, row) {
  const rawAction = required(input.action, 64), kind = input.kind ?? row?.kind
  const notFound = () => ({ allowed: false, denied: true, reason: 'not-found', requiredRole: kind === 'document' ? documentRequiredRole(DOC_ACTION_MAP[rawAction] ?? rawAction) : 'Authorized' })
  if (!row) return notFound()
  const resolved = resolveOrgContentRole(s, actor, row, { documentRole: input.documentRole ?? null, documentLifecycle: input.documentLifecycle ?? null })
  if (resolved.role === 'deny') return notFound()
  if (actor.scope && (actor.scope.kind !== row.kind || actor.scope.resourceId !== row.resourceId || !actor.scope.actions.includes(rawAction))) {
    return { allowed: false, denied: true, reason: 'forbidden', requiredRole: 'Authorized' }
  }
  const grantObj = { role: resolved.role, source: input.source ?? (row.caseId ? 'member' : 'direct'), documentRole: input.documentRole ?? null, documentLifecycle: input.documentLifecycle ?? null }
  if (kind === 'document') {
    const docAction = DOC_ACTION_MAP[rawAction] ?? rawAction
    let ok = documentAccessAllows(grantObj, docAction)
    if (ok && actor.role !== 'owner' && ['delete', 'export', 'delete_document', 'export_document'].includes(rawAction)) {
      const policy = s.get('SELECT * FROM data_policy WHERE id=1')
      ok = Boolean((rawAction === 'delete' || rawAction === 'delete_document') ? policy?.allowMemberDeletes : policy?.allowMemberExports)
    }
    return ok ? { allowed: true, principalId: actor.id, role: resolved.role, source: resolved.source, via: resolved.via }
      : { allowed: false, denied: true, reason: accessDenialReason(grantObj, { resource: { kind: 'document' }, action: docAction }), requiredRole: documentRequiredRole(docAction), role: resolved.role, source: resolved.source }
  }
  if (['skill', 'template', 'workflow'].includes(kind)) {
    if (grantObj.source === 'system' && !['read', 'clone'].includes(rawAction)) return { allowed: false, denied: true, reason: 'forbidden', requiredRole: 'Owner', role: resolved.role, code: 'system_asset_readonly' }
    if (['read', 'clone'].includes(rawAction) && accessAllows(grantObj, { resource: { kind: kind === 'workflow' ? 'workflow' : 'template' }, action: rawAction })) {
      return { allowed: true, principalId: actor.id, role: resolved.role, source: resolved.source, via: resolved.via }
    }
  }
  return s.allowed(actor, rawAction, row)
    ? { allowed: true, principalId: actor.id, role: resolved.role, source: resolved.source, via: resolved.via }
    : { allowed: false, denied: true, reason: 'forbidden', requiredRole: 'Authorized', role: resolved.role, source: resolved.source }
}

function teamRoster(s, actor, input = {}) {
  const hasResource = input.kind !== undefined && input.kind !== '' && input.resourceId !== undefined && input.resourceId !== ''
  const registeredEmails = new Set(s.all('SELECT emailNorm FROM principals WHERE emailNorm IS NOT NULL').map((r) => normalizeEmail(r.emailNorm)))
  const mapMember = (m, roleOverride) => ({
    principalId: m.id, emailNorm: normalizeEmail(m.emailNorm), displayName: m.displayName ?? '',
    displayLabel: (typeof m.displayName === 'string' && m.displayName.trim()) ? m.displayName.trim() : normalizeEmail(m.emailNorm),
    role: roleOverride ?? m.role, status: 'member', emailVerified: m.emailVerified !== false,
  })
  const unverified = new Set(s.get("SELECT 1 FROM sqlite_master WHERE name='team_applications'")
    ? s.all('SELECT principalId FROM team_applications WHERE principalId IS NOT NULL').map((d) => d.principalId) : [])
  const pendingInvites = s.all("SELECT id,emailNorm,role,status,expiresAt,createdAt FROM invites WHERE status='pending' AND expiresAt>? ORDER BY createdAt DESC", Date.now())
    .filter((i) => !registeredEmails.has(normalizeEmail(i.emailNorm)))
    .map((i) => ({ id: i.id, emailNorm: normalizeEmail(i.emailNorm), role: i.role, status: 'pending_invite', expiresAt: i.expiresAt, createdAt: i.createdAt }))
  if (hasResource) {
    const obj = objectOf(input), row = s.get('SELECT * FROM resources WHERE kind=? AND resourceId=?', obj.kind, obj.resourceId)
    if (!row || !s.allowed(actor, 'read', row)) fail('team_not_found', 404)
    const aclRows = s.all(`SELECT p.id,p.displayName,p.emailNorm,a.role FROM resource_acls a JOIN principals p ON p.id=a.principalId
      WHERE a.kind=? AND a.resourceId=? AND p.disabledAt IS NULL AND a.role<>'deny'
      ORDER BY CASE a.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, p.createdAt`, row.caseId ? 'case' : row.kind, row.caseId || row.resourceId)
    const members = aclRows.map((r) => mapMember({ ...r, emailVerified: !unverified.has(r.id) }, r.role))
    return { kind: obj.kind, resourceId: obj.resourceId, inherited: !!row.caseId, owner: members.find((m) => m.role === 'owner') ?? null, members, pendingInvites }
  }
  const members = s.all(MEMBER_QUERY + " WHERE p.disabledAt IS NULL ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, p.createdAt")
    .map((m) => mapMember({ ...m, emailVerified: !unverified.has(m.id) }, m.role))
  return { owner: members.find((m) => m.role === 'owner') ?? null, members, pendingInvites }
}

function attachTeamOps(s) {
  s.allowed = (actor, action, row) => {
    if (!ACTIONS[s.roleFor(actor, row)].includes(action)) return false
    if (actor.scope && (actor.scope.kind !== row.kind || actor.scope.resourceId !== row.resourceId || !actor.scope.actions.includes(action))) return false
    if (actor.role !== 'owner' && ['delete', 'export'].includes(action)) {
      const p = s.get('SELECT * FROM data_policy WHERE id=1')
      return Boolean(action === 'delete' ? p.allowMemberDeletes : p.allowMemberExports)
    }
    return true
  }
  s.grant = (actor, row, target, role) => {
    if (row.caseId) fail('team_inherited_only', 409)
    if (!s.allowed(actor, 'manage', row)) fail('team_not_found', 404)
    if (!s.get('SELECT 1 FROM role_groups WHERE id=?', target)) s.member(target)
    const args = [row.kind, row.resourceId, target], before = s.get('SELECT role FROM resource_acls WHERE kind=? AND resourceId=? AND principalId=?', ...args)
    if (role === null) s.run('DELETE FROM resource_acls WHERE kind=? AND resourceId=? AND principalId=?', ...args)
    else { if (!Object.hasOwn(ACTIONS, role)) fail('team_role_invalid'); s.run('INSERT OR REPLACE INTO resource_acls VALUES(?,?,?,?,?,?)', ...args, role, actor.id, Date.now()) }
    if (!s.get("SELECT 1 FROM resource_acls a JOIN principals p ON p.id=a.principalId WHERE a.kind=? AND a.resourceId=? AND a.role='owner' AND p.disabledAt IS NULL", row.kind, row.resourceId)) fail('team_last_resource_owner', 409)
    s.audit(actor, 'grant', row, before, { principalId: target, role })
    return { principalId: target, role }
  }
  s.disableAccount = (id) => {
    s.extensions.get('withdraw-downloads')?.(id); s.extensions.get('withdraw-cloud')?.(id)
    const ts = Date.now()
    s.run('UPDATE principals SET disabledAt=? WHERE id=?', ts, id)
    s.run('DELETE FROM group_members WHERE principalId=?', id)
    s.run('DELETE FROM resource_acls WHERE principalId=?', id)
    s.run('UPDATE api_keys SET revokedAt=? WHERE principalId=?', ts, id)
    s.run("UPDATE access_requests SET status='revoked' WHERE principalId=? AND status='pending'", id)
    s.run("UPDATE invites SET status='revoked' WHERE issuedBy=? AND status='pending'", id)
    s.run('UPDATE private_opens SET closedAt=? WHERE principalId=? AND closedAt IS NULL', ts, id)
  }
  s.authorizeResource = (actor, input, row) => authorizeResource(s, actor, input, row)
  s.listAccessibleResourceIds = (actor, kind, options = {}) => {
    if (!KINDS.includes(kind)) fail('team_kind_invalid')
    let rows = s.all('SELECT * FROM resources WHERE kind=?', kind)
    if (Array.isArray(options.documentIds)) {
      const set = new Set(options.documentIds.map(String))
      if (set.size === 0) return []
      rows = rows.filter((r) => set.has(r.resourceId))
    }
    return rows.filter((r) => s.allowed(actor, 'read', r)).map((r) => r.resourceId)
  }
  s.roster = (actor, input) => teamRoster(s, actor, input)
  return s
}

function buildTeamState(dataDir) {
  const s = {
    file: join(resolve(dataDir), 'modules', 'team-access.sqlite'),
    db: null, keys: null, securityRecorder: null, securityRoute: null, closed: false,
    extensions: new Map(), actions: ACTIONS, kinds: KINDS, memberQuery: MEMBER_QUERY,
    required, emailOf, objectOf,
    open: (create = false) => openTeamDb(s, create),
    get: (sql, ...args) => s.db.prepare(sql).get(...args),
    all: (sql, ...args) => s.db.prepare(sql).all(...args),
    run: (sql, ...args) => s.db.prepare(sql).run(...args),
    transaction: (cb) => runTx(s.db, cb),
    config: () => s.open() && s.get('SELECT * FROM team_prefs WHERE id=1'),
  }
  s.member = (id) => { const u = s.get(MEMBER_QUERY + ' WHERE p.id=? AND p.disabledAt IS NULL', id); if (!u) fail('team_not_found', 404); return u }
  s.register = (id, displayName, email, role, account) => {
    if (s.get('SELECT 1 FROM principals WHERE emailNorm=?', email)) fail('team_email_in_use', 409)
    if (account && s.get('SELECT 1 FROM accounts WHERE username=?', account.username)) fail('team_username_in_use', 409)
    s.run('INSERT INTO principals VALUES(?,?,?,NULL,?)', id, required(displayName), email, Date.now())
    s.run('INSERT INTO memberships VALUES(?,?)', id, role)
    if (account) s.run('INSERT INTO accounts VALUES(?,?,?)', id, account.username, JSON.stringify(account))
    return s.member(id)
  }
  s.audit = (actor, action, details = {}, before = null, after = null, result = 'ok') => {
    if (s.securityRecorder && SECURITY_ACTION_RE.test(action)) {
      const revoke = action === 'grant' && !after?.role
      s.securityRecorder({ eventType: 'team.' + (revoke ? 'revoke' : action), actor: actor.id, route: s.securityRoute,
        resourceId: details.resourceId ?? before?.id ?? after?.id ?? after?.principalId, caseId: details.kind === 'case' ? details.resourceId : details.caseId })
    }
    s.run('INSERT INTO audit_events VALUES(NULL,?,?,?,?,?,?,?,?,?)', action, details.kind ?? null, details.resourceId ?? null, actor.id,
      typeof details.declaredAuthor === 'string' ? details.declaredAuthor.slice(0, 128) : null, JSON.stringify(before), JSON.stringify(after), result, Date.now())
  }
  s.resource = (input) => { const { kind, resourceId } = objectOf(input), row = s.get('SELECT * FROM resources WHERE kind=? AND resourceId=?', kind, resourceId); if (!row) fail('team_not_found', 404); return row }
  s.roleFor = (actor, row) => resolveOrgContentRole(s, actor, row).role
  return attachTeamOps(s)
}

export function createTeamAccessService({ dataDir }) {
  const s = buildTeamState(dataDir)
  const ports = () => ({
    disableAccount: s.disableAccount, get: s.get, all: s.all, run: s.run, member: s.member,
    register: s.register, audit: s.audit, resource: s.resource, roleFor: s.roleFor,
    allowed: s.allowed, grant: s.grant, required, emailOf, fail,
    schema: (sql) => s.db.exec(sql), objectOf, transaction: s.transaction,
  })
  return {
    dispatch: (route, method, input, session, account) => dispatchTeamAction(s, route, method, input, session, account),
    config: s.config,
    authorizeResource: s.authorizeResource,
    resolveOrgContentRole: (actor, row, options) => resolveOrgContentRole(s, actor, row, options),
    listAccessibleResourceIds: s.listAccessibleResourceIds,
    roster: s.roster,
    securityConnection() { s.open(true); return s.db },
    securityRecorder(record) { s.securityRecorder = record },
    extend(factory) { const h = factory(ports()); for (const [k, v] of Object.entries(h)) s.extensions.set(k, v); return h },
    checkInvite(input) {
      const prefs = s.config()
      if (!prefs || prefs.organizationId !== input.organizationId
        || !s.get("SELECT 1 FROM invites WHERE id=? AND tokenHash=? AND emailNorm=? AND status IN ('pending','accepted') AND expiresAt>?",
          required(input.inviteId), keyDigest(required(input.token)), emailOf(input.email), Date.now())) fail('team_invite_invalid', 403)
    },
    verify(request) {
      if (!request.headers.has('x-api-key')) return
      if (!s.config()) fail('invalid_api_key', 401)
      const key = s.keys.verifyApiKey(request)
      if (!s.get('SELECT 1 FROM principals WHERE id=? AND disabledAt IS NULL', key.principalId)) fail('invalid_api_key', 401)
      return key
    },
    role(id) { return s.config() ? s.get(MEMBER_QUERY + ' WHERE p.id=? AND p.disabledAt IS NULL', id)?.role : undefined },
    account(by, value) {
      if (!s.config()) return
      const row = s.get('SELECT a.account FROM accounts a JOIN principals p ON p.id=a.id WHERE p.disabledAt IS NULL AND a.' + (by === 'id' ? 'id' : 'username') + '=?', value)
      return row && JSON.parse(row.account)
    },
    save(account) { if (!s.run('UPDATE accounts SET username=?,account=? WHERE id=?', account.username, JSON.stringify(account), account.id).changes) fail('team_not_found', 404) },
    close() { s.closed = true; s.db?.close(); s.db = null },
  }
}

export function mountTeamRoutes(ctx, service, access) {
  const routes = {
    enable: ['POST'], principals: ['GET', 'POST'], members: ['GET', 'POST'], groups: ['GET', 'POST'],
    invites: ['GET', 'POST'], 'invites/accept': ['POST'], 'access-requests': ['GET', 'POST'],
    grants: ['GET', 'POST'], authorize: ['GET', 'POST'], roster: ['GET'], audit: ['GET'], prefs: ['GET', 'POST'],
    policy: ['GET', 'POST'], scope: ['POST'], 'api-keys': ['GET', 'POST'], login: ['POST'], logout: ['POST'], 'step-up': ['POST'],
  }
  mountTeamEndpoints(ctx, service, access, routes)
  ctx.effect(() => () => service.close())
}

export function mountTeamEndpoints(ctx, service, access, routes, after) {
  for (const [route, methods] of Object.entries(routes)) ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + route, methods, requestBody: 'buffered',
    fetch: (request) => handleTeamHttpRequest({ service, access, route, methods, after }, request),
  }))
}
