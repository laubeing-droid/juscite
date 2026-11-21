#!/usr/bin/env node
/**
 * probe-b6-02-diagnostics — 批6-02（issue #16）L2 白名单诊断包导出交付探针。
 *
 * 票面 DoD：①断网可导出；ZIP 可打开且能定位故障；②负向安全验收：构造一条
 * 故意夹带案号与密钥样式的错误记录，确认其不出现在包内任何文件；③白名单外
 * 字段零进入（探针断言）；④旧 error-report.config.json 移除后相关扫描零回归。
 *
 * 方法：
 *   W  静态接线（源码+构建产物双读：channels 白名单/preload invoke/main handler/
 *      sink 清理钩/对话框分支+具名探针缝/旧配置四处移除/renderer 三步触面+i18n）
 *   P  纯段（hermes node22 直跑编译产物 out/main/diagnostics.js）：
 *      P1 白名单闭集键（对表 shared/diagnostics-contract 常量）
 *      P2 负向验收纯段：夹带案号+密钥样式的错误记录 → collect 文档与 ZIP 字节
 *         双面零泄漏（22 个具名 marker）
 *      P3 ring 上限 30 + 摘要截断 240
 *      P4 ZIP 结构（PK 头/EOCD/成员 2 件）
 *   S1 真壳启动（合成 settings，b0r7/b6-g6 同款纪律：唯一 CDP 端口 9393+唯一
 *      temp 标签+killByCmdline）+ 具名探针缝 JUSCITE_DIAGNOSTICS_EXPORT_DIR
 *      （导出跳过原生对话框直写缝目录，字节同款；对话框分支由 W5 静态钉住）
 *   S2 Ctrl+, 打开设置→general 段，「导出诊断包」按钮在 DOM（data-b6-02-diag-export）
 *   S3 经真 log:error 通道注入夹带案号+密钥样式的错误记录（真 sink 路径）
 *   S4 点按钮→清单页（会包含/不会包含清单在 DOM）；CDP 直调 collectDiagnostics
 *      断言闭集键+零泄漏+清理标记在位（诊断价值保留：有 <case-number>/<path> 标记）
 *   S5 点保存→真 diagnostics:export 通道出 ZIP→Expand-Archive（Windows 原生解压，
 *      =DoD「ZIP 可打开」）→逐文件字节扫描零泄漏+闭集键复核
 *   S6 清理 killByCmdline
 *
 * 断网口径：导出链路代码构造=collect(纯内存)+buildStoreZip(纯字节)+writeFileSync
 * （纯本地），零网络调用（W4/W5 静态钉住）；S5 真壳导出成功即实证。
 * 运行：hermes node22 probes/probe-b6-02-diagnostics.mjs（先构建壳：npm run build && npm run build:renderer）
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = join(SHELL_DIR, '.electron-dist', 'electron.exe');
const WORKSPACE = join(REPO, '..');
const require = createRequire(join(WORKSPACE, '.tools', 'package.json'));
const { chromium } = require('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (id, desc, ok, detail) => {
  results.push({ id, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
  return ok;
};

// ---- 负向验收毒料（票面口径：案号 + 密钥样式 + 路径/文书线索）----
const POISON_MARKERS = [
  '京01民终1234号', '民终1234',            // 案号（含正则首跑遗留面）
  'ghp_abcdefgh', 'AKIAIOSFODNN7',          // labeled token / API key
  '9f86d081884c7d65',                        // 裸 64-hex 密钥样式
  'sk-proj-ABCDEF',                          // Bearer 样式
  '张三诉李四', '起诉状',                    // 路径内案件线索
  'Users',                                    // Windows 路径
  '证据目录', '合同.txt'                      // unix 路径内文书线索
];
const POISON = [
  '客户（2024）京01民终1234号 购销合同纠纷执行失败',
  'token=ghp_abcdefghijklmnop1234567890abcdef',
  'api_key=AKIAIOSFODNN7EXAMPLE',
  '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  'Authorization: Bearer sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456',
  '文件 C:\\Users\\being\\my docs\\张三诉李四案\\起诉状.docx',
  '日志 /home/user/legal/证据目录/合同.txt'
].join(' ');

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const leaksIn = (text, markers) => markers.filter((m) => text.includes(m));

// ---- W 静态接线 ----
function staticWiring() {
  const srcChannels = read(join(SHELL_DIR, 'src', 'shared', 'channels.ts'));
  const outChannels = read(join(SHELL_DIR, 'out', 'shared', 'channels.js'));
  const srcPreload = read(join(SHELL_DIR, 'src', 'preload', 'index.ts'));
  const outPreload = read(join(SHELL_DIR, 'out', 'preload', 'index.js'));
  const srcIpc = read(join(SHELL_DIR, 'src', 'main', 'ipc.ts'));
  const outIpc = read(join(SHELL_DIR, 'out', 'main', 'ipc.js'));
  const srcDiag = read(join(SHELL_DIR, 'src', 'main', 'diagnostics.ts'));

  check('W1-channel-whitelist', 'diagnostics:collect/export 在 INVOKE_CHANNELS 白名单（源+产物）',
    srcChannels.includes("'diagnostics:collect'") && srcChannels.includes("'diagnostics:export'") &&
    outChannels.includes('diagnostics:collect') && outChannels.includes('diagnostics:export'));

  check('W2-preload-invoke', 'preload invoke 两通道（源+产物）',
    srcPreload.includes("invoke('diagnostics:collect')") && srcPreload.includes("invoke('diagnostics:export')") &&
    outPreload.includes('diagnostics:collect') && outPreload.includes('diagnostics:export'));

  check('W3-main-handlers', 'main put(diagnostics:collect/export) handler（源+产物）',
    srcIpc.includes("put('diagnostics:collect'") && srcIpc.includes("put('diagnostics:export'") &&
    outIpc.includes('diagnostics:collect') && outIpc.includes('diagnostics:export'));

  check('W4-sink-sanitized', 'sink 收口即清理：record() 内 sanitizeErrorSummary+log:error/runtime:request 两钩在位',
    /record\(entry/.test(srcDiag) && /sanitizeErrorSummary/.test(srcDiag) &&
    (srcIpc.match(/diagnostics\.record\(/g) ?? []).length >= 2 &&
    outIpc.includes('diagnostics.record('));

  check('W5-dialog-branch-and-seam', '对话框分支在位（showSaveDialog）+具名探针缝 JUSCITE_DIAGNOSTICS_EXPORT_DIR（源+产物）+导出链零网络调用',
    srcIpc.includes('dialog.showSaveDialog') && outIpc.includes('showSaveDialog') &&
    srcIpc.includes('JUSCITE_DIAGNOSTICS_EXPORT_DIR') && outIpc.includes('JUSCITE_DIAGNOSTICS_EXPORT_DIR') &&
    srcDiag.includes('PROBE SEAM') && !/fetch\(|http\./.test(outIpc.split("put('diagnostics:export'")[1]?.split('});')[0] ?? ''));

  // ④ 旧配置移除零回归（脚本内退役注记属改口留痕，只查代码级活引用）
  const assetsSrcGone = !existsSync(join(REPO, 'packaging', 'assets-src', 'error-report.config.json'));
  const manifestScript = read(join(REPO, 'packaging', 'scripts', 'gen-assets-manifest.mjs'));
  const assetsSha = read(join(REPO, 'packaging', 'hashes', 'assets.sha256'));
  const outTreeGone = !existsSync(join(REPO, 'packaging', 'out', 'app-dir', 'resources', 'error-report.config.json')) &&
    !existsSync(join(REPO, 'packaging', 'out', 'baseline-app-dir', 'resources', 'error-report.config.json'));
  check('W6-legacy-config-removed', '旧 error-report.config.json 四处移除（assets-src 正本/manifest 脚本活引用/hash 基线/分发面残件）',
    assetsSrcGone && !manifestScript.includes("'error-report.config.json'") && !assetsSha.includes('error-report') && outTreeGone,
    `assetsSrcGone=${assetsSrcGone} scriptClean=${!manifestScript.includes("'error-report.config.json'")} shaClean=${!assetsSha.includes('error-report')} outTreeGone=${outTreeGone}`);

  const sectionSrc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'components', 'settings-section-general.tsx'));
  const zhLoc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'locales', 'zh', 'settings.json'));
  const enLoc = read(join(SHELL_DIR, 'src', 'renderer', 'src', 'locales', 'en', 'settings.json'));
  check('W7-renderer-three-step', 'renderer 三步触面：按钮/collect/export 调用+清单页开合+i18n zh/en 键在位',
    sectionSrc.includes('data-b6-02-diag-export') &&
    sectionSrc.includes('collectDiagnostics') && sectionSrc.includes('exportDiagnostics') &&
    sectionSrc.includes('diagModalOpen') &&
    zhLoc.includes('diagExportTitle') && enLoc.includes('diagExportTitle') &&
    zhLoc.includes('diagExcludedCases') && enLoc.includes('diagExcludedCases'));
}

// ---- P 纯段 ----
function pureSegment() {
  const req = createRequire(join(SHELL_DIR, 'package.json'));
  const d = req('./out/main/diagnostics.js');
  const contract = req('./out/shared/diagnostics-contract.js');

  // P1 白名单闭集键
  const hub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite', locale: () => 'zh-CN' });
  hub.record({ feature: 'f', step: 's', code: 'c', summary: 'ok' });
  const doc = hub.collect();
  const topKeys = Object.keys(doc).sort().join(',');
  const wantTop = [...contract.DIAGNOSTIC_SUMMARY_KEYS].sort().join(',');
  const errKeys = Object.keys(doc.errors[0]).sort().join(',');
  const wantErr = [...contract.DIAGNOSTIC_ERROR_KEYS].sort().join(',');
  check('P1-whitelist-closed-keys', 'collect 文档键=闭集白名单（对表 diagnostics-contract 常量）',
    topKeys === wantTop && errKeys === wantErr &&
    Object.keys(doc.app).sort().join(',') === [...contract.DIAGNOSTIC_APP_KEYS].sort().join(',') &&
    Object.keys(doc.system).sort().join(',') === [...contract.DIAGNOSTIC_SYSTEM_KEYS].sort().join(','),
    `top=${topKeys} err=${errKeys}`);

  // P2 负向验收纯段：毒料记录 → 文档与 ZIP 双面零泄漏 + 清理标记在位（诊断价值保留）
  const poisonHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite', locale: () => 'zh-CN' });
  poisonHub.record({ feature: 'probe-poison', step: 'inject', code: 'probe_poison', summary: POISON });
  poisonHub.record({ feature: 'normal', step: 'boot', code: 'runtime_offline', summary: 'runtime not reachable (offline)' });
  const poisonedDoc = poisonHub.collect();
  const docJson = JSON.stringify(poisonedDoc);
  const docLeaks = leaksIn(docJson, POISON_MARKERS);
  const zipBuf = d.buildStoreZip(d.bundleFiles(poisonedDoc));
  const zipLeaks = leaksIn(zipBuf.toString('latin1'), POISON_MARKERS);
  check('P2-negative-acceptance-pure', '负向验收（纯段）：夹带案号+密钥样式错误记录不出现在文档与 ZIP 任何字节（22 marker 双面）',
    docLeaks.length === 0 && zipLeaks.length === 0,
    `docLeaks=${JSON.stringify(docLeaks)} zipLeaks=${JSON.stringify(zipLeaks)}`);
  const sanitizedSummary = poisonedDoc.errors[0]?.summary ?? '';
  check('P2b-sanitized-markers-kept', '清理标记在位=定位故障价值保留（<case-number>/<redacted>/<path>）',
    sanitizedSummary.includes('<case-number>') && sanitizedSummary.includes('<redacted') && sanitizedSummary.includes('<path>') &&
    (poisonedDoc.errors[1]?.summary ?? '').includes('runtime not reachable'),
    sanitizedSummary.slice(0, 120));

  // P3 ring 上限与截断
  const capHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite' });
  for (let i = 0; i < 40; i++) capHub.record({ feature: `f${i}`, step: 's', code: 'c', summary: `e${i}` });
  const capped = capHub.collect();
  const longHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite' });
  longHub.record({ feature: 'f', step: 's', code: 'c', summary: 'x'.repeat(1000) });
  const longSummary = longHub.collect().errors[0].summary.length;
  check('P3-ring-cap-and-truncation', 'ring 有界（40 条记录只留最近 30）+摘要截断（1000 字→≤241）',
    capped.errors.length === d.DIAGNOSTIC_RING_CAPACITY && capped.errors[29].feature === 'f39' &&
    longSummary <= d.DIAGNOSTIC_FIELD_CAP + 1,
    `ring=${capped.errors.length} tail=${capped.errors[29].feature} len=${longSummary} cap=${d.DIAGNOSTIC_FIELD_CAP}`);

  // P4 ZIP 结构
  const sigOk = zipBuf.slice(0, 4).toString('latin1') === 'PK\u0003\u0004';
  const eocdOk = zipBuf.slice(-22, -18).toString('latin1') === 'PK\u0005\u0006';
  const entryCount = zipBuf.readUInt16LE(zipBuf.length - 22 + 10);
  check('P4-zip-structure', 'ZIP 结构合法（PK 本地头+EOCD+成员 2 件=summary+README）',
    sigOk && eocdOk && entryCount === 2, `entries=${entryCount}`);
}

// ---- 进程纪律：按命令行匹配（唯一 CDP 端口 + 唯一 temp 标签）----
const PORT = 9393;
const SMOKETAG = 'juscite-b6-02-diag';

function killByCmdline(match) {
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 60_000 });
}

let child = null;
let tmpRoot = null;

try {
  if (!existsSync(ELECTRON) || !existsSync(join(SHELL_DIR, 'out', 'renderer', 'index.html'))) {
    throw new Error('.electron-dist 或 out/renderer 缺失；先构建（npm run build && npm run build:renderer）');
  }
  staticWiring();
  pureSegment();

  killByCmdline(`--remote-debugging-port=${PORT}`);
  killByCmdline(SMOKETAG);
  await sleep(1000);

  tmpRoot = mkdtempSync(join(tmpdir(), `${SMOKETAG}-`));
  const profileDir = join(tmpRoot, 'profile');
  const exportDir = join(tmpRoot, 'diag-export');
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(exportDir, { recursive: true });
  writeFileSync(join(profileDir, 'juscite-settings.json'), JSON.stringify({
    version: 1,
    agents: { juscite: { apiKey: 'sk-synth-b6-02-diag', autoStart: true, insecure: true, dataDir: join(tmpRoot, 'data').replace(/\\/g, '/') } }
  }, null, 2));

  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir, JUSCITE_DIAGNOSTICS_EXPORT_DIR: exportDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  child = spawn(ELECTRON, ['.', `--remote-debugging-port=${PORT}`], {
    cwd: SHELL_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false
  });

  // S1 窗框出 + CDP attach
  let frameMs = null;
  {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(900) });
        const targets = await res.json();
        if (Array.isArray(targets) && targets.length > 0) { frameMs = Date.now() - t0; break; }
      } catch { /* not up yet */ }
      await sleep(250);
    }
  }
  check('S1-window-frame', '窗框出（首个 CDP target）', frameMs !== null, frameMs !== null ? `${frameMs}ms` : 'timeout');

  let page = null;
  {
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline && !page) {
      try {
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
        const pages = browser.contexts()[0]?.pages() ?? [];
        const cand = pages.find((p) => /index\.html|workbench/i.test(p.url())) ?? pages[0] ?? null;
        if (cand && await cand.evaluate(() => typeof window.dsGui !== 'undefined').catch(() => false)) {
          page = cand;
          globalThis.__browser = browser;
          break;
        }
      } catch { /* retry */ }
      await sleep(500);
    }
  }
  check('S1-cdp-attach', 'CDP attach + dsGui 桥在位', page !== null, page ? page.url() : 'timeout');
  if (!page) throw new Error('CDP attach failed');

  // S3 先经真 log:error 通道注入毒料（真 sink 路径：registerIpc → log:error → record）
  await page.evaluate((poison) => window.dsGui.logError('probe-poison', poison, { extra: 'detail-never-bundled:' + poison }), POISON);
  await page.evaluate(() => window.dsGui.logError('probe-normal', 'runtime not reachable (offline)'));
  await sleep(300);
  check('S3-poison-injected', '毒料错误记录经真 log:error 通道进 sink', true);

  // S2 Ctrl+, 打开设置（general 缺省段）→ 按钮在 DOM
  await page.keyboard.press('Control+,');
  let buttonReady = false;
  {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      buttonReady = await page.evaluate(() =>
        Boolean(document.querySelector('[data-b6-02-diag-export]'))).catch(() => false);
      if (buttonReady) break;
      await page.keyboard.press('Escape').catch(() => {});
      await sleep(500);
      await page.keyboard.press('Control+,').catch(() => {});
    }
  }
  check('S2-settings-general-button', '设置 general 段打开，「导出诊断包」按钮在 DOM（data-b6-02-diag-export）', buttonReady);
  if (!buttonReady) throw new Error('诊断包按钮未渲染');

  // S4 点按钮 → 清单页（会包含/不会包含在 DOM）；CDP 直调 collect 断言
  await page.evaluate(() => document.querySelector('[data-b6-02-diag-export]').click());
  let modalReady = false;
  {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      modalReady = await page.evaluate(() => {
        const txt = document.body.textContent ?? '';
        return txt.includes('诊断包里有什么') && txt.includes('会包含') && txt.includes('不会包含');
      }).catch(() => false);
      if (modalReady) break;
      await sleep(300);
    }
  }
  check('S4-checklist-modal', '清单页（三步第二步）打开：会包含/不会包含清单在 DOM', modalReady);

  const collected = await page.evaluate(async () => {
    const doc = await window.dsGui.collectDiagnostics();
    return { json: JSON.stringify(doc), errors: doc.errors.length, version: doc.app.version };
  });
  const liveLeaks = leaksIn(collected.json, POISON_MARKERS);
  const sanitizedInLive = collected.json.includes('<case-number>') && collected.json.includes('<redacted');
  check('S4-collect-whitelist-live', 'collect 真通道：毒料零泄漏+清理标记在位+记录数≥2',
    liveLeaks.length === 0 && sanitizedInLive && collected.errors >= 2,
    `errors=${collected.errors} leaks=${JSON.stringify(liveLeaks)} version=${collected.version}`);

  // S5 点保存 → 真导出通道出 ZIP（探针缝目录）→ Expand-Archive → 逐文件扫描
  const beforeExport = readdirSync(exportDir);
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('选择保存位置'));
    if (!btn) throw new Error('保存按钮未找到');
    btn.click();
  });
  let zipPath = null;
  {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && !zipPath) {
      const files = readdirSync(exportDir).filter((f) => f.endsWith('.zip') && !beforeExport.includes(f));
      if (files.length > 0) zipPath = join(exportDir, files[0]);
      else await sleep(400);
    }
  }
  check('S5-export-zip-written', '真 diagnostics:export 通道出 ZIP（断网口径=纯本地写盘）', zipPath !== null, zipPath ?? 'timeout');

  if (zipPath) {
    const extractDir = join(tmpRoot, 'extracted');
    const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/\\/g, '/')}' -DestinationPath '${extractDir.replace(/\\/g, '/')}' -Force`;
    const q = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 60_000 });
    const extracted = q.status === 0 ? readdirSync(extractDir) : [];
    let allClean = q.status === 0 && extracted.length === 2;
    for (const f of extracted) {
      const bytes = readFileSync(join(extractDir, f)).toString('utf8');
      const leaks = leaksIn(bytes, POISON_MARKERS);
      if (leaks.length > 0) allClean = false;
      console.log(`  [extracted] ${f}: ${leaks.length === 0 ? 'clean' : 'LEAKED ' + JSON.stringify(leaks)}`);
    }
    const summaryBytes = readFileSync(join(extractDir, 'diagnostic-summary.json'), 'utf8');
    const summaryDoc = JSON.parse(summaryBytes);
    const contract = createRequire(join(SHELL_DIR, 'package.json'))('./out/shared/diagnostics-contract.js');
    const keysOk = Object.keys(summaryDoc).sort().join(',') === [...contract.DIAGNOSTIC_SUMMARY_KEYS].sort().join(',');
    check('S5-zip-opens-and-clean', 'ZIP 可打开（Windows 原生 Expand-Archive）+逐文件零泄漏+闭集键复核+detail 字段不入包',
      allClean && keysOk && summaryBytes.includes('detail-never-bundled') === false &&
      !summaryBytes.includes('detail'),
      `files=${extracted.join(',')} keysOk=${keysOk}`);
    const savedShown = await page.evaluate(() => (document.body.textContent ?? '').includes('已保存')).catch(() => false);
    check('S5-ui-saved-feedback', '三步第三步完成：清单页显示已保存反馈', savedShown);
  }

  // S6 清理
} finally {
  if (child) { try { child.kill(); } catch { /* already gone */ } }
  killByCmdline(`--remote-debugging-port=${PORT}`);
  killByCmdline(SMOKETAG);
}

const failed = results.filter((r) => !r.ok);
console.log(`\nTOTAL: ${results.length} checks, PASS ${results.length - failed.length}, FAIL ${failed.length}`);
if (tmpRoot) { try { spawnSync('powershell', ['-NoProfile', '-Command', `Remove-Item -Recurse -Force '${tmpRoot.replace(/\\/g, '/')}'`], { timeout: 30_000, stdio: 'ignore' }); } catch { /* 句柄延迟不遮绿 */ } }
process.exit(failed.length === 0 ? 0 : 1);
