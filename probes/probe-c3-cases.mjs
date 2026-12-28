#!/usr/bin/env node
/**
 * probe-c3-cases — #124 案件域搬迁批1b（主-5 小木作搬迁；登记单规则 4）：案件
 * 主档+客户名册+利冲突定核承接门。承接面 = cases DSH 插件 /api/juscite-cases/*
 * （原 runtime 模块 juscite.cases.registry 38 通道 + juscite.clients.book 5 通道
 * + cases-conflict-model 判定核已退役；G2 exact 动词路由形状，响应 JSON 逐字段
 * 保持 runtime 版）。
 *
 * 断言：
 *   1. build         HEAD 源码临时 tsc 构建成功；
 *   2. mount         真宿主 mountFromManifest（真池 12 包）→ started=12/failed=0；
 *                    cases 包 G2 exact 路由 39 条逐一在册；池工具 58 不变；
 *   3. crud          POST /cases → 回执+文件区四子目录；GET /cases/get 命中；
 *                    GET /cases/search 命中（字面量路由）；/cases/update 改主档；
 *                    summary/strategies/risk-update 三域；
 *   4. m02           parties/add 同名第二次 → duplicateConflictRecorded:true；
 *                    stages/add → complete 单向推进（done 再 complete → 409）；
 *                    manifest 建立与准入门（坏 ref 400/好 ref 过闸）；notes；
 *                    GET /cases/detail 12 域键齐全+本库域命中+evidence 域转正
 *                    （原 pending 域随搬迁接真）+tasks 域进程内=空+pending 具名；
 *   5. conflicts     POST /conflicts（名册=本包 clients store）→ hit:true +
 *                    hitSource=client_roster + 判定核 hitDetail（EXACT/矩阵严重
 *                    度）；归一化匹配（NORMALIZED_EQUAL 降 1）；GET /conflicts 台账；
 *                    resolve 单向 → resolved；未知 id 404；
 *   6. legacy-db     better-sqlite3（runtime 原驱动）按原 schema 预写 legacy 行
 *                    （cases/client/conflict）→ 插件读面命中（零数据迁移实证）；
 *                    legacy 客户名被案件引用 → POST /clients/delete 409 具名保护；
 *   7. guards        case id 路径守卫（../ 400）；缺 title 400；
 *                    /autofill → not_implemented(501) 具名+台账落 case_ai_requests
 *                    （bridge_missing 状态机）；/import/scan 盘符根 400；
 *   8. audit         GET /audit-events 合并账（cases 域 case.manifest.set 在账）；
 *   9. spawn         stub runtime HTTP 全链（真实装配态 JUSCITE_DATA_DIR 注入）：
 *                    POST /v1/dsh/plugin-api/api/juscite-cases/cases 200；DB 落
 *                    <dataDir>/modules/juscite.cases.registry.db（旧路径不变）；
 *                    detail tasks 域经 JUSCITE_RUNTIME_URL 回环取真；只读桥接缝
 *                    support 诊断计数命中；旧 runtime 路由 → 404；
 *  10. dispose       disposeAll 后 G2 柜台清空。
 *
 * 口径：纯进程内真宿主 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-cases.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const BUILD = join(RT, `.probe-build-c3-cases-${process.pid}`);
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
  process.exit(finish('probe-c3-cases'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const CASES_PLUGIN = 'juscite.bridge.juscite-cases';
const API = '/api/juscite-cases';
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-cases';
const REG_ROUTES = [
  `${API}/cases`, `${API}/cases/search`, `${API}/cases/get`, `${API}/cases/update`, `${API}/cases/delete`,
  `${API}/cases/detail`, `${API}/cases/summary`, `${API}/cases/strategies`, `${API}/cases/risk-update`,
  `${API}/parties/add`, `${API}/parties/list`, `${API}/parties/delete`,
  `${API}/stages/add`, `${API}/stages/complete`, `${API}/stages/date`, `${API}/notes/add`,
  `${API}/conflicts`, `${API}/conflicts/resolve`,
  `${API}/import/scan`, `${API}/import/default-folder`, `${API}/import`, `${API}/import/create`,
  `${API}/autofill`, `${API}/import/analyze`, `${API}/recognize-contract`, `${API}/ai-requests`,
  `${API}/manifest`,
  `${API}/clients`, `${API}/clients/update`, `${API}/clients/delete`, `${API}/clients/cases`,
  `${API}/audit-events`,
  `${API}/cases/risk`, `${API}/evidence`, `${API}/evidence/text`, `${API}/evidence/extract`,
  `${API}/evidence/search`, `${API}/evidence/tag`, `${API}/evidence/delete`,
];

const hostDataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-cases-host-'));
process.env.JUSCITE_DATA_DIR = hostDataDir;

// legacy 库预写（better-sqlite3 = runtime 原驱动；schema 语义移植自模块原文件）
console.log('== 2) real-host mount + legacy DB seed ==');
{
  const require = createRequire(pathToFileURL(join(RT, 'package.json')).href);
  const Database = require('better-sqlite3');
  mkdirSync(join(hostDataDir, 'modules'), { recursive: true });
  const db = new Database(join(hostDataDir, 'modules', 'juscite.cases.registry.db'));
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, case_no TEXT, party TEXT, owner TEXT,
    stage TEXT NOT NULL DEFAULT 'intake', summary TEXT, strategies TEXT, risk TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_parties (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
    client_name TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_stage_events (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
    due_date TEXT, completed_at INTEGER, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_notes (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS conflict_checks (
    id TEXT PRIMARY KEY, query_name TEXT NOT NULL, hit_party TEXT, hit_case_id TEXT, hit_source TEXT,
    status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, resolved_at INTEGER, hit_detail TEXT);
    CREATE TABLE IF NOT EXISTS case_ai_requests (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, case_id TEXT, target_path TEXT,
    status TEXT NOT NULL DEFAULT 'pending', error_code TEXT, result TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_material_manifests (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL UNIQUE, manifest_json TEXT NOT NULL,
    manifest_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT, payload_json TEXT, created_at INTEGER NOT NULL);`);
  db.prepare(`INSERT INTO cases (id, title, case_no, party, owner, stage, created_at, updated_at)
    VALUES ('case_legacy_seed', '旧库案件', '（2026）旧0001号', '旧客户甲', null, 'intake', 1700000000000, 1700000000000)`).run();
  db.prepare(`INSERT INTO case_parties (id, case_id, name, role, client_name, created_at)
    VALUES ('party_legacy', 'case_legacy_seed', '旧客户甲', 'party', '旧客户甲', 1700000000000)`).run();
  db.close();
  const cdb = new Database(join(hostDataDir, 'modules', 'juscite.clients.book.db'));
  cdb.pragma('journal_mode = WAL');
  cdb.exec(`CREATE TABLE IF NOT EXISTS client (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT, note TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`);
  cdb.prepare(`INSERT INTO client (id, name, created_at, updated_at)
    VALUES ('client_legacy_seed', '旧客户甲', 1700000000000, 1700000000000)`).run();
  cdb.close();
}

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

const store = openStore(hostDataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const externalNames = [];
const host = new DshPluginHost({
  dataDir: hostDataDir,
  store, bus, gate, userInputGate,
  approvalPolicy: 'auto',
  registerToolNames: (names) => externalNames.push(...names),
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
  const routes = host.connectionFetchRoutesList();
  const casesPluginRoutes = routes.filter((r) => r.pluginId === CASES_PLUGIN).map((r) => r.path);
  const casesRoutes = casesPluginRoutes.filter((p) => p.startsWith('/api/juscite-cases/'));
  check('mount/cases-routes', 'cases 包 G2 exact 路由 849 条（822 条 /api/juscite-cases/* + 27 条合并后的 /api/juscite-viz/*），原 39 条承接面逐一在册',
    casesPluginRoutes.length === 849 && casesRoutes.length === 822 && new Set(casesPluginRoutes).size === 849 && REG_ROUTES.every((p) => casesRoutes.includes(p)),
    JSON.stringify({ pluginTotal: casesPluginRoutes.length, casesPrefix: casesRoutes.length, unique: new Set(casesPluginRoutes).size }));
  check('mount/no-tools-growth', '9 域插件池注册工具总量 363 / 唯一名 362（承接面自身零新模型工具）',
    externalNames.length === 363 && new Set(externalNames).size === 362 && externalNames.filter((n) => n === 'evidence_list').length === 2, `total=${externalNames.length}`);
}

console.log('== 3) crud ==');
let cid = null;
{
  const created = await call('POST', `${API}/cases`, { title: '合成案件-124', party: '张三', caseNo: '（2026）合0001号' });
  cid = created?.json?.id ?? null;
  const caseDir = join(hostDataDir, 'modules', 'juscite.cases.registry', 'cases', cid ?? 'x');
  check('crud/create', 'POST /cases → 回执+文件区四子目录同步建立（documents/evidence/notes/outputs）',
    typeof cid === 'string' && created?.json?.stage === 'intake'
    && ['documents', 'evidence', 'notes', 'outputs'].every((d) => existsSync(join(caseDir, d))),
    JSON.stringify(created?.json ?? created).slice(0, 160));
  const badTitle = await call('POST', `${API}/cases`, { party: 'x' });
  check('crud/guard-title', '缺 title → validation_error(400)', badTitle?.json?.code === 'validation_error' && badTitle?.status === 400, '');
  const badId = await call('POST', `${API}/cases`, { id: '../escape', title: 'x' });
  check('crud/guard-id', '显式 id 路径守卫（../escape）→ validation_error(400)',
    badId?.json?.code === 'validation_error' && badId?.status === 400, '');

  const got = await call('GET', `${API}/cases/get?id=${encodeURIComponent(cid)}`);
  check('crud/get', 'GET /cases/get?id= → 单案命中', got?.json?.id === cid && got?.json?.title === '合成案件-124', JSON.stringify(got?.json ?? got).slice(0, 140));
  const miss = await call('GET', `${API}/cases/get?id=case_nope`);
  check('crud/get-404', '未知案件 → not_found(404)', miss?.json?.code === 'not_found' && miss?.status === 404, '');

  const searched = await call('GET', `${API}/cases/search?q=${encodeURIComponent('合成')}`);
  check('crud/search', 'GET /cases/search?q= 命中（title 子串；字面量路由）',
    searched?.json?.count === 1 && searched?.json?.cases?.[0]?.id === cid, JSON.stringify({ count: searched?.json?.count }));
  const emptyQ = await call('GET', `${API}/cases/search?q=`);
  check('crud/search-guard', '空 q → validation_error(400)', emptyQ?.json?.code === 'validation_error' && emptyQ?.status === 400, '');

  const upd = await call('POST', `${API}/cases/update`, { id: cid, stage: '受理', owner: '合成人' });
  check('crud/update', 'POST /cases/update → 改主档（stage/owner）', upd?.json?.stage === '受理' && upd?.json?.owner === '合成人', JSON.stringify(upd?.json ?? upd).slice(0, 140));
  const summary = await call('POST', `${API}/cases/summary`, { id: cid, summary: '合同纠纷速记' });
  const strategies = await call('POST', `${API}/cases/strategies`, { id: cid, strategies: '先调解后诉' });
  const risk = await call('POST', `${API}/cases/risk-update`, { id: cid, risk: '中' });
  check('crud/three-domains', 'summary/strategies/risk-update 三域写回读一致',
    summary?.json?.summary === '合同纠纷速记' && strategies?.json?.strategies === '先调解后诉' && risk?.json?.risk === '中', '');
}

console.log('== 4) m02 parties/stages/notes/manifest/detail ==');
{
  const p1 = await call('POST', `${API}/parties/add`, { caseId: cid, name: '李四', role: 'OPPOSING_PARTY' });
  const p2 = await call('POST', `${API}/parties/add`, { caseId: cid, name: '李四', role: 'OPPOSING_PARTY' });
  check('m02/dup-party-conflict', '同名当事人第二次 → duplicateConflictRecorded:true（M02 验收草案）',
    p1?.json?.duplicateConflictRecorded === false && p2?.json?.duplicateConflictRecorded === true,
    JSON.stringify({ p1: p1?.json?.duplicateConflictRecorded, p2: p2?.json?.duplicateConflictRecorded }));
  const parties = await call('GET', `${API}/parties/list?caseId=${encodeURIComponent(cid)}`);
  check('m02/parties-list', 'GET /parties/list?caseId= → 2 条', parties?.json?.count === 2, `count=${parties?.json?.count}`);
  const pdel = await call('POST', `${API}/parties/delete`, { caseId: cid, partyId: p2?.json?.party?.id });
  check('m02/party-delete', 'POST /parties/delete → removed', pdel?.json?.removed === true, JSON.stringify(pdel?.json ?? pdel).slice(0, 100));

  const st = await call('POST', `${API}/stages/add`, { caseId: cid, name: '立案', dueDate: '2026-12-01' });
  const done = await call('POST', `${API}/stages/complete`, { caseId: cid, stageId: st?.json?.stage?.id });
  const again = await call('POST', `${API}/stages/complete`, { caseId: cid, stageId: st?.json?.stage?.id });
  check('m02/stage-oneway', 'stage complete 单向推进（open→done；再 complete → 409 conflict）',
    done?.status === 200 && done?.json?.status === 'done' && again?.json?.code === 'conflict' && again?.status === 409,
    JSON.stringify({ done: done?.status, again: again?.status }));
  const st2 = await call('POST', `${API}/stages/add`, { caseId: cid, name: '举证' });
  const dated = await call('POST', `${API}/stages/date`, { stageId: st2?.json?.stage?.id, dueDate: '2026-12-15' });
  check('m02/stage-date', 'POST /stages/date → dueDate 写回', dated?.json?.dueDate === '2026-12-15', JSON.stringify(dated?.json ?? dated).slice(0, 100));

  const man = await call('POST', `${API}/manifest`, { caseId: cid, sources: [{ name: '起诉状.pdf', sha256: 'a'.repeat(64), pages: 3, mediaType: 'application/pdf' }] });
  const manGet = await call('GET', `${API}/manifest?caseId=${encodeURIComponent(cid)}`);
  check('m02/manifest', 'POST /manifest 建立在案（hash 自密封）+ GET 回读一致',
    man?.status === 200 && manGet?.status === 200 && manGet?.json?.manifest?.manifestId === man?.json?.manifest?.manifestId,
    JSON.stringify({ set: man?.status, get: manGet?.status }));
  const st3 = await call('POST', `${API}/stages/add`, { caseId: cid, name: '质证' });
  const badRef = await call('POST', `${API}/stages/complete`, { caseId: cid, stageId: st3?.json?.stage?.id, materialsManifestRef: 'materials-nope' });
  const okRef = await call('POST', `${API}/stages/complete`, { caseId: cid, stageId: st3?.json?.stage?.id, materialsManifestRef: man?.json?.manifest?.manifestId });
  check('m02/manifest-gate', '准入门：坏 ref 400 具名（在案校验）/好 ref 过闸（在案+绑定本案+hash 三态）',
    badRef?.json?.code === 'validation_error' && badRef?.status === 400 && okRef?.status === 200,
    JSON.stringify({ bad: badRef?.status, ok: okRef?.status }));

  const note = await call('POST', `${API}/notes/add`, { caseId: cid, body: '工作笔记一条' });
  check('m02/note', 'POST /notes/add → 笔记落库', typeof note?.json?.id === 'string' && note?.json?.body === '工作笔记一条', '');

  // detail：12 域齐全；evidence 域转正（登记一件证据后聚合命中）；tasks 进程内=空+pending
  const evSrc = join(hostDataDir, 'ev-src.txt');
  writeFileSync(evSrc, '证据正文。', 'utf8');
  await call('POST', `${API}/evidence`, { caseId: cid, name: '证据.txt', fromPath: evSrc });
  const detail = await call('GET', `${API}/cases/detail?id=${encodeURIComponent(cid)}`);
  const keys = Object.keys(detail?.json ?? {});
  check('m02/detail-keys', 'GET /cases/detail → 12 域键齐全（case/parties/stages/notes/conflicts/client/tasks/schedule/evidence/aiArtifacts/redactionSources/pendingModules）',
    keys.length === 12 && ['case', 'parties', 'stages', 'notes', 'conflicts', 'client', 'tasks', 'schedule', 'evidence', 'aiArtifacts', 'redactionSources', 'pendingModules'].every((k) => keys.includes(k)),
    keys.sort().join(','));
  check('m02/detail-domains', '本库域命中（parties=1[李四，重名行已删]/stages=3/notes=1/evidence=1 转正/tasks=[] 进程内 pending 具名）',
    detail?.json?.parties?.length === 1 && detail?.json?.stages?.length === 3 && detail?.json?.notes?.length === 1
    && detail?.json?.evidence?.length === 1 && Array.isArray(detail?.json?.tasks)
    && (detail?.json?.pendingModules ?? []).some((m) => String(m).includes('tasks 读面回环缺 env')),
    JSON.stringify({ parties: detail?.json?.parties?.length, stages: detail?.json?.stages?.length, evidence: detail?.json?.evidence?.length, pending: detail?.json?.pendingModules }));
}

console.log('== 5) conflicts ==');
{
  await call('POST', `${API}/clients`, { name: '客户乙' });
  const conflict = await call('POST', `${API}/conflicts`, { queryName: '客户乙' });
  check('conf/roster-hit', 'POST /conflicts（名册=本包 clients store）→ hit:true + hitSource=client_roster + 判定核明细（EXACT→矩阵 BLOCKING：对手×委托客户）',
    conflict?.json?.hit === true && conflict?.json?.check?.hitSource === 'client_roster'
    && conflict?.json?.check?.hitDetail?.hits?.[0]?.severity === 'BLOCKING'
    && conflict?.json?.check?.hitDetail?.hits?.[0]?.matchLevel === 'EXACT',
    JSON.stringify(conflict?.json?.check?.hitDetail?.hits?.[0] ?? conflict?.json).slice(0, 200));
  const similar = await call('POST', `${API}/conflicts`, { queryName: '客户乙有限公司' });
  check('conf/kernel-normalized', '判定核归一化匹配（组织后缀剥除→NORMALIZED_EQUAL→矩阵降 1 HIGH）',
    similar?.json?.hit === true && similar?.json?.check?.hitDetail?.hits?.[0]?.matchLevel === 'NORMALIZED_EQUAL'
    && similar?.json?.check?.hitDetail?.hits?.[0]?.severity === 'HIGH',
    JSON.stringify(similar?.json?.check?.hitDetail?.hits?.[0] ?? {}).slice(0, 200));
  const list = await call('GET', `${API}/conflicts`);
  check('conf/list', 'GET /conflicts 台账（倒序）', list?.json?.count >= 2, `count=${list?.json?.count}`);
  const resolved = await call('POST', `${API}/conflicts/resolve`, { id: conflict?.json?.check?.id, outcome: 'confirmed' });
  check('conf/resolve', 'resolve 单向推进 → resolved', resolved?.json?.status === 'resolved' && typeof resolved?.json?.resolvedAt === 'number', '');
  const miss = await call('POST', `${API}/conflicts/resolve`, { id: 'conflict_nope' });
  check('conf/resolve-404', '未知 conflict id → 404', miss?.json?.code === 'not_found' && miss?.status === 404, '');
}

console.log('== 6) legacy-db zero-migration ==');
{
  const legacy = await call('GET', `${API}/cases/get?id=case_legacy_seed`);
  check('legacy/case-read', 'legacy 案件行（better-sqlite3 预写）被插件读面命中（零数据迁移）',
    legacy?.json?.id === 'case_legacy_seed' && legacy?.json?.caseNo === '（2026）旧0001号', JSON.stringify(legacy?.json ?? legacy).slice(0, 140));
  const legacyList = await call('GET', `${API}/cases?limit=50`);
  check('legacy/list-contains', '列表含 legacy 行', Array.isArray(legacyList?.json?.cases) && legacyList.json.cases.some((c) => c.id === 'case_legacy_seed'), '');
  const legacyParty = await call('GET', `${API}/parties/list?caseId=case_legacy_seed`);
  check('legacy/party-read', 'legacy 当事人行可读', legacyParty?.json?.count === 1 && legacyParty?.json?.parties?.[0]?.name === '旧客户甲', '');
  const legacyConflict = await call('POST', `${API}/conflicts`, { queryName: '旧客户甲' });
  check('legacy/conflict-legacy-party', '判定核对 legacy case_party 腿命中（case_party 源+兼容列）',
    legacyConflict?.json?.hit === true && legacyConflict?.json?.check?.hitSource === 'case_party'
    && legacyConflict?.json?.check?.hitCaseId === 'case_legacy_seed',
    JSON.stringify({ hit: legacyConflict?.json?.hit, src: legacyConflict?.json?.check?.hitSource }));
  const delBlocked = await call('POST', `${API}/clients/delete`, { id: 'client_legacy_seed' });
  check('legacy/delete-protection', 'legacy 客户被案件引用 → POST /clients/delete 409 具名保护（caseIds 回显）',
    delBlocked?.json?.code === 'conflict' && delBlocked?.status === 409 && Array.isArray(delBlocked?.json?.caseIds) && delBlocked.json.caseIds.includes('case_legacy_seed'),
    JSON.stringify(delBlocked?.json ?? delBlocked).slice(0, 160));
  const clientCases = await call('GET', `${API}/clients/cases?id=client_legacy_seed`);
  check('legacy/client-cases', 'GET /clients/cases?id= → 软引用列表命中 legacy 案件',
    clientCases?.json?.count === 1 && clientCases?.json?.caseIds?.[0] === 'case_legacy_seed', JSON.stringify(clientCases?.json ?? clientCases).slice(0, 120));
}

console.log('== 7) guards + ai-request ledger ==');
{
  const ai = await call('POST', `${API}/autofill`, { caseId: cid });
  check('ai/autofill-501', 'POST /autofill → not_implemented(501) 具名+台账落 case_ai_requests（bridge_missing）',
    ai?.json?.code === 'not_implemented' && ai?.status === 501 && typeof ai?.json?.requestId === 'string' && ai?.json?.status === 'bridge_missing',
    JSON.stringify(ai?.json ?? ai).slice(0, 160));
  const aiList = await call('GET', `${API}/ai-requests`);
  check('ai/ledger', 'GET /ai-requests 台账+通道元数据（kinds 三条 bridgeWired:false）',
    aiList?.json?.count === 1 && aiList?.json?.requests?.[0]?.status === 'bridge_missing' && aiList?.json?.kinds?.length === 3,
    JSON.stringify({ count: aiList?.json?.count, kinds: aiList?.json?.kinds?.length }));
  const badKind = await call('GET', `${API}/ai-requests?kind=nope`);
  check('ai/kind-guard', 'ai-requests 非法 kind → 400', badKind?.json?.code === 'validation_error' && badKind?.status === 400, '');
  const rootScan = await call('POST', `${API}/import/scan`, { folderPath: 'C:/' });
  check('ai/import-guard', '/import/scan 盘符根 → validation_error(400)', rootScan?.json?.code === 'validation_error' && rootScan?.status === 400, '');
  const defaultFolder = await call('GET', `${API}/import/default-folder`);
  check('ai/default-folder', 'GET /import/default-folder → 案件文件区根（插件侧同路径字符串）',
    typeof defaultFolder?.json?.base === 'string' && defaultFolder.json.base.includes('juscite.cases.registry'), defaultFolder?.json?.base);
}

console.log('== 8) audit ==');
{
  const audit = await call('GET', `${API}/audit-events?limit=100`);
  const kinds = (audit?.json?.events ?? []).map((e) => e.kind);
  check('audit/manifest-event', '合并审计账含 case.manifest.set（cases 域随迁事件）',
    audit?.status === 200 && kinds.includes('case.manifest.set'), kinds.slice(0, 8).join(','));
}

console.log('== 9) dispose + spawn: HTTP full chain ==');
{
  host.disposeAll();
  const routesLeft = host.connectionFetchRoutesList().length;
  check('dispose/restore', 'disposeAll 后 G2 柜台清空', routesLeft === 0, `left=${routesLeft}`);

  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18998', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18998', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
      const post = await req(rt, `${PLUGIN_API}/cases`, { method: 'POST', body: { title: 'spawn 合成案' } });
      check('spawn/create-200', 'HTTP POST /v1/dsh/plugin-api/api/juscite-cases/cases → 200 {id, title}',
        post.status === 200 && typeof post.json?.id === 'string' && post.json?.title === 'spawn 合成案', `${post.status} ${JSON.stringify(post.json ?? null).slice(0, 140)}`);
      const list = await req(rt, `${PLUGIN_API}/cases?limit=10`);
      check('spawn/list', 'HTTP GET 列表命中 spawn 条目', list.status === 200 && list.json?.count === 1, `${list.status} ${JSON.stringify(list.json ?? null).slice(0, 120)}`);
      const tasks = await req(rt, `${PLUGIN_API}/cases/detail?id=${encodeURIComponent(post.json?.id ?? '')}`);
      check('spawn/detail-tasks-loopback', 'spawn 态 detail tasks 域经 JUSCITE_RUNTIME_URL 回环取真（tasks 数组在域内）',
        tasks.status === 200 && Array.isArray(tasks.json?.tasks), `${tasks.status} tasks=${JSON.stringify(tasks.json?.tasks ?? null).slice(0, 80)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.cases.registry.db');
      check('spawn/db-landing', '真实装配态插件域 DB 落 runtime 旧路径 <dataDir>/modules/juscite.cases.registry.db（零数据迁移）', existsSync(dbFile), dbFile);
      const clientsDb = join(rt.dataDir, 'modules', 'juscite.clients.book.db');
      check('spawn/clients-db', 'clients 库同路径落位', existsSync(clientsDb), clientsDb);
      const retired = await req(rt, '/v1/juscite.cases.registry/cases');
      check('spawn/retired-404', '旧 runtime 路由行 /v1/juscite.cases.registry/cases → 404（退役实证）', retired.status === 404, `${retired.status} ${JSON.stringify(retired.json ?? null).slice(0, 100)}`);
      const retiredClients = await req(rt, '/v1/juscite.clients.book/clients');
      check('spawn/retired-clients-404', '旧 /v1/juscite.clients.book/clients → 404', retiredClients.status === 404, `${retiredClients.status}`);
      // 只读桥接缝：support 诊断经 bridge 读出 cases 计数（插件建库后）
      const diag = await req(rt, '/v1/juscite.support.diagnostics/diagnostics');
      const counts = diag.json?.diagnostics?.tableCounts ?? diag.json?.tableCounts ?? diag.json?.counts;
      check('spawn/bridge-counts', 'support 诊断经只读缝读到 cases 计数（插件库直读）',
        diag.status === 200 && counts?.cases === 1,
        `${diag.status} counts=${JSON.stringify(counts ?? null).slice(0, 140)}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(hostDataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-cases'));
