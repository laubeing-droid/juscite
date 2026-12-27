import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'

const bad=message=>reject('invalid_questionnaire',message)
const conflict=()=>reject('revision_conflict','问卷或样本已变化，请重新载入',409)
const validText=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\u0000-\u001f]/.test(value)

export const operations=['table/edit','table/delete','table/reorder','table/export',
  'ml/groups','ml/samples','ml/confirm','ml/train','ml/predict','ml/export']

export function tableRows(state,id,revision){
  if(state.screen?.kind!=='review'||!state.screen.review.some(row=>row.remove!=null))return
  const rows=state.screen.review.filter(row=>row.remove!=null).map(({remove:i})=>({
    rowItemId:state.rowIds?.[i]??id+':'+revision+':'+i,
    name:state.answers['parties['+i+'].name.text'],address:state.answers['parties['+i+'].address.address']
  }))
  return {listPath:'parties',rows,deleted:state.deleted??[]}
}

export function tableChange(op,q,table){
  if(!table||q.listPath!==table.listPath)bad('请在本会话当事人核对页操作')
  const ids=table.rows.map(row=>row.rowItemId), kind=op.slice(6)
  if(kind==='reorder'){
    if(!Array.isArray(q.order)||q.order.length!==ids.length||new Set(q.order).size!==ids.length||
       q.order.some(id=>!ids.includes(id)))bad('请提交全部原行的一一对应顺序')
    return {op:'table',kind,indices:q.order.map(id=>ids.indexOf(id))}
  }
  const index=ids.indexOf(q.rowItemId)
  if(index<0)bad('当事人行不属于此列表')
  if(kind==='delete'){if(q.confirm!==true)bad('请明确确认删除');return {op:'table',kind,index}}
  if(!validText(q.name,120)||!validText(q.address,1000))bad('姓名及地址必填，限 120 和 1000 字')
  return {op:'table',kind,index,name:q.name,address:q.address}
}

function sample(input,label,algorithm){
  if(!(validText(label,120)||Number.isSafeInteger(label)||typeof label==='boolean'))bad('请使用非空文本、整数或布尔标签')
  if(algorithm==='rf'){
    const fields=(row,nested)=>row&&typeof row==='object'&&!Array.isArray(row)&&
      Object.keys(row).length>0&&Object.keys(row).length<=64&&Object.entries(row).every(([k,v])=>
        validText(k,64)&&!/(?:password|secret|token|api[_-]?key|cookie|pickle|^_|prototype|constructor)/i.test(k)&&
        (validText(v,256)||Number.isFinite(v)||typeof v==='boolean'||(!nested&&fields(v,true))))
    if(!fields(input,false))bad('随机森林请使用不含内部字段、凭据的非空对象')
  }else if(typeof input!=='string'||!input.trim()||input.length>4096)bad('样本请输入 1 至 4096 字')
  return {input,label}
}

function handleSamples(q,data,state,algorithm,view,save){
  if(q.train!==true)return {...view(),stored:false}
  if(q.json!==undefined){
    let obj
    try{obj=JSON.parse(q.json)}catch{bad('样本 JSON 损坏，原组保留')}
    if(!obj||obj.algorithm!==algorithm||!Array.isArray(obj.samples)||!obj.samples.length||obj.samples.length>512||q.replace!==true)bad('请核对算法并确认替换 1 至 512 条样本')
    data.samples=obj.samples.map(x=>({id:randomUUID(),...sample(x?.input,x?.label,algorithm),confirmed:false}))
  }else{
    if(data.samples.length>=512)bad('每组最多 512 个样本')
    data.samples.push({id:randomUUID(),...sample(q.answerKey?state.answers[q.answerKey]:q.input,q.label,algorithm),confirmed:false})
  }
  if(JSON.stringify(data.samples).length>600000)bad('请精简样本后再导入')
  data.trainingRevision++
  return save()
}

function handleConfirm(q,data,proposed,{id,basis,version,algorithm},save){
  if(q.confirm!==true)bad('请明确确认本次操作')
  if(q.token){
    const candidate=proposed.get(q.token)
    if(!candidate||candidate.id!==id||candidate.basis!==basis||candidate.version!==version||
      candidate.algorithm!==algorithm||candidate.until<Date.now())conflict()
    proposed.delete(q.token)
    return {key:candidate.key,value:candidate.value}
  }
  const samples=q.all===true?data.samples:data.samples.filter(s=>s.id===q.sampleId)
  if(!samples.length)bad('请选定样本')
  if(q.remove===true&&q.all!==true)data.samples=data.samples.filter(s=>s.id!==q.sampleId)
  else for(const s of samples){
    if(q.label!==undefined&&!q.all)s.label=sample(s.input,q.label,algorithm).label
    s.confirmed=true
  }
  data.trainingRevision++
  return save()
}

function handleTrainOrPredict(op,q,data,proposed,{id,state,basis,version,algorithm,worker},current,save){
  const train=op==='ml/train', chosen=train?data.samples.filter(s=>s.confirmed):data.trained?.samples
  if(!chosen?.length){
    if(!train)return {prediction:null,probability:null,topk:[],message:'暂无已训版本，请先确认样本并训练'}
    bad('请先选入并确认样本')
  }
  if(train&&q.confirm!==true)bad('请明确确认训练')
  const payload={algorithm,samples:chosen,...(train?{}:{input:sample(q.input,0,algorithm).input})}
  return worker('classify',payload,result=>{
    current()
    if(train){
      const {count,seed,holdout}=result
      data.trained={revision:data.trainingRevision,samples:chosen,meta:{count,seed,holdout,revision:data.trainingRevision}}
      return save()
    }
    result.revision=data.trained.revision
    const f=state.screen.fields.find(f=>f.key===q.key)
    if(f&&['text','area','boolean','integer','radio','dropdown','threestate'].includes(f.datatype)&&result.prediction!=null){
      for(const [token,p] of proposed)if(p.until<Date.now()||p.id===id)proposed.delete(token)
      result.token=randomUUID()
      proposed.set(result.token,{id,basis,version,algorithm,key:f.key,value:result.prediction,until:Date.now()+120000})
    }
    return result
  })
}

function runClassify(db,proposed,{op,q,id,state,basis,worker}){
  const algorithm=q.algorithm
  if(!['knn','svm','rf'].includes(algorithm))bad('请选择分类方式')
  const read=()=>db.prepare('SELECT version,data FROM case_question_learning WHERE session=? AND algorithm=?').get(id,algorithm)
  const row=read(), data=row?JSON.parse(row.data):{samples:[],trainingRevision:0}, version=row?.version??0
  if(q.groupId!==undefined&&q.groupId!==data.groupId)reject('not_found','此问卷无对应训练组',404)
  const current=()=>{if((read()?.version??0)!==version||db.prepare('SELECT revision FROM case_questionnaires WHERE id=?').get(id)?.revision!==basis)conflict()}
  const view=()=>({algorithm,groupId:data.groupId,version:data.version??version,samples:data.samples,trainingRevision:data.trainingRevision,
    trained:data.trained?.meta,needsTraining:data.trainingRevision!==data.trained?.revision})
  if(op==='ml/groups')return view()
  if(version!==q.version||(version&&q.groupId!==data.groupId))conflict()
  const save=()=>{
    current(); data.groupId??=randomUUID(); data.version=version+1
    const body=JSON.stringify(data)
    if(body.length>1500000)bad('样本过大，请缩减')
    if(!db.prepare('INSERT INTO case_question_learning VALUES(?,?,?,?) ON CONFLICT(session,algorithm) DO UPDATE SET version=excluded.version,data=excluded.data WHERE version=?').run(id,algorithm,data.version,body,version).changes)conflict()
    return view()
  }
  if(op==='ml/export')return {filename:algorithm+'-samples.json',contentType:'application/json',text:JSON.stringify({algorithm,samples:data.samples.map(({input,label})=>({input,label}))},null,2)}
  if(op==='ml/samples')return handleSamples(q,data,state,algorithm,view,save)
  if(op==='ml/confirm')return handleConfirm(q,data,proposed,{id,basis,version,algorithm},save)
  return handleTrainOrPredict(op,q,data,proposed,{id,state,basis,version,algorithm,worker},current,save)
}

export function learning(db){
  db.exec('CREATE TABLE IF NOT EXISTS case_question_learning(session TEXT, algorithm TEXT,version INTEGER,data TEXT,PRIMARY KEY(session,algorithm))')
  const proposed=new Map()
  return args=>runClassify(db,proposed,args)
}
