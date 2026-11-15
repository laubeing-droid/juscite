#!/usr/bin/env node
/**
 * probe-bug-bh05 — confirmed 未修缺陷复现（台账 BH-05，中）。
 *
 * 缺陷：steer 补发一失败即静默清队列 + turn 假 completed —— fireSteer 的 catch
 * 直接 steerQueue=[]、settle()：已被 HTTP 层接受并广播 turn_steered 的内容蒸发，
 * 无 error 事件、无 turn_failed。runtime/src/delegate/opencode-delegate.ts:119-131。
 *
 * 本探针：进程内 rig，假内核第二次 prompt_async（=补发窗口）抛错模拟 sidecar 崩溃。
 * 复现（steer 已接受 + 从未到达内核 + 零 error + completed）→ BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：补发失败发 error + turn failed（或带注记收敛）。
 */
import { makeRig, sleep } from './rig.mjs';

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
  const errors = evs.filter((e) => e.kind === 'error' || e.kind === 'turn_failed').length;
  const steerAttempts = rig.calls.promptAsync.filter((c) => c.text.includes('7c2e'));
  const delivered = steerAttempts.filter((c) => c.ok);

  console.log(`turn_steered accepted=${steered}; steer prompt attempts=${steerAttempts.length} succeeded=${delivered.length}`);
  console.log(`error/turn_failed events=${errors}; final status=${row.status} (error=${JSON.stringify(row.error)})`);
  console.log(`event tail: ${evs.slice(-6).map((e) => `${e.seq}:${e.kind}`).join(' ')}`);

  const repro = steered === 2 && steerAttempts.length >= 1 && delivered.length === 0 && errors === 0 && row.status === 'completed';
  if (repro) {
    console.log('BUG-CONFIRMED [BH-05]: steer 已被接受并广播，补发失败时静默丢队列 + turn 假 completed（无 error/failed）');
  } else {
    console.log('NOT-REPRODUCED [BH-05]: 补发失败路径已发 error/failed（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
