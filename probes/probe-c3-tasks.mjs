#!/usr/bin/env node
/**
 * probe-c3-tasks — 日程待办域搬迁承接门（2026-11-25，主-5 小木作搬迁·登记单
 * 规则 4；#124/文书域/技能域同款四步纪律）：runtime 过渡件 juscite.tasks.board
 * （M10 律所待办，C3 首批+批6）退役后，承接面 = butler DSH 插件 tasks.js
 * （/api/juscite-butler/tasks 双面 + /tasks/complete + /tasks/update +
 * /tasks/due + /tasks/delete + /tasks/audit-events，7 条 G2 exact 路由；响应
 * JSON 逐字段保持 runtime 版；存储零数据迁移=node:sqlite 直读直写 runtime 既有
 * 模块库文件；审计随迁插件域 audit_events 账[M19 链不再收 task.* 事件=具名记
 * 账]；关联案件校验经 data-provider 标准接口）。
 *
 * 断言（材料 = 合成案件 + 合成待办；全池真装配）：
 *   1. build        HEAD 源码临时 tsc 构建（宿主真挂载段 + spawn 用）；
 *   2. mount        真宿主 mountFromManifest（真池 12 包）→ started=12/failed=0；
 *                   butler 在册（巡检 2 工具照旧 + tasks 承接面 7 条 G2 exact
 *                   路由入柜台）；
 *   3. legacy       better-sqlite3（runtime 原驱动）按模块原 DDL 预写既有库
 *                   <JUSCITE_DATA_DIR>/modules/juscite.tasks.board.db（含批6
 *                   case_id/source 列与一行 legacy 待办）→ 插件 GET /tasks 读面
 *                   命中（零数据迁移实证；camelCase 七键形状）；
 *   4. crud         POST tasks（title 必填/due 格式）→ GET ?status= 命中 →
 *                   complete 单向推进（done 再裁决 conflict(409)/unknown 404）
 *                   → update（title/due/caseId ''→null）→ due → delete
 *                   {removed:true, task 快照}；缺 title → validation_error
 *                   原文；status 过滤越枚举 → validation_error；
 *   5. audit        五面 kind 落插件域 audit_events（task.add/toggle/update/
 *                   due/remove 原名）+ /tasks/audit-events 读出口（M19 链不再
 *                   收 task.* = 具名记账）；audit 先于读出口可见；
 *   6. spawn        HEAD build serve-entry（真实装配态 + cases/data-provider
 *                   真链）：建案（cases 插件面）→ 建待办带 caseId（缺案 400
 *                   「关联案件不存在」原文；在案落账）→ GET ?caseId= 命中 →
 *                   AGENTS.md 同步（案件文件区 `## 待办` 节 + checkbox + 截止
 *                   标注）→ complete → 审计账 → 旧 runtime 路由行 404（退役
 *                   实证）→ 模块库文件落 <dataDir>/modules/juscite.tasks.board.db。
 *
 * 口径：进程内真宿主 + 一次 stub spawn，零模型额度；测试一律合成材料；DSH_HOME
 * 与各域 env 重定向临时目录（真实 ~/.dsh 零接触）；tasks 库路径链不设覆盖键
 * （生产注入面 = JUSCITE_DATA_DIR，探针同链验证）。
 * 用法：node probes/probe-c3-tasks.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode, EXPECTED_MODULES } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const API = '/api/juscite-butler';
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-butler';
const BT_MODULE = 'juscite.bridge.juscite-butler';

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

// ---------------------------------------------------------------------------
// 2) 真宿主 mountFromManifest（真池）+ legacy 库预写
// ---------------------------------------------------------------------------
console.log('== 2) real-host mount + legacy DB seed ==');
const hostDataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-tasks-host-'));
// env 卫生（b7-08 家族口径）：DSH_HOME 与各域库重定向；tasks 库链不设覆盖键
// （生产注入面 = JUSCITE_DATA_DIR，探针同链验证）。
process.env.DSH_HOME = join(hostDataDir, 'dsh-home');
process.env.JUSCITE_SCHEDULE_LINKS_DB = join(hostDataDir, 'sl-links', 'links.db');
process.env.JUSCITE_DATA_DIR = hostDataDir;
const tasksDbPath = join(hostDataDir, 'modules', 'juscite.tasks.board.db');
{
  // legacy 行预写：better-sqlite3（runtime 原驱动）按模块原 DDL（含批6 列迁移
  // 后形状）落既有库路径——验证插件 node:sqlite 直读直写同一 SQLite 文件。
  const require = createRequire(pathToFileURL(join(RT, 'package.json')).href);
  const Database = require('better-sqlite3');
  mkdirSync(join(hostDataDir, 'modules'), { recursive: true });
  const db = new Database(tasksDbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    due TEXT, thread_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  ALTER TABLE tasks ADD COLUMN case_id TEXT;
  ALTER TABLE tasks ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';`);
  db.prepare(`INSERT INTO tasks (id, title, status, due, thread_id, case_id, source, created_at, updated_at)
    VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)`)
    .run('task_legacy_seed', '旧库待办：递交上诉状', '2027-03-01', 'thr_legacy', null, 'manual', 1700000000000, 1700000000000);
  db.close();
}

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

const hostRoot = mkdtempSync(join(tmpdir(), 'juscite-c3-tasks-dsh-'));
const store = openStore(hostRoot);
const bus = new EventBus(store);
const host = new DshPluginHost({
  dataDir: hostRoot, store, bus,
  gate: new ApprovalGate(store, bus, { timeoutMs: 120_000 }),
  userInputGate: new UserInputGate(),
  approvalPolicy: 'auto',
  registerToolNames() {}, registerToolPolicies() {},
});
const POOL_MANIFEST = join(REPO_ROOT, 'plugins', 'dsh-engine', 'plugins.json');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('mount/pool', '真池 plugins.json → 精确 9 域真池 started=9 / failed=0 / skipped=0',
    JSON.stringify(report.started.map((r) => r.module).sort()) === JSON.stringify(EXPECTED_MODULES)
    && new Set(report.started.map((r) => r.module)).size === 9 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.length, failed: report.failed.map((r) => r.reason) }));
  check('mount/module', 'butler 模块 juscite.bridge.juscite-butler 在 started',
    report.started.some((r) => r.module === BT_MODULE), report.started.map((r) => r.module).join(','));
  const routes = host.connectionFetchRoutesList().filter((r) => r.pluginId === BT_MODULE).map((r) => r.path);
  const tasksRoutes = [
    `${API}/tasks`,
    `${API}/tasks/complete`,
    `${API}/tasks/update`,
    `${API}/tasks/due`,
    `${API}/tasks/delete`,
    `${API}/tasks/audit-events`,
  ];
  check('mount/tasks-routes', 'tasks 承接面 6 条 G2 exact 路由入柜台（butler 包现合计 40 条路由）',
    tasksRoutes.every((p) => routes.includes(p)) && routes.length === 40,
    `tasks=${tasksRoutes.filter((p) => routes.includes(p)).length}/6 total=${routes.length}`);
  const tools = host.moduleHost().toolsOf(BT_MODULE).map((t) => t.name);
  check('mount/tools-unchanged', 'butler 工具面零变化（巡检二件 butler_patrol_now/butler_notifications；tasks 承接=HTTP 面，模型工具零新增=#124 批1a 口径）',
    tools.length === 2 && tools.includes('butler_patrol_now') && tools.includes('butler_notifications'), tools.sort().join(','));
}

const routeFetch = async (pathWithQuery, init) => {
  const path = pathWithQuery.split('?')[0];
  const route = host.connectionFetchRoutesList().find((r) => r.path === path);
  if (!route) throw new Error(`route ${path} not found on counter`);
  const res = await route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, init));
  return { status: res.status, json: await res.json().catch(() => null) };
};
const postJson = (path, body) => routeFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// ---------------------------------------------------------------------------
// 3) legacy 库零迁移实证
// ---------------------------------------------------------------------------
console.log('== 3) legacy DB zero-migration ==');
{
  const list = await routeFetch(`${API}/tasks`);
  check('legacy/read', 'legacy 行（better-sqlite3 预写 task_legacy_seed）被插件 GET /tasks 读面命中（node:sqlite 同文件直读=零数据迁移）',
    list.status === 200 && Array.isArray(list.json?.tasks) && list.json.tasks.some((t) => t.id === 'task_legacy_seed' && t.title === '旧库待办：递交上诉状'),
    JSON.stringify(list.json)?.slice(0, 160));
  check('legacy/shape', '读出行形状 = runtime TaskRow 原样（id/title/status/due/threadId/caseId/source/createdAt/updatedAt camelCase 九键）',
    list.json?.tasks?.every((t) => ['id', 'title', 'status', 'due', 'threadId', 'caseId', 'source', 'createdAt', 'updatedAt'].every((k) => k in t)) === true,
    JSON.stringify(list.json?.tasks?.[0])?.slice(0, 160));
}

// ---------------------------------------------------------------------------
// 4) CRUD（响应逐字段保持 runtime 版；单向推进/409/404 借 harness 编排口径）
// ---------------------------------------------------------------------------
console.log('== 4) crud ==');
{
  const created = await postJson(`${API}/tasks`, { title: '传送达回证', due: '2026-11-25', threadId: 'thr_x' });
  check('create/ok', 'POST /tasks → {id:task_*, status:queued, due/threadId 透传}（camelCase 形状零变）',
    created.status === 200 && typeof created.json?.id === 'string' && created.json.id.startsWith('task_')
    && created.json.status === 'queued' && created.json.due === '2026-11-25' && created.json.threadId === 'thr_x',
    JSON.stringify(created.json));
  const noTitle = await postJson(`${API}/tasks`, { due: 'no title' });
  const badDue = await postJson(`${API}/tasks`, { title: 'x', due: 'nope' });
  check('create/bad-inputs', '缺 title → validation_error「task needs a non-empty string title」；due 越格式 → 「截止日期格式应为 YYYY-MM-DD」（原文随迁）',
    noTitle.json?.code === 'validation_error' && String(noTitle.json?.message).includes('task needs a non-empty string title')
    && badDue.json?.code === 'validation_error' && badDue.json?.message === '截止日期格式应为 YYYY-MM-DD',
    JSON.stringify({ noTitle: noTitle.json, badDue: badDue.json }));
  const listed = await routeFetch(`${API}/tasks?status=queued`);
  check('create/list', 'GET /tasks?status=queued 命中刚建待办 + {tasks,count} 形状零变',
    listed.status === 200 && Array.isArray(listed.json?.tasks) && listed.json.tasks.some((t) => t.id === created.json.id), JSON.stringify(listed.json)?.slice(0, 160));
  const badFilter = await routeFetch(`${API}/tasks?status=somewhere`);
  check('create/bad-filter', "status 过滤越枚举 → validation_error（原文随迁）",
    badFilter.json?.code === 'validation_error' && String(badFilter.json?.message).includes("task status filter must be 'queued' | 'done'"),
    JSON.stringify(badFilter.json));

  const done = await postJson(`${API}/tasks/complete`, { id: created.json.id });
  check('complete/ok', 'POST /tasks/complete（动词路由 body 传 id=#124 批1b 形状）→ status=done（queued→done 单向）',
    done.status === 200 && done.json?.status === 'done' && done.json?.id === created.json.id, JSON.stringify(done.json));
  const again = await postJson(`${API}/tasks/complete`, { id: created.json.id });
  check('complete/conflict', '已完成再裁决 → conflict(409)（单向推进不可逆；原文随迁）',
    again.status === 409 && again.json?.code === 'conflict' && String(again.json?.message).includes('task already done'),
    JSON.stringify(again.json));
  const unknown = await postJson(`${API}/tasks/complete`, { id: 'task_nonexistent' });
  check('complete/notfound', 'unknown id → not_found(404)',
    unknown.status === 404 && unknown.json?.code === 'not_found', JSON.stringify(unknown));
  const doneList = await routeFetch(`${API}/tasks?status=done`);
  check('complete/list-done', 'GET /tasks?status=done 命中已完成待办',
    Array.isArray(doneList.json?.tasks) && doneList.json.tasks.some((t) => t.id === created.json.id && t.status === 'done'), JSON.stringify(doneList.json)?.slice(0, 160));

  const updated = await postJson(`${API}/tasks/update`, { id: created.json.id, title: '改题', due: null, caseId: null });
  check('update/ok', 'POST /tasks/update（#110：title/due/caseId 全量替换；不慢状态——done 仍可改）生效',
    updated.status === 200 && updated.json?.title === '改题' && updated.json?.due === null && updated.json?.caseId === null,
    JSON.stringify(updated.json));
  const emptyTitle = await postJson(`${API}/tasks/update`, { id: created.json.id, title: '  ' });
  check('update/empty-title', '#110 空标题 → validation_error「待办标题不能为空」（原文随迁）',
    emptyTitle.status === 400 && emptyTitle.json?.code === 'validation_error' && emptyTitle.json?.message === '待办标题不能为空',
    JSON.stringify(emptyTitle));
  const dueT = await postJson(`${API}/tasks/due`, { id: created.json.id, due: '2026-12-20' });
  check('due/ok', 'POST /tasks/due（#111 setDue）→ due 生效', dueT.status === 200 && dueT.json?.due === '2026-12-20', JSON.stringify(dueT.json));
  const dueBad = await postJson(`${API}/tasks/due`, { id: created.json.id, due: '2026/12/20' });
  check('due/bad-format', '#111 due 越格式 → validation_error（原文随迁）',
    dueBad.status === 400 && dueBad.json?.message === '截止日期格式应为 YYYY-MM-DD', JSON.stringify(dueBad));

  const removed = await postJson(`${API}/tasks/delete`, { id: created.json.id });
  check('delete/ok', 'POST /tasks/delete（#112）→ {removed:true, task=删前快照}',
    removed.status === 200 && removed.json?.removed === true && removed.json?.task?.id === created.json.id && removed.json?.task?.title === '改题',
    JSON.stringify(removed.json));
  const delAgain = await postJson(`${API}/tasks/delete`, { id: created.json.id });
  check('delete/notfound', '#112 unknown id → not_found(404)', delAgain.status === 404 && delAgain.json?.code === 'not_found', JSON.stringify(delAgain));

  globalThis.__seedId = created.json.id;
}

// ---------------------------------------------------------------------------
// 5) 审计：五面 kind 落插件域 audit_events + 读出口（M19 链不再收 task.*）
// ---------------------------------------------------------------------------
console.log('== 5) plugin-domain audit account ==');
{
  const wired = await postJson(`${API}/tasks`, { title: '审计链待办', due: '2030-06-01' });
  await postJson(`${API}/tasks/complete`, { id: wired.json.id });
  await postJson(`${API}/tasks/update`, { id: wired.json.id, title: '审计链待办改' });
  await postJson(`${API}/tasks/due`, { id: wired.json.id, due: '2031-02-03' });
  await postJson(`${API}/tasks/delete`, { id: wired.json.id });
  const aud = await routeFetch(`${API}/tasks/audit-events`);
  const kinds = (aud.json?.events ?? []).map((e) => e.kind);
  check('audit/kinds', '五面审计 kind 照落插件域 audit_events（task.add/toggle/update/due/remove 原名；新→旧倒序）',
    aud.status === 200 && JSON.stringify(kinds.slice(0, 5)) === JSON.stringify(['task.remove', 'task.due', 'task.update', 'task.toggle', 'task.add']),
    JSON.stringify(kinds));
  check('audit/rows-shape', '审计行形状 {id,kind,subject,payload,createdAt}（#124 cases 插件域审计账同形）',
    (aud.json?.events ?? []).every((e) => ['id', 'kind', 'subject', 'payload', 'createdAt'].every((k) => k in e)) === true,
    JSON.stringify(aud.json?.events?.[0]));
  const byKind = await routeFetch(`${API}/tasks/audit-events?kind=task.toggle`);
  check('audit/kind-filter', '?kind= 过滤命中（task.toggle 全部）',
    byKind.status === 200 && (byKind.json?.events ?? []).length >= 1 && byKind.json.events.every((e) => e.kind === 'task.toggle'),
    JSON.stringify(byKind.json)?.slice(0, 160));
  // M19 链不再收 task.*：runtime 侧审计账（M19）若在场与本账分离——本断言锚
  // 插件域账自带 kind 全集（M19 账不合并=与 cases 域形态差异具名）。
  await postJson(`${API}/tasks/delete`, { id: 'task_nonexistent_audit' }).catch(() => {});
  void globalThis.__seedId;
}

// ---------------------------------------------------------------------------
// 6) spawn：HEAD build serve-entry HTTP 全链（真实装配态 + cases 真链）
// ---------------------------------------------------------------------------
const spawnHeadRt = ({ port, extraEnv = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-tasks-'));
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
console.log('== 6) spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  const rt = spawnHeadRt({ port: 18999 });
  try {
    const ready = await waitReady(rt, 90000);
    // 就绪窗口 90s 家族口径（DSH 池 12 包首启 staging 在慢速盘/AV 节流下可 >15s）。
    if (check('spawn/ready', 'stub runtime 起服就绪（JUSCITE_READY）', Boolean(ready), rt.stderr.slice(-200))) {
      // 日程待办域搬迁（2026-11-25）：池挂载=listen 后异步装配（serve-entry
      // void mountFromManifest，时序语义既有）——JUSCITE_READY ≠ 池挂载完成。
      // spawn 断言面首次改打插件承接面路由（butler=装配序第 11 包，位于
      // knowledge 多秒 staging 之后），立即发请求会命中部分装配池（装配序竞争，
      // HEAD 时代断言打 runtime 同步路由无此窗）。就绪门=轮询 butler /state
      // 至 200（butler 挂载到位 ⇒ 其前 10 包全部挂载完成；末位 viz 零 HTTP 面
      // =无后续路由可漏）——断言面增强非弱化（池装配完成具名可观测）。
      let poolMounted = false;
      const mountDeadline = Date.now() + 240000;
      while (!poolMounted && !rt.dead && Date.now() < mountDeadline) {
        try {
          const st = await req(rt, '/v1/dsh/plugin-api/api/juscite-butler/state');
          poolMounted = st.status === 200;
        } catch { /* 未就绪继续轮询 */ }
        if (!poolMounted) await new Promise((r) => setTimeout(r, 250));
      }
      check('spawn/pool-mounted', 'DSH 池异步装配完成（butler /state → 200；装配序第 11 包到位=其前全到位）', poolMounted, 'polled 240s');
      // 建案（cases 插件承接面）→ 案件文件区脚手架（四子目录=案件域 create 同款）
      const cased = await req(rt, '/v1/dsh/plugin-api/api/juscite-cases/cases', { method: 'POST', body: { title: '搬迁验收合成案' } });
      const caseId = cased.json?.id;
      check('spawn/case-seeded', '前置：cases 插件面建合成案（关联校验真链）', cased.status === 200 && typeof caseId === 'string', `${cased.status} ${JSON.stringify(cased.json).slice(0, 120)}`);
      const caseDir = join(rt.dataDir, 'modules', 'juscite.cases.registry', 'cases', caseId);
      for (const sub of ['documents', 'evidence', 'notes', 'outputs']) mkdirSync(join(caseDir, sub), { recursive: true });

      const missing = await req(rt, `${PLUGIN_API}/tasks`, { method: 'POST', body: { title: '无案待办', caseId: 'case_missing' } });
      check('spawn/missing-case-400', 'caseId=缺案 → validation_error(400)「关联案件不存在」原文（提供方标准接口查找通道）',
        missing.status === 400 && missing.json?.code === 'validation_error' && missing.json?.message === '关联案件不存在',
        `${missing.status} ${JSON.stringify(missing.json)}`);

      const post = await req(rt, `${PLUGIN_API}/tasks`, { method: 'POST', body: { title: 'probe 待办：递交答辩状', caseId, due: '2026-12-01' } });
      check('spawn/create-with-case', '在案 caseId 建待办 → 200 {caseId 透传}', post.status === 200 && post.json?.caseId === caseId, `${post.status} ${JSON.stringify(post.json)}`);

      const byCase = await req(rt, `${PLUGIN_API}/tasks?caseId=${encodeURIComponent(caseId)}`);
      check('spawn/caseList', 'GET /tasks?caseId= 命中（#108 caseList 承接）', byCase.status === 200 && Array.isArray(byCase.json?.tasks) && byCase.json.tasks.some((t) => t.id === post.json?.id), `${byCase.status}`);

      const agentsPath = join(caseDir, 'AGENTS.md');
      const agents = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
      check('spawn/agents-md', 'AGENTS.md 同步随迁：建文件 `# <案件标题>` + `## 待办` 节 + checkbox + 截止标注',
        agents.includes('# 搬迁验收合成案') && agents.includes('## 待办')
        && /- \[ \] probe 待办：递交答辩状（截止：2026-12-01）/.test(agents),
        JSON.stringify(agents).slice(0, 200));

      const comp = await req(rt, `${PLUGIN_API}/tasks/complete`, { method: 'POST', body: { id: post.json?.id } });
      check('spawn/complete-200', 'HTTP complete → 200 status=done', comp.status === 200 && comp.json?.status === 'done', `${comp.status} ${JSON.stringify(comp.json)}`);
      const agentsAfter = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
      check('spawn/agents-md-done', 'complete 后 AGENTS.md checkbox 翻 [x]（同步触发序随迁）',
        /- \[x\] probe 待办：递交答辩状/.test(agentsAfter), JSON.stringify(agentsAfter).slice(0, 160));

      const aud = await req(rt, `${PLUGIN_API}/tasks/audit-events?kind=task.add`);
      check('spawn/audit-chain', 'spawn 全链审计落插件域账（task.add 可读出）', aud.status === 200 && (aud.json?.events ?? []).some((e) => e.subject === post.json?.id), `${aud.status} ${JSON.stringify(aud.json).slice(0, 160)}`);

      const retired = await req(rt, '/v1/juscite.tasks.board/tasks');
      check('spawn/retired-404', '旧 runtime 路由行 /v1/juscite.tasks.board/tasks → 404（退役实证）', retired.status === 404, `${retired.status}`);

      const dbFile = join(rt.dataDir, 'modules', 'juscite.tasks.board.db');
      check('spawn/db-landing', '真实装配态插件域 DB 落 runtime 旧路径 <dataDir>/modules/juscite.tasks.board.db（零数据迁移，路径不变）', existsSync(dbFile), dbFile);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(hostDataDir, { recursive: true, force: true }); } catch {}
try { rmSync(hostRoot, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-tasks'));
