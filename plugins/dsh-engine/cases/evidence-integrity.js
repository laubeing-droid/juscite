import {createHash,randomUUID} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {join,basename} from 'node:path'
import {reject} from './communication.js'
import {readPageCards} from './page-vision.js'

const hash=value=>createHash('sha256').update(value).digest('hex')
const positive=n=>Number.isSafeInteger(n)&&n>0
const text=s=>typeof s==='string'&&s.trim().length>0
const conflict=()=>reject('evidence_revision_conflict','证据或来源已变更，请刷新后重试',409)
const missing=()=>reject('evidence_missing','找不到本案材料或记录',404)
const valid=(condition,message)=>{if(!condition)reject('invalid_evidence',message)}
const categories=['备注','疑点','质证意见','补证建议','重点','其他']

export function installIntegrity(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS page_text_revisions(
      evidence_id TEXT,page_no INTEGER,revision INTEGER,text TEXT NOT NULL,reason TEXT,operator TEXT,created_at INTEGER,
      PRIMARY KEY(evidence_id,page_no,revision));
    CREATE TABLE IF NOT EXISTS evidence_annotations(
      id TEXT,case_id TEXT,evidence_id TEXT,revision INTEGER,source_revision INTEGER,
      physical_page INTEGER,body TEXT,created_by TEXT,created_at INTEGER,PRIMARY KEY(id,revision));
    CREATE INDEX IF NOT EXISTS evidence_annotation_scope ON evidence_annotations(evidence_id,physical_page);
    CREATE TABLE IF NOT EXISTS evidence_artifacts(
      id TEXT PRIMARY KEY,case_id TEXT,evidence_id TEXT,kind TEXT,source_sha256 TEXT,source_revision INTEGER,
      body TEXT,body_sha256 TEXT,operation TEXT,tool TEXT,model_hash TEXT,result_revision INTEGER,
      status TEXT,revision INTEGER,stale_reason TEXT,created_at INTEGER);
    CREATE INDEX IF NOT EXISTS evidence_artifact_scope ON evidence_artifacts(evidence_id);
    CREATE TABLE IF NOT EXISTS evidence_artifact_parents(
      child_id TEXT,parent_id TEXT,created_at INTEGER,PRIMARY KEY(parent_id,child_id));
    CREATE TABLE IF NOT EXISTS evidence_reviews(
      artifact_id TEXT,revision INTEGER,status TEXT,reason TEXT,operator TEXT,created_at INTEGER,
      PRIMARY KEY(artifact_id,revision));
    CREATE TABLE IF NOT EXISTS evidence_links(
      artifact_id TEXT,target_type TEXT,target_id TEXT,target_revision TEXT,created_at INTEGER,
      PRIMARY KEY(artifact_id,target_type,target_id,target_revision));
    CREATE TABLE IF NOT EXISTS evidence_text_rebuild(evidence_id TEXT PRIMARY KEY,reason TEXT);
  `)
}

// All mutations here run inside the caller's evidence transaction.
export function invalidateSource(db,fid,reason){
  db.prepare("UPDATE evidence_artifacts SET stale_reason=?,revision=revision+1 WHERE evidence_id=? AND stale_reason IS NULL").run(reason,fid)
}

function transaction(db,operation){
  db.exec('BEGIN IMMEDIATE')
  try{
    const result=operation()
    db.exec('COMMIT')
    return result
  }catch(e){db.exec('ROLLBACK');throw e}
}

export function sourcePages(store,paths,file){
  const db=store.db
  const rows=db.prepare(`SELECT page_no AS page,text,revision,revision>min_revision AS corrected FROM
    (SELECT page_no,text,revision,min(revision) OVER (PARTITION BY page_no) AS min_revision,
      max(revision) OVER (PARTITION BY page_no) AS current_revision
      FROM page_text_revisions WHERE evidence_id=?)
    WHERE revision=current_revision ORDER BY page_no`).all(file.id)
  const cards=readPageCards(paths,file.caseId,file.id,file.sha256)
  if(!rows.length){
    const raw=db.prepare('SELECT text,updated_at AS revision FROM evidence_text WHERE evidence_id=?').get(file.id)
    if(raw?.text)raw.text.split('\f').forEach((text,i)=>rows.push({page:i+1,text,revision:raw.revision}))
  }
  if(!cards.length)return rows.length?rows.map(({page,text,revision})=>({page,text,revision})):[{page:1,revision:0,text:'',status:'unread',totalPages:null}]
  // Partial rescans must not drop untouched pages, blank out good text or replace a manual correction.
  const byPage=new Map(cards.map(c=>[c.pageNo,c]))
  return Array.from({length:Math.max(rows.length,cards[0].totalPages)},(_,i)=>{
    const prior=rows[i],card=byPage.get(i+1)
    if(prior&&(!card||prior.corrected||prior.revision>card.updatedAt||(prior.text.trim()&&card.status!=='ok')))return {page:i+1,revision:prior.revision,text:prior.text}
    return {page:i+1,revision:card?.updatedAt??0,text:card?.status==='ok'?card.text:'',status:card?.status??'unread'}
  })
}

function annotationList(db,file,history=false){
  const rows=db.prepare('SELECT * FROM evidence_annotations WHERE evidence_id=? AND case_id=? ORDER BY created_at,revision').all(file.id,file.caseId)
  const versions=rows.map(({body,...row})=>({...row,...JSON.parse(body)}))
  if(history)return versions
  return [...new Map(versions.map(v=>[v.id,v])).values()].filter(v=>!v.deleted)
}

function addAnnotation(db,file,actor,id,revision,page,sourceRevision,body){
  db.prepare('INSERT INTO evidence_annotations VALUES(?,?,?,?,?,?,?,?,?)').run(
    id,file.caseId,file.id,revision,sourceRevision,page,JSON.stringify(body),actor,Date.now())
  return {id,revision,physical_page:page,source_revision:sourceRevision,...body}
}

function mark(input,db,file,actor,pages){
  const {action}=input
  valid(['create','update','delete'].includes(action),'标注操作无效')
  const old=action==='create'?null:annotationList(db,file).find(a=>a.id===input.id)??missing()
  if(old&&old.revision!==input.expectedRevision)conflict()
  const requestedPage=input.page??old?.physical_page
  valid(positive(requestedPage)&&(!old||requestedPage===old.physical_page),'页码无效')
  const row=pages[requestedPage-1]
  valid(row,'页码超出范围')
  if(action==='delete')return addAnnotation(db,file,actor,old.id,old.revision+1,row.page,old.source_revision,{deleted:true})
  if(input.sourceRevision!==row.revision)conflict()
  const values={...old,...input}
  const {type,content,start,end,geometry,status='待处理'}=values
  valid(categories.includes(type)&&['待处理','已处理'].includes(status),'标注类型或状态无效')
  valid(text(content)&&content.length<=10000,'请填写标注，限一万字')
  const chars=Array.from(row.text)
  let quote=''
  if(start!=null||end!=null){
    valid(Number.isSafeInteger(start)&&positive(end)&&start>=0&&end>start&&end<=chars.length,'请同时指定准确的引用起止位置')
    quote=chars.slice(start,end).join('')
    valid(!('quote' in input)||input.quote===quote,'选中的引文与本页不符')
  }
  if(geometry!=null){
    valid(Array.isArray(geometry)&&geometry.length===4&&geometry.every(n=>Number.isFinite(n)&&n>=0&&n<=1)
      &&geometry[0]<geometry[2]&&geometry[1]<geometry[3],'请在原页内选择有效矩形')
  }
  if(old&&(old.stale||old.source_revision!==row.revision)){
    if(input.reanchor!==true)conflict()
    valid((input.start!=null&&input.end!=null)||input.geometry!=null,'请在当前页重新选择引文或区域')
  }
  return addAnnotation(db,file,actor,old?.id??randomUUID(),(old?.revision??0)+1,row.page,row.revision,
    {type,content,start,end,quote,offsetUnit:'unicode_code_point',geometry,status})
}


// A repeated quote cannot safely be repositioned by proximity.
function reanchor(db,file,actor,page){
  const affected=[]
  for(const a of annotationList(db,file)){
    if(a.physical_page!==page.page)continue
    const {type,content,quote,geometry}=a
    const index=quote?page.text.indexOf(quote):-1
    const stale=!quote?'需在新页重新定位':index<0?'原引用已失配':
      page.text.indexOf(quote,index+1)>=0?'同页出现多个相同引用':''
    const start=stale?null:Array.from(page.text.slice(0,index)).length
    affected.push(addAnnotation(db,file,actor,a.id,a.revision+1,page.page,page.revision,{
      type,content,quote,start,end:stale?null:start+Array.from(quote).length,
      offsetUnit:'unicode_code_point',stale,status:'待处理',geometry:null,previousGeometry:geometry}))
  }
  return affected
}

function putPageText(store,file,pages,input,actor){
  const {db}=store
  const {page,expectedRevision,reason}=input
  const prior=pages[page-1]
  valid(positive(page)&&prior&&typeof input.text==='string'&&!input.text.includes('\f'),'页码或正文无效')
  if(prior.revision!==expectedRevision)conflict()
  if(prior.text===input.text)return {changed:false,current:prior,affected:[]}
  valid(text(reason),'请填写纠错原因')
  const now=Date.now()
  const insert=db.prepare('INSERT INTO page_text_revisions VALUES(?,?,?,?,?,?,?)')
  if(!db.prepare('SELECT 1 FROM page_text_revisions WHERE evidence_id=?').get(file.id)){
    for(const p of pages)insert.run(file.id,p.page,p.revision,p.text,'原始识别',actor,now)
  }
  const revision=prior.revision+1
  const current={page,revision,text:input.text}
  insert.run(file.id,page,revision,input.text,reason,actor,now)
  pages[page-1]=current
  const affected=reanchor(db,file,actor,current)
  invalidateSource(db,file.id,'第 '+page+' 页已纠错')
  const indexed=reindex(store,file.id,pages)
  return {changed:true,current,affected,indexed}
}

function reindex(store,fid,pages){
  const {db}=store
  const content=pages.map(p=>p.text).join('\f')
  db.exec('SAVEPOINT evidence_index')
  try{
    store.putText(fid,content,true)
    db.prepare('DELETE FROM evidence_text_rebuild WHERE evidence_id=?').run(fid)
    db.exec('RELEASE evidence_index')
    return true
  }catch(error){
    db.exec('ROLLBACK TO evidence_index; RELEASE evidence_index')
    db.prepare('INSERT OR REPLACE INTO evidence_text_rebuild VALUES(?,?)').run(fid,error.message)
    return false
  }
}


export async function sourceDigest(paths,file,signal){
  if(!file.fileName||basename(file.fileName)!==file.fileName||/[\\/]/.test(file.caseId))missing()
  const path=join(paths.caseRoot,'cases',file.caseId,'evidence',file.fileName)
  const digest=createHash('sha256')
  try{
    for await(const chunk of createReadStream(path,{signal}))digest.update(chunk)
  }catch(error){
    if(signal?.aborted)throw error
    reject('source_missing','原件不可读取，不能确认派生项',409)
  }
  return digest.digest('hex')
}

function lineage(db,file,digest){
  const rows=db.prepare('SELECT * FROM evidence_artifacts WHERE evidence_id=? AND case_id=? ORDER BY rowid').all(file.id,file.caseId)
  const reviews=db.prepare('SELECT * FROM evidence_reviews WHERE artifact_id=? ORDER BY revision')
  const links=db.prepare('SELECT * FROM evidence_links WHERE artifact_id=?')
  const parents=db.prepare('SELECT parent_id FROM evidence_artifact_parents WHERE child_id=?')
  return rows.map(row=>{
    const stale=row.source_sha256!==digest?'原件内容已变更':row.stale_reason
    const accepted=!stale&&row.status==='confirmed'
    return {...row,stale,accepted,parents:parents.all(row.id).map(p=>p.parent_id),
      reviews:reviews.all(row.id),links:links.all(row.id).map(l=>({...l,active:accepted}))}
  })
}

function artifact(db,file,digest,input,actor){
  const {caseId,id:fid}=file
  if(db.prepare('SELECT 1 FROM evidence_text_rebuild WHERE evidence_id=?').get(fid))conflict()
  const {action,kind,body}=input
  const now=Date.now()
  if(file.sha256!==digest)conflict()
  const read=id=>db.prepare('SELECT * FROM evidence_artifacts WHERE id=? AND case_id=? AND evidence_id=?').get(id,caseId,fid)??missing()
  if(action==='create'||action==='derive'){
    valid(text(body)&&body.length<=1000000&&text(kind),'请填写派生类型与正文')
    const parents=action==='derive'?input.parents:[]
    if(action==='derive')valid(Array.isArray(parents)&&parents.length>0&&new Set(parents.map(p=>p.id)).size===parents.length,'请选择已核定的不同上游工件')
    const selected=parents.map(p=>{
      const row=read(p.id)
      if(row.stale_reason||row.status!=='confirmed'||row.revision!==p.revision||row.source_sha256!==digest)conflict()
      return row
    })
    const id=randomUUID()
    const version=db.prepare('SELECT updated_at FROM evidence_text WHERE evidence_id=?').get(fid)?.updated_at??0
    db.prepare(`INSERT INTO evidence_artifacts VALUES(?,?,?,?,?,?,?,?,?,?,'',1,'pending',1,NULL,?)`)
      .run(id,caseId,fid,kind,digest,version,body,hash(body),action,'本地人工登记',now)
    for(const parent of selected)db.prepare('INSERT INTO evidence_artifact_parents VALUES(?,?,?)').run(id,parent.id,now)
    return read(id)
  }
  const old=read(input.artifactId)
  if(old.revision!==input.expectedRevision||old.source_sha256!==digest||old.stale_reason)conflict()
  if(action==='link'){
    if(old.status!=='confirmed')reject('artifact_unconfirmed','只允许引用律师已核定的工件',409)
    if(input.targetType==='fact'){
      const fact=db.prepare('SELECT revision FROM fact_to_prove WHERE case_id=? AND id=? AND retired=0').get(caseId,input.targetId)
      if(!fact)missing()
      if(fact.revision!==input.targetRevision)conflict()
    }
    db.prepare('INSERT OR IGNORE INTO evidence_links VALUES(?,?,?,?,?)').run(old.id,input.targetType,input.targetId,String(input.targetRevision),now)
    return old
  }
  const state={confirm:'confirmed',reject:'rejected',needs_more:'needs_more',invalidate:'needs_more'}
  valid(Object.hasOwn(state,action),'审核操作无效')
  valid(text(input.reason),'请填写审核意见')
  const status=state[action]
  db.prepare('UPDATE evidence_artifacts SET status=?,revision=revision+1 WHERE id=?').run(status,old.id)
  db.prepare('INSERT INTO evidence_reviews VALUES(?,?,?,?,?,?)').run(old.id,old.revision+1,status,input.reason,actor,now)
  if(status!=='confirmed'){
    db.prepare(`WITH RECURSIVE children(id) AS (
      SELECT child_id FROM evidence_artifact_parents WHERE parent_id=?
      UNION SELECT child_id FROM evidence_artifact_parents JOIN children ON parent_id=children.id)
      UPDATE evidence_artifacts SET stale_reason=?,revision=revision+1 WHERE id IN children AND stale_reason IS NULL`)
      .run(old.id,'上游 '+old.kind+' 已退回：'+input.reason)
  }
  return read(old.id)
}

async function validateLink(comms,input){
  const {caseId,targetType,targetId,targetRevision}=input
  valid(text(targetId)&&['fact','legal_source','document_section'].includes(targetType),'引用目标无效')
  if(targetType==='document_section'){
    const cut=targetId.lastIndexOf('#')
    const section=Number(targetId.slice(cut+1))
    valid(cut>0&&positive(section)&&positive(targetRevision),'请选择文书版本及段落')
    const doc=await comms.document(caseId,targetId.slice(0,cut),targetRevision)
    if(!doc.content?.split(/\r?\n/)[section-1]?.trim())missing()
  }
  if(targetType==='legal_source'){
    let offset=0
    while(offset!==null){
      const page=await comms.internal('legal/authorities',{action:'list',caseId,offset})
      if(page.items.some(row=>row.attempts.some(r=>r.state==='fetched'&&r.originalId===targetId&&r.version!=null&&String(r.version)===String(targetRevision))))return
      offset=page.next
    }
    missing()
  }
}

export function mountIntegrity({evRoute,readBody,store,paths,comms}){
  const {db}=store
  for(const [op,methods] of Object.entries({'page-text':['GET','POST'],annotations:['GET','POST'],artifacts:['POST'],lineage:['GET']})){
    evRoute('/evidence/'+op,methods,async req=>{
      const post=req.method==='POST'
      const data=post?await readBody(req):Object.fromEntries(new URL(req.url).searchParams)
      if(!data||!text(data.evidenceId)||!text(data.caseId))missing()
      const {evidenceId:fid,caseId,action}=data
      return comms.access.asActor(req.signal,async actor=>{
        const permission=post?'edit':'view'
        await comms.access.must(caseId,permission)
        const file=store.get(fid)
        if(!file||file.caseId!==caseId)missing()
        if(action==='link'&&op==='artifacts')await validateLink(comms,data)
        const digest=await sourceDigest(paths,file,req.signal)
        await comms.recheck(actor,caseId,permission,req.signal)
        const current=store.get(fid)
        if(current?.caseId!==caseId||current.sha256!==file.sha256)conflict()
        if(post){
          const row=comms.db.prepare("SELECT case_status FROM cases WHERE id=? AND deleted_at=''").get(caseId)
          if(!row)missing()
          if(['archived','closed'].includes(row.case_status))reject('case_closed','本案只读',409)
          if(file.sha256!==digest)conflict()
        }
        if(op==='lineage'){
          const artifacts=lineage(db,file,digest)
          if(data.artifactId&&!artifacts.some(r=>r.id===data.artifactId))missing()
          return {artifacts,sourceSha256:digest,sourceChanged:digest!==file.sha256}
        }
        if(op==='artifacts'){
          const result=transaction(db,()=>artifact(db,file,digest,data,actor.principalId))
          return {artifact:result}
        }
        const pages=sourcePages(store,paths,file)
        if(op==='annotations'){
          if(post)return {annotation:transaction(db,()=>mark(data,db,file,actor.principalId,pages))}
          if(data.history==='1')return {annotations:annotationList(db,file,true)}
          const annotations=annotationList(db,file)
          for(const a of annotations)if(!a.deleted){
            if(digest!==file.sha256)a.stale='原件内容已变更'
            else if(a.source_revision!==pages[a.physical_page-1]?.revision)a.stale='原页已换版'
            if(a.stale)a.status='待处理'
          }
          return {annotations}
        }
        if(post){
          if(action==='reindex')return {indexed:transaction(db,()=>reindex(store,fid,pages))}
          return transaction(db,()=>putPageText(store,file,pages,data,actor.principalId))
        }
        const page=Number(data.page)
        valid(positive(page)&&pages[page-1],'页码无效或尚未识别')
        const history=db.prepare('SELECT text,revision,operator,reason,created_at FROM page_text_revisions WHERE evidence_id=? AND page_no=? ORDER BY revision').all(fid,page)
        const indexed=!db.prepare('SELECT 1 FROM evidence_text_rebuild WHERE evidence_id=?').get(fid)
        return {current:pages[page-1],history,indexed,totalPages:pages.length,sourceChanged:digest!==file.sha256}
      })
    })
  }
}
