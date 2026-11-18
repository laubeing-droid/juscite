/**
 * C3 续批 · M09 日程（port-plan-modular-20261117.md §5.3 M09 + §5.7「借」档；
 * U-16 判定落地，2026-11-18 本机实测锚点）。
 *
 * 借/新写判定依据（返回值同样具名携带）：
 *   - legal-cn-cases工作区/legal-cn-cases/lcr/fees.py（fee_benchmark/quantile）
 *     = 观测费用分位基准，**无期间/期限计算**；
 *   - lcr/money.py（calculate: interest/tier_fee/allocate/compare_recorded）
 *     = 金额算术（利息半开段、阶梯费、分摊），**无期间/期限计算**。
 *   → U-16 的「能否支撑期间计算」答案为**否**：两文件的公开签名只覆盖费用/
 *     金额域，M09 的日程/期间面**新写**，仅**借口径**：money.py 的半开区间段
 *     （[start_inclusive, end_exclusive)）+「负段/重叠段拒绝」（money.py:24-25）
 *     用作事件时段与提醒窗口的校验口径；金额算法一律不接（数据对象身份不同）。
 *   → 新写部分零法律裁量：GET /deadline 只做日历算术，返回值 basis 字段具名
 *     「generic calendar arithmetic; legal_applicability_verified:false」
 *     （money.py 同款诚实标注），不冒充法律结论。
 *
 * 数据面（§5.4.2 第三层）：<dataDir>/modules/juscite.schedule.board.db 两表：
 *   schedule_event（主档）+ reminder_dispatch（提醒去重账，持久化）。
 * 已知缺陷修正（v2 §5.3 M09 记录：opencode 版 reminders.js 仅内存 Set，重启
 * 重复提醒）：去重账落库 → 重启后同窗口不重复派发（探针具名断言）。
 *
 * 提醒与壳的分工：本模块只做「到期判定 + 派发记账」，notification 载荷形状
 * 对齐 host.notification capability 消费面；是否真发通知由壳侧按
 * capabilities['host.notification'] available 与裁决（executor:'host'）决定。
 * Config.reminder.mode 缺省 'off'（无投递通道时不默认开定时器——fail-closed，
 * 偏离契约 §1.3 示例的 default 'interval'，erratum candidate）；'interval'
 * 模式起 runtime 定时器扫描到期事件并记账（替代 opencode 版主进程
 * setInterval(60s) 写死，reminders.js:39-43）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.schedule.board/。
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const SCHEDULE_MODULE_NAME = 'juscite.schedule.board';

export interface ScheduleEventRow {
  id: string;
  title: string;
  start: string;
  end: string | null;
  remindLeadMinutes: number;
  createdAt: number;
  updatedAt: number;
}

interface EventDbRow {
  id: string;
  title: string;
  start: string;
  end: string | null;
  remind_lead_minutes: number;
  created_at: number;
  updated_at: number;
}

export interface ReminderConfigShape {
  mode: 'interval' | 'off';
  intervalSeconds: number;
  leadMinutes: number;
  windowSeconds: number;
}

export const REMINDER_DEFAULTS: ReminderConfigShape = {
  mode: 'off',
  intervalSeconds: 60,
  leadMinutes: 30,
  windowSeconds: 60,
};

/** 提醒判定载荷（host.notification capability 消费面形状）。 */
export interface ReminderDecision {
  due: boolean;
  dispatched: boolean;
  reason: 'in_window' | 'before_window' | 'after_window' | 'already_dispatched';
  window: { from: string; to: string };
  notification?: { title: string; body: string; eventId: string; remindAt: string };
}

// ---------------------------------------------------------------------------
// 数据面（模块自有 DB 的唯一写者；不写 store.db）
// ---------------------------------------------------------------------------

export class ScheduleStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schedule_event (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        start TEXT NOT NULL,
        end TEXT,
        remind_lead_minutes INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reminder_dispatch (
        event_id TEXT NOT NULL,
        window_key TEXT NOT NULL,
        dispatched_at INTEGER NOT NULL,
        PRIMARY KEY (event_id, window_key)
      );
    `);
  }

  create(input: { title: string; start: string; end?: string; remindLeadMinutes?: number }): ScheduleEventRow {
    // 借 money.py 半开段口径：end < start 即负段，拒绝（不猜、不换向）
    if (input.end !== undefined && input.end < input.start) {
      throw new RuntimeApiError('validation_error', `event end ${input.end} < start ${input.start} (half-open segment convention; negative segment rejected)`, 400);
    }
    const now = Date.now();
    const id = `evt_${randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO schedule_event (id, title, start, end, remind_lead_minutes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.title, input.start, input.end ?? null, input.remindLeadMinutes ?? REMINDER_DEFAULTS.leadMinutes, now, now);
    return this.get(id)!;
  }

  get(id: string): ScheduleEventRow | undefined {
    const r = this.db.prepare('SELECT * FROM schedule_event WHERE id = ?').get(id) as EventDbRow | undefined;
    return r ? rowToEvent(r) : undefined;
  }

  list(opts: { limit?: number } = {}): ScheduleEventRow[] {
    const limit = clampLimit(opts.limit);
    const rows = this.db
      .prepare('SELECT * FROM schedule_event ORDER BY start ASC, id LIMIT ?')
      .all(limit) as EventDbRow[];
    return rows.map(rowToEvent);
  }

  update(id: string, patch: { title?: string; start?: string; end?: string | null; remindLeadMinutes?: number }): ScheduleEventRow | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    const next = {
      title: patch.title ?? cur.title,
      start: patch.start ?? cur.start,
      end: patch.end === undefined ? cur.end : patch.end,
      remindLeadMinutes: patch.remindLeadMinutes ?? cur.remindLeadMinutes,
    };
    if (next.end !== null && next.end < next.start) {
      throw new RuntimeApiError('validation_error', `event end ${next.end} < start ${next.start} (half-open segment convention; negative segment rejected)`, 400);
    }
    this.db
      .prepare('UPDATE schedule_event SET title = ?, start = ?, end = ?, remind_lead_minutes = ?, updated_at = ? WHERE id = ?')
      .run(next.title, next.start, next.end, next.remindLeadMinutes, Date.now(), id);
    return this.get(id);
  }

  remove(id: string): boolean {
    const r = this.db.prepare('DELETE FROM schedule_event WHERE id = ?').run(id);
    return r.changes > 0;
  }

  /** 提醒去重账（持久化——opencode 版内存 Set 缺陷的修正落点）。 */
  hasDispatched(eventId: string, windowKey: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM reminder_dispatch WHERE event_id = ? AND window_key = ?').get(eventId, windowKey);
  }

  recordDispatch(eventId: string, windowKey: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO reminder_dispatch (event_id, window_key, dispatched_at) VALUES (?, ?, ?)')
      .run(eventId, windowKey, Date.now());
  }

  dispatchCount(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM reminder_dispatch').get() as { n: number }).n);
  }

  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM schedule_event').get() as { n: number }).n);
  }

  close(): void {
    this.db.close();
  }
}

function clampLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 200;
  return Math.min(Math.floor(n), 1000);
}

function rowToEvent(r: EventDbRow): ScheduleEventRow {
  return {
    id: r.id,
    title: r.title,
    start: r.start,
    end: r.end,
    remindLeadMinutes: r.remind_lead_minutes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// 提醒状态机（纯函数；窗口 [start - lead, start + windowSeconds]，v2 §5.3 口径）
// ---------------------------------------------------------------------------

/** windowKey 锚定事件 start（同事件同窗口只提醒一次；改期 = 新窗口可再提醒）。 */
export function reminderWindowOf(ev: ScheduleEventRow, cfg: ReminderConfigShape): { fromMs: number; toMs: number; key: string } {
  const startMs = Date.parse(ev.start);
  const fromMs = startMs - ev.remindLeadMinutes * 60_000;
  const toMs = startMs + cfg.windowSeconds * 1000;
  return { fromMs, toMs, key: ev.start };
}

export function evaluateReminder(ev: ScheduleEventRow, nowMs: number, cfg: ReminderConfigShape, alreadyDispatched: boolean): ReminderDecision {
  const { fromMs, toMs } = reminderWindowOf(ev, cfg);
  const decision: ReminderDecision = {
    due: false,
    dispatched: alreadyDispatched,
    reason: alreadyDispatched ? 'already_dispatched' : nowMs < fromMs ? 'before_window' : nowMs > toMs ? 'after_window' : 'in_window',
    window: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() },
  };
  if (!alreadyDispatched && nowMs >= fromMs && nowMs <= toMs) {
    decision.due = true;
    decision.dispatched = true;
    decision.notification = {
      title: ev.title,
      body: `日程临近：${ev.title}（${ev.start}）`,
      eventId: ev.id,
      remindAt: new Date(nowMs).toISOString(),
    };
  }
  return decision;
}

// ---------------------------------------------------------------------------
// 期间算术（新写；零法律裁量，返回值具名判定依据）
// ---------------------------------------------------------------------------

export interface DeadlineResult {
  start: string;
  deadline: string;
  days: number;
  basis: {
    method: string;
    legalApplicabilityVerified: false;
    namedBasis: string;
  };
}

/** 日历算术：start + days 天（ISO 日期）。不做「起算日不算入」等法律裁量，
 * 返回值 basis 具名标注适用性未核验（U-16 判定：legal-cn-cases 无期间计算面）。 */
export function computeDeadline(start: string, days: number): DeadlineResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    throw new RuntimeApiError('validation_error', 'start must be an ISO date (YYYY-MM-DD)', 400);
  }
  if (!Number.isInteger(days) || days < 0 || days > 36500) {
    throw new RuntimeApiError('validation_error', 'days must be an integer in [0, 36500]', 400);
  }
  const base = new Date(`${start}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) {
    throw new RuntimeApiError('validation_error', `start is not a valid calendar date: ${start}`, 400);
  }
  const deadline = new Date(base.getTime() + days * 86_400_000);
  return {
    start,
    deadline: deadline.toISOString().slice(0, 10),
    days,
    basis: {
      method: 'generic calendar arithmetic (UTC day addition)',
      legalApplicabilityVerified: false,
      namedBasis: '新写（U-16：legal-cn-cases lcr/fees.py=费用分位、lcr/money.py=金额算术，均无期间/期限计算面）；时段校验借 money.py 半开段口径',
    },
  };
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface ScheduleModuleHandle {
  module: RuntimeModule;
  store: ScheduleStore;
  /** dispose 后置空；探针自证定时器生命周期。 */
  timer(): NodeJS.Timeout | undefined;
}

/** 工厂：deps.dbPath = 模块自有 DB。 */
export function createScheduleBoardModule(deps: { dbPath: string }): ScheduleModuleHandle {
  const store = new ScheduleStore(deps.dbPath);
  let timer: NodeJS.Timeout | undefined;

  const module: RuntimeModule<{ reminder?: Partial<ReminderConfigShape> }> = {
    name: SCHEDULE_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        reminder: {
          type: 'object',
          description: '提醒调度：mode 改变是否起 runtime 定时器（off=仅手动 remind 面）；intervalSeconds 改变扫描周期；leadMinutes/windowSeconds 改变提醒窗口 [start-lead, start+window]',
          properties: {
            mode: { enum: ['interval', 'off'], default: REMINDER_DEFAULTS.mode },
            intervalSeconds: { type: 'number', minimum: 30, maximum: 3600, default: REMINDER_DEFAULTS.intervalSeconds },
            leadMinutes: { type: 'number', minimum: 0, maximum: 1440, default: REMINDER_DEFAULTS.leadMinutes },
            windowSeconds: { type: 'number', minimum: 0, maximum: 600, default: REMINDER_DEFAULTS.windowSeconds },
          },
        },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: { reminder?: Partial<ReminderConfigShape> }): void {
      const cfg: ReminderConfigShape = {
        mode: (config.reminder?.mode as ReminderConfigShape['mode']) ?? REMINDER_DEFAULTS.mode,
        intervalSeconds: config.reminder?.intervalSeconds ?? REMINDER_DEFAULTS.intervalSeconds,
        leadMinutes: config.reminder?.leadMinutes ?? REMINDER_DEFAULTS.leadMinutes,
        windowSeconds: config.reminder?.windowSeconds ?? REMINDER_DEFAULTS.windowSeconds,
      };

      const decide = (ev: ScheduleEventRow, nowMs: number): ReminderDecision =>
        evaluateReminder(ev, nowMs, cfg, store.hasDispatched(ev.id, reminderWindowOf(ev, cfg).key));

      ctx.capabilities.register({
        id: 'juscite.schedule.board.calendar',
        title: 'Schedule (calendar & reminders)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      // POST /events —— 建日程（外边界防御：title/start 必填）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.schedule.board/events',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
            throw new RuntimeApiError('validation_error', 'event needs a non-empty string title', 400);
          }
          if (typeof b.start !== 'string' || Number.isNaN(Date.parse(b.start))) {
            throw new RuntimeApiError('validation_error', 'event start must be an ISO datetime string', 400);
          }
          if (b.end !== undefined && b.end !== null && (typeof b.end !== 'string' || Number.isNaN(Date.parse(b.end)))) {
            throw new RuntimeApiError('validation_error', 'event end must be an ISO datetime string', 400);
          }
          if (b.remindLeadMinutes !== undefined && (typeof b.remindLeadMinutes !== 'number' || !Number.isFinite(b.remindLeadMinutes) || b.remindLeadMinutes < 0 || b.remindLeadMinutes > 1440)) {
            throw new RuntimeApiError('validation_error', 'event remindLeadMinutes must be a number in [0, 1440]', 400);
          }
          return store.create({
            title: b.title,
            start: b.start,
            ...(typeof b.end === 'string' ? { end: b.end } : {}),
            ...(typeof b.remindLeadMinutes === 'number' ? { remindLeadMinutes: b.remindLeadMinutes } : {}),
          });
        },
      });
      // GET /events?limit= —— 按 start 升序列表
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.schedule.board/events',
        handler: (_req, match) => {
          const events = store.list({
            ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}),
          });
          return { events, count: events.length };
        },
      });
      // PATCH /events/:id —— 改期/改题（负段拒绝，借 money.py 口径）
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.schedule.board/events/:id',
        handler: (_req, match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object') {
            throw new RuntimeApiError('validation_error', 'patch body must be an object', 400);
          }
          if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) {
            throw new RuntimeApiError('validation_error', 'event title must be a non-empty string', 400);
          }
          if (b.start !== undefined && (typeof b.start !== 'string' || Number.isNaN(Date.parse(b.start)))) {
            throw new RuntimeApiError('validation_error', 'event start must be an ISO datetime string', 400);
          }
          if (b.remindLeadMinutes !== undefined && (typeof b.remindLeadMinutes !== 'number' || !Number.isFinite(b.remindLeadMinutes) || b.remindLeadMinutes < 0 || b.remindLeadMinutes > 1440)) {
            throw new RuntimeApiError('validation_error', 'event remindLeadMinutes must be a number in [0, 1440]', 400);
          }
          const updated = store.update(match.params.id ?? '', {
            ...(typeof b.title === 'string' ? { title: b.title } : {}),
            ...(typeof b.start === 'string' ? { start: b.start } : {}),
            ...(b.end === null || typeof b.end === 'string' ? { end: b.end as string | null } : {}),
            ...(typeof b.remindLeadMinutes === 'number' ? { remindLeadMinutes: b.remindLeadMinutes } : {}),
          });
          if (!updated) throw new RuntimeApiError('not_found', `schedule event not found: ${match.params.id}`, 404);
          return updated;
        },
      });
      // DELETE /events/:id
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.schedule.board/events/:id',
        handler: (_req, match) => {
          if (!store.remove(match.params.id ?? '')) {
            throw new RuntimeApiError('not_found', `schedule event not found: ${match.params.id}`, 404);
          }
          return { deleted: match.params.id };
        },
      });
      // POST /events/:id/remind —— 到期判定 + 派发记账（去重账持久化）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.schedule.board/events/:id/remind',
        handler: (_req, match) => {
          const ev = store.get(match.params.id ?? '');
          if (!ev) throw new RuntimeApiError('not_found', `schedule event not found: ${match.params.id}`, 404);
          const decision = decide(ev, Date.now());
          if (decision.due) store.recordDispatch(ev.id, reminderWindowOf(ev, cfg).key);
          return decision;
        },
      });
      // GET /deadline —— 期间算术（新写；返回值具名判定依据）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.schedule.board/deadline',
        handler: (_req, match) => {
          const start = match.query.get('start') ?? '';
          const daysRaw = Number(match.query.get('days'));
          return computeDeadline(start, daysRaw);
        },
      });

      // interval 模式：runtime 定时器扫描到期事件并记账（替代壳内 setInterval 写死）。
      // 只做判定+记账，不假装投递——通知投递由壳按 host.notification capability 决定。
      if (cfg.mode === 'interval') {
        timer = setInterval(() => {
          const now = Date.now();
          for (const ev of store.list({ limit: 1000 })) {
            const decision = decide(ev, now);
            if (decision.due) store.recordDispatch(ev.id, reminderWindowOf(ev, cfg).key);
          }
        }, cfg.intervalSeconds * 1000);
        timer.unref();
      }
    },
  };

  return { module: module as RuntimeModule, store, timer: () => timer };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C3 首批四模块之后调用（I-1 追加）。失败即抛。 */
export function mountScheduleBoardModule(
  router: Router,
  deps: { dbPath: string; config?: Record<string, unknown> },
): { host: ModuleHost; store: ScheduleStore; timer(): NodeJS.Timeout | undefined } {
  const services = new ServiceRegistry();
  const handle = createScheduleBoardModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  // startSync 的 configs 按模块 id 键控（registry.ts: configs?.[id]）
  const report = host.startSync(deps.config ? { [SCHEDULE_MODULE_NAME]: deps.config } : {});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `schedule board module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store, timer: handle.timer };
}
