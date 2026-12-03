/**
 * 批5-01（issue #8）· 费用与利息计算器族过渡档（确定性引擎，owner=product；
 * JC 解挂后 calc.* 同形回填）——主仓零等价物（triage-zcode.md A2：11 个
 * LEGAL_TOOL_NAMES 与 54 ALLOWED_TOOL_NAMES 中无期限/费用计算工具，grep 实证）。
 *
 * 吸收来源：juscite-zcode@f532448 tools/bridge/legal_calc_service.mjs（617 行）
 * **照抄逻辑不搬文件**（外部代码只读借鉴红线），规则源引文/来源性质注记逐条平移。
 *
 * 纪律（法律工作区工程约束② + 旧件同款）：
 *   1. 金额全 BigInt 整数分（禁浮点）；费率=有理数 {num,den} 整数对；每段/每档
 *      四舍五入到分（口径具名，输出注明）。
 *   2. 计算过程全展开（分段明细表，不只给总数）。
 *   3. 不判断该不该算：N/N+1/2N 由调用方指定；利率由调用方提供并注明来源
 *      （本件不内置 LPR——RE-44:14 裁决：过渡档=裸分段计息）。
 *   4. 每项输出带规则出处（法规名+条号+引文或转述口径+来源性质），来源分
 *      「逐字引文」与「转述口径」两级。
 *
 * 规则源：
 *   ① 《诉讼费用交纳办法》（国务院令第481号）第13条/第14条——司法部 xzfg 官方
 *      PDF 逐字核验（旧仓 2026-11-08 实拉；法条有时效性，引用前须人工复核现值）。
 *   ② 迟延履行加倍利息 日万分之1.75——法释〔2014〕8号第1条（转述口径·定值）。
 *   ③ 经济补偿 N/折算/封顶——《劳动合同法》47/87/40/82 条（双源）。
 *   ④ 加班费三档——《劳动法》44条（150%/200%/300%、21.75 天、÷8 小时）。
 *   ⑤ 风险代理费五档上限 18%-6%（司发通〔2021〕）+30% 总上限口径冲突如实并列，
 *      实现按「取更严者（五档分段）+冲突具名提示」。
 *   ⑥ 金额大写——F108 冻结边界机制等量自写（9999 万亿上限具名拒）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.legal.calc/（批5-01 新模块段，表尾追加段钉住）。
 */
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const LEGAL_CALC_MODULE_NAME = 'juscite.legal.calc';

const MAX_SAFE_CENTS = 9007199254740991n; // Number.MAX_SAFE_INTEGER（非大写转换路径的整数安全界）
const AMOUNT_WORDS_CAP_YUAN = 9999_0000_0000_0000n; // 9999 万亿（F108 冻结上限）

/** 非负 BigInt 四舍五入到分：floor((2a+b)/(2b))，b>0。 */
function bigintDivRoundHalfUp(a: bigint, b: bigint): bigint {
  return (2n * a + b) / (2n * b);
}

/** 元字符串/数字 → BigInt 分（最多两位小数；超精度=具名拒 AMOUNT_INVALID）。
 * #87：数字路径先走与字符串同一套两位小数校验——toFixed(2) 静默定标会让
 * number 2.675 变成 2.67 参与计算，绕过本函数自身的拒收约定（字符串 2.675
 * 被拒、数字 2.675 被改基数的双标面）。 */
function parseYuanToCents(v: unknown): bigint {
  let s: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new CalcError('AMOUNT_INVALID', `金额非法：${v}`);
    s = String(v);
  } else {
    s = String(v ?? '').trim().replace(/[,_\s￥元]/g, '');
  }
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) {
    throw new CalcError('AMOUNT_INVALID', `金额格式非法：${v}（应为最多两位小数的元金额，负数允许）`);
  }
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  const [intPart, decPart = ''] = body.split('.');
  const cents = BigInt(intPart) * 100n + BigInt((decPart + '00').slice(0, 2));
  return neg ? -cents : cents;
}

function centsToYuanString(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  const intPart = abs / 100n;
  const dec = abs % 100n;
  const s = `${intPart}.${dec.toString().padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

function requireNonNegCents(v: unknown, name: string): bigint {
  const c = parseYuanToCents(v);
  if (c < 0n) throw new CalcError('AMOUNT_INVALID', `${name} 不能为负`);
  return c;
}

// percent → 分数（num/1e8 表示 percent/100：part_cents × num / 1e8 = part × percent%）
function percentToRational(percentStr: string): { num: bigint; den: bigint } {
  const s = String(percentStr).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new CalcError('RATE_INVALID', `费率百分比非法：${s}`);
  const [i, d = ''] = s.split('.');
  return { num: BigInt(i + d.padEnd(6, '0')), den: 100000000n }; // part_cents × num / den = part × (num/1e8)（percent/100）
}

/** 计算器层错误（code 携带语义；路由层统一映射 validation_error 400）。 */
export class CalcError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// ════════════ ① 诉讼费（13 条财产案件受理费，分段累进）════════════
const COURT_FEE_TIERS = [
  { upper: 1000000n, kind: 'flat' as const, flat_cents: 5000n, label: '不超过1万元：每件50元' },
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

type TierRow = Record<string, string | number>;

/** 分段累进费（#68：zeroFlat=零金额/不涉财产的「每件」定额档，在首档提前
 * 退出之前判——保全费 0 元仍落 30 元最低档，不静默回 0；诉讼费面不传=原样）。 */
function tieredFee(amountCents: bigint, tiers: typeof COURT_FEE_TIERS, zeroFlat?: { flat_cents: bigint; label: string }): { rows: TierRow[]; total: bigint } {
  const rows: TierRow[] = [];
  let lower = 0n;
  let total = 0n;
  for (const t of tiers) {
    if (amountCents <= lower) {
      if (rows.length === 0 && zeroFlat) {
        rows.push({ 区间: zeroFlat.label, 费用元: centsToYuanString(zeroFlat.flat_cents) });
        total += zeroFlat.flat_cents;
      }
      break;
    }
    const part = (t.upper == null || amountCents < t.upper) ? amountCents - lower : t.upper - lower;
    let fee: bigint;
    if (t.kind === 'flat') {
      fee = t.flat_cents;
      rows.push({ 区间: t.label, 费用元: centsToYuanString(fee) });
    } else {
      fee = bigintDivRoundHalfUp(part * t.rate.num, t.rate.den);
      rows.push({
        区间: t.label, 该段金额元: centsToYuanString(part),
        费率: `${t.rate.num}/${t.rate.den}`,
        费用元: centsToYuanString(fee),
      });
    }
    total += fee;
    if (t.upper == null) break;
    lower = t.upper;
  }
  return { rows, total };
}

// ════════════ ② 保全费（14 条(二)）════════════
const PRESERVE_TIERS = [
  { upper: 100000n, kind: 'flat' as const, flat_cents: 3000n, label: '不超过1000元/不涉财产：每件30元' },
  { upper: 10000000n, rate: percentToRational('1'), label: '1000元-10万元部分：1%' },
  { upper: null, rate: percentToRational('0.5'), label: '10万元以上部分：0.5%' },
];
const PRESERVE_CAP_CENTS = 500000n; // 5000 元上限

// ════════════ ④ 经济补偿 ════════════
/** 公历真实性校验（#86：2026-02-30 这类不存在日历日=具名拒，不吃 Date 自动进位）。 */
function assertRealCalendarDate(y: number, m: number, d: number, what: string): void {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new CalcError('DATE_INVALID', `${what}不是真实公历日：${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
}

function serviceHalfMonths(hire: unknown, end: unknown): { full: number; rem: number; extraDays: number; desc: string } {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/;
  const hm = dm.exec(String(hire ?? ''));
  const em = dm.exec(String(end ?? ''));
  if (!hm || !em) throw new CalcError('DATE_INVALID', '入职/解除日期格式应为 YYYY-MM-DD');
  const h = { y: +hm[1], m: +hm[2], d: +hm[3] };
  const e = { y: +em[1], m: +em[2], d: +em[3] };
  assertRealCalendarDate(h.y, h.m, h.d, '入职日期');
  assertRealCalendarDate(e.y, e.m, e.d, '解除日期');
  if (new Date(Date.UTC(e.y, e.m - 1, e.d)) < new Date(Date.UTC(h.y, h.m - 1, h.d))) {
    throw new CalcError('DATE_INVALID', '解除日早于入职日');
  }
  let months = (e.y - h.y) * 12 + (e.m - h.m);
  if (e.d < h.d) months -= 1;
  months = Math.max(months, 0);
  const full = Math.floor(months / 12);
  const rem = months % 12;
  // #65：整月数不带余下天数，满整年后剩的 1 天会被误当「年整」吃掉——把整月
  // 锚点（入职日+整月数，锚日对不上月末则夹取）到解除日之间的余下天数算出来；
  // 余段 >0 天属「不满六个月」段，计半个月份额（47 条「不满六个月的……支付半个月」）。
  const lastDayOfAnchorMonth = new Date(Date.UTC(e.y, e.m - 1, 0)).getUTCDate(); // 解除前一月的天数
  const extraDays = e.d >= h.d
    ? e.d - h.d // 锚点=解除当月的入职对应日（e.d≥h.d 时该日必存在）
    : lastDayOfAnchorMonth - Math.min(h.d, lastDayOfAnchorMonth) + e.d; // 锚点=前一月夹取日→解除日
  let desc: string;
  if (rem === 0 && extraDays === 0) desc = `${full} 年整`;
  else if (rem === 0) desc = `${full} 年整余 ${extraDays} 天，余段不满六个月加计半个月（47 条）`;
  else if (rem >= 6) desc = `${full} 年 ${rem} 个月，满六个月按一年计（47 条）`;
  else desc = `${full} 年 ${rem} 个月，不满六个月加计半个月（47 条）`;
  return { full, rem, extraDays, desc };
}

// ════════════ ⑧ 金额大写（F108 机制等量自写）════════════
const CN_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const CN_UNITS = ['', '拾', '佰', '仟'];
const CN_GROUP_UNITS = ['', '万', '亿', '万亿'];

function amountWords(amountCentsBig: bigint): string {
  if (amountCentsBig < 0n) return '负' + amountWords(-amountCentsBig);
  const yuan = amountCentsBig / 100n;
  const fen = amountCentsBig % 100n;
  const jiao = fen / 10n;
  const fenOnly = fen % 10n;
  if (yuan / 10000n > AMOUNT_WORDS_CAP_YUAN / 10000n) {
    throw new CalcError('AMOUNT_WORDS_OVERFLOW', '金额超出大写转换上限（F108：9999 万亿）');
  }
  if (yuan === 0n && jiao === 0n && fenOnly === 0n) return '零元整';
  const groups: number[] = []; // 每 4 位一组，低位组在前
  let rest = yuan;
  while (rest > 0n) {
    groups.push(Number(rest % 10000n));
    rest /= 10000n;
  }
  let intText = '';
  const groupToCn = (v: number): string => {
    let s = '';
    let zeroInGroup = false;
    const digits = [Math.floor(v / 1000), Math.floor(v / 100) % 10, Math.floor(v / 10) % 10, v % 10];
    digits.forEach((d, i) => {
      if (d === 0) { zeroInGroup = s !== ''; return; }
      s += (zeroInGroup ? '零' : '') + CN_DIGITS[d] + CN_UNITS[3 - i];
      zeroInGroup = false;
    });
    // 一十X → 拾X 口径（壹拾→拾 仅组内首位拾位且无千佰位时；金融规范两种均可，取拾X）
    s = s.replace(/^壹拾/, '拾');
    return s;
  };
  for (let gi = groups.length - 1; gi >= 0; gi -= 1) {
    const v = groups[gi];
    if (v === 0) continue;
    // 组间补零：高位组已出而本组有效位不足 4（有跨组空位）→ 补一个「零」
    const needZero = intText !== '' && v < 1000;
    intText += (needZero ? '零' : '') + groupToCn(v) + CN_GROUP_UNITS[gi];
  }
  let out = '';
  if (intText) out += intText + '元';
  else if (jiao === 0n && fenOnly === 0n) out = '零元';
  if (jiao === 0n && fenOnly === 0n) {
    out += '整';
  } else {
    if (jiao === 0n) {
      if (intText) out += '零';
    } else {
      out += CN_DIGITS[Number(jiao)] + '角';
    }
    if (fenOnly === 0n) out += '整';
    else out += CN_DIGITS[Number(fenOnly)] + '分';
  }
  return out;
}

// ════════════ 计算器面 ════════════
function checkAmountRange(c: bigint): bigint {
  if (c > MAX_SAFE_CENTS) throw new CalcError('AMOUNT_RANGE', '金额超出整数安全界（>Number.MAX_SAFE_INTEGER 分）');
  return c;
}

const SOURCES: Record<string, { name: string; verify: string; nature: string }> = {
  court_fee: { name: '《诉讼费用交纳办法》（国务院令第481号）第十三条(一)', verify: '司法部 xzfg 官方 PDF 逐字核验（2026-11-08）', nature: '逐字核验' },
  preservation: { name: '《诉讼费用交纳办法》（国务院令第481号）第十四条(二)', verify: '司法部 xzfg 官方 PDF 逐字核验（2026-11-08）', nature: '逐字核验' },
  delay: { name: '《最高人民法院关于执行程序中计算迟延履行期间的债务利息适用法律若干问题的解释》（法释〔2014〕8号）第一条', verify: '日万分之一点七五定值；条号系通行口径，未做原文逐字核验', nature: '转述口径（定值）' },
  severance: { name: '《劳动合同法》第47条（折算/封顶）、第87条（2N）、第40条（代通知金+1）、第82条（二倍工资）', verify: '蒸馏件 cn-labor-compensation-calc（SUPPORTED）+ 竞品 severance 双源互证', nature: '转述口径（双源）' },
  overtime: { name: '《劳动法》第44条（150%/200%/300%）；月计薪天数 21.75=(365-104)÷12；小时工资=月工资÷21.75÷8', verify: '蒸馏件 cn-labor-compensation-calc', nature: '转述口径' },
  wage_arrears: { name: '欠薪差额=应付-已付（算术暂算）', verify: '蒸馏件 cn-labor-claim-calculator（只做可复核算术纪律）', nature: '算术暂算' },
  penalty: { name: '违约金=基数×约定比率×期间（算术暂算）；《民法典》第585条过高酌减系法院酌定，无固定比例线，本件不代判', verify: '蒸馏件 cn-labor-claim-calculator 纪律', nature: '算术暂算' },
  interest: { name: '裸分段单利计息：利息=本金×年利率×天数/365（数学仓附录J J.6.5 口径：单复利/日数约定须具名政策，本件默认单利+365 并明示）', verify: 'RE-44:14 裁决：过渡档=裸分段；LPR 四倍上限/砍头息/复利=JC 完整档挂起', nature: '算术暂算（政策具名）' },
  contingency: { name: '风险代理费上限：五档 18%/15%/12%/9%/6%（司发通〔2021〕规范意见，经青岛律协 2023 手册附件二收录=books 区 mtd-lvxie-2-445 body 全文）；30% 总上限口径=mtd-lvxie-2-854（苏13民终7076号案）', verify: '两档口径冲突如实并列：本件按「取更严者」以五档分段上限计算，30% 口径在回执中具名提示', nature: '转述口径（冲突并列）' },
  amount_words: { name: 'F108 金额大写（JC amount_words.py 机制等量自写）', verify: '9999 万亿上限/负数前缀/角空分补零冻结边界（legal_entry.py:1675-1683 注）', nature: '机制等量自写' },
};

function calculationRef(calc: string, source: { name: string; verify: string; nature: string }) {
  return { owner: 'product', calculator: calc, source, transition_note: '过渡档（owner=product）；JC 解挂后换回 calc.* 直连同形回执（决策台账 2026-10-29 行）' };
}

type CalcResult = Record<string, unknown>;

/** 九族十件计算器（legal_calc_service.mjs calcs 逐件转写；全部确定性无时钟）。 */
const CALCS: Record<string, (p: Record<string, unknown>) => CalcResult> = {
  'court_fee.court_fee'(p) {
    const amount = checkAmountRange(requireNonNegCents(p.amount_yuan, '诉讼标的额'));
    const { rows, total } = tieredFee(amount, COURT_FEE_TIERS);
    const notes: string[] = [
      '分段累进，非按总额乘单一费率（13 条「分段累计交纳」）',
      '简易程序减半交纳；小额诉讼/调解结案另有减半规定（本件 simplified 参数减半，其他情形不自动适用）',
      '费用以受理法院实际核定为准（部分案件类型有特别规定）',
    ];
    const out: CalcResult = {
      ref: calculationRef('court_fee.court_fee', SOURCES.court_fee),
      input: { amount_yuan: centsToYuanString(amount) },
      breakdown: rows,
      total_yuan: centsToYuanString(total),
      notes,
    };
    if (p.simplified === true) {
      out.simplified_half_yuan = centsToYuanString(bigintDivRoundHalfUp(total, 2n));
      notes.push('simplified=true：按简易程序减半（四舍五入到分）');
    }
    if (p.appeal_amount_yuan != null) {
      const ap = checkAmountRange(requireNonNegCents(p.appeal_amount_yuan, '上诉请求金额'));
      const apr = tieredFee(ap, COURT_FEE_TIERS);
      out.appeal_total_yuan = centsToYuanString(apr.total);
      out.appeal_breakdown = apr.rows;
      notes.push('二审受理费按上诉请求金额另行计算，非按一审标的额');
    }
    return out;
  },

  'court_fee.preservation'(p) {
    const amount = checkAmountRange(requireNonNegCents(p.amount_yuan, '保全财产数额'));
    // #68：零金额=不涉财产情形，首档「每件 30 元」定额照落（档位标签同源不双写；
    // 首档=flat 形由 PRESERVE_TIERS 字面量序保证，非空断言收窄联合类型）
    const zeroFlat = { flat_cents: PRESERVE_TIERS[0]!.flat_cents!, label: PRESERVE_TIERS[0]!.label };
    const { rows, total } = tieredFee(amount, PRESERVE_TIERS, zeroFlat);
    let finalTotal = total;
    if (finalTotal > PRESERVE_CAP_CENTS) {
      rows.push({ 说明: `累计 ${centsToYuanString(finalTotal)} 元超上限，按 5000 元计（14 条(二)但书）` });
      finalTotal = PRESERVE_CAP_CENTS;
    }
    return {
      ref: calculationRef('court_fee.preservation', SOURCES.preservation),
      input: { amount_yuan: centsToYuanString(amount) },
      breakdown: rows,
      total_yuan: centsToYuanString(finalTotal),
      notes: ['保全担保费用（保险保函费）另计，不在本项', '费用以受理法院实际核定为准'],
    };
  },

  'interest.delay'(p) {
    const principal = checkAmountRange(requireNonNegCents(p.principal_yuan, '债务本金'));
    const days = Number(p.days);
    if (!Number.isInteger(days) || days <= 0) throw new CalcError('DAYS_INVALID', '迟延天数应为正整数');
    // 日万分之1.75 → 利息分 = 本金分 × 175/1000000 × 天数（单次舍入到分）
    const interest = bigintDivRoundHalfUp(principal * 175n * BigInt(days), 1000000n);
    return {
      ref: calculationRef('interest.delay', SOURCES.delay),
      input: { principal_yuan: centsToYuanString(principal), days },
      breakdown: [{ 日利率: '万分之一点七五', 天数: days, 公式: '本金 × 1.75/10000 × 天数' }],
      total_yuan: centsToYuanString(interest),
      notes: [
        '本项为「加倍部分」债务利息；一般债务利息依生效文书另核（法释〔2014〕8号原文第一条）',
        '该解释原文第二条规定自履行期间届满之日起计算，未确定履行期间的自文书生效之日起算；起止、分期及不计息期间须人工核定，本工具只消费已确认天数，法源版本与具体适用另核',
        '多笔债务清偿抵充顺序另按司法解释判断（本件不代判）',
      ],
    };
  },

  'labor.severance'(p) {
    const wage = checkAmountRange(requireNonNegCents(p.monthly_wage_yuan, '月工资'));
    const { full, rem, extraDays, desc } = serviceHalfMonths(p.hire_date, p.end_date);
    let base = wage;
    const notes: string[] = [`工作年限折算：${desc}`];
    let capped = false;
    if (p.avg_wage_yuan != null) {
      const avg = checkAmountRange(requireNonNegCents(p.avg_wage_yuan, '社平月工资'));
      const cap = avg * 3n;
      if (base > cap) {
        base = cap;
        capped = true;
        notes.push(`月工资 ${centsToYuanString(wage)} 超当地社平月工资三倍 ${centsToYuanString(cap)}，按三倍封顶（47 条 2 款）`);
      }
    } else {
      notes.push('未提供社平月工资（avg_wage_yuan）：未做三倍封顶判断，月工资较高时结果可能偏高');
    }
    // N = 每满一年 1 个月 × full 年 +（满六个月不满一年 → +1 个月；不满六个月 → +半个月）（47 条）
    // #65：整年/整月余下的天数段=「不满六个月」段，计半个月份额（不再当整段吃掉）
    let yearsCount = full + (rem >= 6 ? 1 : 0);
    let extraHalf = (rem >= 1 && rem < 6) || (rem === 0 && extraDays > 0) ? 1 : 0; // 半个月份额（0/1）
    // #66：封顶「最高 12 年」把半月份额一并计入比较——12 年 + 不足六个月余段
    // 触顶时按 12 个月给付，不再多出 0.5 份（47 条 2 款）
    if (capped && (yearsCount > 12 || (yearsCount === 12 && extraHalf === 1))) {
      yearsCount = 12;
      extraHalf = 0;
      notes.push('三倍封顶情形支付年限最高 12 年（47 条 2 款）');
    }
    const n = base * BigInt(yearsCount) + (extraHalf ? bigintDivRoundHalfUp(base, 2n) : 0n);
    const out: CalcResult = {
      ref: calculationRef('labor.severance', SOURCES.severance),
      input: { hire_date: p.hire_date, end_date: p.end_date, monthly_wage_yuan: centsToYuanString(wage), multiple: p.multiple ?? 'n' },
      breakdown: [{ 计发年限: `${yearsCount} 年${extraHalf ? ' 加 0.5 个月' : ''}`.replace(/^(\d+) 年$/, '$1 年整'), 折算说明: desc, 基数元: centsToYuanString(base) }],
      n_yuan: centsToYuanString(n),
      notes,
    };
    const multiple = String(p.multiple ?? 'n');
    if (multiple === 'n+1' || multiple === 'n1') {
      out.plus_one_yuan = centsToYuanString(base);
      out.total_yuan = centsToYuanString(n + base);
      notes.push('「+1」=代通知金，仅适用于劳动合同法 40 条且单位选择支付代替提前 30 日通知的情形（是否构成属法律判断，本件不代判）');
    } else if (multiple === '2n') {
      out.total_yuan = centsToYuanString(n * 2n);
      notes.push('2N=违法解除赔偿金（87 条）；是否构成违法解除属法律判断，本件不代判');
    } else if (multiple !== 'n') {
      throw new CalcError('MULTIPLE_INVALID', `非法 multiple：${multiple}（n | n+1 | 2n，须由律师判断后指定——工具不猜）`);
    }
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
    const wage = checkAmountRange(requireNonNegCents(p.monthly_wage_yuan, '月工资'));
    const tiers = [
      { key: '工作日延时', hours: p.weekday_hours, num: 150n, den: 100n },
      { key: '休息日（不能补休）', hours: p.rest_hours, num: 200n, den: 100n },
      { key: '法定节假日', hours: p.holiday_hours, num: 300n, den: 100n },
    ];
    const breakdown: TierRow[] = [];
    let total = 0n;
    let any = false;
    for (const t of tiers) {
      const hours = Number(t.hours ?? 0);
      if (!Number.isInteger(hours) || hours < 0) throw new CalcError('HOURS_INVALID', `${t.key}小时数应为非负整数`);
      if (hours === 0) continue;
      any = true;
      // 小时工资=月工资/21.75/8 → 每小时分=wage/174；本档加班费=工资×小时×倍率/174
      const fee = bigintDivRoundHalfUp(wage * BigInt(hours) * t.num, 174n * t.den);
      breakdown.push({ 档位: t.key, 小时: hours, 倍率: `${Number(t.num)}%`, 费用元: centsToYuanString(fee) });
      total += fee;
    }
    if (!any) throw new CalcError('HOURS_EMPTY', '三档加班小时数全为 0（至少一档 >0）');
    return {
      ref: calculationRef('labor.overtime', SOURCES.overtime),
      input: { monthly_wage_yuan: centsToYuanString(wage), weekday_hours: p.weekday_hours ?? 0, rest_hours: p.rest_hours ?? 0, holiday_hours: p.holiday_hours ?? 0 },
      breakdown,
      total_yuan: centsToYuanString(total),
      notes: [
        '小时工资=月工资÷21.75 天÷8 小时（月计薪天数 21.75=(365-104)÷12）',
        '休息日加班可安排补休替代 200%（是否已补休须人工核对）；法定节假日 300% 不得以补休替代',
        '加班费计算基数各地口径有差异（如上海另按当地规定），本件按月工资全额暂算',
      ],
    };
  },

  'labor.wage_arrears'(p) {
    const owed = checkAmountRange(requireNonNegCents(p.owed_yuan, '应付工资'));
    const paid = p.paid_yuan != null ? checkAmountRange(requireNonNegCents(p.paid_yuan, '已付工资')) : 0n;
    if (paid > owed) throw new CalcError('ARREARS_NEGATIVE', '已付大于应付（差额为负：请核对口径；超付属另一法律关系，本件不代判）');
    return {
      ref: calculationRef('labor.wage_arrears', SOURCES.wage_arrears),
      input: { owed_yuan: centsToYuanString(owed), paid_yuan: centsToYuanString(paid) },
      breakdown: [{ 应付: centsToYuanString(owed), 已付抵扣: centsToYuanString(paid), 公式: '差额=应付-已付' }],
      total_yuan: centsToYuanString(owed - paid),
      notes: [
        '算术暂算：应付/已付金额与所属期间由调用方给定，本件不核真实性',
        '拖欠工资另可能涉及加付赔偿金（劳动合同法 85 条，经劳动行政部门责令后）——是否成立属法律判断，本件不代判',
      ],
    };
  },

  'civil.penalty'(p) {
    const base = checkAmountRange(requireNonNegCents(p.base_yuan, '违约金基数'));
    let total: bigint;
    const breakdown: TierRow[] = [];
    if (p.per === 'day') {
      // 日率：惯例「日万分之五」=0.05%/日（day_rate_percent="0.05"）
      const rate = percentToRational(String(p.day_rate_percent ?? ''));
      const days = Number(p.days);
      if (!Number.isInteger(days) || days <= 0) throw new CalcError('DAYS_INVALID', 'days 应为正整数');
      total = bigintDivRoundHalfUp(base * rate.num * BigInt(days), rate.den);
      breakdown.push({ 口径: `日率 ${p.day_rate_percent}%`, 基数: centsToYuanString(base), 天数: days });
    } else {
      const rate = percentToRational(String(p.total_rate_percent ?? ''));
      total = bigintDivRoundHalfUp(base * rate.num, rate.den);
      breakdown.push({ 口径: `总额比率 ${p.total_rate_percent}%`, 基数: centsToYuanString(base) });
    }
    return {
      ref: calculationRef('civil.penalty', SOURCES.penalty),
      input: p,
      breakdown,
      total_yuan: centsToYuanString(total),
      notes: [
        '算术暂算：比率与期间按合同约定给定，本件不核约定效力',
        '《民法典》585 条过高酌减：由法院综合实际损失等因素酌定，无固定比例线——本件不代判、不内置酌减线',
      ],
    };
  },

  'interest.segmented'(p) {
    const principal = checkAmountRange(requireNonNegCents(p.principal_yuan, '本金'));
    const segments = Array.isArray(p.segments) ? p.segments as Record<string, unknown>[] : [];
    if (!segments.length) throw new CalcError('SEGMENTS_EMPTY', 'segments 为空：每段 {from,to,annual_rate_percent,rate_source}');
    // #86：分段日期既查格式又查公历真实性——V8 会把 2026-02-30 自动进位成
    // 03-02（NaN 检查看不见），逐字段回读比对才拦得住（与期限引擎反向校验同口径）
    const realDateMsOf = (a: string, what: string): number => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a);
      if (!m) throw new CalcError('DATE_INVALID', `分段日期非法：${a}（YYYY-MM-DD）`);
      const y = +m[1], mo = +m[2], d = +m[3];
      const dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
        throw new CalcError('DATE_INVALID', `分段${what}不是真实公历日：${a}`);
      }
      return dt.getTime();
    };
    const daysOf = (a: string, b: string): number => Math.round((realDateMsOf(b, '止日') - realDateMsOf(a, '起日')) / 86400000);
    const rows: TierRow[] = [];
    let total = 0n;
    for (const [i, seg] of segments.entries()) {
      // #88：null/非对象分段=具名输入校验（原样 seg.annual_rate_percent 直接读，
      // 抛无业务码 TypeError 落 500，把调用方输入误归内部故障）
      if (seg == null || typeof seg !== 'object' || Array.isArray(seg)) {
        throw new CalcError('SEGMENT_INVALID', `第 ${i + 1} 段非法：应为对象 {from,to,annual_rate_percent,rate_source}，收到 ${seg === null ? 'null' : Array.isArray(seg) ? 'array' : typeof seg}`);
      }
      if (seg.annual_rate_percent == null) {
        throw new CalcError('RATE_REQUIRED', `第 ${i + 1} 段缺 annual_rate_percent：利率必须由调用方提供并注明来源（RATE_REQUIRED；本件不内置 LPR）`);
      }
      const rate = percentToRational(String(seg.annual_rate_percent));
      const days = daysOf(String(seg.from ?? ''), String(seg.to ?? ''));
      if (days <= 0) throw new CalcError('SEG_ORDER_INVALID', `第 ${i + 1} 段 to 必须晚于 from`);
      const interest = bigintDivRoundHalfUp(principal * rate.num * BigInt(days), rate.den * 365n);
      rows.push({ 起: String(seg.from ?? ''), 止: String(seg.to ?? ''), 天数: days, 年利率: `${seg.annual_rate_percent}%`, 利率来源: String(seg.rate_source ?? '调用方提供（未注明来源须补）'), 利息元: centsToYuanString(interest) });
      total += interest;
    }
    return {
      ref: calculationRef('interest.segmented', SOURCES.interest),
      input: { principal_yuan: centsToYuanString(principal), basis: '365 日年化·单利（政策具名：复利/日数另有约定不适用）' },
      breakdown: rows,
      total_yuan: centsToYuanString(total),
      principal_plus_interest_yuan: centsToYuanString(principal + total),
      notes: [
        '裸分段过渡档（RE-44:14）：利率真实性由调用方负责；LPR 取数通道见法源数据包（本件不自动取）',
        '借贷域级规则组（三时段法律适用/四倍上限/砍头息/复利/561 冲抵）=JC 完整档挂起，本件不代判',
        '起算截止日确定（催告日/起诉日/判决确定日/清偿日）属法律判断',
      ],
    };
  },

  'lawyer.contingency_fee'(p) {
    const amount = checkAmountRange(requireNonNegCents(p.amount_yuan, '标的额'));
    const caseType = String(p.case_type ?? '');
    const PROHIBITED: [string, string][] = [
      ['刑事', '刑事案件'], ['行政案件', '行政诉讼案件'], ['国家赔偿', '国家赔偿案件'], ['群体性', '群体性诉讼案件'],
      ['婚姻', '婚姻继承案件'], ['继承', '婚姻继承案件'], ['离婚', '婚姻继承案件（离婚）'], ['社保', '社会保险待遇案件'], ['最低生活保障', '最低生活保障案件'], ['低保', '最低生活保障案件'],
      ['赡养费', '赡养费案件'], ['抚养费', '抚养费案件'], ['扶养费', '扶养费案件'], ['抚恤金', '抚恤金案件'], ['救济金', '救济金案件'],
      ['工伤', '工伤赔偿案件'], ['劳动报酬', '劳动报酬案件'],
    ];
    const hit = PROHIBITED.filter(([kw]) => caseType.includes(kw)).map(([, label]) => label);
    if (hit.length) {
      return {
        ref: calculationRef('lawyer.contingency_fee', SOURCES.contingency),
        input: { case_type: caseType },
        prohibited: [...new Set(hit)],
        refusal: { code: 'CONTINGENCY_PROHIBITED', text: `该案型属禁止风险代理范围（${[...new Set(hit)].join('/')}）——依据 mtd-lvxie-2-445（司发通〔2021〕规范意见经青岛律协 2023 附件二收录）；不出上限计算（fail-closed）。` },
        notes: ['禁止范围清单为转述口径（书籍条目），具体适用以现行有效规范为准'],
      };
    }
    // 五档分段上限（司发通〔2021〕，各环节服务费合计口径）
    const TIERS = [
      { upper: 100000000n, capRate: percentToRational('18'), label: '不足100万元部分 ≤18%' },
      { upper: 500000000n, capRate: percentToRational('15'), label: '100万-500万部分 ≤15%' },
      { upper: 1000000000n, capRate: percentToRational('12'), label: '500万-1000万部分 ≤12%' },
      { upper: 5000000000n, capRate: percentToRational('9'), label: '1000万-5000万部分 ≤9%' },
      { upper: null, capRate: percentToRational('6'), label: '5000万元以上部分 ≤6%' },
    ];
    const rows: TierRow[] = [];
    let lower = 0n;
    let total = 0n;
    for (const t of TIERS) {
      if (amount <= lower) break;
      const part = (t.upper == null || amount < t.upper) ? amount - lower : t.upper - lower;
      const capFee = bigintDivRoundHalfUp(part * t.capRate.num, t.capRate.den);
      rows.push({ 区间: t.label, 该段金额元: centsToYuanString(part), 该段上限元: centsToYuanString(capFee) });
      total += capFee;
      if (t.upper == null) break;
      lower = t.upper;
    }
    return {
      ref: calculationRef('lawyer.contingency_fee', SOURCES.contingency),
      input: { amount_yuan: centsToYuanString(amount), case_type: caseType || '（未填，按非禁止案型暂算）' },
      breakdown: rows,
      cap_total_yuan: centsToYuanString(total),
      conflict_disclosure: '两档口径冲突如实并列：①五档上限 18%-6%（司发通〔2021〕规范意见，经 mtd-lvxie-2-445 青岛律协 2023 附件二收录）——本件按此「更严者」计算；②「不超过标的额 30%」（mtd-lvxie-2-854，苏13民终7076号案评析引《律师服务收费管理办法》口径）——本件不按 30% 出数，仅具名提示。请以现行有效规范与案件属地要求为准。',
      notes: [
        '本件输出=各段上限合计（合规上限），非建议报价；实际约定可低于上限',
        '须签专门书面合同并醒目告知；不得排除/限制当事人上诉撤诉调解和解权或设惩罚性条件（mtd-lvxie-2-445）',
        '收费标准备案与属地差异：以现行有效规范为准（书籍条目=转述口径）',
      ],
    };
  },

  'amount.words'(p) {
    const cents = parseYuanToCentsBig(p.amount_yuan);
    const words = amountWords(cents);
    return {
      ref: calculationRef('amount.words', SOURCES.amount_words),
      input: { amount_yuan: String(p.amount_yuan), amount_cents: cents.toString() },
      words,
      notes: [
        'F108 机制等量自写：整数分入、组间零一个、角空分补零、负数前缀「负」、上限 9999 万亿具名拒（AMOUNT_WORDS_OVERFLOW）',
        '金融票据规范两种可接受写法中的「拾X」位首口径（壹拾→拾）；JC 解挂后与 amount_words.py 逐字对拍',
      ],
    };
  },
};

function parseYuanToCentsBig(v: unknown): bigint {
  // 大写转换专用：字符串全精度 BigInt（不设 MAX_SAFE 界，只受 9999 万亿上限）
  let s = String(v ?? '').trim().replace(/[,_\s￥元]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new CalcError('AMOUNT_INVALID', `金额格式非法：${v}`);
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  const [intPart, decPart = ''] = body.split('.');
  const cents = BigInt(intPart) * 100n + BigInt((decPart + '00').slice(0, 2));
  return neg ? -cents : cents;
}

const CALC_IDS = Object.keys(CALCS);

/** RPC 分派（POST /rpc {method, params}；任意方法不在册=具名拒）。 */
export function calcRpc(method: unknown, params: unknown): CalcResult {
  const fn = CALCS[String(method ?? '')];
  if (!fn) {
    throw new CalcError('CALC_NOT_FOUND', `未知计算器：${method}（闭集清单见 registry；任意方法不在册=具名拒）`);
  }
  return fn((params ?? {}) as Record<string, unknown>);
}

/** 计算器清单（binding 版本+闭集+U 槽具名 UNKNOWN 注记）。 */
export function calcRegistry() {
  return {
    binding_version: 'legalcalc-transition/1',
    owner: 'product',
    calculators: [
      { id: 'court_fee.court_fee', name: '诉讼费（财产案件受理费，分段累进）', source: SOURCES.court_fee },
      { id: 'court_fee.preservation', name: '财产保全申请费（5000 元上限）', source: SOURCES.preservation },
      { id: 'interest.delay', name: '迟延履行加倍部分债务利息（日万分之1.75）', source: SOURCES.delay },
      { id: 'labor.severance', name: '经济补偿 N / N+1 / 2N（含三倍封顶+12 年）', source: SOURCES.severance },
      { id: 'labor.overtime', name: '加班费三档（150%/200%/300%）', source: SOURCES.overtime },
      { id: 'labor.wage_arrears', name: '欠薪差额（算术暂算）', source: SOURCES.wage_arrears },
      { id: 'civil.penalty', name: '违约金试算（算术暂算，不代判酌减）', source: SOURCES.penalty },
      { id: 'interest.segmented', name: '分段计息（裸分段过渡档，利率须调用方提供）', source: SOURCES.interest },
      { id: 'lawyer.contingency_fee', name: '风险代理费上限（五档 18%-6%，冲突并列）', source: SOURCES.contingency },
      { id: 'amount.words', name: '金额大写（F108 机制等量自写）', source: SOURCES.amount_words },
    ],
    u_slots_note: '九族 U01/U02/U03 三槽名称 UNKNOWN（12 号文冻结 CALC_SCOPE_U0x_NAME_UNKNOWN，不凑数）；工伤赔偿/交通人损/人身损害=地区年度数据依赖，本轮未入族（评估书 2.4）',
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export function createLegalCalcModule(): RuntimeModule {
  const module: RuntimeModule = {
    name: LEGAL_CALC_MODULE_NAME,
    apply(ctx: ModuleContext) {
      // GET /registry —— 计算器清单（闭集+规则源+U 槽具名注记）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.legal.calc/registry',
        handler: () => calcRegistry(),
      });
      // POST /rpc —— {method, params} 分派（计算器层错误统一 validation_error 400）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.legal.calc/rpc',
        handler: (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          try {
            return calcRpc(b.method, b.params);
          } catch (e) {
            if (e instanceof CalcError) throw new RuntimeApiError('validation_error', e.message, 400, { engine_code: e.code });
            throw e;
          }
        },
      });
    },
  };
  return module;
}

export { CALC_IDS };

/** 宿主装配（http-server / 探针共用）。失败即抛。 */
export function mountLegalCalcModule(router: Router): { host: ModuleHost } {
  const services = new ServiceRegistry();
  const host = new ModuleHost({ services, router });
  host.register(createLegalCalcModule());
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `legal calc module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host };
}
