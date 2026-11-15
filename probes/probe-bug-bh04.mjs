#!/usr/bin/env node
/**
 * probe-bug-bh04 — confirmed 未修缺陷复现（台账 BH-04，中，cross-confirmed）。
 *
 * 缺陷：双进程/双 EventBus 共享 dataDir —— seqCache 每实例 cache-once 互不感知，
 * 交错写后旧进程缓存永久陈旧 → events PK(thread_id, seq) UNIQUE 冲突风暴，
 * 旧进程从此每个 turn 都 500（无自愈）。runtime/src/server/events.ts:59-74。
 * 可达路径：壳 watchdog 杀旧 runtime 竞态失败 / 端口 fallback 双活。
 *
 * 本探针：同 dataDir 双进程（18930/18931）交替发 turn，断言第三次（回旧进程）
 * 落 500 UNIQUE constraint。复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：appendEvent UNIQUE 冲突重读水位重试（或单实例探针）后不再 500。
 */
import { spawnRt, waitReady, req, sleep, cleanupRt } from './rig.mjs';

const out = [];
let rtA, rtB;
try {
  const dataDir = undefined; // A creates it; B reuses rtA.dataDir
  rtA = spawnRt({ port: 18930 });
  const readyA = await waitReady(rtA);
  if (!readyA) throw new Error('A not ready');
  rtB = spawnRt({ port: 18931, dataDir: rtA.dataDir });
  const readyB = await waitReady(rtB);
  if (!readyB) throw new Error('B not ready');

  const th = await req(rtA, '/v1/threads', { method: 'POST', body: { title: 'dual' } });
  const t1 = await req(rtA, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'via A' } });
  await sleep(700);
  out.push(`turn1ViaA=${t1.status}/${(await req(rtA, `/v1/threads/${th.json.id}/turns/${t1.json.turnId}`)).json.status}`);

  const t2 = await req(rtB, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'via B' } });
  await sleep(700);
  out.push(`turn2ViaB=${t2.status}/${(await req(rtB, `/v1/threads/${th.json.id}/turns/${t2.json.turnId}`)).json.status}`);

  // A's in-memory seq cache is now stale -> PK collision expected here
  const t3 = await req(rtA, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'via A again' } });
  await sleep(600);
  const t3row = t3.json?.turnId ? await req(rtA, `/v1/threads/${th.json.id}/turns/${t3.json.turnId}`).catch(() => null) : null;
  out.push(`turn3ViaA start=${t3.status} code=${t3.json?.code ?? ''} msg=${String(t3.json?.message ?? '').slice(0, 90)}`);
  out.push(`turn3 row=${t3row?.json?.status ?? 'unavailable'} err=${String(t3row?.json?.error ?? '').slice(0, 70)}`);

  // aftermath: A poisoned forever, B fine (both healthy)
  const t4a = await req(rtA, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'A again2' } }).catch((e) => ({ status: 0, json: { message: String(e) } }));
  const t4b = await req(rtB, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'B again2' } });
  const ha = await req(rtA, '/health', { token: false });
  const hb = await req(rtB, '/health', { token: false });
  out.push(`aftermath: aNext=${t4a.status} bNext=${t4b.status} healthA=${ha.status} healthB=${hb.status}`);

  const collision = /UNIQUE constraint failed: events\.thread_id, events\.seq/i.test(String(t3.json?.message ?? t3row?.json?.error ?? ''));
  const repro = t3.status === 500 && collision && t4b.status === 200 && ha.status === 200 && hb.status === 200;
  console.log(out.join('\n'));
  if (repro) {
    console.log('BUG-CONFIRMED [BH-04]: 双进程共享 dataDir 交错写 → events PK UNIQUE 冲突（旧进程 turn 永久 500，无自愈）');
  } else {
    console.log('NOT-REPRODUCED [BH-04]: 交错写未触发 UNIQUE 冲突（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  if (rtA) cleanupRt(rtA);
  if (rtB) cleanupRt(rtB);
}
process.exit(process.exitCode ?? 1);
