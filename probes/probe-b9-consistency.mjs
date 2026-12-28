#!/usr/bin/env node
/**
 * probe-b9-consistency — B9 账实四方互查机检守卫（ROADMAP B9 行「账实同步四方互查」）。
 *
 * 四本账：SPEC(docs/spec-shim-runtime.md) / 功能清单(docs/feature-checklist.md) /
 *   交付说明(docs/internal/HANDOFF.md + docs/internal/VERIFICATION.md) / 改进记录(docs/internal/improvement-log.md)。
 * 本探针把互查的关键不变量固化成机检（全绿 = 账实同步仍在，文档改坏即红）：
 *
 *   I1 清单 ✔ 行证据链：feature-checklist.md 每个 ✔ 行必须能指向探针证据——
 *      行内具名 probe-*.mjs（token 逐一解析到 probes/ 下真实文件），或属 [壳]/[资源] 侧
 *      （行号前缀 E/G/H/I/J/L，壳 bundle 换核零影响自动保留）且头部证据锚行在位
 *      （锚=VERIFICATION §2/§7 组装对账；原 probe-b9-verify -TestRun 守卫已于 2026-12-03
 *      随 -TestRun 分支删除，见 I1 段注记）。
 *   I2 缺陷探针映射覆盖：probes/probe-b{2..9}-*.mjs 的每个文件都必须在
 *      docs/defect-probe-map.md 出现（B2-B9 批次探针族全量在册）。
 *   I3 SPEC 勘误在案：spec-shim-runtime.md 必须保留 dated 勘误台账——≥3 处「勘误」、
 *      SE-01（delta=增量，FIX-02 依据）在档、B9 账实互查注记在档。
 *   I4 清单统计算术：统计行 ✔/◆/◉（批6-04 #18 起 + 🗑 退役行）与总行数 ==
 *      按逐行标注机检重算（统计行不再允许手写漂移——2026-11-16 互查发现
 *      54/17/14/23 v1 口径与实况脱节后固化；2026-11-21 批6-04 增补 🗑 第四元）。
 *   I5 交付数字三账互核：HANDOFF §2 opencode.exe 哈希 == packaging/hashes/opencode.exe.sha256
 *      == 盘上实算（streaming SHA-256）——#165 S4R（2026-11-30）退役旧生产件要求后：
 *      三账一致改为**历史分发记录**核账（HANDOFF/哈希文件/SPEC 三处历史记载互核保全），
 *      盘上 opencode.exe 在位=仅允许历史批交付树遗留且==历史基线（第 6 步重打包清出），
 *      缺位=清退达成；verify.ps1 $expectedArtifacts 两哈希 == VERIFICATION §7
 *      r2 节；HANDOFF「N 项关键文件哈希」== tools/integrity-hashes.txt 实行数；分发产物文件在位；
 *      SPEC §10 基线前缀（d7b47338）仍在档。
 *   I6 src↔交付盘一致性（2026-11-16 B9-2 复核轮增补）：runtime/dist ↔ 交付盘
 *      app.asar.unpacked/juscite/dist 文件集+逐文件字节全等；B2-B7 各批时代标记盘上
 *      命中（旧树重锚即红）；asar-src/juscite/dist 同源。
 *   I6b 交付盘 dist ↔ HEAD 源码新鲜度（同上增补）：临时目录重跑 tsc 构建，与
 *      runtime/dist 逐字节全等——把「dist 停在旧批次而交付与旧 dist 自洽」这条
 *      最深错位也钉死（B9-2 坐实缺陷的另一半：只对盘↔dist 不能发现 dist 本身陈旧）。
 *   I7 分发产物内嵌同源（同上增补）：便携 zip 内 resources/app.asar 流式 SHA-256
 *      == 盘上 app.asar == VERIFICATION §7 记载；两分发产物实算哈希 == VERIFICATION §7
 *      == verify.ps1 锚点；产物 mtime ≥ app.asar mtime（先重打后出包，防「出包早于
 *      换核」的陈旧内嵌面）。
 *   I8 Pi 单核交付面（#165 S6）：出厂验收对 Pi 包路径/版本/依赖闭包/单核进程取证——
 *      face 树 pi-agent-core/better-sqlite3 == runtime 精确版 + prebuilds Node-API 口径
 *      （交付面 skip 档，gate deps 步刷入后 unset 轮照验）；交付树 resources/app/bin/
 *      opencode.exe 缺位 + face/根树 @opencode-ai 缺位 + serve-entry 零旧内核 spawn
 *      符号 + asar-src version == stack-lock deliveredPackage（照跑，清退已收口）。
 *
 * 口径：纯文档+文件面机检，零端口零网络零模型额度，与 cwd 无关（import.meta.url 锚定）。
 *      I6b 需本机 runtime/node_modules/typescript（构建工具，非网络）；tsc 退出非 0 即
 *      具名破线，绝不静默跳过。
 * 交付面跳过（2026-11-20 R2 混合门禁，业主批）：平推批内（不打包、交付暂存区冻结）
 *      设 `JUSCITE_B9_DELIVERY=skip` 显式跳过交付面档——I6 交付盘两面（文件集/字节全等）、
 *      I6b（HEAD 新鲜度 tsc 重构建）、I7 全家（分发产物实算/时序/zip 内嵌/I7b）——
 *      输出具名 SKIP 标注，不留暗门；阶段末「产物同步+b9 全绿」时 unset 该 env 全量复核。
 *      staging 侧纪律（I6/asar-src 同源、I6/时代标记）不受 env 影响，照跑。
 * 用法：node probes/probe-b9-consistency.mjs   （全绿 exit 0；破线 exit 1 逐条列明）
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, createReadStream, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const failures = [];
let checks = 0;
let skips = 0;
const B9_DELIVERY_SKIP = process.env.JUSCITE_B9_DELIVERY === 'skip';
function check(id, desc, ok, detail = '') {
  checks++;
  if (!ok) failures.push(`[${id}] ${desc}${detail ? ` — ${detail}` : ''}`);
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${id}: ${desc}${detail && !ok ? ` | ${detail}` : ''}`);
}
function skip(id, desc) {
  skips++;
  console.log(`  SKIP ${id}: ${desc}（JUSCITE_B9_DELIVERY=skip——平推批内交付面冻结，阶段末产物同步后 unset 全绿复核）`);
}

// ---------------------------------------------------------------- I1 清单 ✔ 行证据链
console.log('I1) feature-checklist ✔ 行 → 探针证据');
{
  const text = read('docs/feature-checklist.md');
  const lines = text.split(/\r?\n/);
  // 2026-12-03 业主裁：verify.ps1 -TestRun 分支（会搬移/删除真实 %APPDATA%\Juscite 并
  // 按进程名强杀）连同其专用守卫 probe-b9-verify.mjs 一并删除；壳侧 ✔ 行的证据锚改为
  // 锚行文字 + VERIFICATION.md 在位，不再依赖已删文件。
  const internalVerifExists = existsSync(join(ROOT, 'docs', 'internal', 'VERIFICATION.md'));
  if (B9_DELIVERY_SKIP && !internalVerifExists) {
    skip('I1/internal-verification', 'docs/internal/VERIFICATION.md 缺位（public 仓 denyPaths 排除；改以 feature-checklist 锚行与 docs/verification.md 守卫）');
  }
  const hasAnchor =
    text.includes('[壳]/[资源] 行 ✔ 的证据锚') &&
    (internalVerifExists || (B9_DELIVERY_SKIP && existsSync(join(ROOT, 'docs', 'verification.md'))));
  const ANCHOR_ELIGIBLE = new Set(['E', 'G', 'H', 'I', 'J', 'L']); // [壳]/[资源] 侧章节
  let sec = null;
  let viaProbe = 0;
  let viaAnchor = 0;
  const rows = [];
  for (const line of lines) {
    const h = line.match(/^## ([A-Z])\./);
    if (h) { sec = h[1]; continue; }
    if (sec === null || sec === 'M') continue;
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((s) => s.trim());
    if (cells.length !== 4) continue; // 表头/分隔行/异形行不计
    const mark = cells[3];
    const m = mark.includes('✔') ? '✔' : mark.includes('◆') ? '◆' : mark.includes('◉') ? '◉' : null;
    if (m) rows.push({ sec, id: cells[0], mark: m, line });
  }
  for (const r of rows.filter((r) => r.mark === '✔')) {
    const tokens = [...r.line.matchAll(/probe-[a-z0-9][a-z0-9-]*/gi)].map((m) => m[0]);
    if (tokens.length > 0) {
      const missing = tokens.filter((t) => !existsSync(join(ROOT, 'probes', `${t}.mjs`)));
      check(`I1/${r.id}`, `✔ 行具名探针可解析`, missing.length === 0, missing.length ? `探针文件不存在: ${missing.join(', ')}` : tokens.join(', '));
      if (missing.length === 0) viaProbe++;
    } else if (ANCHOR_ELIGIBLE.has(r.sec)) {
      check(`I1/${r.id}`, `✔ 行走 [壳] 侧证据锚（VERIFICATION §2/§7）`, hasAnchor);
      if (hasAnchor) viaAnchor++;
    } else {
      check(`I1/${r.id}`, `✔ 行必须具名探针`, false, '行内无 probe-*.mjs 引用且非 [壳]/[资源] 章节');
    }
  }
  check('I1/∑', `✔ 行证据链覆盖（探针具名 ${viaProbe} + 壳侧锚 ${viaAnchor}）`, viaProbe + viaAnchor > 0);
}

// ---------------------------------------------------------------- I2 defect-probe-map 覆盖 B2-B9
console.log('I2) defect-probe-map 覆盖 probe-b{2..9}-*.mjs 全量');
{
  const mapText = read('docs/defect-probe-map.md');
  const files = readdirSync(join(ROOT, 'probes')).filter((f) => /^probe-b[2-9]-.*\.mjs$/.test(f)).sort();
  check('I2/n', `B2-B9 批次探针文件在位（${files.length} 个）`, files.length >= 20, files.join(', '));
  for (const f of files) {
    check(`I2/${f}`, `defect-probe-map 含 ${f.replace(/\.mjs$/, '')}`, mapText.includes(f.replace(/\.mjs$/, '')));
  }
}

// ---------------------------------------------------------------- I3 SPEC 勘误在案
console.log('I3) SPEC 勘误台账在档');
{
  const spec = read('docs/spec-shim-runtime.md');
  const n = (spec.match(/勘误/g) || []).length;
  check('I3/勘误条数', `SPEC dated 勘误 ≥3 处（现 ${n}）`, n >= 3);
  check('I3/SE-01', `SE-01（delta=增量勘误，FIX-02 依据）在档`, spec.includes('SE-01'));
  check('I3/B9', `B9 账实互查注记在档（child/EXACT-NAME/审批落位/P2 stub/限流接线）`, spec.includes('2026-11-16 B9'));
}

// ---------------------------------------------------------------- I4 清单统计算术
console.log('I4) feature-checklist 统计行 == 机检重算');
let recount = null;
{
  const text = read('docs/feature-checklist.md');
  const lines = text.split(/\r?\n/);
  let sec = null;
  const cnt = { '✔': 0, '◆': 0, '◉': 0, '🗑': 0, rows: 0, mRows: 0 };
  let inM = false;
  for (const line of lines) {
    const h = line.match(/^## ([A-Z])\./);
    if (h) { sec = h[1]; inM = h[1] === 'M'; continue; }
    if (!line.trim().startsWith('|')) continue;
    if (/^\|[-\s|]+\|$/.test(line.trim())) continue;
    if (inM) {
      const mc = line.split(/(?<!\\)\|/).slice(1, -1).map((s) => s.trim());
      if (mc.length === 3 && /^M\d+$/.test(mc[0])) cnt.mRows++; // M 数据行（跳过表头/分隔行）
      continue;
    }
    if (sec === null) continue;
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((s) => s.trim());
    if (cells.length !== 4) continue;
    const mark = cells[3];
    // 批6-04（#18）：🗑 = 退役行（圈定砍，行内注记退役批次与承接），计入总行数
    const m = mark.includes('✔') ? '✔' : mark.includes('◆') ? '◆' : mark.includes('◉') ? '◉' : mark.includes('🗑') ? '🗑' : null;
    if (m) { cnt[m]++; cnt.rows++; }
  }
  recount = cnt;
  const statsLine = lines.find((l) => /合计\s*\*\*\d+\s*行\*\*/.test(l));
  check('I4/统计行在位', `统计行存在且含三元组`, !!statsLine && /✔\s*\d+\s*\/\s*◆\s*\d+\s*\/\s*◉\s*\d+/.test(statsLine ?? ''), statsLine ?? 'missing');
  const m = (statsLine ?? '').match(/✔\s*(\d+)\s*\/\s*◆\s*(\d+)\s*\/\s*◉\s*(\d+)(?:\s*\/\s*🗑\s*(\d+))?/) ?? [];
  const stated = { '✔': Number(m[1] ?? NaN), '◆': Number(m[2] ?? NaN), '◉': Number(m[3] ?? NaN), '🗑': Number(m[4] ?? 0) };
  const statedTotal = Number(((statsLine ?? '').match(/合计\s*\*\*(\d+)\s*行\*\*/) ?? [])[1] ?? NaN);
  check('I4/✔', `统计 ✔=${stated['✔']} == 重算 ${cnt['✔']}`, stated['✔'] === cnt['✔']);
  check('I4/◆', `统计 ◆=${stated['◆']} == 重算 ${cnt['◆']}`, stated['◆'] === cnt['◆']);
  check('I4/◉', `统计 ◉=${stated['◉']} == 重算 ${cnt['◉']}`, stated['◉'] === cnt['◉']);
  check('I4/🗑', `统计 🗑=${stated['🗑']} == 重算 ${cnt['🗑']}（批6-04 退役行计数）`, stated['🗑'] === cnt['🗑']);
  check('I4/总行', `统计总行 ${statedTotal} == 重算 ${cnt.rows + cnt.mRows}（A-L ${cnt.rows} + M ${cnt.mRows}）`, statedTotal === cnt.rows + cnt.mRows);
}

// ---------------------------------------------------------------- I5 交付数字三账互核
console.log('I5) HANDOFF/VERIFICATION/verify.ps1 交付数字互核');
{
  const distDirExists = existsSync(join(ROOT, 'packaging/out/dist'));
  if (B9_DELIVERY_SKIP && !distDirExists) {
    skip('I5/dist', 'packaging/out/dist 分发产物缺位（gitignored 交付暂存区未出包）');
  } else {
    // 分发产物在位
    for (const f of ['packaging/out/dist/Juscite-Setup-0.9.0-x64.exe', 'packaging/out/dist/Juscite-0.9.0-win-x64.zip']) {
      check(`I5/dist`, `${f} 在位`, existsSync(join(ROOT, f)));
    }
  }
  const handoffExists = existsSync(join(ROOT, 'docs/internal/HANDOFF.md'));
  const verifExists = existsSync(join(ROOT, 'docs/internal/VERIFICATION.md'));
  const skipDeliveryDocs = B9_DELIVERY_SKIP && (!handoffExists || !verifExists);
  const handoff = skipDeliveryDocs ? null : read('docs/internal/HANDOFF.md');
  // 哈希基线行数 == HANDOFF 记载
  const hashLines = read('tools/integrity-hashes.txt').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (skipDeliveryDocs) {
    skip('I5/delivery-docs', 'docs/internal/HANDOFF.md / VERIFICATION.md 缺位（public 仓 denyPaths 排除；仅跳过内部交付文档对账子项，GATES_FULL=1 仍严格要求在位）');
  } else {
    const statedN = Number((handoff.match(/(\d+)\s*项关键文件哈希/) ?? [])[1] ?? NaN);
    check('I5/基线行数', `HANDOFF「${statedN} 项关键文件哈希」== integrity-hashes.txt ${hashLines.length} 行`, statedN === hashLines.length);
  }
  // opencode.exe 历史分发记录三账互核（#165 S4R 2026-11-30：旧生产件要求退役——
  // 历史记录（packaging/hashes==HANDOFF==SPEC 前缀）就地保全互核；盘上在位仅允许
  // 历史批交付树遗留且==历史基线（第 6 步重打包清出），缺位=清退达成）
  const baseline = (read('packaging/hashes/opencode.exe.sha256').match(/^([0-9a-f]{64})\b/m) ?? [])[1];
  const specText = read('docs/spec-shim-runtime.md');
  check('I5/基线在位', `packaging/hashes/opencode.exe.sha256（历史分发记录）形状合法`, /^[0-9a-f]{64}$/.test(baseline ?? ''), baseline ?? 'missing');
  if (!skipDeliveryDocs) {
    const handoffHash = (handoff.match(/SHA-256 `([0-9a-f]{64})`/) ?? [])[1];
    check('I5/HANDOFF一致', `HANDOFF §2 历史哈希 == 历史基线`, handoffHash === baseline, `${handoffHash} vs ${baseline}`);
  }
  check('I5/SPEC一致', `SPEC §10 历史基线前缀在档`, specText.includes((baseline ?? '').slice(0, 8)));
  const exePath = join(ROOT, 'packaging/out/app-dir/resources/app/bin/opencode.exe');
  if (existsSync(exePath)) {
    const h = createHash('sha256');
    // streaming hash（211MB 不入内存）；结果 Promise 化后并入断言
    await new Promise((resolve) => {
      const rs = createReadStream(exePath);
      rs.on('data', (d) => h.update(d));
      rs.on('end', resolve);
      rs.on('error', () => resolve());
    });
    const actual = h.digest('hex');
    check('I5/盘上实算', `盘上 opencode.exe（历史批遗留）SHA-256 == 历史基线（第 6 步重打包清出）`, actual === baseline, `${actual.slice(0, 16)}… vs ${baseline.slice(0, 16)}…`);
  } else {
    check('I5/盘上实算', `交付树无 opencode.exe（旧内核二进制清退达成）`, true, 'absent - retired (#165 S4R)');
  }
  // verify.ps1 重锚哈希 == VERIFICATION §7
  const verifyPs1 = read('tools/verify.ps1');
  const expected = [...verifyPs1.matchAll(/Sha256 = '([0-9a-f]{64})'/g)].map((m) => m[1]);
  check('I5/verify锚点数', `verify.ps1 $expectedArtifacts 含 2 条哈希`, expected.length === 2, String(expected.length));
  if (!skipDeliveryDocs) {
    const verif = read('docs/internal/VERIFICATION.md');
    for (const hpx of expected) {
      check(`I5/VERIF-${hpx.slice(0, 8)}`, `VERIFICATION §7 载同一重锚哈希 ${hpx.slice(0, 12)}…`, verif.includes(hpx));
    }
    check('I5/VERIF-r2节', `VERIFICATION r2 现态节在位`, verif.includes('## 7. r2 现行交付态'));
  }
}

// ---------------------------------------------------------------- I6 src↔交付盘一致性（B9-2 复核轮增补）
console.log('I6) runtime/dist ↔ 交付盘 app-dir unpacked dist 一致性');
// 本档因 B9-2 复核坐实的最大账实错位而设：交付盘 dist 停在 B1 时代（13 文件）
// 而 B2-B7 全部入账、哈希基线被 -RegenerateHashes 重锚到旧树——绿检不再保护
// src↔盘一致性。本档把该面固化成机检。
/** 递归读树 → Map<relPath, Buffer>（I6/I7b 共用） */
const listRel = (root) => {
  const out = new Map(); // relPath -> Buffer
  const walk = (dir, prefix) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name);
      const rel = `${prefix}${ent.name}`;
      if (ent.isDirectory()) walk(full, `${rel}/`);
      else out.set(rel, readFileSync(full));
    }
  };
  walk(root, '');
  return out;
};
const srcDistGlobal = existsSync(join(ROOT, 'runtime', 'dist')) ? listRel(join(ROOT, 'runtime', 'dist')) : new Map();
{
  if (srcDistGlobal.size === 0) {
    // gitignored build output: absent dist is a NAMED failure, never a crash
    check('I6/前置', 'runtime/dist 在位（gitignored 构建产物；先跑 tsc -p runtime/tsconfig.json）', false, join(ROOT, 'runtime/dist'));
  }
  const srcDist = srcDistGlobal;
  const shipRoot = join(ROOT, 'packaging/out/app-dir/resources/app.asar.unpacked/juscite/dist');
  if (!existsSync(shipRoot) && !B9_DELIVERY_SKIP) {
    check('I6/前置', '交付盘 app-dir unpacked dist 在位（packaging/out 为 gitignored 交付暂存区）', false, shipRoot);
  }
  const shipDist = existsSync(shipRoot) ? listRel(shipRoot) : new Map();
  const srcKeys = [...srcDist.keys()].sort();
  const shipKeys = [...shipDist.keys()].sort();
  if (B9_DELIVERY_SKIP) {
    skip('I6/文件集', `盘上 dist 文件集 == runtime/dist（src=${srcKeys.length} ship=${shipKeys.length}）——交付盘面`);
    skip('I6/字节全等', `盘上 dist 逐文件字节 == runtime/dist（${srcKeys.length} 文件）——交付盘面`);
  } else {
    check('I6/文件集', `盘上 dist 文件集 == runtime/dist（src=${srcKeys.length} ship=${shipKeys.length}）`,
      JSON.stringify(srcKeys) === JSON.stringify(shipKeys),
      srcKeys.length !== shipKeys.length
        ? `仅src有=${srcKeys.filter((k) => !shipDist.has(k)).slice(0, 6)} 仅盘有=${shipKeys.filter((k) => !srcDist.has(k)).slice(0, 6)}`
        : '');
    if (JSON.stringify(srcKeys) === JSON.stringify(shipKeys)) {
      const mismatch = srcKeys.filter((k) => Buffer.compare(srcDist.get(k), shipDist.get(k)) !== 0);
      check('I6/字节全等', `盘上 dist 逐文件字节 == runtime/dist（${srcKeys.length} 文件）`, mismatch.length === 0, mismatch.slice(0, 6).join(', '));
    }
  }
  // 时代标记：B2-S2 各批的现时代码符号必须能在盘上 dist 命中（旧树重锚即红）。
  // #165 S2 换核重锚（2026-11-29）：旧内核委托四件（opencode-runtime/
  // opencode-client/opencode-delegate/codex-delegate）随生产清退删除，其时代
  // 标记（B2-2 approvalPark/B2-4 toolResultsDone/B3-5 seedPrompt/B7
  // modelCatalog/B7-2 delegation）随文件退役——新核等价标记改锚
  // delegate/pi-delegate.js（Pi 单核符号；旧标记清单见 git 历史）。
  const markers = [
    ['S2-core', 'delegate/pi-delegate.js', 'pi-agent-core'],
    ['S2-provider', 'delegate/pi-delegate.js', 'createProvider'],
    ['S2-settle', 'delegate/pi-delegate.js', 'finalAssistant'],
    ['S2-inject', 'delegate/pi-delegate.js', 'PLAN_MODE_INSTRUCTION'],
    ['B5', 'server/http-server.js', 'memoryStore'], // B5 时代标记原为 'knowledge'，2026-11-24 #120 知识库清退后随库退役，改用同批 C1 memoryStore
    ['S2-setoutbound', 'server/http-server.js', 'setPiOutboundGate'],
  ];
  for (const [era, file, marker] of markers) {
    if (B9_DELIVERY_SKIP) {
      // #165 S2：标记检查随交付面冻结批内跳过（与 I6/文件集同一交付盘纪律）——
      // 交付树 app-dir unpacked dist 由 gate 链 repack 刷新，源码轮次之间冻结；
      // 标记（现锚 delegate/pi-delegate.js 新核符号）在阶段末 unset 全量复核轮
      // 对刷新后的交付树逐条照验。
      skip(`I6/标记-${era}`, `盘上 ${file} 含 ${era} 标记 ${marker}——交付盘面`);
      continue;
    }
    const body = shipDist.get(file)?.toString('utf8') ?? '';
    check(`I6/标记-${era}`, `盘上 ${file} 含 ${era} 标记 ${marker}`, body.includes(marker));
  }
  // 重打源树同源（asar 内容来自 asar-src）
  const asarDistRoot = join(ROOT, 'packaging/out/asar-src/juscite/dist');
  if (B9_DELIVERY_SKIP && !existsSync(asarDistRoot)) {
    skip('I6/asar-src同源', 'packaging/out/asar-src/juscite/dist 缺位（gitignored 交付暂存区未建）');
  } else {
    const reSrc = listRel(asarDistRoot);
    const reKeys = [...reSrc.keys()].sort();
    check('I6/asar-src同源', `asar-src/juscite/dist 文件集 == runtime/dist`, JSON.stringify(reKeys) === JSON.stringify(srcKeys),
      `asar-src=${reKeys.length} src=${srcKeys.length}`);
  }

  // ---- I6b: delivered dist ↔ HEAD source freshness ----
  // The B9-2 defect had two halves: delivery drifted from dist AND dist itself
  // was the B1-era build (so a delivery↔dist self-consistent old pair would
  // still look green). A temp tsc build from HEAD source must reproduce
  // runtime/dist byte-for-byte.
  if (B9_DELIVERY_SKIP) {
    skip('I6b', '交付盘 dist ↔ HEAD 源码新鲜度（tsc 重构建逐字节对账）——交付面');
  } else {
  const tscCli = join(ROOT, 'runtime/node_modules/typescript/bin/tsc');
  if (!existsSync(tscCli)) {
    check('I6b/tsc', 'runtime/node_modules/typescript 在位（构建期工具）', false, tscCli);
  } else {
    const out = mkdtempSync(join(tmpdir(), 'juscite-b9-i6b-'));
    try {
      const r = spawnSync(process.execPath, [tscCli, '-p', join(ROOT, 'runtime/tsconfig.json'), '--outDir', out], {
        cwd: join(ROOT, 'runtime'),
        encoding: 'utf8',
        timeout: 300_000,
      });
      check('I6b/tsc', 'HEAD 源码 tsc 构建成功（exit 0）', r.status === 0,
        `exit=${r.status} ${String(r.stderr ?? '').slice(0, 200)}`);
      if (r.status === 0) {
        // 复刻正式构建链第三步（runtime package.json build）：#189 起执行体随构建复制进 dist，
        // fresh 面不复制则与 dist 恒差一件（tools/sandbox_executor.py）。
        mkdirSync(join(out, 'tools'), { recursive: true });
        copyFileSync(join(ROOT, 'runtime/src/tools/sandbox_executor.py'), join(out, 'tools/sandbox_executor.py'));
        const fresh = listRel(out);
        const freshKeys = [...fresh.keys()].sort();
        check('I6b/文件集', `HEAD 新构建文件集 == runtime/dist（fresh=${freshKeys.length} dist=${srcKeys.length}）`,
          JSON.stringify(freshKeys) === JSON.stringify(srcKeys),
          `仅fresh=${freshKeys.filter((k) => !srcDist.has(k)).slice(0, 6)} 仅dist=${srcKeys.filter((k) => !fresh.has(k)).slice(0, 6)}`);
        if (JSON.stringify(freshKeys) === JSON.stringify(srcKeys)) {
          const stale = srcKeys.filter((k) => Buffer.compare(fresh.get(k), srcDist.get(k)) !== 0);
          check('I6b/字节全等', `runtime/dist 与 HEAD 源码新构建逐字节全等（${srcKeys.length} 文件）——dist 未陈旧`,
            stale.length === 0, stale.slice(0, 6).join(', '));
        }
      }
    } finally {
      try { rmSync(out, { recursive: true, force: true }); } catch { /* disposable */ }
    }
  }
  }
}

// Boot is additional to the original tsc tree, so verify its derivation separately.
if (B9_DELIVERY_SKIP) {
  skip('I6c', '启动构建件源码新鲜度（独立 write:false 重算）——交付面');
} else {
  for (const face of ['packaging/out/asar-src/juscite', 'packaging/out/app-dir/resources/app.asar.unpacked/juscite']) {
    const result = spawnSync(process.execPath, [join(ROOT, 'packaging/scripts/bundle-runtime-cli.mjs'), join(ROOT, face), '--check'], {
      cwd: ROOT, encoding: 'utf8', timeout: 300_000,
    });
    check('I6c/boot新鲜度', `${face}/boot 与当前编译树独立重算逐字节同源`, result.status === 0,
      String(result.stderr || result.stdout).slice(-600));
  }
}

// ---------------------------------------------------------------- I7 分发产物内嵌同源（B9-2 复核轮增补）
console.log('I7) 分发产物（NSIS/zip）内嵌 app.asar 与盘上同源');
if (B9_DELIVERY_SKIP) {
  skip('I7', '分发产物全家：asar/zip/exe 实算==VERIFICATION §7 + mtime 时序 + zip 内嵌 app.asar 流式同源 + I7b zip 内解包 dist 逐字节——交付面');
} else {
  const shaFile = (file) => {
    const h = createHash('sha256');
    return new Promise((resolve, reject) => {
      const rs = createReadStream(file);
      rs.on('data', (d) => h.update(d));
      rs.on('end', () => resolve(h.digest('hex')));
      rs.on('error', reject);
    });
  };
  const asarPath = join(ROOT, 'packaging/out/app-dir/resources/app.asar');
  const zipPath = join(ROOT, 'packaging/out/dist/Juscite-0.9.0-win-x64.zip');
  const exePath = join(ROOT, 'packaging/out/dist/Juscite-Setup-0.9.0-x64.exe');
  const verif = read('docs/internal/VERIFICATION.md');
  const asarSha = existsSync(asarPath) ? await shaFile(asarPath) : '';
  const zipSha = existsSync(zipPath) ? await shaFile(zipPath) : '';
  const exeSha = existsSync(exePath) ? await shaFile(exePath) : '';
  check('I7/asar实算', `盘上 app.asar 实算 SHA-256 == VERIFICATION §7 记载`, /^[0-9a-f]{64}$/.test(asarSha) && verif.includes(asarSha),
    `${asarSha.slice(0, 16)}…`);
  check('I7/zip实算', `便携 zip 实算 SHA-256 == VERIFICATION §7 记载`, /^[0-9a-f]{64}$/.test(zipSha) && verif.includes(zipSha),
    `${zipSha.slice(0, 16)}…`);
  check('I7/exe实算', `NSIS 安装包实算 SHA-256 == VERIFICATION §7 记载`, /^[0-9a-f]{64}$/.test(exeSha) && verif.includes(exeSha),
    `${exeSha.slice(0, 16)}…`);
  // provenance ordering: repack the asar FIRST, then build artifacts
  try {
    const asarAt = statSync(asarPath).mtimeMs;
    check('I7/时序', '两分发产物 mtime ≥ app.asar mtime（先重打后出包，防陈旧内嵌）',
      statSync(zipPath).mtimeMs >= asarAt && statSync(exePath).mtimeMs >= asarAt,
      `asar=${new Date(asarAt).toISOString()} zip=${new Date(statSync(zipPath).mtimeMs).toISOString()} exe=${new Date(statSync(exePath).mtimeMs).toISOString()}`);
  } catch (err) {
    check('I7/时序', '分发产物/app.asar 均在位可 stat', false, String(err).slice(0, 160));
  }
  // the portable zip embeds the exact same app.asar (streamed from the entry)
  try {
    const requireTools = createRequire(join(ROOT, '..', '.tools', 'package.json'));
    const unzipper = requireTools('unzipper');
    const dir = await unzipper.Open.file(zipPath);
    const entry = dir.files.find((f) => /^resources\/app\.asar$/.test(f.path) || /(^|\/)app\.asar$/.test(f.path));
    if (!entry) {
      check('I7/zip内嵌', '便携 zip 内含 resources/app.asar', false, 'entry missing');
    } else {
      const h = createHash('sha256');
      await new Promise((resolve, reject) => {
        const s = entry.stream();
        s.on('data', (c) => h.update(c));
        s.on('end', resolve);
        s.on('error', reject);
      });
      const embedded = h.digest('hex');
      check('I7/zip内嵌', '便携 zip 内嵌 app.asar 流式 SHA-256 == 盘上 app.asar（分发包与重打态同源）',
        embedded === asarSha, `${embedded.slice(0, 16)}… vs ${asarSha.slice(0, 16)}…`);
      // I7b: the UNPACKED dist inside the zip is the tree that actually loads at
      // runtime (juscite is an unpack-dir). Outer-hash agreement alone cannot
      // prove it - compare the delivered file set and every byte.
      const sdist = srcDistGlobal; // runtime/dist（I6 同源）
      const zipDist = new Map();
      for (const f of dir.files) {
        if (f.type !== 'File') continue;
        const m = /^resources\/app\.asar\.unpacked\/juscite\/dist\/(.+)$/.exec(f.path);
        if (!m) continue;
        const chunks = [];
        await new Promise((resolve, reject) => {
          const s = f.stream();
          s.on('data', (c) => chunks.push(Buffer.from(c)));
          s.on('end', resolve);
          s.on('error', reject);
        });
        zipDist.set(m[1], Buffer.concat(chunks));
      }
      const zipKeys = [...zipDist.keys()].sort();
      const srcKeys2 = [...sdist.keys()].sort();
      check('I7b/zip解包面', `zip 内 app.asar.unpacked/juscite/dist 文件集 == runtime/dist（zip=${zipKeys.length} src=${srcKeys2.length}）`,
        JSON.stringify(zipKeys) === JSON.stringify(srcKeys2),
        `仅zip=${zipKeys.filter((k) => !sdist.has(k)).slice(0, 6)} 仅src=${srcKeys2.filter((k) => !zipDist.has(k)).slice(0, 6)}`);
      if (JSON.stringify(zipKeys) === JSON.stringify(srcKeys2)) {
        const diff2 = srcKeys2.filter((k) => Buffer.compare(zipDist.get(k), sdist.get(k)) !== 0);
        check('I7b/zip字节', `zip 内解包 dist 逐文件字节 == runtime/dist（${srcKeys2.length} 文件，原编译树与兼容入口）`,
          diff2.length === 0, diff2.slice(0, 6).join(', '));
      }
      const bootEntry = dir.files.find(f => f.path === 'resources/app.asar.unpacked/juscite/boot/serve-entry.js');
      check('I7c/zip启动件', 'zip 含独立 boot 启动件', Boolean(bootEntry));
      if (bootEntry) {
        const bootBytes = await bootEntry.buffer();
        const installedBoot = readFileSync(join(ROOT, 'packaging/out/app-dir/resources/app.asar.unpacked/juscite/boot/serve-entry.js'));
        check('I7c/zip启动字节', 'zip 内实际 boot 启动件与已核源码新鲜度的盘上构建件逐字节全等', bootBytes.equals(installedBoot));
      }
    }
  } catch (err) {
    check('I7/zip内嵌', '便携 zip 内嵌 asar 可读（unzipper @ 工作区 .tools）', false, String(err).slice(0, 200));
  }
}

// ---------------------------------------------------------------- I8 Pi 单核交付面（#165 S6：出厂验收对 Pi）
// 口径（方案 §6）：出厂验收改对 Pi 包路径、版本、依赖闭包与单核进程取证。候选闭包面
//（face 树 Pi/bs3）由 gate 链 deps 步刷入，交付面批内 skip（同 I6/I7 纪律）；旧件缺位、
// 单核静态符号、交付包版本对账不受 env 影响，照跑（现在就应绿——清退已收口）。
console.log('I8) Pi 单核交付面（包路径/版本/依赖闭包/旧件缺位/单核静态）');
{
  const runtimePkg = JSON.parse(read(join('runtime', 'package.json'), 'utf8'));
  const piPin = runtimePkg.dependencies?.['@earendil-works/pi-agent-core'];
  const bs3Pin = runtimePkg.dependencies?.['better-sqlite3'];
  const faceNM = join(ROOT, 'packaging/out/asar-src/juscite/node_modules');
  const facePiPkg = join(faceNM, '@earendil-works/pi-agent-core/package.json');
  const faceBs3Pkg = join(faceNM, 'better-sqlite3/package.json');
  const faceBs3Pre = join(faceNM, 'better-sqlite3/prebuilds/win32-x64.node');
  if (B9_DELIVERY_SKIP) {
    skip('I8/facePi', `face 树 pi-agent-core == runtime 精确版（${piPin}）——交付面（gate deps 步刷入后 unset 轮照验）`);
    skip('I8/faceBs3', `face 树 better-sqlite3 == runtime 精确版（${bs3Pin}）+ prebuilds/win32-x64.node 在位——交付面`);
  } else {
    if (!existsSync(facePiPkg)) {
      check('I8/facePi', 'face 树 pi-agent-core 在位（候选生产依赖闭包已换入）', false, 'missing ' + facePiPkg);
    } else {
      const facePiVer = JSON.parse(readFileSync(facePiPkg, 'utf8')).version;
      check('I8/facePi', `face 树 pi-agent-core == runtime 精确版`, facePiVer === piPin, `${facePiVer} vs ${piPin}`);
    }
    const faceBs3Ok = existsSync(faceBs3Pkg) && existsSync(faceBs3Pre);
    if (!faceBs3Ok) {
      check('I8/faceBs3', 'face 树 better-sqlite3 候选闭包形态在位（13.2.0+prebuilds）', false,
        `pkg=${existsSync(faceBs3Pkg)} prebuilds=${existsSync(faceBs3Pre)}`);
    } else {
      const faceBs3Ver = JSON.parse(readFileSync(faceBs3Pkg, 'utf8')).version;
      check('I8/faceBs3', 'face 树 better-sqlite3 == runtime 精确版 + prebuilds/win32-x64.node 在位（Node-API 候选闭包）',
        faceBs3Ver === bs3Pin, `v${faceBs3Ver} vs ${bs3Pin}`);
    }
  }
  // 旧件缺位（清退断言；照跑）：交付树 resources/app/bin/opencode.exe（历史嵌入 sidecar，
  // S6 清出）+ face/根树 @opencode-ai 子树
  const legacyExe = join(ROOT, 'packaging/out/app-dir/resources/app/bin/opencode.exe');
  check('I8/legacyExe', '交付树 resources/app/bin/opencode.exe 缺位（旧内核二进制清退达成）', !existsSync(legacyExe),
    existsSync(legacyExe) ? 'still present' : 'absent');
  const sdkDirs = [
    join(faceNM, '@opencode-ai'),
    join(ROOT, 'packaging/out/asar-src/node_modules/@opencode-ai'),
  ].filter((d) => existsSync(d));
  check('I8/sdkAbsent', '打包树 face/根树 @opencode-ai 子树缺位（SDK 零在位）', sdkDirs.length === 0,
    sdkDirs.length ? sdkDirs.join(', ') : 'absent ×2');
  // 单核静态：实际 boot serve-entry 无旧内核 spawn 符号（生产启动仅接 Pi）。
  // 注释行过滤——S2 退役注记（// 行）保留旧键字样属诊断通道记档，非活代码。
  const sePath = join(ROOT, 'packaging/out/asar-src/juscite/boot/serve-entry.js');
  const legacySyms = ['OpencodeSidecar', 'JUSCITE_OPENCODE_BIN', 'OPENCODE_PROVIDER_', 'opencode-runtime'];
  if (existsSync(sePath)) {
    const seBody = readFileSync(sePath, 'utf8').split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
    const hits = legacySyms.filter((s) => seBody.includes(s));
    check('I8/singleCore', 'serve-entry（包内真实入口）零旧内核 spawn 符号（活代码过滤注释后；单执行核心静态取证）', hits.length === 0,
      hits.length ? hits.join(', ') : 'clean');
  } else if (B9_DELIVERY_SKIP) {
    const fallbackSe = existsSync(join(ROOT, 'runtime/dist/cli/serve-entry.js'))
      ? join(ROOT, 'runtime/dist/cli/serve-entry.js')
      : join(ROOT, 'runtime/src/cli/serve-entry.ts');
    const seBody = readFileSync(fallbackSe, 'utf8').split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l)).join('\n');
    const hits = legacySyms.filter((s) => seBody.includes(s));
    check('I8/singleCore', 'serve-entry（源码/构建入口）零旧内核 spawn 符号（活代码过滤注释后；单执行核心静态取证）', hits.length === 0,
      hits.length ? hits.join(', ') : 'clean');
    skip('I8/singleCore-staged', 'packaging/out/asar-src/juscite/boot/serve-entry.js 缺位（gitignored 交付暂存区未建）');
  } else {
    check('I8/singleCore', '包内 serve-entry 在位', false, sePath);
  }
  // 交付包版本对账（照跑）：asar-src package.json == stack-lock deliveredPackage
  const asarPkgPath = join(ROOT, 'packaging/out/asar-src/package.json');
  const lock = JSON.parse(read(join('tools/stack-lock.json'), 'utf8'));
  if (existsSync(asarPkgPath)) {
    const asarPkgVer = JSON.parse(readFileSync(asarPkgPath, 'utf8')).version;
    check('I8/deliveredPkg', 'asar-src version == stack-lock.product.deliveredPackage（SL-3 同口径）',
      asarPkgVer === lock.product.deliveredPackage, `${asarPkgVer} vs ${lock.product.deliveredPackage}`);
  } else if (B9_DELIVERY_SKIP) {
    const shellPkgVer = JSON.parse(read(join('shell-source/package.json'), 'utf8')).version;
    check('I8/deliveredPkg', 'shell-source version == stack-lock.product.deliveredPackage（SL-3 同口径）',
      shellPkgVer === lock.product.deliveredPackage, `${shellPkgVer} vs ${lock.product.deliveredPackage}`);
    skip('I8/deliveredPkg-staged', 'packaging/out/asar-src/package.json 缺位（gitignored 交付暂存区未建）');
  } else {
    const asarPkgVer = JSON.parse(read(join('packaging/out/asar-src/package.json'), 'utf8')).version;
    check('I8/deliveredPkg', 'asar-src version == stack-lock.product.deliveredPackage（SL-3 同口径）',
      asarPkgVer === lock.product.deliveredPackage, `${asarPkgVer} vs ${lock.product.deliveredPackage}`);
  }
}

// ---------------------------------------------------------------- 汇总
console.log('');
if (failures.length > 0) {
  console.error(`PROBE FAIL [B9-consistency]: 账实互查不变量破线 ${failures.length}/${checks} —— 四本账已脱同步：`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
const skipNote = skips > 0 ? `；skip=${skips} 档（JUSCITE_B9_DELIVERY=skip，交付面批内显式跳过）` : '';
console.log(`REGRESS-GUARD PASS [B9-consistency]: 账实四方互查不变量全绿（${checks} checks${skipNote}：I1 ✔行证据链 / I2 映射覆盖 B2-B9 / I3 SPEC 勘误在案 / I4 统计算术 / I5 交付数字互核 / I6 src↔交付盘一致性 / I6b 交付盘↔HEAD 源码新鲜度 / I7 分发包内嵌同源+I7b zip 内解包 dist 逐字节 / I8 Pi 单核交付面）——账实同步在位`);
process.exit(0);
