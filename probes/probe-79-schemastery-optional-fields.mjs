#!/usr/bin/env node
/**
 * probe-79-schemastery-optional-fields — PIT #79（RV-32）票面验收：schemastery
 * shim 未设置的内部可选数据属性读取返回 undefined，不再被 Proxy 代理成函数。
 *
 * 票面判定（静态锚）：
 *   ①Proxy 对任何缺失字符串属性返回函数，内部校验依赖 !== undefined 判断
 *     可选项：缺必填字符串被当作有函数默认值（default_ !== undefined 为真
 *     → out[key] = 函数，"required" 不抛）；普通 number 缺 min/step 时函数
 *     参与运算得 NaN 并触发步进错误；
 *   ②建议处置=将未知方法拒绝与内部可选数据属性读取分开。
 *
 * 修法（runtime/dsh-shims/@deepseek-ai/schemastery/index.js）：proxyUnsupported
 *   增 OPTIONAL_INTERNAL_FIELDS（default_/min_/max_/step_）白名单——这四个
 *   尾下划线内部可选属性缺失读取返回 undefined；其余未知属性/方法仍具名抛
 *   bridge_unsupported_config（不近似，面不变）。
 *
 * 被测面：shim 源码直驱（纯 JS 无需构建）+ HEAD runtime 临时 tsc 构建的
 *   DshPluginHost 挂载级行为面（Config.parse 走 staging junction 真 shim，
 *   probe-b2 D9 姿态；合成插件零配额零外网，全程合成材料）。
 *
 * 运行：node probes/probe-79-schemastery-optional-fields.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const SHIM = join(RUNTIME, 'dsh-shims', '@deepseek-ai', 'schemastery', 'index.js');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-79-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) W 段：源码钉（白名单分离在位 + 未知方法拒绝分支原样）
// ---------------------------------------------------------------------------
console.log('== 1) W pins on shim source ==');
{
  const src = read(SHIM);
  check('W/白名单分离', 'OPTIONAL_INTERNAL_FIELDS 白名单分离（内部可选属性 ≠ 未知方法）',
    src.includes("new Set(['default_', 'min_', 'max_', 'step_'])") && src.includes('OPTIONAL_INTERNAL_FIELDS.has(prop)'));
  check('W/未知方法拒绝在位', '未知方法 __unsupported 具名抛错分支原样', src.includes('obj.__unsupported(String(prop))'));
}

// ---------------------------------------------------------------------------
// 2) shim 行为面（直驱）
// ---------------------------------------------------------------------------
console.log('== 2) shim behavior: optional internals read as undefined ==');
const z = (await import(pathToFileURL(SHIM.href ?? SHIM))).default;

// 票面锚①：缺必填字符串（无 default）→ "required" 具名抛错（原缺陷=填入函数不抛）
{
  let threw = null;
  let out = null;
  try {
    out = z.object({ req: z.string() }).parse({});
  } catch (err) { threw = String(err?.message ?? err); }
  check('锚/必填抛错', '缺必填字符串 parse 具名抛 property "req" is required（原缺陷=default_ 代理成函数→被当作有默认值填入不抛）',
    threw !== null && threw.includes('required'), threw ?? JSON.stringify(out));
}
// default 仍在位 + 未设置的 optional 键不被函数填充
{
  const out = z.object({ mode: z.string().default('legacy'), opt: z.string().optional() }).parse({});
  check('锚/default回填', "default('legacy') 回填照常", out.mode === 'legacy', JSON.stringify(out));
  check('锚/optional不填函数', '未设置的 optional 键缺席（原缺陷=被代理函数填入；Object.values 零函数）',
    !('opt' in out) && Object.values(out).every((v) => typeof v !== 'function'), JSON.stringify(out));
  const out2 = z.object({ req: z.string() }).parse({ req: 'a' });
  check('锚/显式值照常', '显式提供值 parse 照常', out2.req === 'a', JSON.stringify(out2));
}
// 票面锚②：number 缺 min/step → 不误入步进分支（原缺陷=min_/step_ 代理成函数→NaN 触发布进错）
{
  let threw = null;
  let out = null;
  try {
    out = z.number().parse(5);
  } catch (err) { threw = String(err?.message ?? err); }
  check('锚/裸number', '无约束 number parse(5) 返回 5（原缺陷=误入步进分支抛 multiple of NaN）',
    threw === null && out === 5, threw ?? String(out));
  const out3 = z.object({ n: z.number() }).parse({ n: 2.5 });
  check('锚/小数照常', '缺约束 number 2.5 照常通过（无 invented 步进）', out3.n === 2.5, JSON.stringify(out3));
}
// min/max/step 真设置时约束仍生效
{
  let threw = null;
  try { z.number().min(1).step(1).max(2147483).parse(2.5); } catch (err) { threw = String(err?.message ?? err); }
  check('锚/step真约束', '真设置 min+step 时 2.5 仍被步进约束拒（约束面不回退）',
    threw !== null && threw.includes('multiple of'), threw ?? '未抛');
  let threw2 = null;
  try { z.number().min(1).parse(0); } catch (err) { threw2 = String(err?.message ?? err); }
  check('锚/min真约束', '真设置 min 时 0 仍被下界拒', threw2 !== null && threw2.includes('>= 1'), threw2 ?? '未抛');
  const ok3 = z.number().min(1).step(1).max(2147483).parse(3);
  check('锚/合法值照常', 'min+step 合法值 3 照常通过', ok3 === 3, String(ok3));
}
// 未知方法拒绝面不因白名单放宽
{
  let threw = null;
  try { z.string().role('x'); } catch (err) { threw = String(err?.message ?? err); }
  check('锚/未知方法拒', "子集外方法 .role() 仍具名拒 bridge_unsupported_config（不近似）",
    threw !== null && threw.includes('bridge_unsupported_config') && threw.includes('.role()'), threw ?? '未抛');
  let threw2 = null;
  try { z.string().strict(); } catch (err) { threw2 = String(err?.message ?? err); }
  check('锚/schema实例未知方法拒', "schema 实例子集外方法（.strict()）仍经 Proxy 具名拒 bridge_unsupported_config（拒绝面不因白名单放宽）",
    threw2 !== null && threw2.includes('bridge_unsupported_config') && threw2.includes('.strict()'), threw2 ?? '未抛');
}
// 基础族回归（union/string/boolean/array）
{
  const u = z.union(['a', 'b']).parse('b');
  const b = z.boolean().parse(false);
  const arr = z.array(z.string()).parse(['x']);
  const neg = (() => { try { z.union(['a', 'b']).parse('c'); return false; } catch { return true; } })();
  check('回归/基础族', 'union/boolean/array parse 照常 + union 精确相等拒', u === 'b' && b === false && arr[0] === 'x' && neg,
    `${u}/${b}/${arr}/${neg}`);
}

// ---------------------------------------------------------------------------
// 3) 挂载级行为面：自带 Config（含无约束 number + default string）的插件挂载
// ---------------------------------------------------------------------------
console.log('== 3) mount-level: plugin Config.parse via staged shim ==');
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-79-schemastery-optional-fields'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

{
  const { openStore } = await import(pathToFileURL(join(RT_BUILD, 'store', 'db.js')).href);
  const { EventBus } = await import(pathToFileURL(join(RT_BUILD, 'server', 'events.js')).href);
  const { ApprovalGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
  const { UserInputGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'user-input-gate.js')).href);
  const { DshPluginHost } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'host.js')).href);
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-79-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
  const userInputGate = new UserInputGate();
  const host = new DshPluginHost({ dataDir, store, bus, gate, userInputGate, approvalPolicy: 'auto' });

  const dir = join(dataDir, 'probe79-cfg');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'probe79-cfg', version: '0.1.0', private: true, type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), "- insert:\n    - id: p79\n      name: 'probe79-cfg'\n");
  // Config = 无约束 number + optional number + default string（票面「不带完整
  // 数值约束的合法数字 schema」+「缺必填字符串」两锚的挂载级合成）
  writeFileSync(join(dir, 'index.js'), `
    import z from '@deepseek-ai/schemastery';
    export const name = 'probe79-cfg';
    export const Config = z.object({
      count: z.number(),
      ratio: z.number().optional(),
      mode: z.string().default('legacy')
    });
    export function apply(ctx, config) {
      globalThis.__p79Config = config;
    }
  `);
  const rows = await host.mountPackage(dir, { config: { count: 3 } });
  const r = rows[0];
  check('挂载/started', '自带 Config（含无约束 number）插件挂载 started（原缺陷=Config.parse 误入步进分支→bridge_unsupported_config failed）',
    r?.status === 'started', `status=${r?.status} reason=${String(r?.reason ?? '-').slice(0, 140)}`);
  const cfg = globalThis.__p79Config;
  check('挂载/config值', "插件收到的 config = {count:3, mode:'legacy'}（default 回填、optional 缺席、零函数值）",
    cfg && cfg.count === 3 && cfg.mode === 'legacy' && !('ratio' in cfg) && Object.values(cfg).every((v) => typeof v !== 'function'),
    JSON.stringify(cfg));
}
process.exit(finish('probe-79-schemastery-optional-fields'));
