// ── P13-W06（A1123 用量分析视图 / A0894 就绪组合辅助）──
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DATE_RE, isRecord } from './lib/shared.js'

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
  if (typeof amount === 'number') { if (!Number.isFinite(amount)) return null; amount = amount.toFixed(SCALE + 2) }
  if (typeof amount !== 'string') return null
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim())
  if (!match) return null
  const [, sign, whole, fraction = ''] = match
  const value = fraction.length <= SCALE
    ? BigInt(whole) * SCALE_FACTOR + BigInt((fraction + '0'.repeat(SCALE)).slice(0, SCALE))
    : BigInt(whole) * SCALE_FACTOR + BigInt(fraction.slice(0, SCALE)) + (fraction[SCALE] >= '5' ? 1n : 0n)
  return sign === '-' ? -value : value
}

function formatScaled(scaled) {
  const negative = scaled < 0n, abs = negative ? -scaled : scaled
  return `${negative ? '-' : ''}${abs / SCALE_FACTOR}.${(abs % SCALE_FACTOR).toString().padStart(SCALE, '0')}`
}

const firstNumber = (...values) => values.find((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0) ?? 0

function formatterFor(timezone) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }) }
  catch { throw Object.assign(new Error('unsupported usage timezone'), { code: 'usage_invalid_timezone' }) }
}

function dateOfEvent(event, formatter) {
  const raw = event?.timestamp ?? event?.createdAt ?? event?.created_at
  const ms = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw ? Date.parse(raw) : NaN)
  return Number.isFinite(ms) ? formatter.format(new Date(ms)) : ''
}

function validDate(value) {
  if (!DATE_RE.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** 用量事件去重键：优先 sourceEntryId+purpose；缺省用 thread/turn/step/role 稳定键。 */
export function dedupeKeyOf(event) {
  if (event?.sourceEntryId != null && event?.purpose != null) return `src\u0000${event.sourceEntryId}\u0000${event.purpose}`
  return `evt\u0000${event?.threadId ?? ''}\u0000${event?.turnId ?? event?.chainId ?? ''}\u0000${event?.stepIndex ?? event?.seq ?? ''}\u0000${event?.modelRole ?? ''}`
}

function modelKeyOf(event) {
  const modelId = String(event?.modelId ?? '')
  if (event?.provider && modelId) return `${event.provider}/${modelId}`
  return (typeof event?.model === 'string' && event.model) || modelId || 'unknown'
}

const newBucket = () => ({
  modelCalls: 0, turns: new Set(), threadIds: new Set(), inputTokens: 0, outputTokens: 0,
  cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, knownCost: new Map(), unknownCount: 0, knownCount: 0,
})

function addToBucket(bucket, row) {
  bucket.modelCalls += 1
  if (row.turnKey) bucket.turns.add(row.turnKey)
  if (row.threadId) bucket.threadIds.add(row.threadId)
  bucket.inputTokens += row.inputTokens; bucket.outputTokens += row.outputTokens
  bucket.cacheReadTokens += row.cacheReadTokens; bucket.cacheWriteTokens += row.cacheWriteTokens
  bucket.totalTokens += row.totalTokens
  if (row.cost) {
    bucket.knownCount += 1
    bucket.knownCost.set(row.cost.currency, (bucket.knownCost.get(row.cost.currency) ?? 0n) + row.cost.scaled)
  } else bucket.unknownCount += 1
}

function bucketOut(bucket, extra = {}) {
  const byCurrency = [...bucket.knownCost.entries()].filter(([, s]) => s !== 0n || bucket.knownCount > 0)
    .map(([currency, scaled]) => ({ currency, amount: formatScaled(scaled) }))
  const totalEntry = byCurrency.length === 1 ? byCurrency[0] : null
  return {
    ...extra, modelCalls: bucket.modelCalls, turns: bucket.turns.size, threadIds: [...bucket.threadIds].slice(0, 5),
    inputTokens: bucket.inputTokens, outputTokens: bucket.outputTokens, cacheReadTokens: bucket.cacheReadTokens,
    cacheWriteTokens: bucket.cacheWriteTokens, totalTokens: bucket.totalTokens,
    estimatedTotal: { byCurrency, amount: totalEntry?.amount ?? null, currency: totalEntry?.currency ?? null, mixedCurrency: byCurrency.length > 1 },
    knownCostCount: bucket.knownCount, unknownCount: bucket.unknownCount,
  }
}

function extractEventRow(event) {
  const tokens = isRecord(event.tokens) ? event.tokens : {}
  const usage = isRecord(event.usage) ? event.usage : {}
  const inputTokens = firstNumber(tokens.input, usage.promptTokens)
  const outputTokens = firstNumber(tokens.output, usage.completionTokens)
  const cacheReadTokens = firstNumber(tokens.cache?.read, usage.cachedTokens, usage.cacheHitTokens, usage.cacheReadTokens)
  const cacheWriteTokens = firstNumber(tokens.cache?.write, usage.cacheMissTokens, usage.cacheWriteTokens)
  const usageKnown = event.usageKnown === true || usage.usageKnown === true
  const usagePartial = event.usagePartial === true || usage.usagePartial === true
  const estimated = isRecord(event.estimatedCost) ? event.estimatedCost : null
  let cost = null, unknownReason = null
  if (!usageKnown) unknownReason = 'usage_unknown'
  else if (usagePartial) unknownReason = 'usage_partial'
  else if (!estimated || estimated.amount == null) unknownReason = 'price_unknown'
  else {
    const scaled = parseScaled(estimated.amount)
    const currency = typeof estimated.currency === 'string' ? estimated.currency.trim() : ''
    if (scaled === null) unknownReason = 'price_unknown'
    else if (!currency) unknownReason = 'currency_unknown'
    else cost = { scaled, currency }
  }
  return {
    row: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens: inputTokens + outputTokens, cost, turnKey: event.turnId ?? event.chainId ?? event.threadId ?? null, threadId: event.threadId ?? null },
    unknownReason,
  }
}

function expandDateRange(from, to, fallbackDates) {
  if (!from || !to) return fallbackDates
  const out = []
  let cursor = Date.parse(`${from}T00:00:00.000Z`)
  const end = Date.parse(`${to}T00:00:00.000Z`)
  for (let guard = 0; cursor <= end && guard < 366; guard += 1, cursor += 86_400_000) out.push(new Date(cursor).toISOString().slice(0, 10))
  return out
}

/** 三维聚合（纯函数）。输出固定含 {estimatedTotal, unknownItems, note}；未知单价绝不算 0。 */
export function aggregateUsage(events = [], { from = '', to = '', timezone = 'UTC' } = {}) {
  if ((from && !validDate(from)) || (to && !validDate(to))) throw Object.assign(new Error('usage dates must be YYYY-MM-DD'), { code: 'usage_invalid_date' })
  if (from && to && from > to) throw Object.assign(new Error('usage date range is reversed'), { code: 'usage_invalid_range' })
  const formatter = formatterFor(timezone || 'UTC')
  const seen = new Set(), dayBuckets = new Map(), modelBuckets = new Map(), taskBuckets = new Map()
  const totals = newBucket(), unknownItems = []
  let duplicatesSkipped = 0, filteredOut = 0
  const touch = (map, k) => (map.has(k) ? map.get(k) : (map.set(k, newBucket()), map.get(k)))
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue
    const date = dateOfEvent(event, formatter)
    if (!date || (from && date < from) || (to && date > to)) { filteredOut += 1; continue }
    const key = dedupeKeyOf(event)
    if (seen.has(key)) { duplicatesSkipped += 1; continue }
    seen.add(key)
    const { row, unknownReason } = extractEventRow(event)
    const modelKey = modelKeyOf(event)
    const purpose = String(event.purpose ?? event.task ?? event.taskKind ?? event.modelRole ?? 'model')
    addToBucket(touch(dayBuckets, date), row)
    addToBucket(touch(modelBuckets, modelKey), row)
    addToBucket(touch(taskBuckets, purpose), row)
    addToBucket(totals, row)
    if (!row.cost) unknownItems.push({ key, at: date, model: modelKey, purpose, reason: unknownReason, sourceEntryId: event.sourceEntryId ?? null })
  }
  const dates = [...dayBuckets.keys()].sort()
  const day = expandDateRange(from, to, dates).map((date) => bucketOut(dayBuckets.get(date) ?? newBucket(), { date }))
  const model = [...modelBuckets.entries()].map(([k, b]) => bucketOut(b, { model: k })).sort((a, b) => b.totalTokens - a.totalTokens || a.model.localeCompare(b.model))
  const task = [...taskBuckets.entries()].map(([purpose, b]) => bucketOut(b, { purpose, task: purpose })).sort((a, b) => b.modelCalls - a.modelCalls || a.purpose.localeCompare(b.purpose))
  const totalsOut = bucketOut(totals)
  return {
    ok: true, from: from || dates[0] || '', to: to || dates.at(-1) || '', timezone: timezone || 'UTC',
    groups: { day, model, task }, totals: { ...totalsOut, events: totals.modelCalls, duplicatesSkipped, filteredOut },
    estimatedTotal: totalsOut.estimatedTotal, unknownItems, unknownCount: unknownItems.length,
    note: USAGE_ANALYTICS_NOTE, billingNote: USAGE_BILLING_NOTE,
  }
}

/** 只读读取 runtime store usage 事件（排除 document scope）。 */
export function readUsageEventsFromStore(dataDir) {
  const dbPath = join(dataDir ?? '', 'juscite.db')
  if (!dataDir || !existsSync(dbPath)) return null
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const rows = db.prepare("SELECT e.payload FROM events e JOIN threads t ON t.id = e.thread_id WHERE e.kind = 'usage' AND (t.scope IS NULL OR t.scope <> 'document') ORDER BY e.thread_id, e.seq").all()
    const out = []
    for (const row of rows) { try { out.push(JSON.parse(row.payload)) } catch {} }
    return out
  } catch { return null }
  finally { try { db?.close() } catch {} }
}

const normalizeOccupancyItem = (owner, entry) => {
  if (!entry || typeof entry !== 'object') return { owner, status: 'unknown', count: 0, items: [] }
  const status = ['available', 'unavailable', 'not_installed', 'degraded', 'unknown'].includes(entry.status) ? entry.status : 'available'
  const items = Array.isArray(entry.items) ? entry.items : []
  return { owner, status, count: items.length, items, ...(entry.message ? { message: entry.message } : {}), ...(entry.recovery ? { recovery: entry.recovery } : {}) }
}

export async function taskOccupancy({ readers = {}, signal } = {}) {
  const owners = ['turns', 'video', 'parse', 'index']
  const results = await Promise.allSettled(owners.map(async (owner) => {
    const reader = readers[owner]
    if (typeof reader !== 'function') return { owner, status: owner === 'video' ? 'not_installed' : 'unavailable', items: [], recovery: OWNER_RECOVERY[owner], message: `${owner} owner reader 未接线` }
    return normalizeOccupancyItem(owner, await reader({ signal }))
  }))
  const rows = results.map((result, i) => {
    const owner = owners[i]
    if (result.status === 'fulfilled') return result.value
    const err = result.reason, code = err?.code ?? err?.status ?? ''
    const status = owner === 'video' || code === 404 || code === 'not_installed' || code === 'runtime_http_404' ? 'not_installed' : 'unavailable'
    return { owner, status, count: 0, items: [], message: err instanceof Error ? err.message : String(err), recovery: OWNER_RECOVERY[owner] }
  })
  const availableOwners = rows.filter((r) => r.status === 'available')
  return {
    ok: true, owners: rows, availableOwners: availableOwners.map((r) => r.owner),
    totalActive: availableOwners.reduce((sum, r) => sum + r.count, 0),
    note: '任务占用只读组合各 owner 现有状态；持久任务仍归原插件管理（视频任务在 video 页管理）。',
  }
}

const readinessEntry = (owner, state, extra = {}) => ({
  owner, state, missing: extra.missing ?? [], recovery: extra.recovery ?? '',
  ...(extra.details !== undefined ? { details: extra.details } : {}),
  ...(extra.wip !== undefined ? { wip: extra.wip } : {}),
})

export function composeReadiness(input = {}) {
  const { docs, knowledge, lawLibrary: law, video, model } = input
  const groups = [
    !docs ? readinessEntry('docs', 'unavailable', { missing: ['docs'], recovery: '挂载/恢复 docs 插件后刷新' })
      : (docs.ok === false || docs.state === 'unavailable' || docs.state === 'degraded')
        ? readinessEntry('docs', docs.state === 'degraded' ? 'degraded' : 'unavailable', { missing: Array.isArray(docs.missing) && docs.missing.length ? docs.missing : ['docs-worker'], recovery: docs.recovery || '修复文书 worker 运行环境（Office Python / 脚本）后重试', details: docs })
        : readinessEntry('docs', 'available', { details: docs }),
    !knowledge ? readinessEntry('knowledge', 'unavailable', { missing: ['knowledge'], recovery: '启动/恢复知识库 sidecar 与材料索引后刷新' })
      : (knowledge.ok === false || knowledge.state === 'unavailable' || knowledge.state === 'unready' || knowledge.ready === false)
        ? readinessEntry('knowledge', 'unavailable', { missing: ['knowledge-index'], recovery: knowledge.recovery || '启动/恢复知识库 sidecar 与材料索引后刷新', details: knowledge })
        : readinessEntry('knowledge', 'available', { details: knowledge }),
    !law ? readinessEntry('law-library', 'unavailable', { missing: ['law-mirror'], recovery: '启用/更新法库镜像后重试；法库不可用只关闭核法用途，不阻文书编辑与案卷读' })
      : (law.ok === false || law.enabled === false || law.state === 'unavailable' || law.state === 'disabled' || law.available === false)
        ? readinessEntry('law-library', 'unavailable', { missing: ['law-mirror'], recovery: law.recovery || '重新启用/更新法库镜像后重试；法库不可用只关闭核法用途，不阻文书编辑与案卷读', details: law })
        : readinessEntry('law-library', 'available', { details: law }),
    (!video || video.state === 'not_installed')
      ? readinessEntry('video', 'not_installed', { missing: ['video'], recovery: 'WIP video 未挂载（not_installed），不算三引擎已投放；不影响其他工作区', wip: true })
      : (video.ok === false || video.state === 'unavailable' || video.state === 'degraded')
        ? readinessEntry('video', video.state === 'degraded' ? 'degraded' : 'unavailable', { missing: video.missing ?? ['video'], recovery: video.recovery || '检查 video 运行组件（ffmpeg/OCR/转写）后刷新', details: video })
        : readinessEntry('video', 'available', { wip: true, details: video }),
    (!model || model.configured === false || model.state === 'unconfigured' || !model.primary)
      ? readinessEntry('model', 'unconfigured', { missing: ['model'], recovery: '在设置 > 模型中选择/配置主模型', details: model })
      : readinessEntry('model', 'available', { details: model }),
  ]
  const blocking = groups.filter((g) => g.owner !== 'model' && ['unavailable', 'degraded', 'unknown'].includes(g.state))
  return {
    ok: true, state: blocking.length ? 'degraded' : 'available', degraded: blocking.length > 0, restUsable: true, groups,
    missing: blocking.flatMap((g) => g.missing.map((item) => ({ owner: g.owner, item, recovery: g.recovery }))),
    note: '缺能力只降级对应能力并给所属 owner + 恢复动作，其余工作区仍可用；未配置模型不等整应用未就绪；WIP video 未挂载显示 not_installed。',
  }
}

function defaultOccupancyReaders(loopback) {
  const pickItems = (rows, statuses) => (Array.isArray(rows) ? rows : []).filter((r) => r && statuses.includes(r.status))
    .map((r) => ({ id: r.id ?? r.turnId ?? null, status: r.status, title: r.title ?? r.fileName ?? r.caseId ?? undefined }))
  return {
    turns: async ({ signal } = {}) => {
      const items = []
      for (const thread of (await loopback('/v1/threads?limit=200', { method: 'GET', signal }))?.threads ?? []) {
        if (['running', 'queued'].includes(thread?.status)) items.push({ id: thread.id, status: thread.status, title: thread.title ?? undefined })
        for (const turn of Array.isArray(thread?.turns) ? thread.turns : []) {
          if (['running', 'queued'].includes(turn?.status)) items.push({ id: turn.id, status: turn.status, threadId: thread.id })
        }
      }
      return { status: 'available', items }
    },
    video: async ({ signal } = {}) => {
      try { return { status: 'available', items: pickItems((await loopback('/api/juscite-workspace/video/jobs', { method: 'GET', signal }))?.jobs, ['running', 'queued', 'cancelling']) } }
      catch (err) {
        if (err?.status === 404 || err?.code === 'not_installed') return { status: 'not_installed', items: [], recovery: OWNER_RECOVERY.video, message: 'WIP video 未挂载' }
        throw err
      }
    },
    parse: async ({ signal } = {}) => {
      const data = await loopback('/api/juscite-workspace/materials/jobs', { method: 'GET', signal })
      return { status: 'available', items: pickItems([...(data?.jobs ?? []), ...(data?.ocrJobs ?? [])], ['queued', 'running', 'parsing', 'extracting', 'ocr']) }
    },
    index: async ({ signal } = {}) => {
      try {
        const data = await loopback('/api/juscite-knowledge/status', { method: 'POST', body: {}, signal })
        if (data?.ok === false) return { status: 'unavailable', items: [], recovery: OWNER_RECOVERY.index, message: String(data?.error ?? 'knowledge_unavailable') }
        return { status: 'available', items: (data?.jobs ?? []).filter((r) => ['running', 'queued', 'pending'].includes(r?.status)).map((r) => ({ id: r.id ?? null, status: r.status })) }
      } catch (err) { return { status: 'unavailable', items: [], recovery: OWNER_RECOVERY.index, message: err instanceof Error ? err.message : String(err) } }
    },
  }
}

export function mountUsageAnalytics(ctx, { dataDir, loopback, occupancyReaders, readEvents } = {}) {
  const root = dataDir ?? process.env.JUSCITE_DATA_DIR
  const readEventsDefault = typeof readEvents === 'function' ? readEvents : () => readUsageEventsFromStore(root)
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/usage${suffix}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return await handler(request) } catch (error) {
        const bad = ['usage_invalid_date', 'usage_invalid_range', 'usage_invalid_timezone'].includes(error?.code)
        return json({ ok: false, error: error?.code ?? error?.name ?? 'usage_failed', message: error instanceof Error ? error.message : String(error) }, bad ? 400 : (error?.status ?? 500))
      }
    },
  }))
  route('/analytics', ['GET', 'HEAD'], async (request) => {
    const url = new URL(request.url), events = readEventsDefault()
    if (events == null) return json({ ok: false, error: 'usage_ledger_unavailable', message: 'usage 主账不可读（runtime store 未就绪）' }, 503)
    return json(aggregateUsage(events, { from: url.searchParams.get('from') ?? '', to: url.searchParams.get('to') ?? '', timezone: url.searchParams.get('timezone') ?? 'UTC' }))
  })
  route('/task-occupancy', ['GET', 'HEAD'], async (request) => json(await taskOccupancy({ readers: occupancyReaders ?? defaultOccupancyReaders(loopback), signal: request.signal })))
  return { aggregateUsage, taskOccupancy }
}
