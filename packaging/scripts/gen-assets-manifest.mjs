#!/usr/bin/env node
/**
 * gen-assets-manifest.mjs — #6 批1-01 资产正本化哈希入册（issue #6 施工序 3/4）。
 *
 * 正本树 packaging/assets-src/（git 管辖）↔ 分发树 packaging/out/app-dir/resources/
 * （构建产物，不出 git）的哈希基线与门禁三模式：
 *
 *   gen     （默认）扫描 assets-src 全树 → packaging/hashes/assets.sha256
 *           （sha256sum 格式，路径=仓库相对，`sha256sum -c` 于仓库根可直接校验）；
 *           单文件 >50MB 拒收并具名（上游资产管理约定：>50MB 新件不入 git）。
 *           同时扫 Electron 二进制层（app-dir 顶层文件 + locales/** + resources/app/bin/**，
 *           口径=issue #6「字节不出 git 只入册」）→ packaging/hashes/electron-layer.sha256
 *           ——该层不设 50MB 守门（字节本就不出 git，Juscite.exe 等超限属预期）。
 *   verify  assets.sha256 逐条 ↔ app-dir 映射文件全比对 + 映射面多余件盘点：
 *           __pycache__ 段/*.pyc 缓存件=信息性计数不算失败；其余多余件=具名 FAIL。
 *   repair  verify 后对缺失/失配件从正本回填（写域仅 packaging/out/app-dir），
 *           回填后复点。gate.ps1 assets 步即调本脚本（-AssetsMode verify|repair）。
 *
 * 映射规则：assets-src/<rel> → resources/<rel>；assets-src/vendor/<rel> →
 * resources/app.asar.unpacked/vendor/<rel>（正本保留 vendor/ 层级故映射恒等替换）。
 *
 * 口径：hermes node22 直跑；正本树排除 __pycache__/.pyc（拷贝时已排除，gen 再守一道）；
 * LF 行尾；哈希行 `<sha256>␣␣<repo-rel-path>`（sha256sum 二进制模式双空格）。
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const p = (...seg) => join(REPO, ...seg);
const ASSETS_SRC = p('packaging', 'assets-src');
const ANONYMIZER_SRC = p('vendor', 'anonymizer-runtime');
const LAWS_SRC = p('vendor', 'law-data-subset');
const APP_DIR = p('packaging', 'out', 'app-dir');
const APP_RES = join(APP_DIR, 'resources');
const HASHES = p('packaging', 'hashes');
const ASSETS_SHA = join(HASHES, 'assets.sha256');
const ELECTRON_SHA = join(HASHES, 'electron-layer.sha256');
const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50MB：入 git 正本的单文件上限

const mode = (process.argv[2] ?? 'gen').toLowerCase();
if (!['gen', 'verify', 'repair'].includes(mode)) {
  console.error(`unknown mode: ${mode} (gen|verify|repair)`);
  process.exit(1);
}
const die = (msg) => { console.error(`ASSETS-MANIFEST FAIL: ${msg}`); process.exit(1); };

const walkFiles = (root) => {
  if (!existsSync(root)) return [];
  if (statSync(root).isFile()) return [root];
  const out = [];
  const rec = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) rec(full);
      else out.push(full);
    }
  };
  rec(root);
  return out;
};

const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const toRepoRel = (full) => relative(REPO, full).split(sep).join('/');
const isCache = (full) => {
  const rel = toRepoRel(full);
  if (rel.includes('/office-runtime/')) return false; // office-runtime/ 前缀=随发行 Python 入库的故意资产（含自带 pyc），非缓存（拆墙B 豁免）
  return full.split(sep).includes('__pycache__') || full.toLowerCase().endsWith('.pyc');
};

/** assets-src 仓库相对路径 → app-dir 分发面路径（映射规则见头注） */
function appDirFaceOf(assetsRepoRel) {
  if (assetsRepoRel.startsWith('vendor/anonymizer-runtime/')) return join(APP_RES, assetsRepoRel.slice('vendor/'.length));
  if (assetsRepoRel.startsWith('vendor/law-data-subset/')) return join(APP_RES, assetsRepoRel.slice('vendor/'.length));
  const rel = assetsRepoRel.slice('packaging/assets-src/'.length);
  if (rel.startsWith('vendor/')) return join(APP_RES, 'app.asar.unpacked', rel);
  return join(APP_RES, rel);
}

// 映射面多余件盘点根（app-dir 侧）：正本在分发面的落位
// 【批6-02（issue #16）：error-report.config.json 正本已作废移除（opencode 时代
// GitHub 自动上报残留，token 空不救不配），盘点根与分发面残件同批撤。】
const EXTRA_WALK_ROOTS = [
  join(APP_RES, 'law-data-subset'),
  join(APP_RES, 'anonymizer-runtime'),
  join(APP_RES, 'skills'),
  join(APP_RES, 'document'),
  join(APP_RES, 'office-fonts'),
  join(APP_RES, 'mcp'),
  join(APP_RES, 'office-runtime'),
  join(APP_RES, 'scripts'),
  join(APP_RES, 'ocr_agent.py'),
  join(APP_RES, 'app-update.yml'),
  join(APP_RES, 'app.asar.unpacked', 'vendor', 'data-compliance-review-codex'),
].filter((x) => existsSync(x));

// ---------------------------------------------------------------- gen

function gen() {
  if (!existsSync(ASSETS_SRC)) die('packaging/assets-src 缺失（先完成资产正本拷贝）');
  const files = [...walkFiles(ASSETS_SRC), ...walkFiles(ANONYMIZER_SRC), ...walkFiles(LAWS_SRC)].map(toRepoRel).sort();
  if (files.length === 0) die('packaging/assets-src 为空');
  // >50MB 守门：先全量盘点再写册，超限拒收并具名
  const oversize = [];
  let totalBytes = 0;
  for (const rel of files) {
    const size = statSync(p(rel)).size;
    totalBytes += size;
    if (size > MAX_FILE_BYTES) oversize.push(`${rel} (${size}B)`);
    if (isCache(p(rel))) die(`正本树混入缓存件（拷贝排除失守）：${rel}`);
  }
  if (oversize.length > 0) die(`单文件 >50MB 超限拒收（${oversize.length} 件，不入 git 正本）：\n  ${oversize.join('\n  ')}`);
  const lines = [
    '# assets-src 正本哈希基线（issue #6 批1-01 资产正本化；sha256sum 格式，仓库根 `sha256sum -c` 可验）',
    `# 正本=packaging/assets-src（git 管辖）；排除 __pycache__/.pyc；单文件上限 50MB（>${MAX_FILE_BYTES}B 拒收）`,
    '# 公共脱敏运行依赖=vendor/anonymizer-runtime（离线stage缓存；来源与版本见packaging/anonymizer-runtime-lock.json，保留各原许可）；NER/OCR私有模型不入册不随包',
    `# ${files.length} files, ${totalBytes} bytes`,
  ];
  const byTarget = new Map();
  for (const rel of files) {
    const hash = sha256File(p(rel));
    const target = toRepoRel(appDirFaceOf(rel)).toLowerCase();
    const previous = byTarget.get(target);
    if (previous && previous.hash !== hash) die(`asset_target_conflict: ${previous.rel} / ${rel} → ${target}`);
    byTarget.set(target, { rel, hash });
    lines.push(`${hash}  ${rel}`);
  }
  mkdirSync(HASHES, { recursive: true });
  writeFileSync(ASSETS_SHA, lines.join('\n') + '\n', 'utf8');

  // Electron 二进制层：app-dir 顶层文件 + locales/** + resources/app/bin/**（字节不出 git，只入册）
  const elFiles = [];
  for (const ent of readdirSync(APP_DIR, { withFileTypes: true })) {
    if (!ent.isDirectory()) elFiles.push(join(APP_DIR, ent.name));
  }
  elFiles.push(...walkFiles(join(APP_DIR, 'locales')));
  elFiles.push(...walkFiles(join(APP_RES, 'app', 'bin')));
  // 头注释钉版随 electron-builder.yml 派生（#165 SR1：去 35.7.5 硬编码——终锁 45.5.0
  // 后重锚不得再写旧值；SL-6 三处一致面以 packaging/repack/electron-builder.yml 为准）
  const ebVersionMatch = readFileSync(p('packaging', 'repack', 'electron-builder.yml'), 'utf8').match(/^electronVersion:\s*(\S+)/m);
  const elLines = [
    `# Electron 二进制层哈希基线（issue #6：字节不出 git；electron-builder.yml 已钉 electronVersion ${ebVersionMatch ? ebVersionMatch[1] : 'UNKNOWN'}）`,
    '# 口径=app-dir 顶层文件 + locales/** + resources/app/bin/**（bin 已随 #165 S4R 清退，空集容忍）；本册不设 50MB 守门（超限属预期）',
    `# ${elFiles.length} files`,
  ];
  for (const rel of elFiles.map(toRepoRel).sort()) elLines.push(`${sha256File(p(rel))}  ${rel}`);
  writeFileSync(ELECTRON_SHA, elLines.join('\n') + '\n', 'utf8');

  const elBytes = elFiles.reduce((a, f) => a + statSync(f).size, 0);
  console.log(`[assets-manifest/gen] assets.sha256：${files.length} 文件 ${totalBytes}B（>50MB 守门 0 拒收）`);
  console.log(`[assets-manifest/gen] electron-layer.sha256：${elFiles.length} 文件 ${elBytes}B（app-dir 顶层+locales+resources/app/bin；字节不出 git）`);
  console.log('ASSETS-MANIFEST-GEN-OK');
}

// ---------------------------------------------------------------- verify/repair

function loadAssetsSha() {
  if (!existsSync(ASSETS_SHA)) die('packaging/hashes/assets.sha256 缺失（先跑 gen 模式生成基线）');
  const entries = new Map(); // repoRel → sha256
  for (const line of readFileSync(ASSETS_SHA, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const m = t.match(/^([0-9a-f]{64})  (.+)$/);
    if (!m) die(`assets.sha256 行格式非法（sha256sum 双空格口径）：${t.slice(0, 80)}`);
    entries.set(m[2], m[1]);
  }
  return entries;
}

function verify({ repair }) {
  const entries = loadAssetsSha();
  // A warm app-dir can still contain the old, valid copy. Check the build
  // inputs before writing any files, including when there is nothing to repair.
  const drift = [];
  for (const [repoRel, want] of entries) {
    const src = p(repoRel);
    if (!existsSync(src) || sha256File(src) !== want) drift.push(repoRel);
  }
  if (drift.length) die(`资产正本与清单不符，须核查来源（${drift.length} 件）：${drift.join(', ')}`);

  const collect = () => {
    const missing = [], mismatched = [];
    for (const [repoRel, want] of entries) {
      const face = appDirFaceOf(repoRel);
      if (!existsSync(face)) { missing.push(repoRel); continue; }
      if (sha256File(face) !== want) mismatched.push(repoRel);
    }
    // 映射面多余件盘点（缓存件=信息性；其余=具名失败）
    const manifestFaces = new Set([...entries.keys()].map((r) => toRepoRel(appDirFaceOf(r)).toLowerCase()));
    let cacheExtras = 0;
    const hardExtras = [];
    for (const root of EXTRA_WALK_ROOTS) {
      for (const f of walkFiles(root)) {
        const relLower = toRepoRel(f).toLowerCase();
        if (manifestFaces.has(relLower)) continue;
        if (isCache(f)) cacheExtras++;
        else hardExtras.push(toRepoRel(f));
      }
    }
    return { missing, mismatched, cacheExtras, hardExtras };
  };

  const report = (st, tag) => {
    const bad = st.missing.length + st.mismatched.length + st.hardExtras.length;
    console.log(`[assets-manifest/${tag}] 基线 ${entries.size} 条 | 缺失 ${st.missing.length} | 失配 ${st.mismatched.length} | 缓存多余件（信息性）${st.cacheExtras} | 硬多余件 ${st.hardExtras.length}`);
    if (st.missing.length) console.log(`  缺失：${st.missing.join(', ')}`);
    if (st.mismatched.length) console.log(`  失配：${st.mismatched.join(', ')}`);
    if (st.hardExtras.length) console.log(`  硬多余件（映射面非缓存未入册）：${st.hardExtras.join(', ')}`);
    return bad;
  };

  let st = collect();
  if (repair) {
    const due = [...st.missing, ...st.mismatched];
    if (due.length > 0) {
      for (const repoRel of due) {
        const face = appDirFaceOf(repoRel);
        mkdirSync(join(face, '..'), { recursive: true });
        copyFileSync(p(repoRel), face);
        if (sha256File(face) !== entries.get(repoRel)) die(`repair 回填后仍失配：${repoRel}`);
      }
      console.log(`[assets-manifest/repair] 回填 ${due.length} 件（缺失 ${st.missing.length} + 失配 ${st.mismatched.length}）→ 全量复点`);
      st = collect();
    }
  }
  if (report(st, repair ? 'repair-verify' : 'verify') === 0) console.log('ASSETS-VERIFY-OK');
  else {
    console.error('ASSETS-VERIFY-FAIL');
    process.exit(1);
  }
}

if (mode === 'gen') gen();
else verify({ repair: mode === 'repair' });
