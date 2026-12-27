import { completeTurn } from './pi-adapter.js'
import { normalizeQueryKey } from './core-utils.js'
import {
  LOCAL_LEGAL_DATA_TOOLS, LOCAL_RESEARCH_RECORD_TOOLS,
  LEGAL_RESEARCH_MAX_CANDIDATES, LEGAL_RESEARCH_LOCAL_REFINEMENT_MAX_CANDIDATES,
  buildCaseReadinessNote, onlySelectedTools, withoutAllTools,
  extractLegalSearchCandidates, extractCitableLegalEvidence, extractVerifiedLegalReadIds,
  legalSearchQueriesFromToolInput, buildMissingLegalReadRetryRequest,
} from './runner-extract.js'
import {
  DERIVED_LOCAL_RECALL_MAX_QUERIES, DERIVED_LOCAL_RECALL_BATCH_SIZE,
  extractDerivedLocalRecallQueries,
} from './runner-candidates.js'

export class ChatAbortedError extends Error {
  constructor() {
    super('研究已取消')
    this.name = 'ChatAbortedError'
  }
}

export function createRunnerState(options) {
  const started = Date.now()
  const records = options.records
  const reopened = options.resumeRecordId ? records.reopenResearchRecord(options.resumeRecordId, options.request) : undefined
  const record = reopened ?? records.createResearchRecord(options.request, options.caseId ?? '')
  options.onRecord?.(record.id)
  const sessionBaseId = `${options.sessionPrefix}-research`
  const state = {
    started, options, records, record,
    caseReadinessNote: buildCaseReadinessNote(options.caseReadiness, options.request),
    tools: onlySelectedTools(options.tools, [...LOCAL_LEGAL_DATA_TOOLS, ...LOCAL_RESEARCH_RECORD_TOOLS]),
    noTools: withoutAllTools(options.tools),
    searchTools: onlySelectedTools(options.tools, ['search_laws_batch']),
    readTools: onlySelectedTools(options.tools, ['get_law_articles_batch']),
    mcpOutputs: [], toolErrors: [], evidence: [], candidates: [],
    queries: new Set(), candidateDispositions: new Map(), candidateWorksetIds: new Set(),
    candidatePoolSearchGaps: [], derivedLocalRecallQueries: new Set(),
    candidateWorkingSetLimit: Math.max(1, Math.floor(options.candidateWorkingSetLimit ?? LEGAL_RESEARCH_MAX_CANDIDATES)),
    candidateLocalRefinementLimit: Math.max(1, Math.floor(options.candidateLocalRefinementLimit ?? LEGAL_RESEARCH_LOCAL_REFINEMENT_MAX_CANDIDATES)),
    readCount: 0, chunks: 0, recordError: undefined,
    raw: '', matrix: [], response: '', sections: [], scope: null, initialBranchIds: null, prompt: '',
    sessionBaseId, sessionGeneration: 0, activeSessionId: `${sessionBaseId}-stage-0`, boundedStageGeneration: 0,
    boundedStageFirstContentTimeoutMs: Math.max(1, Math.floor(options.boundedStageFirstContentTimeoutMs ?? 15e4)),
    boundedStageFirstContentRetryCount: Math.max(0, Math.floor(options.boundedStageFirstContentRetryCount ?? 1)),
    modelStartIntervalMs: Math.max(0, Math.floor(options.modelStartIntervalMs ?? 0)),
    nextModelStartAt: 0, modelStartGate: Promise.resolve(), visibleReasoningOwner: null,
  }
  if (reopened) {
    state.mcpOutputs.push(...reopened.events.map((e) => ({ tool: e.tool, output: e.output })))
    for (const e of reopened.events) {
      state.candidates.push(...extractLegalSearchCandidates(e.tool, e.output, e.input))
      if (e.tool.includes('search_laws')) legalSearchQueriesFromToolInput(e.input).forEach((q) => state.queries.add(normalizeQueryKey(q)))
      const found = extractCitableLegalEvidence(e.tool, e.output, e.input)
      if (found.length) { state.readCount++; state.evidence.push(...found) }
    }
    options.log?.(`deep research resumed record=${record.id} events=${reopened.events.length} queries=${state.queries.size} evidence=${state.evidence.length}`)
  }
  options.log?.(`executor=continuous-research-with-record-and-stage-rollover record=${record.id}`)
  return state
}

export function boundedStageSession(state, label) {
  state.boundedStageGeneration += 1
  const safeLabel = label.replace(/[^a-z0-9-]+/giu, '-').replace(/^-+|-+$/gu, '') || 'stage'
  return `${state.sessionBaseId}-${safeLabel}-${state.boundedStageGeneration}`
}

export function rotateSession(state, reason) {
  state.sessionGeneration += 1
  state.activeSessionId = `${state.sessionBaseId}-stage-${state.sessionGeneration}`
  state.options.log?.(`continuous research transport rollover stage=${state.sessionGeneration} reason=${reason} record=${state.record.id}`)
}

export function boundedFirstContentControl(state, label) {
  return {
    firstContentTimeoutMs: state.boundedStageFirstContentTimeoutMs,
    firstContentRetryCount: state.boundedStageFirstContentRetryCount,
    firstContentTimeoutLabel: label,
  }
}

export const queryCompleted = (state, value) => state.queries.has(normalizeQueryKey(value))

function recordLegalToolResult(state, tool, output, input) {
  try { state.records.appendResearchEvent(state.record.id, { tool, input, output }) } catch (error) { state.recordError = error }
  state.mcpOutputs.push({ tool, output })
  const discovered = extractLegalSearchCandidates(tool, output, input)
  state.candidates.push(...discovered)
  if (tool.includes('search_laws')) {
    discovered.forEach((c) => { if (c.id && state.candidateDispositions.get(c.id)?.decision === 'defer') state.candidateDispositions.delete(c.id) })
    legalSearchQueriesFromToolInput(input).forEach((q) => state.queries.add(normalizeQueryKey(q)))
  }
  const found = extractCitableLegalEvidence(tool, output, input)
  if (found.length) { state.readCount++; state.evidence.push(...found) }
  state.options.onToolResult?.(tool, output, input)
}

async function waitForModelStartSlot(state) {
  if (!state.modelStartIntervalMs) return
  const turn = state.modelStartGate.then(async () => {
    const waitMs = Math.max(0, state.nextModelStartAt - Date.now())
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs))
    if (state.options.signal?.aborted) throw new ChatAbortedError()
    state.nextModelStartAt = Date.now() + state.modelStartIntervalMs
  })
  state.modelStartGate = turn.catch(() => {})
  await turn
}

async function executeInvokeAttempt(state, ctx, enabledTools, control) {
  let stageActivityTimedOut = false
  const stageActivityController = control?.firstContentTimeoutMs ? new AbortController() : null
  const signals = [state.options.signal, control?.signal, stageActivityController?.signal].filter(Boolean)
  const invocationSignal = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  let timer
  const stopTimer = () => { if (timer) clearTimeout(timer); timer = undefined }
  const markActivity = () => {
    stopTimer()
    if (!stageActivityController || !control?.firstContentTimeoutMs || stageActivityController.signal.aborted) return
    timer = setTimeout(() => { stageActivityTimedOut = true; stageActivityController.abort() }, control.firstContentTimeoutMs)
  }
  markActivity()
  try {
    const enabledToolIds = enabledTools ? Object.keys(enabledTools).filter((name) => enabledTools[name]) : []
    const result = await completeTurn({
      prompt: ctx.prompt,
      ...(enabledToolIds.length ? { tools: enabledToolIds } : { toolPolicy: 'none' }),
      signal: invocationSignal, timeoutMs: control?.firstContentTimeoutMs,
      onToolResult: (tool, output, input) => {
        markActivity()
        state.options.onTool?.(tool)
        if (LOCAL_LEGAL_DATA_TOOLS.includes(tool)) recordLegalToolResult(state, tool, output, input)
        state.options.onActivity?.()
      },
      stopAfterToolResult: control?.stopAfterToolResult,
    })
    for (const ev of result.toolEvents) {
      if (ev.isError) {
        state.toolErrors.push({ tool: ev.tool, error: String(ev.output ?? '') })
        state.options.onToolError?.(ev.tool, String(ev.output ?? ''), 0, JSON.stringify(ev.input ?? null).slice(0, 500))
      }
    }
    if (result.text.trim()) markActivity()
    state.chunks++
    state.options.onActivity?.()
    stopTimer()
    if (state.recordError) throw new Error('研究记录保存失败，未交付未经完整留存的报告')
    return { ok: true, value: result.text }
  } catch (error) {
    stopTimer()
    return { ok: false, error, stageActivityTimedOut }
  }
}

async function handleInvokeFailure(state, ctx, nextPrompt, control, error, stageActivityTimedOut) {
  if (stageActivityTimedOut) {
    const maxRetries = Math.max(0, Math.floor(control?.firstContentRetryCount ?? 0))
    if (ctx.firstContentRetryAttempt < maxRetries) {
      ctx.firstContentRetryAttempt += 1
      ctx.sessionId = control?.sessionId ? `${control.sessionId}-idle-${ctx.firstContentRetryAttempt}` : (rotateSession(state, `provider-inactivity-timeout-retry-${ctx.firstContentRetryAttempt}`), state.activeSessionId)
      const rawJsonFallback = Boolean(ctx.outputSchema)
      ctx.outputSchema = undefined
      state.options.log?.(`bounded research inactivity retry agent=${ctx.agent} label=${control?.firstContentTimeoutLabel ?? 'stage'} attempt=${ctx.firstContentRetryAttempt + 1}/${maxRetries + 1} timeoutMs=${control?.firstContentTimeoutMs ?? 0} transport=${rawJsonFallback ? 'raw-json' : 'text'} record=${state.record.id}`)
      ctx.prompt = `[Research 研究阶段静默超时接力]\n上一底层会话连续限定时间没有返回新的正文、非空推理或工具活动，程序已停止它并在新会话重试同一完整阶段。任务范围、证据、输出字段和应用侧严格质量门槛均不变；不要缩减、改写或跳过任何项目。${rawJsonFallback ? ' 为绕开上游结构化传输挂起，本次不要调用 StructuredOutput 或其他工具、不要使用 Markdown 代码块，直接在正文输出符合原字段约束的完整 JSON 对象。' : ''}\n\n${nextPrompt}`
      return true
    }
    throw new Error(`法规研究${control?.firstContentTimeoutLabel ?? '模型阶段'}连续 ${Math.ceil((control?.firstContentTimeoutMs ?? 0) / 1e3)} 秒无实质活动，重试后仍无响应，已停止该慢请求`)
  }
  const message = error instanceof Error ? error.message : String(error)
  if (/Prompt exceeds max length|maximum context length|context length exceeded|prompt is too long/iu.test(message) && ctx.contextRolloverAttempt < 1) {
    ctx.contextRolloverAttempt += 1
    if (control?.sessionId) {
      ctx.sessionId = `${control.sessionId}-context-${ctx.contextRolloverAttempt}`
      state.options.log?.(`bounded research transport rollover agent=${ctx.agent} reason=provider-context-limit-retry record=${state.record.id}`)
    } else { rotateSession(state, 'provider-context-limit-retry'); ctx.sessionId = state.activeSessionId }
    ctx.prompt = `[Research 研究阶段接力]\n这是同一逻辑研究任务的新底层会话。上一底层会话因累计上下文达到上游上限而关闭；研究记录 ${state.record.id} 以及下面当前阶段的完整输入仍是权威状态。只执行下面这一完整阶段，不缩减范围、不拆分输出、不重复已留存工作。\n\n${nextPrompt}`
    return true
  }
  if (/HTTP 429|限流|速率限制/iu.test(message) && ctx.rateLimitAttempt < 2) {
    ctx.rateLimitAttempt += 1
    ctx.sessionId = control?.sessionId ? `${control.sessionId}-rate-${ctx.rateLimitAttempt}` : (rotateSession(state, `provider-rate-limit-retry-${ctx.rateLimitAttempt}`), state.activeSessionId)
    const backoffMs = Math.max(1, Math.floor(state.options.modelRateLimitBackoffBaseMs ?? 1500)) * 2 ** (ctx.rateLimitAttempt - 1)
    state.options.log?.(`bounded research rate-limit retry agent=${ctx.agent} attempt=${ctx.rateLimitAttempt + 1}/3 backoffMs=${backoffMs} record=${state.record.id}`)
    await new Promise((resolve) => setTimeout(resolve, backoffMs))
    return true
  }
  throw error
}

export async function invokeStage(state, nextPrompt, enabledTools, outputSchema, control) {
  const reasoningOwner = Symbol('legal-research-reasoning')
  const ctx = {
    prompt: nextPrompt, agent: control?.agent ?? 'research-statute-research',
    sessionId: control?.sessionId ?? state.activeSessionId, outputSchema,
    contextRolloverAttempt: 0, rateLimitAttempt: 0, firstContentRetryAttempt: 0,
  }
  try {
    for (;;) {
      await waitForModelStartSlot(state)
      if (control?.signal?.aborted || state.options.signal?.aborted) throw new ChatAbortedError()
      const attempt = await executeInvokeAttempt(state, ctx, enabledTools, control)
      if (attempt.ok) return attempt.value
      await handleInvokeFailure(state, ctx, nextPrompt, control, attempt.error, attempt.stageActivityTimedOut)
    }
  } finally {
    if (state.visibleReasoningOwner === reasoningOwner) state.visibleReasoningOwner = null
  }
}

export async function executeMandatorySearches(state, label, plannedQueries, queryRoles = {}) {
  const uniqueQueries = [...new Map(plannedQueries.map((q) => q.replace(/\s+/gu, ' ').trim()).filter(Boolean).map((q) => [normalizeQueryKey(q), q])).values()]
  for (let attempt = 0; attempt < 2; attempt++) {
    const missing = uniqueQueries.filter((q) => !queryCompleted(state, q))
    if (!missing.length) break
    const queryGroups = missing.every((q) => queryRoles[q])
      ? missing.map((q, i) => ({ name: `${label.toUpperCase()}_Q${i + 1}`, role: queryRoles[q], queries: [q] })) : undefined
    const batch = {
      ...(queryGroups ? { query_groups: queryGroups } : { queries: missing }),
      jurisdictions: state.scope.jurisdictions, include_unscoped_local_laws: Boolean(state.scope.localComparisonBasis),
      status: 'all', per_query_limit: 8,
    }
    const heading = label === 'scope' ? '补齐未执行的范围查询' : '执行审计查询队列'
    await invokeStage(
      state,
      `[Research 法规研究：${heading}]\n程序正在一次性执行持续查询队列中的全部未完成项。本轮只能调用一次 search_laws_batch，并把 <search-batch> 内对象原样作为参数；不得拆页、删改、合并、追加或换成单条搜索。程序会在完整计划成功留存后自动结束本步骤；不要解释、拆批或重试。\n<search-batch>${JSON.stringify(batch)}</search-batch>\n用户问题：${state.options.request}`,
      state.searchTools, undefined,
      { agent: 'research-statute-retrieval', sessionId: boundedStageSession(state, `${label}-search-${attempt + 1}`), stopAfterToolResult: (tool) => tool === 'search_laws_batch' && missing.every((q) => queryCompleted(state, q)) },
    )
  }
  const missing = uniqueQueries.filter((q) => !queryCompleted(state, q))
  if (missing.length) throw new Error(`法规研究${label === 'scope' ? '范围' : '审计'}查询未实际执行：${missing.join('、')}；未交付`)
}

export async function executeMandatoryReads(state, label, plannedRequests) {
  const merged = new Map()
  for (const req of plannedRequests) {
    const lawId = req.law_id.trim()
    if (!lawId) continue
    const prev = merged.get(lawId)
    merged.set(lawId, {
      law_id: lawId,
      article_nos: [...new Set([...(prev?.article_nos ?? []), ...req.article_nos])].slice(0, 20),
      queries: [...new Set([...(prev?.queries ?? []), ...req.queries].map((q) => q.replace(/\s+/gu, ' ').trim()).filter(Boolean))].slice(0, 16),
      limit: Math.max(prev?.limit ?? 1, req.limit),
      include_all_if_short: Boolean(prev?.include_all_if_short || req.include_all_if_short),
    })
  }
  const requests = [...merged.values()]
  for (let start = 0; start < requests.length; start += 32) {
    const batch = requests.slice(start, start + 32)
    const observedIds = new Set()
    const actualArticleNos = (lawId) => new Set(state.evidence.filter((i) => i.id === lawId).flatMap((i) => i.articleNos))
    const completed = (req) => (req.article_nos.length ? req.article_nos.every((no) => actualArticleNos(req.law_id).has(no)) : observedIds.has(req.law_id))
    for (let attempt = 0; attempt < 2; attempt++) {
      const pending = attempt === 0 ? batch : batch.filter((r) => !completed(r)).map((r) => buildMissingLegalReadRetryRequest(r, actualArticleNos(r.law_id)))
      if (!pending.length) break
      await invokeStage(
        state,
        `[Research 法规研究：程序确定性批量正文读取 ${label} ${Math.floor(start / 32) + 1}/${Math.ceil(requests.length / 32)}]\n程序已依据本次真实 search_laws_batch 的逐查询排名、规范角色和法规关系图确定本批候选。本轮只能调用一次 get_law_articles_batch，并把 <read-batch> 对象原样作为参数；不得删改、拆分、追加或改用标题。短法规按请求读取全部条文，长法规读取搜索命中条号与所属事实分支查询。程序会核对每个 LAW_ID 以及全部明确条号；完成后自动结束本步骤，不要成稿或解释。\n<read-batch>${JSON.stringify({ requests: pending, compact: true })}</read-batch>\n用户问题：${state.options.request}`,
        state.readTools, undefined,
        {
          agent: 'research-statute-writer',
          sessionId: boundedStageSession(state, `${label}-read-${Math.floor(start / 32) + 1}-${attempt + 1}`),
          stopAfterToolResult: (tool, output) => {
            if (tool !== 'get_law_articles_batch') return false
            extractVerifiedLegalReadIds(tool, output).forEach((id) => observedIds.add(id))
            return pending.every(completed)
          },
        },
      )
    }
    const missing = batch.filter((r) => !completed(r))
    if (missing.length) throw new Error(`法规研究程序批量正文读取未完整返回：${missing.map((r) => `${r.law_id}${r.article_nos.length ? `（${r.article_nos.join('、')}）` : ''}`).join('；')}；未交付`)
  }
}

export async function executeDerivedLocalRecallSearches(state, label, recallScope = state.scope, maxQueries = DERIVED_LOCAL_RECALL_MAX_QUERIES, outputStart = 0, fallbackScope) {
  if (maxQueries <= 0) return
  let added = 0
  const maxRounds = Math.ceil(maxQueries / DERIVED_LOCAL_RECALL_BATCH_SIZE)
  for (let round = 0; round < maxRounds; round++) {
    const remainingBudget = maxQueries - added
    if (remainingBudget <= 0) break
    const primaryOutputs = state.mcpOutputs.slice(Math.max(0, outputStart))
    const fallbackOutputs = fallbackScope && outputStart > 0 ? state.mcpOutputs.slice(0, outputStart) : []
    const derived = [...new Set([
      ...primaryOutputs.flatMap((i) => extractDerivedLocalRecallQueries(i.tool, i.output, recallScope)),
      ...fallbackOutputs.flatMap((i) => extractDerivedLocalRecallQueries(i.tool, i.output, fallbackScope)),
    ])].filter((q) => !queryCompleted(state, q) && !state.derivedLocalRecallQueries.has(q))
      .slice(0, Math.min(DERIVED_LOCAL_RECALL_BATCH_SIZE, remainingBudget))
    if (!derived.length) break
    await executeMandatorySearches(state, 'scope', derived, Object.fromEntries(derived.map((q) => [q, 'local'])))
    derived.forEach((q) => state.derivedLocalRecallQueries.add(q))
    added += derived.length
    state.options.log?.(`derived local recall label=${label} round=${round + 1} queries=${derived.length}`)
  }
}

export function updateResearchSection(state, section, content) {
  const current = state.records.readResearchRecord(state.record.id)
  const bounded = content.length <= 39500 ? content : `${content.slice(0, 39e3)}\n\n> 本节候选目录超过研究笔记单次写入上限；完整逐项结果仍保存在同一记录的真实 MCP 工具事件中，未据此删除候选。`
  state.records.updateResearchNoteSection(state.record.id, section, bounded, current.revision)
}
