#!/usr/bin/env node
/**
 * probe-regress-steer-queue - steer 队列 idle 补发 + settle 竞态接线（防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15 评审 #3「steer 假成功」/#6「settle 竞态」）：
 *   - steer = delegate 侧队列，内核忙时入队，session idle 时 runtime 主动补发
 *   - sidecar 惰性启动窗口的 steer 进 warmup 缓冲（steerBuffer）
 *   - resolvers 在 prompt_async 之前接线（终态事件先到也能 settle）
 * 进程内：真 OpenCodeDelegate + 假内核客户端。
 * （关联未修缺陷：BH-05 补发失败静默、BH-06 补发不带 tools、BH-22 孤儿缓冲——各有 bug 探针。）
 */
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

// ---- A: busy steer queues, idle drains it, turn converges after the steer exchange ----
{
  const rig = await makeRig();
  try {
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'main' });
    await sleep(150);
    rig.turns.steerTurn(rig.thread.id, started.turnId, { text: 'steer-content-1' });
    await sleep(60);
    // initial exchange ends -> idle must fire the queued steer
    rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
    await sleep(120);
    const midCalls = rig.calls.promptAsync.map((c) => c.text);
    check('q-1', '初始交换 idle 后补发队列中的 steer（不搁浅）',
      midCalls.includes('steer-content-1'), `calls=${JSON.stringify(midCalls)}`);
    // turn must NOT converge while the steer exchange is owed
    const midStatus = rig.store.getTurn(started.turnId).status;
    check('q-2', 'steer 交换未完成前 turn 不收敛', midStatus === 'running', `status=${midStatus}`);
    // steer exchange completes -> second idle settles the turn
    rig.pushEvent('message.updated', { info: { id: 'm2', role: 'assistant', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
    await sleep(250);
    const row = rig.store.getTurn(started.turnId);
    const steered = rig.events().filter((e) => e.kind === 'turn_steered').length;
    check('q-3', 'steer 交换完成后 turn completed（含 turn_steered 事件广播）',
      row.status === 'completed' && steered === 1, `status=${row.status} steered=${steered}`);
  } finally {
    rig.done();
  }
}

// ---- B: warmup-buffered steer joins the queue when execute() starts ----
{
  const rig = await makeRig();
  try {
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'main2' });
    await sleep(150);
    // simulate the execute-finally->finishTurn gap by steering a turn whose live
    // entry is gone: goes to steerBuffer... (that's BH-22 territory). Here instead
    // assert the happy path: steer WHILE live but busy == queued (already A).
    // Warmup buffering: steer a turn not yet in live -> buffered -> execute() picks it up.
    // To reach that path deterministically we drive the delegate directly:
    const turnRow = { id: 'turn_warm_buffer', thread_id: rig.thread.id };
    await rig.delegate.steer(turnRow, { text: 'warmup-steer' });
    check('buf-1', '无 live 条目的 steer 进 warmup 缓冲（steerBuffer）',
      rig.delegate.steerBuffer.get('turn_warm_buffer')?.[0] === 'warmup-steer', `buffer=${JSON.stringify([...rig.delegate.steerBuffer.entries()])}`);
    // execute() for that turn flushes buffer into the queue
    const input2 = {
      threadId: rig.thread.id, turnId: 'turn_warm_buffer', prompt: 'p2',
      emit: () => {}, createItem: () => {}, signal: new AbortController().signal,
    };
    const execP = rig.delegate.execute(input2);
    await sleep(150);
    const queuedLive = rig.delegate.live.get('turn_warm_buffer');
    check('buf-2', 'execute() 启动时把 warmup 缓冲并入 steerQueue',
      queuedLive?.steerQueue.includes('warmup-steer') === true, `queue=${JSON.stringify(queuedLive?.steerQueue)}`);
    rig.pushEvent('message.updated', { info: { id: 'm3', role: 'assistant', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
    await sleep(200);
    const fired = rig.calls.promptAsync.some((c) => c.text === 'warmup-steer');
    check('buf-3', '缓冲的 steer 在首个 idle 被补发到内核', fired, `calls=${JSON.stringify(rig.calls.promptAsync.map((c) => c.text))}`);
    // settle the buffered-steer turn (its exchange: idle already consumed by queue fire -> second idle)
    rig.pushEvent('message.updated', { info: { id: 'm4', role: 'assistant', finish: 'stop' } });
    rig.pushEvent('session.idle', {});
    const settledOk = await Promise.race([execP.then(() => true).catch(() => true), sleep(2000).then(() => false)]);
    check('buf-4', '带缓冲 steer 的 execute 在 2s 内 resolve（无悬挂 promise）', settledOk, `settled=${settledOk}`);
  } finally {
    rig.done();
  }
}

// ---- C: settle-race wiring - terminal event lands while prompt_async is still in flight ----
{
  const rig = await makeRig();
  try {
    // the fake kernel fires session.idle BEFORE the prompt_async HTTP call resolves
    rig.setPromptBehavior(async () => {
      rig.pushEvent('message.updated', { info: { id: 'mx', role: 'assistant', finish: 'stop' } });
      rig.pushEvent('session.idle', {});
      await sleep(80); // terminal event already in; prompt call still in flight
    });
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'race' });
    await sleep(400);
    const row = rig.store.getTurn(started.turnId);
    check('race-1', '终态事件先于 prompt_async 返回到达：turn 仍正确收敛 completed',
      row.status === 'completed', `status=${row.status}`);
  } finally {
    rig.done();
  }
}
process.exit(finish('probe-regress-steer-queue'));
