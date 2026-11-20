#!/usr/bin/env node
/**
 * probe-c3-airplane — C3 剩余·甲批 M21 离线闸（juscite.airplane.gate）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M21 + §5.7（无自有仓覆盖，
 * 新写）+ C3 首批注记「M21 具名顺延（放行门专属重探针）」的本批落地。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        core 99 + C2 2 + audit 3 + airplane 3 = 107；airplane 3 条
 *                   逐位追加（I-1）：[104]=GET state、[105]=POST state、
 *                   [106]=POST outbound-check；前 98 sha == 基线；capability 1 条；
 *   3. state        GET 初始 {enabled:false}；POST {enabled:true} → 回执 true；
 *                   GET 回读；缺 enabled → validation_error(400)；
 *   4. outbound     在线 outbound-check → {allowed:true}；离线同调用 →
 *                   policy_blocked 具名拒绝（message 具名到域，不静默降级）；
 *                   恢复在线 → 放行（§5.3 M21「不得静默降级为缓存假成功」）；
 *   5. audit        状态变更经宿主注入 auditAppend 落 M19 哈希链（verify
 *                   {ok:true,count>=1}，链上 kind=airplane.state.changed）；
 *   6. dispose      disposeModule 后路由表还原 104（audit 段保留）；
 *   7. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry）：POST
 *                   state 200 → GET state 回读 true → 离线态 outbound-check
 *                   403 policy_blocked；模块 DB 落 <dataDir>/modules/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-airplane.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = '72c5aea035661b0c51c9b0c90c73197318747851025f52aa360222be282f4182';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
  'DELETE /v1/threads/:id/goal', 'GET /v1/threads/:id/todos', 'POST /v1/threads/:id/todos',
  'DELETE /v1/threads/:id/todos', 'POST /v1/threads/:id/compact', 'POST /v1/sessions/:id/resume-thread',
  'GET /v1/runtime/gui-tool-context', 'POST /v1/runtime/office-fallback/mark', 'POST /v1/runtime/office-fallback/consume',
  'GET /v1/runtime/office-fallback/status', 'POST /v1/runtime/approvals/ask', 'POST /v1/runtime/tool-updates',
  'POST /v1/approvals/:id', 'POST /v1/user-inputs/:id', 'POST /v1/user-input/:id', 'POST /v1/runtime/user-inputs/ask',
  'GET /v1/attachments', 'POST /v1/attachments', 'POST /v1/attachments/from-file', 'GET /v1/attachments/diagnostics',
  'GET /v1/attachments/:id', 'GET /v1/attachments/:id/content', 'GET /v1/memory', 'POST /v1/memory',
  'GET /v1/memory/diagnostics', 'PATCH /v1/memory/:id', 'DELETE /v1/memory/:id', 'POST /v1/knowledge/sync',
  'GET /v1/knowledge/search', 'GET /v1/knowledge/agent-sources', 'GET /v1/knowledge/retrieve',
  'GET /v1/knowledge/diagnostics', 'GET /v1/knowledge/tree', 'POST /v1/knowledge/folder',
  'GET /v1/knowledge/file/extract-text', 'GET /v1/knowledge/file/absolute-path', 'POST /v1/knowledge/file',
  'GET /v1/knowledge/file', 'DELETE /v1/knowledge/file', 'POST /v1/knowledge/move', 'POST /v1/knowledge/classify',
  'GET /v1/knowledge/:action', 'POST /v1/knowledge/:action', 'DELETE /v1/knowledge/:action',
  'GET /v1/knowledge/:action/:sub', 'POST /v1/knowledge/:action/:sub', 'DELETE /v1/knowledge/:action/:sub',
  'GET /v1/skills', 'POST /v1/skills/refresh', 'POST /v1/skills/install', 'GET /v1/skills/:id',
  'GET /v1/learning-iteration/status', 'GET /v1/learning-iteration/list', 'POST /v1/learning-iteration/queue',
  'POST /v1/learning-iteration/cancel', 'GET /v1/learning-iteration/:id', 'POST /v1/learning-iteration/:id/rollback',
  'GET /v1/runtime/tools', 'GET /v1/runtime/models', 'GET /v1/runtime/mcp/catalog', 'POST /v1/runtime/mcp/call',
  'POST /v1/runtime/mcp/refresh', 'GET /v1/runtime/tool-catalog', 'POST /v1/runtime/tool-catalog/changed',
  'POST /v1/runtime/delegation/child-run', 'GET /v1/runtime/delegation/diagnostics', 'GET /v1/runtime/auth/status',
  'POST /v1/runtime/auth/login', 'POST /v1/runtime/auth/cancel', 'POST /v1/runtime/auth/logout',
  'POST /v1/model/generate', 'GET /v1/threads/:id/review', 'POST /v1/threads/:id/review',
  'DELETE /v1/threads/:id/review', 'GET /data-compliance/environment', 'POST /data-compliance/tasks',
  'GET /data-compliance/tasks', 'GET /data-compliance/tasks/:id', 'DELETE /data-compliance/tasks/:id',
  'GET /data-compliance/tasks/:id/progress', 'GET /data-compliance/tasks/:id/files/:fileKey',
  'GET /data-compliance/tasks/:id/input', 'GET /v1/runtime/data-compliance/tasks/:id', 'POST /v1/runtime/compress-context',
];
if (BASELINE_LINES.length !== 98) { console.error('FATAL: baseline must be 98'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-airplane-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-c3-airplane'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { AUDIT_MODULE_NAME, mountAuditLedgerModule } = await imp('modules/audit-ledger.js');
const { AIRPLANE_MODULE_NAME, mountAirplaneGateModule } = await imp('modules/airplane-gate.js');

// 装配：core 99 基线重放 → C2 → audit（审计联动宿主）→ airplane（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-airplane-'));
const modulesDir = join(dataDir, 'modules');
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const auditMounted = mountAuditLedgerModule(router, { dbPath: join(modulesDir, `${AUDIT_MODULE_NAME}.db`) });
const mounted = mountAirplaneGateModule(router, {
  dbPath: join(modulesDir, `${AIRPLANE_MODULE_NAME}.db`),
  auditAppend: (input) => auditMounted.store.append(input),
});

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    // message 前置显式透传（Error.message 不可枚举，...err 展开会丢）
    return { thrown: true, message: err?.message, ...err };
  }
};

// ---------------------------------------------------------------------------
// 2) mount：104 条 + 追加位 + 前 98 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  // 批6-04（issue #18）：core 99→98 重锚；106→107 修正=批5-02 audit export 1 条
  // 模块段内追加（本探针未随批5-02 同步的存量漂移，同批对齐）
  check('mount/count', '路由表 == 107（core 98 + C2 2 + audit 4【含批5-02 export】+ airplane 3；audit 为审计联动宿主段）', lines.length === 107, `len=${lines.length}`);
  check('mount/first99-sha', '前 98 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 98)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 98))}`);
  check('mount/tail-pos', 'audit 4 条在 [100..103]（含批5-02 export），airplane 3 条逐位追加：[104]=GET state、[105]=POST state、[106]=POST outbound-check',
    lines[100] === 'POST /v1/juscite.audit.ledger/entries'
      && lines[103] === 'GET /v1/juscite.audit.ledger/export'
      && lines[104] === 'GET /v1/juscite.airplane.gate/state' && lines[105] === 'POST /v1/juscite.airplane.gate/state' && lines[106] === 'POST /v1/juscite.airplane.gate/outbound-check',
    JSON.stringify(lines.slice(101, 107)));
  check('mount/prefix', 'airplane 路由均带 /v1/juscite.airplane.gate/ 前缀（module_route_prefix 校验面）',
    lines.slice(104, 107).every((l) => l.includes('/v1/juscite.airplane.gate/')), JSON.stringify(lines.slice(104, 107)));
  check('mount/capability', 'capability 簿记 1 条（juscite.airplane.gate.mode，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(AIRPLANE_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.airplane.gate.mode', title: 'Airplane mode (runtime-side outbound gate)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(AIRPLANE_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) state：初始态 / 切换 / 回读 / 负向
// ---------------------------------------------------------------------------
console.log('== 3) state read + toggle ==');
{
  const init = await call('GET', '/v1/juscite.airplane.gate/state', undefined);
  check('state/initial', 'GET state 初始 {enabled:false}（默认在线）', init?.enabled === false && typeof init?.updatedAt === 'number', JSON.stringify(init));

  const on = await call('POST', '/v1/juscite.airplane.gate/state', { enabled: true, reason: 'probe 离线演练' });
  check('state/toggle-on', 'POST state {enabled:true} → 回执 {enabled:true, reason 透传}', on?.enabled === true && on?.reason === 'probe 离线演练', JSON.stringify(on));
  const reread = await call('GET', '/v1/juscite.airplane.gate/state', undefined);
  check('state/reread', 'GET state 回读 true（持久进模块库，非内存态）', reread?.enabled === true, JSON.stringify(reread));

  const bad = await call('POST', '/v1/juscite.airplane.gate/state', { reason: 'no enabled' });
  check('state/bad-body', '缺 enabled → validation_error(400)（外边界防御）', bad?.code === 'validation_error' && bad?.status === 400, JSON.stringify({ code: bad?.code, status: bad?.status }));
}

// ---------------------------------------------------------------------------
// 4) outbound：在线放行 / 离线具名拒绝 / 恢复放行
// ---------------------------------------------------------------------------
console.log('== 4) outbound gate ==');
{
  await call('POST', '/v1/juscite.airplane.gate/state', { enabled: false });
  const allow = await call('POST', '/v1/juscite.airplane.gate/outbound-check', { domain: 'mcp.example' });
  check('outbound/online-allow', '在线 outbound-check → {allowed:true}', allow?.allowed === true, JSON.stringify(allow));

  await call('POST', '/v1/juscite.airplane.gate/state', { enabled: true });
  const denied = await call('POST', '/v1/juscite.airplane.gate/outbound-check', { domain: 'mcp.example' });
  check('outbound/offline-deny', '离线 outbound-check → policy_blocked 具名拒绝（message 具名到域，不静默降级）',
    denied?.code === 'policy_blocked' && String(denied?.message).includes('mcp.example'), JSON.stringify({ code: denied?.code, status: denied?.status, msg: denied?.message }));

  await call('POST', '/v1/juscite.airplane.gate/state', { enabled: false });
  const restore = await call('POST', '/v1/juscite.airplane.gate/outbound-check', { domain: 'mcp.example' });
  check('outbound/restore-allow', '恢复在线后同域放行（开关可逆）', restore?.allowed === true, JSON.stringify(restore));

  const bad = await call('POST', '/v1/juscite.airplane.gate/outbound-check', { nodomain: 1 });
  check('outbound/bad-body', '缺 domain → validation_error(400)', bad?.code === 'validation_error' && bad?.status === 400, JSON.stringify({ code: bad?.code, status: bad?.status }));
}

// ---------------------------------------------------------------------------
// 5) audit：状态变更落 M19 哈希链
// ---------------------------------------------------------------------------
console.log('== 5) audit linkage ==');
{
  await call('POST', '/v1/juscite.airplane.gate/state', { enabled: true, reason: 'audit-linkage' });
  await call('POST', '/v1/juscite.airplane.gate/state', { enabled: false });
  const v = auditMounted.store.verify();
  const entries = auditMounted.store.list({ limit: 10 }).filter((e) => e.kind === 'airplane.state.changed');
  check('audit/chain-ok', '审计链完好 verify {ok:true, count>=2}', v?.ok === true && v.count >= 2, JSON.stringify(v));
  check('audit/kind-hit', '状态变更落链 kind=airplane.state.changed（offline/online subject 各一条）',
    entries.length >= 2 && entries.some((e) => e.subject === 'offline') && entries.some((e) => e.subject === 'online'),
    JSON.stringify(entries.map((e) => ({ kind: e.kind, subject: e.subject }))));
}

// ---------------------------------------------------------------------------
// 6) dispose
// ---------------------------------------------------------------------------
console.log('== 6) dispose ==');
{
  mounted.host.disposeModule(AIRPLANE_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(airplane) 后路由表还原 104（audit 4 段保留，只移除自己不重排）',
    lines.length === 104 && lines[102] === 'GET /v1/juscite.audit.ledger/verify',
    `len=${lines.length} at102=${lines[102]}`);
  check('dispose/status', '模块状态 = disposed（可观测）', mounted.host.statusesList().find((s) => s.id === AIRPLANE_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 7) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 7) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18995', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18995', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY，全 13 模块装配态）', Boolean(ready), rt.stderr.slice(-200))) {
      const post = await req(rt, '/v1/juscite.airplane.gate/state', { method: 'POST', body: { enabled: true, reason: 'spawn-probe' } });
      check('spawn/toggle-200', 'HTTP POST state → 200 {enabled:true}', post.status === 200 && post.json?.enabled === true, `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const get = await req(rt, '/v1/juscite.airplane.gate/state');
      check('spawn/read', 'HTTP GET state 回读 true', get.status === 200 && get.json?.enabled === true, `${get.status} ${JSON.stringify(get.json)}`);
      const denied = await req(rt, '/v1/juscite.airplane.gate/outbound-check', { method: 'POST', body: { domain: 'laws.example' } });
      check('spawn/offline-403', '离线态 HTTP outbound-check → 403 policy_blocked（STATUS_OF_CODE 既有契约面语义）', denied.status === 403 && denied.json?.code === 'policy_blocked', `${denied.status} ${JSON.stringify(denied.json).slice(0, 160)}`);
      const dbFile = join(rt.dataDir, 'modules', `${AIRPLANE_MODULE_NAME}.db`);
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.airplane.gate.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-airplane'));
