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

import {randomBytes} from 'node:crypto'
import {readFileSync,statSync} from 'node:fs'
import {extname,basename,join,resolve} from 'node:path'
import {createSessionSnapshotService} from './session-snapshot.js'

const shareSecret=()=>randomBytes(32).toString('base64url')
const roles=['viewer','suggestor','editor']
const objectKey=row=>({kind:row.kind,resourceId:row.resourceId})

export function createGuestAccessService(ports,{threadRead,dataDir,resolveInside,enabled,documents,readCaseRow,organization}){
  const {schema,get,all,run,member,resource,roleFor,fail,required,audit,transaction}=ports
  const snapshots=createSessionSnapshotService({threadRead})
  function tables(){
    schema(`CREATE TABLE IF NOT EXISTS guest_grants(
      id TEXT PRIMARY KEY,principalId TEXT,issuer TEXT,kind TEXT,resourceId TEXT,caseId TEXT,role TEXT,
      status TEXT,invitation TEXT UNIQUE,credential TEXT UNIQUE,expiresAt INTEGER,selection TEXT,
      attachment TEXT,generation INTEGER DEFAULT 1);
      CREATE TRIGGER IF NOT EXISTS share_departure AFTER UPDATE OF disabledAt ON principals
        WHEN NEW.disabledAt IS NOT NULL BEGIN
        UPDATE guest_grants SET status='revoked',credential=NULL,invitation=NULL WHERE issuer=NEW.id;
      END;`)
  }
  const binding=(actor,row,caseId,issuing=false)=>({
    org:organization?.(),issuer:actor.id,caseId,issuing,id:row.id,principalId:row.principalId,role:row.role,expiresAt:row.expiresAt,
  })
  function owned(actor,row,issuing=false){
    const parent=resource(row.kind==='attachment'?{kind:'case',resourceId:row.caseId}:row)
    if(roleFor(actor,parent)!=='owner'||!ports.allowed(actor,'export',parent))fail('share_not_owned',403)
    if(row.kind==='attachment')return readCaseRow(actor,parent.resourceId,'export').id
    const caseId=parent.caseId||null
    if(caseId)readCaseRow(actor,caseId,'export')
    if(row.kind==='chat'){
      const chat=threadRead.getThread(row.resourceId)
      if(!chat||chat.status==='archived'||(chat.case_id||null)!==caseId)fail('share_thread_unavailable',404)
    }else if(row.kind==='document'){
      if(documents().inspect(row.resourceId,binding(actor,row,caseId,issuing)).caseId!==caseId)fail('share_document_unavailable',404)
    }else fail('share_kind_denied',403)
    return caseId
  }
  function attachment(caseId,relative){
    if(typeof relative!=='string'||/[:\\\0]/.test(relative)||relative.split('/').some(p=>!p||p==='.'||p==='..'))
      fail('share_attachment_unavailable',404)
    const root=resolve(process.env.JUSCITE_CASES_REGISTRY_ROOT||join(dataDir,'modules','juscite.cases.registry','cases'),caseId)
    const file=resolveInside(root,relative)
    if(file!==resolve(root,relative))fail('share_attachment_unavailable',404)
    const stats=statSync(file)
    if(!stats.isFile()||stats.size>64*1024*1024||!['.pdf','.docx','.txt','.xlsx','.png','.jpg','.jpeg'].includes(extname(file).toLowerCase()))
      fail('share_attachment_unavailable',404)
    return readFileSync(file)
  }
  function ownerRoute({actor,input,write}){
    tables()
    if(!write)return {enabled:enabled(),grants:all('SELECT id,principalId,kind,resourceId,role,status,expiresAt FROM guest_grants WHERE issuer=?',actor.id)}
    if(input.action==='choices'){
      owned(actor,{kind:'chat',resourceId:input.threadId})
      return {messages:threadRead.listItemsOfThread(input.threadId).map(item=>({id:item.id,kind:item.kind,text:item.text.slice(0,160)}))}
    }
    if(input.action==='issue'){
      if(!enabled())fail('share_local_only',409)
      const caseId=owned(actor,input,true)
      if(!roles.includes(input.role)||!Number.isSafeInteger(input.expiresAt)||input.expiresAt<=Date.now())fail('share_invite_invalid')
      const {kind,resourceId,role,expiresAt}=input
      let selection=null,version=null
      if(kind==='chat'){
        const preview=snapshot({actor,input:{threadId:resourceId,include:input.include}})
        if(input.previewVersion!==preview.previewVersion)fail('share_preview_required',409)
        selection=JSON.stringify({include:input.include,version:preview.previewVersion})
      }
      if(kind==='attachment')version=keyDigest(attachment(caseId,resourceId))
      const id=randomUUID(),principalId=randomUUID(),token=shareSecret()
      run(`INSERT INTO guest_grants(id,principalId,issuer,kind,resourceId,caseId,role,status,invitation,expiresAt,selection,attachment)
        VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?)`,id,principalId,actor.id,kind,resourceId,caseId,role,keyDigest(token),expiresAt,selection,version)
      audit(actor,'guest.issue',input,null,{id,role,expiresAt})
      return {id,principalId,token}
    }
    const id=required(input.id)
    const row=get('SELECT * FROM guest_grants WHERE id=? AND issuer=?',id,actor.id)
    if(!row)fail('share_not_found',404)
    if(input.action==='revoke'){
      run("UPDATE guest_grants SET credential=NULL,invitation=NULL,status='revoked',generation=generation+1 WHERE id=?",id)
    }else if(input.action==='role'&&roles.includes(input.role)&&row.status!=='revoked'&&row.expiresAt>Date.now()){
      owned(actor,row)
      run('UPDATE guest_grants SET role=?,generation=generation+1 WHERE id=?',input.role,id)
    }else fail('share_action_invalid')
    audit(actor,'guest.'+input.action,row,null,{id,role:input.role})
    return {id}
  }
  function verify(token,exchange=false){
    if(!enabled()||!token)fail('share_credential_required',401)
    if(!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='guest_grants'"))fail('share_credential_invalid',403)
    const row=get('SELECT * FROM guest_grants WHERE '+(exchange?'invitation':'credential')+'=?',keyDigest(token))
    if(!row||row.status!==(exchange?'pending':'accepted')||row.expiresAt<=Date.now())fail('share_credential_invalid',403)
    if(owned(member(row.issuer),row)!==row.caseId)fail('share_scope_changed',403)
    return row
  }
  function exchange(token){
    if(!enabled())fail('share_unavailable',503)
    return transaction(()=>{
      const row=verify(token,true),credential=shareSecret()
      run("UPDATE guest_grants SET invitation=NULL,credential=?,status='accepted' WHERE id=?",keyDigest(credential),row.id)
      return {credential,role:row.role,...objectKey(row)}
    })
  }
  async function operate(token,input,write,signal){
    const row=verify(token)
    if(input.kind!==row.kind||input.resourceId!==row.resourceId)fail('share_scope_denied',403)
    if(write?(!input.action||input.action==='read'):input.action!=='read')fail('share_action_denied',403)
    if(row.kind==='document'){
      const result=await documents().execute(row.resourceId,input,()=>{
      const latest=verify(token)
      if(latest.generation!==row.generation)fail('share_scope_changed',403)
      return {...binding(member(latest.issuer),latest,latest.caseId),author:'协作者 '+row.principalId}
      },signal)
      return {...result,role:row.role}
    }
    if(write)fail('share_read_only',403)
    if(row.kind==='chat'){
      const {include,version}=JSON.parse(row.selection)
      const result=snapshots.exportSnapshot({threadId:row.resourceId,include})
      if(keyDigest(JSON.stringify(result.snapshot))!==version)fail('share_snapshot_changed',409)
      return result
    }
    const bytes=attachment(row.caseId,row.resourceId)
    if(keyDigest(bytes)!==row.attachment)fail('share_attachment_changed',409)
    return {fileName:basename(row.resourceId),base64:bytes.toString('base64')}
  }
  function events(token){
    const initial=verify(token)
    const encode=new TextEncoder()
    let timer
    return new Response(new ReadableStream({
      start(controller){
        controller.enqueue(encode.encode('event: ready\ndata: {}\n\n'))
        timer=setInterval(()=>{
          try{
            if(verify(token).generation!==initial.generation)throw Error('share_changed')
            controller.enqueue(encode.encode(': active\n\n'))
          }catch{
            clearInterval(timer)
            controller.close()
          }
        },1000)
      },
      cancel(){clearInterval(timer)}
    }),{headers:{'content-type':'text/event-stream','cache-control':'no-store'}})
  }
  function snapshot({actor,input}){
    owned(actor,{kind:'chat',resourceId:input.threadId})
    const result=snapshots.exportSnapshot(input)
    return {...result,previewVersion:keyDigest(JSON.stringify(result.snapshot))}
  }
  return {ownerRoute,snapshot,operate,exchange,events}
}

export function createPrivateContentService({schema,get,all,run,member,resource,fail,audit,required},{threadRead,readCaseRow,documents}){
  function tables(){
    schema(`CREATE TABLE IF NOT EXISTS private_access(principalId TEXT PRIMARY KEY);
      CREATE TRIGGER IF NOT EXISTS share_demoted AFTER UPDATE OF role ON memberships WHEN NEW.role<>'admin' BEGIN
        DELETE FROM private_access WHERE principalId=NEW.principalId;
        DELETE FROM private_opens WHERE principalId=NEW.principalId;
      END;
      CREATE TRIGGER IF NOT EXISTS share_removed AFTER DELETE ON memberships BEGIN
        DELETE FROM private_access WHERE principalId=OLD.principalId;
        DELETE FROM private_opens WHERE principalId=OLD.principalId;
      END;
      CREATE TRIGGER IF NOT EXISTS share_disabled AFTER UPDATE OF disabledAt ON principals WHEN NEW.disabledAt IS NOT NULL BEGIN
        DELETE FROM private_access WHERE principalId=NEW.id;
        DELETE FROM private_opens WHERE principalId=NEW.id;
      END;
      CREATE TRIGGER IF NOT EXISTS share_acl_removed AFTER DELETE ON resource_acls WHEN OLD.role='owner' BEGIN
        DELETE FROM private_opens WHERE (kind=OLD.kind AND resourceId=OLD.resourceId) OR
          (OLD.kind='case' AND (kind,resourceId) IN (SELECT kind,resourceId FROM resources WHERE caseId=OLD.resourceId));
      END;
      CREATE TRIGGER IF NOT EXISTS share_acl_changed AFTER UPDATE ON resource_acls WHEN OLD.role='owner' BEGIN
        DELETE FROM private_opens WHERE (kind=OLD.kind AND resourceId=OLD.resourceId) OR
          (OLD.kind='case' AND (kind,resourceId) IN (SELECT kind,resourceId FROM resources WHERE caseId=OLD.resourceId));
      END;`)
  }
  function active(actor,row){
    if(!get(`SELECT 1 FROM resource_acls a JOIN principals p ON p.id=a.principalId
      WHERE p.disabledAt IS NULL AND a.kind=? AND a.resourceId=? AND a.role='owner'`,
      row.caseId?'case':row.kind,row.caseId||row.resourceId))return
    const liveCase=id=>{
      const c=readCaseRow(actor,id,'private')
      if(!c.deleted_at&&c.case_status!=='archived')return c
    }
    if(row.caseId&&!liveCase(row.caseId))return
    if(row.kind==='case'){
      const c=liveCase(row.resourceId)
      if(c)return {title:c.title,caseNumber:c.case_no,party:c.party,status:c.case_status}
    }
    if(row.kind==='document'){
      const doc=documents().inspect(row.resourceId)
      if(doc.caseId===(row.caseId||null))return doc
    }
    if(row.kind==='chat'){
      const chat=threadRead.getThread(row.resourceId)
      if(chat&&chat.status!=='archived'&&(chat.case_id||null)===(row.caseId||null))return chat
    }
  }
  return function privateRoute({actor,input,write,session}){
    tables()
    if(write&&input.action==='permit'){
      if(actor.role!=='owner'||!session.stepUp)fail('team_forbidden',403)
      const id=required(input.principalId)
      if(member(id).role!=='admin'||typeof input.enabled!=='boolean')fail('private_admin_required',403)
      if(input.enabled)run('INSERT OR IGNORE INTO private_access VALUES(?)',id)
      else{
        run('DELETE FROM private_access WHERE principalId=?',id)
        run('DELETE FROM private_opens WHERE principalId=?',id)
      }
      audit(actor,'private.permit',{},null,{principalId:id,enabled:input.enabled})
      return {principalId:id,enabled:input.enabled}
    }
    if(actor.role!=='admin'||!get('SELECT 1 FROM private_access WHERE principalId=?',actor.id))fail('private_access_required',403)
    if(!write){
      const rows=all("SELECT rowid,* FROM resources WHERE kind IN ('case','document','chat') AND rowid>? ORDER BY rowid LIMIT 51",
        Number(input.after)||0)
      const items=[]
      for(const row of rows.slice(0,50)){
        try{if(active(actor,row))items.push(objectKey(row))}
        catch(error){if(error.status!==404&&error.workspaceStatus!==404)throw error}
      }
      return {items,after:rows.length>50?rows[49].rowid:null}
    }
    const row=resource(input)
    const args=[actor.id,row.kind,row.resourceId]
    const where='principalId=? AND kind=? AND resourceId=? AND closedAt IS NULL'
    if(input.action==='close'){
      if(run('UPDATE private_opens SET closedAt=? WHERE '+where,Date.now(),...args).changes)audit(actor,'private.close',row)
      return {opened:false}
    }
    let content
    try{content=active(actor,row)}
    catch(error){if(error.status!==404&&error.workspaceStatus!==404)throw error}
    if(!content){
      run('DELETE FROM private_opens WHERE '+where,...args)
      return {denied:true}
    }
    if(input.action==='open'){
      if(!get('SELECT 1 FROM private_opens WHERE '+where,...args)){
        run('INSERT INTO private_opens VALUES(?,?,?,?,NULL)',...args,Date.now())
        audit(actor,'private.open',row)
      }
      return {opened:true}
    }
    if(input.action!=='read'||!get('SELECT 1 FROM private_opens WHERE '+where,...args))fail('private_open_required',403)
    audit(actor,'private.read',row)
    if(row.kind==='chat')return createSessionSnapshotService({threadRead}).exportSnapshot({threadId:row.resourceId,
      include:input.include??threadRead.listItemsOfThread(row.resourceId).map(item=>item.id)})
    if(row.kind==='document')return documents().readPrivate(row.resourceId)
    return {content}
  }
}

import {guestPage} from './client/guest-page.js'
import {createShareDownloadService} from './share-download.js'

export function mountExchange(ctx,{team,access,privacyService,intake,dataDir,resolveInside,oauthCallbackHandler,ssoPublicHandler,otpPublicHandler}) {
  const enabled=()=>process.env.JUSCITE_SHARING_ENABLED==='1'&&Boolean(team.config())
  let download,guest
  function downloads(){
    return download??=createShareDownloadService({
      dbFile:join(dataDir,'modules','share-downloads.sqlite'),
      readCopy:(id,actor)=>privacyService.reviewedCopy(id,actor),
      canRedeem:actor=>team.role(actor)==='owner',
    })
  }
  ctx.effect(()=>()=>download?.close())
  team.extend(ports=>{
    const options={threadRead:ctx.threadRead,resolveInside,dataDir,enabled,organization:()=>team.config().organizationId,readCaseRow:(actor,id,purpose)=>ctx.connection.shareCase({principalId:actor.id,organizationId:team.config().organizationId},id,purpose),
      documents:()=>ctx.connection.sharedDocuments()??ports.fail('share_docs_unavailable',503)}
    guest=createGuestAccessService(ports,options)
    return {
      'withdraw-downloads':actor=>downloads().withdraw(actor),
      guest:guest.ownerRoute,
      private:createPrivateContentService(ports,options),
      snapshot:guest.snapshot,
      'share-download':({actor,input,write,session})=>{
        if(actor.role!=='owner')ports.fail('team_forbidden',403)
        if(!write)return {enabled:enabled(),items:downloads().list(actor.id)}
        if(!session.stepUp)ports.fail('access_step_up_required',403)
        if(input.action==='revoke')return downloads().revoke(actor.id,input.id)
        if(!enabled())ports.fail('share_local_only',409)
        if(input.action==='preview')return downloads().preview(actor.id,input.fileFid)
        if(input.action==='issue')return downloads().issue(actor.id,input)
        ports.fail('share_action_denied',403)
      },
    }
  })
  mountTeamEndpoints(ctx,team,access,{guest:['GET','POST'],private:['GET','POST'],snapshot:['POST'],'share-download':['GET','POST']})
  if(process.env.JUSCITE_SHARING_ENABLED!=='1'&&!oauthCallbackHandler)return
  ctx.effect(()=>ctx.connection.fetch.register({
    path:'/api/juscite-workspace/share-public',methods:['GET','POST'],requestBody:'buffered',
    async fetch(request){
      const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}
      const {pathname:path}=new URL(request.url)
      const token=request.headers.get('x-share-token')
      const json=value=>Response.json(value,{headers})
      const unavailable=status=>Response.json({ok:false,code:'share_unavailable'},{status,headers})
      try{
        if(path==='/oauth2/callback'&&request.method==='GET'&&oauthCallbackHandler)
          return await oauthCallbackHandler(request)
        if(!enabled())return unavailable(404)
        if(ssoPublicHandler&&(path==='/sso/authorize'||path==='/sso/callback'))
          return await ssoPublicHandler(request)
        if(otpPublicHandler&&(path==='/otp/request'||path==='/otp/verify'))
          return await otpPublicHandler(request)
        if(['/share/material-link','/share/material-link/files','/share/material-link/info','/share/material-link/result-file'].includes(path))
          return await intake.publicHandler(request)
        if(request.method==='GET'){
          if(path==='/share/guest'){
            const nonce=shareSecret()
            return new Response(guestPage(nonce),{headers:{...headers,'content-type':'text/html; charset=utf-8',
              'content-security-policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}})
          }
          if(path==='/share/guest/events')return guest.events(token)
          if(/^\/share\/download\/[A-Za-z0-9_-]{43}$/.test(path)){
            const {copy,fileName}=downloads().verify(path.slice('/share/download/'.length))
            return new Response(copy,{headers:{...headers,'content-type':'application/octet-stream',
              'content-disposition':'attachment; filename="'+fileName+'"'}})
          }
        }else if(request.method==='POST'){
          if(path==='/share/guest/exchange')return json(guest.exchange(token))
          if(path==='/share/guest/read'||path==='/share/guest/write')
            return json(await guest.operate(token,await request.json(),path.endsWith('/write'),request.signal))
        }
        return unavailable(404)
      }catch(error){
        const status=error.status||error.workspaceStatus||(error instanceof SyntaxError?400:503)
        const code=/^share_[a-z_]+$/.test(error.message)?error.message:'share_unavailable'
        return Response.json({ok:false,code},{status,headers})
      }
    }
  }))
}
