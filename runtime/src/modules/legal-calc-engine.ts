/**
 * 法律计算器底座：BigInt 分金额解析、分段累进费、真实公历日校验与金额大写。
 */
export const MAX_SAFE_CENTS = 9007199254740991n;
export const AMOUNT_WORDS_CAP_YUAN = 9999_0000_0000_0000n;

export class CalcError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export type TierRow = Record<string, string | number>;
export type CalcResult = Record<string, unknown>;
export type TierDef =
  | { upper: bigint | null; kind: 'flat'; flat_cents: bigint; label: string }
  | { upper: bigint | null; kind?: undefined; rate: { num: bigint; den: bigint }; label: string };

export const bigintDivRoundHalfUp = (a: bigint, b: bigint): bigint => (2n * a + b) / (2n * b);

export function parseYuanToCents(v: unknown, allowRawBigString = false): bigint {
  let s: string;
  if (!allowRawBigString && typeof v === 'number') {
    if (!Number.isFinite(v)) throw new CalcError('AMOUNT_INVALID', `金额非法：${v}`);
    s = String(v);
  } else {
    s = String(v ?? '').trim().replace(/[,_\s￥元]/g, '');
  }
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) {
    throw new CalcError('AMOUNT_INVALID', allowRawBigString ? `金额格式非法：${v}` : `金额格式非法：${v}（应为最多两位小数的元金额，负数允许）`);
  }
  const neg = s.startsWith('-'), body = neg ? s.slice(1) : s;
  const [intPart, decPart = ''] = body.split('.');
  const cents = BigInt(intPart!) * 100n + BigInt((decPart + '00').slice(0, 2));
  return neg ? -cents : cents;
}

export function centsToYuanString(cents: bigint): string {
  const neg = cents < 0n, abs = neg ? -cents : cents;
  const s = `${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

export function requireNonNegCents(v: unknown, name: string): bigint {
  const c = parseYuanToCents(v);
  if (c < 0n) throw new CalcError('AMOUNT_INVALID', `${name} 不能为负`);
  if (c > MAX_SAFE_CENTS) throw new CalcError('AMOUNT_RANGE', '金额超出整数安全界（>Number.MAX_SAFE_INTEGER 分）');
  return c;
}

export function percentToRational(percentStr: string): { num: bigint; den: bigint } {
  const s = String(percentStr).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new CalcError('RATE_INVALID', `费率百分比非法：${s}`);
  const [i, d = ''] = s.split('.');
  return { num: BigInt(i! + d.padEnd(6, '0')), den: 100000000n };
}

export function tieredFee(
  amountCents: bigint, tiers: readonly TierDef[], zeroFlat?: { flat_cents: bigint; label: string }, feeField = '费用元', includeRate = true,
): { rows: TierRow[]; total: bigint } {
  const rows: TierRow[] = [];
  let lower = 0n, total = 0n;
  for (const t of tiers) {
    if (amountCents <= lower) {
      if (rows.length === 0 && zeroFlat) {
        rows.push({ 区间: zeroFlat.label, [feeField]: centsToYuanString(zeroFlat.flat_cents) });
        total += zeroFlat.flat_cents;
      }
      break;
    }
    const part = (t.upper == null || amountCents < t.upper) ? amountCents - lower : t.upper - lower;
    let fee: bigint;
    if (t.kind === 'flat') {
      fee = t.flat_cents;
      rows.push({ 区间: t.label, [feeField]: centsToYuanString(fee) });
    } else {
      fee = bigintDivRoundHalfUp(part * t.rate.num, t.rate.den);
      rows.push({ 区间: t.label, 该段金额元: centsToYuanString(part), ...(includeRate ? { 费率: `${t.rate.num}/${t.rate.den}` } : {}), [feeField]: centsToYuanString(fee) });
    }
    total += fee;
    if (t.upper == null) break;
    lower = t.upper;
  }
  return { rows, total };
}

export function parseRealCalendarDate(raw: string, what: string, formatMsg?: string): { y: number; m: number; d: number; ms: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) throw new CalcError('DATE_INVALID', formatMsg ?? `分段日期非法：${raw}（YYYY-MM-DD）`);
  const y = +m[1]!, mo = +m[2]!, d = +m[3]!;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    throw new CalcError('DATE_INVALID', `${what}不是真实公历日：${raw}`);
  }
  return { y, m: mo, d, ms: dt.getTime() };
}

export function serviceHalfMonths(hire: unknown, end: unknown): { full: number; rem: number; extraDays: number; desc: string } {
  const h = parseRealCalendarDate(String(hire ?? ''), '入职日期', '入职/解除日期格式应为 YYYY-MM-DD');
  const e = parseRealCalendarDate(String(end ?? ''), '解除日期', '入职/解除日期格式应为 YYYY-MM-DD');
  if (e.ms < h.ms) throw new CalcError('DATE_INVALID', '解除日早于入职日');
  let months = Math.max(0, (e.y - h.y) * 12 + (e.m - h.m) - (e.d < h.d ? 1 : 0));
  const full = Math.floor(months / 12), rem = months % 12;
  const lastDayPrev = new Date(Date.UTC(e.y, e.m - 1, 0)).getUTCDate();
  const extraDays = e.d >= h.d ? e.d - h.d : lastDayPrev - Math.min(h.d, lastDayPrev) + e.d;
  const desc = rem === 0 && extraDays === 0 ? `${full} 年整`
    : rem === 0 ? `${full} 年整余 ${extraDays} 天，余段不满六个月加计半个月（47 条）`
    : rem >= 6 ? `${full} 年 ${rem} 个月，满六个月按一年计（47 条）`
    : `${full} 年 ${rem} 个月，不满六个月加计半个月（47 条）`;
  return { full, rem, extraDays, desc };
}

const UPPER_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const UPPER_UNITS = ['', '拾', '佰', '仟'];
const UPPER_GROUPS = ['', '万', '亿', '万亿'];

function groupToUpperCn(v: number): string {
  let s = '', zero = false;
  [Math.floor(v / 1000), Math.floor(v / 100) % 10, Math.floor(v / 10) % 10, v % 10].forEach((d, i) => {
    if (d === 0) { zero = s !== ''; return; }
    s += (zero ? '零' : '') + UPPER_DIGITS[d] + UPPER_UNITS[3 - i];
    zero = false;
  });
  return s.replace(/^壹拾/, '拾');
}

export function amountWords(amountCentsBig: bigint): string {
  if (amountCentsBig < 0n) return '负' + amountWords(-amountCentsBig);
  const yuan = amountCentsBig / 100n, fen = amountCentsBig % 100n, jiao = fen / 10n, fenOnly = fen % 10n;
  if (yuan / 10000n > AMOUNT_WORDS_CAP_YUAN / 10000n) throw new CalcError('AMOUNT_WORDS_OVERFLOW', '金额超出大写转换上限（F108：9999 万亿）');
  if (yuan === 0n && jiao === 0n && fenOnly === 0n) return '零元整';
  const groups: number[] = [];
  for (let rest = yuan; rest > 0n; rest /= 10000n) groups.push(Number(rest % 10000n));
  let intText = '';
  for (let gi = groups.length - 1; gi >= 0; gi--) {
    const v = groups[gi]!;
    if (v === 0) continue;
    intText += (intText !== '' && v < 1000 ? '零' : '') + groupToUpperCn(v) + UPPER_GROUPS[gi];
  }
  let out = intText ? `${intText}元` : (jiao === 0n && fenOnly === 0n ? '零元' : '');
  if (jiao === 0n && fenOnly === 0n) return `${out}整`;
  if (jiao === 0n) { if (intText) out += '零'; } else out += `${UPPER_DIGITS[Number(jiao)]}角`;
  return out + (fenOnly === 0n ? '整' : `${UPPER_DIGITS[Number(fenOnly)]}分`);
}

export const CALC_SOURCES: Record<string, { name: string; verify: string; nature: string }> = {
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

export const calculationRef = (calc: string, source: { name: string; verify: string; nature: string }) => ({
  owner: 'product', calculator: calc, source,
  transition_note: '过渡档（owner=product）；JC 解挂后换回 calc.* 直连同形回执（决策台账 2026-10-29 行）',
});
