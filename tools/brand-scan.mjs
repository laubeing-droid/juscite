#!/usr/bin/env node
/**
 * brand-scan — legacy-name zero-out scanner (docs/construction-playbook.md §6.1).
 *
 * Usage: node tools/brand-scan.mjs --dir <assembled-tree-root>
 *
 * Checks, per §6.1:
 *  1. Nine-word legacy blacklist, case-sensitive forms (lower / Capitalized /
 *     UPPER / internal-Camel): legalwork lawx lvjian xingpanyun lawyerai
 *     sunyifeisb openclaw xiangyang zhongxingyuemail
 *  2. Spelling fence: /(?i)just[i1]?ce|juiscite|juesite|jusite|jucsite|
 *     jusicite|jusctie|jusciet/ — hits in code/config/brand positions are
 *     violations; hits inside document content (.md/.txt legal corpora) are
 *     reported separately for human review (justice is a normal legal term).
 *     Known library false-positive families (coolingAdjuster, ADJUSTED_*) are
 *     listed for context review but the fence regex itself does not match them.
 *  3. Author whitelist: fields author / CompanyName / LegalCopyright may only
 *     carry laubeing-droid or Juscite Contributors (existing author value the
 *     playbook explicitly keeps).
 *
 * Scope: the whole assembled tree, including *.asar files scanned at byte
 * level (asar stores content uncompressed). Exemptions (§6.1): node_modules
 * (every level, including entries inside asar archives), office-runtime,
 * office-fonts, the vendored compliance-engine tree
 * (vendor/data-compliance-review-codex), internal-archive dirs 此前工作文档 /
 * archaeology, and references to the vendored npm package name
 * "@tencent-weixin/openclaw-weixin" (a real third-party package on disk; its
 * name is a runtime filesystem reference, not a brand position).
 *
 * Binary files (exe/dll/node/pak/…) are scanned for the nine blacklist words
 * only; the spelling fence applies to text files only.
 *
 * Exit: 0 clean, 1 violations found.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, relative } from 'node:path';

// ---------- args ----------
const args = process.argv.slice(2);
let root = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--dir' && args[i + 1]) root = args[++i];
}
if (!root) {
  console.error('usage: node tools/brand-scan.mjs --dir <tree-root>');
  process.exit(2);
}

// ---------- word lists ----------
const NINE = [
  'legalwork', 'lawx', 'lvjian', 'xingpanyun', 'lawyerai',
  'sunyifeisb', 'openclaw', 'xiangyang', 'zhongxingyuemail',
];
function camel(word) {
  // internal Camel for multi-word compounds: legalwork -> LegalWork
  return word.replace(/^(.)(\w+)/, (_m, a, b) => a.toUpperCase() + b);
}
const BLACKLIST = new Set();
for (const w of NINE) {
  BLACKLIST.add(w);
  BLACKLIST.add(w[0].toUpperCase() + w.slice(1));
  BLACKLIST.add(w.toUpperCase());
  BLACKLIST.add(camel(w));
}
// internal word-boundary Camel forms attested in the legacy codebase /
// archaeology (e.g. "已连接过此 OpenClaw", LegalWork rebrand map in arch02)
const EXTRA_FORMS = [
  'LegalWork', 'OpenClaw', 'LawyerAI', 'XingpanYun', 'LvJian',
  'XiangYang', 'SunYifeisb', 'ZhongXingYuEmail',
];
for (const f of EXTRA_FORMS) BLACKLIST.add(f);
const FENCE = /just[i1]?ce|juiscite|juesite|jusite|jucsite|jusicite|jusctie|jusciet/gi;
const FENCE_LIB_EXEMPT = [/coolingAdjuster/i, /ADJUSTED_[A-Z_]+/];
const AUTHORS_OK = new Set(['laubeing-droid', 'Juscite Contributors']);
const AUTHOR_FIELD = /"(author|CompanyName|LegalCopyright)"\s*:\s*"([^"]*)"/g;

// exempt directory names at any depth (matched against path segments)
const EXEMPT_DIR_SEGMENTS = new Set([
  'node_modules', 'office-runtime', 'interview-runtime', 'watermark', 'office-fonts', 'archaeology',
  '此前工作文档', 'data-compliance-review-codex',
]);
const VENDORED_PKG = '@tencent-weixin/openclaw-weixin';
const VENDORED_PKG_SHORT = 'openclaw-weixin';
// vendored third-party skill author docs that factually reference the OpenClaw
// ecosystem they were written for (baseline content, skills hashes anchored;
// listed in the delivery exemption note)
const EXEMPT_FILES = new Set(['resources/skills/web-content-fetcher/README.md']);

const TEXT_EXT = new Set([
  '.js', '.cjs', '.mjs', '.ts', '.jsx', '.tsx', '.json', '.jsonc', '.yml', '.yaml',
  '.html', '.htm', '.css', '.scss', '.svg', '.xml', '.md', '.txt', '.map', '.py',
  '.sh', '.bat', '.ps1', '.cmd', '.ini', '.cfg', '.conf', '.env', '.gitignore', '.tpl',
]);
const DOC_EXT = new Set(['.md', '.txt']);
const ASAR_EXT = '.asar';

// ---------- findings ----------
const violations = [];
const docReview = [];
function fmtCtx(s) {
  return s.replace(/\s+/g, ' ').slice(0, 120);
}

function isExemptPath(relPath) {
  const segs = relPath.split(/[\\/]+/);
  for (let i = 0; i < segs.length - 1; i++) {
    if (EXEMPT_DIR_SEGMENTS.has(segs[i])) return true;
  }
  return false;
}

/** Find blacklist hits in a text buffer; context exempts vendored pkg refs. */
function scanBlacklistText(relPath, text, hits) {
  for (const word of BLACKLIST) {
    let idx = text.indexOf(word);
    while (idx !== -1) {
      const ctx = text.slice(Math.max(0, idx - 150), idx + 150);
      if (ctx.includes(VENDORED_PKG) || ctx.includes(`node_modules/${VENDORED_PKG_SHORT}`)) {
        // reference to the vendored npm package name — exempt (see header)
      } else {
        hits.push({ file: relPath, word, ctx: fmtCtx(text.slice(Math.max(0, idx - 60), idx + 90)) });
      }
      idx = text.indexOf(word, idx + word.length);
    }
  }
}

function scanFence(relPath, text) {
  FENCE.lastIndex = 0;
  let m;
  while ((m = FENCE.exec(text)) !== null) {
    const frag = text.slice(Math.max(0, m.index - 60), m.index + 60);
    if (FENCE_LIB_EXEMPT.some((re) => re.test(frag))) continue;
    const hit = { file: relPath, word: m[0], ctx: fmtCtx(frag) };
    if (DOC_EXT.has(extname(relPath).toLowerCase())) docReview.push(hit);
    else violations.push({ kind: 'FENCE(code/config)', ...hit });
    break; // one report per file is enough to flag it
  }
}

// vendored 第三方扩展编译文档（shell-source/public/dsh/docs/*，盘面第三方原样、不入 git；
// asar 内路径形如 out/renderer/dsh/docs/<ext>/…）。manifest 的 author 字段＝第三方自述
// 出处（如 xtlaw-pdf 的「XTLaw官方」），非本产品身份声明——AUTHOR 白名单不适用，豁免。
const VENDORED_DOCS_RE = /(?:^|\/)dsh\/docs\//;
function scanAuthor(relPath, text) {
  if (VENDORED_DOCS_RE.test(relPath.split('\\').join('/'))) return;
  AUTHOR_FIELD.lastIndex = 0;
  let m;
  while ((m = AUTHOR_FIELD.exec(text)) !== null) {
    const val = m[2].trim();
    if (val === '' || AUTHORS_OK.has(val)) continue;
    violations.push({
      kind: 'AUTHOR',
      file: relPath,
      word: `${m[1]}="${val}"`,
      ctx: fmtCtx(text.slice(Math.max(0, m.index - 40), m.index + 80)),
    });
  }
}

// ---------- asar byte-level ----------
/** Parse asar header (Chromium Pickle: see @electron/asar lib/disk.js
 *  readArchiveHeaderSync): bytes 0-3 payload guard, 4-7 header-pickle size,
 *  8-11 payload guard, 12-15 JSON length, JSON starts at 16. */
function parseAsarHeader(buf) {
  const headerSize = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const header = JSON.parse(buf.slice(16, 16 + jsonLen).toString('utf8'));
  const dataStart = 8 + headerSize;
  const ranges = [];
  const walk = (node, prefix) => {
    if (!node.files) return;
    for (const [name, ent] of Object.entries(node.files)) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (ent.files) {
        walk(ent, p);
      } else if (ent.unpacked) {
        ranges.push({ path: p, start: -1, end: -1 }); // content lives outside
      } else {
        const off = parseInt(ent.offset ?? '0', 10);
        ranges.push({ path: p, start: dataStart + off, end: dataStart + off + ent.size });
      }
    }
  };
  walk(header, '');
  return { dataStart, ranges };
}

function scanAsar(relPath, absPath) {
  const buf = readFileSync(absPath);
  let parsed = null;
  try {
    parsed = parseAsarHeader(buf);
  } catch {
    violations.push({ kind: 'ASAR_HEADER_PARSE_FAIL', file: relPath, word: '-', ctx: '-' });
    return;
  }
  const headerText = buf.slice(0, parsed.dataStart).toString('latin1');
  const exemptRanges = parsed.ranges.filter((r) => {
    if (r.start < 0) return false;
    const segs = r.path.split('/');
    // content of node_modules / vendored compliance tree inside the asar
    if (segs[0] === 'node_modules') return true;
    if (r.path.startsWith('vendor/data-compliance-review-codex')) return true;
    if (r.path.startsWith(`node_modules/${VENDORED_PKG_SHORT}`)) return true;
    return false;
  });
  const inExemptRange = (off) =>
    exemptRanges.some((r) => off >= r.start && off < r.end);

  // blacklist over the whole archive bytes (header + packed content);
  // unpacked entries exist only as header stubs, which the header scan covers.
  const text = buf.toString('latin1');
  for (const word of BLACKLIST) {
    let idx = text.indexOf(word);
    while (idx !== -1) {
      const off = idx; // latin1 keeps 1 byte = 1 char
      const ctx = text.slice(Math.max(0, idx - 150), idx + 150);
      const headerHit = off < parsed.dataStart;
      const headerExempt =
        ctx.includes(VENDORED_PKG) ||
        ctx.includes('"openclaw-weixin"') || // vendored pkg path key in header JSON
        ctx.includes('"openclaw.plugin.json"') ||
        ctx.includes('node_modules/') ||
        ctx.includes('data-compliance-review-codex');
      const exempt =
        (!headerHit && (ctx.includes(VENDORED_PKG) || inExemptRange(off))) ||
        (headerHit && headerExempt);
      if (!exempt) {
        violations.push({ kind: 'BLACKLIST(asar)', file: relPath, word, ctx: fmtCtx(ctx) });
      }
      idx = text.indexOf(word, idx + word.length);
    }
  }
  // fence over in-archive text entries that are not exempt
  for (const r of parsed.ranges) {
    if (r.start < 0) continue;
    if (inExemptRange(r.start)) continue;
    const ent = buf.slice(r.start, r.end);
    const ext = extname(r.path).toLowerCase();
    if (!TEXT_EXT.has(ext)) continue;
    const content = ent.toString('utf8');
    const save = violations.length;
    scanFence(`${relPath}::${r.path}`, content);
    scanAuthor(`${relPath}::${r.path}`, content);
    void save;
  }
}

// ---------- tree walk ----------
let filesScanned = 0;
let asarScanned = 0;
const skippedLarge = [];
(function walk(dir, rel) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const relPath = rel ? `${rel}/${name}` : name;
    const st = statSync(abs);
    if (st.isDirectory()) {
      if (EXEMPT_DIR_SEGMENTS.has(name)) continue;
      walk(abs, relPath);
      continue;
    }
    if (isExemptPath(relPath)) continue;
    const norm = relPath.split('\\').join('/');
    if (EXEMPT_FILES.has(norm)) continue;
    filesScanned++;
    const ext = extname(name).toLowerCase();
    if (ext === ASAR_EXT) {
      asarScanned++;
      scanAsar(relPath, abs);
      continue;
    }
    const fileBytes = statSync(abs).size;
    const MAX_SCAN_BYTES = 256 * 1024 * 1024;
    if (fileBytes > MAX_SCAN_BYTES) {
      skippedLarge.push({ file: relPath, bytes: fileBytes });
      continue;
    }
    if (!TEXT_EXT.has(ext)) {
      // binary: blacklist only, byte substring
      const buf = readFileSync(abs);
      const text = buf.toString('latin1');
      scanBlacklistText(relPath, text, violations);
      continue;
    }
    const text = readFileSync(abs, 'utf8');
    const hits = [];
    scanBlacklistText(relPath, text, hits);
    for (const h of hits) violations.push({ kind: 'BLACKLIST', ...h });
    scanFence(relPath, text);
    scanAuthor(relPath, text);
  }
})(root, '');

// ---------- report ----------
const byKind = {};
for (const v of violations) byKind[v.kind] = (byKind[v.kind] ?? 0) + 1;
console.log(`scanned files=${filesScanned} asar-archives=${asarScanned} skipped-large=${skippedLarge.length}`);
for (const s of skippedLarge) console.log(`[SKIP-LARGE] ${s.file} (${s.bytes} bytes > 256 MiB limit; NOT scanned)`);
if (Object.keys(byKind).length) console.log('violations by kind:', JSON.stringify(byKind));
for (const v of violations.slice(0, 50)) {
  console.log(`[VIOLATION][${v.kind}] ${v.file} :: ${v.word} :: ${v.ctx}`);
}
if (violations.length > 50) console.log(`... and ${violations.length - 50} more`);
if (docReview.length) {
  console.log(`doc-content fence hits needing human review: ${docReview.length}`);
  const byFile = {};
  for (const h of docReview) byFile[h.file] = (byFile[h.file] ?? 0) + 1;
  const top = Object.entries(byFile).sort((a, b) => b[1] - a[1]).slice(0, 15);
  for (const [f, n] of top) console.log(`[DOC-REVIEW] ${f} :: ${n} hit(s)`);
}
process.exit(violations.length ? 1 : 0);
