/** #143/#167: case workbench on the existing registry DB and stage table. */
import { NO_STORE_HEADERS, invalid, jsonResponse, queryOf } from './lib/shared.js'
import { rowToCase } from './registry.js'
import {
  readWorkspaceRootsRegistry, caseBelongsToWorkspace, CASE_COLUMNS, MATTER_POSTURES,
  MATTER_CLIENT_MAX_LENGTH, normalizeClientName, normalizePosture, normalizeMatterContext,
  PROCEDURES, requireCalendarDate, ACTIVE_NODES_SQL, validDate, endOfWindow, caseFilters, matchesCase,
} from './lib/domain/workbench-schema.js'
import { createCaseWorkbench } from './lib/domain/workbench-service.js'
import { mountCaseWorkbench } from './lib/domain/workbench-routes.js'

export {
  readWorkspaceRootsRegistry, caseBelongsToWorkspace, CASE_COLUMNS, MATTER_POSTURES,
  MATTER_CLIENT_MAX_LENGTH, normalizeClientName, normalizePosture, normalizeMatterContext,
  PROCEDURES, requireCalendarDate, createCaseWorkbench, mountCaseWorkbench,
}

/** Same live registry, no dashboard snapshot or replacement legal-deadline source. */
const INSIGHT_MISSING = ['胜诉率', '收入', '回购']
const INSIGHT_NOTE = '阈值仅为集中度候选标签，非擅长/胜率结论'
const INSIGHT_CURRENCY_NOTE = '未采集币种，不做跨币种合计'

function bucketizeRows(rows, total, labelOf, threshold) {
  const roundRatio = (v) => (total === 0 ? 0 : Math.round((v / total) * 1000) / 1000)
  const map = new Map()
  for (const r of rows) {
    const label = labelOf(r), prev = map.get(label) || { count: 0, amountCents: 0n }
    prev.count += 1
    prev.amountCents += BigInt(Number.isSafeInteger(r.amount_cents) && r.amount_cents > 0 ? r.amount_cents : 0)
    map.set(label, prev)
  }
  return [...map.entries()].map(([label, v]) => {
    const concentration = roundRatio(v.count)
    return {
      label, count: v.count, concentration, amountCents: v.amountCents.toString(),
      ...(threshold > 0 && label !== '未填写' && concentration >= threshold ? { candidate: '样本集中度候选' } : {}),
    }
  }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
}

function buildInsightsMarkdown({ asOf, total, sampleIds, byStatus, buckets, totalAmountCents, avgAmountCents }) {
  const fmt = (b) => `- ${b.label}：${b.count} 件（${Math.round(b.concentration * 100)}%）${b.candidate ? ` [${b.candidate}]` : ''}`
  return [
    '# 办案洞察报告', '', `> 时点：${asOf} · 样本数：${total} · ${INSIGHT_NOTE}`, '',
    '## 一、核心概览', `- 案件总数：${total}`,
    `- 明确枚举状态：草稿 ${byStatus.draft} / 在办 ${byStatus.active} / 已结 ${byStatus.closed} / 归档 ${byStatus.archived}`,
    `- 标的额合计（整分）：${totalAmountCents.toString()}（${INSIGHT_CURRENCY_NOTE}）`,
    `- 平均标的额（整分）：${avgAmountCents ?? '暂无'}`, '',
    '## 二、案由分布（30% 候选阈值）', ...buckets.cause.map(fmt), '',
    '## 三、法院分布（30% 候选阈值）', ...buckets.court.map(fmt), '',
    '## 四、我方立场分布（50% 候选阈值）', ...buckets.ourRole.map(fmt), '',
    '## 五、未采集指标', ...INSIGHT_MISSING.map((m) => `- ${m}（未采集，不推断）`), '',
    `样本 ID：${sampleIds.join(', ')}`,
  ].join('\n')
}

/* ── P12-W12 (A0491): 律师洞察纯快照（转写自 CaseWorkspace lawyer_insights.rs，PolyForm-NC-1.0.0）── */
function buildInsights(rows, asOf) {
  const total = rows.length, sampleIds = rows.map((r) => r.id)
  const byStatus = Object.fromEntries(['draft', 'active', 'closed', 'archived'].map((st) => [st, rows.filter((r) => r.case_status === st).length]))
  const buckets = {
    cause: bucketizeRows(rows, total, (r) => String(r.cause || '').trim() || '未填写', 0.30),
    court: bucketizeRows(rows, total, (r) => String(r.court || '').trim() || '未填写', 0.30),
    ourRole: bucketizeRows(rows, total, (r) => String(r.our_role || '').trim() || '未填写', 0.50),
    stage: bucketizeRows(rows, total, (r) => String(r.workflow_stage || r.case_status || '').trim() || '未填写', 0),
  }
  const amountRows = rows.filter((r) => Number.isSafeInteger(r.amount_cents) && r.amount_cents > 0)
  let totalAmountCents = 0n
  for (const r of amountRows) totalAmountCents += BigInt(r.amount_cents)
  const avgAmountCents = amountRows.length > 0 ? (totalAmountCents / BigInt(amountRows.length)).toString() : null
  return {
    asOf, total, sampleIds, byStatus, buckets,
    amounts: { basis: 'amount_cents', count: amountRows.length, totalCents: totalAmountCents.toString(), avgCents: avgAmountCents, note: INSIGHT_CURRENCY_NOTE },
    missing: INSIGHT_MISSING, note: INSIGHT_NOTE,
    markdown: buildInsightsMarkdown({ asOf, total, sampleIds, byStatus, buckets, totalAmountCents, avgAmountCents }),
  }
}

async function readDashboardRows(cases, request, filters) {
  const scope = cases.access.team
    ? await cases.access.asActor(request.signal, async (actor) => {
      if (filters.caseId) await cases.access.must(filters.caseId)
      return cases.access.visibleCaseIds(actor)
    })
    : null
  const rows = cases.db.prepare("SELECT * FROM cases WHERE deleted_at=''").all()
    .filter((row) => !scope || scope.has(row.id)).map(rowToCase).filter(matchesCase({ ...filters, query: filters.q }))
  return { rows, scope }
}

const monthOfIndex = (index) => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`

function buildDashboardPartial(rows, byStatus, open, activeLeads) {
  return {
    cases: {
      missingOpenedOn: rows.filter((r) => !r.opened_on).length,
      invalidOpenedOn: rows.filter((r) => r.opened_on && !validDate(r.opened_on)).length,
      missingClosedOn: rows.filter((r) => ['closed', 'archived'].includes(r.case_status) && !r.closed_on).length,
      invalidClosedOn: rows.filter((r) => r.closed_on && !validDate(r.closed_on)).length,
      missingCourt: rows.filter((r) => !r.court).length,
      missingOurRole: rows.filter((r) => !r.our_role).length,
      missingCaseType: rows.filter((r) => !r.case_type).length,
      unknownStatus: rows.filter((r) => !Object.hasOwn(byStatus, r.case_status)).length,
    },
    nodes: { missingDueDate: open.filter((r) => !r.due_date).length, invalidDueDate: open.filter((r) => r.due_date && !validDate(r.due_date)).length },
    leads: { missingNextFollowUp: activeLeads.filter((r) => !r.next_follow_up).length },
  }
}

async function buildDashboardSummary(cases, leads, request) {
  const q = queryOf(request), asOf = requireCalendarDate(q.get('asOf') || new Date().toLocaleDateString('sv-SE'), '汇总日期')
  const monthIndex = Number(asOf.slice(0, 4)) * 12 + Number(asOf.slice(5, 7)) - 1
  const fromMonth = q.get('fromMonth') || monthOfIndex(monthIndex - 5)
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(fromMonth) || fromMonth > asOf.slice(0, 7)) throw invalid('起始月份须为不晚于汇总日期的YYYY-MM')
  if ([...q.keys()].some((key) => q.getAll(key).length > 1)) throw invalid('请勿重复传入汇总条件')
  const filters = caseFilters(q), { rows, scope } = await readDashboardRows(cases, request, filters)
  const ids = new Set(rows.map((r) => r.id)), nodes = cases.db.prepare(ACTIVE_NODES_SQL).all().filter((r) => ids.has(r.case_id))
  const filtered = !!scope || Object.keys(filters).length > 0
  const byStatus = Object.fromEntries(['draft', 'active', 'closed', 'archived'].map((st) => [st, rows.filter((r) => r.case_status === st).length]))
  const group = (field) => Object.entries(rows.reduce((all, r) => { if (r[field]) all[r[field]] = (all[r[field]] || 0) + 1; return all }, Object.create(null)))
    .map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
  const monthly = [], firstIndex = Number(fromMonth.slice(0, 4)) * 12 + Number(fromMonth.slice(5, 7)) - 1
  for (let i = firstIndex; i <= monthIndex; i++) {
    const month = monthOfIndex(i)
    monthly.push({
      month,
      opened: rows.filter((r) => validDate(r.opened_on) && r.opened_on <= asOf && r.opened_on.startsWith(month)).length,
      closed: rows.filter((r) => validDate(r.closed_on) && r.closed_on <= asOf && r.closed_on.startsWith(month)).length,
    })
  }
  const open = nodes.filter((r) => r.status === 'open'), dated = open.filter((r) => validDate(r.due_date)), windowEnd = endOfWindow(asOf)
  const attention = { overdue: dated.filter((r) => r.due_date < asOf).length, today: dated.filter((r) => r.due_date === asOf).length, next7: dated.filter((r) => r.due_date > asOf && r.due_date <= windowEnd).length, windowEnd }
  attention.total = attention.overdue + attention.today + attention.next7
  const leadStats = filtered ? { status: 'unavailable' } : leads.statistics({ asOf })
  const activeLeads = filtered ? [] : leads.list().filter((r) => ['lead', 'prospect'].includes(r.status))
  const partial = buildDashboardPartial(rows, byStatus, open, activeLeads)
  const drill = (extra) => `/workbench/cases?${new URLSearchParams({ ...filters, asOf, ...extra })}`
  const daily = {
    status: ['missingOpenedOn', 'invalidOpenedOn', 'missingClosedOn', 'invalidClosedOn'].some((k) => partial.cases[k]) ? 'partial' : 'complete',
    opened: rows.filter((r) => r.opened_on === asOf).length, closed: rows.filter((r) => r.closed_on === asOf).length,
    links: { all: drill({}), opened: drill({ day: asOf, monthField: 'opened' }), closed: drill({ day: asOf, monthField: 'closed' }) },
  }
  return {
    ok: true, asOf, fromMonth, realtime: true, daily,
    cases: { total: rows.length, byStatus, byType: group('case_type'), monthly, courtTop: group('court').slice(0, 5), ourRoleTop: group('our_role').slice(0, 5), dateBasis: '当前明确登记opened_on/closed_on，不以created_at补日期，不重建历史状态' },
    nodes: { total: nodes.length, done: nodes.filter((r) => r.status === 'done').length, open: open.length, attention, scope: '当前范围的工作清单；仅open且明确有效due_date进入关注窗口，不是法定期限，不因案件结束推定节点完成' },
    leads: leadStats, insights: buildInsights(rows, asOf), partial,
  }
}

function registerDashboardRoute(ctx, path, label, handler) {
  ctx.effect(() => ctx.connection.fetch.register({
    path, methods: ['GET', 'HEAD'],
    async fetch(request) {
      try { return Response.json(await handler(request), { headers: NO_STORE_HEADERS }) }
      catch (error) { return jsonResponse({ ok: false, code: error.code || 'internal_error', message: error.message }, error.status || 500) }
    },
  }), label)
}

export function mountCaseDashboard(ctx, { cases }, leads) {
  registerDashboardRoute(ctx, '/api/juscite-cases/insights', 'juscite-cases: /insights', async (request) => {
    const q = queryOf(request), asOf = requireCalendarDate(q.get('asOf') || new Date().toLocaleDateString('sv-SE'), '汇总日期')
    const { rows } = await readDashboardRows(cases, request, caseFilters(q))
    return { ok: true, ...buildInsights(rows, asOf) }
  })
  registerDashboardRoute(ctx, '/api/juscite-cases/dashboard-summary', undefined, (request) => buildDashboardSummary(cases, leads, request))
}
