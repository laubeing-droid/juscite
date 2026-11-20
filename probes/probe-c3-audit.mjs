#!/usr/bin/env node
/**
 * probe-c3-audit — C3 首批 M19 审计链（juscite.audit.ledger）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §6 B3「M19 审计链（必须最先）」
 * + §5.7（无自有仓覆盖，新写）+ §5.4.2 第三层（模块自有 DB）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功（量测对象永远是 HEAD）；
 *   2. mount        core 99 + C2 2 + audit 3 = 104；audit 3 条逐位追加在
 *                   C2 之后（I-1）；前 99 sha == 基线；capability 簿记 1 条；
 *   3. write+read   POST entries（kind 必填）→ 回执 {id,hash:64hex}；GET
 *                   entries 命中同条；缺 kind → validation_error；
 *   4. chain        GET verify → {ok:true,count}（链完好）；
 *   5. tamper       绕过面直改 DB payload → verify {ok:false,brokenAt:具名行}
 *                   （B3 放行门「审计链篡改检测」）；
 *   6. dispose      disposeModule 后路由表还原 101（C2 段保留，只移除自己）；
 *   7. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry——C3 的
 *                   dist 尚未入包，spawnRt 的陈旧 dist 无本批路由）：POST
 *                   entries → 200、GET verify ok、GET entries 命中；真实装配
 *                   态模块 DB 落 <dataDir>/modules/。
 *
 * 口径：纯进程内 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-audit.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const BASELINE_SHA256 = 'e02f1384323ab1a82d041a69c257f6044afa364aaa2fbc246e52314897c4788a';
const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'POST /v1/threads/:id/turns/:turnId/interrupt', 'POST /v1/threads/:id/turns/:turnId/steer', 'GET /v1/usage',
  'GET /v1/workspace/status', 'POST /v1/threads/:id/fork', 'GET /v1/threads/:id/goal', 'POST /v1/threads/:id/goal',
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
if (BASELINE_LINES.length !== 99) { console.error('FATAL: baseline must be 99'); process.exit(1); }
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-audit-${process.pid}`);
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
  process.exit(finish('probe-c3-audit'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { AUDIT_MODULE_NAME, mountAuditLedgerModule, AuditLedgerStore } = await imp('modules/audit-ledger.js');

// 装配：core 99 基线重放 → C2 模块（真实装配序）→ audit 模块（I-1 追加）
const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-audit-'));
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
const auditDataDir = join(dataDir, 'modules');
const mounted = mountAuditLedgerModule(router, { dbPath: join(auditDataDir, `${AUDIT_MODULE_NAME}.db`) });

const call = async (method, path, body) => {
  const resolved = router.resolve(method, path.split('?')[0]);
  if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
  try {
    return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
  } catch (err) {
    return { thrown: true, ...err };
  }
};

// ---------------------------------------------------------------------------
// 2) mount：104 条 + 追加位 + 前 99 sha + capability 簿记
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 105（core 99 + C2 2 + audit 3 + 批5-02 export 1）', lines.length === 105, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'audit 4 条逐位追加在 C2 之后：[101]=POST entries、[102]=GET entries、[103]=GET verify、[104]=批5-02 GET export',
    lines[101] === 'POST /v1/juscite.audit.ledger/entries' && lines[102] === 'GET /v1/juscite.audit.ledger/entries' && lines[103] === 'GET /v1/juscite.audit.ledger/verify' && lines[104] === 'GET /v1/juscite.audit.ledger/export',
    JSON.stringify(lines.slice(101, 105)));
  check('mount/prefix', 'audit 路由均带 /v1/juscite.audit.ledger/ 前缀（宿主 module_route_prefix 校验面）',
    lines.slice(101, 105).every((l) => l.includes('/v1/juscite.audit.ledger/')), JSON.stringify(lines.slice(101, 105)));
  check('mount/capability', 'capability 簿记 1 条（juscite.audit.ledger.chain，executor=runtime）',
    JSON.stringify(mounted.host.capabilitiesOf(AUDIT_MODULE_NAME)) === JSON.stringify([{ id: 'juscite.audit.ledger.chain', title: 'Audit chain (hash-linked ledger)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } }]),
    JSON.stringify(mounted.host.capabilitiesOf(AUDIT_MODULE_NAME)));
}

// ---------------------------------------------------------------------------
// 3) write+read：POST entries → GET entries；负向缺 kind
// ---------------------------------------------------------------------------
console.log('== 3) write + read ==');
let firstId = null;
{
  const written = await call('POST', '/v1/juscite.audit.ledger/entries', { kind: 'probe.case.created', threadId: 'thr_x', subject: '案件A', payload: { caseNo: '(2026)民初1号' } });
  const hashOk = typeof written?.hash === 'string' && /^[0-9a-f]{64}$/.test(written.hash) && typeof written?.id === 'number' && written.kind === 'probe.case.created';
  firstId = written?.id ?? null;
  check('write/append', 'POST entries → 回执 {id:number, hash:64hex, kind 透传}', hashOk, JSON.stringify(written).slice(0, 200));

  const listed = await call('GET', '/v1/juscite.audit.ledger/entries?limit=10', undefined);
  const hit = Array.isArray(listed?.entries) && listed.entries.some((e) => e.id === firstId && e.kind === 'probe.case.created');
  check('read/list', 'GET entries 命中刚写入的条目（倒序，含 payload）', hit, JSON.stringify(listed).slice(0, 200));

  const bad = await call('POST', '/v1/juscite.audit.ledger/entries', { subject: 'no kind' });
  check('write/bad-kind', '缺 kind → validation_error(400)（外边界防御）', bad?.code === 'validation_error' && bad?.status === 400, JSON.stringify({ code: bad?.code, status: bad?.status }));
}

// ---------------------------------------------------------------------------
// 4) chain：verify 全链完好
// ---------------------------------------------------------------------------
console.log('== 4) chain verify (clean) ==');
{
  await call('POST', '/v1/juscite.audit.ledger/entries', { kind: 'probe.note' });
  const v = await call('GET', '/v1/juscite.audit.ledger/verify', undefined);
  check('chain/clean', 'GET verify → {ok:true, count>=2}（哈希链完好）', v?.ok === true && v.count >= 2, JSON.stringify(v));
}

// ---------------------------------------------------------------------------
// 5) tamper：绕过面直改 DB → verify 断链具名到行
// ---------------------------------------------------------------------------
console.log('== 5) tamper detection ==');
{
  const requireRt = createRequire(join(RT, 'package.json'));
  const Database = requireRt('better-sqlite3');
  const db = new Database(join(auditDataDir, `${AUDIT_MODULE_NAME}.db`));
  const victim = db.prepare('SELECT id FROM audit_events ORDER BY id ASC LIMIT 1').get();
  db.prepare('UPDATE audit_events SET payload = ? WHERE id = ?').run('{"tampered":true}', victim.id);
  db.close();
  const v = await call('GET', '/v1/juscite.audit.ledger/verify', undefined);
  check('chain/tamper', '绕过面篡改 payload → verify {ok:false, brokenAt:<victim id>}（篡改检测具名到行，B3 放行门）',
    v?.ok === false && v.brokenAt === victim.id, `verify=${JSON.stringify(v)} victim=${victim.id}`);
}

// ---------------------------------------------------------------------------
// 6) dispose：单模块退役 → 路由表还原 101（C2 段保留）
// ---------------------------------------------------------------------------
console.log('== 6) dispose ==');
{
  mounted.host.disposeModule(AUDIT_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(audit) 后路由表还原 101（C2 2 条保留，只移除自己不重排）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length} at99=${lines[99]} at100=${lines[100]}`);
  check('dispose/status', '模块状态 = disposed（可观测）', mounted.host.statusesList().find((s) => s.id === AUDIT_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 7) spawn：stub runtime HTTP 全链（HEAD 构建直跑，真实装配态）
// ---------------------------------------------------------------------------
console.log('== 7) spawn: HTTP full chain (HEAD build serve-entry) ==');
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(port), '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: `http://127.0.0.1:${port}`, token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  return rt;
};
{
  const rt = spawnHeadRt({ port: 18997 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const post = await req(rt, '/v1/juscite.audit.ledger/entries', { method: 'POST', body: { kind: 'probe.spawn', payload: { via: 'http' } } });
      check('spawn/append-200', 'HTTP POST entries → 200 {id, hash}', post.status === 200 && typeof post.json?.id === 'number' && /^[0-9a-f]{64}$/.test(post.json?.hash ?? ''), `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const verify = await req(rt, '/v1/juscite.audit.ledger/verify');
      check('spawn/verify', 'HTTP GET verify → {ok:true, count>=1}', verify.status === 200 && verify.json?.ok === true && verify.json?.count >= 1, `${verify.status} ${JSON.stringify(verify.json)}`);
      const list = await req(rt, '/v1/juscite.audit.ledger/entries?limit=5');
      check('spawn/list', 'HTTP GET entries 命中 spawn 条目', list.status === 200 && Array.isArray(list.json?.entries) && list.json.entries.some((e) => e.kind === 'probe.spawn'), `${list.status} ${JSON.stringify(list.json).slice(0, 160)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.audit.ledger.db');
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.audit.ledger.db（§5.4.2 第三层）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-audit'));
