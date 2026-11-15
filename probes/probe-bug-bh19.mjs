#!/usr/bin/env node
/**
 * probe-bug-bh19 — 回归守卫（原复现探针已翻转；台账 BH-19，低）。
 *
 * 原缺陷：SSE 慢消费者无背压 —— writeSseEvent 忽略 res.write() 返回值，零消费
 * 连接（壳代理 15s 首包超时+重连场景下的死连接）让写入帧无界滞留
 * （03 路实测 ~1MB 载荷 → +13MB RSS）。runtime/src/server/sse.ts:10-12。
 * 修复（FIX-18）：write() 返回 false（缓冲高过 highWaterMark）即武装一个
 * 5s 无消化宽限计时；后续任一次 write() 成功（缓冲回落）即解除；计时到点
 * 仍滞留（socket.writableLength>0）则销毁该连接。帧全部持久化于事件账本，
 * 壳代理重连以 Last-Event-ID 重放，断开不丢语义。单次 false 不判死——正常
 * 消费者的大 replay 批也会瞬时 false（误杀会打断正常订阅，probe-sse 守卫）。
 *
 * 测量口径说明（翻转时校准）：一次性 burst 的数据大多被 loopback kernel
 * 缓冲吸收（Windows autotune 到 MB 级，Node 层 writableLength=0、write 恒
 * true），堆积有界于 burst 量，无需也不应断开；RSS 差值又混入 eventsSince
 * 重放的合法瞬时分配峰值（数千事件对象，页不还 OS）。故本守卫构造**真滞留**
 * 现场（持续风暴压满 kernel 缓冲、Node 写队列开始滞留），以行为断言为准：
 *   (a) 真滞留 + 5s 无消化 → 连接被销毁（服务端 socket destroyed 且写队列
 *       归零；修复前连接保持打开、帧持续滞留无界堆积）；
 *   (b) 销毁后该连接零写入（后续帧短路，堆积不再增长）；
 *   (c) 断开后 V8 heapUsed 回基线带（滞留帧字符串无引用残留）。
 * 建议 `node --expose-gc` 运行（无 gc 时 (c) 阈值放宽）。
 */
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const gc = global.gc ? () => global.gc() : () => {};
const hasGc = Boolean(global.gc);
const HEAP_BAND = hasGc ? 6 : 12; // MB — allowed heapUsed slack after the drop
const GRACE_MS = 5_000; // must mirror NO_DRAIN_GRACE_MS in runtime/src/server/sse.ts

// Windows-safe dist import helper
const { pathToFileURL, fileURLToPath } = await import('node:url');
const REPO = fileURLToPath(new URL('../', import.meta.url));
const mod = (p) => import(pathToFileURL(join(REPO, 'runtime', 'dist', p)).href);

const { openStore } = await mod('store/db.js');
const { EventBus } = await mod('server/events.js');
const { TurnManager } = await mod('delegate/turn-manager.js');
const { createHttpServer } = await mod('server/http-server.js');

const dir = mkdtempSync(join(tmpdir(), 'juscite-bh19-'));
const store = openStore(dir);
const bus = new EventBus(store);
class NopDelegate { async execute() { await new Promise(() => {}); } async abort() {} }
const turns = new TurnManager(store, bus, new NopDelegate());
const thread = store.createThread({ id: 'th19', title: 't', status: 'idle', mode: 'agent' });
const server = createHttpServer({
  config: { host: '127.0.0.1', port: 0, dataDir: dir, insecure: true, token: '', startedAt: new Date() },
  servedModel: 'probe', store, bus, turns,
});
// the server-side socket of the SSE connection + how often it gets written to
let srvSock = null;
let srvWrites = 0;
const origWrite = net.Socket.prototype.write;
net.Socket.prototype.write = function (...args) {
  if (this === srvSock) srvWrites += 1;
  return origWrite.apply(this, args);
};
server.on('connection', (s) => { srvSock = s; });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
console.log(`in-process server on ${port} (gc=${hasGc ? 'on' : 'off'}, heapBand=+${HEAP_BAND}MB, grace=${GRACE_MS}ms)`);

try {
  const payload = 'y'.repeat(300);
  const heap = () => { gc(); return Math.round(process.memoryUsage().heapUsed / 1e6); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // zero-consumer subscriber: raw socket, request sent, never read
  const dead = await new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(`GET /v1/threads/th19/events?since_seq=0 HTTP/1.1\r\nHost: t\r\naccept: */*\r\n\r\n`);
      resolve(sock);
    });
  });
  await wait(150); // let the server establish the subscription

  const heapBase = heap(); // storm-free baseline for check (c)

  // sustained storm ACROSS the grace window: the loopback kernel buffer
  // absorbs the first ~MB harmlessly (bounded burst cost - a one-shot burst
  // may strand briefly and then drain into the kernel, which releases process
  // memory and must NOT trip the drop). The unbounded-growth regime BH-19 is
  // about is a subscriber that keeps stranding: keep the write pressure on
  // until the fix drops the connection (or the caps trip - which is failure)
  let emitted = 0;
  const stormStart = Date.now();
  while (!srvSock?.destroyed && emitted < 200_000 && Date.now() - stormStart < 45_000) {
    for (let i = 0; i < 2_000; i++) bus.emit('th19', 'item_updated', { item: { id: `e${emitted + i}`, text: payload } });
    emitted += 2_000;
    await wait(20); // yield so the grace timer can fire
    if (emitted % 40_000 === 0) {
      console.log(`storm emitted=${emitted} (~${Math.round((emitted * 0.45) / 1000)}MB) srvWlen=${srvSock?.writableLength ?? 0} destroyed=${srvSock?.destroyed} t=${Math.round((Date.now() - stormStart) / 1000)}s`);
    }
  }
  console.log(`storm done: emitted=${emitted} destroyed=${srvSock?.destroyed} t=${Math.round((Date.now() - stormStart) / 1000)}s`);
  await wait(300); // let teardown bookkeeping land

  // (a) the dead subscriber's connection was dropped for backpressure -
  // server-side socket destroyed with an empty Node write queue
  check('bh19-drop', '真滞留+宽限窗口无消化 → 连接销毁（socket destroyed 且写队列归零）',
    Boolean(srvSock?.destroyed) && (srvSock?.writableLength ?? -1) === 0,
    `destroyed=${srvSock?.destroyed} writableLength=${srvSock?.writableLength}`);

  // (c) heap: stranded frame strings are not referenced anymore - only
  // meaningful with --expose-gc (without forced collection the storm's
  // transient allocations are still pending a natural GC and pollute the read)
  if (hasGc) {
    const heapGrowth = heap() - heapBase;
    check('bh19-heap', `销毁后 heapUsed 增量回基线带（≤${HEAP_BAND}MB，滞留帧无引用残留）`,
      heapGrowth <= HEAP_BAND, `heapUsed +${heapGrowth}MB`);
  } else {
    console.log('SKIP [bh19-heap]: 无 --expose-gc，heapUsed 读数受未回收的瞬时分配污染（行为断言 a/b 已覆盖守卫）');
  }

  // (b) post-drop writes are short-circuited: another burst must not raise the
  // socket write count at all (pre-fix: every frame kept flowing into the corpse)
  const writesBefore = srvWrites;
  for (let i = 0; i < 1_000; i++) bus.emit('th19', 'item_updated', { item: { id: `p${i}`, text: payload } });
  await wait(300);
  check('bh19-shortcircuit', `销毁后该连接零写入（短路生效，堆积不再增长）`,
    srvWrites === writesBefore, `srvWrites ${writesBefore} -> ${srvWrites} (post-drop +${srvWrites - writesBefore})`);

  dead.destroy();
  await wait(250);

  const st = finish('probe-bug-bh19');
  console.log(st === 0
    ? 'PASS [BH-19 回归守卫]: SSE 背压生效 —— 滞留连接被宽限销毁，销毁后零写入，堆无残留'
    : 'FAIL [BH-19 回归守卫]: 背压销毁/短路/堆回收断言未过 —— 缺陷可能回归');
  process.exit(st === 0 ? 0 : 2);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exit(1);
} finally {
  net.Socket.prototype.write = origWrite;
  try { server.close(); } catch { /* best effort */ }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* disposable */ }
}
