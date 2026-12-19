import {randomUUID,createHash} from 'node:crypto'
import {join,resolve} from 'node:path'
import {lstatSync,mkdirSync,readFileSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {reject} from './communication.js'
import {businessRequest} from './leads.js'
import {validate} from './question-types.js'
import {authorWorker} from './questionnaire.js'
import {github} from './interview-github.js'

const bad=m=>reject('author_invalid',m,422)
const miss=()=>reject('author_missing','项目、文件或会话不可用',404)
const stale=()=>reject('author_conflict','版本已改变，请另存当前草稿后刷新',409)
const requireText=(s,n=120)=>typeof s==='string'&&s.trim()&&s.length<=n?s.trim():bad('请填写有效文本')
const sha=b=>createHash('sha256').update(b).digest('hex')
function pathOf(path){
  if(typeof path!=='string'||path.length>200||path!==path.normalize('NFC')||
    !/^(?:data\/(?:questions|templates|static|sources)|modules)\//.test(path)||
    path.split('/').some(s=>!s||s.startsWith('.')||s.endsWith('.')||s.trim()!==s||
      /[\\:*?"<>|\x00-\x1f]/.test(s)||/^(?:con|aux|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)))bad('仅允许项目内规范的相对路径')
  return path
}
function checkFile(file){
  const path=pathOf(file?.path)
  if(typeof file.base64!=='string'||file.base64.length>5600000)bad('请上传 4 MiB 以内的文件')
  const bytes=Buffer.from(file.base64,'base64')
  if(bytes.length>4194304||bytes.toString('base64')!==file.base64)bad('文件编码或大小无效')
  return {path,base64:file.base64,hash:sha(bytes),size:bytes.length}
}
function review(files){
  if(!Array.isArray(files)||!files.length||files.length>240)bad('请选择 1 至 240 个文件')
  const rows=files.map(checkFile)
  if(rows.reduce((n,r)=>n+r.size,0)>8388608||new Set(rows.map(r=>r.path.toLowerCase())).size!==rows.length)bad('文件重名或超过项目 8 MiB 上限')
  return rows
}
function meta(q){
  const author=String(q.author??'').slice(0,120)
  const deps=q.dependencies??[]
  if(!Array.isArray(deps)||deps.length>60||deps.some(x=>typeof x!=='string'||!/^[-a-zA-Z0-9_.]{1,90}(?:==[a-zA-Z0-9_.-]{1,40})?$/.test(x)))bad('依赖仅声明包名或固定版本，不会安装')
  return {author,dependencies:deps}
}
function selected(files,paths){
  if(!Array.isArray(paths)||!paths.length||new Set(paths).size!==paths.length)bad('请勾选文件')
  return paths.map(path=>files.find(f=>f.path===path)??miss())
}
function directory(path,create=false){
  if(create)mkdirSync(path,{recursive:true})
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(!stat?.isDirectory()||stat.isSymbolicLink()||resolve(path)!==realpathSync(path))bad('项目目录不可用或包含重定向')
  return path
}

export function mountInterviewAuthoring(ctx,comms){
  const {db}=comms
  db.exec(`CREATE TABLE IF NOT EXISTS interview_projects(id TEXT PRIMARY KEY,scope TEXT,name TEXT,revision INTEGER,meta TEXT,updated INTEGER);
    CREATE TABLE IF NOT EXISTS interview_project_files(project TEXT,path TEXT,hash TEXT,revision INTEGER,PRIMARY KEY(project,path));
    CREATE TABLE IF NOT EXISTS interview_project_runs(id TEXT PRIMARY KEY,project TEXT,revision INTEGER,entry TEXT,definition INTEGER,created INTEGER,snapshot TEXT);
    CREATE TABLE IF NOT EXISTS interview_project_ml(project TEXT,entry TEXT,group_id TEXT,revision INTEGER,samples TEXT,PRIMARY KEY(project,entry,group_id));
    CREATE TABLE IF NOT EXISTS github_bindings(project TEXT PRIMARY KEY,settings TEXT);`)
  const get=(sql,...args)=>db.prepare(sql).get(...args),all=(sql,...args)=>db.prepare(sql).all(...args)
  const write=(sql,...args)=>db.prepare(sql).run(...args)
  const publishing=new Set(),jobs=new Map(),previews=new Map()
  ctx.effect(()=>()=>{for(const c of jobs.values())c.abort();previews.clear()})
  const binding=id=>JSON.parse(get('SELECT settings FROM github_bindings WHERE project=?',id)?.settings||'null')
  function readFiles(root,id){
    const dir=directory(join(root,id))
    return all('SELECT * FROM interview_project_files WHERE project=? ORDER BY path',id).map(f=>{
      const parts=pathOf(f.path).split('/'),name=parts.pop()
      let at=dir
      for(const part of parts)at=directory(join(at,part))
      const path=join(at,name),stat=lstatSync(path,{throwIfNoEntry:false})
      if(!stat?.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>4194304)bad('文件已丢失或不在受控目录')
      const data=readFileSync(path)
      if(sha(data)!==f.hash)stale()
      return {...f,size:data.length,base64:data.toString('base64')}
    })
  }
  function commit(root,p,files,settings,remove=false){
    const id=p.id,dir=join(root,id),backup=join(root,'.old-'+randomUUID()),stage=join(root,'.save-'+randomUUID())
    const before=p.revision?readFiles(root,id):[]
    let moved=false,placed=false
    try{
      if(!remove){
        directory(stage,true)
        if(files.length)review(files)
        for(const f of files){
          const parts=f.path.split('/'),name=parts.pop()
          const parent=directory(join(stage,...parts),true)
          writeFileSync(join(parent,name),Buffer.from(f.base64,'base64'),{flag:'wx',mode:0o600})
        }
      }
      db.exec('BEGIN IMMEDIATE')
      try{
        if(p.revision){
          if(get('SELECT revision FROM interview_projects WHERE id=?',id)?.revision!==p.revision)stale()
          renameSync(dir,backup);moved=true
        }
        write('DELETE FROM interview_project_files WHERE project=?',id)
        if(remove){
          for(const t of ['interview_project_runs','interview_project_ml','github_bindings'])write('DELETE FROM '+t+' WHERE project=?',id)
          write('DELETE FROM interview_projects WHERE id=?',id)
        }else{
          renameSync(stage,dir);placed=true
          for(const f of files){
            const old=before.find(x=>x.path===f.path)
            write('INSERT INTO interview_project_files VALUES(?,?,?,?)',id,f.path,f.hash,old?.hash===f.hash?old.revision:p.revision+1)
          }
          write('INSERT OR REPLACE INTO interview_projects VALUES(?,?,?,?,?,?)',id,p.scope,p.name,p.revision+1,p.meta,Date.now())
          if(settings)write('INSERT OR REPLACE INTO github_bindings VALUES(?,?)',id,JSON.stringify(settings))
        }
        db.exec('COMMIT')
      }catch(e){
        db.exec('ROLLBACK')
        if(placed)rmSync(dir,{recursive:true,force:true})
        if(moved)renameSync(backup,dir)
        throw e
      }
    }finally{if(!placed&&!remove)rmSync(stage,{recursive:true,force:true})}
    if(moved)rmSync(backup,{recursive:true,force:true})
    return {projectId:id,revision:p.revision+1,deleted:remove}
  }

  async function handle(path,q,actor,requestSignal){
    const {action,caseId,projectId:id,requestId}=q
    if(typeof caseId!=='string'||!caseId.trim())bad('请选择本案')
    const scope=JSON.stringify([actor.organizationId,actor.principalId,caseId])
    const permission=path==='export'||path==='github/publish'||path==='run'&&action==='download'?'export':
      path==='files/list'||path==='projects'&&action==='list'||path==='github/status'||path==='run'&&action==='resume'?'view':'edit'
    await comms.access.must(caseId,permission)
    if(path==='github/publish')await comms.access.must(caseId,'edit')
    const tag=JSON.stringify([scope,id,requestId])
    if(path==='run'&&action==='stop'){
      const job=jobs.get(tag)??miss()
      job.abort()
      return {stopped:true}
    }
    if(path==='projects'&&action==='list')return {items:all('SELECT id,name,revision,updated FROM interview_projects WHERE scope=? ORDER BY updated DESC',scope)}
    const root=directory(join(directory(comms.cases.caseRoot,true),'interview-projects'),true)
    if(path==='projects'&&action==='create'){
      const p={id:randomUUID(),name:requireText(q.name),scope,revision:0,meta:JSON.stringify(meta(q))}
      return commit(root,p,q.files?review(q.files):[])
    }
    const lookup=()=>get('SELECT * FROM interview_projects WHERE id=? AND scope=?',id,scope)??miss()
    const p=lookup()
    const settings=binding(id)
    const list=()=>readFiles(root,id)
    if(path==='files/list')return {files:list(),revision:p.revision,meta:JSON.parse(p.meta),settings,
      sessions:all('SELECT id,entry,revision,definition,created FROM interview_project_runs WHERE project=? ORDER BY created DESC',id)}
    if(q.expectedRevision!==p.revision)stale()
    const files=list()
    const controller=new AbortController(),signal=AbortSignal.any([requestSignal,controller.signal])
    const again=async()=>{
      await comms.recheck(actor,caseId,permission,signal)
      if(path==='github/publish')await comms.recheck(actor,caseId,'edit',signal)
      if(signal.aborted)reject('cancelled','已停止，保留草稿和上次成品',409)
      if(lookup().revision!==p.revision)stale()
    }
    const api=(url,body)=>businessRequest(url,body,comms.access.state().headers,signal)
    const thread=async threadId=>{
      if(!actor.local||typeof threadId!=='string'||!/^[a-zA-Z0-9_-]{1,140}$/.test(threadId))miss()
      const row=await api('/v1/threads/'+threadId)
      if(row.caseId!==caseId||row.id!==threadId)miss()
      return row
    }
    const worker=async(op,payload,hooks)=>{
      const result=await authorWorker(op,payload,signal,hooks)
      await again()
      return result
    }
    function preview(data){
      const incoming=review(data.files)
      const diff=incoming.map(f=>{const old=files.find(x=>x.path===f.path)
        return {path:f.path,status:!old?'new':old.hash===f.hash?'same':'changed',before:old?.hash,after:f.hash}})
      const token=randomUUID()
      for(const [k,v] of previews)if(v.expires<Date.now()||v.id===id)previews.delete(k)
      if(previews.size>=12)previews.delete(previews.keys().next().value)
      previews.set(token,{...data,files:incoming,id,scope,revision:p.revision,expires:Date.now()+300000})
      return {token,diff,files:incoming,commit:data.settings?.lastCommit,meta:data.meta}
    }
    function take(token,kind){
      const v=previews.get(token)
      if(!v||v.id!==id||v.revision!==p.revision||v.scope!==scope||v.expires<Date.now()||v.kind!==kind)stale()
      previews.delete(token)
      return v
    }
    if(publishing.has(id)||requestId&&jobs.has(tag))stale()
    const publish=path==='github/publish'&&action==='apply'
    if(publish)publishing.add(id)
    if(requestId)jobs.set(tag,controller)
    try{
      if(path==='projects'){
        if(action==='delete'&&q.confirmed===true)return commit(root,p,[],null,true)
        if(action==='rename')return commit(root,{...p,name:requireText(q.name)},files)
        if(action==='settings')return commit(root,{...p,meta:JSON.stringify(meta(q))},files)
        bad('请选择项目操作')
      }
      if(path.startsWith('files/')){
        const name=pathOf(q.path),prior=files.find(x=>x.path===name)
        if(q.fileRevision!==(prior?.revision??0))stale()
        const keep=files.filter(f=>f.path!==name)
        if(path==='files/delete'){
          if(!prior||q.confirmed!==true)miss()
          return commit(root,p,keep)
        }
        if(action==='copy'||action==='rename'){
          if(!prior)miss()
          const copy=checkFile({...prior,path:q.target})
          return commit(root,p,[...(action==='copy'?files:keep),copy])
        }
        return commit(root,p,[...keep,checkFile(q)])
      }
      if(path==='export')return {filename:'interview.zip',contentType:'application/zip',
        ...await worker('zip',{files:selected(files,q.paths),...JSON.parse(p.meta)})}
      if(path==='import'){
        if(action==='preview'){
          if(typeof q.base64!=='string'||q.base64.length>12e6)bad('压缩包过大')
          const data=await worker('unzip',{base64:q.base64})
          return preview({kind:'zip',files:data.files,meta:meta(data)})
        }
        if(action!=='apply'||q.confirmed!==true)bad('请先核对并选择差异')
        const v=take(q.token,'zip')
        const chosen=selected(v.files,q.paths)
        return commit(root,{...p,meta:q.includeMeta===true?JSON.stringify(v.meta):p.meta},
          [...files.filter(x=>!q.paths.includes(x.path)),...chosen])
      }
      if(path.startsWith('github/')){
        if(!actor.local)reject('github_unavailable','团队模式未授权项目远端操作',403)
        return await github({path,q,files,settings,api,again,thread,signal,preview,take,selected,worker,
          metadata:JSON.parse(p.meta),save:(s,items=files)=>commit(root,p,items,s)})
      }
      if(action==='inventory')return await worker('project',{mode:'inventory'})
      if(action==='ml'){
        const entry=pathOf(q.entry)
        if(!files.some(x=>x.path===entry&&entry.startsWith('data/questions/')))miss()
        const group=requireText(q.group,80)
        const args=[id,entry,group]
        const snapshot=()=>get('SELECT * FROM interview_project_ml WHERE project=? AND entry=? AND group_id=?',...args)
        const old=snapshot(),version=old?.revision??0
        let samples=old?JSON.parse(old.samples):[]
        if(q.change){
          if(q.trainingRevision!==version||q.confirmed!==true)stale()
          if(q.change==='add'&&Array.isArray(q.samples)&&q.samples.length){
            for(const {input,label} of q.samples){
              if(!input||typeof input!=='object'||Array.isArray(input)||!['string','number','boolean'].includes(typeof label)||
                typeof label==='number'&&!Number.isSafeInteger(label)||samples.length&&typeof samples[0].label!==typeof label)bad('特征或标签格式错误')
              samples.push({input,label,id:randomUUID()})
            }
          }else{
            const sample=samples.find(x=>x.id===q.sampleId)??miss()
            if(q.change==='delete')samples=samples.filter(x=>x!==sample)
            else if(q.change==='relabel'&&typeof sample.label===typeof q.label)sample.label=q.label
            else bad('训练操作无效')
          }
          const encoded=JSON.stringify(samples)
          if(samples.length>512||encoded.length>600000)bad('请减少训练样本')
          write('INSERT OR REPLACE INTO interview_project_ml VALUES(?,?,?,?,?)',...args,version+1,encoded)
          return {samples,trainingRevision:version+1}
        }
        if(q.input===undefined)return {samples,trainingRevision:version}
        if(new Set(samples.map(x=>x.label)).size<2)return {available:false,reason:'unavailable',trainingRevision:version}
        const result=await worker('classify',{algorithm:'rf',samples,input:q.input})
        if(snapshot()?.revision!==version)stale()
        return {...result,available:true,trainingRevision:version}
      }
      const session=()=>get('SELECT * FROM interview_project_runs WHERE id=? AND project=?',q.sessionId,id)??miss()
      const present=(row,state)=>({sessionId:row.id,sessionRevision:row.revision,definition:row.definition,entry:row.entry,
        published:state.published,screen:state.result.screen,actions:state.result.actions?.map(({field,token})=>({field,token})),images:state.result.images,
        finished:!!state.result.documents,hasOutput:!!state.output})
      let state,row
      if(action==='start'||action==='publish'){
        const entry=pathOf(q.entry)
        if(!entry.startsWith('data/questions/')||!files.some(f=>f.path===entry))miss()
        row={id:randomUUID(),revision:0,entry,definition:p.revision}
        state={files,events:[],threadId:q.threadId||null,published:action==='publish'}
      }else{
        row=session()
        state=JSON.parse(row.snapshot)
        if(state.threadId&&['resume','download'].includes(action)){await thread(state.threadId);await again()}
        if(action==='resume')return present(row,state)
        if(q.sessionRevision!==row.revision)stale()
        if(action==='download'){
          if(!['docx','pdf'].includes(q.format)||!state.output)miss()
          return {filename:'问卷.'+q.format,base64:state.output[q.format],
            contentType:q.format==='pdf'?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}
        }
        if(action==='answer'){
          const fields=state.result.screen.fields
          if(!fields.length||!q.values||Object.keys(q.values).some(key=>!fields.some(f=>f.key===key)))bad('只接受当前题目字段')
          try{state.events.push(Object.fromEntries(fields.map(f=>[f.key,validate(f,q.values[f.key])])))}
          catch(e){bad(e.message)}
        }else if(action==='back'&&state.events.length)state.events.pop()
        else if(action!=='action')bad('请选择问卷操作')
      }
      const hooks={current_context:{user:actor.principalId,session:row.id,role:actor.role||'local'},
        device:{userAgent:new Headers(comms.access.state().headers).get('user-agent')||'未提供',ip:'未提供'}}
      if(state.threadId){
        const t=await thread(state.threadId)
        hooks.get_chat_log=(t.turns||[]).flatMap(turn=>(turn.items||[]).filter(i=>['user_text','assistant_text','user_message'].includes(i.kind)&&typeof i.text==='string')
          .map(i=>({role:i.kind==='assistant_text'?'assistant':'user',text:i.text})))
      }
      const people=all('SELECT DISTINCT a.role FROM interview_participants a JOIN interview_sessions s ON a.session_id=s.id JOIN interview_forms f ON s.form_id=f.id WHERE f.case_id=? AND f.owner=? AND a.left_at IS NULL',caseId,actor.principalId)
      if(people.length)hooks.chat_partners_available=people.map(x=>x.role)
      const assemble=code=>worker('project',{entry:row.entry,files:state.files,events:state.events,action:code,mode:'assemble'},hooks)
      if(action==='action'){
        const target=state.result.actions?.find(x=>x.token===q.token)??miss()
        const {rewind}=await assemble(target.code)
        state.events=state.events.slice(0,rewind)
      }
      const result=await assemble()
      if(state.threadId)await thread(state.threadId)
      await again()
      for(const item of result.actions||[])item.token=randomUUID()
      if(result.documents)state.output=result.documents
      state.result={...result,documents:!!result.documents}
      const encoded=JSON.stringify(state)
      if(!row.revision)write('INSERT INTO interview_project_runs VALUES(?,?,1,?,?,?,?)',row.id,id,row.entry,row.definition,Date.now(),encoded)
      else if(!write('UPDATE interview_project_runs SET revision=revision+1,snapshot=? WHERE id=? AND project=? AND revision=?',encoded,row.id,id,row.revision).changes)stale()
      row.revision++
      return present(row,state)
    }finally{if(publish)publishing.delete(id);if(requestId)jobs.delete(tag)}
  }
  for(const path of ['projects','files/list','files/save','files/delete','run','export','import','github/status','github/bind','github/pull','github/publish'])
    comms.route('/interview-authoring/'+path,'POST',(input,actor,signal)=>handle(path,input,actor,signal))
}
