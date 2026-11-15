#!/usr/bin/env node
/**
 * probe-bug-bh13 — BH-13（中）脱敏覆盖回归守卫（FIX-13 已修，断言已翻转）。
 *
 * 原缺陷：stderr 脱敏三正则漏网三形态 —— kv 裸赋值（KEY=…）、智谱 hex.secret、
 * URL ?apikey=…；只要内核以这些形态吐 key，就端到端穿透到用户可见报文
 * （waitReady 超时报文内嵌 lastError → turn failed error）。
 * runtime/src/delegate/opencode-runtime.ts:29-35（出口 :234）。
 *
 * 本探针（零额度，合成 marker）：假内核 sick 模式（/global/health 恒 unhealthy）
 * 一把吐六种凭据形态（FIX-13 前漏网 3 形态 + 现行三正则对照 3 形态），走真生产链路
 * sidecar spawn → 30s waitReady 超时 → turn failed，检查报文里哪些 marker 幸存。
 *
 * 【已修复回归守卫（FIX-13 后翻转）】：
 *   - 六形态全部 [redacted] 且报文含 [redacted]（脱敏路径确实执行） → PASS + exit 0
 *   - 任一漏网形态（kv 裸赋值/智谱 hex.secret/URL ?apikey=）幸存 → FAIL exit 1（缺陷复发）
 *   - 任一对照形态（"api_key":/Bearer/sk-）幸存 → FAIL exit 1（现行正则回归）
 *   - 报文不含 [redacted] 也不含 marker → FAIL exit 1（marker 未到达 lastError，
 *     空转假绿——rig 纪律：断言必须绑真路径）
 */
import { spawnRt, waitReady, req, sleep, cleanupRt, seedFakeKernel } from './rig.mjs';

// keep the marker block <= ~250 chars so it survives lastError.slice(-300)
const MARKERS = [
  'KEY=BARESHAPEaaaaaaaaaaaaaaaaaaaa12', // A1: env-dump kv assignment (FIX-13 added regex MUST hit)
  'key 0123456789abcdef.zhipushape1234', // A2: zhipu hex.secret (FIX-13 added regex MUST hit)
  '?apikey=URLSHAPEaaaaaaaaaaaaaaaa12', // A3: URL query (FIX-13 added regex MUST hit)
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
    ['A1 kv 裸赋值', 'BARESHAPEaaaaaaaaaaaaaaaaaaaa12', true],
    ['A2 智谱 hex.secret', 'zhipushape1234', true],
    ['A3 URL ?apikey=', 'URLSHAPEaaaaaaaaaaaaaaaa12', true],
    ['B1 JSON "api_key" (现行对照)', 'JSONSHAPEaaaaaaaaaaaa12', false],
    ['B2 Bearer (现行对照)', 'BEARERSHAPEaaaaaaaaaaaa12', false],
    ['B3 sk- 前缀 (现行对照)', 'PREFIXSHAPEaaaaaaaaaaaa12', false],
  ];
  const leakSurvivors = [];
  let controlRegression = false;
  for (const [label, marker, isLeakShape] of shapes) {
    const present = finalText.includes(marker);
    const verdict = isLeakShape ? (present ? 'LEAKED(缺陷复发!)' : 'redacted') : (present ? 'LEAKED(现行正则回归!)' : 'redacted(命中)');
    console.log(`${verdict}  ${label}`);
    if (isLeakShape && present) leakSurvivors.push(label);
    if (!isLeakShape && present) controlRegression = true;
  }

  if (controlRegression) {
    console.log('PROBE FAIL [BH-13]: 对照形态（现行正则应命中）出现穿透 —— 这是脱敏回归');
    process.exitCode = 1;
  } else if (leakSurvivors.length > 0) {
    console.log(`PROBE FAIL [BH-13]: ${leakSurvivors.length} 个凭据形态穿透脱敏正则（缺陷复发：${leakSurvivors.join(' / ')}）`);
    process.exitCode = 1;
  } else if (!finalText.includes('[redacted]')) {
    console.log('PROBE FAIL [BH-13]: 报文既无 marker 也无 [redacted] —— marker 未到达 lastError，空转假绿');
    process.exitCode = 1;
  } else {
    console.log('PASS [BH-13]: 六形态全部 [redacted]（FIX-13 增补三正则 + 现行三正则均存活，无回归）');
    process.exitCode = 0;
  }
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
