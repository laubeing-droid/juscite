#!/usr/bin/env node
/**
 * probe-bug-bh17 — 回归守卫（台账 BH-17，低；FIX-16 已修，2026-11-15 翻转）。
 *
 * 原缺陷：路径参数坏百分号编码（%zz）→ decodeURIComponent 抛 URIError →
 * 外层 catch → 500 "URI malformed"（应 400/404；对照：未知路由 404 形状正确）。
 * runtime/src/server/http-server.ts（SSE decode）+ router.ts（resolve decode）。
 *
 * 修复：resolve 内 decode 失败视作路由不匹配（→ 404）；SSE 分支 decode 失败
 * 答 404 not_found。
 *
 * 本探针（回归守卫）：spawn → GET /v1/threads/%zz 与 %zz/events → 断言均落
 * 400/404（非 500，无 "URI malformed" 泄漏），未知路由对照 404。
 * 任一回退 → FAIL + exit 1。
 */
import { spawnRt, waitReady, req, cleanupRt } from './rig.mjs';

const PORT = 18938;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');

  const badRoute = await req(rt, '/v1/threads/%zz');
  const badSse = await req(rt, '/v1/threads/%zz/events');
  const unknown = await req(rt, '/v1/nope');
  console.log(`badPercentRoute: ${badRoute.status} ${badRoute.json?.code} "${String(badRoute.json?.message ?? '').slice(0, 50)}"`);
  console.log(`badPercentSse:   ${badSse.status} ${badSse.json?.code} "${String(badSse.json?.message ?? '').slice(0, 50)}"`);
  console.log(`unknownRoute:    ${unknown.status} ${unknown.json?.code} (对照：形状正确)`);

  const is4xx = (r) => r.status === 400 || r.status === 404;
  const noLeak = (r) => !/URI malformed/i.test(String(r.json?.message ?? '')) && r.json?.code !== 'internal_error';
  const ok = is4xx(badRoute) && noLeak(badRoute) &&
    is4xx(badSse) && noLeak(badSse) &&
    unknown.status === 404;
  if (ok) {
    console.log('PASS [BH-17 回归守卫]: 坏百分号编码路径参数 → 400/404（非 500，无 URI malformed 泄漏）');
  } else {
    console.log('FAIL [BH-17 回归守卫]: decode 失败档位回退（应 400/404，非 500）');
  }
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
