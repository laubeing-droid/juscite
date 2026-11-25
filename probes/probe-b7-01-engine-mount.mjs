#!/usr/bin/env node
/**
 * probe-b7-01-engine-mount — 批7-01（issue #19）engine 服务面插件化整合验收探针。
 *
 * 执行口径（业主 2026-11-21 器官移植禁令，晚于票面「平推/移植路线 B」更正）：
 * 四件能力（extract+unpdf / docx-redact / case_autofill / zip.mjs）**不再语义移植
 * 进 runtime**——整包 @juscite/dsh-workspace + @juscite/dsh-skills 驻留
 * plugins/dsh-engine/（PROVENANCE.md：engine fork juscite/rc5 @ 2eeefb3c50 逐字节
 * 等值拷贝），经 DSH 宿主（#21 柜台全开 + #33 rc.5 换基前序成果）按 plugins.json
 * 清单装配；包内冗余面（client-* 渲染包）不进池 = 不挂载即治理。
 *
 * 验收画像（issue #19 DoD「对应探针微改带回」= juscite-dsh probe-file-extract /
 * probe-docx-redact / probe-autofill / probe-skills 四件的宿主挂载版微改）：
 *   M 挂载段：真宿主 mountFromManifest 全链（staging+junction shim→import→adapt→
 *      ModuleHost）——started=3 / failed=0 / skipped=0；三模块 9+7+15=31 工具落
 *      ToolDecl 并经 registerToolNames EXACT-NAME 出线；G2 柜台 9+8+18=35 条 fetch
 *      路由登记；clientBundles 空（client-* 渲染面不挂载即治理的正面断言）；
 *      柜台审计簿留痕（#21 每键审计点）。
 *      【批7-02 #20 联动重定目标 2026-11-21】池 manifest 增 docs 包（@juscite/dsh-docs，
 *      issue #20 文书生成管线插件化整合）→ 本探针 M 段池态断言 2→3 包 / 16→31 工具 /
 *      17→35 路由 / 审计 16→31、17→35；本票四能力断言（E/R/A/Z 段）零改动仍全绿；
 *      docs 包逐能力验收=probe-b7-02-docs-mount.mjs（批7-02 新增）。
 *      【批7-04 #22 联动重定目标 2026-11-21】池 manifest 增 flow 包（@juscite/dsh-flow，
 *      issue #22 引文回验插件化整合）→ 本探针 M 段池态断言 3→4 包 / 31→33 工具 /
 *      审计 31→33（路由 35 不变=flow 零 HTTP 面）；E/R/A/Z 四能力断言零改动；
 *      flow 包逐能力验收=probe-b7-04-quote-anchor.mjs（批7-04 新增）。
 *      【批7-05 #23 联动重定目标 2026-11-21】池 manifest 增 legal 包（@juscite/dsh-legal，
 *      issue #23 CSV 导出守卫插件化整合）→ 本探针 M 段池态断言 4→5 包 / 33→34 工具 /
 *      审计 33→34（路由 35 不变=legal 零 HTTP 面）；E/R/A/Z 四能力断言零改动；
 *      legal 包逐能力验收=probe-b7-05-export-guard.mjs（批7-05 新增）。
 *      【批7-08 #26 联动重定目标 2026-11-21】池 manifest 增 schedule-links 包
 *      （@juscite/dsh-schedule-links，issue #26 任务投递账插件化整合）→ 本探针
 *      M 段池态断言 5→6 包 / 34→40 工具 / 审计 34→40、35→44 路由（schedule-links
 *      9 条 HTTP 面=G2 柜台）；E/R/A/Z 四能力断言零改动；schedule-links 包逐能力
 *      验收=probe-b7-08-schedule-links.mjs（批7-08 新增）。
 *      【#113 联动重定目标 2026-11-24】池 manifest 增 calc 包（@juscite/dsh-calc，
 *      issue #113 calc 计算插件建包：formula_lookup/calc_crosscheck/calc_convert
 *      三工具面，零 HTTP 面）→ 本探针 M 段池态断言 9→10 包；**既存漂移归位**
 *      （非本票引入，随本批一并重锚具名）：#116 docs 15→18 三件后 M5/M6/M9 工具
 *      计数 47→50 未随批重锚；#121 批6 knowledge client 半后 M7 路由 48→54、
 *      M8 clientBundles 空→1 未随批重锚——本批归位后再加 calc：工具 53（50+3）、
 *      策略 53（49 on-request+4 auto）、路由 54 不变（calc 零 HTTP 面）、审计
 *      53+54、clientBundles 1；E/R/A/Z 四能力断言零改动；calc 包逐能力验收=
 *      probe-113-calc-toolface.mjs（#113 新增）。
 *   E 解析段（真文件）：UTF-8 文本 / GBK 字节（gb18030 回退）/ 手写 OOXML docx /
 *      手写 OOXML xlsx / 真文本层 PDF（vendored unpdf 真解析）/ 无文本层 PDF
 *      （needs_ocr=true）/ 老 .doc 具名 400 / 路径越界 400。
 *   R 脱敏段：跨 run 拆分手机号命中（段落级归一化）→ outputs/*.redacted.docx
 *      落盘、原文件字节不动；脱敏结构经插件自身 case_file_extract 回读输出
 *      docx 复核=原号码消失、掩码在位、无关段落原样（OOXML 级往返）。
 *   A 回填段：合成插件案库（JUSCITE_CASES_DB）+ 案卷起诉状 → case_autofill
 *      5 字段抽出回填（updated=5）→ 二次全 skipped（不覆盖）→ overwrite=true
 *      覆盖；库内值逐字段断言。**autoFill 能力收口面=本插件工具/路由面**：
 *      runtime 侧 POST /v1/juscite.cases.registry/cases/:id/autofill 维持具名
 *      501 fail-closed（W 静态断言源码在位）——路由级委托被 I-3 orphaned-turn
 *      fail-closed（server/approval-gate.ts 每 policy 先验 running turn）堵死，
 *      打穿=削弱不变量，禁区；两库 schema 不同域（runtime cases 表无
 *      subtitle/amount/case_type 列），桥接=业主决策残项（issue 回报具名）。
 *   Z 压缩包段：合成技能 zip 导入（SKILL.md+frontmatter→manifest.json
 *      contentHash 落盘）→ skill_catalog 在册 / skill_get 内容往返；负向：
 *      缺 SKILL.md / 路径穿越（技能文件路径不安全）/ 符号链接条目 具名拒。
 *   D 退役段：disposeAll 逆序退役 → 柜台表清空 / staging 清理 / 工具摘除。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/ApprovalGate，
 * 零端口零配额）；测试一律合成材料；DSH_HOME/JUSCITE_* 全部重定向临时目录
 * （插件 env 在模块加载期读取，故先设 env 后挂载；真实 ~/.dsh 零接触）。
 * 运行：node probes/probe-b7-01-engine-mount.mjs（全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');
const POOL = join(REPO, 'plugins', 'dsh-engine');
const POOL_MANIFEST = join(POOL, 'plugins.json');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
if (!existsSync(POOL_MANIFEST)) {
  console.error(`FAIL: plugins.json not found at ${POOL_MANIFEST}`);
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

// ---------------------------------------------------------------------------
// 合成夹具（zip writer / 最小 PDF 均与 juscite-dsh 探针同构，已对 vendored
// unpdf / OOXML 解析链实证过的合成形态）
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** 最小 deflate ZIP writer（docx/xlsx/技能包夹具共用）。 */
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const raw = Buffer.from(data);
    const deflated = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, deflated);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + deflated.length;
  }
  const centralSize = centrals.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** 最小真 PDF（有 text 参数=带文本层；空串=扫描件形态无文本层）。 */
function pdf(text) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = text === '' ? '' : `BT /F1 16 Tf 30 120 Td (${text}) Tj ET`;
  objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 手写 OOXML docx；paragraphs = string[][]（每段多 run，可拆跨 run 命中）。 */
function docx(paragraphs) {
  const body = paragraphs.map((runs) => `<w:p>${runs.map((run) => `<w:r><w:t xml:space="preserve">${escapeXml(run)}</w:t></w:r>`).join('')}</w:p>`).join('');
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'],
    ['word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
      + body + '</w:body></w:document>'],
  ]);
}

// ---------------------------------------------------------------------------
// env 重定向（插件在模块加载期读 DSH_HOME 系——先设 env 后挂载；finally 复原；
// 不设则 skills 落用户真实 ~/.dsh = 红线，故七键全部显式重定向）
// ---------------------------------------------------------------------------

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-b701-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const CASES_DB = join(ROOT, 'plugin-cases.db');
const REDACTION_DB = join(ROOT, 'plugin-redaction.db');
const RESEARCH_DIR = join(ROOT, 'plugin-research');
const WORKSPACE_DIR = join(ROOT, 'workspace');
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH'];
  // #124 案件域搬迁批1a（2026-11-25）：cases 插件证据面按 JUSCITE_DATA_DIR 定位存储（serve-entry 生产注入；进程内宿主探针同款种子通道，probe-122 env 种子先例）——缺省 fail-closed 具名拒开第二份数据面。

const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
  ['JUSCITE_CASES_DB', CASES_DB],
  ['JUSCITE_REDACTION_DB', REDACTION_DB],
  ['JUSCITE_RESEARCH_DIR', RESEARCH_DIR],
  ['JUSCITE_SKILLS_DIR', join(DSH_HOME, 'skills')],
  ['JUSCITE_SKILL_MARKET', join(DSH_HOME, 'skill-market')],
  ['JUSCITE_SKILL_TRASH', join(DSH_HOME, 'skill-trash')],
]) process.env[key] = value;

const cleanups = [];
cleanups.push(() => {
  for (const [key, value] of ENV_SAVED) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(ROOT, { recursive: true, force: true });
});
process.on('exit', () => { for (const fn of cleanups) { try { fn(); } catch { /* disposable */ } } });

// --- 案卷夹具（workspace_path 根）---
mkdirSync(WORKSPACE_DIR, { recursive: true });
mkdirSync(join(DSH_HOME, 'skills'), { recursive: true });
writeFileSync(join(WORKSPACE_DIR, '起诉状.txt'), [
  '北京市朝阳区人民法院',
  '民事起诉状',
  '案号：（2026）京0105民初1234号',
  '原告：张三',
  '被告：北京某某贸易有限公司',
  '案由：买卖合同纠纷',
  '诉讼标的：120000元',
  '诉讼请求：判令被告支付货款。',
].join('\n'), 'utf8');
writeFileSync(join(WORKSPACE_DIR, 'gbk说明.txt'), Buffer.from([0xC4, 0xe3, 0xba, 0xc3])); // GBK「你好」（非法严格 UTF-8 → gb18030 回退）
writeFileSync(join(WORKSPACE_DIR, '供货合同.docx'), docx([
  ['供货合同'],
  ['第十条 违约金：逾期付款按日万分之五计算。'],
]));
writeFileSync(join(WORKSPACE_DIR, '货款清单.xlsx'), zip([
  ['xl/sharedStrings.xml', '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>金额</t></si><si><t>货款</t></si></sst>'],
  ['xl/worksheets/sheet1.xml', '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>12345</v></c></row>'
    + '<row r="2"><c r="A2" t="s"><v>1</v></c></row>'
    + '</sheetData></worksheet>'],
]));
writeFileSync(join(WORKSPACE_DIR, 'contract.pdf'), pdf('Contract penalty clause'));
writeFileSync(join(WORKSPACE_DIR, 'scan.pdf'), pdf(''));
writeFileSync(join(WORKSPACE_DIR, '旧判例.doc'), Buffer.from([0xD0, 0xCF, 0x11, 0xE0])); // OLE 头（老 .doc 形态，仅验具名拒绝）
writeFileSync(join(WORKSPACE_DIR, 'outside.txt'), 'should never be reachable', 'utf8');

// 跨 run 拆分手机号的脱敏夹具（13800138000 拆两个 run；docxNormalizer 要解决的正是这个）
const PHONE = '13800138000';
writeFileSync(join(WORKSPACE_DIR, '授权书.docx'), docx([
  ['授权书'],
  [`联系电话${PHONE.slice(0, 6)}`, `${PHONE.slice(6)}请勿泄露`],
  ['本授权即时生效。'],
]));
const AUTHORIGINAL = readFileSync(join(WORKSPACE_DIR, '授权书.docx'));

// --- 插件案库（JUSCITE_CASES_DB；cases 表列=engine cases 包形状的夹具子集）---
{
  const db = new DatabaseSync(CASES_DB);
  db.exec(`CREATE TABLE cases (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    workspace_path TEXT,
    case_no TEXT,
    subtitle TEXT,
    party TEXT,
    amount TEXT,
    case_type TEXT,
    updated_at TEXT
  )`);
  db.prepare('INSERT INTO cases (id, title, workspace_path) VALUES (?, ?, ?)')
    .run('case_b701', '探针案（批7-01）', WORKSPACE_DIR);
  db.close();
}

// --- 插件脱敏库（JUSCITE_REDACTION_DB；redaction_rules 列=docx-redact 读取面）---
{
  const db = new DatabaseSync(REDACTION_DB);
  db.exec(`CREATE TABLE redaction_rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'regex',
    pattern TEXT NOT NULL,
    replacement TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1
  )`);
  db.prepare('INSERT INTO redaction_rules (id, name, kind, pattern, replacement, enabled) VALUES (?, ?, ?, ?, ?, 1)')
    .run('rule_probe_phone', '手机号', 'regex', '1[3-9][0-9]{9}', '[手机号已脱敏]');
  db.close();
}

// ---------------------------------------------------------------------------
// rig（进程内真宿主；approvalPolicy='auto'=serve-entry 缺省，审批门短路但仍验
// running-turn 归属——每次工具执行配 thread+running turn）
// ---------------------------------------------------------------------------

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b701-host-'));
cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }));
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
  const id = `thread_b701_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const WS_MODULE = 'juscite.bridge.juscite-workspace';
const SK_MODULE = 'juscite.bridge.juscite-skills';
const DOCS_MODULE = 'juscite.bridge.juscite-docs'; // 批7-02 #20 池增（本探针 M 段池态断言联动重定目标）
const FLOW_MODULE = 'juscite.bridge.juscite-flow'; // 批7-04 #22 池增（本探针 M 段池态断言联动重定目标）
const LEGAL_MODULE = 'juscite.bridge.juscite-legal'; // 批7-05 #23 池增（本探针 M 段池态断言联动重定目标）
const SL_MODULE = 'juscite.bridge.juscite-schedule-links'; // 批7-08 #26 池增（本探针 M 段池态断言联动重定目标）
const CASES_MODULE = 'juscite.bridge.juscite-cases'; // 批7-09 #27 池增（本探针 M 段池态断言联动重定目标）
const DP_MODULE = 'juscite.bridge.juscite-data-provider'; // #122 步6 池增（基线 7→8、G2 45→48 联动重定目标）
const KN_MODULE = 'juscite.bridge.juscite-knowledge'; // #121 批2 池增（基线 8→9；批2=挂载骨架零工具零路由）
const CALC_MODULE = 'juscite.bridge.juscite-calc'; // #113 池增（基线 9→10、工具 50→53 联动重定目标；含 #121 批6 client 半与 #116 docs 18 三件未随批重锚的既存漂移归位）
const BT_MODULE = 'juscite.bridge.juscite-butler'; // #114 池增（基线 10→11、工具 53→55、G2 54→60 联动重定目标；butler 巡检 2 工具+4 路由，data-provider #114 追加 manifest/law 两读面）
const VIZ_MODULE = 'juscite.bridge.juscite-viz'; // #115 池增（基线 11→12、工具 55→58 联动重定目标；viz 渲染 3 工具，零 HTTP 面=G2 60 不变）
const WS_TOOLS = ['case_files_list', 'case_file_read', 'case_file_extract', 'workspace_search', 'case_research_get', 'case_research_save', 'case_workspace_init', 'case_file_redact', 'case_autofill'];
// 技能域搬迁（2026-11-25）：skills 包 7→11（四模型工具 EXACT-NAME 承接面）。
const SK_TOOLS = ['skill_catalog', 'skill_get', 'skill_install', 'skill_uninstall', 'skill_restore', 'skill_import_zip', 'skill_save_custom',
  'search_skills', 'load_skill', 'refresh_skills', 'install_skill'];

const toolRun = async (module, name, args) => {
  const decl = host.moduleHost().toolsOf(module).find((t) => t.name === name);
  if (!decl) throw new Error(`tool ${name} not found on ${module}`);
  return decl.run(args, mkThread());
};
const toolErr = async (module, name, args) => {
  try {
    await toolRun(module, name, args);
    return { __err: undefined };
  } catch (err) {
    return { __err: String((err)?.message ?? err) };
  }
};

// =========================================================================
// M 挂载段：真宿主 mountFromManifest 全链
// =========================================================================

console.log('[b7-01] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', 'plugins.json → started=12 / failed=0 / skipped=0（整包挂载；单包失败会具名 failed 不静默；批7-05 #23 池增 legal 包=4→5；批7-08 #26 池增 schedule-links 包=5→6；批7-09 #27 池增 cases 包=6→7；#122 步6 池增 data-provider 包=7→8；#121 批2 池增 knowledge 包=8→9；#113 池增 calc 包=9→10；#114 池增 butler 包=10→11；#115 池增 viz 包=11→12）',
    report.started.length === 12 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/模块名', '十二模块 = workspace + skills + docs + flow + legal + schedule-links + cases + data-provider + knowledge + calc + butler + viz（patch 行 id 推断；docs=批7-02 联动、flow=批7-04 联动、legal=批7-05 联动、schedule-links=批7-08 联动、cases=批7-09 联动、data-provider=#122 步6 联动、knowledge=#121 批2 联动、calc=#113 联动、butler=#114 联动、viz=#115 联动）',
    report.started.map((r) => r.module).sort().join(',') === [WS_MODULE, SK_MODULE, DOCS_MODULE, FLOW_MODULE, LEGAL_MODULE, SL_MODULE, CASES_MODULE, DP_MODULE, KN_MODULE, CALC_MODULE, BT_MODULE, VIZ_MODULE].sort().join(','),
    report.started.map((r) => r.module).join(','));

  const wsTools = host.moduleHost().toolsOf(WS_MODULE).map((t) => t.name);
  const skTools = host.moduleHost().toolsOf(SK_MODULE).map((t) => t.name);
  check('M3/workspace九工具', 'workspace 9 工具全部落 ToolDecl（name 逐一对表）',
    WS_TOOLS.every((n) => wsTools.includes(n)), wsTools.sort().join(','));
  check('M4/skills十一工具', 'skills 11 工具全部落 ToolDecl（name 逐一对表；技能域搬迁四件 EXACT-NAME，2026-11-25）',
    SK_TOOLS.every((n) => skTools.includes(n)), skTools.sort().join(','));

  check('M5/出线面', '65 工具名（9+11+21+2+1+6+1+3+2+3，docs 21=批7-02+#116 联动 learn_template/contract_review/evidence_list+文书域搬迁三件 document_skill_execute/request_document_preferences/resolve_legal_document_template[2026-11-25]、skills 11=7+技能域搬迁四件 search_skills/load_skill/refresh_skills/install_skill[2026-11-25]、flow 2=批7-04、legal 1=批7-05、schedule-links 6=批7-08、case_risk 1=批7-09 联动；knowledge 六=#121 批3 联动 ingest/search/read_page/list_pages/status/migrate；calc 三=#113 联动 formula_lookup/calc_crosscheck/calc_convert；butler 二=#114 联动 butler_patrol_now/butler_notifications；viz 三=#115 联动 render_timeline/render_relation_graph/render_flowchart）经 registerToolNames EXACT-NAME 出线（模型嘴面激活前提）',
    WS_TOOLS.every((n) => externalNames.includes(n)) && SK_TOOLS.every((n) => externalNames.includes(n)) && externalNames.length === 65,
    externalNames.sort().join(','));
  check('M6/策略面', '策略随工具出线（缺省 on-request=写面过审批门的宿主口径；批7-09 联动 40→41；#121 批3 起 definition.policy 闭集出线：knowledge 读四面=auto[search/read_page/list_pages/status]、写两面=on-request[ingest/migrate]；#116 docs 三件 on-request 47→50【本批既存漂移归位：#116 未随批重锚本探针】；#113 calc 三件 on-request 50→53；#114 butler 二件 53→55=patrol_now on-request/notifications auto；#115 viz 三件 on-request 55→58；文书域搬迁三件 auto 58→61[原执行器面同 auto 口径零漂移，2026-11-25]；技能域搬迁四件 auto 三件[search/load/refresh]+install on-request 61→65[原 mcp-server 定义同 policy 零漂移，2026-11-25]）',
    externalPolicies.length === 65
    && externalPolicies.filter(([, p]) => p === 'on-request').length === 54
    && ['knowledge_search', 'knowledge_read_page', 'knowledge_list_pages', 'knowledge_status', 'butler_notifications', 'search_skills', 'load_skill', 'refresh_skills'].every((n) => externalPolicies.some(([k, p]) => k === n && p === 'auto')),
    JSON.stringify(externalPolicies));

  const routes = host.connectionFetchRoutesList();
  const wsRoutes = routes.filter((r) => r.pluginId === WS_MODULE).map((r) => r.path);
  const skRoutes = routes.filter((r) => r.pluginId === SK_MODULE).map((r) => r.path);
  const docsRoutes = routes.filter((r) => r.pluginId === DOCS_MODULE).map((r) => r.path);
  const slRoutes = routes.filter((r) => r.pluginId === SL_MODULE).map((r) => r.path);
  const casesRoutes = routes.filter((r) => r.pluginId === CASES_MODULE).map((r) => r.path);
  const dpRoutes = routes.filter((r) => r.pluginId === DP_MODULE).map((r) => r.path);
  const btRoutes = routes.filter((r) => r.pluginId === BT_MODULE).map((r) => r.path);
  check('M7/G2柜台路由', 'connection.fetch 9+21+37+14+39+5+6+10=141 条 exact 路由入 G2 柜台（skills 21=既有管理面 8+技能域搬迁 catalog 承接面 13 exact【list/refresh/install/detail/state/diagnostics/resolve-turn/资源三面/custombin 三面=动词路由形状；runtime M13+D2 对应 8 通道已退役】，2026-11-25；docs 37=既有 18+文书域搬迁 shelf 承接面 19 exact【21 通道三处 GET+POST 双面合一条+插件域审计只读面；runtime M04 对应 21 通道已退役】，2026-11-25；flow=批7-04 与 legal=批7-05 与 calc=#113 与 viz=#115 均零 HTTP 面；schedule-links 14=批7-08 联动 9 条+日程待办域搬迁 board 承接面 5 条【events 双面+update/delete/remind/deadline；runtime schedule 6 行随搬迁退役】；cases 39=批7-09 cases/risk 1+#124 批1a 证据面 7+#124 批1b 承接面 31【cases 29（CRUD/search/get/detail/三域/parties/stages/notes/conflicts/import 家族/autofill·analyze·recognize 501 具名/ai-requests/manifest）+clients 4+审计统一读面；runtime 对应 41 通道已退役】；data-provider 5=#122 步6 联动 3 条+#114 追加 manifest/law 两读面；knowledge 6=#121 批6 client 半路由；butler 10=#114 联动 4 条 state/patrol/notifications/settings+日程待办域搬迁 tasks 承接面 6 条【tasks 双面+complete/update/due/delete+audit-events 审计账读出口；runtime tasks 6 行随搬迁退役】；HTTP 服务接线已由 #122 步3 分派行接通）',
    wsRoutes.length === 9 && skRoutes.length === 21 && docsRoutes.length === 37 && slRoutes.length === 14 && casesRoutes.length === 39 && dpRoutes.length === 5 && btRoutes.length === 10 && routes.length === 141
    && routes.every((r) => !r.path.startsWith('/api/juscite-flow/'))
    && routes.every((r) => !r.path.startsWith('/api/juscite-legal/'))
    && routes.every((r) => !r.path.startsWith('/api/juscite-calc/'))
    && routes.every((r) => !r.path.startsWith('/api/juscite-viz/'))
    && wsRoutes.every((p) => p.startsWith('/api/juscite-workspace/'))
    && skRoutes.every((p) => p.startsWith('/api/juscite-skills/') || p.startsWith('/api/juscite-skills-catalog/'))
    && docsRoutes.every((p) => p.startsWith('/api/juscite-docs/'))
    && slRoutes.every((p) => p.startsWith('/api/juscite-schedule-links/'))
    && casesRoutes.every((p) => p.startsWith('/api/juscite-cases/'))
    && dpRoutes.every((p) => p.startsWith('/api/juscite-data-provider/'))
    && btRoutes.every((p) => p.startsWith('/api/juscite-butler/')),
    JSON.stringify({ ws: wsRoutes.length, sk: skRoutes.length, docs: docsRoutes.length, sl: slRoutes.length, cases: casesRoutes.length, dp: dpRoutes.length, bt: btRoutes.length }));

  check('M8/client面治理', 'clientBundles 恰 knowledge 1 件（#121 批6 client 半【本批既存漂移归位：批6 未随批重锚本探针空→1】；其余包宿主半端为主、client-* 渲染包不进池=不挂载即治理；fetch.register 面 #21 已验注册兼容）',
    host.clientBundles().length === 1 && host.clientBundles().every((b) => b.plugin === '@juscite/dsh-knowledge'),
    JSON.stringify(host.clientBundles()));

  const audit = host.auditLogList();
  check('M9/柜台审计', '每键审计日志点留痕（#21 批7-03；tools.register 65 笔[#121 批3 联动 41→47=knowledge 六工具；文书域搬迁联动 58→61=docs 三文书工具；技能域搬迁联动 61→65=skills 四工具，2026-11-25；#116 联动 47→50=docs 三件【本批既存漂移归位】；#113 联动 50→53=calc 三件；#114 联动 53→55=butler 二件；#115 联动 55→58=viz 三件] + connection.fetch.register 67 笔[#122 步6 联动 45→48；#121 批6 联动 48→54=knowledge client 六条【本批既存漂移归位】；#113 联动 54 不变=calc 零 HTTP 面；#114 联动 54→60=data-provider 追加 2+butler 4；#115 联动 60 不变=viz 零 HTTP 面；#124 联动 60→67=批1a 证据面 7；批1b 联动 67→98=承接面 31；文书域搬迁联动 98→117=docs shelf 承接面 19 exact；技能域搬迁联动 117→130=skills catalog 承接面 13 exact，2026-11-25]，谁/键/操作/结果四元组）',
    audit.filter((e) => e.key === 'tools' && e.op === 'register').length === 65
    && audit.filter((e) => e.key === 'connection' && e.op === 'fetch.register').length === 141
    && audit.every((e) => typeof e.pluginId === 'string' && typeof e.at === 'string' && (e.outcome === 'ok' || e.outcome === 'error')),
    JSON.stringify({ tools: audit.filter((e) => e.key === 'tools').length, connection: audit.filter((e) => e.key === 'connection').length }));
}

// =========================================================================
// E 解析段：case_file_extract 真合成文件
// =========================================================================

console.log('[b7-01] E 解析段');
{
  const utf8 = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: '起诉状.txt' });
  check('E1/UTF-8', 'UTF-8 文本直读（encoding=utf-8；正文具名内容在位）',
    utf8?.encoding === 'utf-8' && String(utf8?.text).includes('（2026）京0105民初1234号') && String(utf8?.text).includes('北京市朝阳区人民法院'),
    `encoding=${utf8?.encoding} len=${String(utf8?.text ?? '').length}`);

  const gbk = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: 'gbk说明.txt' });
  check('E2/GBK回退', '非法严格 UTF-8 → gb18030 回退（GBK「你好」正确解码）',
    gbk?.encoding === 'gb18030' && String(gbk?.text).includes('你好'),
    `encoding=${gbk?.encoding} text=${String(gbk?.text ?? '').slice(0, 20)}`);

  const contract = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: '供货合同.docx' });
  check('E3/DOCX', '手写 OOXML docx 解析（word/document.xml 抽文本；违约金条款具名在位）',
    String(contract?.text).includes('供货合同') && String(contract?.text).includes('逾期付款按日万分之五计算'),
    `kind=${contract?.kind} len=${String(contract?.text ?? '').length}`);

  const sheet = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: '货款清单.xlsx' });
  check('E4/XLSX', '手写 OOXML xlsx 解析（sharedStrings+sheet 行内 tab）',
    String(sheet?.text).includes('金额') && String(sheet?.text).includes('12345') && String(sheet?.text).includes('\t'),
    String(sheet?.text ?? '').slice(0, 40));

  const realPdf = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: 'contract.pdf' });
  check('E5/PDF真解析', '真文本层 PDF 经 vendored unpdf 解析（pages=1；文本具名在位）',
    realPdf?.kind === 'pdf' && Number(realPdf?.pages) === 1 && String(realPdf?.text).includes('Contract penalty'),
    `kind=${realPdf?.kind} pages=${realPdf?.pages} sample=${String(realPdf?.text ?? '').slice(0, 30)}`);

  const scan = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: 'scan.pdf' });
  check('E6/扫描件不编造', '无文本层 PDF → needs_ocr=true + 空文本（不编造正文纪律）',
    scan?.needs_ocr === true && String(scan?.text ?? '').trim() === '',
    `needs_ocr=${scan?.needs_ocr} textLen=${String(scan?.text ?? '').length}`);

  const legacy = await toolErr(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: '旧判例.doc' });
  check('E7/.doc具名拒', '老 .doc → 具名 400 提示（明确「另存为 docx」，不静默猜）',
    legacy.__err !== undefined && legacy.__err.includes('.doc') && legacy.__err.includes('docx'),
    legacy.__err);

  const traversal = await toolErr(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: '../outside.txt' });
  check('E8/越界拒', '路径越界（..）→ 具名拒（案卷目录约束不跨出）',
    traversal.__err !== undefined && traversal.__err.length > 0,
    traversal.__err);
}

// =========================================================================
// R 脱敏段：case_file_redact 跨 run 命中 + 结构级往返
// =========================================================================

console.log('[b7-01] R 脱敏段');
{
  const before = readFileSync(join(WORKSPACE_DIR, '授权书.docx'));
  const redact = await toolRun(WS_MODULE, 'case_file_redact', { case_id: 'case_b701', path: '授权书.docx' });
  check('R1/跨run命中', '跨 run 拆分手机号命中（段落级归一化拼 run 后规则命中；hits 具名规则+计数）',
    redact?.changed === 1 && Array.isArray(redact?.hits) && redact.hits.some((h) => h.rule === '手机号' && h.count === 1),
    JSON.stringify(redact));
  check('R2/输出落盘', '输出写 outputs/*.redacted.docx（默认命名）；原文件字节不动',
    redact?.output === 'outputs/授权书.redacted.docx' && existsSync(join(WORKSPACE_DIR, 'outputs', '授权书.redacted.docx'))
    && readFileSync(join(WORKSPACE_DIR, '授权书.docx')).equals(before),
    `output=${redact?.output} bytes=${redact?.bytes}`);

  const roundTrip = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b701', path: 'outputs/授权书.redacted.docx' });
  const text = String(roundTrip?.text ?? '');
  check('R3/结构脱敏复核', '脱敏结构经插件自身 extract 回读输出 docx：原号码 13800138000 消失、掩码在位、无关段落原样（OOXML 级往返=段落重写单 run 且其余段落未动）',
    !text.includes(PHONE) && text.includes('[手机号已脱敏]') && text.includes('授权书') && text.includes('本授权即时生效。'),
    text.slice(0, 60));
}

// =========================================================================
// A 回填段：case_autofill 插件面收口（501 桩 fail-closed 边界 W 静态断言）
// =========================================================================

console.log('[b7-01] A 回填段');
{
  const dbValue = () => {
    const db = new DatabaseSync(CASES_DB, { readOnly: true });
    try { return db.prepare('SELECT case_no, subtitle, party, amount, case_type FROM cases WHERE id = ?').get('case_b701'); } finally { db.close(); }
  };

  const first = await toolRun(WS_MODULE, 'case_autofill', { case_id: 'case_b701', path: '起诉状.txt' });
  check('A1/首次回填', '起诉状 → 抽出案号/法院(subtitle)/原告(party)/标的额(amount)/案由(case_type) 五字段，updated=5 skipped=0（默认只填空）',
    first?.case_id === 'case_b701' && first?.extracted?.case_no === '（2026）京0105民初1234号'
    && first?.extracted?.subtitle === '北京市朝阳区人民法院' && first?.extracted?.party === '原告：张三'
    && first?.extracted?.amount === '120000元' && first?.extracted?.case_type === '买卖合同纠纷'
    && first?.updated?.length === 5 && first?.skipped?.length === 0,
    JSON.stringify(first));

  const row1 = dbValue();
  check('A2/库内落值', '回填报件真写插件案库（五列逐字段断言）',
    row1?.case_no === '（2026）京0105民初1234号' && row1?.subtitle === '北京市朝阳区人民法院'
    && row1?.party === '原告：张三' && row1?.amount === '120000元' && row1?.case_type === '买卖合同纠纷',
    JSON.stringify(row1));

  const second = await toolRun(WS_MODULE, 'case_autofill', { case_id: 'case_b701', path: '起诉状.txt' });
  check('A3/不覆盖', '二次回填 → updated=0 skipped=5（已有值不覆盖；口径保真）',
    second?.updated?.length === 0 && second?.skipped?.length === 5, JSON.stringify(second));

  const third = await toolRun(WS_MODULE, 'case_autofill', { case_id: 'case_b701', path: '起诉状.txt', overwrite: true });
  check('A4/显式覆盖', 'overwrite=true → updated=5（覆盖口径；回填后应让用户核对=工具描述纪律）',
    third?.updated?.length === 5 && third?.skipped?.length === 0, JSON.stringify({ updated: third?.updated, skipped: third?.skipped }));

  const missing = await toolErr(WS_MODULE, 'case_autofill', { case_id: 'case_b701', path: '不存在.txt' });
  check('A5/缺文件404', '材料不存在 → 具名 404（不静默）', missing.__err !== undefined && missing.__err.includes('不存在'), missing.__err);

  // 501 边界（W 静态断言）：runtime 路由面 fail-closed 原样在位。路由级委托被
  // I-3 orphaned-turn fail-closed（server/approval-gate.ts：每 policy 先验
  // running turn，409 fail-closed）堵死——打穿=削弱不变量=禁区；本票收口面=
  // 插件工具/柜台路由面（A1-A4 实证），runtime 路由的桥接残项=业主决策（回报具名）。
  // 【#124 批1b】501 边界随模块搬迁改在插件承接面（registry.js /autofill；原
  // runtime cases-registry.ts 已退役——插件面即唯一数据面，桥接残项=业主决策）。
  const src = readFileSync(join(REPO, 'plugins', 'dsh-engine', 'cases', 'registry.js'), 'utf8');
  check('A6/501边界在位', 'cases 承接面 autofill 具名 501 fail-closed 原样（not_implemented+待业主圈定文案在位；#124 批1b 起=插件 registry.js）',
    src.includes("bridgeMissingRoute('/autofill'") && src.includes("'not_implemented'")
    && src.includes('执行面待业主圈定批次'),
    'registry.js autofill 501 stub 静态在位');
}

// =========================================================================
// Z 压缩包段：skill_import_zip 读取+导入门禁
// =========================================================================

console.log('[b7-01] Z 压缩包段');
{
  const skillMd = [
    '---',
    'name: probe-skill-b701',
    'description: 批7-01 验收合成技能（零真实内容）。',
    'category: 合成',
    'version: 0.1.0',
    '---',
    '',
    '# probe-skill-b701',
    '',
    '合成技能正文（探针材料，无任何真实法条/案件内容）。',
  ].join('\n');
  const goodZip = zip([
    ['SKILL.md', skillMd],
    ['references/合成附表.md', '# 附表\n\n合成附表内容。'],
  ]);
  const goodZipPath = join(ROOT, 'probe-skill-b701.zip');
  writeFileSync(goodZipPath, goodZip);

  const imported = await toolRun(SK_MODULE, 'skill_import_zip', { path: goodZipPath });
  check('Z1/导入', '合成技能 zip 导入成功（skill.name 对表；落 $DSH_HOME/skills/probe-skill-b701）',
    imported?.ok === true && imported?.skill?.name === 'probe-skill-b701', JSON.stringify(imported));

  const manifestPath = join(DSH_HOME, 'skills', 'probe-skill-b701', 'manifest.json');
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
  check('Z2/管理台账', 'manifest.json 落盘（source=import/contentHash/fileCount 管理面在位）',
    manifest?.name === 'probe-skill-b701' && manifest?.source === 'import'
    && typeof manifest?.contentHash === 'string' && manifest.contentHash.length === 64 && manifest?.fileCount === 2,
    JSON.stringify(manifest));

  const catalog = await toolRun(SK_MODULE, 'skill_catalog', {});
  const listed = (catalog?.skills ?? []).find((s) => s.name === 'probe-skill-b701');
  check('Z3/目录在册', 'skill_catalog 已装区在册（skills[] 面板面 + installedCount=1）',
    listed !== undefined && String(listed?.description).includes('批7-01') && catalog?.installedCount === 1,
    JSON.stringify({ names: catalog?.skills?.map((s) => s.name), installedCount: catalog?.installedCount }));

  const detail = await toolRun(SK_MODULE, 'skill_get', { name: 'probe-skill-b701' });
  check('Z4/读取往返', 'skill_get 内容往返（SKILL.md 原文可读=zip 条目数据零损）',
    String(detail?.content).includes('# probe-skill-b701') && String(detail?.content).includes('合成附表内容') === false && String(detail?.content).includes('合成技能正文'),
    String(detail?.content ?? '').slice(0, 40));

  const noSkill = zip([['README.md', '没有 SKILL.md 的包']]);
  const noSkillPath = join(ROOT, 'no-skill.zip');
  writeFileSync(noSkillPath, noSkill);
  const noSkillErr = await toolErr(SK_MODULE, 'skill_import_zip', { path: noSkillPath });
  check('Z5/缺SKILL拒', '无 SKILL.md 包 → 具名拒（技能 ZIP 包中未找到 SKILL.md）',
    noSkillErr.__err !== undefined && noSkillErr.__err.includes('SKILL.md'), noSkillErr.__err);

  const slipZip = zip([
    ['SKILL.md', skillMd],
    ['../evil.txt', 'traversal payload'],
  ]);
  const slipPath = join(ROOT, 'slip.zip');
  writeFileSync(slipPath, slipZip);
  const slipErr = await toolErr(SK_MODULE, 'skill_import_zip', { path: slipPath });
  check('Z6/穿越拒', '条目路径穿越（..）→ 具名拒（技能包包含越界文件路径=installFromZip 条目循环先拒；writePackageFiles 不安全兜底双闸；ZIP 解压不跨出安装根）',
    slipErr.__err !== undefined && slipErr.__err.includes('越界文件路径'), slipErr.__err);

  const symlinkZip = zip([
    ['SKILL.md', skillMd],
    ['linked.md', 'irrelevant'],
  ]);
  // 把第二个条目的 unixMode 改成 S_IFLNK（0o120000）——中央目录 externalAttributes 高 16 位
  const patched = Buffer.from(symlinkZip);
  const eocd = patched.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = patched.readUInt16LE(eocd + 10);
  let cursor = patched.readUInt32LE(eocd + 16);
  for (let index = 0; index < count; index += 1) {
    const nameLen = patched.readUInt16LE(cursor + 28);
    const extraLen = patched.readUInt16LE(cursor + 30);
    const commentLen = patched.readUInt16LE(cursor + 32);
    if (patched.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8') === 'linked.md') {
      patched.writeUInt32LE((0o120000 << 16) >>> 0, cursor + 38);
    }
    cursor = cursor + 46 + nameLen + extraLen + commentLen;
  }
  const symlinkPath = join(ROOT, 'symlink.zip');
  writeFileSync(symlinkPath, patched);
  const symlinkErr = await toolErr(SK_MODULE, 'skill_import_zip', { path: symlinkPath });
  check('Z7/符号链接拒', '符号链接条目（unixMode S_IFLNK）→ 具名拒（技能包不能包含符号链接）',
    symlinkErr.__err !== undefined && symlinkErr.__err.includes('符号链接'), symlinkErr.__err);
}

// =========================================================================
// D 退役段：disposeAll 逆序退役
// =========================================================================

console.log('[b7-01] D 退役段');
{
  const order = host.disposeAll();
  check('D1/退役', 'disposeAll → 模块逆序退役（两模块在册；G2 柜台路由表清空；审计簿为 ledger 语义退役不清=历史留痕）',
    order.includes(WS_MODULE) && order.includes(SK_MODULE)
    && host.connectionFetchRoutesList().length === 0 && host.auditLogList().length >= 33,
    JSON.stringify(order));
  check('D2/工具摘除', '退役后 ToolDecl 摘除（两模块 toolsOf 空）',
    host.moduleHost().toolsOf(WS_MODULE).length === 0 && host.moduleHost().toolsOf(SK_MODULE).length === 0,
    'toolsOf empty');
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  const stagedLeft = existsSync(stagedRoot) ? readdirSync(stagedRoot) : [];
  check('D3/staging清理', 'staging 目录清理（<dataDir>/dsh-plugins/staged 空）',
    stagedLeft.length === 0, JSON.stringify(stagedLeft));
}

process.exit(finish('probe-b7-01-engine-mount'));
