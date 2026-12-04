#!/usr/bin/env node
/**
 * laws-subset-export — issue #10 Part B 接线侧构建期工具：lccc 公库 Release
 * 资产 → 核心立法子集 law-data-subset.zip（随包件）+ 子集 SHA256SUMS + 子集
 * manifest（来源锚定）。
 *
 * 钦定路径 = docs/internal/research/2026-11-19-DSH-compat-and-absorb/absorb-lccc.md
 * §五第一期 1（子集导出器）+ §2.2/§八：子集 = lccc 发布件的**逐字节子集**
 * （构建期导出、运行时只读；lccc 仍是唯一事实源——零数据面复制铁律不破）。
 * 分类过滤 = FLFGDZWJFLDM ∈ 核心立法码闭集（lccc 私库 tools/delivery_paths.mjs
 * legalDirectory 权威映射只读参照，禁猜 GB 编码）：
 *   0000 宪法（01_宪法）/ 0100 法律·修改废止决定（02_法律/01·04）
 *   0200 重大问题决定（02_法律/03）/ 0300 法律解释（02_法律/02）
 *   0400 行政法规（03）/ 0600 监察法规（04）/ 1100 司法解释（07）
 * contents 行按 DE_01001 ∈ 子集 WJBS 集合同滤。
 *
 * 四层哈希链核对（absorb-lccc §八 3；公库无签名服务，验签语义=哈希链核对降级）：
 *   release-SHA256SUMS → dataset-manifest.json → SHA256SUMS → 文件（raw_sha256）
 * 输出：<out>/law-data-subset/{4 CSV + SHA256SUMS}（主仓 law-library 镜像布局）
 *      + <out>/law-data-subset.zip + <out>/law-data-subset-manifest.json
 *
 * 用法：node tools/laws-subset-export.mjs --release-dir <lccc Release 资产目录> --out <新输出目录>
 * 可选 --extra-wjbs <JSON {ids:[真实WJBS],basis:具名理由}>：只额外选同一发布件
 * 实际存在的精确文件，不扩大分类闭集；manifest登记ID/来源，发布许可在位时保留。
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, createWriteStream as wfs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { basename, join } from 'node:path';
import { createInflateRaw } from 'node:zlib';

// ---- 参数 ----
const argOf = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const RELEASE_DIR = argOf('--release-dir');
const OUT_DIR = argOf('--out') ?? join(process.cwd(), 'law-subset-out');
const EXTRA_WJBS_FILE = argOf('--extra-wjbs');
if (!RELEASE_DIR) {
  console.error('usage: node tools/laws-subset-export.mjs --release-dir <dir> [--out <dir>] [--extra-wjbs <json: {ids,basis}>]');
  process.exit(2);
}

// ---- 核心立法子集分类码闭集（lccc 私库 delivery_paths.mjs 权威映射；禁猜） ----
const CORE_CODES = new Set(['0000', '0100', '0200', '0300', '0400', '0600', '1100']);

const REQUIRED_ASSETS = ['release-SHA256SUMS', 'dataset-manifest.json', 'SHA256SUMS', 'legal_documents.csv.zip', 'legal_contents.csv.zip', 'legal_relations.csv', 'legal_sources.csv'];
const sha256File = (path) => new Promise((resolve, reject) => {
  const h = createHash('sha256');
  const s = createReadStream(path);
  s.on('data', (d) => h.update(d));
  s.on('error', reject);
  s.on('end', () => resolve(h.digest('hex')));
});

const fail = (msg) => { console.error('FAIL: ' + msg); process.exit(1); };
const extras = EXTRA_WJBS_FILE ? JSON.parse(readFileSync(EXTRA_WJBS_FILE, 'utf8')) : { ids: [] };
if (!Array.isArray(extras.ids) || extras.ids.some(id => typeof id !== 'string' || !/^1\.2\.156\.3005\.6-\d{31}$/.test(id))
  || EXTRA_WJBS_FILE && (typeof extras.basis !== 'string' || !extras.basis.trim())) fail('额外白名单须为真实 WJBS ids 数组与具名 basis');
const extraWjbs = new Set(extras.ids), foundExtras = new Set();

// ---- 1) 资产在位 + 第一层（release-SHA256SUMS）核对 ----
for (const name of REQUIRED_ASSETS) {
  if (!statSync(join(RELEASE_DIR, name), { throwIfNoEntry: false })) fail(`资产缺失：${name}`);
}
const releaseSums = readFileSync(join(RELEASE_DIR, 'release-SHA256SUMS'), 'utf8');
const releaseEntries = new Map();
for (const line of releaseSums.split(/\r?\n/)) {
  if (!line.trim()) continue;
  const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
  if (m) releaseEntries.set(m[2].replace(/^\.\//, ''), m[1]);
}
for (const name of REQUIRED_ASSETS) {
  if (name === 'release-SHA256SUMS') continue; // 不自含
  const actual = await sha256File(join(RELEASE_DIR, name));
  const want = releaseEntries.get(name);
  if (want === undefined) fail(`release-SHA256SUMS 无 ${name} 条目`);
  if (actual !== want) fail(`第一层哈希不一致：${name} actual=${actual} want=${want}`);
}
console.log('layer1 release-SHA256SUMS: OK (7 assets)');

// ---- 2) 第二层（dataset-manifest.json ↔ release-SHA256SUMS ↔ SHA256SUMS 自洽） ----
const manifest = JSON.parse(readFileSync(join(RELEASE_DIR, 'dataset-manifest.json'), 'utf8'));
const shaSumsHash = await sha256File(join(RELEASE_DIR, 'SHA256SUMS'));
if (manifest.dataset?.source_sha256sums_sha256 !== shaSumsHash) {
  fail(`第二层不一致：manifest.dataset.source_sha256sums_sha256 (${manifest.dataset?.source_sha256sums_sha256}) != sha256(SHA256SUMS) (${shaSumsHash})`);
}
for (const f of manifest.files ?? []) {
  const local = releaseEntries.get(f.asset_name);
  if (local !== undefined && local !== f.asset_sha256) {
    fail(`manifest 与 release-SHA256SUMS 冲突：${f.asset_name} ${local} != ${f.asset_sha256}`);
  }
}
console.log(`layer2 dataset-manifest: OK (tag=${manifest.release?.tag} commit=${manifest.release?.commit_sha} tree=${manifest.dataset?.tree_sha256})`);
const sourceEntries = new Map(readFileSync(join(RELEASE_DIR, 'SHA256SUMS'), 'utf8').split(/\r?\n/).flatMap(line => {
  const match = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
  return match ? [[match[2].replace(/^\.\//, ''), match[1]]] : [];
}));
for (const file of manifest.files ?? []) {
  if (['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv'].includes(file.source_name)
    && sourceEntries.get(file.source_name) !== file.raw_sha256) fail(`第三层 source SHA256SUMS 与 raw_sha256 不一致：${file.source_name}`);
}
console.log('layer3 source SHA256SUMS: OK (four CSV raw hashes)');

// ---- 3) CSV 逻辑行字节切分（状态机：引号内逗号/换行不分行；逐字节保真） ----
/** 把 Buffer 切成逻辑行（含行尾字节；返回 Buffer[]；BOM 归首行前缀）。 */
function splitLogicalRows(buf) {
  const rows = [];
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (inQuotes) {
      if (b === 0x22) { // "
        if (buf[i + 1] === 0x22) i++;
        else inQuotes = false;
      }
    } else if (b === 0x22) {
      inQuotes = true;
    } else if (b === 0x0a) { // \n
      rows.push(buf.subarray(start, i + 1));
      start = i + 1;
    }
  }
  if (start < buf.length) rows.push(buf.subarray(start));
  return rows;
}
/** 逻辑行（无引号前提=首列定长码列）首列字节值。 */
function firstField(row) {
  const end = row.indexOf(0x2c); // ,
  return row.subarray(0, end < 0 ? row.length : end).toString('utf8').replace(/^\uFEFF/, '');
}
/** 第 N 列（1 基）字节值；仅用于定长码列（无引号无内嵌逗号）。 */
function nthField(row, n) {
  let idx = 0;
  let start = 0;
  for (let i = 0; i < row.length; i++) {
    if (row[i] === 0x2c) {
      idx++;
      if (idx === n) return row.subarray(start, i).toString('utf8');
      start = i + 1;
    }
  }
  return idx === n - 1 ? row.subarray(start).toString('utf8').replace(/[\r\n]+$/, '') : '';
}

/** 解压 zip 首成员为 Buffer（校验 raw_sha256 后返回）。 */
async function unzipVerified(zipName, rawSha256) {
  const buf = readFileSync(join(RELEASE_DIR, zipName));
  // 极简 zip 读取（store/deflate 成员；lccc 发布件=单成员 deflate-9）
  const sig = buf.readUInt32LE(0);
  if (sig !== 0x04034b50) fail(`${zipName} 非 zip（本地头签名不符）`);
  // 找 local file header 链直到 central directory
  let offset = 0;
  let member = null;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const dataStart = nameStart + nameLen + extraLen;
    if (member === null) {
      const raw = method === 0
        ? buf.subarray(dataStart, dataStart + compressedSize)
        : await inflateSlice(buf.subarray(dataStart, dataStart + compressedSize));
      member = { name, raw };
    }
    offset = dataStart + compressedSize;
    if (method !== 0) break; // 单成员即可（本工具只消费单成员 zip）
  }
  const actual = createHash('sha256').update(member.raw).digest('hex');
  if (actual !== rawSha256) fail(`第四层（raw_sha256）不一致：${zipName} actual=${actual} want=${rawSha256}`);
  console.log(`layer4 raw_sha256: OK (${zipName} -> ${member.name}, ${(member.raw.length / 1048576).toFixed(1)} MB)`);
  return member.raw;
}
function inflateSlice(slice) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const inf = createInflateRaw();
    inf.on('data', (d) => chunks.push(d));
    inf.on('error', reject);
    inf.on('end', () => resolve(Buffer.concat(chunks)));
    inf.end(slice);
  });
}

// ---- 4) documents 过滤（FLFGDZWJFLDM ∈ CORE_CODES） ----
mkdirSync(OUT_DIR, { recursive: true });
const subsetDir = join(OUT_DIR, 'law-data-subset');
mkdirSync(subsetDir, { recursive: true });

const docsManifest = (manifest.files ?? []).find((f) => f.asset_name === 'legal_documents.csv.zip');
const docsRaw = await unzipVerified('legal_documents.csv.zip', docsManifest.raw_sha256);
const docsRows = splitLogicalRows(docsRaw);
const header = docsRows[0];
const headerText = header.toString('utf8').replace(/^\uFEFF/, '');
if (!headerText.startsWith('WJBS,FLFGDZWJFLDM,')) fail(`documents 表头不符（预期 WJBS,FLFGDZWJFLDM,...）：${headerText.slice(0, 40)}`);
// BOM 剥离后首行才是表头首行；FLFGDZWJFLDM = 第 2 列
const selectedWjbs = new Set();
const docsOut = [];
let docsSkipped = 0;
const FL_COL = 2;
for (let i = 1; i < docsRows.length; i++) {
  const row = docsRows[i];
  if (row.length === 0 || (row.length === 1 && (row[0] === 0x0d || row[0] === 0x0a))) continue;
  const code = nthField(row, FL_COL).replace(/^\uFEFF/, '');
  const rowWjbs = firstField(row);
  if (CORE_CODES.has(code) || extraWjbs.has(rowWjbs)) {
    if (extraWjbs.has(rowWjbs)) foundExtras.add(rowWjbs);
    docsOut.push(row);
    const wjbs = firstField(row);
    if (wjbs) {
      selectedWjbs.add(wjbs);
      // contents.DE_01001=裸 31 位码（WJBS=「1.2.156.3005.6-<31位>」前缀形）——
      // 双形入集（真实镜像形态，2026-11-21 公库 Release 11-11 行抽样核对）
      if (wjbs.startsWith('1.2.156.3005.6-')) selectedWjbs.add(wjbs.slice('1.2.156.3005.6-'.length));
    }
  } else {
    docsSkipped++;
  }
}
for (const id of extraWjbs) if (!foundExtras.has(id)) fail(`额外白名单未在同一发布件命中：${id}`);
const docsSubset = Buffer.concat([header, ...docsOut]);
writeFileSync(join(subsetDir, 'legal_documents.csv'), docsSubset);
console.log(`documents: ${docsOut.length} rows kept, ${docsSkipped} skipped (codes=[${[...CORE_CODES].join(',')}])`);

// ---- 5) contents 过滤（DE_01001 ∈ 子集 WJBS 集） ----
const contentsManifest = (manifest.files ?? []).find((f) => f.asset_name === 'legal_contents.csv.zip');
const contentsRaw = await unzipVerified('legal_contents.csv.zip', contentsManifest.raw_sha256);
const contentsRows = splitLogicalRows(contentsRaw);
const contentsHeader = contentsRows[0];
const contentsHeaderText = contentsHeader.toString('utf8').replace(/^\uFEFF/, '');
if (!contentsHeaderText.startsWith('DE_01001,')) fail('contents 表头不符（预期 DE_01001,...）');
const contentsOut = [];
for (let i = 1; i < contentsRows.length; i++) {
  const row = contentsRows[i];
  if (row.length === 0 || (row.length === 1 && (row[0] === 0x0d || row[0] === 0x0a))) continue;
  if (selectedWjbs.has(firstField(row))) contentsOut.push(row);
}
const contentsSubset = Buffer.concat([contentsHeader, ...contentsOut]);
writeFileSync(join(subsetDir, 'legal_contents.csv'), contentsSubset);
console.log(`contents: ${contentsOut.length} rows kept (of ${contentsRows.length - 1})`);
if (docsOut.length > 0 && contentsOut.length === 0) fail('contents 过滤零命中（WJBS 形态失配？fail-fast 不出空子集）');

// ---- 6) 空表逐字节复制 ----
for (const name of ['legal_relations.csv', 'legal_sources.csv']) {
  const { copyFileSync } = await import('node:fs');
  copyFileSync(join(RELEASE_DIR, name), join(subsetDir, name));
}

// ---- 7) 子集 SHA256SUMS + manifest ----
const subsetFiles = ['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv'];
const sumsLines = [];
for (const name of subsetFiles) {
  const h = await sha256File(join(subsetDir, name));
  sumsLines.push(`${h}  ${name}`);
}
writeFileSync(join(subsetDir, 'SHA256SUMS'), sumsLines.join('\n') + '\n');
const subsetManifest = {
  generator: 'tools/laws-subset-export.mjs (juscite issue #10 Part B)',
  source_release: {
    tag: manifest.release?.tag,
    commit_sha: manifest.release?.commit_sha,
    run_id: manifest.release?.run_id,
    tree_sha256: manifest.dataset?.tree_sha256,
    source_sha256sums_sha256: manifest.dataset?.source_sha256sums_sha256,
    schema_version: manifest.dataset?.schema_version,
  },
  filter: { FLFGDZWJFLDM: [...CORE_CODES], basis: 'lccc 私库 tools/delivery_paths.mjs legalDirectory 权威映射（01宪法+02法律+03行政法规+04监察法规+07司法解释）',
    ...(EXTRA_WJBS_FILE ? { extra_wjbs: [...extraWjbs], extra_wjbs_source: { list: basename(EXTRA_WJBS_FILE), basis: extras.basis,
      asset: docsManifest.asset_name, raw_sha256: docsManifest.raw_sha256 } } : {}),
  },
  files: Object.fromEntries(await Promise.all(subsetFiles.map(async (name) => [name, {
    sha256: await sha256File(join(subsetDir, name)),
    bytes: statSync(join(subsetDir, name)).size,
  }]))),
  rows: { legal_documents: docsOut.length, legal_contents: contentsOut.length },
};
if (statSync(join(RELEASE_DIR, 'LICENSE'), { throwIfNoEntry: false })) {
  const hash = await sha256File(join(RELEASE_DIR, 'LICENSE'));
  if (releaseEntries.get('LICENSE') !== hash) fail('LICENSE 与 release-SHA256SUMS 不一致');
  const { copyFileSync } = await import('node:fs');
  copyFileSync(join(RELEASE_DIR, 'LICENSE'), join(OUT_DIR, 'LCCC-LICENSE'));
  subsetManifest.source_release.license = { file: 'LCCC-LICENSE', sha256: hash, source_asset: 'LICENSE' };
}
writeFileSync(join(OUT_DIR, 'law-data-subset-manifest.json'), JSON.stringify(subsetManifest, null, 2) + '\n');

// ---- 8) zip（deflate） ----
const { execFileSync } = await import('node:child_process');
const zipPath = join(OUT_DIR, 'law-data-subset.zip');
try {
  execFileSync('py', ['-3', '-c', `
import shutil, sys
shutil.make_archive(sys.argv[1].rsplit('.', 1)[0].replace('\\\\', '/'), 'zip', sys.argv[2], 'law-data-subset')
`, zipPath, OUT_DIR]);
} catch {
  fail('zip 打包失败（py -3 shutil.make_archive）');
}
const zipSha = await sha256File(zipPath);
console.log(`zip: ${zipPath} (${(statSync(zipPath).size / 1048576).toFixed(1)} MB) sha256=${zipSha}`);
subsetManifest.subset_zip = { sha256: zipSha, bytes: statSync(zipPath).size };
writeFileSync(join(OUT_DIR, 'law-data-subset-manifest.json'), JSON.stringify(subsetManifest, null, 2) + '\n');
console.log('DONE');
