import { randomUUID } from 'node:crypto'
import { calcError, centsToYuanString as yuan, roundHalfUp } from './arithmetic.js'
import { money } from './upstream/exec-finance-ref/interest-calc.js'

const check = (ok, message, status = 400) => { if (!ok) throw calcError(message, status) }
const instant = (v) => { check(Number.isSafeInteger(v) && v >= 0 && v <= Date.now(), '工时须填写真实时间戳，不能晚于当前时间'); return v }
const price = (rate, interval) => { check(Number.isSafeInteger(interval) && interval >= 1 && interval <= 1440, '请确认计费档位（分钟）'); return { hourly_cents: String(money(rate, '小时单价')), interval_minutes: interval } }

function present(row) {
  const periods = JSON.parse(row.periods), raw_ms = periods.reduce((n, [s, e]) => n + (e == null ? 0 : e - s), 0)
  const unit = row.interval_minutes * 60000, billed_ms = Math.ceil(raw_ms / unit) * unit, rate = BigInt(row.hourly_cents)
  const charge = n => roundHalfUp(rate * BigInt(n), 3600000n)
  return { ...row, periods, raw_ms, billed_ms, rounded_ms: billed_ms - raw_ms, rounding_yuan: yuan(charge(billed_ms) - charge(raw_ms)), amount_cents: String(charge(billed_ms)), amount_yuan: yuan(charge(billed_ms)), hourly_yuan: yuan(rate) }
}

function applyTimesheetAction({ db, get, preset, release, audit }, action, q, a, actor, old, id, now) {
  if (action === 'unlink-invoice') {
    check(old.invoice_id, '该工时未入账', 409)
    check(db.prepare('SELECT status FROM invoices WHERE id=? AND case_id=? AND org=?').get(old.invoice_id, q.caseId, a.org)?.status === 'void', '须先按原账单流程作废或冲正', 409)
    return release(old, a, q.reason)
  }
  check(!old?.invoice_id, '已开票工时冻结，须先冲正原账单', 409)
  if (action === 'link-invoice') {
    const bill = db.prepare("SELECT * FROM invoices WHERE id=? AND org=? AND case_id=? AND status='issued'").get(q.invoiceId || '', a.org, q.caseId)
    check(bill && ['stopped', 'released'].includes(old.position_status), '只能将已停止的工时关联本案未作废账单')
    check(bill.revision === q.invoiceRevision, '账单已变化', 409)
    const billed = db.prepare('SELECT * FROM timesheets WHERE invoice_id=?').all(bill.id).reduce((n, r) => n + BigInt(present(r).amount_cents), 0n)
    check(billed + BigInt(present(old).amount_cents) <= BigInt(bill.amount_cents), '计价金额超出账单')
    db.prepare("UPDATE timesheets SET invoice_id=?,billed_at=?,position_status='billed',revision=revision+1,updated_at=? WHERE id=?").run(bill.id, now, now, id)
  } else if (action === 'start' || action === 'update') {
    check(!old || ['released', 'stopped'].includes(old.position_status), '请先停止计时')
    const template = q.templateId ? preset(q, a) : null
    check(!q.templateId || template && template.revision === q.templateRevision, '模板已更新', 409)
    const cost = template || price(q.rate_yuan, q.interval_minutes)
    const start = instant(q.started_at ?? now), stop = action === 'update' ? instant(q.stopped_at) : null
    check(stop === null || stop > start, '截止时间必须晚于开始时间')
    check(q.description?.trim(), '填写工作内容')
    db.prepare('INSERT OR REPLACE INTO timesheets VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,?,?,?)').run(id, a.org, q.caseId, old?.actor || actor, start, stop, JSON.stringify([[start, stop]]), q.description, JSON.stringify(template), cost.hourly_cents, cost.interval_minutes, stop === null ? 'open' : 'stopped', (old?.revision || 0) + 1, old?.created_at ?? now, now)
  } else {
    const spans = JSON.parse(old.periods), resume = action === 'resume', last = spans.at(-1)
    if (resume) {
      check(old.position_status === 'paused', '仅暂停状态可续计', 409)
      const at = instant(q.started_at ?? now); check(at >= last[1], '续计时间早于暂停时间'); spans.push([at, null])
    } else if (action === 'stop' && old.position_status === 'paused') check(last[1] !== null, '暂停时间缺失')
    else { check(old.position_status === 'open', '工时未在计时', 409); last[1] = instant(q.stopped_at ?? now); check(last[1] >= last[0], '截止时间早于开始时间') }
    db.prepare('UPDATE timesheets SET stopped_at=?,periods=?,position_status=?,revision=revision+1,updated_at=? WHERE id=?').run(resume ? null : last[1], JSON.stringify(spans), resume ? 'open' : action === 'pause' ? 'paused' : 'stopped', now, id)
  }
  audit(a, 'time.' + action, old, get(q, a, id))
}

export function timesheets({ db, read, write, audit, revision, report }) {
  db.exec('CREATE TABLE IF NOT EXISTS time_templates(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,label TEXT,hourly_cents TEXT,interval_minutes INTEGER,revision INTEGER);CREATE TABLE IF NOT EXISTS timesheets(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,actor TEXT,started_at INTEGER,stopped_at INTEGER,periods TEXT,description TEXT,template_json TEXT,hourly_cents TEXT,interval_minutes INTEGER,invoice_id TEXT,billed_at INTEGER,position_status TEXT,revision INTEGER,created_at INTEGER,updated_at INTEGER);CREATE TABLE IF NOT EXISTS time_operations(org TEXT,actor TEXT,key TEXT,request TEXT,position_id TEXT,PRIMARY KEY(org,actor,key))')
  const get = (q, a, id = q.id) => {
    const row = db.prepare('SELECT * FROM timesheets WHERE org=? AND case_id=? AND id=?').get(a.org, q.caseId, id || '')
    check(row, '未找到本案工时', 404); check(row.actor === a.id || a.manager, '无权操作他人工时', 403); return row
  }
  const preset = (q, a) => db.prepare('SELECT * FROM time_templates WHERE org=? AND case_id=? AND id=?').get(a.org, q.caseId, q.templateId || '')
  const release = (row, a, reason) => {
    check(reason?.trim(), '关联变更须填写原因')
    db.prepare("UPDATE timesheets SET invoice_id=NULL,billed_at=NULL,position_status='released',revision=revision+1,updated_at=? WHERE id=?").run(Date.now(), row.id)
    audit(a, 'time.release', row, { case_id: row.case_id, id: row.id, reason })
  }
  write('timesheet/template', async (q, a) => () => {
    const id = q.templateId || randomUUID(), old = preset(q, a)
    if (q.templateId) check(old, '模板不存在', 404)
    revision(q, old); check(q.label?.trim(), '填写模板名称')
    const p = price(q.rate_yuan, q.interval_minutes)
    db.prepare('INSERT OR REPLACE INTO time_templates VALUES(?,?,?,?,?,?,?)').run(id, a.org, q.caseId, q.label, p.hourly_cents, p.interval_minutes, (old?.revision || 0) + 1)
    const template = preset({ ...q, templateId: id }, a); audit(a, 'time.template', old, template); return { template }
  })
  for (const action of ['start', 'stop', 'pause', 'resume', 'update', 'link-invoice', 'unlink-invoice']) {
    write('timesheet/' + action, async (q, a) => {
      const actor = q.actor || a.id
      if (actor !== a.id) {
        check(a.manager && a.org !== 'local', '代记须由授权管理人员操作', 403)
        check((await a.call('workspace/team/members')).members.some(p => p.id === actor && !p.disabledAt), '代记对象无效', 403)
      }
      return () => {
        check(typeof q.operationId === 'string' && q.operationId.trim(), '工时操作号必填')
        const request = JSON.stringify([action, q]), prior = db.prepare('SELECT * FROM time_operations WHERE org=? AND actor=? AND key=?').get(a.org, a.id, q.operationId)
        if (prior) { check(prior.request === request, '操作号已被使用', 409); return { position: present(get(q, a, prior.position_id)), replayed: true } }
        const old = action === 'start' || action === 'update' && !q.id ? null : get(q, a)
        revision(q, old)
        const id = old?.id || randomUUID(), now = Date.now()
        if (action === 'start' || action === 'resume') check(!db.prepare("SELECT 1 FROM timesheets WHERE org=? AND actor=? AND position_status='open'").get(a.org, old?.actor || actor) || q.parallel === true, '已在另一事项计时，请明确是否并计', 409)
        applyTimesheetAction({ db, get, preset, release, audit }, action, q, a, actor, old, id, now)
        db.prepare('INSERT INTO time_operations VALUES(?,?,?,?,?)').run(a.org, a.id, q.operationId, request, id)
        return { position: present(get(q, a, id)) }
      }
    })
  }
  read('timesheet/list', async (q, a) => {
    const items = db.prepare('SELECT * FROM timesheets WHERE org=? AND case_id=? ORDER BY started_at,id').all(a.org, q.caseId).filter(r => (a.manager || r.actor === a.id) && (!q.actor || r.actor === q.actor) && (!q.from || r.started_at >= Number(q.from)) && (!q.to || r.started_at < Number(q.to))).map(present)
    const templates = db.prepare('SELECT * FROM time_templates WHERE org=? AND case_id=?').all(a.org, q.caseId)
    return report('工时报表', q, { items, templates, total_yuan: yuan(items.reduce((n, r) => n + (['billed', 'stopped'].includes(r.position_status) ? BigInt(r.amount_cents) : 0n), 0n)) }, items)
  })
  return (bill, a, reason) => { for (const row of db.prepare('SELECT * FROM timesheets WHERE invoice_id=? AND org=? AND case_id=?').all(bill.id, a.org, bill.case_id)) release(row, a, reason) }
}
