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
import { mountCalendarFace } from './calendar.js'

/** 提醒调度缺省（runtime REMINDER_DEFAULTS 原样：mode off=fail-closed）。 */
export const REMINDER_DEFAULTS = Object.freeze({
  mode: 'off',
  intervalSeconds: 60,
  leadMinutes: 30,
  windowSeconds: 60,
})

/** P08-W02（K0180）提醒八类闭集（词表而非八个计算器；A0429 解析 kind 与 /reminders/categories 同源单定义）。 */
export const REMINDER_CATEGORIES = Object.freeze(['开庭', '财产保全到期', '举证到期', '上诉期到期', '诉讼时效到期', '缴费', '补正/材料提交', '其他'])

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
  db.exec('PRAGMA busy_timeout = 5000')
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
  const columns = new Set(db.prepare('PRAGMA table_info(schedule_event)').all().map(row => row.name))
  for (const [name, type] of Object.entries({ kind: "TEXT NOT NULL DEFAULT 'event'", case_id: 'TEXT', node_id: 'TEXT',
    status: "TEXT NOT NULL DEFAULT 'queued'", due_date: 'TEXT', description: "TEXT NOT NULL DEFAULT ''", calculation_json: 'TEXT', revision: 'INTEGER NOT NULL DEFAULT 1',
    hearing_json: 'TEXT', ical_uid: 'TEXT', source_id: 'TEXT', calendar_json: 'TEXT', assignee: "TEXT NOT NULL DEFAULT ''", event_type: "TEXT NOT NULL DEFAULT ''", assignee_label: "TEXT NOT NULL DEFAULT ''", origin_json:'TEXT', origin_key:'TEXT' })) {
    if (!columns.has(name)) db.exec(`ALTER TABLE schedule_event ADD COLUMN ${name} ${type}`)
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS origin_unique ON schedule_event(origin_key);
    CREATE UNIQUE INDEX IF NOT EXISTS deadline_node_unique ON schedule_event(case_id,node_id) WHERE kind='deadline' AND node_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS audit_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject TEXT,payload_json TEXT,created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS hearing_calendar_uid ON schedule_event(ical_uid) WHERE kind='hearing';
    CREATE UNIQUE INDEX IF NOT EXISTS external_calendar_uid ON schedule_event(source_id,ical_uid) WHERE kind='external';`)
  // P08-W02（A0423）：通道投递账（母本 doc-worker reminder_deliveries 状态转移薄译为同库
  // SQLite）：queued/sent/viewed 及时间戳；window_key 沿 reminderWindowOf 的 key
  // （锚定 start，改期=新窗口可再投），同窗同通道唯一性由主键保证。投递账与
  // reminder_dispatch 去重账并存：delivery=通道账（摘要/已读口径），dispatch=窗口账。
  db.exec(`CREATE TABLE IF NOT EXISTS reminder_delivery(
    event_id TEXT NOT NULL,
    window_key TEXT NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    queued_at INTEGER NOT NULL,
    sent_at INTEGER,
    viewed_at INTEGER,
    PRIMARY KEY(event_id,window_key,channel)
  );
  CREATE TABLE IF NOT EXISTS schedule_meta(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS calendar_feed_tokens(
    token TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    scope TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_used TEXT,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS calendar_version_log(
    version INTEGER PRIMARY KEY,
    event_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  INSERT OR IGNORE INTO schedule_meta(key,value) VALUES('calendar_version','0');`)
  return db
}

/** P08-W03 (A0537): Monotonic persistent calendar version cursor. */
export function getCalendarVersion(db) {
  const row = db.prepare("SELECT value FROM schedule_meta WHERE key='calendar_version'").get()
  return row ? Number(row.value) || 0 : 0
}

export function bumpCalendarVersion(db, { eventId = '', kind = 'event', deleted = false } = {}) {
  db.prepare("INSERT OR IGNORE INTO schedule_meta(key,value) VALUES('calendar_version','0')").run()
  db.prepare("UPDATE schedule_meta SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE key='calendar_version'").run()
  const version = getCalendarVersion(db)
  if (eventId) {
    db.prepare('INSERT OR REPLACE INTO calendar_version_log(version,event_id,kind,deleted,created_at) VALUES(?,?,?,?,?)')
      .run(version, String(eventId), String(kind), deleted ? 1 : 0, Date.now())
  }
  return version
}

/**
 * P08-W03 (A0537): Delta query adhering to court-directory knownVersion/unchanged/truncated contract.
 * - Missing/stale afterVersion (< currentVersion / 2 or negative) or changed scope/filter -> fullSnapshot:true
 * - Same version + same scopeKey + same queryKey -> unchanged:true
 * - Otherwise returns deterministic upserts + removedIds (including items moved out of window) + nextVersion
 */
export function queryCalendarDelta(db, {
  from = null,
  to = null,
  afterVersion = null,
  scopeKey = 'default',
  lastScopeKey = null,
  queryKey = '',
  lastQueryKey = null,
  limit = 200,
  authorizedCaseIds = null,
} = {}) {
  const currentVersion = getCalendarVersion(db)
  const cap = Math.max(1, Math.min(1000, Number(limit) || 200))
  const inWindow = (row) => {
    const day = String(row.due_date || row.start || '').slice(0, 10)
    if (from && day && day < from) return false
    if (to && day && day > to) return false
    return true
  }
  const allowed = (row) => {
    if (!authorizedCaseIds) return true
    if (!row.case_id) return true
    return authorizedCaseIds.has(row.case_id)
  }
  const allRows = db.prepare('SELECT * FROM schedule_event ORDER BY start, id').all()
  const matching = allRows.filter(r => r.status !== 'cancelled' && allowed(r) && inWindow(r))
  const toDto = (r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    start: r.start,
    end: r.end,
    dueDate: r.due_date || null,
    status: r.status,
    caseId: r.case_id || null,
    revision: Number(r.revision || 1),
    uid: r.ical_uid || null,
  })

  const scopeChanged = lastScopeKey !== null && lastScopeKey !== scopeKey
  const queryChanged = lastQueryKey !== null && lastQueryKey !== queryKey
  const parsedAfter = afterVersion === null || afterVersion === undefined || afterVersion === '' ? null : Number(afterVersion)
  const tooOld = parsedAfter === null || !Number.isInteger(parsedAfter) || parsedAfter < 0 || (currentVersion > 10 && parsedAfter < Math.floor(currentVersion / 2))

  if (scopeChanged || queryChanged || tooOld) {
    const truncated = matching.length > cap
    return {
      fullSnapshot: true,
      unchanged: false,
      reason: scopeChanged ? 'scope_changed' : queryChanged ? 'filter_changed' : 'cursor_missing_or_stale',
      upserts: matching.slice(0, cap).map(toDto),
      removedIds: [],
      nextVersion: currentVersion,
      truncated,
      clearCache: scopeChanged,
    }
  }
  if (parsedAfter === currentVersion) {
    return {
      fullSnapshot: false,
      unchanged: true,
      upserts: [],
      removedIds: [],
      nextVersion: currentVersion,
      truncated: false,
      clearCache: false,
    }
  }
  const logs = db.prepare('SELECT * FROM calendar_version_log WHERE version>? AND version<=? ORDER BY version ASC').all(parsedAfter, currentVersion)
  const changedIds = [...new Set(logs.map(l => l.event_id))]
  const byId = new Map(allRows.map(r => [r.id, r]))
  const upserts = []
  const removedIds = []
  for (const id of changedIds) {
    const row = byId.get(id)
    if (!row || row.status === 'cancelled' || !allowed(row) || !inWindow(row)) {
      removedIds.push(id)
    } else {
      upserts.push(toDto(row))
    }
  }
  const truncated = upserts.length > cap
  return {
    fullSnapshot: false,
    unchanged: false,
    upserts: upserts.slice(0, cap),
    removedIds,
    nextVersion: truncated ? parsedAfter : currentVersion,
    truncated,
    clearCache: false,
  }
}

/** P08-W03 (A0430): Revocable, expiring read-only ICS feed token lifecycle (element-templates CalendarFeedToken semantics). */
export function issueFeedToken(db, { owner = 'local', scope = 'all', ttlDays = 90 } = {}) {
  const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '')
  const now = Date.now()
  const expiresAt = new Date(now + Number(ttlDays) * 86_400_000).toISOString()
  db.prepare('INSERT INTO calendar_feed_tokens(token,owner,scope,expires_at,last_used,revoked,created_at) VALUES(?,?,?,?,NULL,0,?)')
    .run(token, String(owner), String(scope), expiresAt, now)
  return {
    token,
    owner: String(owner),
    scope: String(scope),
    expiresAt,
    path: `/api/juscite-schedule-links/calendar-feed/content?token=${token}`,
    offlineNote: '应用关闭时订阅源离线，不提供云端常驻。',
  }
}

export function rotateFeedToken(db, { owner = 'local', scope = 'all', ttlDays = 90 } = {}) {
  db.prepare('UPDATE calendar_feed_tokens SET revoked=1 WHERE owner=? AND scope=? AND revoked=0').run(String(owner), String(scope))
  return issueFeedToken(db, { owner, scope, ttlDays })
}

export function revokeFeedToken(db, token) {
  const res = db.prepare('UPDATE calendar_feed_tokens SET revoked=1 WHERE token=?').run(String(token || ''))
  return { revoked: res.changes > 0 }
}

export function verifyFeedToken(db, token, { requiredScope = null, nowMs = Date.now() } = {}) {
  if (!token || typeof token !== 'string') return { ok: false, status: 401, code: 'feed_token_missing' }
  const row = db.prepare('SELECT * FROM calendar_feed_tokens WHERE token=?').get(token)
  if (!row) return { ok: false, status: 401, code: 'feed_token_invalid' }
  if (row.revoked) return { ok: false, status: 403, code: 'feed_token_revoked' }
  if (Date.parse(row.expires_at) <= nowMs) return { ok: false, status: 403, code: 'feed_token_expired' }
  if (requiredScope && row.scope !== 'all' && row.scope !== requiredScope) return { ok: false, status: 403, code: 'feed_scope_denied' }
  db.prepare('UPDATE calendar_feed_tokens SET last_used=? WHERE token=?').run(new Date(nowMs).toISOString(), token)
  return { ok: true, owner: row.owner, scope: row.scope, expiresAt: row.expires_at }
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

/* ------------------------------------------------ 提醒文本解析（A0429 纯叶） -- */
// element-templates element-templatesHybridSystem backend/apps/reminders/services/reminder_parser_service.py
// parse_reminders_from_text（MIT）转写为 JS 纯解析叶：只认绝对日期/时间＋上下文
// span＋八类候选。改口两处（施工单口径，母本缺陷不随迁）：
// ① 无时间 time=null（母本默认 09:00——「未指定时间不静默设 9 点」）；
// ② 同一日期命中多个时间词各出一候选、去重键=日期+时间+span（母本按纯日期去重
//    会把「同日9点开庭/15点会见」吃成一条）。不写 schedule_event；确认入日程由
//    调用方复用现有 POST /events。相对日期（下周三等）不在绝对日期正则内，不猜。

/** 绝对日期（YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD / YYYY年MM月DD日）。 */
const REMINDER_DATE_RE = /(\d{4}[年/.\-]\d{1,2}[月/.\-]\d{1,2}[日]?)/gu
/** 时间词（上午9点 / 下午3点半 / 15时30分 / 9:30 等）；g 供 matchAll 逐词出候选。 */
const REMINDER_TIME_RE = /(上午|下午|晚间|晚上|凌晨|早上)?\s*(\d{1,2})\s*[点时：:]\s*(\d{1,2})?\s*(分|半)?/gu
/** 关键词 → 八类候选（顺序敏感：先匹配更具体关键词；element-templates KEYWORD_TYPE_MAP 顺序原样）。 */
const REMINDER_KEYWORD_KINDS = Object.freeze([
  ['开庭', '开庭'], ['庭审', '开庭'], ['传票', '开庭'],
  ['保全到期', '财产保全到期'], ['保全期限', '财产保全到期'], ['财产保全', '财产保全到期'],
  ['举证期限', '举证到期'], ['举证', '举证到期'], ['证据交换', '举证到期'],
  ['上诉期限', '上诉期到期'], ['上诉', '上诉期到期'],
  ['时效到期', '诉讼时效到期'], ['诉讼时效', '诉讼时效到期'], ['时效', '诉讼时效到期'],
  ['缴费期限', '缴费'], ['缴费', '缴费'], ['交费', '缴费'], ['交纳', '缴费'],
  ['补正期限', '补正/材料提交'], ['补正', '补正/材料提交'], ['提交期限', '补正/材料提交'], ['提交', '补正/材料提交'],
])

/** 规范化日期串 → 真实日历日 ISO（2026-02-30 这类串具名拒，本仓 trueDate 同口径）。 */
function parseReminderDate(raw) {
  const text = raw.replace(/\s+/g, '')
  for (const re of [/^(\d{4})-(\d{1,2})-(\d{1,2})$/, /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/, /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/, /^(\d{4})年(\d{1,2})月(\d{1,2})日?$/]) {
    const m = re.exec(text)
    if (!m) continue
    const month = Number(m[2]), day = Number(m[3])
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    const iso = `${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    if (new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) !== iso) return null
    return iso
  }
  return null
}

/** 时间词命中 → HH:MM（上下午/凌晨换算与「半」=30 分沿element-templates母本）；无效返回 null。 */
function reminderTimeOf(match) {
  let hour = Number(match[2])
  if (!Number.isFinite(hour)) return null
  const period = match[1] || ''
  if (['下午', '晚间', '晚上'].includes(period) && hour < 12) hour += 12
  else if (period === '凌晨' && hour === 12) hour = 0
  let minute = 0
  if (match[4] === '半') minute = 30
  else if (match[3] !== undefined) minute = Number(match[3]) || 0
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** 日期/时间词所在句子片段（前后 30 半径＋句子边界；返回原文与原文内索引）。 */
function reminderSpanOf(text, start, end) {
  const radius = 30
  let spanStart = Math.max(0, start - radius)
  let spanEnd = Math.min(text.length, end + radius)
  for (let i = start - 1; i >= Math.max(0, start - radius * 2); i--) {
    if ('。\n；;！!？?'.includes(text[i])) { spanStart = i + 1; break }
  }
  for (let i = end; i < Math.min(text.length, end + radius * 2); i++) {
    if ('。\n；;！!？?'.includes(text[i])) { spanEnd = i + 1; break }
  }
  return { text: text.slice(spanStart, spanEnd).trim(), spanStart, spanEnd }
}

/**
 * 从材料文本解析提醒候选（纯函数，不读库不写库）。
 * 返回 { candidates: [{date,time,title,spanStart,spanEnd,kind}], unparsed: [...] }：
 * time=null 表示未指定时间（可全天，不静默设 9 点）；kind ∈ 八类闭集；unparsed
 * 明确列出命中日期格式但无法构成真实日历日的片段（2026-02-30 这类）。
 */
export function parseReminderCandidates(text) {
  if (typeof text !== 'string' || text.trim() === '') return { candidates: [], unparsed: [] }
  const candidates = []
  const unparsed = []
  const seen = new Set()
  for (const match of text.matchAll(REMINDER_DATE_RE)) {
    const raw = match[1]
    const date = parseReminderDate(raw)
    const dateStart = match.index
    const dateEnd = dateStart + raw.length
    if (date === null) {
      unparsed.push({ text: raw, index: dateStart, reason: '命中日期格式但不是真实日历日期（2026-02-30 这类串不猜测、不入候选）' })
      continue
    }
    // 日期后 40 字符内的全部时间词各出一候选（同日 9 点开庭/15 点会见两候选完整保留）
    const window = text.slice(dateEnd, Math.min(text.length, dateEnd + 40))
    const timeMatches = [...window.matchAll(REMINDER_TIME_RE)]
    if (timeMatches.length === 0) {
      const span = reminderSpanOf(text, dateStart, dateEnd)
      const kind = REMINDER_KEYWORD_KINDS.find(([word]) => span.text.includes(word))?.[1] ?? '其他'
      const key = `${date}||${span.spanStart}|${span.spanEnd}`
      if (!seen.has(key)) {
        seen.add(key)
        candidates.push({ date, time: null, title: `${kind}：${span.text.length > 80 ? span.text.slice(0, 80) + '…' : span.text}`, spanStart: span.spanStart, spanEnd: span.spanEnd, kind })
      }
      continue
    }
    for (const tm of timeMatches) {
      const time = reminderTimeOf(tm)
      if (time === null) continue
      const timeStart = dateEnd + tm.index
      const timeEnd = timeStart + tm[0].length
      // 第一个时间词的 span 含日期；后续时间词的 span 为各自小句（上下文半径同 30）
      const span = tm === timeMatches[0]
        ? reminderSpanOf(text, dateStart, timeEnd)
        : reminderSpanOf(text, timeStart, timeEnd)
      const kind = REMINDER_KEYWORD_KINDS.find(([word]) => span.text.includes(word))?.[1] ?? '其他'
      // A0429 改口：按日期+时间+span 去重（不按纯日期——同日两事项两候选）
      const key = `${date}|${time}|${span.spanStart}|${span.spanEnd}`
      if (seen.has(key)) continue
      seen.add(key)
      candidates.push({ date, time, title: `${kind}：${span.text.length > 80 ? span.text.slice(0, 80) + '…' : span.text}`, spanStart: span.spanStart, spanEnd: span.spanEnd, kind })
    }
  }
  return { candidates, unparsed }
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
      return rowToEvent(db.prepare("SELECT * FROM schedule_event WHERE id = ? AND kind='event'").get(id))
    },

    list(opts = {}) {
      const limit = clampLimit(opts.limit)
      return db.prepare("SELECT * FROM schedule_event WHERE kind='event' ORDER BY start ASC, id LIMIT ?").all(limit).map(rowToEvent)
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
      db.prepare('UPDATE schedule_event SET title = ?, start = ?, end = ?, remind_lead_minutes = ?, updated_at = ?, revision=revision+1 WHERE id = ?')
        .run(next.title, next.start, next.end, next.remindLeadMinutes, Date.now(), id)
      return this.get(id)
    },

    remove(id) {
      const r = db.prepare("DELETE FROM schedule_event WHERE id = ? AND kind='event'").run(id)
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
      return Number(db.prepare("SELECT COUNT(*) AS n FROM schedule_event WHERE kind='event'").get().n)
    },

    close() {
      db.close()
    },
  }
}

const dayKey = (now = new Date()) => new Date(now.getTime()+28800000).toISOString().slice(0,10)
const trueDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value
const deadlineError = (code, message, status = 400) => new BoardApiError(code, message, status)

/** Two existing owners, only through their authenticated local HTTP contracts. */
async function boardOwnerRead(config, request, path, stepUp = false, body) {
  let url
  try { url = new URL(path, config?.baseUrl || process.env.JUSCITE_RUNTIME_URL || request.url) }
  catch { throw deadlineError('capability_unavailable', '期限来源尚未就绪', 503) }
  if (url.protocol !== 'http:' || url.username || url.password || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw deadlineError('capability_unavailable', '期限来源必须是本机运行时', 503)
  const token = process.env.JUSCITE_RUNTIME_TOKEN || '', cookie = request?.headers.get('cookie') || ''
  let response
  try {
    response = await fetch(url, { ...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers: { ...(body?{'content-type':'application/json'}:{}), ...(token ? { authorization: 'Bearer ' + token } : {}), ...(cookie ? { cookie } : {}), ...(stepUp ? { 'x-juscite-step-up': '1' } : {}) }, redirect: 'error', signal: AbortSignal.any([request.signal,AbortSignal.timeout(20000)]) })
  } catch { throw deadlineError('capability_unavailable', '期限来源暂不可读取', 503) }
  let value
  try { value = await response.json() } catch { throw deadlineError('capability_unavailable', '期限来源响应无法读取', 503) }
  if(response.status===401||response.status===403)throw deadlineError(value?.error==='access_step_up_required'?'access_step_up_required':'access_login_required',value?.error==='access_step_up_required'?'请重新验证身份后继续日历操作':'请先登录，再读取日程来源',response.status)
  const reason = typeof value?.error === 'string' ? value.error : value?.error?.message || value?.message || ''
  if (!response.ok && path.startsWith('/v1/juscite.deadline.law/calendar') && reason.includes('HOLIDAY_YEAR_UNKNOWN')) {
    throw deadlineError('deadline_calendar_unknown', `${url.searchParams.get('year')} 年节假日数据尚未发布或未纳入当前拥有者，请补齐后重新预览`, 409)
  }
  if (!response.ok || value?.ok === false) throw deadlineError(response.status === 404 ? 'not_found' : 'capability_unavailable', '期限来源不可用；未作日期推测', [404,409].includes(response.status)?response.status:503)
  return value
}

/** Structured deadlines live in the SAME schedule_event table, never the case owner. */
import {loadYearPack} from './calendar-data.js'
export function createDeadlineService(db, { readCalendarYear, readCase, now = () => new Date() } = {}) {
  const get = id => {
    const row = db.prepare("SELECT * FROM schedule_event WHERE kind='deadline' AND id=?").get(id)
    return row ? { id: row.id, title: row.title, kind: 'deadline', caseId: row.case_id, nodeId: row.node_id,
      assignee:row.assignee,principalId:row.assignee,assigneeName:row.assignee_label,type:row.event_type,origin:JSON.parse(row.origin_json||'null'),dueDate: row.due_date, status: row.status, description: row.description, calculation: row.calculation_json ? JSON.parse(row.calculation_json) : null,
      revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at,
      remainingDays: row.status === 'queued' ? Math.round((Date.parse(row.due_date + 'T00:00:00Z') - Date.parse(dayKey(now()) + 'T00:00:00Z')) / 86400000) : null } : undefined
  }
  const requireLink = async (input, request) => {
    const caseId = typeof input.caseId === 'string' && input.caseId.trim() ? input.caseId.trim() : null
    const nodeId = typeof input.nodeId === 'string' && input.nodeId.trim() ? input.nodeId.trim() : null
    if (nodeId && !caseId) throw deadlineError('validation_error', '程序节点必须指定所属案件')
    if (caseId) {
      const result = await readCase(caseId, request)
      if (result?.case?.id !== caseId) throw deadlineError('not_found', '关联案件不存在', 404)
      if (nodeId && !result.nodes?.some(node => node.id === nodeId && node.caseId === caseId)) throw deadlineError('not_found', '该案件中不存在关联程序节点', 404)
    }
    return { caseId, nodeId }
  }
  const calculate = async (input, request) => {
    if (!trueDate(input?.start)) throw deadlineError('validation_error', '起算日必须是真实日历日期')
    if (!trueDate(input.applicableOn)) throw deadlineError('validation_error', '请明确填写规则复核的适用时点')
    if (typeof input.rule?.law !== 'string' || !input.rule.law.trim()) throw deadlineError('deadline_rule_unknown', '缺少具体规则依据，不能自动给出法律期限', 409)
    const rule = Object.fromEntries(['name','cat','unit','n','from','skip','law','desc'].filter(key => input.rule[key] !== undefined).map(key => [key, input.rule[key]]))
    const country=input.country??'CN', region=input.region===''?null:input.region??null
    const calendars = [], holidays = [], makeup = [], loaded = new Set()
    const needsCalendar = rule.unit === 'work_day' || rule.skip !== false
    const startYear = Number(input.start.slice(0, 4))
    const addYear = async year => {
      const value = await loadYearPack(country,region,year,(c,r,y)=>readCalendarYear(c,r,y,request))
      if(value.reason==='REGION_PACK_UNKNOWN')throw deadlineError('REGION_PACK_UNKNOWN','国家或地区无相应日历包，不能替代',409)
      if (value?.available !== true || value.year !== year || typeof value.calendar_version !== 'string' || !value.calendar_version
        || !Array.isArray(value.holidays) || !Array.isArray(value.makeup) || !value.source) throw deadlineError('deadline_calendar_unknown', `${year} 年完整节假日数据不可用，不能按空日历推算`, 409)
      for (const [kind, values] of [['holidays', holidays], ['makeup', makeup]]) for (const row of value[kind]) {
        if (!trueDate(row.date) || Number(row.date.slice(0, 4)) !== year) throw deadlineError('deadline_calendar_unknown', '年度日历含不适用日期，已拒绝推算', 409)
        values.push(row.date)
      }
      calendars.push({ year, country,region, version: value.calendar_version, source: value.source }); loaded.add(year)
    }
    if (needsCalendar) await addYear(startYear)
    let result
    for (;;) {
      try { result = computeGenericRule({ start: input.start, rule, holidays, makeup }) }
      catch (error) { if (error.status === 400) throw deadlineError(error.code, error.message); throw error }
      if (!trueDate(result.due)) throw deadlineError('validation_error', '计算结果超出支持的日期范围')
      const lastYear = Number(result.due.slice(0, 4))
      if (!needsCalendar || loaded.has(lastYear)) break
      for (let year = startYear; year <= lastYear; year++) if (!loaded.has(year)) await addYear(year)
    }
    return { input: { country,region,start: input.start, applicableOn: input.applicableOn, rule }, result, calendars,
      legalApplicabilityVerified: false, reviewRequired: true, applicability: '具体规则和起算事实须由经办人复核；本服务不自动认定法定期限。' }
  }
  const audit = (kind, id, payload) => {
    const version = bumpCalendarVersion(db, { eventId: id, kind, deleted: payload?.after?.status === 'cancelled' || payload?.deleted === true })
    db.prepare('INSERT INTO audit_events(id,kind,subject,payload_json,created_at) VALUES(?,?,?,?,?)')
      .run('aud_' + randomUUID(), kind, id, JSON.stringify({ ...payload, version, deleted: payload?.after?.status === 'cancelled' || payload?.deleted === true }), now().getTime())
  }
  return {
    get,
    async preview(input, request) { await requireLink(input, request); return calculate(input, request) },
    list(options = {},cases) {
      const terms = ["kind='deadline'"], args = [], today = dayKey(now())
      for (const [key, column] of [['caseId','case_id'], ['nodeId','node_id']]) if (options[key]) { terms.push(column + '=?'); args.push(options[key]) }
      if (options.status && options.status !== 'all') { terms.push('status=?'); args.push(options.status) }
      else if (!options.status) terms.push("status!='cancelled'")
      addFilters(terms,args,options,'deadline',cases)
      if (options.window === 'overdue') { terms.push("status='queued' AND due_date<?"); args.push(today) }
      if (options.window === 'seven') { terms.push("status='queued' AND due_date>=? AND due_date<=?"); args.push(today, new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0,10)) }
      const where = terms.join(' AND '), total = Number(db.prepare('SELECT COUNT(*) n FROM schedule_event WHERE ' + where).get(...args).n)
      const pageSize = Math.min(100, Math.max(1, Number(options.pageSize) || 20)), page = Math.max(1, Number(options.page) || 1)
      const ids = db.prepare(`SELECT id FROM schedule_event WHERE ${where} ORDER BY (status!='queued'),due_date,id LIMIT ? OFFSET ?`).all(...args, pageSize, (page-1)*pageSize)
      return { ok: true, deadlines: ids.map(row => withCase(get(row.id),cases)), total, page, pageSize, asOf: today }
    },
    async save(input, request, origin) {
      if (typeof input?.title !== 'string' || !input.title.trim()) throw deadlineError('validation_error', '期限标题不能为空')
      const link = await requireLink(input, request)
      let calculation = null, dueDate
      if (input.mode === 'computed') {
        if(input.reviewedInput && (input.reviewedInput.country!==(input.computation?.country??'CN')||input.reviewedInput.region!==(input.computation?.region||null)))throw deadlineError('deadline_review_required','地区变更，请重新预览',409)
        calculation = await calculate(input.computation, request)
        if (input.confirmed !== true || input.reviewedDue !== calculation.result.due || JSON.stringify(input.reviewedInput) !== JSON.stringify(calculation.input)
          || JSON.stringify(input.reviewedCalendars) !== JSON.stringify(calculation.calendars)) throw deadlineError('deadline_review_required', '请重新核对当前计算结果和日历版本，再确认保存', 409)
        dueDate = calculation.result.due
        calculation = { ...calculation, reviewRequired: false, confirmation: { confirmedAt: now().toISOString(), declaration: '用户已复核所填规则、起算事实和当前预览', legalApplicabilityCertified: false } }
      } else if (input.mode === 'manual') {
        if (!trueDate(input.dueDate)) throw deadlineError('validation_error', '登记日期必须是真实日历日期')
        dueDate = input.dueDate
      } else throw deadlineError('validation_error', '请选择人工登记或期间推算')
      db.exec('BEGIN IMMEDIATE')
      try {
        const previous = input.id ? get(input.id) : undefined
        if (input.id && !previous) throw deadlineError('not_found', '期限不存在', 404)
        if (previous && input.expectedRevision !== previous.revision) throw deadlineError('conflict', '期限已被修改，请刷新后重新复核', 409)
        const originKey=origin&&JSON.stringify([link.caseId,origin.materialId,...(origin.assetKey?[origin.assetKey,origin.page,origin.segment,origin.occurrence]:[origin.revision,origin.page,origin.offset,origin.end])])
        if(previous?.origin&&previous.caseId!==link.caseId)throw deadlineError('conflict','不得移动已绑定来源的期限',409)
        if(origin){
          if(input.id)throw deadlineError('conflict','不能用候选覆盖已有记录',409)
          let existing=db.prepare("SELECT id FROM schedule_event WHERE origin_key=?").get(originKey)
          if(origin.release){
            const matches=db.prepare("SELECT id FROM schedule_event WHERE kind='deadline' AND case_id=? AND status!='cancelled' AND json_extract(origin_json,'$.assetKey')=?").all(link.caseId,origin.assetKey)
            if(!matches.length&&input.releaseId){
              const closed=get(input.releaseId)
              if(closed?.caseId===link.caseId&&closed.status==='cancelled'&&closed.origin?.assetKey===origin.assetKey){
                db.exec('COMMIT');return {ok:true,deadline:closed,preserved:true}
              }
            }
            if(matches.length!==1||input.releaseId!==matches[0].id)throw deadlineError('review_required','请核对唯一关联的保全记录及版本',409)
            const before=get(matches[0].id)
            if(before.revision!==input.releaseRevision)throw deadlineError('conflict','原保全已修改，请重读',409)
            db.prepare("UPDATE schedule_event SET status='cancelled',revision=revision+1,updated_at=? WHERE id=?").run(now().getTime(),before.id)
            const deadline=get(before.id)
            audit('preservation.release',before.id,{before,after:deadline,origin,reason:'人工核对解除材料，仅取消提醒：'+origin.quote})
            db.exec('COMMIT');return {ok:true,deadline,created:false}
          }
          if(existing){
            const before=get(existing.id)
            if(origin.assetKey&&before.origin?.revision!==origin.revision&&before.status==='queued'&&
                !db.prepare("SELECT 1 FROM audit_events WHERE subject=? AND kind IN ('deadline.update','deadline.state','preservation.release')").get(existing.id)){
              db.prepare("UPDATE schedule_event SET start=?,due_date=?,origin_json=?,revision=revision+1,updated_at=? WHERE id=?")
                .run(dueDate,dueDate,JSON.stringify(origin),now().getTime(),existing.id)
              const deadline=get(existing.id)
              audit('preservation.reconfirm',existing.id,{before,after:deadline})
              db.exec('COMMIT');return {ok:true,deadline,created:false}
            }
            db.exec('COMMIT');return {ok:true,deadline:before,created:false,preserved:true}
          }
        }
        if (link.nodeId) {
          const existing = db.prepare("SELECT id FROM schedule_event WHERE kind='deadline' AND case_id=? AND node_id=?").get(link.caseId, link.nodeId)
          if (existing && existing.id !== previous?.id) {
            if (previous) throw deadlineError('conflict', '该程序节点已有期限，请打开原记录复核', 409)
            db.exec('COMMIT'); return { ok: true, deadline: get(existing.id), created: false, preserved: true }
          }
        }
        const id = previous?.id || 'dl_' + randomUUID(), time = now().getTime()
        if (previous) db.prepare("UPDATE schedule_event SET title=?,start=?,due_date=?,case_id=?,node_id=?,description=?,calculation_json=?,revision=revision+1,updated_at=? WHERE id=? AND kind='deadline'")
          .run(input.title.trim(), dueDate, dueDate, link.caseId, link.nodeId, typeof input.description === 'string' ? input.description : '', calculation ? JSON.stringify(calculation) : null, time, id)
        else db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,case_id,node_id,status,due_date,description,calculation_json,revision) VALUES(?,?,?,0,?,?,'deadline',?,?,'queued',?,?,?,1)")
          .run(id,input.title.trim(),dueDate,time,time,link.caseId,link.nodeId,dueDate,typeof input.description === 'string' ? input.description : '',calculation ? JSON.stringify(calculation) : null)
        classify(db,id,input,previous)
        if(origin)db.prepare('UPDATE schedule_event SET origin_json=?,origin_key=? WHERE id=?').run(JSON.stringify(origin),originKey,id)
        const deadline = get(id)
        audit(previous ? 'deadline.update' : 'deadline.create', id, { before: previous || null, after: deadline })
        db.exec('COMMIT'); return { ok: true, deadline, created: !previous }
      } catch (error) { db.exec('ROLLBACK'); throw error }
    },
    state(input) {
      if (!['queued','done','cancelled'].includes(input?.status)) throw deadlineError('validation_error', '期限状态无效')
      db.exec('BEGIN IMMEDIATE')
      try {
        const previous = get(input.id)
        if (!previous) throw deadlineError('not_found', '期限不存在', 404)
        if (input.expectedRevision !== previous.revision) throw deadlineError('conflict', '期限已被修改，请刷新后重试', 409)
        if (previous.status === input.status) { db.exec('COMMIT'); return { ok: true, deadline: previous, changed: false } }
        db.prepare("UPDATE schedule_event SET status=?,revision=revision+1,updated_at=? WHERE kind='deadline' AND id=?").run(input.status, now().getTime(), input.id)
        const deadline = get(input.id)
        audit('deadline.state', input.id, { before: previous, after: deadline })
        db.exec('COMMIT'); return { ok: true, deadline, changed: true }
      } catch (error) { db.exec('ROLLBACK'); throw error }
    },
    history(id) { return db.prepare('SELECT kind,payload_json,created_at FROM audit_events WHERE subject=? ORDER BY created_at,id').all(id).map(row => ({ kind: row.kind, at: row.created_at, ...JSON.parse(row.payload_json) })) },
  }
}

export const HEARING_TYPES = Object.freeze(['开庭','谈话','宣判','庭前会议'])
export const HEARING_TRANSITIONS = Object.freeze({ planned:['confirmed','rescheduled','cancelled'],confirmed:['held','rescheduled','cancelled'],held:['confirmed'],rescheduled:['planned','confirmed','cancelled'],cancelled:['planned'] })
/** Explicit court-notice facts, held in the existing schedule table. */
export function createHearingService(db,{readCase,now=()=>new Date()}={}) {
  const get=id=>{
    const row=db.prepare("SELECT * FROM schedule_event WHERE kind='hearing' AND id=?").get(id)
    if(!row)return undefined
    const fields=JSON.parse(row.hearing_json)
    return{id:row.id,title:row.title,kind:'hearing',caseId:row.case_id,date:row.start.slice(0,10),assignee:row.assignee,principalId:row.assignee,assigneeName:row.assignee_label,time:row.start.slice(11,16),start:row.start,status:row.status,...fields,
      revision:row.revision,uid:row.ical_uid,createdAt:row.created_at,updatedAt:row.updated_at,countdownSeconds:['planned','confirmed'].includes(row.status)?Math.ceil((Date.parse(row.start)-now().getTime())/1000):null}
  }
  const audit=(kind,id,before)=>{
    const after=get(id)
    const deleted=after?.status==='cancelled'
    const version=bumpCalendarVersion(db,{eventId:id,kind,deleted})
    db.prepare('INSERT INTO audit_events VALUES(?,?,?,?,?)').run('aud_'+randomUUID(),kind,id,JSON.stringify({before:before||null,after,version,deleted}),now().getTime())
  }
  const transaction=action=>{db.exec('BEGIN IMMEDIATE');try{const result=action();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}}
  const service={
    get,
    list(options={},cases){
      if(options.status&&options.status!=='all'&&!Object.hasOwn(HEARING_TRANSITIONS,options.status))throw deadlineError('validation_error','庭期状态无效')
      const columns={start:'start',type:"json_extract(hearing_json,'$.type')",case:"json_extract(hearing_json,'$.caseTitle')",court:"json_extract(hearing_json,'$.court')",courtroom:"json_extract(hearing_json,'$.courtroom')",chiefJudge:"json_extract(hearing_json,'$.chiefJudge')",status:'status',countdown:'start',actions:'updated_at'}
      if(options.sort&&!Object.hasOwn(columns,options.sort)||options.direction&&!['asc','desc'].includes(options.direction))throw deadlineError('validation_error','庭期排序无效')
      for(const key of ['page','pageSize'])if(options[key]&&(!Number.isSafeInteger(Number(options[key]))||Number(options[key])<=0))throw deadlineError('validation_error','庭期分页无效')
      for(const key of ['from','to'])if(options[key]&&!trueDate(options[key]))throw deadlineError('validation_error','日期范围无效')
      if(options.from&&options.to&&options.to<options.from)throw deadlineError('validation_error','日期范围先后无效')
      const terms=["kind='hearing'"],args=[]
      if(options.caseId){terms.push('case_id=?');args.push(options.caseId)}
      if(options.status&&options.status!=='all'){terms.push('status=?');args.push(options.status)}
      else if(!options.status)terms.push("status!='cancelled'")
      if(options.from){terms.push('substr(start,1,10)>=?');args.push(options.from)}if(options.to){terms.push('substr(start,1,10)<=?');args.push(options.to)}
      addFilters(terms,args,options,'hearing',cases)
      const where=terms.join(' AND '),total=Number(db.prepare('SELECT count(*) n FROM schedule_event WHERE '+where).get(...args).n),pageSize=Math.min(500,Math.max(1,Number(options.pageSize)||50)),page=Math.max(1,Number(options.page)||1)
      const ids=db.prepare(`SELECT id FROM schedule_event WHERE ${where} ORDER BY ${columns[options.sort]||'start'} ${options.direction==='desc'?'DESC':'ASC'},id LIMIT ? OFFSET ?`).all(...args,pageSize,(page-1)*pageSize)
      const vis=cases?" AND (case_id IS NULL OR case_id IN (SELECT key FROM json_each(?)))":"",params=cases?[JSON.stringify(cases)]:[]
      const count=Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='hearing'"+vis).get(...params).n)
      const near30=Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='hearing' AND status IN ('planned','confirmed') AND julianday(start)>=julianday(?) AND julianday(start)<=julianday(?,'+30 days')"+vis).get(now().toISOString(),now().toISOString(),...params).n)
      return{ok:true,hearings:ids.map(row=>withCase(get(row.id),cases)),total,page,pageSize,summary:{count,near30},asOf:now().toISOString(),timeZone:'Asia/Shanghai'}
    },
    async save(input,request){
      if(!HEARING_TYPES.includes(input?.type)||!trueDate(input.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time))throw deadlineError('validation_error','请填写四种庭期类型之一及真实日期、时分')
      if(input.caseId!==undefined&&input.caseId!==null&&typeof input.caseId!=='string')throw deadlineError('validation_error','关联案件标识无效')
      if(input.externalId!==undefined&&(typeof input.externalId!=='string'||!input.externalId||input.id))throw deadlineError('validation_error','外部日程只能经单独复核登记为庭期')
      if(input.externalId&&(input.courtNoticeConfirmed!==true||input.confirmedState&&!Object.hasOwn(HEARING_TRANSITIONS,input.confirmedState)))throw deadlineError('hearing_notice_review_required','请先核对法院通知、关联案件、类型、时间与状态，再明确确认登记',409)
      if(!input.externalId&&input.confirmedState)throw deadlineError('validation_error','初始确认状态仅用于已复核的外部日程登记')
      for(const key of ['court','courtroom','chiefJudge','judge','clerk','notes'])if(input[key]!==undefined&&typeof input[key]!=='string')throw deadlineError('validation_error','庭期文本字段无效')
      const caseId=typeof input.caseId==='string'&&input.caseId.trim()?input.caseId.trim():null
      let source
      if(caseId){source=await readCase(caseId,request);if(source?.case?.id!==caseId)throw deadlineError('not_found','关联案件不存在',404)}
      const actualEnd=input.actualEnd||null, estimatedMinutes=actualEnd?null:input.estimatedMinutes??null
      span(input.date+'T'+input.time+':00+08:00',actualEnd,estimatedMinutes)
      const fields={actualEnd,estimatedMinutes,conflictNote:input.conflictNote||'',type:input.type,caseTitle:source?.case?.title||'',caseNo:source?.case?.caseNo||'',parties:source?.case?.party||'',court:input.court||'',courtroom:input.courtroom||'',chiefJudge:input.chiefJudge||'',judge:input.judge||'',clerk:input.clerk||'',notes:input.notes||''}
      const start=input.date+'T'+input.time+':00+08:00',title=(fields.caseTitle||'未关联案件')+' · '+fields.type
      return transaction(()=>{
        const previous=input.id?get(input.id):undefined
        if(input.id&&!previous)throw deadlineError('not_found','庭期不存在',404)
        if(previous&&input.expectedRevision!==previous.revision)throw deadlineError('conflict','庭期已被修改，请刷新后重试',409)
        const external=input.externalId?db.prepare("SELECT id,title,start,revision,ical_uid FROM schedule_event WHERE kind='external' AND id=?").get(input.externalId):null
        if(input.externalId&&(!external||external.revision!==input.externalRevision))throw deadlineError('conflict','外部日程已改变或不存在，请重新读取后核对',409)
        if(external){const existing=db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND ical_uid=?").get(external.ical_uid);if(existing)return{ok:true,hearing:get(existing.id),created:false,preserved:true};Object.assign(fields,{registeredFromExternalId:external.id,sourceReview:{externalRevision:external.revision,externalUid:external.ical_uid,externalTitle:external.title,externalStart:external.start,courtNoticeConfirmed:true,confirmedAt:now().toISOString()}})}
        if(previous?.registeredFromExternalId)Object.assign(fields,{registeredFromExternalId:previous.registeredFromExternalId,sourceReview:previous.sourceReview})
        const id=previous?.id||'hr_'+randomUUID(),time=now().getTime(),state=previous&&previous.start!==start?'rescheduled':previous?.status||(external?input.confirmedState||'planned':'planned')
        if(previous)db.prepare("UPDATE schedule_event SET title=?,start=?,case_id=?,status=?,hearing_json=?,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?").run(title,start,caseId,state,JSON.stringify(fields),time,id)
        else db.prepare("INSERT INTO schedule_event(id,title,start,remind_lead_minutes,created_at,updated_at,kind,case_id,status,hearing_json,ical_uid) VALUES(?,?,?,0,?,?,'hearing',?,?,?,?)").run(id,title,start,time,time,caseId,state,JSON.stringify(fields),external?.ical_uid||id+'@juscite.local')
        classify(db,id,input,previous)
        audit(previous?'hearing.update':'hearing.create',id,previous);return{ok:true,hearing:get(id),created:!previous}
      })
    },
    state(input){if(typeof input?.id!=='string'||!input.id||!Object.hasOwn(HEARING_TRANSITIONS,input.status))throw deadlineError('validation_error','请指定庭期及有效状态');return transaction(()=>{
      const previous=get(input?.id);if(!previous)throw deadlineError('not_found','庭期不存在',404)
      if(input.expectedRevision!==previous.revision)throw deadlineError('conflict','庭期已被修改，请刷新后重试',409)
      if(input.status===previous.status)return{ok:true,hearing:previous,changed:false}
      if(!HEARING_TRANSITIONS[previous.status].includes(input.status))throw deadlineError('hearing_state_invalid','此状态变更不可直接进行，请按确认、开庭或改期事实操作',409)
      db.prepare("UPDATE schedule_event SET status=?,revision=revision+1,updated_at=? WHERE kind='hearing' AND id=?").run(input.status,now().getTime(),input.id)
      audit('hearing.state',input.id,previous);return{ok:true,hearing:get(input.id),changed:true}
    })},
    history(id){return db.prepare('SELECT kind,payload_json,created_at FROM audit_events WHERE subject=? ORDER BY created_at,id').all(id).map(row=>({kind:row.kind,at:row.created_at,...JSON.parse(row.payload_json)}))},
  }
  return service
}

/* --------------------------------------------------------------- 路由面 ---- */

/** 具名时间字段校验（POST/PATCH 共用；文案与 runtime 逐字）。
 * P08-W02（K0409）：create 与 update 同严格日期检查——ISO 标准形的日期部分加
 * 真实日历 round-trip（V8 Date.parse('2026-02-30T09:00:00Z') 会滚动到 03-02 不为
 * NaN，仅 NaN 检查挡不住 02-30 这类串；本仓 trueDate 同口径）。非 ISO 标准形
 * （其余 Date.parse 可读串）保持原行为。 */
const isoDateTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v))
  && (!/^\d{4}-\d{2}-\d{2}T/.test(v) || new Date(`${v.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) === v.slice(0, 10))
const leadMinutesOk = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1440

/**
 * Register the board face (6 G2 exact routes) + the reminder interval timer.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ boardDbPath?: string, reminder?: { mode?: string, intervalSeconds?: number,
 *   leadMinutes?: number, windowSeconds?: number } }} [config] - board 配置。
 * @param {{ readCalendarYear?: Function, readCase?: Function, now?: Function,
 *   notify?: (notification: object) => boolean | Promise<boolean> }} [deps] - 可注入
 *   依赖；notify=壳系统通知投递面（P08-W02 A0423：注入时投递成功才置 sent，未注入
 *   或抛错保持 queued，不先标已送）。
 */
export function mountBoardFace(ctx, config, deps = {}) {
  const db = openScheduleBoardDatabase(resolveBoardDbPath(config))
  const board = createScheduleBoardService(db)
  const deadlines = createDeadlineService(db, {
    readCalendarYear: deps.readCalendarYear || ((country,region,year, request) => boardOwnerRead(config, request, '/v1/juscite.deadline.law/calendar?' + new URLSearchParams({year,country,...(region===null?{}:{region})}))),
    readCase: deps.readCase || ((caseId, request) => boardOwnerRead(config, request, '/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId))),
    ...(deps.now ? { now: deps.now } : {}),
  })
  const ownerRead=(path,request,stepUp)=>boardOwnerRead(config,request,path,stepUp)
  const hearings=createHearingService(db,{readCase:deps.readCase||((id,request)=>ownerRead('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id='+encodeURIComponent(id),request)),...(deps.now?{now:deps.now}:{})})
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
  /* P08-W02（A0423）：通道投递账——due 分支先 INSERT OR IGNORE reminder_delivery
   * ('queued'；主键 (event_id,window_key,channel) 保证同窗同通道只一行)，投递动作
   * 成功后才置 sent；投递构造/展示抛错保持 queued 可重试，不先标 sent/fired；
   * recordDispatch 照旧写窗口去重账（两账并存：delivery=通道账、dispatch=窗口账）。
   * 后台定时器不得先记已送——notify 依赖（壳投递面）缺省未注入时行保持 queued，
   * 摘要/查看面照读（queued/sent 同计未查看，母本 listUnviewed 口径）。 */
  const dispatchReminder = (ev, decision, now) => {
    const windowKey = reminderWindowOf(ev, cfg).key
    const inserted = Number(db.prepare(
      "INSERT OR IGNORE INTO reminder_delivery(event_id,window_key,channel,status,queued_at) VALUES (?,?,?,'queued',?)",
    ).run(ev.id, windowKey, 'system', now).changes) > 0
    board.recordDispatch(ev.id, windowKey)
    if (!inserted || typeof deps.notify !== 'function') return
    try {
      const delivered = deps.notify(decision.notification)
      if (delivered !== null && typeof delivered === 'object' && typeof delivered.then === 'function') {
        delivered.then((ok) => {
          if (ok !== false) {
            db.prepare("UPDATE reminder_delivery SET status='sent',sent_at=? WHERE event_id=? AND window_key=? AND channel=? AND status='queued'")
              .run(Date.now(), ev.id, windowKey, 'system')
          }
        }).catch(() => { /* 投递动作 promise 拒绝：保持 queued 待重试 */ })
      } else if (delivered !== false) {
        db.prepare("UPDATE reminder_delivery SET status='sent',sent_at=? WHERE event_id=? AND window_key=? AND channel=? AND status='queued'")
          .run(now, ev.id, windowKey, 'system')
      }
    } catch { /* 投递构造/展示抛错：保持 queued 待重试（A0423：发送异常留 queued） */ }
  }
  const remind = (ev) => {
    const decision = decide(ev, Date.now())
    if (decision.due) dispatchReminder(ev, decision, Date.now())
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
          return json({ code: error.code, message: error.message, ...(error.code.startsWith('access_')?{error:error.code}:{}) }, error.status)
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
    ok: true, available: { deadline: true, hearing: true },
    deadline: db.prepare("SELECT id,title,start,case_id caseId,status,due_date due FROM schedule_event WHERE kind IN ('event','deadline') ORDER BY start,id").all(),
    hearing:db.prepare("SELECT id,title,start,case_id caseId,status FROM schedule_event WHERE kind='hearing' ORDER BY start,id").all(),
    partial: { deadline: { status: board.count() ? 'PARTIAL' : 'COMPLETE', legacy_schedule_dates: board.count(), note: '历史日程日期继续提醒，但未自动认定为法定期限。' } },
  }))

  // P08-W06（A0536）：per-case 日程覆盖聚合读面——同 schedule DB 一次聚合
  // SELECT case_id, kind, status FROM schedule_event WHERE case_id IN (…)（kind IN
  // event/deadline/hearing），返回每案 {deadline_open,hearing_open,event_open, ids}。
  // 开放态按各 kind 真实状态闭集计：deadline/event=open=status 'queued'（未销）；
  // hearing=open=status IN planned/confirmed/rescheduled（庭期状态闭集无 queued，
  // 按施工单 status 字段列做逐 kind 判定）；只读、现认证面照旧；
  // 不推断任何法定期限（缺口判定与声明在 cases 侧做）。
  boardRoute('/coverage', ['GET', 'HEAD'], (request) => {
    const raw = q(request, 'caseIds') ?? ''
    const ids = [...new Set(raw.split(',').map((value) => value.trim()).filter(Boolean))]
    if (!ids.length) throw new BoardApiError('validation_error', 'coverage needs at least one caseId', 400)
    if (ids.length > 500) throw new BoardApiError('validation_error', 'coverage caseIds 上限 500，请分批读取', 400)
    const rows = db.prepare(`SELECT case_id, kind, status, id FROM schedule_event WHERE case_id IN (${ids.map(() => '?').join(',')}) AND kind IN ('event','deadline','hearing')`).all(...ids)
    const byCase = new Map(ids.map((id) => [id, { caseId: id, deadline_open: 0, hearing_open: 0, event_open: 0, ids: [] }]))
    for (const row of rows) {
      const entry = byCase.get(row.case_id)
      if (!entry) continue
      const open = row.kind === 'hearing' ? ['planned', 'confirmed', 'rescheduled'].includes(row.status) : row.status === 'queued'
      if (row.kind === 'deadline') { if (open) entry.deadline_open += 1 }
      else if (row.kind === 'hearing') { if (open) { entry.hearing_open += 1; entry.ids.push(row.id) } }
      else { if (open) entry.event_open += 1 }
    }
    return { ok: true, coverage: [...byCase.values()], scope: 'open=各 kind 真实状态闭集内的未销计数（期限/日程=queued，庭期=planned/confirmed/rescheduled）；只读，不推断任何法定期限。' }
  })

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
      const created = board.create({
        title: b.title,
        start: b.start,
        ...(typeof b.end === 'string' ? { end: b.end } : {}),
        ...(typeof b.remindLeadMinutes === 'number' ? { remindLeadMinutes: b.remindLeadMinutes } : {}),
      })
      bumpCalendarVersion(db, { eventId: created.id, kind: 'event', deleted: false })
      return created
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
    bumpCalendarVersion(db, { eventId: updated.id, kind: 'event', deleted: false })
    return updated
  })

  // POST /events/delete —— DELETE /events/:id 动词路由形（body/query 传 id）。
  boardRoute('/events/delete', ['POST'], async (request) => {
    const body = await readBody(request)
    const id = bodyId(body, request)
    if (!board.remove(id)) throw new BoardApiError('not_found', `schedule event not found: ${id}`, 404)
    bumpCalendarVersion(db, { eventId: id, kind: 'event', deleted: true })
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

  const read=(path,request,body)=>boardOwnerRead(config,request,path,false,body)
  async function authorize(caseId,request,action){
    if(!caseId||typeof caseId!=='string')throw deadlineError('validation_error','请选择案件')
    const grant=await read('/v1/dsh/plugin-api/api/juscite-cases/access/check',request,{caseId,resourceId:caseId,resourceType:'case',action})
    if(!grant.allowed||grant.caseId!==caseId)throw deadlineError('forbidden','当前案件权限不足',403)
    if(process.env.JUSCITE_TEAM_MODE!=='1')return 'local'
    const prefs=await read('/v1/dsh/plugin-api/api/juscite-workspace/team/prefs',request)
    if(!prefs.principalId||!prefs.organizationId)throw deadlineError('forbidden','团队身份不可用',403)
    return JSON.stringify([prefs.organizationId,prefs.principalId])
  }
  const scan=scanner(db,{fail:deadlineError,read,authorize,validDate:trueDate,complete:input=>ctx.modelText.complete(input)})
  ctx.effect(()=>()=>scan.stop())
  const sourceCase=deps.readCase||((id,request)=>ownerRead('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id='+encodeURIComponent(id),request))
  async function visible(request,kind,only,exporting=false){
    const cases=Object.create(null)
    for(const {id} of db.prepare("SELECT DISTINCT case_id id FROM schedule_event WHERE case_id IS NOT NULL AND (?='' OR kind=?) AND (?='' OR case_id=?)").all(kind,kind,only||'',only||'')){
      try{
        const result=await sourceCase(id,request)
        if(result?.case?.id!==id)continue
        if(exporting)await authorize(id,request,'export')
        cases[id]={title:result.case.title,caseNo:result.case.caseNo}
      }catch(error){if(![403,404].includes(error.status))throw error}
    }
    return cases
  }
  async function requireExisting(item,request){
    if(item?.caseId&&(await sourceCase(item.caseId,request))?.case?.id!==item.caseId)throw deadlineError('not_found','记录不可用',404)
  }
  boardRoute('/deadlines/extract/start',['POST'],async request=>scan.start(await readBody(request),request))
  boardRoute('/deadlines/extract/batch',['POST'],async request=>scan.batch(await readBody(request),request))
  boardRoute('/conflicts',['POST'],async request=>conflicts(db,await readBody(request),await visible(request,'')))
  boardRoute('/deadlines', ['GET', 'HEAD'], async request => {
    const options = Object.fromEntries(new URL(request.url).searchParams)
    if (options.status && !['all','queued','done','cancelled'].includes(options.status)) throw deadlineError('validation_error', '期限状态筛选无效')
    if (options.window && !['overdue','seven'].includes(options.window)) throw deadlineError('validation_error', '期限窗口筛选无效')
    for (const name of ['page','pageSize']) if (options[name] && (!Number.isSafeInteger(Number(options[name])) || Number(options[name]) <= 0)) throw deadlineError('validation_error', '期限分页无效')
    return deadlines.list(options,await visible(request,'deadline',options.caseId,options.export==='1'))
  })
  boardRoute('/deadlines/item', ['GET', 'HEAD'], async request => {
    const id = q(request, 'id'), deadline = deadlines.get(id), legacyEvent = deadline ? undefined : board.get(id)
    if (!deadline && !legacyEvent || deadline && q(request, 'caseId') && deadline.caseId !== q(request, 'caseId')) throw deadlineError('not_found', '所选案件中不存在此期限', 404)
    await requireExisting(deadline,request)
    if(deadline?.origin){
      try{deadline.stale=(await scan.current(request,deadline.origin))!==deadline.origin.quote}
      catch(error){if(![404,409].includes(error.status))throw error;deadline.stale=true}
    }
    return { ok: true, ...(deadline ? { deadline, history: deadlines.history(id) } : { legacyEvent, note: '这是历史日程日期，尚未认定为法定期限。' }) }
  })
  boardRoute('/deadlines/preview', ['POST'], async request => ({ ok: true, calculation: await deadlines.preview(await readBody(request), request) }))
  boardRoute('/deadlines/save', ['POST'], async request => {
    const input=await readBody(request)
    if(input.id)await requireExisting(deadlines.get(input.id),request)
    const origin=await scan.confirm(input,request)
    request.signal.throwIfAborted()
    return deadlines.save(input,request,origin)
  })
  boardRoute('/deadlines/state', ['POST'], async request => {const input=await readBody(request);await requireExisting(deadlines.get(input.id),request);return deadlines.state(input)})
  boardRoute('/hearings',['GET','HEAD'],async request=>{
    const options=Object.fromEntries(new URL(request.url).searchParams)
    return hearings.list(options,await visible(request,'hearing',null,options.export==='1'))
  })
  boardRoute('/hearings/item',['GET','HEAD'],async request=>{const hearing=hearings.get(q(request,'id'));await requireExisting(hearing,request);if(!hearing||q(request,'caseId')&&q(request,'caseId')!==hearing.caseId)throw deadlineError('not_found','所选案件中没有此庭期',404);return{ok:true,hearing,history:hearings.history(hearing.id)}})
  boardRoute('/hearings/save',['POST'],async request=>{
    const input=await readBody(request)
    if(input.id)await requireExisting(hearings.get(input.id),request)
    if(input.reviewedConflicts!==undefined||input.actualEnd||input.estimatedMinutes){
      const hits=conflicts(db,{date:input.date,time:input.time,actualEnd:input.actualEnd,estimatedMinutes:input.estimatedMinutes,assignee:input.assignee,excludeId:input.id},await visible(request,''))
      if((hits.items.length||hits.incomplete)&&(!input.conflictNote?.trim()||JSON.stringify(input.reviewedConflicts)!==JSON.stringify(hits.items)))
        throw deadlineError('conflict_review_required','请重新核对冲突和覆盖，说明后再登记',409)
    }
    return hearings.save(input,request)
  })
  boardRoute('/hearings/state',['POST'],async request=>{const input=await readBody(request);await requireExisting(hearings.get(input.id),request);return hearings.state(input)})
  boardRoute('/dashboard',['GET','HEAD'],async request=>{
    const allowed=JSON.stringify(await visible(request,''))
    const scope=" AND (case_id IS NULL OR case_id IN (SELECT key FROM json_each(?)))"
    const now=deps.now?deps.now():new Date(),today=dayKey(now),end=new Date(Date.parse(today+'T00:00:00Z')+7*86400000).toISOString().slice(0,10)
    const count=sql=>Number(db.prepare(sql).get()?.n||0)
    const deadlineCounts=db.prepare("SELECT count(*) total,SUM(status='queued') queued,SUM(status='done') done,SUM(status='cancelled') cancelled,SUM(status='queued' AND due_date<?) overdue,SUM(status='queued' AND due_date=?) today,SUM(status='queued' AND due_date>=? AND due_date<=?) near7 FROM schedule_event WHERE kind='deadline'"+scope).get(today,today,today,end,allowed)
    const next=days=>db.prepare("SELECT id FROM schedule_event WHERE kind='hearing' AND status IN ('planned','confirmed') AND julianday(start)>=julianday(?) AND julianday(start)<=julianday(?,'+'||?||' days')"+scope+" ORDER BY start,id").all(now.toISOString(),now.toISOString(),days,allowed).map(row=>hearings.get(row.id))
    const week=db.prepare("SELECT id,title,due_date date,case_id caseId FROM schedule_event WHERE kind='deadline' AND status='queued' AND due_date>=? AND due_date<=?"+scope+" ORDER BY due_date,id").all(today,end,allowed)
    return{ok:true,as_of:today,deadlines:Object.fromEntries(Object.entries(deadlineCounts).map(([key,value])=>[key,Number(value||0)])),hearing:{total:db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='hearing'"+scope).get(allowed).n,near7:next(7).length,near14:next(14)},week,excludedLegacyScheduleDates:count("SELECT count(*) n FROM schedule_event WHERE kind='event'"),boundary:'期限仅计已登记或复核的期限；未分类历史日程不自动认定为法律期限。近期开庭按当前时刻至未来7/14天，状态须为计划中或已确认。'}
  })
  // P08-W02（A0423）：应用内摘要（母本口径=doc-worker reminderCenter.shared.js
  // buildReminderStatusPayload：unviewedCount=未查看投递行数 queued+sent 不去重
  // （托盘「N 条未查看」口径）；deadlines=按期限去重的摘要，每期限 count=其未查看
  // 投递数）。只读面：不写任何已读账（看概览不批量已读，K0121）。
  boardRoute('/reminders/summary', ['GET', 'HEAD'], async request => {
    const allowed=JSON.stringify(await visible(request,''))
    const rows = db.prepare("SELECT event_id, window_key, channel, status, queued_at, sent_at FROM reminder_delivery WHERE status != 'viewed' AND event_id NOT IN (SELECT id FROM schedule_event WHERE case_id IS NOT NULL AND case_id NOT IN (SELECT key FROM json_each(?))) ORDER BY queued_at, event_id, window_key").all(allowed)
    const byEvent = new Map()
    for (const row of rows) {
      if (!byEvent.has(row.event_id)) byEvent.set(row.event_id, { deadlineId: row.event_id, count: 0 })
      byEvent.get(row.event_id).count += 1
    }
    const deadlines = [...byEvent.values()].map((entry) => {
      const event = db.prepare('SELECT id,title,start,case_id FROM schedule_event WHERE id=?').get(entry.deadlineId)
      return { ...entry, title: event?.title ?? '', start: event?.start ?? '', caseId: event?.case_id ?? null }
    })
    return { ok: true, unviewedCount: rows.length, deadlineCount: deadlines.length, deadlines }
  })

  // P08-W02（A0423）：单条点击收敛——该 eventId 全部 status!='viewed' 的投递置
  // viewed（母本 markAllViewedForDeadline 同口径；channel 可选限定单通道）。壳
  // 系统通知 click 经此路由回执；简报/测试导航不调用它（不标已读）。
  boardRoute('/reminders/viewed', ['POST'], async (request) => {
    const body = await readBody(request)
    const eventId = String(body?.eventId ?? '')
    if (eventId === '') throw new BoardApiError('validation_error', 'viewed needs a non-empty string eventId', 400)
    await requireExisting(deadlines.get(eventId)||hearings.get(eventId),request)
    const viewedAt = Date.now()
    const updated = typeof body?.channel === 'string' && body.channel !== ''
      ? db.prepare("UPDATE reminder_delivery SET status='viewed', viewed_at=? WHERE event_id=? AND channel=? AND status!='viewed'")
        .run(viewedAt, eventId, body.channel)
      : db.prepare("UPDATE reminder_delivery SET status='viewed', viewed_at=? WHERE event_id=? AND status!='viewed'")
        .run(viewedAt, eventId)
    return { ok: true, eventId, viewed: Number(updated.changes) }
  })

  // P08-W02（A0429）：文本解析候选——parseReminderCandidates 纯叶只解析不写
  // schedule_event；已确认入日程的候选按 date+time+span 原文比对标 confirmedEventId
  // （重跑相同 span 不重复出确认入口）。确认写入复用现有 POST /events。
  boardRoute('/reminders/parse', ['POST'], async (request) => {
    const body = await readBody(request)
    if (typeof body?.text !== 'string' || body.text.trim() === '') {
      throw new BoardApiError('validation_error', 'parse needs a non-empty string text', 400)
    }
    const { candidates, unparsed } = parseReminderCandidates(body.text)
    const rows = db.prepare("SELECT id,title,start FROM schedule_event WHERE kind='event'").all()
    const marked = candidates.map((candidate) => {
      const startPrefix = candidate.date + 'T' + (candidate.time ?? '00:00')
      const hit = rows.find((row) => row.title === candidate.title && String(row.start).slice(0, 16) === startPrefix)
      return hit ? { ...candidate, confirmedEventId: hit.id } : candidate
    })
    return { ok: true, candidates: marked, unparsed }
  })

  mountCalendarFace(ctx,{db,visible,hearings,deadlines,boardRoute,readBody,ownerRead,config,...deps})

  // P08-W03 (A0537): Incremental delta cursor endpoint.
  boardRoute('/calendar/delta', ['GET', 'HEAD'], async (request) => {
    const p = new URL(request.url).searchParams
    const visibleCases = await visible(request, '')
    const authorizedCaseIds = new Set(Object.keys(visibleCases || {}))
    return {
      ok: true,
      ...queryCalendarDelta(db, {
        from: p.get('from'),
        to: p.get('to'),
        afterVersion: p.get('afterVersion'),
        scopeKey: p.get('scopeKey') || 'default',
        lastScopeKey: p.get('lastScopeKey'),
        queryKey: p.get('queryKey') || '',
        lastQueryKey: p.get('lastQueryKey'),
        limit: p.get('limit') ? Number(p.get('limit')) : 200,
        authorizedCaseIds,
      }),
    }
  })

  // P08-W03 (A0430): Read-only revocable ICS feed token endpoints.
  boardRoute('/calendar-feed/issue', ['POST'], async (request) => {
    const body = await readBody(request)
    const owner = request.headers.get('x-juscite-principal') || 'local'
    return { ok: true, ...issueFeedToken(db, { owner, scope: body?.scope || 'all', ttlDays: body?.ttlDays || 90 }) }
  })
  boardRoute('/calendar-feed/rotate', ['POST'], async (request) => {
    const body = await readBody(request)
    const owner = request.headers.get('x-juscite-principal') || 'local'
    return { ok: true, ...rotateFeedToken(db, { owner, scope: body?.scope || 'all', ttlDays: body?.ttlDays || 90 }) }
  })
  boardRoute('/calendar-feed/revoke', ['POST'], async (request) => {
    const body = await readBody(request)
    return { ok: true, ...revokeFeedToken(db, body?.token) }
  })
  boardRoute('/calendar-feed/content', ['GET'], async (request) => {
    const p = new URL(request.url).searchParams
    const token = p.get('token') || ''
    const check = verifyFeedToken(db, token, { requiredScope: p.get('scope') || null })
    if (!check.ok) {
      return new Response(JSON.stringify({ ok: false, error: check.code }), {
        status: check.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      })
    }
    const rows = db.prepare("SELECT * FROM schedule_event WHERE kind IN ('hearing','external') ORDER BY start, id").all()
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Juscite//CalendarFeed//ZH-CN',
      'CALSCALE:GREGORIAN',
      'X-JUSCITE-OFFLINE-NOTE:应用关闭时离线',
    ]
    for (const r of rows) {
      if (check.scope !== 'all' && r.case_id !== check.scope) continue
      const uid = r.ical_uid || `${r.id}@juscite.local`
      const status = r.status === 'cancelled' ? 'CANCELLED' : r.status === 'planned' ? 'TENTATIVE' : 'CONFIRMED'
      const dt = String(r.start || '').replace(/[-:]/g, '').replace(/\+.*$/, '').slice(0, 15)
      lines.push(
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `SUMMARY:${String(r.title || '').replace(/[\r\n]/g, ' ')}`,
        `DTSTART:${dt || '20260101T090000'}`,
        `SEQUENCE:${Number(r.revision || 1)}`,
        `STATUS:${status}`,
        'END:VEVENT',
      )
    }
    lines.push('END:VCALENDAR', '')
    return new Response(lines.join('\r\n'), {
      status: 200,
      headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store' },
    })
  })

  /* ---- interval 模式：插件内定时器扫描到期事件并记账（runtime 同缺省 off）。
   * 只做判定+记账不假装投递——通知投递由壳按 host.notification 决定。 ---- */
  let timer
  if (cfg.mode === 'interval') {
    timer = setInterval(() => {
      const now = Date.now()
      const due=db.prepare("SELECT * FROM schedule_event WHERE kind='deadline' AND origin_json IS NOT NULL AND status='queued' AND due_date=?").all(new Date(now+28800000).toISOString().slice(0,10))
      for (const ev of [...board.list({limit:1000}),...due.map(row=>({...rowToEvent(row),title:'待复核期限提醒',start:row.due_date+'T09:00:00+08:00'}))]) {
        const decision = decide(ev, now)
        if (decision.due) dispatchReminder(ev, decision, now)
      }
    }, cfg.intervalSeconds * 1000)
    timer.unref?.()
    ctx.effect(() => () => { clearInterval(timer) })
  }

  // timer() 访问器：探针自证定时器生命周期（runtime ScheduleModuleHandle.timer
  // 同款先例）。
  return { board, deadlines, db, cfg, timer: () => timer }
}

import {scanner} from './deadline-extract.js'
function addFilters(terms,args,options,kind,cases){
  const column=kind==='deadline'?'due_date':'substr(start,1,10)'
  if(cases){
    terms.push('(case_id IS NULL OR case_id IN (SELECT key FROM json_each(?)))')
    args.push(JSON.stringify(cases))
  }
  for(const [name,op] of [['from','>='],['to','<=']])if(options[name]){
    if(!trueDate(options[name])||options.from&&options.to&&options.from>options.to)throw deadlineError('validation_error','日期范围无效')
    terms.push(column+op+'?');args.push(options[name])
  }
  if(options.assignee){terms.push('assignee=?');args.push(options.assignee)}
  if(options.type){
    const types=options.type.split(',').map(v=>v.trim())
    if(types.some(v=>!v)||types.length>32)throw deadlineError('validation_error','类型列表无效')
    terms.push((kind==='deadline'?'event_type':"json_extract(hearing_json,'$.type')")+' IN (SELECT value FROM json_each(?))')
    args.push(JSON.stringify(types))
  }
  if(options.q){
    const fields=kind==='deadline'?['title','description']:['title',...['caseNo','parties','courtroom','chiefJudge','court','notes'].map(k=>"json_extract(hearing_json,'$."+k+"')")]
    const found=Object.entries(cases||{}).filter(([,v])=>[v.caseNo,v.title].some(t=>t?.includes(options.q))).map(([id])=>id)
    terms.push('('+fields.map(k=>k+" LIKE ? ESCAPE '!'").join(' OR ')+' OR case_id IN (SELECT value FROM json_each(?)))')
    args.push(...fields.map(()=>'%'+options.q.replace(/[!_%]/g,'!$&')+'%'),JSON.stringify(found))
  }
}
function withCase(v,cases){
  const row=cases?.[v.caseId]
  return row?{...v,caseNo:row.caseNo||'',caseTitle:row.title||''}:v
}
function classify(db,id,input,previous){
  const assignee=input.assignee??input.principalId??previous?.assignee??'',name=input.assigneeName??previous?.assigneeName??'',type=input.type??previous?.type??input.computation?.rule?.name??'人工登记'
  if([type,assignee,name].some(v=>typeof v!=='string'||v.length>200)||type.includes(','))throw deadlineError('validation_error','请填写有效的承办标识及类型')
  db.prepare('UPDATE schedule_event SET assignee=?,assignee_label=?,event_type=? WHERE id=?').run(assignee.trim(),assignee.trim()?name.trim():'',type.trim(),id)
}
function span(start,end,minutes){
  const day=trueDate(start)
  const stamp=s=>Date.parse(trueDate(s)?s+'T00:00:00+08:00':/T\d\d:\d\d(:\d\d)?$/.test(s)?s+'+08:00':s)
  if(!isoDateTime(start)||end&&!isoDateTime(end)||minutes!=null&&(!Number.isSafeInteger(minutes)||minutes<1||minutes>10080))
    throw deadlineError('validation_error','时间区间或预计分钟数无效')
  const a=stamp(start),z=end?stamp(end):day?a+86400000:minutes?a+minutes*60000:null
  if(z!==null&&!(z>a))throw deadlineError('validation_error','结束须晚于开始')
  return {a,z,coverage:end||day?'exact':minutes?'estimated':'incomplete'}
}
function conflicts(db,input,cases){
  if(!input||typeof input!=='object')throw deadlineError('validation_error','请提供日期或时间区间')
  const start=input.start||input.date+'T'+input.time+':00+08:00'
  const check=span(start,input.end||input.actualEnd,input.estimatedMinutes)
  const rows=db.prepare("SELECT * FROM schedule_event WHERE kind IN ('hearing','event') AND status NOT IN ('cancelled','held') AND (?='' OR assignee=?) ORDER BY start,id").all(input.assignee||'',input.assignee||'')
  const items=[]
  for(const row of rows){
    if(row.case_id&&!Object.hasOwn(cases,row.case_id)||row.id===input.excludeId||input.kinds&&!input.kinds.includes(row.kind))continue
    const fields=JSON.parse(row.hearing_json||'{}')
    let interval
    try{interval=span(row.start,fields.actualEnd||row.end,fields.estimatedMinutes)}
    catch{interval={a:Date.parse(row.start),z:null,coverage:'incomplete'}}
    const {a,z,coverage}=interval
    if((z!==null&&z<=check.a)||(check.z!==null&&check.z<=a))continue
    // 无结束时刻不以任意时长推断无冲突。仅能证明分离时才排除。
    items.push({caseId:row.case_id,eventId:row.id,revision:row.revision,title:row.title,kind:row.kind,start:row.start,
      end:z?new Date(z).toISOString():null,coverage,assignee:row.assignee})
  }
  return {ok:true,items,coverage:check.coverage,incomplete:check.coverage==='incomplete'||items.some(v=>v.coverage==='incomplete')}
}
