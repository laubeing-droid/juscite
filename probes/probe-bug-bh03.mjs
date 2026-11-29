#!/usr/bin/env node
/**
 * probe-bug-bh03 — 已修缺陷回归守卫（台账 BH-03，中，cross-confirmed；修复 FIX-03：
 * runTurn emit 包装加 signal.aborted 拒发，runtime/src/delegate/turn-manager.ts）。
 *
 * 原缺陷：interrupt(discard) 后迟到事件穿透 —— items 拒收守卫生效，但 emit 通道
 * 无 aborted 守卫：真内核 sessionAbort 后冲刷的 delta/item_completed/usage 照常
 * 写入事件表（live SSE 继续刷完 + 重放复活被丢弃内容）。
 *
 * 回归守卫口径（修复后翻转）：进程内真编译 TurnManager+OpenCodeDelegate + 假内核，
 * discard 后照常注入迟到内核冲刷（finish 帧/usage/idle），断言：迟到
 * delta/item_completed/usage 零入账零推送（EventBus.emit 持久化+推送同一路径，
 * 账本为空即双路径皆空）、items 仍仅剩 user_message、终态 aborted、无 unhandled。
 * 全部成立 → 守卫绿 + exit 0；任何穿透 → 守卫红 + exit 1。
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { makeRig, sleep } from './rig.mjs';

const rig = await makeRig();
let unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e)));

try {
  const SECRET = 'DISCARDED-SECRET-ANSWER-9f3a';
  const liveSeen = [];
  rig.bus.subscribe(rig.thread.id, (ev) => liveSeen.push({ kind: ev.kind, at: Date.now() }));
  const started = rig.turns.startTurn(rig.thread.id, { prompt: '问一个问题' });
  await sleep(150);
  rig.pushEvent('message.part.updated', { part: { id: 'p1', type: 'text', text: 'DISCARDED-SECRET-ANS' } });
  await sleep(50);

  const abortAt = Date.now();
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
  // live SSE path asserted on its own: nothing for this turn after the abort
  // except turn_aborted itself (terminal events must NOT be swallowed)
  const lateLive = liveSeen.filter((e) => e.at > abortAt && e.kind !== 'turn_aborted');
  const items = rig.itemsOf(started.turnId);
  const row = rig.store.getTurn(started.turnId);

  console.log(`turn_aborted seq=${abortedSeq}; late delta(with secret)=${lateDelta.length} late item_completed=${lateCompleted.length} late usage=${lateUsage.length}`);
  console.log(`late live pushes=${JSON.stringify(lateLive.map((e) => e.kind))}; items left=${JSON.stringify(items.map((i) => i.kind))}; final=${row.status}; unhandled=${unhandled.length}`);

  const guardOk = lateDelta.length === 0 && lateCompleted.length === 0 && lateUsage.length === 0 &&
    lateLive.length === 0 &&
    items.every((i) => i.kind === 'user_message') && row.status === 'aborted' && unhandled.length === 0;
  if (guardOk) {
    console.log('REGRESSION-GUARD [BH-03]: discard 后迟到 delta/item_completed/usage 被 emit 守卫全吞（账本零入账、live 零推送、终态事件照发）');
    process.exitCode = 0;
  } else {
    console.log('GUARD-FAILED [BH-03]: 迟到事件穿透回归（账本或 live 推送出现被丢弃内容）—— emit aborted 拒发被移除？');
    process.exitCode = 1;
  }
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
