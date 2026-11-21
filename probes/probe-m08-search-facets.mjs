#!/usr/bin/env node
/**
 * probe-m08-search-facets — 批6 M08 残余 4 通道落地门（juscite.law.library
 * #94 facets / #95 search / #97 update:check / #98 update:install）。
 * 设计依据 = docs/internal/port-plan-modular-20261117.md §9.3「M08 残余」行 + §9.4
 * ER-C4-d（批6 消解：检索/facets 面在锚点快照+限量流式既有形态上补齐；
 * update:check/install 远端更新链 = 实现面 + 探针桩测，不真实连网）。
 *
 * 断言（材料 = 合成迷你镜像 + 本地 stub 远端，零外网零真库写入）：
 *   1. build        HEAD 临时 tsc 构建；
 *   2. facets       合成镜像全量流式聚合：documents=8、ZDJGMC/GBRQ 分面、
 *                   SXX/FLFGDZWJFLDM 原码直方图、指纹缓存二命中（cached 标志）；
 *   3. search-doc   确定性子串检索：title 命中 + 排序（score → GBRQ 降序 →
 *                   WJBS 升序）、matched 全量计数、limit 限量、文号命中、
 *                   空 q/坏 scope/无词条 q 具名 400；
 *   4. search-arts  scope=articles：contents CSV 条文命中 + snippet 窗口 +
 *                   WJBS 关联；
 *   5. update-idle  GET update 状态面初值（phase=idle、bundle=null）；
 *   6. update-503   opsBase 缺省 → POST update/check 503 fail-closed（零网）；
 *   7. airplane     setIsOffline(true) → POST update/check policy_blocked(403)；
 *   8. update-chain stub 远端（本地 http）：签名清单（Ed25519 测试键注入
 *                   Config.manifestVerifyKeyHex）→ check phase=available →
 *                   install 下载→gunzip→哈希/字节双校验→integrity+版本+计数
 *                   三重库校验→原子换库 → phase=current + bundle 落
 *                   <dbDir 同目录>/bundle/legal.db（探针直读验 data_version）；
 *   9. tampered     篡改 payload 签名 → check phase=error「法规更新清单签名
 *                   无效」+ bundle 不动；
 *   10. size-bad    packageBytes 与实发不符 → install phase=error「大小与清
 *                   单不一致」（具名 fail）；
 *   11. spawn       HEAD serve-entry → facets/update-check 503 over wire
 *                   （env 聚合通路 + 真实装配态 fail-closed；批8-02 对齐批5-03
 *                   随包缺省子集新现实：无镜像场景改走 JUSCITE_LAW_MIRROR_ROOT
 *                   env 覆盖构造——指向空目录）。
 *
 * 用法：node probes/probe-m08-search-facets.mjs   （全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, sign as edSign } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import http from 'node:http';
import { waitReady, req, cleanupRt, makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-m08-${process.pid}`);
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
  process.exit(finish('probe-m08-search-facets'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const requireRt = createRequire(join(RT, 'package.json'));
const Database = requireRt('better-sqlite3');

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { LAW_MODULE_NAME, mountLawLibraryModule } = await imp('modules/law-library.js');

// core 99 基线（与 probe-host-route-table/probe-c3-law-library 同源逐字复制）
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

// ---------------------------------------------------------------------------
// 合成迷你镜像（真实表头形状；8 文档 + 3 条文行）
// ---------------------------------------------------------------------------
const mirrorDir = mkdtempSync(join(tmpdir(), 'juscite-m08-mirror-'));
const DOCS_HEADER =
  'WJBS,FLFGDZWJFLDM,FLBMFLDM,BT,TZ,ZDJGDM,ZDJGMC,FWJGSM,SXX,TGJGDM,TGJGMC,PZJGDM,PZJGMC,FWZH,TGRQ,PZRQ,GBRQ,SXRQ,SHXRQ,CWRQ,FBRQ,DE_01001,DE_01002,DE_01003,DE_01004,DE_01005,DE_01006,DE_01007,DE_01010,DE_01011,DE_01012,DE_01013,DE_01014,DE_01015,DE_01016,DE_01017,DE_01018,DE_01019,DE_01020,DE_01021';
const DOCS_COLS = DOCS_HEADER.split(',');
const docRow = (over = {}) => {
  const row = Object.fromEntries(DOCS_COLS.map((c) => [c, '']));
  Object.assign(row, over);
  return DOCS_COLS.map((c) => row[c]).join(',');
};
const DOCS = [
  { WJBS: 'WJ0001', BT: '中华人民共和国种子法', ZDJGMC: '全国人民代表大会常务委员会', FWZH: '中华人民共和国主席令第34号', GBRQ: '20210429', SXRQ: '20220101', SXX: '3', FLFGDZWJFLDM: '0100' },
  { WJBS: 'WJ0002', BT: '重庆市实施《中华人民共和国种子法》办法', ZDJGMC: '重庆市人民代表大会常务委员会', FWZH: '重庆市人民代表大会常务委员会公告第7号', GBRQ: '20040531', SXRQ: '20040530', SXX: '2', FLFGDZWJFLDM: '0700' },
  { WJBS: 'WJ0003', BT: '中华人民共和国民法典', ZDJGMC: '全国人民代表大会', FWZH: '中华人民共和国主席令第45号', GBRQ: '20200528', SXRQ: '20210101', SXX: '3', FLFGDZWJFLDM: '0100' },
  { WJBS: 'WJ0004', BT: '兰州市人民代表大会常务委员会关于修改五件法规的决定', ZDJGMC: '兰州市人民代表大会常务委员会', FWZH: '兰州市人大常委会公告第3号', GBRQ: '20180507', SXX: '2', FLFGDZWJFLDM: '0700' },
  { WJBS: 'WJ0005', BT: '合成行政法规甲', ZDJGMC: '国务院', FWZH: '国令第1号', GBRQ: '20230101', SXX: '3', FLFGDZWJFLDM: '0200' },
  { WJBS: 'WJ0006', BT: '合成行政法规乙', ZDJGMC: '国务院', FWZH: '国令第2号', GBRQ: '20230101', SXX: '1', FLFGDZWJFLDM: '0200' },
  { WJBS: 'WJ0007', BT: '合成司法解释一', ZDJGMC: '最高人民法院', FWZH: '法释〔2024〕1号', GBRQ: '20240101', SXX: '3', FLFGDZWJFLDM: '0300' },
  { WJBS: 'WJ0008', BT: '合成部门规章一', ZDJGMC: '合成部委', FWZH: '部令第1号', GBRQ: '20250201', SXX: '4', FLFGDZWJFLDM: '0400' },
];
writeFileSync(join(mirrorDir, 'legal_documents.csv'), '\uFEFF' + [DOCS_HEADER, ...DOCS.map(docRow)].join('\n') + '\n', 'utf8');
const CONTENTS_HEADER = 'DE_01001,DE_02001,DE_02002,DE_02003,DE_02004,DE_02005';
const CONTENTS = [
  'WJ0001,000000000000010100,第一条 为了保护和合理利用种质资源，规范种子生产经营许可证的管理，保护植物新品种权，制定本法。,,',
  'WJ0003,000000000000020100,第二条 民法调整平等主体的自然人、法人和非法人组织之间的人身关系和财产关系。,,',
  'WJ0005,000000000000030100,第三条 本条例所称合成材料，是指以合成树脂为基础的物料。,,',
];
writeFileSync(join(mirrorDir, 'legal_contents.csv'), '\uFEFF' + [CONTENTS_HEADER, ...CONTENTS].join('\n') + '\n', 'utf8');
writeFileSync(join(mirrorDir, 'legal_relations.csv'), '\uFEFFDE_03001,DE_03002,DE_03003,DE_03004\n', 'utf8');
writeFileSync(join(mirrorDir, 'legal_sources.csv'), '\uFEFFDE_01001,DE_04001,DE_04002,DE_04003\n', 'utf8');
// SHA256SUMS：4 行（条目数=4，指纹成分之一；本探针断言不依赖真值）
writeFileSync(join(mirrorDir, 'SHA256SUMS'), `${Array.from({ length: 4 }, (_, i) => `${'a'.repeat(64)}  file${i}`).join('\n')}\n`, 'utf8');

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-m08-data-'));
const modulesDb = join(dataDir, 'modules', `${LAW_MODULE_NAME}.db`);

/** 装配一台「core 99 + C2 + law-library」宿主（deps 可注入 opsBase/离线闸）。 */
async function assemble(opts = {}) {
  const router = new Router();
  for (const line of BASELINE_LINES) {
    const sp = line.indexOf(' ');
    router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
  }
  mountHostCapabilitiesModule(router, {
    store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
    bus: { emit: () => ({ seq: 0 }) },
  });
  const mounted = mountLawLibraryModule(router, {
    dbPath: opts.dbPath ?? modulesDb,
    ...(opts.mirrorRoot !== undefined ? { mirrorRoot: opts.mirrorRoot } : { mirrorRoot: mirrorDir }),
    ...(opts.opsBase !== undefined ? { opsBase: opts.opsBase } : {}),
    ...(opts.manifestVerifyKeyHex !== undefined ? { manifestVerifyKeyHex: opts.manifestVerifyKeyHex } : {}),
  });
  if (opts.isOffline !== undefined) mounted.handle.setIsOffline(opts.isOffline);
  const call = async (method, path, body) => {
    const resolved = router.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, ...err };
    }
  };
  return { router, mounted, call };
}

const LP = '/v1/juscite.law.library';

// ---------------------------------------------------------------------------
// 2-4) facets + search（合成镜像）
// ---------------------------------------------------------------------------
console.log('== 2-4) facets + search (synthetic mini-mirror) ==');
{
  const { call } = await assemble({});

  const f1 = await call('GET', `${LP}/facets`, undefined);
  check('facets/documents', 'facets 全量流式聚合：documents == 8（合成镜像数据行数）', f1?.documents === 8, JSON.stringify({ got: f1?.documents }));
  const authTop = f1?.byAuthority?.[0];
  check('facets/authority', 'facets byAuthority：国务院 x2 居首（count desc → key 升序定序）',
    authTop?.key === '国务院' && authTop?.count === 2, JSON.stringify(f1?.byAuthority?.slice(0, 3)));
  check('facets/year', 'facets byYear：2004/2024 等年份降序在列（GBRQ 前 4 位）',
    Array.isArray(f1?.byYear) && f1.byYear.some((b) => b.key === '2024' && b.count === 1) && f1.byYear.some((b) => b.key === '2004'), JSON.stringify(f1?.byYear));
  const sxx = f1?.byFieldCode?.find((f) => f.field === 'SXX');
  check('facets/sxx-hist', 'facets byFieldCode SXX 原码直方图（3→4、2→2、1→1、4→1；只计数不赋义）',
    sxx && JSON.stringify(sxx.counts) === JSON.stringify([{ key: '3', count: 4 }, { key: '2', count: 2 }, { key: '1', count: 1 }, { key: '4', count: 1 }]), JSON.stringify(sxx));
  check('facets/status-note', 'facets 具名缺省注记在面（lccc 无逐件效力状态列，statuses 分面不冒充）',
    typeof f1?.statusNote === 'string' && f1.statusNote.includes('效力状态'), String(f1?.statusNote).slice(0, 60));

  const f2 = await call('GET', `${LP}/facets`, undefined);
  check('facets/cache-hit', '同指纹二次调用命中 facets_cache（cached=true，免全量重扫）',
    f2?.cached === true && f2.documents === 8 && f2.fingerprint === f1.fingerprint, `cached=${f2?.cached} fp=${f2?.fingerprint}`);

  const s1 = await call('GET', `${LP}/search?q=${encodeURIComponent('种子法')}`, undefined);
  check('search/title-hits', 'search q=种子法：matched=2（两部种子法标题命中）',
    s1?.matched === 2 && s1?.items?.length === 2, JSON.stringify({ matched: s1?.matched, got: s1?.items?.map((i) => i.WJBS) }));
  check('search/ranking', '排序确定性：同为 title 命中 score=4 → GBRQ 降序 → WJ0001(2021) 先于 WJ0002(2004)',
    s1?.items?.[0]?.WJBS === 'WJ0001' && s1?.items?.[1]?.WJBS === 'WJ0002' && s1.items[0].score === 4, JSON.stringify(s1?.items?.map((i) => [i.WJBS, i.score, i.GBRQ])));
  check('search/matched-in', 'matchedIn 字段具名（title）', s1?.items?.every((i) => i.matchedIn.includes('title')), JSON.stringify(s1?.items?.[0]?.matchedIn));

  const s2 = await call('GET', `${LP}/search?q=${encodeURIComponent('种子法')}&limit=1`, undefined);
  check('search/limit', 'limit=1 限量出面但 matched 全量计数保持 2', s2?.matched === 2 && s2?.items?.length === 1, JSON.stringify({ matched: s2?.matched, len: s2?.items?.length }));

  const s3 = await call('GET', `${LP}/search?q=${encodeURIComponent('主席令第45号')}`, undefined);
  check('search/docno-hit', '文号（FWZH）命中 WJ0003（documentNumber 权重 3）',
    s3?.matched === 1 && s3?.items?.[0]?.WJBS === 'WJ0003' && s3.items[0].matchedIn.includes('documentNumber'), JSON.stringify(s3?.items?.[0]));

  const s4 = await call('GET', `${LP}/search?q=${encodeURIComponent('种质资源')}&scope=articles`, undefined);
  check('search/articles', 'scope=articles：条文命中 WJ0001 + snippet 含词条 + WJBS 关联',
    s4?.scope === 'articles' && Array.isArray(s4?.articles) && s4.articles.some((a) => a.wjbs === 'WJ0001' && a.snippet.includes('种子')), JSON.stringify(s4?.articles?.map((a) => a.wjbs)));
  check('search/note', '检索形态具名注记在面（流式确定性检索，不冒充 FTS5/bm25）',
    typeof s4?.note === 'string' && s4.note.includes('确定性'), String(s4?.note).slice(0, 50));

  const badQ = await call('GET', `${LP}/search?q=`, undefined);
  check('search/empty-q', '空 q → validation_error(400)', badQ?.code === 'validation_error' && badQ?.status === 400, JSON.stringify({ code: badQ?.code, status: badQ?.status }));
  const badScope = await call('GET', `${LP}/search?q=${encodeURIComponent('种子')}&scope=all`, undefined);
  check('search/bad-scope', 'scope=all → validation_error(400)（枚举外拒）', badScope?.code === 'validation_error' && badScope?.status === 400, JSON.stringify({ code: badScope?.code }));
  const noTerms = await call('GET', `${LP}/search?q=${encodeURIComponent('！！')}`, undefined);
  check('search/no-terms', '无可检索词条（全标点）→ validation_error(400)', noTerms?.code === 'validation_error' && noTerms?.status === 400, JSON.stringify({ code: noTerms?.code }));

  // 状态面初值 + 未配置/离线 fail-closed
  const st0 = await call('GET', `${LP}/update`, undefined);
  check('update/idle', 'GET update 初值：phase=idle、dataVersion=null、bundle=null',
    st0?.phase === 'idle' && st0?.dataVersion === null && st0?.bundle === null, JSON.stringify(st0));
  const noOps = await call('POST', `${LP}/update/check`, undefined);
  check('update/unconfigured-503', 'opsBase 缺省 → POST update/check 503 capability_unavailable（桩测形态 fail-closed，零外网）',
    noOps?.code === 'capability_unavailable' && noOps?.status === 503, JSON.stringify({ code: noOps?.code, status: noOps?.status }));
  const noOpsInstall = await call('POST', `${LP}/update/install`, undefined);
  check('update/install-noop', 'phase≠available 时 install 幂等返回现态（原版语义同款）',
    noOpsInstall?.phase === 'idle' || noOpsInstall?.phase === 'error', `phase=${noOpsInstall?.phase}`);
}

console.log('== 7) airplane gate ==');
{
  const { call } = await assemble({ opsBase: 'http://127.0.0.1:1', isOffline: () => true });
  const air = await call('POST', `${LP}/update/check`, undefined);
  check('update/airplane', 'setIsOffline(true) → POST update/check policy_blocked(403)（M21 离线闸接线）',
    air?.code === 'policy_blocked' && air?.status === 403, JSON.stringify({ code: air?.code, status: air?.status }));
}

// ---------------------------------------------------------------------------
// 8-10) 更新链全链（stub 远端 + 测试键签名单 + 合成 legal.db）
// ---------------------------------------------------------------------------
console.log('== 8-10) update chain (stub remote) ==');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB_HEX = publicKey.export({ format: 'der', type: 'spki' }).toString('hex');
const b64url = (b) => Buffer.from(b).toString('base64').replaceAll('+', '-').replaceAll('_', '/').replace(/=+$/, '');

/** 合成 legal.db（legal_meta schema_version=1/data_version + legal_document 3 行）。 */
const bundleSrcDir = mkdtempSync(join(tmpdir(), 'juscite-m08-srcdb-'));
const srcDbPath = join(bundleSrcDir, 'synthetic.db');
{
  const db = new Database(srcDbPath);
  db.exec(`CREATE TABLE legal_meta (key TEXT PRIMARY KEY, value TEXT);
           CREATE TABLE legal_document (id TEXT PRIMARY KEY, title TEXT NOT NULL);
           INSERT INTO legal_meta VALUES ('schema_version','1'),('data_version','20261119.1');
           INSERT INTO legal_document VALUES ('d1','种子法'),('d2','民法典'),('d3','合成法规甲');`);
  db.close();
}
const rawDb = readFileSync(srcDbPath);
const gzipped = gzipSync(rawDb);
const RAW_SHA = createHash('sha256').update(rawDb).digest('hex');
const GZ_SHA = createHash('sha256').update(gzipped).digest('hex');

/** stub 远端：/legal-data/latest（清单应答）+ /packages/legal.db.gz（数据包）。 */
let manifestToken = null;
let serveBytes = gzipped; // size-bad 用例改配
function startStub() {
  const server = http.createServer((sreq, sres) => {
    if (sreq.url.startsWith('/legal-data/latest')) {
      if (!manifestToken) { sres.statusCode = 204; sres.end(); return; }
      sres.setHeader('content-type', 'application/json');
      sres.end(JSON.stringify({ updateAvailable: true, signedManifest: manifestToken }));
      return;
    }
    if (sreq.url.startsWith('/packages/legal.db.gz')) {
      sres.setHeader('content-type', 'application/octet-stream');
      sres.end(serveBytes);
      return;
    }
    sres.statusCode = 404;
    sres.end();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}
const mkManifestToken = (over = {}) => {
  const manifest = {
    schemaVersion: 1,
    dataVersion: '20261119.1',
    documentCount: 3,
    packageBytes: gzipped.length,
    packageUrl: '/packages/legal.db.gz',
    packageSha256: GZ_SHA,
    databaseBytes: rawDb.length,
    databaseSha256: RAW_SHA,
    ...over,
  };
  const payload = Buffer.from(JSON.stringify(manifest), 'utf8');
  const sig = edSign(null, payload, privateKey);
  return `${b64url(payload)}.${b64url(sig)}`;
};

{
  const { server, base } = await startStub();
  try {
    // 8a. check → available
    manifestToken = mkManifestToken();
    const dbPathA = join(dataDir, 'modules', 'chain-a.db');
    const { call: callA } = await assemble({ dbPath: dbPathA, opsBase: base, manifestVerifyKeyHex: PUB_HEX });
    const chk = await callA('POST', `${LP}/update/check`, undefined);
    check('update/check-available', 'check → phase=available + latestVersion=20261119.1 + updateBytes=gz 大小（测试键验签通过、版本比较、delta 不搬注记）',
      chk?.phase === 'available' && chk?.latestVersion === '20261119.1' && chk?.updateBytes === gzipped.length, JSON.stringify(chk));
    // 8b. install → current + bundle 落位
    const inst = await callA('POST', `${LP}/update/install`, undefined);
    const bundlePath = join(dataDir, 'modules', 'bundle', 'legal.db');
    check('update/install-current', 'install → phase=current + dataVersion/bundle 台账（下载→gunzip→哈希/字节双校验→库校验→原子换库）',
      inst?.phase === 'current' && inst?.dataVersion === '20261119.1' && inst?.bundle?.documentCount === 3, JSON.stringify(inst));
    check('update/bundle-file', 'bundle 落 <dbDir 同目录>/bundle/legal.db（模块自有面，lccc 镜像只读零写入）',
      existsSync(bundlePath), bundlePath);
    const bd = new Database(bundlePath, { readonly: true });
    const dv = bd.prepare("SELECT value FROM legal_meta WHERE key='data_version'").pluck().get();
    const dc = Number(bd.prepare('SELECT COUNT(*) FROM legal_document').pluck().get());
    bd.close();
    check('update/bundle-valid', 'bundle 直读：legal_meta.data_version=20261119.1 + legal_document=3（三重库校验后产物可用）',
      dv === '20261119.1' && dc === 3, `dv=${dv} dc=${dc}`);
    const inst2 = await callA('POST', `${LP}/update/install`, undefined);
    check('update/install-idempotent', '无 pending 清单再 install → 幂等返回 current 态（原版语义）',
      inst2?.phase === 'current', `phase=${inst2?.phase}`);

    // 9. 篡改 payload（签名沿用）→ 验签必败 + bundle 不动
    const tamperedPayload = { schemaVersion: 1, dataVersion: '20261120.1', documentCount: 3, packageBytes: gzipped.length, packageUrl: '/packages/legal.db.gz', packageSha256: GZ_SHA, databaseBytes: rawDb.length, databaseSha256: RAW_SHA };
    const oldSig = manifestToken.split('.')[1];
    manifestToken = `${b64url(Buffer.from(JSON.stringify(tamperedPayload), 'utf8'))}.${oldSig}`;
    const chkBad = await callA('POST', `${LP}/update/check`, undefined);
    check('update/tampered-signature', '篡改 payload（签名不配）→ check phase=error「法规更新清单签名无效」+ pendingManifest 不落',
      chkBad?.phase === 'error' && String(chkBad?.error).includes('签名无效'), JSON.stringify(chkBad));
    const instBad = await callA('POST', `${LP}/update/install`, undefined);
    check('update/tampered-no-install', '验签败后无 pending → install 幂等返回 error 态 + bundle 文件仍在位',
      instBad?.phase === 'error' && existsSync(bundlePath), `phase=${instBad?.phase}`);

    // 10. 大小不符 → 具名 fail（错误路径 + 临时件清理；dataVersion 升版过版本
    // 比较闸——已装 20261119.1 后同版清单会被 current 短路）
    manifestToken = mkManifestToken({ dataVersion: '20261120.1', packageBytes: gzipped.length + 100 });
    serveBytes = gzipped; // 实发比清单声明的少 100 字节
    const chkSize = await callA('POST', `${LP}/update/check`, undefined);
    check('update/check-size-manifest', '清单 packageBytes+100 → check phase=available（字段校验只验格式与上限）',
      chkSize?.phase === 'available', `phase=${chkSize?.phase}`);
    const instSize = await callA('POST', `${LP}/update/install`, undefined);
    check('update/size-mismatch', '实发与清单不符 → install phase=error「法规数据包大小与清单不一致」（具名 fail，无半截安装）',
      instSize?.phase === 'error' && String(instSize?.error).includes('大小与清单不一致'), JSON.stringify(instSize));
    check('update/no-stale-part', '失败后 staged/part 临时件清理（bundle 目录无 .part 残留）',
      !existsSync(join(dataDir, 'modules', 'bundle', 'legal.db.part')) && !existsSync(join(dataDir, 'modules', 'bundle', 'legal.db.gz.part')), 'no .part left');
  } finally {
    server.close();
    manifestToken = null;
  }
}

// ---------------------------------------------------------------------------
// 11) spawn：HEAD serve-entry → facets/update-check 503 over wire。
// 批8-02（issue #41）：批5-03 serve-entry 随包缺省子集（packaging/laws-subset
// 缺省探测，业主钦定「断网可查」设计意图）使「无 env = 无镜像」前提消失；
// 无镜像场景按票面①改走 env 覆盖构造——JUSCITE_LAW_MIRROR_ROOT 指向空目录
// （serve-entry env 优先、缺省探测被跳过；模块 requireMirror 因
// legal_documents.csv 缺失仍 503 fail-closed，语义不变）。
// ---------------------------------------------------------------------------
console.log('== 11) spawn HTTP fail-closed (HEAD build serve-entry) ==');
{
  const dir = mkdtempSync(join(tmpdir(), 'juscite-m08-head-rt-'));
  const noMirrorDir = mkdtempSync(join(tmpdir(), 'juscite-m08-nomirror-'));
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', '18997', '--data-dir', dir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub', JUSCITE_LAW_MIRROR_ROOT: noMirrorDir },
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
    const ready = await waitReady(rt, 15000);
    if (check('spawn/ready', 'stub runtime 起服就绪', Boolean(ready), rt.stderr.slice(-200))) {
      const facets = await req(rt, `${LP}/facets`);
      const chk = await req(rt, `${LP}/update/check`, { method: 'POST' });
      check('spawn/fail-closed', 'mirror env=空目录（env 覆盖构造无镜像；批8-02 对齐批5-03 缺省子集新现实）→ facets 503 + update/check 503（真实装配态 fail-closed over wire）',
        facets.status === 503 && facets.json?.code === 'capability_unavailable' && chk.status === 503 && chk.json?.code === 'capability_unavailable',
        `facets=${facets.status}/${facets.json?.code} check=${chk.status}/${chk.json?.code}`);
    }
  } finally {
    cleanupRt(rt);
    try { rmSync(noMirrorDir, { recursive: true, force: true }); } catch {}
  }
}

try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
try { rmSync(mirrorDir, { recursive: true, force: true }); } catch {}
try { rmSync(bundleSrcDir, { recursive: true, force: true }); } catch {}
try { rmSync(BUILD, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-m08-search-facets'));
