import { randomUUID } from 'node:crypto'
import { calcError, centsToYuanString as yuan, percentToRational } from './arithmetic.js'
import { accrued, basisFor, day, daysBetween, money } from './upstream/exec-finance-ref/interest-calc.js'

const targets = ['principal', 'interest', 'cost']
const check = (ok, why, status = 400) => { if (!ok) throw calcError(why, status) }
const value = x => String(x ?? '').trim()
const sum = items => items.reduce((s, n) => s + BigInt(n), 0n)
const balance = c => sum(targets.map(t => c[t + '_cents']))

export function calculateInterestPeriods(component, rules, entries, basisDate) {
  const end = component.closed_on && component.closed_on < basisDate ? component.closed_on : basisDate
  const start = component.opened_on, points = new Set([start, end])
  const add = d => { if (d > start && d < end) points.add(d) }
  for (const r of rules) { add(r.effective_from); add(r.effective_to); for (const ref of r.reference) add(ref.from) }
  for (const e of entries) if (e.allocation_target === 'principal') add(e.occurred_on)
  if (rules.some(r => r.basis === 'actual')) for (let y = Number(start.slice(0, 4)) + 1; y <= Number(end.slice(0, 4)); y++) add(String(y) + '-01-01')
  const dates = [...points].sort(), periods = []
  for (let i = 1; i < dates.length; i++) {
    const from = dates[i - 1], to = dates[i]
    if (from >= end) break
    const rule = rules.find(r => r.effective_from <= from && (!r.effective_to || r.effective_to > from))
    const principal = BigInt(component.principal_cents) + sum(entries.filter(e => e.allocation_target === 'principal' && e.occurred_on <= from).map(e => e.amount_cents))
    if (!rule || !principal) continue
    const ref = rule.variable && rule.reference.find(r => r.from <= from)
    if (rule.variable && !ref) return { computable: false, reason: 'rate_basis_missing', from, periods }
    const percent = rule.variable ? ref.rate_percent : rule.rate_percent, days = daysBetween(from, to), basis = basisFor(rule.basis, from)
    const amount = accrued(principal, percent, days, basis)
    periods.push({ from, to, days, basis, principal_yuan: yuan(principal), rate_percent: percent, rate_source: ref?.source ?? rule.rate_source, rule_id: rule.id, interest_cents: String(amount), interest_yuan: yuan(amount) })
  }
  return { computable: true, periods }
}

function createClaimStore(db, currentSource) {
  const get = (q, a, id = q.ledgerId) => {
    const row = db.prepare('SELECT * FROM claim_ledgers WHERE id=? AND case_id=? AND org=?').get(id || '', q.caseId, a.org)
    check(row, '债权台账不存在或不属于本案', 404)
    return row
  }
  const components = id => db.prepare('SELECT * FROM claim_components WHERE ledger_id=? ORDER BY rowid').all(id)
  const loadRules = id => db.prepare('SELECT * FROM claim_interest_rules WHERE component_id=? ORDER BY effective_from DESC').all(id).map(r => ({ ...r, reference: JSON.parse(r.reference_json) }))
  const lines = id => db.prepare('SELECT * FROM claim_entries WHERE ledger_id=? ORDER BY occurred_on,rowid').all(id)
  const parties = async (q, a) => (await a.call('cases/parties/list?' + new URLSearchParams({ caseId: q.caseId }))).parties
  const scope = async (q, a) => {
    const ledger = get(q, a), people = await parties(q, a)
    for (const c of components(ledger.id)) {
      check(people.some(p => p.id === c.party_id), '当事人已变更，请核对', 409)
      check(await currentSource(q, a, c), '分量原件已变更，请核对', 409)
    }
    for (const e of lines(ledger.id).filter(e => !e.ref_entry_id)) check(await currentSource(q, a, e), '分配凭证已变更，请核对', 409)
    return ledger
  }
  const increase = id => db.prepare('UPDATE claim_ledgers SET revision=revision+1 WHERE id=?').run(id)
  const buildStatement = (ledger, basisDate) => {
    const entries = lines(ledger.id).filter(e => e.occurred_on <= basisDate)
    const parts = components(ledger.id).filter(c => c.opened_on <= basisDate).map(c => {
      const related = entries.filter(e => e.component_id === c.id), rules = loadRules(c.id), calculation = calculateInterestPeriods(c, rules, related, basisDate)
      const row = { ...c, ...calculation, rules, initial: { principal: c.principal_cents, interest: c.interest_cents, cost: c.cost_cents } }
      for (const t of targets) {
        const total = BigInt(c[t + '_cents']) + sum(related.filter(e => e.allocation_target === t).map(e => e.amount_cents)) + (t === 'interest' ? sum(calculation.periods.map(p => p.interest_cents)) : 0n)
        row[t + '_cents'] = String(total); row[t + '_yuan'] = yuan(total)
      }
      return row
    })
    const computed = parts.every(c => c.computable)
    const groups = db.prepare('SELECT * FROM claim_payments WHERE ledger_id=? AND occurred_on<=? ORDER BY occurred_on,rowid').all(ledger.id, basisDate)
    return { ...ledger, basisDate, components: parts, entries, groups, computable: computed, reason: computed ? null : 'rate_basis_missing', total_yuan: computed ? yuan(sum(parts.map(balance))) : null }
  }
  return { get, components, lines, parties, scope, increase, buildStatement }
}

function insertLedgerComponents(db, ledgerId, list) {
  for (const c of list) {
    const key = randomUUID(), start = day(c.opened_on), end = c.closed_on ? day(c.closed_on) : null
    check(value(c.label) && (!end || start < end), '分量名或期间无效')
    db.prepare('INSERT INTO claim_components VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(key, ledgerId, c.partyId, c.label, String(money(c.principal_yuan)), String(money(c.interest_yuan ?? '0')), String(money(c.cost_yuan ?? '0')), start, end, c.doc.documentId, c.doc.revision, c.doc.wiki_id)
    const seen = new Set()
    for (const r of c.rules || []) {
      const since = day(r.effective_from), until = r.effective_to ? day(r.effective_to) : null
      check(!seen.has(since) && (!until || until > since) && value(r.rate_source), '规则生效日重复、期间无效或缺少来源')
      seen.add(since); basisFor(r.basis, since)
      if (!r.variable) percentToRational(r.rate_percent, '约定利率')
      const nodes = (r.reference || []).map(v => { percentToRational(v.rate_percent, '基准'); check(value(v.source), '基准依据待补'); return { from: day(v.from), source: v.source, rate_percent: v.rate_percent } }).sort((x, y) => y.from.localeCompare(x.from))
      check(new Set(nodes.map(n => n.from)).size === nodes.length, '同日基准冲突')
      db.prepare('INSERT INTO claim_interest_rules VALUES(?,?,?,?,?,?,?,?,?,?)').run(randomUUID(), key, r.rate_percent ?? null, r.rate_source, String(r.basis), since, until, r.variable ? 1 : 0, JSON.stringify(nodes), r.legal_basis || 'UNKNOWN')
    }
  }
}

function previewAllocation(s, revision, q, a) {
  const ledger = s.get(q, a); revision(q, ledger)
  const current = s.buildStatement(ledger, day(q.date))
  check(current.computable, 'rate_basis_missing')
  check(!s.lines(ledger.id).some(e => e.occurred_on > q.date), '已有后续分配，请按时间顺序复核')
  const amount = money(q.amount_yuan)
  check(amount > 0n && value(q.receiptId), '填写实收金额与唯一银行回单号')
  let left = amount
  const allocations = []
  const apply = (id, target, n) => {
    const c = current.components.find(row => row.id === id)
    check(c && targets.includes(target) && n > 0n && n <= left && n <= BigInt(c[target + '_cents']), '分量、分配目标或分配额无效')
    c[target + '_cents'] = String(BigInt(c[target + '_cents']) - n)
    allocations.push({ componentId: id, target, amount_cents: String(n) }); left -= n
  }
  if (q.parts?.length) for (const p of q.parts) apply(p.componentId, p.target, money(p.amount_yuan))
  else {
    check(['fees_first', 'principal_first'].includes(q.order), '明确选择分配次序')
    for (const t of q.order === 'fees_first' ? ['cost', 'interest', 'principal'] : targets)
      for (const c of current.components) { const avail = BigInt(c[t + '_cents']); if (left && avail > 0n) apply(c.id, t, avail < left ? avail : left) }
  }
  return { ledgerId: ledger.id, date: q.date, receiptId: q.receiptId.trim(), allocations, amount_cents: String(amount), unallocated_cents: String(left), revision: ledger.revision, handling: left ? q.handling || 'unallocated' : 'allocated' }
}

function registerClaimMutations({ db, write, verifyDoc, audit, revision, s }) {
  write('claims/confirm', async (q, a) => {
    await s.scope(q, a); await verifyDoc(q, a, q.doc)
    return () => {
      const preview = previewAllocation(s, revision, q, a)
      check(q.confirmed === true && JSON.stringify(preview) === JSON.stringify(q.preview), '请重新核对并确认分配预览', 409)
      check(['allocated', 'unallocated', 'refund_pending'].includes(preview.handling), '请选择留待分配或待退款')
      const id = randomUUID(), ledger = s.get(q, a)
      check(!db.prepare('SELECT 1 FROM claim_payments WHERE org=? AND receipt_id=?').get(a.org, q.receiptId.trim()), '回单已登记', 409)
      db.prepare('INSERT INTO claim_payments VALUES(?,?,?,?,?,?,?,?)').run(id, a.org, ledger.id, q.receiptId.trim(), preview.amount_cents, q.date, preview.unallocated_cents, preview.handling)
      for (const line of preview.allocations) {
        const key = randomUUID()
        db.prepare('INSERT INTO claim_entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(key, ledger.id, line.componentId, line.target, '-' + line.amount_cents, 'out', q.date, null, line.target, id, q.doc.documentId, q.doc.revision, q.doc.wiki_id, 1)
        db.prepare('INSERT INTO claim_allocations VALUES(?,?,?,?,?)').run(randomUUID(), id, key, line.amount_cents, 'confirmed')
      }
      s.increase(ledger.id); audit(a, 'claim.payment', ledger, { paymentGroupID: id, ...preview })
      return { paymentGroupID: id, statement: s.buildStatement(s.get(q, a), q.date) }
    }
  })
  write('claims/reverse', async (q, a) => {
    await s.scope(q, a)
    return () => {
      const ledger = s.get(q, a); revision(q, ledger)
      const e = s.lines(ledger.id).find(r => r.id === q.entryId)
      check(e && !e.ref_entry_id && value(q.reason) && day(q.date) >= e.occurred_on, '请选择本账分配及冲正原因')
      check(!s.lines(ledger.id).some(r => r.ref_entry_id === e.id), '已冲正', 409)
      const id = randomUUID()
      db.prepare('INSERT INTO claim_entries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, ledger.id, e.component_id, e.entry_kind, String(-BigInt(e.amount_cents)), 'in', q.date, e.id, e.allocation_target, e.payment_group_id, e.doc_fid, e.doc_revision, e.wiki_id, 1)
      s.increase(ledger.id); audit(a, 'claim.reverse', e, { id, reason: q.reason }); return { statement: s.buildStatement(s.get(q, a), q.date) }
    }
  })
}

export function claims({ db, write, read, verifyDoc, current: currentSource, audit, revision, report }) {
  db.exec('CREATE TABLE IF NOT EXISTS claim_ledgers(id TEXT PRIMARY KEY,org TEXT,case_id TEXT,parent_id TEXT,name TEXT,confirmed_source TEXT,confirmation_status TEXT,created_at TEXT,revision INTEGER);CREATE TABLE IF NOT EXISTS claim_components(id TEXT PRIMARY KEY,ledger_id TEXT,party_id TEXT,label TEXT,principal_cents TEXT,interest_cents TEXT,cost_cents TEXT,opened_on TEXT,closed_on TEXT,doc_fid TEXT,doc_revision INTEGER,wiki_id TEXT);CREATE TABLE IF NOT EXISTS claim_interest_rules(id TEXT PRIMARY KEY,component_id TEXT,rate_percent TEXT,rate_source TEXT,basis TEXT,effective_from TEXT,effective_to TEXT,variable INTEGER,reference_json TEXT,legal_basis TEXT);CREATE TABLE IF NOT EXISTS claim_entries(id TEXT PRIMARY KEY,ledger_id TEXT,component_id TEXT,entry_kind TEXT,amount_cents TEXT,direction TEXT,occurred_on TEXT,ref_entry_id TEXT UNIQUE,allocation_target TEXT,payment_group_id TEXT,doc_fid TEXT,doc_revision INTEGER,wiki_id TEXT,revision INTEGER);CREATE TABLE IF NOT EXISTS claim_allocations(id TEXT PRIMARY KEY,payment_group_id TEXT,entry_id TEXT,amount_cents TEXT,status TEXT);CREATE TABLE IF NOT EXISTS claim_payments(id TEXT PRIMARY KEY,org TEXT,ledger_id TEXT,receipt_id TEXT,amount_cents TEXT,occurred_on TEXT,unallocated_cents TEXT,handling TEXT,UNIQUE(org,receipt_id));')
  const s = createClaimStore(db, currentSource)
  write('claims/save', async (q, a) => {
    const people = await s.parties(q, a)
    if (!q.ledgerId) {
      check(q.components?.length && q.components.length <= 100, '须提供 1 至 100 项债权')
      for (const c of q.components) { check(people.some(p => p.id === c.partyId), '当事人不属于本案'); await verifyDoc(q, a, c.doc) }
    } else await s.scope(q, a)
    return () => {
      const existing = q.ledgerId ? s.get(q, a) : null; revision(q, existing)
      const id = q.ledgerId || randomUUID()
      check(value(q.name) && value(q.confirmed_source) && q.confirmed === true, '须明确名称并人工确认来源')
      for (let parent = q.parentId; parent; parent = s.get(q, a, parent).parent_id) check(parent !== id, '父子台账不能循环')
      if (existing) { check(!q.components, '原始分量不可覆盖，请追加变动'); db.prepare('UPDATE claim_ledgers SET name=?,parent_id=?,confirmed_source=?,revision=revision+1 WHERE id=?').run(q.name, q.parentId || null, q.confirmed_source, id) }
      else { db.prepare('INSERT INTO claim_ledgers VALUES(?,?,?,?,?,?,?,?,1)').run(id, a.org, q.caseId, q.parentId || null, q.name, q.confirmed_source, 'confirmed', new Date().toISOString()); insertLedgerComponents(db, id, q.components) }
      const ledger = s.get(q, a, id); audit(a, 'claim.save', existing, ledger); return { ledger, components: s.components(id) }
    }
  })
  read('claims/preview', async (q, a) => { await s.scope(q, a); return { preview: previewAllocation(s, revision, q, a) } }, true)
  registerClaimMutations({ db, write, verifyDoc, audit, revision, s })
  read('claims/statement', async (q, a) => {
    await s.scope(q, a); const ledger = s.get(q, a)
    if (q.format) revision({ expectedRevision: Number(q.expectedRevision) }, ledger)
    const statement = s.buildStatement(ledger, day(q.basisDate))
    return report('债权余额表', q, statement, [...statement.components, ...statement.entries])
  })
  return {
    parties: s.parties,
    snapshot: async (q, a, basisDate) => {
      const ids = db.prepare('SELECT id FROM claim_ledgers WHERE org=? AND case_id=?').all(a.org, q.caseId)
      for (const { id } of ids) await s.scope({ ...q, ledgerId: id }, a)
      return ids.map(({ id }) => s.buildStatement(s.get(q, a, id), basisDate))
    },
  }
}
