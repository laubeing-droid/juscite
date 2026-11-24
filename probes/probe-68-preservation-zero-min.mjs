#!/usr/bin/env node
/**
 * probe-68-preservation-zero-min — PIT #68（RV-21）票面验收：保全费零金额
 * （不涉财产情形）落首档「每件 30 元」定额，不再越过最低档回 0。
 *
 * 票面锚（L2A-07）：calcRpc("court_fee.preservation",{amount_yuan:"0"}) →
 * 原 total_yuan="0.00" 且 breakdown=[]——tieredFee 首档 `amountCents <= lower`
 * 在处理 flat 档前 break；模块自述档位标签明写「不超过1000元/不涉财产：
 * 每件30元」，执行结果与内部声明不一致。
 *
 * 修法（runtime/src/modules/legal-calc.ts）：tieredFee 增可选 zeroFlat 参数
 * （{flat_cents,label}），零额 break 点先落定额再退出；preservation 调用传入
 * 首档定额（标签/数额与 PRESERVE_TIERS[0] 同源不双写）；诉讼费面不传=原样。
 *
 * 运行：node probes/probe-68-preservation-zero-min.mjs（全绿 exit 0）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-68-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-68-preservation-zero-min'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { calcRpc, CalcError } = await import(pathToFileURL(join(RT_BUILD, 'modules', 'legal-calc.js')).href);
const pres = (amount) => calcRpc('court_fee.preservation', { amount_yuan: amount });

console.log('== 2) 票面锚：零金额 → 30 元 ==');
{
  const out = pres('0');
  check('68/zero-amount', 'amount_yuan=0 → total_yuan=30.00（原缺陷=0.00）', out.total_yuan === '30.00', out.total_yuan);
  check('68/zero-row', 'breakdown 落定额档：区间标签=「不超过1000元/不涉财产：每件30元」、费用元=30.00', out.breakdown.length === 1 && out.breakdown[0]['区间'] === '不超过1000元/不涉财产：每件30元' && out.breakdown[0]['费用元'] === '30.00', JSON.stringify(out.breakdown));
}
console.log('== 3) 票面 DoD 边界复验：0/1000 元/上限 ==');
{
  check('68/edge-500', '500 元 → 30.00（首档内不变）', pres('500').total_yuan === '30.00');
  check('68/edge-1000', '1000 元（100000 分档界）→ 30.00（原样）', pres('1000').total_yuan === '30.00');
  check('68/edge-100k', '10 万元 → 30+990=1020.00（第二档起累进原样）', pres('100000').total_yuan === '1020.00', pres('100000').total_yuan);
  check('68/edge-cap', '200 万 → 累计 10520 超上限按 5000 元（但书面原样）', pres('2000000').total_yuan === '5000.00', pres('2000000').total_yuan);
  const neg = (() => { try { pres('-1'); return null; } catch (e) { return e; } })();
  check('68/negative', '负金额仍 AMOUNT_INVALID 具名拒', neg instanceof CalcError && neg.code === 'AMOUNT_INVALID', String(neg));
}
console.log('== 4) W 钉：诉讼费面零改动 ==');
{
  const court = calcRpc('court_fee.court_fee', { amount_yuan: '0' });
  check('68/court-fee-unchanged', 'court_fee.court_fee 0 元仍=0.00（tieredFee zeroFlat 为可选参数，诉讼费面不传原样）', court.total_yuan === '0.00', court.total_yuan);
  const court50 = calcRpc('court_fee.court_fee', { amount_yuan: '5000' });
  check('68/court-fee-5000', 'court_fee.court_fee 5000 元（≤1 万档内）=50.00 定额（原样）', court50.total_yuan === '50.00', court50.total_yuan);
  const src = read(join(RUNTIME, 'src', 'modules', 'legal-calc.ts'));
  check('pin/zero-flat', 'tieredFee 可选 zeroFlat 参数 + 首档 break 点前落定额', /zeroFlat\?: \{ flat_cents: bigint; label: string \}/.test(src) && /if \(rows\.length === 0 && zeroFlat\)/.test(src));
  check('pin/preserve-call', 'preservation 调用传 zeroFlat=首档同源（不双写字面量）', /const zeroFlat = \{ flat_cents: PRESERVE_TIERS\[0\]!\.flat_cents!, label: PRESERVE_TIERS\[0\]!\.label \}/.test(src));
  check('pin/marker', '#68 注记在源码面', src.includes('#68'));
}
process.exit(finish('probe-68-preservation-zero-min'));
