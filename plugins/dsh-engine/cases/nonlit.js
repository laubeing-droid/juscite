/** Advisory matters and service facts belong to the existing case registry. */
import { businessRequest } from './leads.js'
import { createHash, randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { requireCalendarDate, normalizeMatterContext } from './workbench.js'

const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const day = (value, label) => value === '' || value === undefined ? '' : requireCalendarDate(value, label)
const text = (input, keys) => Object.fromEntries(keys.map(key => {
  if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`)
  return [key,(input[key] ?? '').trim()]
}))
export function mountNonlit(ctx, {cases,clients,access}, evidence={}) {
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
  // P14-W58（A0703）：非诉事项追加和解要约/实际接受/陈旧旗/更新理由/历史留痕列，互不混淆。
  // P12-W50（A0101/A0118/A1010/A1011/G014）：扩展 nonlit_projects 4 列 + 4 张工作区关联表
  for (const [column, ddl] of [
    ['settlement_offers_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['settlement_acceptances_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['stale_flag', 'INTEGER NOT NULL DEFAULT 0'],
    ['stale_since', "TEXT NOT NULL DEFAULT ''"],
    ['last_update_reason', "TEXT NOT NULL DEFAULT ''"],
    ['matter_history_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['favorite', 'INTEGER NOT NULL DEFAULT 0'],
    ['last_opened_at', 'INTEGER'],
    ['context_json', "TEXT NOT NULL DEFAULT '{}'"],
    ['archive_status', "TEXT NOT NULL DEFAULT 'active'"],
  ]) {
    if (!db.prepare('PRAGMA table_info(nonlit_projects)').all().some((c) => c.name === column)) {
      db.exec(`ALTER TABLE nonlit_projects ADD COLUMN ${column} ${ddl}`)
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_folders(
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      parent_id TEXT,
      title TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_folders_project ON project_folders(project_id, parent_id);
    CREATE TABLE IF NOT EXISTS project_documents(
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      folder_id TEXT,
      document_id TEXT NOT NULL,
      document_revision INTEGER NOT NULL DEFAULT 1,
      link_kind TEXT NOT NULL CHECK(link_kind IN ('linked','copied')),
      source_document_id TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE(project_id, document_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_documents_project ON project_documents(project_id, folder_id);
    CREATE TABLE IF NOT EXISTS project_threads(
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      selected_refs_json TEXT NOT NULL DEFAULT '[]',
      UNIQUE(project_id, thread_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_threads_project ON project_threads(project_id);
    CREATE TABLE IF NOT EXISTS workspace_links(
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      resource_kind TEXT NOT NULL CHECK(resource_kind IN ('material','deliverable','thread')),
      resource_id TEXT NOT NULL,
      added_at INTEGER NOT NULL,
      UNIQUE(project_id, resource_kind, resource_id)
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_links_project ON workspace_links(project_id, resource_kind);
  `)
  const PROJECT_KINDS = ['advisory', 'nonlit', 'research', 'transaction']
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
  // P13-W52（K0449）：项目关联计数——能读的域给真实计数，读不到的域一律带原因标
  // 「未读取」，不报 0 冒充。documents/matrices 等拥有者读面接入前恒为不可用。
  const counts = id => {
    const parent=project(id)
    let mailThreads
    try { mailThreads={available:true,total:db.prepare('SELECT COUNT(*) AS n FROM case_mail_threads WHERE case_id=?').get(parent.case_id).n} }
    catch (error) { mailThreads={available:false,reason:'邮件面未挂载'} }
    const docTotal = db.prepare('SELECT COUNT(*) AS n FROM project_documents WHERE project_id=?').get(id).n
    const folderTotal = db.prepare('SELECT COUNT(*) AS n FROM project_folders WHERE project_id=?').get(id).n
    const threadTotal = db.prepare('SELECT COUNT(*) AS n FROM project_threads WHERE project_id=?').get(id).n
    return {
      mailThreads,
      documents: { available: true, total: docTotal, folders: folderTotal },
      threads: { available: true, total: threadTotal },
      matrices: { available: false, reason: '矩阵计数由矩阵拥有者读面接入' },
    }
  }
  const parseArray = raw => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
  const detail = id => {
    const row = project(id)
    const settlement_offers = parseArray(row.settlement_offers_json)
    const settlement_acceptances = parseArray(row.settlement_acceptances_json)
    const matter_history = parseArray(row.matter_history_json)
    let workpacks = []
    try {
      workpacks = db.prepare('SELECT * FROM nonlit_workpacks WHERE owner_type=? AND owner_id=? ORDER BY updated_at DESC, id').all('project', id)
    } catch { workpacks = [] }
    const links = {
      documents: db.prepare('SELECT * FROM project_documents WHERE project_id=? ORDER BY created_at ASC, id ASC').all(id),
      threads: db.prepare('SELECT * FROM project_threads WHERE project_id=? ORDER BY id ASC').all(id),
    }
    const nav = {
      sections: [
        { key: 'workpacks', label: '工作包' },
        { key: 'services', label: '服务事项' },
        { key: 'reviews', label: '合同审查' },
        { key: 'documents', label: '文档' },
        { key: 'threads', label: '讨论' },
      ],
    }
    return {
      project: {
        ...row,
        stale_flag: Boolean(row.stale_flag),
        settlement_offers,
        settlement_acceptances,
        matter_history,
      },
      services: db.prepare('SELECT * FROM nonlit_services WHERE project_id=? ORDER BY created_at DESC,id').all(id),
      workpacks,
      links,
      nav,
      counts: counts(id),
      settlement: { offers: settlement_offers, acceptances: settlement_acceptances },
      stale: { flag: Boolean(row.stale_flag), since: row.stale_since || '', lastUpdateReason: row.last_update_reason || '' },
      history: matter_history,
    }
  }
  const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/nonlit'+path,methods,requestBody:'buffered',async fetch(request){
    try {
      if(request.signal.aborted)throw invalid('操作已取消，未保存')
      let input
      if(request.method==='POST') {
        try { input=await request.json() } catch(error) { if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error }
        if(!input || typeof input!=='object' || Array.isArray(input))throw invalid('请提供资料对象')
      }
      return Response.json({ok:true,...await handler(request,input,{...(ctx.connection.requestHeaders?.()??{})})},{headers:{'cache-control':'no-store'}})
    } catch(error) {return Response.json({ok:false,code:error.code||'internal_error',...(error.code?{reasonCode:error.code}:{}),message:error.message},{status:error.status||500})}
  }}))
  route('',['GET','HEAD'],request=>{
    const q=new URL(request.url).searchParams,query=(q.get('q')||'').toLocaleLowerCase(),kind=q.get('kind')||'',status=q.get('status')||'',caseId=q.get('case_id'),order=q.get('order')||''
    if(kind && !PROJECT_KINDS.includes(kind)||status && !['active','closed','archived'].includes(status))throw invalid('项目筛选条件无效')
    const sqlOrder = order === 'lastOpened'
      ? 'COALESCE(last_opened_at, updated_at) DESC, id'
      : 'updated_at DESC, id'
    return {records:db.prepare(`SELECT * FROM nonlit_projects ORDER BY ${sqlOrder}`).all().filter(row=>(!kind||row.kind===kind)&&(!status||row.status===status)&&(caseId===null||row.case_id===caseId)&&(!query||[row.title,row.party_name,row.owner,row.scope].some(v=>v.toLocaleLowerCase().includes(query))))}
  })
  route('/item',['GET','HEAD'],request=>detail(new URL(request.url).searchParams.get('id')))
  route('/save',['POST'],(_,input)=>transaction(()=>{
    const value=text(input,['title','party_name','client_id','case_id','owner','scope','notes'])
    if(!PROJECT_KINDS.includes(input.kind)||!['active','closed','archived'].includes(input.status))throw invalid('项目类别或状态无效')
    const partyOptional = input.kind === 'research' || input.kind === 'transaction'
    if(!value.title || (!partyOptional && !value.party_name))throw invalid('请填写项目名称和服务对象')
    if(value.case_id&&!cases.get(value.case_id))throw invalid('关联案件不存在')
    if(value.client_id&&!clients.get(value.client_id))throw invalid('关联当事人不存在')
    Object.assign(value,{kind:input.kind,status:input.status,started_on:day(input.started_on,'服务开始日'),ended_on:day(input.ended_on,'服务结束日')})
    if(value.started_on&&value.ended_on&&value.ended_on<value.started_on)throw invalid('服务结束日早于开始日')
    const row=input.id?project(input.id):null,id=row?.id||`nonlit_${randomUUID()}`,now=Date.now()
    if(input.context!==undefined){
      const prevCtx = (() => { try { return JSON.parse(row?.context_json || '{}') } catch { return {} } })()
      value.context_json = JSON.stringify({ ...prevCtx, ...normalizeMatterContext(input.context, clients) })
    }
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
  // P13-W52（K0449）：列表页批量显示关联计数；detail 本体其余不变。
  route('/counts',['GET','HEAD'],request=>counts(new URL(request.url).searchParams.get('id')))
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
  // ── P14-W58（A0703）：和解要约/接受闸与 30 天组合陈旧异常 ──
  const STALE_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000
  const parseClock = raw => {
    if (raw === undefined || raw === null || raw === '') return Date.now()
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw
    const parsed = Date.parse(String(raw))
    if (!Number.isFinite(parsed)) throw invalid('now 时间参数无效')
    return parsed
  }
  const pushHistory = (row, entry) => {
    const history = parseArray(row.matter_history_json)
    history.push(entry)
    return JSON.stringify(history)
  }
  const recordOffer = input => transaction(() => {
    const row = project(input.id || input.project_id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const terms = typeof input.terms === 'string' ? input.terms.trim() : ''
    if (!terms) throw invalid('请填写要约内容（terms）')
    const nowMs = parseClock(input.now)
    const nowIso = new Date(nowMs).toISOString()
    const offer = {
      id: `offer_${randomUUID()}`,
      direction: ['received', 'made', 'counter'].includes(input.direction) ? input.direction : 'received',
      terms,
      amount: input.amount ?? null,
      recorded_by: typeof input.recorded_by === 'string' ? input.recorded_by.trim() : '',
      recorded_at: nowIso,
      auto_closed: false,
    }
    const offers = parseArray(row.settlement_offers_json)
    offers.push(offer)
    const historyJson = pushHistory(row, { type: 'settlement_offer', offerId: offer.id, direction: offer.direction, at: nowIso, note: '登记要约（不自动结案）' })
    db.prepare('UPDATE nonlit_projects SET settlement_offers_json=?,matter_history_json=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(JSON.stringify(offers), historyJson, nowMs, row.id)
    cases.appendAudit('nonlit.settlement.offer', row.id, { offerId: offer.id, direction: offer.direction, autoClosed: false })
    return { offer, autoClosed: false, ...detail(row.id) }
  })
  const recordAcceptance = input => transaction(() => {
    const row = project(input.id || input.project_id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const terms = typeof input.terms === 'string' ? input.terms.trim() : ''
    const isNonLawyer = input.role === 'non-lawyer' || input.role === 'non_lawyer' || input.isLawyer === false
    if (isNonLawyer && input.attorney_reviewed !== true) {
      const onePageSummary = {
        matter: { id: row.id, title: row.title, party: row.party_name, status: row.status },
        proposedSettlementTerms: terms || '待补充具体金额、免责范围与保密条款',
        exposure: typeof input.exposure === 'string' ? input.exposure.trim() : 'UNKNOWN（须与律师核对）',
        authorityLadderStatus: typeof input.authority_basis === 'string' && input.authority_basis.trim() ? input.authority_basis.trim() : '未确认授权层级',
        risks: ['解决争议并通常伴随免责/放弃诉权', '可能影响保险理赔、税务及关联案件', '重大性/披露状态需另行显式确认'],
        questionsForAttorney: ['拟议弃权/免责范围是否超出本案争议？', '谁具备本次和解的正式授权？', '是否触发财务拨备或披露评估？'],
      }
      return {
        ok: false,
        gated: true,
        code: 'settlement_acceptance_gate',
        message: '接受和解具有法律后果（解决争议、通常含免责条款，并可能影响保险、税务及关联事项）。是否已与执业律师复核？',
        onePageSummary,
        written: false,
      }
    }
    if (input.confirmed !== true) throw invalid('和解接受须显式确认（confirmed=true），未写入接受记录')
    const authorizedBy = typeof input.authorized_by === 'string' ? input.authorized_by.trim() : ''
    const authorityBasis = typeof input.authority_basis === 'string' ? input.authority_basis.trim() : ''
    if (!authorizedBy || !authorityBasis) throw invalid('和解接受须留存授权痕迹（authorized_by 与 authority_basis 均必填）')
    const nowMs = parseClock(input.now)
    const nowIso = new Date(nowMs).toISOString()
    const acceptance = {
      id: `accept_${randomUUID()}`,
      offer_id: typeof input.offer_id === 'string' ? input.offer_id.trim() : '',
      terms,
      authorized_by: authorizedBy,
      authority_basis: authorityBasis,
      role: typeof input.role === 'string' ? input.role.trim() : '',
      attorney_reviewed: input.attorney_reviewed === true,
      confirmed: true,
      confirmed_at: nowIso,
      legal_disclosure_auto_decided: false,
    }
    const acceptances = parseArray(row.settlement_acceptances_json)
    acceptances.push(acceptance)
    const historyJson = pushHistory(row, {
      type: 'settlement_acceptance',
      acceptanceId: acceptance.id,
      authorizedBy,
      authorityBasis,
      at: nowIso,
      note: '登记和解接受（含授权痕迹与确认时间；不自动判定重大性/披露事实）',
    })
    db.prepare('UPDATE nonlit_projects SET settlement_acceptances_json=?,matter_history_json=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(JSON.stringify(acceptances), historyJson, nowMs, row.id)
    cases.appendAudit('nonlit.settlement.acceptance', row.id, { acceptanceId: acceptance.id, authorizedBy, authorityBasis })
    return { acceptance, written: true, legalDisclosureAutoDecided: false, ...detail(row.id) }
  })
  const markStale = input => transaction(() => {
    const row = project(input.id || input.project_id)
    const nowMs = parseClock(input.now)
    const nowIso = new Date(nowMs).toISOString()
    if (input.action === 'clear') {
      if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
      const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
      if (!reason) throw invalid('清除陈旧旗须填写更新理由（reason）')
      const preservedStaleSince = row.stale_since || ''
      const historyJson = pushHistory(row, {
        type: 'stale_cleared',
        reason,
        previousStaleSince: preservedStaleSince,
        at: nowIso,
      })
      db.prepare('UPDATE nonlit_projects SET stale_flag=0,last_update_reason=?,matter_history_json=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(reason, historyJson, nowMs, row.id)
      cases.appendAudit('nonlit.stale.clear', row.id, { reason, previousStaleSince: preservedStaleSince })
      return { cleared: true, stale_flag: false, preservedStaleSince, reason, autoLegalFactDecided: false, ...detail(row.id) }
    }
    const elapsedMs = nowMs - Number(row.updated_at || 0)
    const shouldFlag = row.status !== 'closed' && elapsedMs >= STALE_THRESHOLD_MS
    let reminderSent = false
    let reminderMode = 'flag_only'
    if (shouldFlag) {
      const staleSince = row.stale_since || nowIso
      if (typeof evidence.deadlineNotifier === 'function') {
        try {
          evidence.deadlineNotifier({ projectId: row.id, staleSince, elapsedDays: Math.floor(elapsedMs / 86400000) })
          reminderSent = true
          reminderMode = 'deadline_owner'
        } catch {
          reminderSent = false
          reminderMode = 'flag_only_fallback'
        }
      }
      const historyJson = pushHistory(row, {
        type: 'stale_flagged',
        staleSince,
        elapsedDays: Math.floor(elapsedMs / 86400000),
        reminderMode,
        at: nowIso,
        note: '未结案超过 30 天未更新；不自动定法律/披露事实',
      })
      db.prepare('UPDATE nonlit_projects SET stale_flag=1,stale_since=?,matter_history_json=?,revision=revision+1 WHERE id=?')
        .run(staleSince, historyJson, row.id)
      cases.appendAudit('nonlit.stale.flag', row.id, { staleSince, elapsedDays: Math.floor(elapsedMs / 86400000), reminderMode })
    }
    return {
      stale_flag: shouldFlag || Boolean(row.stale_flag),
      elapsedDays: Math.floor(elapsedMs / 86400000),
      reminderSent,
      reminderMode,
      autoLegalFactDecided: false,
      ...detail(row.id),
    }
  })
  route('/matters/offer', ['POST'], (_, input) => recordOffer(input))
  route('/matters/acceptance', ['POST'], (_, input) => recordAcceptance(input))
  route('/matters/stale', ['POST'], (_, input) => markStale(input))

  // ── P12-W50（A0101/A0118/A1010/A1011/G014）：项目资料夹树、文书空间、对话关联、上下文继承/覆盖与 AI 工作区 ──
  const getFolder = (id) => {
    const row = db.prepare('SELECT * FROM project_folders WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('folder_not_found', `资料夹不存在：${id}`, 404)
    return row
  }

  /** G014: ancestor walk with visited Set & same-project guard (never hangs on corrupted cycles). */
  const checkFolderMoveCycle = (folderRow, targetParentId) => {
    if (!targetParentId) return
    if (targetParentId === folderRow.id) {
      throw new NamedApiError('folder_cycle', '不可将资料夹移动到自身', 400)
    }
    const visited = new Set([folderRow.id])
    let cursorId = String(targetParentId)
    while (cursorId) {
      if (visited.has(cursorId)) {
        // If we hit folderRow.id directly it's moving into a descendant; otherwise pre-existing broken cycle
        if (cursorId === folderRow.id) {
          throw new NamedApiError('folder_cycle', '不可将资料夹移动到其自身后代', 400)
        }
        throw new NamedApiError('folder_cycle_broken', '检测到资料夹父链已存在环路，已安全中止防挂死', 400)
      }
      visited.add(cursorId)
      const node = db.prepare('SELECT * FROM project_folders WHERE id=?').get(cursorId)
      if (!node) {
        throw new NamedApiError('folder_cycle_broken', `资料夹父链断裂：未找到 ${cursorId}`, 400)
      }
      if (node.project_id !== folderRow.project_id) {
        throw new NamedApiError('folder_cross_project', '不可跨项目移动或挂载资料夹', 400)
      }
      cursorId = node.parent_id ? String(node.parent_id) : ''
    }
  }

  route('/projects/folders/create', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const title = String(input.title ?? '').trim()
    if (!title) throw invalid('资料夹名称必填')
    const parentId = input.parent_id ?? input.parentId ?? null
    if (parentId) {
      const parent = getFolder(parentId)
      if (parent.project_id !== p.id) throw new NamedApiError('folder_cross_project', '父资料夹不属于当前项目', 400)
    }
    const dup = db.prepare('SELECT id FROM project_folders WHERE project_id=? AND COALESCE(parent_id,\'\')=COALESCE(?,\'\') AND title=?')
      .get(p.id, parentId, title)
    if (dup) throw new NamedApiError('folder_duplicate', `同级已存在同名资料夹：${title}`, 409)
    const id = `pf_${randomUUID().slice(0, 12)}`
    const now = Date.now()
    db.prepare('INSERT INTO project_folders(id,project_id,parent_id,title,revision,created_at,updated_at) VALUES(?,?,?,?,1,?,?)')
      .run(id, p.id, parentId, title, now, now)
    return { folder: getFolder(id) }
  }))

  route('/projects/folders/rename', ['POST'], (_, input) => transaction(() => {
    const row = getFolder(input.id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const title = String(input.title ?? '').trim()
    if (!title) throw invalid('资料夹名称必填')
    const dup = db.prepare('SELECT id FROM project_folders WHERE project_id=? AND COALESCE(parent_id,\'\')=COALESCE(?,\'\') AND title=? AND id<>?')
      .get(row.project_id, row.parent_id, title, row.id)
    if (dup) throw new NamedApiError('folder_duplicate', `同级已存在同名资料夹：${title}`, 409)
    db.prepare('UPDATE project_folders SET title=?,revision=revision+1,updated_at=? WHERE id=?').run(title, Date.now(), row.id)
    return { folder: getFolder(row.id) }
  }))

  route('/projects/folders/move', ['POST'], (_, input) => transaction(() => {
    const row = getFolder(input.id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const targetParentId = input.parent_id ?? input.parentId ?? null
    checkFolderMoveCycle(row, targetParentId ? String(targetParentId) : null)
    db.prepare('UPDATE project_folders SET parent_id=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(targetParentId ? String(targetParentId) : null, Date.now(), row.id)
    return { folder: getFolder(row.id) }
  }))

  route('/projects/folders/delete', ['POST'], (_, input) => transaction(() => {
    const row = getFolder(input.id)
    const unlinked = db.prepare('UPDATE project_documents SET folder_id=NULL WHERE project_id=? AND folder_id=?').run(row.project_id, row.id)
    db.prepare('UPDATE project_folders SET parent_id=? WHERE project_id=? AND parent_id=?').run(row.parent_id, row.project_id, row.id)
    db.prepare('DELETE FROM project_folders WHERE id=?').run(row.id)
    return { deleted: true, id: row.id, unlinkedDocuments: Number(unlinked.changes || 0) }
  }))

  route('/projects/folders/tree', ['GET', 'HEAD'], (request) => {
    const pid = new URL(request.url).searchParams.get('project_id') || ''
    project(pid)
    const folders = db.prepare('SELECT * FROM project_folders WHERE project_id=? ORDER BY created_at ASC, id ASC').all(pid)
    return { project_id: pid, folders }
  })

  route('/projects/documents/link', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const docId = String(input.document_id ?? input.documentId ?? '').trim()
    if (!docId) throw invalid('document_id 必填')
    const docRev = Number(input.document_revision ?? input.documentRevision ?? 1)
    if (!Number.isSafeInteger(docRev) || docRev < 1) throw invalid('document_revision 须为正整数')
    const folderId = input.folder_id ?? input.folderId ?? null
    if (folderId) {
      const f = getFolder(folderId)
      if (f.project_id !== p.id) throw new NamedApiError('folder_cross_project', '目标资料夹不属于当前项目', 400)
    }
    const existing = db.prepare('SELECT * FROM project_documents WHERE project_id=? AND document_id=?').get(p.id, docId)
    if (existing) return { document: existing, duplicate: true }
    const id = `pdoc_${randomUUID().slice(0, 12)}`
    db.prepare(`INSERT INTO project_documents(id,project_id,folder_id,document_id,document_revision,link_kind,source_document_id,created_at)
      VALUES(?,?,?,?,?,'linked',NULL,?)`).run(id, p.id, folderId, docId, docRev, Date.now())
    return { document: db.prepare('SELECT * FROM project_documents WHERE id=?').get(id) }
  }))

  route('/projects/documents/copy', ['POST'], async (_, input, requestHeaders) => {
    const p = project(input.project_id ?? input.projectId)
    const sourceDocId = String(input.document_id ?? input.documentId ?? '').trim()
    if (!sourceDocId) throw invalid('document_id 必填')
    const folderId = input.folder_id ?? input.folderId ?? null
    if (folderId) {
      const f = getFolder(folderId)
      if (f.project_id !== p.id) throw new NamedApiError('folder_cross_project', '目标资料夹不属于当前项目', 400)
    }
    if (typeof evidence.docsImport !== 'function') {
      throw new NamedApiError('docs_unavailable', '文书复制回调未配置（docs 面不可用）', 502)
    }
    const copied = await evidence.docsImport(p.id, sourceDocId, requestHeaders)
    if (!copied || !copied.documentId) {
      throw new NamedApiError('docs_unavailable', 'docs 服务未返回新 documentId', 502)
    }
    return transaction(() => {
      const id = `pdoc_${randomUUID().slice(0, 12)}`
      db.prepare(`INSERT INTO project_documents(id,project_id,folder_id,document_id,document_revision,link_kind,source_document_id,created_at)
        VALUES(?,?,?,?,?,'copied',?,?)`).run(id, p.id, folderId, String(copied.documentId), Number(copied.revision || 1), sourceDocId, Date.now())
      return { document: db.prepare('SELECT * FROM project_documents WHERE id=?').get(id), copied }
    })
  })

  route('/projects/documents/move', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const items = Array.isArray(input.items) ? input.items : []
    if (!items.length) throw invalid('items 数组必填')
    const targetFolderId = input.folder_id ?? input.folderId ?? null
    if (targetFolderId) {
      const f = getFolder(targetFolderId)
      if (f.project_id !== p.id) throw new NamedApiError('folder_cross_project', '目标资料夹不属于当前项目', 400)
    }
    for (const item of items) {
      const docId = String(item.document_id ?? item.documentId ?? '')
      const row = db.prepare('SELECT * FROM project_documents WHERE project_id=? AND document_id=?').get(p.id, docId)
      if (!row) throw new NamedApiError('not_found', `项目内未找到文书：${docId}`, 404)
      const expRev = item.expected_revision ?? item.expectedRevision ?? item.document_revision
      if (expRev !== undefined && Number(row.document_revision) !== Number(expRev)) {
        throw new NamedApiError('revision_conflict', `文书 ${docId} 版本冲突（当前 r${row.document_revision}，期望 r${expRev}），整批未修改`, 409)
      }
      db.prepare('UPDATE project_documents SET folder_id=? WHERE id=?').run(targetFolderId, row.id)
    }
    return { moved: items.length, project_id: p.id, folder_id: targetFolderId }
  }))

  route('/projects/documents/unlink', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const docId = String(input.document_id ?? input.documentId ?? '')
    const res = db.prepare('DELETE FROM project_documents WHERE project_id=? AND document_id=?').run(p.id, docId)
    return { unlinked: Number(res.changes || 0), document_id: docId }
  }))

  // A1011: No 1000-row cap — returns full project document directory.
  route('/projects/documents/list', ['GET', 'HEAD'], (request) => {
    const pid = new URL(request.url).searchParams.get('project_id') || ''
    project(pid)
    const documents = db.prepare('SELECT * FROM project_documents WHERE project_id=? ORDER BY created_at ASC, id ASC').all(pid)
    return { project_id: pid, total: documents.length, documents }
  })

  // P05-W22（K0438 / U0188）：复用现 project_documents 表（不建第二库/双写），校验选件归属；另项目稿件默认不可读（403）。
  route('/projects/documents/read', ['GET', 'HEAD'], (request) => {
    const sp = new URL(request.url).searchParams
    const pid = sp.get('project_id') || sp.get('projectId') || ''
    const docId = sp.get('document_id') || sp.get('documentId') || ''
    if (!pid || !docId) throw invalid('project_id 与 document_id 必填')
    project(pid)
    const row = db.prepare('SELECT * FROM project_documents WHERE project_id=? AND document_id=?').get(pid, docId)
    if (!row) {
      const other = db.prepare('SELECT project_id FROM project_documents WHERE document_id=? LIMIT 1').get(docId)
      if (other) {
        throw new NamedApiError('doc_cross_project_denied', '另项目稿件默认不可读', 403)
      }
      throw new NamedApiError('not_found', `项目内未关联文书：${docId}`, 404)
    }
    return {
      project_id: row.project_id,
      document_id: row.document_id,
      revision: Number(row.document_revision || 1),
      link_kind: row.link_kind,
      scope: 'project_selected',
    }
  })

  route('/projects/threads/attach', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const threadId = String(input.thread_id ?? input.threadId ?? '').trim()
    if (!threadId) throw invalid('thread_id 必填')
    const refs = Array.isArray(input.selected_refs ?? input.selectedRefs)
      ? (input.selected_refs ?? input.selectedRefs).map((r) => ({
          documentId: String(r.documentId ?? r.document_id ?? ''),
          revision: Number(r.revision ?? 1),
          attachmentId: String(r.attachmentId ?? r.attachment_id ?? ''),
        }))
      : []
    const existing = db.prepare('SELECT * FROM project_threads WHERE project_id=? AND thread_id=?').get(p.id, threadId)
    if (existing) {
      db.prepare('UPDATE project_threads SET selected_refs_json=? WHERE id=?').run(JSON.stringify(refs), existing.id)
      return { thread: { ...db.prepare('SELECT * FROM project_threads WHERE id=?').get(existing.id), selected_refs: refs }, updated: true }
    }
    const id = `pth_${randomUUID().slice(0, 12)}`
    db.prepare('INSERT INTO project_threads(id,project_id,thread_id,selected_refs_json) VALUES(?,?,?,?)')
      .run(id, p.id, threadId, JSON.stringify(refs))
    return { thread: { ...db.prepare('SELECT * FROM project_threads WHERE id=?').get(id), selected_refs: refs } }
  }))

  route('/projects/threads/detach', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const threadId = String(input.thread_id ?? input.threadId ?? '').trim()
    const res = db.prepare('DELETE FROM project_threads WHERE project_id=? AND thread_id=?').run(p.id, threadId)
    return { detached: Number(res.changes || 0), thread_id: threadId }
  }))

  route('/projects/threads/list', ['GET', 'HEAD'], (request) => {
    const pid = new URL(request.url).searchParams.get('project_id') || ''
    project(pid)
    const threads = db.prepare('SELECT * FROM project_threads WHERE project_id=? ORDER BY id ASC').all(pid)
      .map((r) => ({ ...r, selected_refs: parseArray(r.selected_refs_json) }))
    return { project_id: pid, total: threads.length, threads }
  })

  const buildProjectContextView = (p) => {
    let local = {}
    try { local = JSON.parse(p.context_json || '{}') } catch {}
    let caseCtx = {}
    let caseContextRevision = 0
    if (p.case_id) {
      const cRow = cases.get(p.case_id)
      if (cRow) {
        try { caseCtx = JSON.parse(cRow.context_json || '{}') } catch {}
        caseContextRevision = Number(cRow.context_revision ?? 0)
      }
    }
    const fields = ['jurisdictions', 'playbookId', 'playbookRevision', 'clientId', 'clientName', 'posture', 'source']
    const effective = {}
    const inherited = {}
    const overridden = {}
    for (const k of fields) {
      const hasLocal = local[k] !== undefined && local[k] !== '' && !(Array.isArray(local[k]) && local[k].length === 0)
      const hasCase = caseCtx[k] !== undefined && caseCtx[k] !== '' && !(Array.isArray(caseCtx[k]) && caseCtx[k].length === 0)
      if (hasLocal) {
        effective[k] = local[k]
        overridden[k] = hasCase
        inherited[k] = false
      } else if (hasCase) {
        effective[k] = caseCtx[k]
        inherited[k] = true
        overridden[k] = false
      }
    }
    return {
      project_id: p.id,
      case_id: p.case_id || '',
      caseContextRevision,
      local,
      effective,
      inherited,
      overridden,
    }
  }

  route('/projects/context', ['GET', 'HEAD', 'POST'], (request, input) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const pid = new URL(request.url).searchParams.get('project_id') || ''
      return buildProjectContextView(project(pid))
    }
    return transaction(() => {
      const p = project(input.project_id ?? input.projectId)
      if (input.expectedRevision !== undefined) revision(p, input.expectedRevision)
      const normalized = normalizeMatterContext(input.context ?? input, clients)
      let prev = {}
      try { prev = JSON.parse(p.context_json || '{}') } catch {}
      const merged = { ...prev, ...normalized }
      db.prepare('UPDATE nonlit_projects SET context_json=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(JSON.stringify(merged), Date.now(), p.id)
      return buildProjectContextView(project(p.id))
    })
  })

  // Note: /projects/context GET needs query params; provide clean GET route /projects/context/get as well
  route('/projects/context/get', ['GET', 'HEAD'], (request) => {
    const pid = new URL(request.url).searchParams.get('project_id') || ''
    return buildProjectContextView(project(pid))
  })

  route('/projects/favorite', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const fav = input.favorite !== undefined ? (input.favorite ? 1 : 0) : (p.favorite ? 0 : 1)
    const openedAt = input.touchOpened ? Date.now() : (p.last_opened_at ?? Date.now())
    db.prepare('UPDATE nonlit_projects SET favorite=?,last_opened_at=?,updated_at=? WHERE id=?')
      .run(fav, openedAt, Date.now(), p.id)
    const updated = project(p.id)
    return { project_id: updated.id, favorite: Boolean(updated.favorite), last_opened_at: updated.last_opened_at }
  }))

  route('/projects/workspace', ['GET', 'HEAD'], (request) => {
    const pid = new URL(request.url).searchParams.get('project_id') || ''
    const p = project(pid)
    const links = db.prepare('SELECT * FROM workspace_links WHERE project_id=? ORDER BY added_at DESC').all(pid)
    return {
      project_id: pid,
      archive_status: p.archive_status || 'active',
      favorite: Boolean(p.favorite),
      last_opened_at: p.last_opened_at ?? null,
      materials: links.filter((l) => l.resource_kind === 'material'),
      deliverables: links.filter((l) => l.resource_kind === 'deliverable'),
      threads: links.filter((l) => l.resource_kind === 'thread'),
    }
  })

  route('/projects/workspace/save', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const kind = String(input.resource_kind ?? input.resourceKind ?? 'deliverable')
    if (!['material', 'deliverable', 'thread'].includes(kind)) throw invalid('resource_kind 须为 material/deliverable/thread')
    const rid = String(input.resource_id ?? input.resourceId ?? '').trim()
    if (!rid) throw invalid('resource_id 必填')
    const existing = db.prepare('SELECT * FROM workspace_links WHERE project_id=? AND resource_kind=? AND resource_id=?').get(p.id, kind, rid)
    if (existing) return { link: existing, duplicate: true }
    const id = `wl_${randomUUID().slice(0, 12)}`
    db.prepare('INSERT INTO workspace_links(id,project_id,resource_kind,resource_id,added_at) VALUES(?,?,?,?,?)')
      .run(id, p.id, kind, rid, Date.now())
    return { link: db.prepare('SELECT * FROM workspace_links WHERE id=?').get(id), duplicate: false }
  }))

  route('/projects/workspace/archive', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId)
    const status = input.archive_status === 'active' ? 'active' : 'archived'
    db.prepare('UPDATE nonlit_projects SET archive_status=?,revision=revision+1,updated_at=? WHERE id=?')
      .run(status, Date.now(), p.id)
    return { project_id: p.id, archive_status: status, originalsPreserved: true }
  }))

  mountDiligence({db,project,route,transaction,cases,access,...evidence})
  return {db,project,detail,route,revision,transaction,expansionDetail,access}
}

const closingActions = ['consent','shareholder_resolution','board_resolution','regulatory','release','payoff','escrow']
const issueRules = [
  ['控制权变更',/控制权变更|change[- ]of[- ]control/i,'consent'],
  ['所有权',/所有权|权属|ownership/i],
  ['转让限制',/限制转让|不得转让|assignment restriction/i,'consent'],
  ['排他与定价',/排他|独家|竞业|最惠|exclusivity|non-compete|most favored/i],
  ['终止与赔偿',/终止权|解除权|赔偿|termination|indemni/i],
  ['股权和组织',/股权结构|期权|优先购买权|cap table|warrants|ROFR/i],
  ['董事决议',/董事会决议|board (approval|consent)/i,'board_resolution'],
  ['股东决议',/股东会?决议|shareholder approval/i,'shareholder_resolution'],
  ['许可风险',/未获许可|无证经营|许可已过期/,'regulatory'],
  ['监管',/监管|审批|牌照|regulatory/i,'regulatory'],
  ['解除担保',/解除担保|解押|release of lien/i,'release'],
  ['清偿',/清偿|payoff/i,'payoff'],
  ['托管',/托管|escrow/i,'escrow'],
  ['知识产权',/专利|许可协议|开源|商标|patent|open source|trademark/i],
  ['劳动用工',/用工|劳动争议|employment|classification risk/i],
  ['争议与合规',/诉讼|仲裁|调查|litigation|arbitration/i],
]
const requiredText = value=>{
  if (typeof value!=='string' || !value.trim()) throw invalid('必填文字不能为空')
  return value.trim()
}
const keyOf = fields=>createHash('sha256').update(JSON.stringify(fields)).digest('hex')
const conflict = message=>new NamedApiError('revision_conflict',message,409)

function mountDiligence({db,project,route,transaction,cases,access,evidenceStore,saveRows}) {
  db.exec([
    'CREATE TABLE IF NOT EXISTS dd_classifications(id TEXT PRIMARY KEY,project_id TEXT,case_id TEXT,entry TEXT,status TEXT)',
    'CREATE TABLE IF NOT EXISTS dd_rounds(request_id TEXT,item_id TEXT,revision INTEGER,entry TEXT,PRIMARY KEY(request_id,item_id,revision))',
    'CREATE TABLE IF NOT EXISTS dd_reports(request_id TEXT,revision INTEGER,snapshot TEXT,PRIMARY KEY(request_id,revision))',
    'CREATE TABLE IF NOT EXISTS dd_requests(id TEXT PRIMARY KEY,project_id TEXT,case_id TEXT,title TEXT,scope_json TEXT,status TEXT,created_at INTEGER)',
    'CREATE TABLE IF NOT EXISTS dd_receipts(id TEXT PRIMARY KEY,request_id TEXT,material_id TEXT,material_revision INTEGER,title TEXT,read_status TEXT,verified_status TEXT,attributes TEXT,UNIQUE(request_id,material_id,material_revision))',
    'CREATE TABLE IF NOT EXISTS dd_issues(id TEXT PRIMARY KEY,receipt_id TEXT,issue_json TEXT,severity TEXT,materiality_json TEXT)',
    'CREATE TABLE IF NOT EXISTS dd_batches(id TEXT PRIMARY KEY,request_id TEXT,manifest TEXT,results TEXT,qa_sample_json TEXT,revision INTEGER)',
    'CREATE TABLE IF NOT EXISTS dd_vdr_cursors(request_id TEXT,source TEXT,cursor_json TEXT,version INTEGER,updated_at INTEGER,PRIMARY KEY(request_id,source))',
  ].join(';'))
  const register=(name,handler)=>route('/dd/'+name,['POST'],async(request,input,headers)=>{
    const matter=project(input.projectId)
    const caseId=matter.case_id
    if (!caseId || !cases.get(caseId) || input.caseId && input.caseId!==caseId) throw invalid('请先关联有效案件')
    const run=async actor=>{
      const action=['requests','verify','sources','rows','clauses','documents'].includes(name)?'view':['adopt','export'].includes(name)?'export':'edit'
      if (access) await access.must(caseId,action)
      const ensure=()=>{
        request.signal.throwIfAborted()
        if (project(matter.id).case_id!==caseId || !cases.get(caseId)) throw conflict('关联案件已变更')
      }
      const get=async(path,body)=>{
        const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-'+path,body,headers,request.signal)
        ensure()
        return result
      }
      const owner={caseId,projectId:matter.id,actor:actor.principalId,get,ensure,signal:request.signal,headers}
      if (!['classify','generate','verify','adopt','sources','rows','requests','save','documents','clauses'].includes(name)) {
        owner.dd=db.prepare('SELECT * FROM dd_requests WHERE id=? AND project_id=? AND case_id=?').get(requiredText(input.requestId),matter.id,caseId)
        if (!owner.dd) throw invalid('尽调请求不属于当前项目')
      }
      ensure()
      return handler(input,owner)
    }
    if (access) return access.asActor(request.signal,run)
    if (process.env.JUSCITE_TEAM_MODE==='1') throw new NamedApiError('forbidden','团队权限服务不可用',403)
    return run({principalId:'local'})
  })

  const rowsOf=(row,o)=>o.get('workspace/electronic/rows?'+new URLSearchParams({
    caseId:o.caseId,sourceId:requiredText(row.sourceId),table:requiredText(row.table),
    offset:row.offset,limit:row.limit,revision:row.expectedRevision,
  }))
  register('sources',async(_,o)=>{
    const {sources}=await o.get('workspace/electronic/sources?'+new URLSearchParams({caseId:o.caseId}))
    return {sources:sources.filter(s=>s.caseId===o.caseId).map(({id,fileName,revision,kind})=>({id,fileName,revision,kind}))}
  })
  register('rows',async(input,o)=>{
    const profile=await o.get('workspace/electronic/profile?'+new URLSearchParams({caseId:o.caseId,sourceId:input.sourceId}))
    if (profile.source.caseId!==o.caseId || !profile.supported) throw invalid('来源不可用')
    const table=input.table||profile.tables[0]?.name
    const page=await rowsOf({...input,table,offset:input.offset??0,limit:50},o)
    return {tables:profile.tables,table,rows:page.rows,total:page.total,nextOffset:page.nextOffset,offset:page.offset}
  })
  async function readRow(row,o) {
    if (!Number.isSafeInteger(row.expectedRevision)||!Number.isSafeInteger(row.originalRowNumber)) throw invalid('缺少源版本或行号')
    const profile=await o.get('workspace/electronic/profile?'+new URLSearchParams({caseId:o.caseId,sourceId:row.sourceId}))
    const offset=row.originalRowNumber-(profile.kind==='sqlite'?1:2)
    if (profile.source.caseId!==o.caseId || offset<0) throw invalid('源或行号不属于当前案件')
    if (profile.revision!==row.expectedRevision) throw conflict('来源已换版')
    const page=await rowsOf({...row,offset,limit:1},o)
    const original=page.rows[0]
    if (!original || original.sourceId!==row.sourceId || original.revision!==row.expectedRevision ||
        original.table!==row.table || original.originalRowNumber!==row.originalRowNumber) throw invalid('原始行不可定位')
    return {...original,expectedRevision:original.revision,columns:page.columns,fingerprint:profile.source.fingerprint}
  }
  const listClasses=o=>db.prepare('SELECT * FROM dd_classifications WHERE project_id=? AND case_id=? ORDER BY rowid')
    .all(o.projectId,o.caseId).map(row=>({...JSON.parse(row.entry),id:row.id,status:row.status,
      evidenceId:evidenceStore.get('ev_'+row.id)?.id}))
  register('classify',async({rows},o)=>{
    if (!Array.isArray(rows)||!rows.length) throw invalid('请选择来源行')
    const items=[]
    for (const row of rows) {
      const source=await readRow(row,o)
      const category=requiredText(row.category),reason=requiredText(row.reason),purpose=requiredText(row.purpose)
      const id=keyOf([o.caseId,o.projectId,source.sourceId,source.revision,source.table,source.originalRowNumber,category,purpose])
      if (items.some(i=>i.id===id)) throw invalid('重复引用同一来源行和目的')
      items.push({id,entry:JSON.stringify({...source,category,reason,purpose,actor:o.actor})})
    }
    return transaction(()=>{
      for (const {id,entry} of items) db.prepare("INSERT OR IGNORE INTO dd_classifications VALUES(?,?,?,?,'classified')").run(id,o.projectId,o.caseId,entry)
      return {items:listClasses(o)}
    })
  })
  register('generate',(_,o)=>{
    db.prepare("UPDATE dd_classifications SET status='candidate' WHERE project_id=? AND case_id=? AND status='classified'").run(o.projectId,o.caseId)
    return {items:listClasses(o)}
  })
  async function verifyList(input,o) {
    if (!Array.isArray(input.ids)||!input.ids.length) throw invalid('请明确选择候选项')
    const all=new Map(listClasses(o).map(item=>[item.id,item]))
    const seen=new Set(),checks=[]
    for (const id of input.ids) {
      const row=all.get(id)
      let state='matched'
      if (!row||row.status!=='candidate') state='missing'
      else if (seen.has(id)) state='duplicate'
      else if (!row.purpose?.trim()) state='empty_purpose'
      else {
        try {
          const source=await readRow(row,o)
          if (source.fingerprint!==row.fingerprint||JSON.stringify(source.values)!==JSON.stringify(row.values)) state='stale'
        } catch(error) {
          o.signal.throwIfAborted()
          state=error.status===409?'stale':'unverified'
        }
      }
      seen.add(id)
      checks.push({id,state,authenticity:'UNKNOWN'})
    }
    return {checks,notice:'仅核对来源、版本和行内容。真实性、合法性与关联性待核。'}
  }
  register('verify',verifyList)
  register('adopt',async(input,o)=>{
    if (input.confirm!==true) throw invalid('须律师确认采纳')
    const result=await verifyList(input,o)
    if (result.checks.some(c=>c.state!=='matched')) throw conflict('存在失效、重复或不可核验的候选行')
    const rows=listClasses(o).filter(item=>input.ids.includes(item.id))
    o.ensure()
    saveRows(o.caseId,rows.map(({evidenceId,...row})=>({id:'ev_'+row.id,name:row.category+' · '+row.table+' 第'+row.originalRowNumber+'行',
      content:JSON.stringify({...row,caseId:o.caseId,adoptedBy:o.actor,notice:result.notice},null,2)})))
    return {...result,items:listClasses(o)}
  })

  const receipts=id=>db.prepare("SELECT * FROM dd_receipts WHERE request_id=? AND read_status!='superseded' ORDER BY rowid").all(id)
    .map(r=>({...r,attributes:JSON.parse(r.attributes)}))
  function state(id) {
    const rows=receipts(id)
    const issues=db.prepare("SELECT i.* FROM dd_issues i JOIN dd_receipts r ON r.id=i.receipt_id WHERE r.request_id=? AND r.read_status!='superseded' ORDER BY i.rowid")
      .all(id).map(i=>({...JSON.parse(i.issue_json),id:i.id,severity:i.severity,materiality:JSON.parse(i.materiality_json)}))
    const batches=db.prepare('SELECT * FROM dd_batches WHERE request_id=? ORDER BY rowid DESC').all(id).map(batch=>{
      const manifest=JSON.parse(batch.manifest),results=JSON.parse(batch.results),samples=JSON.parse(batch.qa_sample_json)
      const missing=manifest.rows.filter(row=>!results.some(item=>item.row===row.row))
      const reviewed=new Set(samples.flatMap(sample=>sample.entries.map(item=>item.row)))
      return {id:batch.id,revision:batch.revision,manifest,results,samples,total:manifest.rows.length,
        returned:results.length,notReturned:missing.length,missing,unchecked:results.filter(row=>!reviewed.has(row.row)).length,
        stale:manifest.rows.some(row=>!rows.some(r=>r.id===row.receiptId))}
    })
    const cursors=db.prepare('SELECT source,version,updated_at FROM dd_vdr_cursors WHERE request_id=?').all(id)
    const report=Object.create(null),links=Object.create(null),closing=[]
    for (const issue of issues) {
      ;(report[issue.category]??=[]).push(issue.id)
      for (const key of [issue.clauseId,issue.cpRef,issue.compensationRef,issue.reportRef]) {
        if (key) (links[key]??=[]).push(issue.id)
      }
      for (const action of issue.actions) closing.push({issueId:issue.id,action})
    }
    const history=db.prepare('SELECT entry FROM dd_rounds WHERE request_id=? ORDER BY rowid').all(id).map(r=>JSON.parse(r.entry))
    const coverage=[...new Map(history.map(entry=>[entry.id,{...entry}])).values()]
    for (const item of coverage) if(item.sources.some(source=>!rows.some(r=>r.id===source.id))) {
      item.coverage='换版待核'
      item.check='待核'
    }
    const reports=db.prepare("SELECT revision,json_extract(snapshot,'$.stage') AS stage FROM dd_reports WHERE request_id=? ORDER BY revision DESC").all(id)
    return {history,coverage,reports,receipts:rows,issues,batches,cursors,report,links,closing,total:rows.length,
      reviewed:rows.filter(r=>r.read_status==='reviewed').length,unreadable:rows.filter(r=>r.read_status==='unreadable').length}
  }
  register('requests',(input,o)=>{
    const requests=db.prepare('SELECT * FROM dd_requests WHERE project_id=? AND case_id=? ORDER BY rowid DESC').all(o.projectId,o.caseId)
    const selected=input.requestId?requests.find(r=>r.id===input.requestId):requests[0]
    return {requests,selected,items:listClasses(o),...(selected?state(selected.id):{})}
  })
  register('save',(input,o)=>{
    const id=randomUUID(),threshold=input.threshold??null
    if (threshold!==null && (!Number.isFinite(threshold)||threshold<0)) throw invalid('交易金额门槛无效')
    const scope={threshold,...text(input,['structure','exceptions','jurisdiction','objective','scope','method','owner','deadline','papers','limitations','policy']),
      asOf:day(input.asOf,'调查基准日')||null,version:1}
    if (input.copyFrom) {
      const source=db.prepare('SELECT scope_json FROM dd_requests WHERE id=? AND project_id=? AND case_id=?').get(input.copyFrom,o.projectId,o.caseId)
      if (!source) throw invalid('计划来源不属于当前项目')
      scope.copyFrom=input.copyFrom
      scope.version=JSON.parse(source.scope_json).version+1
    }
    db.prepare("INSERT INTO dd_requests VALUES(?,?,?,?,?,'open',?)").run(id,o.projectId,o.caseId,
      requiredText(input.title),JSON.stringify(scope),Date.now())
    return {requestId:id}
  })
  const document=async (o,id,revision)=>{
    const result=await o.get('docs/documents/get?'+new URLSearchParams({id:requiredText(id)}))
    const doc=result.document
    if (!doc || doc.id!==id || doc.case_id!==o.caseId || doc.deleted_at || !Number.isSafeInteger(doc.revision)) throw invalid('材料不属于当前案件或已删除')
    if (revision!==undefined && doc.revision!==revision) throw conflict('材料已换版，请重新登记收件')
    return doc
  }
  function receive(o,doc,attributes) {
    const old=db.prepare('SELECT id,read_status,material_revision FROM dd_receipts WHERE request_id=? AND material_id=? ORDER BY material_revision DESC LIMIT 1').get(o.dd.id,doc.id)
    if (old?.material_revision===doc.revision) return
    if (old?.material_revision>doc.revision) throw conflict('不能退回旧材料版本')
    if (old) db.prepare("UPDATE dd_receipts SET read_status='superseded' WHERE id=?").run(old.id)
    db.prepare("INSERT INTO dd_receipts VALUES(?,?,?,?,?,'not_read','pending',?)")
      .run(randomUUID(),o.dd.id,doc.id,doc.revision,doc.title,JSON.stringify(attributes))
  }
  register('receipt',async(input,o)=>{
    if (!Array.isArray(input.materials)||!input.materials.length) throw invalid('请提供材料 ID')
    const received=[]
    for (const item of input.materials) {
      const doc=await document(o,item.id,item.revision)
      if (item.amount!=null&&(!Number.isFinite(item.amount)||item.amount<0)) throw invalid('金额必须为非负数或留空')
      received.push([doc,{amount:item.amount??null,exception:item.exception||'',operator:o.actor}])
    }
    transaction(()=>{for (const [doc,attrs] of received) receive(o,doc,attrs)})
    return state(o.dd.id)
  })
  register('documents',async(_,o)=>{
    const {documents}=await o.get('docs/documents?'+new URLSearchParams({caseId:o.caseId,limit:'200'}))
    return {documents:documents.filter(doc=>doc.case_id===o.caseId&&!doc.deleted_at)
      .map(({id,revision,title})=>({id,revision,title})),truncated:documents.length===200}
  })
  register('vdr',async(input,o)=>{
    const source='docs:'+o.caseId
    const cursor=db.prepare('SELECT * FROM dd_vdr_cursors WHERE request_id=? AND source=?').get(o.dd.id,source)
    const {documents}=await o.get('docs/documents?'+new URLSearchParams({caseId:o.caseId,limit:'200'}))
    if (!Array.isArray(documents)||documents.length>=200) throw conflict('清单不完整，未推进游标。请按材料编号分批核对')
    const prior=cursor?new Map(JSON.parse(cursor.cursor_json)):new Map(receipts(o.dd.id).map(row=>[row.material_id,row.material_revision]))
    const changes=[]
    for (const doc of documents) {
      if (!doc?.id||doc.case_id!==o.caseId||doc.deleted_at||!Number.isSafeInteger(doc.revision)) throw invalid('清单归属或版本不明')
      if (prior.get(doc.id)!==doc.revision) changes.push(doc)
    }
    transaction(()=>{
      if ((db.prepare('SELECT version FROM dd_vdr_cursors WHERE request_id=? AND source=?').get(o.dd.id,source)?.version??0)!==(cursor?.version??0)) throw conflict('游标已更新')
      for (const doc of changes) receive(o,doc,{amount:null,operator:o.actor})
      db.prepare('INSERT OR REPLACE INTO dd_vdr_cursors VALUES(?,?,?,?,?)').run(o.dd.id,source,JSON.stringify(documents.map(d=>[d.id,d.revision])),(cursor?.version??0)+1,Date.now())
    })
    return {...state(o.dd.id),changes:changes.map(d=>({id:d.id,revision:d.revision,status:'not_read'}))}
  })
  const findings=(doc,row,scope)=>{
    const hits=[]
    const {amount,exception}=row.attributes
    const threshold=scope.threshold
    const basis={amount,threshold,structure:scope.structure,exception,
      monetary:amount==null||threshold==null?'UNKNOWN':amount>=threshold?'above':'below'}
    const add=(category,match,actions=[])=>{
      const start=match.index, end=start+match[0].length
      const id=keyOf([row.id,category,start])
      hits.push({id,category,source:{id:doc.id,revision:doc.revision,start,end},material:doc.content.slice(start,end),
        management:'',verification:'待核',judgment:'',actions,materiality:{...basis,nonMonetary:category!=='金额门槛'}})
    }
    for (const [category,pattern,action] of issueRules) {
      const match=pattern.exec(doc.content)
      if (match) add(category,match,action?[action]:[])
    }
    if (exception || basis.monetary==='above') add(exception?'律师例外':'金额门槛',{index:0,0:doc.content.slice(0,120)})
    return hits
  }
  register('issues',async(input,o)=>{
    const all=receipts(o.dd.id)
    if (input.issueId) {
      const item=state(o.dd.id).issues.find(i=>i.id===input.issueId)
      if (!item) throw invalid('问题不属于当前请求')
      const doc=await document(o,item.source.id,item.source.revision)
      if (doc.content.slice(item.source.start,item.source.end)!==item.material) throw conflict('引语不符')
      const update=text(input,['management','verification','judgment','clauseId','cpRef','reportRef','compensationRef','severity','cpVersion','compensationVersion','impact','recommendation','limits','risk','urgency','control','probability','handling','basis','proposal','decision'])
      if (update.clauseId && !db.prepare('SELECT c.id FROM case_contract_clauses c JOIN deal_contracts t ON c.contract_id=t.id JOIN contract_deals d ON t.deal_id=d.id WHERE c.id=? AND d.case_id=?').get(update.clauseId,o.caseId)) throw invalid('条款不属于本案')
      if (!Array.isArray(input.actions)||input.actions.some(action=>!closingActions.includes(action))) throw invalid('交割动作无效')
      if (!['pending','red','yellow','green'].includes(update.severity)) throw invalid('风险分级无效')
      if (input.approved===true && (!update.basis||!update.judgment||update.severity==='pending')) throw invalid('人审定级请填判断、等级及依据')
      update.approved=input.approved===true
      update.revision=(item.revision??0)+1
      if (input.expectedRevision!==undefined&&input.expectedRevision!==update.revision-1) throw conflict('问题已变更')
      db.prepare('UPDATE dd_issues SET issue_json=?,severity=? WHERE id=?').run(JSON.stringify({...item,...update,actions:[...new Set(input.actions)],operator:o.actor}),update.severity,item.id)
      return state(o.dd.id)
    }
    const scope=JSON.parse(o.dd.scope_json)
    for (const row of all) {
      if (row.read_status==='reviewed'|| input.receiptId&&row.id!==input.receiptId) continue
      const doc=await document(o,row.material_id,row.material_revision)
      const readable=typeof doc.content==='string'&&doc.content.trim()
      const hits=readable?findings(doc,row,scope):[]
      transaction(()=>{
        if (!db.prepare("UPDATE dd_receipts SET read_status=? WHERE id=? AND read_status NOT IN ('reviewed','superseded')").run(readable?'reviewed':'unreadable',row.id).changes) return
        for (const item of hits) {
          db.prepare("INSERT INTO dd_issues VALUES(?,?,?,'pending',?)").run(item.id,row.id,JSON.stringify(item),JSON.stringify(item.materiality))
        }
      })
    }
    return state(o.dd.id)
  })

  register('clauses',(_,o)=>({
    clauses:db.prepare('SELECT c.id,c.clause_key,t.name FROM case_contract_clauses c JOIN deal_contracts t ON t.id=c.contract_id JOIN contract_deals d ON d.id=t.deal_id WHERE d.case_id=?').all(o.caseId),
  }))
  register('review',async(input,o)=>{
    const row=receipts(o.dd.id).find(r=>r.id===input.receiptId)
    if (!row || row.read_status!=='reviewed' || input.confirm!==true) throw invalid('请先核读材料')
    const doc=await document(o,row.material_id,row.material_revision)
    const basis=requiredText(input.basis)
    if (!doc.content.includes(basis)) throw invalid('核对引语在原件中不存在')
    const attrs={...row.attributes,verification:{basis,operator:o.actor,at:Date.now()}}
    db.prepare("UPDATE dd_receipts SET verified_status='confirmed',attributes=? WHERE id=? AND read_status='reviewed'").run(JSON.stringify(attrs),row.id)
    return state(o.dd.id)
  })
  const missingItem=item=>!['已提供','不适用'].includes(item.coverage)
  register('round',(input,o)=>{
    const {coverage,receipts}=state(o.dd.id)
    const prior=coverage.find(row=>row.id===input.itemId)
    if (input.itemId&&!prior) throw invalid('请求行不属于本轮计划')
    if (input.expectedRevision!==(prior?.revision??0)) throw conflict('请求行已更新，请重新读取')
    const item=text(input,['requirement','origin','period','provider','handover','proof','condition','coverage','check','method','limits','note'])
    if (!item.requirement||!item.origin) throw invalid('请填写请求内容与依据')
    if (!['未提供','部分','已提供','替代材料','不适用','现场查看'].includes(item.coverage)||!['待核','存疑','已核'].includes(item.check)) throw invalid('覆盖或核验状态不明')
    if (item.coverage==='不适用'&&!item.note) throw invalid('请注明不适用理由')
    if (item.coverage==='现场查看'&&(!item.method||!item.limits)) throw invalid('请注明现场查看方法及范围限制')
    const sources=receipts.filter(row=>input.receiptIds?.includes(row.id)).map(row=>({id:row.id,material:row.material_id,revision:row.material_revision}))
    if (sources.length!==(input.receiptIds??[]).length) throw invalid('请重新选择本请求当前收件')
    if (item.condition==='空模板') item.coverage='未提供'
    if (item.condition==='期间不全') item.coverage='部分'
    if (item.condition==='内容矛盾'||item.coverage!=='已提供') item.check='待核'
    if (['已提供','部分','替代材料'].includes(item.coverage)&&!sources.length) throw invalid('覆盖状态需要实际收件')
    const entry={...item,id:prior?.id??randomUUID(),revision:input.expectedRevision+1,sources,operator:o.actor,at:Date.now()}
    db.prepare('INSERT INTO dd_rounds VALUES(?,?,?,?)').run(o.dd.id,entry.id,entry.revision,JSON.stringify(entry))
    return {entry}
  })
  register('follow',async(input,o)=>{
    const {coverage,issues}=state(o.dd.id)
    const target=[...coverage.filter(missingItem),...issues].find(row=>row.id===input.id)
    if (!target||input.confirm!==true) throw invalid('请选择并确认待跟进的缺口或问题')
    const task=await o.get('butler/tasks',{caseId:o.caseId,source:'dd:'+o.dd.id+':'+target.id,
      title:'尽调跟进 · '+(target.requirement||target.category)+' · '+target.id,due:day(input.due,'跟进日')})
    if (!task.id||task.caseId!==o.caseId) throw new NamedApiError('dependency_invalid','未取得同案待办',502)
    return {task}
  })
  const readReport=(id,revision)=>{
    const row=db.prepare('SELECT snapshot FROM dd_reports WHERE request_id=? AND revision=?').get(id,revision)
    if (!row) throw invalid('报告版本不存在')
    return JSON.parse(row.snapshot)
  }
  register('report',(input,o)=>{
    if (input.revision) return readReport(o.dd.id,input.revision)
    if (!['阶段稿','最终稿'].includes(input.stage)) throw invalid('请选择交付阶段')
    const current=state(o.dd.id),last=current.reports[0]?.revision??0
    const prior=last?readReport(o.dd.id,last):null
    const {issues,coverage,receipts,history,closing,links}=current
    const earlier=new Map((prior?.issues??[]).map(i=>[i.id,i]))
    const changes=issues.map(i=>{
      const old=earlier.get(i.id)
      return {id:i.id,change:!old?'新增':i.handling==='已解决'&&old.handling!==i.handling?'新解决':
        ['pending','green','yellow','red'].indexOf(i.severity)>['pending','green','yellow','red'].indexOf(old.severity)?'升级':'延续'}
    })
    const snapshot={requestId:o.dd.id,stage:input.stage,revision:last+1,createdAt:new Date().toISOString(),legalBasis:'UNKNOWN',
      plan:JSON.parse(o.dd.scope_json),issues,coverage,history,receipts,closing,links,changes,
      added:receipts.filter(r=>!prior?.receipts.some(p=>p.id===r.id)).map(r=>r.material_id),
      removed:(prior?.receipts??[]).filter(p=>!receipts.some(r=>r.id===p.id)).map(p=>p.material_id),
      coverageChanges:coverage.filter(r=>!prior?.coverage.some(p=>p.id===r.id&&p.revision===r.revision&&p.coverage===r.coverage))}
    db.prepare('INSERT INTO dd_reports VALUES(?,?,?)').run(o.dd.id,snapshot.revision,JSON.stringify(snapshot))
    return snapshot
  })
  register('export',async(input,o)=>{
    const r=readReport(o.dd.id,input.revision)
    const {kind}=input
    const format={coverage:'xlsx',issues:'md',supplement:'docx',work:'docx',management:'docx',workHtml:'html',managementHtml:'html'}[kind]
    if (!format) throw invalid('未知导出类型')
    const name=o.dd.id+'-r'+r.revision+'-'+kind+'.'+format
    const header=[o.dd.id,r.stage,'报告版本 '+r.revision,r.createdAt,'法源 UNKNOWN','计划 '+r.plan.version,'基准日 '+(r.plan.asOf||'待核')]
    const row=i=>[i.id,String(i.revision),i.requirement,i.period,i.coverage,i.check,i.provider,i.handover,i.proof,i.condition,i.method,i.limits,i.note,
      i.sources.map(s=>s.material+' r'+s.revision).join('、')]
    const management=kind.startsWith('management')
    const issues=r.issues.filter(i=>!management||i.approved)
    const content=['# '+header.join(' · '),'范围与限制 '+JSON.stringify(r.plan)]
    if (kind==='supplement') {
      content.push('## 补件请求（未发送）',...r.coverage.filter(missingItem).map(i=>row(i).join(' · ')))
    } else {
      content.push('## 核验限制',...r.coverage.filter(i=>missingItem(i)||i.check!=='已核').map(i=>row(i).join(' · ')),
        '已登记 '+r.receipts.length+' 份，未读或不可读 '+r.receipts.filter(i=>i.read_status!=='reviewed').length+' 份。')
      for (const i of issues) {
        content.push('## '+i.category+' · '+i.id+' · '+i.severity,
          '底稿 '+i.source.id+' r'+i.source.revision+' '+i.source.start+'–'+i.source.end+' · '+i.material,
          '判断 '+(i.judgment||'待核')+' · 核验 '+i.verification+' · 影响 '+(i.impact||'待核')+' · 依据 '+(i.basis||'待核'),
          '限制 '+(i.limits||'待核')+' · 处理 '+(i.handling||'待处理')+' · 条件 '+i.actions.join('、')+' · '+(i.cpRef||'')+' '+(i.cpVersion||''))
        if (!management) content.push(JSON.stringify(i))
      }
    }
    const md=content.join('\n\n')
    if (format==='md'||format==='html') {
      const html='<!doctype html><meta charset="utf-8"><pre style="white-space:pre-wrap">'+md.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</pre>'
      return {name,base64:Buffer.from(format==='md'?md:html).toString('base64')}
    }
    const spec=format==='xlsx'?{format,sheets:[{name:'覆盖表',rows:[header,['请求行','版本','要求','期间','覆盖','核验','提供人','时间','交接凭据','原状','方法','限制','备注','材料位置'],...r.coverage.map(row)]},
      {name:'历轮回件',rows:[header,...r.history.map(row)]}]}:{format,content:md}
    const result=await o.get('docs/write/export',spec)
    if (!result.contentBase64) throw new NamedApiError('dependency_invalid','文书服务未返回导出件',502)
    return {name,base64:result.contentBase64}
  })
  register('batch',async(input,o)=>{
    const all=receipts(o.dd.id)
    const ids=input.receiptIds??all.map(r=>r.id)
    if (!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length) throw invalid('请明确选择不重复的收件')
    const columns=input.columns
    if (!Array.isArray(columns)||!columns.length||new Set(columns).size!==columns.length||
        columns.some(c=>typeof c!=='string'||!c.trim())) throw invalid('请填写不重复的目标列')
    const rows=ids.map((id,index)=>{
      const r=all.find(row=>row.id===id)
      if (!r) throw invalid('所选收件不属于本次尽调请求')
      return {row:index+1,receiptId:r.id,id:r.material_id,revision:r.material_revision,title:r.title}
    })
    const id=randomUUID()
    const manifest={id,caseId:o.caseId,requestId:o.dd.id,rows,columns,sent:0,operator:o.actor,
      instructions:'仅核对选定版本。返回 JSON 数组，每行含 row、id、revision、cells，逐列给出 column、value、quote。未知项留待核对。'}
    db.prepare("INSERT INTO dd_batches VALUES(?,?,?,'[]','[]',1)").run(id,o.dd.id,JSON.stringify(manifest))
    return {...state(o.dd.id),batchId:id}
  })
  register('import',async(input,o)=>{
    const batch=state(o.dd.id).batches.find(b=>b.id===input.batchId)
    if (!batch||batch.stale||batch.revision!==input.expectedRevision) throw conflict('请核对批次和材料版本')
    const {rows,columns}=batch.manifest
    const save=()=>{
      o.ensure()
      const updated=db.prepare('UPDATE dd_batches SET results=?,qa_sample_json=?,revision=revision+1 WHERE id=? AND revision=?')
        .run(JSON.stringify(batch.results),JSON.stringify(batch.samples),batch.id,batch.revision)
      if (!updated.changes) throw conflict('批次已更新')
      batch.revision++
    }
    if (input.sample) {
      if (!Array.isArray(input.sample)||!input.sample.length||new Set(input.sample.map(r=>r.row)).size!==input.sample.length) throw invalid('抽样记录不完整')
      const entries=input.sample.map(({row,outcome,reason})=>{
        const r=batch.results.find(result=>result.row===row)
        if (!r || !['error','pass'].includes(outcome) || outcome==='pass' && r.cells.some(c=>!c.matched)) throw invalid('未核实的回收行不能标为抽检正确')
        return {row,outcome,reason:requiredText(reason)}
      })
      for (const entry of entries) {
        const row=rows[entry.row-1]
        await document(o,row.id,row.revision)
      }
      batch.samples.push({entries,operator:o.actor,at:Date.now(),expand:entries.some(e=>e.outcome==='error')})
      save()
    } else {
      const local=input.local===true
      const records=local?rows.filter(r=>!batch.results.some(prev=>prev.row===r.row)):input.results
      if (!Array.isArray(records)||new Set(records.map(r=>r.row)).size!==records.length) throw invalid('导入行号重复或格式错误')
      for (const record of records) {
        const row=rows[record.row-1]
        if (!row || row.row!==record.row || record.id!==row.id || record.revision!==row.revision) throw conflict('结果行与指定材料或版本不符')
        if (batch.results.some(r=>r.row===row.row)) throw conflict('该行已有结果，不能覆盖')
        const doc=await document(o,row.id,row.revision)
        let cells=record.cells
        if (local) {
          cells=columns.map(column=>{
            const pattern=issueRules.find(rule=>rule[0]===column)?.[1]
            const hit=pattern?.exec(doc.content)
            const quote=hit?.[0]??(doc.content.includes(column)?column:'')
            return {column,value:quote?'命中候选':'待核',quote}
          })
        }
        if (!Array.isArray(cells)||new Set(cells.map(c=>c.column)).size!==cells.length||cells.some(c=>!columns.includes(c.column))) throw invalid('结果列与批次不符')
        const result=columns.map(column=>{
          const cell=cells.find(c=>c.column===column)
          const quote=typeof cell?.quote==='string'?cell.quote:''
          const start=quote.trim()?doc.content.indexOf(quote):-1
          return {column,value:cell?.value??null,quote,matched:start>=0,
            source:{id:doc.id,revision:doc.revision,start,end:start<0?null:start+quote.length}}
        })
        batch.results.push({row:row.row,id:row.id,revision:row.revision,origin:local?'local':'manual_import',cells:result})
        if (local) save()
      }
      if (!local) save()
    }
    return state(o.dd.id)
  })
}
