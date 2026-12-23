/** P01-W05（A0470）微信助理动作层。
 *
 * 来源：upstream-channel-ref source/dist-electron/weixin.js（parseWeixinLocalAction
 * 第 5069 行起导出面；prepare/confirm/cancel task & schedule、enter/leave case、
 * 五种结构动作枚举机械转 ESM 保留原语义）。来源无许可文件（未授予复制权，按业主
 * 2026-12-08 照搬决定；不标宽许可）。
 *
 * 适配（照施工单）：移除原 Electron IPC / db2 / 私有凭据访问；读案件/日程/待办改调
 * cases（/api/juscite-cases）、butler（/api/juscite-butler）、schedule-links
 * （/api/juscite-schedule-links）公开 API；pending 草稿/版本/结果存同 channels.db
 * （绑定 account/chat/sender/caseId/version/expiresAt）。传输归 P12（A1302/A1304），
 * 本文件不建传输；确认幂等键=稳定 pending.id（写超时先查目标回执，不盲重发）。
 */

import { randomBytes } from 'node:crypto'

export const PENDING_CREATE_TTL_MS = 10 * 60 * 1000
const CASE_MATCH_LIMIT = 6

/** Upstream weixin.js:6292 parseWeixinLocalAction 原函数（五种结构动作枚举不变）。 */
export function parseWeixinLocalAction(value) {
  let source = value.trim()
  const fenced = source.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fenced) source = fenced[1].trim()
  if (!source.startsWith('{') || !source.endsWith('}')) return null
  let parsed
  try {
    const candidate = JSON.parse(source)
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null
    parsed = candidate
  } catch {
    return null
  }
  const action = parsed.channel_action
  if (action !== 'list_cases' && action !== 'list_schedule' && action !== 'list_tasks' && action !== 'create_task' && action !== 'create_schedule') return null
  const shortText = (key) => {
    const item = parsed[key]
    return typeof item === 'string' && item.trim() ? item.trim().slice(0, 200) : undefined
  }
  const limit = typeof parsed.limit === 'number' && Number.isFinite(parsed.limit) ? Math.max(1, Math.min(20, Math.floor(parsed.limit))) : undefined
  if (action === 'create_schedule') {
    const title = shortText('title')?.slice(0, 120)
    const startAt = shortText('start_at')
    if (!title || !startAt) return null
    const kind = parsed.kind === 'hearing' || parsed.kind === 'deadline' || parsed.kind === 'meeting' ? parsed.kind : undefined
    const remindMinutes = typeof parsed.remind_minutes === 'number' && Number.isFinite(parsed.remind_minutes) ? Math.max(0, Math.min(10080, Math.floor(parsed.remind_minutes))) : undefined
    return {
      channel_action: action,
      title,
      start_at: startAt,
      end_at: shortText('end_at'),
      location: shortText('location'),
      case_query: shortText('case_query'),
      without_case: typeof parsed.without_case === 'boolean' ? parsed.without_case : undefined,
      kind,
      remind: typeof parsed.remind === 'boolean' ? parsed.remind : undefined,
      remind_minutes: remindMinutes
    }
  }
  if (action === 'create_task') {
    const title = shortText('title')?.slice(0, 120)
    if (!title) return null
    return {
      channel_action: action,
      title,
      due: shortText('due'),
      case_query: shortText('case_query'),
      without_case: typeof parsed.without_case === 'boolean' ? parsed.without_case : undefined
    }
  }
  if (action === 'list_cases') {
    return { channel_action: action, query: shortText('query'), status: shortText('status'), limit }
  }
  if (action === 'list_schedule') {
    return { channel_action: action, from: shortText('from'), to: shortText('to'), case_query: shortText('case_query'), limit }
  }
  return {
    channel_action: action,
    done: typeof parsed.done === 'boolean' ? parsed.done : undefined,
    case_query: shortText('case_query'),
    query: shortText('query'),
    limit
  }
}

/** Upstream weixin.js 同款本地时间 helpers（机械转 ESM）。 */
function two(value) { return String(value).padStart(2, '0') }
function currentLocalDateTime() {
  const now = new Date()
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}`
}
function parseLocalDateTime(value) {
  const matched = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (!matched) return null
  const [, year, month, day, hour, minute, second = '0'] = matched
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), 0)
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day) || date.getHours() !== Number(hour) || date.getMinutes() !== Number(minute)) return null
  return date
}
function formatLocalDateTime(date) {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`
}
function displayDateTime(value) {
  if (!value) return '时间未填写'
  const matched = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/)
  if (!matched) return value
  return `${Number(matched[2])}月${Number(matched[3])}日${matched[4] ? ` ${matched[4]}:${matched[5]}` : ''}`
}

const HELP_TEXT = [
  '微信助理可用指令：',
  '· 直接说“列出案件”“今天待办”“近期日程”或发送 channel_action JSON，查询直接执行',
  '· 新建待办/日程只产草稿，回复“确认”落库、“取消”放弃，草稿 10 分钟内有效',
  '· /进入案件 案号或名称、/退出案件、/状态、/新对话、/停止、/帮助'
].join('\n')

/** 渠道层动作装配：read=带请求头鉴权的回环 JSON 读面；pendingStore=channels.db
 * 草稿/范围存取面（mountChannelPendingStore）；sourceKey(context)=外部来源键渠道半键。 */
export function createChannelActions({ read, pendingStore, sourceKey, now = Date.now }) {
  const expired = entry => !entry || entry.expiresAt <= now()

  async function resolveCase(query, context) {
    if (!query) return { id: context.caseId || undefined, title: context.caseTitle || undefined }
    // Upstream prepareTask/prepareSchedule 同款：精确（id/案号/标题相等）优先，唯一命中
    // 直用；多命中让本人指定完整案号/名称，不取第一条。
    let exact = null
    try {
      const row = await read('/v1/dsh/plugin-api/api/juscite-cases/cases/get?id=' + encodeURIComponent(query))
      if (row?.id) exact = [row]
    } catch { /* id 未命中走搜索 */ }
    let matches = exact
    if (!matches) {
      const found = await read('/v1/dsh/plugin-api/api/juscite-cases/cases/search?q=' + encodeURIComponent(query) + '&limit=' + CASE_MATCH_LIMIT)
      const rows = Array.isArray(found?.cases) ? found.cases : []
      const exactRows = rows.filter(item => item.title === query || (item.caseNo && item.caseNo === query))
      matches = exactRows.length === 1 ? exactRows : rows
    }
    if (!matches || matches.length === 0) return { miss: query }
    if (matches.length > 1) {
      return { ambiguous: matches.map(row => ({ id: row.id, title: row.title || '未命名案件', caseNo: row.caseNo || row.id })) }
    }
    return { id: matches[0].id, title: matches[0].title || '未命名案件' }
  }

  async function prepareTask(action, context) {
    const due = action.due?.trim()
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      return '我没有识别出有效的截止日期，请补充完整日期，例如“本周五”或“2026 年 10 月 16 日”。'
    }
    if (due) {
      const parsedDue = new Date(`${due}T00:00:00`)
      const [year, month, day] = due.split('-').map(Number)
      if (parsedDue.getFullYear() !== year || parsedDue.getMonth() !== month - 1 || parsedDue.getDate() !== day) {
        return '我没有识别出有效的截止日期，请重新说明。'
      }
    }
    const scope = action.without_case ? {} : await resolveCase(action.case_query, context)
    if (scope.ambiguous) {
      return '找到多个匹配案件，请告诉我完整案号或案件名称：\n' +
        scope.ambiguous.map((row, index) => `${index + 1}. ${row.title}｜${row.caseNo}`).join('\n')
    }
    if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。你可以换个案件名称或案号。`
    if (scope.id) {
      // Upstream confirmPendingTask 同款前置：草稿期校验案件仍可见（切案/失权即拒）。
      try { await read('/v1/dsh/plugin-api/api/juscite-cases/cases/get?id=' + encodeURIComponent(scope.id)) }
      catch { return '关联的案件已经不存在或不可见，本次待办未创建。请重新告诉我待办内容。' }
    }
    const stamp = now()
    const pending = {
      id: `task-wx-${stamp.toString(36)}-${randomBytes(5).toString('hex')}`,
      kind: 'task',
      createdAt: new Date(stamp).toISOString(),
      expiresAt: stamp + PENDING_CREATE_TTL_MS,
      title: action.title.trim().slice(0, 120),
      due: due || undefined,
      caseId: scope.id ?? null,
      caseTitle: scope.title ?? null
    }
    pendingStore.save(context, pending)
    return [
      '请确认新建待办：',
      `事项：${pending.title}`,
      pending.caseTitle ? `关联案件：${pending.caseTitle}` : '关联案件：无',
      pending.due ? `截止日期：${displayDateTime(pending.due)}` : '截止日期：未设置',
      '',
      '回复“确认”创建；直接说要修改的内容；回复“取消”放弃。',
      '该草稿 10 分钟内有效。'
    ].join('\n')
  }

  async function prepareSchedule(action, context) {
    const start = parseLocalDateTime(action.start_at)
    if (!start) return '我没有识别出有效的开始时间，请补充完整日期和时间，例如“明天上午 10 点”。'
    if (start.getTime() < now() - 60000) return '这个开始时间已经过去，请告诉我新的日期和时间。'
    const end = action.end_at ? parseLocalDateTime(action.end_at) : new Date(start.getTime() + 60 * 60000)
    if (!end) return '我没有识别出有效的结束时间，请重新说明；也可以只说开始时间，我会默认安排 1 小时。'
    if (end.getTime() <= start.getTime()) return '结束时间需要晚于开始时间，请重新告诉我时间安排。'
    const scope = action.without_case ? {} : await resolveCase(action.case_query, context)
    if (scope.ambiguous) {
      return '找到多个匹配案件，请告诉我完整案号或案件名称：\n' +
        scope.ambiguous.map((row, index) => `${index + 1}. ${row.title}｜${row.caseNo}`).join('\n')
    }
    if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。你可以换个案件名称或案号，也可以说“不关联案件”。`
    const startAt = formatLocalDateTime(start), endAt = formatLocalDateTime(end)
    const stamp = now()
    const pending = {
      id: `se-wx-${stamp.toString(36)}-${randomBytes(5).toString('hex')}`,
      kind: 'schedule',
      createdAt: new Date(stamp).toISOString(),
      expiresAt: stamp + PENDING_CREATE_TTL_MS,
      title: action.title.trim().slice(0, 120),
      startAt,
      endAt,
      location: action.location?.trim().slice(0, 200) || undefined,
      caseId: scope.id ?? null,
      caseTitle: scope.title ?? null,
      scheduleKind: action.kind || 'meeting',
      remind: action.remind ?? true,
      remindMinutes: action.remind_minutes ?? 30
    }
    pendingStore.save(context, pending)
    const kindLabel = pending.scheduleKind === 'hearing' ? '开庭' : pending.scheduleKind === 'deadline' ? '期限' : '会议'
    return [
      '请确认新建日程：',
      `标题：${pending.title}`,
      `时间：${displayDateTime(pending.startAt)}—${displayDateTime(pending.endAt)}`,
      `类型：${kindLabel}`,
      pending.location ? `地点：${pending.location}` : '',
      pending.caseTitle ? `关联案件：${pending.caseTitle}` : '关联案件：无',
      pending.remind ? `提醒：提前 ${pending.remindMinutes} 分钟` : '提醒：关闭',
      '',
      '回复“确认”创建；直接说要修改的内容；回复“取消”放弃。',
      '该草稿 10 分钟内有效；开始/结束/地点/提醒都可改（默认一小时、提前 30 分钟只是草稿默认值）。'
    ].filter(Boolean).join('\n')
  }

  const taskOriginOf = context => ({ sourceChannel: sourceKey(context), pendingId: '' })

  /** 确认写超时先查目标回执（butler origin 键），命中不盲重发。 */
  async function findTaskReceipt(pending, context) {
    const paths = pending.caseId
      ? ['/v1/dsh/plugin-api/api/juscite-butler/tasks?caseId=' + encodeURIComponent(pending.caseId)]
      : ['/v1/dsh/plugin-api/api/juscite-butler/tasks?limit=500']
    for (const path of paths) {
      const found = await read(path)
      for (const task of found?.tasks ?? []) {
        if (task.origin?.kind === `channel:${sourceKey(context)}` && task.origin?.id === pending.id) return task
      }
    }
    return null
  }

  async function confirmPendingTask(context, pending) {
    if (!pending || pending.kind !== 'task') return '当前没有待确认的待办。你可以直接告诉我要完成的事项、可选关联案件和截止日期。'
    if (expired(pending)) { pendingStore.clear(context); return '这份待办草稿已经过期，未写入。请重新告诉我待办内容。' }
    if (pending.caseId) {
      try { await read('/v1/dsh/plugin-api/api/juscite-cases/cases/get?id=' + encodeURIComponent(pending.caseId)) }
      catch {
        pendingStore.clear(context)
        return '关联的案件已经不存在，本次待办未创建。请重新告诉我待办内容。'
      }
    }
    const body = {
      title: pending.title,
      ...(pending.due ? { due: pending.due } : {}),
      ...(pending.caseId ? { caseId: pending.caseId } : {}),
      source: 'channel-assistant',
      sourceChannel: sourceKey(context),
      pendingId: pending.id
    }
    try {
      const created = await read('/v1/dsh/plugin-api/api/juscite-butler/tasks', body)
      pendingStore.clear(context)
      const reply = created?.created === false
        ? `该待办已经创建，无需重复操作：${pending.title}`
        : `待办已创建：${pending.title}`
      return `${reply}\n关联案件：${pending.caseTitle || '无'}${pending.due ? `\n截止日期：${displayDateTime(pending.due)}` : ''}`
    } catch (error) {
      // 写超时/网络失败：先查目标回执，不盲重发（同确认超时重试只留一条）。
      const receipt = await findTaskReceipt(pending, context).catch(() => null)
      if (receipt) {
        pendingStore.clear(context)
        return `该待办已经创建（写回执核对确认），无需重复操作：${pending.title}`
      }
      throw error
    }
  }

  /** 日程确认：confirm 端点按同一外部来源键幂等（重试落同一记录）。 */
  async function confirmPendingSchedule(context, pending) {
    if (!pending || pending.kind !== 'schedule') return '当前没有待确认的日程。你可以直接告诉我日程内容，例如“明天上午 10 点安排客户会议”。'
    if (expired(pending)) { pendingStore.clear(context); return '这份日程草稿已经过期，未写入。请重新告诉我日程内容。' }
    if (pending.caseId) {
      try { await read('/v1/dsh/plugin-api/api/juscite-cases/cases/get?id=' + encodeURIComponent(pending.caseId)) }
      catch {
        pendingStore.clear(context)
        return '关联的案件已经不存在，本次日程未创建。请重新告诉我日程内容。'
      }
    }
    const start = pending.startAt.replace(' ', 'T') + ':00+08:00'
    const end = pending.endAt.replace(' ', 'T') + ':00+08:00'
    const body = {
      title: pending.location ? `${pending.title}（${pending.location}）` : pending.title,
      start,
      end,
      remindLeadMinutes: pending.remind === false ? undefined : Math.max(0, Math.min(1440, pending.remindMinutes ?? 30)),
      sourceChannel: sourceKey(context),
      pendingId: pending.id
    }
    const created = await read('/v1/dsh/plugin-api/api/juscite-schedule-links/events/confirm', body)
    pendingStore.clear(context)
    return `${created?.created === false ? '该日程已经创建，无需重复操作' : '日程已创建'}：${pending.title}\n时间：${displayDateTime(pending.startAt)}—${displayDateTime(pending.endAt)}${pending.caseTitle ? `\n关联案件：${pending.caseTitle}` : ''}`
  }

  /** Upstream confirmPendingCreate：按当前草稿种类分发（待办优先，其次日程）。 */
  async function confirmPendingCreate(context) {
    const pending = pendingStore.active(context)
    if (!pending) return '当前没有待确认的待办或日程。你可以直接告诉我要完成的事项或日程内容。'
    try { return await (pending.kind === 'task' ? confirmPendingTask(context, pending) : confirmPendingSchedule(context, pending)) }
    catch (error) { return failReply(error) }
  }

  async function listCases(action) {
    const limit = action.limit ?? 20
    let rows
    if (action.query) {
      const found = await read('/v1/dsh/plugin-api/api/juscite-cases/cases/search?q=' + encodeURIComponent(action.query) + '&limit=' + (limit + 1))
      rows = Array.isArray(found?.cases) ? found.cases : []
    } else {
      const found = await read('/v1/dsh/plugin-api/api/juscite-cases/cases?limit=' + (limit + 1))
      rows = Array.isArray(found?.cases) ? found.cases : []
    }
    rows = rows.filter(row => !action.status || row.status === action.status || row.stage === action.status)
    if (rows.length === 0) return action.query || action.status ? '没有找到符合条件的案件。' : '还没有案件。'
    const visible = rows.slice(0, limit)
    const items = visible.map((row, index) => {
      const details = [row.caseNo && `案号：${row.caseNo}`, row.status && `状态：${row.status}`, row.stage && `阶段：${row.stage}`].filter(Boolean)
      return `${index + 1}. ${row.title || '未命名案件'}${details.length ? `\n   ${details.join('｜')}` : ''}`
    })
    return `查询到${rows.length > limit ? `至少 ${limit}` : rows.length}个案件：\n${items.join('\n')}${rows.length > limit ? `\n仅显示前 ${limit} 个案件。` : ''}`
  }

  async function listSchedule(action, context) {
    const limit = action.limit ?? 20
    let scopeCase = null
    if (action.case_query) {
      const scope = await resolveCase(action.case_query, context)
      if (scope.ambiguous) return '找到多个匹配案件，请告诉我完整案号或案件名称：\n' + scope.ambiguous.map((row, index) => `${index + 1}. ${row.title}｜${row.caseNo}`).join('\n')
      if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。`
      scopeCase = scope.title
    } else if (context.caseTitle) scopeCase = context.caseTitle
    const found = await read('/v1/dsh/plugin-api/api/juscite-schedule-links/events?limit=500')
    const rows = (Array.isArray(found?.events) ? found.events : [])
      .filter(row => !action.from || row.start >= action.from)
      .filter(row => !action.to || row.start <= action.to)
      .slice(0, limit + 1)
    if (rows.length === 0) return '没有找到符合条件的时间安排。'
    const visible = rows.slice(0, limit)
    const items = visible.map((row, index) => {
      const details = [scopeCase && `案件：${scopeCase}`].filter(Boolean)
      return `${index + 1}. ${displayDateTime(row.start)}｜${row.title}${details.length ? `\n   ${details.join('｜')}` : ''}`
    })
    return `查询到${rows.length > limit ? `至少 ${limit}` : rows.length}项日程：\n${items.join('\n')}${rows.length > limit ? `\n仅显示前 ${limit} 项。` : ''}`
  }

  async function listTasks(action, context) {
    const limit = action.limit ?? 20
    let caseId = null
    if (action.case_query) {
      const scope = await resolveCase(action.case_query, context)
      if (scope.ambiguous) return '找到多个匹配案件，请告诉我完整案号或案件名称：\n' + scope.ambiguous.map((row, index) => `${index + 1}. ${row.title}｜${row.caseNo}`).join('\n')
      if (scope.miss) return `没有找到与“${scope.miss}”匹配的案件。`
      caseId = scope.id
    } else if (context.caseId) caseId = context.caseId
    const path = caseId
      ? '/v1/dsh/plugin-api/api/juscite-butler/tasks?caseId=' + encodeURIComponent(caseId)
      : '/v1/dsh/plugin-api/api/juscite-butler/tasks?limit=500'
    const found = await read(path)
    let rows = Array.isArray(found?.tasks) ? found.tasks : []
    if (action.done !== undefined) rows = rows.filter(row => (row.status === 'done') === action.done)
    else rows = rows.filter(row => row.status !== 'done')
    if (action.query) rows = rows.filter(row => row.title.includes(action.query))
    rows = rows.slice(0, limit + 1)
    const label = action.done ? '已完成' : action.done === false ? '未完成' : ''
    if (rows.length === 0) return `没有找到符合条件的${label}待办。`
    const visible = rows.slice(0, limit)
    const items = visible.map((row, index) => {
      const details = [row.due && `截止：${displayDateTime(row.due)}`].filter(Boolean)
      return `${index + 1}. ${row.status === 'done' ? '[已完成] ' : ''}${row.title}${details.length ? `\n   ${details.join('｜')}` : ''}`
    })
    return `查询到${rows.length > limit ? `至少 ${limit}` : rows.length}项${label}待办：\n${items.join('\n')}${rows.length > limit ? `\n仅显示前 ${limit} 项。` : ''}`
  }

  async function executeLocalAction(action, context) {
    if (action.channel_action === 'create_task') return prepareTask(action, context)
    if (action.channel_action === 'create_schedule') return prepareSchedule(action, context)
    if (action.channel_action === 'list_cases') return listCases(action)
    if (action.channel_action === 'list_schedule') return listSchedule(action, context)
    return listTasks(action, context)
  }

  async function enterCase(query, context) {
    if (!query) return '请输入案件名称、案号、当事人或案件 ID，例如：/进入案件 张三'
    const scope = await resolveCase(query, context)
    if (scope.ambiguous) return '找到多个案件，请使用案件 ID 或完整案号重新进入：\n' + scope.ambiguous.map((row, index) => `${index + 1}. ${row.title}｜${row.caseNo}`).join('\n')
    if (scope.miss) return `没有找到与“${query}”匹配的案件。`
    if (!scope.id) return `没有找到与“${query}”匹配的案件。`
    // Upstream enterCase：切案件前清旧草稿（旧确认随切案失效），再记新范围。
    pendingStore.clear(context)
    pendingStore.setScope(context, scope)
    return `已进入案件：${scope.title}\n后续查询以及新建待办或日程将默认使用该案件；新建内容仍需你确认后才会写入。`
  }

  function leaveCase(context) {
    if (!pendingStore.scope(context)?.case_id && !context.caseId) return '当前没有进入任何案件。'
    const previous = pendingStore.scope(context)?.case_title || context.caseTitle || context.caseId
    pendingStore.clear(context)
    pendingStore.clearScope(context)
    return `已退出案件“${previous || ''}”，并切换到新的通用会话。`
  }

  const failReply = error => error?.name === 'TimeoutError' || error?.name === 'AbortError'
    ? '操作没有完成：写超时且未核对到目标回执；未假报创建成功。请稍后重试或改用桌面端操作。'
    : `操作没有完成：${error?.message || error || 'dependency unavailable'}`

  /** 本人 direct 渠道文本入口（channels 层 deliver 前调用）。返回 null=转 turn。 */
  async function processText(text, context) {
    const command = text.trim()
    if (['确认', '/确认', '确认创建'].includes(command)) return confirmPendingCreate(context)
    if (['取消', '/取消', '取消创建'].includes(command)) {
      const pending = pendingStore.active(context)
      if (!pending) return '当前没有待确认的草稿。'
      pendingStore.clear(context)
      return `已取消“${pending.title}”，没有写入${pending.kind === 'task' ? '待办' : '日程'}。`
    }
    if (command === '/状态') {
      const scope = pendingStore.scope(context)
      const caseLabel = scope?.case_id ? `${scope.case_title || '未命名案件'}（${scope.case_id}）` : context.caseTitle ? `${context.caseTitle}（${context.caseId}）` : '未进入案件'
      const pending = pendingStore.active(context)
      const pendingLabel = pending
        ? (pending.kind === 'task' ? `待办：${pending.title}${pending.due ? `（截止 ${displayDateTime(pending.due)}）` : ''}` : `日程：${pending.title}（${displayDateTime(pending.startAt)}）`)
        : '无'
      return `微信助理：在线\n当前案件：${caseLabel}\n待确认创建：${pendingLabel}\n权限：查询直接执行；新建待办或日程需确认（10 分钟内有效）`
    }
    if (command === '/帮助') return HELP_TEXT
    if (command === '/退出案件') return leaveCase(context)
    if (command.startsWith('/进入案件')) return enterCase(command.slice('/进入案件'.length).trim(), context)
    const action = parseWeixinLocalAction(command)
    if (action) {
      try { return await executeLocalAction(action, context) }
      catch (error) { return failReply(error) }
    }
    return null
  }

  return { processText, executeLocalAction, parseWeixinLocalAction }
}

/** channels.db pending/范围存储（本文件建表；渠道层注入 openChannelStore 句柄）。 */
export function mountChannelPendingStore(store, { now = Date.now } = {}) {
  store.run(`CREATE TABLE IF NOT EXISTS channel_pending(
    id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('task','schedule')),
    account_id TEXT NOT NULL, chat_id TEXT NOT NULL, sender TEXT NOT NULL,
    case_id TEXT, payload TEXT NOT NULL, version INTEGER NOT NULL,
    expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`)
  store.run(`CREATE TABLE IF NOT EXISTS channel_case_scope(
    account_id TEXT PRIMARY KEY, case_id TEXT NOT NULL, case_title TEXT, updated_at INTEGER NOT NULL)`)
  const key = context => [context.accountId, context.chatId, context.sender]
  return {
    /** 保存草稿（绑定 account/chat/sender/caseId/version/expiresAt；改稿=旧行替换，
     * 旧 pending.id 不复存在 → 旧确认失效）。 */
    save(context, pending) {
      store.run("DELETE FROM channel_pending WHERE account_id=? AND chat_id=? AND sender=?", ...key(context))
      store.run("INSERT INTO channel_pending(id,kind,account_id,chat_id,sender,case_id,payload,version,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        pending.id, pending.kind, context.accountId, context.chatId, context.sender, pending.caseId ?? null,
        JSON.stringify(pending), context.version, pending.expiresAt, now())
    },
    /** 取本人当前有效草稿：绑定三元组+版本+案件范围+过期都核对，不符即失效。 */
    active(context) {
      const row = store.get("SELECT * FROM channel_pending WHERE account_id=? AND chat_id=? AND sender=?", ...key(context))
      if (!row) return null
      if (row.version !== context.version || row.expires_at <= now()) { this.clear(context); return null }
      const scope = this.scope(context)
      if ((row.case_id ?? null) !== null && scope?.case_id && row.case_id !== scope.case_id) { this.clear(context); return null }
      return JSON.parse(row.payload)
    },
    clear(context) { store.run("DELETE FROM channel_pending WHERE account_id=? AND chat_id=? AND sender=?", ...key(context)) },
    /** 本人案件范围（/进入案件 写；切案件使旧确认失效）。 */
    scope(context) { return store.get('SELECT * FROM channel_case_scope WHERE account_id=?', context.accountId) ?? null },
    setScope(context, scope) {
      store.run('INSERT OR REPLACE INTO channel_case_scope(account_id,case_id,case_title,updated_at) VALUES(?,?,?,?)',
        context.accountId, scope.id, scope.title, now())
    },
    clearScope(context) { store.run('DELETE FROM channel_case_scope WHERE account_id=?', context.accountId) },
  }
}
