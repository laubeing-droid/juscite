/**
 * 批5-01（issue #8）· M09 具名缺口补位——法律期限规则引擎（确定性、零依赖、
 * 无时钟：now 必填入参，同输入同回执）。
 *
 * 吸收来源（**照抄逻辑不搬文件**，juscite-zcode@f532448，见
 * docs/internal/research/2026-11-19-DSH-compat-and-absorb/triage-zcode.md A1）：
 *   - tools/bridge/deadline_service.mjs（497 行）——预设表/拒算语义/期间算法；
 *   - tools/bridge/holiday_calendar.mjs（175 行）——节假日日历底座；
 *   - legal_calendar_data/holiday-{2025,2026,2027}.json → deadline-calendar-data.ts
 *     （数据非代码，逐值转写 + 来源注记原样保留）。
 *
 * 三层过渡架构（票面 DoD「M09 日历→zcode 规则引擎→JC 未来切换」）：
 *   第一层 = M09 既有 GET /deadline（generic calendar arithmetic，
 *            legal_applicability_verified:false 原样不动；日程待办域搬迁
 *            2026-11-25 起承接面 = schedule-links DSH 插件
 *            /api/juscite-schedule-links/deadline，basis 具名字段原样随迁）；
 *   第二层 = 本模块（zcode 规则引擎吸收形态：14 JC 槽位 + S 前缀补位预设，
 *            RULE_MAPPED 才算、PARTIAL/UNKNOWN/CONTRACT_UNKNOWN 具名拒算）；
 *   第三层 = JC 直连（mcp-jc 同型过渡档：owner=product；JC 解挂后换回
 *            calc.deadline_preset_evaluate 直连，回执同形，UI/落库零改动）。
 *
 * 起算事件字段化（业主 D 终决并入本批）：第二层引擎输入 schema = StartEventInput。
 * 起算事件枚举闭集 = 预设 ID 全集（以 zcode 引擎槽位体系为准：JC 冻结槽 D01-D14
 * + S 前缀产品补位；legal-harness 起算事件五类仅参考不采为枚举）；日历版本化
 * 随引擎带（CALENDAR_PACKS_VERSION + 逐年来源注记）；JC 大改定型后换计算后端
 * 不换数据（回执 jc-deadline-preset-binding/1 同形即插拔位）。
 *
 * 规则源（全部具名，逐条见 PRESETS 表 source 字段；系旧仓 2026-10~11 核验，
 * 法条有时效性，引用前须人工复核现值——triage 纪律）：
 *   ① JC 冻结注册表（juris-calculus w2b-u55，DEADLINE_PRESET_REGISTRY +
 *      deadline_presets._OFFICIAL 逐字引文，只读引用）：14 槽 D01-D14 冻结分布
 *      =9 RULE_MAPPED＋3 PARTIAL（D01/D03/D04）＋D07 UNKNOWN＋D14 CONTRACT_UNKNOWN。
 *   ② 蒸馏件 cn-labor-arbitration-deadline / cn-appeal-deadline（复核 SUPPORTED）。
 *   ③ 劳动期间口径（调解仲裁办案规则 80 条）：三日/五日/十日=工作日；
 *      十五日/四十五日=自然日；届末日节假日顺延（民法典 204 条通则）。
 *
 * 冻结语义不串档：JC 槽位（D01-D14）与产品补位预设（S 前缀）分开登记——
 * D07 槽维持 UNKNOWN 原样，劳动起诉期由 S-LAB-SUE/S-LAB-REVOKE 补位承载。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.deadline.law/（批5-01 新模块段，表尾追加段钉住）。
 */
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { HOLIDAY_YEAR_PACKS } from './deadline-calendar-data.js';

export const DEADLINE_LAW_MODULE_NAME = 'juscite.deadline.law';

export const DEADLINE_BINDING_VERSION = 'jc-deadline-preset-binding/1';
export const DEADLINE_OWNER_TRANSITION = 'product';
/** 日历版本化随引擎带：年度包来源注记逐包内携，此常量 = 包集快照版（旧仓实拉核对日）。 */
export const CALENDAR_PACKS_VERSION = 'legal_calendar/2026-12-04';

export const HOLIDAY_UNKNOWN_CODE = 'HOLIDAY_YEAR_UNKNOWN';

/** 引擎层错误（code 携带语义；路由层统一映射 RuntimeApiError）。 */
export class DeadlineLawError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

// ── 期间类型闭集 ────────────────────────────────────────────────
// natural_days=自然日；work_days=工作日（休日不计入，三五八十口径）；months=月（对应日夹月末）；years=年。
// 闭集分支穷举在 evaluatePreset（work_days/natural_days/months|years）与
// computeGenericPeriod（day/work_day/month/year）两处，未知值具名拒。
export type PeriodType = 'natural_days' | 'work_days' | 'months' | 'years';

// ── 日历工具（holiday_calendar.mjs 逻辑转写）────────────────────
const packIndex = new Map<number, { holidays: Set<string>; holidayName: Map<string, string>; adjustedWorkdays: Map<string, string>; source: { notice: string; url: string; published_on: string; note: string; fetched_on: string } }>();
for (const pack of HOLIDAY_YEAR_PACKS) {
  if (!Array.isArray(pack.holidays) || !Array.isArray(pack.adjusted_workdays) || !pack.source_notice) {
    throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${pack.year} 年节假日数据结构缺字段（year/holidays/adjusted_workdays/source_notice）`);
  }
  const holidays = new Set<string>();
  const holidayName = new Map<string, string>();
  for (const h of pack.holidays) {
    for (const d of h.dates ?? []) {
      if (!parseDateStr(d)) throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${pack.year} 年包非法日期 ${d}`);
      holidays.add(d);
      holidayName.set(d, h.name ?? '');
    }
  }
  const adjustedWorkdays = new Map<string, string>();
  for (const w of pack.adjusted_workdays) {
    if (!parseDateStr(w.date)) throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${pack.year} 年包非法调休日期 ${w.date}`);
    adjustedWorkdays.set(w.date, w.for ?? '');
  }
  packIndex.set(pack.year, {
    holidays,
    holidayName,
    adjustedWorkdays,
    source: {
      notice: pack.source_notice,
      url: pack.source_url ?? '',
      published_on: pack.published_on ?? '',
      note: pack.note ?? '',
      fetched_on: pack.fetched_on ?? '',
    },
  });
}

function fmtDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseDateStr(s: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // 反向校验：防 2026-02-30 这类结构合法但日历不存在的日期
  if (dt.getUTCFullYear() !== Number(m[1]) || dt.getUTCMonth() !== Number(m[2]) - 1 || dt.getUTCDate() !== Number(m[3])) return null;
  return dt;
}

function loadYearPack(year: number): NonNullable<ReturnType<typeof packIndex.get>> {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 1970 || y > 2999) {
    throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${HOLIDAY_UNKNOWN_CODE}:非法年份 ${year}`);
  }
  const pack = packIndex.get(y);
  if (!pack) {
    // 缺年度 = 具名拒（国办通知年度供给制，缺年=拒算不外推不猜调休）
    throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${HOLIDAY_UNKNOWN_CODE}:${y} 年无节假日数据包（随包供给 ${[...packIndex.keys()].sort().join('/')}）`);
  }
  return pack;
}

function requireDate(s: unknown): Date {
  const dt = parseDateStr(s);
  if (!dt) throw new DeadlineLawError('DATE_INVALID', `非法日期串：${s}（应为 YYYY-MM-DD 且为真实日历日）`);
  return dt;
}

/** 法定节假日日历（holiday_calendar.mjs createHolidayCalendar 逻辑转写）。 */
export const legalCalendar = {
  /** 年度包可用性清单（available 年份+来源；缺年不在册=fail-closed 面）。 */
  availability() {
    return {
      calendar_version: CALENDAR_PACKS_VERSION,
      years: [...packIndex.keys()].sort((a, b) => a - b).map((y) => {
        const p = packIndex.get(y)!;
        return { year: y, available: true, source: p.source, holidayDays: p.holidays.size, adjustedWorkdays: p.adjustedWorkdays.size };
      }),
      missing_policy: `${HOLIDAY_UNKNOWN_CODE} 拒算（不外推不猜调休）；年度包随国办通知逐年供给`,
    };
  },
  year(year: number) {
    const pack = loadYearPack(year);
    return { calendar_version: CALENDAR_PACKS_VERSION, year, available: true, source: { ...pack.source },
      holidays: [...pack.holidays].sort().map(date => ({ date, name: pack.holidayName.get(date) ?? '' })),
      makeup: [...pack.adjustedWorkdays].sort(([a], [b]) => a.localeCompare(b)).map(([date, name]) => ({ date, name })) };
  },
  /** 该日是否休（rest = 周末/法定假日，且非调休上班日）。缺年度包 → 具名错。 */
  isRestDay(dateStr: string): { rest: boolean; reason: string } {
    const dt = requireDate(dateStr);
    const p = loadYearPack(dt.getUTCFullYear());
    if (p.adjustedWorkdays.has(dateStr)) return { rest: false, reason: '调休上班日' };
    if (p.holidays.has(dateStr)) return { rest: true, reason: `法定节假日（${p.holidayName.get(dateStr) ?? ''}）` };
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) return { rest: true, reason: '周末' };
    return { rest: false, reason: '工作日' };
  },
  /** 届满日顺延：落在休日 → 顺延至其后首个非休日；返回 {date, shifted, trail[]}。 */
  shiftIfRestDay(dateStr: string): { date: string; shifted: boolean; trail: { date: string; reason: string }[] } {
    requireDate(dateStr);
    let cur = dateStr;
    const trail: { date: string; reason: string }[] = [];
    for (let i = 0; i < 60; i += 1) { // 上界防护：长假+周末最长连续休不会超过此界；越界=数据异常具名错
      const r = this.isRestDay(cur);
      if (!r.rest) return { date: cur, shifted: trail.length > 0, trail };
      trail.push({ date: cur, reason: r.reason });
      const dt = parseDateStr(cur)!;
      dt.setUTCDate(dt.getUTCDate() + 1);
      cur = fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    throw new DeadlineLawError('CALENDAR_DATA_BROKEN', `届满日顺延异常：${dateStr} 起 60 日内无工作日（日历数据异常，拒算）`);
  },
  /** 日期加 N 个自然日（纯日历加法）。 */
  addDays(dateStr: string, n: number): string {
    const dt = requireDate(dateStr);
    dt.setUTCDate(dt.getUTCDate() + Number(n));
    return fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  },
  /** 日期加 N 个月（对应日，月末夹取；闰日同口径）。 */
  addMonths(dateStr: string, n: number): string {
    const dt = requireDate(dateStr);
    const targetMonth = dt.getUTCMonth() + Number(n);
    const y = dt.getUTCFullYear() + Math.floor(targetMonth / 12);
    const m = ((targetMonth % 12) + 12) % 12;
    const daysInTarget = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const d = Math.min(dt.getUTCDate(), daysInTarget); // 夹月末
    return fmtDate(y, m + 1, d);
  },
};

function requireAnchor(s: unknown): Date {
  const dt = parseDateStr(s);
  if (!dt) throw new DeadlineLawError('DATE_INVALID', `锚点日期非法：${s}（YYYY-MM-DD）`);
  return dt;
}

// ── 预设表（deadline_service.mjs PRESETS 逐条转写；规则源引文原样保留）──
export interface DeadlinePreset {
  preset_id: string;
  name: string;
  jc_slot: string | null;
  status: 'RULE_MAPPED' | 'PARTIAL' | 'UNKNOWN' | 'CONTRACT_UNKNOWN';
  supplement?: boolean;
  period_type?: PeriodType;
  length?: number;
  subject_param?: string;
  direction?: 'after' | 'before_until';
  boundary_inclusive?: boolean;
  no_postpone?: boolean;
  within?: string;
  anchor_secondary?: boolean;
  source?: { statute: string; article: string; quote: string; via: string };
  notes?: string[];
  refusal?: { code: string; reason: string; candidates?: string[] };
}

export const FROZEN_STATUSES = ['RULE_MAPPED', 'PARTIAL', 'UNKNOWN', 'CONTRACT_UNKNOWN'] as const;

const PRESETS: DeadlinePreset[] = [
  // —— JC 14 槽（9 RULE_MAPPED 逐条可算；引文=JC _OFFICIAL 逐字）——
  {
    preset_id: 'D02', name: '民事裁定上诉期', jc_slot: 'D02', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 10, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百七十一条第二款', quote: '当事人不服地方人民法院第一审裁定的，有权在裁定书送达之日起十日内向上一级人民法院提起上诉', via: 'JC w2b-u55 deadline_presets._OFFICIAL（逐字核验 2026-10-17）+ 蒸馏件 cn-appeal-deadline（10 日）' },
    notes: ['起算=裁定书送达次日；届满日为节假日顺延（民法典 204 条）', '可上诉裁定范围（不予受理/管辖异议/驳回起诉）须人工核对'],
  },
  {
    preset_id: 'D05', name: '答辩期（一审）', jc_slot: 'D05', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 15, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百二十八条', quote: '被告应当在收到之日起十五日内提出答辩状', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['境内被告 15 日；涉外无住所被告另有 30 日规则（不在本预设，列 UNKNOWN）', '上传日不替代送达日（锚点须为实际送达日）'],
  },
  {
    preset_id: 'D06', name: '管辖权异议（答辩期内）', jc_slot: 'D06', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 15, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百三十条', quote: '人民法院受理案件后，当事人对管辖权有异议的，应当在提交答辩状期间提出', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['非无条件独立 15 日：届满日=答辩期届满日（与 D05 同锚同口径）', '应诉管辖与级别/专属管辖限制另核'],
  },
  {
    preset_id: 'D08', name: '诉前保全后起诉/仲裁窗口', jc_slot: 'D08', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 30, direction: 'after', boundary_inclusive: true,
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百零四条第三款', quote: '申请人在人民法院采取保全措施后三十日内不依法提起诉讼或者申请仲裁的，人民法院应当解除保全', via: 'JC w2b-u55 _OFFICIAL（规则合同 boundaryInclusive=true：30 日届满含当日）' },
    notes: ['锚点=保全措施采取之日；本预设届满含当日（boundaryInclusive，JC 规则合同原样）', '措施采取时点与诉前保全裁定送达须人工核对'],
  },
  {
    preset_id: 'D09', name: '行政复议申请期', jc_slot: 'D09', status: 'RULE_MAPPED',
    period_type: 'natural_days', length: 60, direction: 'after',
    source: { statute: '中华人民共和国行政复议法（2024-01-01）', article: '第二十条第一款', quote: '可以自知道或者应当知道该行政行为之日起六十日内提出行政复议申请', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['法律规定申请期限超 60 日的除外条款不在本预设', '不可抗力/正当理由自障碍消除之日继续计算（中止）不在本预设，列 UNKNOWN'],
  },
  {
    preset_id: 'D10', name: '行政诉讼起诉期（直接起诉）', jc_slot: 'D10', status: 'RULE_MAPPED',
    period_type: 'months', length: 6, direction: 'after',
    source: { statute: '中华人民共和国行政诉讼法（2017-07-01）', article: '第四十六条第一款', quote: '公民、法人或者其他组织直接向人民法院提起诉讼的，应当自知道或者应当知道作出行政行为之日起六个月内提出', via: 'JC w2b-u55 _OFFICIAL' },
    notes: ['6 个月=对应日（月末夹取）', '复议后起诉 15 日（行诉法 45 条）不在本预设自动覆盖；不动产 20 年/其他 5 年最长保护期另核'],
  },
  {
    preset_id: 'D11', name: '申请再审期', jc_slot: 'D11', status: 'RULE_MAPPED',
    period_type: 'months', length: 6, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第二百一十六条', quote: '当事人申请再审，应当在判决、裁定发生法律效力后六个月内提出', via: 'JC w2b-u55 _OFFICIAL（2023 修正后条号 216）' },
    notes: ['锚点=判决裁定生效日（不以送达日自动替代）', '特定事由（民诉法 211 条第一/三/十二/十三项）自知悉日起算的分支不在本预设，列 UNKNOWN'],
  },
  {
    preset_id: 'D12', name: '劳动仲裁申请时效（一般）', jc_slot: 'D12', status: 'RULE_MAPPED',
    period_type: 'years', length: 1, direction: 'after',
    subject_param: 'wage_arrears_exception', // 可选参数：拖欠劳动报酬分叉
    source: { statute: '中华人民共和国劳动争议调解仲裁法（2008-05-01 施行至今未修正）', article: '第二十七条第一款/第四款', quote: '劳动争议申请仲裁的时效期间为一年。仲裁时效期间从当事人知道或者应当知道其权利被侵害之日起计算', via: 'JC w2b-u55 _OFFICIAL + 蒸馏件 cn-labor-arbitration-deadline（时效 1 年+拖欠报酬例外）' },
    notes: [
      '在职拖欠劳动报酬不受 1 年限制（27 条 4 款）：subject=wage_arrears_employment_ongoing → 具名输出「无普通截止候选」（零日期，非拒算）',
      '劳动关系终止的，应自终止之日起 1 年内提出（subject=wage_arrears_after_termination → 锚点=终止日）',
      '中止/中断不套民事统一规则（劳动时效另计），本预设不含中断重算',
    ],
  },
  {
    preset_id: 'D13', name: '申请执行时效', jc_slot: 'D13', status: 'RULE_MAPPED',
    period_type: 'years', length: 2, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第二百五十条', quote: '申请执行的期间为二年', via: 'JC w2b-u55 _OFFICIAL（起算三分支：规定履行期最后一日/分期最后一期届满日/未规定履行期的文书生效日）' },
    notes: ['三种起算类型须人工选锚点；中止中断适用诉讼时效规定（中断重算面本轮未实现，列 UNKNOWN）', '时效届满不等同权利消灭'],
  },
  // —— JC 3 PARTIAL 槽：维持具名拒（绝不编规则）——
  {
    preset_id: 'D01', name: '民事／行政判决上诉期（JC 槽，捆绑语义）', jc_slot: 'D01', status: 'PARTIAL',
    refusal: {
      code: 'DEADLINE_PRESET_PARTIAL',
      reason: 'JC 槽捆绑民事+行政判决上诉期；行政判决上诉专属规则未在 JC 注册表定位（W2b-U19 冻结），涉外无住所另有 30 日规则。',
      candidates: ['民事判决上诉 15 日可走补位预设 S-APPEAL-CIVIL-J（双源互证：民诉法 171 条第一款引文+蒸馏件）', '行政判决上诉期仍 UNKNOWN（蒸馏件 15 日候选自注未附法条出处，单源不采）'],
    },
  },
  {
    preset_id: 'D03', name: '刑事判决上诉／抗诉期（JC 槽，捆绑语义）', jc_slot: 'D03', status: 'PARTIAL',
    refusal: { code: 'DEADLINE_PRESET_PARTIAL', reason: '被害人请求抗诉 5 日（刑诉法 229 条）与被告人/检察机关分主体覆盖未独立核（W2b-U19 冻结）。', candidates: ['被告人上诉 10 日可走补位预设 S-APPEAL-CRI-J（刑诉法 230 条引文+蒸馏件 10 日）'] },
  },
  {
    preset_id: 'D04', name: '刑事裁定上诉／抗诉期（JC 槽，捆绑语义）', jc_slot: 'D04', status: 'PARTIAL',
    refusal: { code: 'DEADLINE_PRESET_PARTIAL', reason: '检察机关抗诉覆盖未独立核、在押被告人上诉期无顺延分支（W2b-U19 冻结）。', candidates: ['裁定上诉 5 日可走补位预设 S-APPEAL-CRI-R（刑诉法 230 条引文+蒸馏件 5 日）'] },
  },
  {
    preset_id: 'D07', name: '劳动仲裁裁决不服起诉期（JC 槽）', jc_slot: 'D07', status: 'UNKNOWN',
    refusal: { code: 'DEADLINE_PRESET_UNKNOWN', reason: 'JC 版本化注册表无专属劳动裁决起诉 rule（W2b-U19 冻结 UNKNOWN 维持）。', candidates: ['产品补位预设 S-LAB-SUE（15 日起诉，按主体分叉）与 S-LAB-REVOKE（用人单位终局裁决 30 日撤销）承载该期间；JC 解挂后以 JC 面同形替换'] },
  },
  {
    preset_id: 'D14', name: '自定义期间（JC 槽）', jc_slot: 'D14', status: 'CONTRACT_UNKNOWN',
    refusal: { code: 'DEADLINE_PRESET_CONTRACT_UNKNOWN', reason: '任意用户自定义 preset 的 JC 合同未定位（W2b-U19 冻结 CONTRACT_UNKNOWN）。', candidates: ['纯日期排期走「通用期间计算」面（owner=product，回执明确标注非法律期限认定）'] },
  },
  // —— 产品补位预设（S 前缀；蒸馏件+JC 官方引文双源，JC 解挂同形替换）——
  {
    preset_id: 'S-APPEAL-CIVIL-J', name: '民事一审判决上诉期（境内当事人）', jc_slot: 'D01', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 15, direction: 'after',
    source: { statute: '中华人民共和国民事诉讼法（2024-01-01）', article: '第一百七十一条第一款', quote: '当事人不服地方人民法院第一审判决的，有权在判决书送达之日起十五日内向上一级人民法院提起上诉', via: 'JC w2b-u55 _OFFICIAL 逐字引文 + 蒸馏件 cn-appeal-deadline（民事一审判决 15 天）双源互证' },
    notes: ['起算=送达次日；届满节假日顺延', '涉外无住所当事人上诉期为另一 30 日规则（不在本预设）；行政判决上诉期仍 UNKNOWN（蒸馏件单源未附条号不采）', '是否上诉属法律判断，工具只算期间'],
  },
  {
    preset_id: 'S-APPEAL-CRI-J', name: '刑事判决上诉期（被告人/当事人）', jc_slot: 'D03', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 10, direction: 'after', no_postpone: true,
    source: { statute: '中华人民共和国刑事诉讼法（2018-10-26）', article: '第二百三十条', quote: '不服判决的上诉和抗诉的期限为十日，不服裁定的上诉和抗诉的期限为五日，从接到判决书、裁定书的第二日起算', via: 'JC w2b-u55 _OFFICIAL 逐字引文 + 蒸馏件 cn-appeal-deadline（刑事判决 10 天）双源互证' },
    notes: ['接到判决书之第二日起算（条文明示次日起算）', '在押被告人上诉期无节假日顺延分支（inCustody）须人工核——本预设默认按通则顺延，no_postpone 参数可显式关闭顺延', '被害人请求抗诉 5 日（229 条）/检察机关抗诉分主体不在本预设，列 UNKNOWN'],
  },
  {
    preset_id: 'S-APPEAL-CRI-R', name: '刑事裁定上诉期（被告人/当事人）', jc_slot: 'D04', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 5, direction: 'after', no_postpone: true,
    source: { statute: '中华人民共和国刑事诉讼法（2018-10-26）', article: '第二百三十条', quote: '不服判决的上诉和抗诉的期限为十日，不服裁定的上诉和抗诉的期限为五日，从接到判决书、裁定书的第二日起算', via: 'JC w2b-u55 _OFFICIAL 逐字引文 + 蒸馏件 cn-appeal-deadline（刑事裁定 5 天）双源互证' },
    notes: ['接到裁定书之第二日起算', '检察机关抗诉覆盖未独立核，列 UNKNOWN；no_postpone 参数可显式关闭顺延'],
  },
  {
    preset_id: 'S-LAB-SUE', name: '劳动仲裁裁决不服起诉期（劳动者 15 日）', jc_slot: 'D07', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 15, direction: 'after',
    subject_param: 'labor_sue_subject', // labor（劳动者/非终局裁决双方）| employer_final（用人单位+终局裁决→改指 S-LAB-REVOKE）
    source: { statute: '中华人民共和国劳动法（2018 修正）第八十三条 / 劳动争议调解仲裁法第四十八条、第五十条', article: '劳动法 83 条（15 日起诉）+调解仲裁法 48 条（劳动者对终局裁决 15 日起诉）/50 条（其他裁决各方 15 日起诉）', quote: '当事人对本法第四十七条规定以外的其他劳动争议案件的仲裁裁决不服的，可以自收到仲裁裁决书之日起十五日内向人民法院提起诉讼（调解仲裁法 50 条，JC _OFFICIAL 逐字引文）', via: '蒸馏件 cn-labor-arbitration-deadline（15 日起诉期按主体分叉，SUPPORTED）+ JC w2b-u55 _OFFICIAL 官方时点引文' },
    notes: [
      '主体分叉：劳动者对终局裁决不服→15 日内起诉（48 条）；非终局裁决双方均可 15 日内起诉（50 条）',
      '用人单位对终局裁决不得起诉，仅可 30 日内向中院申请撤销（49 条）→ subject=employer_final 时本预设具名改指 S-LAB-REVOKE，拒出日期',
    ],
  },
  {
    preset_id: 'S-LAB-REVOKE', name: '用人单位申请撤销终局裁决期（30 日向中院）', jc_slot: 'D07', status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 30, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第四十九条', quote: '（用人单位有证据证明本法第四十七条规定的仲裁裁决有法定情形之一的）可以自收到仲裁裁决书之日起三十日内向劳动争议仲裁委员会所在地的中级人民法院申请撤销裁决', via: '蒸馏件 cn-labor-arbitration-deadline（用人单位终局裁决不得起诉仅 30 日撤销，SUPPORTED）；49 条引文系蒸馏件转述口径' },
    notes: ['仅用人单位可走此预设；49 条法定情形清单（六项）是否成立属法律判断，工具只算期间', '49 条引文为蒸馏件转述（非逐字），条号与转述口径已标明'],
  },
  // —— 劳动仲裁程序期间族（蒸馏件全套；三五八十=工作日口径）——
  {
    preset_id: 'S-LAB-ACCEPT', name: '仲裁受理决定期（5 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 5, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第二十九条', quote: '仲裁委员会收到仲裁申请之日起五日内，认为符合受理条件的，应当受理（办案规则 80 条口径：五日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（审查受理收到申请后 5 日内决定，29 条；口径=工作日）' },
    notes: ['五日按工作日计（办案规则 80 条：三日五日十日指工作日）', '29 条引文为转述口径，已标明'],
  },
  {
    preset_id: 'S-LAB-ANSWER', name: '仲裁答辩期（10 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 10, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第三十条', quote: '被申请人收到仲裁申请书副本后十日内向劳动争议仲裁委员会提交答辩书（办案规则 80 条口径：十日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（答辩期收到副本后 10 日，30 条；口径=工作日）' },
    notes: ['十日按工作日计；锚点=收到仲裁申请书副本送达日', '管辖权异议/反申请均须在答辩期满前提出（办案规则 10 条/36 条）→ 同锚出 S-LAB-JURIS/S-LAB-COUNTER 同日届满'],
  },
  {
    preset_id: 'S-LAB-JURIS', name: '仲裁管辖权异议（答辩期满前）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 10, direction: 'after', within: 'S-LAB-ANSWER',
    source: { statute: '劳动人事争议仲裁办案规则（2017 施行）', article: '第十条', quote: '管辖权异议应以书面形式在答辩期满前提出', via: '蒸馏件 cn-labor-arbitration-deadline（办案规则 10 条）' },
    notes: ['届满日=答辩期届满日（与 S-LAB-ANSWER 同锚同值）', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-COUNTER', name: '仲裁反申请（答辩期内，受理决定 5 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 10, direction: 'after', within: 'S-LAB-ANSWER',
    source: { statute: '劳动人事争议仲裁办案规则', article: '第三十六条', quote: '反申请在答辩期内提出、5 日内决定是否受理', via: '蒸馏件 cn-labor-arbitration-deadline（办案规则 36 条）' },
    notes: ['届满日=答辩期届满日；反申请受理决定另按 5 工作日（同 S-LAB-ACCEPT 口径）', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-HEAR-NOTICE', name: '开庭通知最迟送达日（开庭前 5 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 5, direction: 'before_until',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第三十五条', quote: '仲裁庭应当在开庭五日前，将开庭日期、地点书面通知双方当事人（办案规则 80 条口径：五日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（开庭通知应于开庭前 5 日送达双方，35 条）' },
    notes: ['本预设方向为回溯：锚点=开庭日，届满日=开庭日前第 5 个工作日（开庭日本身不计入）', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-POSTPONE', name: '延期开庭申请最迟日（开庭前 3 工作日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'work_days', length: 3, direction: 'before_until',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第三十五条第二款', quote: '当事人有正当理由的，可以在开庭三日前请求延期开庭（办案规则 80 条口径：三日=工作日）', via: '蒸馏件 cn-labor-arbitration-deadline（延期开庭申请应在开庭前 3 日提出，35 条 2 款；蒸馏件并纠正源文表格 38 条误写）' },
    notes: ['回溯：届满日=开庭日前第 3 个工作日', '引文为转述口径'],
  },
  {
    preset_id: 'S-LAB-TRIAL', name: '仲裁审理期限（受理后 45 自然日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 45, direction: 'after',
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第四十三条', quote: '仲裁庭裁决劳动争议案件，应当自劳动争议仲裁委员会受理仲裁申请之日起四十五日内结束（办案规则 80 条口径：四十五日=自然日）', via: '蒸馏件 cn-labor-arbitration-deadline（审限受理后 45 日、43 条；蒸馏件并纠正源文 45 条误写）' },
    notes: ['四十五日=自然日（口径表）', '案情复杂经批准可延长不超过 15 日（同条）→ 延长上限另出 S-LAB-TRIAL-EXT'],
  },
  {
    preset_id: 'S-LAB-TRIAL-EXT', name: '仲裁审限延长上限（+15 自然日）', jc_slot: null, status: 'RULE_MAPPED', supplement: true,
    period_type: 'natural_days', length: 15, direction: 'after', anchor_secondary: true,
    source: { statute: '中华人民共和国劳动争议调解仲裁法', article: '第四十三条', quote: '案情复杂需要延期的，经劳动争议仲裁委员会主任批准，可以延期并书面通知当事人，但是延长期限不得超过十五日', via: '蒸馏件 cn-labor-arbitration-deadline（43 条）' },
    notes: ['锚点=审限届满日（二级锚：请求须先算出 S-LAB-TRIAL 届满日作为本预设锚点）', '延长是"不得超过 15 日"的上限口径，非自动顺延'],
  },
];

const PRESET_BY_ID = new Map(PRESETS.map((p) => [p.preset_id, p]));

// ── 计算核心（deadline_service.mjs 逻辑转写）────────────────────
function workDaysShift(fromDate: string, n: number): { date: string; shift: ReturnType<typeof legalCalendar.shiftIfRestDay> } {
  // 工作日期间加法：fromDate 不计入，向后数 n 个工作日，返回第 n 个工作日。
  let cur = fromDate;
  let counted = 0;
  for (let i = 0; i < 4000; i += 1) {
    const dt = requireAnchor(cur);
    dt.setUTCDate(dt.getUTCDate() + 1);
    cur = fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    const r = legalCalendar.isRestDay(cur); // 缺年度包 → 具名错（fail-closed）
    if (!r.rest) {
      counted += 1;
      if (counted === n) return { date: cur, shift: legalCalendar.shiftIfRestDay(cur) };
    }
  }
  throw new DeadlineLawError('CALENDAR_DATA_BROKEN', '工作日加法越界（4000 步无结果，日历数据异常）');
}

function workDaysBackward(fromDate: string, n: number): { date: string; shift: ReturnType<typeof legalCalendar.shiftIfRestDay> } {
  // 回溯：fromDate（开庭日）不计入，向前找第 n 个工作日 = 最迟日。
  let cur = fromDate;
  let counted = 0;
  for (let i = 0; i < 4000; i += 1) {
    const dt = requireAnchor(cur);
    dt.setUTCDate(dt.getUTCDate() - 1);
    cur = fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    const r = legalCalendar.isRestDay(cur);
    if (!r.rest) {
      counted += 1;
      if (counted === n) return { date: cur, shift: legalCalendar.shiftIfRestDay(cur) };
    }
  }
  throw new DeadlineLawError('CALENDAR_DATA_BROKEN', '工作日回溯越界（4000 步无结果，日历数据异常）');
}

function evaluationRefOf(preset: DeadlinePreset, params: Partial<EvaluateParams>) {
  return {
    owner: DEADLINE_OWNER_TRANSITION,
    binding_version: DEADLINE_BINDING_VERSION,
    rule_id: preset.source?.article ?? null,
    period_type: preset.period_type ?? null,
    length: preset.length ?? null,
    subject: params?.subject ?? null,
    calendar: 'deadline-calendar-data.ts（逐年官方通知包，来源见 availability）',
    jc_slot: preset.jc_slot ?? null,
    jc_replacement_note: preset.supplement || preset.jc_slot
      ? '过渡档 owner=product；JC 解挂后换回 calc.deadline_preset_evaluate 直连（同形回执），本回执即插拔位'
      : null,
  };
}

// ── 起算事件字段化（业主 D 终决；第二层引擎输入 schema）──────────
/**
 * 起算事件输入 schema。event = 起算事件枚举，闭集以 zcode 引擎槽位体系为准
 * （JC 冻结槽 D01-D14 + S 前缀产品补位预设——即 presets() 返回的 preset_id
 * 全集；legal-harness 起算事件五类仅参考，不采为枚举）。日历版本化随引擎带
 * （CALENDAR_PACKS_VERSION）。JC 大改定型后换计算后端不换数据：本 schema
 * 与回执（jc-deadline-preset-binding/1）即换后端的兼容面。
 */
export interface StartEventInput {
  /** 起算事件枚举（= preset_id，闭集清单见 presets()；不在册 = 具名拒）。 */
  event: string;
  /** 起算锚点（送达/收到/知悉/生效日等，YYYY-MM-DD；锚点认定属法律判断须人工给定）。 */
  anchor_date: string;
  /** 主体分叉参数（仅 subject_param 预设消费：labor|either|employer_final / general|wage_arrears_*）。 */
  subject?: string;
  /** 在押被告人分支标记（S-APPEAL-CRI-* 提示面；工具不据此改规则，只入回执）。 */
  in_custody?: boolean;
  /** 显式关闭节假日顺延（确定性日期口径开关，非规则）。 */
  no_postpone?: boolean;
  /** 确定性时钟（YYYY-MM-DD；无时钟纪律：同输入同回执）。 */
  now: string;
}

export interface EvaluateParams extends Omit<StartEventInput, 'event'> {
  preset_id?: string;
}

export interface DeadlineEvaluation {
  preset_id: string;
  due_date: string | null;
  evaluationRef: Record<string, unknown>;
  frozen_status: string;
  refusal?: { code: string; reason: string; candidates?: string[] };
  no_ordinary_deadline?: { code: string; text: string };
  notes: string[];
}

/** 单预设评估（拒算不抛错：due_date=null + frozen_status + 具名 refusal 回执即拒算面）。 */
export function evaluatePreset(params: Partial<EvaluateParams>): DeadlineEvaluation {
  const now = String(params.now ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(now)) {
    throw new DeadlineLawError('NOW_REQUIRED', 'now 必填（YYYY-MM-DD，确定性口径：无时钟，同输入同回执）');
  }
  requireAnchor(now);
  const preset = PRESET_BY_ID.get(String(params.preset_id ?? ''));
  if (!preset) {
    throw new DeadlineLawError('DEADLINE_PRESET_NOT_FOUND', `未知预设：${params.preset_id}（闭集清单见 presets()；任意业务事件不在预设=具名拒）`);
  }
  if (preset.status !== 'RULE_MAPPED') {
    return {
      preset_id: preset.preset_id, due_date: null,
      evaluationRef: evaluationRefOf(preset, params),
      frozen_status: preset.status,
      refusal: preset.refusal,
      notes: [...(preset.notes ?? []), '冻结态具名拒：不硬造固定加天（fail-closed）'],
    };
  }
  if (!params.anchor_date) {
    throw new DeadlineLawError('ANCHOR_REQUIRED', `锚点缺失：${preset.preset_id} 需 anchor_date（${preset.source?.article ?? ''} 所指送达/收到/知悉日；锚点认定属法律判断须人工给定）`);
  }
  requireAnchor(params.anchor_date);

  // —— 主体分叉（#67 前置：具名拒算/无普通截止日的返回先于任何日历运行——
  // 原序先按锚点算虚构届满日再进顺延，在职欠薪分支被未核准年份的
  // HOLIDAY_YEAR_UNKNOWN 误拦；本修复不扩展未核准年份日历、不把未知日历当工作日）——
  const notes = [...(preset.notes ?? [])];
  let due: string;
  if (preset.subject_param === 'labor_sue_subject') {
    const subject = String(params.subject ?? 'labor');
    if (subject === 'employer_final') {
      return {
        preset_id: preset.preset_id, due_date: null,
        evaluationRef: evaluationRefOf(preset, params), frozen_status: 'RULE_MAPPED',
        refusal: { code: 'SUBJECT_REDIRECTED', reason: '用人单位对终局裁决不得起诉（调解仲裁法 49 条/蒸馏件）：请改用 S-LAB-REVOKE（30 日内向中院申请撤销）。本预设对 subject=employer_final 拒出日期。' },
        notes,
      };
    }
    if (subject !== 'labor' && subject !== 'either') {
      throw new DeadlineLawError('SUBJECT_INVALID', `非法 subject：${subject}（labor|either|employer_final）`);
    }
    notes.unshift(`subject=${subject}：15 日起诉（${subject === 'labor' ? '劳动者对终局裁决 48 条' : '非终局裁决双方 50 条'}口径，蒸馏件）`);
  }
  if (preset.subject_param === 'wage_arrears_exception') {
    const subject = String(params.subject ?? 'general');
    if (subject === 'wage_arrears_employment_ongoing') {
      return {
        preset_id: preset.preset_id, due_date: null,
        evaluationRef: evaluationRefOf(preset, params), frozen_status: 'RULE_MAPPED',
        no_ordinary_deadline: { code: 'NO_ORDINARY_DEADLINE', text: '劳动关系存续期间拖欠劳动报酬不受 1 年时效限制（调解仲裁法 27 条 4 款，蒸馏件）：无普通截止候选，具名输出零日期（JC 规则 v2 noDeadline 同口径）——劳动关系终止时应自终止之日起 1 年内提出。' },
        notes,
      };
    }
    if (subject === 'wage_arrears_after_termination') {
      notes.unshift('subject=wage_arrears_after_termination：锚点须为劳动关系终止日（27 条 4 款），1 年内提出');
    } else if (subject !== 'general') {
      throw new DeadlineLawError('SUBJECT_INVALID', `非法 subject：${subject}（general|wage_arrears_employment_ongoing|wage_arrears_after_termination）`);
    }
  }

  // —— 通用期间计算（起算日+期间类型→届满日+顺延）——
  if (preset.direction === 'before_until') {
    // 回溯型：锚点=开庭日，最迟日=锚点前第 N 个工作日（第 n 个工作日本身必非休日，无需再顺延）
    due = workDaysBackward(params.anchor_date, preset.length!).date;
  } else {
    // 向后型：起算=锚点次日（期间开始的时和日不计入）；锚点+N 即「第 N 日」届满
    const postponeAllowed = params.no_postpone !== true; // 显式 no_postpone=调用方开关（确定性日期口径，非规则）
    let base: string;
    if (preset.period_type === 'work_days') {
      base = workDaysShift(params.anchor_date, preset.length!).date; // 第 n 个工作日必非休日
      notes.push(`第 ${preset.length} 个工作日=${base}（工作日期间：休日不计入，三五八十口径）`);
    } else if (preset.period_type === 'natural_days') {
      base = legalCalendar.addDays(params.anchor_date, preset.length!); // 次日起算：届满=锚点+N
    } else if (preset.period_type === 'months' || preset.period_type === 'years') {
      const months = preset.period_type === 'years' ? preset.length! * 12 : preset.length!;
      base = legalCalendar.addMonths(params.anchor_date, months); // 对应日（月末夹取/闰日同口径）
    } else {
      throw new DeadlineLawError('PERIOD_TYPE_INVALID', `未知期间类型：${preset.period_type}`);
    }
    if (preset.boundary_inclusive) notes.push(`本预设届满含当日（boundaryInclusive=true，JC 规则合同原样）：第 ${preset.length} 日当日届满`);
    if (!postponeAllowed) {
      due = base;
      notes.push(`no_postpone=true：届满日按 ${base} 出（节假日不顺延），在押被告人分支须人工核对`);
    } else if (preset.period_type === 'work_days') {
      due = base;
    } else {
      const s = legalCalendar.shiftIfRestDay(base);
      if (s.shifted) notes.push(`届满日 ${base} 为休日，顺延至 ${s.date}（${s.trail.map((t) => `${t.date} ${t.reason}`).join('；')}）`);
      else notes.push(`届满日 ${base} 为工作日，无需顺延`);
      due = s.date;
    }
  }

  // 剩余天数（相对 now；确定性口径 now 必填）
  const dueDt = requireAnchor(due);
  const nowDt = requireAnchor(now);
  const remaining = Math.round((dueDt.getTime() - nowDt.getTime()) / 86400000);
  return {
    preset_id: preset.preset_id, due_date: due,
    evaluationRef: { ...evaluationRefOf(preset, params), source: preset.source, remaining_days_to_now: remaining, anchor_date: params.anchor_date, now },
    frozen_status: 'RULE_MAPPED',
    notes,
  };
}

export interface GenericPeriodResult {
  preset_id: null;
  kind: 'generic_period';
  due_date: string;
  evaluationRef: Record<string, unknown>;
  frozen_status: 'PRODUCT_GENERIC';
  notes: string[];
}

/** 通用期间计算（owner=product；非法律期限认定，回执明确标注）。 */
export function computeGenericPeriod(params: { anchor_date?: unknown; amount?: unknown; unit?: unknown; now?: unknown; no_postpone?: unknown }): GenericPeriodResult {
  const now = String(params.now ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(now)) throw new DeadlineLawError('NOW_REQUIRED', 'now 必填（YYYY-MM-DD）');
  const anchor = String(params.anchor_date ?? '');
  requireAnchor(anchor);
  const amount = Number(params.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) {
    throw new DeadlineLawError('PERIOD_LENGTH_INVALID', `期间长度非法：${params.amount}（正整数 ≤100000）`);
  }
  const unit = String(params.unit ?? 'day');
  const notes: string[] = [];
  let due: string;
  if (unit === 'day') {
    due = legalCalendar.addDays(anchor, amount);
  } else if (unit === 'work_day') {
    due = workDaysShift(anchor, amount).date;
  } else if (unit === 'month') {
    due = legalCalendar.addMonths(anchor, amount);
  } else if (unit === 'year') {
    due = legalCalendar.addMonths(anchor, amount * 12);
  } else {
    throw new DeadlineLawError('UNIT_INVALID', `非法 unit：${unit}（day|work_day|month|year）`);
  }
  if (params.no_postpone !== true) {
    const s = legalCalendar.shiftIfRestDay(due);
    if (s.shifted) notes.push(`届满日 ${due} 为休日，顺延至 ${s.date}（${s.trail.map((t) => `${t.date} ${t.reason}`).join('；')}）`);
    due = s.date;
  } else {
    notes.push('no_postpone=true：不顺延（届满日落休日如实保留）');
  }
  const remaining = Math.round((requireAnchor(due).getTime() - requireAnchor(now).getTime()) / 86400000);
  return {
    preset_id: null,
    kind: 'generic_period',
    due_date: due,
    evaluationRef: {
      owner: DEADLINE_OWNER_TRANSITION, binding_version: DEADLINE_BINDING_VERSION,
      note: '通用期间计算=纯日期排期（owner=product），非法律期限认定；正式法律期限必须由受控预设消费（D14 JC 合同 CONTRACT_UNKNOWN 原样）',
      unit, amount, anchor_date: anchor, now, remaining_days_to_now: remaining,
    },
    frozen_status: 'PRODUCT_GENERIC',
    notes,
  };
}

/** 预设清单（含冻结状态与拒算原因——UI 面直接透出）。 */
export function presets() {
  return {
    binding_version: DEADLINE_BINDING_VERSION,
    owner: DEADLINE_OWNER_TRANSITION,
    calendar_version: CALENDAR_PACKS_VERSION,
    total: PRESETS.length,
    presets: PRESETS.map((p) => ({
      preset_id: p.preset_id, name: p.name, jc_slot: p.jc_slot, status: p.status,
      supplement: !!p.supplement, period_type: p.period_type ?? null, length: p.length ?? null,
      subject_param: p.subject_param ?? null, direction: p.direction ?? null,
      source: p.source ?? null, notes: p.notes ?? [], refusal: p.refusal ?? null,
    })),
    unknown_list: PRESETS.filter((p) => p.status !== 'RULE_MAPPED').map((p) => ({
      preset_id: p.preset_id, name: p.name, status: p.status, reason: p.refusal?.reason ?? '',
    })),
    period_convention: {
      work_days: '三日/五日/十日=工作日（调解仲裁办案规则 80 条口径，经蒸馏件）',
      natural_days: '十五日/四十五日等=自然日',
      postpone: '期间届满最后一日为节假日的顺延至节假日后第一日（民法典 204 条通则）',
      start: '期间开始的时和日不计入，自次日起算',
    },
    start_event_schema: {
      note: '起算事件字段化（业主 D 终决）：event=起算事件枚举，闭集以 zcode 引擎槽位体系为准（JC 冻结槽 D01-D14 + S 前缀补位；legal-harness 五类仅参考）；日历版本化随引擎带；JC 切换换后端不换数据（回执同形即插拔位）',
      input: ['event (=preset_id 闭集)', 'anchor_date (YYYY-MM-DD)', 'subject?', 'in_custody?', 'no_postpone?', 'now (YYYY-MM-DD)'],
    },
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export function createDeadlineLawModule(): RuntimeModule {
  const module: RuntimeModule = {
    name: DEADLINE_LAW_MODULE_NAME,
    apply(ctx: ModuleContext) {
      // 引擎错误 → 路由面错误（预设未找到 404，其余 400）
      const guarded = <T>(fn: () => T): T => {
        try {
          return fn();
        } catch (e) {
          if (e instanceof DeadlineLawError) {
            throw new RuntimeApiError(e.code === 'DEADLINE_PRESET_NOT_FOUND' ? 'not_found' : 'validation_error', e.message, e.code === 'DEADLINE_PRESET_NOT_FOUND' ? 404 : 400, { engine_code: e.code });
          }
          throw e;
        }
      };
      // GET /presets —— 预设清单（起算事件枚举闭集 + 冻结状态 + 拒算原因 + schema 说明）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.deadline.law/presets',
        handler: () => presets(),
      });
      // GET /calendar —— 日历版本化面（年度包+来源注记+缺年政策）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.deadline.law/calendar',
        handler: (_req, match) => {
          const country = match.query.get('country') ?? 'CN';
          const region = match.query.get('region');
          if (match.query.getAll('country').length > 1 || match.query.getAll('region').length > 1 ||
              country !== 'CN' || region !== null) return { available: false, reason: 'REGION_PACK_UNKNOWN', country, region };
          const values = match.query.getAll('year');
          if (!values.length) return legalCalendar.availability();
          if (values.length !== 1 || !/^\d{4}$/.test(values[0]!)) throw new RuntimeApiError('validation_error', 'year must be a single YYYY value', 400);
          return guarded(() => legalCalendar.year(Number(values[0])));
        },
      });
      // POST /evaluate —— 起算事件字段化评估（第二层引擎入口；回执同形即 JC 换后端插拔位）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.deadline.law/evaluate',
        handler: (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          // event 为必填起算事件枚举（字段化 schema 首键）；内部以 preset_id 消费
          if (typeof b.event !== 'string' || !b.event.trim()) {
            throw new RuntimeApiError('validation_error', 'evaluate needs event (起算事件枚举=preset_id 闭集，见 GET /presets)', 400);
          }
          return guarded(() => evaluatePreset({
            ...(b.now !== undefined ? { now: b.now as string } : {}),
            preset_id: b.event as string,
            ...(b.anchor_date !== undefined ? { anchor_date: b.anchor_date as string } : {}),
            ...(b.subject !== undefined ? { subject: b.subject as string } : {}),
            ...(b.no_postpone !== undefined ? { no_postpone: b.no_postpone as boolean } : {}),
            ...(b.in_custody !== undefined ? { in_custody: b.in_custody as boolean } : {}),
          }));
        },
      });
      // POST /period —— 通用期间计算（generic；回执具名非法律期限认定）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.deadline.law/period',
        handler: (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          return guarded(() => computeGenericPeriod(b));
        },
      });
    },
  };
  return module;
}

/** 宿主装配（http-server / 探针共用）。失败即抛。 */
export function mountDeadlineLawModule(router: Router): { host: ModuleHost } {
  const services = new ServiceRegistry();
  const host = new ModuleHost({ services, router });
  host.register(createDeadlineLawModule());
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `deadline law module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host };
}
