// UI 选项不是权限证据。团队凭据、成员权限和案件授权须在同一次请求内核对。
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NO_STORE_HEADERS, apiError, forbidden as mkForbidden, missing as mkMissing, queryOf } from './lib/shared.js'
import { businessRequest } from './leads.js'
import { createWalls } from './walls.js'
import { createAssignments } from './assignments.js'

const ACTIONS = { owner: ['view', 'edit', 'review', 'export', 'manage', 'delete'], reviewer: ['view', 'review'], assistant: ['view', 'edit'], viewer: ['view'] }
const UPSTREAM = { view: 'read', edit: 'write', review: 'write', export: 'export', manage: 'manage', delete: 'delete' }
const TEAM_ROOT = '/v1/dsh/plugin-api/api/juscite-workspace/team/'
const OWNER_TABLES = { party: 'case_parties', stage: 'case_stage_events', material: 'case_material_manifests', thread: 'case_threads', investigation: 'investigations', communication: 'case_mail_threads', research: 'case_ai_requests' }
const VISIBLE_PATHS = ['/cases', '/cases/search', '/workbench/cases', '/workbench/meta', '/workbench/attention', '/evidence/search', '/audit-events', '/notification-sources', '/templates']
const ID_PATHS = ['/cases/get', '/cases/detail', '/cases/update', '/cases/delete', '/workbench/case', '/workbench/save', '/workbench/closure-fee', '/workbench/archive', '/workbench/restore', '/workbench/trash', '/workbench/purge']
const CASE_ID_PATHS = ['/case-files/skeleton', '/case-files/log', '/case-files/close-archive', '/case-files/export-yaml', '/folders', '/folders/create', '/folders/rename', '/folders/move', '/folders/delete', '/folders/apply-template', '/templates/save-from-case', '/parties/add', '/parties/list', '/parties/update', '/parties/delete', '/notes/add', '/notes/materials', '/notes/save-version', '/stages/add', '/stages/complete', '/stages/date', '/manifest', '/workbench/node', '/workbench/node-state', '/workbench/node-task', '/workbench/links', '/workbench/closure-preflight']
const ACCESS_ROUTES = ['/access/preview', '/access/check', '/access/batch', '/access/grants', '/org/teams', '/org/members', '/org/case-grants', '/walls/status', '/walls/set', '/walls/remove', '/walls/break-glass', '/walls/revoke', '/walls/scan', '/walls/decide', '/walls/declare']

const missing = () => mkMissing('案件不存在')
const forbidden = () => mkForbidden('无权执行此操作')
const invalid = () => apiError('validation_error', '授权参数不正确')

function ensureAccessSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_organizations(case_id TEXT PRIMARY KEY,org TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS case_grants(case_id TEXT,principal TEXT,role TEXT,granted_by TEXT,revoked_at INTEGER,revision INTEGER,PRIMARY KEY(case_id,principal));
    CREATE TABLE IF NOT EXISTS case_assignments(case_id TEXT,principal TEXT,role TEXT,PRIMARY KEY(case_id,principal));
    CREATE TABLE IF NOT EXISTS case_conflict_owners(check_id TEXT PRIMARY KEY,org TEXT,principal TEXT);`)
}

const belongsToOrg = (db, id, actor) => !!db.prepare(
  "SELECT c.id FROM cases c JOIN case_organizations o ON o.case_id=c.id WHERE c.id=? AND o.org=? AND c.deleted_at=''",
).get(id, actor.organizationId)

const teamCall = (svc, path, body) => businessRequest(TEAM_ROOT + path, body, svc.state().headers, svc.state().signal)

async function runAsActor(svc, signal, callback) {
  const headers = svc.ctx.connection.requestHeaders?.() ?? {}
  let actor = { principalId: 'local', organizationId: 'local', local: true, admin: true, identity_basis: 'local_single_user' }
  if (svc.team) {
    if (!new Headers(headers).get('cookie')) throw forbidden()
    const user = await businessRequest(TEAM_ROOT + 'prefs', undefined, headers, signal)
    if (!user.ok || !user.principalId || !user.organizationId) throw forbidden()
    actor = { principalId: user.principalId, organizationId: user.organizationId, role: user.role, admin: ['owner', 'admin'].includes(user.role), stepUp: user.stepUp === true, identity_basis: 'team' }
  }
  signal?.throwIfAborted()
  return svc.session.run({ headers, signal, actor, visible: new Set() }, () => callback(actor))
}

function listGrants(svc, actor) {
  if (!actor?.principalId || actor.local) return []
  const hidden = svc.walls.exclusionClause('c.id', svc.walls.hiddenCaseIds(actor.principalId))
  return svc.db.prepare(`WITH rights(case_id,role) AS (
    SELECT case_id,role FROM case_grants WHERE principal=? AND revoked_at IS NULL
    UNION SELECT case_id,role FROM case_assignments WHERE principal=?
    UNION SELECT g.case_id,g.level FROM team_case_grants g JOIN org_members m ON g.team_id=m.team_id
      JOIN org_teams t ON t.id=m.team_id JOIN org_firms f ON f.id=t.firm_id
      WHERE m.principal=? AND m.left_at IS NULL AND f.org=?
  ) SELECT c.id,rights.role FROM rights JOIN cases c ON c.id=rights.case_id
     JOIN case_organizations o ON o.case_id=c.id WHERE o.org=? AND c.deleted_at=''` + hidden.sql)
    .all(actor.principalId, actor.principalId, actor.principalId, actor.organizationId, actor.organizationId, ...hidden.params)
}

async function canAccess(svc, actor, id, action = 'view', rights = listGrants(svc, actor)) {
  if (!actor?.principalId || !Object.hasOwn(UPSTREAM, action)) return false
  if (actor.local) return !!svc.db.prepare("SELECT id FROM cases WHERE id=? AND deleted_at=''").get(id)
  if (!belongsToOrg(svc.db, id, actor)) return false
  if (action === 'view' && actor.admin && svc.walls.active(id, actor.principalId)) return true
  if (!rights.some((r) => r.id === id && ACTIONS[r.role]?.includes(action))) return false
  try {
    const result = await teamCall(svc, 'authorize', { kind: 'case', resourceId: id, action: UPSTREAM[action] })
    return result.ok === true && result.allowed === true && result.principalId === actor.principalId &&
      listGrants(svc, actor).some((r) => r.id === id && ACTIONS[r.role]?.includes(action))
  } catch (error) {
    if ([403, 404].includes(error.status)) return false
    throw error
  }
}

async function listVisibleCaseIds(svc, actor) {
  if (actor?.local) return new Set(svc.db.prepare("SELECT id FROM cases WHERE deleted_at=''").all().map((r) => r.id))
  const rights = listGrants(svc, actor), ids = new Set(rights.map((r) => r.id))
  if (actor?.admin) {
    for (const r of svc.db.prepare('SELECT case_id FROM wall_grants WHERE principal=? AND revoked_at IS NULL AND expires_at>?').all(actor.principalId, Date.now())) ids.add(r.case_id)
  }
  const visible = new Set()
  for (const id of ids) if (await canAccess(svc, actor, id, 'view', rights)) visible.add(id)
  return visible
}

async function findOwnerCase(svc, kind, id) {
  if (!id || typeof id !== 'string') throw missing()
  if (kind === 'case') return id
  if (kind === 'evidence') return svc.registry.evidenceStore.get(id)?.caseId
  if (kind === 'note') return svc.db.prepare("SELECT id FROM cases WHERE EXISTS (SELECT 1 FROM notes WHERE notes.id=? AND notes.notebook_id='nb_'||cases.id)").get(id)?.id
  if (kind === 'document' || kind === 'report') {
    const { document } = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(id), undefined, svc.state().headers, svc.state().signal)
    return document?.case_id
  }
  if (kind === 'task') {
    for (const caseId of await listVisibleCaseIds(svc, svc.state().actor)) {
      for (let page = 1; ; page++) {
        const data = await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/board?' + new URLSearchParams({ caseId, page, pageSize: 100, status: 'all' }), undefined, svc.state().headers, svc.state().signal)
        if (!Array.isArray(data.tasks) || data.page !== page || !Number.isSafeInteger(data.total)) throw missing()
        if (data.tasks.some((row) => row.caseId === caseId && row.id === id)) return caseId
        if (page * 100 >= data.total || !data.tasks.length) break
      }
    }
    throw missing()
  }
  if (kind === 'message') return svc.db.prepare('SELECT t.case_id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id WHERE m.id=?').get(id)?.case_id
  const table = OWNER_TABLES[kind]
  if (!Object.hasOwn(OWNER_TABLES, kind) || !svc.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) throw missing()
  return svc.db.prepare('SELECT case_id FROM ' + table + ' WHERE id=?').get(id)?.case_id
}

async function authorizeRoute(svc, path, req, handle) {
  // Unread mail is filtered by mailbox ACL and organization even on a single-user desktop.
  if (!svc.team && path === '/notification-sources') return runAsActor(svc, req.signal, () => handle())
  if (!svc.team) return handle()
  return runAsActor(svc, req.signal, async (actor) => {
    const post = req.method === 'POST', q = queryOf(req), b = post ? await req.clone().json() : Object.fromEntries(q)
    if (!post && [...q.keys()].some((k) => q.getAll(k).length > 1)) throw missing()
    const s = svc.state()
    if (path === '/workbench/calendar-coverage') {
      for (const id of (b.caseIds || '').split(',')) await svc.must(id.trim())
    } else if ((path === '/cases' && post) || (path === '/workbench/save' && !b.id)) {
      if (b.id) throw invalid()
      if (!s.actor.admin) throw forbidden()
      const id = 'case_' + randomUUID(), res = await teamCall(svc, 'grants', { action: 'register', kind: 'case', resourceId: id })
      if (res.ok !== true) throw forbidden()
      s.creating = id
    } else if (VISIBLE_PATHS.includes(path) || path.startsWith('/conflicts')) {
      s.visible = await listVisibleCaseIds(svc, actor)
      if (path === '/conflicts/records' && b.export === '1') {
        for (const id of s.visible) if (!await canAccess(svc, actor, id, 'export')) s.visible.delete(id)
      }
      if (b.caseId) await svc.must(b.caseId)
      if (path === '/conflicts/resolve') {
        if (!svc.ownsCheck(b.id)) throw missing()
        const row = svc.registry.cases.getConflict(b.id)
        if (!row || row.hitSource === 'restricted') throw missing()
        for (const hit of row.hitDetail?.hits ?? []) if (hit.caseId) await svc.must(hit.caseId, 'review')
      }
    } else {
      await authorizeSingleCaseRoute(svc, path, q, b, post)
    }
    req.signal.throwIfAborted()
    return handle()
  })
}

async function authorizeSingleCaseRoute(svc, path, q, b, post) {
  if (path === '/case-analysis/fact-candidates' || path === '/case-analysis/blockers') {
    if (b.caseId) await svc.must(b.caseId, post && path !== '/case-analysis/blockers' ? 'edit' : 'view')
    else if (path === '/case-analysis/blockers') throw missing()
    return
  }
  if (path === '/recognize-contract' || path === '/recognize-contract/cancel') {
    if (b.caseId) await svc.must(b.caseId, post ? 'edit' : 'view')
    return
  }
  if (path === '/recognize-contract/apply' || path === '/contract-terms') {
    if (!b.caseId) throw missing()
    await svc.must(b.caseId, post ? 'edit' : 'view')
    return
  }
  let id
  if (ID_PATHS.includes(path)) id = b.id
  else if (CASE_ID_PATHS.includes(path)) id = b.caseId
  else if (path === '/notes/item') id = await findOwnerCase(svc, 'note', b.id)
  else if (path === '/evidence') { if (post) throw forbidden(); id = b.caseId }
  else if (path.startsWith('/evidence/')) id = await findOwnerCase(svc, 'evidence', b.evidenceId)
  else throw missing()
  if ((b.caseId && id !== b.caseId) || (q.has('caseId') && id !== q.get('caseId'))) throw missing()
  await svc.must(id, !post ? 'view' : ['/cases/delete', '/evidence/delete', '/workbench/purge'].includes(path) ? 'delete' : 'edit')
  if (b.partyId && await findOwnerCase(svc, 'party', b.partyId) !== id) throw missing()
}

async function fetchMembers(svc) {
  const result = await teamCall(svc, 'members')
  if (!result.ok || !Array.isArray(result.members)) throw forbidden()
  return result.members.filter((m) => !m.disabledAt).map((m) => ({ id: m.id, displayName: m.displayName }))
}

// Reconcile independent local grants without dropping a stronger surviving role.
async function syncGrant(svc, caseId, principalId, role, revoke, teamId) {
  if (!Object.hasOwn(ACTIONS, role) && !revoke) throw invalid()
  const other = svc.db.prepare(`SELECT role FROM case_assignments WHERE case_id=? AND principal=?
    UNION SELECT role FROM case_grants WHERE case_id=? AND principal=? AND revoked_at IS NULL AND ? IS NOT NULL
    UNION SELECT g.level FROM team_case_grants g JOIN org_members m ON g.team_id=m.team_id
      WHERE g.case_id=? AND m.principal=? AND m.left_at IS NULL AND g.team_id IS NOT ?`).all(
    caseId, principalId, caseId, principalId, teamId ?? null, caseId, principalId, teamId ?? null,
  ).map((r) => r.role)
  if (!revoke) other.push(role)
  role = other.includes('owner') ? 'owner' : other.some((v) => ['assistant', 'reviewer'].includes(v)) ? 'assistant' : other.includes('viewer') ? 'viewer' : null
  revoke = !role
  const result = await teamCall(svc, 'grants', {
    kind: 'case', resourceId: caseId, principalId,
    action: revoke ? 'revoke' : 'grant', role: role === 'owner' ? 'owner' : role === 'viewer' ? 'viewer' : 'editor',
  })
  if (!result.ok) throw forbidden()
}

async function handleOrgOp(svc, path, b, orgId, post) {
  const { caseId, teamId, principalId } = b
  if (path === '/org/teams') return post ? svc.org.create(orgId, b) : { teams: svc.org.teams(orgId) }
  if (path === '/org/members' && !post) return { members: await fetchMembers(svc) }
  if (!svc.org.teams(orgId).some((t) => t.id === teamId)) throw missing()
  if (path === '/org/members') {
    if (!b.remove && !(await fetchMembers(svc)).some((m) => m.id === principalId)) throw invalid()
    if (typeof principalId !== 'string' || !principalId) throw invalid()
    const attached = svc.db.prepare('SELECT * FROM team_case_grants WHERE team_id=?').all(teamId)
    for (const grant of attached) await svc.must(grant.case_id, 'manage')
    svc.state().signal.throwIfAborted()
    if (b.remove) svc.org.member(b)
    for (const grant of attached) await syncGrant(svc, grant.case_id, principalId, grant.level, b.remove, teamId)
    svc.state().signal.throwIfAborted()
    if (!b.remove) svc.org.member(b)
    return { members: svc.org.members(teamId) }
  }
  await svc.must(caseId, 'manage')
  if (!Object.hasOwn(ACTIONS, b.role) && !b.revoke) throw invalid()
  if (b.revoke) svc.org.grant(b)
  for (const principal of svc.org.members(teamId)) await syncGrant(svc, caseId, principal, b.role, b.revoke, teamId)
  svc.state().signal.throwIfAborted()
  if (!b.revoke) svc.org.grant(b)
  return { teamId, caseId }
}

async function handleAdminOp(svc, path, action, b, actor, post) {
  const { caseId, principalId } = b
  if (path.startsWith('/org/')) return handleOrgOp(svc, path, b, actor.organizationId, post)
  if (!belongsToOrg(svc.db, caseId, actor)) throw missing()
  if (action === 'break-glass') return svc.walls.breakGlass(actor, b)
  if (action === 'revoke' && (!principalId || principalId === actor.principalId)) return svc.walls.write(actor, b, action)
  await svc.must(caseId, 'manage')
  if (path === '/access/grants') {
    if (!principalId || principalId === actor.principalId || !(await fetchMembers(svc)).some((m) => m.id === principalId)) throw invalid()
    if (b.revoke) {
      svc.db.prepare('UPDATE case_grants SET revoked_at=?,revision=revision+1 WHERE principal=? AND case_id=?').run(Date.now(), principalId, caseId)
      await syncGrant(svc, caseId, principalId, 'viewer', true)
    } else {
      await syncGrant(svc, caseId, principalId, b.role, false)
      svc.state().signal.throwIfAborted()
      svc.db.prepare(`INSERT INTO case_grants VALUES(?,?,?,?,NULL,1) ON CONFLICT(case_id,principal) DO UPDATE SET
        role=excluded.role,granted_by=excluded.granted_by,revoked_at=NULL,revision=revision+1`).run(caseId, principalId, b.role, actor.principalId)
    }
    return { caseId, principalId }
  }
  if (action === 'set') {
    const valid = await fetchMembers(svc)
    if (!Array.isArray(b.insiders) || !b.insiders.every((id) => valid.some((m) => m.id === id))) throw invalid()
  }
  return svc.walls.write(actor, b, action)
}

async function handleOperation(svc, path, b, actor, post) {
  const { caseId } = b, admin = actor.admin && !actor.local
  if (path === '/access/preview') return { caseIds: [...await listVisibleCaseIds(svc, actor)], identity_basis: actor.identity_basis, admin, principalId: actor.principalId }
  if (path === '/access/check') {
    const owner = await findOwnerCase(svc, b.resourceType, b.resourceId)
    if (!owner || [caseId, b.case_id].some((c) => c !== undefined && owner !== c)) throw missing()
    await svc.must(owner, b.action ?? 'view')
    if (b.action === 'export') svc.walls.clearanceGate(owner)
    return { allowed: true, caseId: owner }
  }
  if (path === '/access/batch') {
    if (!Array.isArray(b.items)) throw invalid()
    const results = []
    for (const item of b.items) {
      try {
        await svc.must(item.caseId, 'edit')
        if (typeof item.title !== 'string' || !item.title.trim() || !Number.isSafeInteger(item.expectedRevision)) throw invalid()
        const updated = svc.registry.cases.update(item.caseId, { title: item.title.trim() }, item.expectedRevision)
        results.push({ ok: true, revision: updated.revision })
      } catch (error) { if (!error.code || error.status >= 500) throw error; results.push({ ok: false, code: error.code }) }
    }
    return { results }
  }
  if (path === '/walls/status') {
    await svc.must(caseId)
    const scan = svc.walls.latest(caseId)
    return { identity_basis: actor.identity_basis, walled: !actor.local && !!svc.walls.wall(caseId), expiresAt: svc.walls.active(caseId, actor.principalId), status: scan?.status ?? 'disabled', revision: scan?.revision ?? 0, requestedBy: scan?.requested_by, decidedBy: scan?.decided_by }
  }
  const action = path.split('/').at(-1)
  if (['scan', 'decide', 'declare'].includes(action)) {
    await svc.must(caseId, action === 'decide' ? 'review' : action === 'declare' && b.action === 'finalize' ? 'export' : 'edit')
    return svc.walls.clearance(actor, b, action)
  }
  if (!admin) throw forbidden()
  return handleAdminOp(svc, path, action, b, actor, post)
}

function mountAccessRoutes(svc) {
  const { ctx, db, team, walls } = svc
  if (ctx.connection.bindShareCase) {
    ctx.effect(() => ctx.connection.bindShareCase((actor, id, purpose) => {
      if (purpose === 'export') svc.requireUploadOwner(actor, id, true)
      else if (purpose !== 'private' || !team || !belongsToOrg(db, id, actor) || walls.hiddenCaseIds(actor.principalId).has(id)) throw missing()
      const row = db.prepare("SELECT id,title,party,case_no,case_status FROM cases WHERE id=? AND deleted_at='' AND case_status<>'archived'").get(id)
      if (!row) throw missing()
      return row
    }))
  }
  for (const path of ACCESS_ROUTES) {
    const methods = path === '/access/preview' || path === '/walls/status' ? ['GET'] : ['/org/teams', '/org/members'].includes(path) ? ['GET', 'POST'] : ['POST']
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/juscite-cases' + path, methods, requestBody: 'buffered',
      async fetch(req) {
        try {
          const post = req.method === 'POST', body = post ? await req.json() : Object.fromEntries(queryOf(req))
          const result = await runAsActor(svc, req.signal, (actor) => handleOperation(svc, path, body, actor, post))
          return Response.json({ ok: true, ...result }, { headers: NO_STORE_HEADERS })
        } catch (error) {
          const status = error.status || 400
          return Response.json(status === 404 ? { code: 'not_found', message: '案件不存在' } : { code: error.code || 'validation_error', message: error.message }, { status })
        }
      },
    }))
  }
}

export function createCaseAccess(db, registry, ctx) {
  const team = process.env.JUSCITE_TEAM_MODE === '1', session = new AsyncLocalStorage()
  const walls = createWalls(db), org = createAssignments(db)
  ensureAccessSchema(db)
  const svc = {
    db, registry, ctx, team, session, walls, org,
    state: () => session.getStore(),
    visible: (id) => !team || (session.getStore()?.visible.has(id) === true && !walls.hiddenCaseIds(session.getStore().actor.principalId).has(id)),
    async must(id, action = 'view') {
      const s = session.getStore()
      if (!id || !await canAccess(svc, s.actor, id, action)) throw missing()
      s.visible.add(id)
    },
    requireUploadOwner(actor, caseId, exporting) {
      if (!team || !belongsToOrg(db, caseId, actor) || !listGrants(svc, actor).some((r) => r.id === caseId && r.role === 'owner')) throw missing()
      if (exporting) walls.clearanceGate(caseId)
    },
    clipHits: (hits, ourParty) => hits.map((hit) => hit.caseId && !svc.visible(hit.caseId) ? { ourParty, classification: hit.classification || 'unknown', matchedField: hit.matchedField || 'name', restricted: true } : hit),
    clip(row) {
      if (!team || !row) return row
      const hits = svc.clipHits(row.hitDetail?.hits ?? [], row.queryName)
      if (!hits.some((h) => h.restricted) && (!row.hitCaseId || svc.visible(row.hitCaseId))) return row
      return { id: row.id, queryName: row.queryName, status: row.status, hitParty: null, hitCaseId: null, hitSource: 'restricted', hitDetail: { hits, revision: row.hitDetail?.revision, authority_status: 'UNKNOWN' } }
    },
    ownsCheck: (id) => { const actor = session.getStore()?.actor; return !team || !!(actor && db.prepare('SELECT 1 FROM case_conflict_owners WHERE check_id=? AND org=? AND principal=?').get(id, actor.organizationId, actor.principalId)) },
    recordCheck: (id) => { const actor = session.getStore()?.actor; if (team && actor) db.prepare('INSERT INTO case_conflict_owners VALUES(?,?,?)').run(id, actor.organizationId, actor.principalId) },
    created(id) {
      if (!team) return
      const s = session.getStore()
      if (!s || s.creating !== id) throw forbidden()
      db.prepare('INSERT INTO case_organizations VALUES(?,?)').run(id, s.actor.organizationId)
      db.prepare("INSERT INTO case_grants VALUES(?,?,'owner',?,NULL,1)").run(id, s.actor.principalId, s.actor.principalId)
      s.visible.add(id)
    },
    asActor: (signal, callback) => runAsActor(svc, signal, callback),
    visibleCaseIds: (actor) => listVisibleCaseIds(svc, actor),
    canAccessCase: (actor, id, action, rights) => canAccess(svc, actor, id, action, rights),
    route: (path, req, handle) => authorizeRoute(svc, path, req, handle),
    mount: () => mountAccessRoutes(svc),
    ownerCaseOf: (kind, id) => findOwnerCase(svc, kind, id),
  }
  return {
    team, state: svc.state, asActor: svc.asActor, must: svc.must, requireUploadOwner: svc.requireUploadOwner,
    visible: svc.visible, visibleCaseIds: svc.visibleCaseIds, canAccessCase: svc.canAccessCase, created: svc.created,
    route: svc.route, mount: svc.mount, walls, org, clipHits: svc.clipHits, clip: svc.clip,
    ownsCheck: svc.ownsCheck, recordCheck: svc.recordCheck, ownerCaseOf: svc.ownerCaseOf,
  }
}
