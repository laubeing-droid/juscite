import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { apiError, conflict, forbidden, missing as notFound } from './lib/shared.js'

const missing = () => notFound('案件不存在')
const deny = () => forbidden('须具备管理权限并完成身份复核')
const eventError = () => apiError('security_event_write_failed', 'security_event_write_failed', 503)

function ensureWallsSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS clearance_history(case_id TEXT,revision INTEGER,status TEXT,requested_by TEXT,
      decided_by TEXT,reason TEXT,decided_at INTEGER,identity_basis TEXT,PRIMARY KEY(case_id,revision));
    CREATE TABLE IF NOT EXISTS case_walls(case_id TEXT PRIMARY KEY, reason TEXT NOT NULL,
    insider_principals_json TEXT NOT NULL, created_by TEXT NOT NULL, revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS wall_grants(case_id TEXT,principal TEXT,reason TEXT,expires_at INTEGER,
      created_by TEXT,revoked_at INTEGER,PRIMARY KEY(case_id,principal));
    CREATE TABLE IF NOT EXISTS walls_audit(id INTEGER PRIMARY KEY,case_id TEXT,actor TEXT,action TEXT,expires_at INTEGER,stamp INTEGER,before_json TEXT,after_json TEXT);
    CREATE TABLE IF NOT EXISTS case_clearance(case_id TEXT PRIMARY KEY,requested_by TEXT,revision INTEGER,
      snapshot TEXT,status TEXT,decided_by TEXT,reason TEXT,decided_at INTEGER,identity_basis TEXT);`)
}

const readWall = (db, id) => db.prepare('SELECT * FROM case_walls WHERE case_id=?').get(id)
const readActiveGrant = (db, id, principal) => db.prepare(
  'SELECT expires_at FROM wall_grants WHERE case_id=? AND principal=? AND revoked_at IS NULL AND expires_at>?',
).get(id, principal, Date.now())?.expires_at
const readLatestClearance = (db, id) => db.prepare('SELECT * FROM case_clearance WHERE case_id=?').get(id)

function hiddenCaseIds(db, principal) {
  return new Set(db.prepare(`SELECT w.case_id FROM case_walls w
    WHERE NOT EXISTS (SELECT 1 FROM json_each(w.insider_principals_json) WHERE value=?)
    AND NOT EXISTS (SELECT 1 FROM wall_grants g WHERE g.case_id=w.case_id AND principal=? AND revoked_at IS NULL AND expires_at>?)`)
    .all(principal, principal, Date.now()).map((row) => row.case_id))
}

function exclusionClause(column, hidden) {
  if (!['id', 'case_id', 'c.id'].includes(column)) throw new Error('unsupported case column')
  return hidden.size ? { sql: ' AND ' + column + ' NOT IN (' + [...hidden].map(() => '?').join(',') + ')', params: [...hidden] } : { sql: '', params: [] }
}

function applyWallAction(db, action, id, input, previous) {
  const { caseId, reason, insiders } = input
  if (!previous && action !== 'set') throw missing()
  if (typeof reason !== 'string' || [...reason.trim()].length < (action === 'break-glass' ? 10 : 4)) {
    throw apiError('validation_error', '破窗理由至少十字，其他管理理由至少四字')
  }
  if (action === 'break-glass') {
    if (JSON.parse(previous.insider_principals_json).includes(id) || readActiveGrant(db, caseId, id)) throw conflict('已在墙内或已有有效授权')
    const expiresAt = Date.now() + 1800000
    db.prepare('INSERT OR REPLACE INTO wall_grants VALUES(?,?,?,?,?,NULL)').run(caseId, id, reason.trim(), expiresAt, id)
    return expiresAt
  }
  if (action === 'revoke') {
    if (!db.prepare('UPDATE wall_grants SET revoked_at=? WHERE case_id=? AND principal=? AND revoked_at IS NULL').run(Date.now(), caseId, input.principalId || id).changes) throw missing()
    return null
  }
  if (action === 'set') {
    if (!Array.isArray(insiders) || !insiders.length) throw apiError('validation_error', '须指定墙内成员')
    db.prepare('INSERT OR REPLACE INTO case_walls VALUES(?,?,?,?,?)').run(caseId, reason.trim(), JSON.stringify([...new Set(insiders)]), id, (previous?.revision || 0) + 1)
  } else {
    db.prepare('DELETE FROM case_walls WHERE case_id=?').run(caseId)
  }
  db.prepare('UPDATE wall_grants SET revoked_at=? WHERE case_id=? AND revoked_at IS NULL').run(Date.now(), caseId)
  return null
}

function writeWall(db, actor, input, action) {
  if (actor.local) throw apiError('local_single_user', '单人模式不提供人员隔离', 409)
  if (!actor.admin || !actor.stepUp) throw deny()
  const { caseId } = input, id = actor.principalId
  const ledger = process.env.JUSCITE_DATA_DIR && join(process.env.JUSCITE_DATA_DIR, 'modules', 'team-access.sqlite')
  if (!ledger || !existsSync(ledger)) throw eventError()
  try { db.prepare('ATTACH DATABASE ? AS auth_ledger').run(ledger) } catch { throw eventError() }
  try {
    db.exec('BEGIN IMMEDIATE')
    const previous = readWall(db, caseId)
    const expiresAt = applyWallAction(db, action, id, input, previous)
    try {
      db.prepare('INSERT INTO auth_ledger.security_events VALUES(NULL,?,?,?,?,?,?,?,?)')
        .run('wall.' + action, 'ok', id, caseId, caseId, Date.now(), '/api/juscite-cases/walls/' + action, null)
    } catch { throw eventError() }
    db.prepare('INSERT INTO walls_audit(case_id,actor,action,expires_at,stamp,before_json,after_json) VALUES(?,?,?,?,?,?,?)')
      .run(caseId, id, action, expiresAt, Date.now(), previous?.insider_principals_json ?? null, readWall(db, caseId)?.insider_principals_json ?? null)
    db.exec('COMMIT')
    return { caseId, expiresAt, audit: 'walls_audit' }
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  } finally { db.exec('DETACH DATABASE auth_ledger') }
}

// Compare the underlying parties, not the display label or a caller's old scan.
function readConflictFacts(db, id) {
  const rows = db.prepare(`SELECT p.id,p.case_id,p.name,p.role,p.client_id,c.case_status FROM case_parties p JOIN cases c ON p.case_id=c.id
    WHERE COALESCE((SELECT org FROM case_organizations WHERE case_id=c.id),'')=COALESCE((SELECT org FROM case_organizations WHERE case_id=?),'') AND c.deleted_at='' AND (p.case_id=? OR EXISTS (SELECT 1 FROM case_parties own WHERE own.case_id=?
      AND (trim(own.name)=trim(p.name) OR (own.client_id<>'' AND own.client_id=p.client_id)))) ORDER BY p.id`).all(id, id, id)
  const own = rows.filter((r) => r.case_id === id)
  const direct = rows.some((other) => other.case_id !== id && other.case_status === 'active' && own.some((p) =>
    ((p.role === 'CLIENT' && other.role === 'OPPOSING_PARTY') || (p.role === 'OPPOSING_PARTY' && other.role === 'CLIENT')) &&
    (p.client_id && other.client_id ? p.client_id === other.client_id : p.name.trim() === other.name.trim())))
  return { snapshot: JSON.stringify(rows), direct }
}

function assertClearanceGate(db, id) {
  const scan = readLatestClearance(db, id)
  if (!scan) return
  if (readConflictFacts(db, id).snapshot !== scan.snapshot) throw apiError('clearance_stale', '主体已变化，须重新检查', 409)
  if (!['approved', 'clear'].includes(scan.status)) throw apiError('clearance_required', '利冲管控尚未放行', 409)
}

function runClearance(db, actor, input, action) {
  const { caseId, expectedRevision, reason, decision } = input
  const basis = actor.local ? 'local_single_user' : 'team'
  db.exec('BEGIN IMMEDIATE')
  try {
    const prior = readLatestClearance(db, caseId)
    if (action === 'scan') {
      if ((prior?.revision ?? 0) !== expectedRevision) throw apiError('revision_conflict', '扫描已变化', 409)
      if (prior) {
        db.prepare('INSERT INTO clearance_history VALUES(?,?,?,?,?,?,?,?)').run(
          caseId, prior.revision, prior.status, prior.requested_by, prior.decided_by, prior.reason, prior.decided_at, prior.identity_basis,
        )
      }
      const { direct, snapshot } = readConflictFacts(db, caseId)
      db.prepare('INSERT OR REPLACE INTO case_clearance VALUES(?,?,?,?,?,NULL,NULL,NULL,?)')
        .run(caseId, actor.principalId, expectedRevision + 1, snapshot, direct ? 'pending' : 'clear', basis)
    } else if (action === 'decide') {
      if (!prior || prior.status !== 'pending' || prior.revision !== expectedRevision) throw apiError('revision_conflict', '无对应的待决版本', 409)
      if (!actor.local && (!actor.admin || prior.requested_by === actor.principalId)) throw deny()
      if (typeof reason !== 'string' || !reason.trim() || !['approve', 'reject'].includes(decision)) throw apiError('validation_error', '须给出决定和理由')
      if (readConflictFacts(db, caseId).snapshot !== prior.snapshot) throw apiError('clearance_stale', '主体已变化，须重新检查', 409)
      db.prepare("UPDATE case_clearance SET status=?,decided_by=?,reason=?,decided_at=?,identity_basis=? WHERE case_id=? AND revision=? AND status='pending'")
        .run(decision === 'approve' ? 'approved' : 'rejected', actor.principalId, reason.trim(), Date.now(), basis, caseId, expectedRevision)
    } else {
      if (!['finalize', 'undertake'].includes(input.action)) throw apiError('validation_error', '声明动作无效')
      assertClearanceGate(db, caseId)
    }
    const row = readLatestClearance(db, caseId)
    db.prepare('INSERT INTO walls_audit(case_id,actor,action,stamp,after_json) VALUES(?,?,?,?,?)')
      .run(caseId, actor.principalId, action === 'declare' ? input.action : action, Date.now(), JSON.stringify({ revision: row?.revision, status: row?.status, identity_basis: basis }))
    db.exec('COMMIT')
    return { revision: row?.revision ?? 0, status: row?.status ?? 'disabled', decidedBy: row?.decided_by, requestedBy: row?.requested_by, identity_basis: basis, legalConclusion: 'UNKNOWN' }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function createWalls(db) {
  ensureWallsSchema(db)
  return {
    hiddenCaseIds: (principal) => hiddenCaseIds(db, principal),
    exclusionClause,
    active: (id, principal) => readActiveGrant(db, id, principal),
    wall: (id) => readWall(db, id),
    write: (actor, input, action) => writeWall(db, actor, input, action),
    breakGlass: (actor, input) => writeWall(db, actor, input, 'break-glass'),
    latest: (id) => readLatestClearance(db, id),
    clearance: (actor, input, action) => runClearance(db, actor, input, action),
    clearanceGate: (id) => assertClearanceGate(db, id),
  }
}
