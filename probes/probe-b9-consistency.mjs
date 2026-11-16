#!/usr/bin/env node
/**
 * probe-b9-consistency — B9 账实四方互查机检守卫（ROADMAP B9 行「账实同步四方互查」）。
 *
 * 四本账：SPEC(docs/spec-shim-runtime.md) / 功能清单(docs/feature-checklist.md) /
 *   交付说明(docs/HANDOFF.md + docs/VERIFICATION.md) / 改进记录(docs/improvement-log.md)。
 * 本探针把互查的关键不变量固化成机检（全绿 = 账实同步仍在，文档改坏即红）：
 *
 *   I1 清单 ✔ 行证据链：feature-checklist.md 每个 ✔ 行必须能指向探针证据——
 *      行内具名 probe-*.mjs（token 逐一解析到 probes/ 下真实文件），或属 [壳]/[资源] 侧
 *      （行号前缀 E/G/H/I/J/L，壳 bundle 换核零影响自动保留）且头部证据锚行在位
 *      （锚=VERIFICATION §2/§7 组装对账 + probe-b9-verify -TestRun 打包态守卫）。
 *   I2 缺陷探针映射覆盖：probes/probe-b{2..9}-*.mjs 的每个文件都必须在
 *      docs/defect-probe-map.md 出现（B2-B9 批次探针族全量在册）。
 *   I3 SPEC 勘误在案：spec-shim-runtime.md 必须保留 dated 勘误台账——≥3 处「勘误」、
 *      SE-01（delta=增量，FIX-02 依据）在档、B9 账实互查注记在档。
 *   I4 清单统计算术：统计行 ✔/◆/◉ 三元组与总行数 == 按逐行标注机检重算
 *      （统计行不再允许手写漂移——2026-11-16 互查发现 54/17/14/23 v1 口径与实况脱节后固化）。
 *   I5 交付数字三账互核：HANDOFF §2 opencode.exe 哈希 == packaging/hashes/opencode.exe.sha256
 *      == 盘上实算（streaming SHA-256）；verify.ps1 $expectedArtifacts 两哈希 == VERIFICATION §7
 *      r2 节；HANDOFF「N 项关键文件哈希」== tools/integrity-hashes.txt 实行数；分发产物文件在位；
 *      SPEC §10 基线前缀（d7b47338）仍在档。
 *
 * 口径：纯文档+文件面机检，零端口零网络零模型额度，与 cwd 无关（import.meta.url 锚定）。
 * 用法：node probes/probe-b9-consistency.mjs   （全绿 exit 0；破线 exit 1 逐条列明）
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, createReadStream } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const failures = [];
let checks = 0;
function check(id, desc, ok, detail = '') {
  checks++;
  if (!ok) failures.push(`[${id}] ${desc}${detail ? ` — ${detail}` : ''}`);
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${id}: ${desc}${detail && !ok ? ` | ${detail}` : ''}`);
}

// ---------------------------------------------------------------- I1 清单 ✔ 行证据链
console.log('I1) feature-checklist ✔ 行 → 探针证据');
{
  const text = read('docs/feature-checklist.md');
  const lines = text.split(/\r?\n/);
  const hasAnchor =
    text.includes('[壳]/[资源] 行 ✔ 的证据锚') &&
    text.includes('probe-b9-verify') &&
    existsSync(join(ROOT, 'probes', 'probe-b9-verify.mjs')) &&
    existsSync(join(ROOT, 'docs', 'VERIFICATION.md'));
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
      check(`I1/${r.id}`, `✔ 行走 [壳] 侧证据锚（VERIFICATION §2/§7 + probe-b9-verify）`, hasAnchor);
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
  const cnt = { '✔': 0, '◆': 0, '◉': 0, rows: 0, mRows: 0 };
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
    const m = mark.includes('✔') ? '✔' : mark.includes('◆') ? '◆' : mark.includes('◉') ? '◉' : null;
    if (m) { cnt[m]++; cnt.rows++; }
  }
  recount = cnt;
  const statsLine = lines.find((l) => /合计\s*\*\*\d+\s*行\*\*/.test(l));
  check('I4/统计行在位', `统计行存在且含三元组`, !!statsLine && /✔\s*\d+\s*\/\s*◆\s*\d+\s*\/\s*◉\s*\d+/.test(statsLine ?? ''), statsLine ?? 'missing');
  const m = (statsLine ?? '').match(/✔\s*(\d+)\s*\/\s*◆\s*(\d+)\s*\/\s*◉\s*(\d+)/) ?? [];
  const stated = { '✔': Number(m[1] ?? NaN), '◆': Number(m[2] ?? NaN), '◉': Number(m[3] ?? NaN) };
  const statedTotal = Number(((statsLine ?? '').match(/合计\s*\*\*(\d+)\s*行\*\*/) ?? [])[1] ?? NaN);
  check('I4/✔', `统计 ✔=${stated['✔']} == 重算 ${cnt['✔']}`, stated['✔'] === cnt['✔']);
  check('I4/◆', `统计 ◆=${stated['◆']} == 重算 ${cnt['◆']}`, stated['◆'] === cnt['◆']);
  check('I4/◉', `统计 ◉=${stated['◉']} == 重算 ${cnt['◉']}`, stated['◉'] === cnt['◉']);
  check('I4/总行', `统计总行 ${statedTotal} == 重算 ${cnt.rows + cnt.mRows}（A-L ${cnt.rows} + M ${cnt.mRows}）`, statedTotal === cnt.rows + cnt.mRows);
}

// ---------------------------------------------------------------- I5 交付数字三账互核
console.log('I5) HANDOFF/VERIFICATION/verify.ps1 交付数字互核');
{
  // 分发产物在位
  for (const f of ['packaging/out/dist/Juscite-Setup-0.2.0-x64.exe', 'packaging/out/dist/Juscite-0.2.0-win-x64.zip']) {
    check(`I5/dist`, `${f} 在位`, existsSync(join(ROOT, f)));
  }
  // 哈希基线行数 == HANDOFF 记载
  const hashLines = read('tools/integrity-hashes.txt').split(/\r?\n/).filter((l) => l.trim().length > 0);
  const handoff = read('docs/HANDOFF.md');
  const statedN = Number((handoff.match(/(\d+)\s*项关键文件哈希/) ?? [])[1] ?? NaN);
  check('I5/基线行数', `HANDOFF「${statedN} 项关键文件哈希」== integrity-hashes.txt ${hashLines.length} 行`, statedN === hashLines.length);
  // opencode.exe 基线：packaging/hashes == HANDOFF == 盘上实算
  const baseline = (read('packaging/hashes/opencode.exe.sha256').match(/^([0-9a-f]{64})\b/m) ?? [])[1];
  const handoffHash = (handoff.match(/SHA-256 `([0-9a-f]{64})`/) ?? [])[1];
  const specText = read('docs/spec-shim-runtime.md');
  check('I5/基线在位', `packaging/hashes/opencode.exe.sha256 形状合法`, /^[0-9a-f]{64}$/.test(baseline ?? ''), baseline ?? 'missing');
  check('I5/HANDOFF一致', `HANDOFF §2 哈希 == 基线`, handoffHash === baseline, `${handoffHash} vs ${baseline}`);
  check('I5/SPEC一致', `SPEC §10 基线前缀在档`, specText.includes((baseline ?? '').slice(0, 8)));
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
    check('I5/盘上实算', `盘上 opencode.exe SHA-256 == 基线`, actual === baseline, `${actual.slice(0, 16)}… vs ${baseline.slice(0, 16)}…`);
  } else {
    check('I5/盘上实算', `opencode.exe 在位`, false, exePath);
  }
  // verify.ps1 重锚哈希 == VERIFICATION §7
  const verifyPs1 = read('tools/verify.ps1');
  const expected = [...verifyPs1.matchAll(/Sha256 = '([0-9a-f]{64})'/g)].map((m) => m[1]);
  check('I5/verify锚点数', `verify.ps1 $expectedArtifacts 含 2 条哈希`, expected.length === 2, String(expected.length));
  const verif = read('docs/VERIFICATION.md');
  for (const hpx of expected) {
    check(`I5/VERIF-${hpx.slice(0, 8)}`, `VERIFICATION §7 载同一重锚哈希 ${hpx.slice(0, 12)}…`, verif.includes(hpx));
  }
  check('I5/VERIF-r2节', `VERIFICATION r2 现态节在位`, verif.includes('## 7. r2 现行交付态'));
}

// ---------------------------------------------------------------- 汇总
console.log('');
if (failures.length > 0) {
  console.error(`PROBE FAIL [B9-consistency]: 账实互查不变量破线 ${failures.length}/${checks} —— 四本账已脱同步：`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`REGRESS-GUARD PASS [B9-consistency]: 账实四方互查不变量全绿（${checks} checks：I1 ✔行证据链 / I2 映射覆盖 B2-B9 / I3 SPEC 勘误在案 / I4 统计算术 / I5 交付数字互核）——账实同步在位`);
process.exit(0);
