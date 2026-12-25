#!/usr/bin/env node
/**
 * probe-bug-bh11 — 回归守卫（已修，台账 BH-11，中；FIX-11 两段）。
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
 * costUsd}, tokens:{...}, cost}（usage 子对象字段名对齐技术储备原型
 * UsageSnapshotSchema，juscite/dist/contracts/usage.js；平铺 tokens/cost 镜像
 * 留给 /v1/usage 聚合与既有探针读点）。
 *
 * FIX-11 最后一公里（2026-11-15 复核追加）：气泡底部用量条的数据源不是
 * usage 事件，而是 GET /v1/usage?group_by=thread —— 渲染端 chunk
 * use-thread-usage-s-7Tv2Z3.js 读 parsed.buckets[]（thread_id|key|id|label
 * 匹配 + input_tokens/output_tokens/… 蛇形字段；全零桶=null →「暂无用量」）。
 * 旧 shim 自说自话回 {threads,total} 驼峰形 → buckets undefined → 永远
 * 「暂无用量」。修复：http-server.ts group_by=thread 回技术储备原型
 * {group_by,buckets[],totals} 形状（对齐技术储备原型 buildThreadUsageResponse）。
 *
 * 本探针两档：
 * A 档（stub 诚实零值，原守卫不动）：spawn stub runtime 跑一轮 turn，SSE 收
 *   usage 事件帧，断言（1）event.usage 子对象存在且携带 UsageSnapshot 必填
 *   字段；（2）平铺 tokens/cost 镜像仍在；（3）group_by=thread 聚合回
 *   buckets/totals 技术储备原型形状（零值桶照发，turns≥1 —— 形状档与数值无关）。
 * B 档（非零档）：JUSCITE_STUB_USAGE_FIXTURE=120,34,0.05 显式测试夹具重跑，
 *   断言 SSE 事件与聚合桶数值逐项相等且非零 —— 数值从 delegate → 事件账本
 *   → /v1/usage 聚合全链不丢。stub 默认仍诚实零值（A 档就是证据）。
 * 守卫通过 → exit 0；任一断言破 → exit 2（缺陷复发）。
 */
import { spawnRt, waitReady, req, cleanupRt, collectSse } from './rig.mjs';

const PORT = 18934;

async function runTier(label, { extraEnv = {}, fixture = null } = {}) {
  const rt = spawnRt({ port: PORT, extraEnv });
  try {
    const ready = await waitReady(rt);
    if (!ready) throw new Error('runtime not ready');
    const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: `bh11-${label}` } });
    await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hi' } });
    const frames = await collectSse(rt, th.json.id, { sinceSeq: 0 }, (fs) => fs.some((f) => f.kind === 'turn_completed'), 12000);

    const usage = frames.find((f) => f.kind === 'usage');
    if (!usage) throw new Error('no usage event in stream');
    const data = usage.data ?? {};
    const u = data.usage;
    console.log(`[${label}] usage event payload: ${JSON.stringify(data)}`);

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

    // (2) flat mirror kept for the /v1/usage aggregate + probe read points
    const flatMirrorOk = data.tokens !== undefined && data.cost !== undefined;

    // (3) FIX-11 last mile: GET /v1/usage?group_by=thread answers the ORIGINAL
    // {group_by,buckets[],totals} shape the composer footer consumes
    const agg = await req(rt, '/v1/usage?group_by=thread');
    const a = agg.json ?? {};
    const shapeOk =
      agg.status === 200 &&
      a.group_by === 'thread' &&
      Array.isArray(a.buckets) &&
      a.totals !== undefined && typeof a.totals === 'object';
    const bucket = shapeOk ? (a.buckets ?? []).find((b) => b.thread_id === th.json.id) : undefined;
    const bucketOk = shapeOk && bucket !== undefined;
    const bucketFieldsOk = bucketOk &&
      isNum(bucket.input_tokens) && isNum(bucket.output_tokens) && isNum(bucket.total_tokens) &&
      isNum(bucket.cost_usd) && isNum(bucket.turns) &&
      (bucket.cache_hit_rate === null || (isNum(bucket.cache_hit_rate) && bucket.cache_hit_rate >= 0 && bucket.cache_hit_rate <= 1));

    let valueOk = true;
    let stubHonest = true;
    if (fixture) {
      // B 档: fixture numbers survive delegate -> ledger -> aggregate verbatim
      valueOk =
        u.promptTokens === fixture.input &&
        u.completionTokens === fixture.output &&
        u.costUsd === fixture.costUsd &&
        bucket.input_tokens === fixture.input &&
        bucket.output_tokens === fixture.output &&
        bucket.cost_usd === fixture.costUsd &&
        bucket.total_tokens === fixture.input + fixture.output &&
        bucket.turns >= 1 &&
        fixture.input > 0 && fixture.output > 0;
    } else {
      // A 档 stub honesty (spawnRt defaults JUSCITE_DELEGATE=stub): consumed
      // nothing -> zeros, cacheHitRate null (not a guessed 0)
      stubHonest =
        u?.promptTokens === 0 && u?.completionTokens === 0 && u?.costUsd === 0 && u?.cacheHitRate === null;
    }
    console.log(`[${label}] /v1/usage?group_by=thread: status=${agg.status} bucket=${JSON.stringify(bucket)} totals.turns=${a?.totals?.turns}`);

    const guard = snapshotOk && totalOk && flatMirrorOk && shapeOk && bucketOk && bucketFieldsOk && valueOk && stubHonest;
    if (guard) {
      console.log(`REGRESSION-GUARD [BH-11 已修/${label}]: usage 事件 event.usage 子对象 + 平铺镜像 + group_by=thread 技术储备原型 buckets/totals 形状${fixture ? ' + 非零数值全链到位' : ' + stub 诚实零值'} —— 全部断言过`);
    } else {
      console.log(`DEFECT-RECURRED [BH-11/${label}]: snapshotOk=${snapshotOk} totalOk=${totalOk} flatMirrorOk=${flatMirrorOk} shapeOk=${shapeOk} bucketOk=${bucketOk} bucketFieldsOk=${bucketFieldsOk} valueOk=${valueOk} stubHonest=${stubHonest}`);
    }
    return guard;
  } finally {
    cleanupRt(rt);
  }
}

try {
  const tierA = await runTier('stub-zero');
  await new Promise((r) => setTimeout(r, 400)); // let the killed child's port go
  // fixture values are SYNTHETIC test numbers, not measurements
  const tierB = await runTier('fixture-nonzero', { extraEnv: { JUSCITE_STUB_USAGE_FIXTURE: '120,34,0.05' }, fixture: { input: 120, output: 34, costUsd: 0.05 } });
  process.exitCode = tierA && tierB ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
}
process.exit(process.exitCode ?? 1);
