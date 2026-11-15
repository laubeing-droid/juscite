#!/usr/bin/env node
/**
 * R-03 repro: steer 队列在补发瞬间失败（sidecar 崩溃/重启窗口）→ 静默丢补发 + turn 假完成。
 *
 * 修复面（评审 #3）：steer=delegate 侧队列，session idle 时补发（fireSteer）。
 * 漏洞面（opencode-delegate.ts:119-131 fireSteer catch）：补发 prompt_async
 * 一旦失败（sidecar 崩溃窗口内连接拒绝/5xx），catch 直接 steerQueue=[]、
 * settle() —— turn 以 completed 收尾，无 error 事件、无 turn_failed，
 * 已被 HTTP 层接受的 steer 内容（turn_steered 已发）永久丢失。
 *
 * 确定性复现：初始交换 idle 触发 fireSteer 时让 prompt_async 抛错（假内核客户端
 * 第二次 prompt 拒绝，模拟 sidecar 崩溃窗口），断言 turn=completed、零 error 事件、
 * steer 文本从未到达内核。
 */
import { makeRig, sleep } from './harness.mjs';

const rig = await makeRig();
const { turns, pushEvent, thread, events, calls, done } = rig;
const STEER_TEXT = '请改用表格输出-STEER-CONTENT-7c2e';

rig.setPromptBehavior((n) => {
  if (n === 1) return; // 初始 prompt 成功
  throw new Error('fetch failed: sidecar down (simulated crash window)');
});

const started = turns.startTurn(thread.id, { prompt: '数数到一百' });
await sleep(150);

// 内核忙（runInFlight=true）→ steer 入队（HTTP 层已接受并广播 turn_steered）
turns.steerTurn(thread.id, started.turnId, { text: STEER_TEXT });
turns.steerTurn(thread.id, started.turnId, { text: STEER_TEXT + '-2nd' });
await sleep(50);

// 初始交换结束：finish=stop（队列非空不 settle）→ idle → fireSteer → prompt 拒绝 → catch
pushEvent('message.updated', { info: { id: 'msg1', role: 'assistant', finish: 'stop' } });
pushEvent('session.idle', {});
await sleep(300);

const evs = events();
const turnRow = rig.store.getTurn(started.turnId);
const steered = evs.filter((e) => e.kind === 'turn_steered');
const errors = evs.filter((e) => e.kind === 'error' || e.kind === 'turn_failed');
const steerCalls = calls.promptAsync.filter((c) => c.text.includes('STEER-CONTENT'));
const deliveredSteers = steerCalls.filter((c) => c.ok);

console.log('turn_steered accepted:', steered.length);
console.log('steer prompt attempts:', steerCalls.length, 'succeeded:', deliveredSteers.length, '(attempt #1 rejected by fake kernel = crash window; #2 dropped from queue)');
console.log('error/turn_failed events:', errors.length);
console.log('final turn status =', turnRow.status, '(error =', JSON.stringify(turnRow.error) + ')');
console.log('event kinds tail:', evs.slice(-6).map((e) => `${e.seq}:${e.kind}`).join(' '));

const repro = steered.length === 2 && deliveredSteers.length === 0 && errors.length === 0 && turnRow.status === 'completed';
console.log(repro
  ? 'REPRO-CONFIRMED: steer 已被接受并广播，但补发失败时静默丢弃、turn 假 completed（无 error/failed 事件）'
  : 'NOT-REPRODUCED');
done();
process.exit(repro ? 0 : 2);
