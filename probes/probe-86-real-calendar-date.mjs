#!/usr/bin/env node
/**
 * probe-86-real-calendar-date — PIT #86（RV-39）票面验收：费用引擎拒绝不存在
 * 的日历日期（2026-02-30 类），不再吃 Date 自动进位。
 *
 * 票面锚（L3-003/CALC-08/CALC-09）：
 * ①interest.segmented from=2026-02-30 → 原被进位成 03-02（NaN 检查看不见），
 *   回执保留不存在日期并算出 1 日 1.00 元；
 * ②labor.severance hire=2026-02-30 → 原被接受算出 5000.00。
 * 预期=与引擎已定义 DATE_INVALID 及期限引擎反向日期校验一致，具名拒。
 *
 * 修法（runtime/src/modules/legal-calc.ts）：新增 assertRealCalendarDate
 * （逐字段回读比对 UTC 年/月/日）接入 serviceHalfMonths；interest.segmented
 * 的 daysOf 改 realDateMsOf（格式+公历真实性双查）。
 *
 * 运行：node probes/probe-86-real-calendar-date.mjs（全绿 exit 0）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-86-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-86-real-calendar-date'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { calcRpc, CalcError } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'legal-calc.js')).href);
const errOf = (fn) => { try { fn(); return null; } catch (e) { return e; } };

console.log('== 2) 票面锚：2026-02-30 具名拒 ==');
{
  const e1 = errOf(() => calcRpc('labor.severance', { monthly_wage_yuan: '10000', hire_date: '2026-02-30', end_date: '2026-03-31' }));
  check('86/calc09-hire', 'CALC-09：severance 入职 2026-02-30 → DATE_INVALID（原缺陷=5000.00）', e1 instanceof CalcError && e1.code === 'DATE_INVALID', String(e1));
  const e2 = errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [{ from: '2026-02-30', to: '2026-03-03', annual_rate_percent: '36.5', rate_source: 'synthetic fixture' }] }));
  check('86/calc08-segment', 'CALC-08：分段起日 2026-02-30 → DATE_INVALID（原缺陷=1 日 1.00 元）', e2 instanceof CalcError && e2.code === 'DATE_INVALID', String(e2));
  const e3 = errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [{ from: '2026-03-01', to: '2026-02-30', annual_rate_percent: '36.5', rate_source: 'x' }] }));
  check('86/segment-to', '分段止日不存在日同样具名拒', e3 instanceof CalcError && e3.code === 'DATE_INVALID', String(e3));
}
console.log('== 3) 其他不存在日形态 ==');
{
  const e4 = errOf(() => calcRpc('labor.severance', { monthly_wage_yuan: '10000', hire_date: '2026-13-01', end_date: '2027-01-01' }));
  check('86/month-13', '月 13 → DATE_INVALID（正则本就放行，回读比对拦住）', e4 instanceof CalcError && e4.code === 'DATE_INVALID', String(e4));
  const e5 = errOf(() => calcRpc('labor.severance', { monthly_wage_yuan: '10000', hire_date: '2026-01-00', end_date: '2026-02-01' }));
  check('86/day-00', '日 00 → DATE_INVALID', e5 instanceof CalcError && e5.code === 'DATE_INVALID', String(e5));
  const e6 = errOf(() => calcRpc('labor.severance', { monthly_wage_yuan: '10000', hire_date: '2023-02-29', end_date: '2023-03-01' }));
  check('86/non-leap', '平年 2-29 → DATE_INVALID', e6 instanceof CalcError && e6.code === 'DATE_INVALID', String(e6));
}
console.log('== 4) 回归：真实日期面不回退 ==');
{
  const leap = calcRpc('labor.severance', { monthly_wage_yuan: '10000', hire_date: '2024-02-29', end_date: '2024-03-01' });
  check('86/leap-ok', '闰日 2024-02-29 被接受（29 天余段→半月 5000.00，联动 #65）', leap.n_yuan === '5000.00', leap.n_yuan);
  const seg = calcRpc('interest.segmented', { principal_yuan: '1000', segments: [{ from: '2026-03-01', to: '2026-03-03', annual_rate_percent: '36.5', rate_source: 'synthetic fixture' }] });
  check('86/seg-valid', '分段有效日不变：2 日 × 36.5% × 1000/365 = 2.00 元', seg.total_yuan === '2.00', seg.total_yuan);
  const rev = errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [{ from: '2026-03-03', to: '2026-03-01', annual_rate_percent: '36.5', rate_source: 'x' }] }));
  check('86/seg-order', '分段倒序仍 SEG_ORDER_INVALID', rev instanceof CalcError && rev.code === 'SEG_ORDER_INVALID', String(rev));
  const revSev = errOf(() => calcRpc('labor.severance', { monthly_wage_yuan: '10000', hire_date: '2026-03-01', end_date: '2026-02-01' }));
  check('86/sev-order', '解除早于入职仍 DATE_INVALID（原文案）', revSev instanceof CalcError && revSev.code === 'DATE_INVALID' && revSev.message.includes('解除日早于入职日'), String(revSev));
  const badFmt = errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [{ from: '20260301', to: '2026-03-03', annual_rate_percent: '36.5', rate_source: 'x' }] }));
  check('86/bad-format', '非 YYYY-MM-DD 仍 DATE_INVALID', badFmt instanceof CalcError && badFmt.code === 'DATE_INVALID', String(badFmt));
}
console.log('== 5) W 钉：实现面具名 ==');
{
  const src = [read(join(RUNTIME, 'src', 'modules', 'legal-calc.ts')), read(join(RUNTIME, 'src', 'modules', 'legal-calc-engine.ts'))].join('\n');
  check('pin/real-date-helper', 'parseRealCalendarDate/assertRealCalendarDate（逐字段回读比对）在位', /function (?:parseRealCalendarDate|assertRealCalendarDate)/.test(src) && /dt\.getUTCFullYear\(\) !== y/.test(src));
  check('pin/segment-face', '分段面经 parseRealCalendarDate 校验格式+真实性', /parseRealCalendarDate\(String\(seg\.from|const realDateMsOf = \(a: string, what: string\)/.test(src));
}
process.exit(finish('probe-86-real-calendar-date'));
