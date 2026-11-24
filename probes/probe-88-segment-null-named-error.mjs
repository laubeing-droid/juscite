#!/usr/bin/env node
/**
 * probe-88-segment-null-named-error — PIT #88（RV-41）票面验收：分段计息数组
 * 的 null/非对象元素走具名输入校验（CalcError SEGMENT_INVALID → 路由层
 * validation_error 400），不再抛无业务码 TypeError 落 500。
 *
 * 票面锚（L3-005/HTTP-HANDLER-02）：segments:[null] → 原源处理函数抛
 * TypeError "Cannot read properties of null (reading 'annual_rate_percent')"
 * （code=null/status=null），按 http-server 调度静态映射落 500 internal_error
 * ——调用方输入被误归内部故障。预期=RuntimeApiError(validation_error,400)。
 *
 * 修法（runtime/src/modules/legal-calc.ts）：分段循环头部补
 * `seg == null || typeof seg !== 'object' || Array.isArray(seg)` 具名拒。
 *
 * 运行：node probes/probe-88-segment-null-named-error.mjs（全绿 exit 0）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-88-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-88-segment-null-named-error'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const mod = await import(pathToFileURL(join(RT_BUILD, 'modules', 'legal-calc.js')).href);
const { calcRpc, CalcError, mountLegalCalcModule } = mod;
const errOf = (fn) => { try { return { out: fn() }; } catch (e) { return { err: e }; } };
const seg = (x) => errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [x] }));

console.log('== 2) 票面锚：segments:[null] 具名拒 ==');
{
  const r = seg(null);
  check('88/null-segment', 'segments:[null] → CalcError SEGMENT_INVALID（原缺陷=无业务码 TypeError）', r.err instanceof CalcError && r.err.code === 'SEGMENT_INVALID', String(r.err));
  check('88/null-message', '错误信息具名段位与形态（第 1 段非法…收到 null）', r.err instanceof CalcError && r.err.message.includes('第 1 段非法') && r.err.message.includes('null'), r.err?.message);
}
console.log('== 3) 其他非对象形态 ==');
{
  check('88/number-segment', 'segments:[123] → SEGMENT_INVALID（number）', seg(123).err?.code === 'SEGMENT_INVALID' && seg(123).err.message.includes('number'), seg(123).err?.message);
  check('88/array-segment', 'segments:[["x"]] → SEGMENT_INVALID（array）', seg(['x']).err?.code === 'SEGMENT_INVALID' && seg(['x']).err.message.includes('array'), seg(['x']).err?.message);
  check('88/string-segment', 'segments:["text"] → SEGMENT_INVALID（string）', seg('text').err?.code === 'SEGMENT_INVALID', String(seg('text').err));
  check('88/no-typeerror', '任何分段元素形态都不再抛 TypeError（无业务码错误绝迹）', [null, 123, ['x'], 'text', true].every((x) => seg(x).err instanceof CalcError));
}
console.log('== 4) HTTP 面：validation_error 400 ==');
{
  const { Router } = await import(pathToFileURL(join(RT_BUILD, 'server', 'router.js')).href);
  const { RuntimeApiError } = await import(pathToFileURL(join(RT_BUILD, 'contract', 'types.js')).href);
  const router = new Router();
  mountLegalCalcModule(router);
  const resolved = router.resolve('POST', '/v1/juscite.legal.calc/rpc');
  check('88/route-resolved', 'POST /v1/juscite.legal.calc/rpc 路由解析在位', !!resolved && resolved !== 'method_mismatch');
  let err = null;
  try { resolved.handler({}, { params: {}, query: new URLSearchParams() }, { method: 'interest.segmented', params: { principal_yuan: '1000', segments: [null] } }, {}); } catch (e) { err = e; }
  check('88/http-400', '真 Router 分发：null 分段 → RuntimeApiError validation_error 400 + engine_code=SEGMENT_INVALID（票面预期）', err instanceof RuntimeApiError && err.status === 400 && err.code === 'validation_error' && err.details?.engine_code === 'SEGMENT_INVALID', `${err?.status}/${err?.code}/${JSON.stringify(err?.details)}`);
}
console.log('== 5) 回归：分段面既有语义 ==');
{
  const good = errOf(() => calcRpc('interest.segmented', {
    principal_yuan: '1000',
    segments: [
      { from: '2026-01-01', to: '2026-02-01', annual_rate_percent: '10', rate_source: 'synthetic' },
      { from: '2026-02-01', to: '2026-03-01', annual_rate_percent: '5', rate_source: 'synthetic' },
    ],
  }));
  check('88/multi-seg', '双段有效计息不变（1000 元：1 月 31 天×10%→8.49 元 + 2 月 28 天×5%→3.84 元 = 12.33 元）', good.out?.total_yuan === '12.33', good.out?.total_yuan ?? String(good.err));
  check('88/empty', 'segments:[] 仍 SEGMENTS_EMPTY', errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [] })).err?.code === 'SEGMENTS_EMPTY');
  check('88/no-rate', '缺 annual_rate_percent 仍 RATE_REQUIRED', errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [{ from: '2026-01-01', to: '2026-02-01' }] })).err?.code === 'RATE_REQUIRED');
  check('88/bad-order', '倒序段仍 SEG_ORDER_INVALID', errOf(() => calcRpc('interest.segmented', { principal_yuan: '1000', segments: [{ from: '2026-02-01', to: '2026-01-01', annual_rate_percent: '5' }] })).err?.code === 'SEG_ORDER_INVALID');
}
console.log('== 6) W 钉：实现面具名 ==');
{
  const src = read(join(RUNTIME, 'src', 'modules', 'legal-calc.ts'));
  check('pin/guard', '分段循环头部 seg==null/typeof/Array.isArray 具名守卫在位', /if \(seg == null \|\| typeof seg !== 'object' \|\| Array\.isArray\(seg\)\)/.test(src));
  check('pin/guard-first', '守卫先于 annual_rate_percent 读取（源码序）', src.indexOf('SEGMENT_INVALID') < src.indexOf("seg.annual_rate_percent == null"));
  check('pin/marker', '#88 注记在源码面', src.includes('#88'));
}
process.exit(finish('probe-88-segment-null-named-error'));
