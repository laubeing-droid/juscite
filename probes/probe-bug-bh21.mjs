#!/usr/bin/env node
/**
 * probe-bug-bh21 — 回归守卫（复现探针已两度翻转；台账 BH-21，低）。
 *
 * 原缺陷：POST turns 静默吞 attachmentIds —— 只拦 `attachments` 非空 501，渲染端
 * 实际字段名是 `attachmentIds`（AppShell:4783-4784）→ 附件 id 被静默忽略。
 * FIX-20（2026-11-15）：拦 attachmentIds 非空同发 501 not_implemented（具名拒绝）。
 * C4 工单（2026-11-16，B6 施工）：附件端点族全量落成（probes/
 * probe-b6-c4-attachments.mjs），attachmentIds 的 501 随工单摘除接真——
 * 引用通道/内联通道都成为真实附件通道，BH-21 的红线升级为「不静默、不 501」：
 *
 * 本探针（回归守卫语义，全绿 = 缺陷不在）：
 *   (a) POST turns 带 attachmentIds:[真实上传的 att_id] → 200（真实通道，
 *       不再 501 拒绝；user_message item 落 attachmentIds）；
 *   (b) POST turns 带 attachmentIds:[不存在的 id] → 400
 *       attachment_validation_failed（具名拒绝，绝不静默 200 丢内容）；
 *   (c) 对照：内联通道 attachments:[{path,name}] 畸形条目（缺 path）→ 400
 *       attachment_validation_failed（具名拒绝）；
 *   (d) 无附件正常 POST turns → 200（不误伤 happy path）。
 */
import { spawnRt, waitReady, req, cleanupRt, sleep } from './rig.mjs';

const PORT = 18940;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const h = { 'content-type': 'application/json' };
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'bh21' }, headers: h });
  // 先真实上传一份（PNG 魔数 + 尺寸头），拿到合法 att_id
  const png = Buffer.alloc(33);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(0x0d0a1a0a, 4);
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12, 'ascii');
  png.writeUInt32BE(64, 16);
  png.writeUInt32BE(48, 20);
  const up = await req(rt, '/v1/attachments', {
    method: 'POST', body: { name: 'bh21.png', mimeType: 'image/png', dataBase64: png.toString('base64') }, headers: h,
  });
  const realId = up.json?.attachment?.id ?? '';

  // happy path 先发（带附件 turn 是异步流式——后发的无附件 POST 须等前一 turn 收敛，
  // 否则 409 turn_in_progress 是并发语义不是缺陷）
  const plain = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'no attachments here' }, headers: h,
  });
  await sleep(1200);
  const withRealId = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'see attachment', attachmentIds: [realId] }, headers: h,
  });
  await sleep(1200); // stub turn streams; the real-id turn must complete
  const withBogus = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'see attachment', attachmentIds: ['att_probe_1'] }, headers: h,
  });
  const withBadInline = await req(rt, `/v1/threads/${th.json.id}/turns`, {
    method: 'POST', body: { prompt: 'x', attachments: [{ id: 'a1' }] }, headers: h,
  });
  const turn1 = withRealId.json?.turnId
    ? await req(rt, `/v1/threads/${th.json.id}/turns/${withRealId.json.turnId}`)
    : { json: {} };
  const userItem = (turn1.json?.items ?? []).find((i) => i.kind === 'user_message');

  console.log(`attachmentIds:[真实 ${realId}] -> ${withRealId.status} (turn status=${turn1.json?.status})`);
  console.log(`attachmentIds:[att_probe_1 不存在] -> ${withBogus.status}/${withBogus.json?.code}`);
  console.log(`attachments:[{id:'a1'}] 畸形内联 -> ${withBadInline.status}/${withBadInline.json?.code}`);
  console.log(`无附件正常发 turn -> ${plain.status} (turnId=${plain.json?.turnId ?? 'none'})`);

  const okReal = withRealId.status === 200 && typeof withRealId.json?.turnId === 'string'
    && JSON.stringify(userItem?.attachmentIds) === JSON.stringify([realId]);
  const okBogus = withBogus.status === 400 && withBogus.json?.code === 'attachment_validation_failed'
    && /attachment not found/.test(String(withBogus.json?.message ?? ''));
  const okInline = withBadInline.status === 400 && withBadInline.json?.code === 'attachment_validation_failed';
  const okPlain = plain.status === 200 && typeof plain.json?.turnId === 'string';
  if (okReal && okBogus && okInline && okPlain) {
    console.log('PASS [BH-21 回归守卫]：attachmentIds 摘除 501 接真（真实 id 200 + item 落账）；bogus id/畸形内联 400 attachment_validation_failed 具名拒绝（绝不静默丢）；无附件路径不受误伤');
  } else {
    console.log('FAIL [BH-21 回归守卫]：引用通道回退 501/静默丢、具名拒绝缺失或 happy path 被误伤（见上行状态码）');
  }
  process.exitCode = okReal && okBogus && okInline && okPlain ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
