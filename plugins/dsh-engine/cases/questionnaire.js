import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'
import {transaction} from './intake-requests.js'
import {validate,media} from './question-types.js'
import {operations,tableRows,tableChange,learning} from './questionnaire-tools.js'
import {
  da,finite,builtin,unavailable,bad,conflict,missing,visible,runtime,available,
  fromTemplate,finiteStep,checkValues,invoke,authorWorker,collectMediaUploads,handleSuggestOrAccept,
} from './lib/interviews/questionnaire-engine.js'

export {authorWorker}

async function definitionGet(comms,id){
  if(id.startsWith('case_form:')){
    const found=(await comms.internal('docs/state')).templates.find(t=>id==='case_form:'+t.id)
    if(!found)missing()
    return fromTemplate(found)
  }
  return builtin.find(d=>d.id===id)??missing()
}

function latestDef(db,caseId,owner,id){
  const base=builtin.find(d=>d.id===id)??missing()
  if(base.engine!==da)return base
  const row=db.prepare('SELECT revision,translations FROM case_question_definitions WHERE case_id=? AND actor=? AND definition=? ORDER BY revision DESC LIMIT 1').get(caseId,owner,id)
  return row?{...base,version:row.revision,translations:JSON.parse(row.translations)}:base
}

async function handleAuthorDef(s,op,q,owner,tool,again,worker){
  const {db}=s, def=latestDef(db,q.caseId,owner,q.definition)
  if(tool||def.engine!==da)bad('仅支持手动编辑内置问卷的草稿与译文')
  const args=[q.caseId,owner,def.id]
  const draft=db.prepare('SELECT draft FROM case_question_definitions WHERE case_id=? AND actor=? AND definition=? AND revision=?').get(...args,def.version)?.draft
  const reply={definition:def.id,definitionRevision:def.version}, payload={definition:def.id,translations:def.translations,language:q.language}
  if(op==='author')return draft?{...reply,...JSON.parse(draft)}:worker(op,payload,data=>({...reply,...data}))
  if(q.expectedDefinitionRevision!==def.version)conflict()
  const save=(text,translations)=>transaction(db,()=>{
    if(latestDef(db,q.caseId,owner,def.id).version!==def.version)conflict()
    db.prepare('INSERT INTO case_question_definitions VALUES(?,?,?,?,?,?)').run(...args,def.version+1,text??null,JSON.stringify(translations??{}))
    return {...reply,definitionRevision:def.version+1}
  })
  if(op==='definitions/save'){
    if(![q.yaml,q.python].every(t=>typeof t==='string'&&t.length<=100000))bad('每个草稿限十万字')
    await again(); return save(JSON.stringify({yaml:q.yaml,python:q.python}),def.translations)
  }
  if(op==='translation_export')return worker(op,payload,file=>({...file,...reply}))
  if(typeof q.base64!=='string'||!q.base64||q.base64.length>1500000)bad('请提供有效的 XLSX，最多 1 MB')
  return worker(op,{...payload,base64:q.base64},result=>result.errors?{...reply,errors:result.errors}:save(draft,result.translations))
}

async function handleMigrate(s,ctx){
  const {comms}=s, {q,def,state,again,snapshotSave}=ctx
  if(!def.id.startsWith('case_form:'))bad('仅支持模板表单迁移')
  const updated=await definitionGet(comms,def.id)
  if(updated.version<=def.version)bad('没有更新的定义')
  const diff=[],answers={}
  for(const old of def.fields){
    const item=updated.fields.find(f=>f.key===old.key)
    if(!item||old.datatype!==item.datatype)diff.push({key:old.key,from:old.datatype,to:item?.datatype??'删除'})
    else if(Object.hasOwn(state.answers,old.key)){try{answers[old.key]=validate(item,state.answers[old.key])}catch(e){diff.push({key:old.key,reason:e.message})}}
  }
  for(const item of updated.fields)if(!visible(item,answers))delete answers[item.key]
  await again()
  if(q.confirmVersion!==updated.version)return {preview:true,diff,version:updated.version}
  ctx.def=updated
  return snapshotSave(finiteStep(updated,{answers,index:updated.fields.findIndex(f=>visible(f,answers)&&!Object.hasOwn(answers,f.key))}),[],updated)
}

async function handleSaveDoc(s,ctx){
  const {db,comms,jobs}=s, {q,id,basis,def,state,again}=ctx
  if(q.confirm!==true||!state.screen.complete)bad('请确认完成的访谈结果')
  const prior=db.prepare('SELECT * FROM case_question_documents WHERE session=? AND basis=?').get(id,basis)
  if(prior)return {document:await comms.document(q.caseId,prior.document_id,prior.revision)}
  await again()
  const key='save:'+id
  if(jobs.has(key))conflict()
  jobs.set(key,{})
  try{
    const {document}=await comms.internal('docs/documents/create',{case_id:q.caseId,title:def.title+' · 访谈版本 '+basis,content:[state.screen.subtitle||'',...Object.entries(state.answers).map(([k,v])=>k+'：'+(v??'未填'))].join('\n')})
    if(!document?.id||document.case_id!==q.caseId)bad('文书归属不符')
    db.prepare('INSERT INTO case_question_documents VALUES(?,?,?,?)').run(id,basis,document.id,document.revision)
    await again(); return {document}
  }finally{jobs.delete(key)}
}

async function handleStepOp(s,ctx){
  const {comms,jobs}=s, {op,q,tool,start,id,basis,def,state,table,tableEvent,again,worker,snapshotSave}=ctx
  if(op==='set_language'&&(def.engine!==da||!['en','es','de','zh'].includes(q.language)))bad('无效语言或问卷')
  if(!start&&state.screen.complete&&op!=='back'&&op!=='set_language')bad('本轮已完成')
  if(op==='answer'&&q.evidence&&!tool){if(state.screen.kind!=='review')bad('仅在复核时确认材料');state.evidence=await comms.interviewEvidence(q.caseId,q.evidence)}
  const files=[]
  let event
  if(tableEvent)event=tableEvent
  else if(op==='answer'){
    if(tool&&state.screen.fields.some(f=>media(f.datatype)))bad('文件只接受手动选择')
    const values={...q.values}; collectMediaUploads(state.screen,state.answers,values,files)
    event={op,values:checkValues(state.screen,values)}
  }else if(op==='action'){
    const row=state.screen.review?.findIndex(r=>q.token&&r.extras?.action===q.token)
    if(!(row>=0))bad('回看动作过期或不属于本问卷'); event={op,row}
  }else if(op==='back'){if(!state.canBack)bad('当前不可回退');event={op}}
  else if(!start&&op!=='set_language')bad('未知操作')
  if(def.engine===da){
    const events=start?[]:event?[...state.events,event]:state.events, language=op==='set_language'||start?q.language:state.locale?.language
    return worker(start||tableEvent?'assemble':op,{events,language,definition:def.id,translations:def.translations},result=>{
      if(jobs.has('save:'+id))conflict()
      if(def.id==='parties'){
        let ids=table?.rows.map(r=>r.rowItemId)??state.rowIds??[]
        const removed=tableEvent?.kind==='delete'?event.index:event?.op==='action'?state.screen.review[event.row]?.remove:null
        result.deleted=state.deleted??[]
        if(removed!=null){result.deleted.push({...table.rows[removed],revision:basis});ids.splice(removed,1)}
        if(tableEvent?.indices)ids=event.indices.map(i=>ids[i])
        const count=result.screen.review.filter(r=>r.remove!=null).length
        result.rowIds=count?Array.from({length:count},(_,i)=>ids[i]??randomUUID()):ids
      }
      return snapshotSave({...result,events})
    })
  }
  const next=finiteStep(def,state,event)
  if(state.source){next.source={...state.source};for(const k of Object.keys(next.source))if(next.answers[k]!==state.answers[k])delete next.source[k]}
  await again(); if(jobs.has('save:'+id))conflict()
  return snapshotSave(next,files)
}

async function handleSessionOp(s,ctx){
  const {db,comms,jobs,classify}=s, {start,id,head,basis,def,state,owner,tool,again,worker,present}=ctx
  let {op,q}=ctx
  if(op==='sessions'||op==='history')return present(state,basis)
  if(op==='download'){if(!state.screen.complete)bad('尚未完成');return {text:[def.title,'依据版本 '+basis,state.screen.subtitle||'',...Object.entries(state.answers).map(([k,v])=>k+'：'+(v??'未填'))].join('\n'),filename:'案件事实表-'+basis+'.txt',contentType:'text/plain;charset=utf-8'}}
  if(op==='file'){
    if(state.evidence&&q.evidenceId===state.evidence.id){const res=await comms.interviewEvidence(q.caseId,state.evidence,true);await again();return res}
    const file=db.prepare('SELECT field,name,content FROM case_question_files WHERE session=? AND id=?').get(id,q.fileId)
    if(!file||![state.answers[file.field]].flat().includes(q.fileId))missing()
    return {base64:Buffer.from(file.content).toString('base64'),filename:file.name,contentType:'application/octet-stream'}
  }
  if(q.expectedRevision!==head.revision)conflict()
  const revision=head.revision+1
  let tableEvent,learningVersion
  const snapshotSave=(next,files=[],activeDef=ctx.def)=>{
    learningVersion?.()
    if(state.evidence&&!next.evidence)next.evidence=state.evidence
    next.screen.review?.forEach(row=>{if(row.edit||row.remove!=null)row.extras={action:randomUUID()}})
    return transaction(db,()=>{
      if(start)db.prepare('INSERT INTO case_questionnaires VALUES(?,?,?,?,?,?,?)').run(id,q.caseId,owner,activeDef.id,activeDef.engine,1,Date.now())
      else if(!db.prepare('UPDATE case_questionnaires SET revision=?,modified=? WHERE id=? AND revision=?').run(revision,Date.now(),id,head.revision).changes)conflict()
      for(const f of files)db.prepare('INSERT INTO case_question_files VALUES(?,?,?,?,?)').run(f.id,id,f.field,f.name,f.data)
      db.prepare('INSERT INTO case_question_revisions VALUES(?,?,?,?,?)').run(id,revision,JSON.stringify(activeDef),JSON.stringify(next),Date.now())
      return present(next,revision,activeDef)
    })
  }
  if(jobs.has('save:'+id))conflict()
  const table=def.id==='parties'?tableRows(state,id,basis):undefined
  if(op.startsWith('table/')){
    if(tool||!table||q.listPath!=='parties')bad('请在当事人列表操作')
    if(op==='table/export'){if(!['csv','docx'].includes(q.format))bad('导出格式无效');return worker('table_export',{rows:table.rows,format:q.format},file=>{if(db.prepare('SELECT revision FROM case_questionnaires WHERE id=?').get(id)?.revision!==basis)conflict();return file})}
    tableEvent=tableChange(op,q,table)
  }
  if(op.startsWith('ml/')){
    if(tool)missing()
    if(q.answerKey){const f=def.fields?.find(item=>item.key===q.answerKey);if(def.engine!==finite||!f||media(f.datatype)||f.datatype==='password')bad('请手动选择可用的文本答案')}
    await again()
    const result=classify({op,q,id,state,basis,worker})
    if(op!=='ml/confirm'||!q.token)return result
    learningVersion=()=>{if(db.prepare('SELECT version FROM case_question_learning WHERE session=? AND algorithm=?').get(id,q.algorithm)?.version!==q.version)conflict()}
    op='answer'; q={...q,values:{...q.values,[result.key]:result.value},evidence:undefined}
  }
  const nextCtx={...ctx,op,q,revision,table,tableEvent,snapshotSave}
  if(op==='migrate')return handleMigrate(s,nextCtx)
  if(tool&&def.id==='parties'&&op==='action')bad('删除当事人须律师确认')
  if(tool&&def.id.startsWith('case_form:')&&!['suggest','start'].includes(op))bad('模板表单由律师逐项操作')
  if(op==='source'){const anchor=state.source?.[q.key];if(!anchor)missing();const doc=await comms.document(q.caseId,anchor.documentId,anchor.revision);await again();return {title:doc.title,line:anchor.line,text:doc.content.split(/\r?\n/)[anchor.line-1],revision:doc.revision}}
  if(op==='suggest'||op==='accept')return handleSuggestOrAccept(s,nextCtx)
  if(op==='party'){
    if(!state.screen.complete||q.confirm!==true||!/^((client|company|parties\[\d+\])\.name\.text|name)$/.test(q.key))bad('需要确认具体主体')
    const name=state.answers[q.key]; if(!name||!['party','原告','被告','第三人'].includes(q.role))bad('必须选择角色及姓名')
    await again()
    return transaction(db,()=>{if(comms.cases.listParties(q.caseId).some(p=>p.name===name))bad('已有同名主体，请人工核对');return {...snapshotSave(state),party:comms.cases.addParty({caseId:q.caseId,name,role:q.role})}})
  }
  if(op==='save')return handleSaveDoc(s,nextCtx)
  return handleStepOp(s,nextCtx)
}

async function executeOp(s,op,q,a,signal,tool=false){
  const {db,comms,jobs,grants}=s
  if(!q.caseId||typeof q.caseId!=='string')bad('需要案件')
  const permission=['sessions','definitions','templates','history','suggest','source','ml/groups'].includes(op)?'view':['download','file','translation_export','ml/export','table/export'].includes(op)?'export':'edit'
  await comms.access.must(q.caseId,permission)
  const owner=JSON.stringify([a.organizationId,a.principalId]), jobKey=JSON.stringify([owner,q.caseId,q.requestId])
  const again=async()=>{await comms.recheck(a,q.caseId,permission,signal);signal?.throwIfAborted()}
  if(op==='stop'&&q.token){const g=grants.get(q.token);if(!g||g.owner!==owner||g.caseId!==q.caseId)missing();grants.delete(q.token);return {stopped:true}}
  if(op==='stop'){const job=jobs.get(jobKey);if(!job)missing();job.controller.abort();await job.pending.catch(e=>{if(e.code!=='cancelled'&&e.name!=='AbortError')throw e});return {stopped:true}}
  const worker=async(wop,payload,done)=>{
    if(!available())unavailable()
    if(!q.requestId||jobs.has(jobKey))conflict()
    const controller=new AbortController(), stop=signal?AbortSignal.any([controller.signal,signal]):controller.signal
    const pending=s.tail.then(()=>{stop.throwIfAborted();return invoke(runtime(),{id:q.requestId,op:wop,payload},stop)})
    s.tail=pending.then(()=>undefined,()=>undefined); jobs.set(jobKey,{controller,pending})
    try{const res=await pending;await again();if(stop.aborted)reject('cancelled','已停止',409);return done(res)}finally{jobs.delete(jobKey)}
  }
  if(op==='definitions')return {items:builtin.map(d=>({...d,version:latestDef(db,q.caseId,owner,d.id).version,available:d.engine!==da||available()}))}
  if(['author','definitions/save','translation_export','translation_import'].includes(op))return handleAuthorDef(s,op,q,owner,tool,again,worker)
  if(op==='templates'){const {templates,documents}=await comms.internal('docs/state');await again();return {items:templates.map(t=>({id:'case_form:'+t.id,title:t.name,version:t.revision})),documents:documents.filter(d=>d.case_id===q.caseId).map(({id,title,revision})=>({id,title,revision}))}}
  if(op==='sessions'&&!q.sessionId)return {items:db.prepare('SELECT id,definition,engine,revision,modified FROM case_questionnaires WHERE case_id=? AND actor=? ORDER BY modified DESC').all(q.caseId,owner)}
  const start=op==='start', id=start?randomUUID():q.sessionId
  const head=start?{revision:0}:db.prepare('SELECT * FROM case_questionnaires WHERE id=? AND case_id=? AND actor=?').get(id,q.caseId,owner)??missing()
  const basis=op==='history'||op==='download'||op==='file'?q.revision??head.revision:head.revision
  const saved=start?null:db.prepare('SELECT * FROM case_question_revisions WHERE session=? AND revision=?').get(id,basis)??missing()
  let def=start?await definitionGet(comms,q.definition??'basic'):JSON.parse(saved.definition)
  if(start&&def.engine===da)def=latestDef(db,q.caseId,owner,def.id)
  const state=start?{}:JSON.parse(saved.snapshot)
  const present=(st,rev,d=def)=>({sessionId:id,caseId:q.caseId,definition:d.id,version:d.version,title:d.title,engine:d.engine,
    sampleKeys:Object.keys(st.answers).filter(k=>d.engine===finite?d.fields.some(f=>f.key===k&&!media(f.datatype)&&f.datatype!=='password'):/^(?:parties\[\d+\]\.(?:name\.text|address\.address)|category|channel|area_code)$/.test(k)),
    table:d.id==='parties'?tableRows(st,id,rev):undefined,deleted:st.deleted,locale:st.locale,screen:st.screen,answers:st.answers,
    files:db.prepare('SELECT id,name,field FROM case_question_files WHERE session=?').all(id).filter(f=>[st.answers[f.field]].flat().includes(f.id)),
    projection:st.projection,canBack:st.canBack,revision:rev,source:st.source,evidence:st.evidence,
    documents:db.prepare('SELECT basis,document_id,revision FROM case_question_documents WHERE session=?').all(id).map(doc=>({...doc,stale:doc.basis!==Math.max(head.revision,rev)}))})
  return handleSessionOp(s,{op,q,tool,start,id,head,basis,def,state,owner,again,worker,present})
}

export function createInterviewService(comms){
  const {db}=comms
  db.exec("CREATE TABLE IF NOT EXISTS case_questionnaires(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,actor TEXT NOT NULL,definition TEXT NOT NULL,engine TEXT NOT NULL,revision INTEGER NOT NULL,modified INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS case_question_revisions(session TEXT,revision INTEGER,definition TEXT NOT NULL,snapshot TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(session,revision));"+
    "CREATE TABLE IF NOT EXISTS case_question_definitions(case_id TEXT,actor TEXT,definition TEXT,revision INTEGER,draft TEXT,translations TEXT NOT NULL,PRIMARY KEY(case_id,actor,definition,revision));"+
    "CREATE TABLE IF NOT EXISTS case_question_files(id TEXT PRIMARY KEY,session TEXT,field TEXT,name TEXT,content BLOB);"+
    "CREATE TABLE IF NOT EXISTS case_question_documents(session TEXT,basis INTEGER,document_id TEXT,revision INTEGER,PRIMARY KEY(session,basis))")
  const s={db,comms,jobs:new Map(),grants:new Map(),classify:learning(db),tail:Promise.resolve()}
  return {execute:(op,q,a,signal,tool)=>executeOp(s,op,q,a,signal,tool),close(){for(const job of s.jobs.values())job.controller?.abort()}}
}

export function mountQuestionnaires(ctx,comms,defineTool){
  const service=createInterviewService(comms)
  ctx.effect(()=>()=>service.close())
  for(const op of [...operations,'definitions','sessions','history','templates','start','answer','action','back','stop','download','file','source','migrate','suggest','accept','party','save','set_language','translation_export','translation_import','author','definitions/save'])
    comms.route('/interviews/'+(op==='start'?'sessions/start':op==='sessions'?'sessions/list':op==='download'?'sessions/download':op),['definitions','sessions','history','templates'].includes(op)?'GET':'POST',(q,a,signal)=>service.execute(op,q,a,signal))
  for(const op of ['definitions','start','answer','action','back','suggest'])
    ctx.tools.register(defineTool({
      name:'interview_'+op,
      description:op==='suggest'?'在本人已确认的表单上，凭两分钟一次令牌读取两份指定文书的字段候选及锚点，供建议，不得写入。':'本人案件要素问卷 '+op+'。只使用有效会话及当前 revision，不能替用户上传、写入主体或另存文书。',
      parameters:{caseId:{type:'string',required:true},definition:{type:'string'},sessionId:{type:'string'},expectedRevision:{type:'integer'},values:{type:'string',description:'当前题 JSON 对象'},token:{type:'string'}},
      async execute(args,exec){return comms.access.asActor(exec.signal,actor=>service.execute(op,{...args,values:args.values?JSON.parse(args.values):undefined,requestId:randomUUID()},actor,exec.signal,true))}
    }))
}
