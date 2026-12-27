/** Judge public-document case research (runJudgeCaseResearch). */
import {
  JUDGE_ROLE_UNSPECIFIED, YUANDIAN_CASE_SLUG, PKULAW_CASE_KEYWORD_SLUG, MAX_LOOKBACK_YEARS, PKULAW_PAGE_SIZE,
  MAX_LIST_CALLS, MAX_DETAIL_CALLS, MAX_BASELINE_CALLS, MAX_CAUSE_TOKENS, REASONING_BUDGET_CHARS, LAYER_LIMITS_JUDGE,
  JudgeResearchNoSourceError, isUnauthorizedError, assertNotAborted, normalizeName, joinCause, firstString, clip,
  buildYearWindows, extractUrl, isAdjudicatingRole, classifyDocumentPool, courtKeywords, matchesCourt,
  splitCauseTokens, primaryCauseToken, causeMatches, parseYuandianList, parseYuandianDetail, parsePkulawPage,
  parseYuandianJudges, yuandianItemToCandidate, pkulawRowToCandidate, isClerkOnlySignature, callResearchToolVia,
  collectWindowedCandidates,
} from './research-parties-parsers.js'

const byDateDesc = (a, b) => (b.judgmentDate ?? '').localeCompare(a.judgmentDate ?? '')

async function fetchJudgeDetails({ params, bindings, candidates, multiSource, judgeName, call, spent, limits }) {
  const rejectedReasons = {}, verified = []
  let unverifiedForBudget = 0
  const reject = (r) => { rejectedReasons[r] = (rejectedReasons[r] ?? 0) + 1 }
  const accept = (candidate, judges) => {
    const hit = judges.find((i) => normalizeName(i.name) === normalizeName(judgeName))
    if (!hit) return reject('姓名未出现在审判人员中')
    if (hit.role !== JUDGE_ROLE_UNSPECIFIED && !isAdjudicatingRole(hit.role)) return reject(hit.role || '非审判角色')
    const sources = [...(multiSource.get(candidate.caseNumber) ?? new Set([candidate.source]))]
    const excerpt = candidate.reasoningKind === 'court_reasoning'
      ? (candidate.reasoning ? { reasoning: clip(candidate.reasoning, REASONING_BUDGET_CHARS), excerptKind: 'court_reasoning' } : {})
      : candidate.reasoning ? { reasoning: clip(candidate.reasoning, REASONING_BUDGET_CHARS), excerptKind: 'provider_field' } : {}
    verified.push({ caseNumber: candidate.caseNumber, caseNumberRaw: candidate.caseNumberRaw, title: candidate.title, judgmentDate: candidate.judgmentDate, court: candidate.court, cause: candidate.cause, documentType: candidate.documentType, pool: classifyDocumentPool(candidate.documentType), judges, verifiedRole: hit.role || JUDGE_ROLE_UNSPECIFIED, panel: judges.length > 1, ...excerpt, outcome: clip(candidate.outcome, 300), statutes: candidate.statutes?.slice(0, 8), url: candidate.url, source: candidate.source, sources: sources.length > 1 ? sources : undefined })
  }
  const pending = [...candidates.values()]
  for (const c of pending.filter((i) => i.judges?.length)) accept(c, c.judges ?? [])
  const needDetail = pending.filter((i) => !i.judges?.length).sort((a, b) => ((classifyDocumentPool(a.documentType) === 'judgment' ? 0 : 1) - (classifyDocumentPool(b.documentType) === 'judgment' ? 0 : 1)) || byDateDesc(a, b))
  for (const c of needDetail) {
    assertNotAborted(params.signal)
    if (isClerkOnlySignature(c.signatureText, judgeName)) { reject('书记员'); continue }
    const binding = bindings.find((i) => (c.yuandianId ? i.slug === YUANDIAN_CASE_SLUG : i.connectorId === c.connectorId))
    if (!binding?.detailTool || spent.detail >= limits.detail) { unverifiedForBudget += 1; continue }
    const row = parseYuandianDetail(await call(binding, binding.detailTool, { ...(c.yuandianId ? { case_id: c.yuandianId } : { case_number: c.caseNumberRaw }), case_kind: 'ptal' }, 'detail'))
    if (!row) { reject('详情未取到'); continue }
    const judges = parseYuandianJudges(row)
    if (!judges.length) { reject('详情无审判人员字段'); continue }
    accept({ ...c, cause: joinCause(row.cause_of_action) ?? c.cause, documentType: firstString(row.document_type) ?? c.documentType, judgmentDate: typeof row.decision_date === 'string' ? row.decision_date : c.judgmentDate, court: typeof row.court_name === 'string' ? row.court_name : c.court, reasoning: typeof row.court_reasoning === 'string' ? row.court_reasoning : c.reasoning, reasoningKind: typeof row.court_reasoning === 'string' ? 'court_reasoning' : c.reasoningKind, outcome: typeof row.judgment_result === 'string' ? row.judgment_result : c.outcome, statutes: Array.isArray(row.applied_laws) ? row.applied_laws.filter((i) => typeof i === 'string') : c.statutes, url: extractUrl(row.url) ?? c.url }, judges)
  }
  verified.sort(byDateDesc)
  return { verified, rejectedReasons, unverifiedForBudget }
}

async function fetchCourtBaseline({ params, bindings, court, courtName, call, spent, limits }) {
  const courtBaseline = []
  if (!params.causeOfAction?.trim()) return { courtBaseline, baselineStatus: 'skipped-no-cause' }
  const cause = params.causeOfAction.trim(), causeTokens = splitCauseTokens(cause).slice(0, MAX_CAUSE_TOKENS), primaryCause = primaryCauseToken(cause) ?? cause
  for (const binding of bindings) {
    assertNotAborted(params.signal)
    params.onProgress?.({ source: binding.displayName, summary: `检索${courtName}「${causeTokens.join('、') || cause}」裁判口径`, status: 'running' })
    if (binding.slug === YUANDIAN_CASE_SLUG) {
      const search = (tokens) => call(binding, binding.listTool, { court_name: [court.query], cause_of_action: tokens, document_type: ['判决书'], top_k: LAYER_LIMITS_JUDGE.courtBaseline }, 'baseline')
      let parsed = parseYuandianList(await search(causeTokens.length ? causeTokens : [cause]))
      if (!parsed.items.length && causeTokens.length > 1) parsed = parseYuandianList(await search([primaryCause]))
      for (const item of parsed.items) {
        const c = yuandianItemToCandidate(item, binding.displayName, binding.connectorId, 'signatureText')
        if (!c || (c.court && !matchesCourt(court, c.court)) || courtBaseline.some((r) => r.caseNumber === c.caseNumber) || (c.cause && !causeMatches(cause, c.cause))) continue
        let reasoningText
        if (binding.detailTool && spent.detail < limits.detail) {
          const row = parseYuandianDetail(await call(binding, binding.detailTool, { ...(c.yuandianId ? { case_id: c.yuandianId } : { case_number: c.caseNumberRaw }), case_kind: 'ptal' }, 'detail'))
          if (row && typeof row.court_reasoning === 'string' && row.court_reasoning.trim()) reasoningText = row.court_reasoning
        }
        courtBaseline.push({ caseNumber: c.caseNumber, caseNumberRaw: c.caseNumberRaw, title: c.title, judgmentDate: c.judgmentDate, court: c.court, cause: c.cause, documentType: c.documentType, pool: classifyDocumentPool(c.documentType), judges: [], verifiedRole: '', panel: false, ...(reasoningText ? { reasoning: clip(reasoningText, REASONING_BUDGET_CHARS), excerptKind: 'court_reasoning' } : { headerExcerpt: clip(c.signatureText, REASONING_BUDGET_CHARS), excerptKind: 'header' }), url: c.url, source: c.source })
      }
    } else if (binding.slug === PKULAW_CASE_KEYWORD_SLUG) {
      const listRows = []
      for (const token of causeTokens.length ? causeTokens : [cause]) {
        assertNotAborted(params.signal)
        listRows.push(...parsePkulawPage(await call(binding, binding.listTool, { court: court.query, fulltext: token, page_size: PKULAW_PAGE_SIZE, document_attr: ['判决书'] }, 'baseline')).items)
      }
      for (const row of listRows) {
        const c = pkulawRowToCandidate(row, binding.displayName, binding.connectorId, 'judge')
        if (!c || (c.court && !matchesCourt(court, c.court)) || courtBaseline.some((i) => i.caseNumber === c.caseNumber) || classifyDocumentPool(c.documentType) !== 'judgment' || (c.cause && !causeMatches(cause, c.cause))) continue
        courtBaseline.push({ caseNumber: c.caseNumber, caseNumberRaw: c.caseNumberRaw, title: c.title, judgmentDate: c.judgmentDate, court: c.court, cause: c.cause, documentType: c.documentType, pool: 'judgment', judges: c.judges ?? [], verifiedRole: '', panel: (c.judges?.length ?? 0) > 1, ...(c.reasoning ? { reasoning: clip(c.reasoning, REASONING_BUDGET_CHARS), excerptKind: 'provider_field' } : {}), outcome: clip(c.outcome, 300), statutes: c.statutes, url: c.url, source: c.source })
      }
    }
    params.onProgress?.({ source: binding.displayName, summary: `${binding.displayName} 同案由检索完成`, status: 'done' })
  }
  courtBaseline.sort(byDateDesc)
  return { courtBaseline, baselineStatus: spent.baseline >= limits.baseline && !courtBaseline.length ? 'skipped-budget' : 'searched' }
}

export async function runJudgeCaseResearch(params) {
  const judgeName = params.judgeName.trim(), courtName = params.courtName.trim()
  if (!judgeName || !courtName) throw new Error('法官视角分析需要先在项目设置里填写法院与承办法官')
  const court = courtKeywords(courtName), bindings = params.bindings
  if (!bindings.length) throw new JudgeResearchNoSourceError()
  const slices = [], failures = [], candidates = new Map(), multiSource = new Map()
  const spent = { list: 0, detail: 0, baseline: 0 }, limits = { list: MAX_LIST_CALLS, detail: MAX_DETAIL_CALLS, baseline: MAX_BASELINE_CALLS }
  const call = async (binding, tool, args, phase) => {
    if (spent[phase] >= limits[phase]) return null
    assertNotAborted(params.signal); spent[phase] += 1
    try {
      const result = await callResearchToolVia(params, binding, tool, args)
      if (result.isError) { failures.push({ source: binding.displayName, message: '数据源返回错误' }); return null }
      return result.data ?? null
    } catch (err) {
      const msg = isUnauthorizedError(err) ? '授权已失效，需要重新授权' : String(err?.message ?? err).slice(0, 120)
      if (!failures.some((i) => i.source === binding.displayName && i.message === msg)) failures.push({ source: binding.displayName, message: msg })
      return null
    }
  }
  const remember = (c) => {
    if (!c || (c.court && !matchesCourt(court, c.court))) return
    const existing = candidates.get(c.caseNumber), srcs = multiSource.get(c.caseNumber) ?? new Set()
    srcs.add(c.source); multiSource.set(c.caseNumber, srcs)
    candidates.set(c.caseNumber, !existing ? c : { ...c, ...existing, yuandianId: existing.yuandianId ?? c.yuandianId, judges: existing.judges?.length ? existing.judges : c.judges, reasoning: existing.reasoning ?? c.reasoning, outcome: existing.outcome ?? c.outcome, statutes: existing.statutes ?? c.statutes, url: existing.url ?? c.url, signatureText: existing.signatureText ?? c.signatureText })
  }
  await collectWindowedCandidates({
    bindings, windows: buildYearWindows(MAX_LOOKBACK_YEARS), call, remember, slices, onProgress: params.onProgress,
    summaryText: `检索 ${judgeName} 在${courtName}的公开文书`, yuandianArgs: { court_name: [court.query], keywords: judgeName },
    pkulawArgs: { court: court.query, judge: judgeName, fulltext: judgeName, fulltext_match: 'exact', page_size: PKULAW_PAGE_SIZE },
    toYuandian: (item, b) => yuandianItemToCandidate(item, b.displayName, b.connectorId, 'signatureText'),
    toPkulaw: (row, b) => pkulawRowToCandidate(row, b.displayName, b.connectorId, 'judge'),
  })
  const nameHitCount = candidates.size
  const { verified, rejectedReasons, unverifiedForBudget } = await fetchJudgeDetails({ params, bindings, candidates, multiSource, judgeName, call, spent, limits })
  const { courtBaseline, baselineStatus } = await fetchCourtBaseline({ params, bindings, court, courtName, call, spent, limits })
  const judgments = verified.filter((i) => i.pool === 'judgment'), rulings = verified.filter((i) => i.pool === 'ruling')
  const sameCause = judgments.filter((i) => causeMatches(params.causeOfAction, i.cause))
  const sameCauseOut = sameCause.slice(0, LAYER_LIMITS_JUDGE.sameCause), jCap = Math.ceil(LAYER_LIMITS_JUDGE.judgeOverall * 0.6)
  const overallOut = [...judgments.slice(0, jCap), ...rulings.slice(0, LAYER_LIMITS_JUDGE.judgeOverall - jCap)].sort(byDateDesc)
  const baselineOut = courtBaseline.slice(0, LAYER_LIMITS_JUDGE.courtBaseline)
  const omittedCount = Math.max(0, sameCause.length - sameCauseOut.length) + Math.max(0, verified.length - overallOut.length) + Math.max(0, courtBaseline.length - baselineOut.length) + unverifiedForBudget
  const dates = verified.map((i) => i.judgmentDate).filter(Boolean).sort()
  const coverage = { judgeName, courtName, causeOfAction: params.causeOfAction?.trim() || null, sources: bindings.map((b) => b.displayName), slices, nameHitCount, verifiedCount: verified.length, rejectedCount: Object.values(rejectedReasons).reduce((s, v) => s + v, 0), rejectedReasons, judgmentCount: judgments.length, rulingCount: rulings.length, earliestDate: dates[0], latestDate: dates.at(-1), omittedCount, fetched: slices.reduce((s, sl) => s + sl.fetched, 0), failures: failures.length ? failures : undefined, baselineStatus }
  console.log(`[JudgeResearch] judge=${judgeName} court=${courtName} calls(list=${spent.list}/${limits.list} detail=${spent.detail}/${limits.detail} baseline=${spent.baseline}/${limits.baseline}) nameHits=${nameHitCount} verified=${verified.length} rejected=${coverage.rejectedCount} omitted=${omittedCount} failures=${failures.length} baseline=${baselineStatus}`)
  return { version: 1, coverage, sameCause: sameCauseOut, judgeOverall: overallOut, courtBaseline: baselineOut }
}
