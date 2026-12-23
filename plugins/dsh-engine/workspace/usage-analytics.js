// ── P13-W06（A1123 用量分析视图 / A0894 就绪组合辅助）──
// 来源：ResearchCore apps/buddy/service/src/usage/UsageService.ts 的 analytics/trend/topTasks
// 聚合意图（AGPL-3.0，按施工单只取分组/去重行为，读现 R usage 事件单份主账）。
// 设计：
//   - aggregateUsage(events, {from,to,timezone})：按日/模型/任务三维聚合；同
//     sourceEntryId+purpose 去重；跨 provider 同 modelID 分开（provider/model）；
//     cacheRead 单列不重复并进 total；无价/未知 usage/未知汇率全部进 unknownItems
//     （绝不算 0）；estimatedTotal 只累加有价调用；note 固定账单口径。
//   - taskOccupancy({readers})：并行读各 owner 现有状态（回合/视频/解析/索引），
//     只组合不写状态、不建任务平台；缺挂载/不可用具名状态 + 恢复动作。
//   - composeReadiness(input)：就绪组合面（docs/knowledge/lawLibrary/video/model），
//     缺能力只降级对应项，整体 degraded；WIP video 未挂载 = not_installed；
//     未配置模型不等整应用未就绪。
//   - mountUsageAnalytics(ctx, deps)：挂 /api/juscite-workspace/usage/{analytics,
//     task-occupancy}；账本优先读现 runtime store（同 store.usageEvents 口径，只读）。
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const USAGE_ANALYTICS_NOTE = '以服务商账单为准；取消后已发出的请求仍可能计费'
export const USAGE_BILLING_NOTE = '估算合计只累加有价调用；单价未知/usage 未知的调用进『未计入』单列，绝不算 0。'
const SCALE = 8
const SCALE_FACTOR = 10n ** BigInt(SCALE)
const OWNER_RECOVERY = {
  turns: '检查 runtime 会话/回合服务（/v1/threads）后刷新',
  video: '视频任务由 video 插件管理；当前 WIP video 未挂载时显示 not_installed，不影响文书/材料',
  parse: '检查材料解析/OCR 队列（/api/juscite-workspace/materials/jobs）后刷新',
  index: '检查知识库 sidecar 与材料索引服务后刷新',
}
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

function parseScaled(amount) {
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) return null
    amount = amount.toFixed(SCALE + 2)
  }
  if (typeof amount !== 'string') return null
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim())
  if (!match) return null
  const [, sign, whole, fraction = ''] = match
  let value
  if (fraction.length <= SCALE) {
    value = BigInt(whole) * SCALE_FACTOR + BigInt((fraction + '0'.repeat(SCALE)).slice(0, SCALE))
  } else {
    const base = BigInt(whole) * SCALE_FACTOR + BigInt(fraction.slice(0, SCALE))
    value = fraction[SCALE] >= '5' ? base + 1n : base
  }
  return sign === '-' ? -value : value
}

function formatScaled(scaled) {
  const negative = scaled < 0n
  const abs = negative ? -scaled : scaled
  const whole = abs / SCALE_FACTOR
  const frac = (abs % SCALE_FACTOR).toString().padStart(SCALE, '0')
  return `${negative ? '-' : ''}${whole}.${frac}`
}

const finiteNonNeg = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
const firstNumber = (...values) => {
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  return 0
}

function formatterFor(timezone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' })
  } catch {
    const error = new Error('unsupported usage timezone')
    error.code = 'usage_invalid_timezone'
    throw error
  }
}

function dateOfEvent(event, formatter) {
  const raw = event?.timestamp ?? event?.createdAt ?? event?.created_at
  const ms = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw ? Date.parse(raw) : NaN)
  if (!Number.isFinite(ms)) return ''
  return formatter.format(new Date(ms))
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** 用量事件去重键：优先 sourceEntryId+purpose；缺省用 thread/turn/step/role 稳定键。 */
export function dedupeKeyOf(event) {
  if (event?.sourceEntryId !== undefined && event?.sourceEntryId !== null && event?.purpose !== undefined && event?.purpose !== null)
    return `src\u0000${event.sourceEntryId}\u0000${event.purpose}`
  return `evt\u0000${event?.threadId ?? ''}\u0000${event?.turnId ?? event?.chainId ?? ''}\u0000${event?.stepIndex ?? event?.seq ?? ''}\u0000${event?.modelRole ?? ''}`
}

function modelKeyOf(event) {
  const modelId = String(event?.modelId ?? '')
  if (event?.provider && modelId) return `${event.provider}/${modelId}`
  if (typeof event?.model === 'string' && event.model) return event.model
  return modelId || 'unknown'
}

function newBucket() {
  return {
    modelCalls: 0, turns: new Set(), threadIds: new Set(), inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
    totalTokens: 0, knownCost: new Map(), unknownCount: 0, knownCount: 0,
  }
}

function addToBucket(bucket, row) {
  bucket.modelCalls += 1
  if (row.turnKey) bucket.turns.add(row.turnKey)
  if (row.threadId) bucket.threadIds.add(row.threadId)
  bucket.inputTokens += row.inputTokens
  bucket.outputTokens += row.outputTokens
  bucket.cacheReadTokens += row.cacheReadTokens
  bucket.cacheWriteTokens += row.cacheWriteTokens
  bucket.totalTokens += row.totalTokens
  if (row.cost) {
    bucket.knownCount += 1
    bucket.knownCost.set(row.cost.currency, (bucket.knownCost.get(row.cost.currency) ?? 0n) + row.cost.scaled)
  } else bucket.unknownCount += 1
}

function bucketOut(bucket, extra = {}) {
  const byCurrency = [...bucket.knownCost.entries()]
    .filter(([, scaled]) => scaled !== 0n || bucket.knownCount > 0)
    .map(([currency, scaled]) => ({ currency, amount: formatScaled(scaled) }))
  const totalEntry = byCurrency.length === 1 ? byCurrency[0] : null
  return {
    ...extra,
    modelCalls: bucket.modelCalls,
    turns: bucket.turns.size,
    threadIds: [...bucket.threadIds].slice(0, 5),
    inputTokens: bucket.inputTokens,
    outputTokens: bucket.outputTokens,
    cacheReadTokens: bucket.cacheReadTokens,
    cacheWriteTokens: bucket.cacheWriteTokens,
    totalTokens: bucket.totalTokens,
    estimatedTotal: { byCurrency, amount: totalEntry?.amount ?? null, currency: totalEntry?.currency ?? null, mixedCurrency: byCurrency.length > 1 },
    knownCostCount: bucket.knownCount,
    unknownCount: bucket.unknownCount,
  }
}

/**
 * 三维聚合（纯函数）。events 可为 store.usageEvents 行（RuntimeEvent）或测试合成行。
 * 输出固定含 {estimatedTotal, unknownItems, note}；未知单价绝不算 0。
 */
export function aggregateUsage(events = [], { from = '', to = '', timezone = 'UTC' } = {}) {
  if (from && !validDate(from)) { const e = new Error('usage dates must be YYYY-MM-DD'); e.code = 'usage_invalid_date'; throw e }
  if (to && !validDate(to)) { const e = new Error('usage dates must be YYYY-MM-DD'); e.code = 'usage_invalid_date'; throw e }
  if (from && to && from > to) { const e = new Error('usage date range is reversed'); e.code = 'usage_invalid_range'; throw e }
  const formatter = formatterFor(timezone || 'UTC')
  const seen = new Set()
  const dayBuckets = new Map()
  const modelBuckets = new Map()
  const taskBuckets = new Map()
  const totals = newBucket()
  const unknownItems = []
  let duplicatesSkipped = 0
  let filteredOut = 0
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue
    const date = dateOfEvent(event, formatter)
    if (!date || (from && date < from) || (to && date > to)) { filteredOut += 1; continue }
    const key = dedupeKeyOf(event)
    if (seen.has(key)) { duplicatesSkipped += 1; continue }
    seen.add(key)
    const tokens = event.tokens && typeof event.tokens === 'object' ? event.tokens : {}
    const usage = event.usage && typeof event.usage === 'object' ? event.usage : {}
    const inputTokens = firstNumber(tokens.input, usage.promptTokens)
    const outputTokens = firstNumber(tokens.output, usage.completionTokens)
    const cacheReadTokens = firstNumber(tokens.cache?.read, usage.cachedTokens, usage.cacheHitTokens, usage.cacheReadTokens)
    const cacheWriteTokens = firstNumber(tokens.cache?.write, usage.cacheMissTokens, usage.cacheWriteTokens)
    // cacheRead 单列：total 只含 input + output，绝不把 cacheRead 再加进 total
    const totalTokens = inputTokens + outputTokens
    const usageKnown = event.usageKnown === true || usage.usageKnown === true
    const usagePartial = event.usagePartial === true || usage.usagePartial === true
    const estimated = event.estimatedCost && typeof event.estimatedCost === 'object' ? event.estimatedCost : null
    const hadAmount = estimated !== null && estimated.amount !== undefined && estimated.amount !== null
    let cost = null
    let unknownReason = null
    if (!usageKnown) unknownReason = 'usage_unknown'
    else if (usagePartial) unknownReason = 'usage_partial'
    else if (!hadAmount) unknownReason = 'price_unknown'
    else {
      const scaled = parseScaled(estimated.amount)
      const currency = typeof estimated.currency === 'string' ? estimated.currency.trim() : ''
      if (scaled === null) unknownReason = 'price_unknown'
      else if (!currency) unknownReason = 'currency_unknown'
      else cost = { scaled, currency }
    }
    const turnKey = event.turnId ?? event.chainId ?? event.threadId ?? null
    const row = { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens, cost, turnKey, threadId: event.threadId ?? null }
    const modelKey = modelKeyOf(event)
    const purpose = String(event.purpose ?? event.task ?? event.taskKind ?? event.modelRole ?? 'model')
    const dayBucket = dayBuckets.get(date) ?? newBucket()
    dayBuckets.set(date, dayBucket)
    addToBucket(dayBucket, row)
    const modelBucket = modelBuckets.get(modelKey) ?? newBucket()
    modelBuckets.set(modelKey, modelBucket)
    addToBucket(modelBucket, row)
    const taskBucket = taskBuckets.get(purpose) ?? newBucket()
    taskBuckets.set(purpose, taskBucket)
    addToBucket(taskBucket, row)
    addToBucket(totals, row)
    if (!cost) {
      unknownItems.push({
        key,
        at: date,
        model: modelKey,
        purpose,
        reason: unknownReason,
        sourceEntryId: event.sourceEntryId ?? null,
        // 未计入不提供金额字段（绝不显示 0）
      })
    }
  }
  const dates = [...dayBuckets.keys()].sort()
  const allDates = from && to ? [] : dates
  const day = (from && to
    ? (() => {
        const out = []
        let cursor = Date.parse(`${from}T00:00:00.000Z`)
        const end = Date.parse(`${to}T00:00:00.000Z`)
        for (let guard = 0; cursor <= end && guard < 366; guard += 1, cursor += 86_400_000)
          out.push(new Date(cursor).toISOString().slice(0, 10))
        return out
      })()
    : allDates
  ).map((date) => bucketOut(dayBuckets.get(date) ?? newBucket(), { date }))
  const model = [...modelBuckets.entries()]
    .map(([key, bucket]) => bucketOut(bucket, { model: key }))
    .sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model))
  const task = [...taskBuckets.entries()]
    .map(([purpose, bucket]) => bucketOut(bucket, { purpose, task: purpose }))
    .sort((a, b) => b.modelCalls - a.modelCalls || a.purpose.localeCompare(b.purpose))
  const totalsOut = bucketOut(totals)
  return {
    ok: true,
    from: from || dates[0] || '',
    to: to || dates.at(-1) || '',
    timezone: timezone || 'UTC',
    groups: { day, model, task },
    totals: { ...totalsOut, events: totals.modelCalls, duplicatesSkipped, filteredOut },
    estimatedTotal: totalsOut.estimatedTotal,
    unknownItems,
    unknownCount: unknownItems.length,
    note: USAGE_ANALYTICS_NOTE,
    billingNote: USAGE_BILLING_NOTE,
  }
}

/** 只读读取 runtime store usage 事件（与 store.usageEvents 同筛选：排除 document scope）。 */
export function readUsageEventsFromStore(dataDir) {
  const dbPath = join(dataDir ?? '', 'juscite.db')
  if (!dataDir || !existsSync(dbPath)) return null
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db.prepare(
      "SELECT e.payload FROM events e JOIN threads t ON t.id = e.thread_id WHERE e.kind = 'usage' AND (t.scope IS NULL OR t.scope <> 'document') ORDER BY e.thread_id, e.seq",
    ).all()
    const out = []
    for (const row of rows) {
      try { out.push(JSON.parse(row.payload)) } catch { /* 损坏行跳过（与 store 同口径） */ }
    }
    return out
  } catch {
    return null
  } finally {
    try { db?.close() } catch {}
  }
}

const normalizeOccupancyItem = (owner, entry) => {
  if (!entry || typeof entry !== 'object') return { owner, status: 'unknown', count: 0, items: [] }
  const status = ['available', 'unavailable', 'not_installed', 'degraded', 'unknown'].includes(entry.status) ? entry.status : 'available'
  const items = Array.isArray(entry.items) ? entry.items : []
  return {
    owner,
    status,
    count: items.length,
    items,
    ...(entry.message ? { message: entry.message } : {}),
    ...(entry.recovery ? { recovery: entry.recovery } : {}),
  }
}

/**
 * 任务占用（回合/视频/解析/索引 4 类）：并行读各 owner 现有状态，只组合不写状态。
 * readers: { turns, video, parse, index } 均返回 Promise<{status?, items:[...]}>。
 */
export async function taskOccupancy({ readers = {}, signal } = {}) {
  const owners = ['turns', 'video', 'parse', 'index']
  const results = await Promise.allSettled(owners.map(async (owner) => {
    const reader = readers[owner]
    if (typeof reader !== 'function') {
      return { owner, status: owner === 'video' ? 'not_installed' : 'unavailable', items: [], recovery: OWNER_RECOVERY[owner], message: `${owner} owner reader 未接线` }
    }
    const value = await reader({ signal })
    return normalizeOccupancyItem(owner, value)
  }))
  const rows = results.map((result, i) => {
    const owner = owners[i]
    if (result.status === 'fulfilled') return result.value
    const error = result.reason
    const code = error?.code ?? error?.status ?? ''
    const status = owner === 'video' || code === 404 || code === 'not_installed' || code === 'runtime_http_404' ? 'not_installed' : 'unavailable'
    return { owner, status, count: 0, items: [], message: error instanceof Error ? error.message : String(error), recovery: OWNER_RECOVERY[owner] }
  })
  const availableOwners = rows.filter((row) => row.status === 'available')
  return {
    ok: true,
    owners: rows,
    availableOwners: availableOwners.map((row) => row.owner),
    totalActive: availableOwners.reduce((sum, row) => sum + row.count, 0),
    note: '任务占用只读组合各 owner 现有状态；持久任务仍归原插件管理（视频任务在 video 页管理）。',
  }
}

const readinessEntry = (owner, state, extra = {}) => ({
  owner,
  state,
  missing: extra.missing ?? [],
  recovery: extra.recovery ?? '',
  ...(extra.details !== undefined ? { details: extra.details } : {}),
  ...(extra.wip !== undefined ? { wip: extra.wip } : {}),
})

/**
 * 就绪组合面：docs / knowledge / law-library / video / model。缺能力只降级对应项并给
 * owner + 恢复动作，整体 degraded；其余工作区仍可用；未配置模型不算整应用未就绪；
 * WIP video 未挂载显示 not_installed（不算三引擎已投放）。
 */
export function composeReadiness(input = {}) {
  const groups = []
  // docs：docs worker 环境真实状态（documentSkillEnvironment / /api/juscite-docs/environment）
  const docs = input.docs
  if (!docs) groups.push(readinessEntry('docs', 'unavailable', { missing: ['docs'], recovery: '挂载/恢复 docs 插件后刷新' }))
  else if (docs.ok === false || docs.state === 'unavailable' || docs.state === 'degraded') {
    const missing = Array.isArray(docs.missing) ? docs.missing : []
    groups.push(readinessEntry('docs', docs.state === 'degraded' ? 'degraded' : 'unavailable', {
      missing: missing.length ? missing : ['docs-worker'],
      recovery: docs.recovery || '修复文书 worker 运行环境（Office Python / 脚本）后重试',
      details: docs,
    }))
  } else groups.push(readinessEntry('docs', 'available', { details: docs }))
  // knowledge：材料索引 / 法库 capability（现知识库客户端状态面）
  const knowledge = input.knowledge
  if (!knowledge) groups.push(readinessEntry('knowledge', 'unavailable', { missing: ['knowledge'], recovery: '启动/恢复知识库 sidecar 与材料索引后刷新' }))
  else if (knowledge.ok === false || knowledge.state === 'unavailable' || knowledge.state === 'unready' || knowledge.ready === false) {
    groups.push(readinessEntry('knowledge', 'unavailable', { missing: ['knowledge-index'], recovery: knowledge.recovery || '启动/恢复知识库 sidecar 与材料索引后刷新', details: knowledge }))
  } else groups.push(readinessEntry('knowledge', 'available', { details: knowledge }))
  // law-library：禁用/缺失只降级对应项（法库不可用仅关闭核法用途，不阻文书编辑/案卷读）
  const law = input.lawLibrary
  if (!law) groups.push(readinessEntry('law-library', 'unavailable', { missing: ['law-mirror'], recovery: '启用/更新法库镜像后重试；法库不可用只关闭核法用途，不阻文书编辑与案卷读' }))
  else if (law.ok === false || law.enabled === false || law.state === 'unavailable' || law.state === 'disabled' || law.available === false) {
    groups.push(readinessEntry('law-library', 'unavailable', { missing: ['law-mirror'], recovery: law.recovery || '重新启用/更新法库镜像后重试；法库不可用只关闭核法用途，不阻文书编辑与案卷读', details: law }))
  } else groups.push(readinessEntry('law-library', 'available', { details: law }))
  // video：WIP video 未挂载 = not_installed
  const video = input.video
  if (!video || video.state === 'not_installed') {
    groups.push(readinessEntry('video', 'not_installed', { missing: ['video'], recovery: 'WIP video 未挂载（not_installed），不算三引擎已投放；不影响其他工作区', wip: true }))
  } else if (video.ok === false || video.state === 'unavailable' || video.state === 'degraded') {
    groups.push(readinessEntry('video', video.state === 'degraded' ? 'degraded' : 'unavailable', { missing: video.missing ?? ['video'], recovery: video.recovery || '检查 video 运行组件（ffmpeg/OCR/转写）后刷新', details: video }))
  } else groups.push(readinessEntry('video', 'available', { wip: true, details: video }))
  // model：未配置模型不算整应用未就绪
  const model = input.model
  if (!model || model.configured === false || model.state === 'unconfigured' || !model.primary) {
    groups.push(readinessEntry('model', 'unconfigured', { missing: ['model'], recovery: '在设置 > 模型中选择/配置主模型', details: model }))
  } else groups.push(readinessEntry('model', 'available', { details: model }))
  const blocking = groups.filter((g) => g.owner !== 'model' && ['unavailable', 'degraded', 'unknown'].includes(g.state))
  return {
    ok: true,
    state: blocking.length ? 'degraded' : 'available',
    degraded: blocking.length > 0,
    restUsable: true,
    groups,
    missing: blocking.flatMap((g) => g.missing.map((item) => ({ owner: g.owner, item, recovery: g.recovery }))),
    note: '缺能力只降级对应能力并给所属 owner + 恢复动作，其余工作区仍可用；未配置模型不等整应用未就绪；WIP video 未挂载显示 not_installed。',
  }
}

function defaultOccupancyReaders(loopback) {
  const pickItems = (rows, statuses) => (Array.isArray(rows) ? rows : []).filter((row) => row && statuses.includes(row.status))
    .map((row) => ({ id: row.id ?? row.turnId ?? null, status: row.status, title: row.title ?? row.fileName ?? row.caseId ?? undefined }))
  return {
    turns: async ({ signal } = {}) => {
      const data = await loopback('/v1/threads?limit=200', { method: 'GET', signal })
      const threads = Array.isArray(data?.threads) ? data.threads : []
      const items = []
      for (const thread of threads) {
        if (['running', 'queued'].includes(thread?.status)) items.push({ id: thread.id, status: thread.status, title: thread.title ?? undefined })
        for (const turn of Array.isArray(thread?.turns) ? thread.turns : []) {
          if (['running', 'queued'].includes(turn?.status)) items.push({ id: turn.id, status: turn.status, threadId: thread.id })
        }
      }
      return { status: 'available', items }
    },
    video: async ({ signal } = {}) => {
      try {
        const data = await loopback('/api/juscite-workspace/video/jobs', { method: 'GET', signal })
        return { status: 'available', items: pickItems(data?.jobs, ['running', 'queued', 'cancelling']) }
      } catch (error) {
        if (error?.status === 404 || error?.code === 'not_installed') return { status: 'not_installed', items: [], recovery: OWNER_RECOVERY.video, message: 'WIP video 未挂载' }
        throw error
      }
    },
    parse: async ({ signal } = {}) => {
      const data = await loopback('/api/juscite-workspace/materials/jobs', { method: 'GET', signal })
      const jobs = [...(Array.isArray(data?.jobs) ? data.jobs : []), ...(Array.isArray(data?.ocrJobs) ? data.ocrJobs : [])]
      return { status: 'available', items: pickItems(jobs, ['queued', 'running', 'parsing', 'extracting', 'ocr']) }
    },
    index: async ({ signal } = {}) => {
      try {
        const data = await loopback('/api/juscite-knowledge/status', { method: 'POST', body: {}, signal })
        if (data?.ok === false) return { status: 'unavailable', items: [], recovery: OWNER_RECOVERY.index, message: String(data?.error ?? 'knowledge_unavailable') }
        return { status: 'available', items: (Array.isArray(data?.jobs) ? data.jobs : []).filter((row) => ['running', 'queued', 'pending'].includes(row?.status)).map((row) => ({ id: row.id ?? null, status: row.status })) }
      } catch (error) {
        return { status: 'unavailable', items: [], recovery: OWNER_RECOVERY.index, message: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}

/**
 * 挂载 /api/juscite-workspace/usage/{analytics,task-occupancy}。
 * deps: { dataDir, loopback, occupancyReaders?, readEvents? }
 */
export function mountUsageAnalytics(ctx, { dataDir, loopback, occupancyReaders, readEvents } = {}) {
  const root = dataDir ?? process.env.JUSCITE_DATA_DIR
  const readEventsDefault = typeof readEvents === 'function'
    ? readEvents
    : () => readUsageEventsFromStore(root)
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/usage${suffix}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        const status = error?.code === 'usage_invalid_date' || error?.code === 'usage_invalid_range' || error?.code === 'usage_invalid_timezone' ? 400 : (error?.status ?? 500)
        return json({ ok: false, error: error?.code ?? error?.name ?? 'usage_failed', message: error instanceof Error ? error.message : String(error) }, status)
      }
    },
  }))
  route('/analytics', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url)
    const events = readEventsDefault()
    if (events === null || events === undefined) return json({ ok: false, error: 'usage_ledger_unavailable', message: 'usage 主账不可读（runtime store 未就绪）' }, 503)
    return json(aggregateUsage(events, {
      from: url.searchParams.get('from') ?? '',
      to: url.searchParams.get('to') ?? '',
      timezone: url.searchParams.get('timezone') ?? 'UTC',
    }))
  })
  route('/task-occupancy', ['GET', 'HEAD'], async (request) => {
    const readers = occupancyReaders ?? defaultOccupancyReaders(loopback)
    return json(await taskOccupancy({ readers, signal: request.signal }))
  })
  return { aggregateUsage, taskOccupancy }
}
