/**
 * Juscite scheduled LLM jobs — durable user-level cron over links.db (SCHEDULE-JOBS-SQL-01).
 * Adapted from upstream-scheduler (PolyForm-Noncommercial-1.0.0; see LICENSE-upstream.txt).
 * @module @juscite/dsh-schedule-links/scheduled-jobs
 */
import { randomUUID } from 'node:crypto'
import { Cron } from './vendor/@deepseek-ai/dsh-util-time/lib/index.js'
import {
  cancelJobRun, createJobRow, dispatchRun, flipJobEnabled, monitorRun,
  resumeDispatch, runJobManual, toJob, toRun, updateJobRow,
} from './lib/jobs-runtime.js'
import { iso, scheduleLinksError, str } from './lib/shared.js'

export const SCHEDULER_INTERVAL_MS = 30_000
export const AUTOMATION_CATCH_UP_WINDOW_MS = 24 * 60 * 60 * 1000
export const TASK_RESPONSE_TIMEOUT_MS = 30 * 60_000

const UTC_ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const TASK_INTENT_RE = /提醒|记得|安排|创建任务|建任务|提交|完成|办理|处理|跟踪|发送|递交|会见|开会|会议|归档|整理|汇报|回复|回电话|审查|出具|起草|缴费/
const COURT_TERMS = /法院|开庭|庭审|传票|宣判|送达|合议庭/
const AMBIGUOUS_TIME_RE = /(尽快|尽早|稍后|近期|月底前|月底|月初|年底前|年底|年内|下班前|周末前|过两天|改天)/
const RELATIVE_DAYS = { 今天: 0, 明天: 1, 后天: 2, 大后天: 3 }
const WEEKDAY_NAMES = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

function integerIn(value, min, max, label) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw scheduleLinksError(`${label} 必须是 ${min}..${max} 的整数`, 400)
  return parsed
}

function canonicalUtcIso(value, label) {
  const text = str(value)
  if (!UTC_ISO_MS.test(text) || !Number.isFinite(Date.parse(text))) throw scheduleLinksError(`${label} 必须是 UTC ISO 毫秒字符串（如 2026-12-07T01:00:00.000Z）`, 400)
  return text
}

function defaultTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return typeof zone === 'string' && zone !== '' ? zone : 'UTC'
}

function assertCronAccepts(expression, timeZone, schedule) {
  const parsed = Cron.parse(expression, timeZone)
  if (parsed.kind !== 'accepted') throw scheduleLinksError(`schedule_${parsed.reason}: ${expression} @ ${timeZone}`, 400)
  return schedule
}

export function parseScheduleInput(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const kind = str(raw.kind)
  if (kind === 'manual') return { kind: 'manual' }
  if (kind === 'at') return { kind: 'at', at: canonicalUtcIso(raw.at, 'at（一次性时间）') }
  if (kind === 'interval') return { kind: 'interval', everyMinutes: integerIn(raw.everyMinutes, 1, 525600, 'everyMinutes'), anchorAt: canonicalUtcIso(raw.anchorAt ?? raw.anchor_at, 'anchorAt（锚点时间）') }
  if (kind === 'daily') {
    const hour = integerIn(raw.hour, 0, 23, 'hour'), minute = integerIn(raw.minute, 0, 59, 'minute')
    const timeZone = str(raw.timeZone ?? raw.time_zone) || defaultTimeZone()
    return assertCronAccepts(`${minute} ${hour} * * *`, timeZone, { kind: 'daily', hour, minute, timeZone })
  }
  if (kind === 'cron') {
    const expression = str(raw.expression), timeZone = str(raw.timeZone ?? raw.time_zone) || defaultTimeZone()
    if (!/^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(expression)) throw scheduleLinksError('cron expression 必须是五个数字字段', 400)
    return assertCronAccepts(expression, timeZone, { kind: 'cron', expression, timeZone })
  }
  throw scheduleLinksError('schedule.kind 只支持 manual / at / interval / daily / cron', 400)
}

function cronPartsOf(schedule) {
  if (schedule.kind === 'cron') return { expression: schedule.expression, timeZone: schedule.timeZone }
  if (schedule.kind === 'daily') return { expression: `${schedule.minute} ${schedule.hour} * * *`, timeZone: schedule.timeZone }
  return null
}

function firstNextRunAt(schedule, nowMs) {
  if (schedule.kind === 'manual') return ''
  if (schedule.kind === 'at') return schedule.at
  if (schedule.kind === 'interval') return schedule.anchorAt
  const cron = cronPartsOf(schedule), parsed = Cron.parse(cron.expression, cron.timeZone)
  if (parsed.kind !== 'accepted') throw scheduleLinksError(`schedule_${parsed.reason}`, 400)
  return parsed.rule.next(nowMs)
}

function resolveOccurrence(job, nowMs) {
  const schedule = JSON.parse(job.schedule_json)
  if (schedule.kind === 'at') return { occurrenceAt: schedule.at, nextScheduledAt: '' }
  if (schedule.kind === 'interval') {
    const period = schedule.everyMinutes * 60_000, due = Date.parse(job.next_run_at)
    if (!Number.isFinite(due)) throw scheduleLinksError(`定时任务 ${job.id} 的 next_run_at 不是有效时间`, 500)
    const latest = due + Math.floor((nowMs - due) / period) * period
    return { occurrenceAt: iso(latest), nextScheduledAt: iso(latest + period) }
  }
  const cron = cronPartsOf(schedule), parsed = Cron.parse(cron.expression, cron.timeZone)
  if (parsed.kind !== 'accepted') throw scheduleLinksError(`schedule_${parsed.reason}`, 400)
  const resolved = parsed.rule.resolve(job.next_run_at || parsed.rule.next(nowMs), nowMs)
  return { occurrenceAt: resolved.occurrenceAt, nextScheduledAt: resolved.nextScheduledAt }
}

function countCoalescedMissed(schedule, dueAt, nowMs) {
  if (schedule.kind === 'interval') return Math.max(0, Math.floor((nowMs - dueAt) / (schedule.everyMinutes * 60_000)))
  if (schedule.kind !== 'cron' && schedule.kind !== 'daily') return 0
  const cron = cronPartsOf(schedule), parsed = Cron.parse(cron.expression, cron.timeZone)
  if (parsed.kind !== 'accepted') return 0
  let cursor = dueAt, count = 0
  for (let i = 0; i < 48 && cursor <= nowMs; i += 1) {
    count += 1
    const nextMs = Date.parse(parsed.rule.next(cursor))
    if (!Number.isFinite(nextMs) || nextMs <= cursor) break
    cursor = nextMs
  }
  return Math.max(0, count - 1)
}

function handleExpiredAutomation(db, job, schedule, nowMs) {
  const ts = iso(nowMs)
  if (schedule.kind === 'at') {
    const upd = db.prepare(`UPDATE scheduled_jobs SET enabled = 0, next_run_at = NULL, last_status = 'expired', last_message = 'MISSED_WINDOW_EXCEEDED', revision = revision + 1, updated_at = ?
      WHERE id = ? AND revision = ? AND (next_run_at IS ?)`).run(ts, job.id, job.revision, job.next_run_at || null)
    return upd.changes === 1 ? { jobId: job.id, action: 'expired', errorCode: 'MISSED_WINDOW_EXCEEDED', coalescedMissedCount: 0 } : null
  }
  let nextFuture = ''
  try { nextFuture = resolveOccurrence(job, nowMs).nextScheduledAt } catch {}
  const upd = db.prepare(`UPDATE scheduled_jobs SET next_run_at = ?, last_status = 'skipped', last_message = 'MISSED_WINDOW_EXCEEDED', revision = revision + 1, updated_at = ?
    WHERE id = ? AND revision = ? AND (next_run_at IS ?)`).run(nextFuture || null, ts, job.id, job.revision, job.next_run_at || null)
  return upd.changes === 1 ? { jobId: job.id, action: 'skipped', errorCode: 'MISSED_WINDOW_EXCEEDED', nextRunAt: nextFuture, coalescedMissedCount: 0 } : null
}

function claimJobOccurrence(s, job, occurrenceAt, nextScheduledAt, triggerKind, clientRunId, opts = {}) {
  const ts = iso(s.now()), occurrenceKey = triggerKind === 'manual' ? `manual:${clientRunId}` : `occ:${occurrenceAt}`, runId = `run_${randomUUID()}`
  const schedule = JSON.parse(job.schedule_json)
  const coalescedMissedCount = Number.isInteger(opts.coalescedMissedCount) && opts.coalescedMissedCount > 0 ? opts.coalescedMissedCount : 0
  const config = { title: job.title, prompt: job.prompt, workspaceRoot: job.workspace_root, modelId: job.model_id, mode: job.mode, schedule, coalescedMissedCount }
  s.db.exec('SAVEPOINT scheduled_claim')
  let claimed = null
  try {
    if (opts.expectedRevision !== undefined && Number(job.revision) !== Number(opts.expectedRevision)) return null
    const busy = s.db.prepare("SELECT id FROM scheduled_job_runs WHERE job_id = ? AND status IN ('queued','running','cancelling') LIMIT 1").get(job.id)
    if (!busy) {
      const expectedRev = opts.expectedRevision !== undefined ? Number(opts.expectedRevision) : Number(job.revision)
      const expectedNext = opts.expectedNextRunAt !== undefined ? (opts.expectedNextRunAt || null) : (job.next_run_at || null)
      const statusMsg = coalescedMissedCount > 0 ? `已合并 ${coalescedMissedCount} 次错过运行` : ''
      const guard = s.db.prepare("UPDATE scheduled_jobs SET last_status = 'queued', last_message = ?, next_run_at = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ? AND (next_run_at IS ?)")
        .run(statusMsg, nextScheduledAt || null, ts, job.id, expectedRev, expectedNext)
      if (guard.changes === 1) {
        const info = s.db.prepare("INSERT INTO scheduled_job_runs (id, job_id, occurrence_key, trigger_kind, scheduled_at, job_revision, config_json, status, client_request_id, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?) ON CONFLICT(job_id, occurrence_key) DO NOTHING")
          .run(runId, job.id, occurrenceKey, triggerKind, occurrenceAt, expectedRev, JSON.stringify(config), runId, ts)
        if (info.changes === 1) {
          if (schedule.kind === 'at') s.db.prepare('UPDATE scheduled_jobs SET enabled = 0 WHERE id = ?').run(job.id)
          claimed = s.getRunRow(runId)
        }
      }
    }
  } finally { s.db.exec('RELEASE scheduled_claim') }
  return claimed
}

function ensureNextRuns(db, nowMs) {
  const rows = db.prepare("SELECT * FROM scheduled_jobs WHERE enabled = 1 AND deleted_at IS NULL AND json_extract(schedule_json, '$.kind') <> 'manual' AND (next_run_at IS NULL OR next_run_at = '')").all()
  for (const row of rows) {
    try {
      const next = firstNextRunAt(JSON.parse(row.schedule_json), nowMs)
      db.prepare('UPDATE scheduled_jobs SET next_run_at = ? WHERE id = ? AND (next_run_at IS NULL OR next_run_at = ?)').run(next, row.id, row.next_run_at ?? '')
    } catch (error) {
      db.prepare('UPDATE scheduled_jobs SET last_status = ?, last_message = ?, updated_at = ? WHERE id = ?').run('error', `定时表达式无效：${error instanceof Error ? error.message : String(error)}`, iso(nowMs), row.id)
    }
  }
}

function processDueAutomationsImpl(s, nowMs, { dispatch = true } = {}) {
  ensureNextRuns(s.db, nowMs)
  const results = [], cutoffMs = nowMs - AUTOMATION_CATCH_UP_WINDOW_MS
  const due = s.db.prepare("SELECT * FROM scheduled_jobs WHERE enabled = 1 AND deleted_at IS NULL AND json_extract(schedule_json, '$.kind') <> 'manual' AND next_run_at IS NOT NULL AND next_run_at <> '' ORDER BY next_run_at, id").all()
  for (const job of due) {
    if (s.runningJobs.has(job.id)) continue
    const dueAt = Date.parse(job.next_run_at)
    if (!Number.isFinite(dueAt) || dueAt > nowMs) continue
    const schedule = JSON.parse(job.schedule_json)
    if (dueAt < cutoffMs) { const r = handleExpiredAutomation(s.db, job, schedule, nowMs); if (r) results.push(r); continue }
    const occurrence = resolveOccurrence(job, nowMs)
    if (Date.parse(occurrence.occurrenceAt) > nowMs) continue
    const coalescedMissedCount = countCoalescedMissed(schedule, dueAt, nowMs)
    const run = s.claimOccurrence(job, occurrence.occurrenceAt, occurrence.nextScheduledAt, 'scheduled', undefined, { expectedRevision: job.revision, expectedNextRunAt: job.next_run_at, coalescedMissedCount })
    if (run === null) continue
    results.push({ jobId: job.id, action: 'claimed', runId: run.id, occurrenceAt: occurrence.occurrenceAt, coalescedMissedCount })
    if (dispatch && s.admitted()) void dispatchRun(s, run)
  }
  return results
}

function recoverJobRuns(s) {
  for (const run of s.db.prepare("SELECT * FROM scheduled_job_runs WHERE status = 'queued' AND thread_id IS NULL ORDER BY started_at").all()) void dispatchRun(s, run)
  for (const run of s.db.prepare("SELECT * FROM scheduled_job_runs WHERE status = 'queued' AND thread_id IS NOT NULL AND (turn_id IS NULL OR turn_id = '') ORDER BY started_at").all()) void resumeDispatch(s, run)
  for (const run of s.db.prepare("SELECT * FROM scheduled_job_runs WHERE status IN ('running','cancelling') AND thread_id IS NOT NULL AND turn_id IS NOT NULL ORDER BY started_at").all()) {
    s.runningJobs.add(run.job_id); void monitorRun(s, run.id, run.thread_id, run.turn_id)
  }
}

function listJobRows(db, input, runtimeStatus) {
  const limit = Math.min(Math.max(Number(input?.limit) || 100, 1), 500), active = input?.active === true || input?.active === 1 || input?.active === 'true'
  const where = active ? 'WHERE deleted_at IS NULL AND enabled = 1' : 'WHERE deleted_at IS NULL'
  return { items: db.prepare(`SELECT * FROM scheduled_jobs ${where} ORDER BY updated_at DESC, id LIMIT ?`).all(limit).map(toJob), total: Number(db.prepare(`SELECT COUNT(*) AS n FROM scheduled_jobs ${where}`).get().n), runtimeStatus }
}

export function createScheduledJobsService({ db, clock, transport }) {
  if (typeof transport !== 'function') throw new Error('createScheduledJobsService 需要 transport（本机 loopback 纯运输）')
  let ticker = null, ticking = false, disposed = false, admittedHeaders = null, runtimeStatus = 'unauthenticated'
  const s = {
    db, now: () => (typeof clock === 'function' ? clock() : Date.now()), responseTimeoutMs: TASK_RESPONSE_TIMEOUT_MS,
    runningJobs: new Set(), pollers: new Map(), parseScheduleInput, firstNextRunAt,
    getJobRow: (id) => db.prepare('SELECT * FROM scheduled_jobs WHERE id = ? AND deleted_at IS NULL').get(str(id)),
    getRunRow: (id) => db.prepare('SELECT * FROM scheduled_job_runs WHERE id = ?').get(str(id)),
    admitted: () => admittedHeaders !== null,
    async call({ path, method = 'GET', body, signal }) {
      const response = await transport({ path, method, body, signal, headers: admittedHeaders })
      if (!response.ok && (response.status === 401 || response.status === 403)) { admittedHeaders = null; runtimeStatus = 'auth_paused' }
      return response
    },
  }
  s.claimOccurrence = (job, occAt, nextAt, kind, clientRunId, opts) => claimJobOccurrence(s, job, occAt, nextAt, kind, clientRunId, opts)
  const recoverRuns = async () => { if (!disposed && s.admitted()) recoverJobRuns(s) }
  const tick = async (nowMs = s.now()) => {
    if (ticking || disposed) return
    ticking = true
    try { ensureNextRuns(db, nowMs); if (s.admitted()) processDueAutomationsImpl(s, nowMs, { dispatch: true }) } finally { ticking = false }
  }
  ticker = setInterval(() => { void tick() }, SCHEDULER_INTERVAL_MS); ticker.unref?.()
  return {
    list: (input = {}) => listJobRows(db, input, runtimeStatus),
    get({ id }) {
      const row = s.getJobRow(str(id))
      if (row === undefined) throw scheduleLinksError(`定时任务不存在: ${str(id)}`, 404)
      return { job: toJob(row), runs: db.prepare('SELECT * FROM scheduled_job_runs WHERE job_id = ? ORDER BY started_at DESC, id DESC LIMIT 100').all(row.id).map(toRun), runtimeStatus }
    },
    create: (input) => createJobRow(s, input),
    update: (input) => updateJobRow(s, input),
    pause: ({ id, expectedRevision }) => flipJobEnabled(s, { id, expectedRevision, enabled: 0 }),
    delete: ({ id, expectedRevision }) => flipJobEnabled(s, { id, expectedRevision, deleted: true }),
    run: (input) => runJobManual(s, input),
    cancelRun: (input) => cancelJobRun(s, input),
    tick,
    processDueAutomations: (nowMs = s.now(), opts) => processDueAutomationsImpl(s, nowMs, opts),
    claimOccurrence: s.claimOccurrence,
    recoverRuns,
    admitSession(request) {
      const headers = request?.headers instanceof Headers ? request.headers : new Headers(request?.headers ?? {})
      const captured = {}
      if (headers.get('cookie')) captured.cookie = headers.get('cookie')
      if (headers.get('authorization')) captured.authorization = headers.get('authorization')
      admittedHeaders = captured; runtimeStatus = 'ok'; void recoverRuns()
      return { ok: true, admitted: true }
    },
    close() {
      disposed = true; if (ticker !== null) { clearInterval(ticker); ticker = null }
      for (const c of s.pollers.values()) c.abort()
      s.pollers.clear(); admittedHeaders = null; runtimeStatus = 'unauthenticated'
    },
  }
}

function readLocalTime(source) {
  const matched = /(上午|早上|凌晨|下午|傍晚|晚上)?\s*(\d{1,2})\s*[点时](?::\s*(\d{1,2})\s*分?)?|(\d{1,2})[:：](\d{2})/.exec(source)
  if (!matched) return null
  const meridiem = matched[1] || ''
  let hour = Number(matched[2] ?? matched[4])
  const minute = Number(matched[3] ?? matched[5] ?? 0)
  if (!Number.isInteger(hour) || hour > 24 || !Number.isInteger(minute) || minute > 59) return null
  if ((meridiem === '下午' || meridiem === '傍晚' || meridiem === '晚上') && hour < 12) hour += 12
  if (meridiem === '凌晨' && hour === 12) hour = 0
  if (hour === 24) hour = 0
  return { hour, minute, text: matched[0].trim() }
}

function readLocalDate(source, anchor) {
  const absolute = /(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?|(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(source)
  if (absolute) {
    const year = absolute[1] !== undefined ? Number(absolute[1]) : anchor.getFullYear()
    const month = Number(absolute[2] ?? absolute[4]), day = Number(absolute[3] ?? absolute[5])
    const date = new Date(year, month - 1, day)
    return Number.isNaN(date.getTime()) || date.getMonth() !== month - 1 || date.getDate() !== day ? null : { date, text: absolute[0] }
  }
  const relative = /(今天|明天|后天|大后天)|(下?)周([一二三四五六日天])/.exec(source)
  if (!relative) return null
  const date = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate())
  if (relative[1]) { date.setDate(date.getDate() + RELATIVE_DAYS[relative[1]]); return { date, text: relative[1] } }
  const weekday = WEEKDAY_NAMES[relative[3]], todayIdx = date.getDay() === 0 ? 7 : date.getDay(), delta = (weekday - todayIdx + 7) % 7
  date.setDate(date.getDate() + (delta === 0 ? (relative[2] === '下' ? 7 : 0) : relative[2] === '下' && todayIdx < weekday ? delta + 7 : delta))
  return { date, text: relative[0] }
}

export function prepareFromText(text, now = Date.now()) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw === '' || !TASK_INTENT_RE.test(raw)) {
    return { candidates: [], ambiguities: [raw === '' ? '未提供文本；请输入一句带时间/范围/目标任务的话，例如「下周三 10 点提醒我提交答辩」。' : '未从文本解析出目标任务或时间（例如「下周三 10 点提醒我提交答辩」）；纯闲聊不建任务候选。'] }
  }
  const anchor = new Date(now), hasCourt = COURT_TERMS.test(raw), ambiguous = AMBIGUOUS_TIME_RE.exec(raw)
  const datePart = readLocalDate(raw, anchor), timePart = readLocalTime(raw)
  const matchedSpans = [datePart?.text, timePart?.text, ambiguous?.[1]].filter(Boolean)
  let title = raw
  for (const span of matchedSpans) title = title.replace(span, ' ')
  title = title.replace(/^[，。！？,.\s]*(请|麻烦|帮忙|帮我|帮我一下|记得|提醒我?)+/u, '').replace(/[，。！？,.\s]+/gu, ' ').trim() || raw.replace(/[，。！？,.\s]+/gu, ' ').trim()
  const ambiguities = []
  let dueAt = null, confidence = 'low'
  if (datePart !== null && timePart !== null && !hasCourt) {
    dueAt = new Date(datePart.date.getFullYear(), datePart.date.getMonth(), datePart.date.getDate(), timePart.hour, timePart.minute).toISOString(); confidence = 'high'
  } else if (hasCourt) {
    ambiguities.push('文本含法院/诉讼事项：不因文本出现日期自动安排；请按法院通知人工确认时间后填写再建单。')
    if (datePart !== null) ambiguities.push(`识别到日期「${datePart.text}」但已保待填（dueAt=null）。`)
  } else if (ambiguous !== null) ambiguities.push(`时间短语「${ambiguous[1]}」不指向具体时点，保留待填（dueAt=null）；请人工确认后填写。`)
  else if (datePart !== null) ambiguities.push(`只识别到日期「${datePart.text}」、未指定时点，保留待填（dueAt=null）。`)
  else ambiguities.push('未识别到时间或范围；候选已保待填（dueAt=null），请人工确认时间后填写再建单。')
  return { candidates: [{ title, dueAt, range: matchedSpans.join(' ') || '', confidence }], ambiguities }
}
