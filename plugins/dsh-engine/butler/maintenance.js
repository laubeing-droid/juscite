/**
 * Juscite butler — 维护任务框架（A0548 / 主审改口 2026-12-13）。
 *
 * 七类维护任务：邮件扫描、目录观察、备份检查、队列清理、非活跃账户清理、
 * 过期问卷清理、续期简报。每类任务独立周期（各自 setInterval，互不拖累）、
 * 独立启停（重复 start/stop 无双定时器）、独立状态与运行史（maint_tasks /
 * maint_runs，仅本包域存储账本）。重启时对已启用且过点（next_due ≤ now）的
 * 任务补跑一次并记账，不连补多次；关闭宿主仅报告停止，不宣称仍定时。
 *
 * 执行边界：
 * - 每项实际执行都调用已有 owner 接口（config.maintenanceOwners 仅接可信
 *   同进程接口；缺省走提供方回环 HTTP），后台使用独立具名服务身份
 *   （x-juscite-service-actor），绝不借用页面 cookie。
 * - 清理类任务（队列清理 / 非活跃账户 / 过期问卷）只经授权 owner 按管理员
 *   保留策略先出「预览数量」（POST /maint/preview-cleanup），用户确认后凭
 *   内存预览令牌精确执行（POST /maint/clean）；预览不跨进程保存，重启后
 *   必须重新预览；缺 owner / 身份不明 / 权限不足一律 blocked，不当空集合
 *   成功。只清 owner 指定的过期/缓存/会话数据，不删卷宗证据与受保护行。
 * - 每项任务失败只记自身 last_error/status，不影响其余任务与巡检调度。
 *
 * @module maintenance
 */

import { randomUUID } from 'node:crypto'

export const MAINT_TASK_IDS = Object.freeze([
  'mail', 'directory', 'backup', 'queue_cleanup', 'inactive_accounts', 'questionnaire_cleanup', 'renewal',
])

export const MAINT_CLEANUP_IDS = Object.freeze(['queue_cleanup', 'inactive_accounts', 'questionnaire_cleanup'])

/** 七类任务定义（id 固定；默认周期可被用户显式改小/改大）。 */
export const MAINT_TASK_DEFS = Object.freeze([
  Object.freeze({ taskId: 'mail', label: '邮件扫描', kind: 'scan', defaultIntervalMs: 300_000 }),
  Object.freeze({ taskId: 'directory', label: '目录观察', kind: 'scan', defaultIntervalMs: 300_000 }),
  Object.freeze({ taskId: 'backup', label: '备份检查', kind: 'scan', defaultIntervalMs: 3_600_000 }),
  Object.freeze({ taskId: 'queue_cleanup', label: '队列清理', kind: 'cleanup', defaultIntervalMs: 600_000 }),
  Object.freeze({ taskId: 'inactive_accounts', label: '非活跃账户清理', kind: 'cleanup', defaultIntervalMs: 3_600_000 }),
  Object.freeze({ taskId: 'questionnaire_cleanup', label: '过期问卷清理', kind: 'cleanup', defaultIntervalMs: 3_600_000 }),
  Object.freeze({ taskId: 'renewal', label: '续期简报', kind: 'report', defaultIntervalMs: 60_000 }),
])

export const MAINT_STATUSES = Object.freeze(['idle', 'stopped', 'running', 'ok', 'blocked', 'failed'])

/** 每类任务的默认 owner 读面/清理路由（回环 /v1/dsh/plugin-api 前缀下）。
 * 邮件/备份/队列清理对接现 owner；目录观察（P12-W13）、非活跃账户与过期
 * 问卷 owner 尚未交付时返回 404 → 任务 blocked（不伪称成功）。 */
export const MAINT_OWNER_ROUTES = Object.freeze({
  mail: Object.freeze({ scan: Object.freeze({ method: 'GET', path: '/api/juscite-cases/mail/accounts' }) }),
  directory: Object.freeze({ scan: Object.freeze({ method: 'POST', path: '/api/juscite-workspace/intake/directory-scan', body: Object.freeze({}) }) }),
  backup: Object.freeze({ scan: Object.freeze({ method: 'GET', path: '/api/juscite-workspace/backup/status' }) }),
  queue_cleanup: Object.freeze({
    preview: Object.freeze({ method: 'GET', path: '/api/juscite-workspace/maintenance' }),
    clean: Object.freeze({ method: 'POST', path: '/api/juscite-workspace/maintenance/clean' }),
  }),
  inactive_accounts: Object.freeze({
    preview: Object.freeze({ method: 'GET', path: '/api/juscite-workspace/accounts/inactive-preview' }),
    clean: Object.freeze({ method: 'POST', path: '/api/juscite-workspace/accounts/inactive-clean' }),
  }),
  questionnaire_cleanup: Object.freeze({
    preview: Object.freeze({ method: 'GET', path: '/api/juscite-cases/interviews/cleanup-preview' }),
    clean: Object.freeze({ method: 'POST', path: '/api/juscite-cases/interviews/cleanup' }),
  }),
  renewal: Object.freeze({}),
})

export const DEFAULT_RETENTION_POLICY = Object.freeze({
  inactiveAccountDays: 180,
  expiredQuestionnaireDays: 30,
  protectedRoles: Object.freeze(['owner', 'admin']),
  protectSharedMaterials: true,
})

export function maintTaskDef(taskId) {
  const def = MAINT_TASK_DEFS.find((row) => row.taskId === taskId)
  if (!def) throw maintError(`未知维护任务：${String(taskId)}`, 400, 'maint_task_unknown')
  return def
}

function maintError(message, status = 400, code = 'maint_invalid') {
  const error = new Error(message)
  error.status = status
  error.code = code
  return error
}

/** storageDomain 表 maint_tasks 行校验（坏行具名拒）。 */
export function parseMaintTask(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('maint_tasks row must be an object')
  }
  const row = value
  if (!MAINT_TASK_IDS.includes(row.task_id)) throw new Error(`maint_tasks.task_id 无效：${String(row.task_id)}`)
  if (typeof row.enabled !== 'boolean') throw new Error('maint_tasks.enabled 应为 boolean')
  if (!Number.isInteger(row.interval_ms) || row.interval_ms < 10 || row.interval_ms > 604_800_000) {
    throw new Error('maint_tasks.interval_ms 应为整数 [10, 604800000]')
  }
  for (const key of ['last_started', 'last_finished', 'next_due']) {
    if (!(row[key] === null || (typeof row[key] === 'number' && Number.isFinite(row[key])))) {
      throw new Error(`maint_tasks.${key} 应为 null 或有限数字`)
    }
  }
  if (!MAINT_STATUSES.includes(row.status)) throw new Error(`maint_tasks.status 无效：${String(row.status)}`)
  if (!(row.last_error === null || typeof row.last_error === 'string')) throw new Error('maint_tasks.last_error 应为 null 或字符串')
  return row
}

/** 保留策略规范化：只取已知字段；缺省合并 DEFAULT_RETENTION_POLICY。 */
export function normalizeRetentionPolicy(input) {
  const base = {
    inactiveAccountDays: DEFAULT_RETENTION_POLICY.inactiveAccountDays,
    expiredQuestionnaireDays: DEFAULT_RETENTION_POLICY.expiredQuestionnaireDays,
    protectedRoles: [...DEFAULT_RETENTION_POLICY.protectedRoles],
    protectSharedMaterials: DEFAULT_RETENTION_POLICY.protectSharedMaterials,
  }
  if (input === null || input === undefined) return base
  if (typeof input !== 'object' || Array.isArray(input)) throw maintError('保留策略必须是对象')
  for (const key of ['inactiveAccountDays', 'expiredQuestionnaireDays']) {
    if (input[key] !== undefined) {
      if (!Number.isInteger(input[key]) || input[key] < 1 || input[key] > 3650) throw maintError(`保留策略 ${key} 应为整数 [1,3650]`)
      base[key] = input[key]
    }
  }
  if (input.protectedRoles !== undefined) {
    if (!Array.isArray(input.protectedRoles) || input.protectedRoles.some((role) => typeof role !== 'string')) {
      throw maintError('保留策略 protectedRoles 应为字符串数组')
    }
    base.protectedRoles = [...input.protectedRoles]
  }
  if (input.protectSharedMaterials !== undefined) {
    if (typeof input.protectSharedMaterials !== 'boolean') throw maintError('保留策略 protectSharedMaterials 应为布尔值')
    base.protectSharedMaterials = input.protectSharedMaterials
  }
  return base
}

/** owner 失败分类：权限/缺接口/身份不明 → blocked；其余 → failed。 */
export function classifyOwnerOutcome(value) {
  const status = Number(value?.status || value?.httpStatus || 0)
  const code = String(value?.code || '')
  if (value?.status === 'blocked') return 'blocked'
  if ([401, 403, 404, 503].includes(status)) return 'blocked'
  if (['blocked', 'owner_unavailable', 'unauthorized', 'forbidden', 'permission_denied', 'not_implemented', 'identity_unavailable'].includes(code)) return 'blocked'
  return 'failed'
}

function normalizePreviewCounts(data) {
  if (data && typeof data === 'object' && data.counts && typeof data.counts === 'object') {
    const counts = data.counts
    const candidates = Number(counts.candidates ?? counts.total ?? 0)
    const protectedCount = Number(counts.protected ?? 0)
    const removable = Number(counts.removable ?? counts.cleaned ?? Math.max(0, candidates - protectedCount))
    return {
      candidates: Number.isFinite(candidates) ? candidates : 0,
      removable: Number.isFinite(removable) ? removable : 0,
      protected: Number.isFinite(protectedCount) ? protectedCount : 0,
    }
  }
  if (Array.isArray(data?.items)) {
    return { candidates: data.items.length, removable: data.items.length, protected: 0 }
  }
  return { candidates: 0, removable: 0, protected: 0 }
}

function normalizeCleanCounts(data, previewCounts) {
  const cleaned = data?.cleaned && typeof data.cleaned === 'object' ? data.cleaned : data?.counts && typeof data.counts === 'object' ? data.counts : {}
  const removed = Number(cleaned.removable ?? cleaned.cleaned ?? cleaned.count ?? 0)
  const protectedCount = Number(cleaned.protected ?? previewCounts?.protected ?? 0)
  return {
    removable: Number.isFinite(removed) ? removed : 0,
    protected: Number.isFinite(protectedCount) ? protectedCount : 0,
  }
}

/**
 * 维护任务服务（直接构造可注入合成 owner/时钟/定时器做隔离单测）。
 * @param {object} options
 * @param {() => Promise<object>} options.getDomain 返回已打开的 butler_state 域句柄。
 * @param {(taskId: string, action: string, payload: object) => Promise<object>} [options.callOwner]
 * @param {() => number} [options.now]
 * @param {Function} [options.setIntervalFn]
 * @param {Function} [options.clearIntervalFn]
 * @param {boolean} [options.autoCatchUp]
 */
export function createMaintenanceService({
  getDomain,
  callOwner,
  now = () => Date.now(),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  autoCatchUp = true,
} = {}) {
  if (typeof getDomain !== 'function') throw maintError('maintenance needs getDomain')
  const handlers = new Map()
  const timers = new Map()
  const running = new Set()
  const previews = new Map()
  let disposed = false
  let initPromise = null
  let sequence = 0

  const table = async (name) => (await getDomain()).table(name)

  async function ensureRow(taskId, fallbackInterval) {
    const rows = await table('maint_tasks')
    const existing = rows.get(taskId)
    if (existing !== undefined) return { ...existing }
    const intervalMs = Number.isInteger(fallbackInterval) && fallbackInterval >= 10 ? fallbackInterval : maintTaskDef(taskId).defaultIntervalMs
    const row = {
      task_id: taskId, enabled: false, interval_ms: intervalMs,
      last_started: null, last_finished: null, next_due: null,
      status: 'stopped', last_error: null,
    }
    await rows.put(taskId, row)
    return { ...row }
  }

  async function saveRow(row) {
    const rows = await table('maint_tasks')
    await rows.put(row.task_id, row)
    return row
  }

  function armTimer(taskId, intervalMs) {
    if (disposed || timers.has(taskId)) return
    const handle = setIntervalFn(() => { void runOnce(taskId, 'scheduled') }, Math.max(10, intervalMs))
    handle?.unref?.()
    timers.set(taskId, handle)
  }

  function disarmTimer(taskId) {
    if (!timers.has(taskId)) return
    const handle = timers.get(taskId)
    timers.delete(taskId)
    try { clearIntervalFn(handle) } catch { /* already cleared */ }
  }

  async function runTracked(taskId, trigger, invoke) {
    if (running.has(taskId)) return { taskId, trigger, status: 'busy', skipped: true }
    const def = maintTaskDef(taskId)
    let row = await ensureRow(taskId, handlers.get(taskId)?.intervalMs ?? def.defaultIntervalMs)
    if (trigger !== 'manual' && trigger !== 'cleanup' && row.enabled !== true) {
      return { taskId, trigger, status: 'stopped', skipped: true }
    }
    running.add(taskId)
    const startedAt = now()
    sequence += 1
    const runId = `maint-${taskId}-${startedAt}-${sequence}`
    let status = 'ok'
    let error = null
    let summary = null
    try {
      row = { ...row, status: 'running', last_started: startedAt, last_error: null }
      await saveRow(row)
      const result = await invoke({ taskId, trigger })
      if (result && typeof result === 'object') {
        if (result.status === 'blocked' || result.blocked === true) {
          status = 'blocked'
          error = typeof result.reason === 'string' && result.reason !== '' ? result.reason : 'owner blocked'
        } else if (result.status === 'failed' || result.ok === false) {
          status = 'failed'
          error = typeof result.reason === 'string' && result.reason !== '' ? result.reason : String(result.error ?? '任务失败')
        } else if (result.status === 'stopped') {
          status = 'stopped'
        }
        summary = result.summary ?? null
      }
    } catch (failure) {
      status = classifyOwnerOutcome(failure) === 'blocked' && [401, 403, 404, 503].includes(Number(failure?.status)) ? 'blocked' : 'failed'
      error = String(failure?.message ?? failure)
      if (status === 'failed' && error === '') error = '任务失败'
    } finally {
      const finishedAt = now()
      const intervalMs = Number.isInteger(row.interval_ms) && row.interval_ms >= 10 ? row.interval_ms : def.defaultIntervalMs
      const nextDue = row.enabled === true ? finishedAt + intervalMs : null
      row = { ...row, status, last_finished: finishedAt, last_error: error, next_due: nextDue }
      try { await saveRow(row) } catch { /* own ledger write failure doesn't cascade to other tasks */ }
      try {
        const runs = await table('maint_runs')
        const runRow = { runId, taskId, trigger, status, startedAt, finishedAt, summary, error, ok: status === 'ok' }
        await runs.put(runId, runRow)
        if (runs.size > 100) {
          const keys = [...runs.keys()]
          await runs.deleteMany(keys.slice(0, runs.size - 100))
        }
      } catch { /* run history is advisory */ }
      running.delete(taskId)
    }
    return { taskId, trigger, status, summary, error, runId, startedAt, finishedAt: now() }
  }

  async function runOnce(taskId, trigger = 'manual') {
    const handler = handlers.get(taskId)
    if (!handler) throw maintError(`维护任务未注册：${String(taskId)}`, 404, 'maint_task_unregistered')
    return runTracked(taskId, trigger, (context) => handler.run(context))
  }

  const service = {
    registerMaintTask(taskId, { intervalMs, run } = {}) {
      const def = maintTaskDef(taskId)
      if (typeof run !== 'function') throw maintError(`维护任务 ${taskId} 缺少 run 处理器`)
      const resolved = Number.isInteger(intervalMs) && intervalMs >= 10 && intervalMs <= 604_800_000 ? intervalMs : def.defaultIntervalMs
      handlers.set(taskId, { intervalMs: resolved, run })
    },

    async init() {
      if (initPromise) return initPromise
      initPromise = (async () => {
        if (disposed) return
        for (const [taskId, handler] of handlers) {
          const row = await ensureRow(taskId, handler.intervalMs)
          if (row.enabled === true) {
            if (autoCatchUp && row.next_due !== null && row.next_due <= now()) {
              // 重启过点补跑一次（不连补多次）：异步跑，跑完 next_due 推进到 now+interval。
              Promise.resolve().then(() => runOnce(taskId, 'catch-up')).catch(() => {})
            }
            armTimer(taskId, row.interval_ms)
          }
        }
      })()
      return initPromise
    },

    async listTasks() {
      const rows = await table('maint_tasks')
      return MAINT_TASK_IDS.map((taskId) => {
        const def = maintTaskDef(taskId)
        const stored = rows.get(taskId)
        const row = stored === undefined
          ? { task_id: taskId, enabled: false, interval_ms: def.defaultIntervalMs, last_started: null, last_finished: null, next_due: null, status: 'idle', last_error: null }
          : { ...stored }
        return {
          ...row,
          label: def.label,
          kind: def.kind,
          running: running.has(taskId),
          timer: timers.has(taskId),
          has_handler: handlers.has(taskId),
        }
      })
    },

    async setTask(taskId, patch = {}) {
      maintTaskDef(taskId)
      if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw maintError('任务参数必须是对象')
      for (const key of Object.keys(patch)) {
        if (!['enabled', 'intervalMs'].includes(key)) throw maintError(`任务参数不闭（允许 enabled/intervalMs）：${key}`)
      }
      const handler = handlers.get(taskId)
      let row = await ensureRow(taskId, handler?.intervalMs ?? maintTaskDef(taskId).defaultIntervalMs)
      const intervalChanged = patch.intervalMs !== undefined && patch.intervalMs !== row.interval_ms
      if (patch.intervalMs !== undefined) {
        if (!Number.isInteger(patch.intervalMs) || patch.intervalMs < 10 || patch.intervalMs > 604_800_000) {
          throw maintError('intervalMs 应为整数 [10, 604800000]')
        }
        row.interval_ms = patch.intervalMs
      }
      if (patch.enabled === true) {
        row.enabled = true
        if (intervalChanged || row.next_due === null) row.next_due = now() + row.interval_ms
        if (row.status === 'stopped' || row.status === 'idle') row.status = 'idle'
        await saveRow(row)
        if (intervalChanged && timers.has(taskId)) disarmTimer(taskId)
        armTimer(taskId, row.interval_ms)
      } else if (patch.enabled === false) {
        row.enabled = false
        row.next_due = null
        if (!running.has(taskId)) row.status = 'stopped'
        await saveRow(row)
        disarmTimer(taskId)
      } else {
        await saveRow(row)
        if (intervalChanged && timers.has(taskId)) {
          disarmTimer(taskId)
          armTimer(taskId, row.interval_ms)
        }
      }
      const rows = await table('maint_tasks')
      const current = rows.get(taskId)
      const def = maintTaskDef(taskId)
      return {
        ...(current === undefined ? row : { ...current }),
        label: def.label, kind: def.kind, running: running.has(taskId), timer: timers.has(taskId), has_handler: handlers.has(taskId),
      }
    },

    async invokeOwner(taskId, action, payload = {}) {
      if (typeof callOwner !== 'function') return { status: 'blocked', reason: '缺少授权 owner 接口' }
      let data
      try {
        data = await callOwner(taskId, action, payload)
      } catch (failure) {
        return { status: classifyOwnerOutcome(failure), reason: String(failure?.message ?? failure) }
      }
      if (data === null || data === undefined) return { status: 'blocked', reason: 'owner 无响应（权限或身份不明）' }
      if (data.ok === false) {
        const outcome = classifyOwnerOutcome(data)
        return { status: outcome, reason: String(data.reason ?? data.message ?? data.error ?? 'owner 拒绝'), data }
      }
      if (data.status === 'blocked') {
        return { status: 'blocked', reason: String(data.reason ?? data.message ?? 'owner blocked'), data }
      }
      return { status: 'ok', data }
    },

    async previewCleanup(taskId, policyInput) {
      if (!MAINT_CLEANUP_IDS.includes(taskId)) throw maintError('仅清理类任务支持预览（queue_cleanup/inactive_accounts/questionnaire_cleanup）', 400, 'maint_not_cleanup')
      const policy = normalizeRetentionPolicy(policyInput)
      const outcome = await service.invokeOwner(taskId, 'preview', { policy })
      const previewedAt = now()
      if (outcome.status !== 'ok') {
        return { taskId, status: outcome.status === 'blocked' ? 'blocked' : 'failed', reason: outcome.reason, counts: null, policy, previewToken: null, previewedAt }
      }
      const data = outcome.data
      const counts = normalizePreviewCounts(data)
      const token = randomUUID()
      const targets = Array.isArray(data?.items) ? data.items.map((item) => item?.id).filter((id) => typeof id === 'string' && id !== '') : []
      previews.set(token, { taskId, policy, counts, ownerRef: data?.previewRef ?? null, targets, createdAt: previewedAt })
      return { taskId, status: 'ready', counts, policy, previewToken: token, previewedAt, ownerRef: data?.previewRef ?? null }
    },

    async cleanByPreview(taskId, previewToken) {
      if (!MAINT_CLEANUP_IDS.includes(taskId)) throw maintError('仅清理类任务支持精确清理', 400, 'maint_not_cleanup')
      const record = typeof previewToken === 'string' ? previews.get(previewToken) : undefined
      if (!record || record.taskId !== taskId) {
        throw maintError('清理前必须先预览（预览凭证不跨进程保存，重启后必须重新预览）', 409, 'preview_required')
      }
      previews.delete(previewToken)
      return runTracked(taskId, 'cleanup', async () => {
        const outcome = await service.invokeOwner(taskId, 'clean', {
          policy: record.policy, previewCounts: record.counts, targets: record.targets, ownerRef: record.ownerRef,
        })
        if (outcome.status !== 'ok') return { status: outcome.status, reason: outcome.reason }
        const cleaned = normalizeCleanCounts(outcome.data, record.counts)
        const protectedRows = Number(outcome.data?.protectedRows ?? cleaned.protected ?? 0)
        return {
          status: 'ok',
          summary: { taskId, cleaned: { removable: cleaned.removable, protected: cleaned.protected, protectedRows: Number.isFinite(protectedRows) ? protectedRows : 0 }, policy: record.policy },
        }
      })
    },

    async activeTimers() { return [...timers.keys()] },
    async diagnostics() {
      return { timers: [...timers.keys()], running: [...running], pendingPreviews: previews.size, disposed, handlers: [...handlers.keys()] }
    },

    dispose() {
      if (disposed) return
      disposed = true
      for (const taskId of [...timers.keys()]) disarmTimer(taskId)
      previews.clear()
    },
  }
  return service
}
