/** Juscite calculator plugin. Existing Q03/JC contracts remain authoritative;
 * #126/#144 add parameterized calculators, verified-source rate references,
 * local worksheets and an HTTP face in this existing plugin.
 * Money uses BigInt cents and rational rates. Legal applicability is caller-reviewed.
 */
import { readFileSync } from 'node:fs'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { API_PREFIX } from '../lib/shared.js'
const registerTool = (ctx, spec) => ctx.tools.register(defineTool(spec))
import { runtimeJson } from './transport.js'
import { registerCalculatorFace } from './service.js'
import { calculatePure, PURE_METHODS, CALCULATOR_GROUPS, LEGACY_METHODS } from './calculators.js'
import { calcError, parseYuanToCents, centsToYuanString, roundHalfUp, percentToRational, reduce, fractionToDecimalString, fractionToRoundedString, parseDateStrict, isoOf, addDays, addMonths, servicePeriod } from './arithmetic.js'

const CATEGORY_LABELS = ['补偿赔偿', '加班工资', '利息', '期限时效', '诉讼费用', '收费与大写']
const FORMULAS = JSON.parse(readFileSync(new URL('./formulas.json', import.meta.url), 'utf8'))

function lookupFormulas(args = {}) {
  const id = typeof args?.id === 'string' ? args.id.trim() : ''
  const category = typeof args?.category === 'string' ? args.category.trim() : ''
  const query = typeof args?.query === 'string' ? args.query.trim().toLowerCase() : ''
  if (id !== '') {
    const entry = FORMULAS.find((f) => f.id === id)
    if (entry === undefined) throw calcError(`公式条目不存在：${id}（闭集 id 清单可用无参调用获取）`, 404)
    return { entries: [entry], count: 1, categories: CATEGORY_LABELS }
  }
  let pool = FORMULAS
  if (category !== '') {
    if (!CATEGORY_LABELS.includes(category)) throw calcError(`未知类别：${category}（闭集：${CATEGORY_LABELS.join('/')}）`)
    pool = pool.filter((f) => f.category === category)
  }
  if (query !== '') {
    pool = pool.filter((f) => f.id.toLowerCase().includes(query)
      || f.title.toLowerCase().includes(query)
      || f.formula.toLowerCase().includes(query)
      || f.keywords.some((k) => k.toLowerCase().includes(query)))
  }
  const categories = CATEGORY_LABELS.map((label) => ({
    category: label,
    count: FORMULAS.filter((f) => f.category === label).length,
  }))
  return { entries: pool, count: pool.length, categories }
}

const OVERTIME_TIERS = { weekday: { num: 150n, label: '工作日延时 150%' }, rest: { num: 200n, label: '休息日（不能补休）200%' }, holiday: { num: 300n, label: '法定休假日 300%' } }
const CROSSCHECK_TARGETS = ['interest.simple', 'labor.severance_n', 'labor.overtime_tier', 'period.add_days', 'period.add_months']
const ALL_CROSSCHECK_TARGETS = [...new Set([...CROSSCHECK_TARGETS, ...PURE_METHODS, ...LEGACY_METHODS, ...CALCULATOR_GROUPS.flatMap((group) => group.methods)])]
const EXPECTED_KEY_BY_TARGET = {
  'interest.simple': 'interest_yuan',
  'labor.severance_n': 'n_yuan',
  'labor.overtime_tier': 'overtime_yuan',
  'period.add_days': 'due_date',
  'period.add_months': 'due_date',
}

export function dateInterval(a, b) {
  const start = parseDateStrict(a, 'start_date'), end = parseDateStrict(b, 'end_date')
  const utc = ({ y, m, d }) => Date.UTC(y, m - 1, d)
  const days = (utc(end) - utc(start)) / 86400000
  const [early, late] = days < 0 ? [end, start] : [start, end]
  let months = (late.y - early.y) * 12 + late.m - early.m
  if (addMonths(isoOf(early), months) > isoOf(late)) months--
  return {
    days, direction: days < 0 ? 'backward' : days > 0 ? 'forward' : 'same',
    weeks: Math.trunc(Math.abs(days) / 7), months, years: Math.trunc(months / 12),
    remainingMonths: months % 12, yearsApprox: months / 12, approx: true,
  }
}

export function numberToChineseReading(value) {
  const raw = String(value ?? '').trim()
  if (typeof value === 'number' && !Number.isSafeInteger(value) && Math.abs(value) > Number.MAX_SAFE_INTEGER / 100)
    throw calcError('amount_reading_requires_exact：大额金额请使用十进制字符串')
  if (/^-?\d+\.\d{3,}$/.test(raw))
    throw calcError('amount_reading_requires_exact：请给出精确到分的金额或选择舍入规则')
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(raw)) throw calcError('amount_reading_invalid：请填写十进制金额')
  const cents = parseYuanToCents(raw, 'amount_yuan'), amount = cents < 0n ? -cents : cents
  if (amount > 9999_0000_0000_0000_00n) throw calcError('amount_reading_overflow：超过 9999 万亿')
  const digits = '零一二三四五六七八九', integer = String(amount / 100n)
  let text = '', gap = false, group = ''
  for (let i = 0; i < integer.length; i++) {
    const digit = Number(integer[i]), place = integer.length - 1 - i
    if (digit === 0) gap = true
    else {
      if (gap && (text || group)) group += '零'
      gap = false
      if (text || group || digit !== 1 || place % 4 !== 1) group += digits[digit]
      group += ['', '十', '百', '千'][place % 4]
    }
    if (place % 4 === 0 && group) { text += group + ['', '万', '亿', '万亿'][place / 4]; group = '' }
  }
  const fraction = String(amount % 100n).padStart(2, '0').replace(/0+$/, '')
  return (cents < 0n ? '负' : '') + (text || '零') + (fraction ? '点' + Array.from(fraction, n => digits[n]).join('') : '')
}

export function calculateArithmetic(target, input) {
  if (target === 'date.interval') return dateInterval(input.start_date, input.end_date)
  if (target === 'amount.reading') return { reading: numberToChineseReading(input.amount_yuan) }
  if (target === 'interest.simple') {
    const principal = parseYuanToCents(input.principal_yuan, 'principal_yuan')
    if (principal < 0n) throw calcError('principal_yuan 应为非负金额')
    const rate = percentToRational(input.annual_rate_percent, 'annual_rate_percent'), days = Number(input.days)
    if (!Number.isInteger(days) || days <= 0) throw calcError('days 应为正整数')
    const source = String(input.rate_source ?? '').trim()
    if (source === '') throw calcError('rate_source 必填（利率数值不内置，来源须具名——fail-closed）')
    const interest = roundHalfUp(principal * rate.num * BigInt(days), rate.den * 365n)
    return { interest_yuan: centsToYuanString(interest), principal_yuan: centsToYuanString(principal), days, rate: `${input.annual_rate_percent}%`, rate_source: source, basis: '本金×年利率×天数÷365（单利，单次四舍五入到分）' }
  }
  if (target === 'labor.severance_n') {
    const wage = parseYuanToCents(input.monthly_wage_yuan, 'monthly_wage_yuan')
    if (wage < 0n) throw calcError('monthly_wage_yuan 应为非负金额')
    const { full, rem, extraDays } = servicePeriod(input.hire_date, input.end_date)
    const nMonths = full + (rem >= 6 ? 1 : 0), halfMonth = (rem >= 1 && rem <= 5) || (rem === 0 && extraDays > 0)
    const nCents = wage * BigInt(nMonths) + (halfMonth ? roundHalfUp(wage, 2n) : 0n)
    return {
      n_yuan: centsToYuanString(nCents), full_years: full, rem_months: rem, extra_days: extraDays,
      n_months_label: rem === 0 && extraDays > 0 ? `${full} 年整＋${extraDays} 天（加计半个月）` : rem === 0 ? `${full} 年整` : rem >= 6 ? `${full} 年 ${rem} 个月（满六个月按一年）` : `${full} 年 ${rem} 个月（加计半个月）`,
      basis: '劳动合同法 47 条年限折算（未做三倍封顶判断——社平工资口径在 Q03 本体）',
    }
  }
  if (target === 'labor.overtime_tier') {
    const wage = parseYuanToCents(input.monthly_wage_yuan, 'monthly_wage_yuan')
    if (wage < 0n) throw calcError('monthly_wage_yuan 应为非负金额')
    const tierKey = String(input.tier ?? ''), tier = OVERTIME_TIERS[tierKey]
    if (tier === undefined) throw calcError(`未知 tier：${tierKey}（闭集：${Object.keys(OVERTIME_TIERS).join('/')}）`)
    const hours = Number(input.hours)
    if (!Number.isInteger(hours) || hours <= 0) throw calcError('hours 应为正整数')
    const fee = roundHalfUp(wage * BigInt(hours) * tier.num, 174n * 100n)
    return { overtime_yuan: centsToYuanString(fee), tier: tierKey, tier_label: tier.label, hours, basis: '月工资÷21.75÷8×小时×档位倍率（劳动法 44 条口径，单次四舍五入到分）' }
  }
  if (target === 'period.add_days') {
    const days = Number(input.days)
    if (!Number.isInteger(days) || days <= 0 || days > 3650) throw calcError('days 应为正整数（≤3650）')
    return { due_date: addDays(input.start_date, days), start_date: isoOf(parseDateStrict(input.start_date, 'start_date')), days, basis: '纯日历加法（民法典 201 当日不计入由调用方先行调整起算日）' }
  }
  if (target === 'period.add_months') {
    const months = Number(input.months)
    if (!Number.isInteger(months) || months <= 0 || months > 600) throw calcError('months 应为正整数（≤600）')
    const src = parseDateStrict(input.start_date, 'start_date'), due = addMonths(input.start_date, months), dueDate = parseDateStrict(due, 'due_date')
    return { due_date: due, start_date: isoOf(src), months, clamped: dueDate.d !== src.d, basis: '到期月对应日为最后一日，无对应日=月末日（民法典 202 口径）' }
  }
  throw calcError(`未知 target：${target}（闭集：${CROSSCHECK_TARGETS.join('/')}）`)
}

async function runCrosscheckCase(entry, index, calculate) {
  const base = { id: String(entry?.id ?? `case-${index + 1}`), target: String(entry?.target ?? '') }
  if (typeof entry?.id !== 'string' || entry.id.trim() === '') base.error = 'CASE_INVALID: 用例缺 id'
  else if (typeof entry?.input !== 'object' || entry.input === null || Array.isArray(entry.input)) base.error = 'CASE_INVALID: input 必须是对象'
  else if (typeof entry?.expected !== 'object' || entry.expected === null || Array.isArray(entry.expected)) base.error = 'CASE_INVALID: expected 必须是对象'
  if (base.error !== undefined) return { ...base, pass: false }
  const { target } = base, { input, expected } = entry
  try {
    if (!ALL_CROSSCHECK_TARGETS.includes(target)) throw calcError(`未知 target：${target}（闭集：${ALL_CROSSCHECK_TARGETS.join('/')}）`)
    const computed = PURE_METHODS.includes(target) ? calculatePure(target, input) : CROSSCHECK_TARGETS.includes(target) ? calculateArithmetic(target, input) : await calculate(target, input)
    const key = EXPECTED_KEY_BY_TARGET[target], expectedKeys = Object.keys(expected)
    if (!expectedKeys.length) return { ...base, pass: false, error: 'CASE_EXPECTED_EMPTY: expected 必须至少指定一个实际计算字段' }
    const unknownKeys = expectedKeys.filter((k) => !(k in computed))
    if (unknownKeys.length > 0) return { ...base, pass: false, computed, expected, error: `CASE_EXPECTED_KEY_UNKNOWN: expected 含计算面未知字段 ${unknownKeys.join(',')}（本 target 计算字段：${key}）` }
    const diffs = expectedKeys.filter((k) => computed[k] !== expected[k])
    return { ...base, pass: diffs.length === 0, computed, expected, ...(diffs.length > 0 ? { diff: diffs.map((k) => `${k}: computed=${computed[k]} expected=${expected[k]}`) } : {}) }
  } catch (error) {
    return { ...base, pass: false, error: `CASE_INPUT_INVALID: ${String(error?.message ?? error)}` }
  }
}

async function runCrosscheck(args = {}, calculate) {
  const cases = args?.cases
  if (!Array.isArray(cases) || cases.length === 0) throw calcError('cases 必须是非空数组（对拍用例 {id,target,input,expected}）')
  if (cases.length > 200) throw calcError('对拍一次最多 200 例')
  const results = []
  for (const [index, entry] of cases.entries()) results.push(await runCrosscheckCase(entry, index, calculate))
  const passed = results.filter((r) => r.pass).length
  return { mode: 'deterministic', targets: ALL_CROSSCHECK_TARGETS, total: results.length, passed, failed: results.length - passed, results }
}

const UNIT_FACTORS = { year: { num: 1n, den: 1n }, month: { num: 1n, den: 12n }, day: { num: 1n, den: 365n } }

function convertRate(args) {
  const from = UNIT_FACTORS[args?.from], to = UNIT_FACTORS[args?.to]
  if (!from || !to) throw calcError(`from/to 须为 year|month|day（收到 from=${String(args?.from)} to=${String(args?.to)}）`)
  const value = percentToRational(args?.value_percent, 'value_percent')
  const fraction = reduce({ num: value.num * to.num * from.den, den: value.den * to.den * from.num })
  const percentFraction = reduce({ num: fraction.num * 100n, den: fraction.den })
  return {
    kind: 'rate', from: args?.from, to: args?.to, value_percent: String(args?.value_percent),
    fraction: { num: fraction.num.toString(), den: fraction.den.toString() },
    percent_exact: fractionToDecimalString(percentFraction, 12),
    percent_rounded: fractionToRoundedString(percentFraction, 12),
    basis: '按年比例换算：month=年/12、day=年/365（比例换算非复利；fraction=真实比率分数；percent_exact=null 表示 12 位内不能精确表示，用 percent_rounded）',
  }
}

function convertMoney(args) {
  const unit = String(args?.unit ?? '')
  if (!['cents', 'wan', 'yi'].includes(unit)) throw calcError(`unit 须为 cents|wan|yi（收到 ${unit}）`)
  const cents = parseYuanToCents(args?.amount_yuan, 'amount_yuan')
  if (unit === 'cents') return { kind: 'money', unit, amount_yuan: centsToYuanString(cents), cents: cents.toString(), value_exact: cents.toString(), basis: '整型分整数串（Decimal 铁律：金额不落浮点）' }
  const places = unit === 'wan' ? 6 : 10
  const fraction = reduce({ num: cents, den: 10n ** BigInt(places) })
  return { kind: 'money', unit, amount_yuan: centsToYuanString(cents), cents: cents.toString(), value_exact: fractionToDecimalString(fraction, places), basis: `元→${unit === 'wan' ? '万' : '亿'} 精确换算（金额 ≤2 位小数 ⇒ 结果 ≤${places} 位小数必可精确表示）` }
}

function runConvert(args = {}) {
  const kind = String(args?.kind ?? '')
  if (kind === 'rate') return convertRate(args)
  if (kind === 'money') return convertMoney(args)
  throw calcError(`未知 kind：${kind}（闭集：rate/money）`)
}

function registerBillingTools(ctx) {
  for (const write of [false, true]) {
    registerTool(ctx, {
      name: write ? 'calc_invoice_next' : 'calc_dunning_status',
      description: write ? '仅在用户逐项核对并明确确认后，为指定案件取内部账单号。不会开具税务发票。' : '按已登记事件和截止日查询催告阶段，不判定违约或送达。',
      parameters: write ? {
        caseId: { type: 'string', required: true }, poolId: { type: 'string', required: true }, poolRevision: { type: 'integer', required: true },
        positions: { type: 'array', required: true, items: { type: 'object', additionalProperties: true } },
        operationId: { type: 'string', required: true }, confirm: { type: 'boolean', required: true },
      } : { caseId: { type: 'string', required: true }, ledgerId: { type: 'string', required: true }, at: { type: 'string', required: true } },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_, result) => [{ type: 'text', text: JSON.stringify(result) }] },
      execute: (args, exec) => runtimeJson(`${API_PREFIX.pluginApi}${API_PREFIX.calc}/${write ? 'invoices/next' : 'dunning/status?' + new URLSearchParams(args)}`, write ? args : undefined, exec.signal, ctx.connection.requestHeaders?.()),
      presentCall: () => ({ card: 'generic', title: write ? '登记内部账单' : '复算催告状态', kind: write ? 'write' : 'read' }),
    })
  }
}

function registerFormulaAndConvertTools(ctx) {
  registerTool(ctx, {
    name: 'formula_lookup',
    description: '中国法计算公式/期限/费用速查（闭集条目簿，每条带法条锚与口径性质 + 指回本体计算器的 q03_method 指针）。用户问「经济补偿怎么算/诉讼时效几年/加班费几倍/诉讼费怎么算」等计算规则问题时先调用本工具查规则与法条锚；要数值结果时按条目 calc 指针走本体（Q03 legal_calc rpc / JC 桥），本包 calc_crosscheck 可对拍验证基准值。id 精确查一条（不存在具名 404）；无参=类别总览；query 按关键词子串过滤；category 闭集过滤。',
    parameters: {
      id: { type: 'string', description: '公式条目 id 精确查询（如 labor.severance.n）；不存在具名 404。' },
      category: { type: 'string', description: `类别过滤（闭集：${CATEGORY_LABELS.join('/')}）。` },
      query: { type: 'string', description: '关键词子串过滤（匹配 id/标题/公式/关键词）。' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { entries: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '命中的公式条目（id/category/title/formula/anchors/params/calc）。' }, count: { type: 'integer', required: true, description: '命中条数。' }, categories: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '六类别总览（category+count）。' } } },
      render: (_args, value) => [{ type: 'text', text: value.count === 0 ? `无匹配条目（闭集六类别：${CATEGORY_LABELS.join('/')}）。` : `命中 ${value.count} 条：\n${value.entries.map((f) => `- ${f.id}｜${f.title}\n  公式：${f.formula}\n  锚：${f.anchors.map((a) => `${a.source}（${a.nature}）`).join('；')}`).join('\n')}` }],
    },
    execute: (args) => Promise.resolve(lookupFormulas(args)),
    presentCall: () => ({ card: 'generic', title: '公式速查', kind: 'read' }),
  })
  registerTool(ctx, {
    name: 'calc_convert',
    description: '计算换算（零浮点）：kind=rate 利率年/月/日比例换算（month=年/12、day=年/365；精确分数+定点串，不能精确表示时给 12 位四舍五入）；kind=money 金额元→分/万/亿精确换算（整型分域，Decimal 铁律）。多档利率表述换算、金额单位换算、对拍用例准备时使用。换算不判断利率真实性；历史参照值与核验状态见 rate_lookup。',
    parameters: {
      kind: { type: 'string', required: true, description: '换算种类（闭集：rate/money）。' },
      value_percent: { type: 'string', description: 'rate 面：百分比十进制串（如 3.85）。' },
      from: { type: 'string', description: 'rate 面：原单位（year/month/day）。' },
      to: { type: 'string', description: 'rate 面：目标单位（year/month/day）。' },
      amount_yuan: { type: 'string', description: 'money 面：金额元字符串（≤2 位小数）。' },
      unit: { type: 'string', description: 'money 面：目标单位（cents/wan/yi）。' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { kind: { type: 'string', required: true, description: 'rate/money。' }, result: { type: 'object', required: true, additionalProperties: true, description: '换算结果（rate=fraction/percent_exact/percent_rounded；money=cents/value_exact/basis）。' } } },
      render: (_args, value) => [{ type: 'text', text: value.kind === 'rate' ? `利率换算 ${value.result.value_percent}%（${value.result.from}）→ ${value.result.to}：${value.result.percent_exact ?? `≈${value.result.percent_rounded}`}（精确分数 ${value.result.fraction.num}/${value.result.fraction.den}）` : `金额换算 ${value.result.amount_yuan} 元 → ${value.result.unit} = ${value.result.value_exact}` }],
    },
    execute: (args) => Promise.resolve({ kind: String(args?.kind ?? ''), result: runConvert(args) }),
    presentCall: () => ({ card: 'generic', title: '计算换算', kind: 'read' }),
  })
}

export function mountCalc(ctx, config = {}) {
  const calculate = registerCalculatorFace(ctx, config, calculateArithmetic)
  registerBillingTools(ctx)
  registerFormulaAndConvertTools(ctx)
  registerTool(ctx, {
    name: 'calc_crosscheck',
    description: '计算对拍 runner：把对拍基准用例（{id,target,input,expected}）逐例过确定性算术核（BigInt 整型分，零浮点）并比对期望值，输出逐例 pass/fail 判决与汇总。支持原五个算术 target 和完整计算器catalog；Q03/期间/费用适配复用实际执行器且不写计算历史。target闭集随输出返回。对拍基准底稿（#104 ≥20 条）复验、计算器族回归核对、两实现结果对账时使用；期望值必须由调用方从独立底稿提供，不可回填本 runner 输出制造通过。同输入两次运行逐字节同产出。',
    parameters: { cases: { type: 'array', required: true, description: '对拍用例数组（1..200）：{ id: 用例标识, target: 规则闭集名, input: 计算入参对象, expected: 期望对象（键须是本 target 计算字段，如 interest_yuan/n_yuan/overtime_yuan/due_date）}。单例输入错误=该例具名 error 判决不中断整批。', items: { type: 'object', additionalProperties: true } } },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { mode: { type: 'string', required: true, description: '恒 "deterministic"。' }, targets: { type: 'array', required: true, items: { type: 'string' }, description: '规则闭集 target 清单。' }, total: { type: 'integer', required: true, description: '用例总数。' }, passed: { type: 'integer', required: true, description: '与期望一致的对数。' }, failed: { type: 'integer', required: true, description: '不一致/出错的对数。' }, results: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '逐例判决 {id,target,pass,computed,expected,diff?/error?}。' } } },
      render: (_args, value) => [{ type: 'text', text: `对拍 ${value.total} 例：pass=${value.passed} fail=${value.failed}\n${value.results.map((r) => `- [${r.pass ? 'PASS' : 'FAIL'}] ${r.id} (${r.target})${r.error ? ` ⚠ ${r.error}` : r.pass ? ` = ${r.computed[EXPECTED_KEY_BY_TARGET[r.target] ?? Object.keys(r.expected)[0]] ?? ''}` : ` ≠ ${(r.diff ?? []).join('; ')}`}`).join('\n')}` }],
    },
    execute: (args, exec) => runCrosscheck(args, async (method, params) => (await calculate({ method, params }, exec.signal, { ...(ctx.connection.requestHeaders?.() ?? {}) }, false)).result),
    presentCall: () => ({ card: 'generic', title: '计算对拍', kind: 'read' }),
  })
}
