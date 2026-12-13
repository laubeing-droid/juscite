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
