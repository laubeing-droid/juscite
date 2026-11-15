#!/usr/bin/env node
/**
 * probe-bug-bh03 — confirmed 未修缺陷复现（台账 BH-03，中，cross-confirmed）。
 *
 * 缺陷：interrupt(discard) 后迟到事件穿透 —— items 拒收守卫（turn-manager.ts:97）
 * 生效，但 emit 通道（:89-94）无 aborted 守卫：真内核 sessionAbort 后冲刷的
 * delta/item_completed/usage 照常写入事件表（live SSE 继续刷完 + 重放复活）。
 *
 * 本探针：进程内真编译 TurnManager+OpenCodeDelegate + 假内核（复用 rep-discard-late-events 剧本）。
 * 复现 → BUG-CONFIRMED + exit 0。修复后本探针应翻绿：emit 守卫补上后迟到事件被吞。
 */
import { makeRig, sleep } from './rig.mjs';

const rig = await makeRig();
let unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e)));

try {
  const SECRET = 'DISCARDED-SECRET-ANSWER-9f3a';
  const started = rig.turns.startTurn(rig.thread.id, { prompt: '问一个问题' });
  await sleep(150);
  rig.pushEvent('message.part.updated', { part: { id: 'p1', type: 'text', text: 'DISCARDED-SECRET-ANS' } });
  await sleep(50);

  rig.turns.interruptTurn(rig.thread.id, started.turnId, true); // discard

  // late kernel flush (types a real kernel emits between abort and idle)
  rig.pushEvent('message.part.updated', { part: { id: 'p1', type: 'text', text: SECRET, time: { end: Date.now() } } });
  rig.pushEvent('message.updated', { info: { id: 'msg1', role: 'assistant', finish: 'aborted', tokens: { input: 100, output: 50 }, cost: 0.01 } });
  rig.pushEvent('session.idle', {});
  await sleep(250);

  const evs = rig.events();
  const abortedSeq = evs.find((e) => e.kind === 'turn_aborted')?.seq;
  const lateDelta = evs.filter((e) => e.seq > abortedSeq && e.kind === 'assistant_text_delta' && String(e.itemText).includes(SECRET));
  const lateCompleted = evs.filter((e) => e.seq > abortedSeq && e.kind === 'item_completed');
  const lateUsage = evs.filter((e) => e.seq > abortedSeq && e.kind === 'usage');
  const items = rig.itemsOf(started.turnId);
  const row = rig.store.getTurn(started.turnId);

  console.log(`turn_aborted seq=${abortedSeq}; late delta(with secret)=${lateDelta.length} late item_completed=${lateCompleted.length} late usage=${lateUsage.length}`);
  console.log(`items left=${JSON.stringify(items.map((i) => i.kind))} (items 守卫生效); final=${row.status}; unhandled=${unhandled.length}`);

  const repro = lateDelta.length > 0 && lateCompleted.length > 0 && lateUsage.length > 0 &&
    items.every((i) => i.kind === 'user_message') && row.status === 'aborted' && unhandled.length === 0;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-03]: discard 后迟到 delta/item_completed/usage 穿透事件通道（被丢弃内容 live+重放双路径可见）');
  } else {
    console.log('NOT-REPRODUCED [BH-03]: 迟到事件已被 emit 守卫拦截（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
