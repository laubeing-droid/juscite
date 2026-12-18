/**
 * Juscite butler — Host half（#114 butler 管家插件建包；吸收 #99 业主四问已答：
 * 每日定时/只读零动作/应用内+桌面通知/期限+证据缺口+法条变更三规则起步）。
 *
 * 「主动巡检/提醒/通知」功能点的整合壳（插件整合矩阵 v3 域 8）。三条巡检规则
 * （每件=既有面整合，只读零动作；#99 落点列 2）：
 *
 *   deadline（期限临近）   = M09 日程事件（日程待办域搬迁 2026-11-25 起读面=
 *                            本池 schedule-links 包 board /events[提供方 /schedule
 *                            上游同面改锚]）× 每日临期窗口（设置可配）。
 *                            已过期未销事件同样具名（deadline_overdue）。
 *                            日程事件无 caseId 维度（data-provider 注记同源），
 *                            schedule-links 案件关联账富化=具名残项。
 *   evidence（证据缺口）   = cases 读面（juscite.cases.registry /cases）×
 *                            准入 manifest 读面（/cases/:id/manifest）：
 *                            在案无 manifest 申报 = 证据缺口候选。
 *                            「材料清单 vs 已登记逐份比对」的已登记侧 = M05
 *                            evidence registry pending（cases detail 域具名
 *                            pendingModules），本包不冒充逐份核查通过。
 *                            阶段为自由文本，本包不代判案件在办与否——
 *                            evidenceStageExclude 设置供终局阶段排除（缺省空）。
 *   law（法条变更）        = 关注清单（本包设置 lawWatch：{wjbs,label?,caseRef?}）
 *                            × law-library 效力面（L06 /effectivity）基线状态：
 *                            status_code ∉ {'01'} → 通知（03 已修改/04 已废止/
 *                            05 已失效 → law_change；02 尚未施行 → law_not_yet；
 *                            镜像未命中/闭集外 → law_unknown，fail-closed 不编造）。
 *                            基线状态口径：时点窗口/signs_current 不冒充时点比对
 *                            （lccc SXX 闭集）；自动从案件文书抽取引用法条=引用
 *                            引擎域，不在本包（残项具名）。
 *
 * 数据通道（#94 第六节工程裁定 2026-11-24：插件读主程序数据=提供方插件经标准
 * 接口，不在 runtime 开专用数据后门）：本包=消费方，只读 GET
 * /v1/dsh/plugin-api/api/juscite-data-provider/*（cases/schedule/manifest/law
 * 四读面；manifest/law 两面=#114 随本票对提供方的追加读面，记账见 README/
 * PROVENANCE）。地址/凭据与提供方同一 env 注入面：JUSCITE_RUNTIME_URL/
 * JUSCITE_RUNTIME_TOKEN（serve-entry 注入；缺省=具名 503 不冒充空数据）。
 * 票面「经 ctx hub 柜台」原文按裁定改走本通道（hub 无业务数据柜台，
 * AUDIT-CONSISTENCY-20261123 H3）。
 *
 * 定时自持（票面：插件内 scheduler，不新造宿主注册面）：插件内 setInterval
 * （60s，unref）对设置 dailyTime（HH:MM 本地）做当日到达判定 + lastRunDate
 * （meta 表持久化，重启不重跑）去重；错过时点（应用日间启动）= 当日首次到点
 * tick 补跑（每日一次语义）。启动序宽限：提供方地址未注入（serve-entry 在
 * listen 回调才注入 port，晚于挂载）= 调度面暂跳并具名记 lastSchedulerError，
 * 下个 tick 重试——不冒充「巡检失败」刷通知（boot 瞬态 ≠ 数据面故障）；
 * 手动巡检无宽限，读面失败=具名 patrol_error 通知（fail-closed 诚实标注）。
 *
 * 通知面（#163）：业务提醒与巡检建议共用原 tasks DB 的通知事实表；旧 G5
 * outbox 行幂等迁入后清除副本。业务七键/签名已读/原子重汇由 notifications.js
 * 承接；law/evidence 等建议保留 advisory 投影，不能冒充第八业务类。
 * channels:{inApp,desktop} 仍只是消费意图，不代表实际投递。
 * 壳侧轮询/接线（renderer→plugin-api→notification: IPC）= U04 既有链的壳侧
 * 残项（本包零壳改动，不冒充已送达）。
 *
 * 只读纪律（#99 拍板「只读零动作」）：对业务面全 GET 零写（provider 面
 * 只读；上游写路由不桥接）；inject 无 approval（不过审批闸）；events 不订阅
 * 不发射；巡检只写自身通知事实与 settings/runs/meta，不改所读源业务。
 * **巡检零写纪律不因 tasks 承接面改变**：tasks.js 的业务写面
 * （/tasks/* 六通道，用户/工具显式调用）属 M10 待办域功能点本体（日程待办域
 * 搬迁 2026-11-25 自 runtime juscite.tasks.board 承接），巡检核（runPatrol）
 * 对业务面仍全 GET 零写——两入口同一包、纪律各自成立（probe-114 零写断言随
 * 迁改锚巡检核）。
 *
 * @module @juscite/dsh-butler
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { mountTasksFace } from './tasks.js'
import { createTicktickSync } from './ticktick.js'
import { aggregateNotifications, createNotificationService, NOTIFICATION_KINDS, notificationToday } from './notifications.js'
import {
  MAINT_TASK_DEFS, MAINT_TASK_IDS, MAINT_CLEANUP_IDS, MAINT_OWNER_ROUTES,
  DEFAULT_RETENTION_POLICY, normalizeRetentionPolicy, createMaintenanceService, parseMaintTask,
} from './maintenance.js'
import {
  buildRenewalBrief, buildSpecialReview, buildPlaybookProposals, buildPolicyDiffDraft,
  buildSkillsComparison, diffVdrInventory, validDateString,
  parseLedgerRow, parseRenewalState, parseVdrSnapshot, parseVdrWatermark, parseReviewTag,
} from './patrol-reports.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-butler'

/** 工具面 + 同源 HTTP 面（G2）+ 域存储（G5 outbox/settings/runs/meta）。 */
export const inject = ['tools', 'connection', 'storageDomain', 'keychain']

/** 提供方标准接口基路径（#122 步3 分派行；提供方=data-provider 包）。 */
const PROVIDER_BASE = '/v1/dsh/plugin-api/api/juscite-data-provider'

/** 巡检运行史容量上限。 */
const RUNS_CAP = 30
/** 调度 tick 间隔（毫秒）。 */
const TICK_MS = 60_000
/** 挂载后首次 catch-up 判定的启动宽限（等 listen 回调注入 port）。 */
const BOOT_GRACE_MS = 3_000
/** 单次巡检证据规则扫描上限（与提供方 limitParam 值域对齐）。 */
const CASE_SCAN_LIMIT = 200

/** Build an Error carrying the HTTP status the route wrapper should answer with. */
function butlerError(message, status = 400) {
  const error = new Error(message)
  error.butlerStatus = status
  return error
}

/** GET/POST JSON responder（池内同款形态）。 */
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

/* --------------------------------------------------------------- 时间核 ---- */
// 纯日历/时钟算术；巡检规则是 (inputs, today, settings) 的纯函数——同输入
// 两次运行同产出（时钟只在调度触发面与 createdAt 出现，不入判定核）。

/** 本地日期 → 'YYYY-MM-DD'。 */
function todayIso(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 'YYYY-MM-DD' → 'YYYYMMDD'（law-library requireAsOf 口径）。 */
function compactAsOf(dateIso) {
  return dateIso.replaceAll('-', '')
}

/** 'HH:MM' 校验（本地时点设置面）。 */
function validDailyTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

/** ISO datetime 日期部分（前 10 位；非法返回 ''）。 */
function datePartOf(iso) {
  const s = String(iso ?? '')
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ''
}

/** 两个 'YYYY-MM-DD' 的天数差（to − from；纯 UTC 日历差，无时区漂移）。 */
function dayDiff(toIso, fromIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000)
}

/** 本地 'HH:MM' 今日是否已到（now ≥ 今日时点）。 */
function dailyTimeReached(dailyTime, now = new Date()) {
  const [h, m] = String(dailyTime).split(':').map(Number)
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m
}

/* ------------------------------------------------------------- 设置面 ---- */

export const SETTINGS_DEFAULTS = Object.freeze({
  dailyTime: '09:00',
  enabled: true,
  deadlineWindowDays: 7,
  evidenceStageExclude: [],
  lawWatch: [],
  // P13-W176：launch 默认 30 天为可见可改参数（U0164）；选定巡检案卷（runPatrol VDR）。
  launchWindowDays: 30,
  patrolCaseId: null,
  maintenanceRetention: Object.freeze({
    inactiveAccountDays: DEFAULT_RETENTION_POLICY.inactiveAccountDays,
    expiredQuestionnaireDays: DEFAULT_RETENTION_POLICY.expiredQuestionnaireDays,
    protectedRoles: Object.freeze([...DEFAULT_RETENTION_POLICY.protectedRoles]),
    protectSharedMaterials: true,
  }),
})

const SETTINGS_KEYS = new Set(Object.keys(SETTINGS_DEFAULTS))

/** 设置行 parse 校验（G5 storageDomain 表描述；坏行具名拒）。 */
function parseSettings(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw butlerError('settings row must be an object')
  }
  const s = value
  if (!validDailyTime(s.dailyTime)) throw butlerError(`settings.dailyTime 非法：${String(s.dailyTime)}（应为 HH:MM）`)
  if (typeof s.enabled !== 'boolean') throw butlerError('settings.enabled 应为 boolean')
  if (!Number.isInteger(s.deadlineWindowDays) || s.deadlineWindowDays < 0 || s.deadlineWindowDays > 365) {
    throw butlerError('settings.deadlineWindowDays 应为整数 [0, 365]')
  }
  if (!Array.isArray(s.evidenceStageExclude) || s.evidenceStageExclude.some((x) => typeof x !== 'string')) {
    throw butlerError('settings.evidenceStageExclude 应为字符串数组')
  }
  if (!Array.isArray(s.lawWatch)) throw butlerError('settings.lawWatch 应为数组')
  for (const row of s.lawWatch) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw butlerError('lawWatch 行应为对象')
    if (typeof row.wjbs !== 'string' || row.wjbs.trim() === '') throw butlerError('lawWatch 行缺 wjbs（GB 编码）')
    for (const k of Object.keys(row)) {
      if (!['wjbs', 'label', 'caseRef'].includes(k)) throw butlerError(`lawWatch 行字段不闭（允许 wjbs/label/caseRef）：${k}`)
    }
    if (row.caseRef !== undefined && typeof row.caseRef !== 'string') throw butlerError('lawWatch.caseRef 应为字符串')
    if (row.label !== undefined && typeof row.label !== 'string') throw butlerError('lawWatch.label 应为字符串')
  }
  if (!Number.isInteger(s.launchWindowDays) || s.launchWindowDays < 1 || s.launchWindowDays > 365) {
    throw butlerError('settings.launchWindowDays 应为整数 [1, 365]')
  }
  if (!(s.patrolCaseId === null || (typeof s.patrolCaseId === 'string' && s.patrolCaseId.trim() !== ''))) {
    throw butlerError('settings.patrolCaseId 应为 null 或非空字符串')
  }
  if (typeof s.maintenanceRetention !== 'object' || s.maintenanceRetention === null || Array.isArray(s.maintenanceRetention)) {
    throw butlerError('settings.maintenanceRetention 应为对象')
  }
  try { normalizeRetentionPolicy(s.maintenanceRetention) } catch (error) { throw butlerError(error instanceof Error ? error.message : String(error)) }
  return s
}

/** meta 行（调度簿：lastRunDate 重启不重跑）。 */
function parseMeta(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || !(value.lastRunDate === null || (typeof value.lastRunDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.lastRunDate)))) {
    throw butlerError('meta row 需 {lastRunDate: string(YYYY-MM-DD)|null}')
  }
  return value
}

function parseNotification(value) {
  if (typeof value !== 'object' || value === null || typeof value.kind !== 'string' || typeof value.title !== 'string') {
    throw butlerError('notification row 需 {kind,title,...}')
  }
  return value
}

function parseRun(value) {
  if (typeof value !== 'object' || value === null || typeof value.runId !== 'string') {
    throw butlerError('run row 需 {runId,...}')
  }
  return value
}

const DOMAIN_DEF = Object.freeze({
  name: 'butler_state',
  version: 1,
  tables: {
    settings: { parse: parseSettings },
    notifications: { parse: parseNotification },
    runs: { parse: parseRun },
    meta: { parse: parseMeta },
    // P13-W176：维护任务账本与报告水位（本包自身域存储，非业务数据）
    maint_tasks: { parse: parseMaintTask },
    maint_runs: { parse: parseRun },
    renewal_ledger: { parse: parseLedgerRow },
    renewal_state: { parse: parseRenewalState },
    vdr_snapshots: { parse: parseVdrSnapshot },
    vdr_watermarks: { parse: parseVdrWatermark },
    review_tags: { parse: parseReviewTag },
  },
})

/* --------------------------------------------------------- 提供方读通道 ---- */

/** Resolve the provider base URL (config > env); '' when unconfigured.
 * 与 data-provider 同款 per-request 解析：serve-entry 在 listen 回调注入
 * JUSCITE_RUNTIME_URL（实际绑定端口，晚于插件挂载），apply 期缓存会锁死 ''。 */
function resolveBaseUrl(config) {
  if (typeof config?.baseUrl === 'string' && config.baseUrl.trim() !== '') {
    return config.baseUrl.trim().replace(/\/+$/, '')
  }
  const fromEnv = typeof process.env.JUSCITE_RUNTIME_URL === 'string' ? process.env.JUSCITE_RUNTIME_URL.trim() : ''
  return fromEnv === '' ? '' : fromEnv.replace(/\/+$/, '')
}

/**
 * One read-only GET against the provider standard interface. Named 503 when
 * unconfigured (不冒充空数据), named 502/上游状态 on failure.
 * @returns {Promise<{status: number, body: unknown}>}
 */
async function providerRead(baseUrl, path, credentials = {}, prefix = PROVIDER_BASE, method = 'GET') {
  if (baseUrl === '') {
    throw butlerError('提供方回环地址不可用：JUSCITE_RUNTIME_URL 未设置（serve-entry 注入面缺失）', 503)
  }
  const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
  const base = new URL(baseUrl)
  if (base.protocol !== 'http:' || base.username || base.password || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw butlerError('提供方只允许本机 HTTP', 503)
  let res
  try {
    res = await fetch(`${baseUrl}${prefix}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(token === '' ? {} : { authorization: `Bearer ${token}` }),
        ...(new Headers(credentials).get('cookie') ? { cookie: new Headers(credentials).get('cookie') } : {}),
      },
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    })
  } catch (error) {
    throw butlerError(`提供方读失败 ${path}: ${error instanceof Error ? error.message : String(error)}`, 502)
  }
  const body = await res.json().catch(() => null)
  return { status: res.status, body }
}

/* ------------------------------------------------------------- 巡检规则 ---- */
// 三规则=纯确定性函数：输入（读面数据+today+设置）→ findings；零法律裁量、
// 零写、零代判（导出仅供探针/后续复核直调，生产面走巡检核）。

/** 规则一：期限临近（M09 日程事件 × 临期窗口；过期未销具名）。 */
export function ruleDeadline(events, today, windowDays) {
  const findings = []
  for (const ev of events) {
    const day = datePartOf(ev?.start)
    if (day === '') continue // 非法 start 事件跳过（M09 写面已挡；防御具名）
    const diff = dayDiff(day, today) // >0 未到 / 0 当日 / <0 已过期
    if (diff >= 0 && diff <= windowDays) {
      findings.push({ code: 'deadline.due', eventId: String(ev.id), title: String(ev.title), start: String(ev.start), daysUntil: diff })
    } else if (diff < 0) {
      findings.push({ code: 'deadline.overdue', eventId: String(ev.id), title: String(ev.title), start: String(ev.start), daysOverdue: -diff })
    }
  }
  findings.sort((a, b) => (a.code === b.code ? (a.start < b.start ? -1 : 1) : a.code === 'deadline.overdue' ? -1 : 1))
  return { scanned: events.length, findings }
}

/** 规则二：证据缺口（cases × 准入 manifest 在案性；已登记侧=M05 pending）。 */
export function ruleEvidence(cases, manifestOnFileIds, stageExclude) {
  const exclude = new Set(stageExclude)
  const findings = []
  let scanned = 0
  for (const c of cases) {
    const stage = typeof c?.stage === 'string' ? c.stage : ''
    if (stage !== '' && exclude.has(stage)) continue
    scanned += 1
    const id = typeof c?.id === 'string' ? c.id : ''
    if (id === '') continue
    if (!manifestOnFileIds.has(id)) {
      findings.push({ code: 'evidence.no_manifest', caseId: id, title: String(c?.title ?? ''), stage })
    }
  }
  findings.sort((a, b) => (a.caseId < b.caseId ? -1 : 1))
  return { scanned, findings }
}

/** ISO 周键（'YYYY-Www'；findingID 稳定锚——同周重启/重复巡检同 ID）。 */
function isoWeekKeyOf(today) {
  const date = new Date(`${today}T00:00:00Z`)
  if (!Number.isFinite(date.getTime())) throw butlerError('today 须为 YYYY-MM-DD', 400)
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((date - yearStart) / 86_400_000) + 1) / 7)
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

/** 规则四：案件日程覆盖缺口（P08-W06 A0536；cases 全量 × 覆盖读面）。
 * 母本=court-directory ArchiveFileService.getAllWithMissingCalendarEntries 反连接语义。
 * 纯确定性函数：输入=cases 全量＋每案 coverage 读结果＋today → findings；
 * 零法律裁量、零写、零代判（导出仅供探针/复核直调，生产面走巡检核）。
 * findingID 稳定：caseId+kind+weekKey；基础规则只输出「在办案无任何下一次开放
 * 日程/复查」一类（kind=review、declared:false），声明 required_event_kinds 的案
 * 按声明 kind 缺口另列（declared:true）；coverage unavailable 的案不产 finding
 * （fail-closed，不判缺失）；结果为待核安排而非违法缺期。 */
export function ruleCaseCalendarCoverage(cases, coverageRead, today) {
  if (!Array.isArray(cases)) throw butlerError('cases 读面必须是数组', 400)
  const weekKey = isoWeekKeyOf(today)
  const coverageById = new Map((Array.isArray(coverageRead) ? coverageRead : []).map((entry) => [entry?.caseId, entry]))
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
        findingId: `${id}|${gap.kind}|${weekKey}`,
        caseId: id,
        kind: gap.kind,
        declared: gap.declared === true,
        title: String(c?.title ?? ''),
      })
    }
  }
  findings.sort((a, b) => (a.findingId < b.findingId ? -1 : 1))
  return { scanned, unavailable, findings }
}

/** 法条效力基线状态分档（lccc SXX 闭集 EFFECT_CODES 标签照抄；不自行赋义）。 */
export const LAW_STATUS_LABELS = Object.freeze({ '01': '有效', '02': '尚未施行', '03': '已修改', '04': '已废止', '05': '已失效' })

/** 规则三判定核（单件）：效力结果 → finding | null（基线「有效」=不通知）。 */
export function lawFindingOf(watchRow, eff) {
  const wjbs = String(watchRow.wjbs)
  const label = typeof watchRow.label === 'string' && watchRow.label.trim() !== '' ? watchRow.label : null
  if (!eff || eff.found !== true) {
    return { code: 'law.unknown', wjbs, label, statusLabel: 'unknown', detail: 'law-library 镜像未命中=具名缺口不编造（fail-closed）' }
  }
  const sc = typeof eff.status_code === 'string' ? eff.status_code : ''
  const known = sc in LAW_STATUS_LABELS
  const statusLabel = known ? LAW_STATUS_LABELS[sc] : String(eff.status_label ?? 'unknown')
  if (sc === '01') return null
  if (!known) {
    return { code: 'law.unknown', wjbs, label, statusLabel, detail: `效力状态码闭集外（SXX=${sc === '' ? '空' : sc}）=UNKNOWN 不冒充` }
  }
  return { code: sc === '02' ? 'law.not_yet' : 'law.changed', wjbs, label, statusLabel, detail: `基线效力状态=${statusLabel}（时点窗口/signs_current 不冒充时点比对）` }
}

/** K0163（P07-W52）Intake 通知事项聚合核（纯函数，导出仅供探针/复核直调）。
 *
 * 复用源队列「同事项聚合、最多 3 条+摘要/跳转」语义：同 sourceId（事项ID）的
 * 多条 intake 事件合成一行——title=事项标题，detail=逐事件行（\n 分隔，客户端卡
 * 只展示前 3 条+『另有 N 条』摘要并可展开），route='cases'，target={sourceId,
 * caseId}；写现通知表时 notifications.js validate/put 原样，id=kind:sourceId
 * 自动聚合同事项。坏行具名拒绝（缺 sourceId/标题），不编造不吞错。 */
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
  return [...groups.values()].map((group) => ({
    kind: 'intake',
    title: group.title,
    detail: group.lines.join('\n'),
    route: 'cases',
    target: { sourceId: group.sourceId, caseId: group.caseId },
  }))
}

/* ------------------------------------------------------------ 巡检编排 ---- */

/** 路由装配（apply 内调用；deps=巡检核/账本窄投影）。 */
function setupRoutes(apiRoute, deps) {
  // P14-W72：个人清单连接与事件流的会话主体（workspace/access/status 回环判登录）。
  const principal = async (request, personal) => {
    const { status, body } = await providerRead(deps.providerBase(), '/api/juscite-workspace/access/status', request.headers, '/v1/dsh/plugin-api')
    if (status !== 200 || !body?.authenticated || !body.principalId) throw butlerError('请先登录账户与安全', 401)
    if (personal && !body.localOwner) throw butlerError('仅本机账户可连接个人清单', 403)
    return body.principalId
  }
  // P14-W72（A1040）：案件待办事件流只读分页（无 URL 令牌；授权走 cases/access/check）。
  apiRoute('/tasks/events', ['GET'], async request => {
    const params = new URL(request.url).searchParams
    if ([...params.keys()].some(key => !['caseId', 'since'].includes(key))
      || params.getAll('caseId').length !== 1 || params.getAll('since').length > 1) {
      throw butlerError('请指定唯一案件和游标', 400)
    }
    await principal(request, false)
    const caseId = params.get('caseId')
    await deps.tasks.svc.authorizeEvents(caseId, request)
    return json({ ok: true, ...deps.tasks.svc.listEvents(caseId, params.get('since') ?? '0') })
  })
  // P14-W72（A0493）：滴答清单连接配置/清单选择/同步/状态/解绑（5 条）。
  for (const action of ['connect', 'lists', 'sync', 'status', 'disconnect']) {
    const get = ['status', 'lists'].includes(action)
    apiRoute('/ticktick/' + action, [get ? 'GET' : 'POST'], async request => {
      const query = new URL(request.url).searchParams
      if ([...query.keys()].some(key => action !== 'lists' || key !== 'account')) throw butlerError('连接参数请通过表单提交', 400)
      try {
        const input = get ? { account: query.get('account') } : await request.json()
        const result = await deps.tick.dispatch(action, input, () => principal(request, true))
        return json({ ok: true, ...result })
      } catch (error) {
        const code = /^tick_[a-z_0-9]+$/.test(error.code) ? error.code : 'tick_unavailable'
        return json({ ok: false, code, error: code }, Number(error.butlerStatus || error.status) || 503)
      }
    })
  }

  // GET /state —— 调度/设置/容量观测面（只读）。
  apiRoute('/state', ['GET', 'HEAD'], async () => {
    const settings = await deps.getSettings()
    return json({
      ok: true,
      scheduler: { dailyTime: settings.dailyTime, enabled: settings.enabled, deadlineWindowDays: settings.deadlineWindowDays, lastRunDate: await deps.lastRunDate(), lastSchedulerError: deps.lastSchedulerError(), lastActionsResumeError: deps.lastActionsResumeError?.() ?? null },
      evidenceStageExclude: settings.evidenceStageExclude,
      lawWatch: settings.lawWatch,
      counts: deps.counts(),
      provider: { base: deps.providerBase() === '' ? 'missing' : 'configured', source: PROVIDER_BASE },
    })
  })

  // POST /patrol —— 手动「立即巡检」（与 butler_patrol_now 工具同一巡检核）。
  apiRoute('/patrol', ['POST'], async (request) => {
    const result = await deps.runPatrol('manual', request)
    return json({ ok: true, report: result.report, notifications: result.notifications })
  })

  // GET /notifications —— 应用内通知读面（outbox；新→旧）。
  apiRoute('/notifications', ['GET', 'HEAD'], async (request) => {
    const query = new URL(request.url).searchParams
    if (query.get('kind') && !NOTIFICATION_KINDS.includes(query.get('kind'))) throw butlerError('通知分类无效')
    if (!query.has('limit')) {
      deps.notifications.refreshTodos()
      return json(deps.notifications.list({ kind: query.get('kind') || undefined, unread: query.get('unread') === '1',
        page: query.get('page') ?? 1, pageSize: query.get('pageSize') ?? 20 }))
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
  apiRoute('/notifications/read', ['POST'], async request => json(deps.notifications.markRead(await request.json())))
  apiRoute('/notifications/refresh', ['POST'], async request => json(await deps.refreshNotifications(request)))
  apiRoute('/notifications/mail', ['POST'], async request => json(await deps.recordMail(request)))

  // GET/POST /settings —— 定时/窗口/关注清单设置面（本包自身账本；闭键校验）。
  apiRoute('/settings', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      let patch
      try { patch = await request.json() } catch { throw butlerError('settings POST body 必须是 JSON') }
      if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) throw butlerError('settings POST body 必须是对象')
      const unknown = Object.keys(patch).filter((k) => !SETTINGS_KEYS.has(k))
      if (unknown.length > 0) throw butlerError(`settings 字段不闭（允许 ${[...SETTINGS_KEYS].join('/')}）：${unknown.join(',')}`)
      const merged = { ...(await deps.getSettings()) }
      if (patch.dailyTime !== undefined && !validDailyTime(patch.dailyTime)) throw butlerError(`dailyTime 非法：${String(patch.dailyTime)}（应为 HH:MM）`)
      for (const k of SETTINGS_KEYS) if (patch[k] !== undefined) merged[k] = patch[k]
      parseSettings(merged) // 合并后整行复验（fail-closed）
      await deps.saveSettings(merged)
    }
    return json({ ok: true, settings: await deps.getSettings() })
  })
}

/**
 * Register the butler plugin: scheduler + three read-only patrol rules +
 * tool face + same-origin HTTP face + own-domain storage.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ dailyTime?: string, enabled?: boolean, deadlineWindowDays?: number,
 *           evidenceStageExclude?: string[], lawWatch?: unknown[], baseUrl?: string }} [config]
 *        首启种子设置（清单行 config；已存设置优先）。
 */
export function apply(ctx, config) {
  // 日程待办域搬迁（2026-11-25）：M10 待办承接面先挂（tasks.js；存储定位链
  // config.tasksDbPath > JUSCITE_TASKS_BOARD_DB > JUSCITE_DATA_DIR，全链无着落
  // =挂载期具名抛错 fail-closed；6 条 G2 exact 路由[tasks 双面合一条]+插件域
  // 审计账读出口）。
  const tasks = mountTasksFace(ctx, config)
  const notifications = createNotificationService(tasks.db, {
    identity: typeof config?.identity === 'string' && config.identity.trim() !== '' ? config.identity.trim() : 'local',
  })
  const requestHeaders = request => {
    if (request) return request.headers
    try { return ctx.connection.requestHeaders?.() || {} } catch { return {} }
  }
  const state = {
    domain: null,
    openError: null,
    lastSchedulerError: null,
    timer: null,
  }
  const domainReady = ctx.storageDomain.open(DOMAIN_DEF).then(
    async (d) => {
      state.domain = d
      const legacy = [...d.table('notifications').entries()]
      for (const [, row] of legacy) notifications.recordPatrol(row)
      if (legacy.length) await d.table('notifications').deleteMany(legacy.map(([key]) => key))
    },
  ).catch(err => { state.openError = `storageDomain 打开或迁移失败：${err instanceof Error ? err.message : String(err)}` })
  // Full aggregation is an authorized read. Missing/unavailable owners preserve
  // their previous facts and are explicit; they never masquerade as empty data.
  // Never persist private-case counts in the shared notifications table.
  const frontierReminder = async request => {
    const caseId=new URL(request.url).searchParams.get('caseId')
    if(!caseId)return {available:false}
    const read=await providerRead(resolveBaseUrl(config), '/api/juscite-legal/authorities?caseId='+encodeURIComponent(caseId), requestHeaders(request), '/v1/dsh/plugin-api').catch(()=>null)
    if(read?.status!==200||read.body?.ok!==true)return {available:false}
    const {queued,failed,running}=read.body
    return {available:true,queued,failed,running,due:queued+failed>0,
      title:'权威前沿任务',action:{page:'legal-authorities',caseId}}
  }
  const refreshNotifications = async request => {
    const sources = { available: { todo: true }, todo: tasks.db.prepare('SELECT id,title,due,case_id caseId,status FROM tasks').all() }
    const sourceStatus = Object.fromEntries(NOTIFICATION_KINDS.map(kind => [kind, { state: kind === 'todo' ? 'available' : 'unavailable' }]))
    const headers = requestHeaders(request)
    // K0163（P07-W52）：cases intake 事件面优先——每条事件按事项聚合写现通知表
    // （groupIntakeEvents 聚合核；validate/put 原样，id=kind:sourceId 自动同事项
    // 聚合一卡）。事件面缺失/未实现（非 200 或非 available）=降级既有
    // notification-sources intake 巡检源，聚合卡照常；事件行数据无效也降级并
    // 在 sourceStatus 具名标注，不让坏行打断其余通知类刷新。
    const intakeEventsPath = '/api/juscite-cases/intake/events'
    let intakeEventRows = null
    const eventsRead = await providerRead(resolveBaseUrl(config), intakeEventsPath, headers, '/v1/dsh/plugin-api').catch(() => null)
    if (eventsRead !== null && eventsRead.status === 200 && eventsRead.body?.available === true && Array.isArray(eventsRead.body.events)) {
      try {
        intakeEventRows = groupIntakeEvents(eventsRead.body.events)
        sourceStatus.intake = { state: 'available', completeness: 'COMPLETE' }
      } catch (error) {
        intakeEventRows = null
        sourceStatus.intake = { state: 'unavailable', note: `intake 事件面数据无效，已降级巡检源：${String(error?.message ?? error)}` }
      }
    }
    const owners = [
      { path: '/api/juscite-schedule-links/notification-sources', kinds: ['deadline', 'hearing'] },
      { path: '/api/juscite-cases/notification-sources', kinds: ['intake', 'lead', 'mail'] },
      { path: '/api/juscite-calc/notification-sources', kinds: ['advance'] },
    ]
    const results = await Promise.allSettled(owners.map(owner => providerRead(resolveBaseUrl(config), owner.path, headers, '/v1/dsh/plugin-api')))
    for (let index = 0; index < owners.length; index++) {
      const result = results[index]
      const body = result.status === 'fulfilled' && result.value.status === 200 ? result.value.body : null
      for (const kind of owners[index].kinds) {
        if (body?.available?.[kind] === true && Array.isArray(body[kind])) {
          sources.available[kind] = true; sources[kind] = body[kind]
          sourceStatus[kind] = { state: 'available', completeness: ['PARTIAL', 'COMPLETE'].includes(body.partial?.[kind]?.status) ? body.partial[kind].status : 'UNKNOWN' }
          if (body.partial?.[kind]) sourceStatus[kind].partial = {
            status: sourceStatus[kind].completeness,
            missing_due_on: body.partial[kind].missing_due_on,
            missing_paid_on: body.partial[kind].missing_paid_on,
            note: typeof body.partial[kind].note === 'string' ? body.partial[kind].note : '',
          }
        } else {
          sources.available[kind] = false
          sourceStatus[kind] = { state: result.status === 'fulfilled' && [401, 403].includes(result.value.status) ? 'authorization_required'
            : result.status === 'fulfilled' && (result.value.status === 404 || body?.available?.[kind] === false) ? 'not_implemented' : 'unavailable' }
        }
      }
    }
    if (intakeEventRows !== null) {
      // 事件源在场：intake 不再走 notification-sources 巡检源（防同 id 两路重
      // 复行），聚合核不产 intake 行；事件行直接并入 refresh 集合，
      // available.intake=true 维持既有失效清理（claim 删除的投递行 active=0，
      // read_at 原样保留=已投递不冒充已读）。
      delete sources.intake
      sources.available.intake = false
      const aggregated = aggregateNotifications(sources, notificationToday())
      sources.available.intake = true
      notifications.refresh([...aggregated, ...intakeEventRows], sources.available)
    } else {
      notifications.refresh(aggregateNotifications(sources, notificationToday()), sources.available)
    }
    return { ...notifications.list(), available: sources.available, sourceStatus,
      ...(new URL(request.url).searchParams.has('caseId')?{authorityReminder:await frontierReminder(request)}:{}) }
  }
  const recordMail = async request => {
    const input = await request.json()
    if (typeof input?.sourceId !== 'string' || !input.sourceId) throw butlerError('请提供已登记邮件的来源标识')
    const response = await providerRead(resolveBaseUrl(config), '/api/juscite-cases/notification-sources', requestHeaders(request), '/v1/dsh/plugin-api')
    if (response.status !== 200 || response.body?.available?.mail !== true || !Array.isArray(response.body.mail)) throw butlerError('邮件来源尚未提供可核实身份', 503)
    const row = response.body.mail.find(item => item.id === input.sourceId)
    if (!row) throw butlerError('未找到已登记邮件，未写入通知', 404)
    return notifications.recordMail(aggregateNotifications({ available: { mail: true }, mail: [row] }, notificationToday())[0])
  }

  const ready = async () => {
    await domainReady
    if (state.openError !== null) throw butlerError(state.openError, 503)
    return state.domain
  }

  /* ---- 自身账本（唯一写面：outbox/settings/runs/meta；非业务数据） ---- */

  const settingsKey = 'current'
  const metaKey = 'scheduler'
  const renewalStateKey = 'renewal'
  const withSettingsDefaults = (value) => ({
    ...SETTINGS_DEFAULTS, ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}),
    maintenanceRetention: {
      ...SETTINGS_DEFAULTS.maintenanceRetention,
      ...(value?.maintenanceRetention && typeof value.maintenanceRetention === 'object' ? value.maintenanceRetention : {}),
    },
  })
  const getSettings = async () => {
    const domain = await ready()
    const stored = domain.table('settings').get(settingsKey)
    if (stored !== undefined) return withSettingsDefaults(stored)
    // 首启种子：清单行 config 的合法键覆盖缺省（整行复验 fail-closed）。
    const seed = { ...SETTINGS_DEFAULTS, maintenanceRetention: { ...SETTINGS_DEFAULTS.maintenanceRetention } }
    if (config !== null && typeof config === 'object') {
      for (const k of SETTINGS_KEYS) if (config[k] !== undefined) seed[k] = config[k]
    }
    seed.maintenanceRetention = normalizeRetentionPolicy(seed.maintenanceRetention)
    parseSettings(seed)
    await domain.table('settings').put(settingsKey, seed)
    return seed
  }
  const saveSettings = async (settings) => {
    const domain = await ready()
    await domain.table('settings').put(settingsKey, settings)
  }
  const getLastRunDate = async () => {
    const domain = await ready()
    const meta = domain.table('meta').get(metaKey)
    return meta?.lastRunDate ?? null
  }
  const setLastRunDate = async (today) => {
    const domain = await ready()
    await domain.table('meta').put(metaKey, { lastRunDate: today })
  }

  const outboxRowsDesc = () => {
    const rows = notifications.patrolRows()
    rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    return rows
  }
  const countsSnapshot = () => ({
    notifications: notifications.patrolRows().length,
    runs: state.domain.table('runs').size,
  })
  const capTable = async (table, cap) => {
    const t = state.domain.table(table)
    if (t.size <= cap) return
    const keys = [...t.keys()] // Map 迭代序=插入序；头部即最旧
    await t.deleteMany(keys.slice(0, t.size - cap))
  }

  /* ---- P13-W176：维护任务框架（A0548）、续期简报（K0247）、巡检只读报告（U0164） ---- */

  /** 后台任务独立具名服务身份：只带服务头，绝不借用页面 cookie。 */
  const serviceActor = () => (typeof config?.serviceActor === 'string' && config.serviceActor.trim() !== '' ? config.serviceActor.trim() : 'butler-maintenance')

  /**
   * owner 调用：config.maintenanceOwners 仅接可信同进程接口；缺省走提供方回环
   * HTTP（/v1/dsh/plugin-api + owner 路由）。缺 owner/权限不足 → blocked，不冒充
   * 空集合成功。
   */
  const ownerCall = async (taskId, action, payload = {}) => {
    const injected = config?.maintenanceOwners
    if (injected && typeof injected === 'object') {
      const entry = injected[taskId]
      if (typeof entry === 'function') return entry(action, payload)
      if (entry && typeof entry === 'object' && typeof entry[action] === 'function') return entry[action](payload)
    }
    const route = MAINT_OWNER_ROUTES[taskId]?.[action]
    if (!route) return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: `任务 ${taskId} 未接入授权 owner` }
    const base = resolveBaseUrl(config)
    if (base === '') return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: '提供方回环地址未注入，owner 不可达' }
    const token = typeof process.env.JUSCITE_RUNTIME_TOKEN === 'string' ? process.env.JUSCITE_RUNTIME_TOKEN.trim() : ''
    const headers = { accept: 'application/json', 'x-juscite-service-actor': serviceActor() }
    if (route.method !== 'GET') headers['content-type'] = 'application/json'
    if (token !== '') headers.authorization = `Bearer ${token}`
    const callOne = async (bodyOverride) => {
      const init = { method: route.method, headers, redirect: 'error', signal: AbortSignal.timeout(20_000) }
      if (route.method !== 'GET') init.body = JSON.stringify(bodyOverride ?? { ...(route.body ?? {}), ...(payload && typeof payload === 'object' ? payload : {}) })
      const response = await fetch(`${base}/v1/dsh/plugin-api${route.path}`, init)
      const body = await response.json().catch(() => null)
      return { status: response.status, body }
    }
    try {
      // 队列清理：对预览列出的缓存项逐项调现 owner 清理路由（精确、非递归、保留受保护项）。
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
      if (res.body && typeof res.body === 'object') return res.body
      return { ok: false, status: 'failed', reason: 'owner 响应不可读' }
    } catch (error) {
      return { ok: false, status: 'blocked', code: 'owner_unavailable', reason: `owner 不可达：${error instanceof Error ? error.message : String(error)}` }
    }
  }

  const maint = createMaintenanceService({ getDomain: ready, callOwner: ownerCall, now: () => Date.now() })

  async function renewalBriefNow(todayOverride = null) {
    const nowDate = new Date()
    const today = todayOverride || todayIso(nowDate)
    if (!validDateString(today)) throw butlerError('today 须为有效 YYYY-MM-DD')
    try {
      const domain = await ready()
      const rows = [...domain.table('renewal_ledger').entries()].map(([id, value]) => ({ ...value, id: value?.id ?? id }))
      const state = domain.table('renewal_state').get(renewalStateKey) ?? { lastSyncAt: null, lastWeekKey: null }
      return buildRenewalBrief(rows, { today, lastSyncAt: state.lastSyncAt ?? null, nowMs: nowDate.getTime(), staleDays: 30 })
    } catch (error) {
      return buildRenewalBrief([], { today, readError: error, nowMs: nowDate.getTime() })
    }
  }

  async function emitRenewalNotifications(brief, today) {
    if (!brief || brief.status !== 'ok') return []
    const created = []
    const send = (payload) => {
      const result = notifications.recordEvent(payload)
      if (result.created) created.push(result.id)
      return result
    }
    // 0–13 天首次发现即时通知，不等周报（同 (kind, source_key, revision) 去重）。
    for (const item of brief.buckets['0-13']) {
      send({
        kind: 'renewal_brief', sourceId: 'renewal-immediate:' + item.id, revision: item.cancelBy,
        title: `续期即时提醒：${item.contract || item.id}`,
        detail: `距取消/到期 ${item.daysUntil} 天（${item.cancelBy}）；负责人：${item.owner || '未填'}；签署锚点：${item.anchor || '无'}`,
        route: 'butler-notifications', caseId: item.caseId || null,
      })
    }
    // IP 续期 grace/lapsed 单列即时（仅通知，不自动续约/取消/建日历）。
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
    // 周报按 weekKey 去重（同日/同周重复 tick 不重复发）；数据过旧不出周报、不全清。
    if (!brief.stale) {
      const weekKey = isoWeekKeyOf(today)
      const counts = brief.counts
      if (counts['0-13'] + counts['14-44'] + counts['45-89'] > 0) {
        send({
          kind: 'renewal_brief', sourceId: 'renewal-weekly', revision: weekKey,
          title: `续期周报（${weekKey}）`,
          detail: `0–13 天 ${counts['0-13']} 项 / 14–44 天 ${counts['14-44']} 项 / 45–89 天 ${counts['45-89']} 项；缺日期 ${counts.missingDate} 项`,
          route: 'butler-notifications', caseId: null,
        })
        try {
          const domain = await ready()
          const current = domain.table('renewal_state').get(renewalStateKey) ?? { lastSyncAt: null, lastWeekKey: null }
          if (current.lastWeekKey !== weekKey) await domain.table('renewal_state').put(renewalStateKey, { ...current, lastWeekKey: weekKey })
        } catch { /* state bookkeeping is advisory */ }
      }
    }
    return created
  }

  async function runRenewalTask() {
    const brief = await renewalBriefNow()
    if (brief.status !== 'ok') {
      return { status: brief.status === 'unauthorized' ? 'blocked' : 'failed', reason: brief.error || brief.status, summary: brief }
    }
    const emitted = await emitRenewalNotifications(brief, brief.today)
    return { status: 'ok', summary: { ...brief, emitted: emitted.length } }
  }

  for (const def of MAINT_TASK_DEFS) {
    if (def.taskId === 'renewal') {
      maint.registerMaintTask('renewal', { intervalMs: def.defaultIntervalMs, run: runRenewalTask })
      continue
    }
    const action = def.kind === 'cleanup' ? 'preview' : 'scan'
    maint.registerMaintTask(def.taskId, {
      intervalMs: def.defaultIntervalMs,
      run: async () => {
        const settings = await getSettings()
        const payload = action === 'preview' ? { policy: normalizeRetentionPolicy(settings.maintenanceRetention) } : {}
        const outcome = await maint.invokeOwner(def.taskId, action, payload)
        if (outcome.status !== 'ok') return { status: outcome.status, reason: outcome.reason }
        const data = outcome.data
        if (data?.status === 'blocked') return { status: 'blocked', reason: String(data.reason ?? data.message ?? 'owner blocked') }
        if (data?.status === 'failed') return { status: 'failed', reason: String(data.reason ?? data.message ?? 'owner failed') }
        return {
          status: 'ok',
          summary: data?.summary ?? (data && typeof data === 'object'
            ? { ...(data.counts ? { counts: data.counts } : {}), ...(Array.isArray(data.items) ? { items: data.items.length } : {}) }
            : null),
        }
      },
    })
  }

  let maintReadyPromise = null
  const ensureMaint = async () => {
    if (maintReadyPromise === null) {
      maintReadyPromise = (async () => {
        await ready()
        await maint.init()
        return maint
      })().catch(error => {
        state.maintenanceError = `维护任务初始化失败：${error instanceof Error ? error.message : String(error)}`
        throw error
      })
    }
    return maintReadyPromise
  }

  /** 案件 provider 授权可读性（用户请求态经 requestHeaders 透传 cookie；后台无 cookie）。 */
  async function caseReadableByProvider(request, caseId) {
    try {
      const read = await providerRead(resolveBaseUrl(config), `/cases?id=${encodeURIComponent(caseId)}`, requestHeaders(request))
      return read.status === 200
    } catch {
      return false
    }
  }

  /** U0164 巡检只读报告（按请求授权读取；写面仅本包水位/报告状态账本）。 */
  async function buildPatrolReportFor(request, caseId) {
    const domain = await ready()
    const settings = await getSettings()
    const now = Date.now()
    const authorized = await caseReadableByProvider(request, caseId)
    const previousWatermark = domain.table('vdr_watermarks').get('vdr:' + caseId) ?? null
    let vdr
    if (!authorized) {
      vdr = { status: 'blocked', code: 'case_access_denied', reason: '无该案卷授权：不推进水位、不伪称全清', newItems: [], newCount: 0, watermark: previousWatermark }
    } else {
      const snapshot = domain.table('vdr_snapshots').get('vdr:' + caseId)
      if (!snapshot) {
        vdr = { status: 'missing_source', reason: '未导入 VDR 本地清单快照（缺外部连接时请导入快照）', newItems: [], newCount: 0, watermark: previousWatermark }
      } else if (snapshot.complete !== true) {
        vdr = { status: 'incomplete_source', reason: 'VDR 快照来源不完整，不推进水位', newItems: [], newCount: 0, watermark: previousWatermark }
      } else {
        const diff = diffVdrInventory(previousWatermark, snapshot.items)
        const nextWatermark = { caseId, scanId: snapshot.scanId, seenIds: diff.nextSeenIds, updatedAt: now }
        await domain.table('vdr_watermarks').put('vdr:' + caseId, nextWatermark)
        vdr = {
          status: 'ok', baseline: diff.baseline, scanId: snapshot.scanId, previousScanId: previousWatermark?.scanId ?? null,
          newItems: diff.newItems, newCount: diff.newCount, categories: diff.categories,
          highPriorityCount: diff.highPriorityCount, due: diff.due, scannedCount: diff.scannedCount, watermark: nextWatermark,
        }
      }
    }
    let skills
    try {
      const read = await providerRead(resolveBaseUrl(config), '/api/juscite-skills-catalog/list', requestHeaders(request), '/v1/dsh/plugin-api')
      if (read.status !== 200 || !read.body) {
        skills = { status: 'unavailable', reason: `技能目录不可用 HTTP ${read.status}`, network: false }
      } else {
        const list = Array.isArray(read.body.skills) ? read.body.skills : Array.isArray(read.body.items) ? read.body.items : []
        skills = { status: 'ok', ...buildSkillsComparison(list) }
      }
    } catch (error) {
      skills = { status: 'unavailable', reason: error instanceof Error ? error.message : String(error), network: false }
    }
    const tags = [...domain.table('review_tags').entries()].map(([id, row]) => ({ ...row, id: row?.id ?? id }))
    const specialReview = buildSpecialReview(tags)
    const playbook = buildPlaybookProposals(tags)
    let reg
    const regRead = await providerRead(resolveBaseUrl(config), '/api/juscite-legal/reg-policy/items', requestHeaders(request), '/v1/dsh/plugin-api').catch(() => null)
    if (regRead && regRead.status === 200 && Array.isArray(regRead.body?.items)) {
      reg = { sourceAvailable: true, ...buildPolicyDiffDraft(regRead.body.items) }
    } else {
      reg = { sourceAvailable: false, ...buildPolicyDiffDraft([]), note: 'U0165 配方输入未就绪；只生成草稿不改制度' }
    }
    const employment = { status: 'not_configured', reason: '无合法授权/域配置不跑，不接 HRIS', rows: [] }
    const launch = { defaultWindowDays: settings.launchWindowDays, visible: true, configurable: true }
    return { ok: true, caseId, generatedAt: now, vdr, skills, specialReview, playbook, employment, launch, reg }
  }

  /* ---- 巡检核（工具/路由/调度三入口共用；业务面只读） ---- */

  const runPatrol = async (trigger, request) => {
    const domain = await ready()
    const settings = await getSettings()
    const now = new Date()
    const today = todayIso(now)
    const runId = `patrol-${now.getTime()}`
    const report = { runId, trigger, today, rules: {}, ok: true }
    const emitted = []
    const credentials = requestHeaders(request)

    /** 通知写面：同日同发现去重→落 outbox（容量收敛在收尾）。 */
    const emitNotification = async (kind, title, body, ref) => {
      const key = `${today}|${kind}|${JSON.stringify(ref ?? {})}`
      const row = {
        id: key,
        runId,
        rule: kind.split('_')[0],
        kind,
        title,
        body,
        ref: ref ?? {},
        channels: { inApp: true, desktop: true }, // U04 消费面标记（壳侧接线=残项）
        createdAt: now.toISOString(),
      }
      if (!notifications.recordPatrol(row)) return null
      emitted.push(row)
      return row
    }
    /** 规则失败=通知面诚实标注（fail-closed），其余规则继续。 */
    const markRuleError = async (rule, err) => {
      report.rules[rule] = { error: String(err?.message ?? err) }
      report.ok = false
      await emitNotification('patrol_error', `巡检失败：${rule} 规则`, String(err?.message ?? err), { rule })
    }

    // 规则一：期限临近（只读 GET schedule 面）。
    try {
      const sched = await providerRead(resolveBaseUrl(config), '/schedule?limit=1000', credentials)
      if (sched.status !== 200) throw butlerError(`schedule 读面 HTTP ${sched.status}`, 502)
      const events = Array.isArray(sched.body?.events) ? sched.body.events : []
      const { scanned, findings } = ruleDeadline(events, today, settings.deadlineWindowDays)
      for (const f of findings) {
        await emitNotification(
          f.code === 'deadline.due' ? 'deadline' : 'deadline_overdue',
          f.code === 'deadline.due' ? `期限提醒：${f.title}` : `期限已过期：${f.title}`,
          f.code === 'deadline.due'
            ? `${f.start}（${f.daysUntil === 0 ? '今日' : `${f.daysUntil} 天后`}，临期窗口 ${settings.deadlineWindowDays} 天）`
            : `${f.start}（已过期 ${f.daysOverdue} 天未销）`,
          { eventId: f.eventId, start: f.start },
        )
      }
      report.rules.deadline = { scanned, fired: findings.length }
    } catch (err) {
      await markRuleError('deadline', err)
    }

    // 规则二：证据缺口（只读 GET cases 面 × manifest 在案性）。
    try {
      const list = await providerRead(resolveBaseUrl(config), `/cases?limit=${CASE_SCAN_LIMIT}`, credentials)
      if (list.status !== 200) throw butlerError(`cases 读面 HTTP ${list.status}`, 502)
      const cases = Array.isArray(list.body?.cases) ? list.body.cases : []
      const manifestIds = new Set()
      const manifestErrors = []
      for (const c of cases) {
        const id = typeof c?.id === 'string' ? c.id : ''
        if (id === '') continue
        const mf = await providerRead(resolveBaseUrl(config), `/manifest?caseId=${encodeURIComponent(id)}`, credentials)
        if (mf.status === 200) manifestIds.add(id)
        else if (mf.status !== 404) manifestErrors.push(`${id}: HTTP ${mf.status}`)
      }
      if (manifestErrors.length > 0) throw butlerError(`manifest 读面非 200/404：${manifestErrors.slice(0, 3).join('；')}`, 502)
      const { scanned, findings } = ruleEvidence(cases, manifestIds, settings.evidenceStageExclude)
      for (const f of findings) {
        await emitNotification(
          'evidence_gap',
          `证据缺口：${f.title}`,
          `案件 ${f.caseId} 在案无材料清单申报（准入 manifest 缺省；已登记逐份比对=M05 pending 不冒充）${f.stage === '' ? '' : `［阶段：${f.stage}］`}`,
          { caseId: f.caseId },
        )
      }
      report.rules.evidence = { scanned, fired: findings.length }
    } catch (err) {
      await markRuleError('evidence', err)
    }

    // 规则三：法条变更（关注清单 × 效力面基线状态）。
    try {
      const asOf = compactAsOf(today)
      let watched = 0
      let fired = 0
      const lawErrors = []
      for (const row of settings.lawWatch) {
        watched += 1
        const eff = await providerRead(resolveBaseUrl(config), `/law?wjbs=${encodeURIComponent(String(row.wjbs))}&as_of=${asOf}`, credentials)
        if (eff.status !== 200) { lawErrors.push(`${String(row.wjbs)}: HTTP ${eff.status}`); continue }
        // 提供方 /law 响应形状 {ok,source,effectivity}——效力判定体在 effectivity 键。
        const finding = lawFindingOf(row, eff.body?.effectivity)
        if (finding === null) continue
        fired += 1
        const kind = finding.code === 'law.changed' ? 'law_change' : finding.code === 'law.not_yet' ? 'law_not_yet' : 'law_unknown'
        const caseSuffix = typeof row.caseRef === 'string' && row.caseRef !== '' ? `［涉及案件：${row.caseRef}］` : ''
        await emitNotification(kind, `法条效力关注：${finding.label ?? finding.wjbs}`, `${finding.wjbs}：${finding.detail}${caseSuffix}`, {
          wjbs: finding.wjbs,
          statusLabel: finding.statusLabel,
          ...(typeof row.caseRef === 'string' && row.caseRef !== '' ? { caseRef: row.caseRef } : {}),
        })
      }
      if (lawErrors.length > 0) throw butlerError(`law 读面非 200：${lawErrors.slice(0, 3).join('；')}`, 502)
      report.rules.law = { watched, fired }
    } catch (err) {
      await markRuleError('law', err)
    }

    // 规则四：案件日程覆盖缺口（P08-W06 A0536；只读 GET workbench cases 案清单 ×
    // workbench /calendar-coverage 覆盖读面；无第二调度器，沿现 scheduler tick）。
    try {
      const list = await providerRead(resolveBaseUrl(config), `/api/juscite-cases/workbench/cases?limit=${CASE_SCAN_LIMIT}`, credentials, '/v1/dsh/plugin-api')
      if (list.status !== 200) throw butlerError(`cases 读面 HTTP ${list.status}`, 502)
      const caseRows = Array.isArray(list.body?.cases) ? list.body.cases : []
      const ids = caseRows.map((row) => (typeof row?.id === 'string' ? row.id : '')).filter(Boolean)
      const cov = await providerRead(resolveBaseUrl(config), `/api/juscite-cases/workbench/calendar-coverage?caseIds=${encodeURIComponent(ids.join(','))}`, credentials, '/v1/dsh/plugin-api')
      if (cov.status !== 200) throw butlerError(`calendar-coverage 读面 HTTP ${cov.status}`, 502)
      const coverageRows = Array.isArray(cov.body?.coverage) ? cov.body.coverage : []
      const { scanned, unavailable, findings } = ruleCaseCalendarCoverage(caseRows, coverageRows, today)
      for (const f of findings) {
        await emitNotification(
          f.declared ? 'case_calendar_required_gap' : 'case_calendar_gap',
          f.declared ? `声明缺口待核：${f.title}` : `日程缺口待核：${f.title}`,
          `案件 ${f.caseId} 的${({ review: '日程/复查', hearing: '庭期', deadline: '期限' })[f.kind]}当前无开放登记${f.declared ? '（经办人已声明应有）' : ''}；结果为待核安排而非违法缺期，请复核后补项或声明不适用。`,
          { findingId: f.findingId, caseId: f.caseId, kind: f.kind, declared: f.declared },
        )
      }
      report.rules.case_calendar = { scanned, unavailable, fired: findings.length }
    } catch (err) {
      await markRuleError('case_calendar', err)
    }

    // 巡检只读报告（U0164）：选定案卷 VDR 本地清单差量（无授权/来源缺失不推进水位）。
    try {
      const requestCase = request ? new URL(request.url).searchParams.get('caseId') : ''
      const reportCaseId = (requestCase && requestCase.trim()) || settings.patrolCaseId || ''
      if (reportCaseId) {
        const patrolReport = await buildPatrolReportFor(request, reportCaseId)
        report.patrol_report = {
          caseId: reportCaseId, vdr: patrolReport.vdr, skills: patrolReport.skills.status,
          launch: patrolReport.launch, reg: patrolReport.reg.status,
          specialReview: patrolReport.specialReview.stats,
        }
      }
    } catch (err) {
      await markRuleError('patrol_report', err)
    }

    // 运行史 + 调度簿落账（本包自身账本）+ 容量收敛。
    await domain.table('runs').put(runId, { ...report, finishedAt: new Date().toISOString() })
    await setLastRunDate(today)
    await capTable('runs', RUNS_CAP)
    report.notifications = emitted.length
    return { report, notifications: emitted }
  }

  /* ---- 定时自持（插件内 scheduler；不新造宿主注册面） ---- */

  const tick = async () => {
    try {
      const read = await providerRead(resolveBaseUrl(config), '/api/juscite-docs/actions/tick', {}, '/v1/dsh/plugin-api', 'POST')
      if (read.status !== 200 || read.body?.ok !== true) throw Error('文书动作恢复不可用 HTTP '+read.status)
      state.lastActionsResumeError = null
    } catch (error) { state.lastActionsResumeError = error.message }
    try {
      notifications.refreshTodos()
      const settings = await getSettings()
      if (settings.enabled !== true) return
      if (resolveBaseUrl(config) === '') {
        // 启动序宽限：提供方地址未注入（listen 回调晚于挂载）= 瞬态，跳过
        // 本 tick 下次重试；不冒充「巡检失败」刷通知，具名暂存供 /state 暴露。
        state.lastSchedulerError = '提供方地址未注入（启动序瞬态；下个 tick 重试）'
        return
      }
      const today = todayIso()
      if ((await getLastRunDate()) === today) return
      if (!dailyTimeReached(settings.dailyTime)) return
      const access = await providerRead(resolveBaseUrl(config), '/api/juscite-workspace/access/status', {}, '/v1/dsh/plugin-api')
      if (access.status !== 200 || access.body?.enabled !== false) {
        state.lastSchedulerError = '其他来源等待登录后的授权刷新；本插件待办已刷新'
        return
      }
      await runPatrol('scheduled')
      state.lastSchedulerError = null
    } catch (err) {
      // 调度面失败不打断后续 tick；具名暂存由 GET /state 诚实暴露。
      state.lastSchedulerError = String(err?.message ?? err)
    }
  }
  state.timer = setInterval(() => { void tick() }, TICK_MS)
  state.timer.unref?.()
  const bootTimer = setTimeout(() => { void tick() }, BOOT_GRACE_MS) // 错过时点补跑判定（首查）
  bootTimer.unref?.()

  ctx.effect(() => () => {
    clearInterval(state.timer)
    clearTimeout(bootTimer)
    try { maint.dispose() } catch { /* already disposed */ }
    return state.domain?.close()
  })

  // 维护任务框架在域存储就绪后初始化（重放过点任务一次 + 逐任务定时器）。
  void ensureMaint().catch(() => {})

  /* ---- 同源 HTTP 面（G2；本包自身账本 + 巡检触发；业务面零桥接） ---- */

  const ticktick = createTicktickSync(ctx, { tasks, keychain: ctx.keychain })
  ctx.effect(() => () => { void ticktick.close() })
  const deps = {
    tasks,
    tick: ticktick,
    getSettings,
    saveSettings,
    runPatrol,
    notifications,
    refreshNotifications,
    recordMail,
    providerBase: () => resolveBaseUrl(config),
    lastRunDate: () => (state.domain === null ? null : getLastRunDate().catch(() => null)),
    lastSchedulerError: () => state.lastSchedulerError,
    lastActionsResumeError: () => state.lastActionsResumeError,
    outboxRows: () => (state.domain === null ? [] : outboxRowsDesc()),
    counts: () => (state.domain === null ? { notifications: 0, runs: 0 } : countsSnapshot()),
  }

  /**
   * Register one route on the shared API channel. The G2 dispatch path
   * (#122 步3 分派行) already applies the requestRejection Host barrier -
   * same posture as the other pool packages.
   */
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-butler${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        const status = Number(error?.butlerStatus || error?.status) || 400
        return json({ ok: false, error: error instanceof Error ? error.message : String(error), ...(error?.code ? { code: error.code } : {}) }, status)
      }
    },
  }), `juscite-butler: /api/juscite-butler${path}`)

  setupRoutes(apiRoute, deps)
  apiRoute('/authority-reminder',['GET'],async request=>json(await frontierReminder(request)))

  /* ---- P13-W176 路由面（维护任务/续期/巡检报告/通知偏好；主审改口 2026-12-13） ---- */

  // GET/POST /maint/tasks —— 七类任务列表与启停/周期（POST {taskId, enabled?, intervalMs?, runNow?}）。
  apiRoute('/maint/tasks', ['GET', 'HEAD', 'POST'], async (request) => {
    const service = await ensureMaint()
    if (request.method === 'GET' || request.method === 'HEAD') {
      return json({ ok: true, tasks: await service.listTasks(), policy: (await getSettings()).maintenanceRetention })
    }
    let body
    try { body = await request.json() } catch { throw butlerError('请求体必须是 JSON') }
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
    let task = null
    if (Object.keys(patch).length > 0) task = await service.setTask(taskId, patch)
    let run = null
    if (body.runNow === true) run = await service.runOnce(taskId, 'manual')
    return json({ ok: true, ...(task ? { task } : {}), ...(run ? { run } : {}), tasks: await service.listTasks() })
  })

  // POST /maint/preview-cleanup —— 清理类任务只出预览数量（不写业务数据、不落盘令牌）。
  apiRoute('/maint/preview-cleanup', ['POST'], async (request) => {
    const service = await ensureMaint()
    let body
    try { body = await request.json() } catch { throw butlerError('请求体必须是 JSON') }
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    if (!MAINT_CLEANUP_IDS.includes(taskId)) throw butlerError('仅清理类任务支持预览（queue_cleanup/inactive_accounts/questionnaire_cleanup）')
    const settings = await getSettings()
    const policy = body?.policy && typeof body.policy === 'object' ? body.policy : settings.maintenanceRetention
    const preview = await service.previewCleanup(taskId, policy)
    return json({ ok: true, preview })
  })

  // POST /maint/clean —— 凭本进程预览令牌精确执行（重启/无令牌 409 preview_required）。
  apiRoute('/maint/clean', ['POST'], async (request) => {
    const service = await ensureMaint()
    let body
    try { body = await request.json() } catch { throw butlerError('请求体必须是 JSON') }
    const taskId = typeof body?.taskId === 'string' ? body.taskId.trim() : ''
    const previewToken = typeof body?.previewToken === 'string' ? body.previewToken : ''
    if (taskId === '' || previewToken === '') throw butlerError('请提供 taskId 与 previewToken', 400)
    const result = await service.cleanByPreview(taskId, previewToken)
    return json({ ok: true, result })
  })

  // GET/POST /renewal/brief —— 续期只读简报（三桶/缺日期/全清/过旧）；POST 另发即时与周报通知。
  apiRoute('/renewal/brief', ['GET', 'HEAD', 'POST'], async (request) => {
    const url = new URL(request.url)
    let todayOverride = url.searchParams.get('today') || null
    if (request.method === 'POST') {
      const text = await request.text().catch(() => '')
      if (text.trim() !== '') {
        let body
        try { body = JSON.parse(text) } catch { throw butlerError('请求体必须是 JSON') }
        if (body && typeof body === 'object' && body.today !== undefined) todayOverride = String(body.today)
      }
    }
    const brief = await renewalBriefNow(todayOverride)
    let emitted = 0
    if (request.method === 'POST' && brief.status === 'ok') emitted = (await emitRenewalNotifications(brief, brief.today)).length
    return json({ ok: brief.status === 'ok', brief, ...(request.method === 'POST' ? { emitted } : {}) })
  })

  // GET/POST /renewal/ledger —— 绑定待办的人工确认续期台账（不改原待办行）。
  apiRoute('/renewal/ledger', ['GET', 'HEAD', 'POST'], async (request) => {
    const domain = await ready()
    if (request.method === 'GET' || request.method === 'HEAD') {
      const rows = [...domain.table('renewal_ledger').entries()].map(([key, value]) => ({ ...value, id: value?.id ?? key }))
      return json({ ok: true, rows })
    }
    let body
    try { body = await request.json() } catch { throw butlerError('请求体必须是 JSON') }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw butlerError('续期台账行必须是对象')
    if (body.confirmed !== true) throw butlerError('续期台账需人工确认（confirmed:true）')
    if (typeof body.contract !== 'string' || body.contract.trim() === '') throw butlerError('合同名称不能为空')
    if (typeof body.anchor !== 'string' || body.anchor.trim() === '') throw butlerError('签署原文锚点不能为空')
    if (!validDateString(body.cancelBy)) throw butlerError('cancelBy 须为有效 YYYY-MM-DD')
    if (body.kind !== undefined && !['contract', 'ip'].includes(body.kind)) throw butlerError('台账类别仅支持 contract/ip')
    if (body.graceUntil !== undefined && body.graceUntil !== null && !validDateString(body.graceUntil)) throw butlerError('graceUntil 须为有效 YYYY-MM-DD')
    let caseId = typeof body.caseId === 'string' ? body.caseId.trim() : ''
    let taskId = null
    if (body.taskId !== undefined && body.taskId !== null) {
      if (typeof body.taskId !== 'string' || body.taskId.trim() === '') throw butlerError('taskId 须为非空字符串')
      taskId = body.taskId.trim()
      const task = tasks.svc.get(taskId)
      if (!task) throw butlerError('绑定待办不存在', 404)
      if (task.caseId && caseId && task.caseId !== caseId) throw butlerError('续期台账 caseId 与绑定待办不一致')
      if (caseId === '' && task.caseId) caseId = task.caseId
    }
    const id = typeof body.id === 'string' && body.id.trim() !== '' ? body.id.trim() : `renewal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const row = {
      id, taskId, caseId,
      contract: body.contract.trim(), anchor: body.anchor.trim(), cancelBy: body.cancelBy,
      owner: typeof body.owner === 'string' ? body.owner.trim() : '',
      kind: body.kind === 'ip' ? 'ip' : 'contract',
      ...(body.kind === 'ip' && typeof body.graceUntil === 'string' ? { graceUntil: body.graceUntil } : {}),
      confirmedBy: typeof body.confirmedBy === 'string' && body.confirmedBy.trim() !== '' ? body.confirmedBy.trim() : 'local-user',
      confirmedAt: Date.now(), revision: 1,
    }
    await domain.table('renewal_ledger').put(id, row)
    const prevState = domain.table('renewal_state').get(renewalStateKey) ?? { lastSyncAt: null, lastWeekKey: null }
    await domain.table('renewal_state').put(renewalStateKey, { ...prevState, lastSyncAt: Date.now() })
    return json({ ok: true, row })
  })

  // GET/POST /patrol/report —— 巡检只读报告（VDR 差量/技能本地比较/专项例外/雇佣/launch/reg/playbook）。
  apiRoute('/patrol/report', ['GET', 'HEAD', 'POST'], async (request) => {
    let caseId = new URL(request.url).searchParams.get('caseId') || ''
    if (request.method === 'POST') {
      const text = await request.text().catch(() => '')
      if (text.trim() !== '') {
        let body
        try { body = JSON.parse(text) } catch { throw butlerError('请求体必须是 JSON') }
        if (body && typeof body === 'object' && typeof body.caseId === 'string') caseId = body.caseId
      }
    }
    if (caseId.trim() === '') throw butlerError('请选择案卷（caseId）')
    const report = await buildPatrolReportFor(request, caseId.trim())
    return json(report)
  })

  // POST /patrol/vdr-snapshot —— 导入 VDR 本地只读快照（需案卷授权；不联网、不写业务）。
  apiRoute('/patrol/vdr-snapshot', ['POST'], async (request) => {
    let body
    try { body = await request.json() } catch { throw butlerError('请求体必须是 JSON') }
    const caseId = typeof body?.caseId === 'string' ? body.caseId.trim() : ''
    if (caseId === '') throw butlerError('请提供案卷 caseId')
    const scanId = typeof body?.scanId === 'string' ? body.scanId.trim() : ''
    if (scanId === '') throw butlerError('请提供快照 scanId（水位标识）')
    if (typeof body?.complete !== 'boolean') throw butlerError('complete 须为布尔值（来源完整性）')
    if (!Array.isArray(body?.items)) throw butlerError('items 须为数组')
    const items = body.items.map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw butlerError(`items[${index}] 应为对象`)
      if (typeof item.id !== 'string' || item.id.trim() === '') throw butlerError(`items[${index}] 缺 id`)
      if (item.category !== undefined && typeof item.category !== 'string') throw butlerError(`items[${index}].category 应为字符串`)
      if (item.priority !== undefined && !['high', 'normal', 'low'].includes(item.priority)) throw butlerError(`items[${index}].priority 非法`)
      if (item.due !== undefined && item.due !== null && !validDateString(item.due)) throw butlerError(`items[${index}].due 应为有效 YYYY-MM-DD`)
      return { id: item.id.trim(), category: item.category ?? '未分类', priority: item.priority ?? 'normal', due: item.due ?? null }
    })
    const authorized = await caseReadableByProvider(request, caseId)
    if (!authorized) throw butlerError('无该案卷访问授权，未保存 VDR 快照', 403)
    const domain = await ready()
    const snapshot = { caseId, scanId, complete: body.complete, items, importedAt: Date.now() }
    await domain.table('vdr_snapshots').put('vdr:' + caseId, snapshot)
    return json({ ok: true, snapshot: { caseId, scanId, complete: snapshot.complete, count: items.length } })
  })

  // POST /patrol/exception-tag —— 人工确认的专项/一次性例外标签（入历史，排除统计，不改待办）。
  apiRoute('/patrol/exception-tag', ['POST'], async (request) => {
    let body
    try { body = await request.json() } catch { throw butlerError('请求体必须是 JSON') }
    if (body?.confirmed !== true) throw butlerError('专项标签需人工确认（confirmed:true）')
    const label = typeof body?.label === 'string' ? body.label.trim() : ''
    if (label === '') throw butlerError('标签名称不能为空')
    let taskId = null
    if (body.taskId !== undefined && body.taskId !== null) {
      if (typeof body.taskId !== 'string' || body.taskId.trim() === '') throw butlerError('taskId 须为非空字符串')
      taskId = body.taskId.trim()
      if (!tasks.svc.get(taskId)) throw butlerError('绑定待办不存在', 404)
    }
    const domain = await ready()
    const id = `tag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const tag = {
      id, taskId, label, exception: body.exception !== false,
      confirmedBy: typeof body.confirmedBy === 'string' && body.confirmedBy.trim() !== '' ? body.confirmedBy.trim() : 'local-user',
      confirmedAt: Date.now(),
    }
    await domain.table('review_tags').put(id, tag)
    return json({ ok: true, tag })
  })

  // GET/POST /notifications/catalog、/notifications/prefs —— 事件目录与个人作用域偏好（事件×通道）。
  apiRoute('/notifications/catalog', ['GET', 'HEAD'], async () => json(notifications.catalog()))
  apiRoute('/notifications/prefs', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      let body
      try { body = await request.json() } catch { throw butlerError('请求体必须是 JSON') }
      const list = Array.isArray(body?.prefs) ? body.prefs : Array.isArray(body) ? body : [body]
      if (list.length === 0) throw butlerError('请提供偏好设置')
      const applied = list.map((item) => notifications.setPref(item))
      return json({ ok: true, applied, prefs: notifications.getPrefs().prefs })
    }
    const kind = new URL(request.url).searchParams.get('kind') || undefined
    return json(notifications.getPrefs(kind ? { kind } : {}))
  })

  /* ---- 工具面（EXACT-NAME → tool-allowlist → 审批门既有链） ---- */

  ctx.tools.register(defineTool({
    name: 'butler_patrol_now',
    description:
      '管家立即巡检（手动「立即巡检」）：当场跑三条只读巡检规则——期限临近（日程事件×临期窗口）、'
      + '证据缺口（案件×准入材料清单申报）、法条变更（关注清单×法规库效力面）——并把通知落到通知面'
      + '（同日同发现幂等去重）。只读零动作：巡检全程对业务数据零写、不过审批闸；'
      + '某规则读面失败时该规则具名标注为巡检失败（fail-closed），其余规则继续。'
      + '用户问「现在巡一遍/有什么临期事项/帮我检查一遍」或要求立即出巡检报告时使用。',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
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
    execute() {
      return runPatrol('manual')
    },
    presentCall: () => ({ card: 'generic', title: '管家立即巡检', kind: 'read' }),
  }))

  ctx.tools.register(defineTool({
    name: 'butler_notifications',
    policy: 'auto', // 纯本包 outbox 读面直行（#121 批3 definition.policy 出线口径）
    description:
      '管家通知面读出：返回管家巡检通知（期限提醒/期限过期/证据缺口/法条效力关注/巡检失败标注），'
      + '新→旧排列。应用内通知读面；桌面通道由壳按既有通知链消费（title/body 为主键）。'
      + '用户问「有什么通知/巡检发现了什么」时使用。',
    parameters: {
      limit: { type: 'integer', description: '最多返回条数（1..500，缺省 50）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          notifications: { type: 'array', required: true, items: { type: 'object', additionalProperties: true }, description: '通知行（kind/title/body/ref/channels/createdAt）。' },
          count: { type: 'integer', required: true, description: '返回条数。' },
          total: { type: 'integer', required: true, description: 'outbox 总数。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.count === 0
          ? '通知面为空（尚未巡检或无发现）。'
          : `通知 ${value.count}/${value.total}：\n${value.notifications.map((n) => `- [${n.kind}] ${n.title}：${n.body}`).join('\n')}`,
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
