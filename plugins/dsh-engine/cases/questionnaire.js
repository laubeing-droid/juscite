import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {join,isAbsolute,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {reject} from './communication.js'
import {transaction} from './intake-requests.js'
import {validate,types,media} from './question-types.js'

import {operations,tableRows,tableChange,learning} from './questionnaire-tools.js'

const da='docassemble-1.10.18', finite='definition-v1'
const builtin=[
  {id:'basic',title:'案件基本信息',engine:finite,version:1,fields:[
    {key:'name',label:'当事人姓名或单位全称',datatype:'text',required:true,maxlength:120},
    {key:'address',label:'地址（中国）',datatype:'text',required:true},
    {key:'income',label:'收入（元）',datatype:'currency',step:'0.01',min:'0'},
    {key:'file',label:'补充材料',datatype:'files'}]},
  ...[['facts','收入与费用'],['parties','多位当事人登记'],['declaration','情况申报']]
    .map(([id,title])=>({id,title,engine:da,version:1}))]
const unavailable=()=>reject('engine_unavailable','docassemble 离线组件缺失或校验失败，仍可使用有限问卷',503)
const bad=message=>reject('invalid_questionnaire',message)
const conflict=()=>reject('revision_conflict','版本已变化，请重新打开问卷',409)
const missing=()=>reject('not_found','无权打开或版本不存在',404)
function runtime(){
  if(process.env.JUSCITE_INTERVIEW_RUNTIME)return process.env.JUSCITE_INTERVIEW_RUNTIME
  const office=process.env.JUSCITE_OFFICE_PYTHON
  const parent=office&&isAbsolute(office)?dirname(dirname(dirname(office))):process.resourcesPath
  return parent?join(parent,'interview-runtime'):null
}
function available(){
  const root=runtime()
  if(!root)return false
  return ['available.json','python.exe','upstream/docassemble/base/parse.py','site/docassemble_mako'].every(f=>existsSync(join(root,f)))
}
const isObject=v=>v&&typeof v==='object'&&!Array.isArray(v)
function fromTemplate(t) {
  const keys=[...new Set([...t.placeholders,...Object.keys(t.field_schema)])]
  if(!keys.length||keys.length>80)bad('仅支持 1 至 80 个字段')
  const fields=keys.map(key=>{
    if(!/^[\p{L}_][\p{L}\p{N}_-]{0,79}$/u.test(key)||Object.hasOwn(Object.prototype,key)||['prototype','__proto__'].includes(key))bad('模板字段名无效')
    const raw=t.field_schema[key]??{}, item=typeof raw==='string'?{type:raw}:raw
    const datatype=item.datatype||(item.type==='string'?'text':item.type)||'text'
    if(!types.includes(datatype))bad('不支持的模板字段 '+key)
    const f={key,datatype,label:String(item.label||key),required:item.required===true}
    if(item.choices||datatype.startsWith('object')||['radio','dropdown','checkboxes','combobox','multiselect'].includes(datatype)){
      if(!Array.isArray(item.choices)||!item.choices.length||item.choices.length>200)bad('缺少候选列表')
      f.choices=item.choices.map(c=>({label:String(c.label??c),value:c.id??c.value??c}))
      if(!f.choices.every(c=>typeof c.value==='string'&&c.value.length>0)||new Set(f.choices.map(c=>c.value)).size!==f.choices.length)bad('候选编号错误')
    }
    for(const k of ['min','max','step','minlength','maxlength']){
      if(item[k]==null)continue
      if(!/^-?\d{1,22}(?:\.\d{1,12})?$/.test(String(item[k]))&& !(['date','datetime'].includes(datatype)&&/^\d{4}-\d\d-\d\d$/.test(item[k])))bad('字段约束无效')
      f[k]=String(item[k])
    }
    if(item.when){
      if(!keys.slice(0,keys.indexOf(key)).includes(item.when.key))bad('显示条件只能引用前序字段')
      f.when={key:item.when.key,equals:item.when.equals}
    }
    return f
  })
  return {engine:finite,id:'case_form:'+t.id,title:t.name,version:t.revision,fields}
}
const visible=(f,answers)=>!f.when||answers[f.when.key]===f.when.equals
function finiteStep(def,state,event){
  const fields=def.fields, answers={...state.answers}, stack=[...(state.stack||[])]
  let index=state.index??0, complete=false
  if(event?.op==='back'){
    if(!stack.length)bad('当前不可回退')
    index=stack.pop()
  }else if(event){
    stack.push(index)
    if(event.op==='action')index=event.row
    else if(index===fields.length)complete=true
    else{
      Object.assign(answers,event.values)
      for(const f of fields)if(!visible(f,answers))delete answers[f.key]
      index=fields.findIndex(f=>visible(f,answers)&&!Object.hasOwn(answers,f.key))
    }
  }
  if(index<0)index=fields.length
  const field=fields[index]
  const screen=field?{kind:'fields',title:field.label,fields:[{...field,value:answers[field.key]}]}:
    {kind:complete?'final':'review',title:complete?'登记完成':'逐项复核',fields:[],complete,
      review:fields.map(f=>({label:f.label,value:answers[f.key],edit:!complete&&visible(f,answers),
        reason:!visible(f,answers)?'条件不满足，未显示':answers[f.key]==null?'未填':''}))}
  return {screen,answers,index,canBack:stack.length>0,stack}
}
function checkValues(screen,values){
  if(!isObject(values)||Object.keys(values).some(key=>!screen.fields.some(f=>f.key===key)))bad('只接受当前题目字段')
  try{return Object.fromEntries(screen.fields.map(f=>[f.key,validate(f,values[f.key])]))}
  catch(e){bad(e.message)}
}
export function authorWorker(op,payload,signal,hooks={}){
  if(!available())unavailable()
  return invoke(runtime(),{op,payload,id:randomUUID()},signal,hooks)
}
function invoke(root,request,signal,hooks){
  const author=hooks!==undefined&&request.op!=='classify'
  return new Promise((resolve,fail)=>{
    const worker=fileURLToPath(new URL('./interview-worker.py',import.meta.url))
    const child=spawn(join(root,'python.exe'),['-I','-B','-X','utf8',worker,request.op==='classify'?'--questionnaire-ml':author?'--author':'--questionnaire'],
      {windowsHide:true,stdio:['pipe','pipe','pipe'],signal,timeout:hooks!==undefined?150000:45000})
    let output='',error
    child.stdout.setEncoding('utf8')
    child.stderr.resume()
    child.on('error',e=>{error=e})
    child.stdin.on('error',e=>{error=e})
    child.stdout.on('data',part=>{output+=part;if(output.length>(author?24e6:2e6))child.kill()})
    child.once('close',code=>{
      try{
        if(signal.aborted)reject('cancelled','已停止，保留上次保存的答案',409)
        if(error||code!==0)unavailable()
        const lines=output.trim().split('\n')
        if(author&&!JSON.parse(lines[0]).ok)unavailable()
        const reply=JSON.parse(lines.at(-1))
        if(reply.id!==request.id)unavailable()
        if(!reply.ok&&reply.error?.includes('qr_unavailable'))reject('qr_unavailable','二维码组件缺失，其他题型仍可用',503)
        if(!reply.ok)bad(reply.error)
        resolve(reply.result)
      }catch(e){fail(e)}
    })
    if(author)child.stdin.write(JSON.stringify({id:request.id,op:'init_hooks',payload:hooks})+'\n')
    child.stdin.end(JSON.stringify(request)+'\n')
  })
}


export function createInterviewService(comms){
  const {db}=comms, jobs=new Map(), grants=new Map()
  const classify=learning(db)
  let tail=Promise.resolve()
  db.exec("CREATE TABLE IF NOT EXISTS case_questionnaires(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,actor TEXT NOT NULL,definition TEXT NOT NULL,engine TEXT NOT NULL,revision INTEGER NOT NULL,modified INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS case_question_revisions(session TEXT,revision INTEGER,definition TEXT NOT NULL,snapshot TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(session,revision));"+
    "CREATE TABLE IF NOT EXISTS case_question_definitions(case_id TEXT,actor TEXT,definition TEXT,revision INTEGER,draft TEXT,translations TEXT NOT NULL,PRIMARY KEY(case_id,actor,definition,revision));"+
    "CREATE TABLE IF NOT EXISTS case_question_files(id TEXT PRIMARY KEY,session TEXT,field TEXT,name TEXT,content BLOB);"+
    "CREATE TABLE IF NOT EXISTS case_question_documents(session TEXT,basis INTEGER,document_id TEXT,revision INTEGER,PRIMARY KEY(session,basis))")
  async function definitionGet(id){
    if(id.startsWith('case_form:')){
      const templates=(await comms.internal('docs/state')).templates
      const found=templates.find(t=>id==='case_form:'+t.id)
      if(!found)missing()
      return fromTemplate(found)
    }
    return builtin.find(d=>d.id===id)??missing()
  }
  async function execute(op,q,a,signal,tool=false){
    if(!q.caseId||typeof q.caseId!=='string')bad('需要案件')
    const permission=['sessions','definitions','templates','history','suggest','source','ml/groups'].includes(op)?'view':['download','file','translation_export','ml/export','table/export'].includes(op)?'export':'edit'
    await comms.access.must(q.caseId,permission)
    const owner=JSON.stringify([a.organizationId,a.principalId])
    const again=async()=>{
      await comms.recheck(a,q.caseId,permission,signal)
      signal?.throwIfAborted()
    }
    const jobKey=JSON.stringify([owner,q.caseId,q.requestId])
    if(op==='stop'&&q.token){
      const g=grants.get(q.token)
      if(!g||g.owner!==owner||g.caseId!==q.caseId)missing()
      grants.delete(q.token)
      return {stopped:true}
    }
    if(op==='stop'){
      const job=jobs.get(jobKey)
      if(!job)missing()
      job.controller.abort()
      await job.pending.catch(e=>{if(e.code!=='cancelled'&&e.name!=='AbortError')throw e})
      return {stopped:true}
    }
    const latest=id=>{
      const base=builtin.find(d=>d.id===id)??missing()
      if(base.engine!==da)return base
      const row=db.prepare('SELECT revision,translations FROM case_question_definitions WHERE case_id=? AND actor=? AND definition=? ORDER BY revision DESC LIMIT 1').get(q.caseId,owner,id)
      return row?{...base,version:row.revision,translations:JSON.parse(row.translations)}:base
    }
    async function worker(op,payload,done){
      if(!available())unavailable()
      if(!q.requestId||jobs.has(jobKey))conflict()
      const controller=new AbortController()
      const stop=signal?AbortSignal.any([controller.signal,signal]):controller.signal
      const pending=tail.then(()=>{
        stop.throwIfAborted()
        return invoke(runtime(),{id:q.requestId,op,payload},stop)
      })
      tail=pending.then(()=>undefined,()=>undefined)
      jobs.set(jobKey,{controller,pending})
      try{
        const result=await pending
        await again()
        if(stop.aborted)reject('cancelled','已停止',409)
        return done(result)
      }finally{jobs.delete(jobKey)}
    }
    if(op==='definitions')return {items:builtin.map(d=>({...d,version:latest(d.id).version,available:d.engine!==da||available()}))}
    if(['author','definitions/save','translation_export','translation_import'].includes(op)){
      const def=latest(q.definition)
      if(tool||def.engine!==da)bad('仅支持手动编辑内置问卷的草稿与译文')
      const args=[q.caseId,owner,def.id]
      const draft=db.prepare('SELECT draft FROM case_question_definitions WHERE case_id=? AND actor=? AND definition=? AND revision=?').get(...args,def.version)?.draft
      const reply={definition:def.id,definitionRevision:def.version}
      const payload={definition:def.id,translations:def.translations,language:q.language}
      if(op==='author')return draft?{...reply,...JSON.parse(draft)}:worker(op,payload,data=>({...reply,...data}))
      if(q.expectedDefinitionRevision!==def.version)conflict()
      const save=(text,translations)=>transaction(db,()=>{
        if(latest(def.id).version!==def.version)conflict()
        db.prepare('INSERT INTO case_question_definitions VALUES(?,?,?,?,?,?)')
          .run(...args,def.version+1,text??null,JSON.stringify(translations??{}))
        return {...reply,definitionRevision:def.version+1}
      })
      if(op==='definitions/save'){
        if(![q.yaml,q.python].every(t=>typeof t==='string'&&t.length<=100000))bad('每个草稿限十万字')
        await again()
        return save(JSON.stringify({yaml:q.yaml,python:q.python}),def.translations)
      }
      if(op==='translation_export')return worker(op,payload,file=>({...file,...reply}))
      if(typeof q.base64!=='string'||!q.base64||q.base64.length>1500000)bad('请提供有效的 XLSX，最多 1 MB')
      return worker(op,{...payload,base64:q.base64},result=>result.errors?{...reply,errors:result.errors}:save(draft,result.translations))
    }
    if(op==='templates'){
      const {templates,documents}=await comms.internal('docs/state')
      await again()
      return {items:templates.map(t=>({id:'case_form:'+t.id,title:t.name,version:t.revision})),
        documents:documents.filter(d=>d.case_id===q.caseId).map(({id,title,revision})=>({id,title,revision}))}
    }
    if(op==='sessions'&&!q.sessionId)return {items:db.prepare('SELECT id,definition,engine,revision,modified FROM case_questionnaires WHERE case_id=? AND actor=? ORDER BY modified DESC').all(q.caseId,owner)}
    const start=op==='start', id=start?randomUUID():q.sessionId
    const head=start?{revision:0}:db.prepare('SELECT * FROM case_questionnaires WHERE id=? AND case_id=? AND actor=?').get(id,q.caseId,owner)??missing()
    const basis=op==='history'||op==='download'||op==='file'?q.revision??head.revision:head.revision
    const saved=start?null:db.prepare('SELECT * FROM case_question_revisions WHERE session=? AND revision=?').get(id,basis)??missing()
    let def=start?await definitionGet(q.definition??'basic'):JSON.parse(saved.definition)
    if(start&&def.engine===da)def=latest(def.id)
    const state=start?{}:JSON.parse(saved.snapshot)
    const present=(s,revision)=>({sessionId:id,caseId:q.caseId,definition:def.id,version:def.version,title:def.title,engine:def.engine,
      sampleKeys:Object.keys(s.answers).filter(k=>def.engine===finite
        ?def.fields.some(f=>f.key===k&&!media(f.datatype)&&f.datatype!=='password')
        :/^(?:parties\[\d+\]\.(?:name\.text|address\.address)|category|channel|area_code)$/.test(k)),
      table:def.id==='parties'?tableRows(s,id,revision):undefined,deleted:s.deleted,locale:s.locale,screen:s.screen,answers:s.answers,files:db.prepare('SELECT id,name,field FROM case_question_files WHERE session=?').all(id)
        .filter(f=>[s.answers[f.field]].flat().includes(f.id)),projection:s.projection,canBack:s.canBack,revision,source:s.source,evidence:s.evidence,
      documents:db.prepare('SELECT basis,document_id,revision FROM case_question_documents WHERE session=?').all(id)
        .map(d=>({...d,stale:d.basis!==Math.max(head.revision,revision)}))})
    if(op==='sessions'||op==='history')return present(state,basis)
    if(op==='download'){
      if(!state.screen.complete)bad('尚未完成')
      const text=[def.title,'依据版本 '+basis,state.screen.subtitle||'',...Object.entries(state.answers).map(([key,value])=>key+'：'+(value??'未填'))].join('\n')
      return {text,filename:'案件事实表-'+basis+'.txt',contentType:'text/plain;charset=utf-8'}
    }
    if(op==='file'){
      if(state.evidence&&q.evidenceId===state.evidence.id){
        const result=await comms.interviewEvidence(q.caseId,state.evidence,true)
        await again()
        return result
      }
      const file=db.prepare('SELECT field,name,content FROM case_question_files WHERE session=? AND id=?').get(id,q.fileId)
      if(!file||![state.answers[file.field]].flat().includes(q.fileId))missing()
      return {base64:Buffer.from(file.content).toString('base64'),filename:file.name,contentType:'application/octet-stream'}
    }
    if(q.expectedRevision!==head.revision)conflict()
    const revision=head.revision+1
    function snapshotSave(next,files=[]){
      learningVersion?.()
      if(state.evidence&&!next.evidence)next.evidence=state.evidence
      next.screen.review?.forEach(row=>{
        if(row.edit||row.remove!=null)row.extras={action:randomUUID()}
      })
      return transaction(db,()=>{
        if(start)db.prepare('INSERT INTO case_questionnaires VALUES(?,?,?,?,?,?,?)').run(id,q.caseId,owner,def.id,def.engine,1,Date.now())
        else if(!db.prepare('UPDATE case_questionnaires SET revision=?,modified=? WHERE id=? AND revision=?').run(revision,Date.now(),id,head.revision).changes)conflict()
        for(const f of files)db.prepare('INSERT INTO case_question_files VALUES(?,?,?,?,?)').run(f.id,id,f.field,f.name,f.data)
        db.prepare('INSERT INTO case_question_revisions VALUES(?,?,?,?,?)').run(id,revision,JSON.stringify(def),JSON.stringify(next),Date.now())
        return present(next,revision)
      })
    }
    if(jobs.has('save:'+id))conflict()
    let tableEvent,learningVersion
    const table=def.id==='parties'?tableRows(state,id,basis):undefined
    if(op.startsWith('table/')){
      if(tool||!table||q.listPath!=='parties')bad('请在当事人列表操作')
      if(op==='table/export'){
        if(!['csv','docx'].includes(q.format))bad('导出格式无效')
        return worker('table_export',{rows:table.rows,format:q.format},file=>{
          if(db.prepare('SELECT revision FROM case_questionnaires WHERE id=?').get(id)?.revision!==basis)conflict()
          return file
        })
      }
      tableEvent=tableChange(op,q,table)
    }
    if(op.startsWith('ml/')){
      if(tool)missing()
      if(q.answerKey){
        const f=def.fields?.find(item=>item.key===q.answerKey)
        if(def.engine!==finite||!f||media(f.datatype)||f.datatype==='password')bad('请手动选择可用的文本答案')
      }
      await again()
      const result=classify({op,q,id,state,basis,worker})
      if(op!=='ml/confirm'||!q.token)return result
      learningVersion=()=>{if(db.prepare('SELECT version FROM case_question_learning WHERE session=? AND algorithm=?').get(id,q.algorithm)?.version!==q.version)conflict()}
      op='answer'
      q={...q,values:{...q.values,[result.key]:result.value},evidence:undefined}
    }
    if(op==='migrate'){
      if(!def.id.startsWith('case_form:'))bad('仅支持模板表单迁移')
      const updated=await definitionGet(def.id)
      if(updated.version<=def.version)bad('没有更新的定义')
      const diff=[],answers={}
      for(const old of def.fields){
        const item=updated.fields.find(f=>f.key===old.key)
        if(!item||old.datatype!==item.datatype)diff.push({key:old.key,from:old.datatype,to:item?.datatype??'删除'})
        else if(Object.hasOwn(state.answers,old.key)){
          try{answers[old.key]=validate(item,state.answers[old.key])}
          catch(e){diff.push({key:old.key,reason:e.message})}
        }
      }
      for(const item of updated.fields)if(!visible(item,answers))delete answers[item.key]
      await again()
      if(q.confirmVersion!==updated.version)return {preview:true,diff,version:updated.version}
      def=updated
      return snapshotSave(finiteStep(def,{answers,index:def.fields.findIndex(f=>visible(f,answers)&&!Object.hasOwn(answers,f.key))}))
    }
    if(tool&&def.id==='parties'&&op==='action')bad('删除当事人须律师确认')
    if(tool&&def.id.startsWith('case_form:')&&!['suggest','start'].includes(op))bad('模板表单由律师逐项操作')
    if(op==='source'){
      const anchor=state.source?.[q.key]
      if(!anchor)missing()
      const doc=await comms.document(q.caseId,anchor.documentId,anchor.revision)
      await again()
      return {title:doc.title,line:anchor.line,text:doc.content.split(/\r?\n/)[anchor.line-1],revision:doc.revision}
    }
    if(op==='suggest'||op==='accept'){
      if(tool){
        const grant=grants.get(q.token)
        if(!grant||grant.id!==id||grant.owner!==owner||grant.revision!==basis||grant.until<Date.now())missing()
        grants.delete(q.token)
        q={...q,documents:grant.documents}
      }
      if(!def.id.startsWith('case_form:')||!Array.isArray(q.documents)||q.documents.length!==2||new Set(q.documents.map(d=>d.id)).size!==2)bad('请选择两份不同文书及版本')
      const docs=await Promise.all(q.documents.map(async d=>{
        const {document}=await comms.internal('docs/documents/get?'+new URLSearchParams({caseId:q.caseId,id:d.id}))
        if(document?.case_id!==q.caseId||document.id!==d.id)missing()
        if(document.revision!==d.revision)conflict()
        return document
      }))
      const candidates=[]
      for(const f of def.fields.filter(f=>!media(f.datatype)&&f.datatype!=='password'&&visible(f,state.answers))){
        for(const doc of docs)for(const [line,raw] of String(doc.content||'').split(/\r?\n/).entries()){
          const match=raw.match(/^([^:：]+)[:：]\s*(.+)$/)
          if(!match||![f.label,f.key].includes(match[1].trim()))continue
          try{
            const value=validate(f,match[2].trim())
            if(String(value).length<=512&&candidates.length<160)candidates.push({key:f.key,value,documentId:doc.id,revision:doc.revision,line:line+1})
          }catch{continue}
        }
      }
      await again()
      if(op==='suggest'){
        const live=db.prepare('SELECT revision FROM case_questionnaires WHERE id=?').get(id)
        if(live?.revision!==basis)conflict()
        let token
        if(!tool&&q.shareCandidates===true){
          for(const [key,g] of grants)if(g.until<Date.now()||g.id===id)grants.delete(key)
          token=randomUUID()
          grants.set(token,{id,owner,caseId:q.caseId,revision:basis,until:Date.now()+120000,documents:q.documents.map(({id,revision})=>({id,revision}))})
        }
        return {candidates,token,method:'local-explicit-label'}
      }
      const choice=candidates.find(c=>c.key===q.key&&c.documentId===q.documentId&&c.line===q.line)
      if(!choice||q.confirm!==true||choice.key!==state.screen.fields[0]?.key)bad('请核对当前字段来源后逐项确认')
      state.source={...state.source,[q.key]:{...choice,basisRevision:revision}}
      return snapshotSave({...finiteStep(def,state,{op:'answer',values:{[choice.key]:choice.value}}),source:state.source})
    }
    if(op==='party'){
      if(!state.screen.complete||q.confirm!==true||!/^((client|company|parties\[\d+\])\.name\.text|name)$/.test(q.key))bad('需要确认具体主体')
      const name=state.answers[q.key]
      if(!name||!['party','原告','被告','第三人'].includes(q.role))bad('必须选择角色及姓名')
      await again()
      return transaction(db,()=>{
        if(comms.cases.listParties(q.caseId).some(p=>p.name===name))bad('已有同名主体，请人工核对')
        const saved=snapshotSave(state)
        return {...saved,party:comms.cases.addParty({caseId:q.caseId,name,role:q.role})}
      })
    }
    if(op==='save'){
      if(q.confirm!==true||!state.screen.complete)bad('请确认完成的访谈结果')
      const prior=db.prepare('SELECT * FROM case_question_documents WHERE session=? AND basis=?').get(id,basis)
      if(prior)return {document:await comms.document(q.caseId,prior.document_id,prior.revision)}
      await again()
      const key='save:'+id
      if(jobs.has(key))conflict()
      jobs.set(key,{})
      try{
        const {document}=await comms.internal('docs/documents/create',{case_id:q.caseId,title:def.title+' · 访谈版本 '+basis,
          content:[state.screen.subtitle||'',...Object.entries(state.answers).map(([k,v])=>k+'：'+(v??'未填'))].join('\n')})
        if(!document?.id||document.case_id!==q.caseId)bad('文书归属不符')
        db.prepare('INSERT INTO case_question_documents VALUES(?,?,?,?)').run(id,basis,document.id,document.revision)
        await again()
        return {document}
      }finally{jobs.delete(key)}
    }

    if(op==='set_language'&&(def.engine!==da||!['en','es','de','zh'].includes(q.language)))bad('无效语言或问卷')
    if(!start&&state.screen.complete&&op!=='back'&&op!=='set_language')bad('本轮已完成')
    if(op==='answer'&&q.evidence&&!tool){
      if(state.screen.kind!=='review')bad('仅在复核时确认材料')
      state.evidence=await comms.interviewEvidence(q.caseId,q.evidence)
    }
    const files=[]
    let event
    if(tableEvent)event=tableEvent
    else if(op==='answer'){
      if(tool&&state.screen.fields.some(f=>media(f.datatype)))bad('文件只接受手动选择')
      const values={...q.values}
      for(const f of state.screen.fields.filter(f=>media(f.datatype))){
        if(!values[f.key])continue
        const selected=[values[f.key]].flat()
        if(selected.length>8)bad('最多选择八个文件')
        const ids=selected.map(item=>{
          if(typeof item==='string'&&[state.answers[f.key]].flat().includes(item))return item
          if(!item||typeof item.name!=='string'||!item.name||/[\\/:]/.test(item.name)||typeof item.base64!=='string'||!item.base64||item.base64.length>6e6)bad('请手动选择有效文件')
          const data=Buffer.from(item.base64,'base64')
          if(data.toString('base64')!==item.base64)bad('文件编码损坏')
          const file={id:randomUUID(),field:f.key,name:item.name,data}
          files.push(file)
          return file.id
        })
        if(f.datatype!=='files'&&ids.length!==1)bad('请只选择一个文件')
        values[f.key]=f.datatype==='files'?ids:ids[0]
      }
      event={op,values:checkValues(state.screen,values)}
    }else if(op==='action'){
      const row=state.screen.review?.findIndex(r=>q.token&&r.extras?.action===q.token)
      if(!(row>=0))bad('回看动作过期或不属于本问卷')
      event={op,row}
    }else if(op==='back'){
      if(!state.canBack)bad('当前不可回退')
      event={op}
    }else if(!start&&op!=='set_language')bad('未知操作')
    let next
    if(def.engine===da){
      const events=start?[]:event?[...state.events,event]:state.events
      const language=op==='set_language'||start?q.language:state.locale?.language
      return worker(start||tableEvent?'assemble':op,{events,language,definition:def.id,translations:def.translations},result=>{
        if(jobs.has('save:'+id))conflict()
        if(def.id==='parties'){
          let ids=table?.rows.map(r=>r.rowItemId)??state.rowIds??[]
          const removed=tableEvent?.kind==='delete'?event.index:event?.op==='action'?state.screen.review[event.row]?.remove:null
          result.deleted=state.deleted??[]
          if(removed!=null){
            result.deleted.push({...table.rows[removed],revision:basis})
            ids.splice(removed,1)
          }
          if(tableEvent?.indices)ids=event.indices.map(i=>ids[i])
          const count=result.screen.review.filter(r=>r.remove!=null).length
          result.rowIds=count?Array.from({length:count},(_,i)=>ids[i]??randomUUID()):ids
        }
        return snapshotSave({...result,events})
      })
    }
    next=finiteStep(def,state,event)
    if(state.source){
      next.source={...state.source}
      for(const k of Object.keys(next.source))if(next.answers[k]!==state.answers[k])delete next.source[k]
    }
    await again()
    if(jobs.has('save:'+id))conflict()
    return snapshotSave(next,files)
  }
  return {execute,close(){for(const job of jobs.values())job.controller?.abort()}}
}

export function mountQuestionnaires(ctx,comms,defineTool){
  const service=createInterviewService(comms)
  ctx.effect(()=>()=>service.close())
  for(const op of [...operations,'definitions','sessions','history','templates','start','answer','action','back','stop','download','file','source','migrate','suggest','accept','party','save','set_language','translation_export','translation_import','author','definitions/save']){
    comms.route('/interviews/'+(op==='start'?'sessions/start':op==='sessions'?'sessions/list':op==='download'?'sessions/download':op),
      ['definitions','sessions','history','templates'].includes(op)?'GET':'POST',
      (q,a,signal)=>service.execute(op,q,a,signal))
  }
  for(const op of ['definitions','start','answer','action','back','suggest']){
    ctx.tools.register(defineTool({
      name:'interview_'+op,
      description:op==='suggest'?'在本人已确认的表单上，凭两分钟一次令牌读取两份指定文书的字段候选及锚点，供建议，不得写入。':'本人案件要素问卷 '+op+'。只使用有效会话及当前 revision，不能替用户上传、写入主体或另存文书。',
      parameters:{caseId:{type:'string',required:true},definition:{type:'string'},sessionId:{type:'string'},
        expectedRevision:{type:'integer'},values:{type:'string',description:'当前题 JSON 对象'},token:{type:'string'}},
      async execute(args,exec){
        return comms.access.asActor(exec.signal,actor=>service.execute(op,{...args,
          values:args.values?JSON.parse(args.values):undefined,requestId:randomUUID()},actor,exec.signal,true))
      }
    }))
  }
}

