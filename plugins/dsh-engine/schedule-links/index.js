/**
 * Juscite schedule links — Host half (phase E2).
 *
 * Links Juscite cases to the native DSH **automation tasks** (the Host
 * `schedule` service: durable timed instructions, not calendar events):
 *
 *   case_schedule_links  one row per 案件 ↔ 自动化任务 关联
 *                        (UNIQUE case_id+schedule_id, idempotent insert)
 *
 * The native schedule service is read through `ctx.schedule.list()`; the shape
 * verified in the engine source (`packages/schedule/schedule/src`) is:
 *
 *   await ctx.schedule.list({ active?, limit?, offset? })
 *     → { items: ScheduleCatalogEntry[], shown, total, limit, offset }
 *   ScheduleCatalogEntry: { id, title, prompt, scheduledAt,
 *                           status: 'active' | 'paused' | 'ended', ... }
 *
 * This plugin maps entries to `{ id, title, summary, status }` where `summary`
 * is the task prompt trimmed to 200 characters. Cases are linked by id only;
 * the cases store belongs to `@juscite/dsh-cases` and is not opened here.
 *
 * When the schedule service is unavailable (disabled or disposed), the task
 * list returns `[]` plus a readable Chinese `error` instead of failing; a link
 * with an unknown task needs an explicit `title` and is stored as a manual link.
 *
 * Storage is `node:sqlite` under `$DSH_HOME/data/juscite-schedule/links.db`
 * (`config.dbPath` or `JUSCITE_SCHEDULE_LINKS_DB` overrides it).
 *
 * HTTP API (same-origin, mounted on the DSH web server):
 *
 *   GET  /api/juscite-schedule-links/state?caseId=…   → { ok, caseId, links, stats }
 *   GET  /api/juscite-schedule-links/tasks?active=…   → { ok, tasks, total, active, error }
 *   POST /api/juscite-schedule-links/link             → { ok, link, created }
 *   POST /api/juscite-schedule-links/unlink           → { ok, id }
 *
 * P08-W01 用户级定时 LLM 任务（SCHEDULE-JOBS-SQL-01）：同库新增
 * scheduled_jobs/scheduled_job_runs 两表，调度器见 scheduled-jobs.js；具名路由
 * /scheduled-jobs/list|get|create|update|pause|delete|run|cancel-run|session/admit
 * 九条与 scheduled_job_* 五个模型工具同服务（写操作 on-request）。
 *
 * 日程待办域搬迁（2026-11-25）：runtime 过渡件 juscite.schedule.board（M09
 * 日程事件/提醒状态机/期间算术）随主-5 小木作搬迁并入本包——board.js 新件
 * 6 条 G2 exact 路由（/events 双面 + /events/update + /events/delete +
 * /events/remind + /deadline；响应 JSON 逐字段保持 runtime 版），存储零数据
 * 迁移（node:sqlite 直读直写 runtime 既有 <JUSCITE_DATA_DIR>/modules/
 * juscite.schedule.board.db）。既有 links/reminders 面（本件）零触碰=器官禁令。
 *
 * @module @juscite/dsh-schedule-links
 */

import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountBoardFace, REMINDER_CATEGORIES } from './board.js'
import { createScheduledJobsService, prepareFromText } from './scheduled-jobs.js'
// P13-W175（K0377）：派生庭期人工覆盖 CAS 面（迁移/覆盖/恢复/来源键现算）。
import { ensureHearingOverrideColumns, setHearingOverride, clearHearingOverride, hearingRowSourceKey } from './calendar.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-schedule-links'

/** P07-W52（A0432）办案日程六类闭集（施工单口径，表写死在本文件顶部；键=闭集、值为展示名）。
 * 来源语义：agentor-ref runtime/app/resources/runtime/_internal/tools/case_schedule_tool.py
 * （add=查重后只落 proposed、deadline 必带 source_ref、external 用 waiting_on/waiting_since）；
 * 本仓六类按施工单主审口径取名（动议/证据/期限跟踪/等待外部/会访/其他办案事项），Python 外壳不搬。 */
const CASE_SCHEDULE_KINDS = Object.freeze({
  motion: '动议',
  evidence: '证据',
  deadline: '期限跟踪',
  external: '等待外部',
  meeting: '会访',
  other: '其他办案事项',
})

/** P07-W52 三 due_type 闭集：有到期时点 / 等谁回复 / 从某日起等。 */
const CASE_SCHEDULE_DUE_TYPES = Object.freeze(['due_at', 'waiting_on', 'waiting_since'])

/** 候选/生效两态：材料提取的候选先 proposed，律师确认（/reminders/confirm）才生效。 */
const REMINDER_STATES = Object.freeze(['proposed', 'confirmed'])

/** The tool registry and the authenticated API channel.
 *
 * 批7-08 池内适配（本包唯一偏差，逐字节口径见 PROVENANCE.md）：上游第三键
 * `'schedule'`（DSH 原生自动化任务服务）不在本仓宿主词典
 * `DSH_SERVICE_KEY_MAP` 十键闭集内（runtime/src/host/dsh/context.ts），挂载期
 * inject 白名单校验具名拒 bridge_unsupported_service（wire/ctx-factory.ts）→
 * 摘除声明。包内 `resolveSchedule()`（下方 apply 内）为防御式解析，两路
 * try/catch 照常吃掉 face 具名抛错 → null → 走本包自带降级路径（README
 * 「schedule service 不可用时 tasks:[] + 中文 error 不抛不崩；手工关联必带
 * title」）。快照语义经模块面 `createScheduleLinksService(db, resolveSchedule)`
 * 第二参注入合成 schedule service 全覆盖验收（probe-b7-08）；挂载面按宿主
 * 真实形态（降级面）验收。 */
export const inject = ['tools', 'connection', 'keychain', 'modelText']

const LINK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: 'Stable link id, prefixed `link-`.' },
    case_id: { type: 'string', required: true, description: '案件 id.' },
    schedule_id: { type: 'string', required: true, description: '原生自动化任务 id.' },
    title: { type: 'string', required: true, description: '任务标题（关联时快照）. ' },
    summary: { type: 'string', required: true, description: '任务摘要（prompt 截断）; manual 关联时为空.' },
    status: { type: 'string', required: true, description: '关联时任务状态 active/paused/ended; 手工关联为 manual.' },
    created_at: { type: 'string', required: true, description: 'ISO timestamp.' },
  },
}

const SCHEDULE_TASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '原生自动化任务 id.' },
    title: { type: 'string', required: true, description: '任务标题.' },
    summary: { type: 'string', required: true, description: '任务摘要（prompt 截断）.' },
    status: { type: 'string', required: true, description: '任务状态 active/paused/ended.' },
  },
}

const REMINDER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '提醒 id，`reminder-` 前缀.' },
    case_id: { type: 'string', required: true, description: '案件 id.' },
    title: { type: 'string', required: true, description: '提醒标题.' },
    due_at: { type: 'string', required: true, description: '到期时间（YYYY-MM-DD HH:mm 推荐）; 可空.' },
    remind_minutes: { type: 'integer', required: true, description: '提前多少分钟提醒; 0 = 未设置.' },
    note: { type: 'string', required: true, description: '备注.' },
    done: { type: 'boolean', required: true, description: '是否已完成.' },
    legacy_id: { type: 'string', required: true, description: '旧库 schedule_event id; 新建为空.' },
    created_at: { type: 'string', required: true, description: 'ISO 时间戳.' },
    meta: {
      type: 'object',
      required: true,
      additionalProperties: false,
      description: '办案日程六类元数据（P07-W52）.',
      properties: {
        kind: { type: 'string', required: true, description: '六类之一：motion/evidence/deadline/external/meeting/other.' },
        due_type: { type: 'string', required: true, description: 'due_at/waiting_on/waiting_since 三值之一.' },
        source_ref: { type: 'string', required: true, description: '真实文书/版本/段落或会话依据; 确认生效必填.' },
        waiting_on: { type: 'string', required: true, description: '等谁（external 等待类）.' },
        waiting_since: { type: 'string', required: true, description: '从哪天起等（external 等待类）.' },
        state: { type: 'string', required: true, description: 'proposed=候选待确认 / confirmed=已生效.' },
      },
    },
    revision: { type: 'integer', required: true, description: '乐观锁版本号；每次成功写恰 +1.' },
    origin_key: { type: 'string', required: true, description: '同源幂等锚（材料 docId+类型+锚点哈希）; 无锚为空.' },
    meta_error: { type: 'string', required: false, description: 'case_meta_json 解析失败时的具名说明; 正常为空.' },
  },
}

const SCHEDULED_JOB_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '任务 id，`job_` 前缀.' },
    title: { type: 'string', required: true, description: '任务标题.' },
    enabled: { type: 'boolean', required: true, description: '是否启用.' },
    next_run_at: { type: 'string', required: true, description: '下次运行时间（ISO）；manual/at 消费后为空.' },
    last_status: { type: 'string', required: true, description: '最近一轮状态.' },
    last_message: { type: 'string', required: true, description: '最近一轮摘要或错误.' },
    revision: { type: 'integer', required: true, description: '乐观锁版本号.' },
    schedule: { type: 'object', required: true, description: 'manual/at/interval/daily/cron 节奏对象.' },
  },
}

const SCHEDULED_RUN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: { type: 'string', required: true, description: '运行记录 id，`run_` 前缀.' },
    job_id: { type: 'string', required: true, description: '所属任务 id.' },
    status: { type: 'string', required: true, description: 'queued/running/cancelling/completed/failed/cancelled.' },
    thread_id: { type: 'string', required: true, description: '真实会话 id; 未投递为空.' },
    turn_id: { type: 'string', required: true, description: '真实回合 id; 未投递为空.' },
    result_summary: { type: 'string', required: true, description: '真实结果摘要（最后一条助手文本截断）.' },
    error_message: { type: 'string', required: true, description: '真实错误信息.' },
    started_at: { type: 'string', required: true, description: '开始时间.' },
    finished_at: { type: 'string', required: true, description: '结束时间; 在途为空.' },
  },
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

function nowIso() {
  return new Date().toISOString()
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** camel job → snake（工具输出面，与 schema 对齐）。 */
function toSnakeJob(job) {
  return {
    id: job.id,
    title: job.title,
    enabled: job.enabled,
    next_run_at: job.nextRunAt ?? '',
    last_status: job.lastStatus,
    last_message: job.lastMessage ?? '',
    revision: job.revision,
    schedule: job.schedule,
  }
}

/** camel run → snake（工具输出面）。 */
function toSnakeRun(run) {
  return {
    id: run.id,
    job_id: run.jobId,
    status: run.status,
    thread_id: run.threadId ?? '',
    turn_id: run.turnId ?? '',
    result_summary: run.resultSummary ?? '',
    error_message: run.errorMessage ?? '',
    started_at: run.startedAt,
    finished_at: run.finishedAt ?? '',
  }
}

/** Build an Error carrying the HTTP status the route wrapper should answer with. */
function scheduleLinksError(message, status = 400) {
  const error = new Error(message)
  error.scheduleLinksStatus = status
  return error
}

/** Flatten one native task prompt into a bounded one-line summary. */
function summarize(value, max = 200) {
  const text = str(value).replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Normalise the `active` filter (1/0, true/false, "1"/"0"/"true"/"false"). */
function normalizeActive(value) {
  if (value === undefined || value === null || value === '') return undefined
  if (value === true || value === 1 || value === '1' || value === 'true') return true
  if (value === false || value === 0 || value === '0' || value === 'false') return false
  throw scheduleLinksError('active 只能是 true / false（或 1 / 0）', 400)
}

/** P07-W52 日期 round-trip 校验（本仓现写法，notifications.js notificationDate 同口径）：
 * 日期部分必须是真实日历日期（2026-02-30 这类串具名拒绝）；原串原样保存，保时分/时区
 * 不被改写。空串合法 = 未定日（external 等待类无 due_at 不编截止日）。 */
function reminderDateValue(value, label) {
  const text = str(value)
  if (text === '') return ''
  const day = /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : ''
  const parsed = day === '' ? new Date(text) : new Date(`${day}T00:00:00Z`)
  if (!Number.isFinite(parsed.getTime()) || (day !== '' && parsed.toISOString().slice(0, 10) !== day)) {
    throw scheduleLinksError(`${label} 不是真实日历日期，已拒绝：${text}`, 400)
  }
  return text
}

/** Resolve the links database path (config > env > DSH home). */
function resolveDbPath(config) {
  if (typeof config?.dbPath === 'string' && config.dbPath.trim() !== '') return config.dbPath
  if (typeof process.env.JUSCITE_SCHEDULE_LINKS_DB === 'string'
    && process.env.JUSCITE_SCHEDULE_LINKS_DB !== '') {
    return process.env.JUSCITE_SCHEDULE_LINKS_DB
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-schedule', 'links.db')
}

/**
 * Open (or create) the schedule-link database and its schema.
 * @param {string} dbPath - path to `links.db`.
 * @returns {DatabaseSync} the open writable database handle.
 */
export function openScheduleLinksDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_schedule_links (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      schedule_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE (case_id, schedule_id)
    );
    CREATE INDEX IF NOT EXISTS idx_case_schedule_links_case
      ON case_schedule_links(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_schedule_links_schedule
      ON case_schedule_links(schedule_id);

    CREATE TABLE IF NOT EXISTS case_reminders (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      title TEXT NOT NULL,
      due_at TEXT NOT NULL DEFAULT '',
      remind_minutes INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      done INTEGER NOT NULL DEFAULT 0,
      legacy_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      case_meta_json TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 0,
      origin_key TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_case_reminders_case
      ON case_reminders(case_id, done);
    CREATE INDEX IF NOT EXISTS idx_case_reminders_due
      ON case_reminders(due_at);

    CREATE TABLE IF NOT EXISTS scheduled_jobs(
 id TEXT PRIMARY KEY,title TEXT NOT NULL,prompt TEXT NOT NULL,workspace_root TEXT NOT NULL,
 model_id TEXT NOT NULL,mode TEXT NOT NULL DEFAULT 'chat',schedule_json TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,revision INTEGER NOT NULL DEFAULT 1,next_run_at TEXT,
 last_status TEXT NOT NULL DEFAULT 'idle',last_message TEXT NOT NULL DEFAULT '',
 last_thread_id TEXT,last_turn_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT);
CREATE INDEX IF NOT EXISTS scheduled_jobs_due ON scheduled_jobs(enabled,deleted_at,next_run_at);
CREATE TABLE IF NOT EXISTS scheduled_job_runs(
 id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES scheduled_jobs(id),occurrence_key TEXT NOT NULL,
 trigger_kind TEXT NOT NULL,scheduled_at TEXT,job_revision INTEGER NOT NULL,config_json TEXT NOT NULL,
 status TEXT NOT NULL,thread_id TEXT,turn_id TEXT,client_request_id TEXT NOT NULL,
 started_at TEXT NOT NULL,finished_at TEXT,result_summary TEXT NOT NULL DEFAULT '',error_code TEXT,error_message TEXT,
 UNIQUE(job_id,occurrence_key));
CREATE INDEX IF NOT EXISTS scheduled_job_runs_status ON scheduled_job_runs(status,job_id);
  `)
  // P07-W52（A0432）旧库迁移：case_reminders 补 case_meta_json/revision/origin_key
  // 三列（新库 CREATE TABLE 已含，旧库走 ALTER）；旧行 case_meta_json='' 读取时按既有
  // confirmed 提醒处理。origin_key 只对有稳定来源锚点的自动重复调用有值，partial
  // 唯一索引保证同源重试/并发只得一件。
  const reminderColumns = db.prepare('PRAGMA table_info(case_reminders)').all().map((row) => String(row.name))
  if (!reminderColumns.includes('case_meta_json')) {
    db.exec("ALTER TABLE case_reminders ADD COLUMN case_meta_json TEXT NOT NULL DEFAULT ''")
  }
  if (!reminderColumns.includes('revision')) {
    db.exec('ALTER TABLE case_reminders ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
  }
  if (!reminderColumns.includes('origin_key')) {
    db.exec('ALTER TABLE case_reminders ADD COLUMN origin_key TEXT')
  }
  // P08-W02（K0180/K0121/K0040）旧库迁移：case_reminders 补 category/origin_json/
  // meta_json/revision 四列（照 board.js PRAGMA table_info＋ALTER TABLE 模式；已存在
  // 的列跳过——revision P07-W52 已建 DEFAULT 0，守卫下无操作）。category 八类闭集
  // 缺省「其他」=旧行回显其他；origin_json={materialId,revision,span} 只作来源元数据
  // 保存；meta_json 留列位（显式时区等提醒级元数据，接调度写手时启用）。
  if (!reminderColumns.includes('category')) {
    db.exec("ALTER TABLE case_reminders ADD COLUMN category TEXT NOT NULL DEFAULT '其他'")
  }
  if (!reminderColumns.includes('origin_json')) {
    db.exec('ALTER TABLE case_reminders ADD COLUMN origin_json TEXT')
  }
  if (!reminderColumns.includes('meta_json')) {
    db.exec('ALTER TABLE case_reminders ADD COLUMN meta_json TEXT')
  }
  if (!reminderColumns.includes('revision')) {
    db.exec('ALTER TABLE case_reminders ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_case_reminders_origin
    ON case_reminders(origin_key) WHERE origin_key IS NOT NULL`)
  // P13-W175（K0465）案件管理面：同库（links.db）一案一条管理 meta——联系人/
  // 承办/自定义日期/法律日规则版本随行存（meta_json 透传，revision 乐观锁）。
  // origin=行来源标记；UNIQUE(case_id,origin) 与 case_id 主键并存=同案同来源唯一。
  db.exec(`CREATE TABLE IF NOT EXISTS case_schedule_meta(
    case_id TEXT PRIMARY KEY,
    meta_json TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0,
    origin TEXT,
    UNIQUE(case_id,origin)
  );`)
  return db
}

/**
 * Build the schedule-link service over one open database.
 * @param {DatabaseSync} db - database handle from {@link openScheduleLinksDatabase}.
 * @param {() => (object | null)} [resolveSchedule] - returns the native
 *   `ctx.schedule` service when available, else null.
 */
export function createScheduleLinksService(db, resolveSchedule = () => null) {
  const linkSelect = `
    SELECT id, case_id, schedule_id, title, summary, status, created_at
      FROM case_schedule_links
  `
  const toLink = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    schedule_id: row.schedule_id,
    title: row.title ?? '',
    summary: row.summary ?? '',
    status: row.status ?? '',
    created_at: row.created_at,
  }
  const getLinkRow = (id) => toLink(db.prepare(`${linkSelect} WHERE id = ?`).get(str(id)))
  const findLink = (caseId, scheduleId) => toLink(
    db.prepare(`${linkSelect} WHERE case_id = ? AND schedule_id = ?`).get(caseId, scheduleId),
  )

  const reminderSelect = `
    SELECT id, case_id, title, due_at, remind_minutes, note, done, legacy_id, created_at,
           case_meta_json, revision, origin_key, category, origin_json, meta_json
      FROM case_reminders
  `
  /** P07-W52（A0432）：case_meta_json → 六类元数据（kind/due_type/source_ref/
   * waiting_on/waiting_since/state）。空串=旧行，按既有 confirmed 提醒读取；
   * 解析失败按空对象（state 回落 confirmed）并带 meta_error，不抛不崩。 */
  const parseReminderMeta = (raw) => {
    const empty = { kind: '', due_type: '', source_ref: '', waiting_on: '', waiting_since: '', state: 'confirmed' }
    if (typeof raw !== 'string' || raw.trim() === '') return { meta: empty, metaError: '' }
    try {
      const value = JSON.parse(raw)
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return { meta: empty, metaError: 'case_meta_json 不是 JSON 对象' }
      }
      return {
        meta: {
          kind: str(value.kind),
          due_type: str(value.due_type),
          source_ref: str(value.source_ref),
          waiting_on: str(value.waiting_on),
          waiting_since: str(value.waiting_since),
          state: value.state === 'proposed' ? 'proposed' : 'confirmed',
        },
        metaError: '',
      }
    } catch {
      return { meta: empty, metaError: 'case_meta_json 解析失败' }
    }
  }
  /** P08-W02（K0180）：origin_json/meta_json → JSON 对象（坏 JSON/空回 null 不抛；
   * 只作回显元数据，不作执行依据）。 */
  const parseReminderJsonColumn = (raw) => {
    if (typeof raw !== 'string' || raw.trim() === '') return null
    try {
      const value = JSON.parse(raw)
      return value === null || typeof value !== 'object' || Array.isArray(value) ? null : value
    } catch { return null }
  }
  const toReminder = (row) => row === undefined ? undefined : (() => {
    const { meta, metaError } = parseReminderMeta(row.case_meta_json)
    return {
      id: row.id,
      case_id: row.case_id,
      title: row.title ?? '',
      due_at: row.due_at ?? '',
      remind_minutes: Number(row.remind_minutes ?? 0),
      note: row.note ?? '',
      done: Number(row.done ?? 0) === 1,
      legacy_id: row.legacy_id ?? '',
      created_at: row.created_at,
      meta,
      revision: Number(row.revision ?? 0),
      origin_key: row.origin_key ?? '',
      // P08-W02（K0180）：category 旧行回显「其他」（列 DEFAULT），origin/reminder_meta
      // 为来源/详情元数据回显。
      category: row.category ?? '其他',
      origin: parseReminderJsonColumn(row.origin_json),
      reminder_meta: parseReminderJsonColumn(row.meta_json),
      ...(metaError === '' ? {} : { meta_error: metaError }),
    }
  })()
  const getReminderRow = (id) => toReminder(db.prepare(`${reminderSelect} WHERE id = ?`).get(str(id)))

  return {
    /**
     * Read the native automation tasks through `ctx.schedule.list()` and map
     * them to `{ id, title, summary, status }`. Never throws for an unavailable
     * or failing schedule service: returns `[]` plus a Chinese `error`.
     * @param {{ active?: boolean | number | string, limit?: number }} [input]
     * @returns {Promise<{ tasks: Array<object>, total: number, active: boolean | null,
     *   error: string }>}
     */
    async listScheduleTasks(input = {}) {
      const active = normalizeActive(input?.active)
      const limit = Math.min(Math.max(Number(input?.limit) || 50, 1), 500)
      const schedule = resolveSchedule()
      if (schedule === null) {
        return {
          tasks: [],
          total: 0,
          active: active ?? null,
          error: '日程服务（ctx.schedule）不可用，无法读取原生自动化任务；可用 title 做手工关联',
        }
      }
      try {
        const page = await schedule.list({
          limit,
          ...active === undefined ? {} : { active },
        })
        const items = Array.isArray(page?.items) ? page.items : []
        return {
          tasks: items.map((entry) => ({
            id: String(entry?.id ?? ''),
            title: str(entry?.title),
            summary: summarize(entry?.prompt),
            status: str(entry?.status),
          })),
          total: Number(page?.total ?? items.length),
          active: active ?? null,
          error: '',
        }
      } catch (error) {
        return {
          tasks: [],
          total: 0,
          active: active ?? null,
          error: `读取日程服务失败: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
    },

    /**
     * List the automation tasks linked to one case (oldest first); without a
     * case id, list every link (newest first).
     * @param {string} [caseId] - case id.
     * @returns {Array<object>}
     */
    listLinks(caseId = '') {
      const caseKey = str(caseId)
      if (caseKey !== '') {
        return db.prepare(`${linkSelect} WHERE case_id = ? ORDER BY created_at ASC, rowid ASC`)
          .all(caseKey).map(toLink)
      }
      return db.prepare(`${linkSelect} ORDER BY created_at DESC, rowid DESC`).all().map(toLink)
    },

    /**
     * Link one native automation task to one case.
     *
     * The task is looked up through `ctx.schedule.list({ limit: 500 })` so the
     * link row snapshots its title/summary/status. An unknown task (or an
     * unavailable schedule service) needs an explicit `title` and becomes a
     * manual link (`status='manual'`). Re-linking the same case+task is
     * idempotent and returns the existing row with `created: false`.
     * @param {string} caseId - case id.
     * @param {string} scheduleId - native task id.
     * @param {string} [title] - title override / required for manual links.
     * @returns {Promise<{ link: object, created: boolean }>}
     */
    async link(caseId, scheduleId, title = '') {
      const caseKey = str(caseId)
      if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
      const scheduleKey = str(scheduleId)
      if (scheduleKey === '') throw scheduleLinksError('自动化任务 id 不能为空', 400)
      const existing = findLink(caseKey, scheduleKey)
      if (existing !== undefined) return { link: existing, created: false }
      const explicitTitle = str(title)
      let entry = null
      const schedule = resolveSchedule()
      if (schedule !== null) {
        try {
          const page = await schedule.list({ limit: 500 })
          const items = Array.isArray(page?.items) ? page.items : []
          entry = items.find((item) => String(item?.id ?? '') === scheduleKey) ?? null
        } catch {
          entry = null
        }
      }
      let resolvedTitle
      let summary
      let status
      if (entry !== null) {
        resolvedTitle = explicitTitle !== '' ? explicitTitle : str(entry.title)
        if (resolvedTitle === '') resolvedTitle = scheduleKey
        summary = summarize(entry.prompt)
        status = str(entry.status)
      } else {
        if (explicitTitle === '') {
          throw scheduleLinksError(
            `自动化任务不存在: ${scheduleKey}；如为手工关联，请提供 title（任务标题）`, 400,
          )
        }
        resolvedTitle = explicitTitle
        summary = ''
        status = 'manual'
      }
      const id = newId('link')
      try {
        db.prepare(`INSERT INTO case_schedule_links
          (id, case_id, schedule_id, title, summary, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
          id, caseKey, scheduleKey, resolvedTitle, summary, status, nowIso(),
        )
      } catch (error) {
        // The UNIQUE(case_id, schedule_id) constraint keeps a concurrent insert
        // idempotent: return the row that won.
        const raced = findLink(caseKey, scheduleKey)
        if (raced !== undefined) return { link: raced, created: false }
        throw error
      }
      return { link: getLinkRow(id), created: true }
    },

    /**
     * Remove one case ↔ task link.
     * @param {string} id - link id.
     */
    unlink(id) {
      const linkId = str(id)
      if (linkId === '') throw scheduleLinksError('缺少关联 id', 400)
      if (getLinkRow(linkId) === undefined) throw scheduleLinksError(`关联不存在: ${linkId}`, 404)
      db.prepare('DELETE FROM case_schedule_links WHERE id = ?').run(linkId)
      return { ok: true, id: linkId }
    },

    /* ------------------------------------------------- reminders (案件提醒) -- */

    /**
     * List case reminders; by default only the open ones, oldest due first.
     * P07-W52：默认排除 state='proposed'（拟办不进已生效列表/统计）；
     * includeProposed=1 时把拟办一并取回（办案日程子面待确认列表用）。
     * @param {{ caseId?: string, case_id?: string, includeDone?: boolean,
     *   include_done?: boolean, includeProposed?: boolean, include_proposed?: boolean,
     *   limit?: number }} [input]
     */
    listReminders(input = {}) {
      const caseKey = str(input.caseId ?? input.case_id)
      const includeDone = input.includeDone === true || input.include_done === true
      const includeProposed = input.includeProposed === true || input.include_proposed === true
      const groupBy = str(input.groupBy)
      if (groupBy !== '' && groupBy !== 'origin') {
        throw scheduleLinksError(`groupBy 只支持 'origin'（按 case_id+category+due_at 分组，组内保留各自 note/origin）`, 400)
      }
      const category = str(input.category)
      if (category !== '' && !REMINDER_CATEGORIES.includes(category)) {
        throw scheduleLinksError(`category 必须是提醒八类之一（${REMINDER_CATEGORIES.join('、')}）`, 400)
      }
      const limit = Math.min(Math.max(Number(input.limit) || 100, 1), 500)
      const clauses = []
      const params = []
      if (caseKey !== '') {
        clauses.push('case_id = ?')
        params.push(caseKey)
      }
      if (!includeDone) clauses.push('done = 0')
      if (!includeProposed) {
        clauses.push("COALESCE(CASE WHEN json_valid(case_meta_json) THEN json_extract(case_meta_json, '$.state') END, '') <> 'proposed'")
      }
      // P08-W02（K0180）：八类分类过滤（/reminders?category=…）。
      if (category !== '') {
        clauses.push('category = ?')
        params.push(category)
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      const rows = db.prepare(`${reminderSelect} ${where}
        ORDER BY (due_at = '') ASC, due_at ASC, created_at ASC LIMIT ?`)
        .all(...params, limit)
      if (groupBy === 'origin') {
        // P08-W02（K0121）：重复来源按 case_id+category+due_at 分组，组内每条保留
        // 各自 note/origin——不合并法定依据；本面只读不写已读账（看概览不批量已读）。
        const groups = []
        const index = new Map()
        for (const row of rows) {
          const reminder = toReminder(row)
          const key = `${reminder.case_id}|${reminder.category}|${reminder.due_at}`
          if (!index.has(key)) {
            const group = { key, case_id: reminder.case_id, category: reminder.category, due_at: reminder.due_at, items: [] }
            index.set(key, group)
            groups.push(group)
          }
          index.get(key).items.push(reminder)
        }
        return { grouped: true, groups }
      }
      return rows.map(toReminder)
    },

    /**
     * Create one case reminder (P07-W52 起=办案日程六类记录).
     *
     * `due_at` 是自由格式时点串（推荐 `YYYY-MM-DD HH:mm`，日期部分过本仓 round-trip
     * 校验，原串保时分/时区）；六类 kind 闭集校验（缺省 other=其他办案事项）；
     * due_type ∈ due_at|waiting_on|waiting_since（缺省按已给字段推断）；
     * external 等待类可只有 waiting_since/waiting_on，无 due_at 不编截止日；
     * state='proposed' 表示材料提取候选，律师经 /reminders/confirm 确认才生效；
     * origin_key 只对有稳定来源锚点的自动重复调用生成（材料 docId+类型+锚点哈希），
     * 撞唯一索引直接返回已存在件不建第二条。每次成功写入 revision 恰为 1（新建）。
     * @param {{ caseId?: string, case_id?: string, title: string, dueAt?: string,
     *   due_at?: string, remindMinutes?: number, remind_minutes?: number,
     *   note?: string, legacyId?: string, legacy_id?: string, kind?: string,
     *   dueType?: string, due_type?: string, sourceRef?: string, source_ref?: string,
     *   waitingOn?: string, waiting_on?: string, waitingSince?: string,
     *   waiting_since?: string, state?: string, originKey?: string, origin_key?: string }} input
     */
    createReminder(input = {}) {
      const caseKey = str(input.caseId ?? input.case_id)
      if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
      const title = str(input.title)
      if (title === '') throw scheduleLinksError('提醒标题不能为空', 400)
      const dueAt = reminderDateValue(input.dueAt ?? input.due_at, 'due_at')
      const waitingOn = str(input.waitingOn ?? input.waiting_on)
      const waitingSince = reminderDateValue(input.waitingSince ?? input.waiting_since, 'waiting_since')
      const sourceRef = str(input.sourceRef ?? input.source_ref)
      const kind = str(input.kind)
      if (kind !== '' && !(kind in CASE_SCHEDULE_KINDS)) {
        throw scheduleLinksError(
          `kind 必须是办案日程六类之一（${Object.entries(CASE_SCHEDULE_KINDS).map(([key, label]) => `${key}=${label}`).join('、')}）`, 400,
        )
      }
      const dueTypeExplicit = str(input.dueType ?? input.due_type)
      if (dueTypeExplicit !== '') {
        if (!CASE_SCHEDULE_DUE_TYPES.includes(dueTypeExplicit)) {
          throw scheduleLinksError(`due_type 必须是 ${CASE_SCHEDULE_DUE_TYPES.join('|')} 之一`, 400)
        }
        if (dueTypeExplicit === 'due_at' && dueAt === '') {
          throw scheduleLinksError('due_type=due_at 需要提供 due_at；未定日不得占位', 400)
        }
        if (dueTypeExplicit === 'waiting_on' && waitingOn === '') {
          throw scheduleLinksError('due_type=waiting_on 需要提供 waiting_on（等谁）', 400)
        }
        if (dueTypeExplicit === 'waiting_since' && waitingSince === '') {
          throw scheduleLinksError('due_type=waiting_since 需要提供 waiting_since（从哪天起等）', 400)
        }
      }
      const dueType = dueTypeExplicit !== ''
        ? dueTypeExplicit
        : dueAt !== '' ? 'due_at' : waitingOn !== '' ? 'waiting_on' : waitingSince !== '' ? 'waiting_since' : 'due_at'
      const stateRaw = str(input.state)
      if (stateRaw !== '' && !REMINDER_STATES.includes(stateRaw)) {
        throw scheduleLinksError(`state 只能是 ${REMINDER_STATES.join('|')}（proposed=材料提取候选待确认）`, 400)
      }
      const state = stateRaw === '' ? 'confirmed' : stateRaw
      // P08-W02（K0180）：八类闭集校验（缺省「其他」；闭集外具名 400）。
      const category = str(input.category) || '其他'
      if (!REMINDER_CATEGORIES.includes(category)) {
        throw scheduleLinksError(`category 必须是提醒八类之一（${REMINDER_CATEGORIES.join('、')}）`, 400)
      }
      // P08-W02（A0429/K0121）：origin={materialId,revision,span} 只作来源元数据保存
      //（三键闭集），不据此自动认定法定期限。
      const originInput = input.origin
      const originJson = originInput === undefined || originInput === null || typeof originInput !== 'object'
        ? null
        : JSON.stringify({
          materialId: str(originInput.materialId),
          ...(Number.isFinite(Number(originInput.revision)) && originInput.revision !== null && originInput.revision !== '' ? { revision: Math.floor(Number(originInput.revision)) } : {}),
          ...(originInput.span === undefined || originInput.span === null ? {} : { span: originInput.span }),
        })
      const originKey = str(input.originKey ?? input.origin_key)
      if (originKey !== '') {
        const existing = db.prepare(`${reminderSelect} WHERE origin_key = ?`).get(originKey)
        if (existing !== undefined) return toReminder(existing)
      }
      const metaJson = JSON.stringify({ kind: kind === '' ? 'other' : kind, due_type: dueType, source_ref: sourceRef, waiting_on: waitingOn, waiting_since: waitingSince, state })
      const minutesRaw = Number(input.remindMinutes ?? input.remind_minutes ?? 0)
      const remindMinutes = Number.isFinite(minutesRaw) && minutesRaw > 0 ? Math.floor(minutesRaw) : 0
      const id = newId('reminder')
      const insert = () => db.prepare(`INSERT INTO case_reminders
        (id, case_id, title, due_at, remind_minutes, note, done, legacy_id, created_at,
         case_meta_json, revision, origin_key, category, origin_json, meta_json)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, ?, ?)`).run(
        id, caseKey, title.slice(0, 200), dueAt, remindMinutes,
        str(input.note).slice(0, 1000), str(input.legacyId ?? input.legacy_id), nowIso(),
        metaJson, originKey === '' ? null : originKey, category, originJson, null,
      )
      if (originKey === '') {
        insert()
      } else {
        try {
          insert()
        } catch (error) {
          // UNIQUE idx_case_reminders_origin：同源并发重试只保留先到一件，返回已存在件。
          const raced = db.prepare(`${reminderSelect} WHERE origin_key = ?`).get(originKey)
          if (raced !== undefined) return toReminder(raced)
          throw error
        }
      }
      return getReminderRow(id)
    },

    /**
     * Confirm one proposed candidate (P07-W52): POST /reminders/confirm.
     * 就近核对 expectedRevision（过时确认 409 且保原记录）；重复确认返回同件不新建；
     * 缺 source_ref 依据的候选具名拒绝（agent deadline 缺依据不落生效）。
     * @param {{ id?: string, reminder_id?: string, reminderId?: string,
     *   expectedRevision?: number, expected_revision?: number }} input
     */
    confirmReminder(input = {}) {
      const reminderId = str(input.id ?? input.reminder_id ?? input.reminderId)
      if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
      const raw = db.prepare(`${reminderSelect} WHERE id = ?`).get(reminderId)
      if (raw === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
      const current = toReminder(raw)
      const revision = Number(raw.revision ?? 0)
      const expected = Number(input.expectedRevision ?? input.expected_revision)
      if (!Number.isFinite(expected)) {
        throw scheduleLinksError('确认需要 expectedRevision（当前记录 revision）', 400)
      }
      if (revision !== expected) {
        throw scheduleLinksError(
          `确认未生效：记录已被其他窗口修改（当前版本 ${revision}，请求版本 ${expected}），请重取后再确认`, 409,
        )
      }
      if (current.meta.state !== 'proposed') return current
      if (current.meta.source_ref === '') {
        throw scheduleLinksError(
          '确认被拒绝：该候选缺少 source_ref 依据（真实文书/版本/段落或会话依据）；请补充依据或按用户明确授权直接登记', 400,
        )
      }
      const changed = db.prepare(`UPDATE case_reminders
        SET case_meta_json = ?, revision = revision + 1
        WHERE id = ? AND revision = ?`)
        .run(JSON.stringify({ ...current.meta, state: 'confirmed' }), reminderId, revision).changes
      if (changed === 0) {
        throw scheduleLinksError('确认未生效：并发修改冲突，请重取后再确认', 409)
      }
      return getReminderRow(reminderId)
    },

    /**
     * Read one reminder by stable id（P08-W02 K0180 详情面；含 category/origin/
     * reminder_meta 回显）。不存在具名 404。
     * @param {string} id - reminder id.
     */
    getReminder(id) {
      const reminderId = str(id)
      if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
      const row = getReminderRow(reminderId)
      if (row === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
      return row
    },

    /**
     * Update one reminder（P08-W02 K0180：改时/改题/改类/改备注；K0040 改到期时间
     * 后旧提醒不再按旧时点投递——本表不持调度，登记值以本面为准）。
     * 校验 expectedRevision 与 row.revision 不等具名 409；UPDATE …,revision=revision+1
     * WHERE id=? AND revision=?；changes=0 即 409（并发冲突）。due_at 过本仓
     * round-trip 校验（手录非日期具名拒绝，不伪报法定期限）；category ∈ 八类闭集。
     * @param {{ id?: string, reminder_id?: string, reminderId?: string,
     *   expectedRevision?: number, expected_revision?: number, title?: string,
     *   due_at?: string, dueAt?: string, note?: string, category?: string }} input
     */
    updateReminder(input = {}) {
      const reminderId = str(input.id ?? input.reminder_id ?? input.reminderId)
      if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
      const raw = db.prepare(`${reminderSelect} WHERE id = ?`).get(reminderId)
      if (raw === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
      const current = toReminder(raw)
      const expected = Number(input.expectedRevision ?? input.expected_revision)
      if (!Number.isFinite(expected)) {
        throw scheduleLinksError('更新需要 expectedRevision（当前记录 revision）', 400)
      }
      if (expected !== current.revision) {
        throw scheduleLinksError(
          `更新未生效：记录已被其他窗口修改（当前版本 ${current.revision}，请求版本 ${expected}），请重取后再更新`, 409,
        )
      }
      const title = input.title === undefined ? current.title : str(input.title)
      if (title === '') throw scheduleLinksError('提醒标题不能为空', 400)
      const dueAt = input.due_at === undefined && input.dueAt === undefined
        ? current.due_at
        : reminderDateValue(input.dueAt ?? input.due_at, 'due_at')
      const note = input.note === undefined ? current.note : str(input.note).slice(0, 1000)
      const category = str(input.category) || current.category
      if (!REMINDER_CATEGORIES.includes(category)) {
        throw scheduleLinksError(`category 必须是提醒八类之一（${REMINDER_CATEGORIES.join('、')}）`, 400)
      }
      const changed = db.prepare(
        'UPDATE case_reminders SET title = ?, due_at = ?, note = ?, category = ?, revision = revision + 1 WHERE id = ? AND revision = ?',
      ).run(title.slice(0, 200), dueAt, note, category, reminderId, current.revision).changes
      if (changed === 0) {
        throw scheduleLinksError('更新未生效：并发修改冲突，请重取后再更新', 409)
      }
      return getReminderRow(reminderId)
    },

    /**
     * Undo one completed reminder（P08-W02 K0180 撤销完成）：done=1 时改回 0 并
     * revision+1；未完成的记录幂等返回原行不 bump（与 completeReminder 幂等先例同规）。
     * @param {string} id - reminder id.
     */
    undoComplete(id) {
      const reminderId = str(id)
      if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
      const current = getReminderRow(reminderId)
      if (current === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
      if (current.done) db.prepare('UPDATE case_reminders SET done = 0, revision = revision + 1 WHERE id = ?').run(reminderId)
      return getReminderRow(reminderId)
    },

    /**
     * Mark one reminder done (idempotent).
     * @param {string} id - reminder id.
     */
    completeReminder(id) {
      const reminderId = str(id)
      if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
      const existing = getReminderRow(reminderId)
      if (existing === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
      // P07-W52：每次成功写 revision 恰 +1（幂等重复 done 不再 bump）。
      if (!existing.done) db.prepare('UPDATE case_reminders SET done = 1, revision = revision + 1 WHERE id = ?').run(reminderId)
      return getReminderRow(reminderId)
    },

    /**
     * Delete one reminder.
     * @param {string} id - reminder id.
     */
    deleteReminder(id) {
      const reminderId = str(id)
      if (reminderId === '') throw scheduleLinksError('缺少提醒 id', 400)
      if (getReminderRow(reminderId) === undefined) throw scheduleLinksError(`提醒不存在: ${reminderId}`, 404)
      db.prepare('DELETE FROM case_reminders WHERE id = ?').run(reminderId)
      return { ok: true, id: reminderId }
    },

    /**
     * Open reminders whose due time falls inside the next `withinHours` window
     * (or is already overdue). Rows without a due time are skipped.
     * @param {{ withinHours?: number, caseId?: string }} [input]
     */
    upcomingReminders(input = {}) {
      const hours = Math.min(Math.max(Number(input.withinHours) || 72, 1), 24 * 30)
      const caseKey = str(input.caseId)
      const cutoff = new Date(Date.now() + hours * 3600 * 1000).toISOString()
      const clauses = [
        "done = 0",
        "due_at <> ''",
        // P07-W52：拟办（proposed）不出现在已生效提醒/期限统计。
        "COALESCE(CASE WHEN json_valid(case_meta_json) THEN json_extract(case_meta_json, '$.state') END, '') <> 'proposed'",
      ]
      const params = []
      if (caseKey !== '') {
        clauses.push('case_id = ?')
        params.push(caseKey)
      }
      clauses.push('due_at <= ?')
      params.push(cutoff)
      return db.prepare(`${reminderSelect} WHERE ${clauses.join(' AND ')}
        ORDER BY due_at ASC LIMIT 200`).all(...params).map(toReminder)
    },

    /** Aggregate counts for the panel footer and `/state`（P07-W52：拟办不进统计）. */
    stats() {
      const notProposed = "COALESCE(CASE WHEN json_valid(case_meta_json) THEN json_extract(case_meta_json, '$.state') END, '') <> 'proposed'"
      const count = (sql) => Number(db.prepare(sql).get().n)
      return {
        links: count('SELECT COUNT(*) AS n FROM case_schedule_links'),
        cases: count('SELECT COUNT(DISTINCT case_id) AS n FROM case_schedule_links'),
        reminders: count(`SELECT COUNT(*) AS n FROM case_reminders WHERE ${notProposed}`),
        reminders_open: count(`SELECT COUNT(*) AS n FROM case_reminders WHERE done = 0 AND ${notProposed}`),
      }
    },
  }
}

/**
 * P13-W175（K0465）案件管理 meta 面：case_schedule_meta 一案一行的读/写事务。
 *
 * meta_json 透传（联系人 contacts、承办 handler、自定义日期 dates、法律日规则
 * 版本 ruleVersion 等按原样保存——通用管理日期不是法律期限，不进期限轨迹）；
 * dates 项须真实日历日期（round-trip）；写入走 SAVEPOINT 短事务（同库、不跨
 * await），expectedRevision CAS 不符具名 409 零写入；日期字段变更时回调
 * expireDateReminders(caseId, changedDates) 作废对应未送提醒（历史已送达不
 * 改——由回调实现决定，本服务不直接触碰投递账）。
 * @param {DatabaseSync} db - links.db handle.
 * @param {(caseId: string, changedDates: string[]) => number} [expireDateReminders]
 */
export function createCaseScheduleMetaService(db, expireDateReminders = () => 0) {
  const getMeta = (caseId) => {
    const caseKey = str(caseId)
    if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
    const row = db.prepare('SELECT case_id, meta_json, revision, origin FROM case_schedule_meta WHERE case_id = ?').get(caseKey)
    if (row === undefined) {
      return { ok: true, caseId: caseKey, exists: false, meta: {}, revision: 0, origin: '', ruleVersion: '' }
    }
    let meta = {}
    let metaError = ''
    try {
      const value = JSON.parse(row.meta_json)
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) meta = value
      else metaError = 'case_schedule_meta.meta_json 不是 JSON 对象'
    } catch { metaError = 'case_schedule_meta.meta_json 解析失败' }
    return {
      ok: true,
      caseId: caseKey,
      exists: true,
      meta,
      revision: Number(row.revision ?? 0),
      origin: row.origin ?? '',
      // 法律日规则版本随行存可回查（meta_json.ruleVersion）。
      ruleVersion: str(meta.ruleVersion),
      ...(metaError === '' ? {} : { meta_error: metaError }),
    }
  }
  const saveMeta = (input = {}) => {
    const caseKey = str(input.caseId ?? input.case_id)
    if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
    if (input.meta === undefined || input.meta === null || typeof input.meta !== 'object' || Array.isArray(input.meta)) {
      throw scheduleLinksError('meta 须为对象（联系人/承办/自定义日期/规则版本等按原样透传）', 400)
    }
    const dates = Array.isArray(input.meta.dates) ? input.meta.dates : []
    for (const item of dates) {
      if (item !== null && typeof item === 'object' && str(item.date) !== '') {
        reminderDateValue(item.date, 'meta.dates[].date')
      }
    }
    const previous = getMeta(caseKey)
    const expected = Number(input.expectedRevision ?? input.expected_revision ?? previous.revision)
    if (!Number.isFinite(expected) || expected !== previous.revision) {
      throw scheduleLinksError(
        `保存未生效：管理信息已被其他窗口修改（当前版本 ${previous.revision}，请求版本 ${expected}），请重取后再保存`, 409,
      )
    }
    const origin = str(input.origin, previous.origin)
    const metaJson = JSON.stringify(input.meta)
    // 日期字段变更检测：旧 dates 里“被移除或改值”的真实日期 → 作废对应未送提醒。
    const newDates = new Set(dates.map(item => (item !== null && typeof item === 'object' ? str(item.date) : '')).filter(Boolean))
    const oldPairs = Array.isArray(previous.meta.dates) ? previous.meta.dates : []
    const changedDates = [...new Set(oldPairs
      .map(item => (item !== null && typeof item === 'object' ? str(item.date) : ''))
      .filter(Boolean)
      .filter(date => !newDates.has(date)))]
    db.exec('SAVEPOINT case_schedule_meta_save')
    try {
      db.prepare(`INSERT INTO case_schedule_meta(case_id, meta_json, revision, origin) VALUES (?, ?, 1, ?)
        ON CONFLICT(case_id) DO UPDATE SET meta_json = excluded.meta_json, revision = revision + 1, origin = excluded.origin`)
        .run(caseKey, metaJson, origin === '' ? null : origin)
      const expired = changedDates.length > 0 ? Number(expireDateReminders(caseKey, changedDates)) : 0
      db.exec('RELEASE case_schedule_meta_save')
      return { ...getMeta(caseKey), ...(changedDates.length > 0 ? { expiredUndelivered: expired, changedDates } : {}) }
    } catch (error) {
      db.exec('ROLLBACK TO case_schedule_meta_save')
      db.exec('RELEASE case_schedule_meta_save')
      throw error
    }
  }
  return { getMeta, saveMeta }
}

/**
 * Register the schedule-link plugin: the tools and the HTTP API.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ dbPath?: string }} [config] - optional database path override.
 */
export function apply(ctx, config) {
  // 日程待办域搬迁（2026-11-25）：M09 日程承接面先挂（board.js；存储定位链
  // config.boardDbPath > JUSCITE_SCHEDULE_BOARD_DB > JUSCITE_DATA_DIR，全链
  // 无着落=挂载期具名抛错 fail-closed）。
  // P13-W175：接住 board face 返回值——庭期 override 与投递失效都落在同一份
  // schedule_event/reminder_delivery 库（board db），不另开第二份数据面。
  const boardFace = mountBoardFace(ctx, config)
  const boardDb = boardFace.db
  const dbPath = resolveDbPath(config)
  const db = openScheduleLinksDatabase(dbPath)

  // P08-W01（SCHEDULE-JOBS-SQL-01）：用户级定时 LLM 任务调度器与案件关联同库
  // （links.db）；不新增 ctx.schedule 服务，原生 'schedule' 词典键保持摘除
  // （批7-08 注记不变），原 listScheduleTasks 的 resolveSchedule 改注入本调度器
  // 同形 list 面，GET /tasks 返回结构不变。
  const loopbackTransport = async ({ path, method = 'GET', body, signal, headers = null }) => {
    // cases/leads.js businessRequest 纯运输段复制：本机 127.0.0.1 限定＋
    // JUSCITE_RUNTIME_TOKEN；admit 闭包的 cookie/authorization 由调用方传入。
    if (!process.env.JUSCITE_RUNTIME_URL) throw scheduleLinksError('本机业务接口未接通', 503)
    const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw scheduleLinksError('业务请求仅允许本机127.0.0.1', 503)
    const requestHeaders = { 'content-type': 'application/json' }
    if (headers?.cookie) requestHeaders.cookie = headers.cookie
    if (headers?.authorization) requestHeaders.authorization = headers.authorization
    else if (process.env.JUSCITE_RUNTIME_TOKEN) requestHeaders.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
    const response = await fetch(url, {
      method,
      headers: requestHeaders,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      redirect: 'error',
    })
    let json = null
    try { json = await response.json() } catch { json = null }
    return { ok: response.ok, status: response.status, json }
  }

  const scheduler = createScheduledJobsService({ db, clock: Date.now, transport: loopbackTransport })

  /** Injected schedule list face for listScheduleTasks（GET /tasks 结构不变）。 */
  const resolveSchedule = () => ({
    list: (input = {}) => {
      const page = scheduler.list(input)
      return {
        items: page.items.map((job) => ({
          id: job.id,
          title: job.title,
          prompt: job.prompt,
          status: job.enabled ? 'active' : 'paused',
        })),
        total: page.total,
      }
    },
  })

  const links = createScheduleLinksService(db, resolveSchedule)

  // P13-W175（K0465）：案件管理 meta 面与“日期改动失效对应未送提醒”。
  // 失效口径：被移除/改值的旧日期 → 同案 schedule_event 中 start（日期部分）或
  // due_date 等于该日期的事件 → 删除其 reminder_delivery 中 status='queued' 的
  // 未送投递行（sent/viewed 历史已送达记录不动）。投递账与庭期主档同在 board db。
  const expireDateReminders = (caseId, changedDates) => {
    if (!Array.isArray(changedDates) || changedDates.length === 0) return 0
    const placeholders = changedDates.map(() => '?').join(',')
    return Number(boardDb.prepare(
      `DELETE FROM reminder_delivery WHERE status = 'queued' AND event_id IN (
         SELECT id FROM schedule_event WHERE case_id = ?
           AND (substr(start,1,10) IN (${placeholders}) OR due_date IN (${placeholders})))`,
    ).run(caseId, ...changedDates, ...changedDates).changes)
  }
  const caseSchedule = createCaseScheduleMetaService(db, expireDateReminders)

  // Engine-owned resources are released with this plugin fiber（调度器先于库关闭：
  // 清 ticker、abort 轮询、擦除已收凭据，不把未结束回合谎写为已取消）。
  ctx.effect(() => () => {
    scheduler.close()
    try { db.close() } catch {}
  })

  ctx.tools.register(defineTool({
    name: 'case_schedule_list',
    description:
      '列出某个 Juscite 案件已关联的原生自动化任务（定时指令，不是日历事件），并附带当前可关联的原生任务列表。'
      + '用户问「这个案子关联了哪些提醒/自动化任务」时使用；把可关联任务的 id 传给 schedule_link 建立关联。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          case_id: { type: 'string', required: true, description: '案件 id.' },
          links: { type: 'array', required: true, items: LINK_SCHEMA },
          count: { type: 'integer', required: true, description: '已关联任务数.' },
          tasks: { type: 'array', required: true, items: SCHEDULE_TASK_SCHEMA },
          task_error: {
            type: 'string',
            required: true,
            description: '原生任务列表不可用时的中文说明; empty when available.',
          },
        },
      },
      render: (_args, value) => {
        const lines = [`案件 ${value.case_id} 已关联 ${value.count} 个自动化任务：`]
        if (value.links.length === 0) {
          lines.push('- （暂无）')
        } else {
          for (const link of value.links) {
            lines.push(`- ${link.title} · ${link.status}${link.summary ? ` · ${link.summary}` : ''}`
              + ` · id=${link.id}（task=${link.schedule_id}）`)
          }
        }
        lines.push(`可关联的原生任务 ${value.tasks.length} 个：`)
        if (value.task_error !== '') {
          lines.push(`- 原生任务列表不可用：${value.task_error}`)
        } else if (value.tasks.length === 0) {
          lines.push('- （暂无）')
        } else {
          for (const task of value.tasks.slice(0, 20)) {
            lines.push(`- ${task.title} · ${task.status} · task=${task.id}`)
          }
          if (value.tasks.length > 20) lines.push(`…（共 ${value.tasks.length} 个，已省略其余）`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      const linked = links.listLinks(caseId)
      const taskResult = await links.listScheduleTasks({ limit: 100 })
      return {
        case_id: caseId,
        links: linked,
        count: linked.length,
        tasks: taskResult.tasks,
        task_error: taskResult.error,
      }
    },
    presentCall: () => ({ card: 'generic', title: '案件日程关联', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'schedule_link',
    description:
      '把一个原生自动化任务（定时提醒/指令，不是日历事件）关联到 Juscite 案件。schedule_id 来自 case_schedule_list 的'
      + '可关联任务；若任务不存在（例如已被删除或无法读取日程服务），必须提供 title 做手工关联。同一任务重复关联是幂等的。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      schedule_id: { type: 'string', required: true, description: '原生自动化任务 id（来自 case_schedule_list）.' },
      title: { type: 'string', description: '任务标题；任务不存在时的必填手工标题，也可覆盖显示标题.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          link: LINK_SCHEMA,
          created: { type: 'boolean', required: true, description: 'true = 本次新建; false = 已存在（幂等）.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.created
          ? `已关联：${value.link.title}（task=${value.link.schedule_id}，状态 ${value.link.status}，id=${value.link.id}）`
          : `该案件已关联此任务，未重复创建：${value.link.title}（id=${value.link.id}）`,
      }],
    },
    async execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      const scheduleId = str(args?.schedule_id)
      if (scheduleId === '') throw new Error('缺少自动化任务 id')
      return links.link(caseId, scheduleId, args?.title)
    },
    presentCall: () => ({ card: 'generic', title: '关联日程任务', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'schedule_unlink',
    description:
      '解除某个案件与原生自动化任务（定时指令）的关联（不删除原生任务本身）。link_id 来自 case_schedule_list 的已关联列表；'
      + '解除后原生日程任务仍保留。',
    parameters: {
      link_id: { type: 'string', required: true, description: '关联 id（case_schedule_list 返回的 links[].id）.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          id: { type: 'string', required: true, description: '被解除的关联 id.' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok ? `已解除关联：${value.id}` : `关联不存在：${value.id}`,
      }],
    },
    execute(args) {
      const linkId = str(args?.link_id)
      if (linkId === '') throw new Error('缺少关联 id')
      return Promise.resolve(links.unlink(linkId))
    },
    presentCall: () => ({ card: 'generic', title: '解除日程关联', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'reminder_create',
    description:
      '给某个案件建一条办案日程记录（六类：motion 动议 / evidence 证据 / deadline 期限跟踪 / external 等待外部 / meeting 会访 / other 其他办案事项）。'
      + 'due_type 三选一：due_at（有到期时点）/ waiting_on（等谁回复）/ waiting_since（从哪天起等）；external 等待类可以只给 waiting_on/waiting_since，'
      + '没有真实截止日就留空 due_at，不要编日期。来源文书/会话提取的候选传 state="proposed" 并带 source_ref（真实文书/版本/段落或会话依据），律师在办案日程页确认后才生效；'
      + '用户明确授权且日期无推断的登记（如「明天下午三点提醒我」）可直接确认生效（state 缺省即 confirmed）。同 origin_key 重复提交只保留一件。'
      + '提醒会出现在案件详情的「日程」页签与 reminder_list；真正的定时投递仍由 DSH 原生自动化任务负责，本工具只登记案件侧记录。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      title: { type: 'string', required: true, description: '提醒标题，如「一审开庭」.' },
      due_at: { type: 'string', description: '到期时间，建议「YYYY-MM-DD HH:mm」；日期部分须真实日历日期.' },
      remind_minutes: { type: 'integer', description: '提前提醒分钟数，默认 0.' },
      note: { type: 'string', description: '备注（地点、承办法官等）.' },
      kind: { type: 'string', description: '六类之一：motion/evidence/deadline/external/meeting/other；缺省 other.' },
      due_type: { type: 'string', description: 'due_at/waiting_on/waiting_since 三选一；缺省按已给字段推断.' },
      source_ref: { type: 'string', description: '依据：真实文书/版本/段落或会话 id；来源提取的候选必填.' },
      waiting_on: { type: 'string', description: 'external 等待类：等谁.' },
      waiting_since: { type: 'string', description: 'external 等待类：从哪天起等（真实日历日期）.' },
      state: { type: 'string', description: 'proposed=候选待确认；缺省 confirmed=直接生效.' },
      origin_key: { type: 'string', description: '同源幂等锚（材料 docId+类型+锚点哈希）；仅自动重复调用带.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { reminder: REMINDER_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已建提醒：${value.reminder.title}`
          + `${value.reminder.due_at === '' ? '（未设到期时间）' : ` · ${value.reminder.due_at}`}`
          + `（id=${value.reminder.id}）`,
      }],
    },
    execute(args) {
      const caseId = str(args?.case_id)
      if (caseId === '') throw new Error('缺少案件 id')
      return Promise.resolve({ reminder: links.createReminder({ ...args, caseId }) })
    },
    presentCall: () => ({ card: 'generic', title: '新建提醒', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'reminder_list',
    description:
      '列出案件提醒（默认只看未完成，按到期时间从近到远）。用户问「这个案子有什么要做的」「最近有什么期限」时使用；'
      + '不传 case_id 时列出全部案件提醒。',
    parameters: {
      case_id: { type: 'string', description: '案件 id；留空 = 全部.' },
      include_done: { type: 'boolean', description: '是否包含已完成，默认 false.' },
      limit: { type: 'integer', description: '默认 100，最大 500.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          count: { type: 'integer', required: true },
          reminders: { type: 'array', required: true, items: REMINDER_SCHEMA },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '没有待办提醒。'
          : value.reminders.map((reminder) => `- ${reminder.title}`
            + `${reminder.due_at === '' ? '' : ` · ${reminder.due_at}`}`
            + `${reminder.done ? ' · 已完成' : ''}`
            + `${reminder.note === '' ? '' : ` · ${reminder.note}`}（id=${reminder.id}）`).join('\n'),
      }],
    },
    execute(args) {
      const reminders = links.listReminders({
        caseId: args?.case_id,
        includeDone: args?.include_done === true,
        limit: args?.limit,
      })
      return Promise.resolve({ count: reminders.length, reminders })
    },
    presentCall: () => ({ card: 'generic', title: '案件提醒', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'reminder_done',
    description: '把一条案件提醒标记为已完成（幂等）。reminder_id 来自 reminder_list。',
    parameters: {
      reminder_id: { type: 'string', required: true, description: '提醒 id.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { reminder: REMINDER_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已标记完成：${value.reminder.title}（id=${value.reminder.id}）`,
      }],
    },
    execute(args) {
      const id = str(args?.reminder_id)
      if (id === '') throw new Error('缺少提醒 id')
      return Promise.resolve({ reminder: links.completeReminder(id) })
    },
    presentCall: () => ({ card: 'generic', title: '完成提醒', kind: 'other' }),
  }))

  /* -------------------------------------- scheduled LLM jobs（定时任务工具） -- */
  //
  // P08-W01（SCHEDULE-JOBS-SQL-01 tool_registration）：与 HTTP 路由同服务；
  // 写操作 on-request；不据此启用任何自动立案/寄信工具。

  ctx.tools.register(defineTool({
    name: 'scheduled_job_list',
    description:
      '列出用户级定时 LLM 任务（manual/at/interval/daily/cron 五种节奏，可显示下次运行时间与最近状态）。'
      + '用户问「我有哪些定时任务」「定时任务下次什么时候跑」时使用。',
    parameters: {
      limit: { type: 'integer', description: '默认 100，最大 500.' },
      active: { type: 'boolean', description: '只看启用中的任务.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          count: { type: 'integer', required: true },
          total: { type: 'integer', required: true },
          jobs: { type: 'array', required: true, items: SCHEDULED_JOB_SCHEMA },
          runtime_status: { type: 'string', required: true, description: '调度器会话状态 ok/auth_paused/unauthenticated.' },
        },
      },
      render: (_args, value) => {
        const lines = [`${value.count}/${value.total} 个定时任务 · 会话 ${value.runtime_status}`]
        if (value.count === 0) lines.push('- （暂无定时任务）')
        else for (const job of value.jobs) {
          lines.push(`- ${job.title} · ${job.enabled ? '启用' : '已暂停'} · ${job.schedule?.kind ?? '?'}`
            + `${job.next_run_at ? ` · 下次 ${job.next_run_at}` : ''}`
            + ` · ${job.last_status}${job.last_message ? `：${job.last_message}` : ''}（id=${job.id}）`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute(args) {
      const page = scheduler.list({ limit: args?.limit, active: args?.active === true ? true : undefined })
      return Promise.resolve({
        count: page.items.length,
        total: page.total,
        jobs: page.items.map(toSnakeJob),
        runtime_status: page.runtimeStatus,
      })
    },
    presentCall: () => ({ card: 'generic', title: '定时任务列表', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'scheduled_job_create',
    description:
      '创建一个用户级定时 LLM 任务：到点后用当前登录会话投递真实模型回合并保留真实结果。'
      + 'schedule.kind 必填：manual（只手动运行）/ at（一次性）/ interval（每 N 分钟）/ daily（每天 HH:mm）/ cron（五字段表达式）；'
      + 'daily 与 cron 的 timeZone 用 IANA 名称（如 Asia/Shanghai）。执行需要 Juscite 运行且用户已登录；关程序不执行。',
    parameters: {
      title: { type: 'string', required: true, description: '任务标题.' },
      prompt: { type: 'string', required: true, description: '每轮投递的提示词.' },
      workspace_root: { type: 'string', required: true, description: '工作区目录.' },
      model_id: { type: 'string', required: true, description: '模型目录中的显式模型 ID.' },
      mode: { type: 'string', description: 'agent 或 plan，默认 agent.' },
      schedule: { type: 'object', required: true, additionalProperties: true, description: 'manual/at/interval/daily/cron 五选一的节奏对象.' },
      enabled: { type: 'boolean', description: '默认启用.' },
    },
    policy: 'on-request',
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { job: SCHEDULED_JOB_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已建定时任务：${value.job.title} · ${value.job.schedule?.kind ?? '?'} · ${value.job.enabled ? '启用' : '已暂停'}（id=${value.job.id}）`,
      }],
    },
    execute(args) {
      return Promise.resolve(scheduler.create({
        title: args?.title,
        prompt: args?.prompt,
        workspaceRoot: args?.workspace_root ?? args?.workspaceRoot,
        modelId: args?.model_id ?? args?.modelId,
        mode: args?.mode,
        schedule: args?.schedule,
        enabled: args?.enabled,
      }))
    },
    presentCall: () => ({ card: 'generic', title: '新建定时任务', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'scheduled_job_update',
    description:
      '修改一个定时任务（须带 expectedRevision 乐观锁；被另一窗口改过会得到 409）。'
      + '改节奏后从现在重算下次运行时间；正在投递的回合按提交时冻结的配置完成。',
    parameters: {
      id: { type: 'string', required: true, description: '任务 id.' },
      expected_revision: { type: 'integer', required: true, description: '乐观锁版本号.' },
      title: { type: 'string', description: '新标题.' },
      prompt: { type: 'string', description: '新提示词.' },
      workspace_root: { type: 'string', description: '新工作区.' },
      model_id: { type: 'string', description: '新模型 ID.' },
      mode: { type: 'string', description: 'agent 或 plan.' },
      schedule: { type: 'object', additionalProperties: true, description: '新节奏对象（从现在起算）.' },
      enabled: { type: 'boolean', description: '启用或暂停.' },
    },
    policy: 'on-request',
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { job: SCHEDULED_JOB_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已更新定时任务：${value.job.title} · 版本 ${value.job.revision}（id=${value.job.id}）`,
      }],
    },
    execute(args) {
      return Promise.resolve(scheduler.update({
        id: args?.id,
        expectedRevision: args?.expected_revision ?? args?.expectedRevision,
        title: args?.title,
        prompt: args?.prompt,
        workspaceRoot: args?.workspace_root ?? args?.workspaceRoot,
        modelId: args?.model_id ?? args?.modelId,
        mode: args?.mode,
        schedule: args?.schedule,
        enabled: args?.enabled,
      }))
    },
    presentCall: () => ({ card: 'generic', title: '修改定时任务', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'scheduled_job_run',
    description:
      '立即手动运行一个定时任务（须带 expectedRevision 与 clientRunId 幂等键；同一 clientRunId 重复请求返回同一条运行记录，不重复投递）。'
      + '执行需要当前已登录；结果在任务详情的运行记录里看真实摘要。',
    parameters: {
      id: { type: 'string', required: true, description: '任务 id.' },
      expected_revision: { type: 'integer', required: true, description: '乐观锁版本号.' },
      client_run_id: { type: 'string', required: true, description: '幂等键（换新键才重投）.' },
    },
    policy: 'on-request',
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { run: SCHEDULED_RUN_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `已发起运行：${value.run.status}（run=${value.run.id}${value.run.thread_id ? ` · thread=${value.run.thread_id}` : ''}）`,
      }],
    },
    execute(args) {
      return Promise.resolve(scheduler.run({
        id: args?.id,
        expectedRevision: args?.expected_revision ?? args?.expectedRevision,
        clientRunId: args?.client_run_id ?? args?.clientRunId,
      }))
    },
    presentCall: () => ({ card: 'generic', title: '立即运行定时任务', kind: 'other' }),
  }))

  ctx.tools.register(defineTool({
    name: 'scheduled_job_cancel',
    description:
      '取消一条在途运行（run_id 来自任务详情的运行记录；已完成的记录不能取消）。'
      + '已有真实回合的会显式中断当前回合并等待真实终态；只投递未发生的直接取消。',
    parameters: {
      run_id: { type: 'string', required: true, description: '运行记录 id.' },
    },
    policy: 'on-request',
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { run: SCHEDULED_RUN_SCHEMA },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `运行 ${value.run.id} 当前状态：${value.run.status}`,
      }],
    },
    execute(args) {
      return Promise.resolve(scheduler.cancelRun({ runId: args?.run_id ?? args?.runId }))
    },
    presentCall: () => ({ card: 'generic', title: '取消定时任务运行', kind: 'other' }),
  }))

  // ── P10-W05 (A0735): 七操作自动化管理工具（全部复用同一 scheduler，无第二任务表）──
  const AUTOMATION_NOTICE = '法律上报/签字/外发不因自动化自动获授权；未明确建立的计划不会由文书分析自动生成。'
  const autoTools = [
    ['automation_list', 'auto', '列出用户级定时任务。' + AUTOMATION_NOTICE, { active: { type: 'boolean' }, limit: { type: 'integer' } },
      (args) => ({ items: scheduler.list({ active: args?.active, limit: args?.limit }).items.map(toSnakeJob) })],
    ['automation_get', 'auto', '按 ID 读取定时任务与运行记录。' + AUTOMATION_NOTICE, { id: { type: 'string', required: true } },
      (args) => { const r = scheduler.get({ id: args?.id }); return { job: toSnakeJob(r.job), runs: r.runs.map(toSnakeRun) } }],
    ['automation_upsert', 'on-request', '创建或按 expected_revision 更新定时任务（仅在用户明确要求时调用）。' + AUTOMATION_NOTICE, {
      id: { type: 'string' }, expected_revision: { type: 'integer' },
      title: { type: 'string' }, prompt: { type: 'string' }, workspace_root: { type: 'string' }, model_id: { type: 'string' },
      mode: { type: 'string' }, schedule: { type: 'object', additionalProperties: true }, enabled: { type: 'boolean' },
    }, (args) => args?.id
      ? { job: toSnakeJob(scheduler.update({
        id: args.id, expectedRevision: args.expected_revision ?? args.expectedRevision,
        title: args.title, prompt: args.prompt, workspaceRoot: args.workspace_root ?? args.workspaceRoot,
        modelId: args.model_id ?? args.modelId, mode: args.mode, schedule: args.schedule, enabled: args.enabled,
      }).job) }
      : { job: toSnakeJob(scheduler.create({
        title: args?.title, prompt: args?.prompt, workspaceRoot: args?.workspace_root ?? args?.workspaceRoot,
        modelId: args?.model_id ?? args?.modelId, mode: args?.mode, schedule: args?.schedule, enabled: args?.enabled,
      }).job) }],
    ['automation_pause', 'on-request', '暂停定时任务（不取消正在运行的回合）。' + AUTOMATION_NOTICE,
      { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true } },
      (args) => ({ job: toSnakeJob(scheduler.pause({ id: args?.id, expectedRevision: args?.expected_revision ?? args?.expectedRevision }).job) })],
    ['automation_resume', 'on-request', '恢复已暂停的定时任务。' + AUTOMATION_NOTICE,
      { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true } },
      (args) => ({ job: toSnakeJob(scheduler.update({ id: args?.id, expectedRevision: args?.expected_revision ?? args?.expectedRevision, enabled: true }).job) })],
    ['automation_delete', 'on-request', '软删除定时任务（与取消当前在途运行分开）。' + AUTOMATION_NOTICE,
      { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true } },
      (args) => ({ job: toSnakeJob(scheduler.delete({ id: args?.id, expectedRevision: args?.expected_revision ?? args?.expectedRevision }).job) })],
    ['automation_run_now', 'on-request', '立即手动运行定时任务（幂等 client_run_id）。' + AUTOMATION_NOTICE,
      { id: { type: 'string', required: true }, expected_revision: { type: 'integer', required: true }, client_run_id: { type: 'string', required: true } },
      async (args) => ({ run: toSnakeRun((await scheduler.run({
        id: args?.id, expectedRevision: args?.expected_revision ?? args?.expectedRevision, clientRunId: args?.client_run_id ?? args?.clientRunId,
      })).run) })],
  ]
  for (const [toolName, policy, description, parameters, fn] of autoTools) {
    ctx.tools.register(defineTool({
      name: toolName,
      description,
      parameters,
      policy,
      execute: (args) => Promise.resolve(fn(args)),
      presentCall: () => ({ card: 'generic', title: toolName, kind: policy === 'auto' ? 'read' : 'other' }),
    }))
  }

  /* ------------------------------------------------------------------ HTTP ---- */
  //
  // Exact Fetch routes under `/api`: the shared Connection channel authenticates
  // every request before dispatch, so the link store is never reachable from
  // another local process or an arbitrary page.

  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

  /**
   * Register one authenticated JSON route on the shared API channel.
   * @param {string} path - suffix below `/api/juscite-schedule`.
   * @param {ReadonlyArray<'GET' | 'HEAD' | 'POST'>} methods - owned methods.
   * @param {(request: Request) => Promise<Response>} handler - route body.
   */
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-schedule-links${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        // P13-W175：override 面复用 calendar.js 的 BoardApiError（.status）——
        // 两者取其一；scheduleLinksError 语义不变。
        const status = Number(error?.scheduleLinksStatus ?? error?.status) || 400
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, status)
      }
    },
  }), `juscite-schedule-links: /api/juscite-schedule-links${path}`)

  apiRoute('/state', ['GET', 'HEAD'], async (request) => {
    const caseId = new URL(request.url).searchParams.get('caseId')
      ?? new URL(request.url).searchParams.get('case_id') ?? ''
    return json({
      ok: true,
      caseId: str(caseId),
      links: links.listLinks(caseId),
      stats: links.stats(),
    })
  })
  apiRoute('/tasks', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const result = await links.listScheduleTasks({
      active: url.searchParams.get('active') ?? undefined,
      limit: url.searchParams.get('limit') ?? undefined,
    })
    return json({ ok: true, ...result })
  })
  apiRoute('/link', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const caseId = body.caseId ?? body.case_id
    const scheduleId = body.scheduleId ?? body.schedule_id
    const result = await links.link(caseId, scheduleId, body.title)
    return json({ ok: true, ...result })
  })
  apiRoute('/unlink', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(links.unlink(body.id))
  })
  apiRoute('/reminders', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const reminders = links.listReminders({
      caseId: url.searchParams.get('caseId') ?? url.searchParams.get('case_id') ?? '',
      includeDone: url.searchParams.get('includeDone') === '1' || url.searchParams.get('include_done') === '1',
      includeProposed: url.searchParams.get('includeProposed') === '1' || url.searchParams.get('include_proposed') === '1',
      // P08-W02（K0180/K0121）：八类分类过滤与 origin 分组透传。
      ...(url.searchParams.get('category') ? { category: url.searchParams.get('category') } : {}),
      ...(url.searchParams.get('groupBy') ? { groupBy: url.searchParams.get('groupBy') } : {}),
      limit: url.searchParams.get('limit') ?? undefined,
    })
    if (reminders?.grouped === true) return json({ ok: true, count: reminders.groups.length, groups: reminders.groups })
    return json({ ok: true, count: reminders.length, reminders })
  })
  apiRoute('/reminders/upcoming', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const reminders = links.upcomingReminders({
      withinHours: url.searchParams.get('withinHours') ?? undefined,
      caseId: url.searchParams.get('caseId') ?? '',
    })
    return json({ ok: true, count: reminders.length, reminders })
  })
  apiRoute('/reminders/create', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, reminder: links.createReminder(body) })
  })
  // P07-W52（A0432）：候选确认生效面——就近核对 expectedRevision 后事务改 state；
  // 重复确认返回同件；过时确认 409 且保原记录；缺 source_ref 具名拒绝。
  apiRoute('/reminders/confirm', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, reminder: links.confirmReminder(body) })
  })
  apiRoute('/reminders/done', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, reminder: links.completeReminder(body.id ?? body.reminder_id) })
  })
  apiRoute('/reminders/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(links.deleteReminder(body.id))
  })
  // P08-W02（K0180）：详情/更新/撤销完成/八类闭集四条路由（与现有 confirm/done/
  // delete 同款 apiRoute 具名面；update 带 expectedRevision 乐观锁，409 具名）。
  apiRoute('/reminders/item', ['GET', 'HEAD'], async (request) => {
    const id = new URL(request.url).searchParams.get('id') ?? ''
    return json({ ok: true, reminder: links.getReminder(id) })
  })
  apiRoute('/reminders/update', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, reminder: links.updateReminder(body) })
  })
  apiRoute('/reminders/undo', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, reminder: links.undoComplete(body.id ?? body.reminder_id) })
  })
  apiRoute('/reminders/categories', ['GET', 'HEAD'], () => json({ ok: true, categories: REMINDER_CATEGORIES }))

  /* ------------------------------------------ scheduled-jobs（9 条具名路由） -- */
  //
  // P08-W01（SCHEDULE-JOBS-SQL-01 routes）：固定合同 9 条，全部走现有
  // apiRoute 具名注册面（同前缀 /api/juscite-schedule-links，已认证通道）。

  const readBody = async (request) => (await request.json()) ?? {}

  apiRoute('/scheduled-jobs/list', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const active = url.searchParams.get('active')
    return json({
      ok: true,
      ...scheduler.list({
        limit: url.searchParams.get('limit') ?? undefined,
        ...(active === null ? {} : { active }),
      }),
    })
  })
  apiRoute('/scheduled-jobs/get', ['GET', 'HEAD'], async (request) => {
    const id = new URL(request.url).searchParams.get('id') ?? ''
    return json({ ok: true, ...scheduler.get({ id }) })
  })
  apiRoute('/scheduled-jobs/create', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, ...scheduler.create(body) })
  })
  apiRoute('/scheduled-jobs/update', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, ...scheduler.update(body) })
  })
  apiRoute('/scheduled-jobs/pause', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, ...scheduler.pause(body) })
  })
  apiRoute('/scheduled-jobs/delete', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, ...scheduler.delete(body) })
  })
  apiRoute('/scheduled-jobs/run', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, ...await scheduler.run(body) })
  })
  apiRoute('/scheduled-jobs/cancel-run', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, ...await scheduler.cancelRun(body) })
  })
  apiRoute('/scheduled-jobs/session/admit', ['POST'], async (request) => {
    // admit：只收当次已认证 Request 的 cookie/authorization 两头存调度器进程闭包
    return json(scheduler.admitSession(request))
  })

  // P14-W64（claw:task:create-from-text）：文本建单候选入口——只读：调
  // scheduled-jobs.js 纯函数 prepareFromText 生成可编辑候选（歧义时间保待
  // 填），零写库/零建单/零外写；确认建单走上方既有 /scheduled-jobs/create，
  // 本包不新增创建路由。本路由无 ctx.schedule 依赖（原 claw 死调用的无效
  // 依赖已迁掉）；缺入参的报错文案沿本文件 listScheduleTasks 的具名中文
  // 降级文案形状（不静默、不裸抛英文）。
  apiRoute('/jobs/prepare-from-text', ['POST'], async (request) => {
    const body = await readBody(request)
    const text = typeof body?.text === 'string' ? body.text : ''
    if (text.trim() === '') {
      throw scheduleLinksError('缺少待解析文本 text；请输入一句带时间/范围/目标任务的话', 400)
    }
    return json({ ok: true, ...prepareFromText(text, Date.now()) })
  })

  /* ------------------- P13-W175：案件管理面 + 庭期人工覆盖（K0465/K0377） -- */

  // GET/POST /case-schedule/meta：一案一条管理 meta（联系人/承办/自定义日期/
  // 法律日规则版本透传；POST 带 expectedRevision CAS，日期改动失效对应未送提醒）。
  apiRoute('/case-schedule/meta', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readBody(request)
      return json(caseSchedule.saveMeta(body))
    }
    const caseId = new URL(request.url).searchParams.get('caseId')
      ?? new URL(request.url).searchParams.get('case_id') ?? ''
    return json(caseSchedule.getMeta(caseId))
  })
  // POST /case-schedule/propose：提交候选（state=proposed，字段透传到现有
  // createReminder；律师确认前不进正式列表/统计）。
  apiRoute('/case-schedule/propose', ['POST'], async (request) => {
    const body = await readBody(request)
    return json({ ok: true, reminder: links.createReminder({ ...body, state: 'proposed' }) })
  })
  // POST /case-schedule/confirm：候选确认生效——SAVEPOINT 短事务（同库、不跨
  // await）包住现有 confirmReminder（expectedRevision 409/缺 source_ref 具名拒绝
  // 语义不变）；冲突回滚零写入。
  apiRoute('/case-schedule/confirm', ['POST'], async (request) => {
    const body = await readBody(request)
    db.exec('SAVEPOINT case_schedule_confirm')
    try {
      const reminder = links.confirmReminder(body)
      db.exec('RELEASE case_schedule_confirm')
      return json({ ok: true, reminder })
    } catch (error) {
      db.exec('ROLLBACK TO case_schedule_confirm')
      db.exec('RELEASE case_schedule_confirm')
      throw error
    }
  })
  // POST /hearings/override：人工改期/标记删除（CAS：expectedSourceKey 与当前
  // 抽取来源键不符 → 具名 hearing_override_conflict 零写入；刷新后人工值保留）。
  apiRoute('/hearings/override', ['POST'], async (request) => {
    const body = await readBody(request)
    return json(setHearingOverride(boardDb, String(body?.id ?? ''),
      { manualDate: body?.manualDate, manualDeleted: body?.manualDeleted === true },
      typeof body?.expectedSourceKey === 'string' ? body.expectedSourceKey : undefined))
  })
  // POST /hearings/clear-override：恢复抽取源值（清三列；幂等）。
  apiRoute('/hearings/clear-override', ['POST'], async (request) => {
    const body = await readBody(request)
    return json(clearHearingOverride(boardDb, String(body?.id ?? '')))
  })
  // GET /hearings/overrides：庭期覆盖状态与当前来源键映射（客户端贴『人工』徽标、
  // 携 expectedSourceKey 提交覆盖；上限 2000 条，超出按 start,id 取前段）。
  apiRoute('/hearings/overrides', ['GET', 'HEAD'], () => json({
    ok: true,
    items: boardDb.prepare(`SELECT id, revision, hearing_json, source_key, manual_date, manual_deleted
      FROM schedule_event WHERE kind='hearing' ORDER BY start, id LIMIT 2000`).all()
      .map(row => ({
        id: row.id,
        sourceKey: hearingRowSourceKey(row),
        manualDate: row.manual_date ?? null,
        manualDeleted: Number(row.manual_deleted ?? 0) === 1,
      })),
  }))
}
