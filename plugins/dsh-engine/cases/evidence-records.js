import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'
import {createEvidenceSegments,pdfRunner} from './evidence-segments.js'
import {createEvidenceExam} from './evidence-exam.js'

const itemFields = ['summary','party','content','purpose','selectionStatus','statusReason','sourceId','quote','approvalStatus','evidenceType','originalLocation','pageStart','pageEnd','isOriginal']
const columns = ['name','summary','party','content','purpose','sourceId','pageStart','pageEnd','quote','evidenceType','originalLocation']
const operations = ['items','status','batch-status','segments','split-confirm','merge','groups','batches','move','facts','links','cross-exam','units','hearing','suggest']
const conflict = () => reject('evidence_revision_conflict','证据或目录已更新，请重读再操作',409)
const requireValue = (ok,message) => { if (!ok) reject('invalid_evidence',message) }
const validText = text => typeof text === 'string' && text.trim()
const unique = values => new Set(values).size === values.length

export function mountEvidenceRecords(ctx,{comms,evidenceStore,evPaths,defineTool}) {
  const {db}=evidenceStore
  // 原件仍属 evidence，工作台保留独立 ID 与历次受审内容。清单快照仍由原成卷服务维护。
  db.exec(`
    CREATE TABLE IF NOT EXISTS evidence_records (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, fid TEXT NOT NULL, name TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
    CREATE INDEX IF NOT EXISTS records_case ON evidence_records(case_id,fid);
    CREATE TABLE IF NOT EXISTS evidence_record_versions (
      id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(id,revision));
    CREATE TABLE IF NOT EXISTS evidence_batches (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, sequence INTEGER NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL, visible_columns TEXT NOT NULL, revision INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS directory_case ON evidence_batches(case_id,sequence);
    CREATE TABLE IF NOT EXISTS evidence_groups (
      id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES evidence_batches(id) ON DELETE CASCADE,
      title TEXT NOT NULL, proof_purpose TEXT NOT NULL, sort INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS batch_entries (
      batch_id TEXT NOT NULL REFERENCES evidence_batches(id) ON DELETE CASCADE,
      evidence_id TEXT NOT NULL REFERENCES evidence_records(id), group_id TEXT,
      position INTEGER NOT NULL, sort INTEGER NOT NULL, excluded INTEGER NOT NULL, reason TEXT NOT NULL,
      PRIMARY KEY(batch_id,evidence_id));
  `)
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result=work()
      db.exec('COMMIT')
      return result
    } catch(error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  function material(caseId,fid) {
    const row=evidenceStore.get(fid)
    if(!row || row.caseId!==caseId)reject('material_unavailable','找不到本案原材料',404)
    return row
  }
  function project({detail,...row}) {
    const item={caseId:row.case_id,summary:'',party:'ours',content:'',purpose:'',selectionStatus:'pending',statusReason:'',
      approvalStatus:'pending',sourceId:row.fid,pageStart:1,pageEnd:1,quote:'',evidenceType:'',originalLocation:'',isOriginal:false,
      ...row,...JSON.parse(detail)}
    const source=evidenceStore.get(item.sourceId)
    const text=db.prepare('SELECT updated_at FROM evidence_text WHERE evidence_id=?').get(item.sourceId)
    item.sourceChanged=!!db.prepare('SELECT 1 FROM evidence_text_rebuild WHERE evidence_id=?').get(item.sourceId)||!source||source.caseId!==row.case_id||(item.sourceRevision!==undefined&&item.sourceRevision!==source.sha256)||
      (text?.updated_at??0)!==(item.ocrRevision??0)
    if(item.sourceChanged)item.approvalStatus='pending'
    return item
  }
  function readItem(caseId,id) {
    const row=db.prepare('SELECT * FROM evidence_records WHERE id=? AND case_id=? AND deleted_at IS NULL').get(id,caseId)
    if(!row)reject('evidence_missing','未找到本案证据',404)
    return project(row)
  }
  function freeze(item) {
    db.prepare('INSERT OR IGNORE INTO evidence_record_versions VALUES(?,?,?)').run(item.id,item.revision,JSON.stringify(item))
  }
  function saveItem(caseId,input,create=false) {
    const prior=create?null:readItem(caseId,input.id)
    if(prior&&prior.revision!==input.expectedRevision)conflict()
    const id=prior?.id??randomUUID(),fid=prior?.fid??input.fid
    const file=material(caseId,fid)
    const name=input.name??prior?.name??file.name
    requireValue(validText(name),'证据名称不能为空')
    const fields=Object.fromEntries(itemFields.map(key=>[key,input[key]??prior?.[key]]))
    const source=material(caseId,fields.sourceId??fid)
    fields.sourceId=source.id
    fields.sourceRevision=source.sha256
    fields.ocrRevision=db.prepare('SELECT updated_at FROM evidence_text WHERE evidence_id=?').get(source.id)?.updated_at??0
    fields.pageStart??=1
    fields.pageEnd??=fields.pageStart
    requireValue(Number.isSafeInteger(fields.pageStart)&&Number.isSafeInteger(fields.pageEnd)&&fields.pageStart>0&&fields.pageEnd>=fields.pageStart,'原件页范围无效')
    requireValue(['ours','opposing'].includes(fields.party??'ours')&&['pending','adopted','alternative','excluded'].includes(fields.selectionStatus??'pending'),'提供方或状态无效')
    requireValue(['pending','approved','rejected'].includes(fields.approvalStatus??'pending'),'审核状态无效')
    requireValue(typeof (fields.isOriginal??false)==='boolean' && itemFields.slice(0,-3).every(k=>typeof (fields[k]??'')==='string'),'证据字段格式无效')
    if(!prior || prior.sourceChanged || itemFields.some(k=>k!=='approvalStatus' && prior[k]!==fields[k])||prior.name!==name)
      fields.approvalStatus='pending'
    if(input.approvalStatus==='approved' && prior?.sourceChanged)conflict()
    const now=Date.now()
    if(prior) {
      freeze(prior)
      if(!db.prepare('UPDATE evidence_records SET name=?,detail=?,updated_at=?,revision=revision+1 WHERE id=? AND case_id=? AND revision=?')
        .run(name,JSON.stringify(fields),now,id,caseId,input.expectedRevision).changes)conflict()
    } else db.prepare('INSERT INTO evidence_records(id,case_id,fid,name,detail,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(id,caseId,fid,name,JSON.stringify(fields),now,now)
    const result=readItem(caseId,id)
    freeze(result)
    return result
  }
  function version(caseId,id,revision) {
    const live=readItem(caseId,id)
    if(live.revision===revision)return live
    const row=db.prepare('SELECT snapshot FROM evidence_record_versions WHERE id=? AND revision=?').get(id,revision)
    if(!row)reject('evidence_version_missing','该证据版本不可用',404)
    return JSON.parse(row.snapshot)
  }
  function suggest(caseId,fileIds,signal) {
    requireValue(Array.isArray(fileIds)&&fileIds.length>0,'请选取本案材料')
    const created=[],skipped=[]
    for(const fid of fileIds) {
      signal?.throwIfAborted()
      const row=material(caseId,fid)
      const existing=db.prepare('SELECT id FROM evidence_records WHERE case_id=? AND fid=? AND deleted_at IS NULL').get(caseId,fid)
      if(existing){skipped.push({fid,id:existing.id,reason:'registered'});continue}
      const text=evidenceStore.getText(fid)
      if(!text?.trim()){skipped.push({fid,reason:'unparsed'});continue}
      created.push(saveItem(caseId,{fid,name:row.name,content:text.slice(0,500)},true))
    }
    return {created,skipped}
  }
  function batch(caseId,id,expectedRevision) {
    const row=db.prepare('SELECT * FROM evidence_batches WHERE case_id=? AND id=?').get(caseId,id)
    if(!row)reject('batch_missing','未找到本案目录批次',404)
    if(expectedRevision!==undefined&&row.revision!==expectedRevision)conflict()
    const entries=db.prepare('SELECT evidence_id AS evidenceId,group_id AS groupId,sort,excluded,reason FROM batch_entries WHERE batch_id=? ORDER BY position').all(id)
    const groups=db.prepare('SELECT id,title,proof_purpose AS proofPurpose,sort FROM evidence_groups WHERE batch_id=? ORDER BY sort').all(id)
    return {id,title:row.title,status:row.status,sequence:row.sequence,revision:row.revision,
      visibleColumns:JSON.parse(row.visible_columns),groups,entries:entries.map(e=>({...e,excluded:!!e.excluded}))}
  }
  function batches(caseId) {
    return db.prepare('SELECT id FROM evidence_batches WHERE case_id=? ORDER BY sequence,id').all(caseId).map(({id})=>batch(caseId,id))
  }
  function persist(caseId,row,entries=row.entries) {
    requireValue(validText(row.title)&&['draft','submitted','initial','supplementary'].includes(row.status),'批次名称或状态无效')
    requireValue(Array.isArray(row.visibleColumns)&&unique(row.visibleColumns)&&row.visibleColumns.every(c=>columns.includes(c)),'可见列无效')
    requireValue(Array.isArray(entries)&&unique(entries.map(e=>e.evidenceId)),'同一批次不得重复登记证据')
    const order=new Map(row.groups.map((g,i)=>[g.id,i]))
    const prior=new Map(row.entries.map(e=>[e.evidenceId,e]))
    const normalized=entries.map(entry=>{
      const {evidenceId}=entry, old=prior.get(evidenceId)
      readItem(caseId,evidenceId)
      const groupId=entry.groupId===undefined?old?.groupId??null:entry.groupId
      const excluded=entry.excluded??old?.excluded??false,reason=entry.reason??old?.reason??''
      requireValue(groupId===null||order.has(groupId),'不可使用其他批次的分组')
      requireValue(typeof excluded==='boolean'&&typeof reason==='string'&&(!excluded||reason.trim()),'排除证据请保留理由')
      return {evidenceId,groupId,excluded,reason}
    })
    normalized.sort((a,b)=>(order.get(a.groupId)??Infinity)-(order.get(b.groupId)??Infinity))
    if(!db.prepare('UPDATE evidence_batches SET title=?,status=?,visible_columns=?,revision=revision+1 WHERE case_id=? AND id=? AND revision=?')
        .run(row.title,row.status,JSON.stringify(row.visibleColumns),caseId,row.id,row.revision).changes)conflict()
    db.prepare('DELETE FROM batch_entries WHERE batch_id=?').run(row.id)
    db.prepare('DELETE FROM evidence_groups WHERE batch_id=?').run(row.id)
    row.groups.forEach((g,i)=>{
      requireValue(validText(g.title)&&typeof g.proofPurpose==='string','请填写组名及证明目的')
      db.prepare('INSERT INTO evidence_groups VALUES(?,?,?,?,?)').run(g.id,row.id,g.title,g.proofPurpose,i+1)
    })
    const add=db.prepare('INSERT INTO batch_entries VALUES(?,?,?,?,?,?,?)')
    let serial=0
    normalized.forEach((entry,i)=>add.run(row.id,entry.evidenceId,entry.groupId,i,entry.excluded?0:++serial,Number(entry.excluded),entry.reason))
    return batch(caseId,row.id)
  }
  function directory(input) {
    const {op,caseId,action,id,expectedRevision}=input
    if(op==='batches'&&action==='create'){
      const key=randomUUID()
      db.prepare('INSERT INTO evidence_batches VALUES (?,?,?,?,?,?,0)').run(key,caseId,batches(caseId).length+1,input.title,input.status??'draft',JSON.stringify(input.visibleColumns??columns))
      return {batch:persist(caseId,batch(caseId,key),input.entries??[])}
    }
    if(op==='batches'&&action==='reorder'){
      const all=batches(caseId)
      requireValue(Array.isArray(input.order)&&all.length===input.order.length&&unique(input.order.map(e=>e.id)),'请提交全部批次及版本')
      input.order.forEach(({id,revision},i)=>{
        if(!db.prepare('UPDATE evidence_batches SET sequence=?,revision=revision+1 WHERE id=? AND case_id=? AND revision=?').run(i+1,id,caseId,revision).changes)conflict()
      })
      return {batches:batches(caseId)}
    }
    if(!Number.isSafeInteger(expectedRevision))conflict()
    const row=batch(caseId,op==='batches'?id:input.batchId,expectedRevision)
    if(op==='move'){
      requireValue(row.id!==input.targetId&&Number.isSafeInteger(input.targetRevision),'目标批次无效')
      const target=batch(caseId,input.targetId,input.targetRevision)
      const ids=input.evidenceIds
      requireValue(Array.isArray(ids)&&ids.length&&unique(ids),'请选择要移动的证据')
      const moved=row.entries.filter(e=>ids.includes(e.evidenceId))
      requireValue(moved.length===ids.length,'迁移范围不属于原批次')
      const source=persist(caseId,row,row.entries.filter(e=>!ids.includes(e.evidenceId)))
      for(const e of moved)if(!target.entries.some(t=>t.evidenceId===e.evidenceId))target.entries.push({...e,groupId:null})
      return {source,target:persist(caseId,target)}
    }
    if(op==='groups'){
      const group=row.groups.find(g=>g.id===id)
      if(action==='create')row.groups.push({id:randomUUID(),title:input.title,proofPurpose:input.proofPurpose??''})
      else if(action==='reorder'){
        requireValue(Array.isArray(input.ids)&&row.groups.length===input.ids.length&&unique(input.ids)&&row.groups.every(g=>input.ids.includes(g.id)),'组序列已变化')
        row.groups.sort((a,b)=>input.ids.indexOf(a.id)-input.ids.indexOf(b.id))
      }else if(action==='assign'){
        const entry=row.entries.find(e=>e.evidenceId===input.evidenceId)
        requireValue(entry&&(group||id===null),'仅可移动本批次中的证据')
        entry.groupId=id
      }else{
        requireValue(group,'未找到本批次分组')
        if(action==='update'){group.title=input.title??group.title;group.proofPurpose=input.proofPurpose??group.proofPurpose}
        else if(action==='delete'){
          row.groups=row.groups.filter(g=>g.id!==id)
          for(const e of row.entries)if(e.groupId===id)e.groupId=null
        }else reject('invalid_group_action','分组操作无效')
      }
      return {batch:persist(caseId,row)}
    }
    if(action==='delete'){
      db.prepare('DELETE FROM evidence_batches WHERE id=? AND case_id=?').run(id,caseId)
      db.prepare('UPDATE evidence_batches SET sequence=sequence-1,revision=revision+1 WHERE case_id=? AND sequence>?').run(caseId,row.sequence)
      return {batches:batches(caseId)}
    }
    requireValue(action==='save','目录操作无效')
    row.title=input.title??row.title
    row.status=input.status??row.status
    row.visibleColumns=input.visibleColumns??row.visibleColumns
    if(input.entries)for(const old of row.entries) {
      if(!input.entries.some(e=>e.evidenceId===old.evidenceId))
        requireValue(old.excluded&&old.sort===0,'移出前须先排除该证据')
    }
    return {batch:persist(caseId,row,input.entries)}
  }
  function replaceEntries({caseId,batchId,expectedRevision,oldIds,newIds}){
    if(!Number.isSafeInteger(expectedRevision))conflict()
    const row=batch(caseId,batchId,expectedRevision)
    const old=row.entries.filter(e=>oldIds.includes(e.evidenceId))
    if(!old.length||old.length!==oldIds.length||old.some(e=>e.excluded))conflict()
    const entries=row.entries.flatMap(e=>e===old[0]?newIds.map(evidenceId=>({evidenceId,groupId:e.groupId})):oldIds.includes(e.evidenceId)?[]:[e])
    return persist(caseId,row,entries)
  }
  const segments=createEvidenceSegments({comms,evidenceStore,evPaths,readItem,replaceEntries,saveItem})
  const exam=createEvidenceExam({db,readItem})
  function list(caseId) {
    const items=db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId).map(project)
    const files=evidenceStore.listByCase(caseId).map(({id,name,hasText,sha256})=>({fid:id,name,hasText,sha256}))
    return {items,files,batches:batches(caseId),segments:segments.list(caseId),...exam.list(caseId)}
  }
  function hearing(caseId) {
    const {items,batches,units,links,facts}=list(caseId)
    const rows=[]
    for(const directory of batches)for(const entry of directory.entries){
      if(entry.excluded)continue
      const item=items.find(r=>r.id===entry.evidenceId)
      if(!item||item.selectionStatus==='excluded')continue
      const opinions=units.filter(u=>u.evidenceId===item.id||u.entries?.some(e=>e.evidenceId===item.id))
      const file=material(caseId,item.fid)
      const related=links.filter(l=>l.evidenceId===item.id)
      rows.push({number:rows.length+1,batchId:directory.id,batch:directory.title,item,
        location:file.fileName,ocr:evidenceStore.getText(item.fid)??'',opinions,
        facts:facts.filter(f=>related.some(l=>l.factId===f.id))})
    }
    return {rows}
  }
  function mutate(input,signal) {
    const {caseId,op,id,action}=input
    if(op==='suggest')return suggest(caseId,input.fileIds,signal)
    if(op==='items'){
      if(action==='correct'){
        const item=readItem(caseId,id)
        material(caseId,item.sourceId)
        const prior=db.prepare('SELECT updated_at FROM evidence_text WHERE evidence_id=?').get(item.sourceId)
        if(item.revision!==input.expectedRevision||input.ocrRevision!==(prior?.updated_at??0))conflict()
        requireValue(validText(input.text)&&input.text.length<=1000000,'请填写有效的材料识别正文')
        evidenceStore.putText(item.sourceId,input.text)
        return {item:saveItem(caseId,{id,expectedRevision:item.revision,approvalStatus:'pending'})}
      }
      if(action==='delete'){
        const item=readItem(caseId,id)
        if(item.revision!==input.expectedRevision)conflict()
        const state=list(caseId)
        if(state.batches.some(b=>b.entries.some(e=>e.evidenceId===id))||
          [...state.links,...state.assignments,...state.segments].some(e=>e.evidenceId===id)||
          state.units.some(u=>u.referenceEvidenceIds?.includes(id)||u.entries?.some(e=>e.evidenceId===id)))
          reject('evidence_in_use','请先核对目录、质证、片段和事实引用',409)
        db.prepare('UPDATE evidence_records SET deleted_at=?,revision=revision+1 WHERE case_id=? AND id=? AND revision=?').run(Date.now(),caseId,id,item.revision)
        return {id}
      }
      requireValue(['create','update'].includes(action),'登记操作无效')
      return {item:saveItem(caseId,input,action==='create')}
    }
    if(op==='status'||op==='batch-status'){
      const rows=op==='status'?[input]:input.items
      requireValue(Array.isArray(rows)&&rows.length&&unique(rows.map(r=>r.id))&&validText(input.status),'请选择证据和状态')
      const items=rows.map(({id,expectedRevision})=>{
        signal?.throwIfAborted()
        return saveItem(caseId,{id,expectedRevision,selectionStatus:input.status,statusReason:input.reason??''})
      })
      return {items}
    }
    if(['groups','batches','move'].includes(op))return directory(input)
    return exam.dispatch(input)
  }
  async function dispatch(input,actor,signal,tool=false) {
    const {caseId,op,action}=input
    requireValue(validText(caseId)&&operations.includes(op),'请指定案件和工作台操作')
    const read=op==='hearing'||op==='items'&&['list','get','history','original','export'].includes(action)||
      op==='segments'&&['list','history'].includes(action)
    const exporting=op==='items'&&['original','export'].includes(action)||op==='cross-exam'&&['snapshot','export'].includes(action)||op==='facts'&&action==='export'
    if(tool && (action==='correct'||action==='verify'||input.confirmSignature===true||exporting||
      tool==='read'&&!read||tool==='write'&&read||input.approvalStatus!==undefined))
      reject('tool_not_allowed','请在工作台核定或导出',403)
    await comms.access.must(caseId,exporting?'export':read?'view':'edit')
    const current=comms.db.prepare('SELECT case_status FROM cases WHERE id=?').get(caseId)
    if(!current)reject('case_missing','案件不存在',404)
    if(!read&&['archived','closed'].includes(current.case_status))reject('case_closed','本案只读',409)
    signal?.throwIfAborted()
    if(op==='hearing')return hearing(caseId)
    if(op==='items'&&read){
      if(action==='list')return list(caseId)
      const item=readItem(caseId,input.id)
      if(action==='get')return {item}
      if(action==='history')return {versions:[...new Set([item.revision,...db.prepare('SELECT revision FROM evidence_record_versions WHERE id=? ORDER BY revision DESC').all(item.id).map(r=>r.revision)])]}
      const snapshot=version(caseId,item.id,input.revision)
      if(action==='export')return {snapshot}
      const source=material(caseId,snapshot.sourceId)
      const original=await comms.interviewEvidence(caseId,{id:source.id,sha256:snapshot.sourceRevision??source.sha256},true)
      await comms.recheck(actor,caseId,'export',signal)
      const page=input.page??snapshot.pageStart
      requireValue(Number.isSafeInteger(page)&&page>0,'原页页码无效')
      let image
      if(input.preview===true&&/\.pdf$/i.test(original.filename)){
        const run=await pdfRunner()
        const result=await run('preview',[{name:source.name,bytes:Buffer.from(original.base64,'base64')}],{page},signal)
        if(!result.info?.image)reject('page_unavailable','无法读取指定页',422)
        image=result.info.image
        await comms.recheck(actor,caseId,'export',signal)
      }
      return {original,image,page,ocr:evidenceStore.getText(source.id)??'',
        ocrRevision:db.prepare('SELECT updated_at FROM evidence_text WHERE evidence_id=?').get(source.id)?.updated_at??0}
    }
    try{
      if(['segments','split-confirm','merge'].includes(op))return await segments.dispatch(input,actor,signal)
      const result=transaction(()=>mutate(input,signal))
      return result
    }catch(error){
      if(error.status&&error.code)reject(error.code,error.message,error.status)
      throw error
    }
  }
  for(const op of operations)comms.route('/evidence-workbench/'+op,'POST',(body,actor,signal)=>dispatch({...body,op},actor,signal))
  for(const mode of ['read','write'])ctx.tools.register(defineTool({
    name:'evidence_workbench_'+mode,
    description:mode==='read'?'按案件读取证据工作台或庭审只读投影。':'更新指定案件的证据目录、事实或质证信息。修改须带当前版本，不能审核与导出。',
    parameters:{caseId:{type:'string',required:true},op:{type:'string',required:true,description:operations.join('、')},payload:{type:'string',description:'JSON 对象，含 action、id 及版本等业务参数'}},
    async execute(args,exec){
      const body=JSON.parse(args.payload||'{}')
      return comms.access.asActor(exec.signal,actor=>dispatch({...body,caseId:args.caseId,op:args.op},actor,exec.signal,mode))
    }
  }))
}
