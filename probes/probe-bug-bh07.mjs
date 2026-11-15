#!/usr/bin/env node
/**
 * probe-bug-bh07 — confirmed 未修缺陷复现（台账 BH-07，中）。
 *
 * 缺陷：sidecar 预热窗口 interrupt —— execute 在 ensureReady 前后不检查
 * signal.aborted；abort 监听注册在 sessionCreate 之后（对已 aborted 的 signal
 * 加 listener 不触发）→ prompt 照发内核（烧真配额）、abort 永不到达内核、
 * 回复流以已中止 turn 名义发出幽灵事件并持久化。
 * runtime/src/delegate/opencode-delegate.ts:49-116。
 *
 * 本探针：进程内 rig + 延时 400ms 的 mock sidecar，warmup 中途 interrupt(discard)，
 * 内核侧照常吐完整回复流，断言：abort 后 prompt 仍发出、abort 调用为 0、
 * 幽灵事件（item_created/delta/item_completed/usage）以已中止 turn 名义入账。
 * 复现 → BUG-CONFIRMED + exit 0。修复后本探针应翻绿：四步之间插 aborted 检查 + emit 拒发。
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

  // the kernel side runs the exchange anyway (nothing aborted it): stream a reply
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
  console.log(`promptFiredAfterAbort=${promptAfterAbort} (text=${JSON.stringify(rig.calls.promptAsync[0]?.text)})`);
  console.log(`abortCallsTotal=${rig.calls.aborts.length}; ghostEvents=${JSON.stringify(ghost.map((g) => g.kind))}`);
  console.log(`finalTurnStatus=${row.status}; itemsPersisted=${JSON.stringify(rig.itemsOf(started.turnId).map((i) => i.kind))}; unhandled=${unhandled.length}`);

  const repro = promptAfterAbort === 1 && rig.calls.aborts.length === 0 &&
    ghost.some((g) => g.kind === 'assistant_text_delta') && ghost.some((g) => g.kind === 'item_created') &&
    row.status === 'aborted' && unhandled.length === 0;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-07]: 预热窗口 interrupt —— prompt 照发内核、abort 到不了内核、幽灵回复事件以已中止 turn 名义入账');
  } else {
    console.log('NOT-REPRODUCED [BH-07]: 预热窗口 abort 已被检查（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
