/** Business mail belongs to cases; credentials belong only to the host keychain. */
import {NamedApiError,invalid} from './lib/shared.js'
import {txImmediate,ensureColumns,createBufferedRouter} from './lib/interviews/utils.js'
import {communication} from './communication.js'
import {renderMailTemplate,templateList} from './mail-graph.js'
import {mountMailLayouts} from './mail-layout.js'
import {
  cleanFilename,ensureOpen,getAccount,getThread,getMessage,getJob,accountDto,aliasDto,mailDto,
  requireCase,checkRevision,checkScope,permitted,assertMailbox,canSeeThread,canSeeJob,
  cleanupAccount,runLocalWorker,checkRequest,saveAccount,listGraphFolders,
} from './lib/interviews/mail-core.js'
import {importMessage,startMailJob,saveDraft,loadCampaign,createCampaign} from './lib/interviews/mail-jobs.js'

function initMailSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS case_mail_accounts(id TEXT PRIMARY KEY,label TEXT NOT NULL,address TEXT NOT NULL,
    smtp_host TEXT NOT NULL,smtp_port INTEGER NOT NULL,smtp_username TEXT NOT NULL,smtp_security TEXT NOT NULL,smtp_credential_ref TEXT NOT NULL DEFAULT '',
    imap_host TEXT NOT NULL,imap_port INTEGER NOT NULL,imap_username TEXT NOT NULL,imap_security TEXT NOT NULL,imap_credential_ref TEXT NOT NULL DEFAULT '',
    mailbox TEXT NOT NULL,status TEXT NOT NULL,imap_source_key TEXT NOT NULL DEFAULT '',retired_json TEXT NOT NULL DEFAULT '[]',smtp_verified_at INTEGER,imap_verified_at INTEGER,
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_mail_threads(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,root_message_id TEXT NOT NULL,subject TEXT NOT NULL,
    case_id TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,UNIQUE(account_id,root_message_id));
    CREATE TABLE IF NOT EXISTS case_mail_messages(id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,account_id TEXT NOT NULL,direction TEXT NOT NULL,source_type TEXT NOT NULL,
    imap_key TEXT NOT NULL DEFAULT '',message_id TEXT NOT NULL,subject TEXT NOT NULL,sender TEXT NOT NULL,recipients TEXT NOT NULL,content_json TEXT NOT NULL,
    raw_eml BLOB NOT NULL,draft_json TEXT NOT NULL DEFAULT '{}',status TEXT NOT NULL,business_read INTEGER NOT NULL,read_at INTEGER,authenticated_at INTEGER,
    accepted_json TEXT NOT NULL DEFAULT '[]',rejected_json TEXT NOT NULL DEFAULT '[]',server_accepted_at INTEGER,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS case_mail_source_uid ON case_mail_messages(account_id,imap_key) WHERE imap_key<>'';
    CREATE INDEX IF NOT EXISTS case_mail_thread_messages ON case_mail_messages(thread_id,created_at);
    CREATE TABLE IF NOT EXISTS case_mail_watermarks(account_id TEXT NOT NULL,source_key TEXT NOT NULL,mailbox TEXT NOT NULL,uidvalidity TEXT NOT NULL,last_uid INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(account_id,source_key,mailbox,uidvalidity));
    CREATE TABLE IF NOT EXISTS case_mail_jobs(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,message_id TEXT NOT NULL,operation TEXT NOT NULL,status TEXT NOT NULL,error_code TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',payload_attempted INTEGER NOT NULL DEFAULT 0,imported INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_mail_aliases(alias TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',session_id TEXT NOT NULL,purpose TEXT NOT NULL DEFAULT '',allowed_participants TEXT NOT NULL DEFAULT '[]',expires_at INTEGER,active INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_mail_incoming(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,mail_id TEXT NOT NULL UNIQUE,alias TEXT NOT NULL,declared_from TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending',revision_applied INTEGER,created_at INTEGER NOT NULL,decided_at INTEGER,decided_by TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS mailbox_acl(account_id TEXT,principal TEXT,group_id TEXT,perm TEXT,granted_by TEXT,revoked_at INTEGER,PRIMARY KEY(account_id,principal,group_id,perm));
    CREATE TABLE IF NOT EXISTS campaigns(id TEXT PRIMARY KEY,account_id TEXT,case_id TEXT,principal TEXT,created_at INTEGER);
    CREATE TABLE IF NOT EXISTS campaign_recipients(id TEXT PRIMARY KEY,campaign_id TEXT,contact_id TEXT,email TEXT,draft_id TEXT,revision INTEGER,status TEXT,reason TEXT,job_id TEXT);
    CREATE TABLE IF NOT EXISTS graph_messages(account_id TEXT,provider_id TEXT,message_id TEXT,PRIMARY KEY(account_id,provider_id))`)
  db.prepare("UPDATE case_mail_messages SET status='unknown',revision=revision+1 WHERE status='sending'").run()
  db.prepare("UPDATE case_mail_jobs SET status='partial',error_code='app_restarted',error='应用重启，前次回执未接纳；已导入邮件保留，发信需核对服务器状态。' WHERE status='running'").run()
  db.exec("UPDATE campaign_recipients SET status='unknown',reason='重启时发送未确认，须人工核实' WHERE status='sending'")
  ensureColumns(db,'case_mail_jobs',{scope:'',cursor:''})
  ensureColumns(db,'case_mail_accounts',{transport:'smtp',graph_tenant:'',graph_client_id:'',graph_user:'',organization_id:'local'})
  ensureColumns(db,'case_mail_messages',{html:'',template_id:'',template_revision:'',context_snapshot:'{}',attachment_revisions:'[]'})
}

function mountAccountAndThreadRoutes(s,route){
  const {db,cases,access,jobs,actor,internal}=s
  route('/accounts',['GET','HEAD'],()=>({accounts:db.prepare('SELECT * FROM case_mail_accounts ORDER BY created_at,id').all().filter(r=>permitted(s,r,'read')).map(accountDto),credential_backend:'host-keychain',transport:'SMTP/IMAP, Graph, Mailgun, SendGrid',sender_identity:'UNVERIFIED'}))
  route('/accounts/save',['POST'],(_,input)=>saveAccount(s,input))
  route('/accounts/clean-credentials',['POST'],(_,input)=>cleanupAccount(s,getAccount(db,input.id).id))
  route('/accounts/disable',['POST'],async(_,input)=>{
    const row=getAccount(db,input.id); checkRevision(row,input.expectedRevision)
    if([...jobs.values()].some(j=>j.accountId===row.id))throw new NamedApiError('mail_account_busy','请先取消此邮箱的收发任务',409)
    const retired=[...JSON.parse(row.retired_json),row.smtp_credential_ref,row.imap_credential_ref].filter(Boolean)
    db.prepare("UPDATE case_mail_accounts SET status='disabled',smtp_credential_ref='',imap_credential_ref='',retired_json=?,revision=revision+1,updated_at=? WHERE id=?").run(JSON.stringify([...new Set(retired)]),Date.now(),row.id)
    cases.appendAudit('mail.account.disable',row.id,{historicalMailRetained:true}); return cleanupAccount(s,row.id)
  })
  route('/accounts/verify',['POST'],(_,input)=>{if(!['smtp','imap'].includes(input.channel))throw invalid('请选择SMTP或IMAP通道');return startMailJob(s,input.channel+'_verify',input.id)})
  route('/receive',['POST'],(_,input)=>startMailJob(s,'receive',input.account_id,'',input))
  route('/threads',['GET','HEAD'],req=>{
    const q=new URL(req.url).searchParams,caseId=q.get('caseId'),accountId=q.get('account_id'),search=(q.get('q')||'').toLocaleLowerCase(),archive=q.get('archive')||'active'
    if(caseId)requireCase(cases,caseId); if(accountId)getAccount(db,accountId); if(!['active','archived','all'].includes(archive))throw invalid('邮件归档筛选无效')
    const records=db.prepare('SELECT * FROM case_mail_threads ORDER BY updated_at DESC,id').all().filter(r=>canSeeThread(s,r)&&(caseId===null||r.case_id===caseId)&&(!accountId||r.account_id===accountId)&&(archive==='all'||!!r.archived===(archive==='archived'))).map(r=>{
      const values=db.prepare('SELECT * FROM case_mail_messages WHERE thread_id=? ORDER BY created_at,id').all(r.id)
      return{...r,messages:values.length,unread:values.filter(v=>!v.business_read).length,last:values.length?mailDto(db,values.at(-1)):null,searchMatch:!search||[r.subject,...values.flatMap(v=>[v.subject,v.sender,v.recipients,JSON.parse(v.content_json).text])].some(v=>String(v||'').toLocaleLowerCase().includes(search))}
    }).filter(r=>r.searchMatch)
    return{threads:records,count:records.length}
  })
  route('/thread',['GET','HEAD'],req=>{const q=new URL(req.url).searchParams,owner=getThread(db,q.get('id'));checkScope(owner,q);return{thread:owner,messages:db.prepare('SELECT * FROM case_mail_messages WHERE thread_id=? ORDER BY created_at,id').all(owner.id).map(r=>mailDto(db,r))}})
  route('/threads/update',['POST'],(_,input)=>{
    const row=getThread(db,input.id); checkRevision(row,input.expectedRevision)
    if(input.case_id!==undefined&&typeof input.case_id!=='string'||input.archived!==undefined&&typeof input.archived!=='boolean')throw invalid('案件关联或归档参数无效')
    const caseId=input.case_id===undefined?row.case_id:requireCase(cases,input.case_id),archived=input.archived===undefined?row.archived:Number(input.archived)
    if(caseId!==row.case_id&&db.prepare("SELECT 1 FROM case_mail_messages WHERE thread_id=? AND template_id LIKE 'layout:%' LIMIT 1").get(row.id))throw invalid('此会话已引用案内模板，不能更改归属案件')
    db.prepare('UPDATE case_mail_threads SET case_id=?,archived=?,revision=revision+1,updated_at=? WHERE id=?').run(caseId,archived,Date.now(),row.id)
    cases.appendAudit('mail.thread.update',row.id,{caseId,archived:!!archived}); return{thread:getThread(db,row.id)}
  })
  route('/accounts/acl',['GET'],req=>({items:db.prepare('SELECT * FROM mailbox_acl WHERE account_id=? AND revoked_at IS NULL').all(new URL(req.url).searchParams.get('account_id'))}))
  route('/accounts/grant',['POST'],async(_,q)=>{
    const {account_id:id,principal='',group_id:group='',perm}=q
    if(!['read','receive','send','manage'].includes(perm)||!!principal===!!group)throw invalid('请选择一个成员或团队及权限')
    if(!q.revoke){
      if(principal){const members=actor().local?[{id:'local'}]:(await internal('workspace/team/members')).members;if(!members.some(m=>m.id===principal&&!m.disabledAt))throw invalid('成员不存在或已停用')}
      else if(!db.prepare('SELECT 1 FROM org_teams t JOIN org_firms f ON f.id=t.firm_id WHERE t.id=? AND f.org=?').get(group,actor().organizationId))throw invalid('团队不存在')
    }
    db.prepare('INSERT OR REPLACE INTO mailbox_acl VALUES(?,?,?,?,?,?)').run(id,principal,group,perm,actor().principalId,q.revoke?Date.now():null)
    if(q.revoke)for(const c of jobs.values())if(c.accountId===id&&(!principal||c.who.principalId===principal)){c.cancelled=true;c.controller.abort();c.worker?.cancel()}
    cases.appendAudit(q.revoke?'mail.revoke':'mail.grant',id,{principal,group,perm,actor:actor().principalId})
    return {items:db.prepare('SELECT * FROM mailbox_acl WHERE account_id=? AND revoked_at IS NULL').all(id)}
  })
  route('/graph/folders',['GET'],req=>listGraphFolders(s,req))
}

function mountMessageAndCampaignRoutes(s,route){
  const {db,cases,access,jobs,actor,layouts}=s
  route('/message',['GET','HEAD'],req=>{const q=new URL(req.url).searchParams,row=getMessage(db,q.get('id')),owner=getThread(db,row.thread_id);checkScope(owner,q);return{message:mailDto(db,row),thread:owner}})
  route('/messages/read',['POST'],(_,input)=>{const row=getMessage(db,input.id);checkRevision(row,input.expectedRevision);if(typeof input.read!=='boolean')throw invalid('业务已读须为布尔值');db.prepare('UPDATE case_mail_messages SET business_read=?,read_at=?,revision=revision+1,updated_at=? WHERE id=?').run(Number(input.read),input.read?Date.now():null,Date.now(),row.id);cases.appendAudit('mail.business-read',row.id,{read:input.read});return{message:mailDto(db,getMessage(db,row.id))}})
  route('/aliases',['GET','HEAD'],()=>({aliases:db.prepare('SELECT * FROM case_mail_aliases ORDER BY created_at,alias').all().filter(a=>!a.case_id||access.visible(a.case_id)).map(aliasDto)}))
  route('/aliases/save',['POST'],(_,input)=>{
    const alias=String(input.alias||'').trim().toLowerCase()
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(alias))throw invalid('短码须为2-64位字母数字（可含点、横线、下划线），不带@与域名')
    const sessionId=String(input.session_id||'').trim(); if(!sessionId)throw invalid('短码须绑定问卷会话 session_id')
    const caseId=requireCase(cases,String(input.case_id||'')), participants=[...new Set((Array.isArray(input.allowed_participants)?input.allowed_participants:[]).map(v=>String(v).trim().toLowerCase()).filter(v=>/^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(v)))]
    if(!participants.length)throw invalid('允许名单须为至少一个邮箱地址；空名单不成草稿')
    let expiresAt=null; if(input.expires_at!==undefined&&input.expires_at!==null&&input.expires_at!==''){if(!Number.isSafeInteger(Number(input.expires_at)))throw invalid('过期时间须为毫秒时间戳或留空');expiresAt=Number(input.expires_at)}
    const active=input.active===undefined?true:!!input.active,prior=db.prepare('SELECT * FROM case_mail_aliases WHERE alias=?').get(alias),now=Date.now()
    txImmediate(db,()=>{
      if(prior)db.prepare('UPDATE case_mail_aliases SET case_id=?,session_id=?,purpose=?,allowed_participants=?,expires_at=?,active=?,updated_at=? WHERE alias=?').run(caseId,sessionId,String(input.purpose||'').trim(),JSON.stringify(participants),expiresAt,active?1:0,now,alias)
      else db.prepare('INSERT INTO case_mail_aliases(alias,case_id,session_id,purpose,allowed_participants,expires_at,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(alias,caseId,sessionId,String(input.purpose||'').trim(),JSON.stringify(participants),expiresAt,active?1:0,now,now)
      cases.appendAudit('mail.alias.save',alias,{session:sessionId,active,participants:participants.length,caseId})
    })
    return{alias:aliasDto(db.prepare('SELECT * FROM case_mail_aliases WHERE alias=?').get(alias))}
  })
  route('/import',['POST'],async(req,input)=>{getAccount(db,input.account_id);requireCase(cases,input.case_id);if(typeof input.raw_base64!=='string'||!input.raw_base64)throw invalid('请选择完整EML邮件原件');return importMessage(s,input.account_id,await runLocalWorker(s,{operation:'parse',raw_base64:input.raw_base64},req.signal),{source:'manual_eml',caseId:input.case_id||''})})
  route('/export',['GET','HEAD'],req=>{const row=getMessage(db,new URL(req.url).searchParams.get('id'));return{filename:cleanFilename((row.subject||row.id)+'.eml'),base64:Buffer.from(row.raw_eml).toString('base64'),contentType:'message/rfc822',bytes:row.raw_eml.byteLength}})
  route('/attachment',['GET','HEAD'],async req=>{const q=new URL(req.url).searchParams,row=getMessage(db,q.get('id')),index=Number(q.get('index'));if(!Number.isSafeInteger(index)||index<0||index>=JSON.parse(row.content_json).attachments.length)throw invalid('附件序号无效');const res=await runLocalWorker(s,{operation:'attachment',raw_base64:Buffer.from(row.raw_eml).toString('base64'),index},req.signal);return{...res,filename:cleanFilename(res.name),contentType:res.content_type}})
  route('/builder/templates',['POST'],(req,q)=>layouts.dispatch(q,actor(),req.signal))
  route('/drafts/save',['POST'],(req,input)=>saveDraft(s,req,input))
  route('/templates',['GET'],()=>({items:templateList}))
  route('/templates/preview',['POST'],(_,q)=>renderMailTemplate(q.template_id,q.context))
  route('/campaigns',['GET'],async()=>{const items=[];for(const r of db.prepare('SELECT * FROM campaigns WHERE principal=? ORDER BY created_at DESC').all(actor().principalId))if(permitted(s,getAccount(db,r.account_id),'send')&&(!r.case_id||await access.canAccessCase(actor(),r.case_id,'export')))items.push(r);return {items}})
  route('/campaigns/create',['POST'],(req,q)=>createCampaign(s,req,q))
  route('/campaigns/preview',['GET'],req=>loadCampaign(s,new URL(req.url).searchParams.get('id')))
  for(const action of ['confirm','retry','cancel'])route('/campaigns/'+action,['POST'],async(_,q)=>{
    const item=(await loadCampaign(s,q.id)).items.find(r=>r.id===q.recipient_id)
    if(!item||item.status!==(action==='retry'?'failed':'ready'))throw invalid('当前收件人不允许执行此操作')
    const row=getMessage(db,item.draft_id); checkRevision(row,item.revision)
    if(action==='cancel'){db.prepare("UPDATE campaign_recipients SET status='cancelled' WHERE id=?").run(item.id);db.prepare("UPDATE case_mail_messages SET status='cancelled' WHERE id=?").run(row.id)}
    else{if(q.confirm_send!==true||item.revision!==q.expectedRevision)throw invalid('请逐件核对预览版本并确认');const {job}=startMailJob(s,'send',row.account_id,row.id);db.prepare("UPDATE campaign_recipients SET status='sending',job_id=? WHERE id=?").run(job.id,item.id)}
    return loadCampaign(s,q.id)
  })
  route('/send',['POST'],(_,input)=>{if(input.confirm_send!==true)throw invalid('请先明确确认发送这封邮件；保存草稿不会发信');const row=getMessage(db,input.id);if(db.prepare('SELECT 1 FROM campaign_recipients WHERE draft_id=?').get(row.id))throw invalid('群发件须从群发预览逐件确认');checkRevision(row,input.expectedRevision);const d=JSON.parse(row.draft_json||'{}');if(input.requireSenderVerified===true||d.requireSenderVerified===true)if(!getAccount(db,row.account_id).smtp_verified_at)throw new NamedApiError('email-not-verified','发件邮箱尚未完成预验证，拒绝发送',403);return startMailJob(s,'send',row.account_id,row.id)})
  route('/jobs',['GET','HEAD'],req=>{const q=new URL(req.url).searchParams;if(q.get('id'))return{job:getJob(db,q.get('id'))};const aid=q.get('account_id');return{jobs:db.prepare('SELECT * FROM case_mail_jobs ORDER BY created_at DESC,id').all().filter(r=>canSeeJob(s,r)&&(!aid||r.account_id===aid))}})
  route('/jobs/cancel',['POST'],async(_,input)=>{const row=getJob(db,input.id),c=jobs.get(row.id);if(c){c.cancelled=true;c.controller.abort();c.worker?.cancel();await c.promise}return{job:getJob(db,row.id)}})
}

export function mountMail(ctx,registry,config={},comms=communication(ctx,registry,{config})){
  const {cases,access}=registry, db=cases.db
  initMailSchema(db)
  const s={ctx,config,cases,access,db,jobs:new Map(),workers:new Set(),requests:new Set(),closing:false,
    actor:comms.actor,recheck:comms.recheck,http:comms.http,attachment:comms.attachment,internal:comms.internal,
    layouts:mountMailLayouts(comms,NamedApiError)}
  const route=createBufferedRouter(ctx,'/api/juscite-cases/mail',{
    requests:s.requests,isClosing:()=>s.closing,closingError:()=>new NamedApiError('mail_closing','邮件服务正在退出，未继续操作',503),
    invalidMsg:'JSON请求格式错误',objectMsg:'请提供邮件操作对象',checkOrigin:true,
    wrapRun:(path,req,input,handler)=>access.asActor(req.signal,async()=>{await checkRequest(s,path,req,input);return handler(req,input)}),
    mapError:error=>Response.json({ok:false,code:error.code||'internal_error',message:error instanceof NamedApiError?error.message:'邮件操作未完成，未确认业务成功'},{status:error.status||500}),
  })
  mountAccountAndThreadRoutes(s,route)
  mountMessageAndCampaignRoutes(s,route)
  ctx.effect(()=>async()=>{
    s.closing=true
    for(const [id,c] of s.jobs){const row=getJob(db,id);db.prepare("UPDATE case_mail_jobs SET status='partial',error_code='app_closed',error='应用退出，前次任务未确认完成；已导入邮件保留。',updated_at=? WHERE id=?").run(Date.now(),id);if(row.message_id)db.prepare("UPDATE case_mail_messages SET status=?,revision=revision+1 WHERE id=? AND status='sending'").run(row.payload_attempted?'unknown':'failed',row.message_id);c.cancelled=true;c.controller.abort();c.worker?.cancel()}
    for(const w of s.workers)w.cancel()
    await Promise.all([...s.jobs.values()].map(c=>c.promise)); await Promise.all([...s.workers].map(w=>w.exited)); await Promise.all([...s.requests])
  })
  return {
    intakeMailAccounts:()=>intakeMailAccounts(db,(r,p)=>permitted(s,r,p),accountDto),
    intakeDelivery(caseId,{draftId,messageId}){
      if(!messageId)return 'unknown'
      const rows=db.prepare("SELECT m.status,m.server_accepted_at,m.account_id,m.id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id WHERE m.direction='outbound' AND m.message_id=? AND t.case_id=?").all(messageId,caseId)
      if(rows.length!==1||rows[0].id!==draftId||!permitted(s,db.prepare('SELECT * FROM case_mail_accounts WHERE id=?').get(rows[0].account_id),'read'))return 'unknown'
      const {status,server_accepted_at}=rows[0]
      return ['sent','provider_accepted','partially_sent'].includes(status)?(server_accepted_at?status:'unknown'):status==='draft'?'draft':'unknown'
    },
    async intakeDraft(input,signal){const req={signal,headers:new Headers({'content-type':'application/json'})};await checkRequest(s,'/drafts/save',req,input);const {message}=await saveDraft(s,req,input);return {draftId:message.id,messageId:message.message_id,revision:message.revision,status:message.status}},
    async intakeBatch(accountId,caseId){assertMailbox(s,accountId,'read');if(caseId)await access.must(caseId,'edit');return db.prepare("SELECT m.* FROM case_mail_messages m JOIN case_mail_threads t ON m.thread_id=t.id WHERE m.account_id=? AND m.source_type='imap' AND m.authenticated_at IS NOT NULL AND m.direction='inbound' AND t.case_id=? ORDER BY m.created_at,m.id").all(accountId,caseId).map(m=>({messageId:m.id,threadKey:m.thread_id,sender:m.sender,subject:m.subject,body:JSON.parse(m.content_json).text||'',attachments:[{name:m.subject+'.eml',mime:'message/rfc822',bytes:m.raw_eml}]}))},
    notificationSources(){
      if(access.team&&!access.state()?.actor)return {available:false,mail:[],partial:{status:'PARTIAL',reason:'mailbox_identity_required'}}
      const mail=db.prepare("SELECT m.id,m.subject,m.sender,m.thread_id,t.case_id,a.label,a.id AS account_id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id JOIN case_mail_accounts a ON a.id=m.account_id WHERE m.source_type IN ('imap','graph') AND m.authenticated_at IS NOT NULL AND m.business_read=0 AND t.archived=0 AND a.status='active' ORDER BY m.created_at,m.id").all().filter(r=>permitted(s,getAccount(db,r.account_id),'read')&&(!access.team||access.visible(r.case_id))).map(r=>({id:r.id,title:r.subject||'未命名邮件',detail:r.sender+' · '+r.label,caseId:r.case_id,threadId:r.thread_id,route:'case-mail',identityBasis:'authenticated_mailbox_import',senderIdentity:'UNVERIFIED'}))
      if(access.team)return {available:mail.length>0,mail,partial:{status:'PARTIAL',reason:'visible_mailboxes_only'}}
      const unverified=db.prepare("SELECT COUNT(*) AS n FROM case_mail_messages WHERE direction='inbound' AND authenticated_at IS NULL").get().n,verified=db.prepare("SELECT COUNT(*) AS n FROM case_mail_accounts WHERE status='active' AND imap_verified_at IS NOT NULL").get().n
      return {available:!!verified||mail.length>0,mail,partial:{status:unverified||!verified?'PARTIAL':'COMPLETE',unverified_imports:Number(unverified),authenticated_accounts:Number(verified),identity_basis:'邮箱协议认证与真实UID导入；不表示发件人法律身份认证'}}
    },
  }
}

export function intakeMailAccounts(db,isPermitted,dto){
  return db.prepare("SELECT * FROM case_mail_accounts WHERE status='active' AND imap_verified_at IS NOT NULL").all().filter(row=>isPermitted(row,'read')).map(dto)
}
