#!/usr/bin/env node
/**
 * probe-bug-bh16 — 回归守卫（台账 BH-16，低；FIX-16 已修，2026-11-15 翻转）。
 *
 * 原缺陷：畸形 JSON / 超 64MB body → 500 internal_error（SPEC §2 错误纪律应为
 * 400 validation_error）；500 污染"内部错误"信号并改变壳代理重试语义。
 * runtime/src/server/router.ts（readJsonBody）+ http-server.ts（catch 面）。
 *
 * 修复：readJsonBody 的 SyntaxError 与 body-too-large 抛错带 code:
 * 'validation_error' → catch 面映射 400。
 *
 * 本探针（回归守卫）：spawn → POST 畸形 JSON 与超限 body → 断言两形态均落
 * 400 validation_error（非 500）且服务不死。任一回退 → FAIL + exit 1。
 */
import { spawnRt, waitReady, req, cleanupRt } from './rig.mjs';

const PORT = 18937;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');

  const malformed = await req(rt, '/v1/threads', { method: 'POST', raw: true, body: '{"title": ' });
  console.log(`malformedJson: ${malformed.status} ${malformed.json?.code} "${String(malformed.json?.message ?? '').slice(0, 60)}"`);

  const big = Buffer.alloc(64 * 1024 * 1024 + 1024, 0x61);
  const t0 = Date.now();
  const res = await fetch(`${rt.base}/v1/threads`, {
    method: 'POST',
    headers: { authorization: `Bearer ${rt.token}`, 'content-type': 'application/json' },
    body: big,
  });
  const oversized = { status: res.status, json: await res.json().catch(() => null) };
  console.log(`oversizedBody: ${oversized.status} ${oversized.json?.code} "${String(oversized.json?.message ?? '').slice(0, 40)}" (${Date.now() - t0}ms)`);

  const alive = await req(rt, '/health', { token: false });
  console.log(`aliveAfterOversized: ${alive.status}`);

  const ok = malformed.status === 400 && malformed.json?.code === 'validation_error' &&
    oversized.status === 400 && oversized.json?.code === 'validation_error' && alive.status === 200;
  if (ok) {
    console.log('PASS [BH-16 回归守卫]: 畸形/超限请求体 → 400 validation_error（非 500），服务存活');
  } else {
    console.log('FAIL [BH-16 回归守卫]: 错误档位回退（应 400 validation_error + 服务存活）');
  }
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
