import {randomUUID} from 'node:crypto'
import {NamedApiError,invalid} from '../shared.js'
import {txImmediate} from './utils.js'
import {createGraphClient,sendHttpMail,renderMailTemplate} from '../../mail-graph.js'
import {mailWorker} from '../../mail-transport.js'
import {
  failures,uid,cleanFilename,opensslRoot,ensureOpen,getAccount,getThread,getMessage,getJob,
  mailDto,requireCase,checkRevision,permitted,assertMailbox,secretOp,runLocalWorker,
} from './mail-core.js'

const headerAddresses=v=>[...String(v||'').matchAll(/[^\s<>,;"]+@[^\s<>,;"]+/g)].map(m=>m[0].toLowerCase())

export function getThreadFor(db,accountId,mail,caseId=''){
  const refs=[...(mail.references||[]),...(mail.in_reply_to||[])].filter(v=>/^<[^<>\s]+>$/.test(v)), root=refs[0]||mail.message_id||uid('unidentified')
  let owner
  if(refs.length){
    const existing=db.prepare(`SELECT thread_id FROM case_mail_messages WHERE account_id=? AND message_id IN (${refs.map(()=>'?').join(',')}) ORDER BY created_at LIMIT 1`).get(accountId,...refs)
    if(existing)owner=getThread(db,existing.thread_id)
  }
  owner??=db.prepare('SELECT * FROM case_mail_threads WHERE account_id=? AND root_message_id=?').get(accountId,root)
  if(!owner){const id=uid('mailthread'),now=Date.now();db.prepare('INSERT INTO case_mail_threads(id,account_id,root_message_id,subject,case_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(id,accountId,root,mail.subject||'未命名邮件',caseId,now,now);owner=getThread(db,id)}
  return owner
}

function routeIncoming(s,accountId,mail,mailId){
  return txImmediate(s.db,()=>{
    if(s.db.prepare('SELECT 1 AS hit FROM case_mail_incoming WHERE mail_id=?').get(mailId))return null
    const messageId=String(mail.message_id||'')
    if(messageId&&s.db.prepare('SELECT 1 AS hit FROM case_mail_incoming i JOIN case_mail_messages m ON m.id=i.mail_id WHERE m.message_id=?').get(messageId))return null
    const sender=headerAddresses(mail.from)[0]||'',now=Date.now()
    for(const address of [...headerAddresses(mail.to),...headerAddresses(mail.cc)]){
      const row=s.db.prepare('SELECT * FROM case_mail_aliases WHERE alias=?').get(address.split('@')[0])
      if(!row||!row.active||row.expires_at!==null&&row.expires_at<=now)continue
      if(!JSON.parse(row.allowed_participants||'[]').map(v=>String(v).toLowerCase()).includes(sender))continue
      const id=uid('incoming')
      s.db.prepare('INSERT INTO case_mail_incoming(id,session_id,mail_id,alias,declared_from,status,created_at) VALUES(?,?,?,?,?,?,?)').run(id,row.session_id,mailId,row.alias,sender,'pending',now)
      s.cases.appendAudit('mail.incoming.routed',mailId,{alias:row.alias,session:row.session_id,declaredFrom:sender,accountId,identityBasis:'declared_sender_unverified'})
      return id
    }
    return null
  })
}

export function importMessage(s,accountId,mail,{source,sourceKey='',authenticatedAt=null,caseId='',sourceAccount,imapSource}={}){
  const {db,cases}=s
  const outcome=txImmediate(db,()=>{
    const advance=()=>{if(imapSource)db.prepare('INSERT INTO case_mail_watermarks VALUES(?,?,?,?,?,?) ON CONFLICT(account_id,source_key,mailbox,uidvalidity) DO UPDATE SET last_uid=MAX(last_uid,excluded.last_uid),updated_at=excluded.updated_at').run(accountId,imapSource,sourceAccount.mailbox,sourceAccount.uidvalidity,Number(sourceAccount.uid),Date.now())}
    if(sourceKey){const prior=db.prepare('SELECT * FROM case_mail_messages WHERE account_id=? AND imap_key=?').get(accountId,sourceKey);if(prior){advance();return{message:mailDto(db,prior),created:false}}}
    const owner=getThreadFor(db,accountId,mail,caseId),id=uid('mail'),now=Date.now(),{raw_base64,...content}=mail
    if(source==='manual_eml'&&owner.case_id!==caseId)throw invalid('原件线程与所选案件不符')
    if(sourceAccount)content.source_account=sourceAccount
    db.prepare("INSERT INTO case_mail_messages(id,thread_id,account_id,direction,source_type,imap_key,message_id,subject,sender,recipients,content_json,raw_eml,status,business_read,authenticated_at,created_at,updated_at) VALUES(?,?,?,'inbound',?,?,?,?,?,?,?,?,'received',0,?,?,?)").run(id,owner.id,accountId,source,sourceKey,mail.message_id||'',mail.subject||'',mail.from||'',mail.to||'',JSON.stringify(content),Buffer.from(raw_base64,'base64'),authenticatedAt,now,now)
    db.prepare('UPDATE case_mail_threads SET updated_at=? WHERE id=?').run(now,owner.id); advance()
    cases.appendAudit('mail.import',id,{source,accountId,caseId:owner.case_id,authenticatedMailbox:!!authenticatedAt})
    return{message:mailDto(db,getMessage(db,id)),created:true}
  })
  if(outcome.created)routeIncoming(s,accountId,mail,outcome.message.id)
  return outcome
}

async function receiveGraph(s,current,client,gate,options,onMessage){
  const folder=current.mailbox||'inbox'
  return client.listMessages(folder,{cursor:options.cursor,limit:options.limit,onPage:async rows=>{
    for(const item of rows){
      if(!item.id)throw invalid('Graph 邮件缺少来源标识')
      if(s.db.prepare('SELECT 1 FROM graph_messages WHERE account_id=? AND provider_id=?').get(current.id,item.id))continue
      const parsed=await runLocalWorker(s,{operation:'parse',raw_base64:(await client.readRaw(item.id)).toString('base64')},options.signal)
      await gate()
      const res=importMessage(s,current.id,parsed,{source:'graph',sourceKey:'graph:'+item.id,authenticatedAt:Date.now(),sourceAccount:{address:current.address,provider:'graph',providerId:item.id,mailbox:folder}})
      s.db.prepare('INSERT OR IGNORE INTO graph_messages VALUES(?,?,?)').run(current.id,item.id,res.message.id)
      if(res.created)onMessage()
    }
  }})
}

async function executeMailJob(s,j){
  const {db,ctx,config,workers,recheck,http}=s, {id,operation,accountId,messageId,options,who,permission,current,channel,api,source,controller,control}=j
  if(typeof ctx.connection.assertOutbound!=='function')throw new Error('outbound_unavailable')
  const caseId=source&&getThread(db,source.thread_id).case_id
  const gate=async()=>{await recheck(who,caseId,'export',controller.signal);controller.signal.throwIfAborted();assertMailbox(s,accountId,permission,who);if(getAccount(db,accountId).revision!==current.revision)throw invalid('邮箱配置已改变')}
  await gate()
  if(!api)await ctx.connection.assertOutbound(current[channel+'_host'])
  const reference=current[(api?'smtp':channel)+'_credential_ref']
  if(!reference)throw new NamedApiError('credential_missing','此通道尚未保存密码或授权码',400)
  const password=await secretOp(ctx,'get',reference)
  if(typeof password!=='string'||!password)throw new NamedApiError('credential_missing','此账号的密钥链密码缺失，请重新设置并验证',503)
  ensureOpen(s); if(control.cancelled)throw new NamedApiError('mail_cancelled','邮件操作已取消',409)
  const input={operation,account:Object.fromEntries(['smtp_host','smtp_port','smtp_username','smtp_security','imap_host','imap_port','imap_username','imap_security','mailbox'].map(k=>[k,current[k]])),password,openssl_root:opensslRoot()}
  if(operation==='receive'&&!api){
    const wm=db.prepare('SELECT uidvalidity,last_uid FROM case_mail_watermarks WHERE account_id=? AND source_key=? AND mailbox=? ORDER BY updated_at DESC,rowid DESC LIMIT 1').get(accountId,current.imap_source_key,current.mailbox)
    input.watermark={uidvalidity:wm?.uidvalidity??'',sinceUid:wm?.last_uid??0,sinceDate:new Date(Math.max(current.created_at,Date.now()-90*86400000)).toISOString().slice(0,10)}
  }
  if(source){const content=JSON.parse(source.content_json),rejected=JSON.parse(source.rejected_json);input.message={...content,raw_base64:Buffer.from(source.raw_eml).toString('base64'),...(source.status==='partially_sent'?{recipients:rejected.map(i=>i.address)}:{})}}
  const attempt=()=>db.prepare('UPDATE case_mail_jobs SET payload_attempted=1,updated_at=? WHERE id=?').run(Date.now(),id)
  if(api){
    const outbound=async(url,{attempt:payload,...init})=>{await gate();return http(url,{...init,signal:controller.signal},payload?attempt:undefined)}
    if(source){
      const draft=JSON.parse(source.draft_json); if(!input.message.address_lists)throw invalid('请重新保存草稿以确认收件地址')
      return {response:await sendHttpMail(current,password,draft,input.message.address_lists,outbound),error:''}
    }
    const page=await receiveGraph(s,current,createGraphClient(current,password,outbound),gate,{...options,signal:controller.signal},()=>db.prepare('UPDATE case_mail_jobs SET imported=imported+1 WHERE id=?').run(id))
    db.prepare('UPDATE case_mail_jobs SET cursor=? WHERE id=?').run(page.cursor||'',id)
    return {response:page.partial?{ok:false,code:page.code||'graph_partial'}:{ok:true,result:{}},error:page.error||''}
  }
  let authenticatedAt=null
  const guarded={connection:{assertOutbound:async domain=>{await gate();await ctx.connection.assertOutbound(domain)}}}
  control.worker=mailWorker(guarded,config,input,{signal:controller.signal,onEvent:frame=>{
    if(s.closing)return
    if(frame.event===channel+'_authenticated'){authenticatedAt=Date.now();db.prepare(`UPDATE case_mail_accounts SET ${channel}_verified_at=? WHERE id=?`).run(authenticatedAt,accountId)}
    else if(frame.event==='smtp_payload_attempt')attempt()
    else if(frame.event==='scope')db.prepare('UPDATE case_mail_jobs SET scope=? WHERE id=?').run(frame.scope,id)
    else if(frame.event==='received'){
      controller.signal.throwIfAborted(); assertMailbox(s,accountId,permission,who)
      if(!authenticatedAt)throw new Error('mail import has no authenticated mailbox')
      if(importMessage(s,accountId,frame.message,{source:'imap',imapSource:current.imap_source_key,sourceKey:current.imap_source_key+':'+frame.mailbox+':'+frame.uidvalidity+':'+frame.uid,authenticatedAt,sourceAccount:{address:current.address,host:current.imap_host,username:current.imap_username,mailbox:frame.mailbox,uid:frame.uid,uidvalidity:frame.uidvalidity,authenticatedAt}}).created)
        db.prepare('UPDATE case_mail_jobs SET imported=imported+1,updated_at=? WHERE id=?').run(Date.now(),id)
    }
  }})
  workers.add(control.worker)
  return {response:await control.worker.completion,error:''}
}

function finalizeMailJob(s,j,response,errorCode,error){
  const {db,cases,jobs}=s, {id,accountId,messageId,source,control}=j
  if(s.closing){jobs.delete(id);return}
  if(control.cancelled&&getJob(db,id).payload_attempted){response=null;errorCode='mail_cancelled';error='授权已撤销或发送取消'}
  const state=getJob(db,id),finished=Date.now()
  if(source){
    if(response?.ok){
      const accepted=[...new Set([...JSON.parse(source.accepted_json),...response.result.accepted])],rejected=response.result.rejected
      db.prepare('UPDATE case_mail_messages SET status=?,accepted_json=?,rejected_json=?,server_accepted_at=?,revision=revision+1,updated_at=? WHERE id=?').run(rejected.length?'partially_sent':response.result.provider_accepted?'provider_accepted':'sent',JSON.stringify(accepted),JSON.stringify(rejected),finished,finished,messageId)
      cases.appendAudit('mail.server.accepted',messageId,{jobId:id,accountId,accepted:accepted.length,rejected:rejected.length,deliveryReceipt:'UNKNOWN'})
    }else{
      const unknown=response?.ok===false?response.delivery_unknown:!!state.payload_attempted
      db.prepare('UPDATE case_mail_messages SET status=?,revision=revision+1,updated_at=? WHERE id=?').run(unknown?'unknown':JSON.parse(source.accepted_json).length?'partially_sent':'failed',finished,messageId)
      if(unknown)error+='；服务器是否已接纳邮件未知，不自动重发。'
    }
  }
  const status=response?.ok?response.result.rejected?.length?'partial':'completed':control.cancelled?'cancelled':state.imported?'partial':'failed'
  db.prepare('UPDATE case_mail_jobs SET status=?,error_code=?,error=?,updated_at=? WHERE id=?').run(status,errorCode,error,finished,id)
  if(source){const sent=getMessage(db,messageId);db.prepare('UPDATE campaign_recipients SET status=?,revision=?,reason=? WHERE draft_id=?').run(sent.status,sent.revision,error,messageId)}
  jobs.delete(id)
}

export function startMailJob(s,operation,accountId,messageId='',options={}){
  const {db,jobs,workers,actor}=s, who=actor(), permission=operation==='send'?'send':operation==='receive'?'receive':'manage'
  assertMailbox(s,accountId,permission); ensureOpen(s)
  const current=getAccount(db,accountId), channel=operation==='send'||operation==='smtp_verify'?'smtp':'imap', api=current.transport==='graph'||channel==='smtp'&&current.transport!=='smtp'
  if(api&&operation.endsWith('_verify'))throw invalid('此通道请使用文件夹查询或确认发送验证，不能按 SMTP/IMAP 验证')
  if(current.status!=='active'||!api&&!current[channel+'_host'])throw invalid('此邮箱通道未启用或尚未配置')
  if([...jobs.values()].some(v=>v.accountId===accountId))throw new NamedApiError('mail_account_busy','该邮箱已有收发任务，请等待或先取消',409)
  let source
  if(operation==='send'){
    source=getMessage(db,messageId)
    if(JSON.parse(source.draft_json).from!==current.address)throw invalid('发件身份已改变，请重新核对草稿')
    if(source.account_id!==accountId||!['draft','failed','partially_sent'].includes(source.status))throw invalid(source.status==='unknown'?'原邮件接纳状态未知，不自动重试；请先核对服务器，可另存新草稿。':'邮件正在发送或已经接纳，不能重复提交')
  }
  const id=uid('mailjob'),now=Date.now(),controller=new AbortController(),control={accountId,who,controller,worker:null,promise:null,cancelled:false}
  txImmediate(db,()=>{db.prepare("INSERT INTO case_mail_jobs(id,account_id,message_id,operation,status,created_at,updated_at) VALUES(?,?,?,?,'running',?,?)").run(id,accountId,messageId,operation,now,now);if(source)db.prepare("UPDATE case_mail_messages SET status='sending',revision=revision+1,updated_at=? WHERE id=?").run(now,messageId)})
  jobs.set(id,control)
  const j={id,operation,accountId,messageId,options,who,permission,current,channel,api,source,controller,control}
  control.promise=(async()=>{
    let response,errorCode='',error=''
    try{
      const res=await executeMailJob(s,j); response=res.response; error=res.error
      if(!response.ok){errorCode=response.code;error=error||failures[errorCode]||'邮件服务未完成操作'}
    }catch(failure){errorCode=control.cancelled?'mail_cancelled':failure.code||'outbound_permission_unavailable';error=control.cancelled?'邮件操作已取消':failure instanceof NamedApiError?failure.message:errorCode==='policy_blocked'?failures.policy_blocked:'出站许可或邮件通道不可用，未确认操作完成'}
    finally{if(control.worker){await control.worker.exited;workers.delete(control.worker)}}
    finalizeMailJob(s,j,response,errorCode,error)
  })()
  return{job:getJob(db,id)}
}

export async function saveDraft(s,request,input){
  const {db,cases,access,attachment,layouts}=s, owner=getAccount(db,input.account_id)
  if(owner.status!=='active')throw invalid('邮箱已停用')
  const prior=input.id?getMessage(db,input.id):null
  if(prior&&db.prepare('SELECT 1 FROM campaign_recipients WHERE draft_id=?').get(prior.id))throw invalid('群发草稿已固定')
  if(prior){checkRevision(prior,input.expectedRevision);if(prior.account_id!==owner.id||!['draft','failed'].includes(prior.status))throw invalid('只有本邮箱尚未接纳的草稿可编辑')}
  for(const key of ['to','cc','bcc','subject','text'])if(typeof input[key]!=='string')throw invalid('请填写邮件字段：'+key)
  const existingThread=input.thread_id?getThread(db,input.thread_id):prior?getThread(db,prior.thread_id):null
  if(existingThread&&existingThread.account_id!==owner.id)throw invalid('不能把另一邮箱的线程当作本账号回复')
  const caseId=requireCase(cases,input.case_id||''),id=prior?.id||uid('mail'),previous=existingThread?db.prepare('SELECT message_id FROM case_mail_messages WHERE thread_id=? ORDER BY created_at,id').all(existingThread.id).map(r=>r.message_id).filter(v=>/^<[^<>\s]+>$/.test(v)):[]
  if(existingThread&&caseId&&existingThread.case_id!==caseId)throw invalid('草稿案件与线程归属不同，请先明确调整线程案件')
  if(input.template_id==='waiting_list_join')throw invalid('候补名单模板仅供参考')
  const ref=input.layout
  if(ref){
    if(existingThread&&existingThread.case_id!==caseId||prior&&prior.thread_id!==existingThread?.id)throw invalid('模板与草稿会话的案件不一致')
    if(!caseId||ref.caseId!==caseId||!Number.isSafeInteger(ref.revision)||ref.revision<=0||input.template_id&&input.template_id!=='layout:'+ref.id)throw invalid('请重新选择本案的模板版本')
    await access.must(caseId,'export')
  }
  const layout=ref&&layouts.read(caseId,ref.id,ref.revision)
  if(layout&&layout.text!==input.text)throw invalid('模板文本已变化，请重新选用模板或改为纯文本')
  const generated=layout?{text:layout.text,html:layout.html,layout:{caseId,id:layout.id,revision:layout.revision},template_revision:layout.revision}:(input.template_id&&input.renderedSnapshot===true)?{template_revision:String(input.template_revision||'')}:input.template_id?renderMailTemplate(input.template_id,input.context_snapshot):null
  if(input.html&&!generated&&!input.text?.trim())throw invalid('HTML 邮件需要纯文本备用正文')
  const attachments=[]
  for(const item of input.attachments||[]){
    if(item.id)attachments.push(await attachment(caseId,item))
    else if(!item.base64||item.revision)throw invalid('缺少已确认附件')
    else attachments.push({name:cleanFilename(item.name),content_type:item.content_type||'application/octet-stream',base64:item.base64})
  }
  const draft={from:owner.address,to:input.to,cc:input.cc,bcc:input.bcc,subject:input.subject,text:input.text,message_id:prior?.message_id||'<'+randomUUID()+'@'+owner.address.split('@').at(-1)+'>',date_header:new Date().toUTCString(),references:previous,in_reply_to:previous.at(-1)||'',attachments,reply_to:input.reply_to||'',html:input.html||'',...(generated||{}),template_id:layout?'layout:'+layout.id:input.template_id||'',context_snapshot:input.context_snapshot||{}}
  const parsed=await runLocalWorker(s,{operation:'compose',message:draft},request.signal); ensureOpen(s)
  assertMailbox(s,owner.id,'send'); if(caseId)await access.must(caseId,'export')
  return txImmediate(db,()=>{
    if(prior)checkRevision(getMessage(db,prior.id),input.expectedRevision)
    if(layout){if(existingThread&&getThread(db,existingThread.id).case_id!==caseId)throw invalid('草稿会话已变更');layouts.read(caseId,ref.id,ref.revision)}
    const target=existingThread||getThreadFor(db,owner.id,parsed,caseId),{raw_base64,...content}=parsed,now=Date.now()
    if(layout&&target.case_id!==caseId)throw invalid('模板与草稿会话的案件不一致')
    if(prior)db.prepare("UPDATE case_mail_messages SET subject=?,sender=?,recipients=?,content_json=?,raw_eml=?,draft_json=?,status='draft',revision=revision+1,updated_at=? WHERE id=?").run(parsed.subject,parsed.from,parsed.to,JSON.stringify(content),Buffer.from(raw_base64,'base64'),JSON.stringify(draft),now,id)
    else db.prepare("INSERT INTO case_mail_messages(id,thread_id,account_id,direction,source_type,message_id,subject,sender,recipients,content_json,raw_eml,draft_json,status,business_read,created_at,updated_at) VALUES(?,?,?,'outbound','draft',?,?,?,?,?,?,?,'draft',1,?,?)").run(id,target.id,owner.id,parsed.message_id,parsed.subject,parsed.from,parsed.to,JSON.stringify(content),Buffer.from(raw_base64,'base64'),JSON.stringify(draft),now,now)
    db.prepare('UPDATE case_mail_messages SET html=?,template_id=?,template_revision=?,context_snapshot=?,attachment_revisions=? WHERE id=?').run(draft.html,draft.template_id,String(draft.template_revision||''),JSON.stringify(draft.context_snapshot),JSON.stringify(attachments.map(a=>({id:a.id,revision:a.revision,name:a.name}))),id)
    db.prepare('UPDATE case_mail_threads SET updated_at=? WHERE id=?').run(now,target.id); cases.appendAudit('mail.draft.save',id,{threadId:target.id,caseId:target.case_id,submitted:false})
    return{message:mailDto(db,getMessage(db,id)),thread:getThread(db,target.id)}
  })
}

export async function loadCampaign(s,id){
  const {db,actor,access}=s, row=db.prepare('SELECT * FROM campaigns WHERE id=?').get(id)
  if(!row||row.principal!==actor().principalId)throw invalid('群发批次不存在')
  assertMailbox(s,row.account_id,'send'); if(row.case_id)await access.must(row.case_id,'export')
  const items=db.prepare('SELECT * FROM campaign_recipients WHERE campaign_id=? ORDER BY rowid').all(id).map(r=>{
    if(!r.draft_id)return r
    const m=getMessage(db,r.draft_id),draft=JSON.parse(m.draft_json)
    if(m.account_id!==row.account_id||getThread(db,m.thread_id).case_id!==row.case_id)throw invalid('群发草稿归属已改变')
    return {...r,subject:draft.subject,text:draft.text,attachments:draft.attachments.map(a=>({name:a.name,id:a.id,revision:a.revision}))}
  })
  const counts={}; for(const item of items)counts[item.status]=(counts[item.status]||0)+1
  return {...row,items,counts,dedupe:'联系人 ID 或规范化邮箱地址任一重复即跳过，保留首项'}
}

export async function createCampaign(s,request,q){
  if(!Array.isArray(q.contacts)||!q.contacts.length||q.contacts.length>500)throw invalid('请选取 1 至 500 位联系人')
  const id=uid('campaign'),addresses=new Set(),ids=new Set()
  s.db.prepare('INSERT INTO campaigns VALUES(?,?,?,?,?)').run(id,q.account_id,q.case_id||'',s.actor().principalId,Date.now())
  for(const person of q.contacts){
    request.signal.throwIfAborted()
    const email=String(person.email||'').trim().toLowerCase(),contact=String(person.id||'').trim(),missing=new Set()
    const render=text=>String(text||'').replace(/\{\{\s*([\w]+)\s*\}\}/g,(_,k)=>{if(!Object.hasOwn(person,k)||person[k]==null||person[k]==='')missing.add(k);return person[k]??''})
    const text=render(q.text),subject=render(q.subject)
    let status='ready',reason='',draft=null
    if(!contact||!/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(email)){status='invalid';reason='缺联系人 ID 或单一邮箱地址'}
    else if(ids.has(contact)||addresses.has(email)){status='duplicate';reason='联系人 ID 或邮箱已出现'}
    else if(missing.size){status='invalid';reason='缺字段 '+[...missing].join(', ')}
    else{ids.add(contact);addresses.add(email);assertMailbox(s,q.account_id,'send');draft=(await saveDraft(s,request,{account_id:q.account_id,case_id:q.case_id,subject,text,to:email,cc:'',bcc:'',attachments:person.attachments||[]})).message}
    s.db.prepare('INSERT INTO campaign_recipients VALUES(?,?,?,?,?,?,?,?,?)').run(uid('recipient'),id,contact,email,draft?.id||'',draft?.revision||0,status,reason,'')
  }
  return loadCampaign(s,id)
}
