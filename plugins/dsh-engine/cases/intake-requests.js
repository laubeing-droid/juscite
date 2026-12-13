import {mkdirSync,writeFileSync,realpathSync,readFileSync} from 'node:fs'
import {join,extname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'

export const fail=(message='操作参数无效',status=400)=>reject(status===403?'forbidden':status===409?'revision_conflict':'intake_invalid',message,status)
export function transaction(db,fn){
  if(db.isTransaction)return fn()
  db.exec('BEGIN IMMEDIATE')
  try{const result=fn();db.exec('COMMIT');return result}
  catch(e){db.exec('ROLLBACK');throw e}
}
export function dateOnly(value){
  if(!value)return ''
  if(!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)fail('目标日期无效')
  return value
}
export async function scopeFor(comms,q,actor,permission='view'){
  const caseId=q.caseId||''
  if(caseId)await comms.access.must(caseId,permission)
  return JSON.stringify([actor.organizationId,caseId,caseId?'':actor.principalId])
}
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value
const day=86400000
const localDay=(t,tz)=>new Intl.DateTimeFormat('sv-SE',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(t)
const monday=(t,tz)=>{
  const d=new Date(localDay(t,tz))
  return new Date(+d-(d.getUTCDay()+6)%7*day).toISOString().slice(0,10)
}
const transitions={
  wait:{new:'waiting'},resume:{waiting:'new'},resolve:{new:'resolved',waiting:'resolved'},
  close:{resolved:'closed'},cancel:{new:'cancelled',waiting:'cancelled'},
  reopen:{resolved:'new',cancelled:'new',closed:'new'}
}
export function createIntakeRequestsService(db,{now=Date.now}={}){
  db.exec(`CREATE TABLE IF NOT EXISTS legal_service_requests(
    id TEXT PRIMARY KEY,scope TEXT,subject TEXT,requester TEXT,target_date TEXT,assignee TEXT,state TEXT,
    case_id TEXT,lawyer_notes TEXT DEFAULT '',resolution TEXT DEFAULT '',internal_only INTEGER DEFAULT 1,
    revision INTEGER DEFAULT 1,created_at INTEGER,updated_at INTEGER,seen_at INTEGER DEFAULT 0,
    stop_asking INTEGER DEFAULT 0,source_id TEXT,issue_ref TEXT);
    CREATE INDEX IF NOT EXISTS service_scope ON legal_service_requests(scope,updated_at,id);
    CREATE TABLE IF NOT EXISTS intake_messages(request_id TEXT,channel TEXT,message_id TEXT,sender TEXT,
      body TEXT,attachments_json TEXT,created_at INTEGER,PRIMARY KEY(request_id,channel,message_id));
    CREATE TABLE IF NOT EXISTS intake_events(id INTEGER PRIMARY KEY,request_id TEXT,action TEXT,actor TEXT,revision INTEGER,created_at INTEGER,detail TEXT);
    CREATE TABLE IF NOT EXISTS intake_command_receipts(scope TEXT,command_key TEXT,content TEXT,result TEXT,PRIMARY KEY(scope,command_key));
    CREATE TABLE IF NOT EXISTS intake_replies(request_id TEXT,command_key TEXT,content TEXT,status TEXT,result TEXT,PRIMARY KEY(request_id,command_key));
    CREATE TABLE IF NOT EXISTS intake_threads(scope TEXT,channel TEXT,thread_key TEXT,request_id TEXT,PRIMARY KEY(scope,channel,thread_key));
    CREATE TABLE IF NOT EXISTS intake_handoffs(original TEXT PRIMARY KEY,document TEXT,revision INTEGER,status TEXT);
    CREATE TABLE IF NOT EXISTS intake_originals(id TEXT PRIMARY KEY,scope TEXT,resource_id TEXT,name TEXT,mime TEXT,bytes BLOB,revision INTEGER,UNIQUE(scope,resource_id));`)
  const query=`SELECT r.*,coalesce((SELECT max(m.created_at) FROM intake_messages m WHERE m.request_id=r.id),0) AS latest FROM legal_service_requests r`
  function get(scope,id){
    const row=db.prepare(query+' WHERE scope=? AND id=?').get(scope,id)
    if(!row)fail('服务请求不存在',404)
    return {...row,newReply:row.latest>row.seen_at}
  }
  function detail(scope,id){
    const row=get(scope,id)
    return {request:row,messages:db.prepare('SELECT * FROM intake_messages WHERE request_id=? ORDER BY created_at,rowid').all(id).map(({attachments_json,...m})=>({...m,attachments:JSON.parse(attachments_json)})),
      events:db.prepare('SELECT * FROM intake_events WHERE request_id=? ORDER BY id').all(id),
      handoffs:db.prepare('SELECT h.* FROM intake_handoffs h JOIN intake_originals o ON o.id=h.original WHERE o.scope=? AND EXISTS (SELECT 1 FROM intake_messages m,json_each(m.attachments_json) j WHERE m.request_id=? AND json_extract(j.value,\'$.id\')=h.original)').all(scope,id),
      replies:db.prepare('SELECT status,result FROM intake_replies WHERE request_id=?').all(id)}
  }
  function command(scope,actor,q){
    if(!q.commandKey||typeof q.commandKey!=='string'||q.commandKey.length>300)fail('缺少命令标识')
    const content=JSON.stringify(canonical({actor,q}))
    return transaction(db,()=>{
      const old=db.prepare('SELECT * FROM intake_command_receipts WHERE scope=? AND command_key=?').get(scope,q.commandKey)
      if(old){
        if(old.content!==content)fail('命令标识已用于其他操作',409)
        return JSON.parse(old.result)
      }
      const time=now(),action=q.action
      let id=q.id
      if(action==='create'){
        if(!q.subject?.trim()||!q.requester?.trim())fail('填写主题与请求人')
        id=randomUUID()
        const caseId=JSON.parse(scope)[1]
        if(q.sourceId&&!db.prepare('SELECT id FROM case_intakes WHERE id=? AND case_id=?').get(q.sourceId,caseId))fail('来件归属不符',403)
        db.prepare("INSERT INTO legal_service_requests(id,scope,subject,requester,target_date,assignee,state,case_id,created_at,updated_at,source_id,issue_ref) VALUES(?,?,?,?,?,?,'new',?,?,?,?,?)")
          .run(id,scope,q.subject,q.requester,dateOnly(q.targetDate),q.assignee||'',caseId,time,time,q.sourceId||'',q.issueRef||'')
      }else{
        const r=get(scope,id)
        if(r.revision!==q.expectedVersion)fail('版本已变，请刷新',409)
        const state=transitions[action]?.[r.state]||(['assign','reschedule','note','stop_asking','update_request'].includes(action)&&r.state)
        if(!state)fail('当前状态无法执行此命令',409)
        const target=action==='reschedule'?dateOnly(q.targetDate):action==='update_request'&&!r.target_date?dateOnly(q.targetDate):r.target_date
        db.prepare('UPDATE legal_service_requests SET state=?,target_date=?,assignee=?,lawyer_notes=?,resolution=?,stop_asking=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
          .run(state,target,action==='assign'?q.assignee||'':r.assignee,action==='note'?q.note:r.lawyer_notes,action==='resolve'?q.resolution||'':r.resolution,action==='stop_asking'?1:r.stop_asking,time,id,r.revision)
      }
      const request=get(scope,id)
      db.prepare('INSERT INTO intake_events(request_id,action,actor,revision,created_at,detail) VALUES(?,?,?,?,?,?)').run(id,action,actor,request.revision,time,JSON.stringify(q))
      const result={request}
      db.prepare('INSERT INTO intake_command_receipts VALUES(?,?,?,?)').run(scope,q.commandKey,content,JSON.stringify(result))
      return result
    })
  }
  function inbox(scope,{channel,threadKey,messageId,sender,body,subject,attachments=[]}){
    if(!channel||!messageId||!threadKey||!sender||typeof body!=='string')fail('缺少稳定来件标识')
    return transaction(db,()=>{
      const find=db.prepare('SELECT request_id FROM intake_threads WHERE scope=? AND channel=? AND thread_key=?')
      const id=find.get(scope,channel,threadKey)?.request_id||command(scope,'inbound',{action:'create',commandKey:'thread:'+JSON.stringify([channel,threadKey]),subject:subject||body.slice(0,80)||'含附件的来件',requester:sender}).request.id
      db.prepare('INSERT OR IGNORE INTO intake_threads VALUES(?,?,?,?)').run(scope,channel,threadKey,id)
      const r=get(scope,id),stamp=Math.max(now(),r.latest+1)
      const added=db.prepare('INSERT OR IGNORE INTO intake_messages VALUES(?,?,?,?,?,?,?)').run(id,channel,messageId,sender,body,JSON.stringify(attachments),stamp).changes
      if(added)db.prepare('UPDATE legal_service_requests SET updated_at=? WHERE id=?').run(stamp,id)
      return {id,added:!!added}
    })
  }
  function seen(scope,{id,seenAt}){
    const r=get(scope,id)
    if(!Number.isSafeInteger(seenAt)||seenAt<0||seenAt>r.latest)fail('未读游标无效')
    db.prepare('UPDATE legal_service_requests SET seen_at=max(seen_at,?) WHERE id=?').run(seenAt,id)
    return {request:get(scope,id)}
  }
  function filter(scope,q){
    const today=localDay(now(),q.tz||'Asia/Taipei')
    const term=(q.search||'').toLowerCase()
    return db.prepare(query+' WHERE scope=?').all(scope).map(r=>({...r,newReply:r.latest>r.seen_at,
      overdue:!!r.target_date&&r.target_date<today&&['new','waiting'].includes(r.state)}))
      .filter(r=>['state','assignee','requester'].every(k=>!q[k]||q[k]===r[k])&&(!q.overdue||r.overdue)&&(!q.newReply||r.newReply)
        &&[r.subject,r.requester,r.assignee,r.issue_ref].some(t=>t.toLowerCase().includes(term)))
  }
  function list(scope,q={}){
    const by=['target_date','created_at'].includes(q.sort)?q.sort:'updated_at'
    const sign=by==='target_date'?1:-1
    const cmp=(a,b)=>sign*(a[by]===b[by]?a.id.localeCompare(b.id):a[by]>b[by]?1:-1)
    const rows=filter(scope,q).sort(cmp),limit=Math.min(100,Math.max(1,Number(q.limit)||30))
    const cursor=q.cursor&&JSON.parse(Buffer.from(q.cursor,'base64url').toString())
    const available=cursor?rows.filter(r=>cmp(r,cursor)>0):rows,items=available.slice(0,limit),last=items.at(-1)
    return {items,total:rows.length,cursor:available.length>limit?Buffer.from(JSON.stringify({[by]:last[by],id:last.id})).toString('base64url'):null}
  }
  function stats(scope,q={}){
    const tz=q.tz||'Asia/Taipei',days=Number(q.days||30)
    if(![7,30,90,365].includes(days))fail('窗口无效')
    const rows=filter(scope,q),start=Date.parse(localDay(now(),tz))-(days-1)*day
    const weeks=new Map(),resolved=new Set(),durations=[]
    for(const r of rows){
      const events=db.prepare("SELECT created_at FROM intake_events WHERE request_id=? AND action='resolve' ORDER BY id").all(r.id)
        .filter(e=>Date.parse(localDay(e.created_at,tz))>=start)
      for(const e of events){
        const week=monday(e.created_at,tz)
        if(!weeks.has(week))weeks.set(week,new Set())
        weeks.get(week).add(r.id);resolved.add(r.id)
      }
      if(r.state==='resolved'&&events.length)durations.push(events.at(-1).created_at-r.created_at)
    }
    durations.sort((a,b)=>a-b)
    const n=durations.length
    return {overdue:rows.filter(r=>r.overdue).length,resolved:resolved.size,medianMs:n?(durations[(n-1)>>1]+durations[n>>1])/2:null,
      weeks:[...weeks].sort().map(([week,ids])=>({week,count:ids.size})),counts:rows.reduce((a,r)=>({...a,[r.state]:(a[r.state]||0)+1}),{})}
  }
  async function reply(scope,q,draft){
    const r=get(scope,q.id)
    if(q.confirm!==true||!q.commandKey||!q.text?.trim()||!q.to||!q.accountId)fail('请核对外部答复、收件人和发件账号')
    const attachments=(q.documents||[]).filter(a=>a.selected===true).map(({id,revision})=>{
      if(!r.case_id||!id||!Number.isSafeInteger(revision)||revision<1)fail('仅接受当前案件固定版本')
      return {id,revision}
    })
    for(const item of q.originals||[]){
      if(!item.selected)continue
      const ref=detail(scope,r.id).messages.flatMap(m=>m.attachments).find(a=>a.id===item.id&&a.revision===item.revision)
      if(!ref)fail('原件不属于本请求',403)
      attachments.push({original:ref.id,revision:ref.revision})
    }
    if(new Set(attachments.map(a=>a.id||a.original)).size!==attachments.length)fail('重复选择文书')
    const thread=db.prepare('SELECT thread_key,channel FROM intake_threads WHERE request_id=?').get(r.id)
    const imap=thread&&db.prepare("SELECT 1 FROM intake_channels WHERE id=? AND scope=? AND kind='imap' AND json_extract(config,'$.accountId')=?").get(thread.channel,scope,q.accountId)
    const payload={...(imap?{thread_id:thread.thread_key}:{}),account_id:q.accountId,case_id:r.case_id,to:q.to,subject:r.subject,cc:'',bcc:'',text:q.text,attachments}
    const content=JSON.stringify(payload),old=db.prepare('SELECT * FROM intake_replies WHERE request_id=? AND command_key=?').get(r.id,q.commandKey)
    if(old){
      if(old.content!==content||old.status!=='draft')fail('请核对原邮件，禁止重复投递',409)
      return JSON.parse(old.result)
    }
    if(q.expectedVersion!==r.revision)fail('版本已变',409)
    db.prepare("INSERT INTO intake_replies VALUES(?,?,?,'unknown',NULL)").run(r.id,q.commandKey,content)
    const outgoing=attachments.map(ref=>{
      if(!ref.original)return ref
      const file=db.prepare('SELECT * FROM intake_originals WHERE id=? AND scope=? AND revision=?').get(ref.original,scope,ref.revision)
      if(!file)fail('原件不存在',404)
      return {original:file.id,name:file.name,content_type:file.mime,base64:Buffer.from(file.bytes).toString('base64')}
    })
    const result=await draft({...payload,attachments:outgoing})
    db.prepare("UPDATE intake_replies SET result=?,status='draft' WHERE request_id=? AND command_key=?").run(JSON.stringify(result),r.id,q.commandKey)
    return result
  }
  return {get,detail,command,inbox,seen,list,stats,reply}
}

export function mountIntakeRequests(comms,mail){
  const service=createIntakeRequestsService(comms.db)
  const route=(name,method,fn,permission=method==='GET'?'view':'edit')=>comms.route('/intake/'+name,method,async(q,actor,signal)=>{
    const scope=await scopeFor(comms,q,actor,permission)
    return fn(scope,q,actor.principalId,signal)
  })
  for(const path of ['requests','search'])route(path,'GET',service.list)
  for(const path of ['requests/get','messages'])route(path,'GET',(scope,q)=>{
    const result=service.detail(scope,q.id)
    for(const item of result.replies)if(item.result)item.delivery=mail.intakeDelivery(result.request.case_id,JSON.parse(item.result))
    return result
  })
  route('stats','GET',service.stats)
  for(const [path,action] of [['requests/create','create'],['commands'],['assign','assign']])
    route(path,'POST',(scope,q,id)=>service.command(scope,id,{...q,action:action||q.action}))
  route('seen','POST',service.seen)
  route('archive','POST',async(scope,q)=>{
    const r=service.get(scope,q.id),db=comms.db
    if(!r.case_id||q.confirm!==true)fail('归档须先绑定案件并确认')
    const ref=service.detail(scope,r.id).messages.flatMap(m=>m.attachments).find(a=>a.id===q.original&&a.revision===q.revision)
    if(!ref)fail('原件不属于本请求',403)
    const old=db.prepare('SELECT * FROM intake_handoffs WHERE original=?').get(ref.id)
    if(old){
      if(old.status!=='archived')fail('文书接收结果未知，须人工查验',409)
      await comms.document(r.case_id,old.document,old.revision)
      return old
    }
    const row=db.prepare('SELECT * FROM intake_originals WHERE id=? AND revision=? AND scope=?').get(ref.id,ref.revision,scope)
    if(!row)fail('未找到原件',404)
    const root=realpathSync(process.env.JUSCITE_DATA_DIR),folder=join(root,'intake-originals')
    mkdirSync(folder,{recursive:true})
    if(realpathSync(folder)!==folder)fail('原件根目录异常',403)
    const ext=extname(row.name).toLowerCase()
    const file=join(folder,row.id+(['.docx','.pdf','.eml','.txt','.jpg','.png','.xlsx'].includes(ext)?ext:'.bin'))
    try{writeFileSync(file,row.bytes,{flag:'wx',mode:0o600})}
    catch(e){if(e.code!=='EEXIST'||realpathSync(file)!==file||!readFileSync(file).equals(row.bytes))throw e}
    db.prepare("INSERT INTO intake_handoffs VALUES(?,NULL,NULL,'unknown')").run(ref.id)
    const {document}=await comms.internal('docs/documents/create',{caseId:r.case_id,title:row.name,attachmentPath:file,artifactRole:'source',sourceOf:'intake:'+row.id})
    if(!document?.id||document.case_id!==r.case_id||!Number.isSafeInteger(document.revision))fail('归档回执待核',409)
    db.prepare("UPDATE intake_handoffs SET document=?,revision=?,status='archived' WHERE original=?").run(document.id,document.revision,ref.id)
    return {document:document.id,revision:document.revision,status:'archived'}
  },'export')
  route('reply','POST',(scope,q,id,signal)=>service.reply(scope,q,payload=>mail.intakeDraft(payload,signal)),'export')
  return service
}
