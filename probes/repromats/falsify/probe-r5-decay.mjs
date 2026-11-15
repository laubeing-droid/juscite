#!/usr/bin/env node
/**
 * FALSIFY R5 — 长会话衰减（in-process，零额度）。
 *   A. 事件表膨胀重放成本：100/500/1000 条事件的重放耗时 + 字节数趋势（10k 熔断为上限）
 *   B. SSE 慢消费者：订阅者不读（零消费 socket），服务端持续 emit —— res.write 返回值被忽略、
 *      无背压处理 → 服务端内存随事件数线性堆积（heapUsed/external 实测）
 *   C. partID Map 累积：LiveTurn 三 Map 随 execute() finally 释放（正常/护栏收敛路径），
 *      唯一泄漏面=永不 settle 的 delegate（hardcap 兜底后也会释放）——代码层推演，无泄漏路径
 * 运行：node --expose-gc probes/repromats/falsify/probe-r5-decay.mjs（无 gc 也可跑，数字略噪）
 */
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const distMod = (p) => import(pathToFileURL(join(REPO, 'runtime/dist', p)).href);
const { openStore } = await distMod('store/db.js');
const { EventBus } = await distMod('server/events.js');
const { TurnManager } = await distMod('delegate/turn-manager.js');
const { createHttpServer } = await distMod('server/http-server.js');

const results = [];
const check = (id, desc, ok, detail) => { results.push({ id, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail ? ` :: ${detail}` : ''}`); };
const cleanup = (dir) => { try { rmSync(dir, { recursive: true, force: true }); } catch {} };
const gc = global.gc ? () => global.gc() : () => {};

// ---------- A: 事件表膨胀重放成本 ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r5a-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  const payload = 'x'.repeat(200);
  const rounds = [100, 500, 1000];
  const seen = [];
  let emitted = 0;
  for (const n of rounds) {
    while (emitted < n) { bus.emit('th', 'item_updated', { item: { id: `i${emitted}`, text: payload } }); emitted += 1; }
    gc();
    const t0 = performance.now();
    const evs = store.eventsSince('th', 0);
    const dt = performance.now() - t0;
    const bytes = evs.reduce((a, e) => a + JSON.stringify(e).length, 0);
    seen.push({ n, dtMs: +dt.toFixed(1), kb: +(bytes / 1024).toFixed(0) });
  }
  const dbKb = +(statSync(join(dir, 'juscite.db')).size / 1024).toFixed(0);
  console.log(`      重放成本趋势: ${JSON.stringify(seen)} db=${dbKb}KB`);
  const linear = seen[2].dtMs < 50 && seen[2].kb < 700; // 1000 条 200B 事件重放应仍轻
  check('A1', '1000 条事件重放仍在毫秒级（趋势线性、无超线性衰减）', linear, JSON.stringify(seen));

  // 单调性 + 慢重放的下游影响：渲染端 latestSeq 恒 0 → 每次选线程全量重放（契约侧问题，见 findings）
  const t1 = performance.now();
  bus.emit('th', 'error', { message: 'tail' });
  check('A2', '膨胀表上单条 emit 仍 O(1)（cache 命中）', performance.now() - t1 < 5, `emit=${(performance.now() - t1).toFixed(2)}ms`);
  cleanup(dir);
}

// ---------- B: SSE 慢消费者（无背压） ----------
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-falsify-r5b-'));
  const store = openStore(dir);
  const bus = new EventBus(store);
  class NopDelegate { async execute() { await new Promise(() => {}); } async abort() {} }
  const turns = new TurnManager(store, bus, new NopDelegate());
  const thread = store.createThread({ id: 'th5', title: 't', status: 'idle', mode: 'agent' });
  const server = createHttpServer({
    config: { host: '127.0.0.1', port: 0, dataDir: dir, insecure: true, token: '', startedAt: new Date() },
    servedModel: 'probe', store, bus, turns,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  // 零消费订阅者：裸 socket 发请求，永不读
  const mkDeadSubscriber = () => new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(`GET /v1/threads/th5/events?since_seq=0 HTTP/1.1\r\nHost: t\r\naccept: */*\r\n\r\n`);
      resolve(sock); // 不挂 data 监听 → 数据滞留内核/服务端写缓冲
    });
  });
  const dead = await mkDeadSubscriber();

  const payload = 'y'.repeat(300);
  const mem = () => { gc(); const m = process.memoryUsage(); return { heap: Math.round(m.heapUsed / 1e5) / 10, ext: Math.round(m.external / 1e5) / 10, rss: Math.round(m.rss / 1e6) }; };
  const before = mem();
  for (let i = 0; i < 3000; i++) bus.emit('th5', 'item_updated', { item: { id: `s${i}`, text: payload } });
  await new Promise((r) => setTimeout(r, 300)); // 给 socket 写队列时间堆积
  const after = mem();
  const growth = +(after.rss - before.rss).toFixed(1);
  console.log(`      慢订阅者 3000×~350B 事件: rss ${before.rss}MB → ${after.rss}MB (+${growth}MB), external ${before.ext}MB → ${after.ext}MB`);
  check('B1', '慢消费者下服务端内存显著增长（res.write 背压被忽略）', growth > 3, `rss growth=+${growth}MB`);

  // 对照：无订阅者时同样 emit 3000 条
  dead.destroy();
  await new Promise((r) => setTimeout(r, 200));
  const base = mem();
  for (let i = 0; i < 3000; i++) bus.emit('th5', 'item_updated', { item: { id: `z${i}`, text: payload } });
  const baseAfter = mem();
  const baseGrowth = +(baseAfter.rss - base.rss).toFixed(1);
  console.log(`      无订阅者对照: rss ${base.rss}MB → ${baseAfter.rss}MB (+${baseGrowth}MB)`);
  check('B2', '无订阅者对照基本平坦（增长来自 per-subscriber 写缓冲）', baseGrowth < 3, `+${baseGrowth}MB`);

  server.close();
  cleanup(dir);
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? '\nR5 ALL-AS-PREDICTED' : `\nR5 有 ${failed.length} 条与预期不符`);
process.exit(failed.length === 0 ? 0 : 1);
