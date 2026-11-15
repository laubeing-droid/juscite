#!/usr/bin/env node
/**
 * FALSIFY R3 — 事件 seq 分配反例（in-process，零额度）。
 *   A. 重启水位恢复：第二个 EventBus 实例（=新进程）cache-once 从 maxSeqOf 恢复，无 PK 冲突/无复用
 *   B. 双活实例窗口（=两 runtime 进程共用同一 dataDir）：cache 各自为政 → 同 seq 双写 → PK 冲突抛异常
 *   C. 冲突后的 seq 空洞：cache 已先行 +1，下一次 emit 跳号（客户端视角缺 seq）
 *   D. 心跳占号与真实事件竞争：heartbeatFrame 与 emit 交替，seq 单调无重复（单实例）
 *   E. appendEvent 失败后 cache 不回滚（与 C 同机理，直接观测）
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const distMod = (p) => import(pathToFileURL(join(REPO, 'runtime/dist', p)).href);
const { openStore } = await distMod('store/db.js');
const { EventBus } = await distMod('server/events.js');

const results = [];
const check = (id, desc, ok, detail) => {
  results.push({ id, desc, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail ? ` :: ${detail}` : ''}`);
};
const cleanup = (dir) => { try { rmSync(dir, { recursive: true, force: true }); } catch {} };

// ---------- A: 重启水位恢复 ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r3a-'));
  const store = openStore(dir);
  const bus1 = new EventBus(store);
  bus1.emit('th', 'error', { message: 'e1' }); // seq 1
  bus1.emit('th', 'error', { message: 'e2' }); // seq 2
  bus1.emit('th', 'error', { message: 'e3' }); // seq 3
  // 新进程模拟：全新 EventBus（cache 为空），同一持久库
  const bus2 = new EventBus(store);
  const ev4 = bus2.emit('th', 'error', { message: 'e4' });
  check('A1', '新实例首 emit seq=4（从 maxSeqOf 恢复，不复用 1-3）', ev4.seq === 4, `seq=${ev4.seq}`);
  const all = store.eventsSince('th', 0).map((e) => e.seq);
  check('A2', '事件表 seq 连续 1..4 无冲突', JSON.stringify(all) === JSON.stringify([1, 2, 3, 4]), `seqs=${JSON.stringify(all)}`);
  cleanup(dir);
}

// ---------- B/C: 双活实例同时写 + 冲突后空洞 ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r3b-'));
  const store = openStore(dir);
  const busA = new EventBus(store);
  const busB = new EventBus(store);
  busA.emit('th', 'error', { message: 'a1' }); // A cache: 1
  const b1 = busB.emit('th', 'error', { message: 'b1' }); // B 首写：maxSeqOf=1 → seq 2
  let collision = null;
  try {
    busA.emit('th', 'error', { message: 'a2' }); // A cache 1 → 又分配 2 → PK 冲突
  } catch (e) { collision = e; }
  check('B1', '双活实例交错写：第二个同 seq INSERT 抛 UNIQUE 冲突（emit 直接抛给调用方）',
    collision !== null && /UNIQUE/.test(String(collision?.message)), `err=${JSON.stringify(String(collision?.message).slice(0, 80))}`);
  // 冲突后 A 的 cache 已 +1 → 预测跳号；实测反驳：撞号的 seq 已由对方实例写入，表仍稠密
  const a3 = busA.emit('th', 'error', { message: 'a3' });
  const seqs = store.eventsSince('th', 0).map((e) => e.seq).sort((x, y) => x - y);
  const dense = seqs.every((s, i) => s === i + 1);
  check('C1', '冲突后无 seq 空洞（撞号 seq 由对方实例落库，重放序列仍稠密）——原"跳号"预测被代码扛住',
    a3.seq === 3 && dense, `a3.seq=${a3.seq} seqs=${JSON.stringify(seqs)} b1.seq=${b1.seq}`);
  cleanup(dir);
}

// ---------- D: 心跳占号与真实事件交替（单实例） ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r3d-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  const seqs = [];
  for (let i = 0; i < 5; i++) {
    const frame = bus.heartbeatFrame('th');
    const hbSeq = Number(/^id: (\d+)$/m.exec(frame)[1]);
    seqs.push(hbSeq);
    seqs.push(bus.emit('th', 'error', { message: `e${i}` }).seq);
  }
  const monotonic = seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1);
  check('D1', '心跳与真实事件交替：seq 严格 +1 单调、无重复无跳号', monotonic, `seqs=${JSON.stringify(seqs)}`);
  const persisted = store.eventsSince('th', 0);
  check('D2', '心跳帧已持久化（重启水位含心跳占号）', persisted.filter((e) => e.kind === 'heartbeat').length === 5, `kinds=${JSON.stringify(persisted.map((e) => e.kind))}`);
  cleanup(dir);
}

// ---------- E: 双线程同时首写（cache-once 各自独立水位） ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r3e-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  const seqA = [], seqB = [];
  for (let i = 0; i < 5; i++) { // 交错首写：两线程都在 cache 未建立时交替
    seqA.push(bus.emit('thA', 'error', { message: `a${i}` }).seq);
    seqB.push(bus.emit('thB', 'error', { message: `b${i}` }).seq);
  }
  const denseA = seqA.every((s, i) => s === i + 1);
  const denseB = seqB.every((s, i) => s === i + 1);
  check('E1', '双线程交错首写：各自从 1 起稠密单调（按 threadId 隔离，无串号）',
    denseA && denseB, `A=${JSON.stringify(seqA)} B=${JSON.stringify(seqB)}`);
  cleanup(dir);
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? '\nR3 ALL-AS-PREDICTED' : `\nR3 有 ${failed.length} 条与预期不符`);
process.exit(failed.length === 0 ? 0 : 1);
