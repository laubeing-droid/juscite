#!/usr/bin/env node
/**
 * probe-threads - P0 endpoint surface against the stub runtime (spec §9).
 * Usage: node probes/probe-threads.mjs [--runtime-dist runtime/dist] [--port 18905]
 *
 * Checks:
 *  1. POST/GET/PATCH/DELETE /v1/threads CRUD
 *  2. POST turns -> {threadId,turnId,userMessageItemId}; GET turn detail -> items
 *  3. steer -> 200 + turn_steered on the SSE stream
 *  4. interrupt {discard:true} -> turn_aborted + non-user items removed
 *  5. 409 turn_in_progress on a running thread; 409 turn_not_running on a dead interrupt
 *  6. validation: empty prompt -> 400 validation_error
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const argOf = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const runtimeDist = argOf('--runtime-dist', 'runtime/dist');
const port = Number(argOf('--port', '18905'));
const TOKEN = 'probe-token-123';

const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-threads-'));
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

const base = `http://127.0.0.1:${port}`;
const jfetch = async (path, opts = {}) => {
  const res = await fetch(base + path, {
    ...opts,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const fail = async (msg) => {
  console.error('FAIL:', msg);
  console.error('stderr:', stderr.slice(-2000));
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 800)); // Windows: let the db file handle release before rm
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(1);
};

const t0 = Date.now();
while (!readyLine && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
if (!readyLine) fail('no JUSCITE_READY line within 12s');

/** Dedicated SSE read loop - racing reader.read() against a timeout loses the
 * in-flight chunk to the abandoned promise (probe-turn-delegate lesson). */
const collectSse = async (threadId, { until = () => false, deadlineMs = 8000, sinceSeq = 0, lastEventId = null } = {}) => {
  const ctrl = new AbortController();
  const qs = sinceSeq > 0 ? `since_seq=${sinceSeq}` : 'since_seq=0';
  const res = await fetch(`${base}/v1/threads/${threadId}/events?${qs}`, {
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(lastEventId !== null ? { 'last-event-id': String(lastEventId) } : {}),
    },
    signal: ctrl.signal,
  });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const frames = [];
  let buf = '';
  let closed = false;
  let error = null;
  const parseFrames = () => {
    for (const m of buf.matchAll(/id: (\d+)\nevent: (.+)\ndata: (.+)\n\n/g)) {
      try {
        frames.push({ seq: Number(m[1]), kind: m[2], payload: JSON.parse(m[3]) });
      } catch {
        frames.push({ seq: Number(m[1]), kind: m[2], payload: null });
      }
    }
    buf = buf.replace(/id: (\d+)\nevent: (.+)\ndata: (.+)\n\n/g, '');
  };
  const loop = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { closed = true; return; }
        buf += decoder.decode(value, { stream: true });
        parseFrames();
      }
    } catch (err) {
      if (!ctrl.signal.aborted) error = err;
      closed = true;
    }
  })();
  const deadline = Date.now() + deadlineMs;
  while (!closed && !error && Date.now() < deadline && !until(frames)) {
    await new Promise((r) => setTimeout(r, 150));
  }
  ctrl.abort();
  if (error) fail(`SSE read error: ${error}`);
  return frames;
};

// ---- 1. threads CRUD ----
const created = await jfetch('/v1/threads', { method: 'POST', body: JSON.stringify({ title: '探针线程' }) });
if (created.status !== 200 || !created.body?.id) fail(`thread create wrong: ${JSON.stringify(created)}`);
const tid = created.body.id;
const list = await jfetch('/v1/threads?limit=50');
if (!list.body?.threads?.some((t) => t.id === tid)) fail('thread list missing created thread');
const patched = await jfetch(`/v1/threads/${tid}`, { method: 'PATCH', body: JSON.stringify({ title: '改名会话' }) });
if (patched.status !== 200 || patched.body?.title !== '改名会话') fail(`thread patch wrong: ${JSON.stringify(patched)}`);
const gotOne = await jfetch(`/v1/threads/${tid}`);
if (gotOne.status !== 200 || gotOne.body?.title !== '改名会话') fail(`thread get wrong: ${JSON.stringify(gotOne.body)}`);

// ---- 2. turn lifecycle + detail ----
const turn1 = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '第一个问题' }) });
if (turn1.status !== 200 || !turn1.body?.turnId || !turn1.body?.userMessageItemId) {
  fail(`turn start response wrong: ${JSON.stringify(turn1)}`);
}
if (turn1.body.threadId !== tid) fail('turn start threadId mismatch');
await new Promise((r) => setTimeout(r, 800)); // stub streams ~13 chunks @20ms
const detail = await jfetch(`/v1/threads/${tid}/turns/${turn1.body.turnId}`);
if (detail.status !== 200 || detail.body?.status !== 'completed') fail(`turn detail wrong: ${JSON.stringify(detail.body)}`);
const kinds1 = (detail.body?.items ?? []).map((i) => i.kind);
if (!kinds1.includes('user_message') || !kinds1.includes('assistant_text')) {
  fail(`turn items missing user_message/assistant_text: ${kinds1.join(',')}`);
}

// ---- 3. steer -> 200 + turn_steered event ----
const turn2 = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '第二个问题' }) });
if (turn2.status !== 200) fail(`turn2 start failed: ${JSON.stringify(turn2)}`);
const steerFramesPromise = collectSse(tid, { until: (f) => f.some((x) => x.kind === 'turn_steered'), deadlineMs: 6000 });
const steer = await jfetch(`/v1/threads/${tid}/turns/${turn2.body.turnId}/steer`, {
  method: 'POST',
  body: JSON.stringify({ text: '向法律方向转向' }),
});
if (steer.status !== 200 || steer.body?.ok !== true) fail(`steer response wrong: ${JSON.stringify(steer)}`);
const steerFrames = await steerFramesPromise;
if (!steerFrames.some((f) => f.kind === 'turn_steered')) fail('turn_steered never appeared on the SSE stream');
await new Promise((r) => setTimeout(r, 700));

// ---- 4. interrupt {discard:true} -> turn_aborted + items pruned ----
const frames4 = collectSse(tid, { until: (f) => f.some((x) => x.kind === 'turn_aborted'), deadlineMs: 6000 });
const turn3 = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '会被打断的问题' }) });
if (turn3.status !== 200) fail(`turn3 start failed: ${JSON.stringify(turn3)}`);
const interrupt = await jfetch(`/v1/threads/${tid}/turns/${turn3.body.turnId}/interrupt`, {
  method: 'POST',
  body: JSON.stringify({ discard: true, reason: 'user-stop' }),
});
if (interrupt.status !== 200 || interrupt.body?.discard !== true) fail(`interrupt response wrong: ${JSON.stringify(interrupt)}`);
const abortedFrames = await frames4;
const abortEv = abortedFrames.find((f) => f.kind === 'turn_aborted' && f.payload?.turnId === turn3.body.turnId);
if (!abortEv) fail(`turn_aborted not emitted for turn3 (got: ${abortedFrames.map((f) => f.kind).join(',')})`);
const detail3 = await jfetch(`/v1/threads/${tid}/turns/${turn3.body.turnId}`);
if (detail3.body?.status !== 'aborted') fail(`turn3 status should be aborted: ${JSON.stringify(detail3.body?.status)}`);
const leftover = (detail3.body?.items ?? []).filter((i) => i.kind !== 'user_message');
if (leftover.length > 0) fail(`discard left non-user items: ${leftover.map((i) => i.kind).join(',')}`);

// ---- 5. conflict semantics ----
const deadInterrupt = await jfetch(`/v1/threads/${tid}/turns/${turn3.body.turnId}/interrupt`, {
  method: 'POST',
  body: JSON.stringify({ discard: true, reason: 'user-stop' }),
});
if (deadInterrupt.status !== 409 || deadInterrupt.body?.code !== 'turn_not_running') {
  fail(`interrupt on finished turn should be 409 turn_not_running: ${JSON.stringify(deadInterrupt)}`);
}
const frames5 = collectSse(tid, { until: () => false, deadlineMs: 4000 });
const turnBusy = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '占用中' }) });
if (turnBusy.status !== 200) fail(`busy-turn start failed: ${JSON.stringify(turnBusy)}`);
const conflict = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '并发拒绝' }) });
if (conflict.status !== 409 || conflict.body?.code !== 'turn_in_progress') {
  fail(`concurrent turn should be 409 turn_in_progress: ${JSON.stringify(conflict)}`);
}
await jfetch(`/v1/threads/${tid}/turns/${turnBusy.body.turnId}/interrupt`, { method: 'POST', body: JSON.stringify({ reason: 'disposed' }) });
await frames5;

// ---- 6. validation + delete ----
const emptyPrompt = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '' }) });
if (emptyPrompt.status !== 400 || emptyPrompt.body?.code !== 'validation_error') {
  fail(`empty prompt should be 400 validation_error: ${JSON.stringify(emptyPrompt)}`);
}
const del = await jfetch(`/v1/threads/${tid}`, { method: 'DELETE' });
if (del.status !== 200) fail(`thread delete failed: ${JSON.stringify(del)}`);
const gone = await jfetch(`/v1/threads/${tid}`);
if (gone.status !== 404 || gone.body?.code !== 'not_found') fail(`deleted thread should 404: ${JSON.stringify(gone)}`);

child.kill('SIGTERM');
await new Promise((r) => setTimeout(r, 800));
rmSync(dataDir, { recursive: true, force: true });
console.log('PASS: probe-threads (CRUD/turns/steer/interrupt-discard/409-semantics/validation)');
process.exit(0);
