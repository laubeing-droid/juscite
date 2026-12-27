import { randomUUID } from 'node:crypto'
import { fail, keyDigest } from '../../api-keys.js'
import { STRICT_HEADERS, assertSameOrigin, noStoreJson, opaqueToken } from './utils.js'

const MEMBER_ROLES = ['owner', 'admin', 'member']

function handleInviteAccept(s, { input, account, prefs }) {
  const invite = s.get('SELECT * FROM invites WHERE tokenHash=?', keyDigest(s.required(input.token)))
  if (!invite || invite.emailNorm !== s.emailOf(input.email) || invite.expiresAt <= Date.now()
    || invite.id !== input.inviteId || input.organizationId !== prefs.organizationId) fail('team_invite_invalid', 403)
  if (invite.status === 'accepted') return { id: s.member(invite.acceptedBy).id, status: 'accepted' }
  if (invite.status !== 'pending') fail('team_invite_invalid', 403)
  const issuer = s.member(invite.issuedBy)
  if (issuer.role !== 'owner' && !(issuer.role === 'admin' && invite.role === 'member')) fail('team_invite_invalid', 403)
  const joined = s.register(account.id, input.displayName, invite.emailNorm, invite.role, account)
  s.run("UPDATE invites SET status='accepted',acceptedBy=? WHERE id=?", joined.id, invite.id)
  if (s.extensions.has('invite-scope')) s.extensions.get('invite-scope')({ invite, issuer, joined })
  s.audit(joined, 'join')
  return { id: joined.id, status: 'accepted' }
}

function handleAuthorize(s, { actor, input }) {
  if (input.action === 'list') {
    if (!s.kinds.includes(input.kind)) fail('team_kind_invalid')
    const raw = input.documentIds
    const documentIds = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw.trim() ? raw.split(',').map((x) => x.trim()).filter(Boolean) : undefined)
    return { authorizedResourceIds: s.listAccessibleResourceIds(actor, input.kind, { documentIds }), principalId: actor.id, kind: input.kind }
  }
  const obj = s.objectOf(input)
  const row = s.get('SELECT * FROM resources WHERE kind=? AND resourceId=?', obj.kind, obj.resourceId)
  const decision = s.authorizeResource(actor, input, row)
  s.audit(actor, 'authorize', { ...obj, declaredAuthor: input.declaredAuthor }, null,
    { action: s.required(input.action, 64), via: actor.scope ? 'key' : 'session', reason: decision.reason ?? null, requiredRole: decision.requiredRole ?? null },
    decision.allowed ? 'allowed' : 'denied')
  return decision
}

function handlePrefsOrPolicy(s, { route, write, actor, input, prefs, session, manager, elevated }) {
  if (write && route === 'policy') {
    elevated()
    const { allowMemberExports, allowMemberDeletes } = input
    if (typeof allowMemberExports !== 'boolean' || typeof allowMemberDeletes !== 'boolean') fail('team_policy_invalid')
    const before = s.get('SELECT * FROM data_policy')
    s.run('UPDATE data_policy SET allowMemberExports=?,allowMemberDeletes=?', Number(allowMemberExports), Number(allowMemberDeletes))
    s.audit(actor, 'policy', {}, before, { allowMemberExports, allowMemberDeletes })
  }
  if (write && route === 'prefs') {
    if (!manager) fail('team_forbidden', 403)
    const model = input.model === undefined ? prefs.model : input.model === null ? null : s.required(input.model)
    const logo = input.logo === undefined ? prefs.logo : input.logo === null ? null : s.required(input.logo, 32000)
    if (logo && !/^data:image\/(png|jpeg);base64,[a-z0-9+/]+=*$/i.test(logo)) fail('team_logo_invalid')
    s.run('UPDATE team_prefs SET model=?,logo=?', model, logo)
    s.audit(actor, 'prefs', {}, { model: prefs.model, logo: !!prefs.logo }, { model, logo: !!logo })
  }
  const { organizationId, model, logo } = s.config()
  const policy = s.get('SELECT * FROM data_policy')
  return {
    organizationId, model, logo, role: actor.role, principalId: actor.id, stepUp: !!session.stepUp,
    allowMemberExports: !!policy.allowMemberExports, allowMemberDeletes: !!policy.allowMemberDeletes,
  }
}

function handleMembers(s, { write, actor, input, account, prefs, manage, elevated }) {
  if (!write) {
    const unverified = new Set(s.get("SELECT 1 FROM sqlite_master WHERE name='team_applications'")
      ? s.all('SELECT principalId FROM team_applications WHERE principalId IS NOT NULL').map((d) => d.principalId) : [])
    return { members: s.all(s.memberQuery + ' ORDER BY p.createdAt').map((m) => (unverified.has(m.id) ? { ...m, emailVerified: false } : m)) }
  }
  if (input.action === 'register') {
    elevated(); manage(input.role)
    const user = s.register(account.id, input.displayName, s.emailOf(input.email), input.role, account)
    s.audit(actor, 'register', {}, null, { id: user.id, role: user.role })
    return user
  }
  const user = s.get(s.memberQuery + ' WHERE p.id=?', s.required(input.principalId))
  if (!user) fail('team_not_found', 404)
  manage(user.role)
  if (input.action === 'enable') {
    elevated()
    if (!user.disabledAt) fail('team_already_active', 409)
    s.run('UPDATE principals SET disabledAt=NULL WHERE id=?', user.id)
    s.run("UPDATE memberships SET role='member' WHERE principalId=?", user.id)
  } else {
    if (user.disabledAt) fail('team_not_found', 404)
    const disable = input.action === 'disable'
    if (!disable && input.action !== 'role') fail('team_action_invalid')
    if (!disable) manage(input.role)
    if (user.role === 'owner' && (disable || input.role !== 'owner')
      && s.get(s.memberQuery + " WHERE m.role='owner' AND p.disabledAt IS NULL AND p.id<>?", user.id) === undefined) fail('team_last_owner', 409)
    if (disable) {
      if (user.id === prefs.localAccount) fail('team_local_account_required', 409)
      s.extensions.get('before-disable')?.({ actor, user })
      s.disableAccount(user.id)
    } else {
      if (user.role === 'owner' && input.role !== 'owner') {
        s.extensions.get('withdraw-downloads')?.(user.id)
        s.extensions.get('withdraw-cloud')?.(user.id)
      }
      s.run('UPDATE memberships SET role=? WHERE principalId=?', input.role, user.id)
    }
    s.run("UPDATE invites SET status='revoked' WHERE issuedBy=? AND status='pending'", user.id)
  }
  s.audit(actor, input.action, {}, { id: user.id, role: user.role }, { role: input.role ?? null })
  return { id: user.id }
}

function handleGroups(s, { write, actor, input, owner, manager }) {
  if (!manager || (write && !owner)) fail('team_forbidden', 403)
  if (!write) return { groups: s.all('SELECT * FROM role_groups'), members: s.all('SELECT * FROM group_members') }
  const id = input.action === 'create' ? randomUUID() : s.required(input.groupId)
  if (input.action !== 'create' && !s.get('SELECT 1 FROM role_groups WHERE id=?', id)) fail('team_not_found', 404)
  if (input.action === 'create') s.run('INSERT INTO role_groups VALUES(?,?)', id, s.required(input.name))
  else if (input.action === 'rename') s.run('UPDATE role_groups SET name=? WHERE id=?', s.required(input.name), id)
  else if (input.action === 'delete') { s.run('DELETE FROM resource_acls WHERE principalId=?', id); s.run('DELETE FROM role_groups WHERE id=?', id) }
  else if (['add', 'remove'].includes(input.action)) {
    const user = s.member(s.required(input.principalId))
    if (input.action === 'add') s.run('INSERT OR IGNORE INTO group_members VALUES(?,?)', id, user.id)
    else s.run('DELETE FROM group_members WHERE groupId=? AND principalId=?', id, user.id)
  } else fail('team_action_invalid')
  s.audit(actor, 'group.' + input.action, {}, null, { id, principalId: input.principalId })
  return { id }
}

function handleInvites(s, { write, actor, input, prefs, manager, manage }) {
  if (!manager) fail('team_forbidden', 403)
  if (!write) return { invites: s.all('SELECT id,emailNorm,role,generation,status,expiresAt,createdAt FROM invites ORDER BY createdAt DESC').map((i) => (i.status === 'pending' && i.expiresAt <= Date.now() ? { ...i, status: 'expired' } : i)) }
  const now = Date.now(), expiresAt = now + 14 * 86400000, token = opaqueToken(32)
  let id
  if (input.action === 'create') {
    manage(input.role)
    if (input.role === 'owner') fail('team_invite_owner_forbidden', 403)
    const email = s.emailOf(input.email)
    if (s.get('SELECT 1 FROM principals WHERE emailNorm=?', email)) fail('team_already_joined', 409)
    s.run("UPDATE invites SET status='revoked' WHERE emailNorm=? AND status='pending'", email)
    id = randomUUID()
    s.run("INSERT INTO invites VALUES(?,?,?,?,1,'pending',?,?,NULL,?)", id, email, input.role, keyDigest(token), expiresAt, now, actor.id)
  } else {
    id = s.required(input.inviteId)
    const invite = s.get("SELECT * FROM invites WHERE id=? AND status='pending'", id)
    if (!invite) fail('team_not_found', 404)
    manage(invite.role)
    if (input.action === 'resend' && invite.issuedBy !== actor.id
      && s.get("SELECT 1 FROM sqlite_master WHERE name='invite_scopes'") && s.get('SELECT 1 FROM invite_scopes WHERE inviteId=?', id)) fail('team_forbidden', 403)
    if (input.action === 'revoke') { s.run("UPDATE invites SET status='revoked' WHERE id=?", id); s.audit(actor, 'invite.revoke', {}, null, { id }); return { id, status: 'revoked' } }
    if (input.action !== 'resend') fail('team_action_invalid')
    s.run('UPDATE invites SET tokenHash=?,generation=generation+1,expiresAt=?,issuedBy=? WHERE id=?', keyDigest(token), expiresAt, actor.id, id)
  }
  if (input.action === 'create' && input.resourceScope !== undefined) {
    if (!s.extensions.has('scope-invite')) fail('team_scope_invalid')
    s.extensions.get('scope-invite')({ actor, id, scope: input.resourceScope })
  }
  s.audit(actor, 'invite.' + input.action, {}, null, { id })
  return { inviteId: id, organizationId: prefs.organizationId, token, expiresAt, delivery: 'manual_pending' }
}

function handleAccessRequests(s, { write, actor, input }) {
  if (!write) return { requests: s.all('SELECT * FROM access_requests').filter((r) => r.principalId === actor.id || s.allowed(actor, 'manage', s.resource(r))) }
  if (input.action === 'request') {
    const row = s.resource(input), id = randomUUID()
    s.run("INSERT INTO access_requests VALUES(?,?,?,?,'pending',NULL,NULL,?)", id, actor.id, row.kind, row.resourceId, Date.now())
    s.audit(actor, 'request', row)
    return { id }
  }
  const req = s.get("SELECT * FROM access_requests WHERE id=? AND status='pending'", s.required(input.id))
  if (!req) fail('team_not_found', 404)
  const row = s.resource(req)
  if (!s.allowed(actor, 'manage', row)) fail('team_not_found', 404)
  if (input.action === 'approve') {
    if (!['viewer', 'editor', 'owner'].includes(input.role)) fail('team_role_invalid')
    s.grant(actor, row, req.principalId, input.role)
  } else if (input.action !== 'reject') fail('team_action_invalid')
  s.run('UPDATE access_requests SET status=?,decidedBy=?,decidedAt=? WHERE id=?', input.action, actor.id, Date.now(), req.id)
  s.audit(actor, 'request.' + input.action, row)
  return { id: req.id }
}

function handleGrants(s, { write, actor, input, owner, manager }) {
  if (!write && !input.resourceId) return { resources: s.all('SELECT * FROM resources').filter((r) => s.allowed(actor, 'read', r)).map((r) => ({ ...r, role: s.roleFor(actor, r) })) }
  if (write && input.action === 'register') {
    if (!manager || (!owner && input.kind !== 'case')) fail('team_forbidden', 403)
    const row = s.objectOf(input)
    if (input.caseId !== undefined && (row.kind === 'case' || !s.allowed(actor, 'manage', s.resource({ kind: 'case', resourceId: input.caseId })))) fail('team_forbidden', 403)
    if (!s.run('INSERT OR IGNORE INTO resources VALUES(?,?,?)', row.kind, row.resourceId, input.caseId ?? null).changes) fail('team_resource_exists', 409)
    if (!input.caseId) s.run('INSERT INTO resource_acls VALUES(?,?,?,?,?,?)', row.kind, row.resourceId, actor.id, 'owner', actor.id, Date.now())
    s.audit(actor, 'resource.register', row)
    return row
  }
  const row = s.resource(input)
  if (!write) {
    if (!s.allowed(actor, 'manage', row)) fail('team_not_found', 404)
    return { inherited: !!row.caseId, grants: s.all('SELECT * FROM resource_acls WHERE kind=? AND resourceId=?', row.caseId ? 'case' : row.kind, row.caseId ?? row.resourceId) }
  }
  if (!['grant', 'revoke', 'leave'].includes(input.action)) fail('team_action_invalid')
  if (input.action === 'leave') {
    if (row.caseId || ['owner', 'deny'].includes(s.roleFor(actor, row))) fail('team_forbidden', 403)
    s.run('DELETE FROM resource_acls WHERE kind=? AND resourceId=? AND principalId=?', row.kind, row.resourceId, actor.id)
    s.audit(actor, 'leave', row)
    return { id: actor.id }
  }
  const target = input.email ? s.get('SELECT id FROM principals WHERE emailNorm=?', s.emailOf(input.email))?.id : s.required(input.principalId)
  if (input.email && s.get("SELECT 1 FROM sqlite_master WHERE name='team_applications'") && s.get('SELECT 1 FROM team_applications WHERE principalId=?', target ?? null)) fail('team_not_found', 404)
  if (!target) fail('team_not_found', 404)
  if (input.action === 'grant' && !Object.hasOwn(s.actions, input.role)) fail('team_role_invalid')
  return s.grant(actor, row, target, input.action === 'revoke' ? null : input.role)
}

function handleApiKeys(s, { write, actor, input, owner }) {
  const principalId = s.required(input.principalId ?? actor.id)
  if (principalId !== actor.id && !owner) fail('team_forbidden', 403)
  const target = s.member(principalId)
  if (!write) return { keys: s.keys.list(principalId) }
  let result
  if (input.action === 'create') {
    const row = s.resource(input)
    if (!Array.isArray(input.actions) || !input.actions.length
      || input.actions.some((a) => !['read', 'write', 'export'].includes(a) || !s.allowed(target, a, row))) fail('team_key_scope', 403)
    result = s.keys.create(principalId, { ...s.objectOf(input), actions: [...new Set(input.actions)] }, input.expiresAt, actor.id)
  } else if (['revoke', 'delete'].includes(input.action)) result = s.keys.remove(principalId, s.required(input.id), input.action === 'delete')
  else fail('team_action_invalid')
  s.audit(actor, 'key.' + input.action, {}, null, { id: result.id, principalId })
  return result
}

function dispatchAuthedRoute(s, ctx) {
  const { route, input, actor, prefs, manager } = ctx
  if (route === 'scope') {
    if (input.principalId !== undefined && input.principalId !== actor.id) fail('team_forbidden', 403)
    if (input.scope === 'personal') return { type: 'personal', principalId: actor.id }
    if (input.scope !== 'team') fail('team_scope_invalid')
    return { type: 'team', organizationId: prefs.organizationId }
  }
  if (route === 'authorize') return handleAuthorize(s, ctx)
  if (route === 'roster') return s.roster(actor, input)
  if (route === 'prefs' || route === 'policy') return handlePrefsOrPolicy(s, ctx)
  if (route === 'members' || route === 'principals') return handleMembers(s, ctx)
  if (route === 'groups') return handleGroups(s, ctx)
  if (route === 'invites') return handleInvites(s, ctx)
  if (route === 'access-requests') return handleAccessRequests(s, ctx)
  if (route === 'grants') return handleGrants(s, ctx)
  if (route === 'api-keys') return handleApiKeys(s, ctx)
  if (route === 'audit') {
    if (!manager) fail('team_forbidden', 403)
    const cursor = Number(input.before ?? Number.MAX_SAFE_INTEGER)
    if (!Number.isSafeInteger(cursor)) fail('team_cursor_invalid')
    return { events: s.all('SELECT * FROM audit_events WHERE id<? ORDER BY id DESC LIMIT 50', cursor) }
  }
  fail('team_not_found', 404)
}

export function dispatchTeamAction(s, route, method, input, session, account) {
  if (route === 'enable' && (!session.localOwner || !session.stepUp)) fail('access_step_up_required', 403)
  if (!s.open(route === 'enable')) fail('team_not_configured', 404)
  return s.transaction(() => {
    s.securityRoute = route
    const prefs = s.config(), write = method === 'POST'
    if (route === 'enable') {
      if (prefs) fail('team_already_enabled', 409)
      const id = randomUUID(), actor = s.register(session.principalId, session.username, s.emailOf(input.email), 'owner')
      s.run('INSERT INTO team_prefs VALUES(1,?,?,NULL,NULL)', id, actor.id)
      s.run('INSERT INTO data_policy VALUES(1,0,0)')
      s.audit(actor, 'enable')
      return { organizationId: id }
    }
    if (!prefs) fail('team_not_configured', 404)
    if (input.organizationId !== undefined && input.organizationId !== prefs.organizationId) fail('team_not_found', 404)
    if (s.extensions.has(route)) return s.extensions.get(route)({ input, session, account, prefs, write, actor: session ? s.member(session.principalId) : null })
    if (route === 'invites/accept') return handleInviteAccept(s, { input, account, prefs })
    const actor = s.member(session.principalId)
    if (session.scope) {
      if (route !== 'authorize') fail('team_key_scope', 403)
      actor.scope = session.scope
    }
    const owner = actor.role === 'owner', manager = owner || actor.role === 'admin'
    const manage = (role) => { if (!MEMBER_ROLES.includes(role) || !(owner || (actor.role === 'admin' && role === 'member'))) fail('team_forbidden', 403) }
    const elevated = () => { if (!owner) fail('team_forbidden', 403); if (!session.stepUp) fail('access_step_up_required', 403) }
    return dispatchAuthedRoute(s, { route, write, input, session, account, prefs, actor, owner, manager, manage, elevated })
  })
}

async function resolveTeamHttpAuth(service, access, request, route, write, url) {
  const key = service.verify(request)
  if (key && route !== 'authorize') fail('team_key_scope', 403)
  if (['login', 'logout', 'step-up'].includes(route)) {
    if (!service.config()) fail('team_not_configured', 404)
    return { passthrough: await access.handle(new Request(new URL('/api/juscite-workspace/access/' + route, url), { method: 'POST', headers: request.headers, body: await request.text() })) }
  }
  const accepting = ['invites/accept', 'sharing/invites/accept', 'sharing/invites/by-id/accept'].includes(route)
  const receipt = accepting || ['sharing/invites/view', 'sharing/invites/decline', 'sharing/invites/by-id/decline'].includes(route)
  const applying = write && route === 'sharing/requests'
  let identity = key || (receipt ? null : await access.authorizeRequest(request))
  if (applying && (!service.config() || identity?.status === 503)) fail('team_unavailable', 503)
  if (applying && identity?.authenticated) fail('team_already_joined', 409)
  if (!receipt && !applying && !key && !identity?.authenticated) fail('access_login_required', 401)
  if (applying) identity = null
  const input = write ? await request.json() : Object.fromEntries(url.searchParams)
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('team_input_invalid')
  if (input.scope === 'personal' && route !== 'scope') fail('team_scope_invalid')
  return { key, accepting, receipt, applying, identity, input }
}

export async function handleTeamHttpRequest({ service, access, route, methods, after }, request) {
  const reply = (body, status = 200) => noStoreJson(body, status, STRICT_HEADERS)
  try {
    if (!methods.includes(request.method)) fail('team_method_not_allowed', 405)
    const url = new URL(request.url)
    assertSameOrigin(request, fail, 'team_origin_rejected', true)
    const write = request.method === 'POST'
    if (write && !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) fail('team_json_required', 415)
    const parsed = await resolveTeamHttpAuth(service, access, request, route, write, url)
    if (parsed.passthrough) return parsed.passthrough
    let { key, accepting, receipt, applying, identity, input } = parsed
    if (route === 'invites' && Array.isArray(input.emails)) {
      if (!input.emails.length || input.emails.length > 50 || input.action !== 'create') fail('team_batch_invalid')
      const items = input.emails.map((email) => {
        try { return { email, ...service.dispatch(route, 'POST', { ...input, email }, identity) } }
        catch (error) { if (!error.status) throw error; return { email, error: error.message } }
      })
      return reply({ ok: true, items })
    }
    const enrolling = write && (route === 'members' || route === 'principals') && input.action === 'register'
    if (enrolling && (identity.teamRole !== 'owner' || !identity.stepUp)) fail('team_forbidden', 403)
    let target = route
    if (receipt && route.startsWith('sharing/')) {
      const invite = service.dispatch('sharing/invites/view', 'POST', input, null)
      if (route.includes('/by-id/') && !input.inviteId) fail('invite_invalid', 403)
      input = { ...input, inviteId: invite.inviteId, organizationId: invite.organizationId }
      if (accepting) target = 'invites/accept'
    }
    if (accepting) service.checkInvite(input)
    const account = applying || accepting || enrolling ? await access.prepareMember(input) : undefined
    if (!receipt && !applying && !key && write) {
      const live = await access.authorizeRequest(request)
      if (!live.authenticated || live.principalId !== identity.principalId) fail('access_login_required', 401)
      identity = live
    }
    request.signal.throwIfAborted()
    if (route === 'sharing/invites') { target = 'invites'; if (write) input = { ...input, role: input.role ?? 'member', action: 'create' } }
    else if (['sharing/invites/revoke', 'sharing/invites/resend'].includes(route)) { target = 'invites'; input = { ...input, action: route.split('/').at(-1) } }
    const result = service.dispatch(target, request.method, input, identity, account)
    if (after) await after(route, result, request)
    if (result.denied) fail('team_not_found', 404)
    if (write && (route === 'members' || route === 'principals') && input.action === 'disable') access.revokePrincipal(result.id)
    return reply({ ok: true, ...result })
  } catch (error) {
    const status = error.status || (error instanceof SyntaxError ? 400 : 503)
    return reply({ ok: false, code: error.status ? error.message : status === 400 ? 'team_json_invalid' : 'team_unavailable' }, status)
  }
}
