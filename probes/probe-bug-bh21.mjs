#!/usr/bin/env node
/**
 * probe-bug-bh21 — confirmed 未修缺陷复现（台账 BH-21，低）。
 *
 * 缺陷：POST turns 静默吞 attachmentIds —— 只拦 `attachments` 非空 501，渲染端
 * 实际字段名是 `attachmentIds`（AppShell:4783-4784）→ 附件 id 被静默忽略
 * （附件能力一旦补齐即静默丢内容的暗口）。
 * runtime/src/server/http-server.ts:255-272。
 *
 * 本探针：spawn → POST turns 带 attachmentIds → 200 照收（未 501、未入 turn）
 * + 对照 attachments 非空 → 501。复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：拦 attachmentIds 同发 501。
 */
import { spawnRt, waitReady, req, sleep, cleanupRt } from './rig.mjs';

const PORT = 18940;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'bh21' } });

  const withIds = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'see attachment', attachmentIds: ['att_probe_1'] },
  });
  await sleep(600);
  const turnDetail = withIds.status === 200 ? await req(rt, `/v1/threads/${th.json.id}/turns/${withIds.json.turnId}`) : null;
  const attachmentItems = (turnDetail?.json?.items ?? []).filter((i) => /attach/i.test(i.kind ?? ''));

  const withLegacy = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'x', attachments: [{ id: 'a1' }] },
  });

  console.log(`attachmentIds:['att_probe_1'] -> ${withIds.status} (turn ${withIds.json?.turnId ? 'accepted' : 'refused'}); attachment items persisted=${attachmentItems.length}`);
  console.log(`attachments:[…] (对照, 现行拦截字段) -> ${withLegacy.status}/${withLegacy.json?.code}`);

  const repro = withIds.status === 200 && attachmentItems.length === 0 && withLegacy.status === 501;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-21]: attachmentIds 被静默吞（200 照收、内容丢失无 501 拦截）——渲染端真实字段名不在拦截面');
  } else {
    console.log('NOT-REPRODUCED [BH-21]: attachmentIds 已被 501 拦截（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
