#!/usr/bin/env node
/**
 * probe-b7-02-docs-mount — 批7-02（issue #20）文书生成管线插件化整合验收探针。
 *
 * 执行口径（业主 2026-11-21 器官移植禁令更正评论，晚于票面「平推/移植」原文）：
 * buildDocx 零依赖 OOXML 写出器 + 模板 CRUD + {{var}} 渲染 + missing 字段跟踪
 * **不再语义移植进 runtime**——整包 @juscite/dsh-docs 驻留 plugins/dsh-engine/docs/
 * （PROVENANCE.md：engine fork origin/main @ eae34cfb 逐字节等值拷贝，零 compat
 * 补丁——15 工具全带 execute 过宿主挂载期硬校验），经 DSH 宿主按 plugins.json
 * 装配（3 插件池：workspace+skills+docs）。docs 包经宿主挂载即 G5 复活载体
 * （feature-checklist G5 行批7-02 联动改写），落点 M04 文档模块域，runtime/src 零改动。
 *
 * 验收画像（票面 DoD「模板渲染产出真 docx（Word 可开）；{{var}} 缺字段如实报不静默」
 * + 挂载面探针 = juscite-dsh probe-docs/probe-docx/probe-documents/probe-docarchive
 * 四件的宿主挂载版微改）：
 *   M 挂载段：真宿主 mountFromManifest 全链——started=10 / failed=0 / skipped=0
 *      【批7-04 #22 联动 3→4、批7-05 #23 联动 4→5、批7-08 #26 联动 5→6、
 *      批7-09 #27 联动 6→7、data-provider=#122、knowledge=#121 批2 → 9、
 *      calc=#113 → 10】；
 *      docs 模块 juscite.bridge.juscite-docs 18 工具落 ToolDecl + EXACT-NAME 出线
 *      （全池 53=9+7+18+2+1+6+1+6+3【批7-08 联动 31→33→34→40、批7-09 联动 40→41、
 *      #121 批3 联动 41→47、#116 联动 47→50：docs 15→18 三新工具=learn_template/
 *      contract_review/evidence_list、#113 联动 50→53：calc 三新工具=formula_lookup/
 *      calc_crosscheck/calc_convert】）
 *      + 策略面；G2 柜台 /api/juscite-docs/* 18 条 fetch 路由（全池
 *      54=9+8+18+0+0+9+1+3+6【批7-08 联动 schedule-links 9 条、批7-09 联动 cases 1 条、
 *      #122 data-provider 3 条、#121 批6 knowledge client 6 条；docs 面 #116 零新增、
 *      calc 面 #113 零新增】）；
 *      内置模板幂等播种 2 件（民事起诉状/律师函，占位符按
 *      正文首次出现排序）；柜台审计簿留痕。docs 能力断言（T/X/K/F/D 段）零改动。
 *   T 模板 CRUD + 渲染段：CRUD 面经包导出 service（createDocsService——模型面
 *      template 工具仅 list/render，create/update/delete 上游设计走 HTTP 面
 *      /api/juscite-docs/templates/*，Juscite 宿主只落 G2 柜台登记；HTTP 服务
 *      接线= #21 具名残项，本票不接线，故 CRUD 验收取 service 导出函数=HTTP
 *      handler 同一闭包调用面）：create（占位符自动提取/去重/首现序）→ update
 *      （占位符随正文重提取）→ delete → 渲染具名 404。渲染面走模型工具：
 *      全变量（missing 空且值替换在位）→ 缺变量（**missing 如实报不静默**：
 *      missing 列表逐名精确 + 正文保留 {{…}} 原文）→ 空 vars 全缺。
 *   X docx 导出段（DoD 核心）：doc_export format=docx → 落盘文件 ZIP 级结构断言
 *      （EOCD→中央目录恰 3 部件 [Content_Types].xml/_rels/.rels/word/document.xml
 *      + ContentTypes Override wordprocessingml.document.main+xml + .rels Target
 *      word/document.xml + document.xml w: 命名空间/ATX 标题 <w:b/> 加粗/sectPr
 *      + inflate 真解压）+ 渲染值在位；跨插件往返 = docs 产物经 workspace 包
 *      case_file_extract 独立 OOXML 解析回读（渲染值具名命中）；
 *      **Word(COM)/WPS(COM) 真开**（Documents.Open→Content.Text 具名文本+加粗
 *      run 检测→Close(0) 不落盘；COM 服务器按 pid 快照差集清理，非按映像名盲杀）。
 *   K 文书库生命周期段：create manual → update（revision+1+版本快照）→ versions
 *      倒序 → restore_version（恢复前再快照可再撤）→ save_render（source=render/
 *      render_id 溯源）→ list 关键词检索 → delete 软删 → trash_list 在册 →
 *      get 具名「在回收站」404 → restore_trash → 二次 delete → purge（连版本清除）。
 *   F 负向段：doc_export 文件名含路径分隔符/`..` 具名 400（防穿越）、渲染记录
 *      不存在具名 404、文书不存在具名 404、空标题 400、模板删除后渲染 404、
 *      md 默认导出落盘（缺字段渲染件保留 {{…}} 如实落盘）。
 *   D 退役段：disposeAll 逆序退役 → 3 模块摘除 / 柜台路由表清空 / staging 清理。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/ApprovalGate，
 * 零端口零配额）；测试一律合成材料；DSH_HOME/JUSCITE_* 八键全部重定向临时目录
 * （插件在 apply/模块加载期读 env——先设 env 后挂载；真实 ~/.dsh 零接触）。
 * 运行：node probes/probe-b7-02-docs-mount.mjs（全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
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
if (!existsSync(join(POOL, 'docs', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/docs/index.js not found at ${POOL}`);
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
// env 重定向（workspace/skills/docs 三包都在模块加载或 apply 期读 DSH_HOME 系——
// 先设 env 后挂载；finally 复原；真实 ~/.dsh 零接触）
// ---------------------------------------------------------------------------

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-b702-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const DOCS_DB = join(ROOT, 'docs-data', 'docs.db');
const EXPORTS_DIR = join(ROOT, 'docs-data', 'exports');
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH'];
  // #124 案件域搬迁批1a（2026-11-25）：cases 插件证据面按 JUSCITE_DATA_DIR 定位存储（serve-entry 生产注入；进程内宿主探针同款种子通道，probe-122 env 种子先例）——缺省 fail-closed 具名拒开第二份数据面。

const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
  ['JUSCITE_DOCS_DB', DOCS_DB],
  ['JUSCITE_CASES_DB', join(ROOT, 'plugin-cases.db')],
  ['JUSCITE_REDACTION_DB', join(ROOT, 'plugin-redaction.db')],
  ['JUSCITE_RESEARCH_DIR', join(ROOT, 'plugin-research')],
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

// --- 插件案库夹具（X4 跨插件往返：case 的 workspace_path 指向 docs 导出目录）---
{
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(ROOT, 'plugin-cases.db'));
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
    .run('case_b702', '探针案（批7-02）', EXPORTS_DIR);
  db.close();
}

// ---------------------------------------------------------------------------
// rig（进程内真宿主；approvalPolicy='auto'=serve-entry 缺省；每次工具执行配
// thread+running turn——I-3 orphaned-turn fail-closed 先验归属）
// ---------------------------------------------------------------------------

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b702-host-'));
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
  const id = `thread_b702_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const WS_MODULE = 'juscite.bridge.juscite-workspace';
const SK_MODULE = 'juscite.bridge.juscite-skills';
const DOCS_MODULE = 'juscite.bridge.juscite-docs';
const DOCS_TOOLS = [
  'template_list', 'template_render', 'doc_export',
  'document_list', 'document_get', 'document_create', 'document_update', 'document_delete',
  'document_save_render', 'document_attachment', 'document_versions', 'document_restore_version',
  'document_trash_list', 'document_restore_trash', 'document_purge',
  // #116 联动 15→18（2026-11-24）：模板学习/合同审查 runner/证据清单生成
  'learn_template', 'contract_review', 'evidence_list',
];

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
// M 挂载段：真宿主 mountFromManifest 全链（5 插件池；flow=批7-04 #22、
// legal=批7-05 #23 池增，本探针 M 段池态断言联动重定目标 4→5 包/33→34 工具/
// 审计 33→34，docs 断言零改动）
// =========================================================================

console.log('[b7-02] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', 'plugins.json → started=12 / failed=0 / skipped=0（7=批7 终态[flow=批7-04 #22、legal=批7-05 #23、schedule-links=批7-08 #26、cases=批7-09 #27 联动] + data-provider=#122 + knowledge=#121 批2 + calc=#113 + butler=#114 + viz=#115 在树；失败具名不静默）',
    report.started.length === 12 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/docs模块名', 'docs 模块 = juscite.bridge.juscite-docs 在 started（patch 行 id 推断）',
    report.started.some((r) => r.module === DOCS_MODULE),
    report.started.map((r) => r.module).join(','));

  const docsTools = host.moduleHost().toolsOf(DOCS_MODULE).map((t) => t.name);
  check('M3/docs十八工具', 'docs 21 工具全部落 ToolDecl（name 逐一对表；15 既有 + #116 联动 learn_template/contract_review/evidence_list 三件 + 文书域搬迁 document_skill_execute/request_document_preferences/resolve_legal_document_template 三件[2026-11-25]）',
    DOCS_TOOLS.every((n) => docsTools.includes(n)) && docsTools.length === 21, docsTools.sort().join(','));

  check('M4/出线面', '全池 65 工具名（9+11+21+2+1+6+1+6+3+2+3[knowledge 6=#121 批3 在树；skills 11=7+技能域搬迁四件 search_skills/load_skill/refresh_skills/install_skill[2026-11-25]；docs 21=#116 18+文书域搬迁三件；calc 3=#113 联动 formula_lookup/calc_crosscheck/calc_convert；butler 2=#114 联动 butler_patrol_now/butler_notifications；viz 3=#115 联动 render_timeline/render_relation_graph/render_flowchart]，flow 2=批7-04、legal 1=批7-05、schedule-links 6=批7-08、case_risk 1=批7-09）经 registerToolNames EXACT-NAME 出线；docs 21 在列',
    externalNames.length === 65 && DOCS_TOOLS.every((n) => externalNames.includes(n)),
    externalNames.sort().join(','));
  check('M5/策略面', '策略随工具出线（缺省 on-request=写面过审批门的宿主口径；全池 65[批7-09 联动 40→41、#121 批3 联动 41→47、#116 联动 47→50、#113 联动 50→53、#114 联动 53→55、#115 联动 55→58、文书域搬迁三件 auto 58→61、技能域搬迁四件 auto 三件+install on-request 61→65]）',
    externalPolicies.length === 65 && DOCS_TOOLS.every((n) => externalPolicies.some(([k, p]) => k === n && p === 'on-request')),
    `total=${externalPolicies.length}`);

  const routes = host.connectionFetchRoutesList();
  const docsRoutes = routes.filter((r) => r.pluginId === DOCS_MODULE).map((r) => r.path);
  check('M6/G2柜台路由', 'connection.fetch /api/juscite-docs/* 37 条 exact 路由入 G2 柜台（docs 37=既有 18+文书域搬迁 shelf 承接面 19 exact【21 通道三处 GET+POST 双面合一条+插件域审计只读面；runtime M04 对应 21 通道已退役】，2026-11-25；全池 117=9+8+37+0+0+9+39[cases=批7-09 1+#124 批1a 证据面 7+#124 批1b 承接面 31]+5[data-provider=#122 步6 3+#114 追加 manifest/law]+6[knowledge client=#121 批6 在树]+4[butler=#114]+13[skills catalog=技能域搬迁承接面 13 exact，2026-11-25]；docs 路由面 #116 零新增、calc 面 #113 零新增；flow=批7-04 与 legal=批7-05 与 calc=#113 与 viz=#115 均零 HTTP 面；HTTP 服务接线已由 #122 步3 分派行接通）',
    docsRoutes.length === 37 && routes.length === 130
    && routes.every((r) => !r.path.startsWith('/api/juscite-flow/'))
    && routes.every((r) => !r.path.startsWith('/api/juscite-legal/'))
    && routes.every((r) => !r.path.startsWith('/api/juscite-calc/'))
    && routes.every((r) => !r.path.startsWith('/api/juscite-viz/'))
    && docsRoutes.every((p) => p.startsWith('/api/juscite-docs/')),
    `docs=${docsRoutes.length} total=${routes.length}`);

  const list = await toolRun(DOCS_MODULE, 'template_list', {});
  const seeded = list?.templates ?? [];
  const complaint = seeded.find((t) => t.name === '民事起诉状');
  const letter = seeded.find((t) => t.name === '律师函');
  check('M7/内置播种', '空库首开幂等播种 2 内置模板（民事起诉状/律师函），占位符按正文首次出现排序',
    seeded.length === 2 && complaint !== undefined && letter !== undefined
    && JSON.stringify(complaint.placeholders) === JSON.stringify(['当事人', '案由', '诉讼请求', '事实与理由', '具状人'])
    && JSON.stringify(letter.placeholders) === JSON.stringify(['收件人', '委托人', '事项', '正文', '落款']),
    JSON.stringify(seeded.map((t) => [t.name, t.placeholders])));

  const audit = host.auditLogList();
  check('M8/柜台审计', '每键审计日志点留痕（#21；全池 tools.register 65 笔[#121 批3 联动 41→47、#116 联动 47→50、#113 联动 50→53、#114 联动 53→55、#115 联动 55→58、文书域搬迁联动 58→61=docs 三文书工具、技能域搬迁联动 61→65=skills 四工具，2026-11-25] + connection.fetch.register 60 笔[#122 45→48、#121 批6 联动 48→54；#113 联动 54 不变=calc 零 HTTP 面；#114 联动 54→60=data-provider 追加 2+butler 4；#115 联动 60 不变=viz 零 HTTP 面；文书域搬迁联动 98→117=docs shelf 承接面 19 exact；技能域搬迁联动 117→130=skills catalog 承接面 13 exact，2026-11-25]，四元组形态）',
    audit.filter((e) => e.key === 'tools' && e.op === 'register').length === 65
    && audit.filter((e) => e.key === 'connection' && e.op === 'fetch.register').length === 130
    && audit.every((e) => typeof e.pluginId === 'string' && typeof e.at === 'string' && (e.outcome === 'ok' || e.outcome === 'error')),
    `tools=${audit.filter((e) => e.key === 'tools').length} connection=${audit.filter((e) => e.key === 'connection').length}`);
}

// =========================================================================
// T 模板 CRUD + 渲染段（CRUD=包导出 service（HTTP handler 同一闭包调用面）；
// 渲染=模型工具面；missing 如实报不静默）
// =========================================================================

console.log('[b7-02] T 模板渲染段');
let fullRenderId = '';
let partialRenderId = '';
{
  // staged 包定位（挂载期拷贝+junction shim；host 与本探针 import 同 URL=同模块实例）
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  let stagedDocsDir = '';
  for (const dir of existsSync(stagedRoot) ? readdirSync(stagedRoot) : []) {
    const pj = join(stagedRoot, dir, 'package.json');
    if (existsSync(pj) && JSON.parse(readFileSync(pj, 'utf8')).name === '@juscite/dsh-docs') {
      stagedDocsDir = join(stagedRoot, dir);
      break;
    }
  }
  const docsPkg = await import(pathToFileURL(join(stagedDocsDir, 'index.js')).href);
  const crudDbPath = join(ROOT, 'crud-probe.db');
  const svc = docsPkg.createDocsService(docsPkg.openDocsDatabase(crudDbPath), crudDbPath);

  const created = svc.createTemplate({
    name: '探针函件', kind: '函件',
    body: '致：{{收件单位}}\n事项：{{案号}}与{{收件单位}}相关。\n落款：{{经办人}}',
  });
  const createdId = created?.id ?? '';
  check('T1/模板CRUD创建', '模板 CRUD 创建（service 导出面）：{{占位符}} 自动提取（去重+首现序：收件单位/案号/经办人）',
    createdId !== '' && JSON.stringify(created?.placeholders) === JSON.stringify(['收件单位', '案号', '经办人']),
    JSON.stringify(created?.placeholders));

  const updated = svc.updateTemplate(createdId, { body: '致：{{收件单位}}\n新增：{{补充事项}}' });
  check('T2/模板CRUD更新', '模板 CRUD 更新：占位符随正文重提取（收件单位/补充事项）',
    updated?.id === createdId && JSON.stringify(updated?.placeholders) === JSON.stringify(['收件单位', '补充事项']),
    JSON.stringify(updated?.placeholders));

  const complaint = (await toolRun(DOCS_MODULE, 'template_list', {})).templates.find((t) => t.name === '民事起诉状');
  const full = await toolRun(DOCS_MODULE, 'template_render', {
    template_id: complaint.id,
    vars: { 当事人: '张三', 案由: '买卖合同纠纷', 诉讼请求: '判令支付货款12万元', 事实与理由: '被告拖欠货款', 具状人: '张三' },
  });
  fullRenderId = full?.render?.id ?? '';
  check('T3/全变量渲染', '全变量渲染（模型工具面）：missing 空且五处值替换在位（不静默不猜）',
    full?.missing?.length === 0 && fullRenderId !== ''
    && String(full?.content).includes('当事人：张三') && String(full?.content).includes('案由：买卖合同纠纷')
    && String(full?.content).includes('判令支付货款12万元'),
    `missing=${JSON.stringify(full?.missing)} renderId=${fullRenderId}`);

  const partial = await toolRun(DOCS_MODULE, 'template_render', {
    template_id: complaint.id,
    vars: { 当事人: '张三' },
  });
  partialRenderId = partial?.render?.id ?? '';
  check('T4/missing如实报', '缺字段如实报不静默：missing 四名逐项精确（案由/诉讼请求/事实与理由/具状人）+ 正文保留 {{…}} 原文',
    JSON.stringify(partial?.missing) === JSON.stringify(['案由', '诉讼请求', '事实与理由', '具状人'])
    && String(partial?.content).includes('{{案由}}') && String(partial?.content).includes('{{具状人}}')
    && String(partial?.content).includes('当事人：张三'),
    `missing=${JSON.stringify(partial?.missing)}`);

  const empty = await toolRun(DOCS_MODULE, 'template_render', { template_id: complaint.id, vars: {} });
  check('T5/空vars全缺', '空 vars → 全部占位符 missing、正文与模板原文逐字一致',
    JSON.stringify(empty?.missing) === JSON.stringify(['当事人', '案由', '诉讼请求', '事实与理由', '具状人'])
    && String(empty?.content).includes('# 民事起诉状') && String(empty?.content).includes('{{当事人}}'),
    `missing=${empty?.missing?.length}`);

  // 删除路径留给 F7（delete → 渲染 404）；此处先验删前状态在册
  check('T6/CRUD在册', 'CRUD 自建模板与内置两件并存在册（service listTemplates=3）',
    svc.listTemplates().length === 3 && svc.getTemplate(createdId)?.name === '探针函件',
    `total=${svc.listTemplates().length}`);
}

// =========================================================================
// X docx 导出段（DoD 核心：真 docx，Word 可开）
// =========================================================================

const listComPids = () => {
  const ps = spawnSync('powershell', ['-NoProfile', '-Command',
    'Get-Process WINWORD,wps -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }'], { encoding: 'utf8', timeout: 60_000 });
  return String(ps.stdout ?? '').split(/\s+/).filter((s) => /^\d+$/.test(s)).map(Number);
};
const COM_PROCS_BEFORE = new Set(listComPids());
const killComDelta = () => {
  const newPids = listComPids().filter((id) => !COM_PROCS_BEFORE.has(id));
  for (const pid of newPids) spawnSync('taskkill', ['/PID', String(pid), '/F', '/T'], { stdio: 'ignore', timeout: 60_000 });
  const remaining = listComPids().filter((id) => !COM_PROCS_BEFORE.has(id));
  return { newCount: newPids.length, remaining };
};

console.log('[b7-02] X docx 导出段');
let exportedDocxPath = '';
let exportedDocxName = '';
{
  const exported = await toolRun(DOCS_MODULE, 'doc_export', {
    render_id: fullRenderId, filename: '探针起诉状', format: 'docx',
  });
  exportedDocxPath = exported?.path ?? '';
  exportedDocxName = exported?.filename ?? '';
  const buf = exportedDocxPath !== '' && existsSync(exportedDocxPath) ? readFileSync(exportedDocxPath) : null;
  check('X1/docx落盘', 'doc_export format=docx 落盘（bytes>0；文件名清洗+强制 .docx 后缀；路径在重定向导出目录内）',
    buf !== null && Number(exported?.bytes) > 0 && exportedDocxName === '探针起诉状.docx'
    && resolve(exportedDocxPath).startsWith(resolve(EXPORTS_DIR)),
    `path=${exportedDocxPath} bytes=${exported?.bytes} name=${exportedDocxName}`);

  // ZIP 级结构断言：EOCD → 中央目录恰 3 部件 → 逐条目 inflate
  const entries = [];
  if (buf !== null) {
    let eocd = -1;
    for (let i = buf.length - 22; i >= 0 && i > buf.length - 66_000; i -= 1) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd >= 0) {
      const count = buf.readUInt16LE(eocd + 10);
      let ptr = buf.readUInt32LE(eocd + 16);
      for (let i = 0; i < count; i += 1) {
        if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
        const nameLen = buf.readUInt16LE(ptr + 28);
        const extraLen = buf.readUInt16LE(ptr + 30);
        const commentLen = buf.readUInt16LE(ptr + 32);
        const localOffset = buf.readUInt32LE(ptr + 42);
        const localNameLen = buf.readUInt16LE(localOffset + 26);
        const dataStart = localOffset + 30 + localNameLen;
        const compressedSize = buf.readUInt32LE(ptr + 20);
        entries.push({ name: buf.slice(ptr + 46, ptr + 46 + nameLen).toString('utf8'), data: buf.slice(dataStart, dataStart + compressedSize) });
        ptr += 46 + nameLen + extraLen + commentLen;
      }
    }
  }
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  const contentTypes = byName.has('[Content_Types].xml') ? inflateRawSync(byName.get('[Content_Types].xml')).toString('utf8') : '';
  const rels = byName.has('_rels/.rels') ? inflateRawSync(byName.get('_rels/.rels')).toString('utf8') : '';
  const documentXmlSrc = byName.has('word/document.xml') ? inflateRawSync(byName.get('word/document.xml')).toString('utf8') : '';
  check('X2/三部件结构', 'OOXML 三部件恰齐（[Content_Types].xml / _rels/.rels / word/document.xml；真 deflate 可解压；ContentTypes Override wordprocessingml main+xml；.rels Target=word/document.xml）',
    entries.length === 3
    && contentTypes.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')
    && rels.includes('Target="word/document.xml"') && rels.includes('officeDocument/2006/relationships/officeDocument'),
    `entries=${JSON.stringify(entries.map((e) => e.name))}`);
  check('X3/documentXml内容', 'document.xml：w: 命名空间 + 渲染值具名在位（张三/买卖合同纠纷/判令支付货款12万元）+ ATX 标题加粗 run（<w:b/>）+ sectPr 页面设置 + 无残留 {{',
    documentXmlSrc.includes('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"')
    && documentXmlSrc.includes('当事人：张三') && documentXmlSrc.includes('案由：买卖合同纠纷')
    && documentXmlSrc.includes('判令支付货款12万元')
    && documentXmlSrc.includes('<w:b/>') && documentXmlSrc.includes('<w:sectPr>')
    && !documentXmlSrc.includes('{{'),
    `len=${documentXmlSrc.length} bold=${documentXmlSrc.includes('<w:b/>')}`);

  // 跨插件往返：docs 产物经 workspace 包 case_file_extract 独立 OOXML 解析回读
  const roundtrip = await toolRun(WS_MODULE, 'case_file_extract', { case_id: 'case_b702', path: exportedDocxName });
  check('X4/跨插件往返', 'docs 产物经 workspace 包独立解析回读（render 值具名命中=可被第三方 OOXML 读者读出）',
    String(roundtrip?.text).includes('当事人：张三') && String(roundtrip?.text).includes('判令支付货款12万元'),
    `kind=${roundtrip?.kind} len=${String(roundtrip?.text ?? '').length}`);
}

// Word(COM)/WPS(COM) 真开（DoD「Word 可开」字面验收；COM 服务器按 pid 快照差集清理）
const comKill = killComDelta();
{
  const resultPath = join(ROOT, 'com-open-result.json');
  const docPath = exportedDocxPath.replace(/\\/g, '/');
  const ps1 = `\uFEFF# probe-b7-02-docs-mount X5/X6: Word/WPS COM open check
$resultPath = '${resultPath.replace(/\\/g, '/')}'
$docPath = '${docPath}'
$out = [ordered]@{}
function Open-Check($name, $progid) {
  $r = [ordered]@{ app = $name }
  $app = $null; $doc = $null
  try {
    $app = New-Object -ComObject $progid
    $app.Visible = $false
    try { $app.DisplayAlerts = 0 } catch {}
    $doc = $app.Documents.Open($docPath)
    $text = $doc.Content.Text
    $r.opened = $true
    $r.hasTitle = $text.Contains('民事起诉状')
    $r.hasVars = ($text.Contains('张三') -and $text.Contains('买卖合同纠纷') -and $text.Contains('判令支付货款12万元'))
    $find = $doc.Content
    $found = $find.Find.Execute('诉讼请求')
    if ($found) { $r.bold = $find.Font.Bold } else { $r.bold = 'text-not-found' }
  } catch {
    $r.error = $_.Exception.Message
  } finally {
    try { if ($doc) { $doc.Close(0) } } catch {}
    try { if ($app) { $app.Quit() } } catch {}
  }
  return $r
}
$out.word = Open-Check 'word' 'Word.Application'
$out.wps  = Open-Check 'wps'  'KWPS.Application'
$json = ConvertTo-Json $out -Depth 4
[IO.File]::WriteAllText($resultPath, $json, (New-Object System.Text.UTF8Encoding($false)))
`;
  const scriptPath = join(ROOT, 'com-open-check.ps1');
  writeFileSync(scriptPath, ps1, 'utf8');
  spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { encoding: 'utf8', timeout: 180_000 });
  let com = null;
  try { com = JSON.parse(readFileSync(resultPath, 'utf8')); } catch { /* parse fail → checks below report */ }
  const word = com?.word ?? {};
  const wps = com?.wps ?? {};
  check('X5/Word真开', 'Word(COM) Documents.Open 真开 buildDocx 产物：标题/渲染值具名命中 + 标题 run 加粗（DoD「Word 可开」字面验收）',
    word.opened === true && word.hasTitle === true && word.hasVars === true && Number(word.bold) !== 0,
    JSON.stringify(word));
  check('X6/WPS真开', 'WPS(COM) 真开同一产物：标题/渲染值具名命中（Word/WPS 双读者）',
    wps.opened === true && wps.hasTitle === true && wps.hasVars === true,
    JSON.stringify(wps));
  check('X7/COM进程纪律', 'COM 服务器按 pid 快照差集清理（本次新增 WINWORD/wps 进程杀净不残留；快照前已有进程不误伤）',
    comKill.remaining.length === 0, `before=${COM_PROCS_BEFORE.size} newSpawned=${comKill.newCount} remaining=${JSON.stringify(comKill.remaining)}`);
}

// =========================================================================
// K 文书库生命周期段（版本链 + 回收站；对照主仓 M04 documents-shelf）
// =========================================================================

console.log('[b7-02] K 文书库生命周期段');
{
  const doc = await toolRun(DOCS_MODULE, 'document_create', {
    title: '探针备忘', content: '第一版正文：货款 12 万元。', kind: '备忘', case_id: 'case_b702',
  });
  const docId = doc?.document?.id ?? '';
  check('K1/document_create', '文书库创建（manual 源；标题/正文/类别/关联案件在位）',
    docId !== '' && doc?.document?.source === 'manual' && doc?.document?.revision === 1
    && String(doc?.document?.content).includes('货款 12 万元') && doc?.document?.case_id === 'case_b702',
    `id=${docId} rev=${doc?.document?.revision}`);

  const updated = await toolRun(DOCS_MODULE, 'document_update', { id: docId, content: '第二版正文：改判货款 15 万元。' });
  const versions1 = await toolRun(DOCS_MODULE, 'document_versions', { id: docId });
  check('K2/更新快照', 'update 正文 → revision+1 + 旧状态落 doc_versions 快照（note=update，rev=1 版在册）',
    updated?.document?.revision === 2 && String(updated?.document?.content).includes('15 万元')
    && (versions1?.versions?.length ?? 0) === 1 && versions1.versions[0]?.revision === 1
    && String(versions1.versions[0]?.content).includes('12 万元'),
    `rev=${updated?.document?.revision} versions=${versions1?.versions?.length}`);

  const restored = await toolRun(DOCS_MODULE, 'document_restore_version', { id: docId, version_id: versions1.versions[0].id });
  const versions2 = await toolRun(DOCS_MODULE, 'document_versions', { id: docId });
  check('K3/版本恢复可再撤', 'restore_version：正文回 v1 + revision+1 + 恢复前再快照（可再撤，versions=2）',
    restored?.document?.revision === 3 && String(restored?.document?.content).includes('12 万元')
    && (versions2?.versions?.length ?? 0) === 2,
    `rev=${restored?.document?.revision} versions=${versions2?.versions?.length}`);

  const saved = await toolRun(DOCS_MODULE, 'document_save_render', { render_id: fullRenderId });
  check('K4/渲染入库', 'document_save_render：渲染结果入库（source=render；render_id 溯源在位）',
    saved?.document?.source === 'render' && saved?.document?.render_id === fullRenderId
    && String(saved?.document?.content).includes('当事人：张三'),
    `id=${saved?.document?.id} source=${saved?.document?.source}`);

  const listed = await toolRun(DOCS_MODULE, 'document_list', { query: '12 万元' });
  check('K5/关键词检索', 'document_list 关键词命中正文（恢复 v1 后的探针备忘在列；渲染入库件不含该串）',
    listed?.count === 1 && listed.documents[0]?.id === docId,
    `count=${listed?.count} ids=${JSON.stringify((listed?.documents ?? []).map((d) => d.id))}`);

  const trashed = await toolRun(DOCS_MODULE, 'document_delete', { id: docId });
  const getErr = await toolErr(DOCS_MODULE, 'document_get', { id: docId });
  const trashList = await toolRun(DOCS_MODULE, 'document_trash_list', {});
  check('K6/软删入回收站', 'delete → 软删（get 具名「在回收站」404；trash_list 在册）',
    trashed?.ok === true && String(getErr.__err).includes('回收站')
    && (trashList?.documents ?? []).some((d) => d.id === docId),
    `getErr=${getErr.__err}`);

  const restoredDoc = await toolRun(DOCS_MODULE, 'document_restore_trash', { id: docId });
  check('K7/回收站恢复', 'restore_trash：deleted_at 清空，文书回到库内可读',
    restoredDoc?.document?.deleted_at === '' && String(restoredDoc?.document?.content).includes('12 万元'),
    `deleted_at=${restoredDoc?.document?.deleted_at}`);

  await toolRun(DOCS_MODULE, 'document_delete', { id: docId });
  const purged = await toolRun(DOCS_MODULE, 'document_purge', { id: docId });
  const purgeErr = await toolErr(DOCS_MODULE, 'document_get', { id: docId });
  const trashAfter = await toolRun(DOCS_MODULE, 'document_trash_list', {});
  const versionsErr = await toolErr(DOCS_MODULE, 'document_versions', { id: docId });
  check('K8/彻底删', 'purge：文书+连版本彻底清除（trash_list 不再在册；get/versions 具名 404）',
    purged?.purged === true && String(purgeErr.__err).includes('不存在')
    && !(trashAfter?.documents ?? []).some((d) => d.id === docId)
    && String(versionsErr.__err).includes('不存在'),
    `purgeErr=${purgeErr.__err}`);
}

// =========================================================================
// F 负向段（具名拒，不静默）
// =========================================================================

console.log('[b7-02] F 负向段');
{
  const slash = await toolErr(DOCS_MODULE, 'doc_export', { render_id: fullRenderId, filename: 'a/b.docx', format: 'docx' });
  check('F1/路径分隔符拒', '导出文件名含 / → 具名拒（basename 强制）',
    String(slash.__err).includes('路径分隔符'), slash.__err);
  const traversal = await toolErr(DOCS_MODULE, 'doc_export', { render_id: fullRenderId, filename: '探针..docx', format: 'docx' });
  check('F2/穿越拒', '导出文件名含 .. → 具名拒（防止路径穿越）',
    String(traversal.__err).includes('..'), traversal.__err);
  const noRender = await toolErr(DOCS_MODULE, 'doc_export', { render_id: 'render_missing_probe', format: 'docx' });
  check('F3/渲染记录不存在', 'render_id 不存在 → 具名 404（不静默猜）',
    String(noRender.__err).includes('不存在'), noRender.__err);
  const noDoc = await toolErr(DOCS_MODULE, 'document_get', { id: 'document_missing_probe' });
  check('F4/文书不存在', 'document_get 不存在 id → 具名 404',
    String(noDoc.__err).includes('不存在'), noDoc.__err);
  const noTitle = await toolErr(DOCS_MODULE, 'document_create', { title: '', content: 'x' });
  check('F5/空标题拒', 'document_create 空标题 → 具名 400',
    String(noTitle.__err).includes('标题'), noTitle.__err);
  const mdExport = await toolRun(DOCS_MODULE, 'doc_export', { render_id: partialRenderId });
  check('F6/md默认导出', 'doc_export 缺省 format=md → Markdown 落盘（缺字段渲染件保留 {{…}} 原文如实落盘）',
    mdExport?.format === 'md' && existsSync(String(mdExport?.path))
    && readFileSync(String(mdExport?.path), 'utf8').includes('{{案由}}'),
    `path=${mdExport?.path}`);
}

// =========================================================================
// F2b 模板删除负向（service CRUD 面收尾：delete → 渲染具名 404）
// =========================================================================

{
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  let stagedDocsDir = '';
  for (const dir of existsSync(stagedRoot) ? readdirSync(stagedRoot) : []) {
    const pj = join(stagedRoot, dir, 'package.json');
    if (existsSync(pj) && JSON.parse(readFileSync(pj, 'utf8')).name === '@juscite/dsh-docs') {
      stagedDocsDir = join(stagedRoot, dir);
      break;
    }
  }
  const docsPkg = await import(pathToFileURL(join(stagedDocsDir, 'index.js')).href);
  const crudDbPath = join(ROOT, 'crud-probe.db');
  const svc = docsPkg.createDocsService(docsPkg.openDocsDatabase(crudDbPath), crudDbPath);
  const createdId = svc.listTemplates().find((t) => t.name === '探针函件')?.id ?? '';
  const del = svc.deleteTemplate(createdId);
  let delRenderErr = '';
  try { svc.renderTemplate(createdId, {}); } catch (err) { delRenderErr = String(err?.message ?? err); }
  check('F7/模板删除', 'template_delete → 删除后渲染具名 404「模板不存在」（探针自建模板，内置两件不动）',
    del?.ok === true && delRenderErr.includes('模板不存在') && svc.listTemplates().length === 2,
    `del=${del?.ok} err=${delRenderErr}`);
}

// =========================================================================
// D 退役段：disposeAll 逆序退役
// =========================================================================

console.log('[b7-02] D 退役段');
{
  const order = host.disposeAll();
  check('D1/退役', 'disposeAll → 三模块逆序退役（docs 在册；G2 柜台路由表清空）',
    order.includes(DOCS_MODULE) && order.includes(WS_MODULE) && order.includes(SK_MODULE)
    && host.connectionFetchRoutesList().length === 0,
    JSON.stringify(order));
  check('D2/工具摘除', '退役后 ToolDecl 摘除（docs toolsOf 空）',
    host.moduleHost().toolsOf(DOCS_MODULE).length === 0, 'toolsOf empty');
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  const stagedLeft = existsSync(stagedRoot) ? readdirSync(stagedRoot) : [];
  check('D3/staging清理', 'staging 目录清理（<dataDir>/dsh-plugins/staged 空）',
    stagedLeft.length === 0, JSON.stringify(stagedLeft));
}

process.exit(finish('probe-b7-02-docs-mount'));
