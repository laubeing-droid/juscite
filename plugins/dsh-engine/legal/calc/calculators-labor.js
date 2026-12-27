/** Labor, work-injury, personal-injury, and traffic calculators. */
import { calcError, parseYuanToCents, centsToYuanString as value, roundHalfUp, percentToRational, parseDateStrict, isoOf, fractionToDecimalString, fractionToRoundedString } from './arithmetic.js'

export const money = (v, label) => { const cents = parseYuanToCents(v, label); if (cents < 0n) throw calcError(`${label} 必须非负`); return cents }
export const integer = (v, label, min = 0, max = 100_000) => { if (!Number.isSafeInteger(v) || v < min || v > max) throw calcError(`${label} 必须为 ${min} 至 ${max} 的整数`); return v }
export const decimal = (v, label) => { const rate = percentToRational(v, label); return { num: rate.num * 100n, den: rate.den } }
export const percent = (v, label) => { const rate = percentToRational(v, label); if (rate.num > rate.den) throw calcError(`${label} 不得超过100%`); return rate }
export const times = (cents, ...fractions) => roundHalfUp(fractions.reduce((v, r) => v * r.num, cents), fractions.reduce((v, r) => v * r.den, 1n))
export const requiredSource = (params, name) => { if (typeof params[`${name}_source`] !== 'string' || !params[`${name}_source`].trim()) throw calcError(`${name}_source 必填：地区/统计数值须具名来源`); return params[`${name}_source`] }
export const date = (input, label) => isoOf(parseDateStrict(input, label))
export const dateMs = (input, label) => Date.parse(`${date(input, label)}T00:00:00Z`)

export const laborCalculators = {
  'labor.double_wage'(p) {
    const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), months = integer(p.full_months, 'full_months', 0, 11)
    const actual = integer(p.partial_workdays ?? 0, 'partial_workdays', 0, 31), workdays = integer(p.month_workdays ?? 1, 'month_workdays', 1, 31)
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
    const computed = times(wage, percent(p.compensation_percent ?? '30', 'compensation_percent'))
    const monthly = computed < minimum ? minimum : computed, months = integer(p.months, 'months', 1, 24)
    return { total_yuan: value(monthly * BigInt(months)), monthly_yuan: value(monthly), source_key: 'non_compete',
      breakdown: [{ label: '月补偿', expression: `max(月工资×${p.compensation_percent ?? '30'}%, 最低工资)`, amount_yuan: value(monthly) }],
      notes: ['30%为具名参考口径，不自动认定协议效力或补偿约定是否应替代该参考值。'] }
  },
  'labor.overtime_parameters'(p) {
    const wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan')
    const paid = decimal(p.monthly_paid_days ?? '21.75', 'monthly_paid_days'), daily = decimal(p.daily_hours ?? '8', 'daily_hours')
    if (!paid.num || !daily.num) throw calcError('计薪天数及日工时须大于零')
    const breakdown = [['weekday', '150'], ['rest', '200'], ['holiday', '300']].map(([key, multiplier]) => {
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
    const years = integer(p.cumulative_years, 'cumulative_years', 0, 100), annual = years < 1 ? 0 : years < 10 ? 5 : years < 20 ? 10 : 15
    const mode = p.mode ?? 'full'
    if (!['full', 'new', 'termination'].includes(mode)) throw calcError('mode 只允许 full/new/termination')
    let calendarDays = 365
    if (mode !== 'full') {
      const day = date(p.date, 'date'), year = day.slice(0, 4)
      const unitStart = p.unit_start_date === undefined ? `${year}-01-01` : date(p.unit_start_date, 'unit_start_date')
      if (unitStart > day || unitStart < `${year}-01-01`) throw calcError('unit_start_date 必须在当年年初至离职日之间')
      calendarDays = mode === 'new' ? (dateMs(`${year}-12-31`, '年末') - dateMs(day, 'date')) / 86_400_000 + 1 : (dateMs(day, 'date') - dateMs(unitStart, 'unit_start_date')) / 86_400_000 + 1
    }
    const entitlement = Math.floor(calendarDays * annual / 365), taken = integer(p.taken_days ?? 0, 'taken_days', 0, 366), remaining = Math.max(0, entitlement - taken)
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
    const grade = integer(p.grade, 'grade', 1, 10), wage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), average = money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan')
    const lower = times(average, { num: 3n, den: 5n }), upper = average * 3n, base = wage < lower ? lower : wage > upper ? upper : wage
    const months = [27, 25, 23, 21, 18, 16, 13, 11, 9, 7][grade - 1], ratios = [90, 85, 80, 75, 70, 60]
    const output = { grade, wage_base_yuan: value(base), months, total_yuan: value(base * BigInt(months)), source_key: 'work_injury',
      breakdown: [{ label: '一次性伤残补助金', expression: `${months}个月×本人工资基数`, amount_yuan: value(base * BigInt(months)) }],
      notes: ['工资基数按统筹地区社平60%至300%夹取；伤残津贴与地方补助适用条件另行确认，不能把试算数额当作已成立请求权。'] }
    if (grade <= 6) {
      requiredSource(p, 'minimum_wage_yuan')
      const minimum = money(p.minimum_wage_yuan, 'minimum_wage_yuan'), allowance = times(base, { num: BigInt(ratios[grade - 1]), den: 100n })
      output.monthly_allowance_trial_yuan = value(allowance < minimum ? minimum : allowance)
    }
    if (p.local_medical_months !== undefined || p.local_employment_months !== undefined) {
      if (!String(p.regional_policy_source ?? '').trim()) throw calcError('regional_policy_source 必填，地方补助月数不内置')
      const localBase = money(p.local_base_yuan, 'local_base_yuan')
      output.local_medical_trial_yuan = value(localBase * BigInt(integer(p.local_medical_months ?? 0, 'local_medical_months', 0, 200)))
      output.local_employment_trial_yuan = value(times(localBase * BigInt(integer(p.local_employment_months ?? 0, 'local_employment_months', 0, 200)), percent(p.retirement_discount_percent ?? '100', 'retirement_discount_percent')))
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
    const average = money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan'), funeral = average * 6n, lump = money(p.national_income_yuan, 'national_income_yuan') * 20n
    const rawWage = money(p.monthly_wage_yuan, 'monthly_wage_yuan'), lower = times(average, { num: 3n, den: 5n }), upper = average * 3n
    const wage = rawWage < lower ? lower : rawWage > upper ? upper : rawWage
    const dependents = p.dependents ?? []
    if (!Array.isArray(dependents)) throw calcError('dependents 必须为数组')
    const pensions = dependents.map((dependent) => {
      if (!['spouse', 'other'].includes(dependent.relation)) throw calcError('供养亲属 relation 只允许 spouse/other')
      const pct = (dependent.relation === 'spouse' ? 40 : 30) + (dependent.orphan_or_solitary === true ? 10 : 0)
      return { relation: dependent.relation, percent: pct, monthly_yuan: value(times(wage, { num: BigInt(pct), den: 100n })) }
    })
    const pensionSum = pensions.reduce((sum, row) => sum + money(row.monthly_yuan, 'pension'), 0n)
    return { total_yuan: value(funeral + lump), funeral_yuan: value(funeral), lump_sum_yuan: value(lump), dependents: pensions,
      wage_base_yuan: value(wage), pension_uncapped_monthly_yuan: value(pensionSum), pension_maximum_monthly_yuan: value(wage), pension_allocation_required: pensionSum > wage,
      source_key: 'work_injury', notes: ['总额只含丧葬补助与一次性工亡补助；亲属资格由调用方确认。抚恤金合计超过生前工资时须依法分配，本工具不擅自分摊。'] }
  },
  'personal_injury.compensation'(p) {
    requiredSource(p, 'annual_income_yuan')
    const age = integer(p.age, 'age', 0, 130), years = age <= 60 ? 20 : age >= 75 ? 5 : 80 - age
    const ratio = percent(p.death === true ? '100' : p.disability_percent ?? '100', 'disability_percent')
    const compensation = times(money(p.annual_income_yuan, 'annual_income_yuan') * BigInt(years), ratio)
    const costs = ['medical_yuan', 'lost_income_yuan', 'nursing_yuan', 'food_yuan', 'transport_yuan', 'nutrition_yuan', 'accommodation_yuan', 'assistive_devices_yuan', 'rehabilitation_yuan', 'mental_yuan'].map((key) => ({ key, cents: money(p[key] ?? '0', key) }))
    let funeral = 0n, dependency = 0n
    if (p.death === true) { requiredSource(p, 'regional_avg_wage_yuan'); funeral = money(p.regional_avg_wage_yuan, 'regional_avg_wage_yuan') * 6n }
    if (p.dependents !== undefined) {
      requiredSource(p, 'annual_living_expense_yuan')
      if (!Array.isArray(p.dependents)) throw calcError('dependents 必须为数组')
      const standard = money(p.annual_living_expense_yuan, 'annual_living_expense_yuan')
      const dependencies = p.dependents.map((entry) => {
        const a = integer(entry.age, 'dependent.age', 0, 130)
        return { years: a < 18 ? 18 - a : a <= 60 ? 20 : a >= 75 ? 5 : 80 - a, providers: integer(entry.providers, 'dependent.providers', 1, 100) }
      })
      for (let year = 0; year < Math.max(0, ...dependencies.map((e) => e.years)); year++) {
        let num = 0n, den = 1n
        for (const entry of dependencies.filter((e) => e.years > year)) { num = num * BigInt(entry.providers) + den; den *= BigInt(entry.providers) }
        num *= ratio.num; den *= ratio.den
        dependency += times(standard, num > den ? { num: 1n, den: 1n } : { num, den })
      }
    }
    return { total_yuan: value(compensation + costs.reduce((sum, row) => sum + row.cents, 0n) + funeral + dependency), compensation_yuan: value(compensation), compensation_years: years,
      funeral_yuan: value(funeral), dependent_living_expenses_yuan: value(dependency), source_key: 'personal_injury',
      breakdown: [{ label: '残疾/死亡赔偿金', expression: `年收入标准×${years}年×调用方系数`, amount_yuan: value(compensation) }, ...costs.map((row) => ({ label: row.key, amount_yuan: value(row.cents) }))],
      notes: ['多处伤残附加指数、被扶养人资格、责任比例及精神损害金额均不自动判定；统计标准须具名。被扶养人生活费按逐年供养份额并设置年度标准上限。'] }
  },
  'traffic.allocate'(p) {
    if (typeof p.at_fault !== 'boolean') throw calcError('at_fault 必须由调用方明确提供')
    if (date(p.accident_date, 'accident_date') < '2020-09-19') throw calcError('当前内置责任限额只覆盖2020-09-19起事故，旧事故须核旧规则，拒绝套用新限额')
    const share = percent(p.responsibility_percent, 'responsibility_percent'), limits = p.at_fault ? [180_000n, 18_000n, 2_000n] : [18_000n, 1_800n, 100n]
    const breakdown = ['death_disability_yuan', 'medical_yuan', 'property_yuan'].map((key, index) => {
      const loss = money(p[key] ?? '0', key), limit = limits[index] * 100n
      const compulsory = loss < limit ? loss : limit, excess = times(loss - compulsory, share)
      return { category: key, loss_yuan: value(loss), compulsory_yuan: value(compulsory), excess_by_responsibility_yuan: value(excess), total_yuan: value(compulsory + excess) }
    })
    return { total_yuan: value(breakdown.reduce((sum, row) => sum + money(row.total_yuan, 'category'), 0n)), breakdown, source_key: 'traffic', notes: ['交强险限额内不乘责任比例；超额部分才按所给比例计算，商业险承保责任与免责另核。项目分类由调用方确认。'] }
  },
}
