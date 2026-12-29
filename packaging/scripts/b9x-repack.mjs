#!/usr/bin/env node
/**
 * b9x-repack.mjs — B9-2 asar 重打（绕过被外部锁死的 lite-app.asar 暂存，手法=
 * B9-1 同源重打先例）：pack asar-src → 独立临时产物 → 对账（unpacked 与
 * staging/runtime dist 逐文件字节全等）→ 原位刷新 app-dir/resources/app.asar +
 * unpacked 全树镜像。非批次分发门禁脚本（NSIS/zip 重出走 electron-builder）。
 */
import { asarCli, stagePlugins, verifyEditorAssets, verifyPluginStage, verifyPluginEntrypoints, verifyPluginDependencies } from './stage-plugins.mjs';
import { stageShellDeps, buildUnpackGlob, verifyAsarShellDeps } from './stage-shell-deps.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const p = (...seg) => join(REPO, ...seg);
const DIST = p('runtime', 'dist');
const ASAR_SRC = p('packaging', 'out', 'asar-src');
const APP_RES = p('packaging', 'out', 'app-dir', 'resources');
const OUT_ASAR = p('packaging', 'out', 'b9x-app.asar');
const OUT_UNPACKED = p('packaging', 'out', 'b9x-app.asar.unpacked');
// 工作区工具目录（asar、unzipper、rcedit 等装机件）：JUSCITE_TOOLS_ROOT 指定，缺省取仓库同级的 .tools。
const TOOLS_ROOT = process.env.JUSCITE_TOOLS_ROOT || fileURLToPath(new URL('../../.tools', import.meta.url));
const ASAR_CLI = asarCli(join(TOOLS_ROOT, 'node_modules/@electron/asar/bin/asar.mjs'));
// repack-lite 基线 unpack glob（construction-log §⑧ + #191 node-pty 原生外置）
const UNPACK_GLOB = '{juscite,vendor,out/renderer/dsh/docs,node_modules/@napi-rs,node_modules/@openai,node_modules/better-sqlite3,node_modules/bindings,node_modules/file-uri-to-path,node_modules/jszip,node_modules/pdf-parse,node_modules/node-pty}';
const BASELINE_ASAR_BYTES = 78_557_839; // 2026-12-04 source candidate: original MiSans fonts embedded, unused root deps removed; measured header/content comparison in current VERIFICATION.
// baseline override（issue #6 批1-01）：批1收尾首包因 CVE 裁树大幅缩容，±15% drift guard
// 必须能对准新基线——优先读 packaging/out/repack-baseline.json 的 baselineAsarBytes，
// 缺省回落现常数。基线文件由打包轮在换基线时显式落盘（packaging/out 已 gitignore）。
const BASELINE_EFFECTIVE = (() => {
  const f = p('packaging', 'out', 'repack-baseline.json');
  if (existsSync(f)) {
    const j = JSON.parse(readFileSync(f, 'utf8'));
    if (typeof j.baselineAsarBytes === 'number' && Number.isFinite(j.baselineAsarBytes) && j.baselineAsarBytes > 0) {
      return { bytes: j.baselineAsarBytes, source: '（override: repack-baseline.json）' };
    }
    console.warn(`[b9x-repack] repack-baseline.json 存在但 baselineAsarBytes 非正数——用缺省常数 ${BASELINE_ASAR_BYTES}`);
  }
  return { bytes: BASELINE_ASAR_BYTES, source: '' };
})();

const sh = (file, args) => execFileSync(file, args, { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
/** robocopy 镜像同步（口径同 repack-lite.mjs：exit <8 视为成功）。#122 步2：
 *  自家插件池+DSH shim 两树随包（UNPACK_GLOB 已含 'juscite'，重打自动解出真盘；
 *  清单解析链=serve-entry 包内缺省探测；dsh-shims 落 juscite/ 命中 dshShimsRoot
 *  打包态上三级候选）。gate.ps1 mirror 步只镜像 dist，本步自含两树防漏。 */
function mirror(src, dst) {
  let code = 0;
  try {
    sh('robocopy.exe', [src, dst, '/MIR', '/COPY:DAT', '/DCOPY:DAT', '/R:2', '/W:2', '/NFL', '/NDL', '/NP']);
  } catch (e) {
    code = e.status ?? 99;
  }
  if (code >= 8) throw new Error(`robocopy /MIR ${src} -> ${dst} failed: exit ${code}`);
}
const listFiles = (root, prefix = '') => {
  const out = [];
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, ent.name);
    const rel = `${prefix}${ent.name}`;
    if (ent.isDirectory()) out.push(...listFiles(full, `${rel}/`));
    else out.push(rel);
  }
  return out;
};
const byteEqual = (a, b) => Buffer.compare(readFileSync(a), readFileSync(b)) === 0;

if (!existsSync(join(ASAR_SRC, 'juscite', 'dist', 'cli', 'serve-entry.js'))) throw new Error('asar-src dist missing');
if (!existsSync(ASAR_CLI)) throw new Error(`asar CLI not found: ${ASAR_CLI}`);

// #122 步2（验收①）：插件池+shim 两树镜像进 asar-src（打包前置，幂等）
const stageSandbox = process.env.JUSCITE_BUILD_SANDBOX === '1'
  ? (await import('../../plugins/dsh-engine/workspace/upstream/transport-core/native/build.mjs')).buildSandbox()
  : null;
execFileSync(process.execPath, [p('runtime', 'scripts', 'apply-pi-sdk-patches.mjs'), '--package-root', join(ASAR_SRC, 'juscite')],
  { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
const pluginStage = join(ASAR_SRC, 'juscite', 'plugins', 'dsh-engine');
const editorSource = p('plugins', 'dsh-engine', 'docs', 'client', 'vendor');
const editorPath = 'out/renderer/dsh/docs';
const plugins = await stagePlugins({ pluginsRoot: p('plugins', 'dsh-engine'), outDir: pluginStage, stageSandbox, rendererDocs: join(ASAR_SRC, editorPath) });
verifyPluginDependencies(pluginStage);
console.log('[stage-plugins]', JSON.stringify(plugins));
// Native video/PDF dependencies are separate from the plugin mirror and Office site-packages.
execFileSync(p('packaging', 'assets-src', 'office-runtime', 'python', 'python.exe'),
  ['-I', '-B', '-X', 'utf8', p('packaging', 'scripts', 'stage-watermark.py'),
    '--wheels', p('packaging', 'pip-wheels'), '--resources', APP_RES],
  { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });

await import('./stage-interview-runtime.mjs').then(m => m.stageInterviewRuntime(APP_RES));
mirror(p('runtime', 'dsh-shims'), join(ASAR_SRC, 'juscite', 'dsh-shims'));
// Resolve our bundled plugins' compatibility imports without copying their
// immutable payloads into the user profile on every launch. External plugins
// retain the existing staged junctions; shipped shims here are ordinary files.
mirror(p('runtime', 'dsh-shims'), join(ASAR_SRC, 'juscite', 'plugins', 'dsh-engine', 'node_modules'));
// Canonical vendor assets must be in the ASAR input before its unpacked tree
// replaces app-dir; otherwise a rebuild removes these shipped resources.
mirror(p('packaging', 'assets-src', 'vendor'), join(ASAR_SRC, 'vendor'));
for (const name of ['@earendil-works/pi-codemode', 'quickjs-wasi']) {
  mirror(p('runtime', 'node_modules', name), join(ASAR_SRC, 'juscite', 'node_modules', name));
}

// #191（P0）：壳主进程生产依赖入 asar 顶层 node_modules——main/preload 是 tsc 直出
// CJS，裸 require(zod/semver/node-pty) 打包态落顶层解析；2026-12-04 换源重排清空
// 顶层树后 boot 即抛 Cannot find module 'zod' 弹模态 Error（基线走查三次复现）。
// 含 .node 的原生包经 buildUnpackGlob() 去重并入 unpack glob 真盘外置（asar 内不可 dlopen）。
const shellDeps = await stageShellDeps();
const unpackGlob = buildUnpackGlob(UNPACK_GLOB, shellDeps.natives);
console.log(`[stage-shell-deps] faces=${shellDeps.faces.join(',')} closure=${shellDeps.staged.join(',')} natives=${shellDeps.natives.join(',') || 'none'} removed=${shellDeps.removed.join(',') || 'none'}`);

rmSync(OUT_ASAR, { force: true });
rmSync(OUT_UNPACKED, { recursive: true, force: true });
sh(process.execPath, [ASAR_CLI, 'pack', ASAR_SRC, OUT_ASAR, '--unpack-dir', unpackGlob]);
verifyAsarShellDeps(OUT_ASAR, shellDeps.staged, shellDeps.natives);
verifyPluginStage(pluginStage, join(OUT_UNPACKED, 'juscite', 'plugins', 'dsh-engine'));
verifyEditorAssets(editorSource, join(OUT_UNPACKED, editorPath));

const stagedDist = listFiles(join(ASAR_SRC, 'juscite', 'dist'));
const unpackedDist = listFiles(join(OUT_UNPACKED, 'juscite', 'dist'));
if (stagedDist.length !== unpackedDist.length) {
  throw new Error(`dist count mismatch staged=${stagedDist.length} unpacked=${unpackedDist.length}`);
}
for (const rel of stagedDist) {
  if (!byteEqual(join(ASAR_SRC, 'juscite', 'dist', rel), join(OUT_UNPACKED, 'juscite', 'dist', rel))) {
    throw new Error(`byte mismatch vs staging: ${rel}`);
  }
}
const repoDist = listFiles(DIST);
if (repoDist.length !== unpackedDist.length) {
  throw new Error(`runtime/dist count ${repoDist.length} != unpacked ${unpackedDist.length}`);
}
for (const rel of repoDist) {
  if (!byteEqual(join(DIST, rel), join(OUT_UNPACKED, 'juscite', 'dist', rel))) {
    throw new Error(`byte mismatch vs runtime/dist: ${rel}`);
  }
}
const asarBytes = statSync(OUT_ASAR).size;
const drift = ((asarBytes - BASELINE_EFFECTIVE.bytes) / BASELINE_EFFECTIVE.bytes) * 100;
if (Math.abs(drift) > 15) throw new Error(`asar size out of band: ${asarBytes} (${drift.toFixed(2)}% vs baseline ${BASELINE_EFFECTIVE.bytes}${BASELINE_EFFECTIVE.source})`);

copyFileSync(OUT_ASAR, join(APP_RES, 'app.asar'));
try {
  sh('robocopy.exe', [OUT_UNPACKED, join(APP_RES, 'app.asar.unpacked'), '/MIR', '/COPY:DAT', '/DCOPY:DAT', '/R:2', '/W:2', '/NFL', '/NDL', '/NP']);
} catch (e) {
  const code = e?.status ?? 99;
  if (code >= 8) throw new Error(`robocopy /MIR failed: exit ${code}`);
}

verifyAsarShellDeps(join(APP_RES, 'app.asar'), shellDeps.staged, shellDeps.natives);
verifyPluginStage(pluginStage, join(APP_RES, 'app.asar.unpacked', 'juscite', 'plugins', 'dsh-engine'));
verifyPluginEntrypoints(join(APP_RES, 'app.asar.unpacked', 'juscite', 'plugins', 'dsh-engine'));
verifyEditorAssets(editorSource, join(APP_RES, 'app.asar.unpacked', editorPath));

// #93 落点4：托盘 icon 落位（组管线一处 copy 黑白主标）。trayIconPath() 三候选中
// 打包态可满足的是候选2字面路径 <resources>/app.asar.unpacked/resources/icon.png
// （appRoot = process.resourcesPath/app.asar.unpacked，shell main index.ts:136/:337）；
// 本 copy 必须在上述 /MIR 之后（/MIR 会清掉 unpacked 树手工补件）。
const TRAY_SRC = p('packaging', 'out', 'b0r2-assets', 'juscite-mark-bw-1024.png');
const TRAY_DST = join(APP_RES, 'app.asar.unpacked', 'resources', 'icon.png');
if (!existsSync(TRAY_SRC)) {
  throw new Error(`tray icon source missing: ${TRAY_SRC} (run packaging/scripts/b0r2-make-icons.mjs first)`);
}
mkdirSync(dirname(TRAY_DST), { recursive: true });
copyFileSync(TRAY_SRC, TRAY_DST);

const h = createHash('sha256').update(readFileSync(join(APP_RES, 'app.asar'))).digest('hex');
const trayH = createHash('sha256').update(readFileSync(TRAY_DST)).digest('hex');
console.log(`B9X-REPACK-OK app.asar=${statSync(join(APP_RES, 'app.asar')).size}B sha256=${h} distFiles=${stagedDist.length} (drift ${drift.toFixed(2)}% vs baseline)`);
console.log(`B9X-TRAY-ICON ${TRAY_DST} sha256=${trayH}`);
rmSync(OUT_ASAR, { force: true });
rmSync(OUT_UNPACKED, { recursive: true, force: true });
