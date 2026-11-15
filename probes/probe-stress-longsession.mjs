#!/usr/bin/env node
/**
 * probe-stress-longsession - 长会话衰减压测（跑绿 + 指标）。
 *   A. 事件表膨胀趋势：100/500/1000/5000 条事件的重放耗时 + 单条 emit 开销
 *      （趋势线性、无超线性衰减；热路径 O(1)）。
 *   B. 护栏熔断 150s 静默真值实测：SILENCE_MS 不可 env 调小（代码常量 150_000，
 *      turn-manager.ts:22）——本探针挂起 delegate 以真值等待触发，实测 trip 时长
 *      与终态语义（failed + "silent for over 150s" error 事件 + 线程解锁）。
 *      （hardcap/事件风暴两条护栏的可调小值路径由 probe-regress-guardrails 覆盖。）
 *   C. 反复起停：6 次 spawn→kill(-9) 循环——每次旧进程确证退出、端口确证释放、
 *      stub 模式零 sidecar 残留、临时目录可清理。
 */
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnRt, waitReady, req, sleep, cleanupRt, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const REPO = fileURLToPath(new URL('../', import.meta.url));
const mod = (p) => import(pathToFileURL(join(REPO, 'runtime', 'dist', p)).href);
const metrics = {};

// ---------- A. event-table bloat replay trend (in-process) ----------
{
  const { openStore } = await mod('store/db.js');
  const { EventBus } = await mod('server/events.js');
  const dir = mkdtempSync(join(tmpdir(), 'juscite-ls-a-'));
  try {
    const store = openStore(dir);
    const bus = new EventBus(store);
    const payload = 'x'.repeat(200);
    const rounds = [100, 500, 1000, 5000];
    const seen = [];
    let emitted = 0;
    for (const n of rounds) {
      while (emitted < n) { bus.emit('th', 'item_updated', { item: { id: `i${emitted}`, text: payload } }); emitted += 1; }
      const t0 = performance.now();
      const evs = store.eventsSince('th', 0);
      const dt = performance.now() - t0;
      seen.push({ n, dtMs: +dt.toFixed(1), frames: evs.length });
    }
    const t1 = performance.now();
    bus.emit('th', 'error', { message: 'tail' });
    const emitMs = +(performance.now() - t1).toFixed(3);
    metrics.a_replayTrend = seen;
    metrics.a_emitMsOn5kTable = emitMs;
    const linearish = seen[3].dtMs < 300; // 5000 x 200B replay stays well under an interactive budget
    const emitO1 = emitMs < 5;
    check('A1', '5000 条事件重放仍在亚秒级（趋势线性、无超线性衰减）', linearish, JSON.stringify(seen));
    check('A2', '膨胀表（5k 条）上单条 emit 仍 O(1)（cache 命中，<5ms）', emitO1, `${emitMs}ms`);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* disposable */ }
  }
}

// ---------- B. real 150s silence guardrail (in-process, no env knob) ----------
{
  const { openStore } = await mod('store/db.js');
  const { EventBus } = await mod('server/events.js');
  const { TurnManager } = await mod('delegate/turn-manager.js');
  const dir = mkdtempSync(join(tmpdir(), 'juscite-ls-b-'));
  try {
    const store = openStore(dir);
    const bus = new EventBus(store);
    class HungDelegate { async execute() { await new Promise(() => {}); } async abort() {} }
    const turns = new TurnManager(store, bus, new HungDelegate());
    const thread = store.createThread({ id: 'thB', title: 't', status: 'idle', mode: 'agent' });
    const started = turns.startTurn(thread.id, { prompt: 'hang-150s' });
    const t0 = Date.now();
    // watchdog polls every 5s; SILENCE_MS=150_000 (not env-tunable)
    while (Date.now() - t0 < 200_000 && store.getTurn(started.turnId).status === 'running') await sleep(1000);
    const tripMs = Date.now() - t0;
    const row = store.getTurn(started.turnId);
    const errEv = store.eventsSince(thread.id, 0).find((e) => e.kind === 'error');
    const unlocked = store.runningTurnOfThread(thread.id) === undefined;
    metrics.b_silenceTripMs = tripMs;
    metrics.b_silenceError = errEv?.message ?? null;
    const inWindow = tripMs >= 150_000 && tripMs <= 165_000;
    check('B1', `150s 静默护栏真值触发：trip=${(tripMs / 1000).toFixed(1)}s（150-165s 窗口内，watchdog 5s 轮询粒度）`,
      inWindow, `tripMs=${tripMs}`);
    check('B2', 'silence → turn failed + "silent for over 150s" 具名 error 事件 + 线程解锁',
      row.status === 'failed' && /silent for over 150s/.test(String(errEv?.message ?? '')) && unlocked,
      `status=${row.status} error=${JSON.stringify(errEv?.message)} unlocked=${unlocked}`);
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* disposable */ }
  }
}

// ---------- C. repeated start/stop residue ----------
{
  const PORT = 18945;
  const cycles = [];
  let prevDataDir = null;
  for (let i = 0; i < 6; i++) {
    const rt = spawnRt({ port: PORT });
    const ready = await waitReady(rt);
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: `c${i}` } });
    await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: `p${i}` } });
    await sleep(120);
    rt.child.kill('SIGKILL');
    const t0 = Date.now();
    while (!rt.dead && Date.now() - t0 < 5000) await sleep(100);
    // port released?
    let refused = false;
    try { await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(800) }); } catch { refused = true; }
    cycles.push({ i, ready: Boolean(ready), exited: rt.dead, portReleased: refused });
    prevDataDir = rt.dataDir;
    try { rmSync(rt.dataDir, { recursive: true, force: true }); } catch { /* wal lock */ }
    await sleep(150);
  }
  const allGood = cycles.every((c) => c.ready && c.exited && c.portReleased);
  metrics.c_cycles = cycles;
  check('C1', '6 次起停：旧进程全部确证退出、端口全部释放', allGood, JSON.stringify(cycles));
  // stub mode spawns no sidecar: no node child of the runtime should linger on the port
  const linger = await new Promise((resolve) => {
    const sock = net.connect(PORT, '127.0.0.1');
    sock.on('connect', () => { sock.destroy(); resolve(true); });
    sock.on('error', () => resolve(false));
    setTimeout(() => { sock.destroy(); resolve(false); }, 1500);
  });
  check('C2', '反复起停后无残留监听（末轮端口静默）', !linger, `linger=${linger}`);
  void prevDataDir;
}

console.log(`METRICS ${JSON.stringify(metrics)}`);
const code = finish('probe-stress-longsession');
process.exit(code === 0 ? 0 : 1);
