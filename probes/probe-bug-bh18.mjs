#!/usr/bin/env node
/**
 * probe-bug-bh18 — 回归守卫（台账 BH-18，低；FIX-17 已修，2026-11-15 翻转）。
 *
 * 原缺陷：arch01 清单 DELETE 动词（threads/:id/todos、threads/:id/review、
 * knowledge/*）路径命中但方法未注册 → method_mismatch → 400 validation_error
 * （自述纪律"每个未实现路由答 501"）；壳 IPC 白名单真放行这些 DELETE。
 * 附：GET /v1/attachments/diagnostics 被 /v1/attachments/:id 吞参命中，
 * 返回 501 但 message 是 "attachment meta"（语义错位）。
 * runtime/src/server/http-server.ts（stub 注册表）。
 *
 * 修复：stub 注册表补 DELETE todos/review/knowledge 具名 501；diagnostics
 * 静态路由先于 /v1/attachments/:id 注册。
 *
 * 本探针（回归守卫）：spawn → 断言三 DELETE → 501 not_implemented（message
 * 具名）+ diagnostics 独立命中（message 是 attachment diagnostics）。
 * 任一回退 → FAIL + exit 1。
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

  const named = { '/v1/threads/:id/todos': 'todos', '/v1/threads/:id/review': 'review', '/v1/knowledge/file': 'knowledge' };
  const deletesRight = rows.every((r) => r.status === 501 && r.code === 'not_implemented' &&
    String(r.msg).includes(named[r.path] ?? '\u0000'));
  const diagRight = diag.status === 501 && diag.json?.code === 'not_implemented' &&
    /attachment diagnostics/.test(String(diag.json?.message ?? ''));
  const ok = deletesRight && diagRight;
  if (ok) {
    console.log('PASS [BH-18 回归守卫]: 三 DELETE → 具名 501；diagnostics 独立命中（message 语义正确）');
  } else {
    console.log('FAIL [BH-18 回归守卫]: DELETE 具名 501 / diagnostics 优先级回退');
  }
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
