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
 * 本探针（回归守卫）：spawn → 断言 DELETE todos（A4 已升真实现，2026-11-15
 * B2）→ 200 {cleared:false}（todos 状态机在位，守卫转 probe-b2-a4-threadops）；
 * DELETE review 仍 → 501 not_implemented（message 具名）；DELETE knowledge/
 * file 已随 C2 升真实现（2026-11-16 B5）→ 缺参 400 validation_error 具名
 * （守卫转 probe-b5-c2-knowledge.mjs）；
 * diagnostics 优先级纪律（C4 升真实现后口径，2026-11-16）：集合级
 * GET /v1/attachments/diagnostics 命中自己的真面 → 200 {enabled:true,...}，
 * 绝不被 /v1/attachments/:id 吞参（404/501 都是回退）。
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
  // A4 (B2, 2026-11-15): DELETE /v1/threads/:id/todos is now a REAL endpoint
  // (todos state machine) - a fresh thread answers 200 {cleared:false}; the
  // real-capability guard lives in probe-b2-a4-threadops.mjs. The two P2
  // DELETEs below must STAY named 501s.
  const todosDel = await req(rt, `/v1/threads/${id}/todos`, { method: 'DELETE' });
  rows.push({ path: '/v1/threads/:id/todos', status: todosDel.status, code: todosDel.json?.code, msg: String(todosDel.json?.message ?? '').slice(0, 40), cleared: todosDel.json?.cleared });
  for (const [method, path] of [
    ['DELETE', `/v1/threads/${id}/review`],
    ['DELETE', '/v1/knowledge/file'],
  ]) {
    const r = await req(rt, path, { method });
    rows.push({ path: path.replace(id, ':id'), status: r.status, code: r.json?.code, msg: String(r.json?.message ?? '').slice(0, 40) });
  }
  for (const r of rows) console.log(`DELETE ${r.path} -> ${r.status}/${r.code} "${r.msg}"`);

  const diag = await req(rt, '/v1/attachments/diagnostics');
  console.log(`GET /v1/attachments/diagnostics -> ${diag.status}/${diag.json?.code} "${String(diag.json?.message ?? '').slice(0, 60)}"`);

  const todosRight = todosDel.status === 200 && todosDel.json?.cleared === false;
  // DELETE review 保持具名 501（P2 面未施工）；DELETE knowledge/file 已随 C2
  // 升真实现（2026-11-16，ROADMAP B5）——缺参数的具名 400 validation_error
  // （不再是原缺陷的 method_mismatch 400 "method not allowed"），守卫转
  // probe-b5-c2-knowledge.mjs
  const reviewRight = rows.find((r) => r.path === '/v1/threads/:id/review')?.status === 501
    && rows.find((r) => r.path === '/v1/threads/:id/review')?.code === 'not_implemented';
  const knowledgeDel = rows.find((r) => r.path === '/v1/knowledge/file');
  const knowledgeRight = knowledgeDel?.status === 400 && knowledgeDel?.code === 'validation_error'
    && /path query parameter is required/.test(knowledgeDel?.msg ?? '');
  // C4 升真实现（2026-11-16）：diagnostics 是集合级真面（200 {enabled:true}）；
  // 501（退回 stub）或 404（被 :id 吞参）都是优先级纪律回退
  const diagRight = diag.status === 200 && diag.json?.enabled === true && diag.json?.code === undefined;
  const ok = todosRight && reviewRight && knowledgeRight && diagRight;
  if (ok) {
    console.log('PASS [BH-18 回归守卫]: DELETE todos → 200 cleared:false（A4 真实现）；review 具名 501；knowledge/file DELETE 具名 400（C2 真面参数校验）；diagnostics 独立命中（C4 真面 200）');
  } else {
    console.log('FAIL [BH-18 回归守卫]: todos 真实现/DELETE 具名档位 / diagnostics 优先级回退（见上行状态码）');
  }
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
