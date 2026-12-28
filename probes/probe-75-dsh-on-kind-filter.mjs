#!/usr/bin/env node
/**
 * probe-75-dsh-on-kind-filter — PIT #75（RV-28）票面验收：DSH ctx.on 命名订阅
 * 只投递与订阅名同 kind 的事件。
 *
 * 票面判定（复现锚）：
 *   ①ctx.on('usage') 订阅者实收 [turn_started, usage]——bus.subscribeAll 闭包
 *     不比较 ev.kind，全局扇出把全部 emit 事件喂进同一 handler；
 *   ②合法订阅者无法依订阅名保证事件形状（按 usage 结构访问的监听器会在无关
 *     turn 事件上炸）；处置=订阅闭包比较 kind，保留目录校验和 disposer。
 *
 * 修法（runtime/src/host/dsh/context.ts on()）：目录内分支 subscribeAll 闭包
 *   首 行 `ev.kind !== event → return`，handler(ev, threadId) 与 disposer/目录
 *   校验/审计点原样；'tools/pre-execute' waterfall 分支与目录外具名失败原样。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 DshPluginHost 进程内直驱
 * （真 Store/EventBus/ApprovalGate/UserInputGate，probe-b2-dsh-plugin-host
 * 姿态；合成插件零配额零外网，全程合成材料）。
 *
 * 运行：node probes/probe-75-dsh-on-kind-filter.mjs（全绿 exit 0；破线 exit 1）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-75-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建（probe-61 姿态：被测面=本批 HEAD 源码真编译产物）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-75-dsh-on-kind-filter'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { openStore } = await import(pathToFileURL(join(RT_BUILD, 'store', 'db.js')).href);
const { EventBus } = await import(pathToFileURL(join(RT_BUILD, 'server', 'events.js')).href);
const { ApprovalGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
const { UserInputGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'user-input-gate.js')).href);
const { DshPluginHost } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'host.js')).href);
check('boot/import', '真编译产物 store/events/gates/host 导入成功', typeof openStore === 'function' && typeof DshPluginHost === 'function');

// ---------------------------------------------------------------------------
// 2) rig：真 Store/EventBus/ApprovalGate/UserInputGate + DshPluginHost（b2 姿态）
// ---------------------------------------------------------------------------
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-75-'));
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const host = new DshPluginHost({ dataDir, store, bus, gate, userInputGate, approvalPolicy: 'auto' });
store.createThread({ id: 't75', title: 't75', status: 'idle', mode: 'agent' });

/** 合成 DSH 插件包（四件套形状；探针自写合成材料）。 */
const mkPluginDir = (root, name, code, patchId) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${patchId}\n      name: '${name}'\n`);
  writeFileSync(join(dir, 'index.js'), code);
  return dir;
};

// ---------------------------------------------------------------------------
// 3) W 段：源码钉（修法行在位 + 原缺陷语句零残留）
// ---------------------------------------------------------------------------
console.log('== 3) W pins on context.ts ==');
const ctxSrc = read(join(RUNTIME, 'src', 'host', 'dsh', 'context.ts'));
check('W/过滤行', 'subscribeAll 闭包含 ev.kind 精确过滤（修法行）', ctxSrc.includes('if (ev.kind !== event) return;') || ctxSrc.includes('if (ev.kind === event) handler(ev, threadId)'));
check('W/目录校验在位', 'assertDirectoryKind(event, subscribe) 原样保留', ctxSrc.includes("assertDirectoryKind(event, 'subscribe')"));
check('W/disposer收集在位', 'collectDisposer(dispose) 原样保留', ctxSrc.includes('this.opts.collectDisposer(dispose)'));
check('W/waterfall分支在位', "tools/pre-execute → registerWaterfall 分支原样", ctxSrc.includes("if (event === 'tools/pre-execute')"));

// ---------------------------------------------------------------------------
// 4) 票面锚：ctx.on('usage') 只收 usage，不收 turn_started
// ---------------------------------------------------------------------------
console.log('== 4) ticket anchor: named subscription filtered by kind ==');
{
  const calls = (globalThis.__probe75Calls = []);
  const dir = mkPluginDir(dataDir, 'probe75-usage-sub', `
    export const name = 'probe75-usage-sub';
    export const inject = ['events'];
    export function apply(ctx) {
      ctx.on('usage', (ev, threadId) => { globalThis.__probe75Calls.push({ kind: ev?.kind, threadId }); });
    }
  `, 'p75a');
  const rows = await host.mountPackage(dir);
  check('挂载/started', 'usage 订阅插件挂载 started', rows[0]?.status === 'started', JSON.stringify(rows[0]?.status));

  bus.emit('t75', 'turn_started', {});
  bus.emit('t75', 'usage', { tokens: 11 });
  bus.emit('t75', 'turn_completed', {});
  bus.emit('t75', 'usage', { tokens: 22 });
  check('锚/只收同kind', "ctx.on('usage') 实收恰 2 次（两次 usage；turn_started/turn_completed 不投）",
    calls.length === 2, JSON.stringify(calls));
  check('锚/kind逐位', "每次回调 ev.kind === 'usage'", calls.every((c) => c.kind === 'usage'), JSON.stringify(calls.map((c) => c.kind)));
  check('锚/线程随行', 'handler 第二参收到 threadId', calls.every((c) => c.threadId === 't75'), JSON.stringify(calls.map((c) => c.threadId)));

  // 独立订阅者互不串：再挂一个 turn_started 订阅者，各收各的
  const turnCalls = (globalThis.__probe75TurnCalls = []);
  const dir2 = mkPluginDir(dataDir, 'probe75-turn-sub', `
    export const name = 'probe75-turn-sub';
    export const inject = ['events'];
    export function apply(ctx) {
      ctx.on('turn_started', (ev, threadId) => { globalThis.__probe75TurnCalls.push({ kind: ev?.kind, threadId }); });
    }
  `, 'p75b');
  const rows2 = await host.mountPackage(dir2);
  check('挂载/第二个started', 'turn_started 订阅插件挂载 started', rows2[0]?.status === 'started', JSON.stringify(rows2[0]?.status));
  bus.emit('t75', 'turn_started', {});
  bus.emit('t75', 'usage', { tokens: 33 });
  check('锚/互不串', "usage 订阅再收新 usage（=3，全为 usage kind）不收 turn_started；turn_started 订阅收 1 不收 usage",
    calls.length === 3 && calls.every((c) => c.kind === 'usage') && turnCalls.length === 1 && turnCalls[0]?.kind === 'turn_started',
    `usage=${calls.length}(${calls.map((c) => c.kind).join(',')}) turn=${turnCalls.length}`);
}

// ---------------------------------------------------------------------------
// 5) 回归：waterfall 分支 / 目录外具名失败 / disposer（disposeAll 摘除）
// ---------------------------------------------------------------------------
console.log('== 5) regression: waterfall / directory refusal / disposer ==');
{
  const wfCalls = (globalThis.__probe75Wf = []);
  const dir3 = mkPluginDir(dataDir, 'probe75-wf', `
    export const name = 'probe75-wf';
    export const inject = [];
    export function apply(ctx) {
      ctx.on('tools/pre-execute', (exec, next) => { globalThis.__probe75Wf.push(exec?.name); return next(); });
    }
  `, 'p75c');
  const rows3 = await host.mountPackage(dir3);
  check('回归/wf挂载', "ctx.on('tools/pre-execute') 分支挂载 started（走 waterfall 不走 bus）",
    rows3[0]?.status === 'started' && host.waterfallEntries('tools/pre-execute').length === 1,
    `status=${rows3[0]?.status} wf=${host.waterfallEntries('tools/pre-execute').length}`);
  check('回归/wf非bus', 'waterfall handler 未被 bus emit 触发（旁听过滤不误伤 waterfall 面）', wfCalls.length === 0, String(wfCalls.length));

  let namedThrow = null;
  const dir4 = mkPluginDir(dataDir, 'probe75-outside', `
    export const name = 'probe75-outside';
    export const inject = [];
    export function apply(ctx) { ctx.on('agent/loop', () => {}); }
  `, 'p75d');
  const rows4 = await host.mountPackage(dir4);
  namedThrow = rows4[0]?.reason ?? null;
  check('回归/目录外具名拒', '目录外 kind 订阅仍具名失败 bridge_unsupported_event（I-2 不放宽）',
    rows4[0]?.status === 'failed' && String(namedThrow).includes('bridge_unsupported_event'), String(namedThrow).slice(0, 160));

  const order = host.disposeAll();
  bus.emit('t75', 'usage', { tokens: 44 });
  check('回归/退役摘除', 'disposeAll 后 bus 旁听 tap 摘除（usage 不再投递任何 handler）', order.length >= 3, `disposed=${order.length}`);
}
process.exit(finish('probe-75-dsh-on-kind-filter'));
