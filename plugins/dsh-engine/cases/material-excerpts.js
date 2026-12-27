import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {dirname,basename,join} from 'node:path'
import {reject} from './communication.js'
import {sourcePages} from './evidence-integrity.js'
import {readPageCards} from './page-vision.js'
import {runImmediate} from './lib/materials/tx.js'

const check=(ok,message)=>{if(!ok)reject('excerpt_invalid',message,422)}
const changed=()=>reject('excerpt_changed','摘录、对照或来源已变化，请刷新后重新选择',409)
const filled=s=>typeof s==='string'&&!!s.trim()

// Plain runs preserve literal text. Never interpret a quotation as Markdown or markup.
const script=String.raw`
import io,json,sys
from docx import Document
data=json.loads(sys.stdin.buffer.read())
d=Document()
d.add_heading("言词摘录与对照",0)
d.add_paragraph("供核对。原话、摘要与人工解释分列，时间按录入保留。措辞不同不等于矛盾。")
def field(k,v):
    p=d.add_paragraph()
    p.add_run(k+"　").bold=True
    p.add_run(str(v))
for i,r in enumerate(data["rows"],1):
    d.add_heading(str(i)+"　"+r["name"],1)
    field("说话人",r["speaker"])
    field("事件时间",r["time"])
    field("原话",r["text"].replace("\r\n","\n"))
    field("摘要（理解层）",r["summary"] or "未提供当前版本摘要")
    field("引文来源",r["source"]+"　记录人 "+r["author"])
    if r["summary"]:field("摘要来源",r["summarySource"]+"　记录人 "+r["summaryAuthor"])
    field("位置",f'第 {r["page"]} 页 / 共 {r["total"]} 页（{r["basis"]}）　页型 {r["pageType"]}')
    field("材料类型",r["category"])
    field("材料 ID",r["materialId"])
    field("卷 ID",r["volumeId"])
    field("版本",f'目录 {r["catalog"]}　转录 {r["sourceRevision"]}　引文 {r["revision"]}　摘要 {r["summaryRevision"]}')
    field("原件 SHA-256",r["sha"])
for p in data["pairs"]:
    d.add_heading(f'摘录 {p["left"]} ↔ 摘录 {p["right"]}（待核）',2)
    field("人工解释",p["explanation"] or "暂无")
    field("待追问",p["question"] or "暂无")
    field("记录人",p["author"]+"　对照版本 "+str(p["revision"]))
out=io.BytesIO()
d.save(out)
sys.stdout.buffer.write(out.getvalue())
`

function assemble(data,signal){
  const bin=dirname(process.execPath)
  const resources=basename(bin)==='node-runtime'?dirname(bin):join(bin,'resources')
  const packaged=join(resources,'office-runtime','python','python.exe')
  let python=packaged
  if(!existsSync(packaged)&&basename(bin)!=='node-runtime'&&!existsSync(join(resources,'app.asar'))){
    python=process.env.JUSCITE_OFFICE_PYTHON
    if(!python)for(let dir=import.meta.dirname;dir!==dirname(dir);dir=dirname(dir)){
      const candidate=join(dir,'packaging/assets-src/office-runtime/python/python.exe')
      if(existsSync(candidate)){python=candidate;break}
    }
  }
  if(!python||!existsSync(python))reject('office_unavailable','随包文书组件不可用，请检查安装',503)
  const bytes=Buffer.from(JSON.stringify(data))
  check(bytes.length<=8*1024*1024,'所选内容超过 8 MiB，请分批下载')
  return new Promise((resolve,fail)=>{
    const child=execFile(python,['-I','-B','-c',script],{windowsHide:true,signal,timeout:60000,maxBuffer:16*1024*1024,encoding:'buffer'},
      (error,out)=>error?fail(error):resolve(out.toString('base64')))
    child.stdin.on('error',fail)
    child.stdin.end(bytes)
  })
}

function collectVolumeRows(s,caseId,state,rows,unavailable){
  const {db,evidenceStore,evPaths,materialPages}=s
  const {file,sha,count,items,revision:catalog}=state
  const live=evidenceStore.get(file.id)
  if(!live||live.sha256!==sha||live.caseId!==caseId||live.name!==file.name)changed()
  const newest=db.prepare('SELECT MAX(revision) AS rev FROM material_derivations WHERE volume_id=? AND source_sha256=?').get(file.id,sha)
  if((newest.rev??0)!==catalog)changed()
  state.pages=sourcePages(evidenceStore,evPaths,file)
  const cards=new Map(readPageCards(evPaths,caseId,file.id,sha).map(c=>[c.pageNo,c]))
  const addresses=new Map()
  for(const item of items)for(const page of item.pages)addresses.set(page,item)
  const pages=db.prepare("SELECT DISTINCT physical_page AS page FROM material_pages WHERE volume_id=? AND source_sha256=? AND layer='citation' ORDER BY physical_page").all(file.id,sha)
  for(const {page} of pages){
    const item=addresses.get(page)
    if(!item)continue
    const {layers,status}=materialPages.range(state,{page_start:page,page_end:page}).rows[0]
    const {citation:c,understanding:u,transcript:t}=layers
    if(!c.speaker&&!c.time)continue
    if(status!=='ok'||c.status!=='current'||!filled(c.speaker)||!filled(c.time)||!filled(c.text)||!t.text.includes(c.text)){
      unavailable.push({volumeId:file.id,name:file.name,page})
      continue
    }
    const summary=u?.status==='current'?u:null
    const key=JSON.stringify([file.id,sha,catalog,page,t.revision,c.revision,summary?.revision??0])
    const card=cards.get(page)
    const corrected=db.prepare('SELECT 1 FROM page_text_revisions WHERE evidence_id=? AND page_no=? AND revision=?').get(file.id,page,t.revision)
    rows.push({key,name:file.name,volumeId:file.id,sha,catalog,materialId:item.id,category:item.category,page,total:count,
      basis:/\.pdf$/i.test(file.fileName)?'原件物理页':'转录分页',
      pageType:corrected?'人工修订页':card&&card.updatedAt===t.revision?'OCR 页':'文本转录页',
      speaker:c.speaker,time:c.time,text:c.text,source:c.source,author:c.author,revision:c.revision,sourceRevision:t.revision,
      summary:summary?.text||'',summaryRevision:summary?.revision??0,summarySource:summary?.source,summaryAuthor:summary?.author})
  }
}

async function snapshotExcerpts(s,input,actor,signal,permission){
  const {caseId,volumeIds}=input
  check(filled(caseId)&&Array.isArray(volumeIds)&&volumeIds.length&&volumeIds.every(filled)&&
    new Set(volumeIds).size===volumeIds.length,'请选定本案不同卷宗')
  const states=[]
  for(const volumeId of volumeIds)states.push(await s.materialPages.read({caseId,volumeId},actor,signal,permission))
  await s.comms.recheck(actor,caseId,permission,signal)
  signal.throwIfAborted()
  const rows=[],unavailable=[]
  for(const state of states)collectVolumeRows(s,caseId,state,rows,unavailable)
  const current=new Set(rows.map(r=>r.key))
  const pairs=s.db.prepare(`SELECT a,b,revision,explanation,question,author FROM material_comparisons WHERE case_id=?
    AND (a,b,revision) IN (SELECT a,b,max(revision) FROM material_comparisons WHERE case_id=? GROUP BY a,b) ORDER BY a,b`)
    .all(caseId,caseId).filter(p=>current.has(p.a)&&current.has(p.b))
  const progress=states.map(({file,pages,count})=>{
    const pending=[]
    for(let n=1;n<=count;n++)if(!pages[n-1]?.text.trim())pending.push(n)
    return {volumeId:file.id,name:file.name,count,pending,complete:count-pending.length}
  })
  return {rows,pairs,unavailable,progress,complete:progress.reduce((sum,p)=>sum+p.complete,0),total:progress.reduce((sum,p)=>sum+p.count,0)}
}

async function handleExcerptsRoute(s,input,actor,signal){
  const {caseId,action,keys}=input??{}
  check(['list','compare','export'].includes(action),'请选择查看、对照或导出')
  const snapshotNow=()=>snapshotExcerpts(s,input,actor,signal,action==='list'?'view':action==='compare'?'edit':'export')
  const view=await snapshotNow()
  if(action==='list')return view
  check(Array.isArray(keys)&&keys.length&&keys.every(filled)&&new Set(keys).size===keys.length,'请勾选不重复的摘录')
  const selected=new Map(view.rows.map(r=>[r.key,r]))
  const rows=keys.map(key=>selected.get(key)??changed())
  if(action==='compare'){
    const {explanation='',question='',expectedRevision}=input
    check(keys.length===2&&typeof explanation==='string'&&typeof question==='string'&&(filled(explanation)||filled(question)),
      '请选两条原话，填写人工解释或待追问')
    const [a,b]=keys.slice().sort()
    return runImmediate(s.db,()=>{
      const item=s.comms.db.prepare("SELECT case_status FROM cases WHERE id=? AND deleted_at=''").get(caseId)
      if(!item||['closed','archived'].includes(item.case_status))reject('case_closed','本案只读',409)
      const last=s.db.prepare('SELECT MAX(revision) AS rev FROM material_comparisons WHERE case_id=? AND a=? AND b=?').get(caseId,a,b)
      if((last.rev??0)!==expectedRevision)changed()
      const revision=expectedRevision+1
      s.db.prepare('INSERT INTO material_comparisons VALUES(?,?,?,?,?,?,?,?)').run(caseId,a,b,revision,explanation,question,actor.principalId,Date.now())
      s.evidenceStore.appendAudit('material_comparison',rows[0].volumeId,{caseId,a,b,author:actor.principalId,revision})
      return {revision}
    })
  }
  const build=source=>({rows:keys.map(key=>source.rows.find(r=>r.key===key)??changed()),
    pairs:source.pairs.filter(p=>keys.includes(p.a)&&keys.includes(p.b)).map(({a,b,...p})=>({...p,left:keys.indexOf(a)+1,right:keys.indexOf(b)+1}))})
  const data=build(view)
  if(JSON.stringify(input.pairRevisions)!==JSON.stringify(data.pairs.map(p=>[p.left,p.right,p.revision])))changed()
  let base64
  try{base64=await assemble(data,signal)}
  catch(e){if(signal.aborted||e.code==='office_unavailable'||e.code==='excerpt_invalid')throw e
    reject('docx_failed','装配失败，请检查文书组件和控制字符，或分批重试',503)}
  if(JSON.stringify(build(await snapshotNow()))!==JSON.stringify(data))changed()
  return {base64,filename:'言词摘录与对照.docx',count:rows.length}
}

export function mountMaterialExcerpts(ctx,{comms,evidenceStore,evPaths,materialPages}){
  const {db}=evidenceStore
  db.exec(`CREATE TABLE IF NOT EXISTS material_comparisons(
    case_id TEXT, a TEXT, b TEXT, revision INTEGER, explanation TEXT, question TEXT, author TEXT, created_at INTEGER,
    PRIMARY KEY(case_id,a,b,revision))`)
  const s={db,comms,evidenceStore,evPaths,materialPages}
  comms.route('/materials/excerpts','POST',(input,actor,signal)=>handleExcerptsRoute(s,input,actor,signal))
}
