/**
 * P13-W05 (A0747/A0573): 本地自动备份调度器。
 * 规则与 nextBackupTime 移植自 ResearchCore apps/buddy/shared/sync/backupSchedule.ts & BackupScheduler.ts（AGPL-3.0）。
 * 差异：不要求 WebDAV/SyncHub 启用即可执行本地备份；远端上传仅在 WebDAV 另行启用时触发；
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
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  if ((policy?.cadence || policy?.frequency) === 'weekly') {
    const start = new Date(d.getTime())
    start.setDate(d.getDate() - d.getDay())
    return `w:${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`
  }
  return `d:${y}-${m}-${day}`
}

export function createBackupScheduler({ backup, syncHub = null, intervalMs = 60_000 }) {
  let timer = null
  let running = false
  let disposed = false

  async function tick(now = new Date()) {
    if (disposed || running) return { status: 'skipped', reason: disposed ? 'disposed' : 'running' }
    const schedule = backup.getSchedule()
    if (!schedule || schedule.enabled !== true) return { status: 'disabled' }
    const period = periodKeyOf(schedule, now)
    if (schedule.lastEnqueuedPeriod === period) return { status: 'already_enqueued', period }
    if (schedule.retryAt && Date.parse(schedule.retryAt) > now.getTime()) {
      return { status: 'retry_pending', retryAt: schedule.retryAt }
    }
    const targetIso = schedule.nextRunAt || nextBackupTime(schedule, new Date(now.getTime() - 1000))
    if (targetIso && Date.parse(targetIso) > now.getTime()) {
      return { status: 'not_due', nextRunAt: targetIso }
    }
    if (backup.current()) {
      // Busy: NEVER consume current period!
      backup.saveSchedule({ ...schedule, lastStatus: 'waiting', retryAt: new Date(now.getTime() + 60_000).toISOString() })
      return { status: 'waiting', reason: 'backup_busy', periodConsumed: false }
    }
    running = true
    try {
      const outDir = schedule.outputDirectory || undefined
      const started = backup.export({ ...(outDir ? { outputDirectory: outDir } : {}) })
      backup.saveSchedule({
        ...schedule,
        pendingId: started.job,
        lastStatus: 'running',
        error: null,
      })
      await backup.waitForIdle(30_000)
      const statusRes = backup.status(started.job)
      if (statusRes?.job?.status !== 'completed') {
        backup.saveSchedule({
          ...schedule,
          pendingId: null,
          lastStatus: 'failed',
          error: statusRes?.job?.code || 'backup_failed',
          retryAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
        })
        return { status: 'failed', job: started.job, periodConsumed: false, error: statusRes?.job?.code || 'backup_failed' }
      }
      // Succeeded locally — consume period and run retention pruning safely
      let cleanupError = false
      let cleanupReport = null
      if (Number.isInteger(schedule.retentionCount) && schedule.retentionCount > 0) {
        try {
          cleanupReport = backup.pruneCompleted(schedule.retentionCount)
          cleanupError = Boolean(cleanupReport?.errors?.length)
        } catch {
          cleanupError = true
        }
      }
      let remoteStatus = 'local_only'
      if (syncHub) {
        try {
          const st = await syncHub.status()
          if (st?.enabled && st?.state === 'ready') {
            await syncHub.run('upload', { job: started.job })
            remoteStatus = 'uploaded'
          }
        } catch {
          remoteStatus = 'upload_failed'
        }
      }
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
    } catch (error) {
      backup.saveSchedule({
        ...schedule,
        lastStatus: 'failed',
        error: error?.code || 'backup_failed',
        retryAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
      })
      return { status: 'failed', periodConsumed: false, error: error?.code || 'backup_failed' }
    } finally {
      running = false
    }
  }

  function start() {
    if (timer || disposed) return
    timer = setInterval(() => { void tick().catch(() => {}) }, intervalMs)
    if (timer.unref) timer.unref()
  }

  function dispose() {
    disposed = true
    if (timer) { clearInterval(timer); timer = null }
  }

  return { tick, start, dispose }
}

export function mountBackupSchedule(ctx, { backup, syncHub = null, intervalMs = 60_000 } = {}) {
  const scheduler = createBackupScheduler({ backup, syncHub, intervalMs })
  scheduler.start()
  ctx.effect(() => () => scheduler.dispose())
  return scheduler
}
