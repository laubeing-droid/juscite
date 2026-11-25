#!/usr/bin/env node
/**
 * probe-63-tasks-audit-precondition — PIT #63（RV-16）验收面（日程待办域搬迁
 * 2026-11-25 改锚）：tasks 审计 sink 预条件在 butler DSH 插件 tasks.js 承接面
 * 的形态。
 *
 * 票面语义与改锚记账（诚实边界，不冒充等价）：
 *   - runtime 形态：createTasksBoardModule 缺 auditAppend 注入 = 写前 503
 *     capability_unavailable 具名拒写（批5-02 W1 fail-fast，基线 CONFIRMED_
 *     DEVIATION 修复）。**该缺位态在承接面为结构保证不可复现**：审计 sink =
 *     同一库句柄（tasks 库内 audit_events 表），挂载即在场，不存在「缺位」；
 *     挂载期 fail-closed（存储定位链全链无着落 = 具名抛错、不开第二份数据面）
 *     已拒掉无库面——PIT #63「缺能力条件在任何业务变更之前拒绝」由挂载门槛
 *     结构性兑现（#124 案件域搬迁审计随迁同口径）。
 *   - 承接面仍钉两条硬边界：①挂载 fail-closed（无定位链 → 挂载具名失败，业务
 *     零可达）；②落链异常 = 该写请求具名 500 且行为与 runtime 声明一致（业务
 *     行先落行后审计的原序保持——跨账非原子边界声明随迁；同文件后语义更强但
 *     契约不额外主张）；③校验面不回退（非法体 400 照旧）。
 *
 * 被测面：HEAD 源码临时 tsc 构建宿主 → 真编译产物 DshPluginHost 挂载 butler
 * 包（单包清单；存储定位链可注入/可拔除两态）→ G2 柜台 fetch 直驱（零外网
 * 零凭据；测试一律合成材料）。
 *
 * 运行：node probes/probe-63-tasks-audit-precondition.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
const POOL = join(REPO_ROOT, 'plugins', 'dsh-engine');
const BT_MODULE = 'juscite.bridge.juscite-butler';
const API = '/api/juscite-butler';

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

const imp = (p) => import(pathToFileURL(join(BUILD, p)).href);
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

const mkHost = (dataDir) => {
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  return new DshPluginHost({
    dataDir, store, bus,
    gate: new ApprovalGate(store, bus, { timeoutMs: 60_000 }),
    userInputGate: new UserInputGate(),
    approvalPolicy: 'auto',
    registerToolNames() {}, registerToolPolicies() {},
  });
};
const routeFetch = async (hostRt, pathWithQuery, init) => {
  const path = pathWithQuery.split('?')[0];
  const route = hostRt.connectionFetchRoutesList().find((r) => r.path === path);
  if (!route) return { status: 404, json: null };
  const res = await route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, init));
  return { status: res.status, json: await res.json().catch(() => null) };
};
const postJson = (hostRt, path, body) => routeFetch(hostRt, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const TMP = mkdtempSync(join(tmpdir(), 'probe63-'));
const butlerSource = join(POOL, 'butler');
const butlerManifest = join(TMP, 'butler-manifest.json');
writeFileSync(butlerManifest, JSON.stringify({ version: 1, plugins: [{ source: butlerSource }] }));

// ---------------------------------------------------------------------------
// 2) 挂载 fail-closed：存储定位链全链无着落 = 挂载具名失败（业务零可达）
// ---------------------------------------------------------------------------
console.log('== 2) mount fail-closed: unresolved storage chain ==');
{
  const savedDataDir = process.env.JUSCITE_DATA_DIR;
  delete process.env.JUSCITE_DATA_DIR;
  delete process.env.JUSCITE_TASKS_BOARD_DB;
  const bareData = mkdtempSync(join(tmpdir(), 'probe63-bare-'));
  const bare = mkHost(bareData);
  const report = await bare.mountFromManifest(butlerManifest);
  const failedRows = report.failed.filter((r) => r.module === BT_MODULE);
  check('failclosed/mount-named', '无定位链（config/env 全缺）挂载 → butler 具名 failed（fail-closed，不开第二份数据面；PIT #63 前置条件由挂载门槛结构性兑现）',
    report.started.length === 0 && failedRows.length === 1 && String(failedRows[0]?.reason).includes('tasks board storage location unresolved'),
    JSON.stringify(report.failed.map((r) => r.reason)));
  check('failclosed/business-unreachable', '挂载失败态业务面零可达（G2 柜台无 /tasks 路由）',
    bare.connectionFetchRoutesList().every((r) => !r.path.startsWith(`${API}/tasks`)),
    JSON.stringify(bare.connectionFetchRoutesList().map((r) => r.path)));
  try { bare.disposeAll(); } catch { /* disposable */ }
  if (savedDataDir !== undefined) process.env.JUSCITE_DATA_DIR = savedDataDir;
  try { rmSync(bareData, { recursive: true, force: true }); } catch {}
}

// ---------------------------------------------------------------------------
// 3) 正常挂载回归：写链照常 + 审计落账 + 校验面不回退
// ---------------------------------------------------------------------------
console.log('== 3) wired regression: writes flow + audit recorded + validation intact ==');
{
  const dataDir = join(TMP, 'wired-data');
  process.env.JUSCITE_DATA_DIR = dataDir;
  process.env.JUSCITE_TASKS_BOARD_DB = join(TMP, 'wired-tasks.db');
  delete process.env.JUSCITE_RUNTIME_URL; // 无案路径：零回环依赖
  const host = mkHost(mkdtempSync(join(tmpdir(), 'probe63-wired-host-')));
  const report = await host.mountFromManifest(butlerManifest);
  if (!check('wired/mount', '正常定位链挂载 → butler started', report.started.some((r) => r.module === BT_MODULE), JSON.stringify(report.failed.map((r) => r.reason)))) {
    process.exit(finish('probe-63-tasks-audit-precondition'));
  }

  const created = await postJson(host, `${API}/tasks`, { title: '正注入待办', due: '2030-06-01' });
  check('wired/post-ok', '正注入 POST /tasks 正常建行', created.status === 200 && created.json?.id && created.json?.title === '正注入待办', JSON.stringify(created.json));
  const done = await postJson(host, `${API}/tasks/complete`, { id: created.json.id });
  check('wired/complete-ok', '正注入 complete 正常推进 done', done.status === 200 && done.json?.status === 'done', JSON.stringify(done.json));
  const updated = await postJson(host, `${API}/tasks/update`, { id: created.json.id, title: '改题', due: null, caseId: null });
  check('wired/update-ok', '正注入 update 正常（#110 全量替换）', updated.status === 200 && updated.json?.title === '改题', JSON.stringify(updated.json));
  const dueT = await postJson(host, `${API}/tasks/due`, { id: created.json.id, due: '2031-02-03' });
  check('wired/due-ok', '正注入 due 正常', dueT.status === 200 && dueT.json?.due === '2031-02-03', JSON.stringify(dueT.json));
  const removed = await postJson(host, `${API}/tasks/delete`, { id: created.json.id });
  check('wired/remove-ok', '正注入 remove 正常删行', removed.status === 200 && removed.json?.removed === true, JSON.stringify(removed.json));

  const aud = await routeFetch(host, `${API}/tasks/audit-events`);
  const kinds = (aud.json?.events ?? []).map((e) => e.kind);
  check('wired/audit-kinds', '五面审计 kind 照落（task.add/toggle/update/due/remove 原名，插件域 audit_events 账）',
    JSON.stringify(kinds.slice(0, 5)) === JSON.stringify(['task.remove', 'task.due', 'task.update', 'task.toggle', 'task.add']), JSON.stringify(kinds));

  const verr = await postJson(host, `${API}/tasks`, { title: '' });
  check('wired/validation-intact', '校验面不回退（空标题 400 具名）', verr.status === 400 && verr.json?.code === 'validation_error', JSON.stringify(verr));

  // ---------------------------------------------------------------------------
  // 4) 落链异常线：audit sink 破坏 → 该写请求具名 500（原序：业务行先落）
  // ---------------------------------------------------------------------------
  console.log('== 4) audit-sink failure: named 500 (cross-ledger non-atomic declared) ==');
  const { DatabaseSync } = await import('node:sqlite');
  {
    const db = new DatabaseSync(process.env.JUSCITE_TASKS_BOARD_DB);
    db.exec('DROP TABLE audit_events');
    db.close();
  }
  const boom = await postJson(host, `${API}/tasks`, { title: '审计爆炸线' });
  check('sinkfail/named-500', 'audit sink 破坏（audit_events 表缺）→ 该写请求具名 500（落链异常原样上抛）',
    boom.status === 500 && boom.json?.code === 'internal_error' && String(boom.json?.message).includes('audit_events'),
    JSON.stringify(boom));
  const db2 = new DatabaseSync(process.env.JUSCITE_TASKS_BOARD_DB);
  const rowAfter = db2.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
  db2.close();
  check('sinkfail/business-row-landed', '原序保持：业务行已落（runtime 跨账非原子边界声明随迁——批5-02 W1 边界注释原文，同文件后语义更强但契约不额外主张）',
    rowAfter >= 1, String(rowAfter));
  // 恢复表（宿主处置前不残留坏 sink）
  {
    const db = new DatabaseSync(process.env.JUSCITE_TASKS_BOARD_DB);
    db.exec('CREATE TABLE IF NOT EXISTS audit_events (id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT, payload_json TEXT, created_at INTEGER NOT NULL)');
    db.close();
  }
  host.disposeAll();
}

// ---------------------------------------------------------------------------
// 5) W 钉：实现面具名（承接面源码）
// ---------------------------------------------------------------------------
console.log('== 5) source pins ==');
{
  const src = readFileSync(join(POOL, 'butler', 'tasks.js'), 'utf8');
  const callSites = (src.match(/svc\.audit\(/g) ?? []).length;
  check('pin/five-audit-sites', '五条写面 audit 落点全在位（add/toggle/update/due/remove）', callSites === 5, String(callSites));
  check('pin/audit-account', '审计 sink = 同库 audit_events 表（挂载即在场，缺位态结构性不可复现的兑现面）',
    src.includes('CREATE TABLE IF NOT EXISTS audit_events') && src.includes("INSERT INTO audit_events"), '');
  check('pin/failclosed-mount', '挂载 fail-closed 具名（定位链全缺 → storage_unresolved 抛）',
    src.includes('tasks board storage location unresolved') && src.includes('fail-closed'), '');
}

try { rmSync(TMP, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-63-tasks-audit-precondition'));
