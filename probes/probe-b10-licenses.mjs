#!/usr/bin/env node
/**
 * probe-b10-licenses — B10 许可审计回归守卫（ROADMAP.md:28 B10 行「依赖 CVE + node_modules 许可证审计 +
 * 字体 OFL/vendor 声明核对」的固化断言，语义=审计状态仍在位；审计证据/方法/处置见
 * docs/license-audit-0.3.0.md + docs/dependency-audit-0.3.0.md，原始证据 probes/repromats/b10-licenses/）。
 *
 * 三族断言（工单⑤口径）：
 *   A 关键依赖许可证白名单（live 复扫）：
 *      A1 扫描器 tools/license-scan.mjs 在位可加载（逐包 license 字段/文件遍历 + OR/AND 表达式求值）
 *      A2 runtime 自有树全量复扫：包数 ≥100 且白名单外/缺声明 = 0
 *      A3 关键依赖具名 license 不回退（Pi 单核三包=MIT、MCP sdk/better-sqlite3=MIT、typescript=Apache-2.0、
 *         zod=MIT、zod-to-json-schema=ISC；@opencode-ai/sdk 随 #165 S4R 清退=负向断言零在位）
 *      A4 分发树解包面（app.asar.unpacked/juscite/node_modules）problems=0 + pdfjs-dist=Apache-2.0，核对 OfficeCLI 退役与历史声明
 *      A5 分发树 asar 内合并面 problems=0（壳 out/ 只读直读，零改动）
 *      A6 .tools 构建链 + site-packages（office-runtime Python）problems=0
 *      A7 白名单负例 sanity：GPL/AGPL/LGPL 单独出现必拒；jszip 双许可取 MIT 支必过（copyleft 混入即红）
 *   B 字体 OFL/vendor 声明在位：
 *      B1 office-fonts 四件在位（两枚 Noto 字体 + OFL.txt + fonts.json）
 *      B2 fonts.json 声明哈希 == 盘上实算（双枚复算）
 *      B3 OFL.txt 为 SIL OPEN FONT LICENSE Version 1.1 全文
 *      B4 pdfjs-dist LICENSE 在位且为 Apache-2.0（字体随包分发的项目级声明）
 *      B5 Electron/Chromium vendor 声明双件在位（app-dir 顶）
 *      B6 嵌入式 Python LICENSE.txt（PSF）+ Tcl/Tk license.terms 在位
 *      B7 旧 EXE 退役断言（#165 S4R）：交付树无 opencode.exe=清退达成；历史批遗留仅在
 *         SHA-256==packaging/hashes 历史基线时容忍（历史分发记录就地保全）
 *   C audit 报告与证据在位：
 *      C1 docs/license-audit-0.3.0.md + docs/dependency-audit-0.3.0.md 存在
 *      C2 dependency-audit 具名标记在档（runtime 0 漏洞、minimatch GHSA-g3hv-75wg-m249、
 *         分发树 critical GHSA-jqcg-44mw-7w3h/proxy-addr、audit 快照口径说明）
 *      C3 license-audit 具名标记在档（SIL OFL 1.1、NotoSerifSC、fonts.json、Electron/Chromium 声明、opencode 缺口 L-2）
 *      C4 repromats/b10-licenses 证据七件在位
 *      C5-C8 audit JSON 数值不漂移：runtime total=0 / repack total=0 / .tools {moderate:6,high:0,critical:0}
 *         且含 minimatch / 分发树快照 {total:15, critical:1, high:11, moderate:3}
 *      C9 license-inventory.json 七面 problemCount 全 0
 *
 * 口径：纯文件面机检，零端口零网络零模型额度；与 cwd 无关（import.meta.url 锚定）；
 *      对 packaging/out 只读。全绿 exit 0；破线 exit 1 逐条列明。
 * 用法：node probes/probe-b10-licenses.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const probesDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(probesDir);
const workspaceRoot = dirname(repoRoot);
const shippedRoot = resolve(repoRoot, 'packaging', 'out', 'app-dir', 'resources', 'app.asar.unpacked');
const resourcesDir = resolve(repoRoot, 'packaging', 'out', 'app-dir', 'resources');
const evidenceDir = resolve(repoRoot, 'probes', 'repromats', 'b10-licenses');

const sha256 = p => createHash('sha256').update(readFileSync(p)).digest('hex');
const results = [];
function check(id, name, fn) {
  try {
    const detail = fn();
    results.push({ id, name, ok: true, detail: detail === undefined ? '' : String(detail) });
  } catch (e) {
    results.push({ id, name, ok: false, detail: e && e.message ? e.message : String(e) });
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); return cond; }

// ---------- A 关键依赖许可证白名单 ----------

const scanner = await import(pathToFileURL(resolve(repoRoot, 'tools', 'license-scan.mjs')).href);

check('A1', 'tools/license-scan.mjs 在位可加载', () => {
  assert(typeof scanner.scanNodeModules === 'function' && typeof scanner.scanAsar === 'function'
    && typeof scanner.scanSitePackages === 'function' && typeof scanner.evalLicense === 'function',
  'license-scan 导出面不完整');
  return 'exports OK';
});

check('A2', 'runtime 自有树全量复扫全绿', () => {
  const s = scanner.scanNodeModules(resolve(repoRoot, 'runtime', 'node_modules'));
  assert(s.exists, 'runtime/node_modules 不存在');
  assert(s.packages.length >= 100, `包数异常：${s.packages.length} < 100`);
  assert(s.problems.length === 0, `白名单外/缺声明：${JSON.stringify(s.problems)}`);
  return `${s.packages.length} packages, 0 problems`;
});

check('A3', '关键依赖具名 license 不回退（#165 S4R：SDK 清退负向断言+Pi 单核在位）', () => {
  const s = scanner.scanNodeModules(resolve(repoRoot, 'runtime', 'node_modules'));
  const byName = new Map(s.packages.map(p => [p.name, p]));
  // #165 S4R：旧内核 SDK 随全仓清退出树——零在位（防回装）
  assert(!byName.has('@opencode-ai/sdk'), '@opencode-ai/sdk 仍在 runtime 树（清退后不允许回装）');
  const expect = [
    ['@earendil-works/pi-agent-core', 'MIT'],
    ['@earendil-works/pi-ai', 'MIT'],
    ['@earendil-works/pi-schema', 'MIT'],
    ['@modelcontextprotocol/sdk', 'MIT'],
    ['better-sqlite3', 'MIT'],
    ['typescript', 'Apache-2.0'],
    ['zod', 'MIT'],
    ['zod-to-json-schema', 'ISC'],
  ];
  for (const [name, lic] of expect) {
    const p = byName.get(name);
    assert(p, `${name} 不在 runtime 树`);
    assert(p.license === lic, `${name} license 漂移：${p.license} != ${lic}`);
  }
  return `${expect.length} 个关键依赖 license 全部命中 + SDK 清退断言`;
});

check('A4', '分发树解包面复扫全绿 + 关键包', () => {
  const s = scanner.scanNodeModules(resolve(shippedRoot, 'juscite', 'node_modules'));
  assert(s.exists, 'app.asar.unpacked/juscite/node_modules 不存在');
  // #165 S2 removed OfficeCLI injection. Do not require a retired executable
  // to be reintroduced, or accept an untracked installation under this name.
  const byName = new Map(s.packages.map(p => [p.name, p]));
  const lock = JSON.parse(readFileSync(resolve(repoRoot, 'runtime/package-lock.json'), 'utf8')).packages;
  const office = '@officecli/officecli';
  const old = JSON.parse(readFileSync(resolve(evidenceDir, 'shipped-snapshot-synthetic-lock.json'), 'utf8'));
  const report = readFileSync(resolve(repoRoot, 'docs/license-audit-0.3.0.md'), 'utf8');
  assert(old.packages['node_modules/' + office]?.version === '1.0.143' &&
    report.includes('@officecli/officecli@1.0.143` license=**Apache-2.0**'), 'OfficeCLI 历史许可凭据缺失');
  assert(!byName.has(office) && !existsSync(resolve(s.root, office)) &&
    !Object.keys(lock).some(k => k.endsWith('node_modules/' + office)), 'OfficeCLI 已退役，发现回装或锁项');
  const pdf = byName.get('pdfjs-dist');
  assert(pdf && pdf.license === 'Apache-2.0' && pdf.version === lock['node_modules/pdfjs-dist']?.version,
    'pdfjs-dist 缺失或版本、Apache-2.0 声明不符');
  assert(s.problems.length === 0, `白名单外/缺声明：${JSON.stringify(s.problems)}`);
  return `${s.packages.length} packages, 0 problems`;
});

check('A5', '分发树 asar 内合并面复扫全绿', () => {
  const asar = resolve(resourcesDir, 'app.asar');
  assert(existsSync(asar), 'app.asar 不存在（壳 out/ 缺位）');
  const s = scanner.scanAsar(asar);
  assert(s.exists, 'asar 扫描失败');
  for (const name of ['zod', 'semver', 'node-pty', 'node-addon-api']) {
    assert(s.packages.some(p => p.asarPath === 'node_modules/' + name + '/package.json' && p.ok), 'ASAR 壳依赖缺失或许可不符 ' + name);
  }
  assert(s.packages.length >= 150, `asar 包数异常：${s.packages.length}`);
  assert(s.problems.length === 0, `白名单外/缺声明：${JSON.stringify(s.problems)}`);
  return `${s.packages.length} packages, 0 problems`;
});

check('A6', '.tools 构建链 + office-runtime site-packages 全绿', () => {
  const t = scanner.scanNodeModules(resolve(workspaceRoot, '.tools', 'node_modules'));
  assert(t.exists, '.tools/node_modules 不存在（工作区固定工具区缺位）');
  assert(t.problems.length === 0, `.tools 白名单外/缺声明：${JSON.stringify(t.problems)}`);
  const site = scanner.scanSitePackages(resolve(resourcesDir, 'office-runtime', 'python', 'Lib', 'site-packages'));
  assert(site.exists, 'office-runtime site-packages 不存在');
  const ocr = site.packages.find(p => p.name === 'pytesseract');
  assert(ocr?.ok && ocr.ids.length === 1 && ocr.ids[0] === 'Apache-2.0', 'pytesseract 缺失或许可不符');
  const licenseFile = resolve(site.root, 'pytesseract-' + ocr.version + '.dist-info', 'LICENSE');
  assert(sha256(licenseFile) === 'c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4',
    'pytesseract 随包正文与已核实的 Apache 2.0 原件不一致');
  assert(site.problems.length === 0, `site-packages 白名单外/缺声明：${JSON.stringify(site.problems)}`);
  return `tools ${t.packages.length} + site ${site.packages.length} packages, 0 problems`;
});

check('A7', '白名单负例/表达式 sanity', () => {
  assert(scanner.evalLicense('GPL-3.0-only') === false, 'GPL-3.0-only 未被拒绝');
  assert(scanner.evalLicense('AGPL-3.0-only') === false, 'AGPL-3.0-only 未被拒绝');
  assert(scanner.evalLicense('LGPL-3.0-only') === false, 'LGPL-3.0-only 未被拒绝');
  assert(scanner.evalLicense('(MIT OR GPL-3.0-or-later)') === true, '双许可 MIT 支未被放行');
  assert(scanner.evalLicense('(GPL-3.0-only OR MIT)') === true, 'OR 中 MIT 放行失败');
  assert(scanner.evalLicense('(GPL-3.0-only AND MIT)') === false, 'AND 含 GPL 未被拒绝');
  assert(scanner.evalLicense('MIT AND Zlib') === true, 'MIT AND Zlib 未被放行');
  return '负例全拒/表达式求值正确';
});

// ---------- B 字体 OFL/vendor 声明在位 ----------


check('B1', 'office-fonts 四件在位', () => {
  const dir = resolve(resourcesDir, 'office-fonts');
  for (const f of ['NotoSerifSC-Regular.ttf', 'NotoSerifSC-Bold.ttf', 'OFL.txt', 'fonts.json']) {
    assert(existsSync(resolve(dir, f)), `缺 ${f}`);
  }
  return '4 files OK';
});

check('B2', 'fonts.json 声明哈希 == 盘上实算', () => {
  const dir = resolve(resourcesDir, 'office-fonts');
  const manifest = JSON.parse(readFileSync(resolve(dir, 'fonts.json'), 'utf8'));
  const fonts = manifest.fonts || {};
  assert(Object.keys(fonts).length === 2, `fonts.json fonts 应为两枚，实为 ${Object.keys(fonts).length}`);
  for (const [file, hash] of Object.entries(fonts)) {
    const actual = sha256(resolve(dir, file));
    assert(actual === hash, `${file} 哈希漂移：实算 ${actual} != 声明 ${hash}`);
  }
  assert(typeof manifest.source === 'string' && manifest.source.includes('google/fonts'), `fonts.json 来源缺位：${manifest.source}`);
  return '双枚 MATCH + 来源链在位';
});

check('B3', 'OFL.txt 为 SIL OFL 1.1 全文', () => {
  const t = readFileSync(resolve(resourcesDir, 'office-fonts', 'OFL.txt'), 'utf8');
  assert(t.includes('SIL OPEN FONT LICENSE Version 1.1'), 'OFL 1.1 标题缺位');
  assert(t.includes('Copyright 2012 Google Inc.'), 'Google 版权行缺位');
  assert(t.includes('http://scripts.sil.org/OFL'), 'OFL FAQ 链接缺位');
  return 'OFL 1.1 全文在位';
});

check('B4', 'pdfjs-dist LICENSE（Apache-2.0）在位', () => {
  const p = resolve(shippedRoot, 'juscite', 'node_modules', 'pdfjs-dist', 'LICENSE');
  assert(existsSync(p), 'pdfjs-dist/LICENSE 缺位');
  const t = readFileSync(p, 'utf8');
  assert(t.includes('Apache License'), '非 Apache License 文本');
  assert(t.includes('Version 2.0'), '非 Version 2.0');
  assert(existsSync(resolve(shippedRoot, 'juscite', 'node_modules', 'pdfjs-dist', 'standard_fonts', 'LiberationSans-Regular.ttf')),
    'standard_fonts/LiberationSans 缺位');
  return 'Apache-2.0 全文在位 + LiberationSans 字体在位';
});

check('B5', 'Electron/Chromium vendor 声明双件在位', () => {
  const dir = resolve(repoRoot, 'packaging', 'out', 'app-dir');
  for (const f of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    assert(existsSync(resolve(dir, f)), `缺 ${f}`);
  }
  const t = readFileSync(resolve(dir, 'LICENSES.chromium.html'), 'utf8');
  assert(t.length > 10000, `LICENSES.chromium.html 过小（${t.length} B）`);
  return '双件在位';
});

check('B6', '嵌入式 Python（PSF）+ Tcl/Tk 声明在位', () => {
  const pyDir = resolve(resourcesDir, 'office-runtime', 'python');
  const t = readFileSync(resolve(pyDir, 'LICENSE.txt'), 'utf8');
  assert(t.includes('HISTORY OF THE SOFTWARE') && t.includes('PSF'), 'Python LICENSE.txt 非标准 PSF 全文');
  assert(existsSync(resolve(pyDir, 'tcl', 'tk8.6', 'license.terms')), 'tcl/tk8.6 license.terms 缺位');
  return 'PSF + Tcl 双在位';
});

check('B7', '旧 EXE 退役断言（#165 S4R；历史分发记录就地保全）', () => {
  const exe = resolve(resourcesDir, 'app', 'bin', 'opencode.exe');
  const baselineFile = resolve(repoRoot, 'packaging', 'hashes', 'opencode.exe.sha256');
  // 历史分发哈希记录文件本体保全（独立位置具名保留，§6.1 行5）
  assert(existsSync(baselineFile), 'packaging/hashes/opencode.exe.sha256（历史记录）缺位');
  const m = readFileSync(baselineFile, 'utf8').match(/^([0-9a-f]{64})\s+\S*opencode\.exe$/m);
  assert(m, '历史基线文件格式异常（找不到哈希行）');
  if (!existsSync(exe)) {
    return '交付树无 opencode.exe（旧内核二进制清退达成；历史记录 SHA-256 ' + m[1].slice(0, 12) + '… 保全）';
  }
  // 历史批交付树遗留（第 6 步重打包前）：只允许与历史基线一致的历史遗留件
  const actual = sha256(exe);
  assert(actual === m[1], `opencode.exe SHA-256 与历史基线不一致：实算 ${actual} != 基线 ${m[1]}`);
  return `历史批遗留 opencode.exe SHA-256 ${actual.slice(0, 12)}… 与历史基线一致（第 6 步重打包清出）`;
});

// ---------- C audit 报告与证据在位 ----------

check('C1', '两份审计报告存在', () => {
  for (const f of ['docs/license-audit-0.3.0.md', 'docs/dependency-audit-0.3.0.md']) {
    assert(existsSync(resolve(repoRoot, f)), `缺 ${f}`);
  }
  return '2 docs OK';
});

check('C2', 'dependency-audit 具名标记在档', () => {
  const t = readFileSync(resolve(repoRoot, 'docs', 'dependency-audit-0.3.0.md'), 'utf8');
  for (const marker of [
    'GHSA-g3hv-75wg-m249',        // .tools 链根因通告（minimatch）
    'GHSA-jqcg-44mw-7w3h',        // 分发树唯一 critical（proxy-addr）
    'minimatch', 'proxy-addr', 'electron-builder 26.18.0',
    'total:0',                    // runtime 0 漏洞口径
    'shipped-snapshot-synthetic-lock.json', 'GHSA-mrhx-c7xc-m3w5', 'xlsx',
  ]) {
    assert(t.includes(marker), `dependency-audit 缺标记：${marker}`);
  }
  return `${9} markers OK`;
});

check('C3', 'license-audit 具名标记在档', () => {
  const t = readFileSync(resolve(repoRoot, 'docs', 'license-audit-0.3.0.md'), 'utf8');
  for (const marker of [
    'SIL OPEN FONT LICENSE Version 1.1', 'NotoSerifSC-Regular.ttf', 'fonts.json',
    'LICENSE.electron.txt', 'LICENSES.chromium.html', 'opencode.exe.sha256', 'L-2',
    'pdfjs-dist', 'katex', 'reportlab', 'Apache-2.0',
  ]) {
    assert(t.includes(marker), `license-audit 缺标记：${marker}`);
  }
  return 'markers OK';
});

check('C4', 'repromats/b10-licenses 证据七件在位', () => {
  const files = [
    'npm-audit-runtime.json', 'npm-audit-repack.json', 'npm-audit-tools.json',
    'npm-audit-shipped-snapshot.json', 'npm-audit-shell-manifest.json',
    'shipped-snapshot-synthetic-lock.json', 'license-inventory.json',
  ];
  for (const f of files) assert(existsSync(resolve(evidenceDir, f)), `缺 ${f}`);
  return `${files.length} files OK`;
});

check('C5', 'runtime audit 快照 total=0', () => {
  const j = JSON.parse(readFileSync(resolve(evidenceDir, 'npm-audit-runtime.json'), 'utf8'));
  assert(j.metadata && j.metadata.vulnerabilities && j.metadata.vulnerabilities.total === 0,
    `runtime audit total != 0：${JSON.stringify(j.metadata && j.metadata.vulnerabilities)}`);
  return 'total 0';
});

check('C6', 'repack audit 快照 total=0 且零依赖', () => {
  const j = JSON.parse(readFileSync(resolve(evidenceDir, 'npm-audit-repack.json'), 'utf8'));
  assert(j.metadata.vulnerabilities.total === 0, `repack audit total != 0`);
  assert(j.metadata.dependencies.total === 0, `repack 声明依赖数漂移：${j.metadata.dependencies.total}`);
  return 'total 0 / deps 0';
});

check('C7', '.tools audit 快照 6 moderate（0 high/critical）且含 minimatch', () => {
  const j = JSON.parse(readFileSync(resolve(evidenceDir, 'npm-audit-tools.json'), 'utf8'));
  const v = j.metadata.vulnerabilities;
  assert(v.total === 6 && v.moderate === 6 && v.high === 0 && v.critical === 0,
    `.tools audit 数值漂移：${JSON.stringify(v)}`);
  assert(j.vulnerabilities && j.vulnerabilities.minimatch, '.tools audit 缺 minimatch 条目');
  return '6 moderate / 0 high / 0 critical, minimatch in place';
});

check('C8', '分发树快照 audit 数值（1 critical / 11 high / 3 moderate）', () => {
  const j = JSON.parse(readFileSync(resolve(evidenceDir, 'npm-audit-shipped-snapshot.json'), 'utf8'));
  const v = j.metadata.vulnerabilities;
  assert(v.total === 15 && v.critical === 1 && v.high === 11 && v.moderate === 3,
    `分发树 audit 数值漂移（若重打包批已落位 runtime 树请同步更新报告与快照）：${JSON.stringify(v)}`);
  assert(j.vulnerabilities && j.vulnerabilities['proxy-addr'] && j.vulnerabilities['proxy-addr'].severity === 'critical',
    '分发树 audit 缺 proxy-addr critical 条目');
  return '15 = 1c + 11h + 3m, proxy-addr critical in place';
});

check('C9', 'license-inventory 七面 problemCount 全 0', () => {
  const j = JSON.parse(readFileSync(resolve(evidenceDir, 'license-inventory.json'), 'utf8'));
  assert(j.surfaces.length === 7, `面数漂移：${j.surfaces.length} != 7`);
  for (const s of j.surfaces) {
    if (s.kind === 'lock') { assert(s.declared === 0, `repack lock 声明依赖漂移：${s.declared}`); continue; }
    assert(s.problemCount === 0, `${s.kind}:${s.root} 出现白名单外/缺声明：${JSON.stringify(s.problems)}`);
  }
  return '7 surfaces clean';
});

// ---------- 汇总 ----------

const fails = results.filter(r => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
}
console.log(`\nprobe-b10-licenses: ${results.length - fails.length}/${results.length} checks PASS`);
process.exit(fails.length ? 1 : 0);
