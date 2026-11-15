#!/usr/bin/env node
/**
 * probe-bug-bh12 — confirmed 未修缺陷复现（台账 BH-12，中）。
 *
 * 缺陷：items 表永不收敛 —— Store 无 updateItem 路径（item_updated 事件发了但
 * 不回写库）、finishTurn 只改 turn 行不收敛 open items → tool_call 在库里
 * 永久 running 僵尸（事件流 completed、库 running，两套真相）。
 * runtime/src/store/db.ts:197-242 + delegate/turn-manager.ts:176-185。
 *
 * 本探针：进程内 rig 推 tool part 生命周期（running→completed），turn 正常
 * completed；断言事件流有 item_updated/tool_call_finished 而库回显仍 running。
 * 成功与失败两条路径都测。复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：Store 状态回写 + finishTurn 收敛 open items。
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

// ---- success path: tool completes, turn completes, stored item still 'running' ----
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
    check('bh12-success', '成功路径复现：事件流已推进状态、库回显仍 running 僵尸',
      turnStatus === 'completed' && sawUpdated && sawFinished && stored?.status === 'running', `stored=${stored?.status}`);
  } finally {
    rig.done();
  }
}

// ---- failed path: turn fails, open items stay as-is ----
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
    check('bh12-failed', '失败路径复现：turn failed 后 open tool_call 原样残留（无收敛）',
      turnStatus === 'failed' && stored?.status === 'running', `stored=${stored?.status}`);
  } finally {
    rig.done();
  }
}

const both = finish('probe-bug-bh12');
console.log(both === 0
  ? 'BUG-CONFIRMED [BH-12]: items 表永不收敛（item_updated 不回写、finishTurn 不收敛 open items，库与事件流两套真相）'
  : 'NOT-REPRODUCED [BH-12]: items 已随事件/turn 收敛（可能已修复——请把断言翻转为回归守卫）');
process.exit(both === 0 ? 0 : 2);
