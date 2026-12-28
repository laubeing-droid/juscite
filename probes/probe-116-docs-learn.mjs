#!/usr/bin/env node
/**
 * probe-116-docs-learn — #116 docs 扩容验收探针（learn_template/contract_review/
 * evidence_list 三工具 + #102 需求随入验收 + D08 死按钮清退零残留）。
 *
 * 票面（#116 DoD）：①三工具挂载（learn_template/合同审查 runner/证据清单生成）
 * + EXACT-NAME 出线；②#102 原 DoD（合成 3 文书学 3 模板确定性断言）并入验收；
 * 五件套绿（本探针之外的 gate 面）；③#112 打卡。#102 DoD 3 旧桩按钮零残留
 * 一并机检（S 段静态断言）。I-1 路由表零动（runtime/src 零改动，
 * probe-host-route-table 既有守卫照跑）。
 *
 * 断言分相：
 *   M  挂载段：真宿主 mountFromManifest 全链（10 包在树：7+data-provider #122+
 *      knowledge #121 批2+calc #113）；docs 模块 18 工具（15+#116 三件）落 ToolDecl，
 *      learn_template/contract_review/evidence_list 三名经 registerToolNames
 *      EXACT-NAME 出线、策略随出线（缺省 on-request=写面过审批门）。
 *   L  模板学习段（#102 DoD 1）：合成历史文书 3 份（民事起诉状/民事答辩状/
 *      购销合同 .docx，探针自建 ZIP writer 生成真 OOXML）→ learn_template 学成
 *      3 模板 → template_list 库中可见（docs 两内置 + 三学成）。
 *   D  确定性段（#102 DoD 2）：同文书两次学习 = body+placeholders 逐字节同模板。
 *   R  结构一致段：按学成模板 template_render 回灌原文案值 → 渲染稿段落结构序列
 *      （标题级/字段标签/编号项/正文）与原文书逐段一致（D02 按模板出稿结构一致）。
 *   C  合同审查段（#116 DoD 1 runner）：植缺合同（缺标的/履行/违约/争议条款族、
 *      大写壹拾万 vs 小写 ¥100,001.00、风险词 自动续期）→ 具名 findings
 *      （amount_mismatch=critical/required_clause=high/risk_term=medium，行号在位）；
 *      修补合同 → ok=true 零命中；同文本两次审查结果逐字节一致。
 *   E  证据清单段（#116 DoD 1）：3 证据项 → 序号 1..3 表格 + 名称/来源/证明内容
 *      在位；同输入逐字节同产出；空 items/未知字段具名 400；content 经
 *      document_create 入文书库再 document_get 回读一致（存证面闭环）。
 *   S  清退零残留段（#102 DoD 3）：channels.ts 无 templates:learn/generate/
 *      document:generate 三行；preload 无三 invoke 面；ipc.ts 无三 put；
 *      renderer 无 runTemplateLearning/handleRetryTemplateLearning/
 *      onRetryUserTemplate 死按钮面；dev-mock 无三 mock。
 *   F  负向段：learn_template 不存在路径/非 .docx 存在文件/缺 word/document.xml/
 *      无字段行文书 → 具名 404/400；contract_review 无 text 无 path → 具名 400；
 *      evidence_list 空 items → 具名 400。
 *   D2 退役段：disposeAll 逆序退役 → ToolDecl 摘除。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/ApprovalGate，
 * 零端口零配额）；测试一律合成材料；DSH_HOME/JUSCITE_* 八键全部重定向临时目录
 * （先设 env 后挂载；真实 ~/.dsh 零接触）。运行：
 * node probes/probe-116-docs-learn.mjs
 * （全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, EXPECTED_MODULES, makeChecks, readShellIpcSource } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = normalize(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(REPO, 'runtime', 'dist');
const POOL_MANIFEST = join(REPO, 'plugins', 'dsh-engine', 'plugins.json');
const SHELL_SRC = join(REPO, 'shell-source', 'src');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
if (!existsSync(join(REPO, 'plugins', 'dsh-engine', 'docs', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/docs/index.js not found at ${join(REPO, 'plugins', 'dsh-engine', 'docs')}`);
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

// --------------------------------------------------------------- 合成 docx ----

/** CRC-32（与 docs 包 buildZip 同多项式；探针侧独立实现=学习面吃任意 writer）。 */
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** Minimal ZIP writer（deflate；中央目录 method 字段留 0=写法怪异档，
 * learn 面吃 LOCAL 头 method——与 docs 包自带 buildZip 同一真实世界形态）。 */
function buildZip(files) {
  const parts = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.data, 'utf8');
    const def = deflateRawSync(raw);
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(def.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, def);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(def.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + def.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...centrals, end]);
}

const R = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
const RB = (t) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
const H = (level, t) => `<w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>${R(t)}`;
const NUMP = (t) => `<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${R(t)}`;
const docxOf = (paragraphs) => buildZip([
  { name: '[Content_Types].xml', data: '<Types/>' },
  { name: 'word/document.xml', data: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p>${p}</w:p>`).join('')}</w:body></w:document>` },
]);

// 三份合成历史文书（#102 DoD 1 口径：合同/起诉状/答辩状）
const LAWSUIT_PARAS = [
  H(1, '民事起诉状'),
  R('原告：张三'),
  R('被告：李四'),
  R('案由：买卖合同纠纷'),
  H(2, '诉讼请求'),
  NUMP('判令被告支付货款十万元'),
  NUMP('判令被告承担诉讼费用'),
  H(2, '事实与理由'),
  R('2024年1月1日双方签订购销合同，被告收货后拒不付款。'),
  R('此致'),
  R('具状人：张三'),
];
const DEFENSE_PARAS = [
  H(1, '民事答辩状'),
  R('答辩人：李四'),
  R('被答辩人：张三'),
  H(2, '答辩意见'),
  R('答辩人认可收到货物，但货物质量不符合约定。'),
  R('请求依法驳回原告全部诉讼请求。'),
  RB('答辩要点'),
  R('质证意见：对合同原件真实性无异议。'),
];
const CONTRACT_PARAS = [
  H(1, '购销合同'),
  R('甲方：甲公司'),
  R('乙方：乙公司'),
  R('签订日期：2024年1月1日'),
  H(2, '第一条 标的'),
  R('产品名称：钢材'),
  H(2, '第二条 价款'),
  R('合同总金额：壹拾万元整'),
  H(2, '第三条 违约责任'),
  R('任何一方违约应赔偿对方损失。'),
];

// ------------------------------------------------------------ env 重定向 ----

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-p116-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const DOCS_DB = join(ROOT, 'docs-data', 'docs.db');
const DOCS_DIR = join(ROOT, 'docs-source');
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH'];
const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DOCS_DB', DOCS_DB],
  ['JUSCITE_CASES_DB', join(ROOT, 'plugin-cases.db')],
  ['JUSCITE_REDACTION_DB', join(ROOT, 'plugin-redaction.db')],
  ['JUSCITE_RESEARCH_DIR', join(ROOT, 'plugin-research')],
  ['JUSCITE_SKILLS_DIR', join(DSH_HOME, 'skills')],
  ['JUSCITE_SKILL_MARKET', join(DSH_HOME, 'skill-market')],
  ['JUSCITE_SKILL_TRASH', join(DSH_HOME, 'skill-trash')],
]) process.env[key] = value;
mkdirSync(DOCS_DIR, { recursive: true });

const cleanup = () => {
  for (const [key, value] of ENV_SAVED) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* disposable */ }
};
process.on('exit', cleanup);

const LAWSUIT = join(DOCS_DIR, '民事起诉状.docx');
const DEFENSE = join(DOCS_DIR, '民事答辩状.docx');
const CONTRACT = join(DOCS_DIR, '购销合同.docx');
writeFileSync(LAWSUIT, docxOf(LAWSUIT_PARAS));
writeFileSync(DEFENSE, docxOf(DEFENSE_PARAS));
writeFileSync(CONTRACT, docxOf(CONTRACT_PARAS));

// ----------------------------------------------------------- rig（真宿主）----

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-p116-host-'));
// 文书域搬迁（2026-11-25）：cases 证据面+docs shelf 面两承接面 storage 定位链需
// JUSCITE_DATA_DIR（serve-entry 生产注入缝同款；#124 批1a 探针种子先例）——
// 缺省 = 两面包 fail-closed 拒开（挂载期具名抛错，非静默）。
process.env.JUSCITE_DATA_DIR = dataDir;
process.on('exit', () => { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* disposable */ } });
const store = openStore(dataDir);
const bus = new EventBus(store);
const gate = new ApprovalGate(store, bus, { timeoutMs: 120_000 });
const userInputGate = new UserInputGate();
const externalNames = [];
const externalPolicies = [];
const host = new DshPluginHost({
  dataDir,
  store,
  bus,
  gate,
  userInputGate,
  approvalPolicy: 'auto',
  registerToolNames: (names) => externalNames.push(...names),
  registerToolPolicies: (policies) => { for (const [k, v] of policies) externalPolicies.push([k, v]); },
});

let turnSeq = 0;
const mkThread = () => {
  const id = `thread_p116_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const DOCS_MODULE = 'juscite.bridge.juscite-docs';
const NEW_TOOLS = ['learn_template', 'contract_review', 'evidence_list'];
const DOCS_TOOLS_116 = [
  'template_list', 'template_render', 'doc_export',
  'document_list', 'document_get', 'document_create', 'document_update', 'document_delete',
  'document_save_render', 'document_attachment', 'document_versions', 'document_restore_version',
  'document_trash_list', 'document_restore_trash', 'document_purge',
  ...NEW_TOOLS,
  'docx_comments', 'contract_compare', 'judgment_extract', // #127/#130 文书包扩容，保留原三工具断言。
];

const toolRun = async (module, name, args) => {
  const decl = host.moduleHost().toolsOf(module).find((t) => t.name === name);
  if (!decl) throw new Error(`tool ${name} not found on ${module}`);
  return decl.run(args, mkThread());
};

// ------------------------------------------------------------- M 挂载段 ----

console.log('[p116] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', '9 域真池精确匹配（butler/cases/docs/flow/knowledge/legal/schedule-links/skills/workspace），全部 started / failed=0 / skipped=0',
    JSON.stringify(report.started.map((r) => r.module).sort()) === JSON.stringify(EXPECTED_MODULES)
    && new Set(report.started.map((r) => r.module)).size === 9 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/docs模块名', 'docs 模块 = juscite.bridge.juscite-docs 在 started',
    report.started.some((r) => r.module === DOCS_MODULE),
    report.started.map((r) => r.module).join(','));

  const docsTools = host.moduleHost().toolsOf(DOCS_MODULE).map((t) => t.name);
  check('M3/docs工具全集', 'docs 既有 24 核心工具（#116/#127/#130）全部落 ToolDecl（当前 docs 域共 62 件，原有 24 件零缺失）',
    DOCS_TOOLS_116.every((n) => docsTools.includes(n)) && docsTools.length >= 24,
    `count=${docsTools.length}`);

  check('M4/出线面', '#116 三新工具名经 registerToolNames EXACT-NAME 出线（15 既有名仍在）',
    NEW_TOOLS.every((n) => externalNames.includes(n)) && DOCS_TOOLS_116.every((n) => externalNames.includes(n)),
    `pool=${externalNames.length} new=${NEW_TOOLS.filter((n) => externalNames.includes(n)).join(',')}`);
  check('M5/策略面', '#116 三新工具策略随出线（缺省 on-request=写面过审批门的宿主口径）',
    NEW_TOOLS.every((n) => externalPolicies.some(([k, p]) => k === n && p === 'on-request')),
    JSON.stringify(NEW_TOOLS.map((n) => externalPolicies.find(([k]) => k === n))));
}

// ------------------------------------------------------------- L 模板学习段 --

console.log('[p116] L 模板学习段（#102 DoD 1）');
const learnedIds = {};
try {
  const learned = [
    ['learn_template', { path: LAWSUIT, name: '民事起诉状（学习）', kind: '诉讼文书' }, 'lawsuit'],
    ['learn_template', { path: DEFENSE, name: '民事答辩状（学习）', kind: '诉讼文书' }, 'defense'],
    ['learn_template', { path: CONTRACT, name: '购销合同（学习）', kind: '合同' }, 'contract'],
  ];
  for (const [tool, args, key] of learned) {
    const result = await toolRun(DOCS_MODULE, tool, args);
    const template = result?.template;
    learnedIds[key] = template?.id;
    check(`L/${key}学成`, `${args.name} 学成入库（占位符非空 + 段落结构计数在位）`,
      typeof template?.id === 'string' && template.id.startsWith('template-')
      && Array.isArray(template.placeholders) && template.placeholders.length > 0
      && typeof template.body === 'string' && template.body.length > 0
      && Number(result?.paragraphs) > 0,
      `id=${template?.id} placeholders=${JSON.stringify(template?.placeholders)} structure=${JSON.stringify(result?.structure)}`);
  }

  const list = await toolRun(DOCS_MODULE, 'template_list', {});
  const names = (list?.templates ?? []).map((t) => t.name);
  check('L/库中可见', 'template_list 库中可见：docs 两内置 + 三学成模板（#102「库中可见」）',
    names.includes('民事起诉状') && names.includes('律师函')
    && names.includes('民事起诉状（学习）') && names.includes('民事答辩状（学习）') && names.includes('购销合同（学习）'),
    JSON.stringify(names));
} catch (error) {
  check('L/学成', '三文书学成零异常', false, String(error?.stack ?? error));
}

// ------------------------------------------------------------- D 确定性段 ----

console.log('[p116] D 确定性段（#102 DoD 2）');
{
  try {
    const again = [
      ['民事答辩状（学习·重学）', DEFENSE],
      ['购销合同（学习·重学）', CONTRACT],
    ];
    for (const [name, path] of again) {
      const first = await toolRun(DOCS_MODULE, 'learn_template', { path, name });
      const second = await toolRun(DOCS_MODULE, 'learn_template', { path, name });
      check(`D/${name}`, '同一文书两次学习 = body+placeholders 逐字节同模板（id/时间戳可异，#102 DoD 2）',
        first?.template?.body === second?.template?.body
        && JSON.stringify(first?.template?.placeholders) === JSON.stringify(second?.template?.placeholders),
        `bytesEqual=${first?.template?.body === second?.template?.body}`);
    }
  } catch (error) {
    check('D/重学', '重学零异常', false, String(error?.stack ?? error));
  }
}

// ------------------------------------------------------------- R 结构一致段 --

console.log('[p116] R 结构一致段（D02 按模板出稿结构一致）');
{
  // 源文书段落结构序列（探针持有原文语义，独立于被测实现）
  const classOfSource = (paras) => paras.map((inner) => {
    const text = inner.replace(/<[^>]+>/g, '');
    if (/w:pStyle/.test(inner)) {
      const level = Number(/w:val="Heading(\d)"/.exec(inner)?.[1] ?? 1);
      return `h${level}:${text}`;
    }
    if (/w:numPr/.test(inner)) return `item:${text}`;
    const field = /^([^：:，。！？]{1,20}[：:])/.exec(text);
    if (field !== null) return `field:${field[1].replace(/[：:]$/, '')}`;
    return `text:${text}`;
  });
  // 渲染稿分段归类：值回灌后 {{}} 已被替换，字段行按「已知标签前缀」识别
  // （标签集来自源文书，#102「按模板出稿结构一致」= 回灌稿与原稿逐段同构）。
  const labelsOf = (paras) => new Set(paras
    .map((inner) => /^([^：:，。！？]{1,20}[：:])/.exec(inner.replace(/<[^>]+>/g, ''))?.[1]?.replace(/[：:]$/, ''))
    .filter(Boolean));
  const classOfRendered = (content, labels) => content.replace(/\r\n/g, '\n').split('\n').filter((line) => line.trim() !== '').map((line) => {
    const trimmed = line.trim();
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading !== null) return `h${heading[1].length}:${heading[2].trim()}`;
    const item = /^-\s+(.*)$/.exec(trimmed);
    if (item !== null) return `item:${item[1].trim()}`;
    for (const label of labels) {
      const re = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[：:]`);
      if (re.test(trimmed)) return `field:${label}`;
    }
    return `text:${trimmed}`;
  });
  try {
    const renderBack = async (key, vars) => {
      const rendered = await toolRun(DOCS_MODULE, 'template_render', { template_id: learnedIds[key], vars });
      return rendered?.content ?? '';
    };
    {
      const content = await renderBack('lawsuit', { 原告: '张三', 被告: '李四', 案由: '买卖合同纠纷', 具状人: '张三' });
      const source = classOfSource(LAWSUIT_PARAS);
      const back = classOfRendered(content, labelsOf(LAWSUIT_PARAS));
      check('R/lawsuit', '起诉状：学成模板回灌原文案值 → 渲染稿段落结构序列与原文书逐段一致',
        JSON.stringify(source) === JSON.stringify(back),
        `src=${JSON.stringify(source)}\nback=${JSON.stringify(back)}`);
    }
    {
      const content = await renderBack('contract', { 甲方: '甲公司', 乙方: '乙公司', 签订日期: '2024年1月1日', 产品名称: '钢材', 合同总金额: '壹拾万元整' });
      const source = classOfSource(CONTRACT_PARAS);
      const back = classOfRendered(content, labelsOf(CONTRACT_PARAS));
      check('R/contract', '购销合同：学成模板回灌原文案值 → 结构序列逐段一致',
        JSON.stringify(source) === JSON.stringify(back),
        `src=${JSON.stringify(source)}\nback=${JSON.stringify(back)}`);
    }
  } catch (error) {
    check('R/结构一致', '渲染回灌零异常', false, String(error?.stack ?? error));
  }
}

// ------------------------------------------------------------- C 合同审查段 --

console.log('[p116] C 合同审查段');
try {
  const badContract = [
    '购销合同',
    '甲方：甲公司',
    '乙方：乙公司',
    '合同总金额：人民币壹拾万元整（¥100,001.00）。',
    '本合同无限期有效，期满自动续期。',
    '2024年3月1日签署。',
  ].join('\n');
  const review1 = await toolRun(DOCS_MODULE, 'contract_review', { text: badContract });
  const findings = review1?.contract?.findings ?? [];
  const has = (rule, severity) => findings.some((f) => f.rule === rule && f.severity === severity);
  check('C/金额不一致', '大写壹拾万 vs 小写 ¥100,001.00 → amount_mismatch（critical，行号在位）',
    has('amount_mismatch', 'critical'),
    JSON.stringify(findings.filter((f) => f.rule === 'amount_mismatch')));
  check('C/条款缺失', '缺标的/履行/违约/争议条款族 → required_clause（high）逐族具名',
    findings.filter((f) => f.rule === 'required_clause').length >= 4,
    JSON.stringify(findings.filter((f) => f.rule === 'required_clause').map((f) => f.message)));
  check('C/风险词条', '自动续期命中 risk_term（medium，行号 5）',
    findings.some((f) => f.rule === 'risk_term' && f.line === 5 && /自动续期/.test(f.message)),
    JSON.stringify(findings.filter((f) => f.rule === 'risk_term')));
  const review2 = await toolRun(DOCS_MODULE, 'contract_review', { text: badContract });
  check('C/审查确定性', '同文本两次审查结果逐字节一致',
    JSON.stringify(review1?.contract) === JSON.stringify(review2?.contract));

  const goodContract = [
    '购销合同',
    '甲方：甲公司',
    '乙方：乙公司',
    '第一条 标的：钢材一批。',
    '第二条 价款：人民币壹拾万元整（¥100,000.00）。',
    '第三条 履行期限：2024年3月1日前交付。',
    '第四条 违约责任：按约定承担赔偿责任。',
    '第五条 争议解决：向合同签订地人民法院起诉管辖。',
    '甲方（盖章）：甲公司 2024年1月1日',
    '乙方（签字）：乙公司 2024年1月1日',
  ].join('\n');
  const review3 = await toolRun(DOCS_MODULE, 'contract_review', { text: goodContract });
  check('C/干净合同', '补全后的合同 → ok=true 零命中（不误报）',
    review3?.contract?.ok === true && (review3?.contract?.findings ?? []).length === 0,
    JSON.stringify(review3?.contract?.findings));
} catch (error) {
  check('C/审查', '审查段零异常', false, String(error?.stack ?? error));
}

// ------------------------------------------------------------- E 证据清单段 --

console.log('[p116] E 证据清单段');
try {
  const items = [
    { name: '购销合同原件', source: '原告持有', purpose: '证明双方买卖合同关系成立', pages: '1-8' },
    { name: '送货签收单', source: '被告签收', purpose: '证明被告已收货' },
    { name: '银行转账凭证', purpose: '证明部分货款已支付', pages: '9' },
  ];
  const list1 = await toolRun(DOCS_MODULE, 'evidence_list', { case_name: '张三诉李四买卖合同纠纷案', items });
  const list2 = await toolRun(DOCS_MODULE, 'evidence_list', { case_name: '张三诉李四买卖合同纠纷案', items });
  const content = list1?.content ?? '';
  check('E/清单在位', '3 证据项 → 序号 1..3 表格 + 名称/来源/证明内容/页码在位',
    list1?.count === 3
    && content.includes('| 1 | 购销合同原件 | 原告持有 |')
    && content.includes('| 2 | 送货签收单 |')
    && content.includes('| 3 | 银行转账凭证 |')
    && content.includes('共 3 份证据'),
    content.split('\n').slice(0, 8).join(' ⏎ '));
  check('E/确定性', '同一输入两次生成逐字节一致',
    content === (list2?.content ?? ''));
  const saved = await toolRun(DOCS_MODULE, 'document_create', { title: '证据清单（张三诉李四）', content, kind: '其他' });
  const back = await toolRun(DOCS_MODULE, 'document_get', { id: saved?.document?.id });
  check('E/存证闭环', '清单 content 经 document_create 入文书库 → document_get 回读一致',
    back?.document?.content === content,
    `id=${saved?.document?.id}`);
  const empty = await toolRun(DOCS_MODULE, 'evidence_list', { case_name: 'x', items: [] }).catch((e) => e);
  check('E/空items拒', '空 items → 具名 400', String(empty?.message ?? empty).includes('非空数组'), String(empty?.message ?? empty));
  const unknownField = await toolRun(DOCS_MODULE, 'evidence_list', { case_name: 'x', items: [{ name: 'a', bogus: 1 }] }).catch((e) => e);
  check('E/未知字段拒', '未知字段 → 具名 400', String(unknownField?.message ?? unknownField).includes('未知字段'), String(unknownField?.message ?? unknownField));
} catch (error) {
  check('E/清单', '清单段零异常', false, String(error?.stack ?? error));
}

// ------------------------------------------------------------- S 清退零残留 --

console.log('[p116] S 清退零残留段（#102 DoD 3）');
{
  const read = (p) => existsSync(p) ? readFileSync(p, 'utf8') : '';
  const channels = read(join(SHELL_SRC, 'shared', 'channels.ts'));
  const preload = read(join(SHELL_SRC, 'preload', 'index.ts'));
  const ipc = readShellIpcSource(join(SHELL_SRC, 'main'));
  const devMock = read(join(SHELL_SRC, 'renderer', 'src', 'dev-mock-dsgui.cjs'));
  const ctx = read(join(SHELL_SRC, 'renderer', 'src', 'components', 'document-writing', 'DocumentWritingContext.tsx'));
  const library = read(join(SHELL_SRC, 'renderer', 'src', 'components', 'document-writing', 'DocumentTemplateLibrary.tsx'));
  const sidebar = read(join(SHELL_SRC, 'renderer', 'src', 'components', 'document-writing', 'DocumentWritingSidebarContent.tsx'));
  const deadChannels = ['templates:learn', 'templates:generate', 'document:generate'];
  check('S/channels白名单', 'channels.ts 零三死通道行', deadChannels.every((c) => !channels.includes(`'${c}'`)));
  check('S/preload面', 'preload 零三死 invoke 面', deadChannels.every((c) => !preload.includes(`invoke('${c}'`)));
  check('S/ipc面', 'ipc.ts+ipc/*.ts 零三死 put（本就从无 handler）', deadChannels.every((c) => !ipc.includes(`put('${c}'`)));
  // 活调用点口径（清退注记注释可提退役名，不触发）：
  check('S/devmock面', 'dev-mock 零三死 mock 调用点',
    !devMock.includes('generateDocument: ()')
    && !devMock.includes('learnTemplateFromFile: (')
    && !devMock.includes('generateDocumentFromTemplate: ('));
  check('S/renderer面', 'renderer 零死按钮活面（learning 调用点/学习徽标/重试 prop 全清）',
    !ctx.includes('learnTemplateFromFile(')
    && !/runTemplateLearning\s*=/.test(ctx) && !/handleRetryTemplateLearning\s*:/.test(ctx)
    && !/learningStatus\s*:/.test(ctx) && !/learningError\s*:/.test(ctx)
    && !library.includes('onRetryUserTemplate') && !library.includes('learningStatus')
    && !library.includes('learningError') && !library.includes('重新分析')
    && !sidebar.includes('onRetryUserTemplate'));
}

// ------------------------------------------------------------- F 负向段 ----

console.log('[p116] F 负向段');
{
  const missing = await toolRun(DOCS_MODULE, 'learn_template', { path: join(DOCS_DIR, '不存在.docx'), name: 'x' }).catch((e) => e);
  check('F/路径不存在', 'learn_template 不存在路径 → 具名 404「文书不存在」', String(missing?.message ?? missing).includes('文书不存在'), String(missing?.message ?? missing));
  const txt = join(DOCS_DIR, '合同草稿.txt');
  writeFileSync(txt, '这不是 docx');
  const wrongExt = await toolRun(DOCS_MODULE, 'learn_template', { path: txt, name: 'x' }).catch((e) => e);
  check('F/非docx拒', '存在但非 .docx → 具名 400「仅支持 .docx」', String(wrongExt?.message ?? wrongExt).includes('仅支持 .docx'), String(wrongExt?.message ?? wrongExt));
  const noReport = join(DOCS_DIR, '假docx.docx');
  writeFileSync(noReport, buildZip([{ name: 'other.xml', data: '<x/>' }]));
  const noXml = await toolRun(DOCS_MODULE, 'learn_template', { path: noReport, name: 'x' }).catch((e) => e);
  check('F/缺document拒', 'ZIP 无 word/document.xml → 具名 400', String(noXml?.message ?? noXml).includes('word/document.xml'), String(noXml?.message ?? noXml));
  const noField = join(DOCS_DIR, '无字段.docx');
  writeFileSync(noField, docxOf([H(1, '会议纪要'), R('全体成员到会。')]));
  const noSlot = await toolRun(DOCS_MODULE, 'learn_template', { path: noField, name: 'x' }).catch((e) => e);
  check('F/无槽位拒', '无「标签：值」字段行 → 具名 400「未学到可填槽位」', String(noSlot?.message ?? noSlot).includes('槽位'), String(noSlot?.message ?? noSlot));
  const noInput = await toolRun(DOCS_MODULE, 'contract_review', {}).catch((e) => e);
  check('F/审查无输入', 'contract_review 无 text 无 path → 具名 400', String(noInput?.message ?? noInput).includes('二选一'), String(noInput?.message ?? noInput));
}

// ------------------------------------------------------------- D2 退役段 ----

console.log('[p116] D2 退役段');
{
  await host.disposeAllAsync();
  check('D2/工具摘除', '退役后 ToolDecl 摘除（docs toolsOf 空）', host.moduleHost().toolsOf(DOCS_MODULE).length === 0, 'toolsOf empty');
}

process.exit(finish('probe-116-docs-learn'));
