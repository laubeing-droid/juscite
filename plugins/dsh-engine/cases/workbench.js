/** #143/#167: case workbench on the existing registry DB and stage table. */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'

export const CASE_COLUMNS = {
  case_type: "TEXT NOT NULL DEFAULT ''", cause: "TEXT NOT NULL DEFAULT ''",
  court: "TEXT NOT NULL DEFAULT ''", our_role: "TEXT NOT NULL DEFAULT ''",
  procedure_code: "TEXT NOT NULL DEFAULT ''",
  opponent: "TEXT NOT NULL DEFAULT ''", amount_cents: 'INTEGER NOT NULL DEFAULT 0',
  agency_fee_cents: "TEXT NOT NULL DEFAULT ''",
  opened_on: "TEXT NOT NULL DEFAULT ''", closed_on: "TEXT NOT NULL DEFAULT ''",
  case_status: "TEXT NOT NULL DEFAULT 'draft'",
}
export const PROCEDURES = {
  civil_first: '民事一审', civil_second: '民事二审', civil_retrial: '民事再审',
  criminal_investigation: '刑事侦查', criminal_prosecution: '刑事审查起诉',
  criminal_first: '刑事一审', criminal_second: '刑事二审',
  administrative_first: '行政一审', administrative_second: '行政二审',
  labour_arbitration: '劳动仲裁', commercial_arbitration: '商事仲裁',
  enforcement: '强制执行', nonlitigation: '非诉专项',
}
const COMMON_NODES = ['收案核对', '利益冲突复核', '委托手续', '建立案卷目录', '事实整理', '证据登记',
  '受理机关核对', '费用核对', '工作计划', '文书初稿', '独立复核', '材料提交', '办理回执',
  '送达记录', '程序期限确认', '材料补充', '沟通记录', '办理准备', '办理记录',
  '结果接收', '救济或后续方案评估', '履行跟进', '结案归档']
const PROCEDURE_NODES = {
  civil_first: { 12: '立案回执', 17: '开庭准备', 18: '庭审记录', 19: '裁判接收' },
  civil_second: { 9: '上诉或答辩文书', 12: '二审受理回执', 17: '二审准备', 18: '二审办理记录' },
  civil_retrial: { 9: '再审申请或答辩', 12: '再审审查记录', 18: '再审办理记录' },
  criminal_investigation: { 5: '线索与材料登记', 9: '会见及法律意见', 17: '会见准备', 18: '会见记录' },
  criminal_prosecution: { 5: '阅卷材料登记', 9: '审查起诉法律意见', 18: '阅卷与沟通记录' },
  criminal_first: { 9: '辩护或代理意见', 17: '刑事庭审准备', 18: '刑事庭审记录' },
  criminal_second: { 9: '刑事二审意见', 17: '二审办理准备', 18: '二审办理记录' },
  administrative_first: { 9: '行政起诉或答辩', 17: '行政庭审准备', 18: '行政庭审记录' },
  administrative_second: { 9: '行政上诉或答辩', 17: '行政二审准备', 18: '行政二审记录' },
  labour_arbitration: { 9: '仲裁申请或答辩', 17: '仲裁开庭准备', 18: '仲裁庭审记录' },
  commercial_arbitration: { 6: '仲裁条款与机构核对', 9: '商事仲裁文书', 18: '商事仲裁记录' },
  enforcement: { 5: '执行依据与财产线索', 9: '执行申请或异议', 18: '执行进展记录' },
  nonlitigation: { 6: '项目范围核对', 9: '服务成果初稿', 18: '服务交付记录', 19: '委托人反馈' },
}
const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
export function requireCalendarDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(`${label} 不是有效日期`)
  const date = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid(`${label} 不是有效日期`)
  return value
}
function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请填写案件信息')
  for (const key of ['title', 'party', 'case_type', 'our_role']) {
    if (typeof input[key] !== 'string' || !input[key].trim()) throw invalid(`案件字段 ${key} 必须填写`)
  }
  if (!Object.hasOwn(PROCEDURES, input.case_type)) throw invalid('案件程序类型不在清单内')
  if (!['draft', 'active', 'closed', 'archived'].includes(input.case_status)) throw invalid('案件状态无效')
  if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents < 0) throw invalid('标的额必须按非负整数分提交')
  if (input.agency_fee_cents !== undefined && input.agency_fee_cents !== '' && (typeof input.agency_fee_cents !== 'string' || !/^\d+$/.test(input.agency_fee_cents))) throw invalid('约定代理费须为整数分字符串，与标的额分别登记')
  for (const key of ['caseNo', 'owner', ...Object.keys(CASE_COLUMNS).filter((k) => k !== 'amount_cents')]) {
    if (input[key] !== undefined && typeof input[key] !== 'string' && !(input[key] === null && ['caseNo','owner'].includes(key))) throw invalid(`案件字段 ${key} 必须是文本`)
  }
  for (const key of ['opened_on', 'closed_on']) {
    if (!input[key]) continue
    requireCalendarDate(input[key], key === 'opened_on' ? '收案日期' : '结案日期')
  }
  if (input.case_status === 'closed' && !input.closed_on) throw invalid('结案请填写结案日期')
}

export function createCaseWorkbench(cases, clients) {
  const db = cases.db
  const detail = (id) => {
    const row = cases.get(id)
    if (!row) throw new NamedApiError('not_found', '案件不存在', 404)
    return { case: row, nodes: cases.listStages(id), parties: cases.listParties(id), notes: cases.listNotes(id) }
  }
  function gate(input) {
    if (input.case_status !== 'active') return null
    if (!input.opponent?.trim()) throw invalid('收案前请填写对方主体并完成冲突检查；信息未齐可先存草稿')
    const check = cases.checkConflict(input.opponent.trim(), clients.names())
    if ((check.hitParty || check.hitSource) && !(input.conflictReviewed === true && typeof input.conflictReason === 'string' && input.conflictReason.trim())) {
      throw new NamedApiError('conflict', '命中冲突线索，请进行专业复核并记录理由后再收案', 409, { check })
    }
    return check
  }
  return {
    detail,
    list({ query = '', status = '', court = '', our_role = '' } = {}) {
      const needle = query.trim().toLowerCase()
      const rows = db.prepare('SELECT id FROM cases ORDER BY updated_at DESC, id').all().map((r) => cases.get(r.id))
      return rows.filter((r) => (!status || r.case_status === status) && (!court || r.court === court) && (!our_role || r.our_role === our_role) && (!needle || [r.title, r.caseNo, r.party, r.court, r.owner].some((v) => String(v ?? '').toLowerCase().includes(needle))))
    },
    save(input) {
      validate(input)
      if (input.id && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)) throw invalid('编辑案件必须携带读取时的版本号')
      const isNew = !input.id
      const write = () => {
        const current = isNew ? undefined : cases.get(input.id)
        if (!isNew && !current) throw new NamedApiError('not_found', '案件不存在', 404)
        const sameIntake = current?.case_status === 'active' && current.party === input.party.trim() && current.opponent === (input.opponent || '')
        const check = sameIntake ? null : gate(input)
        const row = isNew ? cases.create({ title: input.title.trim(), party: input.party.trim(), caseNo: input.caseNo || null, owner: input.owner || null }) : current
        if (!row) throw new NamedApiError('not_found', '案件不存在', 404)
        db.prepare(`UPDATE cases SET title=?,party=?,case_no=?,owner=?,${Object.keys(CASE_COLUMNS).map((k) => `${k}=?`).join(',')},updated_at=?,revision=revision+? WHERE id=?`)
          .run(input.title.trim(), input.party.trim(), input.caseNo || null, input.owner || null,
            ...Object.keys(CASE_COLUMNS).map((k) => input[k] ?? (k === 'agency_fee_cents' ? current?.agency_fee_cents ?? '' : k === 'amount_cents' ? 0 : '')), Date.now(), isNew ? 0 : 1, row.id)
        if (isNew || current.case_type !== input.case_type) {
          const insert = db.prepare("INSERT INTO case_stage_events(id,case_id,name,status,due_date,completed_at,created_at) VALUES(?,?,?,'open',NULL,NULL,?)")
          const createdAt = Date.now()
          COMMON_NODES.forEach((name, index) => insert.run(`stage_${row.id}_${String(index).padStart(2, '0')}_${randomUUID()}`, row.id, `${isNew ? '' : PROCEDURES[input.case_type] + '：'}${PROCEDURE_NODES[input.case_type][index] || name}`, createdAt))
        }
        const party = db.prepare(`INSERT INTO case_parties(id,case_id,name,role,client_name,created_at) VALUES(?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name,client_name=excluded.client_name`)
        party.run(`party_primary_${row.id}`, row.id, input.party.trim(), 'CLIENT', input.party.trim(), Date.now())
        if (input.opponent?.trim()) party.run(`party_opponent_${row.id}`, row.id, input.opponent.trim(), 'OPPOSING_PARTY', null, Date.now())
        else db.prepare('DELETE FROM case_parties WHERE id=? AND case_id=?').run(`party_opponent_${row.id}`, row.id)
        cases.appendAudit(isNew ? 'case.workbench.create' : 'case.workbench.update', row.id, {
          procedure: input.case_type, conflictCheck: check?.id ?? null, professionalReview: input.conflictReviewed === true,
          reviewReason: input.conflictReason || '', deadlineRulesApplied: false,
          caseStatus:input.case_status,openedOn:input.opened_on||'',closedOn:input.closed_on||'',
          ...(current?{previousCaseStatus:current.case_status,previousClosedOn:current.closed_on}:{}),
          ...(current && (current.party !== input.party.trim() || current.opponent !== (input.opponent || ''))
            ? { previousParties: { party: current.party, opponent: current.opponent } } : {}),
        })
        return detail(row.id)
      }
      if (!isNew) return cases.mutateCase(input.id, input.expectedRevision, write)
      if (db.isTransaction) return write()
      db.exec('BEGIN IMMEDIATE')
      try { const result = write(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error }
    },
  }
}

export function mountCaseWorkbench(ctx, { cases, clients }) {
  const service = createCaseWorkbench(cases, clients)
  const requests=new Set(),controllers=new Set();let closing=false
  const headers=()=>({...ctx.connection.requestHeaders?.()??{}})
  const syncFee=async(id,requestHeaders,signal)=>{
    const row=service.detail(id).case
    if(!['closed','archived'].includes(row.case_status)||!row.closed_on)throw invalid('案件须先持久保存实际结案状态及结案日期，不提前入账')
    let record,created=false,deleted=false,error=''
    if(row.agency_fee_cents==='')error='约定代理费尚未确认，未以标的额代替；请先在案件主档确认代理费，无偿须明确填0。'
    else try{
      const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees/source-close',{source_type:'case',source_id:row.id,name:'案件代理费：'+row.title,amount_cents:row.agency_fee_cents,closed_on:row.closed_on,case_id:row.id,notes:'案件真实结案来源；默认应收，实际到账在唯一费用台账登记。'},requestHeaders,signal)
      if(typeof result.record?.id!=='string'||!result.record.id)throw new NamedApiError('dependency_invalid','费用拥有者未返回真实记录',502)
      record=result.record;created=!!result.created;deleted=!!result.deleted
    }catch(failure){error='案件已保存结案，代理费尚待入账：'+failure.message+'；可重试，不重复登记来源费用。'}
    const sync=error?'pending':deleted?'deleted':'ready'
    cases.db.prepare('UPDATE cases SET closure_fee_id=COALESCE(NULLIF(?,\'\'),closure_fee_id),closure_fee_sync=?,closure_fee_error=? WHERE id=?').run(record?.id||'',sync,error,row.id)
    if(row.closureFee.id!==(record?.id||row.closureFee.id)||row.closureFee.sync!==sync||row.closureFee.error!==error)cases.appendAudit('case.closure-fee.link',row.id,{feeId:record?.id||row.closureFee.id,sync,created,deleted})
    return{...service.detail(row.id),fee:deleted?null:record||null,fee_created:created,fee_deleted:deleted,...(error||deleted||record&&BigInt(record.amount_cents)!==BigInt(row.agency_fee_cents)?{partial:{fee:error||(deleted?'来源费用已由用户删除，重试不复活；请在费用台账复核。':'实际台账金额与当前约定不同，本次保留原费用，变更请在唯一台账复核。')}}:{})}
  }
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/workbench${path}`, methods, requestBody: 'buffered',
    fetch(request) {
      const controller=new AbortController();controllers.add(controller)
      const action=(async()=>{try{if(closing)throw new NamedApiError('case_closing','案件服务正在退出',503);return json(await handler(request,AbortSignal.any([request.signal,controller.signal])))}catch(error){return json({code:error.code||'internal_error',message:error.message,...(error.extra||{})},error instanceof SyntaxError?400:error.status||500)}})()
      requests.add(action);action.finally(()=>{requests.delete(action);controllers.delete(controller)});return action
    },
  }))
  route('/meta', ['GET', 'HEAD'], () => ({ procedures: PROCEDURES, nodesAreWorkChecklist: true, automaticLegalDeadlines: false }))
  route('/cases', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const rows = service.list({ query: q.get('q') || '', status: q.get('status') || '', court: q.get('court') || '', our_role: q.get('our_role') || '' })
    return { cases: rows, count: rows.length }
  })
  route('/case', ['GET', 'HEAD'], (request) => service.detail(new URL(request.url).searchParams.get('id')))
  route('/save', ['POST'], async(request,signal)=>{const requestHeaders=headers(),result=service.save(await request.json());return['closed','archived'].includes(result.case.case_status)&&result.case.closed_on?syncFee(result.case.id,requestHeaders,signal):result})
  route('/closure-fee',['GET','HEAD','POST'],async(request,signal)=>{
    const requestHeaders=headers()
    if(request.method==='POST'){const input=await request.json();if(typeof input?.id!=='string'||!input.id)throw invalid('请指定真实案件');return syncFee(input.id,requestHeaders,signal)}
    const result=service.detail(new URL(request.url).searchParams.get('id')),row=result.case
    try{const records=(await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees',undefined,requestHeaders,signal)).records,fee=records.find(value=>value.source_key===`case:${row.id}:closed`);return{fee:fee||null,fee_deleted:row.closureFee.sync==='deleted',...(fee&&row.agency_fee_cents!==''&&BigInt(fee.amount_cents)!==BigInt(row.agency_fee_cents)?{partial:{fee:'实际台账金额与当前约定不同，本次保留原费用，变更请在唯一台账复核。'}}:!fee&&['closed','archived'].includes(row.case_status)?{partial:{fee:row.closureFee.sync==='deleted'?'来源费用已删除，重复结案不会恢复。':row.closureFee.error||'结案来源费用尚未补记或已移出台账，请复核或重试。'}}:{})}}
    catch(error){return{fee:null,partial:{fee:'案件可读取，实际费用读面暂不可用：'+error.message}}}
  })
  ctx.effect(()=>async()=>{closing=true;for(const controller of controllers)controller.abort();await Promise.all([...requests])})
  return service
}

/** Same live registry, no dashboard snapshot or replacement legal-deadline source. */
export function mountCaseDashboard(ctx,{cases},leads) {
  ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/dashboard-summary',methods:['GET','HEAD'],async fetch(request){
    try{
      const q=new URL(request.url).searchParams,asOf=requireCalendarDate(q.get('asOf')||new Date().toLocaleDateString('sv-SE'),'汇总日期'),monthIndex=Number(asOf.slice(0,4))*12+Number(asOf.slice(5,7))-1
      const monthOf=index=>`${String(Math.floor(index/12)).padStart(4,'0')}-${String(index%12+1).padStart(2,'0')}`
      const fromMonth=q.get('fromMonth')||monthOf(monthIndex-5)
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(fromMonth)||fromMonth>asOf.slice(0,7))throw invalid('起始月份须为不晚于汇总日期的YYYY-MM')
      const rows=cases.db.prepare('SELECT * FROM cases').all(),nodes=cases.db.prepare('SELECT n.* FROM case_stage_events n JOIN cases c ON c.id=n.case_id').all()
      const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value
      const byStatus=Object.fromEntries(['draft','active','closed','archived'].map(status=>[status,rows.filter(row=>row.case_status===status).length]))
      const group=field=>Object.entries(rows.reduce((all,row)=>{if(row[field])all[row[field]]=(all[row[field]]||0)+1;return all},Object.create(null))).map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'zh-CN'))
      const monthly=[],firstIndex=Number(fromMonth.slice(0,4))*12+Number(fromMonth.slice(5,7))-1
      for(let index=firstIndex;index<=monthIndex;index++){const month=monthOf(index);monthly.push({month,opened:rows.filter(row=>validDate(row.opened_on)&&row.opened_on<=asOf&&row.opened_on.startsWith(month)).length,closed:rows.filter(row=>validDate(row.closed_on)&&row.closed_on<=asOf&&row.closed_on.startsWith(month)).length})}
      const open=nodes.filter(row=>row.status==='open'),dated=open.filter(row=>validDate(row.due_date)),last=new Date(asOf+'T00:00:00Z');last.setUTCDate(last.getUTCDate()+7);const windowEnd=last.toISOString().slice(0,10)
      const attention={overdue:dated.filter(row=>row.due_date<asOf).length,today:dated.filter(row=>row.due_date===asOf).length,next7:dated.filter(row=>row.due_date>asOf&&row.due_date<=windowEnd).length,windowEnd};attention.total=attention.overdue+attention.today+attention.next7
      const leadStats=leads.statistics({asOf}),activeLeads=leads.list().filter(row=>['lead','prospect'].includes(row.status))
      const partial={cases:{missingOpenedOn:rows.filter(row=>!row.opened_on).length,invalidOpenedOn:rows.filter(row=>row.opened_on&&!validDate(row.opened_on)).length,missingClosedOn:rows.filter(row=>['closed','archived'].includes(row.case_status)&&!row.closed_on).length,invalidClosedOn:rows.filter(row=>row.closed_on&&!validDate(row.closed_on)).length,missingCourt:rows.filter(row=>!row.court).length,missingOurRole:rows.filter(row=>!row.our_role).length,missingCaseType:rows.filter(row=>!row.case_type).length,unknownStatus:rows.filter(row=>!Object.hasOwn(byStatus,row.case_status)).length},nodes:{missingDueDate:open.filter(row=>!row.due_date).length,invalidDueDate:open.filter(row=>row.due_date&&!validDate(row.due_date)).length},leads:{missingNextFollowUp:activeLeads.filter(row=>!row.next_follow_up).length}}
      return Response.json({ok:true,asOf,fromMonth,realtime:true,cases:{total:rows.length,byStatus,byType:group('case_type'),monthly,courtTop:group('court').slice(0,5),ourRoleTop:group('our_role').slice(0,5),dateBasis:'当前明确登记opened_on/closed_on，不以created_at补日期，不重建历史状态'},nodes:{total:nodes.length,done:nodes.filter(row=>row.status==='done').length,open:open.length,attention,scope:'全部案件的工作清单；仅open且明确有效due_date进入关注窗口，不是法定期限，不因案件结束推定节点完成'},leads:leadStats,partial},{headers:{'cache-control':'no-store'}})
    }catch(error){return json({ok:false,code:error.code||'internal_error',message:error.message},error.status||500)}
  }}))
}
