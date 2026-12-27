/** Patrol rules, settings/storage schema, owner calls, renewal & patrol report orchestration. */
import {
  DEFAULT_RETENTION_POLICY, MAINT_OWNER_ROUTES, normalizeRetentionPolicy, parseMaintTask,
} from '../maintenance.js'
import {
  buildPlaybookProposals, buildPolicyDiffDraft, buildSkillsComparison, buildSpecialReview,
  diffVdrInventory, parseLedgerRow, parseRenewalState, parseReviewTag, parseVdrSnapshot, parseVdrWatermark,
} from '../patrol-reports.js'
import {
  PLUGIN_API_PREFIX, butlerError, compactAsOf, datePartOf, dayDiff, isoWeekKeyOf,
  providerRead, resolveBaseUrl, todayIso, validDailyTime,
} from './shared.js'

const RUNS_CAP = 30
const CASE_SCAN_LIMIT = 200
export const RENEWAL_STATE_KEY = 'renewal'

export const SETTINGS_DEFAULTS = Object.freeze({
  dailyTime: '09:00',
  enabled: true,
  deadlineWindowDays: 7,
  evidenceStageExclude: [],
  lawWatch: [],
  launchWindowDays: 30,
  patrolCaseId: null,
  maintenanceRetention: Object.freeze({
    inactiveAccountDays: DEFAULT_RETENTION_POLICY.inactiveAccountDays,
    expiredQuestionnaireDays: DEFAULT_RETENTION_POLICY.expiredQuestionnaireDays,
    protectedRoles: Object.freeze([...DEFAULT_RETENTION_POLICY.protectedRoles]),
    protectSharedMaterials: true,
  }),
})
export const SETTINGS_KEYS = new Set(Object.keys(SETTINGS_DEFAULTS))
export const LAW_STATUS_LABELS = Object.freeze({ '01': '有效', '02': '尚未施行', '03': '已修改', '04': '已废止', '05': '已失效' })

export function parseSettings(s) {
  if (typeof s !== 'object' || s === null || Array.isArray(s)) throw butlerError('settings row must be an object')
  if (!validDailyTime(s.dailyTime)) throw butlerError(`settings.dailyTime 非法：${String(s.dailyTime)}（应为 HH:MM）`)
  if (typeof s.enabled !== 'boolean') throw butlerError('settings.enabled 应为 boolean')
  if (!Number.isInteger(s.deadlineWindowDays) || s.deadlineWindowDays < 0 || s.deadlineWindowDays > 365) throw butlerError('settings.deadlineWindowDays 应为整数 [0, 365]')
  if (!Array.isArray(s.evidenceStageExclude) || s.evidenceStageExclude.some((x) => typeof x !== 'string')) throw butlerError('settings.evidenceStageExclude 应为字符串数组')
  if (!Array.isArray(s.lawWatch)) throw butlerError('settings.lawWatch 应为数组')
  for (const row of s.lawWatch) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw butlerError('lawWatch 行应为对象')
    if (typeof row.wjbs !== 'string' || row.wjbs.trim() === '') throw butlerError('lawWatch 行缺 wjbs（GB 编码）')
    for (const k of Object.keys(row)) if (!['wjbs', 'label', 'caseRef'].includes(k)) throw butlerError(`lawWatch 行字段不闭（允许 wjbs/label/caseRef）：${k}`)
    if (row.caseRef !== undefined && typeof row.caseRef !== 'string') throw butlerError('lawWatch.caseRef 应为字符串')
    if (row.label !== undefined && typeof row.label !== 'string') throw butlerError('lawWatch.label 应为字符串')
  }
  if (!Number.isInteger(s.launchWindowDays) || s.launchWindowDays < 1 || s.launchWindowDays > 365) throw butlerError('settings.launchWindowDays 应为整数 [1, 365]')
  if (!(s.patrolCaseId === null || (typeof s.patrolCaseId === 'string' && s.patrolCaseId.trim() !== ''))) throw butlerError('settings.patrolCaseId 应为 null 或非空字符串')
  if (typeof s.maintenanceRetention !== 'object' || s.maintenanceRetention === null || Array.isArray(s.maintenanceRetention)) throw butlerError('settings.maintenanceRetention 应为对象')
  try { normalizeRetentionPolicy(s.maintenanceRetention) } catch (e) { throw butlerError(e instanceof Error ? e.message : String(e)) }
  return s
}

function parseMeta(v) {
  if (typeof v !== 'object' || v === null || Array.isArray(v) || !(v.lastRunDate === null || (typeof v.lastRunDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.lastRunDate)))) {
    throw butlerError('meta row 需 {lastRunDate: string(YYYY-MM-DD)|null}')
  }
  return v
}
function parseNotification(v) {
  if (typeof v !== 'object' || v === null || typeof v.kind !== 'string' || typeof v.title !== 'string') throw butlerError('notification row 需 {kind,title,...}')
  return v
}
function parseRun(v) {
  if (typeof v !== 'object' || v === null || typeof v.runId !== 'string') throw butlerError('run row 需 {runId,...}')
  return v
}

export const DOMAIN_DEF = Object.freeze({
  name: 'butler_state',
  version: 1,
  tables: {
    settings: { parse: parseSettings }, notifications: { parse: parseNotification }, runs: { parse: parseRun }, meta: { parse: parseMeta },
    maint_tasks: { parse: parseMaintTask }, maint_runs: { parse: parseRun }, renewal_ledger: { parse: parseLedgerRow },
    renewal_state: { parse: parseRenewalState }, vdr_snapshots: { parse: parseVdrSnapshot }, vdr_watermarks: { parse: parseVdrWatermark },
    review_tags: { parse: parseReviewTag },
  },
})

export function ruleDeadline(events, today, windowDays) {
  const findings = []
  for (const ev of events) {
    const day = datePartOf(ev?.start)
    if (day === '') continue
    const diff = dayDiff(day, today)
    if (diff >= 0 && diff <= windowDays) findings.push({ code: 'deadline.due', eventId: String(ev.id), title: String(ev.title), start: String(ev.start), daysUntil: diff })
    else if (diff < 0) findings.push({ code: 'deadline.overdue', eventId: String(ev.id), title: String(ev.title), start: String(ev.start), daysOverdue: -diff })
  }
  findings.sort((a, b) => (a.code === b.code ? (a.start < b.start ? -1 : 1) : a.code === 'deadline.overdue' ? -1 : 1))
  return { scanned: events.length, findings }
}

export function ruleEvidence(cases, manifestOnFileIds, stageExclude) {
  const exclude = new Set(stageExclude), findings = []
  let scanned = 0
  for (const c of cases) {
    const stage = typeof c?.stage === 'string' ? c.stage : ''
    if (stage !== '' && exclude.has(stage)) continue
    scanned += 1
    const id = typeof c?.id === 'string' ? c.id : ''
    if (id !== '' && !manifestOnFileIds.has(id)) findings.push({ code: 'evidence.no_manifest', caseId: id, title: String(c?.title ?? ''), stage })
  }
  findings.sort((a, b) => (a.caseId < b.caseId ? -1 : 1))
  return { scanned, findings }
}

export function ruleCaseCalendarCoverage(cases, coverageRead, today) {
  if (!Array.isArray(cases)) throw butlerError('cases 读面必须是数组', 400)
  const weekKey = isoWeekKeyOf(today)
  const coverageById = new Map((Array.isArray(coverageRead) ? coverageRead : []).map((e) => [e?.caseId, e]))
  const findings = []
  let scanned = 0, unavailable = 0
  for (const c of cases) {
    const id = typeof c?.id === 'string' ? c.id : ''
    if (id === '') continue
    scanned += 1
    const entry = coverageById.get(id)
    if (!entry || entry.unavailable === true) { unavailable += 1; continue }
    for (const gap of Array.isArray(entry.missing) ? entry.missing : []) {
      if (!['review', 'hearing', 'deadline'].includes(gap?.kind)) continue
      findings.push({
        code: gap.declared === true ? 'case_calendar.required_gap' : 'case_calendar.gap',
        findingId: `${id}|${gap.kind}|${weekKey}`, caseId: id, kind: gap.kind, declared: gap.declared === true, title: String(c?.title ?? ''),
      })
    }
  }
  findings.sort((a, b) => (a.findingId < b.findingId ? -1 : 1))
  return { scanned, unavailable, findings }
}

export function lawFindingOf(watchRow, eff) {
  const wjbs = String(watchRow.wjbs)
  const label = typeof watchRow.label === 'string' && watchRow.label.trim() !== '' ? watchRow.label : null
  if (!eff || eff.found !== true) return { code: 'law.unknown', wjbs, label, statusLabel: 'unknown', detail: 'law-library 镜像未命中=具名缺口不编造（fail-closed）' }
  const sc = typeof eff.status_code === 'string' ? eff.status_code : ''
  const known = sc in LAW_STATUS_LABELS
  const statusLabel = known ? LAW_STATUS_LABELS[sc] : String(eff.status_label ?? 'unknown')
  if (sc === '01') return null
  if (!known) return { code: 'law.unknown', wjbs, label, statusLabel, detail: `效力状态码闭集外（SXX=${sc === '' ? '空' : sc}）=UNKNOWN 不冒充` }
  return { code: sc === '02' ? 'law.not_yet' : 'law.changed', wjbs, label, statusLabel, detail: `基线效力状态=${statusLabel}（时点窗口/signs_current 不冒充时点比对）` }
}

export function groupIntakeEvents(events) {
  if (!Array.isArray(events)) throw butlerError('intake 事件源必须是数组', 400)
  const groups = new Map()
  for (const event of events) {
    const sourceId = typeof event?.sourceId === 'string' ? event.sourceId.trim() : ''
    if (sourceId === '') throw butlerError('intake 事件缺 sourceId（事项ID），已具名拒绝', 400)
    const title = typeof event?.title === 'string' ? event.title.trim() : ''
    if (title === '') throw butlerError(`intake 事件缺标题（事项 ${sourceId}），已具名拒绝`, 400)
    const detail = typeof event?.detail === 'string' ? event.detail : ''
    const caseId = typeof event?.caseId === 'string' && event.caseId !== '' ? event.caseId : null
    const group = groups.get(sourceId) ?? { sourceId, caseId, title, lines: [] }
    if (group.caseId === null && caseId !== null) group.caseId = caseId
    group.lines.push(detail !== '' ? `${title}：${detail}` : title)
    groups.set(sourceId, group)
  }
  return [...groups.values()].map((g) => ({ kind: 'intake', title: g.title, detail: g.lines.join('\n'), route: 'cases', target: { sourceId: g.sourceId, caseId: g.caseId } }))
}

export function createOwnerCaller(config) {
  const serviceActor = () => (typeof config?.serviceActor === 'string' && config.serviceActor.trim() !== '' ? config.serviceActor.trim() : 'butler-maintenance')
  return async (taskId, action, payload = {}) => {
    const entry = config?.maintenanceOwners?.[taskId]
    if (typeof entry === 'function') return entry(action, payload)
    if (entry && typeof entry === 'object' && typeof entry[action] === 'function') return entry[action](payload)
    const route = MAINT_OWNER_ROUTES[taskId]?.[action]
    if (!route) return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: `任务 ${taskId} 未接入授权 owner` }
    const base = resolveBaseUrl(config)
    if (base === '') return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: '提供方回环地址未注入，owner 不可达' }
    const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
    const headers = { accept: 'application/json', 'x-juscite-service-actor': serviceActor(), ...(route.method !== 'GET' ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }
    const callOne = async (bodyOverride) => {
      const init = { method: route.method, headers, redirect: 'error', signal: AbortSignal.timeout(20_000) }
      if (route.method !== 'GET') init.body = JSON.stringify(bodyOverride ?? { ...(route.body ?? {}), ...(payload && typeof payload === 'object' ? payload : {}) })
      const response = await fetch(`${base}${PLUGIN_API_PREFIX}${route.path}`, init)
      return { status: response.status, body: await response.json().catch(() => null) }
    }
    try {
      if (taskId === 'queue_cleanup' && action === 'clean' && Array.isArray(payload?.targets) && payload.targets.length > 0) {
        let removed = 0, kept = 0
        for (const id of payload.targets) {
          const res = await callOne({ id })
          if (res.status === 404 || res.status === 503) return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: `队列清理 owner 未提供接口 HTTP ${res.status}` }
          if (res.status === 401 || res.status === 403) return { ok: false, status: 'blocked', code: 'unauthorized', reason: `队列清理 owner 拒绝授权 HTTP ${res.status}` }
          if (res.status !== 200 || !res.body) return { ok: false, status: 'failed', reason: `队列清理 owner 执行失败 HTTP ${res.status}` }
          const item = res.body.item ?? res.body
          if (item?.state === 'cleaned' || Number(item?.removed ?? 0) > 0) removed += Number(item?.removed ?? 1)
          else kept += 1
        }
        return { ok: true, cleaned: { removable: removed, protected: kept } }
      }
      const res = await callOne()
      if (res.status === 404 || res.status === 503) return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: `owner 未提供接口或不可用：${route.path} HTTP ${res.status}` }
      if (res.status === 401 || res.status === 403) return { ok: false, status: 'blocked', code: 'unauthorized', reason: `owner 拒绝授权：HTTP ${res.status}` }
      if (res.status !== 200) return { ok: false, status: 'failed', reason: `owner 执行失败 HTTP ${res.status}`, httpStatus: res.status }
      return res.body && typeof res.body === 'object' ? res.body : { ok: false, status: 'failed', reason: 'owner 响应不可读' }
    } catch (error) {
      return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: `owner 不可达：${error instanceof Error ? error.message : String(error)}` }
    }
  }
}

export async function emitRenewalNotifications({ notifications, ready }, brief, today) {
  if (!brief || brief.status !== 'ok') return []
  const created = []
  const send = (payload) => { const r = notifications.recordEvent(payload); if (r.created) created.push(r.id) }
  for (const item of brief.buckets['0-13']) {
    send({
      kind: 'renewal_brief', sourceId: 'renewal-immediate:' + item.id, revision: item.cancelBy,
      title: `续期即时提醒：${item.contract || item.id}`,
      detail: `距取消/到期 ${item.daysUntil} 天（${item.cancelBy}）；负责人：${item.owner || '未填'}；签署锚点：${item.anchor || '无'}`,
      route: 'butler-notifications', caseId: item.caseId || null,
    })
  }
  for (const [state, rows] of [['grace', brief.ipRenewal?.grace ?? []], ['lapsed', brief.ipRenewal?.lapsed ?? []]]) {
    for (const item of rows) {
      send({
        kind: 'renewal_brief', sourceId: `renewal-ip:${item.id}:${state}`, revision: String(item.graceUntil || item.cancelBy),
        title: state === 'grace' ? `IP 续期宽限期：${item.contract || item.id}` : `IP 续期已失效：${item.contract || item.id}`,
        detail: `状态 ${state}；取消/到期 ${item.cancelBy}${item.graceUntil ? `，宽限至 ${item.graceUntil}` : ''}；仅通知，不自动办理`,
        route: 'butler-notifications', caseId: item.caseId || null,
      })
    }
  }
  if (!brief.stale) {
    const weekKey = isoWeekKeyOf(today), c = brief.counts
    if (c['0-13'] + c['14-44'] + c['45-89'] > 0) {
      send({ kind: 'renewal_brief', sourceId: 'renewal-weekly', revision: weekKey, title: `续期周报（${weekKey}）`, detail: `0–13 天 ${c['0-13']} 项 / 14–44 天 ${c['14-44']} 项 / 45–89 天 ${c['45-89']} 项；缺日期 ${c.missingDate} 项`, route: 'butler-notifications', caseId: null })
      try {
        const domain = await ready(), current = domain.table('renewal_state').get(RENEWAL_STATE_KEY) ?? { lastSyncAt: null, lastWeekKey: null }
        if (current.lastWeekKey !== weekKey) await domain.table('renewal_state').put(RENEWAL_STATE_KEY, { ...current, lastWeekKey: weekKey })
      } catch { /* advisory */ }
    }
  }
  return created
}

export async function buildPatrolReport({ ready, getSettings, caseReadable, config, requestHeaders }, request, caseId) {
  const domain = await ready(), settings = await getSettings(), now = Date.now()
  const previousWatermark = domain.table('vdr_watermarks').get('vdr:' + caseId) ?? null
  let vdr
  if (!(await caseReadable(request, caseId))) {
    vdr = { status: 'blocked', code: 'case_access_denied', reason: '无该案卷授权：不推进水位、不伪称全清', newItems: [], newCount: 0, watermark: previousWatermark }
  } else {
    const snapshot = domain.table('vdr_snapshots').get('vdr:' + caseId)
    if (!snapshot) vdr = { status: 'missing_source', reason: '未导入 VDR 本地清单快照（缺外部连接时请导入快照）', newItems: [], newCount: 0, watermark: previousWatermark }
    else if (snapshot.complete !== true) vdr = { status: 'incomplete_source', reason: 'VDR 快照来源不完整，不推进水位', newItems: [], newCount: 0, watermark: previousWatermark }
    else {
      const diff = diffVdrInventory(previousWatermark, snapshot.items)
      const nextWatermark = { caseId, scanId: snapshot.scanId, seenIds: diff.nextSeenIds, updatedAt: now }
      await domain.table('vdr_watermarks').put('vdr:' + caseId, nextWatermark)
      vdr = { status: 'ok', baseline: diff.baseline, scanId: snapshot.scanId, previousScanId: previousWatermark?.scanId ?? null, newItems: diff.newItems, newCount: diff.newCount, categories: diff.categories, highPriorityCount: diff.highPriorityCount, due: diff.due, scannedCount: diff.scannedCount, watermark: nextWatermark }
    }
  }
  let skills
  try {
    const read = await providerRead(resolveBaseUrl(config), '/api/juscite-skills-catalog/list', requestHeaders(request), PLUGIN_API_PREFIX)
    skills = read.status === 200 && read.body
      ? { status: 'ok', ...buildSkillsComparison(Array.isArray(read.body.skills) ? read.body.skills : Array.isArray(read.body.items) ? read.body.items : []) }
      : { status: 'unavailable', reason: `技能目录不可用 HTTP ${read.status}`, network: false }
  } catch (e) { skills = { status: 'unavailable', reason: e instanceof Error ? e.message : String(e), network: false } }
  const tags = [...domain.table('review_tags').entries()].map(([id, row]) => ({ ...row, id: row?.id ?? id }))
  const regRead = await providerRead(resolveBaseUrl(config), '/api/juscite-legal/reg-policy/items', requestHeaders(request), PLUGIN_API_PREFIX).catch(() => null)
  const reg = regRead?.status === 200 && Array.isArray(regRead.body?.items)
    ? { sourceAvailable: true, ...buildPolicyDiffDraft(regRead.body.items) }
    : { sourceAvailable: false, ...buildPolicyDiffDraft([]), note: 'U0165 配方输入未就绪；只生成草稿不改制度' }
  return {
    ok: true, caseId, generatedAt: now, vdr, skills, specialReview: buildSpecialReview(tags), playbook: buildPlaybookProposals(tags),
    employment: { status: 'not_configured', reason: '无合法授权/域配置不跑，不接 HRIS', rows: [] },
    launch: { defaultWindowDays: settings.launchWindowDays, visible: true, configurable: true }, reg,
  }
}

async function runDeadlineRule(p) {
  const sched = await providerRead(resolveBaseUrl(p.config), '/schedule?limit=1000', p.credentials)
  if (sched.status !== 200) throw butlerError(`schedule 读面 HTTP ${sched.status}`, 502)
  const { scanned, findings } = ruleDeadline(Array.isArray(sched.body?.events) ? sched.body.events : [], p.today, p.settings.deadlineWindowDays)
  for (const f of findings) {
    await p.emit(
      f.code === 'deadline.due' ? 'deadline' : 'deadline_overdue',
      f.code === 'deadline.due' ? `期限提醒：${f.title}` : `期限已过期：${f.title}`,
      f.code === 'deadline.due' ? `${f.start}（${f.daysUntil === 0 ? '今日' : `${f.daysUntil} 天后`}，临期窗口 ${p.settings.deadlineWindowDays} 天）` : `${f.start}（已过期 ${f.daysOverdue} 天未销）`,
      { eventId: f.eventId, start: f.start },
    )
  }
  p.report.rules.deadline = { scanned, fired: findings.length }
}

async function runEvidenceRule(p) {
  const list = await providerRead(resolveBaseUrl(p.config), `/cases?limit=${CASE_SCAN_LIMIT}`, p.credentials)
  if (list.status !== 200) throw butlerError(`cases 读面 HTTP ${list.status}`, 502)
  const cases = Array.isArray(list.body?.cases) ? list.body.cases : []
  const manifestIds = new Set(), manifestErrors = []
  for (const c of cases) {
    const id = typeof c?.id === 'string' ? c.id : ''
    if (id === '') continue
    const mf = await providerRead(resolveBaseUrl(p.config), `/manifest?caseId=${encodeURIComponent(id)}`, p.credentials)
    if (mf.status === 200) manifestIds.add(id)
    else if (mf.status !== 404) manifestErrors.push(`${id}: HTTP ${mf.status}`)
  }
  if (manifestErrors.length > 0) throw butlerError(`manifest 读面非 200/404：${manifestErrors.slice(0, 3).join('；')}`, 502)
  const { scanned, findings } = ruleEvidence(cases, manifestIds, p.settings.evidenceStageExclude)
  for (const f of findings) {
    await p.emit('evidence_gap', `证据缺口：${f.title}`, `案件 ${f.caseId} 在案无材料清单申报（准入 manifest 缺省；已登记逐份比对=M05 pending 不冒充）${f.stage === '' ? '' : `［阶段：${f.stage}］`}`, { caseId: f.caseId })
  }
  p.report.rules.evidence = { scanned, fired: findings.length }
}

async function runLawRule(p) {
  const asOf = compactAsOf(p.today), lawErrors = []
  let watched = 0, fired = 0
  for (const row of p.settings.lawWatch) {
    watched += 1
    const eff = await providerRead(resolveBaseUrl(p.config), `/law?wjbs=${encodeURIComponent(String(row.wjbs))}&as_of=${asOf}`, p.credentials)
    if (eff.status !== 200) { lawErrors.push(`${String(row.wjbs)}: HTTP ${eff.status}`); continue }
    const finding = lawFindingOf(row, eff.body?.effectivity)
    if (finding === null) continue
    fired += 1
    const kind = finding.code === 'law.changed' ? 'law_change' : finding.code === 'law.not_yet' ? 'law_not_yet' : 'law_unknown'
    const caseSuffix = typeof row.caseRef === 'string' && row.caseRef !== '' ? `［涉及案件：${row.caseRef}］` : ''
    await p.emit(kind, `法条效力关注：${finding.label ?? finding.wjbs}`, `${finding.wjbs}：${finding.detail}${caseSuffix}`, { wjbs: finding.wjbs, statusLabel: finding.statusLabel, ...(typeof row.caseRef === 'string' && row.caseRef !== '' ? { caseRef: row.caseRef } : {}) })
  }
  if (lawErrors.length > 0) throw butlerError(`law 读面非 200：${lawErrors.slice(0, 3).join('；')}`, 502)
  p.report.rules.law = { watched, fired }
}

async function runCalendarCoverageRule(p) {
  const list = await providerRead(resolveBaseUrl(p.config), `/api/juscite-cases/workbench/cases?limit=${CASE_SCAN_LIMIT}`, p.credentials, PLUGIN_API_PREFIX)
  if (list.status !== 200) throw butlerError(`cases 读面 HTTP ${list.status}`, 502)
  const caseRows = Array.isArray(list.body?.cases) ? list.body.cases : []
  const ids = caseRows.map((row) => (typeof row?.id === 'string' ? row.id : '')).filter(Boolean)
  const cov = await providerRead(resolveBaseUrl(p.config), `/api/juscite-cases/workbench/calendar-coverage?caseIds=${encodeURIComponent(ids.join(','))}`, p.credentials, PLUGIN_API_PREFIX)
  if (cov.status !== 200) throw butlerError(`calendar-coverage 读面 HTTP ${cov.status}`, 502)
  const { scanned, unavailable, findings } = ruleCaseCalendarCoverage(caseRows, Array.isArray(cov.body?.coverage) ? cov.body.coverage : [], p.today)
  const labels = { review: '日程/复查', hearing: '庭期', deadline: '期限' }
  for (const f of findings) {
    await p.emit(
      f.declared ? 'case_calendar_required_gap' : 'case_calendar_gap',
      f.declared ? `声明缺口待核：${f.title}` : `日程缺口待核：${f.title}`,
      `案件 ${f.caseId} 的${labels[f.kind]}当前无开放登记${f.declared ? '（经办人已声明应有）' : ''}；结果为待核安排而非违法缺期，请复核后补项或声明不适用。`,
      { findingId: f.findingId, caseId: f.caseId, kind: f.kind, declared: f.declared },
    )
  }
  p.report.rules.case_calendar = { scanned, unavailable, fired: findings.length }
}

export async function executePatrolRun(deps, trigger, request) {
  const domain = await deps.ready(), settings = await deps.getSettings()
  const now = new Date(), today = todayIso(now), runId = `patrol-${now.getTime()}`
  const report = { runId, trigger, today, rules: {}, ok: true }, emitted = []
  const emit = async (kind, title, body, ref) => {
    const row = { id: `${today}|${kind}|${JSON.stringify(ref ?? {})}`, runId, rule: kind.split('_')[0], kind, title, body, ref: ref ?? {}, channels: { inApp: true, desktop: true }, createdAt: now.toISOString() }
    if (!deps.notifications.recordPatrol(row)) return null
    emitted.push(row)
    return row
  }
  const p = { config: deps.config, settings, today, credentials: deps.requestHeaders(request), report, emit }
  for (const [rule, fn] of [['deadline', runDeadlineRule], ['evidence', runEvidenceRule], ['law', runLawRule], ['case_calendar', runCalendarCoverageRule]]) {
    try { await fn(p) } catch (err) {
      report.rules[rule] = { error: String(err?.message ?? err) }; report.ok = false
      await emit('patrol_error', `巡检失败：${rule} 规则`, String(err?.message ?? err), { rule })
    }
  }
  try {
    const reportCaseId = ((request ? new URL(request.url).searchParams.get('caseId') : '') || '').trim() || settings.patrolCaseId || ''
    if (reportCaseId) {
      const pr = await deps.buildPatrolReportFor(request, reportCaseId)
      report.patrol_report = { caseId: reportCaseId, vdr: pr.vdr, skills: pr.skills.status, launch: pr.launch, reg: pr.reg.status, specialReview: pr.specialReview.stats }
    }
  } catch (err) {
    report.rules.patrol_report = { error: String(err?.message ?? err) }; report.ok = false
    await emit('patrol_error', '巡检失败：patrol_report 规则', String(err?.message ?? err), { rule: 'patrol_report' })
  }
  await domain.table('runs').put(runId, { ...report, finishedAt: new Date().toISOString() })
  await deps.setLastRunDate(today)
  await deps.capTable('runs', RUNS_CAP)
  report.notifications = emitted.length
  return { report, notifications: emitted }
}
