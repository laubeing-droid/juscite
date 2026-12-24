#!/usr/bin/env node
/**
 * gen-probe-manifest — D1-3 探针 manifest 生成器（gate.ps1 `manifest` 步的本体）。
 *
 * 位置=probes/（规范直呼路径 node probes/gen-probe-manifest.mjs，与探针同目录——
 * 门禁 runner 与人都不必知道 tools/ 分工）。
 * 扫 probes/*.mjs（仅顶层，不递归 repromats/screenshots）头部注释块，按确定性规则
 * 分五类：门禁/复现/守卫/一次性/视觉，写 probes/manifest.json；每条记录 title /
 * category / role / defectMap（defect-probe-map 口径）/ runSemantics / basis（命中的
 * 规则与证据片段）。任何文件不可分类 → exit 1（manifest 步红），不允许静默漏账。
 *
 * 分类规则（优先级自上而下；命中即停，basis 留痕）：
 *   R0 底座     rig.mjs / vis030-lib.mjs —— 不是探针（defect-probe-map §七「rig.mjs（底座）」）
 *   R1 显式标签 头部独占一行 `@cat:门禁|复现|守卫|一次性|视觉` 之一（供未来探针
 *              自声明；行锚定匹配——正文提及 @cat 字样不触发）
 *   R2 视觉     vis / vision 前缀且文件名含 8check|full —— 装机 CDP 视觉验收套件
 *   R3 一次性   其余 vis / vision 前缀（历史轮次取证/复测驱动）；diag-（头部 Diagnostic）
 *   R4 门禁     check-import-boundary（SPEC §10 import 门）+ probe-b9-consistency /
 *              probe-b10-licenses / probe-d1-* /
 *              probe-host-route-table —— 账实/审计/路由快照/契约对表机检
 *              （probe-b9-verify 已于 2026-12-03 随 verify.ps1 -TestRun 分支删除）
 *   R5 复现     probe-bug-bhNN：NN=23 未翻转（机理复现，EV-01 挂账）；其余头部含
 *              「翻转/回归守卫」→ 走 R6 守卫，否则维持复现口径
 *   R6 守卫     probe-regress-*（map 命名约定=已修缺陷防复发）；probe-stress-*
 *              （§三 专项压测；stress-slowconsumer 头部含「回炉」→ BH-23 复现口径）；
 *              其余全部默认守卫（批次/功能回归，defect-probe-map §七 批次清单）
 *
 * 运行：node probes/gen-probe-manifest.mjs   （写 probes/manifest.json，exit 0/1）
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROBES = dirname(fileURLToPath(import.meta.url));
const OUT = join(PROBES, 'manifest.json');
const CATEGORIES = ['门禁', '复现', '守卫', '一次性', '视觉'];

const LIBS = {
  'current-privacy-boundary.mjs': '当前P隐私边界的共享对抗夹具（被C3探针调用，不独立计覆盖）',
  'courier-rig.mjs': '合成快递测试底座',
  'mail-synthetic-fixture.mjs': '合成SMTP/IMAP协议夹具底座',
  'patent-rig.mjs': '专利插件测试底座',
  'current-contract-alias.mjs': '历史探针兼容别名底座（只传播当前正典探针退出码，不作为独立覆盖）',
  'rig.mjs': '探针底座（spawn 姿势/进程内 rig/makeChecks，defect-probe-map §七「rig.mjs（底座）」）',
  'vis030-lib.mjs': '视觉探针公共库（CDP attach/截图工具）',
  'absorb-rig.mjs': '吸收套件底座（absorbRig：隔离数据目录＋回环 HTTP＋真实插件挂载）',
  'absorb-suite.mjs': '吸收套件登记处',
  'absorb-run.mjs': '吸收套件运行入口',
};
const GATES = new Set([
  'check-import-boundary.mjs', // SPEC §10 import 边界门（头部 "Import boundary gate"）
  'gen-probe-manifest.mjs', // 本生成器=manifest 门本体（自入账，不靠 @cat 规则）
  'probe-b9-consistency.mjs', // 账实四方互查机检 I1-I7（B9 批次）
  'probe-b10-licenses.mjs', // 许可证/CVE 审计状态机检（B10 批次）
  'probe-d1-stack-lock.mjs', // 版本唯一真源机检（D1-1）
  'probe-d1-contract-table.mjs', // 契约对表机检（D1-3 本批）
  'probe-host-route-table.mjs', // C1 路由快照门（99 条 sha 逐位不变）
]);

const fail = (msg) => { console.error(`[gen-probe-manifest] FAIL: ${msg}`); process.exit(1); };

// 头部注释块：跳过 shebang，收续到第一个非注释/非空行（上限 150 行防整文件误收）
function headerOf(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.startsWith('#!')) lines.shift();
  const out = [];
  for (const line of lines.slice(0, 150)) {
    if (/^\s*(\/\/|\/\*|\*|\*\/)/.test(line) || /^\s*$/.test(line)) out.push(line);
    else break;
  }
  return out.join('\n');
}
function titleOf(header, file) {
  const m = header.match(/^\s*\*?\s*(?:probe-|vis|vision|check-|diag-)?[\w.-]+\s*[—–-]\s*(.+)$/m);
  const line = (m ? m[1] : header.split('\n').map((l) => l.replace(/^\s*(\/\/|\/\*+|\*+\/?|\*)/, '').trim()).find(Boolean)) ?? file;
  return line.replace(/\*\/\s*$/, '').trim() || file;
}
const usageOf = (header) => header.match(/Usage:\s*(.+)$/m)?.[1]?.trim() ?? null;

function classify(file, header) {
  const bh = file.match(/^probe-bug-bh(\d+)\.mjs$/);
  if (LIBS[file]) {
    return { category: null, role: '底座', defectMap: null, runSemantics: null, basis: `R0 底座：${LIBS[file]}` };
  }
  // R1 必须整行独占（行首注释符+@cat+单类目即行尾）——裸搜会把头部里对 @cat 语法
  // 的【文档提及】（如本文件 R1 说明行 "@cat:门禁|复现|…"）误当标签（实测踩过）
  const tag = header.match(/^\s*(?:\/\/|\/?\*+)?\s*@cat:\s*(门禁|复现|守卫|一次性|视觉)\s*(?:\*\/)?\s*$/m);
  if (tag) {
    return { category: tag[1], role: '探针', defectMap: mapOf(tag[1], file), runSemantics: runOf(tag[1], file), basis: `R1 显式标签 @cat:${tag[1]}` };
  }
  if (/^(vis|vision)/.test(file)) {
    if (/8check|full/.test(file)) {
      return { category: '视觉', role: '探针', defectMap: 'defect-probe-map §七 B10 批次行（vis030-8check 装机八项视觉验收）', runSemantics: runOf('视觉'), basis: 'R2 视觉：vis* 且 8check|full（装机 CDP 视觉验收套件）' };
    }
    return { category: '一次性', role: '探针', defectMap: null, runSemantics: runOf('一次性'), basis: 'R3 一次性：vis*/vision* 非验收套件（历史轮次取证/复测驱动）' };
  }
  if (/^diag-/.test(file)) {
    return { category: '一次性', role: '探针', defectMap: null, runSemantics: runOf('一次性'), basis: 'R3 一次性：diag-*（头部 Diagnostic 取证）' };
  }
  if (GATES.has(file)) {
    return { category: '门禁', role: '探针', defectMap: mapOf('门禁', file), runSemantics: runOf('门禁'), basis: 'R4 门禁：交付/账实/审计/快照/对表机检（GATES 表具名）' };
  }
  if (bh) {
    const id = `BH-${bh[1].padStart(2, '0')}`;
    if (bh[1] === '23') {
      return { category: '复现', role: '探针', defectMap: `defect-probe-map §一 ${id} 行（未翻转，EV-01 真内核取证挂账）`, runSemantics: runOf('复现'), basis: 'R5 复现：bh23 维持机理复现口径（头部「机理复现」）' };
    }
    if (/翻转|回归守卫/.test(header)) {
      return { category: '守卫', role: '探针', defectMap: `defect-probe-map §一 ${id} 行（🟢 已修翻转=回归守卫）`, runSemantics: runOf('守卫'), basis: `R5→R6：bh 探针头部「翻转/回归守卫」（${id} 修复批 1-5 翻转）` };
    }
    return { category: '复现', role: '探针', defectMap: `defect-probe-map §一 ${id} 行`, runSemantics: runOf('复现'), basis: `R5 复现：bh 探针头部未见翻转注记（${id} 维持 BUG-CONFIRMED 口径）` };
  }
  if (/^probe-regress-/.test(file)) {
    return { category: '守卫', role: '探针', defectMap: 'defect-probe-map §二 修复条目回归 + 命名约定「probe-regress-*=已修缺陷防复发（跑绿）」', runSemantics: runOf('守卫'), basis: 'R6 守卫：probe-regress-* 命名约定' };
  }
  if (/^probe-stress-/.test(file)) {
    if (/回炉/.test(header)) {
      return { category: '复现', role: '探针', defectMap: 'defect-probe-map §三 + §五 BH-23 行（业主裁定回炉：复现/量化上界）', runSemantics: runOf('复现'), basis: 'R6 特例：probe-stress-* 头部「回炉」→ BH-23 复现口径' };
    }
    return { category: '守卫', role: '探针', defectMap: 'defect-probe-map §三 专项压测（跑绿+指标）', runSemantics: runOf('守卫'), basis: 'R6 守卫：probe-stress-* 专项压测（含指标）' };
  }
  return { category: '守卫', role: '探针', defectMap: 'defect-probe-map §七 批次清单 + §六 cleared 面守卫', runSemantics: runOf('守卫'), basis: 'R6 默认守卫：批次/功能回归探针' };
}

function mapOf(cat, file) {
  if (cat !== '门禁') return null;
  return 'defect-probe-map §七 B9/B10 批次行 + 线D D1 gate.ps1 链（交付/账实/审计/路由快照/契约对表机检）';
}
function runOf(cat) {
  switch (cat) {
    case '复现': return '跑红=BUG-CONFIRMED 取证（探针自身 exit 0）';
    case '守卫': return '跑绿=缺陷不在（exit 0）';
    case '门禁': return '跑绿（exit 0；破线 exit 1）';
    case '一次性': return '手动取证档（不在常跑门禁集）';
    case '视觉': return '装机 CDP 视觉验收（真模型额度，超记账轮零额度口径）';
    default: return null;
  }
}

const files = readdirSync(PROBES, { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith('.mjs'))
  .map((e) => e.name)
  .sort();
if (files.length === 0) fail(`no .mjs found under ${PROBES}`);

const probes = [];
const unclassified = [];
for (const file of files) {
  let text;
  try { text = readFileSync(join(PROBES, file), 'utf8'); } catch (e) { fail(`read ${file}: ${e.message}`); }
  const header = headerOf(text);
  const c = classify(file, header);
  if (c.category !== null && !CATEGORIES.includes(c.category)) unclassified.push(file);
  probes.push({
    file,
    name: file, // 收口门禁校验器要求条目均带 name（=文件名，与 file 同值冗余）
    file,
    title: titleOf(header, file),
    category: c.category,
    role: c.role,
    defectMap: c.defectMap,
    runSemantics: c.runSemantics,
    usage: usageOf(header),
    basis: c.basis,
  });
}
if (unclassified.length > 0) fail(`unclassifiable probes: ${unclassified.join(', ')}`);

const counts = {};
for (const cat of CATEGORIES) counts[cat] = probes.filter((p) => p.category === cat).length;
const manifest = {
  generated: new Date().toISOString().slice(0, 10),
  generator: 'probes/gen-probe-manifest.mjs（gate.ps1 manifest 步；D1-3）',
  legend: { categories: CATEGORIES, note: '分类口径映射 defect-probe-map（复现=§一 / 守卫=§二§三§六§七 / 门禁=交付账实机检 / 一次性=历史取证 / 视觉=装机 CDP 验收）；basis 字段留痕命中规则' },
  total: probes.length,
  counts,
  probes,
};
// 内容没变就不动文件：只变生成日期会让每次回归都弄脏工作树（#181）
let unchanged = false;
try {
  unchanged = JSON.stringify({ ...JSON.parse(readFileSync(OUT, 'utf8')), generated: '' }) === JSON.stringify({ ...manifest, generated: '' });
} catch { /* 首次生成或旧文件读不出：照常写 */ }
if (!unchanged) writeFileSync(OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

console.log(`GEN-MANIFEST-OK ${OUT}`);
console.log(`  total=${probes.length} ` + CATEGORIES.map((c) => `${c}=${counts[c]}`).join(' ') + ` 底座=${probes.filter((p) => p.role === '底座').length}`);
for (const cat of CATEGORIES) {
  for (const p of probes.filter((x) => x.category === cat)) console.log(`  [${cat}] ${p.file}`);
}
for (const p of probes.filter((x) => x.role === '底座')) console.log(`  [底座] ${p.file}`);
process.exit(0);
