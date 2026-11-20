#!/usr/bin/env node
/**
 * probe-c3-tasks — C3 首批 M10 待办（juscite.tasks.board）落地门。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §5.3 M10 + §5.7（借
 * legal-harness ApplicationService run 编排模型口径——只借口径不接代码不接
 * 数据，数据对象身份=律所待办主档，非 harness run 记录）。
 *
 * 断言：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. mount        core 99 + C2 2 + tasks 6 = 107（批6 +3 I-1 模块段尾）；
 *                   前 99 sha == 基线；
 *   3. create+list  POST tasks（title 必填）→ {id:task_*, status:queued}；GET
 *                   tasks / ?status=queued 命中；缺 title → validation_error；
 *   4. complete     POST tasks/:id/complete → done（借 harness 编排：单向推进）；
 *                   已完成再裁决 → conflict(409)；unknown id → not_found(404)；
 *   5. landing      数据落模块自有 DB（store.count>=1 + modules/*.db 存在）；
 *   6. dispose      disposeModule 后路由表还原 101（本探针单模块装配：core99+C2）；
 *   7. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry——C3 的
 *                   dist 尚未入包）：POST→GET→complete→409。
 *
 * 用法：node probes/probe-c3-tasks.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-tasks-${process.pid}`);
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
  process.exit(finish('probe-c3-tasks'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { TASKS_MODULE_NAME, mountTasksBoardModule } = await imp('modules/tasks-board.js');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-tasks-'));
const tasksDb = join(dataDir, 'modules', `${TASKS_MODULE_NAME}.db`);
const router = new Router();
for (const line of BASELINE_LINES) {
  const sp = line.indexOf(' ');
  router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
}
mountHostCapabilitiesModule(router, {
  store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
  bus: { emit: () => ({ seq: 0 }) },
});
// 批5-02 fail-fast 收敛：auditAppend 缺位 = 503 具名拒写——探针装配注入 stub（审计断言面在本探针只关注业务行为）。
const mounted = mountTasksBoardModule(router, { dbPath: tasksDb, auditAppend: (input) => ({ recorded: true, kind: input.kind }) });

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
// 2) mount
// ---------------------------------------------------------------------------
console.log('== 2) mount: append-only + I-1 snapshot ==');
{
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('mount/count', '路由表 == 107（core 99 + C2 2 + tasks 6；批6 +3 I-1 模块段尾）', lines.length === 107, `len=${lines.length}`);
  check('mount/first99-sha', '前 99 条 sha == 基线（I-1 逐位不变）', shaOf(lines.slice(0, 99)) === BASELINE_SHA256, `actual=${shaOf(lines.slice(0, 99))}`);
  check('mount/tail-pos', 'tasks 3 条逐位追加在 C2 之后：[101]=POST tasks、[102]=GET tasks、[103]=POST tasks/:id/complete（批6 新增 [104..107] 在 tasks 段尾）',
    lines[101] === 'POST /v1/juscite.tasks.board/tasks' && lines[102] === 'GET /v1/juscite.tasks.board/tasks' && lines[103] === 'POST /v1/juscite.tasks.board/tasks/:id/complete',
    JSON.stringify(lines.slice(101, 108)));
}

// ---------------------------------------------------------------------------
// 3) create + list
// ---------------------------------------------------------------------------
console.log('== 3) create + list ==');
{
  const created = await call('POST', '/v1/juscite.tasks.board/tasks', { title: '传送达回证', due: '2026-11-25', threadId: 'thr_x' });
  check('create/ok', 'POST tasks → {id:task_*, status:queued, due/threadId 透传}',
    typeof created?.id === 'string' && created.id.startsWith('task_') && created.status === 'queued' && created.due === '2026-11-25' && created.threadId === 'thr_x',
    JSON.stringify(created));
  const listed = await call('GET', '/v1/juscite.tasks.board/tasks?status=queued', undefined);
  check('create/list', 'GET tasks?status=queued 命中刚建待办', Array.isArray(listed?.tasks) && listed.tasks.some((t) => t.id === created.id), JSON.stringify(listed).slice(0, 200));
  const bad = await call('POST', '/v1/juscite.tasks.board/tasks', { due: 'no title' });
  check('create/bad-title', '缺 title → validation_error(400)', bad?.code === 'validation_error' && bad?.status === 400, JSON.stringify({ code: bad?.code, status: bad?.status }));
  const badStatus = await call('GET', '/v1/juscite.tasks.board/tasks?status=somewhere', undefined);
  check('create/bad-filter', "status 过滤越枚举 → validation_error", badStatus?.code === 'validation_error', JSON.stringify({ code: badStatus?.code }));

  // 4) complete：单向推进 + 409/404（借 harness 编排口径）
  const done = await call('POST', `/v1/juscite.tasks.board/tasks/${created.id}/complete`, undefined);
  check('complete/ok', 'POST tasks/:id/complete → status=done（queued→done 单向）', done?.status === 'done' && done.id === created.id, JSON.stringify(done));
  const again = await call('POST', `/v1/juscite.tasks.board/tasks/${created.id}/complete`, undefined);
  check('complete/conflict', '已完成再裁决 → conflict(409)（单向推进不可逆）', again?.code === 'conflict' && again?.status === 409, JSON.stringify({ code: again?.code, status: again?.status }));
  const unknown = await call('POST', '/v1/juscite.tasks.board/tasks/task_nonexistent/complete', undefined);
  check('complete/notfound', 'unknown id → not_found(404)', unknown?.code === 'not_found' && unknown?.status === 404, JSON.stringify({ code: unknown?.code, status: unknown?.status }));
  const doneList = await call('GET', '/v1/juscite.tasks.board/tasks?status=done', undefined);
  check('complete/list-done', 'GET tasks?status=done 命中已完成待办', Array.isArray(doneList?.tasks) && doneList.tasks.some((t) => t.id === created.id && t.status === 'done'), JSON.stringify(doneList).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 5) landing：模块自有 DB
// ---------------------------------------------------------------------------
console.log('== 5) data landing ==');
{
  check('landing/db-file', '模块自有 DB 文件存在（<dataDir>/modules/juscite.tasks.board.db）', existsSync(tasksDb), tasksDb);
  check('landing/rows', 'store.count() >= 1（行真实落库）', mounted.store.count() >= 1, `count=${mounted.store.count()}`);
}

// ---------------------------------------------------------------------------
// 6) dispose
// ---------------------------------------------------------------------------
console.log('== 6) dispose ==');
{
  mounted.host.disposeModule(TASKS_MODULE_NAME);
  const lines = router.snapshot().map((e) => `${e.method} ${e.path}`);
  check('dispose/restore', 'disposeModule(tasks) 后路由表还原 101（C2 保留，只移除自己）',
    lines.length === 101 && lines[99] === 'POST /v1/juscite.host.capabilities/capabilities' && lines[100] === 'POST /v1/juscite.host.capabilities/calls/:callId',
    `len=${lines.length}`);
  check('dispose/status', '模块状态 = disposed', mounted.host.statusesList().find((s) => s.id === TASKS_MODULE_NAME)?.status === 'disposed');
}

// ---------------------------------------------------------------------------
// 7) spawn：stub runtime HTTP 全链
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
  const rt = spawnHeadRt({ port: 18999 });
  try {
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      const post = await req(rt, '/v1/juscite.tasks.board/tasks', { method: 'POST', body: { title: 'probe 任务', threadId: 'thr_p' } });
      check('spawn/create-200', 'HTTP POST tasks → 200 {id, status:queued}', post.status === 200 && typeof post.json?.id === 'string' && post.json?.status === 'queued', `${post.status} ${JSON.stringify(post.json)}`);
      const list = await req(rt, '/v1/juscite.tasks.board/tasks');
      check('spawn/list-200', 'HTTP GET tasks 命中 spawn 任务', list.status === 200 && Array.isArray(list.json?.tasks) && list.json.tasks.some((t) => t.title === 'probe 任务'), `${list.status}`);
      const comp = await req(rt, `/v1/juscite.tasks.board/tasks/${post.json.id}/complete`, { method: 'POST', body: {} });
      check('spawn/complete-200', 'HTTP complete → 200 status=done', comp.status === 200 && comp.json?.status === 'done', `${comp.status} ${JSON.stringify(comp.json)}`);
      const again = await req(rt, `/v1/juscite.tasks.board/tasks/${post.json.id}/complete`, { method: 'POST', body: {} });
      check('spawn/conflict-409', 'HTTP 重复 complete → 409 conflict', again.status === 409 && again.json?.code === 'conflict', `${again.status} ${JSON.stringify(again.json)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.tasks.board.db');
      check('spawn/db-landing', '真实装配态模块 DB 落 <dataDir>/modules/juscite.tasks.board.db', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-tasks'));
