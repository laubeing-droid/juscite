import { randomUUID, randomInt } from 'node:crypto'
import { calcError, roundHalfUp, addDays, parseDateStrict } from './arithmetic.js'

const integer = (value) => {
  if ((typeof value !== 'string' && !Number.isSafeInteger(value)) || !/^\d{1,30}$/.test(String(value))) throw calcError('金额和数量分子、分母应为整数')
  return BigInt(value)
}

function formatNumber(pattern, seq, day) {
  if (typeof pattern !== 'string' || pattern.length > 80 || !/^[^n]*n{3,}[^n]*$/u.test(pattern)) throw calcError('编号需含一组至少三位的 n')
  const { m, d } = parseDateStrict(day, '开单日期')
  const tokens = { yyyy: day.slice(0, 4), yy: day.slice(2, 4), mm: day.slice(5, 7), m: String(m), dd: day.slice(8), d: String(d) }
  return pattern.replace(/y+|m+|d+|n+|r|c/g, key => {
    if (key[0] === 'n') return String(seq).padStart(key.length, '0')
    if (key === 'r') return String(randomInt(10))
    if (key === 'c') return String.fromCharCode(65 + randomInt(26))
    if (!tokens[key]) throw calcError('日期标记限 yyyy、yy、mm、m、dd、d')
    return tokens[key]
  })
}

const manage = a => { if (!a.manager) throw calcError('需要管理员升阶验证', 403) }

function createPoolHelpers(db, today, transaction) {
  const grants = id => db.prepare('SELECT principal FROM invoice_grants WHERE pool_id=?').all(id).map(r => r.principal)
  const pool = (id, a, requireGrant = true) => {
    const row = db.prepare('SELECT * FROM invoice_pools WHERE org=? AND id=?').get(a.org, id || '')
    if (!row || requireGrant && !grants(row.id).includes(a.id)) throw calcError('pool_access_denied：没有此编号池的授权', 403)
    return row
  }
  const poolGrant = (q, a) => {
    manage(a); const row = pool(q.poolId, a, false)
    if (!q.principal || typeof q.principal !== 'string') throw calcError('请选择成员')
    if (q.revoke) db.prepare('DELETE FROM invoice_grants WHERE pool_id=? AND principal=?').run(row.id, q.principal)
    else db.prepare('INSERT OR IGNORE INTO invoice_grants VALUES(?,?,?)').run(row.id, q.principal, a.id)
    return { pool: row, grants: grants(row.id) }
  }
  const poolSave = (q, a) => transaction(() => {
    manage(a); formatNumber(q.pattern, 1, today())
    if (!q.name?.trim()) throw calcError('请填写编号池名称')
    const id = q.id || randomUUID()
    if (q.id) {
      pool(q.id, a, false)
      if (!db.prepare('UPDATE invoice_pools SET name=?,pattern=?,revision=revision+1 WHERE id=? AND revision=?').run(q.name, q.pattern, id, q.expectedRevision ?? 0).changes) throw calcError('编号池版本已改变', 409)
    } else {
      const start = q.startIndex ?? 1
      if (!Number.isSafeInteger(start) || start < 1 || start > 1e12) throw calcError('起始序号无效')
      db.prepare('INSERT INTO invoice_pools VALUES(?,?,?,?,?,1)').run(id, a.org, q.name, q.pattern, start - 1)
      poolGrant({ poolId: id, principal: a.id }, a)
    }
    return { pool: pool(id, a, false) }
  })
  const templateSave = (q, a) => {
    manage(a); const id = q.id || randomUUID(), args = [q.name, integer(q.unit_cents).toString(), String(q.taxNote || '')]
    if (!q.name?.trim()) throw calcError('请填写收费项目名称')
    if (q.id) { if (!db.prepare('UPDATE invoice_templates SET name=?,unit_cents=?,tax_note=?,revision=revision+1 WHERE org=? AND id=? AND revision=?').run(...args, a.org, id, q.expectedRevision ?? 0).changes) throw calcError('项目模板版本已改变', 409) }
    else db.prepare('INSERT INTO invoice_templates VALUES(?,?,?,?,?,1)').run(id, a.org, ...args)
    return { template: db.prepare('SELECT * FROM invoice_templates WHERE id=?').get(id) }
  }
  return { grants, pool, poolGrant, poolSave, templateSave }
}

function listInvoices(db, bill, q, a, all = false) {
  const clauses = ['i.org=?', 'i.case_id IN (SELECT value FROM json_each(?))'], args = [a.org, JSON.stringify(a.cases.map(r => r.id))]
  for (const [key, condition] of [['caseId', 'i.case_id=?'], ['status', 'i.status=?'], ['from', 'i.issued_on>=?'], ['to', 'i.issued_on<=?']]) {
    if (!q[key]) continue
    if (key === 'from' || key === 'to') parseDateStrict(q[key], key)
    clauses.push(condition); args.push(q[key])
  }
  if (q.q) { clauses.push("instr(lower(i.case_title||' '||i.case_no||' '||i.number||' '||COALESCE(t.tax_no,'')||' '||i.positions),lower(?))>0"); args.push(q.q) }
  const from = ' FROM invoices i LEFT JOIN invoice_originals t ON t.bill_id=i.id WHERE ' + clauses.join(' AND '), summary = {}
  let count = 0, total = 0n
  for (const r of db.prepare('SELECT i.status,i.amount_cents' + from).iterate(...args)) {
    const group = summary[r.status] ??= { count: 0, amount_cents: '0' }
    group.count++; group.amount_cents = String(BigInt(group.amount_cents) + BigInt(r.amount_cents))
    if (r.status !== 'void') total += BigInt(r.amount_cents)
    count++
  }
  const limit = Number(q.limit || 30), offset = Number(q.offset || 0)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) throw calcError('分页参数无效')
  const rows = db.prepare('SELECT i.*' + from + ' ORDER BY i.issued_on DESC,i.rowid DESC' + (all ? '' : ' LIMIT ? OFFSET ?')).all(...args, ...(all ? [] : [limit, offset]))
  return { items: rows.map(bill), count, summary, total_cents: String(total) }
}

function createBillOps(db, { today, transaction, releaseTime, pool, issued, balance, bill, selected }) {
  const position = (p, a) => {
    const t = db.prepare('SELECT * FROM invoice_templates WHERE org=? AND id=?').get(a.org, p.templateId || '')
    if (!t || t.revision !== p.revision) throw calcError('收费项目缺失或版本已改变', 409)
    const num = integer(p.numerator ?? 1), den = integer(p.denominator ?? 1)
    if (!num || !den) throw calcError('数量必须大于零')
    return { ...t, numerator: String(num), denominator: String(den), amount_cents: String(roundHalfUp(num * BigInt(t.unit_cents), den)) }
  }
  const numberNext = (q, a) => {
    if (q.confirm !== true || !q.operationId || !q.caseId) throw calcError('请确认案件、收费项目与本次取号操作')
    return transaction(() => {
      const p = pool(q.poolId, a), record = a.cases.find(item => item.id === q.caseId)
      if (!record) throw calcError('案件不可见', 404)
      const old = db.prepare('SELECT * FROM invoices WHERE org=? AND operation_id=?').get(a.org, q.operationId)
      if (old) { if (old.case_id !== q.caseId || old.actor !== a.id || old.pool_id !== p.id) throw calcError('操作号冲突', 409); return { invoice: bill(old), created: false } }
      if (q.poolRevision !== p.revision) throw calcError('编号规则已变更，请重新预览', 409)
      if (!Array.isArray(q.positions) || !q.positions.length) throw calcError('请提供收费项目')
      const items = q.positions.map(item => position(item, a)), amount = items.reduce((v, item) => v + BigInt(item.amount_cents), 0n)
      const seq = p.last_idx + 1, date = q.issuedOn || today(), number = formatNumber(p.pattern, seq, date), id = randomUUID()
      if (db.prepare('SELECT 1 FROM invoices WHERE pool_id=? AND number=?').get(p.id, number)) throw calcError('编号重复，请修改规则', 409)
      db.prepare('UPDATE invoice_pools SET last_idx=? WHERE id=?').run(seq, p.id)
      db.prepare("INSERT INTO invoices VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'issued','',1,?)").run(id, a.org, q.caseId, record.title || '', record.caseNo || record.case_no || '', p.id, number, seq, date, a.id, JSON.stringify(items), String(amount), q.operationId)
      return { invoice: bill(issued(id)), created: true }
    })
  }
  const invoiceImport = (q, a) => {
    const row = selected(q, a)
    if (row.status === 'void' || row.revision !== q.expectedRevision) throw calcError('账单已变更或作废', 409)
    if (typeof q.taxNo !== 'string' || !/^\d{20}$/.test(q.taxNo) || !q.filename || !q.base64) throw calcError('请按税票原件登记 20 位号码并上传文件')
    const bytes = Buffer.from(q.base64, 'base64')
    if (!bytes.length || bytes.length > 16 * 1024 * 1024 || bytes.toString('base64') !== q.base64) throw calcError('原件不可读取或超过 16 MiB')
    if (!db.prepare('INSERT OR IGNORE INTO invoice_originals VALUES(?,?,?,?,?,?)').run(row.id, q.taxNo, q.filename, bytes, a.id, new Date().toISOString()).changes) throw calcError('该账单已关联税票，不能覆盖', 409)
    return { invoice: bill(row) }
  }
  const recordDraft = (file, draft, index, a) => {
    const matter = a.cases.find(row => row.id === file.caseId), op = 'parsed:' + file.revision + ':' + index
    const existing = db.prepare('SELECT * FROM invoices WHERE org=? AND operation_id=?').get(a.org, op)
    if (existing) { if (existing.case_id !== file.caseId) throw calcError('票据原件已关联其他案件', 409); return { invoice: bill(existing), created: false } }
    if (db.prepare('SELECT 1 FROM invoices i JOIN invoice_originals t ON i.id=t.bill_id WHERE i.org=? AND t.tax_no=?').get(a.org, draft.number)) throw calcError('税票号码已有登记，请核对原件', 409)
    const id = randomUUID(), positions = draft.lines.map(r => ({ ...r, revision: 1, unit_cents: r.netCents, numerator: 1, denominator: 1, tax_note: '税率 ' + r.rate }))
    db.prepare("INSERT INTO invoices VALUES(?,?,?,?,?,NULL,?,NULL,?,?,?,?,'issued','',1,?)").run(id, a.org, file.caseId, matter.title, matter.case_no || '', draft.number, draft.date, a.id, JSON.stringify(positions), draft.amountCents, op)
    db.prepare('INSERT INTO invoice_originals VALUES(?,?,?,?,?,?)').run(id, draft.number, file.filename, file.bytes, a.id, new Date().toISOString())
    db.prepare('INSERT INTO invoice_documents VALUES(?,?,?,?,?)').run(id, file.sourceId, file.revision, index, JSON.stringify(draft))
    return { invoice: bill(issued(id)), created: true }
  }
  const change = (q, a) => {
    const row = selected(q, a)
    if (!['paid', 'void'].includes(q.status) || row.status !== 'issued' || !q.reason?.trim()) throw calcError('请核对账单状态并说明登记依据')
    if (balance(row) !== BigInt(row.amount_cents)) throw calcError('已部分核销，请沿原流水分配口径结清', 409)
    if (q.status === 'paid') parseDateStrict(q.paidOn, '实收日期')
    return transaction(() => {
      if (!db.prepare("UPDATE invoices SET status=?,paid_on=?,revision=revision+1 WHERE id=? AND revision=? AND status='issued'").run(q.status, q.status === 'paid' ? q.paidOn : '', row.id, q.expectedRevision ?? 0).changes) throw calcError('账单版本已改变', 409)
      if (q.status === 'void') releaseTime?.(row, a, q.reason)
      db.prepare('INSERT INTO invoice_actions VALUES(?,?,?,?)').run(row.id, a.id, q.reason, new Date().toISOString())
      return { invoice: bill(issued(row.id)) }
    })
  }
  return { numberNext, invoiceImport, recordDraft, change }
}

export function createInvoicesService(db, { today, transaction, releaseTime }) {
  db.exec('CREATE TABLE IF NOT EXISTS bank_writeoffs(entry_id TEXT,bill_id TEXT,amount_cents TEXT,PRIMARY KEY(entry_id,bill_id));CREATE TABLE IF NOT EXISTS invoice_pools(id TEXT PRIMARY KEY,org TEXT,name TEXT,pattern TEXT,last_idx INTEGER,revision INTEGER);CREATE TABLE IF NOT EXISTS invoice_grants(pool_id TEXT,principal TEXT,granted_by TEXT,PRIMARY KEY(pool_id,principal));CREATE TABLE IF NOT EXISTS invoice_templates(id TEXT PRIMARY KEY,org TEXT,name TEXT,unit_cents TEXT,tax_note TEXT,revision INTEGER);CREATE TABLE IF NOT EXISTS invoices(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,case_title TEXT,case_no TEXT,pool_id TEXT,number TEXT,seq INTEGER,issued_on TEXT,actor TEXT,positions TEXT,amount_cents TEXT,status TEXT,paid_on TEXT,revision INTEGER,operation_id TEXT,UNIQUE(pool_id,number),UNIQUE(pool_id,seq),UNIQUE(org,operation_id));CREATE TABLE IF NOT EXISTS invoice_documents(bill_id TEXT PRIMARY KEY,source_id TEXT,revision TEXT,idx INTEGER,draft TEXT);CREATE TABLE IF NOT EXISTS invoice_actions(bill_id TEXT PRIMARY KEY,actor TEXT,reason TEXT,recorded_at TEXT);CREATE TABLE IF NOT EXISTS invoice_originals(bill_id TEXT PRIMARY KEY,tax_no TEXT,filename TEXT,original BLOB,recorded_by TEXT,recorded_at TEXT)')
  const { grants, pool, poolGrant, poolSave, templateSave } = createPoolHelpers(db, today, transaction)
  const issued = id => db.prepare('SELECT * FROM invoices WHERE id=?').get(id)
  const balance = row => db.prepare('SELECT amount_cents FROM bank_writeoffs WHERE bill_id=?').all(row.id).reduce((rem, part) => rem - BigInt(part.amount_cents), BigInt(row.amount_cents))
  const bill = row => ({ ...row, balanceCents: row.status === 'issued' ? String(balance(row)) : '0', document: db.prepare('SELECT source_id AS docID,revision,idx FROM invoice_documents WHERE bill_id=?').get(row.id), change: db.prepare('SELECT * FROM invoice_actions WHERE bill_id=?').get(row.id), positions: JSON.parse(row.positions), tax: db.prepare('SELECT tax_no,filename,recorded_at FROM invoice_originals WHERE bill_id=?').get(row.id) })
  const selected = (q, a) => { const row = issued(q.id || ''); if (!row || row.org !== a.org || !a.cases.some(item => item.id === row.case_id)) throw calcError('账单不可见', 404); return row }
  const numberPreview = (q, a) => {
    const row = q.poolId ? pool(q.poolId, a) : null; if (!row) manage(a)
    const start = row ? row.last_idx + 1 : Number(q.startIndex ?? 1)
    if (!Number.isSafeInteger(start) || start < 1 || !row && start > 1e12) throw calcError('起始号无效')
    const date = q.issuedOn || today(), pattern = q.pattern ?? row?.pattern
    return { nextIndex: start, examples: Array.from({ length: 12 }, (_, i) => formatNumber(pattern, start + i, addDays(date, [0, 1, 32, 398][Math.floor(i / 3)]))) }
  }
  const ops = createBillOps(db, { today, transaction, releaseTime, pool, issued, balance, bill, selected })
  return {
    ...ops, poolSave, poolGrant, templateSave, numberPreview, selected, balance,
    list: (q, a, all = false) => listInvoices(db, bill, q, a, all),
    original(q, a) {
      const row = selected(q, a), orig = db.prepare('SELECT * FROM invoice_originals WHERE bill_id=?').get(row.id)
      if (!orig) throw calcError('税票原件不存在', 404)
      return { filename: orig.filename, base64: Buffer.from(orig.original).toString('base64'), taxNo: orig.tax_no }
    },
    setup(a) {
      const pools = db.prepare('SELECT * FROM invoice_pools WHERE org=?').all(a.org).map(row => ({ ...row, grants: grants(row.id) }))
      return { pools: pools.filter(row => a.manager || row.grants.includes(a.id)), templates: db.prepare('SELECT * FROM invoice_templates WHERE org=?').all(a.org) }
    },
  }
}
