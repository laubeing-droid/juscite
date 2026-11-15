#!/usr/bin/env node
/**
 * probe-bug-bh22 — 回归守卫（原 BH-22 复现探针，FIX-21 修复后翻转，2026-11-15）。
 *
 * 守卫对象：steerBuffer 孤儿条目必须被清扫 —— execute() 结束的 turn 记入
 * closedTurns，steer 入口对非 running turn 的 steer 即弃 + 具名日志
 * （`[juscite runtime] steer dropped: ...`），不再进 buffer 永久滞留。
 * runtime/src/delegate/opencode-delegate.ts steer()/execute finally。
 *
 * 本探针：进程内 rig：turn 正常完成后直接 delegate.steer(turnRow)（等价
 * execute 已 finally、live 已删的窗口）→ 断言 500ms 后 steerBuffer 无该条目。
 * 全部断言过 → ALL PASS + exit 0；孤儿滞留复发 → FAIL + exit 1。
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

const rig = await makeRig();
try {
  const started = rig.turns.startTurn(rig.thread.id, { prompt: 'x' });
  await sleep(150);
  rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {});
  await sleep(250); // execute() finally has run; turn row converged

  // steer arriving AFTER execute finally -> must be dropped with a named log,
  // never stranded in steerBuffer
  const turnRow = { id: started.turnId, thread_id: rig.thread.id };
  await rig.delegate.steer(turnRow, { text: 'late steer' });
  await sleep(500);

  const buffered = rig.delegate.steerBuffer.get(started.turnId) ?? [];
  const turnStatus = rig.store.getTurn(started.turnId).status;
  console.log(`turnStatus=${turnStatus}; steerBufferEntries=${rig.delegate.steerBuffer.size} bufferedTexts=${JSON.stringify(buffered)}`);
  console.log(`(孤儿滞留=${buffered.includes('late steer')} —— 应为 false)`);

  check('bh22-1', 'turn 正常完成（前置场景成立）', turnStatus === 'completed', `status=${turnStatus}`);
  check('bh22-2', '孤儿 steer 不进 steerBuffer（入口即弃）', !buffered.includes('late steer'), `buffered=${JSON.stringify(buffered)}`);
  check('bh22-3', 'steerBuffer 归零（无任何滞留条目）', rig.delegate.steerBuffer.size === 0, `size=${rig.delegate.steerBuffer.size}`);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? finish('probe-bug-bh22 (FIX-21 regression guard)'));
