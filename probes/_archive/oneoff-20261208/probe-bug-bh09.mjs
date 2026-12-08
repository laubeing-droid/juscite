#!/usr/bin/env node
/**
 * probe-bug-bh09 — 回归守卫（原缺陷 BH-09 已修，FIX-09）。
 *
 * 原缺陷：sidecar 重启后 OpencodeClient 端点陈旧 —— sdk() 只在 !this.client 时
 * 用当下 endpoint 建客户端，之后永远复用缓存；reset()（"call after sidecar
 * restart"）全仓无人调用。sidecar 每次重生换端口+换密码 → 缓存客户端指向死端口
 * → 一次 sidecar crash 后该 runtime 进程所有后续 turn 失败直至壳重启。
 * runtime/src/delegate/opencode-client.ts + opencode-runtime.ts（exit 回调）。
 *
 * 修复（FIX-09，按工单推荐接线）：OpencodeSidecar exit 回调 → OpencodeClient
 * 构造时注册 onExit(() => reset())，进程死亡当刻丢弃缓存 SDK + 停 pump；下一次
 * ensureReady/ensurePump 按新端点重建。顺手：pump 重连退避 1s 翻倍封顶 30s。
 * 本探针（原复现拓扑原样保留）翻转为守卫：
 *   G1 kernel#2 重生（新 pid/新端口）；
 *   G2 turn2 不再死于内核#1 死端口（无 fetch failed/ECONNREFUSED/TypeError；
 *      假内核下 turn2 要么挂起待护栏、要么失败于应用层——错误体里是内核#2
 *      的应答载荷，同样证明打到了活内核）；
 *   G3 /health 全程 200（runtime 存活，壳 watchdog 无需介入）。
 * 全过 → GUARD-PASS + exit 0；任一失败 → exit 1。
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { existsSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { spawnRt, waitReady, req, sleep, cleanupRt, seedFakeKernel } from './rig.mjs';

const execFileP = promisify(execFile);
const killPid = (pid) => execFileP('taskkill.exe', ['/PID', String(pid), '/F']).catch(() => {});

const PORT = 18932;
const rt = spawnRt({
  port: PORT,
  extraEnv: {
    JUSCITE_DELEGATE: '',
    JUSCITE_API_KEY: 'mk-bh09',
    DEEPSEEK_API_KEY: '', OPENCODE_PROVIDER_API_KEY: '',
    JUSCITE_OPENCODE_BIN: process.execPath,
    JUSCITE_TURN_HARD_CAP_MS: '20000',
    JUSCITE_FAKE_KERNEL_MODE: 'healthy',
  },
});
let kernelPids = [];
try {
  const { dumpPath } = seedFakeKernel(rt.dataDir);
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');

  const th1 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'k1' } });
  const t1 = await req(rt, `/v1/threads/${th1.json.id}/turns`, { method: 'POST', body: { prompt: 'occupy kernel1' } });

  // wait for kernel #1 (fake) to spawn and report
  let dump1 = null;
  const tA = Date.now();
  while (Date.now() - tA < 20000) {
    if (existsSync(dumpPath)) { try { dump1 = JSON.parse(readFileSync(dumpPath, 'utf8')); } catch { /* racing the write */ } }
    if (dump1?.pid) break;
    await sleep(200);
  }
  if (!dump1?.pid) throw new Error('fake kernel #1 never spawned');
  kernelPids.push(dump1.pid);
  console.log(`kernel#1 up: pid=${dump1.pid} port=${dump1.port}`);
  const t1row = await req(rt, `/v1/threads/${th1.json.id}/turns/${t1.json.turnId}`);
  console.log(`turn1 (sessionCreate against kernel#1): status=${t1row.json.status} err=${String(t1row.json.error ?? '').slice(0, 60)}`);

  // kill -9 the sidecar mid-turn
  await killPid(dump1.pid);
  await sleep(1500);
  console.log(`kernel#1 killed; runtime /health=${(await req(rt, '/health', { token: false })).status}`);

  // free turn1 (interrupt; with FIX-08 the hung execute settles at the abort)
  await req(rt, `/v1/threads/${th1.json.id}/turns/${t1.json.turnId}/interrupt`, { method: 'POST', body: {} });

  // new thread -> new turn -> ensureReady spawns kernel #2 (fresh port/password)
  const th2 = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'k2' } });
  const t2 = await req(rt, `/v1/threads/${th2.json.id}/turns`, { method: 'POST', body: { prompt: 'revive' } });
  let dump2 = null;
  const tB = Date.now();
  while (Date.now() - tB < 20000) {
    try { dump2 = JSON.parse(readFileSync(dumpPath, 'utf8')); } catch { dump2 = null; }
    if (dump2?.pid && dump2.pid !== dump1.pid) break;
    await sleep(200);
  }
  if (dump2?.pid) kernelPids.push(dump2.pid);
  console.log(`kernel#2: ${dump2?.pid && dump2.pid !== dump1.pid ? `pid=${dump2.pid} port=${dump2.port} (fresh port=${dump2.port !== dump1.port})` : 'NOT REVIVED'}`);

  // with the fix, turn2 must NOT die on kernel#1's dead port: the fake kernel
  // never streams terminal events, so the turn hangs into the hardcap (running
  // / aborted) or fails at the application layer carrying kernel#2's response
  // payload - a dead-port fetch failure here is the regression signature.
  const tC = Date.now();
  let row2 = null;
  while (Date.now() - tC < 15000) {
    row2 = await req(rt, `/v1/threads/${th2.json.id}/turns/${t2.json.turnId}`);
    if (row2.json.status !== 'running') break;
    await sleep(300);
  }
  console.log(`turn2 status=${row2.json.status} error=${String(row2.json.error ?? '').slice(0, 140)}`);

  const revived = Boolean(dump2?.pid && dump2.pid !== dump1.pid);
  const deadPortFailure = /fetch failed|ECONNREFUSED|TypeError/i.test(String(row2.json?.error ?? ''));
  const healthStill200 = (await req(rt, '/health', { token: false })).status === 200;
  const checks = [
    ['G1', 'sidecar 重生（新 pid/新端口）', revived],
    ['G2', 'turn2 不死于内核#1 死端口（客户端已跟随重生端点）', !deadPortFailure],
    ['G3', '/health 全程 200（runtime 存活，无需求壳重启）', healthStill200],
  ];
  let ok = true;
  for (const [id, desc, pass] of checks) {
    console.log(`${pass ? 'PASS' : 'FAIL'} [${id}] ${desc}`);
    if (!pass) ok = false;
  }
  if (ok) {
    console.log('GUARD-PASS [BH-09]: sidecar exit → client.reset() 接线生效，重生后请求打到新端点');
  } else {
    console.log('GUARD-FAIL [BH-09]: 端点陈旧回退——重生后仍打旧死端口（reset 接线断裂）');
  }
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
  for (const p of kernelPids) await killPid(p);
}
process.exit(process.exitCode ?? 1);
