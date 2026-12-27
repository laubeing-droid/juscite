/**
 * M09 法律期限规则引擎：确定性、零依赖、无时钟（now 必填入参）。
 * 路由 I-1 前缀 /v1/juscite.deadline.law/。
 */
import { RuntimeApiError } from '../contract/types.js';
import type { ModuleHost } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { HOLIDAY_YEAR_PACKS } from './deadline-calendar-data.js';
import { DEADLINE_PRESETS, FROZEN_STATUSES, type DeadlinePreset, type PeriodType } from './deadline-law-presets.js';
import { ISO_DATE_RE, mountRouteTable, mountSingleModule } from '../shared/runtime-utils.js';

export { FROZEN_STATUSES, type DeadlinePreset, type PeriodType };
export const DEADLINE_LAW_MODULE_NAME = 'juscite.deadline.law';
export const DEADLINE_BINDING_VERSION = 'jc-deadline-preset-binding/1';
export const DEADLINE_OWNER_TRANSITION = 'product';
export const CALENDAR_PACKS_VERSION = 'legal_calendar/2026-12-04';
export const HOLIDAY_UNKNOWN_CODE = 'HOLIDAY_YEAR_UNKNOWN';

export class DeadlineLawError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

type YearPackIndex = { holidays: Set<string>; holidayName: Map<string, string>; adjustedWorkdays: Map<string, string>; source: { notice: string; url: string; published_on: string; note: string; fetched_on: string } };
const packIndex = new Map<number, YearPackIndex>();

const fmtDate = (y: number, m: number, d: number): string => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

function parseDateStr(s: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const dt = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return dt.getUTCFullYear() === +m[1]! && dt.getUTCMonth() === +m[2]! - 1 && dt.getUTCDate() === +m[3]! ? dt : null;
}

for (const pack of HOLIDAY_YEAR_PACKS) {
  if (!Array.isArray(pack.holidays) || !Array.isArray(pack.adjusted_workdays) || !pack.source_notice) {
    throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${pack.year} 年节假日数据结构缺字段（year/holidays/adjusted_workdays/source_notice）`);
  }
  const holidays = new Set<string>(), holidayName = new Map<string, string>(), adjustedWorkdays = new Map<string, string>();
  for (const h of pack.holidays) for (const d of h.dates ?? []) {
    if (!parseDateStr(d)) throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${pack.year} 年包非法日期 ${d}`);
    holidays.add(d); holidayName.set(d, h.name ?? '');
  }
  for (const w of pack.adjusted_workdays) {
    if (!parseDateStr(w.date)) throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${pack.year} 年包非法调休日期 ${w.date}`);
    adjustedWorkdays.set(w.date, w.for ?? '');
  }
  packIndex.set(pack.year, { holidays, holidayName, adjustedWorkdays, source: { notice: pack.source_notice, url: pack.source_url ?? '', published_on: pack.published_on ?? '', note: pack.note ?? '', fetched_on: pack.fetched_on ?? '' } });
}

function loadYearPack(year: number): YearPackIndex {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 1970 || y > 2999) throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${HOLIDAY_UNKNOWN_CODE}:非法年份 ${year}`);
  const pack = packIndex.get(y);
  if (!pack) throw new DeadlineLawError(HOLIDAY_UNKNOWN_CODE, `${HOLIDAY_UNKNOWN_CODE}:${y} 年无节假日数据包（随包供给 ${[...packIndex.keys()].sort().join('/')}）`);
  return pack;
}

function requireDate(s: unknown, msg?: string): Date {
  const dt = parseDateStr(s);
  if (!dt) throw new DeadlineLawError('DATE_INVALID', msg ?? `非法日期串：${s}（应为 YYYY-MM-DD 且为真实日历日）`);
  return dt;
}
const requireAnchor = (s: unknown): Date => requireDate(s, `锚点日期非法：${s}（YYYY-MM-DD）`);

export const legalCalendar = {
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
    return {
      calendar_version: CALENDAR_PACKS_VERSION, year, available: true, source: { ...pack.source },
      holidays: [...pack.holidays].sort().map((date) => ({ date, name: pack.holidayName.get(date) ?? '' })),
      makeup: [...pack.adjustedWorkdays].sort(([a], [b]) => a.localeCompare(b)).map(([date, name]) => ({ date, name })),
    };
  },
  isRestDay(dateStr: string): { rest: boolean; reason: string } {
    const dt = requireDate(dateStr), p = loadYearPack(dt.getUTCFullYear());
    if (p.adjustedWorkdays.has(dateStr)) return { rest: false, reason: '调休上班日' };
    if (p.holidays.has(dateStr)) return { rest: true, reason: `法定节假日（${p.holidayName.get(dateStr) ?? ''}）` };
    const dow = dt.getUTCDay();
    return dow === 0 || dow === 6 ? { rest: true, reason: '周末' } : { rest: false, reason: '工作日' };
  },
  shiftIfRestDay(dateStr: string): { date: string; shifted: boolean; trail: { date: string; reason: string }[] } {
    requireDate(dateStr);
    let cur = dateStr;
    const trail: { date: string; reason: string }[] = [];
    for (let i = 0; i < 60; i++) {
      const r = this.isRestDay(cur);
      if (!r.rest) return { date: cur, shifted: trail.length > 0, trail };
      trail.push({ date: cur, reason: r.reason });
      const dt = parseDateStr(cur)!;
      dt.setUTCDate(dt.getUTCDate() + 1);
      cur = fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    throw new DeadlineLawError('CALENDAR_DATA_BROKEN', `届满日顺延异常：${dateStr} 起 60 日内无工作日（日历数据异常，拒算）`);
  },
  addDays(dateStr: string, n: number): string {
    const dt = requireDate(dateStr);
    dt.setUTCDate(dt.getUTCDate() + Number(n));
    return fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  },
  addMonths(dateStr: string, n: number): string {
    const dt = requireDate(dateStr), tm = dt.getUTCMonth() + Number(n);
    const y = dt.getUTCFullYear() + Math.floor(tm / 12), m = ((tm % 12) + 12) % 12;
    return fmtDate(y, m + 1, Math.min(dt.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
  },
};

const PRESET_BY_ID = new Map(DEADLINE_PRESETS.map((p) => [p.preset_id, p]));

function shiftWorkDays(fromDate: string, n: number, step: 1 | -1): { date: string; shift: ReturnType<typeof legalCalendar.shiftIfRestDay> } {
  let cur = fromDate, counted = 0;
  for (let i = 0; i < 4000; i++) {
    const dt = requireAnchor(cur);
    dt.setUTCDate(dt.getUTCDate() + step);
    cur = fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    if (!legalCalendar.isRestDay(cur).rest && ++counted === n) return { date: cur, shift: legalCalendar.shiftIfRestDay(cur) };
  }
  throw new DeadlineLawError('CALENDAR_DATA_BROKEN', `工作日${step > 0 ? '加法' : '回溯'}越界（4000 步无结果，日历数据异常）`);
}

function evaluationRefOf(preset: DeadlinePreset, params: Partial<EvaluateParams>) {
  return {
    owner: DEADLINE_OWNER_TRANSITION, binding_version: DEADLINE_BINDING_VERSION,
    rule_id: preset.source?.article ?? null, period_type: preset.period_type ?? null,
    length: preset.length ?? null, subject: params?.subject ?? null,
    calendar: 'deadline-calendar-data.ts（逐年官方通知包，来源见 availability）',
    jc_slot: preset.jc_slot ?? null,
    jc_replacement_note: preset.supplement || preset.jc_slot ? '过渡档 owner=product；JC 解挂后换回 calc.deadline_preset_evaluate 直连（同形回执），本回执即插拔位' : null,
  };
}

export interface StartEventInput {
  event: string; anchor_date: string; subject?: string; in_custody?: boolean; no_postpone?: boolean; now: string;
}
export interface EvaluateParams extends Omit<StartEventInput, 'event'> { preset_id?: string }
export interface DeadlineEvaluation {
  preset_id: string; due_date: string | null; evaluationRef: Record<string, unknown>; frozen_status: string;
  refusal?: { code: string; reason: string; candidates?: string[] };
  no_ordinary_deadline?: { code: string; text: string };
  notes: string[];
}

function evaluateSubjectBranch(preset: DeadlinePreset, params: Partial<EvaluateParams>, notes: string[]): DeadlineEvaluation | null {
  if (preset.subject_param === 'labor_sue_subject') {
    const subject = String(params.subject ?? 'labor');
    if (subject === 'employer_final') {
      return {
        preset_id: preset.preset_id, due_date: null, evaluationRef: evaluationRefOf(preset, params), frozen_status: 'RULE_MAPPED',
        refusal: { code: 'SUBJECT_REDIRECTED', reason: '用人单位对终局裁决不得起诉（调解仲裁法 49 条/蒸馏件）：请改用 S-LAB-REVOKE（30 日内向中院申请撤销）。本预设对 subject=employer_final 拒出日期。' },
        notes,
      };
    }
    if (subject !== 'labor' && subject !== 'either') throw new DeadlineLawError('SUBJECT_INVALID', `非法 subject：${subject}（labor|either|employer_final）`);
    notes.unshift(`subject=${subject}：15 日起诉（${subject === 'labor' ? '劳动者对终局裁决 48 条' : '非终局裁决双方 50 条'}口径，蒸馏件）`);
  }
  if (preset.subject_param === 'wage_arrears_exception') {
    const subject = String(params.subject ?? 'general');
    if (subject === 'wage_arrears_employment_ongoing') {
      return {
        preset_id: preset.preset_id, due_date: null, evaluationRef: evaluationRefOf(preset, params), frozen_status: 'RULE_MAPPED',
        no_ordinary_deadline: { code: 'NO_ORDINARY_DEADLINE', text: '劳动关系存续期间拖欠劳动报酬不受 1 年时效限制（调解仲裁法 27 条 4 款，蒸馏件）：无普通截止候选，具名输出零日期（JC 规则 v2 noDeadline 同口径）——劳动关系终止时应自终止之日起 1 年内提出。' },
        notes,
      };
    }
    if (subject === 'wage_arrears_after_termination') notes.unshift('subject=wage_arrears_after_termination：锚点须为劳动关系终止日（27 条 4 款），1 年内提出');
    else if (subject !== 'general') throw new DeadlineLawError('SUBJECT_INVALID', `非法 subject：${subject}（general|wage_arrears_employment_ongoing|wage_arrears_after_termination）`);
  }
  return null;
}

function computePresetDueDate(preset: DeadlinePreset, anchorDate: string, noPostpone: boolean, notes: string[]): string {
  if (preset.direction === 'before_until') return shiftWorkDays(anchorDate, preset.length!, -1).date;
  let base: string;
  if (preset.period_type === 'work_days') {
    base = shiftWorkDays(anchorDate, preset.length!, 1).date;
    notes.push(`第 ${preset.length} 个工作日=${base}（工作日期间：休日不计入，三五八十口径）`);
  } else if (preset.period_type === 'natural_days') {
    base = legalCalendar.addDays(anchorDate, preset.length!);
  } else if (preset.period_type === 'months' || preset.period_type === 'years') {
    base = legalCalendar.addMonths(anchorDate, preset.period_type === 'years' ? preset.length! * 12 : preset.length!);
  } else {
    throw new DeadlineLawError('PERIOD_TYPE_INVALID', `未知期间类型：${preset.period_type}`);
  }
  if (preset.boundary_inclusive) notes.push(`本预设届满含当日（boundaryInclusive=true，JC 规则合同原样）：第 ${preset.length} 日当日届满`);
  if (noPostpone) { notes.push(`no_postpone=true：届满日按 ${base} 出（节假日不顺延），在押被告人分支须人工核对`); return base; }
  if (preset.period_type === 'work_days') return base;
  const s = legalCalendar.shiftIfRestDay(base);
  notes.push(s.shifted ? `届满日 ${base} 为休日，顺延至 ${s.date}（${s.trail.map((t) => `${t.date} ${t.reason}`).join('；')}）` : `届满日 ${base} 为工作日，无需顺延`);
  return s.date;
}

export function evaluatePreset(params: Partial<EvaluateParams>): DeadlineEvaluation {
  const now = String(params.now ?? '').trim();
  if (!ISO_DATE_RE.test(now)) throw new DeadlineLawError('NOW_REQUIRED', 'now 必填（YYYY-MM-DD，确定性口径：无时钟，同输入同回执）');
  requireAnchor(now);
  const preset = PRESET_BY_ID.get(String(params.preset_id ?? ''));
  if (!preset) throw new DeadlineLawError('DEADLINE_PRESET_NOT_FOUND', `未知预设：${params.preset_id}（闭集清单见 presets()；任意业务事件不在预设=具名拒）`);
  if (preset.status !== 'RULE_MAPPED') {
    return { preset_id: preset.preset_id, due_date: null, evaluationRef: evaluationRefOf(preset, params), frozen_status: preset.status, refusal: preset.refusal, notes: [...(preset.notes ?? []), '冻结态具名拒：不硬造固定加天（fail-closed）'] };
  }
  if (!params.anchor_date) throw new DeadlineLawError('ANCHOR_REQUIRED', `锚点缺失：${preset.preset_id} 需 anchor_date（${preset.source?.article ?? ''} 所指送达/收到/知悉日；锚点认定属法律判断须人工给定）`);
  requireAnchor(params.anchor_date);
  const notes = [...(preset.notes ?? [])];
  const early = evaluateSubjectBranch(preset, params, notes);
  if (early) return early;
  const due = computePresetDueDate(preset, params.anchor_date, params.no_postpone === true, notes);
  const remaining = Math.round((requireAnchor(due).getTime() - requireAnchor(now).getTime()) / 86400000);
  return {
    preset_id: preset.preset_id, due_date: due,
    evaluationRef: { ...evaluationRefOf(preset, params), source: preset.source, remaining_days_to_now: remaining, anchor_date: params.anchor_date, now },
    frozen_status: 'RULE_MAPPED', notes,
  };
}

export interface GenericPeriodResult {
  preset_id: null; kind: 'generic_period'; due_date: string;
  evaluationRef: Record<string, unknown>; frozen_status: 'PRODUCT_GENERIC'; notes: string[];
}

export function computeGenericPeriod(params: { anchor_date?: unknown; amount?: unknown; unit?: unknown; now?: unknown; no_postpone?: unknown }): GenericPeriodResult {
  const now = String(params.now ?? '').trim();
  if (!ISO_DATE_RE.test(now)) throw new DeadlineLawError('NOW_REQUIRED', 'now 必填（YYYY-MM-DD）');
  const anchor = String(params.anchor_date ?? '');
  requireAnchor(anchor);
  const amount = Number(params.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 100000) throw new DeadlineLawError('PERIOD_LENGTH_INVALID', `期间长度非法：${params.amount}（正整数 ≤100000）`);
  const unit = String(params.unit ?? 'day'), notes: string[] = [];
  let due = unit === 'day' ? legalCalendar.addDays(anchor, amount)
    : unit === 'work_day' ? shiftWorkDays(anchor, amount, 1).date
    : unit === 'month' ? legalCalendar.addMonths(anchor, amount)
    : unit === 'year' ? legalCalendar.addMonths(anchor, amount * 12) : '';
  if (!due) throw new DeadlineLawError('UNIT_INVALID', `非法 unit：${unit}（day|work_day|month|year）`);
  if (params.no_postpone !== true) {
    const s = legalCalendar.shiftIfRestDay(due);
    if (s.shifted) notes.push(`届满日 ${due} 为休日，顺延至 ${s.date}（${s.trail.map((t) => `${t.date} ${t.reason}`).join('；')}）`);
    due = s.date;
  } else notes.push('no_postpone=true：不顺延（届满日落休日如实保留）');
  const remaining = Math.round((requireAnchor(due).getTime() - requireAnchor(now).getTime()) / 86400000);
  return {
    preset_id: null, kind: 'generic_period', due_date: due, frozen_status: 'PRODUCT_GENERIC', notes,
    evaluationRef: { owner: DEADLINE_OWNER_TRANSITION, binding_version: DEADLINE_BINDING_VERSION, note: '通用期间计算=纯日期排期（owner=product），非法律期限认定；正式法律期限必须由受控预设消费（D14 JC 合同 CONTRACT_UNKNOWN 原样）', unit, amount, anchor_date: anchor, now, remaining_days_to_now: remaining },
  };
}

export function presets() {
  return {
    binding_version: DEADLINE_BINDING_VERSION, owner: DEADLINE_OWNER_TRANSITION, calendar_version: CALENDAR_PACKS_VERSION,
    total: DEADLINE_PRESETS.length,
    presets: DEADLINE_PRESETS.map((p) => ({ preset_id: p.preset_id, name: p.name, jc_slot: p.jc_slot, status: p.status, supplement: !!p.supplement, period_type: p.period_type ?? null, length: p.length ?? null, subject_param: p.subject_param ?? null, direction: p.direction ?? null, source: p.source ?? null, notes: p.notes ?? [], refusal: p.refusal ?? null })),
    unknown_list: DEADLINE_PRESETS.filter((p) => p.status !== 'RULE_MAPPED').map((p) => ({ preset_id: p.preset_id, name: p.name, status: p.status, reason: p.refusal?.reason ?? '' })),
    period_convention: { work_days: '三日/五日/十日=工作日（调解仲裁办案规则 80 条口径，经蒸馏件）', natural_days: '十五日/四十五日等=自然日', postpone: '期间届满最后一日为节假日的顺延至节假日后第一日（民法典 204 条通则）', start: '期间开始的时和日不计入，自次日起算' },
    start_event_schema: { note: '起算事件字段化（业主 D 终决）：event=起算事件枚举，闭集以 zcode 引擎槽位体系为准（JC 冻结槽 D01-D14 + S 前缀补位；legal-harness 五类仅参考）；日历版本化随引擎带；JC 切换换后端不换数据（回执同形即插拔位）', input: ['event (=preset_id 闭集)', 'anchor_date (YYYY-MM-DD)', 'subject?', 'in_custody?', 'no_postpone?', 'now (YYYY-MM-DD)'] },
  };
}

function guardedDeadline<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof DeadlineLawError) {
      throw new RuntimeApiError(e.code === 'DEADLINE_PRESET_NOT_FOUND' ? 'not_found' : 'validation_error', e.message, e.code === 'DEADLINE_PRESET_NOT_FOUND' ? 404 : 400, { engine_code: e.code });
    }
    throw e;
  }
}

export function createDeadlineLawModule(): RuntimeModule {
  const p = '/v1/juscite.deadline.law';
  return {
    name: DEADLINE_LAW_MODULE_NAME,
    apply(ctx: ModuleContext) {
      mountRouteTable(ctx, [
        ['GET', `${p}/presets`, () => presets()],
        ['GET', `${p}/calendar`, (_req, match) => {
          const country = match.query.get('country') ?? 'CN', region = match.query.get('region');
          if (match.query.getAll('country').length > 1 || match.query.getAll('region').length > 1 || country !== 'CN' || region !== null) return { available: false, reason: 'REGION_PACK_UNKNOWN', country, region };
          const values = match.query.getAll('year');
          if (!values.length) return legalCalendar.availability();
          if (values.length !== 1 || !/^\d{4}$/.test(values[0]!)) throw new RuntimeApiError('validation_error', 'year must be a single YYYY value', 400);
          return guardedDeadline(() => legalCalendar.year(Number(values[0])));
        }],
        ['POST', `${p}/evaluate`, (_req, _m, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          if (typeof b.event !== 'string' || !b.event.trim()) throw new RuntimeApiError('validation_error', 'evaluate needs event (起算事件枚举=preset_id 闭集，见 GET /presets)', 400);
          return guardedDeadline(() => evaluatePreset({
            ...(b.now !== undefined ? { now: b.now as string } : {}), preset_id: b.event as string,
            ...(b.anchor_date !== undefined ? { anchor_date: b.anchor_date as string } : {}),
            ...(b.subject !== undefined ? { subject: b.subject as string } : {}),
            ...(b.no_postpone !== undefined ? { no_postpone: b.no_postpone as boolean } : {}),
            ...(b.in_custody !== undefined ? { in_custody: b.in_custody as boolean } : {}),
          }));
        }],
        ['POST', `${p}/period`, (_req, _m, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (!b || typeof b !== 'object') throw new RuntimeApiError('validation_error', 'body must be an object', 400);
          return guardedDeadline(() => computeGenericPeriod(b));
        }],
      ]);
    },
  };
}

export function mountDeadlineLawModule(router: Router): { host: ModuleHost } {
  return { host: mountSingleModule(router, createDeadlineLawModule(), 'deadline law') };
}
