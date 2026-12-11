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
  // P04-W07（A0365/N009）：服务记录可关联产物与补件清单（审批链报告 report / 制度补件 checklist）。
  if (!db.prepare('PRAGMA table_info(nonlit_services)').all().some((c) => c.name === 'deliverables_json')) {
    db.exec("ALTER TABLE nonlit_services ADD COLUMN deliverables_json TEXT NOT NULL DEFAULT '[]'")
  }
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
    // P04-W07：可选交付物清单 [{label, path|documentId, kind:'report'|'checklist'}]——审批链
    // 报告（report）与补件清单（checklist）关联到服务记录；label 必填、path/documentId 至少其一。
    const deliverables=Array.isArray(input.deliverables)?input.deliverables.map((row,index)=>{
      if(!row||typeof row!=='object'||Array.isArray(row))throw invalid(`交付物第 ${index+1} 项须为对象`)
      const label=typeof row.label==='string'?row.label.trim():''
      if(!label)throw invalid(`交付物第 ${index+1} 项须带 label`)
      const path=typeof row.path==='string'?row.path.trim():'',documentId=typeof row.documentId==='string'?row.documentId.trim():''
      if(!path&&!documentId)throw invalid(`交付物「${label}」须带 path 或 documentId 之一`)
      const kind=row.kind??'report'
      if(!['report','checklist'].includes(kind))throw invalid(`交付物「${label}」kind 闭集 report/checklist`)
      return {label,path,documentId,kind}
    }):[]
    Object.assign(value,{service_on:day(input.service_on,'实际服务日'),minutes,status:input.status,deliverables_json:JSON.stringify(deliverables)})
    let row
    if(input.id){row=db.prepare('SELECT * FROM nonlit_services WHERE id=?').get(input.id);if(!row)throw new NamedApiError('not_found','服务记录不存在',404);if(row.project_id!==parent.id)throw invalid('服务记录不属于该项目');revision(row,input.expectedRevision)}
    const id=row?.id||`service_${randomUUID()}`,now=Date.now()
    if(row)db.prepare(`UPDATE nonlit_services SET ${Object.keys(value).map(k=>k+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value),now,id)
    else db.prepare(`INSERT INTO nonlit_services(id,project_id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length+4).fill('?').join(',')})`).run(id,parent.id,...Object.values(value),now,now)
    cases.appendAudit(row?'nonlit.service.update':'nonlit.service.create',id,{projectId:parent.id,caseId:parent.case_id,status:value.status})
    return detail(parent.id)
  }))
  // ── P02-W14（A0334）跨国用工扩张子记录：挂同一事项/同一 DB/同一认证面，不另建项目核。──
  // country/roles/headcount/owner/due/source/depends_on 稳定 ID（源 schema 缺依赖字段，具名补齐）；
  // EOR/实体只存决策因素与问题，不给 break-even/国别法律答案；简报可草拟/导出/回收答复核销，发送人工控制。
  db.exec(`CREATE TABLE IF NOT EXISTS nonlit_expansions(
    id TEXT PRIMARY KEY,project_id TEXT NOT NULL,country TEXT NOT NULL,roles TEXT NOT NULL DEFAULT '',
    headcount_12mo INTEGER NOT NULL DEFAULT 0,first_hire_target TEXT NOT NULL DEFAULT '',
    structure TEXT NOT NULL DEFAULT '',pe_risk_flagged INTEGER NOT NULL DEFAULT 0,
    outside_counsel TEXT NOT NULL DEFAULT '',briefing_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'open',notes TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS nonlit_expansion_items(
    id TEXT PRIMARY KEY,expansion_id TEXT NOT NULL,category TEXT NOT NULL DEFAULT '',item TEXT NOT NULL,
    owner TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',due TEXT NOT NULL DEFAULT '',
    questions_json TEXT NOT NULL DEFAULT '[]',notes TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',
    depends_on TEXT NOT NULL DEFAULT '',reply TEXT NOT NULL DEFAULT '',reply_state TEXT NOT NULL DEFAULT '',
    reply_at TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS nonlit_expansion_items_owner ON nonlit_expansion_items(expansion_id,owner)`)
  const expansion = id => {
    const row=db.prepare('SELECT * FROM nonlit_expansions WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found','扩张计划不存在',404)
    return row
  }
  const expansionRowOf = row => ({...row,pe_risk_flagged:!!row.pe_risk_flagged,briefing:JSON.parse(row.briefing_json)})
  const expansionItemRowOf = row => ({...row,questions:JSON.parse(row.questions_json)})
  /** 未明示依赖不假关键路径：blocked 只由 depends_on 里登记在案的既有 item 状态推出。 */
  const expansionDetail = id => {
    const parent=expansionRowOf(expansion(id))
    const items=db.prepare('SELECT * FROM nonlit_expansion_items WHERE expansion_id=? ORDER BY created_at,id').all(id).map(expansionItemRowOf)
    const statusOf=new Map(items.map(row=>[row.id,row.status]))
    const blockedOf=row=>String(row.depends_on||'').split(',').map(v=>v.trim()).filter(v=>v&&statusOf.has(v)).some(v=>statusOf.get(v)!=='done')
    return {...parent,items:items.map(row=>({...row,blocked:blockedOf(row),unblockReady:blockedOf(row)&&String(row.depends_on||'').split(',').map(v=>v.trim()).filter(v=>v&&statusOf.has(v)).every(v=>statusOf.get(v)==='done')})),
      counts:{items:items.length,open:items.filter(row=>row.status==='open').length,blocked:items.filter(row=>blockedOf(row)).length}}
  }
  route('/expansions',['GET','HEAD'],request=>{
    const projectId=new URL(request.url).searchParams.get('project_id')
    const rows=db.prepare('SELECT * FROM nonlit_expansions ORDER BY updated_at DESC,id').all().map(expansionRowOf)
      .filter(row=>!projectId||row.project_id===projectId)
    return {expansions:rows,count:rows.length}
  })
  route('/expansions/item',['GET','HEAD'],request=>expansionDetail(new URL(request.url).searchParams.get('id')))
  route('/expansions/save',['POST'],(_,input)=>transaction(()=>{
    const parent=project(input.project_id),value=text(input,['country','roles','first_hire_target','structure','outside_counsel','notes'])
    if(!value.country)throw invalid('请填写扩张国家')
    if(!['','EOR','entity','undecided'].includes(value.structure))throw invalid('structure 只登记 EOR/entity/undecided；决定由 CFO/税务顾问作出，本面只存因素与问题')
    const headcount=input.headcount_12mo??0
    if(!Number.isSafeInteger(headcount)||headcount<0)throw invalid('12 个月计划人数须为非负整数')
    let row=input.id?db.prepare('SELECT * FROM nonlit_expansions WHERE id=?').get(input.id):null
    if(row){if(row.project_id!==parent.id)throw invalid('扩张记录不属于该项目');revision(row,input.expectedRevision)
      if(value.country!==row.country)throw invalid('国家不可变：换国家请新建扩张计划，不覆盖旧项目记录')}
    const id=row?.id||`nxp_${randomUUID()}`,now=Date.now(),briefing=JSON.stringify(Array.isArray(input.briefing)?input.briefing:[])
    if(row)db.prepare(`UPDATE nonlit_expansions SET roles=?,headcount_12mo=?,first_hire_target=?,structure=?,pe_risk_flagged=?,outside_counsel=?,briefing_json=?,status=?,notes=?,revision=revision+1,updated_at=? WHERE id=?`)
      .run(value.roles,headcount,value.first_hire_target,value.structure,input.pe_risk_flagged===true?1:0,value.outside_counsel,briefing,input.status??row.status,value.notes,now,id)
    else db.prepare(`INSERT INTO nonlit_expansions(id,project_id,country,roles,headcount_12mo,first_hire_target,structure,pe_risk_flagged,outside_counsel,briefing_json,status,notes,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?, 'open',?,1,?,?)`)
      .run(id,parent.id,value.country,value.roles,headcount,value.first_hire_target,value.structure,input.pe_risk_flagged===true?1:0,value.outside_counsel,briefing,value.notes,now,now)
    cases.appendAudit(row?'nonlit.expansion.update':'nonlit.expansion.create',id,{projectId:parent.id,country:value.country,caseId:parent.case_id})
    return expansionDetail(id)
  }))
  route('/expansions/items/add',['POST'],(_,input)=>transaction(()=>{
    const parent=expansion(input.expansion_id),value=text(input,['category','item','owner','notes','source','depends_on'])
    if(!value.item)throw invalid('请填写事项内容')
    if(!['open','in-progress','done','blocked'].includes(input.status??'open'))throw invalid('状态闭集 open/in-progress/done/blocked')
    const due=day(input.due,'到期日'),id=`nxi_${randomUUID()}`,now=Date.now()
    db.prepare(`INSERT INTO nonlit_expansion_items(id,expansion_id,category,item,owner,status,due,questions_json,notes,source,depends_on,reply,reply_state,reply_at,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`)
      .run(id,parent.id,value.category,value.item,value.owner,input.status??'open',due,JSON.stringify(Array.isArray(input.questions)?input.questions.map(String):[]),value.notes,value.source,value.depends_on,'','','',now,now)
    cases.appendAudit('nonlit.expansion.item.create',id,{expansionId:parent.id,owner:value.owner})
    return expansionDetail(parent.id)
  }))
  route('/expansions/items/save',['POST'],(_,input)=>transaction(()=>{
    const row=db.prepare('SELECT * FROM nonlit_expansion_items WHERE id=?').get(String(input?.id??''))
    if(!row)throw new NamedApiError('not_found','扩张事项不存在（更新须按稳定 ID，不按相似名称命中）',404)
    revision(row,input.expectedRevision)
    const patch=text(input,['item','owner','notes','source','depends_on','reply'],'item')
    if(input.due!==undefined)patch.due=day(input.due,'到期日')
    if(input.status!==undefined){if(!['open','in-progress','done','blocked'].includes(input.status))throw invalid('状态闭集 open/in-progress/done/blocked');patch.status=input.status}
    const keys=Object.keys(patch)
    if(keys.length)db.prepare(`UPDATE nonlit_expansion_items SET ${keys.map(k=>k+'=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(patch),Date.now(),row.id)
    cases.appendAudit('nonlit.expansion.item.update',row.id,{expansionId:row.expansion_id,patch:keys})
    return expansionDetail(row.expansion_id)
  }))
  route('/expansions/briefing/save',['POST'],(_,input)=>transaction(()=>{
    const row=expansion(input.id);revision(row,input.expectedRevision)
    if(!Array.isArray(input.questions))throw invalid('简报须为问题数组（questions）；每问一个 action，不合并')
    if(!input.questions.length)throw invalid('简报问题数组为空；13 问简报逐问登记')
    db.prepare('UPDATE nonlit_expansions SET briefing_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(input.questions.map(String)),Date.now(),row.id)
    cases.appendAudit('nonlit.expansion.briefing',row.id,{questions:input.questions.length})
    return expansionDetail(row.id)
  }))
  route('/expansions/items/reply',['POST'],(_,input)=>transaction(()=>{
    const row=db.prepare('SELECT * FROM nonlit_expansion_items WHERE id=?').get(String(input?.id??''))
    if(!row)throw new NamedApiError('not_found','扩张事项不存在（按稳定 ID 回收答复）',404)
    revision(row,input.expectedRevision)
    const reply=text(input,['reply'],'reply').reply
    if(!reply)throw invalid('请填写答复内容（本地律师/owner 答复逐项核销）')
    const done=input.mark_done===true
    db.prepare('UPDATE nonlit_expansion_items SET reply=?,reply_state=?,reply_at=?,status=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(reply,'received',new Date().toISOString(),done?'done':row.status,Date.now(),row.id)
    cases.appendAudit('nonlit.expansion.item.reply',row.id,{expansionId:row.expansion_id,markDone:done})
    return expansionDetail(row.expansion_id)
  }))
  return {db,project,detail,route,revision,transaction,expansionDetail}
}
