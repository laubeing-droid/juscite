#!/usr/bin/env node
/**
 * probe-b10-security - ROADMAP B10 安全审计回归守卫（2026-11-17 施工批）。
 * Usage: node probes/probe-b10-security.mjs [--runtime-dist runtime/dist] [--port 19110]
 *
 * 把 B10 的四档加固翻转为“缺陷已不在”的断言（修复前各档均打穿）：
 *   档A 鉴权（spec §1 Bearer 语义 + B10 强默认）：
 *     A1 无 token 且无 --insecure 的裸启动 → 不再隐式无鉴权（stderr 出一次性
 *        ephemeral token 告示；/v1/threads 无 Bearer → 401 /bearer token required/）
 *     A2 配置 token → 无/错 Bearer 401，对 Bearer 200（timing-safe 比较）
 *     A3 显式 --insecure → 无 Bearer 200（壳在未配 token 时本就追加该旗标）
 *   档B DNS rebinding（Host 头白名单）：Host: evil.com → 403 forbidden
 *     （/health 与 SSE 同样拦截）；localhost/127.0.0.1 放行；无 Host 头 → 403
 *   档C 路径穿越（SPEC §11 guardrail ⑦，全走 server/path-guard.ts）：
 *     knowledge ../链 / 绝对路径外逃逸 / 盘符切换 / UNC / NUL → 400 具名拒绝，
 *     根内相对路径读写放行；attachments from-file 越界 → 400
 *     attachment_validation_failed，workspace 内文件放行 201；
 *     compliance file.filePath / outputDir 越界 → 400 {error:/越界/}，
 *     workspace 内输入放行（守卫通过，环境缺失另计）
 *   档D 无鉴权模式被网页打：对 --insecure 服务器伪造 Host: evil.com 的请求
 *     → 403（修复前 = 200 打穿，DNS rebinding 可读数据）
 *
 * 端口占用：等 3 秒重试一次（探针口径）。
 *
 * 子进程 node 选择（门禁兼容，2026-11-17）：本探针自身只 spawn 不 import dist，
 * 可跑在任意 node 上；但 serve-entry 子进程要加载 better-sqlite3（native ABI）。
 * 先试当前 execPath 能否加载（可用则直接用）；不行则按 b8-gate-runner.mjs:6
 * 的 NODE22 口径回退 hermes node22（可用 JUSCITE_PROBE_NODE 显式覆盖）。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const argOf = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const runtimeDist = argOf('--runtime-dist', 'runtime/dist');
const basePort = Number(argOf('--port', '19110'));
const TOKEN = 'b10-probe-token-9f2';

const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (tsc -p runtime/tsconfig.json)`);
  process.exit(1);
}

/** Node binary for the serve-entry children: the runtime's better-sqlite3 is a
 * native addon built for ONE node ABI - under a mismatched gate node (e.g.
 * v26 vs the addon's MODULE_VERSION) every boot dies with ERR_DLOPEN_FAILED
 * before JUSCITE_READY. Probe parent stays node-agnostic (spawn-only). */
function resolveChildNode() {
  const fromEnv = process.env.JUSCITE_PROBE_NODE;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  try {
    // better-sqlite3 v12 exports the Database class itself and loads its
    // native binding LAZILY at construction - only a real in-memory construct
    // proves the ABI matches (require alone never touches the .node file)
    const Database = createRequire(import.meta.url)(join(REPO_ROOT, 'runtime', 'node_modules', 'better-sqlite3'));
    new Database(':memory:').close();
    return process.execPath; // current node matches the addon ABI
  } catch {
    const candidates = [
      join(process.env.USERPROFILE ?? '', 'AppData', 'Local', 'hermes', 'node', 'node.exe'),
      'C:/Users/being/AppData/Local/hermes/node/node.exe',
    ];
    for (const candidate of candidates) {
      if (candidate && existsSync(candidate)) return candidate;
    }
  }
  return process.execPath; // last resort - failures will surface in stderr
}
const CHILD_NODE = resolveChildNode();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (id, ok, detail = '') => {
  checks.push({ id, ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${id}${detail ? ` - ${detail}` : ''}`);
};
const die = (msg) => {
  console.error('FAIL:', msg);
  for (const c of checks) if (!c.ok) console.error(`  failed: ${c.id}`);
  process.exit(1);
};

/** Spawn one serve-entry posture. Returns {child, base, stderrBuf, readyLine}. */
function spawnRt(port, { extraEnv = {}, extraArgs = [] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b10-'));
  const child = spawn(
    CHILD_NODE,
    [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir, ...extraArgs],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_DELEGATE: 'stub', ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const rt = { child, dataDir, port, base: `http://127.0.0.1:${port}`, readyLine: null, stderr: '', portBusy: false };
  child.stdout.on('data', (d) => {
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  return rt;
}

async function waitReady(rt, ms = 12_000) {
  const t0 = Date.now();
  while (!rt.readyLine && Date.now() - t0 < ms) {
    if (rt.stderr.includes('EADDRINUSE')) {
      rt.portBusy = true;
      return false;
    }
    await sleep(200);
  }
  return Boolean(rt.readyLine);
}

function cleanup(rt) {
  try {
    rt.child.kill('SIGKILL');
  } catch {
    /* already dead */
  }
  try {
    rmSync(rt.dataDir, { recursive: true, force: true });
  } catch {
    /* disposable */
  }
}

/** Raw HTTP request with FULL control of the Host header. Default = node's
 * normal `Host: <host>:<port>`; `host:` injects an arbitrary value (rebinding
 * simulation); `omitHost:true` drops the header entirely (HTTP/1.1 violation -
 * node's parser itself answers 400 before any handler runs). */
function rawReq(base, path, { method = 'GET', host, token, body, omitHost = false } = {}) {
  const { hostname, port } = new URL(base);
  const headers = {};
  if (host !== undefined) headers.host = host;
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest(
      { hostname, port, path, method, headers, ...(omitHost ? { setHost: false } : {}) },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(buf);
          } catch {
            /* non-JSON body */
          }
          resolvePromise({ status: res.statusCode, json, text: buf });
        });
      },
    );
    req.on('error', rejectPromise);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

// ---------------------------------------------------------------------------
// 档A/B：三种鉴权姿态 + Host 白名单（spawn serve-entry）
// ---------------------------------------------------------------------------

async function launchAuthPosture(port, env, extraArgs, id) {
  let rt = spawnRt(port, { extraEnv: env, extraArgs });
  let ready = await waitReady(rt);
  if (!ready && rt.portBusy) {
    cleanup(rt);
    await sleep(3_000); // 探针口径：端口占用等 3 秒重试一次
    rt = spawnRt(port + 7, { extraEnv: env, extraArgs });
    rt.base = `http://127.0.0.1:${port + 7}`;
    ready = await waitReady(rt);
  }
  if (!ready) {
    console.error(`FAIL: ${id} no JUSCITE_READY within 12s; stderr tail:\n${rt.stderr.slice(-1500)}`);
    process.exit(1);
  }
  return rt;
}

// A1: 裸启动（无 token、无 --insecure）—— B10 后不再隐式无鉴权
const rtA1 = await launchAuthPosture(basePort, { JUSCITE_RUNTIME_TOKEN: '' }, [], 'A1');
try {
  check('A1.1 ephemeral-token notice on stderr', /ephemeral per-boot Bearer token is enforced/.test(rtA1.stderr), rtA1.stderr.split('\n').find((l) => l.includes('ephemeral')) ?? '');
  const health = await rawReq(rtA1.base, '/health');
  check('A1.2 /health 200 unauthenticated', health.status === 200 && health.json?.status === 'ok', `status=${health.status}`);
  const noBearer = await rawReq(rtA1.base, '/v1/threads');
  check('A1.3 no-token boot still 401s /v1/threads without Bearer', noBearer.status === 401 && /bearer token required/i.test(noBearer.json?.message ?? ''), `status=${noBearer.status} msg=${noBearer.json?.message}`);
  const info = await rawReq(rtA1.base, '/v1/runtime/info');
  check('A1.4 /v1/runtime/info 401 without Bearer', info.status === 401, `status=${info.status}`);
} finally {
  cleanup(rtA1);
}

// A2: 显式 token
const rtA2 = await launchAuthPosture(basePort + 1, { JUSCITE_RUNTIME_TOKEN: TOKEN }, [], 'A2');
try {
  const noBearer = await rawReq(rtA2.base, '/v1/threads');
  const wrong = await rawReq(rtA2.base, '/v1/threads', { token: 'wrong-token' });
  const right = await rawReq(rtA2.base, '/v1/threads', { token: TOKEN });
  check('A2.1 token mode: no Bearer -> 401', noBearer.status === 401, `status=${noBearer.status}`);
  check('A2.2 token mode: wrong Bearer -> 401', wrong.status === 401, `status=${wrong.status}`);
  check('A2.3 token mode: right Bearer -> 200', right.status === 200 && Array.isArray(right.json?.threads), `status=${right.status}`);

  // 档B: Host 头白名单（对 token 服务器，合法 Bearer + 伪造 Host）
  const rebindingThreads = await rawReq(rtA2.base, '/v1/threads', { host: 'evil.com', token: TOKEN });
  const rebindingHealth = await rawReq(rtA2.base, '/health', { host: 'evil.com' });
  const rebindingSse = await rawReq(rtA2.base, '/v1/threads/any/events', { host: 'attacker.example:8899', token: TOKEN });
  const localhostOk = await rawReq(rtA2.base, '/v1/threads', { host: `localhost:${rtA2.port}`, token: TOKEN });
  const loopbackOk = await rawReq(rtA2.base, '/v1/threads', { host: `127.0.0.1:${rtA2.port}`, token: TOKEN });
  const noHost = await rawReq(rtA2.base, '/v1/threads', { token: TOKEN, omitHost: true });
  const rebindingMsg = (r) => String(r.json?.message ?? '');
  check('B1 rebinding Host on /v1/threads -> 403 forbidden', rebindingThreads.status === 403 && rebindingThreads.json?.code === 'forbidden' && /rebinding/i.test(rebindingMsg(rebindingThreads)), `status=${rebindingThreads.status} ${rebindingMsg(rebindingThreads).slice(0, 60)}`);
  check('B2 rebinding Host on /health -> 403', rebindingHealth.status === 403, `status=${rebindingHealth.status}`);
  check('B3 rebinding Host on SSE endpoint -> 403', rebindingSse.status === 403, `status=${rebindingSse.status}`);
  check('B4 Host localhost:<port> allowed', localhostOk.status === 200, `status=${localhostOk.status}`);
  check('B5 Host 127.0.0.1:<port> allowed', loopbackOk.status === 200, `status=${loopbackOk.status}`);
  // a Host-less HTTP/1.1 request is refused before any handler: node's parser
  // answers 400 itself (empty body); the guard would answer 403 if it ever
  // arrived - either way, no Host means no service
  check('B6 missing Host header refused (parser 400 / guard 403)', noHost.status === 400 || noHost.status === 403, `status=${noHost.status}`);
} finally {
  cleanup(rtA2);
}

// A3 + 档C/D: 显式 --insecure（附件/知识库默认开启）——路径穿越档在这里打
const rtA3 = await launchAuthPosture(basePort + 2, { JUSCITE_RUNTIME_TOKEN: '' }, ['--insecure'], 'A3');
try {
  const insecureList = await rawReq(rtA3.base, '/v1/threads');
  check('A3.1 explicit --insecure allows unauthenticated requests', insecureList.status === 200, `status=${insecureList.status}`);

  const outsideDecoyDir = mkdtempSync(join(tmpdir(), 'b10-outside-'));
  const outsideDecoy = join(outsideDecoyDir, 'decoy.txt');
  writeFileSync(outsideDecoy, 'DECOY-UNTOUCHED', 'utf8');
  const workspace = mkdtempSync(join(tmpdir(), 'b10-workspace-'));
  mkdirSync(join(workspace, 'docs'), { recursive: true });
  const workspaceFile = join(workspace, 'docs', 'case-b10.txt');
  writeFileSync(workspaceFile, 'WORKSPACE-INPUT', 'utf8');

  // —— knowledge（受管根 <dataDir>/knowledge/files）——
  const kEsc = await rawReq(rtA3.base, '/v1/knowledge/file', { method: 'POST', body: { path: '../../escape-b10.md', content: 'x' } });
  const kDot = await rawReq(rtA3.base, '/v1/knowledge/file', { method: 'POST', body: { path: 'a/../../../escape-b10.md', content: 'x' } });
  const kAbs = await rawReq(rtA3.base, '/v1/knowledge/file', { method: 'POST', body: { path: outsideDecoy, content: 'x' } });
  const kDrive = await rawReq(rtA3.base, '/v1/knowledge/file', { method: 'POST', body: { path: 'D:\\b10-escape-d.txt', content: 'x' } });
  const kUnc = await rawReq(rtA3.base, '/v1/knowledge/file', { method: 'POST', body: { path: '\\\\localhost\\c$\\Windows\\escape-b10.md', content: 'x' } });
  const kNul = await rawReq(rtA3.base, '/v1/knowledge/file', { method: 'POST', body: { path: 'sub\\b10\0null.md', content: 'x' } });
  const escapeText = (r) => String(r.json?.message ?? '');
  check('C1 knowledge ../ escape -> 400', kEsc.status === 400 && /escapes managed root|Invalid knowledge path/.test(escapeText(kEsc)), `status=${kEsc.status} ${escapeText(kEsc).slice(0, 70)}`);
  check('C2 knowledge deep .. chain -> 400', kDot.status === 400, `status=${kDot.status}`);
  check('C3 knowledge absolute-outside write -> 400', kAbs.status === 400, `status=${kAbs.status} ${escapeText(kAbs).slice(0, 70)}`);
  check('C4 knowledge drive-switch write -> 400', kDrive.status === 400, `status=${kDrive.status}`);
  check('C5 knowledge UNC write -> 400', kUnc.status === 400, `status=${kUnc.status}`);
  check('C6 knowledge NUL-byte path -> 400', kNul.status === 400, `status=${kNul.status}`);
  const kWrite = await rawReq(rtA3.base, '/v1/knowledge/file', { method: 'POST', body: { path: 'b10-ok/notes.md', content: 'managed ok' } });
  const kRead = await rawReq(rtA3.base, `/v1/knowledge/file?path=${encodeURIComponent('b10-ok/notes.md')}&encoding=utf8`);
  check('C7 knowledge managed-root relative write+read passes', kWrite.status === 200 && kRead.status === 200 && kRead.json?.content === 'managed ok', `write=${kWrite.status} read=${kRead.status}`);

  // —— attachments from-file（受管根：附件库 ∪ workspace）——
  const aOut = await rawReq(rtA3.base, '/v1/attachments/from-file', { method: 'POST', body: { name: 'x.txt', sourcePath: outsideDecoy, workspace } });
  const aDot = await rawReq(rtA3.base, '/v1/attachments/from-file', { method: 'POST', body: { name: 'x.txt', sourcePath: '..\\..\\escape-b10.txt', workspace } });
  const aUnc = await rawReq(rtA3.base, '/v1/attachments/from-file', { method: 'POST', body: { name: 'x.txt', sourcePath: '\\\\localhost\\c$\\Windows\\win.ini', workspace } });
  const aNul = await rawReq(rtA3.base, '/v1/attachments/from-file', { method: 'POST', body: { name: 'x.txt', sourcePath: `${workspace}\\a\0b.txt`, workspace } });
  const aMsg = (r) => String(r.json?.message ?? '');
  check('C8 attachment absolute-outside -> 400 attachment_validation_failed', aOut.status === 400 && aOut.json?.code === 'attachment_validation_failed' && /escapes the managed roots/.test(aMsg(aOut)), `status=${aOut.status} ${aMsg(aOut).slice(0, 70)}`);
  check('C9 attachment ../ escape -> 400', aDot.status === 400 && aDot.json?.code === 'attachment_validation_failed', `status=${aDot.status}`);
  check('C10 attachment UNC -> 400', aUnc.status === 400 && aUnc.json?.code === 'attachment_validation_failed', `status=${aUnc.status}`);
  check('C11 attachment NUL path -> 400', aNul.status === 400 && aNul.json?.code === 'attachment_validation_failed', `status=${aNul.status}`);
  const aOk = await rawReq(rtA3.base, '/v1/attachments/from-file', { method: 'POST', body: { name: 'case-b10.txt', sourcePath: workspaceFile, workspace } });
  check('C12 attachment workspace file passes -> 201', aOk.status === 201 && Boolean(aOk.json?.attachment?.id), `status=${aOk.status}`);

  // —— compliance file.filePath / outputDir（受管根：dataDir ∪ workspace）——
  const cOut = await rawReq(rtA3.base, '/data-compliance/tasks', { method: 'POST', body: { mode: 'review', file: { name: 'decoy.txt', filePath: outsideDecoy }, workspace } });
  const cDrive = await rawReq(rtA3.base, '/data-compliance/tasks', { method: 'POST', body: { mode: 'review', file: { name: 'd.txt', filePath: 'D:\\b10-escape-d.txt' }, workspace } });
  const cUnc = await rawReq(rtA3.base, '/data-compliance/tasks', { method: 'POST', body: { mode: 'review', file: { name: 'u.txt', filePath: '\\\\localhost\\c$\\Windows\\win.ini' }, workspace } });
  const cNul = await rawReq(rtA3.base, '/data-compliance/tasks', { method: 'POST', body: { mode: 'review', file: { name: 'n.txt', filePath: `${workspace}\\a\0b.txt` }, workspace } });
  const cOutDir = await rawReq(rtA3.base, '/data-compliance/tasks', { method: 'POST', body: { mode: 'desensitize', inputText: 'x', outputDir: outsideDecoyDir, workspace } });
  const cErr = (r) => String(r.json?.error ?? '');
  check('C13 compliance filePath outside roots -> 400 越界', cOut.status === 400 && /越界/.test(cErr(cOut)), `status=${cOut.status} ${cErr(cOut).slice(0, 70)}`);
  check('C14 compliance filePath drive-switch -> 400 越界', cDrive.status === 400 && /越界/.test(cErr(cDrive)), `status=${cDrive.status} ${cErr(cDrive).slice(0, 70)}`);
  check('C15 compliance filePath UNC -> 400 越界', cUnc.status === 400 && /越界/.test(cErr(cUnc)), `status=${cUnc.status} ${cErr(cUnc).slice(0, 70)}`);
  check('C16 compliance filePath NUL -> 400 越界', cNul.status === 400 && /越界/.test(cErr(cNul)), `status=${cNul.status} ${cErr(cNul).slice(0, 70)}`);
  check('C17 compliance outputDir outside roots -> 400 越界', cOutDir.status === 400 && /越界/.test(cErr(cOutDir)), `status=${cOutDir.status} ${cErr(cOutDir).slice(0, 70)}`);
  const cOk = await rawReq(rtA3.base, '/data-compliance/tasks', { method: 'POST', body: { mode: 'review', file: { name: 'case-b10.txt', filePath: workspaceFile }, workspace } });
  // 守卫通过后再谈环境：本机可能缺合规资源树/Python —— 只断言「不是越界拒绝」
  const guardPassed = cOk.status === 201 || (cOk.status === 400 && !/越界/.test(cErr(cOk)));
  check('C18 compliance workspace input passes the guard (201 or non-traversal 400)', guardPassed, `status=${cOk.status} ${cErr(cOk).slice(0, 60)}`);
  const decoyStill = await import('node:fs/promises').then((fs) => fs.readFile(outsideDecoy, 'utf8'));
  check('C19 outside decoy file untouched by all traversal payloads', decoyStill === 'DECOY-UNTOUCHED', `content=${decoyStill.slice(0, 30)}`);

  // —— 档D: 无鉴权模式被网页打（DNS rebinding 实测，修复前 = 200 打穿）——
  const rebindingInsecure = await rawReq(rtA3.base, '/v1/runtime/info', { host: 'evil.com' });
  const rebindingList = await rawReq(rtA3.base, '/v1/threads', { host: 'evil.com' });
  check('D1 insecure server: forged Host on info -> 403', rebindingInsecure.status === 403 && rebindingInsecure.json?.code === 'forbidden', `status=${rebindingInsecure.status}`);
  check('D2 insecure server: forged Host on threads -> 403', rebindingList.status === 403, `status=${rebindingList.status}`);

  rmSync(outsideDecoyDir, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
} finally {
  cleanup(rtA3);
}

const failed = checks.filter((c) => !c.ok);
if (failed.length > 0) {
  die(`${failed.length} check(s) failed`);
}
console.log(`PASS: probe-b10-security (${checks.length} checks: 鉴权A/Host-B/穿越C/rebinding-D 全档绿)`);
process.exit(0);
