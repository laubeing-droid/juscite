import {createHmac,randomUUID} from 'node:crypto'
import {equal} from './upstream/intake-channels/index.js'
import {fail,transaction} from './intake-requests.js'

export function twilioSignature(url,params,token){
  let data=url
  for(const key of [...new Set(params.keys())].sort())
    for(const value of [...new Set(params.getAll(key))].sort())data+=key+value
  return createHmac('sha1',token).update(data).digest('base64')
}

const xml=text=>'<Response><Message>'+text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</Message></Response>'
const reply=body=>new Response(body,{headers:{'content-type':'text/xml;charset=utf-8','cache-control':'no-store'}})

function checkForm(service,scope,id,owner){
  const f=service.form(id)
  if(!f.allow_anonymous||scope!==f.scope||owner&&owner!==f.owner)fail('此问卷未开放',403)
  return f
}

async function fetchMedia(params,one,conf,sid,read){
  const count=Number(params.get('NumMedia')||0),files=[]
  if(!Number.isInteger(count)||count<0||count>10)fail('附件数量不符')
  for(let i=0;i<count;i++){
    const target=new URL(one('MediaUrl'+i))
    const prefix='/2010-04-01/Accounts/'+conf.accountSid+'/Messages/'+sid+'/Media/'
    if(target.origin!=='https://api.twilio.com'||!target.pathname.startsWith(prefix)||!/^ME[A-Za-z0-9]+$/.test(target.pathname.slice(prefix.length))||target.search||target.hash||target.username||target.password)fail('附件来源不符',403)
    files.push({name:target.pathname.split('/').at(-1),mime:one('MediaContentType'+i),bytes:await read(target.href)})
  }
  return files
}

function applySmsStep(s,{c,row,sender,sid,raw,text,value,cmd,stamp,stale,files}){
  const {db,service,now}=s, conf=c.config
  let sessionId=row?.session_id,actor=row?.actor,output=''
  if(!sessionId){
    sessionId=service.start(conf.formId).sessionId; actor='sms:'+randomUUID()
    db.prepare("UPDATE interview_participants SET credential_hash=NULL,account=? WHERE session_id=? AND role='client'").run(actor,sessionId)
  }
  const a={scope:c.scope,id:actor},info=service.monitorState(sessionId,a)
  const save=(message,exit=false)=>{
    const body=xml(message)
    db.prepare('INSERT INTO sms_inbound VALUES(?,?,?,?,?,?,?)').run(c.kind,sid,raw.toString(),sessionId,c.id,body,now())
    if(exit)db.prepare('DELETE FROM sms_sessions WHERE channel=? AND sender=?').run(c.id,sender)
    else db.prepare('INSERT OR REPLACE INTO sms_sessions VALUES(?,?,?,?,?)').run(c.id,sender,sessionId,actor,Math.max(row?.last_at||0,stamp||now()))
    return reply(body)
  }
  if(stale)return save('较早的消息未推进问卷。')
  if(cmd==='exit'){db.prepare("UPDATE interview_sessions SET state='revoked',revision=revision+1 WHERE id=? AND state='active'").run(sessionId);return save('已退出。',true)}
  let state=info
  if(['help','?','question'].includes(cmd))output='回复 back 返回，skip 跳过，exit 退出。'
  else if(cmd==='back'||cmd==='skip'||info.current&&info.current.type!=='signature'){
    try{
      let answer=text
      const type=info.current?.type
      if(cmd!=='back'&&cmd!=='skip'){
        if(type==='boolean')answer=['yes','true','是','1'].includes(cmd)?true:['no','false','否','0'].includes(cmd)?false:null
        if(type==='number')answer=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)?Number(value):null
        if(type==='choice'&&/^[1-9]\d*$/.test(value))answer=info.current.options[Number(value)-1]
        if(type==='list')answer=value.split(/[,，]/)
        if(type==='file')answer=service.media(a,sessionId,files)
      }
      state=service.answer(a,{sessionId,expectedRevision:info.revision,value:answer,raw:text,action:['back','skip'].includes(cmd)?cmd:'answer'})
    }catch(e){if(![400,403].includes(e.status))throw e;output='输入不符合题目要求，请重试。'}
  }
  const t=state.current
  if(t?.type==='signature')output+='签名请用网页端联系律师，短信不代签。'
  output+=state.waitingFor?'等待 '+state.waitingFor:t?t.label+(t.options?' '+t.options.join(' / '):''):'已保存，待律师核验。'
  return save(output)
}

async function receiveSms(s,c,url,headers,raw,secret,read){
  if(!/^application\/x-www-form-urlencoded\b/i.test(headers.get('content-type')||''))fail('仅接受表单回调',403)
  const params=new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(raw))
  if(!equal(headers.get('x-twilio-signature'),twilioSignature(url,params,secret)))fail('签名不符',403)
  const one=k=>{if(params.getAll(k).length!==1)fail('缺少或重复字段',403);return params.get(k)}
  const sender=one('From'),sid=one('MessageSid'),text=one('Body'),value=text.trim(),cmd=value.toLowerCase(),conf=c.config
  if(!sid||!sender||one('To')!==conf.number||one('AccountSid')!==conf.accountSid||sender.startsWith('whatsapp:')!==(c.kind==='whatsapp'))fail('渠道不符',403)
  const old=s.db.prepare('SELECT * FROM sms_inbound WHERE provider=? AND message_sid=?').get(c.kind,sid)
  if(old){if(old.channel!==c.id||old.payload!==raw.toString())fail('短信标识冲突',409);return reply(old.response)}
  checkForm(s.service,c.scope,conf.formId)
  const lock=c.id+':'+sender
  if(s.busy.has(lock))fail('该号码正在答题',409)
  s.busy.add(lock)
  try{
    const row=s.db.prepare('SELECT * FROM sms_sessions WHERE channel=? AND sender=?').get(c.id,sender)
    const stamp=Number(headers.get('x-juscite-timestamp'))*1000, stale=row&&Number.isFinite(stamp)&&stamp<row.last_at
    const files=!stale?await fetchMedia(params,one,conf,sid,read):[]
    checkForm(s.service,c.scope,conf.formId)
    return transaction(s.db,()=>applySmsStep(s,{c,row,sender,sid,raw,text,value,cmd,stamp,stale,files}))
  }finally{s.busy.delete(lock)}
}

export function createInterviewChannels(db,service,{now=Date.now}={}){
  db.exec(`CREATE TABLE IF NOT EXISTS sms_inbound(provider TEXT,message_sid TEXT,payload TEXT,session_id TEXT,channel TEXT,response TEXT,received_at INTEGER,PRIMARY KEY(provider,message_sid));
    CREATE TABLE IF NOT EXISTS sms_sessions(channel TEXT,sender TEXT,session_id TEXT,actor TEXT,last_at INTEGER,PRIMARY KEY(channel,sender));`)
  const s={db,service,now,busy:new Set()}
  return {
    receive:(c,url,headers,raw,secret,read)=>receiveSms(s,c,url,headers,raw,secret,read),
    history:scope=>db.prepare('SELECT i.channel,i.message_sid,i.provider,i.session_id,i.payload,i.received_at FROM sms_inbound i JOIN intake_channels c ON c.id=i.channel WHERE c.scope=? ORDER BY i.rowid DESC LIMIT 100').all(scope),
    form:(scope,id,owner)=>checkForm(service,scope,id,owner),
  }
}
