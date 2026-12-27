/** HTTP routes and project handoff for @juscite/dsh-butler tasks face. */
import { PLUGIN_API_PREFIX, PRIORITIES, PROVIDER_BASE, json, safeProviderRead, validDateString } from './shared.js'

const HANDOFF_FIELDS = ['assignee', 'cc', 'condition', 'blocker', 'next', 'contact', 'confirmVia', 'controls', 'docId', 'basis']

async function readTaskOrigin(TasksApiError, config, origin, caseId, request) {
  if (!origin || typeof origin.id !== 'string' || !origin.id.trim()) throw new TasksApiError('validation_error', '派生待办需要稳定来源标识')
  const remedy = origin.kind === 'compliance-remedy' && origin.action === 'execute'
  const obligation = origin.kind === 'contract-obligation' && origin.action === 'execute'
  const docInsight = origin.kind === 'doc-insight' && origin.action === 'confirm'
  if (!(origin.kind === 'lead-action' && origin.action === 'retainer') && !(origin.kind === 'case-node' && origin.action === 'execute') && !obligation && !remedy && !docInsight) {
    throw new TasksApiError('task_origin_action_unavailable', '来源尚无实际已接通的待办动作', 409)
  }
  if (origin.kind === 'case-node' && (typeof caseId !== 'string' || !caseId.trim())) throw new TasksApiError('validation_error', '程序节点派生待办必须指定所属案件')
  let path
  if (remedy) {
    if (!caseId) throw new TasksApiError('validation_error', '整改待办需要关联案件')
    path = `${PLUGIN_API_PREFIX}/api/juscite-workspace/compliance/task-source?` + new URLSearchParams({ id: origin.id, caseId })
  } else if (obligation) {
    const anchor = /^(dctr_[\da-f-]+):(\d+):(\d+)$/.exec(origin.id)
    if (!anchor || typeof caseId !== 'string' || !caseId.trim()) throw new TasksApiError('validation_error', '派生义务待办需要同案合同、表版本及义务行')
    path = `${PLUGIN_API_PREFIX}/api/juscite-cases/contracts/obligations/task-source?` + new URLSearchParams({ contractId: anchor[1], revision: anchor[2], index: anchor[3] })
  } else if (docInsight) {
    path = `${PLUGIN_API_PREFIX}/api/juscite-docs/insights/item?` + new URLSearchParams({ id: origin.id })
  } else {
    path = origin.kind === 'lead-action'
      ? `${PLUGIN_API_PREFIX}/api/juscite-cases/leads/item?id=${encodeURIComponent(origin.id)}`
      : `${PLUGIN_API_PREFIX}/api/juscite-cases/workbench/case?id=${encodeURIComponent(caseId)}`
  }
  const source = await safeProviderRead(config, path, request)
  if (source.status === 401 || source.status === 403) throw new TasksApiError('access_login_required', '请先登录再核对来源', source.status)
  if (source.status === 404) throw new TasksApiError('not_found', '派生来源不存在', 404)
  if (remedy && source.status === 409) throw new TasksApiError('revision_conflict', '整改来源已变化', 409)
  if (obligation && source.status === 409) throw new TasksApiError('revision_conflict', '义务版本已经变化，请先复核原待办', 409)
  if (source.status !== 200 || source.body?.ok === false) throw new TasksApiError('capability_unavailable', '派生来源暂不可读取', 503)
  if (obligation || remedy) {
    const row = source.body.source
    if (row?.id !== origin.id || row.caseId !== caseId || typeof row.title !== 'string' || !row.title.trim()) throw new TasksApiError('validation_error', '已确认义务与关联案件不一致')
    return { caseId, title: row.title }
  }
  if (docInsight) {
    const item = source.body?.source
    if (item?.id !== origin.id) throw new TasksApiError('not_found', '洞察条目不存在', 404)
    if (item.analyzed !== 'yes') throw new TasksApiError('conflict', '快览未分析成功（缺模型/读取失败），未确认风险不生成任务', 409)
    if (item.confirmed !== false) throw new TasksApiError('conflict', '洞察条目已确认过，不重复派生待办', 409)
    return { caseId, title: `文档注意项核办：${item.summary || item.location || origin.id}` }
  }
  if (origin.kind === 'lead-action') {
    const lead = source.body?.lead
    if (lead?.id !== origin.id || lead.status !== 'converted' || typeof lead.case_id !== 'string' || !lead.case_id) throw new TasksApiError('conflict', '只有已真实建案的委托线索可以生成手续待办', 409)
    if (caseId && caseId !== lead.case_id) throw new TasksApiError('validation_error', '来源与关联案件不一致')
    return { caseId: lead.case_id, title: `委托手续核对：${lead.title}` }
  }
  const node = Array.isArray(source.body?.nodes) ? source.body.nodes.find((n) => n.id === origin.id && n.caseId === caseId) : undefined
  if (source.body?.case?.id !== caseId || !node) throw new TasksApiError('not_found', '该案件中不存在来源程序节点', 404)
  return { caseId, title: `完成节点：${node.name}`, node, case: source.body.case }
}

async function applyHandoffWrite({ TasksApiError, db, svc, input, request, action, projectId, caseId, source, row, authorize, readDoc, deny }) {
  const service = source.services.find((s) => s.id === input.serviceId && s.project_id === projectId)
  if (!service) deny('来源事项不存在', 404)
  if (action === 'revise' && (!row || JSON.parse(row.handoff).serviceId !== service.id || input.expected !== row.updated_at)) deny('任务已变更，请刷新', 409)
  const meta = { serviceId: service.id }
  for (const k of HANDOFF_FIELDS) {
    meta[k] = String(input[k] ?? '').trim()
    if (meta[k].length > 500) deny('交接信息过长')
  }
  const due = input.due || null
  if (due && (meta.condition || typeof due !== 'string' || !validDateString(due))) deny('条件期限不可换算为确定日期')
  if (meta.docId) {
    meta.revision = input.revision
    meta.docTitle = (await readDoc(meta)).title
    const fresh = await authorize()
    if (!fresh.services.some((s) => s.id === service.id && s.revision === service.revision)) deny('事项已变更，请刷新', 409)
  }
  request.signal.throwIfAborted()
  if (action === 'import') {
    svc.derive({ origin: { kind: 'nonlit-service', id: JSON.stringify([caseId, projectId, service.id]), action: 'follow' }, title: service.title, caseId, projectId, due, handoff: meta })
    return
  }
  const done = input.done === true
  if (done && !meta.basis && !meta.docId && input.confirmed !== true) deny('完成需要依据、成果或人工确认')
  if (row.status === 'cancelled') deny('已取消的任务请先恢复', 409)
  const changed = db.prepare('UPDATE tasks SET handoff=?,due=?,status=?,updated_at=? WHERE id=? AND updated_at=? AND status=?')
    .run(JSON.stringify(meta), due, done ? 'done' : row.status, Math.max(Date.now(), row.updated_at + 1), row.id, input.expected, row.status)
  if (!changed.changes) deny('任务已变更，请刷新', 409)
  svc.audit('task.project', row.id, { projectId, caseId, done })
}

async function handleProjectHandoff({ TasksApiError, db, svc, config }, input, request) {
  const { action, projectId, caseId } = input
  const deny = (message, status = 400) => { throw new TasksApiError('project_task', message, status) }
  if (![projectId, caseId].every((x) => typeof x === 'string' && x.trim()) || !['list', 'import', 'revise', 'open'].includes(action)) deny('请选择案件、项目与动作')
  const base = `${PLUGIN_API_PREFIX}/api/juscite-`
  const authorize = async () => {
    const access = await safeProviderRead(config, base + 'cases/access/check', request, { caseId, resourceId: caseId, resourceType: 'case', action: ['list', 'open'].includes(action) ? 'view' : 'edit' })
    if (access.status !== 200 || !access.body?.allowed || access.body.caseId !== caseId) deny('没有项目权限', 403)
    const owner = await safeProviderRead(config, base + 'cases/nonlit/item?id=' + encodeURIComponent(projectId), request)
    if (owner.status !== 200 || owner.body?.project?.id !== projectId || owner.body.project.case_id !== caseId) deny('项目与案件不匹配', 403)
    return owner.body
  }
  const readDoc = async ({ docId, revision }) => {
    if (!docId || !Number.isSafeInteger(revision) || revision < 1) deny('请指定成果文书与版本')
    const res = await safeProviderRead(config, base + 'docs/documents/get?' + new URLSearchParams({ caseId, id: docId, revision }), request)
    const doc = res.body?.document
    if (res.status !== 200 || doc?.id !== docId || doc.case_id !== caseId || doc.revision !== revision) deny('成果不可见或版本不匹配', 409)
    return { title: doc.title, content: doc.content, revision }
  }
  const source = await authorize()
  const current = () => db.prepare('SELECT * FROM tasks WHERE project_id=? AND case_id=? AND origin_kind=? ORDER BY created_at,id').all(projectId, caseId, 'nonlit-service')
  const row = current().find((r) => r.id === input.id)
  if (action === 'open') {
    if (!row) deny('未找到关联任务', 404)
    const doc = await readDoc(JSON.parse(row.handoff))
    await authorize()
    if (!current().some((r) => r.id === row.id && r.handoff === row.handoff)) deny('成果已变更，请刷新', 409)
    return { document: doc }
  }
  if (action === 'import' || action === 'revise') {
    await applyHandoffWrite({ TasksApiError, db, svc, input, request, action, projectId, caseId, source, row, authorize, readDoc, deny })
  }
  const tasks = current().map((r) => ({ ...JSON.parse(r.handoff), id: r.id, title: r.title, status: r.status, due: r.due, expected: r.updated_at }))
  const active = tasks.filter((t) => t.status !== 'cancelled')
  return { tasks, completed: active.filter((t) => t.status === 'done').length, total: active.length }
}

async function handleTasksPost({ TasksApiError, db, svc, config, readBody }, request) {
  const b = await readBody(request)
  if (b?.projectTask) return handleProjectHandoff({ TasksApiError, db, svc, config }, b.projectTask, request)
  if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) throw new TasksApiError('validation_error', 'task needs a non-empty string title', 400)
  if (b.due !== undefined && b.due !== null && typeof b.due !== 'string') throw new TasksApiError('validation_error', 'task due must be a string (ISO date)', 400)
  if (typeof b.due === 'string' && b.due.trim() && !validDateString(b.due.trim())) throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
  if (b.threadId !== undefined && typeof b.threadId !== 'string') throw new TasksApiError('validation_error', 'task threadId must be a string', 400)
  if (b.priority !== undefined && !PRIORITIES.includes(b.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
  const sourceChannel = typeof b.sourceChannel === 'string' ? b.sourceChannel.trim() : ''
  const pendingId = typeof b.pendingId === 'string' ? b.pendingId.trim() : ''
  if (Boolean(sourceChannel) !== Boolean(pendingId)) throw new TasksApiError('validation_error', '外部来源键需要 sourceChannel 与 pendingId 成对提供', 400)
  const caseId = typeof b.caseId === 'string' && b.caseId.trim() ? b.caseId.trim() : undefined
  await svc.requireCaseRef(caseId ?? null, request)
  const task = svc.create({
    title: b.title,
    ...(typeof b.due === 'string' && b.due.trim() ? { due: b.due.trim() } : {}),
    ...(typeof b.threadId === 'string' ? { threadId: b.threadId } : {}),
    ...(caseId ? { caseId } : {}),
    priority: b.priority ?? 'normal',
    ...(typeof b.source === 'string' && b.source.trim() ? { source: b.source.trim() } : {}),
    ...(sourceChannel && pendingId ? { sourceChannel, pendingId } : {}),
  })
  svc.audit('task.add', task.id, { title: task.title, caseId: task.caseId })
  await svc.syncTodos(task.caseId, request)
  return task
}

function registerPrimaryTaskRoutes(tasksRoute, helpers) {
  const { TasksApiError, svc, readBody, q, bodyId } = helpers
  tasksRoute('/tasks', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') return handleTasksPost(helpers, request)
    const caseId = q(request, 'caseId')
    if (caseId !== null && caseId.trim()) { const tasks = svc.listByCase(caseId.trim()); return { tasks, count: tasks.length } }
    const status = q(request, 'status') ?? undefined
    if (status && status !== 'queued' && status !== 'done') throw new TasksApiError('validation_error', "task status filter must be 'queued' | 'done'", 400)
    const tasks = svc.list({ ...(status ? { status } : {}), ...(q(request, 'limit') !== null ? { limit: Number(q(request, 'limit')) } : {}) })
    return { tasks, count: tasks.length }
  })
  tasksRoute('/tasks/complete', ['POST'], async (request) => {
    const id = bodyId(await readBody(request), request), res = svc.changeStatus(id, 'done')
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${id}`, 404)
    if ('conflict' in res || !res.applied) throw new TasksApiError('conflict', `task already done or cancelled: ${id}`, 409)
    await svc.syncTodos(res.task.caseId, request)
    return res.task
  })
  tasksRoute('/tasks/update', ['POST'], async (request) => {
    const b = await readBody(request)
    if (!b || typeof b !== 'object') throw new TasksApiError('validation_error', 'task update needs a JSON body', 400)
    const title = typeof b.title === 'string' ? b.title.trim() : ''
    if (!title) throw new TasksApiError('validation_error', '待办标题不能为空', 400)
    const due = typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null
    if (due && !validDateString(due)) throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
    if (b.priority !== undefined && !PRIORITIES.includes(b.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
    const caseId = (typeof b.caseId === 'string' ? b.caseId.trim() : '') || null
    await svc.requireCaseRef(caseId, request)
    const id = bodyId(b, request), prev = svc.get(id)
    if (!prev) throw new TasksApiError('not_found', `task not found: ${id}`, 404)
    if (prev.origin && caseId !== prev.caseId) throw new TasksApiError('validation_error', '派生待办保持来源案件关联')
    const res = svc.update(id, { title, due, caseId, priority: b.priority })
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${id}`, 404)
    svc.audit('task.update', res.task.id, { title, due, caseId })
    if (prev.caseId) await svc.syncTodos(prev.caseId, request)
    if (caseId && caseId !== prev.caseId) await svc.syncTodos(caseId, request)
    return res.task
  })
  tasksRoute('/tasks/due', ['POST'], async (request) => {
    const b = await readBody(request), due = b && typeof b.due === 'string' && b.due.trim() ? b.due.trim() : null
    if (due && !validDateString(due)) throw new TasksApiError('validation_error', '截止日期格式应为 YYYY-MM-DD', 400)
    const id = bodyId(b, request), res = svc.setDue(id, due)
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${id}`, 404)
    svc.audit('task.due', res.task.id, { due: due ?? '未设置' })
    await svc.syncTodos(res.task.caseId, request)
    return res.task
  })
  tasksRoute('/tasks/delete', ['POST'], async (request) => {
    const id = bodyId(await readBody(request), request), res = svc.remove(id)
    if ('notFound' in res) throw new TasksApiError('not_found', `task not found: ${id}`, 404)
    svc.audit('task.remove', res.removed.id)
    await svc.syncTodos(res.removed.caseId, request)
    return { removed: true, task: res.removed }
  })
  tasksRoute('/tasks/audit-events', ['GET', 'HEAD'], async (request) => {
    const kind = q(request, 'kind') ?? undefined
    const events = svc.listAudit({ ...(kind ? { kind } : {}), limit: q(request, 'limit') ?? undefined })
    return { events, count: events.length }
  })
}

function registerTaskAuxRoutes(ctx, tasksRoute, { TasksApiError, db, svc, config, deps, deriveTaskRouteReceipt, readBody, q }) {
  tasksRoute('/tasks/calendar', ['GET', 'HEAD'], (request) => {
    const from = q(request, 'from'), to = q(request, 'to')
    if (!validDateString(from || '') || !validDateString(to || '') || to < from || Date.parse(to) - Date.parse(from) > 62 * 86_400_000) {
      throw new TasksApiError('validation_error', '待办日历须指定不超过63天的有效日期范围')
    }
    const tasks = db.prepare("SELECT id,title,due date,case_id caseId,status FROM tasks WHERE status='queued' AND due>=? AND due<=? ORDER BY due,id").all(from, to)
    return { ok: true, tasks, total: tasks.length, from, to }
  })
  tasksRoute('/tasks/dashboard', ['GET', 'HEAD'], () => svc.dashboard())
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-butler/tasks/route', methods: ['GET', 'HEAD'], requestBody: 'buffered',
    fetch: async (request) => {
      const unavailable = () => json({ ok: false, reason: 'task_route_unavailable' }, 404)
      try {
        const query = new URL(request.url).searchParams, id = (query.get('id') ?? '').trim(), caseId = (query.get('caseId') ?? '').trim()
        if (id === '' || caseId === '') return unavailable()
        const receipt = deriveTaskRouteReceipt(svc.get(id), caseId)
        if (!receipt) return unavailable()
        const readable = typeof deps.caseReadable === 'function' ? (await deps.caseReadable(caseId, request)) === true
          : (await safeProviderRead(config, `${PROVIDER_BASE}/cases?id=${encodeURIComponent(caseId)}`, request)).status === 200
        return readable ? json(receipt) : unavailable()
      } catch { return unavailable() }
    },
  }), 'juscite-butler: /api/juscite-butler/tasks/route')
  tasksRoute('/tasks/workspace-sync', ['POST'], async (request) => {
    const b = await readBody(request), caseId = String(b?.caseId ?? b?.case_id ?? '')
    if (!caseId) throw new TasksApiError('validation_error', 'workspace-sync 需要案件 id（caseId）', 400)
    await svc.syncTodos(caseId, request)
    return { ok: true, synced: true, caseId }
  })
}

function registerExtendedTaskRoutes(ctx, tasksRoute, helpers) {
  const { TasksApiError, svc, config, readBody, q, bodyId } = helpers
  tasksRoute('/tasks/derive', ['POST'], async (request) => {
    const input = await readBody(request), origin = input?.origin
    if (origin?.kind === 'compliance-remedy' && (input.confirmCreateTask !== true || input.title !== undefined)) throw new TasksApiError('validation_error', '请确认整改待办，标题由来源读取')
    if (origin?.kind === 'contract-obligation' && (input.confirmCreateTask !== true || input.due || input.title !== undefined)) throw new TasksApiError('validation_error', '请人工确认义务待办；标题由义务原行读取，推演日期不写入')
    const source = await readTaskOrigin(TasksApiError, config, origin, input?.caseId, request), caseId = source.caseId, title = input.title ?? source.title
    if (typeof title !== 'string' || !title.trim()) throw new TasksApiError('validation_error', '待办标题不能为空')
    if (input.due !== undefined && input.due !== null && (typeof input.due !== 'string' || (input.due && !validDateString(input.due)))) throw new TasksApiError('validation_error', '截止日期必须是有效的 YYYY-MM-DD')
    if (input.priority !== undefined && !PRIORITIES.includes(input.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
    await svc.requireCaseRef(caseId, request)
    const result = svc.derive({ origin: { kind: origin.kind, id: origin.id, action: origin.action }, title: title.trim(), caseId, due: input.due || null, priority: input.priority ?? 'normal' })
    if (result.created) await svc.syncTodos(caseId, request)
    return { ok: true, ...result }
  })
  tasksRoute('/tasks/derive-state', ['POST'], async (request) => {
    const input = await readBody(request), origin = input?.origin
    if (!['queued', 'done', 'cancelled'].includes(input?.status)) throw new TasksApiError('validation_error', '派生任务状态无效')
    const source = await readTaskOrigin(TasksApiError, config, origin, input.caseId, request)
    if (origin.kind !== 'case-node') throw new TasksApiError('task_origin_state_unavailable', '该来源当前没有实际完成或撤销事实', 409)
    const consistent = input.status === 'done' ? source.node.status === 'done' : input.status === 'queued' ? source.node.status === 'open' : ['closed', 'archived'].includes(source.case.case_status)
    if (!consistent) throw new TasksApiError('conflict', '请求状态与来源节点事实不一致', 409)
    const current = svc.getByOrigin(origin)
    if (!current || current.caseId !== source.caseId) throw new TasksApiError('not_found', '未找到同案派生待办', 404)
    const result = svc.changeStatus(current.id, input.status, { automatic: true })
    if (result.applied) await svc.syncTodos(current.caseId, request)
    return { ok: true, ...result }
  })
  tasksRoute('/tasks/board', ['GET', 'HEAD'], (request) => {
    const options = Object.fromEntries(new URL(request.url).searchParams)
    if (options.status && !['all', 'queued', 'done', 'cancelled'].includes(options.status)) throw new TasksApiError('validation_error', '待办状态筛选无效')
    if (options.priority && !PRIORITIES.includes(options.priority)) throw new TasksApiError('validation_error', '待办优先级无效')
    if (options.due && !['overdue', 'today', 'upcoming', 'undated'].includes(options.due)) throw new TasksApiError('validation_error', '待办日期筛选无效')
    if (options.sort && !['due', 'priority', 'updatedAt'].includes(options.sort)) throw new TasksApiError('validation_error', '待办排序无效')
    for (const key of ['page', 'pageSize']) if (options[key] && (!Number.isSafeInteger(Number(options[key])) || Number(options[key]) <= 0)) throw new TasksApiError('validation_error', '分页参数无效')
    return svc.board(options)
  })
  tasksRoute('/tasks/item', ['GET', 'HEAD'], (request) => {
    const task = svc.get(q(request, 'id'))
    if (!task || (q(request, 'caseId') && task.caseId !== q(request, 'caseId'))) throw new TasksApiError('not_found', '待办不存在于所选案件', 404)
    return { ok: true, task }
  })
  for (const [action, status] of [['restore', 'queued'], ['cancel', 'cancelled']]) {
    tasksRoute('/tasks/' + action, ['POST'], async (request) => {
      const result = svc.changeStatus(bodyId(await readBody(request), request), status)
      if (result.notFound) throw new TasksApiError('not_found', '待办不存在', 404)
      if (result.conflict) throw new TasksApiError('conflict', '当前待办状态不允许该操作', 409)
      if (result.applied) await svc.syncTodos(result.task.caseId, request)
      return { ok: true, ...result }
    })
  }
  registerTaskAuxRoutes(ctx, tasksRoute, helpers)
}

export function registerTasksFaceRoutes(ctx, { TasksApiError, db, svc, config, deps, deriveTaskRouteReceipt }) {
  const tasksRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-butler${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return json(await handler(request)) } catch (error) {
        if (error instanceof TasksApiError) return json({ code: error.code, message: error.message }, error.status)
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-butler: /api/juscite-butler${path}`)
  const readBody = async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return undefined
    const text = await request.text()
    if (text === '') return undefined
    try { return JSON.parse(text) } catch { throw new TasksApiError('validation_error', 'request body must be valid JSON', 400) }
  }
  const q = (request, key) => new URL(request.url).searchParams.get(key)
  const bodyId = (body, request) => String(body?.id ?? q(request, 'id') ?? '')
  const helpers = { TasksApiError, db, svc, config, deps, deriveTaskRouteReceipt, readBody, q, bodyId }
  registerPrimaryTaskRoutes(tasksRoute, helpers)
  registerExtendedTaskRoutes(ctx, tasksRoute, helpers)
}
