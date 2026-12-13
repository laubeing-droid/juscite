import {randomUUID} from 'node:crypto'
import {keyDigest} from './api-keys.js'
import {mountTeamEndpoints} from './team-access.js'

export function createSharingService({get,all,run,member,register,audit,resource,allowed,grant,required,emailOf,fail,schema}) {
  function tables(){
    schema(`CREATE TABLE IF NOT EXISTS invite_scopes(inviteId TEXT PRIMARY KEY,kind TEXT,resourceId TEXT,role TEXT);
      CREATE TABLE IF NOT EXISTS team_applications(id TEXT PRIMARY KEY,emailNorm TEXT,displayName TEXT,account TEXT,message TEXT,
        kind TEXT,resourceId TEXT,status TEXT,createdAt INTEGER,principalId TEXT,decidedBy TEXT,decidedAt INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS one_application ON team_applications(emailNorm) WHERE status='pending';`)
  }
  const manager=actor=>{if(!['owner','admin'].includes(actor.role)) fail('team_forbidden',403)}
  function invitation({input,prefs}){
    const row=get('SELECT * FROM invites WHERE tokenHash=?',keyDigest(required(input.token)))
    if(!row || row.emailNorm!==emailOf(input.email) || (input.inviteId!==undefined && input.inviteId!==row.id))fail('invite_invalid',403)
    if(row.status==='revoked')fail('invite_revoked',403)
    if(row.expiresAt<=Date.now())fail('invite_expired',403)
    if(!['pending','accepted'].includes(row.status))fail('invite_invalid',403)
    return {organizationId:prefs.organizationId,inviteId:row.id,status:row.status,role:row.role,expiresAt:row.expiresAt}
  }
  function decline(args){
    const invite=invitation(args)
    if(invite.status!=='pending') fail('invite_invalid',403)
    run("UPDATE invites SET status='declined' WHERE id=?",invite.inviteId)
    audit({id:null},'invite.decline',{},null,{id:invite.inviteId})
    return {status:'declined'}
  }
  function requestAccess({input,actor,account,write}){
    tables()
    if(!write){
      manager(actor)
      return {requests:all("SELECT id,emailNorm,displayName,message,kind,resourceId,createdAt,0 AS emailVerified FROM team_applications WHERE status='pending' ORDER BY createdAt")}
    }
    const email=emailOf(input.email)
    if(get("SELECT 1 FROM principals WHERE emailNorm=? UNION SELECT 1 FROM team_applications WHERE emailNorm=? AND status='pending'",email,email))fail('team_request_conflict',409)
    const id=randomUUID()
    const kind=input.resourceKind?required(input.resourceKind):null
    run("INSERT INTO team_applications VALUES(?,?,?,?,?,?,?,'pending',?,NULL,NULL,NULL)",id,email,required(input.displayName),
      JSON.stringify(account),input.message?required(input.message,500):'',kind,kind?required(input.resourceId):null,Date.now())
    audit({id:account.id},'application.pending',{},null,{id})
    return {id,status:'pending',emailVerified:false}
  }
  function reviewRequest({input,actor,session}){
    manager(actor)
    tables()
    const req=get("SELECT * FROM team_applications WHERE id=? AND status='pending'",required(input.id))
    if(!req)fail('team_request_closed',409)
    const status=input.decision==='approve'?'approved':input.decision==='reject'?'rejected':fail('team_action_invalid')
    let principalId=null
    if(status==='approved'){
      if(input.confirmUnverified!==true || !session.stepUp)fail('team_verification_required',403)
      const role=input.role??'member'
      if(role!=='member' && !(role==='admin' && actor.role==='owner')) fail('team_forbidden',403)
      const account=JSON.parse(req.account)
      principalId=register(account.id,req.displayName,req.emailNorm,role,account).id
      if(req.kind)grant(actor,resource(req),principalId,'viewer')
      run("UPDATE invites SET status='revoked' WHERE emailNorm=? AND status='pending'",req.emailNorm)
    }
    run('UPDATE team_applications SET status=?,principalId=?,decidedBy=?,decidedAt=?,account=NULL WHERE id=?',status,principalId,actor.id,Date.now(),req.id)
    audit(actor,'application.'+status,{},null,{id:req.id,principalId})
    return {status,principalId}
  }
  function shareObject({input,actor,write}){
    const row=resource(input)
    if(!allowed(actor,'manage',row))fail('team_not_found',404)
    if(!write)return {shares:all('SELECT * FROM resource_acls WHERE kind=? AND resourceId=?',row.caseId?'case':row.kind,row.caseId||row.resourceId)}
    const target=required(input.principalIdOrEmail??input.principalId??input.email,254)
    const principalId=target.includes('@')?get('SELECT id FROM principals WHERE emailNorm=? AND disabledAt IS NULL AND id NOT IN (SELECT principalId FROM team_applications WHERE principalId IS NOT NULL)',emailOf(target))?.id:member(target).id
    if(!principalId)return {status:'pending_invitation'}
    if(input.action==='revoke')return grant(actor,row,principalId,null)
    if(!['viewer','editor','owner'].includes(input.role))fail('team_role_invalid')
    return grant(actor,row,principalId,input.role)
  }
  return {
    'sharing/invites/view':invitation,'sharing/invites/decline':decline,'sharing/invites/by-id/decline':decline,
    'sharing/requests':requestAccess,'sharing/requests/review':reviewRequest,
    'sharing/shares':args=>{tables();return shareObject(args)},
    'scope-invite'({actor,id,scope}){
      tables()
      const row=resource(scope)
      if(row.caseId||!allowed(actor,'manage',row)||!['viewer','editor'].includes(scope.role))fail('team_scope_invalid',403)
      run('INSERT INTO invite_scopes VALUES(?,?,?,?)',id,row.kind,row.resourceId,scope.role)
    },
    'invite-scope'({invite,issuer,joined}){
      tables()
      const row=get('SELECT * FROM invite_scopes WHERE inviteId=?',invite.id)
      if(row)grant(issuer,resource(row),joined.id,row.role)
    },
    'sharing/invites/draft'({actor,input,prefs}){
      manager(actor)
      const row=get("SELECT * FROM invites WHERE id=? AND status='pending' AND expiresAt>?",required(input.inviteId),Date.now())
      if(!row||actor.id!==prefs.localAccount)fail('team_forbidden',403)
      return {delivery:'manual_pending',to:row.emailNorm,accountId:required(input.accountId)}
    }
  }
}

export function mountSharingRoutes(ctx,team,access,loopback){
  team.extend(createSharingService)
  const reads=['invites','requests','shares']
  const routes=Object.fromEntries([...reads,'invites/accept','invites/view','invites/decline','invites/by-id/accept',
    'invites/by-id/decline','invites/resend','invites/revoke','invites/draft','requests/review']
    .map(key=>['sharing/'+key,reads.includes(key)?['GET','POST']:['POST']]))
  mountTeamEndpoints(ctx,team,access,routes,async(route,result,request)=>{
    if(route!=='sharing/invites/draft')return
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(10000)])
    try {
      const response=await loopback('/v1/dsh/plugin-api/api/juscite-cases/mail/drafts/save',{method:'POST',signal,requestHeaders:request.headers,
        body:{account_id:result.accountId,to:result.to,cc:'',bcc:'',subject:'团队邀请',text:'请通过约定的安全渠道领取一次性邀请材料。'}})
      result.delivery=(response?.message?.status??response?.data?.message?.status)==='draft'?'queued':'failed'
    } catch(error){
      result.delivery='failed'
      result.reason=signal.aborted?'timeout':'draft_unavailable'
    }
  })
}
