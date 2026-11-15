#!/usr/bin/env node
/**
 * probe-bug-bh01 — confirmed 未修缺陷复现（台账 BH-01，高，cross-confirmed）。
 *
 * 缺陷：GET /v1/threads/:id 响应缺 turns[] / latestSeq —— 壳 IM/Schedule 轮询
 * （waitForAssistantResult 读 detail.turns）死路、渲染端历史块恒空并触发
 * since_seq=0 全量重放。runtime/src/server/http-server.ts:222-236。
 *
 * 本探针：spawn stub runtime 跑完整一轮 turn，断言
 *   (a) detail 无 turns 数组（壳 targetTurn 恒 undefined）
 *   (b) 逐语义等价的壳轮询循环在 turn 已 completed 后 3s 内永不收敛
 *   (c) 无 latestSeq 字段（渲染端订阅起点退化为 0 → 全量重放）
 * 缺陷复现 → 打印 BUG-CONFIRMED 并 exit 0（探针自身绿：它断言的是缺陷存在）。
 * 修复后本探针应翻绿：补上 turns[]/latestSeq 后断言反转（转 probe-regress 语义）。
 */
import { spawnRt, waitReady, req, sleep, cleanupRt } from './rig.mjs';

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

  // (a) turns[] absent
  const missingTurns = !Array.isArray(detail.json.turns);
  // (c) latestSeq absent
  const missingLatestSeq = detail.json.latestSeq === undefined;

  // (b) shell-equivalent poll loop (verbatim semantics), shortened deadline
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

  console.log(`detail.turns = ${JSON.stringify(detail.json.turns)}; latestSeq = ${JSON.stringify(detail.json.latestSeq)}`);
  console.log(`shell-equivalent poll loop converged=${converged} (polls=${polls}) while runtime turn status is actually '${turnGet.json.status}'`);

  const repro = missingTurns && missingLatestSeq && !converged && turnGet.json.status === 'completed';
  if (repro) {
    console.log('BUG-CONFIRMED [BH-01]: GET /v1/threads/:id 缺 turns[]/latestSeq —— IM/Schedule 轮询死路 + 渲染端全量重放');
  } else {
    console.log('NOT-REPRODUCED [BH-01]: turns/latestSeq 已在响应中或轮询可收敛（可能已修复——若已修复请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
