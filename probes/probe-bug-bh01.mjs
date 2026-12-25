#!/usr/bin/env node
/**
 * probe-bug-bh01 — 回归守卫（原复现探针已翻转；台账 BH-01，高，cross-confirmed）。
 *
 * 原缺陷：GET /v1/threads/:id 响应缺 turns[] / latestSeq —— 壳 IM/Schedule 轮询
 * （waitForAssistantResult 读 detail.turns）死路、渲染端历史块恒空并触发
 * since_seq=0 全量重放。runtime/src/server/http-server.ts GET /v1/threads/:id。
 * 修复（FIX-01）：返回体补 turns[]（对齐技术储备原型 TurnSchema + hydrate 语义，
 * 参照技术储备原型 dist/server/routes/threads.js 只读——考古 docs/archaeology/01-kun-shell-runtime.md，参照目录已归档 _archive-legacy/juscite-Kun版/）与
 * latestSeq（取 store.maxSeqOf）。
 *
 * 本探针（回归守卫语义，全绿 = 缺陷不在）：
 *   (a) detail.turns 数组含该 turn（status=completed），形状对齐 TurnSchema
 *       （id/threadId/status/prompt/items 等 camelCase），items 含 user_message 原文；
 *   (b) 逐语义等价的壳轮询循环（判停逻辑 verbatim、3s 压缩死限口径不变）收敛；
 *   (c) latestSeq 存在且 == 库内 MAX(seq)（订阅起点不退化、不全量重放）。
 */
import { join } from 'node:path';
import { spawnRt, waitReady, req, sleep, cleanupRt, Database, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const PORT = 18928;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'im-poll' } });
  const turn = await req(rt, `/v1/threads/${th.json.id}/turns`, { method: 'POST', body: { prompt: 'hello-im' } });
  await sleep(2500); // stub turn completes ~1s

  const detail = await req(rt, `/v1/threads/${th.json.id}`);
  const turnGet = await req(rt, `/v1/threads/${th.json.id}/turns/${turn.json.turnId}`);

  // (a) turns[] present, contains the turn, TurnSchema-aligned camelCase shape
  const turns = detail.json.turns;
  const entry = Array.isArray(turns) ? turns.find((t) => t.id === turn.json.turnId) : undefined;
  check('bh01-turns', 'detail.turns 数组含该 turn，形状对齐 TurnSchema（id/threadId/status/prompt/items camelCase）',
    Boolean(entry) && entry.threadId === th.json.id && typeof entry.prompt === 'string' && Array.isArray(entry.items),
    entry ? `status=${entry.status} items=${entry.items.length}` : `turns=${JSON.stringify(turns)?.slice(0, 80)}`);
  const userItem = entry?.items?.find((i) => i.kind === 'user_message');
  check('bh01-hydrate', 'turns[].items 灌入完整合同对象（user_message 原文在列）',
    Boolean(userItem) && userItem.text === 'hello-im' && userItem.turnId === turn.json.turnId,
    `userItem=${userItem ? `${userItem.kind}:${userItem.status}` : 'missing'}`);

  // (c) latestSeq = persisted watermark (store.maxSeqOf) - subscription start
  // neither degrades to 0 (full replay) nor skips past unread events
  const db = new Database(join(rt.dataDir, 'juscite.db'));
  const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM events WHERE thread_id = ?').get(th.json.id);
  db.close();
  check('bh01-latestseq', 'latestSeq == 库内 MAX(seq)（SSE 订阅起点=水位，非全量重放）',
    detail.json.latestSeq === row.m && detail.json.latestSeq >= 1,
    `latestSeq=${detail.json.latestSeq} maxSeq=${row.m}`);

  // (b) shell-equivalent poll loop (verbatim stop semantics), shortened deadline
  const isRunning = (s) => s === 'running' || s === 'queued';
  let converged = false;
  let polls = 0;
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    polls += 1;
    const d = (await req(rt, `/v1/threads/${th.json.id}`)).json;
    const targetTurn = Array.isArray(d.turns) ? d.turns.find((t) => t.id === turn.json.turnId) : undefined;
    if (!targetTurn) continue; // verbatim shell behavior: keep polling
    if (isRunning(targetTurn.status)) continue;
    converged = true;
    break;
  }
  check('bh01-poll', '壳等价轮询循环收敛（IM/Schedule 取结果不再死路）',
    converged && turnGet.json.status === 'completed' && entry?.status === 'completed',
    `converged=${converged} polls=${polls} turnStatus=${turnGet.json.status}`);
} catch (err) {
  console.error('PROBE ERROR:', err);
  check('case', '探针执行完整', false, String(err).slice(0, 300));
} finally {
  cleanupRt(rt);
}
const code = finish('probe-bug-bh01');
console.log(code === 0
  ? 'REGRESSION-GUARD [BH-01]: GET /v1/threads/:id 携带 turns[]（TurnSchema+hydrate）与 latestSeq（maxSeqOf）—— IM 轮询收敛、订阅起点为水位'
  : 'REGRESS [BH-01]: turns[]/latestSeq 回退（缺陷复发）');
process.exit(code === 0 ? 0 : 1);
