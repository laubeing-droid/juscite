import {execution,calculateInterestByPeriod} from './upstream/exec-finance-ref/interest-calc.js'
import { readFileSync } from 'node:fs'
import { calcError, parseYuanToCents, centsToYuanString, roundHalfUp, percentToRational, parseDateStrict, isoOf, addDays, addMonths, fractionToDecimalString, fractionToRoundedString } from './arithmetic.js'
import { lookupRate, rateData, rateDate } from './rates.js'

export const sources = JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8'))
const money = (value, label) => { const cents = parseYuanToCents(value, label); if (cents < 0n) throw calcError(`${label} 必须非负`); return cents }
const integer = (value, label, min = 0, max = 100_000) => { if (!Number.isSafeInteger(value) || value < min || value > max) throw calcError(`${label} 必须为 ${min} 至 ${max} 的整数`); return value }
const decimal = (value, label) => { const rate = percentToRational(value, label); return { num: rate.num * 100n, den: rate.den } }
const percent = (value, label) => { const rate = percentToRational(value, label); if (rate.num > rate.den) throw calcError(`${label} 不得超过100%`); return rate }
const times = (cents, ...fractions) => roundHalfUp(fractions.reduce((v, r) => v * r.num, cents), fractions.reduce((v, r) => v * r.den, 1n))
const value = centsToYuanString
const requiredSource = (params, name) => { if (typeof params[`${name}_source`] !== 'string' || !params[`${name}_source`].trim()) throw calcError(`${name}_source 必填：地区/统计数值须具名来源`); return params[`${name}_source`] }
const date = (input, label) => isoOf(parseDateStrict(input, label))
const dateMs = (input, label) => Date.parse(`${date(input, label)}T00:00:00Z`)

/** These rows are a callable method catalogue, not a second case or task ledger. */
export const CALCULATOR_GROUPS = [
  { id:'execution',name:'执行与清偿',methods:['interest.execution','interest.day_count'] },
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
  'interest.execution':execution,
  'interest.day_count':calculateInterestByPeriod,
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
  'labor.double_wage'(p) {
    const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan')
    const months = integer(p.full_months, 'full_months', 0, 11)
    const actual = integer(p.partial_workdays ?? 0, 'partial_workdays', 0, 31)
    const workdays = integer(p.month_workdays ?? 1, 'month_workdays', 1, 31)
    if (actual > workdays) throw calcError('partial_workdays 不得超过 month_workdays')
    if (months === 11 && actual > 0) throw calcError('本方法未签合同期间上限11个月，完整11个月后不得另加不足月')
    const extra = wage * BigInt(months) + roundHalfUp(wage * BigInt(actual), BigInt(workdays))
    return { total_yuan: value(extra), extra_one_times_yuan: value(extra), full_two_times_yuan: value(extra * 2n),
      breakdown: [{ label: '额外一倍差额', expression: `月工资×${months}+月工资×${actual}/${workdays}`, amount_yuan: value(extra) }],
      source_key: 'labor_double', notes: ['仅对律师已核定的应付期间计算；用工起止、例外和仲裁时效不自动认定。'] }
  },
  'labor.non_compete'(p) {
    requiredSource(p, 'minimum_wage_yuan')
    const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), minimum = money(p.minimum_wage_yuan, 'minimum_wage_yuan')
    const rate = percent(p.compensation_percent ?? '30', 'compensation_percent')
    const computed = times(wage, rate), monthly = computed < minimum ? minimum : computed
    const months = integer(p.months, 'months', 1, 24)
    return { total_yuan: value(monthly * BigInt(months)), monthly_yuan: value(monthly), source_key: 'non_compete',
      breakdown: [{ label: '月补偿', expression: `max(月工资×${p.compensation_percent ?? '30'}%, 最低工资)`, amount_yuan: value(monthly) }],
      notes: ['30%为具名参考口径，不自动认定协议效力或补偿约定是否应替代该参考值。'] }
  },
  'labor.overtime_parameters'(p) {
    const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan')
    const paid = decimal(p.monthly_paid_days ?? '21.75', 'monthly_paid_days'), daily = decimal(p.daily_hours ?? '8', 'daily_hours')
    if (!paid.num || !daily.num) throw calcError('计薪天数及日工时须大于零')
    const tiers = [['weekday', '150'], ['rest', '200'], ['holiday', '300']]
    const breakdown = tiers.map(([key, multiplier]) => {
      const hours = decimal(p[`${key}_hours`] ?? '0', `${key}_hours`)
      const cents = times(wage, { num: paid.den, den: paid.num }, { num: daily.den, den: daily.num }, hours, percentToRational(multiplier, key))
      return { tier: key, hours: String(p[`${key}_hours`] ?? '0'), multiplier_percent: multiplier, amount_yuan: value(cents) }
    })
    return { total_yuan: value(breakdown.reduce((sum, row) => sum + money(row.amount_yuan, 'tier'), 0n)), breakdown,
      source_key: 'arithmetic', notes: ['标准工时三档，休息日未补休由调用方确认；综合工时/不定时工时不得直接套用。计薪天数与日工时显式可调。'] }
  },
  'labor.piece_rate'(p) {
    const cents = times(money(p.unit_price_yuan, 'unit_price_yuan'), decimal(p.extra_units, 'extra_units'), percentToRational(p.multiplier_percent, 'multiplier_percent'))
    if (!String(p.multiplier_source ?? '').trim()) throw calcError('multiplier_source 必填：计件/特殊工时倍率须具名提供')
    return { total_yuan: value(cents), source_key: 'arithmetic', breakdown: [{ label: '计件额外报酬', expression: '单价×额外件数×调用方倍率', amount_yuan: value(cents) }] }
  },
  'labor.special_overtime'(p) {
    if (!['comprehensive', 'irregular'].includes(p.system)) throw calcError('system 只允许 comprehensive/irregular，所选工时制度须事先核准')
    if (!String(p.rule_source ?? '').trim()) throw calcError('rule_source 必填：特殊工时的已核适用规则，不自动选法律倍率')
    const totalHours = decimal(p.cycle_hours, 'cycle_hours'), standardHours = decimal(p.cycle_standard_hours, 'cycle_standard_hours'), holidays = decimal(p.holiday_hours ?? '0', 'holiday_hours')
    let num = totalHours.num * standardHours.den * holidays.den - standardHours.num * totalHours.den * holidays.den - holidays.num * totalHours.den * standardHours.den
    if (num < 0n) num = 0n
    const excess = { num, den: totalHours.den * standardHours.den * holidays.den }
    const paid = decimal(p.monthly_paid_days ?? '21.75', 'monthly_paid_days'), daily = decimal(p.daily_hours ?? '8', 'daily_hours')
    if (!paid.num || !daily.num) throw calcError('计薪天数和日工时须大于零')
    const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), hourly = { num: paid.den * daily.den, den: paid.num * daily.num }
    const extra = times(wage, hourly, excess, percentToRational(p.extra_multiplier_percent, 'extra_multiplier_percent'))
    const holiday = times(wage, hourly, holidays, percentToRational(p.holiday_multiplier_percent, 'holiday_multiplier_percent'))
    return { total_yuan: value(extra + holiday), source_key: 'arithmetic', nonholiday_extra_hours: fractionToDecimalString(excess, 8) ?? fractionToRoundedString(excess, 8),
      breakdown: [{ label: '周期非节假日超时', amount_yuan: value(extra) }, { label: '法定节假日', amount_yuan: value(holiday) }],
      notes: ['非节假日超时=max(周期实际小时-周期标准小时-已单列节假日小时,0)；倍率由律师按核准制度及属地规则具名提供，不定时工时不得自动套标准工时。'] }
  },
  annual_leave(p) {
    const years = integer(p.cumulative_years, 'cumulative_years', 0, 100)
    const annual = years < 1 ? 0 : years < 10 ? 5 : years < 20 ? 10 : 15
    const mode = p.mode ?? 'full'
    if (!['full', 'new', 'termination'].includes(mode)) throw calcError('mode 只允许 full/new/termination')
    let calendarDays = 365
    if (mode !== 'full') {
      const day = date(p.date, 'date'), year = day.slice(0, 4)
      const unitStart = p.unit_start_date === undefined ? `${year}-01-01` : date(p.unit_start_date, 'unit_start_date')
      if (unitStart > day || unitStart < `${year}-01-01`) throw calcError('unit_start_date 必须在当年年初至离职日之间')
      calendarDays = mode === 'new' ? (dateMs(`${year}-12-31`, '年末') - dateMs(day, 'date')) / 86_400_000 + 1
        : (dateMs(day, 'date') - dateMs(unitStart, 'unit_start_date')) / 86_400_000 + 1
    }
    const entitlement = Math.floor(calendarDays * annual / 365)
    const taken = integer(p.taken_days ?? 0, 'taken_days', 0, 366)
    const remaining = Math.max(0, entitlement - taken)
    const out = { annual_days: annual, calendar_days: calendarDays, entitlement_days: entitlement, remaining_days: remaining, source_key: 'annual_leave',
      notes: ['折算分母365、不足整天舍去；离职多休不扣回；资格和不享受年休假情形须由律师确认。'] }
    if (p.monthly_wage_yuan !== undefined) {
      const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), paid = decimal(p.monthly_paid_days ?? '21.75', 'monthly_paid_days')
      if (!paid.num) throw calcError('monthly_paid_days 须大于零')
      out.total_300_percent_yuan = value(times(wage, { num: paid.den * BigInt(remaining) * 3n, den: paid.num }))
      out.extra_200_percent_yuan = value(times(wage, { num: paid.den * BigInt(remaining) * 2n, den: paid.num }))
    }
    return out
  },
  'work_injury.disability'(p) {
    requiredSource(p, 'regional_avg_wage_yuan')
    const grade = integer(p.grade, 'grade', 1, 10)
    const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), average = money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan')
    const lower = times(average, { num: 3n, den: 5n }), upper = average * 3n
    const base = wage < lower ? lower : wage > upper ? upper : wage
    const months = [27, 25, 23, 21, 18, 16, 13, 11, 9, 7][grade - 1]
    const ratios = [90, 85, 80, 75, 70, 60]
    const output = { grade, wage_base_yuan: value(base), months, total_yuan: value(base * BigInt(months)), source_key: 'work_injury',
      breakdown: [{ label: '一次性伤残补助金', expression: `${months}个月×本人工资基数`, amount_yuan: value(base * BigInt(months)) }],
      notes: ['工资基数按统筹地区社平60%至300%夹取；伤残津贴与地方补助适用条件另行确认，不能把试算数额当作已成立请求权。'] }
    if (grade <= 6) {
      requiredSource(p, 'minimum_wage_yuan')
      const minimum = money(p.minimum_wage_yuan, 'minimum_wage_yuan')
      const allowance = times(base, { num: BigInt(ratios[grade - 1]), den: 100n })
      output.monthly_allowance_trial_yuan = value(allowance < minimum ? minimum : allowance)
    }
    if (p.local_medical_months !== undefined || p.local_employment_months !== undefined) {
      if (!String(p.regional_policy_source ?? '').trim()) throw calcError('regional_policy_source 必填，地方补助月数不内置')
      const localBase = money(p.local_base_yuan, 'local_base_yuan')
      const medical = integer(p.local_medical_months ?? 0, 'local_medical_months', 0, 200), employment = integer(p.local_employment_months ?? 0, 'local_employment_months', 0, 200)
      output.local_medical_trial_yuan = value(localBase * BigInt(medical))
      output.local_employment_trial_yuan = value(times(localBase * BigInt(employment), percent(p.retirement_discount_percent ?? '100', 'retirement_discount_percent')))
    }
    return output
  },
  'work_injury.nursing'(p) {
    requiredSource(p, 'regional_avg_wage_yuan')
    const rate = { complete: 50, major: 40, partial: 30 }[p.level]
    if (!rate) throw calcError('level 只允许 complete/major/partial')
    const monthly = times(money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan'), { num: BigInt(rate), den: 100n })
    return { monthly_yuan: value(monthly), total_yuan: value(monthly * BigInt(integer(p.months ?? 1, 'months', 1, 1200))), source_key: 'work_injury', notes: ['护理等级及护理必要性由鉴定或人工确认。'] }
  },
  'work_injury.suspension'(p) {
    return { total_yuan: value(times(money(p.monthly_wage_yuan, 'monthly_wage_yuan'), decimal(p.months, 'months'))), source_key: 'work_injury', notes: ['仅计算已确认停工留薪期×原月工资；期限与福利待遇由调用方确认。'] }
  },
  'work_injury.death'(p) {
    requiredSource(p, 'regional_avg_wage_yuan'); requiredSource(p, 'national_income_yuan')
    const funeral = money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan') * 6n
    const lump = money(p.national_income_yuan, 'national_income_yuan') * 20n
    const rawWage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), average = money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan')
    const lower = times(average, { num: 3n, den: 5n }), upper = average * 3n
    const wage = rawWage < lower ? lower : rawWage > upper ? upper : rawWage
    const dependents = p.dependents ?? []
    if (!Array.isArray(dependents)) throw calcError('dependents 必须为数组')
    const pensions = dependents.map((dependent) => {
      if (!['spouse', 'other'].includes(dependent.relation)) throw calcError('供养亲属 relation 只允许 spouse/other')
      const percent = (dependent.relation === 'spouse' ? 40 : 30) + (dependent.orphan_or_solitary === true ? 10 : 0)
      return { relation: dependent.relation, percent, monthly_yuan: value(times(wage, { num: BigInt(percent), den: 100n })) }
    })
    const pensionSum = pensions.reduce((sum, row) => sum + money(row.monthly_yuan, 'pension'), 0n)
    return { total_yuan: value(funeral + lump), funeral_yuan: value(funeral), lump_sum_yuan: value(lump), dependents: pensions,
      wage_base_yuan: value(wage), pension_uncapped_monthly_yuan: value(pensionSum), pension_maximum_monthly_yuan: value(wage), pension_allocation_required: pensionSum > wage,
      source_key: 'work_injury', notes: ['总额只含丧葬补助与一次性工亡补助；亲属资格由调用方确认。抚恤金合计超过生前工资时须依法分配，本工具不擅自分摊。'] }
  },
  'personal_injury.compensation'(p) {
    requiredSource(p, 'annual_income_yuan')
    const age = integer(p.age, 'age', 0, 130)
    const years = age <= 60 ? 20 : age >= 75 ? 5 : 80 - age
    const ratio = percent(p.death === true ? '100' : p.disability_percent ?? '100', 'disability_percent')
    const compensation = times(money(p.annual_income_yuan, 'annual_income_yuan') * BigInt(years), ratio)
    const costs = ['medical_yuan', 'lost_income_yuan', 'nursing_yuan', 'food_yuan', 'transport_yuan', 'nutrition_yuan', 'accommodation_yuan', 'assistive_devices_yuan', 'rehabilitation_yuan', 'mental_yuan'].map((key) => ({ key, cents: money(p[key] ?? '0', key) }))
    let funeral = 0n
    if (p.death === true) { requiredSource(p, 'regional_avg_wage_yuan'); funeral = money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan') * 6n }
    let dependency = 0n
    if (p.dependents !== undefined) {
      requiredSource(p, 'annual_living_expense_yuan')
      if (!Array.isArray(p.dependents)) throw calcError('dependents 必须为数组')
      const standard = money(p.annual_living_expense_yuan, 'annual_living_expense_yuan')
      const dependencies = p.dependents.map((entry) => {
        const age = integer(entry.age, 'dependent.age', 0, 130)
        return { years: age < 18 ? 18 - age : age <= 60 ? 20 : age >= 75 ? 5 : 80 - age, providers: integer(entry.providers, 'dependent.providers', 1, 100) }
      })
      for (let year = 0; year < Math.max(0, ...dependencies.map((entry) => entry.years)); year++) {
        let num = 0n, den = 1n
        for (const entry of dependencies.filter((entry) => entry.years > year)) { num = num * BigInt(entry.providers) + den; den *= BigInt(entry.providers) }
        num *= ratio.num; den *= ratio.den
        const capped = num > den ? { num: 1n, den: 1n } : { num, den }
        dependency += times(standard, capped)
      }
    }
    return { total_yuan: value(compensation + costs.reduce((sum, row) => sum + row.cents, 0n) + funeral + dependency), compensation_yuan: value(compensation), compensation_years: years,
      funeral_yuan: value(funeral), dependent_living_expenses_yuan: value(dependency), source_key: 'personal_injury',
      breakdown: [{ label: '残疾/死亡赔偿金', expression: `年收入标准×${years}年×调用方系数`, amount_yuan: value(compensation) }, ...costs.map((row) => ({ label: row.key, amount_yuan: value(row.cents) }))],
      notes: ['多处伤残附加指数、被扶养人资格、责任比例及精神损害金额均不自动判定；统计标准须具名。被扶养人生活费按逐年供养份额并设置年度标准上限。'] }
  },
  'traffic.allocate'(p) {
    if (typeof p.at_fault !== 'boolean') throw calcError('at_fault 必须由调用方明确提供')
    const accident = date(p.accident_date, 'accident_date')
    if (accident < '2020-09-19') throw calcError('当前内置责任限额只覆盖2020-09-19起事故，旧事故须核旧规则，拒绝套用新限额')
    const share = percent(p.responsibility_percent, 'responsibility_percent')
    const limits = p.at_fault ? [180_000n, 18_000n, 2_000n] : [18_000n, 1_800n, 100n]
    const keys = ['death_disability_yuan', 'medical_yuan', 'property_yuan']
    const breakdown = keys.map((key, index) => {
      const loss = money(p[key] ?? '0', key), limit = limits[index] * 100n
      const compulsory = loss < limit ? loss : limit, excess = times(loss - compulsory, share)
      return { category: key, loss_yuan: value(loss), compulsory_yuan: value(compulsory), excess_by_responsibility_yuan: value(excess), total_yuan: value(compulsory + excess) }
    })
    return { total_yuan: value(breakdown.reduce((sum, row) => sum + money(row.total_yuan, 'category'), 0n)), breakdown, source_key: 'traffic', notes: ['交强险限额内不乘责任比例；超额部分才按所给比例计算，商业险承保责任与免责另核。项目分类由调用方确认。'] }
  },
  'tax.annual'(p) {
    const taxable = money(p.taxable_income_yuan, 'taxable_income_yuan')
    const bands = [[36_000n, 3n], [144_000n, 10n], [300_000n, 20n], [420_000n, 25n], [660_000n, 30n], [960_000n, 35n], [null, 45n]]
    let previous = 0n, total = 0n
    const breakdown = []
    for (const [ceilingYuan, rate] of bands) {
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
    const principal = money(p.principal_yuan, 'principal_yuan'), days = integer(p.days, 'days', 0, 100_000)
    const yearDays = integer(p.year_days ?? 365, 'year_days', 1, 366)
    const interest = roundHalfUp(principal * rate.num * BigInt(days), rate.den * BigInt(yearDays))
    return { total_yuan: value(principal + interest), interest_yuan: value(interest), source_key: 'arithmetic', breakdown: [{ expression: `本金×年利率×${days}/${yearDays}`, amount_yuan: value(interest) }] }
  },
  'lawyer.quote_scenarios'(p) {
    const amount = money(p.amount_yuan,'amount_yuan')
    const bands = p.bands
    const source = requiredSource(p,'rate')
    if (!Array.isArray(bands) || bands.length !== 8) throw calcError('bands 必须提供八档，首档为固定金额，末档不封顶')
    const minimum = money(bands[0]?.fixed_yuan,'fixed_yuan')
    const steps = []
    let last = 0n, fixed = 0n
    for (const [i, band] of bands.entries()) {
      const upper = i===7 && band?.up_to_yuan===null ? null : money(band?.up_to_yuan,'up_to_yuan')
      if (upper!==null && upper<=last || i===7 && upper!==null) throw calcError('bands 上限须严格递增，最后一档上限为 null')
      const rate = i ? percent(band?.rate_percent,'rate_percent') : null
      if (i===1 && last*rate.num > minimum*rate.den) throw calcError('第二档在首档边界高于最低报价，不能连续衔接')
      if (amount>last) {
        const capped = upper===null || amount<upper ? amount : upper
        const fee = i===0 ? minimum : times(i===1 ? capped : capped-last,rate)
        const old = fixed
        fixed = i===1 ? (fee>minimum ? fee : minimum) : fixed+fee
        steps.push({segment_yuan:value(capped-last),amount_yuan:value(fixed-old),
          expression:i===0?'首档固定报价':i===1?'累计金额 × '+band.rate_percent+'%，抵扣已计首档，最低增量为零':'本档增量 × '+band.rate_percent+'%'})
      }
      last = upper
    }
    const options = { simple:['30','90','7'], normal:['40','60','10'], hard:['50','20','15'] }
    if (typeof p.difficulty!=='string' || !Object.hasOwn(options,p.difficulty)) throw calcError('difficulty 须选 simple、normal 或 hard')
    const [base,expected,risk] = options[p.difficulty]
    const rates = p.difficulty_rates ?? {}
    if (typeof rates!=='object' || Array.isArray(rates)) throw calcError('difficulty_rates 应为比例对象')
    const applied = {base_percent:rates.base_percent ?? base,
      expected_recovery_percent:p.expected_recovery_percent ?? expected,risk_percent:rates.risk_percent ?? risk}
    const multiple = p.target_multiple ?? '1.8'
    const target = times(fixed,decimal(multiple,'target_multiple'))
    const deposit = times(target,percent(applied.base_percent,'base_percent'))
    const recovery = times(amount,percent(applied.expected_recovery_percent,'expected_recovery_percent'))
    const reward = times(recovery,percent(applied.risk_percent,'risk_percent'))
    const total = deposit+reward
    return {fixed_yuan:value(fixed),base_fee_yuan:value(deposit),target_yuan:value(target),
      expected_recovery_yuan:value(recovery),risk_reward_yuan:value(reward),total_yuan:value(total),
      difficulty:p.difficulty,applied_rates:applied,steps,rate_source:source,
      breakdown:[['固定报价','按八档计费',fixed],['目标','固定报价 × '+multiple,target],
        ['基础费','目标 × '+applied.base_percent+'%',deposit],['预期回款','标的 × '+applied.expected_recovery_percent+'%',recovery],
        ['风险报酬','预期回款 × '+applied.risk_percent+'%',reward],['实际情景合计','基础费 + 风险报酬',total]]
        .map(([label,expression,cents])=>({label,expression,amount_yuan:value(cents)})),
      legal_status:'UNKNOWN', notes:['报价情景，依据：'+source+'。目标与合计分别列示。风险代理限制和收费约定需另核。']}
  },
  'court_fee.divorce'(p) {
    const base = money(p.base_fee_yuan,'base_fee_yuan')
    const baseSource = requiredSource(p,'base_fee'), rule = requiredSource(p,'rule')
    const amount = money(p.property_division_amount_yuan ?? '0','property_division_amount_yuan')
    if (!Array.isArray(p.brackets) || !p.brackets.length) throw calcError('brackets 须提供核定起征额与超额费率')
    let lower = 0n
    for (const [i,b] of p.brackets.entries()) {
      if (i===0 && percent(b?.rate_percent,'首档费率').num!==0n) throw calcError('首档须明确免增收区间')
      percent(b?.rate_percent,'rate_percent')
      if (b.up_to_yuan===null && i===p.brackets.length-1) break
      const next = money(b.up_to_yuan,'up_to_yuan')
      if (next<=lower) throw calcError('brackets 上限须严格递增')
      lower = next
    }
    const excess = calculators['lawyer.quote']({amount_yuan:value(amount),bands:p.brackets,rate_source:rule})
    return {source_key:'court_fee',base_fee_yuan:value(base),excess_yuan:excess.total_yuan,
      total_yuan:value(base+money(excess.total_yuan,'excess')),legal_status:'UNKNOWN',status:'trial',
      breakdown:[{label:'核定基数',amount_yuan:value(base),source:baseSource},...excess.breakdown.map(row=>({...row,source:rule}))],
      notes:['仅按所给基数和区间试算，费种、地区和适用版本须核实。',baseSource,rule]}
  },
  'regular_rate_overtime'(p) {
    const source = requiredSource(p,'multiplier')
    if (typeof p.currency!=='string' || !/^[A-Z]{3}$/.test(p.currency)) throw calcError('currency 须填三位大写币种')
    if (!['paid','unpaid'].includes(p.paid_posture)) throw calcError('paid_posture 须明确 paid 或 unpaid')
    const components = p.hourly_nonexcluded
    if (!Array.isArray(components) || !components.length || !Array.isArray(p.bonuses))
      throw calcError('须明示 hourly_nonexcluded 与奖金 bonuses，无奖金填 []')
    const units = (s,key)=>{
      if (!/^\d+(?:\.\d{1,8})?$/.test(String(s))) throw calcError(key+' 须给非负小时数')
      const n = decimal(s,key)
      return n.num*100000000n/n.den
    }
    let hours = 0n, pay = 0n
    for (const component of components) {
      if (typeof component?.category!=='string' || !component.category.trim()) throw calcError('category 工资成分类别缺失')
      const h = units(component.hours,'hours')
      if (!h) throw calcError('工时段小时数须大于零')
      hours += h
      pay += h*money(component.component_yuan,'component_yuan')
    }
    for (const bonus of p.bonuses) {
      if (!['included','excluded'].includes(bonus?.category)) throw calcError('bonus.category 须明确 included 或 excluded')
      const amount = money(bonus.amount_yuan,'bonus.amount_yuan')
      if (bonus.category==='included') pay += 100000000n*amount
    }
    const overtime = units(p.ot_hours,'ot_hours')
    if (overtime>hours) throw calcError('ot_hours 不得超过总工时')
    const multiple = percentToRational(p.premium_multiplier_percent,'premium_multiplier_percent')
    if (multiple.num<multiple.den) throw calcError('须提供含正常工资的全额倍率，至少 100%')
    const factor = multiple.num-(p.paid_posture==='paid'?multiple.den:0n)
    const total = roundHalfUp(pay*overtime*factor,hours*100000000n*multiple.den)
    return {currency:p.currency,total_yuan:value(total),regular_rate:value(roundHalfUp(pay,hours)),
      legal_status:'UNKNOWN',status:'trial',multiplier_source:source,
      breakdown:[{label:'正常时薪',expression:'（各时薪 × 对应工时之和 + 计入奖金）÷ 总实际工时',amount_yuan:value(roundHalfUp(pay,hours))},
        {label:'加班差额',expression:'未舍入时薪 × '+p.ot_hours+' × '+factor+'/'+multiple.den,amount_yuan:value(total)}],
      notes:['金额均以 '+p.currency+' 计，未换汇。工时按不重叠期间填写，排除项不计入分子。时薪仅展示到分，差额使用未舍入值。','倍数依据：'+source+'。法律适用及追溯期须另核。']}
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
      previous = ceiling
      if (amount <= ceiling) break
    }
    if (previous < amount) throw calcError('收费档位未覆盖全部标的额，拒绝漏算')
    const uplift = percentToRational(p.uplift_percent ?? '0', 'uplift_percent')
    const final = times(total, { num: uplift.den + uplift.num, den: uplift.den })
    return { total_yuan: value(final), before_uplift_yuan: value(total), breakdown, source_key: 'arithmetic', notes: ['此为所给分段报价方案算术，不认定属地现行收费标准或约定效力。'] }
  },
  'sentence.term'(p) {
    const start = date(p.start_date, 'start_date')
    const months = integer(p.months ?? 0, 'months', 0, 1200), days = integer(p.days ?? 0, 'days', 0, 36_500)
    const credit = integer(p.credit_days ?? 0, 'credit_days', 0, 36_500)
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
    const quoted = lookupRate({ date: date(p.contract_date, 'contract_date'), era: 'LPR', tenor: '1y' }, rates)
    const rate = decimal(quoted.rate_percent, 'LPR')
    const four = { num: rate.num * 4n, den: rate.den }
    const maximum = fractionToDecimalString(four, 8) ?? fractionToRoundedString(four, 8)
    const principal = money(p.principal_yuan, 'principal_yuan'), days = integer(p.days, 'days', 0, 100_000)
    const interest = roundHalfUp(principal * four.num * BigInt(days), four.den * 100n * 365n)
    return { annual_rate_percent: maximum, interest_yuan: value(interest), total_yuan: value(principal + interest), rate_reference: quoted,
      source_key: 'arithmetic', notes: ['合同日一年期LPR×4的逐笔算术试算；不认定借贷性质、新旧法衔接或司法保护上限是否适用。'] }
  },
  'interest.reference'(p, rates) {
    const start = date(p.start_date, 'start_date'), end = date(p.end_date, 'end_date')
    if (end <= start) throw calcError('end_date 必须晚于 start_date（计息区间含首不含尾）')
    const principal = money(p.principal_yuan, 'principal_yuan'), era = p.era ?? 'LPR'
    lookupRate({ era, date: start, tenor: p.tenor }, rates); lookupRate({ era, date: end, tenor: p.tenor }, rates)
    const points = [start, ...rates.filter((row) => row.era === era && rateDate(row) > start && rateDate(row) < end).map(rateDate), end].sort()
    const intervals = []
    for (let index = 1; index < points.length; index++) {
      const quoted = lookupRate({ era, date: points[index - 1], tenor: p.tenor }, rates)
      const days = (dateMs(points[index], 'end') - dateMs(points[index - 1], 'start')) / 86_400_000
      const rate = percentToRational(quoted.rate_percent, 'rate')
      const prior = intervals.at(-1)
      if (prior && prior.rate.num * rate.den === rate.num * prior.rate.den) {
        prior.end_date = points[index]; prior.days += days; prior.rate_references.push(quoted)
      } else intervals.push({ start_date: points[index - 1], end_date: points[index], days, rate_percent: quoted.rate_percent, rate, rate_references: [quoted] })
    }
    let total = 0n
    const breakdown = intervals.map(({ rate, ...row }) => {
      const interest = roundHalfUp(principal * rate.num * BigInt(row.days), rate.den * 365n)
      total += interest; return { ...row, interest_yuan: value(interest) }
    })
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
