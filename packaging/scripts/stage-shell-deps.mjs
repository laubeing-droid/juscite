#!/usr/bin/env node
/**
 * stage-shell-deps.mjs — #191（P0）壳主进程生产依赖入包：asar 顶层 node_modules。
 *
 * WHY: 壳 main/preload 走 tsc 直出 CJS（gate shellbuild），依赖不打进 out/——
 * out/** 的裸 require(zod/semver/node-pty) 打包态按 Node 解析链落到 asar 顶层
 * node_modules。2026-12-04 换源重排清空 asar-src 顶层 node_modules 后，主进程
 * 模块初始化即抛 Cannot find module 'zod' 弹模态 Error，boot 全堵（基线走查
 * #191，三次独立复现）。本模块 = 打包流水线常设补齐步：扫 out 裸 require →
 * 以 shell-source/node_modules 解析依赖闭包 → 镜像进 asar-src/node_modules
 *（陈旧顶层包清理）→ fail-closed 终检（缺一即抛，打包中止）。含 .node 的
 * 原生包经返回值 natives 交调用方进 --unpack-dir glob（asar 内不可 dlopen）。
 *
 * 裁剪口径（只作用于本步落位的新面）：*.pdb 调试符号不入包；prebuilds 平台目录
 * 只留 win32-x64（产品面=win x64，packaging/repack/electron-builder.yml）。
 *
 * 与 cve-deps.mjs 的收敛关系：gate deps 步（先于本步）以 asar-src/out 的 import
 * face 求 keep-set、逐包裁剪根树并改写 asar-src/package.json dependencies——
 * 本步落的闭包恰为 face 闭包，两步同源互证；换依赖后一轮内收敛。
 *
 * CLI：node packaging/scripts/stage-shell-deps.mjs（实面补齐＋摘要打印）；
 * 库：stageShellDeps({ outRoot, shellNm, nmDir }) 显式传参（合成单测用）。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const p = (...seg) => join(REPO, ...seg);
const ASAR_SRC_DEFAULT = p('packaging', 'out', 'asar-src');
const SHELL_NM_DEFAULT = p('shell-source', 'node_modules');
const KEEP_PREBUILD_PLATFORM = 'win32-x64'; // 产品面=win x64（packaging/repack/electron-builder.yml）

const sh = (file, args) => execFileSync(file, args, { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });

/** 单包镜像：/MIR 同源 + *.pdb 不入包 + prebuilds 平台目录只留 KEEP_PREBUILD_PLATFORM。 */
function mirrorPackage(src, dst) {
  const args = [src, dst, '/MIR', '/COPY:DAT', '/DCOPY:DAT', '/R:2', '/W:2', '/NFL', '/NDL', '/NP', '/XF', '*.pdb'];
  const pre = join(src, 'prebuilds');
  if (existsSync(pre)) {
    for (const ent of readdirSync(pre, { withFileTypes: true })) {
      if (ent.isDirectory() && ent.name !== KEEP_PREBUILD_PLATFORM) args.push('/XD', join(pre, ent.name));
    }
  }
  let code = 0;
  try { sh('robocopy.exe', args); } catch (e) { code = e.status ?? 99; }
  if (code >= 8) throw new Error(`robocopy /MIR ${src} -> ${dst} failed: exit ${code}`);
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
      if (!f.endsWith('.js')) continue;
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
