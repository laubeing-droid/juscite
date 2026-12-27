#!/usr/bin/env node
/**
 * stage-shell-deps.mjs — #191（P0）壳主进程生产依赖入包：asar 顶层 node_modules。
 *
 * WHY: 壳 main/preload 走 tsc 直出 CJS（gate shellbuild），依赖不打进 out/——
 * out/** 的裸 require(zod/semver/node-pty) 打包态按 Node 解析链落到 asar 顶层
 * node_modules。2026-12-04 换源重排清空 asar-src 顶层 node_modules 后，主进程
 * 模块初始化即抛 Cannot find module 'zod' 弹模态 Error，boot 全堵（基线走查
 * #191，三次独立复现）。本模块 = 打包流水线常设补齐步：扫 out 裸 require →
 * 以 shell-source/node_modules 解析依赖闭包 → 纯 Node 跨平台镜像进
 * asar-src/node_modules（陈旧顶层包清理）→ fail-closed 终检（缺一即抛，打包中止）。
 * 含 .node 的原生包经返回值 natives + buildUnpackGlob() 交调用方进 --unpack-dir glob
 * （asar 内不可 dlopen），并在 pack 后经 verifyAsarShellDeps() 校验 asar header 与
 * app.asar.unpacked 原生二进制落盘。
 *
 * 裁剪口径（只作用于本步落位的新面）：*.pdb 调试符号不入包；prebuilds 平台目录
 * 只留 win32-x64（产品面=win x64，packaging/repack/electron-builder.yml）。
 *
 * 与 cve-deps.mjs 的收敛关系：gate deps 步（先于本步）以 asar-src/out 的 import
 * face 求 keep-set、逐包裁剪根树并改写 asar-src/package.json dependencies——
 * 本步落的闭包恰为 face 闭包，两步同源互证；换依赖后一轮内收敛。
 *
 * CLI：node packaging/scripts/stage-shell-deps.mjs（实面补齐＋摘要打印）；
 * 库：stageShellDeps({ outRoot, shellNm, nmDir }) / buildUnpackGlob / verifyAsarShellDeps。
 */
import { closeSync, copyFileSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const p = (...seg) => join(REPO, ...seg);
const ASAR_SRC_DEFAULT = p('packaging', 'out', 'asar-src');
const SHELL_NM_DEFAULT = p('shell-source', 'node_modules');
const KEEP_PREBUILD_PLATFORM = 'win32-x64'; // 产品面=win x64（packaging/repack/electron-builder.yml）

/**
 * 纯 Node 跨平台单包镜像（替代 robocopy.exe，Linux/Windows 同构）：
 * 清空 dst 后递归拷贝 src；*.pdb（大小写无关）不入包；包根直接子目录 prebuilds/
 * 下只留 KEEP_PREBUILD_PLATFORM（win32-x64）；符号链接按目标实文件解引用落盘。
 */
function mirrorPackage(src, dst) {
  rmSync(dst, { recursive: true, force: true });
  const copyDir = (curSrc, curDst, isPrebuildsRoot) => {
    mkdirSync(curDst, { recursive: true });
    for (const ent of readdirSync(curSrc, { withFileTypes: true })) {
      const srcPath = join(curSrc, ent.name);
      const dstPath = join(curDst, ent.name);
      if (isPrebuildsRoot && ent.name !== KEEP_PREBUILD_PLATFORM) {
        const isDir = ent.isDirectory() || (ent.isSymbolicLink() && statSync(srcPath).isDirectory());
        if (isDir) continue;
      }
      if (ent.isDirectory()) {
        copyDir(srcPath, dstPath, curSrc === src && ent.name === 'prebuilds');
      } else if (ent.isSymbolicLink()) {
        const st = statSync(srcPath);
        if (st.isDirectory()) {
          copyDir(srcPath, dstPath, curSrc === src && ent.name === 'prebuilds');
        } else if (st.isFile()) {
          if (ent.name.toLowerCase().endsWith('.pdb')) continue;
          copyFileSync(srcPath, dstPath);
        }
      } else if (ent.isFile()) {
        if (ent.name.toLowerCase().endsWith('.pdb')) continue;
        copyFileSync(srcPath, dstPath);
      }
    }
  };
  copyDir(src, dst, false);
}

const walkFiles = (root) => {
  const out = [];
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
};

const pkgTop = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

/** 扫 out 消费面（main/preload/shared；renderer 为 vite 打包面不扫）裸 require → 顶层包名集合。 */
export function scanBareRequires(outRoot) {
  const RE = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  const builtins = new Set([...builtinModules, 'electron']);
  const faces = new Set();
  for (const side of ['main', 'preload', 'shared']) {
    const dir = join(outRoot, side);
    if (!existsSync(dir)) throw new Error(`shell build output missing: ${dir}（先跑 gate shellbuild/shellmain）`);
    for (const f of walkFiles(dir)) {
      if (!f.endsWith('.js') && !f.endsWith('.cjs')) continue;
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(RE)) {
        const spec = m[1];
        if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue;
        const top = pkgTop(spec);
        if (builtins.has(top)) continue;
        faces.add(top);
      }
    }
  }
  return [...faces].sort();
}

/** 以 shellNm 解析 faces 的依赖闭包（dependencies 递归；缺包即抛——fail-closed）。 */
export function resolveClosure(faces, shellNm) {
  const closure = new Map();
  const queue = [...faces];
  while (queue.length) {
    const name = queue.pop();
    if (closure.has(name)) continue;
    const dir = join(shellNm, ...name.split('/'));
    const pj = join(dir, 'package.json');
    if (!existsSync(pj)) {
      throw new Error(`shell dependency missing: ${name}（asar 顶层裸 require 无供体）——shell-source/package.json 声明并 npm install --ignore-scripts`);
    }
    const pkg = JSON.parse(readFileSync(pj, 'utf8'));
    closure.set(name, { dir, version: pkg.version ?? '?' });
    for (const d of Object.keys(pkg.dependencies ?? {})) queue.push(d);
  }
  return closure;
}

/** 顶层 node_modules 陈旧包清理（@scope 展开一层）——本步闭包外的包一律移除。 */
function pruneStale(nmDir, keep) {
  if (!existsSync(nmDir)) return [];
  const removed = [];
  for (const ent of readdirSync(nmDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    if (ent.name.startsWith('@')) {
      for (const sub of readdirSync(join(nmDir, ent.name), { withFileTypes: true })) {
        const name = `${ent.name}/${sub.name}`;
        if (!keep.has(name) && sub.isDirectory()) { rmSync(join(nmDir, ent.name, sub.name), { recursive: true, force: true }); removed.push(name); }
      }
      if (readdirSync(join(nmDir, ent.name)).length === 0) rmSync(join(nmDir, ent.name), { recursive: true, force: true });
    } else if (!keep.has(ent.name)) {
      rmSync(join(nmDir, ent.name), { recursive: true, force: true });
      removed.push(ent.name);
    }
  }
  return removed;
}

/**
 * 合并原生包外置项到单大括号 unpack glob（精确项去重，防 b9x-repack/repack-lite 漂移或重复）。
 */
export function buildUnpackGlob(baseGlob, natives = []) {
  if (!natives || natives.length === 0) return baseGlob;
  const trimmed = baseGlob.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    throw new Error(`unsupported unpack glob format (expected single brace group): ${baseGlob}`);
  }
  const existing = new Set(trimmed.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean));
  const extra = [];
  for (const n of natives) {
    const entry = `node_modules/${n}`;
    if (!existing.has(entry)) {
      existing.add(entry);
      extra.push(entry);
    }
  }
  return extra.length ? trimmed.replace(/\}$/, `,${extra.join(',')}}`) : baseGlob;
}

/**
 * 纯 Node 读取 ASAR header（Chromium Pickle 16 字节前缀 + UTF-8 JSON），
 * 返回 Map<posixRelPath, { unpacked: boolean, size: number }>（零外部依赖，仅读 header 字节）。
 */
export function parseAsarHeaderFiles(asarPath) {
  if (!existsSync(asarPath)) throw new Error(`asar archive missing: ${asarPath}`);
  const fd = openSync(asarPath, 'r');
  try {
    const fileSize = fstatSync(fd).size;
    if (fileSize < 16) throw new Error(`asar archive truncated (<16B): ${asarPath}`);
    const prefix = Buffer.alloc(16);
    if (readSync(fd, prefix, 0, 16, 0) !== 16) throw new Error(`asar header read failed: ${asarPath}`);
    const jsonLen = prefix.readUInt32LE(12);
    if (jsonLen === 0 || 16 + jsonLen > fileSize) {
      throw new Error(`asar header JSON length invalid (${jsonLen} vs file ${fileSize}B): ${asarPath}`);
    }
    const jsonBuf = Buffer.alloc(jsonLen);
    if (readSync(fd, jsonBuf, 0, jsonLen, 16) !== jsonLen) throw new Error(`asar header JSON read failed: ${asarPath}`);
    const header = JSON.parse(jsonBuf.toString('utf8'));
    const files = new Map();
    const walk = (node, relPrefix) => {
      if (!node || typeof node !== 'object' || !node.files) return;
      for (const [name, ent] of Object.entries(node.files)) {
        const rel = relPrefix ? `${relPrefix}/${name}` : name;
        if (ent && typeof ent === 'object' && ent.files) {
          walk(ent, rel);
        } else if (ent && typeof ent === 'object') {
          files.set(rel, { unpacked: Boolean(ent.unpacked), size: typeof ent.size === 'number' ? ent.size : 0 });
        }
      }
    };
    walk(header, '');
    return files;
  } finally {
    closeSync(fd);
  }
}

/**
 * Pack 后 fail-closed 终检：
 *   1. 每个 expectedPkgs 必须在 app.asar header 中包含 node_modules/<pkg>/package.json；
 *   2. 每个 expectedNatives 必须在 header 中至少有一条 unpacked:true 的 .node 记录，
 *      且对应的真盘文件存在于 <asarPath>.unpacked/ 下。
 */
export function verifyAsarShellDeps(asarPath, expectedPkgs, expectedNatives = []) {
  const files = parseAsarHeaderFiles(asarPath);
  const missingPkgs = [];
  for (const pkg of expectedPkgs) {
    if (!files.has(`node_modules/${pkg}/package.json`)) missingPkgs.push(pkg);
  }
  if (missingPkgs.length > 0) {
    throw new Error(`asar shell dependency missing in header (${asarPath}): ${missingPkgs.join(', ')}`);
  }
  const unpackedRoot = `${asarPath}.unpacked`;
  for (const native of expectedNatives) {
    const prefix = `node_modules/${native}/`;
    const unpackedNodes = [];
    for (const [rel, meta] of files) {
      if (rel.startsWith(prefix) && rel.endsWith('.node') && meta.unpacked) {
        unpackedNodes.push(rel);
      }
    }
    if (unpackedNodes.length === 0) {
      throw new Error(`asar native shell dependency missing unpacked .node in header (${asarPath}): ${native}`);
    }
    for (const rel of unpackedNodes) {
      const diskPath = join(unpackedRoot, ...rel.split('/'));
      if (!existsSync(diskPath)) {
        throw new Error(`asar unpacked native binary missing on disk: ${diskPath}`);
      }
    }
  }
  return { asarPath, verifiedPkgs: [...expectedPkgs], verifiedNatives: [...expectedNatives] };
}

/**
 * 主入口：扫 out 裸 require → 闭包镜像进 nmDir 顶层 → 原生包检测 → fail-closed 终检。
 * 返回 { faces, staged, natives, removed }；natives=含 .node 的顶层包名（调用方进 unpack glob）。
 */
export async function stageShellDeps({ outRoot = join(ASAR_SRC_DEFAULT, 'out'), shellNm = SHELL_NM_DEFAULT, nmDir = join(ASAR_SRC_DEFAULT, 'node_modules') } = {}) {
  const faces = scanBareRequires(outRoot);
  if (faces.length === 0) throw new Error('out 消费面零裸 require——壳构建面异常（main 必然依赖 electron 之外的解析面不存在），拒绝静默空补');
  const closure = resolveClosure(faces, shellNm);
  for (const [name, { dir }] of closure) mirrorPackage(dir, join(nmDir, ...name.split('/')));
  const removed = pruneStale(nmDir, new Set(closure.keys()));
  const natives = [];
  for (const name of closure.keys()) {
    const dir = join(nmDir, ...name.split('/'));
    if (walkFiles(dir).some((f) => f.endsWith('.node'))) natives.push(name);
  }
  // fail-closed 终检：face 闭包必须全部在位（防镜像/裁剪半途态上包）
  for (const name of closure.keys()) {
    if (!existsSync(join(nmDir, ...name.split('/'), 'package.json'))) {
      throw new Error(`staged shell dependency missing: ${name}（镜像后终检未过）`);
    }
  }
  return { faces, staged: [...closure.keys()].sort(), natives: natives.sort(), removed: removed.sort() };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const t0 = Date.now();
  const r = await stageShellDeps();
  console.log(`SHELL-DEPS-STAGED faces=${r.faces.join(',')} closure=${r.staged.join(',')} natives=${r.natives.join(',') || 'none'} removed=${r.removed.join(',') || 'none'} (${Date.now() - t0}ms)`);
}
