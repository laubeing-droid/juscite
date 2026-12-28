#!/usr/bin/env node
/**
 * probe-76-dsh-async-apply — PIT #76（RV-29）票面验收：DSH async apply 被
 * 挂载窗口收束（合法 async apply 不再被同步启动器判失败）。
 *
 * 票面判定（静态锚）：
 *   ①registry.startSync 对 apply 返回 Promise 直接 throw module_bad_decl
 *     → 该模块 failed + rollbackModule，而异步体并未被同步失败流程停止：
 *     await 后阶段照常执行，迟到登记绕过已回滚簿记；
 *   ②该 Promise 没有 await/catch 收束（拒绝=unhandled rejection）。
 *
 * 修法（runtime/src/host/dsh/host.ts mountRow）：挂载改走 async start()
 * （registry.start 逐模块 await mod.apply，registry.ts:182）——合法 async
 *   apply 在挂载窗口内被 await 到收束，await 后注册仍在挂载期（started 前）
 *   完成；拒绝=start 内 rollbackModule 后 failed 具名上报，mountRow catch
 *   补 shim 级回滚（effect disposer/bus tap）不产生 unhandled rejection、
 *   不虚报 started。原「startSync 后补 await applyPromise」补偿链（对 async
 *   apply 恒不可达的死代码）随根因移除。registry.startSync 的原生模块调用
 *   面（全部同步 apply）零变化。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 DshPluginHost 进程内直驱
 * （真 Store/EventBus/ApprovalGate/UserInputGate，probe-b2 姿态；合成插件
 * 零配额零外网，全程合成材料）。
 *
 * 运行：node probes/probe-76-dsh-async-apply.mjs（全绿 exit 0；破线 exit 1）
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

const unhandled = [];
process.on('unhandledRejection', (err) => { unhandled.push(String(err?.message ?? err)); });

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-76-${process.pid}`);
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
  process.exit(finish('probe-76-dsh-async-apply'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { openStore } = await import(pathToFileURL(join(RT_BUILD, 'store', 'db.js')).href);
const { EventBus } = await import(pathToFileURL(join(RT_BUILD, 'server', 'events.js')).href);
const { ApprovalGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
const { UserInputGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'user-input-gate.js')).href);
const { DshPluginHost } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'host.js')).href);
check('boot/import', '真编译产物 store/events/gates/host 导入成功', typeof DshPluginHost === 'function');

// ---------------------------------------------------------------------------
// 2) W 段：源码钉（async start 在位；startSync 补偿链零残留；registry 原样）
// ---------------------------------------------------------------------------
console.log('== 2) W pins on host.ts / registry.ts ==');
{
  const hostSrc = read(join(RUNTIME, 'src', 'host', 'dsh', 'host.ts'));
  const registrySrc = read(join(RUNTIME, 'src', 'host', 'registry.ts'));
  check('W/async-start', 'mountRow 走 await this.host.start({})（async apply 被挂载窗口收束）', hostSrc.includes('await this.host.start({})'));
  check('W/补偿链移除', 'startSync 后补 await applyPromise 死补偿链零残留', !hostSrc.includes('applyPromise'));
  check('W/startSync零残留', 'host.ts 零 startSync 调用（原生模块 startSync 调用面不受影响）', !hostSrc.includes('.startSync('));
  check('W/registry原样', "registry.startSync 的 Promise 拒收面原样（module_bad_decl 语义不动，非 DSH 面零回退）",
    registrySrc.includes('returned a promise from apply - startSync only supports synchronous modules'));
  check('W/registry-await', 'registry.start 逐模块 await mod.apply 在位（收束的机制面）', /async start\(config[\s\S]*?await mod\.apply\((?:ctx|this\.buildContext\(id\)), value/.test(registrySrc));
}

// ---------------------------------------------------------------------------
// 3) rig + 票面锚：合法 async apply → started（原缺陷=failed）且 await 后注册在挂载期收束
// ---------------------------------------------------------------------------
console.log('== 3) ticket anchor: legitimate async apply mounts started ==');
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-76-'));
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

{
  const dir = mkPluginDir(dataDir, 'probe76-async-ok', `
    import { defineTool } from '@deepseek-ai/dsh-tools';
    export const name = 'probe76-async-ok';
    export const inject = ['tools'];
    export async function apply(ctx, config) {
      await new Promise((r) => setTimeout(r, 30));
      ctx.commands.register({ name: 'p76-cmd' });
      ctx.tools.register(defineTool({ name: 'p76_tool', description: 'async-apply probe tool', execute: async () => ({ ok: true }) }));
      globalThis.__p76LateRegistered = true;
    }
  `, 'p76a');
  const rows = await host.mountPackage(dir);
  const r = rows[0];
  check('锚/async-started', '合法 async apply 插件挂载报告 started（原缺陷=startSync 判 failed）',
    r?.status === 'started', `status=${r?.status} reason=${r?.reason ?? '-'}`);
  const mod = 'juscite.bridge.probe76-async-ok';
  check('锚/迟到注册在册', 'await 后注册的工具已在 ModuleHost 四面簿记（挂载期收束，不绕过）',
    host.moduleHost().toolsOf(mod).some((t) => t.name === 'p76_tool'), JSON.stringify(host.moduleHost().toolsOf(mod).map((t) => t.name)));
  check('锚/命令在册', 'await 后登记的命令在宿主命令表', host.commandsList().some((c) => c.name === 'p76-cmd'), JSON.stringify(host.commandsList()));
  check('锚/收束序', 'mountPackage 返回时异步体已执行完（收束序：await 后副作用先于挂载返回）',
    globalThis.__p76LateRegistered === true, String(globalThis.__p76LateRegistered));
}

// ---------------------------------------------------------------------------
// 4) 票面第二锚：async apply 拒绝 → failed 具名 + 回滚收束 + 零 unhandled rejection
// ---------------------------------------------------------------------------
console.log('== 4) ticket anchor 2: rejecting async apply rolls back, no unhandled rejection ==');
{
  const tapCalls = (globalThis.__p76Tap = []);
  const dir = mkPluginDir(dataDir, 'probe76-async-reject', `
    import { defineTool } from '@deepseek-ai/dsh-tools';
    export const name = 'probe76-async-reject';
    export const inject = ['tools', 'events'];
    export async function apply(ctx) {
      ctx.effect(() => () => { globalThis.__p76Cleanup = true; });
      ctx.on('usage', () => { globalThis.__p76Tap.push(1); });
      ctx.tools.register(defineTool({ name: 'p76_dead_tool', description: 'registered pre-await', execute: async () => ({ ok: true }) }));
      await new Promise((r) => setTimeout(r, 30));
      throw new Error('boom-after-await');
    }
  `, 'p76b');
  const rows = await host.mountPackage(dir);
  const r = rows[0];
  check('拒/failed具名', 'async apply 拒绝 → 挂载报告 failed 具名（含原错误文本，不虚报 started）',
    r?.status === 'failed' && String(r?.reason).includes('boom-after-await'),
    `status=${r?.status} reason=${String(r?.reason).slice(0, 120)}`);
  const mod = 'juscite.bridge.probe76-async-reject';
  check('拒/工具回滚', 'await 前登记的工具随失败回滚（ModuleHost 四面回收）',
    host.moduleHost().toolsOf(mod).length === 0, JSON.stringify(host.moduleHost().toolsOf(mod).map((t) => t.name)));
  check('拒/effect清理', 'effect disposer 被失败回滚执行（shim 级补刀）', globalThis.__p76Cleanup === true, String(globalThis.__p76Cleanup));
  bus.emit('t76x', 'usage', {});
  check('拒/tap摘除', 'bus 旁听 tap 摘除（拒绝后 usage 不再投递）', tapCalls.length === 0, String(tapCalls.length));
  check('拒/零unhandled', '零 unhandledRejection（异步体拒绝被 start→mountRow catch 收束）', unhandled.length === 0, JSON.stringify(unhandled));
}

// ---------------------------------------------------------------------------
// 5) 回归：同步 apply 插件与既有通路零漂移
// ---------------------------------------------------------------------------
console.log('== 5) regression: sync plugin via async start unchanged ==');
{
  const dir = mkPluginDir(dataDir, 'probe76-sync-ok', `
    import { defineTool } from '@deepseek-ai/dsh-tools';
    export const name = 'probe76-sync-ok';
    export const inject = ['tools'];
    export function apply(ctx) {
      ctx.tools.register(defineTool({ name: 'p76_sync_tool', description: 'sync apply', execute: async () => ({ ok: true }) }));
    }
  `, 'p76c');
  const rows = await host.mountPackage(dir);
  check('回归/sync-started', '同步 apply 插件经 async start 照常 started',
    rows[0]?.status === 'started' && host.moduleHost().toolsOf('juscite.bridge.probe76-sync-ok').some((t) => t.name === 'p76_sync_tool'),
    `status=${rows[0]?.status}`);
  check('回归/零unhandled', '全程零 unhandledRejection', unhandled.length === 0, JSON.stringify(unhandled));
}
process.exit(finish('probe-76-dsh-async-apply'));
