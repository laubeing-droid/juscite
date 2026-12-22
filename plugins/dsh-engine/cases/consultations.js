/** Consultation facts share the case registry; actual receipts live only in calc fees. */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { requireCalendarDate } from './workbench.js'
import { businessRequest } from './leads.js'
const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const day = (value, label) => value === '' || value === undefined ? '' : requireCalendarDate(value, label)
const fields = ['title','party_name','client_id','case_id','lead_id','topic','channel','notes']
const readInput = async (request) => {
  let input
  try { input = await request.json() } catch (error) { if (error instanceof SyntaxError) throw invalid('JSON请求格式错误'); throw error }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请提供咨询资料对象')
  return input
}

export function mountConsultations(ctx, { cases, clients }) {
  const db = cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS consultations(
    id TEXT PRIMARY KEY,title TEXT NOT NULL,party_name TEXT NOT NULL,client_id TEXT NOT NULL,case_id TEXT NOT NULL,lead_id TEXT NOT NULL,topic TEXT NOT NULL,channel TEXT NOT NULL,notes TEXT NOT NULL,
    minutes INTEGER,consulted_on TEXT NOT NULL,quoted_fee_cents TEXT NOT NULL,planned_payment_status TEXT NOT NULL,initial_received_on TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',closed_on TEXT NOT NULL DEFAULT '',fee_id TEXT NOT NULL DEFAULT '',fee_sync TEXT NOT NULL DEFAULT '',fee_error TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS consultations_case ON consultations(case_id,consulted_on)`)
  const get = (id) => {
    const row = db.prepare('SELECT * FROM consultations WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '咨询记录不存在', 404)
    return row
  }
  const transaction = (write) => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = write(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const requireRevision = (current, expected) => {
    if (!Number.isSafeInteger(expected) || expected < 1) throw invalid('修改咨询须携带expectedRevision版本号')
    if (current.revision !== expected) throw new NamedApiError('revision_conflict', '咨询已被另一窗口修改，请刷新核对后保存', 409)
  }
  const save = (input) => {
    const value = Object.fromEntries(fields.map((key) => { if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`); return [key,(input[key] ?? '').trim()] }))
    if (!value.title || !value.party_name) throw invalid('请填写咨询标题和咨询当事人')
    if (value.client_id && !clients.get(value.client_id)) throw invalid('关联当事人不存在')
    if (value.case_id && !cases.get(value.case_id)) throw invalid('关联案件不存在')
    if (value.lead_id && !db.prepare('SELECT id FROM leads WHERE id=?').get(value.lead_id)) throw invalid('关联线索不存在')
    if (input.quoted_fee_cents !== '' && (typeof input.quoted_fee_cents !== 'string' || !/^\d+$/.test(input.quoted_fee_cents))) throw invalid('咨询报价须为整数分字符串；未确认可留空，免费请明确填0')
    if (!['pending','received'].includes(input.planned_payment_status)) throw invalid('请选择待收或已收')
    const received = day(input.initial_received_on,'实际到账日')
    if (input.planned_payment_status === 'received' && (!received || input.quoted_fee_cents === '')) throw invalid('已收须填写实际到账日和明确金额')
    const minutes = input.minutes === '' || input.minutes === undefined || input.minutes === null ? null : input.minutes
    if (minutes !== null && (!Number.isSafeInteger(minutes) || minutes < 0)) throw invalid('咨询时长须为非负整数分钟，未登记可留空')
    Object.assign(value,{minutes,consulted_on:day(input.consulted_on,'咨询日期'),quoted_fee_cents:input.quoted_fee_cents,planned_payment_status:input.planned_payment_status,initial_received_on:input.planned_payment_status === 'received' ? received : ''})
    return transaction(() => {
      const current = input.id ? get(input.id) : null,id = current?.id || `consult_${randomUUID()}`,timestamp = Date.now()
      if (current) {
        requireRevision(current,input.expectedRevision)
        if (current.status === 'closed' && ['quoted_fee_cents','planned_payment_status','initial_received_on','case_id','client_id','lead_id'].some((key) => value[key] !== current[key])) throw invalid('已结咨询的实际收付请在唯一费用台账修改；结案时关联与报价保留原记录')
        if (input.status !== undefined && input.status !== current.status || input.closed_on !== undefined && input.closed_on !== current.closed_on) throw invalid('咨询状态和结案日期通过结案操作记录，不在资料编辑中改写')
        db.prepare(`UPDATE consultations SET ${Object.keys(value).map((key) => `${key}=?`).join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...Object.values(value),timestamp,id)
      } else {
        if (input.status !== undefined && input.status !== 'open' || input.closed_on) throw invalid('新咨询先保存记录，再确认结案入账')
        db.prepare(`INSERT INTO consultations(id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length+3).fill('?').join(',')})`).run(id,...Object.values(value),timestamp,timestamp)
      }
      cases.appendAudit(current?'consultation.update':'consultation.create',id,{caseId:value.case_id,leadId:value.lead_id,consulted_on:value.consulted_on})
      return get(id)
    })
  }
  const feeKey = (row) => `consultation:${row.id}:closed`
  const fees = async (headers, signal) => (await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees',undefined,headers,signal)).records
  const decorate = (row, ledger) => ({...row,fee:ledger?.find((fee) => fee.source_key === feeKey(row)) || null})
  const loadWorkpacks = (id) => {
    try {
      return db.prepare('SELECT * FROM nonlit_workpacks WHERE owner_type=? AND owner_id=? ORDER BY updated_at DESC, id').all('consultation', id)
    } catch { return [] }
  }
  const detail = async (id, headers, signal) => {
    const row = get(id)
    const workpacks = loadWorkpacks(id)
    if (row.status !== 'closed') return {consultation:row,fee:null,workpacks}
    try {
      const value = decorate(row,await fees(headers,signal))
      return {consultation:row,fee:value.fee,workpacks,...(!value.fee?{partial:{fee:row.fee_sync === 'deleted'?'来源费用已删除；重复结案不会复活费用，请在台账复核。':'费用尚未补记或已移出台账，请复核或重试入账。'}}:{})}
    } catch (error) { return {consultation:row,fee:null,workpacks,partial:{fee:`咨询已保存，费用读面暂不可用：${error.message}`}} }
  }
  const close = (input) => transaction(() => {
    const row = get(input.id)
    if (row.status === 'closed') return row
    requireRevision(row,input.expectedRevision)
    const closed = requireCalendarDate(input.closed_on,'实际结案日期')
    if (!row.quoted_fee_cents) throw invalid('结案入账前请确认咨询费；免费也须明确填写0')
    db.prepare("UPDATE consultations SET status='closed',closed_on=?,fee_sync='pending',fee_error='',revision=revision+1,updated_at=? WHERE id=?").run(closed,Date.now(),row.id)
    cases.appendAudit('consultation.close',row.id,{closed_on:closed,caseId:row.case_id})
    return get(row.id)
  })
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({path:`/api/juscite-cases/consultations${path}`,methods,requestBody:'buffered',async fetch(request){
    try { const headers={...(ctx.connection.requestHeaders?.()??{})};if(request.signal.aborted)throw invalid('操作已取消，未保存');return Response.json({ok:true,...await handler(request,headers)},{headers:{'cache-control':'no-store'}}) }
    catch(error){return Response.json({ok:false,code:error.code||'internal_error',message:error.message,...(error.extra||{})},{status:error.status||500})}
  }}))
  route('', ['GET','HEAD'], async(request,headers) => {
    const q = new URL(request.url).searchParams,query=(q.get('q')||'').toLocaleLowerCase(),status=q.get('status')||'',caseId=q.get('case_id')
    if (status && !['open','closed'].includes(status)) throw invalid('咨询状态无效')
    const records=db.prepare('SELECT * FROM consultations ORDER BY updated_at DESC,id').all().filter(row=>(!status||row.status===status)&&(caseId===null||row.case_id===caseId)&&(!query||[row.title,row.party_name,row.topic,row.notes].some(value=>value.toLocaleLowerCase().includes(query))))
    let ledger,partial
    if (records.some(row=>row.status==='closed'))try{ledger=await fees(headers,request.signal)}catch(error){partial={fee:`咨询已保存，实际收付暂不可读：${error.message}`}}
    return {records:records.map(row=>decorate(row,ledger)),...(partial?{partial}:{})}
  })
  route('/item',['GET','HEAD'],(request,headers)=>{const q=new URL(request.url).searchParams;return q.get('source_only')==='true'?{consultation:get(q.get('id'))}:detail(q.get('id'),headers,request.signal)})
  route('/save',['POST'],async(request,headers)=>detail(save(await readInput(request)).id,headers,request.signal))
  route('/close',['POST'],async(request,headers)=>{
    const row=close(await readInput(request))
    let record,created=false,deleted=false,error
    try {
      const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees/source-close',{source_type:'consultation',source_id:row.id,name:`咨询费：${row.title}`,amount_cents:row.quoted_fee_cents,closed_on:row.closed_on,...(row.planned_payment_status==='received'?{received_on:row.initial_received_on}:{}),case_id:row.case_id,notes:`咨询结案来源；咨询日期${row.consulted_on||'未登记'}，费用发生年按实际结案入账日。`},headers,request.signal)
      if (typeof result.record?.id!=='string'||!result.record.id) throw new NamedApiError('dependency_invalid','费用接口未返回真实记录',502)
      record=result.record;created=result.created;deleted=!!result.deleted
    } catch(failure){error=`咨询已结案，费用待补记：${failure.message}；可重试，不会重复入账。`}
    const feeId=record?.id||get(row.id).fee_id,sync=error?'pending':deleted?'deleted':'ready',message=error||''
    db.prepare('UPDATE consultations SET fee_id=?,fee_sync=?,fee_error=?,revision=revision+1,updated_at=? WHERE id=? AND (fee_id<>? OR fee_sync<>? OR fee_error<>?)').run(feeId,sync,message,Date.now(),row.id,feeId,sync,message)
    return {consultation:get(row.id),fee:deleted?null:record||null,fee_created:created,...(error||deleted?{partial:{fee:error||'来源费用已删除，重复结案不复活。'}}:{})}
  })
  route('/fee-state',['POST'],async(request,headers)=>{
    const input=await readInput(request),row=get(input.id)
    if(row.status!=='closed')throw invalid('咨询尚未结案入账')
    const current=(await fees(headers,request.signal)).find(fee=>fee.source_key===feeKey(row))
    if(!current)throw new NamedApiError('not_found','来源费用未补记或已删除，请先复核台账',404)
    const result=await businessRequest('/v1/dsh/plugin-api/api/juscite-calc/fees/state',{id:current.id,expected_revision:input.expectedFeeRevision,status:input.status,received_on:input.received_on},headers,request.signal)
    return {consultation:row,fee:result.record}
  })
}
