#!/usr/bin/env node
/**
 * probe-bug-bh02 — confirmed 未修缺陷复现（台账 BH-02，高）。
 *
 * 缺陷：流式 delta 携带全文，而消费链三方（渲染端 onDeltas 追加、壳代理拼接、
 * 原版 runtime 增量）全部按【增量】设计 → 回复文本按帧数重复膨胀（O(n²)）。
 * runtime/src/delegate/opencode-delegate.ts:217/227/250/256 + delegate/types.ts stub。
 *
 * 本探针：spawn stub runtime 收全 SSE 流，按渲染端语义（liveAssistant += delta.text）
 * 重放，与真实回复文本比对。膨胀 != 1x 即复现。复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：delta 改为增量（emittedLength 差分）后膨胀率回到 1.0x。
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

  // renderer semantics: append every delta text
  let rendered = '';
  for (const d of deltas) rendered += String(d.data?.item?.text ?? '');
  // truth: the last delta carries the full accumulated text (current wire behavior)
  const truth = String(deltas.at(-1)?.data?.item?.text ?? '');
  const turnDetail = await req(rt, `/v1/threads/${th.json.id}/turns/${turn.json.turnId}`);
  const stored = String((turnDetail.json.items ?? []).find((i) => i.kind === 'assistant_text')?.text ?? '');

  const ratio = rendered.length / Math.max(1, truth.length);
  console.log(`deltas=${deltas.length} truth=${truth.length}ch renderer-replay=${rendered.length}ch ratio=${ratio.toFixed(1)}x stored=${stored.length}ch`);
  console.log(`rendered head: ${JSON.stringify(rendered.slice(0, 60))}`);

  const repro = rendered !== truth && rendered.length > truth.length;
  if (repro) {
    console.log(`BUG-CONFIRMED [BH-02]: delta 携带全文 vs 消费端按增量追加 —— 渲染端语义重放膨胀 ${ratio.toFixed(1)}x（重复段肉眼可见）`);
  } else {
    console.log('NOT-REPRODUCED [BH-02]: delta 已是增量语义（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
