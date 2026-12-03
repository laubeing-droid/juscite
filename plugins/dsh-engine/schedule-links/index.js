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
import { mountBoardFace } from './board.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-schedule-links'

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
export const inject = ['tools', 'connection', 'keychain']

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
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_case_reminders_case
      ON case_reminders(case_id, done);
    CREATE INDEX IF NOT EXISTS idx_case_reminders_due
      ON case_reminders(due_at);
  `)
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
    SELECT id, case_id, title, due_at, remind_minutes, note, done, legacy_id, created_at
      FROM case_reminders
  `
  const toReminder = (row) => row === undefined ? undefined : {
    id: row.id,
    case_id: row.case_id,
    title: row.title ?? '',
    due_at: row.due_at ?? '',
    remind_minutes: Number(row.remind_minutes ?? 0),
    note: row.note ?? '',
    done: Number(row.done ?? 0) === 1,
    legacy_id: row.legacy_id ?? '',
    created_at: row.created_at,
  }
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
     * @param {{ caseId?: string, case_id?: string, includeDone?: boolean,
     *   include_done?: boolean, limit?: number }} [input]
     */
    listReminders(input = {}) {
      const caseKey = str(input.caseId ?? input.case_id)
      const includeDone = input.includeDone === true || input.include_done === true
      const limit = Math.min(Math.max(Number(input.limit) || 100, 1), 500)
      const clauses = []
      const params = []
      if (caseKey !== '') {
        clauses.push('case_id = ?')
        params.push(caseKey)
      }
      if (!includeDone) clauses.push('done = 0')
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      return db.prepare(`${reminderSelect} ${where}
        ORDER BY (due_at = '') ASC, due_at ASC, created_at ASC LIMIT ?`)
        .all(...params, limit).map(toReminder)
    },

    /**
     * Create one case reminder. `due_at` is a free-form timestamp string
     * (`YYYY-MM-DD HH:mm` recommended); reminders are surfaced in the case
     * 日程 tab and by `reminder_list` — DSH 原生 schedule 仍是真正的定时投递器.
     * @param {{ caseId?: string, case_id?: string, title: string, dueAt?: string,
     *   due_at?: string, remindMinutes?: number, remind_minutes?: number,
     *   note?: string, legacyId?: string, legacy_id?: string }} input
     */
    createReminder(input = {}) {
      const caseKey = str(input.caseId ?? input.case_id)
      if (caseKey === '') throw scheduleLinksError('案件 id 不能为空', 400)
      const title = str(input.title)
      if (title === '') throw scheduleLinksError('提醒标题不能为空', 400)
      const dueAt = str(input.dueAt ?? input.due_at)
      const minutesRaw = Number(input.remindMinutes ?? input.remind_minutes ?? 0)
      const remindMinutes = Number.isFinite(minutesRaw) && minutesRaw > 0 ? Math.floor(minutesRaw) : 0
      const id = newId('reminder')
      db.prepare(`INSERT INTO case_reminders
        (id, case_id, title, due_at, remind_minutes, note, done, legacy_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(
        id, caseKey, title.slice(0, 200), dueAt, remindMinutes,
        str(input.note).slice(0, 1000), str(input.legacyId ?? input.legacy_id), nowIso(),
      )
      return getReminderRow(id)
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
      if (!existing.done) db.prepare('UPDATE case_reminders SET done = 1 WHERE id = ?').run(reminderId)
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
      const clauses = ["done = 0", "due_at <> ''"]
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

    /** Aggregate counts for the panel footer and `/state`. */
    stats() {
      const count = (sql) => Number(db.prepare(sql).get().n)
      return {
        links: count('SELECT COUNT(*) AS n FROM case_schedule_links'),
        cases: count('SELECT COUNT(DISTINCT case_id) AS n FROM case_schedule_links'),
        reminders: count('SELECT COUNT(*) AS n FROM case_reminders'),
        reminders_open: count('SELECT COUNT(*) AS n FROM case_reminders WHERE done = 0'),
      }
    },
  }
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
  mountBoardFace(ctx, config)
  const dbPath = resolveDbPath(config)
  const db = openScheduleLinksDatabase(dbPath)

  /** Resolve the native schedule service; never throws when it is absent. */
  const resolveSchedule = () => {
    try {
      if (typeof ctx.get === 'function') {
        const service = ctx.get('schedule')
        if (typeof service?.list === 'function') return service
      }
    } catch {}
    try {
      const service = ctx.schedule
      if (typeof service?.list === 'function') return service
    } catch {}
    return null
  }

  const links = createScheduleLinksService(db, resolveSchedule)

  // Engine-owned resources are released with this plugin fiber.
  ctx.effect(() => () => { try { db.close() } catch {} })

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
      '给某个案件建一条提醒（开庭、举证期限、缴费、会见等）。due_at 用「YYYY-MM-DD HH:mm」；'
      + 'remind_minutes 是提前提醒分钟数。提醒会出现在案件详情的「日程」页签与 reminder_list。'
      + '注意：真正的定时投递仍由 DSH 原生自动化任务负责，本工具只登记案件侧提醒。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      title: { type: 'string', required: true, description: '提醒标题，如「一审开庭」.' },
      due_at: { type: 'string', description: '到期时间，建议「YYYY-MM-DD HH:mm」.' },
      remind_minutes: { type: 'integer', description: '提前提醒分钟数，默认 0.' },
      note: { type: 'string', description: '备注（地点、承办法官等）.' },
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
        const status = Number(error?.scheduleLinksStatus) || 400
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
      limit: url.searchParams.get('limit') ?? undefined,
    })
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
  apiRoute('/reminders/done', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, reminder: links.completeReminder(body.id ?? body.reminder_id) })
  })
  apiRoute('/reminders/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(links.deleteReminder(body.id))
  })
}
