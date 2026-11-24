#!/usr/bin/env node
/**
 * probe-95-mirror-switch — #95 票面验收：法规包装完自动切镜像（指纹验证过才切/失败保旧镜像）。
 *
 * 被测面（law-library 既有链存量面，零新路由）：
 *   A 正向切换：旧镜像（合成 v1 平面布局）在位 → 合成 mini-release v2（内容不同）
 *      check→install → phase=current + mirror 台账（root=law-mirror/fingerprint=
 *      <docsBytes>:<shaEntries>）→ **同一挂载不重挂**读面即走新镜像（旧法 0 命中/
 *      新法 1 命中）+ GET /mirror 快照 root=law-mirror complete + 标记含
 *      source_sha256sums_sha256 锚（=安装位 SHA256SUMS 自哈希）。
 *   B 负向保旧：清单 raw_size 谎报（哈希全诚实，恰绕过四层链、只被切换闸抓）
 *      → install phase=error 具名「指纹验证失败」+ law-mirror 不落盘 + mirrorRoot
 *      不动（旧法照常命中）+ mirror 台账保持 null。
 *   C 重启持久面：A 的 dataDir 起 HEAD serve-entry（零 env 覆盖）→ 安装面被
 *      优先锚定（/mirror root=law-mirror）；篡改 law-mirror/SHA256SUMS 字节 →
 *      再重启 → 锚定退回随包子集（serve-entry 重启锚=标记 sums 锚核对，失败保旧）。
 *
 * 口径：进程内（HEAD 临时 tsc 构建，零端口——A/B 段仅 loopback HTTP；C 段起本地
 * serve-entry）；测试一律合成材料。
 * 运行：node probes/probe-95-mirror-switch.mjs（全绿 exit 0；破线 exit 1）
 */
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeChecks, ensureAbiCompatibleNode, waitReady, req, cleanupRt } from './rig.mjs';

ensureAbiCompatibleNode();

const { check, finish } = makeChecks();

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const RT = join(REPO_ROOT, 'runtime');
const TSC = join(RT, 'node_modules', 'typescript', 'bin', 'tsc');
const SUBSET_DIR = join(REPO_ROOT, 'packaging', 'laws-subset', 'law-data-subset');
const PORT = 18996;

console.log('== 1) fresh tsc build of HEAD source ==');
const BUILD = join(RT, `.probe-build-95-${process.pid}`);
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
  process.exit(finish('probe-95-mirror-switch'));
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

/** 进程内装配（probe-issue10 同款；mirrorRoot/lcccReleaseBase 可注入）。 */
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
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-95-law-'));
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

// ---------------------------------------------------------------------------
// 合成材料：平面镜像布局（旧镜像）+ lccc mini-release（新镜像发布件）
// ---------------------------------------------------------------------------

const DOCS_HEADER = 'WJBS,FLFGDZWJFLDM,FLBMFLDM,BT,TZ,ZDJGDM,ZDJGMC,FWJGSM,SXX,TGJGDM,TGJGMC,PZJGDM,PZJGMC,FWZH,TGRQ,PZRQ,GBRQ,SXRQ,SHXRQ,CWRQ,FBRQ,DE_01001,DE_01002,DE_01003,DE_01004,DE_01005,DE_01006,DE_01007,DE_01010,DE_01011,DE_01012,DE_01013,DE_01014,DE_01015,DE_01016,DE_01017,DE_01018,DE_01019,DE_01020,DE_01021';
const docRow = (fields) => DOCS_HEADER.split(',').map((name) => fields[name] ?? '').join(',');
/** 合成 WJBS 体=31 位且 [14,22) 内嵌 GBRQ（与真实编码同构）。 */
const mkBody = (tail, gbrq) => '11000000001202' + gbrq + tail;
const mkLaw = (w, bt, sxx, extra) => docRow({
  WJBS: '1.2.156.3005.6-' + w, FLFGDZWJFLDM: '0100', BT: bt,
  ZDJGDM: '1100000001', ZDJGMC: '全国人民代表大会常务委员会', SXX: sxx,
  FWZH: extra?.fwzh ?? '', GBRQ: extra?.gbrq ?? '20200101', SXRQ: extra?.sxrq ?? '20200101',
  SHXRQ: extra?.shxrq ?? '', DE_01001: w, DE_01002: bt, DE_01018: sxx,
});
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

const OLD_TITLE = '合成旧镜像法甲';
const NEW_TITLE = '合成镜像切换法乙';

/** 旧镜像 v1（平面布局：4 CSV + SHA256SUMS，内容=旧法甲）。 */
function buildFlatMirror(dir) {
  const docs = Buffer.from([
    '\uFEFF' + DOCS_HEADER,
    mkLaw(mkBody('000020001', '20200301'), OLD_TITLE, '01', { gbrq: '20200301', sxrq: '20200301' }),
  ].join('\r\n') + '\r\n', 'utf8');
  const contents = Buffer.from([
    '\uFEFFDE_01001,DE_02001,DE_02002,DE_02003,DE_02004,DE_02005',
    mkBody('000020001', '20200301') + ',000000000000010100,第一条 旧镜像独有的关键词「古渡残碑」。,章,,',
  ].join('\r\n') + '\r\n', 'utf8');
  const relations = Buffer.from('\uFEFFDE_03001,DE_03002,DE_03003,DE_03004\r\n', 'utf8');
  const sources = Buffer.from('\uFEFFDE_04001,DE_04002,DE_04003,DE_04004\r\n', 'utf8');
  const files = { 'legal_documents.csv': docs, 'legal_contents.csv': contents, 'legal_relations.csv': relations, 'legal_sources.csv': sources };
  const sums = Buffer.from(Object.entries(files).map(([n, d]) => `${sha256(d)}  ${n}`).join('\n') + '\n', 'utf8');
  mkdirSync(dir, { recursive: true });
  for (const [n, d] of Object.entries(files)) writeFileSync(join(dir, n), d);
  writeFileSync(join(dir, 'SHA256SUMS'), sums);
  return { docs };
}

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

/** 新镜像 v2 发布件（内容=新法乙；rawSizeDelta 供 B 段谎报 raw_size 造切换闸拒绝）。 */
function buildMiniRelease(dir, { rawSizeDelta = 0 } = {}) {
  const docs = Buffer.from([
    '\uFEFF' + DOCS_HEADER,
    mkLaw(mkBody('000030001', '20240601'), NEW_TITLE, '01', { gbrq: '20240601', sxrq: '20240601' }),
  ].join('\r\n') + '\r\n', 'utf8');
  const contents = Buffer.from([
    '\uFEFFDE_01001,DE_02001,DE_02002,DE_02003,DE_02004,DE_02005',
    mkBody('000030001', '20240601') + ',000000000000010100,第一条 新镜像独有的关键词「栖凤新梧」。,章,,',
  ].join('\r\n') + '\r\n', 'utf8');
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
    const raw = name === 'legal_documents.csv.zip' ? docs : name === 'legal_contents.csv.zip' ? contents : data;
    fileEntries.push({
      asset_name: name, asset_sha256: sha256(data), asset_size: data.length,
      raw_sha256: sha256(raw), raw_size: raw.length + (name === 'legal_documents.csv.zip' ? rawSizeDelta : 0),
      row_count: name === 'legal_documents.csv.zip' ? 1 : 1,
      compression: name.endsWith('.zip') ? 'zip-deflate-9' : 'none', source_name: name.replace('.zip', ''),
    });
  }
  const shaSums = Buffer.from([
    `${sha256(docs)}  legal_documents.csv`,
    `${sha256(contents)}  legal_contents.csv`,
    `${sha256(relations)}  legal_relations.csv`,
    `${sha256(sources)}  legal_sources.csv`,
  ].join('\n') + '\n', 'utf8');
  fileEntries.push({ asset_name: 'SHA256SUMS', asset_sha256: sha256(shaSums), asset_size: shaSums.length, compression: 'none', source_name: 'SHA256SUMS' });
  const treeSha = sha256(Buffer.from('mirror-switch-tree-95'));
  const commitSha = 'd'.repeat(40);
  const manifest = {
    dataset: { tree_sha256: treeSha, source_sha256sums_sha256: sha256(shaSums), schema_version: '2.3.0' },
    release: { commit_sha: commitSha, tag: 'dataset-latest', run_id: 'probe95.1' },
    files: fileEntries,
    manifest_schema_version: 1,
  };
  const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  const releaseSums = new Map([['dataset-manifest.json', sha256(manifestBuf)]]);
  for (const [name, data] of Object.entries(files)) releaseSums.set(name, sha256(data));
  releaseSums.set('SHA256SUMS', sha256(shaSums));
  const releaseSumsBuf = Buffer.from([...releaseSums.entries()].map(([n, h]) => `${h}  ${n}`).join('\n') + '\n', 'utf8');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'release-SHA256SUMS'), releaseSumsBuf);
  writeFileSync(join(dir, 'dataset-manifest.json'), manifestBuf);
  writeFileSync(join(dir, 'SHA256SUMS'), shaSums);
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
  return { docsBytes: docs.length, documentCount: 1 };
}

function serveDir(dir) {
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\//, '');
    const p = join(dir, name);
    if (!name || !existsSync(p)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-length': statSync(p).size });
    res.end(readFileSync(p));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

if (!existsSync(join(SUBSET_DIR, 'SHA256SUMS'))) {
  check('C/子集在位', '随包子集不在位（C 段重启锚定退回面依赖）', false, SUBSET_DIR);
  process.exit(finish('probe-95-mirror-switch'));
}

// ---------------------------------------------------------------------------
// A) 正向：装完自动切镜像（同一挂载读面即走新镜像）
// ---------------------------------------------------------------------------
console.log('== A) install -> auto mirror switch ==');
const work = mkdtempSync(join(tmpdir(), 'juscite-95-rel-'));
const oldMirrorDir = join(work, 'old-mirror');
const releaseDir = join(work, 'release');
buildFlatMirror(oldMirrorDir);
const rel = buildMiniRelease(releaseDir);
const s1 = await serveDir(releaseDir);
let dataDirA;
try {
  const { call, dataDir } = assemble({ mirrorRoot: oldMirrorDir, lcccReleaseBase: `http://127.0.0.1:${s1.port}/` });
  dataDirA = dataDir;
  const lawMirrorDir = join(dataDir, 'modules', 'law-mirror');

  const preState = await call('GET', '/v1/juscite.law.library/update');
  check('A/state-mirror-null', '装前状态面 mirror 台账=null（尚无切换）', preState?.mirror === null, JSON.stringify(preState?.mirror));
  const oldHit = await call('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent(OLD_TITLE) + '&limit=5');
  check('A/old-mirror-active', '装前读面走旧镜像（旧法甲 1 命中）', (oldHit?.items ?? []).length === 1, JSON.stringify((oldHit?.items ?? []).map((i) => i.BT)));

  const chk = await call('POST', '/v1/juscite.law.library/update/check');
  check('A/check-available', 'check → phase=available', chk?.phase === 'available', `phase=${chk?.phase}`);
  const installed = await call('POST', '/v1/juscite.law.library/update/install');
  check('A/install-current', 'install → phase=current（四层链+切换闸全过）',
    installed?.phase === 'current' && String(installed?.dataVersion ?? '').length === 64,
    JSON.stringify({ phase: installed?.phase, error: installed?.error }));
  check('A/mirror-ledger', 'mirror 台账：root=law-mirror + fingerprint=<docsBytes>:<shaEntries> + documentCount',
    installed?.mirror?.root === lawMirrorDir
    && installed?.mirror?.fingerprint === `${rel.docsBytes}:4`
    && installed?.mirror?.documentCount === rel.documentCount
    && typeof installed?.mirror?.switchedAt === 'string',
    JSON.stringify(installed?.mirror));

  // #95 核心断言：同一挂载不重挂，读面已切新镜像
  const newHit = await call('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent(NEW_TITLE) + '&limit=5');
  check('A/switched-new-content', '装完同挂载读面即走新镜像（新法乙 1 命中）', (newHit?.items ?? []).length === 1, JSON.stringify((newHit?.items ?? []).map((i) => i.BT)));
  const oldGone = await call('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent(OLD_TITLE) + '&limit=5');
  check('A/switched-old-gone', '旧法甲 0 命中（旧镜像不再是活动读源）', (oldGone?.items ?? []).length === 0, `matched=${oldGone?.matched}`);
  const kwHit = await call('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent('栖凤新梧') + '&scope=articles&limit=5');
  check('A/switched-articles', '新镜像 contents 面（条文检索）可达', (kwHit?.articles ?? []).length >= 1, 'collected=' + kwHit?.articlesCollected);

  const snap = await call('GET', '/v1/juscite.law.library/mirror');
  check('A/snapshot-root', '锚点快照 root=law-mirror 且 complete（快照面跟随切换）',
    snap?.root === lawMirrorDir && snap?.complete === true && snap?.shaEntries === 4,
    JSON.stringify({ root: snap?.root, complete: snap?.complete, shaEntries: snap?.shaEntries }));
  const marker = JSON.parse(readFileSync(join(lawMirrorDir, '.lccc-install.json'), 'utf8'));
  const sumsSha = sha256(readFileSync(join(lawMirrorDir, 'SHA256SUMS')));
  check('A/marker-anchored', '标记=过闸后才写且含 source_sha256sums_sha256 锚（=安装位 SHA256SUMS 自哈希）',
    marker.tree_sha256 === installed?.dataVersion && marker.source_sha256sums_sha256 === sumsSha,
    JSON.stringify(marker));
  const chkAgain = await call('POST', '/v1/juscite.law.library/update/check');
  check('A/check-idempotent', '同树再 check → current（幂等不受切换影响）', chkAgain?.phase === 'current', `phase=${chkAgain?.phase}`);
} finally {
  s1.server.close();
}

// ---------------------------------------------------------------------------
// B) 负向：指纹闸拒切（raw_size 谎报恰绕过四层链、只被切换闸抓）→ 保旧镜像
// ---------------------------------------------------------------------------
console.log('== B) fingerprint gate refused -> keep old mirror ==');
{
  const tamperedDir = join(work, 'release-rawsize-lie');
  buildMiniRelease(tamperedDir, { rawSizeDelta: 1 });
  const s2 = await serveDir(tamperedDir);
  try {
    const { call, dataDir } = assemble({ mirrorRoot: oldMirrorDir, lcccReleaseBase: `http://127.0.0.1:${s2.port}/` });
    const chk = await call('POST', '/v1/juscite.law.library/update/check');
    check('B/check-available', 'raw_size 谎报 check 仍 available（哈希链不查 raw_size）', chk?.phase === 'available', `phase=${chk?.phase}`);
    const installed = await call('POST', '/v1/juscite.law.library/update/install');
    check('B/gate-refused', '切换闸拒切：phase=error 具名「指纹验证失败…已保留旧镜像」',
      installed?.phase === 'error' && String(installed?.error ?? '').includes('指纹验证失败') && String(installed?.error ?? '').includes('保留旧镜像'),
      JSON.stringify({ phase: installed?.phase, error: installed?.error }));
    check('B/ledger-kept-null', 'mirror 台账保持 null（未切换不记账）', installed?.mirror === null, JSON.stringify(installed?.mirror));
    const oldStill = await call('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent(OLD_TITLE) + '&limit=5');
    check('B/old-mirror-kept', '失败保旧镜像：mirrorRoot 未动（旧法甲仍 1 命中）', (oldStill?.items ?? []).length === 1, `matched=${oldStill?.matched}`);
    const newAbsent = await call('GET', '/v1/juscite.law.library/search?q=' + encodeURIComponent(NEW_TITLE) + '&limit=5');
    check('B/new-not-served', '未验证树零出线（新法乙 0 命中）', (newAbsent?.items ?? []).length === 0, `matched=${newAbsent?.matched}`);
    const lawMirrorDir = join(dataDir, 'modules', 'law-mirror');
    check('B/no-tree-no-marker', '未过闸不落盘：law-mirror 树与标记均不在场（首装无 .bak=未验证树清除）',
      !existsSync(lawMirrorDir), lawMirrorDir);
  } finally {
    s2.server.close();
  }
}

// ---------------------------------------------------------------------------
// C) 重启持久面：serve-entry 零 env → 安装面优先锚定；sums 篡改 → 退回随包子集
// ---------------------------------------------------------------------------
console.log('== C) restart persistence (serve-entry anchor) ==');
async function spawnRt(dataDir) {
  const child = spawn(process.execPath, [join(BUILD, 'cli', 'serve-entry.js'), '--host', '127.0.0.1', '--port', String(PORT), '--data-dir', dataDir], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-95', JUSCITE_DELEGATE: 'stub' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir: null, base: `http://127.0.0.1:${PORT}`, token: 'probe-token-95', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  const ready = await waitReady(rt, 20000);
  return { rt, ready };
}

if (dataDirA) {
  const lawMirrorDir = join(dataDirA, 'modules', 'law-mirror');
  let rt1 = null;
  try {
    const r1 = await spawnRt(dataDirA);
    rt1 = r1.rt;
    if (check('C/ready-1', 'serve-entry 起服就绪（零 env 覆盖，A 的 dataDir）', Boolean(r1.ready), rt1.stderr.slice(-200))) {
      const snap = await req(rt1, '/v1/juscite.law.library/mirror');
      check('C/anchored-law-mirror', '重启后安装面被优先锚定（/mirror root=law-mirror，切换持久面）',
        snap.status === 200 && snap.json?.root === lawMirrorDir && snap.json?.complete === true,
        JSON.stringify({ status: snap.status, root: snap.json?.root }));
    }
  } finally {
    cleanupRt(rt1);
  }
  // 负向：安装位 SHA256SUMS 漂移 → 重启锚定退回随包子集（失败保旧）
  const sumsPath = join(lawMirrorDir, 'SHA256SUMS');
  const sumsBackup = readFileSync(sumsPath);
  try {
    writeFileSync(sumsPath, Buffer.concat([sumsBackup, Buffer.from('drift\n')]));
    let rt2 = null;
    try {
      const r2 = await spawnRt(dataDirA);
      rt2 = r2.rt;
      if (check('C/ready-2', 'sums 漂移后 serve-entry 仍起服（不因安装面漂移拒启）', Boolean(r2.ready), rt2.stderr.slice(-200))) {
        const snap = await req(rt2, '/v1/juscite.law.library/mirror');
        check('C/drift-fallback-subset', 'sums 漂移 → 锚定退回随包子集（重启面失败保旧，安装面不被锚定）',
          snap.status === 200 && snap.json?.root !== lawMirrorDir && String(snap.json?.root ?? '').includes('law-data-subset'),
          JSON.stringify({ status: snap.status, root: snap.json?.root }));
      }
    } finally {
      cleanupRt(rt2);
    }
  } finally {
    writeFileSync(sumsPath, sumsBackup);
  }
} else {
  check('C/skip-guard', 'A 段 dataDir 缺失（A 段未跑通，C 段无依托）', false, 'dataDirA');
}

try { rmSync(work, { recursive: true, force: true }); } catch {}
try { if (dataDirA) rmSync(dataDirA, { recursive: true, force: true }); } catch {}
process.exit(finish('probe-95-mirror-switch'));
