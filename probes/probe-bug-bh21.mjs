#!/usr/bin/env node
/**
 * probe-bug-bh21 — 回归守卫（原复现探针已翻转；台账 BH-21，低；FIX-20）。
 *
 * 原缺陷：POST turns 静默吞 attachmentIds —— 只拦 `attachments` 非空 501，渲染端
 * 实际字段名是 `attachmentIds`（AppShell:4783-4784）→ 附件 id 被静默忽略
 * （附件能力一旦补齐即静默丢内容的暗口）。
 * runtime/src/server/http-server.ts POST /v1/threads/:id/turns。
 * 修复（FIX-20）：拦 `attachmentIds` 非空同发 501 not_implemented（对齐渲染端
 * 真实字段名，与 decision #9 具名降级边界一致），`attachments` 旧别名拦截保留。
 *
 * 本探针（回归守卫语义，全绿 = 缺陷不在）：
 *   (a) POST turns 带 attachmentIds:['x'] → 501 + code=not_implemented（不再静默 200）；
 *   (b) 对照：旧字段名 attachments:[…] → 仍 501 not_implemented；
 *   (c) 无附件正常 POST turns → 200（拦截不误伤 happy path）。
 */
import { spawnRt, waitReady, req, cleanupRt } from './rig.mjs';

const PORT = 18940;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'bh21' } });

  const withIds = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'see attachment', attachmentIds: ['att_probe_1'] },
  });
  const withLegacy = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'x', attachments: [{ id: 'a1' }] },
  });
  const plain = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'no attachments here' },
  });

  console.log(`attachmentIds:['att_probe_1'] -> ${withIds.status}/${withIds.json?.code}`);
  console.log(`attachments:[…] (对照, 旧字段名) -> ${withLegacy.status}/${withLegacy.json?.code}`);
  console.log(`无附件正常发 turn -> ${plain.status} (turnId=${plain.json?.turnId ?? 'none'})`);

  const okIds = withIds.status === 501 && withIds.json?.code === 'not_implemented';
  const okLegacy = withLegacy.status === 501 && withLegacy.json?.code === 'not_implemented';
  const okPlain = plain.status === 200 && typeof plain.json?.turnId === 'string';
  if (okIds && okLegacy && okPlain) {
    console.log('PASS [BH-21 已修]：attachmentIds 非空同发 501 not_implemented；旧字段名拦截保留；无附件路径不受误伤');
  } else {
    console.log('FAIL [BH-21 复发]：附件字段未被 501 拦截或 happy path 被误伤（见上行状态码）');
  }
  process.exitCode = okIds && okLegacy && okPlain ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
