#!/usr/bin/env node
/**
 * repack-lite.mjs — asar 轻量重打（construction-playbook §4.3 收窄到换核面）。
 *
 * 作用：把 freshly compiled runtime/dist 同步进 packaging/out/asar-src，按基线
 * 九项 unpack-dir glob 重打 app.asar，并原位刷新 packaging/out/app-dir
 * （不做 NSIS/zip —— 那是批次级分发门禁，本脚本只服务"直跑 App"实测）。
 *
 * 用法（仓根 cwd）：node packaging/scripts/repack-lite.mjs
 * 前置：runtime/dist 已 fresh（node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json）。
 * 后验：①unpacked 文件数两侧对账；②app-dir 内 juscite/dist 与 runtime/dist 逐文件字节全等；
 *       ③新 app.asar 体积与基线同量级（±15%）。
 * 注意：产物哈希基线重建与 E-3 业主裁定联动（FIX-14 红线），本脚本不改任何哈希档案。
 */
import { asarCli, stagePlugins, verifyEditorAssets, verifyPluginStage, verifyPluginEntrypoints, verifyPluginDependencies } from './stage-plugins.mjs';
import { stageShellDeps, buildUnpackGlob, verifyAsarShellDeps } from './stage-shell-deps.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url)); // packaging/scripts -> repo root
const p = (...seg) => join(REPO, ...seg);

const DIST = p('runtime', 'dist');
const ASAR_SRC = p('packaging', 'out', 'asar-src');
const SRC_DIST = join(ASAR_SRC, 'juscite', 'dist');
const OUT_ASAR = p('packaging', 'out', 'lite-app.asar');
const OUT_UNPACKED = p('packaging', 'out', 'lite-app.asar.unpacked');
const APP_ASAR = p('packaging', 'out', 'app-dir', 'resources', 'app.asar');
const APP_UNPACKED = p('packaging', 'out', 'app-dir', 'resources', 'app.asar.unpacked');
const ASAR_CLI = asarCli(join(fileURLToPath(new URL('../../../.tools', import.meta.url)), 'node_modules', '@electron', 'asar', 'bin', 'asar.mjs'));
// 基线九项 unpack glob（construction-log §⑧：juscite/vendor/@napi-rs/@openai/
// better-sqlite3/bindings/file-uri-to-path/jszip/pdf-parse 全外置）。
// P11-W52 A1036：追加 node-pty——PTY 原生 ConPTY 原件（prebuild 的 windows
// conpty .node/ABI 匹配件）必须真盘外置，asar 内不可 dlopen。
const UNPACK_GLOB = '{juscite,vendor,out/renderer/dsh/docs,node_modules/@napi-rs,node_modules/@openai,node_modules/better-sqlite3,node_modules/bindings,node_modules/file-uri-to-path,node_modules/jszip,node_modules/pdf-parse,node_modules/node-pty}';
const BASELINE_ASAR_BYTES = 171_467_122; // docs/internal/VERIFICATION.md r2 正本口径（同量级参照，非门禁）

function sh(file, args) {
  execFileSync(file, args, { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });
}

/** robocopy 镜像同步（exit <8 视为成功，口径同 packaging/scripts/robocopy-step.ps1）。 */
function mirror(src, dst) {
  let code = 0;
  try {
    sh('robocopy.exe', [src, dst, '/MIR', '/COPY:DAT', '/DCOPY:DAT', '/R:2', '/W:2', '/NFL', '/NDL', '/NP']);
  } catch (e) {
    code = e.status ?? 99;
  }
  if (code >= 8) throw new Error(`robocopy /MIR ${src} -> ${dst} failed: exit ${code}`);
}

function listFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(root);
  return out;
}

const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

// 0. 前置：dist 在位、asar CLI 在位
if (!existsSync(join(DIST, 'cli', 'serve-entry.js'))) throw new Error('runtime/dist missing - run tsc first');
if (!existsSync(ASAR_CLI)) throw new Error(`asar CLI not found at ${ASAR_CLI}`);

// 1. runtime/dist -> asar-src/juscite/dist（镜像：删旧补新，防陈旧文件混入 asar）
mirror(DIST, SRC_DIST);
const packagedRuntime = join(ASAR_SRC, 'juscite');
mirror(p('runtime', 'node_modules', 'decimal.js'), join(packagedRuntime, 'node_modules', 'decimal.js'));
for (const name of ['@earendil-works/pi-codemode', 'quickjs-wasi']) {
  mirror(p('runtime', 'node_modules', name), join(packagedRuntime, 'node_modules', name));
}
mirror(p('packaging', 'assets-src', 'vendor', 'script-sandbox'), join(ASAR_SRC, 'vendor', 'script-sandbox'));
execFileSync(process.execPath, [p('runtime', 'scripts', 'apply-pi-sdk-patches.mjs'), '--package-root', packagedRuntime],
  { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });

// 1b. #122 步2（验收①）：自家插件池+DSH shim 随包——asar-src 增两树。
// UNPACK_GLOB 已含 'juscite'：重打自动解出真盘文件（stage() 的 fs 递归拷贝与
// junction 只对真盘文件有意义；asar 内路径不可 fs 读）。清单解析链=serve-entry
// 包内缺省探测（打包态候选 juscite/plugins/dsh-engine/plugins.json 即此处）；
// dsh-shims 落 juscite/ 命中 dshShimsRoot()（host.ts）打包态上三级候选。
const stageSandbox = process.env.JUSCITE_BUILD_SANDBOX === '1'
  ? (await import('../../plugins/dsh-engine/workspace/upstream/transport-core/native/build.mjs')).buildSandbox()
  : null;
const pluginStage = join(ASAR_SRC, 'juscite', 'plugins', 'dsh-engine');
const editorSource = p('plugins', 'dsh-engine', 'docs', 'client', 'vendor');
const editorPath = 'out/renderer/dsh/docs';
const plugins = await stagePlugins({ pluginsRoot: p('plugins', 'dsh-engine'), outDir: pluginStage, stageSandbox, rendererDocs: join(ASAR_SRC, editorPath) });
verifyPluginDependencies(pluginStage);
console.log('[stage-plugins]', JSON.stringify(plugins));
mirror(p('runtime', 'dsh-shims'), join(ASAR_SRC, 'juscite', 'dsh-shims'));
mirror(p('runtime', 'dsh-shims'), join(pluginStage, 'node_modules'));

// #191（P0）：壳主进程生产依赖入 asar 顶层 node_modules（tsc 直出 CJS 不打包依赖；
// 顶层裸 require 缺失即 boot 模态崩）。含 .node 原生包经 buildUnpackGlob() 去重并入 unpack glob。
const shellDeps = await stageShellDeps();
const unpackGlob = buildUnpackGlob(UNPACK_GLOB, shellDeps.natives);
console.log(`[stage-shell-deps] faces=${shellDeps.faces.join(',')} closure=${shellDeps.staged.join(',')} natives=${shellDeps.natives.join(',') || 'none'} removed=${shellDeps.removed.join(',') || 'none'}`);

// 2. 重打 asar（独立 lite 暂存名：不动历史 new-app.asar——它可能被索引器锁住，
//    且作为首轮重打产物有留档价值；清自身旧产物防 unpacked 残留混入）
rmSync(OUT_ASAR, { force: true });
rmSync(OUT_UNPACKED, { recursive: true, force: true });
sh(process.execPath, [ASAR_CLI, 'pack', ASAR_SRC, OUT_ASAR, '--unpack-dir', unpackGlob]);
verifyAsarShellDeps(OUT_ASAR, shellDeps.staged, shellDeps.natives);
verifyPluginStage(pluginStage, join(OUT_UNPACKED, 'juscite', 'plugins', 'dsh-engine'));
verifyEditorAssets(editorSource, join(OUT_UNPACKED, editorPath));

// 3. app-dir 原位刷新（asar 单文件 copy + unpacked 镜像）
const BASELINE_EFFECTIVE = (() => {
  const f = p('packaging', 'out', 'repack-baseline.json');
  if (existsSync(f)) {
    const j = JSON.parse(readFileSync(f, 'utf8'));
    if (typeof j.baselineAsarBytes === 'number' && Number.isFinite(j.baselineAsarBytes) && j.baselineAsarBytes > 0) {
      return { bytes: j.baselineAsarBytes, source: '（override: repack-baseline.json）' };
    }
    console.warn(`[repack-lite] repack-baseline.json 存在但 baselineAsarBytes 非正数——用缺省常数 ${BASELINE_ASAR_BYTES}`);
  }
  return { bytes: BASELINE_ASAR_BYTES, source: '' };
})();
const asarBytes = statSync(OUT_ASAR).size;
const drift = ((asarBytes - BASELINE_EFFECTIVE.bytes) / BASELINE_EFFECTIVE.bytes) * 100;
if (Math.abs(drift) > 15) throw new Error(`asar size out of band: ${asarBytes} vs baseline ${BASELINE_EFFECTIVE.bytes} (${drift.toFixed(2)}%)`);

copyFileSync(OUT_ASAR, APP_ASAR);
mirror(OUT_UNPACKED, APP_UNPACKED);
verifyAsarShellDeps(APP_ASAR, shellDeps.staged, shellDeps.natives);
verifyPluginStage(pluginStage, join(APP_UNPACKED, 'juscite', 'plugins', 'dsh-engine'));
verifyPluginEntrypoints(join(APP_UNPACKED, 'juscite', 'plugins', 'dsh-engine'));
verifyEditorAssets(editorSource, join(APP_UNPACKED, editorPath));

// 4. 后验对账
const srcFiles = listFiles(OUT_UNPACKED);
const appFiles = listFiles(APP_UNPACKED);
if (srcFiles.length !== appFiles.length) {
  throw new Error(`unpacked count mismatch: packed=${srcFiles.length} app-dir=${appFiles.length}`);
}
let checked = 0;
for (const f of listFiles(DIST)) {
  const rel = relative(DIST, f);
  const counter = join(APP_UNPACKED, 'juscite', 'dist', rel);
  if (!existsSync(counter) || sha(f) !== sha(counter)) {
    throw new Error(`dist byte mismatch after sync: ${rel}`);
  }
  checked += 1;
}
const h = createHash('sha256').update(readFileSync(APP_ASAR)).digest('hex');
writeFileSync(p('packaging', 'out', 'repack-lite-last.json'), JSON.stringify({ asarBytes, sha256: h, unpackedFiles: srcFiles.length, distFilesChecked: checked, at: new Date().toISOString() }, null, 2));
console.log(`REPACK-LITE-OK app.asar=${asarBytes}B (drift ${drift.toFixed(+2)}%) sha256=${h} unpacked=${srcFiles.length} dist-byte-equal=${checked}`);
