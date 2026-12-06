#!/usr/bin/env node
/**
 * probe-60-attachment-hardcap-converge — PIT #60（RV-13）票面验收：附件解析
 * 阶段并入回合硬上限/终止信号通道，取消后不再进入 delegate.execute。
 *
 * 票面判定（复现锚，hardcap=40ms 合成夹具）：
 *   ①附件 resolver 挂起时硬上限触发 → 修复前 100ms 后 status=running、
 *     terminalEvents=0（回合滞留 running 绕过硬上限）；
 *   ②释放附件等待后才 aborted 且 executeCalls 从 0 变 1（取消后仍进入
 *     delegate.execute）；
 *   ③处置=附件解析与同一终止通道（tripGuard.guardFailure + signal abort）
 *     一起收敛；解析失败仍走 BH-21 具名错误收敛（不变）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 TurnManager 直驱
 * （Store/Bus/Delegate 为合成夹具，附件 resolver=可控延迟 Promise；
 * JUSCITE_TURN_HARD_CAP_MS=40 模块加载前置入；全程合成材料零外网）。
 *
 * 运行：node probes/probe-60-attachment-hardcap-converge.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RUNTIME = join(REPO_ROOT, 'runtime');
const RT_TSC = join(RUNTIME, 'node_modules', 'typescript', 'bin', 'tsc');
const RT_BUILD = join(RUNTIME, `.probe-dist-60-${process.pid}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
if (!existsSync(RT_TSC)) { console.error('FAIL: runtime typescript missing'); process.exit(1); }
const build = spawnSync(process.execPath, [RT_TSC, '-p', join(RUNTIME, 'tsconfig.json'), '--outDir', RT_BUILD], {
  cwd: RUNTIME, encoding: 'utf8', timeout: 300_000
});
if (!check('build/fresh', 'HEAD runtime 临时 tsc 构建成功（exit 0）', build.status === 0, build.stderr?.slice(0, 600))) {
  try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-60-attachment-hardcap-converge'));
}
process.on('exit', () => { try { rmSync(RT_BUILD, { recursive: true, force: true }); } catch {} });

// ---------------------------------------------------------------------------
// 2) 真编译产物 TurnManager + 合成夹具（hardcap=40ms 模块加载前置入）
// ---------------------------------------------------------------------------
process.env.JUSCITE_TURN_HARD_CAP_MS = '40'; // 票面锚：硬上限 40ms（模块级 const 读取）
const { TurnManager } = await import(pathToFileURL(join(RT_BUILD, 'delegate', 'turn-manager.js')).href);
const { EMPTY_TURN_ATTACHMENTS } = await import(pathToFileURL(join(RT_BUILD, 'attachments', 'attachment-turn.js')).href);

function makeFixtures({ hangRelease }) {
  // 合成 Store：TurnManager 全调用面（getThread/runningTurnOfThread/createTurn/
  // createItem/updateItem/listItemsOfThread/listItemsOfTurn/updateTurn/getTurn/
  // deleteTurnItemsExcept）
  const threads = new Map([['th_60', { id: 'th_60', mode: 'agent', workspace: '/synth/ws-60', model: 'synth-model' }]]);
  const turns = new Map();
  const items = new Map();
  const store = {
    getThread: (id) => threads.get(id),
    runningTurnOfThread: () => undefined,
    pendingTurnsOfThread: () => [],
    listTurnsOfThread: (threadId) => [...turns.values()].filter((turn) => turn.thread_id === threadId),
    createTurn: (row) => { turns.set(row.id, { ...row }); return turns.get(row.id); },
    updateTurn: (id, patch) => { turns.set(id, { ...turns.get(id), ...patch }); return turns.get(id); },
    getTurn: (id) => turns.get(id),
    createItem: (item) => { items.set(item.id, { ...item }); return items.get(item.id); },
    updateItem: (id, patch) => { if (items.has(id)) items.set(id, { ...items.get(id), ...patch }); return items.get(id); },
    listItemsOfThread: () => [...items.values()],
    listItemsOfTurn: (turnId) => [...items.values()].filter((i) => i.turnId === turnId),
    deleteTurnItemsExcept: () => {},
  };
  const events = [];
  const bus = {
    emit: (threadId, kind, fields, meta) => { events.push({ kind, fields, meta }); return true; },
  };
  const calls = { execute: 0, abort: 0, lastInput: undefined };
  const delegate = {
    name: 'synthetic-60',
    execute: async (input) => { calls.execute += 1; calls.lastInput = input; await sleep(15); },
    abort: async () => { calls.abort += 1; },
  };
  // 附件 resolver：挂起直到测试释放（票面「附件 resolver 返回可控延迟 Promise」）
  let releaseResolver = () => {};
  const gate = new Promise((resolve) => { releaseResolver = () => resolve({ ...EMPTY_TURN_ATTACHMENTS, ids: ['att_synth_1'] }); });
  const attachments = async (input) => {
    if (hangRelease) {
      const p = await gate;
      return p;
    }
    return { ...EMPTY_TURN_ATTACHMENTS, ids: input.attachmentIds };
  };
  return { store, bus, delegate, calls, events, turns, items, attachments, releaseResolver, gate };
}

// ---------------------------------------------------------------------------
// 3) 场景 A：附件挂起 + 硬上限 40ms 触发（票面①②锚）
// ---------------------------------------------------------------------------
console.log('== 3) scenario A: hanging attachment vs 40ms hardcap ==');
{
  const fx = makeFixtures({ hangRelease: true });
  const tm = new TurnManager(fx.store, fx.bus, fx.delegate, 'auto', undefined, fx.attachments, undefined);
  const { turnId } = tm.startTurn('th_60', { prompt: 'synthetic prompt', attachmentIds: ['att_synth_1'] });
  await sleep(100); // 票面锚：等待 100ms 读状态（hardcap=40ms 早已触发）
  const row = fx.store.getTurn(turnId);
  const terminalEvents = fx.events.filter((e) => ['turn_aborted', 'turn_failed', 'turn_completed'].includes(e.kind));
  const errorEvents = fx.events.filter((e) => e.kind === 'error');
  check('A1/hardcap-converges', '①硬上限在附件阶段触发即收敛：100ms 时 turn=aborted（修复前=running 滞留）', row?.status === 'aborted', `status=${row?.status}`);
  check('A2/terminal-event', '①终态事件已发（修复前=0）', terminalEvents.length === 1, `kinds=[${terminalEvents.map((e) => e.kind).join(',')}]`);
  check('A3/hardcap-error-named', 'hardcap 具名 error 事件（hard cap 字样）', errorEvents.some((e) => String(e.fields?.message ?? '').includes('hard cap')), String(errorEvents[0]?.fields?.message).slice(0, 80));
  check('A4/execute-not-entered', '②硬上限收敛后不进入 delegate.execute（修复前=释放后 0→1）', fx.calls.execute === 0, `executeCalls=${fx.calls.execute}`);
  check('A5/abort-besteffort', 'trip 面最佳努力 abort 已叫（delegate.abort）', fx.calls.abort >= 1, `abortCalls=${fx.calls.abort}`);
  fx.releaseResolver(); // 释放挂起的 resolver，孤儿 promise 落定，进程可退
  await sleep(30);
  const rowAfter = fx.store.getTurn(turnId);
  check('A6/stays-aborted', '释放附件后终态不被翻盘（aborted 保持 + execute 仍 0）', rowAfter?.status === 'aborted' && fx.calls.execute === 0, `status=${rowAfter?.status} executeCalls=${fx.calls.execute}`);
}

// ---------------------------------------------------------------------------
// 4) 场景 B：用户中断落在附件阶段（signal 通道）
// ---------------------------------------------------------------------------
console.log('== 4) scenario B: user interrupt during attachment phase ==');
{
  const fx = makeFixtures({ hangRelease: true });
  const tm = new TurnManager(fx.store, fx.bus, fx.delegate, 'auto', undefined, fx.attachments, undefined);
  const { turnId } = tm.startTurn('th_60', { prompt: 'synthetic prompt', attachmentIds: ['att_synth_1'] });
  await sleep(10);
  tm.interruptTurn('th_60', turnId);
  await sleep(30);
  const row = fx.store.getTurn(turnId);
  check('B1/execute-not-entered', '取消后不进入 delegate.execute（票面②）', fx.calls.execute === 0, `executeCalls=${fx.calls.execute}`);
  check('B2/row-terminal', '中断路径回合行终态 aborted', row?.status === 'aborted', `status=${row?.status}`);
  check('B3/aborted-event', 'turn_aborted 事件恰一枚', fx.events.filter((e) => e.kind === 'turn_aborted').length === 1);
  fx.releaseResolver();
  await sleep(30);
  const rowAfter = fx.store.getTurn(turnId);
  check('B4/no-resurrect', '释放附件后不复活、不进入 execute', rowAfter?.status === 'aborted' && fx.calls.execute === 0, `status=${rowAfter?.status} executeCalls=${fx.calls.execute}`);
}

// ---------------------------------------------------------------------------
// 5) 场景 C/D：正常路径回归（解析成功→execute 携附件；解析失败→BH-21 具名收敛）
// ---------------------------------------------------------------------------
console.log('== 5) scenarios C/D: happy path + BH-21 named failure (regressions) ==');
{
  const fx = makeFixtures({ hangRelease: false });
  const tm = new TurnManager(fx.store, fx.bus, fx.delegate, 'auto', undefined, fx.attachments, undefined);
  const { turnId } = tm.startTurn('th_60', { prompt: 'synthetic prompt', attachmentIds: ['att_synth_1'] });
  await sleep(80);
  const row = fx.store.getTurn(turnId);
  check('C1/completed', '回归：解析即时成功→回合 completed', row?.status === 'completed', `status=${row?.status}`);
  check('C2/execute-with-attachments', '回归：execute 收到解析产物（ids 原样透传）', fx.calls.execute === 1 && fx.calls.lastInput?.attachments?.ids?.[0] === 'att_synth_1', `attachments=${JSON.stringify(fx.calls.lastInput?.attachments?.ids)}`);
}
{
  const fx = makeFixtures({ hangRelease: false });
  const failing = async () => { throw new Error('SYNTHETIC resolution failure (BH-21 named)'); };
  const tm = new TurnManager(fx.store, fx.bus, fx.delegate, 'auto', undefined, failing, undefined);
  const { turnId } = tm.startTurn('th_60', { prompt: 'synthetic prompt', attachmentIds: ['att_synth_1'] });
  await sleep(80);
  const row = fx.store.getTurn(turnId);
  const errEv = fx.events.find((e) => e.kind === 'error');
  check('D1/failed-named', '回归：解析失败仍 BH-21 具名收敛（turn failed + 具名 error 事件）', row?.status === 'failed' && String(errEv?.fields?.message).includes('SYNTHETIC resolution failure'), `status=${row?.status} err=${String(errEv?.fields?.message).slice(0, 60)}`);
  check('D2/execute-not-entered', '解析失败不进入 delegate.execute（原语义）', fx.calls.execute === 0, `executeCalls=${fx.calls.execute}`);
}

// ---------------------------------------------------------------------------
// 6) 源码面钉
// ---------------------------------------------------------------------------
const src = read(join(RUNTIME, 'src', 'delegate', 'turn-manager.ts'));
check('W1/pin', 'W 钉：附件解析 race 三通道源码面（tripGuard.guardFailure + abortFailure + #60 注记）', src.includes('#60（RV-13）') && /Promise\.race\(\[\s*\n\s*this\.attachments/.test(src), '源码含 #60 注记与三路 race');

process.exit(finish('probe-60-attachment-hardcap-converge'));
