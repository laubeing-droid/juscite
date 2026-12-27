#!/usr/bin/env node
/**
 * gen-notices.mjs — #6 批1-01 随包第三方声明清单（issue #6 施工序 5 / docs/license-audit-0.3.0.md L-2 处置）。
 *
 * 产出口径：
 *   1. packaging/pip-wheels/*.whl 全量（R6 离线 wheel 集，以实数为准）——用工作区
 *      .tools/node_modules/unzipper@0.12.5 读各 wheel *.dist-info/METADATA，提取
 *      Name/Version/License-Expression/License/Classifier: License ::/Project-URL/Home-page，
 *      生成 packaging/THIRD-PARTY-NOTICES.md（元数据级声明表）。
 *   2. 【退役 2026-11-30 #165 S4R】opencode（npm opencode-windows-x64@1.19.5 → resources/app/bin/opencode.exe）
 *      随 OpenCode 全仓清退不再是随包组件：本脚本不再默认联网拉取/改写其许可快照
 *      （原 L-2 缺口处置=从 raw.githubusercontent.com 拉 MIT 全文快照，历史见 git）。
 *      packaging/vendor-licenses/opencode-LICENSE.txt 与 packaging/hashes/opencode.exe.sha256
 *      作为**历史分发许可与来源记录**就地保全（独立位置、具名保留，§6.1 行5 口径）。
 *   3. @officecli/officecli（Apache-2.0，package.json license 字段，含 vendor 二进制面）：NOTICES 单列条目。
 *
 * 口径：hermes node22 直跑；输出 LF/UTF-8（原 opencode 快照拉取的 HTTPS_PROXY 需求随退役移除）。
 */
import { createReadStream, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const p = (...seg) => join(REPO, ...seg);
const WHEELS = p('packaging', 'pip-wheels');
const NOTICES = p('packaging', 'THIRD-PARTY-NOTICES.md');
const die = (msg) => { console.error(`GEN-NOTICES FAIL: ${msg}`); process.exit(1); };

// ---------------------------------------------------------------- wheels → METADATA

async function readWheelMetadata(whl) {
  const unzipper = (await import(pathToFileURL(join(process.env.JUSCITE_TOOLS_ROOT || fileURLToPath(new URL('../../.tools', import.meta.url)), 'node_modules/unzipper/unzip.js')).href)).default;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let hit = false;
    const stream = createReadStream(whl).pipe(unzipper.Parse());
    stream.on('entry', (entry) => {
      if (/dist-info\/METADATA$/.test(entry.path)) {
        hit = true;
        entry.on('data', (c) => chunks.push(c));
        entry.on('end', () => entry.autodrain());
      } else entry.autodrain();
    });
    stream.on('close', () => hit ? resolve(Buffer.concat(chunks).toString('utf8')) : reject(new Error(`METADATA not found in ${whl}`)));
    stream.on('error', reject);
  });
}

function parseMetadata(text) {
  // 头部字段到首个空行止（RFC822 头）；body 为长描述
  const head = text.split(/\r?\n\r?\n/)[0];
  const get = (name) => {
    const m = head.match(new RegExp(`^${name}:\\s*(.*)$`, 'im'));
    return m ? m[1].trim() : '';
  };
  const classifiers = [...head.matchAll(/^Classifier:\s*License ::\s*(.+)$/gim)].map((m) => m[1].trim());
  return {
    name: get('Name'),
    version: get('Version'),
    licenseExpr: get('License-Expression'),
    license: get('License'),
    home: get('Home-page'),
    urls: [...head.matchAll(/^Project-URL:\s*([^,]+),\s*(\S+)\s*$/gim)].map((m) => `${m[1].trim()}=${m[2].trim()}`),
    classifiers,
  };
}

function licenseOf(m) {
  if (m.licenseExpr) return m.licenseExpr;
  if (m.classifiers.length > 0) return m.classifiers.join(' / ');
  if (m.license) {
    const one = m.license.replace(/\s+/g, ' ').trim();
    return one.length <= 120 ? one : `${one.slice(0, 117)}…（全文见包内 METADATA）`;
  }
  return 'UNKNOWN（METADATA 无 license 字段/classifier——具名待补）';
}

function projectUrlOf(m) {
  if (m.urls.length > 0) {
    const home = m.urls.find((u) => /^(homepage|repository|source|home)/i.test(u));
    return home ? home.split('=').slice(1).join('=') : m.urls[0].split('=').slice(1).join('=');
  }
  return m.home;
}

// 【退役 2026-11-30 #165 S4R】原 opencode LICENSE 快照节（fetchOpencodeLicense/
// OPENCODE_UPSTREAM/OPENCODE_REFS + vendor-licenses/opencode-LICENSE.txt 默认改写）
// 随旧内核出树整体退役——历史实现见 git 历史；opencode-LICENSE.txt 就地保全为历史
// 分发许可记录，本生成器不再触碰它（不做删除改写）。

// ---------------------------------------------------------------- 主流程

const whlFiles = readdirSync(WHEELS).filter((f) => f.toLowerCase().endsWith('.whl')).sort();
if (whlFiles.length === 0) die('packaging/pip-wheels 无 wheel');

const rows = [];
for (const f of whlFiles) {
  const stem = f.replace(/\.whl$/i, '');
  const seg = stem.split('-');
  const fileVer = { name: seg[0].replace(/_/g, '-'), version: seg[1] };
  const md = parseMetadata(await readWheelMetadata(join(WHEELS, f)));
  const name = md.name || fileVer.name;
  const version = md.version || fileVer.version;
  if (version !== fileVer.version) die(`wheel 文件名版本与 METADATA 不一致：${f}（文件 ${fileVer.version} vs METADATA ${version}）`);
  rows.push({ file: f, name, version, license: licenseOf(md), url: projectUrlOf(md) });
}
const unknown = rows.filter((r) => r.license.startsWith('UNKNOWN'));

const md = [];
md.push('# THIRD-PARTY-NOTICES');
md.push('');
md.push(`生成：${new Date().toISOString()}　生成器：packaging/scripts/gen-notices.mjs（issue #6 批1-01）`);
md.push('');
md.push(`## 1. 随包离线 wheel 集（packaging/pip-wheels/，R6 离线回退；实数 ${rows.length} 个）`);
md.push('');
md.push('声明为 wheel 自带 METADATA 的转录（Name/Version/License/Home-page/Project-URL）；');
md.push('各组件的完整许可文本以发行原件为准。');
md.push('');
md.push('| # | 包 | 版本 | 许可 | 项目 URL |');
md.push('|---|---|---|---|---|');
rows.forEach((r, i) => md.push(`| ${i + 1} | ${r.name} | ${r.version} | ${r.license} | ${r.url || '—'} |`));
md.push('');
if (unknown.length > 0) {
  md.push(`### UNKNOWN 许可具名（${unknown.length} 个，待补）`);
  md.push('');
  for (const r of unknown) md.push(`- ${r.name} ${r.version}（${r.file}）`);
  md.push('');
}
md.push('## 2. @officecli/officecli');
md.push('');
md.push('- 许可：**Apache-2.0**（package.json license 字段，license-audit-0.3.0.md 在案）');
md.push('- 版本：**1.0.143**（asar-src/juscite/node_modules/@officecli/officecli/package.json）');
md.push('- 分发面：juscite face npm 依赖（含 vendor/officecli.exe 二进制面）');
md.push('- 上游仓库：https://github.com/iOfficeAI/OfficeCLI（package.json repository 字段）');
md.push('');
md.push('Apache-2.0 全文见 npm 包内 LICENSE/Apache-2.0 标准文本（http://www.apache.org/licenses/LICENSE-2.0）。');
md.push('');
md.push('## 3. vendored unpdf（批7-01，主仓 issue #19；plugins/dsh-engine/workspace/vendor/unpdf/）');
md.push('');
md.push('- 许可：**MIT**（LICENSE 原件随 vendored 副本保留：`plugins/dsh-engine/workspace/vendor/unpdf/LICENSE`，Copyright (c) 2023-PRESENT Johann Schopplich）');
md.push('- 上游仓库：https://github.com/unjs/unpdf');
md.push('- 版本：**UNKNOWN 具名**（vendored 副本无 manifest/版本标记、与任何已发布 npm dist 非逐字节等值，不猜版本——juscite-engine fork THIRD_PARTY_NOTICES 同款事实与口径，#44 披露先例）');
md.push('- 分发面：plugins/dsh-engine 插件池 @juscite/dsh-workspace 包内 vendored 件（DSH 宿主挂载面，批7-01 引入；serverless 版 pdfjs 随包 pdfjs.mjs）；打包轮随包分发时本节随生成器重出');
md.push('');
md.push('## 4. vendored TencentDB-Agent-Memory（#121 批2；plugins/dsh-engine/knowledge/）');
md.push('');
md.push('- 许可：**MIT**（Tencent 标准头版式，义务条款=纯 MIT；LICENSE 全文随 vendored 副本保留：`plugins/dsh-engine/knowledge/LICENSE`，Copyright (C) 2026 Tencent. All rights reserved）');
md.push('- 上游仓库：https://github.com/TencentCloud/TencentDB-Agent-Memory');
md.push('- 版本：**2.0.4** @ commit `083c64b11a6748b49278c15f3f0dc77dfd5a99fa`（2026-11-19，PROVENANCE 钉版；升级=换包票）');
md.push('- 分发面：plugins/dsh-engine 插件池 @juscite/dsh-knowledge 包内 vendored KS（MemoryKnowledge 知识服务：tsdown 打包 dist + 外置件闭包 node_modules + win-start.mjs 直启垫片；插件托管子进程形态，DSH 宿主挂载面，#121 批2 引入）；vendor 副本含本仓具名构建偏差（打包口径/better-sqlite3 pin/win-start 垫片，逐条见 plugins/dsh-engine/PROVENANCE.md knowledge 节）；打包轮随包分发时本节随生成器重出');
md.push('');
md.push('## 5. Node.js private runtime');
md.push('');
md.push('- Version: **26.13.1**, official Windows x64 distribution, pinned in `tools/stack-lock.json`.');
md.push('- Source: https://nodejs.org/dist/v26.13.1/node-v26.13.1-win-x64.zip');
md.push('- Node.js license: **MIT**, Copyright Node.js contributors. The complete upstream license and bundled component notices ship at `resources/node-runtime/LICENSE`.');
md.push('- The Electron main process keeps the existing Electron version; its single Pi runtime child and local workers use this private Node channel.');
md.push('');
md.push('## 6. MiSans interface fonts');
md.push('');
md.push('- This application uses Xiaomi MiSans VF and MiSans L3, with the original font bytes and metadata retained without modification or subsetting.');
md.push('- Official source: https://hyperos.mi.com/font/download');
md.push('- License: MiSans Font Intellectual Property License Agreement; complete official agreement is retained at `resources/font-licenses/MiSans-LICENSE.pdf`. The fonts are embedded only in this application and are not offered as standalone font downloads.');
md.push('');
md.push('## 7. Calendar dependencies');
md.push('');
md.push('- `ical.js` **2.2.1**, **MPL-2.0**, unmodified independent dependency. Its covered source is available under MPL-2.0 at https://github.com/kewisch/ical.js/tree/v2.2.1 and in the public package https://registry.npmjs.org/ical.js/-/ical.js-2.2.1.tgz. The distributed npm closure retains `ical.js/LICENSE` and its source notices.');
md.push('- `lunar-javascript` **1.7.8**, **MIT**; source: https://github.com/6tail/lunar-javascript. Its dates and traditional almanac fields are calendar/folk data, not legal deadline or professional advice.');
md.push('- `tsdav` **2.5.2**, **MIT**; source: https://github.com/natelindev/tsdav. Its original license remains in the distributed npm closure.');
md.push('');
md.push('## 8. Public local anonymizer interface');
md.push('');
md.push('- Independent public package `@legal-cn-anonymizer/dsh-bundle` 0.2.0 and engine 0.0.0 (private packages, not claimed published to npm), Apache-2.0. Source: https://github.com/laubeing-droid/legal-cn-anonymizer. Juscite uses their public interface without modifying the independent source.');
md.push('- `resources/anonymizer-runtime` retains the complete root LICENSE/NOTICE/THIRD_PARTY_NOTICES.md, engine notices/licenses, and the original locked runtime packages. The Windows closure and original declared license expressions are recorded in `packaging/anonymizer-runtime-lock.json`; LGPL and other component terms remain applicable.');
md.push('- `buffers` 0.1.1: original author James Halliday declared MIT/X11 in upstream commit 1b745ee35d33eb166e15ef1866073a07c6d7de87; index.js byte identity was independently checked. The full attribution and license are retained in the engine notices.');
md.push('- The original ner-cn-v3 model is a private third-party asset with pending redistribution authorization. It is excluded, together with its private OCR/detector model weights. No NER availability, automatic recognition accuracy, or signed delivery readiness is certified by this software staging. The separately declared unmodified Noto font retains its OFL notices.');
md.push('- The upstream native-runtime notice set records unverified exact-build completeness for ONNX Runtime npm binaries. Staging is not legal or production release certification.');
md.push('');
md.push('## 9. Directed graph layout');
md.push('');
md.push('- `@dagrejs/dagre` **3.1.4** and `@dagrejs/graphlib` **4.0.8**, **MIT**, unmodified npm dependencies of the existing visualization plugin. Source: https://github.com/dagrejs/dagre and https://github.com/dagrejs/graphlib. Their complete upstream LICENSE files remain in the distributed runtime package closure.');
md.push('- Only the graph layout core is used; the local SVG remains the common editable export source.');
md.push('');
md.push('## 10. Local intake OCR');
md.push('');
md.push('- Tesseract **5.5.5**, Apache-2.0, from the conda-forge Windows x64 build `h02c1b1d_0`: https://github.com/conda-forge/tesseract-feedstock/tree/80444c4ceb646a6160d4420997be7a523f1d061e. Upstream: https://github.com/tesseract-ocr/tesseract/tree/5.5.5.');
md.push('- Public `tessdata_fast` **4.1.0** Simplified Chinese (`chi_sim`) and English (`eng`) models, Apache-2.0: https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0. These belong to intake OCR; they do not enable the separately unbundled private anonymizer NER models.');
md.push('- This is a mixed-license dependency closure, not an Apache-only bundle. `resources/office-runtime/tesseract/SOURCE.json` records the actual PE-import closure, original package versions, URLs, hashes, and licenses. Full upstream component licenses and distributor recipes remain in its `licenses/` directory.');
md.push('- The independent, replaceable `libiconv` **1.18** DLL retains LGPL-2.1-only terms, complete upstream source and distributor recipe/patches at `licenses/libiconv/`. The official `libarchive` **3.8.11** `lgpl_heeb689f_2` variant is used; GPL LZO/JBIG libraries and installers are not included. Microsoft VC runtime components retain their complete original redistribution license.');
md.push('- OCR uses the existing local Office Python/document OCR router and PDFium rendering. It does not upload documents or download models at runtime; output requires human review and does not certify recognition accuracy.');
md.push('');
md.push('## 11. Local legal reference subset');
md.push('');
md.push('- Source: https://github.com/laubeing-droid/legal-cn-core-codices, `dataset-latest`; the exact accepted release commit, source checksums and selection are retained in `packaging/laws-subset/law-data-subset-manifest.json`.');
md.push('- Dataset license: **CC BY 4.0**. The complete unmodified upstream license and attribution ship at `resources/law-data-subset/LCCC-LICENSE`. The subset retains original encoded records; selection does not certify current legal effect or applicability to an individual matter.');
md.push('');
md.push('## 12. Bundled Flint Chart MCP 1.2.0 (local optional chart renderer)');
md.push('');
md.push('- Microsoft Corporation · MIT. The unmodified npm package `flint-chart-mcp` **1.2.0** and its 196-package dependency closure ship at `resources/mcp/flint-chart-mcp/` (entry `dist/cli.js --transport stdio --disable-file-reference`). See that directory\'s `LICENSE`, `LICENSE.txt` and `SOURCE.md`; each dependency retains its own upstream license files under `node_modules/`.');
md.push('- `@resvg/resvg-js-win32-x64-msvc` **2.6.2** declares **MPL-2.0** and `@napi-rs/canvas-win32-x64-msvc` **1.2.1** declares **MIT**; native binaries are unchanged. Chart rendering is local/in-process and collected data is never uploaded; no runtime npm/npx download is used.');
md.push('');
md.push('## 13. Shell main-process production dependencies (asar top-level node_modules, #191)');
md.push('');
md.push('- Unmodified npm packages ship at the asar root `node_modules/` and resolve for the compiled shell main process (tsc-emitted CJS keeps bare requires external). Each package retains its own upstream `LICENSE` file.');
md.push('- `zod` **4.6.7** · MIT (runtime schema validation in `out/shared/contracts`).');
md.push('- `semver` **7.8.6** · ISC (version comparison in the shell updater).');
md.push('- `node-pty` **1.1.0** · MIT, with transitive `node-addon-api` **7.1.1** · MIT (terminal PTY; N-API prebuild for win32-x64 ships unpacked at `app.asar.unpacked/node_modules/node-pty/`, debug `.pdb` symbols and non-win32-x64 prebuilds are excluded at packaging).');
md.push('');
writeFileSync(NOTICES, md.join('\n') + '\n', 'utf8');
// The same generated declaration is the settings reader's shipped source.
const documentAssets = p('packaging', 'assets-src', 'document');
mkdirSync(documentAssets, { recursive: true });
writeFileSync(join(documentAssets, 'THIRD-PARTY-NOTICES.md'), md.join('\n') + '\n', 'utf8');

console.log(`[gen-notices] wheel ${rows.length} 个（UNKNOWN ${unknown.length}）→ THIRD-PARTY-NOTICES.md`);
console.log('[gen-notices] opencode 快照/NOTICES 节已退役（#165 S4R）：vendor-licenses/opencode-LICENSE.txt 历史记录保全，生成器不再改写');
console.log('GEN-NOTICES-OK');
