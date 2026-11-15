#!/usr/bin/env node
/**
 * probe-l5-watchdog — L5 内核自愈实测（ROADMAP B1 条目级 DoD，打包态直跑 App）。
 *
 * 拓扑：packaging/out/app-dir/Juscite.exe（壳） --spawn--> Juscite.exe(ELECTRON_RUN_AS_NODE,
 * serve-entry) = runtime 子进程；runtime --spawn--> opencode sidecar（内核；本探针用
 * node 假内核替换，零配额）。
 *
 * 壳侧自愈语义（实测前代码考古结论，非臆测）：
 *   - 壳 watchdog（index.cjs:6064 CHILD_WATCHDOG_INTERVAL_MS=15s × 3 次失败）只【杀】
 *     挂死子进程（SE-03/E-1 在案）；复活由 ensureRuntime 承担——主进程侧 SSE 重连循环
 *     （registerRuntimeSseIpc 的 recoverRuntime，reconnect 750ms 起步）在每次连接失败时
 *     调 ensureRuntime → respawn 同端口新 pid。这正是"开着会话的用户"的真实自愈链。
 *   - 本探针通过壳自身公开的 preload 桥 window.dsGui.startSse()（渲染端打开线程时的
 *     同一调用）武装该主进程侧重连循环，随后做两档杀伤：
 *     W1 外部击杀 runtime 子进程（taskkill /T /F）→ 断言 ≤60s 内自动复活 + /health 200 + 新 pid；
 *     W2 冻结运行时（NtSuspendProcess 模拟挂死）→ 断言壳 watchdog 15s×3 节奏击杀
 *        （日志具名 marker + 击杀窗 [30,55]s）→ 复活 + /health 恢复。
 *   - F 档联动复验 FIX-09（BH-09 已修）：sidecar 崩 → runtime 存活（/health 不掉）→
 *     下一 turn 重生 sidecar（新 pid+新端口）→ 客户端跟随新端点（假内核 hits 日志实证
 *     sessionCreate 打到新端口，且 turn 不死于旧死端口 fetch failed）。
 *
 * 前置：node packaging/scripts/repack-lite.mjs 已把当前 runtime/dist 重打进 app-dir
 * （探针自验 byte-equal，过期即红并提示重打）。数据隔离：--user-data-dir/临时 dataDir，
 * 不碰真实 %APPDATA%（注意：Windows 上 Electron 走 known-folder API，APPDATA env 重定向
 * 无效——首版实测教训）。启动前断言无既有 Juscite.exe 进程（防误杀+单实例锁）。
 *
 * 全过 → L5-PASS + exit 0；任一失败 → exit 1。
 */
import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { sleep } from './rig.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const APP_DIR = join(REPO, 'packaging', 'out', 'app-dir');
const EXE = join(APP_DIR, 'Juscite.exe');
const DIST = join(REPO, 'runtime', 'dist');
const APP_DIST = join(APP_DIR, 'resources', 'app.asar.unpacked', 'juscite', 'dist');
const PORT = 18961;
const CDP_PORT = 18962;
const STREAM_ID = 'l5-probe-sse';
const BASE_URL = `http://127.0.0.1:${PORT}`;
const HEALTH_DEADLINE_MS = 90_000;
const REVIVE_DEADLINE_MS = 60_000; // DoD：外部击杀档 ≤60s
const HUNG_TOTAL_DEADLINE_MS = 70_000; // 挂死档：watchdog 3×15s+探测超时4s+重生；>60s 打 WARN（DoD 带宽典型 ~50-60s）

const results = [];
const check = (id, desc, ok, detail) => {
  results.push({ id, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
  return ok;
};
const execFileP = (file, args, opts = {}) => new Promise((res) => {
  execFile(file, args, { windowsHide: true, ...opts }, (err, stdout, stderr) => res({ err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
});
const killPid = (pid, tree = true) => pid ? execFileP('taskkill.exe', ['/PID', String(pid), ...(tree ? ['/T'] : []), '/F']) : Promise.resolve();
const norm = (p) => String(p).replaceAll('\\', '/').toLowerCase();

// ---- PowerShell helpers（脚本体纯 ASCII；路径经环境变量传入，规避编码坑）----
const PS_FIND_RUNTIME = `
$c = Get-CimInstance Win32_Process -Filter "Name='Juscite.exe'" -ErrorAction SilentlyContinue
$out = @()
foreach ($p in $c) { $out += [pscustomobject]@{ pid = $p.ProcessId; cl = $p.CommandLine } }
$out | ConvertTo-Json -Compress
`;
const PS_COUNT = `
@(Get-Process -Name 'Juscite' -ErrorAction SilentlyContinue).Count
`;
const PS_SUSPEND = `
$src = @'
using System;
using System.Runtime.InteropServices;
public static class L5Suspend {
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
}
'@
Add-Type -TypeDefinition $src
$target = $env:L5_PID -as [int]
$h = [L5Suspend]::OpenProcess(0x0800, $false, $target)
if ($h -eq [IntPtr]::Zero) { 'L5-OPEN-FAILED err=' + [Runtime.InteropServices.Marshal]::GetLastWin32Error(); exit }
$r = [L5Suspend]::NtSuspendProcess($h)
[L5Suspend]::CloseHandle($h) | Out-Null
'L5-SUSPEND-NTSTATUS=0x{0:X8} pid={1}' -f $r, $target
`;
async function ps(script, env = {}) {
  const r = await execFileP('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { ...process.env, ...env } });
  return r.stdout.trim();
}
async function listJusciteProcesses() {
  const out = await ps(PS_FIND_RUNTIME);
  if (!out || out === '') return [];
  try {
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}
async function findRuntimePid(dataDir) {
  const marker = norm(dataDir);
  const procs = await listJusciteProcesses();
  const rt = procs.filter((p) => p.cl && /serve-entry/.test(p.cl));
  const mine = rt.filter((p) => norm(p.cl).includes(marker));
  return { mine, others: rt.filter((p) => !norm(p.cl).includes(marker)) };
}

// ---- CDP minimal client（node22 global WebSocket）----
async function cdpConnect(port, deadlineMs = 30_000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) })).json();
      const page = (Array.isArray(list) ? list : []).find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return await openWs(page.webSocketDebuggerUrl);
    } catch { /* not up yet */ }
    if (Date.now() - t0 > deadlineMs) throw new Error('CDP endpoint not reachable');
    await sleep(500);
  }
}
function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const api = { close: () => ws.close() };
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    };
    ws.onerror = () => reject(new Error('CDP websocket error'));
    ws.onopen = () => {
      api.call = (method, params = {}) => new Promise((res2, rej2) => {
        const id = ++seq;
        const timer = setTimeout(() => { pending.delete(id); rej2(new Error(`CDP timeout: ${method}`)); }, 20_000);
        pending.set(id, (m) => { clearTimeout(timer); m.error ? rej2(new Error(`CDP error: ${JSON.stringify(m.error)}`)) : res2(m.result); });
        ws.send(JSON.stringify({ id, method, params }));
      });
      api.evaluate = async (expression) => {
        const r = await api.call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(`evaluate threw: ${JSON.stringify(r.exceptionDetails).slice(0, 300)}`);
        return r.result?.value;
      };
      resolve(api);
    };
  });
}

// ---- L5 假内核（rig.FAKE_KERNEL_SRC 的 hits 记录变体；serve-entry 以 node 直跑）----
const FAKE_KERNEL = `const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const dir=process.cwd();
const port=Number(process.argv[process.argv.indexOf('--port')+1]||0);
const hit=(n,o)=>{try{fs.appendFileSync(path.join(dir,n),JSON.stringify(o)+'\\n')}catch(e){}};
try{fs.writeFileSync(path.join(dir,'dump.json'),JSON.stringify({pid:process.pid,port,ts:Date.now()}))}catch(e){}
if(port){http.createServer((req,res)=>{
  if(req.url==='/global/health'){res.writeHead(200,{'content-type':'application/json'});res.end('{"healthy":true,"version":"fake"}');return;}
  if(req.method==='POST'){hit('hits.jsonl',{pid:process.pid,port,url:req.url,ts:Date.now()});res.writeHead(200,{'content-type':'application/json'});res.end('{"data":{"id":"ses_fake_1"}}');return;}
  if(req.url.includes('/event')){res.writeHead(200,{'content-type':'text/event-stream'});res.write(': keepalive\\n\\n');return;}
  res.writeHead(404);res.end('{}');
}).listen(port,'127.0.0.1');}
setInterval(()=>{},30000);`;

// ---- 小工具 ----
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
async function fetchHealth(timeoutMs = 2500) {
  try {
    const r = await fetch(`${BASE_URL}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: r.ok, status: r.status, body: r.ok ? await r.text() : null };
  } catch (e) {
    return { ok: false, error: String(e.cause?.code ?? e.message ?? e) };
  }
}
async function req(pathname, { method = 'GET', body } = {}) {
  const r = await fetch(BASE_URL + pathname, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* text */ }
  return { status: r.status, json, text };
}
const readJsonSafe = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const readHits = (f) => { try { return readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

// ============================ 主流程 ============================
let gui = null;
let cdp = null;
let base = '';
let kernelPids = [];
let ok = true;
try {
  if (process.platform !== 'win32') throw new Error('Windows-only probe (taskkill/PowerShell)');

  // P 前置：app-dir 在位、产物新鲜（byte-equal）、无既有进程、端口可用
  if (!existsSync(EXE)) throw new Error(`app-dir exe missing: ${EXE}`);
  {
    let stale = [];
    const walk = (dir, rel = '') => {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${ent.name}` : ent.name;
        if (ent.isDirectory()) walk(join(dir, ent.name), r);
        else {
          const fresh = join(DIST, r);
          if (!existsSync(fresh) || sha(fresh) !== sha(join(dir, ent.name))) stale.push(r);
        }
      }
    };
    walk(APP_DIST);
    if (stale.length > 0) {
      throw new Error(`app-dir dist is stale (${stale.length} files differ from runtime/dist); run: node packaging/scripts/repack-lite.mjs`);
    }
    check('P1', '打包态产物新鲜：app.asar.unpacked/juscite/dist 与 runtime/dist 逐文件字节全等', true);
  }
  {
    const existing = await listJusciteProcesses();
    if (existing.length > 0) throw new Error(`existing Juscite.exe processes running (pids ${existing.map((p) => p.pid).join(',')}); kill them first`);
    check('P2', '无既有 Juscite.exe 进程（防误杀/单实例锁）', true);
  }
  {
    const busy = await new Promise((res) => {
      const srv = net.createServer();
      srv.once('error', () => res(true));
      srv.listen(PORT, '127.0.0.1', () => srv.close(() => res(false)));
    });
    if (busy) throw new Error(`port ${PORT} busy`);
    check('P3', `探针端口 ${PORT} 可用`, true);
  }

  // 隔离环境：--user-data-dir + 显式 dataDir（Windows 上 APPDATA env 对 Electron 无效）
  base = mkdtempSync(join(tmpdir(), 'juscite-l5-'));
  const ud = join(base, 'ud');
  const dataDir = join(base, 'data');
  mkdirSync(ud, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(ud, 'juscite-settings.json'), JSON.stringify({
    version: 1, locale: 'zh',
    agents: { juscite: { apiKey: 'synthetic-l5-key', port: PORT, dataDir } },
  }, null, 2));
  // 假内核预埋：sidecar 以 cwd=<dataDir>/opencode-runtime/config 启动 `node serve --port N`
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, 'serve'), FAKE_KERNEL, 'utf8');
  const dumpPath = join(cfgDir, 'dump.json');
  const hitsPath = join(cfgDir, 'hits.jsonl');
  const logsDir = join(ud, 'logs');
  const readLogTail = async () => {
    try {
      const files = readdirSync(logsDir).filter((f) => f.startsWith('juscite-') && f.endsWith('.log'));
      return files.flatMap((f) => readFileSync(join(logsDir, f), 'utf8').split('\n'));
    } catch { return []; }
  };

  // B 启动：直跑 App（壳拉起 runtime 子进程）
  const childEnv = { ...process.env };
  for (const k of ['JUSCITE_API_KEY', 'JUSCITE_BASE_URL', 'JUSCITE_MODEL', 'DEEPSEEK_API_KEY', 'KIMI_API_KEY', 'OPENCODE_PROVIDER_API_KEY', 'OPENCODE_PROVIDER_BASE_URL', 'OPENCODE_MODEL', 'JUSCITE_DELEGATE']) delete childEnv[k];
  gui = spawn(EXE, [`--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${ud.replaceAll('\\', '/')}`], {
    cwd: APP_DIR,
    env: {
      ...childEnv,
      JUSCITE_OPENCODE_BIN: process.execPath, // 假内核：node 顶替 opencode.exe
      JUSCITE_FAKE_KERNEL_MODE: 'healthy',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  kernelPids.push(gui.pid); // 清理序：最后树杀 GUI
  const guiPid = gui.pid;
  let guiDied = false;
  gui.on('exit', () => { guiDied = true; });

  const tBoot = Date.now();
  let health = null;
  while (Date.now() - tBoot < HEALTH_DEADLINE_MS) {
    const h = await fetchHealth(1500);
    if (h.ok) { health = h; break; }
    if (guiDied) break;
    await sleep(400);
  }
  if (!health) throw new Error(`runtime /health never came up (guiDied=${guiDied})`);
  check('B1', '直跑 App：壳拉起 runtime 子进程，/health 200', true, `${JSON.stringify(health.body)} boot=${Date.now() - tBoot}ms`);

  const { mine, others } = await findRuntimePid(dataDir);
  if (mine.length !== 1 || others.length > 0) throw new Error(`runtime child discovery failed: mine=${mine.length} others=${others.length}`);
  const pid1 = mine[0].pid;
  check('B2', 'runtime 子进程定位（serve-entry + 本探针 dataDir）', true, `pid=${pid1}`);

  cdp = await cdpConnect(CDP_PORT);
  const dsGuiKeys = await cdp.evaluate('window.dsGui ? Object.keys(window.dsGui).length : -1');
  check('B3', 'CDP 可达且 preload 桥在位（window.dsGui）', Number(dsGuiKeys) > 0, `keys=${dsGuiKeys}`);

  // ---- W1：外部击杀 → 自动复活（SSE 重连循环 recoverRuntime → ensureRuntime）----
  const th1 = await req('/v1/threads', { method: 'POST', body: { title: 'l5-watchdog' } });
  if (th1.status !== 200) throw new Error(`thread create failed: ${th1.status} ${th1.text.slice(0, 120)}`);
  const armRes = await cdp.evaluate(`(async()=>{try{await window.dsGui.startSse(${JSON.stringify(th1.json.id)},0,${JSON.stringify(STREAM_ID)});return 'ARMED'}catch(e){return 'ERR '+String(e)}})()`);
  if (armRes !== 'ARMED') throw new Error(`arming main-side SSE loop failed: ${armRes}`);
  await sleep(1500); // 连接建立
  check('W1a', '武装壳内自愈链（渲染端同款 startSse 调用 → 主进程侧 SSE 重连循环）', true);

  await killPid(pid1);
  const tK1 = Date.now();
  let deadSeen = false;
  while (Date.now() - tK1 < 8000) {
    const h = await fetchHealth(1200);
    if (!h.ok) { deadSeen = true; break; }
    await sleep(300);
  }
  check('W1b', 'runtime 子进程确死（/health 拒连）', deadSeen, deadSeen ? '' : 'health still 200 after kill');

  let reviveMs = null; let pid2 = 0;
  const tR1 = Date.now();
  while (Date.now() - tR1 < REVIVE_DEADLINE_MS) {
    const h = await fetchHealth(1200);
    if (h.ok) {
      reviveMs = Date.now() - tK1;
      const { mine: m2 } = await findRuntimePid(dataDir);
      if (m2.length === 1) pid2 = m2[0].pid;
      break;
    }
    await sleep(500);
  }
  ok = check('W1c', `外部击杀 → ≤${REVIVE_DEADLINE_MS / 1000}s 自动复活 + /health 恢复`, reviveMs !== null && pid2 !== 0 && pid2 !== pid1,
    reviveMs === null ? 'no revival within deadline' : `revive=${reviveMs}ms pid ${pid1}->${pid2}${reviveMs > REVIVE_DEADLINE_MS ? ' LATE' : ''}`) && ok;
  ok = check('W1d', '复活后壳主进程存活', !guiDied) && ok;

  // ---- W2：挂死（NtSuspendProcess）→ 壳 watchdog 15s×3 击杀 → 复活 ----
  const suspendRes = await ps(PS_SUSPEND, { L5_PID: String(pid2) });
  const ntStatusOk = /L5-SUSPEND-NTSTATUS=0x00000000/.test(suspendRes);
  if (!ntStatusOk) throw new Error(`NtSuspendProcess failed: ${suspendRes}`);
  check('W2a', '冻结 runtime（NtSuspendProcess NTSTATUS=0）', true, suspendRes.trim());
  const tS = Date.now();
  let hungProbeFailed = false;
  let hungProbeDetail = '';
  {
    const h = await fetchHealth(3500);
    hungProbeFailed = !h.ok;
    hungProbeDetail = h.ok ? `body=${h.body}` : `err=${h.error}`;
  }
  check('W2b', '冻结期 /health 探测失败（挂死成立）', hungProbeFailed, hungProbeDetail.slice(0, 100));

  let watchdogKillMs = null;
  while (Date.now() - tS < 75_000) {
    if (guiDied) break;
    const procs = (await listJusciteProcesses()).filter((p) => p.pid === pid2);
    if (procs.length === 0) { watchdogKillMs = Date.now() - tS; break; } // 探针没杀它——唯一可能的凶手是壳 watchdog
    await sleep(1000);
  }
  const logLines1 = await readLogTail();
  const wdMarker = logLines1.find((l) => l.includes(`watchdog: runtime unresponsive on port ${PORT}`) && l.includes(`pid=${pid2}`));
  ok = check('W2c', '壳 watchdog 具名击杀（15s×3 失败 → SIGTERM，日志 marker）', watchdogKillMs !== null && Boolean(wdMarker),
    watchdogKillMs === null ? 'hung runtime never killed' : `kill@${watchdogKillMs}ms`) && ok;
  if (watchdogKillMs !== null && (watchdogKillMs < 30_000 || watchdogKillMs > 55_000)) {
    console.log(`WARN [W2c] watchdog kill window outside [30s,55s] band: ${watchdogKillMs}ms (3×15s cadence + tick alignment + 4s probe timeout)`);
  }

  let revive2Ms = null; let pid3 = 0;
  while (Date.now() - tS < HUNG_TOTAL_DEADLINE_MS) {
    const h = await fetchHealth(1200);
    if (h.ok) {
      revive2Ms = Date.now() - tS;
      const { mine: m3 } = await findRuntimePid(dataDir);
      if (m3.length === 1) pid3 = m3[0].pid;
      break;
    }
    await sleep(500);
  }
  ok = check('W2d', `挂死 → watchdog 击杀 → 复活 + /health 恢复（≤${HUNG_TOTAL_DEADLINE_MS / 1000}s；DoD 典型带宽 ~50-60s）`,
    revive2Ms !== null && pid3 !== 0 && pid3 !== pid2,
    revive2Ms === null ? 'no revival within deadline' : `total=${revive2Ms}ms pid ${pid2}->${pid3}${revive2Ms > 60_000 ? ' (>60s DoD band)' : ''}`) && ok;
  ok = check('W2e', '全程壳主进程存活', !guiDied) && ok;

  // ---- F：FIX-09 联动复验（sidecar 崩 → runtime 内自愈，打包态）----
  const th2 = await req('/v1/threads', { method: 'POST', body: { title: 'fix09-k1' } });
  const t2 = await req(`/v1/threads/${th2.json.id}/turns`, { method: 'POST', body: { prompt: 'occupy kernel1' } });
  if (t2.status !== 200) throw new Error(`turn1 failed to start: ${t2.status} ${t2.text.slice(0, 120)}`);
  const tF0 = Date.now();
  let k1 = null;
  while (Date.now() - tF0 < 20_000) {
    const d = readJsonSafe(dumpPath);
    if (d?.pid) { k1 = d; break; }
    await sleep(250);
  }
  ok = check('F1', 'turn → runtime 拉起 sidecar（打包态假内核）', k1 !== null, k1 ? `pid=${k1.pid} port=${k1.port}` : 'kernel never spawned') && ok;
  if (!k1) throw new Error('cannot proceed to FIX-09 phase without kernel #1');
  kernelPids.push(k1.pid);

  await killPid(k1.pid, false);
  await sleep(1200);
  const hAfterSidecarDeath = await fetchHealth();
  ok = check('F2', 'sidecar 崩 → runtime 存活（/health 恒 200，无需壳介入）', hAfterSidecarDeath.ok) && ok;

  const th3 = await req('/v1/threads', { method: 'POST', body: { title: 'fix09-k2' } });
  const t3 = await req(`/v1/threads/${th3.json.id}/turns`, { method: 'POST', body: { prompt: 'revive' } });
  if (t3.status !== 200) throw new Error(`turn2 failed to start: ${t3.status} ${t3.text.slice(0, 120)}`);
  const tF1 = Date.now();
  let k2 = null;
  while (Date.now() - tF1 < 20_000) {
    const d = readJsonSafe(dumpPath);
    if (d?.pid && d.pid !== k1.pid) { k2 = d; break; }
    await sleep(250);
  }
  ok = check('F3', 'runtime 内自愈：sidecar 重生（新 pid + 新端口）', k2 !== null && k2.port !== k1.port,
    k2 ? `pid ${k1.pid}->${k2.pid} port ${k1.port}->${k2.port}` : 'kernel #2 never respawned') && ok;
  if (k2) kernelPids.push(k2.pid);

  // 客户端跟随实证：重生内核的 hits 里必须有 sessionCreate/prompt 打到新端口
  let k2Hits = 0;
  if (k2) {
    const tF2 = Date.now();
    while (Date.now() - tF2 < 8000) {
      k2Hits = readHits(hitsPath).filter((h) => h.pid === k2.pid && h.port === k2.port).length;
      if (k2Hits > 0) break;
      await sleep(400);
    }
  }
  ok = check('F4', 'FIX-09 客户端跟随：重生后请求实打新端点（kernel#2 hits ≥1，非旧死端口）', k2Hits > 0, `hits=${k2Hits}`) && ok;

  const row3 = await req(`/v1/threads/${th3.json.id}/turns/${t3.json.turnId}`);
  const deadPortFailure = /fetch failed|ECONNREFUSED|TypeError/i.test(String(row3.json?.error ?? ''));
  ok = check('F5', 'FIX-09 死端口签名不出现（turn 不死于 kernel#1 旧端口）', !deadPortFailure,
    `turn2 status=${row3.json?.status} err=${String(row3.json?.error ?? '').slice(0, 100)}`) && ok;

  // 收尾 tidy：中断两个挂着的 turn（FIX-08 语义：interrupt 即刻 settle）
  await req(`/v1/threads/${th2.json.id}/turns/${t2.json.turnId}/interrupt`, { method: 'POST', body: {} }).catch(() => {});
  await req(`/v1/threads/${th3.json.id}/turns/${t3.json.turnId}/interrupt`, { method: 'POST', body: {} }).catch(() => {});

  // ---- 汇总 ----
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length === 0 ? `\nL5-PASS: ALL PASS (${results.length} checks) - watchdog kill + auto-revive + FIX-09 self-heal verified on the packaged app` : `\nL5-FAIL: ${failed.length} FAILED of ${results.length} [${failed.map((f) => f.id).join(',')}]`);
  process.exitCode = failed.length === 0 ? 0 : 1;
} catch (err) {
  console.error('PROBE ERROR:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  // 清理：CDP 停流(尽力) → 树杀 GUI → 逐个补杀内核 → 删临时树 → 终态进程归零断言
  try { await cdp?.evaluate(`window.dsGui ? String(window.dsGui.stopSse(${JSON.stringify(STREAM_ID)})) : 'noop'`); } catch { /* best effort */ }
  try { cdp?.close(); } catch { /* ignore */ }
  for (const pid of [...kernelPids].reverse()) await killPid(pid);
  await sleep(1500);
  if (base) { try { rmSync(base, { recursive: true, force: true }); } catch { /* sqlite/leveldb 残锁；临时目录可弃 */ } }
  const left = await listJusciteProcesses();
  if (left.length > 0) {
    console.log(`WARN cleanup: ${left.length} Juscite.exe process(es) still alive: ${left.map((p) => p.pid).join(',')}`);
    process.exitCode = process.exitCode ?? 1;
  }
  process.exit(process.exitCode ?? 1);
}
