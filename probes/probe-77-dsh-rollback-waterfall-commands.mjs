#!/usr/bin/env node
/**
 * probe-77-dsh-rollback-waterfall-commands — PIT #77（RV-30）票面验收：失败
 * 插件的 waterfall 与 commands 登记纳入 disposer 回滚。
 *
 * 票面判定（静态锚）：
 *   ①ctx.on('tools/pre-execute') 与 ctx.commands.register 的两个注册函数只
 *     返回删除闭包，context 没把它们收集进 shimDisposers，也不经 ModuleHost
 *     四面回收；失败 catch 找不到它们；
 *   ②全量 disposeAll 会清表，但单插件失败后其他插件运行期间不摘除（残留
 *     waterfall 对其他调用可见）。
 *
 * 修法（runtime/src/host/dsh/host.ts mountRow 的 registerWaterfall/
 *   registerCommand 闭包）：登记闭包收集进本插件 shimDisposers——失败回滚
 *   随 runShimDisposers(pluginId) 逆序摘除（只摘失败插件自己的）；闭包幂等
 *   （重复调用/回滚后再调=无操作）；disposeAll 全清通路原样。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 DshPluginHost 进程内直驱
 * （真 Store/EventBus/ApprovalGate/UserInputGate，probe-b2 姿态；合成插件
 * 零配额零外网，全程合成材料）。
 *
 * 运行：node probes/probe-77-dsh-rollback-waterfall-commands.mjs（全绿 exit 0；破线 exit 1）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-77-${process.pid}`);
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
  process.exit(finish('probe-77-dsh-rollback-waterfall-commands'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { openStore } = await import(pathToFileURL(join(RT_BUILD, 'store', 'db.js')).href);
const { EventBus } = await import(pathToFileURL(join(RT_BUILD, 'server', 'events.js')).href);
const { ApprovalGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
const { UserInputGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'user-input-gate.js')).href);
const { DshPluginHost } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'host.js')).href);
check('boot/import', '真编译产物 store/events/gates/host 导入成功', typeof DshPluginHost === 'function');

// ---------------------------------------------------------------------------
// 2) W 段：源码钉（登记闭包入回滚集 + 幂等闭包在位）
// ---------------------------------------------------------------------------
console.log('== 2) W pins on host.ts ==');
{
  const src = read(join(RUNTIME, 'src', 'host', 'dsh', 'host.ts'));
  const wfBlock = src.slice(src.indexOf('registerWaterfall: (entry) => {'), src.indexOf('registerCommand: (record) => {'));
  const cmdBlock = src.slice(src.indexOf('registerCommand: (record) => {'), src.indexOf('audit: (key, op, outcome, detail) => {'));
  check('W/wf收集', "registerWaterfall 闭包内 collectShimDisposer(pluginId, dispose)（入回滚集）", wfBlock.includes('this.collectShimDisposer(pluginId, dispose)'));
  check('W/cmd收集', "registerCommand 闭包内 collectShimDisposer(pluginId, dispose)（入回滚集）", cmdBlock.includes('this.collectShimDisposer(pluginId, dispose)'));
  check('W/wf幂等', 'waterfall 删除闭包幂等（indexOf >= 0 守卫原样）', wfBlock.includes('if (i >= 0) this.waterfall.splice(i, 1);'));
  check('W/失败catch在位', '失败 catch 等待插件 disposer 收束后记账', src.includes('const cleanupFailures = await this.runShimDisposersAsync(pluginId);'));
}

// ---------------------------------------------------------------------------
// 3) rig + 票面锚：B 失败 → B 的 waterfall/commands 被摘除，A 的原样保留
// ---------------------------------------------------------------------------
console.log('== 3) ticket anchor: failed plugin local registrations removed on rollback ==');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-77-'));
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const host = new DshPluginHost({ dataDir, store, bus, gate, userInputGate, approvalPolicy: 'auto' });
store.createThread({ id: 't77', title: 't77', status: 'idle', mode: 'agent' });
store.createTurn({ id: 'turn_t77', thread_id: 't77', status: 'running' });

const mkPluginDir = (root, name, code, patchId) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '0.1.0', private: true, type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }, null, 2));
  writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${patchId}\n      name: '${name}'\n`);
  writeFileSync(join(dir, 'index.js'), code);
  return dir;
};

const WF_A = (globalThis.__p77WfA = []);
{
  // A：成功插件——waterfall + command + 工具（policy auto 直行）全部在册
  const dirA = mkPluginDir(dataDir, 'probe77-a', `
    import { defineTool } from '@deepseek-ai/dsh-tools';
    export const name = 'probe77-a';
    export const inject = ['tools'];
    export function apply(ctx) {
      ctx.on('tools/pre-execute', (exec, next) => { globalThis.__p77WfA.push(exec?.name); return next(); });
      ctx.commands.register({ name: 'p77-cmd-a' });
      ctx.tools.register(defineTool({ name: 'p77_tool', description: 'A tool', policy: 'auto', execute: async () => ({ ok: true }) }));
    }
  `, 'p77a');
  const rowsA = await host.mountPackage(dirA);
  check('A/started', '成功插件 A 挂载 started', rowsA[0]?.status === 'started', rowsA[0]?.status);
  check('A/wf在册', 'A 的 waterfall 登记在册', host.waterfallEntries('tools/pre-execute').length === 1, String(host.waterfallEntries('tools/pre-execute').length));
  check('A/cmd在册', 'A 的命令在册', host.commandsList().some((c) => c.name === 'p77-cmd-a'), JSON.stringify(host.commandsList()));

  // B：失败插件——先登记 waterfall + command 再抛
  const dirB = mkPluginDir(dataDir, 'probe77-b', `
    export const name = 'probe77-b';
    export const inject = [];
    export function apply(ctx) {
      ctx.on('tools/pre-execute', (exec, next) => { globalThis.__p77WfB.push(exec?.name); return next(); });
      ctx.commands.register({ name: 'p77-cmd-b' });
      throw new Error('boom-after-register');
    }
  `, 'p77b');
  globalThis.__p77WfB = [];
  const rowsB = await host.mountPackage(dirB);
  check('B/failed具名', '失败插件 B 挂载报告 failed 具名', rowsB[0]?.status === 'failed' && String(rowsB[0]?.reason).includes('boom-after-register'), String(rowsB[0]?.reason).slice(0, 120));

  const wfIds = host.waterfallEntries('tools/pre-execute').map((e) => e.pluginId);
  check('锚/Bwf摘除', "失败插件 B 的 tools/pre-execute 登记已摘除（残留会对其他插件调用可见）", !wfIds.includes('juscite.bridge.probe77-b'), JSON.stringify(wfIds));
  check('锚/Awf保留', "成功插件 A 的 waterfall 登记原样（单插件失败不误伤其他插件）", wfIds.includes('juscite.bridge.probe77-a') && wfIds.length === 1, JSON.stringify(wfIds));
  check('锚/Bcmd摘除', '失败插件 B 的命令已摘除', !host.commandsList().some((c) => c.name === 'p77-cmd-b'), JSON.stringify(host.commandsList()));
  check('锚/Acmd保留', '成功插件 A 的命令原样', host.commandsList().some((c) => c.name === 'p77-cmd-a'), JSON.stringify(host.commandsList()));

  // 行为面：跑 A 的工具——waterfall 只剩 A 的监听器被调（B 的残留若在会被调用）
  const run = await host.runPluginTool('p77_tool', {}, { threadId: 't77', mode: 'agent' });
  check('锚/执行面只A', 'A 工具执行走 waterfall 只调 A 的监听器（B 残留摘除的行为直证）',
    run?.module === 'juscite.bridge.probe77-a' && WF_A.length === 1 && WF_A[0] === 'p77_tool' && globalThis.__p77WfB.length === 0,
    `A=${JSON.stringify(WF_A)} B=${JSON.stringify(globalThis.__p77WfB)}`);
}

// ---------------------------------------------------------------------------
// 4) 幂等与全清回归：插件自调删除闭包 + disposeAll 双跑无异常
// ---------------------------------------------------------------------------
console.log('== 4) idempotence and disposeAll regression ==');
{
  const dirC = mkPluginDir(dataDir, 'probe77-c', `
    export const name = 'probe77-c';
    export const inject = [];
    export function apply(ctx) {
      const disposeWf = ctx.on('tools/pre-execute', (exec, next) => next());
      const disposeCmd = ctx.commands.register({ name: 'p77-cmd-c' });
      disposeWf(); // 插件自持删除闭包先行自摘（幂等面：回滚/全清再调=无操作）
      disposeCmd();
      globalThis.__p77CSelfDisposed = true;
    }
  `, 'p77c');
  const rowsC = await host.mountPackage(dirC);
  check('C/started', '自摘插件 C 挂载 started（删除闭包仍返回插件自持）', rowsC[0]?.status === 'started', rowsC[0]?.status);
  check('C/自摘生效', 'C 自调删除闭包后 waterfall/命令摘除', host.waterfallEntries().length === 1 && !host.commandsList().some((c) => c.name === 'p77-cmd-c'),
    `wf=${host.waterfallEntries().length} cmds=${JSON.stringify(host.commandsList())}`);

  const order = host.disposeAll();
  check('终/disposeAll', 'disposeAll 全清通路原样（逆序退役返回）', Array.isArray(order) && order.length >= 3, JSON.stringify(order));
  check('终/清表', 'disposeAll 后 waterfall/命令表清空', host.waterfallEntries().length === 0 && host.commandsList().length === 0,
    `wf=${host.waterfallEntries().length} cmds=${host.commandsList().length}`);
  check('终/零自摘标记丢失', 'C 的自摘标记在位（自调后未抛错）', globalThis.__p77CSelfDisposed === true, String(globalThis.__p77CSelfDisposed));
}
process.exit(finish('probe-77-dsh-rollback-waterfall-commands'));
