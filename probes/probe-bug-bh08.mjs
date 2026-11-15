#!/usr/bin/env node
/**
 * probe-bug-bh08 — confirmed 未修缺陷复现（台账 BH-08，中）。
 *
 * 缺陷：sidecar 中途死亡后终态事件永不到达 → execute 永挂（await settled 无超时）
 * → finally 永不执行 → live 条目 + client.onEvent handler 永久滞留；
 * 同线程下一 turn 复用同一 sessionId，其内核事件同时命中滞留 handler ——
 * 同一条回复被两个 turnId 各发一遍（双气泡）。
 * runtime/src/delegate/opencode-delegate.ts:110-115。
 *
 * 本探针：进程内 rig（hardcap 4000ms 收敛 turn 行）+ Set 版假内核客户端
 * （真实 OpencodeClient 的 handlers 是 Set——可同时挂多个 turn 的 handler）。
 * 复现 → BUG-CONFIRMED + exit 0。修复后本探针应翻绿：trip/interrupt 后 settle execute。
 */
import { makeRig, sleep } from './rig.mjs';

class SetClient {
  constructor() { this.handlers = new Set(); this.promptCalls = []; this.abortCalls = []; this.sessionSeq = 0; }
  onEvent(h) { this.handlers.add(h); return () => this.handlers.delete(h); }
  async ensurePump() {}
  async sessionCreate() { this.sessionSeq += 1; return `sess-${this.sessionSeq}`; }
  async sessionPromptAsync(sessionId, text, tools) { this.promptCalls.push({ sessionId, text, tools, at: Date.now() }); }
  async sessionAbort(id) { this.abortCalls.push({ id, at: Date.now() }); }
  async toolIds() { return ['read']; }
  dispatch(ev) { for (const h of [...this.handlers]) h(ev); }
}

const client = new SetClient();
const rig = await makeRig({ hardCapMs: 4000, client });
try {
  const seen = [];
  rig.bus.subscribe(rig.thread.id, (ev) => seen.push({ kind: ev.kind, turnId: ev.turnId }));

  const t1 = rig.turns.startTurn(rig.thread.id, { prompt: 'never settles' });
  await sleep(4800); // > hardcap: turn row converges aborted, execute stays hung
  const afterCap = {
    rowStatus: rig.store.getTurn(t1.turnId).status,
    liveEntries: rig.delegate.live.size,
    handlers: client.handlers.size,
  };
  console.log(`afterHardcap: ${JSON.stringify(afterCap)} (turn 行已收敛，live/handler 滞留=泄漏面)`);

  // second turn on the SAME thread reuses sessionId -> its events hit BOTH handlers
  const t2 = rig.turns.startTurn(rig.thread.id, { prompt: 'second' });
  await sleep(150);
  client.dispatch({ type: 'message.part.updated', properties: { part: { id: 'p2', type: 'text', text: 'turn-two reply' } } });
  client.dispatch({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'm9', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: {} });
  await sleep(300);

  const t2StartIdx = seen.findIndex((e) => e.turnId === t2.turnId);
  const staleDupes = seen.filter((e, i) => e.turnId === t1.turnId && i > t2StartIdx && e.kind !== 'turn_aborted').map((e) => e.kind);
  console.log(`afterSecondTurn: liveEntries=${rig.delegate.live.size} handlers=${client.handlers.size} t2Status=${rig.store.getTurn(t2.turnId).status}`);
  console.log(`duplicateEventsForStaleTurn(turn1, after t2 started)=${JSON.stringify(staleDupes)}`);

  const repro = afterCap.rowStatus === 'aborted' && afterCap.liveEntries >= 1 && afterCap.handlers >= 1 &&
    staleDupes.includes('assistant_text_delta') && staleDupes.includes('item_created');
  if (repro) {
    console.log('BUG-CONFIRMED [BH-08]: 死 sidecar 的 live/handler 滞留 + 同线程下一 turn 事件被双 turnId 重复发射（泄漏+双气泡）');
  } else {
    console.log('NOT-REPRODUCED [BH-08]: execute 生命周期已随护栏收敛（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
