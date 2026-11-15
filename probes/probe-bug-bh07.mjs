#!/usr/bin/env node
/**
 * probe-bug-bh07 — 已修缺陷回归守卫（台账 BH-07，中；修复 FIX-07：execute 入口注册
 * abort 监听 + 预热链各步之间 aborted 检查 + emit 拒发，runtime/src/delegate/opencode-delegate.ts）。
 *
 * 原缺陷：sidecar 预热窗口 interrupt —— execute 不检查 signal.aborted、abort 监听
 * 注册在 sessionCreate 之后（对已 aborted 的 signal 加 listener 不触发）→ prompt
 * 照发内核（烧真配额）、abort 永不到达内核、回复流以已中止 turn 名义发出幽灵事件并持久化。
 *
 * 回归守卫口径（修复后翻转）：进程内 rig + 延时 400ms 的 mock sidecar，warmup 中途
 * interrupt(discard)，断言：prompt 零补发（promptFiredAfterAbort=0，不烧配额）、
 * 幽灵事件为空（turn_aborted 之外零事件）、终态 aborted、items 仅剩 user_message、
 * 无 unhandled。全部成立 → 守卫绿 + exit 0。abortCallsTotal 不设下限（prompt 未发
 * 即无需内核 abort，工单口径 abortCallsTotal≥0）。
 */
import { makeRig, sleep } from './rig.mjs';

let unhandled = [];
process.on('unhandledRejection', (e) => unhandled.push(String(e?.message ?? e)));

const slowSidecar = {
  ensureReady: async () => { await sleep(400); return { baseUrl: 'http://fake', password: 'x', port: 1 }; },
  getEndpoint: () => ({ baseUrl: 'http://fake', password: 'x', port: 1 }),
};
const rig = await makeRig({ sidecar: slowSidecar });
try {
  const seen = [];
  rig.bus.subscribe(rig.thread.id, (ev) => seen.push({ kind: ev.kind, turnId: ev.turnId, at: Date.now() }));
  const started = rig.turns.startTurn(rig.thread.id, { prompt: 'warmup prompt' });
  await sleep(120); // still inside ensureReady
  const abortAt = Date.now();
  rig.turns.interruptTurn(rig.thread.id, started.turnId, true); // discard during warmup

  // the kernel side would run the exchange if the prompt reached it: stream a
  // reply the moment prompt_async fires (with the fix it never does)
  const streamReply = async () => {
    while (rig.calls.promptAsync.length === 0) await sleep(10);
    rig.pushEvent('message.part.updated', { part: { id: 'p1', type: 'text', text: 'warmup prompt' } });
    rig.pushEvent('message.part.updated', { part: { id: 'p1', type: 'text', text: 'the real model reply', time: { end: 1 } } });
    rig.pushEvent('message.updated', { info: { role: 'assistant', id: 'm1', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
  };
  void streamReply();
  await sleep(900);

  const ghost = seen.filter((e) => e.turnId === started.turnId && e.at > abortAt && e.kind !== 'turn_aborted');
  const promptAfterAbort = rig.calls.promptAsync.filter((c) => c.at > abortAt).length;
  const row = rig.store.getTurn(started.turnId);
  const items = rig.itemsOf(started.turnId).map((i) => i.kind);
  console.log(`promptFiredAfterAbort=${promptAfterAbort} (promptCallsTotal=${rig.calls.promptAsync.length})`);
  console.log(`abortCallsTotal=${rig.calls.aborts.length}; ghostEvents=${JSON.stringify(ghost.map((g) => g.kind))}`);
  console.log(`finalTurnStatus=${row.status}; itemsPersisted=${JSON.stringify(items)}; unhandled=${unhandled.length}`);

  const guardOk = promptAfterAbort === 0 && ghost.length === 0 &&
    row.status === 'aborted' && items.every((i) => i === 'user_message') && unhandled.length === 0;
  if (guardOk) {
    console.log('REGRESSION-GUARD [BH-07]: 预热窗口 interrupt —— prompt 零补发（不烧配额）、零幽灵事件、turn 收敛 aborted');
    process.exitCode = 0;
  } else {
    console.log('GUARD-FAILED [BH-07]: 预热窗口 abort 检查/emit 拒发回归 —— prompt 照发或幽灵事件入账');
    process.exitCode = 1;
  }
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
