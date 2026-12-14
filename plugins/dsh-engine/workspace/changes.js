import {DatabaseSync} from 'node:sqlite'
import {join,relative,isAbsolute,resolve} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {openSync,fstatSync,readSync,closeSync,lstatSync,realpathSync} from 'node:fs'

const sensitive=/(^|[\\/])\.|credential|secret|password|api[_-]?(key|token)|密钥|密码|令牌|\.pem$|\.key$/i
function observe(root,path){
  if(!path||sensitive.test(path))return {state:'redacted'}
  let fd
  try{
    const absolute=resolve(root,path)
    let cursor=root
    for(const part of path.split('/')){
      cursor=join(cursor,part)
      if(lstatSync(cursor).isSymbolicLink())return {state:'unsafe'}
    }
    if(realpathSync.native(absolute)!==absolute)return {state:'unsafe'}
    fd=openSync(absolute,'r')
    const info=fstatSync(fd)
    if(!info.isFile()||info.nlink!==1||info.size>262144)return {state:'metadata_only'}
    const data=Buffer.alloc(info.size)
    if(readSync(fd,data)!==info.size||lstatSync(absolute).ino!==info.ino||info.mtimeMs!==fstatSync(fd).mtimeMs)return {state:'conflict'}
    if(data.includes(0)||/\.docx$/i.test(path))return {state:'binary'}
    let text
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(data)}catch{return {state:'binary'}}
    if(/(?:token|password|secret|api[_-]?key|密码|私钥)\s*["']?\s*[:=]|authorization\s*:|BEGIN .*PRIVATE KEY|bearer\s+\S+/i.test(text))return {state:'redacted'}
    return {state:'text',text,version:createHash('sha256').update(data).digest('hex')}
  }catch(error){return {state:error.code==='ENOENT'?'missing':'unavailable'}}
  finally{if(fd!==undefined)closeSync(fd)}
}

function patch(before,after){
  const a=before.split('\n'),b=after.split('\n')
  let first=0,end=0
  while(first<a.length&&a[first]===b[first])first++
  while(end<Math.min(a.length,b.length)-first&&a.at(-end-1)===b.at(-end-1))end++
  return ['@@ '+(first+1)+' @@',...a.slice(first,a.length-end).map(t=>'- '+t),...b.slice(first,b.length-end).map(t=>'+ '+t)].join('\n')
}

export function createChangeCapture({dataDir}){
  const db=new DatabaseSync(join(dataDir,'file-changes.sqlite'))
  db.exec("CREATE TABLE IF NOT EXISTS file_changes (id TEXT PRIMARY KEY,case_id TEXT,thread_id TEXT,turn_id TEXT,call_id TEXT,path TEXT,kind TEXT,before_ref TEXT,after_ref TEXT,settlement TEXT,status TEXT,captured_at TEXT);CREATE INDEX IF NOT EXISTS change_scope ON file_changes(case_id,thread_id,captured_at)")
  const active=new Set()
  const insert=db.prepare('INSERT INTO file_changes VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
  function beginInvocation({exec,caseId,root,cwd,paths=[]}){
    if(!exec.threadId||!exec.turnId||!exec.callId)throw Error('change_source_missing')
    if(!Array.isArray(paths)||paths.length>16)throw Error('change_path_invalid')
    const rows=[...new Set(paths)].map(path=>{
      if(typeof path!=='string'||!path||isAbsolute(path)||path.split(/[\\/]/).some(p=>!p||p==='..'||p==='.')||/[:\0]/.test(path))throw Error('change_path_invalid')
      const key=relative(root,resolve(cwd,path)).replaceAll('\\','/')
      if(!key||isAbsolute(key)||key.startsWith('../'))throw Error('change_path_invalid')
      return {path:key,before:observe(root,key)}
    })
    const handle={exec,caseId,root,rows}
    for(const other of active){
      if(other.caseId!==caseId)continue
      for(const row of rows)for(const prior of other.rows){
        if(row.path.toLowerCase()===prior.path.toLowerCase())row.conflict=prior.conflict=true
      }
    }
    active.add(handle)
    return handle
  }
  function finishInvocation(handle,status){
    active.delete(handle)
    const {exec,caseId,root,rows}=handle
    const at=new Date().toISOString()
    // A shell can touch undeclared files. Never infer exclusive authorship from timestamps.
    for(const {path,before,conflict} of rows.length?rows:[{path:'',before:{state:'unknown'}}]){
      const after=path?observe(root,path):{state:'unknown'}
      const kind=conflict||after.state==='conflict'||before.state==='conflict'?'conflict':path?'observed':'untracked'
      if(before.state==='redacted'||after.state==='redacted'){
        delete before.text;delete after.text;delete before.version;delete after.version
      }
      insert.run(randomUUID(),caseId,exec.threadId,exec.turnId,exec.callId,sensitive.test(path)?'[敏感路径]':path,kind,
        JSON.stringify(before),JSON.stringify(after),'partial',status,at)
    }
  }
  async function record(inv,run){
    const handle=beginInvocation(inv)
    let status='failed'
    try{
      const result=await run()
      status=result.status??(result.exitCode===0?'completed':'failed')
      return result
    }finally{finishInvocation(handle,inv.exec.signal?.aborted?'cancelled':status)}
  }
  function rows(scope,id){
    const all=db.prepare('SELECT * FROM file_changes WHERE case_id=? AND thread_id=? AND (? IS NULL OR id=?) ORDER BY captured_at DESC')
      .all(scope.caseId,scope.threadId,id??null,id??null)
    return all.filter(row=>scope.thread.turns.some(t=>t.id===row.turn_id&&!t.background&&
      t.items.some(i=>i.callId===row.call_id&&i.toolName==='workspace_shell'&&i.kind==='tool_call'))).map(row=>{
      const {before_ref,after_ref,...data}=row
      if(!id)return data
      const before=JSON.parse(before_ref),after=JSON.parse(after_ref)
      const diff=before.state==='text'&&after.state==='text'?patch(before.text,after.text):undefined
      return {...data,before,after,diff}
    })
  }
  return {record,rows,beginInvocation,finishInvocation,close:()=>db.close()}
}

export async function docxChanges(scope){
  const changes=[]
  for(const turn of scope.thread.turns){
    if(turn.background)continue
    for(const item of turn.items){
      if(item.kind!=='tool_call'||item.toolName!=='docx_edit')continue
      let args=item.arguments
      if(typeof args==='string'){
        try{args=JSON.parse(args)}catch{args=null}
      }
      const documentId=args?.document_id
      if(!item.callId||!documentId){changes.push({kind:'docx',turn_id:turn.id,status:'无法归因',settlement:'partial'});continue}
      const get=path=>scope.get('/v1/dsh/plugin-api/api/juscite-docs/'+path)
      const {document}=await get('documents/get?'+new URLSearchParams({id:documentId,caseId:scope.caseId}))
      if(document?.id!==documentId||document.case_id!==scope.caseId)continue
      let after=0
      for(;;){
        const page=await get('docx/changes?'+new URLSearchParams({documentId,after}))
        for(const row of page.items){
          if(row.document_id===documentId&&row.callId===item.callId&&row.turnId===turn.id)
            changes.push({kind:'docx',path:document.title,documentId,turn_id:turn.id,call_id:row.callId,
              base:row.base_revision,revision:row.revision,status:row.status,settlement:'version'})
        }
        if(page.items.length<200||page.cursor<=after)break
        after=page.cursor
      }
    }
  }
  return changes
}

export function registerChangeRoutes({apiRoute,json,materials,changes}){
  for(const action of ['list','detail'])apiRoute('/changes/'+action,['POST'],async request=>{
    const {threadId,caseId,id}=await request.json()
    const scope=await materials.scope(threadId,request.headers,request.signal)
    if(caseId!==scope.caseId)return json({error:'change_scope_denied'},403)
    if(action==='detail'){
      if(!id||typeof id!=='string')return json({error:'change_id_required'},400)
      const [row]=changes.rows(scope,id)
      return row?json({row}):json({error:'change_not_found'},404)
    }
    const docs=await docxChanges(scope)
    const fresh=await materials.scope(threadId,request.headers,request.signal)
    if(fresh.caseId!==caseId)return json({error:'change_scope_denied'},403)
    return json({rows:[...changes.rows(fresh),...docs]})
  })
}
