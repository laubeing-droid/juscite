#!/usr/bin/env node
/**
 * probe-66-severance-cap-extra-half — PIT #66（RV-19）票面验收：三倍封顶分支
 * 把半月份额纳入「最高 12 年」比较——12 年+不足六个月余段触顶时按 12 个月给付。
 *
 * 票面锚（L2A-05/L3-002/CALC-12，两路独立）：
 * ①封顶基数 3000、12 年 1 个月 → 原 37500.00（12.5×3000），依函数自述「最高
 *   12 年」应=36000.00；
 * ②封顶基数 30000、12 年 3 个月 → 原 375000.00，应=360000.00。
 * 原条件 `capped && yearsCount > 12` 漏掉 yearsCount===12 && extraHalf===1 档。
 *
 * 修法（runtime/src/modules/legal-calc.ts）：封顶条件改为
 * `capped && (yearsCount > 12 || (yearsCount === 12 && extraHalf === 1))`，
 * 触顶时 yearsCount=12、extraHalf=0（原样）。
 *
 * 运行：node probes/probe-66-severance-cap-extra-half.mjs（全绿 exit 0）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-66-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-66-severance-cap-extra-half'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { calcRpc, CalcError } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'legal-calc.js')).href);
const sev = (p) => calcRpc('labor.severance', p);

console.log('== 2) 票面锚：封顶 12 年 1 个月 → 36000 ==');
{
  const out = sev({ monthly_wage_yuan: '10000', avg_wage_yuan: '1000', hire_date: '2014-01-01', end_date: '2026-02-01' });
  check('66/anchor-amount', '12 年 1 个月封顶 n_yuan=36000.00（原缺陷=37500.00=12.5×3000）', out.n_yuan === '36000.00', out.n_yuan);
  check('66/anchor-base', '封顶基数=3000.00', out.breakdown[0]['基数元'] === '3000.00', out.breakdown[0]['基数元']);
  check('66/anchor-note', '封顶注记在位', out.notes.some((n) => n.includes('支付年限最高 12 年')), out.notes.join('|').slice(0, 120));
}
console.log('== 3) 票面锚 CALC-12：封顶 12 年 3 个月 → 360000 ==');
{
  const out = sev({ monthly_wage_yuan: '30001', avg_wage_yuan: '10000', hire_date: '2013-01-01', end_date: '2025-04-01' });
  check('66/calc12', '12 年 3 个月封顶 n_yuan=360000.00（原缺陷=375000.00）', out.n_yuan === '360000.00', out.n_yuan);
}
console.log('== 4) 边界与回归 ==');
{
  const exact12 = sev({ monthly_wage_yuan: '30001', avg_wage_yuan: '10000', hire_date: '2013-01-01', end_date: '2025-01-01' });
  check('66/exact-12y', '满 12 年整封顶=360000.00（12.0 份额，不受新条件影响）', exact12.n_yuan === '360000.00', exact12.n_yuan);
  const over12 = sev({ monthly_wage_yuan: '30001', avg_wage_yuan: '10000', hire_date: '2013-01-01', end_date: '2025-09-01' });
  check('66/over-12y', '12 年 8 个月封顶=360000.00（原 >12 分支路径不变）', over12.n_yuan === '360000.00', over12.n_yuan);
  const under12 = sev({ monthly_wage_yuan: '30001', avg_wage_yuan: '10000', hire_date: '2014-09-01', end_date: '2026-08-01' });
  check('66/under-12y', '11 年 11 个月封顶（yearsCount=12 无余段）=360000.00', under12.n_yuan === '360000.00', under12.n_yuan);
  const uncapped = sev({ monthly_wage_yuan: '10000', hire_date: '2014-01-01', end_date: '2026-02-01' });
  check('66/uncapped-face', '无 avg_wage_yuan 不封顶：12 年 1 个月=125000.00（封顶分支零触碰）', uncapped.n_yuan === '125000.00', uncapped.n_yuan);
  const days65 = sev({ monthly_wage_yuan: '30001', avg_wage_yuan: '10000', hire_date: '2013-01-01', end_date: '2025-01-04' });
  check('66/with-65-days', '#65 联动：12 年整+余 3 天封顶=360000.00（余段半月份额一并计入比较）', days65.n_yuan === '360000.00', days65.n_yuan);
  const err = (() => { try { sev({ monthly_wage_yuan: '10000', avg_wage_yuan: 'x', hire_date: '2020-01-01', end_date: '2026-01-01' }); return null; } catch (e) { return e; } })();
  check('66/rate-invalid', '非法社平工资仍具名拒', err instanceof CalcError && err.code === 'AMOUNT_INVALID', String(err));
}
console.log('== 5) W 钉：实现面具名 ==');
{
  const src = [read(join(RUNTIME, 'src', 'modules', 'legal-calc.ts')), read(join(RUNTIME, 'src', 'modules', 'legal-calc-engine.ts'))].join('\n');
  check('pin/condition', '封顶条件含 yearsCount===12 && extraHalf===1 档', /yearsCount > 12 \|\| \(yearsCount === 12 && extraHalf === 1\)/.test(src));
}
process.exit(finish('probe-66-severance-cap-extra-half'));
