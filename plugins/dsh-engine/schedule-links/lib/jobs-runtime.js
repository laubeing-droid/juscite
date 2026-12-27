/** Dispatch, turn monitoring, recovery, and CRUD operations for scheduled LLM jobs. */
import { randomUUID } from 'node:crypto'
import { iso, scheduleLinksError, str } from './shared.js'

const POLL_INTERVAL_MS = 1_500
const CANCEL_WAIT_MS = 60_000
const IN_FLIGHT_STATUSES = ['queued', 'running', 'cancelling']

const isRunningStatus = (status) => status === 'queued' || status === 'in_progress' || status === 'started' || status === 'running'
const summarizeTaskResult = (text) => { const t = text.trim(); return !t ? 'Completed' : t.length > 1000 ? `${t.slice(0, 1000)}...` : t }
const scheduledThreadTitle = (title) => { const s = Array.from(title.trim()).slice(0, 4).join(''); return s ? `[Scheduled task] ${s}` : '[Scheduled task]' }

function runtimeErrorMessage(result, fallback) {
  const body = result?.json
  if (body && typeof body === 'object') {
    if (typeof body.message === 'string' && body.message.trim()) return body.message.trim()
    if (typeof body.error === 'string' && body.error.trim()) return body.error.trim()
    if (body.error && typeof body.error === 'object' && typeof body.error.message === 'string' && body.error.message.trim()) return body.error.message.trim()
  }
  return fallback
}

function latestAssistantText(detail, { turnId } = {}) {
  const turns = Array.isArray(detail?.turns) ? detail.turns : []
  const singleTurnId = turns.length === 1 ? turns[0].id : ''
  const items = [
    ...(Array.isArray(detail?.items) ? detail.items : []).map((it) => ({ ...it, turnId: it.turnId || singleTurnId || undefined })),
    ...turns.flatMap((t) => (Array.isArray(t.items) ? t.items : []).map((it) => ({ ...it, turnId: it.turnId || t.id }))),
  ]
  const scoped = turnId ? items.filter((it) => it.turnId === turnId) : items
  for (let i = scoped.length - 1; i >= 0; i -= 1) {
    const it = scoped[i]
    if (it.kind !== 'assistant_text' && it.kind !== 'agent_message') continue
    const text = (it.text ?? it.detail ?? it.summary ?? '').trim()
    if (text) return text
  }
  return ''
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve() }
    signal?.addEventListener('abort', done)
  })
}

export const toJob = (row) => (row === undefined ? undefined : {
  id: row.id, title: row.title, prompt: row.prompt, workspaceRoot: row.workspace_root, modelId: row.model_id,
  mode: row.mode, schedule: JSON.parse(row.schedule_json), enabled: Number(row.enabled) === 1, revision: Number(row.revision),
  nextRunAt: row.next_run_at ?? '', lastStatus: row.last_status, lastMessage: row.last_message ?? '',
  lastThreadId: row.last_thread_id ?? '', lastTurnId: row.last_turn_id ?? '', createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at ?? null,
})

export function toRun(row) {
  if (row === undefined) return undefined
  const run = {
    id: row.id, jobId: row.job_id, occurrenceKey: row.occurrence_key, triggerKind: row.trigger_kind,
    scheduledAt: row.scheduled_at ?? '', jobRevision: Number(row.job_revision), status: row.status,
    threadId: row.thread_id ?? '', turnId: row.turn_id ?? '', clientRequestId: row.client_request_id,
    startedAt: row.started_at, finishedAt: row.finished_at ?? '', resultSummary: row.result_summary ?? '',
    errorCode: row.error_code ?? '', errorMessage: row.error_message ?? '',
  }
  try {
    const cfg = row.config_json ? JSON.parse(row.config_json) : null
    if (cfg && Number.isInteger(cfg.coalescedMissedCount)) run.coalescedMissedCount = cfg.coalescedMissedCount
  } catch {}
  return run
}

function syncJobSummary(s, jobId, status, message, threadId, turnId) {
  s.db.prepare('UPDATE scheduled_jobs SET last_status = ?, last_message = ?, last_thread_id = COALESCE(?, last_thread_id), last_turn_id = COALESCE(?, last_turn_id), updated_at = ? WHERE id = ?')
    .run(status, message, threadId || null, turnId || null, iso(s.now()), jobId)
}
function failRun(s, run, errorCode, message, status = 'failed') {
  s.db.prepare('UPDATE scheduled_job_runs SET status = ?, finished_at = ?, error_code = ?, error_message = ? WHERE id = ?').run(status, iso(s.now()), errorCode, message, run.id)
  syncJobSummary(s, run.job_id, status, message, run.thread_id, run.turn_id)
}
function completeRun(s, run, summary) {
  s.db.prepare('UPDATE scheduled_job_runs SET status = ?, finished_at = ?, result_summary = ? WHERE id = ?').run('completed', iso(s.now()), summary, run.id)
  syncJobSummary(s, run.job_id, 'completed', summary, run.thread_id, run.turn_id)
}

async function pollUntilTerminal(s, { runId, threadId, turnId, controller, deadline, errorCode, fallbackPrefix, lastTextRef }) {
  while (s.now() < deadline) {
    if (controller.signal.aborted) return true
    await sleep(POLL_INTERVAL_MS, controller.signal)
    if (controller.signal.aborted) return true
    const run = s.getRunRow(runId)
    if (run === undefined) return true
    const detail = await s.call({ path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, signal: controller.signal })
    if (!detail.ok) { if (detail.status === 401 || detail.status === 403) return true; continue }
    const turn = detail.json ?? {}, turnStatus = str(turn.status)
    lastTextRef.text = latestAssistantText(turn, { turnId }) || lastTextRef.text
    if (isRunningStatus(turnStatus)) continue
    if (turnStatus === 'completed') { completeRun(s, run, summarizeTaskResult(lastTextRef.text)); return true }
    const msg = str(turn.error) || `${fallbackPrefix}${turnStatus || '未知'}`
    failRun(s, run, errorCode, msg, turnStatus === 'cancelled' || turnStatus === 'aborted' ? 'cancelled' : 'failed')
    return true
  }
  return false
}

export async function monitorRun(s, runId, threadId, turnId) {
  const controller = new AbortController()
  s.pollers.set(runId, controller)
  try {
    const lastTextRef = { text: '' }
    const done = await pollUntilTerminal(s, { runId, threadId, turnId, controller, deadline: s.now() + s.responseTimeoutMs, errorCode: 'turn_terminal', fallbackPrefix: '回合终态 ', lastTextRef })
    if (done) return
    await s.call({ path: `/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`, method: 'POST', body: { discard: false, reason: 'guardrail-timeout' } })
    const stopped = await pollUntilTerminal(s, { runId, threadId, turnId, controller, deadline: s.now() + CANCEL_WAIT_MS, errorCode: 'turn_timeout', fallbackPrefix: '回合超时中断，终态 ', lastTextRef })
    if (!stopped) s.db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?').run('回合超时中断后终局未知，等待重启回查', runId)
  } catch (error) {
    const run = s.getRunRow(runId)
    if (run !== undefined && !IN_FLIGHT_STATUSES.includes(run.status)) return
    s.db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?').run(`监控中断：${error instanceof Error ? error.message : String(error)}`, runId)
  } finally { s.pollers.delete(runId) }
}

export async function dispatchRun(s, run) {
  const config = JSON.parse(run.config_json)
  s.runningJobs.add(run.job_id)
  try {
    let threadId = run.thread_id || ''
    if (!threadId) {
      const title = scheduledThreadTitle(config.title)
      const created = await s.call({ path: '/v1/threads', method: 'POST', body: { workspace: config.workspaceRoot, model: config.modelId, mode: config.mode, ...(title ? { title } : {}) } })
      if (!created.ok) return created.status === 401 || created.status === 403 ? undefined : failRun(s, run, 'runtime_unavailable', runtimeErrorMessage(created, '创建会话失败'))
      threadId = str(created.json?.id)
      if (!threadId) return failRun(s, run, 'runtime_unavailable', '创建会话失败：缺少 thread id')
      s.db.prepare('UPDATE scheduled_job_runs SET thread_id = ? WHERE id = ?').run(threadId, run.id)
    }
    const turn = await s.call({ path: `/v1/threads/${encodeURIComponent(threadId)}/turns`, method: 'POST', body: { prompt: config.prompt, mode: config.mode, model: config.modelId, clientRequestId: run.id } })
    if (!turn.ok) return turn.status === 401 || turn.status === 403 ? undefined : failRun(s, run, 'runtime_unavailable', runtimeErrorMessage(turn, '启动回合失败'))
    const turnId = str(turn.json?.turnId) || str(turn.json?.id)
    if (!turnId) return failRun(s, run, 'runtime_unavailable', '启动回合失败：缺少 turn id')
    s.db.prepare("UPDATE scheduled_job_runs SET turn_id = ?, status = 'running' WHERE id = ?").run(turnId, run.id)
    void monitorRun(s, run.id, threadId, turnId)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (run.thread_id || s.getRunRow(run.id)?.thread_id) s.db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?').run(`投递中断：${message}`, run.id)
    else { failRun(s, run, 'runtime_unavailable', `投递失败：${message}`); s.runningJobs.delete(run.job_id) }
  }
}

export async function resumeDispatch(s, run) {
  const threadId = run.thread_id, config = JSON.parse(run.config_json)
  s.runningJobs.add(run.job_id)
  try {
    const turn = await s.call({ path: `/v1/threads/${encodeURIComponent(threadId)}/turns`, method: 'POST', body: { prompt: config.prompt, mode: config.mode, model: config.modelId, clientRequestId: run.id } })
    if (!turn.ok) return turn.status === 401 || turn.status === 403 ? undefined : failRun(s, run, 'runtime_unavailable', runtimeErrorMessage(turn, '恢复投递失败'))
    const p = turn.json ?? {}, turnId = str(p.turnId) || str(p.id) || str(p.existing?.id)
    if (!turnId) return failRun(s, run, 'runtime_unavailable', '恢复投递失败：缺少 turn id')
    s.db.prepare("UPDATE scheduled_job_runs SET turn_id = ?, status = 'running' WHERE id = ?").run(turnId, run.id)
    void monitorRun(s, run.id, threadId, turnId)
  } catch (error) {
    s.db.prepare('UPDATE scheduled_job_runs SET error_message = ? WHERE id = ?').run(`恢复投递中断：${error instanceof Error ? error.message : String(error)}`, run.id)
  }
}

export function createJobRow(s, input = {}) {
  const title = str(input?.title), prompt = str(input?.prompt), workspaceRoot = str(input?.workspaceRoot), modelId = str(input?.modelId)
  if (!title) throw scheduleLinksError('任务标题不能为空', 400)
  if (!prompt) throw scheduleLinksError('任务提示词不能为空', 400)
  if (!workspaceRoot) throw scheduleLinksError('workspaceRoot 不能为空', 400)
  if (!modelId) throw scheduleLinksError('modelId 必须是模型目录中的显式 ID', 400)
  const mode = str(input?.mode) || 'chat', schedule = s.parseScheduleInput(input?.schedule), enabled = input?.enabled === false ? 0 : 1
  const ts = iso(s.now()), id = `job_${randomUUID()}`, nextRunAt = enabled === 1 ? s.firstNextRunAt(schedule, s.now()) : ''
  s.db.prepare(`INSERT INTO scheduled_jobs (id, title, prompt, workspace_root, model_id, mode, schedule_json, enabled, revision, next_run_at, last_status, last_message, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'idle', '', ?, ?)`).run(id, title.slice(0, 200), prompt, workspaceRoot, modelId, mode, JSON.stringify(schedule), enabled, nextRunAt || null, ts, ts)
  return { job: toJob(s.getJobRow(id)) }
}

export function updateJobRow(s, { id, expectedRevision, ...patch }) {
  const jobId = str(id), expected = Number(expectedRevision)
  if (!Number.isInteger(expected) || expected < 1) throw scheduleLinksError('更新须携带 expectedRevision 版本号', 400)
  const current = s.getJobRow(jobId)
  if (current === undefined) throw scheduleLinksError(`定时任务不存在: ${jobId}`, 404)
  const columns = ['revision = revision + 1', 'updated_at = ?'], params = [iso(s.now())]
  for (const [field, col, msg, max] of [['title', 'title', '任务标题不能为空', 200], ['prompt', 'prompt', '任务提示词不能为空', 0], ['workspaceRoot', 'workspace_root', 'workspaceRoot 不能为空', 0], ['modelId', 'model_id', 'modelId 必须是模型目录中的显式 ID', 0]]) {
    if (patch[field] === undefined) continue
    const v = str(patch[field])
    if (!v) throw scheduleLinksError(msg, 400)
    columns.push(`${col} = ?`); params.push(max ? v.slice(0, max) : v)
  }
  if (patch.mode !== undefined) { columns.push('mode = ?'); params.push(str(patch.mode) || 'chat') }
  let scheduleChanged = false, mergedSchedule = JSON.parse(current.schedule_json)
  if (patch.schedule !== undefined) { mergedSchedule = s.parseScheduleInput(patch.schedule); columns.push('schedule_json = ?'); params.push(JSON.stringify(mergedSchedule)); scheduleChanged = true }
  if (patch.enabled !== undefined) { columns.push('enabled = ?'); params.push(patch.enabled === false || patch.enabled === 0 ? 0 : 1) }
  const enabledAfter = patch.enabled !== undefined ? (patch.enabled === false || patch.enabled === 0 ? 0 : 1) : Number(current.enabled)
  const nextRunAt = enabledAfter === 1 && (scheduleChanged || mergedSchedule.kind !== 'manual') ? s.firstNextRunAt(mergedSchedule, s.now()) : ''
  columns.push('next_run_at = ?'); params.push(nextRunAt || null)
  const info = s.db.prepare(`UPDATE scheduled_jobs SET ${columns.join(', ')} WHERE id = ? AND revision = ? AND deleted_at IS NULL`).run(...params, jobId, expected)
  if (info.changes !== 1) throw scheduleLinksError('任务已被另一窗口修改，请刷新核对', 409)
  return { job: toJob(s.getJobRow(jobId)) }
}

export function flipJobEnabled(s, { id, expectedRevision, enabled, deleted = false }) {
  const jobId = str(id), expected = Number(expectedRevision)
  if (!Number.isInteger(expected) || expected < 1) throw scheduleLinksError('操作须携带 expectedRevision 版本号', 400)
  if (s.getJobRow(jobId) === undefined) throw scheduleLinksError(`定时任务不存在: ${jobId}`, 404)
  const ts = iso(s.now())
  const info = deleted
    ? s.db.prepare('UPDATE scheduled_jobs SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND deleted_at IS NULL').run(ts, ts, jobId, expected)
    : s.db.prepare('UPDATE scheduled_jobs SET enabled = ?, next_run_at = NULL, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ? AND deleted_at IS NULL').run(enabled, ts, jobId, expected)
  if (info.changes !== 1) throw scheduleLinksError('任务已被另一窗口修改，请刷新核对', 409)
  return { job: toJob(deleted ? s.db.prepare('SELECT * FROM scheduled_jobs WHERE id = ?').get(jobId) : s.getJobRow(jobId)) }
}

export async function runJobManual(s, { id, expectedRevision, clientRunId }) {
  const jobId = str(id), clientRun = str(clientRunId), expected = Number(expectedRevision)
  if (!clientRun) throw scheduleLinksError('缺少 clientRunId（手动运行幂等键）', 400)
  if (!Number.isInteger(expected) || expected < 1) throw scheduleLinksError('运行须携带 expectedRevision 版本号', 400)
  const current = s.getJobRow(jobId)
  if (current === undefined) throw scheduleLinksError(`定时任务不存在: ${jobId}`, 404)
  const existing = s.db.prepare('SELECT * FROM scheduled_job_runs WHERE job_id = ? AND occurrence_key = ?').get(jobId, `manual:${clientRun}`)
  if (existing !== undefined) return { run: toRun(existing) }
  if (!s.admitted()) throw scheduleLinksError('本机业务会话未接通：请先登录后再手动运行', 409)
  if (Number(current.revision) !== expected) throw scheduleLinksError('任务已被另一窗口修改，请刷新核对', 409)
  const claimed = s.claimOccurrence(current, iso(s.now()), '', 'manual', clientRun)
  const target = claimed ?? s.db.prepare('SELECT * FROM scheduled_job_runs WHERE job_id = ? AND occurrence_key = ?').get(jobId, `manual:${clientRun}`)
  if (target === undefined) throw scheduleLinksError('该任务已有在途回合，请等待完成后再运行', 409)
  void dispatchRun(s, target)
  return { run: toRun(target) }
}

export async function cancelJobRun(s, { runId }) {
  const id = str(runId), run = s.getRunRow(id)
  if (run === undefined) throw scheduleLinksError(`运行记录不存在: ${id}`, 404)
  if (!IN_FLIGHT_STATUSES.includes(run.status)) throw scheduleLinksError(`该回合已是终态（${run.status}），不能取消`, 409)
  if (run.thread_id && run.turn_id) {
    s.db.prepare("UPDATE scheduled_job_runs SET status = 'cancelling' WHERE id = ? AND status IN ('queued','running')").run(id)
    await s.call({ path: `/v1/threads/${encodeURIComponent(run.thread_id)}/turns/${encodeURIComponent(run.turn_id)}/interrupt`, method: 'POST', body: { discard: false, reason: 'user-stop' } })
    if (!s.pollers.has(id)) void monitorRun(s, id, run.thread_id, run.turn_id)
    return { run: toRun(s.getRunRow(id)) }
  }
  s.db.prepare("UPDATE scheduled_job_runs SET status = 'cancelled', finished_at = ?, error_code = 'cancelled', error_message = ? WHERE id = ?").run(iso(s.now()), '已在投递前取消', id)
  return { run: toRun(s.getRunRow(id)) }
}
