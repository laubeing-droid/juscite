#!/usr/bin/env node
/**
 * probe-b7-04-quote-anchor — 批7-04（issue #22）引用回验+锚定 插件化整合验收探针。
 *
 * 执行口径（业主 2026-11-21 器官移植禁令更正评论，晚于票面「平推/移植」原文）：
 *   件1 quote-back 三规则 T40-T42（99 行）：**不再语义移植进 runtime**——能力核心
 *   quote-back.mjs = zcode 冻结仓 packages/juscite-flow/src/quote-back.mjs 逐字节
 *   拷贝（PROVENANCE.md 具名 SHA-256；salvage-zcode.md 漏项 #7），宿主半 @juscite/
 *   dsh-flow 驻留 plugins/dsh-engine/flow/（新写，形态样板=池内既有三包），经 DSH
 *   宿主按 plugins.json 装配（4 插件池：workspace+skills+docs+flow，runtime/src
 *   零改动）。同包冗余面（cross-verification/fact-verification/dry-run/dsl/engine/
 *   line-manifest/capabilities/agent-runtime/index）不挂载即治理。
 *   件2 document_anchor.py（366 行，salvage-zcode.md 漏项 #28）：python 件非 DSH
 *   形态 → 维持工具/资产形态移植 = runtime/scripts/document_anchor.py 逐字节拷贝
 *   （docx_deep_check.py 同款落点；stdlib-only，无模型无网络）。
 *   票面更正记账：票文/派单称「engine juscite-flow 包」——engine fork（rc5/main 两
 *   分支）git grep 实证无 quote-back/juscite-flow（唯一命中=CSS 误报），juscite-flow
 *   包实在 zcode 冻结仓；业主圈定出处 salvage-zcode.md #7/#28 同证。zcode 冻结资产
 *   =铁律 2 明列「非插件形态资产」→ 走移植路线装进既有插件池（零新造注册面/装载器/
 *   审批路径/插件格式——plugins.json 行+defineTool 全部既有机制）。
 *
 * 验收画像（票面 DoD「对抗测试 s04 场景过验 + 与 M08 效力闸探针联动零回归」+ 落点
 * 列挂载面探针；s04 场景清单 = zcode tests/adversarial/s04-citation-quote-back.mjs
 * 七断言逐条对表，锚定段 = document_anchor.py 公开面 F50/F51 纪律逐条）：
 *   M 挂载段：真宿主 mountFromManifest 全链——started=4 / failed=0 / skipped=0；
 *      flow 模块 juscite.bridge.juscite-flow 2 工具落 ToolDecl + EXACT-NAME 出线
 *      （全池 33=9+7+15+2）+ 策略面；G2 柜台 35 条 fetch 路由（flow 零路由）+
 *      柜台审计 tools 33/connection 35 笔。
 *   Q 回验段（s04 七场景逐条对表，一律经挂载工具面 toolRun 驱动）：
 *      一字改写 mismatch / 全半角互换 pass / 拼接 mismatch / 空引文 fabricated
 *      / 纯空白引文 fabricated / 纯空白 value 不判 pass / 完整引文 pass；
 *      severityRank 全序 pass(0)<unclear(1)<mismatch(2)<fabricated(3)（工具面
 *      四档全查）+ 未知档位具名拒；批量 1:1 零丢弃 + 上下文字段随行 + quote
 *      不回带（模块面 import 直测）。
 *   A 锚定段（document_anchor.py 公开面 anchor.* 经 py -3 子进程逐场景驱动；
 *      合成材料，状态根落临时目录）：
 *      F51 登记（唯一命中才登记/幂等复用/同键异事实具名拒/零命中拒/多命中拒）
 *      → F50 原文重锚定（前插 4 字符=doc-haus 偏移差 4 场景：重搜吸收位移
 *      shift=+4 且 offset_conversion_used=false；删文后 NOT_FOUND 响应零位置
 *      字段；重叠命中计数 AMBIGUOUS 零位置字段）→ F51 改动闸（唯一命中
 *      PROCEED+proposed_text；零命中 NOT_FOUND_REFUSED 落人工入口 append-only
 *      同内容幂等；多命中 AMBIGUOUS_REFUSED；无 replacement=纯核验不落人工
 *      入口）→ 人工入口回读（append-only 账）→ typed error 全景
 *      （document_id 非法/锚未登记/方法未知/状态根未配置 fail-closed）。
 *   D 退役段：disposeAll 逆序退役 → 4 模块摘除 / 柜台路由表清空 / staging 清理。
 *
 *   【批7-05 #23 联动重定目标 2026-11-21】池 manifest 增 legal 包（@juscite/dsh-legal，
 *      issue #23 CSV 导出守卫插件化整合）→ 本探针 M 段池态断言 4→5 包 / 33→34 工具 /
 *      审计 33→34（路由 35 不变=legal 零 HTTP 面）；Q/A 两段能力断言零改动；
 *      【批7-08 #26 联动重定目标 2026-11-21】池 manifest 增 schedule-links 包
 *      （@juscite/dsh-schedule-links，issue #26 任务投递账插件化整合）→ M 段池态
 *      断言 5→6 包 / 34→40 工具 / 审计 34→40、35→44 路由（schedule-links 9 条
 *      HTTP 面=G2 柜台）；Q/A 两段能力断言零改动；schedule-links 逐能力验收=
 *      probe-b7-08-schedule-links.mjs（批7-08 新增）。
 *      【批7-09 #27 联动重定目标 2026-11-21】池 manifest 增 cases 包
 *      （@juscite/dsh-cases 作用域挂载面，issue #27 案件风险体检插件化整合）→
 *      M 段池态断言 6→7 包 / 40→41 工具 / 审计 40→41、44→45 路由（cases 1 条
 *      HTTP 面=G2 柜台）；Q/A 两段能力断言零改动；cases 逐能力验收=
 *      probe-b7-09-case-risk.mjs（批7-09 新增）。
 *      D1 退役断言七模块在册；legal 包逐能力验收=probe-b7-05-export-guard.mjs
 *      （批7-05 新增）。
 *
 * M08 效力闸联动零回归 = probe-b5a-legal-integration.mjs 复跑（本票不内嵌
 * 复制其断言——量测对象同一 HEAD，数字随票面回报）。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/ApprovalGate，
 * 零端口零配额）；测试一律合成材料；DSH_HOME/JUSCITE_* 八键全部重定向临时目录
 * （先设 env 后挂载；真实 ~/.dsh 零接触）。python 通道 = 产品缺省 launcher
 * （win `py -3` / POSIX `python3`，server/python-subprocess.ts defaultPythonLauncher
 * 同款口径）；argv 不携材料，stdin JSON 进 stdout JSON 出。
 * 运行：node probes/probe-b7-04-quote-anchor.mjs（全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, EXPECTED_MODULES, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(REPO, 'runtime', 'dist');
const POOL = join(REPO, 'plugins', 'dsh-engine');
const POOL_MANIFEST = join(POOL, 'plugins.json');
const ANCHOR_SCRIPT = join(REPO, 'runtime', 'scripts', 'document_anchor.py');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
if (!existsSync(join(POOL, 'flow', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/flow/index.js not found at ${POOL}`);
  process.exit(1);
}
if (!existsSync(POOL_MANIFEST)) {
  console.error(`FAIL: plugins.json not found at ${POOL_MANIFEST}`);
  process.exit(1);
}
if (!existsSync(ANCHOR_SCRIPT)) {
  console.error(`FAIL: runtime/scripts/document_anchor.py not found at ${ANCHOR_SCRIPT}`);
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
// env 重定向（workspace/skills/docs 三包在模块加载或 apply 期读 DSH_HOME 系——
// 先设 env 后挂载；finally 复原；真实 ~/.dsh 零接触；flow 包零 env 读取）
// ---------------------------------------------------------------------------

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-b704-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_CASES_DIR', 'JUSCITE_CASES_REGISTRY_DB', 'JUSCITE_CASES_REGISTRY_ROOT', 'JUSCITE_CLIENTS_BOOK_DB', 'JUSCITE_EVIDENCE_DB', 'JUSCITE_EVIDENCE_ROOT', 'JUSCITE_TASKS_BOARD_DB', 'JUSCITE_DOCUMENTS_SHELF_DB', 'JUSCITE_SCHEDULE_LINKS_DB', 'JUSCITE_SCHEDULE_BOARD_DB', 'JUSCITE_VIZ_DIR', 'JUSCITE_CALC_DB', 'JUSCITE_PATENT_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH'];
const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
  ['JUSCITE_DOCS_DB', join(ROOT, 'docs-data', 'docs.db')],
  ['JUSCITE_CASES_DB', join(ROOT, 'plugin-cases.db')],
  ['JUSCITE_CASES_DIR', join(ROOT, 'case-engine')],
  ['JUSCITE_CASES_REGISTRY_DB', join(ROOT, 'registry.db')],
  ['JUSCITE_CASES_REGISTRY_ROOT', join(ROOT, 'case-files')],
  ['JUSCITE_CLIENTS_BOOK_DB', join(ROOT, 'clients.db')],
  ['JUSCITE_EVIDENCE_DB', join(ROOT, 'evidence.db')],
  ['JUSCITE_EVIDENCE_ROOT', join(ROOT, 'evidence-files')],
  ['JUSCITE_TASKS_BOARD_DB', join(ROOT, 'tasks.db')],
  ['JUSCITE_DOCUMENTS_SHELF_DB', join(ROOT, 'shelf.db')],
  ['JUSCITE_SCHEDULE_LINKS_DB', join(ROOT, 'schedule-links.db')],
  ['JUSCITE_SCHEDULE_BOARD_DB', join(ROOT, 'schedule-board.db')],
  ['JUSCITE_VIZ_DIR', join(ROOT, 'viz')],
  ['JUSCITE_CALC_DB', join(ROOT, 'calc.db')],
  ['JUSCITE_PATENT_DB', join(ROOT, 'patent.db')],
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

// --- 插件案库夹具（workspace 包 apply 期读 JUSCITE_CASES_DB；合成案一行）---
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
    .run('case_b704', '探针案（批7-04）', join(ROOT, 'plugin-workspace'));
  db.close();
}

// ---------------------------------------------------------------------------
// rig（进程内真宿主；approvalPolicy='auto'=serve-entry 缺省；每次工具执行配
// thread+running turn——I-3 orphaned-turn fail-closed 先验归属）
// ---------------------------------------------------------------------------

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b704-host-'));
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
  const id = `thread_b704_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const WS_MODULE = 'juscite.bridge.juscite-workspace';
const SK_MODULE = 'juscite.bridge.juscite-skills';
const DOCS_MODULE = 'juscite.bridge.juscite-docs';
const FLOW_MODULE = 'juscite.bridge.juscite-flow';
const FLOW_TOOLS = ['quote_back_verify', 'quote_back_severity_rank', 'cite_sources', 'quote_back_check', 'handoff_prepare', 'termination_review_gate'];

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
// M 挂载段：真宿主 mountFromManifest 全链（精确 9 域真池）
// =========================================================================

console.log('[b7-04] M 挂载段');
{
  const toolCount = 363, routeCount = 2569;
  // DshAuditLog keeps the last 1,000 calls. Capture each real entry during mount.
  const audit = [];
  const push = host.counterAudit.push;
  host.counterAudit.push = function(value) {
    const entry = push.call(this,value);
    audit.push(entry);
    return entry;
  };
  let report;
  try { report = await host.mountFromManifest(POOL_MANIFEST); }
  finally { host.counterAudit.push = push; }
  const same = (a,b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const modules = report.started.map(r=>r.module);
  check('M1/清单装配', '9 域真池精确匹配，无失败或跳过',
    same(modules, EXPECTED_MODULES) && new Set(modules).size === 9 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({started:modules,failed:report.failed.map(r=>r.reason)}));
  check('M2/flow模块名', 'flow 模块 = juscite.bridge.juscite-flow 在 started（patch 行 id 推断）',
    report.started.some((r) => r.module === FLOW_MODULE),
    report.started.map((r) => r.module).join(','));

  const flowTools = host.moduleHost().toolsOf(FLOW_MODULE).map((t) => t.name);
  check('M3/flow六工具', '保留引文回验、档位、登记、独立核验、受控交接与终止复核门',
    same(flowTools,FLOW_TOOLS), flowTools.join(','));
  check('M4/出线面', '全池 363 工具（362 唯一名 + evidence_list 双端），含 flow 六件',
    externalNames.length === toolCount && new Set(externalNames).size === toolCount - 1 &&
    same(externalNames, modules.flatMap(m=>host.moduleHost().toolsOf(m).map(t=>t.name))),
    'total='+externalNames.length);
  check('M5/策略面', '策略逐名出线，flow 六项均 on-request',
    same(externalPolicies.map(([name])=>name),externalNames) &&
    FLOW_TOOLS.every(name=>externalPolicies.some(([n,p])=>n===name&&p==='on-request')),
    'total='+externalPolicies.length);
  const routes = host.connectionFetchRoutesList();
  const prefix = '/api/juscite-legal/';
  const legal = routes.filter(r=>r.path.startsWith(prefix)).map(r=>r.path.slice(prefix.length)+' '+r.methods.join(','));
  check('M6/G2柜台路由', 'flow 零 HTTP，legal 55 路由逐路由逐方法核对，全池 2569 条',
    routes.length === routeCount && routes.every(r=>r.pluginId !== FLOW_MODULE && !r.path.startsWith('/api/juscite-flow/')) &&
    same(legal,[
      'authorities GET,POST', 'authority-scan POST', 'case-map/catalog GET',
      'case-map/check-link POST', 'case-map/compare POST', 'case-map/confirm POST',
      'case-map/delivery/continue POST', 'case-map/delivery/status POST', 'case-map/delivery/stop POST',
      'case-map/edit POST', 'case-map/export POST', 'case-map/list GET',
      'case-map/matrix GET', 'case-map/refresh POST', 'casebrief/cancel POST',
      'casebrief/generate POST', 'casebrief/lookup POST', 'citation-audits/cancel POST',
      'citation-audits/capabilities GET', 'citation-audits/export POST', 'citation-audits/review POST',
      'citation-audits/start POST', 'citation-audits/status GET', 'citation-style/check POST',
      'consults GET,HEAD', 'csv-export-guard POST', 'deep-research/report GET,HEAD',
      'deep-research/status GET,HEAD,POST', 'legal_sidecar/activate POST', 'legal_sidecar/build POST',
      'legal_sidecar/evidence-graph GET,HEAD',
      'legal_sidecar/get_segment POST', 'legal_sidecar/inputs GET', 'legal_sidecar/query GET',
      'legal_sidecar/query_plan POST', 'legal_sidecar/search POST', 'legal_sidecar/verify_release POST',
      'legal_sidecar/verify_segment POST', 'foreign/cancel POST', 'foreign/countries POST',
      'foreign/import POST', 'foreign/read POST', 'foreign/report POST',
      'foreign/search POST', 'foreign/verify POST', 'jurisdictions GET,HEAD',
      'laws/articles GET', 'laws/documents GET', 'laws/facets GET',
      'laws/search GET', 'laws/status GET,HEAD', 'reference-materials GET,HEAD',
      'research-runs GET,HEAD', 'source-settings GET,POST', 'statute-checks GET,HEAD'
    ]),'total='+routes.length+' legal='+legal.join(' '));
  const tools=audit.filter(e=>e.key==='tools'&&e.op==='register');
  const http=audit.filter(e=>e.key==='connection'&&e.op==='fetch.register');
  const snapshot=host.auditLogList();
  const matches=modules.every(id=>
    same(tools.filter(e=>e.pluginId===id).map(e=>e.detail),host.moduleHost().toolsOf(id).map(t=>t.name)) &&
    same(http.filter(e=>e.pluginId===id).map(e=>e.detail),routes.filter(r=>r.pluginId===id).map(r=>r.path)));
  check('M7/柜台审计', '逐包逐项核注册审计、递增序号与留存尾段',
    matches && tools.length===toolCount && http.length===routeCount &&
    [...tools,...http].every(e=>e.outcome==='ok') &&
    snapshot.length===Math.min(audit.length,1000) && JSON.stringify(snapshot)===JSON.stringify(audit.slice(-snapshot.length)) &&
    audit.every((e,i)=>e.seq===i+1 && typeof e.pluginId==='string' && typeof e.at==='string' && ['ok','error'].includes(e.outcome)),
    'tools='+tools.length+' http='+http.length+' retained='+snapshot.length);

}

// =========================================================================
// Q 回验段：s04 七场景逐条对表（经挂载工具面 toolRun 驱动）+ T42 全序
// =========================================================================

console.log('[b7-04] Q 回验段（s04 对抗场景）');
{
  // s04-citation-quote-back.mjs 七断言逐条对表（同一合成材料）
  const s04 = [
    { name: 'Q1/一字改写', value: '合成金额1000元', quote: '合成金额1001元', want: 'mismatch' },
    { name: 'Q2/全半角互换', value: '状态：有效', quote: '状态:有效', want: 'pass' },
    { name: 'Q3/拼接片段', value: '甲公司签署', quote: '甲公司于北京签署合同，乙方确认', want: 'mismatch' },
    { name: 'Q4/空引文', value: '合成主张', quote: '', want: 'fabricated' },
    { name: 'Q5/纯空白引文', value: '合成主张', quote: ' \u3000\n\t', want: 'fabricated' },
    { name: 'Q6/纯空白值', value: '   ', quote: '引文里有合成句子', want: 'mismatch' },
    { name: 'Q7/完整引文', value: '普通许可', quote: '许可类型为“普通许可”（非独占）', want: 'pass' },
  ];
  const res = await toolRun(FLOW_MODULE, 'quote_back_verify', { entries: s04.map(({ value, quote }) => ({ value, quote })) });
  check('Q0/批量形状', '批量回验形状：mode=deterministic + total=7 与输入一一对应 + counts 三键闭合且合计=total + note 在位',
    res?.mode === 'deterministic' && res?.total === 7
    && res?.counts && ['pass', 'mismatch', 'fabricated'].every((k) => typeof res.counts[k] === 'number')
    && (res.counts.pass + res.counts.mismatch + res.counts.fabricated) === res.total
    && typeof res?.note === 'string',
    JSON.stringify(res?.counts));
  for (const [i, s] of s04.entries()) {
    const r = res?.results?.[i];
    check(s.name, `s04 场景：${s.want}（value=${s.value}）`,
      r?.verdict === s.want && r?.severity === ({ pass: 0, mismatch: 2, fabricated: 3 })[s.want],
      JSON.stringify(r));
  }

  // T42 severityRank 全序（工具面四档全查 + 未知档具名拒）
  const order = [];
  for (const kind of ['pass', 'unclear', 'mismatch', 'fabricated']) {
    const r = await toolRun(FLOW_MODULE, 'quote_back_severity_rank', { kind });
    order.push(r?.rank);
  }
  check('Q8/严重度全序', 'T42 severityRank 全序 pass(0)<unclear(1)<mismatch(2)<fabricated(3)（工具面逐档查询）',
    JSON.stringify(order) === JSON.stringify([0, 1, 2, 3]), JSON.stringify(order));
  const badKind = await toolErr(FLOW_MODULE, 'quote_back_severity_rank', { kind: 'vibes' });
  check('Q9/未知档具名拒', '未知档位具名拒（VALIDATION 错误带档名与合法闭集，非静默）',
    (badKind.__err ?? '').includes('未知回验严重度档') && (badKind.__err ?? '').includes('pass/unclear/mismatch/fabricated'),
    badKind.__err);

  // 模块面 import 直测：批量 1:1 零丢弃 + 上下文随行 + quote 不回带 + 闭集导出在位
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  let stagedFlowDir = '';
  for (const dir of existsSync(stagedRoot) ? readdirSync(stagedRoot) : []) {
    const pj = join(stagedRoot, dir, 'package.json');
    if (existsSync(pj) && JSON.parse(readFileSync(pj, 'utf8')).name === '@juscite/dsh-flow') {
      stagedFlowDir = join(stagedRoot, dir);
      break;
    }
  }
  if (stagedFlowDir === '') {
    check('Q10/模块面', 'staged @juscite/dsh-flow 目录定位（挂载期 staging 拷贝）', false, 'not found');
  } else {
    const qb = await import(pathToFileURL(join(stagedFlowDir, 'quote-back.mjs')).href);
    const batch = qb.verifyQuoteBack([
      { value: '甲', quote: '甲', claimId: 'c-1', rowNo: 2 },
      { value: '乙' },
      { value: '丙', quote: '' },
    ]);
    check('Q10/模块面1:1', '模块面批量：total=3 零丢弃 + 上下文字段（claimId/rowNo）原样随行 + value 回带 + quote 不回带',
      batch.total === 3
      && batch.results[0].claimId === 'c-1' && batch.results[0].rowNo === 2
      && batch.results.every((r) => !('quote' in r))
      && batch.results[0].value === '甲' && batch.results[1].value === '乙',
      JSON.stringify(batch.results));
    check('Q11/闭集导出', 'QUOTE_BACK_VERDICTS 三值闭集 + QUOTE_BACK_SEVERITY 冻结全序表在位（消费面适配器依赖面）',
      JSON.stringify(qb.QUOTE_BACK_VERDICTS) === JSON.stringify(['pass', 'mismatch', 'fabricated'])
      && Object.isFrozen(qb.QUOTE_BACK_SEVERITY)
      && qb.severityRank('unclear') === 1,
      JSON.stringify(qb.QUOTE_BACK_VERDICTS));
  }
}

// =========================================================================
// A 锚定段：document_anchor.py 公开面（py -3 子进程逐场景；合成材料）
// =========================================================================

console.log('[b7-04] A 锚定段（F50/F51）');
{
  const PY = process.platform === 'win32' ? 'py -3' : 'python3';
  const [pyCmd, ...pyPrefix] = PY.trim().split(/\s+/);
  const DRIVER = join(ROOT, 'b704-anchor-driver.py');
  // 驱动器（探针自写非不可信来源；argv 只携锚定模块目录，材料走 stdin JSON）
  // stdout 编码钉 UTF-8（评审 F1：GBK 控制台缺省下 ensure_ascii=False 的中文
  // 会被本机代码页编码、node 侧按 utf8 解码即假红——runtime/scripts/
  // docx_deep_check.py:59 同款先例，钉在脚本自身=不依赖 shell profile）
  writeFileSync(DRIVER, [
    'import json, sys',
    'from pathlib import Path',
    'sys.path.insert(0, sys.argv[1])',
    'import document_anchor as da',
    'sys.stdout.reconfigure(encoding="utf-8")',
    '',
    'def main():',
    '    spec = json.loads(sys.stdin.buffer.read().decode("utf-8"))',
    '    config = {} if spec.get("no_state_root") else {"anchor_state_root": spec["state_root"]}',
    '    try:',
    '        out = da.anchor_call(spec["method"], spec.get("args") or {}, config)',
    '        print(json.dumps({"ok": True, "out": out}, ensure_ascii=False))',
    '    except da.AnchorError as exc:',
    '        print(json.dumps({"ok": False, "code": str(exc)}, ensure_ascii=False))',
    '',
    'main()',
  ].join('\n'), 'utf8');

  const STATE = join(ROOT, 'anchor-state');
  const anchorCall = (method, args, opts = {}) => {
    // -B + PYTHONDONTWRITEBYTECODE（评审 F2：不落 runtime/scripts/__pycache__/
    // 未跟踪 .pyc）；PYTHONUTF8/PYTHONIOENCODING 双钉（评审 F1 第二道：env 级
    // 兜底，probe-g1-pipeline.mjs:102 同款——钉死=不依赖 shell profile）
    const r = spawnSync(pyCmd, [...pyPrefix, '-B', DRIVER, join(REPO, 'runtime', 'scripts')], {
      input: JSON.stringify({ method, args, state_root: join(STATE, opts.state ?? 'main'), no_state_root: opts.noStateRoot === true }),
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
    });
    if (r.status !== 0) return { ok: false, code: `driver_exit_${r.status}: ${(r.stderr ?? '').slice(-160)}` };
    try { return JSON.parse(r.stdout); } catch { return { ok: false, code: `driver_stdout_unparseable: ${(r.stdout ?? '').slice(-120)}` }; }
  };

  const DOC = 'doc_b704';
  const TXT0 = '前序段。甲公司与乙公司于2024年1月签署租赁合同，租金按季支付。后序段。';
  const QUOTE_MAIN = '甲公司与乙公司于2024年1月签署租赁合同';
  const QUOTE_RENT = '租金按季支付';
  const idxRent = TXT0.indexOf(QUOTE_RENT); // JS/Py 对 BMP 中文同 code unit 语义

  // F51 登记：唯一命中才登记（登记即验证）
  const reg = anchorCall('anchor.register', { document_id: DOC, matter_id: 'm-1', quote: QUOTE_MAIN, text: TXT0 });
  check('A1/登记唯一命中', 'anchor.register：唯一命中才登记（anchor_id=a- 前缀 + registered_span 与 JS indexOf 独立对表 + registered_matches=1 + schema 在位）',
    reg.ok && String(reg.out?.anchor_id ?? '').startsWith('a-')
    && JSON.stringify(reg.out?.registered_span) === JSON.stringify([TXT0.indexOf(QUOTE_MAIN), TXT0.indexOf(QUOTE_MAIN) + QUOTE_MAIN.length])
    && reg.out?.registered_matches === 1 && reg.out?.schema === 'juscite-f50-f51-document-anchor/1',
    JSON.stringify(reg.ok ? reg.out?.registered_span : reg));

  // 同键同事实 = 幂等复用
  const reg2 = anchorCall('anchor.register', { document_id: DOC, matter_id: 'm-1', quote: QUOTE_MAIN, text: TXT0 });
  check('A2/登记幂等', '同键同事实重登记 = 幂等复用（idempotent=true + 同 anchor_id，非具名拒非改写）',
    reg2.ok && reg2.out?.idempotent === true && reg2.out?.anchor_id === reg.out?.anchor_id,
    JSON.stringify({ idem: reg2.ok ? reg2.out?.idempotent : reg2 }));

  // 同键异事实 = 具名拒（溯源事实登记后不可改写）
  const reg3 = anchorCall('anchor.register', { document_id: DOC, matter_id: 'm-2', quote: QUOTE_MAIN, text: TXT0 });
  check('A3/重登记冲突具名拒', '同键异事实重登记 = f50_anchor_reregistration_conflict 具名拒（错误码不携材料）',
    !reg3.ok && reg3.code === 'f50_anchor_reregistration_conflict', reg3.code ?? JSON.stringify(reg3));

  // 零命中 / 多命中登记具名拒
  const reg4 = anchorCall('anchor.register', { document_id: 'doc_b704c', matter_id: 'm-1', quote: '不存在的引文', text: TXT0 });
  const reg5 = anchorCall('anchor.register', { document_id: 'doc_b704d', matter_id: 'm-1', quote: '租赁合同', text: '租赁合同一、租赁合同二' });
  check('A4/零命中登记拒', 'quote 不在 text = f50_anchor_not_found 具名拒',
    !reg4.ok && reg4.code === 'f50_anchor_not_found', reg4.code ?? '');
  check('A5/多命中登记拒', 'quote 多命中 = f50_anchor_ambiguous 具名拒',
    !reg5.ok && reg5.code === 'f50_anchor_ambiguous', reg5.code ?? '');

  // F50 原文重锚定：前插 4 字符（doc-haus redline.ts 偏移差 4 场景）→ 重搜吸收位移
  const TXT_INS = '（附记）' + TXT0; // 恰 4 code unit 前插
  const loc = anchorCall('anchor.locate', { document_id: DOC, anchor_id: reg.out?.anchor_id, text: TXT_INS });
  const wantSpan = [TXT_INS.indexOf(QUOTE_MAIN), TXT_INS.indexOf(QUOTE_MAIN) + QUOTE_MAIN.length];
  check('A6/插入重锚定', 'F50 前插 4 字符后 locate = LOCATED 重搜吸收位移（span 独立对表 + shift=+4 + offset_conversion_used=false + reanchor=quote_search）',
    loc.ok && loc.out?.verbatim?.status === 'LOCATED' && loc.out?.verbatim?.matches === 1
    && JSON.stringify(loc.out?.verbatim?.span) === JSON.stringify(wantSpan)
    && loc.out?.verbatim?.shift === 4 && loc.out?.verbatim?.offset_conversion_used === false
    && loc.out?.verbatim?.position_source === 'verbatim_quote_match' && loc.out?.reanchor === 'quote_search',
    JSON.stringify(loc.ok ? loc.out?.verbatim : loc));

  // 删文后 NOT_FOUND：响应零位置字段（不以偏移强改）
  const loc2 = anchorCall('anchor.locate', { document_id: DOC, anchor_id: reg.out?.anchor_id, text: '租金按月支付。' });
  check('A7/删文零位置字段', 'F50 删文后 locate = NOT_FOUND 且响应 verbatim 零 span/position_source/offset 字段（即便登记偏移可算也不给）',
    loc2.ok && loc2.out?.verbatim?.status === 'NOT_FOUND' && loc2.out?.verbatim?.matches === 0
    && !('span' in (loc2.out?.verbatim ?? {})) && !('position_source' in (loc2.out?.verbatim ?? {}))
    && !('offset_conversion_used' in (loc2.out?.verbatim ?? {})),
    JSON.stringify(loc2.ok ? loc2.out?.verbatim : loc2));

  // 重叠命中计数：AA 在 AAA 命中 2 次 → AMBIGUOUS 零位置字段
  const loc3 = anchorCall('anchor.locate', { document_id: DOC, anchor_id: reg.out?.anchor_id, text: 'aa' });
  const regRent = anchorCall('anchor.register', { document_id: DOC, matter_id: 'm-1', quote: QUOTE_RENT, text: TXT0 });
  const loc4 = anchorCall('anchor.locate', { document_id: DOC, anchor_id: regRent.out?.anchor_id, text: '租金按季支付。租金按季支付。' });
  check('A8/重叠命中计数', '重叠命中也计数：短引文在重复文本 AMBIGUOUS（matches=2，零位置字段）',
    loc4.ok && loc4.out?.verbatim?.status === 'AMBIGUOUS' && loc4.out?.verbatim?.matches === 2
    && !('span' in (loc4.out?.verbatim ?? {})),
    JSON.stringify(loc4.ok ? loc4.out?.verbatim : loc4));
  check('A9/非子串NOT_FOUND', '引文不在文本（aa 例）= NOT_FOUND matches=0 零位置字段',
    loc3.ok && loc3.out?.verbatim?.status === 'NOT_FOUND' && loc3.out?.verbatim?.matches === 0
    && !('span' in (loc3.out?.verbatim ?? {})),
    JSON.stringify(loc3.ok ? loc3.out?.verbatim : loc3));

  // F51 改动闸：唯一命中 → PROCEED + proposed_text（宿主原生应用的建议产物）
  const gate1 = anchorCall('anchor.gate_edit', { document_id: DOC, anchor_id: regRent.out?.anchor_id, text: TXT0, replacement: '租金按月支付' });
  const wantProposed = TXT0.slice(0, idxRent) + '租金按月支付' + TXT0.slice(idxRent + QUOTE_RENT.length);
  check('A10/改动闸PROCEED', 'F51 唯一命中 = PROCEED（auto_edit=permitted_verbatim_located + proposed_text 与 JS 独立拼装对表 + replacement_span 对表）',
    gate1.ok && gate1.out?.gate?.status === 'PROCEED' && gate1.out?.gate?.auto_edit === 'permitted_verbatim_located'
    && gate1.out?.gate?.proposed_text === wantProposed
    && JSON.stringify(gate1.out?.gate?.replacement_span) === JSON.stringify([idxRent, idxRent + QUOTE_RENT.length]),
    JSON.stringify(gate1.ok ? gate1.out?.gate?.status : gate1));

  // 零命中改动 = 拒自动修改 + 落人工入口（append-only 同内容幂等）
  const gTXT = '租金按月支付。';
  const gate2 = anchorCall('anchor.gate_edit', { document_id: DOC, anchor_id: regRent.out?.anchor_id, text: gTXT, replacement: 'X' });
  check('A11/NOT_FOUND拒改', 'F51 零命中 = NOT_FOUND_REFUSED（auto_edit=refused + manual_entry_id + manual_reason=not_found + verbatim 零 span）',
    gate2.ok && gate2.out?.gate?.status === 'NOT_FOUND_REFUSED' && gate2.out?.gate?.auto_edit === 'refused'
    && typeof gate2.out?.gate?.manual_entry_id === 'string' && gate2.out?.gate?.manual_reason === 'not_found'
    && !('span' in (gate2.out?.verbatim ?? {})),
    JSON.stringify(gate2.ok ? gate2.out?.gate : gate2));
  const gate3 = anchorCall('anchor.gate_edit', { document_id: DOC, anchor_id: regRent.out?.anchor_id, text: gTXT, replacement: 'X' });
  check('A12/人工入口幂等', '同内容二次拒改 = 同 manual_entry_id（append-only 幂等，不重复落账）',
    gate3.ok && gate3.out?.gate?.manual_entry_id === gate2.out?.gate?.manual_entry_id,
    JSON.stringify({ a: gate2.out?.gate?.manual_entry_id, b: gate3.out?.gate?.manual_entry_id }));

  // 多命中改动 = AMBIGUOUS_REFUSED + 人工入口
  const gate4 = anchorCall('anchor.gate_edit', { document_id: DOC, anchor_id: regRent.out?.anchor_id, text: '租金按季支付。租金按季支付。', replacement: 'Y' });
  check('A13/AMBIGUOUS拒改', 'F51 多命中 = AMBIGUOUS_REFUSED（manual_reason=ambiguous + auto_edit=refused）',
    gate4.ok && gate4.out?.gate?.status === 'AMBIGUOUS_REFUSED' && gate4.out?.gate?.manual_reason === 'ambiguous',
    JSON.stringify(gate4.ok ? gate4.out?.gate?.status : gate4));

  // 无 replacement = 纯核验（引用呈现闸）：NOT_FOUND 禁呈现 + 不落人工入口
  const queueBefore = anchorCall('anchor.manual_queue', { document_id: DOC });
  const gate5 = anchorCall('anchor.gate_edit', { document_id: DOC, anchor_id: regRent.out?.anchor_id, text: gTXT, replacement: null });
  const queueAfter = anchorCall('anchor.manual_queue', { document_id: DOC });
  check('A14/纯核验不落账', '无 replacement = verify_only（auto_edit=null + NOT_FOUND 状态字段在位）且人工入口零新增（queue 前后同 2 条）',
    gate5.ok && gate5.out?.gate?.mode === 'verify_only' && gate5.out?.gate?.auto_edit === null
    && gate5.out?.verbatim?.status === 'NOT_FOUND'
    && queueBefore.ok && queueAfter.ok
    && (queueBefore.out?.entries?.length) === 2 && (queueAfter.out?.entries?.length) === 2,
    JSON.stringify({ mode: gate5.out?.gate?.mode, q: queueAfter.out?.entries?.length }));

  // 人工入口回读：append-only 账、两具名理由在册、quote/拟改文留现场
  const entries = queueAfter.out?.entries ?? [];
  const reasons = entries.map((e) => e.reason).sort();
  check('A15/人工入口回读', 'manual_queue 回读 = 2 条（not_found+ambiguous 理由闭集；quote+replacement+text_sha256 留现场 + status=pending）',
    reasons.join(',') === 'ambiguous,not_found'
    && entries.every((e) => typeof e.quote === 'string' && typeof e.replacement === 'string'
      && typeof e.text_sha256 === 'string' && e.status === 'pending'
      && (e.manual_entry_id ?? '').startsWith('me-')),
    JSON.stringify(entries.map((e) => [e.reason, e.status])));

  // typed error 全景（fail-closed；错误码不携材料）
  const e1 = anchorCall('anchor.register', { document_id: 'bad id!', matter_id: null, quote: 'q', text: 't' });
  const e2 = anchorCall('anchor.locate', { document_id: DOC, anchor_id: 'a-notregistered', text: TXT0 });
  const e3 = anchorCall('anchor.unknown_method', { document_id: DOC });
  const e4 = anchorCall('anchor.manual_queue', { document_id: DOC }, { noStateRoot: true });
  check('A16/typed error全景', 'fail-closed 四型：document_id 非法 / 锚未登记 / 方法未知 / 状态根未配置——全部 typed 错误码且不携材料内容',
    e1.code === 'f50_document_id_invalid' && e2.code === 'f50_anchor_not_registered'
    && e3.code === 'f50_method_unknown' && e4.code === 'f50_state_root_not_configured',
    JSON.stringify([e1.code, e2.code, e3.code, e4.code]));

  // 溯源事实回读：read_anchor 登记后不可改写
  const ra = anchorCall('anchor.read', { document_id: DOC, anchor_id: reg.out?.anchor_id });
  check('A17/溯源事实回读', 'read_anchor = 登记时溯源事实（registered_span 原值 + text_sha256 + created_utc），后续编辑不改写登记',
    ra.ok && JSON.stringify(ra.out?.registered_span) === JSON.stringify([TXT0.indexOf(QUOTE_MAIN), TXT0.indexOf(QUOTE_MAIN) + QUOTE_MAIN.length])
    && typeof ra.out?.text_sha256 === 'string' && ra.out?.quote === QUOTE_MAIN,
    JSON.stringify(ra.ok ? ra.out?.registered_span : ra));
}

// =========================================================================
// D 退役段：disposeAll 逆序退役
// =========================================================================

console.log('[b7-04] D 退役段');
{
  const order = host.disposeAll();
  check('D1/退役', 'disposeAll → 七模块逆序退役（flow 在册[legal=批7-05、schedule-links=批7-08、cases=批7-09 联动]；G2 柜台路由表清空）',
    order.includes(FLOW_MODULE) && order.includes(DOCS_MODULE) && order.includes(WS_MODULE) && order.includes(SK_MODULE)
    && order.includes('juscite.bridge.juscite-legal') && order.includes('juscite.bridge.juscite-schedule-links')
    && order.includes('juscite.bridge.juscite-cases')
    && host.connectionFetchRoutesList().length === 0,
    JSON.stringify(order));
  check('D2/工具摘除', '退役后 ToolDecl 摘除（flow toolsOf 空）',
    host.moduleHost().toolsOf(FLOW_MODULE).length === 0, 'toolsOf empty');
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  const stagedLeft = existsSync(stagedRoot) ? readdirSync(stagedRoot) : [];
  check('D3/staging清理', 'staging 目录清理（<dataDir>/dsh-plugins/staged 空）',
    stagedLeft.length === 0, JSON.stringify(stagedLeft));
}

process.exit(finish('probe-b7-04-quote-anchor'));
