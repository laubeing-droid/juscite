#!/usr/bin/env node
/**
 * probe-bug-bh15 — 已修缺陷回归守卫（台账 BH-15，低；修复 FIX-15：
 * GET /v1/threads 列表 map 同样以 servedModel 覆盖 model 字段，
 * runtime/src/server/http-server.ts）。
 *
 * 原缺陷：servedModel 钳制漏了 GET /v1/threads 列表面 —— 列表直接透出 DB 原值，
 * 旧线程（DB 遗留预设 id）在侧栏列表回显遗留 id、点开单查变钳制值，两面不一致。
 *
 * 回归守卫口径（修复后翻转）：spawn → 建线程 → DB 改 model='glm-4-air'（模拟存量）→
 * 列表 vs 单查两面对照，断言：created/list/detail 三面同为 servedModel（glm-5.3-flash）。
 * 全部成立 → 守卫绿 + exit 0；列表面回显遗留值或两面不一致 → 守卫红 + exit 1。
 */
import { join } from 'node:path';
import { spawnRt, waitReady, req, cleanupRt, Database } from './rig.mjs';

const PORT = 18936;
const rt = spawnRt({ port: PORT });
try {
  const ready = await waitReady(rt);
  if (!ready) throw new Error('runtime not ready');
  const th = await req(rt, '/v1/threads', { method: 'POST', body: { title: 'legacy' } });

  // simulate a pre-fix legacy row
  const db = new Database(join(rt.dataDir, 'juscite.db'));
  db.prepare("UPDATE threads SET model='glm-4-air' WHERE id=?").run(th.json.id);
  db.close();

  const list = await req(rt, '/v1/threads?limit=10');
  const detail = await req(rt, `/v1/threads/${th.json.id}`);
  const listModel = (list.json.threads ?? []).find((t) => t.id === th.json.id)?.model;
  console.log(`created(pinned)=glm-5.3-flash; list=${JSON.stringify(listModel)}; detail=${JSON.stringify(detail.json.model)}`);

  const guardOk = listModel === 'glm-5.3-flash' && detail.json.model === 'glm-5.3-flash' &&
    th.json.model === 'glm-5.3-flash';
  if (guardOk) {
    console.log('REGRESSION-GUARD [BH-15]: 列表面已钳制 —— 存量旧线程列表与单查两面同为 servedModel');
    process.exitCode = 0;
  } else {
    console.log('GUARD-FAILED [BH-15]: 列表面回显遗留 id 或两面不一致 —— 列表 map 的 servedModel 覆盖被移除？');
    process.exitCode = 1;
  }
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
