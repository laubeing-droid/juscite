/**
 * Juscite butler — 只读巡检报告与续期投影（K0247 / U0164）。
 * @module patrol-reports
 */
import { DAY_MS, PRIORITIES, dayDiff, isoWeekKeyOf, validDateString } from './lib/shared.js'

export { validDateString, dayDiff, isoWeekKeyOf }

export const RENEWAL_BUCKET_DEFS = Object.freeze([
  Object.freeze({ id: '0-13', label: '0–13 天（即时）', min: 0, max: 13 }),
  Object.freeze({ id: '14-44', label: '14–44 天', min: 14, max: 44 }),
  Object.freeze({ id: '45-89', label: '45–89 天', min: 45, max: 89 }),
])

export const RENEWAL_STALE_DAYS = 30

const emptyBuckets = () => ({ '0-13': [], '14-44': [], '45-89': [] })

function failureStatus(readError) {
  const code = typeof readError === 'object' && readError !== null ? (readError.code ?? readError.status) : readError
  return (code === 'unauthorized' || code === 'forbidden' || Number(code) === 401 || Number(code) === 403)
    ? 'unauthorized'
    : 'read_failed'
}

function classifyRenewalRow(raw, today, acc) {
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
    acc.missingDate.push({ ...item, daysUntil: null, bucket: null })
    return
  }
  const days = dayDiff(item.cancelBy, today)
  const graceUntil = typeof raw.graceUntil === 'string' && validDateString(raw.graceUntil) ? raw.graceUntil : null
  const withDays = { ...item, daysUntil: days }
  if (kind === 'ip') {
    if (graceUntil !== null && today > graceUntil) acc.ipRenewal.lapsed.push({ ...withDays, graceUntil, state: 'lapsed' })
    else if (days < 0) acc.ipRenewal.grace.push({ ...withDays, graceUntil, state: 'grace' })
  }
  if (days < 0) {
    acc.overdue.push({ ...withDays, bucket: 'overdue' })
    return
  }
  const bucket = RENEWAL_BUCKET_DEFS.find((row) => days >= row.min && days <= row.max)
  if (bucket) acc.buckets[bucket.id].push({ ...withDays, bucket: bucket.id })
  else acc.outOfRange.push({ ...withDays, bucket: null })
}

/** K0247 续期只读投影（纯函数）。 */
export function buildRenewalBrief(rows, { today, lastSyncAt = null, readError = null, staleDays = RENEWAL_STALE_DAYS, nowMs = null } = {}) {
  if (!validDateString(today)) return buildRenewalBrief([], { today: '1970-01-01', readError: 'today 非法（YYYY-MM-DD）' })
  if (readError !== null && readError !== undefined) {
    return {
      ok: false, status: failureStatus(readError), error: String(readError?.message ?? readError), today,
      allClear: false, stale: false, buckets: emptyBuckets(), missingDate: [], overdue: [], outOfRange: [],
      ipRenewal: { grace: [], lapsed: [] }, total: 0,
      counts: { '0-13': 0, '14-44': 0, '45-89': 0, missingDate: 0, overdue: 0, outOfRange: 0 },
      lastSyncAt: lastSyncAt ?? null, staleDays,
    }
  }
  if (!Array.isArray(rows)) return buildRenewalBrief([], { today, readError: '续期台账读取结果不是数组', lastSyncAt, staleDays })
  const acc = { buckets: emptyBuckets(), missingDate: [], overdue: [], outOfRange: [], ipRenewal: { grace: [], lapsed: [] } }
  let total = 0
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || raw.confirmed === false) continue
    total += 1
    classifyRenewalRow(raw, today, acc)
  }
  const clock = Number.isFinite(nowMs) ? Number(nowMs) : Date.parse(`${today}T00:00:00Z`)
  const stale = lastSyncAt !== null && lastSyncAt !== undefined && Number.isFinite(Number(lastSyncAt))
    && (clock - Number(lastSyncAt)) > staleDays * DAY_MS
  return {
    ok: true, status: 'ok', today, ...acc, total, stale, staleDays, lastSyncAt: lastSyncAt ?? null, allClear: total === 0 && !stale,
    counts: {
      '0-13': acc.buckets['0-13'].length, '14-44': acc.buckets['14-44'].length, '45-89': acc.buckets['45-89'].length,
      missingDate: acc.missingDate.length, overdue: acc.overdue.length, outOfRange: acc.outOfRange.length,
    },
  }
}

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

export function buildPlaybookProposals(tags = []) {
  const rows = (Array.isArray(tags) ? tags : []).filter((tag) => tag && typeof tag === 'object')
  const counted = rows.filter((tag) => tag.exception !== true)
  return {
    status: 'proposed_only', published: false, proposalCount: counted.length,
    proposals: counted.map((tag) => ({ tagId: tag.id, taskId: tag.taskId ?? null, label: String(tag.label ?? ''), status: 'proposed' })),
    excludedExceptions: rows.length - counted.length,
  }
}

export function buildPolicyDiffDraft(items = []) {
  const rows = Array.isArray(items) ? items : []
  return {
    status: 'draft_only', applied: false, count: rows.length,
    policyDiffDraft: rows.map((item) => ({
      id: item?.id ?? null, title: String(item?.title ?? ''),
      proposedChange: String(item?.proposedChange ?? item?.change ?? ''), status: 'draft',
    })),
    note: '沿 U0165 配方只生成 policy-diff 草稿，不改制度',
  }
}

export function evaluateEmployment(records = []) {
  return (Array.isArray(records) ? records : []).map((record) => {
    const id = typeof record?.id === 'string' ? record.id : String(record?.id ?? '')
    const source = typeof record?.source === 'string' ? record.source : ''
    const responsible = typeof record?.responsible === 'string' ? record.responsible : ''
    const term = record?.verifiedTerm
    const verified = term && typeof term === 'object' && validDateString(term.start) && validDateString(term.end) && term.end >= term.start
    if (!verified) return { id, source, responsible, status: 'pending_verification', reason: '缺少已核期限与责任人，不按默认工时推算' }
    const hours = Array.isArray(record?.actualHours)
      ? record.actualHours.filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0) : []
    if (hours.length === 0) {
      return { id, source, responsible, status: 'stopped', reason: '无实际工时数据，停跑且不落默认工时', verifiedTerm: { start: term.start, end: term.end } }
    }
    return {
      id, source, responsible, status: 'computed', verifiedTerm: { start: term.start, end: term.end },
      actualHours: hours, actualHoursTotal: hours.reduce((s, v) => s + v, 0), defaultAssumed: false,
    }
  })
}

export function buildSkillsComparison(skills = []) {
  const rows = (Array.isArray(skills) ? skills : []).filter((row) => row && typeof row === 'object')
  const installed = rows.filter((row) => row.installed === true || row.enabled === true)
  const installable = rows.filter((row) => row.installed !== true && (row.installable === true || row.available === true || row.source === 'market' || row.source === 'catalog'))
  const idsOf = (list) => list.map((row) => String(row.id ?? row.name ?? '')).filter(Boolean)
  return {
    network: false, total: rows.length, installed: installed.length, installable: installable.length,
    installedIds: idsOf(installed), installableIds: idsOf(installable), updatesApplied: 0,
  }
}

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
  return {
    baseline: !hasBaseline, scannedCount: normalized.length, newItems, newCount: newItems.length,
    categories, highPriorityCount: highPriority.length, highPriority,
    due: newItems.filter((item) => item.due !== null), nextSeenIds,
  }
}

function assertObject(value, table) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${table} row must be an object`)
}

export function parseLedgerRow(row) {
  assertObject(row, 'renewal_ledger')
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

export function parseRenewalState(row) {
  assertObject(row, 'renewal_state')
  if (!(row.lastSyncAt === null || (typeof row.lastSyncAt === 'number' && Number.isFinite(row.lastSyncAt)))) throw new Error('renewal_state.lastSyncAt 应为 null 或数字')
  if (!(row.lastWeekKey === null || typeof row.lastWeekKey === 'string')) throw new Error('renewal_state.lastWeekKey 应为 null 或字符串')
  return row
}

export function parseVdrSnapshot(row) {
  assertObject(row, 'vdr_snapshots')
  if (typeof row.caseId !== 'string' || row.caseId === '') throw new Error('vdr_snapshots.caseId 缺失')
  if (typeof row.scanId !== 'string' || row.scanId === '') throw new Error('vdr_snapshots.scanId 缺失')
  if (typeof row.complete !== 'boolean') throw new Error('vdr_snapshots.complete 应为布尔值')
  if (!Array.isArray(row.items)) throw new Error('vdr_snapshots.items 应为数组')
  if (typeof row.importedAt !== 'number') throw new Error('vdr_snapshots.importedAt 应为数字')
  for (const item of row.items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error('vdr_snapshots 条目应为对象')
    if (typeof item.id !== 'string' || item.id.trim() === '') throw new Error('vdr_snapshots 条目缺 id')
    if (item.category !== undefined && typeof item.category !== 'string') throw new Error('vdr_snapshots 条目 category 应为字符串')
    if (item.priority !== undefined && !PRIORITIES.includes(item.priority)) throw new Error('vdr_snapshots 条目 priority 无效')
    if (item.due !== null && item.due !== undefined && !validDateString(item.due)) throw new Error('vdr_snapshots 条目 due 应为有效 YYYY-MM-DD')
  }
  return row
}

export function parseVdrWatermark(row) {
  assertObject(row, 'vdr_watermarks')
  if (typeof row.caseId !== 'string' || row.caseId === '') throw new Error('vdr_watermarks.caseId 缺失')
  if (!(row.scanId === null || typeof row.scanId === 'string')) throw new Error('vdr_watermarks.scanId 应为 null 或字符串')
  if (!Array.isArray(row.seenIds) || row.seenIds.some((id) => typeof id !== 'string')) throw new Error('vdr_watermarks.seenIds 应为字符串数组')
  if (typeof row.updatedAt !== 'number') throw new Error('vdr_watermarks.updatedAt 应为数字')
  return row
}

export function parseReviewTag(row) {
  assertObject(row, 'review_tags')
  if (typeof row.id !== 'string' || row.id === '') throw new Error('review_tags.id 缺失')
  if (!(row.taskId === null || typeof row.taskId === 'string')) throw new Error('review_tags.taskId 应为 null 或字符串')
  if (typeof row.label !== 'string' || row.label.trim() === '') throw new Error('review_tags.label 不能为空')
  if (typeof row.exception !== 'boolean') throw new Error('review_tags.exception 应为布尔值')
  if (typeof row.confirmedBy !== 'string' || typeof row.confirmedAt !== 'number') throw new Error('review_tags 缺人工确认记录')
  return row
}
