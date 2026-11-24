#!/usr/bin/env node
/**
 * probe-62-sidecar-spawn-error — PIT #62（R-03）票面验收：sidecar 子进程
 * spawn 失败必须被监听并接入既有 unavailable/启动失败收敛，绝不作为主进程
 * 未捕获异常逸出（原缺陷=runtime 进程退出）。
 *
 * 票面判定（复现锚）：
 *   ①bin 在 resolveBin 时存在、lazy spawn 前被移除 → spawn ENOENT 走
 *     ChildProcess 异步 'error' 事件；原码只装了 'exit' 监听 → 无监听者
 *     → EventEmitter throw 逸出；审计隔离子进程实测 exit=1、unhandled
 *     error event=true、外层 catch 未执行；
 *   ②处置要求：error 路径接入现有 unavailable/启动失败收敛及清理，保留
 *     generation 语义；增加缺失/不可执行内核探针。
 *
 * 修法：start() 内 proc.on('error')——与 'exit' 同款 generation 守卫（gen!==
 * this.generation 不覆盖新 start 已收敛的状态）+同款 exitHandlers 通知
 * （BH-09 语义：缓存 endpoint 一律失效）；spawnFailure promise 与 waitReady
 * 竞速=启动失败快速收敛（不等满 30s 超时）；catch 内 spawn 错误保留 handler
 * 写入的已脱敏 lastError（redact 纪律）。
 *
 * 被测面：HEAD 源码临时 tsc 构建（runtime tsconfig，NodeNext ESM）→ 真编译
 * 产物 dist/delegate/opencode-runtime.js 的 OpencodeSidecar 类直驱：
 *   负1 缺失内核（bin 从未存在）× ensureReady 快速拒绝；
 *   负2 审计夹具原样（bin 构造时在案、ensureReady 前删除）；
 *   负3 失败后实例可复用（不楔死 starting）；
 *   负4 superseded（失败在途时 stop() 抢跑 generation）→ 状态停在 stopped；
 *   正对照 假内核（node serve 假脚本答 /global/health healthy，rig.mjs 同款
 *   姿态自含版）→ ensureReady 成功到 ready，证明 error 接线不破正常路径。
 * 进程级 uncaughtException/unhandledRejection 陷阱全程计数（原缺陷的直接
 * 观测面）。合成材料，零凭据零额度，零外部网络，不启动真实 opencode 内核。
 *
 * 运行：node probes/probe-62-sidecar-spawn-error.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const RT_BUILD = join(RUNTIME, `.probe-dist-62-${process.pid}`);
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

let uncaughtCount = 0;
let unhandledRejectionCount = 0;
process.on('uncaughtException', (err) => {
  uncaughtCount += 1;
  console.log(`  [trap] uncaughtException: ${err?.message ?? err}`);
});
process.on('unhandledRejection', (err) => {
  unhandledRejectionCount += 1;
  console.log(`  [trap] unhandledRejection: ${String(err)}`);
});

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建（runtime NodeNext ESM；outDir 在 runtime/ 内使
//    package.json type:module 作用域覆盖产物）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(finish('probe-62-sidecar-spawn-error'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch { /* best effort */ } });

const { OpencodeSidecar } = await import(pathToFileURL(join(RT_BUILD, 'delegate', 'opencode-runtime.js')).href);
check('boot/import', '真编译产物 opencode-runtime.js 导入成功（OpencodeSidecar 类）', typeof OpencodeSidecar === 'function');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const synthCfg = (dataDir, binPath) => ({
  dataDir,
  binPath,
  providerBaseUrl: 'http://127.0.0.1:1',
  providerApiKey: 'sk-synth-probe-62-not-a-key',
  providerName: 'synthetic',
  model: 'synthetic-model'
});

/** 假内核（rig.mjs FAKE_KERNEL_SRC 自含最小版）：node serve → /global/health healthy */
const FAKE_KERNEL_SRC = `
const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
if (port) {
  require('node:http').createServer((req, res) => {
    if (req.url === '/global/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"healthy":true,"version":"fake-probe-62"}');
      return;
    }
    res.writeHead(404); res.end('{}');
  }).listen(port, '127.0.0.1');
}
setInterval(() => {}, 30000);
`;
function seedFakeKernel(dataDir) {
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, 'serve'), FAKE_KERNEL_SRC, 'utf8');
}

async function expectRejected(promise, { label, maxMs, sidecar, handlers, expectLastError }) {
  const t0 = Date.now();
  let rejected = null;
  try {
    await Promise.race([promise, sleep(maxMs).then(() => 'TIMEOUT')]);
  } catch (err) {
    rejected = err;
  }
  const ms = Date.now() - t0;
  const okFast = rejected !== null && rejected !== 'TIMEOUT' && ms < maxMs;
  check(`${label}-fast-reject`, `ensureReady 快速拒绝（不等满超时；${maxMs}ms 界）`, okFast,
    rejected === 'TIMEOUT' ? 'TIMEOUT (defect: hang)' : `${ms}ms err=${String(rejected?.message ?? rejected).slice(0, 90)}`);
  check(`${label}-state`, `状态收敛 unavailable（gen 守卫内）`, sidecar.getState() === 'unavailable', `state=${sidecar.getState()}`);
  check(`${label}-handlers`, `exitHandlers 已通知（BH-09：缓存 endpoint 失效）`, handlers.fired.length >= 1, `fired=${handlers.fired.length}`);
  check(`${label}-lasterror`, `lastError 具名 spawn 错误（redact 通道）`, expectLastError(), readLastError(sidecar).slice(-120));
  return rejected;
}

// ---------------------------------------------------------------------------
// N1: 缺失内核（bin 从未存在）——原缺陷=进程级 unhandled error event
// ---------------------------------------------------------------------------
console.log('== N1: kernel binary never existed (ENOENT) ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'probe62-n1-'));
  const handlers = { fired: [] };
  const sidecar = new OpencodeSidecar(synthCfg(dataDir, join(dataDir, 'no-such-kernel.exe')));
  sidecar.onExit(() => handlers.fired.push(Date.now()));
  const p = sidecar.ensureReady(15_000);
  const err = await expectRejected(p, {
    label: 'N1', maxMs: 12_000, sidecar, handlers,
    expectLastError: () => /spawn error/i.test(readLastError(sidecar))
  });
  check('N1-message', '拒绝消息具名 ENOENT（bin 路径不可执行）', err !== null && err !== 'TIMEOUT' && /ENOENT|not found/i.test(String(err?.message ?? err)), String(err?.message ?? err).slice(0, 120));
  check('N1-no-uncaught', '进程级 uncaughtException 陷阱零命中（原缺陷：逸出即杀 runtime）', uncaughtCount === 0, `uncaught=${uncaughtCount}`);
}

// ---------------------------------------------------------------------------
// N2: 审计夹具原样——bin 构造时在案、ensureReady 前被移除
// ---------------------------------------------------------------------------
console.log('== N2: audit fixture - bin vanishes between resolve and spawn ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'probe62-n2-'));
  const bin = join(dataDir, 'vanishing-kernel.exe');
  writeFileSync(bin, 'not an executable'); // resolveBin 时在案
  const handlers = { fired: [] };
  const sidecar = new OpencodeSidecar(synthCfg(dataDir, bin));
  sidecar.onExit(() => handlers.fired.push(Date.now()));
  rmSync(bin); // lazy spawn 前移除（审计复现步骤）
  const p = sidecar.ensureReady(15_000);
  const err = await expectRejected(p, {
    label: 'N2', maxMs: 12_000, sidecar, handlers,
    expectLastError: () => /spawn error/i.test(readLastError(sidecar))
  });
  check('N2-message', '拒绝消息具名 ENOENT（消失的 bin）', err !== null && err !== 'TIMEOUT' && /ENOENT|not found/i.test(String(err?.message ?? err)), String(err?.message ?? err).slice(0, 120));
  check('N2-no-uncaught', '进程级 uncaughtException 陷阱零命中', uncaughtCount === 0, `uncaught=${uncaughtCount}`);
}

function readLastError(sidecar) {
  // lastError 是私有字段：以编译产物对象直接读（探针观测面，不经过产品面）
  try { return sidecar.lastError ?? ''; } catch { return ''; }
}

// ---------------------------------------------------------------------------
// N3: 失败后实例可复用（不楔死 starting）
// ---------------------------------------------------------------------------
console.log('== N3: instance reusable after spawn failure ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'probe62-n3-'));
  const sidecar = new OpencodeSidecar(synthCfg(dataDir, join(dataDir, 'never-there.exe')));
  await sidecar.ensureReady(15_000).catch(() => 'rejected-1');
  let secondOutcome = 'resolved'; // 反直觉默认：若第二次意外成功则此值保持
  await sidecar.ensureReady(15_000).catch(() => { secondOutcome = 'rejected'; });
  check('N3-not-wedged', '失败后再次 ensureReady 走新一轮 start（不楔死 starting；仍拒=bin 仍缺）',
    secondOutcome === 'rejected' && sidecar.getState() === 'unavailable', `second=${secondOutcome} state=${sidecar.getState()}`);
}

// ---------------------------------------------------------------------------
// N4: superseded——失败在途时 stop() 抢跑 generation
// ---------------------------------------------------------------------------
console.log('== N4: superseded start (stop() races the spawn error) ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'probe62-n4-'));
  const sidecar = new OpencodeSidecar(synthCfg(dataDir, join(dataDir, 'never-there-n4.exe')));
  const handlers = { fired: [] };
  sidecar.onExit(() => handlers.fired.push(Date.now()));
  // 创建即挂 catch：start 拒绝可能早于 stop() 的 500ms kill 等待——若拒绝后
  // 隔宏任务再挂 catch，会撞 Node 的 unhandledRejection 探测窗（探针伪影，
  // 产品侧 delegate 调用方都是即时 await/catch）
  let caught = null;
  const p = sidecar.ensureReady(15_000).catch((err) => { caught = err; return 'handled'; });
  await sleep(20); // spawn 已发起（error 事件在途或已落）
  await sidecar.stop(); // bump generation
  const outcome = await p;
  check('N4-starting-rejected', '被取代的 start promise 仍拒绝（不悬挂）', outcome === 'handled' && caught !== null,
    `caught=${String(caught?.message ?? caught).slice(0, 80)}`);
  check('N4-final-stopped', "终态 stopped（error 与 stop 竞速两种到达序下收敛一致）", sidecar.getState() === 'stopped', `state=${sidecar.getState()}`);
  check('N4-handlers-notified', 'superseded 路径同样通知 exitHandlers（BH-09）', handlers.fired.length >= 1, `fired=${handlers.fired.length}`);
}

// ---------------------------------------------------------------------------
// P: 正对照——假内核健康路径（error 接线不破正常启动）
// ---------------------------------------------------------------------------
console.log('== P: positive control - fake healthy kernel reaches ready ==');
{
  const dataDir = mkdtempSync(join(tmpdir(), 'probe62-p-'));
  seedFakeKernel(dataDir);
  const sidecar = new OpencodeSidecar(synthCfg(dataDir, process.execPath)); // node.exe 充内核宿主
  const handlers = { fired: [] };
  sidecar.onExit(() => handlers.fired.push(Date.now()));
  let endpoint = null;
  let error = null;
  try {
    endpoint = await Promise.race([sidecar.ensureReady(30_000), sleep(28_000).then(() => 'TIMEOUT')]);
  } catch (err) {
    error = err;
  }
  const ok = endpoint && endpoint !== 'TIMEOUT' && typeof endpoint.baseUrl === 'string';
  check('P1-ready', '假内核 /global/health healthy → ensureReady 解析 ready endpoint（正常路径完好）',
    Boolean(ok), ok ? `baseUrl=${endpoint.baseUrl}` : `error=${String(error ?? error === null ? endpoint : error).slice(0, 90)}`);
  check('P2-state', '终态 ready', sidecar.getState() === 'ready', `state=${sidecar.getState()}`);
  check('P3-no-premature-exit', '正常路径零 exitHandlers 触发（error 监听不误报）', handlers.fired.length === 0, `fired=${handlers.fired.length}`);
  await sidecar.stop();
  check('P4-stop', 'stop() 收敛 stopped（内核进程被清）', sidecar.getState() === 'stopped', `state=${sidecar.getState()}`);
}

// ---------------------------------------------------------------------------
// W: 源码钉（generation 守卫 + 竞速 + redact）
// ---------------------------------------------------------------------------
console.log('== W: source pins ==');
{
  const src = read(join(RUNTIME, 'src', 'delegate', 'opencode-runtime.ts'));
  const errBlock = src.slice(src.indexOf("proc.on('error'"), src.indexOf('try {', src.indexOf("proc.on('error'")));
  check('W1-error-listener', "源码钉：spawn 子进程装 'error' 监听", errBlock.length > 0 && errBlock.includes("proc.on('error'"), "proc.on('error') present");
  check('W2-gen-guard', '源码钉：error 处理器带 generation 守卫（不覆盖新 start 已收敛态）',
    errBlock.includes('if (gen === this.generation)'), 'gen guard present');
  check('W3-dependents-notified', '源码钉：error 处理器通知 exitHandlers（BH-09 语义）',
    errBlock.includes('for (const h of this.exitHandlers) h();'), 'exitHandlers notified');
  check('W4-fast-fail-race', '源码钉：waitReady 与 spawnFailure 竞速（快速失败，不等满超时）',
    src.includes('await Promise.race([spawnFailure, this.waitReady(port, timeoutMs, gen)])'), 'race(spawnFailure, waitReady)');
  check('W5-redact', '源码钉：spawn 错误写 lastError 走 redact（脱敏纪律）',
    errBlock.includes('redact(`sidecar spawn error:'), 'redact applied');
  const compiled = read(join(RT_BUILD, 'delegate', 'opencode-runtime.js'));
  check('W6-compiled-wired', '产物钉：编译产物含 error 监听注册（探针测的就是真产物）',
    compiled.includes(`on("error"`) || compiled.includes(`on('error'`), 'compiled listener present');
}

console.log(`\n[traps] uncaughtException=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);
check('Z-traps-final', '全程陷阱终值零（未捕获异常/未处理 rejection 双零）', uncaughtCount === 0 && unhandledRejectionCount === 0,
  `uncaught=${uncaughtCount} unhandledRejection=${unhandledRejectionCount}`);

process.exit(finish('probe-62-sidecar-spawn-error'));
