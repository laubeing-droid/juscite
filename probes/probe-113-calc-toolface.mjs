#!/usr/bin/env node
/**
 * probe-113-calc-toolface — #113 calc 计算插件建包验收探针（速查/对拍 runner/
 * 换算三工具面；本体=Q03/JC 桥不动，本包只做工具面）。
 *
 * 票面（#113 DoD）：①建包挂载+首批工具（速查/对拍 runner）EXACT-NAME 出线+
 * 审批过闸（缺省 policy=on-request 过 I-3 既有链）；②新探针（挂载/工具/
 * 对拍样例三段）；五件套门禁绿（本探针之外的 gate 面）；③#112 打卡。
 * 落点列：plugins/dsh-engine/calc/ 四件套；plugins.json 池清单追加；I-1 路由表
 * 不动（零新路由——probe-host-route-table 既有守卫照跑）。
 *
 * 断言分相：
 *   M  挂载段：真宿主 mountFromManifest 全链（10 包在树：9+calc #113）；calc
 *      模块 juscite.bridge.juscite-calc 3 工具落 ToolDecl，formula_lookup/
 *      calc_crosscheck/calc_convert 三名经 registerToolNames EXACT-NAME 出线、
 *      策略随出线（缺省 on-request=过审批门）；零 HTTP 面（G2 柜台无
 *      /api/juscite-calc/*，全池路由保持 54）。
 *   T  速查段（formula_lookup）：无参总览（六类别 18 条）；id 精确查一条
 *      （labor.severance.n：锚《劳动合同法》第 47 条+「法源仓逐字核验」性质+
 *      q03_method 指针在位）；id 不存在具名 404；category 闭集过滤
 *      （期限时效 5 条）；query 关键词子串命中（加班→labor.overtime）；
 *      同查询两次逐字节一致；未知类别具名 400（闭集）。
 *   X  对拍样例段（calc_crosscheck，DoD② 对拍样例；补偿/利息/期限三类别）：
 *      利息（10 万×3.85%×365 天=3850.00，rate_source 具名）pass；期望值错
 *      →fail+diff 具名；缺 rate_source→该例具名 error（fail-closed 不猜）；
 *      补偿（2020-01-15→2025-07-14 月工资 8000=44000.00[5 年 5 个月加半个月]；
 *      2020-01-15→2025-08-15=48000.00[满六个月按一年]）；加班（8700 元×10h
 *      工作日=750.00；法定节假日=1500.00）；期限（2026-11-20+15 日=2026-12-05
 *      [送达日不计入口径]；2024-01-31+1 月=2024-02-29[对应日无=月末，闰年
 *      clamp]；2025-08-31+1 月=2025-09-30）；未知 target→具名 error（闭集
 *      提示）；汇总 total/passed/failed 恰等；整批两次运行逐字节一致。
 *   C  换算段（calc_convert）：rate year→day 3.85%→精确分数 77/7300+
 *      percent_exact=null（12 位内不可精确）+percent_rounded 具名前缀；
 *      rate year→month 3.85%→77/240+0.320833333333；rate year→year 5%→恒等
 *      精确 "5"；money 12345.67 元→分 1234567/万 1.234567/亿 0.0001234567
 *      全精确；非法百分比/非法 unit/未知 kind 具名 400。
 *   F  负向段：calc_crosscheck 空 cases 具名 400；超 200 例具名 400。
 *   D2 退役段：disposeAll 逆序退役 → ToolDecl 摘除 + staging 清理。
 *
 * 口径：进程内（真实 dist DshPluginHost/ModuleHost/Store/EventBus/ApprovalGate，
 * 零端口零配额）；测试一律合成材料（对拍样例为合成基准，非真案数据）；
 * DSH_HOME/JUSCITE_* 八键全部重定向临时目录（真实 ~/.dsh 零接触）。运行：
 * C:/Users/being/AppData/Local/hermes/node/node.exe probes/probe-113-calc-toolface.mjs
 * （全绿 exit 0；破线 exit 1）。
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();

const REPO = normalize(fileURLToPath(new URL('..', import.meta.url)));
const DIST = join(REPO, 'runtime', 'dist');
const POOL_MANIFEST = join(REPO, 'plugins', 'dsh-engine', 'plugins.json');

if (!existsSync(join(DIST, 'host', 'dsh', 'host.js'))) {
  console.error('FAIL: runtime/dist/host/dsh/host.js not found; build first (npm run build in runtime/)');
  process.exit(1);
}
if (!existsSync(join(REPO, 'plugins', 'dsh-engine', 'calc', 'index.js'))) {
  console.error(`FAIL: plugins/dsh-engine/calc/index.js not found at ${join(REPO, 'plugins', 'dsh-engine', 'calc')}`);
  process.exit(1);
}

const { check, finish } = makeChecks();
const imp = (p) => import(pathToFileURL(join(DIST, p)).href);

const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');

// ------------------------------------------------------------ env 重定向 ----

const ROOT = mkdtempSync(join(tmpdir(), 'juscite-p113-probe-'));
const DSH_HOME = join(ROOT, 'dsh-home');
const ENV_KEYS = ['DSH_HOME', 'JUSCITE_DATA_DIR', 'JUSCITE_DOCS_DB', 'JUSCITE_CASES_DB', 'JUSCITE_REDACTION_DB', 'JUSCITE_RESEARCH_DIR', 'JUSCITE_SKILLS_DIR', 'JUSCITE_SKILL_MARKET', 'JUSCITE_SKILL_TRASH'];
  // #124 案件域搬迁批1a（2026-11-25）：cases 插件证据面按 JUSCITE_DATA_DIR 定位存储（serve-entry 生产注入；进程内宿主探针同款种子通道，probe-122 env 种子先例）——缺省 fail-closed 具名拒开第二份数据面。

const ENV_SAVED = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
for (const [key, value] of [
  ['DSH_HOME', DSH_HOME],
  ['JUSCITE_DATA_DIR', join(ROOT, 'runtime-data')],
  ['JUSCITE_DOCS_DB', join(ROOT, 'docs-data', 'docs.db')],
  ['JUSCITE_CASES_DB', join(ROOT, 'plugin-cases.db')],
  ['JUSCITE_REDACTION_DB', join(ROOT, 'plugin-redaction.db')],
  ['JUSCITE_RESEARCH_DIR', join(ROOT, 'plugin-research')],
  ['JUSCITE_SKILLS_DIR', join(DSH_HOME, 'skills')],
  ['JUSCITE_SKILL_MARKET', join(DSH_HOME, 'skill-market')],
  ['JUSCITE_SKILL_TRASH', join(DSH_HOME, 'skill-trash')],
]) process.env[key] = value;

const cleanup = () => {
  for (const [key, value] of ENV_SAVED) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(ROOT, { recursive: true, force: true }); } catch { /* disposable */ }
};
process.on('exit', cleanup);

// ----------------------------------------------------------- rig（真宿主）----

const dataDir = mkdtempSync(join(tmpdir(), 'juscite-p113-host-'));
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
  const id = `thread_p113_${++turnSeq}`;
  store.createThread({ id, title: id, status: 'idle', mode: 'agent' });
  store.createTurn({ id: `turn_${id}`, thread_id: id, status: 'running' });
  return { threadId: id, turnId: `turn_${id}`, mode: 'agent', callId: `c_${turnSeq}` };
};

const CALC_MODULE = 'juscite.bridge.juscite-calc';
const CALC_TOOLS = ['formula_lookup', 'calc_crosscheck', 'calc_convert'];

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

// ------------------------------------------------------------- M 挂载段 ----

console.log('[p113] M 挂载段');
{
  const report = await host.mountFromManifest(POOL_MANIFEST);
  check('M1/清单装配', 'plugins.json → 12 包在树全 started / failed=0 / skipped=0（11=批7 终态 7+data-provider #122+knowledge #121 批2+calc #113+butler #114，+viz=#115；失败具名不静默）',
    report.started.length === 12 && report.failed.length === 0 && report.skipped.length === 0,
    JSON.stringify({ started: report.started.map((r) => r.module), failed: report.failed.map((r) => r.reason) }));
  check('M2/calc模块名', 'calc 模块 = juscite.bridge.juscite-calc 在 started（patch 行 id 推断）',
    report.started.some((r) => r.module === CALC_MODULE),
    report.started.map((r) => r.module).join(','));

  const calcTools = host.moduleHost().toolsOf(CALC_MODULE).map((t) => t.name);
  check('M3/calc三工具', 'calc 3 工具（formula_lookup/calc_crosscheck/calc_convert）落 ToolDecl（name 逐一对表，恰 3 无多无少）',
    CALC_TOOLS.every((n) => calcTools.includes(n)) && calcTools.length === 3, calcTools.sort().join(','));

  check('M4/出线面', '#113 三新工具名经 registerToolNames EXACT-NAME 出线（全池 65 名在列=61+技能域搬迁 skills 四工具 4[2026-11-25]）',
    CALC_TOOLS.every((n) => externalNames.includes(n)) && externalNames.length === 65,
    `pool=${externalNames.length} calc=${CALC_TOOLS.filter((n) => externalNames.includes(n)).join(',')}`);
  check('M5/策略面', '#113 三新工具策略随出线（缺省 on-request=写面过审批门的宿主口径）',
    CALC_TOOLS.every((n) => externalPolicies.some(([k, p]) => k === n && p === 'on-request')),
    JSON.stringify(CALC_TOOLS.map((n) => externalPolicies.find(([k]) => k === n))));
  check('M6/零HTTP面', '零 HTTP 面：G2 柜台无 /api/juscite-calc/* 路由（全池 141 条=130+日程待办域搬迁 sl board 承接面 5+bt tasks 承接面 6【runtime M09/M10 对应 12 行退役，2026-11-25】；此前 117+技能域搬迁 skills catalog 承接面 13 exact【list/refresh/install/detail/state/diagnostics/resolve-turn/资源三面/custombin 三面=动词路由形状，runtime M13+D2 对应 8 通道退役，2026-11-25】；此前 98+文书域搬迁 docs shelf 承接面 19 exact【21 通道三处 GET+POST 双面合一条+插件域审计只读面，runtime M04 对应 21 通道退役】，calc 本身零 HTTP；inject 仅 tools）',
    host.connectionFetchRoutesList().every((r) => !r.path.startsWith('/api/juscite-calc/'))
    && host.connectionFetchRoutesList().length === 141,
    `total=${host.connectionFetchRoutesList().length}`);
}

// ------------------------------------------------------------- T 速查段 ----

console.log('[p113] T 速查段（formula_lookup）');
{
  const overview = await toolRun(CALC_MODULE, 'formula_lookup', {});
  const catTotal = (overview?.categories ?? []).reduce((sum, c) => sum + Number(c.count), 0);
  check('T1/无参总览', '无参调用=全簿出（18 条=六类别合计恰等：补偿赔偿5/加班工资1/利息2/期限时效6/诉讼费用2/收费与大写2）+类别总览',
    (overview?.entries ?? []).length === 18 && overview?.count === 18
    && (overview?.categories ?? []).length === 6 && catTotal === 18,
    JSON.stringify(overview?.categories));

  const severance = await toolRun(CALC_MODULE, 'formula_lookup', { id: 'labor.severance.n' });
  const entry = (severance?.entries ?? [])[0];
  check('T2/id精确查', 'id=labor.severance.n → 单条命中：标题/公式/锚（《劳动合同法》第 47 条+法源仓逐字核验性质）/q03_method 指针在位',
    severance?.count === 1 && entry?.title === '经济补偿 N（每满一年一个月工资）'
    && String(entry?.formula).includes('每满一年 1 个月')
    && JSON.stringify(entry?.anchors) === JSON.stringify([{ source: '《劳动合同法》（2012 修正，现行有效）第 47 条', nature: '法源仓逐字核验（2026-11-24）' }])
    && entry?.calc?.q03_method === 'labor.severance' && entry?.calc?.runner_target === 'labor.severance_n',
    JSON.stringify(entry));

  const missing = await toolErr(CALC_MODULE, 'formula_lookup', { id: 'no.such.formula' });
  check('T3/id不存在404', 'id 不存在 → 具名 404「公式条目不存在」', String(missing.__err).includes('公式条目不存在'), missing.__err);

  const period = await toolRun(CALC_MODULE, 'formula_lookup', { category: '期限时效' });
  const periodIds = (period?.entries ?? []).map((f) => f.id).sort();
  check('T4/类别过滤', 'category=期限时效 → 恰 6 条（limitation.civil/start_rule/labor_arbitration/appeal/retrial/enforce 闭集）',
    period?.count === 6 && periodIds.length === 6
    && JSON.stringify(periodIds) === JSON.stringify(['period.appeal', 'period.enforce', 'period.labor_arbitration', 'period.limitation.civil', 'period.retrial', 'period.start_rule']),
    JSON.stringify(periodIds));

  const overtime1 = await toolRun(CALC_MODULE, 'formula_lookup', { query: '加班' });
  const overtime2 = await toolRun(CALC_MODULE, 'formula_lookup', { query: '加班' });
  check('T5/关键词查询', 'query=加班 → 命中 labor.overtime（劳动法 44 条锚在位）；同查询两次逐字节一致',
    (overtime1?.entries ?? []).some((f) => f.id === 'labor.overtime')
    && (overtime1?.entries ?? []).every((f) => /加班|21\.75/.test(`${f.title}${f.formula}${f.keywords.join()}`))
    && JSON.stringify(overtime1) === JSON.stringify(overtime2),
    JSON.stringify((overtime1?.entries ?? []).map((f) => f.id)));

  const badCat = await toolErr(CALC_MODULE, 'formula_lookup', { category: '不存在的类别' });
  check('T6/未知类别400', '未知类别 → 具名 400（闭集提示）', String(badCat.__err).includes('未知类别'), badCat.__err);
}

// --------------------------------------------------------- X 对拍样例段 ----

console.log('[p113] X 对拍样例段（calc_crosscheck：补偿/利息/期限三类别）');
{
  const cases = [
    // 利息类（合成基准：rate_source 具名=数值不内置纪律）
    { id: 'int-001', target: 'interest.simple', input: { principal_yuan: '100000.00', annual_rate_percent: '3.85', days: 365, rate_source: '合成基准 3.85%（rate_source 具名纪律）' }, expected: { interest_yuan: '3850.00' } },
    { id: 'int-002', target: 'interest.simple', input: { principal_yuan: '100000.00', annual_rate_percent: '3.85', days: 365, rate_source: '合成基准' }, expected: { interest_yuan: '3851.00' } },
    { id: 'int-003', target: 'interest.simple', input: { principal_yuan: '100000.00', annual_rate_percent: '3.85', days: 365 }, expected: { interest_yuan: '3850.00' } },
    // 补偿类（合成日期/工资）
    { id: 'sev-001', target: 'labor.severance_n', input: { hire_date: '2020-01-15', end_date: '2025-07-14', monthly_wage_yuan: '8000.00' }, expected: { n_yuan: '44000.00' } },
    { id: 'sev-002', target: 'labor.severance_n', input: { hire_date: '2020-01-15', end_date: '2025-08-15', monthly_wage_yuan: '8000.00' }, expected: { n_yuan: '48000.00' } },
    { id: 'sev-003', target: 'labor.severance_n', input: { hire_date: '2023-06-01', end_date: '2023-06-01', monthly_wage_yuan: '5000.00' }, expected: { n_yuan: '0.00' } },
    { id: 'ot-001', target: 'labor.overtime_tier', input: { monthly_wage_yuan: '8700.00', hours: 10, tier: 'weekday' }, expected: { overtime_yuan: '750.00' } },
    { id: 'ot-002', target: 'labor.overtime_tier', input: { monthly_wage_yuan: '8700.00', hours: 10, tier: 'holiday' }, expected: { overtime_yuan: '1500.00' } },
    // 期限类（合成日期；送达日不计入口径=届满=送达日+天数）
    { id: 'prd-001', target: 'period.add_days', input: { start_date: '2026-11-20', days: 15 }, expected: { due_date: '2026-12-05' } },
    { id: 'prd-002', target: 'period.add_months', input: { start_date: '2024-01-31', months: 1 }, expected: { due_date: '2024-02-29' } },
    { id: 'prd-003', target: 'period.add_months', input: { start_date: '2025-08-31', months: 1 }, expected: { due_date: '2025-09-30' } },
    // 未知 target（具名 error 判决，不中断整批）
    { id: 'bad-001', target: 'no.such.target', input: {}, expected: {} },
  ];
  const run1 = await toolRun(CALC_MODULE, 'calc_crosscheck', { cases });
  const run2 = await toolRun(CALC_MODULE, 'calc_crosscheck', { cases });
  const byId = new Map((run1?.results ?? []).map((r) => [r.id, r]));
  const resultOf = (id) => byId.get(id) ?? {};

  check('X1/利息pass', 'int-001：10 万×3.85%×365 天=3850.00（rate_source 具名回带）→ pass',
    resultOf('int-001').pass === true && resultOf('int-001').computed?.interest_yuan === '3850.00'
    && String(resultOf('int-001').computed?.rate_source).includes('合成基准'),
    JSON.stringify(resultOf('int-001').computed));
  check('X2/期望错fail', 'int-002：期望 3851.00 ≠ 计算 3850.00 → pass=false + diff 具名',
    resultOf('int-002').pass === false && JSON.stringify(resultOf('int-002').diff ?? []).includes('3850.00'),
    JSON.stringify(resultOf('int-002').diff));
  check('X3/缺来源拒', 'int-003：缺 rate_source → 该例具名 error（利率数值不内置 fail-closed）且不中断整批',
    resultOf('int-003').pass === false && String(resultOf('int-003').error ?? '').includes('rate_source')
    && run1?.total === cases.length,
    String(resultOf('int-003').error));
  check('X4/补偿折算', 'sev-001（5 年 5 个月加半个月=44000.00）/sev-002（满六个月按一年=48000.00）/sev-003（零服务期=0.00）全 pass + 折算说明具名',
    resultOf('sev-001').pass === true && resultOf('sev-002').pass === true && resultOf('sev-003').pass === true
    && String(resultOf('sev-001').computed?.n_months_label).includes('5 个月')
    && String(resultOf('sev-002').computed?.n_months_label).includes('满六个月按一年'),
    JSON.stringify([resultOf('sev-001').computed?.n_months_label, resultOf('sev-002').computed?.n_months_label]));
  check('X5/加班三档', 'ot-001（工作日 150%→750.00）/ot-002（法定节假日 300%→1500.00）pass',
    resultOf('ot-001').pass === true && resultOf('ot-002').pass === true,
    JSON.stringify([resultOf('ot-001').computed, resultOf('ot-002').computed]));
  check('X6/期限日历', 'prd-001（送达日+15=2026-12-05）/prd-002（2024-01-31+1 月→2024-02-29 对应日无=月末闰年 clamp）/prd-003（2025-08-31+1→2025-09-30）pass',
    resultOf('prd-001').pass === true && resultOf('prd-002').pass === true && resultOf('prd-003').pass === true
    && resultOf('prd-002').computed?.clamped === true,
    JSON.stringify([resultOf('prd-001').computed?.due_date, resultOf('prd-002').computed, resultOf('prd-003').computed?.due_date]));
  check('X7/未知target', 'bad-001：未知 target → 具名 error（闭集五件提示）',
    resultOf('bad-001').pass === false && String(resultOf('bad-001').error ?? '').includes('未知 target'),
    String(resultOf('bad-001').error));
  check('X8/汇总恰等', '汇总恰等：total=12 / failed=3（int-002 期望错、int-003 缺来源、bad-001 未知 target）/passed=9',
    run1?.total === 12 && run1?.passed === 9 && run1?.failed === 3,
    `total=${run1?.total} passed=${run1?.passed} failed=${run1?.failed}`);
  check('X9/整批确定性', '同用例集两次运行逐字节一致（无时间戳/随机数）',
    JSON.stringify(run1) === JSON.stringify(run2) && run1?.mode === 'deterministic');
}

// ------------------------------------------------------------- C 换算段 ----

console.log('[p113] C 换算段（calc_convert）');
{
  const yearToDay = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: '3.85', from: 'year', to: 'day' });
  check('C1/年转日', '3.85%/年 → 日：真实比率分数 77/730000；12 位内不可精确表示 → percent_exact=null + percent_rounded=0.01054794…（百分比域）',
    yearToDay?.result?.fraction?.num === '77' && yearToDay?.result?.fraction?.den === '730000'
    && yearToDay?.result?.percent_exact === null
    && String(yearToDay?.result?.percent_rounded).startsWith('0.010547945205'),
    JSON.stringify(yearToDay?.result));

  const yearToMonth = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: '3.85', from: 'year', to: 'month' });
  check('C2/年转月', '3.85%/年 → 月：真实比率分数 77/24000 + 百分比域 12 位四舍五入 0.320833333333',
    yearToMonth?.result?.fraction?.num === '77' && yearToMonth?.result?.fraction?.den === '24000'
    && yearToMonth?.result?.percent_rounded === '0.320833333333',
    JSON.stringify(yearToMonth?.result));

  const identity = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: '5', from: 'year', to: 'year' });
  check('C3/恒等精确', 'year→year 5% → 恒等（分数 1/20，percent_exact="5"）',
    identity?.result?.fraction?.num === '1' && identity?.result?.fraction?.den === '20'
    && identity?.result?.percent_exact === '5',
    JSON.stringify(identity?.result));

  const toCents = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '12345.67', unit: 'cents' });
  const toWan = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '12345.67', unit: 'wan' });
  const toYi = await toolRun(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '12345.67', unit: 'yi' });
  check('C4/金额三单位', '12345.67 元 → 分=1234567 / 万=1.234567 / 亿=0.0001234567 全精确（BigInt 整型分域零浮点）',
    toCents?.result?.value_exact === '1234567' && toWan?.result?.value_exact === '1.234567' && toYi?.result?.value_exact === '0.0001234567',
    JSON.stringify([toCents?.result, toWan?.result, toYi?.result]));

  const badRate = await toolErr(CALC_MODULE, 'calc_convert', { kind: 'rate', value_percent: 'abc', from: 'year', to: 'day' });
  const badUnit = await toolErr(CALC_MODULE, 'calc_convert', { kind: 'money', amount_yuan: '1.00', unit: 'kg' });
  const badKind = await toolErr(CALC_MODULE, 'calc_convert', { kind: 'bogus' });
  check('C5/负向具名', '非法百分比/非法 unit/未知 kind 三连 → 具名 400（闭集提示）',
    String(badRate.__err).includes('value_percent格式非法') && String(badUnit.__err).includes('unit 须为') && String(badKind.__err).includes('未知 kind'),
    `${badRate.__err} / ${badUnit.__err} / ${badKind.__err}`);
}

// ------------------------------------------------------------- F 负向段 ----

console.log('[p113] F 负向段');
{
  const empty = await toolErr(CALC_MODULE, 'calc_crosscheck', { cases: [] });
  check('F1/空cases拒', '空 cases → 具名 400「非空数组」', String(empty.__err).includes('非空数组'), empty.__err);
  const overflow = await toolErr(CALC_MODULE, 'calc_crosscheck', {
    cases: Array.from({ length: 201 }, (_, i) => ({ id: `c${i}`, target: 'period.add_days', input: { start_date: '2026-01-01', days: 1 }, expected: { due_date: '2026-01-02' } })),
  });
  check('F2/超限拒', '201 例（>200 上限）→ 具名 400「最多 200 例」', String(overflow.__err).includes('最多 200 例'), overflow.__err);
}

// ------------------------------------------------------------- D2 退役段 ----

console.log('[p113] D2 退役段');
{
  const order = await host.disposeAll();
  check('D2/工具摘除', '退役后 ToolDecl 摘除（calc toolsOf 空；staged 清理）',
    host.moduleHost().toolsOf(CALC_MODULE).length === 0,
    `order=${JSON.stringify(order)} toolsOf empty`);
}

process.exit(finish('probe-113-calc-toolface'));
