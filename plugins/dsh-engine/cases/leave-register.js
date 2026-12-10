/** 休假决策点登记（P08-W06/A0333；方法资产=contract-domain-labor/references/leave-tracker.md）。
 * 同 cases registry 物理库存顾问事项休假业务（matter_id→nonlit_projects），持久登记在
 * 这里，不维护 YAML 第二真相源；每个并行 clock 明确义务人/触发事实/日历或工作日/
 * 暂停补正规则与引用，申请复职窗与雇主义务分列两个 clock（不混同一 due）。全部字段
 * 人工填写，资格与期限不从 40h 或默认法表推算；无规则来源的新法域期限 unknown。
 * 日程投影只在用户明确创建时经现 businessRequest 写 butler tasks；任务失败不改业务
 * 已办状态（clock 状态与 notes 保持原样，partial 具名）。 */
import { randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'

const invalid = (message) => new NamedApiError('invalid_request', message, 400)
/** clock 状态闭集（leave-tracker 母本口径：需行动=外显 open；met/unknown 如实）。 */
const CLOCK_STATUSES = ['open', 'met', 'unknown']
const ENTRY_TEXTS = ['matter_id', 'employee_ref', 'work_location', 'policy_name', 'entitlement_source',
  'entitlement_version', 'start_fact', 'normal_schedule', 'notes', 'last_updated_by']
const CLOCK_TEXTS = ['owner', 'trigger_fact', 'calendar_basis', 'pause_rules', 'citation']
const UPDATE_COLUMNS = ['matter_id', 'employee_ref', 'work_location', 'policy_name', 'entitlement_source',
  'entitlement_version', 'start_fact', 'normal_schedule', 'used_units_json', 'parallel_clocks_json',
  'notes', 'last_updated_by', 'last_updated_at']

export function mountLeaveRegister(ctx, registry) {
  const db = registry.cases.db, cases = registry.cases
  db.exec(`CREATE TABLE IF NOT EXISTS leave_register(
    id TEXT PRIMARY KEY,matter_id TEXT NOT NULL DEFAULT '',employee_ref TEXT NOT NULL DEFAULT '',
    work_location TEXT NOT NULL DEFAULT '',policy_name TEXT NOT NULL DEFAULT '',
    entitlement_source TEXT NOT NULL DEFAULT '',entitlement_version TEXT NOT NULL DEFAULT '',
    start_fact TEXT NOT NULL DEFAULT '',normal_schedule TEXT NOT NULL DEFAULT '',
    used_units_json TEXT NOT NULL DEFAULT '[]',parallel_clocks_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',last_updated_by TEXT NOT NULL DEFAULT '',last_updated_at TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`)
  const requests = new Set(); let closing = false
  const headers = () => ({ ...ctx.connection.requestHeaders?.() ?? {} })
  const get = (id) => {
    const row = db.prepare('SELECT * FROM leave_register WHERE id=?').get(String(id ?? ''))
    if (!row) throw new NamedApiError('not_found', '休假登记不存在', 404)
    return row
  }
  const revision = (row, expected) => {
    if (!Number.isSafeInteger(expected) || expected < 1) throw invalid('修改休假登记须携带expectedRevision')
    if (row.revision !== expected) throw new NamedApiError('revision_conflict', '休假登记已被另一窗口修改，请刷新核对', 409)
  }
  const clockOf = (value, where) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(`${where} 须为对象`)
    for (const key of CLOCK_TEXTS) {
      if (typeof value[key] !== 'string' || !value[key].trim()) throw invalid(`${where}.${key} 须为非空文本（义务人/触发事实/日历或工作日/暂停补正规则/引用均须明确）`)
    }
    if (!CLOCK_STATUSES.includes(value.status ?? 'open')) throw invalid(`${where}.status 闭集：${CLOCK_STATUSES.join('/')}`)
    return { owner: value.owner.trim(), trigger_fact: value.trigger_fact.trim(), calendar_basis: value.calendar_basis.trim(),
      pause_rules: value.pause_rules.trim(), citation: value.citation.trim(), status: value.status ?? 'open', task_id: '', task_error: '' }
  }
  const validate = (input) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请提供休假登记对象')
    const value = Object.fromEntries(ENTRY_TEXTS.map((key) => {
      if (input[key] !== undefined && input[key] !== null && typeof input[key] !== 'string') throw invalid(`${key} 须为文本`)
      return [key, (input[key] ?? '').toString().trim()]
    }))
    for (const key of ['employee_ref', 'work_location', 'policy_name', 'entitlement_source', 'entitlement_version', 'start_fact', 'normal_schedule']) {
      if (!value[key]) throw invalid(`休假登记字段 ${key} 须由人工明确填写；资格与期限不从40小时或默认法表推算`)
    }
    if (value.matter_id && !db.prepare('SELECT id FROM nonlit_projects WHERE id=?').get(value.matter_id)) throw invalid('关联顾问事项不存在')
    if (!Array.isArray(input.used_units)) throw invalid('used_units 须为数组（按制度实际计量单位登记已用额度，不同员工不默认同单位）')
    for (const unit of input.used_units) {
      if (!unit || typeof unit !== 'object' || Array.isArray(unit) || typeof unit.label !== 'string' || !unit.label.trim()) throw invalid('used_units 每项须为 {label, unit, quantity} 且 label 非空')
      if (unit.unit !== undefined && typeof unit.unit !== 'string') throw invalid('used_units.unit 须为文本（如 小时/天/周）')
      if (unit.quantity !== undefined && unit.quantity !== null && unit.quantity !== '' && typeof unit.quantity !== 'string' && !Number.isSafeInteger(unit.quantity)) throw invalid('used_units.quantity 须为文本或整数')
    }
    if (!Array.isArray(input.parallel_clocks) || input.parallel_clocks.length < 1) throw invalid('parallel_clocks 须为非空数组（申请复职窗与雇主义务分列两个 clock，不混同一due）')
    value.parallel_clocks = input.parallel_clocks.map((clock, index) => clockOf(clock, `parallel_clocks[${index}]`))
    value.used_units = input.used_units.map((unit) => ({ label: unit.label.trim(), unit: (unit.unit ?? '').toString().trim(), quantity: unit.quantity === undefined ? '' : String(unit.quantity) }))
    value.last_updated_at = new Date().toISOString().slice(0, 10)
    return value
  }
  const dto = (row) => ({ ...row, used_units: JSON.parse(row.used_units_json), parallel_clocks: JSON.parse(row.parallel_clocks_json), used_units_json: undefined, parallel_clocks_json: undefined })
  const detail = (id) => ({ entry: dto(get(id)) })
  /** 需行动项＋全部分母：open clock 逐条列出，总登记数与总 clock 数保留，不隐藏分母。 */
  const listDecisionPoints = () => {
    const rows = db.prepare('SELECT * FROM leave_register ORDER BY updated_at DESC,id').all().map(dto)
    const decisionPoints = []
    for (const row of rows) for (const clock of row.parallel_clocks) {
      if (clock.status === 'open') decisionPoints.push({ entryId: row.id, employee_ref: row.employee_ref, matter_id: row.matter_id, last_updated_at: row.last_updated_at, clock })
    }
    return { total: rows.length, clockTotal: rows.reduce((sum, row) => sum + row.parallel_clocks.length, 0), open: decisionPoints.length, decisionPoints, entries: rows,
      scope: '需行动项=open clock 逐条；无规则来源的期限按登记显示 unknown，不自动推算；提醒只在用户明确创建后存在。' }
  }
  const save = (input) => {
    const value = validate(input), now = Date.now()
    const before = input.id ? get(input.id) : null, id = before?.id || `leave_${randomUUID()}`
    const rowValues = { matter_id: value.matter_id, employee_ref: value.employee_ref, work_location: value.work_location, policy_name: value.policy_name,
      entitlement_source: value.entitlement_source, entitlement_version: value.entitlement_version, start_fact: value.start_fact, normal_schedule: value.normal_schedule,
      used_units_json: JSON.stringify(value.used_units), parallel_clocks_json: JSON.stringify(value.parallel_clocks), notes: value.notes,
      last_updated_by: value.last_updated_by, last_updated_at: value.last_updated_at }
    const write = () => {
      if (before) {
        revision(before, input.expectedRevision)
        db.prepare(`UPDATE leave_register SET ${UPDATE_COLUMNS.map((key) => key + '=?').join(',')},revision=revision+1,updated_at=? WHERE id=?`)
          .run(...UPDATE_COLUMNS.map((key) => rowValues[key]), now, id)
      } else {
        db.prepare(`INSERT INTO leave_register(id,${UPDATE_COLUMNS.join(',')},revision,created_at,updated_at)
          VALUES(?,${UPDATE_COLUMNS.map(() => '?').join(',')},1,?,?)`)
          .run(id, ...UPDATE_COLUMNS.map((key) => rowValues[key]), now, now)
      }
      cases.appendAudit(before ? 'leave.update' : 'leave.create', id, { matterId: value.matter_id, clocks: value.parallel_clocks.length })
      return detail(id)
    }
    db.exec('BEGIN IMMEDIATE')
    try { const result = write(); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  /** 单 clock 状态推进（人核后 met；unknown 如实保留）。 */
  const clockState = (input) => {
    const row = get(input?.id)
    const clocks = JSON.parse(row.parallel_clocks_json), index = input.clockIndex
    if (!Number.isSafeInteger(index) || index < 0 || index >= clocks.length) throw invalid('clockIndex 不在本次登记的并行 clock 范围内')
    if (!CLOCK_STATUSES.includes(input.status)) throw invalid('clock 状态闭集：' + CLOCK_STATUSES.join('/'))
    revision(row, input.expectedRevision)
    clocks[index].status = input.status
    db.prepare('UPDATE leave_register SET parallel_clocks_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(clocks), Date.now(), row.id)
    cases.appendAudit('leave.clock.state', row.id, { index, status: input.status })
    return detail(row.id)
  }
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({ path: '/api/juscite-cases/leave' + path, methods, requestBody: 'buffered',
    fetch(request) {
      const action = (async () => {
        try {
          if (closing) throw new NamedApiError('leave_closing', '休假登记服务正在退出', 503)
          if (request.signal.aborted) throw invalid('操作已取消，未继续写入')
          let input
          if (request.method === 'POST') {
            try { input = await request.json() } catch (error) { if (error instanceof SyntaxError) throw invalid('JSON格式错误'); throw error }
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('请提供休假登记操作对象')
          }
          return Response.json({ ok: true, ...await handler(request, input) }, { headers: { 'cache-control': 'no-store' } })
        } catch (error) { return Response.json({ ok: false, code: error.code || 'internal_error', message: error.message, ...(error.extra || {}) }, { status: error.status || 500 }) }
      })()
      requests.add(action); action.finally(() => requests.delete(action)); return action
    } }))
  route('', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams, matterId = q.get('matterId') || ''
    const rows = db.prepare('SELECT * FROM leave_register ORDER BY updated_at DESC,id').all().filter((row) => !matterId || row.matter_id === matterId).map(dto)
    return { records: rows, total: rows.length, decisionPoints: listDecisionPoints() }
  })
  route('/item', ['GET', 'HEAD'], (request) => detail(new URL(request.url).searchParams.get('id')))
  route('/decision-points', ['GET', 'HEAD'], () => listDecisionPoints())
  route('/save', ['POST'], (_request, input) => save(input))
  route('/clocks/state', ['POST'], (_request, input) => clockState(input))
  /** 创建提醒：显式调用；成功返回原生任务 ID 并记入该 clock；失败不改业务已办状态。 */
  route('/remind', ['POST'], async (request, input) => {
    const requestHeaders = headers(), row = get(input?.id), clocks = JSON.parse(row.parallel_clocks_json), index = input.clockIndex
    if (!Number.isSafeInteger(index) || index < 0 || index >= clocks.length) throw invalid('clockIndex 不在本次登记的并行 clock 范围内')
    revision(row, input.expectedRevision)
    const clock = clocks[index], due = input.due === undefined || input.due === null || input.due === '' ? '' : String(input.due)
    let task, error = ''
    try {
      const result = await businessRequest('/v1/dsh/plugin-api/api/juscite-butler/tasks', { title: (input.title || `${row.employee_ref}：${clock.owner} · ${clock.trigger_fact}`).slice(0, 200), ...(due ? { due } : {}), priority: ['low', 'normal', 'high'].includes(input.priority) ? input.priority : 'normal', source: '休假决策点（人工创建）' }, requestHeaders, request.signal)
      if (typeof result?.id !== 'string' || !result.id) throw new NamedApiError('dependency_invalid', '待办拥有者未返回真实事项', 502)
      task = result
    } catch (failure) { error = '提醒尚未建成：' + failure.message + '；可重试，不重复创建。' }
    if (task?.id) {
      clock.task_id = task.id; clock.task_error = ''
      db.prepare('UPDATE leave_register SET parallel_clocks_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify(clocks), Date.now(), row.id)
      cases.appendAudit('leave.remind', row.id, { index, taskId: task.id })
    }
    return { ...detail(row.id), task: task || null, ...(error ? { partial: { task: error } } : {}) }
  })
  ctx.effect(() => async () => { closing = true; for (const action of requests) await Promise.allSettled([action]) })
  return { detail, save, listDecisionPoints, clockState }
}
