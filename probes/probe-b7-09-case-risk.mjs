#!/usr/bin/env node
/**
 * probe-b7-09-case-risk — 批7-09（issue #27）案件风险体检 caseRisk
 * 插件化整合验收探针。
 *
 * 执行口径（业主 2026-11-21 器官移植禁令更正评论，晚于票面平推口径；
 * #22/#23/#26 先例同款）：能力经 DSH 宿主挂载承接——cases 包
 * @juscite/dsh-cases 驻留 plugins/dsh-engine/cases/（engine fork
 * juscite/rc5 @ 2eeefb3c50 的 packages/juscite/cases **三件整包逐字节
 * 驻留 upstream/**，宿主半 index.js 本仓新写=作用域挂载入口，PROVENANCE.md
 * 具名记账），经 DSH 宿主按 plugins.json 装配（7 插件池：workspace+skills
 * +docs+flow+legal+schedule-links+cases，runtime/src 零改动）。
 *
 * 作用域挂载面（票 #27 口径评注「冗余面不挂载即治理」的直接落实）：仅注册
 * 本票能力 = case_risk 工具（9 类可解释规则→0–100 分+low/medium/high 等级
 * +findings+suggestions，纯规则零模型）+ GET /api/juscite-cases/cases/risk
 * 同源读面（缺 id 400 / 未知案 404）；上游另 20 工具+26 路由（cases/clients
 * CRUD 等 = 主仓 M01/M02/M03/M05/M10 等价物，salvage-engine.md §1.1「宿主包
 * 主体不捞」同判）不在册——M3 以负向断言直证治理面。能力单一事实源 =
 * upstream/index.js（宿主半经模块面 openCaseDatabase+createCaseService 调用，
 * 零复制零转写）。salvage 逐行表 S6 / 补丁链 #24（业主圈定 2026-11-21「捞」）。
 *
 * 验收画像（票面 DoD「风险面新探针」+ 落点列对应挂载面探针；全合成材料，
 * 零真实案件数据）：
 *   M 挂载段：真宿主 mountFromManifest 全链——started=7 / failed=0 /
 *      skipped=0；cases 模块 juscite.bridge.juscite-cases 恰 1 工具
 *      case_risk（20 冗余工具具名抽样零在册=治理直证）+ EXACT-NAME 出线
 *      （全池 41=9+7+15+2+1+6+1）+ 策略面；G2 柜台 45 条 fetch 路由
 *      （9+8+18+0+0+9+1，cases 恰 1 条 exact）+ 柜台审计 tools 41 /
 *      connection 45 笔。
 *   R 风险段（挂载工具面 toolRun 驱动；合成数据经 staged upstream 模块面
 *      第二句柄入账——跨句柄 WAL 可见性直证）：未知案件/空入参具名报错；
 *      健全案件 score=0 findings=[] level=low；空档七基础规则逐位对表
 *      （no_case_no 10/no_party 10/no_owner 5/no_workspace 10/no_parties 10/
 *      no_stages 5/no_tasks 5=55 high）+ workspace_missing 20（路径不存在，
 *      detail=原路径）+ overdue_tasks 15 + unresolved_conflicts 25（对方当事
 *      人×客户名命中）+ stale 10（updated_at 直改 31 天前）；等级带 15 low /
 *      40 medium / 50 high（含边界）+ 封顶 100（全触发 115→min 100）；
 *      suggestions 句式=label：detail 逐位。
 *   H HTTP 段（G2 柜台 fetch 闭包直驱，1 条 exact 路由）：methods=[GET,HEAD]
 *      + requestBody buffered；200 {ok,risk} / 缺 id 400 {ok:false,error:
 *      缺少案件 id} / 未知案 404 {ok:false,error:案件不存在: …}。
 *   S 模块段（staged 件 import 直测）：导出面在位（name/inject/apply/
 *      openCaseDatabase/createCaseService/migrateCaseDatabase）+ 池内
 *      inject 恰 [tools,connection]；caseDetail 聚合 risk 与 caseRisk 同值
 *      （聚合面在档）+ overdue 边界（due=今天不触发/due=昨天触发）+
 *      stale 边界（30 天+1h 触发/29 天不触发）。
 *   D 退役段：disposeAll 逆序退役 → 7 模块摘除 / 柜台路由表清空 / staging
 *      清理 / ToolDecl 摘除。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/
 * ApprovalGate，零端口零配额）；测试一律合成材料；DSH_HOME/JUSCITE_* 系
 * env 全部重定向临时目录（先设 env 后挂载；真实 ~/.dsh 零接触；
 * JUSCITE_CASES_DIR=上游 resolveDataDir 既有键，本票重定向用）。
 * 运行：node probes/probe-b7-09-case-risk.mjs（全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
if (!existsSync(join(POOL, 'cases', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/cases/index.js not found at ${POOL}`);
  process.exit(1);
}
if (!existsSync(join(POOL, 'cases', 'upstream', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/cases/upstream/index.js not found at ${POOL}`);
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
// env 重定向（先设 env 后挂载；finally 复原；真实 ~/.dsh 零接触）
// cases 读 DSH_HOME 与 JUSCITE_CASES_DIR（resolveDataDir：config.dataDir >
// JUSCITE_CASES_DIR > $DSH_HOME/data/juscite-cases；上游 index.js:451 同款）
// ---------------------------------------------------------------------------

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-b709-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const CASES_DATA = join(ROOT, 'cases-data');
mkdirSync(CASES_DATA, { recursive: true });
// 日程待办域搬迁（2026-11-25）：schedule-links 包扩容 board 承接面按
// JUSCITE_DATA_DIR 定位存储（serve-entry 生产注入；进程内宿主探针同款种子通道
// probe-b7-01/113 先例）——不补种则挂载段因新面定位链无着落新增失败原因（本
// 探针池态计数系存量陈旧挂账，包内事实仍应可测）。
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_CASES_DIR', 'JUSCITE_SCHEDULE_LINKS_DB', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH'];
const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
  ['JUSCITE_CASES_DIR', CASES_DATA],
  ['JUSCITE_SCHEDULE_LINKS_DB', join(ROOT, 'sl-data', 'links.db')],
  ['JUSCITE_DOCS_DB', join(ROOT, 'docs-data', 'docs.db')],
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

// ---------------------------------------------------------------------------
// rig（进程内真宿主；approvalPolicy='auto'=serve-entry 缺省；每次工具执行配
// thread+running turn——I-3 orphaned-turn fail-closed 先验归属）
// ---------------------------------------------------------------------------

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b709-host-'));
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
  const id = `thread_b709_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const WS_MODULE = 'juscite.bridge.juscite-workspace';
const SK_MODULE = 'juscite.bridge.juscite-skills';
const DOCS_MODULE = 'juscite.bridge.juscite-docs';
const FLOW_MODULE = 'juscite.bridge.juscite-flow';
const LEGAL_MODULE = 'juscite.bridge.juscite-legal';
const SL_MODULE = 'juscite.bridge.juscite-schedule-links';
const CASES_MODULE = 'juscite.bridge.juscite-cases';
const REDUNDANT_TOOLS = [
  'case_list', 'case_get', 'case_create', 'case_bind', 'case_update', 'case_delete',
  'client_list', 'client_create', 'client_update', 'client_delete', 'case_detail',
  'party_add', 'stage_add', 'note_add', 'task_add', 'conflict_check',
  'case_evidence_list', 'case_evidence_add', 'case_evidence_update', 'case_evidence_delete',
];
const CASES_ROUTE = '/api/juscite-cases/cases/risk';

const toolRun = async (module, name, args) => {
  const decl = host.moduleHost().toolsOf(module).find((t) => t.name === name);
  if (!decl) throw new Error(`tool ${name} not found on ${module}`);
  return decl.run(args, mkThread());
};
const toolRunRaw = async (module, name, args) => {
  const decl = host.moduleHost().toolsOf(module).find((t) => t.name === name);
  if (!decl) throw new Error(`tool ${name} not found on ${module}`);
  try {
    return { ok: true, value: await decl.run(args, mkThread()) };
  } catch (err) {
    return { ok: false, message: String(err?.message ?? err) };
  }
};
const routeFetch = async (pathWithQuery, init) => {
  const path = pathWithQuery.split('?')[0]; // 柜台 exact 匹配只对 path；query 属 Request URL
  const route = host.connectionFetchRoutesList().find((r) => r.path === path);
  if (!route) throw new Error(`route ${path} not found on counter`);
  return route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, init));
};

// =========================================================================
// M 挂载段：真宿主 mountFromManifest 全链（7 插件池）
// =========================================================================

console.log('[b7-09] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', 'plugins.json → started=7 / failed=0 / skipped=0（workspace+skills+docs+flow+legal+schedule-links+cases 挂载；失败具名不静默；cases=批7-09 #27 联动）',
    report.started.length === 7 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/模块名', 'cases 模块 = juscite.bridge.juscite-cases 在 started（patch 行 id=juscite-cases 推断）',
    report.started.some((r) => r.module === CASES_MODULE),
    report.started.map((r) => r.module).join(','));

  const casesTools = host.moduleHost().toolsOf(CASES_MODULE).map((t) => t.name);
  check('M3/作用域挂载面', 'cases 模块恰 1 工具 case_risk（20 冗余工具具名抽样零在册=「冗余面不挂载即治理」直证；上游 21 工具面仅本票能力出线）',
    casesTools.length === 1 && casesTools[0] === 'case_risk' && REDUNDANT_TOOLS.every((n) => !casesTools.includes(n)),
    JSON.stringify(casesTools));

  check('M4/出线面', '全池 41 工具名（9+7+15+2+1+6+1，cases 1=批7-09 联动）经 registerToolNames EXACT-NAME 出线；case_risk 在列',
    externalNames.length === 41 && externalNames.includes('case_risk'),
    externalNames.sort().join(','));
  check('M5/策略面', '策略随工具出线（缺省 on-request=写面过审批门的宿主口径；全池 41）',
    externalPolicies.length === 41 && externalPolicies.some(([k, p]) => k === 'case_risk' && p === 'on-request'),
    `total=${externalPolicies.length}`);

  const routes = host.connectionFetchRoutesList();
  const casesRoutes = routes.filter((r) => r.pluginId === CASES_MODULE).map((r) => r.path);
  check('M6/G2柜台路由', 'G2 柜台 45 条 fetch 路由（9+8+18+0+0+9+1）；cases 恰 1 条 exact 路由 /api/juscite-cases/cases/risk（上游 27 条路由面仅本票读面入柜）',
    routes.length === 45 && casesRoutes.length === 1 && casesRoutes[0] === CASES_ROUTE,
    `cases=${casesRoutes.length} total=${routes.length} got=${casesRoutes.join(',')}`);

  const audit = host.auditLogList();
  check('M7/柜台审计', '每键审计日志点留痕（#21；全池 tools.register 41 笔 + connection.fetch.register 45 笔，四元组形态）',
    audit.filter((e) => e.key === 'tools' && e.op === 'register').length === 41
    && audit.filter((e) => e.key === 'connection' && e.op === 'fetch.register').length === 45
    && audit.every((e) => typeof e.pluginId === 'string' && typeof e.at === 'string' && (e.outcome === 'ok' || e.outcome === 'error')),
    `tools=${audit.filter((e) => e.key === 'tools').length} connection=${audit.filter((e) => e.key === 'connection').length}`);
}

// =========================================================================
// R 风险段：挂载工具面驱动（合成数据经 staged upstream 模块面第二句柄入账）
// =========================================================================

console.log('[b7-09] R 风险段（挂载面）');
let stagedCasesDir = '';
let modDb = null;
let svc = null;
{
  // staged 件定位（挂载期 staging 拷贝；upstream/ 随整包 staged）
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  for (const dir of existsSync(stagedRoot) ? readdirSync(stagedRoot) : []) {
    const pj = join(stagedRoot, dir, 'package.json');
    if (existsSync(pj) && JSON.parse(readFileSync(pj, 'utf8')).name === '@juscite/dsh-cases') {
      stagedCasesDir = join(stagedRoot, dir);
      break;
    }
  }
  check('R0/staged定位', 'staged @juscite/dsh-cases 目录定位（upstream/ 随包 staged；能力单一事实源随包在档）',
    stagedCasesDir !== '' && existsSync(join(stagedCasesDir, 'upstream', 'index.js')),
    stagedCasesDir);

  const up = await import(pathToFileURL(join(stagedCasesDir, 'upstream', 'index.js')).href);
  const poolPkg = await import(pathToFileURL(join(stagedCasesDir, 'index.js')).href);
  check('R0/导出面', 'staged 件导出在位：池内 name/inject 恰 [tools,connection] + upstream apply/openCaseDatabase/createCaseService/migrateCaseDatabase（零复制零转写=宿主半经上游模块面调用）',
    up?.name === 'juscite-cases' && JSON.stringify(poolPkg?.inject) === JSON.stringify(['tools', 'connection'])
    && typeof up?.openCaseDatabase === 'function' && typeof up?.createCaseService === 'function'
    && typeof up?.migrateCaseDatabase === 'function' && typeof up?.apply === 'function',
    JSON.stringify({ name: poolPkg?.name, inject: poolPkg?.inject, upstream: Object.keys(up).sort() }));

  modDb = up.openCaseDatabase(CASES_DATA); // 与挂载面同一库文件（跨句柄 WAL 可见性）
  svc = up.createCaseService(modDb);
  const existsDir = mkdtempSync(join(tmpdir(), 'juscite-b709-ws-'));
  cleanups.push(() => rmSync(existsDir, { recursive: true, force: true }));

  // R1: 未知案件/空入参具名报错（工具层 execute 短文案先于 service 层长文案）
  const unknown = await toolRunRaw(CASES_MODULE, 'case_risk', { case_id: 'case_none' });
  const emptyArg = await toolRunRaw(CASES_MODULE, 'case_risk', { case_id: '' });
  check('R1/入参负向', 'case_risk：未知案件 → 「案件不存在: case_none」；空 case_id → 「缺少案件 id」（具名报错零静默）',
    unknown.ok === false && unknown.message.includes('案件不存在: case_none')
    && emptyArg.ok === false && emptyArg.message.includes('缺少案件 id'),
    `${unknown.message} | ${emptyArg.message}`);

  // R2: 健全案件 → score 0 / findings [] / level low / suggestions []
  const healthy = svc.createCase({
    title: '合成案件·健全（批7-09）', case_no: '(2026)合民初字0001号', party: '合成当事人甲',
    owner: '承办律师甲', workspace_path: existsDir,
  });
  svc.addParty(healthy.id, { name: '合成当事人甲', role: '委托人' });
  svc.addParty(healthy.id, { name: '合成对方当事人甲', role: '对方当事人' });
  svc.addStage(healthy.id, { name: '立案' });
  svc.addTask(healthy.id, { title: '未来任务', due: '2027-01-01' });
  const healthyRisk = await toolRun(CASES_MODULE, 'case_risk', { case_id: healthy.id });
  check('R2/健全案件low0', '健全案件（案号/当事人/承办人/案卷目录在/当事人子表/阶段/未来任务齐全）：score=0 + findings=[] + level=low + suggestions=[]（零发现路径）',
    healthyRisk?.risk?.score === 0 && healthyRisk?.risk?.level === 'low'
    && Array.isArray(healthyRisk?.risk?.findings) && healthyRisk.risk.findings.length === 0
    && Array.isArray(healthyRisk?.risk?.suggestions) && healthyRisk.risk.suggestions.length === 0
    && healthyRisk?.risk?.case_id === healthy.id,
    JSON.stringify(healthyRisk?.risk));

  // R3: 空档七基础规则逐位对表（55=10+10+5+10+10+5+5 → high）
  const bare = svc.createCase({ title: '合成案件·空档（批7-09）' });
  const bareRisk = await toolRun(CASES_MODULE, 'case_risk', { case_id: bare.id });
  const expectedBare = [
    { code: 'no_case_no', label: '缺少案号', weight: 10, detail: '立案前可先留空；已立案应补案号' },
    { code: 'no_party', label: '未填当事人', weight: 10, detail: '当事人栏为空' },
    { code: 'no_owner', label: '未指定承办人', weight: 5, detail: '承办律师为空' },
    { code: 'no_workspace', label: '没有案卷目录', weight: 10, detail: 'workspace_path 为空' },
    { code: 'no_parties', label: '没有当事人记录', weight: 10, detail: '当事人子表为空' },
    { code: 'no_stages', label: '没有阶段记录', weight: 5, detail: '时间线为空' },
    { code: 'no_tasks', label: '没有待办任务', weight: 5, detail: '任务子表为空' },
  ];
  check('R3/七基础规则逐位', '空档案件七基础规则逐位（顺序=规则序）：no_case_no 10/no_party 10/no_owner 5/no_workspace 10/no_parties 10/no_stages 5/no_tasks 5，label/detail 逐位同 + score=55 + level=high + suggestions 句式=label：detail',
    bareRisk?.risk?.score === 55 && bareRisk?.risk?.level === 'high'
    && JSON.stringify(bareRisk?.risk?.findings) === JSON.stringify(expectedBare)
    && JSON.stringify(bareRisk?.risk?.suggestions) === JSON.stringify(expectedBare.map((f) => `${f.label}：${f.detail}`)),
    JSON.stringify({ score: bareRisk?.risk?.score, findings: bareRisk?.risk?.findings }));

  // R4: workspace_missing 20（路径不存在，detail=原路径）
  const ghostWs = svc.createCase({ title: '合成案件·幽灵案卷（批7-09）', case_no: '(2026)合民初字0002号', party: '合成当事人乙', owner: '承办律师乙', workspace_path: join(ROOT, 'ghost-workspace') });
  svc.addParty(ghostWs.id, { name: 'p', role: '委托人' });
  svc.addStage(ghostWs.id, { name: '立案' });
  svc.addTask(ghostWs.id, { title: 't', due: '2027-01-01' });
  const ghostRisk = await toolRun(CASES_MODULE, 'case_risk', { case_id: ghostWs.id });
  check('R4/案卷目录不存在20', 'workspace_path 指向不存在路径 → 恰 1 finding {code:workspace_missing, label:案卷目录不存在, weight:20, detail=原路径} + score=20 + level=medium（20 分边界含 20）',
    ghostRisk?.risk?.score === 20 && ghostRisk?.risk?.level === 'medium'
    && ghostRisk?.risk?.findings?.length === 1
    && ghostRisk?.risk?.findings?.[0]?.code === 'workspace_missing'
    && ghostRisk?.risk?.findings?.[0]?.label === '案卷目录不存在'
    && ghostRisk?.risk?.findings?.[0]?.weight === 20
    && ghostRisk?.risk?.findings?.[0]?.detail === join(ROOT, 'ghost-workspace'),
    JSON.stringify(ghostRisk?.risk));

  // R5: overdue_tasks 15（done=0 + due=昨天）；15 → low
  const yesterday = new Date(Date.now() - 24 * 3600e3).toISOString().slice(0, 10);
  const overdueCase = svc.createCase({ title: '合成案件·逾期（批7-09）', case_no: '(2026)合民初字0003号', party: '合成当事人丙', owner: '承办律师丙', workspace_path: existsDir });
  svc.addParty(overdueCase.id, { name: 'p', role: '委托人' });
  svc.addStage(overdueCase.id, { name: '立案' });
  svc.addTask(overdueCase.id, { title: '举证期限已过', due: yesterday });
  const overdueRisk = await toolRun(CASES_MODULE, 'case_risk', { case_id: overdueCase.id });
  check('R5/逾期任务15', 'done=0 + due=昨天 → 恰 1 finding {code:overdue_tasks, weight:15, detail=任务标题串} + score=15 + level=low',
    overdueRisk?.risk?.score === 15 && overdueRisk?.risk?.level === 'low'
    && overdueRisk?.risk?.findings?.length === 1
    && overdueRisk?.risk?.findings?.[0]?.code === 'overdue_tasks'
    && overdueRisk?.risk?.findings?.[0]?.label === '1 个任务已逾期'
    && overdueRisk?.risk?.findings?.[0]?.weight === 15
    && overdueRisk?.risk?.findings?.[0]?.detail === '举证期限已过',
    JSON.stringify(overdueRisk?.risk));

  // R6: unresolved_conflicts 25（对方当事人×客户名命中 → conflict_checks unresolved）+ 中等带 40
  svc.createClient({ name: '合成客户有限公司（批7-09）' });
  const conflictCase = svc.createCase({ title: '合成案件·冲突（批7-09）', case_no: '(2026)合民初字0004号', party: '合成当事人丁', owner: '承办律师丁', workspace_path: existsDir });
  svc.addParty(conflictCase.id, { name: 'p', role: '委托人' });
  svc.addParty(conflictCase.id, { name: '合成客户有限公司（批7-09）', role: '对方当事人' });
  svc.addStage(conflictCase.id, { name: '立案' });
  svc.addTask(conflictCase.id, { title: 't', due: '2027-01-01' });
  svc.addTask(conflictCase.id, { title: '逾期任务（冲突案）', due: yesterday });
  const conflictCheck = svc.checkConflicts(conflictCase.id);
  const conflictRisk = await toolRun(CASES_MODULE, 'case_risk', { case_id: conflictCase.id });
  check('R6/冲突未核查25', '对方当事人与客户名命中（checkConflicts 产生 unresolved hit）→ findings=[overdue_tasks 15, unresolved_conflicts 25]（规则序）+ score=40 + level=medium（15+25=40；中等带实证）；冲突 finding label=1 条冲突未核查 + weight=25 + detail=queried_name',
    conflictCheck?.created >= 1 && conflictRisk?.risk?.score === 40 && conflictRisk?.risk?.level === 'medium'
    && conflictRisk?.risk?.findings?.length === 2
    && conflictRisk?.risk?.findings?.[0]?.code === 'overdue_tasks'
    && conflictRisk?.risk?.findings?.[1]?.code === 'unresolved_conflicts'
    && conflictRisk?.risk?.findings?.[1]?.label === '1 条冲突未核查'
    && conflictRisk?.risk?.findings?.[1]?.weight === 25
    && conflictRisk?.risk?.findings?.[1]?.detail === '合成客户有限公司（批7-09）',
    JSON.stringify({ created: conflictCheck?.created, risk: conflictRisk?.risk }));

  // R7: 全触发最大合成案 + stale 规则（updated_at 直改 31 天前）。
  // 权重结构记账（首跑实测更正探针侧算术）：冲突规则需对方当事人在册（排除
  // no_parties 10）、逾期规则需任务在册（排除 no_tasks 5）→ 全触发最大合成
  // Σ = no_case_no 10 + no_party 10 + no_owner 5 + no_stages 5 +
  // workspace_missing 20 + overdue 15 + unresolved 25 + stale 10 = 100 恰等
  // score=min(100, Σ) 钳位上限（115 假设未计互斥清零，如实记账）。
  const capCase = svc.createCase({ title: '合成案件·全触发（批7-09）' });
  svc.addParty(capCase.id, { name: '合成客户有限公司（批7-09）', role: '对方当事人' });
  svc.addTask(capCase.id, { title: '逾期任务', due: yesterday });
  svc.checkConflicts(capCase.id);
  modDb.prepare('UPDATE cases SET workspace_path = ?, updated_at = ? WHERE id = ?')
    .run(join(ROOT, 'ghost-workspace'), new Date(Date.now() - 31 * 24 * 3600e3 - 3600e3).toISOString(), capCase.id);
  const capRisk = await toolRun(CASES_MODULE, 'case_risk', { case_id: capCase.id });
  const capCodes = (capRisk?.risk?.findings ?? []).map((f) => f.code).sort().join(',');
  const capWeightSum = (capRisk?.risk?.findings ?? []).reduce((s, f) => s + f.weight, 0);
  check('R7/全触发100+stale10', '全触发最大合成案：8 类 finding 全数在册（no_parties/no_tasks 因冲突/逾期规则前提被排除，Σ=100 恰等钳位上限）→ score=100 + level=high + stale 在册（updated_at 31 天前，weight 10）',
    capRisk?.risk?.score === 100 && capRisk?.risk?.level === 'high'
    && capWeightSum === 100 && capCodes === 'no_case_no,no_owner,no_party,no_stages,overdue_tasks,stale,unresolved_conflicts,workspace_missing',
    JSON.stringify({ score: capRisk?.risk?.score, codes: capCodes, weightSum: capWeightSum }));
}

// =========================================================================
// H HTTP 段：G2 柜台 fetch 闭包直驱（1 条 exact 路由）
// =========================================================================

console.log('[b7-09] H HTTP 段（柜台路由直驱）');
let healthyCaseId = '';
{
  // 健全案件行（R2 案件 id 回读供 H2；R 段句柄仍在档）
  const rows = svc.listCases({ query: '健全' });
  healthyCaseId = rows[0]?.id ?? '';

  // H1: 路由形状
  const route = host.connectionFetchRoutesList().find((r) => r.path === CASES_ROUTE);
  check('H1/路由形状', `${CASES_ROUTE}：methods=[GET,HEAD]（读面）+ requestBody buffered`,
    route && JSON.stringify(route.methods) === JSON.stringify(['GET', 'HEAD']) && route.requestBody === 'buffered',
    JSON.stringify({ methods: route?.methods, buffered: route?.requestBody }));

  // H2: 200 ok+risk（健全案件）
  const okRes = await routeFetch(`${CASES_ROUTE}?id=${healthyCaseId}`);
  const okBody = await okRes.json();
  check('H2/200读面', `GET ${CASES_ROUTE}?id=<健全案>：200 + ok=true + risk.score=0 + risk.level=low（错误包装层正常路径零误伤）`,
    okRes.status === 200 && okBody?.ok === true && okBody?.risk?.score === 0 && okBody?.risk?.level === 'low'
    && okBody?.risk?.case_id === healthyCaseId,
    JSON.stringify({ status: okRes.status, risk: okBody?.risk }));

  // H3: 缺 id 400 / 未知案 404（状态映射与上游逐位同语义）
  const noId = await routeFetch(CASES_ROUTE);
  const noIdBody = await noId.json();
  const unknown = await routeFetch(`${CASES_ROUTE}?id=case_none`);
  const unknownBody = await unknown.json();
  check('H3/400+404映射', '缺 id → HTTP 400 + {ok:false, error:「缺少案件 id」}；未知案 → HTTP 404 + {ok:false, error:「案件不存在: case_none」}（具名状态映射）',
    noId.status === 400 && noIdBody?.ok === false && noIdBody?.error === '缺少案件 id'
    && unknown.status === 404 && unknownBody?.ok === false && unknownBody?.error === '案件不存在: case_none',
    `400=${JSON.stringify(noIdBody)} 404=${JSON.stringify(unknownBody)}`);
}

// =========================================================================
// S 模块段：staged 件 import 直测（聚合面 + 边界针）
// =========================================================================

console.log('[b7-09] S 模块段（模块面直测）');
{
  // S1: caseDetail 聚合 risk 与 caseRisk 同值（聚合面在档=上游 case_detail.risk 同源语义）
  const bare = svc.listCases({ query: '空档' })[0];
  const detail = svc.caseDetail(bare.id);
  const direct = svc.caseRisk(bare.id);
  check('S1/caseDetail聚合', 'caseDetail(id).risk 与 caseRisk(id) 逐位同值 + 聚合含 case/parties/stages/notes/tasks/conflicts/evidence 子表面（G-⑧ case_detail.risk 聚合语义在档）',
    JSON.stringify(detail?.risk) === JSON.stringify(direct)
    && detail?.case?.id === bare.id && Array.isArray(detail?.parties) && Array.isArray(detail?.stages)
    && Array.isArray(detail?.notes) && Array.isArray(detail?.tasks) && Array.isArray(detail?.conflicts)
    && Array.isArray(detail?.evidence),
    JSON.stringify({ riskScore: detail?.risk?.score, keys: Object.keys(detail ?? {}).sort() }));

  // S2: overdue 边界——due=今天不触发（String(due).slice(0,10) < today 严格）；
  // due=昨天触发（R5 已证）；done=1 不触发
  const today = new Date().toISOString().slice(0, 10);
  const edgeCase = svc.createCase({ title: '合成案件·边界（批7-09）', case_no: 'X', party: 'Y', owner: 'Z', workspace_path: ROOT });
  svc.addParty(edgeCase.id, { name: 'p', role: '委托人' });
  svc.addStage(edgeCase.id, { name: '立案' });
  const dueToday = svc.addTask(edgeCase.id, { title: '今天到期', due: today });
  const doneTask = svc.addTask(edgeCase.id, { title: '已完成逾期', due: '2020-01-01' });
  svc.toggleTask(doneTask.id);
  const edgeRisk = svc.caseRisk(edgeCase.id);
  check('S2/overdue边界', 'overdue 严格日期界：due=今天 → 不触发（slice(0,10)<today 严格）；done=1 的逾期任务 → 不触发（done===0 过滤）；两者均不计 finding',
    edgeRisk?.score === 0 && edgeRisk?.findings?.every((f) => f.code !== 'overdue_tasks'),
    JSON.stringify({ score: edgeRisk?.score, codes: edgeRisk?.findings?.map((f) => f.code) }));

  // S3: stale 边界——30 天+1h 触发 / 29 天不触发（>30d 严格比较，合成直改）
  const staleCase = svc.createCase({ title: '合成案件·陈旧边界（批7-09）', case_no: 'X', party: 'Y', owner: 'Z', workspace_path: ROOT });
  svc.addParty(staleCase.id, { name: 'p', role: '委托人' });
  svc.addStage(staleCase.id, { name: '立案' });
  svc.addTask(staleCase.id, { title: 't', due: '2027-01-01' });
  const stale29 = svc.caseRisk(staleCase.id);
  modDb.prepare('UPDATE cases SET updated_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 29 * 24 * 3600e3).toISOString(), staleCase.id);
  const stale29Again = svc.caseRisk(staleCase.id);
  modDb.prepare('UPDATE cases SET updated_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 30 * 24 * 3600e3 - 3600e3).toISOString(), staleCase.id);
  const stale31 = svc.caseRisk(staleCase.id);
  check('S3/stale边界', 'stale 严格 30 天界：29 天 → 不触发；30 天+1h → 触发 {code:stale, weight:10, detail=updated_at 前十位}',
    stale29Again?.score === 0 && stale29?.score === 0
    && stale31?.findings?.some((f) => f.code === 'stale' && f.weight === 10)
    && typeof stale31?.findings?.find((f) => f.code === 'stale')?.detail === 'string'
    && stale31.findings.find((f) => f.code === 'stale').detail.length === 10,
    JSON.stringify({ s29: stale29Again?.score, s31codes: stale31?.findings?.map((f) => [f.code, f.weight, f.detail]) }));
  modDb.close();
  modDb = null;
  svc = null;
}

// =========================================================================
// D 退役段：disposeAll 逆序退役
// =========================================================================

console.log('[b7-09] D 退役段');
{
  const order = host.disposeAll();
  check('D1/退役', 'disposeAll → 七模块逆序退役（cases 在册；G2 柜台路由表清空）',
    order.includes(CASES_MODULE) && order.includes(SL_MODULE) && order.includes(LEGAL_MODULE) && order.includes(FLOW_MODULE)
    && order.includes(DOCS_MODULE) && order.includes(WS_MODULE) && order.includes(SK_MODULE)
    && host.connectionFetchRoutesList().length === 0,
    JSON.stringify(order));
  check('D2/工具摘除', '退役后 ToolDecl 摘除（cases toolsOf 空）',
    host.moduleHost().toolsOf(CASES_MODULE).length === 0, 'toolsOf empty');
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  const stagedLeft = existsSync(stagedRoot) ? readdirSync(stagedRoot) : [];
  check('D3/staging清理', 'staging 目录清理（<dataDir>/dsh-plugins/staged 空）',
    stagedLeft.length === 0, JSON.stringify(stagedLeft));
}

process.exit(finish('probe-b7-09-case-risk'));
