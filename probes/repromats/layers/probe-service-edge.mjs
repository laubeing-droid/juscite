/**
 * L-02 service-layer audit (bug-hunt 2026-11-15, 分层递归抽查员).
 * Targets: EventBus seq + watermark under concurrency/restart, SQLite lifecycle
 * (corrupt db / bad event rows), SSE connection management (concurrent
 * subscribers, mid-stream client abort, replay window), full turn state machine
 * (running -> completed / failed / aborted / aborted-discard / hardcap).
 *
 * Usage: node probes/repromats/layers/probe-service-edge.mjs
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import * as lib from './lib-spawn.mjs';
const { spawnRuntime, waitReady, req, sleep, cleanup, report, openSse, parseFrames, REPO_ROOT } = lib;

const PORT = 18820;
const out = {};
let rt;

// better-sqlite3 from runtime's node_modules (probe-side DB surgery only)
const requireFromRuntime = createRequire(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'cli', 'serve-entry.js')));
const Database = requireFromRuntime('better-sqlite3');

const mkThread = async (r, title) => (await req(r, '/v1/threads', { method: 'POST', body: { title } })).json;

try {
  // ============================================================
  // A. turn state machine: completed / aborted(discard) / hardcap / 409
  // ============================================================
  rt = spawnRuntime({ port: PORT });
  await waitReady(rt);
  const th = await mkThread(rt, 'state-machine');

  // A1 normal completion + thread unlocked afterwards
  const t1 = await req(rt, `/v1/threads/${th.id}/turns`, { method: 'POST', body: { prompt: 'hello' } });
  await sleep(600);
  const t1detail = await req(rt, `/v1/threads/${th.id}/turns/${t1.json.turnId}`);
  out.a1_normal = { startStatus: t1.status, finalStatus: t1detail.json.status, items: t1detail.json.items.length };

  // A2 interrupt with discard mid-stub-stream (stub streams ~6 chunks x 20ms)
  const t2 = await req(rt, `/v1/threads/${th.id}/turns`, { method: 'POST', body: { prompt: 'to-be-interrupted' } });
  await sleep(50);
  const i2 = await req(rt, `/v1/threads/${th.id}/turns/${t2.json.turnId}/interrupt`, { method: 'POST', body: { discard: true } });
  await sleep(400);
  const t2detail = await req(rt, `/v1/threads/${th.id}/turns/${t2.json.turnId}`);
  out.a2_interruptDiscard = {
    interruptStatus: i2.status,
    finalStatus: t2detail.json.status,
    itemIds: t2detail.json.items.map((i) => i.kind),
  };

  // A3 concurrent second turn on same thread while one is running -> 409
  const t3 = await req(rt, `/v1/threads/${th.id}/turns`, { method: 'POST', body: { prompt: 'first' } });
  const t3b = await req(rt, `/v1/threads/${th.id}/turns`, { method: 'POST', body: { prompt: 'second' } });
  out.a3_doubleTurn = { first: t3.status, second: t3b.status, secondCode: t3b.json.code };
  await req(rt, `/v1/threads/${th.id}/turns/${t3.json.turnId}/interrupt`, { method: 'POST', body: {} });
  await sleep(300);

  // A4 concurrent steer + interrupt on the same running turn
  const t4 = await req(rt, `/v1/threads/${th.id}/turns`, { method: 'POST', body: { prompt: 'steer-me' } });
  await sleep(30);
  const steerP = req(rt, `/v1/threads/${th.id}/turns/${t4.json.turnId}/steer`, { method: 'POST', body: { text: '转向' } });
  const intP = req(rt, `/v1/threads/${th.id}/turns/${t4.json.turnId}/interrupt`, { method: 'POST', body: { discard: false } });
  const [steerRes, intRes] = await Promise.all([steerP, intP]);
  await sleep(400);
  const t4detail = await req(rt, `/v1/threads/${th.id}/turns/${t4.json.turnId}`);
  out.a4_steerPlusInterrupt = {
    steer: steerRes.status,
    interrupt: intRes.status,
    finalStatus: t4detail.json.status,
  };
  const after = await req(rt, `/v1/threads/${th.id}/turns`, { method: 'POST', body: { prompt: 'after' } });
  out.a4_threadUnlockedAfterAbort = after.status;
  await sleep(500);
  await req(rt, `/v1/threads/${th.id}/turns/${after.json.turnId}/interrupt`, { method: 'POST', body: {} }).catch(() => {});
  await sleep(200);
  cleanup(rt);
  await sleep(300);

  // ============================================================
  // B. hard cap guardrail -> aborted (env-tuned small cap)
  // ============================================================
  rt = spawnRuntime({ port: PORT + 1, extraEnv: { JUSCITE_TURN_HARD_CAP_MS: '60' } });
  await waitReady(rt);
  const thB = await mkThread(rt, 'hardcap');
  const tB = await req(rt, `/v1/threads/${thB.id}/turns`, { method: 'POST', body: { prompt: 'slow' } });
  await sleep(800);
  const tBdetail = await req(rt, `/v1/threads/${thB.id}/turns/${tB.json.turnId}`);
  const sseB = await openSse(rt, thB.id);
  await sleep(700);
  const framesB = parseFrames(sseB);
  sseB.abort();
  out.b_hardcap = {
    status: tBdetail.json.status,
    error: String(tBdetail.json.error).slice(0, 80),
    sawErrorEvent: framesB.some((f) => f.kind === 'error'),
    sawTurnAborted: framesB.some((f) => f.kind === 'turn_aborted'),
  };
  const nextTurn = await req(rt, `/v1/threads/${thB.id}/turns`, { method: 'POST', body: { prompt: 'after-hardcap' } });
  out.b_threadUnlockedAfterHardcap = nextTurn.status;
  cleanup(rt);
  await sleep(300);

  // ============================================================
  // C. in-proc failed-path: delegate throws -> failed + error item
  // ============================================================
  {
    const { openStore } = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'store', 'db.js')).href);
    const { EventBus } = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'server', 'events.js')).href);
    const { TurnManager } = await import(pathToFileURL(join(REPO_ROOT, 'runtime', 'dist', 'delegate', 'turn-manager.js')).href);
    const dir = mkdtempSync(join(tmpdir(), 'juscite-layer-fail-'));
    const store = openStore(dir);
    const bus = new EventBus(store);
    const events = [];
    bus.subscribe('thread_fail', (ev) => events.push(ev));
    const throwing = {
      name: 'throwing',
      async execute(input) { input.emit('assistant_text_delta', { item: { text: 'x' } }, 'i1'); throw new Error('kernel exploded'); },
      async abort() {},
    };
    const turns = new TurnManager(store, bus, throwing);
    const rec = store.createThread({ id: 'thread_fail', title: 't', status: 'idle', mode: 'agent' });
    const resp = turns.startTurn(rec.id, { prompt: 'go' });
    await sleep(300);
    const turnRow = store.getTurn(resp.turnId);
    out.c_failedPath = {
      status: turnRow.status,
      error: turnRow.error,
      items: store.listItemsOfTurn(resp.turnId).map((i) => i.kind),
      errorEventEmitted: events.some((e) => e.kind === 'error'),
      turnFailedEvent: events.some((e) => e.kind === 'turn_failed'),
      threadUnlocked: store.runningTurnOfThread(rec.id) === undefined,
    };
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* better-sqlite3 handle stays open for process life (Store has no close()) - temp dir is disposable */ }
  }

  // ============================================================
  // D. concurrency: 8 threads, parallel turns + parallel SSE, seq monotonic
  // ============================================================
  rt = spawnRuntime({ port: PORT + 2 });
  await waitReady(rt);
  const threads = [];
  for (let i = 0; i < 8; i++) threads.push(await mkThread(rt, `conc-${i}`));
  const sses = [];
  for (const t of threads) sses.push(await openSse(rt, t.id));
  const turnResults = await Promise.all(
    threads.map((t) => req(rt, `/v1/threads/${t.id}/turns`, { method: 'POST', body: { prompt: `p-${t.id}` } })),
  );
  await sleep(1200);
  const seqReport = [];
  let seqOk = true;
  for (let i = 0; i < threads.length; i++) {
    const frames = parseFrames(sses[i]).filter((f) => f.seq !== undefined && f.kind !== 'heartbeat');
    const seqs = frames.map((f) => f.seq);
    const monotonic = seqs.every((s, j) => j === 0 || s > seqs[j - 1]);
    const noDup = new Set(seqs).size === seqs.length;
    if (!monotonic || !noDup) seqOk = false;
    seqReport.push(`${threads[i].id.slice(0, 14)}: n=${seqs.length} mono=${monotonic} uniq=${noDup}`);
  }
  out.d_concurrency = { allStarts: turnResults.every((r) => r.status === 200), perThread: seqReport, seqOk };
  const completion = await Promise.all(threads.map((t) => req(rt, `/v1/threads/${t.id}`)));
  out.d_allIdleAfter = completion.every((c) => c.json.status !== 'running');
  // concurrent second wave on the SAME thread set while SSE readers live
  const wave2 = await Promise.all(threads.map((t) => req(rt, `/v1/threads/${t.id}/turns`, { method: 'POST', body: { prompt: 'second' } })));
  out.d_secondWaveAll200 = wave2.every((r) => r.status === 200);
  await sleep(900);
  for (const s of sses) s.abort();
  await sleep(200);

  // ============================================================
  // E. SSE client aborts mid-stream, then reconnect + replay
  // ============================================================
  const thE = await mkThread(rt, 'midstream-abort');
  const sseE = await openSse(rt, thE.id);
  await req(rt, `/v1/threads/${thE.id}/turns`, { method: 'POST', body: { prompt: 'stream-then-die' } });
  await sleep(60);
  sseE.abort(); // client disappears mid-turn
  await sleep(500);
  const healthAfter = await req(rt, '/health', { token: false });
  const sseE2 = await openSse(rt, thE.id); // reconnect with replay
  await sleep(700);
  const framesE2 = parseFrames(sseE2);
  sseE2.abort();
  out.e_midstreamAbort = {
    serverAlive: healthAfter.status === 200,
    replayKinds: [...new Set(framesE2.map((f) => f.kind))],
    hasTerminal: framesE2.some((f) => f.kind === 'turn_completed' || f.kind === 'turn_failed'),
  };

  // ============================================================
  // F. restart watermark on a shared dataDir (kill -9 mid-life)
  // ============================================================
  const dataDir = rt.dataDir;
  const thF = await mkThread(rt, 'restart-wm');
  await req(rt, `/v1/threads/${thF.id}/turns`, { method: 'POST', body: { prompt: 'before-restart' } });
  await sleep(600);
  rt.child.kill('SIGKILL');
  await sleep(500);
  rt = spawnRuntime({ port: PORT + 2, dataDir }); // same dir, fresh process
  await waitReady(rt);
  const sseF = await openSse(rt, thF.id);
  await sleep(400);
  const before = parseFrames(sseF).length;
  const turnF2 = await req(rt, `/v1/threads/${thF.id}/turns`, { method: 'POST', body: { prompt: 'after-restart' } });
  await sleep(800);
  const framesF = parseFrames(sseF);
  const seqsF = framesF.map((f) => f.seq).filter((s) => s !== undefined);
  const replaySeqs = seqsF.slice(0, before);
  const liveSeqs = seqsF.slice(before);
  out.f_restartWatermark = {
    secondTurn: turnF2.status,
    replayCount: before,
    replayContinues: replaySeqs.length === 0 || liveSeqs.length === 0 || liveSeqs[0] > replaySeqs[replaySeqs.length - 1],
    replayMono: replaySeqs.every((s, i) => i === 0 || s > replaySeqs[i - 1]),
  };
  sseF.abort();
  cleanup(rt);
  await sleep(300);

  // ============================================================
  // G. bad rows in SQLite: invalid-JSON event payload, then restart
  // ============================================================
  const dataDirG = mkdtempSync(join(tmpdir(), 'juscite-layer-badrows-'));
  rt = spawnRuntime({ port: PORT + 3, dataDir: dataDirG });
  await waitReady(rt);
  const thG = await mkThread(rt, 'bad-rows');
  await req(rt, `/v1/threads/${thG.id}/turns`, { method: 'POST', body: { prompt: 'before-poison' } });
  await sleep(600);
  rt.child.kill('SIGKILL');
  await sleep(400);
  {
    const db = new Database(join(dataDirG, 'juscite.db'));
    // poison 1: unparseable payload at the END of the seq line
    db.prepare(`INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, ?, 'usage', 'not-json{', 0)`).run(thG.id, 90000);
    // poison 2: a 'usage' row whose payload is valid JSON but garbage shape
    db.prepare(`INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, ?, 'usage', '{"seq":90001}', 0)`).run(thG.id, 90001);
    db.close();
  }
  rt = spawnRuntime({ port: PORT + 3, dataDir: dataDirG });
  await waitReady(rt);
  const sseG = await openSse(rt, thG.id);
  // watch the stream: does it die (headers already sent) instead of erroring cleanly?
  await sleep(900);
  const gFrames = parseFrames(sseG);
  const gClosedEarly = sseG.closed && gFrames.length > 0;
  sseG.abort();
  const usage = await req(rt, '/v1/usage');
  const newTurn = await req(rt, `/v1/threads/${thG.id}/turns`, { method: 'POST', body: { prompt: 'after-poison' } });
  out.g_badRows = {
    sseClosedUnexpectedly: gClosedEarly,
    framesBeforeDeath: gFrames.length,
    usageEndpoint: { status: usage.status, code: usage.json?.code },
    newTurnAfterPoison: newTurn.status,
  };
  cleanup(rt);
  await sleep(300);
  try { rmSync(dataDirG, { recursive: true, force: true }); } catch { /* WAL file lock lingers briefly on Windows; temp dir is disposable */ }

  // ============================================================
  // H. corrupt juscite.db file (not SQLite at all) -> boot behavior
  // ============================================================
  const dataDirH = mkdtempSync(join(tmpdir(), 'juscite-layer-corrupt-'));
  writeFileSync(join(dataDirH, 'juscite.db'), Buffer.from('this is definitely not a sqlite database file'.repeat(100)));
  rt = spawnRuntime({ port: PORT + 4, dataDir: dataDirH });
  const t0 = Date.now();
  while (!rt.dead && Date.now() - t0 < 6000) await sleep(100);
  out.h_corruptDb = {
    exited: rt.dead,
    readyLine: rt.readyLine,
    stderrTail: rt.stderr.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300),
  };
  cleanup(rt);
  try { rmSync(dataDirH, { recursive: true, force: true }); } catch { /* disposable */ }

  report('L-02 service-layer edge results', out);
  console.log('\nDONE L-02 (results above; findings assessed in 02-layer-findings.md)');
  process.exit(0);
} catch (err) {
  console.error('PROBE ERROR:', err);
  if (rt) cleanup(rt);
  process.exit(1);
}
