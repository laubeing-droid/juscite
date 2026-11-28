#!/usr/bin/env node
/**
 * probe-89-manifest-null-named-error — PIT #89（RV-42）票面验收：package.json
 * 根值为 null 时错误消息不得解引用 name 丢失 bridge_bad_manifest。
 *
 * 票面判定（复现锚 MANIFEST-03）：
 *   ①package.json=null（可解析 JSON）→ 缺名守卫的具名错误消息解引用
 *     manifest.name → 抛 TypeError "Cannot read properties of null (reading
 *     'name')"，业务码 bridge_bad_manifest 丢失；
 *   ②预期=所有普通缺失 name 的 manifest 结构错误归 bridge_bad_manifest；
 *   ③对照样本：坏 JSON / 空对象均正常返回 bridge_bad_manifest（原语义保持）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 readBundleManifest 直驱
 * （读取+结构守卫段=兼容判定之前的面，票面「仅运行兼容判定之前的读取/结构
 * 守卫」同姿态；合成临时包目录，零插件装载零外网）。
 *
 * 运行：node probes/probe-89-manifest-null-named-error.mjs（全绿 exit 0；破线 exit 1）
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
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-89-${process.pid}`);

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-89-manifest-null-named-error'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {} });

const { readBundleManifest } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'wire', 'manifest.js')).href);
const { DshBridgeError } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'errors.js')).href);

const work = mkdtempSync(join(tmpdir(), 'juscite-probe-89-'));
let seq = 0;
function pkgWith(packageJsonText) {
  const dir = join(work, `pkg-${++seq}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), packageJsonText);
  return dir;
}
/** 读包 manifest 并把结果归一为 { thrown, isDsh, code, name, message }。 */
async function verdict(pkgDir) {
  try {
    const out = readBundleManifest(pkgDir);
    return { thrown: false, out };
  } catch (err) {
    return {
      thrown: true,
      isDsh: err instanceof DshBridgeError,
      code: err?.code ?? null,
      name: err?.name ?? null,
      message: String(err?.message ?? err),
    };
  }
}

// ---------------------------------------------------------------------------
// 2) 票面锚：package.json 根值 null
// ---------------------------------------------------------------------------
console.log('== 2) ticket anchor: package.json root = null (MANIFEST-03) ==');
{
  const dir = pkgWith('null');
  const v = await verdict(dir);
  check('M1/named-not-typeerror', '①root=null → 具名 bridge_bad_manifest（修复前=TypeError 丢业务码）', v.thrown === true && v.isDsh === true && v.code === 'bridge_bad_manifest', JSON.stringify({ name: v.name, code: v.code }));
  check('M2/not-deref', '①错误名不再是 TypeError "reading \'name\'"', !(v.message ?? '').includes("reading 'name'"), v.message?.slice(0, 90));
}

// ---------------------------------------------------------------------------
// 3) 对照样本（原语义保持）
// ---------------------------------------------------------------------------
console.log('== 3) control samples: bad JSON / empty object / empty name ==');
{
  const badJson = await verdict(pkgWith('{not json'));
  check('M3/bad-json', '②对照：坏 JSON → bridge_bad_manifest（原语义）', badJson.thrown && badJson.isDsh && badJson.code === 'bridge_bad_manifest', badJson.code);

  const emptyObj = await verdict(pkgWith('{}'));
  check('M4/empty-object', '③对照：空对象 → bridge_bad_manifest（原语义；消息不再含 undefined 解引用）', emptyObj.thrown && emptyObj.isDsh && emptyObj.code === 'bridge_bad_manifest' && !(emptyObj.message ?? '').includes('undefined'), emptyObj.message?.slice(0, 90));

  const emptyName = await verdict(pkgWith('{"name": ""}'));
  check('M5/empty-name', '③对照：空白 name → bridge_bad_manifest（原语义）', emptyName.thrown && emptyName.isDsh && emptyName.code === 'bridge_bad_manifest', emptyName.message?.slice(0, 90));

  const numRoot = await verdict(pkgWith('42'));
  check('M6/number-root', '③扩档：根值数字（非对象）→ bridge_bad_manifest 具名拒', numRoot.thrown && numRoot.isDsh && numRoot.code === 'bridge_bad_manifest', numRoot.code);

  const arrRoot = await verdict(pkgWith('[1,2]'));
  check('M7/array-root', '③扩档：根值数组 → bridge_bad_manifest 具名拒', arrRoot.thrown && arrRoot.isDsh && arrRoot.code === 'bridge_bad_manifest', arrRoot.code);
}

// ---------------------------------------------------------------------------
// 4) 回归：合法 bundle 结构守卫全通（读取+结构面完整走通，兼容面放行）
// ---------------------------------------------------------------------------
console.log('== 4) regression: valid minimal bundle passes the read+structure guard ==');
{
  const dir = pkgWith(JSON.stringify({ name: 'synth-plugin-89', version: '1.0.0', dsh: { channel: 'public', bundle: { patch: 'patch.json' } } }));
  const v = await verdict(dir);
  check('R1/valid-passes', '回归：合法最小 bundle → 不抛、返回 manifest（结构守卫全通；engines/peer 未声明=兼容放行）', v.thrown === false && v.out?.manifest?.name === 'synth-plugin-89' && typeof v.out?.pkgDir === 'string', JSON.stringify({ name: v.out?.manifest?.name }));
}

// ---------------------------------------------------------------------------
// 5) 源码面钉
// ---------------------------------------------------------------------------
const src = readFileSync(join(RUNTIME, 'src', 'host', 'dsh', 'wire', 'manifest.ts'), 'utf8');
check('W1/pin', 'W 钉：缺名消息不再解引用 manifest.name（#89 注记 + pkgDir 锚）', src.includes('#89（RV-42）') && src.includes('package at ${pkgDir} has no name') && !src.includes('`package ${manifest.name} has no name`'), '源码含 #89 注记 + pkgDir 锚 + 旧解引用消息已移除');

rmSync(work, { recursive: true, force: true });
process.exit(finish('probe-89-manifest-null-named-error'));
