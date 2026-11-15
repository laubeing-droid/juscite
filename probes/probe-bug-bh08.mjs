#!/usr/bin/env node
/**
 * probe-bug-bh08 — 回归守卫（原缺陷 BH-08 已修，FIX-08）。
 *
 * 原缺陷：sidecar 中途死亡后终态事件永不到达 → execute 永挂（await settled
 * 无超时）→ finally 永不执行 → live 条目 + client.onEvent handler 永久滞留；
 * 同线程下一 turn 复用同一 sessionId，其内核事件同时命中滞留 handler ——
 * 同一条回复被两个 turnId 各发一遍（双气泡）。
 * runtime/src/delegate/opencode-delegate.ts（execute 收口）。
 *
 * 修复（FIX-08）：execute 内 settled/prompt_async 均与 abortSettle 竞速 ——
 * 护栏 trip()/interruptTurn 的 signal abort 当刻让 finally 走到，live 条目与
 * onEvent handler 即时释放。本探针（原复现 rig 原样保留）翻转为守卫：
 *   G1 hardcap 收敛当刻 live=0、handlers=0（不再"死一次漏一套"）；
 *   G2 同线程下一 turn 零 stale turnId 重复发射（双气泡源消除）；
 *   G3 下一 turn 正常收敛 completed 且结束后 live/handler 归 0（正常路径不回退）。
 * 全过 → GUARD-PASS + exit 0；任一失败 → exit 1。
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
  await sleep(4800); // > hardcap: turn row converges aborted; execute must be released WITH it
  const afterCap = {
    rowStatus: rig.store.getTurn(t1.turnId).status,
    liveEntries: rig.delegate.live.size,
    handlers: client.handlers.size,
  };
  console.log(`afterHardcap: ${JSON.stringify(afterCap)} (turn 行收敛当刻 live/handler 必须已释放)`);

  // second turn on the SAME thread reuses sessionId -> with the stale handler
  // gone, its events must attribute to t2 ONLY (no double turnId emission)
  const t2 = rig.turns.startTurn(rig.thread.id, { prompt: 'second' });
  await sleep(150);
  client.dispatch({ type: 'message.part.updated', properties: { part: { id: 'p2', type: 'text', text: 'turn-two reply' } } });
  client.dispatch({ type: 'message.updated', properties: { info: { role: 'assistant', id: 'm9', finish: 'stop' } } });
  client.dispatch({ type: 'session.idle', properties: {} });
  await sleep(300);

  const t2StartIdx = seen.findIndex((e) => e.turnId === t2.turnId);
  const staleDupes = seen.filter((e, i) => e.turnId === t1.turnId && i > t2StartIdx && e.kind !== 'turn_aborted').map((e) => e.kind);
  const afterT2 = {
    liveEntries: rig.delegate.live.size,
    handlers: client.handlers.size,
    t2Status: rig.store.getTurn(t2.turnId).status,
  };
  console.log(`afterSecondTurn: ${JSON.stringify(afterT2)}`);
  console.log(`duplicateEventsForStaleTurn(turn1, after t2 started)=${JSON.stringify(staleDupes)}`);

  const checks = [
    ['G1', 'hardcap 收敛当刻释放：turn 行 aborted 且 live=0、handlers=0',
      afterCap.rowStatus === 'aborted' && afterCap.liveEntries === 0 && afterCap.handlers === 0],
    ['G2', '同线程下一 turn 零 stale turnId 重复发射（双气泡源消除）', staleDupes.length === 0],
    ['G3', '下一 turn 正常收敛 completed 且结束后 live/handler 归 0（正常路径不回退）',
      afterT2.t2Status === 'completed' && afterT2.liveEntries === 0 && afterT2.handlers === 0],
  ];
  let ok = true;
  for (const [id, desc, pass] of checks) {
    console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${desc}`);
    if (!pass) ok = false;
  }
  if (ok) {
    console.log('GUARD-PASS [BH-08]: execute 生命周期随护栏/中断当刻收口（live/handler 即时释放、无 stale 重复发射）');
  } else {
    console.log('GUARD-FAIL [BH-08]: execute 收口回退——live/handler 滞留或 stale turn 重复发射复发');
  }
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
