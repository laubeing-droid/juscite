#!/usr/bin/env node
/**
 * probe-stress-concurrency - 并发时序压测（跑绿 + 指标）。
 *   A. 多线程并发：8 线程并行 turn + 各自 SSE 并发订阅 —— per-thread seq 严格单调无重复、
 *      全部收敛、第二波全 200（线程解锁）。
 *   B. 同线程并发操作：并发双 POST turn → 恰一个 200 + 一个 409；并发 steer+interrupt →
 *      双 200、单终态、线程解锁。
 *   C. SSE 并发订阅：同一 turn 期间 5 个并发订阅者 —— 各流 seq 严格递增、
 *      早连者是晚连者的前缀、全部看到终态。
 * 指标：各段耗时、每线程事件数、单线程吞吐。
 */
import { spawnRt, waitReady, req, sleep, cleanupRt, openSse, parseFrames, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const PORT = 18941;
const rt = spawnRt({ port: PORT });
const metrics = {};
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');

  // ---------- A. 8 threads, parallel turns + parallel SSE ----------
  const threads = [];
  for (let i = 0; i < 8; i++) threads.push((await req(rt, '/v1/threads', { method: 'POST', body: { title: `conc-${i}` } })).json.id);
  const sses = [];
  for (const t of threads) sses.push(await openSse(rt, t));
  const t0 = Date.now();
  const starts = await Promise.all(threads.map((t) => req(rt, `/v1/threads/${t}/turns`, { method: 'POST', body: { prompt: `p-${t}` } })));
  metrics.a_allStarts200 = starts.every((r) => r.status === 200);
    check('A1', '8 线程并发 turn 全部 200', metrics.a_allStarts200, starts.map((r) => r.status).join(','));

  const t1 = Date.now();
  while (Date.now() - t1 < 15000) {
    const rows = await Promise.all(threads.map((t, i) => req(rt, `/v1/threads/${t}/turns/${starts[i].json.turnId}`)));
    if (rows.every((r) => r.json.status !== 'running')) break;
    await sleep(200);
  }
  metrics.a_waveMs = Date.now() - t0;
  const finals = await Promise.all(threads.map((t, i) => req(rt, `/v1/threads/${t}/turns/${starts[i].json.turnId}`)));
  const allCompleted = finals.every((r) => r.json.status === 'completed');
  allCompleted;
  check('A2', '8 线程全部收敛 completed', allCompleted, finals.map((r) => r.json.status).join(','));

  let seqOk = true;
  const perThread = [];
  for (const s of sses) {
    const frames = parseFrames(s).filter((f) => f.kind !== 'heartbeat');
    const seqs = frames.map((f) => f.seq);
    const mono = seqs.every((v, i) => i === 0 || v > seqs[i - 1]);
    const uniq = new Set(seqs).size === seqs.length;
    if (!mono || !uniq) seqOk = false;
    perThread.push(seqs.length);
  }
  seqOk;
  check('A3', 'per-thread seq 严格单调、无重复（SSE 并发订阅下）', seqOk, `frames per thread=${JSON.stringify(perThread)}`);
  metrics.a_eventsPerThread = perThread;

  // second wave on the same thread set while SSE readers live
  const wave2 = await Promise.all(threads.map((t) => req(rt, `/v1/threads/${t}/turns`, { method: 'POST', body: { prompt: 'second' } })));
  metrics.a_secondWave200 = wave2.every((r) => r.status === 200);
  metrics.a_secondWave200;
  check('A4', '第二波并发全部 200（线程全部解锁）', metrics.a_secondWave200, wave2.map((r) => r.status).join(','));
  await sleep(900);

  // ---------- B. same-thread concurrent operations ----------
  const th = (await req(rt, '/v1/threads', { method: 'POST', body: { title: 'same-thread' } })).json.id;
  const [d1, d2] = await Promise.all([
    req(rt, `/v1/threads/${th}/turns`, { method: 'POST', body: { prompt: 'first' } }),
    req(rt, `/v1/threads/${th}/turns`, { method: 'POST', body: { prompt: 'second' } }),
  ]);
  const statuses = [d1.status, d2.status].sort();
  const b1 = statuses[0] === 200 && statuses[1] === 409;
  b1;
  check('B1', '同线程并发双 POST：恰一个 200 + 一个 409 turn_in_progress', b1, `${d1.status}/${d2.status}`);

  const winner = d1.status === 200 ? d1 : d2;
  await sleep(30);
  const [steerRes, intRes] = await Promise.all([
    req(rt, `/v1/threads/${th}/turns/${winner.json.turnId}/steer`, { method: 'POST', body: { text: '转向' } }),
    req(rt, `/v1/threads/${th}/turns/${winner.json.turnId}/interrupt`, { method: 'POST', body: { discard: false } }),
  ]);
  await sleep(500);
  const row = await req(rt, `/v1/threads/${th}/turns/${winner.json.turnId}`);
  const after = await req(rt, `/v1/threads/${th}/turns`, { method: 'POST', body: { prompt: 'after' } });
  const b2 = steerRes.status === 200 && intRes.status === 200 && ['aborted', 'completed'].includes(row.json.status) && after.status === 200;
  b2;
  check('B2', '并发 steer+interrupt：双 200、单终态、线程随后解锁', b2, `steer=${steerRes.status} int=${intRes.status} final=${row.json.status} next=${after.status}`);
  // terminate the leftover turn if the interrupt lost the race
  if (after.status === 200) {
    await sleep(100);
    await req(rt, `/v1/threads/${th}/turns/${after.json.turnId}/interrupt`, { method: 'POST', body: {} }).catch(() => {});
  }

  // ---------- C. concurrent subscribers on one live turn ----------
  const thC = (await req(rt, '/v1/threads', { method: 'POST', body: { title: 'multi-sub' } })).json.id;
  const turnC = await req(rt, `/v1/threads/${thC}/turns`, { method: 'POST', body: { prompt: 'stream' } });
  const subs = [];
  for (let i = 0; i < 5; i++) {
    subs.push(await openSse(rt, thC));
    if (i < 4) await sleep(15); // staggered mid-turn joins
  }
  await sleep(1200);
  const seqLists = subs.map((s) => parseFrames(s).filter((f) => f.kind !== 'heartbeat').map((f) => f.seq));
  const allMono = seqLists.every((ls) => ls.every((v, i) => i === 0 || v > ls[i - 1]));
  const earliest = seqLists[0];
  const prefixOk = seqLists.every((ls) => ls.length <= earliest.length && ls.every((v, i) => earliest[i] === v));
  const allTerminal = seqLists.every((ls, i) => parseFrames(subs[i]).some((f) => ['turn_completed', 'turn_failed', 'turn_aborted'].includes(f.kind)));
  const c1 = turnC.status === 200 && allMono && prefixOk && allTerminal;
  c1;
  check('C1', '5 并发订阅者：各流严格递增、早连者为公共前缀、全部看到终态', c1, `lens=${JSON.stringify(seqLists.map((l) => l.length))}`);
  metrics.c_subscriberFrames = seqLists.map((l) => l.length);

  for (const s of sses) s.abort();
  for (const s of subs) s.abort();
  metrics.a_turnDurationMs = metrics.a_waveMs;
  console.log(`METRICS ${JSON.stringify(metrics)}`);
} catch (err) {
  check('case', '探针执行完整', false, String(err).slice(0, 300));
} finally {
  cleanupRt(rt);
}
const code = finish('probe-stress-concurrency');
process.exit(code === 0 ? 0 : 1);
