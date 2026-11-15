#!/usr/bin/env node
/**
 * probe-crash-recovery - A12 crash recovery (spec feature-checklist A12 +
 * improvement-log 2026-11-15 zombie-turn fix). Simulates a process kill that
 * leaves a 'running' turn row behind, then restarts the runtime on the SAME
 * data dir and asserts the boot sweep converges the leftover to aborted and
 * the thread stays usable (the original bug: one dead turn locked a thread
 * forever with 409 turn_in_progress).
 * Usage: node probes/probe-crash-recovery.mjs [--runtime-dist runtime/dist] [--port 18910]
 *
 * Checks:
 *  1. first boot on a fresh data dir; create a thread; SIGKILL the runtime (hard crash)
 *  2. plant a leftover 'running' turn row in juscite.db (crash leftover)
 *  3. second boot on the same data dir -> stderr "recovered 1 interrupted turn(s)"
 *  4. GET turn detail -> status 'aborted'; SSE replay contains turn_aborted
 *  5. the thread accepts a NEW turn and it completes (no permanent lock)
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const argOf = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const runtimeDist = argOf('--runtime-dist', 'runtime/dist');
const port = Number(argOf('--port', '18910'));
const TOKEN = 'probe-token-123';

const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-crash-'));
const fail = async (msg) => {
  console.error('FAIL:', msg);
  if (child && child.exitCode === null) child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 800));
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(1);
};

/** Boot the runtime on the given data dir; resolve once JUSCITE_READY is seen. */
const boot = async (tag) => {
  const child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let readyLine = null;
  let stderr = '';
  child.stdout.on('data', (d) => {
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (stderr += String(d)));
  const t0 = Date.now();
  while (!readyLine && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 150));
  if (!readyLine) {
    child.kill('SIGKILL');
    await fail(`[${tag}] no JUSCITE_READY line within 12s; stderr: ${stderr.slice(-800)}`);
  }
  return { child, stderr };
};

const base = `http://127.0.0.1:${port}`;
const jfetch = async (path, opts = {}) => {
  const res = await fetch(base + path, {
    ...opts,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

// ---- 1. first boot (creates the fresh schema) + a thread, then hard-kill ----
const boot1 = await boot('boot1');
const created = await jfetch('/v1/threads', { method: 'POST', body: JSON.stringify({ title: 'crash-probe' }) });
if (created.status !== 200 || !created.body?.id) await fail(`thread create failed: ${JSON.stringify(created)}`);
const tid = created.body.id;
boot1.child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 1000)); // let the db handle release

// ---- 2. plant the crash leftover: a 'running' turn row ----
// better-sqlite3 is CJS and lives in runtime/node_modules - anchor a CJS
// resolver there (ESM cannot directory-import it)
const requireFromRuntime = createRequire(pathToFileURL(join(REPO_ROOT, 'runtime', 'resolve-anchor.js')));
const Database = requireFromRuntime('better-sqlite3');
const dbPath = join(dataDir, 'juscite.db');
if (!existsSync(dbPath)) await fail(`expected fresh-schema db at ${dbPath}`);
const db = new Database(dbPath);
const now = Date.now();
const leftTurnId = 'turn_crash_leftover';
db.prepare(
  'INSERT INTO turns (id, thread_id, status, error, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)',
).run(leftTurnId, tid, 'running', now, now);
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
for (const expected of ['threads', 'turns', 'items', 'events']) {
  if (!tables.includes(expected)) await fail(`fresh schema missing table ${expected}; got: ${tables.join(',')}`);
}
db.close();
console.log(`crash leftover planted: turn ${leftTurnId} status=running in ${dbPath}`);

// ---- 3. second boot -> boot sweep must converge the leftover ----
const boot2 = await boot('boot2');
if (!/\[juscite runtime\] recovered 1 interrupted turn\(s\)/.test(boot2.stderr)) {
  await fail(`recovery marker missing in stderr; tail: ${boot2.stderr.slice(-600)}`);
}
console.log('recovery marker OK: "recovered 1 interrupted turn(s)"');

// ---- 4. leftover turn is aborted + turn_aborted replayed on SSE ----
const detail = await jfetch(`/v1/threads/${tid}/turns/${leftTurnId}`);
if (detail.status !== 200 || detail.body?.status !== 'aborted') {
  await fail(`leftover turn should read aborted, got: ${JSON.stringify(detail.body)}`);
}
await new Promise((r) => setTimeout(r, 500));
const sseRes = await fetch(`${base}/v1/threads/${tid}/events?since_seq=0`, {
  headers: { authorization: `Bearer ${TOKEN}` },
});
const reader = sseRes.body.getReader();
const decoder = new TextDecoder();
let buf = '';
let sawAborted = false;
const deadline = Date.now() + 4000;
read: while (Date.now() < deadline) {
  const chunk = await Promise.race([
    reader.read(),
    new Promise((r) => setTimeout(() => r(null), 800)),
  ]);
  if (chunk === null) continue; // heartbeat cadence - keep polling until deadline
  if (chunk.done) break;
  buf += decoder.decode(chunk.value, { stream: true });
  if (/event: turn_aborted/.test(buf)) {
    sawAborted = true;
    break read;
  }
}
if (!sawAborted) await fail('turn_aborted not found in SSE replay after recovery');
console.log('converged turn OK: status=aborted, turn_aborted in replay');

// ---- 5. the thread accepts a NEW turn (the original bug: permanent lock) ----
const newTurn = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '复活后第一问' }) });
if (newTurn.status !== 200 || !newTurn.body?.turnId) {
  await fail(`thread still locked after recovery: ${JSON.stringify(newTurn)}`);
}
await new Promise((r) => setTimeout(r, 1200));
const newDetail = await jfetch(`/v1/threads/${tid}/turns/${newTurn.body.turnId}`);
if (newDetail.body?.status !== 'completed') await fail(`post-recovery turn did not complete: ${JSON.stringify(newDetail.body?.status)}`);
console.log('thread usable again: new turn completed');

boot2.child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 800));
rmSync(dataDir, { recursive: true, force: true });
console.log('PASS: probe-crash-recovery (leftover running turn -> aborted on boot, thread unlocked)');
process.exit(0);
