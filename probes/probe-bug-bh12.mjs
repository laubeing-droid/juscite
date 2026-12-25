#!/usr/bin/env node
/**
 * probe-bug-bh12 — 回归守卫（原复现探针已翻转；台账 BH-12，中）。
 *
 * 原缺陷：items 表永不收敛 —— Store 无 updateItem 路径（item_updated 事件发了但
 * 不回写库）、finishTurn 只改 turn 行不收敛 open items → tool_call 在库里
 * 永久 running 僵尸（事件流 completed、库 running，两套真相）。
 * runtime/src/store/db.ts + delegate/turn-manager.ts。
 * 修复（FIX-12）：Store 加 updateItem 回写；emit 面对 item_updated 回写库；
 * finishTurn/interruptTurn 收敛该 turn 全部 open items（技术储备原型 finalizeOpenItems
 * 语义：open item 取 turn 终态 + finishedAt）。
 *
 * 本探针（回归守卫语义，全绿 = 缺陷不在）：
 *   (a) 成功路径：turn completed 后库内 tool_call 收敛 completed（无 running 僵尸）；
 *   (b) 失败路径：turn failed 后库内 tool_call 收敛 failed；
 *   (c) interrupt 路径：turn aborted 后库内 tool_call 收敛 aborted；
 *   (d) Store.updateItem 回写 API 往返可用（item_updated 回写的落点）；
 *   (e) 收敛补 finishedAt（对齐技术储备原型 finalizeOpenItem）。
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

// ---- success path: tool completes, turn completes, stored item converged ----
{
  const rig = await makeRig();
  try {
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'tool run' });
    await sleep(150);
    rig.pushEvent('message.part.updated', { part: { id: 'tool1', type: 'tool', tool: 'pkulaw-search', state: { status: 'running', input: { q: 'x' } } } });
    await sleep(60);
    rig.pushEvent('message.part.updated', { part: { id: 'tool1', type: 'tool', tool: 'pkulaw-search', state: { status: 'completed', output: 'ok' } } });
    rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
    await sleep(250);

    const evs = rig.events();
    const sawUpdated = evs.some((e) => e.kind === 'item_updated');
    const sawFinished = evs.some((e) => e.kind === 'tool_call_finished');
    const stored = rig.itemsOf(started.turnId).find((i) => i.kind === 'tool_call');
    const turnStatus = rig.store.getTurn(started.turnId).status;
    console.log(`[成功路径] turn=${turnStatus} event item_updated=${sawUpdated} tool_call_finished=${sawFinished} stored tool_call status=${stored?.status}`);
    check('bh12-success', '成功路径守卫：事件流推进 + turn completed 后库内 tool_call 收敛 completed（无 running 僵尸）',
      turnStatus === 'completed' && sawUpdated && sawFinished && stored?.status === 'completed', `stored=${stored?.status}`);
    const fullItem = rig.store.listItemsOfTurn(started.turnId).find((i) => i.kind === 'tool_call');
    check('bh12-finishedat', '收敛 item 补 finishedAt（技术储备原型 finalizeOpenItem 语义）',
      typeof fullItem?.finishedAt === 'string' && fullItem.finishedAt.length > 0, `finishedAt=${JSON.stringify(fullItem?.finishedAt)}`);
  } finally {
    rig.done();
  }
}

// ---- failed path: turn fails, open items converge to the turn terminal ----
{
  const rig = await makeRig();
  try {
    // the tool part streams DURING the exchange, then the kernel explodes
    rig.setPromptBehavior(async () => {
      rig.pushEvent('message.part.updated', { part: { id: 'tool2', type: 'tool', tool: 'pkulaw-search', state: { status: 'running', input: {} } } });
      await sleep(60);
      rig.pushEvent('message.part.updated', { part: { id: 'tool2', type: 'tool', tool: 'pkulaw-search', state: { status: 'completed', output: 'done' } } });
      await sleep(30);
      throw new Error('kernel boom');
    });
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'x' });
    await sleep(400);
    const stored = rig.itemsOf(started.turnId).find((i) => i.kind === 'tool_call');
    const turnStatus = rig.store.getTurn(started.turnId).status;
    console.log(`[失败路径] turn=${turnStatus} stored tool_call status=${stored?.status}`);
    check('bh12-failed', '失败路径守卫：turn failed 后 open tool_call 收敛 failed（不残留 running）',
      turnStatus === 'failed' && stored?.status === 'failed', `stored=${stored?.status}`);
  } finally {
    rig.done();
  }
}

// ---- interrupt path: turn aborted, open items converge to 'aborted' ----
{
  const rig = await makeRig();
  try {
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'tool-abort' });
    await sleep(150);
    rig.pushEvent('message.part.updated', { part: { id: 'tool3', type: 'tool', tool: 'pkulaw-search', state: { status: 'running', input: {} } } });
    await sleep(60);
    rig.turns.interruptTurn(rig.thread.id, started.turnId, false); // keep items
    await sleep(100);
    const stored = rig.itemsOf(started.turnId).find((i) => i.kind === 'tool_call');
    const turnStatus = rig.store.getTurn(started.turnId).status;
    console.log(`[打断路径] turn=${turnStatus} stored tool_call status=${stored?.status}`);
    check('bh12-interrupt', '打断路径守卫：interrupt 后 open tool_call 收敛 aborted（技术储备原型 interruptTurn 也收敛）',
      turnStatus === 'aborted' && stored?.status === 'aborted', `stored=${stored?.status}`);
  } finally {
    rig.done();
  }
}

// ---- Store.updateItem write-back round-trip (the item_updated sink) ----
{
  const rig = await makeRig();
  try {
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'writeback' });
    await sleep(150);
    rig.pushEvent('message.part.updated', { part: { id: 'tool4', type: 'tool', tool: 'pkulaw-search', state: { status: 'running', input: {} } } });
    await sleep(60);
    const stored = rig.itemsOf(started.turnId).find((i) => i.kind === 'tool_call');
    const updated = rig.store.updateItem(stored.id, { status: 'completed', summary: 'writeback-ok' });
    const reread = rig.store.listItemsOfTurn(started.turnId).find((i) => i.id === stored.id);
    check('bh12-updateitem', 'Store.updateItem 回写往返：patch 落库、再读可见、未动其他字段',
      updated?.status === 'completed' && reread?.status === 'completed' && reread?.summary === 'writeback-ok' && reread?.toolName === 'pkulaw-search',
      `reread=${reread?.status}/${reread?.toolName}`);
    check('bh12-noinsert', 'updateItem 只改现行：对不存在 id 返回 undefined（不复活已删 item）',
      rig.store.updateItem('item_missing', { status: 'completed' }) === undefined, '');
    rig.turns.interruptTurn(rig.thread.id, started.turnId, false);
  } finally {
    rig.done();
  }
}

const code = finish('probe-bug-bh12');
console.log(code === 0
  ? 'REGRESSION-GUARD [BH-12]: items 随事件/turn 收敛（updateItem 回写 + finishTurn/interrupt 收敛 open items，库与事件流同一真相）'
  : 'REGRESS [BH-12]: items 收敛回退（running 僵尸复发）');
process.exit(code === 0 ? 0 : 1);
