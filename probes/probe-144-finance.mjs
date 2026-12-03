#!/usr/bin/env node
/** Synthetic fee dates, integer-cents reconciliation and state transitions. */
// @cat:守卫
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { mountFinanceFace, revenueSummary, businessStatistics } from '../plugins/dsh-engine/calc/finance.js'
let total = 0, failed = 0
const check = async (name, action) => { total++; try { await action(); console.log(`PASS ${name}`) } catch (error) { failed++; console.error(`FAIL ${name}: ${error.stack}`) } }
const fee = (id, kind, status, amount, occurred, received = '', paid = '', caseId = 'A') => ({ id, name: `合成${id}`, kind, status, amount_cents: amount, occurred_on: occurred, received_on: received, paid_on: paid, case_id: caseId, deleted_on: '' })
const fixtures = [fee('one','income','received','50000','2026-11-30','2026-12-02'), fee('two','income','pending','30000','2025-06-01'), fee('three','advance','pending','20000','2025-07-01','','2025-07-01'), fee('four','expense','paid','10000','2026-12-01','','2026-12-03'), fee('five','advance','received','15000','2024-01-01','2026-12-01','2024-01-01','B'), fee('six','income','received','7000','2024-02-01','2025-03-01','','B'), fee('future','income','pending','99900','2027-01-01'), fee('undated','income','pending','500',''), { ...fee('deleted','income','received','60000','2026-12-01','2026-12-02'), deleted_on: '2026-12-03' }]
const cases = [{ id: 'A', title: '合成甲', opened_on: '2025-01-01', closed_on: '2026-12-01', case_status: 'closed', case_type: 'civil_first', owner: '合成甲律师', cause: '合成案由', party: '合成甲方' }, { id: 'B', title: '合成乙', opened_on: '2024-06-01', closed_on: '', case_status: 'active', case_type: 'enforcement', owner: '', party: '合成乙方' }, { id: 'C', title: '合成未标日', opened_on: '', closed_on: '', case_status: 'draft', case_type: '' }]
const options = { asOf: '2026-12-04' }
await check('four-cards-independent-reconciliation', () => assert.deepEqual(revenueSummary(fixtures, options).cards, { month_received_yuan: '500.00', year_received_yuan: '500.00', pending_yuan: '505.00', fee_pending_yuan: '305.00', advance_pending_yuan: '200.00', paid_yuan: '450.00' }))
await check('advance-recovery-not-lawyer-income', () => assert.equal(revenueSummary(fixtures, options).filtered_received_yuan, '570.00'))
await check('monthly-trend-uses-receipt-date', () => { const rows = revenueSummary(fixtures, options).months; assert.equal(rows.length, 12); assert.equal(rows.at(-1).received_yuan, '500.00'); assert.equal(rows.at(-2).received_yuan, '0.00') })
await check('single-year-months-filter', () => { const rows = revenueSummary(fixtures, { ...options, year: '2025' }).months; assert.equal(rows[2].received_yuan, '70.00'); assert.equal(rows.at(-1).received_yuan, '0.00') })
await check('cross-case-cards-exact', () => { const value = revenueSummary(fixtures, { ...options, caseId: 'A' }); assert.equal(value.cards.paid_yuan, '300.00'); assert.equal(value.filtered_received_yuan, '500.00') })
await check('annual-occurrence-versus-arrival-year', () => { const stats = businessStatistics(fixtures, cases, { ...options, year: '2025' }); assert.deepEqual(stats.cards, { opened: 1, received_yuan: '70.00', pending_yuan: '300.00', advances_yuan: '200.00' }); assert.equal(stats.annual.length, 1); assert.equal(stats.annual[0].total_pending_yuan, '500.00') })
await check('year-filter-applies-structure-and-workload', () => { const stats = businessStatistics(fixtures, cases, { ...options, year: '2024' }); assert.equal(stats.overview.cases, 1); assert.deepEqual(stats.structure.procedure, [{ label: 'enforcement', count: 1 }]); assert.deepEqual(stats.workload, [{ label: '未登记', count: 1 }]) })
await check('boundary-and-missing-date-explicit', () => { const stats = businessStatistics(fixtures, cases, options); assert.match(stats.boundary, /并非历史年末快照/); assert.deepEqual(stats.undated, { cases: 1, fees: 1 }); assert.equal(stats.cards.pending_yuan, '300.00') })
await check('source-conversion-cannot-invent-denominator', () => assert.equal(businessStatistics(fixtures, cases, options).source_conversion.status, 'UNKNOWN'))
await check('integer-cents-over-safe-number-range', () => { const huge = '900719925474099312345'; const rows = [fee('huge','income','received',huge,'2026-12-01','2026-12-02'), fee('cent','income','received','1','2026-12-01','2026-12-02')]; assert.equal(revenueSummary(rows, options).cards.month_received_yuan, '9007199254740993123.46') })
const root = mkdtempSync(join('probes', 'out', 'p144-finance-')), path = join(root, 'calc.db'), db = new DatabaseSync(path), routes = new Map(), capturedHeaders = []
mountFinanceFace(db, (name, methods, handler) => routes.set(name, { methods, handler }), async (path, body, signal, headers) => { assert.equal(path, '/v1/dsh/plugin-api/api/juscite-cases/workbench/cases'); assert.equal(body, undefined); capturedHeaders.push(headers); await Promise.resolve(); return { cases } })
const call = async (path, input, headers) => { const name = path.split('?')[0]; const response = await routes.get(name).handler(new Request(`http://127.0.0.1/${path}`, input === undefined ? {} : { method: 'POST', body: JSON.stringify(input) }), headers); return response.json() }
const rejects = async (path, body, pattern, status = 400) => assert.rejects(() => call(path, body), (error) => error.calcStatus === status && pattern.test(error.message))
let manual, sourceCase
const input = { name: '合成咨询费', amount_cents: '50000', kind: 'income', status: 'received', occurred_on: '2026-12-01', received_on: '2026-12-02', case_id: 'A', source_type: 'consultation', source_id: 'manual-consultation' }
await check('manual-fee-persisted', async () => { const value = await call('fees/save', input); manual = value.record; assert.equal(manual.amount_cents, '50000'); assert.equal(manual.revision, 1); assert.equal(value.created, true) })
await check('receipt-to-pending-clears-arrival-date', async () => { manual = (await call('fees/state', { id: manual.id, status: 'pending', expected_revision: manual.revision })).record; assert.equal(manual.received_on, ''); assert.equal(manual.status, 'pending') })
await check('stale-revision-refused', () => rejects('fees/state', { id: manual.id, status: 'received', received_on: '2026-12-03', expected_revision: 1 }, /已被其他操作更新/, 409))
await check('pending-back-to-received-requires-date', async () => { await rejects('fees/state', { id: manual.id, status: 'received', expected_revision: manual.revision }, /实际到账日期/); manual = (await call('fees/state', { id: manual.id, status: 'received', received_on: '2026-12-03', expected_revision: manual.revision })).record; assert.equal(manual.received_on, '2026-12-03') })
await check('source-case-closure-idempotent', async () => { const source = { name: '合成代理费', amount_cents: '120000', source_type: 'case', source_id: 'A', case_id: 'B', closed_on: '2026-12-01' }; const first = await call('fees/source-close', source); sourceCase = first.record; assert.equal(first.created, true); assert.equal(sourceCase.case_id, 'A'); const second = await call('fees/source-close', source); assert.equal(second.created, false); assert.equal(second.record.id, sourceCase.id) })
await check('unclosed-case-cannot-book-close-fee', () => rejects('fees/source-close', { name: '不能提前入账', amount_cents: '100', source_type: 'case', source_id: 'B', closed_on: '2026-12-01' }, /尚未.*完成结案/))
await check('concurrent-source-close-inserts-once', async () => { const source = { name: '合成已结咨询费', amount_cents: '50000', source_type: 'consultation', source_id: 'synthetic-closed-consultation', closed_on: '2026-12-01', received_on: '2026-12-02', case_id: 'A' }; const values = await Promise.all(Array.from({ length: 5 }, () => call('fees/source-close', source))); assert.equal(values.filter((row) => row.created).length, 1); assert.equal(new Set(values.map((row) => row.record.id)).size, 1) })
await check('delete-tombstone-does-not-rebook', async () => { await call('fees/delete', { id: sourceCase.id, expected_revision: sourceCase.revision }); const again = await call('fees/source-close', { name: '不能复活', amount_cents: '120000', source_type: 'case', source_id: 'A', closed_on: '2026-12-01' }); assert.equal(again.deleted, true); assert.equal(again.created, false); assert.ok(!(await call('fees')).records.some((row) => row.id === sourceCase.id)) })
await check('ledger-case-filter-no-leak', async () => { assert.equal((await call('fees?case_id=B')).records.length, 0); assert.equal((await call('fees?case_id=A')).records.length, 2) })
await check('money-boundary-rejects-floating-cents', () => rejects('fees/save', { ...input, amount_cents: 1.5 }, /整数分/))
await check('money-array-is-not-an-integer-field', () => rejects('fees/save', { ...input, amount_cents: [50000] }, /整数分/))
await check('notes-object-is-not-text', () => rejects('fees/save', { ...input, notes: { unexpected: true } }, /notes.*文本/))
await check('source-fee-category-is-immutable', async () => { const source = (await call('fees')).records.find((row) => row.source_key); await rejects('fees/save', { ...source, kind: 'expense', status: 'pending', expected_revision: source.revision }, /不能更改收支类别/) })
await check('invalid-calendar-date-refused', () => rejects('fees/save', { ...input, occurred_on: '2026-02-30' }, /日期|日|公历/))
await check('invalid-request-object-refused', () => rejects('fees/state', null, /资料对象/))
await check('unknown-case-refused', () => rejects('fees/save', { ...input, case_id: 'not-a-case' }, /关联案件不存在/))
await check('API-summary-and-statistics-reconcile', async () => { const summary = await call('revenue?case_id=A'), stats = await call('statistics?case_id=A&year=2026'); assert.equal(summary.cards.year_received_yuan, '1000.00'); assert.equal(stats.cards.received_yuan, '1000.00'); assert.equal(stats.annual.length, 1) })
await check('captured-admission-headers-reach-case-read', async () => { const headers = { cookie: 'synthetic-session=finance' }; await call('statistics?case_id=A', undefined, headers); assert.equal(capturedHeaders.at(-1), headers) })
db.close()
await check('save-reopen-same-owned-database', () => { const reopened = new DatabaseSync(path, { readOnly: true }); assert.equal(reopened.prepare("SELECT count(*) AS n FROM fees WHERE deleted_on=''").get().n, 2); reopened.close() })
const sourceDb = new DatabaseSync(':memory:'), sourceRoutes = new Map()
mountFinanceFace(sourceDb, (name, methods, handler) => sourceRoutes.set(name, { methods, handler }), async () => { throw new Error('unassociated synthetic advances must not read cases') })
const sourceCall = async (name, input) => (await sourceRoutes.get(name).handler(new Request(`http://127.0.0.1/${name}`, input === undefined ? {} : { method: 'POST', body: JSON.stringify(input) }))).json()
const advanceInput = { name: '合成实际垫付', amount_cents: '20000', kind: 'advance', status: 'pending', occurred_on: '2000-01-01', paid_on: '2000-01-01', due_on: '2026-12-10' }
let advance = (await sourceCall('fees/save', advanceInput)).record
const noDue = (await sourceCall('fees/save', { ...advanceInput, name: '合成缺回收期限', due_on: '' })).record
await sourceCall('fees/save', { ...advanceInput, name: '合成缺付款事实', paid_on: '' })
await sourceCall('fees/save', { ...advanceInput, name: '合成已收回', status: 'received', received_on: '2000-01-02' })
await sourceCall('fees/save', { ...advanceInput, name: '合成未来付款', paid_on: '2099-01-01' })
await sourceCall('fees/save', { ...advanceInput, name: '合成收入非垫付', kind: 'income' })
await check('notification-source-real-paid-unrecovered-with-due', async () => {
  const value = await sourceCall('notification-sources'); assert.equal(value.available.advance, true); assert.deepEqual(value.advance, [{ id: advance.id, title: advance.name, due: '2026-12-10', caseId: '', direction: 'advance', paid: true, recovered: false }]); assert.deepEqual(sourceRoutes.get('notification-sources').methods, ['GET', 'HEAD'])
})
await check('notification-missing-date-is-precise-partial', async () => { const value = await sourceCall('notification-sources'); assert.equal(value.partial.advance.status, 'PARTIAL'); assert.equal(value.partial.advance.missing_due_on, 1); assert.equal(value.partial.advance.missing_paid_on, 1) })
await check('notification-read-does-not-write-ledger', async () => { const before = sourceDb.prepare('SELECT total_changes() AS n').get().n; await sourceCall('notification-sources'); assert.equal(sourceDb.prepare('SELECT total_changes() AS n').get().n, before) })
await check('notification-recovery-and-reversal-retain-stable-id', async () => { advance = (await sourceCall('fees/state', { id: advance.id, expected_revision: advance.revision, status: 'received', received_on: '2000-01-02' })).record; assert.equal((await sourceCall('notification-sources')).advance.length, 0); advance = (await sourceCall('fees/state', { id: advance.id, expected_revision: advance.revision, status: 'pending' })).record; assert.equal((await sourceCall('notification-sources')).advance[0].id, advance.id) })
await check('notification-deletion-removes-source', async () => { await sourceCall('fees/delete', { id: advance.id, expected_revision: advance.revision }); assert.equal((await sourceCall('notification-sources')).advance.length, 0) })
await check('notification-entered-due-is-retained-not-guessed', async () => { await sourceCall('fees/save', { ...noDue, expected_revision: noDue.revision, due_on: '2026-12-20' }); const value = await sourceCall('notification-sources'); assert.equal(value.advance[0].id, noDue.id); assert.equal(value.advance[0].due, '2026-12-20'); assert.equal(value.partial.advance.missing_due_on, 0) })
sourceDb.close()
await check('legacy-ledger-upgrade-keeps-record-and-unknown-due', async () => {
  const legacy = new DatabaseSync(':memory:'), routes = new Map()
  legacy.exec(`CREATE TABLE fees(id TEXT PRIMARY KEY,name TEXT NOT NULL,amount_cents TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,occurred_on TEXT NOT NULL,received_on TEXT NOT NULL,paid_on TEXT NOT NULL,case_id TEXT NOT NULL,source_type TEXT NOT NULL,source_id TEXT NOT NULL,source_key TEXT UNIQUE,notes TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_on TEXT NOT NULL DEFAULT '');INSERT INTO fees VALUES('legacy','合成旧垫付','20000','advance','pending','2000-01-01','','2000-01-01','','manual','',NULL,'旧备注',1,'2000-01-01','2000-01-01','')`)
  try { mountFinanceFace(legacy, (name, methods, handler) => routes.set(name, handler), async () => ({ cases: [] })); const row = legacy.prepare("SELECT * FROM fees WHERE id='legacy'").get(); assert.equal(row.amount_cents, '20000'); assert.equal(row.notes, '旧备注'); assert.equal(row.due_on, ''); const value = await (await routes.get('notification-sources')(new Request('http://127.0.0.1/notification-sources'))).json(); assert.equal(value.advance.length, 0); assert.equal(value.partial.advance.missing_due_on, 1) } finally { legacy.close() }
})
console.log(`probe-144-finance: ${total - failed}/${total} PASS; root=${root}`)
process.exit(failed ? 1 : 0)
