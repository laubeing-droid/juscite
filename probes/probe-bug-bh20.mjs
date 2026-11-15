#!/usr/bin/env node
/**
 * probe-bug-bh20 — confirmed 机理复现（台账 BH-20，低：机理 confirmed / 现场可达 unconfirmed）。
 *
 * 缺陷：同步事件风暴下护栏竞速落败 —— execute 在被调用当刻同步 emit >10000 事件
 * （无 await），execute 已 resolve，trip('eventstorm') 的 rejection 排在其后 →
 * turn 终态 completed、无 error 事件 —— 熔断被绕过。
 * runtime/src/delegate/turn-manager.ts:121-135。
 * 现场可达性：现有两个 delegate（stub 20ms sleep / opencode 跨宏任务 SSE）均
 * 无法同步内爆——本探针用剧本 delegate 构造同步段证明机理缺口（换任何
 * "事件在 execute 同步段内产生"的 delegate 即失效）。异步三形态由
 * probe-regress-guardrails 守卫（已扛住）。
 *
 * 复现 → BUG-CONFIRMED + exit 0。修复后本探针应翻绿：trip 检查置于 emit 计数同步路径。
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

  const repro = row.status === 'completed' && emitted >= 10001 && !errEv && unhandled.length === 0;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-20]: 同步风暴绕过 eventstorm 熔断 —— trip 竞速落败，turn 假 completed、无 error（机理缺口；现有 delegate 现场不可达）');
    process.exit(0);
  }
  console.log('NOT-REPRODUCED [BH-20]: 同步风暴已被熔断（可能已修复——请把断言翻转为回归守卫）');
  process.exit(2);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exit(1);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* disposable */ }
}
