/** HTTP route and model tool registrations for @juscite/dsh-butler. */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { MAINT_CLEANUP_IDS, MAINT_TASK_IDS } from '../maintenance.js'
import { NOTIFICATION_KINDS } from '../notifications.js'
import { validDateString } from '../patrol-reports.js'
import { RENEWAL_STATE_KEY, SETTINGS_KEYS, parseSettings } from './patrol-engine.js'
import { PLUGIN_API_PREFIX, PRIORITIES, PROVIDER_BASE, butlerError, json, providerRead, readJsonBody, validDailyTime } from './shared.js'

export function setupCoreRoutes(apiRoute, deps) {
  const principal = async (request, personal) => {
    const { status, body } = await providerRead(deps.providerBase(), '/api/juscite-workspace/access/status', request.headers, PLUGIN_API_PREFIX)
    if (status !== 200 || !body?.authenticated || !body.principalId) throw butlerError('请先登录账户与安全', 401)
    if (personal && !body.localOwner) throw butlerError('仅本机账户可连接个人清单', 403)
    return body.principalId
  }
  apiRoute('/tasks/events', ['GET'], async (request) => {
    const params = new URL(request.url).searchParams
    if ([...params.keys()].some((k) => !['caseId', 'since'].includes(k)) || params.getAll('caseId').length !== 1 || params.getAll('since').length > 1) {
      throw butlerError('请指定唯一案件和游标', 400)
    }
    await principal(request, false)
    const caseId = params.get('caseId')
    await deps.tasks.svc.authorizeEvents(caseId, request)
    return json({ ok: true, ...deps.tasks.svc.listEvents(caseId, params.get('since') ?? '0') })
  })
  for (const action of ['connect', 'lists', 'sync', 'status', 'disconnect']) {
    const get = ['status', 'lists'].includes(action)
    apiRoute('/ticktick/' + action, [get ? 'GET' : 'POST'], async (request) => {
      const query = new URL(request.url).searchParams
      if ([...query.keys()].some((k) => action !== 'lists' || k !== 'account')) throw butlerError('连接参数请通过表单提交', 400)
      try {
        const input = get ? { account: query.get('account') } : await request.json()
        return json({ ok: true, ...(await deps.tick.dispatch(action, input, () => principal(request, true))) })
      } catch (error) {
        const code = /^tick_[a-z_0-9]+$/.test(error.code) ? error.code : 'tick_unavailable'
        return json({ ok: false, code, error: code }, Number(error.butlerStatus || error.status) || 503)
      }
    })
  }
  apiRoute('/state', ['GET', 'HEAD'], async () => {
    const settings = await deps.getSettings()
    return json({
      ok: true,
      scheduler: { dailyTime: settings.dailyTime, enabled: settings.enabled, deadlineWindowDays: settings.deadlineWindowDays, lastRunDate: await deps.lastRunDate(), lastSchedulerError: deps.lastSchedulerError(), lastActionsResumeError: deps.lastActionsResumeError?.() ?? null },
      evidenceStageExclude: settings.evidenceStageExclude, lawWatch: settings.lawWatch, counts: deps.counts(),
      provider: { base: deps.providerBase() === '' ? 'missing' : 'configured', source: PROVIDER_BASE },
    })
  })
  apiRoute('/patrol', ['POST'], async (request) => {
    const result = await deps.runPatrol('manual', request)
    return json({ ok: true, report: result.report, notifications: result.notifications })
  })
  setupNotificationAndSettingsRoutes(apiRoute, deps)
}

function setupNotificationAndSettingsRoutes(apiRoute, deps) {
  apiRoute('/notifications', ['GET', 'HEAD'], async (request) => {
    const query = new URL(request.url).searchParams
    if (query.get('kind') && !NOTIFICATION_KINDS.includes(query.get('kind'))) throw butlerError('通知分类无效')
    if (!query.has('limit')) {
      deps.notifications.refreshTodos()
      return json(deps.notifications.list({ kind: query.get('kind') || undefined, unread: query.get('unread') === '1', page: query.get('page') ?? 1, pageSize: query.get('pageSize') ?? 20 }))
    }
    const limitRaw = query.get('limit')
    let limit = 50
    if (limitRaw !== null && limitRaw.trim() !== '') {
      const n = Number(limitRaw)
      if (!Number.isFinite(n) || n < 1) throw butlerError('limit 必须是正整数')
      limit = Math.min(Math.floor(n), 500)
    }
    const rows = deps.outboxRows()
    return json({ ok: true, notifications: rows.slice(0, limit), count: Math.min(rows.length, limit), total: rows.length })
  })
  apiRoute('/notifications/read', ['POST'], async (request) => json(deps.notifications.markRead(await request.json())))
  apiRoute('/notifications/refresh', ['POST'], async (request) => json(await deps.refreshNotifications(request)))
  apiRoute('/notifications/mail', ['POST'], async (request) => json(await deps.recordMail(request)))
  apiRoute('/notifications/catalog', ['GET', 'HEAD'], async () => json(deps.notifications.catalog()))
  apiRoute('/notifications/prefs', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readJsonBody(request)
      const list = Array.isArray(body?.prefs) ? body.prefs : Array.isArray(body) ? body : [body]
      if (list.length === 0) throw butlerError('请提供偏好设置')
      const applied = list.map((item) => deps.notifications.setPref(item))
      return json({ ok: true, applied, prefs: deps.notifications.getPrefs().prefs })
    }
    const kind = new URL(request.url).searchParams.get('kind') || undefined
    return json(deps.notifications.getPrefs(kind ? { kind } : {}))
  })
  apiRoute('/settings', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const patch = await readJsonBody(request, 'settings POST body 必须是 JSON')
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) throw butlerError('settings POST body 必须是对象')
      const unknown = Object.keys(patch).filter((k) => !SETTINGS_KEYS.has(k))
      if (unknown.length > 0) throw butlerError(`settings 字段不闭（允许 ${[...SETTINGS_KEYS].join('/')}）：${unknown.join(',')}`)
      const merged = { ...(await deps.getSettings()) }
      if (patch.dailyTime !== undefined && !validDailyTime(patch.dailyTime)) throw butlerError(`dailyTime 非法：${String(patch.dailyTime)}（应为 HH:MM）`)
      for (const k of SETTINGS_KEYS) if (patch[k] !== undefined) merged[k] = patch[k]
      parseSettings(merged)
      await deps.saveSettings(merged)
    }
    return json({ ok: true, settings: await deps.getSettings() })
  })
}

export function setupMaintenanceRoutes(apiRoute, deps) {
  apiRoute('/maint/tasks', ['GET', 'HEAD', 'POST'], async (request) => {
    const service = await deps.ensureMaint()
    if (request.method === 'GET' || request.method === 'HEAD') return json({ ok: true, tasks: await service.listTasks(), policy: (await deps.getSettings()).maintenanceRetention })
    const body = await readJsonBody(request)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw butlerError('维护任务请求必须是对象')
    const taskId = typeof body.taskId === 'string' ? body.taskId.trim() : ''
    if (!MAINT_TASK_IDS.includes(taskId)) throw butlerError(`维护任务未知：${taskId || '(空)'}`)
    const patch = {}
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') throw butlerError('enabled 须为布尔值')
      patch.enabled = body.enabled
    }
    if (body.intervalMs !== undefined) {
      if (!Number.isInteger(body.intervalMs) || body.intervalMs < 10 || body.intervalMs > 604_800_000) throw butlerError('intervalMs 须为整数 [10, 604800000]')
      patch.intervalMs = body.intervalMs
    }
    if (Object.keys(patch).length === 0 && body.runNow !== true) throw butlerError('请提供 enabled/intervalMs/runNow')
    const task = Object.keys(patch).length > 0 ? await service.setTask(taskId, patch) : null
    const run = body.runNow === true ? await service.runOnce(taskId, 'manual') : null
    return json({ ok: true, ...(task ? { task } : {}), ...(run ? { run } : {}), tasks: await service.listTasks() })
  })
  apiRoute('/maint/preview-cleanup', ['POST'], async (request) => {
    const service = await deps.ensureMaint(), body = await readJsonBody(request)
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    if (!MAINT_CLEANUP_IDS.includes(taskId)) throw butlerError('仅清理类任务支持预览（queue_cleanup/inactive_accounts/questionnaire_cleanup）')
    const policy = body?.policy && typeof body.policy === 'object' ? body.policy : (await deps.getSettings()).maintenanceRetention
    return json({ ok: true, preview: await service.previewCleanup(taskId, policy) })
  })
  apiRoute('/maint/clean', ['POST'], async (request) => {
    const service = await deps.ensureMaint(), body = await readJsonBody(request)
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    const previewToken = typeof body?.previewToken === 'string' ? body.previewToken : ''
    if (taskId === '' || previewToken === '') throw butlerError('请提供 taskId 与 previewToken', 400)
    return json({ ok: true, result: await service.cleanByPreview(taskId, previewToken) })
  })
}

async function handleRenewalLedgerPost(deps, domain, request) {
  const body = await readJsonBody(request)
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw butlerError('续期台账行必须是对象')
  if (body.confirmed !== true) throw butlerError('续期台账需人工确认（confirmed:true）')
  if (typeof body.contract !== 'string' || body.contract.trim() === '') throw butlerError('合同名称不能为空')
  if (typeof body.anchor !== 'string' || body.anchor.trim() === '') throw butlerError('签署原文锚点不能为空')
  if (!validDateString(body.cancelBy)) throw butlerError('cancelBy 须为有效 YYYY-MM-DD')
  if (body.kind !== undefined && !['contract', 'ip'].includes(body.kind)) throw butlerError('台账类别仅支持 contract/ip')
  if (body.graceUntil !== undefined && body.graceUntil !== null && !validDateString(body.graceUntil)) throw butlerError('graceUntil 须为有效 YYYY-MM-DD')
  let caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '', taskId = null
  if (body.taskId !== undefined && body.taskId !== null) {
    if (typeof body.taskId !== 'string' || body.taskId.trim() === '') throw butlerError('taskId 须为非空字符串')
    taskId = body.taskId.trim()
    const task = deps.tasks.svc.get(taskId)
    if (!task) throw butlerError('绑定待办不存在', 404)
    if (task.caseId && caseId && task.caseId !== caseId) throw butlerError('续期台账 caseId 与绑定待办不一致')
    if (caseId === '' && task.caseId) caseId = task.caseId
  }
  const id = typeof body.id === 'string' && body.id.trim() !== '' ? body.id.trim() : `renewal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const row = {
    id, taskId, caseId, contract: body.contract.trim(), anchor: body.anchor.trim(), cancelBy: body.cancelBy,
    owner: typeof body.owner === 'string' ? body.owner.trim() : '', kind: body.kind === 'ip' ? 'ip' : 'contract',
    ...(body.kind === 'ip' && typeof body.graceUntil === 'string' ? { graceUntil: body.graceUntil } : {}),
    confirmedBy: typeof body.confirmedBy === 'string' && body.confirmedBy.trim() !== '' ? body.confirmedBy.trim() : 'local-user',
    confirmedAt: Date.now(), revision: 1,
  }
  await domain.table('renewal_ledger').put(id, row)
  const prevState = domain.table('renewal_state').get(RENEWAL_STATE_KEY) ?? { lastSyncAt: null, lastWeekKey: null }
  await domain.table('renewal_state').put(RENEWAL_STATE_KEY, { ...prevState, lastSyncAt: Date.now() })
  return json({ ok: true, row })
}

async function readOptionalJsonField(request, field) {
  const text = await request.text().catch(() => '')
  if (text.trim() === '') return undefined
  let body
  try { body = JSON.parse(text) } catch { throw butlerError('请求体必须是 JSON') }
  return body && typeof body === 'object' ? body[field] : undefined
}

async function handleVdrSnapshotPost(deps, request) {
  const body = await readJsonBody(request)
  const caseId = typeof body?.caseId === 'string' ? body.caseId.trim() : ''
  const scanId = typeof body?.scanId === 'string' ? body.scanId.trim() : ''
  if (caseId === '') throw butlerError('请提供案卷 caseId')
  if (scanId === '') throw butlerError('请提供快照 scanId（水位标识）')
  if (typeof body?.complete !== 'boolean') throw butlerError('complete 须为布尔值（来源完整性）')
  if (!Array.isArray(body?.items)) throw butlerError('items 须为数组')
  const items = body.items.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw butlerError(`items[${i}] 应为对象`)
    if (typeof item.id !== 'string' || item.id.trim() === '') throw butlerError(`items[${i}] 缺 id`)
    if (item.category !== undefined && typeof item.category !== 'string') throw butlerError(`items[${i}].category 应为字符串`)
    if (item.priority !== undefined && !PRIORITIES.includes(item.priority)) throw butlerError(`items[${i}].priority 非法`)
    if (item.due !== undefined && item.due !== null && !validDateString(item.due)) throw butlerError(`items[${i}].due 应为有效 YYYY-MM-DD`)
    return { id: item.id.trim(), category: item.category ?? '未分类', priority: item.priority ?? 'normal', due: item.due ?? null }
  })
  if (!(await deps.caseReadable(request, caseId))) throw butlerError('无该案卷访问授权，未保存 VDR 快照', 403)
  const snapshot = { caseId, scanId, complete: body.complete, items, importedAt: Date.now() }
  await (await deps.ready()).table('vdr_snapshots').put('vdr:' + caseId, snapshot)
  return json({ ok: true, snapshot: { caseId, scanId, complete: snapshot.complete, count: items.length } })
}

export function setupRenewalAndPatrolRoutes(apiRoute, deps) {
  apiRoute('/renewal/brief', ['GET', 'HEAD', 'POST'], async (request) => {
    let todayOverride = new URL(request.url).searchParams.get('today') || null
    if (request.method === 'POST') {
      const fromBody = await readOptionalJsonField(request, 'today')
      if (fromBody !== undefined) todayOverride = String(fromBody)
    }
    const brief = await deps.renewalBriefNow(todayOverride)
    const emitted = request.method === 'POST' && brief.status === 'ok' ? (await deps.emitRenewal(brief, brief.today)).length : 0
    return json({ ok: brief.status === 'ok', brief, ...(request.method === 'POST' ? { emitted } : {}) })
  })
  apiRoute('/renewal/ledger', ['GET', 'HEAD', 'POST'], async (request) => {
    const domain = await deps.ready()
    if (request.method === 'GET' || request.method === 'HEAD') {
      return json({ ok: true, rows: [...domain.table('renewal_ledger').entries()].map(([key, value]) => ({ ...value, id: value?.id ?? key })) })
    }
    return handleRenewalLedgerPost(deps, domain, request)
  })
  apiRoute('/patrol/report', ['GET', 'HEAD', 'POST'], async (request) => {
    let caseId = new URL(request.url).searchParams.get('caseId') || ''
    if (request.method === 'POST') {
      const fromBody = await readOptionalJsonField(request, 'caseId')
      if (typeof fromBody === 'string') caseId = fromBody
    }
    if (caseId.trim() === '') throw butlerError('请选择案卷（caseId）')
    return json(await deps.buildPatrolReportFor(request, caseId.trim()))
  })
  apiRoute('/patrol/vdr-snapshot', ['POST'], (request) => handleVdrSnapshotPost(deps, request))
  apiRoute('/patrol/exception-tag', ['POST'], async (request) => {
    const body = await readJsonBody(request)
    if (body?.confirmed !== true) throw butlerError('专项标签需人工确认（confirmed:true）')
    const label = typeof body?.label === 'string' ? body.label.trim() : ''
    if (label === '') throw butlerError('标签名称不能为空')
    let taskId = null
    if (body.taskId !== undefined && body.taskId !== null) {
      if (typeof body.taskId !== 'string' || body.taskId.trim() === '') throw butlerError('taskId 须为非空字符串')
      taskId = body.taskId.trim()
      if (!deps.tasks.svc.get(taskId)) throw butlerError('绑定待办不存在', 404)
    }
    const id = `tag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const tag = { id, taskId, label, exception: body.exception !== false, confirmedBy: typeof body.confirmedBy === 'string' && body.confirmedBy.trim() !== '' ? body.confirmedBy.trim() : 'local-user', confirmedAt: Date.now() }
    await (await deps.ready()).table('review_tags').put(id, tag)
    return json({ ok: true, tag })
  })
}

export function registerButlerTools(ctx, deps) {
  ctx.tools.register(defineTool({
    name: 'butler_patrol_now',
    description:
      '管家立即巡检（手动「立即巡检」）：当场跑三条只读巡检规则——期限临近（日程事件×临期窗口）、证据缺口（案件×准入材料清单申报）、法条变更（关注清单×法规库效力面）——并把通知落到通知面（同日同发现幂等去重）。只读零动作：巡检全程对业务数据零写、不过审批闸；某规则读面失败时该规则具名标注为巡检失败（fail-closed），其余规则继续。用户问「现在巡一遍/有什么临期事项/帮我检查一遍」或要求立即出巡检报告时使用。',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          report: { type: 'object', required: true, additionalProperties: true, description: '巡检报告 {runId,trigger,today,rules,ok}。' },
          notifications: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '本次新落通知（已按同日同发现去重）。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `巡检完成（${value.report.today}）：`
          + Object.entries(value.report.rules).map(([rule, r]) => `${rule}=${r.error !== undefined ? `失败（${r.error}）` : `扫 ${r.scanned ?? r.watched ?? 0} 通知 ${r.fired}`}`).join('；')
          + `；新通知 ${value.notifications.length} 条`
          + (value.notifications.length > 0 ? `\n${value.notifications.map((n) => `- ${n.title}：${n.body}`).join('\n')}` : ''),
      }],
    },
    execute: () => deps.runPatrol('manual'),
    presentCall: () => ({ card: 'generic', title: '管家立即巡检', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'butler_notifications',
    policy: 'auto',
    description: '管家通知面读出：返回管家巡检通知（期限提醒/期限过期/证据缺口/法条效力关注/巡检失败标注），新→旧排列。应用内通知读面；桌面通道由壳按既有通知链消费（title/body 为主键）。用户问「有什么通知/巡检发现了什么」时使用。',
    parameters: { limit: { type: 'integer', description: '最多返回条数（1..500，缺省 50）。' } },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          notifications: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '通知行（kind/title/body/ref/channels/createdAt）。' },
          count: { type: 'integer', required: true, description: '返回条数。' },
          total: { type: 'integer', required: true, description: 'outbox 总数。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0 ? '通知面为空（尚未巡检或无发现）。' : `通知 ${value.count}/${value.total}：\n${value.notifications.map((n) => `- [${n.kind}] ${n.title}：${n.body}`).join('\n')}`,
      }],
    },
    execute(args) {
      const raw = Number(args?.limit)
      const limit = Number.isFinite(raw) && raw >= 1 ? Math.min(Math.floor(raw), 500) : 50
      const rows = deps.outboxRows()
      return Promise.resolve({ notifications: rows.slice(0, limit), count: Math.min(rows.length, limit), total: rows.length })
    },
    presentCall: () => ({ card: 'generic', title: '管家通知面', kind: 'read' }),
  }))
}
