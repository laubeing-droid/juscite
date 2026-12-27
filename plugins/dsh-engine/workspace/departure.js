import { randomUUID } from 'node:crypto'
import { mountTeamEndpoints } from './team-access.js'

function ensureDepartureTables(ports) {
  ports.schema(`CREATE TABLE IF NOT EXISTS departure_plans(id TEXT PRIMARY KEY,leavingPrincipalId TEXT,successorPrincipalId TEXT,status TEXT,createdAt INTEGER,executedAt INTEGER,snapshot TEXT);
    CREATE TABLE IF NOT EXISTS departure_items(planId TEXT,kind TEXT,resourceId TEXT,action TEXT CHECK(action IN('transfer','archive','keep')),dependsOn TEXT,doneAt INTEGER,
      status TEXT,originalAuthorId TEXT,currentOwnerId TEXT,PRIMARY KEY(planId,kind,resourceId));`)
}

function ensureDeparture(ports, { actor, session }) {
  if (actor.role !== 'owner' || !session.stepUp) ports.fail('access_step_up_required', 403)
  ensureDepartureTables(ports)
}

function buildInventory(ports, id) {
  const acl = ports.all(`SELECT a.* FROM resource_acls a WHERE EXISTS(SELECT 1 FROM resource_acls b
    WHERE a.kind=b.kind AND a.resourceId=b.resourceId AND (b.principalId=? OR b.grantedBy=?))
    ORDER BY a.kind,a.resourceId,a.principalId`, id, id)
  const groups = new Map()
  for (const row of acl) {
    const key = row.kind + ':' + row.resourceId
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  const rows = []
  for (const [key, list] of groups) {
    const { kind, resourceId } = list[0]
    const mine = list.find(r => r.principalId === id)
    const owned = mine?.role === 'owner'
    const shared = list.some(r => r.principalId !== id && r.role !== 'deny' && (owned || r.grantedBy === id))
    const refs = kind === 'case' && shared ? ports.all("SELECT kind,resourceId FROM resources WHERE caseId=? AND kind IN ('chat','document') ORDER BY kind,resourceId", resourceId) : []
    const dependencies = refs.some(r => r.kind === 'chat') ? refs : []
    if (!owned && !shared && (!mine || mine.role === 'deny')) continue
    const author = ports.get("SELECT actor FROM audit_events WHERE action='resource.register' AND kind=? AND resourceId=? ORDER BY id LIMIT 1", kind, resourceId)
    rows.push({
      key, kind, resourceId, owned, shared, dependencies, originalAuthorId: author?.actor ?? null,
      participation: !!mine && !owned, action: owned ? 'archive' : 'keep', grants: list,
    })
  }
  return rows
}

const planOf = (ports, id) => ports.get('SELECT * FROM departure_plans WHERE id=?', ports.required(id)) || ports.fail('team_not_found', 404)

function planResult(ports, id) {
  const { snapshot, ...plan } = planOf(ports, id)
  return { ...plan, items: ports.all('SELECT rowid AS itemId,* FROM departure_items WHERE planId=? ORDER BY rowid', id) }
}

function assignResource(ports, row, id, actor) {
  ports.member(id)
  const deny = ports.get('SELECT role FROM resource_acls WHERE kind=? AND resourceId=? AND principalId=?', row.kind, row.resourceId, id)
  if (deny?.role === 'deny') ports.fail('team_successor_denied', 409)
  ports.run("INSERT OR REPLACE INTO resource_acls VALUES(?,?,?,'owner',?,?)", row.kind, row.resourceId, id, actor.id, Date.now())
  return ['case', 'document'].includes(row.kind) ? 'pending' : 'done'
}

function refreshPlan(ports, id) {
  const pending = ports.get("SELECT 1 FROM departure_items WHERE status='pending' AND planId=?", id)
  ports.run('UPDATE departure_plans SET status=? WHERE id=?', pending ? 'pending' : 'done', id)
  return planResult(ports, id)
}

function previewDeparture(ports, args) {
  ensureDeparture(ports, args)
  const { input } = args
  if (input.history) return { plans: ports.all('SELECT id FROM departure_plans WHERE executedAt IS NOT NULL ORDER BY createdAt DESC').map(r => planResult(ports, r.id)) }
  let id = input.planId
  if (!id) {
    const leaving = ports.member(ports.required(input.principalId))
    const successor = ports.member(ports.required(input.successorPrincipalId))
    if (leaving.id === successor.id) ports.fail('team_successor_invalid', 409)
    id = randomUUID()
    ports.run("INSERT INTO departure_plans VALUES(?,?,?,'pending',?,NULL,?)", id, leaving.id, successor.id, Date.now(), JSON.stringify(buildInventory(ports, leaving.id)))
  }
  const plan = planOf(ports, id)
  if (plan.executedAt) return planResult(ports, id)
  const rows = JSON.parse(plan.snapshot)
  const start = Number(input.cursor ?? 0), limit = Number(input.limit ?? 50)
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) ports.fail('team_cursor_invalid')
  const counts = { owned: 0, shared: 0, dependencies: 0, participation: 0 }
  for (const row of rows) for (const k of Object.keys(counts)) counts[k] += k === 'dependencies' ? row.dependencies.filter(d => d.kind === 'document').length : Number(row[k])
  return {
    planId: id, counts, total: rows.length, cursor: start + limit < rows.length ? start + limit : null,
    items: rows.slice(start, start + limit).map(({ grants, ...row }) => row),
  }
}

function executeDeparture(ports, args) {
  ensureDeparture(ports, args)
  const { input, actor, prefs } = args, plan = planOf(ports, input.planId)
  if (plan.executedAt) return planResult(ports, plan.id)
  const leaving = ports.member(plan.leavingPrincipalId), next = ports.member(plan.successorPrincipalId)
  if (leaving.role === 'owner' && !ports.get("SELECT 1 FROM memberships m JOIN principals p ON p.id=m.principalId WHERE role='owner' AND disabledAt IS NULL AND id<>?", leaving.id)) ports.fail('team_last_owner', 409)
  if (leaving.id === prefs.localAccount) ports.fail('team_local_account_required', 409)
  const rows = buildInventory(ports, leaving.id)
  if (JSON.stringify(rows) !== plan.snapshot) ports.fail('team_plan_stale', 409)
  if (!Array.isArray(input.items) || input.items.length !== rows.length) ports.fail('team_plan_incomplete', 409)
  const choices = new Map(input.items.map(item => [item.key, item.action])), now = Date.now()
  for (const row of rows) {
    const action = choices.get(row.key)
    if (!['transfer', 'archive', 'keep'].includes(action) || (!row.owned && action !== 'keep')) ports.fail('team_action_invalid')
    let status = 'kept', owner = null
    if (row.owned) {
      status = 'archived'
      if (action === 'transfer') {
        owner = next.id
        status = assignResource(ports, row, owner, actor)
        ports.run('UPDATE resource_acls SET grantedBy=? WHERE kind=? AND resourceId=? AND grantedBy=?', owner, row.kind, row.resourceId, leaving.id)
      }
    }
    ports.run('INSERT INTO departure_items VALUES(?,?,?,?,?,?,?,?,?)', plan.id, row.kind, row.resourceId, action,
      JSON.stringify(row.dependencies), status === 'pending' ? null : now, status, row.originalAuthorId, owner)
  }
  ports.disableAccount(leaving.id)
  ports.run('UPDATE departure_plans SET executedAt=?,snapshot=NULL WHERE id=?', now, plan.id)
  ports.audit(actor, 'departure.execute', {}, null, { id: plan.id, leaving: leaving.id, successor: next.id })
  return refreshPlan(ports, plan.id)
}

function restoreDeparture(ports, args) {
  ensureDeparture(ports, args)
  const { input, actor } = args, plan = planOf(ports, input.planId)
  if (!plan.executedAt || !Array.isArray(input.itemIds) || !input.itemIds.length) ports.fail('team_input_invalid')
  for (const id of input.itemIds) {
    const row = ports.get("SELECT * FROM departure_items WHERE rowid=? AND planId=? AND status='archived'", id, plan.id)
    if (!row) ports.fail('team_not_found', 404)
    const owner = input.abandon === true ? null : ports.required(input.successorPrincipalId ?? plan.successorPrincipalId)
    if (owner === plan.leavingPrincipalId) ports.fail('team_successor_invalid', 409)
    const status = owner ? assignResource(ports, row, owner, actor) : 'abandoned'
    ports.run('UPDATE departure_items SET status=?,currentOwnerId=?,doneAt=? WHERE rowid=?',
      status === 'done' ? 'restored' : status, owner, status === 'pending' ? null : Date.now(), id)
  }
  ports.audit(actor, input.abandon ? 'departure.abandon' : 'departure.restore', {}, null, { id: plan.id })
  return refreshPlan(ports, plan.id)
}

function sweepDepartures(ports, args) {
  ensureDeparture(ports, args)
  if (args.input.confirm !== true) ports.fail('team_confirmation_required')
  const removed = ports.run(`DELETE FROM departure_items WHERE status IN ('restored','abandoned') AND dependsOn='[]'
    AND NOT EXISTS(SELECT 1 FROM resources r WHERE r.caseId=departure_items.resourceId)
    AND NOT EXISTS(SELECT 1 FROM departure_items i,json_each(i.dependsOn) j WHERE json_extract(j.value,'$.resourceId')=departure_items.resourceId)`).changes
  ports.audit(args.actor, 'departure.sweep', {}, null, { removed })
  return { removed }
}

function archiveDisabled(ports, { actor, user }) {
  const rows = buildInventory(ports, user.id)
  if (!rows.length) return
  ensureDepartureTables(ports)
  const id = randomUUID(), now = Date.now()
  ports.run("INSERT INTO departure_plans VALUES(?,?,NULL,'done',?,?,NULL)", id, user.id, now, now)
  for (const row of rows) ports.run('INSERT INTO departure_items VALUES(?,?,?,?,?,?,?,?,NULL)', id, row.kind, row.resourceId,
    row.owned ? 'archive' : 'keep', JSON.stringify(row.dependencies), now, row.owned ? 'archived' : 'kept', row.originalAuthorId)
  ports.audit(actor, 'departure.archive', {}, null, { id, leaving: user.id })
}

// Called inside the same BEGIN IMMEDIATE as member validation and ACL changes.
export function createDepartureService(ports) {
  return {
    'before-disable': args => archiveDisabled(ports, args),
    'departures/preview': args => previewDeparture(ports, args),
    'departures/execute': args => executeDeparture(ports, args),
    'departures/restore': args => restoreDeparture(ports, args),
    'departures/sweep': args => sweepDepartures(ports, args),
  }
}

export function mountDepartureRoutes(ctx, team, access, loopback) {
  team.extend(createDepartureService)
  mountTeamEndpoints(ctx, team, access, {
    'departures/preview': ['GET', 'POST'], 'departures/execute': ['POST'],
    'departures/restore': ['POST'], 'departures/sweep': ['POST'],
  }, async (route, result, request) => {
    if (route === 'departures/execute') access.revokePrincipal(result.leavingPrincipalId)
    if (!['departures/execute', 'departures/restore'].includes(route)) return
    for (const item of result.items.filter(i => i.status === 'pending')) {
      item.receipt = 'unconfirmed'
      if (!['case', 'document'].includes(item.kind)) continue
      try {
        const reply = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', {
          method: 'POST', requestHeaders: request.headers,
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
          body: { resourceType: item.kind, resourceId: item.resourceId, action: 'manage' },
        })
        // A manage check proves only the caller's permission, never a completed transfer.
        if (reply.allowed && (item.kind === 'document' || reply.caseId === item.resourceId)) item.receipt = 'caller_can_manage'
      } catch { item.receipt = request.signal.aborted ? 'interrupted' : 'owner_unavailable' }
    }
  })
}
