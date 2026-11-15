#!/usr/bin/env node
/**
 * probe-bug-bh10 — confirmed 未修缺陷复现（台账 BH-10，中）。
 *
 * 缺陷：events 表一行坏 payload → eventsSince/usageEvents 裸 JSON.parse ——
 * 该线程 SSE 流 0 帧即死（表头已发、零字节断开，好帧陪葬）+ 全 runtime
 * /v1/usage 500，无自愈（修复只能人工开库删行）。
 * runtime/src/store/db.ts:253-269 + runtime/src/server/http-server.ts:140-143。
 *
 * 本探针：spawn → turn → SIGKILL → 直写坏行（'not-json{'）→ 重启 →
 * 断言 SSE 200+0 帧、/v1/usage 500、thread detail 200、同线程新 turn 正常。
 * 复现 → BUG-CONFIRMED + exit 0。修复后本探针应翻绿：逐行跳坏/惰性解析后 SSE 出好帧、usage 200。
 */
import { join } from 'node:path';
import { spawnRt, waitReady, req, sleep, cleanupRt, openSse, parseFrames, Database } from './rig.mjs';

const PORT = 18933;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'bad-rows' } });
  await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'before-poison' } });
  await sleep(800);

  const dataDir = rt.dataDir;
  rt.child.kill('SIGKILL');
  await sleep(500);
  // poison one row at the end of the seq line
  {
    const db = new Database(join(dataDir, 'juscite.db'));
    db.prepare(`INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, 90000, 'usage', 'not-json{', 0)`).run(th.json.id);
    db.close();
  }
  const rt2 = spawnRt({ port: PORT, dataDir });
  const ready2 = await waitReady(rt2);
  if (!ready2) throw new Error('restart not ready');

  // SSE on the poisoned thread: 200 open, zero frames, dies
  const sse = await openSse(rt2, th.json.id, { sinceSeq: 0 });
  await sleep(1200);
  const frames = parseFrames(sse);
  const sseDead = sse.closed && frames.length === 0 && (sse.text ?? '') === '';
  sse.abort();

  const usage = await req(rt2, '/v1/usage');
  const detail = await req(rt2, `/v1/threads/${th.json.id}`);
  const newTurn = await req(rt2, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'after-poison' } });
  await sleep(800);

  console.log(`SSE: status=${sse.status} closed=${sse.closed} frames=${frames.length} bytes=${(sse.text ?? '').length}`);
  console.log(`/v1/usage: ${usage.status} ${String(usage.json?.message ?? '').slice(0, 80)}`);
  console.log(`thread detail: ${detail.status}; new turn on same thread: ${newTurn.status}`);

  const repro = sseDead && usage.status === 500 && detail.status === 200 && newTurn.status === 200;
  if (repro) {
    console.log('BUG-CONFIRMED [BH-10]: 一行坏 payload 毒死整线程 SSE（0 帧即死）+ 全局 /v1/usage 500，无自愈');
  } else {
    console.log('NOT-REPRODUCED [BH-10]: 坏行已被跳过（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
  cleanupRt(rt2);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
