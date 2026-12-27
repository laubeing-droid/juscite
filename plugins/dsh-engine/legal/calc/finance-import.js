import { spawn } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { calcError, parseDateStrict } from './arithmetic.js'

const reject = (message, status) => { throw calcError(message, status) }
const cents = value => { if (!/^[1-9]\d{0,15}$/.test(String(value)) || BigInt(value) > 9007199254740991n) reject('请输入正整数分'); return BigInt(value) }
const day = value => { parseDateStrict(value, '交易日'); return value }

function parseFile(file, options, signal) {
  const invoice = file.kind === 'invoice', mod = fileURLToPath(import.meta.url)
  let python = process.env.JUSCITE_OFFICE_PYTHON, docx = process.env.JUSCITE_DOCX_WORKER
  for (let dir = dirname(mod); dir !== dirname(dir); dir = dirname(dir)) {
    const assets = join(dir, 'packaging', 'assets-src')
    if (!python && existsSync(join(assets, 'office-runtime', 'python', 'python.exe'))) python = join(assets, 'office-runtime', 'python', 'python.exe')
    if (!docx && existsSync(join(assets, 'skills', 'legal_document_formatting', 'scripts', 'docx_worker.py'))) docx = join(assets, 'skills', 'legal_document_formatting', 'scripts', 'docx_worker.py')
  }
  if (!docx && python) {
    const sibling = join(dirname(dirname(dirname(python))), 'skills', 'legal_document_formatting', 'scripts', 'docx_worker.py')
    if (existsSync(sibling)) docx = sibling
  }
  if (!python || (!invoice && !docx)) reject('随包财务解析组件未就绪', 503)
  const worker = invoice ? join(dirname(mod), 'invoice-worker.py') : join(dirname(docx), 'xlsx_worker.py')
  return new Promise((resolve, fail) => {
    const child = spawn(python, ['-I', '-B', '-X', 'utf8', worker, ...(invoice ? [] : ['bank-import'])], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], signal, timeout: 60000 })
    let out = '', large = false
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', part => { if (out.length + part.length > 24 * 1024 * 1024) { large = true; child.kill() } else out += part })
    child.stdin.on('error', () => child.kill())
    child.once('error', () => fail(calcError(signal.aborted ? 'finance_cancelled' : 'finance_worker_failed', signal.aborted ? 409 : 503)))
    child.once('close', code => {
      if (large) return fail(calcError('finance_preview_too_large', 413))
      let result; try { result = JSON.parse(out) } catch { return fail(calcError('finance_worker_failed', 503)) }
      if (code !== 0 || result.error) return fail(calcError(result.error || 'finance_worker_failed'))
      resolve(result)
    })
    child.stdin.end(JSON.stringify({ filename: file.filename, sourceId: file.sourceId, revision: file.revision, options, ...(file.sheets ? { sheets: file.sheets } : { base64: file.bytes.toString('base64') }) }))
  })
}

async function previewImport(ctx, q, a, kind) {
  await a.check(q.caseId, 'edit')
  const { filename, base64 } = q, limit = (kind === 'bank' ? 50 : 20) * 1024 * 1024
  if (typeof filename !== 'string' || filename.length > 240 || /[\\/\0]/.test(filename) || !(kind === 'bank' ? /\.(xlsx?|csv)$/i : /\.(xml|ofd|pdf)$/i).test(filename)) reject('文件格式不支持')
  if (typeof base64 !== 'string' || !base64) reject('请提供原件')
  if (base64.length > 4 * Math.ceil(limit / 3)) reject(kind + '_too_large', 413)
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length > limit) reject(kind + '_too_large', 413)
  if (bytes.toString('base64') !== base64) reject('原件编码无效')
  const sourceId = q.sourceId || filename
  if (typeof sourceId !== 'string' || sourceId.length > 240 || !sourceId.trim()) reject('来源编号无效')
  const revision = createHash('sha256').update(bytes).digest('hex'), file = { org: a.org, actor: a.id, kind, caseId: q.caseId, filename, sourceId, revision, bytes }
  const changed = ctx.sourceCheck(file); ctx.clear()
  const previewId = q.requestId || randomUUID()
  if (typeof previewId !== 'string' || !/^[-_a-zA-Z0-9]{8,90}$/.test(previewId) || ctx.workers.has(previewId) || ctx.drafts.has(previewId)) reject('预览编号冲突', 409)
  if (ctx.workers.size >= 2 || ctx.drafts.size >= 10) reject('请先确认或放弃其他预览', 429)
  const controller = new AbortController(), signal = AbortSignal.any([controller.signal, a.signal])
  ctx.workers.set(previewId, { ...file, controller })
  try {
    if (/\.xls$/i.test(filename)) {
      if (bytes.subarray(0, 8).toString('hex') !== 'd0cf11e0a1b11ae1') reject('bank_invalid_xls')
      const { read, utils } = await import('xlsx'), book = read(bytes, { type: 'buffer', cellFormula: false })
      file.sheets = book.SheetNames.map(name => ({ name, matrix: utils.sheet_to_json(book.Sheets[name], { header: 1, raw: false, blankrows: true, defval: '' }) }))
    }
    const result = await parseFile(file, q.options || {}, signal); delete file.sheets; await ctx.live(a, q.caseId)
    if (signal.aborted) reject('finance_cancelled', 409)
    if (kind === 'bank') for (const row of result.rows) {
      const old = ctx.rowAt(file, row)
      if (old?.status === 'imported') row.status = 'duplicate'
      else if (changed && !old) { row.status = 'needs_review'; row.warnings.push('source_revision_changed') }
    }
    ctx.drafts.set(previewId, { ...file, until: Date.now() + 15 * 60 * 1000, result })
    return { previewId, sourceId, revision, filename, caseId: q.caseId, changed, ...result }
  } finally { ctx.workers.delete(previewId) }
}

async function confirmImport(ctx, q, a, kind) {
  ctx.clear()
  const file = ctx.drafts.get(q.previewId)
  if (!ctx.scoped(file, a) || file.kind !== kind || file.caseId !== q.caseId || file.revision !== q.revision || q.confirm !== true) reject('请重新预览原件并确认当前版本', 409)
  const actor = await ctx.live(a, file.caseId)
  if (!ctx.drafts.has(q.previewId)) reject('预览已取消', 409)
  const receipt = ctx.transaction(() => {
    const changed = ctx.sourceCheck(file)
    ctx.db.prepare('INSERT OR IGNORE INTO finance_sources VALUES(?,?,?,?,?,?,?)').run(a.org, kind, file.caseId, file.sourceId, file.revision, file.filename, kind === 'bank' ? file.bytes : null)
    if (kind === 'invoice') {
      const draft = Number.isInteger(q.index) && file.result.drafts[q.index]
      if (!draft || draft.issues.length) reject('请选择唯一草稿并核对金额')
      return ctx.invoices.recordDraft(file, draft, q.index, actor)
    }
    const counts = { inserted: 0, duplicate: 0, needs_review: 0 }, fixes = new Map((q.corrections || []).map(r => [JSON.stringify([r.sheet, r.row]), r]))
    for (const item of file.result.rows) {
      const old = ctx.rowAt(file, item)
      if (old?.status === 'imported') { counts.duplicate++; continue }
      const fix = fixes.get(JSON.stringify([item.sheet, item.row])), row = { ...item }
      let accepted = !changed && !item.warnings.length
      if (fix?.reviewed === true) {
        if (!['inflow', 'outflow'].includes(fix.direction) || !row.account || !row.counterparty || row.warnings.includes('unsupported_currency')) reject('请核实账号、对手、方向和币种')
        row.date = day(fix.date); row.direction = fix.direction; row.amountCents = String(cents(fix.amountCents)); accepted = true
      }
      ctx.db.prepare('INSERT INTO bank_txns VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?) ON CONFLICT(org,source_id,source_revision,sheet,row) DO UPDATE SET direction=excluded.direction,amount_cents=excluded.amount_cents,value_date=excluded.value_date,status=excluded.status,revision=revision+1,actor=excluded.actor').run(old?.id || randomUUID(), a.org, file.caseId, file.sourceId, file.revision, row.sheet, row.row, row.fingerprint, JSON.stringify(row.raw), row.direction, row.amountCents, row.date, row.account, row.memo, row.counterparty, accepted ? 'imported' : 'needs_review', a.id)
      counts[accepted ? 'inserted' : 'needs_review']++
    }
    return counts
  })
  if (kind === 'bank' || file.result.drafts.length === 1) ctx.drafts.delete(q.previewId)
  return { ...receipt, sourceId: file.sourceId, revision: file.revision }
}

async function postBankEntry({ db, invoices, transaction, get, live, current, remaining }, q, a, writeoff) {
  const row = current(q.txnId, a); await live(a, row.case_id)
  return transaction(() => {
    const txn = current(row.id, a)
    if (writeoff && q.decision === 'reject') {
      if (!db.prepare("UPDATE bank_proposals SET status='rejected' WHERE id=? AND txn_id=? AND actor=? AND status='candidate'").run(q.proposalId, txn.id, a.id).changes) reject('提案已处理', 409)
      return { rejected: true }
    }
    if (q.confirm !== true || typeof q.operationId !== 'string' || !q.operationId || q.operationId.length > 120) reject('请人工确认本次入账')
    const previous = get('SELECT * FROM bank_entries WHERE txn_id=? AND operation_id=?', txn.id, q.operationId), allocations = writeoff ? q.allocations : []
    if (!Array.isArray(allocations) || writeoff && !allocations.length) reject('请指定核销分配')
    const kind = writeoff ? 'writeoff' : q.kind, terms = JSON.stringify({ kind, allocations, amountCents: q.amountCents, expectedRevision: q.expectedRevision })
    if (previous) {
      const receipt = JSON.parse(previous.receipt)
      if (previous.actor !== a.id || terms !== receipt.terms) reject('操作编号与原申请不符', 409)
      return { ...receipt.result, replayed: true }
    }
    if (txn.revision !== q.expectedRevision) reject('流水版本冲突', 409)
    if (!(txn.direction === 'inflow' ? ['income', 'collection', 'writeoff'] : ['expense', 'disbursement']).includes(kind)) reject('流水收支方向不符')
    const id = randomUUID(), when = new Date().toISOString(), bills = []
    let total = writeoff ? 0n : cents(q.amountCents)
    for (const part of allocations) {
      const proposal = get("SELECT * FROM bank_proposals WHERE id=? AND actor=? AND txn_id=? AND status='candidate'", part.proposalId, a.id, txn.id)
      if (!proposal) reject('核销提案已失效', 409)
      const bill = invoices.selected({ id: proposal.bill_id }, a)
      if (bill.case_id !== txn.case_id || bill.status !== 'issued' || bill.revision !== part.expectedRevision || bill.revision !== proposal.revision) reject('单据版本冲突', 409)
      const value = cents(part.amountCents), left = invoices.balance(bill) - value
      if (left < 0n) reject('分配超过单据余额', 409)
      total += value; const status = left === 0n ? 'paid' : 'issued'
      db.prepare('INSERT INTO bank_writeoffs VALUES(?,?,?)').run(id, bill.id, String(value))
      db.prepare('UPDATE invoices SET revision=revision+1,status=?,paid_on=? WHERE id=?').run(status, left === 0n ? txn.value_date : '', bill.id)
      db.prepare("UPDATE bank_proposals SET status='confirmed' WHERE id=?").run(proposal.id)
      if (left === 0n) db.prepare('INSERT INTO invoice_actions VALUES(?,?,?,?)').run(bill.id, a.id, '流水核销 ' + txn.id, when)
      bills.push({ billId: bill.id, status, balanceCents: String(left) })
    }
    if (total > remaining(txn)) reject('分配超过流水余额', 409)
    const result = { entryId: id, bills, amountCents: String(total), remainingCents: String(remaining(txn) - total) }
    db.prepare('INSERT INTO bank_entries VALUES(?,?,?,?,?,?,?,?)').run(id, txn.id, String(total), kind, a.id, q.operationId, when, JSON.stringify({ terms, result }))
    db.prepare('UPDATE bank_txns SET revision=revision+1 WHERE id=?').run(txn.id)
    return result
  })
}

function createImportHandlers({ db, invoices, transaction, financialActor }) {
  const get = (sql, ...args) => db.prepare(sql).get(...args), all = (sql, ...args) => db.prepare(sql).all(...args)
  const drafts = new Map(), workers = new Map()
  const clear = () => { for (const [k, f] of drafts) if (f.until < Date.now()) drafts.delete(k) }
  const scoped = (file, a) => file && file.actor === a.id && file.org === a.org
  const live = async (a, id) => {
    const cur = await financialActor(a.signal, a.headers)
    if (cur.id !== a.id || cur.org !== a.org) reject('登录身份已变化', 403)
    await cur.check(id, 'edit')
    if (a.signal.aborted) reject('finance_cancelled', 409)
    return cur
  }
  const sourceCheck = ({ org, kind, sourceId, caseId, revision }) => {
    const recs = all('SELECT case_id,source_id,revision FROM finance_sources WHERE org=? AND kind=? AND (source_id=? OR revision=?)', org, kind, sourceId, revision)
    if (recs.some(r => r.case_id !== caseId || r.source_id !== sourceId)) reject('原件已绑定其他案件或来源', 409)
    return recs.some(r => r.revision !== revision)
  }
  const rowAt = (file, r) => get('SELECT * FROM bank_txns WHERE org=? AND source_id=? AND source_revision=? AND sheet=? AND row=?', file.org, file.sourceId, file.revision, r.sheet, r.row)
  const ctx = { db, invoices, transaction, get, all, drafts, workers, clear, scoped, live, sourceCheck, rowAt }
  const cancel = (q, a) => { const t = workers.get(q.previewId) || drafts.get(q.previewId); if (!scoped(t, a)) reject('预览不可用', 404); t.controller?.abort(); drafts.delete(q.previewId); return { cancelled: true } }
  return { get, all, live, cancel, preview: (q, a, kind) => previewImport(ctx, q, a, kind), confirm: (q, a, kind) => confirmImport(ctx, q, a, kind) }
}

function mountWriteoffRoutes({ db, face, invoices, transaction, get, all, live }) {
  const current = (id, a) => {
    const row = get("SELECT * FROM bank_txns WHERE org=? AND id=? AND status='imported'", a.org, id || '')
    if (!row || !a.cases.some(m => m.id === row.case_id)) reject('未找到可用流水', 404)
    return row
  }
  const remaining = row => BigInt(row.amount_cents) - all('SELECT amount_cents FROM bank_entries WHERE txn_id=?', row.id).reduce((s, r) => s + BigInt(r.amount_cents), 0n)
  face('bank/txns', false, async (q, a) => {
    await a.check(q.caseId, 'view')
    return { items: all('SELECT * FROM bank_txns WHERE org=? AND case_id=? ORDER BY rowid DESC', a.org, q.caseId).map(r => ({ ...r, remainingCents: r.amount_cents == null ? null : String(remaining(r)) })), fees: 'unavailable' }
  })
  face('bank/writeoff/propose', true, async (q, a) => {
    const row = current(q.txnId, a); await a.check(row.case_id, 'edit')
    const text = row.memo + ' ' + row.counterparty
    return transaction(() => {
      const candidates = []
      for (const bill of all("SELECT * FROM invoices WHERE org=? AND case_id=? AND status='issued'", a.org, row.case_id)) {
        const amount = invoices.balance(bill); if (amount <= 0n) continue
        const reasons = []
        if (bill.number && text.includes(bill.number)) reasons.push('单号')
        if (bill.case_no && text.includes(bill.case_no)) reasons.push('案号')
        if (row.account && bill.positions.includes(row.account)) reasons.push('账户文字线索')
        if (remaining(row) === amount) reasons.push('金额')
        const id = randomUUID()
        db.prepare("INSERT INTO bank_proposals VALUES(?,?,?,?,?,'candidate',?)").run(id, row.id, bill.id, bill.revision, JSON.stringify(reasons), a.id)
        candidates.push({ id, billId: bill.id, number: bill.number, balanceCents: String(amount), expectedRevision: bill.revision, reasons })
      }
      return { candidates, source: { sheet: row.sheet, row: row.row, revision: row.source_revision }, expectedRevision: row.revision, remainingCents: String(remaining(row)) }
    })
  })
  const ctx = { db, invoices, transaction, get, live, current, remaining }
  face('bank/apply', true, (q, a) => postBankEntry(ctx, q, a, false))
  face('bank/writeoff/confirm', true, (q, a) => postBankEntry(ctx, q, a, true))
}

export function mountFinanceImports({ db, face, invoices, transaction, financialActor }) {
  db.exec("CREATE TABLE IF NOT EXISTS finance_sources(org TEXT,kind TEXT,case_id TEXT,source_id TEXT,revision TEXT,filename TEXT,original BLOB,PRIMARY KEY(org,kind,source_id,revision),UNIQUE(org,kind,revision));CREATE TABLE IF NOT EXISTS bank_txns(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,source_id TEXT,source_revision TEXT,sheet TEXT,row INTEGER,fingerprint TEXT,raw_json TEXT,direction TEXT,amount_cents TEXT,value_date TEXT,account TEXT,memo TEXT,counterparty TEXT,status TEXT CHECK(status IN ('imported','duplicate','needs_review')),revision INTEGER,actor TEXT,UNIQUE(org,source_id,source_revision,sheet,row));CREATE TABLE IF NOT EXISTS bank_proposals(id TEXT PRIMARY KEY,txn_id TEXT,bill_id TEXT,revision INTEGER,reasons TEXT,status TEXT,actor TEXT);CREATE TABLE IF NOT EXISTS bank_entries(id TEXT PRIMARY KEY,txn_id TEXT,amount_cents TEXT,kind TEXT,actor TEXT,operation_id TEXT,recorded_at TEXT,receipt TEXT,UNIQUE(txn_id,operation_id));")
  const h = createImportHandlers({ db, invoices, transaction, financialActor })
  face('bank/import/preview', true, (q, a) => h.preview(q, a, 'bank'))
  face('invoices/preview', 'both', (q, a, request) => request.method === 'POST' ? h.preview(q, a, 'invoice') : invoices.numberPreview(q, a))
  face('finance/import/cancel', true, h.cancel)
  face('bank/import/confirm', true, (q, a) => h.confirm(q, a, 'bank'))
  face('invoices/confirm', true, (q, a) => h.confirm(q, a, 'invoice'))
  mountWriteoffRoutes({ db, face, invoices, transaction, get: h.get, all: h.all, live: h.live })
}
