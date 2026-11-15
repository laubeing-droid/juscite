#!/usr/bin/env node
/**
 * probe-bug-bh11 — confirmed 未修缺陷复现（台账 BH-11，中）。
 *
 * 缺陷：usage 事件形状失配 —— 渲染端读 event.usage 子对象
 * （usageFromCore(event.usage) 的 promptTokens/completionTokens/costUsd…，
 * AppShell:4555-4556/4081-4112），我方发平铺 {model, tokens:{...}, cost} →
 * event.usage === undefined → 用量在 UI 永不显示（事件被静默丢弃）。
 * runtime/src/delegate/opencode-delegate.ts:322-334 + delegate/types.ts:85-89。
 *
 * 本探针：spawn stub runtime 跑一轮 turn，SSE 收 usage 事件帧，断言
 * data.usage 不存在而平铺 tokens/cost 存在（=渲染端读不到）。
 * 复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：载荷改为 {usage:{promptTokens,…}}（对齐 UsageSnapshot 字段名）。
 */
import { spawnRt, waitReady, req, cleanupRt, collectSse } from './rig.mjs';

const PORT = 18934;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'bh11' } });
  await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hi' } });
  const frames = await collectSse(rt, th.json.id, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'turn_completed'), 12000);

  const usage = frames.find((f) => f.kind === 'usage');
  if (!usage) throw new Error('no usage event in stream');
  const data = usage.data ?? {};
  console.log(`usage event payload: ${JSON.stringify(data)}`);
  const flatShape = data.tokens !== undefined && data.cost !== undefined;
  const noUsageSub = data.usage === undefined;

  const repro = flatShape && noUsageSub;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-11]: usage 事件为平铺 tokens/cost 形状、无 event.usage 子对象 —— 渲染端 usageFromCore(event.usage) 恒 undefined，用量 UI 永不显示');
  } else {
    console.log('NOT-REPRODUCED [BH-11]: usage 事件已带 event.usage 子对象（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
