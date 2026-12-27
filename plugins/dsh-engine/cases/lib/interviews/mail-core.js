import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {delimiter,join} from 'node:path'
import {NamedApiError,invalid} from '../shared.js'
import {txImmediate} from './utils.js'
import {manager} from '../../communication.js'
import {createGraphClient} from '../../mail-graph.js'
import {mailWorker} from '../../mail-transport.js'

export const failures={graph_unauthorized:'Graph 需要重新登录',graph_partial:'分页未完成，请从游标继续',provider_rejected:'邮件服务未明确接纳邮件',policy_blocked:'当前出站许可未允许联网，邮件操作未继续',tls_required:'远程邮箱须使用TLS或STARTTLS',authentication_failed:'服务器未接受账号认证，请核对密钥链中的密码或授权码',recipients_refused:'服务器拒绝了本次全部收件人',message_rejected:'服务器明确拒绝接纳邮件',tls_failed:'邮箱TLS证书或连接校验失败',connection_timeout:'邮箱连接超时',invalid_address:'邮件地址格式不可读取',invalid_header:'邮件头不能包含换行',mail_too_large:'邮件超过64MiB处理边界，未截断接纳',smtputf8_unavailable:'服务器不支持本次国际化邮件地址',imap_failed:'IMAP操作未完成，请核对认证、文件夹与服务器状态',mail_transport_failed:'邮件传输未完成，请核对服务器后重试'}
export const accountStrings=['label','address','smtp_host','smtp_username','smtp_security','imap_host','imap_username','imap_security','mailbox']
export const uid=prefix=>prefix+'_'+randomUUID()
export const cleanFilename=value=>String(value||'邮件.eml').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')

export const opensslRoot=()=>{
  const supplied=process.env.JUSCITE_OPENSSL_ROOT
  if(supplied)return supplied
  for(const root of (process.env.JUSCITE_SKILL_ROOTS||'').split(delimiter).filter(Boolean)){
    const candidate=join(root,'..','office-runtime','openssl')
    if(existsSync(join(candidate,process.platform==='win32'?'openssl.exe':'openssl')))return candidate
  }
  return ''
}

export const ensureOpen=s=>{if(s.closing)throw new NamedApiError('mail_closing','邮件服务正在退出，未继续操作',503)}
const mustRow=(db,sql,id,msg)=>{const row=db.prepare(sql).get(String(id??''));if(!row)throw new NamedApiError('not_found',msg,404);return row}
export const getAccount=(db,id)=>mustRow(db,'SELECT * FROM case_mail_accounts WHERE id=?',id,'邮箱账号不存在')
export const getThread=(db,id)=>mustRow(db,'SELECT * FROM case_mail_threads WHERE id=?',id,'邮件线程不存在')
export const getMessage=(db,id)=>mustRow(db,'SELECT * FROM case_mail_messages WHERE id=?',id,'邮件不存在')
export const getJob=(db,id)=>mustRow(db,'SELECT * FROM case_mail_jobs WHERE id=?',id,'邮件任务不存在')
export const accountDto=row=>{const {smtp_credential_ref,imap_credential_ref,retired_json,...v}=row;return{...v,smtp_password_configured:!!smtp_credential_ref,imap_password_configured:!!imap_credential_ref,credential_cleanup_pending:JSON.parse(retired_json).length}}
export const aliasDto=row=>{const {allowed_participants,...v}=row;return{...v,allowedParticipants:JSON.parse(allowed_participants||'[]'),active:!!row.active}}
export const mailDto=(db,row)=>{const {raw_eml,content_json,draft_json,accepted_json,rejected_json,...v}=row,owner=getThread(db,row.thread_id);return{...v,caseId:owner.case_id,archived:!!owner.archived,content:JSON.parse(content_json),draft:row.direction==='outbound'?JSON.parse(draft_json):undefined,accepted:JSON.parse(accepted_json),rejected:JSON.parse(rejected_json),bytes:raw_eml.byteLength}}
export const requireCase=(cases,id)=>{if(id&&!cases.get(id))throw invalid('关联案件不存在');return id||''}
export const checkRevision=(row,expected)=>{if(!Number.isSafeInteger(expected)||expected<1)throw invalid('编辑须携带expectedRevision版本号');if(row.revision!==expected)throw new NamedApiError('revision_conflict','记录已被另一窗口修改，请刷新核对',409)}
export const checkScope=(owner,query)=>{const caseId=query.get('caseId');if(caseId!==null&&owner.case_id!==caseId)throw new NamedApiError('not_found','邮件不属于当前案件范围',404)}

export function permitted(s,row,permission,who=s.actor()){
  if(!row||row.organization_id!==who.organizationId)return false
  if(who.local)return true
  if(who.admin)return permission!=='manage'||who.stepUp
  return s.db.prepare('SELECT * FROM mailbox_acl WHERE account_id=? AND revoked_at IS NULL AND (principal=? OR group_id IN (SELECT team_id FROM org_members WHERE principal=? AND left_at IS NULL))')
    .all(row.id,who.principalId,who.principalId).some(g=>(g.perm===permission||g.perm==='manage'||permission==='read')&&(permission!=='manage'||who.stepUp))
}
export const assertMailbox=(s,id,permission,who)=>{if(!permitted(s,getAccount(s.db,id),permission,who))throw new NamedApiError('mail_forbidden','邮箱不可访问或需要升阶验证',403)}
export const canSeeThread=(s,t)=>permitted(s,getAccount(s.db,t.account_id),'read')&&(!t.case_id||s.access.visible(t.case_id))
export const canSeeJob=(s,j)=>permitted(s,getAccount(s.db,j.account_id),'read')&&(!j.message_id||canSeeThread(s,getThread(s.db,getMessage(s.db,j.message_id).thread_id)))

export async function secretOp(ctx,op,key,value){
  try{return await ctx.keychain[op](key,...(value===undefined?[]:[value]))}
  catch{throw new NamedApiError('mail_keychain_unavailable','密钥链未完成操作，请解锁桌面密钥链后重试；密码不会退存到案件库',503)}
}

export async function cleanupAccount(s,id){
  const before=getAccount(s.db,id),removed=[],failedRefs=[]
  for(const key of JSON.parse(before.retired_json))try{await secretOp(s.ctx,'delete',key);removed.push(key)}catch{failedRefs.push(key)}
  ensureOpen(s)
  const retired=JSON.parse(getAccount(s.db,id).retired_json).filter(k=>!removed.includes(k))
  s.db.prepare('UPDATE case_mail_accounts SET retired_json=? WHERE id=?').run(JSON.stringify(retired),id)
  return{account:accountDto(getAccount(s.db,id)),...(retired.length||failedRefs.length?{partial:{credentials:'账号设置已保存，旧密码清理尚未确认；可重试清理，旧密码不参与新任务。'}}:{})}
}

export async function runLocalWorker(s,input,signal){
  ensureOpen(s)
  const worker=mailWorker(s.ctx,s.config,{...input,openssl_root:opensslRoot()},{signal})
  s.workers.add(worker)
  try{const v=await worker.completion;ensureOpen(s);if(!v.ok)throw invalid(failures[v.code]||'邮件材料无法处理');return v.result}
  finally{await worker.exited;s.workers.delete(worker)}
}

export async function checkRequest(s,path,request,input){
  const {db,access,actor}=s, q=input||Object.fromEntries(new URL(request.url).searchParams)
  if(input&&!/^application\/json\b/i.test(request.headers.get('content-type')||''))throw invalid('请使用 JSON 请求')
  const manage=path.startsWith('/accounts/')||path.startsWith('/aliases'), send=path==='/send'||path==='/drafts/save'||path.startsWith('/campaigns')
  const permission=manage?'manage':send?'send':['/receive','/import','/graph/folders'].includes(path)?'receive':'read'
  if((path==='/accounts/save'&&!q.id)||path.startsWith('/aliases'))manager(actor())
  if(['/threads','/jobs','/aliases'].includes(path)&&access.team)access.state().visible=await access.visibleCaseIds(actor())
  let owner
  if(path==='/accounts/acl'||path==='/accounts/grant')assertMailbox(s,q.account_id,'manage')
  else if(path.startsWith('/accounts/')&&q.id)assertMailbox(s,q.id,permission)
  if(['/drafts/save','/import','/receive','/graph/folders','/campaigns/create'].includes(path)||q.account_id)assertMailbox(s,q.account_id,permission)
  if(['/thread','/threads/update'].includes(path))owner=getThread(db,q.id)
  if(['/message','/export','/attachment','/send','/messages/read'].includes(path)||path==='/drafts/save'&&q.id)owner=getThread(db,getMessage(db,q.id).thread_id)
  if(path==='/drafts/save'&&q.thread_id){
    const reply=getThread(db,q.thread_id)
    if(reply.case_id)await access.must(reply.case_id,'export')
    if(reply.account_id!==q.account_id)throw invalid('回复账号不匹配')
  }
  if(path.startsWith('/jobs')&&q.id){
    const item=getJob(db,q.id); assertMailbox(s,item.account_id,input?(item.operation==='send'?'send':'receive'):'read')
    if(item.message_id)owner=getThread(db,getMessage(db,item.message_id).thread_id)
  }
  if(owner){assertMailbox(s,owner.account_id,path==='/threads/update'?'manage':permission);if(owner.case_id)await access.must(owner.case_id,send||['/attachment','/export'].includes(path)?'export':path==='/threads/update'?'manage':'view')}
  if(q.case_id)await access.must(q.case_id,send?'export':path==='/threads/update'?'manage':'edit')
  if(path==='/aliases/save'&&access.team){const old=db.prepare('SELECT case_id FROM case_mail_aliases WHERE alias=?').get(String(q.alias||'').trim().toLowerCase());if(old?.case_id)await access.must(old.case_id,'manage')}
  if(q.caseId)await access.must(q.caseId)
}

export async function saveAccount(s,input){
  const {db,cases,jobs,actor,ctx}=s, transport=input.transport||'smtp'
  if(!['smtp','graph','mailgun','sendgrid'].includes(transport))throw invalid('未知邮件后端')
  const value={transport,organization_id:actor().organizationId}
  for(const key of ['graph_tenant','graph_client_id','graph_user'])value[key]=String(input[key]||'').trim()
  if(transport==='graph'&&(!/^[a-z0-9.-]+$/i.test(value.graph_tenant)||!value.graph_client_id||!value.graph_user))throw invalid('请填写 Graph 租户、应用 ID 和用户')
  for(const field of accountStrings){if(typeof input[field]!=='string')throw invalid('请填写完整邮箱配置：'+field);value[field]=input[field].trim()}
  if(!value.label||!/^[^\s@<>\r\n]+@[^\s@<>\r\n]+$/.test(value.address)||transport==='smtp'&&!value.smtp_host&&!value.imap_host)throw invalid('请填写邮箱名称、邮箱地址及至少一个服务通道')
  for(const ch of ['smtp','imap']){
    if(!['tls','starttls','plain'].includes(value[ch+'_security']))throw invalid('邮箱加密方式无效')
    const host=value[ch+'_host']; if(host&&!/^[A-Za-z0-9._:-]+$/.test(host))throw invalid('邮箱服务器须为纯域名或IP，不含URL、路径或凭据')
    if(host&&value[ch+'_security']==='plain'&&!['127.0.0.1','::1','localhost'].includes(host))throw invalid('远程邮箱必须使用TLS或STARTTLS')
    if(!Number.isSafeInteger(input[ch+'_port'])||input[ch+'_port']<1||input[ch+'_port']>65535)throw invalid('邮箱端口须为1至65535的整数')
    value[ch+'_port']=input[ch+'_port']; if(host&&!value[ch+'_username'])throw invalid('请填写对应通道的登录账号')
    if(input[ch+'_password']!==undefined&&typeof input[ch+'_password']!=='string')throw invalid('邮箱密码须为文本')
  }
  const prior=input.id?getAccount(db,input.id):null,id=prior?.id||uid('mailacct'),now=Date.now(),fresh=[]
  if(prior){
    checkRevision(prior,input.expectedRevision)
    if(prior.smtp_credential_ref&&!input.smtp_password&&['transport','smtp_host','graph_tenant','graph_client_id','graph_user','address'].some(k=>value[k]!==prior[k]))throw invalid('切换服务目标必须重新提供凭据')
    if(prior.imap_credential_ref&&!input.imap_password&&value.imap_host!==prior.imap_host)throw invalid('切换收信服务器必须重新提供凭据')
  }
  if([...jobs.values()].some(j=>j.accountId===id))throw new NamedApiError('mail_account_busy','请先等待或取消此邮箱的收发任务再修改配置',409)
  const retired=JSON.parse(prior?.retired_json||'[]')
  try{
    for(const ch of ['smtp','imap']){
      let key=prior?.[ch+'_credential_ref']||''
      if(input[ch+'_password']){const next='mail.'+id+'.'+ch+'.'+randomUUID();await secretOp(ctx,'set',next,input[ch+'_password']);fresh.push(next);if(key)retired.push(key);key=next}
      value[ch+'_credential_ref']=key
    }
    ensureOpen(s)
    if(input.status!==undefined&&!['active','disabled'].includes(input.status))throw invalid('邮箱状态无效')
    const smtpChanged=!prior||['smtp_host','smtp_port','smtp_username','smtp_security','address'].some(k=>value[k]!==prior[k])||!!input.smtp_password
    const imapChanged=!prior||['imap_host','imap_port','imap_username','imap_security','mailbox','address'].some(k=>value[k]!==prior[k])
    Object.assign(value,{status:input.status==='disabled'?'disabled':'active',imap_source_key:imapChanged?uid('mailbox'):prior.imap_source_key,retired_json:JSON.stringify([...new Set(retired)]),smtp_verified_at:smtpChanged?null:prior.smtp_verified_at,imap_verified_at:imapChanged||input.imap_password?null:prior.imap_verified_at})
    txImmediate(db,()=>{
      if(prior){checkRevision(getAccount(db,id),input.expectedRevision);db.prepare(`UPDATE case_mail_accounts SET ${Object.keys(value).map(k=>k+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value),now,id)}
      else db.prepare(`INSERT INTO case_mail_accounts(id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length+3).fill('?').join(',')})`).run(id,...Object.values(value),now,now)
      cases.appendAudit('mail.account.save',id,{configuredSMTP:!!value.smtp_host,configuredIMAP:!!value.imap_host,status:value.status})
    })
  }catch(error){for(const key of fresh)await secretOp(ctx,'delete',key);throw error}
  return cleanupAccount(s,id)
}

export async function listGraphFolders(s,request){
  const q=Object.fromEntries(new URL(request.url).searchParams), owner=getAccount(s.db,q.account_id)
  if(owner.transport!=='graph'||owner.status!=='active')throw invalid('Graph 邮箱未启用')
  const password=await secretOp(s.ctx,'get',owner.smtp_credential_ref)
  if(!password)throw invalid('请先配置 Graph 密钥')
  return createGraphClient(owner,password,(url,init)=>{assertMailbox(s,owner.id,'receive');return s.http(url,{...init,signal:request.signal})}).listFolders(q)
}
