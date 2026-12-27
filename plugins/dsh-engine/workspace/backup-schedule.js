/**
 * 本地自动备份调度器：不要求 WebDAV/SyncHub 启用即可执行本地备份；远端上传仅在 WebDAV 另行启用时触发；
 * 同作业忙或创建失败不消耗本周期（lastEnqueuedPeriod 不推进），写入 waiting/retryAt。
 */
export function nextBackupTime(policy, after = new Date()) {
  if (!policy || !policy.enabled || policy.cadence === 'manual' || policy.frequency === 'manual') return null
  const cadence = policy.cadence || policy.frequency || 'daily'
  const base = after instanceof Date ? new Date(after.getTime()) : new Date(after)
  if (cadence === 'hourly') return new Date(base.getTime() + 60 * 60 * 1000).toISOString()
  let hours = Number(policy.hour)
  let minutes = Number(policy.minute)
  if (typeof policy.time === 'string' && /^\d{2}:\d{2}$/.test(policy.time)) {
    const [h, m] = policy.time.split(':').map(Number)
    hours = h; minutes = m
  }
  hours = Number.isInteger(hours) && hours >= 0 && hours <= 23 ? hours : 2
  minutes = Number.isInteger(minutes) && minutes >= 0 && minutes <= 59 ? minutes : 0
  const next = new Date(base.getTime())
  next.setHours(hours, minutes, 0, 0)
  if (cadence === 'weekly') {
    const targetDay = Number.isInteger(policy.dayOfWeek) ? policy.dayOfWeek : (Number.isInteger(policy.weekday) ? policy.weekday : 0)
    next.setDate(next.getDate() + ((targetDay - next.getDay() + 7) % 7))
  }
  if (next <= base) next.setDate(next.getDate() + (cadence === 'weekly' ? 7 : 1))
  return next.toISOString()
}

export function periodKeyOf(policy, now = new Date()) {
  const d = now instanceof Date ? now : new Date(now)
  const pad = n => String(n).padStart(2, '0')
  if ((policy?.cadence || policy?.frequency) === 'weekly') {
    const s = new Date(d.getTime())
    s.setDate(d.getDate() - d.getDay())
    return `w:${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`
  }
  return `d:${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function runRetentionPrune(backup, retentionCount) {
  if (!Number.isInteger(retentionCount) || retentionCount <= 0) return { cleanupError: false, cleanupReport: null }
  try {
    const cleanupReport = backup.pruneCompleted(retentionCount)
    return { cleanupError: Boolean(cleanupReport?.errors?.length), cleanupReport }
  } catch {
    return { cleanupError: true, cleanupReport: null }
  }
}

async function tryRemoteUpload(syncHub, jobId) {
  if (!syncHub) return 'local_only'
  try {
    const st = await syncHub.status()
    if (st?.enabled && st?.state === 'ready') {
      await syncHub.run('upload', { job: jobId })
      return 'uploaded'
    }
    return 'local_only'
  } catch {
    return 'upload_failed'
  }
}

async function executeScheduledRun(backup, syncHub, schedule, period, now) {
  const outDir = schedule.outputDirectory || undefined
  const started = backup.export({ ...(outDir ? { outputDirectory: outDir } : {}) })
  backup.saveSchedule({ ...schedule, pendingId: started.job, lastStatus: 'running', error: null })
  await backup.waitForIdle(30_000)
  const statusRes = backup.status(started.job)
  if (statusRes?.job?.status !== 'completed') {
    const error = statusRes?.job?.code || 'backup_failed'
    backup.saveSchedule({ ...schedule, pendingId: null, lastStatus: 'failed', error, retryAt: new Date(now.getTime() + 5 * 60_000).toISOString() })
    return { status: 'failed', job: started.job, periodConsumed: false, error }
  }
  const { cleanupError, cleanupReport } = runRetentionPrune(backup, schedule.retentionCount)
  const remoteStatus = await tryRemoteUpload(syncHub, started.job)
  backup.saveSchedule({
    ...schedule,
    lastEnqueuedPeriod: period,
    lastSuccessAt: now.toISOString(),
    nextRunAt: nextBackupTime(schedule, now),
    pendingId: null,
    retryAt: null,
    error: null,
    cleanupError,
    lastStatus: 'idle',
  })
  return { status: 'completed', job: started.job, period, periodConsumed: true, cleanupError, cleanupReport, remoteStatus }
}

async function runSchedulerTick(state, now = new Date()) {
  if (state.disposed || state.running) return { status: 'skipped', reason: state.disposed ? 'disposed' : 'running' }
  const { backup, syncHub } = state
  const schedule = backup.getSchedule()
  if (!schedule || schedule.enabled !== true) return { status: 'disabled' }
  const period = periodKeyOf(schedule, now)
  if (schedule.lastEnqueuedPeriod === period) return { status: 'already_enqueued', period }
  if (schedule.retryAt && Date.parse(schedule.retryAt) > now.getTime()) return { status: 'retry_pending', retryAt: schedule.retryAt }
  const targetIso = schedule.nextRunAt || nextBackupTime(schedule, new Date(now.getTime() - 1000))
  if (targetIso && Date.parse(targetIso) > now.getTime()) return { status: 'not_due', nextRunAt: targetIso }
  if (backup.current()) {
    backup.saveSchedule({ ...schedule, lastStatus: 'waiting', retryAt: new Date(now.getTime() + 60_000).toISOString() })
    return { status: 'waiting', reason: 'backup_busy', periodConsumed: false }
  }
  state.running = true
  try {
    return await executeScheduledRun(backup, syncHub, schedule, period, now)
  } catch (error) {
    const code = error?.code || 'backup_failed'
    backup.saveSchedule({ ...schedule, lastStatus: 'failed', error: code, retryAt: new Date(now.getTime() + 5 * 60_000).toISOString() })
    return { status: 'failed', periodConsumed: false, error: code }
  } finally {
    state.running = false
  }
}

export function createBackupScheduler({ backup, syncHub = null, intervalMs = 60_000 }) {
  const state = { backup, syncHub, timer: null, running: false, disposed: false }
  const tick = (now = new Date()) => runSchedulerTick(state, now)
  const start = () => {
    if (state.timer || state.disposed) return
    state.timer = setInterval(() => { void tick().catch(() => {}) }, intervalMs)
    if (state.timer.unref) state.timer.unref()
  }
  const dispose = () => {
    state.disposed = true
    if (state.timer) { clearInterval(state.timer); state.timer = null }
  }
  return { tick, start, dispose }
}

export function mountBackupSchedule(ctx, { backup, syncHub = null, intervalMs = 60_000 } = {}) {
  const scheduler = createBackupScheduler({ backup, syncHub, intervalMs })
  scheduler.start()
  ctx.effect(() => () => scheduler.dispose())
  return scheduler
}
