/** Case-owned manual parcel facts; tasks and evidence keep their original owners. */
import {randomUUID} from 'node:crypto'
import {NamedApiError} from './index.js'
import {requireCalendarDate} from './workbench.js'
import {businessRequest} from './leads.js'
const invalid=message=>new NamedApiError('invalid_request',message,400)
const statuses={preparing:'待寄送',in_transit:'已寄出/跟进中',delivered:'已签收',exception:'异常待处理',cancelled:'已撤销'}
const fields=['title','case_id','direction','carrier','tracking_no','sender','recipient','material_note','sent_on','received_on','status','note']
const normalize=value=>value.normalize('NFKC').replace(/\s+/g,'').toUpperCase()
export function mountCouriers(ctx,{cases},evidenceStore){
 const db=cases.db,requests=new Set(),controllers=new Set();let closing=false
 db.exec(`CREATE TABLE IF NOT EXISTS case_couriers(id TEXT PRIMARY KEY,title TEXT NOT NULL,case_id TEXT NOT NULL,direction TEXT NOT NULL,carrier TEXT NOT NULL,carrier_key TEXT NOT NULL,tracking_no TEXT NOT NULL,tracking_key TEXT NOT NULL,sender TEXT NOT NULL,recipient TEXT NOT NULL,material_note TEXT NOT NULL,material_ids_json TEXT NOT NULL,sent_on TEXT NOT NULL,received_on TEXT NOT NULL,status TEXT NOT NULL,note TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0,node_id TEXT NOT NULL DEFAULT '',task_id TEXT NOT NULL DEFAULT '',task_error TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS case_courier_tracking ON case_couriers(carrier_key,tracking_key) WHERE tracking_key<>'';
 CREATE TABLE IF NOT EXISTS case_courier_events(id TEXT PRIMARY KEY,courier_id TEXT NOT NULL,kind TEXT NOT NULL,event_on TEXT NOT NULL,detail_json TEXT NOT NULL,created_at INTEGER NOT NULL)`)
 const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}}
 const get=id=>{const row=db.prepare('SELECT * FROM case_couriers WHERE id=?').get(String(id??''));if(!row)throw new NamedApiError('not_found','寄收记录不存在',404);return row}
 const dto=row=>{const {material_ids_json,carrier_key,tracking_key,...value}=row;return{...value,archived:!!row.archived,material_ids:JSON.parse(material_ids_json),source:'manual',verification:'UNVERIFIED',verification_note:'人工登记，尚无实时物流核验源'}}
 const revision=(row,expected)=>{if(!Number.isSafeInteger(expected)||expected<1)throw invalid('修改须携带expectedRevision');if(row.revision!==expected)throw new NamedApiError('revision_conflict','寄收记录已被修改，请刷新核对',409)}
 const event=(id,kind,eventOn,detail)=>db.prepare('INSERT INTO case_courier_events VALUES(?,?,?,?,?,?)').run('courierevent_'+randomUUID(),id,kind,eventOn,JSON.stringify(detail),Date.now())
 const materials=row=>JSON.parse(row.material_ids_json).map(id=>{const value=evidenceStore.get(id);return value?.caseId===row.case_id?{id,name:value.name,fileName:value.fileName,bytes:value.size,caseId:value.caseId,available:true}:{id,available:false,reason:'关联材料已移除或不再属于本案，未伪造定位'}})
 const detail=(id,caseId)=>{const row=get(id);if(caseId!==null&&caseId!==undefined&&row.case_id!==caseId)throw new NamedApiError('not_found','记录不属于当前案件',404);return{record:dto(row),case:cases.get(row.case_id)||null,materials:materials(row),events:db.prepare('SELECT * FROM case_courier_events WHERE courier_id=? ORDER BY created_at,rowid').all(id).map(({detail_json,...value})=>({...value,detail:JSON.parse(detail_json)})),node:row.node_id?cases.listStages(row.case_id).find(node=>node.id===row.node_id)||null:null}}
 const validate=input=>{
  const value={};for(const key of fields){if(input[key]!==undefined&&typeof input[key]!=='string')throw invalid(key+'须为文本');value[key]=(input[key]||'').trim()}
  if(!value.title||!value.case_id||!cases.get(value.case_id)||!value.carrier)throw invalid('请填写寄收主题、真实案件与承运人')
  if(!['outbound','inbound'].includes(value.direction)||!Object.hasOwn(statuses,value.status))throw invalid('寄收方向或状态无效')
  if(input.source!==undefined&&input.source!=='manual'||input.verification!==undefined&&input.verification!=='UNVERIFIED')throw invalid('当前只有人工登记源，不能声明已外部核验')
  for(const key of ['sent_on','received_on'])if(value[key])requireCalendarDate(value[key],key==='sent_on'?'寄出日期':'签收日期')
  if(value.sent_on&&value.received_on&&value.received_on<value.sent_on)throw invalid('签收日期不能早于寄出日期')
  if(value.status==='delivered'&&!value.received_on)throw invalid('已签收请填写明确签收日期')
  if(!Array.isArray(input.material_ids)||input.material_ids.some(id=>typeof id!=='string'))throw invalid('材料须为本案实际证据ID列表')
  const ids=[...new Set(input.material_ids)];for(const id of ids)if(evidenceStore.get(id)?.caseId!==value.case_id)throw invalid('所选材料不存在或不属于关联案件')
  return{...value,carrier_key:normalize(value.carrier),tracking_key:normalize(value.tracking_no),material_ids_json:JSON.stringify(ids)}
 }
 const save=input=>{
  const before=input.id?get(input.id):null,value=validate(input),id=before?.id||'courier_'+randomUUID(),now=Date.now()
  if(before){revision(before,input.expectedRevision);if(typeof input.change_reason!=='string'||!input.change_reason.trim())throw invalid('修改请填写留痕理由');if(before.node_id&&before.case_id!==value.case_id)throw invalid('已有真实案件跟进节点，请保留同案归属，不能移动到另一案件')}
  if(value.tracking_key){const duplicate=db.prepare('SELECT * FROM case_couriers WHERE carrier_key=? AND tracking_key=? AND id<>?').get(value.carrier_key,value.tracking_key,id);if(duplicate)throw new NamedApiError('duplicate_tracking','该承运人单号已有记录，请打开原记录继续跟进',409,{existing:{id:duplicate.id,caseId:duplicate.case_id,title:duplicate.title}})}
  if(before)db.prepare(`UPDATE case_couriers SET ${Object.keys(value).map(key=>key+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value),now,id)
  else db.prepare(`INSERT INTO case_couriers(id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length+3).fill('?').join(',')})`).run(id,...Object.values(value),now,now)
  event(id,before?'edit':'registered','',{reason:before?input.change_reason.trim():'人工登记',before:before?dto(before):null,after:dto(get(id))});cases.appendAudit(before?'courier.update':'courier.create',id,{caseId:value.case_id,source:'manual',verification:'UNVERIFIED'});return detail(id)
 }
 const list=q=>{
  const search=(q.get('q')||'').toLocaleLowerCase(),caseId=q.get('caseId'),status=q.get('status'),sort=q.get('sort')||'updated',archive=q.get('archive')||'active'
  if(status&&!Object.hasOwn(statuses,status)||!['updated','sent','received','title'].includes(sort)||!['active','archived','all'].includes(archive))throw invalid('筛选或排序参数无效')
  const rows=db.prepare('SELECT * FROM case_couriers').all().filter(row=>(caseId===null||row.case_id===caseId)&&(!status||row.status===status)&&(archive==='all'||!!row.archived===(archive==='archived'))&&(!search||[row.title,row.tracking_no,row.carrier,row.sender,row.recipient,row.material_note,row.note].some(value=>value.toLocaleLowerCase().includes(search))))
  rows.sort((a,b)=>sort==='title'?a.title.localeCompare(b.title,'zh-CN')||a.id.localeCompare(b.id):sort==='updated'?b.updated_at-a.updated_at||a.id.localeCompare(b.id):String(b[sort==='sent'?'sent_on':'received_on']).localeCompare(String(a[sort==='sent'?'sent_on':'received_on']))||a.id.localeCompare(b.id))
  return rows
 }
 const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/couriers'+path,methods,requestBody:'buffered',fetch(request){const action=(async()=>{try{if(closing)throw new NamedApiError('courier_closing','寄收服务正在退出',503);let input;if(request.method==='POST'){try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON格式错误');throw error}if(!input||typeof input!=='object'||Array.isArray(input))throw invalid('请提供寄收操作对象')}return Response.json({ok:true,...await handler(request,input)},{headers:{'cache-control':'no-store'}})}catch(error){return Response.json({ok:false,code:error.code||'internal_error',message:error.message,...(error.extra||{})},{status:error.status||500})}})();requests.add(action);action.finally(()=>requests.delete(action));return action}}))
 route('',['GET','HEAD'],request=>{const records=list(new URL(request.url).searchParams).map(dto);return{records,total:records.length,statuses,source:'manual',verification:'UNVERIFIED'}})
 route('/item',['GET','HEAD'],request=>{const q=new URL(request.url).searchParams;return detail(q.get('id'),q.get('caseId'))})
 route('/save',['POST'],(_,input)=>transaction(()=>save(input)))
 route('/events/add',['POST'],(_,input)=>transaction(()=>{
  const row=get(input.id);revision(row,input.expectedRevision)
  if(!['note','dispatched','in_transit','delivered','exception','cancelled'].includes(input.kind)||typeof input.note!=='string'||!input.note.trim())throw invalid('请填写真实跟进类型与内容')
  const day=input.event_on?requireCalendarDate(input.event_on,'跟进日期'):'';if(input.kind!=='note'&&!day)throw invalid('状态事件请填写明确发生日期')
  const status={dispatched:'in_transit',in_transit:'in_transit',delivered:'delivered',exception:'exception',cancelled:'cancelled'}[input.kind]||row.status,sent=input.kind==='dispatched'?day:row.sent_on,received=input.kind==='delivered'?day:row.received_on
  if(sent&&received&&received<sent)throw invalid('签收日期不能早于寄出日期')
  db.prepare('UPDATE case_couriers SET status=?,sent_on=?,received_on=?,revision=revision+1,updated_at=? WHERE id=?').run(status,sent,received,Date.now(),row.id)
  event(row.id,input.kind,day,{note:input.note.trim(),source:'manual',verification:'UNVERIFIED',beforeStatus:row.status,afterStatus:status});cases.appendAudit('courier.event',row.id,{kind:input.kind,event_on:day,caseId:row.case_id});return detail(row.id)
 }))
 route('/archive',['POST'],(_,input)=>transaction(()=>{const row=get(input.id);revision(row,input.expectedRevision);if(typeof input.archived!=='boolean')throw invalid('归档值须为布尔值');db.prepare('UPDATE case_couriers SET archived=?,revision=revision+1,updated_at=? WHERE id=?').run(Number(input.archived),Date.now(),row.id);event(row.id,'archive','',{archived:input.archived});return detail(row.id)}))
 route('/reminder',['POST'],async(request,input)=>{
  const headers={...(ctx.connection.requestHeaders?.()??{})},day=requireCalendarDate(input.due,'跟进日期')
  const row=transaction(()=>{const before=get(input.id);revision(before,input.expectedRevision);if(before.archived||['delivered','cancelled'].includes(before.status))throw invalid('已归档、签收或撤销记录不自动新建跟进待办')
   let nodeId=before.node_id;if(!nodeId)nodeId=cases.addStage({caseId:before.case_id,name:'快递跟进：'+before.title,dueDate:day}).id
   if(!cases.listStages(before.case_id).some(node=>node.id===nodeId))throw new NamedApiError('source_missing','原跟进工作节点已移除，未伪造待办来源',409)
   db.prepare('UPDATE case_couriers SET node_id=?,revision=revision+1,updated_at=? WHERE id=?').run(nodeId,Date.now(),before.id);event(before.id,'reminder','',{nodeId,due:day,scope:'用户明确建立真实工作清单节点；待办由Butler拥有，重试不覆盖人工修改'});return get(before.id)
  })
  let task,failure;const controller=new AbortController();controllers.add(controller)
  try{const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/derive',{origin:{kind:'case-node',id:row.node_id,action:'execute'},caseId:row.case_id,title:'快递跟进：'+row.title,due:day,priority:'normal'},headers,AbortSignal.any([request.signal,controller.signal]));task=result.task;if(typeof task?.id!=='string'||!task.id)throw new NamedApiError('dependency_invalid','待办拥有者未返回真实事项',502)}catch(error){failure='工作节点已保存，待办尚未完成：'+error.message+'；重试沿同一来源，不重复建节点。'}finally{controllers.delete(controller)}
  db.prepare("UPDATE case_couriers SET task_id=COALESCE(NULLIF(?,''),task_id),task_error=? WHERE id=? AND revision=?").run(task?.id||'',failure||'',row.id,row.revision)
  return{...detail(row.id),task:task||null,...(failure?{partial:{task:failure}}:{})}
 })
 route('/export',['GET','HEAD'],request=>{
  const q=new URL(request.url).searchParams,records=list(q).map(dto),format=q.get('format')||'json';if(!['csv','json'].includes(format))throw invalid('导出格式无效')
  const portable=records.map(row=>({...Object.fromEntries(fields.map(key=>[key,row[key]])),material_ids:row.material_ids,source:'manual',verification:'UNVERIFIED'}))
  const columns=[...fields,'material_ids'],cell=value=>'"'+String(value??'').replace(/^([=+\-@])/,'\'$1').replaceAll('"','""')+'"',text=format==='json'?JSON.stringify({version:1,records:portable},null,2):'\ufeff'+[columns.join(','),...portable.map(row=>columns.map(key=>cell(key==='material_ids'?JSON.stringify(row[key]):row[key])).join(','))].join('\r\n')
  return{filename:'办案寄收记录.'+format,contentType:format==='json'?'application/json':'text/csv;charset=utf-8',base64:Buffer.from(text).toString('base64'),count:records.length,source:'manual',verification:'UNVERIFIED'}
 })
 route('/import',['POST'],(_,input)=>transaction(()=>{if(input.version!==1||!Array.isArray(input.records))throw invalid('请选择版本1寄收JSON记录包');const records=input.records.map(row=>{if(!row||typeof row!=='object'||Array.isArray(row)||row.id)throw invalid('导入只接纳新人工记录，不覆盖原ID与审计');return save(row).record});return{records,count:records.length,source:'manual',verification:'UNVERIFIED'}}))
 ctx.effect(()=>async()=>{closing=true;for(const controller of controllers)controller.abort();await Promise.all([...requests])})
}
