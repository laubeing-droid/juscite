#!/usr/bin/env node
/**
 * probe-turn-delegate - real-model end-to-end turn through the opencode delegate.
 * Spec: docs/spec-shim-runtime.md §1-§5, §9 (probe-turn-delegate row).
 * Usage: node probes/probe-turn-delegate.mjs [--runtime-dist runtime/dist]
 *                                            [--port 18901]
 *                                            [--turn-timeout-ms 90000]
 *
 * Flow:
 *  1. read provider credentials from runtime/.env -> inject into the runtime
 *     child via env only (values are never printed; all output is redacted)
 *  2. spawn runtime with JUSCITE_DELEGATE=opencode on port 18901 + temp data dir
 *  3. wait for the `JUSCITE_READY ` stdout handshake (spec §1)
 *  4. POST /v1/threads -> POST /v1/threads/{id}/turns (short prompt)
 *  5. consume GET /v1/threads/{id}/events (SSE) until turn_completed
 *  6. assert a real model reply: assistant_text item non-empty, not the stub
 *     marker, and streamed via assistant_text_delta
 *  7. cleanup: kill the runtime process tree, remove the temp data dir
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const argOf = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
// repo root anchored to the probe file's location - the probe must work from
// any invocation cwd (repo root, workspace root, gate scripts)
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root
const runtimeDist = argOf('--runtime-dist', 'runtime/dist');
const port = Number(argOf('--port', '18901'));
const turnTimeoutMs = Number(argOf('--turn-timeout-ms', '90000'));
const TOKEN = 'probe-delegate-token';
const STUB_MARKER = 'delegate = stub'; // StubDelegate notice prefix (delegate/types.ts)

// ---- credentials: read runtime/.env, inject via env, never print values ----
const envText = readFileSync(join(REPO_ROOT, 'runtime', '.env'), 'utf8');
const envMap = {};
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m) envMap[m[1]] = m[2];
}
const providerKey = envMap.OPENCODE_PROVIDER_API_KEY;
const providerBase = envMap.OPENCODE_PROVIDER_BASE_URL;
if (!providerBase || !providerKey) {
  console.error('FAIL: runtime/.env missing OPENCODE_PROVIDER_BASE_URL / OPENCODE_PROVIDER_API_KEY');
  process.exit(1);
}
const secrets = [providerKey, providerKey.slice(0, 8)];
const redact = (s) => {
  let out = String(s ?? '');
  for (const k of secrets) if (k) out = out.split(k).join('***');
  return out;
};
console.log(`provider baseURL: ${providerBase} | model: ${envMap.OPENCODE_MODEL ?? 'glm-5.3-flash'} | key: present(${providerKey.length} chars, redacted)`);

// ---- spawn runtime ----
const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (tsc -p runtime/tsconfig.json)`);
  process.exit(1);
}
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-delegate-'));
const child = spawn(
  process.execPath,
  [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir, '--model', 'glm-5.3-flash'],
  {
    env: {
      ...process.env,
      JUSCITE_DELEGATE: 'opencode',
      JUSCITE_RUNTIME_TOKEN: TOKEN,
      OPENCODE_PROVIDER_BASE_URL: providerBase,
      OPENCODE_PROVIDER_API_KEY: providerKey,
      ...(envMap.OPENCODE_PROVIDER_NAME ? { OPENCODE_PROVIDER_NAME: envMap.OPENCODE_PROVIDER_NAME } : {}),
      ...(envMap.OPENCODE_MODEL ? { OPENCODE_MODEL: envMap.OPENCODE_MODEL } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);

let stderrTail = '';
let delegateBanner = '';
child.stderr.on('data', (d) => {
  stderrTail = (stderrTail + String(d)).slice(-4000);
  if (String(d).includes('delegate=')) delegateBanner = String(d).trim();
});
let readyLine = null;
child.stdout.on('data', (d) => {
  for (const line of String(d).split('\n')) {
    if (line.startsWith('JUSCITE_READY ')) readyLine = line.slice('JUSCITE_READY '.length).trim();
  }
});

const kinds = []; // first-seen SSE event kinds (diagnostics + final assert)
let deltaCount = 0;
let terminal = null; // { kind, payload }

const fail = async (msg) => {
  console.error('FAIL:', redact(msg));
  console.error(`sse kinds so far: ${kinds.join(' -> ') || '(none)'} | deltas: ${deltaCount}`);
  if (delegateBanner) console.error('runtime banner:', redact(delegateBanner));
  if (stderrTail) console.error('runtime stderr tail:', redact(stderrTail.slice(-1500)));
  await cleanup(1);
};
const cleanup = async (code) => {
  try {
    if (child.pid && child.exitCode === null) {
      // kill the whole tree so the opencode.exe sidecar does not linger
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      await new Promise((r) => setTimeout(r, 1200));
    }
  } catch { /* best effort */ }
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* best effort */ }
  process.exit(code);
};

// ---- 1. JUSCITE_READY handshake ----
const t0 = Date.now();
while (!readyLine && Date.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 150));
if (!readyLine) await fail('no JUSCITE_READY line within 15s');
const ready = JSON.parse(readyLine);
if (ready.service !== 'juscite' || ready.mode !== 'serve' || ready.port !== port)
  await fail(`ready line shape wrong: ${readyLine}`);
console.log(`handshake OK: JUSCITE_READY ${readyLine}`);

const base = `http://127.0.0.1:${port}`;
const authHeaders = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const jfetch = async (path, opts = {}) => {
  const res = await fetch(base + path, { headers: authHeaders, ...opts });
  return { status: res.status, body: await res.json().catch(() => null) };
};

// ---- 2. health + delegate banner sanity ----
const health = await jfetch('/health');
if (health.status !== 200 || health.body?.status !== 'ok') await fail(`health wrong: ${JSON.stringify(health)}`);
if (!/delegate=opencode/.test(delegateBanner)) await fail(`delegate banner not opencode: "${redact(delegateBanner)}"`);
console.log(`health OK; banner: ${redact(delegateBanner)}`);

// ---- 3. create thread + start turn (short prompt - token budget) ----
const threadRes = await jfetch('/v1/threads', { method: 'POST', body: JSON.stringify({ title: 'probe-delegate' }) });
if (threadRes.status !== 200 || !threadRes.body?.id) await fail(`thread create failed: ${JSON.stringify(threadRes)}`);
const threadId = threadRes.body.id;
const turnRes = await jfetch(`/v1/threads/${threadId}/turns`, {
  method: 'POST',
  body: JSON.stringify({ prompt: '只回复两个字：收到' }),
});
if (turnRes.status !== 200 || !turnRes.body?.turnId || !turnRes.body?.userMessageItemId)
  await fail(`turn start failed: ${JSON.stringify(turnRes)}`);
const turnId = turnRes.body.turnId;
console.log(`thread ${threadId} turn ${turnId} started`);

// ---- 4. consume SSE until terminal event ----
const sseCtrl = new AbortController();
const sseRes = await fetch(`${base}/v1/threads/${threadId}/events?since_seq=0`, {
  headers: { authorization: `Bearer ${TOKEN}` },
  signal: sseCtrl.signal,
});
if (sseRes.status !== 200) await fail(`SSE connect failed: ${sseRes.status}`);
const reader = sseRes.body.getReader();
const decoder = new TextDecoder();
let buf = '';
let sseClosed = false;
const deadline = Date.now() + turnTimeoutMs;
const parseFrames = () => {
  for (;;) {
    const idx = buf.indexOf('\n\n');
    if (idx < 0) break;
    const frame = buf.slice(0, idx);
    buf = buf.slice(idx + 2);
    const evLine = /^event: (.+)$/m.exec(frame);
    const dataLine = /^data: (.+)$/m.exec(frame);
    if (!evLine) continue;
    const kind = evLine[1];
    let payload = {};
    try { payload = dataLine ? JSON.parse(dataLine[1]) : {}; } catch { /* keep {} */ }
    if (!kinds.includes(kind)) kinds.push(kind);
    if (kind === 'assistant_text_delta') deltaCount++;
    if (['turn_completed', 'turn_failed', 'turn_aborted'].includes(kind) && payload?.turnId === turnId)
      terminal = { kind, payload };
  }
};
// dedicated reader loop - racing reader.read() against a timeout loses the
// in-flight chunk to the abandoned promise (turn_completed frames went missing)
let sseError = null;
const readLoop = (async () => {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) { sseClosed = true; return; }
      buf += decoder.decode(value, { stream: true });
      parseFrames();
    }
  } catch (err) {
    if (!sseCtrl.signal.aborted) sseError = err;
    sseClosed = true;
  }
})();
while (!terminal && Date.now() < deadline && !sseClosed && !sseError) {
  await new Promise((r) => setTimeout(r, 300));
}
sseCtrl.abort();
if (sseError) await fail(`SSE read error: ${sseError}`);

if (!terminal) {
  // distinguish: did the turn terminate server-side while SSE missed it (probe/SSE bug),
  // or is the turn stuck running (delegate/kernel bug)?
  await new Promise((r) => setTimeout(r, 1000));
  const detail = await jfetch(`/v1/threads/${threadId}/turns/${turnId}`).catch(() => null);
  const status = detail?.body?.status ?? 'unknown';
  await fail(
    `no terminal SSE event within ${turnTimeoutMs}ms; turn status via GET = ${status}` +
      (status === 'completed' ? ' (turn finished but SSE never delivered terminal event -> probe/SSE bug)' : ' (turn stuck -> delegate/kernel bug)'),
  );
}
if (terminal.kind !== 'turn_completed')
  await fail(`turn ended non-completed: ${terminal.kind} payload=${redact(JSON.stringify(terminal.payload))}`);
// Contract wire shape (arch01 §2.2): flat fields - {seq,timestamp,threadId,kind,status,...,turnId}
if (terminal.payload?.status !== 'completed' || typeof terminal.payload?.timestamp !== 'string')
  await fail(`turn_completed payload wrong: ${JSON.stringify(terminal.payload)}`);

// ---- 5. assert real model reply ----
const detail = await jfetch(`/v1/threads/${threadId}/turns/${turnId}`);
if (detail.status !== 200) await fail(`turn detail fetch failed: ${detail.status}`);
const items = detail.body?.items ?? [];
const texts = items.filter((it) => it.kind === 'assistant_text');
const replyText = texts.map((it) => String(it.text ?? '')).join('');
if (!replyText.trim()) await fail(`no assistant_text item; item types: ${items.map((i) => i.kind).join(',')}`);
if (replyText.includes(STUB_MARKER)) await fail(`reply is the stub notice, not a real model reply: "${replyText}"`);
if (deltaCount < 1) await fail(`no assistant_text_delta streamed (deltaCount=${deltaCount})`);

console.log('event kinds (first-seen order):', kinds.join(' -> '));
console.log(`assistant_text_delta frames: ${deltaCount}`);
console.log(`assistant reply: "${replyText.trim().slice(0, 120)}"`);
console.log('PASS: probe-turn-delegate (JUSCITE_READY -> threads -> turns -> SSE turn_completed -> real model reply, delegate=opencode)');
await cleanup(0);
