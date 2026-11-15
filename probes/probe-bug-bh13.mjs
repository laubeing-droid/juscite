#!/usr/bin/env node
/**
 * probe-bug-bh13 — confirmed 未修缺陷复现（台账 BH-13，中）。
 *
 * 缺陷：stderr 脱敏三正则漏网三形态 —— kv 裸赋值（KEY=…）、智谱 hex.secret、
 * URL ?apikey=…；只要内核以这些形态吐 key，就端到端穿透到用户可见报文
 * （waitReady 超时报文内嵌 lastError → turn failed error）。
 * runtime/src/delegate/opencode-runtime.ts:29-35（出口 :234）。
 *
 * 本探针（零额度，合成 marker）：假内核 sick 模式（/global/health 恒 unhealthy）
 * 一把吐六种凭据形态（3 漏网预测 + 3 现行正则应命中对照），走真生产链路
 * sidecar spawn → 30s waitReady 超时 → turn failed，检查报文里哪些 marker 幸存。
 *   - 漏网形态幸存 ≥1 → BUG-CONFIRMED + exit 0
 *   - 对照形态幸存 → 探针判 FAIL（exit 1，现行正则回归——这不是本缺陷面）
 * 修复后本探针应翻绿：补 kv/URL/hex.secret 三正则后漏网形态全部 [redacted]。
 */
import { spawnRt, waitReady, req, sleep, cleanupRt, seedFakeKernel } from './rig.mjs';

// keep the marker block <= ~250 chars so it survives lastError.slice(-300)
const MARKERS = [
  'KEY=BARESHAPEaaaaaaaaaaaaaaaaaaaa12', // A1: env-dump kv assignment (predicted leak)
  'key 0123456789abcdef.zhipushape1234', // A2: zhipu hex.secret (predicted leak)
  '?apikey=URLSHAPEaaaaaaaaaaaaaaaa12', // A3: URL query (predicted leak)
  '"api_key":"JSONSHAPEaaaaaaaaaaaa12"', // B1: JSON kv (current regex MUST hit)
  'Bearer BEARERSHAPEaaaaaaaaaaaa12', // B2: Bearer (current regex MUST hit)
  'sk-PREFIXSHAPEaaaaaaaaaaaa12', // B3: sk- prefix (current regex MUST hit)
].join('\n');

const PORT = 18935;
const rt = spawnRt({
  port: PORT,
  extraEnv: {
    JUSCITE_DELEGATE: '',
    JUSCITE_API_KEY: 'mk-bh13',
    DEEPSEEK_API_KEY: '', OPENCODE_PROVIDER_API_KEY: '',
    JUSCITE_OPENCODE_BIN: process.execPath,
    JUSCITE_FAKE_KERNEL_MODE: 'sick',
    JUSCITE_FAKE_KERNEL_MARKERS: MARKERS,
  },
});
try {
  seedFakeKernel(rt.dataDir);
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');

  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'redact' } });
  const turn = await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hi' } });
  console.log('turn started; waiting for the 30s sidecar-timeout failure...');
  const t0 = Date.now();
  let row = null;
  while (Date.now() - t0 < 45000) {
    await sleep(1000);
    row = await req(rt, `/v1/threads/${th.json.id}/turns/${turn.json.turnId}`);
    if (row.json.status !== 'running') break;
  }
  const finalText = String(row?.json?.error ?? '');
  console.log(`turn status=${row?.json.status}`);
  console.log('---- turn error message (tail; markers are synthetic) ----');
  console.log(finalText.slice(-320));

  const shapes = [
    ['A1 kv 裸赋值 (预测漏网)', 'BARESHAPEaaaaaaaaaaaaaaaaaaaa12', true],
    ['A2 智谱 hex.secret (预测漏网)', 'zhipushape1234', true],
    ['A3 URL ?apikey= (预测漏网)', 'URLSHAPEaaaaaaaaaaaaaaaa12', true],
    ['B1 JSON "api_key" (现行应命中)', 'JSONSHAPEaaaaaaaaaaaa12', false],
    ['B2 Bearer (现行应命中)', 'BEARERSHAPEaaaaaaaaaaaa12', false],
    ['B3 sk- 前缀 (现行应命中)', 'PREFIXSHAPEaaaaaaaaaaaa12', false],
  ];
  const leakPredicted = [];
  let controlRegression = false;
  for (const [label, marker, isLeakShape] of shapes) {
    const present = finalText.includes(marker);
    const verdict = isLeakShape ? (present ? 'LEAKED ' : 'redacted') : (present ? 'LEAKED(现行正则回归!)' : 'redacted(命中)');
    console.log(`${verdict}  ${label}`);
    if (isLeakShape && present) leakPredicted.push(label);
    if (!isLeakShape && present) controlRegression = true;
  }

  if (controlRegression) {
    console.log('PROBE FAIL [BH-13]: 对照形态（现行正则应命中）出现穿透 —— 这是脱敏回归，不是本台账缺陷面');
    process.exitCode = 1;
  } else if (leakPredicted.length > 0 && finalText.includes('[redacted]')) {
    console.log(`BUG-CONFIRMED [BH-13]: ${leakPredicted.length} 个凭据形态穿透脱敏正则（正则工作但覆盖面有洞）`);
    process.exitCode = 0;
  } else if (leakPredicted.length === 0) {
    console.log('NOT-REPRODUCED [BH-13]: 漏网形态已被覆盖（可能已修复——请把断言翻转为回归守卫）');
    process.exitCode = 2;
  } else {
    console.log('PROBE FAIL [BH-13]: 输出形态异常（漏网但无 [redacted] 对照）');
    process.exitCode = 1;
  }
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
