#!/usr/bin/env node
/**
 * probe-65-severance-leftover-half-month — PIT #65（RV-18）票面验收：经济补偿
 * 年限折算携带整月余下的天数段，整年/整月后余的天数按「不满六个月」计半个月
 * 份额，不再被当成整段吃掉。
 *
 * 票面锚（L2A-04/CALC-10/CALC-11，三路交叉）：
 * ①19 日工龄（2026-01-01→2026-01-20）月工资 10000 → 原 n=0.00「0 年整」，
 *   依模块自身 47 条规则应=半月份额 5000；
 * ②一年另一天（2025-01-01→2026-01-02）→ 原 n=10000.00「1 年整」，应=1.5 个月
 *   15000（满一年 1 个月 + 余 1 天不满六个月半个月）。
 *
 * 修法（runtime/src/modules/legal-calc.ts）：serviceHalfMonths 计算整月锚点
 * （入职日+整月数，锚日对不上月末夹取）到解除日的余下天数 extraDays；rem===0
 * 且 extraDays>0 → 计半个月份额并具名「X 年整余 N 天」desc；封顶分支（#66）
 * 不动 12 年内的半月份额语义。
 *
 * 运行：node probes/probe-65-severance-leftover-half-month.mjs（全绿 exit 0）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-65-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-65-severance-leftover-half-month'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { calcRpc, CalcError } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'legal-calc.js')).href);
const sev = (p) => calcRpc('labor.severance', p);

console.log('== 2) 票面锚：CALC-10 19 日工龄 → 半个月 5000 ==');
{
  const out = sev({ monthly_wage_yuan: '10000', hire_date: '2026-01-01', end_date: '2026-01-20' });
  check('65/calc10-amount', 'CALC-10：19 日工龄 n_yuan=5000.00（原缺陷=0.00）', out.n_yuan === '5000.00', out.n_yuan);
  check('65/calc10-years', '计发年限=「0 年 加 0.5 个月」', out.breakdown[0]['计发年限'] === '0 年 加 0.5 个月', out.breakdown[0]['计发年限']);
  check('65/calc10-desc', '折算说明具名余段天数（余 19 天）', String(out.breakdown[0]['折算说明']).includes('余 19 天'), out.breakdown[0]['折算说明']);
}
console.log('== 3) 票面锚：CALC-11 一年另一天 → 1.5 个月 15000 ==');
{
  const out = sev({ monthly_wage_yuan: '10000', hire_date: '2025-01-01', end_date: '2026-01-02' });
  check('65/calc11-amount', 'CALC-11：1 年+1 天 n_yuan=15000.00（原缺陷=10000.00）', out.n_yuan === '15000.00', out.n_yuan);
  check('65/calc11-desc', '折算说明=「1 年整余 1 天，余段不满六个月加计半个月（47 条）」', out.breakdown[0]['折算说明'] === '1 年整余 1 天，余段不满六个月加计半个月（47 条）', out.breakdown[0]['折算说明']);
}
console.log('== 4) 回归：既有整段语义不回退 ==');
{
  const exactYear = sev({ monthly_wage_yuan: '10000', hire_date: '2025-01-01', end_date: '2026-01-01' });
  check('65/exact-year', '满整年（365 天对齐）仍=1 年整 10000.00，无半月份额', exactYear.n_yuan === '10000.00' && exactYear.breakdown[0]['折算说明'] === '1 年整', `${exactYear.n_yuan}/${exactYear.breakdown[0]['折算说明']}`);
  const sixMonths = sev({ monthly_wage_yuan: '10000', hire_date: '2026-01-01', end_date: '2026-07-01' });
  check('65/six-months', '满六个月仍=按一年 10000.00', sixMonths.n_yuan === '10000.00' && sixMonths.breakdown[0]['折算说明'] === '0 年 6 个月，满六个月按一年计（47 条）', `${sixMonths.n_yuan}/${sixMonths.breakdown[0]['折算说明']}`);
  const fiveMonths15d = sev({ monthly_wage_yuan: '10000', hire_date: '2026-01-01', end_date: '2026-06-16' });
  check('65/five-months', '5 个月 15 天仍=半个月 5000.00（原路径不变）', fiveMonths15d.n_yuan === '5000.00', fiveMonths15d.n_yuan);
  const capped65 = sev({ monthly_wage_yuan: '10000', hire_date: '2014-01-01', end_date: '2026-02-01' });
  check('65/uncapped-12y1mo', '未封顶 12 年 1 个月仍=12.5 个月 125000.00（封顶面归 #66 管辖）', capped65.n_yuan === '125000.00', capped65.n_yuan);
  const clampMonthEnd = sev({ monthly_wage_yuan: '10000', hire_date: '2026-01-31', end_date: '2026-02-28' });
  check('65/month-end-clamp', '月末夹取（1-31→2-28）余 28 天=不满六个月 5000.00（原缺陷=0）', clampMonthEnd.n_yuan === '5000.00', clampMonthEnd.n_yuan);
  const twoN = sev({ monthly_wage_yuan: '10000', hire_date: '2025-01-01', end_date: '2026-01-02', multiple: '2n' });
  check('65/2n-face', '2N 面不受影响（15000×2=30000.00）', twoN.total_yuan === '30000.00', twoN.total_yuan);
  const err = (() => { try { sev({ monthly_wage_yuan: '10000', hire_date: '2026-01-20', end_date: '2026-01-01' }); return null; } catch (e) { return e; } })();
  check('65/reverse-date', '解除早于入职仍 DATE_INVALID', err instanceof CalcError && err.code === 'DATE_INVALID', String(err));
}
console.log('== 5) W 钉：实现面具名 ==');
{
  const src = [read(join(RUNTIME, 'src', 'modules', 'legal-calc.ts')), read(join(RUNTIME, 'src', 'modules', 'legal-calc-engine.ts'))].join('\n');
  check('pin/extra-days', 'serviceHalfMonths 返回 extraDays（余段天数）且 rem===0 && extraDays>0 计份额', /const extraDays = e\.d >= h\.d/.test(src) && /rem === 0 && extraDays > 0/.test(src));
}
process.exit(finish('probe-65-severance-leftover-half-month'));
