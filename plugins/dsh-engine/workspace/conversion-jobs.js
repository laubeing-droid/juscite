import {randomUUID,createHash} from 'node:crypto'
import {mkdirSync,lstatSync,realpathSync,existsSync,readdirSync,readFileSync,renameSync,rmSync} from 'node:fs'
import {copyFile,mkdtemp,rm,readFile,stat} from 'node:fs/promises'
import {basename,dirname,extname,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {Worker} from 'node:worker_threads'
import {tmpdir} from 'node:os'
import {atomicJson} from './research-record.js'

const fail=(code,status=400)=>{throw Object.assign(Error(code),{code,status})}
const id=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value)
const hash=data=>createHash('sha256').update(data).digest('hex')
const ext=name=>extname(name).slice(1).toLowerCase()
const targets=['auto','docx','xlsx','pptx','pdf','png','jpg','jpeg','webp','extract']
const modern={doc:'docx',xls:'xlsx',ppt:'pptx'}
const image=['png','jpg','jpeg','webp','bmp','tif','tiff']
const live=s=>s==='running'||s==='queued'
const safeCode=e=>/^[a-z_]{3,55}$/.test(e?.code)?e.code:'conversion_failed'
function directory(dir){
  if(!existsSync(dir))mkdirSync(dir,{recursive:true})
  if(!lstatSync(dir).isDirectory()||realpathSync(dir)!==resolve(dir))fail('unsafe_conversion_directory',403)
  return dir
}
function artifact(dir,file){
  if(!id(file.outputFid))fail('output_unavailable',404)
  const path=join(dir,file.outputFid)
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(!stat?.isFile()||stat.nlink!==1||stat.size!==file.bytes||stat.size>104857600||realpathSync(path)!==path)fail('output_changed',409)
  return path
}
function unique(name,index,names){
  const key=s=>s.normalize('NFC').toLowerCase()
  let candidate=name,n=index
  const suffix=extname(name)
  while(names.has(key(candidate)))candidate=name.slice(0,name.length-suffix.length)+' ('+(++n)+')'+suffix
  names.add(key(candidate))
  return candidate
}
function safeName(name){
  if(name.length>480||name.includes('\\')||name.split('/').some(part=>!part||part.length>220||part==='.'||part==='..'||
    /[<>:"|?*\x00-\x1f]|[ .]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))fail('unsafe_archive')
  return name
}
function unpackRar(data,signal){
  return new Promise((ok,no)=>{
    signal.throwIfAborted()
    const worker=new Worker(new URL('./archive-worker.js',import.meta.url),{workerData:data,resourceLimits:{maxOldGenerationSizeMb:192}})
    let complete=false
    const finish=async({rows,error})=>{
      if(complete)return
      complete=true
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      await worker.terminate()
      if(error)no(Object.assign(Error(error),{code:error}))
      else ok(rows)
    }
    const stop=()=>finish({error:'cancelled'})
    const timer=setTimeout(()=>finish({error:'conversion_timeout'}),60000)
    signal.addEventListener('abort',stop,{once:true})
    worker.once('message',finish)
    worker.once('error',()=>finish({error:'invalid_archive'}))
    worker.once('exit',()=>finish({error:'invalid_archive'}))
  })
}
async function engine(){
  const executable=dirname(process.execPath)
  const shipped=basename(executable)==='node-runtime'?dirname(executable):join(executable,'resources')
  const roots=[shipped]
  if(basename(executable)!=='node-runtime'&&!existsSync(join(shipped,'app.asar'))&&process.env.JUSCITE_OFFICE_PYTHON)
    roots.push(resolve(process.env.JUSCITE_OFFICE_PYTHON,'../../..'))
  for(const root of roots){
    const file=join(root,'skills/legal_document_formatting/scripts/convert-bridge.mjs')
    if(existsSync(file)&&realpathSync(file)===file&&lstatSync(file).isFile())return (await import(pathToFileURL(file).href)).runConversion
  }
  throw Object.assign(Error('unsupported'),{code:'unsupported'})
}

export function createConversionJobs({dataDir,batches,authorize}){
  const root=directory(join(dataDir,'conversion-jobs'))
  const jobs=new Map(),locks=new Set(),pending=[],active=new Set(),tasks=new Map()
  let closed=false
  const dir=j=>directory(join(root,j.id))
  const persist=j=>atomicJson(join(dir(j),'job.json'),j)
  const view=({owner,...job})=>structuredClone(job)
  const health=()=>({active:active.size,queued:pending.length,maxActive:2,maxQueued:32})
  function interrupt(j){
    j.generation++
    j.cancelRequested=true
    for(const item of j.items)if(live(item.status)){
      item.status='cancelled'
      for(const c of item.children||[])if(live(c.status))c.status='cancelled'
    }
    j.status='cancelled'
    persist(j)
  }
  for(const file of readdirSync(root)){
    if(!id(file))continue
    const path=join(root,file,'job.json')
    if(!lstatSync(join(root,file)).isDirectory()||!lstatSync(path,{throwIfNoEntry:false})?.isFile())continue
    const j=JSON.parse(readFileSync(path,'utf8'))
    if(j.id!==file)continue
    if(live(j.status)){j.error='interrupted';interrupt(j)}
    jobs.set(j.id,j)
  }
  const find=(id,scope)=>{
    const j=jobs.get(id)
    if(!j||j.owner!==scope.owner||j.target!==scope.target)fail('conversion_not_found',404)
    return j
  }
  async function execute(job,scope,secret,signal){
    const generation=job.generation
    const check=()=>{
      if(signal.aborted||generation!==job.generation)fail('cancelled',409)
    }
    const stamp=()=>{
      check()
      job.progress=Math.floor(99*job.items.filter(i=>!live(i.status)).length/job.items.length)
      persist(job)
    }
    const names=new Set()
    const runner=await engine()
    const working=await mkdtemp(join(tmpdir(),'juscite-conversion-'))
    const staged=directory(join(dir(job),'.work-'+randomUUID()))
    let bytes=0
    async function publish(output,path,name,parent){
      check()
      await authorize(scope,signal)
      await batches.conversionFile(scope.target,scope.owner,parent,signal)
      const size=(await stat(path)).size
      if(!size||bytes+size>104857600)fail('output_limit')
      const digest=hash(await readFile(path,{signal}))
      const outputFid=randomUUID()
      const outputName=unique(safeName(name),names.size,names)
      await copyFile(path,join(staged,outputFid))
      await authorize(scope,signal)
      check()
      renameSync(join(staged,outputFid),join(dir(job),outputFid))
      bytes+=size
      Object.assign(output,{outputFid,outputName,outputRevision:digest,
        bytes:size,status:'completed',kind:'converted',sourceRevision:parent.sourceRevision})
    }
    async function convert(rows){
      const sets=new Map()
      for(const row of rows){
        const {result,source}=row
        const kind=ext(result.name)
        const target=job.targetKind==='extract'?kind:job.targetKind==='auto'?(modern[kind]||kind):job.targetKind
        const name=result.name.slice(0,result.name.length-extname(result.name).length)
        const key=randomUUID()
        Object.assign(row,{id:key,target,name:name+'.'+target,output:join(working,key+'.'+target)})
        result.targetKind=target
        result.status='running'
        check()
        try{
          if(!target||job.targetKind!=='extract'&&!Object.hasOwn(modern,kind)&&!['docx','xlsx','pptx','pdf','odt',...image].includes(kind))fail('unsupported')
          if(target===kind){
            if(kind==='pdf')await runner({action:'pdf',source},signal)
            if(['docx','xlsx','pptx','odt'].includes(kind))await runner({action:'check',source},signal)
            await publish(result,source,result.name,row.parent)
          }else if(image.includes(kind)){
            await runner({action:'image',target,source,output:row.output},signal)
            await publish(result,row.output,row.name,row.parent)
          }else if((modern[kind]===target||target==='pdf'&&['doc','docx','xls','xlsx','ppt','pptx','odt'].includes(kind))){
            const input=join(working,key+'.'+kind)
            await copyFile(source,input)
            const list=sets.get(target)||[]
            list.push({...row,source:input})
            sets.set(target,list)
            continue
          }else fail('unsupported')
        }catch(e){check();Object.assign(result,{status:'failed',error:safeCode(e)})}
        stamp()
      }
      for(const [target,group] of sets){
        for(let i=0;i<group.length;i+=25){
          const batch=group.slice(i,i+25)
          check()
          job.groups.push(batch.map(x=>x.result.fid))
          for(const x of batch)x.result.group=job.groups.length
          stamp()
          let states
          try{
            states=await runner({action:'office',target,work:working,items:batch.map(({id,source,output})=>({id,source,output}))},signal)
          }catch(e){check();states=batch.map(({id})=>({id,error:safeCode(e)}))}
          for(const task of batch){
            const {result}=task
            try{
              const state=states.find(x=>x.id===task.id)
              if(state?.status!=='completed')fail(state?.error||'conversion_failed')
              await publish(result,task.output,task.name,task.parent)
            }catch(e){check();Object.assign(result,{status:'failed',error:safeCode(e)})}
            stamp()
          }
        }
      }
    }
    async function expand(item,source){
      const work=await mkdtemp(join(working,'archive-'))
      const input={source,work,password:secret[item.fid]}
      const members=ext(item.name)==='rar'?await unpackRar(input,signal):await runner({action:'unpack',...input},signal)
      if(!members.length)fail('empty_archive')
      const rows=members.map(({name,index,size})=>{
        const source=join(work,String(index))
        if(!lstatSync(source).isFile()||lstatSync(source).size!==size)fail('invalid_archive')
        return {parent:item,source,result:{name:safeName(name),status:'queued',fid:item.fid,index,size}}
      })
      item.children=rows.map(r=>r.result)
      await convert(rows)
      item.status=rows.every(r=>r.result.status==='completed')?'completed':'failed'
      if(item.status==='failed')item.error='member_failed'
      stamp()
    }
    try{
      check()
      job.status='running'
      stamp()
      for(let i=0;i<job.items.length;i+=25){
        const rows=[]
        for(const item of job.items.slice(i,i+25)){
          check()
          try{
            await authorize(scope,signal)
            const source=await batches.conversionFile(job.target,job.owner,item,signal)
            item.status='running'
            safeName(item.name)
            const frozen=join(working,randomUUID()+extname(item.name))
            await copyFile(source,frozen)
            if(hash(await readFile(frozen,{signal}))!==item.sourceRevision)fail('material_version_changed')
            if(['zip','rar'].includes(ext(item.name)))await expand(item,frozen)
            else if(job.targetKind==='extract')fail('archive_required')
            else rows.push({parent:item,result:item,source:frozen})
          }catch(e){check();Object.assign(item,{status:'failed',error:safeCode(e)})}
          stamp()
        }
        await convert(rows)
      }
      const outputs=job.items.flatMap(i=>i.children||[i]).filter(i=>i.status==='completed')
      if(outputs.length){
        const output=join(staged,randomUUID())
        await runner({action:'bundle',output,items:outputs.map(item=>({source:artifact(dir(job),item),name:item.outputName}))},signal)
        await authorize(scope,signal)
        const digest=hash(await readFile(output,{signal}))
        check()
        const outputFid=basename(output)
        const bytes=lstatSync(output).size
        if(bytes>104857600)fail('output_limit')
        renameSync(output,join(dir(job),outputFid))
        job.bundle={outputFid,outputName:'批量转换.zip',bytes,outputRevision:digest,count:outputs.length}
      }
      check()
      job.progress=100
      job.status=job.items.every(i=>i.status==='completed')?'completed':outputs.length?'partial':'failed'
      for(const row of job.items)locks.delete(row.fid)
      persist(job)
    }finally{
      await rm(working,{force:true,recursive:true,maxRetries:3})
      await rm(staged,{force:true,recursive:true,maxRetries:3})
    }
  }

  const release=t=>{
    const j=t.job
    for(const row of j.items)locks.delete(row.fid)
    active.delete(t)
    tasks.delete(j.id)
    t.signal?.removeEventListener('abort',t.onAbort)
    t.secret=null
    t.done()
  }
  function pump(){
    while(!closed&&active.size<2&&pending.length){
      const t=pending.shift(),j=t.job
      active.add(t)
      t.task=execute(j,t.scope,t.secret,t.controller.signal).catch(e=>{
        if(j.cancelRequested)return
        j.error=safeCode(e)
        for(const row of j.items)if(live(row.status))Object.assign(row,{status:'failed',error:j.error})
        j.status='failed'
        j.progress=Math.min(99,j.progress)
        persist(j)
      }).finally(()=>{release(t);pump()})
    }
  }
  async function cancel(j){
    const t=tasks.get(j.id)
    if(t&&live(j.status)){
      t.controller.abort()
      interrupt(j)
      if(!active.has(t)){
        pending.splice(pending.indexOf(t),1)
        release(t)
      }else await t.task
    }
    return {job:view(j),...health()}
  }
  function start(q,scope,signal){
    if(closed||signal?.aborted)fail('cancelled',409)
    const {target,caseId,owner}=scope
    const old=q.retry?find(q.retry,scope):null
    const fids=q.fids||old?.items.filter(i=>i.status!=='completed').map(i=>i.fid)
    const targetKind=old?.targetKind||q.target
    if(!targets.includes(targetKind)||!Array.isArray(fids)||!fids.length||fids.length>250||
      fids.some(fid=>!id(fid))||new Set(fids).size!==fids.length)fail('invalid_conversion')
    const rows=batches.conversionSources(target,owner,fids)
    for(const row of rows){
      if(old&&!old.items.some(x=>x.fid===row.fid&&x.sourceRevision===row.sourceRevision&&x.status!=='completed'))fail('invalid_retry',409)
      if(q.versions&&q.versions[row.fid]!==row.sourceRevision)fail('material_version_changed',409)
      if(locks.has(row.fid))fail('material_busy',409)
    }
    if(active.size>=2&&pending.length>=32)fail('queue_full',429)
    const job={id:randomUUID(),owner,target,caseId,targetKind,createdAt:new Date().toISOString(),
      generation:(old?.generation||0)+1,status:'queued',cancelRequested:false,progress:0,groups:[],retryOf:old?.id,
      items:rows.map(r=>({...r,status:'queued',targetKind}))}
    const secret=Object.create(null)
    for(const row of rows){
      const pwd=q.passwords?.[row.fid]
      if(pwd!==undefined&&(typeof pwd!=='string'||pwd.length>512))fail('invalid_password')
      if(pwd)secret[row.fid]=pwd
    }
    persist(job)
    jobs.set(job.id,job)
    for(const row of rows)locks.add(row.fid)
    const t={job,scope,secret,signal,controller:new AbortController(),onAbort:()=>void cancel(job)}
    t.finished=new Promise(resolve=>{t.done=resolve})
    signal?.addEventListener('abort',t.onAbort,{once:true})
    tasks.set(job.id,t)
    pending.push(t)
    pump()
    return t
  }
  async function download(j,outputFid,scope,signal){
    const bundle=j.bundle&&j.bundle.outputFid===outputFid
    let file=bundle?j.bundle:null
    for(const row of j.items){
      const children=(row.children||[row]).filter(i=>i.status==='completed')
      const item=children.find(i=>i.outputFid===outputFid)
      if(item||bundle&&children.length){
        await batches.conversionFile(j.target,j.owner,row,signal)
        if(item)file=item
      }
    }
    if(!file)fail('output_unavailable',404)
    const bytes=await readFile(artifact(dir(j),file),{signal})
    if(hash(bytes)!==file.outputRevision)fail('output_changed',409)
    await authorize(scope,signal)
    return {filename:basename(file.outputName),base64:bytes.toString('base64'),bytes:bytes.length}
  }
  return {health,start,
    async dispatch(action,input,scope,signal){
      if(action==='health')return health()
      await authorize(scope,signal)
      if(action==='start'){
        const {job}=start(input,scope)
        return {job:view(job),...health()}
      }
      if(!input.id&&action==='status')return {...health(),jobs:[...jobs.values()].filter(j=>j.owner===scope.owner&&j.target===scope.target).reverse().map(view)}
      const j=find(input.id,scope)
      if(action==='cancel')return cancel(j)
      if(input.outputFid)return download(j,input.outputFid,scope,signal)
      return {job:view(j),...health()}
    },
    async close(){
      closed=true
      await Promise.all([...tasks.values()].map(t=>cancel(t.job)))
    }
  }
}

export function mountConversion(ctx,{apiRoute,json,defineTool,access,batches,materials,loopback,dataDir,authorizeUpload}){
  async function ownerOnly(requestHeaders){
    if(process.env.JUSCITE_TEAM_MODE==='1')fail('conversion_forbidden',403)
    const auth=await access.authorizeRequest(new Request('http://127.0.0.1/',{headers:requestHeaders}))
    if(!auth.ok||auth.enabled!==false&&!(auth.authenticated&&auth.localOwner))fail('conversion_forbidden',403)
  }
  async function authorize(scope,signal){
    const {target,caseId,requestHeaders,threadId,turnId}=scope
    if(target==='intake'||typeof caseId!=='string'||!/^[\w-]{1,128}$/.test(caseId))fail('conversion_forbidden',403)
    await ownerOnly(requestHeaders)
    if(threadId){
      const current=await materials.scope(threadId,requestHeaders,signal,turnId)
      if(current.caseId!==caseId)fail('conversion_forbidden',403)
    }
    authorizeUpload(target)
    if(target==='registry:'+caseId){
      for(const action of ['edit','export']){
        const value=await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check',{method:'POST',requestHeaders,signal,
          body:{resourceType:'case',resourceId:caseId,caseId,action}})
        if(value?.caseId!==caseId||!value.allowed)fail('conversion_forbidden',403)
      }
    }else if(target!==caseId||threadId)fail('conversion_forbidden',403)
    signal?.throwIfAborted()
  }
  const service=createConversionJobs({dataDir,batches,authorize})
  const identify=(request,q)=>{
    const requestHeaders=new Headers(ctx.connection.requestHeaders?.()||request?.headers)
    const cookie=requestHeaders.get('cookie')||request?.headers.get('cookie')
    if(cookie)requestHeaders.set('cookie',cookie)
    const owner=cookie?hash(cookie):'local_single_user'
    if(q.storage&&!['registry','legacy'].includes(q.storage))fail('invalid_storage')
    return {owner,caseId:q.caseId,target:q.storage==='legacy'?q.caseId:'registry:'+q.caseId,requestHeaders,threadId:q.threadId}
  }
  ctx.effect(()=>()=>service.close())
  for(const [action,method] of [['start','POST'],['status','GET'],['cancel','POST'],['health','GET']]){
    apiRoute('/material-jobs/'+(action==='cancel'?'convert-cancel':action),[method],async request=>{
      try{
        if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin||
          method==='POST'&&!request.headers.get('content-type')?.includes('application/json'))fail('conversion_forbidden',403)
        const q=method==='GET'?Object.fromEntries(new URL(request.url).searchParams):await request.json()
        const scope=identify(request,q)
        if(action==='health')await ownerOnly(scope.requestHeaders)
        const value=await service.dispatch(action,q,scope,request.signal)
        return json({ok:true,...value})
      }catch(e){
        const code=safeCode(e)
        return json({ok:false,code,error:code,...(code==='queue_full'?service.health():{})},e.workspaceStatus||e.status||400)
      }
    })
  }
  ctx.tools.register(defineTool({
    name:'material_convert',policy:'on-request',
    description:'将当前案件已上传的指定材料在本机批量转换，返回作业编号及各件状态。不允许传入路径、密码或云服务。',
    parameters:{case_id:{type:'string',required:true},fids:{type:'array',items:{type:'string'},required:true},target:{type:'string',required:true}},
    async execute({case_id,fids,target},exec){
      if(!exec?.threadId||!exec.turnId)fail('thread_required',403)
      const scope={...identify(null,{caseId:case_id}),threadId:exec.threadId,turnId:exec.turnId}
      await authorize(scope,exec.signal)
      const task=service.start({fids,target},scope,exec.signal)
      await task.finished
      exec.signal?.throwIfAborted()
      return {jobId:task.job.id,status:task.job.status,items:task.job.items}
    }
  }))
  return async(target,request)=>{
    if(typeof target==='string'&&target.startsWith('registry:')){
      const scope=identify(request,{caseId:target.slice(9)})
      await authorize(scope,request.signal)
    }
  }
}
