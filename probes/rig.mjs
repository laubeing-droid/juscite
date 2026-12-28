/**
 * rig.mjs - shared probe infrastructure (探针固化轮 2026-11-15).
 * Two postures, both zero-quota:
 *   A. makeRig()  - in-process: REAL compiled TurnManager/OpenCodeDelegate/EventBus/Store
 *                   (runtime/dist) with a constructor-injected fake kernel client
 *                   (adapted from probes/repromats/recheck/harness.mjs).
 *   B. spawnRt()  - spawned runtime (posture copied from probes/probe-health.mjs):
 *                   node + dist serve-entry, stub delegate via child env, temp dataDir,
 *                   guaranteed cleanup.
 * Every probe must bind its verdict to its own exit code (no false greens).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

// Synthetic probes never load the developer's adjacent runtime/.env.
process.env.JUSCITE_SKIP_LOCAL_ENV = '1';

export const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root
export const ENTRY = join(REPO_ROOT, 'runtime', 'dist', 'cli', 'serve-entry.js');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(ENTRY)) {
  console.error(`FAIL: ${ENTRY} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// ABI-aware node resolution (2026-11-17, B10 门禁轮): the runtime's
// better-sqlite3 v12 native addon is built for ONE node ABI; a gate node that
// mismatches it (e.g. v26 vs MODULE_VERSION 127) makes every store touch die
// with ERR_DLOPEN_FAILED. runtimeNode() resolves a verified-compatible node
// binary (b8-gate-runner.mjs NODE22 口径 as the fallback);
// ensureAbiCompatibleNode() lets IN-PROCESS probes re-exec themselves under it
// before any store work. JUSCITE_PROBE_NODE overrides explicitly.
// ---------------------------------------------------------------------------
import { spawnSync } from 'node:child_process';

function verifyNodeCanLoadAddon(nodeBin) {
  const addon = JSON.stringify(join(REPO_ROOT, 'runtime', 'node_modules', 'better-sqlite3'));
  const r = spawnSync(nodeBin, ['-e', `const D=require(${addon}); new D(':memory:').close();`], {
    encoding: 'utf8',
    timeout: 20_000,
    windowsHide: true,
  });
  return r.status === 0;
}

/** Windows path-form-insensitive equality: process.execPath is always
 * backslash-form on win32 while env/candidate strings may be forward-slash;
 * a plain === between the two forms never matches, which used to make
 * ensureAbiCompatibleNode re-exec itself forever (2026-11-20 gate round:
 * JUSCITE_PROBE_NODE set to a forward-slash path -> unbounded re-exec chain,
 * observed exit 3 after 200+ recursions). */
function sameNodeBin(a, b) {
  if (a === b) return true;
  if (process.platform !== 'win32') return false;
  return a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase();
}

let cachedRuntimeNode = null;

export function runtimeNode() {
  if (cachedRuntimeNode) return cachedRuntimeNode;
  const fromEnv = process.env.JUSCITE_PROBE_NODE;
  // Explicit override is honoured only if the binary can actually load the
  // addon; a mismatching override (e.g. system node26 vs ABI-127 addon) falls
  // through to auto-resolution instead of producing a spawn that dies at the
  // first store touch (2026-11-20 gate round).
  if (fromEnv && existsSync(fromEnv) && verifyNodeCanLoadAddon(fromEnv)) {
    cachedRuntimeNode = fromEnv;
    return cachedRuntimeNode;
  }
  if (verifyNodeCanLoadAddon(process.execPath)) {
    cachedRuntimeNode = process.execPath;
    return cachedRuntimeNode;
  }
  const candidates = [
    join(process.env.USERPROFILE ?? '', 'AppData', 'Local', 'hermes', 'node', 'node.exe'),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate) && verifyNodeCanLoadAddon(candidate)) {
      cachedRuntimeNode = candidate;
      return cachedRuntimeNode;
    }
  }
  cachedRuntimeNode = process.execPath; // last resort - failures surface as the raw ABI error
  return cachedRuntimeNode;
}

/** Re-exec the CALLING probe under an ABI-compatible node when needed. Must be
 * called at the very top of in-process probes (before checks/state exist - the
 * process is replaced, prior output would duplicate). */
export function ensureAbiCompatibleNode() {
  const node = runtimeNode();
  if (sameNodeBin(node, process.execPath)) return;
  console.error(`[rig] node ${process.version} cannot load better-sqlite3 (ABI mismatch) - re-executing under ${node}`);
  const r = spawnSync(node, process.argv.slice(1), {
    stdio: 'inherit',
    cwd: process.cwd(),
    env: { ...process.env, JUSCITE_PROBE_NODE: node },
  });
  process.exit(r.status ?? 1);
}

// ---------------------------------------------------------------------------
// A. in-process rig (fake kernel client, deterministic, zero quota)
// ---------------------------------------------------------------------------
export async function makeRig({ hardCapMs, sidecar: sidecarOverride, client: clientOverride } = {}) {
  if (hardCapMs !== undefined) process.env.JUSCITE_TURN_HARD_CAP_MS = String(hardCapMs);
  const imp = (rel) => import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', rel)).href);
  const { openStore } = await imp('store/db.js');
  const { EventBus } = await imp('server/events.js');
  const { TurnManager } = await imp('delegate/turn-manager.js');
  const { OpenCodeDelegate } = await imp('delegate/opencode-delegate.js');

  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-rig-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);

  /** Fake kernel client: records prompt_async calls; lets the test push raw kernel events. */
  const calls = { promptAsync: [], aborts: [], sessionCreates: 0 };
  let handler = null;
  let promptBehavior = null; // (n, sessionId, text) => Promise<void>
  const fakeClient = {
    ensurePump: async () => {},
    onEvent: (h) => { handler = h; return () => { handler = null; }; },
    sessionCreate: async () => { calls.sessionCreates += 1; return `ses_${calls.sessionCreates}`; },
    sessionPromptAsync: async (sessionId, text, tools) => {
      const rec = { sessionId, text, tools, ok: true, at: Date.now() };
      calls.promptAsync.push(rec);
      const n = calls.promptAsync.length;
      try {
        if (promptBehavior) await promptBehavior(n, sessionId, text);
      } catch (e) {
        rec.ok = false;
        throw e;
      }
    },
    sessionAbort: async (id) => { calls.aborts.push(id); },
    // B3 (2026-11-15): fixture carries the NAMED allow-list face - legal tool
    // names (bare), a prefixed juscite-gui GUI tool, and a pkulaw-* style
    // prefix id that must stay DENIED (prefix guessing is gone: audit B1 §③)
    toolIds: async () => ['bash', 'edit', 'write', 'read', 'grep', 'webfetch', 'websearch', 'task', 'load_skill', 'compress_context', 'juscite-gui_create_goal', 'pkulaw-search'],
    health: async () => ({ healthy: true }),
    providers: async () => ({}),
  };
  const sidecar = sidecarOverride ?? { ensureReady: async () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }), getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }) };
  const client = clientOverride ?? fakeClient;

  const delegate = new OpenCodeDelegate(sidecar, client, {}, store);
  const turns = new TurnManager(store, bus, delegate);

  const pushEvent = (type, properties) => handler?.({ type, properties });
  const thread = store.createThread({ id: 'thread_rig', title: 'rig', status: 'idle', mode: 'agent' });
  const events = (threadId = thread.id) => store.eventsSince(threadId, 0).map((e) => ({ seq: e.seq, kind: e.kind, turnId: e.turnId, itemId: e.itemId, ...(e.item ? { itemText: e.item.text } : {}), ...(e.message !== undefined ? { message: e.message } : {}) }));
  const itemsOf = (turnId) => store.listItemsOfTurn(turnId).map((i) => ({ id: i.id, kind: i.kind, status: i.status, text: i.text ?? '' }));
  const done = () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* sqlite handle stays open for process life; temp dir is disposable */ } };
  return { store, bus, turns, delegate, client, calls, pushEvent, thread, events, itemsOf, done, setPromptBehavior: (fn) => { promptBehavior = fn; } };
}

// ---------------------------------------------------------------------------
// B. spawned runtime (stub delegate unless overridden)
// ---------------------------------------------------------------------------
const liveSpawns = new Set();
let spawnExitHookInstalled = false;
/** 探针进程退出（正常 / process.exit / 未捕获异常）时兜底清残留：kill 未退
 * 子进程 + 删临时 dataDir（幂等：cleanupRt 已清过的皆无操作）。2026-11-25
 * #109 门禁轮归因：多轮红/杀进程后泄漏累积 17,911 个 juscite-* 临时目录
 * （含整包 staged 拷贝，~800MB+），Temp 小文件 I/O 崩塌 15-30x → stub boot
 * 90s 内永不 READY → 同轮两个 spawn 型门禁（route-table caps/ready、b2-a4
 * A4-BOOT）齐红；清理后实测拷贝 150s→10.3s 恢复（探测期 readFileSync 全量
 * 7,574 文件 0.7s / writeFileSync 2,000 文件 2.1s 同证 I/O 本身健康）。
 * SIGKILL 硬杀探针本钩子不跑（TerminateProcess 无 handler），覆盖其余全部
 * 退出路径；probe-98 本地 spawnRt98（juscite-98-rt-* 前缀）不在本钩子射程，
 * 其 finally cleanupRt 既有纪律在案。 */
function installSpawnExitHook() {
  if (spawnExitHookInstalled) return;
  spawnExitHookInstalled = true;
  process.on('exit', () => {
    for (const rt of liveSpawns) {
      try { rt.child.kill(); } catch { /* already gone */ }
      try { rmSync(rt.dataDir, { recursive: true, force: true }); } catch { /* disposable */ }
    }
    liveSpawns.clear();
  });
}
export function spawnRt({ port, dataDir, token = 'probe-token-123', host = '127.0.0.1', extraEnv = {}, model } = {}) {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), 'juscite-probe-rt-'));
  const argv = [ENTRY, '--host', host, '--port', String(port), '--data-dir', dir];
  if (model) argv.push('--model', model);
  const child = spawn(runtimeNode(), argv, {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: token, JUSCITE_DELEGATE: 'stub', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: `http://${host}:${port}`, token, stdout: '', stderr: '', readyLine: null, dead: false };
  liveSpawns.add(rt);
  installSpawnExitHook();
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  return rt;
}

export async function waitReady(rt, ms = 12000) {
  const t0 = Date.now();
  while (!rt.readyLine && !rt.dead && Date.now() - t0 < ms) await sleep(150);
  return rt.readyLine;
}

export async function req(rt, path, { method = 'GET', token = true, body, headers = {}, raw } = {}) {
  const h = { connection: 'close', ...headers };
  if (token) h.authorization = `Bearer ${rt.token}`;
  if (body !== undefined && !raw) {
    h['content-type'] = h['content-type'] ?? 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(rt.base + path, { method, headers: h, body, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, text, json };
}

/** Dedicated-loop SSE collector (NEVER race reader.read against a timeout - that
 *  loses in-flight chunks; probe-health documents the same lesson). */
export async function openSse(rt, threadId, { sinceSeq = 0, lastEventId, hostBase } = {}) {
  const ctrl = new AbortController();
  const base = hostBase ?? rt.base;
  const qs = sinceSeq !== undefined ? `?since_seq=${sinceSeq}` : '';
  const res = await fetch(`${base}/v1/threads/${threadId}/events${qs}`, {
    headers: { ...(rt.token ? { authorization: `Bearer ${rt.token}` } : {}), ...(lastEventId !== undefined ? { 'last-event-id': String(lastEventId) } : {}) },
    signal: ctrl.signal,
  });
  const state = { status: res.status, text: '', closed: false, error: null, abort: () => ctrl.abort() };
  if (res.status !== 200) {
    state.closed = true;
    ctrl.abort();
    state.text = await res.text().catch(() => '');
    return state;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { state.closed = true; return; }
        state.text += dec.decode(value, { stream: true });
      }
    } catch (err) {
      if (!ctrl.signal.aborted) state.error = String(err);
      state.closed = true;
    }
  })();
  return state;
}

/** Parse complete SSE frames (id/event/data triplets) out of accumulated text. */
export function parseFrames(state) {
  const out = [];
  for (const block of (state.text ?? '').split('\n\n')) {
    const id = /^id: (.+)$/m.exec(block);
    const ev = /^event: (.+)$/m.exec(block);
    const dm = /^data: (.+)$/m.exec(block);
    if (id && ev && dm) {
      let data = null;
      try { data = JSON.parse(dm[1]); } catch { /* keep null */ }
      out.push({ seq: Number(id[1]), kind: ev[1], data });
    }
  }
  return out;
}

/** Collect SSE frames until `until(frames)` or deadline; aborts the stream. */
export async function collectSse(rt, threadId, { sinceSeq = 0, lastEventId } = {}, until, timeoutMs = 15000) {
  const state = await openSse(rt, threadId, { sinceSeq, lastEventId });
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs && !state.closed && !until(parseFrames(state))) await sleep(120);
  state.abort();
  return parseFrames(state);
}

export function cleanupRt(rt) {
  try { rt.child.kill('SIGKILL'); } catch { /* already gone */ }
  try { if (rt.dataDir?.includes(tmpdir())) rmSync(rt.dataDir, { recursive: true, force: true }); } catch { /* wal lock; disposable */ }
}

// check/fail helpers: assertions MUST bind to exit code
export function makeChecks() {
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
  return { check, finish, results };
}

/**
 * Fake opencode kernel for sidecar-level probes (zero quota): a node script
 * copied to <dataDir>/opencode-runtime/config/serve so the sidecar's
 * `node serve --port N` spawn (cwd=that dir) resolves it as the main module
 * (proven by rep-redact-leak, bug-hunt 01 路). Behaviour (mode):
 *   healthy  - /global/health -> {healthy:true}; POST* -> {data:{id:"ses_fake_N"}};
 *              GET /event -> open SSE stream. Writes dump.json {pid,port,env}
 *              (JUSCITE_PROVIDER_API_KEY etc) next to itself.
 *   sick     - /global/health -> {healthy:false}; writes stderr markers once; stays up.
 */
export const FAKE_KERNEL_SRC = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const mode = process.env.JUSCITE_FAKE_KERNEL_MODE || 'healthy';
const port = Number(process.argv[process.argv.indexOf('--port') + 1] ?? 0);
const dir = process.cwd();
try {
  fs.writeFileSync(path.join(dir, 'dump.json'), JSON.stringify({
    pid: process.pid, port, mode,
    env: {
      JUSCITE_PROVIDER_API_KEY: process.env.JUSCITE_PROVIDER_API_KEY,
      OPENCODE_CONFIG: process.env.OPENCODE_CONFIG,
    },
  }));
} catch {}
if (mode === 'sick' || mode === 'stderr-once') {
  process.stderr.write((process.env.JUSCITE_FAKE_KERNEL_MARKERS || '') + '\n');
}
if (port) {
  require('node:http').createServer((req, res) => {
    if (req.url === '/global/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(mode === 'sick' ? '{"healthy":false,"version":"fake"}' : '{"healthy":true,"version":"fake"}');
      return;
    }
    if (req.method === 'POST') {
      let body = ''; res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"data":{"id":"ses_fake_1"}}');
      return;
    }
    if (req.url.includes('/event')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': keepalive\n\n');
      return; // stream stays open
    }
    res.writeHead(404); res.end('{}');
  }).listen(port, '127.0.0.1');
}
setInterval(() => {}, 30000); // stay alive until killed
`;

/** Pre-seed the fake kernel where the sidecar will spawn it. Returns dump path. */
export function seedFakeKernel(dataDir) {
  const cfgDir = join(dataDir, 'opencode-runtime', 'config');
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, 'serve'), FAKE_KERNEL_SRC, 'utf8');
  return { cfgDir, dumpPath: join(cfgDir, 'dump.json') };
}

const requireRuntime = createRequire(join(REPO_ROOT, 'runtime', 'package.json'));
export const Database = requireRuntime('better-sqlite3');

/** Authoritative 9-domain registration set (Stage 3/5 14->9 convergence). */
export const EXPECTED_DOMAINS = Object.freeze([
  'butler', 'cases', 'docs', 'flow', 'knowledge', 'legal', 'schedule-links', 'skills', 'workspace',
]);
export const EXPECTED_MODULES = Object.freeze(EXPECTED_DOMAINS.map((d) => `juscite.bridge.juscite-${d}`));

/** Recursively read source files under a file or directory (skipping vendor/upstream/tests). */
export function readSourceTree(targetPath, exts = ['.ts', '.tsx', '.js', '.mjs', '.jsx']) {
  if (!existsSync(targetPath)) return '';
  const st = statSync(targetPath);
  if (st.isFile()) return readFileSync(targetPath, 'utf8');
  const out = [];
  const skipDirs = new Set(['node_modules', 'vendor', 'upstream', 'test', 'tests', '__tests__', 'dist', 'out']);
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.isDirectory()) {
        if (!skipDirs.has(ent.name)) walk(join(dir, ent.name));
      } else if (ent.isFile() && exts.some((e) => ent.name.endsWith(e)) && !ent.name.includes('.test.') && !ent.name.includes('.spec.')) {
        out.push(readFileSync(join(dir, ent.name), 'utf8'));
      }
    }
  };
  walk(targetPath);
  return out.join('\n');
}

/** Read shell IPC entry + split `ipc/*` domain modules (works for both src/main and compiled out/main). */
export function readShellIpcSource(mainDir = join(REPO_ROOT, 'shell-source', 'src', 'main')) {
  const parts = [];
  for (const name of ['ipc.ts', 'ipc.js']) {
    const p = join(mainDir, name);
    if (existsSync(p)) { parts.push(readFileSync(p, 'utf8')); break; }
  }
  const sub = join(mainDir, 'ipc');
  if (existsSync(sub)) parts.push(readSourceTree(sub, ['.ts', '.js']));
  return parts.join('\n');
}

/** Read docs client entry + split `sections/**` modules. */
export function readDocsClientSource(repo = REPO_ROOT) {
  const base = join(repo, 'plugins', 'dsh-engine', 'docs', 'client');
  return [
    existsSync(join(base, 'docs-client.js')) ? readFileSync(join(base, 'docs-client.js'), 'utf8') : '',
    readSourceTree(join(base, 'sections')),
  ].filter(Boolean).join('\n');
}

/** Read cases client entry + split `panels/**` modules. */
export function readCasesClientSource(repo = REPO_ROOT) {
  const base = join(repo, 'plugins', 'dsh-engine', 'cases', 'client');
  return [
    existsSync(join(base, 'cases-client-source.js')) ? readFileSync(join(base, 'cases-client-source.js'), 'utf8') : '',
    existsSync(join(base, 'viz-lazy-page.js')) ? readFileSync(join(base, 'viz-lazy-page.js'), 'utf8') : '',
    readSourceTree(join(base, 'panels')),
  ].filter(Boolean).join('\n');
}

/** Read runtime first-party tools facade + split handlers module. */
export function readFirstpartyToolsSource(repo = REPO_ROOT) {
  const base = join(repo, 'runtime', 'src', 'tools');
  return ['firstparty-tools.ts', 'firstparty-handlers.ts']
    .map((f) => join(base, f))
    .filter(existsSync)
    .map((p) => readFileSync(p, 'utf8'))
    .join('\n');
}

