import {randomUUID,createHash} from 'node:crypto'
import {basename,join} from 'node:path'
import {existsSync,lstatSync,realpathSync,readFileSync} from 'node:fs'
import {businessRequest} from './leads.js'
import {reject} from './communication.js'
import { NamedApiError } from './lib/shared.js'
import {mountEvidenceRecords} from './evidence-records.js'
import {runImmediate} from './lib/materials/tx.js'

const actorId=a=>JSON.stringify([a.organizationId,a.principalId])

function exactOrder(items,ids){
  const byId=new Map(items.map(row=>[row.id,row]))
  if(!Array.isArray(ids)||ids.length!==items.length||new Set(ids).size!==ids.length||ids.some(id=>!byId.has(id)))
    reject('evidence_order_invalid','排序必须包含全部明细且不得重复',422)
  return ids.map(id=>byId.get(id))
}

function readLists(db,caseId){
  const rows=db.prepare('SELECT * FROM evidence_lists WHERE case_id=? ORDER BY kind').all(caseId)
  const parents=new Map(rows.map(r=>[r.id,r.previous_list_id]))
  for(const row of rows){
    const seen=new Set()
    for(let key=row.id;key;key=parents.get(key)){
      if(seen.has(key))reject('evidence_chain_cycle','证据清单前链存在循环',409)
      seen.add(key)
    }
  }
  const readItems=db.prepare('SELECT * FROM evidence_items WHERE list_id=? ORDER BY position,id')
  return rows.map((row,i)=>{
    if(row.kind!==i+1||row.previous_list_id!==(rows[i-1]?.id??null))
      reject('evidence_previous_invalid','前置清单必须属于本案且顺序连续',409)
    return {...row,items:readItems.all(row.id)}
  })
}

function currentList(db,input,rows=readLists(db,input.caseId)){
  const row=rows.find(r=>r.id===input.listId)
  if(!row)reject('evidence_list_missing','未找到本案清单',404)
  if(input.revision!==row.revision)reject('evidence_revision_changed','清单已更新，请刷新',409)
  return row
}

function recalculateLists(db,rows,start){
  let page=1,serial=1
  const update=db.prepare('UPDATE evidence_items SET position=?,page_start=?,page_end=?,bates_start=? WHERE id=?')
  for(const row of rows){
    if(row.kind>=start)db.prepare('UPDATE evidence_lists SET revision=revision+1 WHERE id=?').run(row.id)
    for(const [i,item] of row.items.entries()){
      if(row.kind>=start)update.run(i,page,page+item.pages-1,serial,item.id)
      page+=item.pages
      serial++
    }
  }
}

async function readOriginal(s,caseId,item){
  if(!item.material_fid?.startsWith('batch:'))
    return s.comms.interviewEvidence(caseId,{id:item.material_fid,sha256:item.revision},true)
  await s.access.must(caseId,'export')
  const file=s.imports(caseId,item.material_fid)[0]
  if(!file||file.revision!==item.revision||basename(file.name)!==file.name)reject('evidence_changed','导入记录不匹配',409)
  const path=join(s.comms.cases.caseDir(caseId),'evidence',file.name)
  if(!existsSync(path)||realpathSync(path)!==path||!lstatSync(path).isFile()||lstatSync(path).size>20*1024*1024)
    reject('evidence_changed','导入件已移动或不可用',409)
  const bytes=readFileSync(path)
  if(createHash('sha256').update(bytes).digest('hex')!==item.revision)reject('evidence_changed','导入件已变更',409)
  return {name:file.name,base64:bytes.toString('base64')}
}

const callPdf=(access,op,body,signal)=>businessRequest('/v1/dsh/plugin-api/api/juscite-docs/pdf-tools/'+op,
  {requestId:randomUUID(),...body},access.state().headers,signal).catch(error=>{
    if(error.code==='invalid_request'&&/^(PDF_[A-Z_]+|EMPTY_PDF|PASSWORD_REQUIRED)$/.test(error.message))
      reject(error.message,'材料转换未完成，请核对文件和密码',422)
    throw error
  })

function taskRow(s,id,caseId,actor){
  const task=s.db.prepare('SELECT * FROM evidence_volumes WHERE id=? AND case_id=? AND owner=?').get(id,caseId,actorId(actor))
  if(!task)reject('volume_unknown','未找到本人的合卷任务',404)
  const {owner,snapshot,failure,result,...state}=task
  const list=s.db.prepare('SELECT revision FROM evidence_lists WHERE id=? AND case_id=?').get(state.list_id,caseId)
  const items=JSON.parse(snapshot)
  const batchItems=items.some(i=>i.material_fid.startsWith('batch:'))?new Map(s.imports(caseId).map(i=>[i.id,i.revision])):null
  const stale=list?.revision!==state.revision||items.some(row=>{
    if(row.material_fid.startsWith('batch:'))return batchItems.get(row.material_fid)!==row.revision
    const file=s.evidenceStore.get(row.material_fid)
    return file?.caseId!==caseId||file?.sha256!==row.revision
  })
  const previous=s.db.prepare(`SELECT id FROM evidence_volumes
    WHERE list_id=? AND owner=? AND status='completed' AND rowid<(SELECT rowid FROM evidence_volumes WHERE id=?)
    ORDER BY rowid DESC LIMIT 1`).get(state.list_id,owner,id)
  return {...state,items,stale,previousId:previous?.id,status:stale&&state.status==='completed'?'stale':state.status,
    failure:JSON.parse(failure),result:JSON.parse(result)}
}

async function handleEvidenceLists(s,input,actor,signal){
  const {caseId,action}=input
  await s.access.must(caseId,action==='read'?'view':'edit')
  if(action!=='read'&&s.db.prepare("SELECT 1 FROM cases WHERE id=? AND case_status IN ('closed','archived')").get(caseId))
    reject('case_closed','已归档案件不能修改清单',409)
  if(action==='read')return {lists:readLists(s.db,caseId).map(row=>{
    const last=s.db.prepare('SELECT id FROM evidence_volumes WHERE list_id=? AND owner=? ORDER BY created_at DESC,rowid DESC LIMIT 1')
      .get(row.id,actorId(actor))
    return last?{...row,latest:taskRow(s,last.id,caseId,actor)}:row
  }),materials:s.evidenceStore.listByCase(caseId)
    .filter(e=>e.sha256).map(e=>({id:e.id,name:e.name,revision:e.sha256})).concat(s.imports(caseId))}
  let item
  if(action==='add'||action==='replace'){
    currentList(s.db,input)
    const {materialId:material_fid,sourceRevision:revision}=input
    const file=await readOriginal(s,caseId,{material_fid,revision})
    const info=await callPdf(s.access,'inspect',{files:[{name:file.name,content:file.base64}],passwords:input.passwords,options:{evidence:true}},signal)
    if(info.locked)reject('PASSWORD_REQUIRED','请提供本次解锁密码',422)
    if(!info.page_count)reject('EMPTY_PDF','材料没有可提交页')
    item={material_fid,revision,title:file.name,pages:info.page_count}
    await s.comms.recheck(actor,caseId,'edit',signal)
    await readOriginal(s,caseId,item)
  }
  signal.throwIfAborted()
  return runImmediate(s.db,()=>mutateEvidenceList(s.db,caseId,action,input,item))
}

function mutateEvidenceList(db,caseId,action,input,item){
  let rows=readLists(db,caseId)
  if(action==='create'){
    if(rows.length>=6)reject('evidence_list_limit','本案已有六份清单')
    const previous=input.previousListId??null
    if(previous!==(rows.at(-1)?.id??null))reject('evidence_previous_invalid','请选本案最后一份清单作为前项',409)
    db.prepare('INSERT INTO evidence_lists(id,case_id,kind,previous_list_id,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(),caseId,rows.length+1,previous,Date.now())
  }else{
    const row=currentList(db,input,rows)
    if(action==='link'){
      db.prepare('UPDATE evidence_lists SET previous_list_id=? WHERE id=?').run(input.previousListId??null,row.id)
      rows=readLists(db,caseId)
    }else if(action==='reorder')row.items=exactOrder(row.items,input.ids)
    else if(['add','remove','replace'].includes(action)){
      const i=action==='add'?row.items.length:row.items.findIndex(r=>r.id===input.itemId)
      if(i<0)reject('evidence_item_missing','未找到清单明细',404)
      const old=row.items[i]
      if(old)db.prepare('DELETE FROM evidence_items WHERE id=?').run(old.id)
      if(action==='remove')row.items.splice(i,1)
      else{
        const id=old?.id??randomUUID()
        db.prepare('INSERT INTO evidence_items VALUES(?,?,?,?,?,?,?,?,?,0,0,0)').run(
          id,row.id,item.material_fid,item.revision,item.title,String(input.note??old?.note??''),
          String(input.purpose??old?.purpose??''),i,item.pages)
        row.items[i]={id,pages:item.pages}
      }
    }else reject('evidence_action_invalid','未知清单操作')
    recalculateLists(db,rows,row.kind)
  }
  return {lists:readLists(db,caseId)}
}

async function buildVolumeTask(s,task,items,input,actor,signal){
  const {id,case_id:caseId}=task
  let last=0,failedItem,total=0
  try{
    s.db.prepare("UPDATE evidence_volumes SET status='processing' WHERE id=?").run(id)
    const files=[],passwords=input.passwords
    for(const item of items){
      failedItem=item.id
      signal.throwIfAborted()
      const file=await readOriginal(s,caseId,item)
      total+=Buffer.byteLength(file.base64,'base64')
      if(total>64*1024*1024)reject('PDF_INPUT_INVALID','原件总量超过 64 MiB，请分卷',422)
      const source={name:file.name,content:file.base64}
      const info=await callPdf(s.access,'inspect',{files:[source],options:{evidence:true},passwords},signal)
      if(info.locked)reject('PASSWORD_REQUIRED','请提供本次密码')
      if(info.page_count!==item.pages)reject('evidence_page_changed','原件页数变化，请替换后重试')
      if(info.signed&&!input.confirmSignature)reject('PDF_SIGNATURE_CONFIRM_REQUIRED','合并将改变签名文档')
      files.push(source)
      if(Date.now()-last>=500){
        last=Date.now()
        s.db.prepare('UPDATE evidence_volumes SET progress=? WHERE id=?').run(Math.floor(85*files.length/items.length),id)
      }
    }
    failedItem=undefined
    const output=await callPdf(s.access,'merge-supplement',{files,passwords,scopeCaseId:caseId,options:{
      includeToc:input.action!=='merge',sourceIds:items.map(i=>i.material_fid),confirmSignature:input.confirmSignature===true}},signal)
    const {fid,resultRevision,entries,pageMap,tocPages,page_count}=output
    if(entries.length!==items.length||entries.some((e,i)=>e.pages!==items[i].pages))reject('evidence_page_changed','实际合并页数有变化')
    await s.comms.recheck(actor,caseId,'export',signal)
    for(const item of items){failedItem=item.id;await readOriginal(s,caseId,item)}
    signal.throwIfAborted()
    s.db.prepare(`UPDATE evidence_volumes SET result=?,progress=100,
      status=CASE WHEN revision=(SELECT revision FROM evidence_lists WHERE id=list_id) THEN 'completed' ELSE 'stale' END WHERE id=?`)
      .run(JSON.stringify({fid,resultRevision,entries,pageMap,tocPages,page_count}),id)
  }catch(error){
    const code=signal.aborted?'volume_cancelled':error instanceof NamedApiError?error.code:'volume_failed'
    s.db.prepare("UPDATE evidence_volumes SET failure=?,status=? WHERE id=?")
      .run(JSON.stringify({code,itemId:failedItem}),signal.aborted?'cancelled':'failed',id)
  }
}

async function handleSupplementRoute(s,request){
  const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store'}})
  try{
    if(request.headers.get('sec-fetch-site')==='cross-site'||
        request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin)
      reject('forbidden','来源无效',403)
    const post=request.method==='POST'
    if(post&&!/^application\/json\b/i.test(request.headers.get('content-type')||''))reject('invalid_body','需要 JSON',415)
    const input=post?await request.json():Object.fromEntries(new URL(request.url).searchParams)
    const {caseId,listId,action}=input
    return await s.access.asActor(request.signal,async actor=>{
      await s.access.must(caseId,'export')
      if(!post||action==='cancel'){
        const task=taskRow(s,input.jobId,caseId,actor)
        if(post)s.running.get(task.id)?.controller.abort()
        if(!post&&input.download==='1'){
          if(!task.result)reject('volume_unavailable','任务尚无可用成品',409)
          for(const item of task.items)await readOriginal(s,caseId,item)
          const file=await callPdf(s.access,'merge-supplement',{readFid:task.result.fid,scopeCaseId:caseId},request.signal)
          await s.comms.recheck(actor,caseId,'export',request.signal)
          if(file.resultRevision!==task.result.resultRevision)reject('volume_changed','合卷产物已变更',409)
          return reply({ok:true,task:taskRow(s,input.jobId,caseId,actor),content:file.content})
        }
        return reply({ok:true,task})
      }
      if(!['merge','supplement'].includes(action))reject('volume_action_invalid','请选择合并或补充卷')
      const row=currentList(s.db,input)
      const items=exactOrder(row.items,input.ids??row.items.map(i=>i.id))
      if(!items.length)reject('EMPTY_PDF','缺少成卷材料')
      if(items.length>100)reject('PDF_INPUT_INVALID','单卷最多 100 件')
      const owner=actorId(actor)
      if(s.db.prepare("SELECT id FROM evidence_volumes WHERE owner=? AND list_id=? AND status IN ('processing','pending')").get(owner,listId))
        reject('volume_busy','该清单正在合卷',409)
      const id=randomUUID()
      s.db.prepare(`INSERT INTO evidence_volumes(id,case_id,list_id,owner,revision,snapshot,status,created_at)
        VALUES(?,?,?,?,?,?,'pending',?)`).run(id,caseId,listId,owner,row.revision,JSON.stringify(items),Date.now())
      const task=taskRow(s,id,caseId,actor),controller=new AbortController()
      const promise=buildVolumeTask(s,task,items,input,actor,controller.signal).finally(()=>s.running.delete(id))
      s.running.set(id,{controller,promise})
      return reply({ok:true,task},202)
    })
  }catch(e){
    return e instanceof NamedApiError?reply({ok:false,code:e.code,message:e.message},e.status):
      reply({ok:false,code:'volume_request_failed',message:'请核对清单和任务'},400)
  }
}

export function mountEvidenceWorkbench(ctx,{comms,evidenceStore,evPaths,defineTool}){
  mountEvidenceRecords(ctx,{comms,evidenceStore,evPaths,defineTool})
  const {db,access,apiRoute}=comms
  db.exec(`
    CREATE TABLE IF NOT EXISTS evidence_lists(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind INTEGER NOT NULL,previous_list_id TEXT,
      revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,UNIQUE(case_id,kind));
    CREATE TABLE IF NOT EXISTS evidence_items(
      id TEXT PRIMARY KEY,list_id TEXT NOT NULL,material_fid TEXT NOT NULL,revision TEXT NOT NULL,
      title TEXT NOT NULL,note TEXT NOT NULL,purpose TEXT NOT NULL,position INTEGER NOT NULL,
      pages INTEGER NOT NULL,page_start INTEGER NOT NULL,page_end INTEGER NOT NULL,bates_start INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS evidence_items_order ON evidence_items(list_id,position);
    CREATE TABLE IF NOT EXISTS evidence_volumes(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,list_id TEXT NOT NULL,owner TEXT NOT NULL,
      revision INTEGER NOT NULL,snapshot TEXT NOT NULL,status TEXT NOT NULL,progress INTEGER NOT NULL DEFAULT 0,
      failure TEXT,result TEXT,created_at INTEGER NOT NULL);
    UPDATE evidence_volumes SET status='failed',failure='{"code":"volume_interrupted"}'
      WHERE status IN ('pending','processing');
  `)
  const running=new Map()
  ctx.effect(()=>async()=>{
    for(const task of running.values())task.controller.abort()
    await Promise.allSettled([...running.values()].map(t=>t.promise))
  })
  // The import receipt is authoritative. Never resolve a filename supplied by a client.
  const imported=db.prepare(`SELECT 'batch:'||batch.token||':'||item.key AS id,
      item.value->>'name' AS name,item.value->>'hash' AS revision
    FROM case_import_batches batch,json_each(batch.response,'$.items') item
    WHERE batch.case_id=? AND batch.actor=? AND item.value->>'status'='accepted'
      AND (? IS NULL OR 'batch:'||batch.token||':'||item.key=?)`)
  const s={db,access,comms,evidenceStore,running,imports:(caseId,id=null)=>access.team?[]:imported.all(caseId,comms.actor().principalId,id,id)}
  comms.route('/evidence-lists','POST',(input,actor,signal)=>handleEvidenceLists(s,input,actor,signal))
  apiRoute('/volumes/supplement',['GET','POST'],request=>handleSupplementRoute(s,request))
  // P07-W07：返回证据工作台接线面（comms/evidenceStore/db/evPaths），供案件 AI 分析引擎挂载使用。
  return {comms,evidenceStore,db:evidenceStore.db,evPaths}
}
