/**
 * Juscite butler — 只读巡检报告与续期投影（K0247 / U0164；主审改口 2026-12-13）。
 *
 * 全部为纯函数 + 表行校验：
 * - K0247 续期只读简报：从用户已录并确认的续期台账行投影合同、签署原文锚点、
 *   cancel-by、负责人；按 0–13 / 14–44 / 45–89 天分桶（缺日期单列、过期单列、
 *   90 天以外不入桶）；无事项且仅已成功读取且未过旧才出全清；读取失败/未授权
 *   与全清明确区分；最近同步 >30 天标过旧且不出全清；不自动连私有 CLM/不自动
 *   续约/取消/建日历。
 * - U0164 巡检报告：VDR 本地清单差量（水位只在上次成功且完整的读取后推进，
 *   第一次成功扫描只建基线，第二次只报新增；失败/未授权/不完整不推进水位，
 *   重跑不重报）；技能目录只比较本地已装/可装（不联网）；商业复盘一次性例外
 *   标签入历史但排除统计；雇佣只用已核期限与实际工时（无数据输出待核/停跑，
 *   不落默认工时）；launch 默认 30 天为可见可改参数；reg 只生成 policy-diff
 *   草稿不改制度；playbook 只发布拟议稿。
 *
 * @module patrol-reports
 */

export const RENEWAL_BUCKET_DEFS = Object.freeze([
  Object.freeze({ id: '0-13', label: '0–13 天（即时）', min: 0, max: 13 }),
  Object.freeze({ id: '14-44', label: '14–44 天', min: 14, max: 44 }),
  Object.freeze({ id: '45-89', label: '45–89 天', min: 45, max: 89 }),
])

export const RENEWAL_STALE_DAYS = 30

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 真实日历日校验（ISO 形 + 月日存在；2026-02-30 不放行）。 */
export function validDateString(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/** 两个 'YYYY-MM-DD' 的 UTC 日历天数差（to − from）。 */
export function dayDiff(toIso, fromIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000)
}

/** ISO 周键（'YYYY-Www'）：周报去重键。 */
export function isoWeekKeyOf(today) {
  if (!validDateString(today)) throw new Error(`invalid date: ${String(today)}`)
  const date = new Date(`${today}T00:00:00Z`)
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((date - yearStart) / 86_400_000) + 1) / 7)
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function failureStatus(readError) {
  const code = typeof readError === 'object' && readError !== null ? (readError.code ?? readError.status) : readError
  if (code === 'unauthorized' || code === 'forbidden' || Number(code) === 401 || Number(code) === 403) return 'unauthorized'
  return 'read_failed'
}

/**
 * K0247 续期只读投影（纯函数）。
 * @param {Array<object>} rows 已确认台账行。
 * @param {{today: string, lastSyncAt?: number|null, readError?: unknown, staleDays?: number, nowMs?: number|null}} options
 */
export function buildRenewalBrief(rows, { today, lastSyncAt = null, readError = null, staleDays = RENEWAL_STALE_DAYS, nowMs = null } = {}) {
  const emptyBuckets = () => ({ '0-13': [], '14-44': [], '45-89': [] })
  if (!validDateString(today)) {
    return buildRenewalBrief([], { today: '1970-01-01', readError: 'today 非法（YYYY-MM-DD）' })
  }
  if (readError !== null && readError !== undefined) {
    const status = failureStatus(readError)
    return {
      ok: false, status, error: String(readError?.message ?? readError), today,
      allClear: false, stale: false, buckets: emptyBuckets(), missingDate: [], overdue: [], outOfRange: [],
      ipRenewal: { grace: [], lapsed: [] }, total: 0, counts: { '0-13': 0, '14-44': 0, '45-89': 0, missingDate: 0, overdue: 0, outOfRange: 0 },
      lastSyncAt: lastSyncAt ?? null, staleDays,
    }
  }
  if (!Array.isArray(rows)) {
    return buildRenewalBrief([], { today, readError: '续期台账读取结果不是数组', lastSyncAt, staleDays })
  }
  const buckets = emptyBuckets()
  const missingDate = [], overdue = [], outOfRange = []
  const ipRenewal = { grace: [], lapsed: [] }
  let total = 0
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || raw.confirmed === false) continue
    total += 1
    const kind = raw.kind === 'ip' ? 'ip' : 'contract'
    const item = {
      id: String(raw.id ?? raw.ledgerId ?? ''),
      taskId: typeof raw.taskId === 'string' && raw.taskId !== '' ? raw.taskId : null,
      caseId: typeof raw.caseId === 'string' ? raw.caseId : '',
      contract: typeof raw.contract === 'string' ? raw.contract : '',
      anchor: typeof raw.anchor === 'string' ? raw.anchor : '',
      cancelBy: typeof raw.cancelBy === 'string' ? raw.cancelBy : null,
      owner: typeof raw.owner === 'string' ? raw.owner : '',
      kind,
    }
    if (!validDateString(item.cancelBy)) {
      missingDate.push({ ...item, daysUntil: null, bucket: null })
      continue
    }
    const days = dayDiff(item.cancelBy, today)
    const graceUntil = typeof raw.graceUntil === 'string' && validDateString(raw.graceUntil) ? raw.graceUntil : null
    let ipState = null
    if (kind === 'ip') {
      if (graceUntil !== null && today > graceUntil) ipState = 'lapsed'
      else if (days < 0) ipState = 'grace'
      else if (graceUntil !== null && days < 0) ipState = 'grace'
    }
    const withDays = { ...item, daysUntil: days }
    if (ipState === 'grace') ipRenewal.grace.push({ ...withDays, graceUntil, state: 'grace' })
    else if (ipState === 'lapsed') ipRenewal.lapsed.push({ ...withDays, graceUntil, state: 'lapsed' })
    if (days < 0) {
      overdue.push({ ...withDays, bucket: 'overdue' })
      continue
    }
    const bucket = RENEWAL_BUCKET_DEFS.find((row) => days >= row.min && days <= row.max)
    if (bucket) buckets[bucket.id].push({ ...withDays, bucket: bucket.id })
    else outOfRange.push({ ...withDays, bucket: null })
  }
  const clock = Number.isFinite(nowMs) ? Number(nowMs) : Date.parse(`${today}T00:00:00Z`)
  const stale = lastSyncAt !== null && lastSyncAt !== undefined && Number.isFinite(Number(lastSyncAt))
    && (clock - Number(lastSyncAt)) > staleDays * 86_400_000
  const allClear = total === 0 && stale === false
  return {
    ok: true, status: 'ok', today, buckets, missingDate, overdue, outOfRange, ipRenewal, total,
    stale, staleDays, lastSyncAt: lastSyncAt ?? null, allClear,
    counts: {
      '0-13': buckets['0-13'].length, '14-44': buckets['14-44'].length, '45-89': buckets['45-89'].length,
      missingDate: missingDate.length, overdue: overdue.length, outOfRange: outOfRange.length,
    },
  }
}

/** 商业复盘/专项标签：一次性例外入历史但排除统计（不自动改规则）。 */
export function buildSpecialReview(tags = []) {
  const rows = (Array.isArray(tags) ? tags : []).filter((tag) => tag && typeof tag === 'object')
  const history = [...rows].sort((a, b) => Number(b.confirmedAt ?? 0) - Number(a.confirmedAt ?? 0))
  const exceptions = history.filter((tag) => tag.exception === true)
  const counted = history.filter((tag) => tag.exception !== true)
  return {
    history,
    stats: { total: history.length, exceptions: exceptions.length, counted: counted.length },
    excludedFromStats: exceptions.map((tag) => tag.id),
  }
}

/** playbook 只发布拟议稿；一次性例外不进入拟议统计。 */
export function buildPlaybookProposals(tags = []) {
  const rows = (Array.isArray(tags) ? tags : []).filter((tag) => tag && typeof tag === 'object')
  const counted = rows.filter((tag) => tag.exception !== true)
  return {
    status: 'proposed_only', published: false,
    proposalCount: counted.length,
    proposals: counted.map((tag) => ({ tagId: tag.id, taskId: tag.taskId ?? null, label: String(tag.label ?? ''), status: 'proposed' })),
    excludedExceptions: rows.length - counted.length,
  }
}

/** reg / policy-diff：只生成草稿，不改制度。 */
export function buildPolicyDiffDraft(items = []) {
  const rows = Array.isArray(items) ? items : []
  return {
    status: 'draft_only', applied: false, count: rows.length,
    policyDiffDraft: rows.map((item) => ({
      id: item?.id ?? null,
      title: String(item?.title ?? ''),
      proposedChange: String(item?.proposedChange ?? item?.change ?? ''),
      status: 'draft',
    })),
    note: '沿 U0165 配方只生成 policy-diff 草稿，不改制度',
  }
}

/** 雇佣：只用已核期限与实际工时单位；无数据输出待核/停跑，不落默认 40 小时。 */
export function evaluateEmployment(records = []) {
  const rows = Array.isArray(records) ? records : []
  return rows.map((record) => {
    const id = typeof record?.id === 'string' ? record.id : String(record?.id ?? '')
    const source = typeof record?.source === 'string' ? record.source : ''
    const responsible = typeof record?.responsible === 'string' ? record.responsible : ''
    const term = record?.verifiedTerm
    const verified = term && typeof term === 'object' && validDateString(term.start) && validDateString(term.end) && term.end >= term.start
    if (!verified) {
      return { id, source, responsible, status: 'pending_verification', reason: '缺少已核期限与责任人，不按默认工时推算' }
    }
    const hours = Array.isArray(record?.actualHours)
      ? record.actualHours.filter((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0)
      : []
    if (hours.length === 0) {
      return { id, source, responsible, status: 'stopped', reason: '无实际工时数据，停跑且不落默认工时', verifiedTerm: { start: term.start, end: term.end } }
    }
    return {
      id, source, responsible, status: 'computed', verifiedTerm: { start: term.start, end: term.end },
      actualHours: hours, actualHoursTotal: hours.reduce((sum, value) => sum + value, 0), defaultAssumed: false,
    }
  })
}

/** 技能目录比较：只读本地已装/可装，不联网不自动更新。 */
export function buildSkillsComparison(skills = []) {
  const rows = (Array.isArray(skills) ? skills : []).filter((row) => row && typeof row === 'object')
  const installed = rows.filter((row) => row.installed === true || row.enabled === true)
  const installable = rows.filter((row) => row.installed !== true && (row.installable === true || row.available === true || row.source === 'market' || row.source === 'catalog'))
  const idsOf = (list) => list.map((row) => String(row.id ?? row.name ?? '')).filter((id) => id !== '')
  return {
    network: false, total: rows.length,
    installed: installed.length, installable: installable.length,
    installedIds: idsOf(installed), installableIds: idsOf(installable),
    updatesApplied: 0,
  }
}

/**
 * VDR 本地清单差量：第一次成功读取只建基线（不报旧项）；后续只报未见过的
 * 新增项；失败/不完整调用方不得调用本函数（不推进水位）。
 */
export function diffVdrInventory(previous, items) {
  const seen = new Set(Array.isArray(previous?.seenIds) ? previous.seenIds : [])
  const normalized = (Array.isArray(items) ? items : [])
    .filter((item) => item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim() !== '')
    .map((item) => ({
      id: item.id.trim(),
      category: typeof item.category === 'string' && item.category.trim() !== '' ? item.category.trim() : '未分类',
      priority: typeof item.priority === 'string' && item.priority.trim() !== '' ? item.priority.trim() : 'normal',
      due: typeof item.due === 'string' && item.due.trim() !== '' ? item.due.trim() : null,
    }))
  const hasBaseline = previous !== null && previous !== undefined && Array.isArray(previous?.seenIds)
  const newItems = hasBaseline ? normalized.filter((item) => !seen.has(item.id)) : []
  const nextSeenIds = [...new Set([...seen, ...normalized.map((item) => item.id)])]
  const categories = {}
  for (const item of newItems) categories[item.category] = (categories[item.category] || 0) + 1
  const highPriority = newItems.filter((item) => item.priority === 'high')
  const due = newItems.filter((item) => item.due !== null)
  return {
    baseline: !hasBaseline, scannedCount: normalized.length,
    newItems, newCount: newItems.length, categories,
    highPriorityCount: highPriority.length, highPriority, due,
    nextSeenIds,
  }
}

/* ---------------------------------------------- storageDomain 表行校验 ---- */

function assertObject(value, table) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${table} row must be an object`)
}

export function parseLedgerRow(value) {
  assertObject(value, 'renewal_ledger')
  const row = value
  if (typeof row.id !== 'string' || row.id === '') throw new Error('renewal_ledger.id 缺失')
  if (!(row.taskId === null || typeof row.taskId === 'string')) throw new Error('renewal_ledger.taskId 应为 null 或字符串')
  if (typeof row.caseId !== 'string') throw new Error('renewal_ledger.caseId 应为字符串')
  if (typeof row.contract !== 'string' || row.contract.trim() === '') throw new Error('renewal_ledger.contract 不能为空')
  if (typeof row.anchor !== 'string' || row.anchor.trim() === '') throw new Error('renewal_ledger.anchor 不能为空')
  if (!validDateString(row.cancelBy)) throw new Error('renewal_ledger.cancelBy 应为有效 YYYY-MM-DD')
  if (typeof row.owner !== 'string') throw new Error('renewal_ledger.owner 应为字符串')
  if (!['contract', 'ip'].includes(row.kind)) throw new Error('renewal_ledger.kind 应为 contract/ip')
  if (row.graceUntil !== undefined && row.graceUntil !== null && !validDateString(row.graceUntil)) throw new Error('renewal_ledger.graceUntil 应为有效 YYYY-MM-DD')
  if (row.confirmed !== undefined && row.confirmed !== true) throw new Error('renewal_ledger 只收人工确认行')
  if (typeof row.confirmedBy !== 'string' || typeof row.confirmedAt !== 'number') throw new Error('renewal_ledger 缺人工确认记录')
  return row
}

export function parseRenewalState(value) {
  assertObject(value, 'renewal_state')
  const row = value
  if (!(row.lastSyncAt === null || (typeof row.lastSyncAt === 'number' && Number.isFinite(row.lastSyncAt)))) throw new Error('renewal_state.lastSyncAt 应为 null 或数字')
  if (!(row.lastWeekKey === null || typeof row.lastWeekKey === 'string')) throw new Error('renewal_state.lastWeekKey 应为 null 或字符串')
  return row
}

export function parseVdrSnapshot(value) {
  assertObject(value, 'vdr_snapshots')
  const row = value
  if (typeof row.caseId !== 'string' || row.caseId === '') throw new Error('vdr_snapshots.caseId 缺失')
  if (typeof row.scanId !== 'string' || row.scanId === '') throw new Error('vdr_snapshots.scanId 缺失')
  if (typeof row.complete !== 'boolean') throw new Error('vdr_snapshots.complete 应为布尔值')
  if (!Array.isArray(row.items)) throw new Error('vdr_snapshots.items 应为数组')
  if (typeof row.importedAt !== 'number') throw new Error('vdr_snapshots.importedAt 应为数字')
  for (const item of row.items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error('vdr_snapshots 条目应为对象')
    if (typeof item.id !== 'string' || item.id.trim() === '') throw new Error('vdr_snapshots 条目缺 id')
    if (item.category !== undefined && typeof item.category !== 'string') throw new Error('vdr_snapshots 条目 category 应为字符串')
    if (item.priority !== undefined && !['high', 'normal', 'low'].includes(item.priority)) throw new Error('vdr_snapshots 条目 priority 无效')
    if (item.due !== null && item.due !== undefined && !validDateString(item.due)) throw new Error('vdr_snapshots 条目 due 应为有效 YYYY-MM-DD')
  }
  return row
}

export function parseVdrWatermark(value) {
  assertObject(value, 'vdr_watermarks')
  const row = value
  if (typeof row.caseId !== 'string' || row.caseId === '') throw new Error('vdr_watermarks.caseId 缺失')
  if (!(row.scanId === null || typeof row.scanId === 'string')) throw new Error('vdr_watermarks.scanId 应为 null 或字符串')
  if (!Array.isArray(row.seenIds) || row.seenIds.some((id) => typeof id !== 'string')) throw new Error('vdr_watermarks.seenIds 应为字符串数组')
  if (typeof row.updatedAt !== 'number') throw new Error('vdr_watermarks.updatedAt 应为数字')
  return row
}

export function parseReviewTag(value) {
  assertObject(value, 'review_tags')
  const row = value
  if (typeof row.id !== 'string' || row.id === '') throw new Error('review_tags.id 缺失')
  if (!(row.taskId === null || typeof row.taskId === 'string')) throw new Error('review_tags.taskId 应为 null 或字符串')
  if (typeof row.label !== 'string' || row.label.trim() === '') throw new Error('review_tags.label 不能为空')
  if (typeof row.exception !== 'boolean') throw new Error('review_tags.exception 应为布尔值')
  if (typeof row.confirmedBy !== 'string' || typeof row.confirmedAt !== 'number') throw new Error('review_tags 缺人工确认记录')
  return row
}
