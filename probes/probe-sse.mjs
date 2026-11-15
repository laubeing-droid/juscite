#!/usr/bin/env node
/**
 * probe-sse - SSE contract: per-thread monotonic seq, since_seq replay,
 * Last-Event-ID fallback, heartbeat frames, and the restart watermark
 * regression (heartbeat seqs must hold their place across a runtime respawn).
 * Usage: node probes/probe-sse.mjs [--runtime-dist runtime/dist] [--port 18906]
 *
 * Checks:
 *  1. seq starts at 1 and is strictly monotonic across turns
 *  2. ?since_seq=N replays only seq>N events (incl. a turn completed offline)
 *  3. Last-Event-ID header behaves like since_seq
 *  4. heartbeat frame every ~15s; heartbeat frames are PERSISTED (visible in replay)
 *  5. restart regression: after a runtime respawn on the same data dir, a client
 *     reconnecting with Last-Event-ID=<pre-restart watermark> still receives the
 *     new turn's events (no silent seq reuse/skip)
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
const port = Number(argOf('--port', '18906'));
const TOKEN = 'probe-token-123';

const entry = join(REPO_ROOT, runtimeDist, 'cli', 'serve-entry.js');
if (!existsSync(entry)) {
  console.error(`FAIL: ${entry} not found; build first (npm run build in runtime/)`);
  process.exit(1);
}

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-probe-sse-'));
let child = null;
let readyLine = null;
let stderr = '';
const spawnRuntime = () => {
  readyLine = null;
  stderr = '';
  child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', String(port), '--data-dir', dataDir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: TOKEN, JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => {
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (stderr += String(d)));
};
const waitReady = async () => {
  const t0 = Date.now();
  while (!readyLine && Date.now() - t0 < 12000) await new Promise((r) => setTimeout(r, 200));
  if (!readyLine) throw new Error(`no JUSCITE_READY within 12s; stderr=${stderr.slice(-500)}`);
};
const killRuntime = async () => {
  child?.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 800));
};

const base = `http://127.0.0.1:${port}`;
const jfetch = async (path, opts = {}) => {
  const res = await fetch(base + path, {
    ...opts,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const fail = (msg) => {
  console.error('FAIL:', msg);
  console.error('stderr:', stderr.slice(-2000));
  child?.kill('SIGKILL');
  rmSync(dataDir, { recursive: true, force: true });
  process.exit(1);
};

const collectSse = async (threadId, { until = () => false, deadlineMs = 8000, sinceSeq = 0, lastEventId = null } = {}) => {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/v1/threads/${threadId}/events?since_seq=${sinceSeq}`, {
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

try {
  spawnRuntime();
  await waitReady();

  const created = await jfetch('/v1/threads', { method: 'POST', body: JSON.stringify({ title: 'sse-probe' }) });
  if (!created.body?.id) fail(`thread create failed: ${JSON.stringify(created)}`);
  const tid = created.body.id;

  // ---- 1+2. monotonic seq + live stream across two turns ----
  const framesPromise = collectSse(tid, {
    until: (f) => f.filter((x) => x.kind === 'turn_completed').length >= 2,
    deadlineMs: 8000,
  });
  const t1 = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '第一轮' }) });
  if (t1.status !== 200) fail(`turn1 failed: ${JSON.stringify(t1)}`);
  await new Promise((r) => setTimeout(r, 700));
  const t2 = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '第二轮' }) });
  if (t2.status !== 200) fail(`turn2 failed: ${JSON.stringify(t2)}`);
  const frames = await framesPromise;
  if (frames.length === 0) fail('no SSE frames received');
  if (frames[0].seq !== 1) fail(`first frame seq should be 1, got ${frames[0].seq}`);
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].seq !== frames[i - 1].seq + 1) {
      fail(`seq not strictly monotonic: ${frames[i - 1].seq} -> ${frames[i].seq}`);
    }
  }
  const maxSeq = frames[frames.length - 1].seq;

  // ---- 3. offline turn + since_seq replay ----
  const t3 = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '离线第三轮' }) });
  if (t3.status !== 200) fail(`turn3 failed: ${JSON.stringify(t3)}`);
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const d = await jfetch(`/v1/threads/${tid}/turns/${t3.body.turnId}`);
    if (d.body?.status === 'completed') break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const replay = await collectSse(tid, { sinceSeq: maxSeq, deadlineMs: 4000, until: (f) => f.length > 0 });
  if (replay.some((f) => f.seq <= maxSeq)) fail(`replay delivered seq<=${maxSeq}: ${replay.map((f) => f.seq).join(',')}`);
  if (!replay.some((f) => f.kind === 'turn_completed' && f.payload?.turnId === t3.body.turnId)) {
    fail(`since_seq=${maxSeq} replay missed turn3 completion: ${replay.map((f) => `${f.seq}:${f.kind}`).join(',')}`);
  }

  // Last-Event-ID header fallback: same expectations
  const replayHdr = await collectSse(tid, { sinceSeq: 0, lastEventId: maxSeq, deadlineMs: 4000, until: (f) => f.length > 0 });
  if (!replayHdr.some((f) => f.seq > maxSeq)) fail(`Last-Event-ID header fallback delivered nothing beyond ${maxSeq}`);

  // ---- 4. heartbeat frame (~15s) + persistence in replay ----
  const hb = await collectSse(tid, {
    sinceSeq: 0,
    deadlineMs: 17000,
    until: (f) => f.some((x) => x.kind === 'heartbeat'),
  });
  const hbFrame = hb.find((f) => f.kind === 'heartbeat');
  if (!hbFrame) fail('no heartbeat frame within 17s');
  const hbReplay = await collectSse(tid, { sinceSeq: 0, deadlineMs: 3000, until: (f) => f.some((x) => x.kind === 'heartbeat') });
  if (!hbReplay.some((f) => f.kind === 'heartbeat')) {
    fail('heartbeat frame not persisted - restart would reuse its seq and silently skip real events');
  }

  // ---- 5. restart watermark regression ----
  const preRestartWatermark = Math.max(hbFrame.seq, maxSeq, ...replay.map((f) => f.seq));
  await killRuntime();
  spawnRuntime();
  await waitReady();
  const t4 = await jfetch(`/v1/threads/${tid}/turns`, { method: 'POST', body: JSON.stringify({ prompt: '重启后第四轮' }) });
  if (t4.status !== 200) fail(`turn4 after restart failed (thread locked?): ${JSON.stringify(t4)}`);
  const post = await collectSse(tid, {
    sinceSeq: 0,
    lastEventId: preRestartWatermark,
    deadlineMs: 6000,
    until: (f) => f.some((x) => x.kind === 'turn_completed' && x.payload?.turnId === t4.body.turnId),
  });
  const delivered = post.filter((f) => f.seq > preRestartWatermark);
  if (!delivered.some((f) => f.kind === 'turn_started' && f.payload?.turnId === t4.body.turnId)) {
    fail(
      `client with Last-Event-ID=${preRestartWatermark} missed the post-restart turn events ` +
        `(got: ${post.map((f) => `${f.seq}:${f.kind}`).join(',')}) - seq watermark was not restored from persisted heartbeats`,
    );
  }

  await killRuntime();
  rmSync(dataDir, { recursive: true, force: true });
  console.log('PASS: probe-sse (seq monotonic / since_seq replay / Last-Event-ID / heartbeat persisted / restart watermark)');
  process.exit(0);
} catch (err) {
  fail(String(err?.stack ?? err));
}
