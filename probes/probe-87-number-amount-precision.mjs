#!/usr/bin/env node
/**
 * probe-87-number-amount-precision — PIT #87（RV-40）票面验收：数字金额与
 * 字符串金额同一套「最多两位小数」拒收口径——number 2.675 具名拒，不再被
 * toFixed(2) 静默定标成 2.67 参与计算。
 *
 * 票面锚（L3-004/CALC-04）：字符串 "2.675" 被拒（AMOUNT_INVALID），JSON
 * number 2.675 却被改成 2.67 并产生计算回执（2.67 元）——输入表示决定是否
 * 拒绝和计算基数，违反第 46 行自身「超精度=具名拒」约定。
 *
 * 修法（runtime/src/modules/legal-calc.ts）：parseYuanToCents number 分支
 * String(v) 后走与字符串同一套正则校验（toFixed(2) 删除）。
 *
 * 运行：node probes/probe-87-number-amount-precision.mjs（全绿 exit 0）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-87-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-87-number-amount-precision'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { calcRpc, CalcError } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'legal-calc.js')).href);
const arrears = (owed, paid) => { try { return { out: calcRpc('labor.wage_arrears', { owed_yuan: owed, paid_yuan: paid ?? '0' }) }; } catch (e) { return { err: e }; } };

console.log('== 2) 票面锚：number 2.675 具名拒 ==');
{
  const num = arrears(2.675);
  check('87/calc04-number', 'CALC-04：number 2.675 → AMOUNT_INVALID（原缺陷=被定标 2.67 出回执）', num.err instanceof CalcError && num.err.code === 'AMOUNT_INVALID', String(num.err));
  const str = arrears('2.675');
  check('87/control-string', '对照组：字符串 "2.675" 仍 AMOUNT_INVALID（原样）', str.err instanceof CalcError && str.err.code === 'AMOUNT_INVALID', String(str.err));
}
console.log('== 3) 合法数字与边界 ==');
{
  check('87/two-decimals', 'number 2.67 → 2.67（合法两位小数照常）', arrears(2.67).out?.total_yuan === '2.67', JSON.stringify(arrears(2.67)));
  check('87/one-decimal', 'number 2.6 → 2.60', arrears(2.6).out?.total_yuan === '2.60');
  check('87/integer', 'number 100 → 100.00', arrears(100).out?.total_yuan === '100.00');
  check('87/sub-cent', 'number 0.001 → AMOUNT_INVALID（原缺陷=toFixed 静默归 0）', arrears(0.001).err instanceof CalcError && arrears(0.001).err.code === 'AMOUNT_INVALID', String(arrears(0.001).err));
  check('87/neg-precision', 'number -2.675 → AMOUNT_INVALID（负数超精度同口径）', arrears(-2.675).err instanceof CalcError, String(arrears(-2.675).err));
}
console.log('== 4) 回归：既有面不回退 ==');
{
  check('87/exp-huge', 'number 1e21 → AMOUNT_INVALID（原样：toFixed 时代同样拒）', arrears(1e21).err instanceof CalcError, String(arrears(1e21).err));
  check('87/e20-range', 'number 1e20 → AMOUNT_RANGE（两路径同样到达整数安全界检查）', arrears(1e20).err instanceof CalcError && arrears(1e20).err.code === 'AMOUNT_RANGE', String(arrears(1e20).err));
  const sep = arrears('1,000.5');
  check('87/string-separators', '字符串 "1,000.5" → 1000.50（字符串路径零改动）', sep.out?.total_yuan === '1000.50', JSON.stringify(sep.out));
  const yuan = arrears('￥50元');
  check('87/string-cny', '字符串 "￥50元" → 50.00（字符串路径零改动）', yuan.out?.total_yuan === '50.00', JSON.stringify(yuan.out));
  const pres = (() => { try { return calcRpc('court_fee.preservation', { amount_yuan: 100.5 }); } catch (e) { return String(e); } })();
  check('87/pres-number', 'preservation number 100.5 → 30.00（数字入参全族生效）', pres === 'object' || (pres && pres.total_yuan === '30.00'), JSON.stringify(pres).slice(0, 80));
  const nonFinite = arrears(NaN);
  check('87/nan', 'number NaN → AMOUNT_INVALID（Number.isFinite 闸原样）', nonFinite.err instanceof CalcError, String(nonFinite.err));
}
console.log('== 5) W 钉：实现面具名 ==');
{
  const src = [read(join(RUNTIME, 'src', 'modules', 'legal-calc.ts')), read(join(RUNTIME, 'src', 'modules', 'legal-calc-engine.ts'))].join('\n');
  check('pin/no-tofixed', 'parseYuanToCents number 分支无 toFixed', !/typeof v === 'number'[\s\S]{0,120}toFixed/.test(src));
  check('pin/string-v', 'number 分支 s = String(v)（同一套正则校验）', /typeof v === 'number'[\s\S]{0,120}s = String\(v\);/.test(src));
}
process.exit(finish('probe-87-number-amount-precision'));
