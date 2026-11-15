#!/usr/bin/env node
/**
 * R-04 probe: §11 护栏 trip 的 Promise 竞速 —— watchdog/hardcap 与正常完成同毫秒到达。
 *
 * 关注点（上轮未验）：trip() 会 ac.abort()+delegate.abort+rejectWith；run 与
 * tripGuard.guardFailure 谁先 settle 谁赢。验证三种重叠形态下不产生双终态、
 * 不留 running 僵尸、不冒 unhandledRejection：
 *   A. 完成先到（settle 于 hardcap 前）→ completed，硬上限计时器清掉
 *   B. 挂死 delegate + hardcap 触发 → aborted + error 事件 + 线程解锁
 *   C. 事件风暴（>10000 emit）→ failed(storm)，且终态事件恰一个
 */
process.env.JUSCITE_TURN_HARD_CAP_MS = '3000'; // 必须在模块加载前置（turn-manager 顶层读 env）；B 场景 3s 触发，C 风暴先到
import { makeRig, sleep } from './harness.mjs';

let unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));
const rig = await makeRig();

let okA = false, okB = false, okC = false;

// ---- A: completion beats the cap ----
{
  const t = rig.turns.startTurn('thread_rig', { prompt: 'A' });
  await sleep(120);
  rig.pushEvent('message.updated', { info: { id: 'mA', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {});
  await sleep(400); // completion settles long before the 3s cap
  const row = rig.store.getTurn(t.turnId);
  const terminals = rig.store.eventsSince('thread_rig', 0).filter((e) => ['turn_completed', 'turn_failed', 'turn_aborted'].includes(e.kind));
  okA = row.status === 'completed' && terminals.length === 1 && terminals[0].kind === 'turn_completed';
  console.log(`A: status=${row.status} terminals=${terminals.map((e) => e.kind).join(',')} (expect completed / exactly one turn_completed)`);
}

// new thread per scenario (rig store is shared)
const thB = rig.store.createThread({ id: 'thread_B', title: 'B', status: 'idle', mode: 'agent' });
// ---- B: hung delegate, hardcap trips ----
{
  const t = rig.turns.startTurn(thB.id, { prompt: 'B' });
  // 不推任何事件：delegate 永挂；watchdog(silence 150s) 不及 hardcap(3s)
  await sleep(3600);
  const row = rig.store.getTurn(t.turnId);
  const mine = rig.store.eventsSince(thB.id, 0);
  const terminals = mine.filter((e) => ['turn_completed', 'turn_failed', 'turn_aborted'].includes(e.kind));
  const errors = mine.filter((e) => e.kind === 'error');
  const unlocked = !rig.store.runningTurnOfThread(thB.id);
  okB = row.status === 'aborted' && terminals.length === 1 && terminals[0].kind === 'turn_aborted' && errors.length === 1 && unlocked;
  console.log(`B: status=${row.status} terminals=${terminals.map((e) => e.kind).join(',')} errors=${errors.length} threadUnlocked=${unlocked}`);
  console.log('B error message:', errors[0]?.message ?? '(none)');
}

// ---- C: event storm ----
const thC = rig.store.createThread({ id: 'thread_C', title: 'C', status: 'idle', mode: 'agent' });
{
  const t = rig.turns.startTurn(thC.id, { prompt: 'C' });
  await sleep(100);
  // 灌 10050 个事件（同步推，立刻超 EVENT_CAP=10000）
  for (let i = 0; i < 10050; i++) {
    rig.pushEvent('message.part.updated', { part: { id: 'pC', type: 'text', text: 'x'.repeat(20) } });
    if (i % 2000 === 0) await sleep(0); // 让 microtask 换气，避免压死循环
  }
  await sleep(400);
  const row = rig.store.getTurn(t.turnId);
  const mine = rig.store.eventsSince(thC.id, 0);
  const terminals = mine.filter((e) => ['turn_completed', 'turn_failed', 'turn_aborted'].includes(e.kind));
  const errors = mine.filter((e) => e.kind === 'error');
  okC = row.status === 'failed' && terminals.length === 1 && terminals[0].kind === 'turn_failed';
  console.log(`C: status=${row.status} terminals=${terminals.map((e) => e.kind).join(',')} errors=${errors.length} msg=${errors[0]?.message ?? ''}`);
  console.log('unhandledRejections:', unhandled.length, unhandled.slice(0, 3));
  const ok = okA && okB && okC && unhandled.length === 0;
  console.log(`A=${okA} B=${okB} C=${okC}`);
  console.log(ok ? 'RACE-HANDLED: 竞速三形态均单终态、无未处理拒绝' : 'RACE-ISSUES-FOUND');
  rig.done();
  process.exit(ok ? 0 : 2);
}
