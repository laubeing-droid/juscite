import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {reject} from './communication.js'
import {sourceDigest,sourcePages} from './evidence-integrity.js'
import {pdfRunner} from './evidence-segments.js'
import {runImmediate} from './lib/materials/tx.js'

const positive=n=>Number.isSafeInteger(n)&&n>0
const valid=(ok,message)=>{if(!ok)reject('invalid_material',message,422)}
const conflict=()=>reject('material_changed','材料版本已变化，请重新预览',409)
const missing=()=>reject('material_missing','本案材料不存在',404)
const filled=s=>typeof s==='string'&&s.trim().length>0

// Pages stay at their original physical addresses. Only the volume map is versioned.
function refine(before,operations,revision,restore){
  valid(Array.isArray(operations)&&operations.length>0&&operations.length<=100,'请选择 1 到 100 项调整')
  let rows=before.slice()
  const find=id=>rows.find(r=>r.id===id)??missing()
  for(const [i,op] of operations.entries()){
    valid(op&&typeof op.action==='string','调整命令无效')
    const id=n=>before[0].volumeId+'@'+revision+'.'+(i+1)+'.'+n
    if(op.action==='restore'){
      valid(operations.length===1&&Number.isSafeInteger(op.revision)&&op.revision>=0,'请选择一个历史版本')
      rows=restore(op.revision)
      continue
    }
    if(op.action==='merge'){
      valid(Array.isArray(op.ids)&&op.ids.length>=2&&new Set(op.ids).size===op.ids.length,'请至少选择两份不同材料')
      const parts=op.ids.map(find)
      const merged={...parts[0],id:id(1),parents:op.ids,pages:parts.flatMap(row=>row.pages),
        category:'待核',purposes:[...new Set(parts.flatMap(row=>row.purposes))]}
      rows=rows.flatMap(row=>row===parts[0]?[merged]:parts.includes(row)?[]:[row])
      continue
    }
    const source=find(op.id)
    const index=rows.indexOf(source)
    if(op.action==='split'){
      const groups=op.groups
      valid(Array.isArray(groups)&&groups.length>=2&&groups.every(g=>Array.isArray(g)&&g.length),'拆分至少需要两组页码')
      const allowed=new Set(source.pages),all=groups.flat()
      valid(all.length===allowed.size&&new Set(all).size===all.length&&all.every(p=>allowed.has(p)),'物理页越界、重复或遗漏')
      rows.splice(index,1,...groups.map((pages,n)=>({...source,id:id(n+1),parents:[source.id],pages})))
    }else if(op.action==='reclassify'){
      valid(filled(op.category)&&op.category.length<=100,'请填写材料类型')
      rows[index]={...source,category:op.category.trim()}
    }else if(op.action==='purposes'){
      valid(Array.isArray(op.purposes)&&op.purposes.every(filled),'证明目的应逐条填写')
      rows[index]={...source,purposes:op.purposes.map(s=>s.trim())}
    }else if(op.action==='delete')rows.splice(index,1)
    else reject('invalid_material','不支持的调整方式',422)
  }
  return rows
}

async function readVolumeState(s,input,actor,signal,permission){
  const {caseId,volumeId}=input
  valid(filled(caseId)&&filled(volumeId),'请选择案件和卷宗')
  await s.comms.access.must(caseId,permission)
  const file=s.evidenceStore.get(volumeId)
  if(!file||file.caseId!==caseId)missing()
  const sha=file.sha256
  if(!sha||await sourceDigest(s.evPaths,file,signal)!==sha)conflict()
  let count=/\.pdf$/i.test(file.fileName)?s.counts.get(sha):undefined
  if(!count&&/\.pdf$/i.test(file.fileName)){
    const pdf=await pdfRunner()
    valid(file.size<=64*1024*1024,'PDF 超过当前页数检查上限，请分卷')
    const bytes=await readFile(join(s.evPaths.caseRoot,'cases',caseId,'evidence',file.fileName),{signal})
    if(createHash('sha256').update(bytes).digest('hex')!==sha)conflict()
    try{
      const {info}=await pdf('inspect',[{name:file.name,bytes}],{},signal)
      if(!info.locked&&positive(info.page_count))count=info.page_count
    }catch(e){
      if(signal.aborted)throw e
      reject('material_unreadable','无法核定 PDF 页数，请检查原件',422)
    }
    valid(count,'请先解锁或修复 PDF 原件')
    s.counts.set(sha,count)
  }
  await s.comms.recheck(actor,caseId,permission,signal)
  signal.throwIfAborted()
  const live=s.evidenceStore.get(volumeId)
  if(!live||live.caseId!==caseId||live.sha256!==sha)conflict()
  const pages=sourcePages(s.evidenceStore,s.evPaths,file)
  count??=pages.length
  valid(pages.length<=count,'转录页数超过原件，请复核页界')
  const root=[{id:volumeId,volumeId,pages:Array.from({length:count},(_,i)=>i+1),category:'待核',parents:[],purposes:[]}]
  const history=s.db.prepare('SELECT revision,reason,operator,created_at AS createdAt FROM material_derivations WHERE volume_id=? AND source_sha256=? ORDER BY revision DESC').all(volumeId,sha)
  const revision=history[0]?.revision??0
  const restore=rev=>{
    if(rev===0)return root
    const row=s.db.prepare('SELECT items FROM material_derivations WHERE volume_id=? AND source_sha256=? AND revision=?').get(volumeId,sha,rev)
    if(!row)missing()
    return JSON.parse(row.items)
  }
  return {file,sha,count,pages,revision,history,items:restore(revision),restore}
}

function readPageRange(db,{file,sha,pages,count,items,revision},input){
  const {page_start:start=1,page_end:end=0,context_pages:context=0,material_uid:uid}=input
  const material=uid?items.find(r=>r.id===uid)??missing():null
  const selected=material?.pages??Array.from({length:count},(_,i)=>i+1)
  const last=end===0?(material&&!input.page_start?selected.length:start):end
  valid(positive(start)&&positive(last)&&start<=last&&last<=selected.length,'请输入有效的连续页范围')
  valid(Number.isSafeInteger(context)&&context>=0&&context<=3,'上下文限 0 到 3 页')
  const first=Math.max(1,start-context),until=Math.min(selected.length,last+context)
  const query=db.prepare('SELECT layer,revision,source_revision AS sourceRevision,author,source,body,created_at AS createdAt FROM material_pages WHERE volume_id=? AND source_sha256=? AND physical_page=? ORDER BY layer,revision')
  const rows=selected.slice(first-1,until).map((physicalPage,i)=>{
    const page=pages[physicalPage-1]??{revision:0,status:'unread',text:''}
    const status=page.status==='failed'?'failed':page.text.trim()?'ok':page.status==='unread'?'unread':page.status==='blank'?'blank':'needs_ocr'
    const correction=db.prepare('SELECT operator,reason FROM page_text_revisions WHERE evidence_id=? AND page_no=? AND revision=?').get(file.id,physicalPage,page.revision)
    const layers={transcript:{text:page.text,revision:page.revision,status,author:correction?.operator||'原件提取',source:correction?.reason||file.name}}
    const history=query.all(file.id,sha,physicalPage).map(({body,...entry})=>({...entry,...JSON.parse(body),status:entry.sourceRevision===page.revision?'current':'stale'}))
    for(const row of history)layers[row.layer]=row
    return {id:file.id,materialId:uid||file.id,pageKey:[file.id,sha,physicalPage,page.revision],physicalPage,
      position:first+i,context:first+i<start||first+i>last,status,layers,history}
  })
  const main=rows.filter(r=>!r.context)
  const complete=main.filter(r=>r.status==='ok').length
  return {rows,sourceSha256:sha,revision,complete,requested:main.length,totalPages:count,partial:complete!==main.length,
    pending:main.filter(r=>r.status!=='ok').map(r=>r.physicalPage)}
}

function readReferences(db,file){
  const marks=db.prepare('SELECT id,revision,physical_page AS page,body FROM evidence_annotations WHERE evidence_id=? AND case_id=? ORDER BY revision').all(file.id,file.caseId)
  return {
    marks:[...new Map(marks.map(({body,...mark})=>[mark.id,{...mark,...JSON.parse(body)}])).values()].filter(m=>!m.deleted),
    records:db.prepare('SELECT id,revision,name FROM evidence_records WHERE fid=? AND case_id=? AND deleted_at IS NULL').all(file.id,file.caseId),
    links:db.prepare('SELECT a.id,a.revision,l.target_type,l.target_id,l.target_revision FROM evidence_artifacts a JOIN evidence_links l ON l.artifact_id=a.id WHERE a.evidence_id=? AND a.case_id=?').all(file.id,file.caseId)
  }
}

function editState(s,op,input,actor,state){
  const {file,sha,revision,items,restore,pages,count}=state
  const author=actor.principalId,now=Date.now()
  if(input.sourceSha256!==sha)conflict()
  if(op==='layer'){
    const {page,layer,text,source,expectedRevision,sourceRevision}=input
    valid(positive(page)&&page<=count&&['understanding','memo','citation'].includes(layer),'请选择原页和可编辑层')
    const current=pages[page-1]
    if(!current||current.revision!==sourceRevision)conflict()
    valid(current.text.trim(),'待识别页请先补扫并核对原文')
    valid(filled(text)&&filled(source),'请填写正文和具体来源')
    const body={text}
    if(layer==='citation'){
      valid(current.text.includes(text),'引文须能在当前原页逐字定位')
      const kind=input.kind??(input.speaker?'当事人陈述':'原件摘录')
      valid(['原件摘录','当事人陈述','裁判认定'].includes(kind),'请核对引文性质')
      body.kind=kind
      if(kind==='当事人陈述'||input.speaker||input.time){
        valid(filled(input.speaker)&&filled(input.time),'言词摘录请同时填写说话人和时间')
        Object.assign(body,{speaker:input.speaker,time:input.time})
      }
    }
    const last=s.db.prepare('SELECT max(revision) AS rev FROM material_pages WHERE volume_id=? AND source_sha256=? AND physical_page=? AND layer=?').get(file.id,sha,page,layer)
    if(expectedRevision!==(last.rev??0))conflict()
    s.db.prepare('INSERT INTO material_pages VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(file.id,sha,page,layer,expectedRevision+1,sourceRevision,author,source,JSON.stringify(body),now)
    s.evidenceStore.appendAudit('material_page_layer',file.id,{caseId:file.caseId,author,page,layer,sourceRevision,revision:expectedRevision+1})
    return {revision:expectedRevision+1}
  }
  if(input.expectedRevision!==revision)conflict()
  const operations=op==='batch'?input.operations:[{...input,action:op}]
  valid(filled(input.reason),'请记录调整理由')
  const after=refine(items,operations,revision+1,restore)
  const affected=readReferences(s.db,file)
  const view={before:items,after,affected,revision,sourceSha256:sha}
  if(input.preview===true)return view
  const {ok,...previewed}=input.previewed??{}
  if(JSON.stringify(previewed)!==JSON.stringify(view))conflict()
  s.db.prepare('INSERT INTO material_derivations VALUES(?,?,?,?,?,?,?,?)')
    .run(file.id,sha,revision+1,input.reason,author,now,JSON.stringify(operations,(key,v)=>key==='previewed'?undefined:v),JSON.stringify(after))
  s.evidenceStore.appendAudit('material_refined',file.id,{caseId:file.caseId,author,revision:revision+1,reason:input.reason})
  return {...view,revision:revision+1}
}

async function dispatchMaterialPages(s,op,input,actor,signal){
  const write=op!=='catalog'&&op!=='pages'&&input.preview!==true
  const state=await readVolumeState(s,input,actor,signal,write?'edit':'view')
  if(op==='catalog'){
    const {file,sha,items,revision,count,history}=state
    return {volumeId:file.id,sourceSha256:sha,items,revision,count,history,affected:readReferences(s.db,file)}
  }
  if(op==='pages'){
    const data=readPageRange(s.db,state,input)
    if(input.previewPage===true){
      const {file,sha}=state
      valid(data.rows.length===1&&/\.pdf$/i.test(file.fileName),'请选择一页 PDF 原件')
      const pdf=await pdfRunner()
      const source=await s.comms.interviewEvidence(file.caseId,{id:file.id,sha256:sha},true)
      const {info}=await pdf('preview',[{name:file.name,bytes:Buffer.from(source.base64,'base64')}],{page:data.rows[0].physicalPage},signal)
      await s.comms.recheck(actor,file.caseId,'export',signal)
      valid(info.image,'原件页预览不可用')
      data.image='data:image/png;base64,'+info.image
    }
    if(!input.previewPage)s.evidenceStore.appendAudit('material_read',state.file.id,{
      caseId:state.file.caseId,author:actor.principalId,sourceSha256:state.sha,revision:data.revision,
      pages:data.rows.filter(r=>!r.context).map(r=>[r.physicalPage,r.layers.transcript.revision,r.status])})
    return data
  }
  if(op==='layer'&&!write)reject('invalid_material','页卡编辑不支持预览',422)
  if(!write)return editState(s,op,input,actor,state)
  return runImmediate(s.db,()=>{
    signal.throwIfAborted()
    const {file,sha,revision}=state
    const c=s.comms.db.prepare('SELECT case_status FROM cases WHERE id=?').get(file.caseId)
    if(!c||['closed','archived'].includes(c.case_status))reject('case_closed','本案已只读',409)
    const latest=s.db.prepare('SELECT max(revision) AS rev FROM material_derivations WHERE volume_id=? AND source_sha256=?').get(file.id,sha)
    if((latest.rev??0)!==revision||s.evidenceStore.get(file.id)?.sha256!==sha)conflict()
    if(op==='layer')state.pages=sourcePages(s.evidenceStore,s.evPaths,file)
    return editState(s,op,input,actor,state)
  })
}

export function mountMaterialPages(ctx,{comms,evidenceStore,evPaths,defineTool}){
  const {db}=evidenceStore
  db.exec(`
    CREATE TABLE IF NOT EXISTS material_derivations(
      volume_id TEXT,source_sha256 TEXT,revision INTEGER,reason TEXT,operator TEXT,created_at INTEGER,
      operations TEXT,items TEXT,PRIMARY KEY(volume_id,source_sha256,revision));
    CREATE TABLE IF NOT EXISTS material_pages(
      volume_id TEXT,source_sha256 TEXT,physical_page INTEGER,layer TEXT,revision INTEGER,source_revision INTEGER,
      author TEXT,source TEXT,body TEXT,created_at INTEGER,
      PRIMARY KEY(volume_id,source_sha256,physical_page,layer,revision));
  `)
  const s={db,comms,evidenceStore,evPaths,counts:new Map()}
  const read=(input,actor,signal,permission)=>readVolumeState(s,input,actor,signal,permission)
  const range=(state,input)=>readPageRange(db,state,input)
  const dispatch=(op,input,actor,signal)=>dispatchMaterialPages(s,op,input,actor,signal)
  for(const op of ['catalog','pages','layer','split','merge','reclassify','batch']){
    comms.route('/materials/'+op,'POST',(input,actor,signal)=>dispatch(op,input,actor,signal))
  }
  ctx.tools.register(defineTool({
    name:'evidence_get_page_index',
    description:'按案件和卷宗原件 ID 连续读取页卡。主读页与上下文分列，未读、待识别、空白和失败页不计入完成数，不能据此推断事实已证实。',
    parameters:{caseId:{type:'string',required:true},volume_id:{type:'string',required:true},material_uid:{type:'string'},
      page_start:{type:'number'},page_end:{type:'number'},context_pages:{type:'number'}},
    async execute(args,exec){
      return comms.access.asActor(exec.signal,actor=>dispatch('pages',{...args,volumeId:args.volume_id},actor,exec.signal))
    }
  }))
  // P11-W56（A0292）：evidence_correct 工具直调精化模块所需句柄；只加导出，不改行为。
  return {read,range,dispatch}
}
