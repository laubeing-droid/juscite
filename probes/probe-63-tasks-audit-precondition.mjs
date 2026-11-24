#!/usr/bin/env node
/**
 * probe-63-tasks-audit-precondition — PIT #63（RV-16）票面验收：tasks-board
 * auditAppend 缺位 = 写前具名拒写（503），业务行数零增加。
 *
 * 票面判定（隔离合成复现锚，L1-004）：
 *   ①原 createTasksBoardModule({dbPath:':memory:'}) 不注入 auditAppend，执行
 *     POST /tasks handler → 503 capability_unavailable，但 store.count() = 1
 *     ——「缺能力条件宜在任何业务变更之前拒绝」被违反：装配缺能力的异常分支
 *     向调用方表示失败却留下业务状态，重试可重复写；
 *   ②baseline_verdict：CONFIRMED_DEVIATION 仅限「缺位拒写」分支——已声明的
 *   跨库审计非原子 / 后续 audit sink 抛错回滚问题不属本票（批5-02 W1 边界）。
 *
 * 修法（runtime/src/modules/tasks-board.ts）：requireAuditWired 前置检查提到
 *   五条审计写面 handler 首行（POST create / POST complete / PATCH update /
 *   POST due / DELETE remove）——缺位在任何业务变更之前 503 具名拒写；
 *   audit() 委托同一检查（sink 抛错上抛面不变）。
 *
 * 被测面：HEAD 源码临时 tsc 构建 → 真编译产物 TasksBoardStore +
 * createTasksBoardModule 进程内直驱（真 Router.resolve 分发；真
 * better-sqlite3 :memory: 与临时文件库；零外网零凭据）。
 *
 * 运行：node probes/probe-63-tasks-audit-precondition.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const { check, finish } = (() => {
  const results = [];
  const check = (id, desc, ok, detail) => {
    results.push({ id, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
    return ok;
  };
  const finish = (label) => {
    const failed = results.filter((r) => !r.ok);
    console.log(failed.length === 0 ? `\n${label}: ALL PASS (${results.length} checks)` : `\n${label}: ${failed.length} FAILED of ${results.length}`);
    return failed.length === 0 ? 0 : 1;
  };
  return { check, finish };
})();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时 tsc 构建
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD runtime source ==');
const BUILD = join(RT, `.probe-build-63-${process.pid}`);
const builtOk = (() => {
  if (!existsSync(TSC)) return false;
  const r = spawnSync(process.execPath, [TSC, '-p', join(RT, 'tsconfig.json'), '--outDir', BUILD], {
    cwd: RT, encoding: 'utf8', timeout: 300_000,
  });
  if (r.status !== 0) { console.error(r.stderr?.slice(0, 1500)); return false; }
  return true;
})();
if (!check('build/fresh', 'HEAD 源码临时 tsc 构建成功（exit 0）', builtOk, TSC)) {
  try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
  process.exit(finish('probe-63-tasks-audit-precondition'));
}
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await import(pathToFileURL(join(BUILD, 'server', 'router.js')).href);
const { createTasksBoardModule } = await import(pathToFileURL(join(BUILD, 'modules', 'tasks-board.js')).href);
const { RuntimeApiError } = await import(pathToFileURL(join(BUILD, 'contract', 'types.js')).href);
check('boot/import', '真编译产物 server/router.js + modules/tasks-board.js 导入成功', typeof Router === 'function' && typeof createTasksBoardModule === 'function');

// 真编译产物的 handler 经真 Router 分发驱动（b502 同款 call）
const call = (router, method, path, body) => {
  const resolved = router.resolve(method, path);
  if (!resolved || resolved === 'method_mismatch') return { __unresolved: true };
  const params = resolved.params ?? {};
  return resolved.handler({}, { params, query: new URLSearchParams() }, body, {});
};

const TMP = mkdtempSync(join(tmpdir(), 'probe63-'));

// ---------------------------------------------------------------------------
// 2) 票面复现锚：无 auditAppend 装配 → 五条写面全部「503 且行数不增加」
// ---------------------------------------------------------------------------
console.log('== 2) unwired assembly: every write face refuses BEFORE mutation ==');
{
  const { store, module: mod } = createTasksBoardModule({ dbPath: join(TMP, 'noaudit.db') });
  const router = new Router();
  const routes = new Map();
  mod.apply({
    capabilities: { register() {} },
    routes: { register(r) { routes.set(`${r.method} ${r.path}`, r); } },
  });
  // 直挂 Router 需宿主装配；这里直接驱动 handler（b502 call 同款形状）
  const invoke = (method, path, body) => {
    const r = routes.get(`${method} ${path === ':id' ? path : path}`);
    return r.handler({}, { params: { id: 'task_x' }, query: new URLSearchParams() }, body, {});
  };

  const baseline = store.count();
  check('anchor/baseline-empty', '票面锚前置：无审计装配库初始 0 行', baseline === 0, String(baseline));

  // 锚①POST /tasks（票面原始复现路径）
  let err1 = null;
  try { invoke('POST', '/v1/juscite.tasks.board/tasks', { title: '票面锚待办' }); } catch (e) { err1 = e; }
  check('anchor/post-503-named', 'POST /tasks 缺 auditAppend → 503 capability_unavailable 具名',
    err1 instanceof RuntimeApiError && err1.code === 'capability_unavailable' && err1.status === 503, String(err1));
  check('anchor/post-zero-rows', '503 前零落行（store.count() 不增加，票面 DoD 双断言）', store.count() === 0, String(store.count()));

  // 锚②PATCH /tasks/:id —— 先直插一行（绕 handler，验证 update 面不吞行）
  const seed = store.create({ title: '种子行', source: 'manual' });
  let err2 = null;
  try { invoke('PATCH', '/v1/juscite.tasks.board/tasks/:id', { title: '改标题' }); } catch (e) { err2 = e; }
  const afterPatch = store.get(seed.id);
  check('anchor/patch-503-named', 'PATCH /tasks/:id 缺审计 → 503 具名（写前拒）',
    err2 instanceof RuntimeApiError && err2.code === 'capability_unavailable' && err2.status === 503, String(err2));
  check('anchor/patch-row-untouched', 'PATCH 503 且种子行原样（title/due/caseId 零变化）',
    !!afterPatch && afterPatch.title === '种子行' && afterPatch.due === null && afterPatch.caseId === null);

  // 锚③POST complete —— 推进面写前拒（行保持 queued）
  let err3 = null;
  try { invoke('POST', '/v1/juscite.tasks.board/tasks/:id/complete'); } catch (e) { err3 = e; }
  check('anchor/complete-503-queued', 'complete 缺审计 → 503 具名且行保持 queued',
    err3 instanceof RuntimeApiError && err3.status === 503 && store.get(seed.id).status === 'queued');

  // 锚④POST due
  let err4 = null;
  try { invoke('POST', '/v1/juscite.tasks.board/tasks/:id/due', { due: '2030-01-01' }); } catch (e) { err4 = e; }
  check('anchor/due-503-undated', 'due 缺审计 → 503 具名且行零变化',
    err4 instanceof RuntimeApiError && err4.status === 503 && store.get(seed.id).due === null);

  // 锚⑤DELETE remove
  let err5 = null;
  try { invoke('DELETE', '/v1/juscite.tasks.board/tasks/:id'); } catch (e) { err5 = e; }
  check('anchor/remove-503-row-alive', 'remove 缺审计 → 503 具名且行仍在',
    err5 instanceof RuntimeApiError && err5.status === 503 && !!store.get(seed.id));

  check('anchor/final-count', '五面全拒后行数仍 = 直插的 1（零业务变更）', store.count() === 1, String(store.count()));
  store.close();
}

// ---------------------------------------------------------------------------
// 3) 正注入装配回归：写链照常（503 面只属缺位分支）
// ---------------------------------------------------------------------------
console.log('== 3) wired assembly regression: writes flow + audit recorded ==');
{
  const auditKinds = [];
  const { store, module: mod } = createTasksBoardModule({
    dbPath: join(TMP, 'wired.db'),
    auditAppend: (input) => { auditKinds.push(input.kind); return { ok: true }; },
  });
  const routes = new Map();
  mod.apply({
    capabilities: { register() {} },
    routes: { register(r) { routes.set(`${r.method} ${r.path}`, r); } },
  });
  const invoke = (method, path, body, id) => {
    const r = routes.get(`${method} ${path}`);
    return r.handler({}, { params: { id: id ?? 'task_none' }, query: new URLSearchParams() }, body, {});
  };
  const created = invoke('POST', '/v1/juscite.tasks.board/tasks', { title: '正注入待办', due: '2030-06-01' });
  check('wired/post-ok', '正注入 POST /tasks 正常建行', !!created && created.id && created.title === '正注入待办');
  const done = invoke('POST', '/v1/juscite.tasks.board/tasks/:id/complete', undefined, created.id);
  check('wired/complete-ok', '正注入 complete 正常推进 done', !!done && done.status === 'done');
  const updated = invoke('PATCH', '/v1/juscite.tasks.board/tasks/:id', { title: '改题', due: null, caseId: null }, created.id);
  check('wired/patch-ok', '正注入 PATCH 正常', !!updated && updated.title === '改题');
  const dueT = invoke('POST', '/v1/juscite.tasks.board/tasks/:id/due', { due: '2031-02-03' }, created.id);
  check('wired/due-ok', '正注入 due 正常', !!dueT && dueT.due === '2031-02-03');
  const removed = invoke('DELETE', '/v1/juscite.tasks.board/tasks/:id', undefined, created.id);
  check('wired/remove-ok', '正注入 remove 正常删行', !!removed && removed.removed === true && store.count() === 0);
  check('wired/audit-kinds', '五面审计 kind 照落（task.add/toggle/update/due/remove）',
    JSON.stringify(auditKinds) === JSON.stringify(['task.add', 'task.toggle', 'task.update', 'task.due', 'task.remove']), auditKinds.join(','));
  // 校验面不回退：非法体仍 400（capability 在场时顺序照旧——写前检查在场也不吞校验）
  let verr = null;
  try { invoke('POST', '/v1/juscite.tasks.board/tasks', { title: '' }); } catch (e) { verr = e; }
  check('wired/validation-intact', '正注入下校验面照旧（空标题 400）', verr instanceof RuntimeApiError && verr.status === 400);
  store.close();
}

// ---------------------------------------------------------------------------
// 4) 真 Router 分发烟测（mountTasksBoardModule 装配路径 + 缺位 503 端到端）
// ---------------------------------------------------------------------------
console.log('== 4) real-router smoke: unwired 503 end-to-end ==');
{
  const { mountTasksBoardModule } = await import(pathToFileURL(join(BUILD, 'modules', 'tasks-board.js')).href);
  const router = new Router();
  const mounted = mountTasksBoardModule(router, { dbPath: join(TMP, 'smoke.db') });
  let err = null;
  try { call(router, 'POST', '/v1/juscite.tasks.board/tasks', { title: '烟测' }); } catch (e) { err = e; }
  check('smoke/router-503', '真 Router.resolve 分发：缺审计 POST → 503 具名', err instanceof RuntimeApiError && err.status === 503, String(err));
  check('smoke/router-zero-rows', '真 Router 路径同样零落行', mounted.store.count() === 0, String(mounted.store.count()));
  mounted.store.close();
}

// ---------------------------------------------------------------------------
// 5) W 钉：实现面具名
// ---------------------------------------------------------------------------
console.log('== 5) source pins ==');
{
  const src = read(join(RT, 'src', 'modules', 'tasks-board.ts'));
  const callSites = (src.match(/requireAuditWired\(\); \/\/ PIT #63/g) ?? []).length;
  check('pin/five-handlers', '五条写面 handler 首行 requireAuditWired() 全部在位', callSites === 5, String(callSites));
  check('pin/audit-delegates', 'audit() 委托 requireAuditWired（单一消息源）', /const audit = \(kind: string[\s\S]*?requireAuditWired\(\);/.test(src));
  check('pin/helper-first', 'helper 定义先于五 handler（写前检查次序在源码面可见）',
    src.indexOf('const requireAuditWired') < src.indexOf('handler: (_req, _match, body) => {'));
}

process.exit(finish('probe-63-tasks-audit-precondition'));
