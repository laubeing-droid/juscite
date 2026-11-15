#!/usr/bin/env node
/**
 * probe-regress-session-reuse - 多轮上下文 session 复用（A1；防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15 评审 #5）：
 *   thread→opencode session 复用（threads.opencode_session 列 + Store.get/setThreadSession），
 *   同线程第二轮复用同一 session（上下文连续），新线程建新 session。
 */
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
