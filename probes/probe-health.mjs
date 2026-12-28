#!/usr/bin/env node
/**
 * probe-health - validates the shell-facing process contract (spec §1).
 * Usage: node probes/probe-health.mjs [--runtime-dist runtime/dist] [--port 18899]
 *
 * Checks:
 *  1. process starts and prints `JUSCITE_READY {json}` on stdout
 *  2. GET /health (no auth) -> {"status":"ok","service":"juscite","mode":"serve"}
 *  3. GET /v1/threads without token -> 401 {"code":"unauthorized","message":"bearer token required"}
 *     (message must match /bearer token required/i - shell detection depends on it)
 *  4. GET /v1/threads with token -> 200 list
 *  5. GET /v1/runtime/info with token -> model/port/dataDir echo
 *  6. private shutdown IPC exits cleanly and awaits owned plugin disposal
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const argOf = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
// repo root anchored to the probe file's location - works from any invocation cwd
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url)); // probes/ -> repo root
const runtimeDist = argOf('--runtime-dist', 'runtime/dist');
const port = Number(argOf('--port', '18899'));
const TOKEN = 'probe-token-123';

const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-'));
for (const name of ['tmp', 'roaming', 'local', 'dsh']) mkdirSync(join(dataDir, name));
const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
Object.assign(env, { HOME: dataDir, USERPROFILE: dataDir, APPDATA: join(dataDir, 'roaming'), LOCALAPPDATA: join(dataDir, 'local'), DSH_HOME: join(dataDir, 'dsh'), TEMP: join(dataDir, 'tmp'), TMP: join(dataDir, 'tmp'), JUSCITE_DATA_DIR: dataDir, ELECTRON_RUN_AS_NODE: '1', JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub', JUSCITE_API_KEY: 'synthetic-health-only', JUSCITE_MODEL: 'different-env-model', JUSCITE_BASE_URL: 'http://127.0.0.1:2/v1' });
let launchEntry = entry;
if (args.includes('--trace-startup')) {
  // Explicit diagnostic only: synchronous loader hooks are not the normal CLI path.
  launchEntry = join(dataDir, 'startup-trace.mjs');
  writeFileSync(launchEntry, `import {registerHooks} from 'node:module';\nconst started=Date.now();\nregisterHooks({load(url,context,next){process.stderr.write('STARTUP_LOAD '+(Date.now()-started)+' '+url+'\\n');return next(url,context)}});\nawait import(${JSON.stringify(pathToFileURL(entry).href)});\nprocess.stderr.write('STARTUP_IMPORT_DONE '+(Date.now()-started)+'\\n');\n`);
}
const child = spawn(process.execPath, [launchEntry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir, '--model', 'probe-model', '--base-url', 'http://127.0.0.1:1/v1', '--endpoint-format', 'chat_completions'], {
  env,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
});
const syntheticSecrets = new Map();
child.on('message', message => {
  if (message?.jusciteKeychain !== 1) return;
  if (message.op === 'set') syntheticSecrets.set(message.name, message.value);
  if (message.op === 'delete') syntheticSecrets.delete(message.name);
  child.send({ jusciteKeychain: 1, id: message.id, ok: true, ...(message.op === 'get' ? { value: syntheticSecrets.get(message.name) ?? null } : {}) });
});
const closed = once(child, 'close');
let shutdown;
const stop = () => shutdown ??= (async () => {
  if (child.exitCode === null && child.signalCode === null && child.connected) child.send({ type: 'juscite-runtime-shutdown' });
  let timer;
  try {
    await Promise.race([closed, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('owned runtime shutdown exceeded 10s')), 10000); })]);
    if (child.exitCode !== 0) throw Error(`owned runtime exited ${child.exitCode} (${child.signalCode})`);
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
    throw error;
  } finally { clearTimeout(timer); }
})();

let readyLine = null;
let stderr = '';
let stdout = '';
child.stdout.on('data', (d) => {
  stdout = (stdout + String(d)).slice(-4000);
  for (const line of String(d).split('\n')) {
    if (line.startsWith('JUSCITE_READY ')) readyLine = line.slice('JUSCITE_READY '.length).trim();
  }
});
child.stderr.on('data', (d) => (stderr += String(d)));

const base = `http://127.0.0.1:${port}`;
const get = async (path, withToken = true) => {
  const res = await fetch(base + path, { headers: withToken ? { authorization: `Bearer ${TOKEN}` } : {} });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const fail = async (msg) => {
  console.error('FAIL:', msg);
  console.error('stderr:', stderr.slice(-2000));
  console.error('stdout:', stdout.slice(-2000), 'child:', { exitCode: child.exitCode, signalCode: child.signalCode });
  try { await stop(); } catch (error) { console.error('FAIL: owned cleanup:', error.message); }
  finally { rmSync(dataDir, { recursive: true, force: true }); }
  process.exit(1);
};

try {
// 1. ready line within 12s (shell timeout)
const t0 = Date.now();
while (!readyLine && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
if (!readyLine) await fail('no JUSCITE_READY line within 12s');
const ready = JSON.parse(readyLine);
console.log('READY elapsed ms:', Date.now() - t0);
if (ready.service !== 'juscite' || ready.mode !== 'serve' || ready.port !== port)
  await fail(`ready line shape wrong: ${readyLine}`);

// 2. health shape
const health = await get('/health', false);
if (health.status !== 200 || health.body?.status !== 'ok' || health.body?.service !== 'juscite' || health.body?.mode !== 'serve')
  await fail(`health body wrong: ${JSON.stringify(health.body)}`);
for (const method of ['POST', 'PUT', 'DELETE']) {
  const bad = await fetch(`http://127.0.0.1:${port}/health`, { method });
  if (bad.status !== 405 || bad.headers.get('allow') !== 'GET, HEAD') await fail(`/health ${method} must be 405 + Allow, got ${bad.status}`);
}
if ((await fetch(`http://127.0.0.1:${port}/health`, { method: 'HEAD' })).status !== 200) await fail('/health HEAD must be 200');
await new Promise((resolve, reject) => child.send({ type: 'juscite-runtime-started' }, error => error ? reject(error) : resolve()));

// 3. 401 semantics (message must contain "bearer token required")
const noAuth = await get('/v1/threads', false);
if (noAuth.status !== 401 || !/bearer token required/i.test(noAuth.body?.message ?? ''))
  await fail(`401 semantics wrong: ${JSON.stringify(noAuth)}`);

// 4. authed list
const list = await get('/v1/threads');
if (list.status !== 200 || !Array.isArray(list.body?.threads)) await fail(`threads list wrong: ${JSON.stringify(list)}`);

// 5. runtime info echo
const info = await get('/v1/runtime/info');
if (info.status !== 200 || info.body?.model !== 'probe-model' || info.body?.port !== port)
  await fail(`runtime info wrong: ${JSON.stringify(info.body)}`);

// create a thread + turn (stub delegate) then wait for completion via SSE replay
const createRes = await fetch(`${base}/v1/threads`, {
  method: 'POST',
  headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ title: 'probe' }),
});
const thread = await createRes.json();
const turnRes = await fetch(`${base}/v1/threads/${thread.id}/turns`, {
  method: 'POST',
  headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ prompt: 'hello' }),
});
const turn = await turnRes.json();
if (!turn.turnId || !turn.userMessageItemId) await fail(`turn start response wrong: ${JSON.stringify(turn)}`);

// 6. SSE replay contains the full turn lifecycle (stream never closes - read with deadline)
await new Promise((r) => setTimeout(r, 1500));
const sseCtrl = new AbortController();
const sseRes = await fetch(`${base}/v1/threads/${thread.id}/events?since_seq=0`, {
  headers: { authorization: `Bearer ${TOKEN}` },
  signal: sseCtrl.signal,
});
const reader = sseRes.body.getReader();
const decoder = new TextDecoder();
let sseBuf = '';
const kinds = [];
// dedicated read loop - racing reader.read() against a timeout loses the
// in-flight chunk to the abandoned promise (same bug probe-turn-delegate hit:
// turn_completed frames went missing)
let sseClosed = false;
let sseError = null;
const readLoop = (async () => {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) { sseClosed = true; return; }
      sseBuf += decoder.decode(value, { stream: true });
      for (const m of sseBuf.matchAll(/^event: (.+)$/gm)) {
        const k = m[1];
        if (!kinds.includes(k)) kinds.push(k);
      }
    }
  } catch (err) {
    if (!sseCtrl.signal.aborted) sseError = err;
    sseClosed = true;
  }
})();
const sseDeadline = Date.now() + 8000;
while (!sseClosed && !sseError && Date.now() < sseDeadline && !kinds.includes('turn_completed')) {
  await new Promise((r) => setTimeout(r, 200));
}
sseCtrl.abort();
if (sseError) await fail(`SSE read error: ${sseError}`);
for (const expected of ['turn_started', 'item_created', 'assistant_text_delta', 'turn_completed']) {
  if (!kinds.includes(expected)) await fail(`SSE missing event kind ${expected}; got: ${kinds.join(',')}`);
}

await stop();
rmSync(dataDir, { recursive: true, force: true });
console.log('PASS: probe-health (ready/health/401/list/info/turn-lifecycle/sse-replay)');
} catch (error) {
  await fail(error.stack ?? String(error));
}
process.exit(0);
