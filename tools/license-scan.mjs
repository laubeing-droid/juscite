#!/usr/bin/env node
/**
 * license-scan — node_modules 许可证扫描器（B10 许可审计，ROADMAP.md:28）。
 *
 * 遍历指定 node_modules 树（顶层 + scope 子包），逐包读取 package.json 的
 * license 字段；字段缺失或为 "SEE LICENSE IN ..." 时回退找 LICENSE 类 /
 * COPYING 类文件记录文件名。另支持：
 *   --asar <file>   直接只读解析 Electron asar 归档内的 package.json（不落盘解包）
 *   --site <dir>    Python site-packages：读 *.dist-info/METADATA 的 License 表达式
 *   --lock <file>   npm lockfile：报告声明的依赖数（空树面）
 *   --json <out>    结果写 JSON（供 probe-b10-licenses.mjs 与文档引用）
 *   --markdown <out> 结果写 Markdown 清单
 *
 * 许可证判定：permissive 白名单（见 ALLOWED）；表达式按 OR（任一析取支白即白）
 * / AND（全部合取支白才白）递归求值；白名单外 = need-attention。
 * 只读工具：对 packaging/out 只读（壳 out/ 永不改红线），写面仅 --json/--markdown 指定路径。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------- 许可证白名单与表达式求值 ----------

const ALLOWED = new Set([
  'MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'BSD-4-Clause',
  'BSD', // 弃用 SPDX，但为宽松 BSD 文本（如 duck@0.1.12 的三条款文本）
  'CC0-1.0', 'Unlicense', '0BSD', 'WTFPL', 'Zlib', 'Python-2.0',
  'HPND', 'MIT-CMU', 'BlueOak-1.0.0', 'X11', 'Libpng', 'bzip2-1.0.6',
  'curl', 'ICU', 'Unicode-3.0', 'Unicode-DFS-2016', 'OFL-1.1', 'OFL-1.0',
  'Artistic-2.0', 'PostgreSQL', 'NCSA', 'PSF-2.0', 'PSF-1.0', 'NBPL-1.0',
]);

// 把完整名称视为一个操作数。仅规范化已核对的写法，报告保留原始字段。
// 逗号按已有 pip 列举规则等同 OR，WITH 及其例外名留在同一项内，不能只取前缀。
function tokenize(expr) {
  const toks = [];
  for (const word of expr.match(/[(),]|[^\s(),]+/g) || []) {
    if (word === '(') toks.push({ t: 'lp' });
    else if (word === ')') toks.push({ t: 'rp' });
    else if (word === ',' || word.toUpperCase() === 'OR') toks.push({ t: 'or' });
    else if (word.toUpperCase() === 'AND') toks.push({ t: 'and' });
    else if (toks.at(-1)?.t === 'id') toks.at(-1).v += ' ' + word;
    else toks.push({ t: 'id', v: word });
  }
  return toks;
}

/** 求值许可证表达式：返回 { ok, ids } — ok=是否整体命中白名单 */
function evalLicense(expr, acc) {
  const toks = tokenize(String(expr));
  let pos = 0;
  let valid = true;
  function parseAnd() {
    const parts = [parseAtom()];
    while (toks[pos]?.t === 'and') { pos++; parts.push(parseAtom()); }
    return parts.length === 1 ? parts[0] : { and: parts };
  }
  function parseOr() {
    const parts = [parseAnd()];
    while (toks[pos]?.t === 'or') { pos++; parts.push(parseAnd()); }
    return parts.length === 1 ? parts[0] : { or: parts };
  }
  function parseAtom() {
    const tk = toks[pos];
    if (tk?.t === 'lp') {
      pos++;
      const inner = parseOr();
      if (toks[pos]?.t === 'rp') pos++;
      else valid = false;
      return inner;
    }
    if (tk?.t === 'id') {
      pos++;
      return tk.v === 'Apache License 2.0' ? 'Apache-2.0' : tk.v;
    }
    valid = false;
    pos++;
    return '<parse-error>';
  }
  const flat = [];
  function evalNode(n) {
    if (n && typeof n === 'object') {
      const branches = n.or || n.and;
      const values = branches.map(evalNode);
      return n.or ? values.some(Boolean) : values.every(Boolean);
    }
    flat.push(n);
    return ALLOWED.has(n);
  }
  const ast = parseOr();
  const ok = evalNode(ast) && valid && pos === toks.length;
  if (acc) acc.ids = [...new Set(flat)];
  return ok;
}

// ---------- node_modules 树遍历 ----------

function findLicenseFiles(pkgDir) {
  const hits = [];
  if (!fs.existsSync(pkgDir)) return hits;
  for (const e of fs.readdirSync(pkgDir, { withFileTypes: true })) {
    if (!e.isFile()) continue;
    if (/^(licen[cs]e|copying|notice|authors|readme)/i.test(e.name) && /(\.md|\.txt|\.html)?$/i.test(e.name)) {
      if (/^(licen[cs]e|copying|notice)/i.test(e.name)) hits.push(e.name);
    }
  }
  return hits;
}

function scanNodeModules(root) {
  const packages = [];
  const problems = [];
  if (!fs.existsSync(root)) return { root, kind: 'node_modules', exists: false, packages, problems };
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue; // 跳过 .bin 等
    const dir = path.join(root, e.name);
    const subs = e.name.startsWith('@')
      ? fs.readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory()).map(x => x.name)
      : [null];
    for (const sub of subs) {
      const pkgDir = sub ? path.join(dir, sub) : dir;
      const pjPath = path.join(pkgDir, 'package.json');
      let rec = { name: null, version: null, license: null, licenseFiles: [], source: 'field' };
      try {
        const j = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
        rec.name = j.name || (sub ? `${e.name}/${sub}` : e.name);
        rec.version = j.version || null;
        rec.license = j.license ?? j.licenses ?? null;
        if (Array.isArray(rec.license)) rec.license = rec.license.map(x => (typeof x === 'string' ? x : x.type)).join(', ');
        if (typeof rec.license === 'string' && /SEE LICEN[CS]E IN/i.test(rec.license)) rec.source = 'file-ref';
      } catch {
        rec.name = sub ? `${e.name}/${sub}` : e.name;
        rec.license = null;
        rec.noPkgJson = true;
      }
      if (rec.license == null || rec.source === 'file-ref') {
        rec.licenseFiles = findLicenseFiles(pkgDir);
        if (rec.license == null) rec.source = 'missing-field' + (rec.licenseFiles.length ? '(license-files present)' : '(no license file)');
      }
      if (!rec.noPkgJson) {
        const acc = {};
        rec.ok = typeof rec.license === 'string' ? evalLicense(rec.license, acc) : false;
        rec.ids = acc.ids || [];
      }
      packages.push(rec);
      if (rec.noPkgJson) problems.push({ name: rec.name, issue: 'no package.json' });
      else if (rec.license == null) problems.push({ name: rec.name, issue: 'license missing' + (rec.licenseFiles.length ? `; files: ${rec.licenseFiles.join(', ')}` : '; no license file') });
      else if (rec.source === 'file-ref') problems.push({ name: rec.name, issue: `license field = "SEE LICENSE IN"; files: ${rec.licenseFiles.join(', ') || 'none'}` });
      else if (!rec.ok) problems.push({ name: rec.name, issue: `license not in permissive whitelist: ${rec.license}` });
    }
  }
  packages.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { root, kind: 'node_modules', exists: true, packages, problems };
}

// ---------- asar 只读扫描 ----------

/** 只读解析 asar 头并按 offset 直读文件内容（不解包落盘） */
function readAsarFile(asarPath, wanted) {
  // wanted: Set of normalized forward-slash paths WITHOUT leading slash
  const fd = fs.openSync(asarPath, 'r');
  try {
    const sizeBuf = Buffer.alloc(8);
    fs.readSync(fd, sizeBuf, 0, 8, 0);
    const headerSize = sizeBuf.readUInt32LE(4); // header pickle 总尺寸（含 4 字节 payload 前缀，对齐 @electron/asar disk.js:229）
    const headerBuf = Buffer.alloc(headerSize);
    fs.readSync(fd, headerBuf, 0, headerSize, 8);
    // pickle: 4 bytes payload size + 4 bytes string length + JSON
    const jsonLen = headerBuf.readUInt32LE(4);
    const header = JSON.parse(headerBuf.slice(8, 8 + jsonLen).toString('utf8'));
    const base = 8 + headerSize;
    const out = new Map();
    function walk(node, prefix) {
      for (const [name, child] of Object.entries(node.files || {})) {
        const p = prefix ? `${prefix}/${name}` : name;
        if (child.files) walk(child, p);
        else if (wanted.has(p)) {
          const buf = Buffer.alloc(child.unpacked ? 0 : child.size);
          out.set(p, readEntry(asarPath, fd, base, child, '/' + p, buf));
        }
      }
    }
    walk(header, '');
    return out;
  } finally { fs.closeSync(fd); }
}

// asar 内 unpacked 条目实际落盘在 <asar>.unpacked/ 侧；统一读取入口
function readEntry(asarPath, fd, base, child, absPath, buf) {
  if (child.unpacked) {
    const disk = asarPath + '.unpacked' + absPath.split('/').join(path.sep);
    return fs.readFileSync(disk);
  }
  fs.readSync(fd, buf, 0, child.size, base + Number(child.offset));
  return buf;
}

function scanAsar(asarPath) {
  const problems = [];
  const packages = [];
  if (!fs.existsSync(asarPath)) return { root: asarPath, kind: 'asar', exists: false, packages, problems };
  // 第一遍：列出全部 node_modules 下的 package.json 路径
  const fd = fs.openSync(asarPath, 'r');
  const paths = [];
  try {
    const sizeBuf = Buffer.alloc(8);
    fs.readSync(fd, sizeBuf, 0, 8, 0);
    const headerSize = sizeBuf.readUInt32LE(4);
    const headerBuf = Buffer.alloc(headerSize);
    fs.readSync(fd, headerBuf, 0, headerSize, 8);
    const jsonLen = headerBuf.readUInt32LE(4);
    const header = JSON.parse(headerBuf.slice(8, 8 + jsonLen).toString('utf8'));
    (function walk(node, prefix) {
      for (const [name, child] of Object.entries(node.files || {})) {
        const p = prefix ? `${prefix}/${name}` : name;
        if (child.files) walk(child, p);
        else if (/\/package\.json$/.test(p) && (p.startsWith('node_modules/') || p.includes('/node_modules/')) && !/\/node_modules\/[^/]+\/node_modules\//.test(p)) paths.push(p);
      }
    })(header, '');
  } finally { fs.closeSync(fd); }
  const contents = readAsarFile(asarPath, new Set(paths));
  for (const p of paths) {
    // 只记顶层包清单：node_modules/<name>/package.json 或 node_modules/@scope/<name>/package.json；
    // 包内子路径 manifest（zod/v4/package.json、fast-uri/benchmark/package.json 等）归属宿主包，跳过
    const rel = p.replace(/^(?:.*?\/)?node_modules\//, '');
    const parts = rel.split('/');
    const owner = parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    if (rel !== `${owner}/package.json`) continue;
    let rec = { name: owner, version: null, license: null, licenseFiles: [], asarPath: p, source: 'field' };
    try {
      const j = JSON.parse(contents.get(p).toString('utf8'));
      rec.name = j.name || rel;
      rec.version = j.version || null;
      rec.license = j.license ?? j.licenses ?? null;
      if (Array.isArray(rec.license)) rec.license = rec.license.map(x => (typeof x === 'string' ? x : x.type)).join(', ');
      if (typeof rec.license === 'string' && /SEE LICEN[CS]E IN/i.test(rec.license)) rec.source = 'file-ref';
    } catch { rec.source = 'missing-field'; }
    const acc = {};
    rec.ok = typeof rec.license === 'string' ? evalLicense(rec.license, acc) : false;
    rec.ids = acc.ids || [];
    if (rec.license == null) { rec.source = 'missing-field'; problems.push({ name: rec.name, issue: 'license missing' }); }
    else if (!rec.ok) problems.push({ name: rec.name, issue: `license not in permissive whitelist: ${rec.license}` });
    packages.push(rec);
  }
  packages.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { root: asarPath, kind: 'asar', exists: true, packages, problems };
}

// ---------- Python site-packages METADATA ----------

// 仅处理当前实物可明确对应既有许可的分类器。未知分类不能只凭存在即通过。
const classifierIds = new Map([
  ['OSI Approved :: BSD License', 'BSD'],
  ['OSI Approved :: MIT License', 'MIT'],
]);

function scanSitePackages(siteDir) {
  const packages = [];
  const problems = [];
  if (!fs.existsSync(siteDir)) return { root: siteDir, kind: 'site-packages', exists: false, packages, problems };
  for (const e of fs.readdirSync(siteDir, { withFileTypes: true })) {
    if (!e.isDirectory() || !e.name.endsWith('.dist-info')) continue;
    const metaPath = path.join(siteDir, e.name, 'METADATA');
    if (!fs.existsSync(metaPath)) continue;
    // Python METADATA 的续行仍属前一字段，正文中的示例不能作许可声明。
    const header = fs.readFileSync(metaPath, 'utf8').split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, ' ');
    const hdr = {};
    const classifiers = [];
    for (const line of header.split(/\r?\n/)) {
      const m = line.match(/^([\w-]+):\s*(.*)$/);
      if (!m) continue;
      hdr[m[1]] = m[2];
      if (m[1] === 'Classifier' && m[2].startsWith('License ::')) {
        classifiers.push(m[2].slice('License ::'.length).trim());
      }
    }
    const expr = hdr['License-Expression'] || hdr.License || null;
    const rec = { name: hdr.Name || e.name.replace(/\.dist-info$/, ''), version: hdr.Version || null, license: expr, classifiers, source: expr ? 'field' : 'classifiers' };
    if (expr) {
      // docs/dependency-audit-0.3.0.md §2.2 已核验此完整 BSD 文案及随附三条款正文。
      const reviewedBSD = 'BSD license (see license.txt for details), Copyright (c) 2000-2025, ReportLab Inc.';
      rec.ok = evalLicense(expr === reviewedBSD ? 'BSD-3-Clause' : expr, rec);
    } else {
      rec.ids = classifiers.map(c => classifierIds.get(c) ?? c);
      rec.ok = classifiers.length > 0 && classifiers.every(c => ALLOWED.has(classifierIds.get(c)));
    }
    packages.push(rec);
    if (!expr && classifiers.length === 0) problems.push({ name: rec.name, issue: 'no License field and no License classifier' });
    else if (!rec.ok) problems.push({ name: rec.name, issue: `license not in permissive whitelist: ${expr || classifiers.join(', ')}` });
  }
  packages.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { root: siteDir, kind: 'site-packages', exists: true, packages, problems };
}

// ---------- lockfile 依赖计数 ----------

function scanLock(lockPath) {
  if (!fs.existsSync(lockPath)) return { root: lockPath, kind: 'lock', exists: false, declared: 0 };
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const declared = Object.keys(lock.packages || {}).filter(k => k && k !== '').length; // 不含根包
  return { root: lockPath, kind: 'lock', exists: true, declared, lockfileVersion: lock.lockfileVersion };
}

// ---------- 主流程 ----------

function hist(records) {
  const h = {};
  for (const r of records) {
    const k = r.license ?? '<missing>';
    h[k] = (h[k] || 0) + 1;
  }
  return h;
}

function summarize(surf) {
  if (surf.kind === 'lock') return { kind: 'lock', root: surf.root, exists: surf.exists, declared: surf.declared ?? 0 };
  return {
    kind: surf.kind, root: surf.root, exists: surf.exists !== false,
    packages: surf.packages.length,
    histogram: hist(surf.packages),
    problemCount: surf.problems.length,
    problems: surf.problems,
  };
}

export { evalLicense, scanNodeModules, scanAsar, scanSitePackages, scanLock, summarize, hist, ALLOWED };

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
  const surfaces = [];
  const repoRoot = path.resolve(path.dirname(process.argv[1]), '..');
  surfaces.push(scanNodeModules(path.join(repoRoot, 'runtime', 'node_modules')));
  surfaces.push(scanLock(path.join(repoRoot, 'packaging', 'repack', 'package-lock.json')));
  const asarArg = arg('asar', null);
  if (asarArg) surfaces.push(scanAsar(asarArg));
  const shipped = arg('shipped', null);
  if (shipped) {
    surfaces.push(scanNodeModules(path.join(shipped, 'juscite', 'node_modules')));
    surfaces.push(scanNodeModules(path.join(shipped, 'node_modules')));
  }
  const toolsDir = arg('tools', null);
  if (toolsDir) surfaces.push(scanNodeModules(toolsDir));
  const siteDir = arg('site', null);
  if (siteDir) surfaces.push(scanSitePackages(siteDir));
  const jsonOut = arg('json', null);
  const mdOut = arg('markdown', null);
  const report = { generatedAt: new Date().toISOString(), surfaces: surfaces.map(summarize) };
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1), 'utf8');
  if (mdOut) {
    const lines = [`# license-scan 输出（${report.generatedAt}）`, ''];
    for (const s of report.surfaces) {
      lines.push(`## ${s.kind}: ${s.root}`, '');
      if (s.kind === 'lock') { lines.push(`声明依赖数（含自身根包条目除外）：${s.declared}`, ''); continue; }
      lines.push(`包数：${s.packages}；白名单外/缺声明：${s.problemCount}`, '');
      lines.push('| license 字段值 | 包数 |', '|---|---|');
      for (const [k, v] of Object.entries(s.histogram)) lines.push(`| ${k} | ${v} |`);
      lines.push('');
      if (s.problems.length) {
        lines.push('| 包 | 问题 |', '|---|---|');
        for (const p of s.problems) lines.push(`| ${p.name} | ${p.issue} |`);
        lines.push('');
      }
    }
    fs.writeFileSync(mdOut, lines.join('\n'), 'utf8');
  }
  console.log(JSON.stringify({ surfaces: report.surfaces.map(s => ({ kind: s.kind, root: s.root, exists: s.exists, packages: s.packages, problemCount: s.problemCount, declared: s.declared })) }, null, 1));
}
