import {randomUUID} from 'node:crypto'
import {existsSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs'
import {basename,dirname,join,relative,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {reject} from './communication.js'
import {runImmediate} from './lib/materials/tx.js'

export async function pdfRunner(){
  const bin=dirname(process.execPath)
  const installed=basename(bin)==='node-runtime'
  const resources=installed?dirname(bin):join(bin,'resources')
  const roots=[resources]
  if(!installed&&!existsSync(join(resources,'app.asar'))){
    if(process.env.JUSCITE_OFFICE_PYTHON)roots.push(resolve(process.env.JUSCITE_OFFICE_PYTHON,'../../..'))
    for(let dir=import.meta.dirname;dir!==dirname(dir);dir=dirname(dir))roots.push(join(dir,'packaging/assets-src'))
  }
  for(const root of roots){
    const path=join(root,'skills/legal_document_formatting/scripts/pdf-bridge.mjs')
    if(existsSync(path))return (await import(pathToFileURL(path).href)).runPdf
  }
  reject('PDF_ENGINE_UNAVAILABLE','PDF 组件缺失，请修复安装',503)
}

const checked=(ok,message)=>{if(!ok)reject('segment_invalid',message,422)}
const current=ok=>{if(!ok)reject('segment_conflict','片段、证据或原件已变化，请刷新后重试',409)}
function label(value){
  checked(typeof value==='string'&&value.trim()&&value.trim().length<=160,'请填写不超过 160 字的名称')
  return value.trim()
}
function pagesOf(ranges,limit){
  checked(Array.isArray(ranges)&&ranges.length&&ranges.length<=limit,'请选择有效页段')
  const pages=new Set()
  for(const range of ranges){
    checked(Array.isArray(range)&&range.length===2&&range.every(Number.isSafeInteger)&&
      range[0]>=1&&range[1]>=range[0]&&range[1]<=limit,'请检查起止页和原件页数')
    for(let page=range[0];page<=range[1];page++){
      checked(!pages.has(page),'同一片段内不能重复选页')
      pages.add(page)
    }
  }
  return [...pages]
}

function evidenceFolder(evPaths,caseId){
  const root=realpathSync(evPaths.caseRoot)
  checked(typeof caseId==='string'&&!/[\\/:]/.test(caseId)&&!['.','..',''].includes(caseId),'案件目录无效')
  const local=join('cases',caseId,'evidence')
  const path=realpathSync(join(root,local))
  current(relative(root,path)===local)
  return path
}

// A durable list of newly allocated filenames survives interruption. The same
// SQLite write lock prevents recovery from racing the publication transaction.
function recoverPending(s){
  runImmediate(s.db,()=>{
    for(const {filename,case_id} of s.db.prepare('SELECT * FROM evidence_segment_pending').all()){
      if(!/^segment-[a-f0-9-]{36}\.pdf$/.test(filename))reject('segment_path_invalid','临时文件索引损坏',409)
      if(!s.db.prepare('SELECT 1 FROM evidence WHERE case_id=? AND file_name=?').get(case_id,filename)){
        try{unlinkSync(join(evidenceFolder(s.evPaths,case_id),filename))}catch(e){if(e.code!=='ENOENT')throw e}
      }
      s.forget.run(filename,case_id)
    }
  })
}

const listSegments=(db,caseId)=>db.prepare('SELECT snapshot FROM evidence_segments WHERE case_id=? AND removed=0 ORDER BY evidence_id,position,id')
  .all(caseId).map(row=>JSON.parse(row.snapshot))

function writeSegment(db,caseId,segment){
  const json=JSON.stringify(segment)
  db.prepare('INSERT INTO evidence_segments(id,case_id,evidence_id,revision,position,removed,snapshot) VALUES (?,?,?,?,?,?,?) '+
    'ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,position=excluded.position,removed=excluded.removed,snapshot=excluded.snapshot')
    .run(segment.id,caseId,segment.evidenceId,segment.revision,segment.position,segment.removed?1:0,json)
  db.prepare('INSERT INTO evidence_segment_versions VALUES(?,?,?,?)').run(segment.id,caseId,segment.revision,json)
  return segment
}

function sourceFile(s,caseId,id,revision){
  const item=s.readItem(caseId,id),file=s.evidenceStore.get(item.fid)
  current(item.revision===revision&&file?.caseId===caseId&&file.sha256)
  if(item.sourceId===item.fid&&item.sourceRevision)current(item.sourceRevision===file.sha256)
  return file
}

async function readOriginalPdf(comms,caseId,file){
  const data=await comms.interviewEvidence(caseId,{id:file.id,sha256:file.sha256},true)
  return {name:data.name,bytes:Buffer.from(data.base64,'base64')}
}

async function processPdf(run,op,files,options,signal){
  signal.throwIfAborted()
  try{
    const result=await run(op,files,options,signal)
    if(result.info.locked)reject('PASSWORD_REQUIRED','请先解锁原件',422)
    if(result.bytes?.length>16*1024*1024)reject('segment_too_large','派生件超过当前材料读取上限 16 MiB，请分段',422)
    return result
  }catch(error){
    if(signal.aborted||error.code==='PDF_CANCELLED')reject('segment_cancelled','已取消，目录未变更',409)
    if(error.code==='PDF_SIGNATURE_CONFIRM_REQUIRED')reject(error.code,'切并会影响原签名，请明确确认',422)
    if(error.status)throw error
    reject(error.code||'PDF_PROCESS_FAILED','PDF 处理失败，请检查原件后重试',422)
  }
}

function ensureEditable(comms,caseId){
  const row=comms.db.prepare('SELECT case_status FROM cases WHERE id=?').get(caseId)
  if(!row||['archived','closed'].includes(row.case_status))reject('case_closed','案件不存在或只读',409)
}

async function editSegment(s,input,actor,signal){
  const {caseId,action,evidenceId,expectedRevision}=input
  let file,pageCount
  if(action==='create'){
    file=sourceFile(s,caseId,evidenceId,expectedRevision)
    const {info}=await processPdf(await pdfRunner(),'inspect',[await readOriginalPdf(s.comms,caseId,file)],{},signal)
    pageCount=info.page_count
  }else if(action==='update'){
    const row=listSegments(s.db,caseId).find(r=>r.evidenceId===evidenceId&&r.id===input.id)
    current(row&&row.revision===expectedRevision)
    file={id:row.fid,sha256:row.sourceRevision}
  }
  await s.comms.recheck(actor,caseId,'edit',signal)
  if(file)await s.comms.interviewEvidence(caseId,file)
  signal.throwIfAborted()
  return runImmediate(s.db,()=>{
    ensureEditable(s.comms,caseId)
    const item=s.readItem(caseId,evidenceId)
    const rows=listSegments(s.db,caseId).filter(row=>row.evidenceId===evidenceId)
    let segment
    if(action==='create'){
      const live=sourceFile(s,caseId,evidenceId,expectedRevision)
      current(live.id===file.id&&live.sha256===file.sha256)
      segment={id:randomUUID(),evidenceId,fid:file.id,sourceRevision:file.sha256,revision:1,pageCount,position:(rows.at(-1)?.position??-1)+1}
    }else if(action==='reorder'){
      const order=input.segments
      checked(Array.isArray(order)&&order.length===rows.length&&order.every(r=>r?.id)&&new Set(order.map(r=>r.id)).size===rows.length,'排序需包含全部片段且不重复')
      order.forEach(({id,revision},position)=>{
        const row=rows.find(r=>r.id===id)
        current(row&&row.revision===revision)
        writeSegment(s.db,caseId,{...row,revision:revision+1,position})
      })
      return {ok:true,segments:listSegments(s.db,caseId)}
    }else{
      checked(action==='update'||action==='delete','不支持的片段操作')
      const row=rows.find(r=>r.id===input.id)
      current(row&&row.revision===expectedRevision&&row.fid===item.fid)
      segment={...row,revision:row.revision+1}
    }
    if(action==='delete')segment.removed=true
    else{
      segment.name=label(input.name??segment.name)
      segment.pageRanges=input.pageRanges??segment.pageRanges
      pagesOf(segment.pageRanges,segment.pageCount)
    }
    writeSegment(s.db,caseId,segment)
    return {ok:true,segment,segments:listSegments(s.db,caseId)}
  })
}

function selectDerivationSegments(s,caseId,sources){
  const rows=new Map(listSegments(s.db,caseId).map(r=>[r.id,r])),selected=[]
  for(const ref of sources){
    const file=sourceFile(s,caseId,ref.id,ref.revision)
    for(const {id,revision} of ref.segments){
      const row=rows.get(id)
      current(row&&row.evidenceId===ref.id&&row.fid===file.id&&row.sourceRevision===file.sha256&&revision===row.revision)
      selected.push(row)
    }
  }
  checked(selected.length>=2&&selected.length<=100&&new Set(selected.map(r=>r.id)).size===selected.length,'请选 2 到 100 个不同片段')
  return selected
}

async function buildDerivedOutputs(s,caseId,selected,split,confirmSignature,signal){
  const pdf=await pdfRunner(),files=new Map(),pieces=[],consent={confirmSignature}
  let bytes=0,total=0
  for(const row of selected){
    if(!files.has(row.fid)){
      const file=await readOriginalPdf(s.comms,caseId,{id:row.fid,sha256:row.sourceRevision})
      bytes+=file.bytes.length
      checked(bytes<=64*1024*1024,'原件合计不能超过 64 MiB')
      files.set(row.fid,file)
    }
    const pages=pagesOf(row.pageRanges,row.pageCount)
    const piece=await processPdf(pdf,'split',[files.get(row.fid)],{...consent,pages},signal)
    current(piece.info.page_count===pages.length)
    total+=piece.bytes.length
    checked(total<=64*1024*1024,'片段合计不能超过 64 MiB')
    pieces.push(piece)
  }
  const outputs=split?pieces:[await processPdf(pdf,'merge',pieces.map(p=>({bytes:p.bytes,name:'segment.pdf'})),consent,signal)]
  if(!split)current(outputs[0].info.page_count===pieces.reduce((sum,p)=>sum+p.info.page_count,0))
  return {files,outputs}
}

function commitDerivedOutputs(s,{caseId,batchId,expectedRevision,operationId,owner,request,sources,selected,outputs,derived,lookup}){
  const oldIds=[...new Set(selected.map(r=>r.evidenceId))]
  const folderPath=evidenceFolder(s.evPaths,caseId)
  const names=derived.map(()=>'segment-'+randomUUID()+'.pdf')
  runImmediate(s.db,()=>{
    for(const file of names){
      current(!existsSync(join(folderPath,file)))
      s.db.prepare('INSERT INTO evidence_segment_pending VALUES(?,?)').run(file,caseId)
    }
  })
  try{
    return runImmediate(s.db,()=>{
      ensureEditable(s.comms,caseId)
      current(!lookup()&&evidenceFolder(s.evPaths,caseId)===folderPath)
      selectDerivationSegments(s,caseId,sources)
      const now=Date.now()
      for(const [i,row] of derived.entries()){
        const fileName=names[i],data=outputs[i].bytes
        current(s.forget.run(fileName,caseId).changes===1)
        writeFileSync(join(folderPath,fileName),data,{flag:'wx',mode:0o600})
        s.evidenceStore.insert({id:row.fid,caseId,name:row.name+'.pdf',fileName,sourcePath:null,tag:'证据派生件 · 待核',
          size:data.length,createdAt:now,updatedAt:now,sha256:row.sourceRevision})
        row.id=s.saveItem(caseId,{fid:row.fid,name:row.name,pageStart:1,pageEnd:row.pageCount},true).id
        writeSegment(s.db,caseId,{id:randomUUID(),evidenceId:row.id,fid:row.fid,sourceRevision:row.sourceRevision,revision:1,position:0,
          pageCount:row.pageCount,pageRanges:[[1,row.pageCount]],name:row.name,sources:row.sources})
        s.evidenceStore.appendAudit('evidence_registered',row.fid,{caseId,operationId,evidenceId:row.id,
          sha256:row.sourceRevision,size:data.length,sourceIds:row.sources.map(r=>r.segmentId)})
      }
      s.replaceEntries({caseId,batchId,expectedRevision,oldIds,newIds:derived.map(row=>row.id)})
      const result={ok:true,operationId,derived}
      s.db.prepare('INSERT INTO evidence_derivations VALUES(?,?,?,?,?)').run(caseId,owner,operationId,request,JSON.stringify(result))
      return result
    })
  }catch(error){
    recoverPending(s)
    if(error.status)throw error
    reject('segment_commit_failed','登记失败，已撤销本次切并，请重试',503)
  }
}

async function deriveSegments(s,input,actor,signal,owner){
  const {caseId,batchId,expectedRevision,operationId,sources,op}=input,split=op==='split-confirm'
  checked(typeof batchId==='string'&&batchId&&Number.isSafeInteger(expectedRevision),'请选择目录批次并携带对应版本')
  checked(Array.isArray(sources)&&sources.length&&sources.length<=100&&(!split||sources.length===1),'请按顺序选择原件，拆分只允许同一原件')
  checked(sources.every(src=>typeof src?.id==='string'&&Array.isArray(src.segments)&&src.segments.length&&
    src.segments.every(t=>typeof t?.id==='string'&&Number.isSafeInteger(t.revision))),'请选定有效片段')
  const name=split?null:label(input.name)
  const request=JSON.stringify([op,batchId,expectedRevision,name,input.confirmSignature===true,
    sources.map(src=>[src.id,src.revision,src.segments.map(t=>[t.id,t.revision])])])
  const lookup=()=>s.db.prepare('SELECT request,result FROM evidence_derivations WHERE case_id=? AND owner=? AND operation=?').get(caseId,owner,operationId)
  const previous=lookup()
  if(previous){
    current(previous.request===request)
    const result=JSON.parse(previous.result)
    for(const row of result.derived){
      current(s.readItem(caseId,row.id).fid===row.fid)
      await s.comms.interviewEvidence(caseId,{id:row.fid,sha256:row.sourceRevision},true)
    }
    await s.comms.recheck(actor,caseId,'export',signal)
    await s.comms.recheck(actor,caseId,'edit',signal)
    signal.throwIfAborted()
    return {...result,reused:true}
  }
  const selected=selectDerivationSegments(s,caseId,sources)
  const {files,outputs}=await buildDerivedOutputs(s,caseId,selected,split,input.confirmSignature===true,signal)
  await s.comms.recheck(actor,caseId,'export',signal)
  await s.comms.recheck(actor,caseId,'edit',signal)
  for(const id of files.keys())await s.comms.interviewEvidence(caseId,{id,sha256:selected.find(r=>r.fid===id).sourceRevision})
  signal.throwIfAborted()
  const derived=outputs.map(({info},i)=>({
    fid:'ev_'+randomUUID(),name:split?selected[i].name:name,sourceRevision:info.resultRevision,pageCount:info.page_count,
    sources:(split?[selected[i]]:selected).map(r=>({segmentId:r.id,segmentRevision:r.revision,evidenceId:r.evidenceId,
      fid:r.fid,sourceRevision:r.sourceRevision,pageRanges:r.pageRanges,name:r.name})),
  }))
  return commitDerivedOutputs(s,{caseId,batchId,expectedRevision,operationId,owner,request,sources,selected,outputs,derived,lookup})
}

async function dispatchSegments(s,input,actor,signal){
  const {caseId,op,operationId,action}=input
  const read=op==='segments'&&(action==='list'||action==='history')
  await s.comms.access.must(caseId,read?'view':'edit')
  signal.throwIfAborted()
  if(read){
    if(action==='list')return {ok:true,segments:listSegments(s.db,caseId)}
    const row=s.db.prepare('SELECT snapshot FROM evidence_segment_versions WHERE case_id=? AND id=? AND revision=?')
      .get(caseId,input.id,input.revision)
    if(!row)reject('segment_missing','本案片段版本不存在',404)
    return {ok:true,segment:JSON.parse(row.snapshot)}
  }
  if(op==='segments'&&action!=='cancel')return editSegment(s,input,actor,signal)
  checked(typeof operationId==='string'&&/^[\w-]{1,96}$/.test(operationId),'需要任务编号')
  const owner=JSON.stringify([actor.organizationId,actor.principalId])
  const key=JSON.stringify([caseId,owner,operationId])
  if(op==='segments'){
    const task=s.active.get(key)
    if(!task)reject('segment_not_running','该任务已不在运行，请刷新',409)
    task.abort()
    return {ok:true,cancelling:true}
  }
  checked(op==='split-confirm'||op==='merge','不支持的片段操作')
  await s.comms.access.must(caseId,'export')
  if(s.active.has(key))reject('segment_busy','任务仍在运行',409)
  const control=new AbortController()
  s.active.set(key,control)
  const combined=AbortSignal.any([signal,control.signal])
  try{return await deriveSegments(s,input,actor,combined,owner)}
  catch(error){
    if(combined.aborted)reject('segment_cancelled','已取消，目录未变更',409)
    throw error
  }finally{s.active.delete(key)}
}

export function createEvidenceSegments({comms,evidenceStore,evPaths,readItem,replaceEntries,saveItem}){
  const {db}=evidenceStore
  db.exec(
    'CREATE TABLE IF NOT EXISTS evidence_segments ('+
    'id TEXT PRIMARY KEY,case_id TEXT NOT NULL,evidence_id TEXT NOT NULL,revision INTEGER NOT NULL,position INTEGER NOT NULL,'+
    'removed INTEGER NOT NULL DEFAULT 0,snapshot TEXT NOT NULL);'+
    'CREATE INDEX IF NOT EXISTS evidence_segment_order ON evidence_segments(case_id,evidence_id,position);'+
    'CREATE TABLE IF NOT EXISTS evidence_segment_versions ('+
    'id TEXT,case_id TEXT,revision INTEGER,snapshot TEXT NOT NULL,PRIMARY KEY(id,revision));'+
    'CREATE TABLE IF NOT EXISTS evidence_derivations ('+
    'case_id TEXT,owner TEXT,operation TEXT,request TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(case_id,owner,operation));'+
    'CREATE TABLE IF NOT EXISTS evidence_segment_pending (filename TEXT PRIMARY KEY,case_id TEXT NOT NULL);')
  const s={db,comms,evidenceStore,evPaths,readItem,replaceEntries,saveItem,active:new Map(),
    forget:db.prepare('DELETE FROM evidence_segment_pending WHERE filename=? AND case_id=?')}
  if(db.prepare('SELECT 1 FROM evidence_segment_pending LIMIT 1').get())recoverPending(s)
  return {list:caseId=>listSegments(db,caseId),dispatch:(input,actor,signal)=>dispatchSegments(s,input,actor,signal)}
}
