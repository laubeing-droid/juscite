/** #160 rule channel on the existing schedule deadline face; no preset registry. */
const DAY = 86_400_000
export const PERIOD_LAW_REF = Object.freeze({
  statute: '中华人民共和国民事诉讼法（2023年修正）', article: '第八十五条第二、三款',
  url: 'https://fgw.sh.gov.cn/cmsres/17/174d01343ec64661906c55c08be28728/f02d970d965e35aa2e6788546f5b1373.pdf#page=18',
  checked_on: '2026-12-04', scope: '起算和届满顺延通则；具体规则与起算事实由调用方确认',
})
const invalid = (message) => Object.assign(new Error(message), { code: 'invalid_request', status: 400 })
const iso = (date) => date.toISOString().slice(0, 10)
function dateOf(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(`${label} 必须是 YYYY-MM-DD 日期字符串`)
  const result = new Date(`${value}T00:00:00Z`)
  if (!Number.isFinite(result.getTime()) || iso(result) !== value) throw invalid(`${label} 不是真实日历日`)
  return result
}
function datesOf(value, label) {
  if (value === undefined) return new Set()
  if (!Array.isArray(value)) throw invalid(`${label} 必须是日期字符串数组`)
  for (const date of value) dateOf(date, `${label} 成员`)
  return new Set(value)
}

export function computeGenericRule(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('期限请求必须是对象')
  const rule = input.rule
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw invalid('缺少完整期限规则 rule 对象')
  const start = dateOf(input.start, 'start')
  if (!['day', 'work_day'].includes(rule.unit)) throw invalid('rule.unit 只允许 day/work_day')
  if (!['next', 'same'].includes(rule.from)) throw invalid('rule.from 只允许 next/same')
  if (!Number.isSafeInteger(rule.n) || rule.n < 1 || rule.n > 100_000) throw invalid('rule.n 必须是 1 至 100000 的整数')
  if (rule.skip !== undefined && typeof rule.skip !== 'boolean') throw invalid('rule.skip 必须是布尔值（是否顺延期满日）')
  const holidays = datesOf(input.holidays, 'holidays')
  const makeup = datesOf(input.makeup, 'makeup')
  const isWork = (date) => makeup.has(iso(date)) || (!holidays.has(iso(date)) && date.getUTCDay() !== 0 && date.getUTCDay() !== 6)
  const lawRef = [PERIOD_LAW_REF.statute, PERIOD_LAW_REF.article].join(' ')
  const trace = [`起算：${input.start} ${rule.from === 'next' ? '次日开始计入' : '当日开始计入（调用方指定）'}；依据：${rule.law || lawRef}`]
  let due = new Date(start)
  if (rule.unit === 'day') due = new Date(start.getTime() + (rule.n - (rule.from === 'same' ? 1 : 0)) * DAY)
  else {
    if (rule.from === 'next') due = new Date(due.getTime() + DAY)
    let remaining = rule.n
    while (remaining) {
      if (isWork(due)) remaining--
      if (remaining) due = new Date(due.getTime() + DAY)
    }
  }
  const unshifted = iso(due)
  trace.push(`计数：${rule.n} ${rule.unit === 'day' ? '个自然日' : '个工作日'}，初算 ${unshifted}；依据：调用方规则 ${rule.name || '未命名'}${rule.law ? `（${rule.law}）` : ''}`)
  if (rule.skip !== false) {
    // A finite supplied holiday set plus weekly workdays guarantees termination.
    while (!isWork(due)) due = new Date(due.getTime() + DAY)
  }
  const shifted = iso(due) !== unshifted
  if (shifted) trace.push(`顺延：${unshifted} 非工作日，连续休假合并顺延至 ${iso(due)}；依据：${lawRef}，调休补班日按工作日处理（调用方日历）`)
  else trace.push(`届满：${iso(due)}${rule.skip === false ? '，调用方明确不顺延' : '，无需顺延'}；依据：${rule.skip === false ? '调用方规则 skip=false' : lawRef}`)
  return { due: iso(due), due_date: iso(due), unshifted, trace, lawRef, ruleName: String(rule.name || '调用方自定义期间'), shifted,
    engine: 'juscite.schedule-links.generic/1', source: PERIOD_LAW_REF,
    basis: { legalApplicabilityVerified: false, rule_source: String(rule.law || ''), calendar_source: 'caller',
      count_unit: rule.unit, start_mode: rule.from, note: '执行已提供规则的确定性日期运算；未判断该规则是否适用于具体案件。' } }
}
