#!/usr/bin/env node
/**
 * probe-bug-bh11 — 回归守卫（已修，台账 BH-11，中；FIX-11）。
 *
 * 原缺陷：usage 事件形状失配 —— 渲染端读 event.usage 子对象
 * （usageFromCore(event.usage) 的 promptTokens/completionTokens/costUsd…，
 * AppShell:4555-4556/4081-4112），我方发平铺 {model, tokens:{...}, cost} →
 * event.usage === undefined → 用量在 UI 永不显示（事件被静默丢弃）。
 * runtime/src/delegate/opencode-delegate.ts（message.updated 分支）+
 * delegate/types.ts（stub 同改）。
 *
 * 修复后载荷：{model, usage:{promptTokens,completionTokens,reasoningTokens,
 * totalTokens,cachedTokens,cacheHitTokens,cacheMissTokens,cacheHitRate,turns,
 * costUsd}, tokens:{...}, cost}（usage 子对象字段名对齐原版
 * UsageSnapshotSchema，juscite/dist/contracts/usage.js；平铺 tokens/cost 镜像
 * 留给 /v1/usage 聚合与既有探针读点）。
 *
 * 本探针：spawn stub runtime 跑一轮 turn，SSE 收 usage 事件帧，断言
 * （1）event.usage 子对象存在且携带 UsageSnapshot 必填字段
 * （promptTokens/completionTokens/totalTokens/turns 为数、cacheHitRate 为
 * null 或 [0,1] 数、costUsd 为数）——渲染端可读；
 * （2）平铺 tokens/cost 镜像仍在——/v1/usage 聚合读点不破。
 * 守卫通过 → exit 0；任一断言破 → exit 2（缺陷复发）。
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
  const u = data.usage;
  console.log(`usage event payload: ${JSON.stringify(data)}`);

  // (1) nested UsageSnapshot present with the original schema's field names
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const snapshotOk =
    u !== undefined &&
    isNum(u.promptTokens) &&
    isNum(u.completionTokens) &&
    isNum(u.totalTokens) &&
    isNum(u.turns) &&
    isNum(u.costUsd) &&
    (u.cacheHitRate === null || (isNum(u.cacheHitRate) && u.cacheHitRate >= 0 && u.cacheHitRate <= 1));
  // totalTokens consistency: prompt + completion (the renderer falls back to
  // their sum when absent - an inconsistent total would misreport)
  const totalOk = snapshotOk && u.totalTokens === u.promptTokens + u.completionTokens;
  // stub path honesty (spawnRt defaults JUSCITE_DELEGATE=stub): consumed
  // nothing -> zeros, cacheHitRate null (not a guessed 0)
  const stubHonest =
    u?.promptTokens === 0 && u?.completionTokens === 0 && u?.costUsd === 0 && u?.cacheHitRate === null;

  // (2) flat mirror kept for the /v1/usage aggregate + probe read points
  const flatMirrorOk = data.tokens !== undefined && data.cost !== undefined;

  const guard = snapshotOk && totalOk && stubHonest && flatMirrorOk;
  if (guard) {
    console.log('REGRESSION-GUARD [BH-11 已修]: usage 事件带 event.usage 子对象（UsageSnapshot 字段名，totalTokens=prompt+completion）且平铺 tokens/cost 镜像保留 —— 渲染端 usageFromCore(event.usage) 可读，/v1/usage 聚合读点不破');
  } else {
    console.log(`DEFECT-RECURRED [BH-11]: snapshotOk=${snapshotOk} totalOk=${totalOk} stubHonest=${stubHonest} flatMirrorOk=${flatMirrorOk} —— usage 子对象缺字段/形状回退/聚合镜像丢失`);
  }
  process.exitCode = guard ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
