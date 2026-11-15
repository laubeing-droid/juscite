#!/usr/bin/env node
/**
 * probe-bug-bh20 — 回归守卫（台账 BH-20，低：机理 confirmed / 现场可达 unconfirmed；FIX-19 已修）。
 *
 * 原缺陷：同步事件风暴下护栏竞速落败 —— execute 在被调用当刻同步 emit >10000 事件
 * （无 await），trip('eventstorm') 的 rejection 与 execute 的 resolve 在
 * Promise.race 挂接处理器前均已 settle，race 按挂接顺序取 run（槽 0）→
 * turn 终态 completed、无 error 事件 —— 熔断被绕过。
 * runtime/src/delegate/turn-manager.ts。
 * 修复（FIX-19）：trip 在 emit 计数同步路径当刻置 aborted 标志并记录失败对象，
 * 终态门在 finishTurn('completed') 前直接查该同步标志抛出（不等微任务排队的
 * rejection，race 前后均生效）。
 * 现场可达性：现有两个 delegate（stub 20ms sleep / opencode 跨宏任务 SSE）均
 * 无法同步内爆——本探针用剧本 delegate 构造同步段守护机理（换任何"事件在
 * execute 同步段内产生"的 delegate 不得复发）。异步三形态由
 * probe-regress-guardrails 守卫。
 *
 * 守护 → 全部断言通过 + exit 0；缺陷复发（终态非 failed / 无 error 事件）→ exit 2。
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const REPO = fileURLToPath(new URL('../', import.meta.url));
const mod = (p) => import(pathToFileURL(join(REPO, 'runtime', 'dist', p)).href);
const { openStore } = await mod('store/db.js');
const { EventBus } = await mod('server/events.js');
const { TurnManager } = await mod('delegate/turn-manager.js');

let unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));

const dir = mkdtempSync(join(tmpdir(), 'juscite-bh20-'));
try {
  const store = openStore(dir);
  const bus = new EventBus(store);
  let emitted = 0;
  class SyncStormDelegate {
    async execute(input) {
      // synchronous burst: execute resolves before trip's rejection can win the race
      for (let i = 0; i < 10050 && !input.signal.aborted; i++) {
        input.emit('item_updated', { item: { id: `i${i}`, text: 'x'.repeat(40) } }, `i${i}`);
        emitted += 1;
      }
    }
    async abort() {}
  }
  const turns = new TurnManager(store, bus, new SyncStormDelegate());
  const thread = store.createThread({ id: 'th20', title: 't', status: 'idle', mode: 'agent' });
  const started = turns.startTurn(thread.id, { prompt: 'storm' });
  await new Promise((r) => setTimeout(r, 500));
  const row = store.getTurn(started.turnId);
  const events = store.eventsSince(thread.id, 0);
  const errEv = events.find((e) => e.kind === 'error');
  const terminals = events.filter((e) => ['turn_completed', 'turn_failed', 'turn_aborted'].includes(e.kind));

  console.log(`emitted=${emitted} finalStatus=${row.status} errorEvent=${JSON.stringify(errEv?.message ?? null)} terminals=${terminals.map((e) => e.kind).join(',')}`);
  console.log(`unhandledRejections=${unhandled.length}`);

  const ok =
    emitted >= 10001 &&
    row.status === 'failed' &&
    errEv !== undefined && /event storm breaker/.test(String(errEv.message)) &&
    terminals.length === 1 && terminals[0].kind === 'turn_failed' &&
    unhandled.length === 0;
  if (ok) {
    console.log('PASS [BH-20 regression guard]: 同步风暴被熔断——failed + "event storm breaker" error 事件（单终态 turn_failed，无 unhandledRejection）');
    process.exit(0);
  }
  console.log(`FAIL [BH-20 regression guard]: 同步风暴熔断失效——缺陷复发（emitted>=10001=${emitted >= 10001} status=${row.status} error=${JSON.stringify(errEv?.message ?? null)} terminals=${terminals.map((e) => e.kind).join(',')} unhandled=${unhandled.length}）`);
  process.exit(2);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exit(1);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* disposable */ }
}
