/**
 * Juscite schedule board — Host half (日程待办域搬迁 2026-11-25).
 *
 * 自 runtime 过渡件 juscite.schedule.board（M09 日程，C3 续批）语义逐函数移植；
 * runtime 模块与 /v1/juscite.schedule.board/* 6 条路由随搬迁退役（I-1 表行 −6），
 * 承接面 = 本件 6 条 G2 exact 路由（响应 JSON 逐字段保持 runtime 版）：
 *
 *   POST /api/juscite-schedule-links/events           建日程（title/start 必填、
 *                                                     负段拒绝[借 money.py 半开
 *                                                     段口径]）
 *   GET  /api/juscite-schedule-links/events?limit=    按 start 升序列表 {events,count}
 *   POST /api/juscite-schedule-links/events/update    改期/改题（body 传 id；G2
 *                                                     闭集无路径参数=动词路由，
 *                                                     #124 批1b 同款）
 *   POST /api/juscite-schedule-links/events/delete    删日程（body/query 传 id）
 *   POST /api/juscite-schedule-links/events/remind    到期判定+派发记账（去重账
 *                                                     持久化）
 *   GET  /api/juscite-schedule-links/deadline         期间算术（generic calendar
 *                                                     arithmetic；basis 具名
 *                                                     「新写（U-16…」判定依据
 *                                                     原样随迁）
 *
 * 存储（零数据迁移）：node:sqlite 直读直写 runtime 既有模块库文件
 *   <JUSCITE_DATA_DIR>/modules/juscite.schedule.board.db
 *   （schedule_event 主档 + reminder_dispatch 提醒去重账，DDL 与 runtime
 *   ScheduleStore 逐字一致；WAL；better-sqlite3↔node:sqlite 同文件互读写
 *   实测过=#124 批1a 先例）。定位链 config.boardDbPath > env
 *   JUSCITE_SCHEDULE_BOARD_DB > env JUSCITE_DATA_DIR（serve-entry 装配前注入
 *   ——#124 批1a 既有缝）；全链无着落 = 挂载期具名抛错 fail-closed，不静默
 *   开第二份数据面（cases 包 resolveRegistryPaths 同口径）。
 *
 * 提醒状态机（纯函数移植）：窗口 [start-lead, start+window]；windowKey 锚定
 * start（改期=新窗口可再提醒）；去重账持久化（opencode 版内存 Set 缺陷的修正
 * 落点，同 DB 重启后同窗口不重复派发）原样保留。
 *
 * 定时器（Config.reminder.mode）：缺省 'off'（无投递通道不默认开扫——fail-
 * closed，runtime 缺省原样）；'interval' 起插件内 setInterval 扫描+记账（unref
 * 不阻退出；dispose 清除）。只做判定+记账不假装投递——通知投递由壳按
 * host.notification capability 决定（分工注记原样随迁）。
 *
 * 错误面：RuntimeApiError 同语义具名面 {code,message}+HTTP status（validation_
 * error 400 / not_found 404；#124 批1b NamedApiError 先例同款）——本件为
 * runtime 读路由移植件，错误契约随原路形；本包既有 links/reminders 路由的
 * {ok,error} 面零触碰（器官禁令）。
 *
 * @module board
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { computeGenericRule } from './period.js'

/** 提醒调度缺省（runtime REMINDER_DEFAULTS 原样：mode off=fail-closed）。 */
export const REMINDER_DEFAULTS = Object.freeze({
  mode: 'off',
  intervalSeconds: 60,
  leadMinutes: 30,
  windowSeconds: 60,
})

/** 具名 API 错误（runtime RuntimeApiError 同语义：code + HTTP status）。 */
export class BoardApiError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

/** Resolve the board database path (config > env > JUSCITE_DATA_DIR). */
export function resolveBoardDbPath(config) {
  if (typeof config?.boardDbPath === 'string' && config.boardDbPath.trim() !== '') return config.boardDbPath
  const envDb = typeof process.env.JUSCITE_SCHEDULE_BOARD_DB === 'string' ? process.env.JUSCITE_SCHEDULE_BOARD_DB.trim() : ''
  if (envDb !== '') return envDb
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (dataDir !== '') return join(dataDir, 'modules', 'juscite.schedule.board.db')
  throw new BoardApiError(
    'storage_unresolved',
    'schedule board storage location unresolved: need config.boardDbPath / env JUSCITE_SCHEDULE_BOARD_DB / env JUSCITE_DATA_DIR'
      + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；'
      + '全链无着落=挂载期具名抛错 fail-closed，不静默开第二份数据面）',
    500,
  )
}

/**
 * Open (or create) the schedule-board database and its schema.
 * DDL 与 runtime ScheduleStore 逐字一致（零数据迁移）。
 * @param {string} dbPath - path to `juscite.schedule.board.db`.
 * @returns {DatabaseSync} the open writable database handle.
 */
export function openScheduleBoardDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(`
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
  `)
  return db
}

function clampLimit(raw) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 200
  return Math.min(Math.floor(n), 1000)
}

function rowToEvent(r) {
  return r === undefined ? undefined : {
    id: r.id,
    title: r.title,
    start: r.start,
    end: r.end,
    remindLeadMinutes: Number(r.remind_lead_minutes),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }
}

/* --------------------------------------------------------------- 纯函数核 ---- */

/** windowKey 锚定事件 start（同事件同窗口只提醒一次；改期=新窗口可再提醒）。 */
export function reminderWindowOf(ev, cfg) {
  const startMs = Date.parse(ev.start)
  const fromMs = startMs - ev.remindLeadMinutes * 60_000
  const toMs = startMs + cfg.windowSeconds * 1000
  return { fromMs, toMs, key: ev.start }
}

/** 提醒判定（host.notification capability 消费面形状；纯函数）。 */
export function evaluateReminder(ev, nowMs, cfg, alreadyDispatched) {
  const { fromMs, toMs } = reminderWindowOf(ev, cfg)
  const decision = {
    due: false,
    dispatched: alreadyDispatched,
    reason: alreadyDispatched ? 'already_dispatched' : nowMs < fromMs ? 'before_window' : nowMs > toMs ? 'after_window' : 'in_window',
    window: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() },
  }
  if (!alreadyDispatched && nowMs >= fromMs && nowMs <= toMs) {
    decision.due = true
    decision.dispatched = true
    decision.notification = {
      title: ev.title,
      body: `日程临近：${ev.title}（${ev.start}）`,
      eventId: ev.id,
      remindAt: new Date(nowMs).toISOString(),
    }
  }
  return decision
}

/** 日历算术：start + days 天（UTC day addition；零法律裁量，basis 具名判定依据）。 */
export function computeDeadline(start, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    throw new BoardApiError('validation_error', 'start must be an ISO date (YYYY-MM-DD)', 400)
  }
  if (!Number.isInteger(days) || days < 0 || days > 36500) {
    throw new BoardApiError('validation_error', 'days must be an integer in [0, 36500]', 400)
  }
  const base = new Date(`${start}T00:00:00Z`)
  if (Number.isNaN(base.getTime())) {
    throw new BoardApiError('validation_error', `start is not a valid calendar date: ${start}`, 400)
  }
  const deadline = new Date(base.getTime() + days * 86_400_000)
  return {
    start,
    deadline: deadline.toISOString().slice(0, 10),
    days,
    basis: {
      method: 'generic calendar arithmetic (UTC day addition)',
      legalApplicabilityVerified: false,
      namedBasis: '新写（U-16：legal-cn-cases lcr/fees.py=费用分位、lcr/money.py=金额算术，均无期间/期限计算面）；时段校验借 money.py 半开段口径',
    },
  }
}

/* ----------------------------------------------------------------- 服务核 ---- */

/**
 * Build the schedule-board service over one open database.
 * @param {DatabaseSync} db - handle from {@link openScheduleBoardDatabase}.
 */
export function createScheduleBoardService(db) {
  return {
    create(input) {
      // 借 money.py 半开段口径：end < start 即负段，拒绝（不猜、不换向）
      if (input.end !== undefined && input.end < input.start) {
        throw new BoardApiError('validation_error', `event end ${input.end} < start ${input.start} (half-open segment convention; negative segment rejected)`, 400)
      }
      const now = Date.now()
      const id = `evt_${randomUUID()}`
      db.prepare(
        `INSERT INTO schedule_event (id, title, start, end, remind_lead_minutes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, input.title, input.start, input.end ?? null, input.remindLeadMinutes ?? REMINDER_DEFAULTS.leadMinutes, now, now)
      return this.get(id)
    },

    get(id) {
      return rowToEvent(db.prepare('SELECT * FROM schedule_event WHERE id = ?').get(id))
    },

    list(opts = {}) {
      const limit = clampLimit(opts.limit)
      return db.prepare('SELECT * FROM schedule_event ORDER BY start ASC, id LIMIT ?').all(limit).map(rowToEvent)
    },

    update(id, patch) {
      const cur = this.get(id)
      if (!cur) return undefined
      const next = {
        title: patch.title ?? cur.title,
        start: patch.start ?? cur.start,
        end: patch.end === undefined ? cur.end : patch.end,
        remindLeadMinutes: patch.remindLeadMinutes ?? cur.remindLeadMinutes,
      }
      if (next.end !== null && next.end < next.start) {
        throw new BoardApiError('validation_error', `event end ${next.end} < start ${next.start} (half-open segment convention; negative segment rejected)`, 400)
      }
      db.prepare('UPDATE schedule_event SET title = ?, start = ?, end = ?, remind_lead_minutes = ?, updated_at = ? WHERE id = ?')
        .run(next.title, next.start, next.end, next.remindLeadMinutes, Date.now(), id)
      return this.get(id)
    },

    remove(id) {
      const r = db.prepare('DELETE FROM schedule_event WHERE id = ?').run(id)
      return Number(r.changes) > 0
    },

    /** 提醒去重账（持久化——opencode 版内存 Set 缺陷的修正落点）。 */
    hasDispatched(eventId, windowKey) {
      return !!db.prepare('SELECT 1 FROM reminder_dispatch WHERE event_id = ? AND window_key = ?').get(eventId, windowKey)
    },

    recordDispatch(eventId, windowKey) {
      db.prepare('INSERT OR IGNORE INTO reminder_dispatch (event_id, window_key, dispatched_at) VALUES (?, ?, ?)')
        .run(eventId, windowKey, Date.now())
    },

    dispatchCount() {
      return Number(db.prepare('SELECT COUNT(*) AS n FROM reminder_dispatch').get().n)
    },

    count() {
      return Number(db.prepare('SELECT COUNT(*) AS n FROM schedule_event').get().n)
    },

    close() {
      db.close()
    },
  }
}

/* --------------------------------------------------------------- 路由面 ---- */

/** 具名时间字段校验（POST/PATCH 共用；文案与 runtime 逐字）。 */
const isoDateTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v))
const leadMinutesOk = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1440

/**
 * Register the board face (6 G2 exact routes) + the reminder interval timer.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ boardDbPath?: string, reminder?: { mode?: string, intervalSeconds?: number,
 *   leadMinutes?: number, windowSeconds?: number } }} [config] - board 配置。
 */
export function mountBoardFace(ctx, config) {
  const db = openScheduleBoardDatabase(resolveBoardDbPath(config))
  const board = createScheduleBoardService(db)
  ctx.effect(() => () => { try { db.close() } catch {} })

  const cfg = {
    mode: config?.reminder?.mode === 'interval' ? 'interval' : REMINDER_DEFAULTS.mode,
    intervalSeconds: Number.isFinite(config?.reminder?.intervalSeconds)
      ? Math.min(Math.max(Math.floor(config.reminder.intervalSeconds), 30), 3600)
      : REMINDER_DEFAULTS.intervalSeconds,
    leadMinutes: Number.isFinite(config?.reminder?.leadMinutes)
      ? Math.min(Math.max(Math.floor(config.reminder.leadMinutes), 0), 1440)
      : REMINDER_DEFAULTS.leadMinutes,
    windowSeconds: Number.isFinite(config?.reminder?.windowSeconds)
      ? Math.min(Math.max(Math.floor(config.reminder.windowSeconds), 0), 600)
      : REMINDER_DEFAULTS.windowSeconds,
  }
  const decide = (ev, nowMs) => evaluateReminder(ev, nowMs, cfg, board.hasDispatched(ev.id, reminderWindowOf(ev, cfg).key))
  const remind = (ev) => {
    const decision = decide(ev, Date.now())
    if (decision.due) board.recordDispatch(ev.id, reminderWindowOf(ev, cfg).key)
    return decision
  }

  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
  /** 路由包装：BoardApiError → {code,message}+status（RuntimeApiError 同语义）。 */
  const boardRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-schedule-links${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof BoardApiError) {
          if (error.code === 'invalid_request') return json({ ok: false, error: error.message, code: 'invalid_request', retryable: false, action: 'check_request' }, 400)
          return json({ code: error.code, message: error.message }, error.status)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-schedule-links: /api/juscite-schedule-links${path}`)

  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { throw new BoardApiError('validation_error', 'request body must be valid JSON', 400) }
  }
  const q = (request, key) => new URL(request.url).searchParams.get(key)
  const bodyId = (body, request) => String(body?.id ?? q(request, 'id') ?? '')

  // Existing manual schedule dates; hearing ownership is declared only when its
  // structured business model is implemented, never inferred from a title.
  boardRoute('/notification-sources', ['GET', 'HEAD'], () => ({
    ok: true, available: { deadline: true, hearing: false },
    deadline: db.prepare('SELECT id,title,start FROM schedule_event ORDER BY start,id').all(), hearing: [],
  }))

  // POST /events 建日程 + GET /events?limit= 按 start 升序列表（双面合一条注册
  // =#124 批1a 先例；G2 柜台 duplicate 判 path 不分方法）。
  boardRoute('/events', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = await readBody(request)
      if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) {
        throw new BoardApiError('validation_error', 'event needs a non-empty string title', 400)
      }
      if (!isoDateTime(b.start)) throw new BoardApiError('validation_error', 'event start must be an ISO datetime string', 400)
      if (b.end !== undefined && b.end !== null && !isoDateTime(b.end)) {
        throw new BoardApiError('validation_error', 'event end must be an ISO datetime string', 400)
      }
      if (b.remindLeadMinutes !== undefined && !leadMinutesOk(b.remindLeadMinutes)) {
        throw new BoardApiError('validation_error', 'event remindLeadMinutes must be a number in [0, 1440]', 400)
      }
      return board.create({
        title: b.title,
        start: b.start,
        ...(typeof b.end === 'string' ? { end: b.end } : {}),
        ...(typeof b.remindLeadMinutes === 'number' ? { remindLeadMinutes: b.remindLeadMinutes } : {}),
      })
    }
    const events = board.list(q(request, 'limit') !== null ? { limit: Number(q(request, 'limit')) } : {})
    return { events, count: events.length }
  })

  // POST /events/update —— PATCH /events/:id 动词路由形（body 传 id；负段拒绝）。
  boardRoute('/events/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object') throw new BoardApiError('validation_error', 'patch body must be an object', 400)
    if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) {
      throw new BoardApiError('validation_error', 'event title must be a non-empty string', 400)
    }
    if (b.start !== undefined && !isoDateTime(b.start)) throw new BoardApiError('validation_error', 'event start must be an ISO datetime string', 400)
    if (b.remindLeadMinutes !== undefined && !leadMinutesOk(b.remindLeadMinutes)) {
      throw new BoardApiError('validation_error', 'event remindLeadMinutes must be a number in [0, 1440]', 400)
    }
    const updated = board.update(bodyId(b, request), {
      ...(typeof b.title === 'string' ? { title: b.title } : {}),
      ...(typeof b.start === 'string' ? { start: b.start } : {}),
      ...(b.end === null || typeof b.end === 'string' ? { end: b.end } : {}),
      ...(typeof b.remindLeadMinutes === 'number' ? { remindLeadMinutes: b.remindLeadMinutes } : {}),
    })
    if (!updated) throw new BoardApiError('not_found', `schedule event not found: ${bodyId(b, request)}`, 404)
    return updated
  })

  // POST /events/delete —— DELETE /events/:id 动词路由形（body/query 传 id）。
  boardRoute('/events/delete', ['POST'], async (request) => {
    const body = await readBody(request)
    const id = bodyId(body, request)
    if (!board.remove(id)) throw new BoardApiError('not_found', `schedule event not found: ${id}`, 404)
    return { deleted: id }
  })

  // POST /events/remind —— 到期判定 + 派发记账（去重账持久化）。
  boardRoute('/events/remind', ['POST'], async (request) => {
    const body = await readBody(request)
    const ev = board.get(bodyId(body, request))
    if (!ev) throw new BoardApiError('not_found', `schedule event not found: ${bodyId(body, request)}`, 404)
    return remind(ev)
  })

  // GET /deadline —— 期间算术（返回值具名判定依据原样随迁）。
  boardRoute('/deadline', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readBody(request)
      try { return { ok: true, result: computeGenericRule(body) } } catch (error) {
        if (error.status === 400) throw new BoardApiError(error.code, error.message, 400)
        throw error
      }
    }
    const start = q(request, 'start') ?? ''
    const daysRaw = Number(q(request, 'days'))
    return computeDeadline(start, daysRaw)
  })

  /* ---- interval 模式：插件内定时器扫描到期事件并记账（runtime 同缺省 off）。
   * 只做判定+记账不假装投递——通知投递由壳按 host.notification 决定。 ---- */
  let timer
  if (cfg.mode === 'interval') {
    timer = setInterval(() => {
      const now = Date.now()
      for (const ev of board.list({ limit: 1000 })) {
        const decision = decide(ev, now)
        if (decision.due) board.recordDispatch(ev.id, reminderWindowOf(ev, cfg).key)
      }
    }, cfg.intervalSeconds * 1000)
    timer.unref?.()
    ctx.effect(() => () => { clearInterval(timer) })
  }

  // timer() 访问器：探针自证定时器生命周期（runtime ScheduleModuleHandle.timer
  // 同款先例）。
  return { board, cfg, timer: () => timer }
}
