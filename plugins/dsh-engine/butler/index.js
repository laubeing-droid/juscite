/**
 * Juscite butler — Host half (主动巡检、通知中心、维护任务框架、待办与滴答清单).
 * @module @juscite/dsh-butler
 */
import { mountTasksFace } from './tasks.js'
import { createTicktickSync } from './ticktick.js'
import { aggregateNotifications, createNotificationService, NOTIFICATION_KINDS, notificationToday } from './notifications.js'
import { MAINT_TASK_DEFS, createMaintenanceService, normalizeRetentionPolicy } from './maintenance.js'
import { buildRenewalBrief, validDateString } from './patrol-reports.js'
import {
  DOMAIN_DEF, LAW_STATUS_LABELS, RENEWAL_STATE_KEY, SETTINGS_DEFAULTS, SETTINGS_KEYS,
  buildPatrolReport, createOwnerCaller, emitRenewalNotifications, executePatrolRun,
  groupIntakeEvents, lawFindingOf, parseSettings, ruleCaseCalendarCoverage, ruleDeadline, ruleEvidence,
} from './lib/patrol-engine.js'
import { registerButlerTools, setupCoreRoutes, setupMaintenanceRoutes, setupRenewalAndPatrolRoutes } from './lib/routes.js'
import { PLUGIN_API_PREFIX, butlerError, dailyTimeReached, json, providerRead, resolveBaseUrl, todayIso } from './lib/shared.js'

export {
  SETTINGS_DEFAULTS, LAW_STATUS_LABELS,
  ruleDeadline, ruleEvidence, ruleCaseCalendarCoverage, lawFindingOf, groupIntakeEvents,
}
export const name = 'juscite-butler'
export const inject = ['tools', 'connection', 'storageDomain', 'keychain']

const TICK_MS = 60_000
const BOOT_GRACE_MS = 3_000
const SETTINGS_KEY = 'current'
const META_KEY = 'scheduler'
const OWNER_SOURCES = [
  { path: '/api/juscite-schedule-links/notification-sources', kinds: ['deadline', 'hearing'] },
  { path: '/api/juscite-cases/notification-sources', kinds: ['intake', 'lead', 'mail'] },
  { path: '/api/juscite-calc/notification-sources', kinds: ['advance'] },
]

function withSettingsDefaults(value) {
  return {
    ...SETTINGS_DEFAULTS, ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}),
    maintenanceRetention: {
      ...SETTINGS_DEFAULTS.maintenanceRetention,
      ...(value?.maintenanceRetention && typeof value.maintenanceRetention === 'object' ? value.maintenanceRetention : {}),
    },
  }
}

async function fetchOwnerNotifications(config, headers, sources, sourceStatus) {
  const results = await Promise.allSettled(OWNER_SOURCES.map((o) => providerRead(resolveBaseUrl(config), o.path, headers, PLUGIN_API_PREFIX)))
  for (let i = 0; i < OWNER_SOURCES.length; i++) {
    const result = results[i]
    const body = result.status === 'fulfilled' && result.value.status === 200 ? result.value.body : null
    for (const kind of OWNER_SOURCES[i].kinds) {
      if (body?.available?.[kind] === true && Array.isArray(body[kind])) {
        sources.available[kind] = true; sources[kind] = body[kind]
        const completeness = ['PARTIAL', 'COMPLETE'].includes(body.partial?.[kind]?.status) ? body.partial[kind].status : 'UNKNOWN'
        sourceStatus[kind] = { state: 'available', completeness }
        if (body.partial?.[kind]) {
          sourceStatus[kind].partial = {
            status: completeness, missing_due_on: body.partial[kind].missing_due_on,
            missing_paid_on: body.partial[kind].missing_paid_on, note: typeof body.partial[kind].note === 'string' ? body.partial[kind].note : '',
          }
        }
      } else {
        sources.available[kind] = false
        sourceStatus[kind] = {
          state: result.status === 'fulfilled' && [401, 403].includes(result.value.status) ? 'authorization_required'
            : result.status === 'fulfilled' && (result.value.status === 404 || body?.available?.[kind] === false) ? 'not_implemented' : 'unavailable',
        }
      }
    }
  }
}

async function refreshAllNotifications({ config, tasks, notifications, requestHeaders, frontierReminder }, request) {
  const sources = { available: { todo: true }, todo: tasks.db.prepare('SELECT id,title,due,case_id caseId,status FROM tasks').all() }
  const sourceStatus = Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, { state: k === 'todo' ? 'available' : 'unavailable' }]))
  const headers = requestHeaders(request)
  let intakeEventRows = null
  const eventsRead = await providerRead(resolveBaseUrl(config), '/api/juscite-cases/intake/events', headers, PLUGIN_API_PREFIX).catch(() => null)
  if (eventsRead?.status === 200 && eventsRead.body?.available === true && Array.isArray(eventsRead.body.events)) {
    try {
      intakeEventRows = groupIntakeEvents(eventsRead.body.events)
      sourceStatus.intake = { state: 'available', completeness: 'COMPLETE' }
    } catch (error) {
      sourceStatus.intake = { state: 'unavailable', note: `intake 事件面数据无效，已降级巡检源：${String(error?.message ?? error)}` }
    }
  }
  await fetchOwnerNotifications(config, headers, sources, sourceStatus)
  if (intakeEventRows !== null) {
    delete sources.intake
    sources.available.intake = false
    const aggregated = aggregateNotifications(sources, notificationToday())
    sources.available.intake = true
    notifications.refresh([...aggregated, ...intakeEventRows], sources.available)
  } else {
    notifications.refresh(aggregateNotifications(sources, notificationToday()), sources.available)
  }
  return { ...notifications.list(), available: sources.available, sourceStatus, ...(new URL(request.url).searchParams.has('caseId') ? { authorityReminder: await frontierReminder(request) } : {}) }
}

function registerMaintenanceHandlers(maint, { getSettings, runRenewalTask }) {
  for (const def of MAINT_TASK_DEFS) {
    if (def.taskId === 'renewal') { maint.registerMaintTask('renewal', { intervalMs: def.defaultIntervalMs, run: runRenewalTask }); continue }
    const action = def.kind === 'cleanup' ? 'preview' : 'scan'
    maint.registerMaintTask(def.taskId, {
      intervalMs: def.defaultIntervalMs,
      run: async () => {
        const payload = action === 'preview' ? { policy: normalizeRetentionPolicy((await getSettings()).maintenanceRetention) } : {}
        const outcome = await maint.invokeOwner(def.taskId, action, payload)
        if (outcome.status !== 'ok') return { status: outcome.status, reason: outcome.reason }
        const data = outcome.data
        if (data?.status === 'blocked') return { status: 'blocked', reason: String(data.reason ?? data.message ?? 'owner blocked') }
        if (data?.status === 'failed') return { status: 'failed', reason: String(data.reason ?? data.message ?? 'owner failed') }
        return {
          status: 'ok',
          summary: data?.summary ?? (data && typeof data === 'object' ? { ...(data.counts ? { counts: data.counts } : {}), ...(Array.isArray(data.items) ? { items: data.items.length } : {}) } : null),
        }
      },
    })
  }
}

function createSchedulerTick({ config, state, notifications, getSettings, getLastRunDate, runPatrol }) {
  return async () => {
    try {
      const read = await providerRead(resolveBaseUrl(config), '/api/juscite-docs/actions/tick', {}, PLUGIN_API_PREFIX, 'POST')
      if (read.status !== 200 || read.body?.ok !== true) throw Error('文书动作恢复不可用 HTTP ' + read.status)
      state.lastActionsResumeError = null
    } catch (error) { state.lastActionsResumeError = error.message }
    try {
      notifications.refreshTodos()
      const settings = await getSettings()
      if (settings.enabled !== true) return
      if (resolveBaseUrl(config) === '') { state.lastSchedulerError = '提供方地址未注入（启动序瞬态；下个 tick 重试）'; return }
      if ((await getLastRunDate()) === todayIso() || !dailyTimeReached(settings.dailyTime)) return
      const access = await providerRead(resolveBaseUrl(config), '/api/juscite-workspace/access/status', {}, PLUGIN_API_PREFIX)
      if (access.status !== 200 || access.body?.enabled !== false) { state.lastSchedulerError = '其他来源等待登录后的授权刷新；本插件待办已刷新'; return }
      await runPatrol('scheduled')
      state.lastSchedulerError = null
    } catch (err) { state.lastSchedulerError = String(err?.message ?? err) }
  }
}

function createLedgerHelpers(ctx, config, notifications, state) {
  const domainReady = ctx.storageDomain.open(DOMAIN_DEF).then(async (d) => {
    state.domain = d
    const legacy = [...d.table('notifications').entries()]
    for (const [, row] of legacy) notifications.recordPatrol(row)
    if (legacy.length) await d.table('notifications').deleteMany(legacy.map(([key]) => key))
  }).catch((err) => { state.openError = `storageDomain 打开或迁移失败：${err instanceof Error ? err.message : String(err)}` })
  const ready = async () => { await domainReady; if (state.openError !== null) throw butlerError(state.openError, 503); return state.domain }
  const getSettings = async () => {
    const domain = await ready(), stored = domain.table('settings').get(SETTINGS_KEY)
    if (stored !== undefined) return withSettingsDefaults(stored)
    const seed = { ...SETTINGS_DEFAULTS, maintenanceRetention: { ...SETTINGS_DEFAULTS.maintenanceRetention } }
    if (config && typeof config === 'object') for (const k of SETTINGS_KEYS) if (config[k] !== undefined) seed[k] = config[k]
    seed.maintenanceRetention = normalizeRetentionPolicy(seed.maintenanceRetention)
    parseSettings(seed)
    await domain.table('settings').put(SETTINGS_KEY, seed)
    return seed
  }
  return {
    ready, getSettings,
    saveSettings: async (settings) => (await ready()).table('settings').put(SETTINGS_KEY, settings),
    getLastRunDate: async () => (await ready()).table('meta').get(META_KEY)?.lastRunDate ?? null,
    setLastRunDate: async (today) => (await ready()).table('meta').put(META_KEY, { lastRunDate: today }),
    capTable: async (table, cap) => {
      const t = state.domain.table(table)
      if (t.size > cap) await t.deleteMany([...t.keys()].slice(0, t.size - cap))
    },
    outboxRows: () => (state.domain === null ? [] : notifications.patrolRows().sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))),
    counts: () => (state.domain === null ? { notifications: 0, runs: 0 } : { notifications: notifications.patrolRows().length, runs: state.domain.table('runs').size }),
  }
}

function buildButlerRuntimeDeps(ctx, config, { tasks, notifications, state, ledger, requestHeaders }) {
  const frontierReminder = async (request) => {
    const caseId = new URL(request.url).searchParams.get('caseId')
    if (!caseId) return { available: false }
    const read = await providerRead(resolveBaseUrl(config), '/api/juscite-legal/authorities?caseId=' + encodeURIComponent(caseId), requestHeaders(request), PLUGIN_API_PREFIX).catch(() => null)
    if (read?.status !== 200 || read.body?.ok !== true) return { available: false }
    const { queued, failed, running } = read.body
    return { available: true, queued, failed, running, due: queued + failed > 0, title: '权威前沿任务', action: { page: 'legal-authorities', caseId } }
  }
  const caseReadable = (request, caseId) => providerRead(resolveBaseUrl(config), `/cases?id=${encodeURIComponent(caseId)}`, requestHeaders(request)).then((r) => r.status === 200, () => false)
  const buildPatrolReportFor = (request, caseId) => buildPatrolReport({ ready: ledger.ready, getSettings: ledger.getSettings, caseReadable, config, requestHeaders }, request, caseId)
  const renewalBriefNow = async (todayOverride = null) => {
    const nowDate = new Date(), today = todayOverride || todayIso(nowDate)
    if (!validDateString(today)) throw butlerError('today 须为有效 YYYY-MM-DD')
    try {
      const domain = await ledger.ready()
      const rows = [...domain.table('renewal_ledger').entries()].map(([id, value]) => ({ ...value, id: value?.id ?? id }))
      const rs = domain.table('renewal_state').get(RENEWAL_STATE_KEY) ?? { lastSyncAt: null, lastWeekKey: null }
      return buildRenewalBrief(rows, { today, lastSyncAt: rs.lastSyncAt ?? null, nowMs: nowDate.getTime(), staleDays: 30 })
    } catch (error) { return buildRenewalBrief([], { today, readError: error, nowMs: nowDate.getTime() }) }
  }
  const emitRenewal = (brief, today) => emitRenewalNotifications({ notifications, ready: ledger.ready }, brief, today)
  const recordMail = async (req) => {
    const input = await req.json()
    if (typeof input?.sourceId !== 'string' || !input.sourceId) throw butlerError('请提供已登记邮件的来源标识')
    const res = await providerRead(resolveBaseUrl(config), '/api/juscite-cases/notification-sources', requestHeaders(req), PLUGIN_API_PREFIX)
    if (res.status !== 200 || res.body?.available?.mail !== true || !Array.isArray(res.body.mail)) throw butlerError('邮件来源尚未提供可核实身份', 503)
    const row = res.body.mail.find((item) => item.id === input.sourceId)
    if (!row) throw butlerError('未找到已登记邮件，未写入通知', 404)
    return notifications.recordMail(aggregateNotifications({ available: { mail: true }, mail: [row] }, notificationToday())[0])
  }
  const runPatrol = (trigger, request) => executePatrolRun({ ...ledger, config, notifications, requestHeaders, buildPatrolReportFor }, trigger, request)
  return { frontierReminder, caseReadable, buildPatrolReportFor, renewalBriefNow, emitRenewal, recordMail, runPatrol, refreshNotifications: (req) => refreshAllNotifications({ config, tasks, notifications, requestHeaders, frontierReminder }, req) }
}

export function apply(ctx, config) {
  const tasks = mountTasksFace(ctx, config)
  const notifications = createNotificationService(tasks.db, { identity: typeof config?.identity === 'string' && config.identity.trim() !== '' ? config.identity.trim() : 'local' })
  const requestHeaders = (request) => { if (request) return request.headers; try { return ctx.connection.requestHeaders?.() || {} } catch { return {} } }
  const state = { domain: null, openError: null, lastSchedulerError: null, lastActionsResumeError: null, timer: null }
  const ledger = createLedgerHelpers(ctx, config, notifications, state)
  const core = buildButlerRuntimeDeps(ctx, config, { tasks, notifications, state, ledger, requestHeaders })
  const maint = createMaintenanceService({ getDomain: ledger.ready, callOwner: createOwnerCaller(config), now: () => Date.now() })
  registerMaintenanceHandlers(maint, {
    getSettings: ledger.getSettings,
    runRenewalTask: async () => {
      const brief = await core.renewalBriefNow()
      if (brief.status !== 'ok') return { status: brief.status === 'unauthorized' ? 'blocked' : 'failed', reason: brief.error || brief.status, summary: brief }
      return { status: 'ok', summary: { ...brief, emitted: (await core.emitRenewal(brief, brief.today)).length } }
    },
  })
  let maintReadyPromise = null
  const ensureMaint = () => (maintReadyPromise ??= (async () => { await ledger.ready(); await maint.init(); return maint })().catch((e) => { state.maintenanceError = `维护任务初始化失败：${e instanceof Error ? e.message : String(e)}`; throw e }))
  const tick = createSchedulerTick({ config, state, notifications, getSettings: ledger.getSettings, getLastRunDate: ledger.getLastRunDate, runPatrol: core.runPatrol })
  state.timer = setInterval(() => { void tick() }, TICK_MS); state.timer.unref?.()
  const bootTimer = setTimeout(() => { void tick() }, BOOT_GRACE_MS); bootTimer.unref?.()
  const ticktick = createTicktickSync(ctx, { tasks, keychain: ctx.keychain })
  ctx.effect(() => () => { clearInterval(state.timer); clearTimeout(bootTimer); try { maint.dispose() } catch {} void ticktick.close(); return state.domain?.close() })
  void ensureMaint().catch(() => {})
  const deps = {
    tasks, tick: ticktick, ...ledger, ...core, notifications, ensureMaint, providerBase: () => resolveBaseUrl(config),
    lastRunDate: () => (state.domain === null ? null : ledger.getLastRunDate().catch(() => null)),
    lastSchedulerError: () => state.lastSchedulerError, lastActionsResumeError: () => state.lastActionsResumeError,
  }
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-butler${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return await handler(request) } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.message : String(error), ...(error?.code ? { code: error.code } : {}) }, Number(error?.butlerStatus || error?.status) || 400)
      }
    },
  }), `juscite-butler: /api/juscite-butler${path}`)
  setupCoreRoutes(apiRoute, deps)
  apiRoute('/authority-reminder', ['GET'], async (request) => json(await core.frontierReminder(request)))
  setupMaintenanceRoutes(apiRoute, deps)
  setupRenewalAndPatrolRoutes(apiRoute, deps)
  registerButlerTools(ctx, deps)
}
