#!/usr/bin/env node
/**
 * probe-regress-guardrails - §11 护栏 trip 路径 + startTurn 中途失败兜底（防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15「僵尸 running turn」+ 评审 #1/#4）：
 *   - hardcap（JUSCITE_TURN_HARD_CAP_MS 可调）→ aborted + 具名 error 事件 + 线程解锁
 *   - 万条事件熔断（EVENT_CAP=10000）→ failed + "event storm breaker" error 事件
 *   - startTurn 在 createTurn 之后抛错 → finishTurn(failed) 再抛，不留僵尸 running 行
 *   - interrupt 后 delegate 迟到 resolve → finishTurn 幂等挡住 turn_completed（单终态）
 * silence 档（150s 固定值）不在此处：JUSCITE_TURN_SILENCE_MS 不可调，
 * 由 probe-stress-longsession 以真值实测（~150-156s 触发），见 defect-probe-map。
 * [B2 §11 盘点批次更新] SILENCE_MS 自该批起带 env 旋钮（JUSCITE_TURN_SILENCE_MS，
 * 默认 150s 不变）——缩短档触发实测在 probes/probe-b2-guardrails11.mjs S3；
 * 真值档仍由 probe-stress-longsession 实测（B1 trip=150,810ms 复验在案）。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeRig, sleep, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();

// child dispatch FIRST: the --hardcap-child run must not execute the other legs
// (its env pins JUSCITE_TURN_HARD_CAP_MS=150 for every makeRig import)
if (process.argv.includes('--hardcap-child')) {
  const rig = await makeRig(); // env already set before this import
  const started = rig.turns.startTurn(rig.thread.id, { prompt: 'hang' });
  const t0 = Date.now();
  while (Date.now() - t0 < 5000 && rig.store.getTurn(started.turnId).status === 'running') await sleep(50);
  const row = rig.store.getTurn(started.turnId);
  const errEv = rig.events().find((e) => e.kind === 'error');
  const unlocked = rig.store.runningTurnOfThread(rig.thread.id) === undefined;
  const ok = row.status === 'aborted' && errEv && /hard cap/.test(String(errEv.message)) && unlocked;
  console.log(`HARDCAP-CHILD: status=${row.status} error=${JSON.stringify(errEv?.message)} unlocked=${unlocked} elapsed=${Date.now() - t0}ms`);
  rig.done();
  process.exit(ok ? 0 : 1);
}

// ---- A: startTurn mid-failure fallback (no zombie running row) ----
{
  const rig = await makeRig();
  try {
    const orig = rig.store.createItem;
    rig.store.createItem = () => { throw new Error('persist exploded mid-startTurn'); };
    let threw = null;
    try { rig.turns.startTurn(rig.thread.id, { prompt: 'x' }); } catch (e) { threw = e; }
    const running = rig.store.runningTurnOfThread(rig.thread.id);
    const rows = rig.store.listRunningTurns();
    check('z-1', 'startTurn 中途抛错：异常上抛 + turn 行收敛 failed（不留僵尸）',
      threw !== null && running === undefined && rows.length === 0,
      `threw=${Boolean(threw)} running=${JSON.stringify(running?.status)} zombies=${rows.length}`);
    rig.store.createItem = orig;
  } finally {
    rig.done();
  }
}

// ---- B: interrupt then late delegate resolve -> exactly one terminal event ----
{
  const rig = await makeRig();
  try {
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'race' });
    await sleep(150);
    rig.turns.interruptTurn(rig.thread.id, started.turnId, false);
    rig.pushEvent('message.updated', { info: { id: 'm1', role: 'assistant', finish: 'stop' } }); // late completion
    rig.pushEvent('session.idle', {});
    await sleep(250);
    const terminals = rig.events().filter((e) => ['turn_completed', 'turn_failed', 'turn_aborted'].includes(e.kind));
    check('z-2', 'interrupt 后迟到完成：终态事件仅 turn_aborted 一个（无二次翻转）',
      terminals.length === 1 && terminals[0].kind === 'turn_aborted', `terminals=${JSON.stringify(terminals.map((e) => e.kind))}`);
    check('z-3', '线程解锁（新 turn 可入）', rig.store.runningTurnOfThread(rig.thread.id) === undefined, '');
  } finally {
    rig.done();
  }
}

// ---- C: event storm breaker (async storm, the reachable form) ----
{
  const rig = await makeRig();
  try {
    const started = rig.turns.startTurn(rig.thread.id, { prompt: 'storm' });
    await sleep(100);
    let emitted = 0;
    // drive through the delegate's own emit seam: push raw kernel part frames
    // (each -> one delta). Since FIX-02 the wire delta is an increment
    // (emittedLength diff), so identical text frames emit nothing - each push
    // must GROW the part text to keep producing one delta event per frame.
    for (let i = 0; i < 10050; i++) {
      rig.pushEvent('message.part.updated', { part: { id: 'pS', type: 'text', text: 'x'.repeat(20 * (i + 1)) } });
      emitted += 1;
      if (i % 500 === 0) await sleep(0);
    }
    const t0 = Date.now();
    while (Date.now() - t0 < 30000 && rig.store.getTurn(started.turnId).status === 'running') await sleep(100);
    const row = rig.store.getTurn(started.turnId);
    const errEv = rig.events().find((e) => e.kind === 'error');
    check('g-1', '万条事件熔断真实触发：turn failed + "event storm breaker" error 事件',
      row.status === 'failed' && errEv && /event storm/.test(String(errEv.message)),
      `status=${row.status} error=${JSON.stringify(errEv?.message)} emitted=${emitted} convMs=${Date.now() - t0}`);
  } finally {
    rig.done();
  }
}

// ---- D: hardcap via env in a child process (env is read at turn-manager import) ----
{
  const self = fileURLToPath(import.meta.url);
  const child = spawnSync(process.execPath, [self, '--hardcap-child'], {
    env: { ...process.env, JUSCITE_TURN_HARD_CAP_MS: '150' },
    encoding: 'utf8', timeout: 30000,
  });
  process.stdout.write((child.stdout ?? '') + (child.stderr ?? ''));
  check('g-2', 'hardcap(150ms) 子进程档全部断言通过（aborted+具名 error+解锁）', child.status === 0, `exit=${child.status}`);
}

process.exit(finish('probe-regress-guardrails'));
