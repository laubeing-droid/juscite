#!/usr/bin/env node
/**
 * probe-regress-part-echo - 内核 text part 回显用户原文守卫 + partID 隔离（防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15「内核 text part 回显用户原文」）：
 *   ① 创建时 seed 与用户 prompt 全等 → 置空（精确匹配守卫）
 *   ② text/reasoning 条目按 partID 隔离（Map<partId, item>），回显 part 与助手 part 各自独立
 * 进程内：真编译 OpenCodeDelegate + 假内核客户端，推原始内核事件序列断言。
 * （关联未修缺陷 BH-23：后续帧不看 role——本探针只锁已修的首帧守卫与隔离面。）
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const rig = await makeRig();

try {
  const PROMPT = 'USER-PROMPT-echo-guard-7f2c';
  const started = rig.turns.startTurn(rig.thread.id, { prompt: PROMPT });
  await sleep(150);

  // ① assistant text part creation seeded with the exact user prompt
  rig.pushEvent('message.part.updated', { part: { id: 'pa', type: 'text', text: PROMPT } });
  await sleep(60);
  const firstDeltas = rig.events().filter((e) => e.kind === 'assistant_text_delta');
  check('seed-1', '创建帧 seed===prompt 全等守卫：首条 delta item.text 置空',
    firstDeltas.length === 1 && firstDeltas[0].itemText === '', `text=${JSON.stringify(firstDeltas[0]?.itemText)}`);

  // ② real reply streams on the same part - guard only affects creation
  rig.pushEvent('message.part.updated', { part: { id: 'pa', type: 'text', text: '真回复内容' } });
  await sleep(60);
  const deltas2 = rig.events().filter((e) => e.kind === 'assistant_text_delta');
  check('seed-2', '同 part 后续帧携带真回复（守卫只作用于创建帧）',
    deltas2.length === 2 && deltas2[1].itemText === '真回复内容', `n=${deltas2.length}`);

  // ③ partID isolation: a DIFFERENT part (user echo, seed===prompt, no finish frame
  //    in this leg - the subsequent-frame variant is unfixed BH-23, out of scope here)
  rig.pushEvent('message.part.updated', { part: { id: 'pu', type: 'text', text: PROMPT } }); // user-echo part creation
  rig.pushEvent('message.part.updated', { part: { id: 'pa', type: 'text', text: '真回复内容-final', time: { end: 1 } } });
  rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
  rig.pushEvent('session.idle', {});
  await sleep(250);

  const items = rig.itemsOf(started.turnId).filter((i) => i.kind === 'assistant_text');
  check('iso-1', '未完成回显 part 不落库，助手 part 完整落库（互不串扰）',
    items.length === 1 && items[0].text === '真回复内容-final', `items=${JSON.stringify(items.map((i) => i.text))}`);
  check('iso-2', '助手 item 文本未被回显 part 的用户原文污染',
    !JSON.stringify(items).includes(PROMPT), '');

  // events carry distinct item ids per part
  const evItems = rig.events().filter((e) => e.kind === 'assistant_text_delta').map((e) => e.itemId);
  check('iso-3', '两 part 的 delta 各挂各自 itemId（partID 隔离，事件通道同样隔离）',
    new Set(evItems).size === 2, `itemIds=${JSON.stringify([...new Set(evItems)])}`);

  const row = rig.store.getTurn(started.turnId);
  check('conv-1', 'turn 正常收敛 completed', row.status === 'completed', `status=${row.status}`);
} catch (err) {
  check('case', '探针执行完整', false, String(err).slice(0, 300));
} finally {
  rig.done();
}
process.exit(finish('probe-regress-part-echo'));
