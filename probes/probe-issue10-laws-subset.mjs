#!/usr/bin/env node
/**
 * probe-issue10-laws-subset — issue #10 Part B：lccc→laws 数据面接线验收。
 *
 * 被测面：
 *   A 真子集段（默认跑，零外部仓接触）：随包核心立法子集
 *      packaging/laws-subset/law-data-subset（构建期 tools/laws-subset-export.mjs
 *      对公库 dataset-latest 11-11 资产导出的逐字节子集）喂 law-library ——
 *      /mirror 锚点快照 complete + /search documents（corpus_search 主仓同义面）
 *      + /search scope=articles + /documents/:id/articles 双形（前缀 WJBS 与裸
 *      31 位码）+ /effectivity + /citation-gate（M08 效力闸随票时序联动）。
 *   B 更新链段（合成 mini-release，四层哈希链 E2E）：进程内 HTTP 服务 localhost
 *      合成发布件（release-SHA256SUMS → dataset-manifest.json → SHA256SUMS →
 *      文件）—— check phase=available → install（断点续传骨架+逐资产哈希+zip
 *      成员 raw_sha256+SHA256SUMS 逐条+原子换目录）→ phase=current + law-mirror
 *      落盘 + 安装面再挂 law-library 可检索（更新链→检索面闭环）；篡改字节负向
 *      = install 具名 error（哈希链拦发）。
 *
 * 口径：进程内（HEAD 临时 tsc 构建，零端口——B 段仅 loopback HTTP）；测试一律
 * 合成材料（A 段子集为公开数据逐字节子集）。
 * 运行：node probes/probe-issue10-laws-subset.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecks, ensureAbiCompatibleNode } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const SUBSET_DIR = join(REPO_ROOT, 'packaging', 'laws-subset', 'law-data-subset');

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-issue10-${process.pid}`);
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
  process.exit(finish('probe-issue10-laws-subset'));
}
const imp = (rel) => import(pathToFileURL(join(BUILD, rel)).href);
process.on('exit', () => { try { rmSync(BUILD, { recursive: true, force: true }); } catch {} });

const { Router } = await imp('server/router.js');
const { mountHostCapabilitiesModule } = await imp('modules/host-capabilities.js');
const { LAW_MODULE_NAME, mountLawLibraryModule } = await imp('modules/law-library.js');

const BASELINE_LINES = [
  'GET /v1/runtime/info', 'GET /v1/threads', 'POST /v1/threads', 'GET /v1/threads/:id', 'PATCH /v1/threads/:id',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/threads/:id/turns/:turnId',
  'DELETE /v1/threads/:id', 'POST /v1/threads/:id/turns', 'GET /v1/usage',
];
const shaOf = (ls) => createHash('sha256').update(ls.join('\n'), 'utf8').digest('hex');

/** 进程内装配（c3-law-library 同款；mirrorRoot/lcccReleaseBase 可注入）。 */
function assemble({ mirrorRoot, lcccReleaseBase } = {}) {
  const router = new Router();
  for (const line of BASELINE_LINES) {
    const sp = line.indexOf(' ');
    router.add(line.slice(0, sp), line.slice(sp + 1), () => ({}));
  }
  mountHostCapabilitiesModule(router, {
    store: { getThread: () => undefined, getTurn: () => undefined, listItemsOfTurn: () => [] },
    bus: { emit: () => ({ seq: 0 }) },
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-issue10-law-'));
  const mounted = mountLawLibraryModule(router, {
    dbPath: join(dataDir, 'modules', `${LAW_MODULE_NAME}.db`),
    mirrorRoot,
    lcccReleaseBase,
  });
  const call = async (method, path, body) => {
    const resolved = router.resolve(method, path.split('?')[0]);
    if (!resolved || resolved === 'method_mismatch') return { noRoute: true };
    try {
      return await resolved.handler({}, { params: resolved.params ?? {}, query: new URLSearchParams(path.split('?')[1] ?? '') }, body, undefined);
    } catch (err) {
      return { thrown: true, code: err?.code, status: err?.status, message: err?.message };
    }
  };
  return { router, mounted, call, dataDir };
}

if (!existsSync(join(SUBSET_DIR, 'SHA256SUMS'))) {
  check('A/子集在位', '随包子集不在位（tools/laws-subset-export.mjs 先跑）', false, SUBSET_DIR);
  process.exit(finish('probe-issue10-laws-subset'));
}

// ---------------------------------------------------------------------------
// A) 真子集段：随包子集喂 law-library（corpus_search 主仓同义面 + M08 效力闸）
// ---------------------------------------------------------------------------
console.log('== A) bundled subset -> law-library ==');
{
  const { call, mounted } = assemble({ mirrorRoot: SUBSET_DIR });
  const snap = await call('GET', '/v1/juscite.law.library/mirror');
  check('A/mirror-complete', '随包子集锚点快照 complete=true（4 CSV+SHA256SUMS 在位）',
    snap?.complete === true && snap?.files?.length === 5, JSON.stringify(snap?.files));
  check('A/mirror-sha-entries', '子集 SHA256SUMS 条目=4（子集口径，非全量 40872）',
    snap?.shaEntries === 4, `shaEntries=${snap?.shaEntries}`);

  const search = await call('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent('中华人民共和国民法典') + '&limit=20');
  const civilCode = (search?.items ?? []).find((it) => String(it?.BT ?? '') === '中华人民共和国民法典') ?? (search?.items ?? []).find((it) => String(it?.BT ?? '').includes('民法典'));
  check('A/search-documents', 'corpus_search 同义面：子集内命中民法典（0100 法律在核心子集闭集内）',
    search?.scope === 'documents' && !!civilCode, JSON.stringify((search?.items ?? []).slice(0, 2).map((i) => i.BT)));

  const wjbs = civilCode?.WJBS ?? '';
  const articles = await call('GET', `/v1/juscite.law.library/documents/${encodeURIComponent(wjbs)}/articles?limit=5`);
  check('A/articles-prefixed', '条文读取（前缀 WJBS 形）：真镜像 contents 裸码列经双形匹配命中（issue #10 存量缺口回归）',
    Array.isArray(articles?.articles) && articles.articles.length > 0 && articles.articles.every((a) => a.text.length > 0),
    `total=${articles?.total} first=${String(articles?.articles?.[0]?.text ?? '').slice(0, 40)}`);
  const bare = wjbs.startsWith('1.2.156.3005.6-') ? wjbs.slice('1.2.156.3005.6-'.length) : wjbs;
  const articlesBare = await call('GET', `/v1/juscite.law.library/documents/${encodeURIComponent(bare)}/articles?limit=5`);
  check('A/articles-bare', '条文读取（裸 31 位码形）：同一批条文命中（双形互认）',
    articlesBare?.total === articles?.total && articlesBare?.articles?.length === articles?.articles?.length,
    `total=${articlesBare?.total}`);

  const articleHit = articles?.articles?.[0]?.text ?? '';
  const keyword = articleHit.slice(0, 8);
  const searchArticles = await call('GET', `/v1/juscite.law.library/search?q=${encodeURIComponent(keyword)}&scope=articles&limit=5`);
  check('A/search-articles', 'scope=articles 条文检索：子集 contents 面命中',
    (searchArticles?.articles ?? []).length > 0, `collected=${searchArticles?.articlesCollected}`);

  const eff = await call('GET', `/v1/juscite.law.library/effectivity?wjbs=${encodeURIComponent(wjbs)}&as_of=20240601`);
  check('A/effectivity', 'M08 效力闸（随票时序联动）：民法典 as_of=20240601 → status_label ∈ 5 值闭集且窗口=yes',
    eff?.found === true && ['有效', '尚未施行', '已修改', '已废止', '已失效'].includes(String(eff?.status_label)) && eff?.in_force_window === 'yes',
    JSON.stringify({ label: eff?.status_label, window: eff?.in_force_window, signs_current: eff?.signs_current }));
  const gate = await call('GET', `/v1/juscite.law.library/citation-gate?wjbs=${encodeURIComponent(wjbs)}&as_of=20240601`);
  check('A/citation-gate', '引证闸三值闭集：decision ∈ {ALLOWED,BLOCKED,UNKNOWN}',
    ['ALLOWED', 'BLOCKED', 'UNKNOWN'].includes(String(gate?.decision)),
    `decision=${gate?.decision}`);
  const effRepealed = await call('GET', `/v1/juscite.law.library/effectivity?wjbs=${encodeURIComponent(wjbs)}&as_of=`);
  check('A/effectivity-no-asof', '缺 as_of → 不签任意时点（unknown fail-closed 口径）',
    effRepealed?.in_force_window === 'unknown', JSON.stringify({ window: effRepealed?.in_force_window }));
  mounted.host.disposeModule(LAW_MODULE_NAME);
}

// ---------------------------------------------------------------------------
// B) 更新链段：合成 mini-release 四层哈希链 E2E（check→install→检索闭环+篡改负向）
// ---------------------------------------------------------------------------
console.log('== B) lccc update chain (synthetic mini release) ==');

/** 合成 zip（store 法；inflateZipMember 兼容形态）。 */
function makeStoreZip(name, data) {
  const nameBuf = Buffer.from(name, 'utf8');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt16LE(0, 8); // store
  header.writeUInt32LE(0, 10);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  return Buffer.concat([header, nameBuf, data]);
}
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

// 合成 WJBS 体=31 位且 [14,22) 内嵌 GBRQ（resolve_effectivity 的
// code_promulgation_date_matches_gbrq 结构闸与真实编码同构）
const mkBody = (tail, gbrq) => '11000000001202' + gbrq + tail;

function buildMiniRelease(dir) {
  const DOCS_HEADER = 'WJBS,FLFGDZWJFLDM,FLBMFLDM,BT,TZ,ZDJGDM,ZDJGMC,FWJGSM,SXX,TGJGDM,TGJGMC,PZJGDM,PZJGMC,FWZH,TGRQ,PZRQ,GBRQ,SXRQ,SHXRQ,CWRQ,FBRQ,DE_01001,DE_01002,DE_01003,DE_01004,DE_01005,DE_01006,DE_01007,DE_01010,DE_01011,DE_01012,DE_01013,DE_01014,DE_01015,DE_01016,DE_01017,DE_01018,DE_01019,DE_01020,DE_01021';
  const docRow = (fields) => DOCS_HEADER.split(',').map((name) => fields[name] ?? '').join(',');
  const mkLaw = (w, bt, sxx, extra) => docRow({
    WJBS: '1.2.156.3005.6-' + w, FLFGDZWJFLDM: '0100', BT: bt,
    ZDJGDM: '1100000001', ZDJGMC: '全国人民代表大会常务委员会', SXX: sxx,
    FWZH: extra?.fwzh ?? '', GBRQ: extra?.gbrq ?? '20200101', SXRQ: extra?.sxrq ?? '20200101',
    SHXRQ: extra?.shxrq ?? '', DE_01001: w, DE_01002: bt, DE_01018: sxx,
  });
  const docsRows = [
    '﻿' + DOCS_HEADER,
    mkLaw(mkBody('000010001', '20200101'), '合成测试法一', '01', { fwzh: '测试公告第1号' }),
    mkLaw(mkBody('000010002', '20210101'), '合成测试法二', '04', { fwzh: '测试公告第2号', gbrq: '20210101', sxrq: '20210101' }),
    docRow({ WJBS: '1.2.156.3005.6-' + mkBody('000010003', '20220101'), FLFGDZWJFLDM: '1300', BT: '合成部门规章（不入子集闭集）', ZDJGDM: '1100000001', ZDJGMC: '某部门', SXX: '01', DE_01001: mkBody('000010003', '20220101'), DE_01018: '01' }),
  ];
  const docs = Buffer.from(docsRows.join('\r\n') + '\r\n', 'utf8');
  const contentsRows = [
    '\uFEFFDE_01001,DE_02001,DE_02002,DE_02003,DE_02004,DE_02005',
    '' + mkBody('000010001', '20200101') + ',000000000000010100,第一条 为了测试合成的法律检索面，本条规定了搜索关键词「栖凤梧桐」。,章,,',
    mkBody('000010001', '20200101') + ',000000000000010200,第二条 本法自公布之日起施行。,章,,',
    mkBody('000010002', '20210101') + ',000000000000010100,第一条 已废止的合成测试法二不含目标关键词。,章,,',
  ];
  const contents = Buffer.from(contentsRows.join('\r\n') + '\r\n', 'utf8');
  const relations = Buffer.from('\uFEFFDE_03001,DE_03002,DE_03003,DE_03004\r\n', 'utf8');
  const sources = Buffer.from('\uFEFFDE_04001,DE_04002,DE_04003,DE_04004\r\n', 'utf8');
  const docsZip = makeStoreZip('legal_documents.csv', docs);
  const contentsZip = makeStoreZip('legal_contents.csv', contents);
  const files = {
    'legal_documents.csv.zip': docsZip,
    'legal_contents.csv.zip': contentsZip,
    'legal_relations.csv': relations,
    'legal_sources.csv': sources,
  };
  const fileEntries = [];
  for (const [name, data] of Object.entries(files)) {
    const rawSha = name.endsWith('.zip') ? sha256(name === 'legal_documents.csv.zip' ? docs : contents) : sha256(data);
    fileEntries.push({
      asset_name: name, asset_sha256: sha256(data), asset_size: data.length,
      raw_sha256: rawSha, raw_size: (name === 'legal_documents.csv.zip' ? docs : contents).length,
      row_count: name === 'legal_documents.csv.zip' ? 3 : 3,
      compression: name.endsWith('.zip') ? 'zip-deflate-9' : 'none', source_name: name.replace('.zip', ''),
    });
  }
  const shaSumsLines = [
    `${sha256(docs)}  legal_documents.csv`,
    `${sha256(contents)}  legal_contents.csv`,
    `${sha256(relations)}  legal_relations.csv`,
    `${sha256(sources)}  legal_sources.csv`,
  ];
  const shaSums = Buffer.from(shaSumsLines.join('\n') + '\n', 'utf8');
  fileEntries.push({ asset_name: 'SHA256SUMS', asset_sha256: sha256(shaSums), asset_size: shaSums.length, compression: 'none', source_name: 'SHA256SUMS' });
  const treeSha = sha256(Buffer.from('mini-release-tree'));
  const commitSha = 'c'.repeat(40);
  const manifest = {
    dataset: { tree_sha256: treeSha, source_sha256sums_sha256: sha256(shaSums), schema_version: '2.3.0' },
    release: { commit_sha: commitSha, tag: 'dataset-latest', run_id: 'probe.1' },
    files: fileEntries,
    manifest_schema_version: 1,
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const releaseSums = new Map([[ 'dataset-manifest.json', sha256(manifestBuf) ]]);
  for (const [name, data] of Object.entries(files)) releaseSums.set(name, sha256(data));
  releaseSums.set('SHA256SUMS', sha256(shaSums));
  const releaseSumsBuf = Buffer.from([...releaseSums.entries()].map(([n, h]) => `${h}  ${n}`).join('\n') + '\n', 'utf8');
  writeFileSync(join(dir, 'release-SHA256SUMS'), releaseSumsBuf);
  writeFileSync(join(dir, 'dataset-manifest.json'), manifestBuf);
  writeFileSync(join(dir, 'SHA256SUMS'), shaSums);
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
  return { treeSha, commitSha, totalBytes: [...releaseSums.keys()].filter((n) => n !== 'dataset-manifest.json').reduce((acc, n) => acc + (n === 'SHA256SUMS' ? shaSums.length : files[n].length), 0) };
}

function serveDir(dir) {
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '');
    const p = join(dir, name);
    if (!name || !existsSync(p)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-length': statSync(p).size });
    const data = readFileSync(p);
    res.end(data);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

{
  const work = mkdtempSync(join(tmpdir(), 'juscite-issue10-rel-'));
  const good = join(work, 'good');
  const tampered = join(work, 'tampered');
  mkdirSync(good, { recursive: true });
  mkdirSync(tampered, { recursive: true });
  const rel = buildMiniRelease(good);
  for (const f of ['release-SHA256SUMS', 'dataset-manifest.json', 'SHA256SUMS', 'legal_documents.csv.zip', 'legal_contents.csv.zip', 'legal_relations.csv', 'legal_sources.csv']) {
    const src = readFileSync(join(good, f));
    writeFileSync(join(tampered, f), f === 'legal_documents.csv.zip' ? Buffer.concat([src, Buffer.from('x')]) : src);
  }

  // B1 正向：check → available → install → current → law-mirror 落盘 → 检索闭环
  const s1 = await serveDir(good);
  try {
    const { call, dataDir } = assemble({ lcccReleaseBase: `http://127.0.0.1:${s1.port}/` });
    const pre = await call('GET', '/v1/juscite.law.library/update');
    check('B/update-idle', '未 check 前 phase=idle（状态机缺省）', pre?.phase === 'idle', `phase=${pre?.phase}`);
    const chk = await call('POST', '/v1/juscite.law.library/update/check');
    check('B/check-available', 'check → phase=available（四层链前两层核对过，tree 版本不同）',
      chk?.phase === 'available' && typeof chk?.updateBytes === 'number' && chk.updateBytes > 0,
      JSON.stringify({ phase: chk?.phase, bytes: chk?.updateBytes, latest: chk?.latestVersion }));
    const installed = await call('POST', '/v1/juscite.law.library/update/install');
    check('B/install-current', 'install → phase=current（逐资产哈希+zip 成员 raw_sha256+SHA256SUMS 逐条+原子换目录全过）',
      installed?.phase === 'current' && String(installed?.dataVersion ?? '').length === 64,
      JSON.stringify({ phase: installed?.phase, error: installed?.error, v: installed?.dataVersion }));
    const mirrorDir = join(dataDir, 'modules', 'law-mirror');
    check('B/law-mirror-layout', 'law-mirror 落盘布局=4 CSV+SHA256SUMS+标记（lccc 唯一镜像承载位）',
      ['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS', '.lccc-install.json']
        .every((n) => existsSync(join(mirrorDir, n))), mirrorDir);
    const chkAgain = await call('POST', '/v1/juscite.law.library/update/check');
    check('B/check-current-idempotent', '同树再 check → phase=current（tree_sha256 同值幂等）',
      chkAgain?.phase === 'current', `phase=${chkAgain?.phase}`);

    // 安装面再挂 law-library → 检索闭环（DoD：更新链喂 laws 检索面）
    const { call: call2, mounted: mounted2 } = assemble({ mirrorRoot: mirrorDir });
    const snap2 = await call2('GET', '/v1/juscite.law.library/mirror');
    check('B/installed-mirror-complete', '安装面完整（complete=true，shaEntries=4）',
      snap2?.complete === true && snap2?.shaEntries === 4, `complete=${snap2?.complete} shaEntries=${snap2?.shaEntries}`);
    const found = await call2('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent('合成测试法一') + '&limit=5');
    check('B/installed-search', '更新链安装面检索命中（合成标题词；更新链→laws 检索面闭环）',
      found?.scope === 'documents' && (found?.items ?? []).length === 1,
      JSON.stringify((found?.items ?? []).map((i) => i.BT)));
    const articlesQ = await call2('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent('栖凤梧桐') + '&scope=articles&limit=5');
    check('B/installed-articles', '安装面 scope=articles 条文检索命中（contents 面）',
      (articlesQ?.articles ?? []).length >= 1, 'collected=' + articlesQ?.articlesCollected);
    const eff2 = await call2('GET', '/v1/juscite.law.library/effectivity?wjbs=' + '1.2.156.3005.6-' + mkBody('000010001', '20200101') + '&as_of=20240601');
    check('B/installed-effectivity', '安装面 M08 效力闸：合成 01 法 as_of=20240601 窗口=yes',
      eff2?.found === true && eff2?.in_force_window === 'yes', JSON.stringify({ label: eff2?.status_label, window: eff2?.in_force_window }));
    const gate2 = await call2('GET', '/v1/juscite.law.library/citation-gate?wjbs=' + '1.2.156.3005.6-' + mkBody('000010002', '20210101') + '&as_of=20240601');
    check('B/installed-gate-blocked', '已废止（SXX=04）合成法 → 引证闸恒 BLOCKED',
      gate2?.decision === 'BLOCKED', `decision=${gate2?.decision}`);
    mounted2.host.disposeModule(LAW_MODULE_NAME);
  } finally {
    s1.server.close();
  }

  // B2 负向：篡改字节 → install 具名 error（哈希链拦发）
  const s2 = await serveDir(tampered);
  try {
    const { call, dataDir } = assemble({ lcccReleaseBase: `http://127.0.0.1:${s2.port}/` });
    const chk = await call('POST', '/v1/juscite.law.library/update/check');
    check('B2/check-available', '篡改件 check：清单两层仍自洽（篡改在资产字节，不在清单面）→ phase=available',
      chk?.phase === 'available', `phase=${chk?.phase}`);
    const installed = await call('POST', '/v1/juscite.law.library/update/install');
    check('B2/install-refused', '篡改件 install → 下载面 SHA256 双校验具名拦发（phase=error，完整性校验失败）',
      installed?.phase === 'error' && String(installed?.error ?? '').length > 0, JSON.stringify({ phase: installed?.phase, error: installed?.error }));
    check('B2/mirror-untouched', '篡改件不落盘（error 态 law-mirror 零写入）',
      !existsSync(join(dataDir, 'modules', 'law-mirror', 'legal_documents.csv')),
      join(dataDir, 'modules', 'law-mirror'));
  } finally {
    s2.server.close();
    try { rmSync(work, { recursive: true, force: true }); } catch {}
  }
}

process.exit(finish('probe-issue10-laws-subset'));
