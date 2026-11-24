/**
 * Juscite calc — Host half（#113 calc 计算插件建包）。
 *
 * 「算钱/算期」功能点的模型工具面（跨业务域汇集，插件整合矩阵 v3 calc 行）。
 * **本体不在本包**：计算规则本体 = Q03 九族十件计算器（runtime
 * `juscite.legal.calc` 模块，存量不动）与 JC 规则包经桥（juris-calculus，
 * `juscite.mcp.jc`）；#104 移交底稿就绪后 JC 侧流程入包——本包只做工具面
 * （速查查询 / 对拍 runner / 换算），零 HTTP 面（inject 仅 tools）。
 *
 * 三工具（全部 ctx.tools.register → EXACT-NAME → tool-allowlist → 审批门
 * 既有链；缺省 policy=on-request 过 I-3）：
 *
 *   formula_lookup  公式速查——闭集公式/期限/费用条目簿（每条带法条锚与
 *                    口径性质标注 + 指回本体计算器的 q03_method 指针）。
 *                    法条锚已逐字核验的条目标「法源仓逐字核验」；沿承 Q03
 *                    SOURCES 转述口径的条目标「转述口径（Q03 同源）」；
 *                    利率数值不内置（#104 底稿就绪前=UNKNOWN fail-closed）。
 *   calc_crosscheck 对拍 runner——对拍基准用例（inputs+expected）过本包
 *                    确定性算术核（BigInt 整型分，零浮点）逐例比对出
 *                    pass/fail 判决；规则闭集 target 五件（补偿/加班/利息/
 *                    加天数/加月数）。#104 对拍基准底稿（≥20 条）就绪后
 *                    经本 runner 逐例复验。
 *   calc_convert    换算——利率年/月/日比例换算（精确分数+定点串）与
 *                    金额元/分/万/亿单位换算（BigInt，零浮点）。
 *
 * Decimal 铁律（工作区 LegalTech 约束）：金额一律整型分（BigInt），输入
 * 输出均为元字符串（两位小数）；比率用分数（num/den）传递；单次舍入
 * 四舍五入到分；同一输入两次调用逐字节同产出（无时间戳/随机数/时钟）。
 *
 * 诚实边界：本包不代判（是否构成违法解除/违约金酌减/起算日确定等属法律
 * 判断，条目 notes 具名不代判，与 Q03 同纪律）；日期核全部纯日历算术，
 * 节假日顺延需法定节假日历（#99 管家底座范围，本包不内置，条目具名）。
 *
 * @module @juscite/dsh-calc
 */

import { defineTool } from '@deepseek-ai/dsh-tools'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-calc'

/** The tool registry is the only service this row needs (无 HTTP 面). */
export const inject = ['tools']

/** Build an Error carrying the HTTP status the route wrapper should answer with. */
function calcError(message, status = 400) {
  const error = new Error(message)
  error.calcStatus = status
  return error
}

/* --------------------------------------------------------------- 数值核 ---- */
// Decimal 铁律：金额=整型分（BigInt）；比率=分数（num/den）；单次舍入到分。

const YUAN_RE = /^-?\d+(\.\d{1,2})?$/

/** 元字符串 → 整型分 BigInt（拒绝浮点；两位小数域）。 */
function parseYuanToCents(value, label) {
  const raw = String(value ?? '').trim().replace(/[,_\s￥¥元]/g, '')
  if (!YUAN_RE.test(raw)) throw calcError(`${label}格式非法：${String(value)}（元字符串，最多两位小数，零浮点）`)
  const negative = raw.startsWith('-')
  const body = negative ? raw.slice(1) : raw
  const [intPart, decPart = ''] = body.split('.')
  const cents = BigInt(intPart) * 100n + BigInt((decPart + '00').slice(0, 2))
  return negative ? -cents : cents
}

/** 整型分 BigInt → 元字符串（恒两位小数）。 */
function centsToYuanString(cents) {
  const negative = cents < 0n
  const abs = negative ? -cents : cents
  const yuan = abs / 100n
  const fen = abs % 100n
  return `${negative ? '-' : ''}${yuan}.${fen.toString().padStart(2, '0')}`
}

/** 非负 BigInt 除法单次四舍五入（半进；仅非负域使用）。 */
function roundHalfUp(num, den) {
  return (num * 2n + den) / (den * 2n)
}

/** 百分比字符串（十进制串，如 3.85 = 3.85%）→ 真实比率分数 { num, den }
 * （除以 100 归一，与 Q03 percentToRational 同语义；零浮点；小数位 ≤8）。 */
function percentToRational(value, label) {
  const raw = String(value ?? '').trim().replace(/%\s*$/, '')
  if (!/^\d+(\.\d+)?$/.test(raw)) throw calcError(`${label}格式非法：${String(value)}（十进制百分比串，如 3.85）`)
  const [intPart, decPart = ''] = raw.split('.')
  if (decPart.length > 8) throw calcError(`${label}小数位超界（>8 位）：${raw}`)
  const num = BigInt(intPart + decPart)
  const den = (10n ** BigInt(decPart.length)) * 100n
  return reduce({ num, den })
}

/** 最大公约数（非负）。 */
function gcd(a, b) {
  while (b !== 0n) { const t = a % b; a = b; b = t }
  return a
}

/** 分数约分到最简。 */
function reduce({ num, den }) {
  const sign = den < 0n ? -1n : 1n
  const n = num * sign
  const d = den * sign
  const g = gcd(n < 0n ? -n : n, d) || 1n
  return { num: n / g, den: d / g }
}

/** 分数 → 定点十进制串（places 位以内精确；不能精确表示返回 null）。 */
function fractionToDecimalString({ num, den }, places) {
  const negative = num < 0n
  const n = negative ? -num : num
  const scale = 10n ** BigInt(places)
  const scaled = n * scale
  const q = scaled / den
  if (q * den !== scaled) return null // 不能在 places 位内精确表示
  const intPart = q / scale
  const frac = (q % scale).toString().padStart(places, '0').replace(/0+$/, '')
  const body = frac === '' ? String(intPart) : `${intPart}.${frac}`
  return negative ? `-${body}` : body
}

/** 分数 → 定点十进制串（places 位，四舍五入；必出串）。 */
function fractionToRoundedString({ num, den }, places) {
  const negative = num < 0n
  const n = negative ? -num : num
  const scale = 10n ** BigInt(places)
  const q = (n * scale * 2n + den) / (den * 2n) // 非负半进
  const intPart = q / scale
  const frac = (q % scale).toString().padStart(places, '0')
  const body = `${intPart}.${frac}`
  return negative ? `-${body}` : body
}

/* --------------------------------------------------------------- 日历核 ---- */
// 纯日历算术（UTC，无时钟无时区）；期间规则条目在 formula_lookup，本包核
// 只做日历加法——起算日调整（民法典 201 当日不计入）由调用方按规则先行。

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** 'YYYY-MM-DD' → { y, m, d }（严格真实日历，非法具名 400）。 */
function parseDateStrict(value, label) {
  const match = DATE_RE.exec(String(value ?? '').trim())
  if (match === null) throw calcError(`${label}格式非法：${String(value)}（应为 YYYY-MM-DD）`)
  const y = Number(match[1]); const m = Number(match[2]); const d = Number(match[3])
  const roundtrip = new Date(Date.UTC(y, m - 1, d))
  if (roundtrip.getUTCFullYear() !== y || roundtrip.getUTCMonth() !== m - 1 || roundtrip.getUTCDate() !== d) {
    throw calcError(`${label}不是真实日历日：${String(value)}`)
  }
  return { y, m, d }
}

/** 日历日 → 'YYYY-MM-DD'。 */
function isoOf({ y, m, d }) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** 起算日 + days 天 → 届满日（纯日历加法）。 */
function addDays(date, days) {
  const { y, m, d } = parseDateStrict(date, 'start_date')
  const due = new Date(Date.UTC(y, m - 1, d + Number(days)))
  return isoOf({ y: due.getUTCFullYear(), m: due.getUTCMonth() + 1, d: due.getUTCDate() })
}

/** 起算日 + months 月 → 届满日（到期月对应日；无对应日=月末日，民法典 202 口径）。 */
function addMonths(date, months) {
  const { y, m, d } = parseDateStrict(date, 'start_date')
  const total = (y * 12 + (m - 1)) + Number(months)
  const ny = Math.floor(total / 12)
  const nm = total % 12
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return isoOf({ y: ny, m: nm + 1, d: Math.min(d, lastDay) })
}

/** 服务期折算：入职→解除整月差（日敏感；解除日早于入职日具名 400）。
 * 折算口径与 Q03 labor.severance 同式：整年数 + 余月数（0-11）。 */
function servicePeriod(hire, end) {
  const h = parseDateStrict(hire, 'hire_date')
  const e = parseDateStrict(end, 'end_date')
  const days = (Date.UTC(e.y, e.m - 1, e.d) - Date.UTC(h.y, h.m - 1, h.d)) / 86_400_000
  if (days < 0) throw calcError('解除日早于入职日（hire_date/end_date 倒置）')
  let months = (e.y - h.y) * 12 + (e.m - h.m)
  if (e.d < h.d) months -= 1
  months = Math.max(months, 0)
  return { full: Math.floor(months / 12), rem: months % 12 }
}

/* ------------------------------------------------------------- 公式条目簿 -- */
//
// 闭集速查条目（id 稳定可对表）。锚性质两档：
//   法源仓逐字核验（2026-11-24）= 本建包日对 legal-cn-core-codices corpus
//     有效版本逐字检索核对条号与规则文字；
//   转述口径（Q03 同源）= 沿承 runtime juscite.legal.calc SOURCES 的既有
//     转述口径与其自身核验注记（本包未另做逐字核验，如实标注）。
// 利率数值不内置：LPR/基准利率数值库 = #104 移交底稿（JC 侧流程）就绪后
// 进包——数值缺位=UNKNOWN fail-closed，利息类条目一律「利率由调用方提供
// 并注明来源（rate_source）」。

const CATEGORY_LABELS = ['补偿赔偿', '加班工资', '利息', '期限时效', '诉讼费用', '收费与大写']

const FORMULAS = [
  {
    id: 'labor.severance.n',
    category: '补偿赔偿',
    title: '经济补偿 N（每满一年一个月工资）',
    formula: 'N = 月工资 × 计发年限（每满一年 1 个月；六个月以上不满一年按一年；不满六个月半个月）；月工资=解除/终止前 12 个月平均工资',
    keywords: ['经济补偿', 'n', '解除', '终止', '补偿金', '年限'],
    anchors: [
      { source: '《劳动合同法》（2012 修正，现行有效）第 47 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['hire_date', 'end_date', 'monthly_wage_yuan', 'avg_wage_yuan（可选，三倍封顶判断）'],
    calc: { runner_target: 'labor.severance_n', q03_method: 'labor.severance', note: '三倍社平封顶+12 年年限封顶判断在 Q03 本体（avg_wage_yuan 参数）；本包 runner 核只做年限折算算术。' },
  },
  {
    id: 'labor.severance.2n',
    category: '补偿赔偿',
    title: '违法解除/终止赔偿金 2N',
    formula: '赔偿金 = 第 47 条经济补偿标准 × 2',
    keywords: ['2n', '违法解除', '赔偿金', '二倍'],
    anchors: [
      { source: '《劳动合同法》（2012 修正，现行有效）第 87 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['hire_date', 'end_date', 'monthly_wage_yuan', 'multiple="2n"'],
    calc: { q03_method: 'labor.severance', note: '是否构成违法解除属法律判断，工具不代判（Q03 同纪律）。' },
  },
  {
    id: 'labor.severance.n_plus_1',
    category: '补偿赔偿',
    title: '代通知金（+1，额外支付一个月工资）',
    formula: 'N+1：+1 = 一个月工资（替代提前 30 日书面通知）',
    keywords: ['n+1', '代通知金', '提前三十日', '额外支付'],
    anchors: [
      { source: '《劳动合同法》（2012 修正，现行有效）第 40 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['monthly_wage_yuan', 'multiple="n+1"'],
    calc: { q03_method: 'labor.severance', note: '是否属于 40 条情形属法律判断，工具不代判。' },
  },
  {
    id: 'labor.unsigned_double',
    category: '补偿赔偿',
    title: '未签书面劳动合同二倍工资差额',
    formula: '二倍工资差额 = 月工资 × 未签月数（自用工之日起超一个月不满一年；法定最多 11 个月）',
    keywords: ['二倍工资', '未签', '书面合同', '双倍'],
    anchors: [
      { source: '《劳动合同法》（2012 修正，现行有效）第 82 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['monthly_wage_yuan', 'unsigned_months'],
    calc: { q03_method: 'labor.severance', note: '未签起止与月数口径由调用方给定；11 个月上限=Q03 同口径。' },
  },
  {
    id: 'labor.overtime',
    category: '加班工资',
    title: '加班费三档（150%/200%/300%）',
    formula: '加班费 = 月工资 ÷ 21.75 ÷ 8 × 加班小时 × 档位倍率（工作日延时 150%；休息日不能补休 200%；法定休假日 300%；21.75=(365−104)÷12）',
    keywords: ['加班', '150', '200', '300', '休息日', '法定节假日', '21.75'],
    anchors: [
      { source: '《劳动法》（2018 修正，现行有效）第 44 条', nature: '法源仓逐字核验（2026-11-24）' },
      { source: '月计薪天数 21.75=(365−104)÷12 折算口径', nature: '转述口径（Q03 legal_calc SOURCES.overtime 同源）' },
    ],
    params: ['monthly_wage_yuan', 'weekday_hours', 'rest_hours', 'holiday_hours'],
    calc: { runner_target: 'labor.overtime_tier', q03_method: 'labor.overtime', note: '休息日补休替代与加班费基数属地差异属人工核对，工具不代判。' },
  },
  {
    id: 'civil.penalty',
    category: '补偿赔偿',
    title: '违约金试算（算术暂算）',
    formula: '违约金 = 基数 × 约定比率 × 期间（按合同约定给定）；过分高于损失由法院/仲裁机构酌减',
    keywords: ['违约金', '酌减', '585', '迟延履行'],
    anchors: [
      { source: '《民法典》（2020，现行有效）第 585 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['base_yuan', 'day_rate_percent 或 total_rate_percent', 'days'],
    calc: { q03_method: 'civil.penalty', note: '过高酌减无固定比例线，法院酌定——工具不内置酌减线、不代判（Q03 同纪律）。' },
  },
  {
    id: 'interest.simple',
    category: '利息',
    title: '单利计息（365 日年化）',
    formula: '利息 = 本金 × 年利率 × 天数 ÷ 365（单利；利率数值由调用方提供并注明 rate_source）',
    keywords: ['利息', '单利', 'lpr', '利率', '本金'],
    anchors: [
      { source: '365 日年化·单利算法口径（复利/日数约定须具名政策）', nature: '转述口径（Q03 legal_calc interest.segmented 同式；数学仓附录 J J.6.5 裁决沿承）' },
    ],
    params: ['principal_yuan', 'annual_rate_percent', 'days', 'rate_source（必填）'],
    calc: { runner_target: 'interest.simple', q03_method: 'interest.segmented', note: '利率数值库（2006-2026 基准→LPR）=#104 移交底稿就绪后进包，当前 UNKNOWN 不内置（fail-closed）；LPR 四倍上限/砍头息/复利等借贷域规则=JC 完整档，不代判。' },
  },
  {
    id: 'interest.delay',
    category: '利息',
    title: '迟延履行加倍部分债务利息（日万分之一点七五）',
    formula: '加倍部分利息 = 本金 × 1.75/10000 × 天数（与生效文书确定的一般债务利息并列而非替代）',
    keywords: ['迟延履行', '加倍', '1.75', '万分之一点七五'],
    anchors: [
      { source: '《最高人民法院关于执行程序中计算迟延履行期间的债务利息适用法律若干问题的解释》（法释〔2014〕8 号）第一条', nature: '转述口径（Q03 legal_calc SOURCES.delay 同源；日万分之一点七五定值）' },
    ],
    params: ['principal_yuan', 'days'],
    calc: { q03_method: 'interest.delay', note: '起算日确定（履行期间届满次日等）属法律判断；多笔债务抵充顺序不代判。' },
  },
  {
    id: 'period.limitation.civil',
    category: '期限时效',
    title: '民事诉讼时效（三年；最长二十年）',
    formula: '诉讼时效期间 = 3 年，自权利人知道或应当知道权利受到损害以及义务人之日起计算；自权利受到损害之日起超过 20 年不予保护（特殊情况可申请延长）',
    keywords: ['诉讼时效', '三年', '二十年', '188'],
    anchors: [
      { source: '《民法典》（2020，现行有效）第 188 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: [],
    calc: { note: '起算日「知道或应当知道」的认定属法律判断，工具不代判。' },
  },
  {
    id: 'period.start_rule',
    category: '期限时效',
    title: '期间起算与届满（当日不计入；对应日/月末日）',
    formula: '按年月日计算的期间，开始的当日不计入自下一日开始计算（届满日 = 起算日 + 期间天数）；到期月的对应日为最后一日，无对应日的以月末日为最后一日',
    keywords: ['起算', '届满', '对应日', '期间', '当日不计入'],
    anchors: [
      { source: '《民法典》（2020，现行有效）第 201 条、第 202 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['start_date', 'days | months'],
    calc: { runner_target: 'period.add_days', note: 'runner 核=纯日历加法（届满=起算日+期间天数）；节假日顺延需法定节假日历（#99 管家底座范围，本包不内置）。' },
  },
  {
    id: 'period.labor_arbitration',
    category: '期限时效',
    title: '劳动仲裁申请时效（一年）',
    formula: '仲裁时效 = 1 年，自知道或应当知道权利被侵害之日起计算（可中断/中止）；劳动关系存续期间拖欠劳动报酬争议不受限，终止后应自终止之日起一年内提出',
    keywords: ['仲裁时效', '一年', '劳动争议', '27'],
    anchors: [
      { source: '《劳动争议调解仲裁法》（2007，现行有效）第 27 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: [],
    calc: { note: '中断/中止事由认定属法律判断，工具不代判。' },
  },
  {
    id: 'period.appeal',
    category: '期限时效',
    title: '上诉期（判决 15 日 / 裁定 10 日）',
    formula: '不服一审判决：判决书送达之日起 15 日内上诉；不服一审裁定：裁定书送达之日起 10 日内上诉（送达日不计入、自次日始算，届满=送达日+期间天数）',
    keywords: ['上诉', '十五日', '十日', '送达', '171'],
    anchors: [
      { source: '《民事诉讼法》（2023 修正，现行有效）第 171 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['served_date（送达日）'],
    calc: { runner_target: 'period.add_days', note: '届满日为法定节假日的顺延规则需法定节假日历（本包不内置）。' },
  },
  {
    id: 'period.retrial',
    category: '期限时效',
    title: '申请再审期限（六个月）',
    formula: '当事人申请再审，应当在判决、裁定发生法律效力后 6 个月内提出；特定情形自知道或应当知道之日起 6 个月内提出',
    keywords: ['再审', '六个月', '216', '审判监督'],
    anchors: [
      { source: '《民事诉讼法》（2023 修正，现行有效）第 216 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: ['effective_date（生效日）'],
    calc: { note: '特定情形的认定属法律判断；本条目为规则速查不做日历核。' },
  },
  {
    id: 'period.enforce',
    category: '期限时效',
    title: '申请执行期间（二年）',
    formula: '申请执行的期间 = 2 年（起算按生效文书履行期规则）；申请执行时效的中止、中断适用诉讼时效中止、中断的规定',
    keywords: ['执行', '二年', '申请执行', '250'],
    anchors: [
      { source: '《民事诉讼法》（2023 修正，现行有效）第 250 条', nature: '法源仓逐字核验（2026-11-24）' },
    ],
    params: [],
    calc: { note: '起算日确定属法律判断，工具不代判。' },
  },
  {
    id: 'court_fee.court_fee',
    category: '诉讼费用',
    title: '案件受理费（财产案件，分段累进）',
    formula: '受理费按诉讼标的额分段累计交纳（10 万以下 2.5% 档起，逐段递减至 0.5%；1 万以下每件 50 元）；简易程序减半',
    keywords: ['诉讼费', '受理费', '分段', '481'],
    anchors: [
      { source: '《诉讼费用交纳办法》（国务院令第 481 号）第十三条(一)', nature: '转述口径（Q03 legal_calc SOURCES.court_fee 同源；司法部 xzfg 官方 PDF 逐字核验 2026-11-08）' },
    ],
    params: ['amount_yuan', 'simplified'],
    calc: { q03_method: 'court_fee.court_fee', note: '分段累进表在 Q03 本体；本条目为速查指针。' },
  },
  {
    id: 'court_fee.preservation',
    category: '诉讼费用',
    title: '财产保全申请费（5000 元上限）',
    formula: '保全费按财产数额分段交纳（超 10 万元部分 0.5%）；累计超过 5000 元按 5000 元计',
    keywords: ['保全', '5000', '担保'],
    anchors: [
      { source: '《诉讼费用交纳办法》（国务院令第 481 号）第十四条(二)', nature: '转述口径（Q03 legal_calc SOURCES.preservation 同源；司法部 xzfg 官方 PDF 逐字核验 2026-11-08）' },
    ],
    params: ['amount_yuan'],
    calc: { q03_method: 'court_fee.preservation', note: '分段表与上限在 Q03 本体；保全担保费（保险保函费）另计。' },
  },
  {
    id: 'lawyer.contingency_fee',
    category: '收费与大写',
    title: '风险代理费上限（五档 18%-6%）',
    formula: '各环节服务费合计分段上限：100 万以下 ≤18%、100-500 万 ≤15%、500-1000 万 ≤12%、1000-5000 万 ≤9%、5000 万以上 ≤6%（另有「不超过标的额 30%」口径冲突并列，按更严者计）',
    keywords: ['风险代理', '律师费', '上限', '18%'],
    anchors: [
      { source: '司发通〔2021〕律师服务收费规范意见五档上限 + 30% 口径（苏13民终7076 号评析引）', nature: '转述口径（Q03 legal_calc SOURCES.contingency 同源；两口径冲突如实并列）' },
    ],
    params: ['amount_yuan', 'case_type'],
    calc: { q03_method: 'lawyer.contingency_fee', note: '禁止风险代理案型（刑事/行政/婚姻继承等）由 Q03 具名拒（fail-closed）；收费标准属地差异以现行有效规范为准。' },
  },
  {
    id: 'amount.words',
    category: '收费与大写',
    title: '金额大写（F108 机制）',
    formula: '元/角/分大写（组间零一个、角空分补零、负数前缀「负」、上限 9999 万亿）',
    keywords: ['大写', '金额', '壹贰叁', '票据'],
    anchors: [
      { source: 'F108 金额大写机制（JC amount_words.py 等量自写口径）', nature: '转述口径（Q03 legal_calc SOURCES.amount_words 同源）' },
    ],
    params: ['amount_yuan'],
    calc: { q03_method: 'amount.words', note: '大写→数字换算见 calc_convert（money 面暂不含大写解析，具名边界见 README）。' },
  },
]

const FORMULA_IDS = new Set(FORMULAS.map((f) => f.id))

/** formula_lookup 主入口：id 精确 / category+query 过滤 / 无参总览。确定性。 */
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

/* ------------------------------------------------------------- 对拍算术核 -- */
//
// 对拍 runner 的规则闭集 target（独立实现=对拍语义的第二实现侧；期望值侧
// 来自 #104 底稿/Q03/JC）。全部确定性无时钟：同输入两次运行逐字节同产出。

const OVERTIME_TIERS = { weekday: { num: 150n, label: '工作日延时 150%' }, rest: { num: 200n, label: '休息日（不能补休）200%' }, holiday: { num: 300n, label: '法定休假日 300%' } }
const CROSSCHECK_TARGETS = ['interest.simple', 'labor.severance_n', 'labor.overtime_tier', 'period.add_days', 'period.add_months']
/** 每 target 的期望比对主字段（expected 键须落在本 target 计算字段集内）。 */
const EXPECTED_KEY_BY_TARGET = {
  'interest.simple': 'interest_yuan',
  'labor.severance_n': 'n_yuan',
  'labor.overtime_tier': 'overtime_yuan',
  'period.add_days': 'due_date',
  'period.add_months': 'due_date',
}

/** 单条对拍用例执行：成功=计算判决，输入错=具名 error 判决（不中断整批）。 */
function runCrosscheckCase(entry, index) {
  const base = { id: String(entry?.id ?? `case-${index + 1}`), target: String(entry?.target ?? '') }
  if (typeof entry?.id !== 'string' || entry.id.trim() === '') base.error = 'CASE_INVALID: 用例缺 id'
  else if (typeof entry?.input !== 'object' || entry.input === null || Array.isArray(entry.input)) base.error = 'CASE_INVALID: input 必须是对象'
  else if (typeof entry?.expected !== 'object' || entry.expected === null || Array.isArray(entry.expected)) base.error = 'CASE_INVALID: expected 必须是对象'
  if (base.error !== undefined) return { ...base, pass: false }
  const target = base.target
  const input = entry.input
  try {
    let computed
    if (target === 'interest.simple') {
      const principal = parseYuanToCents(input.principal_yuan, 'principal_yuan')
      if (principal < 0n) throw calcError('principal_yuan 应为非负金额')
      const rate = percentToRational(input.annual_rate_percent, 'annual_rate_percent')
      const days = Number(input.days)
      if (!Number.isInteger(days) || days <= 0) throw calcError('days 应为正整数')
      const source = String(input.rate_source ?? '').trim()
      if (source === '') throw calcError('rate_source 必填（利率数值不内置，来源须具名——fail-closed）')
      const interest = roundHalfUp(principal * rate.num * BigInt(days), rate.den * 365n)
      computed = { interest_yuan: centsToYuanString(interest), principal_yuan: centsToYuanString(principal), days, rate: `${input.annual_rate_percent}%`, rate_source: source, basis: '本金×年利率×天数÷365（单利，单次四舍五入到分）' }
    } else if (target === 'labor.severance_n') {
      const wage = parseYuanToCents(input.monthly_wage_yuan, 'monthly_wage_yuan')
      if (wage < 0n) throw calcError('monthly_wage_yuan 应为非负金额')
      const { full, rem } = servicePeriod(input.hire_date, input.end_date)
      const nMonths = full + (rem >= 6 ? 1 : 0)
      const halfMonth = rem >= 1 && rem <= 5
      const nCents = wage * BigInt(nMonths) + (halfMonth ? roundHalfUp(wage, 2n) : 0n)
      computed = {
        n_yuan: centsToYuanString(nCents),
        full_years: full,
        rem_months: rem,
        n_months_label: rem === 0 ? `${full} 年整` : rem >= 6 ? `${full} 年 ${rem} 个月（满六个月按一年）` : `${full} 年 ${rem} 个月（加计半个月）`,
        basis: '劳动合同法 47 条年限折算（未做三倍封顶判断——社平工资口径在 Q03 本体）',
      }
    } else if (target === 'labor.overtime_tier') {
      const wage = parseYuanToCents(input.monthly_wage_yuan, 'monthly_wage_yuan')
      if (wage < 0n) throw calcError('monthly_wage_yuan 应为非负金额')
      const tierKey = String(input.tier ?? '')
      const tier = OVERTIME_TIERS[tierKey]
      if (tier === undefined) throw calcError(`未知 tier：${tierKey}（闭集：${Object.keys(OVERTIME_TIERS).join('/')}）`)
      const hours = Number(input.hours)
      if (!Number.isInteger(hours) || hours <= 0) throw calcError('hours 应为正整数')
      // 小时工资=月工资/21.75/8 → 每小时分=wage/174；加班费=wage×hours×倍率/174/100
      const fee = roundHalfUp(wage * BigInt(hours) * tier.num, 174n * 100n)
      computed = { overtime_yuan: centsToYuanString(fee), tier: tierKey, tier_label: tier.label, hours, basis: '月工资÷21.75÷8×小时×档位倍率（劳动法 44 条口径，单次四舍五入到分）' }
    } else if (target === 'period.add_days') {
      const days = Number(input.days)
      if (!Number.isInteger(days) || days <= 0 || days > 3650) throw calcError('days 应为正整数（≤3650）')
      const due = addDays(input.start_date, days)
      computed = { due_date: due, start_date: isoOf(parseDateStrict(input.start_date, 'start_date')), days, basis: '纯日历加法（民法典 201 当日不计入由调用方先行调整起算日）' }
    } else if (target === 'period.add_months') {
      const months = Number(input.months)
      if (!Number.isInteger(months) || months <= 0 || months > 600) throw calcError('months 应为正整数（≤600）')
      const src = parseDateStrict(input.start_date, 'start_date')
      const due = addMonths(input.start_date, months)
      const dueDate = parseDateStrict(due, 'due_date')
      computed = { due_date: due, start_date: isoOf(src), months, clamped: dueDate.d !== src.d, basis: '到期月对应日为最后一日，无对应日=月末日（民法典 202 口径）' }
    } else {
      throw calcError(`未知 target：${target}（闭集：${CROSSCHECK_TARGETS.join('/')}）`)
    }
    const expected = entry.expected
    const key = EXPECTED_KEY_BY_TARGET[target]
    const expectedKeys = Object.keys(expected)
    const unknownKeys = expectedKeys.filter((k) => !(k in computed))
    if (unknownKeys.length > 0) {
      return { ...base, pass: false, computed, expected, error: `CASE_EXPECTED_KEY_UNKNOWN: expected 含计算面未知字段 ${unknownKeys.join(',')}（本 target 计算字段：${key}）` }
    }
    const diffs = expectedKeys.filter((k) => computed[k] !== expected[k])
    return {
      ...base,
      pass: diffs.length === 0,
      computed,
      expected,
      ...(diffs.length > 0 ? { diff: diffs.map((k) => `${k}: computed=${computed[k]} expected=${expected[k]}`) } : {}),
    }
  } catch (error) {
    return { ...base, pass: false, error: `CASE_INPUT_INVALID: ${String(error?.message ?? error)}` }
  }
}

/** calc_crosscheck 主入口：整批判决（envelope 形状错具名 400）。 */
function runCrosscheck(args = {}) {
  const cases = args?.cases
  if (!Array.isArray(cases) || cases.length === 0) throw calcError('cases 必须是非空数组（对拍用例 {id,target,input,expected}）')
  if (cases.length > 200) throw calcError('对拍一次最多 200 例')
  const results = cases.map(runCrosscheckCase)
  const passed = results.filter((r) => r.pass).length
  return {
    mode: 'deterministic',
    targets: CROSSCHECK_TARGETS,
    total: results.length,
    passed,
    failed: results.length - passed,
    results,
  }
}

/* ----------------------------------------------------------------- 换算核 -- */

const UNIT_FACTORS = { year: { num: 1n, den: 1n }, month: { num: 1n, den: 12n }, day: { num: 1n, den: 365n } }

/** rate 换算主入口：from/to ∈ year/month/day（按年比例 1/12、1/365）。 */
function convertRate(args) {
  const from = UNIT_FACTORS[args?.from]
  const to = UNIT_FACTORS[args?.to]
  if (from === undefined || to === undefined) {
    throw calcError(`from/to 须为 year|month|day（收到 from=${String(args?.from)} to=${String(args?.to)}）`)
  }
  const value = percentToRational(args?.value_percent, 'value_percent')
  // 每单位费率 = 年费率 × factor(unit)（month=年/12、day=年/365）。
  // result（真实比率分数）= value × factor(to) ÷ factor(from)
  const fraction = reduce({ num: value.num * to.num * from.den, den: value.den * to.den * from.num })
  // 百分比表述 = 真实比率 × 100（与输入同单位的百分数域）
  const percentFraction = reduce({ num: fraction.num * 100n, den: fraction.den })
  const percentExact = fractionToDecimalString(percentFraction, 12)
  return {
    kind: 'rate',
    from: args?.from,
    to: args?.to,
    value_percent: String(args?.value_percent),
    fraction: { num: fraction.num.toString(), den: fraction.den.toString() },
    percent_exact: percentExact,
    percent_rounded: fractionToRoundedString(percentFraction, 12),
    basis: '按年比例换算：month=年/12、day=年/365（比例换算非复利；fraction=真实比率分数；percent_exact=null 表示 12 位内不能精确表示，用 percent_rounded）',
  }
}

/** money 换算主入口：元 → 分/万/亿（BigInt 精确，零浮点）。 */
function convertMoney(args) {
  const unit = String(args?.unit ?? '')
  if (!['cents', 'wan', 'yi'].includes(unit)) throw calcError(`unit 须为 cents|wan|yi（收到 ${unit}）`)
  const cents = parseYuanToCents(args?.amount_yuan, 'amount_yuan')
  if (unit === 'cents') {
    return { kind: 'money', unit, amount_yuan: centsToYuanString(cents), cents: cents.toString(), value_exact: cents.toString(), basis: '整型分整数串（Decimal 铁律：金额不落浮点）' }
  }
  // 万 = 元/10^4 = 分/10^6；亿 = 元/10^8 = 分/10^10。金额 ≤2 位小数 ⇒ 结果
  // ≤6 / ≤10 位小数必可精确表示（fractionToDecimalString 零浮点）。
  const places = unit === 'wan' ? 6 : 10
  const fraction = reduce({ num: cents, den: 10n ** BigInt(places) })
  return {
    kind: 'money',
    unit,
    amount_yuan: centsToYuanString(cents),
    cents: cents.toString(),
    value_exact: fractionToDecimalString(fraction, places),
    basis: `元→${unit === 'wan' ? '万' : '亿'} 精确换算（金额 ≤2 位小数 ⇒ 结果 ≤${places} 位小数必可精确表示）`,
  }
}

/** calc_convert 主入口。 */
function runConvert(args = {}) {
  const kind = String(args?.kind ?? '')
  if (kind === 'rate') return convertRate(args)
  if (kind === 'money') return convertMoney(args)
  throw calcError(`未知 kind：${kind}（闭集：rate/money）`)
}

/* ------------------------------------------------------------- 模块四件套 -- */

/**
 * Register the calc plugin tool face (模型工具三件；零 HTTP 面).
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 */
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'formula_lookup',
    description:
      '中国法计算公式/期限/费用速查（闭集条目簿，每条带法条锚与口径性质 + 指回本体计算器的 q03_method 指针）。'
      + '用户问「经济补偿怎么算/诉讼时效几年/加班费几倍/诉讼费怎么算」等计算规则问题时先调用本工具查规则与法条锚；'
      + '要数值结果时按条目 calc 指针走本体（Q03 legal_calc rpc / JC 桥），本包 calc_crosscheck 可对拍验证基准值。'
      + 'id 精确查一条（不存在具名 404）；无参=类别总览；query 按关键词子串过滤；category 闭集过滤。',
    parameters: {
      id: { type: 'string', description: '公式条目 id 精确查询（如 labor.severance.n）；不存在具名 404。' },
      category: { type: 'string', description: `类别过滤（闭集：${CATEGORY_LABELS.join('/')}）。` },
      query: { type: 'string', description: '关键词子串过滤（匹配 id/标题/公式/关键词）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          entries: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '命中的公式条目（id/category/title/formula/anchors/params/calc）。' },
          count: { type: 'integer', required: true, description: '命中条数。' },
          categories: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '六类别总览（category+count）。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? `无匹配条目（闭集六类别：${CATEGORY_LABELS.join('/')}）。`
          : `命中 ${value.count} 条：\n${value.entries.map((f) => `- ${f.id}｜${f.title}\n  公式：${f.formula}\n  锚：${f.anchors.map((a) => `${a.source}（${a.nature}）`).join('；')}`).join('\n')}`,
      }],
    },
    execute(args) {
      return Promise.resolve(lookupFormulas(args))
    },
    presentCall: () => ({ card: 'generic', title: '公式速查', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'calc_crosscheck',
    description:
      '计算对拍 runner：把对拍基准用例（{id,target,input,expected}）逐例过确定性算术核（BigInt 整型分，零浮点）并比对期望值，'
      + '输出逐例 pass/fail 判决与汇总。规则闭集 target 五件：interest.simple（单利计息）/labor.severance_n（经济补偿年限折算）/'
      + 'labor.overtime_tier（加班费单档）/period.add_days（加天数）/period.add_months（加月数，对应日/月末日）。'
      + '对拍基准底稿（#104 ≥20 条）复验、计算器族回归核对、两实现结果对账时使用；'
      + '期望值侧来自基准底稿或本体（Q03/JC）既有输出，本工具是独立第二实现侧。同输入两次运行逐字节同产出。',
    parameters: {
      cases: {
        type: 'array',
        required: true,
        description: '对拍用例数组（1..200）：{ id: 用例标识, target: 规则闭集名, input: 计算入参对象, expected: 期望对象（键须是本 target 计算字段，如 interest_yuan/n_yuan/overtime_yuan/due_date）}。单例输入错误=该例具名 error 判决不中断整批。',
        items: { type: 'object', additionalProperties: true },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', required: true, description: '恒 "deterministic"。' },
          targets: { type: 'array', required: true, items: { type: 'string' }, description: '规则闭集 target 清单。' },
          total: { type: 'integer', required: true, description: '用例总数。' },
          passed: { type: 'integer', required: true, description: '与期望一致的对数。' },
          failed: { type: 'integer', required: true, description: '不一致/出错的对数。' },
          results: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '逐例判决 {id,target,pass,computed,expected,diff?/error?}。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `对拍 ${value.total} 例：pass=${value.passed} fail=${value.failed}\n${value.results.map((r) => `- [${r.pass ? 'PASS' : 'FAIL'}] ${r.id} (${r.target})${r.error ? ` ⚠ ${r.error}` : r.pass ? ` = ${r.computed[EXPECTED_KEY_BY_TARGET[r.target]] ?? ''}` : ` ≠ ${(r.diff ?? []).join('; ')}`}`).join('\n')}`,
      }],
    },
    execute(args) {
      return Promise.resolve(runCrosscheck(args))
    },
    presentCall: () => ({ card: 'generic', title: '计算对拍', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'calc_convert',
    description:
      '计算换算（零浮点）：kind=rate 利率年/月/日比例换算（month=年/12、day=年/365；精确分数+定点串，不能精确表示时给 12 位四舍五入）；'
      + 'kind=money 金额元→分/万/亿精确换算（整型分域，Decimal 铁律）。多档利率表述换算、金额单位换算、对拍用例准备时使用。'
      + '利率数值库（LPR 历史值）不内置——数值本身须经 formula_lookup 条目锚或调用方提供 rate_source。',
    parameters: {
      kind: { type: 'string', required: true, description: '换算种类（闭集：rate/money）。' },
      value_percent: { type: 'string', description: 'rate 面：百分比十进制串（如 3.85）。' },
      from: { type: 'string', description: 'rate 面：原单位（year/month/day）。' },
      to: { type: 'string', description: 'rate 面：目标单位（year/month/day）。' },
      amount_yuan: { type: 'string', description: 'money 面：金额元字符串（≤2 位小数）。' },
      unit: { type: 'string', description: 'money 面：目标单位（cents/wan/yi）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true, description: 'rate/money。' },
          result: { type: 'object', required: true, additionalProperties: true, description: '换算结果（rate=fraction/percent_exact/percent_rounded；money=cents/value_exact/basis）。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.kind === 'rate'
          ? `利率换算 ${value.result.value_percent}%（${value.result.from}）→ ${value.result.to}：${value.result.percent_exact ?? `≈${value.result.percent_rounded}`}（精确分数 ${value.result.fraction.num}/${value.result.fraction.den}）`
          : `金额换算 ${value.result.amount_yuan} 元 → ${value.result.unit} = ${value.result.value_exact}`,
      }],
    },
    execute(args) {
      return Promise.resolve({ kind: String(args?.kind ?? ''), result: runConvert(args) })
    },
    presentCall: () => ({ card: 'generic', title: '计算换算', kind: 'read' }),
  }))
}
