#!/usr/bin/env node
/** #126/#144 synthetic calculator acceptance. No live account/model/network data. */
// @cat:守卫
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { calculatePure, PURE_METHODS, CALCULATOR_GROUPS } from '../plugins/dsh-engine/legal/calc/calculators.js'
import { lookupRate, rateData, fetchOfficialLpr, LPR_SOURCE_URL } from '../plugins/dsh-engine/legal/calc/rates.js'
import { computeGenericRule } from '../plugins/dsh-engine/schedule-links/period.js'
import { calculationWorkbook } from '../plugins/dsh-engine/legal/calc/workbook.js'

let total = 0, failed = 0
const check = async (name, action) => { total++; try { await action(); console.log(`PASS ${name}`) } catch (error) { failed++; console.error(`FAIL ${name}: ${error.stack}`) } }
const source = '合成统计数值，仅用于测试'
const calculated = (method, params) => calculatePure(method, params)
const cases = [
  ['double-full-partial', 'labor.double_wage', { monthly_wage_yuan: '8000', full_months: 3, partial_workdays: 5, month_workdays: 20 }, { total_yuan: '26000.00' }],
  ['noncompete-floor', 'labor.non_compete', { monthly_wage_yuan: '6000', minimum_wage_yuan: '2500', minimum_wage_yuan_source: source, months: 12 }, { total_yuan: '30000.00' }],
  ['fractional-overtime', 'labor.overtime_parameters', { monthly_wage_yuan: '8700', weekday_hours: '1.5', rest_hours: '2', holiday_hours: '0.5' }, { total_yuan: '387.50' }],
  ['piece-rate', 'labor.piece_rate', { unit_price_yuan: '10', extra_units: '20', multiplier_percent: '150', multiplier_source: source }, { total_yuan: '300.00' }],
  ['comprehensive', 'labor.special_overtime', { system: 'comprehensive', monthly_wage_yuan: '8700', cycle_hours: '180', cycle_standard_hours: '168', holiday_hours: '8', extra_multiplier_percent: '150', holiday_multiplier_percent: '300', rule_source: source }, { total_yuan: '1500.00' }],
  ['leave-new', 'annual_leave', { cumulative_years: 8, mode: 'new', date: '2026-03-15' }, { entitlement_days: 4 }],
  ['leave-exit-unit-tenure', 'annual_leave', { cumulative_years: 10, mode: 'termination', unit_start_date: '2026-03-01', date: '2026-06-30', taken_days: 1 }, { entitlement_days: 3, remaining_days: 2 }],
  ['leave-paid', 'annual_leave', { cumulative_years: 20, monthly_wage_yuan: '8700', taken_days: 10 }, { total_300_percent_yuan: '6000.00', extra_200_percent_yuan: '4000.00' }],
  ['injury-grade8-corrected', 'work_injury.disability', { grade: 8, monthly_wage_yuan: '8000', regional_avg_wage_yuan: '6000', regional_avg_wage_yuan_source: source }, { months: 11, total_yuan: '88000.00' }],
  ['injury-wage-floor-minimum', 'work_injury.disability', { grade: 6, monthly_wage_yuan: '1000', regional_avg_wage_yuan: '6000', regional_avg_wage_yuan_source: source, minimum_wage_yuan: '2500', minimum_wage_yuan_source: source }, { total_yuan: '57600.00', monthly_allowance_trial_yuan: '2500.00' }],
  ['injury-local-explicit', 'work_injury.disability', { grade: 10, monthly_wage_yuan: '8000', regional_avg_wage_yuan: '6000', regional_avg_wage_yuan_source: source, local_base_yuan: '6000', local_medical_months: 6, local_employment_months: 12, retirement_discount_percent: '50', regional_policy_source: source }, { local_medical_trial_yuan: '36000.00', local_employment_trial_yuan: '36000.00' }],
  ['nursing', 'work_injury.nursing', { regional_avg_wage_yuan: '6000', regional_avg_wage_yuan_source: source, level: 'partial', months: 12 }, { total_yuan: '21600.00' }],
  ['suspension', 'work_injury.suspension', { monthly_wage_yuan: '8000', months: '3.5' }, { total_yuan: '28000.00' }],
  ['death-three-parts', 'work_injury.death', { monthly_wage_yuan: '8000', regional_avg_wage_yuan: '6000', regional_avg_wage_yuan_source: source, national_income_yuan: '50000', national_income_yuan_source: source, dependents: [{ relation: 'spouse' }, { relation: 'other' }, { relation: 'other', orphan_or_solitary: true }] }, { total_yuan: '1036000.00', pension_allocation_required: true }],
  ['personal-age61', 'personal_injury.compensation', { age: 61, annual_income_yuan: '50000', annual_income_yuan_source: source, disability_percent: '10', medical_yuan: '10000', lost_income_yuan: '3000' }, { total_yuan: '108000.00', compensation_years: 19 }],
  ['personal-age75-death', 'personal_injury.compensation', { age: 75, death: true, annual_income_yuan: '50000', annual_income_yuan_source: source, regional_avg_wage_yuan: '6000', regional_avg_wage_yuan_source: source }, { total_yuan: '286000.00' }],
  ['dependency-year-cap-after-coefficient', 'personal_injury.compensation', { age: 40, annual_income_yuan: '0', annual_income_yuan_source: source, disability_percent: '50', annual_living_expense_yuan: '10000', annual_living_expense_yuan_source: source, dependents: [{ age: 17, providers: 1 }, { age: 17, providers: 1 }, { age: 17, providers: 1 }] }, { total_yuan: '10000.00' }],
  ['traffic-at-fault', 'traffic.allocate', { accident_date: '2026-01-01', at_fault: true, responsibility_percent: '50', death_disability_yuan: '200000', medical_yuan: '30000', property_yuan: '4000' }, { total_yuan: '217000.00' }],
  ['traffic-no-fault', 'traffic.allocate', { accident_date: '2020-09-19', at_fault: false, responsibility_percent: '0', death_disability_yuan: '200000', medical_yuan: '30000', property_yuan: '4000' }, { total_yuan: '19900.00' }],
  ['tax-progressive', 'tax.annual', { taxable_income_yuan: '100000' }, { total_yuan: '7480.00' }],
  ['tax-highest', 'tax.annual', { taxable_income_yuan: '1000000' }, { total_yuan: '268080.00' }],
  ['mortgage-principal', 'loan.repayment', { principal_yuan: '1200', annual_rate_percent: '12', months: 3, mode: 'equal_principal', rate_source: source }, { total_yuan: '1224.00', first_payment_yuan: '412.00' }],
  ['mortgage-zero', 'loan.repayment', { principal_yuan: '1000', annual_rate_percent: '0', months: 3, mode: 'equal_payment', rate_source: source }, { total_yuan: '1000.00', first_payment_yuan: '333.33' }],
  ['deposit', 'deposit.simple', { principal_yuan: '10000', annual_rate_percent: '1', days: 365, rate_source: source }, { interest_yuan: '100.00', total_yuan: '10100.00' }],
  ['lawyer-parameterized', 'lawyer.quote', { amount_yuan: '200000', rate_source: source, bands: [{ up_to_yuan: '100000', rate_percent: '5' }, { up_to_yuan: null, rate_percent: '3' }], uplift_percent: '50' }, { total_yuan: '12000.00' }],
  ['sentence-caller-basis', 'sentence.term', { start_date: '2026-01-01', months: 12, credit_days: 10, counting_source: source }, { due_date: '2026-12-21' }],
  ['date-leap', 'date.difference', { start_date: '2024-02-28', end_date: '2024-03-01' }, { days: 2, inclusive_days: 3 }],
  ['execution-progressive', 'court_fee.execution', { amount_yuan: '100000' }, { total_yuan: '1400.00' }],
  ['execution-flat', 'court_fee.execution', { no_amount: true, flat_fee_yuan: '80', flat_fee_yuan_source: source }, { total_yuan: '80.00' }],
  ['public-notice', 'court_fee.public_notice', {}, { total_yuan: '100.00' }],
].map(([id, target, input, expected]) => ({ id, target, input, expected }))
// Independent arithmetic fixtures for the existing Q03 and transport adapters.
// Original 23 and prior pure 30 remain untouched; this fills catalog coverage.
const adapterCases = [
  ['courtfee', 'court_fee.court_fee', { amount_yuan: '100000' }, { total_yuan: '2300.00' }],
  ['preservation', 'court_fee.preservation', { amount_yuan: '100000' }, { total_yuan: '1020.00' }],
  ['fee-share', 'court_fee.share', { amount_yuan: '100000', preservation_amount_yuan: '100000', parties: [{ name: '甲', amount_yuan: '60000' }, { name: '乙', amount_yuan: '40000' }] }, { total_yuan: '3320.00' }],
  ['payment-order', 'court_fee.payment_order', { amount_yuan: '100000' }, { total_yuan: '766.67' }],
  ['segmented', 'interest.segmented', { principal_yuan: '100000', segments: [{ from: '2025-01-01', to: '2026-01-01', annual_rate_percent: '3', rate_source: source }] }, { total_yuan: '3000.00' }],
  ['reference', 'interest.reference', { principal_yuan: '100000', start_date: '2020-04-20', end_date: '2020-07-29', era: 'LPR', tenor: '1y' }, { total_yuan: '1054.79' }],
  ['four-times', 'loan.lpr_four_times', { principal_yuan: '100000', contract_date: '2020-04-20', days: 365 }, { interest_yuan: '15400.00', total_yuan: '115400.00' }],
  ['penalty', 'civil.penalty', { base_yuan: '100000', per: 'day', day_rate_percent: '0.01', days: 30 }, { total_yuan: '300.00' }],
  ['delay', 'interest.delay', { principal_yuan: '100000', days: 100 }, { total_yuan: '1750.00' }],
  ['contingency', 'lawyer.contingency_fee', { amount_yuan: '1000000', case_type: '财产争议' }, { cap_total_yuan: '180000.00' }],
  ['severance', 'labor.severance', { monthly_wage_yuan: '8000', hire_date: '2020-01-01', end_date: '2025-01-01' }, { total_yuan: '40000.00' }],
  ['arrears', 'labor.wage_arrears', { owed_yuan: '8000', paid_yuan: '5000' }, { total_yuan: '3000.00' }],
  ['period', 'period.generic', { start: '2026-03-02', rule: { unit: 'day', n: 15, from: 'next', skip: false, law: source } }, { due: '2026-03-17' }],
  ['amount-words', 'amount.words', { amount_yuan: '0' }, { words: '零元整' }],
  ['legacy-overtime', 'labor.overtime', { monthly_wage_yuan: '8700', weekday_hours: 2 }, { total_yuan: '150.00' }],
].map(([id, target, input, expected]) => ({ id: `adapter-${id}`, target, input, expected }))
for (const entry of cases) await check(`independent/${entry.id}`, () => { const out = calculated(entry.target, entry.input); for (const [key, expected] of Object.entries(entry.expected)) assert.equal(out[key], expected) })
await check('pure-deterministic', () => { for (const entry of cases) assert.equal(JSON.stringify(calculated(entry.target, entry.input)), JSON.stringify(calculated(entry.target, entry.input))) })
await check('source-failclosed', () => assert.throws(() => calculated('work_injury.disability', { grade: 8, monthly_wage_yuan: '8000', regional_avg_wage_yuan: '6000' }), /source/))
await check('double-wage-eleven-month-ceiling', () => assert.throws(() => calculated('labor.double_wage', { monthly_wage_yuan: '8000', full_months: 11, partial_workdays: 1, month_workdays: 20 }), /上限11个月/))
await check('all-ten-injury-grades-official-months', () => { for (const [index, months] of [27, 25, 23, 21, 18, 16, 13, 11, 9, 7].entries()) assert.equal(calculated('work_injury.disability', { grade: index + 1, monthly_wage_yuan: '8000', regional_avg_wage_yuan: '6000', regional_avg_wage_yuan_source: source, minimum_wage_yuan: '2500', minimum_wage_yuan_source: source }).months, months) })
await check('old-traffic-failclosed', () => assert.throws(() => calculated('traffic.allocate', { accident_date: '2020-09-18', at_fault: true, responsibility_percent: '100' }), /旧事故/))
await check('special-no-guessed-multiplier', () => assert.throws(() => calculated('labor.special_overtime', { system: 'irregular' }), /rule_source/))
await check('table-intake-63', () => { assert.equal(rateData.intake.rows.length, 63); assert.equal(rateData.intake.matched_values, 63); assert.ok(rateData.intake.rows.every((row) => row.values_matched && row.source_url.startsWith('https://www.boc.cn/'))) })
// The real benchmark now has issuer primary evidence. Retain this negative
// contract with an explicitly synthetic UNKNOWN source, never alter rate facts.
const pendingRates = [{ era: 'BENCHMARK', effective_on: '2015-10-24', published_on: null, rates_percent: { within_1y: '4.35' }, issuer_primary_check: 'UNKNOWN', issuer_original_check: 'UNKNOWN', verification: 'SYNTHETIC_UNVERIFIED' }]
await check('pending-benchmark-not-promoted', () => assert.throws(() => lookupRate({ era: 'BENCHMARK', date: '2015-10-24' }, pendingRates), /SOURCE_UNVERIFIED/))
await check('future-no-extrapolation', () => assert.throws(() => lookupRate({ date: '2026-12-20', candidate: true }), /COVERAGE_MISSING/))
await check('lpr-two-tenors', () => assert.throws(() => lookupRate({ date: '2026-06-22', tenor: '6m', candidate: true }), /无期限档/))
await check('issuer-88-rows-verified', () => { assert.equal(rateData.records.filter((row) => row.era === 'LPR' && row.issuer_original_check === 'VERIFIED').length, 88); assert.equal(lookupRate({ date: '2026-06-22' }).rate_percent, '3.00'); assert.equal(lookupRate({ date: '2021-02-20' }).published_on, '2021-02-20') })
await check('correct-February-publication', () => { assert.equal(lookupRate({ date: '2026-02-20', candidate: true }).published_on, '2026-01-20'); assert.equal(lookupRate({ date: '2026-02-24', candidate: true }).published_on, '2026-02-24') })
await check('benchmark-five-to-three-tenors', () => { assert.equal(lookupRate({ era: 'BENCHMARK', date: '2014-11-22', tenor: '1y', candidate: true }).tenor, 'within_1y'); assert.equal(lookupRate({ era: 'BENCHMARK', date: '2006-08-19', tenor: '1y', candidate: true }).tenor, '6m_to_1y') })
const verifiedRates = [{ era: 'LPR', published_on: '2020-04-20', rates_percent: { '1y': '3.85', over_5y: '4.65' }, source_url: 'https://example.invalid/synthetic', verification: 'SYNTHETIC', issuer_original_check: 'VERIFIED' }, { era: 'LPR', published_on: '2020-08-20', rates_percent: { '1y': '3.85', over_5y: '4.65' }, source_url: 'https://example.invalid/synthetic', verification: 'SYNTHETIC', issuer_original_check: 'VERIFIED' }]
await check('reference-100-days-independent', () => assert.equal(calculatePure('interest.reference', { principal_yuan: '100000', start_date: '2020-04-20', end_date: '2020-07-29', era: 'LPR', tenor: '1y' }, { rates: verifiedRates }).total_yuan, '1054.79'))
await check('actual-source-same-rate-nodes-merge-before-rounding', () => { const result = calculated('interest.reference', { principal_yuan: '100000', start_date: '2020-04-20', end_date: '2020-07-29', era: 'LPR', tenor: '1y' }); assert.equal(result.total_yuan, '1054.79'); assert.equal(result.breakdown.length, 1); assert.equal(result.breakdown[0].days, 100); assert.equal(result.breakdown[0].rate_references.length, 4) })
await check('four-times-independent', () => assert.equal(calculatePure('loan.lpr_four_times', { principal_yuan: '100000', contract_date: '2020-04-20', days: 365 }, { rates: verifiedRates }).interest_yuan, '15400.00'))
await check('annuity-independent-Decimal-360-periods', () => {
  const independent = spawnSync('py', ['-3', '-c', `
from decimal import Decimal as D, localcontext, ROUND_HALF_UP
import json
with localcontext() as c:
 c.prec=100
 balance=D('1000000');r=D('0.035')/12;n=360
 payment=(balance*r*(1+r)**n/((1+r)**n-1)).quantize(D('.01'),rounding=ROUND_HALF_UP)
 interest_sum=D(0);rows=[]
 for month in range(1,n+1):
  interest=(balance*r).quantize(D('.01'),rounding=ROUND_HALF_UP)
  principal=balance if month==n else payment-interest
  balance-=principal;interest_sum+=interest
  rows.append([str(principal),str(interest),str(balance)])
 print(json.dumps({'payment':str(payment),'interest':str(interest_sum),'rows':rows}))
`], { encoding: 'utf8', windowsHide: true })
  assert.equal(independent.status, 0, independent.stderr)
  const expected = JSON.parse(independent.stdout), actual = calculated('loan.repayment', { principal_yuan: '1000000', annual_rate_percent: '3.5', months: 360, mode: 'equal_payment', rate_source: source })
  assert.equal(actual.first_payment_yuan, expected.payment); assert.equal(actual.interest_yuan, expected.interest)
  assert.deepEqual(actual.breakdown.map((row) => [row.principal_yuan, row.interest_yuan, row.balance_yuan]), expected.rows)
})

const repo = fileURLToPath(new URL('..', import.meta.url)), root = mkdtempSync(join(repo, 'probes', 'out', 'p126-'))
const env = { DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_CALC_DB: join(root, 'calc.db') }
const saved = new Map([...Object.keys(env), 'JUSCITE_RUNTIME_URL', 'JUSCITE_RUNTIME_TOKEN'].map((key) => [key, process.env[key]]))
Object.assign(process.env, env)
const imp = (p) => import(pathToFileURL(join(repo, 'runtime', 'dist', p)).href)
const { calcRpc } = await imp('modules/legal-calc.js')
const server = createServer(async (request, response) => {
  response.setHeader('Connection', 'close')
  try { let body = ''; for await (const chunk of request) body += chunk; const input = body?JSON.parse(body):{}
    assert.equal(request.headers.authorization, 'Bearer synthetic-p126-token')
    const path='/v1/dsh/plugin-api/api/juscite-cases/'
    const output = request.url===path+'access/preview'?{principalId:'local',identity_basis:'local_single_user',caseIds:['A']}:
      request.url===path+'workbench/cases'?{cases:[{id:'A'}]}:
      request.url===path+'access/check'?{allowed:input.caseId==='A',caseId:'A'}:
      request.url === '/v1/juscite.legal.calc/rpc' ? calcRpc(input.method, input.params) : { ok: true, result: computeGenericRule(input) }
    response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(output))
  } catch (error) { response.writeHead(400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: { message: error.message } })) }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
process.env.JUSCITE_RUNTIME_URL = `http://127.0.0.1:${server.address().port}`; process.env.JUSCITE_RUNTIME_TOKEN = 'synthetic-p126-token'
const { openStore } = await imp('store/db.js'), { EventBus } = await imp('server/events.js'), { ApprovalGate } = await imp('server/approval-gate.js'), { UserInputGate } = await imp('server/user-input-gate.js'), { DshPluginHost } = await imp('host/dsh/host.js')
mkdirSync(env.JUSCITE_DATA_DIR, { recursive: true })
const store = openStore(env.JUSCITE_DATA_DIR), bus = new EventBus(store), names = [], policies = []
const host = new DshPluginHost({ dataDir: env.JUSCITE_DATA_DIR, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto', registerToolNames: (v) => names.push(...v), registerToolPolicies: (v) => policies.push(...v) })
let seq = 0
const run = async (name, args) => { const id = `calc${++seq}`; store.createThread({ id, title: id, status: 'idle', mode: 'agent' }); store.createTurn({ id: `t${id}`, thread_id: id, status: 'running' }); return host.moduleHost().toolsOf('juscite.bridge.juscite-legal').find((tool) => tool.name === name).run(args, { threadId: id, turnId: `t${id}`, callId: id, mode: 'agent' }) }
const api = (name, options) => host.connectionFetchResolve(`/api/juscite-calc/${name.split('?')[0]}`).fetch(new Request(`http://127.0.0.1/api/juscite-calc/${name}`, options))
const post = (name, input) => api(name, { method: 'POST', body: JSON.stringify(input), headers: { 'content-type': 'application/json' } })
const fetchOriginal = globalThis.fetch
const CALC_TOOL_NAMES = ['formula_lookup', 'calc_crosscheck', 'calc_convert', 'calc_calculate', 'rate_lookup', 'calc_invoice_next', 'calc_dunning_status']
try {
  await check('DSH-real-mount', async () => assert.equal((await host.mountPackage(join(repo, 'plugins', 'dsh-engine', 'legal')))[0].status, 'started'))
  await check('seven-tools-exact-default-policy', () => { const calcNames = names.filter((n) => CALC_TOOL_NAMES.includes(n)); assert.equal(calcNames.length, 7); for (const name of CALC_TOOL_NAMES) { assert.ok(names.includes(name)); assert.ok(policies.some(([n, policy]) => n === name && policy === 'on-request')) } })
  const baseline = JSON.parse(readFileSync(join(repo, 'docs', 'absorption', '104-calc-domain', '对拍基准-v1.json'), 'utf8'))
  await check('original-23-actual-runner', async () => { const result = await run('calc_crosscheck', { cases: baseline.cases }); assert.equal(result.total, 23); assert.equal(result.failed, 0); assert.equal(JSON.stringify(result), JSON.stringify(await run('calc_crosscheck', { cases: baseline.cases }))); writeFileSync(join(root, 'original23.json'), JSON.stringify(result, null, 2)) })
  await check('extended-30-actual-runner', async () => { const result = await run('calc_crosscheck', { cases }); assert.equal(result.total, 30); assert.equal(result.failed, 0); writeFileSync(join(root, 'extended30.json'), JSON.stringify(result, null, 2)) })
  const allCases = [...baseline.cases, ...cases, ...adapterCases,
    {id:'divorce',target:'court_fee.divorce',input:{base_fee_source:source,rule_source:source,base_fee_yuan:'200',property_division_amount_yuan:'300000',brackets:[{up_to_yuan:'200000',rate_percent:'0'},{up_to_yuan:null,rate_percent:'0.5'}]},expected:{total_yuan:'700.00'}},
    {id:'rate',target:'regular_rate_overtime',input:{currency:'USD',hourly_nonexcluded:[{category:'工资',component_yuan:'22',hours:'50'}],bonuses:[],ot_hours:'10',paid_posture:'paid',premium_multiplier_percent:'150',multiplier_source:source},expected:{total_yuan:'110.00'}},
    {id:'scenario',target:'lawyer.quote_scenarios',input:{amount_yuan:'100000',rate_source:source,difficulty:'normal',bands:[{up_to_yuan:'10000',fixed_yuan:'10000'},...['200000','500000','1000000','2500000','5000000','10000000',null].map(up_to_yuan=>({up_to_yuan,rate_percent:'10'}))]},expected:{target_yuan:'18000.00',total_yuan:'13200.00'}},
    { id: 'date-interval', target: 'date.interval', input: { start_date: '2024-03-01', end_date: '2024-02-28' }, expected: { days: -2, direction: 'backward' } },
    {id:'explicit-days',target:'interest.day_count',input:{principal_yuan:'1000',segments:[{from:'2024-01-01',to:'2024-12-31',annual_rate_percent:'5',rate_source:'合成约定'}],year_days:'actual',date_inclusion:'both'},expected:{days:366,total_yuan:'1050.00'}},
    {id:'execution',target:'interest.execution',input:{cases:[{caseId:'A',label:'合成案',principal_yuan:'1000',fee_yuan:'100',rate_segments:[{from:'2024-01-01',to:'2024-01-31',annual_rate_percent:'0',rate_source:'合成零息'}],delay_days_from:'2024-01-01',delay_days_to:'2024-01-31',delay_rate_locked:'1.75'}],year_days:'365',delay_basis:'fees_first',
      repayments:[{date:'2024-01-01',amount_cents:'20000',caseId:'A'}]},expected:{total_yuan:'904.73',unallocated_yuan:'0.00'}},
    { id: 'amount-reading', target: 'amount.reading', input: { amount_yuan: '-320' }, expected: { reading: '负三百二十' } },
  ]
  await check('all-44-catalog-methods-crosscheck-75-independent-cases', async () => {
    const result = await run('calc_crosscheck', { cases: allCases }); assert.equal(result.total, 75); assert.equal(result.failed, 0, JSON.stringify(result.results.filter((row) => !row.pass)))
    const covered = new Set(allCases.map((row) => row.target)), catalog = new Set(CALCULATOR_GROUPS.flatMap((group) => group.methods)); assert.equal(catalog.size, 44); for (const method of catalog) assert.ok(covered.has(method), `missing independent fixture: ${method}`)
    assert.equal(JSON.stringify(result), JSON.stringify(await run('calc_crosscheck', { cases: allCases }))); writeFileSync(join(root, 'all75-catalog44.json'), JSON.stringify(result, null, 2))
  })
  await check('crosscheck-adapters-never-save-worksheets', async () => assert.equal((await (await api('history')).json()).records.length, 0))
  await check('empty-expected-cannot-pass', async () => assert.equal((await run('calc_crosscheck', { cases: [{ id: 'empty', target: 'date.difference', input: { start_date: '2026-01-01', end_date: '2026-01-02' }, expected: {} }] })).failed, 1))
  const catalog = await (await api('catalog')).json()
  await check('14-groups-complete-method-fields', () => { assert.equal(catalog.groups.length, 14); assert.equal(CALCULATOR_GROUPS.length, 14); for (const group of catalog.groups) for (const id of group.methods) assert.ok(catalog.methods.some((row) => row.id === id), id); assert.ok(catalog.methods.find((row) => row.id === 'labor.wage_arrears').fields.some((row) => row.key === 'owed_yuan')) })
  await check('all-API-form-examples-execute', async () => { for (const method of catalog.methods.filter((row) => row.fields.length || row.id === 'court_fee.public_notice')) { const params = Object.fromEntries(method.fields.filter((field) => field.example !== '').map((field) => [field.key, field.example])); if (method.id === 'labor.special_overtime') params.rule_source = source; const response = await post('calculate', { method: method.id, params, case_id: 'A' }); const result = await response.json(); assert.equal(response.status, 200, `${method.id}: ${JSON.stringify(result)}`); assert.equal(result.ok, true) } })
  let historyId
  await check('actual-Q03-courtfee-adapter', async () => { const value = await (await post('calculate', { method: 'court_fee.court_fee', params: { amount_yuan: '100000' }, case_id: 'B' })).json(); assert.equal(value.result.total_yuan, '2300.00'); historyId = value.history_id })
  const laborBase = { monthly_wage_yuan: '1000', hire_date: '2024-01-01', end_date: '2026-01-01', minimum_wage_yuan: '2500', minimum_wage_yuan_source: source }
  for (const [id, params, expected] of [
    ['N-minimum-floor', laborBase, '5000.00'],
    ['2N-minimum-floor', { ...laborBase, multiple: '2n' }, '10000.00'],
    ['N-plus-one-separate-previous-month', { ...laborBase, multiple: 'n+1', notice_wage_yuan: '3000', notice_wage_yuan_source: source }, '8000.00'],
    ['high-wage-12year-cap-independent-notice', { monthly_wage_yuan: '50000', hire_date: '2013-01-01', end_date: '2026-01-01', avg_wage_yuan: '10000', avg_wage_yuan_source: source, multiple: 'n+1', notice_wage_yuan: '50000', notice_wage_yuan_source: source }, '410000.00'],
    ['exact-three-times-not-high-wage-cap', { monthly_wage_yuan: '30000', hire_date: '2013-01-01', end_date: '2026-01-01', avg_wage_yuan: '10000', avg_wage_yuan_source: source }, '390000.00'],
  ]) await check(`labor/${id}`, async () => { const response = await post('calculate', { method: 'labor.severance', params }); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); assert.equal(value.result.total_yuan, expected); assert.equal(value.result.basis.legal_applicability_verified, false); assert.ok(value.result.breakdown[0]['基数元']) })
  for (const [id, params] of [
    ['missing-floor-source', { ...laborBase, minimum_wage_yuan_source: '' }],
    ['missing-average-source', { ...laborBase, avg_wage_yuan: '10000' }],
    ['missing-notice-wage', { ...laborBase, multiple: 'n+1' }],
    ['missing-notice-source', { ...laborBase, multiple: 'n+1', notice_wage_yuan: '3000' }],
  ]) await check(`labor/${id}`, async () => assert.equal((await post('calculate', { method: 'labor.severance', params })).status, 400))
  await check('labor/history-input-sources-and-primary-N-xlsx', async () => {
    const saved = await (await post('calculate', { method: 'labor.severance', params: laborBase, case_id: 'labor-only' })).json()
    const history = await (await api('history?case_id=labor-only')).json(); assert.deepEqual(history.records[0].params, laborBase)
    const path = join(root, 'labor-n.xlsx'); writeFileSync(path, Buffer.from(await (await api(`export?id=${saved.history_id}`)).arrayBuffer()))
    const result = spawnSync('py', ['-3', '-c', "import sys,zipfile,xml.etree.ElementTree as E\nwith zipfile.ZipFile(sys.argv[1]) as z:\n root=E.fromstring(z.read('xl/worksheets/sheet1.xml'))\n ns={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}\n row=root.find(\"m:sheetData/m:row[@r='4']\",ns)\n assert row.find(\"m:c[@r='B4']/m:is/m:t\",ns).text=='5000.00'", path], { encoding: 'utf8', windowsHide: true }); assert.equal(result.status, 0, result.stderr)
  })
  await check('payment-order-reuses-Q03', async () => assert.equal((await (await post('calculate', { method: 'court_fee.payment_order', params: { amount_yuan: '100000' } })).json()).result.total_yuan, '766.67'))
  await check('fee-share-conserves-small-amounts', async () => { const result = await (await post('calculate', { method: 'court_fee.share', params: { amount_yuan: '1', parties: Array.from({ length: 7 }, (_, index) => ({ name: `方${index}`, amount_yuan: '1' })) } })).json(); assert.equal(result.result.total_yuan, '50.00'); assert.equal(result.result.breakdown.reduce((sum, row) => sum + Math.round(Number(row.share_yuan) * 100), 0), 5000); assert.ok(result.result.breakdown.every((row) => Number(row.share_yuan) >= 0)) })
  await check('period-adapter-next-same', async () => { const result = await (await post('calculate', { method: 'period.generic', params: { start: '2026-03-02', rule: { unit: 'day', n: 15, from: 'same', skip: false, law: source } } })).json(); assert.equal(result.result.due, '2026-03-16'); assert.ok(result.result.trace.length) })
  await check('history-exact-case-filter', async () => { const history = await (await api('history?case_id=B')).json(); assert.equal(history.records.length, 1); assert.equal(history.records[0].id, historyId); assert.equal((await (await api('history?case_id=C')).json()).records.length, 0) })
  await check('xlsx-real-zip-xml', async () => { const response = await api(`export?id=${historyId}`); assert.equal(response.status, 200); const path = join(root, 'worksheet.xlsx'); writeFileSync(path, Buffer.from(await response.arrayBuffer())); const result = spawnSync('py', ['-3', '-c', "import sys,zipfile,xml.etree.ElementTree as E\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.testzip() is None\n for name in z.namelist(): E.fromstring(z.read(name))\n assert '2300.00' in z.read('xl/worksheets/sheet1.xml').decode()", path], { encoding: 'utf8', windowsHide: true }); assert.equal(result.status, 0, result.stderr) })
  await check('long-xlsx-cell-limit', () => { const path = join(root, 'long.xlsx'); writeFileSync(path, calculationWorkbook({ method: 'synthetic', params: {}, created_at: '2000-01-01', result: { notes: ['🙂'.repeat(40000)] } })); const result = spawnSync('py', ['-3', '-c', "import sys,zipfile,xml.etree.ElementTree as E\nwith zipfile.ZipFile(sys.argv[1]) as z:\n root=E.fromstring(z.read('xl/worksheets/sheet1.xml'))\n for t in root.iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t'): assert len((t.text or '').encode('utf-16-le'))//2<=32767", path], { encoding: 'utf8', windowsHide: true }); assert.equal(result.status, 0, result.stderr) })
  await check('invalid-JSON-five-field-error', async () => { const response = await api('calculate', { method: 'POST', body: '{' }); const body = await response.json(); assert.equal(response.status, 400); assert.deepEqual(Object.keys(body).sort(), ['ok', 'error', 'code', 'retryable', 'action'].sort()) })
  await check('cancel-does-not-save', async () => { const controller = new AbortController(); controller.abort(); const response = await api('calculate', { method: 'POST', body: JSON.stringify({ method: 'tax.annual', params: { taxable_income_yuan: '100000' }, case_id: 'cancelled' }), signal: controller.signal }); assert.equal(response.status, 400); assert.equal((await (await api('history?case_id=cancelled')).json()).records.length, 0) })
  await check('rate-refresh-fixed-URL-no-case-data', async () => { globalThis.fetch = async (url, options) => { if (String(url) === LPR_SOURCE_URL) { assert.equal(options.body, undefined); assert.equal(options.method, 'POST'); return Response.json({ head: { rep_code: '200' }, records: [{ showDateCN: '2026-11-20', '1Y': '3.00', '5Y': '3.50' }] }) } return fetchOriginal(url, options) }; const response = await post('rates-refresh', {}); assert.equal(response.status, 200); const result = await response.json(); assert.equal(result.latest.published_on, '2026-11-20'); assert.equal(result.latest.issuer_original_check, 'VERIFIED') })
  await check('rate-refresh-failure-retains-snapshot', async () => { globalThis.fetch = async (url, options) => String(url) === LPR_SOURCE_URL ? new Response('changed-page') : fetchOriginal(url, options); assert.equal((await post('rates-refresh', {})).status, 502); assert.equal((await (await api('rates')).json()).latest.published_on, '2026-11-20') })
  await check('pending-source-refused-by-HTTP-calculation', async () => {
    const fixture = ['2026-10-20', '2026-11-20'].map((published_on) => ({ era: 'LPR', published_on, rates_percent: { '1y': '3.00', over_5y: '3.50' }, issuer_primary_check: 'UNKNOWN', issuer_original_check: 'UNKNOWN', verification: 'SYNTHETIC_UNVERIFIED' }))
    const isolated = new DatabaseSync(env.JUSCITE_CALC_DB)
    try { isolated.prepare("UPDATE rate_cache SET records=? WHERE id='lpr'").run(JSON.stringify(fixture)) } finally { isolated.close() }
    const response = await post('calculate', { method: 'interest.reference', params: { principal_yuan: '100000', start_date: '2026-10-20', end_date: '2026-11-20', era: 'LPR', tenor: '1y' } }); assert.equal(response.status, 400); assert.match((await response.json()).error, /SOURCE_UNVERIFIED/)
  })
  await check('candidate-rate-HTTP-explicit', async () => { const response = await api('rates?date=2026-11-20&era=LPR&candidate=true'); const result = await response.json(); assert.equal(result.quote.rate_percent, '3.00'); assert.equal(result.quote.effective, false) })
} finally {
  globalThis.fetch = fetchOriginal
  await host.disposeAll(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve))
  for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
}
console.log(`probe-126-calculators: ${total - failed}/${total} PASS; root=${root}`)
process.exit(failed ? 1 : 0)
