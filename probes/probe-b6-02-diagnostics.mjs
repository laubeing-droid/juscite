#!/usr/bin/env node
/**
 * probe-b6-02-diagnostics — 批6-02（issue #16）+ 批9-02（issue #92）L2 白名单
 * 诊断包导出交付探针。
 *
 * 票面 DoD（#16 基线）：①断网可导出；ZIP 可打开且能定位故障；②负向安全验收：
 * 构造一条故意夹带案号与密钥样式的错误记录，确认其不出现在包内任何文件；③白
 * 名单外字段零进入（探针断言）；④旧 error-report.config.json 移除后相关扫描零回归。
 * 票面 DoD（#92 升级）：⑤摘要固定化——ring 内 summary=固定模板
 *   「<功能名> 在 <失败步骤> 失败（<错误码>）」，原始报错文本零进入；
 *   负向矩阵升级姓名/文书片段档（夹带案号/客户姓名/文书片段/密钥逐项零入包）；
 * ⑥预览=保存同源——清单页渲染包内实际条目，ZIP 内 diagnostic-summary.json 与
 *   预览出自同一次 collect（buildDiagnosticExport 同源断言+真壳 DOM↔ZIP 逐条比对）；
 * ⑦旧 ring 原始文本条目迁移清除口径具名（ring 纯内存态，不跨进程存活，新版本
 *   只产固定模板条目，天然清除零迁移面）。
 *
 * 方法：
 *   W  静态接线（源码+构建产物双读：channels 白名单/preload invoke/main handler/
 *      sink 清理钩/对话框分支+具名探针缝/旧配置四处移除/renderer 三步触面+i18n/
 *      W8 #92 固定模板+同源+清除口径静态钉）
 *   P  纯段（hermes node22 直跑编译产物 out/main/diagnostics.js）：
 *      P1 白名单闭集键（对表 shared/diagnostics-contract 常量）
 *      P2 负向验收纯段：夹带案号+密钥+客户姓名+文书片段的错误记录（旧调用方
 *         形状仍带 summary 形参，新 record 有意忽略）→ collect 文档与 ZIP 字节
 *         双面零泄漏（14 个具名 marker）
 *      P2b 固定模板断言：summary==模板全文+feature/step/code 原值在位（定位不回退）
 *      P3 ring 上限 30 + 摘要截断 240
 *      P4 ZIP 结构（PK 头/EOCD/成员 2 件）
 *      P5 预览=保存同源（纯段）：buildDiagnosticExport 一次 collect，ZIP 字节内
 *         diagnostic-summary.json 与返回 summary 逐字节同源
 *      P6 旧 ring 条目迁移清除：空 ring 起步+任意输入形态产出的 summary 全为固
 *         定模板+结构化字段夹带案号样式经 sanitize 后模板成立且原始案号零泄漏
 *   S1 真壳启动（合成 settings，b0r7/b6-g6 同款纪律：唯一 CDP 端口 9393+唯一
 *      temp 标签+killByCmdline）+ 具名探针缝 JUSCITE_DIAGNOSTICS_EXPORT_DIR
 *      （导出跳过原生对话框直写缝目录，字节同款；对话框分支由 W5 静态钉住）
 *   S2 Ctrl+, 打开设置→general 段，「导出诊断包」按钮在 DOM（data-b6-02-diag-export）
 *   S3 经真 log:error 通道注入夹带案号+密钥+姓名+文书片段的错误记录（真 sink 路径）
 *   S4 点按钮→清单页（会包含/不会包含清单在 DOM）；CDP 直调 collectDiagnostics
 *      断言闭集键+零泄漏+固定模板在位；包内实际条目逐条渲染在 DOM（data-diag-entry）
 *   S5 点保存→真 diagnostics:export 通道出 ZIP→Expand-Archive（Windows 原生解压，
 *      =DoD「ZIP 可打开」）→逐文件字节扫描零泄漏+闭集键复核+保存后 DOM 条目
 *      ↔ZIP diagnostic-summary.json 同源逐条比对
 *   S6 清理 killByCmdline
 *
 * 断网口径：导出链路代码构造=collect(纯内存)+buildStoreZip(纯字节)+writeFileSync
 * （纯本地），零网络调用（W4/W5 静态钉住）；S5 真壳导出成功即实证。
 * 运行：hermes node22 probes/probe-b6-02-diagnostics.mjs（先构建壳：npm run build && npm run build:renderer）
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHELL_DIR = join(REPO, 'shell-source');
const ELECTRON = process.platform === 'win32'
  ? join(SHELL_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
  : [process.env.JUSCITE_ELECTRON_BIN, join(SHELL_DIR, 'node_modules', 'electron', 'dist', 'electron'), join(homedir(), '.cache', 'electron-45-linux', 'electron')].find((p) => p && existsSync(p)) ?? join(SHELL_DIR, 'node_modules', 'electron', 'dist', 'electron');
const WORKSPACE = join(REPO, '..');
const loadPlaywright = () => {
  const nodeRoot = join(dirname(dirname(process.execPath)), 'lib', 'node_modules');
  for (const base of [join(WORKSPACE, '.tools', 'package.json'), join(nodeRoot, 'playwright', 'package.json'), join(SHELL_DIR, 'package.json')]) {
    if (!existsSync(base)) continue;
    for (const pkg of ['playwright-core', 'playwright']) { try { return createRequire(base)(pkg); } catch {} }
  }
  return createRequire(import.meta.url)('playwright');
};
const { chromium } = loadPlaywright();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (id, desc, ok, detail) => {
  results.push({ id, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${desc}${detail !== undefined ? ` :: ${detail}` : ''}`);
  return ok;
};

// ---- 负向验收毒料（票面口径 #16+#92：案号/密钥/客户姓名/文书片段逐项夹带）----
const POISON_MARKERS = [
  '京01民终1234号', '民终1234',            // 案号（含正则首跑遗留面）
  'ghp_abcdefgh', 'AKIAIOSFODNN7',          // labeled token / API key
  '9f86d081884c7d65',                        // 裸 64-hex 密钥样式
  'sk-proj-ABCDEF',                          // Bearer 样式
  '张三诉李四', '王小红',                    // 客户姓名（路径内 + 纯文本档 #92）
  '起诉状',                                  // 文书线索（路径内）
  '本院经审理查明', '借条载明',              // 文书片段纯文本档（#92）
  'Users',                                    // Windows 路径
  '证据目录', '合同.txt'                      // unix 路径内文书线索
];
const POISON = [
  '客户（2024）京01民终1234号 购销合同纠纷执行失败',
  'token=ghp_abcdefghijklmnop1234567890abcdef',
  'api_key=AKIAIOSFODNN7EXAMPLE',
  '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  'Authorization: Bearer sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456',
  '文件 C:\\Users\\zhangsan\\my docs\\张三诉李四案\\起诉状.docx',
  '日志 /home/user/legal/证据目录/合同.txt',
  '当事人王小红 借条载明还款期限。本院经审理查明：原告与被告签订合同'
].join(' ');

const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
const leaksIn = (text, markers) => markers.filter((m) => text.includes(m));

// ---- W 静态接线 ----
function staticWiring() {
  const srcChannels = read(join(SHELL_DIR, 'src', 'shared', 'channels.ts'));
  const outChannels = read(join(SHELL_DIR, 'out', 'shared', 'channels.js'));
  const srcPreload = read(join(SHELL_DIR, 'src', 'preload', 'index.ts'));
  const outPreload = read(join(SHELL_DIR, 'out', 'preload', 'index.js'));
  const readIpc = (dir, ext) => [read(join(dir, 'ipc' + ext)), ...(existsSync(join(dir, 'ipc')) ? readdirSync(join(dir, 'ipc')).filter((f) => f.endsWith(ext)).sort().map((f) => read(join(dir, 'ipc', f))) : [])].join('\n');
  const srcIpc = readIpc(join(SHELL_DIR, 'src', 'main'), '.ts');
  const outIpc = readIpc(join(SHELL_DIR, 'out', 'main'), '.js');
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

  // #92 静态钉：固定模板+同源导出+迁移清除口径+README 固定说明+清单页条目渲染
  const outDiag = read(join(SHELL_DIR, 'out', 'main', 'diagnostics.js'));
  const templateInSrc = srcDiag.includes('在 ${step} 失败（${code}）');
  const noRawSummaryParam = !/record\(entry:\s*\{[^}]*summary/.test(srcDiag);
  const sameSourceSrc = srcDiag.includes('buildDiagnosticExport') && outDiag.includes('buildDiagnosticExport');
  const sameSourceIpc = srcIpc.includes('buildDiagnosticExport(ctx.diagnostics') &&
    outIpc.includes('buildDiagnosticExport') &&
    srcIpc.includes('return { ok: true, path: targetPath, summary }');
  const upgradeNote = srcDiag.includes('BATCH 9-02 UPGRADE PATH') && srcDiag.includes('in-memory only');
  const readmeFixed = srcDiag.includes('固定格式错误说明') && srcDiag.includes('不携带任何原始报错文本');
  const entriesRendered = sectionSrc.includes('data-diag-entry') && sectionSrc.includes('setDiagSummary(result.summary)');
  const i92Loc = zhLoc.includes('diagEntriesTitle') && enLoc.includes('diagEntriesTitle') &&
    zhLoc.includes('不携带原始报错文本') && enLoc.includes('never carry raw error text');
  check('W8-i92-template-samesource-static', '#92 静态钉：record 固定模板（summary 无原始文本形参）+buildDiagnosticExport 同源（源+产物+handler 返回 summary）+升级清除口径头注+README 固定说明+清单页条目渲染（data-diag-entry+保存后同源刷新）+i18n 新键',
    templateInSrc && noRawSummaryParam && sameSourceSrc && sameSourceIpc && upgradeNote && readmeFixed && entriesRendered && i92Loc,
    `template=${templateInSrc} noRawParam=${noRawSummaryParam} sameSrc=${sameSourceSrc && sameSourceIpc} note=${upgradeNote} readme=${readmeFixed} dom=${entriesRendered} loc=${i92Loc}`);
}

// ---- P 纯段 ----
function pureSegment() {
  const req = createRequire(join(SHELL_DIR, 'package.json'));
  const d = req('./out/main/diagnostics.js');
  const contract = req('./out/shared/diagnostics-contract.js');

  // P1 白名单闭集键
  const hub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite', locale: () => 'zh-CN' });
  hub.record({ feature: 'f', step: 's', code: 'c' });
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

  // P2 负向验收纯段（#92 + 46c816ef 白名单收口）：夹带案号/密钥/客户姓名/文书片段的
  // 错误记录（旧调用方形状仍带 summary 形参，新 record 有意忽略）→ 双面零泄漏（14 marker）；
  // 同时验证 (a) 白名单内 feature/step/code 保留精确固定模板，(b) 白名单外毒化标签坍缩为 unknown。
  const poisonHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite', locale: () => 'zh-CN' });
  poisonHub.record({ feature: 'probe-poison', step: 'inject', code: 'probe_poison', summary: POISON });
  poisonHub.record({ feature: 'runtime', step: 'runtime-request', code: 'runtime_offline', summary: POISON });
  const poisonedDoc = poisonHub.collect();
  const docJson = JSON.stringify(poisonedDoc);
  const docLeaks = leaksIn(docJson, POISON_MARKERS);
  const zipBuf = d.buildStoreZip(d.bundleFiles(poisonedDoc));
  const zipLeaks = leaksIn(zipBuf.toString('latin1'), POISON_MARKERS);
  check('P2-negative-acceptance-pure', '负向验收（纯段，#92 矩阵）：夹带案号/密钥/客户姓名/文书片段的错误记录不出现在文档与 ZIP 任何字节（14 marker 双面；旧调用方 summary 形参被有意忽略）',
    docLeaks.length === 0 && zipLeaks.length === 0,
    `docLeaks=${JSON.stringify(docLeaks)} zipLeaks=${JSON.stringify(zipLeaks)}`);
  const collapsedSummary = poisonedDoc.errors[0]?.summary ?? '';
  const allowlistedSummary = poisonedDoc.errors[1]?.summary ?? '';
  check('P2b-i92-fixed-template', '#92 固定模板+白名单收口：白名单外毒化标签坍缩 unknown；白名单内 feature/step/code 保留精确模板「feature 在 step 失败（code）」+原始报错文本零携带',
    collapsedSummary === 'unknown 在 unknown 失败（unknown）' &&
    poisonedDoc.errors[0]?.feature === 'unknown' && poisonedDoc.errors[0]?.step === 'unknown' && poisonedDoc.errors[0]?.code === 'unknown' &&
    allowlistedSummary === 'runtime 在 runtime-request 失败（runtime_offline）' &&
    poisonedDoc.errors[1]?.feature === 'runtime' && poisonedDoc.errors[1]?.step === 'runtime-request' && poisonedDoc.errors[1]?.code === 'runtime_offline' &&
    !collapsedSummary.includes('购销合同') && !allowlistedSummary.includes('购销合同'),
    `collapsed=${collapsedSummary} | allowlisted=${allowlistedSummary}`);

  // P3 ring 上限 30 + 5s 窗口去重 + 截断（46c816ef 白名单+去重口径：推进时钟跨过 5s 窗口验证真淘汰）
  const SAFE_FEATS = ['runtime', 'renderer', 'approval', 'user-input', 'interrupt', 'notification', 'create-thread', 'send-message', 'gui-update'];
  const SAFE_STPS = ['post-thread-turn', 'runtime-request', 'renderer-error'];
  const SAFE_CDS = ['runtime_request_failed', 'runtime_offline', 'unknown'];
  let tick = Date.UTC(2026, 0, 1);
  const capHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite', now: () => new Date(tick += 6_000) });
  for (let i = 0; i < 40; i++) {
    capHub.record({ feature: SAFE_FEATS[i % SAFE_FEATS.length], step: SAFE_STPS[i % SAFE_STPS.length], code: SAFE_CDS[i % SAFE_CDS.length] });
  }
  const capped = capHub.collect();
  const dedupHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite', now: () => new Date(Date.UTC(2026, 0, 1)) });
  dedupHub.record({ feature: 'runtime', step: 'runtime-request', code: 'runtime_offline' });
  dedupHub.record({ feature: 'runtime', step: 'runtime-request', code: 'runtime_offline' });
  const dedupCount = dedupHub.collect().errors[0]?.occurrenceCount ?? 0;
  const longHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite' });
  longHub.record({ feature: 'x'.repeat(1000), step: 's', code: 'c' });
  const longFeature = longHub.collect().errors[0]?.feature ?? '';
  const sanitizedLongLen = d.sanitizeErrorSummary('x'.repeat(1000)).length;
  check('P3-ring-cap-and-field-cap', 'ring 有界（40 条跨窗记录只留最近 30）+5s 窗口去重计数+白名单外超长字段坍缩 unknown+sanitizer 截断 ≤240',
    capped.errors.length === d.DIAGNOSTIC_RING_CAPACITY &&
    capped.errors[29]?.feature === SAFE_FEATS[39 % SAFE_FEATS.length] &&
    dedupCount === 2 && longFeature === 'unknown' && sanitizedLongLen <= d.DIAGNOSTIC_FIELD_CAP + 1,
    `ring=${capped.errors.length} tail=${capped.errors[29]?.feature} dedup=${dedupCount} longFeature=${longFeature} sanitizedLen=${sanitizedLongLen}`);

  // P4 ZIP 结构
  const sigOk = zipBuf.slice(0, 4).toString('latin1') === 'PK\u0003\u0004';
  const eocdOk = zipBuf.slice(-22, -18).toString('latin1') === 'PK\u0005\u0006';
  const entryCount = zipBuf.readUInt16LE(zipBuf.length - 22 + 10);
  check('P4-zip-structure', 'ZIP 结构合法（PK 本地头+EOCD+成员 2 件=summary+README）',
    sigOk && eocdOk && entryCount === 2, `entries=${entryCount}`);

  // P5 预览=保存同源（#92 纯段）：buildDiagnosticExport 一次 collect，ZIP 内
  // diagnostic-summary.json 与返回 summary 逐字节同源。
  const exported = d.buildDiagnosticExport(poisonHub);
  const summaryBytesInZip = Buffer.from(JSON.stringify(exported.summary, null, 2), 'utf8');
  const zipHasSummary = exported.zip.includes(summaryBytesInZip);
  const fileNameShape = /^juscite-diagnostics-\d{8}-\d{6}\.zip$/.test(exported.fileName);
  check('P5-preview-same-source-pure', '#92 预览=保存同源（纯段）：buildDiagnosticExport 返回的 summary 与 ZIP 内 diagnostic-summary.json 字节级同一份（一次 collect）+文件名形状',
    zipHasSummary && fileNameShape && exported.summary.errors.length === 2,
    `zipHasSummary=${zipHasSummary} fileName=${exported.fileName}`);

  // P6 旧 ring 原始文本条目迁移清除（#92）：空 ring 起步；任意输入形态产出的
  // summary 全为固定模板；结构化字段夹带案号样式经 sanitize 后模板成立且原始
  // 案号零泄漏（升级口径具名=ring 纯内存态不跨进程，新版本只产模板条目）。
  const freshHub = new d.DiagnosticsHub({ getAppVersion: () => '9.9.9-probe', productName: 'juscite' });
  const freshEmpty = freshHub.collect().errors.length === 0;
  freshHub.record({ feature: 'runtime', step: 'POST （2024）京01民终1234号/api', code: '（2025）最高法民申12号' });
  freshHub.record({ feature: '', step: '', code: '' });
  const cleared = freshHub.collect();
  const allTemplate = cleared.errors.every((e) => e.summary.includes(' 在 ') && e.summary.includes(' 失败（') && e.summary.endsWith('）'));
  const clearedDocJson = JSON.stringify(cleared);
  const clearedLeaks = leaksIn(clearedDocJson, ['京01民终1234号', '最高法民申12号']);
  const fallbackOk = cleared.errors.some((e) => e.feature === 'unknown' && e.summary === 'unknown 在 unknown 失败（unknown）');
  check('P6-legacy-ring-cleared', '#92 旧 ring 原始文本条目迁移清除：空 ring 起步+全条目固定模板+结构化字段夹带案号经 sanitize（原始案号零泄漏）+空字段 fallback',
    freshEmpty && allTemplate && clearedLeaks.length === 0 && fallbackOk,
    `freshEmpty=${freshEmpty} allTemplate=${allTemplate} leaks=${JSON.stringify(clearedLeaks)} fallback=${fallbackOk}`);
}

// ---- 进程纪律：按命令行匹配（唯一 CDP 端口 + 唯一 temp 标签）----
const PORT = 9393;
const SMOKETAG = 'juscite-b6-02-diag';

function killByCmdline(match) {
  if (process.platform === 'win32') {
    const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${match}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    spawnSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore', timeout: 60_000 });
  } else {
    spawnSync('pkill', ['-9', '-f', match], { stdio: 'ignore', timeout: 10_000 });
  }
}

let child = null;
let tmpRoot = null;

try {
  if (!existsSync(ELECTRON) || !existsSync(join(SHELL_DIR, 'out', 'renderer', 'index.html'))) {
    throw new Error('electron/dist（node_modules 供体）或 out/renderer 缺失；先构建（npm run build && npm run build:renderer）');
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
    legalConsent: { version: '2026-12-06.1', acceptedAt: '2026-12-06T00:00:00.000Z', kind: 'accepted' },
    agents: { juscite: { apiKey: 'sk-synth-b6-02-diag', autoStart: true, insecure: true, dataDir: join(tmpRoot, 'data').replace(/\\/g, '/') } }
  }, null, 2));

  const env = { ...process.env, JUSCITE_USER_DATA_DIR: profileDir, JUSCITE_DIAGNOSTICS_EXPORT_DIR: exportDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const t0 = Date.now();
  const electronArgs = ['.', `--remote-debugging-port=${PORT}`, ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : [])];
  child = spawn(ELECTRON, electronArgs, {
    cwd: SHELL_DIR, env, stdio: ['ignore', 'ignore', 'ignore'] /* 子进程输出无人消费：Electron 45 启动日志会写满 64KB 管道缓冲冻结 boot（背压），丢弃即可 */, windowsHide: false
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

  // S3 经真 log:error 通道注入两条独立记录：白名单外毒料（坍缩 unknown）+ 白名单内 renderer
  await page.evaluate((poison) => window.dsGui.logError('probe-poison', poison, { extra: 'detail-never-bundled:' + poison }), POISON);
  await page.evaluate(() => window.dsGui.logError('renderer', 'runtime not reachable (offline)'));
  await sleep(300);
  check('S3-poison-injected', '毒料与白名单错误记录经真 log:error 通道进 sink', true);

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
  const templateInLive = collected.json.includes('unknown 在 renderer-error 失败（unknown）') &&
    collected.json.includes('renderer 在 renderer-error 失败（unknown）');
  check('S4-collect-whitelist-live', 'collect 真通道：毒料零泄漏+固定模板在位（白名单外坍缩 unknown + 白名单内 renderer）+记录数≥2',
    liveLeaks.length === 0 && templateInLive && collected.errors >= 2,
    `errors=${collected.errors} leaks=${JSON.stringify(liveLeaks)} template=${templateInLive} version=${collected.version}`);

  // #92：清单页渲染包内实际条目（data-diag-entry）且与 collect 数据一致
  let domEntries = null;
  {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      domEntries = await page.evaluate(() => {
        const items = [...document.querySelectorAll('[data-diag-entry]')];
        return items.map((li) => (li.textContent ?? '').trim());
      }).catch(() => null);
      if (Array.isArray(domEntries) && domEntries.length >= 2) break;
      await sleep(300);
    }
  }
  const docForDom = await page.evaluate(async () => await window.dsGui.collectDiagnostics());
  const expectedEntries = docForDom.errors.map((e) => `${e.ts}${e.summary}`);
  const domMatchesCollect = Array.isArray(domEntries) &&
    domEntries.length === expectedEntries.length &&
    expectedEntries.every((want, i) => (domEntries[i] ?? '').includes(want));
  check('S4b-checklist-entries-rendered', '#92 清单页渲染包内实际条目（data-diag-entry 全文=ts+固定说明）且与 collect 逐条一致',
    domMatchesCollect,
    `dom=${domEntries ? domEntries.length : 'null'} collect=${expectedEntries.length} match=${domMatchesCollect}`);

  // S5 点保存 → 真导出通道出 ZIP（探针缝目录）→ 解压 → 逐文件扫描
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
    mkdirSync(extractDir, { recursive: true });
    const q = process.platform === 'win32'
      ? spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipPath.replace(/'/g, "''")}', '${extractDir.replace(/'/g, "''")}')`], { encoding: 'utf8', timeout: 60_000 })
      : spawnSync('python3', ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zipPath, extractDir], { encoding: 'utf8', timeout: 60_000 });
    const extracted = q.status === 0 ? readdirSync(extractDir) : [];
    let allClean = q.status === 0 && extracted.length === 2;
    for (const f of extracted) {
      const bytes = readFileSync(join(extractDir, f)).toString('utf8');
      const leaks = leaksIn(bytes, POISON_MARKERS);
      if (leaks.length > 0) allClean = false;
      console.log(`  [extracted] ${f}: ${leaks.length === 0 ? 'clean' : 'LEAKED ' + JSON.stringify(leaks)}`);
    }
    const summaryPath = join(extractDir, 'diagnostic-summary.json');
    const summaryBytes = existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8') : '';
    const summaryDoc = summaryBytes ? JSON.parse(summaryBytes) : null;
    const contract = createRequire(join(SHELL_DIR, 'package.json'))('./out/shared/diagnostics-contract.js');
    const keysOk = Boolean(summaryDoc) && Object.keys(summaryDoc).sort().join(',') === [...contract.DIAGNOSTIC_SUMMARY_KEYS].sort().join(',');
    check('S5-zip-opens-and-clean', 'ZIP 可打开（原生解压）+逐文件零泄漏+闭集键复核+detail 字段不入包',
      allClean && keysOk && summaryBytes.includes('detail-never-bundled') === false &&
      !summaryBytes.includes('detail'),
      `status=${q.status} files=${extracted.join(',')} keysOk=${keysOk}${q.status !== 0 ? ' err=' + String(q.stderr).slice(0, 160) : ''}`);
    const savedShown = await page.evaluate(() => (document.body.textContent ?? '').includes('已保存')).catch(() => false);
    check('S5-ui-saved-feedback', '三步第三步完成：清单页显示已保存反馈', savedShown);

    // #92 预览=保存同源（真通道）：保存成功后清单页由导出返回的同一份 summary
    // 刷新——DOM 条目与解压出的 diagnostic-summary.json 逐条一致（所见即所得）。
    const savedDoc = JSON.parse(summaryBytes);
    await sleep(600);
    const savedDomEntries = await page.evaluate(() =>
      [...document.querySelectorAll('[data-diag-entry]')].map((li) => (li.textContent ?? '').trim())
    ).catch(() => null);
    const savedExpected = savedDoc.errors.map((e) => `${e.ts}${e.summary}`);
    const sameSourceOk = Array.isArray(savedDomEntries) &&
      savedDomEntries.length === savedExpected.length &&
      savedExpected.every((want, i) => (savedDomEntries[i] ?? '').includes(want));
    check('S5-preview-same-source', '#92 预览=保存同源（真通道）：保存后 DOM 条目 == ZIP diagnostic-summary.json 逐条（ts+固定说明全文）',
      sameSourceOk,
      `dom=${Array.isArray(savedDomEntries) ? savedDomEntries.length : 'null'} zip=${savedExpected.length} match=${sameSourceOk}`);
  }

  // S6 清理
} finally {
  if (child) { try { child.kill(); } catch { /* already gone */ } }
  killByCmdline(`--remote-debugging-port=${PORT}`);
  killByCmdline(SMOKETAG);
}

const failed = results.filter((r) => !r.ok);
console.log(`\nTOTAL: ${results.length} checks, PASS ${results.length - failed.length}, FAIL ${failed.length}`);
if (tmpRoot) {
  try {
    if (process.platform === 'win32') spawnSync('powershell', ['-NoProfile', '-Command', `Remove-Item -Recurse -Force '${tmpRoot.replace(/\\/g, '/')}'`], { timeout: 30_000, stdio: 'ignore' });
    else rmSync(tmpRoot, { recursive: true, force: true });
  } catch { /* 句柄延迟不遮绿 */ }
}
process.exit(failed.length === 0 ? 0 : 1);
