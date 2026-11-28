#!/usr/bin/env node
/**
 * probe-78-dsh-inject-face — PIT #78（RV-31）票面验收：ctx.inject 回调收到
 * 与 apply 同一插件 face（受 inject 白名单约束），不是内部 Context 实例。
 *
 * 票面判定（复现锚）：
 *   ①outer face.tools.register = function；inject 回调收内部 this——该类无
 *     tools 成员，回调里 c.tools.register → TypeError: undefined register；
 *   ②reasoning：apply 得到 face；tools 等服务只在 face 的 holder 上，inject
 *     却传内部 this；建议处置=回调使用同一受声明/白名单约束的插件 face。
 *
 * 修法（runtime/src/host/dsh/context.ts inject()）：cb(this.face)——服务键
 *   全在 face holder 上，回调与 apply 拿同一受白名单约束的 face（identity
 *   相等）；holder.inject 适配点同改；白名单校验（requireServiceKey）原样。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 DshPluginContext/DshPluginHost
 * 进程内直驱（真 Store/EventBus/gates，probe-b2 姿态；合成插件零配额零外网，
 * 全程合成材料）。
 *
 * 运行：node probes/probe-78-dsh-inject-face.mjs（全绿 exit 0；破线 exit 1）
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
const RT_BUILD = join(RUNTIME, `.probe-dist-78-${process.pid}`);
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
  process.exit(finish('probe-78-dsh-inject-face'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { openStore } = await import(pathToFileURL(join(RT_BUILD, 'store', 'db.js')).href);
const { EventBus } = await import(pathToFileURL(join(RT_BUILD, 'server', 'events.js')).href);
const { ApprovalGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'approval-gate.js')).href);
const { UserInputGate } = await import(pathToFileURL(join(RT_BUILD, 'server', 'user-input-gate.js')).href);
const { DshPluginHost } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'host.js')).href);
const { createDshPluginContext } = await import(pathToFileURL(join(RT_BUILD, 'host', 'dsh', 'wire', 'ctx-factory.js')).href);
check('boot/import', '真编译产物 store/events/gates/host/ctx-factory 导入成功', typeof createDshPluginContext === 'function');

// ---------------------------------------------------------------------------
// 2) W 段：源码钉（cb(this.face) 在位 + 旧 cb(this) 零残留）
// ---------------------------------------------------------------------------
console.log('== 2) W pins on context.ts ==');
{
  const src = read(join(RUNTIME, 'src', 'host', 'dsh', 'context.ts'));
  check('W/face传递', 'inject() 回调收 cb(this.face)（与 apply 同一 face）', src.includes('cb(this.face);'));
  check('W/旧形零残留', '旧 cb(this) 内部实例传递零残留', !src.includes('cb(this);'));
  check('W/白名单校验在位', 'inject 的 requireServiceKey 白名单校验原样', src.includes("this.requireServiceKey(key, 'ctx.inject')"));
}

// ---------------------------------------------------------------------------
// 3) 票面 L1-002 复现锚（直构 DshPluginContext 姿态）：face.inject 回调里
//    c.tools.register 可用（原缺陷=TypeError: undefined register）且 identity=face
// ---------------------------------------------------------------------------
console.log('== 3) ticket L1-002 anchor: direct DshPluginContext face.inject ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-78-unit-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const registered = [];
  const { ctx, face } = createDshPluginContext({
    pluginId: 'juscite.bridge.probe78-unit',
    inject: ['tools', 'events'],
    bus,
    services: {
      toolsRegister: (definition) => { registered.push(definition?.name); return () => undefined; },
      guardRegister: () => () => undefined,
      approvalRequest: async () => 'rejected',
      questionsAsk: async () => ({ answers: [] }),
      questionsAskTimed: async () => ({}),
      attachmentsPut: undefined,
      attachmentsGetMeta: undefined,
      attachmentsReadContent: undefined,
      webServerRegister: () => () => undefined,
      connectionFetchRegister: () => () => undefined,
      connectionRequestRejection: () => undefined,
      storageDomainOpen: async () => { throw new Error('unused'); },
      workingDirectoryGet: () => dataDir,
      workingDirectoryEnsure: async () => dataDir,
      workingDirectorySet: async () => dataDir,
    },
    collectDisposer: () => undefined,
    registerWaterfall: () => () => undefined,
    registerCommand: () => () => undefined,
    audit: () => undefined,
  });
  check('锚/外层face', '外层 face.tools.register 是函数（票面锚 outer face.tools.register=function）',
    typeof face.tools?.register === 'function', String(typeof face.tools?.register));
  let cbArg = null;
  let threw = null;
  try {
    ctx.face.inject(['tools'], (c) => {
      cbArg = c;
      c.tools.register({ name: 'p78_unit_tool' }); // 原缺陷位：内部实例上 tools undefined → TypeError
    });
  } catch (err) {
    threw = String(err?.message ?? err);
  }
  check('锚/回调无TypeError', 'inject 回调内 c.tools.register 正常执行（原缺陷=TypeError undefined register）',
    threw === null && registered.includes('p78_unit_tool'), threw ?? JSON.stringify(registered));
  check('锚/identity同face', '回调实参与 apply 所得 face identity 相等（同一受白名单约束 face）', cbArg === face, String(cbArg === face));
  // events 键回调面（票面 repro inject=[tools,events] 第二键）
  let eventsOn = null;
  ctx.face.inject(['events'], (c) => { eventsOn = typeof c.events?.on; });
  check('锚/events键', "inject(['events']) 回调内 c.events.on 是函数", eventsOn === 'function', String(eventsOn));
  // 回调 face 仍受声明约束：未注入键具名拒（白名单 face，不因修法放宽）
  let notInjected = null;
  try {
    ctx.face.inject(['tools'], (c) => { void c.approval; });
  } catch (err) {
    notInjected = String(err?.message ?? err);
  }
  check('锚/白名单不放宽', "回调 face 访问未注入键（approval）仍具名拒 bridge_unsupported_service",
    notInjected !== null && notInjected.includes('bridge_unsupported_service'), String(notInjected).slice(0, 140));
}

// ---------------------------------------------------------------------------
// 4) 挂载级行为面：嵌套 inject 写法插件挂载 started + 工具在册
// ---------------------------------------------------------------------------
console.log('== 4) mount-level: nested inject plugin mounts started ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-78-'));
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

  const dir = mkPluginDir(dataDir, 'probe78-inject', `
    import { defineTool } from '@deepseek-ai/dsh-tools';
    export const name = 'probe78-inject';
    export const inject = ['tools', 'events'];
    export function apply(ctx) {
      globalThis.__p78ApplyFace = ctx;
      ctx.inject(['tools'], (c) => {
        globalThis.__p78SameFace = (c === globalThis.__p78ApplyFace);
        c.tools.register(defineTool({ name: 'p78_tool', description: 'nested inject tool', policy: 'auto', execute: async () => ({ ok: true }) }));
      });
      ctx.inject(['events'], (c) => {
        globalThis.__p78EventsOn = typeof c.events?.on === 'function';
        c.events.on('usage', () => {});
      });
    }
  `, 'p78a');
  const rows = await host.mountPackage(dir);
  const mod = 'juscite.bridge.probe78-inject';
  check('挂载/started', '嵌套 inject 写法插件挂载 started（原缺陷=回调 TypeError → failed）',
    rows[0]?.status === 'started', `status=${rows[0]?.status} reason=${String(rows[0]?.reason ?? '-').slice(0, 120)}`);
  check('挂载/工具在册', '嵌套 inject 内注册的工具在 ModuleHost 四面簿记',
    host.moduleHost().toolsOf(mod).some((t) => t.name === 'p78_tool'), JSON.stringify(host.moduleHost().toolsOf(mod).map((t) => t.name)));
  check('挂载/identity', '挂载面回调实参与 apply face identity 相等', globalThis.__p78SameFace === true, String(globalThis.__p78SameFace));
  check('挂载/events键', "挂载面 inject(['events']) 回调 c.events.on 可用", globalThis.__p78EventsOn === true, String(globalThis.__p78EventsOn));

  // 回归：表外键 inject 挂载期具名拒（白名单通路原样）
  const dirNeg = mkPluginDir(dataDir, 'probe78-neg', `
    export const name = 'probe78-neg';
    export const inject = ['llm'];
    export function apply(ctx) { void ctx; }
  `, 'p78b');
  const rowsNeg = await host.mountPackage(dirNeg);
  check('回归/表外键具名拒', "inject ['llm'] 挂载仍具名失败 bridge_unsupported_service（白名单不放宽）",
    rowsNeg[0]?.status === 'failed' && String(rowsNeg[0]?.reason).includes('bridge_unsupported_service'), String(rowsNeg[0]?.reason).slice(0, 140));
}
process.exit(finish('probe-78-dsh-inject-face'));
