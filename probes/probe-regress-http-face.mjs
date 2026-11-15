#!/usr/bin/env node
/**
 * probe-regress-http-face - JUSCITE_HOST 绑定纪律（防复发回归，必须跑绿）。
 *
 * 修复档案（improvement-log 2026-11-15 评审 #11）：JUSCITE_HOST env 接入（实测 127.0.0.2 绑定）。
 * 断言：runtime 只绑指定 loopback 别名，其他 loopback 地址拒绝；绑定面上 401/health 契约不漂。
 */
import { spawnRt, waitReady, req, cleanupRt, makeChecks } from './rig.mjs';

const { check, finish } = makeChecks();
const HOST = '127.0.0.3';
const PORT = 18927;
const rt = spawnRt({ port: PORT, host: HOST, extraEnv: { JUSCITE_HOST: HOST } });

try {
  const ready = await waitReady(rt);
  check('host-1', `JUSCITE_HOST=${HOST} 绑定生效（ready line 在该地址上可达）`, Boolean(ready), `ready=${ready}`);

  const health = await req(rt, '/health', { token: false });
  check('host-2', '绑定面 /health 契约不漂（200 ok）', health.status === 200 && health.json?.status === 'ok', JSON.stringify(health.json));

  const noAuth = await req(rt, '/v1/threads', { token: false });
  check('host-3', '绑定面 401 语义不漂（bearer token required）',
    noAuth.status === 401 && /bearer token required/i.test(noAuth.json?.message ?? ''), JSON.stringify(noAuth.json));

  let refused = false;
  try {
    await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1500) });
  } catch {
    refused = true;
  }
  check('host-4', '其他 loopback 地址拒绝（只监听指定别名）', refused, '');
} catch (err) {
  check('case', '探针执行完整', false, String(err).slice(0, 300));
} finally {
  cleanupRt(rt);
}
process.exit(finish('probe-regress-http-face'));
