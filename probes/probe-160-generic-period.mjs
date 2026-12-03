#!/usr/bin/env node
/** #160 synthetic period assertions; existing preset and GET contracts retained. */
// @cat:守卫
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { computeGenericRule as calculate, PERIOD_LAW_REF } from '../plugins/dsh-engine/schedule-links/period.js'
import { computeDeadline, mountBoardFace } from '../plugins/dsh-engine/schedule-links/board.js'

let total = 0
const check = (name, action) => { action(); total++; console.log(`PASS ${name}`) }
const rule = { name: '合成期限', cat: '测试', unit: 'day', n: 15, from: 'next', skip: true, law: '合成规则（仅作测试，不是法律依据）', desc: '合成输入' }
const base = { rule, start: '2026-03-02', holidays: [], makeup: [] }
check('次日起算十五日', () => assert.equal(calculate(base).due, '2026-03-17'))
check('当日起算十五日', () => assert.equal(calculate({ ...base, rule: { ...rule, from: 'same' } }).due, '2026-03-16'))
const ten = { ...base, rule: { ...rule, n: 10 }, holidays: ['2026-03-12'] }
check('单假日顺延', () => assert.equal(calculate(ten).due, '2026-03-13'))
const chain = { ...ten, holidays: ['2026-03-12', '2026-03-13'] }
check('连假周末一次跨越', () => assert.equal(calculate(chain).due, '2026-03-16'))
check('连环顺延仅一条trace', () => assert.equal(calculate(chain).trace.filter((line) => line.startsWith('顺延')).length, 1))
check('调休补班覆盖周末', () => assert.equal(calculate({ ...chain, makeup: ['2026-03-14'] }).due, '2026-03-14'))
check('显式不顺延', () => assert.equal(calculate({ ...chain, rule: { ...chain.rule, skip: false } }).due, '2026-03-12'))
check('工作日按班日计数', () => assert.equal(calculate({ ...base, start: '2026-03-06', rule: { ...rule, n: 2, unit: 'work_day' } }).due, '2026-03-10'))
check('工作日含当日', () => assert.equal(calculate({ ...base, start: '2026-03-06', rule: { ...rule, n: 2, unit: 'work_day', from: 'same' } }).due, '2026-03-09'))
check('工作日计数尊重补班', () => assert.equal(calculate({ ...base, start: '2026-03-06', rule: { ...rule, n: 2, unit: 'work_day' }, makeup: ['2026-03-07'] }).due, '2026-03-09'))
check('闰日真实日期', () => assert.equal(calculate({ ...base, start: '2024-02-28', rule: { ...rule, n: 1, skip: false } }).due, '2024-02-29'))
check('回执所需字段及确定性', () => {
  const first = calculate(chain)
  assert.deepEqual(first, calculate(chain))
  for (const key of ['trace', 'lawRef', 'shifted', 'ruleName', 'engine']) assert.ok(key in first)
  assert.equal(first.basis.legalApplicabilityVerified, false)
  assert.equal(first.source.article, '第八十五条第二、三款')
  assert.ok(first.trace.every((line) => line.includes('依据：')))
})
for (const [name, input] of [
  ['缺规则', { start: base.start }], ['缺日期', { rule }], ['空请求', null], ['裸数字规则', { ...base, rule: 10 }],
  ['错误起算枚举', { ...base, rule: { ...rule, from: 'before' } }], ['非法日期', { ...base, start: '2026-02-30' }],
  ['非法holiday成员', { ...base, holidays: [{}] }], ['非法makeup成员', { ...base, makeup: [{}] }],
  ['非法holiday容器', { ...base, holidays: {} }], ['非法skip类型', { ...base, rule: { ...rule, skip: 'false' } }],
]) check(name, () => assert.throws(() => calculate(input), (error) => error.status === 400 && error.code === 'invalid_request'))
check('旧GET纯算术合同不变', () => assert.deepEqual(computeDeadline('2026-03-02', 15), {
  start: '2026-03-02', deadline: '2026-03-17', days: 15,
  basis: { method: 'generic calendar arithmetic (UTC day addition)', legalApplicabilityVerified: false,
    namedBasis: '新写（U-16：legal-cn-cases lcr/fees.py=费用分位、lcr/money.py=金额算术，均无期间/期限计算面）；时段校验借 money.py 半开段口径' },
}))
const { presets } = await import('../runtime/dist/modules/deadline-law.js')
const existing = presets().presets.filter((entry) => /^D\d\d$/.test(entry.preset_id))
check('既有十四槽与拒算状态保留', () => {
  assert.equal(existing.length, 14)
  assert.equal(existing.filter((entry) => entry.status === 'RULE_MAPPED').length, 9)
  assert.equal(existing.find((entry) => entry.preset_id === 'D07').status, 'UNKNOWN')
  assert.equal(existing.find((entry) => entry.preset_id === 'D14').status, 'CONTRACT_UNKNOWN')
  assert.deepEqual(existing.filter((entry) => entry.status === 'PARTIAL').map((entry) => entry.preset_id).sort(), ['D01', 'D03', 'D04'])
})
const corpus = process.env.JUSCITE_PERIOD_CORPUS
if (corpus) check('当前法源仓第85条逐字定位', () => {
  const text = readFileSync(corpus, 'utf8')
  assert.match(text, /第八十五条[\s\S]{0,160}期间开始的时和日，不计算在期间内/)
  assert.match(text, /期间届满的最后一日是法定休假日的/)
  assert.ok(PERIOD_LAW_REF.url.includes('fgw.sh.gov.cn'))
})
else console.log('CORPUS_CHECK=NOT_RUN (local source path absent); excluded from pass denominator')
const out = new URL('./out/', import.meta.url)
mkdirSync(out, { recursive: true })
const scratch = mkdtempSync(new URL('p160-api-', out))
const routes = new Map(), disposers = []
const context = {
  effect: (create) => { const dispose = create(); if (typeof dispose === 'function') disposers.push(dispose) },
  connection: { fetch: { register: (route) => { routes.set(route.path, route); return () => routes.delete(route.path) } } },
}
try {
  mountBoardFace(context, { boardDbPath: join(scratch, 'synthetic-schedule.db') })
  const route = routes.get('/api/juscite-schedule-links/deadline')
  check('沿既有插件柜台增加POST而不新增路径', () => assert.deepEqual(route.methods, ['GET', 'HEAD', 'POST']))
  const response = await route.fetch(new Request('http://127.0.0.1/api/juscite-schedule-links/deadline', { method: 'POST', body: JSON.stringify(chain) }))
  const payload = await response.json()
  check('插件API规则通道可达', () => { assert.equal(response.status, 200); assert.equal(payload.result.due, '2026-03-16') })
  const legacy = await route.fetch(new Request('http://127.0.0.1/api/juscite-schedule-links/deadline?start=2026-03-02&days=15'))
  const previous = await legacy.json()
  check('插件API旧GET仍保原合同', () => assert.equal(previous.deadline, '2026-03-17'))
  const bad = await route.fetch(new Request('http://127.0.0.1/api/juscite-schedule-links/deadline', { method: 'POST', body: JSON.stringify({ ...base, makeup: [{}] }) }))
  const rejected = await bad.json()
  check('非法规则成员走请求级五键合同', () => {
    assert.equal(bad.status, 400)
    assert.equal(rejected.ok, false); assert.equal(typeof rejected.error, 'string')
    assert.equal(rejected.code, 'invalid_request'); assert.equal(rejected.retryable, false); assert.equal(rejected.action, 'check_request')
  })
} finally {
  for (const dispose of disposers.reverse()) dispose()
  rmSync(scratch, { recursive: true, force: true })
}
console.log(`probe-160-generic-period: ALL PASS (${total} checks)`)
