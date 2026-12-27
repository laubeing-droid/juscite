/**
 * 费用与利息计算器族过渡档（确定性 BigInt 分引擎，owner=product）。
 * 路由 I-1 前缀 /v1/juscite.legal.calc/。
 */
import { RuntimeApiError } from '../contract/types.js';
import type { ModuleHost } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import {
  amountWords, bigintDivRoundHalfUp, CALC_SOURCES, CalcError, calculationRef, centsToYuanString,
  parseRealCalendarDate, parseYuanToCents, percentToRational, requireNonNegCents, serviceHalfMonths,
  tieredFee, type CalcResult, type TierDef, type TierRow,
} from './legal-calc-engine.js';
import { mountRouteTable, mountSingleModule } from '../shared/runtime-utils.js';

export { CalcError };
export const LEGAL_CALC_MODULE_NAME = 'juscite.legal.calc';

const COURT_FEE_TIERS: TierDef[] = [
  { upper: 1000000n, kind: 'flat', flat_cents: 5000n, label: '不超过1万元：每件50元' },
  { upper: 10000000n, rate: percentToRational('2.5'), label: '1万-10万部分：2.5%' },
  { upper: 20000000n, rate: percentToRational('2'), label: '10万-20万部分：2%' },
  { upper: 50000000n, rate: percentToRational('1.5'), label: '20万-50万部分：1.5%' },
  { upper: 100000000n, rate: percentToRational('1'), label: '50万-100万部分：1%' },
  { upper: 200000000n, rate: percentToRational('0.9'), label: '100万-200万部分：0.9%' },
  { upper: 500000000n, rate: percentToRational('0.8'), label: '200万-500万部分：0.8%' },
  { upper: 1000000000n, rate: percentToRational('0.7'), label: '500万-1000万部分：0.7%' },
  { upper: 2000000000n, rate: percentToRational('0.6'), label: '1000万-2000万部分：0.6%' },
  { upper: null, rate: percentToRational('0.5'), label: '2000万以上部分：0.5%' },
];
const PRESERVE_TIERS: TierDef[] = [
  { upper: 100000n, kind: 'flat', flat_cents: 3000n, label: '不超过1000元/不涉财产：每件30元' },
  { upper: 10000000n, rate: percentToRational('1'), label: '1000元-10万元部分：1%' },
  { upper: null, rate: percentToRational('0.5'), label: '10万元以上部分：0.5%' },
];
const PRESERVE_CAP_CENTS = 500000n;
const CONTINGENCY_TIERS: TierDef[] = [
  { upper: 100000000n, rate: percentToRational('18'), label: '不足100万元部分 ≤18%' },
  { upper: 500000000n, rate: percentToRational('15'), label: '100万-500万部分 ≤15%' },
  { upper: 1000000000n, rate: percentToRational('12'), label: '500万-1000万部分 ≤12%' },
  { upper: 5000000000n, rate: percentToRational('9'), label: '1000万-5000万部分 ≤9%' },
  { upper: null, rate: percentToRational('6'), label: '5000万元以上部分 ≤6%' },
];
const PROHIBITED_CONTINGENCY: [string, string][] = [
  ['刑事', '刑事案件'], ['行政案件', '行政诉讼案件'], ['国家赔偿', '国家赔偿案件'], ['群体性', '群体性诉讼案件'],
  ['婚姻', '婚姻继承案件'], ['继承', '婚姻继承案件'], ['离婚', '婚姻继承案件（离婚）'], ['社保', '社会保险待遇案件'],
  ['最低生活保障', '最低生活保障案件'], ['低保', '最低生活保障案件'], ['赡养费', '赡养费案件'], ['抚养费', '抚养费案件'],
  ['扶养费', '扶养费案件'], ['抚恤金', '抚恤金案件'], ['救济金', '救济金案件'], ['工伤', '工伤赔偿案件'], ['劳动报酬', '劳动报酬案件'],
];

const CALCS: Record<string, (p: Record<string, unknown>) => CalcResult> = {
  'court_fee.court_fee'(p) {
    const amount = requireNonNegCents(p.amount_yuan, '诉讼标的额');
    const { rows, total } = tieredFee(amount, COURT_FEE_TIERS);
    const notes = [
      '分段累进，非按总额乘单一费率（13 条「分段累计交纳」）',
      '简易程序减半交纳；小额诉讼/调解结案另有减半规定（本件 simplified 参数减半，其他情形不自动适用）',
      '费用以受理法院实际核定为准（部分案件类型有特别规定）',
    ];
    const out: CalcResult = { ref: calculationRef('court_fee.court_fee', CALC_SOURCES.court_fee!), input: { amount_yuan: centsToYuanString(amount) }, breakdown: rows, total_yuan: centsToYuanString(total), notes };
    if (p.simplified === true) { out.simplified_half_yuan = centsToYuanString(bigintDivRoundHalfUp(total, 2n)); notes.push('simplified=true：按简易程序减半（四舍五入到分）'); }
    if (p.appeal_amount_yuan != null) {
      const apr = tieredFee(requireNonNegCents(p.appeal_amount_yuan, '上诉请求金额'), COURT_FEE_TIERS);
      out.appeal_total_yuan = centsToYuanString(apr.total); out.appeal_breakdown = apr.rows;
      notes.push('二审受理费按上诉请求金额另行计算，非按一审标的额');
    }
    return out;
  },
  'court_fee.preservation'(p) {
    const amount = requireNonNegCents(p.amount_yuan, '保全财产数额');
    const first = PRESERVE_TIERS[0] as Extract<TierDef, { kind: 'flat' }>;
    const { rows, total } = tieredFee(amount, PRESERVE_TIERS, { flat_cents: first.flat_cents, label: first.label });
    let finalTotal = total;
    if (finalTotal > PRESERVE_CAP_CENTS) { rows.push({ 说明: `累计 ${centsToYuanString(finalTotal)} 元超上限，按 5000 元计（14 条(二)但书）` }); finalTotal = PRESERVE_CAP_CENTS; }
    return { ref: calculationRef('court_fee.preservation', CALC_SOURCES.preservation!), input: { amount_yuan: centsToYuanString(amount) }, breakdown: rows, total_yuan: centsToYuanString(finalTotal), notes: ['保全担保费用（保险保函费）另计，不在本项', '费用以受理法院实际核定为准'] };
  },
  'interest.delay'(p) {
    const principal = requireNonNegCents(p.principal_yuan, '债务本金'), days = Number(p.days);
    if (!Number.isInteger(days) || days <= 0) throw new CalcError('DAYS_INVALID', '迟延天数应为正整数');
    const interest = bigintDivRoundHalfUp(principal * 175n * BigInt(days), 1000000n);
    return {
      ref: calculationRef('interest.delay', CALC_SOURCES.delay!), input: { principal_yuan: centsToYuanString(principal), days },
      breakdown: [{ 日利率: '万分之一点七五', 天数: days, 公式: '本金 × 1.75/10000 × 天数' }], total_yuan: centsToYuanString(interest),
      notes: ['本项为「加倍部分」债务利息；一般债务利息依生效文书另核（法释〔2014〕8号原文第一条）', '该解释原文第二条规定自履行期间届满之日起计算，未确定履行期间的自文书生效之日起算；起止、分期及不计息期间须人工核定，本工具只消费已确认天数，法源版本与具体适用另核', '多笔债务清偿抵充顺序另按司法解释判断（本件不代判）'],
    };
  },
  'labor.severance'(p) {
    const wage = requireNonNegCents(p.monthly_wage_yuan, '月工资');
    const { full, rem, extraDays, desc } = serviceHalfMonths(p.hire_date, p.end_date);
    let base = wage, capped = false;
    const notes = [`工作年限折算：${desc}`];
    if (p.avg_wage_yuan != null) {
      const cap = requireNonNegCents(p.avg_wage_yuan, '社平月工资') * 3n;
      if (base > cap) { base = cap; capped = true; notes.push(`月工资 ${centsToYuanString(wage)} 超当地社平月工资三倍 ${centsToYuanString(cap)}，按三倍封顶（47 条 2 款）`); }
    } else notes.push('未提供社平月工资（avg_wage_yuan）：未做三倍封顶判断，月工资较高时结果可能偏高');
    let yearsCount = full + (rem >= 6 ? 1 : 0);
    let extraHalf = (rem >= 1 && rem < 6) || (rem === 0 && extraDays > 0) ? 1 : 0;
    if (capped && (yearsCount > 12 || (yearsCount === 12 && extraHalf === 1))) { yearsCount = 12; extraHalf = 0; notes.push('三倍封顶情形支付年限最高 12 年（47 条 2 款）'); }
    const n = base * BigInt(yearsCount) + (extraHalf ? bigintDivRoundHalfUp(base, 2n) : 0n);
    const out: CalcResult = {
      ref: calculationRef('labor.severance', CALC_SOURCES.severance!),
      input: { hire_date: p.hire_date, end_date: p.end_date, monthly_wage_yuan: centsToYuanString(wage), multiple: p.multiple ?? 'n' },
      breakdown: [{ 计发年限: `${yearsCount} 年${extraHalf ? ' 加 0.5 个月' : ''}`.replace(/^(\d+) 年$/, '$1 年整'), 折算说明: desc, 基数元: centsToYuanString(base) }],
      n_yuan: centsToYuanString(n), notes,
    };
    const multiple = String(p.multiple ?? 'n');
    if (multiple === 'n+1' || multiple === 'n1') { out.plus_one_yuan = centsToYuanString(base); out.total_yuan = centsToYuanString(n + base); notes.push('「+1」=代通知金，仅适用于劳动合同法 40 条且单位选择支付代替提前 30 日通知的情形（是否构成属法律判断，本件不代判）'); }
    else if (multiple === '2n') { out.total_yuan = centsToYuanString(n * 2n); notes.push('2N=违法解除赔偿金（87 条）；是否构成违法解除属法律判断，本件不代判'); }
    else if (multiple !== 'n') throw new CalcError('MULTIPLE_INVALID', `非法 multiple：${multiple}（n | n+1 | 2n，须由律师判断后指定——工具不猜）`);
    if (p.unsigned_months != null) {
      const um = Number(p.unsigned_months);
      if (!Number.isInteger(um) || um < 0) throw new CalcError('MONTHS_INVALID', '未签月数应为非负整数');
      const eff = Math.min(um, 11);
      out.unsigned_double_yuan = centsToYuanString(base * BigInt(eff));
      notes.push(`未签书面合同二倍工资差额：按 ${eff} 个月计（法定最多 11 个月，82 条）`);
    }
    notes.push('月工资口径=解除前 12 个月平均应得工资（含奖金津贴补贴；口径争议须人工核对工资构成）');
    return out;
  },
  'labor.overtime'(p) {
    const wage = requireNonNegCents(p.monthly_wage_yuan, '月工资');
    const breakdown: TierRow[] = [];
    let total = 0n, any = false;
    for (const [key, rawH, num] of [['工作日延时', p.weekday_hours, 150n], ['休息日（不能补休）', p.rest_hours, 200n], ['法定节假日', p.holiday_hours, 300n]] as const) {
      const hours = Number(rawH ?? 0);
      if (!Number.isInteger(hours) || hours < 0) throw new CalcError('HOURS_INVALID', `${key}小时数应为非负整数`);
      if (hours === 0) continue;
      any = true;
      const fee = bigintDivRoundHalfUp(wage * BigInt(hours) * num, 17400n);
      breakdown.push({ 档位: key, 小时: hours, 倍率: `${Number(num)}%`, 费用元: centsToYuanString(fee) });
      total += fee;
    }
    if (!any) throw new CalcError('HOURS_EMPTY', '三档加班小时数全为 0（至少一档 >0）');
    return {
      ref: calculationRef('labor.overtime', CALC_SOURCES.overtime!),
      input: { monthly_wage_yuan: centsToYuanString(wage), weekday_hours: p.weekday_hours ?? 0, rest_hours: p.rest_hours ?? 0, holiday_hours: p.holiday_hours ?? 0 },
      breakdown, total_yuan: centsToYuanString(total),
      notes: ['小时工资=月工资÷21.75 天÷8 小时（月计薪天数 21.75=(365-104)÷12）', '休息日加班可安排补休替代 200%（是否已补休须人工核对）；法定节假日 300% 不得以补休替代', '加班费计算基数各地口径有差异（如上海另按当地规定），本件按月工资全额暂算'],
    };
  },
  'labor.wage_arrears'(p) {
    const owed = requireNonNegCents(p.owed_yuan, '应付工资');
    const paid = p.paid_yuan != null ? requireNonNegCents(p.paid_yuan, '已付工资') : 0n;
    if (paid > owed) throw new CalcError('ARREARS_NEGATIVE', '已付大于应付（差额为负：请核对口径；超付属另一法律关系，本件不代判）');
    return {
      ref: calculationRef('labor.wage_arrears', CALC_SOURCES.wage_arrears!), input: { owed_yuan: centsToYuanString(owed), paid_yuan: centsToYuanString(paid) },
      breakdown: [{ 应付: centsToYuanString(owed), 已付抵扣: centsToYuanString(paid), 公式: '差额=应付-已付' }], total_yuan: centsToYuanString(owed - paid),
      notes: ['算术暂算：应付/已付金额与所属期间由调用方给定，本件不核真实性', '拖欠工资另可能涉及加付赔偿金（劳动合同法 85 条，经劳动行政部门责令后）——是否成立属法律判断，本件不代判'],
    };
  },
  'civil.penalty'(p) {
    const base = requireNonNegCents(p.base_yuan, '违约金基数');
    let total: bigint;
    const breakdown: TierRow[] = [];
    if (p.per === 'day') {
      const rate = percentToRational(String(p.day_rate_percent ?? '')), days = Number(p.days);
      if (!Number.isInteger(days) || days <= 0) throw new CalcError('DAYS_INVALID', 'days 应为正整数');
      total = bigintDivRoundHalfUp(base * rate.num * BigInt(days), rate.den);
      breakdown.push({ 口径: `日率 ${p.day_rate_percent}%`, 基数: centsToYuanString(base), 天数: days });
    } else {
      const rate = percentToRational(String(p.total_rate_percent ?? ''));
      total = bigintDivRoundHalfUp(base * rate.num, rate.den);
      breakdown.push({ 口径: `总额比率 ${p.total_rate_percent}%`, 基数: centsToYuanString(base) });
    }
    return {
      ref: calculationRef('civil.penalty', CALC_SOURCES.penalty!), input: p, breakdown, total_yuan: centsToYuanString(total),
      notes: ['算术暂算：比率与期间按合同约定给定，本件不核约定效力', '《民法典》585 条过高酌减：由法院综合实际损失等因素酌定，无固定比例线——本件不代判、不内置酌减线'],
    };
  },
  'interest.segmented'(p) {
    const principal = requireNonNegCents(p.principal_yuan, '本金');
    const segments = Array.isArray(p.segments) ? p.segments as Record<string, unknown>[] : [];
    if (!segments.length) throw new CalcError('SEGMENTS_EMPTY', 'segments 为空：每段 {from,to,annual_rate_percent,rate_source}');
    const rows: TierRow[] = [];
    let total = 0n;
    for (const [i, seg] of segments.entries()) {
      if (seg == null || typeof seg !== 'object' || Array.isArray(seg)) {
        throw new CalcError('SEGMENT_INVALID', `第 ${i + 1} 段非法：应为对象 {from,to,annual_rate_percent,rate_source}，收到 ${seg === null ? 'null' : Array.isArray(seg) ? 'array' : typeof seg}`);
      }
      if (seg.annual_rate_percent == null) throw new CalcError('RATE_REQUIRED', `第 ${i + 1} 段缺 annual_rate_percent：利率必须由调用方提供并注明来源（RATE_REQUIRED；本件不内置 LPR）`);
      const rate = percentToRational(String(seg.annual_rate_percent));
      const fromMs = parseRealCalendarDate(String(seg.from ?? ''), '分段起日').ms;
      const toMs = parseRealCalendarDate(String(seg.to ?? ''), '分段止日').ms;
      const days = Math.round((toMs - fromMs) / 86400000);
      if (days <= 0) throw new CalcError('SEG_ORDER_INVALID', `第 ${i + 1} 段 to 必须晚于 from`);
      const interest = bigintDivRoundHalfUp(principal * rate.num * BigInt(days), rate.den * 365n);
      rows.push({ 起: String(seg.from ?? ''), 止: String(seg.to ?? ''), 天数: days, 年利率: `${seg.annual_rate_percent}%`, 利率来源: String(seg.rate_source ?? '调用方提供（未注明来源须补）'), 利息元: centsToYuanString(interest) });
      total += interest;
    }
    return {
      ref: calculationRef('interest.segmented', CALC_SOURCES.interest!), input: { principal_yuan: centsToYuanString(principal), basis: '365 日年化·单利（政策具名：复利/日数另有约定不适用）' },
      breakdown: rows, total_yuan: centsToYuanString(total), principal_plus_interest_yuan: centsToYuanString(principal + total),
      notes: ['裸分段过渡档（RE-44:14）：利率真实性由调用方负责；LPR 取数通道见法源数据包（本件不自动取）', '借贷域级规则组（三时段法律适用/四倍上限/砍头息/复利/561 冲抵）=JC 完整档挂起，本件不代判', '起算截止日确定（催告日/起诉日/判决确定日/清偿日）属法律判断'],
    };
  },
  'lawyer.contingency_fee'(p) {
    const amount = requireNonNegCents(p.amount_yuan, '标的额'), caseType = String(p.case_type ?? '');
    const hit = [...new Set(PROHIBITED_CONTINGENCY.filter(([kw]) => caseType.includes(kw)).map(([, label]) => label))];
    if (hit.length) {
      return {
        ref: calculationRef('lawyer.contingency_fee', CALC_SOURCES.contingency!), input: { case_type: caseType }, prohibited: hit,
        refusal: { code: 'CONTINGENCY_PROHIBITED', text: `该案型属禁止风险代理范围（${hit.join('/')}）——依据 mtd-lvxie-2-445（司发通〔2021〕规范意见经青岛律协 2023 附件二收录）；不出上限计算（fail-closed）。` },
        notes: ['禁止范围清单为转述口径（书籍条目），具体适用以现行有效规范为准'],
      };
    }
    const { rows, total } = tieredFee(amount, CONTINGENCY_TIERS, undefined, '该段上限元', false);
    return {
      ref: calculationRef('lawyer.contingency_fee', CALC_SOURCES.contingency!),
      input: { amount_yuan: centsToYuanString(amount), case_type: caseType || '（未填，按非禁止案型暂算）' },
      breakdown: rows, cap_total_yuan: centsToYuanString(total),
      conflict_disclosure: '两档口径冲突如实并列：①五档上限 18%-6%（司发通〔2021〕规范意见，经 mtd-lvxie-2-445 青岛律协 2023 附件二收录）——本件按此「更严者」计算；②「不超过标的额 30%」（mtd-lvxie-2-854，苏13民终7076号案评析引《律师服务收费管理办法》口径）——本件不按 30% 出数，仅具名提示。请以现行有效规范与案件属地要求为准。',
      notes: ['本件输出=各段上限合计（合规上限），非建议报价；实际约定可低于上限', '须签专门书面合同并醒目告知；不得排除/限制当事人上诉撤诉调解和解权或设惩罚性条件（mtd-lvxie-2-445）', '收费标准备案与属地差异：以现行有效规范为准（书籍条目=转述口径）'],
    };
  },
  'amount.words'(p) {
    const cents = parseYuanToCents(p.amount_yuan, true);
    return {
      ref: calculationRef('amount.words', CALC_SOURCES.amount_words!), input: { amount_yuan: String(p.amount_yuan), amount_cents: cents.toString() }, words: amountWords(cents),
      notes: ['F108 机制等量自写：整数分入、组间零一个、角空分补零、负数前缀「负」、上限 9999 万亿具名拒（AMOUNT_WORDS_OVERFLOW）', '金融票据规范两种可接受写法中的「拾X」位首口径（壹拾→拾）；JC 解挂后与 amount_words.py 逐字对拍'],
    };
  },
};

export const CALC_IDS = Object.keys(CALCS);

export function calcRpc(method: unknown, params: unknown): CalcResult {
  const fn = CALCS[String(method ?? '')];
  if (!fn) throw new CalcError('CALC_NOT_FOUND', `未知计算器：${method}（闭集清单见 registry；任意方法不在册=具名拒）`);
  return fn((params ?? {}) as Record<string, unknown>);
}

export function calcRegistry() {
  return {
    binding_version: 'legalcalc-transition/1', owner: 'product',
    calculators: [
      { id: 'court_fee.court_fee', name: '诉讼费（财产案件受理费，分段累进）', source: CALC_SOURCES.court_fee },
      { id: 'court_fee.preservation', name: '财产保全申请费（5000 元上限）', source: CALC_SOURCES.preservation },
      { id: 'interest.delay', name: '迟延履行加倍部分债务利息（日万分之1.75）', source: CALC_SOURCES.delay },
      { id: 'labor.severance', name: '经济补偿 N / N+1 / 2N（含三倍封顶+12 年）', source: CALC_SOURCES.severance },
      { id: 'labor.overtime', name: '加班费三档（150%/200%/300%）', source: CALC_SOURCES.overtime },
      { id: 'labor.wage_arrears', name: '欠薪差额（算术暂算）', source: CALC_SOURCES.wage_arrears },
      { id: 'civil.penalty', name: '违约金试算（算术暂算，不代判酌减）', source: CALC_SOURCES.penalty },
      { id: 'interest.segmented', name: '分段计息（裸分段过渡档，利率须调用方提供）', source: CALC_SOURCES.interest },
      { id: 'lawyer.contingency_fee', name: '风险代理费上限（五档 18%-6%，冲突并列）', source: CALC_SOURCES.contingency },
      { id: 'amount.words', name: '金额大写（F108 机制等量自写）', source: CALC_SOURCES.amount_words },
    ],
    u_slots_note: '九族 U01/U02/U03 三槽名称 UNKNOWN（12 号文冻结 CALC_SCOPE_U0x_NAME_UNKNOWN，不凑数）；工伤赔偿/交通人损/人身损害=地区年度数据依赖，本轮未入族（评估书 2.4）',
  };
}

export function createLegalCalcModule(): RuntimeModule {
  return {
    name: LEGAL_CALC_MODULE_NAME,
    apply(ctx: ModuleContext) {
      mountRouteTable(ctx, [
        ['GET', '/v1/juscite.legal.calc/registry', () => calcRegistry()],
        ['POST', '/v1/juscite.legal.calc/rpc', (_req, _m, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          try { return calcRpc(b.method, b.params); }
          catch (e) { if (e instanceof CalcError) throw new RuntimeApiError('validation_error', e.message, 400, { engine_code: e.code }); throw e; }
        }],
      ]);
    },
  };
}

export function mountLegalCalcModule(router: Router): { host: ModuleHost } {
  return { host: mountSingleModule(router, createLegalCalcModule(), 'legal calc') };
}
