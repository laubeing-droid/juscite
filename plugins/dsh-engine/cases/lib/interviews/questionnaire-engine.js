import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import {join,isAbsolute,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {reject} from '../../communication.js'
import {validate,types,media} from '../../question-types.js'

export const da='docassemble-1.10.18', finite='definition-v1'
export const builtin=[
  {id:'basic',title:'案件基本信息',engine:finite,version:1,fields:[
    {key:'name',label:'当事人姓名或单位全称',datatype:'text',required:true,maxlength:120},
    {key:'address',label:'地址（中国）',datatype:'text',required:true},
    {key:'income',label:'收入（元）',datatype:'currency',step:'0.01',min:'0'},
    {key:'file',label:'补充材料',datatype:'files'}]},
  ...[['facts','收入与费用'],['parties','多位当事人登记'],['declaration','情况申报']]
    .map(([id,title])=>({id,title,engine:da,version:1}))]

export const unavailable=()=>reject('engine_unavailable','docassemble 离线组件缺失或校验失败，仍可使用有限问卷',503)
export const bad=message=>reject('invalid_questionnaire',message)
export const conflict=()=>reject('revision_conflict','版本已变化，请重新打开问卷',409)
export const missing=()=>reject('not_found','无权打开或版本不存在',404)
export const isObject=v=>v&&typeof v==='object'&&!Array.isArray(v)
export const visible=(f,answers)=>!f.when||answers[f.when.key]===f.when.equals

export function runtime(){
  if(process.env.JUSCITE_INTERVIEW_RUNTIME)return process.env.JUSCITE_INTERVIEW_RUNTIME
  const office=process.env.JUSCITE_OFFICE_PYTHON
  const parent=office&&isAbsolute(office)?dirname(dirname(dirname(office))):process.resourcesPath
  return parent?join(parent,'interview-runtime'):null
}

export function available(){
  const root=runtime()
  if(!root)return false
  return ['available.json','python.exe','upstream/docassemble/base/parse.py','site/docassemble_mako'].every(f=>existsSync(join(root,f)))
}

export function fromTemplate(t){
  const keys=[...new Set([...t.placeholders,...Object.keys(t.field_schema)])]
  if(!keys.length||keys.length>80)bad('仅支持 1 至 80 个字段')
  const fields=keys.map(key=>{
    if(!/^[\p{L}_][\p{L}\p{N}_\-（）]{0,79}$/u.test(key)||Object.hasOwn(Object.prototype,key)||['prototype','__proto__'].includes(key))bad('模板字段名无效')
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
      if(!/^-?\d{1,22}(?:\.\d{1,12})?$/.test(String(item[k]))&&!(['date','datetime'].includes(datatype)&&/^\d{4}-\d\d-\d\d$/.test(item[k])))bad('字段约束无效')
      f[k]=String(item[k])
    }
    if(item.when){if(!keys.slice(0,keys.indexOf(key)).includes(item.when.key))bad('显示条件只能引用前序字段');f.when={key:item.when.key,equals:item.when.equals}}
    return f
  })
  return {engine:finite,id:'case_form:'+t.id,title:t.name,version:t.revision,fields}
}

export function finiteStep(def,state,event){
  const fields=def.fields, answers={...state.answers}, stack=[...(state.stack||[])]
  let index=state.index??0, complete=false
  if(event?.op==='back'){if(!stack.length)bad('当前不可回退');index=stack.pop()}
  else if(event){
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
      review:fields.map(f=>({label:f.label,value:answers[f.key],edit:!complete&&visible(f,answers),reason:!visible(f,answers)?'条件不满足，未显示':answers[f.key]==null?'未填':''}))}
  return {screen,answers,index,canBack:stack.length>0,stack}
}

export function checkValues(screen,values){
  if(!isObject(values)||Object.keys(values).some(key=>!screen.fields.some(f=>f.key===key)))bad('只接受当前题目字段')
  try{return Object.fromEntries(screen.fields.map(f=>[f.key,validate(f,values[f.key])]))}
  catch(e){bad(e.message)}
}

export function invoke(root,request,signal,hooks){
  const author=hooks!==undefined&&request.op!=='classify'
  return new Promise((resolve,fail)=>{
    const worker=fileURLToPath(new URL('../../interview-worker.py',import.meta.url))
    const child=spawn(join(root,'python.exe'),['-I','-B','-X','utf8',worker,request.op==='classify'?'--questionnaire-ml':author?'--author':'--questionnaire'],
      {windowsHide:true,stdio:['pipe','pipe','pipe'],signal,timeout:hooks!==undefined?150000:45000})
    let output='',error
    child.stdout.setEncoding('utf8'); child.stderr.resume()
    child.on('error',e=>{error=e}); child.stdin.on('error',e=>{error=e})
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

export function authorWorker(op,payload,signal,hooks={}){
  if(!available())unavailable()
  return invoke(runtime(),{op,payload,id:randomUUID()},signal,hooks)
}

export function collectMediaUploads(screen,answers,values,files){
  for(const f of screen.fields.filter(f=>media(f.datatype))){
    if(!values[f.key])continue
    const selected=[values[f.key]].flat()
    if(selected.length>8)bad('最多选择八个文件')
    const ids=selected.map(item=>{
      if(typeof item==='string'&&[answers[f.key]].flat().includes(item))return item
      if(!item||typeof item.name!=='string'||!item.name||/[\\/:]/.test(item.name)||typeof item.base64!=='string'||!item.base64||item.base64.length>6e6)bad('请手动选择有效文件')
      const data=Buffer.from(item.base64,'base64')
      if(data.toString('base64')!==item.base64)bad('文件编码损坏')
      const file={id:randomUUID(),field:f.key,name:item.name,data}
      files.push(file); return file.id
    })
    if(f.datatype!=='files'&&ids.length!==1)bad('请只选择一个文件')
    values[f.key]=f.datatype==='files'?ids:ids[0]
  }
}

export async function handleSuggestOrAccept(s,ctx){
  const {db,comms,grants}=s, {op,tool,owner,id,basis,def,state,revision,again,snapshotSave}=ctx
  let {q}=ctx
  if(tool){
    const grant=grants.get(q.token)
    if(!grant||grant.id!==id||grant.owner!==owner||grant.revision!==basis||grant.until<Date.now())missing()
    grants.delete(q.token); q={...q,documents:grant.documents}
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
      try{const value=validate(f,match[2].trim());if(String(value).length<=512&&candidates.length<160)candidates.push({key:f.key,value,documentId:doc.id,revision:doc.revision,line:line+1})}catch{continue}
    }
  }
  await again()
  if(op==='suggest'){
    if(db.prepare('SELECT revision FROM case_questionnaires WHERE id=?').get(id)?.revision!==basis)conflict()
    let token
    if(!tool&&q.shareCandidates===true){
      for(const [key,g] of grants)if(g.until<Date.now()||g.id===id)grants.delete(key)
      token=randomUUID(); grants.set(token,{id,owner,caseId:q.caseId,revision:basis,until:Date.now()+120000,documents:q.documents.map(({id,revision})=>({id,revision}))})
    }
    return {candidates,token,method:'local-explicit-label'}
  }
  const choice=candidates.find(c=>c.key===q.key&&c.documentId===q.documentId&&c.line===q.line)
  if(!choice||q.confirm!==true||choice.key!==state.screen.fields[0]?.key)bad('请核对当前字段来源后逐项确认')
  state.source={...state.source,[q.key]:{...choice,basisRevision:revision}}
  return snapshotSave({...finiteStep(def,state,{op:'answer',values:{[choice.key]:choice.value}}),source:state.source})
}
