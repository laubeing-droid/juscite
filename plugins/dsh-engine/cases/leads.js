/** Prospective matters stay in the existing registry; conversion reuses its case writer. */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { requireCalendarDate, PROCEDURES } from './workbench.js'

export const LEAD_STAGES = { lead: '潜在线索', prospect: '意向沟通', converted: '已委托', lost: '已流失' }
const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const today = () => new Date().toLocaleDateString('sv-SE')
const textFields = ['title', 'contact_name', 'phone', 'source', 'owner', 'party', 'caseNo', 'case_type', 'cause', 'court', 'our_role', 'opponent', 'note', 'client_id']
const date = (value, label) => value === '' || value === undefined ? '' : requireCalendarDate(value, label)
const object = (value) => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('请提供资料对象'); return value }
const readInput = async (request) => {
  try { return object(await request.json()) } catch (error) { if (error instanceof SyntaxError) throw invalid('JSON请求格式错误，请重新提交资料'); throw error }
}

/** Fixed loopback only; admitted account cookie is captured once by the caller. */
export async function businessRequest(path, body, requestHeaders, signal, method) {
  if (method !== undefined && (method !== 'PATCH' || !/^\/v1\/threads\/[A-Za-z0-9_-]+$/.test(path))) throw invalid('会话绑定路径无效')
  if (!process.env.JUSCITE_RUNTIME_URL) throw new NamedApiError('dependency_unavailable', '本机业务接口未接通', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new NamedApiError('dependency_unavailable', '业务请求仅允许本机127.0.0.1', 503)
  const headers = { 'content-type': 'application/json' }, cookie = new Headers(requestHeaders).get('cookie')
  if (cookie) headers.cookie = cookie
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, redirect: 'error' })
  const result = await response.json()
  if (!response.ok) throw new NamedApiError(result.code || 'dependency_unavailable', typeof result.error === 'string' ? result.error : result.error?.message || result.message || `业务接口HTTP ${response.status}`, response.status)
  return result
}

export function createLeadWorkspace({ cases, clients }, workbench) {
  const db = cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS leads (
    id TEXT PRIMARY KEY,title TEXT NOT NULL,contact_name TEXT NOT NULL,phone TEXT NOT NULL,source TEXT NOT NULL,owner TEXT NOT NULL,
    party TEXT NOT NULL,caseNo TEXT NOT NULL,case_type TEXT NOT NULL,cause TEXT NOT NULL,court TEXT NOT NULL,our_role TEXT NOT NULL,opponent TEXT NOT NULL,note TEXT NOT NULL,client_id TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,agency_fee_cents TEXT NOT NULL,status TEXT NOT NULL,registered_on TEXT NOT NULL,next_follow_up TEXT NOT NULL,opened_on TEXT NOT NULL,
    case_id TEXT NOT NULL DEFAULT '',task_id TEXT NOT NULL DEFAULT '',task_status TEXT NOT NULL DEFAULT '',task_error TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lead_followups(id TEXT PRIMARY KEY,lead_id TEXT NOT NULL,body TEXT NOT NULL,followed_on TEXT NOT NULL,next_follow_up TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS lead_followups_lead ON lead_followups(lead_id,created_at)`)
  const get = (id) => {
    const row = db.prepare('SELECT * FROM leads WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '案源线索不存在', 404)
    return row
  }
  const revision = (row, expected) => {
    if (!Number.isSafeInteger(expected) || expected < 1) throw invalid('编辑线索须携带expectedRevision版本号')
    if (row.revision !== expected) throw new NamedApiError('revision_conflict', '线索已被另一窗口修改，请刷新核对', 409, { current: row.revision, submitted: expected })
  }
  const transaction = (write) => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = write(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const detail = (id) => ({ lead: get(id), follows: db.prepare('SELECT * FROM lead_followups WHERE lead_id=? ORDER BY created_at DESC,id').all(id) })
  const list = ({ query = '', status = '', year = '', caseId = '' } = {}) => {
    const needle = query.trim().toLocaleLowerCase()
    return db.prepare('SELECT * FROM leads ORDER BY updated_at DESC,id').all().filter((row) => (!status || row.status === status) && (!year || row.registered_on.startsWith(year)) && (!caseId || row.case_id === caseId) && (!needle || [row.title,row.contact_name,row.phone,row.party,row.source].some((value) => value.toLocaleLowerCase().includes(needle))))
  }
  return {
    get, detail, list,
    statistics(options = {}) {
      const rows = list(options), counts = Object.fromEntries(Object.keys(LEAD_STAGES).map((stage) => [stage, rows.filter((row) => row.status === stage).length])), asOf=options.asOf?requireCalendarDate(options.asOf,'案源汇总日期'):today()
      return { status: 'AVAILABLE', denominator: rows.length, converted: counts.converted, stages: counts, stage_labels: LEAD_STAGES, years: [...new Set(list({ ...options, year: '' }).map((row) => row.registered_on.slice(0,4)))].sort(), overdue: rows.filter((row) => ['lead','prospect'].includes(row.status) && row.next_follow_up && row.next_follow_up < asOf).length,
        conversion_percent: rows.length ? `${Math.floor(counts.converted * 10000 / rows.length) / 100}` : null, date_basis: 'registered_on', boundary: '以实际登记的案源线索为分母，以完成委托转换并关联案件的线索为分子；按线索登记年筛选，零分母不推定转化率。' }
    },
    save(input) {
      object(input)
      const value = Object.fromEntries(textFields.map((key) => { if (input[key] !== undefined && typeof input[key] !== 'string') throw invalid(`${key}须为文本`); return [key, (input[key] ?? '').trim()] }))
      if (!value.title || !value.contact_name) throw invalid('请填写线索标题和联系人姓名')
      if (!Object.hasOwn(LEAD_STAGES, input.status) || input.status === 'converted' && !input.id) throw invalid('线索阶段无效；已委托须通过办理委托转换')
      if (value.case_type && !Object.hasOwn(PROCEDURES, value.case_type)) throw invalid('案件程序类型无效')
      if (!Number.isSafeInteger(input.amount_cents) || input.amount_cents < 0) throw invalid('标的额须为非负整数分')
      if (input.agency_fee_cents !== undefined && input.agency_fee_cents !== '' && (typeof input.agency_fee_cents !== 'string' || !/^\d+$/.test(input.agency_fee_cents))) throw invalid('代理费须为整数分字符串，与案件标的额分开')
      if (value.client_id && !clients.get(value.client_id)) throw invalid('关联当事人不存在')
      Object.assign(value, { amount_cents: input.amount_cents, agency_fee_cents: input.agency_fee_cents || '', status: input.status,
        registered_on: requireCalendarDate(input.registered_on, '线索登记日'), next_follow_up: date(input.next_follow_up, '下次跟进日'), opened_on: date(input.opened_on, '拟收案日') })
      return transaction(() => {
        const current = input.id ? get(input.id) : null, id = current?.id || `lead_${randomUUID()}`, timestamp = Date.now()
        if (current) {
          revision(current, input.expectedRevision)
          if (current.case_id && (value.status !== 'converted' || textFields.filter((key) => ['party','caseNo','case_type','cause','court','our_role','opponent'].includes(key)).some((key) => value[key] !== current[key]) || value.amount_cents !== current.amount_cents || value.agency_fee_cents !== current.agency_fee_cents)) throw invalid('已委托线索的案件信息请到关联案件修改，保留转换时字段记录')
          if (!current.case_id && value.status === 'converted') throw invalid('须通过办理委托关联案件，不能直接改为已委托')
          db.prepare(`UPDATE leads SET ${Object.keys(value).map((key) => `${key}=?`).join(',')},updated_at=?,revision=revision+1 WHERE id=?`).run(...Object.values(value), timestamp, id)
        } else db.prepare(`INSERT INTO leads(id,${Object.keys(value).join(',')},created_at,updated_at) VALUES(${Array(Object.keys(value).length + 3).fill('?').join(',')})`).run(id, ...Object.values(value), timestamp, timestamp)
        cases.appendAudit(current ? 'lead.update' : 'lead.create', id, { stage: value.status, caseId: current?.case_id || '' })
        return detail(id)
      })
    },
    follow(input) {
      object(input)
      if (typeof input.body !== 'string' || !input.body.trim()) throw invalid('请填写本次跟进内容')
      const followed = requireCalendarDate(input.followed_on, '跟进日期'), next = date(input.next_follow_up, '下次跟进日')
      return transaction(() => {
        const row = get(input.id); revision(row, input.expectedRevision)
        db.prepare('INSERT INTO lead_followups VALUES(?,?,?,?,?,?)').run(`follow_${randomUUID()}`, row.id, input.body.trim(), followed, next, Date.now())
        db.prepare('UPDATE leads SET next_follow_up=?,revision=revision+1,updated_at=? WHERE id=?').run(next, Date.now(), row.id)
        cases.appendAudit('lead.follow', row.id, { followed_on: followed, next_follow_up: next })
        return detail(row.id)
      })
    },
    convert(input) {
      object(input)
      return transaction(() => {
        const row = get(input.id)
        if (row.case_id) return { ...detail(row.id), ...workbench.detail(row.case_id), created: false }
        revision(row, input.expectedRevision)
        if (!['lead','prospect'].includes(row.status)) throw invalid('只有潜在线索或意向线索可以办理委托')
        const value = workbench.save({ ...row, id: undefined, caseNo: row.caseNo, case_status: 'active', opened_on: row.opened_on || today(), closed_on: '', conflictReviewed: input.conflictReviewed, conflictReason: input.conflictReason })
        db.prepare("UPDATE leads SET case_id=?,status='converted',task_status='pending',task_error='',revision=revision+1,updated_at=? WHERE id=?").run(value.case.id, Date.now(), row.id)
        cases.appendAudit('lead.convert', row.id, { caseId: value.case.id, amount_cents: row.amount_cents, agency_fee_cents: row.agency_fee_cents })
        return { ...detail(row.id), ...value, created: true }
      })
    },
    recordTask(id, task, error) {
      const taskId = task?.id || get(id).task_id
      db.prepare('UPDATE leads SET task_id=?,task_status=?,task_error=?,revision=revision+1,updated_at=? WHERE id=?').run(taskId, taskId ? 'ready' : 'pending', error || '', Date.now(), id)
      return detail(id)
    },
  }
}

export function mountLeadWorkspace(ctx, registry, workbench, {mailSources,intakeSources}={}) {
  const service = createLeadWorkspace(registry, workbench)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({ path: `/api/juscite-cases${path}`, methods, requestBody: 'buffered', async fetch(request) {
    try {
      const headers = { ...(ctx.connection.requestHeaders?.() ?? {}) }
      if (request.signal.aborted) throw invalid('操作已取消，未保存')
      return Response.json(await handler(request, headers), { headers: { 'cache-control': 'no-store' } })
    } catch (error) { return Response.json({ ok: false, code: error.code || 'internal_error', message: error.message, ...(error.extra || {}) }, { status: error.status || 500 }) }
  } }))
  const options = (request) => {
    const q = new URL(request.url).searchParams, year = q.get('year') || '', status = q.get('status') || ''
    if (year && !/^\d{4}$/.test(year)) throw invalid('年份须为四位数字')
    if (status && !Object.hasOwn(LEAD_STAGES, status)) throw invalid('案源阶段无效')
    return { query: q.get('q') || '', status, year, caseId: q.get('case_id') || '' }
  }
  route('/leads', ['GET','HEAD'], (request) => ({ ok: true, records: service.list(options(request)), statistics: service.statistics({ ...options(request), status: '' }), stages: LEAD_STAGES }))
  route('/leads/item', ['GET','HEAD'], (request) => ({ ok: true, ...service.detail(new URL(request.url).searchParams.get('id')) }))
  route('/leads/statistics', ['GET','HEAD'], (request) => ({ ok: true, ...service.statistics(options(request)) }))
  route('/leads/save', ['POST'], async (request) => ({ ok: true, ...service.save(await readInput(request)) }))
  route('/leads/follow', ['POST'], async (request) => ({ ok: true, ...service.follow(await readInput(request)) }))
  route('/leads/convert', ['POST'], async (request, headers) => {
    const result = service.convert(await readInput(request))
    let task, failure
    try {
      task = (await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks/derive', { origin: { kind: 'lead-action', id: result.lead.id, action: 'retainer' }, title: `委托手续核对：${result.case.title}`, caseId: result.case.id, priority: 'normal' }, headers, request.signal)).task
      if (typeof task?.id !== 'string' || !task.id) throw new NamedApiError('dependency_invalid', '派生待办接口未返回实际任务', 502)
    }
    catch (error) { failure = `案件已保存，委托待办尚未完成：${error.message}；请重试办理委托，不会重复建案。` }
    return { ok: true, ...result, ...service.recordTask(result.lead.id, task, failure), task: task || null, ...(failure ? { partial: { task: failure } } : {}) }
  })
  route('/notification-sources', ['GET','HEAD'], request => registry.access.route('/notification-sources',request,()=>{
    const active = service.list().filter((row) => ['lead','prospect'].includes(row.status)), missing = active.filter((row) => !row.next_follow_up).length
    const incoming=mailSources?.()||{available:false,mail:[],partial:'尚无已认证邮箱导入源'}
    const incomingIntake=intakeSources?.()||{available:false,intake:[],partial:'来件提醒源尚在内部施工'}
    if(registry.access.team) {
      const intake=incomingIntake.intake.filter(row=>registry.access.visible(row.caseId))
      const mail=incoming.mail.filter(row=>registry.access.visible(row.caseId))
      const lead=active.filter(row=>registry.access.visible(row.case_id)&&row.next_follow_up)
        .map(row=>({id:row.id,title:row.title,nextFollowUp:row.next_follow_up,caseId:row.case_id,status:row.status,route:'case-leads'}))
      return {ok:true,available:{intake:incomingIntake.available,mail:!!mail.length,lead:true},intake,mail,lead,
        partial:{lead:{status:'PARTIAL'},intake:{status:'PARTIAL'},mail:{status:'PARTIAL'}}}
    }
    return { ok: true, available: { intake: incomingIntake.available, lead: true, mail: incoming.available }, intake: incomingIntake.intake, mail: incoming.mail, lead: active.filter((row) => row.next_follow_up).map((row) => ({ id: row.id, title: row.title, nextFollowUp: row.next_follow_up, caseId: row.case_id, status: row.status, route: 'case-leads' })),
      partial: { lead: { status: missing ? 'PARTIAL' : 'COMPLETE', missing_next_follow_up: missing }, intake: incomingIntake.partial, mail: incoming.partial } }
  }))
  return service
}
