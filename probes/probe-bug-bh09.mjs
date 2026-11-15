#!/usr/bin/env node
/**
 * probe-bug-bh09 — confirmed 未修缺陷复现（台账 BH-09，中）。
 *
 * 缺陷：sidecar 重启后 OpencodeClient 端点陈旧 —— sdk() 只在 !this.client 时用
 * 当下 endpoint 建客户端，之后永远复用缓存；reset()（"call after sidecar
 * restart"）全仓无人调用。sidecar 每次重生换端口+换密码 → 缓存客户端指向死端口
 * → 一次 sidecar crash 后该 runtime 进程所有后续 turn 失败直至壳重启。
 * runtime/src/delegate/opencode-client.ts:24-36（reset :38-44 零调用方）。
 *
 * 本探针（零额度）：假内核（healthy node 脚本）承接 sidecar spawn——
 * turn1 拉起内核#1 → kill -9 内核#1 → sidecar exit → 新线程 turn2 触发
 * ensureReady 重生内核#2（新端口/新密码）→ 断言 turn2 因缓存的死端点而失败
 * （fetch failed / ECONNREFUSED）且 /health 一直 200（壳 watchdog 不介入）。
 * 复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：sidecar exit 注入 client.reset()（或 sdk() 端点比对重建）后 turn2 正常打到内核#2。
 */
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

  // free turn1 (interrupt; the hung execute is bounded by hardcap=20s anyway)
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

  // turn2 must fail against the STALE cached endpoint (kernel#1's dead port)
  const tC = Date.now();
  let row2 = null;
  while (Date.now() - tC < 15000) {
    row2 = await req(rt, `/v1/threads/${th2.json.id}/turns/${t2.json.turnId}`);
    if (row2.json.status !== 'running') break;
    await sleep(300);
  }
  console.log(`turn2 status=${row2.json.status} error=${String(row2.json.error ?? '').slice(0, 140)}`);

  const revived = Boolean(dump2?.pid && dump2.pid !== dump1.pid);
  const staleFailure = /fetch failed|ECONNREFUSED|TypeError/i.test(String(row2.json?.error ?? ''));
  const healthStill200 = (await req(rt, '/health', { token: false })).status === 200;
  const repro = revived && staleFailure && row2.json.status === 'failed' && healthStill200;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-09]: sidecar 重生后 OpencodeClient 仍打内核#1 死端口（reset() 零调用）——turn2 failed，/health 200 无自愈');
  } else {
    console.log('NOT-REPRODUCED [BH-09]: turn2 已打到重生内核（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
  for (const p of kernelPids) await killPid(p);
}
process.exit(process.exitCode ?? 1);
