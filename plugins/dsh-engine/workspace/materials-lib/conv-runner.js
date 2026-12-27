import {randomUUID} from 'node:crypto'
import {mkdirSync,lstatSync,realpathSync,existsSync,renameSync} from 'node:fs'
import {copyFile,mkdtemp,rm,readFile,stat} from 'node:fs/promises'
import {basename,dirname,extname,join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {Worker} from 'node:worker_threads'
import {tmpdir} from 'node:os'
import {sha256Hex,throwFail} from '../lib/shared.js'

export const UUID_RE=/^[a-f0-9-]{36}$/
export const isUuid=value=>typeof value==='string'&&UUID_RE.test(value)
export const extOf=name=>extname(name).slice(1).toLowerCase()
export const TARGETS=['auto','docx','xlsx','pptx','pdf','png','jpg','jpeg','webp','extract']
export const MODERN={doc:'docx',xls:'xlsx',ppt:'pptx'}
export const IMAGES=['png','jpg','jpeg','webp','bmp','tif','tiff']
export const isLive=s=>s==='running'||s==='queued'
export const safeConvCode=e=>/^[a-z_]{3,55}$/.test(e?.code)?e.code:'conversion_failed'

export function ensureConvDir(dir){
  if(!existsSync(dir))mkdirSync(dir,{recursive:true})
  if(!lstatSync(dir).isDirectory()||realpathSync(dir)!==resolve(dir))throwFail('unsafe_conversion_directory',403)
  return dir
}

export function artifactPath(dir,file){
  if(!isUuid(file.outputFid))throwFail('output_unavailable',404)
  const path=join(dir,file.outputFid)
  const st=lstatSync(path,{throwIfNoEntry:false})
  if(!st?.isFile()||st.nlink!==1||st.size!==file.bytes||st.size>104857600||realpathSync(path)!==path)throwFail('output_changed',409)
  return path
}

function uniqueName(name,index,names){
  const key=s=>s.normalize('NFC').toLowerCase()
  let candidate=name,n=index
  const suffix=extname(name)
  while(names.has(key(candidate)))candidate=name.slice(0,name.length-suffix.length)+' ('+(++n)+')'+suffix
  names.add(key(candidate))
  return candidate
}

function safeName(name){
  if(name.length>480||name.includes('\\')||name.split('/').some(part=>!part||part.length>220||part==='.'||part==='..'||
    /[<>:"|?*\x00-\x1f]|[ .]$/.test(part)||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throwFail('unsafe_archive')
  return name
}

function unpackRar(data,signal){
  return new Promise((ok,no)=>{
    signal.throwIfAborted()
    const worker=new Worker(new URL('../archive-worker.js',import.meta.url),{workerData:data,resourceLimits:{maxOldGenerationSizeMb:192}})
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

async function loadEngine(){
  const executable=dirname(process.execPath)
  const shipped=basename(executable)==='node-runtime'?dirname(executable):join(executable,'resources')
  const roots=[shipped]
  if(basename(executable)!=='node-runtime'&&!existsSync(join(shipped,'app.asar'))&&process.env.JUSCITE_OFFICE_PYTHON)
    roots.push(resolve(process.env.JUSCITE_OFFICE_PYTHON,'../../..'))
  for(const root of roots){
    const file=join(root,'skills/legal_document_formatting/scripts/convert-bridge.mjs')
    if(existsSync(file)&&realpathSync(file)===file&&lstatSync(file).isFile())return (await import(pathToFileURL(file).href)).runConversion
  }
  throwFail('unsupported',400)
}

async function publishOutput(run,output,path,name,parent){
  run.check()
  await run.authorize(run.scope,run.signal)
  await run.batches.conversionFile(run.scope.target,run.scope.owner,parent,run.signal)
  const size=(await stat(path)).size
  if(!size||run.bytes+size>104857600)throwFail('output_limit')
  const digest=sha256Hex(await readFile(path,{signal:run.signal}))
  const outputFid=randomUUID()
  const outputName=uniqueName(safeName(name),run.names.size,run.names)
  await copyFile(path,join(run.staged,outputFid))
  await run.authorize(run.scope,run.signal)
  run.check()
  renameSync(join(run.staged,outputFid),join(run.jobDir,outputFid))
  run.bytes+=size
  Object.assign(output,{outputFid,outputName,outputRevision:digest,
    bytes:size,status:'completed',kind:'converted',sourceRevision:parent.sourceRevision})
}

async function convertSingleRow(run,row,sets){
  const {result,source}=row
  const kind=extOf(result.name)
  const target=run.job.targetKind==='extract'?kind:run.job.targetKind==='auto'?(MODERN[kind]||kind):run.job.targetKind
  const stem=result.name.slice(0,result.name.length-extname(result.name).length)
  const key=randomUUID()
  Object.assign(row,{id:key,target,name:stem+'.'+target,output:join(run.working,key+'.'+target)})
  result.targetKind=target
  result.status='running'
  run.check()
  try{
    if(!target||run.job.targetKind!=='extract'&&!Object.hasOwn(MODERN,kind)&&!['docx','xlsx','pptx','pdf','odt',...IMAGES].includes(kind))throwFail('unsupported')
    if(target===kind){
      if(kind==='pdf')await run.runner({action:'pdf',source},run.signal)
      if(['docx','xlsx','pptx','odt'].includes(kind))await run.runner({action:'check',source},run.signal)
      await publishOutput(run,result,source,result.name,row.parent)
    }else if(IMAGES.includes(kind)){
      await run.runner({action:'image',target,source,output:row.output},run.signal)
      await publishOutput(run,result,row.output,row.name,row.parent)
    }else if(MODERN[kind]===target||target==='pdf'&&['doc','docx','xls','xlsx','ppt','pptx','odt'].includes(kind)){
      const input=join(run.working,key+'.'+kind)
      await copyFile(source,input)
      const list=sets.get(target)||[]
      list.push({...row,source:input})
      sets.set(target,list)
      return
    }else throwFail('unsupported')
  }catch(e){run.check();Object.assign(result,{status:'failed',error:safeConvCode(e)})}
  run.stamp()
}

async function convertRows(run,rows){
  const sets=new Map()
  for(const row of rows)await convertSingleRow(run,row,sets)
  for(const [target,group] of sets){
    for(let i=0;i<group.length;i+=25){
      const batch=group.slice(i,i+25)
      run.check()
      run.job.groups.push(batch.map(x=>x.result.fid))
      for(const x of batch)x.result.group=run.job.groups.length
      run.stamp()
      let states
      try{
        states=await run.runner({action:'office',target,work:run.working,items:batch.map(({id,source,output})=>({id,source,output}))},run.signal)
      }catch(e){run.check();states=batch.map(({id})=>({id,error:safeConvCode(e)}))}
      for(const task of batch){
        try{
          const state=states.find(x=>x.id===task.id)
          if(state?.status!=='completed')throwFail(state?.error||'conversion_failed')
          await publishOutput(run,task.result,task.output,task.name,task.parent)
        }catch(e){run.check();Object.assign(task.result,{status:'failed',error:safeConvCode(e)})}
        run.stamp()
      }
    }
  }
}

async function expandArchive(run,item,source){
  const work=await mkdtemp(join(run.working,'archive-'))
  const input={source,work,password:run.secret[item.fid]}
  const members=extOf(item.name)==='rar'?await unpackRar(input,run.signal):await run.runner({action:'unpack',...input},run.signal)
  if(!members.length)throwFail('empty_archive')
  const rows=members.map(({name,index,size})=>{
    const memberPath=join(work,String(index))
    if(!lstatSync(memberPath).isFile()||lstatSync(memberPath).size!==size)throwFail('invalid_archive')
    return {parent:item,source:memberPath,result:{name:safeName(name),status:'queued',fid:item.fid,index,size}}
  })
  item.children=rows.map(r=>r.result)
  await convertRows(run,rows)
  item.status=rows.every(r=>r.result.status==='completed')?'completed':'failed'
  if(item.status==='failed')item.error='member_failed'
  run.stamp()
}

async function buildBundle(run,outputs){
  const output=join(run.staged,randomUUID())
  await run.runner({action:'bundle',output,items:outputs.map(item=>({source:artifactPath(run.jobDir,item),name:item.outputName}))},run.signal)
  await run.authorize(run.scope,run.signal)
  const digest=sha256Hex(await readFile(output,{signal:run.signal}))
  run.check()
  const outputFid=basename(output)
  const bytes=lstatSync(output).size
  if(bytes>104857600)throwFail('output_limit')
  renameSync(output,join(run.jobDir,outputFid))
  run.job.bundle={outputFid,outputName:'批量转换.zip',bytes,outputRevision:digest,count:outputs.length}
}

export async function executeConversionJob(st,job,scope,secret,signal){
  const generation=job.generation
  const check=()=>{if(signal.aborted||generation!==job.generation)throwFail('cancelled',409)}
  const stamp=()=>{check();job.progress=Math.floor(99*job.items.filter(i=>!isLive(i.status)).length/job.items.length);st.persist(job)}
  const runner=await loadEngine()
  const working=await mkdtemp(join(tmpdir(),'juscite-conversion-'))
  const jobDir=st.dir(job)
  const staged=ensureConvDir(join(jobDir,'.work-'+randomUUID()))
  const run={job,scope,secret,signal,check,stamp,runner,working,staged,jobDir,names:new Set(),bytes:0,authorize:st.authorize,batches:st.batches}
  try{
    check();job.status='running';stamp()
    for(let i=0;i<job.items.length;i+=25){
      const rows=[]
      for(const item of job.items.slice(i,i+25)){
        check()
        try{
          await st.authorize(scope,signal)
          const source=await st.batches.conversionFile(job.target,job.owner,item,signal)
          item.status='running';safeName(item.name)
          const frozen=join(working,randomUUID()+extname(item.name))
          await copyFile(source,frozen)
          if(sha256Hex(await readFile(frozen,{signal}))!==item.sourceRevision)throwFail('material_version_changed')
          if(['zip','rar'].includes(extOf(item.name)))await expandArchive(run,item,frozen)
          else if(job.targetKind==='extract')throwFail('archive_required')
          else rows.push({parent:item,result:item,source:frozen})
        }catch(e){check();Object.assign(item,{status:'failed',error:safeConvCode(e)})}
        stamp()
      }
      await convertRows(run,rows)
    }
    const outputs=job.items.flatMap(i=>i.children||[i]).filter(i=>i.status==='completed')
    if(outputs.length)await buildBundle(run,outputs)
    check();job.progress=100
    job.status=job.items.every(i=>i.status==='completed')?'completed':outputs.length?'partial':'failed'
    for(const row of job.items)st.locks.delete(row.fid)
    st.persist(job)
  }finally{
    await rm(working,{force:true,recursive:true,maxRetries:3})
    await rm(staged,{force:true,recursive:true,maxRetries:3})
  }
}
