/**
 * 法规库远端更新链（#97/#98 Ed25519 签名清单 + lccc dataset-latest 四层哈希链与 #95 指纹切镜像）。
 */
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createInflateRaw } from 'node:zlib';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../../contract/types.js';
import { errorMessage, isoNow, sha256Hex } from '../../shared/runtime-utils.js';
import { DOCS_CSV, MIRROR_CSVS, MIRROR_SHA, shaSumsStats } from './csv-mirror.js';

export const DEFAULT_MANIFEST_VERIFY_KEY_HEX = '302a300506032b6570032100e401e6b42039e1e4590be666aa7115400576ca2e4043b99aa1efb6c0142d3f7f';
export const LCCC_MARKER = '.lccc-install.json';
const LEGAL_DELTA_FORMAT = 'legal-block-delta-v1';
const MAX_LEGAL_PACKAGE_BYTES = 3 * 1024 * 1024 * 1024;
const MAX_LEGAL_DATABASE_BYTES = 8 * 1024 * 1024 * 1024;
const FREE_SPACE_MARGIN_BYTES = 512 * 1024 * 1024;
const LCCC_ASSET_NAMES = ['legal_documents.csv.zip', 'legal_contents.csv.zip', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS'] as const;

export type LawUpdatePhase = 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'installing' | 'error';
export interface LawUpdateState {
  phase: LawUpdatePhase; dataVersion: string | null; latestVersion?: string;
  updateBytes?: number; updateDownloadedBytes?: number; checkedAt?: string; error?: string;
  bundle: { dataVersion: string; documentCount: number; installedAt: string } | null;
  mirror: { root: string; fingerprint: string; documentCount: number; switchedAt: string } | null;
}
export interface SignedLegalManifest {
  schemaVersion: number; dataVersion: string; documentCount: number; packageBytes: number;
  packageUrl: string; packageSha256: string; databaseBytes?: number; databaseSha256: string;
  delta?: { format: string; baseVersion: string; baseSha256: string; packageSha256: string; packageBytes: number; packageUrl: string };
}
interface LcccDatasetManifest {
  dataset?: { tree_sha256?: string; source_sha256sums_sha256?: string };
  release?: { commit_sha?: string };
  files?: { asset_name: string; asset_sha256: string; asset_size: number; raw_sha256?: string; raw_size?: number; row_count?: number }[];
}
interface LcccPlan {
  base: string; treeSha256: string; commitSha: string; sourceSumsSha256: string;
  assets: { url: string; sha256: string; bytes: number; name: string }[];
  unzip: { zipName: string; rawSha256: string; rawBytes: number | undefined; outName: string }[];
  documentCount: number; totalBytes: number;
}
type FetchError = Error & { retryable?: boolean; status?: number };

function compareDataVersions(left: string, right: string): number {
  const a = left.split('.').map((p) => Number(p) || 0), b = right.split('.').map((p) => Number(p) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0) ? -1 : 1;
  return 0;
}

const decodeBase64Url = (v: string): Buffer => Buffer.from(v.replaceAll('-', '+').replaceAll('_', '/'), 'base64');
const validUrlOrPath = (u: unknown): boolean => typeof u === 'string' && (/^https:\/\//.test(u) || /^\/[A-Za-z0-9/_\-.]+$/.test(u));

export function verifyLegalManifest(token: string, verifyKeyHex = DEFAULT_MANIFEST_VERIFY_KEY_HEX): SignedLegalManifest {
  const fail = (message: string) => new RuntimeApiError('validation_error', message, 400);
  const [payloadPart, signaturePart, extra] = token.split('.');
  if (!payloadPart || !signaturePart || extra) throw fail('法规更新清单格式无效');
  const payload = decodeBase64Url(payloadPart), signature = decodeBase64Url(signaturePart);
  const publicKey = createPublicKey({ key: Buffer.from(verifyKeyHex, 'hex'), format: 'der', type: 'spki' });
  if (!cryptoVerify(null, payload, publicKey, signature)) throw fail('法规更新清单签名无效');
  const m = JSON.parse(payload.toString('utf8')) as SignedLegalManifest;
  const hex64 = /^[a-f0-9]{64}$/;
  if (m.schemaVersion !== 1 || !/^\d{8}\.\d+$/.test(m.dataVersion) || !Number.isSafeInteger(m.documentCount) || m.documentCount < 1
    || !Number.isSafeInteger(m.packageBytes) || m.packageBytes < 1 || m.packageBytes > MAX_LEGAL_PACKAGE_BYTES
    || !validUrlOrPath(m.packageUrl) || !hex64.test(m.packageSha256) || !hex64.test(m.databaseSha256)
    || (m.databaseBytes !== undefined && (!Number.isSafeInteger(m.databaseBytes) || m.databaseBytes < 1 || m.databaseBytes > MAX_LEGAL_DATABASE_BYTES))) {
    throw fail('法规更新清单字段无效');
  }
  const d = m.delta;
  if (d && (d.format !== LEGAL_DELTA_FORMAT || !/^\d{8}\.\d+$/.test(d.baseVersion) || compareDataVersions(d.baseVersion, m.dataVersion) >= 0
    || !hex64.test(d.baseSha256) || !hex64.test(d.packageSha256) || !Number.isSafeInteger(d.packageBytes) || d.packageBytes < 1
    || d.packageBytes > MAX_LEGAL_PACKAGE_BYTES || !m.databaseBytes || !validUrlOrPath(d.packageUrl))) {
    throw fail('法规增量更新清单字段无效');
  }
  return m;
}

const downloadTimeoutMs = (bytes: number): number => Math.min(2 * 60 * 60_000, Math.max(15 * 60_000, Math.ceil(bytes / (512 * 1024)) * 1000));

function hashMeter(maxBytes = Number.POSITIVE_INFINITY, onProgress?: (bytes: number) => void) {
  const hash = createHash('sha256');
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > maxBytes) return cb(new Error(`法规数据超过安全上限：${maxBytes} 字节`));
      hash.update(chunk);
      onProgress?.(bytes);
      cb(null, chunk);
    },
  });
  return { stream, result: () => ({ bytes, sha256: hash.digest('hex') }) };
}

function validateBundleDatabase(filePath: string, expectedVersion?: string, expectedDocumentCount?: number): void {
  const fail = (message: string) => new RuntimeApiError('validation_error', message, 400);
  const db = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw fail('法规数据库完整性校验失败');
    const schema = Number(db.prepare("SELECT value FROM legal_meta WHERE key = 'schema_version'").pluck().get());
    const version = String(db.prepare("SELECT value FROM legal_meta WHERE key = 'data_version'").pluck().get() || '');
    if (schema !== 1 || (expectedVersion && version !== expectedVersion)) throw fail('法规数据库版本不匹配');
    const count = Number(db.prepare('SELECT COUNT(*) FROM legal_document').pluck().get());
    if (expectedDocumentCount !== undefined && count !== expectedDocumentCount) {
      throw fail(`法规数据库文档数量与更新清单不一致：清单 ${expectedDocumentCount}，实际 ${count}`);
    }
  } finally { db.close(); }
}

async function inflateZipMember(filePath: string): Promise<Buffer> {
  const buf = readFileSync(filePath);
  if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error(`zip 本地头签名不符：${basename(filePath)}`);
  const method = buf.readUInt16LE(8), compSize = buf.readUInt32LE(18), start = 30 + buf.readUInt16LE(26) + buf.readUInt16LE(28);
  const slice = buf.subarray(start, start + compSize);
  if (method === 0) return Buffer.from(slice);
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const inf = createInflateRaw();
    inf.on('data', (d: Buffer) => chunks.push(d));
    inf.on('error', reject);
    inf.on('end', () => resolve());
    inf.end(slice);
  });
  return Buffer.concat(chunks);
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256'), stream = createReadStream(filePath);
    stream.on('data', (chunk: string | Buffer) => h.update(chunk));
    stream.on('end', () => resolve(h.digest('hex')));
    stream.on('error', reject);
  });
}

function parseShaSumsMap(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
    if (m) out.set(m[2]!.replace(/^\.\//, ''), m[1]!);
  }
  return out;
}

function throwFetchError(message: string, retryable: boolean, status?: number): never {
  const err = new Error(message) as FetchError;
  err.retryable = retryable;
  if (status !== undefined) err.status = status;
  throw err;
}

function resolveResumeOffset(pkg: SignedLegalManifest, target: string, metaPath: string): number {
  let meta: { packageSha256: string; packageBytes: number } | null = null;
  try { meta = JSON.parse(readFileSync(metaPath, 'utf8')); } catch { meta = null; }
  if (meta && meta.packageSha256 === pkg.packageSha256 && meta.packageBytes === pkg.packageBytes) {
    const size = existsSync(target) ? statSync(target).size : -1;
    if (size > 0 && size < pkg.packageBytes) return size;
  }
  rmSync(target, { force: true });
  rmSync(metaPath, { force: true });
  writeFileSync(metaPath, JSON.stringify({ packageSha256: pkg.packageSha256, packageBytes: pkg.packageBytes, packageUrl: pkg.packageUrl }) + '\n', { flag: 'wx' });
  return 0;
}

async function downloadPackageWithResume(
  pkg: SignedLegalManifest, target: string, metaPath: string, opsBase: string | undefined,
  onProgress: (downloaded: number, total: number) => void,
): Promise<void> {
  let resumeOffset = resolveResumeOffset(pkg, target, metaPath);
  const url = pkg.packageUrl.startsWith('http') ? pkg.packageUrl : `${opsBase}${pkg.packageUrl}`;
  const response = await fetch(url, {
    headers: resumeOffset > 0 ? { Range: `bytes=${resumeOffset}-` } : undefined,
    signal: AbortSignal.timeout(downloadTimeoutMs(pkg.packageBytes - resumeOffset)),
  });
  if (response.status === 403 || response.status === 410) throwFetchError(`法规数据包下载被拒绝：HTTP ${response.status}（下载链接已过期，正在换新链接）`, true, response.status);
  if (response.status === 429) throwFetchError('法规数据包下载被限流：HTTP 429，请稍后重试', true, response.status);
  if (response.status >= 500) throwFetchError(`法规数据包下载失败：HTTP ${response.status}`, true, response.status);
  if (!response.ok) throwFetchError(`法规数据包下载失败：HTTP ${response.status}`, false, response.status);
  if (!response.body) throwFetchError('法规数据包下载响应为空', false);
  if (resumeOffset > 0 && response.status !== 206) { resumeOffset = 0; rmSync(target, { force: true }); }
  const meter = hashMeter(pkg.packageBytes, (b) => onProgress(resumeOffset + b, pkg.packageBytes));
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), meter.stream, createWriteStream(target, resumeOffset > 0 ? { flags: 'r+', start: resumeOffset } : { flags: 'wx' }));
  const sizeNow = statSync(target).size;
  if (sizeNow !== pkg.packageBytes) { rmSync(target, { force: true }); rmSync(metaPath, { force: true }); throwFetchError(`法规数据包大小与清单不一致：${sizeNow} / ${pkg.packageBytes}`, false); }
  const sha256 = resumeOffset > 0 ? await sha256File(target) : meter.result().sha256;
  if (sha256 !== pkg.packageSha256) { rmSync(target, { force: true }); rmSync(metaPath, { force: true }); throwFetchError('法规数据包完整性校验失败', false); }
  rmSync(metaPath, { force: true });
}

async function verifyLcccStagedTree(staged: string, plan: LcccPlan): Promise<void> {
  if (sha256Hex(readFileSync(join(staged, 'SHA256SUMS'))) !== plan.sourceSumsSha256) throw new Error('lccc SHA256SUMS 字节核对失败（哈希链第二层深核）');
  for (const entry of plan.unzip) {
    if (!entry.rawSha256) throw new Error(`lccc 清单缺 raw_sha256：${entry.zipName}（fail-closed 不装）`);
    const raw = await inflateZipMember(join(staged, entry.zipName));
    if (sha256Hex(raw) !== entry.rawSha256) throw new Error(`lccc 解压面核对失败：${entry.zipName} raw_sha256 不一致（哈希链第四层）`);
    writeFileSync(join(staged, entry.outName), raw);
    rmSync(join(staged, entry.zipName), { force: true });
  }
  const sumsMap = parseShaSumsMap(readFileSync(join(staged, 'SHA256SUMS'), 'utf8'));
  let checked = 0;
  for (const name of MIRROR_CSVS) {
    const expected = sumsMap.get(name);
    if (!expected) continue;
    if (sha256Hex(readFileSync(join(staged, name))) !== expected) throw new Error(`lccc SHA256SUMS 核对失败：${name}（哈希链第三层）`);
    checked += 1;
  }
  if (checked !== MIRROR_CSVS.length) throw new Error(`lccc SHA256SUMS 核对不全：${checked}/${MIRROR_CSVS.length}（fail-closed 不装）`);
  writeFileSync(join(staged, 'dataset-manifest.json'), JSON.stringify({ tree_sha256: plan.treeSha256, commit_sha: plan.commitSha, installed_layout: 'law-mirror (4 CSV + SHA256SUMS)' }, null, 2) + '\n');
}

async function verifyMirrorFingerprintAtSwitch(dir: string, plan: LcccPlan): Promise<string | null> {
  if (!MIRROR_CSVS.every((n) => existsSync(join(dir, n))) || !existsSync(join(dir, MIRROR_SHA))) return null;
  const stats = await shaSumsStats(dir);
  if (stats.self256 !== plan.sourceSumsSha256) return null;
  const docsEntry = plan.unzip.find((u) => u.outName === DOCS_CSV);
  const docsBytes = statSync(join(dir, DOCS_CSV)).size;
  if (docsEntry?.rawBytes !== undefined && docsEntry.rawBytes !== docsBytes) return null;
  return `${docsBytes}:${stats.entries}`;
}

function assertDiskSpace(dir: string, required: number, prefix: string): void {
  const disk = statfsSync(dir), free = Number(disk.bavail) * Number(disk.bsize);
  if (!Number.isFinite(free) || free < required) throw new Error(`磁盘空间不足：${prefix}至少需要 ${Math.ceil(required / 1024 ** 3)} GB 可用空间`);
}

function atomicSwapPath(staged: string, target: string, backup: string, recursive: boolean): void {
  rmSync(backup, { force: true, recursive });
  if (existsSync(target)) renameSync(target, backup);
  try { renameSync(staged, target); }
  catch (err) { rmSync(target, { force: true, recursive }); if (existsSync(backup)) renameSync(backup, target); throw err; }
}

async function buildLcccPlan(base: string): Promise<LcccPlan> {
  const sumsRes = await fetch(`${base}/release-SHA256SUMS`, { signal: AbortSignal.timeout(30_000) });
  if (!sumsRes.ok) throw new Error(`lccc release-SHA256SUMS 拉取失败：HTTP ${sumsRes.status}`);
  const releaseEntries = parseShaSumsMap(await sumsRes.text());
  const manifestRes = await fetch(`${base}/dataset-manifest.json`, { signal: AbortSignal.timeout(30_000) });
  if (!manifestRes.ok) throw new Error(`lccc dataset-manifest.json 拉取失败：HTTP ${manifestRes.status}`);
  const manifestText = await manifestRes.text();
  if (releaseEntries.get('dataset-manifest.json') !== sha256Hex(manifestText)) throw new Error('lccc 清单核对失败：dataset-manifest.json 与 release-SHA256SUMS 不一致（哈希链第一层）');
  const manifest = JSON.parse(manifestText) as LcccDatasetManifest;
  const sourceSumsSha256 = manifest.dataset?.source_sha256sums_sha256 ?? '', treeSha256 = manifest.dataset?.tree_sha256 ?? '';
  if (sourceSumsSha256 !== releaseEntries.get('SHA256SUMS')) throw new Error('lccc 清单核对失败：source_sha256sums_sha256 与 release-SHA256SUMS 不一致（哈希链第二层）');
  if (!/^[0-9a-f]{64}$/.test(sourceSumsSha256)) throw new Error('lccc 清单缺 source_sha256sums_sha256（fail-closed 不装）');
  if (!/^[0-9a-f]{64}$/.test(treeSha256)) throw new Error('lccc 清单缺 tree_sha256（fail-closed 不装）');
  const byName = new Map((manifest.files ?? []).map((f) => [f.asset_name, f]));
  const assets: LcccPlan['assets'] = [], unzip: LcccPlan['unzip'] = [];
  let totalBytes = 0, documentCount = 0;
  for (const name of LCCC_ASSET_NAMES) {
    const f = byName.get(name);
    if (!f) throw new Error(`lccc 清单缺资产条目：${name}（fail-closed 不装）`);
    assets.push({ name, url: `${base}/${name}`, sha256: f.asset_sha256, bytes: f.asset_size });
    totalBytes += f.asset_size;
    if (name === 'legal_documents.csv.zip') { documentCount = f.row_count ?? 0; unzip.push({ zipName: name, rawSha256: f.raw_sha256 ?? '', rawBytes: f.raw_size, outName: 'legal_documents.csv' }); }
    if (name === 'legal_contents.csv.zip') unzip.push({ zipName: name, rawSha256: f.raw_sha256 ?? '', rawBytes: f.raw_size, outName: 'legal_contents.csv' });
  }
  return { base, treeSha256, commitSha: manifest.release?.commit_sha ?? '', sourceSumsSha256, assets, unzip, documentCount, totalBytes };
}

export interface LawUpdaterEnv {
  dbPath: string; getOpsBase: () => string | undefined; getLcccBase: () => string | undefined;
  getVerifyKeyHex: () => string; isOffline: () => boolean; onMirrorSwitch: (dir: string) => void;
}

interface UpdaterCtx {
  env: LawUpdaterEnv; bundleRoot: string; lcccMirrorDir: string;
  st: LawUpdateState; pendingManifest: SignedLegalManifest | null; pendingLcccPlan: LcccPlan | null;
  state: () => LawUpdateState; set: (patch: Partial<LawUpdateState>) => LawUpdateState;
  requireOutbound: () => void; requireOpsBase: () => string;
}

async function runCheckLccc(u: UpdaterCtx, base: string): Promise<LawUpdateState> {
  u.requireOutbound();
  u.set({ phase: 'checking', error: undefined, updateBytes: undefined, updateDownloadedBytes: undefined });
  try {
    const plan = await buildLcccPlan(base);
    let marker: { tree_sha256?: string } | null = null;
    try { marker = JSON.parse(readFileSync(join(u.lcccMirrorDir, LCCC_MARKER), 'utf8')); } catch { marker = null; }
    if (marker?.tree_sha256 === plan.treeSha256) { u.pendingLcccPlan = null; return u.set({ phase: 'current', dataVersion: plan.treeSha256, checkedAt: isoNow() }); }
    u.pendingLcccPlan = plan;
    return u.set({ phase: 'available', latestVersion: `${plan.treeSha256.slice(0, 12)}@${plan.commitSha.slice(0, 12) || 'unknown'}`, updateBytes: plan.totalBytes, checkedAt: isoNow(), ...(u.st.dataVersion ? {} : { dataVersion: plan.treeSha256 }) });
  } catch (error) { return u.set({ phase: 'error', error: errorMessage(error), checkedAt: isoNow() }); }
}

async function runCheckUpdate(u: UpdaterCtx): Promise<LawUpdateState> {
  if (u.st.phase === 'downloading' || u.st.phase === 'installing') return u.state();
  const lcccBase = u.env.getLcccBase();
  if (lcccBase) return runCheckLccc(u, lcccBase);
  const base = u.requireOpsBase();
  u.requireOutbound();
  u.set({ phase: 'checking', error: undefined, updateBytes: undefined, updateDownloadedBytes: undefined });
  try {
    const res = await fetch(`${base}/legal-data/latest?current=${encodeURIComponent(u.st.dataVersion ?? '')}&schema=1`, { signal: AbortSignal.timeout(10_000) });
    if (res.status === 204) return u.set({ phase: 'current', checkedAt: isoNow() });
    if (!res.ok) throw new Error(`法规更新服务返回 HTTP ${res.status}`);
    const body = (await res.json()) as { updateAvailable?: boolean; signedManifest?: string };
    if (!body.updateAvailable || !body.signedManifest) return u.set({ phase: 'current', checkedAt: isoNow() });
    const manifest = verifyLegalManifest(body.signedManifest, u.env.getVerifyKeyHex());
    if (u.st.dataVersion && compareDataVersions(manifest.dataVersion, u.st.dataVersion) <= 0) return u.set({ phase: 'current', checkedAt: isoNow() });
    u.pendingManifest = manifest;
    return u.set({ phase: 'available', latestVersion: manifest.dataVersion, updateBytes: manifest.packageBytes, checkedAt: isoNow() });
  } catch (error) { return u.set({ phase: 'error', error: errorMessage(error), checkedAt: isoNow() }); }
}

async function runInstallLccc(u: UpdaterCtx, plan: LcccPlan): Promise<LawUpdateState> {
  u.requireOutbound();
  u.set({ phase: 'installing', error: undefined });
  mkdirSync(u.lcccMirrorDir, { recursive: true });
  const staged = `${u.lcccMirrorDir}.staged-${process.pid}`, backup = `${u.lcccMirrorDir}.bak`;
  let keepStaged = false;
  try {
    assertDiskSpace(u.lcccMirrorDir, plan.totalBytes + 2 * 1024 ** 3 + FREE_SPACE_MARGIN_BYTES, 'lccc 全量更新');
    let downloaded = 0;
    for (const asset of plan.assets) {
      u.set({ phase: 'downloading', updateBytes: plan.totalBytes, updateDownloadedBytes: downloaded });
      const target = join(staged, asset.name);
      mkdirSync(dirname(target), { recursive: true });
      try {
        await downloadPackageWithResume({ schemaVersion: 1, dataVersion: plan.treeSha256, documentCount: plan.documentCount, packageBytes: asset.bytes, packageUrl: asset.url, packageSha256: asset.sha256, databaseBytes: 0, databaseSha256: asset.sha256 }, target, `${target}.meta.json`, u.env.getOpsBase(), (dl, tot) => u.set({ phase: 'downloading', updateDownloadedBytes: dl, updateBytes: tot }));
      } catch (err) { if ((err as FetchError).retryable !== false) keepStaged = true; throw err; }
      downloaded += asset.bytes;
    }
    u.set({ phase: 'installing', updateBytes: plan.totalBytes, updateDownloadedBytes: plan.totalBytes });
    await verifyLcccStagedTree(staged, plan);
    atomicSwapPath(staged, u.lcccMirrorDir, backup, true);
    const fingerprint = await verifyMirrorFingerprintAtSwitch(u.lcccMirrorDir, plan);
    if (fingerprint === null) {
      rmSync(u.lcccMirrorDir, { force: true, recursive: true });
      if (existsSync(join(backup, LCCC_MARKER))) renameSync(backup, u.lcccMirrorDir); else rmSync(backup, { force: true, recursive: true });
      return u.set({ phase: 'error', error: '法规镜像指纹验证失败：安装位 SHA256SUMS/资产与 check 锚不一致，已保留旧镜像（mirrorRoot 未切换）' });
    }
    rmSync(backup, { force: true, recursive: true });
    const now = isoNow();
    writeFileSync(join(u.lcccMirrorDir, LCCC_MARKER), JSON.stringify({ tree_sha256: plan.treeSha256, commit_sha: plan.commitSha, installed_at: now, source_sha256sums_sha256: plan.sourceSumsSha256 }) + '\n');
    u.env.onMirrorSwitch(u.lcccMirrorDir);
    u.pendingLcccPlan = null;
    return u.set({ phase: 'current', latestVersion: `${plan.treeSha256.slice(0, 12)}@${plan.commitSha.slice(0, 12) || 'unknown'}`, dataVersion: plan.treeSha256, updateBytes: undefined, updateDownloadedBytes: undefined, error: undefined, bundle: { dataVersion: plan.treeSha256, documentCount: plan.documentCount, installedAt: now }, mirror: { root: u.lcccMirrorDir, fingerprint, documentCount: plan.documentCount, switchedAt: now } });
  } catch (err) {
    if (!keepStaged) rmSync(staged, { force: true, recursive: true });
    return u.set({ phase: 'error', error: errorMessage(err) + (keepStaged ? '（已下载部分将保留，重试时断点续传）' : '') });
  }
}

async function runInstallUpdate(u: UpdaterCtx): Promise<LawUpdateState> {
  if (u.pendingLcccPlan) return u.st.phase === 'available' ? runInstallLccc(u, u.pendingLcccPlan) : u.state();
  if (!u.pendingManifest || u.st.phase !== 'available') return u.state();
  u.requireOpsBase(); u.requireOutbound();
  const manifest = u.pendingManifest;
  u.set({ phase: 'installing', error: undefined });
  mkdirSync(u.bundleRoot, { recursive: true });
  const gz = join(u.bundleRoot, 'legal.db.gz.part'), gzMeta = `${gz}.meta.json`, staged = join(u.bundleRoot, 'legal.db.part'), finalPath = join(u.bundleRoot, 'legal.db');
  let keepPartial = false;
  try {
    assertDiskSpace(u.bundleRoot, manifest.packageBytes + (manifest.databaseBytes ?? 4 * 1024 ** 3) + FREE_SPACE_MARGIN_BYTES, '法规更新');
    u.set({ phase: 'downloading', error: undefined, updateBytes: manifest.packageBytes, updateDownloadedBytes: 0 });
    try { await downloadPackageWithResume(manifest, gz, gzMeta, u.env.getOpsBase(), (dl, tot) => u.set({ phase: 'downloading', updateDownloadedBytes: dl, updateBytes: tot })); }
    catch (err) { keepPartial = (err as FetchError).retryable !== false; throw err; }
    u.set({ phase: 'installing', updateDownloadedBytes: manifest.packageBytes });
    const meter = hashMeter(MAX_LEGAL_DATABASE_BYTES);
    await pipeline(createReadStream(gz), createGunzip(), meter.stream, createWriteStream(staged, { flags: 'wx' }));
    const dbRes = meter.result();
    if ((manifest.databaseBytes !== undefined && dbRes.bytes !== manifest.databaseBytes) || dbRes.sha256 !== manifest.databaseSha256) throw new Error('法规数据库完整性校验失败');
    validateBundleDatabase(staged, manifest.dataVersion, manifest.documentCount);
    atomicSwapPath(staged, finalPath, `${finalPath}.bak`, false);
    u.pendingManifest = null;
    return u.set({ phase: 'current', latestVersion: manifest.dataVersion, dataVersion: manifest.dataVersion, updateBytes: undefined, error: undefined, bundle: { dataVersion: manifest.dataVersion, documentCount: manifest.documentCount, installedAt: isoNow() } });
  } catch (err) {
    rmSync(staged, { force: true });
    if (!keepPartial) { rmSync(gz, { force: true }); rmSync(gzMeta, { force: true }); }
    return u.set({ phase: 'error', error: errorMessage(err) + (keepPartial ? '（已下载部分将保留，重试时断点续传）' : '') });
  } finally { if (!keepPartial) rmSync(gz, { force: true }); }
}

export function createLawUpdater(env: LawUpdaterEnv) {
  const st: LawUpdateState = { phase: 'idle', dataVersion: null, bundle: null, mirror: null };
  const u: UpdaterCtx = {
    env, bundleRoot: join(dirname(env.dbPath), 'bundle'), lcccMirrorDir: join(dirname(env.dbPath), 'law-mirror'),
    st, pendingManifest: null, pendingLcccPlan: null,
    state: () => ({ ...st }),
    set: (patch) => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined && (k === 'latestVersion' || k === 'updateBytes' || k === 'updateDownloadedBytes' || k === 'checkedAt' || k === 'error')) delete (st as any)[k];
        else if (v !== undefined || k === 'dataVersion') (st as any)[k] = v;
      }
      return { ...st };
    },
    requireOutbound: () => { if (env.isOffline()) throw new RuntimeApiError('policy_blocked', 'airplane mode: law library update outbound blocked', 403); },
    requireOpsBase: () => {
      const b = env.getOpsBase();
      if (!b) throw new RuntimeApiError('capability_unavailable', 'law library remote update chain is not configured (lccc is the sole mirror entry; set Config.opsBase to enable laws:update:check/install)', 503);
      return b;
    },
  };
  return { updateState: u.state, checkForUpdate: () => runCheckUpdate(u), installUpdate: () => runInstallUpdate(u) };
}
