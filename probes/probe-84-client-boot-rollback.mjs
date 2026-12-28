#!/usr/bin/env node
/**
 * probe-84-client-boot-rollback — PIT #84（RV-37）票面验收：client 插件 apply
 * 失败后已注册 slot 不再可见、effect 清理函数真正被执行；成功句柄上交会话域。
 *
 * 票面判定（复现锚，L2C-011）：
 *   ①合成插件先 register 侧栏 slot、注册 effect 的 disposer，再抛错 →
 *     failed=1/applied=0，但 slot 残留、cleanupCalls=0；
 *   ②register 返回的移除句柄未自动加入 disposers；disposers 局部数组最终被
 *     丢弃，catch 只记失败——失败插件留下页面/动作和定时器等 effect；
 *   ③补验：合成插件 apply 先注册一个 slot 和一个 interval effect 后抛错；
 *     failed 名单应有插件，页面 slot 应为空，interval 必须被清除。
 *
 * 修法（shell-source/src/renderer/src/slots/plugin-client-boot.ts + AppShell.tsx）：
 *   ①slot 移除句柄自动入按插件生命周期句柄集；②apply 失败逆序清理已创建
 *   资源（slot 移除 + effect disposer）；③成功句柄上交会话域 sessionDisposers，
 *   thread 切换经 resetClientSession 逆序清理并 clearSessionScope（AppShell
 *   thread 切换通路从 clearSessionScope 换 resetClientSession）。
 *
 * 被测面：真源码 transpile 直驱——plugin-client-boot.ts / slot-registry.ts /
 *   dsh-module-loader.ts 三个真文件 tsc 转译后按真实 import 图加载（stub 只
 *   替换 react/react-dom/runtime-client 网络面/SlotOutlet 渲染探针依赖，与票
 *   面 L2C-011 取证方法同构）；slot 注册表与模块加载表为真件。Electron 真
 *   壳集成不在本探针（票面证据强度自认「非 Windows 产品集成」），具名残项。
 *
 * 运行：node probes/probe-84-client-boot-rollback.mjs（全绿 exit 0；破线 exit 1）
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
const SLOTS_DIR = join(REPO_ROOT, 'shell-source', 'src', 'renderer', 'src', 'slots');
const RUNTIME = join(REPO_ROOT, 'runtime');
const TS_LIB = join(RUNTIME, 'node_modules', 'typescript', 'lib', 'typescript.js');
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) W 段：源码钉（按插件句柄 + 失败逆序回滚 + 会话域上交 + slot 句柄自动入集）
// ---------------------------------------------------------------------------
console.log('== 1) W pins on real sources ==');
{
  const boot = read(join(SLOTS_DIR, 'plugin-client-boot.ts'));
  const shell = read(join(REPO_ROOT, 'shell-source', 'src', 'renderer', 'src', 'AppShell.tsx'));
  check('W/按插件句柄', 'boot 循环按插件建 disposers/pluginDisposers（原=全 boot 一只共享数组）', /const (?:pluginDisposers|disposers): Array<\(\) => void> = \[\]/.test(boot));
  check('W/slot句柄入集', 'slots.register 移除句柄自动 disposers.push(remove)', boot.includes('disposers.push(remove)'));
  check('W/失败逆序回滚', 'apply 失败 catch 逆序执行 disposers/pluginDisposers', /for \(let i = (?:pluginDisposers|disposers)\.length - 1; i >= 0; i--\)/.test(boot));
  check('W/成功上交会话域', '成功插件的会话域句柄上交 sessionDisposers', /sessionDisposers\.push\(\.\.\.(?:pluginSessionDisposers|sessionOnly)\)/.test(boot));
  check('W/会话卸载逆序', 'resetClientSession 逆序消费 + clearSessionScope 在位', boot.includes('sessionDisposers.length = 0') && boot.includes('clearSessionScope()'));
  check('W/AppShell换装', 'AppShell thread 切换改调 resetClientSession（原=clearSessionScope）', shell.includes('resetClientSession()') && !shell.includes('clearSessionScope'));
}

// ---------------------------------------------------------------------------
// 2) 真源码 transpile 直驱（stub 只替 react/网络/渲染探针依赖）
// ---------------------------------------------------------------------------
console.log('== 2) transpile real sources ==');
const ts = (await import(pathToFileURL(TS_LIB))).default;
if (!check('ts/加载', 'runtime typescript 库加载成功', typeof ts?.transpileModule === 'function')) {
  process.exit(finish('probe-84-client-boot-rollback'));
}

const blobCodes = new Map();
let blobSeq = 0;
globalThis.Blob = class { constructor(parts) { this.__code = parts[0]; } };
globalThis.URL = {
  createObjectURL: (blob) => { const u = `blob:p84-${++blobSeq}`; blobCodes.set(u, blob.__code); return u; },
  revokeObjectURL: () => undefined,
};
globalThis.window = {};
globalThis.document = {
  createElement: (tag) => ({ tagName: tag, dataset: {}, setAttribute: () => undefined }),
  head: {
    appendChild: (el) => {
      const code = blobCodes.get(el.src);
      if (code) new Function('window', code)(window); // blob script「执行」=真 load 链路
      if (typeof el.onload === 'function') el.onload();
    },
  },
  body: { appendChild: () => undefined },
};

const STUBS = {
  react: { createElement: (...a) => ({ __el: a }) },
  'react-dom': {},
  'react-dom/client': { createRoot: () => ({ render: () => undefined }) },
  'react/jsx-runtime': {},
  'qrcode.react': { QRCodeSVG: () => null },
  // 网络面 stub：runtimeRequest 返回合成 bundles（真实 face 形状 {plugin, platform, code, error}）
  '../agent/runtime-client': {
    rendererRuntimeClient: {
      runtimeRequest: async () => ({
        ok: true,
        status: 200,
        body: JSON.stringify({ bundles: globalThis.__p84Rows }),
      }),
    },
  },
  './SlotOutlet': {},
};

const registry = new Map();
function loadReal(rel, code) {
  const abs = join(SLOTS_DIR, rel);
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec in STUBS) return STUBS[spec];
    let resolved = join(dirname(abs), spec);
    if (!existsSync(resolved) || !resolved.endsWith('.ts')) {
      if (existsSync(`${resolved}.ts`)) resolved = `${resolved}.ts`;
      else resolved = join(resolved, 'index.ts');
    }
    if (!registry.has(resolved)) {
      const { loadReal: _l } = {};
      loadResolved(resolved);
    }
    return registry.get(resolved);
  };
  const out = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  new Function('exports', 'require', 'module', '__filename', out.outputText)(mod.exports, localRequire, mod, abs);
  registry.set(abs, mod.exports);
  return mod.exports;
}
function loadResolved(abs) {
  loadReal(abs.slice(SLOTS_DIR.length + 1), readFileSync(abs, 'utf8'));
}

const slotRegistry = loadReal('slot-registry.ts', read(join(SLOTS_DIR, 'slot-registry.ts')));
loadReal('dsh-module-loader.ts', read(join(SLOTS_DIR, 'dsh-module-loader.ts')));
const boot = loadReal('plugin-client-boot.ts', read(join(SLOTS_DIR, 'plugin-client-boot.ts')));
check('真件/加载', 'slot-registry/dsh-module-loader/plugin-client-boot 真源码 transpile 加载成功',
  typeof slotRegistry.registerSlot === 'function' && typeof boot.bootPluginClientBundles === 'function' && typeof boot.resetClientSession === 'function');

// ---------------------------------------------------------------------------
// 3) 票面锚：失败插件（slot+interval effect 后抛）回滚；成功插件句柄上交会话域
// ---------------------------------------------------------------------------
console.log('== 3) ticket anchor: failed plugin rolled back, interval cleared ==');
const heartbeat = { count: 0 };
const okCleanup = { count: 0 };
const failPlugin = [
  `window.__ModuleLoader__.load({ id: 'dsh-p84-fail', factory: (require) => ({`,
  `  name: 'dsh-p84-fail', inject: ['slots'],`,
  `  apply(ctx) {`,
  `    ctx.slots.inject('sidebar.pages', () => ctx.slots.register({ name: 'sidebar.pages', id: 'p84-slot', key: 'p84' }, () => null));`,
  `    ctx.effect(() => {`,
  `      const timer = setInterval(() => { globalThis.__p84Heartbeat += 1; }, 10);`,
  `      return () => { clearInterval(timer); globalThis.__p84Cleanup += 1; };`,
  `    });`,
  `    throw new Error('boom-after-register');`,
  `  }`,
  `}) });`,
].join('\n');
const okPlugin = [
  `window.__ModuleLoader__.load({ id: 'dsh-p84-ok', factory: (require) => ({`,
  `  name: 'dsh-p84-ok', inject: ['slots'],`,
  `  apply(ctx) {`,
  `    ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({ name: 'conversation.session.header.actions', id: 'p84-ok-slot' }, () => null));`,
  `    ctx.effect(() => {`,
  `      const timer = setInterval(() => {}, 60000);`,
  `      return () => { clearInterval(timer); globalThis.__p84OkCleanup += 1; };`,
  `    });`,
  `  }`,
  `}) });`,
].join('\n');

globalThis.__p84Heartbeat = 0;
globalThis.__p84Cleanup = 0;
globalThis.__p84OkCleanup = 0;
globalThis.__p84Rows = [
  { plugin: 'dsh-p84-fail', platform: 'web', code: failPlugin, error: null },
  { plugin: 'dsh-p84-ok', platform: 'web', code: okPlugin, error: null },
];

const debug = await boot.bootPluginClientBundles();
check('锚/failed名单', "failed 名单含失败插件（boom-after-register 具名）",
  debug.failed.length === 1 && debug.failed[0]?.plugin === 'dsh-p84-fail' && String(debug.failed[0]?.error).includes('boom-after-register'),
  JSON.stringify(debug.failed));
check('锚/applied', 'applied 含成功插件、不含失败插件',
  debug.applied.length === 1 && debug.applied[0] === 'dsh-p84-ok', JSON.stringify(debug.applied));
check('锚/slot空', '失败插件已注册 slot 已回滚（sidebar.pages 快照=0；原缺陷=残留 1）',
  slotRegistry.slotsSnapshot()['sidebar.pages'] === 0, JSON.stringify(slotRegistry.slotsSnapshot()));
check('锚/成功slot在', '成功插件 slot 在册（header.actions=1，失败回滚不误伤）',
  slotRegistry.slotsSnapshot()['conversation.session.header.actions'] === 1, JSON.stringify(slotRegistry.slotsSnapshot()));
check('锚/cleanup执行', '失败插件 effect 清理函数被执行恰 1 次（原缺陷=cleanupCalls=0 只收集从不执行）',
  globalThis.__p84Cleanup === 1, String(globalThis.__p84Cleanup));

// interval 必须被清除：清理后一个观察窗内心跳不再前进（真 clearInterval 直证）
{
  const before = heartbeat.count = globalThis.__p84Heartbeat;
  await new Promise((r) => setTimeout(r, 80));
  check('锚/interval清除', '失败插件 interval 已清除（80ms 观察窗心跳零前进；原缺陷=定时器 effect 残留）',
    globalThis.__p84Heartbeat === before, `before=${before} after=${globalThis.__p84Heartbeat}`);
}

// ---------------------------------------------------------------------------
// 4) 成功句柄交由会话卸载管理：resetClientSession 逆序清理 + 注册表清空
// ---------------------------------------------------------------------------
console.log('== 4) session unmount consumes success handles ==');
{
  check('会话/成功未清', '会话卸载前成功插件 effect 未被清理（okCleanup=0）', globalThis.__p84OkCleanup === 0, String(globalThis.__p84OkCleanup));
  boot.resetClientSession();
  check('会话/slot清空', 'resetClientSession 后 slot 注册表全清（thread 切换语义）',
    Object.values(slotRegistry.slotsSnapshot()).every((v) => v === 0), JSON.stringify(slotRegistry.slotsSnapshot()));
  check('会话/成功清理执行', '成功插件 effect 清理函数在会话卸载时执行（okCleanup=1；原缺陷=句柄无人消费）',
    globalThis.__p84OkCleanup === 1, String(globalThis.__p84OkCleanup));
  boot.resetClientSession();
  check('会话/幂等', 'resetClientSession 重复调用幂等（okCleanup 仍 1，零重复清理）',
    globalThis.__p84OkCleanup === 1, String(globalThis.__p84OkCleanup));
}
process.exit(finish('probe-84-client-boot-rollback'));
