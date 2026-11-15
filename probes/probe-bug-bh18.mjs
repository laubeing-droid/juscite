#!/usr/bin/env node
/**
 * probe-bug-bh18 — confirmed 未修缺陷复现（台账 BH-18，低）。
 *
 * 缺陷：arch01 清单 DELETE 动词（threads/:id/todos、threads/:id/review、
 * knowledge/*）路径命中但方法未注册 → method_mismatch → 400 validation_error
 * （自述纪律"每个未实现路由答 501"）；壳 IPC 白名单真放行这些 DELETE。
 * 附：GET /v1/attachments/diagnostics 被 /v1/attachments/:id 吞参命中，
 * 返回 501 但 message 是 "attachment meta"（语义错位）。
 * runtime/src/server/http-server.ts:336-373（对照 :103-106、:330-334）。
 *
 * 本探针：spawn → 三个 DELETE 落 400 + diagnostics 错位 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：stub 注册表补 3 个 DELETE + diagnostics 路由优先级。
 */
import { spawnRt, waitReady, req, cleanupRt } from './rig.mjs';

const PORT = 18939;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'bh18' } });
  const id = th.json.id;

  const rows = [];
  for (const [method, path] of [
    ['DELETE', `/v1/threads/${id}/todos`],
    ['DELETE', `/v1/threads/${id}/review`],
    ['DELETE', '/v1/knowledge/file'],
  ]) {
    const r = await req(rt, path, { method });
    rows.push({ path: path.replace(id, ':id'), status: r.status, code: r.json?.code, msg: String(r.json?.message ?? '').slice(0, 40) });
  }
  for (const r of rows) console.log(`${r.path} -> ${r.status}/${r.code} "${r.msg}"`);

  const diag = await req(rt, '/v1/attachments/diagnostics');
  console.log(`GET /v1/attachments/diagnostics -> ${diag.status}/${diag.json?.code} "${String(diag.json?.message ?? '').slice(0, 60)}"`);

  const deletesWrong = rows.every((r) => r.status === 400 && r.code === 'validation_error');
  const diagSwallowed = diag.status === 501 && /attachment meta/.test(String(diag.json?.message ?? ''));
  const repro = deletesWrong && diagSwallowed;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-18]: 三个 DELETE 动词落 400 method_mismatch（应具名 501）+ diagnostics 端点被吞参错位');
  } else {
    console.log('NOT-REPRODUCED [BH-18]: DELETE 已答具名 501 / diagnostics 已独立（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
