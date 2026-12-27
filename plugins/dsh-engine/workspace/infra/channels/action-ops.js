/** Local channel assistant action handlers extracted from channels/channel-actions.js. */
import { randomBytes } from 'node:crypto'

export const PENDING_CREATE_TTL_MS = 10 * 60 * 1000
const CASE_MATCH_LIMIT = 6
const CASES_API = '/v1/dsh/plugin-api/api/juscite-cases/cases'
const BUTLER_TASKS_API = '/v1/dsh/plugin-api/api/juscite-butler/tasks'
const SCHEDULE_API = '/v1/dsh/plugin-api/api/juscite-schedule-links/events'

const HELP_TEXT = [
  '微信助理可用指令：',
  '· 直接说“列出案件”“今天待办”“近期日程”或发送 channel_action JSON，查询直接执行',
  '· 新建待办/日程只产草稿，回复“确认”落库、“取消”放弃，草稿 10 分钟内有效',
  '· /进入案件 案号或名称、/退出案件、/状态、/新对话、/停止、/帮助',
].join('\n')

const two = v => String(v).padStart(2, '0')
const formatLocalDateTime = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`

function parseLocalDateTime(value) {
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (!m) return null
  const [, y, mo, d, h, mi, s = '0'] = m
  const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), 0)
  if (dt.getFullYear() !== Number(y) || dt.getMonth() !== Number(mo) - 1 || dt.getDate() !== Number(d) || dt.getHours() !== Number(h) || dt.getMinutes() !== Number(mi)) return null
  return dt
}

export function displayDateTime(value) {
  if (!value) return '时间未填写'
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/)
  return m ? `${Number(m[2])}月${Number(m[3])}日${m[4] ? ` ${m[4]}:${m[5]}` : ''}` : value
}

const formatAmbiguous = (rows, header = '找到多个匹配案件，请告诉我完整案号或案件名称：') =>
  header + '\n' + rows.map((row, idx) => `${idx + 1}. ${row.title}｜${row.caseNo}`).join('\n')

const failReply = error => error?.name === 'TimeoutError' || error?.name === 'AbortError'
  ? '操作没有完成：写超时且未核对到目标回执；未假报创建成功。请稍后重试或改用桌面端操作。'
  : `操作没有完成：${error?.message || error || 'dependency unavailable'}`

async function resolveCase(ctx, query, context) {
  if (!query) return { id: context.caseId || undefined, title: context.caseTitle || undefined }
  let matches = null
  try {
    const row = await ctx.read(`${CASES_API}/get?id=${encodeURIComponent(query)}`)
    if (row?.id) matches = [row]
  } catch { /* id 未命中走搜索 */ }
  if (!matches) {
    const found = await ctx.read(`${CASES_API}/search?q=${encodeURIComponent(query)}&limit=${CASE_MATCH_LIMIT}`)
    const rows = Array.isArray(found?.cases) ? found.cases : []
    const exactRows = rows.filter(item => item.title === query || (item.caseNo && item.caseNo === query))
    matches = exactRows.length === 1 ? exactRows : rows
  }
  if (!matches?.length) return { miss: query }
  if (matches.length > 1) return { ambiguous: matches.map(r => ({ id: r.id, title: r.title || '未命名案件', caseNo: r.caseNo || r.id })) }
  return { id: matches[0].id, title: matches[0].title || '未命名案件' }
}

async function prepareTask(ctx, action, context) {
  const due = action.due?.trim()
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return '我没有识别出有效的截止日期，请补充完整日期，例如“本周五”或“2026 年 10 月 16 日”。'
  if (due) {
    const parsedDue = new Date(`${due}T00:00:00`), [y, mo, d] = due.split('-').map(Number)
    if (parsedDue.getFullYear() !== y || parsedDue.getMonth() !== mo - 1 || parsedDue.getDate() !== d) return '我没有识别出有效的截止日期，请重新说明。'
  }
  const scope = action.without_case ? {} : await resolveCase(ctx, action.case_query, context)
  if (scope.ambiguous) return formatAmbiguous(scope.ambiguous)
  if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。你可以换个案件名称或案号。`
  if (scope.id) {
    try { await ctx.read(`${CASES_API}/get?id=${encodeURIComponent(scope.id)}`) }
    catch { return '关联的案件已经不存在或不可见，本次待办未创建。请重新告诉我待办内容。' }
  }
  const stamp = ctx.now()
  const pending = {
    id: `task-wx-${stamp.toString(36)}-${randomBytes(5).toString('hex')}`, kind: 'task',
    createdAt: new Date(stamp).toISOString(), expiresAt: stamp + PENDING_CREATE_TTL_MS,
    title: action.title.trim().slice(0, 120), due: due || undefined, caseId: scope.id ?? null, caseTitle: scope.title ?? null,
  }
  ctx.pendingStore.save(context, pending)
  return [
    '请确认新建待办：', `事项：${pending.title}`,
    pending.caseTitle ? `关联案件：${pending.caseTitle}` : '关联案件：无',
    pending.due ? `截止日期：${displayDateTime(pending.due)}` : '截止日期：未设置',
    '', '回复“确认”创建；直接说要修改的内容；回复“取消”放弃。', '该草稿 10 分钟内有效。',
  ].join('\n')
}

async function prepareSchedule(ctx, action, context) {
  const start = parseLocalDateTime(action.start_at)
  if (!start) return '我没有识别出有效的开始时间，请补充完整日期和时间，例如“明天上午 10 点”。'
  if (start.getTime() < ctx.now() - 60000) return '这个开始时间已经过去，请告诉我新的日期和时间。'
  const end = action.end_at ? parseLocalDateTime(action.end_at) : new Date(start.getTime() + 60 * 60000)
  if (!end) return '我没有识别出有效的结束时间，请重新说明；也可以只说开始时间，我会默认安排 1 小时。'
  if (end.getTime() <= start.getTime()) return '结束时间需要晚于开始时间，请重新告诉我时间安排。'
  const scope = action.without_case ? {} : await resolveCase(ctx, action.case_query, context)
  if (scope.ambiguous) return formatAmbiguous(scope.ambiguous)
  if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。你可以换个案件名称或案号，也可以说“不关联案件”。`
  const stamp = ctx.now()
  const pending = {
    id: `se-wx-${stamp.toString(36)}-${randomBytes(5).toString('hex')}`, kind: 'schedule',
    createdAt: new Date(stamp).toISOString(), expiresAt: stamp + PENDING_CREATE_TTL_MS,
    title: action.title.trim().slice(0, 120), startAt: formatLocalDateTime(start), endAt: formatLocalDateTime(end),
    location: action.location?.trim().slice(0, 200) || undefined, caseId: scope.id ?? null, caseTitle: scope.title ?? null,
    scheduleKind: action.kind || 'meeting', remind: action.remind ?? true, remindMinutes: action.remind_minutes ?? 30,
  }
  ctx.pendingStore.save(context, pending)
  const kindLabel = pending.scheduleKind === 'hearing' ? '开庭' : pending.scheduleKind === 'deadline' ? '期限' : '会议'
  return [
    '请确认新建日程：', `标题：${pending.title}`, `时间：${displayDateTime(pending.startAt)}—${displayDateTime(pending.endAt)}`,
    `类型：${kindLabel}`, pending.location ? `地点：${pending.location}` : '',
    pending.caseTitle ? `关联案件：${pending.caseTitle}` : '关联案件：无',
    pending.remind ? `提醒：提前 ${pending.remindMinutes} 分钟` : '提醒：关闭', '',
    '回复“确认”创建；直接说要修改的内容；回复“取消”放弃。',
    '该草稿 10 分钟内有效；开始/结束/地点/提醒都可改（默认一小时、提前 30 分钟只是草稿默认值）。',
  ].filter(Boolean).join('\n')
}

async function findTaskReceipt(ctx, pending, context) {
  const path = pending.caseId ? `${BUTLER_TASKS_API}?caseId=${encodeURIComponent(pending.caseId)}` : `${BUTLER_TASKS_API}?limit=500`
  const found = await ctx.read(path)
  for (const task of found?.tasks ?? []) {
    if (task.origin?.kind === `channel:${ctx.sourceKey(context)}` && task.origin?.id === pending.id) return task
  }
  return null
}

async function confirmPendingTask(ctx, context, pending) {
  if (!pending || pending.kind !== 'task') return '当前没有待确认的待办。你可以直接告诉我要完成的事项、可选关联案件和截止日期。'
  if (pending.expiresAt <= ctx.now()) { ctx.pendingStore.clear(context); return '这份待办草稿已经过期，未写入。请重新告诉我待办内容。' }
  if (pending.caseId) {
    try { await ctx.read(`${CASES_API}/get?id=${encodeURIComponent(pending.caseId)}`) }
    catch { ctx.pendingStore.clear(context); return '关联的案件已经不存在，本次待办未创建。请重新告诉我待办内容。' }
  }
  const body = { title: pending.title, ...(pending.due ? { due: pending.due } : {}), ...(pending.caseId ? { caseId: pending.caseId } : {}), source: 'channel-assistant', sourceChannel: ctx.sourceKey(context), pendingId: pending.id }
  try {
    const created = await ctx.read(BUTLER_TASKS_API, body)
    ctx.pendingStore.clear(context)
    const reply = created?.created === false ? `该待办已经创建，无需重复操作：${pending.title}` : `待办已创建：${pending.title}`
    return `${reply}\n关联案件：${pending.caseTitle || '无'}${pending.due ? `\n截止日期：${displayDateTime(pending.due)}` : ''}`
  } catch (error) {
    const receipt = await findTaskReceipt(ctx, pending, context).catch(() => null)
    if (receipt) { ctx.pendingStore.clear(context); return `该待办已经创建（写回执核对确认），无需重复操作：${pending.title}` }
    throw error
  }
}

async function confirmPendingSchedule(ctx, context, pending) {
  if (!pending || pending.kind !== 'schedule') return '当前没有待确认的日程。你可以直接告诉我日程内容，例如“明天上午 10 点安排客户会议”。'
  if (pending.expiresAt <= ctx.now()) { ctx.pendingStore.clear(context); return '这份日程草稿已经过期，未写入。请重新告诉我日程内容。' }
  if (pending.caseId) {
    try { await ctx.read(`${CASES_API}/get?id=${encodeURIComponent(pending.caseId)}`) }
    catch { ctx.pendingStore.clear(context); return '关联的案件已经不存在，本次日程未创建。请重新告诉我日程内容。' }
  }
  const body = {
    title: pending.location ? `${pending.title}（${pending.location}）` : pending.title,
    start: pending.startAt.replace(' ', 'T') + ':00+08:00', end: pending.endAt.replace(' ', 'T') + ':00+08:00',
    remindLeadMinutes: pending.remind === false ? undefined : Math.max(0, Math.min(1440, pending.remindMinutes ?? 30)),
    sourceChannel: ctx.sourceKey(context), pendingId: pending.id,
  }
  const created = await ctx.read(`${SCHEDULE_API}/confirm`, body)
  ctx.pendingStore.clear(context)
  return `${created?.created === false ? '该日程已经创建，无需重复操作' : '日程已创建'}：${pending.title}\n时间：${displayDateTime(pending.startAt)}—${displayDateTime(pending.endAt)}${pending.caseTitle ? `\n关联案件：${pending.caseTitle}` : ''}`
}

async function listCases(ctx, action) {
  const limit = action.limit ?? 20
  const found = await ctx.read(action.query ? `${CASES_API}/search?q=${encodeURIComponent(action.query)}&limit=${limit + 1}` : `${CASES_API}?limit=${limit + 1}`)
  const rows = (Array.isArray(found?.cases) ? found.cases : []).filter(r => !action.status || r.status === action.status || r.stage === action.status)
  if (!rows.length) return action.query || action.status ? '没有找到符合条件的案件。' : '还没有案件。'
  const items = rows.slice(0, limit).map((row, idx) => {
    const details = [row.caseNo && `案号：${row.caseNo}`, row.status && `状态：${row.status}`, row.stage && `阶段：${row.stage}`].filter(Boolean)
    return `${idx + 1}. ${row.title || '未命名案件'}${details.length ? `\n   ${details.join('｜')}` : ''}`
  })
  return `查询到${rows.length > limit ? `至少 ${limit}` : rows.length}个案件：\n${items.join('\n')}${rows.length > limit ? `\n仅显示前 ${limit} 个案件。` : ''}`
}

async function listSchedule(ctx, action, context) {
  const limit = action.limit ?? 20
  let scopeCase = context.caseTitle || null
  if (action.case_query) {
    const scope = await resolveCase(ctx, action.case_query, context)
    if (scope.ambiguous) return formatAmbiguous(scope.ambiguous)
    if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。`
    scopeCase = scope.title
  }
  const found = await ctx.read(`${SCHEDULE_API}?limit=500`)
  const rows = (Array.isArray(found?.events) ? found.events : []).filter(r => (!action.from || r.start >= action.from) && (!action.to || r.start <= action.to)).slice(0, limit + 1)
  if (!rows.length) return '没有找到符合条件的时间安排。'
  const items = rows.slice(0, limit).map((row, idx) => `${idx + 1}. ${displayDateTime(row.start)}｜${row.title}${scopeCase ? `\n   案件：${scopeCase}` : ''}`)
  return `查询到${rows.length > limit ? `至少 ${limit}` : rows.length}项日程：\n${items.join('\n')}${rows.length > limit ? `\n仅显示前 ${limit} 项。` : ''}`
}

async function listTasks(ctx, action, context) {
  const limit = action.limit ?? 20
  let caseId = context.caseId || null
  if (action.case_query) {
    const scope = await resolveCase(ctx, action.case_query, context)
    if (scope.ambiguous) return formatAmbiguous(scope.ambiguous)
    if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。`
    caseId = scope.id
  }
  const found = await ctx.read(caseId ? `${BUTLER_TASKS_API}?caseId=${encodeURIComponent(caseId)}` : `${BUTLER_TASKS_API}?limit=500`)
  let rows = Array.isArray(found?.tasks) ? found.tasks : []
  rows = action.done !== undefined ? rows.filter(r => (r.status === 'done') === action.done) : rows.filter(r => r.status !== 'done')
  if (action.query) rows = rows.filter(r => r.title.includes(action.query))
  rows = rows.slice(0, limit + 1)
  const label = action.done ? '已完成' : action.done === false ? '未完成' : ''
  if (!rows.length) return `没有找到符合条件的${label}待办。`
  const items = rows.slice(0, limit).map((row, idx) => `${idx + 1}. ${row.status === 'done' ? '[已完成] ' : ''}${row.title}${row.due ? `\n   截止：${displayDateTime(row.due)}` : ''}`)
  return `查询到${rows.length > limit ? `至少 ${limit}` : rows.length}项${label}待办：\n${items.join('\n')}${rows.length > limit ? `\n仅显示前 ${limit} 项。` : ''}`
}

export async function executeLocalActionOp(ctx, action, context) {
  if (action.channel_action === 'create_task') return prepareTask(ctx, action, context)
  if (action.channel_action === 'create_schedule') return prepareSchedule(ctx, action, context)
  if (action.channel_action === 'list_cases') return listCases(ctx, action)
  if (action.channel_action === 'list_schedule') return listSchedule(ctx, action, context)
  return listTasks(ctx, action, context)
}

async function enterCase(ctx, query, context) {
  if (!query) return '请输入案件名称、案号、当事人或案件 ID，例如：/进入案件 张三'
  const scope = await resolveCase(ctx, query, context)
  if (scope.ambiguous) return formatAmbiguous(scope.ambiguous, '找到多个案件，请使用案件 ID 或完整案号重新进入：')
  if (scope.miss || !scope.id) return `没有找到与“${query}”匹配的案件。`
  ctx.pendingStore.clear(context); ctx.pendingStore.setScope(context, scope)
  return `已进入案件：${scope.title}\n后续查询以及新建待办或日程将默认使用该案件；新建内容仍需你确认后才会写入。`
}

function leaveCase(ctx, context) {
  if (!ctx.pendingStore.scope(context)?.case_id && !context.caseId) return '当前没有进入任何案件。'
  const previous = ctx.pendingStore.scope(context)?.case_title || context.caseTitle || context.caseId
  ctx.pendingStore.clear(context); ctx.pendingStore.clearScope(context)
  return `已退出案件“${previous || ''}”，并切换到新的通用会话。`
}

export async function processTextOp(ctx, parseAction, text, context) {
  const command = text.trim()
  if (['确认', '/确认', '确认创建'].includes(command)) {
    const pending = ctx.pendingStore.active(context)
    if (!pending) return '当前没有待确认的待办或日程。你可以直接告诉我要完成的事项或日程内容。'
    try { return await (pending.kind === 'task' ? confirmPendingTask(ctx, context, pending) : confirmPendingSchedule(ctx, context, pending)) }
    catch (error) { return failReply(error) }
  }
  if (['取消', '/取消', '取消创建'].includes(command)) {
    const pending = ctx.pendingStore.active(context)
    if (!pending) return '当前没有待确认的草稿。'
    ctx.pendingStore.clear(context)
    return `已取消“${pending.title}”，没有写入${pending.kind === 'task' ? '待办' : '日程'}。`
  }
  if (command === '/状态') {
    const scope = ctx.pendingStore.scope(context)
    const caseLabel = scope?.case_id ? `${scope.case_title || '未命名案件'}（${scope.case_id}）` : context.caseTitle ? `${context.caseTitle}（${context.caseId}）` : '未进入案件'
    const pending = ctx.pendingStore.active(context)
    const pendingLabel = pending ? (pending.kind === 'task' ? `待办：${pending.title}${pending.due ? `（截止 ${displayDateTime(pending.due)}）` : ''}` : `日程：${pending.title}（${displayDateTime(pending.startAt)}）`) : '无'
    return `微信助理：在线\n当前案件：${caseLabel}\n待确认创建：${pendingLabel}\n权限：查询直接执行；新建待办或日程需确认（10 分钟内有效）`
  }
  if (command === '/帮助') return HELP_TEXT
  if (command === '/退出案件') return leaveCase(ctx, context)
  if (command.startsWith('/进入案件')) return enterCase(ctx, command.slice('/进入案件'.length).trim(), context)
  const action = parseAction(command)
  if (!action) return null
  try { return await executeLocalActionOp(ctx, action, context) }
  catch (error) { return failReply(error) }
}
