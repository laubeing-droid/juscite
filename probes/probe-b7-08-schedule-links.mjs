#!/usr/bin/env node
/**
 * probe-b7-08-schedule-links — 批7-08（issue #26）任务投递账 schedule-links
 * 插件化整合验收探针。
 *
 * 执行口径（业主 2026-11-21 器官移植禁令更正评论，晚于票面原文；#22/#23 先例
 * 同款）：能力经 DSH 宿主挂载承接——schedule-links 包 @juscite/dsh-schedule-links
 * 驻留 plugins/dsh-engine/schedule-links/（engine fork juscite/rc5 @ 2eeefb3c50
 * 四件整包驻留；index.js 一行具名偏差：inject 摘除 'schedule' 键，PROVENANCE.md
 * 具名记账），经 DSH 宿主按 plugins.json 装配（7 插件池：workspace+skills+docs
 * +flow+legal+schedule-links，runtime/src 零改动）。票面 DoD=投递账新探针
 * （本件，无既有可微改）+ 路由表段尾追加台账注记（probe-host-route-table.mjs
 * 头注台账段尾，只追加断言零改动）。
 *
 * inject 偏差语义（唯一偏差，逐字节口径见 PROVENANCE.md）：上游第三键
 * 'schedule'（DSH 原生自动化任务服务）不在本仓宿主词典 DSH_SERVICE_KEY_MAP
 * 十键闭集内（#21 收口的 G 族八差口不含 schedule），挂载期具名拒
 * bridge_unsupported_service → 池内摘除声明；包内 resolveSchedule() 防御式解析
 * 两路 try/catch → null → 包内自带降级路径（README：tasks:[] + 中文 error 不抛
 * 不崩；手工关联必带 title）。快照语义经模块面 createScheduleLinksService
 * 第二参注入合成 schedule service 全覆盖验收（S 段）；挂载面按宿主真实形态
 * （降级面）验收。不做宿主词典扩键（业主前提取证=「#21 八差口已收口」未含
 * schedule 新键令；词典悬空键=假承诺，具名拒=诚实 fail-closed）。
 *
 * 验收画像（票面 DoD「投递账新探针」+ 落点列对应挂载面探针；全合成材料，
 * 零真实案件数据）：
 *   M 挂载段：真宿主 mountFromManifest 全链——started=6 / failed=0 / skipped=0；
 *      schedule-links 模块 juscite.bridge.juscite-schedule-links 6 工具落
 *      ToolDecl + EXACT-NAME 出线（全池 41=9+7+15+2+1+6+1【批7-09 #27 联动
 *      池增 cases 包=case_risk 1】）+ 策略面；G2 柜台
 *      45 条 fetch 路由（9+8+18+0+0+9+1，schedule-links 9 条 exact）+ 柜台审计
 *      tools 40 / connection 44 笔。
 *   L 关联段（挂载工具面 toolRun 驱动，宿主降级形态）：case_schedule_list
 *      降级返回 tasks:[] + 中文 task_error；schedule_link 手工关联必带 title
 *      （缺 title 具名 400 文案）/ 手工行 status='manual' + summary='' /
 *      同 case+task 幂等 created:false / unlink 解除 / 重复解除 404 具名 /
 *      空 case_id·schedule_id 具名 400。
 *   R 提醒段（挂载工具面）：空 case_id/空 title 具名 400；标题>200 截断+
 *      note>1000 截断+remind_minutes 取整；列表默认只看未完成按到期升序
 *      （无到期排末尾）+include_done；reminder_done 幂等+未知 id 404 具名。
 *   S 快照段（模块面 staged 件 import 直测，合成 schedule service 注入
 *      createScheduleLinksService 第二参）：listScheduleTasks 映射四元组
 *      （prompt 去空白截断 200+…）/ active 归一（1/0/true/false/缺省，非法
 *      值具名 400）/ 任务在册 link 快照 title(显式优先)/summary/status /
 *      任务缺席手工关联 / schedule.list 抛错→tasks:[]+中文 error 不崩+link
 *      落手工 / stats 四计数。
 *   H HTTP 段（G2 柜台 fetch 闭包直驱，9 条 exact 路由）：/state /tasks 降级
 *      中文 error / /link 手工关联与无 title 400 状态映射 / /unlink 解除与
 *      404 / /reminders 列表+include_done / /reminders/upcoming 窗口（默认
 *      72h 含逾期、无到期跳过、withinHours 归一）/ /reminders/create /
 *      /reminders/done（reminder_id 别名）/ /reminders/delete 404；methods
 *      形状（GET+HEAD 读面 / POST 写面）+ requestBody buffered。
 *   D 退役段：disposeAll 逆序退役 → 6 模块摘除 / 柜台路由表清空 / staging
 *      清理 / ToolDecl 摘除。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/ApprovalGate，
 * 零端口零配额）；测试一律合成材料；DSH_HOME/JUSCITE_* 系 env 全部重定向临时
 * 目录（先设 env 后挂载；真实 ~/.dsh 零接触；JUSCITE_SCHEDULE_LINKS_DB 本票
 * 新增重定向键）。
 * 运行：node probes/probe-b7-08-schedule-links.mjs（全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
if (!existsSync(join(POOL, 'schedule-links', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/schedule-links/index.js not found at ${POOL}`);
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
// schedule-links 读 DSH_HOME 与 JUSCITE_SCHEDULE_LINKS_DB（resolveDbPath：
// config.dbPath > env > $DSH_HOME/data/juscite-schedule/links.db）
// ---------------------------------------------------------------------------

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-b708-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
// 日程待办域搬迁（2026-11-25）：schedule-links 包扩容 board 承接面（board.js）
// 按 JUSCITE_DATA_DIR 定位存储（serve-entry 生产注入；进程内宿主探针同款种子
// 通道，probe-b7-01/113 先例）——缺省 fail-closed 具名拒开第二份数据面；不补
// 种则本探针挂载段因新面定位链无着落而新增失败原因（本探针池态计数自 #114 起
// 已是存量陈旧挂账，但包内事实仍应可测）。
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_SCHEDULE_LINKS_DB', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH'];
const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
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

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-b708-host-'));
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
  const id = `thread_b708_${++turnSeq}`;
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
const SL_TOOLS = ['case_schedule_list', 'schedule_link', 'schedule_unlink', 'reminder_create', 'reminder_list', 'reminder_done'];
const SL_ROUTES = [
  '/api/juscite-schedule-links/state',
  '/api/juscite-schedule-links/tasks',
  '/api/juscite-schedule-links/link',
  '/api/juscite-schedule-links/unlink',
  '/api/juscite-schedule-links/reminders',
  '/api/juscite-schedule-links/reminders/upcoming',
  '/api/juscite-schedule-links/reminders/create',
  '/api/juscite-schedule-links/reminders/done',
  '/api/juscite-schedule-links/reminders/delete',
];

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
const routeOf = (path) => host.connectionFetchRoutesList().find((r) => r.path === path);
const routeFetch = async (pathWithQuery, init) => {
  const path = pathWithQuery.split('?')[0]; // 柜台 exact 匹配只对 path；query 属 Request URL
  const route = routeOf(path);
  if (!route) throw new Error(`route ${path} not found on counter`);
  return route.fetch(new Request(`http://127.0.0.1${pathWithQuery}`, init));
};

// =========================================================================
// M 挂载段：真宿主 mountFromManifest 全链（7 插件池）
// =========================================================================

console.log('[b7-08] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', 'plugins.json → started=7 / failed=0 / skipped=0（workspace+skills+docs+flow+legal+schedule-links+cases 挂载[cases=批7-09 #27 联动]；失败具名不静默）',
    report.started.length === 7 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/模块名', 'schedule-links 模块 = juscite.bridge.juscite-schedule-links 在 started（patch 行 id 推断）',
    report.started.some((r) => r.module === SL_MODULE),
    report.started.map((r) => r.module).join(','));

  const slTools = host.moduleHost().toolsOf(SL_MODULE).map((t) => t.name);
  check('M3/六工具', 'schedule-links 6 工具落 ToolDecl（case_schedule_list/schedule_link/schedule_unlink/reminder_create/reminder_list/reminder_done，恰六件）',
    slTools.length === 6 && SL_TOOLS.every((n) => slTools.includes(n)), slTools.sort().join(','));

  check('M4/出线面', '全池 41 工具名（9+7+15+2+1+6+1，schedule-links 6=批7-08、case_risk 1=批7-09 联动）经 registerToolNames EXACT-NAME 出线；六工具在列',
    externalNames.length === 41 && SL_TOOLS.every((n) => externalNames.includes(n)),
    externalNames.sort().join(','));
  check('M5/策略面', '策略随工具出线（缺省 on-request=写面过审批门的宿主口径；全池 41）',
    externalPolicies.length === 41 && SL_TOOLS.every((n) => externalPolicies.some(([k, p]) => k === n && p === 'on-request')),
    `total=${externalPolicies.length}`);

  const routes = host.connectionFetchRoutesList();
  const slRoutes = routes.filter((r) => r.pluginId === SL_MODULE).map((r) => r.path);
  check('M6/G2柜台路由', 'G2 柜台 45 条 fetch 路由（9+8+18+0+0+9+1，cases 1=批7-09 联动）；schedule-links 9 条 exact 路由逐一在册（/api/juscite-schedule-links/*）',
    routes.length === 45 && SL_ROUTES.every((p) => slRoutes.includes(p)) && slRoutes.length === 9,
    `sl=${slRoutes.length} total=${routes.length} missing=${SL_ROUTES.filter((p) => !slRoutes.includes(p)).join(',')}`);

  const audit = host.auditLogList();
  check('M7/柜台审计', '每键审计日志点留痕（#21；全池 tools.register 41 笔 + connection.fetch.register 45 笔[批7-09 #27 联动 40→41、44→45]，四元组形态）',
    audit.filter((e) => e.key === 'tools' && e.op === 'register').length === 41
    && audit.filter((e) => e.key === 'connection' && e.op === 'fetch.register').length === 45
    && audit.every((e) => typeof e.pluginId === 'string' && typeof e.at === 'string' && (e.outcome === 'ok' || e.outcome === 'error')),
    `tools=${audit.filter((e) => e.key === 'tools').length} connection=${audit.filter((e) => e.key === 'connection').length}`);
}

// =========================================================================
// L 关联段：挂载工具面驱动（宿主降级形态=无 schedule 服务）
// =========================================================================

console.log('[b7-08] L 关联段（挂载面·降级形态）');
{
  // L1: 空库列表——count 0 + tasks:[] + 中文降级 error（包内自带降级路径直证）
  const list0 = await toolRun(SL_MODULE, 'case_schedule_list', { case_id: 'case_b708' });
  check('L1/空库+降级error', 'case_schedule_list 空库：count=0 + links=[] + tasks=[] + task_error 中文（「日程服务…不可用…手工关联」——schedule 服务缺席时包内自带降级，不抛不崩）',
    list0?.count === 0 && Array.isArray(list0?.links) && list0.links.length === 0
    && Array.isArray(list0?.tasks) && list0.tasks.length === 0
    && typeof list0?.task_error === 'string' && list0.task_error.includes('日程服务') && list0.task_error.includes('不可用') && list0.task_error.includes('手工关联'),
    JSON.stringify({ count: list0?.count, task_error: list0?.task_error }));

  // L2: 手工关联必带 title（缺 title 具名 400 文案）
  const noTitle = await toolRunRaw(SL_MODULE, 'schedule_link', { case_id: 'case_b708', schedule_id: 'task_x' });
  check('L2/手工缺title具名400', 'schedule_link 未知任务且无 title → 具名报错（「自动化任务不存在: task_x…请提供 title」——fail-closed 不静默造行）',
    noTitle.ok === false && noTitle.message.includes('自动化任务不存在: task_x') && noTitle.message.includes('title'),
    noTitle.message);

  // L3: 带 title 手工关联——status='manual' + summary=''
  const manual = await toolRun(SL_MODULE, 'schedule_link', { case_id: 'case_b708', schedule_id: 'task_manual_1', title: '续保提醒（手工）' });
  check('L3/手工关联落账', 'schedule_link 带 title：created=true + link.status=\'manual\' + link.summary=\'\' + title 快照 + link- 前缀 id',
    manual?.created === true && manual?.link?.status === 'manual' && manual?.link?.summary === ''
    && manual?.link?.title === '续保提醒（手工）' && manual?.link?.case_id === 'case_b708'
    && manual?.link?.schedule_id === 'task_manual_1' && String(manual?.link?.id).startsWith('link-'),
    JSON.stringify(manual?.link));

  // L4: 幂等——同 case+task 重复关联 created:false 且行不变
  const again = await toolRun(SL_MODULE, 'schedule_link', { case_id: 'case_b708', schedule_id: 'task_manual_1' });
  check('L4/幂等created:false', '同 case_id+schedule_id 重复关联：created=false + 返回既有行（UNIQUE(case_id,schedule_id) 幂等语义，不重复建行）',
    again?.created === false && again?.link?.id === manual?.link?.id,
    JSON.stringify({ created: again?.created, id: again?.link?.id }));

  // L5: 列表回读（升序）
  const list1 = await toolRun(SL_MODULE, 'case_schedule_list', { case_id: 'case_b708' });
  check('L5/列表回读', 'case_schedule_list：count=1 + links[0] 与 L3 行逐位同（case_id 定向查询）',
    list1?.count === 1 && list1?.links?.[0]?.id === manual?.link?.id && list1?.links?.[0]?.status === 'manual',
    JSON.stringify(list1?.links));

  // L6: 入参负向——空 case_id / 空 schedule_id 具名报错（工具层 execute 自有
  // 短文案「缺少…」先于 service 层长文案；service 层文案经 HTTP 面验证=H3）
  const e1 = await toolRunRaw(SL_MODULE, 'schedule_link', { case_id: '', schedule_id: 't' });
  const e2 = await toolRunRaw(SL_MODULE, 'schedule_link', { case_id: 'c', schedule_id: '' });
  check('L6/入参负向', '空 case_id → 「缺少案件 id」；空 schedule_id → 「缺少自动化任务 id」（工具层 execute 具名报错零静默）',
    e1.ok === false && e1.message.includes('缺少案件 id')
    && e2.ok === false && e2.message.includes('缺少自动化任务 id'),
    `${e1.message} | ${e2.message}`);

  // L7: 解除关联 + 重复解除 404 具名
  const unl = await toolRun(SL_MODULE, 'schedule_unlink', { link_id: manual?.link?.id });
  const unl2 = await toolRunRaw(SL_MODULE, 'schedule_unlink', { link_id: manual?.link?.id });
  check('L7/解除+重复404', 'schedule_unlink：ok=true+id 回带；重复解除 → 「关联不存在: …」（404 具名）；解除后列表回空',
    unl?.ok === true && unl?.id === manual?.link?.id
    && unl2.ok === false && unl2.message.includes('关联不存在')
    && (await toolRun(SL_MODULE, 'case_schedule_list', { case_id: 'case_b708' }))?.count === 0,
    JSON.stringify({ unl, unl2: unl2.message }));
}

// =========================================================================
// R 提醒段：挂载工具面驱动
// =========================================================================

console.log('[b7-08] R 提醒段（挂载面）');
{
  // R1: 入参负向——空 case_id / 空 title 具名报错（case_id=工具层短文案；title=service 层文案）
  const r1a = await toolRunRaw(SL_MODULE, 'reminder_create', { case_id: '', title: 't' });
  const r1b = await toolRunRaw(SL_MODULE, 'reminder_create', { case_id: 'case_b708', title: '  ' });
  check('R1/入参负向', 'reminder_create：空 case_id → 「缺少案件 id」；空白 title → 「提醒标题不能为空」（具名报错）',
    r1a.ok === false && r1a.message.includes('缺少案件 id')
    && r1b.ok === false && r1b.message.includes('提醒标题不能为空'),
    `${r1a.message} | ${r1b.message}`);

  // R2: 创建——长 title 截 200 / note 截 1000 / remind_minutes 取整 / 行形状
  const longTitle = '开庭'.repeat(150); // 300 chars
  const longNote = '备'.repeat(1200);
  const mk = await toolRun(SL_MODULE, 'reminder_create', {
    case_id: 'case_b708', title: longTitle, due_at: '2027-03-01 09:30', remind_minutes: 15.9, note: longNote,
  });
  const rem = mk?.reminder;
  check('R2/创建形状', 'reminder_create：title 300→200 截断 + note 1200→1000 截断 + remind_minutes 15.9→15 取整 + done=false + legacy_id=\'\' + reminder- 前缀 id + 字段闭集形状',
    rem?.title?.length === 200 && rem?.note?.length === 1000
    && rem?.remind_minutes === 15 && rem?.done === false && rem?.legacy_id === ''
    && String(rem?.id).startsWith('reminder-') && rem?.case_id === 'case_b708' && rem?.due_at === '2027-03-01 09:30',
    JSON.stringify({ titleLen: rem?.title?.length, noteLen: rem?.note?.length, minutes: rem?.remind_minutes, id: rem?.id }));

  // R3: 列表排序——无到期排末尾；默认只看未完成；include_done 含已完成
  await toolRun(SL_MODULE, 'reminder_create', { case_id: 'case_b708', title: '无到期提醒' });
  const doneOne = await toolRun(SL_MODULE, 'reminder_create', { case_id: 'case_b708', title: '已完成项', due_at: '2027-02-01 10:00' });
  await toolRun(SL_MODULE, 'reminder_done', { reminder_id: doneOne?.reminder?.id });
  const open = await toolRun(SL_MODULE, 'reminder_list', { case_id: 'case_b708' });
  const all = await toolRun(SL_MODULE, 'reminder_list', { case_id: 'case_b708', include_done: true });
  check('R3/列表语义', 'reminder_list：默认只看未完成（2 条：到期升序在前、无到期排末尾）+ include_done=true 含已完成（3 条）+ count 随行',
    open?.count === 2 && open?.reminders?.every((r) => r.done === false)
    && open?.reminders?.[0]?.title === longTitle.slice(0, 200) && open?.reminders?.[1]?.title === '无到期提醒'
    && all?.count === 3,
    JSON.stringify({ open: open?.reminders?.map((r) => [r.title, r.due_at]), allCount: all?.count }));

  // R4: 完成——幂等 + 未知 id 404 具名
  const d1 = await toolRun(SL_MODULE, 'reminder_done', { reminder_id: rem?.id });
  const d2 = await toolRun(SL_MODULE, 'reminder_done', { reminder_id: rem?.id });
  const d3 = await toolRunRaw(SL_MODULE, 'reminder_done', { reminder_id: 'reminder-none' });
  check('R4/完成幂等+404', 'reminder_done：done true→true 幂等（二次完成不报错不翻转）+ 未知 id → 「提醒不存在: reminder-none」（404 具名）',
    d1?.reminder?.done === true && d2?.reminder?.done === true && d2?.reminder?.id === rem?.id
    && d3.ok === false && d3.message.includes('提醒不存在: reminder-none'),
    JSON.stringify({ d2: d2?.reminder?.done, d3: d3.message }));

  // R5: 空 case_id 列表=跨案件提醒（include_done=true 全量：R 段时点全库 3 条，
  // 其中 2 条已被 R4/R3 置 done；缺省 includeDone=false 只看未完成）
  const everything = await toolRun(SL_MODULE, 'reminder_list', { include_done: true });
  const openOnly = await toolRun(SL_MODULE, 'reminder_list', {});
  check('R5/全案列表', 'reminder_list 无 case_id：include_done=true → 跨案件全量 3 条；缺省 → 只看未完成 1 条（R4 已置 done 语义实证）',
    everything?.count === 3 && openOnly?.count === 1,
    `all=${everything?.count} open=${openOnly?.count}`);
}

// =========================================================================
// S 快照段：模块面 staged 件 import 直测（合成 schedule service 注入）
// =========================================================================

console.log('[b7-08] S 快照段（模块面·合成 schedule service）');
let stagedSlDir = '';
{
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  for (const dir of existsSync(stagedRoot) ? readdirSync(stagedRoot) : []) {
    const pj = join(stagedRoot, dir, 'package.json');
    if (existsSync(pj) && JSON.parse(readFileSync(pj, 'utf8')).name === '@juscite/dsh-schedule-links') {
      stagedSlDir = join(stagedRoot, dir);
      break;
    }
  }
}
if (stagedSlDir === '') {
  check('S0/staged定位', 'staged @juscite/dsh-schedule-links 目录定位（挂载期 staging 拷贝）', false, 'not found');
} else {
  const sl = await import(pathToFileURL(join(stagedSlDir, 'index.js')).href);
  check('S0/导出面', 'staged 件导出在位：name/inject(已摘 schedule 键)/openScheduleLinksDatabase/createScheduleLinksService + inject 恰 [tools,connection]（池内适配直证）',
    sl?.name === 'juscite-schedule-links'
    && JSON.stringify(sl?.inject) === JSON.stringify(['tools', 'connection'])
    && typeof sl?.openScheduleLinksDatabase === 'function' && typeof sl?.createScheduleLinksService === 'function',
    JSON.stringify({ name: sl?.name, inject: sl?.inject }));

  const modDb = sl.openScheduleLinksDatabase(join(ROOT, 'sl-module', 'links.db'));
  // 合成 schedule service（形状=engine 上游 README 核实面：list({active?,limit?}) → {items,shown,total,limit,offset}）
  const TASKS = [
    { id: 'task_a', title: '一审开庭（自动）', prompt: '  向  当事人\t送达\n开庭传票  ', status: 'active', scheduledAt: '2027-04-01T09:00:00Z' },
    { id: 'task_b', title: '举证期限（自动）', prompt: 'v'.repeat(300), status: 'paused', scheduledAt: '2027-05-01T09:00:00Z' },
  ];
  let listCalls = [];
  let failList = false;
  const fakeSchedule = {
    list: async (req) => {
      listCalls.push(req);
      if (failList) throw new Error('synthetic schedule failure');
      const lim = Number(req?.limit) || 50;
      const items = req?.active === undefined ? TASKS : TASKS.filter((t) => (req.active ? t.status === 'active' : t.status !== 'active'));
      return { items: items.slice(0, lim), shown: Math.min(items.length, lim), total: items.length, limit: lim, offset: 0 };
    },
  };
  const svc = sl.createScheduleLinksService(modDb, () => fakeSchedule);

  // S1: listScheduleTasks 映射四元组（prompt 去空白折叠+截 200+…）+ total + error=''
  const page = await svc.listScheduleTasks({ limit: 50 });
  check('S1/任务映射', 'listScheduleTasks：tasks[0] 四元组 {id,title,summary,status}——prompt「  向  当事人\\t送达\\n开庭传票  」→「向 当事人 送达 开庭传票」（空白折叠）+ task_b prompt 300→200+…截断 + total=2 + error=\'\'',
    page?.total === 2 && page?.error === '' && Array.isArray(page?.tasks) && page.tasks.length === 2
    && page.tasks[0]?.id === 'task_a' && page.tasks[0]?.title === '一审开庭（自动）'
    && page.tasks[0]?.summary === '向 当事人 送达 开庭传票'
    && page.tasks[1]?.summary?.length === 201 && page.tasks[1]?.summary?.endsWith('…')
    && page.tasks[1]?.status === 'paused',
    JSON.stringify({ total: page?.total, t0: page?.tasks?.[0], len1: page?.tasks?.[1]?.summary?.length }));

  // S2: active 归一——'1'/'true'/true 通过；非法值具名 400
  const a1 = await svc.listScheduleTasks({ active: '1' });
  const a2 = await svc.listScheduleTasks({ active: 'false' });
  let a3msg = '';
  try { await svc.listScheduleTasks({ active: 'maybe' }); } catch (err) { a3msg = String(err?.message ?? err); }
  check('S2/active归一', 'active 归一：\'1\'→true（只回 active 项）/ \'false\'→false（只回非 active 项）/ 非法值 → 「active 只能是 true / false（或 1 / 0）」具名 400',
    a1?.active === true && a1?.tasks?.length === 1 && a1?.tasks?.[0]?.id === 'task_a'
    && a2?.active === false && a2?.tasks?.length === 1 && a2?.tasks?.[0]?.id === 'task_b'
    && a3msg.includes('active 只能是 true / false'),
    JSON.stringify({ a1: a1?.tasks?.map((t) => t.id), a2: a2?.tasks?.map((t) => t.id), a3: a3msg }));

  // S3: 任务在册 link——快照 title（显式优先）/summary/status + created:true；幂等复联 created:false
  const snap = await svc.link('case_s', 'task_a');
  const snapOverride = await svc.link('case_s2', 'task_a', '自定义标题');
  const snapAgain = await svc.link('case_s', 'task_a');
  check('S3/在册快照', '任务在册 link：快照 title=任务标题 / summary=「向 当事人 送达 开庭传票」/ status=active + 显式 title 覆盖（case_s2=「自定义标题」但 summary/status 仍快照）+ 同 case+task 复联 created:false 幂等',
    snap?.created === true && snap?.link?.title === '一审开庭（自动）' && snap?.link?.summary === '向 当事人 送达 开庭传票' && snap?.link?.status === 'active'
    && snapOverride?.created === true && snapOverride?.link?.title === '自定义标题' && snapOverride?.link?.status === 'active' && snapOverride?.link?.summary === '向 当事人 送达 开庭传票'
    && snapAgain?.created === false && snapAgain?.link?.id === snap?.link?.id,
    JSON.stringify({ snap: snap?.link, override: snapOverride?.link?.title }));

  // S4: service 在册但任务缺席 → 手工关联（title 必带）；limit 500 探查传参实证
  let manualMsg = '';
  try { await svc.link('case_s', 'task_ghost'); } catch (err) { manualMsg = String(err?.message ?? err); }
  const manualOk = await svc.link('case_s', 'task_ghost', '幽灵任务（手工）');
  check('S4/缺席手工', 'service 在册但 id 缺席：无 title → 「自动化任务不存在: task_ghost…title」具名 400；带 title → status=\'manual\' + summary=\'\'（与挂载面同一语义，经真 service 查证后落账）',
    manualMsg.includes('自动化任务不存在: task_ghost') && manualMsg.includes('title')
    && manualOk?.created === true && manualOk?.link?.status === 'manual' && manualOk?.link?.summary === '',
    `${manualMsg} | ${JSON.stringify(manualOk?.link)}`);

  // S5: schedule.list 抛错 → tasks:[] + 中文 error 不崩；link 查证失败落手工
  failList = true;
  const errPage = await svc.listScheduleTasks({});
  const errLink = await svc.link('case_s', 'task_a2', '读失败手工');
  failList = false;
  check('S5/读失败降级', 'schedule.list 抛错：listScheduleTasks → tasks:[] + total=0 + error「读取日程服务失败: synthetic schedule failure」不抛不崩 + link 查证失败带 title 落手工（status=manual）',
    errPage?.tasks?.length === 0 && errPage?.total === 0 && errPage?.error?.includes('读取日程服务失败') && errPage?.error?.includes('synthetic schedule failure')
    && errLink?.created === true && errLink?.link?.status === 'manual',
    JSON.stringify({ error: errPage?.error, link: errLink?.link?.status }));

  // S6: stats 四计数 + unlink + resolveSchedule=null 兜底（合成前默认形态=挂载面同款）
  const st = svc.stats();
  svc.unlink(snap?.link?.id);
  const afterDel = svc.stats();
  check('S6/stats与解除', 'stats 四计数（links/cases/reminders/reminders_open）随操作推进；unlink 后 links 4→3（计数推进实证）',
    typeof st?.links === 'number' && typeof st?.cases === 'number' && typeof st?.reminders === 'number' && typeof st?.reminders_open === 'number'
    && st?.links === 4 && afterDel?.links === 3,
    JSON.stringify({ before: st, after: afterDel }));
  modDb.close();
}

// =========================================================================
// H HTTP 段：G2 柜台 fetch 闭包直驱（9 条 exact 路由）
// =========================================================================

console.log('[b7-08] H HTTP 段（柜台路由直驱）');
{
  // H1: methods/requestBody 形状
  const routes = host.connectionFetchRoutesList().filter((r) => r.pluginId === SL_MODULE);
  const shapeOk = SL_ROUTES.every((p) => {
    const r = routes.find((x) => x.path === p);
    if (!r || r.requestBody !== 'buffered') return false;
    if (['/state', '/tasks', '/reminders', '/reminders/upcoming'].includes(p.slice('/api/juscite-schedule-links'.length))) {
      return JSON.stringify(r.methods) === JSON.stringify(['GET', 'HEAD']);
    }
    return JSON.stringify(r.methods) === JSON.stringify(['POST']);
  });
  check('H1/路由形状', '9 条路由形状：读面（state/tasks/reminders/reminders/upcoming）=[GET,HEAD] + 写面（link/unlink/reminders/create/reminders/done/reminders/delete）=[POST] + requestBody 全 buffered；【日程待办域搬迁 2026-11-25：本包扩容 board 承接面 5 条（/events 双面[GET,HEAD,POST]+/events/update+/events/delete+/events/remind=[POST]+/deadline=[GET,HEAD]）→ 本包柜台 9→14】',
    routes.length === 14 && shapeOk,
    JSON.stringify(routes.map((r) => [r.path, r.methods.join('/'), r.requestBody])));

  // H2: POST /link 手工关联（经路由面）
  const linkRes = await routeFetch('/api/juscite-schedule-links/link', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ caseId: 'case_http', scheduleId: 'task_http_1', title: 'HTTP 手工关联' }),
  });
  const linkBody = await linkRes.json();
  check('H2/POST link', 'POST /api/juscite-schedule-links/link：200 + ok=true + created=true + status=manual（错误包装层正常路径零误伤）',
    linkRes.status === 200 && linkBody?.ok === true && linkBody?.created === true && linkBody?.link?.status === 'manual',
    JSON.stringify({ status: linkRes.status, body: linkBody }));

  // H3: POST /link 无 title → 400 状态映射（scheduleLinksError→status 具名文案）
  const badRes = await routeFetch('/api/juscite-schedule-links/link', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ case_id: 'case_http', schedule_id: 'task_ghost_http' }),
  });
  const badBody = await badRes.json();
  check('H3/400状态映射', 'POST /link 未知任务无 title：HTTP 400 + ok=false + error「自动化任务不存在: task_ghost_http…title」（error.scheduleLinksStatus → 状态码映射直证）',
    badRes.status === 400 && badBody?.ok === false && badBody?.error?.includes('自动化任务不存在: task_ghost_http'),
    JSON.stringify({ status: badRes.status, error: badBody?.error }));

  // H4: GET /state（caseId 与 case_id 双别名）
  const stRes = await routeFetch('/api/juscite-schedule-links/state?case_id=case_http');
  const stBody = await stRes.json();
  check('H4/GET state', 'GET /state?case_id=：200 + ok=true + caseId 回带 + links[0]=H2 行 + stats 四计数在位（case_id 别名归一）',
    stRes.status === 200 && stBody?.ok === true && stBody?.caseId === 'case_http' && stBody?.links?.[0]?.id === linkBody?.link?.id
    && stBody?.stats && typeof stBody?.stats?.links === 'number' && typeof stBody?.stats?.reminders_open === 'number',
    JSON.stringify({ caseId: stBody?.caseId, links: stBody?.links?.length, stats: stBody?.stats }));

  // H5: GET /tasks 降级中文 error（200 不崩）
  const tasksRes = await routeFetch('/api/juscite-schedule-links/tasks?active=1&limit=10');
  const tasksBody = await tasksRes.json();
  check('H5/GET tasks降级', 'GET /tasks?active=1&limit=10：200 + ok=true + tasks=[] + total=0 + active=true + error 中文「日程服务…不可用…手工关联」（降级面 200 不崩直证）',
    tasksRes.status === 200 && tasksBody?.ok === true && Array.isArray(tasksBody?.tasks) && tasksBody.tasks.length === 0
    && tasksBody?.total === 0 && tasksBody?.active === true && tasksBody?.error?.includes('日程服务') && tasksBody?.error?.includes('手工关联'),
    JSON.stringify(tasksBody));

  // H6: POST /unlink 解除 + 未知 404
  const unlRes = await routeFetch('/api/juscite-schedule-links/unlink', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: linkBody?.link?.id }),
  });
  const unlBody = await unlRes.json();
  const unl404 = await routeFetch('/api/juscite-schedule-links/unlink', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'link-none' }),
  });
  check('H6/unlink解除+404', 'POST /unlink：ok=true+id 回带；未知 id → HTTP 404 + 「关联不存在: link-none」（具名状态映射）',
    unlRes.status === 200 && unlBody?.ok === true && unlBody?.id === linkBody?.link?.id
    && unl404.status === 404 && (await unl404.json())?.error?.includes('关联不存在: link-none'),
    JSON.stringify({ status: unlRes.status, body: unlBody, status404: unl404.status }));

  // H7: /reminders/create + /reminders/done（reminder_id 别名）
  const mkRes = await routeFetch('/api/juscite-schedule-links/reminders/create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ case_id: 'case_http', title: 'HTTP 提醒', due_at: '2027-06-01 09:00', remind_minutes: 30 }),
  });
  const mkBody = await mkRes.json();
  const doneRes = await routeFetch('/api/juscite-schedule-links/reminders/done', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reminder_id: mkBody?.reminder?.id }),
  });
  const doneBody = await doneRes.json();
  check('H7/create+done', 'POST /reminders/create：200+reminder 行形状；POST /reminders/done（reminder_id 别名入参）：200+done=true（body.id 与 reminder_id 双别名收敛）',
    mkRes.status === 200 && mkBody?.ok === true && mkBody?.reminder?.title === 'HTTP 提醒' && mkBody?.reminder?.remind_minutes === 30
    && doneRes.status === 200 && doneBody?.ok === true && doneBody?.reminder?.done === true,
    JSON.stringify({ mk: mkBody?.reminder, done: doneBody?.reminder?.done }));

  // H8: /reminders 列表 + include_done + /reminders/upcoming 窗口
  const now = new Date();
  const iso = (ms) => new Date(ms).toISOString();
  await routeFetch('/api/juscite-schedule-links/reminders/create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ case_id: 'case_http', title: '窗口内', due_at: iso(now.getTime() + 3600e3) }),
  });
  await routeFetch('/api/juscite-schedule-links/reminders/create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ case_id: 'case_http', title: '已逾期', due_at: iso(now.getTime() - 3600e3) }),
  });
  await routeFetch('/api/juscite-schedule-links/reminders/create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ case_id: 'case_http', title: '窗口外', due_at: iso(now.getTime() + 7 * 24 * 3600e3) }),
  });
  await routeFetch('/api/juscite-schedule-links/reminders/create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ case_id: 'case_http', title: '无到期' }),
  });
  const upRes = await routeFetch('/api/juscite-schedule-links/reminders/upcoming?caseId=case_http');
  const upBody = await upRes.json();
  const titles = upBody?.reminders?.map((r) => r.title);
  check('H8/upcoming窗口', 'GET /reminders/upcoming（缺省 withinHours=72 含逾期）：恰「已逾期」「窗口内」两条按到期升序；窗口外与无到期不回（无 due 跳过语义）',
    upRes.status === 200 && upBody?.ok === true && upBody?.count === 2
    && JSON.stringify(titles) === JSON.stringify(['已逾期', '窗口内']),
    JSON.stringify({ count: upBody?.count, titles }));

  const listRes = await routeFetch('/api/juscite-schedule-links/reminders?case_id=case_http&include_done=1');
  const listBody = await listRes.json();
  check('H9/reminders列表', 'GET /reminders?case_id=&include_done=1：200 + count=5（含 H7 已完成项）+ reminders 数组随行',
    listRes.status === 200 && listBody?.ok === true && listBody?.count === 5 && Array.isArray(listBody?.reminders),
    `count=${listBody?.count}`);

  // H10: /reminders/delete 未知 404
  const delRes = await routeFetch('/api/juscite-schedule-links/reminders/delete', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'reminder-none' }),
  });
  check('H10/delete404', 'POST /reminders/delete 未知 id：HTTP 404 + 「提醒不存在: reminder-none」（具名）',
    delRes.status === 404 && (await delRes.json())?.error?.includes('提醒不存在: reminder-none'),
    `status=${delRes.status}`);
}

// =========================================================================
// D 退役段：disposeAll 逆序退役
// =========================================================================

console.log('[b7-08] D 退役段');
{
  const order = host.disposeAll();
  check('D1/退役', 'disposeAll → 七模块逆序退役（schedule-links/cases 在册；G2 柜台路由表清空）',
    order.includes(SL_MODULE) && order.includes(LEGAL_MODULE) && order.includes(FLOW_MODULE) && order.includes(DOCS_MODULE) && order.includes(WS_MODULE) && order.includes(SK_MODULE)
    && order.includes('juscite.bridge.juscite-cases')
    && host.connectionFetchRoutesList().length === 0,
    JSON.stringify(order));
  check('D2/工具摘除', '退役后 ToolDecl 摘除（schedule-links toolsOf 空）',
    host.moduleHost().toolsOf(SL_MODULE).length === 0, 'toolsOf empty');
  const stagedRoot = join(dataDir, 'dsh-plugins', 'staged');
  const stagedLeft = existsSync(stagedRoot) ? readdirSync(stagedRoot) : [];
  check('D3/staging清理', 'staging 目录清理（<dataDir>/dsh-plugins/staged 空）',
    stagedLeft.length === 0, JSON.stringify(stagedLeft));
}

process.exit(finish('probe-b7-08-schedule-links'));
