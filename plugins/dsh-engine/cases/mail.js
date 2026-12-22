/** Business mail belongs to cases; credentials belong only to the host keychain. */
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {delimiter, join} from 'node:path'
import {NamedApiError} from './index.js'
import {communication,manager} from './communication.js'
import {createGraphClient,sendHttpMail,renderMailTemplate,templateList} from './mail-graph.js'
import {mailWorker} from './mail-transport.js'

const invalid=message=>new NamedApiError('invalid_request',message,400)
const failures={graph_unauthorized:'Graph 需要重新登录',graph_partial:'分页未完成，请从游标继续',provider_rejected:'邮件服务未明确接纳邮件',policy_blocked:'当前出站许可未允许联网，邮件操作未继续',tls_required:'远程邮箱须使用TLS或STARTTLS',authentication_failed:'服务器未接受账号认证，请核对密钥链中的密码或授权码',recipients_refused:'服务器拒绝了本次全部收件人',message_rejected:'服务器明确拒绝接纳邮件',tls_failed:'邮箱TLS证书或连接校验失败',connection_timeout:'邮箱连接超时',invalid_address:'邮件地址格式不可读取',invalid_header:'邮件头不能包含换行',mail_too_large:'邮件超过64MiB处理边界，未截断接纳',smtputf8_unavailable:'服务器不支持本次国际化邮件地址',imap_failed:'IMAP操作未完成，请核对认证、文件夹与服务器状态',mail_transport_failed:'邮件传输未完成，请核对服务器后重试'}
const accountStrings=['label','address','smtp_host','smtp_username','smtp_security','imap_host','imap_username','imap_security','mailbox']
const uid=prefix=>prefix+'_'+randomUUID()
const cleanFilename=value=>String(value||'邮件.eml').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')
// P01-W53 随包 OpenSSL root 定位（mail-transport spawn env 白名单不透传环境，经 worker
// 请求 openssl_root 注入）：显式 JUSCITE_OPENSSL_ROOT > JUSCITE_SKILL_ROOTS 同布局
// resources/office-runtime/openssl（桌面打包布局）> 源码检出树相对查找留给 worker 自查。
const opensslRoot=()=>{
  const supplied=process.env.JUSCITE_OPENSSL_ROOT
  if(supplied)return supplied
  for(const root of (process.env.JUSCITE_SKILL_ROOTS||'').split(delimiter).filter(Boolean)){
    const candidate=join(root,'..','office-runtime','openssl')
    if(existsSync(join(candidate,process.platform==='win32'?'openssl.exe':'openssl')))return candidate
  }
  return ''
}

import {mountMailLayouts} from './mail-layout.js'
export function mountMail(ctx,registry,config={},comms=communication(ctx,registry,{config})) {
  const {cases}=registry
  const db=cases.db,jobs=new Map(),workers=new Set(),requests=new Set()
  let closing=false
  db.exec(`CREATE TABLE IF NOT EXISTS case_mail_accounts(id TEXT PRIMARY KEY,label TEXT NOT NULL,address TEXT NOT NULL,
    smtp_host TEXT NOT NULL,smtp_port INTEGER NOT NULL,smtp_username TEXT NOT NULL,smtp_security TEXT NOT NULL,smtp_credential_ref TEXT NOT NULL DEFAULT '',
    imap_host TEXT NOT NULL,imap_port INTEGER NOT NULL,imap_username TEXT NOT NULL,imap_security TEXT NOT NULL,imap_credential_ref TEXT NOT NULL DEFAULT '',
    mailbox TEXT NOT NULL,status TEXT NOT NULL,imap_source_key TEXT NOT NULL DEFAULT '',retired_json TEXT NOT NULL DEFAULT '[]',smtp_verified_at INTEGER,imap_verified_at INTEGER,
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_mail_threads(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,root_message_id TEXT NOT NULL,subject TEXT NOT NULL,
    case_id TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
    UNIQUE(account_id,root_message_id));
    CREATE TABLE IF NOT EXISTS case_mail_messages(id TEXT PRIMARY KEY,thread_id TEXT NOT NULL,account_id TEXT NOT NULL,direction TEXT NOT NULL,source_type TEXT NOT NULL,
    imap_key TEXT NOT NULL DEFAULT '',message_id TEXT NOT NULL,subject TEXT NOT NULL,sender TEXT NOT NULL,recipients TEXT NOT NULL,content_json TEXT NOT NULL,
    raw_eml BLOB NOT NULL,draft_json TEXT NOT NULL DEFAULT '{}',status TEXT NOT NULL,business_read INTEGER NOT NULL,read_at INTEGER,authenticated_at INTEGER,
    accepted_json TEXT NOT NULL DEFAULT '[]',rejected_json TEXT NOT NULL DEFAULT '[]',server_accepted_at INTEGER,
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS case_mail_source_uid ON case_mail_messages(account_id,imap_key) WHERE imap_key<>'';
    CREATE INDEX IF NOT EXISTS case_mail_thread_messages ON case_mail_messages(thread_id,created_at);
    CREATE TABLE IF NOT EXISTS case_mail_watermarks(
      account_id TEXT NOT NULL,source_key TEXT NOT NULL,mailbox TEXT NOT NULL,uidvalidity TEXT NOT NULL,
      last_uid INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(account_id,source_key,mailbox,uidvalidity));
    CREATE TABLE IF NOT EXISTS case_mail_jobs(id TEXT PRIMARY KEY,account_id TEXT NOT NULL,message_id TEXT NOT NULL,operation TEXT NOT NULL,status TEXT NOT NULL,
    error_code TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',payload_attempted INTEGER NOT NULL DEFAULT 0,imported INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_mail_aliases(alias TEXT PRIMARY KEY,case_id TEXT NOT NULL DEFAULT '',session_id TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT '',allowed_participants TEXT NOT NULL DEFAULT '[]',expires_at INTEGER,active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_mail_incoming(id TEXT PRIMARY KEY,session_id TEXT NOT NULL,mail_id TEXT NOT NULL UNIQUE,alias TEXT NOT NULL,
    declared_from TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending',revision_applied INTEGER,created_at INTEGER NOT NULL,
    decided_at INTEGER,decided_by TEXT NOT NULL DEFAULT '')`)
  db.prepare("UPDATE case_mail_messages SET status='unknown',revision=revision+1 WHERE status='sending'").run()
  db.prepare("UPDATE case_mail_jobs SET status='partial',error_code='app_restarted',error='应用重启，前次回执未接纳；已导入邮件保留，发信需核对服务器状态。' WHERE status='running'").run()
  const {actor,recheck,http,attachment,internal}=comms, {access}=registry
  const columns=(table,fields)=>{
    const known=new Set(db.prepare('PRAGMA table_info('+table+')').all().map(f=>f.name))
    for(const [name,value] of Object.entries(fields))if(!known.has(name))
      db.exec('ALTER TABLE '+table+' ADD COLUMN '+name+" TEXT NOT NULL DEFAULT '"+value+"'")
  }
  columns('case_mail_jobs',{scope:''})
  columns('case_mail_accounts',{transport:'smtp',graph_tenant:'',graph_client_id:'',graph_user:'',organization_id:'local'})
  columns('case_mail_messages',{html:'',template_id:'',template_revision:'',context_snapshot:'{}',attachment_revisions:'[]'})
  db.exec("CREATE TABLE IF NOT EXISTS mailbox_acl(account_id TEXT,principal TEXT,group_id TEXT,perm TEXT,granted_by TEXT,revoked_at INTEGER,PRIMARY KEY(account_id,principal,group_id,perm));"+
    "CREATE TABLE IF NOT EXISTS campaigns(id TEXT PRIMARY KEY,account_id TEXT,case_id TEXT,principal TEXT,created_at INTEGER);"+
    "CREATE TABLE IF NOT EXISTS campaign_recipients(id TEXT PRIMARY KEY,campaign_id TEXT,contact_id TEXT,email TEXT,draft_id TEXT,revision INTEGER,status TEXT,reason TEXT,job_id TEXT);"+
    "CREATE TABLE IF NOT EXISTS graph_messages(account_id TEXT,provider_id TEXT,message_id TEXT,PRIMARY KEY(account_id,provider_id))")
  const permitted=(row,permission,who=actor())=>{
    if(!row||row.organization_id!==who.organizationId)return false
    if(who.local)return true
    if(who.admin)return permission!=='manage'||who.stepUp
    return db.prepare("SELECT * FROM mailbox_acl WHERE account_id=? AND revoked_at IS NULL AND (principal=? OR group_id IN (SELECT team_id FROM org_members WHERE principal=? AND left_at IS NULL))")
      .all(row.id,who.principalId,who.principalId).some(g=>(g.perm===permission||g.perm==='manage'||permission==='read')&&(permission!=='manage'||who.stepUp))
  }
  const assertMailbox=(id,permission,who)=>{
    if(!permitted(account(id),permission,who))throw new NamedApiError('mail_forbidden','邮箱不可访问或需要升阶验证',403)
  }
  const canSeeThread=t=>permitted(account(t.account_id),'read')&&(!t.case_id||access.visible(t.case_id))
  const canSeeJob=j=>permitted(account(j.account_id),'read')&&(!j.message_id||canSeeThread(thread(message(j.message_id).thread_id)))
  const checkRequest=async(path,request,input)=>{
    const q=input||Object.fromEntries(new URL(request.url).searchParams)
    if(input&&!/^application\/json\b/i.test(request.headers.get('content-type')||''))throw invalid('请使用 JSON 请求')
    const manage=path.startsWith('/accounts/')||path.startsWith('/aliases')
    const send=path==='/send'||path==='/drafts/save'||path.startsWith('/campaigns')
    const permission=manage?'manage':send?'send':['/receive','/import','/graph/folders'].includes(path)?'receive':'read'
    if((path==='/accounts/save'&&!q.id)||path.startsWith('/aliases'))manager(actor())
    if(['/threads','/jobs','/aliases'].includes(path)&&access.team)
      access.state().visible=await access.visibleCaseIds(actor())
    let owner
    if(path==='/accounts/acl'||path==='/accounts/grant')assertMailbox(q.account_id,'manage')
    else if(path.startsWith('/accounts/')&&q.id)assertMailbox(q.id,permission)
    if(['/drafts/save','/import','/receive','/graph/folders','/campaigns/create'].includes(path)||q.account_id)assertMailbox(q.account_id,permission)
    if(['/thread','/threads/update'].includes(path))owner=thread(q.id)
    if(['/message','/export','/attachment','/send','/messages/read'].includes(path)||path==='/drafts/save'&&q.id)owner=thread(message(q.id).thread_id)
    if(path==='/drafts/save'&&q.thread_id){
      const reply=thread(q.thread_id)
      if(reply.case_id)await access.must(reply.case_id,'export')
      if(reply.account_id!==q.account_id)throw invalid('回复账号不匹配')
    }
    if(path.startsWith('/jobs')&&q.id){
      const item=job(q.id)
      assertMailbox(item.account_id,input?(item.operation==='send'?'send':'receive'):'read')
      if(item.message_id)owner=thread(message(item.message_id).thread_id)
    }
    if(owner){
      assertMailbox(owner.account_id,path==='/threads/update'?'manage':permission)
      if(owner.case_id)await access.must(owner.case_id,send||['/attachment','/export'].includes(path)?'export':path==='/threads/update'?'manage':'view')
    }
    if(q.case_id)await access.must(q.case_id,send?'export':path==='/threads/update'?'manage':'edit')
    if(path==='/aliases/save'&&access.team){
      const old=db.prepare('SELECT case_id FROM case_mail_aliases WHERE alias=?').get(String(q.alias||'').trim().toLowerCase())
      if(old?.case_id)await access.must(old.case_id,'manage')
    }
    if(q.caseId)await access.must(q.caseId)
  }
  const receiveGraph=async(current,client,gate,options,onMessage)=>{
    const folder=current.mailbox||'inbox'
    const page=await client.listMessages(folder,{cursor:options.cursor,limit:options.limit,onPage:async rows=>{
      for(const item of rows){
        if(!item.id)throw invalid('Graph 邮件缺少来源标识')
        if(db.prepare('SELECT 1 FROM graph_messages WHERE account_id=? AND provider_id=?').get(current.id,item.id))continue
        const raw=await client.readRaw(item.id)
        const parsed=await local({operation:'parse',raw_base64:raw.toString('base64')},options.signal)
        await gate()
        const result=importMessage(current.id,parsed,{source:'graph',sourceKey:'graph:'+item.id,authenticatedAt:Date.now(),
          sourceAccount:{address:current.address,provider:'graph',providerId:item.id,mailbox:folder}})
        db.prepare('INSERT OR IGNORE INTO graph_messages VALUES(?,?,?)').run(current.id,item.id,result.message.id)
        if(result.created)onMessage()
      }
    }})
    return page
  }
  columns('case_mail_jobs',{cursor:''})
  const ensureOpen=()=>{if(closing)throw new NamedApiError('mail_closing','邮件服务正在退出，未继续操作',503)}
  const transaction=write=>{db.exec('BEGIN IMMEDIATE');try{const value=write();db.exec('COMMIT');return value}catch(error){db.exec('ROLLBACK');throw error}}
  const account=id=>{const row=db.prepare('SELECT * FROM case_mail_accounts WHERE id=?').get(String(id??''));if(!row)throw new NamedApiError('not_found','邮箱账号不存在',404);return row}
  const accountDto=row=>{const {smtp_credential_ref,imap_credential_ref,retired_json,...value}=row;return{...value,smtp_password_configured:!!smtp_credential_ref,imap_password_configured:!!imap_credential_ref,credential_cleanup_pending:JSON.parse(retired_json).length}}
  const thread=id=>{const row=db.prepare('SELECT * FROM case_mail_threads WHERE id=?').get(String(id??''));if(!row)throw new NamedApiError('not_found','邮件线程不存在',404);return row}
  const message=id=>{const row=db.prepare('SELECT * FROM case_mail_messages WHERE id=?').get(String(id??''));if(!row)throw new NamedApiError('not_found','邮件不存在',404);return row}
  const job=id=>{const row=db.prepare('SELECT * FROM case_mail_jobs WHERE id=?').get(String(id??''));if(!row)throw new NamedApiError('not_found','邮件任务不存在',404);return row}
  const mailDto=row=>{const {raw_eml,content_json,draft_json,accepted_json,rejected_json,...value}=row,owner=thread(row.thread_id);return{...value,caseId:owner.case_id,archived:!!owner.archived,content:JSON.parse(content_json),draft:row.direction==='outbound'?JSON.parse(draft_json):undefined,accepted:JSON.parse(accepted_json),rejected:JSON.parse(rejected_json),bytes:raw_eml.byteLength}}
  const requireCase=id=>{if(id&&!cases.get(id))throw invalid('关联案件不存在');return id||''}
  const revision=(row,expected)=>{if(!Number.isSafeInteger(expected)||expected<1)throw invalid('编辑须携带expectedRevision版本号');if(row.revision!==expected)throw new NamedApiError('revision_conflict','记录已被另一窗口修改，请刷新核对',409)}
  const checkScope=(owner,query)=>{const caseId=query.get('caseId');if(caseId!==null&&owner.case_id!==caseId)throw new NamedApiError('not_found','邮件不属于当前案件范围',404)}
  const secret=async(op,key,value)=>{try{return await ctx.keychain[op](key,...(value===undefined?[]:[value]))}catch{throw new NamedApiError('mail_keychain_unavailable','密钥链未完成操作，请解锁桌面密钥链后重试；密码不会退存到案件库',503)}}
  const cleanup=async id=>{
    const before=account(id),removed=[],failedRefs=[]
    for(const key of JSON.parse(before.retired_json))try{await secret('delete',key);removed.push(key)}catch{failedRefs.push(key)}
    ensureOpen()
    const current=account(id),retired=JSON.parse(current.retired_json).filter(key=>!removed.includes(key))
    db.prepare('UPDATE case_mail_accounts SET retired_json=? WHERE id=?').run(JSON.stringify(retired),id)
    return{account:accountDto(account(id)),...(retired.length||failedRefs.length?{partial:{credentials:'账号设置已保存，旧密码清理尚未确认；可重试清理，旧密码不参与新任务。'}}:{})}
  }
  const local=async(input,signal)=>{
    ensureOpen();const worker=mailWorker(ctx,config,{...input,openssl_root:opensslRoot()},{signal});workers.add(worker)
    try{const value=await worker.completion;ensureOpen();if(!value.ok)throw invalid(failures[value.code]||'邮件材料无法处理');return value.result}finally{await worker.exited;workers.delete(worker)}
  }
  const getThreadFor=(accountId,mail,caseId='')=>{
    const refs=[...(mail.references||[]),...(mail.in_reply_to||[])].filter(value=>/^<[^<>\s]+>$/.test(value)),root=refs[0]||mail.message_id||uid('unidentified')
    let owner
    if(refs.length){const placeholders=refs.map(()=>'?').join(',');const existing=db.prepare(`SELECT thread_id FROM case_mail_messages WHERE account_id=? AND message_id IN (${placeholders}) ORDER BY created_at LIMIT 1`).get(accountId,...refs);if(existing)owner=thread(existing.thread_id)}
    owner??=db.prepare('SELECT * FROM case_mail_threads WHERE account_id=? AND root_message_id=?').get(accountId,root)
    if(!owner){const id=uid('mailthread'),now=Date.now();db.prepare('INSERT INTO case_mail_threads(id,account_id,root_message_id,subject,case_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(id,accountId,root,mail.subject||'未命名邮件',caseId,now,now);owner=thread(id)}
    return owner
  }
  const headerAddresses=value=>[...String(value||'').matchAll(/[^\s<>,;"]+@[^\s<>,;"]+/g)].map(match=>match[0].toLowerCase())
  // P01-W53 短码会话路由：入库事务完成后再登记路由标记（入库失败不推进路由）。
  // 按 To/CC 原顺序解析收件短码（IMAP/手工导入均无 SMTP envelope 可读，信头顺序即回退序）；
  // 命中且未过期、发件人在允许名单才追加 incoming_mail 事件——只标声明来源，不认证真人；
  // 幂等键 mail_message_id：同一邮件重复投递只推进一次；每封邮件只挂第一个命中短码的会话。
  const routeIncoming=(accountId,mail,mailId)=>transaction(()=>{
    if(db.prepare('SELECT 1 AS hit FROM case_mail_incoming WHERE mail_id=?').get(mailId))return null
    const messageId=String(mail.message_id||'')
    if(messageId&&db.prepare('SELECT 1 AS hit FROM case_mail_incoming i JOIN case_mail_messages m ON m.id=i.mail_id WHERE m.message_id=?').get(messageId))return null
    const sender=headerAddresses(mail.from)[0]||'',now=Date.now()
    for(const address of [...headerAddresses(mail.to),...headerAddresses(mail.cc)]){
      const row=db.prepare('SELECT * FROM case_mail_aliases WHERE alias=?').get(address.split('@')[0])
      if(!row||!row.active||row.expires_at!==null&&row.expires_at<=now)continue
      const allowed=JSON.parse(row.allowed_participants||'[]').map(value=>String(value).toLowerCase())
      if(!allowed.includes(sender))continue
      const id=uid('incoming')
      db.prepare('INSERT INTO case_mail_incoming(id,session_id,mail_id,alias,declared_from,status,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(id,row.session_id,mailId,row.alias,sender,'pending',now)
      cases.appendAudit('mail.incoming.routed',mailId,{alias:row.alias,session:row.session_id,declaredFrom:sender,accountId,identityBasis:'declared_sender_unverified'})
      return id
    }
    return null
  })
  const importMessage=(accountId,mail,{source,sourceKey='',authenticatedAt=null,caseId='',sourceAccount,imapSource}={})=>{
    const outcome=transaction(()=>{
      const advance=()=>{
        if(!imapSource)return
        db.prepare(`INSERT INTO case_mail_watermarks VALUES(?,?,?,?,?,?)
          ON CONFLICT(account_id,source_key,mailbox,uidvalidity) DO UPDATE SET
          last_uid=MAX(last_uid,excluded.last_uid),updated_at=excluded.updated_at`)
          .run(accountId,imapSource,sourceAccount.mailbox,sourceAccount.uidvalidity,Number(sourceAccount.uid),Date.now())
      }
      if(sourceKey){
        const prior=db.prepare('SELECT * FROM case_mail_messages WHERE account_id=? AND imap_key=?').get(accountId,sourceKey)
        if(prior){advance();return{message:mailDto(prior),created:false}}
      }
      const owner=getThreadFor(accountId,mail,caseId),id=uid('mail'),now=Date.now(),{raw_base64,...content}=mail
      if(source==='manual_eml'&&owner.case_id!==caseId)throw invalid('原件线程与所选案件不符')
      if(sourceAccount)content.source_account=sourceAccount
      db.prepare(`INSERT INTO case_mail_messages(id,thread_id,account_id,direction,source_type,imap_key,message_id,subject,sender,recipients,content_json,raw_eml,status,business_read,authenticated_at,created_at,updated_at)
        VALUES(?,?,?,'inbound',?,?,?,?,?,?,?,?,'received',0,?,?,?)`).run(id,owner.id,accountId,source,sourceKey,mail.message_id||'',mail.subject||'',mail.from||'',mail.to||'',JSON.stringify(content),Buffer.from(raw_base64,'base64'),authenticatedAt,now,now)
      db.prepare('UPDATE case_mail_threads SET updated_at=? WHERE id=?').run(now,owner.id)
      advance()
      cases.appendAudit('mail.import',id,{source,accountId,caseId:owner.case_id,authenticatedMailbox:!!authenticatedAt})
      return{message:mailDto(message(id)),created:true}
    })
    if(outcome.created)routeIncoming(accountId,mail,outcome.message.id)
    return outcome
  }
  const start=(operation,accountId,messageId='',options={})=>{
    const who=actor(),permission=operation==='send'?'send':operation==='receive'?'receive':'manage'
    assertMailbox(accountId,permission)
    ensureOpen();const current=account(accountId),channel=operation==='send'||operation==='smtp_verify'?'smtp':'imap'
    const api=current.transport==='graph'||channel==='smtp'&&current.transport!=='smtp'
    if(api&&operation.endsWith('_verify'))throw invalid('此通道请使用文件夹查询或确认发送验证，不能按 SMTP/IMAP 验证')
    if(current.status!=='active'||!api&&!current[channel+'_host'])throw invalid('此邮箱通道未启用或尚未配置')
    if([...jobs.values()].some(value=>value.accountId===accountId))throw new NamedApiError('mail_account_busy','该邮箱已有收发任务，请等待或先取消',409)
    let source
    if(operation==='send'){
      source=message(messageId)
      if(JSON.parse(source.draft_json).from!==current.address)throw invalid('发件身份已改变，请重新核对草稿')
      if(source.account_id!==accountId||!['draft','failed','partially_sent'].includes(source.status))throw invalid(source.status==='unknown'?'原邮件接纳状态未知，不自动重试；请先核对服务器，可另存新草稿。':'邮件正在发送或已经接纳，不能重复提交')
    }
    const id=uid('mailjob'),now=Date.now(),controller=new AbortController(),control={accountId,who,controller,worker:null,promise:null,cancelled:false}
    transaction(()=>{db.prepare("INSERT INTO case_mail_jobs(id,account_id,message_id,operation,status,created_at,updated_at) VALUES(?,?,?,?,'running',?,?)").run(id,accountId,messageId,operation,now,now);if(source)db.prepare("UPDATE case_mail_messages SET status='sending',revision=revision+1,updated_at=? WHERE id=?").run(now,messageId)})
    jobs.set(id,control)
    control.promise=(async()=>{
      let response,errorCode='',error='',authenticatedAt=null
      try{
        if(typeof ctx.connection.assertOutbound!=='function')throw new Error('outbound_unavailable')
        const caseId=source&&thread(source.thread_id).case_id
        const gate=async()=>{
          await recheck(who,caseId,'export',controller.signal)
          controller.signal.throwIfAborted()
          assertMailbox(accountId,permission,who)
          if(account(accountId).revision!==current.revision)throw invalid('邮箱配置已改变')
        }
        await gate()
        if(!api)await ctx.connection.assertOutbound(current[channel+'_host'])
        const reference=current[(api?'smtp':channel)+'_credential_ref']
        if(!reference)throw new NamedApiError('credential_missing','此通道尚未保存密码或授权码',400)
        const password=await secret('get',reference)
        if(typeof password!=='string'||!password)throw new NamedApiError('credential_missing','此账号的密钥链密码缺失，请重新设置并验证',503)
        ensureOpen();if(control.cancelled)throw new NamedApiError('mail_cancelled','邮件操作已取消',409)
        const input={operation,account:Object.fromEntries(['smtp_host','smtp_port','smtp_username','smtp_security','imap_host','imap_port','imap_username','imap_security','mailbox'].map(key=>[key,current[key]])),password,openssl_root:opensslRoot()}
        if(operation==='receive'&&!api){
          const wm=db.prepare(`SELECT uidvalidity,last_uid FROM case_mail_watermarks
            WHERE account_id=? AND source_key=? AND mailbox=? ORDER BY updated_at DESC,rowid DESC LIMIT 1`)
            .get(accountId,current.imap_source_key,current.mailbox)
          const sinceDate=new Date(Math.max(current.created_at,Date.now()-90*86400000)).toISOString().slice(0,10)
          input.watermark={uidvalidity:wm?.uidvalidity??'',sinceUid:wm?.last_uid??0,sinceDate}
        }
        if(source){const content=JSON.parse(source.content_json),rejected=JSON.parse(source.rejected_json);input.message={...content,raw_base64:Buffer.from(source.raw_eml).toString('base64'),...(source.status==='partially_sent'?{recipients:rejected.map(item=>item.address)}:{})}}
        const attempt=()=>db.prepare('UPDATE case_mail_jobs SET payload_attempted=1,updated_at=? WHERE id=?').run(Date.now(),id)
        if(api){
          const outbound=async(url,{attempt:payload,...init})=>{
            await gate()
            return http(url,{...init,signal:controller.signal},payload?attempt:undefined)
          }
          if(source){
            const draft=JSON.parse(source.draft_json)
            if(!input.message.address_lists)throw invalid('请重新保存草稿以确认收件地址')
            response=await sendHttpMail(current,password,draft,input.message.address_lists,outbound)
          }else{
            const page=await receiveGraph(current,createGraphClient(current,password,outbound),gate,{...options,signal:controller.signal},()=>{
              db.prepare('UPDATE case_mail_jobs SET imported=imported+1 WHERE id=?').run(id)
            })
            db.prepare('UPDATE case_mail_jobs SET cursor=? WHERE id=?').run(page.cursor||'',id)
            response=page.partial?{ok:false,code:page.code||'graph_partial'}:{ok:true,result:{}}
            if(page.error)error=page.error
          }
        }else{
        const guarded={connection:{assertOutbound:async domain=>{await gate();await ctx.connection.assertOutbound(domain)}}}
        control.worker=mailWorker(guarded,config,input,{signal:controller.signal,onEvent:frame=>{
          if(closing)return
          if(frame.event===channel+'_authenticated'){authenticatedAt=Date.now();db.prepare(`UPDATE case_mail_accounts SET ${channel}_verified_at=? WHERE id=?`).run(authenticatedAt,accountId)}
          else if(frame.event==='smtp_payload_attempt')db.prepare('UPDATE case_mail_jobs SET payload_attempted=1,updated_at=? WHERE id=?').run(Date.now(),id)
          else if(frame.event==='scope')db.prepare('UPDATE case_mail_jobs SET scope=? WHERE id=?').run(frame.scope,id)
          else if(frame.event==='received'){
            controller.signal.throwIfAborted()
            assertMailbox(accountId,permission,who)
            if(!authenticatedAt)throw new Error('mail import has no authenticated mailbox')
            const imported=importMessage(accountId,frame.message,{source:'imap',imapSource:current.imap_source_key,sourceKey:current.imap_source_key+':'+frame.mailbox+':'+frame.uidvalidity+':'+frame.uid,authenticatedAt,sourceAccount:{address:current.address,host:current.imap_host,username:current.imap_username,mailbox:frame.mailbox,uid:frame.uid,uidvalidity:frame.uidvalidity,authenticatedAt}})
            if(imported.created)db.prepare('UPDATE case_mail_jobs SET imported=imported+1,updated_at=? WHERE id=?').run(Date.now(),id)
          }
        }})
        workers.add(control.worker);response=await control.worker.completion
        }
        if(!response.ok){errorCode=response.code;error=error||failures[errorCode]||'邮件服务未完成操作'}
      }catch(failure){errorCode=control.cancelled?'mail_cancelled':failure.code||'outbound_permission_unavailable';error=control.cancelled?'邮件操作已取消':failure instanceof NamedApiError?failure.message:errorCode==='policy_blocked'?failures.policy_blocked:'出站许可或邮件通道不可用，未确认操作完成'}
      finally{if(control.worker){await control.worker.exited;workers.delete(control.worker)}}
      if(closing){jobs.delete(id);return}
      if(control.cancelled&&job(id).payload_attempted){response=null;errorCode='mail_cancelled';error='授权已撤销或发送取消'}
      const state=job(id),finished=Date.now()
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
      if(source){
        const sent=message(messageId)
        db.prepare('UPDATE campaign_recipients SET status=?,revision=?,reason=? WHERE draft_id=?').run(sent.status,sent.revision,error,messageId)
      }
      jobs.delete(id)
    })()
    return{job:job(id)}
  }
  const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/mail'+path,methods,requestBody:'buffered',fetch(request){
    const action=(async()=>{try{ensureOpen();let input;if(request.method==='POST'){try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}if(!input||typeof input!=='object'||Array.isArray(input))throw invalid('请提供邮件操作对象')}if(request.headers.get('sec-fetch-site')==='cross-site'||(request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin))throw invalid('请求来源无效')
      const data=await access.asActor(request.signal,async()=>{
        await checkRequest(path,request,input)
        return handler(request,input)
      })
      return Response.json({ok:true,...data},{headers:{'cache-control':'no-store'}})}catch(error){return Response.json({ok:false,code:error.code||'internal_error',message:error instanceof NamedApiError?error.message:'邮件操作未完成，未确认业务成功'},{status:error.status||500})}})()
    requests.add(action);action.finally(()=>requests.delete(action));return action
  }}))
  route('/accounts',['GET','HEAD'],()=>({accounts:db.prepare('SELECT * FROM case_mail_accounts ORDER BY created_at,id').all().filter(row=>permitted(row,'read')).map(accountDto),credential_backend:'host-keychain',transport:'SMTP/IMAP, Graph, Mailgun, SendGrid',sender_identity:'UNVERIFIED'}))
  route('/accounts/save',['POST'],async(_,input)=>{
    const transport=input.transport||'smtp'
    if(!['smtp','graph','mailgun','sendgrid'].includes(transport))throw invalid('未知邮件后端')
    const value={transport,organization_id:actor().organizationId}
    for(const key of ['graph_tenant','graph_client_id','graph_user'])value[key]=String(input[key]||'').trim()
    if(transport==='graph'&&(!/^[a-z0-9.-]+$/i.test(value.graph_tenant)||!value.graph_client_id||!value.graph_user))throw invalid('请填写 Graph 租户、应用 ID 和用户')
    for(const field of accountStrings){if(typeof input[field]!=='string')throw invalid('请填写完整邮箱配置：'+field);value[field]=input[field].trim()}
    if(!value.label||!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+$/.test(value.address)||transport==='smtp'&&!value.smtp_host&&!value.imap_host)throw invalid('请填写邮箱名称、邮箱地址及至少一个服务通道')
    for(const channel of ['smtp','imap']){
      if(!['tls','starttls','plain'].includes(value[channel+'_security']))throw invalid('邮箱加密方式无效')
      const host=value[channel+'_host'];if(host&&!/^[A-Za-z0-9._:-]+$/.test(host))throw invalid('邮箱服务器须为纯域名或IP，不含URL、路径或凭据')
      if(host&&value[channel+'_security']==='plain'&&!['127.0.0.1','::1','localhost'].includes(host))throw invalid('远程邮箱必须使用TLS或STARTTLS')
      if(!Number.isSafeInteger(input[channel+'_port'])||input[channel+'_port']<1||input[channel+'_port']>65535)throw invalid('邮箱端口须为1至65535的整数')
      value[channel+'_port']=input[channel+'_port']
      if(host&&!value[channel+'_username'])throw invalid('请填写对应通道的登录账号')
      if(input[channel+'_password']!==undefined&&typeof input[channel+'_password']!=='string')throw invalid('邮箱密码须为文本')
    }
    const prior=input.id?account(input.id):null,id=prior?.id||uid('mailacct'),now=Date.now(),fresh=[]
    if(prior){
      revision(prior,input.expectedRevision)
      if(prior.smtp_credential_ref&&!input.smtp_password&&['transport','smtp_host','graph_tenant','graph_client_id','graph_user','address'].some(k=>value[k]!==prior[k]))throw invalid('切换服务目标必须重新提供凭据')
      if(prior.imap_credential_ref&&!input.imap_password&&value.imap_host!==prior.imap_host)throw invalid('切换收信服务器必须重新提供凭据')
    }
    if([...jobs.values()].some(job=>job.accountId===id))throw new NamedApiError('mail_account_busy','请先等待或取消此邮箱的收发任务再修改配置',409)
    const retired=JSON.parse(prior?.retired_json||'[]')
    try{for(const channel of ['smtp','imap']){
      let key=prior?.[channel+'_credential_ref']||''
      if(input[channel+'_password']){const next='mail.'+id+'.'+channel+'.'+randomUUID();await secret('set',next,input[channel+'_password']);fresh.push(next);if(key)retired.push(key);key=next}
      value[channel+'_credential_ref']=key
    }
      ensureOpen()
      if(input.status!==undefined&&!['active','disabled'].includes(input.status))throw invalid('邮箱状态无效')
      const smtpChanged=!prior||['smtp_host','smtp_port','smtp_username','smtp_security','address'].some(key=>value[key]!==prior[key])||!!input.smtp_password
      const imapSourceChanged=!prior||['imap_host','imap_port','imap_username','imap_security','mailbox','address'].some(key=>value[key]!==prior[key])
      Object.assign(value,{status:input.status==='disabled'?'disabled':'active',imap_source_key:imapSourceChanged?uid('mailbox'):prior.imap_source_key,retired_json:JSON.stringify([...new Set(retired)]),smtp_verified_at:smtpChanged?null:prior.smtp_verified_at,imap_verified_at:imapSourceChanged||input.imap_password?null:prior.imap_verified_at})
      transaction(()=>{
        if(prior){revision(account(id),input.expectedRevision);db.prepare(`UPDATE case_mail_accounts SET ${Object.keys(value).map(key=>key+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value),now,id)}
        else db.prepare(`INSERT INTO case_mail_accounts(id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length+3).fill('?').join(',')})`).run(id,...Object.values(value),now,now)
        cases.appendAudit('mail.account.save',id,{configuredSMTP:!!value.smtp_host,configuredIMAP:!!value.imap_host,status:value.status})
      })
    }catch(error){for(const key of fresh)await secret('delete',key);throw error}
    return cleanup(id)
  })
  route('/accounts/clean-credentials',['POST'],(_,input)=>cleanup(account(input.id).id))
  route('/accounts/disable',['POST'],async(_,input)=>{
    const row=account(input.id);revision(row,input.expectedRevision)
    if([...jobs.values()].some(job=>job.accountId===row.id))throw new NamedApiError('mail_account_busy','请先取消此邮箱的收发任务',409)
    const retired=[...JSON.parse(row.retired_json),row.smtp_credential_ref,row.imap_credential_ref].filter(Boolean)
    db.prepare("UPDATE case_mail_accounts SET status='disabled',smtp_credential_ref='',imap_credential_ref='',retired_json=?,revision=revision+1,updated_at=? WHERE id=?").run(JSON.stringify([...new Set(retired)]),Date.now(),row.id)
    cases.appendAudit('mail.account.disable',row.id,{historicalMailRetained:true});return cleanup(row.id)
  })
  route('/accounts/verify',['POST'],(_,input)=>{if(!['smtp','imap'].includes(input.channel))throw invalid('请选择SMTP或IMAP通道');return start(input.channel+'_verify',input.id)})
  route('/receive',['POST'],(_,input)=>start('receive',input.account_id,'',input))
  route('/threads',['GET','HEAD'],request=>{
    const q=new URL(request.url).searchParams,caseId=q.get('caseId'),accountId=q.get('account_id'),search=(q.get('q')||'').toLocaleLowerCase(),archive=q.get('archive')||'active'
    if(caseId)requireCase(caseId);if(accountId)account(accountId);if(!['active','archived','all'].includes(archive))throw invalid('邮件归档筛选无效')
    const records=db.prepare('SELECT * FROM case_mail_threads ORDER BY updated_at DESC,id').all().filter(row=>canSeeThread(row)&&(caseId===null||row.case_id===caseId)&&(!accountId||row.account_id===accountId)&&(archive==='all'||!!row.archived===(archive==='archived'))).map(row=>{
      const values=db.prepare('SELECT * FROM case_mail_messages WHERE thread_id=? ORDER BY created_at,id').all(row.id)
      return{...row,messages:values.length,unread:values.filter(value=>!value.business_read).length,last:values.length?mailDto(values.at(-1)):null,searchMatch:!search||[row.subject,...values.flatMap(value=>[value.subject,value.sender,value.recipients,JSON.parse(value.content_json).text])].some(value=>String(value||'').toLocaleLowerCase().includes(search))}
    }).filter(row=>row.searchMatch)
    return{threads:records,count:records.length}
  })
  route('/thread',['GET','HEAD'],request=>{const q=new URL(request.url).searchParams,owner=thread(q.get('id'));checkScope(owner,q);return{thread:owner,messages:db.prepare('SELECT * FROM case_mail_messages WHERE thread_id=? ORDER BY created_at,id').all(owner.id).map(mailDto)}})
  route('/threads/update',['POST'],(_,input)=>{
    const row=thread(input.id);revision(row,input.expectedRevision)
    if(input.case_id!==undefined&&typeof input.case_id!=='string'||input.archived!==undefined&&typeof input.archived!=='boolean')throw invalid('案件关联或归档参数无效')
    const caseId=input.case_id===undefined?row.case_id:requireCase(input.case_id),archived=input.archived===undefined?row.archived:Number(input.archived)
    if(caseId!==row.case_id&&db.prepare("SELECT 1 FROM case_mail_messages WHERE thread_id=? AND template_id LIKE 'layout:%' LIMIT 1").get(row.id))throw invalid('此会话已引用案内模板，不能更改归属案件')
    db.prepare('UPDATE case_mail_threads SET case_id=?,archived=?,revision=revision+1,updated_at=? WHERE id=?').run(caseId,archived,Date.now(),row.id)
    cases.appendAudit('mail.thread.update',row.id,{caseId,archived:!!archived});return{thread:thread(row.id)}
  })
  route('/message',['GET','HEAD'],request=>{const q=new URL(request.url).searchParams,row=message(q.get('id')),owner=thread(row.thread_id);checkScope(owner,q);return{message:mailDto(row),thread:owner}})
  route('/messages/read',['POST'],(_,input)=>{const row=message(input.id);revision(row,input.expectedRevision);if(typeof input.read!=='boolean')throw invalid('业务已读须为布尔值');db.prepare('UPDATE case_mail_messages SET business_read=?,read_at=?,revision=revision+1,updated_at=? WHERE id=?').run(Number(input.read),input.read?Date.now():null,Date.now(),row.id);cases.appendAudit('mail.business-read',row.id,{read:input.read});return{message:mailDto(message(row.id))}})
  const aliasDto=row=>{const{allowed_participants,...value}=row;return{...value,allowedParticipants:JSON.parse(allowed_participants||'[]'),active:!!row.active}}
  // P01-W53 短码地址管理面：生成/更新/停用（active:false）一个面；确认/驳回消费面在 interviews（mountInterviews 挂 /mail/inbox*）。
  route('/aliases',['GET','HEAD'],()=>({aliases:db.prepare('SELECT * FROM case_mail_aliases ORDER BY created_at,alias').all().filter(a=>!a.case_id||access.visible(a.case_id)).map(aliasDto)}))
  route('/aliases/save',['POST'],(_,input)=>{
    const alias=String(input.alias||'').trim().toLowerCase()
    if(!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(alias))throw invalid('短码须为2-64位字母数字（可含点、横线、下划线），不带@与域名')
    const sessionId=String(input.session_id||'').trim()
    if(!sessionId)throw invalid('短码须绑定问卷会话 session_id')
    const caseId=String(input.case_id||'');if(caseId)requireCase(caseId)
    const participants=[...new Set((Array.isArray(input.allowed_participants)?input.allowed_participants:[]).map(value=>String(value).trim().toLowerCase()).filter(value=>/^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(value)))]
    if(!participants.length)throw invalid('允许名单须为至少一个邮箱地址；空名单不成草稿')
    let expiresAt=null
    if(input.expires_at!==undefined&&input.expires_at!==null&&input.expires_at!==''){if(!Number.isSafeInteger(Number(input.expires_at)))throw invalid('过期时间须为毫秒时间戳或留空');expiresAt=Number(input.expires_at)}
    const active=input.active===undefined?true:!!input.active,prior=db.prepare('SELECT * FROM case_mail_aliases WHERE alias=?').get(alias),now=Date.now()
    transaction(()=>{
      if(prior)db.prepare('UPDATE case_mail_aliases SET case_id=?,session_id=?,purpose=?,allowed_participants=?,expires_at=?,active=?,updated_at=? WHERE alias=?').run(caseId,sessionId,String(input.purpose||'').trim(),JSON.stringify(participants),expiresAt,active?1:0,now,alias)
      else db.prepare('INSERT INTO case_mail_aliases(alias,case_id,session_id,purpose,allowed_participants,expires_at,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(alias,caseId,sessionId,String(input.purpose||'').trim(),JSON.stringify(participants),expiresAt,active?1:0,now,now)
      cases.appendAudit('mail.alias.save',alias,{session:sessionId,active,participants:participants.length,caseId})
    })
    return{alias:aliasDto(db.prepare('SELECT * FROM case_mail_aliases WHERE alias=?').get(alias))}
  })
  route('/import',['POST'],async(request,input)=>{account(input.account_id);requireCase(input.case_id);if(typeof input.raw_base64!=='string'||!input.raw_base64)throw invalid('请选择完整EML邮件原件');const parsed=await local({operation:'parse',raw_base64:input.raw_base64},request.signal);return importMessage(input.account_id,parsed,{source:'manual_eml',caseId:input.case_id||''})})
  route('/export',['GET','HEAD'],request=>{const row=message(new URL(request.url).searchParams.get('id'));return{filename:cleanFilename((row.subject||row.id)+'.eml'),base64:Buffer.from(row.raw_eml).toString('base64'),contentType:'message/rfc822',bytes:row.raw_eml.byteLength}})
  route('/attachment',['GET','HEAD'],async request=>{const q=new URL(request.url).searchParams,row=message(q.get('id')),index=Number(q.get('index'));if(!Number.isSafeInteger(index)||index<0||index>=JSON.parse(row.content_json).attachments.length)throw invalid('附件序号无效');const result=await local({operation:'attachment',raw_base64:Buffer.from(row.raw_eml).toString('base64'),index},request.signal);return{...result,filename:cleanFilename(result.name),contentType:result.content_type}})
  const layouts=mountMailLayouts(comms,NamedApiError)
  route('/builder/templates',['POST'],(request,q)=>layouts.dispatch(q,actor(),request.signal))
  const saveDraft=async(request,input)=>{
    const owner=account(input.account_id);if(owner.status!=='active')throw invalid('邮箱已停用');const prior=input.id?message(input.id):null
    if(prior&&db.prepare('SELECT 1 FROM campaign_recipients WHERE draft_id=?').get(prior.id))throw invalid('群发草稿已固定')
    if(prior){revision(prior,input.expectedRevision);if(prior.account_id!==owner.id||!['draft','failed'].includes(prior.status))throw invalid('只有本邮箱尚未接纳的草稿可编辑')}
    for(const key of ['to','cc','bcc','subject','text'])if(typeof input[key]!=='string')throw invalid('请填写邮件字段：'+key)
    const existingThread=input.thread_id?thread(input.thread_id):prior?thread(prior.thread_id):null
    if(existingThread&&existingThread.account_id!==owner.id)throw invalid('不能把另一邮箱的线程当作本账号回复')
    const caseId=requireCase(input.case_id||''),id=prior?.id||uid('mail'),previous=existingThread?db.prepare('SELECT message_id FROM case_mail_messages WHERE thread_id=? ORDER BY created_at,id').all(existingThread.id).map(row=>row.message_id).filter(value=>/^<[^<>\s]+>$/.test(value)):[]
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
    for(const ref of input.attachments||[]){
      if(ref.id)attachments.push(await attachment(caseId,ref))
      else if(!ref.base64||ref.revision)throw invalid('缺少已确认附件')
      else attachments.push({name:cleanFilename(ref.name),content_type:ref.content_type||'application/octet-stream',base64:ref.base64})
    }
    const draft={from:owner.address,to:input.to,cc:input.cc,bcc:input.bcc,subject:input.subject,text:input.text,message_id:prior?.message_id||'<'+randomUUID()+'@'+owner.address.split('@').at(-1)+'>',date_header:new Date().toUTCString(),references:previous,in_reply_to:previous.at(-1)||'',attachments,reply_to:input.reply_to||'',html:input.html||'',...(generated||{}),
      template_id:layout?'layout:'+layout.id:input.template_id||'',context_snapshot:input.context_snapshot||{}}
    const parsed=await local({operation:'compose',message:draft},request.signal);ensureOpen()
    assertMailbox(owner.id,'send')
    if(caseId)await access.must(caseId,'export')
    return transaction(()=>{
      if(prior)revision(message(prior.id),input.expectedRevision)
      if(layout){
        if(existingThread&&thread(existingThread.id).case_id!==caseId)throw invalid('草稿会话已变更')
        layouts.read(caseId,ref.id,ref.revision)
      }
      const target=existingThread||getThreadFor(owner.id,parsed,caseId),{raw_base64,...content}=parsed,now=Date.now()
      if(layout&&target.case_id!==caseId)throw invalid('模板与草稿会话的案件不一致')
      if(prior)db.prepare("UPDATE case_mail_messages SET subject=?,sender=?,recipients=?,content_json=?,raw_eml=?,draft_json=?,status='draft',revision=revision+1,updated_at=? WHERE id=?").run(parsed.subject,parsed.from,parsed.to,JSON.stringify(content),Buffer.from(raw_base64,'base64'),JSON.stringify(draft),now,id)
      else db.prepare("INSERT INTO case_mail_messages(id,thread_id,account_id,direction,source_type,message_id,subject,sender,recipients,content_json,raw_eml,draft_json,status,business_read,created_at,updated_at) VALUES(?,?,?,'outbound','draft',?,?,?,?,?,?,?,'draft',1,?,?)").run(id,target.id,owner.id,parsed.message_id,parsed.subject,parsed.from,parsed.to,JSON.stringify(content),Buffer.from(raw_base64,'base64'),JSON.stringify(draft),now,now)
      db.prepare('UPDATE case_mail_messages SET html=?,template_id=?,template_revision=?,context_snapshot=?,attachment_revisions=? WHERE id=?')
        .run(draft.html,draft.template_id,String(draft.template_revision||''),JSON.stringify(draft.context_snapshot),JSON.stringify(attachments.map(a=>({id:a.id,revision:a.revision,name:a.name}))),id)
      db.prepare('UPDATE case_mail_threads SET updated_at=? WHERE id=?').run(now,target.id);cases.appendAudit('mail.draft.save',id,{threadId:target.id,caseId:target.case_id,submitted:false});return{message:mailDto(message(id)),thread:thread(target.id)}
    })
  }
  route('/drafts/save',['POST'],saveDraft)
  route('/templates',['GET'],()=>({items:templateList}))
  route('/templates/preview',['POST'],(_,q)=>renderMailTemplate(q.template_id,q.context))
  const grants=id=>db.prepare('SELECT * FROM mailbox_acl WHERE account_id=? AND revoked_at IS NULL').all(id)
  route('/accounts/acl',['GET'],request=>({items:grants(new URL(request.url).searchParams.get('account_id'))}))
  route('/accounts/grant',['POST'],async(_,q)=>{
    const {account_id:id,principal='',group_id:group='',perm}=q
    if(!['read','receive','send','manage'].includes(perm)||!!principal===!!group)throw invalid('请选择一个成员或团队及权限')
    if(!q.revoke){
      if(principal){
        const members=actor().local?[{id:'local'}]:(await internal('workspace/team/members')).members
        if(!members.some(m=>m.id===principal&&!m.disabledAt))throw invalid('成员不存在或已停用')
      }else if(!db.prepare('SELECT 1 FROM org_teams t JOIN org_firms f ON f.id=t.firm_id WHERE t.id=? AND f.org=?').get(group,actor().organizationId))throw invalid('团队不存在')
    }
    db.prepare('INSERT OR REPLACE INTO mailbox_acl VALUES(?,?,?,?,?,?)').run(id,principal,group,perm,actor().principalId,q.revoke?Date.now():null)
    if(q.revoke)for(const control of jobs.values()){
      if(control.accountId!==id||principal&&control.who.principalId!==principal)continue
      control.cancelled=true
      control.controller.abort()
      control.worker?.cancel()
    }
    cases.appendAudit(q.revoke?'mail.revoke':'mail.grant',id,{principal,group,perm,actor:actor().principalId})
    return {items:grants(id)}
  })
  route('/graph/folders',['GET'],async request=>{
    const q=Object.fromEntries(new URL(request.url).searchParams),owner=account(q.account_id)
    if(owner.transport!=='graph'||owner.status!=='active')throw invalid('Graph 邮箱未启用')
    const password=await secret('get',owner.smtp_credential_ref)
    if(!password)throw invalid('请先配置 Graph 密钥')
    return createGraphClient(owner,password,(url,init)=>{
      assertMailbox(owner.id,'receive')
      return http(url,{...init,signal:request.signal})
    }).listFolders(q)
  })
  const campaign=async id=>{
    const row=db.prepare('SELECT * FROM campaigns WHERE id=?').get(id)
    if(!row||row.principal!==actor().principalId)throw invalid('群发批次不存在')
    assertMailbox(row.account_id,'send')
    if(row.case_id)await access.must(row.case_id,'export')
    const items=db.prepare('SELECT * FROM campaign_recipients WHERE campaign_id=? ORDER BY rowid').all(id).map(r=>{
      if(!r.draft_id)return r
      const m=message(r.draft_id),draft=JSON.parse(m.draft_json)
      if(m.account_id!==row.account_id||thread(m.thread_id).case_id!==row.case_id)throw invalid('群发草稿归属已改变')
      return {...r,subject:draft.subject,text:draft.text,attachments:draft.attachments.map(a=>({name:a.name,id:a.id,revision:a.revision}))}
    })
    const counts={}
    for(const item of items)counts[item.status]=(counts[item.status]||0)+1
    return {...row,items,counts,dedupe:'联系人 ID 或规范化邮箱地址任一重复即跳过，保留首项'}
  }
  db.exec("UPDATE campaign_recipients SET status='unknown',reason='重启时发送未确认，须人工核实' WHERE status='sending'")
  route('/campaigns',['GET'],async()=>{
    const rows=db.prepare('SELECT * FROM campaigns WHERE principal=? ORDER BY created_at DESC').all(actor().principalId)
    const items=[]
    for(const row of rows)if(permitted(account(row.account_id),'send')&&(!row.case_id||await access.canAccessCase(actor(),row.case_id,'export')))items.push(row)
    return {items}
  })
  route('/campaigns/create',['POST'],async(request,q)=>{
    if(!Array.isArray(q.contacts)||!q.contacts.length||q.contacts.length>500)throw invalid('请选取 1 至 500 位联系人')
    const id=uid('campaign'),addresses=new Set(),ids=new Set()
    db.prepare('INSERT INTO campaigns VALUES(?,?,?,?,?)').run(id,q.account_id,q.case_id||'',actor().principalId,Date.now())
    for(const person of q.contacts){
      request.signal.throwIfAborted()
      const email=String(person.email||'').trim().toLowerCase(),contact=String(person.id||'').trim()
      let status='ready',reason='',draft=null
      const missing=new Set()
      const render=text=>String(text||'').replace(/\{\{\s*([\w]+)\s*\}\}/g,(_,key)=>{
        if(!Object.hasOwn(person,key)||person[key]==null||person[key]==='')missing.add(key)
        return person[key]??''
      })
      const text=render(q.text),subject=render(q.subject)
      if(!contact||!/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(email)){status='invalid';reason='缺联系人 ID 或单一邮箱地址'}
      else if(ids.has(contact)||addresses.has(email)){status='duplicate';reason='联系人 ID 或邮箱已出现'}
      else if(missing.size){status='invalid';reason='缺字段 '+[...missing].join(', ')}
      else {
        ids.add(contact);addresses.add(email)
        assertMailbox(q.account_id,'send')
        draft=(await saveDraft(request,{account_id:q.account_id,case_id:q.case_id,subject,text,to:email,cc:'',bcc:'',attachments:person.attachments||[]})).message
      }
      db.prepare('INSERT INTO campaign_recipients VALUES(?,?,?,?,?,?,?,?,?)')
        .run(uid('recipient'),id,contact,email,draft?.id||'',draft?.revision||0,status,reason,'')
    }
    return campaign(id)
  })
  route('/campaigns/preview',['GET'],request=>campaign(new URL(request.url).searchParams.get('id')))
  for(const action of ['confirm','retry','cancel'])route('/campaigns/'+action,['POST'],async(_,q)=>{
    const view=await campaign(q.id)
    const item=view.items.find(r=>r.id===q.recipient_id)
    if(!item||item.status!==(action==='retry'?'failed':'ready'))throw invalid('当前收件人不允许执行此操作')
    const row=message(item.draft_id)
    revision(row,item.revision)
    if(action==='cancel'){
      db.prepare("UPDATE campaign_recipients SET status='cancelled' WHERE id=?").run(item.id)
      db.prepare("UPDATE case_mail_messages SET status='cancelled' WHERE id=?").run(row.id)
    }else{
      if(q.confirm_send!==true||item.revision!==q.expectedRevision)throw invalid('请逐件核对预览版本并确认')
      const {job}=start('send',row.account_id,row.id)
      db.prepare("UPDATE campaign_recipients SET status='sending',job_id=? WHERE id=?").run(job.id,item.id)
    }
    return campaign(q.id)
  })
  route('/send',['POST'],(_,input)=>{if(input.confirm_send!==true)throw invalid('请先明确确认发送这封邮件；保存草稿不会发信');const row=message(input.id);if(db.prepare('SELECT 1 FROM campaign_recipients WHERE draft_id=?').get(row.id))throw invalid('群发件须从群发预览逐件确认');revision(row,input.expectedRevision);const draftObj=JSON.parse(row.draft_json||'{}');if(input.requireSenderVerified===true||draftObj.requireSenderVerified===true){const acct=account(row.account_id);if(!acct.smtp_verified_at)throw new NamedApiError('email-not-verified','发件邮箱尚未完成预验证，拒绝发送',403)}return start('send',row.account_id,row.id)})
  route('/jobs',['GET','HEAD'],request=>{const q=new URL(request.url).searchParams;if(q.get('id'))return{job:job(q.get('id'))};const accountId=q.get('account_id');return{jobs:db.prepare('SELECT * FROM case_mail_jobs ORDER BY created_at DESC,id').all().filter(row=>canSeeJob(row)&&(!accountId||row.account_id===accountId))}})
  route('/jobs/cancel',['POST'],async(_,input)=>{const row=job(input.id),control=jobs.get(row.id);if(control){control.cancelled=true;control.controller.abort();control.worker?.cancel();await control.promise}return{job:job(row.id)}})
  ctx.effect(()=>async()=>{
    closing=true
    for(const [id,control]of jobs){const row=job(id);db.prepare("UPDATE case_mail_jobs SET status='partial',error_code='app_closed',error='应用退出，前次任务未确认完成；已导入邮件保留。',updated_at=? WHERE id=?").run(Date.now(),id);if(row.message_id)db.prepare('UPDATE case_mail_messages SET status=?,revision=revision+1 WHERE id=? AND status=\'sending\'').run(row.payload_attempted?'unknown':'failed',row.message_id);control.cancelled=true;control.controller.abort();control.worker?.cancel()}
    for(const worker of workers)worker.cancel()
    await Promise.all([...jobs.values()].map(control=>control.promise));await Promise.all([...workers].map(worker=>worker.exited));await Promise.all([...requests])
  })
  return {
    intakeMailAccounts:()=>intakeMailAccounts(db,permitted,accountDto),
    intakeDelivery(caseId,{draftId,messageId}){
      if(!messageId)return 'unknown'
      const rows=db.prepare("SELECT m.status,m.server_accepted_at,m.account_id,m.id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id WHERE m.direction='outbound' AND m.message_id=? AND t.case_id=?").all(messageId,caseId)
      if(rows.length!==1||rows[0].id!==draftId||!permitted(db.prepare('SELECT * FROM case_mail_accounts WHERE id=?').get(rows[0].account_id),'read'))return 'unknown'
      const {status,server_accepted_at}=rows[0]
      if(['sent','provider_accepted','partially_sent'].includes(status))return server_accepted_at?status:'unknown'
      return status==='draft'?'draft':'unknown'
    },
    async intakeDraft(input,signal){
      const request={signal,headers:new Headers({'content-type':'application/json'})}
      await checkRequest('/drafts/save',request,input)
      const {message}=await saveDraft(request,input)
      return {draftId:message.id,messageId:message.message_id,revision:message.revision,status:message.status}
    },
    async intakeBatch(accountId,caseId){
      assertMailbox(accountId,'read')
      if(caseId)await access.must(caseId,'edit')
      const rows=db.prepare("SELECT m.* FROM case_mail_messages m JOIN case_mail_threads t ON m.thread_id=t.id WHERE m.account_id=? AND m.source_type='imap' AND m.authenticated_at IS NOT NULL AND m.direction='inbound' AND t.case_id=? ORDER BY m.created_at,m.id").all(accountId,caseId)
      return rows.map(m=>({messageId:m.id,threadKey:m.thread_id,sender:m.sender,subject:m.subject,
        body:JSON.parse(m.content_json).text||'',attachments:[{name:m.subject+'.eml',mime:'message/rfc822',bytes:m.raw_eml}]}))
    },
    notificationSources(){
    if(access.team&&!access.state()?.actor)return {available:false,mail:[],partial:{status:'PARTIAL',reason:'mailbox_identity_required'}}
    const mail=db.prepare(`SELECT m.id,m.subject,m.sender,m.thread_id,t.case_id,a.label,a.id AS account_id FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id JOIN case_mail_accounts a ON a.id=m.account_id
      WHERE m.source_type IN ('imap','graph') AND m.authenticated_at IS NOT NULL AND m.business_read=0 AND t.archived=0 AND a.status='active' ORDER BY m.created_at,m.id`).all().filter(row=>permitted(account(row.account_id),'read')&&(!access.team||access.visible(row.case_id))).map(row=>({id:row.id,title:row.subject||'未命名邮件',detail:row.sender+' · '+row.label,caseId:row.case_id,threadId:row.thread_id,route:'case-mail',identityBasis:'authenticated_mailbox_import',senderIdentity:'UNVERIFIED'}))
    if(access.team)return {available:mail.length>0,mail,partial:{status:'PARTIAL',reason:'visible_mailboxes_only'}}
    const unverified=db.prepare("SELECT COUNT(*) AS n FROM case_mail_messages WHERE direction='inbound' AND authenticated_at IS NULL").get().n,verified=db.prepare("SELECT COUNT(*) AS n FROM case_mail_accounts WHERE status='active' AND imap_verified_at IS NOT NULL").get().n
    return {available:!!verified||mail.length>0,mail,partial:{status:unverified||!verified?'PARTIAL':'COMPLETE',unverified_imports:Number(unverified),authenticated_accounts:Number(verified),identity_basis:'邮箱协议认证与真实UID导入；不表示发件人法律身份认证'}}
  }}
}

export function intakeMailAccounts(db,permitted,dto){
  return db.prepare("SELECT * FROM case_mail_accounts WHERE status='active' AND imap_verified_at IS NOT NULL").all().filter(row=>permitted(row,'read')).map(dto)
}
