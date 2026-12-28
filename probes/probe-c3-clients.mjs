#!/usr/bin/env node
/**
 * probe-c3-clients — #124 案件域搬迁批1b（主-5 小木作搬迁；登记单规则 4）：客户
 * 名册（原 runtime 模块 juscite.clients.book，M03）承接门。承接面 = cases DSH
 * 插件 /api/juscite-cases/clients*（G2 exact 动词路由形状，响应 JSON 逐字段保持
 * runtime 版）。删除保护软引用 = 插件包内化（原宿主两段式 setCaseRefsLookup
 * 回接随搬迁取消，cases store 直查）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功；
 *   2. mount        真宿主 mountFromManifest（真池 12 包）→ started=12/failed=0；
 *                   clients 四条 exact 路由在册（/clients、/clients/update、
 *                   /clients/delete、/clients/cases）；
 *   3. crud         POST /clients → 回执；GET /clients?limit= 倒序列表；
 *                   POST /clients/update 改档（name/contact/note 子集）；
 *   4. guards       缺 name 400；contact 非串 400；未知 id update/delete 404；
 *   5. refs         建案挂名（POST /cases party=客户名 + party clientName 软引用）
 *                   → GET /clients/cases?id= 软引用列表命中；POST /clients/delete
 *                   有引用 → 409 conflict 具名拒绝（不级联删；caseIds 回显）；
 *                   删引用案件后再删 → deleted:true（保护解除）；
 *   6. dispose+spawn stub runtime HTTP 全链：POST /clients 经 plugin-api 200；
 *                   DB 落 <dataDir>/modules/juscite.clients.book.db（旧路径不变）；
 *                   旧 runtime 路由 404；disposeAll 柜台清空。
 *
 * 口径：纯进程内真宿主 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-clients.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode, EXPECTED_MODULES } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-clients-${process.pid}`);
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
  process.exit(finish('probe-c3-clients'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const CASES_PLUGIN = 'juscite.bridge.juscite-cases';
const API = '/api/juscite-cases';
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-cases';

const hostDataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-clients-host-'));
process.env.JUSCITE_DATA_DIR = hostDataDir;

console.log('== 2) real-host mount ==');
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

const store = openStore(hostDataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const host = new DshPluginHost({
  dataDir: hostDataDir,
  store, bus, gate, userInputGate,
  approvalPolicy: 'auto',
  registerToolNames: () => {},
  registerToolPolicies: () => {},
});

const POOL_MANIFEST = join(REPO_ROOT, 'plugins', 'dsh-engine', 'plugins.json');
const routeOf = (path) => host.connectionFetchRoutesList().find((r) => r.path === path);
const call = async (method, pathWithQuery, body) => {
  const path = pathWithQuery.split('?')[0];
  const route = routeOf(path);
  if (!route) return { noRoute: true };
  const res = await route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
  }));
  return { status: res.status, json: await res.json().catch(() => null) };
};

try {
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('mount/pool', '真池 plugins.json → 精确 9 域真池 started=9 / failed=0 / skipped=0',
    JSON.stringify(report.started.map((r) => r.module).sort()) === JSON.stringify(EXPECTED_MODULES)
    && new Set(report.started.map((r) => r.module)).size === 9 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.length, failed: report.failed.map((r) => r.reason).slice(0, 3) }));
} catch (err) {
  check('mount/pool', '真宿主装配抛错（具名不静默）', false, String(err?.stack ?? err).slice(0, 300));
}
{
  const clientRoutes = host.connectionFetchRoutesList().filter((r) => r.pluginId === CASES_PLUGIN && r.path.startsWith(`${API}/clients`)).map((r) => r.path);
  const expectedClientRoutes = [
    `${API}/clients`, `${API}/clients/update`, `${API}/clients/delete`, `${API}/clients/cases`,
    `${API}/clients/facts`, `${API}/clients/meta`, `${API}/clients/profiles`, `${API}/clients/profile`,
    `${API}/clients/link`, `${API}/clients/export`, `${API}/clients/cross-case-search`,
    `${API}/clients/parse-preview`, `${API}/clients/email-check`, `${API}/clients/contacts/batch`,
  ];
  check('mount/client-routes', 'clients 14 条 exact 路由在册（原 4 条 /clients[/update|/delete|/cases] + 客户档案/事实/跨案检索/邮箱重检/通讯录批导 10 条）',
    clientRoutes.length === 14 && expectedClientRoutes.every((p) => clientRoutes.includes(p)),
    JSON.stringify(clientRoutes));
}

console.log('== 3) crud ==');
let clId = null;
{
  const created = await call('POST', `${API}/clients`, { name: '客户甲', contact: '13800000000', note: '合成客户' });
  clId = created?.json?.id ?? null;
  check('crud/create', 'POST /clients → 回执 {id, name, contact, note}', typeof clId === 'string' && created?.json?.name === '客户甲' && created?.json?.contact === '13800000000',
    JSON.stringify(created?.json ?? created).slice(0, 140));
  const noName = await call('POST', `${API}/clients`, { contact: 'x' });
  check('crud/guard-name', '缺 name → validation_error(400)', noName?.json?.code === 'validation_error' && noName?.status === 400, '');
  const badContact = await call('POST', `${API}/clients`, { name: 'x', contact: 123 });
  check('crud/guard-contact', 'contact 非串 → validation_error(400)', badContact?.json?.code === 'validation_error' && badContact?.status === 400, '');
  await call('POST', `${API}/clients`, { name: '客户乙' });
  const list = await call('GET', `${API}/clients?limit=10`);
  check('crud/list', 'GET /clients?limit= → 倒序列表 2 条（新者在前）',
    list?.json?.count === 2 && list?.json?.clients?.[0]?.name === '客户乙', JSON.stringify({ count: list?.json?.count }));
  const upd = await call('POST', `${API}/clients/update`, { id: clId, contact: null, note: '改注' });
  check('crud/update', 'POST /clients/update → 子集改档（contact 置 null+note 改）',
    upd?.json?.contact === null && upd?.json?.note === '改注' && upd?.json?.name === '客户甲', JSON.stringify(upd?.json ?? upd).slice(0, 140));
  const miss = await call('POST', `${API}/clients/update`, { id: 'client_nope', name: 'x' });
  check('crud/update-404', '未知 id → 404', miss?.json?.code === 'not_found' && miss?.status === 404, '');
}

console.log('== 4) refs + delete protection ==');
{
  // 建案挂名：cases.party=客户甲 + party 行 client_name 软引用
  const c = await call('POST', `${API}/cases`, { title: '客户甲的案件', party: '客户甲' });
  const caseId = c?.json?.id;
  await call('POST', `${API}/parties/add`, { caseId, name: '客户甲', clientName: '客户甲' });
  const refs = await call('GET', `${API}/clients/cases?id=${encodeURIComponent(clId)}`);
  check('refs/client-cases', 'GET /clients/cases?id= → 软引用列表命中（party/case_party 双路）',
    refs?.json?.count === 1 && refs?.json?.caseIds?.[0] === caseId && refs?.json?.clientName === '客户甲',
    JSON.stringify(refs?.json ?? refs).slice(0, 140));
  const blocked = await call('POST', `${API}/clients/delete`, { id: clId });
  check('refs/delete-409', '有案件软引用 → 409 conflict 具名拒绝（不级联删；caseIds 回显）',
    blocked?.json?.code === 'conflict' && blocked?.status === 409 && Array.isArray(blocked?.json?.caseIds) && blocked.json.caseIds[0] === caseId,
    JSON.stringify(blocked?.json ?? blocked).slice(0, 160));
  const still = await call('GET', `${API}/clients/cases?id=${encodeURIComponent(clId)}`);
  check('refs/no-cascade', '拒删后客户与引用原样（不级联删）', still?.json?.count === 1, `count=${still?.json?.count}`);
  // P13-W17 K0461 回收站契约：/cases/delete 软删入回收站（可原样恢复，故仍保留客户引用保护 409），/cases/purge 物理删除后保护解除
  await call('POST', `${API}/cases/delete`, { id: caseId });
  const stillProtectedInTrash = await call('POST', `${API}/clients/delete`, { id: clId });
  await call('POST', `${API}/cases/purge`, { id: caseId });
  const deleted = await call('POST', `${API}/clients/delete`, { id: clId });
  check('refs/delete-after-unref', '软删入回收站仍保 409 引用保护（防恢复悬空），/cases/purge 物理删引用案件后 → deleted:true（保护解除）',
    stillProtectedInTrash?.status === 409 && stillProtectedInTrash?.json?.code === 'conflict'
    && deleted?.json?.deleted === true && deleted?.json?.id === clId, JSON.stringify({ trash409: stillProtectedInTrash?.status, deleted: deleted?.json ?? deleted }).slice(0, 140));
  const gone = await call('POST', `${API}/clients/delete`, { id: clId });
  check('refs/delete-404', '再删同 id → 404', gone?.json?.code === 'not_found' && gone?.status === 404, '');
}

console.log('== 5) dispose + spawn: HTTP full chain ==');
{
  host.disposeAll();
  const routesLeft = host.connectionFetchRoutesList().length;
  check('dispose/restore', 'disposeAll 后 G2 柜台清空', routesLeft === 0, `left=${routesLeft}`);

  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18999', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18999', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  try {
    const ready = await waitReady(rt, 90000);
    const deadline = Date.now() + 240000;
    while (ready && !rt.dead && !rt.stderr.includes('dsh plugins ready: phase=final') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
    }
    if (check('spawn/ready', 'stub runtime 起服就绪且 14 插件池挂载完成（JUSCITE_READY + phase=final）', Boolean(ready && rt.stderr.includes('dsh plugins ready: phase=final') && !rt.dead), rt.stderr.slice(-240))) {
      const post = await req(rt, `${PLUGIN_API}/clients`, { method: 'POST', body: { name: 'spawn 客户' } });
      check('spawn/create-200', 'HTTP POST /v1/dsh/plugin-api/api/juscite-cases/clients → 200 {id, name}',
        post.status === 200 && typeof post.json?.id === 'string' && post.json?.name === 'spawn 客户', `${post.status} ${JSON.stringify(post.json).slice(0, 120)}`);
      const list = await req(rt, `${PLUGIN_API}/clients`);
      check('spawn/list', 'HTTP GET /clients 命中', list.status === 200 && list.json?.count === 1, `${list.status} ${JSON.stringify(list.json).slice(0, 100)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.clients.book.db');
      check('spawn/db-landing', 'DB 落 runtime 旧路径 <dataDir>/modules/juscite.clients.book.db（零数据迁移）', existsSync(dbFile), dbFile);
      const retired = await req(rt, '/v1/juscite.clients.book/clients');
      check('spawn/retired-404', '旧 runtime 路由行 → 404（退役实证）', retired.status === 404, `${retired.status}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(hostDataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-clients'));
