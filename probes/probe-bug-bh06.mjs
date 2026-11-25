#!/usr/bin/env node
/**
 * probe-bug-bh06 — 回归守卫（原 BH-06 复现探针，FIX-06 修复后翻转，2026-11-15）。
 *
 * 守卫对象：steer 补发交换必须透传首发算好的 restrictedTools —— LiveTurn 缓存
 * execute 的每请求工具映射，fireSteer 三参透传；steer 交换期间内核工具面保持
 * deny-by-default + 具名放行清单（B3 翻转 2026-11-15：法律工具具名放行，
 * 前缀猜测通道已撤——pkulaw-* 类前缀 id 恒 false），不回到 config 默认。
 * runtime/src/delegate/opencode-delegate.ts fireSteer/LiveTurn.restrictedTools。
 *
 * 本探针：进程内 rig，正常走 steer 队列补发，断言第二次 prompt_async（steer 交换）
 * 的 tools 实参与首发一致（同一缓存映射）。全部断言过 → ALL PASS + exit 0。
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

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
  const finalStatus = rig.store.getTurn(started.turnId).status;
  console.log(`final turn status=${finalStatus}`);

  const first = rig.calls.promptAsync[0];
  const steerCall = rig.calls.promptAsync.find((c) => c.text === 'steer text');
  check('bh06-1', '首发 prompt_async 携带 tools 映射', Boolean(first) && first.tools !== undefined, `hasTools=${calls[0]?.hasTools}`);
  check('bh06-2', 'steer 补发交换透传 tools（不再 undefined）', Boolean(steerCall) && steerCall.tools !== undefined,
    `steerCall.tools=${steerCall?.tools === undefined ? 'undefined' : 'object'}`);
  check('bh06-3', 'steer 交换 tools 与首发同缓存映射（逐键全等）',
    Boolean(steerCall) && JSON.stringify(steerCall.tools) === JSON.stringify(first?.tools),
    `first=${JSON.stringify(first?.tools)} steer=${JSON.stringify(steerCall?.tools)}`);
  const t = steerCall?.tools ?? {};
  check('bh06-4', 'steer 交换期间危险/通用工具仍全关（deny-by-default 不回退）',
    t.bash === false && t.webfetch === false && t.websearch === false && t.task === false, JSON.stringify(t));
  // 技能域搬迁（2026-11-25）：load_skill 出静态具名表（迁 skills 插件 EXACT-NAME，
  // 放行随池动态面；rig 默认枚举含其名但静态判定=false）——样本换仍静态的
  // compress_context（枚举内具名放行语义不变）。
  check('bh06-5', 'steer 交换期间具名放行清单仍放行（法律名+GUI 名），前缀猜测通道恒拒',
    t['compress_context'] === true && t['juscite-gui_create_goal'] === true && t['pkulaw-search'] === false, '');
  check('bh06-6', 'steer 成功路径不受影响（turn completed）', finalStatus === 'completed', `status=${finalStatus}`);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? finish('probe-bug-bh06 (FIX-06 regression guard)'));
