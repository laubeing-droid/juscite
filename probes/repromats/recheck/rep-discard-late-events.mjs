#!/usr/bin/env node
/**
 * R-02 repro: interrupt(discard) 只拒收了 item 落库，迟到事件未被拒收。
 *
 * 修复面（improvement-log 2026-11-15 评审 #4）：discard 删非 user items +
 * runTurn 侧 createItem 对 aborted 信号拒收。
 * 漏洞面：runTurn 的 emit（turn-manager.ts:89-94）没有 aborted 守卫 ——
 * interrupt 之后、settle 之前，真内核还会继续吐 message.part.updated /
 * message.updated —— OpenCodeDelegate.onSessionEvent 照常 emit
 * assistant_text_delta / item_completed / usage，全部持久化进 events 表。
 * 渲染端恰好只认 delta 渲染气泡（emitItem 契约）→ 被丢弃的回复经 SSE
 * （live 与重启重放双路径）重新出现在界面上。
 *
 * 本探针用真编译产物 TurnManager+OpenCodeDelegate（harness.mjs 注入假内核客户端）
 * 确定性复现：discard 后注入迟到 part/text+finish、message.updated(finish=aborted+tokens)、
 * session.idle，断言 events 表里 turn_aborted 之后仍落了含被删内容的 delta/完成/usage 事件。
 */
import { makeRig, sleep } from './harness.mjs';

const rig = await makeRig();
const { turns, pushEvent, thread, events, itemsOf, calls, done } = rig;
let unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e)));

const SECRET = 'DISCARDED-SECRET-ANSWER-9f3a';
const started = turns.startTurn(thread.id, { prompt: '问一个问题' });
await sleep(150); // delegate 已挂上事件路由、prompt_async 已发出

// 流式：assistant text part 创建（含部分文本）
pushEvent('message.part.updated', { part: { id: 'p1', type: 'text', text: 'DISCARDED-SECRET-ANS' } });
await sleep(50);

// 中断 + discard（真内核路径：sessionAbort 后内核还会冲刷若干事件再 idle）
turns.interruptTurn(thread.id, started.turnId, true);
console.log('interrupt(discard) issued; sessionAbort calls =', calls.aborts.length);

// —— 迟到的内核事件（真内核在 abort 后、idle 前实测会发的类型）——
pushEvent('message.part.updated', { part: { id: 'p1', type: 'text', text: SECRET, time: { end: Date.now() } } }); // finish 帧携带完整累积文本
pushEvent('message.updated', { info: { id: 'msg1', role: 'assistant', finish: 'aborted', tokens: { input: 100, output: 50 }, cost: 0.01 } });
pushEvent('session.idle', {});
await sleep(250);

const evs = events();
const abortedSeq = evs.find((e) => e.kind === 'turn_aborted')?.seq;
const lateDelta = evs.filter((e) => e.seq > abortedSeq && e.kind === 'assistant_text_delta' && String(e.itemText).includes(SECRET));
const lateCompleted = evs.filter((e) => e.seq > abortedSeq && e.kind === 'item_completed');
const lateUsage = evs.filter((e) => e.seq > abortedSeq && e.kind === 'usage');
const items = itemsOf(started.turnId);
const turnRow = rig.store.getTurn(started.turnId);

console.log('turn_aborted seq =', abortedSeq);
console.log('late assistant_text_delta with discarded text:', lateDelta.length, lateDelta.map((e) => `seq${e.seq}`));
console.log('late item_completed:', lateCompleted.length, lateCompleted.map((e) => `seq${e.seq}`));
console.log('late usage:', lateUsage.length, lateUsage.map((e) => `seq${e.seq}`));
console.log('items remaining in turn (expect only user item):', items.map((i) => i.kind));
console.log('turn final status =', turnRow.status);
console.log('unhandledRejections:', unhandled.length);

const repro =
  lateDelta.length > 0 && lateCompleted.length > 0 && lateUsage.length > 0 &&
  items.every((i) => i.kind === 'user_message') && turnRow.status === 'aborted' && unhandled.length === 0;
console.log(repro
  ? 'REPRO-CONFIRMED: items 拒收守卫生效，但 delta/item_completed/usage 迟到事件穿透（SSE live+重放均可见被丢弃内容）'
  : 'NOT-REPRODUCED');
done();
process.exit(repro ? 0 : 2);
