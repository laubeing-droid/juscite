#!/usr/bin/env node
/**
 * probe-c3-documents — 文书域搬迁承接门（docs DSH 插件 shelf 面）
 * 文书与证据目录（原 runtime 模块 juscite.documents.shelf，M04）承接门。
 * 承接面 = docs DSH 插件 /api/juscite-docs/shelf/*（G2 exact 动词路由；无路径
 * 参数 → query/body 传 id）。
 *
 * 断言：
 *   1. build        HEAD 源码临时 tsc 构建成功（宿主真挂载段依赖 dist）；
 *   2. mount        真宿主 mountFromManifest（真池 plugins.json 12 包）→
 *                   started=12 / failed=0；docs 包 G2 exact 路由 40 条
 *                   （既有 18 + shelf 22[21 通道 + 插件域审计只读面]）逐一在册；
 *                   池工具总量 58 不变（shelf 面零新工具）；
 *   3. legacy-db    better-sqlite3（runtime 原驱动）按模块原 DDL 预写 legacy 行
 *                   进既有库路径 → 插件读面命中 legacy 行（零数据迁移实证：
 *                   node:sqlite 直读直写同一 SQLite 文件）；
 *   4. crud         POST /shelf/documents → 镜像 .md 落盘
 *                   <dataDir>/modules/juscite.documents.shelf/documents/<id>.md；
 *                   GET 列表不出正文（contentChars 代替）；GET /documents/get?id=
 *                   含正文；POST /documents/rename；
 *   5. content      POST /documents/content → 正文更新 + 镜像同步；search 标题+
 *                   正文中文 LIKE 命中；缺 title → 400；content 不存在 id → 404；
 *   6. trash        POST /documents/delete（软删）→ GET /documents/trash 命中 →
 *                   restore → purge（版本 + AI 轮次 + 镜像一并删，镜像消失）；
 *   7. versions     save 版本号自增 → rollback 内容回写（版本链不删）；
 *   8. ai-turns     put → apply（并入正文 + appliedAt 标记）→ clear；
 *   9. catalogs     save（版本自增）→ list?caseId= → get?id=；
 *  10. audit        GET /shelf/audit-events：document_created 等插件域审计账
 *                   （M19 链不再收文书域事件=具名记账）；
 *  11. delivery     POST /shelf/delivery-check 路由在册：非 docx → 400 具名
 *                   docx-only（引擎深检深矩阵归 probe-b502 承接面重锚）；
 *  12. dispose      disposeAll 后 G2 柜台清空；
 *  13. spawn        stub runtime HTTP 全链（HEAD 构建直跑 serve-entry，真实装配态
 *                   JUSCITE_DATA_DIR 注入）：经 /v1/dsh/plugin-api/api/juscite-docs/
 *                   shelf/documents 200 + 镜像落点 + DB 落 runtime 旧路径；
 *                   旧 runtime 路由 /v1/juscite.documents.shelf/documents → 404
 *                   （退役实证）。
 *
 * 口径：纯进程内真宿主 + 一次 stub spawn，零模型额度；断言绑定退出码（rig.mjs）。
 * 用法：node probes/probe-c3-documents.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const BUILD = join(RT, `.probe-build-c3-documents-${process.pid}`);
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
  process.exit(finish('probe-c3-documents'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const DOCS_PLUGIN = 'juscite.bridge.juscite-docs';
const API = '/api/juscite-docs/shelf';
const PLUGIN_API = '/v1/dsh/plugin-api/api/juscite-docs/shelf';
const SHELF_ROUTES = [
  `${API}/documents`,
  `${API}/documents/search`,
  `${API}/documents/trash`,
  `${API}/documents/get`,
  `${API}/documents/rename`,
  `${API}/documents/content`,
  `${API}/documents/delete`,
  `${API}/documents/restore`,
  `${API}/documents/purge`,
  `${API}/documents/versions`,
  `${API}/documents/versions/save`,
  `${API}/documents/versions/rollback`,
  `${API}/documents/ai-turns`,
  `${API}/documents/ai-turns/apply`,
  `${API}/documents/ai-turns/clear`,
  `${API}/evidence-catalogs`,
  `${API}/evidence-catalogs/get`,
  `${API}/audit-events`,
  `${API}/delivery-check`,
  `${API}/provenance`,
  `${API}/work-product-header`,
  `${API}/export-destination`,
];

// ---------------------------------------------------------------------------
// 2) 真宿主 mountFromManifest（真池）+ legacy 库预写
// ---------------------------------------------------------------------------
console.log('== 2) real-host mount + legacy DB seed ==');
const hostDataDir = mkdtempSync(join(tmpdir(), 'juscite-c3-documents-host-'));
process.env.JUSCITE_DATA_DIR = hostDataDir;
// legacy 行预写：better-sqlite3（runtime 原驱动）按模块原 DDL 落既有库路径——
// 验证插件 node:sqlite 直读直写同一 SQLite 文件（零数据迁移实证）。
{
  const require = createRequire(pathToFileURL(join(RT, 'package.json')).href);
  const Database = require('better-sqlite3');
  const dbPath = join(hostDataDir, 'modules', 'juscite.documents.shelf.db');
  mkdirSync(join(hostDataDir, 'modules'), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE IF NOT EXISTS document (
    id TEXT PRIMARY KEY, case_id TEXT, title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '', deleted_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_document_case ON document(case_id, updated_at);
    CREATE TABLE IF NOT EXISTS document_version (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
    version INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS doc_ai_turn (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
    output TEXT NOT NULL, applied_at INTEGER, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS evidence_catalog (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, version INTEGER NOT NULL,
    items TEXT NOT NULL, created_at INTEGER NOT NULL);`);
  db.prepare(`INSERT INTO document (id, case_id, title, content, deleted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, NULL, ?, ?)`)
    .run('doc_legacy_seed', 'case_legacy', '旧库起诉状', '旧库正文：被告应返还借款本金。', 1700000000000, 1700000000000);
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
  const docsRoutes = routes.filter((r) => r.pluginId === DOCS_PLUGIN).map((r) => r.path);
  const shelfRoutes = docsRoutes.filter((p) => p.startsWith(`${API}/`));
  check('mount/docs-routes', 'docs 包 G2 exact 路由 644 条，shelf 面 22 条路径逐一在册（原 19 条 + provenance/work-product-header/export-destination 3 条）',
    docsRoutes.length === 644 && shelfRoutes.length === 22 && SHELF_ROUTES.every((p) => shelfRoutes.includes(p)),
    JSON.stringify({ total: docsRoutes.length, shelf: shelfRoutes }));
  const poolTotal = routes.length;
  check('mount/pool-total', '全池 9 域 G2 路由总量 2569（含 viz/client-bundle 懒加载路由）',
    poolTotal === 2569, `total=${poolTotal}`);
  check('mount/no-tools-growth', '9 域插件池注册工具总量 363 / 唯一名 362（shelf 路由面自身零新工具）',
    externalNames.length === 363 && new Set(externalNames).size === 362 && externalNames.filter((n) => n === 'evidence_list').length === 2, `total=${externalNames.length}`);
} catch (err) {
  check('mount/pool', '真宿主装配抛错（具名不静默）', false, String(err?.stack ?? err).slice(0, 300));
}

const mirrorRoot = join(hostDataDir, 'modules', 'juscite.documents.shelf', 'documents');

// ---------------------------------------------------------------------------
// 3) legacy 读面（零数据迁移实证）
// ---------------------------------------------------------------------------
console.log('== 3) legacy row readable through plugin face ==');
{
  const legacy = await call('GET', `${API}/documents/get?id=doc_legacy_seed`);
  check('legacy/read', 'legacy 行（better-sqlite3 预写）被插件读面命中——node:sqlite 直读 runtime 旧库文件，零数据迁移',
    legacy?.json?.id === 'doc_legacy_seed' && legacy?.json?.caseId === 'case_legacy' && String(legacy?.json?.content || '').includes('借款本金'),
    JSON.stringify(legacy?.json ?? legacy).slice(0, 200));
  const legacyList = await call('GET', `${API}/documents?caseId=case_legacy`);
  check('legacy/list', 'legacy 行入 caseId 过滤列表面（不出正文，contentChars 代替）',
    legacyList?.json?.count === 1 && legacyList?.json?.documents?.[0]?.id === 'doc_legacy_seed' && legacyList?.json?.documents?.[0]?.content === undefined && legacyList?.json?.documents?.[0]?.contentChars > 0,
    JSON.stringify(legacyList?.json ?? legacyList).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 4) crud：建（镜像落盘）/列（不出正文）/取（含正文）/改名
// ---------------------------------------------------------------------------
console.log('== 4) document CRUD + mirror ==');
let docId = null;
let doc2Id = null;
{
  const created = await call('POST', `${API}/documents`, { caseId: 'case_2026_001', title: '起诉状', content: '原告主张被告返还借款本金及利息。' });
  docId = created?.json?.id ?? null;
  check('crud/create', 'POST shelf/documents → {id, title} + 正文镜像 <dataDir>/modules/juscite.documents.shelf/documents/<docId>.md 落盘（runtime 旧路径不变）',
    typeof docId === 'string' && created?.json?.title === '起诉状' && existsSync(join(mirrorRoot, `${docId}.md`)), JSON.stringify(created?.json ?? created).slice(0, 160));

  const created2 = await call('POST', `${API}/documents`, { title: '证据清单', content: '证据一：银行转账凭证。' });
  doc2Id = created2?.json?.id ?? null;
  check('crud/create-no-case', '无 caseId 也能建（caseId 可空）', typeof doc2Id === 'string', JSON.stringify(created2?.json ?? created2).slice(0, 120));

  const listed = await call('GET', `${API}/documents?caseId=case_2026_001`);
  check('crud/list-no-content', 'GET documents 列表不出正文（contentChars 代替）——getContent 单独取',
    listed?.json?.count === 1 && listed.json.documents[0]?.content === undefined && listed.json.documents[0]?.contentChars > 0 && listed.json.documents[0]?.id === docId,
    JSON.stringify(listed?.json ?? listed).slice(0, 220));

  const got = await call('GET', `${API}/documents/get?id=${encodeURIComponent(docId)}`);
  check('crud/get-content', 'GET documents/get?id= 含正文（G2 动词形状，响应=DocumentRow 原样）',
    got?.json?.content?.includes('借款本金') === true, JSON.stringify(got?.json ?? got).slice(0, 160));

  const renamed = await call('POST', `${API}/documents/rename`, { id: docId, title: '民事起诉状' });
  check('crud/rename', 'POST documents/rename {id,title} → 标题改「民事起诉状」', renamed?.json?.title === '民事起诉状', JSON.stringify(renamed?.json ?? renamed).slice(0, 120));

  const bad = await call('POST', `${API}/documents`, { title: '   ' });
  check('crud/bad-title', '缺 title → validation_error(400) 具名', bad?.json?.code === 'validation_error' && bad?.status === 400, '');
}

// ---------------------------------------------------------------------------
// 5) content + search
// ---------------------------------------------------------------------------
console.log('== 5) content update + search ==');
{
  const updated = await call('POST', `${API}/documents/content`, { id: docId, content: '原告主张被告返还借款本金十万元及利息，并承担诉讼费用。' });
  check('content/update', 'POST documents/content → 正文更新', updated?.json?.content?.includes('诉讼费用') === true, JSON.stringify(updated?.json ?? updated).slice(0, 140));

  const mirror = docId ? readFileSync(join(mirrorRoot, `${docId}.md`), 'utf8') : '';
  check('content/mirror-sync', '镜像 .md 与新正文同步（含「诉讼费用」）', docId !== null && mirror.includes('诉讼费用'), mirror.slice(0, 120));

  const hitTitle = await call('GET', `${API}/documents/search?q=${encodeURIComponent('起诉状')}`);
  // 命中集 = 新建件（标题「民事起诉状」）+ legacy 种子行（标题「旧库起诉状」，
  // 零数据迁移实证的另一半）；updated_at DESC → 新建件排前。
  check('content/search-title', 'search 标题命中（中文）：新建件排前 + legacy 行（旧库起诉状）同入命中集',
    hitTitle?.json?.count === 2 && hitTitle.json.documents[0]?.id === docId && hitTitle.json.documents.some((d) => d.id === 'doc_legacy_seed'),
    JSON.stringify(hitTitle?.json ?? hitTitle).slice(0, 220));
  const hitBody = await call('GET', `${API}/documents/search?q=${encodeURIComponent('转账凭证')}`);
  check('content/search-body', 'search 正文命中（中文 LIKE——确定性子串）',
    hitBody?.json?.count === 1 && hitBody.json.documents[0]?.id === doc2Id, JSON.stringify(hitBody?.json ?? hitBody).slice(0, 200));

  const nf = await call('POST', `${API}/documents/content`, { id: 'doc_missing', content: 'x' });
  check('content/404', 'updateContent 不存在 id → not_found(404) 具名', nf?.json?.code === 'not_found' && nf?.status === 404, '');
}

// ---------------------------------------------------------------------------
// 6) trash 三态（软删 → trash 列表 → restore → purge）
// ---------------------------------------------------------------------------
console.log('== 6) trash: soft-delete -> restore -> purge ==');
{
  const trashed = await call('POST', `${API}/documents/delete`, { id: doc2Id });
  check('trash/soft', 'POST documents/delete → 软删（deletedAt 有值）', trashed?.json?.trashed === true && typeof trashed?.json?.deletedAt === 'number', JSON.stringify(trashed?.json ?? trashed));

  const inMain = await call('GET', `${API}/documents/get?id=${encodeURIComponent(doc2Id)}`);
  check('trash/hidden-main', '软删后 GET get?id= 不再可见（404）', inMain?.status === 404, JSON.stringify({ status: inMain?.status }));

  const trashList = await call('GET', `${API}/documents/trash`);
  check('trash/list', 'GET documents/trash 命中软删件', trashList?.json?.count === 1 && trashList.json.documents[0]?.id === doc2Id, JSON.stringify(trashList?.json ?? trashList).slice(0, 180));

  const restored = await call('POST', `${API}/documents/restore`, { id: doc2Id });
  check('trash/restore', 'restore → deletedAt 归 null、正文还在', restored?.json?.deletedAt === null && restored?.json?.content?.includes('转账凭证') === true, JSON.stringify(restored?.json ?? restored).slice(0, 160));

  // 再走一轮软删 + 版本 + AI 轮次，然后 purge 三清
  await call('POST', `${API}/documents/delete`, { id: doc2Id });
  await call('POST', `${API}/documents/versions/save`, { id: doc2Id });
  await call('POST', `${API}/documents/ai-turns`, { id: doc2Id, output: 'AI 草稿段' });
  const purged = await call('POST', `${API}/documents/purge`, { id: doc2Id });
  check('trash/purge', 'purge → {purged:true, versionsRemoved>=1, aiTurnsRemoved>=1} 且镜像消失',
    purged?.json?.purged === true && purged?.json?.versionsRemoved >= 1 && purged?.json?.aiTurnsRemoved >= 1 && !existsSync(join(mirrorRoot, `${doc2Id}.md`)),
    JSON.stringify(purged?.json ?? purged));
  const gone = await call('POST', `${API}/documents/purge`, { id: doc2Id });
  check('trash/purge-404', '再 purge → not_found(404)', gone?.json?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 7) versions（save 自增 + rollback 回写）
// ---------------------------------------------------------------------------
console.log('== 7) versions ==');
{
  await call('POST', `${API}/documents/content`, { id: docId, content: '第一版正文。' });
  const v1 = await call('POST', `${API}/documents/versions/save`, { id: docId });
  check('ver/save1', 'save 版本 → version=1 快照', v1?.json?.version === 1 && v1?.json?.content === '第一版正文。', JSON.stringify(v1?.json ?? v1).slice(0, 140));
  await call('POST', `${API}/documents/content`, { id: docId, content: '第二版正文。' });
  const v2 = await call('POST', `${API}/documents/versions/save`, { id: docId });
  check('ver/save2', '再 save → version=2（版本号自增）', v2?.json?.version === 2, JSON.stringify({ version: v2?.json?.version }));

  const listed = await call('GET', `${API}/documents/versions?id=${encodeURIComponent(docId)}`);
  check('ver/list', 'GET versions?id= → 2 条倒序', listed?.json?.count === 2 && listed.json.versions[0]?.version === 2, JSON.stringify(listed?.json ?? listed).slice(0, 160));

  const rolled = await call('POST', `${API}/documents/versions/rollback`, { id: docId, versionId: v1.json?.id });
  check('ver/rollback', 'rollback 到 v1 → 正文回「第一版正文。」（版本链不删）',
    rolled?.json?.content === '第一版正文。', JSON.stringify(rolled?.json ?? rolled).slice(0, 120));
  const nf = await call('POST', `${API}/documents/versions/rollback`, { id: docId, versionId: 'docver_missing' });
  check('ver/rollback-404', 'rollback 不存在版本 → not_found(404)', nf?.json?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 8) ai-turns（put → apply → clear）
// ---------------------------------------------------------------------------
console.log('== 8) doc ai turns ==');
{
  const put = await call('POST', `${API}/documents/ai-turns`, { id: docId, output: 'AI 建议段落：补充利息计算明细。' });
  check('ai/put', 'put ai-turn → {id, appliedAt:null}', typeof put?.json?.id === 'string' && put?.json?.appliedAt === null, JSON.stringify(put?.json ?? put).slice(0, 140));

  const applied = await call('POST', `${API}/documents/ai-turns/apply`, { id: docId, turnId: put.json?.id });
  check('ai/apply', 'apply → AI 产出并入正文 + appliedAt 标记',
    applied?.json?.document?.content?.includes('利息计算明细') === true && typeof applied?.json?.turn?.appliedAt === 'number', JSON.stringify(applied?.json ?? applied).slice(0, 200));

  const listed = await call('GET', `${API}/documents/ai-turns?id=${encodeURIComponent(docId)}`);
  check('ai/list', 'GET ai-turns?id= → 1 条且 appliedAt 有值', listed?.json?.count === 1 && listed.json.aiTurns[0]?.appliedAt !== null, JSON.stringify(listed?.json ?? listed).slice(0, 160));

  const cleared = await call('POST', `${API}/documents/ai-turns/clear`, { id: docId, turnId: put.json?.id });
  check('ai/clear', 'clear → {cleared:true}', cleared?.json?.cleared === true, JSON.stringify(cleared?.json ?? cleared));
  const nf = await call('POST', `${API}/documents/ai-turns/clear`, { id: docId, turnId: 'docai_missing' });
  check('ai/clear-404', 'clear 不存在轮次 → not_found(404)', nf?.json?.code === 'not_found', '');
}

// ---------------------------------------------------------------------------
// 9) evidence catalogs（save 版本化 + list + get）
// ---------------------------------------------------------------------------
console.log('== 9) evidence catalogs ==');
{
  const c1 = await call('POST', `${API}/evidence-catalogs`, { caseId: 'case_2026_001', items: [{ name: '借条', page: 1 }] });
  check('cat/save1', 'save catalog → version=1 + items 回读', c1?.json?.version === 1 && c1?.json?.items?.[0]?.name === '借条', JSON.stringify(c1?.json ?? c1).slice(0, 180));
  const c2 = await call('POST', `${API}/evidence-catalogs`, { caseId: 'case_2026_001', items: [{ name: '借条', page: 1 }, { name: '转账凭证', page: 2 }] });
  check('cat/save2', '再 save → version=2（目录版本化追加）', c2?.json?.version === 2, JSON.stringify({ version: c2?.json?.version }));

  const listed = await call('GET', `${API}/evidence-catalogs?caseId=case_2026_001`);
  check('cat/list', 'GET catalogs?caseId= → 2 条倒序', listed?.json?.count === 2 && listed.json.catalogs[0]?.version === 2, JSON.stringify(listed?.json ?? listed).slice(0, 160));

  const noCase = await call('GET', `${API}/evidence-catalogs`);
  check('cat/list-guard', 'list 缺 ?caseId= → validation_error(400)', noCase?.json?.code === 'validation_error' && noCase?.status === 400, '');

  const got = await call('GET', `${API}/evidence-catalogs/get?id=${encodeURIComponent(c2.json?.id ?? '')}`);
  check('cat/get', 'GET catalogs/get?id= → items 两件', got?.json?.id === c2.json?.id && got?.json?.items?.length === 2, JSON.stringify(got?.json ?? got).slice(0, 160));
}

// ---------------------------------------------------------------------------
// 10) 插件域审计账
// ---------------------------------------------------------------------------
console.log('== 10) plugin-local audit ledger ==');
{
  const created = await call('GET', `${API}/audit-events?kind=document_created`);
  const renamed = await call('GET', `${API}/audit-events?kind=document_renamed`);
  const delivered = await call('GET', `${API}/audit-events?kind=document_delivery_checked`);
  check('audit/kinds', '插件域审计账落账（created>=2、renamed=1；delivery_checked=0 本探针无交付；M19 链不再收文书域事件=具名记账）',
    (created?.json?.count ?? 0) >= 2 && renamed?.json?.count === 1 && delivered?.json?.count === 0,
    JSON.stringify({ created: created?.json?.count, renamed: renamed?.json?.count, delivered: delivered?.json?.count }));
  check('audit/payload-shape', '审计行形状 {id, kind, subject, payload, createdAt}；created payload 含 title',
    created?.json?.events?.[0]?.id?.startsWith('aud_') === true
      && typeof created?.json?.events?.[0]?.payload?.title === 'string'
      && typeof created?.json?.events?.[0]?.createdAt === 'number',
    JSON.stringify(created?.json?.events?.[0] ?? {}).slice(0, 200));
}

// ---------------------------------------------------------------------------
// 11) delivery-check 路由在册 + docx-only 具名（引擎深矩阵归 probe-b502）
// ---------------------------------------------------------------------------
console.log('== 11) delivery-check named face ==');
{
  const txt = await call('POST', `${API}/delivery-check`, { path: 'readme.txt' });
  check('delivery/docx-only', '非 docx → 400 具名 docx-only（containment 管辖在深检之前）',
    txt?.json?.code === 'validation_error' && txt?.status === 400 && String(txt?.json?.message || '').includes('docx only'),
    JSON.stringify({ code: txt?.json?.code, message: String(txt?.json?.message || '').slice(0, 120) }));
  const esc = await call('POST', `${API}/delivery-check`, { path: '../outside.docx' });
  check('delivery/containment', '越受管根路径（../）→ 400 具名 path rejected（containment fail-closed）',
    esc?.json?.code === 'validation_error' && esc?.status === 400 && String(esc?.json?.message || '').includes('path rejected'),
    JSON.stringify({ code: esc?.json?.code, message: String(esc?.json?.message || '').slice(0, 120) }));
}

// ---------------------------------------------------------------------------
// 12) dispose + spawn：stub runtime HTTP 全链（真实装配态）
// ---------------------------------------------------------------------------
console.log('== 12) dispose + spawn: HTTP full chain (HEAD build serve-entry) ==');
{
  await host.disposeAllAsync();
  const routesLeft = host.connectionFetchRoutesList().length;
  check('dispose/restore', 'disposeAllAsync 后 G2 柜台清空（只移除自己不残留）', routesLeft === 0, `left=${routesLeft}`);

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
      const post = await req(rt, `${PLUGIN_API}/documents`, { method: 'POST', body: { title: 'spawn 文书', content: 'spawn 正文' } });
      check('spawn/create-200', 'HTTP POST /v1/dsh/plugin-api/api/juscite-docs/shelf/documents → 200 {id, title}', post.status === 200 && typeof post.json?.id === 'string' && post.json?.title === 'spawn 文书', `${post.status} ${JSON.stringify(post.json).slice(0, 160)}`);
      const search = await req(rt, `${PLUGIN_API}/documents/search?q=spawn`);
      check('spawn/search', 'HTTP GET search?q=spawn 经 plugin-api 分派行命中', search.status === 200 && search.json?.count === 1, `${search.status} ${JSON.stringify(search.json).slice(0, 160)}`);
      const dbFile = join(rt.dataDir, 'modules', 'juscite.documents.shelf.db');
      check('spawn/db-landing', '真实装配态插件域 DB 落 runtime 旧路径 <dataDir>/modules/juscite.documents.shelf.db（零数据迁移）', existsSync(dbFile), dbFile);
      check('spawn/mirror-landing', '正文镜像落 <dataDir>/modules/juscite.documents.shelf/documents/<docId>.md（runtime 旧路径不变）',
        existsSync(join(rt.dataDir, 'modules', 'juscite.documents.shelf', 'documents', `${post.json?.id}.md`)), '');
      const retired = await req(rt, '/v1/juscite.documents.shelf/documents');
      check('spawn/retired-404', '旧 runtime 路由行 /v1/juscite.documents.shelf/documents → 404（退役实证）', retired.status === 404, `${retired.status} ${JSON.stringify(retired.json).slice(0, 120)}`);
    }
  } finally {
    cleanupRt(rt);
  }
}

try { rmSync(hostDataDir, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-c3-documents'));
