#!/usr/bin/env node
/**
 * gen-notices.mjs — #6 批1-01 随包第三方声明清单（issue #6 施工序 5 / docs/license-audit-0.3.0.md L-2 处置）。
 *
 * 产出口径：
 *   1. packaging/pip-wheels/*.whl 全量（R6 离线 wheel 集，以实数为准）——用工作区
 *      .tools/node_modules/unzipper@0.12.5 读各 wheel *.dist-info/METADATA，提取
 *      Name/Version/License-Expression/License/Classifier: License ::/Project-URL/Home-page，
 *      生成 packaging/THIRD-PARTY-NOTICES.md（元数据级声明表）。
 *   2. opencode（npm opencode-windows-x64@1.19.5 → resources/app/bin/opencode.exe）：
 *      license-audit L-2 具名缺口=「tarball 无 license 字段、无 LICENSE 文件」。本脚本从
 *      raw.githubusercontent.com（anomalyco/opencode，原 sst/opencode）拉取 MIT 全文快照
 *      落 packaging/vendor-licenses/opencode-LICENSE.txt，声明附：上游仓库 URL、版本 1.19.5、
 *      随包二进制基线 SHA-256（d7b47338…，=packaging/hashes/opencode.exe.sha256）、快照自身
 *      SHA-256 与来源 URL。拉取失败/内容不含 MIT 特征=FAIL（不编造）。
 *   3. @officecli/officecli（Apache-2.0，package.json license 字段，含 vendor 二进制面）：NOTICES 单列条目。
 *
 * 口径：hermes node22 直跑；网络走 HTTPS_PROXY=http://127.0.0.1:10808；输出 LF/UTF-8。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const p = (...seg) => join(REPO, ...seg);
const WHEELS = p('packaging', 'pip-wheels');
const NOTICES = p('packaging', 'THIRD-PARTY-NOTICES.md');
const VENDOR_LIC = p('packaging', 'vendor-licenses');
const OPENCODE_LIC = join(VENDOR_LIC, 'opencode-LICENSE.txt');
const die = (msg) => { console.error(`GEN-NOTICES FAIL: ${msg}`); process.exit(1); };

// ---------------------------------------------------------------- wheels → METADATA

async function readWheelMetadata(whl) {
  const unzipper = (await import(pathToFileURL('D:/Codex/1.法律工作区/juscite工作区/.tools/node_modules/unzipper/unzip.js').href)).default;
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

// ---------------------------------------------------------------- opencode LICENSE 快照

const OPENCODE_UPSTREAM = 'https://github.com/anomalyco/opencode';
const OPENCODE_REFS = ['v1.19.5', '1.19.5', 'main'];

function fetchOpencodeLicense() {
  const env = { ...process.env };
  env.HTTPS_PROXY ||= 'http://127.0.0.1:10808';
  env.HTTP_PROXY ||= env.HTTPS_PROXY;
  for (const ref of OPENCODE_REFS) {
    const url = `https://raw.githubusercontent.com/anomalyco/opencode/${ref}/LICENSE`;
    const r = spawnSync('curl.exe', ['-sSL', '--max-time', '60', url], { env, encoding: 'buffer', timeout: 90_000 });
    const body = r.stdout ?? Buffer.alloc(0);
    const text = body.toString('utf8');
    const isMit = text.includes('MIT License') && text.includes('Permission is hereby granted, free of charge');
    if (r.status === 0 && isMit) {
      return { ref, url, body, sha256: createHash('sha256').update(body).digest('hex') };
    }
    console.error(`[gen-notices] ref ${ref} 不可用（exit=${r.status}，MIT 特征=${isMit}，长度=${body.length}）——试下一 ref`);
  }
  die('opencode LICENSE 快照拉取失败（v1.19.5/1.19.5/main 全空或非 MIT 特征）——不编造，FAIL');
}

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

// opencode LICENSE 快照（L-2 补位）
const snap = fetchOpencodeLicense();
mkdirSync(VENDOR_LIC, { recursive: true });
writeFileSync(OPENCODE_LIC, snap.body);
const exeBaseline = readFileSync(p('packaging', 'hashes', 'opencode.exe.sha256'), 'utf8').split('\n').find((l) => l && !l.startsWith('#'));
const exeSha = exeBaseline.split(/\s+/)[0];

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
md.push('## 2. opencode 内核（npm opencode-windows-x64@1.19.5 → `resources/app/bin/opencode.exe`）');
md.push('');
md.push(`- 许可：**MIT**（上游核实 2026-11-17，license-audit-0.3.0.md）`);
md.push(`- 上游仓库：${OPENCODE_UPSTREAM}（原 sst/opencode）`);
md.push('- 版本：1.19.5');
md.push(`- 随包二进制基线 SHA-256：\`${exeSha.slice(0, 8)}…\`（packaging/hashes/opencode.exe.sha256 全文逐字）`);
md.push(`- 上游 LICENSE 快照：packaging/vendor-licenses/opencode-LICENSE.txt`);
md.push(`  - 来源：${snap.url}（ref \`${snap.ref}\`）`);
md.push(`  - 快照 SHA-256：\`${snap.sha256}\`（${snap.body.length}B）`);
md.push('');
md.push('## 3. @officecli/officecli');
md.push('');
md.push('- 许可：**Apache-2.0**（package.json license 字段，license-audit-0.3.0.md 在案）');
md.push('- 版本：**1.0.143**（asar-src/juscite/node_modules/@officecli/officecli/package.json）');
md.push('- 分发面：juscite face npm 依赖（含 vendor/officecli.exe 二进制面）');
md.push('- 上游仓库：https://github.com/iOfficeAI/OfficeCLI（package.json repository 字段）');
md.push('');
md.push('Apache-2.0 全文见 npm 包内 LICENSE/Apache-2.0 标准文本（http://www.apache.org/licenses/LICENSE-2.0）。');
md.push('');
md.push('## 4. vendored unpdf（批7-01，主仓 issue #19；plugins/dsh-engine/workspace/vendor/unpdf/）');
md.push('');
md.push('- 许可：**MIT**（LICENSE 原件随 vendored 副本保留：`plugins/dsh-engine/workspace/vendor/unpdf/LICENSE`，Copyright (c) 2023-PRESENT Johann Schopplich）');
md.push('- 上游仓库：https://github.com/unjs/unpdf');
md.push('- 版本：**UNKNOWN 具名**（vendored 副本无 manifest/版本标记、与任何已发布 npm dist 非逐字节等值，不猜版本——juscite-engine fork THIRD_PARTY_NOTICES 同款事实与口径，#44 披露先例）');
md.push('- 分发面：plugins/dsh-engine 插件池 @juscite/dsh-workspace 包内 vendored 件（DSH 宿主挂载面，批7-01 引入；serverless 版 pdfjs 随包 pdfjs.mjs）；打包轮随包分发时本节随生成器重出');
md.push('');
md.push('## 5. vendored TencentDB-Agent-Memory（#121 批2；plugins/dsh-engine/knowledge/）');
md.push('');
md.push('- 许可：**MIT**（Tencent 标准头版式，义务条款=纯 MIT；LICENSE 全文随 vendored 副本保留：`plugins/dsh-engine/knowledge/LICENSE`，Copyright (C) 2026 Tencent. All rights reserved）');
md.push('- 上游仓库：https://github.com/TencentCloud/TencentDB-Agent-Memory');
md.push('- 版本：**2.0.4** @ commit `083c64b11a6748b49278c15f3f0dc77dfd5a99fa`（2026-11-19，PROVENANCE 钉版；升级=换包票）');
md.push('- 分发面：plugins/dsh-engine 插件池 @juscite/dsh-knowledge 包内 vendored KS（MemoryKnowledge 知识服务：tsdown 打包 dist + 外置件闭包 node_modules + win-start.mjs 直启垫片；插件托管子进程形态，DSH 宿主挂载面，#121 批2 引入）；vendor 副本含本仓具名构建偏差（打包口径/better-sqlite3 pin/win-start 垫片，逐条见 plugins/dsh-engine/PROVENANCE.md knowledge 节）；打包轮随包分发时本节随生成器重出');
md.push('');
writeFileSync(NOTICES, md.join('\n') + '\n', 'utf8');

console.log(`[gen-notices] wheel ${rows.length} 个（UNKNOWN ${unknown.length}）→ THIRD-PARTY-NOTICES.md`);
console.log(`[gen-notices] opencode LICENSE 快照 ref=${snap.ref} sha256=${snap.sha256.slice(0, 12)}… ${snap.body.length}B → vendor-licenses/opencode-LICENSE.txt`);
console.log('GEN-NOTICES-OK');
