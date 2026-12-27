import { randomUUID, createHash } from 'node:crypto'
import { calcError, centsToYuanString as yuan } from './arithmetic.js'
import { calculationWorkbook } from './workbook.js'
import { claims } from './claims.js'
import { timesheets } from './timesheets.js'
import { day, money } from './upstream/exec-finance-ref/interest-calc.js'

const requireValue = (ok, msg, status = 400) => { if (!ok) throw calcError(msg, status) }
const ref = r => ({ documentId: r.doc_fid, revision: r.doc_revision, wiki_id: r.wiki_id })
const positive = v => { const cents = money(v); requireValue(cents > 0n, '金额必须大于零'); return String(cents) }
const sum = rows => rows.reduce((n, x) => n + BigInt(x.amount_cents), 0n)
const revision = (q, row) => requireValue((q.expectedRevision ?? q.expected_revision) === (row?.revision ?? 0), '记录版本已变更，请重新读取', 409)

function report(method, q, data, breakdown) {
  if (!q.format) return data
  requireValue(['csv', 'xlsx', 'docx'].includes(q.format), '格式无效')
  if (data.computable === false) throw calcError('rate_basis_missing')
  const csv = x => '"' + String(x ?? '').replace(/^\s*[+=@-]/, s => "'" + s).replaceAll('"', '""') + '"'
  const content = q.format === 'csv'
    ? Buffer.from('\ufeff' + [['项目', '本金', '利息', '费用', '分配额（分）', '原始明细'], ...breakdown.map(row => [row.label || row.id, row.principal_yuan, row.interest_yuan, row.cost_yuan, row.amount_cents, JSON.stringify(row)]), ['合计', data.total_yuan, '', '', '', JSON.stringify(data)]].map(row => row.map(csv).join(',')).join('\r\n'))
    : calculationWorkbook({ method, params: q, created_at: new Date().toISOString(), result: { ...data, breakdown } }, q.format === 'docx')
  return { filename: method + '.' + q.format, content: content.toString('base64'), total_yuan: data.total_yuan }
}

async function verifyDoc(q, a, doc) {
  requireValue(doc?.documentId && doc.wiki_id && Number.isSafeInteger(doc.revision), '凭证来源编号和版本必填')
  const row = await a.call('docs/source-versions', { action: 'read', caseId: q.caseId, wiki_id: doc.wiki_id, documentId: doc.documentId, revision: doc.revision })
  requireValue(row.documentId === doc.documentId && row.currentRevision === doc.revision && row.source_kind === 'original', '原件已变更或非原始凭证', 409)
  const bytes = Buffer.from(row.content, 'base64')
  requireValue(bytes.length && bytes.length <= 10 * 1024 * 1024, '原件为空或超过 10 MiB', 413)
  if (/\.(png|jpe?g)$/i.test(row.filename)) {
    const png = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && bytes.subarray(12, 16).toString() === 'IHDR' && bytes.includes(Buffer.from('IEND'))
    const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.lastIndexOf(Buffer.from([255, 217])) > 3
    requireValue(/\.png$/i.test(row.filename) ? png : jpeg, '凭证图片格式不符')
  }
  return { bytes, row }
}

async function isCurrentDoc(q, a, item) {
  a.versions ??= new Map()
  if (!a.versions.has(item.wiki_id)) {
    const { items } = await a.call('docs/source-versions', { action: 'list', caseId: q.caseId, wiki_id: item.wiki_id })
    a.versions.set(item.wiki_id, new Map(items.filter(r => r.source_kind === 'original').map(r => [r.documentId, r.revision])))
  }
  return a.versions.get(item.wiki_id).get(item.doc_fid) === item.doc_revision
}

function createRecordHelpers(db) {
  const all = (table, q, a) => db.prepare('SELECT * FROM ' + table + ' WHERE org=? AND case_id=? ORDER BY rowid').all(a.org, q.caseId)
  const get = (table, id, q, a) => {
    const item = db.prepare('SELECT * FROM ' + table + ' WHERE org=? AND case_id=? AND id=?').get(a.org, q.caseId, id || '')
    requireValue(item, '关联记录不存在或不属于本案', 404)
    return item
  }
  const entry = (q, a) => get('account_entries', q.entryId, q, a)
  const voucher = (id, q, a) => get('invoice_evidence', id, q, a)
  const contractList = async (q, a) => (await a.call('cases/contracts/finance-options?' + new URLSearchParams({ caseId: q.caseId }))).contracts
  const checkContract = async (q, a) => { const c = (await contractList(q, a)).find(x => x.id === q.contractId); requireValue(c, '合同不属于当前案件', 404); return c }
  const links = id => db.prepare('SELECT i.* FROM invoice_evidence i JOIN fee_invoices f ON i.id=f.invoice_id WHERE f.fee_id=? ORDER BY i.issued_on,i.rowid').all(id)
  const recomputeInvoiceStatus = (e, on = '9999-12-31') => {
    const rows = links(e.id).filter(i => i.issued_on <= on), net = sum(rows), due = BigInt(e.amount_cents)
    return { status: net <= 0n ? rows.some(i => BigInt(i.amount_cents) < 0n) ? 'reversed_pending' : 'uninvoiced' : net < due ? 'partial' : 'invoiced', invoiced_yuan: yuan(net), invoice_ids: rows.map(i => i.id), notes: net > due ? ['超票 ' + yuan(net - due) + ' 元'] : [] }
  }
  const link = (bill, e) => {
    requireValue(e.entry_kind === 'income' && !e.source_entry_id && (!bill.receipt_id || bill.receipt_id === e.id) && bill.contract_id === e.contract_id, '凭证与收款归属不符')
    requireValue(!db.prepare('SELECT 1 FROM account_entries WHERE source_entry_id=?').get(e.id), '该收款已冲正')
    requireValue(!db.prepare('SELECT 1 FROM fee_invoices WHERE invoice_id=?').get(bill.id), '该凭证已关联', 409)
    const rows = links(e.id)
    if (bill.original_id) {
      const orig = rows.find(r => r.id === bill.original_id)
      requireValue(orig, '原票未关联同一笔收款')
      if (BigInt(orig.amount_cents) < 0n) requireValue(sum(rows.filter(i => i.original_id === orig.id)) + BigInt(bill.amount_cents) <= -BigInt(orig.amount_cents), '超过该红票待重开金额')
    }
    if (BigInt(bill.amount_cents) < 0n) requireValue(sum(rows) + BigInt(bill.amount_cents) >= 0n, '冲红超过已关联票额')
    db.prepare('INSERT INTO fee_invoices VALUES(?,?)').run(e.id, bill.id)
  }
  const bump = id => db.prepare('UPDATE account_entries SET revision=revision+1 WHERE id=?').run(id)
  return { all, get, entry, voucher, contractList, checkContract, links, recomputeInvoiceStatus, link, bump }
}

function mountEvidenceRoutes(db, write, audit, h) {
  const saveEvidence = (reissue) => async (q, a) => {
    await h.checkContract(q, a)
    const { bytes } = await verifyDoc(q, a, q.doc)
    return () => {
      const hash = createHash('sha256').update(bytes).digest('hex'), relation = q.kind_relation
      requireValue(['contract', 'receipt'].includes(relation) && q.number?.trim(), '选择合同或收款归属并填写票号')
      const e = q.entryId ? h.entry(q, a) : null
      requireValue(e || relation === 'contract', '先指定收款')
      const scope = h.all('invoice_evidence', q, a).filter(i => i.contract_id === q.contractId && i.kind_relation === relation && i.receipt_id === (relation === 'receipt' ? e.id : null))
      const prior = scope.find(i => i.content_sha256 === hash)
      if (prior) return { invoice: prior, duplicate: true, note: '相同内容已登记，请核对原件编号' }
      revision(q, null)
      const original = q.originalId ? h.voucher(q.originalId, q, a) : null
      if (original) requireValue(original.contract_id === q.contractId && e, '原票归属不符')
      if (reissue) requireValue(original && BigInt(original.amount_cents) < 0n, '请选择冲红凭证')
      else requireValue(q.red || !original, '蓝票请勿指定原票')
      const amount = positive(q.amount_yuan), id = randomUUID()
      if (original) requireValue(day(q.issued_on) >= original.issued_on, '冲红或重开日期不得早于原票')
      if (q.red) requireValue(!reissue && original && BigInt(original.amount_cents) > 0n, '须指定原蓝票')
      db.prepare('INSERT INTO invoice_evidence VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)').run(id, a.org, q.caseId, q.contractId, relation, relation === 'receipt' ? e.id : null, q.number.trim(), q.red ? '-' + amount : amount, original?.id ?? null, q.doc.documentId, q.doc.revision, q.doc.wiki_id, hash, day(q.issued_on))
      const invoice = h.voucher(id, q, a)
      if (e) { requireValue(q.entryRevision === e.revision, '收款关联已更新', 409); h.link(invoice, e); h.bump(e.id) }
      audit(a, reissue ? 'invoice.reissue' : 'invoice.save', null, invoice)
      return { invoice, duplicate: false, numberConflict: scope.some(i => i.number === invoice.number), entry: e && h.entry(q, a), state: e && h.recomputeInvoiceStatus(e) }
    }
  }
  write('invoices/save', saveEvidence(false))
  write('invoice/reissue', saveEvidence(true))
  for (const action of ['link', 'unlink']) write('invoice/' + action, async (q, a) => {
    await verifyDoc(q, a, ref(h.voucher(q.id, q, a)))
    return () => {
      const invoice = h.voucher(q.id, q, a), e = h.entry(q, a)
      revision(q, invoice); requireValue(q.entryRevision === e.revision, '收款已更新', 409)
      if (action === 'link') h.link(invoice, e)
      else {
        requireValue(!h.links(e.id).some(i => i.original_id === q.id), '先解除依赖该票的冲红或重开关联', 409)
        requireValue(db.prepare('DELETE FROM fee_invoices WHERE fee_id=? AND invoice_id=?').run(e.id, q.id).changes, '找不到关联', 404)
        requireValue(sum(h.links(e.id)) >= 0n, '解除后出现未配平红票')
      }
      h.bump(e.id); db.prepare('UPDATE invoice_evidence SET revision=revision+1 WHERE id=?').run(q.id)
      audit(a, 'invoice.' + action, { invoice, e }, { invoice: h.voucher(q.id, q, a), entry: h.entry(q, a) })
      return { invoice: h.voucher(q.id, q, a), entry: h.entry(q, a), state: h.recomputeInvoiceStatus(e) }
    }
  })
}

function mountAccountAndPaymentRoutes(db, write, read, audit, h, ledgers, today) {
  const insertEntry = (e, a) => {
    db.prepare('INSERT INTO account_entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(...Object.values(e))
    if (e.entry_kind !== 'escrow') {
      const income = ['income', 'client_recovery'].includes(e.entry_kind), now = new Date().toISOString()
      db.prepare("INSERT INTO fees(id,name,amount_cents,kind,status,occurred_on,received_on,paid_on,case_id,source_type,source_id,source_key,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,'finance',?,?,?, ?,?)").run(e.id, e.entry_kind, e.amount_cents, e.entry_kind === 'expenditure' ? 'advance' : e.entry_kind, income ? 'received' : 'paid', e.occurred_on, income ? e.received_on : '', income ? '' : e.received_on, e.case_id, e.id, 'finance:' + e.id, '财务凭证登记', now, now)
    }
    audit(a, 'account.post', null, e)
    return { entry: e }
  }
  write('account/save', async (q, a) => {
    await h.checkContract(q, a); await verifyDoc(q, a, q.doc)
    return () => {
      revision(q, null)
      requireValue(['income', 'expense', 'escrow', 'expenditure', 'client_recovery'].includes(q.kind), '往来类别无效')
      requireValue(q.receiptKey?.trim(), '请填写唯一业务流水号')
      const prior = db.prepare('SELECT * FROM account_entries WHERE org=? AND receipt_key=?').get(a.org, q.receiptKey.trim())
      if (prior) {
        requireValue(prior.case_id === q.caseId && prior.entry_kind === q.kind && prior.contract_id === q.contractId && prior.amount_cents === positive(q.amount_yuan) && prior.doc_fid === q.doc.documentId && prior.doc_revision === q.doc.revision && prior.received_on === q.received_on && prior.occurred_on === q.occurred_on && prior.source_invoice_id === (q.invoiceId || null) && prior.claim_ledger_id === (q.ledgerId || null), '流水号冲突', 409)
        return { entry: prior, duplicate: true }
      }
      if (q.invoiceId) requireValue(h.get('invoices', q.invoiceId, q, a).status !== 'void', '账单已作废')
      if (q.ledgerId) h.get('claim_ledgers', q.ledgerId, q, a)
      return insertEntry({ id: randomUUID(), org: a.org, case_id: q.caseId, contract_id: q.contractId, entry_kind: q.kind, amount_cents: positive(q.amount_yuan), source_invoice_id: q.invoiceId || null, source_entry_id: null, claim_ledger_id: q.ledgerId || null, doc_fid: q.doc.documentId, doc_revision: q.doc.revision, wiki_id: q.doc.wiki_id, occurred_on: day(q.occurred_on), received_on: day(q.received_on), revision: 1, receipt_key: q.receiptKey.trim() }, a)
    }
  })
  write('account/reverse', async (q, a) => () => {
    const original = h.entry(q, a); revision(q, original)
    requireValue(!original.source_entry_id && !h.links(original.id).length && q.reason?.trim() && day(q.date) >= original.received_on, '请选择未关联票据的原记录和冲正原因')
    requireValue(!db.prepare("SELECT 1 FROM account_entries WHERE source_entry_id=? UNION SELECT 1 FROM account_payments WHERE entry_id=? AND state!='failed'").get(original.id, original.id), '已冲正或仍有关联付款', 409)
    h.bump(original.id)
    const result = insertEntry({ ...original, id: randomUUID(), source_entry_id: original.id, amount_cents: String(-BigInt(original.amount_cents)), occurred_on: q.date, received_on: q.date, revision: 1, receipt_key: null }, a)
    audit(a, 'account.reverse', original, { reason: q.reason, id: result.entry.id }); return result
  })
  write('payment/save', async (q, a) => () => {
    const old = q.id ? h.get('account_payments', q.id, q, a) : null; revision(q, old)
    const e = h.get('account_entries', old?.entry_id || q.entryId, q, a)
    requireValue(!e.source_entry_id && !h.all('account_entries', q, a).some(r => r.source_entry_id === e.id), '往来已冲正')
    requireValue(q.reason?.trim() && (old?.state === 'pending' ? ['paid', 'failed'].includes(q.state) : (!old || old.state === 'failed') && q.state === 'pending'), '付款状态或依据无效', 409)
    const id = old?.id || randomUUID(), amount = old?.amount_cents || positive(q.amount_yuan)
    requireValue(sum(h.all('account_payments', q, a).filter(x => x.entry_id === e.id && x.id !== id && x.state !== 'failed')) + BigInt(amount) <= BigInt(e.amount_cents), '超过该往来可登记金额', 409)
    db.prepare('INSERT OR REPLACE INTO account_payments VALUES(?,?,?,?,?,?,?,?,?)').run(id, a.org, q.caseId, e.id, amount, q.state, q.reason, day(q.date), (old?.revision || 0) + 1)
    const payment = h.get('account_payments', id, q, a); audit(a, 'payment.register', old, payment); return { payment }
  })
  read('finance/original', async (q, a) => { const { row } = await verifyDoc(q, a, { ...q, revision: Number(q.revision) }); return { filename: row.filename, content: row.content } })
  read('case-finance', async (q, a) => {
    const date = day(q.basisDate || today()), contracts = await h.contractList(q, a)
    if (q.contractId) requireValue(contracts.some(c => c.id === q.contractId), '未找到本案合同', 404)
    const parties = await ledgers.parties(q, a), claimList = q.contractId ? [] : await ledgers.snapshot(q, a, date)
    const within = row => !q.contractId || row.contract_id === q.contractId
    const entries = h.all('account_entries', q, a).filter(e => within(e) && e.received_on <= date).map(e => ({ ...e, ...(e.entry_kind === 'income' && h.recomputeInvoiceStatus(e, date)) }))
    const invoices = h.all('invoice_evidence', q, a).filter(i => within(i) && i.issued_on <= date)
    for (const item of [...entries, ...invoices]) item.sourceState = await isCurrentDoc(q, a, item) ? 'current' : 'stale'
    const payments = h.all('account_payments', q, a).filter(p => p.occurred_on <= date && entries.some(e => e.id === p.entry_id)).map(p => ({ ...p, source: ref(entries.find(e => e.id === p.entry_id)) }))
    const totals = Object.fromEntries(['income', 'expense', 'escrow', 'expenditure', 'client_recovery'].map(kind => [kind, yuan(sum(entries.filter(e => e.entry_kind === kind)))]))
    const bills = h.all('invoices', q, a).filter(i => i.issued_on <= date && (!q.contractId || entries.some(e => e.source_invoice_id === i.id)))
    return { date, currency: 'CNY', contracts, parties, claims: claimList, entries, invoices, payments, bills, totals, boundary: '本案凭证往来按到账日期，账单、代管款、垫付、客户受偿均不作律师费实收。付款仅内部登记。风险收费须律师核对实际条款，不自动扣款。' }
  })
}

export function mountRecords({ db, face, transaction, today }) {
  db.exec('CREATE TABLE IF NOT EXISTS finance_audit(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,actor TEXT,action TEXT,old_json TEXT,new_json TEXT,created_at INTEGER);CREATE TABLE IF NOT EXISTS account_entries(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,contract_id TEXT,entry_kind TEXT,amount_cents TEXT,source_invoice_id TEXT,source_entry_id TEXT UNIQUE,claim_ledger_id TEXT,doc_fid TEXT,doc_revision INTEGER,wiki_id TEXT,occurred_on TEXT,received_on TEXT,revision INTEGER,receipt_key TEXT,UNIQUE(org,receipt_key));CREATE TABLE IF NOT EXISTS account_payments(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,entry_id TEXT,amount_cents TEXT,state TEXT,reason TEXT,occurred_on TEXT,revision INTEGER);CREATE TABLE IF NOT EXISTS invoice_evidence(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,contract_id TEXT,kind_relation TEXT,receipt_id TEXT,number TEXT,amount_cents TEXT,original_id TEXT,doc_fid TEXT,doc_revision INTEGER,wiki_id TEXT,content_sha256 TEXT,issued_on TEXT,revision INTEGER);CREATE TABLE IF NOT EXISTS fee_invoices(fee_id TEXT,invoice_id TEXT UNIQUE,PRIMARY KEY(fee_id,invoice_id));')
  const audit = (a, action, before, after) => db.prepare('INSERT INTO finance_audit VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(), a.org, a.caseId, a.id, action, JSON.stringify(before ?? null), JSON.stringify(after ?? null), Date.now())
  const authorize = async (q, a, action) => { requireValue(q.caseId && (!q.currency || q.currency === 'CNY'), '请选择案件。当前账本仅接受 CNY'); await a.check(q.caseId, action); a.caseId = q.caseId }
  const write = (path, prepare) => face(path, true, async (q, a) => { await authorize(q, a, 'edit'); const execute = await prepare(q, a); await authorize(q, a, 'edit'); a.signal.throwIfAborted(); return transaction(execute) })
  const read = (path, execute, post = false) => face(path, post, async (q, a) => { const action = q.format || path === 'finance/original' ? 'export' : 'view'; await authorize(q, a, action); const res = await execute(q, a); await authorize(q, a, action); return res })
  const routes = { db, write, read, verifyDoc, current: isCurrentDoc, audit, revision, report }
  const ledgers = claims(routes), release = timesheets(routes), h = createRecordHelpers(db)
  mountEvidenceRoutes(db, write, audit, h)
  mountAccountAndPaymentRoutes(db, write, read, audit, h, ledgers, today)
  return {
    release,
    extraFees: async (headers, signal, actor) => {
      if (!db.prepare('SELECT 1 FROM account_entries LIMIT 1').get()) return []
      const a = await actor(signal, headers), allowed = [], visible = new Set(a.cases.map(r => r.id))
      for (const { case_id } of db.prepare('SELECT DISTINCT case_id FROM account_entries WHERE org=?').all(a.org)) {
        if (!visible.has(case_id)) continue
        try { await a.check(case_id, 'view'); allowed.push(case_id) } catch (e) { if (![403, 404].includes(e.calcStatus)) throw e }
      }
      return db.prepare("SELECT f.* FROM fees f JOIN account_entries e ON e.id=f.source_id WHERE f.source_type='finance' AND e.org=? AND e.case_id IN (SELECT value FROM json_each(?))").all(a.org, JSON.stringify(allowed))
    },
  }
}
