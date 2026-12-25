/**
 * Juscite legal — 深度调研任务状态与终态报告（P02-W16 / U0170 · C023）。
 *
 * 来源登记（见 plugins/dsh-engine/PROVENANCE.md）：
 * - 记录卡 U0170：原件 deep-research SKILL 的 poll/report 模板细节按 C023 增量
 *   归位——研究状态只在计划（plan）或阶段（phase）变化刷新；远端轮询退避规格
 *   （首等约 10 秒、服务端 backoff、两次进度相同加 5 秒）**仅在显式配置远端时**
 *   启用；本机任务直接复用任务事件，不起 Bash sleep。
 * - 仅终态完成（done）时呈现技术储备原型本报告内容（不让二次模型改写）；终态失败或取消
 *   不拉报告（具名 reason）；渲染保留引用锚点（[n]/[^key] 原样保留）而禁主动 HTML
 *   （全部标签转义，引用只作可读文本，不渲染成可点击外链）。
 * - 研究主方法仍归 legal；不接 CMA SDK（记录卡 U0170 明确否决）。任务事件源接线
 *   （P05-W06 消费者）留集成验收；本模块提供状态进料面（POST status）与读取面。
 * - 策略纯函数（刷新策略/退避计算/报告渲染）在 ./deep-research-policy.js，与
 *   探针伪时钟单测共用同一实现；本文件只做挂载与状态记账。
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { onTaskStatus, nextRemotePollDelay, renderReport, defaultNow } from './deep-research-policy.js'

/**
 * 深度调研面挂载：状态进料/读取与报告读取路由 + 同名工具（同现认证路由面；
 * 研究/报告读取按任务 id 直读本模块内存态——任务事件源由消费者按 onTaskStatus 进料）。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ now?: () => number, remoteConfigured?: boolean }} [options]
 *   remoteConfigured=显式配置远端（默认 false：本机任务无退避轮询）。
 */
export function mountDeepResearch(ctx, { now = defaultNow, remoteConfigured = false } = {}) {
  const tasks = new Map()
  const pollState = new Map() // taskId -> {lastProgress, sameProgressStreak}

  const lawError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

  /** 进料（消费者/路由共用）：状态刷新策略 + 进度连退避记账。 */
  const feed = (taskId, snapshot) => {
    const previous = tasks.get(taskId)
    const { refreshed, state } = onTaskStatus(previous, { ...snapshot, taskId }, { now })
    if (refreshed) tasks.set(taskId, state)
    else tasks.set(taskId, { ...previous, updatedAt: now() }) // 无变化只记时间，不产生重复进度事件
    if (remoteConfigured) {
      const previousPoll = pollState.get(taskId) ?? { lastProgress: null, sameProgressStreak: 0 }
      const same = previousPoll.lastProgress !== null && previousPoll.lastProgress === state.progress
      pollState.set(taskId, { sameProgressStreak: same ? previousPoll.sameProgressStreak + 1 : 0, lastProgress: state.progress })
    }
    return { refreshed, state: tasks.get(taskId) }
  }

  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path, methods, requestBody: 'buffered',
    fetch: async request => {
      let status = 200, value
      try { value = { ok: true, ...(await handler(request)) } }
      catch (error) {
        status = error.status || 500
        value = { ok: false, error: error.code || 'deep_research_failed', message: error.message }
      }
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(value), {
        status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
    },
  }), `juscite-legal: ${path}`)

  route('/api/juscite-legal/deep-research/status', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method === 'POST') {
      const body = await request.json()
      const taskId = String(body?.taskId ?? '').trim()
      if (taskId === '') throw lawError('validation_error', 'taskId 必填', 400)
      const fed = feed(taskId, body?.snapshot ?? {})
      return { taskId, refreshed: fed.refreshed, state: fed.state }
    }
    const taskId = new URL(request.url).searchParams.get('taskId') ?? ''
    const task = tasks.get(taskId)
    if (!task) throw lawError('not_found', `深度调研任务不存在: ${taskId}`, 404)
    const remote = remoteConfigured
      ? { nextPollDelayMs: nextRemotePollDelay({ remoteConfigured, ...(pollState.get(taskId) ?? {}) }) }
      : { nextPollDelayMs: null, note: '未配置远端：本机任务直接复用任务事件，无退避轮询' }
    return { taskId, status: task.status, plan: task.plan, phase: task.phase, failReason: task.failReason, updatedAt: task.updatedAt, remote }
  })

  route('/api/juscite-legal/deep-research/report', ['GET', 'HEAD'], async request => {
    const taskId = new URL(request.url).searchParams.get('taskId') ?? ''
    const task = tasks.get(taskId)
    if (!task) throw lawError('not_found', `深度调研任务不存在: ${taskId}`, 404)
    const rendered = renderReport(task.report, task.status)
    if (!rendered.ok) throw lawError('report_unavailable', rendered.reason, 409)
    return { taskId, status: task.status, text: rendered.text, html: rendered.html }
  })

  // 工具面（同现 defineTool 形状；只读两叶：状态与报告）。
  ctx.tools.register(defineTool({
    name: 'deep_research_status',
    description: '读取一个深度调研任务的当前状态（计划/阶段/终态/失败原因/远端轮询建议）。仅在需要向用户如实转述任务进度时使用；不触发新任务。',
    parameters: { task_id: { type: 'string', required: true, description: '深度调研任务 id.' } },
    execute(args) {
      const task = tasks.get(String(args?.task_id ?? ''))
      if (!task) return Promise.resolve({ ok: false, message: `深度调研任务不存在: ${String(args?.task_id ?? '')}` })
      return Promise.resolve({ ok: true, taskId: task.taskId, status: task.status, plan: task.plan, phase: task.phase, failReason: task.failReason })
    },
    presentCall: () => ({ card: 'generic', title: '深度调研状态', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'deep_research_report',
    description: '读取一个已完成深度调研任务的终态报告原文（技术储备原型本呈现，不改写；未完成/失败/取消时不返回报告）。',
    parameters: { task_id: { type: 'string', required: true, description: '深度调研任务 id.' } },
    execute(args) {
      const task = tasks.get(String(args?.task_id ?? ''))
      if (!task) return Promise.resolve({ ok: false, message: `深度调研任务不存在: ${String(args?.task_id ?? '')}` })
      const rendered = renderReport(task.report, task.status)
      return Promise.resolve(rendered.ok ? { ok: true, taskId: task.taskId, status: task.status, report: rendered.text } : { ok: false, message: rendered.reason })
    },
    presentCall: () => ({ card: 'generic', title: '深度调研报告', kind: 'read' }),
  }))

  return { feed, tasks }
}

// ═══════════════════════════════════════════════════════════════════════════
// P05-W06 追加（C023 生命周期）：研究任务 start/status/report/cancel 四动作。
// 只追加，不改上方 P02-W16 已有段。run 状态经 ports.loadRuns/saveRuns 落盘
// （重启恢复：报告/草稿重开可读）；进程内仅保存 AbortController（重启后 run
// 已具终态，无需恢复控制器）。检索经 ports.retrieve 注入（挂载方接现法源读面）；
// 断网（retrieve 抛错）与无命中（空结果返回）分开记账；必需来源不可用不标完整；
// 仅成功终态发布带法源/时点/条款原文锚点的报告；同会话续问（带原 runId 再
// start）追加新报告版本，历史报告可读、原稿不覆盖；cancel 中断并丢草稿、无报告。
// ═══════════════════════════════════════════════════════════════════════════

/** 14 项分流表（C023 原 31–62 实列 14 项，硬编码；命中即改走现有适用入口，
 * 不建研究任务，不假装 Westlaw）。entry 均为现产品已注册工具名。 */
export const DEEP_RESEARCH_REDIRECTS = [
  { key: 'full_text', label: '原文', entry: 'statute_lookup', note: '法规/条文原文定位走法条链，不建研究任务', pattern: /(?:《[^》]{1,40}》|法规|法条|条文|文件|文书)[^。]{0,12}(?:原文|全文)|(?:原文|全文)[^。]{0,6}(?:是什么|怎么(?:说|规定)|拿来|给我|调取|看看)/ },
  { key: 'single_summary', label: '单件摘要', entry: 'document_get', note: '对单份文书摘要先取原文，走 docs 读面', pattern: /(?:摘要|总结|概括)\s*(?:一下)?\s*(?:这|该)(?:份|个|篇)(?:文件|文书|合同|判决|文档|协议)/ },
  { key: 'statistics', label: '统计', entry: 'calc_calculate', note: '统计走计算器面，不建研究任务', pattern: /(?:统计|汇总)[^。]{0,12}(?:数据|数字|条数|金额|案件|笔数)/ },
  { key: 'computation', label: '计算', entry: 'calc_calculate', note: '计算走计算器面，不建研究任务', pattern: /(?:计算|算一下|算出)[^。]{0,14}(?:金额|利息|天数|比例|总额|数额|赔偿)|\d+(?:\.\d+)?\s*[＋+\-－×x*\÷/／]\s*\d+(?:\.\d+)?/ },
  { key: 'prediction', label: '预测', entry: 'legal_consult', note: '产品不出结果预测；走咨询链并明示局限，不假装预测', pattern: /(?:预测|预判|估计一下|胜算|胜诉率|把握(?:有)?多大|能不能赢|会不会输)/ },
  { key: 'drafting', label: '起草', entry: 'document_create', note: '文书起草走 docs 域建文书，不建研究任务', pattern: /(?:起草|帮我拟|拟一份|写一份)[^。]{0,14}(?:起诉状|合同|函|通知书|协议|意见书|答辩状|律师函|声明)/ },
  { key: 'party_lookup', label: '人物查询', entry: 'opponent_research', note: '人物/对手公开文书研究走对手·法官分析面', pattern: /(?:查询|调查|查一下|背景调查)[^。]{0,12}(?:律师|法官|对方(?:公司|企业|当事人)?|被告|原告)[^。]{0,8}(?:背景|信息|公开文书|涉诉|被执行)?/ },
  { key: 'domain_not_covered', label: '未覆盖域', entry: 'legal_consult', note: '本地镜像未覆盖的域走咨询链并如实说明', pattern: /(?:镜像|本地(?:法)?(?:库|镜)|法规库)[^。]{0,6}(?:没有|不覆盖|查不到|未收录)|(?:不|非)属于[^。]{0,8}(?:研究|调研)(?:范围|域)|(?:研究|调研)范围(?:之外|以外)/ },
  { key: 'over_three_domains', label: '超三域', entry: 'legal_research_start', note: '最多三域：请按域拆分为多次研究任务再发起', pattern: null }, // 动态项：startDeepResearch 内按域词表计数>3 判定
  { key: 'boolean_query', label: '布尔', entry: 'pkulaw_search', note: '布尔检索式走外部法源检索构造面', pattern: /布尔(?:逻辑|检索|运算|表达式)|(?:AND|OR|NOT)\s+(?:AND|OR|NOT|\()/i },
  { key: 'enforcement', label: '执行', entry: 'opponent_research', note: '被执行/执行记录查询走对手研究企业分支', pattern: /(?:强制)?执行[^。]{0,10}(?:查询|信息|记录|案件)|查(?:一下)?(?:对方|被执行人)[^。]{0,8}(?:执行|失信)/ },
  { key: 'exhaustive_results', label: '穷举结果', entry: 'pkulaw_search', note: '穷举检索走确认链（coverage 明示截断，不冒全量）', pattern: /(?:穷尽|穷举|列出全部|所有)[^。]{0,10}(?:检索结果|判例|案例|文书|判决)|一网打尽/ },
  { key: 'cause_of_action', label: '案由', entry: 'case_search', note: '案由定性对照走类案检索，不建研究任务', pattern: /案由\s*(?:是什么|如何|怎么|确定|定性|选择)?|(?:这|本)案[^。]{0,6}案由/ },
  { key: 'exhaustive_facts', label: '穷举事实', entry: 'legal_consult', note: '事实梳理走咨询链与在案材料，不做研究任务', pattern: /(?:穷尽|穷举|梳理|列全|列明)[^。]{0,8}(?:全部|所有|有关)?(?:事实|证据)(?:清单|链条)?/ },
]

/** 域词表（超三域判定；仅识别、不赋义——命中即提示拆分）。 */
const RESEARCH_DOMAIN_LEXICON = ['劳动', '合同', '侵权', '婚姻', '继承', '知识产权', '公司', '刑事', '行政', '涉外', '破产', '证券', '保险', '票据', '海商']

/** 14 项分流匹配：命中返回 { redirect, label, note }，未命中返回 null。
 * 超三域项按域词表计数动态判定（>3）。 */
export function matchResearchRedirect(question) {
  const text = String(question ?? '')
  for (const item of DEEP_RESEARCH_REDIRECTS) {
    if (item.pattern === null) continue
    if (item.pattern.test(text)) return { redirect: item.entry, label: item.label, note: item.note, key: item.key }
  }
  const domains = [...new Set(RESEARCH_DOMAIN_LEXICON.filter((word) => text.includes(word)))]
  if (domains.length > 3) {
    const item = DEEP_RESEARCH_REDIRECTS.find((entry) => entry.key === 'over_three_domains')
    return { redirect: item.entry, label: item.label, note: item.note, key: item.key, domains }
  }
  return null
}

/** 进程内取消注册表（runId → AbortController）。 */
const deepRunControllers = new Map()

const deepResearchError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

const DATE8 = /^\d{8}$/
const foldRunAsOf = (value) => {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const folded = String(value).trim().replaceAll('-', '')
  if (!DATE8.test(folded)) throw deepResearchError('validation_error', `asOf 须为 YYYYMMDD 或 YYYY-MM-DD，收到：${value}`)
  return folded
}

/** 研究运行推进（后台）：检索→来源记账→（成功终态）发布报告追加版本。 */
async function advanceDeepRun(run, ports, signal, { followUp = false } = {}) {
  const persist = () => {
    const runs = ports.loadRuns()
    const index = runs.findIndex((item) => item.runId === run.runId)
    if (index >= 0) runs[index] = run
    else runs.push(run)
    ports.saveRuns(runs)
  }
  run.updatedAt = ports.now?.() ?? new Date().toISOString()
  persist()
  try {
    if (!ports.retrieve) throw deepResearchError('research_retrieve_unavailable', '研究检索面未注入（retrieve 端口不可用）', 503)
    const outcome = await ports.retrieve({ question: run.question, domains: run.domains, jurisdiction: run.jurisdiction, asOf: run.asOf, signal })
    if (signal.aborted) return // cancel 已落终态，检索返回不覆盖
    const sources = Array.isArray(outcome?.sources) ? outcome.sources : []
    run.sources = sources
    // 断网与无命中分开：retrieve 抛错走 catch 记 networkError；空结果记 noHits。
    run.noHits = sources.length === 0
    run.phase = 'synthesis'
    const required = Array.isArray(outcome?.requiredSourceIds) ? outcome.requiredSourceIds : []
    const requiredMissing = required.filter((id) => !sources.some((source) => source.sourceId === id && source.ok === true))
    // 必需来源不可用不标完整；仅成功终态发布报告。
    if (requiredMissing.length > 0) {
      run.status = 'failed'
      run.failReason = `必需来源不可用：${requiredMissing.join('、')}（不标完整）`
      run.complete = false
      run.updatedAt = ports.now?.() ?? new Date().toISOString()
      persist()
      return
    }
    const anchors = sources
      .filter((source) => source.ok === true)
      .map((source) => ({
        sourceId: source.sourceId,
        title: source.title ?? '',
        ...(source.wjbs ? { wjbs: source.wjbs } : {}),
        ...(source.contentCode ? { contentCode: source.contentCode } : {}),
        ...(source.excerpt ? { excerpt: source.excerpt } : {}),
        ...(source.applicableDate ? { applicableDate: source.applicableDate } : {}),
      }))
    const asOfLabel = run.asOf ? `${run.asOf.slice(0, 4)}-${run.asOf.slice(4, 6)}-${run.asOf.slice(6, 8)}` : '未给（效力不签现行）'
    const lines = []
    lines.push(`## 深度研究报告（v${run.reports.length + 1}）`)
    lines.push('')
    lines.push(`**问题**：${run.question}`)
    lines.push(`**司法辖区**：${run.jurisdiction}｜**时点**：${asOfLabel}｜**域**：${run.domains.join('、')}`)
    lines.push('')
    lines.push('### 法源与条款原文锚点')
    if (anchors.length === 0) lines.push('-（无命中：本域本地来源零命中，如实记录，不冒全量。）')
    for (const anchor of anchors) {
      lines.push(`- ${anchor.title}${anchor.wjbs ? `（WJBS ${anchor.wjbs}` : ''}${anchor.contentCode ? ` ${anchor.contentCode}` : ''}${anchor.wjbs ? '）' : ''}${anchor.applicableDate ? ` 适用日期 ${anchor.applicableDate}` : ''}${anchor.excerpt ? `：${anchor.excerpt}` : ''}`)
    }
    run.reports.push({
      version: run.reports.length + 1,
      publishedAt: ports.now?.() ?? new Date().toISOString(),
      text: lines.join('\n'),
      anchors,
      complete: true,
      followUp,
    })
    run.drafts = []
    run.status = 'completed'
    run.phase = 'done'
    run.complete = true
    run.updatedAt = ports.now?.() ?? new Date().toISOString()
    persist()
  } catch (error) {
    if (signal.aborted) return // 取消优先：不覆盖 cancelled 终态
    // 断网与无命中分开：这里只记断网/失败（无命中在成功返回空结果分支）。
    run.status = 'failed'
    run.failReason = String(error?.message ?? error)
    run.networkError = true
    run.noHits = false
    run.complete = false
    run.updatedAt = ports.now?.() ?? new Date().toISOString()
    persist()
  }
}

/**
 * start：研究任务发起点。
 * @param input {question, jurisdiction?, asOf?, domains?, runId?, signal?}
 *   未给辖区 → { need_jurisdiction:true, runId:null } 不建任务；14 项分流命中
 *   → { redirect } 不建任务；domains>3 具名拒绝（限三域）；带已存在 runId=同
 *   会话续问（历史报告可读，新报告追加不覆盖原稿）。
 * @param ports {loadRuns, saveRuns, retrieve?, now?}
 */
export async function startDeepResearch(input, ports) {
  const question = String(input?.question ?? '').trim()
  if (!question) throw deepResearchError('validation_error', 'legal_research_start 需要非空 question')
  if (!ports || typeof ports.loadRuns !== 'function' || typeof ports.saveRuns !== 'function') {
    throw deepResearchError('research_storage_unavailable', '研究 run 存储面未注入（loadRuns/saveRuns）', 503)
  }
  // 14 项分流（C023）：命中即改走现有入口，不建研究任务。
  const jurisdiction = String(input?.jurisdiction ?? '').trim()
  if (!jurisdiction) return { created: false, taskId: null, need_jurisdiction: true, note: '未给司法辖区：先问辖区，不建研究任务' }
  const redirect = matchResearchRedirect(question)
  if (redirect) return { created: false, taskId: null, ...redirect }
  input?.signal?.throwIfAborted()
  const asOf = foldRunAsOf(input?.asOf)
  const domains = (Array.isArray(input?.domains) ? input.domains : []).map((d) => String(d ?? '').trim()).filter(Boolean)
  if (domains.length === 0) throw deepResearchError('validation_error', '研究至少需要 1 个域')
  if (domains.length > 3) throw deepResearchError('too_many_domains', `最多三域（C023）：收到 ${domains.length} 个域，请拆分`, 400)

  const runs = ports.loadRuns()
  const existing = input?.runId ? runs.find((item) => item.runId === String(input.runId)) : undefined
  if (input?.runId && !existing) throw deepResearchError('not_found', `续问的原研究任务不存在：${input.runId}`, 404)
  if (existing && existing.threadId !== input?.threadId) throw deepResearchError('not_found', '当前会话没有该研究任务', 404)
  if (existing && existing.status === 'running') throw deepResearchError('already_running', '该研究任务仍在进行中，不能重复发起', 409)

  const run = existing
    ? { ...existing, status: 'running', phase: 'retrieval', failReason: null, networkError: null, noHits: null, complete: false, updatedAt: ports.now?.() ?? new Date().toISOString() }
    : {
        runId: `dr_${randomUUID()}`,
        question,
        threadId: input?.threadId,
        readToken: randomUUID(),
        jurisdiction,
        asOf,
        domains,
        status: 'running',
        phase: 'retrieval',
        sources: [],
        drafts: [],
        reports: [],
        networkError: null,
        noHits: null,
        failReason: null,
        complete: false,
        createdAt: ports.now?.() ?? new Date().toISOString(),
        updatedAt: ports.now?.() ?? new Date().toISOString(),
      }
  if (existing) Object.assign(run, { question, jurisdiction, asOf, domains, sources: [] }) // 续问可换措辞：原问题存于既有报告版本，不回写覆盖历史
  const controller = new AbortController()
  const abort = () => cancelDeepResearch(run.runId, ports)
  const current = runs.findIndex((item) => item.runId === run.runId)
  if (current < 0) runs.push(run)
  else runs[current] = run
  ports.saveRuns(runs)
  deepRunControllers.set(run.runId, controller)
  input?.signal?.addEventListener('abort', abort, { once: true })
  void advanceDeepRun(run, ports, controller.signal, { followUp: !!existing })
    .catch((error) => console.error('legal deep research persistence failed', error))
    .finally(() => {
      input?.signal?.removeEventListener('abort', abort)
      if (deepRunControllers.get(run.runId) === controller) deepRunControllers.delete(run.runId)
    })
  return {
    created: true, taskId: run.runId, runId: run.runId, status: run.status, phase: run.phase,
    followUp: !!existing, reportQuery: run.readToken
      ? `/api/juscite-legal/research-runs?id=${run.runId}&token=${run.readToken}` : null,
  }
}

/** status：返回阶段与已取得来源；断网与无命中分开记账。 */
export function getDeepResearchStatus(runId, ports) {
  const id = String(runId ?? '').trim()
  if (!id) throw deepResearchError('validation_error', 'legal_research_status 需要非空 runId')
  const run = (ports.loadRuns()).find((item) => item.runId === id)
  if (!run) throw deepResearchError('not_found', `深度研究任务不存在: ${id}`, 404)
  return {
    runId: run.runId,
    status: run.status,
    phase: run.phase,
    sources: run.sources,
    sourceCount: run.sources.length,
    networkError: run.networkError === true,
    noHits: run.noHits === true,
    failReason: run.failReason,
    complete: run.complete === true,
    reportVersions: run.reports.map((report) => report.version),
  }
}

/** report：仅成功终态发布（带法源/时点/条款原文锚点）；续问历史报告按版本可读。 */
export function getDeepResearchReport(runId, ports, { version } = {}) {
  const id = String(runId ?? '').trim()
  if (!id) throw deepResearchError('validation_error', 'legal_research_report 需要非空 runId')
  const run = (ports.loadRuns()).find((item) => item.runId === id)
  if (!run) throw deepResearchError('not_found', `深度研究任务不存在: ${id}`, 404)
  if (run.status !== 'completed' && !(Number.isSafeInteger(version) && run.reports.some((report) => report.version === version))) {
    throw deepResearchError('report_unavailable', run.status === 'cancelled' ? '任务已取消：无报告' : `任务未完成（${run.status}${run.failReason ? `：${run.failReason}` : ''}）：仅成功终态发布报告`, 409)
  }
  const wanted = Number.isSafeInteger(version) && version > 0 ? version : run.reports.length
  const report = run.reports.find((item) => item.version === wanted)
  if (!report) throw deepResearchError('report_unavailable', `该版本报告不存在（现有版本：${run.reports.map((r) => r.version).join('、')}）`, 404)
  return { runId: run.runId, version: report.version, status: run.status, publishedAt: report.publishedAt, complete: report.complete, anchors: report.anchors, text: report.text, followUp: report.followUp }
}

/** cancel：中断并丢草稿；取消后无报告（未完成终态不可发布）。 */
export function cancelDeepResearch(runId, ports) {
  const id = String(runId ?? '').trim()
  if (!id) throw deepResearchError('validation_error', 'legal_research_cancel 需要非空 runId')
  const controller = deepRunControllers.get(id)
  if (controller && !controller.aborted) controller.abort()
  const runs = ports.loadRuns()
  const run = runs.find((item) => item.runId === id)
  if (!run) throw deepResearchError('not_found', `深度研究任务不存在: ${id}`, 404)
  if (run.status === 'running') {
    run.status = 'cancelled'
    run.phase = 'cancelled'
    run.drafts = [] // 丢草稿
    run.updatedAt = ports.now?.() ?? new Date().toISOString()
    ports.saveRuns(runs)
  }
  deepRunControllers.delete(id)
  return { runId: id, cancelled: true, status: run.status, reports: run.reports.length, draftDiscarded: true }
}
