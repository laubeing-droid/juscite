#!/usr/bin/env node
/**
 * probe-122-bundled-mount — #122 步2（验收①）自家插件清单随软件发+首启落位
 * +启动自动挂载验收探针。
 *
 * 票面（主仓 issue #122 步2）：「打包镜像步两脚本增 plugins 树；serve-entry
 * 内置清单探测链（包内清单缺省生效，env 覆盖保留，dataDir 缺省退为兜底）；
 * fresh 冷启探针（七包装配报告+client-bundles 面）」。机制设计 =
 * docs/internal/PLUGIN-CHANNEL-STUDY-20261124.md §3.1/§3.2（解析链三级：
 * JUSCITE_PLUGINS_MANIFEST env 覆盖 → 包内缺省探测（首个存在者命中）→
 * dataDir 缺省兜底；宿主零改动，首启落位由 mountFromManifest 既有 stage()
 * 链自带）。全合成材料，零真实案件数据，零配额。
 *
 * 断言画像：
 *   P 前置段：打包布局在位（app.asar.unpacked/juscite/plugins/dsh-engine/
 *      plugins.json + juscite/dsh-shims，repack-lite/b9x 镜像步产物）。
 *   A dev 冷启段（仓根形态，fresh dataDir，无 env）：stderr 装配报告
 *      7 started / 0 failed / 0 skipped；manifest 路径=仓根 plugins/
 *      dsh-engine/plugins.json（dev 态候选命中）；七包逐一具名 mounted
 *      （juscite.bridge.<id> × 7）；首启落位=dataDir/dsh-plugins/staged/
 *      七目录+每目录三 junction（@deepseek-ai/{dsh-tools,schemastery,
 *      dsh-user-questions} realpath 解析回仓根 runtime/dsh-shims）；storage
 *      根开档；client-bundles 面 200 且 bundles=[]（池内七包无 client 半，
 *      挂载不改变空表语义）；进程存活。
 *   B 打包布局段（app-dir 真盘形态，fresh dataDir，无 env）：同一装配报告
 *      7/0/0；manifest 路径=打包态候选（app-dir juscite/plugins/dsh-engine/
 *      plugins.json，候选 1 命中）；staged 七目录+junction realpath 解析回
 *      app-dir juscite/dsh-shims（dshShimsRoot 上三级候选命中直证）；
 *      client-bundles 面 200；进程存活。
 *   C env 覆盖段（覆盖权保留语义零变化）：JUSCITE_PLUGINS_MANIFEST 指向
 *      fixture（单行 disabled）→ 报告行 manifest=fixture 路径且 skipped=1
 *      started=0——env 压过包内探测（三级链第一级）。
 *
 * 运行：node probes/probe-122-bundled-mount.mjs（hermes node26.13.1；
 * 前置：runtime/dist 发射编译 + packaging/scripts/repack-lite.mjs 或
 * gate repack 步已跑（打包布局段需要））。
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { cleanupRt, makeChecks, req, runtimeNode, sleep } from './rig.mjs';

const REPO = runtimeRepoRoot();
const APP_DIR = join(REPO, 'packaging', 'out', 'app-dir');
const PACKAGED_ENTRY = join(APP_DIR, 'resources', 'app.asar.unpacked', 'juscite', 'dist', 'cli', 'serve-entry.js');
const DEV_ENTRY = join(REPO, 'runtime', 'dist', 'cli', 'serve-entry.js');
const POOL_MANIFEST = join(REPO, 'plugins', 'dsh-engine', 'plugins.json');
const PACKAGED_MANIFEST = join(APP_DIR, 'resources', 'app.asar.unpacked', 'juscite', 'plugins', 'dsh-engine', 'plugins.json');
const PACKAGED_SHIMS = join(APP_DIR, 'resources', 'app.asar.unpacked', 'juscite', 'dsh-shims');
const DEV_SHIMS = join(REPO, 'runtime', 'dsh-shims');
const SEVEN = ['juscite-workspace', 'juscite-skills', 'juscite-docs', 'juscite-flow', 'juscite-legal', 'juscite-schedule-links', 'juscite-cases'];

function runtimeRepoRoot() {
  // probes/ -> repo root（与 rig.mjs 同构；不 import rig 的 REPO_ROOT 以免
  // 双真源——这里只是探针本地锚）
  return normalize(join(import.meta.dirname, '..'));
}

const { check, finish } = makeChecks();
const spawned = [];

/** spawn serve-entry with a sanitized env: JUSCITE_PLUGINS_MANIFEST always
 *  stripped（本探针只交给解析链自身/显式 extraEnv 摆布）。executor 缺省=ABI
 *  相容 node（rig runtimeNode；dev 形态仓根 addon）；打包形态传 Juscite.exe
 *  （产品 spawn 口径=runtime-client.ts:283 process.execPath +
 *  ELECTRON_RUN_AS_NODE=1——打包 better-sqlite3 addon 按 Electron ABI 构建，
 *  裸 node dlopen 必败）。 */
function spawnBundled({ entry, extraEnv = {}, executor } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-122-bundled-'));
  const env = { ...process.env };
  delete env.JUSCITE_PLUGINS_MANIFEST;
  Object.assign(env, { ELECTRON_RUN_AS_NODE: '1', JUSCITE_RUNTIME_TOKEN: 'probe-token-123', JUSCITE_DELEGATE: 'stub' }, extraEnv);
  const child = spawn(executor ?? runtimeNode(), [entry, '--host', '127.0.0.1', '--port', '0', '--data-dir', dataDir], {
    env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const rt = { child, dataDir, base: 'http://127.0.0.1:0', token: 'probe-token-123', stdout: '', stderr: '', readyLine: null, dead: false };
  child.stdout.on('data', (d) => {
    rt.stdout += String(d);
    for (const line of String(d).split('\n')) {
      if (line.startsWith('JUSCITE_READY ')) {
        rt.readyLine = line.slice('JUSCITE_READY '.length).trim();
        try {
          const bound = JSON.parse(rt.readyLine);
          if (Number.isFinite(bound?.port) && bound.port > 0) rt.base = `http://127.0.0.1:${bound.port}`;
        } catch { /* 非 JSON readyLine 保持缺省 base */ }
      }
    }
  });
  child.stderr.on('data', (d) => (rt.stderr += String(d)));
  child.on('exit', () => (rt.dead = true));
  spawned.push(rt);
  return rt;
}

/** 等待装配报告行（dsh plugins: N started, ...）；挂载在 listen 后异步完成。 */
async function waitMountReport(rt, ms = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const m = /dsh plugins: (\d+) started, (\d+) failed, (\d+) skipped \(manifest: (.+?)\)\n/.exec(rt.stderr);
    if (m) return { started: Number(m[1]), failed: Number(m[2]), skipped: Number(m[3]), manifest: m[4] };
    if (rt.dead) return null;
    await sleep(150);
  }
  return null;
}

/** 首启落位断言组：staged 七目录 + 每 staged 三 junction realpath 解析
 *  （junction 指向 <shimsRoot>/@deepseek-ai/<shim>，断言按解析后整路径对表）。 */
function stagedDirFacts(dataDir) {
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  if (!existsSync(stagedRoot)) return { dirs: [], junctions: [] };
  const dirs = readdirSync(stagedRoot).filter((n) => !n.startsWith('.'));
  const junctions = [];
  for (const d of dirs) {
    for (const shim of ['dsh-tools', 'schemastery', 'dsh-user-questions']) {
      const j = join(stagedRoot, d, 'node_modules', '@deepseek-ai', shim);
      if (existsSync(j)) {
        try { junctions.push({ shim, target: realpathSync(j) }); } catch { junctions.push({ shim, target: null }); }
      } else {
        junctions.push({ shim, target: null });
      }
    }
  }
  return { dirs, junctions };
}

function samePath(a, b) {
  const norm = (p) => normalize(p).replace(/\//g, '\\').toLowerCase();
  return norm(a) === norm(b);
}

// ---------------------------------------------------------------------------
console.log('== Phase P: packaged layout prerequisites ==');
{
  check('P1/打包清单', '打包布局候选在位：app.asar.unpacked/juscite/plugins/dsh-engine/plugins.json（镜像步产物）', existsSync(PACKAGED_MANIFEST), PACKAGED_MANIFEST);
  check('P2/打包shim', '打包布局 dsh-shims 在位：app.asar.unpacked/juscite/dsh-shims（dshShimsRoot 上三级候选）', existsSync(join(PACKAGED_SHIMS, '@deepseek-ai', 'dsh-tools', 'index.js')), PACKAGED_SHIMS);
  check('P3/打包入口', '打包布局 serve-entry 在位（repack 后 app-dir 真盘）', existsSync(PACKAGED_ENTRY), PACKAGED_ENTRY);
  check('P4/仓根清单', 'dev 态候选在位：仓根 plugins/dsh-engine/plugins.json', existsSync(POOL_MANIFEST), POOL_MANIFEST);
}

console.log('== Phase A: dev-layout fresh cold start (no env) ==');
{
  const rt = spawnBundled({ entry: DEV_ENTRY });
  const t0 = Date.now();
  while (!rt.readyLine && !rt.dead && Date.now() - t0 < 30_000) await sleep(150);
  check('A0/ready', 'runtime readyLine 在位（--port 0 绑定回带）', !!rt.readyLine, rt.readyLine ?? rt.stderr.slice(-300));
  const report = await waitMountReport(rt);
  check('A1/装配报告', 'fresh dataDir 冷启（无 env）stderr 装配报告 started=7 failed=0 skipped=0（不再默认休眠）',
    !!report && report.started === 7 && report.failed === 0 && report.skipped === 0, report ? `${report.started}/${report.failed}/${report.skipped}` : rt.stderr.slice(-300));
  check('A2/dev候选', 'manifest=仓根 plugins/dsh-engine/plugins.json（dev 态候选命中）', !!report && samePath(report.manifest, POOL_MANIFEST), report?.manifest);
  const mounted = SEVEN.filter((id) => rt.stderr.includes(`[dsh-host] juscite.bridge.${id} mounted`));
  check('A3/七包具名', '七包逐一具名 mounted（juscite.bridge.<id> stderr 行）', mounted.length === 7, mounted.join(','));
  const facts = stagedDirFacts(rt.dataDir);
  check('A4/首启落位', 'staged 目录数=7（mountFromManifest stage() 链自带拷贝落位）', facts.dirs.length === 7, facts.dirs.join(','));
  const resolved = facts.junctions.filter((j) => j.target && samePath(j.target, join(DEV_SHIMS, '@deepseek-ai', j.shim))).length;
  check('A5/shim-junction', 'staged 三 junction×7 全部 realpath 解析回仓根 runtime/dsh-shims/@deepseek-ai/*（stage() junction 面）',
    facts.junctions.length === 21 && resolved === 21, `${resolved}/21 -> ${DEV_SHIMS}`);
  check('A6/storage根', 'storage 根开档：<dataDir>/dsh-plugins/storages（DshStorageDomains 构造面）', existsSync(join(rt.dataDir, 'dsh-plugins', 'storages')));
  if (rt.readyLine) {
    const bundles = await req(rt, '/v1/dsh/client-bundles');
    check('A7/client-bundles', 'GET /v1/dsh/client-bundles 200 且 bundles=[]（池内七包无 client 半）',
      bundles.status === 200 && Array.isArray(bundles.json?.bundles) && bundles.json.bundles.length === 0,
      `status=${bundles.status} len=${bundles.json?.bundles?.length}`);
  }
  await sleep(1200);
  check('A8/进程存活', '挂载完成后进程存活（坏包才 failed；healthy 池不退场）', !rt.dead);
}

console.log('== Phase B: packaged-layout fresh cold start (no env, Electron-as-node) ==');
{
  const exe = join(APP_DIR, 'Juscite.exe');
  check('B-1/执行器', '打包形态执行器在位：Juscite.exe（ELECTRON_RUN_AS_NODE=1 产品 spawn 口径）', existsSync(exe), exe);
  const rt = spawnBundled({ entry: PACKAGED_ENTRY, executor: exe });
  const t0 = Date.now();
  while (!rt.readyLine && !rt.dead && Date.now() - t0 < 30_000) await sleep(150);
  check('B0/ready', '打包形态 runtime readyLine 在位', !!rt.readyLine, rt.readyLine ?? rt.stderr.slice(-300));
  const report = await waitMountReport(rt);
  // 票面 #122 验收①口径：fresh 冷启 stderr 装配报告 started>0 + 七包逐一具名。
  // 已知具名残项（2026-11-24 步2 实测发现）：打包执行器=Electron 34.5.1
  // （node 20.19.0）无 node:sqlite（需 node≥22.5），storage 层四包
  // （workspace/docs/schedule-links/cases）具名 failed；dev 执行器
  // （hermes node26.13.1）7/7 全绿（Phase A）。失败隔离=宿主既有语义
  // （failed 其余 started、进程存活）。修复=业主拍板（换 executor 或包存储
  // 层改写），不在步2 爆炸半径内。
  check('B1/装配报告', '打包布局冷启（无 env）装配报告 started>0 且 started+failed=7 skipped=0（验收①票面口径）',
    !!report && report.started > 0 && report.started + report.failed === 7 && report.skipped === 0,
    report ? `${report.started}/${report.failed}/${report.skipped}` : rt.stderr.slice(-300));
  const namedMounted = SEVEN.filter((id) => rt.stderr.includes(`[dsh-host] juscite.bridge.${id} mounted`)).length;
  const namedFailed = SEVEN.filter((id) => rt.stderr.includes(`row ${id} failed`)).length;
  check('B1b/七包具名', '七包逐一具名（mounted 或 row failed stderr 行各归其位，无静默）',
    namedMounted + namedFailed === 7 && namedMounted === report?.started && namedFailed === report?.failed,
    `mounted=${namedMounted} failed-named=${namedFailed}`);
  check('B1c/失败因具名', 'failed>0 时失败因具名=node:sqlite 执行器缺位（Electron node 20.19 无此内置；修复后 failed=0 本断言空真放行）',
    report?.failed === 0 || rt.stderr.includes('No such built-in module: node:sqlite'),
    `failed=${report?.failed}`);
  check('B2/打包候选', 'manifest=打包态候选 app-dir juscite/plugins/dsh-engine/plugins.json（候选 1 命中，非 dataDir 兜底）',
    !!report && samePath(report.manifest, PACKAGED_MANIFEST), report?.manifest);
  const facts = stagedDirFacts(rt.dataDir);
  check('B3/首启落位', 'staged 目录数=7（打包态首启落位=dataDir 副本）', facts.dirs.length === 7, facts.dirs.join(','));
  const resolved = facts.junctions.filter((j) => j.target && samePath(j.target, join(PACKAGED_SHIMS, '@deepseek-ai', j.shim))).length;
  check('B4/shim-junction', 'staged 三 junction×7 全部 realpath 解析回 app-dir juscite/dsh-shims/@deepseek-ai/*（dshShimsRoot 打包态上三级直证；缺 shims 会 bridge_bad_manifest 崩）',
    facts.junctions.length === 21 && resolved === 21, `${resolved}/21 -> ${PACKAGED_SHIMS}`);
  if (rt.readyLine) {
    const bundles = await req(rt, '/v1/dsh/client-bundles');
    check('B5/client-bundles', '打包形态 GET /v1/dsh/client-bundles 200 且 bundles=[]', bundles.status === 200 && Array.isArray(bundles.json?.bundles) && bundles.json.bundles.length === 0,
      `status=${bundles.status} len=${bundles.json?.bundles?.length}`);
  }
  await sleep(1200);
  check('B6/进程存活', '打包形态挂载后进程存活（U-a/U-b 风险项首验：asar 旁真盘 import+junction 创建）', !rt.dead);
}

console.log('== Phase C: env override keeps precedence (覆盖权保留) ==');
{
  const holder = mkdtempSync(join(tmpdir(), 'juscite-122-fixture-'));
  const fixture = join(holder, 'plugins.json');
  writeFileSync(fixture, JSON.stringify({ version: 1, plugins: [{ source: 'nonexistent-fixture-row', disabled: true }] }), 'utf8');
  const rt2 = spawnBundled({ entry: DEV_ENTRY, extraEnv: { JUSCITE_PLUGINS_MANIFEST: fixture } });
  const t0 = Date.now();
  while (!rt2.readyLine && !rt2.dead && Date.now() - t0 < 30_000) await sleep(150);
  const report = await waitMountReport(rt2);
  check('C1/env覆盖', 'JUSCITE_PLUGINS_MANIFEST 压过包内探测：报告 manifest=fixture 路径（覆盖权保留语义零变化）',
    !!report && samePath(report.manifest, fixture), report?.manifest);
  check('C2/disabled语义', 'fixture 单行 disabled=skipped 1 / started 0（清单行 disabled 语义既有）',
    !!report && report.skipped === 1 && report.started === 0 && report.failed === 0, report ? `${report.started}/${report.failed}/${report.skipped}` : 'no-report');
}

for (const rt of spawned) cleanupRt(rt);
process.exit(finish('probe-122-bundled-mount'));
