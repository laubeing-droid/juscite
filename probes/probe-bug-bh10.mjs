#!/usr/bin/env node
/**
 * probe-bug-bh10 — 回归守卫（原缺陷 BH-10，中，已修——FIX-10）。
 *
 * 原缺陷：events 表一行坏 payload → eventsSince/usageEvents 裸 JSON.parse ——
 * 该线程 SSE 流 0 帧即死（表头已发、零字节断开，好帧陪葬）+ 全 runtime
 * /v1/usage 500，无自愈（修复只能人工开库删行）。
 * runtime/src/store/db.ts（eventsSince/usageEvents）+ runtime/src/server/http-server.ts（SSE 分支）。
 *
 * 修复：eventsSince/usageEvents 逐行 try/catch 跳坏行 + stderr 具名告警一次；
 * SSE 分支整批 map 完成后再写表头。本探针断言缺陷已不在（回归守卫）：
 *   1. 坏行存在时 SSE 200 且好帧照发（frames>0），坏行 seq 不上线、坏 payload 不上线；
 *   2. /v1/usage 200（坏 usage 行被跳过，不再 500 毒死全局聚合）；
 *   3. thread detail 200、同线程新 turn 200（其余功能不受影响不回退）；
 *   4. runtime stderr 有具名告警（skipped N unparseable event row，便于人工清理）。
 * 任一断言破 → FAIL + exit 1（缺陷回归信号）；全过 → exit 0。
 */
import { join } from 'node:path';
import { spawnRt, waitReady, req, sleep, cleanupRt, openSse, parseFrames, Database, makeChecks } from './rig.mjs';

const PORT = 18933;
const { check, finish } = makeChecks();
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
  // poison one row at the end of the seq line (same injection as the original repro)
  {
    const db = new Database(join(dataDir, 'juscite.db'));
    db.prepare(`INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (?, 90000, 'usage', 'not-json{', 0)`).run(th.json.id);
    db.close();
  }
  const rt2 = spawnRt({ port: PORT, dataDir });
  const ready2 = await waitReady(rt2);
  if (!ready2) throw new Error('restart not ready');

  // SSE on the poisoned thread: good frames must still flow, bad row skipped
  const sse = await openSse(rt2, th.json.id, { sinceSeq: 0 });
  await sleep(1200);
  const frames = parseFrames(sse);
  sse.abort();

  const usage = await req(rt2, '/v1/usage');
  const detail = await req(rt2, `/v1/threads/${th.json.id}`);
  const newTurn = await req(rt2, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'after-poison' } });
  await sleep(800);

  console.log(`SSE: status=${sse.status} frames=${frames.length} bytes=${(sse.text ?? '').length}`);
  console.log(`/v1/usage: ${usage.status} ${String(usage.json?.message ?? '').slice(0, 80)}`);
  console.log(`thread detail: ${detail.status}; new turn on same thread: ${newTurn.status}`);

  // regression guards (defect-gone semantics)
  check('sse-good-frames', '坏行存在时 SSE 好帧照发（frames>0，不再 0 帧即死）', sse.status === 200 && frames.length > 0, `frames=${frames.length}`);
  check('sse-bad-row-skipped', '坏行（seq=90000）不上线，坏 payload 不出现在线材', !frames.some((f) => f.seq === 90000) && !(sse.text ?? '').includes('not-json{'));
  check('sse-good-content', 'SSE 好帧含真实事件内容（turn_started 在列）', frames.some((f) => f.kind === 'turn_started'));
  check('usage-200', '/v1/usage 200（坏 usage 行被跳过，全局聚合不再被毒死）', usage.status === 200 && usage.json?.code !== 'internal_error');
  check('detail-200', 'thread detail 200 不回退', detail.status === 200);
  check('new-turn-200', '同线程新 turn 200 不回退', newTurn.status === 200);
  check('stderr-warned', 'stderr 有具名告警（skipped unparseable event row）', /skipped \d+ unparseable event row/.test(rt2.stderr), String(rt2.stderr).split('\n').filter((l) => l.includes('unparseable')).slice(-1)[0] ?? '(none)');

  const code = finish('probe-bug-bh10 (regression guard: 坏行容错+先探后发)');
  cleanupRt(rt2);
  process.exit(code);
} catch (err) {
  console.error('PROBE ERROR:', err);
  cleanupRt(rt);
  process.exit(1);
} finally {
  cleanupRt(rt);
}
