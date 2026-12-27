import {randomUUID,verify,createPublicKey} from 'node:crypto'
import {NamedApiError} from './lib/shared.js'
import {txImmediate} from './lib/interviews/utils.js'
import {reject,manager} from './communication.js'

const providers=['telnyx','clicksend']
const states=['queued','accepted','sending','unknown','delivered','failed']
const e164=/^\+[1-9]\d{6,14}$/
const basic=c=>'Basic '+Buffer.from(c.username+':'+c.token).toString('base64')
const getJob=(db,id)=>db.prepare('SELECT * FROM fax_jobs WHERE id=?').get(id)
const viewJob=(db,{pdf,credential,...row})=>({...row,events:db.prepare('SELECT seq,status,source,created_at FROM fax_events WHERE job_id=? ORDER BY seq').all(row.id)})
const accountRef=(db,org,p)=>db.prepare('SELECT credential FROM fax_accounts WHERE org=? AND provider=?').get(org,p)?.credential

async function readCredentials(key,ref){
  const value=ref&&await key('get',ref)
  if(!value)reject('fax_credentials_missing','请先连接传真账号')
  return JSON.parse(value)
}

function updateJob(db,id,status,source,ref=randomUUID(),code='',external=null){
  const row=getJob(db,id)
  if(['failed','delivered'].includes(row.status)||!states.includes(status))return viewJob(db,row)
  if(source==='provider'&&['accepted','sending'].includes(status)&&states.indexOf(row.status)>=states.indexOf(status))return viewJob(db,row)
  txImmediate(db,()=>{
    if(db.prepare('INSERT OR IGNORE INTO fax_events VALUES(NULL,?,?,?,?,?)').run(id,ref,status,source,Date.now()).changes)
      db.prepare("UPDATE fax_jobs SET status=?,updated_at=?,error_code=?,job_ref=COALESCE(?,job_ref),pdf=CASE WHEN ? IN ('delivered','failed','accepted') THEN NULL ELSE pdf END WHERE id=?")
        .run(status,Date.now(),code,external,status,id)
  })
  return viewJob(db,getJob(db,id))
}

async function authorizeJob(s,q,a){
  const row=getJob(s.db,q.id)
  if(!row||row.org!==a.organizationId||row.owner!==a.principalId&&!a.admin)reject('fax_missing','传真任务不存在',404)
  await s.access.must(row.case_id,'export')
  return row
}

async function previewFax(s,q,a){
  const p=q.provider||'telnyx'
  if(p==='twilio')reject('twilio_discontinued','Twilio Fax 服务已停用')
  if(!providers.includes(p)||!q.recipient||!e164.test(q.to_number))reject('fax_input','请填写收件人、线路与国际号码')
  await s.access.must(q.case_id,'export')
  const ref=accountRef(s.db,a.organizationId,p)
  await readCredentials(s.key,ref)
  const pdf=await s.attachment(q.case_id,q.artifact,true)
  const {pages}=await s.processFile({operation:'pdf_pages',base64:pdf.base64})
  if(!pages)reject('pdf_empty','没有可预览页面')
  const id=randomUUID(),now=Date.now()
  s.db.prepare("INSERT INTO fax_jobs VALUES(?,?,?,?,?,?,?,NULL,'queued','',?,?,?,?,?,?,?)")
    .run(id,q.case_id,p,q.recipient,q.to_number,pdf.id,pdf.revision,now,now,a.principalId,a.organizationId,ref,pages,Buffer.from(pdf.base64,'base64'))
  return {job:updateJob(s.db,id,'queued','preview'),filename:pdf.name}
}

async function sendFax(s,q,a,signal){
  const row=await authorizeJob(s,q,a),p=row.provider
  if(q.confirm!==true||row.status!=='queued'||row.revision!==q.revision||row.credential!==accountRef(s.db,row.org,p))reject('fax_review_required','请重新核对收件号码、页数、版本和账号')
  const c=await readCredentials(s.key,row.credential),endpoint=s.config.faxMedia?.url
  if(!endpoint||new URL(endpoint).protocol!=='https:')reject('fax_media_unavailable','未配置限时媒体服务，离线不可发送')
  if(!s.db.prepare("UPDATE fax_jobs SET status='sending' WHERE id=? AND status='queued'").run(row.id).changes)reject('fax_busy','任务已提交')
  let attempted=false
  try{
    await s.recheck(a,row.case_id,'export',signal)
    const media=await s.http(endpoint,{method:'POST',body:row.pdf,signal,headers:{'content-type':'application/pdf','x-expires-in':'600'}})
    const {url,expires_at}=await media.json(),expires=Date.parse(expires_at)
    if(!media.ok||!URL.canParse(url)||new URL(url).origin!==new URL(endpoint).origin||!(expires>Date.now()&&expires<=Date.now()+600000))
      reject('fax_media_invalid','限时链接不可用')
    const tel=p==='telnyx'
    const payload=tel?{connection_id:c.connection_id,to:row.to_number,from:c.from,media_url:url}:
      {file_url:url,messages:[{source:'sdk',to:row.to_number,from:c.from,country:c.country,from_email:c.from_email}]}
    await s.recheck(a,row.case_id,'export',signal)
    if(accountRef(s.db,row.org,p)!==row.credential)reject('fax_account_changed','配置已改变')
    const response=await s.http(tel?'https://api.telnyx.com/v2/faxes':'https://rest.clicksend.com/v3/fax/send',
      {method:'POST',headers:{authorization:tel?'Bearer '+c.token:basic(c),'content-type':'application/json'},body:JSON.stringify(payload),signal},
      ()=>{attempted=true})
    if(response.status>=400&&response.status<500)return {job:updateJob(s.db,row.id,'failed','provider',undefined,'fax_rejected')}
    const data=await response.json()
    const remote=tel?response.status===202&&data.data?.id:response.ok&&data.http_code===200&&data.data?.messages?.[0]?.message_id
    if(!remote)throw Error('unconfirmed')
    return {job:updateJob(s.db,row.id,'accepted','submission',undefined,'',remote)}
  }catch(e){return {job:updateJob(s.db,row.id,attempted?'unknown':'failed','submission',undefined,attempted?'unconfirmed':e instanceof NamedApiError?e.code:'fax_not_sent')}}
}

async function telnyxCallback(s,req){
  const raw=Buffer.from(await req.arrayBuffer()),timestamp=req.headers.get('telnyx-timestamp')
  const {data}=JSON.parse(raw.toString('utf8'))
  const row=s.db.prepare("SELECT * FROM fax_jobs WHERE provider='telnyx' AND job_ref=?").get(data?.payload?.fax_id||'')
  if(!row||!data.id||!/^\d+$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300)return Response.json({ok:false},{status:400})
  const c=await readCredentials(s.key,row.credential)
  const publicKey=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(c.public_key,'base64')]),format:'der',type:'spki'})
  if(!verify(null,Buffer.concat([Buffer.from(timestamp+'|'),raw]),publicKey,Buffer.from(req.headers.get('telnyx-signature-ed25519')||'','base64')))
    return Response.json({ok:false},{status:403})
  const state=({'fax.sending.started':'sending','fax.delivered':'delivered','fax.failed':'failed'})[data.event_type]
  if(state)updateJob(s.db,row.id,state,'provider',data.id)
  return Response.json({ok:true})
}

export function mountFax(ctx,deps,config={}){
  const s={...deps,config}, {db,route,apiRoute,key,access,http}=s
  db.exec("CREATE TABLE IF NOT EXISTS fax_jobs(id TEXT PRIMARY KEY,case_id TEXT,provider TEXT,recipient TEXT,to_number TEXT,artifact_id TEXT,revision INTEGER,job_ref TEXT,status TEXT,error_code TEXT,created_at INTEGER,updated_at INTEGER,owner TEXT,org TEXT,credential TEXT,pages INTEGER,pdf BLOB);"+
    "CREATE UNIQUE INDEX IF NOT EXISTS fax_ref ON fax_jobs(provider,job_ref) WHERE job_ref IS NOT NULL;"+
    "CREATE TABLE IF NOT EXISTS fax_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,job_id TEXT,ref TEXT UNIQUE,status TEXT,source TEXT,created_at INTEGER);"+
    "CREATE TABLE IF NOT EXISTS fax_accounts(org TEXT,provider TEXT,credential TEXT,PRIMARY KEY(org,provider));"+
    "UPDATE fax_jobs SET status='unknown',error_code='interrupted' WHERE status='sending' AND job_ref IS NULL")
  route('/fax/config','POST',async(q,a)=>{
    manager(a)
    if(!providers.includes(q.provider)||!e164.test(q.from)||!q.token)reject('fax_configuration','请核对线路、密钥与 E.164 号码')
    if(q.provider==='telnyx'&&(!q.connection_id||Buffer.from(q.public_key||'','base64').length!==32))reject('fax_configuration','请核对连接 ID 与 Ed25519 公钥')
    if(q.provider==='clicksend'&&(!q.username||!q.from_email||q.legacy!==true))reject('clicksend_unavailable','ClickSend 新账号未开放传真，须确认原有线路')
    const ref='cases.fax.'+randomUUID(),old=accountRef(db,a.organizationId,q.provider)
    await key('set',ref,JSON.stringify(q))
    db.prepare('INSERT OR REPLACE INTO fax_accounts VALUES(?,?,?)').run(a.organizationId,q.provider,ref)
    if(old)await key('delete',old)
    return {configured:true}
  })
  route('/fax','GET',async(q,a)=>{
    await access.must(q.case_id)
    return {items:db.prepare('SELECT * FROM fax_jobs WHERE case_id=? AND org=? ORDER BY created_at DESC').all(q.case_id,a.organizationId).map(r=>viewJob(db,r))}
  })
  route('/fax/preview','POST',(q,a)=>previewFax(s,q,a))
  route('/fax/send','POST',(q,a,signal)=>sendFax(s,q,a,signal))
  route('/fax/resolve','POST',async(q,a)=>{
    const row=await authorizeJob(s,q,a)
    if(row.status!=='unknown'||q.checked!==true||!['delivered','failed'].includes(q.status))reject('fax_verify','须先人工核对服务方记录')
    return {job:updateJob(db,q.id,q.status,'manual:'+a.principalId)}
  })
  apiRoute('/fax/callback/telnyx',['POST'],req=>telnyxCallback(s,req))
  route('/fax/callback/clicksend','POST',async(q,a,signal)=>{
    const row=await authorizeJob(s,q,a)
    if(row.provider!=='clicksend'||!row.job_ref)reject('fax_missing','无对应传真')
    const c=await readCredentials(key,row.credential)
    const response=await http('https://rest.clicksend.com/v3/fax/receipts/'+encodeURIComponent(row.job_ref),{signal,headers:{authorization:basic(c)}})
    const {data}=await response.json()
    if(!response.ok||data?.message_id!==row.job_ref)reject('fax_unverified','回执未核实')
    const state=String(data.status).toLowerCase()
    return {job:['delivered','failed'].includes(state)?updateJob(db,row.id,state,'provider','clicksend:'+row.job_ref+':'+state):viewJob(db,row)}
  })
}
