#!/usr/bin/env node
/**
 * probe-l5-errorcodes — L5 补位探针（issue #13 件3）：错误码族 + 端口 fallback×50。
 *
 * 背景（improvement-log 2026-11-15 稳定性三件·如实注记①②；feature-checklist L5 行）：
 * probe-l5-watchdog 覆盖 watchdog 自愈链+FIX-09 联动（打包态 20 checks），但
 * 「端口 fallback×50 与错误码族（runtime_offline/unhealthy/auth_required/
 * config_mismatch）」零回归覆盖（grep 探针零命中）——L5 行 ◆ 维持。本探针补位。
 *
 * 被测物（真实编译产物，非重实现）：
 *   shell-source/out/main/runtime-client.js —— gate.ps1 shellbuild 步
 *   `tsc -p tsconfig.node.json` 产物；交付壳 main 与其同源（gate shellmain 步
 *   robocopy /MIR 进 asar-src）。require('electron') 在普通 node 下解析 npm 包
 *   （返回路径串），`{ app }` 解构为 undefined 且仅 dispose() 里 `void app` ——
 *   RuntimeSupervisor 类本体在纯 node 可实例化（本探针即证据）。
 *
 * 断言面：
 *   A. ×50 fallback walk（真类真 start() 循环；spawnOnce 合成快败/快成——
 *      真实 spawn 单跳集成另测见 D）：
 *      A1 导出常量 PORT_FALLBACK_ATTEMPTS===50 / WATCHDOG 15000×3；
 *      A2 零占用 → 绑 preferredPort；
 *      A3 P0 占用 → walk 单跳绑 P0+1；
 *      A4 P0..P0+49 全占用 → 恰 50 次尝试后具名 RuntimeError
 *         runtime_unhealthy "after 50 port attempts"（×50 上界实证）。
 *   B. 错误码族（行为级）：
 *      B1 runtime_offline：未 ready 时 request() → RuntimeError('runtime_offline')；
 *      B2 runtime_offline：未 ready 时 startSse → onError('runtime_offline')；
 *      B3 runtime_unhealthy：ready 后 SSE 端点回 HTTP 500 →
 *         onError('runtime_unhealthy') "SSE refused with HTTP 500"；
 *      B4 watchdog 3 连败阈值：probeOnce×2 计数 2 不重启；×3 触发具名 restart
 *         日志且计数清零（15s 真时钟 tick 由 probe-l5-watchdog 打包态覆盖）。
 *   C. 家族消费面：
 *      C1 src/shared/runtime-error.ts 新鲜 tsc 编译 → parseRuntimeErrorBody：
 *         runtime_auth_required（code 与 legacy error 两形状）与
 *         runtime_offline/runtime_unhealthy 均保留；
 *      C2 现态普查（如实注记，不判红）：runtime_config_mismatch 在重建壳 main
 *         仅存 RuntimeErrorCode 类型联合（编译擦除、无发射点；vendored 壳时代
 *         行为，锚=serve-entry A2 注释「shell 的 runtime-ensure warmup 抛
 *         config_mismatch」）；共享解析器 UNKNOWN 表无此码 → 归 unknown。
 *         补位探针记录现态，不为凑绿虚报。
 *   D. 真实 spawn 单跳集成：runtime/dist 全树拷入临时 appRoot（juscite/dist 布局），
 *      P0 被本地 HTTP 占位器应答 404 → 真 serve-entry EADDRINUSE 响亮退出
 *      （serve-entry.ts:585）→ walk 到 P0+1 真内核 /health 200 就绪
 *      （占位档 waitForHealth 30s 定档 → 本段 ~30s）。
 *
 * 口径：hermes node22；零模型额度零外网；仅 127.0.0.1 本地端口（合成段 28xxx）。
 * 运行：node probes/probe-l5-errorcodes.mjs（前置：gate shellbuild 步已出
 * shell-source/out/main；runtime tsc 已出 runtime/dist——缺失即具名 PRE 失败）。
 */
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const ARTIFACT = join(REPO_ROOT, 'shell-source', 'out', 'main', 'runtime-client.js');
const RUNTIME_DIST = join(REPO_ROOT, 'runtime', 'dist');
const TMP = mkdtempSync(join(tmpdir(), 'juscite-l5-errorcodes-'));

process.on('exit', () => {
  try { rmSync(TMP, { recursive: true, force: true }); } catch { /* disposable */ }
});

// ---------------------------------------------------------------- PRE
if (!existsSync(ARTIFACT)) {
  check('PRE-0', 'shell-source/out/main/runtime-client.js 在位（gate shellbuild / tsc -p shell-source/tsconfig.node.json）', false, ARTIFACT);
  process.exit(finish('probe-l5-errorcodes'));
}
if (!existsSync(join(RUNTIME_DIST, 'cli', 'serve-entry.js'))) {
  check('PRE-1', 'runtime/dist/cli/serve-entry.js 在位（runtime 发射编译产物）', false, join(RUNTIME_DIST, 'cli', 'serve-entry.js'));
  process.exit(finish('probe-l5-errorcodes'));
}

// require FROM the artifact's directory so `require('electron')` resolves
// shell-source/node_modules（npm 包=路径串；app 仅 dispose() 里 void 引用）
const requireFromArtifact = createRequire(ARTIFACT);
const rc = requireFromArtifact('./runtime-client.js');

// 合成端口段：28400+抖动，避开既有探针/服务常用段
const BASE = 28400 + Math.floor(Math.random() * 200) * 2;

/** 本地占位 HTTP 服务器（每请求固定 status） */
function occupier(status) {
  const srv = http.createServer((_req, res) => {
    res.writeHead(status, { 'content-type': 'text/plain' });
    res.end('probe-l5-errorcodes occupier');
  });
  return srv;
}
const listen = (srv, port) =>
  new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve());
  });
const close = (srv) => new Promise((resolve) => srv.close(() => resolve()));

/** 合成 spawnOnce：占用集内快败（EADDRINUSE 语义），其余快成；resolveEntry 同步
 * stub（start() 循环前解析入口——walk 循环本身不 spawn，入口文件无须真在） */
function stubSpawnOnce(sup, occupied, attempts) {
  sup.resolveEntry = () => join(TMP, 'fake-entry.js');
  sup.spawnOnce = async (_entry, port) => {
    attempts.push(port);
    if (occupied.has(port)) {
      const err = new Error(`listen EADDRINUSE: address already in use 127.0.0.1:${port}`);
      err.code = 'EADDRINUSE';
      throw err;
    }
  };
}

// ---------------------------------------------------------------- A. ×50 fallback walk
{
  check('A1', '导出常量：PORT_FALLBACK_ATTEMPTS=50 / WATCHDOG_INTERVAL_MS=15000 / WATCHDOG_FAILURE_LIMIT=3',
    rc.PORT_FALLBACK_ATTEMPTS === 50 && rc.WATCHDOG_INTERVAL_MS === 15_000 && rc.WATCHDOG_FAILURE_LIMIT === 3,
    `fallback=${rc.PORT_FALLBACK_ATTEMPTS} tick=${rc.WATCHDOG_INTERVAL_MS} limit=${rc.WATCHDOG_FAILURE_LIMIT}`);

  {
    const sup = new rc.RuntimeSupervisor({
      appRoot: TMP, dataDir: TMP, preferredPort: BASE, approvalPolicy: 'auto', authMode: 'api_key',
      codexBinaryPath: '', provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: '' }),
      onLog: () => {},
    });
    const attempts = [];
    stubSpawnOnce(sup, new Set(), attempts);
    await sup.start();
    check('A2', '零占用：start() 绑 preferredPort（walk 零跳）', sup.status().port === BASE && sup.isReady(),
      `port=${sup.status().port} expect=${BASE}`);
    await sup.stop();
  }
  {
    const sup = new rc.RuntimeSupervisor({
      appRoot: TMP, dataDir: TMP, preferredPort: BASE, approvalPolicy: 'auto', authMode: 'api_key',
      codexBinaryPath: '', provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: '' }),
      onLog: () => {},
    });
    const attempts = [];
    stubSpawnOnce(sup, new Set([BASE]), attempts);
    await sup.start();
    check('A3', 'P0 占用：walk 单跳绑 P0+1（真实 fallback 语义）',
      sup.status().port === BASE + 1 && attempts.length === 2,
      `port=${sup.status().port} attempts=${attempts.length}`);
    await sup.stop();
  }
  {
    const sup = new rc.RuntimeSupervisor({
      appRoot: TMP, dataDir: TMP, preferredPort: BASE, approvalPolicy: 'auto', authMode: 'api_key',
      codexBinaryPath: '', provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: '' }),
      onLog: () => {},
    });
    const attempts = [];
    const all50 = new Set(Array.from({ length: rc.PORT_FALLBACK_ATTEMPTS }, (_, i) => BASE + i));
    stubSpawnOnce(sup, all50, attempts);
    let caught = null;
    try { await sup.start(); } catch (e) { caught = e; }
    check('A4', 'P0..P0+49 全占用：恰 50 次尝试后具名 RuntimeError runtime_unhealthy「after 50 port attempts」（×50 上界）',
      caught instanceof rc.RuntimeError && caught.code === 'runtime_unhealthy'
        && /after 50 port attempts/.test(caught.message) && attempts.length === 50
        && attempts.every((p, i) => p === BASE + i),
      `attempts=${attempts.length} code=${caught?.code} msg=${caught?.message}`);
    await sup.stop();
  }
}

// ---------------------------------------------------------------- B. 错误码族（行为级）
{
  const logs = [];
  const sup = new rc.RuntimeSupervisor({
    appRoot: TMP, dataDir: TMP, preferredPort: BASE + 60, approvalPolicy: 'auto', authMode: 'api_key',
    codexBinaryPath: '', provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: '' }),
    onLog: (line) => logs.push(String(line)), // 构造时注入：probeOnce→restart 的具名日志走 options.onLog
  });
  let offlineReq = null;
  try { await sup.request('/v1/usage', 'GET'); } catch (e) { offlineReq = e; }
  check('B1', 'runtime_offline：未 ready 时 request() → RuntimeError("runtime_offline")',
    offlineReq instanceof rc.RuntimeError && offlineReq.code === 'runtime_offline',
    `code=${offlineReq?.code}`);

  let offlineSse = null;
  await new Promise((resolve) => {
    sup.startSse('probe-sse-offline', 'thread_probe', undefined, {
      onEvent: () => {}, onEnd: () => resolve(),
      onError: (e) => { offlineSse = e; resolve(); },
    });
  });
  check('B2', 'runtime_offline：未 ready 时 startSse → onError("runtime_offline")',
    offlineSse instanceof rc.RuntimeError && offlineSse.code === 'runtime_offline',
    `code=${offlineSse?.code}`);

  // ready 后指向回 500 的真本地服务器 → SSE refused
  const srv500 = occupier(500);
  await listen(srv500, BASE + 61);
  const attempts = [];
  stubSpawnOnce(sup, new Set(), attempts);
  await sup.start(); // 真类 start() 路径就绪（合成 spawn 快成）
  sup.port = BASE + 61; // 注入 SSE 目标=500 占位器（私有字段运行时可写）
  let unhealthy = null;
  await new Promise((resolve) => {
    sup.startSse('probe-sse-500', 'thread_probe', undefined, {
      onEvent: () => {}, onEnd: () => resolve(),
      onError: (e) => { unhealthy = e; resolve(); },
    });
  });
  check('B3', 'runtime_unhealthy：SSE 端点回 HTTP 500 → onError("runtime_unhealthy" + "SSE refused with HTTP 500")',
    unhealthy instanceof rc.RuntimeError && unhealthy.code === 'runtime_unhealthy'
      && /SSE refused with HTTP 500/.test(unhealthy.message),
    `code=${unhealthy?.code} msg=${unhealthy?.message}`);

  // B4: watchdog 3 连败阈值（probeOnce=15s tick 本体；真时钟由 probe-l5-watchdog 覆盖）
  await sup.probeOnce();
  const after1 = sup.consecutiveFailures;
  await sup.probeOnce();
  const after2 = sup.consecutiveFailures;
  const restartCallsBefore = attempts.length;
  await sup.probeOnce(); // 第 3 连败 → 具名 restart（合成 spawn 快成 → start() 重走）
  const after3 = sup.consecutiveFailures;
  const tripped = logs.some((l) => l.includes('watchdog: 3 consecutive failures, restarting runtime'));
  check('B4', 'watchdog 3 连败阈值：×2 计数 2 不重启；×3 具名 restart 日志 + 计数清零 + start() 重走',
    after1 === 1 && after2 === 2 && after3 === 0 && tripped && attempts.length === restartCallsBefore + 1,
    `failures=${after1}->${after2}->${after3} tripped=${tripped} restarts=${attempts.length - restartCallsBefore}`);
  await sup.stop();
  await close(srv500);
}

// ---------------------------------------------------------------- C. 家族消费面
{
  // C1: src/shared/runtime-error.ts 新鲜 tsc 编译（真源码编译，非快照）
  const outDir = join(TMP, 'shared-compile');
  const tsc = join(REPO_ROOT, 'shell-source', 'node_modules', 'typescript', 'bin', 'tsc');
  const r = spawnSync(process.execPath, [tsc, '--outDir', outDir, '--module', 'commonjs', '--target', 'es2022',
    '--skipLibCheck', join(REPO_ROOT, 'shell-source', 'src', 'shared', 'runtime-error.ts')], { encoding: 'utf8' });
  // 单文件输入的 rootDir=tsc 按公共根推断 → 产物直接落 outDir/runtime-error.js
  const compiled = join(outDir, 'runtime-error.js');
  if (r.status !== 0 || !existsSync(compiled)) {
    check('C1', 'shared/runtime-error.ts 新鲜编译在位', false, `exit=${r.status} ${String(r.stderr).slice(0, 160)}`);
  } else {
    const shared = requireFromArtifactless(compiled);
    const c1a = shared.parseRuntimeErrorBody(JSON.stringify({ code: 'runtime_auth_required', message: 'auth' }), 'fb');
    const c1b = shared.parseRuntimeErrorBody(JSON.stringify({ error: 'runtime_auth_required', message: 'legacy shape' }), 'fb');
    const c1c = shared.parseRuntimeErrorBody(JSON.stringify({ code: 'runtime_offline', message: 'off' }), 'fb');
    const c1d = shared.parseRuntimeErrorBody(JSON.stringify({ code: 'runtime_unhealthy', message: 'unh' }), 'fb');
    check('C1', 'shared 解析器：runtime_auth_required（code/legacy error 双形状）与 runtime_offline/unhealthy 均保留',
      c1a.code === 'runtime_auth_required' && c1b.code === 'runtime_auth_required'
        && c1c.code === 'runtime_offline' && c1d.code === 'runtime_unhealthy',
      `codes=${c1a.code}/${c1b.code}/${c1c.code}/${c1d.code}`);
  }

  // C2: 现态普查（如实注记，不判红）——runtime_config_mismatch 存活面
  const srcClient = readFileSync(join(REPO_ROOT, 'shell-source', 'src', 'main', 'runtime-client.ts'), 'utf8');
  const inUnion = /'runtime_config_mismatch'/.test(srcClient);
  const emitterCount = (srcClient.match(/runtime_config_mismatch/g) || []).length; // 联合声明 1 处，零发射
  const parserSrc = readFileSync(join(REPO_ROOT, 'shell-source', 'src', 'shared', 'runtime-error.ts'), 'utf8');
  const parserKnows = parserSrc.includes("'runtime_config_mismatch'");
  const mismatch = shared_probe_parse();
  function shared_probe_parse() {
    const compiled = join(TMP, 'shared-compile', 'runtime-error.js');
    if (!existsSync(compiled)) return 'unavailable';
    // eslint-disable-next-line no-use-before-define
    return requireFromArtifactless(compiled)
      .parseRuntimeErrorBody(JSON.stringify({ code: 'runtime_config_mismatch', message: 'x' }), 'fb').code;
  }
  check('C2', '现态普查：runtime_config_mismatch 仅存类型联合（1 处声明/0 发射点）+ 共享解析器归 unknown（vendored 壳时代行为，如实注记）',
    inUnion && emitterCount === 1 && !parserKnows && mismatch === 'unknown',
    `union=${inUnion} emitters=${emitterCount} parserKnows=${parserKnows} parsed=${mismatch}`);
}

// require helper: createRequire anchored at the compiled file's own directory
function requireFromArtifactless(file) {
  // createRequire(path) 以该路径为解析锚（CJS require 从文件所在目录向上找 node_modules）
  return createRequire(file)(file);
}

// ---------------------------------------------------------------- D. 真实 spawn 单跳集成
{
  // appRoot/juscite = junction → REPO/runtime：零拷贝，且 serve-entry 的
  // better-sqlite3 等 addon 依赖沿真实 runtime/node_modules 解析链解析
  const appRoot = join(TMP, 'app-root');
  mkdirSync(appRoot, { recursive: true });
  symlinkSync(join(REPO_ROOT, 'runtime'), join(appRoot, 'juscite'), 'junction');
  const occupierPort = BASE + 80;
  const srv404 = occupier(404);
  await listen(srv404, occupierPort);

  const logs = [];
  const sup = new rc.RuntimeSupervisor({
    appRoot, dataDir: join(TMP, 'data'), preferredPort: occupierPort, approvalPolicy: 'auto', authMode: 'api_key',
    codexBinaryPath: '', provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: '' }),
    onLog: (line) => logs.push(String(line)),
  });
  let hopError = null;
  try { await sup.start(); } catch (e) { hopError = e; }
  const st = sup.status();
  check('D1', '真实 spawn 单跳：P0 被占（404 占位器）→ 真 serve-entry 响亮退出 → walk P0+1 真内核 /health 就绪（~30s 定档）',
    hopError === null && st.ready === true && st.port === occupierPort + 1 && Number.isInteger(st.pid) && st.pid > 0
      && logs.some((l) => l.includes(`runtime ready on port ${occupierPort + 1}`)),
    `port=${st.port} pid=${st.pid} err=${hopError?.message ?? 'null'}`);

  // 真内核健康面再点一枪：/health 200（绕开 supervisor 自己的探针）
  let healthStatus = 0;
  try {
    const res = await fetch(`http://127.0.0.1:${st.port}/health`);
    healthStatus = res.status;
  } catch { healthStatus = 0; }
  check('D2', 'walk 落点真内核可服务：GET /health 直连 200', healthStatus === 200, `status=${healthStatus}`);

  await sup.stop();
  await close(srv404);
}

process.exit(finish('probe-l5-errorcodes'));
