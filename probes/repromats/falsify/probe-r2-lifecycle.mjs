#!/usr/bin/env node
/**
 * FALSIFY R2 — turn 生命周期状态翻转反例（in-process，零额度）。
 * 直接 import runtime/dist 模块 + 剧本 delegate，确定性复现每条竞态路径：
 *   A. interrupt 后 delegate 迟到 resolve → finishTurn 幂等是否挡住 turn_completed
 *   B. interrupt(discard) 后迟到 emit/createItem → items 表守卫 vs 事件表守卫
 *   C. turn_failed 后 items 残留 running（tool_call 永不收敛 / item_updated 不落库）
 *   D. eventstorm 熔断真实触发路径（EVENT_CAP=10000 固定，非 env 可调）
 *   D4. 同步风暴反例：execute 同步内爆 >10000 事件 → trip 竞速输给已 settle 的 run → turn_completed
 *   E. hardcap 护栏（JUSCITE_TURN_HARD_CAP_MS 子进程注入——turn-manager 常量 import 时读取）
 * 用法：node probe-r2-lifecycle.mjs [--case-d4|--case-e]
 * 全部用临时目录，exit 0=全部按预期，exit 1=有反例推翻预期。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url)); // probes/repromats/falsify -> repo root
const MODE = process.argv.includes('--case-d4') ? 'd4' : process.argv.includes('--case-e') ? 'e' : 'main';

const distMod = (p) => import(pathToFileURL(join(REPO, 'runtime/dist', p)).href);
const { openStore } = await distMod('store/db.js');
const { EventBus } = await distMod('server/events.js');
const { TurnManager } = await distMod('delegate/turn-manager.js');

const results = [];
const check = (id, desc, ok, detail) => {
  results.push({ id, desc, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail ? ` :: ${detail}` : ''}`);
};

/** 收集事件的剧本 delegate：probe 从外部逐步放行/注入。 */
class ScriptedDelegate {
  constructor() { this.live = new Map(); }
  async execute(input) {
    this.live.set(input.turnId, input);
    await new Promise((resolve) => { this.release = resolve; }); // 由测试步进控制
  }
  async abort() { this.aborted = true; }
}

function fixture() {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r2-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const delegate = new ScriptedDelegate();
  const turns = new TurnManager(store, bus, delegate);
  const thread = store.createThread({ id: `thread_t${Math.random().toString(36).slice(2, 8)}`, title: 't', status: 'idle', mode: 'agent' });
  const seen = [];
  bus.subscribe(thread.id, (ev) => seen.push(ev));
  return { dataDir, store, bus, delegate, turns, thread, seen };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await wait(60); };
const cleanup = (dir) => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* sqlite 连接未关，Windows 留待系统清理 */ } };

// ---------- Case A/B: interrupt 幂等 + discard 迟到写入 ----------
async function caseAB() {
  const f = fixture();
  const started = f.turns.startTurn(f.thread.id, { prompt: 'race' });
  await settle(); // runTurn 已进入 execute 并挂起
  const turnId = started.turnId;
  const input = f.delegate.live.get(turnId);

  // 中途持久化一个 tool_call item（running）
  const toolItem = { id: `item_${turnId}_tool1`, turnId, threadId: f.thread.id, role: 'tool', status: 'running', createdAt: new Date().toISOString(), kind: 'tool_call', toolName: 'pkulaw-search', callId: 'p1', toolKind: 'tool_call', arguments: {} };
  input.createItem(toolItem);
  input.emit('item_created', { item: toolItem }, toolItem.id);

  // interrupt(discard)：标 aborted + 发 turn_aborted + 删 items + abort signal
  f.turns.interruptTurn(f.thread.id, turnId, true);

  // —— 迟到写入：新 part 的 item_created/delta + createItem（signal 已 aborted）——
  const ghost = { id: `item_${turnId}_ghost`, turnId, threadId: f.thread.id, role: 'assistant', status: 'running', createdAt: new Date().toISOString(), kind: 'assistant_text', text: 'late ghost part' };
  input.emit('item_created', { item: ghost }, ghost.id);          // 事件表路径（无守卫）
  input.emit('assistant_text_delta', { item: ghost }, ghost.id);  // SSE 实时路径（无守卫）
  const persistedGhost = input.createItem(ghost);                 // items 表路径（有守卫）

  f.delegate.release(); // delegate 正常 resolve（迟到完成）
  await settle();

  const turnRow = f.store.getTurn(turnId);
  const itemsLeft = f.store.listItemsOfTurn(turnId).map((i) => i.id);
  const eventsKinds = f.seen.map((e) => e.kind);
  const terminal = eventsKinds.filter((k) => k === 'turn_completed' || k === 'turn_failed' || k === 'turn_aborted');
  const ghostInItems = f.store.getItem(ghost.id) !== undefined;

  check('A1', 'interrupt 后 delegate 迟到 resolve：终态事件仅 turn_aborted（无 turn_completed）',
    terminal.length === 1 && terminal[0] === 'turn_aborted', `terminal=${JSON.stringify(terminal)}`);
  check('A2', 'turn 行终态 aborted', turnRow.status === 'aborted', `status=${turnRow.status}`);
  check('B1', 'discard 删除 items 后：createItem 守卫拒绝复活（ghost 不入 items 表）',
    ghostInItems === false && persistedGhost === ghost, `ghost persisted? ${ghostInItems}`);
  check('B2', 'discard 删除 items 后：迟到 item_created/assistant_text_delta 仍写入事件表（复活通道=事件流）',
    f.seen.some((e) => e.kind === 'assistant_text_delta' && e.itemId === ghost.id),
    `ghost item_created seq=${f.seen.find((e) => e.itemId === ghost.id && e.kind === 'item_created')?.seq}, turn_aborted at idx=${f.seen.findIndex((e) => e.kind === 'turn_aborted')}`);
  check('B3', '迟到事件出现在 turn_aborted 之后（时序=已终态后仍发）',
    f.seen.findIndex((e) => e.kind === 'turn_aborted') < f.seen.findIndex((e) => e.itemId === ghost.id && e.kind === 'item_created'),
    `turn_aborted idx=${f.seen.findIndex((e) => e.kind === 'turn_aborted')}, ghost idx=${f.seen.findIndex((e) => e.itemId === ghost.id && e.kind === 'item_created')}`);
  check('B4', 'discard 后 items 表仅剩 user item', JSON.stringify(itemsLeft) === JSON.stringify([`item_${turnId}_user`]), `items=${JSON.stringify(itemsLeft)}`);
  cleanup(f.dataDir);
}

// ---------- Case C: turn_failed 后 items 残留 running / item_updated 不落库 ----------
async function caseC() {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r2c-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  class FailDelegate {
    async execute(input) {
      const toolItem = { id: `item_${input.turnId}_tool3`, turnId: input.turnId, threadId: input.threadId, role: 'tool', status: 'running', createdAt: new Date().toISOString(), kind: 'tool_call', toolName: 'pkulaw-search', callId: 'p3', toolKind: 'tool_call', arguments: {} };
      input.createItem(toolItem);
      input.emit('item_created', { item: toolItem }, toolItem.id);
      toolItem.status = 'completed';
      input.emit('item_updated', { item: toolItem }, toolItem.id);
      await new Promise((r) => setTimeout(r, 30));
      throw new Error('kernel boom'); // turn_failed 路径
    }
    async abort() {}
  }
  const turns = new TurnManager(store, bus, new FailDelegate());
  const thread = store.createThread({ id: 'thread_c', title: 't', status: 'idle', mode: 'agent' });
  const started = turns.startTurn(thread.id, { prompt: 'x' });
  await new Promise((r) => setTimeout(r, 250));
  const turnRow = store.getTurn(started.turnId);
  const items = store.listItemsOfTurn(started.turnId);
  const toolStored = items.find((i) => i.kind === 'tool_call');
  check('C1', 'turn_failed 后终态=failed 且发 turn_failed+error', turnRow.status === 'failed', `status=${turnRow.status}`);
  check('C2', 'tool_call item 落库状态停留在 running（item_updated 不回写 items 表）',
    toolStored?.status === 'running', `stored tool status=${toolStored?.status}`);
  check('C3', '无 approval/user_input 收敛逻辑：failed 后 open items 原样残留（Store 无 updateItem/收敛路径）',
    items.some((i) => i.status === 'running' || i.status === 'pending'),
    `items=${JSON.stringify(items.map((i) => `${i.kind}:${i.status}`))}`);
  console.log(`      GET /turns/:id 将回显: ${JSON.stringify({ status: turnRow.status, items: items.map((i) => ({ kind: i.kind, status: i.status })) })}`);
  cleanup(dataDir);
}

// ---------- Case D: eventstorm 熔断（EVENT_CAP=10000 固定；d4=同步风暴反例） ----------
async function caseD(syncStorm) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r2d-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  let emitted = 0;
  class StormDelegate {
    async execute(input) {
      if (syncStorm) {
        // 同步风暴：execute 在被调用当刻同步跑完（run 已 settle，trip 的 rejection 竞速落败）
        for (let i = 0; i < 10_050 && !input.signal.aborted; i++) {
          input.emit('item_updated', { item: { id: `i${i}`, text: 'x'.repeat(40) } }, `i${i}`);
          emitted += 1;
        }
        return;
      }
      // 异步风暴（贴近真实内核：事件跨宏任务到达）
      for (let i = 0; i < 10_050 && !input.signal.aborted; i++) {
        input.emit('item_updated', { item: { id: `i${i}`, text: 'x'.repeat(40) } }, `i${i}`);
        emitted += 1;
        if (i % 500 === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    async abort() {}
  }
  const turns = new TurnManager(store, bus, new StormDelegate());
  const thread = store.createThread({ id: 'thread_d', title: 't', status: 'idle', mode: 'agent' });
  const started = turns.startTurn(thread.id, { prompt: 'storm' });
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000 && store.getTurn(started.turnId).status === 'running') await wait(100);
  const turnRow = store.getTurn(started.turnId);
  const events = store.eventsSince(thread.id, 0);
  const errEv = events.find((e) => e.kind === 'error');
  if (!syncStorm) {
    check('D1', '异步风暴：10000 事件熔断真实触发 → turn failed（eventstorm→failed 语义）', turnRow.status === 'failed',
      `status=${turnRow.status} emitted=${emitted} duration=${Date.now() - t0}ms`);
    check('D2', '熔断伴随 error 事件（"event storm breaker"）',
      errEv && /event storm/.test(String(errEv.message)), `error=${JSON.stringify(errEv?.message)}`);
    check('D3', '熔断后事件表条数≈10000+', events.length >= 10_000 && events.length <= 10_060, `events=${events.length}`);
  } else {
    check('D4', '同步风暴反例：execute 同步内爆 10001 事件 → trip 竞速落败，turn 仍 completed + 无 error（护栏失效机理）',
      turnRow.status === 'completed' && emitted >= 10_001 && !errEv,
      `status=${turnRow.status} emitted=${emitted} error=${JSON.stringify(errEv?.message)}`);
  }
  cleanup(dataDir);
}

// ---------- Case E: hardcap 护栏（env 仅本子进程生效） ----------
async function caseE() {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r2e-'));
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  class HungDelegate {
    async execute() { await new Promise(() => {}); } // 永不结束、零事件
    async abort() {}
  }
  const turns = new TurnManager(store, bus, new HungDelegate());
  const thread = store.createThread({ id: 'thread_e', title: 't', status: 'idle', mode: 'agent' });
  const started = turns.startTurn(thread.id, { prompt: 'hang' });
  const t0 = Date.now();
  while (Date.now() - t0 < 5_000 && store.getTurn(started.turnId).status === 'running') await wait(50);
  const turnRow = store.getTurn(started.turnId);
  const errEv = store.eventsSince(thread.id, 0).find((e) => e.kind === 'error');
  check('E1', `hardcap（${process.env.JUSCITE_TURN_HARD_CAP_MS}ms）→ turn aborted`, turnRow.status === 'aborted', `status=${turnRow.status} elapsed=${Date.now() - t0}ms`);
  check('E2', 'hardcap 伴随 error 事件（hard cap 文案）', errEv && /hard cap/.test(String(errEv.message)), `error=${JSON.stringify(errEv?.message)}`);
  cleanup(dataDir);
}

if (MODE === 'e') {
  await caseE();
} else if (MODE === 'd4') {
  await caseD(true);
} else {
  await caseAB();
  await caseC();
  await caseD(false);
  await caseD(true); // 同步反例在主进程同样可跑（hardcap 默认 30min，同步循环里定时器无法插队）
  // E 需要独立 env，spawn 子进程
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--case-e'], {
    env: { ...process.env, JUSCITE_TURN_HARD_CAP_MS: '150' }, encoding: 'utf8',
  });
  process.stdout.write(child.stdout ?? '');
  if (child.status !== 0) check('E-spawn', 'case-e 子进程 exit 0', false, `stderr=${String(child.stderr).slice(0, 500)}`);
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? '\nR2 ALL-AS-PREDICTED（无一条推翻预期）' : `\nR2 有 ${failed.length} 条与预期不符`);
process.exit(failed.length === 0 ? 0 : 1);
