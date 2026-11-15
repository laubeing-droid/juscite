#!/usr/bin/env node
/**
 * probe-bug-bh04 — 回归守卫（原复现探针已翻转；台账 BH-04，中，cross-confirmed）。
 *
 * 原缺陷：双进程/双 EventBus 共享 dataDir —— seqCache 每实例 cache-once 互不感知，
 * 交错写后旧进程缓存永久陈旧 → events PK(thread_id, seq) UNIQUE 冲突风暴，
 * 旧进程从此每个 turn 都 500（无自愈）。runtime/src/server/events.ts:59-74。
 * 可达路径：壳 watchdog 杀旧 runtime 竞态失败 / 端口 fallback 双活。
 * 修复（FIX-04）：EventBus.persist 捕获 events PK UNIQUE 冲突 → 丢弃该线程
 * seqCache → 从 maxSeqOf 重读水位 → 重试插入一次（单写者假设+自愈边界
 * 注释见 events.ts；serve-entry.ts openStore 处注明不加单实例锁的理由）。
 *
 * 本探针（回归守卫语义，全绿 = 缺陷不在）：同 dataDir 双进程（18930/18931）
 * 交替发 turn，断言：
 *   (a) 全部 turn 200 且收敛 completed——含原冲突点 turn3ViaA（B 已推进水位、
 *       A 缓存陈旧，UNIQUE 冲突必须被自愈吸收而非 500）；
 *   (b) aftermath：A 不再永久中毒（turn4ViaA 仍 200），B 亦正常，双 /health 200；
 *   (c) 共享库内该线程 seq 稠密单调无重复（1..N 连续，无空洞无撞号）。
 */
import { join } from 'node:path';
import { spawnRt, waitReady, req, sleep, cleanupRt, Database, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
let rtA, rtB;
try {
  rtA = spawnRt({ port: 18930 });
  if (!(await waitReady(rtA))) throw new Error('A not ready');
  rtB = spawnRt({ port: 18931, dataDir: rtA.dataDir }); // dual-active on one dataDir
  if (!(await waitReady(rtB))) throw new Error('B not ready');

  const th = await req(rtA, '/v1/threads', { method: 'POST', body: { title: 'dual' } });
  const threadId = th.json.id;
  const statuses = [];

  const turnVia = async (rt, label) => {
    const t = await req(rt, `/v1/threads/${threadId}/turns`, { method: 'POST', body: { prompt: label } });
    await sleep(700); // stub turn completes ~1s, poll below tightens
    let row = null;
    for (let i = 0; i < 10 && t.json?.turnId; i++) {
      row = await req(rt, `/v1/threads/${threadId}/turns/${t.json.turnId}`).catch(() => null);
      if (row?.json?.status && !['queued', 'running'].includes(row.json.status)) break;
      await sleep(300);
    }
    statuses.push({ label, start: t.status, row: row?.json?.status ?? 'unavailable', msg: String(t.json?.message ?? row?.json?.error ?? '') });
    return statuses.at(-1);
  };

  const t1 = await turnVia(rtA, 'via A'); // A seeds its cache from the shared store
  const t2 = await turnVia(rtB, 'via B'); // B advances the watermark; A's cache goes stale
  const t3 = await turnVia(rtA, 'via A again'); // OLD collision point: UNIQUE must self-heal, not 500
  const t4 = await turnVia(rtA, 'A again2'); // aftermath: A must not stay poisoned
  const t5 = await turnVia(rtB, 'B again2'); // B still healthy too

  const all200 = statuses.every((s) => s.start === 200);
  const anyUnique = statuses.some((s) => /UNIQUE constraint failed: events\.thread_id, events\.seq/i.test(s.msg));
  check('bh04-all200', '双进程交替 5 个 turn 全 200（含原冲突点 turn3ViaA）且无 UNIQUE 报文',
    all200 && !anyUnique,
    statuses.map((s) => `${s.label}=${s.start}/${s.row}`).join(' '));

  check('bh04-completed', '所有 turn 收敛 completed（冲突被自愈吸收，非 failed/500 残留）',
    statuses.every((s) => s.row === 'completed'),
    statuses.map((s) => `${s.label}:${s.row}`).join(' '));

  const ha = await req(rtA, '/health', { token: false });
  const hb = await req(rtB, '/health', { token: false });
  check('bh04-aftermath', 'aftermath：A 不再永久中毒、B 正常、双 /health 200',
    t4.start === 200 && t5.start === 200 && ha.status === 200 && hb.status === 200,
    `t4=${t4.start}/${t4.row} t5=${t5.start}/${t5.row} health=${ha.status}/${hb.status}`);

  // seq 稠密单调：共享库双写者合流后无空洞、无撞号（自愈不得引入 seq gap）
  const db = new Database(join(rtA.dataDir, 'juscite.db'));
  const seqs = db.prepare('SELECT seq FROM events WHERE thread_id = ? ORDER BY seq').all(threadId).map((r) => r.seq);
  db.close();
  const dense = seqs.length > 0 && seqs.every((s, i) => s === i + 1);
  check('bh04-seqs', `共享库 seq 稠密单调 1..${seqs.length}（无重复无空洞）`,
    dense, dense ? '' : `seqs=${JSON.stringify(seqs).slice(0, 120)}`);
} catch (err) {
  console.error('PROBE ERROR:', err);
  check('case', '探针执行完整', false, String(err).slice(0, 300));
} finally {
  if (rtA) cleanupRt(rtA);
  if (rtB) cleanupRt(rtB);
}
const code = finish('probe-bug-bh04');
console.log(code === 0
  ? 'REGRESSION-GUARD [BH-04]: UNIQUE 冲突自愈生效——双进程共享 dataDir 交替写全 200、seq 稠密单调，旧进程不再永久 500'
  : 'REGRESS [BH-04]: seq 水位多写者冲突回退（缺陷复发：500/UNIQUE 或 seq 破损）');
process.exit(code === 0 ? 0 : 1);
