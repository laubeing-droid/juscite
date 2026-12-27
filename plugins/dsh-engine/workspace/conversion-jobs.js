import {randomUUID} from 'node:crypto'
import {lstatSync,readdirSync,readFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {basename,join} from 'node:path'
import {atomicJson} from './research-record.js'
import {nowIso,sha256Hex,throwFail} from './lib/shared.js'
import {TARGETS,artifactPath,ensureConvDir,executeConversionJob,isLive,isUuid,safeConvCode} from './materials-lib/conv-runner.js'

const viewJob=({owner,...job})=>structuredClone(job)
const healthOf=st=>({active:st.active.size,queued:st.pending.length,maxActive:2,maxQueued:32})

function interruptJob(st,j){
  j.generation++
  j.cancelRequested=true
  for(const item of j.items)if(isLive(item.status)){
    item.status='cancelled'
    for(const c of item.children||[])if(isLive(c.status))c.status='cancelled'
  }
  j.status='cancelled'
  st.persist(j)
}

function loadExistingJobs(st){
  for(const file of readdirSync(st.root)){
    if(!isUuid(file))continue
    const path=join(st.root,file,'job.json')
    if(!lstatSync(join(st.root,file)).isDirectory()||!lstatSync(path,{throwIfNoEntry:false})?.isFile())continue
    const j=JSON.parse(readFileSync(path,'utf8'))
    if(j.id!==file)continue
    if(isLive(j.status)){j.error='interrupted';interruptJob(st,j)}
    st.jobs.set(j.id,j)
  }
}

function findJob(st,id,scope){
  const j=st.jobs.get(id)
  if(!j||j.owner!==scope.owner||j.target!==scope.target)throwFail('conversion_not_found',404)
  return j
}

function releaseTask(st,t){
  const j=t.job
  for(const row of j.items)st.locks.delete(row.fid)
  st.active.delete(t)
  st.tasks.delete(j.id)
  t.signal?.removeEventListener('abort',t.onAbort)
  t.secret=null
  t.done()
}

function pumpQueue(st){
  while(!st.closed&&st.active.size<2&&st.pending.length){
    const t=st.pending.shift(),j=t.job
    st.active.add(t)
    t.task=executeConversionJob(st,j,t.scope,t.secret,t.controller.signal).catch(e=>{
      if(j.cancelRequested)return
      j.error=safeConvCode(e)
      for(const row of j.items)if(isLive(row.status))Object.assign(row,{status:'failed',error:j.error})
      j.status='failed'
      j.progress=Math.min(99,j.progress)
      st.persist(j)
    }).finally(()=>{releaseTask(st,t);pumpQueue(st)})
  }
}

async function cancelJob(st,j){
  const t=st.tasks.get(j.id)
  if(t&&isLive(j.status)){
    t.controller.abort()
    interruptJob(st,j)
    if(!st.active.has(t)){
      st.pending.splice(st.pending.indexOf(t),1)
      releaseTask(st,t)
    }else await t.task
  }
  return {job:viewJob(j),...healthOf(st)}
}

function startJob(st,q,scope,signal){
  if(st.closed||signal?.aborted)throwFail('cancelled',409)
  const {target,caseId,owner}=scope
  const old=q.retry?findJob(st,q.retry,scope):null
  const fids=q.fids||old?.items.filter(i=>i.status!=='completed').map(i=>i.fid)
  const targetKind=old?.targetKind||q.target
  if(!TARGETS.includes(targetKind)||!Array.isArray(fids)||!fids.length||fids.length>250||
    fids.some(fid=>!isUuid(fid))||new Set(fids).size!==fids.length)throwFail('invalid_conversion')
  const rows=st.batches.conversionSources(target,owner,fids)
  for(const row of rows){
    if(old&&!old.items.some(x=>x.fid===row.fid&&x.sourceRevision===row.sourceRevision&&x.status!=='completed'))throwFail('invalid_retry',409)
    if(q.versions&&q.versions[row.fid]!==row.sourceRevision)throwFail('material_version_changed',409)
    if(st.locks.has(row.fid))throwFail('material_busy',409)
  }
  if(st.active.size>=2&&st.pending.length>=32)throwFail('queue_full',429)
  const job={id:randomUUID(),owner,target,caseId,targetKind,createdAt:nowIso(),
    generation:(old?.generation||0)+1,status:'queued',cancelRequested:false,progress:0,groups:[],retryOf:old?.id,
    items:rows.map(r=>({...r,status:'queued',targetKind}))}
  const secret=Object.create(null)
  for(const row of rows){
    const pwd=q.passwords?.[row.fid]
    if(pwd!==undefined&&(typeof pwd!=='string'||pwd.length>512))throwFail('invalid_password')
    if(pwd)secret[row.fid]=pwd
  }
  st.persist(job);st.jobs.set(job.id,job)
  for(const row of rows)st.locks.add(row.fid)
  const t={job,scope,secret,signal,controller:new AbortController(),onAbort:()=>void cancelJob(st,job)}
  t.finished=new Promise(resolve=>{t.done=resolve})
  signal?.addEventListener('abort',t.onAbort,{once:true})
  st.tasks.set(job.id,t);st.pending.push(t);pumpQueue(st)
  return t
}

async function downloadOutput(st,j,outputFid,scope,signal){
  const bundle=j.bundle&&j.bundle.outputFid===outputFid
  let file=bundle?j.bundle:null
  for(const row of j.items){
    const children=(row.children||[row]).filter(i=>i.status==='completed')
    const item=children.find(i=>i.outputFid===outputFid)
    if(item||bundle&&children.length){
      await st.batches.conversionFile(j.target,j.owner,row,signal)
      if(item)file=item
    }
  }
  if(!file)throwFail('output_unavailable',404)
  const bytes=await readFile(artifactPath(st.dir(j),file),{signal})
  if(sha256Hex(bytes)!==file.outputRevision)throwFail('output_changed',409)
  await st.authorize(scope,signal)
  return {filename:basename(file.outputName),base64:bytes.toString('base64'),bytes:bytes.length}
}

export function createConversionJobs({dataDir,batches,authorize}){
  const root=ensureConvDir(join(dataDir,'conversion-jobs'))
  const dir=j=>ensureConvDir(join(root,j.id))
  const st={root,batches,authorize,dir,persist:j=>atomicJson(join(dir(j),'job.json'),j),
    jobs:new Map(),locks:new Set(),pending:[],active:new Set(),tasks:new Map(),closed:false}
  loadExistingJobs(st)
  return {
    health:()=>healthOf(st),
    start:(q,scope,signal)=>startJob(st,q,scope,signal),
    async dispatch(action,input,scope,signal){
      if(action==='health')return healthOf(st)
      await authorize(scope,signal)
      if(action==='start')return {job:viewJob(startJob(st,input,scope).job),...healthOf(st)}
      if(!input.id&&action==='status')return {...healthOf(st),jobs:[...st.jobs.values()].filter(j=>j.owner===scope.owner&&j.target===scope.target).reverse().map(viewJob)}
      const j=findJob(st,input.id,scope)
      if(action==='cancel')return cancelJob(st,j)
      if(input.outputFid)return downloadOutput(st,j,input.outputFid,scope,signal)
      return {job:viewJob(j),...healthOf(st)}
    },
    async close(){st.closed=true;await Promise.all([...st.tasks.values()].map(t=>cancelJob(st,t.job)))},
  }
}

async function assertOwnerOnly(access,requestHeaders){
  if(process.env.JUSCITE_TEAM_MODE==='1')throwFail('conversion_forbidden',403)
  const auth=await access.authorizeRequest(new Request('http://127.0.0.1/',{headers:requestHeaders}))
  if(!auth.ok||auth.enabled!==false&&!(auth.authenticated&&auth.localOwner))throwFail('conversion_forbidden',403)
}

async function authorizeConversion({access,materials,loopback,authorizeUpload},scope,signal){
  const {target,caseId,requestHeaders,threadId,turnId}=scope
  if(target==='intake'||typeof caseId!=='string'||!/^[\w-]{1,128}$/.test(caseId))throwFail('conversion_forbidden',403)
  await assertOwnerOnly(access,requestHeaders)
  if(threadId){
    const current=await materials.scope(threadId,requestHeaders,signal,turnId)
    if(current.caseId!==caseId)throwFail('conversion_forbidden',403)
  }
  authorizeUpload(target)
  if(target==='registry:'+caseId){
    for(const action of ['edit','export']){
      const value=await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check',{method:'POST',requestHeaders,signal,
        body:{resourceType:'case',resourceId:caseId,caseId,action}})
      if(value?.caseId!==caseId||!value.allowed)throwFail('conversion_forbidden',403)
    }
  }else if(target!==caseId||threadId)throwFail('conversion_forbidden',403)
  signal?.throwIfAborted()
}

function identifyConversionScope(ctx,request,q){
  const requestHeaders=new Headers(ctx.connection.requestHeaders?.()||request?.headers)
  const cookie=requestHeaders.get('cookie')||request?.headers.get('cookie')
  if(cookie)requestHeaders.set('cookie',cookie)
  const owner=cookie?sha256Hex(cookie):'local_single_user'
  if(q.storage&&!['registry','legacy'].includes(q.storage))throwFail('invalid_storage')
  return {owner,caseId:q.caseId,target:q.storage==='legacy'?q.caseId:'registry:'+q.caseId,requestHeaders,threadId:q.threadId}
}

export function mountConversion(ctx,deps){
  const {apiRoute,json,defineTool,access,batches,dataDir}=deps
  const authorize=(scope,signal)=>authorizeConversion(deps,scope,signal)
  const identify=(request,q)=>identifyConversionScope(ctx,request,q)
  const service=createConversionJobs({dataDir,batches,authorize})
  ctx.effect(()=>()=>service.close())
  for(const [action,method] of [['start','POST'],['status','GET'],['cancel','POST'],['health','GET']]){
    apiRoute('/material-jobs/'+(action==='cancel'?'convert-cancel':action),[method],async request=>{
      try{
        if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin||
          method==='POST'&&!request.headers.get('content-type')?.includes('application/json'))throwFail('conversion_forbidden',403)
        const q=method==='GET'?Object.fromEntries(new URL(request.url).searchParams):await request.json()
        const scope=identify(request,q)
        if(action==='health')await assertOwnerOnly(access,scope.requestHeaders)
        return json({ok:true,...await service.dispatch(action,q,scope,request.signal)})
      }catch(e){
        const code=safeConvCode(e)
        return json({ok:false,code,error:code,...(code==='queue_full'?service.health():{})},e.workspaceStatus||e.status||400)
      }
    })
  }
  ctx.tools.register(defineTool({
    name:'material_convert',policy:'on-request',
    description:'将当前案件已上传的指定材料在本机批量转换，返回作业编号及各件状态。不允许传入路径、密码或云服务。',
    parameters:{case_id:{type:'string',required:true},fids:{type:'array',items:{type:'string'},required:true},target:{type:'string',required:true}},
    async execute({case_id,fids,target},exec){
      if(!exec?.threadId||!exec.turnId)throwFail('thread_required',403)
      const scope={...identify(null,{caseId:case_id}),threadId:exec.threadId,turnId:exec.turnId}
      await authorize(scope,exec.signal)
      const task=service.start({fids,target},scope,exec.signal)
      await task.finished
      exec.signal?.throwIfAborted()
      return {jobId:task.job.id,status:task.job.status,items:task.job.items}
    }
  }))
  return async(target,request)=>{
    if(typeof target==='string'&&target.startsWith('registry:'))await authorize(identify(request,{caseId:target.slice(9)}),request.signal)
  }
}
