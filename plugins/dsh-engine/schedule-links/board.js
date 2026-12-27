/**
 * Juscite schedule board — Host half (schedule_event store, delta cursor, ICS feed tokens, reminder parser, board face).
 * @module board
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { HEARING_TRANSITIONS, HEARING_TYPES, buildDeadlineService, buildHearingService } from './lib/board-services.js'
import { boardOwnerRead, registerAllBoardRoutes } from './lib/board-routes.js'
import { DAY_MS, PLUGIN_API_PREFIX, trueDate } from './lib/shared.js'

export { HEARING_TYPES, HEARING_TRANSITIONS }
export const REMINDER_DEFAULTS = Object.freeze({ mode: 'off', intervalSeconds: 60, leadMinutes: 30, windowSeconds: 60 })
export const REMINDER_CATEGORIES = Object.freeze(['开庭', '财产保全到期', '举证到期', '上诉期到期', '诉讼时效到期', '缴费', '补正/材料提交', '其他'])

export class BoardApiError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status }
}

export function resolveBoardDbPath(config) {
  if (typeof config?.boardDbPath === 'string' && config.boardDbPath.trim() !== '') return config.boardDbPath
  const envDb = typeof process.env.JUSCITE_SCHEDULE_BOARD_DB === 'string' ? process.env.JUSCITE_SCHEDULE_BOARD_DB.trim() : ''
  if (envDb !== '') return envDb
  const dataDir = typeof process.env.JUSCITE_DATA_DIR === 'string' ? process.env.JUSCITE_DATA_DIR.trim() : ''
  if (dataDir !== '') return join(dataDir, 'modules', 'juscite.schedule.board.db')
  throw new BoardApiError('storage_unresolved', 'schedule board storage location unresolved: need config.boardDbPath / env JUSCITE_SCHEDULE_BOARD_DB / env JUSCITE_DATA_DIR', 500)
}

function migrateScheduleColumns(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(schedule_event)').all().map((row) => row.name))
  const additions = {
    kind: "TEXT NOT NULL DEFAULT 'event'", case_id: 'TEXT', node_id: 'TEXT', status: "TEXT NOT NULL DEFAULT 'queued'",
    due_date: 'TEXT', description: "TEXT NOT NULL DEFAULT ''", calculation_json: 'TEXT', revision: 'INTEGER NOT NULL DEFAULT 1',
    hearing_json: 'TEXT', ical_uid: 'TEXT', source_id: 'TEXT', calendar_json: 'TEXT',
    assignee: "TEXT NOT NULL DEFAULT ''", event_type: "TEXT NOT NULL DEFAULT ''", assignee_label: "TEXT NOT NULL DEFAULT ''",
    origin_json: 'TEXT', origin_key: 'TEXT',
  }
  for (const [col, type] of Object.entries(additions)) if (!cols.has(col)) db.exec(`ALTER TABLE schedule_event ADD COLUMN ${col} ${type}`)
}

export function openScheduleBoardDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS schedule_event (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT,
      remind_lead_minutes INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminder_dispatch (
      event_id TEXT NOT NULL, window_key TEXT NOT NULL, dispatched_at INTEGER NOT NULL, PRIMARY KEY (event_id, window_key)
    );`)
  migrateScheduleColumns(db)
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS origin_unique ON schedule_event(origin_key);
    CREATE UNIQUE INDEX IF NOT EXISTS deadline_node_unique ON schedule_event(case_id,node_id) WHERE kind='deadline' AND node_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS audit_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject TEXT,payload_json TEXT,created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS hearing_calendar_uid ON schedule_event(ical_uid) WHERE kind='hearing';
    CREATE UNIQUE INDEX IF NOT EXISTS external_calendar_uid ON schedule_event(source_id,ical_uid) WHERE kind='external';
    CREATE TABLE IF NOT EXISTS reminder_delivery(
      event_id TEXT NOT NULL, window_key TEXT NOT NULL, channel TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued', queued_at INTEGER NOT NULL, sent_at INTEGER, viewed_at INTEGER,
      PRIMARY KEY(event_id,window_key,channel)
    );
    CREATE TABLE IF NOT EXISTS schedule_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS calendar_feed_tokens(
      token TEXT PRIMARY KEY, owner TEXT NOT NULL, scope TEXT NOT NULL, expires_at TEXT NOT NULL,
      last_used TEXT, revoked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS calendar_version_log(
      version INTEGER PRIMARY KEY, event_id TEXT NOT NULL, kind TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO schedule_meta(key,value) VALUES('calendar_version','0');`)
  return db
}

export function getCalendarVersion(db) {
  const row = db.prepare("SELECT value FROM schedule_meta WHERE key='calendar_version'").get()
  return row ? Number(row.value) || 0 : 0
}

export function bumpCalendarVersion(db, { eventId = '', kind = 'event', deleted = false } = {}) {
  db.prepare("INSERT OR IGNORE INTO schedule_meta(key,value) VALUES('calendar_version','0')").run()
  db.prepare("UPDATE schedule_meta SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE key='calendar_version'").run()
  const version = getCalendarVersion(db)
  if (eventId) db.prepare('INSERT OR REPLACE INTO calendar_version_log(version,event_id,kind,deleted,created_at) VALUES(?,?,?,?,?)').run(version, String(eventId), String(kind), deleted ? 1 : 0, Date.now())
  return version
}

const toDeltaDto = (r) => ({ id: r.id, kind: r.kind, title: r.title, start: r.start, end: r.end, dueDate: r.due_date || null, status: r.status, caseId: r.case_id || null, revision: Number(r.revision || 1), uid: r.ical_uid || null })

export function queryCalendarDelta(db, { from = null, to = null, afterVersion = null, scopeKey = 'default', lastScopeKey = null, queryKey = '', lastQueryKey = null, limit = 200, authorizedCaseIds = null } = {}) {
  const currentVersion = getCalendarVersion(db), cap = Math.max(1, Math.min(1000, Number(limit) || 200))
  const inWindow = (row) => { const d = String(row.due_date || row.start || '').slice(0, 10); return (!from || !d || d >= from) && (!to || !d || d <= to) }
  const allowed = (row) => !authorizedCaseIds || !row.case_id || authorizedCaseIds.has(row.case_id)
  const allRows = db.prepare('SELECT * FROM schedule_event ORDER BY start, id').all()
  const scopeChanged = lastScopeKey !== null && lastScopeKey !== scopeKey, queryChanged = lastQueryKey !== null && lastQueryKey !== queryKey
  const parsedAfter = afterVersion === null || afterVersion === undefined || afterVersion === '' ? null : Number(afterVersion)
  const tooOld = parsedAfter === null || !Number.isInteger(parsedAfter) || parsedAfter < 0 || (currentVersion > 10 && parsedAfter < Math.floor(currentVersion / 2))
  if (scopeChanged || queryChanged || tooOld) {
    const matching = allRows.filter((r) => r.status !== 'cancelled' && allowed(r) && inWindow(r))
    return { fullSnapshot: true, unchanged: false, reason: scopeChanged ? 'scope_changed' : queryChanged ? 'filter_changed' : 'cursor_missing_or_stale', upserts: matching.slice(0, cap).map(toDeltaDto), removedIds: [], nextVersion: currentVersion, truncated: matching.length > cap, clearCache: scopeChanged }
  }
  if (parsedAfter === currentVersion) return { fullSnapshot: false, unchanged: true, upserts: [], removedIds: [], nextVersion: currentVersion, truncated: false, clearCache: false }
  const changedIds = [...new Set(db.prepare('SELECT event_id FROM calendar_version_log WHERE version>? AND version<=? ORDER BY version ASC').all(parsedAfter, currentVersion).map((l) => l.event_id))]
  const byId = new Map(allRows.map((r) => [r.id, r])), upserts = [], removedIds = []
  for (const id of changedIds) {
    const row = byId.get(id)
    if (!row || row.status === 'cancelled' || !allowed(row) || !inWindow(row)) removedIds.push(id)
    else upserts.push(toDeltaDto(row))
  }
  const truncated = upserts.length > cap
  return { fullSnapshot: false, unchanged: false, upserts: upserts.slice(0, cap), removedIds, nextVersion: truncated ? parsedAfter : currentVersion, truncated, clearCache: false }
}

export function issueFeedToken(db, { owner = 'local', scope = 'all', ttlDays = 90 } = {}) {
  const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''), now = Date.now(), expiresAt = new Date(now + Number(ttlDays) * DAY_MS).toISOString()
  db.prepare('INSERT INTO calendar_feed_tokens(token,owner,scope,expires_at,last_used,revoked,created_at) VALUES(?,?,?,?,NULL,0,?)').run(token, String(owner), String(scope), expiresAt, now)
  return { token, owner: String(owner), scope: String(scope), expiresAt, path: `/api/juscite-schedule-links/calendar-feed/content?token=${token}`, offlineNote: '应用关闭时订阅源离线，不提供云端常驻。' }
}
export function rotateFeedToken(db, { owner = 'local', scope = 'all', ttlDays = 90 } = {}) {
  db.prepare('UPDATE calendar_feed_tokens SET revoked=1 WHERE owner=? AND scope=? AND revoked=0').run(String(owner), String(scope))
  return issueFeedToken(db, { owner, scope, ttlDays })
}
export const revokeFeedToken = (db, token) => ({ revoked: db.prepare('UPDATE calendar_feed_tokens SET revoked=1 WHERE token=?').run(String(token || '')).changes > 0 })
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

const clampLimit = (raw) => { const n = Number(raw); return !Number.isFinite(n) || n <= 0 ? 200 : Math.min(Math.floor(n), 1000) }
const rowToEvent = (r) => (r === undefined ? undefined : { id: r.id, title: r.title, start: r.start, end: r.end, remindLeadMinutes: Number(r.remind_lead_minutes), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at) })

export function reminderWindowOf(ev, cfg) {
  const startMs = Date.parse(ev.start)
  return { fromMs: startMs - ev.remindLeadMinutes * 60_000, toMs: startMs + cfg.windowSeconds * 1000, key: ev.start }
}
export function evaluateReminder(ev, nowMs, cfg, alreadyDispatched) {
  const { fromMs, toMs } = reminderWindowOf(ev, cfg)
  const decision = { due: false, dispatched: alreadyDispatched, reason: alreadyDispatched ? 'already_dispatched' : nowMs < fromMs ? 'before_window' : nowMs > toMs ? 'after_window' : 'in_window', window: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() } }
  if (!alreadyDispatched && nowMs >= fromMs && nowMs <= toMs) {
    decision.due = true; decision.dispatched = true
    decision.notification = { title: ev.title, body: `日程临近：${ev.title}（${ev.start}）`, eventId: ev.id, remindAt: new Date(nowMs).toISOString() }
  }
  return decision
}

export function computeDeadline(start, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new BoardApiError('validation_error', 'start must be an ISO date (YYYY-MM-DD)', 400)
  if (!Number.isInteger(days) || days < 0 || days > 36500) throw new BoardApiError('validation_error', 'days must be an integer in [0, 36500]', 400)
  const base = new Date(`${start}T00:00:00Z`)
  if (Number.isNaN(base.getTime())) throw new BoardApiError('validation_error', `start is not a valid calendar date: ${start}`, 400)
  return {
    start, deadline: new Date(base.getTime() + days * DAY_MS).toISOString().slice(0, 10), days,
    basis: { method: 'generic calendar arithmetic (UTC day addition)', legalApplicabilityVerified: false, namedBasis: '新写（U-16：legal-cn-cases lcr/fees.py=费用分位、lcr/money.py=金额算术，均无期间/期限计算面）；时段校验借 money.py 半开段口径' },
  }
}

const REMINDER_DATE_RE = /(\d{4}[年/.\-]\d{1,2}[月/.\-]\d{1,2}[日]?)/gu
const REMINDER_TIME_RE = /(上午|下午|晚间|晚上|凌晨|早上)?\s*(\d{1,2})\s*[点时：:]\s*(\d{1,2})?\s*(分|半)?/gu
const REMINDER_KEYWORD_KINDS = Object.freeze([
  ['开庭', '开庭'], ['庭审', '开庭'], ['传票', '开庭'], ['保全到期', '财产保全到期'], ['保全期限', '财产保全到期'], ['财产保全', '财产保全到期'],
  ['举证期限', '举证到期'], ['举证', '举证到期'], ['证据交换', '举证到期'], ['上诉期限', '上诉期到期'], ['上诉', '上诉期到期'],
  ['时效到期', '诉讼时效到期'], ['诉讼时效', '诉讼时效到期'], ['时效', '诉讼时效到期'], ['缴费期限', '缴费'], ['缴费', '缴费'], ['交费', '缴费'], ['交纳', '缴费'],
  ['补正期限', '补正/材料提交'], ['补正', '补正/材料提交'], ['提交期限', '补正/材料提交'], ['提交', '补正/材料提交'],
])

function parseReminderDate(raw) {
  const text = raw.replace(/\s+/g, '')
  for (const re of [/^(\d{4})-(\d{1,2})-(\d{1,2})$/, /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/, /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/, /^(\d{4})年(\d{1,2})月(\d{1,2})日?$/]) {
    const m = re.exec(text)
    if (!m) continue
    const month = Number(m[2]), day = Number(m[3])
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    const iso = `${m[1]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    return trueDate(iso) ? iso : null
  }
  return null
}

function reminderTimeOf(match) {
  let hour = Number(match[2])
  if (!Number.isFinite(hour)) return null
  const period = match[1] || ''
  if (['下午', '晚间', '晚上'].includes(period) && hour < 12) hour += 12
  else if (period === '凌晨' && hour === 12) hour = 0
  const minute = match[4] === '半' ? 30 : match[3] !== undefined ? Number(match[3]) || 0 : 0
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : null
}

function reminderSpanOf(text, start, end) {
  let spanStart = Math.max(0, start - 30), spanEnd = Math.min(text.length, end + 30)
  for (let i = start - 1; i >= Math.max(0, start - 60); i--) if ('。\n；;！!？?'.includes(text[i])) { spanStart = i + 1; break }
  for (let i = end; i < Math.min(text.length, end + 60); i++) if ('。\n；;！!？?'.includes(text[i])) { spanEnd = i + 1; break }
  return { text: text.slice(spanStart, spanEnd).trim(), spanStart, spanEnd }
}

export function parseReminderCandidates(text) {
  if (typeof text !== 'string' || text.trim() === '') return { candidates: [], unparsed: [] }
  const candidates = [], unparsed = [], seen = new Set()
  const addCandidate = (date, time, span) => {
    const kind = REMINDER_KEYWORD_KINDS.find(([w]) => span.text.includes(w))?.[1] ?? '其他'
    const key = `${date}|${time ?? ''}|${span.spanStart}|${span.spanEnd}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ date, time, title: `${kind}：${span.text.length > 80 ? span.text.slice(0, 80) + '…' : span.text}`, spanStart: span.spanStart, spanEnd: span.spanEnd, kind })
  }
  for (const match of text.matchAll(REMINDER_DATE_RE)) {
    const raw = match[1], date = parseReminderDate(raw), dateStart = match.index, dateEnd = dateStart + raw.length
    if (date === null) { unparsed.push({ text: raw, index: dateStart, reason: '命中日期格式但不是真实日历日期（2026-02-30 这类串不猜测、不入候选）' }); continue }
    const timeMatches = [...text.slice(dateEnd, Math.min(text.length, dateEnd + 40)).matchAll(REMINDER_TIME_RE)]
    if (timeMatches.length === 0) { addCandidate(date, null, reminderSpanOf(text, dateStart, dateEnd)); continue }
    for (const tm of timeMatches) {
      const time = reminderTimeOf(tm)
      if (time === null) continue
      const timeStart = dateEnd + tm.index, timeEnd = timeStart + tm[0].length
      addCandidate(date, time, tm === timeMatches[0] ? reminderSpanOf(text, dateStart, timeEnd) : reminderSpanOf(text, timeStart, timeEnd))
    }
  }
  return { candidates, unparsed }
}

export function createScheduleBoardService(db) {
  return {
    create(input) {
      if (input.end !== undefined && input.end < input.start) throw new BoardApiError('validation_error', `event end ${input.end} < start ${input.start} (half-open segment convention; negative segment rejected)`, 400)
      const now = Date.now(), id = `evt_${randomUUID()}`
      db.prepare('INSERT INTO schedule_event (id, title, start, end, remind_lead_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, input.title, input.start, input.end ?? null, input.remindLeadMinutes ?? REMINDER_DEFAULTS.leadMinutes, now, now)
      return this.get(id)
    },
    get: (id) => rowToEvent(db.prepare("SELECT * FROM schedule_event WHERE id = ? AND kind='event'").get(id)),
    list: (opts = {}) => db.prepare("SELECT * FROM schedule_event WHERE kind='event' ORDER BY start ASC, id LIMIT ?").all(clampLimit(opts.limit)).map(rowToEvent),
    update(id, patch) {
      const cur = this.get(id)
      if (!cur) return undefined
      const next = { title: patch.title ?? cur.title, start: patch.start ?? cur.start, end: patch.end === undefined ? cur.end : patch.end, remindLeadMinutes: patch.remindLeadMinutes ?? cur.remindLeadMinutes }
      if (next.end !== null && next.end < next.start) throw new BoardApiError('validation_error', `event end ${next.end} < start ${next.start} (half-open segment convention; negative segment rejected)`, 400)
      db.prepare('UPDATE schedule_event SET title = ?, start = ?, end = ?, remind_lead_minutes = ?, updated_at = ?, revision=revision+1 WHERE id = ?').run(next.title, next.start, next.end, next.remindLeadMinutes, Date.now(), id)
      return this.get(id)
    },
    remove: (id) => Number(db.prepare("DELETE FROM schedule_event WHERE id = ? AND kind='event'").run(id).changes) > 0,
    hasDispatched: (eventId, windowKey) => !!db.prepare('SELECT 1 FROM reminder_dispatch WHERE event_id = ? AND window_key = ?').get(eventId, windowKey),
    recordDispatch: (eventId, windowKey) => { db.prepare('INSERT OR IGNORE INTO reminder_dispatch (event_id, window_key, dispatched_at) VALUES (?, ?, ?)').run(eventId, windowKey, Date.now()) },
    dispatchCount: () => Number(db.prepare('SELECT COUNT(*) AS n FROM reminder_dispatch').get().n),
    count: () => Number(db.prepare("SELECT COUNT(*) AS n FROM schedule_event WHERE kind='event'").get().n),
    close: () => db.close(),
  }
}

export const createDeadlineService = (db, opts) => buildDeadlineService({ BoardApiError, bumpCalendarVersion }, db, opts)
export const createHearingService = (db, opts) => buildHearingService({ BoardApiError, bumpCalendarVersion }, db, opts)

function dispatchReminderRow(db, board, cfg, deps, ev, decision, now) {
  const windowKey = reminderWindowOf(ev, cfg).key
  const inserted = Number(db.prepare("INSERT OR IGNORE INTO reminder_delivery(event_id,window_key,channel,status,queued_at) VALUES (?,?,?,'queued',?)").run(ev.id, windowKey, 'system', now).changes) > 0
  board.recordDispatch(ev.id, windowKey)
  if (!inserted || typeof deps.notify !== 'function') return
  const markSent = (ts) => db.prepare("UPDATE reminder_delivery SET status='sent',sent_at=? WHERE event_id=? AND window_key=? AND channel=? AND status='queued'").run(ts, ev.id, windowKey, 'system')
  try {
    const delivered = deps.notify(decision.notification)
    if (delivered && typeof delivered === 'object' && typeof delivered.then === 'function') delivered.then((ok) => { if (ok !== false) markSent(Date.now()) }).catch(() => {})
    else if (delivered !== false) markSent(now)
  } catch {}
}

export function mountBoardFace(ctx, config, deps = {}) {
  const db = openScheduleBoardDatabase(resolveBoardDbPath(config))
  const board = createScheduleBoardService(db)
  const ownerRead = (path, request, stepUp) => boardOwnerRead(BoardApiError, config, request, path, stepUp)
  const readCase = deps.readCase || ((id, req) => ownerRead(`${PLUGIN_API_PREFIX}/api/juscite-cases/workbench/case?id=${encodeURIComponent(id)}`, req))
  const deadlines = createDeadlineService(db, {
    readCalendarYear: deps.readCalendarYear || ((country, region, year, req) => ownerRead('/v1/juscite.deadline.law/calendar?' + new URLSearchParams({ year, country, ...(region === null ? {} : { region }) }), req)),
    readCase, ...(deps.now ? { now: deps.now } : {}),
  })
  const hearings = createHearingService(db, { readCase, ...(deps.now ? { now: deps.now } : {}) })
  ctx.effect(() => () => { try { db.close() } catch {} })
  const cfg = {
    mode: config?.reminder?.mode === 'interval' ? 'interval' : REMINDER_DEFAULTS.mode,
    intervalSeconds: Number.isFinite(config?.reminder?.intervalSeconds) ? Math.min(Math.max(Math.floor(config.reminder.intervalSeconds), 30), 3600) : REMINDER_DEFAULTS.intervalSeconds,
    leadMinutes: Number.isFinite(config?.reminder?.leadMinutes) ? Math.min(Math.max(Math.floor(config.reminder.leadMinutes), 0), 1440) : REMINDER_DEFAULTS.leadMinutes,
    windowSeconds: Number.isFinite(config?.reminder?.windowSeconds) ? Math.min(Math.max(Math.floor(config.reminder.windowSeconds), 0), 600) : REMINDER_DEFAULTS.windowSeconds,
  }
  const decide = (ev, nowMs) => evaluateReminder(ev, nowMs, cfg, board.hasDispatched(ev.id, reminderWindowOf(ev, cfg).key))
  const remind = (ev) => { const d = decide(ev, Date.now()); if (d.due) dispatchReminderRow(db, board, cfg, deps, ev, d, Date.now()); return d }
  registerAllBoardRoutes(ctx, { BoardApiError, db, board, deadlines, hearings, config, deps, ownerRead, remind, bumpCalendarVersion, computeDeadline, parseReminderCandidates, queryCalendarDelta, issueFeedToken, rotateFeedToken, revokeFeedToken, verifyFeedToken })
  let timer
  if (cfg.mode === 'interval') {
    timer = setInterval(() => {
      const now = Date.now(), due = db.prepare("SELECT * FROM schedule_event WHERE kind='deadline' AND origin_json IS NOT NULL AND status='queued' AND due_date=?").all(new Date(now + 28800000).toISOString().slice(0, 10))
      for (const ev of [...board.list({ limit: 1000 }), ...due.map((r) => ({ ...rowToEvent(r), title: '待复核期限提醒', start: r.due_date + 'T09:00:00+08:00' }))]) {
        const d = decide(ev, now)
        if (d.due) dispatchReminderRow(db, board, cfg, deps, ev, d, now)
      }
    }, cfg.intervalSeconds * 1000)
    timer.unref?.()
    ctx.effect(() => () => { clearInterval(timer) })
  }
  return { board, deadlines, db, cfg, timer: () => timer }
}
