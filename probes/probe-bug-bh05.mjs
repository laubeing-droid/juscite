#!/usr/bin/env node
/**
 * probe-bug-bh05 — 回归守卫（原 BH-05 复现探针，FIX-05 修复后翻转，2026-11-15）。
 *
 * 守卫对象：steer 补发失败必须具名收敛 —— fireSteer 的 catch 以
 * `steer re-send failed: ...` reject execute，TurnManager 发 error 事件 +
 * turn 以 failed 收敛（不再静默清队列 + 假 completed）。
 * runtime/src/delegate/opencode-delegate.ts fireSteer。
 *
 * 本探针：进程内 rig，假内核第二次 prompt_async（=补发窗口）抛错模拟 sidecar 崩溃。
 * 全部断言过 → ALL PASS + exit 0；任何一条回退（补发失败再次静默/假成功）→ FAIL + exit 1。
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

const rig = await makeRig();
try {
  rig.setPromptBehavior((n) => {
    if (n === 1) return; // initial prompt succeeds
    throw new Error('fetch failed: sidecar down (simulated crash window)');
  });

  const started = rig.turns.startTurn(rig.thread.id, { prompt: '数数到一百' });
  await sleep(150);
  rig.turns.steerTurn(rig.thread.id, started.turnId, { text: 'steer-A-7c2e' });
  rig.turns.steerTurn(rig.thread.id, started.turnId, { text: 'steer-B-7c2e' });
  await sleep(50);
  rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {});
  await sleep(300);

  const evs = rig.events();
  const row = rig.store.getTurn(started.turnId);
  const steered = evs.filter((e) => e.kind === 'turn_steered').length;
  const errorEvents = evs.filter((e) => e.kind === 'error');
  const failedEvents = evs.filter((e) => e.kind === 'turn_failed');
  const steerAttempts = rig.calls.promptAsync.filter((c) => c.text.includes('7c2e'));
  const delivered = steerAttempts.filter((c) => c.ok);

  console.log(`turn_steered accepted=${steered}; steer prompt attempts=${steerAttempts.length} succeeded=${delivered.length}`);
  console.log(`error=${errorEvents.length} turn_failed=${failedEvents.length}; final status=${row.status} (error=${JSON.stringify(row.error)})`);
  console.log(`event tail: ${evs.slice(-6).map((e) => `${e.seq}:${e.kind}`).join(' ')}`);

  check('bh05-1', '两条 steer 均已被接受并广播（turn_steered ×2）', steered === 2, `steered=${steered}`);
  check('bh05-2', '补发已尝试且未送达内核（失败窗口坐实）', steerAttempts.length >= 1 && delivered.length === 0,
    `attempts=${steerAttempts.length} delivered=${delivered.length}`);
  check('bh05-3', '补发失败发具名 error 事件（不再静默）', errorEvents.length >= 1 && /steer re-send failed/.test(String(errorEvents[0]?.message ?? '')),
    `errorEvents=${JSON.stringify(errorEvents.map((e) => e.message))}`);
  check('bh05-4', 'turn 以 failed 收敛且 error 具名（steer re-send failed）',
    row.status === 'failed' && /steer re-send failed/.test(String(row.error ?? '')),
    `status=${row.status} error=${JSON.stringify(row.error)}`);
  check('bh05-5', '终态事件为 turn_failed（非假 completed）', failedEvents.length === 1, `turn_failed=${failedEvents.length}`);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? finish('probe-bug-bh05 (FIX-05 regression guard)'));
