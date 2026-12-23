import { DatabaseSync } from 'node:sqlite'
import { randomUUID, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createApiKeyService, fail, keyDigest } from './api-keys.js'
import { documentAccessAllows, documentRequiredRole, accessAllows, accessDenialReason } from './upstream/acl-matrix/access.matrix.js'

/** A0124: canonical email normalization (trim + lowercase). */
export const normalizeEmail = value => String(value ?? '').trim().toLowerCase()

const prefix = '/api/juscite-workspace/team/'
const actions = {viewer:['read','export'], editor:['read','write','export'], owner:['read','write','export','manage','delete'], deny:[]}
const kinds = ['case','document','chat','skill','tabular_review','questionnaire','calendar','mailbox','invoicePool','schedule-link','calc','wiki']
const memberRoles = ['owner','admin','member']
const required = (value, limit=128) => {
  if (typeof value !== 'string' || !value.trim() || value.length>limit || value.includes('\0')) fail('team_input_invalid')
  return value.trim()
}
const emailOf = value => {
  const email = required(value,254).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('team_email_invalid')
  return email
}
function objectOf(input) {
  if (!kinds.includes(input.kind)) fail('team_kind_invalid')
  return { kind:input.kind, resourceId:required(input.resourceId) }
}

export function createTeamAccessService({dataDir}) {
  const directory = join(resolve(dataDir),'modules')
  const file = join(directory,'team-access.sqlite')
  let db, keys, securityRecorder, securityRoute, closed = false
  const extensions=new Map()
  const context=()=>({disableAccount,get,all,run,member,register,audit,resource,roleFor,allowed,grant,required,emailOf,fail,
    schema:sql=>db.exec(sql), objectOf, transaction})
  function open(create=false) {
    if (closed) fail('team_unavailable',503)
    if (db) return true
    if (!create && !existsSync(file)) return false
    mkdirSync(directory,{recursive:true})
    const connection = new DatabaseSync(file)
    try {
      connection.exec(`
        PRAGMA busy_timeout=4000;
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;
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
      `)
      keys = createApiKeyService(connection)
      db = connection
      return true
    } catch (error) { connection.close(); throw error }
  }
  const get = (sql,...args) => db.prepare(sql).get(...args)
  const all = (sql,...args) => db.prepare(sql).all(...args)
  const run = (sql,...args) => db.prepare(sql).run(...args)
  function transaction(callback) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = callback()
      db.exec('COMMIT')
      return result
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const config = () => open() && get('SELECT * FROM team_prefs WHERE id=1')
  const memberQuery = 'SELECT p.*,m.role FROM principals p JOIN memberships m ON m.principalId=p.id'
  function member(id) {
    const user = get(memberQuery+' WHERE p.id=? AND p.disabledAt IS NULL',id)
    if (!user) fail('team_not_found',404)
    return user
  }
  function register(id, displayName, email, role, account) {
    if (get('SELECT 1 FROM principals WHERE emailNorm=?',email)) fail('team_email_in_use',409)
    if (account && get('SELECT 1 FROM accounts WHERE username=?',account.username)) fail('team_username_in_use',409)
    run('INSERT INTO principals VALUES(?,?,?,NULL,?)',id,required(displayName),email,Date.now())
    run('INSERT INTO memberships VALUES(?,?)',id,role)
    if (account) run('INSERT INTO accounts VALUES(?,?,?)',id,account.username,JSON.stringify(account))
    return member(id)
  }
  function audit(actor,action,details={},before=null,after=null,result='ok') {
    if(securityRecorder&&/^(enable|disable|role|register|grant|leave|policy|private\.(permit|open|close)|key\.(create|revoke|delete)|invite\.revoke|guest\.(issue|revoke)|group\.(add|remove|delete))$/.test(action)){
      const revoke=action==='grant'&&!after?.role
      securityRecorder({eventType:'team.'+(revoke?'revoke':action),actor:actor.id,route:securityRoute,
        resourceId:details.resourceId??before?.id??after?.id??after?.principalId,
        caseId:details.kind==='case'?details.resourceId:details.caseId})
    }
    run('INSERT INTO audit_events VALUES(NULL,?,?,?,?,?,?,?,?,?)',action,details.kind??null,details.resourceId??null,
      actor.id,typeof details.declaredAuthor==='string'?details.declaredAuthor.slice(0,128):null,
      JSON.stringify(before),JSON.stringify(after),result,Date.now())
  }
  function resource(input) {
    const {kind,resourceId} = objectOf(input)
    const row = get('SELECT * FROM resources WHERE kind=? AND resourceId=?',kind,resourceId)
    if (!row) fail('team_not_found',404)
    return row
  }
  function resolveOrgContentRole(actor,row,options={}) {
    if (!row) return { role:'deny', source:'none', via:null, documentRole:options.documentRole??null, documentLifecycle:options.documentLifecycle??null }
    const directRoles = all(`SELECT role FROM resource_acls WHERE kind=? AND resourceId=? AND
      (principalId=? OR principalId IN (SELECT groupId FROM group_members WHERE principalId=?))`,row.kind,row.resourceId,actor.id,actor.id)
      .map(item=>item.role)
    if (!row.caseId) {
      if (directRoles.includes('deny')) return { role:'deny', source:'direct', via:'deny', documentRole:options.documentRole??null, documentLifecycle:options.documentLifecycle??null }
      const direct = ['owner','editor','viewer'].find(r=>directRoles.includes(r))
      if (direct) return { role:direct, source:direct==='owner'?'personal':'direct', via:direct==='owner'?'owner':'direct_grant', documentRole:options.documentRole??null, documentLifecycle:options.documentLifecycle??null }
      return { role:'deny', source:'none', via:null, documentRole:options.documentRole??null, documentLifecycle:options.documentLifecycle??null }
    }
    const parentRoles = all(`SELECT role FROM resource_acls WHERE kind='case' AND resourceId=? AND
      (principalId=? OR principalId IN (SELECT groupId FROM group_members WHERE principalId=?))`,row.caseId,actor.id,actor.id)
      .map(item=>item.role)
    if (parentRoles.includes('deny')) return { role:'deny', source:'inherited', caseId:row.caseId, via:'deny', documentRole:options.documentRole??null, documentLifecycle:options.documentLifecycle??null }
    const inherited = ['owner','editor','viewer'].find(r=>parentRoles.includes(r))
    if (inherited) return { role:inherited, source:'inherited', caseId:row.caseId, via:'project_grant', documentRole:options.documentRole??null, documentLifecycle:options.documentLifecycle??null }
    return { role:'deny', source:'none', caseId:row.caseId, via:null, documentRole:options.documentRole??null, documentLifecycle:options.documentLifecycle??null }
  }
  function roleFor(actor,row) {
    return resolveOrgContentRole(actor,row).role
  }
  const DOC_ACTION_MAP = { read:'read_document', view:'read_document', write:'edit_document', edit:'edit_document', export:'export_document', manage:'assign_document_role', delete:'delete_document' }
  function authorizeResource(actor,input,row) {
    const rawAction = required(input.action,64)
    const kind = input.kind ?? row?.kind
    if (!row) {
      return { allowed:false, denied:true, reason:'not-found', requiredRole:kind==='document'?documentRequiredRole(DOC_ACTION_MAP[rawAction]??rawAction):'Authorized' }
    }
    const resolved = resolveOrgContentRole(actor,row,{
      documentRole:input.documentRole??null,
      documentLifecycle:input.documentLifecycle??null,
    })
    if (resolved.role==='deny') {
      return { allowed:false, denied:true, reason:'not-found', requiredRole:kind==='document'?documentRequiredRole(DOC_ACTION_MAP[rawAction]??rawAction):'Authorized' }
    }
    if (actor.scope && (actor.scope.kind!==row.kind || actor.scope.resourceId!==row.resourceId || !actor.scope.actions.includes(rawAction))) {
      return { allowed:false, denied:true, reason:'forbidden', requiredRole:'Authorized' }
    }
    const grantObj = {
      role: resolved.role,
      source: input.source ?? (row.caseId ? 'member' : 'direct'),
      documentRole: input.documentRole ?? null,
      documentLifecycle: input.documentLifecycle ?? null,
    }
    if (kind==='document') {
      const docAction = DOC_ACTION_MAP[rawAction] ?? rawAction
      let ok = documentAccessAllows(grantObj, docAction)
      if (ok && actor.role!=='owner' && ['delete','export','delete_document','export_document'].includes(rawAction)) {
        const policy = get('SELECT * FROM data_policy WHERE id=1')
        const isDelete = rawAction==='delete' || rawAction==='delete_document'
        ok = Boolean(isDelete ? policy?.allowMemberDeletes : policy?.allowMemberExports)
      }
      if (!ok) {
        const reason = accessDenialReason(grantObj, { resource:{ kind:'document' }, action:docAction })
        return { allowed:false, denied:true, reason, requiredRole:documentRequiredRole(docAction), role:resolved.role, source:resolved.source }
      }
      return { allowed:true, principalId:actor.id, role:resolved.role, source:resolved.source, via:resolved.via }
    }
    if (['skill','template','workflow'].includes(kind)) {
      const acl_refKind = kind==='workflow' ? 'workflow' : 'template'
      if (grantObj.source==='system' && !['read','clone'].includes(rawAction)) {
        return { allowed:false, denied:true, reason:'forbidden', requiredRole:'Owner', role:resolved.role, code:'system_asset_readonly' }
      }
      if (['read','clone'].includes(rawAction) && accessAllows(grantObj,{ resource:{ kind:acl_refKind }, action:rawAction })) {
        return { allowed:true, principalId:actor.id, role:resolved.role, source:resolved.source, via:resolved.via }
      }
    }
    const ok = allowed(actor,rawAction,row)
    return ok ? { allowed:true, principalId:actor.id, role:resolved.role, source:resolved.source, via:resolved.via }
      : { allowed:false, denied:true, reason:'forbidden', requiredRole:'Authorized', role:resolved.role, source:resolved.source }
  }
  function listAccessibleResourceIds(actor,kind,options={}) {
    if (!kinds.includes(kind)) fail('team_kind_invalid')
    let rows = all('SELECT * FROM resources WHERE kind=?',kind)
    if (Array.isArray(options.documentIds)) {
      const filterSet = new Set(options.documentIds.map(String))
      if (filterSet.size===0) return []
      rows = rows.filter(r=>filterSet.has(r.resourceId))
    }
    return rows.filter(r=>allowed(actor,'read',r)).map(r=>r.resourceId)
  }
  function roster(actor,input={}) {
    const hasResource = input.kind!==undefined && input.kind!=='' && input.resourceId!==undefined && input.resourceId!==''
    const now = Date.now()
    const registeredEmails = new Set(all('SELECT emailNorm FROM principals WHERE emailNorm IS NOT NULL').map(r=>normalizeEmail(r.emailNorm)))
    const mapMember = (m,roleOverride) => ({
      principalId: m.id,
      emailNorm: normalizeEmail(m.emailNorm),
      displayName: m.displayName ?? '',
      displayLabel: (typeof m.displayName==='string' && m.displayName.trim()) ? m.displayName.trim() : normalizeEmail(m.emailNorm),
      role: roleOverride ?? m.role,
      status: 'member',
      emailVerified: m.emailVerified !== false,
    })
    const unverified = new Set(get("SELECT 1 FROM sqlite_master WHERE name='team_applications'")
      ? all('SELECT principalId FROM team_applications WHERE principalId IS NOT NULL').map(d=>d.principalId)
      : [])
    const pendingInvites = all("SELECT id,emailNorm,role,status,expiresAt,createdAt FROM invites WHERE status='pending' AND expiresAt>? ORDER BY createdAt DESC",now)
      .filter(i=>!registeredEmails.has(normalizeEmail(i.emailNorm)))
      .map(i=>({ id:i.id, emailNorm:normalizeEmail(i.emailNorm), role:i.role, status:'pending_invite', expiresAt:i.expiresAt, createdAt:i.createdAt }))
    if (hasResource) {
      const obj = objectOf(input)
      const row = get('SELECT * FROM resources WHERE kind=? AND resourceId=?',obj.kind,obj.resourceId)
      if (!row || !allowed(actor,'read',row)) fail('team_not_found',404)
      const aclKind = row.caseId ? 'case' : row.kind
      const aclId = row.caseId || row.resourceId
      const aclRows = all(`SELECT p.id,p.displayName,p.emailNorm,a.role FROM resource_acls a
        JOIN principals p ON p.id=a.principalId
        WHERE a.kind=? AND a.resourceId=? AND p.disabledAt IS NULL AND a.role<>'deny'
        ORDER BY CASE a.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, p.createdAt`,aclKind,aclId)
      const members = aclRows.map(r=>mapMember({...r,emailVerified:!unverified.has(r.id)},r.role))
      const ownerRow = members.find(m=>m.role==='owner') ?? null
      return { kind:obj.kind, resourceId:obj.resourceId, inherited:!!row.caseId, owner:ownerRow, members, pendingInvites }
    }
    const members = all(memberQuery+' WHERE p.disabledAt IS NULL ORDER BY CASE m.role WHEN \'owner\' THEN 0 WHEN \'admin\' THEN 1 ELSE 2 END, p.createdAt')
      .map(m=>mapMember({...m,emailVerified:!unverified.has(m.id)},m.role))
    const ownerRow = members.find(m=>m.role==='owner') ?? null
    return { owner:ownerRow, members, pendingInvites }
  }
  function allowed(actor,action,row) {
    if (!actions[roleFor(actor,row)].includes(action)) return false
    if (actor.scope && (actor.scope.kind!==row.kind || actor.scope.resourceId!==row.resourceId || !actor.scope.actions.includes(action))) return false
    if (actor.role !== 'owner' && ['delete','export'].includes(action)) {
      const policy = get('SELECT * FROM data_policy WHERE id=1')
      return Boolean(action==='delete'?policy.allowMemberDeletes:policy.allowMemberExports)
    }
    return true
  }
  function grant(actor,row,target,role) {
    if (row.caseId) fail('team_inherited_only',409)
    if (!allowed(actor,'manage',row)) fail('team_not_found',404)
    if (!get('SELECT 1 FROM role_groups WHERE id=?',target)) member(target)
    const args = [row.kind,row.resourceId,target]
    const before = get('SELECT role FROM resource_acls WHERE kind=? AND resourceId=? AND principalId=?',...args)
    if (role===null) run('DELETE FROM resource_acls WHERE kind=? AND resourceId=? AND principalId=?',...args)
    else {
      if (!Object.hasOwn(actions,role)) fail('team_role_invalid')
      run('INSERT OR REPLACE INTO resource_acls VALUES(?,?,?,?,?,?)',...args,role,actor.id,Date.now())
    }
    if (!get(`SELECT 1 FROM resource_acls a JOIN principals p ON p.id=a.principalId WHERE a.kind=? AND a.resourceId=?
      AND a.role='owner' AND p.disabledAt IS NULL`,row.kind,row.resourceId)) fail('team_last_resource_owner',409)
    audit(actor,'grant',row,before,{principalId:target,role})
    return {principalId:target,role}
  }
  function disableAccount(id){
    extensions.get('withdraw-downloads')?.(id)
    extensions.get('withdraw-cloud')?.(id)
    run('UPDATE principals SET disabledAt=? WHERE id=?',Date.now(),id)
    run('DELETE FROM group_members WHERE principalId=?',id)
    run('DELETE FROM resource_acls WHERE principalId=?',id)
    run('UPDATE api_keys SET revokedAt=? WHERE principalId=?',Date.now(),id)
    run("UPDATE access_requests SET status='revoked' WHERE principalId=? AND status='pending'",id)
    run("UPDATE invites SET status='revoked' WHERE issuedBy=? AND status='pending'",id)
    run("UPDATE private_opens SET closedAt=? WHERE principalId=? AND closedAt IS NULL",Date.now(),id)
  }
  function dispatch(route,method,input,session,account) {
    if (route==='enable' && (!session.localOwner || !session.stepUp)) fail('access_step_up_required',403)
    if (!open(route==='enable')) fail('team_not_configured',404)
    return transaction(()=>{
      securityRoute=route
      const prefs = config()
      const write = method==='POST'
      if (route==='enable') {
        if (prefs) fail('team_already_enabled',409)
        const id = randomUUID()
        const actor = register(session.principalId,session.username,emailOf(input.email),'owner')
        run('INSERT INTO team_prefs VALUES(1,?,?,NULL,NULL)',id,actor.id)
        run('INSERT INTO data_policy VALUES(1,0,0)')
        audit(actor,'enable')
        return {organizationId:id}
      }
      if (!prefs) fail('team_not_configured',404)
      if (input.organizationId!==undefined && input.organizationId!==prefs.organizationId) fail('team_not_found',404)
      if (extensions.has(route)) return extensions.get(route)({input,session,account,prefs,write,
        actor:session?member(session.principalId):null})
      if (route==='invites/accept') {
        const invite = get('SELECT * FROM invites WHERE tokenHash=?',keyDigest(required(input.token)))
        if (!invite || invite.emailNorm!==emailOf(input.email) || invite.expiresAt<=Date.now() ||
          invite.id!==input.inviteId || input.organizationId!==prefs.organizationId) fail('team_invite_invalid',403)
        if (invite.status==='accepted') return {id:member(invite.acceptedBy).id,status:'accepted'}
        if (invite.status!=='pending') fail('team_invite_invalid',403)
        const issuer = member(invite.issuedBy)
        if (issuer.role!=='owner' && !(issuer.role==='admin' && invite.role==='member')) fail('team_invite_invalid',403)
        const joined = register(account.id,input.displayName,invite.emailNorm,invite.role,account)
        run("UPDATE invites SET status='accepted',acceptedBy=? WHERE id=?",joined.id,invite.id)
        if (extensions.has('invite-scope')) extensions.get('invite-scope')({invite,issuer,joined})
        audit(joined,'join')
        return {id:joined.id,status:'accepted'}
      }
      const actor = member(session.principalId)
      if (session.scope) {
        if (route!=='authorize') fail('team_key_scope',403)
        actor.scope = session.scope
      }
      const owner = actor.role==='owner', manager = owner || actor.role==='admin'
      const manage = role => {
        if (!memberRoles.includes(role) || !(owner || actor.role==='admin' && role==='member')) fail('team_forbidden',403)
      }
      const elevated = () => {
        if (!owner) fail('team_forbidden',403)
        if (!session.stepUp) fail('access_step_up_required',403)
      }
      if (route==='scope') {
        if (input.principalId!==undefined && input.principalId!==actor.id) fail('team_forbidden',403)
        if (input.scope==='personal') return {type:'personal',principalId:actor.id}
        if (input.scope!=='team') fail('team_scope_invalid')
        return {type:'team',organizationId:prefs.organizationId}
      }
      if (route==='authorize') {
        if (input.action==='list') {
          if (!kinds.includes(input.kind)) fail('team_kind_invalid')
          const docIdsRaw = input.documentIds
          const documentIds = Array.isArray(docIdsRaw) ? docIdsRaw
            : (typeof docIdsRaw==='string' && docIdsRaw.trim() ? docIdsRaw.split(',').map(s=>s.trim()).filter(Boolean) : undefined)
          const authorizedResourceIds = listAccessibleResourceIds(actor,input.kind,{documentIds})
          return { authorizedResourceIds, principalId:actor.id, kind:input.kind }
        }
        const obj = objectOf(input)
        const row = get('SELECT * FROM resources WHERE kind=? AND resourceId=?',obj.kind,obj.resourceId)
        const decision = authorizeResource(actor,input,row)
        audit(actor,'authorize',{...obj,declaredAuthor:input.declaredAuthor},null,
          {action:required(input.action,64),via:actor.scope?'key':'session',reason:decision.reason??null,requiredRole:decision.requiredRole??null},decision.allowed?'allowed':'denied')
        return decision
      }
      if (route==='roster') {
        return roster(actor,input)
      }
      if (route==='prefs' || route==='policy') {
        if (write && route==='policy') {
          elevated()
          const {allowMemberExports,allowMemberDeletes}=input
          if (typeof allowMemberExports!=='boolean' || typeof allowMemberDeletes!=='boolean') fail('team_policy_invalid')
          const before=get('SELECT * FROM data_policy')
          run('UPDATE data_policy SET allowMemberExports=?,allowMemberDeletes=?',Number(allowMemberExports),Number(allowMemberDeletes))
          audit(actor,'policy',{},before,{allowMemberExports,allowMemberDeletes})
        }
        if (write && route==='prefs') {
          if (!manager) fail('team_forbidden',403)
          const model=input.model===undefined ? prefs.model : input.model===null ? null : required(input.model)
          const logo=input.logo===undefined ? prefs.logo : input.logo===null ? null : required(input.logo,32000)
          if (logo && !/^data:image\/(png|jpeg);base64,[a-z0-9+/]+=*$/i.test(logo)) fail('team_logo_invalid')
          run('UPDATE team_prefs SET model=?,logo=?',model,logo)
          audit(actor,'prefs',{}, {model:prefs.model,logo:!!prefs.logo},{model,logo:!!logo})
        }
        const {organizationId,model,logo}=config()
        const policy=get('SELECT * FROM data_policy')
        return {organizationId,model,logo,role:actor.role,principalId:actor.id,stepUp:!!session.stepUp,
          allowMemberExports:!!policy.allowMemberExports,allowMemberDeletes:!!policy.allowMemberDeletes}
      }
      if (route==='members' || route==='principals') {
        if (!write) {
          const unverified=new Set(get("SELECT 1 FROM sqlite_master WHERE name='team_applications'")?
            all('SELECT principalId FROM team_applications WHERE principalId IS NOT NULL').map(d=>d.principalId):[])
          return {members:all(memberQuery+' ORDER BY p.createdAt').map(m=>unverified.has(m.id)?{...m,emailVerified:false}:m)}
        }
        if (input.action==='register') {
          elevated()
          manage(input.role)
          const user=register(account.id,input.displayName,emailOf(input.email),input.role,account)
          audit(actor,'register',{},null,{id:user.id,role:user.role})
          return user
        }
        const user = get(memberQuery+' WHERE p.id=?',required(input.principalId))
        if (!user) fail('team_not_found',404)
        manage(user.role)
        if (input.action==='enable') {
          elevated()
          if (!user.disabledAt) fail('team_already_active',409)
          run('UPDATE principals SET disabledAt=NULL WHERE id=?',user.id)
          run("UPDATE memberships SET role='member' WHERE principalId=?",user.id)
        } else {
          if (user.disabledAt) fail('team_not_found',404)
          const disable=input.action==='disable'
          if (!disable && input.action!=='role') fail('team_action_invalid')
          if (!disable) manage(input.role)
          if (user.role==='owner' && (disable || input.role!=='owner') &&
              get(memberQuery+" WHERE m.role='owner' AND p.disabledAt IS NULL AND p.id<>?",user.id)===undefined) fail('team_last_owner',409)
          if (disable) {
            if (user.id===prefs.localAccount) fail('team_local_account_required',409)
            extensions.get('before-disable')?.({actor,user})
            disableAccount(user.id)
          } else {
            if(user.role==='owner'&&input.role!=='owner'){
              extensions.get('withdraw-downloads')?.(user.id)
              extensions.get('withdraw-cloud')?.(user.id)
            }
            run('UPDATE memberships SET role=? WHERE principalId=?',input.role,user.id)
          }
          run("UPDATE invites SET status='revoked' WHERE issuedBy=? AND status='pending'",user.id)
        }
        audit(actor,input.action,{}, {id:user.id,role:user.role}, {role:input.role??null})
        return {id:user.id}
      }
      if (route==='groups') {
        if (!manager || (write && !owner)) fail('team_forbidden',403)
        if (!write) return {groups:all('SELECT * FROM role_groups'),members:all('SELECT * FROM group_members')}
        const id=input.action==='create'?randomUUID():required(input.groupId)
        if (input.action!=='create' && !get('SELECT 1 FROM role_groups WHERE id=?',id)) fail('team_not_found',404)
        if (input.action==='create') run('INSERT INTO role_groups VALUES(?,?)',id,required(input.name))
        else if (input.action==='rename') run('UPDATE role_groups SET name=? WHERE id=?',required(input.name),id)
        else if (input.action==='delete') {
          run('DELETE FROM resource_acls WHERE principalId=?',id)
          run('DELETE FROM role_groups WHERE id=?',id)
        } else if (['add','remove'].includes(input.action)) {
          const user=member(required(input.principalId))
          if (input.action==='add') run('INSERT OR IGNORE INTO group_members VALUES(?,?)',id,user.id)
          else run('DELETE FROM group_members WHERE groupId=? AND principalId=?',id,user.id)
        } else fail('team_action_invalid')
        audit(actor,'group.'+input.action,{},null,{id,principalId:input.principalId})
        return {id}
      }
      if (route==='invites') {
        if (!manager) fail('team_forbidden',403)
        if (!write) return {invites:all('SELECT id,emailNorm,role,generation,status,expiresAt,createdAt FROM invites ORDER BY createdAt DESC')
          .map(i=>i.status==='pending' && i.expiresAt<=Date.now()?{...i,status:'expired'}:i)}
        const now=Date.now(), expiresAt=now+14*86400000
        const token=randomBytes(32).toString('base64url')
        let id
        if (input.action==='create') {
          manage(input.role)
          if (input.role==='owner') fail('team_invite_owner_forbidden',403)
          const email=emailOf(input.email)
          if (get('SELECT 1 FROM principals WHERE emailNorm=?',email)) fail('team_already_joined',409)
          run("UPDATE invites SET status='revoked' WHERE emailNorm=? AND status='pending'",email)
          id=randomUUID()
          run("INSERT INTO invites VALUES(?,?,?,?,1,'pending',?,?,NULL,?)",id,email,input.role,keyDigest(token),expiresAt,now,actor.id)
        } else {
          id=required(input.inviteId)
          const invite=get("SELECT * FROM invites WHERE id=? AND status='pending'",id)
          if (!invite) fail('team_not_found',404)
          manage(invite.role)
          if(input.action==='resend' && invite.issuedBy!==actor.id &&
            get("SELECT 1 FROM sqlite_master WHERE name='invite_scopes'") && get("SELECT 1 FROM invite_scopes WHERE inviteId=?",id))fail('team_forbidden',403)
          if (input.action==='revoke') {
            run("UPDATE invites SET status='revoked' WHERE id=?",id)
            audit(actor,'invite.revoke',{},null,{id})
            return {id,status:'revoked'}
          }
          if (input.action!=='resend') fail('team_action_invalid')
          run('UPDATE invites SET tokenHash=?,generation=generation+1,expiresAt=?,issuedBy=? WHERE id=?',keyDigest(token),expiresAt,actor.id,id)
        }
        if(input.action==='create' && input.resourceScope!==undefined){
          if(!extensions.has('scope-invite')) fail('team_scope_invalid')
          extensions.get('scope-invite')({actor,id,scope:input.resourceScope})
        }
        audit(actor,'invite.'+input.action,{},null,{id})
        return {inviteId:id,organizationId:prefs.organizationId,token,expiresAt,delivery:'manual_pending'}
      }
      if (route==='access-requests') {
        if (!write) return {requests:all('SELECT * FROM access_requests').filter(r=>r.principalId===actor.id ||
          allowed(actor,'manage',resource(r)))}
        if (input.action==='request') {
          const row=resource(input)
          const id=randomUUID()
          run("INSERT INTO access_requests VALUES(?,?,?,?,'pending',NULL,NULL,?)",id,actor.id,row.kind,row.resourceId,Date.now())
          audit(actor,'request',row)
          return {id}
        }
        const req=get("SELECT * FROM access_requests WHERE id=? AND status='pending'",required(input.id))
        if (!req) fail('team_not_found',404)
        const row=resource(req)
        if (!allowed(actor,'manage',row)) fail('team_not_found',404)
        if (input.action==='approve') {
          if (!['viewer','editor','owner'].includes(input.role)) fail('team_role_invalid')
          grant(actor,row,req.principalId,input.role)
        }
        else if (input.action!=='reject') fail('team_action_invalid')
        run('UPDATE access_requests SET status=?,decidedBy=?,decidedAt=? WHERE id=?',input.action,actor.id,Date.now(),req.id)
        audit(actor,'request.'+input.action,row)
        return {id:req.id}
      }
      if (route==='grants') {
        if (!write && !input.resourceId) return {resources:all('SELECT * FROM resources').filter(r=>allowed(actor,'read',r))
          .map(r=>({...r,role:roleFor(actor,r)}))}
        if (write && input.action==='register') {
          if (!manager || (!owner && input.kind!=='case')) fail('team_forbidden',403)
          const row=objectOf(input)
          if (input.caseId!==undefined && (row.kind==='case' || !allowed(actor,'manage',resource({kind:'case',resourceId:input.caseId})))) fail('team_forbidden',403)
          if (!run('INSERT OR IGNORE INTO resources VALUES(?,?,?)',row.kind,row.resourceId,input.caseId??null).changes) fail('team_resource_exists',409)
          if (!input.caseId) run('INSERT INTO resource_acls VALUES(?,?,?,?,?,?)',row.kind,row.resourceId,actor.id,'owner',actor.id,Date.now())
          audit(actor,'resource.register',row)
          return row
        }
        const row=resource(input)
        if (!write) {
          if (!allowed(actor,'manage',row)) fail('team_not_found',404)
          return {inherited:!!row.caseId,grants:all('SELECT * FROM resource_acls WHERE kind=? AND resourceId=?',row.caseId?'case':row.kind,row.caseId??row.resourceId)}
        }
        if (!['grant','revoke','leave'].includes(input.action)) fail('team_action_invalid')
        if (input.action==='leave') {
          if (row.caseId || ['owner','deny'].includes(roleFor(actor,row))) fail('team_forbidden',403)
          run('DELETE FROM resource_acls WHERE kind=? AND resourceId=? AND principalId=?',row.kind,row.resourceId,actor.id)
          audit(actor,'leave',row)
          return {id:actor.id}
        }
        const target=input.email?get('SELECT id FROM principals WHERE emailNorm=?',emailOf(input.email))?.id:required(input.principalId)
        if(input.email && get("SELECT 1 FROM sqlite_master WHERE name='team_applications'") &&
          get("SELECT 1 FROM team_applications WHERE principalId=?",target??null))fail('team_not_found',404)
        if (!target) fail('team_not_found',404)
        if (input.action==='grant' && !Object.hasOwn(actions,input.role)) fail('team_role_invalid')
        return grant(actor,row,target,input.action==='revoke'?null:input.role)
      }
      if (route==='api-keys') {
        const principalId=required(input.principalId??actor.id)
        if (principalId!==actor.id && !owner) fail('team_forbidden',403)
        const target=member(principalId)
        if (!write) return {keys:keys.list(principalId)}
        let result
        if (input.action==='create') {
          const row=resource(input)
          if (!Array.isArray(input.actions) || !input.actions.length ||
            input.actions.some(a=>!['read','write','export'].includes(a) || !allowed(target,a,row))) fail('team_key_scope',403)
          result=keys.create(principalId,{...objectOf(input),actions:[...new Set(input.actions)]},input.expiresAt,actor.id)
        } else if (['revoke','delete'].includes(input.action)) result=keys.remove(principalId,required(input.id),input.action==='delete')
        else fail('team_action_invalid')
        audit(actor,'key.'+input.action,{},null,{id:result.id,principalId})
        return result
      }
      if (route==='audit') {
        if (!manager) fail('team_forbidden',403)
        const cursor=Number(input.before??Number.MAX_SAFE_INTEGER)
        if (!Number.isSafeInteger(cursor)) fail('team_cursor_invalid')
        return {events:all('SELECT * FROM audit_events WHERE id<? ORDER BY id DESC LIMIT 50',cursor)}
      }
      fail('team_not_found',404)
    })
  }

  return {
    dispatch, config,
    authorizeResource, resolveOrgContentRole, listAccessibleResourceIds, roster,
    securityConnection() { open(true);return db },
    securityRecorder(record) { securityRecorder=record },
    extend(factory) {
      const handlers=factory(context())
      for(const [name,handler] of Object.entries(handlers)) extensions.set(name,handler)
      return handlers
    },
    checkInvite(input) {
      const prefs=config()
      if (!prefs || prefs.organizationId!==input.organizationId ||
        !get("SELECT 1 FROM invites WHERE id=? AND tokenHash=? AND emailNorm=? AND status IN ('pending','accepted') AND expiresAt>?",
          required(input.inviteId),keyDigest(required(input.token)),emailOf(input.email),Date.now())) fail('team_invite_invalid',403)
    },
    verify(request) {
      if (!request.headers.has('x-api-key')) return
      if (!config()) fail('invalid_api_key',401)
      const key=keys.verifyApiKey(request)
      if (!get('SELECT 1 FROM principals WHERE id=? AND disabledAt IS NULL',key.principalId)) fail('invalid_api_key',401)
      return key
    },
    role(id) {
      if (!config()) return
      return get(memberQuery+' WHERE p.id=? AND p.disabledAt IS NULL',id)?.role
    },
    account(by,value) {
      if (!config()) return
      const row=get('SELECT a.account FROM accounts a JOIN principals p ON p.id=a.id WHERE p.disabledAt IS NULL AND a.'+
        (by==='id'?'id':'username')+'=?',value)
      return row && JSON.parse(row.account)
    },
    save(account) {
      if (!run('UPDATE accounts SET username=?,account=? WHERE id=?',account.username,JSON.stringify(account),account.id).changes) fail('team_not_found',404)
    },
    close() { closed=true; db?.close(); db=null },
  }
}

export function mountTeamRoutes(ctx,service,access) {
  const routes = {
    enable:['POST'], principals:['GET','POST'], members:['GET','POST'], groups:['GET','POST'],
    invites:['GET','POST'], 'invites/accept':['POST'], 'access-requests':['GET','POST'],
    grants:['GET','POST'], authorize:['GET','POST'], roster:['GET'], audit:['GET'], prefs:['GET','POST'],
    policy:['GET','POST'], scope:['POST'], 'api-keys':['GET','POST'], login:['POST'], logout:['POST'], 'step-up':['POST'],
  }
  mountTeamEndpoints(ctx,service,access,routes)
  ctx.effect(()=>()=>service.close())
}

export function mountTeamEndpoints(ctx,service,access,routes,after) {
  const reply = (body,status=200)=>Response.json(body,{status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer'}})
  for (const [route,methods] of Object.entries(routes)) ctx.effect(()=>ctx.connection.fetch.register({
    path:prefix+route,methods,requestBody:'buffered',
    async fetch(request) {
      try {
        if (!methods.includes(request.method)) fail('team_method_not_allowed',405)
        const url=new URL(request.url)
        if (request.headers.get('sec-fetch-site')==='cross-site' ||
          (request.headers.has('origin') && request.headers.get('origin')!==url.origin)) fail('team_origin_rejected',403)
        const write=request.method==='POST'
        if (write && !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??'')) fail('team_json_required',415)
        const key=service.verify(request)
        if (key && route!=='authorize') fail('team_key_scope',403)
        if (['login','logout','step-up'].includes(route)) {
          if (!service.config()) fail('team_not_configured',404)
          return access.handle(new Request(new URL('/api/juscite-workspace/access/'+route,url),
            {method:'POST',headers:request.headers,body:await request.text()}))
        }
        const accepting=['invites/accept','sharing/invites/accept','sharing/invites/by-id/accept'].includes(route)
        const receipt=accepting || ['sharing/invites/view','sharing/invites/decline','sharing/invites/by-id/decline'].includes(route)
        const applying=write && route==='sharing/requests'
        let identity=key || (receipt ? null : await access.authorizeRequest(request))
        if (applying && (!service.config() || identity?.status===503))fail('team_unavailable',503)
        if (applying && identity?.authenticated) fail('team_already_joined',409)
        if (!receipt && !applying && !key && !identity?.authenticated) fail('access_login_required',401)
        if (applying) identity=null
        let input=write ? await request.json() : Object.fromEntries(url.searchParams)
        if (!input || typeof input!=='object' || Array.isArray(input)) fail('team_input_invalid')
        if (input.scope==='personal' && route!=='scope') fail('team_scope_invalid')
        if (route==='invites' && Array.isArray(input.emails)) {
          if (!input.emails.length || input.emails.length>50 || input.action!=='create') fail('team_batch_invalid')
          const items=input.emails.map(email=>{
            try { return {email,...service.dispatch(route,'POST',{...input,email},identity)} }
            catch(error) { if(!error.status)throw error;return {email,error:error.message} }
          })
          return reply({ok:true,items})
        }
        const enrolling=write && (route==='members' || route==='principals') && input.action==='register'
        if (enrolling && (identity.teamRole!=='owner'||!identity.stepUp)) fail('team_forbidden',403)
        let target=route
        if(receipt && route.startsWith('sharing/')) {
          const invite=service.dispatch('sharing/invites/view','POST',input,null)
          if (route.includes('/by-id/') && !input.inviteId) fail('invite_invalid',403)
          input={...input,inviteId:invite.inviteId,organizationId:invite.organizationId}
          if(accepting) target='invites/accept'
        }
        if (accepting) service.checkInvite(input)
        const account=applying || accepting || enrolling ? await access.prepareMember(input) : undefined
        if (!receipt && !applying && !key && write) {
          const live=await access.authorizeRequest(request)
          if (!live.authenticated || live.principalId!==identity.principalId) fail('access_login_required',401)
          identity=live
        }
        request.signal.throwIfAborted()
        if(route==='sharing/invites') {
          target='invites'
          if(write) input={...input,role:input.role??'member',action:'create'}
        } else if(['sharing/invites/revoke','sharing/invites/resend'].includes(route)){
          target='invites'
          input={...input,action:route.split('/').at(-1)}
        }
        const result=service.dispatch(target,request.method,input,identity,account)
        if(after) await after(route,result,request)
        if (result.denied) fail('team_not_found',404)
        if (write && (route==='members'||route==='principals') && input.action==='disable') access.revokePrincipal(result.id)
        return reply({ok:true,...result})
      } catch(error) {
        const status=error.status || (error instanceof SyntaxError?400:503)
        return reply({ok:false,code:error.status?error.message:status===400?'team_json_invalid':'team_unavailable'},status)
      }
    },
  }))
}
