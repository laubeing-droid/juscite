import { execution, calculateInterestByPeriod } from './upstream/exec-finance-ref/interest-calc.js'
import { readFileSync } from 'node:fs'
import { calcError, centsToYuanString as value, roundHalfUp, percentToRational, addDays, addMonths, fractionToDecimalString, fractionToRoundedString } from './arithmetic.js'
import { lookupRate, rateData, rateDate } from './rates.js'
import { laborCalculators, money, integer, decimal, percent, times, requiredSource, date, dateMs } from './calculators-labor.js'

export const sources = JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8'))

/** These rows are a callable method catalogue, not a second case or task ledger. */
export const CALCULATOR_GROUPS = [
  { id: 'execution', name: '执行与清偿', methods: ['interest.execution', 'interest.day_count'] },
  { id: 'court_fee', name: '诉讼费用', methods: ['court_fee.court_fee', 'court_fee.preservation', 'court_fee.share', 'court_fee.execution', 'court_fee.payment_order', 'court_fee.public_notice', 'court_fee.divorce'] },
  { id: 'loan', name: '民间借贷', methods: ['interest.segmented', 'interest.simple', 'interest.reference', 'loan.lpr_four_times'] },
  { id: 'personal_injury', name: '交通事故与人身损害', methods: ['personal_injury.compensation', 'traffic.allocate'] },
  { id: 'penalty', name: '违约金与逾期利息', methods: ['civil.penalty', 'interest.simple'] },
  { id: 'delay', name: '迟延履行利息', methods: ['interest.delay'] },
  { id: 'lawyer', name: '律师费', methods: ['lawyer.contingency_fee', 'lawyer.quote', 'lawyer.quote_scenarios'] },
  { id: 'work_injury', name: '工伤与劳动报酬', methods: ['work_injury.disability', 'work_injury.death', 'work_injury.nursing', 'work_injury.suspension', 'labor.severance', 'labor.wage_arrears', 'labor.double_wage', 'labor.non_compete', 'labor.overtime_parameters', 'labor.special_overtime', 'labor.piece_rate', 'annual_leave', 'regular_rate_overtime'] },
  { id: 'period', name: '期间推算', methods: ['period.generic', 'period.add_days', 'period.add_months'] },
  { id: 'tax', name: '个人所得税', methods: ['tax.annual'] },
  { id: 'mortgage', name: '房贷', methods: ['loan.repayment'] },
  { id: 'deposit', name: '存款利息', methods: ['deposit.simple'] },
  { id: 'sentence', name: '刑期日期试算', methods: ['sentence.term'] },
  { id: 'date', name: '日期与金额', methods: ['date.interval', 'amount.reading', 'date.difference', 'amount.words'] },
]
export const LEGACY_METHODS = ['court_fee.court_fee', 'court_fee.preservation', 'interest.delay', 'labor.severance', 'labor.overtime', 'labor.wage_arrears', 'civil.penalty', 'interest.segmented', 'lawyer.contingency_fee', 'amount.words']

const calculators = {
  'interest.execution': execution,
  'interest.day_count': calculateInterestByPeriod,
  'court_fee.execution'(p) {
    if (p.no_amount === true) {
      const fee = money(p.flat_fee_yuan, 'flat_fee_yuan')
      if (fee < 5000n || fee > 50000n) throw calcError('无执行金额时须具名选择50至500元的核定费额')
      requiredSource(p, 'flat_fee_yuan')
      return { total_yuan: value(fee), source_key: 'court_fee', notes: ['无执行金额的法院核定额；执行申请费不预交，不纳入分摊。'] }
    }
    const amount = money(p.amount_yuan, 'amount_yuan')
    let total = 5000n, lower = 1000000n
    const breakdown = [{ label: '不超过1万元部分定额', amount_yuan: '50.00' }]
    for (const [upper, rate] of [[50000000n, '1.5'], [500000000n, '1'], [1000000000n, '0.5'], [null, '0.1']]) {
      const top = upper === null || amount < upper ? amount : upper
      if (top > lower) { const fee = times(top - lower, percentToRational(rate, 'rate')); total += fee; breakdown.push({ amount_yuan: value(fee), rate_percent: rate, segment_yuan: value(top - lower) }) }
      if (upper === null || amount <= upper) break
      lower = upper
    }
    return { total_yuan: value(total), breakdown, source_key: 'court_fee', notes: ['执行申请费执行后交纳；不纳入受理费/保全费分摊。'] }
  },
  'court_fee.public_notice'() { return { total_yuan: '100.00', source_key: 'court_fee', notes: ['每件公示催告申请费；不含另行发生的公告费，不纳入分摊。'] } },
  ...laborCalculators,
  'tax.annual'(p) {
    const taxable = money(p.taxable_income_yuan, 'taxable_income_yuan')
    let previous = 0n, total = 0n
    const breakdown = []
    for (const [ceilingYuan, rate] of [[36_000n, 3n], [144_000n, 10n], [300_000n, 20n], [420_000n, 25n], [660_000n, 30n], [960_000n, 35n], [null, 45n]]) {
      const ceiling = ceilingYuan === null ? taxable : ceilingYuan * 100n
      const segment = (taxable < ceiling ? taxable : ceiling) - previous
      if (segment > 0n) { const fee = roundHalfUp(segment * rate, 100n); total += fee; breakdown.push({ taxable_segment_yuan: value(segment), rate_percent: String(rate), amount_yuan: value(fee) }) }
      previous = ceiling
      if (taxable <= ceiling) break
    }
    return { total_yuan: value(total), breakdown, source_key: 'tax', notes: ['仅适用于居民综合所得年度已核税基；不等于当月预扣额，不自动判断扣除资格。'] }
  },
  'loan.repayment'(p) {
    const principal = money(p.principal_yuan, 'principal_yuan'), annual = percentToRational(p.annual_rate_percent, 'annual_rate_percent')
    const months = integer(p.months, 'months', 1, 1200)
    if (!String(p.rate_source ?? '').trim()) throw calcError('rate_source 必填')
    if (!['equal_payment', 'equal_principal'].includes(p.mode)) throw calcError('mode 只允许 equal_payment/equal_principal')
    const num = annual.num, den = annual.den * 12n
    const power = (den + num) ** BigInt(months), base = den ** BigInt(months)
    const installment = num === 0n ? roundHalfUp(principal, BigInt(months)) : roundHalfUp(principal * num * power, den * (power - base))
    let balance = principal, totalInterest = 0n
    const breakdown = []
    for (let month = 1; month <= months; month++) {
      const interest = roundHalfUp(balance * num, den)
      let paidPrincipal = month === months ? balance : p.mode === 'equal_payment' ? installment - interest : roundHalfUp(principal, BigInt(months))
      if (paidPrincipal > balance) paidPrincipal = balance
      if (paidPrincipal < 0n) throw calcError('当前参数产生负摊还，请核对利率和期限')
      balance -= paidPrincipal; totalInterest += interest
      breakdown.push({ month, principal_yuan: value(paidPrincipal), interest_yuan: value(interest), payment_yuan: value(paidPrincipal + interest), balance_yuan: value(balance) })
    }
    return { total_yuan: value(principal + totalInterest), interest_yuan: value(totalInterest), first_payment_yuan: breakdown[0].payment_yuan, breakdown, source_key: 'arithmetic', notes: ['月利率=年利率/12；每期利息和本金舍入到分，末期结清差额；实际银行扣款约定另核。'] }
  },
  'deposit.simple'(p) {
    if (!String(p.rate_source ?? '').trim()) throw calcError('rate_source 必填')
    const rate = percentToRational(p.annual_rate_percent, 'annual_rate_percent')
    const principal = money(p.principal_yuan, 'principal_yuan'), days = integer(p.days, 'days', 0, 100_000), yearDays = integer(p.year_days ?? 365, 'year_days', 1, 366)
    const interest = roundHalfUp(principal * rate.num * BigInt(days), rate.den * BigInt(yearDays))
    return { total_yuan: value(principal + interest), interest_yuan: value(interest), source_key: 'arithmetic', breakdown: [{ expression: `本金×年利率×${days}/${yearDays}`, amount_yuan: value(interest) }] }
  },
  'lawyer.quote_scenarios'(p) {
    const amount = money(p.amount_yuan, 'amount_yuan'), bands = p.bands, source = requiredSource(p, 'rate')
    if (!Array.isArray(bands) || bands.length !== 8) throw calcError('bands 必须提供八档，首档为固定金额，末档不封顶')
    const minimum = money(bands[0]?.fixed_yuan, 'fixed_yuan'), steps = []
    let last = 0n, fixed = 0n
    for (const [i, band] of bands.entries()) {
      const upper = i === 7 && band?.up_to_yuan === null ? null : money(band?.up_to_yuan, 'up_to_yuan')
      if (upper !== null && upper <= last || i === 7 && upper !== null) throw calcError('bands 上限须严格递增，最后一档上限为 null')
      const rate = i ? percent(band?.rate_percent, 'rate_percent') : null
      if (i === 1 && last * rate.num > minimum * rate.den) throw calcError('第二档在首档边界高于最低报价，不能连续衔接')
      if (amount > last) {
        const capped = upper === null || amount < upper ? amount : upper, fee = i === 0 ? minimum : times(i === 1 ? capped : capped - last, rate), old = fixed
        fixed = i === 1 ? (fee > minimum ? fee : minimum) : fixed + fee
        steps.push({ segment_yuan: value(capped - last), amount_yuan: value(fixed - old), expression: i === 0 ? '首档固定报价' : i === 1 ? '累计金额 × ' + band.rate_percent + '%，抵扣已计首档，最低增量为零' : '本档增量 × ' + band.rate_percent + '%' })
      }
      last = upper
    }
    const options = { simple: ['30', '90', '7'], normal: ['40', '60', '10'], hard: ['50', '20', '15'] }
    if (typeof p.difficulty !== 'string' || !Object.hasOwn(options, p.difficulty)) throw calcError('difficulty 须选 simple、normal 或 hard')
    const [base, expected, risk] = options[p.difficulty], rates = p.difficulty_rates ?? {}
    if (typeof rates !== 'object' || Array.isArray(rates)) throw calcError('difficulty_rates 应为比例对象')
    const applied = { base_percent: rates.base_percent ?? base, expected_recovery_percent: p.expected_recovery_percent ?? expected, risk_percent: rates.risk_percent ?? risk }
    const multiple = p.target_multiple ?? '1.8', target = times(fixed, decimal(multiple, 'target_multiple'))
    const deposit = times(target, percent(applied.base_percent, 'base_percent')), recovery = times(amount, percent(applied.expected_recovery_percent, 'expected_recovery_percent'))
    const reward = times(recovery, percent(applied.risk_percent, 'risk_percent')), total = deposit + reward
    return { fixed_yuan: value(fixed), base_fee_yuan: value(deposit), target_yuan: value(target), expected_recovery_yuan: value(recovery), risk_reward_yuan: value(reward), total_yuan: value(total),
      difficulty: p.difficulty, applied_rates: applied, steps, rate_source: source,
      breakdown: [['固定报价', '按八档计费', fixed], ['目标', '固定报价 × ' + multiple, target], ['基础费', '目标 × ' + applied.base_percent + '%', deposit], ['预期回款', '标的 × ' + applied.expected_recovery_percent + '%', recovery], ['风险报酬', '预期回款 × ' + applied.risk_percent + '%', reward], ['实际情景合计', '基础费 + 风险报酬', total]].map(([label, expression, cents]) => ({ label, expression, amount_yuan: value(cents) })),
      legal_status: 'UNKNOWN', notes: ['报价情景，依据：' + source + '。目标与合计分别列示。风险代理限制和收费约定需另核。'] }
  },
  'court_fee.divorce'(p) {
    const base = money(p.base_fee_yuan, 'base_fee_yuan'), baseSource = requiredSource(p, 'base_fee'), rule = requiredSource(p, 'rule')
    const amount = money(p.property_division_amount_yuan ?? '0', 'property_division_amount_yuan')
    if (!Array.isArray(p.brackets) || !p.brackets.length) throw calcError('brackets 须提供核定起征额与超额费率')
    let lower = 0n
    for (const [i, b] of p.brackets.entries()) {
      if (i === 0 && percent(b?.rate_percent, '首档费率').num !== 0n) throw calcError('首档须明确免增收区间')
      percent(b?.rate_percent, 'rate_percent')
      if (b.up_to_yuan === null && i === p.brackets.length - 1) break
      const next = money(b.up_to_yuan, 'up_to_yuan')
      if (next <= lower) throw calcError('brackets 上限须严格递增')
      lower = next
    }
    const excess = calculators['lawyer.quote']({ amount_yuan: value(amount), bands: p.brackets, rate_source: rule })
    return { source_key: 'court_fee', base_fee_yuan: value(base), excess_yuan: excess.total_yuan, total_yuan: value(base + money(excess.total_yuan, 'excess')), legal_status: 'UNKNOWN', status: 'trial',
      breakdown: [{ label: '核定基数', amount_yuan: value(base), source: baseSource }, ...excess.breakdown.map(row => ({ ...row, source: rule }))],
      notes: ['仅按所给基数和区间试算，费种、地区和适用版本须核实。', baseSource, rule] }
  },
  'regular_rate_overtime'(p) {
    const source = requiredSource(p, 'multiplier')
    if (typeof p.currency !== 'string' || !/^[A-Z]{3}$/.test(p.currency)) throw calcError('currency 须填三位大写币种')
    if (!['paid', 'unpaid'].includes(p.paid_posture)) throw calcError('paid_posture 须明确 paid 或 unpaid')
    const components = p.hourly_nonexcluded
    if (!Array.isArray(components) || !components.length || !Array.isArray(p.bonuses)) throw calcError('须明示 hourly_nonexcluded 与奖金 bonuses，无奖金填 []')
    const units = (s, key) => { if (!/^\d+(?:\.\d{1,8})?$/.test(String(s))) throw calcError(key + ' 须给非负小时数'); const n = decimal(s, key); return n.num * 100000000n / n.den }
    let hours = 0n, pay = 0n
    for (const component of components) {
      if (typeof component?.category !== 'string' || !component.category.trim()) throw calcError('category 工资成分类别缺失')
      const h = units(component.hours, 'hours'); if (!h) throw calcError('工时段小时数须大于零')
      hours += h; pay += h * money(component.component_yuan, 'component_yuan')
    }
    for (const bonus of p.bonuses) {
      if (!['included', 'excluded'].includes(bonus?.category)) throw calcError('bonus.category 须明确 included 或 excluded')
      const amount = money(bonus.amount_yuan, 'bonus.amount_yuan')
      if (bonus.category === 'included') pay += 100000000n * amount
    }
    const overtime = units(p.ot_hours, 'ot_hours')
    if (overtime > hours) throw calcError('ot_hours 不得超过总工时')
    const multiple = percentToRational(p.premium_multiplier_percent, 'premium_multiplier_percent')
    if (multiple.num < multiple.den) throw calcError('须提供含正常工资的全额倍率，至少 100%')
    const factor = multiple.num - (p.paid_posture === 'paid' ? multiple.den : 0n), total = roundHalfUp(pay * overtime * factor, hours * 100000000n * multiple.den)
    return { currency: p.currency, total_yuan: value(total), regular_rate: value(roundHalfUp(pay, hours)), legal_status: 'UNKNOWN', status: 'trial', multiplier_source: source,
      breakdown: [{ label: '正常时薪', expression: '（各时薪 × 对应工时之和 + 计入奖金）÷ 总实际工时', amount_yuan: value(roundHalfUp(pay, hours)) }, { label: '加班差额', expression: '未舍入时薪 × ' + p.ot_hours + ' × ' + factor + '/' + multiple.den, amount_yuan: value(total) }],
      notes: ['金额均以 ' + p.currency + ' 计，未换汇。工时按不重叠期间填写，排除项不计入分子。时薪仅展示到分，差额使用未舍入值。', '倍数依据：' + source + '。法律适用及追溯期须另核。'] }
  },
  'lawyer.quote'(p) {
    const amount = money(p.amount_yuan, 'amount_yuan')
    if (!String(p.rate_source ?? '').trim() || !Array.isArray(p.bands) || !p.bands.length) throw calcError('必须提供具名 rate_source 与属地/约定 bands，不内置未经核验地方标准')
    let previous = 0n, total = 0n
    const breakdown = []
    for (const band of p.bands) {
      const ceiling = band.up_to_yuan === null ? amount : money(band.up_to_yuan, 'up_to_yuan')
      if (ceiling < previous) throw calcError('收费档位上界必须递增')
      const segment = (amount < ceiling ? amount : ceiling) - previous
      if (segment > 0n) { const fee = times(segment, percentToRational(band.rate_percent, 'band.rate_percent')); total += fee; breakdown.push({ segment_yuan: value(segment), rate_percent: band.rate_percent, amount_yuan: value(fee) }) }
      previous = ceiling; if (amount <= ceiling) break
    }
    if (previous < amount) throw calcError('收费档位未覆盖全部标的额，拒绝漏算')
    const uplift = percentToRational(p.uplift_percent ?? '0', 'uplift_percent')
    return { total_yuan: value(times(total, { num: uplift.den + uplift.num, den: uplift.den })), before_uplift_yuan: value(total), breakdown, source_key: 'arithmetic', notes: ['此为所给分段报价方案算术，不认定属地现行收费标准或约定效力。'] }
  },
  'sentence.term'(p) {
    const start = date(p.start_date, 'start_date'), months = integer(p.months ?? 0, 'months', 0, 1200), days = integer(p.days ?? 0, 'days', 0, 36_500), credit = integer(p.credit_days ?? 0, 'credit_days', 0, 36_500)
    if (!String(p.counting_source ?? '').trim()) throw calcError('counting_source 必填：刑期起算与羁押折抵口径须由律师具名提供')
    const end = addDays(months ? addMonths(start, months) : start, days - 1 - credit)
    if (end < start) throw calcError('折抵后试算终日早于起算日，请核对裁判及折抵口径')
    return { due_date: end, source_key: 'arithmetic', notes: ['仅执行所给起算日、月日数和已核折抵天数；不判断刑种、折抵比例、减刑或实际刑满释放日期。'] }
  },
  'date.difference'(p) {
    const days = (dateMs(p.end_date, 'end_date') - dateMs(p.start_date, 'start_date')) / 86_400_000
    return { days, inclusive_days: days >= 0 ? days + 1 : days - 1, source_key: 'arithmetic', notes: ['UTC日历日差；不自动当作法律期间。'] }
  },
  'loan.lpr_four_times'(p, rates) {
    const quoted = lookupRate({ date: date(p.contract_date, 'contract_date'), era: 'LPR', tenor: '1y' }, rates), rate = decimal(quoted.rate_percent, 'LPR')
    const four = { num: rate.num * 4n, den: rate.den }, maximum = fractionToDecimalString(four, 8) ?? fractionToRoundedString(four, 8)
    const principal = money(p.principal_yuan, 'principal_yuan'), days = integer(p.days, 'days', 0, 100_000)
    const interest = roundHalfUp(principal * four.num * BigInt(days), four.den * 100n * 365n)
    return { annual_rate_percent: maximum, interest_yuan: value(interest), total_yuan: value(principal + interest), rate_reference: quoted, source_key: 'arithmetic', notes: ['合同日一年期LPR×4的逐笔算术试算；不认定借贷性质、新旧法衔接或司法保护上限是否适用。'] }
  },
  'interest.reference'(p, rates) {
    const start = date(p.start_date, 'start_date'), end = date(p.end_date, 'end_date')
    if (end <= start) throw calcError('end_date 必须晚于 start_date（计息区间含首不含尾）')
    const principal = money(p.principal_yuan, 'principal_yuan'), era = p.era ?? 'LPR'
    lookupRate({ era, date: start, tenor: p.tenor }, rates); lookupRate({ era, date: end, tenor: p.tenor }, rates)
    const points = [start, ...rates.filter((row) => row.era === era && rateDate(row) > start && rateDate(row) < end).map(rateDate), end].sort(), intervals = []
    for (let index = 1; index < points.length; index++) {
      const quoted = lookupRate({ era, date: points[index - 1], tenor: p.tenor }, rates), days = (dateMs(points[index], 'end') - dateMs(points[index - 1], 'start')) / 86_400_000
      const rate = percentToRational(quoted.rate_percent, 'rate'), prior = intervals.at(-1)
      if (prior && prior.rate.num * rate.den === rate.num * prior.rate.den) { prior.end_date = points[index]; prior.days += days; prior.rate_references.push(quoted) }
      else intervals.push({ start_date: points[index - 1], end_date: points[index], days, rate_percent: quoted.rate_percent, rate, rate_references: [quoted] })
    }
    let total = 0n
    const breakdown = intervals.map(({ rate, ...row }) => { const interest = roundHalfUp(principal * rate.num * BigInt(row.days), rate.den * 365n); total += interest; return { ...row, interest_yuan: value(interest) } })
    return { total_yuan: value(total), breakdown, source_key: 'arithmetic', notes: ['含首不含尾，365日年化，相邻同率公布节点合并后每段舍入到分；仅按所选参考序列，不判断案件应采用何种利率。'] }
  },
}

export const PURE_METHODS = Object.keys(calculators)
export function calculatePure(method, params = {}, { rates = rateData.records } = {}) {
  const execute = calculators[method]
  if (!execute) throw calcError(`未知插件计算方法 ${method}`)
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw calcError('params 必须是对象')
  const output = execute(params, rates)
  const source = sources[output.source_key ?? 'arithmetic']
  return { ...output, calculator: method, basis: { ...source, checked_on: sources.checked_on, legal_applicability_verified: false }, rounding: '整数分/精确分数；明细规则所示位置四舍五入到分', mode: 'deterministic' }
}
