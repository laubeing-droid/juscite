#!/usr/bin/env node
/**
 * probe-regress-session-reuse - 多轮上下文 session 复用（A1；防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15 评审 #5）：
 *   thread→opencode session 复用（threads.opencode_session 列 + Store.get/setThreadSession），
 *   同线程第二轮复用同一 session（上下文连续），新线程建新 session。
 */
//
// #165 S6 刷新判定（2026-11-30）：本探针 = 合成旧协议夹具 / 旧委托断链既存红（S2 a68c8ab9
// 删档，断链为 HEAD 既存红，非本步引入；跑红 = 预期历史形态，非产品缺陷）。等价回归面 =
// probe-s2-pi-delegate / probe-s3-serialized-tools / probe-s4-queue-legacy /
// probe-b2-a4-threadops / probe-approvals 已承接（方案 §6.1 行6「保留夹具+等效回归断言」）；
// 档位改一次性 = 手动取证档，不入现役门禁集。本批 27 件判定经实跑逐件定性（红点全为
// ERR_MODULE_NOT_FOUND 旧委托 import / 旧 banner / kernel_folded 旧协议断言，零产品缺陷）。
// @cat:一次性

import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const rig = await makeRig();

try {
  const th2 = rig.store.createThread({ id: 'thread_b', title: 'b', status: 'idle', mode: 'agent' });

  const runTurnToCompletion = async (threadId, prompt, msgId) => {
    const started = rig.turns.startTurn(threadId, { prompt });
    await sleep(150);
    rig.pushEvent('message.part.updated', { part: { id: `p_${msgId}`, type: 'text', text: `reply-${msgId}`, time: { end: 1 } } });
    rig.pushEvent('message.updated', { info: { id: msgId, role: 'assistant', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
    await sleep(200);
    return started;
  };

  const t1 = await runTurnToCompletion(rig.thread.id, '第一轮-暗号石榴', 'msg1');
  const t2 = await runTurnToCompletion(rig.thread.id, '第二轮', 'msg2');
  const t3 = await runTurnToCompletion(th2.id, '另一线程', 'msg3');

  check('ses-1', '同线程两轮复用：3 轮 turn 仅 2 次 sessionCreate（每线程 1 次，第二轮不重建）',
    rig.calls.sessionCreates === 2, `sessionCreates=${rig.calls.sessionCreates}`);
  const sesA = rig.calls.promptAsync.filter((c) => ['第一轮-暗号石榴', '第二轮'].includes(c.text)).map((c) => c.sessionId);
  check('ses-2', '同线程两轮 prompt 均发到同一 sessionId（上下文连续）',
    sesA.length === 2 && sesA[0] === sesA[1], `sessionIds=${JSON.stringify([...new Set(sesA)])}`);
  const sesB = rig.calls.promptAsync.find((c) => c.text === '另一线程')?.sessionId;
  check('ses-3', '新线程建新 session（不串流）', sesB !== undefined && sesB !== sesA[0], `A=${sesA[0]} B=${sesB}`);
  check('ses-4', 'session 映射落库（threads.opencode_session 持久化）',
    rig.store.getThreadSession(rig.thread.id) === sesA[0] && rig.store.getThreadSession(th2.id) === sesB,
    `A=${rig.store.getThreadSession(rig.thread.id)} B=${rig.store.getThreadSession(th2.id)}`);
  check('ses-5', '三轮均正常收敛 completed',
    [t1, t2, t3].every((t) => rig.store.getTurn(t.turnId).status === 'completed'),
    [t1, t2, t3].map((t) => rig.store.getTurn(t.turnId).status).join(','));
} catch (err) {
  check('case', '探针执行完整', false, String(err).slice(0, 300));
} finally {
  rig.done();
}
process.exit(finish('probe-regress-session-reuse'));
