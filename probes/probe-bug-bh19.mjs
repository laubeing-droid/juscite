#!/usr/bin/env node
/**
 * probe-bug-bh19 — confirmed 未修缺陷复现（台账 BH-19，低）。
 *
 * 缺陷：SSE 慢消费者无背压 —— writeSseEvent/res.write 返回值被忽略，零消费
 * 连接（壳代理 15s 首包超时+重连场景下的死连接）持续膨胀服务端内存
 * （03 路实测 ~1MB 载荷 → +13MB RSS）。附带：心跳按订阅者独立占号落库。
 * runtime/src/server/sse.ts:10-12。
 *
 * 本探针：进程内 createHttpServer + 裸 socket 零消费订阅者 + 3000×~350B 事件，
 * 对照无订阅者基线。RSS 增长显著大于基线 → BUG-CONFIRMED + exit 0。
 * 建议 `node --expose-gc` 运行（无 gc 时阈值放宽）。
 * 修复后本探针应翻绿：write() false → 断开/暂停（增长回到基线量级）。
 */
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const gc = global.gc ? () => global.gc() : () => {};
const hasGc = Boolean(global.gc);
const THRESH = hasGc ? 3 : 5; // MB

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
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
console.log(`in-process server on ${port} (gc=${hasGc ? 'on' : 'off'}, threshold=+${THRESH}MB)`);

try {
  // zero-consumer subscriber: raw socket, request sent, never read
  const dead = await new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(`GET /v1/threads/th19/events?since_seq=0 HTTP/1.1\r\nHost: t\r\naccept: */*\r\n\r\n`);
      resolve(sock);
    });
  });

  const payload = 'y'.repeat(300);
  const mem = () => { gc(); const m = process.memoryUsage(); return { rss: Math.round(m.rss / 1e6) }; };
  const before = mem();
  for (let i = 0; i < 3000; i++) bus.emit('th19', 'item_updated', { item: { id: `s${i}`, text: payload } });
  await new Promise((r) => setTimeout(r, 400)); // let socket write queues pile up
  const after = mem();
  const growth = +(after.rss - before.rss).toFixed(1);

  dead.destroy();
  await new Promise((r) => setTimeout(r, 250));
  const base1 = mem();
  for (let i = 0; i < 3000; i++) bus.emit('th19', 'item_updated', { item: { id: `z${i}`, text: payload } });
  const baseAfter = mem();
  const baseGrowth = +(baseAfter.rss - base1.rss).toFixed(1);

  console.log(`slow subscriber 3000×~350B: rss ${before.rss}MB → ${after.rss}MB (+${growth}MB)`);
  console.log(`no-subscriber control:      rss ${base1.rss}MB → ${baseAfter.rss}MB (+${baseGrowth}MB)`);

  check('bh19', `慢消费者内存增长 >${THRESH}MB 且显著高于无订阅者对照（res.write 背压被忽略）`,
    growth > THRESH && growth > baseGrowth + THRESH, `growth=+${growth}MB base=+${baseGrowth}MB`);
  const st = finish('probe-bug-bh19');
  console.log(st === 0
    ? 'BUG-CONFIRMED [BH-19]: SSE 慢消费者无背压 —— 零消费连接内存无界堆积（增长来自 per-subscriber 写缓冲）'
    : 'NOT-REPRODUCED [BH-19]: 内存增长回到基线量级（可能已修复——请把断言翻转为回归守卫）');
  process.exit(st === 0 ? 0 : 2);
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exit(1);
} finally {
  try { server.close(); } catch { /* best effort */ }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* disposable */ }
}
