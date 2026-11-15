#!/usr/bin/env node
/**
 * probe-bug-bh22 — confirmed 未修缺陷复现（台账 BH-22，低）。
 *
 * 缺陷：steerBuffer 孤儿条目无清扫 —— 清理只在 execute() 的 finally；
 * turn 不在 live 时进 buffer 的 steer，若在 execute-finally→finishTurn 窗口外
 * 到达则永久滞留（每条一段文本的慢性泄漏）。
 * runtime/src/delegate/opencode-delegate.ts:143-150。
 *
 * 本探针：进程内 rig：turn 正常完成后直接 delegate.steer(turnRow)（等价
 * execute 已 finally、live 已删的窗口）→ 断言 500ms 后 steerBuffer 条目仍在。
 * 复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：finishTurn/steer 入口对非 running turn 的 buffer 条目清扫或报错。
 */
import { makeRig, sleep } from './rig.mjs';

const rig = await makeRig();
try {
  const started = rig.turns.startTurn(rig.thread.id, { prompt: 'x' });
  await sleep(150);
  rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {});
  await sleep(250); // execute() finally has run; turn row converged

  // steer arriving AFTER execute finally -> buffered, nothing will ever drain it
  const turnRow = { id: started.turnId, thread_id: rig.thread.id };
  await rig.delegate.steer(turnRow, { text: 'late steer' });
  await sleep(500);

  const buffered = rig.delegate.steerBuffer.get(started.turnId) ?? [];
  const turnStatus = rig.store.getTurn(started.turnId).status;
  console.log(`turnStatus=${turnStatus}; steerBufferEntries=${rig.delegate.steerBuffer.size} bufferedTexts=${JSON.stringify(buffered)}`);
  console.log(`(500ms 后仍在=${buffered.length > 0} —— 无清扫路径)`);

  const repro = turnStatus === 'completed' && buffered.includes('late steer') && rig.delegate.steerBuffer.size === 1;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-22]: steerBuffer 孤儿条目永久滞留（execute-finally 之后到达的 steer 无人清扫）');
  } else {
    console.log('NOT-REPRODUCED [BH-22]: buffer 已被清扫/报错（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
