/**
 * Juscite butler — 维护任务框架（A0548）。
 * @module maintenance
 */
import { randomUUID } from 'node:crypto'

export const MAINT_TASK_IDS = Object.freeze([
  'mail', 'directory', 'backup', 'queue_cleanup', 'inactive_accounts', 'questionnaire_cleanup', 'renewal',
])
export const MAINT_CLEANUP_IDS = Object.freeze(['queue_cleanup', 'inactive_accounts', 'questionnaire_cleanup'])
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

const MAX_INTERVAL_MS = 604_800_000
const BLOCKED_HTTP = [401, 403, 404, 503]
const BLOCKED_CODES = ['blocked', 'owner_unavailable', 'unauthorized', 'forbidden', 'permission_denied', 'not_implemented', 'identity_unavailable']

function maintError(message, status = 400, code = 'maint_invalid') {
  return Object.assign(new Error(message), { status, code })
}

export function maintTaskDef(taskId) {
  const def = MAINT_TASK_DEFS.find((row) => row.taskId === taskId)
  if (!def) throw maintError(`未知维护任务：${String(taskId)}`, 400, 'maint_task_unknown')
  return def
}

export function parseMaintTask(row) {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new Error('maint_tasks row must be an object')
  if (!MAINT_TASK_IDS.includes(row.task_id)) throw new Error(`maint_tasks.task_id 无效：${String(row.task_id)}`)
  if (typeof row.enabled !== 'boolean') throw new Error('maint_tasks.enabled 应为 boolean')
  if (!Number.isInteger(row.interval_ms) || row.interval_ms < 10 || row.interval_ms > MAX_INTERVAL_MS) {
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
    if (!Array.isArray(input.protectedRoles) || input.protectedRoles.some((r) => typeof r !== 'string')) throw maintError('保留策略 protectedRoles 应为字符串数组')
    base.protectedRoles = [...input.protectedRoles]
  }
  if (input.protectSharedMaterials !== undefined) {
    if (typeof input.protectSharedMaterials !== 'boolean') throw maintError('保留策略 protectSharedMaterials 应为布尔值')
    base.protectSharedMaterials = input.protectSharedMaterials
  }
  return base
}

export function classifyOwnerOutcome(value) {
  const status = Number(value?.status || value?.httpStatus || 0)
  const code = String(value?.code || '')
  if (value?.status === 'blocked' || BLOCKED_HTTP.includes(status) || BLOCKED_CODES.includes(code)) return 'blocked'
  return 'failed'
}

function normalizePreviewCounts(data) {
  if (data?.counts && typeof data.counts === 'object') {
    const c = data.counts
    const candidates = Number(c.candidates ?? c.total ?? 0)
    const protectedCount = Number(c.protected ?? 0)
    const removable = Number(c.removable ?? c.cleaned ?? Math.max(0, candidates - protectedCount))
    return {
      candidates: Number.isFinite(candidates) ? candidates : 0,
      removable: Number.isFinite(removable) ? removable : 0,
      protected: Number.isFinite(protectedCount) ? protectedCount : 0,
    }
  }
  if (Array.isArray(data?.items)) return { candidates: data.items.length, removable: data.items.length, protected: 0 }
  return { candidates: 0, removable: 0, protected: 0 }
}

function normalizeCleanCounts(data, previewCounts) {
  const cleaned = data?.cleaned && typeof data.cleaned === 'object' ? data.cleaned : data?.counts && typeof data.counts === 'object' ? data.counts : {}
  const removed = Number(cleaned.removable ?? cleaned.cleaned ?? cleaned.count ?? 0)
  const protectedCount = Number(cleaned.protected ?? previewCounts?.protected ?? 0)
  return { removable: Number.isFinite(removed) ? removed : 0, protected: Number.isFinite(protectedCount) ? protectedCount : 0 }
}

function interpretRunResult(result) {
  if (!result || typeof result !== 'object') return { status: 'ok', error: null, summary: null }
  if (result.status === 'blocked' || result.blocked === true) {
    return { status: 'blocked', error: typeof result.reason === 'string' && result.reason !== '' ? result.reason : 'owner blocked', summary: result.summary ?? null }
  }
  if (result.status === 'failed' || result.ok === false) {
    return { status: 'failed', error: typeof result.reason === 'string' && result.reason !== '' ? result.reason : String(result.error ?? '任务失败'), summary: result.summary ?? null }
  }
  return { status: result.status === 'stopped' ? 'stopped' : 'ok', error: null, summary: result.summary ?? null }
}

async function ensureTaskRow(state, taskId, fallbackInterval) {
  const rows = await state.table('maint_tasks')
  const existing = rows.get(taskId)
  if (existing !== undefined) return { ...existing }
  const intervalMs = Number.isInteger(fallbackInterval) && fallbackInterval >= 10 ? fallbackInterval : maintTaskDef(taskId).defaultIntervalMs
  const row = { task_id: taskId, enabled: false, interval_ms: intervalMs, last_started: null, last_finished: null, next_due: null, status: 'stopped', last_error: null }
  await rows.put(taskId, row)
  return { ...row }
}

async function saveTaskRow(state, row) {
  await (await state.table('maint_tasks')).put(row.task_id, row)
  return row
}

function armTaskTimer(state, taskId, intervalMs) {
  if (state.disposed || state.timers.has(taskId)) return
  const handle = state.setIntervalFn(() => { void state.runOnce(taskId, 'scheduled') }, Math.max(10, intervalMs))
  handle?.unref?.()
  state.timers.set(taskId, handle)
}

function disarmTaskTimer(state, taskId) {
  if (!state.timers.has(taskId)) return
  const handle = state.timers.get(taskId)
  state.timers.delete(taskId)
  try { state.clearIntervalFn(handle) } catch { /* already cleared */ }
}

async function recordRunHistory(state, runRow) {
  try {
    const runs = await state.table('maint_runs')
    await runs.put(runRow.runId, runRow)
    if (runs.size > 100) await runs.deleteMany([...runs.keys()].slice(0, runs.size - 100))
  } catch { /* run history is advisory */ }
}

async function runTrackedTask(state, taskId, trigger, invoke) {
  if (state.running.has(taskId)) return { taskId, trigger, status: 'busy', skipped: true }
  const def = maintTaskDef(taskId)
  let row = await ensureTaskRow(state, taskId, state.handlers.get(taskId)?.intervalMs ?? def.defaultIntervalMs)
  if (trigger !== 'manual' && trigger !== 'cleanup' && row.enabled !== true) return { taskId, trigger, status: 'stopped', skipped: true }
  state.running.add(taskId)
  const startedAt = state.now()
  state.sequence += 1
  const runId = `maint-${taskId}-${startedAt}-${state.sequence}`
  let outcome = { status: 'ok', error: null, summary: null }
  try {
    row = await saveTaskRow(state, { ...row, status: 'running', last_started: startedAt, last_error: null })
    outcome = interpretRunResult(await invoke({ taskId, trigger }))
  } catch (failure) {
    const blocked = classifyOwnerOutcome(failure) === 'blocked' && BLOCKED_HTTP.includes(Number(failure?.status))
    const msg = String(failure?.message ?? failure)
    outcome = { status: blocked ? 'blocked' : 'failed', error: !blocked && msg === '' ? '任务失败' : msg, summary: null }
  } finally {
    const finishedAt = state.now()
    const intervalMs = Number.isInteger(row.interval_ms) && row.interval_ms >= 10 ? row.interval_ms : def.defaultIntervalMs
    const nextDue = row.enabled === true ? finishedAt + intervalMs : null
    row = { ...row, status: outcome.status, last_finished: finishedAt, last_error: outcome.error, next_due: nextDue }
    try { await saveTaskRow(state, row) } catch { /* own ledger write failure doesn't cascade */ }
    await recordRunHistory(state, { runId, taskId, trigger, status: outcome.status, startedAt, finishedAt, summary: outcome.summary, error: outcome.error, ok: outcome.status === 'ok' })
    state.running.delete(taskId)
  }
  return { taskId, trigger, ...outcome, runId, startedAt, finishedAt: state.now() }
}

function projectTaskRow(state, taskId, row) {
  const def = maintTaskDef(taskId)
  return { ...row, label: def.label, kind: def.kind, running: state.running.has(taskId), timer: state.timers.has(taskId), has_handler: state.handlers.has(taskId) }
}

async function applyTaskPatch(state, taskId, patch = {}) {
  maintTaskDef(taskId)
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw maintError('任务参数必须是对象')
  for (const key of Object.keys(patch)) {
    if (!['enabled', 'intervalMs'].includes(key)) throw maintError(`任务参数不闭（允许 enabled/intervalMs）：${key}`)
  }
  const row = await ensureTaskRow(state, taskId, state.handlers.get(taskId)?.intervalMs ?? maintTaskDef(taskId).defaultIntervalMs)
  const intervalChanged = patch.intervalMs !== undefined && patch.intervalMs !== row.interval_ms
  if (patch.intervalMs !== undefined) {
    if (!Number.isInteger(patch.intervalMs) || patch.intervalMs < 10 || patch.intervalMs > MAX_INTERVAL_MS) throw maintError('intervalMs 应为整数 [10, 604800000]')
    row.interval_ms = patch.intervalMs
  }
  if (patch.enabled === true) {
    row.enabled = true
    if (intervalChanged || row.next_due === null) row.next_due = state.now() + row.interval_ms
    if (row.status === 'stopped' || row.status === 'idle') row.status = 'idle'
    await saveTaskRow(state, row)
    if (intervalChanged && state.timers.has(taskId)) disarmTaskTimer(state, taskId)
    armTaskTimer(state, taskId, row.interval_ms)
  } else if (patch.enabled === false) {
    row.enabled = false
    row.next_due = null
    if (!state.running.has(taskId)) row.status = 'stopped'
    await saveTaskRow(state, row)
    disarmTaskTimer(state, taskId)
  } else {
    await saveTaskRow(state, row)
    if (intervalChanged && state.timers.has(taskId)) { disarmTaskTimer(state, taskId); armTaskTimer(state, taskId, row.interval_ms) }
  }
  const current = (await state.table('maint_tasks')).get(taskId)
  return projectTaskRow(state, taskId, current === undefined ? row : { ...current })
}

async function invokeOwnerCall(callOwner, taskId, action, payload = {}) {
  if (typeof callOwner !== 'function') return { status: 'blocked', reason: '缺少授权 owner 接口' }
  let data
  try { data = await callOwner(taskId, action, payload) } catch (failure) {
    return { status: classifyOwnerOutcome(failure), reason: String(failure?.message ?? failure) }
  }
  if (data === null || data === undefined) return { status: 'blocked', reason: 'owner 无响应（权限或身份不明）' }
  if (data.ok === false) return { status: classifyOwnerOutcome(data), reason: String(data.reason ?? data.message ?? data.error ?? 'owner 拒绝'), data }
  if (data.status === 'blocked') return { status: 'blocked', reason: String(data.reason ?? data.message ?? 'owner blocked'), data }
  return { status: 'ok', data }
}

async function previewCleanupTask(state, taskId, policyInput) {
  if (!MAINT_CLEANUP_IDS.includes(taskId)) throw maintError('仅清理类任务支持预览（queue_cleanup/inactive_accounts/questionnaire_cleanup）', 400, 'maint_not_cleanup')
  const policy = normalizeRetentionPolicy(policyInput)
  const outcome = await invokeOwnerCall(state.callOwner, taskId, 'preview', { policy })
  const previewedAt = state.now()
  if (outcome.status !== 'ok') {
    return { taskId, status: outcome.status === 'blocked' ? 'blocked' : 'failed', reason: outcome.reason, counts: null, policy, previewToken: null, previewedAt }
  }
  const data = outcome.data
  const counts = normalizePreviewCounts(data)
  const token = randomUUID()
  const targets = Array.isArray(data?.items) ? data.items.map((item) => item?.id).filter((id) => typeof id === 'string' && id !== '') : []
  state.previews.set(token, { taskId, policy, counts, ownerRef: data?.previewRef ?? null, targets, createdAt: previewedAt })
  return { taskId, status: 'ready', counts, policy, previewToken: token, previewedAt, ownerRef: data?.previewRef ?? null }
}

async function executeCleanByPreview(state, taskId, previewToken) {
  if (!MAINT_CLEANUP_IDS.includes(taskId)) throw maintError('仅清理类任务支持精确清理', 400, 'maint_not_cleanup')
  const record = typeof previewToken === 'string' ? state.previews.get(previewToken) : undefined
  if (!record || record.taskId !== taskId) throw maintError('清理前必须先预览（预览凭证不跨进程保存，重启后必须重新预览）', 409, 'preview_required')
  state.previews.delete(previewToken)
  return runTrackedTask(state, taskId, 'cleanup', async () => {
    const outcome = await invokeOwnerCall(state.callOwner, taskId, 'clean', {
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
}

function initMaintenanceService(state) {
  if (state.initPromise) return state.initPromise
  state.initPromise = (async () => {
    if (state.disposed) return
    for (const [taskId, handler] of state.handlers) {
      const row = await ensureTaskRow(state, taskId, handler.intervalMs)
      if (row.enabled !== true) continue
      if (state.autoCatchUp && row.next_due !== null && row.next_due <= state.now()) {
        Promise.resolve().then(() => state.runOnce(taskId, 'catch-up')).catch(() => {})
      }
      armTaskTimer(state, taskId, row.interval_ms)
    }
  })()
  return state.initPromise
}

async function listMaintenanceTasks(state) {
  const rows = await state.table('maint_tasks')
  return MAINT_TASK_IDS.map((taskId) => {
    const def = maintTaskDef(taskId), stored = rows.get(taskId)
    const row = stored === undefined
      ? { task_id: taskId, enabled: false, interval_ms: def.defaultIntervalMs, last_started: null, last_finished: null, next_due: null, status: 'idle', last_error: null }
      : { ...stored }
    return projectTaskRow(state, taskId, row)
  })
}

export function createMaintenanceService({
  getDomain, callOwner, now = () => Date.now(), setIntervalFn = setInterval, clearIntervalFn = clearInterval, autoCatchUp = true,
} = {}) {
  if (typeof getDomain !== 'function') throw maintError('maintenance needs getDomain')
  const state = {
    table: async (name) => (await getDomain()).table(name),
    callOwner, now, setIntervalFn, clearIntervalFn, autoCatchUp,
    handlers: new Map(), timers: new Map(), running: new Set(), previews: new Map(),
    disposed: false, initPromise: null, sequence: 0,
    runOnce: async (taskId, trigger = 'manual') => {
      const handler = state.handlers.get(taskId)
      if (!handler) throw maintError(`维护任务未注册：${String(taskId)}`, 404, 'maint_task_unregistered')
      return runTrackedTask(state, taskId, trigger, (ctx) => handler.run(ctx))
    },
  }
  return {
    registerMaintTask(taskId, { intervalMs, run } = {}) {
      const def = maintTaskDef(taskId)
      if (typeof run !== 'function') throw maintError(`维护任务 ${taskId} 缺少 run 处理器`)
      const resolved = Number.isInteger(intervalMs) && intervalMs >= 10 && intervalMs <= MAX_INTERVAL_MS ? intervalMs : def.defaultIntervalMs
      state.handlers.set(taskId, { intervalMs: resolved, run })
    },
    init: () => initMaintenanceService(state),
    runOnce: (taskId, trigger = 'manual') => state.runOnce(taskId, trigger),
    listTasks: () => listMaintenanceTasks(state),
    setTask: (taskId, patch) => applyTaskPatch(state, taskId, patch),
    invokeOwner: (taskId, action, payload) => invokeOwnerCall(state.callOwner, taskId, action, payload),
    previewCleanup: (taskId, policyInput) => previewCleanupTask(state, taskId, policyInput),
    cleanByPreview: (taskId, previewToken) => executeCleanByPreview(state, taskId, previewToken),
    activeTimers: async () => [...state.timers.keys()],
    diagnostics: async () => ({ timers: [...state.timers.keys()], running: [...state.running], pendingPreviews: state.previews.size, disposed: state.disposed, handlers: [...state.handlers.keys()] }),
    dispose() {
      if (state.disposed) return
      state.disposed = true
      for (const taskId of [...state.timers.keys()]) disarmTaskTimer(state, taskId)
      state.previews.clear()
    },
  }
}
