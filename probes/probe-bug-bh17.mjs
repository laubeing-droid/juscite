#!/usr/bin/env node
/**
 * probe-bug-bh17 — confirmed 未修缺陷复现（台账 BH-17，低）。
 *
 * 缺陷：路径参数坏百分号编码（%zz）→ decodeURIComponent 抛 URIError →
 * 外层 catch → 500 "URI malformed"（应 400/404；对照：未知路由 404 形状正确）。
 * runtime/src/server/http-server.ts:87 + router.ts:44。
 *
 * 本探针：spawn → GET /v1/threads/%zz 与 %zz/events → 断言 500 internal_error
 * + "URI malformed"，未知路由对照 404。复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：decode 失败映射 400/404。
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

  const repro = badRoute.status === 500 && /URI malformed/i.test(String(badRoute.json?.message ?? '')) &&
    badSse.status === 500 && /URI malformed/i.test(String(badSse.json?.message ?? '')) &&
    unknown.status === 404;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-17]: 坏百分号编码路径参数 → 500 URI malformed（应 400/404）');
  } else {
    console.log('NOT-REPRODUCED [BH-17]: 已映射 400/404（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
