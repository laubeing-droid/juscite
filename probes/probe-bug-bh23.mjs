#!/usr/bin/env node
/**
 * probe-bug-bh23 — 机理复现（台账 BH-23，低，unconfirmed 现场可达：需真内核取证）。
 *
 * 缺陷：message.part.updated 映射不区分 p.info.role —— 守卫（seed===prompt→''）
 * 只作用于创建帧；若用户回显 part 创建后还有【后续帧】（增量/完成帧），
 * opencode-delegate.ts:217 `item.text = String(part.text ?? '')` 会把用户原文
 * 整段写进该条目并以 assistant_text_delta 发出（污染 assistant 气泡）。
 *
 * 诚实边界（承台账）：1.19.5 的用户回显 part 是否发后续帧【未经真内核取证】——
 * 本探针用构造序列证明守卫缺口（机理），不代表现场必然可达。
 * 验证口径留真内核轮：真 key 会话抓全局 /event 原始流，查 role=user 的
 * message 的 part.updated 帧数，>1 帧即坐实。
 *
 * 真内核取证事实（2026-11-15，EV-01 轮，kernel 1.19.5 + glm-5.3-flash，
 * 原始流样本 .tmp-bughunt/ev01-round2-kernel-event-raw.jsonl）：role=user 的
 * text part 全程恰 1 帧（创建帧即全文、无 time.end、无后续帧）→ 未坐实，
 * 维持 unconfirmed；同口径 in-vivo（JUSCITE_DELEGATE=opencode 起真 runtime、
 * 一条短消息）assistant_text_delta / 落库 items 零用户原文污染
 * （.tmp-bughunt/ev01-round1-summary.json）。附带观测：该路径 assistant text
 * part 首帧为空串（非用户原文 seed），创建帧守卫前提本会话未触发。
 *
 * 复现（构造序列下用户原文以 assistant_text_delta 发出）→ BUG-CONFIRMED(机理) + exit 0。
 * 修复后本探针应翻绿：映射看 role（或回显 part 只认首帧）。
 */
import { makeRig, sleep } from './rig.mjs';

const rig = await makeRig();
try {
  const PROMPT = 'USER-ORIGINAL-INPUT-bh23';
  const started = rig.turns.startTurn(rig.thread.id, { prompt: PROMPT });
  await sleep(150);

  // user-echo part: creation frame (guarded -> ''), then a SUBSEQUENT frame
  rig.pushEvent('message.part.updated', { part: { id: 'pu', type: 'text', text: PROMPT } });
  await sleep(60);
  rig.pushEvent('message.part.updated', { part: { id: 'pu', type: 'text', text: PROMPT, time: { end: 1 } } }); // subsequent finish frame
  rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {});
  await sleep(250);

  const deltas = rig.events().filter((e) => e.kind === 'assistant_text_delta');
  const echoDeltas = deltas.filter((e) => e.itemId === deltas.find((d) => d.itemText === '')?.itemId);
  // the second frame overwrote the guarded empty text with the user's原文
  const polluted = echoDeltas.filter((e) => String(e.itemText).includes(PROMPT));
  const stored = rig.itemsOf(started.turnId).find((i) => i.kind === 'assistant_text' && i.text === PROMPT);

  console.log(`echo-part deltas: ${echoDeltas.map((e) => JSON.stringify(e.itemText)).join(' -> ')}`);
  console.log(`deltas carrying user原文: ${polluted.length}; persisted item with user原文: ${stored ? stored.id : 'none'}`);

  const repro = polluted.length > 0 && Boolean(stored);
  if (repro) {
    console.log('BUG-CONFIRMED(机理) [BH-23]: 回显 part 的后续帧绕过 seed 守卫 —— 用户原文整段进入 assistant_text_delta 并落库（现场可达性需真内核取证，见文件头）');
  } else {
    console.log('NOT-REPRODUCED [BH-23]: 后续帧已被 role/首帧语义拦截（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  rig.done();
}
process.exit(process.exitCode ?? 1);
