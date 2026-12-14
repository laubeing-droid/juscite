import {spawn} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import {createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {delimiter, dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {reject} from './communication.js'

const worker=fileURLToPath(new URL('./page-vision-worker.py',import.meta.url))
const lang='chi_sim+eng'
const hash=data=>createHash('sha256').update(data).digest('hex')
const safe=value=>typeof value==='string' && /^[a-zA-Z0-9_\u4e00-\u9fff-][a-zA-Z0-9_.\u4e00-\u9fff-]{0,119}$/.test(value) && !value.includes('..') && !value.endsWith('.')
const unsafe=()=>reject('vision_path','卷内路径无效或存在重定向',409)
function folder(evPaths,caseId,evidenceId,create=false) {
  if(!safe(caseId)||!safe(evidenceId))unsafe()
  let path=resolve(evPaths.caseRoot)
  if(!existsSync(path)&&!create)return null
  if(!lstatSync(path).isDirectory())unsafe()
  for(const part of ['cases',caseId,'page-vision',evidenceId]){
    path=join(path,part)
    if(!existsSync(path)){
      if(!create)return null
      mkdirSync(path)
    }
    if(!lstatSync(path).isDirectory())unsafe()
  }
  return path
}
function read(path) {
  if(!existsSync(path))return null
  const info=lstatSync(path)
  if(!info.isFile()||info.nlink!==1||info.size>1024*1024)unsafe()
  try{return JSON.parse(readFileSync(path,'utf8'))}
  catch(e){if(e instanceof SyntaxError)return null;throw e}
}
function save(path,data){
  const tmp=path+'.'+randomUUID()+'.tmp'
  try{
    writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600})
    renameSync(tmp,path)
  }finally{rmSync(tmp,{force:true})}
}
const keyFor=(card)=>hash(JSON.stringify([card.sha256,card.dpi,card.engineKey,lang,card.caseId,card.evidenceId,card.page]))
function valid(card,caseId,evidenceId,sourceSha256,page){
  return card && card.caseId===caseId && card.evidenceId===evidenceId && card.page===page && card.pageNo===page &&
    (!sourceSha256||sourceSha256===card.sourceSha256) && ['ok','blank','failed','cancelled'].includes(card.status) &&
    (card.status!=='ok'||(typeof card.text==='string'&&!!card.text.trim())) && card.cacheKey===keyFor(card)
}
export function readPageCards(evPaths,caseId,evidenceId,sourceSha256) {
  const dir=folder(evPaths,caseId,evidenceId)
  if(!dir)return []
  const cards=[]
  for(const f of readdirSync(dir)){
    if(!/^[1-9]\d*\.json$/.test(f))continue
    const card=read(join(dir,f))
    if(valid(card,caseId,evidenceId,sourceSha256,Number(f.slice(0,-5))))cards.push(card)
  }
  return cards.sort((a,b)=>a.page-b.page)
}
function runtimeRoot(){
  if(process.env.JUSCITE_OFFICE_PYTHON)return dirname(dirname(resolve(process.env.JUSCITE_OFFICE_PYTHON)))
  for(const root of (process.env.JUSCITE_SKILL_ROOTS||'').split(delimiter).filter(Boolean)){
    const office=resolve(root,'../office-runtime')
    if(existsSync(office))return office
  }
  for(let dir=dirname(worker);dir!==dirname(dir);dir=dirname(dir)){
    for(const root of [dir,join(dir,'packaging','assets-src')]){
      if(existsSync(join(root,'office-runtime')))return join(root,'office-runtime')
    }
  }
  return ''
}
function runtime(root=runtimeRoot()){
  const python=join(root,'python','python.exe')
  if(!root||!existsSync(python))return {error:'python_missing'}
  const lib=join(root,'python','Lib','site-packages')
  const engine=join(root,'tesseract')
  const parts=[[worker,'worker_missing'],[join(lib,'pypdfium2_raw','pdfium.dll'),'renderer_missing'],
    [join(lib,'pypdfium2','__init__.py'),'renderer_missing'],[join(lib,'PIL','Image.py'),'renderer_missing'],
    [join(engine,'tesseract.exe'),'engine_missing'],[join(engine,'tesseract55.dll'),'engine_missing'],
    ...lang.split('+').map(code=>[join(engine,'tessdata',code+'.traineddata'),'language_missing_'+code])]
  const digest=createHash('sha256')
  for(const [file,error] of parts){
    if(!existsSync(file)||!lstatSync(file).isFile())return {error}
    digest.update(readFileSync(file))
  }
  return {python,engineKey:digest.digest('hex')}
}

function execute(rt,args,signal){
  if(signal.aborted)return Promise.resolve({status:'cancelled'})
  const env={SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,OMP_THREAD_LIMIT:'1'}
  return new Promise(resolve=>{
    const child=spawn(rt.python,['-I','-B','-X','utf8',worker,'--lang',lang,'--timeout','40',...args],
      {cwd:dirname(worker),env,windowsHide:true,stdio:['ignore','pipe','ignore']})
    let error='',output=''
    const abort=()=>child.kill()
    signal.addEventListener('abort',abort,{once:true})
    const timer=setTimeout(()=>{error='timeout';abort()},45000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',chunk=>{
      if(output.length+chunk.length>512000){error='output_limit';abort()}
      else output+=chunk
    })
    child.once('error',()=>{error='worker_unavailable'})
    child.once('close',code=>{
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      if(signal.aborted)return resolve({status:'cancelled'})
      if(code===124)error='timeout'
      if(!error && (code===0||code===2)){
        try{
          const page=JSON.parse(output)
          if((code===0&&['ok','blank'].includes(page.status))||(code===2&&page.status==='failed'))return resolve(page)
        }catch(e){error='invalid_output'}
      }
      resolve({status:'failed',error:error||'worker_failed'})
    })
  })
}
export async function visionReadiness(signal=AbortSignal.timeout(45000),root) {
  const rt=runtime(root)
  if(rt.error)return {ready:false,error:rt.error}
  const result=await execute(rt,['--readiness'],signal)
  return result.status==='ok'?{ready:true,engine:result.engine,lang}:{ready:false,error:result.error||'cancelled'}
}

export function mountPageVision(ctx,{comms,evidenceStore,evPaths}){
  const active=new Map(),failed=new Map()
  const sourceCache=new Map()
  const identity=a=>JSON.stringify([a.organizationId,a.principalId])
  const idFor=({caseId,evidenceId})=>caseId+'/'+evidenceId
  const changed=()=>reject('vision_changed','材料副本已变动，请刷新后重新登记',409)
  function sourceRecord({caseId,evidenceId}){
    const file=evidenceStore.get(evidenceId)
    if(!file||file.caseId!==caseId)reject('vision_missing','找不到本案登记材料',404)
    if(!safe(file.fileName)||!file.fileName.toLowerCase().endsWith('.pdf'))reject('vision_type','仅支持登记的 PDF 副本',422)
    const dir=join(evPaths.caseRoot,'cases',caseId,'evidence')
    if(!lstatSync(dir).isDirectory())unsafe()
    const path=join(dir,file.fileName)
    if(!existsSync(path))changed()
    const stat=lstatSync(path,{bigint:true})
    if(!stat.isFile()||stat.nlink!==1n)unsafe()
    const stamp=[file.caseId,file.fileName,file.sha256,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':')
    return {path,stamp,file}
  }
  function editable(caseId){
    if(comms.db.prepare("SELECT 1 FROM cases WHERE id=? AND case_status IN ('closed','archived')").get(caseId))
      reject('vision_closed','项目已关闭，不能更新页卡',409)
  }
  async function source(input,permission,signal){
    const {caseId,evidenceId}=input
    if(!safe(caseId)||!safe(evidenceId))unsafe()
    await comms.access.must(caseId,permission)
    folder(evPaths,caseId,evidenceId)
    const item=sourceRecord(input)
    if(permission==='edit')editable(caseId)
    const prior=sourceCache.get(evidenceId)
    if(prior?.stamp===item.stamp)return prior
    const hash=createHash('sha256')
    for await(const chunk of createReadStream(item.path,{signal}))hash.update(chunk)
    item.sourceSha256=hash.digest('hex')
    if((item.file.sha256&&item.file.sha256!==item.sourceSha256)||sourceRecord(input).stamp!==item.stamp)changed()
    if(sourceCache.size>=32)sourceCache.clear()
    sourceCache.set(evidenceId,item)
    return item
  }
  const jobView=({owner,...job})=>job
  async function startPageVisionJob(input,actor,signal,force=false){
    const {caseId,evidenceId,dpi=300}=input
    const material=await source(input,'edit',signal)
    const {sourceSha256,path,stamp}=material,id=idFor(input)
    if(input.sourceSha256&&input.sourceSha256!==sourceSha256)changed()
    if(![200,300].includes(dpi))reject('vision_dpi','请选择 200 或 300 DPI')
    if(active.has(id)||active.size>=2)reject('vision_busy','识别任务进行中，请稍后重试',409)
    const rt=runtime()
    if(rt.error)reject(rt.error,'请修复随附页卡组件：'+rt.error,503)
    const controller=new AbortController()
    const job={id:randomUUID(),caseId,evidenceId,sourceSha256,owner:identity(actor),status:'running',dpi,
      totalPages:null,processed:0,cached:0,ocrCalls:0,modelCalls:0,failed:0,blank:0,cancelled:0,startedAt:Date.now()}
    const record={controller,job}
    failed.delete(id)
    active.set(id,record)
    const fresh=async()=>{
      await comms.recheck(actor,caseId,'edit',AbortSignal.timeout(15000))
      editable(caseId)
      if(sourceRecord(input).stamp!==stamp)changed()
      return folder(evPaths,caseId,evidenceId,true)
    }
    try{
      const count=await execute(rt,['--pdf',path,'--count'],signal)
      if(count.status!=='ok'||!Number.isSafeInteger(count.totalPages)||count.totalPages<1)
        reject('vision_count','无法读取 PDF 页数，请检查加密或文件损坏',422)
      job.totalPages=count.totalPages
      if((force||input.pages!==undefined)&&(!Array.isArray(input.pages)||!input.pages.length||input.pages.some(i=>!Number.isInteger(i)||i<1||i>count.totalPages)))
        reject('vision_page','补扫页须为有效原页号')
      const selected=input.pages?[...new Set(input.pages)]:Array.from({length:count.totalPages},(_,i)=>i+1)
      job.requested=selected.length
      const dir=await fresh()
      if(signal.aborted||controller.signal.aborted)reject('vision_cancelled','作业已取消',409)
      const persist=()=>save(join(dir,'job.json'),job)
      persist()
      async function run(){
        try{
          for(const page of selected){
            await fresh()
            const location=join(dir,page+'.json')
            const current=read(location)
            if(!force && valid(current,caseId,evidenceId,sourceSha256,page) && current.dpi===dpi && current.engineKey===rt.engineKey &&
              ['ok','blank'].includes(current.status)){
              job.cached++
              if(current.status==='blank')job.blank++
            }else{
              job.currentPage=page
              const result=await execute(rt,['--pdf',path,'--page',String(page),'--dpi',String(dpi)],controller.signal)
              await fresh()
              if(controller.signal.aborted)result.status='cancelled'
              const card={caseId,evidenceId,page,pageNo:page,totalPages:job.totalPages,sourceSha256,dpi,engineKey:rt.engineKey,
                status:result.status,text:result.status==='ok'?result.text:'',error:result.error||null,sha256:result.sha256||'',
                engine:result.engine||'Tesseract',lang,updatedAt:Date.now()}
              card.cacheKey=keyFor(card)
              save(location,card)
              if(card.status!=='ok')job[card.status]++
              job.ocrCalls+=result.calls||0
            }
            job.processed++
            job.currentPage=null
            if(job.processed%10===0)await new Promise(resolve=>setImmediate(resolve))
          }
          job.status=controller.signal.aborted?'cancelled':job.failed?'partial':'done'
        }catch(error){
          job.status='failed'
          job.error=error.code||'vision_worker'
        }finally{
          job.finishedAt=Date.now()
          active.delete(id)
          if(folder(evPaths,caseId,evidenceId)===dir)persist()
        }
      }
      record.done=run().catch(error=>{
        // A failed final receipt must remain observable until the next run.
        job.status='failed'
        job.error=error.code||'vision_save_failed'
        failed.set(id,job)
      })
      return {job:jobView(job)}
    }catch(e){active.delete(id);throw e}
  }
  async function listPageCards(input,actor,signal){
    const {caseId,evidenceId}=input
    const {sourceSha256,stamp}=await source(input,'view',signal)
    await comms.recheck(actor,caseId,'view',signal)
    if(sourceRecord(input).stamp!==stamp)changed()
    const dir=folder(evPaths,caseId,evidenceId)
    const running=active.get(idFor(input))?.job
    let job=running||failed.get(idFor(input))||(dir&&read(join(dir,'job.json')))
    if(!job||job.sourceSha256!==sourceSha256||job.caseId!==caseId||job.evidenceId!==evidenceId)job=null
    if(job?.status==='running'&&!running)job={...job,status:'interrupted'}
    const offset=Number(input.offset??0),limit=Number(input.limit??100)
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)reject('vision_slice','页段无效')
    const totalPages=job?.totalPages??null,cards=[]
    for(let page=offset+1;dir&&page<=Math.min(totalPages,offset+limit);page++){
      const card=read(join(dir,page+'.json'))
      if(valid(card,caseId,evidenceId,sourceSha256,page))cards.push(card)
    }
    return {cards,sourceSha256,totalPages,job:job&&{...jobView(job),canCancel:!!running&&identity(actor)===job.owner}}
  }
  for(const path of ['/vision-readiness','/page-vision/readiness'])comms.route(path,'GET',(_input,_actor,signal)=>visionReadiness(signal))
  comms.route('/page-vision/pages','GET',listPageCards)
  comms.route('/page-vision/start','POST',startPageVisionJob)
  comms.route('/page-vision/rescan','POST',(input,actor,signal)=>startPageVisionJob(input,actor,signal,true))
  comms.route('/page-vision/cancel','POST',async(input,actor,signal)=>{
    await source(input,'edit',signal)
    const current=active.get(idFor(input))
    if(!current||current.job.id!==input.jobId||current.job.owner!==identity(actor))
      reject('vision_unknown','当前无可取消的本人任务',404)
    current.controller.abort()
    return {job:jobView(current.job)}
  })
  ctx.effect(()=>async()=>{
    const all=[...active.values()]
    for(const item of all)item.controller.abort()
    await Promise.allSettled(all.map(item=>item.done))
  })
}
