import {sourceDigest} from './evidence-integrity.js'
import {createHash} from 'node:crypto'
import {reject} from './communication.js'
import {EVIDENCE_GAP_TEMPLATES as templates,EVIDENCE_GAP_STATUSES as statuses} from './lib/shared.js'
import {runImmediate} from './lib/materials/tx.js'

const version='gap-1'
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const valid=(value,max=200)=>typeof value==='string'&&value.trim()&&value.length<=max
const changed=()=>reject('gap_source_changed','原件、页文本或核对条件已变化，请重新分析',409)
const maxPages=2000

function options(q){
  if(!Array.isArray(q.fids)||!q.fids.length||q.fids.some(id=>!valid(id)))reject('gap_scope','请明确选择本案材料')
  const days=q.days??60,template=q.template??'经济纠纷'
  if(!Number.isInteger(days)||days<1||days>36500||typeof template!=='string'||!Object.hasOwn(templates,template))reject('gap_options','请核对时距天数与模板')
  const rows=q.checklist??templates[template].map(label=>({label}))
  if(!Array.isArray(rows)||rows.length>100||rows.some(r=>!valid(r?.label,80)||r.status&&!statuses.includes(r.status)))reject('gap_checklist','核对项或状态无效')
  const checklist=rows.map(r=>({label:r.label.trim(),status:r.status||''}))
  if(new Set(checklist.map(r=>r.label)).size!==rows.length)reject('gap_checklist','核对项不能重复')
  return {fids:[...new Set(q.fids)].sort(),days,template,checklist,batched:q.batched===true}
}

function scanGapPages(scope,pages,signal){
  const types=new Map(),dates=new Map(),money=new Map(),negative=[],objective=[]
  const labels=new Set(['询问笔录','银行流水','合同','电子数据','审计报告','鉴定意见',...scope.checklist.map(r=>r.label)])
  for(let start=0;start<pages.length;start+=maxPages){
    signal?.throwIfAborted()
    for(const {fid,name,page,text,status} of pages.slice(start,start+maxPages)){
      const ref={fid,page},content=status==='ok'?text:''
      for(const label of labels){
        const words=label==='询问笔录'?['询问笔录','讯问笔录','笔录']:[label]
        if(!words.some(w=>name.includes(w)||content.includes(w)))continue
        if(!types.has(label))types.set(label,[])
        types.get(label).push(ref)
        if(['银行流水','电子数据','审计报告','鉴定意见'].includes(label))objective.push(ref)
      }
      if(/否认|不承认|未收到|没有|不知道|不清楚|并未/.test(content))negative.push(ref)
      for(const [,y,m,d] of content.matchAll(/(?<!\d)(\d{4})[-./年](\d{1,2})(?:(?:[-./月])(\d{1,2})日?|月?)(?!\d)/gu)){
        const last=new Date(Date.UTC(+y,+m,0)).getUTCDate()
        if(+y<1000||+m<1||+m>12||d&&(+d<1||+d>last))continue
        const label=y+'-'+m.padStart(2,'0')+(d?'-'+d.padStart(2,'0'):'')
        if(!dates.has(label))dates.set(label,{label,first:Date.UTC(+y,m-1,d?+d:1),last:Date.UTC(+y,m-1,d?+d:last),refs:[]})
        dates.get(label).refs.push(ref)
      }
      // 仅显式单号紧邻的金额可以配对。单位展开后按分作十进制定点比较。
      for(const hit of content.matchAll(/(?<![\d.,，+-])([+-]?(?:\d{1,3}(?:[,，]\d{3}){1,5}|\d{1,16}))(?:\.(\d{1,6}))?\s*(万?)元/gu)){
        const [,whole,fraction='',wan]=hit,n=wan?6:2
        if(fraction.length>n)continue
        const cents=BigInt(whole.replace(/[,，]/g,'')+fraction.padEnd(n,'0'))
        const prefix=content.slice(Math.max(0,hit.index-80),hit.index)
        const key=prefix.match(/(交易号|流水号|陈述编号|交易编号)[:：\s]*([a-zA-Z0-9_-]{1,48})[，,：:\s]+(?:金额[:：\s]*)?(?:人民币|￥|¥)?\s*$/u)
        const id=key?key[1]+' '+key[2]:''
        if(!money.has(id))money.set(id,[])
        money.get(id).push({...ref,cents,quote:hit[0]})
      }
    }
  }
  return {types,dates,money,negative,objective}
}

function detect(caseId,scope,pages,signal){
  const candidates=[]
  const {types,dates,money,negative,objective}=scanGapPages(scope,pages,signal)
  const emit=(rule,key,strength,description,suggestion,refs,more={})=>
    candidates.push({candidateId:digest([caseId,version,rule,key]),rule,strength,description,suggestion,refs,...more})
  for(const {label,status} of scope.checklist){
    const refs=types.get(label)||[]
    if(status==='已核对'||(!status&&refs.length))continue
    const missing=status||'缺材料'
    emit('checklist',label,'模板提示',label+' · '+missing,'核对材料名称、收件状态及证明目的；未命中关键词不能认定材料不存在。',refs,{missing})
  }
  for(const label of ['询问笔录','银行流水','合同']){
    const refs=types.get(label)||[]
    if(new Set(refs.map(r=>r.fid)).size===1)emit('single',label,'材料计数',label+'仅命中一份材料','核对是否有其他独立来源可印证。',refs,{documentCount:1})
  }
  if(negative.length)emit('coverage','denial','关键词提示','否认或不确定表述 · '+(objective.length?'有客观记录线索，关联未核验':'未见客观记录关键词'),'检查相应交易、通信或鉴定原件是否覆盖具体陈述。',negative,{possibleSupport:objective})
  let prev
  for(const date of [...dates.values()].sort((a,b)=>a.first-b.first)){
    const days=prev&&(date.first-prev.last)/86400000
    if(days>scope.days)emit('interval',[prev.label,date.label],'时间提示',prev.label+' 至 '+date.label+' 至少相隔 '+days+' 天','按原日期精度核对期间是否有遗漏。',[...prev.refs,...date.refs],{days})
    if(!prev||date.last>=prev.last)prev=date
  }
  const all=[...money.values()].flat(),refs=rows=>rows.map(({fid,page,quote})=>({fid,page,quote}))
  for(const [id,rows] of money){
    if(!id)continue
    const values=[...new Set(rows.map(r=>r.cents))]
    if(values.length<2)continue
    let min=values[0],max=min
    for(const value of values){if(value<min)min=value;if(value>max)max=value}
    emit('amount',id,'同号数值比较',id+' 金额最大差 '+(max-min)+' 分','核对同号是否确属同一笔、同一口径。',refs(rows),{differenceMinor:String(max-min)})
  }
  if((money.size>1||money.has(''))&&new Set(all.map(r=>r.cents)).size>1)
    emit('cooccurrence','unaligned','弱提示','不同金额共现，交易未对齐','请先核对交易或陈述编号，不据此认定金额矛盾。',refs(all))
  return candidates
}

const getRun=(db,caseId,id)=>db.prepare('SELECT * FROM evidence_gap_runs WHERE case_id=? AND id=?').get(caseId,id)

function assertOpen(db,caseId,read){
  const current=db.prepare('SELECT case_status FROM cases WHERE id=?').get(caseId)
  if(!current)reject('case_missing','案件不存在',404)
  if(!read&&['closed','archived'].includes(current.case_status))reject('case_closed','本案只读',409)
}

async function verifySources(s,caseId,fids,actor,signal,read,tolerateMissing=false){
  const values=new Map()
  for(const fid of new Set(fids)){
    signal?.throwIfAborted()
    const file=s.evidenceStore.get(fid)
    if(!file||file.caseId!==caseId){
      if(tolerateMissing)continue
      reject('gap_material_unavailable','找不到本案材料',404)
    }
    try{
      const actual=await sourceDigest(s.evPaths,file,signal)
      if(actual===file.sha256)values.set(fid,actual)
      else if(!tolerateMissing)changed()
    }catch(e){
      if(!tolerateMissing||!['source_missing','evidence_missing'].includes(e.code))throw e
    }
  }
  await s.comms.recheck(actor,caseId,read?'view':'edit',signal)
  assertOpen(s.db,caseId,read)
  for(const fid of values.keys()){
    const now=s.evidenceStore.get(fid)
    if(now?.caseId!==caseId||now.sha256!==values.get(fid)){
      if(!tolerateMissing)changed()
      values.delete(fid)
    }
  }
  return values
}

function buildSnapshot(s,caseId,scope,signal){
  const pages=[],sources=[],unknown=[],unread=[]
  for(const fid of scope.fids){
    signal?.throwIfAborted()
    const file=s.evidenceStore.get(fid)
    if(!file||file.caseId!==caseId)reject('gap_material_unavailable','找不到本案材料',404)
    const rows=s.sourcePages(s.evidenceStore,s.evPaths,file),marks=[]
    for(const row of rows){
      const {page,revision=0,text=''}=row,status=row.status||(text.trim()?'ok':'blank')
      if(row.totalPages===null)unknown.push(fid)
      if(status!=='ok')unread.push({fid,page,status})
      pages.push({fid,name:file.name,page,revision,text,status})
      marks.push([page,revision,status,digest(text)])
    }
    sources.push({fid,name:file.name,sha256:file.sha256,pages:marks.length,revisions:marks.map(r=>r[1]),revision:digest(marks)})
  }
  if(pages.length>maxPages&&!scope.batched)reject('gap_pages_exceeded','共 '+pages.length+' 个页记录，超过 2000 页。请点“分批分析”合并全局计数。',422)
  const token=digest([caseId,version,scope.fids,scope.days,scope.template,scope.checklist,sources,unknown])
  return {token,pages,sources,unknown,unread}
}

function projectRun(s,row,signal){
  const data=JSON.parse(row.payload_json)
  let stale=true
  try{stale=data.token!==buildSnapshot(s,row.case_id,data.scope,signal).token}
  catch(e){if(e.code!=='gap_material_unavailable'&&e.code!=='gap_pages_exceeded')throw e}
  return {...data,id:row.id,createdAt:row.created_at,stale,rulesVersion:row.rules_version}
}

function previewGapAnalysis(s,q,signal){
  const {caseId}=q,scope=options(q)
  const {token,pages,sources,unknown,unread}=buildSnapshot(s,caseId,scope,signal)
  if(q.token&&q.token!==token)changed()
  const batches=Math.ceil(pages.length/maxPages)
  const coverage={pageRecords:pages.length,pageCount:unknown.length?null:pages.length,unknown,unread,batches}
  if(q.part!==undefined){
    if(!scope.batched||!Number.isInteger(q.part)||q.part<1||q.part>batches)reject('gap_batch','分批序号无效')
    const part=pages.slice((q.part-1)*maxPages,q.part*maxPages)
    return {token,batches,part:q.part,records:part.length,readPages:part.filter(p=>p.status==='ok').length}
  }
  return {caseId,scope,token,sources,coverage,candidates:detect(caseId,scope,pages,signal),rulesVersion:version,semanticEntailmentChecked:false,lawyerReviewRequired:true}
}

function saveGapAnalysis(s,q,signal){
  const data=previewGapAnalysis(s,{...q,part:undefined},signal)
  if(q.token!==data.token)changed()
  const ids=q.candidateIds
  if(!Array.isArray(ids)||!ids.length||ids.some(id=>!data.candidates.some(c=>c.candidateId===id)))reject('gap_candidates','请明确选定当前候选')
  const id=data.token,saved=getRun(s.db,q.caseId,id)
  const old=saved?JSON.parse(saved.payload_json).candidates:[]
  const added=data.candidates.filter(c=>ids.includes(c.candidateId)&&!old.some(o=>o.candidateId===c.candidateId))
  data.candidates=old.concat(added.map(c=>({...c,status:'待复核',revision:1,history:[]})))
  if(added.length)s.db.prepare("INSERT INTO evidence_gap_runs VALUES(?,?,?,?,'saved',?,?) ON CONFLICT(id) DO UPDATE SET payload_json=excluded.payload_json")
    .run(id,q.caseId,id,version,JSON.stringify(data),Date.now())
  return {id,inserted:added.length,duplicates:new Set(ids).size-added.length}
}

function updateCandidate(s,q,actor,signal,task){
  const {caseId,id,candidateId,action}=q
  const row=getRun(s.db,caseId,id)
  if(!row)reject('gap_not_found','本案未保存该分析',404)
  const data=projectRun(s,row,signal)
  if(data.stale)changed()
  const c=data.candidates.find(c=>c.candidateId===candidateId)
  if(!c)reject('gap_not_found','未找到本案候选',404)
  if(action==='task'&&c.taskId)return {nodeId:c.nodeId,taskId:c.taskId}
  if(!task&&q.expectedRevision!==c.revision)reject('gap_conflict','候选已更新，请刷新',409)
  if(action==='task'){
    if(q.confirm!==true)reject('gap_confirm','请确认建立本案补证节点与待办')
    if(!c.nodeId){
      c.nodeId=s.cases.addStage({caseId,name:'补证核对 · '+c.description}).id
      s.db.prepare('UPDATE cases SET revision=revision+1,updated_at=? WHERE id=?').run(Date.now(),caseId)
    }else if(!s.cases.listStages(caseId).some(st=>st.id===c.nodeId))reject('gap_node_missing','本案节点已移除',409)
    if(task)c.taskId=task.id
  }else{
    if(!['待复核','待补证','已核销','不适用'].includes(q.status)||!['回答','法院认定','律师判断'].includes(q.kind)||!valid(q.note,2000))reject('gap_disposition','请填写处置状态、意见类别和依据')
    c.status=q.status
  }
  c.history.push({at:Date.now(),actor:actor.principalId,action,...(action==='task'?{nodeId:c.nodeId,taskId:c.taskId}:{status:c.status,kind:q.kind,note:q.note})})
  c.revision++
  s.db.prepare('UPDATE evidence_gap_runs SET payload_json=? WHERE id=? AND case_id=?').run(JSON.stringify(data),id,caseId)
  return {nodeId:c.nodeId,taskId:c.taskId,revision:c.revision}
}

async function handleGapRoute(s,op,q,actor,signal){
  const read=op==='preview',caseId=q?.caseId
  if(!valid(caseId))reject('gap_scope','请指定案件')
  await s.comms.access.must(caseId,read?'view':'edit')
  assertOpen(s.db,caseId,read)
  signal?.throwIfAborted()
  if(read){
    if(q.action==='list'){
      const rows=s.db.prepare('SELECT * FROM evidence_gap_runs WHERE case_id=? ORDER BY created_at DESC').all(caseId)
      const checked=await verifySources(s,caseId,rows.flatMap(r=>JSON.parse(r.payload_json).scope.fids),actor,signal,true,true)
      return {runs:rows.map(row=>{
        const result=projectRun(s,getRun(s.db,caseId,row.id),signal)
        if(result.sources.some(src=>checked.get(src.fid)!==src.sha256))result.stale=true
        return result
      })}
    }
    await verifySources(s,caseId,options(q).fids,actor,signal,true)
    return previewGapAnalysis(s,q,signal)
  }
  if(!q.action||q.action==='save'){
    await verifySources(s,caseId,options(q).fids,actor,signal,false)
    return runImmediate(s.db,()=>saveGapAnalysis(s,q,signal))
  }
  if(!['dispose','task'].includes(q.action)||!valid(q.id)||!valid(q.candidateId))reject('gap_action','未知操作或未选候选')
  const saved=getRun(s.db,caseId,q.id)
  if(!saved)reject('gap_not_found','本案未保存该分析',404)
  const {scope}=JSON.parse(saved.payload_json)
  await verifySources(s,caseId,scope.fids,actor,signal,false)
  const result=runImmediate(s.db,()=>updateCandidate(s,q,actor,signal))
  if(q.action!=='task'||result.taskId)return result
  let response
  try{response=await s.comms.internal('cases/workbench/node-task',{caseId,nodeId:result.nodeId})}
  catch(error){
    signal?.throwIfAborted()
    await s.comms.recheck(actor,caseId,'edit',signal)
    reject('gap_task_pending','同案节点已存，待办未确认，请刷新后重试同一节点。'+error.message,502)
  }
  await verifySources(s,caseId,scope.fids,actor,signal,false)
  const task=response.task
  if(!valid(task?.id)||task.caseId!==caseId||task.origin?.kind!=='case-node'||task.origin.id!==result.nodeId||task.origin.action!=='execute')reject('gap_task_invalid','待办缺少同案同节点回执，请刷新重试',502)
  return {...runImmediate(s.db,()=>updateCandidate(s,q,actor,signal,task)),partial:response.partial}
}

export function mountEvidenceGaps(ctx,{comms,evidenceStore,evPaths,sourcePages}){
  const {db,cases}=comms
  db.exec('CREATE TABLE IF NOT EXISTS evidence_gap_runs(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,batch_key TEXT NOT NULL,rules_version TEXT NOT NULL,status TEXT NOT NULL,payload_json TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(case_id,batch_key))')
  const s={db,cases,comms,evidenceStore,evPaths,sourcePages}
  for(const op of ['preview','save'])comms.route('/evidence-gaps/'+op,'POST',(q,actor,signal)=>handleGapRoute(s,op,q,actor,signal))
}
