#!/usr/bin/env node
/** Primary factual fixture transcribed from the PBC history table, not product output.
 * https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/125838/125888/2968985/index.html
 * Cross-check: PBC Financial Literacy (2nd ed.), PDF44/45, printed37/38.
 */
import assert from 'node:assert/strict'
import { lookupRate, rateData, ratesSummary } from '../plugins/dsh-engine/calc/rates.js'
import { calculatePure } from '../plugins/dsh-engine/calc/calculators.js'
const facts = `2006-08-19 5.58 6.12 6.30 6.48 6.84
2007-03-18 5.67 6.39 6.57 6.75 7.11
2007-05-19 5.85 6.57 6.75 6.93 7.20
2007-07-21 6.03 6.84 7.02 7.20 7.38
2007-08-22 6.21 7.02 7.20 7.38 7.56
2007-09-15 6.48 7.29 7.47 7.65 7.83
2007-12-21 6.57 7.47 7.56 7.74 7.83
2008-09-16 6.21 7.20 7.29 7.56 7.74
2008-10-09 6.12 6.93 7.02 7.29 7.47
2008-10-30 6.03 6.66 6.75 7.02 7.20
2008-11-27 5.04 5.58 5.67 5.94 6.12
2008-12-23 4.86 5.31 5.40 5.76 5.94
2010-10-20 5.10 5.56 5.60 5.96 6.14
2010-12-26 5.35 5.81 5.85 6.22 6.40
2011-02-09 5.60 6.06 6.10 6.45 6.60
2011-04-06 5.85 6.31 6.40 6.65 6.80
2011-07-07 6.10 6.56 6.65 6.90 7.05
2012-06-08 5.85 6.31 6.40 6.65 6.80
2012-07-06 5.60 6.00 6.15 6.40 6.55
2014-11-22 5.60 6.00 6.15
2015-03-01 5.35 5.75 5.90
2015-05-11 5.10 5.50 5.65
2015-06-28 4.85 5.25 5.40
2015-08-26 4.60 5.00 5.15
2015-10-24 4.35 4.75 4.90`.split('\n').map((line) => line.split(' '))
let total = 0, failed = 0, cells = 0
const check = (name, action) => { total++; try { action(); console.log(`PASS ${name}`) } catch (error) { failed++; console.error(`FAIL ${name}: ${error.stack}`) } }
for (const [effective_on, ...values] of facts) check(`issuer/${effective_on}`, () => {
  const row = rateData.records.find((r) => r.era === 'BENCHMARK' && r.effective_on === effective_on)
  const terms = values.length === 5 ? ['6m', '1y', '3y', '5y', '5y+'] : ['1y', '5y', '5y+']
  assert.equal(Object.keys(row.rates_percent).length, values.length)
  for (const [index, tenor] of terms.entries()) {
    const quote = lookupRate({ era: 'BENCHMARK', date: effective_on, tenor })
    assert.equal(quote.rate_percent, values[index]); assert.equal(quote.effective, true); cells++
    assert.equal(quote.published_on, null); assert.equal(quote.reference_on, effective_on); assert.equal(quote.date_basis, 'effective_on')
    assert.equal(quote.announcement_published_on_status, 'UNKNOWN'); assert.equal(quote.issuer_source_kind, 'ISSUER_OFFICIAL_HISTORY_TABLE')
  }
})
check('denominator-25-rows-113-actual-cells', () => { assert.equal(facts.length, 25); assert.equal(cells, 113); assert.equal(rateData.records.filter((row) => row.era === 'BENCHMARK').length, 25) })
check('original-announcement-separate-from-primary', () => { const result = ratesSummary().issuer_verification.BENCHMARK; assert.equal(result.matched, 25); assert.equal(result.official_history_matched, 25); assert.equal(result.original_announcements_matched, 1); assert.equal(result.status, 'VERIFIED') })
check('policy-day-is-not-rate-adjustment', () => assert.equal(lookupRate({ era: 'BENCHMARK', date: '2008-10-27' }).effective_on, '2008-10-09'))
check('no-rate-extrapolation-after-last-effective-day', () => assert.throws(() => lookupRate({ era: 'BENCHMARK', date: '2015-10-25' }), /COVERAGE_MISSING/))
check('independent-reference-interest-segment-rounding', () => {
  // 100000 * (5.10%*48/365 + 4.85%*59/365 + 4.60%*59/365), each segment to cents.
  const result = calculatePure('interest.reference', { principal_yuan: '100000', start_date: '2015-05-11', end_date: '2015-10-24', era: 'BENCHMARK', tenor: '1y' })
  // Independent Python datetime + Decimal ROUND_HALF_UP gives 670.68+783.97+743.56.
  assert.equal(result.total_yuan, '2198.21'); assert.deepEqual(result.breakdown.map((row) => row.interest_yuan), ['670.68', '783.97', '743.56'])
})
console.log(`probe-126-benchmark-issuer: ${total - failed}/${total} PASS; actual term cells=${cells}/113`)
process.exit(failed ? 1 : 0)
