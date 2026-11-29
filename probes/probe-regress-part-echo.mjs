#!/usr/bin/env node
/**
 * probe-regress-part-echo - 内核 text part 回显用户原文守卫 + partID 隔离（防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15「内核 text part 回显用户原文」）：
 *   ① 创建时 seed 与用户 prompt 全等 → 置空（精确匹配守卫）
 *   ② text/reasoning 条目按 partID 隔离（Map<partId, item>），回显 part 与助手 part 各自独立
 * 进程内：真编译 OpenCodeDelegate + 假内核客户端，推原始内核事件序列断言。
 * （关联未修缺陷 BH-23：后续帧不看 role——本探针只锁已修的首帧守卫与隔离面。）
 *
 * B3-5/B5⑥（2026-11-16，复核坐实新缺陷已修）：调研增广档——命中「多源调研」
 * 模式的 prompt 被追加 <legal_research_advisory> 后发内核，内核按实测行为用
 * 它收到的消息文本（=增广后 kernelPrompt）种子助手 text part；守卫若仍比对
 * 原始 prompt 必失配，整段增广文本作为助手回复进 delta 并落库。守卫现比对
 * LiveTurn.seedPrompt（内核实收文本）——本档锁该面。
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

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

// ===========================================================================
// 调研增广档（B3-5/B5⑥）：kernelPrompt = 原文 + advisory；内核用增广文本种子
// 助手 part → 守卫必须比对内核实收文本（LiveTurn.seedPrompt）
// ===========================================================================
{
  const rig2 = await makeRig();
  try {
    const PROMPT_R = '请对以下法律问题进行多源调研：民间借贷利率上限';
    const started = rig2.turns.startTurn(rig2.thread.id, { prompt: PROMPT_R });
    await sleep(150);

    // kernel received the AUGMENTED prompt (user text + advisory block)
    const sent = rig2.calls.promptAsync[0]?.text ?? '';
    const augOk = sent.startsWith(PROMPT_R) && sent.includes('<legal_research_advisory>') && sent.length > PROMPT_R.length;
    check('aug-1', '调研 prompt 增广在位：内核收到 原文+<legal_research_advisory>（B3-5 注入面不回退）',
      augOk, `len=${sent.length} hasAdvisory=${sent.includes('<legal_research_advisory>')}`);

    // kernel seeds the assistant text part with the AUGMENTED text (field behavior)
    rig2.pushEvent('message.part.updated', { part: { id: 'pra', type: 'text', text: sent } });
    await sleep(60);
    const deltas = rig2.events().filter((e) => e.kind === 'assistant_text_delta');
    check('aug-2', '增广 seed 守卫：创建帧比对内核实收文本 → delta 置空（不再整段进助手回复）',
      deltas.length === 1 && deltas[0].itemText === '', `text=${JSON.stringify(deltas[0]?.itemText).slice(0, 120)}`);

    // real reply streams on the same part; finish frame carries the reply text
    rig2.pushEvent('message.part.updated', { part: { id: 'pra', type: 'text', text: '调研回复正文', time: { end: 1 } } });
    rig2.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
    rig2.pushEvent('session.idle', {});
    await sleep(250);

    const items = rig2.itemsOf(started.turnId).filter((i) => i.kind === 'assistant_text');
    check('aug-3', '增广 seed 不落库：assistant_text item 只含真回复，advisory 全文不在案',
      items.length === 1 && items[0].text === '调研回复正文' && !JSON.stringify(items).includes('legal_research_advisory'),
      JSON.stringify(items.map((i) => i.text)).slice(0, 160));
    const row2 = rig2.store.getTurn(started.turnId);
    check('aug-4', '增广轮 turn 正常收敛 completed', row2.status === 'completed', `status=${row2.status}`);
  } catch (err) {
    check('aug-case', '调研增广档执行完整', false, String(err).slice(0, 300));
  } finally {
    rig2.done();
  }
}
process.exit(finish('probe-regress-part-echo'));
