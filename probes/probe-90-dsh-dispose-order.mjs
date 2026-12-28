#!/usr/bin/env node
/**
 * probe-90-dsh-dispose-order — PIT #90（RV-43）票面验收：shim effect 跨插件
 * 按挂载逆序卸载（与 ModuleHost 逆序同构）。
 *
 * 票面判定（静态锚，L2B-004）：
 *   Map 按首次插入顺序迭代，列表内部倒序不改变插件之间的正序——shim 层
 *   disposeAll 跨插件 A→B，契约（module-contract §2「一次性启动 → 逆序
 *   dispose」）对应 B→A；与 ModuleHost 的 reverse 形成两个独立序列。
 *
 * 修法（runtime/src/host/dsh/host.ts disposeAll）：shimDisposers 键序反转后
 *   迭代（[...keys].reverse()）——跨插件 B→A、插件内部仍注册逆序；单 disposer
 *   异常 warn 不拦、clear/其余清空通路原样。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 DshPluginHost 进程内直驱
 * （真 Store/EventBus/gates，probe-b2 姿态；合成插件零配额零外网，全程合成
 * 材料）。
 *
 * 运行：node probes/probe-90-dsh-dispose-order.mjs（全绿 exit 0；破线 exit 1）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-90-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-90-dsh-dispose-order'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { openStore } = await import(pathToFileURL(join(RT_BUILD, 'store', 'db.js')).href);
const { EventBus } = await import(pathToFileURL(join(RT_BUILD, 'server', 'events.js')).href);
const { ApprovalGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
const { UserInputGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'user-input-gate.js')).href);
const { DshPluginHost } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'host.js')).href);
check('boot/import', '真编译产物 store/events/gates/host 导入成功', typeof DshPluginHost === 'function');

// ---------------------------------------------------------------------------
// 2) W 段：源码钉（键序反转迭代在位）
// ---------------------------------------------------------------------------
console.log('== 2) W pins on host.ts ==');
{
  const src = read(join(RUNTIME, 'src', 'host', 'dsh', 'host.ts'));
  check('W/键序反转', 'disposeAll 对 shimDisposers 键序 [..keys].reverse() 迭代（跨插件逆序）',
    src.includes('[...this.shimDisposers.keys()].reverse()'));
  check('W/列表内倒序在位', '插件内部注册逆序（i-- 循环）原样', /\[\.\.\.this\.shimDisposers\.keys\(\)\]\.reverse\(\)[\s\S]{0,200}i = list\.length - 1; i >= 0; i--/.test(src));
}

// ---------------------------------------------------------------------------
// 3) 票面锚：A、B 两插件各挂 effect，disposeAll 卸载序 = B→A（跨插件逆序）
// ---------------------------------------------------------------------------
console.log('== 3) ticket anchor: cross-plugin dispose order B->A ==');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-90-'));
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const host = new DshPluginHost({ dataDir, store, bus, gate, userInputGate, approvalPolicy: 'auto' });

const mkPluginDir = (root, name, code, patchId) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${patchId}\n      name: '${name}'\n`);
  writeFileSync(join(dir, 'index.js'), code);
  return dir;
};

const disposeSeq = (globalThis.__p90Seq = []);
{
  // A：两个 effect（内部还应注册逆序 = e1 先挂后卸）
  const dirA = mkPluginDir(dataDir, 'probe90-a', `
    export const name = 'probe90-a';
    export const inject = [];
    export function apply(ctx) {
      ctx.effect(() => () => { globalThis.__p90Seq.push('A/e1'); });
      ctx.effect(() => () => { globalThis.__p90Seq.push('A/e2'); });
    }
  `, 'p90a');
  const rowsA = await host.mountPackage(dirA);
  check('A/started', '插件 A 挂载 started', rowsA[0]?.status === 'started', rowsA[0]?.status);
  // B：一个 effect
  const dirB = mkPluginDir(dataDir, 'probe90-b', `
    export const name = 'probe90-b';
    export const inject = [];
    export function apply(ctx) {
      ctx.effect(() => () => { globalThis.__p90Seq.push('B/e1'); });
    }
  `, 'p90b');
  const rowsB = await host.mountPackage(dirB);
  check('B/started', '插件 B 挂载 started（晚于 A 挂载）', rowsB[0]?.status === 'started', rowsB[0]?.status);
  // C：一个 disposer 会抛的插件（异常不拦全清）
  const dirC = mkPluginDir(dataDir, 'probe90-c', `
    export const name = 'probe90-c';
    export const inject = [];
    export function apply(ctx) {
      ctx.effect(() => () => { globalThis.__p90Seq.push('C/e1'); throw new Error('disposer-boom'); });
    }
  `, 'p90c');
  const rowsC = await host.mountPackage(dirC);
  check('C/started', '插件 C（退役即抛 disposer）挂载 started', rowsC[0]?.status === 'started', rowsC[0]?.status);

  const order = host.disposeAll();
  check('锚/跨插件逆序', 'disposeAll shim 卸载序 = C→B→A（跨插件挂载逆序；原缺陷=A→B→C 正序）',
    JSON.stringify(disposeSeq.filter((s) => /\/e1$/.test(s))) === JSON.stringify(['C/e1', 'B/e1', 'A/e1']),
    JSON.stringify(disposeSeq));
  check('锚/插件内逆序', '插件 A 内部两 effect 卸载序 = e2→e1（注册逆序，契约同构）',
    disposeSeq.indexOf('A/e2') < disposeSeq.indexOf('A/e1'), JSON.stringify(disposeSeq));
  check('锚/ModuleHost同构', 'ModuleHost 退役序同为挂载逆序（两序列不再互相独立正序）',
    JSON.stringify(order) === JSON.stringify(['juscite.bridge.probe90-c', 'juscite.bridge.probe90-b', 'juscite.bridge.probe90-a']),
    JSON.stringify(order));
  check('锚/异常不拦', 'C 的 disposer 抛错被吞为 warn，不拦 B/A 的退役（全清仍完成）',
    disposeSeq.length === 4, JSON.stringify(disposeSeq));
}
process.exit(finish('probe-90-dsh-dispose-order'));
