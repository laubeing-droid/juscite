/** Business mail belongs to cases; credentials belong only to the host keychain. */
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {delimiter, join} from 'node:path'
import {NamedApiError} from './index.js'
import {mailWorker} from './mail-transport.js'

const invalid=message=>new NamedApiError('invalid_request',message,400)
const failures={policy_blocked:'当前出站许可未允许联网，邮件操作未继续',tls_required:'远程邮箱须使用TLS或STARTTLS',authentication_failed:'服务器未接受账号认证，请核对密钥链中的密码或授权码',recipients_refused:'服务器拒绝了本次全部收件人',message_rejected:'服务器明确拒绝接纳邮件',tls_failed:'邮箱TLS证书或连接校验失败',connection_timeout:'邮箱连接超时',invalid_address:'邮件地址格式不可读取',invalid_header:'邮件头不能包含换行',mail_too_large:'邮件超过64MiB处理边界，未截断接纳',smtputf8_unavailable:'服务器不支持本次国际化邮件地址',imap_failed:'IMAP操作未完成，请核对认证、文件夹与服务器状态',mail_transport_failed:'邮件传输未完成，请核对服务器后重试'}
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

export function mountMail(ctx,{cases},config={}) {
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
  const importMessage=(accountId,mail,{source,sourceKey='',authenticatedAt=null,caseId='',sourceAccount}={})=>{
    const outcome=transaction(()=>{
      if(sourceKey){const prior=db.prepare('SELECT * FROM case_mail_messages WHERE account_id=? AND imap_key=?').get(accountId,sourceKey);if(prior)return{message:mailDto(prior),created:false}}
      const owner=getThreadFor(accountId,mail,caseId),id=uid('mail'),now=Date.now(),{raw_base64,...content}=mail
      if(sourceAccount)content.source_account=sourceAccount
      db.prepare(`INSERT INTO case_mail_messages(id,thread_id,account_id,direction,source_type,imap_key,message_id,subject,sender,recipients,content_json,raw_eml,status,business_read,authenticated_at,created_at,updated_at)
        VALUES(?,?,?,'inbound',?,?,?,?,?,?,?,?,'received',0,?,?,?)`).run(id,owner.id,accountId,source,sourceKey,mail.message_id||'',mail.subject||'',mail.from||'',mail.to||'',JSON.stringify(content),Buffer.from(raw_base64,'base64'),authenticatedAt,now,now)
      db.prepare('UPDATE case_mail_threads SET updated_at=? WHERE id=?').run(now,owner.id)
      cases.appendAudit('mail.import',id,{source,accountId,caseId:owner.case_id,authenticatedMailbox:!!authenticatedAt})
      return{message:mailDto(message(id)),created:true}
    })
    routeIncoming(accountId,mail,outcome.message.id)
    return outcome
  }
  const start=(operation,accountId,messageId='')=>{
    ensureOpen();const current=account(accountId),channel=operation==='send'||operation==='smtp_verify'?'smtp':'imap'
    if(current.status!=='active'||!current[channel+'_host'])throw invalid('此邮箱通道未启用或尚未配置')
    if([...jobs.values()].some(value=>value.accountId===accountId))throw new NamedApiError('mail_account_busy','该邮箱已有收发任务，请等待或先取消',409)
    let source
    if(operation==='send'){
      source=message(messageId)
      if(source.account_id!==accountId||!['draft','failed','partially_sent'].includes(source.status))throw invalid(source.status==='unknown'?'原邮件接纳状态未知，不自动重试；请先核对服务器，可另存新草稿。':'邮件正在发送或已经接纳，不能重复提交')
    }
    const id=uid('mailjob'),now=Date.now(),controller=new AbortController(),control={accountId,controller,worker:null,promise:null,cancelled:false}
    transaction(()=>{db.prepare("INSERT INTO case_mail_jobs(id,account_id,message_id,operation,status,created_at,updated_at) VALUES(?,?,?,?,'running',?,?)").run(id,accountId,messageId,operation,now,now);if(source)db.prepare("UPDATE case_mail_messages SET status='sending',revision=revision+1,updated_at=? WHERE id=?").run(now,messageId)})
    jobs.set(id,control)
    control.promise=(async()=>{
      let response,errorCode='',error='',authenticatedAt=null
      try{
        if(typeof ctx.connection.assertOutbound!=='function')throw new Error('outbound_unavailable')
        await ctx.connection.assertOutbound(current[channel+'_host'])
        const reference=current[channel+'_credential_ref']
        if(!reference)throw new NamedApiError('credential_missing','此通道尚未保存密码或授权码',400)
        const password=await secret('get',reference)
        if(typeof password!=='string'||!password)throw new NamedApiError('credential_missing','此账号的密钥链密码缺失，请重新设置并验证',503)
        ensureOpen();if(control.cancelled)throw new NamedApiError('mail_cancelled','邮件操作已取消',409)
        const input={operation,account:Object.fromEntries(['smtp_host','smtp_port','smtp_username','smtp_security','imap_host','imap_port','imap_username','imap_security','mailbox'].map(key=>[key,current[key]])),password,openssl_root:opensslRoot()}
        if(operation==='receive')input.known=db.prepare("SELECT imap_key FROM case_mail_messages WHERE account_id=? AND source_type='imap'").all(accountId).filter(row=>row.imap_key.startsWith(current.imap_source_key+':'+current.mailbox+':')).map(row=>row.imap_key.split(':').slice(-2).join(':'))
        if(source){const content=JSON.parse(source.content_json),rejected=JSON.parse(source.rejected_json);input.message={...content,raw_base64:Buffer.from(source.raw_eml).toString('base64'),...(source.status==='partially_sent'?{recipients:rejected.map(item=>item.address)}:{})}}
        control.worker=mailWorker(ctx,config,input,{signal:controller.signal,onEvent:frame=>{
          if(closing)return
          if(frame.event===channel+'_authenticated'){authenticatedAt=Date.now();db.prepare(`UPDATE case_mail_accounts SET ${channel}_verified_at=? WHERE id=?`).run(authenticatedAt,accountId)}
          else if(frame.event==='smtp_payload_attempt')db.prepare('UPDATE case_mail_jobs SET payload_attempted=1,updated_at=? WHERE id=?').run(Date.now(),id)
          else if(frame.event==='received'){
            if(!authenticatedAt)throw new Error('mail import has no authenticated mailbox')
            const imported=importMessage(accountId,frame.message,{source:'imap',sourceKey:current.imap_source_key+':'+frame.mailbox+':'+frame.uidvalidity+':'+frame.uid,authenticatedAt,sourceAccount:{address:current.address,host:current.imap_host,username:current.imap_username,mailbox:frame.mailbox,uid:frame.uid,uidvalidity:frame.uidvalidity,authenticatedAt}})
            if(imported.created)db.prepare('UPDATE case_mail_jobs SET imported=imported+1,updated_at=? WHERE id=?').run(Date.now(),id)
          }
        }})
        workers.add(control.worker);response=await control.worker.completion
        if(!response.ok){errorCode=response.code;error=failures[errorCode]||'邮件服务未完成操作'}
      }catch(failure){errorCode=control.cancelled?'mail_cancelled':failure.code||'outbound_permission_unavailable';error=control.cancelled?'邮件操作已取消':failure instanceof NamedApiError?failure.message:errorCode==='policy_blocked'?failures.policy_blocked:'出站许可或邮件通道不可用，未确认操作完成'}
      finally{if(control.worker){await control.worker.exited;workers.delete(control.worker)}}
      if(closing){jobs.delete(id);return}
      const state=job(id),finished=Date.now()
      if(source){
        if(response?.ok){
          const accepted=[...new Set([...JSON.parse(source.accepted_json),...response.result.accepted])],rejected=response.result.rejected
          db.prepare('UPDATE case_mail_messages SET status=?,accepted_json=?,rejected_json=?,server_accepted_at=?,revision=revision+1,updated_at=? WHERE id=?').run(rejected.length?'partially_sent':'sent',JSON.stringify(accepted),JSON.stringify(rejected),finished,finished,messageId)
          cases.appendAudit('mail.server.accepted',messageId,{jobId:id,accountId,accepted:accepted.length,rejected:rejected.length,deliveryReceipt:'UNKNOWN'})
        }else{
          const unknown=response?.ok===false?response.delivery_unknown:!!state.payload_attempted
          db.prepare('UPDATE case_mail_messages SET status=?,revision=revision+1,updated_at=? WHERE id=?').run(unknown?'unknown':JSON.parse(source.accepted_json).length?'partially_sent':'failed',finished,messageId)
          if(unknown)error+='；服务器是否已接纳邮件未知，不自动重发。'
        }
      }
      const status=response?.ok?response.result.rejected?.length?'partial':'completed':control.cancelled?'cancelled':state.imported?'partial':'failed'
      db.prepare('UPDATE case_mail_jobs SET status=?,error_code=?,error=?,updated_at=? WHERE id=?').run(status,errorCode,error,finished,id)
      jobs.delete(id)
    })()
    return{job:job(id)}
  }
  const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/mail'+path,methods,requestBody:'buffered',fetch(request){
    const action=(async()=>{try{ensureOpen();let input;if(request.method==='POST'){try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}if(!input||typeof input!=='object'||Array.isArray(input))throw invalid('请提供邮件操作对象')}return Response.json({ok:true,...await handler(request,input)},{headers:{'cache-control':'no-store'}})}catch(error){return Response.json({ok:false,code:error.code||'internal_error',message:error instanceof NamedApiError?error.message:'邮件操作未完成，未确认业务成功'},{status:error.status||500})}})()
    requests.add(action);action.finally(()=>requests.delete(action));return action
  }}))
  route('/accounts',['GET','HEAD'],()=>({accounts:db.prepare('SELECT * FROM case_mail_accounts ORDER BY created_at,id').all().map(accountDto),credential_backend:'host-keychain',transport:'Python stdlib SMTP/IMAP',sender_identity:'UNVERIFIED'}))
  route('/accounts/save',['POST'],async(_,input)=>{
    const value={}
    for(const field of accountStrings){if(typeof input[field]!=='string')throw invalid('请填写完整邮箱配置：'+field);value[field]=input[field].trim()}
    if(!value.label||!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+$/.test(value.address)||!value.smtp_host&&!value.imap_host)throw invalid('请填写邮箱名称、邮箱地址及至少一个服务通道')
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
    if(prior)revision(prior,input.expectedRevision)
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
  route('/receive',['POST'],(_,input)=>start('receive',input.account_id))
  route('/threads',['GET','HEAD'],request=>{
    const q=new URL(request.url).searchParams,caseId=q.get('caseId'),accountId=q.get('account_id'),search=(q.get('q')||'').toLocaleLowerCase(),archive=q.get('archive')||'active'
    if(caseId)requireCase(caseId);if(accountId)account(accountId);if(!['active','archived','all'].includes(archive))throw invalid('邮件归档筛选无效')
    const records=db.prepare('SELECT * FROM case_mail_threads ORDER BY updated_at DESC,id').all().filter(row=>(caseId===null||row.case_id===caseId)&&(!accountId||row.account_id===accountId)&&(archive==='all'||!!row.archived===(archive==='archived'))).map(row=>{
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
    db.prepare('UPDATE case_mail_threads SET case_id=?,archived=?,revision=revision+1,updated_at=? WHERE id=?').run(caseId,archived,Date.now(),row.id)
    cases.appendAudit('mail.thread.update',row.id,{caseId,archived:!!archived});return{thread:thread(row.id)}
  })
  route('/message',['GET','HEAD'],request=>{const q=new URL(request.url).searchParams,row=message(q.get('id')),owner=thread(row.thread_id);checkScope(owner,q);return{message:mailDto(row),thread:owner}})
  route('/messages/read',['POST'],(_,input)=>{const row=message(input.id);revision(row,input.expectedRevision);if(typeof input.read!=='boolean')throw invalid('业务已读须为布尔值');db.prepare('UPDATE case_mail_messages SET business_read=?,read_at=?,revision=revision+1,updated_at=? WHERE id=?').run(Number(input.read),input.read?Date.now():null,Date.now(),row.id);cases.appendAudit('mail.business-read',row.id,{read:input.read});return{message:mailDto(message(row.id))}})
  const aliasDto=row=>{const{allowed_participants,...value}=row;return{...value,allowedParticipants:JSON.parse(allowed_participants||'[]'),active:!!row.active}}
  // P01-W53 短码地址管理面：生成/更新/停用（active:false）一个面；确认/驳回消费面在 interviews（mountInterviews 挂 /mail/inbox*）。
  route('/aliases',['GET','HEAD'],()=>({aliases:db.prepare('SELECT * FROM case_mail_aliases ORDER BY created_at,alias').all().map(aliasDto)}))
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
  route('/drafts/save',['POST'],async(request,input)=>{
    const owner=account(input.account_id);if(owner.status!=='active')throw invalid('邮箱已停用');const prior=input.id?message(input.id):null
    if(prior){revision(prior,input.expectedRevision);if(prior.account_id!==owner.id||!['draft','failed'].includes(prior.status))throw invalid('只有本邮箱尚未接纳的草稿可编辑')}
    for(const key of ['to','cc','bcc','subject','text'])if(typeof input[key]!=='string')throw invalid('请填写邮件字段：'+key)
    const existingThread=input.thread_id?thread(input.thread_id):prior?thread(prior.thread_id):null
    if(existingThread&&existingThread.account_id!==owner.id)throw invalid('不能把另一邮箱的线程当作本账号回复')
    const caseId=requireCase(input.case_id||''),id=prior?.id||uid('mail'),previous=existingThread?db.prepare('SELECT message_id FROM case_mail_messages WHERE thread_id=? ORDER BY created_at,id').all(existingThread.id).map(row=>row.message_id).filter(value=>/^<[^<>\s]+>$/.test(value)):[]
    if(existingThread&&caseId&&existingThread.case_id!==caseId)throw invalid('草稿案件与线程归属不同，请先明确调整线程案件')
    const draft={from:owner.address,to:input.to,cc:input.cc,bcc:input.bcc,subject:input.subject,text:input.text,message_id:prior?.message_id||'<'+randomUUID()+'@'+owner.address.split('@').at(-1)+'>',date_header:new Date().toUTCString(),references:previous,in_reply_to:previous.at(-1)||'',attachments:input.attachments||[]}
    const parsed=await local({operation:'compose',message:draft},request.signal);ensureOpen()
    return transaction(()=>{
      if(prior)revision(message(prior.id),input.expectedRevision)
      const target=existingThread||getThreadFor(owner.id,parsed,caseId),{raw_base64,...content}=parsed,now=Date.now()
      if(prior)db.prepare("UPDATE case_mail_messages SET subject=?,sender=?,recipients=?,content_json=?,raw_eml=?,draft_json=?,status='draft',revision=revision+1,updated_at=? WHERE id=?").run(parsed.subject,parsed.from,parsed.to,JSON.stringify(content),Buffer.from(raw_base64,'base64'),JSON.stringify(draft),now,id)
      else db.prepare("INSERT INTO case_mail_messages(id,thread_id,account_id,direction,source_type,message_id,subject,sender,recipients,content_json,raw_eml,draft_json,status,business_read,created_at,updated_at) VALUES(?,?,?,'outbound','draft',?,?,?,?,?,?,?,'draft',1,?,?)").run(id,target.id,owner.id,parsed.message_id,parsed.subject,parsed.from,parsed.to,JSON.stringify(content),Buffer.from(raw_base64,'base64'),JSON.stringify(draft),now,now)
      db.prepare('UPDATE case_mail_threads SET updated_at=? WHERE id=?').run(now,target.id);cases.appendAudit('mail.draft.save',id,{threadId:target.id,caseId:target.case_id,submitted:false});return{message:mailDto(message(id)),thread:thread(target.id)}
    })
  })
  route('/send',['POST'],(_,input)=>{if(input.confirm_send!==true)throw invalid('请先明确确认发送这封邮件；保存草稿不会发信');const row=message(input.id);revision(row,input.expectedRevision);return start('send',row.account_id,row.id)})
  route('/jobs',['GET','HEAD'],request=>{const q=new URL(request.url).searchParams;if(q.get('id'))return{job:job(q.get('id'))};const accountId=q.get('account_id');return{jobs:db.prepare('SELECT * FROM case_mail_jobs ORDER BY created_at DESC,id').all().filter(row=>!accountId||row.account_id===accountId)}})
  route('/jobs/cancel',['POST'],async(_,input)=>{const row=job(input.id),control=jobs.get(row.id);if(control){control.cancelled=true;control.controller.abort();control.worker?.cancel();await control.promise}return{job:job(row.id)}})
  ctx.effect(()=>async()=>{
    closing=true
    for(const [id,control]of jobs){const row=job(id);db.prepare("UPDATE case_mail_jobs SET status='partial',error_code='app_closed',error='应用退出，前次任务未确认完成；已导入邮件保留。',updated_at=? WHERE id=?").run(Date.now(),id);if(row.message_id)db.prepare('UPDATE case_mail_messages SET status=?,revision=revision+1 WHERE id=? AND status=\'sending\'').run(row.payload_attempted?'unknown':'failed',row.message_id);control.cancelled=true;control.controller.abort();control.worker?.cancel()}
    for(const worker of workers)worker.cancel()
    await Promise.all([...jobs.values()].map(control=>control.promise));await Promise.all([...workers].map(worker=>worker.exited));await Promise.all([...requests])
  })
  return {notificationSources(){
    const mail=db.prepare(`SELECT m.id,m.subject,m.sender,m.thread_id,t.case_id,a.label FROM case_mail_messages m JOIN case_mail_threads t ON t.id=m.thread_id JOIN case_mail_accounts a ON a.id=m.account_id
      WHERE m.source_type='imap' AND m.authenticated_at IS NOT NULL AND m.business_read=0 AND t.archived=0 AND a.status='active' ORDER BY m.created_at,m.id`).all().map(row=>({id:row.id,title:row.subject||'未命名邮件',detail:row.sender+' · '+row.label,caseId:row.case_id,threadId:row.thread_id,route:'case-mail',identityBasis:'authenticated_mailbox_import',senderIdentity:'UNVERIFIED'}))
    const unverified=db.prepare("SELECT COUNT(*) AS n FROM case_mail_messages WHERE direction='inbound' AND authenticated_at IS NULL").get().n,verified=db.prepare("SELECT COUNT(*) AS n FROM case_mail_accounts WHERE status='active' AND imap_verified_at IS NOT NULL").get().n
    return {available:!!verified||mail.length>0,mail,partial:{status:unverified||!verified?'PARTIAL':'COMPLETE',unverified_imports:Number(unverified),authenticated_accounts:Number(verified),identity_basis:'邮箱协议认证与真实UID导入；不表示发件人法律身份认证'}}
  }}
}
