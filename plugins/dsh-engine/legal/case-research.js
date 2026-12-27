/** 类案检索引擎（P05-W04 / A1301 主项）。评分原语拆至 lib/case-research-scoring.js。 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { codedError } from './lib/shared.js'
import { applyCaseRefsSourceGuard, normalizeCaseNumber } from './case-source-guard.js'
import {
  createCaseResearchDefaults, tokenize, dedupeTokens, charNgrams, bm25ProxyScore,
  charVectorSimilarityScore, tokenOverlapScore, metadataHintScore, keywordOverlapScore,
  summaryOverlapScore, focusContentAfterFactMarker, buildCandidateExcerpt,
  selectRelevantPassages, passageAlignmentScore, mergeDualReviewScores, scoreCandidates,
} from './lib/case-research-scoring.js'

export {
  createCaseResearchDefaults, tokenize, dedupeTokens, charNgrams, bm25ProxyScore,
  charVectorSimilarityScore, tokenOverlapScore, metadataHintScore, keywordOverlapScore,
  summaryOverlapScore, focusContentAfterFactMarker, buildCandidateExcerpt,
  selectRelevantPassages, passageAlignmentScore, mergeDualReviewScores, scoreCandidates,
}

const caseError = (code, message, status = 400) => codedError(message, code, status)
const FEEDBACK_LABELS = new Set(['hit_true', 'hit_false', 'missed_case'])
const assertNotAborted = (signal) => { if (signal?.aborted) throw caseError('cancelled', '已取消', 409) }

function applyQueryPerformanceFeedback({ searchKeyword, metric, feedbackTermWeights }) {
  const scanned = Math.max(0, metric.scanned | 0), matched = Math.max(0, metric.matched | 0)
  if (scanned <= 0) return
  const hitRate = matched / Math.max(1, scanned), tokens = tokenize(searchKeyword)
  if (!tokens.length) return
  if (matched >= 1 && hitRate >= 0.08) {
    const boost = hitRate >= 0.25 ? 2 : 1
    for (const token of tokens.slice(0, 6)) feedbackTermWeights[token] = (feedbackTermWeights[token] ?? 0) + boost
  } else if (scanned >= 20 && matched === 0) {
    for (const token of tokens.slice(0, 6)) {
      const next = Math.max(0, (feedbackTermWeights[token] ?? 0) - 1)
      if (next <= 0) delete feedbackTermWeights[token]; else feedbackTermWeights[token] = next
    }
  }
}

function updateFeedbackTerms({ feedbackTermWeights, detailTitle, detailDigest, reason, similarityScore, minSimilarity, feedbackMinScoreFloor, feedbackScoreMargin }) {
  if (similarityScore < Math.max(feedbackMinScoreFloor, minSimilarity - feedbackScoreMargin)) return false
  const tokens = `${detailTitle} ${detailDigest} ${reason}`.match(/[一-鿿A-Za-z0-9]{2,12}/g) ?? []
  if (!tokens.length) return false
  const stop = new Set(['法院', '本院', '认为', '原告', '被告', '一审', '二审', '民事', '裁定书', '判决书', '案件', '纠纷', '责任', '相关', '本案', '请求', '争议'])
  const boost = ['合同', '买卖', '违约', '赔偿', '损失', '价差', '交货', '转卖', '履行', '代位清偿', '解除合同']
  let updated = false
  for (const raw of tokens) {
    const norm = raw.trim()
    if (norm.length < 2 || stop.has(norm) || /^\d+$/.test(norm)) continue
    const old = feedbackTermWeights[norm] ?? 0
    feedbackTermWeights[norm] = old + (boost.some((n) => norm.includes(n)) ? 2 : 1)
    if (feedbackTermWeights[norm] !== old) updated = true
  }
  return updated
}

function maybeAppendFeedbackQuery({ queryPlan, feedbackTermWeights, keyword, minTerms }) {
  if (queryPlan.feedbackQueries.length >= queryPlan.feedbackQueryLimit) return ''
  const terms = Object.entries(feedbackTermWeights).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, 6).map(([t]) => t)
  if (terms.length < Math.max(1, minTerms)) return ''
  const query = [keyword, ...terms].filter(Boolean).join(' '), norm = query.trim().toLowerCase()
  if (!norm || queryPlan.seenQueries.has(norm)) return ''
  queryPlan.seenQueries.add(norm); queryPlan.feedbackQueries.push(query)
  return query
}

function loadFeedbackEntries(dataDir) {
  let raw
  try { raw = readFileSync(join(dataDir, 'legal', 'case-research-feedback.json'), 'utf8') } catch { return [] }
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw caseError('case_feedback_store_corrupt', 'case-research-feedback.json 不是数组', 500)
  return parsed
}

export function collectFeedback(input, ports) {
  const caseId = String(input?.caseId ?? '').trim(), sourceId = String(input?.sourceId ?? '').trim()
  const runId = String(input?.runId ?? '').trim(), docId = String(input?.docId ?? '').trim(), label = String(input?.label ?? '').trim()
  if (!caseId || !sourceId || !runId || !docId) throw caseError('validation_error', 'collectFeedback 需要 caseId/sourceId/runId/docId 全部非空', 400)
  if (!FEEDBACK_LABELS.has(label)) throw caseError('validation_error', `label 只接受 hit_true/hit_false/missed_case，收到：${label}`, 400)
  const dataDir = ports?.dataDir
  if (!dataDir) throw caseError('law_storage_unavailable', '数据目录未配置，反馈无法落盘', 503)
  const entries = loadFeedbackEntries(dataDir), key = `${caseId}::${sourceId}::${runId}::${docId}`, now = new Date().toISOString()
  const existing = entries.find((e) => e.key === key)
  if (existing) Object.assign(existing, { label, updatedAt: now })
  else entries.push({ key, caseId, sourceId, runId, docId, label, createdAt: now, updatedAt: now })
  mkdirSync(join(dataDir, 'legal'), { recursive: true })
  writeFileSync(join(dataDir, 'legal', 'case-research-feedback.json'), JSON.stringify(entries), 'utf8')
  const scope = entries.filter((e) => e.caseId === caseId && e.sourceId === sourceId)
  return {
    ok: true, key, label, updatedExisting: Boolean(existing),
    counters: { positive: scope.filter((e) => e.label === 'hit_true').length, negative: scope.filter((e) => e.label === 'hit_false').length, missed: scope.filter((e) => e.label === 'missed_case').length },
    note: '同 case/source/query-run 重复点击更新同条不累加；权重变动只作用于后续 run 的明示范围。',
  }
}

async function executeResearchQuery(ctx, queryText, kind) {
  const { input, ports, sources, config, record, spentCalls, failures, feedbackTermWeights, candidatePool, seenCandidates, persist } = ctx
  assertNotAborted(input?.signal)
  const traceEntry = { query: queryText, kind, calls: [], candidates: 0, scanned: 0, matched: 0, callIds: [] }
  for (const source of sources) {
    if (spentCalls.count >= config.budgetMaxSourceCalls) { traceEntry.calls.push({ toolId: source.toolId, source: source.label ?? source.toolId, status: 'budget_exhausted', candidates: 0, scanned: 0 }); continue }
    assertNotAborted(input?.signal); spentCalls.count += 1
    let result
    try { result = await ports.callSourceTool(source.toolId, { query: queryText, caseSummary: input?.caseSummary ?? '', court: input?.court, causeOfAction: input?.causeOfAction, timeRange: input?.timeRange }, input?.signal) }
    catch (error) {
      if (error?.code === 'cancelled') throw error
      failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: /AUTH|授权|无权/i.test(String(error?.code ?? '') + String(error?.message ?? '')) ? 'unauthorized' : 'error', message: String(error?.message ?? error).slice(0, 160) })
      traceEntry.calls.push({ toolId: source.toolId, source: source.label ?? source.toolId, status: 'error', candidates: 0, scanned: 0, message: String(error?.message ?? error).slice(0, 120) })
      continue
    }
    traceEntry.callIds.push(result?.callId ?? null)
    if (result?.isError) { failures.push({ source: source.label ?? source.toolId, toolId: source.toolId, kind: 'tool_error', message: String(result?.rawText ?? '数据源返回错误').slice(0, 160) }); traceEntry.calls.push({ toolId: source.toolId, source: source.label ?? source.toolId, status: 'tool_error', candidates: 0, scanned: 0 }); continue }
    const data = result?.data, items = Array.isArray(data) ? data : Array.isArray(data?.lst) ? data.lst : Array.isArray(data?.items) ? data.items : Array.isArray(data?.Data) ? data.Data : []
    const truncated = Boolean(data?.has_more) || (Number.isFinite(Number(data?.total)) && Number(data.total) > items.length)
    let scannedCount = 0, duplicateCount = 0
    for (const item of items) {
      const id = item?.doc_id ?? item?.docId ?? item?.case_number ?? item?.['案号'] ?? null
      if (id === null) continue
      scannedCount += 1; const dedupeKey = `${source.toolId}::${id}`
      if (record.duplicates[dedupeKey]) { duplicateCount += 1; continue }
      record.duplicates[dedupeKey] = true
      const rawNo = (typeof item.case_number === 'string' && item.case_number.trim()) || (typeof item['案号'] === 'string' && item['案号'].trim()) || ''
      traceEntry.matched += rawNo ? 1 : 0; traceEntry.candidates += 1
      if (!seenCandidates.has(dedupeKey)) {
        seenCandidates.add(dedupeKey)
        candidatePool.push({ docId: String(item.doc_id ?? item.docId ?? rawNo ?? dedupeKey), caseNumber: rawNo ? normalizeCaseNumber(rawNo) : undefined, caseNumberRaw: rawNo || undefined, title: typeof item.title === 'string' ? item.title : undefined, digest: typeof item.case_digest === 'string' ? item.case_digest : typeof item.digest === 'string' ? item.digest : undefined, contentText: typeof item.content_text === 'string' ? item.content_text : undefined, court: typeof item.court === 'string' ? item.court : undefined, judgmentDate: typeof item.judgment_date === 'string' ? item.judgment_date : undefined, url: typeof item.url === 'string' ? item.url : undefined, downloadFailed: item.download_failed === true || item.pdf_available === false, source: source.label ?? source.toolId, toolId: source.toolId, callId: result?.callId ?? null })
      }
    }
    traceEntry.scanned += scannedCount
    traceEntry.calls.push({ toolId: source.toolId, source: source.label ?? source.toolId, status: 'ok', candidates: traceEntry.candidates, scanned: scannedCount, duplicates: duplicateCount, truncated })
    applyQueryPerformanceFeedback({ searchKeyword: queryText, metric: { scanned: scannedCount, matched: traceEntry.matched }, feedbackTermWeights })
  }
  record.trace.push(traceEntry); persist()
  return traceEntry
}

async function buildGuardedCards({ scores, candidatePool, ports, input, failures }) {
  const cards = scores.ranked.map((entry) => {
    const c = candidatePool.find((item) => item.docId === entry.docId) ?? {}
    const hasFullText = typeof c.contentText === 'string' && c.contentText.trim().length > 0
    const attachmentStatus = c.downloadFailed ? 'download_failed' : hasFullText ? 'full_text' : 'summary_only'
    return { docId: entry.docId, caseNo: c.caseNumberRaw ?? entry.caseNumber ?? c.docId, title: c.title ?? null, source: c.source ?? null, callId: c.callId ?? null, sourceUrl: c.url ?? null, attachmentStatus, scopeNote: attachmentStatus === 'download_failed' ? '正文可读，PDF 附件不可下载（附件状态分开）' : hasFullText ? '正文可读' : '范围不足：只有摘要，原文未取得' }
  })
  if (!ports.guard || typeof ports.guard.buildEvidence !== 'function') return { finalCards: cards, guardCounts: null }
  const evidence = await ports.guard.buildEvidence(input?.threadId, input?.turnId)
  const status = input?.signal?.aborted ? 'cancelled' : failures.length && candidatePool.length === 0 ? 'failed' : 'completed'
  const guardResult = applyCaseRefsSourceGuard({ appendix: { caseRefs: { items: cards.map((c) => ({ caseNo: c.caseNo, docId: c.docId, callId: c.callId, sourceUrl: c.sourceUrl })) } }, status, evidence })
  const kept = new Set((guardResult.appendix?.caseRefs?.items ?? []).map((i) => `${i.docId}`))
  const finalCards = cards.filter((c) => kept.has(`${c.docId}`)).map((c) => {
    const unverified = !(evidence.outputs.length > 0) || undefined
    return { ...c, unverified, pendingVerification: !unverified && c.attachmentStatus === 'summary_only' ? true : undefined }
  })
  return { finalCards, guardCounts: { droppedCount: guardResult.droppedCount, keptCount: guardResult.keptCount, unverifiedOnTruncated: guardResult.unverifiedOnTruncated, limitations: guardResult.limitations } }
}

export async function runCaseResearch(input, ports) {
  const query = typeof input?.query === 'string' ? input.query.trim() : ''
  if (!query) throw caseError('validation_error', 'case_research_run 需要非空 query', 400)
  const config = ports.config ?? createCaseResearchDefaults(), allowed = ports.allowedSourceTools instanceof Set ? ports.allowedSourceTools : new Set(ports.allowedSourceTools ?? [])
  const rawSources = Array.isArray(input?.sources) ? input.sources : []
  const sources = rawSources.filter((s) => s?.toolId && allowed.has(s.toolId))
  const skippedSources = rawSources.filter((s) => !s?.toolId || !allowed.has(s.toolId)).map((s) => ({ toolId: s?.toolId ?? null, reason: 'not_case_source' }))
  if (!sources.length) throw caseError('case_source_not_configured', '无已连接的司法案例源（目录未配置案例检索工具），case_research_run 具名不可用', 503)
  const runs = ports.loadRuns(), runId = input?.runId || ports.newId()
  let record = runs.find((r) => r.runId === runId)
  if (!record) {
    record = { runId, query, caseId: input?.caseId ?? null, sources: sources.map((s) => ({ toolId: s.toolId, label: s.label ?? s.toolId })), skippedSources, status: 'running', trace: [], duplicates: {}, failures: [], cancelled: false, cards: [], guardCounts: null, createdAt: new Date().toISOString() }
    runs.push(record)
  }
  const persist = () => ports.saveRuns(runs); persist()
  const spentCalls = { count: 0 }, failures = record.failures, candidatePool = [], seenCandidates = new Set()
  const queryPlan = { primaryQueries: [query], expansionQueries: [], feedbackQueries: [], feedbackQueryLimit: config.feedbackQueryLimit, minTerms: config.feedbackMinTerms, seenQueries: new Set([query.toLowerCase()]) }
  for (const raw of Array.isArray(input?.expansionQueries) ? input.expansionQueries : []) {
    const q = typeof raw === 'string' ? raw.trim() : '', norm = q.toLowerCase()
    if (q && !queryPlan.seenQueries.has(norm)) { queryPlan.seenQueries.add(norm); queryPlan.expansionQueries.push(q) }
  }
  const feedbackTermWeights = { ...(input?.feedbackTermWeights ?? {}) }
  const qctx = { input, ports, sources, config, record, spentCalls, failures, feedbackTermWeights, candidatePool, seenCandidates, persist }
  let scores
  try {
    const primary = await executeResearchQuery(qctx, query, 'primary')
    if (primary.matched < (input?.minCandidates ?? config.expansionMinCandidates)) {
      for (const eq of queryPlan.expansionQueries) { assertNotAborted(input?.signal); await executeResearchQuery(qctx, eq, 'expansion') }
    }
    while (queryPlan.feedbackQueries.length < queryPlan.feedbackQueryLimit) {
      assertNotAborted(input?.signal)
      const fq = maybeAppendFeedbackQuery({ queryPlan, feedbackTermWeights, keyword: query, minTerms: queryPlan.minTerms })
      if (!fq) break
      const last = await executeResearchQuery(qctx, fq, 'feedback')
      for (const c of candidatePool.slice(0, 10)) updateFeedbackTerms({ feedbackTermWeights, detailTitle: c.title ?? '', detailDigest: c.digest ?? '', reason: c.digest ?? c.title ?? '', similarityScore: candidatePool.length ? 1 : 0, minSimilarity: config.feedbackMinScoreFloor, feedbackMinScoreFloor: config.feedbackMinScoreFloor, feedbackScoreMargin: config.feedbackScoreMargin })
      if (last.matched === 0 && last.scanned === 0) break
    }
    scores = await scoreCandidates(candidatePool, { query, caseSummary: input?.caseSummary ?? '', config, scoreModel: ports.scoreModel, reviewModel: ports.reviewModel, blind: ports.blind, thresholdBaseline: ports.thresholdBaseline, thresholdDecay: ports.thresholdDecay, signal: input?.signal })
  } catch (error) {
    if (error?.code !== 'cancelled') throw error
    Object.assign(record, { status: 'cancelled', cancelled: true, cards: [], budget: { spentSourceCalls: spentCalls.count, limit: config.budgetMaxSourceCalls, queries: record.trace.length } })
    persist()
    return { ok: true, runId, cancelled: true, trace: record.trace, budget: record.budget, cards: [], guardCounts: null, failures, note: '已取消：立即停止，不产生新卡不遗留半截报告；run 状态与 trace 已落盘可重开。' }
  }
  const { finalCards, guardCounts } = await buildGuardedCards({ scores, candidatePool, ports, input, failures })
  const weikeState = Boolean(ports.weike && typeof ports.weike.endpoint === 'function' && ports.weike.endpoint()) ? { available: true } : { available: false, reason: 'weike_endpoint_not_configured', note: 'weike DOM 分支具名不可用（未配置受管浏览器端点）；MCP 查询链不受影响' }
  Object.assign(record, { status: input?.signal?.aborted ? 'cancelled' : scores.ranked.length ? 'completed' : failures.length ? 'failed' : 'completed', cancelled: input?.signal?.aborted === true, cards: finalCards, guardCounts, budget: { spentSourceCalls: spentCalls.count, limit: config.budgetMaxSourceCalls, queries: record.trace.length }, scores: scores.ranked, threshold: scores.threshold, weike: weikeState })
  persist()
  return { ok: true, runId, trace: record.trace, budget: record.budget, duplicateCount: Object.keys(record.duplicates).length, failures, skippedSources, cards: finalCards, guardCounts, scores: scores.ranked, threshold: scores.threshold, note: scores.note, cancelled: record.cancelled, weike: weikeState }
}

export function caseResearchStatus(runId, ports) {
  const run = ports.loadRuns().find((e) => e.runId === runId)
  if (!run) throw caseError('not_found', `未找到该类案检索 run：${runId}`, 404)
  return { ok: true, runId, status: run.status, cancelled: run.cancelled === true, trace: run.trace, budget: run.budget, guardCounts: run.guardCounts, cards: run.cards, threshold: run.threshold, createdAt: run.createdAt }
}
