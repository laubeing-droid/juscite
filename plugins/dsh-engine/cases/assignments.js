import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'

export function createAssignments(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS org_firms(id TEXT PRIMARY KEY,org TEXT,name TEXT,UNIQUE(org,name));
    CREATE TABLE IF NOT EXISTS org_teams(id TEXT PRIMARY KEY,firm_id TEXT,name TEXT,type TEXT CHECK(type IN ('business','lawyer')),UNIQUE(firm_id,name,type));
    CREATE TABLE IF NOT EXISTS org_members(team_id TEXT,principal TEXT,joined_at INTEGER,left_at INTEGER,PRIMARY KEY(team_id,principal));
    CREATE TABLE IF NOT EXISTS team_case_grants(team_id TEXT,case_id TEXT,level TEXT,PRIMARY KEY(team_id,case_id));`)
  const orgMembership=principal=>db.prepare('SELECT team_id FROM org_members WHERE principal=? AND left_at IS NULL').all(principal).map(r=>r.team_id)
  const sameTeamSet=(a,b)=>new Set(orgMembership(a).filter(id=>orgMembership(b).includes(id)))
  const teams=org=>db.prepare('SELECT t.*,f.name firm FROM org_teams t JOIN org_firms f ON t.firm_id=f.id WHERE f.org=? ORDER BY t.name').all(org)
  function create(org,{firm,name,type}) {
    if (![firm,name].every(v=>typeof v==='string'&&v.trim())||!['lawyer','business'].includes(type)) throw new NamedApiError('validation_error','须填写律所、团队名称和类型')
    db.prepare('INSERT OR IGNORE INTO org_firms VALUES(?,?,?)').run(randomUUID(),org,firm.trim())
    const firmId=db.prepare('SELECT id FROM org_firms WHERE org=? AND name=?').get(org,firm.trim()).id
    const id=randomUUID()
    if (!db.prepare('INSERT OR IGNORE INTO org_teams VALUES(?,?,?,?)').run(id,firmId,name.trim(),type).changes) throw new NamedApiError('conflict','同所同类型团队已存在',409)
    return {id}
  }
  const members=id=>db.prepare('SELECT principal FROM org_members WHERE team_id=? AND left_at IS NULL').all(id).map(r=>r.principal)
  const member=({teamId,principalId,remove})=>db.prepare('INSERT OR REPLACE INTO org_members VALUES(?,?,?,?)').run(teamId,principalId,Date.now(),remove?Date.now():null)
  const grant=({teamId,caseId,role,revoke})=>revoke
    ?db.prepare('DELETE FROM team_case_grants WHERE team_id=? AND case_id=?').run(teamId,caseId)
    :db.prepare('INSERT OR REPLACE INTO team_case_grants VALUES(?,?,?)').run(teamId,caseId,role)
  return {create,teams,members,member,grant,orgMembership,sameTeamSet}
}

/* ── P12-W12 (A0428): 案件主办/协办律师指派（manual + contract 双来源不互相覆盖）──
 * 来源：element-templatesHybridSystem (MIT) `backend/apps/contracts/services/assignment/lawyer_assignment_service.py`
 *       & `contracts/models/party.py` (ContractAssignment, ordering ["-is_primary", "order"]).
 * 许可全文随附于 `upstream/element-templates-assignments/LICENSE.txt`。
 * 注：原表名 `case_assignments` 已被 `access.js:20` 用作团队 ACL 授权表（case_id, principal, role），
 * 为避免破坏 ACL 语义与唯一键冲突，本模块落独立表 `case_lawyer_assignments`（路由面不变）。 */
function ensureCaseAssignmentsTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_lawyer_assignments (
    id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    person_name TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN('manual','contract')),
    is_primary INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(case_id, person_id, source)
  )`)
}

function listCaseAssignments(db, caseId) {
  return db.prepare('SELECT * FROM case_lawyer_assignments WHERE case_id = ? ORDER BY is_primary DESC, sort_order ASC, created_at ASC, id ASC')
    .all(caseId)
    .map((r) => ({
      id: r.id,
      caseId: r.case_id,
      personId: r.person_id,
      personName: r.person_name,
      source: r.source,
      isPrimary: Number(r.is_primary) === 1,
      sortOrder: Number(r.sort_order),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }))
}

export function setAssignments(registry, caseId, expectedRevision, list = []) {
  const db = registry.cases.db
  ensureCaseAssignmentsTable(db)
  const cid = String(caseId || '').trim()
  const caseRow = registry.cases.get(cid)
  if (!caseRow) throw new NamedApiError('not_found', `案件不存在: ${cid}`, 404)
  if (expectedRevision !== undefined && Number(expectedRevision) !== Number(caseRow.revision)) {
    throw new NamedApiError('revision_conflict', '案件已被修改，请刷新后重试', 409)
  }
  if (!Array.isArray(list)) throw new NamedApiError('validation_error', '指派列表须为数组', 400)

  const seen = new Set()
  const normalized = list.map((item, idx) => {
    const personId = String(item?.personId || item?.person_id || item?.personName || item?.person_name || '').trim()
    const personName = String(item?.personName || item?.person_name || personId).trim()
    if (!personId || !personName) throw new NamedApiError('validation_error', '律师姓名/标识不能为空', 400)
    if (seen.has(personId)) {
      throw new NamedApiError('duplicate_assignment', `重复指派律师: ${personName}`, 409)
    }
    seen.add(personId)
    return {
      personId,
      personName,
      isPrimary: Boolean(item?.isPrimary ?? item?.is_primary),
      sortOrder: Number.isInteger(item?.sortOrder ?? item?.sort_order) ? Number(item.sortOrder ?? item.sort_order) : idx,
    }
  })

  const manualPrimaries = normalized.filter((x) => x.isPrimary)
  if (manualPrimaries.length > 1) {
    throw new NamedApiError('primary_conflict', '同一案件仅允许设置一名主办律师', 409)
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    const before = listCaseAssignments(db, cid)
    const contractPrimaries = before.filter((r) => r.source === 'contract' && r.isPrimary)
    // 若手工显式指定新主办，确保跨 manual+contract 总主办数仍为恰好 1（如冲突且未要求接管则 409）
    if (manualPrimaries.length === 1 && contractPrimaries.length > 0 && contractPrimaries[0].personId !== manualPrimaries[0].personId) {
      throw new NamedApiError('primary_conflict', '已有合同主办律师，禁止并发设置第二主办', 409)
    }
    db.prepare("DELETE FROM case_lawyer_assignments WHERE case_id = ? AND source = 'manual'").run(cid)
    const now = Date.now()
    const insert = db.prepare(`INSERT INTO case_lawyer_assignments (id, case_id, person_id, person_name, source, is_primary, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, ?)`)
    for (const item of normalized) {
      insert.run(`asg_${randomUUID().slice(0, 12)}`, cid, item.personId, item.personName, item.isPrimary ? 1 : 0, item.sortOrder, now, now)
    }
    const after = listCaseAssignments(db, cid)
    const changed = JSON.stringify(before.map((x) => [x.personId, x.source, x.isPrimary, x.sortOrder]))
      !== JSON.stringify(after.map((x) => [x.personId, x.source, x.isPrimary, x.sortOrder]))
    if (changed) {
      registry.cases.appendAudit('case.assignment.set', cid, { before, after })
    }
    db.exec('COMMIT')
    return { ok: true, caseId: cid, assignments: after, primary: after.find((x) => x.isPrimary) || null }
  } catch (err) {
    try { db.exec('ROLLBACK') } catch {}
    throw err
  }
}

export function syncFromContract(registry, caseId, contractAssignments = []) {
  const db = registry.cases.db
  ensureCaseAssignmentsTable(db)
  const cid = String(caseId || '').trim()
  const caseRow = registry.cases.get(cid)
  if (!caseRow) throw new NamedApiError('not_found', `案件不存在: ${cid}`, 404)
  if (!Array.isArray(contractAssignments)) throw new NamedApiError('validation_error', '合同指派列表须为数组', 400)

  const normalized = contractAssignments.map((item, idx) => {
    const personId = String(item?.personId || item?.person_id || item?.personName || item?.person_name || '').trim()
    const personName = String(item?.personName || item?.person_name || personId).trim()
    if (!personId || !personName) throw new NamedApiError('validation_error', '合同指派律师标识不能为空', 400)
    return {
      personId,
      personName,
      isPrimary: Boolean(item?.isPrimary ?? item?.is_primary),
      sortOrder: Number.isInteger(item?.sortOrder ?? item?.sort_order) ? Number(item.sortOrder ?? item.sort_order) : idx,
    }
  })

  db.exec('BEGIN IMMEDIATE')
  try {
    const before = listCaseAssignments(db, cid)
    // 仅重写 source='contract' 行；manual 行一律不碰
    db.prepare("DELETE FROM case_lawyer_assignments WHERE case_id = ? AND source = 'contract'").run(cid)
    const now = Date.now()
    const insert = db.prepare(`INSERT INTO case_lawyer_assignments (id, case_id, person_id, person_name, source, is_primary, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'contract', ?, ?, ?, ?)`)
    for (const item of normalized) {
      insert.run(`asg_${randomUUID().slice(0, 12)}`, cid, item.personId, item.personName, item.isPrimary ? 1 : 0, item.sortOrder, now, now)
    }
    const after = listCaseAssignments(db, cid)
    registry.cases.appendAudit('case.assignment.sync_contract', cid, { before, after })
    db.exec('COMMIT')
    return { ok: true, caseId: cid, assignments: after, primary: after.find((x) => x.isPrimary) || null }
  } catch (err) {
    try { db.exec('ROLLBACK') } catch {}
    throw err
  }
}

export function mountAssignments(ctx, registry) {
  const db = registry.cases.db
  ensureCaseAssignmentsTable(db)
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/assignments${suffix}`,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        return json(await registry.access.route(`/assignments${suffix}`, request, () => handler(request)))
      } catch (e) {
        return json({ ok: false, code: e?.code || 'assignment_error', message: e?.message || String(e) }, e?.status || 500)
      }
    },
  }), `juscite-cases: assignments${suffix}`)

  route('', ['GET', 'HEAD'], (req) => {
    const cid = new URL(req.url).searchParams.get('caseId') || ''
    if (!cid) throw new NamedApiError('validation_error', '缺少 caseId', 400)
    const rows = listCaseAssignments(db, cid)
    return { ok: true, caseId: cid, assignments: rows, primary: rows.find((x) => x.isPrimary) || null }
  })
  route('/set', ['POST'], async (req) => {
    const body = await req.json().catch(() => ({}))
    return setAssignments(registry, body.caseId, body.expectedRevision, body.assignments || body.list || [])
  })
  route('/sync-contract', ['POST'], async (req) => {
    const body = await req.json().catch(() => ({}))
    return syncFromContract(registry, body.caseId, body.assignments || body.list || [])
  })
}
