/**
 * Juscite scheduled LLM jobs — durable user-level cron over the existing
 * links.db (SCHEDULE-JOBS-SQL-01 fixed contract, package P08-W01).
 *
 * 来源登记（许可证义务第 2 条）：本文件为「复制后适配」件。
 *   来源仓库：upstream-doc-tools（PolyForm-Noncommercial-1.0.0；许可证全文见本目录
 *   LICENSE-upstream-doc-tools.txt）
 *   原文件：
 *     apps/desktop-upstream-doc-tools/src/main/schedule-runtime.ts（55–694 行）
 *     apps/desktop-upstream-doc-tools/src/main/schedule-runtime-helpers.ts（73–172 行）
 *   改了什么：转写母本 ScheduleRuntime 的任务状态机（tick 重入布尔＋per-job
 *   在途 Set、ensureNextRuns、runTaskInternal→POST thread/turn→monitorTaskTurn
 *   轮询真实终态）为 ESM 工厂 createScheduledJobsService；持久层由 AppSettings
 *   JSON 改为现 links.db 的 scheduled_jobs/scheduled_job_runs 两表（DDL 在
 *   index.js openScheduleLinksDatabase）；每日/cron 调度计算由母本本机 Date
 *   算法改为本机原 DSH @deepseek-ai/dsh-util-time 0.2.2-rc.5 Cron（IANA 时
 *   区、resolve 只补最近一轮）；传输由 Electron 内部 HTTP 私服改为本机
 *   JUSCITE_RUNTIME_URL loopback（businessRequest 纯运输段，凭据来自
 *   admitSession 的进程闭包）；按固定合同移除 createServer/listen、
 *   AppSettings、powerSaveBlocker、Electron app paths、旧全局模型 resolver
 *   回退、源 daily 本机 Date 算法；reasoningEffort 不发（现 turn 入口
 *   http-server.ts 未接该字段）。
 *
 * 任务/运行记录只扩现 links.db；30 秒 ticker；先短事务 claim occurrence 再投
 * 真正 Pi turn；任务在途不重叠；interval 锚定已存 nextRunAt 按整数周期推进；
 * at 一次（claim 后 enabled=0）；manual 无 next；漏跑合并最近一轮；重启按
 * recovery 四态查询已知回合，不重新付费跑已完成结果。后台登录信息（cookie/
 * authorization 两头）只在进程内存，绝不写 DB/配置/日志。
 *
 * @module @juscite/dsh-schedule-links/scheduled-jobs
 */

import { randomUUID } from 'node:crypto'
import { Cron } from './vendor/@deepseek-ai/dsh-util-time/lib/index.js'

/** 母本 schedule-runtime-helpers.ts:73 的 30 秒 ticker 周期。 */
export const SCHEDULER_INTERVAL_MS = 30_000
/** P10-W05 (A1114): doc-bridge AutomationScheduler 24 小时补跑窗（超过则 once=expired / 周期=skipped）。 */
export const AUTOMATION_CATCH_UP_WINDOW_MS = 24 * 60 * 60 * 1000
/** 母本 schedule-runtime-helpers.ts:75 的 30 分钟回合超时。 */
export const TASK_RESPONSE_TIMEOUT_MS = 30 * 60_000
/** 母本 waitForAssistantText 的轮询间隔（1.5 秒）。 */
const POLL_INTERVAL_MS = 1_500
/** 超时 interrupt(discard:false) 后等待真实终态的窗口。 */
const CANCEL_WAIT_MS = 60_000
/** run 行状态闭集（queued/running/cancelling = 在途；其余为真实终态）。 */
const IN_FLIGHT_STATUSES = ['queued', 'running', 'cancelling']

/** Build an Error carrying the HTTP status the route wrapper should answer with（同 index.js scheduleLinksError）。 */
function scheduleLinksError(message, status = 400) {
  const error = new Error(message)
  error.scheduleLinksStatus = status
  return error
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

function iso(ms) {
  return new Date(ms).toISOString()
}

/** 母本 helpers.ts:103 isRunningStatus（真实回合运行态闭集）。 */
function isRunningStatus(status) {
  return status === 'queued' || status === 'in_progress' || status === 'started' || status === 'running'
}

/** 母本 helpers.ts:147 summarizeTaskResult（结果摘要截断 1000 字）。 */
function summarizeTaskResult(text) {
  const trimmed = text.trim()
  if (!trimmed) return 'Completed'
  return trimmed.length > 1_000 ? `${trimmed.slice(0, 1_000)}...` : trimmed
}

/** 母本 helpers.ts:88 runtimeErrorMessage（HTTP 错误体读人话）。 */
function runtimeErrorMessage(result, fallback) {
  const body = result?.json
  if (body && typeof body === 'object') {
    if (typeof body.message === 'string' && body.message.trim()) return body.message.trim()
    const error = body.error
    if (typeof error === 'string' && error.trim()) return error.trim()
    if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.trim()) return error.message.trim()
  }
  return fallback
}

/** 母本 helpers.ts:107 latestAssistantText（取该回合最后一条 assistant 文本）。 */
function latestAssistantText(detail, { turnId } = {}) {
  const turns = Array.isArray(detail?.turns) ? detail.turns : []
  const singleTurnId = turns.length === 1 ? turns[0].id : ''
  const items = [
    ...(Array.isArray(detail?.items) ? detail.items : []).map((item) => ({ ...item, turnId: item.turnId || singleTurnId || undefined })),
    ...turns.flatMap((turn) => (Array.isArray(turn.items) ? turn.items : []).map((item) => ({ ...item, turnId: item.turnId || turn.id }))),
  ]
  const scoped = turnId ? items.filter((item) => item.turnId === turnId) : items
  for (let index = scoped.length - 1; index >= 0; index -= 1) {
    const item = scoped[index]
    if (item.kind !== 'assistant_text' && item.kind !== 'agent_message') continue
    const text = (item.text ?? item.detail ?? item.summary ?? '').trim()
    if (text) return text
  }
  return ''
}

/** 可被 close() abort 打断的轮询睡眠。 */
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve() }
    signal?.addEventListener('abort', done)
  })
}

/** 母本 schedule-runtime.ts:48 scheduledThreadTitle。 */
function scheduledThreadTitle(title) {
  const trimmed = title.trim()
  const prefix = '[Scheduled task]'
  const suffix = Array.from(trimmed).slice(0, 4).join('')
  return suffix ? `${prefix} ${suffix}` : prefix
}

const UTC_ISO_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function integerIn(value, min, max, label) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw scheduleLinksError(`${label} 必须是 ${min}..${max} 的整数`, 400)
  }
  return parsed
}

function canonicalUtcIso(value, label) {
  const text = str(value)
  if (!UTC_ISO_MS.test(text) || !Number.isFinite(Date.parse(text))) {
    throw scheduleLinksError(`${label} 必须是 UTC ISO 毫秒字符串（如 2026-12-07T01:00:00.000Z）`, 400)
  }
  return text
}

/** 默认 IANA 时区只在创建时解析一次并持久化（之后不随系统区漂移）。 */
function defaultTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return typeof zone === 'string' && zone !== '' ? zone : 'UTC'
}

/** 校验 schedule 输入并返回固定合同 schedule_json_union 形态（校验先于 INSERT）。 */
export function parseScheduleInput(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const kind = str(raw.kind)
  if (kind === 'manual') return { kind: 'manual' }
  if (kind === 'at') {
    return { kind: 'at', at: canonicalUtcIso(raw.at, 'at（一次性时间）') }
  }
  if (kind === 'interval') {
    const everyMinutes = integerIn(raw.everyMinutes, 1, 525600, 'everyMinutes')
    return { kind: 'interval', everyMinutes, anchorAt: canonicalUtcIso(raw.anchorAt ?? raw.anchor_at, 'anchorAt（锚点时间）') }
  }
  if (kind === 'daily') {
    const hour = integerIn(raw.hour, 0, 23, 'hour')
    const minute = integerIn(raw.minute, 0, 59, 'minute')
    const timeZone = str(raw.timeZone ?? raw.time_zone) || defaultTimeZone()
    return assertCronAccepts(`${minute} ${hour} * * *`, timeZone, { kind: 'daily', hour, minute, timeZone })
  }
  if (kind === 'cron') {
    const expression = str(raw.expression)
    const timeZone = str(raw.timeZone ?? raw.time_zone) || defaultTimeZone()
    if (!/^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(expression)) {
      throw scheduleLinksError('cron expression 必须是五个数字字段', 400)
    }
    return assertCronAccepts(expression, timeZone, { kind: 'cron', expression, timeZone })
  }
  throw scheduleLinksError('schedule.kind 只支持 manual / at / interval / daily / cron', 400)
}

/** cron_snippet 前半：Cron.parse 拒绝时具名 400。 */
function assertCronAccepts(expression, timeZone, schedule) {
  const parsed = Cron.parse(expression, timeZone)
  if (parsed.kind !== 'accepted') {
    throw scheduleLinksError(`schedule_${parsed.reason}: ${expression} @ ${timeZone}`, 400)
  }
  return schedule
}

/**
 * 用户级定时 LLM 任务服务（SCHEDULE-JOBS-SQL-01 fixed contract）。
 * @param {{ db: import('node:sqlite').DatabaseSync, clock?: () => number,
 *   transport: (call: { path: string, method?: string, body?: unknown, signal?: AbortSignal }) => Promise<{ ok: boolean, status: number, json: unknown }> }} deps
 *   transport 为 cases/leads.js businessRequest 纯运输段的同形调用（本机
 *   127.0.0.1 loopback；凭据由本服务 admitSession 闭包经 headers 传入）。
 */
export function createScheduledJobsService({ db, clock, transport }) {
  if (typeof transport !== 'function') throw new Error('createScheduledJobsService 需要 transport（本机 loopback 纯运输）')
  const now = () => (typeof clock === 'function' ? clock() : Date.now())

  let ticker = null
  let ticking = false
  let disposed = false
  /** 母本 runningTaskIds：per-job 在途集合（在途不重叠的内存面）。 */
  const runningJobs = new Set()
  /** runId → AbortController（close 时 abort 全部轮询）。 */
  const pollers = new Map()
  /** admitSession 只存当次已认证 Request 的 cookie/authorization 两头，进程内存。 */
  let admittedHeaders = null
  /** 'unauthenticated' | 'ok' | 'auth_paused'。 */
  let runtimeStatus = 'unauthenticated'

  /* ------------------------------------------------- row mapping（snake→camel） */

  const toJob = (row) => row === undefined ? undefined : {
    id: row.id,
    title: row.title,
    prompt: row.prompt,
    workspaceRoot: row.workspace_root,
    modelId: row.model_id,
    mode: row.mode,
    schedule: safeParseSchedule(row.schedule_json),
    enabled: Number(row.enabled) === 1,
    revision: Number(row.revision),
    nextRunAt: row.next_run_at ?? '',
    lastStatus: row.last_status,
    lastMessage: row.last_message ?? '',
    lastThreadId: row.last_thread_id ?? '',
    lastTurnId: row.last_turn_id ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at ?? null,
  }
  const safeParseSchedule = (text) => JSON.parse(text)
  /** run 行不回显 config_json/凭据（fixed contract：config/privatecredential not reflected）。 */
  const toRun = (row) => {
    if (row === undefined) return undefined
    const run = {
      id: row.id,
      jobId: row.job_id,
      occurrenceKey: row.occurrence_key,
      triggerKind: row.trigger_kind,
      scheduledAt: row.scheduled_at ?? '',
      jobRevision: Number(row.job_revision),
      status: row.status,
      threadId: row.thread_id ?? '',
      turnId: row.turn_id ?? '',
      clientRequestId: row.client_request_id,
      startedAt: row.started_at,
      finishedAt: row.finished_at ?? '',
      resultSummary: row.result_summary ?? '',
      errorCode: row.error_code ?? '',
      errorMessage: row.error_message ?? '',
    }
    try {
      const cfg = row.config_json ? JSON.parse(row.config_json) : null
      if (cfg && Number.isInteger(cfg.coalescedMissedCount)) run.coalescedMissedCount = cfg.coalescedMissedCount
    } catch {}
    return run
  }

  const getJobRow = (id) => db.prepare('SELECT * FROM scheduled_jobs WHERE id = ? AND deleted_at IS NULL').get(str(id))
  const getRunRow = (id) => db.prepare('SELECT * FROM scheduled_job_runs WHERE id = ?').get(str(id))

  /* ------------------------------------------------- 调度计算（IANA，不漂移） */

  /** job（或合并 patch 后）的 cron 表达式与时区。 */
  function cronPartsOf(schedule) {
    if (schedule.kind === 'cron') return { expression: schedule.expression, timeZone: schedule.timeZone }
    if (schedule.kind === 'daily') return { expression: `${schedule.minute} ${schedule.hour} * * *`, timeZone: schedule.timeZone }
    return null
  }

  /** 首期 next_run_at（创建/启用时还无游标）。 */
  function firstNextRunAt(schedule, nowMs) {
    if (schedule.kind === 'manual') return ''
    if (schedule.kind === 'at') return schedule.at
    if (schedule.kind === 'interval') return schedule.anchorAt
    const cron = cronPartsOf(schedule)
    const parsed = Cron.parse(cron.expression, cron.timeZone)
    if (parsed.kind !== 'accepted') throw scheduleLinksError(`schedule_${parsed.reason}`, 400)
    return parsed.rule.next(nowMs)
  }

  /**
   * 到期回合计算：cron/daily 照 cron_snippet（resolve 只补最近一轮，不按轮询
   * 漂移）；interval 照 interval_snippet（锚定已存 next_run_at 按整数周期推进）；
   * at 一次；manual 无 next。
   */
  function resolveOccurrence(job, nowMs) {
    const schedule = safeParseSchedule(job.schedule_json)
    if (schedule.kind === 'at') return { occurrenceAt: schedule.at, nextScheduledAt: '' }
    if (schedule.kind === 'interval') {
      const period = schedule.everyMinutes * 60_000
      const due = Date.parse(job.next_run_at)
      if (!Number.isFinite(due)) throw scheduleLinksError(`定时任务 ${job.id} 的 next_run_at 不是有效时间`, 500)
      const latest = due + Math.floor((nowMs - due) / period) * period
      return { occurrenceAt: iso(latest), nextScheduledAt: iso(latest + period) }
    }
    const cron = cronPartsOf(schedule)
    const parsed = Cron.parse(cron.expression, cron.timeZone)
    if (parsed.kind !== 'accepted') throw scheduleLinksError(`schedule_${parsed.reason}`, 400)
    const latestdue = job.next_run_at || parsed.rule.next(nowMs)
    const resolved = parsed.rule.resolve(latestdue, nowMs)
    return { occurrenceAt: resolved.occurrenceAt, nextScheduledAt: resolved.nextScheduledAt }
  }

  /** 母本 ensureNextRuns（229–297）：为启用且无游标的任务补算首期游标。 */
  function ensureNextRuns(nowMs) {
    const rows = db.prepare(`SELECT * FROM scheduled_jobs
      WHERE enabled = 1 AND deleted_at IS NULL
        AND json_extract(schedule_json, '$.kind') <> 'manual'
        AND (next_run_at IS NULL OR next_run_at = '')`).all()
    for (const row of rows) {
      try {
        const next = firstNextRunAt(safeParseSchedule(row.schedule_json), nowMs)
        db.prepare('UPDATE scheduled_jobs SET next_run_at = ? WHERE id = ? AND (next_run_at IS NULL OR next_run_at = ?)')
          .run(next, row.id, row.next_run_at ?? '')
      } catch (error) {
        // 非法 schedule 无法计算游标：具名落 last_status，不静默空转。
        db.prepare('UPDATE scheduled_jobs SET last_status = ?, last_message = ?, updated_at = ? WHERE id = ?')
          .run('error', `定时表达式无效：${error instanceof Error ? error.message : String(error)}`, iso(nowMs), row.id)
      }
    }
  }

  /* ------------------------------------------------- claim（claim_sql 固定合同） */

  /**
   * 短事务 claim 一次到期（SAVEPOINT 内查在途＋INSERT … ON CONFLICT DO
   * NOTHING；changes=1 才推进 job 游标；RELEASE 前无 await——node:sqlite 同步）。
   * 返回新 claim 的 run 行；在途/重复 occurrence 返回 null。
   */
  function claimOccurrence(job, occurrenceAt, nextScheduledAt, triggerKind, clientRunId, opts = {}) {
    const ts = iso(now())
    const occurrenceKey = triggerKind === 'manual' ? `manual:${clientRunId}` : `occ:${occurrenceAt}`
    const runId = `run_${randomUUID()}`
    const schedule = safeParseSchedule(job.schedule_json)
    const coalescedMissedCount = Number.isInteger(opts.coalescedMissedCount) && opts.coalescedMissedCount > 0 ? opts.coalescedMissedCount : 0
    const config = {
      title: job.title,
      prompt: job.prompt,
      workspaceRoot: job.workspace_root,
      modelId: job.model_id,
      mode: job.mode,
      schedule,
      coalescedMissedCount,
    }
    db.exec('SAVEPOINT scheduled_claim')
    let claimed = null
    try {
      if (opts.expectedRevision !== undefined && Number(job.revision) !== Number(opts.expectedRevision)) {
        return null
      }
      const busy = db.prepare(`SELECT id FROM scheduled_job_runs
        WHERE job_id = ? AND status IN ('queued','running','cancelling') LIMIT 1`).get(job.id)
      if (!busy) {
        const expectedRev = opts.expectedRevision !== undefined ? Number(opts.expectedRevision) : Number(job.revision)
        const expectedNext = opts.expectedNextRunAt !== undefined ? (opts.expectedNextRunAt || null) : (job.next_run_at || null)
        const statusMsg = coalescedMissedCount > 0 ? `已合并 ${coalescedMissedCount} 次错过运行` : ''
        const guard = db.prepare(`UPDATE scheduled_jobs
          SET last_status = 'queued', last_message = ?, next_run_at = ?, revision = revision + 1, updated_at = ?
          WHERE id = ? AND revision = ? AND (next_run_at IS ?)`).run(
          statusMsg, nextScheduledAt || null, ts, job.id, expectedRev, expectedNext,
        )
        if (guard.changes === 1) {
          const info = db.prepare(`INSERT INTO scheduled_job_runs
            (id, job_id, occurrence_key, trigger_kind, scheduled_at, job_revision, config_json, status, client_request_id, started_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)
            ON CONFLICT(job_id, occurrence_key) DO NOTHING`)
            .run(runId, job.id, occurrenceKey, triggerKind, occurrenceAt, expectedRev, JSON.stringify(config), runId, ts)
          if (info.changes === 1) {
            if (schedule.kind === 'at') {
              db.prepare('UPDATE scheduled_jobs SET enabled = 0 WHERE id = ?').run(job.id)
            }
            claimed = getRunRow(runId)
          }
        }
      }
    } finally {
      db.exec('RELEASE scheduled_claim')
    }
    return claimed
  }

  /**
   * P10-W05 (A1114): adapted from doc-bridge AutomationScheduler#processDueAutomation (AGPL-3.0).
   * - Overdue > 24h: once -> 'expired' (enabled=0), periodic -> 'skipped' (advance cursor, no catch-up flood).
   * - Overdue within 24h: coalesce missed occurrences to latest one and record `coalescedMissedCount`.
   * - Reuses existing 30s ticker & claimOccurrence (no second timer).
   */
  function processDueAutomations(nowMs = now(), { dispatch = true } = {}) {
    ensureNextRuns(nowMs)
    const results = []
    const cutoffMs = nowMs - AUTOMATION_CATCH_UP_WINDOW_MS
    const due = db.prepare(`SELECT * FROM scheduled_jobs
      WHERE enabled = 1 AND deleted_at IS NULL
        AND json_extract(schedule_json, '$.kind') <> 'manual'
        AND next_run_at IS NOT NULL AND next_run_at <> ''
      ORDER BY next_run_at, id`).all()
    for (const job of due) {
      if (runningJobs.has(job.id)) continue
      const dueAt = Date.parse(job.next_run_at)
      if (!Number.isFinite(dueAt) || dueAt > nowMs) continue
      const schedule = safeParseSchedule(job.schedule_json)
      if (dueAt < cutoffMs) {
        const ts = iso(nowMs)
        if (schedule.kind === 'at') {
          const upd = db.prepare(`UPDATE scheduled_jobs
            SET enabled = 0, next_run_at = NULL, last_status = 'expired', last_message = 'MISSED_WINDOW_EXCEEDED', revision = revision + 1, updated_at = ?
            WHERE id = ? AND revision = ? AND (next_run_at IS ?)`).run(ts, job.id, job.revision, job.next_run_at || null)
          if (upd.changes === 1) results.push({ jobId: job.id, action: 'expired', errorCode: 'MISSED_WINDOW_EXCEEDED', coalescedMissedCount: 0 })
        } else {
          let nextFuture = ''
          try {
            const occ = resolveOccurrence(job, nowMs)
            nextFuture = occ.nextScheduledAt
          } catch {
            nextFuture = ''
          }
          const upd = db.prepare(`UPDATE scheduled_jobs
            SET next_run_at = ?, last_status = 'skipped', last_message = 'MISSED_WINDOW_EXCEEDED', revision = revision + 1, updated_at = ?
            WHERE id = ? AND revision = ? AND (next_run_at IS ?)`).run(nextFuture || null, ts, job.id, job.revision, job.next_run_at || null)
          if (upd.changes === 1) results.push({ jobId: job.id, action: 'skipped', errorCode: 'MISSED_WINDOW_EXCEEDED', nextRunAt: nextFuture, coalescedMissedCount: 0 })
        }
        continue
      }
      let coalescedMissedCount = 0
      const occurrence = resolveOccurrence(job, nowMs)
      if (Date.parse(occurrence.occurrenceAt) > nowMs) continue
      if (schedule.kind === 'interval') {
        const period = schedule.everyMinutes * 60_000
        const count = Math.floor((nowMs - dueAt) / period) + 1
        coalescedMissedCount = Math.max(0, count - 1)
      } else if (schedule.kind === 'cron' || schedule.kind === 'daily') {
        const cron = cronPartsOf(schedule)
        const parsed = Cron.parse(cron.expression, cron.timeZone)
        if (parsed.kind === 'accepted') {
          let cursor = dueAt
          let count = 0
          for (let i = 0; i < 48 && cursor <= nowMs; i += 1) {
            count += 1
            const nextIso = parsed.rule.next(cursor)
            const nextMs = Date.parse(nextIso)
            if (!Number.isFinite(nextMs) || nextMs <= cursor) break
            cursor = nextMs
          }
          coalescedMissedCount = Math.max(0, count - 1)
        }
      }
      const run = claimOccurrence(job, occurrence.occurrenceAt, occurrence.nextScheduledAt, 'scheduled', undefined, {
        expectedRevision: job.revision,
        expectedNextRunAt: job.next_run_at,
        coalescedMissedCount,
      })
      if (run === null) continue
      results.push({ jobId: job.id, action: 'claimed', runId: run.id, occurrenceAt: occurrence.occurrenceAt, coalescedMissedCount })
      if (dispatch && admitted()) void dispatchRun(run)
    }
    return results
  }

  /* ------------------------------------------------- 凭据 admit / 认证失败 */

  /**
   * 只从当次已认证 Request 收 cookie/authorization 两头存本进程闭包（其余
   * host/content-length/connection/任意 x-* 一律不收），绝不写 DB/配置/日志。
   */
  function admitSession(request) {
    const headers = request?.headers instanceof Headers
      ? request.headers
      : new Headers(request?.headers ?? {})
    const captured = {}
    const cookie = headers.get('cookie')
    const authorization = headers.get('authorization')
    if (cookie) captured.cookie = cookie
    if (authorization) captured.authorization = authorization
    admittedHeaders = captured
    runtimeStatus = 'ok'
    // 重新 admit 后补最近一轮：queued 续投 + 到期立即 tick
    void recoverRuns()
    return { ok: true, admitted: true }
  }

  /** 401/403：清空凭据并置 auth_paused（保留 due 游标，不动 run 行）。 */
  function authFailed(status) {
    if (status !== 401 && status !== 403) return false
    admittedHeaders = null
    runtimeStatus = 'auth_paused'
    return true
  }

  function admitted() {
    return admittedHeaders !== null
  }

  async function call({ path, method = 'GET', body, signal }) {
    const response = await transport({ path, method, body, signal, headers: admittedHeaders })
    if (!response.ok) authFailed(response.status)
    return response
  }

  /* ------------------------------------------------- 投递 / 监控（母本转写） */

  function failRun(run, errorCode, message, status = 'failed') {
    const ts = iso(now())
    db.prepare('UPDATE scheduled_job_runs SET status = ?, finished_at = ?, error_code = ?, error_message = ? WHERE id = ?')
      .run(status, ts, errorCode, message, run.id)
    syncJobSummary(run.job_id, status, message, run.thread_id, run.turn_id)
  }

  function completeRun(run, summary) {
    const ts = iso(now())
    db.prepare('UPDATE scheduled_job_runs SET status = ?, finished_at = ?, result_summary = ? WHERE id = ?')
      .run('completed', ts, summary, run.id)
    syncJobSummary(run.job_id, 'completed', summary, run.thread_id, run.turn_id)
  }

  function syncJobSummary(jobId, status, message, threadId, turnId) {
    db.prepare(`UPDATE scheduled_jobs SET last_status = ?, last_message = ?,
      last_thread_id = COALESCE(?, last_thread_id), last_turn_id = COALESCE(?, last_turn_id), updated_at = ?
      WHERE id = ?`).run(status, message, threadId || null, turnId || null, iso(now()), jobId)
  }

  /**
   * dispatch_sequence：每 run 立即落 threadId/turnId；POST /v1/threads 在
   * threadId 持久前对同一 run 只发一次；turn 启动带 clientRequestId=run.id
   * （runtime 幂等接纳，同 clientRequestId 不产生第二个 turn）。turn 不发
   * reasoningEffort。
   */
  async function dispatchRun(run) {
    const config = JSON.parse(run.config_json)
    runningJobs.add(run.job_id)
    try {
      let threadId = run.thread_id || ''
      if (!threadId) {
        const title = scheduledThreadTitle(config.title)
        const created = await call({
          path: '/v1/threads',
          method: 'POST',
          body: { workspace: config.workspaceRoot, model: config.modelId, mode: config.mode, ...(title ? { title } : {}) },
        })
        if (!created.ok) {
          if (created.status === 401 || created.status === 403) return // auth_paused：run 保持 queued，恢复后同 run 续投
          return failRun(run, 'runtime_unavailable', runtimeErrorMessage(created, '创建会话失败'))
        }
        threadId = str(created.json?.id)
        if (!threadId) return failRun(run, 'runtime_unavailable', '创建会话失败：缺少 thread id')
        // threadId 立即持久化（丢失的空 thread 可留在 R，不再重复创建）
        db.prepare('UPDATE scheduled_job_runs SET thread_id = ? WHERE id = ?').run(threadId, run.id)
      }
      const turn = await call({
        path: `/v1/threads/${encodeURIComponent(threadId)}/turns`,
        method: 'POST',
        body: { prompt: config.prompt, mode: config.mode, model: config.modelId, clientRequestId: run.id },
      })
      if (!turn.ok) {
        if (turn.status === 401 || turn.status === 403) return // 保持 queued 等恢复
        return failRun(run, 'runtime_unavailable', runtimeErrorMessage(turn, '启动回合失败'))
      }
      const turnId = str(turn.json?.turnId) || str(turn.json?.id)
      if (!turnId) return failRun(run, 'runtime_unavailable', '启动回合失败：缺少 turn id')
      db.prepare("UPDATE scheduled_job_runs SET turn_id = ?, status = 'running' WHERE id = ?").run(turnId, run.id)
      void monitorRun(run.id, threadId, turnId)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (run.thread_id || getRunRow(run.id)?.thread_id) {
        // 出站异常时回合结局未知：不落终态、不再付费重发（同 clientRequestId
        // 恢复路径幂等）；错误可见
        db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?').run(`投递中断：${message}`, run.id)
      } else {
        failRun(run, 'runtime_unavailable', `投递失败：${message}`)
        runningJobs.delete(run.job_id)
      }
    }
  }

  /** 恢复态2：同 clientRequestId 重发到同已知 thread（409/existing 解原 turn），不建新 thread。 */
  async function resumeDispatch(run) {
    const threadId = run.thread_id
    const config = JSON.parse(run.config_json)
    runningJobs.add(run.job_id)
    try {
      const turn = await call({
        path: `/v1/threads/${encodeURIComponent(threadId)}/turns`,
        method: 'POST',
        body: { prompt: config.prompt, mode: config.mode, model: config.modelId, clientRequestId: run.id },
      })
      if (!turn.ok) {
        if (turn.status === 401 || turn.status === 403) return
        return failRun(run, 'runtime_unavailable', runtimeErrorMessage(turn, '恢复投递失败'))
      }
      const payload = turn.json ?? {}
      const turnId = str(payload.turnId) || str(payload.id) || str(payload.existing?.id)
      if (!turnId) return failRun(run, 'runtime_unavailable', '恢复投递失败：缺少 turn id')
      db.prepare("UPDATE scheduled_job_runs SET turn_id = ?, status = 'running' WHERE id = ?").run(turnId, run.id)
      void monitorRun(run.id, threadId, turnId)
    } catch (error) {
      db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?')
        .run(`恢复投递中断：${error instanceof Error ? error.message : String(error)}`, run.id)
    }
  }

  /**
   * 母本 monitorTaskTurn/waitForAssistantText 转写：轮询真实终态；completed→
   * success＋最后 assistant 文本为 result_summary；failed/cancelled→同真实终态；
   * 超时→interrupt(discard:false) 再等真实终态，绝不把「接受响应」当 completed。
   */
  async function monitorRun(runId, threadId, turnId) {
    const controller = new AbortController()
    pollers.set(runId, controller)
    try {
      const deadline = now() + TASK_RESPONSE_TIMEOUT_MS
      let lastText = ''
      while (now() < deadline) {
        if (controller.signal.aborted) return // close：不写终态，保留 R 记录供恢复
        await sleep(POLL_INTERVAL_MS, controller.signal)
        if (controller.signal.aborted) return
        const run = getRunRow(runId)
        if (run === undefined) return
        const detail = await call({ path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, signal: controller.signal })
        if (!detail.ok) {
          if (detail.status === 401 || detail.status === 403) return // auth_paused：保持 running，admit 后凭 ID 回查
          continue // 瞬时错误继续轮询，超时兜底
        }
        const turn = detail.json ?? {}
        const turnStatus = str(turn.status)
        lastText = latestAssistantText(turn, { turnId }) || lastText
        if (isRunningStatus(turnStatus)) continue
        if (turnStatus === 'completed') return completeRun(run, summarizeTaskResult(lastText))
        const message = str(turn.error) || `回合终态 ${turnStatus || '未知'}`
        // failed/cancelled/aborted：落同真实终态，不冒成功
        return failRun(run, 'turn_terminal', message, turnStatus === 'cancelled' || turnStatus === 'aborted' ? 'cancelled' : 'failed')
      }
      // 30 分钟超时：显式 interrupt 后等真实终态（固定合同 dispatch_sequence）
      await call({ path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`, method: 'POST', body: { discard: false, reason: 'guardrail-timeout' } })
      const cancelDeadline = now() + CANCEL_WAIT_MS
      while (now() < cancelDeadline) {
        if (controller.signal.aborted) return
        await sleep(POLL_INTERVAL_MS, controller.signal)
        if (controller.signal.aborted) return
        const detail = await call({ path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, signal: controller.signal })
        if (!detail.ok) {
          if (detail.status === 401 || detail.status === 403) return
          continue
        }
        const turnStatus = str(detail.json?.status)
        if (isRunningStatus(turnStatus)) continue
        if (turnStatus === 'completed') return completeRun(getRunRow(runId), summarizeTaskResult(lastText))
        const message = str(detail.json?.error) || `回合超时中断，终态 ${turnStatus || '未知'}`
        return failRun(getRunRow(runId), 'turn_timeout', message, turnStatus === 'cancelled' || turnStatus === 'aborted' ? 'cancelled' : 'failed')
      }
      // 终局仍未知：保持 running（unknown outcome remains recovering），不谎写
      db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?')
        .run('回合超时中断后终局未知，等待重启回查', runId)
    } catch (error) {
      const run = getRunRow(runId)
      if (run !== undefined && !IN_FLIGHT_STATUSES.includes(run.status)) return // 已有真实终态
      db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?')
        .run(`监控中断：${error instanceof Error ? error.message : String(error)}`, runId)
    } finally {
      pollers.delete(runId)
    }
  }

  /* ------------------------------------------------- recovery（固定合同四态） */

  /**
   * 重启/admit 后回查已知回合：queued 缺 thread 续投；thread 有/turn 缺重发同
   * clientRequestId；running/cancelling 凭 ID 回查；已完成不重发、不重新付费。
   */
  async function recoverRuns() {
    if (disposed || !admitted()) return
    const queuedBare = db.prepare(`SELECT * FROM scheduled_job_runs WHERE status = 'queued' AND thread_id IS NULL ORDER BY started_at`).all()
    for (const run of queuedBare) void dispatchRun(run)
    const queuedThread = db.prepare(`SELECT * FROM scheduled_job_runs WHERE status = 'queued' AND thread_id IS NOT NULL AND (turn_id IS NULL OR turn_id = '') ORDER BY started_at`).all()
    for (const run of queuedThread) void resumeDispatch(run)
    const polling = db.prepare(`SELECT * FROM scheduled_job_runs WHERE status IN ('running','cancelling') AND thread_id IS NOT NULL AND turn_id IS NOT NULL ORDER BY started_at`).all()
    for (const run of polling) {
      runningJobs.add(run.job_id)
      void monitorRun(run.id, run.thread_id, run.turn_id)
    }
  }

  /* ------------------------------------------------- tick（母本 241–254 转写） */

  /** async tick(nowMs)：重入布尔＋24h窗口/合并/CAS抢占＋投递；任务在途不重叠。 */
  async function tick(nowMs = now()) {
    if (ticking || disposed) return
    ticking = true
    try {
      ensureNextRuns(nowMs)
      if (!admitted()) return // 未 admit：无 run 行、无出站 HTTP
      processDueAutomations(nowMs, { dispatch: true })
    } finally {
      ticking = false
    }
  }

  function startTicker() {
    if (ticker !== null) return
    ticker = setInterval(() => { void tick() }, SCHEDULER_INTERVAL_MS)
    ticker.unref?.()
  }

  /* ------------------------------------------------- CRUD（fixed contract methods） */

  function list(input = {}) {
    const limit = Math.min(Math.max(Number(input?.limit) || 100, 1), 500)
    const active = input?.active === true || input?.active === 1 || input?.active === 'true'
    const where = active ? 'WHERE deleted_at IS NULL AND enabled = 1' : 'WHERE deleted_at IS NULL'
    const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM scheduled_jobs ${where}`).get().n)
    const rows = db.prepare(`SELECT * FROM scheduled_jobs ${where} ORDER BY updated_at DESC, id LIMIT ?`).all(limit)
    return { items: rows.map(toJob), total, runtimeStatus }
  }

  function get({ id }) {
    const row = getJobRow(str(id))
    if (row === undefined) throw scheduleLinksError(`定时任务不存在: ${str(id)}`, 404)
    const runs = db.prepare('SELECT * FROM scheduled_job_runs WHERE job_id = ? ORDER BY started_at DESC, id DESC LIMIT 100').all(row.id)
    return { job: toJob(row), runs: runs.map(toRun), runtimeStatus }
  }

  function create(input = {}) {
    const title = str(input?.title)
    if (!title) throw scheduleLinksError('任务标题不能为空', 400)
    const prompt = str(input?.prompt)
    if (!prompt) throw scheduleLinksError('任务提示词不能为空', 400)
    const workspaceRoot = str(input?.workspaceRoot)
    if (!workspaceRoot) throw scheduleLinksError('workspaceRoot 不能为空', 400)
    const modelId = str(input?.modelId)
    if (!modelId) throw scheduleLinksError('modelId 必须是模型目录中的显式 ID', 400)
    const mode = str(input?.mode) || 'chat'
    const schedule = parseScheduleInput(input?.schedule)
    const enabled = input?.enabled === false ? 0 : 1
    const ts = iso(now())
    const id = `job_${randomUUID()}`
    const nextRunAt = enabled === 1 ? firstNextRunAt(schedule, now()) : ''
    db.prepare(`INSERT INTO scheduled_jobs
      (id, title, prompt, workspace_root, model_id, mode, schedule_json, enabled, revision, next_run_at,
       last_status, last_message, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'idle', '', ?, ?)`)
      .run(id, title.slice(0, 200), prompt, workspaceRoot, modelId, mode, JSON.stringify(schedule), enabled, nextRunAt || null, ts, ts)
    return { job: toJob(getJobRow(id)) }
  }

  /** 乐观锁更新：changes=0 → 409；新节奏从 now 起算；在途 run 的 config_json 冻结不动。 */
  function update({ id, expectedRevision, ...patch }) {
    const jobId = str(id)
    const expected = Number(expectedRevision)
    if (!Number.isInteger(expected) || expected < 1) throw scheduleLinksError('更新须携带 expectedRevision 版本号', 400)
    const current = getJobRow(jobId)
    if (current === undefined) throw scheduleLinksError(`定时任务不存在: ${jobId}`, 404)
    const columns = ['revision = revision + 1', 'updated_at = ?']
    const params = [iso(now())]
    if (patch.title !== undefined) {
      const title = str(patch.title)
      if (!title) throw scheduleLinksError('任务标题不能为空', 400)
      columns.push('title = ?'); params.push(title.slice(0, 200))
    }
    if (patch.prompt !== undefined) {
      const prompt = str(patch.prompt)
      if (!prompt) throw scheduleLinksError('任务提示词不能为空', 400)
      columns.push('prompt = ?'); params.push(prompt)
    }
    if (patch.workspaceRoot !== undefined) {
      const workspaceRoot = str(patch.workspaceRoot)
      if (!workspaceRoot) throw scheduleLinksError('workspaceRoot 不能为空', 400)
      columns.push('workspace_root = ?'); params.push(workspaceRoot)
    }
    if (patch.modelId !== undefined) {
      const modelId = str(patch.modelId)
      if (!modelId) throw scheduleLinksError('modelId 必须是模型目录中的显式 ID', 400)
      columns.push('model_id = ?'); params.push(modelId)
    }
    if (patch.mode !== undefined) { columns.push('mode = ?'); params.push(str(patch.mode) || 'chat') }
    let scheduleChanged = false
    let mergedSchedule = safeParseSchedule(current.schedule_json)
    if (patch.schedule !== undefined) {
      mergedSchedule = parseScheduleInput(patch.schedule)
      columns.push('schedule_json = ?'); params.push(JSON.stringify(mergedSchedule))
      scheduleChanged = true
    }
    if (patch.enabled !== undefined) {
      columns.push('enabled = ?'); params.push(patch.enabled === false || patch.enabled === 0 ? 0 : 1)
    }
    const enabledAfter = (() => {
      if (patch.enabled !== undefined) return patch.enabled === false || patch.enabled === 0 ? 0 : 1
      return Number(current.enabled)
    })()
    // 新节奏从 now 起算（游标重置；manual/at/停用无 next）
    const nextRunAt = enabledAfter === 1 && (scheduleChanged || mergedSchedule.kind !== 'manual')
      ? firstNextRunAt(mergedSchedule, now())
      : ''
    columns.push('next_run_at = ?'); params.push(nextRunAt || null)
    const info = db.prepare(`UPDATE scheduled_jobs SET ${columns.join(', ')}
      WHERE id = ? AND revision = ? AND deleted_at IS NULL`).run(...params, jobId, expected)
    if (info.changes !== 1) throw scheduleLinksError('任务已被另一窗口修改，请刷新核对', 409)
    return { job: toJob(getJobRow(jobId)) }
  }

  /** 暂停：enabled=0，只阻止新轮，不打断在途轮。 */
  function pause({ id, expectedRevision }) {
    return flipEnabled({ id, expectedRevision, enabled: 0 })
  }

  /** 软删：只阻止新轮，不打断在途轮；运行记录保留。 */
  function remove({ id, expectedRevision }) {
    return flipEnabled({ id, expectedRevision, deleted: true })
  }

  function flipEnabled({ id, expectedRevision, enabled = undefined, deleted = false }) {
    const jobId = str(id)
    const expected = Number(expectedRevision)
    if (!Number.isInteger(expected) || expected < 1) throw scheduleLinksError('操作须携带 expectedRevision 版本号', 400)
    const current = getJobRow(jobId)
    if (current === undefined) throw scheduleLinksError(`定时任务不存在: ${jobId}`, 404)
    const info = deleted
      ? db.prepare('UPDATE scheduled_jobs SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND deleted_at IS NULL')
          .run(iso(now()), iso(now()), jobId, expected)
      : db.prepare('UPDATE scheduled_jobs SET enabled = ?, next_run_at = NULL, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND deleted_at IS NULL')
          .run(enabled, iso(now()), jobId, expected)
    if (info.changes !== 1) throw scheduleLinksError('任务已被另一窗口修改，请刷新核对', 409)
    const row = deleted ? db.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').get(jobId) : getJobRow(jobId)
    return { job: toJob(row) }
  }

  /** 手动运行：occurrence_key='manual:'+clientRunId；同重复请求返回同一条 run。 */
  async function run({ id, expectedRevision, clientRunId }) {
    const jobId = str(id)
    const clientRun = str(clientRunId)
    if (!clientRun) throw scheduleLinksError('缺少 clientRunId（手动运行幂等键）', 400)
    const expected = Number(expectedRevision)
    if (!Number.isInteger(expected) || expected < 1) throw scheduleLinksError('运行须携带 expectedRevision 版本号', 400)
    const current = getJobRow(jobId)
    if (current === undefined) throw scheduleLinksError(`定时任务不存在: ${jobId}`, 404)
    const existing = db.prepare('SELECT * FROM scheduled_job_runs WHERE job_id = ? AND occurrence_key = ?')
      .get(jobId, `manual:${clientRun}`)
    if (existing !== undefined) return { run: toRun(existing) }
    if (!admitted()) throw scheduleLinksError('本机业务会话未接通：请先登录后再手动运行', 409)
    const job = current
    if (Number(job.revision) !== expected) throw scheduleLinksError('任务已被另一窗口修改，请刷新核对', 409)
    const claimed = claimOccurrence(job, iso(now()), '', 'manual', clientRun)
    const target = claimed ?? db.prepare('SELECT * FROM scheduled_job_runs WHERE job_id = ? AND occurrence_key = ?')
      .get(jobId, `manual:${clientRun}`)
    if (target === undefined) throw scheduleLinksError('该任务已有在途回合，请等待完成后再运行', 409)
    void dispatchRun(target)
    return { run: toRun(target) }
  }

  /** 取消在途：只允许 queued/running/cancelling；有 thread/turn 则显式 interrupt(discard:false) 等真实终态。 */
  async function cancelRun({ runId }) {
    const id = str(runId)
    const run = getRunRow(id)
    if (run === undefined) throw scheduleLinksError(`运行记录不存在: ${id}`, 404)
    if (!IN_FLIGHT_STATUSES.includes(run.status)) throw scheduleLinksError(`该回合已是终态（${run.status}），不能取消`, 409)
    if (run.thread_id && run.turn_id) {
      db.prepare("UPDATE scheduled_job_runs SET status = 'cancelling' WHERE id = ? AND status IN ('queued','running')").run(id)
      await call({
        path: `/v1/threads/${encodeURIComponent(run.thread_id)}/turns/${encodeURIComponent(run.turn_id)}/interrupt`,
        method: 'POST',
        body: { discard: false, reason: 'user-stop' },
      })
      // 真实终态由 monitorRun 轮询落库（等真实终态才标记）；若监控已不在
      // （重启恢复窗口），这里接一段轮询兜底
      if (!pollers.has(id)) void monitorRun(id, run.thread_id, run.turn_id)
      return { run: toRun(getRunRow(id)) }
    }
    // 还没有真实回合（queued 未投递）：无出站副作用，直接落取消终态
    const ts = iso(now())
    db.prepare("UPDATE scheduled_job_runs SET status = 'cancelled', finished_at = ?, error_code = 'cancelled', error_message = ? WHERE id = ?")
      .run(ts, '已在投递前取消', id)
    return { run: toRun(getRunRow(id)) }
  }

  /* ------------------------------------------------- close（固定合同） */

  /** clearInterval＋abort 全部轮询＋擦除已收凭据；保留 R 侧运行记录，不谎写已取消。 */
  function close() {
    disposed = true
    if (ticker !== null) { clearInterval(ticker); ticker = null }
    for (const controller of pollers.values()) controller.abort()
    pollers.clear()
    admittedHeaders = null
    runtimeStatus = 'unauthenticated'
  }

  startTicker()

  return {
    list, get, create, update, pause, delete: remove, run, cancelRun,
    tick, processDueAutomations, claimOccurrence, recoverRuns, admitSession, close,
  }
}

/* ------------------------------------------------- 文本建单候选（P14-W64） */

/** P14-W64 任务意图词闭集：无任何意图词的文本视为纯闲聊，不建任务候选。 */
const TASK_INTENT_RE = /提醒|记得|安排|创建任务|建任务|提交|完成|办理|处理|跟踪|发送|递交|会见|开会|会议|归档|整理|汇报|回复|回电话|审查|出具|起草|缴费/

/** P14-W64 法院/通知方字样闭集：命中即不因文本出现日期自动安排，时间一律保
 * 待填（「答辩/举证」是律师自身动作、不在此列，「提交答辩」照常按明确时间出候选）。 */
const COURT_TERMS = /法院|开庭|庭审|传票|宣判|送达|合议庭/

/** P14-W64 歧义时间词闭集：不指向具体时点的相对词，候选 dueAt 保待填（null）。 */
const AMBIGUOUS_TIME_RE = /(尽快|尽早|稍后|近期|月底前|月底|月初|年底前|年底|年内|下班前|周末前|过两天|改天)/

/** P14-W64 相对日期词→日偏移（本地时区按 now 锚推算）。 */
const RELATIVE_DAYS = { 今天: 0, 明天: 1, 后天: 2, 大后天: 3 }

/** P14-W64 周几名称闭集（周一=1…周六=6、周日=7）。 */
const WEEKDAY_NAMES = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }

/**
 * P14-W64（claw:task:create-from-text）从一句任务文本拟建定时任务候选——纯
 * 函数：只做本地字符串解析，零写库/零建单/零网络外写；候选须经用户确认
 * 时间/范围/目标后走既有 /scheduled-jobs/create 才真正建单（本函数不碰
 * createScheduledJobsService 的任何状态）。时间解析口径：日期与时点都明确
 * 才给 dueAt（本地时区 ISO，如「下周三 10 点」「明天 15 点」「2026-12-20
 * 9 点」）；只含「尽快/月底前」一类相对词、只有日期缺时点、或文本含法院
 * 字样时 dueAt 一律保待填（null）并在 ambiguities 说明，不猜具体时点；含
 * 法院字样即使日期明确也不给 dueAt（绝不因文本出现日期就自动安排发法院）。
 * 无任务意图词（纯闲聊）或空文本返回空 candidates 与说明。
 * @param {string} text 用户输入的一句任务文本。
 * @param {number} [now] 解析锚点毫秒时间戳（默认 Date.now()；注入以便纯函数可测）。
 * @returns {{ candidates: Array<{title: string, dueAt: string|null, range: string,
 *   confidence: 'high'|'low'}>, ambiguities: string[] }}
 */
export function prepareFromText(text, now = Date.now()) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw === '' || !TASK_INTENT_RE.test(raw)) {
    return { candidates: [], ambiguities: [raw === ''
      ? '未提供文本；请输入一句带时间/范围/目标任务的话，例如「下周三 10 点提醒我提交答辩」。'
      : '未从文本解析出目标任务或时间（例如「下周三 10 点提醒我提交答辩」）；纯闲聊不建任务候选。'] }
  }
  const anchor = new Date(now)
  const atStartOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
  // 时点（本地时区）：[时段] HH 点/时 [:MM 分]；HH:MM；无时点返回 null。
  const readTime = (source) => {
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
  // 日期（本地时区）：YYYY-MM-DD、YYYY年M月D日、M月D日、相对词（今天/明天/
  // 后天/大后天/下周X/周X）；无日期返回 null。「下周X」只在该日尚未过时才
  // 另加一周（已过时下一个该日即下周）。
  const readDate = (source) => {
    const absolute = /(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?|(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(source)
    if (absolute) {
      const year = absolute[1] !== undefined ? Number(absolute[1]) : anchor.getFullYear()
      const month = Number(absolute[2] ?? absolute[4])
      const day = Number(absolute[3] ?? absolute[5])
      const date = new Date(year, month - 1, day)
      if (Number.isNaN(date.getTime()) || date.getMonth() !== month - 1 || date.getDate() !== day) return null
      return { date, text: absolute[0] }
    }
    const relative = /(今天|明天|后天|大后天)|(下?)周([一二三四五六日天])/.exec(source)
    if (relative) {
      const date = atStartOfDay(anchor)
      if (relative[1]) { date.setDate(date.getDate() + RELATIVE_DAYS[relative[1]]); return { date, text: relative[1] } }
      const weekday = WEEKDAY_NAMES[relative[3]]
      const todayIndex = date.getDay() === 0 ? 7 : date.getDay()
      const delta = (weekday - todayIndex + 7) % 7
      const offset = delta === 0 ? (relative[2] === '下' ? 7 : 0)
        : relative[2] === '下' && todayIndex < weekday ? delta + 7 : delta
      date.setDate(date.getDate() + offset)
      return { date, text: relative[0] }
    }
    return null
  }
  const hasCourt = COURT_TERMS.test(raw)
  const ambiguous = AMBIGUOUS_TIME_RE.exec(raw)
  const datePart = readDate(raw)
  const timePart = readTime(raw)
  const matchedSpans = [datePart?.text, timePart?.text, ambiguous?.[1]].filter(Boolean)
  // 目标短语：原文移去识别出的时间片段与前导客套词后即为标题；全空回落原文。
  let title = raw
  for (const span of matchedSpans) title = title.replace(span, ' ')
  title = title.replace(/^[，。！？,.\s]*(请|麻烦|帮忙|帮我|帮我一下|记得|提醒我?)+/u, '').replace(/[，。！？,.\s]+/gu, ' ').trim()
  if (title === '') title = raw.replace(/[，。！？,.\s]+/gu, ' ').trim()
  const ambiguities = []
  let dueAt = null
  let confidence = 'low'
  if (datePart !== null && timePart !== null && !hasCourt) {
    dueAt = new Date(datePart.date.getFullYear(), datePart.date.getMonth(), datePart.date.getDate(), timePart.hour, timePart.minute).toISOString()
    confidence = 'high'
  } else if (hasCourt) {
    ambiguities.push('文本含法院/诉讼事项：不因文本出现日期自动安排；请按法院通知人工确认时间后填写再建单。')
    if (datePart !== null) ambiguities.push(`识别到日期「${datePart.text}」但已保待填（dueAt=null）。`)
  } else if (ambiguous !== null) {
    ambiguities.push(`时间短语「${ambiguous[1]}」不指向具体时点，保留待填（dueAt=null）；请人工确认后填写。`)
  } else if (datePart !== null) {
    ambiguities.push(`只识别到日期「${datePart.text}」、未指定时点，保留待填（dueAt=null）。`)
  } else {
    ambiguities.push('未识别到时间或范围；候选已保待填（dueAt=null），请人工确认时间后填写再建单。')
  }
  return { candidates: [{ title, dueAt, range: matchedSpans.join(' ') || '', confidence }], ambiguities }
}
