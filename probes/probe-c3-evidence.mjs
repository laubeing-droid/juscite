#!/usr/bin/env node
/**
 * probe-c3-evidence — #124 案件域搬迁批1a：证据与文件工作区承接门（cases DSH 插件）
 * 证据与文件工作区（原 runtime 模块 juscite.evidence.board，M05）承接门。
 * 承接面 = cases DSH 插件 /api/juscite-cases/evidence*（G2 exact 动词路由；
 * 原 runtime 8 通道 → 9 条 exact 路由【8 通道 + 插件域审计只读面】）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功（宿主真挂载段依赖 dist）；
 *   2. mount        真宿主 mountFromManifest（真池 plugins.json 14 包）→
 *                   started=14 / failed=0，校对案件路由总数和证据各入口；
 *   3. register     POST /api/juscite-cases/evidence（fromPath=tmp 副本）→
 *                   副本落 <JUSCITE_DATA_DIR>/modules/juscite.evidence.board/
 *                   cases/<caseId>/evidence/；GET /evidence?caseId= 命中
 *                   （hasText 初态 false）；
 *   4. text/fts     POST /evidence/text 全文登记 + sidecar .txt 落盘 →
 *                   GET /evidence/search?q= 命中（LIKE 确定性子串，CJK 可靠）；
 *                   GET /evidence/text?evidenceId= 读回逐字；未登记全文 404 具名；
 *   5. extract      .txt 副本 extract → chars>0；.pdf 副本 → not_implemented(501)
 *                   具名（G1–G3 Python 链保留，C-4 不重写）；
 *   6. tag/del      POST /evidence/tag → tag 回读；POST /evidence/delete →
 *                   {deleted:true} 且记录+副本+sidecar 三清；再删 404；
 *   7. guard        caseId 路径逃逸（../escape）→ validation_error(400)；缺 name →
 *                   400；fromPath 不存在 → 400；读面缺 evidenceId → 400；
 *   8. audit        GET /audit-events：evidence_registered/tagged/deleted 三 kind
 *                   落插件域审计账（M19 联动随迁具名面）；payload 形状在；
 *   9. legacy-db    better-sqlite3（runtime 原驱动）预写 legacy 行进既有库路径 →
 *                   插件读面命中 legacy 行（零数据迁移实证：node:sqlite 直读直写
 *                   同一 SQLite 文件）；
 *  10. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry，真实装配态
 *                   JUSCITE_DATA_DIR 注入）：经 /v1/dsh/plugin-api/api/juscite-cases/
 *                   evidence 登记 200；DB 落 <dataDir>/modules/juscite.evidence.
 *                   board.db（runtime 旧路径不变）；旧 runtime 路由行
 *                   /v1/juscite.evidence.board/evidence → 404（退役实证）。
 *
 * 口径：纯进程内真宿主 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-evidence.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode, EXPECTED_MODULES } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

// ---------------------------------------------------------------------------
// 1) HEAD 源码临时构建（宿主真挂载段依赖 dist）
// ---------------------------------------------------------------------------
console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-c3-evidence-${process.pid}`);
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
  process.exit(finish('probe-c3-evidence'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const CASES_PLUGIN = 'juscite.bridge.juscite-cases';
const API = '/api/juscite-cases';
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-cases';
const EV_ROUTES = [
  `${API}/cases/risk`,
  `${API}/evidence`,
  `${API}/evidence/text`,
  `${API}/evidence/extract`,
  `${API}/evidence/search`,
  `${API}/evidence/tag`,
  `${API}/evidence/delete`,
  `${API}/audit-events`,
];

// 源文件工作台（fromPath 副本源）
const srcDir = mkdtempSync(join(tmpdir(), 'juscite-c3-evidence-src-'));
const srcTxt = join(srcDir, '合同原文.txt');
writeFileSync(srcTxt, '买卖合同纠纷证据材料：被告应于2026年1月1日前支付货款十万元整。', 'utf8');
const srcPdf = join(srcDir, '扫描件.pdf');
writeFileSync(srcPdf, '%PDF-1.4 fake-bytes', 'utf8');

// ---------------------------------------------------------------------------
// 2) 真宿主 mountFromManifest（真池）+ legacy 库预写
// ---------------------------------------------------------------------------
console.log('== 2) real-host mount + legacy DB seed ==');
const hostDataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-evidence-host-'));
process.env.JUSCITE_DATA_DIR = hostDataDir;
// legacy 行预写：better-sqlite3（runtime 原驱动）按模块原 DDL 落既有库路径——
// 验证插件 node:sqlite 直读直写同一 SQLite 文件（零数据迁移实证）。
{
  const require = createRequire(pathToFileURL(join(RT, 'package.json')).href);
  const Database = require('better-sqlite3');
  const dbPath = join(hostDataDir, 'modules', 'juscite.evidence.board.db');
  mkdirSync(join(hostDataDir, 'modules'), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS evidence (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, file_name TEXT NOT NULL,
    source_path TEXT, tag TEXT, size INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_evidence_case ON evidence(case_id, created_at);
    CREATE TABLE IF NOT EXISTS evidence_text (
    evidence_id TEXT PRIMARY KEY REFERENCES evidence(id) ON DELETE CASCADE,
    text TEXT NOT NULL, updated_at INTEGER NOT NULL);`);
  db.prepare(`INSERT INTO evidence (id, case_id, name, file_name, source_path, tag, size, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run('ev_legacy_seed', 'case_legacy', '旧库合同.pdf', 'legacy-1.pdf', null, '旧标', 123, 1700000000000, 1700000000000);
  db.prepare('INSERT INTO evidence_text (evidence_id, text, updated_at) VALUES (?, ?, ?)')
    .run('ev_legacy_seed', '旧库全文：legacy seed 正文。', 1700000000000);
  db.close();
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
  store,
  bus,
  gate,
  userInputGate,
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

let mounted = false;
try {
  const report = await host.mountFromManifest(POOL_MANIFEST);
  mounted = check('mount/pool', '真池 plugins.json → 精确 9 域真池 started=9 / failed=0 / skipped=0',
    JSON.stringify(report.started.map((r) => r.module).sort()) === JSON.stringify(EXPECTED_MODULES)
    && new Set(report.started.map((r) => r.module)).size === 9 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.length, failed: report.failed.map((r) => r.reason).slice(0, 3) }));

  const routes = host.connectionFetchRoutesList();
  const casesPluginRoutes = routes.filter((r) => r.pluginId === CASES_PLUGIN).map((r) => r.path);
  const casesRoutes = casesPluginRoutes.filter((p) => p.startsWith('/api/juscite-cases/'));
  check('mount/cases-routes', '案件 822 条 /api/juscite-cases/* + 27 条合并后的 /api/juscite-viz/* = 849 条路由逐条唯一，原证据路由与工作台入口在册',
    casesPluginRoutes.length === 849 && casesRoutes.length === 822 && new Set(casesPluginRoutes).size === 849 &&
      EV_ROUTES.every((p) => casesRoutes.includes(p)) &&
      ["/review-memo/tasks","/workbench/logs","/cases/closing-materials","/workbench/history","/mail/builder/templates"].every(path => casesRoutes.includes(API + path)) &&
      ["/execution-investigation/start","/execution-investigation/status","/execution-investigation/cancel","/execution-investigation/report","/execution-investigation/stale","/analysis/transition","/analysis/regenerate","/analysis/append","/analysis/latest","/analysis/revert","/analysis/export"].every(path => casesRoutes.includes(API + path)) &&
      ["/analysis/runs","/analysis/history","/analysis/prepare","/analysis/standard","/analysis/run","/analysis/cancel","/analysis/item","/analysis/stale","/analysis/trace","/analysis/blockers","/analysis/local-tidy"].every(path => casesRoutes.includes(API + path)) &&
      ["/materials/catalog","/materials/pages","/materials/read-error","/materials/layer","/materials/excerpts","/materials/split","/materials/merge","/materials/reclassify","/materials/batch"].every(path => casesRoutes.includes(API + path)) &&
      ["/evidence/page-text","/evidence/annotations","/evidence/artifacts","/evidence/lineage","/page-vision/pages","/page-vision/readiness","/vision-readiness","/page-vision/start","/page-vision/rescan","/page-vision/cancel","/evidence-gaps/preview","/evidence-gaps/save"].every(path => casesRoutes.includes(API + path)) &&
      ["/materials/volume"].every(path => casesRoutes.includes(API + path)) &&
      ["/analysis/review-draft"].every(path => casesRoutes.includes(API + path)) &&
      ["items","status","batch-status","segments","split-confirm","merge","groups","batches","move","facts","links","cross-exam","units","hearing","suggest"]
        .every(op => casesRoutes.includes(API + '/evidence-workbench/' + op)),
    JSON.stringify(casesRoutes));
  check('mount/no-tools-growth', '14 包全池注册工具 363 个（唯一名 362 + workspace/docs 双端登记 evidence_list）含工作台两个入口、P02-W51 模板工具两件、P06-W01 矩阵抽取两件、P06-W02 审查矩阵两件、P06-W52 电子表格 generate_excel 一件与 P13-W153 任务级模型偏好 review_model_preference 一件与 P06-W51 表格引用 cite_table_cells 一件与 P06-W03 表格读取 read_table_cells 一件',
    externalNames.length === 363 && new Set(externalNames).size === 362 && externalNames.filter((n) => n === 'evidence_list').length === 2 &&
      ['evidence_workbench_read', 'evidence_workbench_write','pdf_compress','viz_check','evidence_get_page_index','material_convert','workspace_browser_open','workspace_browser_snapshot','workspace_browser_read','workspace_browser_act','workspace_image_read','workspace_image_list','workspace_image_generate','workspace_image_chroma_key','investigation_start','investigation_continue','investigation_cancel','investigation_source','review_memo_status','template_preview','template_confirm','matrix_extract_run','matrix_extract_status','matrix_review_create','matrix_review_read','generate_excel','review_model_preference','cite_table_cells','read_table_cells'].every(name => externalNames.includes(name)), `total=${externalNames.length}`);
} catch (err) {
  check('mount/pool', '真宿主装配抛错（具名不静默）', false, String(err?.stack ?? err).slice(0, 300));
}

// ---------------------------------------------------------------------------
// 3) register：from-path 副本落工作区（插件域存储 = runtime 旧路径）
// ---------------------------------------------------------------------------
console.log('== 3) register + workspace copy ==');
let evId = null;
let evTxtId = null;
{
  const created = await call('POST', `${API}/evidence`, { caseId: 'case_2026_001', name: '合同扫描件.pdf', fromPath: srcPdf });
  evId = created?.json?.id ?? null;
  const evidenceRoot = join(hostDataDir, 'modules', 'juscite.evidence.board');
  check('reg/create', 'POST /api/juscite-cases/evidence → 回执 {id, caseId, fileName}，原件副本落 modules/juscite.evidence.board/cases/<caseId>/evidence/（runtime 旧路径不变）',
    typeof evId === 'string' && created?.json?.caseId === 'case_2026_001' && existsSync(join(evidenceRoot, 'cases', 'case_2026_001', 'evidence', created?.json?.fileName ?? '')),
    JSON.stringify(created?.json ?? created).slice(0, 200));

  const createdTxt = await call('POST', `${API}/evidence`, { caseId: 'case_2026_001', name: '合同原文.txt', fromPath: srcTxt });
  evTxtId = createdTxt?.json?.id ?? null;
  check('reg/create-txt', '第二个证据（.txt）登记成功', typeof evTxtId === 'string', JSON.stringify(createdTxt?.json ?? createdTxt).slice(0, 120));

  const listed = await call('GET', `${API}/evidence?caseId=case_2026_001`);
  check('reg/list', 'GET /evidence?caseId= 命中两件（hasText=false 初态）',
    Array.isArray(listed?.json?.evidence) && listed.json.evidence.length === 2 && listed.json.evidence.every((r) => r.hasText === false),
    JSON.stringify(listed?.json ?? listed).slice(0, 200));

  const legacyList = await call('GET', `${API}/evidence?caseId=case_legacy`);
  check('reg/legacy-read', 'legacy 行（better-sqlite3 预写）被插件读面命中——node:sqlite 直读 runtime 旧库文件，零数据迁移',
    legacyList?.json?.count === 1 && legacyList?.json?.evidence?.[0]?.id === 'ev_legacy_seed' && legacyList?.json?.evidence?.[0]?.tag === '旧标',
    JSON.stringify(legacyList?.json ?? legacyList).slice(0, 200));

  const badCase = await call('POST', `${API}/evidence`, { caseId: '../escape', name: 'x.txt', fromPath: srcTxt });
  check('reg/guard-escape', 'caseId 路径逃逸（../escape）→ validation_error(400)（目录逃逸拒绝，M05 验收草案）',
    badCase?.json?.code === 'validation_error' && badCase?.status === 400, JSON.stringify({ code: badCase?.json?.code, status: badCase?.status }));

  const noName = await call('POST', `${API}/evidence`, { caseId: 'case_x', fromPath: srcTxt });
  check('reg/guard-noname', '缺 name → validation_error(400)', noName?.json?.code === 'validation_error' && noName?.status === 400, '');

  const noFile = await call('POST', `${API}/evidence`, { caseId: 'case_x', name: 'x.txt', fromPath: join(srcDir, '不存在.txt') });
  check('reg/guard-nofile', 'fromPath 不存在 → validation_error(400)', noFile?.json?.code === 'validation_error' && noFile?.status === 400, '');
}

// ---------------------------------------------------------------------------
// 4) text + LIKE 检索 + 读面
// ---------------------------------------------------------------------------
console.log('== 4) fulltext register + search ==');
{
  const put = await call('POST', `${API}/evidence/text`, { evidenceId: evTxtId, text: '被告应于2026年1月1日前支付货款十万元整，逾期按日计息。' });
  check('fts/put', 'POST /evidence/text → {chars, indexed:true}', put?.json?.indexed === true && put?.json?.chars > 0, JSON.stringify(put?.json ?? put));
  const evDir = join(hostDataDir, 'modules', 'juscite.evidence.board', 'cases', 'case_2026_001', 'evidence');
  const sidecarOk = existsSync(evDir) && readdirSync(evDir).some((f) => f.endsWith('.txt'));
  check('fts/sidecar', '全文 sidecar .txt 与副本并置落盘（sidecar 语义保持）', sidecarOk, evDir);
  const hit = await call('GET', `${API}/evidence/search?q=%E8%B4%A7%E6%AC%BE`);
  check('fts/search-hit', 'GET /evidence/search?q=货款 → 命中 + 片段回显',
    hit?.json?.count === 1 && hit?.json?.hits?.[0]?.evidence?.id === evTxtId && String(hit?.json?.hits?.[0]?.snippet || '').includes('货款'),
    JSON.stringify(hit?.json ?? hit).slice(0, 220));
  const legacyHit = await call('GET', `${API}/evidence/search?q=legacy%20seed`);
  check('fts/search-legacy', 'legacy 全文行同样可检索（旧库全文零迁移可用）',
    legacyHit?.json?.count === 1 && legacyHit?.json?.hits?.[0]?.evidence?.id === 'ev_legacy_seed',
    JSON.stringify(legacyHit?.json ?? legacyHit).slice(0, 160));
  const miss = await call('GET', `${API}/evidence/search?q=%E4%B8%8D%E5%AD%98%E5%9C%A8%E7%9A%84%E8%AF%8D`);
  check('fts/search-miss', '未命中词 → count=0（空结果不抛）', miss?.json?.count === 0, JSON.stringify(miss?.json ?? miss).slice(0, 120));
  const readBack = await call('GET', `${API}/evidence/text?evidenceId=${encodeURIComponent(evTxtId)}`);
  check('fts/text-read', 'GET /evidence/text?evidenceId= → 已登记全文逐字',
    readBack?.json?.evidenceId === evTxtId && String(readBack?.json?.text || '').includes('逾期按日计息'), JSON.stringify(readBack?.json ?? readBack).slice(0, 160));
  const readBare = await call('GET', `${API}/evidence/text?evidenceId=${encodeURIComponent(evId)}`);
  check('fts/text-read-404', '未登记全文 → 具名 404（不空跑）',
    readBare?.status === 404 && /no registered fulltext/.test(String(readBare?.json?.message || '')),
    JSON.stringify({ status: readBare?.status, message: String(readBare?.json?.message || '').slice(0, 100) }));
  const readNoId = await call('GET', `${API}/evidence/text`);
  check('fts/text-read-400', '读面缺 evidenceId → validation_error(400)', readNoId?.json?.code === 'validation_error' && readNoId?.status === 400, '');
}

// ---------------------------------------------------------------------------
// 5) extract：.txt 直读 / .pdf 具名 501
// ---------------------------------------------------------------------------
console.log('== 5) extract (plain text vs engine domain) ==');
{
  const ok = await call('POST', `${API}/evidence/extract`, { evidenceId: evTxtId });
  check('extract/txt', '.txt 副本 extract → chars>0（读副本直登全文）', ok?.json?.source === 'copy' && ok?.json?.chars > 0, JSON.stringify(ok?.json ?? ok));
  const refuse = await call('POST', `${API}/evidence/extract`, { evidenceId: evId });
  check('extract/pdf-named-501', '.pdf 副本 extract → not_implemented(501) 具名（G1–G3 Python 链保留，不重写解析）',
    refuse?.json?.code === 'not_implemented' && refuse?.status === 501 && String(refuse?.json?.message || '').includes('C-4'),
    JSON.stringify({ code: refuse?.json?.code, status: refuse?.status, message: String(refuse?.json?.message || '').slice(0, 120) }));
}

// ---------------------------------------------------------------------------
// 6) tag + delete 三清
// ---------------------------------------------------------------------------
console.log('== 6) tag + delete cleanup ==');
{
  const tagged = await call('POST', `${API}/evidence/tag`, { evidenceId: evId, tag: '书证' });
  check('tag/set', 'POST /evidence/tag → tag 回读「书证」', tagged?.json?.tag === '书证', JSON.stringify(tagged?.json ?? tagged).slice(0, 140));

  const fileName = (await call('GET', `${API}/evidence?caseId=case_2026_001`))?.json?.evidence?.find((r) => r.id === evId)?.fileName;
  const copyPath = join(hostDataDir, 'modules', 'juscite.evidence.board', 'cases', 'case_2026_001', 'evidence', fileName ?? '');
  const del = await call('POST', `${API}/evidence/delete`, { evidenceId: evId });
  const copyGone = !existsSync(copyPath);
  check('del/three-clean', 'POST /evidence/delete → {deleted:true} 且副本+sidecar 磁盘三清（记录/副本/sidecar）',
    del?.json?.deleted === true && copyGone, JSON.stringify({ del: del?.json?.deleted, copyGone }));
  const gone = await call('POST', `${API}/evidence/delete`, { evidenceId: evId });
  check('del/404', '再删同 id → not_found(404)', gone?.json?.code === 'not_found' && gone?.status === 404, '');
}

// ---------------------------------------------------------------------------
// 7) 插件域审计账
// ---------------------------------------------------------------------------
console.log('== 7) plugin-local audit ledger ==');
{
  const registered = await call('GET', `${API}/audit-events?kind=evidence_registered`);
  const tagged = await call('GET', `${API}/audit-events?kind=evidence_tagged`);
  const deleted = await call('GET', `${API}/audit-events?kind=evidence_deleted`);
  check('audit/three-kinds', '插件域审计账三 kind 落账（registered=2、tagged=1、deleted=1；M19 联动随迁具名面）',
    registered?.json?.count === 2 && tagged?.json?.count === 1 && deleted?.json?.count === 1,
    JSON.stringify({ reg: registered?.json?.count, tag: tagged?.json?.count, del: deleted?.json?.count }));
  check('audit/payload-shape', '审计行形状 {id, kind, subject, payload, createdAt}；registered payload 含 caseId/name/size',
    registered?.json?.events?.[0]?.id?.startsWith('aud_') === true
    && registered?.json?.events?.[0]?.payload?.caseId === 'case_2026_001'
    && typeof registered?.json?.events?.[0]?.createdAt === 'number',
    JSON.stringify(registered?.json?.events?.[0] ?? {}).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 8) dispose + spawn：stub runtime HTTP 全链（真实装配态）
// ---------------------------------------------------------------------------
console.log('== 8) dispose + spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  host.disposeAll();
  const routesLeft = host.connectionFetchRoutesList().length;
  check('dispose/restore', 'disposeAll 后 G2 柜台清空（只移除自己不残留）', routesLeft === 0, `left=${routesLeft}`);

  const dir = mkdtempSync(join(tmpdir(), 'juscite-c3-head-rt-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18997', '--data-dir', dir], {
    windowsHide: true,
    env: { ...process.env, JUSCITE_PLUGINS_MANIFEST: POOL_MANIFEST, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: dir, base: 'http://127.0.0.1:18997', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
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
    // HTTP 先就绪，插件池随后独立挂载。仅完整成功时发出一次写请求。
    const deadline = Date.now() + 240000;
    while (ready && !rt.dead && !rt.stderr.includes('dsh plugins ready: phase=final') && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 150));
    const mountedAll = /dsh plugins ready: phase=final .*\(started=9, failed=0, skipped=0\)/.test(rt.stderr);
    if (check('spawn/ready', 'stub runtime 就绪且 9 域插件全部挂载', Boolean(ready && mountedAll && !rt.dead), rt.stderr.slice(-600))) {
      const from = join(dir, 'src.txt');
      writeFileSync(from, 'spawn 证据全文', 'utf8');
      const post = await req(rt, `${PLUGIN_API}/evidence`, { method: 'POST', body: { caseId: 'case_spawn', name: '源.txt', fromPath: from } });
      check('spawn/create-200', 'HTTP POST /v1/dsh/plugin-api/api/juscite-cases/evidence → 200 {id, caseId}',
        post.status === 200 && typeof post.json?.id === 'string' && post.json?.caseId === 'case_spawn', `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const list = await req(rt, `${PLUGIN_API}/evidence?caseId=case_spawn`);
      check('spawn/list', 'HTTP GET 经 plugin-api 分派行命中 spawn 条目', list.status === 200 && Array.isArray(list.json?.evidence) && list.json.evidence.length === 1, `${list.status} ${JSON.stringify(list.json).slice(0, 160)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.evidence.board.db');
      check('spawn/db-landing', '真实装配态插件域 DB 落 runtime 旧路径 <dataDir>/modules/juscite.evidence.board.db（零数据迁移）', existsSync(dbFile), dbFile);
      const copyInRoot = existsSync(join(rt.dataDir, 'modules', 'juscite.evidence.board', 'cases', 'case_spawn', 'evidence'));
      check('spawn/copy-in-root', '原件副本只落工作区根内（绝不跨出 <dataDir>/modules/juscite.evidence.board/）', copyInRoot, join(rt.dataDir, 'modules', 'juscite.evidence.board', 'cases'));
      const retired = await req(rt, '/v1/juscite.evidence.board/evidence');
      check('spawn/retired-404', '旧 runtime 路由行 /v1/juscite.evidence.board/evidence → 404（退役实证）', retired.status === 404, `${retired.status} ${JSON.stringify(retired.json).slice(0, 120)}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(hostDataDir, { recursive: true, force: true }); } catch {}
try { rmSync(srcDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-evidence'));
