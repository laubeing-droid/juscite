import {randomUUID,randomBytes,createHash,createCipheriv,createDecipheriv} from 'node:crypto'
import {dateOnly,fail,scopeFor,transaction} from './intake-requests.js'
const nonce=()=>randomBytes(32).toString('base64url')
const hash=value=>createHash('sha256').update(value).digest('hex')
const deny=()=>fail('凭据无效、权限不足或已撤销',403)
const idPattern=/^[a-zA-Z0-9_-]{1,60}$/
const validId=s=>typeof s==='string'&&idPattern.test(s)&&!Object.hasOwn(Object.prototype,s)&&!['owner','observer','lawyer'].includes(s)
const roles=['client','lawyer','observer']
export function createInterviewsService(db,{now=Date.now}={}){
  db.exec(`CREATE TABLE IF NOT EXISTS interview_forms(id TEXT PRIMARY KEY,title TEXT,definition_json TEXT,definition_revision INTEGER,
    allow_anonymous INTEGER,allowed_roles_json TEXT,case_id TEXT,consultation_id TEXT,scope TEXT,owner TEXT,expires_at INTEGER,retention_ms INTEGER,revision INTEGER);
    CREATE TABLE IF NOT EXISTS interview_sessions(id TEXT PRIMARY KEY,form_id TEXT,form_revision INTEGER,current_question INTEGER,
      answers_json TEXT,answers_history_json TEXT,state TEXT,revision INTEGER,updated_at INTEGER,snapshot TEXT);
    CREATE TABLE IF NOT EXISTS interview_participants(session_id TEXT,principal TEXT,role TEXT,joined_at INTEGER,left_at INTEGER,
      credential_hash TEXT UNIQUE,account TEXT,PRIMARY KEY(session_id,principal));
    CREATE TABLE IF NOT EXISTS interview_chat(session_id TEXT,message_id TEXT PRIMARY KEY,sender_principal TEXT,scope TEXT,recipient TEXT,body TEXT,created_at INTEGER);
    CREATE TABLE IF NOT EXISTS interview_presence(session_id TEXT,principal TEXT,seen_at INTEGER,PRIMARY KEY(session_id,principal));
    CREATE TABLE IF NOT EXISTS interview_stash(code_hash TEXT PRIMARY KEY,ciphertext BLOB,iv BLOB,tag BLOB,expires_at INTEGER,one_time INTEGER,
      consumed_at INTEGER,resource_id TEXT,resource_revision INTEGER,created_by TEXT,resource_type TEXT);
    CREATE TABLE IF NOT EXISTS interview_role_events(session_id TEXT,actor TEXT,action TEXT,detail TEXT,created_at INTEGER);
    CREATE TABLE IF NOT EXISTS interview_verifications(session_id TEXT,revision INTEGER,actor TEXT,reference TEXT,decision TEXT,created_at INTEGER);
    CREATE TABLE IF NOT EXISTS interview_supplements(session_id TEXT,question TEXT);
    CREATE TABLE IF NOT EXISTS interview_media(id TEXT PRIMARY KEY,session_id TEXT,name TEXT,mime TEXT,bytes BLOB,revision INTEGER,principal TEXT,created_at INTEGER);`)
  const draft=new Map()
  const event=(id,actor,action,detail)=>db.prepare('INSERT INTO interview_role_events VALUES(?,?,?,?,?)').run(id,actor,action,JSON.stringify(detail),now())
  function publish(scope,owner,q){
    const id=randomUUID(),questions=q.questions,ids=new Set()
    if(!q.title?.trim()||!Array.isArray(questions)||!questions.length||questions.length>200||!Number.isSafeInteger(q.retentionHours)||q.retentionHours<1||q.retentionHours>8760||!Number.isSafeInteger(q.expiresAt)||q.expiresAt<=now())fail('请配置有效问卷、过期时间和暂存时长')
    for(const t of questions){
      if(!validId(t.id)||ids.has(t.id)||!t.label?.trim()||!['text','boolean','number','choice','date','list','file','signature'].includes(t.type)
        ||t.role&&!(t.role==='lawyer'||validId(t.role))||t.type==='choice'&&(!Array.isArray(t.options)||!t.options.length)
        ||t.principal&&typeof t.principal!=='string')fail('题目标识、角色或类型无效')
      ids.add(t.id)
    }
    const allowed=[...new Set([...roles,...questions.map(t=>t.role).filter(Boolean)])]
    db.prepare('INSERT INTO interview_forms(id,title,definition_json,definition_revision,allow_anonymous,allowed_roles_json,case_id,consultation_id,scope,owner,expires_at,retention_ms,revision) VALUES(?,?,?,1,?,?,?,?,?,?,?,?,1)').run(id,q.title,JSON.stringify(questions),q.allowAnonymous===true?1:0,JSON.stringify(allowed),JSON.parse(scope)[1],q.consultationId||'',scope,owner,q.expiresAt,q.retentionHours*3600000)
    return {id}
  }
  function form(id){
    const row=db.prepare('SELECT * FROM interview_forms WHERE id=?').get(id)
    if(!row||row.expires_at<=now())deny()
    return row
  }
  function identity(session,a,allowClosed=false){
    const s=db.prepare('SELECT * FROM interview_sessions WHERE id=?').get(session)
    if(!s||s.state==='revoked'||!allowClosed&&s.state!=='active')deny()
    const f=form(s.form_id)
    let p
    if(a.token)p=db.prepare('SELECT * FROM interview_participants WHERE session_id=? AND credential_hash=? AND left_at IS NULL').get(session,hash(a.token))
    else if(a.scope===f.scope&&a.id)p=db.prepare('SELECT * FROM interview_participants WHERE session_id=? AND account=? AND left_at IS NULL').get(session,a.id)
    if(!p||s.form_revision!==f.definition_revision)deny()
    return {s,f,p,questions:JSON.parse(f.definition_json).concat(db.prepare('SELECT question FROM interview_supplements WHERE session_id=? ORDER BY rowid').all(session).map(row=>JSON.parse(row.question))),owner:p.role==='owner',lawyer:['owner','lawyer'].includes(p.role),observer:p.role==='observer'}
  }
  function add(id,role,account,token){
    const principal=randomUUID()
    if(account&&db.prepare('SELECT 1 FROM interview_participants WHERE session_id=? AND account=? AND left_at IS NULL').get(id,account))fail('参与人已存在',409)
    db.prepare('INSERT INTO interview_participants VALUES(?,?,?,?,NULL,?,?)').run(id,principal,role,now(),token?hash(token):null,account||null)
    return principal
  }
  function start(formId,a={}){
    const f=form(formId),guest=!a.id,id=randomUUID()
    if(guest?!f.allow_anonymous:f.scope!==a.scope||f.owner!==a.id)deny()
    const token=guest?nonce():null
    transaction(db,()=>{
      db.prepare("INSERT INTO interview_sessions(id,form_id,form_revision,current_question,answers_json,answers_history_json,state,revision,updated_at,snapshot) VALUES(?,?,?,0,'{}','[]','active',1,?,NULL)").run(id,f.id,f.definition_revision,now())
      const owner=add(id,'owner',f.owner)
      if(guest)add(id,'client',null,token)
      event(id,owner,'start',{guest})
    })
    return {sessionId:id,...(token?{token}:{})}
  }
  const readable=(ctx,t)=>ctx.owner||(!t.hidden&&!t.sensitive&&!t.role&&!t.principal)||(!ctx.observer&&
    (t.principal?t.principal===ctx.p.principal||!!ctx.p.account&&t.principal===ctx.p.account:t.role?t.role===ctx.p.role:ctx.lawyer))
  const writable=(ctx,t)=>!ctx.observer&&readable(ctx,t)&&(!t.principal||t.principal===ctx.p.principal||t.principal===ctx.p.account)
    &&(!t.role||t.role===ctx.p.role||ctx.owner&&t.role==='lawyer')
  function monitorState(session,a){
    const ctx=identity(session,a,true),{s,p,f,questions,observer,owner,lawyer}=ctx
    const allowed=questions.filter(t=>readable(ctx,t)),visible=new Set(allowed.map(t=>t.id))
    const active=db.prepare('SELECT p.principal,p.role,t.seen_at FROM interview_participants p LEFT JOIN interview_presence t ON p.session_id=t.session_id AND p.principal=t.principal WHERE p.session_id=? AND p.left_at IS NULL').all(session)
      .map(r=>({...r,online:!!r.seen_at&&now()-r.seen_at<45000}))
    const history=JSON.parse(s.answers_history_json).filter(h=>visible.has(h.id))
    const transient=[...draft.values()].filter(t=>t.sessionId===session&&visible.has(t.id)&&now()-t.at<30000&&active.some(p=>p.principal===t.by))
    const current=questions[s.current_question]
    const view={sessionId:session,title:f.title,role:p.role,principal:p.principal,revision:s.revision,state:s.state,step:s.current_question+1,
      count:questions.length,updatedAt:s.updated_at,stale:now()-Math.max(s.updated_at,...active.filter(t=>t.principal!==p.principal).map(t=>t.seen_at||0))>=45000,
      current:current&&visible.has(current.id)?current:null,waitingFor:current&&!writable(ctx,current)?current.role||'指定参与人':null,
      questions:allowed,answers:Object.fromEntries(Object.entries(JSON.parse(s.answers_json)).filter(([id])=>visible.has(id))),
      history,transient,participants:active,partners:active.filter(t=>t.online&&t.principal!==p.principal&&t.role!=='observer').length,
      verified:false}
    if(lawyer)view.verifications=db.prepare('SELECT * FROM interview_verifications WHERE session_id=?').all(session)
    if(owner){
      view.snapshot=s.snapshot?JSON.parse(s.snapshot):null
      view.events=db.prepare('SELECT * FROM interview_role_events WHERE session_id=? ORDER BY rowid').all(session)
    }
    return view
  }
  function participants(a,q){
    const {owner,p,f}=identity(q.sessionId,a),id=q.sessionId
    if(q.action==='request_control'){
      event(id,p.principal,'requested_control',{})
      return {requested:true}
    }
    if(!owner)deny()
    return transaction(db,()=>{
      if(['remove','upgrade'].includes(q.action)){
        const target=db.prepare("SELECT * FROM interview_participants WHERE session_id=? AND principal=? AND left_at IS NULL AND role!='owner'").get(id,q.principal)
        if(!target)deny()
        if(q.action==='remove'){
          db.prepare('UPDATE interview_participants SET left_at=?,credential_hash=NULL WHERE session_id=? AND principal=?').run(now(),id,q.principal)
          draft.delete(q.principal)
        }else{
          if(!q.account||db.prepare('SELECT 1 FROM interview_participants WHERE session_id=? AND account=? AND left_at IS NULL').get(id,q.account))deny()
          db.prepare('UPDATE interview_participants SET account=?,credential_hash=NULL WHERE session_id=? AND principal=?').run(q.account,id,q.principal)
        }
        event(id,p.principal,q.action,{principal:q.principal})
        return {changed:true}
      }
      if(!JSON.parse(f.allowed_roles_json).includes(q.role)||q.role==='lawyer'&&!q.account)deny()
      const token=q.account?null:nonce()
      const principal=add(id,q.role,q.account,token)
      event(id,p.principal,'grant',{principal,role:q.role})
      return {principal,token,sessionId:id}
    })
  }
  function presence(a,q){
    const ctx=identity(q.sessionId,a),{p}=ctx
    if(q.share===true){
      const t=ctx.questions.find(t=>t.id===q.id)
      if(!t||!writable(ctx,t))deny()
      draft.set(p.principal,{sessionId:q.sessionId,id:t.id,value:q.value,transient:true,by:p.principal,at:now()})
    }else if(q.share===false)draft.delete(p.principal)
    db.prepare('INSERT OR REPLACE INTO interview_presence VALUES(?,?,?)').run(q.sessionId,p.principal,now())
    return {saved:true}
  }
  function chat(a,q){
    const {p,lawyer,observer,s}=identity(q.sessionId,a,true)
    if(observer)deny()
    const id=q.sessionId
    if(q.body!==undefined){
      if(s.state!=='active'||!q.body.trim()||q.body.length>10000||!['all','direct','lawyers'].includes(q.scope)||q.scope==='lawyers'&&!lawyer)deny()
      if(q.scope==='direct'&&!db.prepare("SELECT 1 FROM interview_participants WHERE session_id=? AND principal=? AND left_at IS NULL AND role!='observer'").get(id,q.recipient))deny()
      db.prepare('INSERT INTO interview_chat VALUES(?,?,?,?,?,?,?)').run(id,randomUUID(),p.principal,q.scope,q.scope==='direct'?q.recipient:null,q.body,now())
    }
    const items=db.prepare(`SELECT rowid seq,* FROM interview_chat WHERE session_id=? AND rowid>? AND
      (scope='all' OR (scope='lawyers' AND ?) OR (scope='direct' AND (recipient=? OR sender_principal=?))) ORDER BY rowid LIMIT 100`)
      .all(id,Number(q.after)||0,lawyer?1:0,p.principal,p.principal)
    return {items,after:items.at(-1)?.seq||Number(q.after)||0}
  }
  function media(a,id,files){
    const {p,observer}=identity(id,a)
    if(observer||files.length>10)deny()
    return files.map(f=>{
      if(!f.bytes?.length||f.bytes.length>16*1024*1024)fail('附件过大或为空')
      const ref=randomUUID()
      db.prepare('INSERT INTO interview_media VALUES(?,?,?,?,?,1,?,?)').run(ref,id,String(f.name||'附件').slice(0,128),f.mime||'application/octet-stream',f.bytes,p.principal,now())
      return {id:ref,revision:1}
    })
  }
  function answer(a,q){
    const ctx=identity(q.sessionId,a),{p,s,questions,observer}=ctx
    if(observer)deny()
    if(s.revision!==q.expectedRevision)fail('问卷版本冲突',409)
    const answers=JSON.parse(s.answers_json),history=JSON.parse(s.answers_history_json)
    let idx=q.action==='back'?Math.max(0,s.current_question-1):q.id?questions.findIndex(t=>t.id===q.id):s.current_question
    const t=questions[idx]
    if(!t||!writable(ctx,t))deny()
    if(q.action!=='back'){
      const value=q.value,withdrawn=q.action==='withdraw',skip=q.action==='skip'
      if(skip&&t.required)fail('此题不允许跳过')
      if(!withdrawn&&!skip){
        if(t.type==='signature')fail('签名须在网页端完成，不接受短信代签')
        if(t.type==='text'&&typeof value!=='string'||t.type==='boolean'&&typeof value!=='boolean'||t.type==='number'&&!Number.isFinite(value)
          ||t.type==='list'&&(!Array.isArray(value)||!value.every(x=>typeof x==='string'))
          ||t.type==='date'&&!dateOnly(value)||t.type==='choice'&&!t.options.includes(value)||t.required&&value==='')fail('答案类型不符')
        if(t.type==='file'&&(!Array.isArray(value)||!value.length||!value.every(ref=>db.prepare('SELECT 1 FROM interview_media WHERE session_id=? AND principal=? AND id=? AND revision=?').get(s.id,p.principal,ref.id,ref.revision))))deny()
        answers[t.id]=value
      }else delete answers[t.id]
      history.push({id:t.id,by:p.principal,at:now(),value:withdrawn||skip?null:value,withdrawn,skip,raw:q.raw??null})
      if(!withdrawn)idx++
    }
    if(!db.prepare('UPDATE interview_sessions SET answers_json=?,answers_history_json=?,revision=revision+1,current_question=?,updated_at=? WHERE id=? AND revision=?').run(JSON.stringify(answers),JSON.stringify(history),idx,now(),s.id,s.revision).changes)fail('版本冲突',409)
    draft.delete(p.principal)
    return monitorState(s.id,a)
  }
  function complete(a,q){
    const ctx=identity(q.sessionId,a,true),{s,p,f,owner,questions}=ctx
    if(!owner)deny()
    if(q.action==='verify'){
      const msg=chat(a,{sessionId:s.id,after:(q.seq||1)-1}).items.find(m=>m.message_id===q.messageId)
      if(!msg&&!questions.some(t=>t.id===q.id&&Object.hasOwn(JSON.parse(s.answers_json),t.id)))fail('请选择已有回答或消息')
      if(!q.decision?.trim())fail('请填写核验判断')
      db.prepare('INSERT INTO interview_verifications VALUES(?,?,?,?,?,?)').run(s.id,s.revision,p.principal,msg?.message_id||q.id,q.decision,now())
      return {recorded:true}
    }
    if(s.revision!==q.expectedRevision||s.state!=='active')fail('版本已变',409)
    if(q.action==='supplement'){
      if(typeof q.label!=='string'||!q.label.trim()||q.label.length>2000||questions.length>=200)fail('请检查补问内容与题数')
      const t={id:'extra_'+randomUUID(),type:'text',role:'client',label:q.label,required:true}
      return transaction(db,()=>{
        if(!db.prepare("UPDATE interview_sessions SET revision=revision+1,updated_at=? WHERE id=? AND revision=? AND state='active'").run(now(),s.id,s.revision).changes)fail('版本已变',409)
        db.prepare('INSERT INTO interview_supplements VALUES(?,?)').run(s.id,JSON.stringify(t))
        event(s.id,p.principal,'supplement',{id:t.id})
        return {id:t.id}
      })
    }
    const revoke=q.action==='revoke'
    if(!revoke&&questions.some(t=>t.required&&!Object.hasOwn(JSON.parse(s.answers_json),t.id)))fail('仍有必答项')
    const snapshot=JSON.stringify({questions,answers:JSON.parse(s.answers_json),definitionRevision:f.definition_revision,revision:s.revision,verified:false})
    db.prepare('UPDATE interview_sessions SET state=?,revision=revision+1,snapshot=?,updated_at=? WHERE id=?').run(revoke?'revoked':'completed',snapshot,now(),s.id)
    event(s.id,p.principal,revoke?'revoke':'complete',{})
    return {state:revoke?'revoked':'completed'}
  }
  function createStash(a,q){
    const {p,f,s,observer}=identity(q.sessionId,a)
    if(observer)deny()
    const code=nonce(),secret=nonce(),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(secret,'base64url'),iv)
    const view=monitorState(s.id,a)
    const payload=JSON.stringify({sessionId:s.id,revision:s.revision,answers:view.answers,step:view.step})
    cipher.setAAD(Buffer.from(code))
    const ciphertext=Buffer.concat([cipher.update(payload),cipher.final()])
    const expires=Math.min(f.expires_at,now()+f.retention_ms)
    db.prepare("INSERT INTO interview_stash VALUES(?,?,?,?,?,?,NULL,?,?,?,'interview')").run(hash(code),ciphertext,iv,cipher.getAuthTag(),expires,q.reusable===true?0:1,s.id,s.revision,p.principal)
    return {code,secret,expires}
  }
  function consumeStash(a,q,extend=false){
    return transaction(db,()=>{
      const {p,f,s}=identity(q.sessionId,a)
      const row=db.prepare('SELECT * FROM interview_stash WHERE code_hash=? AND resource_id=? AND created_by=? AND consumed_at IS NULL AND expires_at>?').get(hash(q.code),s.id,p.principal,now())
      if(!row||row.resource_revision!==s.revision)deny()
      let payload
      try{
        if(!/^[\w-]{43}$/.test(q.secret)||Buffer.from(q.secret,'base64url').toString('base64url')!==q.secret)deny()
        const d=createDecipheriv('aes-256-gcm',Buffer.from(q.secret,'base64url'),row.iv)
        d.setAAD(Buffer.from(q.code))
        d.setAuthTag(row.tag)
        payload=JSON.parse(Buffer.concat([d.update(row.ciphertext),d.final()]))
      }catch{deny()}
      if(extend){
        const expires=Math.min(now()+f.retention_ms,f.expires_at)
        db.prepare('UPDATE interview_stash SET expires_at=? WHERE code_hash=?').run(expires,row.code_hash)
        return {expires}
      }
      if(row.one_time)db.prepare('UPDATE interview_stash SET consumed_at=?,ciphertext=NULL,iv=NULL,tag=NULL WHERE code_hash=?').run(now(),row.code_hash)
      return payload
    })
  }
  function index(scope,actorId){
    const forms=db.prepare('SELECT id,title,expires_at,allow_anonymous,definition_revision FROM interview_forms WHERE scope=? AND owner=? ORDER BY rowid DESC').all(scope,actorId)
    const sessions=db.prepare(`SELECT s.id,f.title,s.state,p.role,s.revision,s.updated_at FROM interview_sessions s JOIN interview_forms f ON f.id=s.form_id
      JOIN interview_participants p ON p.session_id=s.id WHERE f.scope=? AND p.account=? AND p.left_at IS NULL AND s.state!='revoked' ORDER BY s.updated_at DESC`).all(scope,actorId)
    return {forms,sessions}
  }
  function download(a,q){
    const view=monitorState(q.sessionId,a)
    if(!view.questions.some(t=>t.type==='file'&&view.answers[t.id]?.some(r=>r.id===q.fileId&&r.revision===q.revision)))deny()
    const row=db.prepare('SELECT * FROM interview_media WHERE id=? AND session_id=? AND revision=?').get(q.fileId,q.sessionId,q.revision)
    if(!row)deny()
    return {base64:Buffer.from(row.bytes).toString('base64'),name:row.name}
  }
  const perform=(a,q)=>{
    const actions={
      monitor:()=>monitorState(q.sessionId,a),answer:()=>answer(a,q),presence:()=>presence(a,q),chat:()=>chat(a,q),
      stash:()=>createStash(a,q),consume:()=>consumeStash(a,q),extend:()=>consumeStash(a,q,true),
      download:()=>download(a,q),request_control:()=>participants(a,{...q,action:'request_control'}),
      upload:()=>transaction(db,()=>({files:media(a,q.sessionId,q.files.map(f=>({name:f.name,mime:f.mime,bytes:Buffer.from(f.base64,'base64')})))}))
    }
    if(!Object.hasOwn(actions,q.op))deny()
    return actions[q.op]()
  }
  return {publish,index,form,start,identity,monitorState,participants,chat,presence,media,answer,complete,createStash,consumeStash,perform,download}
}

export function mountCollaboration(comms){
  const service=createInterviewsService(comms.db)
  const route=(path,method,permission,fn)=>comms.route('/interviews/'+path,method,async(q,a)=>{
    const actor={scope:await scopeFor(comms,q,a,permission),id:a.principalId}
    return fn(actor,q)
  })
  route('forms','GET','view',a=>({...service.index(a.scope,a.id),publicOrigin:process.env.JUSCITE_SHARING_ENABLED==='1'?process.env.JUSCITE_INTAKE_GATEWAY:''}))
  route('forms/create','POST','manage',(a,q)=>service.publish(a.scope,a.id,q))
  route('sessions','POST','edit',(a,q)=>service.start(q.formId,a))
  route('participants','POST','manage',async(a,q)=>{
    if(q.account){
      if(!q.caseId||!comms.access.team)deny()
      const {members}=await comms.internal('workspace/team/members')
      if(!members.some(m=>m.id===q.account&&!m.disabledAt))deny()
    }
    return service.participants(a,q)
  })
  route('complete','POST','manage',service.complete)
  route('monitor','GET','view',(a,q)=>service.monitorState(q.sessionId,a))
  for(const [path,op] of [['sessions/answer','answer'],['chat','chat'],['presence','presence'],['stash','stash'],['stash/consume','consume'],['stash/extend','extend'],['upload','upload'],['download','download'],['request-control','request_control']]){
    route(path,'POST',['presence','request_control'].includes(op)?'view':op==='download'?'export':'edit',(a,q)=>service.perform(a,{...q,op}))
  }
  return service
}
