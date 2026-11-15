#!/usr/bin/env node
/**
 * probe-bug-bh15 — confirmed 未修缺陷复现（台账 BH-15，低）。
 *
 * 缺陷：servedModel 钳制漏了 GET /v1/threads 列表面 —— 列表直接透出 DB 原值，
 * 旧线程（DB 遗留预设 id）在侧栏列表回显遗留 id、点开单查变钳制值，两面不一致。
 * runtime/src/server/http-server.ts:202-205。
 * （已修面：建/单查/turn 三处 —— 由 probe-regress-servedmodel 守卫。）
 *
 * 本探针：spawn → 建线程 → DB 改 model='glm-4-air'（模拟存量）→
 * 列表 vs 单查两面对照。复现 → BUG-CONFIRMED + exit 0。
 * 修复后本探针应翻绿：列表 map 同样以 servedModel 覆盖。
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

  const repro = listModel === 'glm-4-air' && detail.json.model === 'glm-5.3-flash';
  if (repro) {
    console.log('BUG-CONFIRMED [BH-15]: 列表面未钳制 —— 同一线程列表回显遗留 id、单查回钳制值，两面不一致');
  } else {
    console.log('NOT-REPRODUCED [BH-15]: 列表已钳制（可能已修复——请把断言翻转为回归守卫）');
  }
  process.exitCode = repro ? 0 : 2;
} catch (err) {
  console.error('PROBE ERROR:', err);
  process.exitCode = 1;
} finally {
  cleanupRt(rt);
}
process.exit(process.exitCode ?? 1);
