#!/usr/bin/env node
/**
 * probe-bug-bh06 — confirmed 未修缺陷复现（台账 BH-06，中）。
 *
 * 缺陷：steer 补发交换不带 restrictedTools —— fireSteer 调 sessionPromptAsync
 * 只传两参，per-request 全关映射只在首发生效 → steer 交换期间内核工具面回到
 * config 默认（webfetch/websearch/task 等放行），白名单缺口。
 * runtime/src/delegate/opencode-delegate.ts:119-131（对照 :109 首发有 tools）。
 *
 * 本探针：进程内 rig，正常走 steer 队列补发，断言第二次 prompt_async（steer 交换）
 * 的 tools 实参为 undefined。复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：fireSteer 透传首发算好的 restrictedTools。
 */
import { makeRig, sleep } from './rig.mjs';

const rig = await makeRig();
try {
  const started = rig.turns.startTurn(rig.thread.id, { prompt: 'main prompt' });
  await sleep(150);
  rig.turns.steerTurn(rig.thread.id, started.turnId, { text: 'steer text' });
  await sleep(50);
  rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {}); // fires the queued steer
  await sleep(150);
  rig.pushEvent('message.updated', { info: { id: 'm2', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {});
  await sleep(250);

  const calls = rig.calls.promptAsync.map((c) => ({ text: c.text, hasTools: c.tools !== undefined }));
  console.log(`promptCalls=${JSON.stringify(calls)}`);
  console.log(`final turn status=${rig.store.getTurn(started.turnId).status}`);

  const steerCall = rig.calls.promptAsync.find((c) => c.text === 'steer text');
  const repro = Boolean(steerCall) && steerCall.tools === undefined && calls[0]?.hasTools === true;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-06]: steer 补发交换不带 tools 映射 —— 白名单在 steer 交换期间失效（webfetch/task 等回到 config 默认）');
  } else {
    console.log('NOT-REPRODUCED [BH-06]: steer 交换已携带 restrictedTools（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
