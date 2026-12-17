// UI 选项不是权限证据。团队凭据、成员权限和案件授权须在同一次请求内核对。
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'
import { createWalls } from './walls.js'
import { createAssignments } from './assignments.js'

const actions={owner:['view','edit','review','export','manage','delete'],reviewer:['view','review'],assistant:['view','edit'],viewer:['view']}
const upstream={view:'read',edit:'write',review:'write',export:'export',manage:'manage',delete:'delete'}
const missing=()=>new NamedApiError('not_found','案件不存在',404)
const forbidden=()=>new NamedApiError('forbidden','无权执行此操作',403)
const invalid=()=>new NamedApiError('validation_error','授权参数不正确')
const teamRoot='/v1/dsh/plugin-api/api/juscite-workspace/team/'
export function createCaseAccess(db,registry,ctx) {
  const team=process.env.JUSCITE_TEAM_MODE==='1',session=new AsyncLocalStorage()
  const walls=createWalls(db),org=createAssignments(db)
  db.exec(`CREATE TABLE IF NOT EXISTS case_organizations(case_id TEXT PRIMARY KEY,org TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS case_grants(case_id TEXT,principal TEXT,role TEXT,granted_by TEXT,revoked_at INTEGER,revision INTEGER,PRIMARY KEY(case_id,principal));
    CREATE TABLE IF NOT EXISTS case_assignments(case_id TEXT,principal TEXT,role TEXT,PRIMARY KEY(case_id,principal));
    CREATE TABLE IF NOT EXISTS case_conflict_owners(check_id TEXT PRIMARY KEY,org TEXT,principal TEXT);`)
  const state=()=>session.getStore()
  const belongs=(id,actor)=>!!db.prepare("SELECT c.id FROM cases c JOIN case_organizations o ON o.case_id=c.id WHERE c.id=? AND o.org=? AND c.deleted_at=''").get(id,actor.organizationId)
  const teamCall=(path,body)=>businessRequest(teamRoot+path,body,state().headers,state().signal)
  async function asActor(signal,callback) {
    const headers=ctx.connection.requestHeaders?.()??{}
    let actor={principalId:'local',organizationId:'local',local:true,admin:true,identity_basis:'local_single_user'}
    if (team) {
      if (!new Headers(headers).get('cookie')) throw forbidden()
      const user=await businessRequest(teamRoot+'prefs',undefined,headers,signal)
      if (!user.ok || !user.principalId || !user.organizationId) throw forbidden()
      actor={principalId:user.principalId,organizationId:user.organizationId,role:user.role,admin:['owner','admin'].includes(user.role),stepUp:user.stepUp===true,identity_basis:'team'}
    }
    signal?.throwIfAborted()
    return session.run({headers,signal,actor,visible:new Set()},()=>callback(actor))
  }
  function grants(actor) {
    if (!actor?.principalId||actor.local) return []
    const hidden=walls.exclusionClause('c.id',walls.hiddenCaseIds(actor.principalId))
    return db.prepare(`WITH rights(case_id,role) AS (
      SELECT case_id,role FROM case_grants WHERE principal=? AND revoked_at IS NULL
      UNION SELECT case_id,role FROM case_assignments WHERE principal=?
      UNION SELECT g.case_id,g.level FROM team_case_grants g JOIN org_members m ON g.team_id=m.team_id
        JOIN org_teams t ON t.id=m.team_id JOIN org_firms f ON f.id=t.firm_id
        WHERE m.principal=? AND m.left_at IS NULL AND f.org=?
    ) SELECT c.id,rights.role FROM rights JOIN cases c ON c.id=rights.case_id
       JOIN case_organizations o ON o.case_id=c.id WHERE o.org=? AND c.deleted_at=''`+hidden.sql)
      .all(actor.principalId,actor.principalId,actor.principalId,actor.organizationId,actor.organizationId,...hidden.params)
  }
  async function canAccessCase(actor,id,action='view',rights=grants(actor)) {
    if (!actor?.principalId || !Object.hasOwn(upstream,action)) return false
    if (actor.local) return !!db.prepare("SELECT id FROM cases WHERE id=? AND deleted_at=''").get(id)
    if (!belongs(id,actor)) return false
    if (action==='view' && actor.admin && walls.active(id,actor.principalId)) return true
    if (!rights.some(r=>r.id===id && actions[r.role]?.includes(action))) return false
    try {
      const result=await teamCall('authorize',{kind:'case',resourceId:id,action:upstream[action]})
      return result.ok===true && result.allowed===true && result.principalId===actor.principalId &&
        grants(actor).some(r=>r.id===id && actions[r.role]?.includes(action))
    } catch(error) {
      if ([403,404].includes(error.status)) return false
      throw error
    }
  }
  async function visibleCaseIds(actor) {
    if (actor?.local) return new Set(db.prepare("SELECT id FROM cases WHERE deleted_at=''").all().map(r=>r.id))
    const rights=grants(actor),ids=new Set(rights.map(r=>r.id))
    if (actor?.admin) for(const r of db.prepare('SELECT case_id FROM wall_grants WHERE principal=? AND revoked_at IS NULL AND expires_at>?').all(actor.principalId,Date.now())) ids.add(r.case_id)
    const visible=new Set()
    for(const id of ids) if(await canAccessCase(actor,id,'view',rights)) visible.add(id)
    return visible
  }
  const visible=id=>!team||state()?.visible.has(id)===true && !walls.hiddenCaseIds(state().actor.principalId).has(id)
  async function must(id,action='view') {
    const s=state()
    if (!id || !await canAccessCase(s.actor,id,action)) throw missing()
    s.visible.add(id)
  }
  function clipHits(hits,ourParty) {
    return hits.map(hit=>hit.caseId && !visible(hit.caseId)
      ? {ourParty,classification:hit.classification||'unknown',matchedField:hit.matchedField||'name',restricted:true}
      : hit)
  }
  function clip(row) {
    if (!team || !row) return row
    const hits=clipHits(row.hitDetail?.hits??[],row.queryName)
    if (!hits.some(h=>h.restricted) && (!row.hitCaseId||visible(row.hitCaseId))) return row
    return {id:row.id,queryName:row.queryName,status:row.status,hitParty:null,hitCaseId:null,hitSource:'restricted',
      hitDetail:{hits,revision:row.hitDetail?.revision,authority_status:'UNKNOWN'}}
  }
  function ownsCheck(id) {
    const actor=state()?.actor
    return !team||!!(actor && db.prepare('SELECT 1 FROM case_conflict_owners WHERE check_id=? AND org=? AND principal=?').get(id,actor.organizationId,actor.principalId))
  }
  function recordCheck(id) {
    const actor=state()?.actor
    if (team && actor) db.prepare('INSERT INTO case_conflict_owners VALUES(?,?,?)').run(id,actor.organizationId,actor.principalId)
  }
  function created(id) {
    if (!team) return
    const s=state()
    if (!s || s.creating!==id) throw forbidden()
    db.prepare('INSERT INTO case_organizations VALUES(?,?)').run(id,s.actor.organizationId)
    db.prepare("INSERT INTO case_grants VALUES(?,?,'owner',?,NULL,1)").run(id,s.actor.principalId,s.actor.principalId)
    s.visible.add(id)
  }
  async function register() {
    if (!state().actor.admin) throw forbidden()
    const id='case_'+randomUUID()
    const result=await teamCall('grants',{action:'register',kind:'case',resourceId:id})
    if (result.ok!==true) throw forbidden()
    state().creating=id
  }
  async function route(path,req,handle) {
    if (!team) return handle()
    return asActor(req.signal,async actor=>{
      const post=req.method==='POST'
      const q=new URL(req.url).searchParams
      const b=post?await req.clone().json():Object.fromEntries(q)
      if (!post && [...q.keys()].some(k=>q.getAll(k).length>1)) throw missing()
      const s=state()
      if (path==='/workbench/calendar-coverage') {
        for(const id of (b.caseIds||'').split(',')) await must(id.trim())
      } else if (path==='/cases'&&post || path==='/workbench/save'&&!b.id) {
        if (b.id) throw invalid()
        await register()
      } else if (['/cases','/cases/search','/workbench/cases','/workbench/meta','/workbench/attention','/evidence/search','/audit-events','/notification-sources','/templates'].includes(path) || path.startsWith('/conflicts')) {
        s.visible=await visibleCaseIds(actor)
        if(path==='/conflicts/records' && b.export==='1') {
          for(const id of s.visible) if (!await canAccessCase(actor,id,'export')) s.visible.delete(id)
        }
        if (b.caseId) await must(b.caseId)
        if (path==='/conflicts/resolve') {
          if(!ownsCheck(b.id)) throw missing()
          const row=registry.cases.getConflict(b.id)
          if(!row || row.hitSource==='restricted') throw missing()
          for (const hit of row.hitDetail?.hits??[]) if(hit.caseId) await must(hit.caseId,'review')
        }
      } else {
        let id
        if (['/cases/get','/cases/detail','/cases/update','/cases/delete','/workbench/case','/workbench/save','/workbench/closure-fee','/workbench/archive','/workbench/restore','/workbench/trash','/workbench/purge'].includes(path)) id=b.id
        else if (['/case-files/skeleton','/case-files/log','/case-files/close-archive','/case-files/export-yaml','/folders','/folders/create','/folders/rename','/folders/move','/folders/delete','/folders/apply-template','/templates/save-from-case'].includes(path)) id=b.caseId
        else if (path==='/notes/item') id=await ownerCaseOf('note',b.id)
        else if (path==='/evidence') {
          if(post) throw forbidden()
          id=b.caseId
        } else if (path === '/case-analysis/fact-candidates' || path === '/case-analysis/blockers') {
          const caseId = b.caseId || ''
          if (caseId) await must(caseId, post && path !== '/case-analysis/blockers' ? 'edit' : 'view')
          else if (path === '/case-analysis/blockers') throw missing()
          req.signal.throwIfAborted()
          return handle()
        } else if (path === '/recognize-contract' || path === '/recognize-contract/cancel') {
          if (b.caseId) await must(b.caseId, post ? 'edit' : 'view')
          req.signal.throwIfAborted()
          return handle()
        } else if (path === '/recognize-contract/apply' || path === '/contract-terms') {
          const caseId = b.caseId || ''
          if (!caseId) throw missing()
          await must(caseId, post ? 'edit' : 'view')
          req.signal.throwIfAborted()
          return handle()
        } else if (path.startsWith('/evidence/')) id=await ownerCaseOf('evidence',b.evidenceId)
        else if (['/parties/add','/parties/list','/parties/update','/parties/delete','/notes/add','/notes/materials','/notes/save-version','/stages/add','/stages/complete','/stages/date','/manifest','/workbench/node','/workbench/node-state','/workbench/node-task','/workbench/links','/workbench/closure-preflight'].includes(path)) id=b.caseId
        else throw missing()
        if (b.caseId && id!==b.caseId || q.has('caseId') && id!==q.get('caseId')) throw missing()
        await must(id,!post?'view':path==='/cases/delete'||path==='/evidence/delete'||path==='/workbench/purge'?'delete':'edit')
        if (b.partyId && await ownerCaseOf('party',b.partyId)!==id) throw missing()
      }
      req.signal.throwIfAborted()
      return handle()
    })
  }
  async function ownerCaseOf(kind,id) {
    if (!id || typeof id!=='string') throw missing()
    if (kind==='case') return id
    if (kind==='evidence') return registry.evidenceStore.get(id)?.caseId
    if (kind==='note') {
      const row=db.prepare("SELECT id FROM cases WHERE EXISTS (SELECT 1 FROM notes WHERE notes.id=? AND notes.notebook_id='nb_'||cases.id)").get(id)
      return row?.id
    }
    if (kind==='document'||kind==='report') {
      const {document}=await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id='+encodeURIComponent(id),undefined,state().headers,state().signal)
      return document?.case_id
    }
    if (kind==='task') {
      const visible=await visibleCaseIds(state().actor)
      for(const caseId of visible) {
        for(let page=1;;page++) {
          const data=await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/board?'+new URLSearchParams({caseId,page,pageSize:100,status:'all'}),undefined,state().headers,state().signal)
          if(!Array.isArray(data.tasks)||data.page!==page||!Number.isSafeInteger(data.total)) throw missing()
          if(data.tasks.some(row=>row.caseId===caseId && row.id===id)) return caseId
          if(page*100>=data.total||!data.tasks.length) break
        }
      }
      throw missing()
    }
    if (kind==='message') return db.prepare('SELECT t.case_id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id WHERE m.id=?').get(id)?.case_id
    const sources={party:'case_parties',stage:'case_stage_events',material:'case_material_manifests',thread:'case_threads',investigation:'investigations',communication:'case_mail_threads',research:'case_ai_requests'}
    const table=sources[kind]
    if(!Object.hasOwn(sources,kind)||!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) throw missing()
    return db.prepare('SELECT case_id FROM '+table+' WHERE id=?').get(id)?.case_id
  }

  async function members() {
    const result=await teamCall('members')
    if (!result.ok || !Array.isArray(result.members)) throw forbidden()
    return result.members.filter(m=>!m.disabledAt).map(m=>({id:m.id,displayName:m.displayName}))
  }
  // Reconcile independent local grants without dropping a stronger surviving role.
  async function syncGrant(caseId,principalId,role,revoke,teamId) {
    if (!Object.hasOwn(actions,role)&&!revoke) throw invalid()
    const other=db.prepare(`SELECT role FROM case_assignments WHERE case_id=? AND principal=?
      UNION SELECT role FROM case_grants WHERE case_id=? AND principal=? AND revoked_at IS NULL AND ? IS NOT NULL
      UNION SELECT g.level FROM team_case_grants g JOIN org_members m ON g.team_id=m.team_id
        WHERE g.case_id=? AND m.principal=? AND m.left_at IS NULL AND g.team_id IS NOT ?`).all(
          caseId,principalId,caseId,principalId,teamId??null,caseId,principalId,teamId??null).map(r=>r.role)
    if(!revoke)other.push(role)
    role=other.includes('owner')?'owner':other.some(value=>['assistant','reviewer'].includes(value))?'assistant':other.includes('viewer')?'viewer':null
    revoke=!role
    const result=await teamCall('grants',{kind:'case',resourceId:caseId,principalId,
      action:revoke?'revoke':'grant',role:role==='owner'?'owner':role==='viewer'?'viewer':'editor'})
    if (!result.ok) throw forbidden()
  }
  async function operation(path,b,actor,post) {
    const {caseId,teamId,principalId}=b
    const admin=actor.admin&&!actor.local
    if (path==='/access/preview') return {caseIds:[...await visibleCaseIds(actor)],identity_basis:actor.identity_basis,admin,principalId:actor.principalId}
    if (path==='/access/check') {
      const owner=await ownerCaseOf(b.resourceType,b.resourceId)
      if (!owner || [caseId,b.case_id].some(claim=>claim!==undefined && owner!==claim)) throw missing()
      await must(owner,b.action??'view')
      if (b.action==='export') walls.clearanceGate(owner)
      return {allowed:true,caseId:owner}
    }
    if (path==='/access/batch') {
      if (!Array.isArray(b.items)) throw invalid()
      const results=[]
      for(const item of b.items) {
        try {
          await must(item.caseId,'edit')
          if(typeof item.title!=='string'||!item.title.trim()||!Number.isSafeInteger(item.expectedRevision)) throw invalid()
          const updated=registry.cases.update(item.caseId,{title:item.title.trim()},item.expectedRevision)
          results.push({ok:true,revision:updated.revision})
        } catch(error) {if(!error.code||error.status>=500) throw error;results.push({ok:false,code:error.code})}
      }
      return {results}
    }
    if (path==='/walls/status') {
      await must(caseId)
      const scan=walls.latest(caseId)
      return {identity_basis:actor.identity_basis,walled:!actor.local&&!!walls.wall(caseId),expiresAt:walls.active(caseId,actor.principalId),
        status:scan?.status??'disabled',revision:scan?.revision??0,requestedBy:scan?.requested_by,decidedBy:scan?.decided_by}
    }
    const action=path.split('/').at(-1)
    if (['scan','decide','declare'].includes(action)) {
      await must(caseId,action==='decide'?'review':action==='declare'&&b.action==='finalize'?'export':'edit')
      return walls.clearance(actor,b,action)
    }
    if (!admin) throw forbidden()
    const orgId=actor.organizationId
    if (path==='/org/teams') return post?org.create(orgId,b):{teams:org.teams(orgId)}
    if (path==='/org/members'&&!post) return {members:await members()}
    if (path.startsWith('/org/')) {
      if (!org.teams(orgId).some(t=>t.id===teamId)) throw missing()
      if (path==='/org/members') {
        if(!b.remove && !(await members()).some(m=>m.id===principalId)) throw invalid()
        if (typeof principalId!=='string'||!principalId) throw invalid()
        const attached=db.prepare('SELECT * FROM team_case_grants WHERE team_id=?').all(teamId)
        for(const grant of attached) await must(grant.case_id,'manage')
        state().signal.throwIfAborted()
        if(b.remove)org.member(b)
        for(const grant of attached) await syncGrant(grant.case_id,principalId,grant.level,b.remove,teamId)
        state().signal.throwIfAborted()
        if(!b.remove)org.member(b)
        return {members:org.members(teamId)}
      }
      await must(caseId,'manage')
      if (!Object.hasOwn(actions,b.role)&&!b.revoke) throw invalid()
      if (b.revoke)org.grant(b)
      for(const principal of org.members(teamId)) await syncGrant(caseId,principal,b.role,b.revoke,teamId)
      state().signal.throwIfAborted()
      if (!b.revoke)org.grant(b)
      return {teamId,caseId}
    }
    if (!belongs(caseId,actor)) throw missing()
    if (action==='break-glass') return walls.breakGlass(actor,b)
    if (action==='revoke' && (!principalId||principalId===actor.principalId)) return walls.write(actor,b,action)
    await must(caseId,'manage')
    if (path==='/access/grants') {
      if (!principalId || principalId===actor.principalId || !(await members()).some(m=>m.id===principalId)) throw invalid()
      if (b.revoke) {
        db.prepare('UPDATE case_grants SET revoked_at=?,revision=revision+1 WHERE principal=? AND case_id=?').run(Date.now(),principalId,caseId)
        await syncGrant(caseId,principalId,'viewer',true)
      } else {
        await syncGrant(caseId,principalId,b.role,false)
        state().signal.throwIfAborted()
        db.prepare(`INSERT INTO case_grants VALUES(?,?,?,?,NULL,1) ON CONFLICT(case_id,principal) DO UPDATE SET
          role=excluded.role,granted_by=excluded.granted_by,revoked_at=NULL,revision=revision+1`).run(caseId,principalId,b.role,actor.principalId)
      }
      return {caseId,principalId}
    }
    if (action==='set') {
      const valid=await members()
      if (!Array.isArray(b.insiders)||!b.insiders.every(id=>valid.some(m=>m.id===id))) throw invalid()
    }
    return walls.write(actor,b,action)
  }
  function mount() {
    if(ctx.connection.bindShareCase)ctx.effect(()=>ctx.connection.bindShareCase((actor,id,purpose)=>{
      if(purpose==='export')requireUploadOwner(actor,id,true)
      else if(purpose!=='private'||!team||!belongs(id,actor)||walls.hiddenCaseIds(actor.principalId).has(id))throw missing()
      const row=db.prepare("SELECT id,title,party,case_no,case_status FROM cases WHERE id=? AND deleted_at='' AND case_status<>'archived'").get(id)
      if(!row)throw missing()
      return row
    }))
    for(const path of ['/access/preview','/access/check','/access/batch','/access/grants','/org/teams','/org/members','/org/case-grants',
      '/walls/status','/walls/set','/walls/remove','/walls/break-glass','/walls/revoke','/walls/scan','/walls/decide','/walls/declare']) {
      const methods=path==='/access/preview'||path==='/walls/status'?['GET']:['/org/teams','/org/members'].includes(path)?['GET','POST']:['POST']
      ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases'+path,methods,requestBody:'buffered',
        async fetch(req) {
          try {
            const post=req.method==='POST',body=post?await req.json():Object.fromEntries(new URL(req.url).searchParams)
            const result=await asActor(req.signal,actor=>operation(path,body,actor,post))
            return Response.json({ok:true,...result},{headers:{'cache-control':'no-store'}})
          } catch(error) {
            const status=error.status||400
            return Response.json(status===404?{code:'not_found',message:'案件不存在'}:{code:error.code||'validation_error',message:error.message},{status})
          }
        }}))
    }
  }
  function requireUploadOwner(actor,caseId,exporting) {
    if(!team||!belongs(caseId,actor)||!grants(actor).some(r=>r.id===caseId&&r.role==='owner'))throw missing()
    if(exporting)walls.clearanceGate(caseId)
  }
  return {team,state,asActor,must,requireUploadOwner,visible,visibleCaseIds,canAccessCase,created,route,mount,walls,org,clipHits,clip,ownsCheck,recordCheck,ownerCaseOf}
}
