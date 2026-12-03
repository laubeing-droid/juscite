/** Advisory matters and service facts belong to the existing case registry. */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { requireCalendarDate } from './workbench.js'

const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const day = (value, label) => value === '' || value === undefined ? '' : requireCalendarDate(value, label)
const text = (input, keys) => Object.fromEntries(keys.map(key => {
  if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`)
  return [key,(input[key] ?? '').trim()]
}))
export function mountNonlit(ctx, {cases,clients}) {
  const db = cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS nonlit_projects(
    id TEXT PRIMARY KEY,title TEXT NOT NULL,kind TEXT NOT NULL,party_name TEXT NOT NULL,client_id TEXT NOT NULL,case_id TEXT NOT NULL,
    owner TEXT NOT NULL,scope TEXT NOT NULL,notes TEXT NOT NULL,started_on TEXT NOT NULL,ended_on TEXT NOT NULL,status TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS nonlit_services(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,
    service_on TEXT NOT NULL,minutes INTEGER,status TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS nonlit_services_project ON nonlit_services(project_id,created_at)`)
  const project = id => {
    const row=db.prepare('SELECT * FROM nonlit_projects WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found','非诉项目不存在',404)
    return row
  }
  const revision = (row,expected) => {
    if (!Number.isSafeInteger(expected) || expected < 1) throw invalid('修改须携带expectedRevision版本号')
    if (row.revision !== expected) throw new NamedApiError('revision_conflict','记录已被另一窗口修改，请刷新核对',409)
  }
  const transaction = write => {
    db.exec('BEGIN IMMEDIATE')
    try { const value=write();db.exec('COMMIT');return value } catch(error) { db.exec('ROLLBACK');throw error }
  }
  const detail = id => ({project:project(id),services:db.prepare('SELECT * FROM nonlit_services WHERE project_id=? ORDER BY created_at DESC,id').all(id)})
  const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/nonlit'+path,methods,requestBody:'buffered',async fetch(request){
    try {
      if(request.signal.aborted)throw invalid('操作已取消，未保存')
      let input
      if(request.method==='POST') {
        try { input=await request.json() } catch(error) { if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error }
        if(!input || typeof input!=='object' || Array.isArray(input))throw invalid('请提供资料对象')
      }
      return Response.json({ok:true,...await handler(request,input,{...(ctx.connection.requestHeaders?.()??{})})},{headers:{'cache-control':'no-store'}})
    } catch(error) {return Response.json({ok:false,code:error.code||'internal_error',message:error.message},{status:error.status||500})}
  }}))
  route('',['GET','HEAD'],request=>{
    const q=new URL(request.url).searchParams,query=(q.get('q')||'').toLocaleLowerCase(),kind=q.get('kind')||'',status=q.get('status')||'',caseId=q.get('case_id')
    if(kind && !['advisory','nonlit'].includes(kind)||status && !['active','closed','archived'].includes(status))throw invalid('项目筛选条件无效')
    return {records:db.prepare('SELECT * FROM nonlit_projects ORDER BY updated_at DESC,id').all().filter(row=>(!kind||row.kind===kind)&&(!status||row.status===status)&&(caseId===null||row.case_id===caseId)&&(!query||[row.title,row.party_name,row.owner,row.scope].some(v=>v.toLocaleLowerCase().includes(query))))}
  })
  route('/item',['GET','HEAD'],request=>detail(new URL(request.url).searchParams.get('id')))
  route('/save',['POST'],(_,input)=>transaction(()=>{
    const value=text(input,['title','party_name','client_id','case_id','owner','scope','notes'])
    if(!value.title || !value.party_name)throw invalid('请填写项目名称和服务对象')
    if(!['advisory','nonlit'].includes(input.kind)||!['active','closed','archived'].includes(input.status))throw invalid('项目类别或状态无效')
    if(value.case_id&&!cases.get(value.case_id))throw invalid('关联案件不存在')
    if(value.client_id&&!clients.get(value.client_id))throw invalid('关联当事人不存在')
    Object.assign(value,{kind:input.kind,status:input.status,started_on:day(input.started_on,'服务开始日'),ended_on:day(input.ended_on,'服务结束日')})
    if(value.started_on&&value.ended_on&&value.ended_on<value.started_on)throw invalid('服务结束日早于开始日')
    const row=input.id?project(input.id):null,id=row?.id||`nonlit_${randomUUID()}`,now=Date.now()
    if(row){revision(row,input.expectedRevision);db.prepare(`UPDATE nonlit_projects SET ${Object.keys(value).map(k=>k+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value),now,id)}
    else db.prepare(`INSERT INTO nonlit_projects(id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length+3).fill('?').join(',')})`).run(id,...Object.values(value),now,now)
    cases.appendAudit(row?'nonlit.update':'nonlit.create',id,{caseId:value.case_id,kind:value.kind,status:value.status})
    return detail(id)
  }))
  route('/services/save',['POST'],(_,input)=>transaction(()=>{
    const parent=project(input.project_id),value=text(input,['title','body'])
    if(!value.title || !value.body)throw invalid('请填写服务事项和服务记录')
    if(!['open','done','cancelled'].includes(input.status))throw invalid('服务状态无效')
    const minutes=input.minutes===''||input.minutes===null||input.minutes===undefined?null:input.minutes
    if(minutes!==null&&(!Number.isSafeInteger(minutes)||minutes<0))throw invalid('时长须为非负整数分钟；未登记可留空')
    Object.assign(value,{service_on:day(input.service_on,'实际服务日'),minutes,status:input.status})
    let row
    if(input.id){row=db.prepare('SELECT * FROM nonlit_services WHERE id=?').get(input.id);if(!row)throw new NamedApiError('not_found','服务记录不存在',404);if(row.project_id!==parent.id)throw invalid('服务记录不属于该项目');revision(row,input.expectedRevision)}
    const id=row?.id||`service_${randomUUID()}`,now=Date.now()
    if(row)db.prepare(`UPDATE nonlit_services SET ${Object.keys(value).map(k=>k+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value),now,id)
    else db.prepare(`INSERT INTO nonlit_services(id,project_id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length+4).fill('?').join(',')})`).run(id,parent.id,...Object.values(value),now,now)
    cases.appendAudit(row?'nonlit.service.update':'nonlit.service.create',id,{projectId:parent.id,caseId:parent.case_id,status:value.status})
    return detail(parent.id)
  }))
  return {db,project,detail,route,revision,transaction}
}
