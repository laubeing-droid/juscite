#!/usr/bin/env node
/**
 * probe-bug-bh02 — 已修缺陷回归守卫（台账 BH-02，高；修复 FIX-02：emittedLength 差分增量语义）。
 *
 * 原缺陷：流式 delta 携带全文，而消费链三方（渲染端 onDeltas 追加、壳代理拼接、
 * 技术储备原型 runtime 增量）全部按【增量】设计 → 回复文本按帧数重复膨胀（O(n²)）。
 * runtime/src/delegate/opencode-delegate.ts text/reasoning 分支 + delegate/types.ts stub。
 *
 * 回归守卫口径（修复后翻转）：spawn stub runtime 收全 SSE 流，按渲染端语义
 * （liveAssistant += delta.item.text）重放，与落库真相（assistant_text item 全文）
 * 逐字符比对。全等（1.0x）→ 守卫绿 + exit 0；任何膨胀/丢失 → 守卫红 + exit 1。
 */
import { spawnRt, waitReady, req, cleanupRt, collectSse } from './rig.mjs';

const PORT = 18929;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'bh02' } });
  const turn = await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hello' } });

  const frames = await collectSse(rt, th.json.id, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'turn_completed'), 12000);
  const deltas = frames.filter((f) => f.kind === 'assistant_text_delta');
  if (deltas.length < 2) throw new Error(`expected >=2 deltas, got ${deltas.length}`);

  // renderer semantics: append every delta text (increments must reassemble the truth)
  let rendered = '';
  for (const d of deltas) rendered += String(d.data?.item?.text ?? '');
  // truth: the persisted assistant_text item (createItem carries the FULL accumulated text)
  const turnDetail = await req(rt, `/v1/threads/${th.json.id}/turns/${turn.json.turnId}`);
  const truth = String((turnDetail.json.items ?? []).find((i) => i.kind === 'assistant_text')?.text ?? '');

  const ratio = rendered.length / Math.max(1, truth.length);
  console.log(`deltas=${deltas.length} truth=${truth.length}ch renderer-replay=${rendered.length}ch ratio=${ratio.toFixed(1)}x`);
  console.log(`rendered head: ${JSON.stringify(rendered.slice(0, 60))}`);

  const guardOk = truth.length > 0 && rendered === truth;
  if (guardOk) {
    console.log('REGRESSION-GUARD [BH-02]: delta 已是增量语义（emittedLength 差分）—— 渲染端追加重放与落库真相逐字符全等');
    process.exitCode = 0;
  } else {
    console.log(`GUARD-FAILED [BH-02]: 重放 != 真相（膨胀或丢失）—— delta 增量语义回退？rendered=${rendered.length}ch truth=${truth.length}ch ratio=${ratio.toFixed(1)}x`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
