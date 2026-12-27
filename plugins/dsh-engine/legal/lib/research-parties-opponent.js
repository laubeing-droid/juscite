/** Opponent counsel public-document case research (runOpponentCaseResearch). */
import {
  YUANDIAN_CASE_SLUG, PKULAW_CASE_KEYWORD_SLUG, MAX_LOOKBACK_YEARS, PKULAW_PAGE_SIZE, MAX_LIST_CALLS,
  MAX_DETAIL_CALLS, MAX_SIDE_DETAIL_CALLS, MAX_FIRM_CALLS, MAX_FIRM_DETAIL_CALLS, MAX_CAUSE_TOKENS,
  LAYER_LIMITS, TEXT_BUDGET, OpponentResearchNoSourceError, OpponentResearchMissingFirmError,
  isUnauthorizedError, assertNotAborted, normalizeName, toYuandianCaseNumber, comparableDate, clip,
  buildYearWindows, classifyDocumentPool, lawFirmKeywords, matchesFirm, courtKeywords, matchesCourt,
  splitCauseTokens, primaryCauseToken, causeMatches, parseYuandianList, parseYuandianDetail, parsePkulawPage,
  yuandianItemToCandidate, pkulawRowToCandidate, mergeYuandianDetail, resolveCounselSide,
  resolveCounselSideFromTrialNarrative, isPartyOnlyMention, callResearchToolVia, collectWindowedCandidates,
} from './research-parties-parsers.js'

const byDateDesc = (a, b) => comparableDate(b.judgmentDate).localeCompare(comparableDate(a.judgmentDate))

function classifyOpponentCandidate(candidate, counselName, lawFirm, firm) {
  const agents = candidate.agents ?? []
  if (!agents.length) return { rejected: '无结构化代理人字段' }
  const target = normalizeName(counselName), byName = agents.filter((a) => normalizeName(a.name) === target)
  if (byName.length > 0) {
    const exact = byName.find((a) => matchesFirm(firm, a.lawFirm))
    if (exact) return { matchLevel: 'lawyer', counsel: { name: counselName, lawFirm: exact.lawFirm ?? lawFirm } }
    const sameFirmOther = agents.find((a) => matchesFirm(firm, a.lawFirm))
    return sameFirmOther ? { matchLevel: 'firm', counsel: { name: sameFirmOther.name, lawFirm: sameFirmOther.lawFirm ?? lawFirm } } : { rejected: '同名但律所不一致' }
  }
  const sameFirm = agents.find((a) => matchesFirm(firm, a.lawFirm))
  return sameFirm ? { matchLevel: 'firm', counsel: { name: sameFirm.name, lawFirm: sameFirm.lawFirm ?? lawFirm } } : { rejected: '姓名与律所均未出现在代理人中' }
}

async function fetchOpponentDetailsAndSides({ params, bindings, candidates, counselName, lawFirm, firm, cause, call, spent, limits }) {
  const rejectedReasons = {}, verified = []
  let unverifiedForBudget = 0
  const reject = (r) => { rejectedReasons[r] = (rejectedReasons[r] ?? 0) + 1 }
  const pending = [...candidates.values()]
  for (const c of pending.filter((i) => i.agents?.length)) {
    const outcome = classifyOpponentCandidate(c, counselName, lawFirm, firm)
    if ('rejected' in outcome) reject(outcome.rejected); else verified.push({ candidate: c, ...outcome })
  }
  const needDetail = pending.filter((i) => !i.agents?.length).sort((a, b) => ((classifyDocumentPool(a.documentType) === 'judgment' ? 0 : 1) - (classifyDocumentPool(b.documentType) === 'judgment' ? 0 : 1)) || byDateDesc(a, b))
  for (const c of needDetail) {
    assertNotAborted(params.signal)
    if (isPartyOnlyMention(c.snippet, counselName)) { reject('姓名仅作为当事人出现'); continue }
    const binding = bindings.find((i) => (c.yuandianId ? i.slug === YUANDIAN_CASE_SLUG : i.connectorId === c.connectorId))
    if (!binding?.detailTool || spent.detail >= limits.detail) { unverifiedForBudget += 1; continue }
    const row = parseYuandianDetail(await call(binding, binding.detailTool, { ...(c.yuandianId ? { case_id: c.yuandianId } : { case_number: toYuandianCaseNumber(c.caseNumberRaw) }), case_kind: 'ptal' }, 'detail'))
    if (!row) { reject('详情未取到'); continue }
    const merged = mergeYuandianDetail(c, row); candidates.set(merged.caseNumber, merged)
    const outcome = classifyOpponentCandidate(merged, counselName, lawFirm, firm)
    if ('rejected' in outcome) reject(outcome.rejected); else verified.push({ candidate: merged, ...outcome })
  }
  const detailBinding = bindings.find((i) => i.slug === YUANDIAN_CASE_SLUG && i.detailTool)
  const sideTargets = verified.filter((e) => !e.candidate.partySection && resolveCounselSideFromTrialNarrative(e.candidate.trialNarrative, e.counsel.name).sideGroup === 'unknown' && e.matchLevel === 'lawyer' && classifyDocumentPool(e.candidate.documentType) === 'judgment').sort((a, b) => ((causeMatches(cause, a.candidate.cause) ? 0 : 1) - (causeMatches(cause, b.candidate.cause) ? 0 : 1)) || byDateDesc(a.candidate, b.candidate))
  for (const e of sideTargets) {
    assertNotAborted(params.signal)
    if (!detailBinding?.detailTool || spent.sideDetail >= limits.sideDetail) break
    const row = parseYuandianDetail(await call(detailBinding, detailBinding.detailTool, { ...(e.candidate.yuandianId ? { case_id: e.candidate.yuandianId } : { case_number: toYuandianCaseNumber(e.candidate.caseNumberRaw) }), case_kind: 'ptal' }, 'sideDetail'))
    if (row) { e.candidate = mergeYuandianDetail(e.candidate, row); candidates.set(e.candidate.caseNumber, e.candidate) }
  }
  return { verified, rejectedReasons, unverifiedForBudget }
}

async function fetchFirmBaseline({ params, bindings, lawFirm, firm, courtName, court, cause, ownRecords, firmOnlyRecords, slices, call, spent, limits }) {
  const inFirmScope = (rc, rCause) => (cause ? causeMatches(cause, rCause) : Boolean(courtName) && matchesCourt(court, rc))
  const firmBaseline = firmOnlyRecords.filter((i) => i.pool === 'judgment' && inFirmScope(i.court, i.cause))
  let firmOmitted = 0
  if (!courtName && !cause) return { firmBaseline, firmOmitted, firmBaselineStatus: 'skipped-no-scope' }
  const scopeLabel = cause ?? courtName ?? '', causeTokens = splitCauseTokens(cause).slice(0, MAX_CAUSE_TOKENS), primaryCause = primaryCauseToken(cause) ?? cause ?? ''
  for (const binding of bindings) {
    assertNotAborted(params.signal)
    params.onProgress?.({ source: binding.displayName, summary: cause ? `检索${lawFirm}的${cause}判决` : `检索${lawFirm}在${scopeLabel}的判决`, status: 'running' })
    if (binding.slug === YUANDIAN_CASE_SLUG) {
      const baseArgs = { law_firm: firm.keyword, document_type: ['判决书'], top_k: LAYER_LIMITS.firmBaseline, ...(!cause && courtName ? { court_name: [court.query] } : {}) }
      const search = (tokens) => call(binding, binding.listTool, tokens.length ? { ...baseArgs, cause_of_action: tokens } : baseArgs, 'firm')
      let parsed = parseYuandianList(await search(causeTokens))
      if (!parsed.items.length && causeTokens.length > 1) parsed = parseYuandianList(await search([primaryCause]))
      slices.push({ source: binding.displayName, window: scopeLabel || '全部', scope: 'firm', total: parsed.total ?? parsed.items.length, fetched: parsed.items.length, truncated: (parsed.total ?? 0) > parsed.items.length })
      for (const item of parsed.items) {
        assertNotAborted(params.signal)
        const c = yuandianItemToCandidate(item, binding.displayName, binding.connectorId, 'snippet')
        if (!c || firmBaseline.some((r) => r.caseNumber === c.caseNumber) || ownRecords.some((r) => r.caseNumber === c.caseNumber) || !inFirmScope(c.court, c.cause)) continue
        if (!binding.detailTool || spent.firmDetail >= limits.firmDetail) { firmOmitted += 1; continue }
        const row = parseYuandianDetail(await call(binding, binding.detailTool, { ...(c.yuandianId ? { case_id: c.yuandianId } : { case_number: toYuandianCaseNumber(c.caseNumberRaw) }), case_kind: 'ptal' }, 'firmDetail'))
        if (!row) { firmOmitted += 1; continue }
        const m = mergeYuandianDetail(c, row), agent = (m.agents ?? []).find((a) => matchesFirm(firm, a.lawFirm))
        if (agent) firmBaseline.push({ caseNumber: m.caseNumber, caseNumberRaw: m.caseNumberRaw, title: m.title, judgmentDate: m.judgmentDate, court: m.court, cause: m.cause, documentType: m.documentType, pool: classifyDocumentPool(m.documentType), counsel: { name: agent.name, lawFirm: agent.lawFirm ?? lawFirm }, matchLevel: 'firm', allAgents: m.agents?.slice(0, 12), sideGroup: 'unknown', judges: m.judges, reasoningText: m.reasoningText, outcome: clip(m.outcome, TEXT_BUDGET.outcome), statutes: m.statutes?.slice(0, 8), url: m.url, source: m.source })
      }
    } else if (binding.slug === PKULAW_CASE_KEYWORD_SLUG) {
      const listRows = []; let reportedTotal = 0, truncated = false
      for (const token of causeTokens.length ? causeTokens : ['']) {
        assertNotAborted(params.signal)
        const page = parsePkulawPage(await call(binding, binding.listTool, { fulltext: token ? `${firm.keyword} ${token}` : firm.keyword, fulltext_match: token ? 'fuzzy' : 'exact', page_size: PKULAW_PAGE_SIZE, document_attr: ['判决书'], ...(!cause && courtName ? { court: court.query } : {}) }, 'firm'))
        listRows.push(...page.items); reportedTotal += page.total; truncated ||= page.truncated
      }
      slices.push({ source: binding.displayName, window: scopeLabel || '全部', scope: 'firm', total: reportedTotal, fetched: listRows.length, truncated })
      for (const row of listRows) {
        const c = pkulawRowToCandidate(row, binding.displayName, binding.connectorId, 'opponent')
        if (!c || classifyDocumentPool(c.documentType) !== 'judgment' || firmBaseline.some((i) => i.caseNumber === c.caseNumber) || ownRecords.some((i) => i.caseNumber === c.caseNumber) || !inFirmScope(c.court, c.cause)) continue
        const agent = (c.agents ?? []).find((a) => matchesFirm(firm, a.lawFirm))
        if (agent) firmBaseline.push({ caseNumber: c.caseNumber, caseNumberRaw: c.caseNumberRaw, title: c.title, judgmentDate: c.judgmentDate, court: c.court, cause: c.cause, documentType: c.documentType, pool: 'judgment', counsel: { name: agent.name, lawFirm: agent.lawFirm ?? lawFirm }, matchLevel: 'firm', allAgents: c.agents?.slice(0, 12), sideGroup: 'unknown', judges: c.judges, claimText: c.claimText, defenseText: c.defenseText, disputeText: c.disputeText, reasoningText: c.reasoningText, outcome: clip(c.outcome, TEXT_BUDGET.outcome), url: c.url, source: c.source })
      }
    }
    params.onProgress?.({ source: binding.displayName, summary: `${binding.displayName} 律所检索完成`, status: 'done' })
  }
  firmBaseline.sort(byDateDesc)
  return { firmBaseline, firmOmitted, firmBaselineStatus: spent.firm >= limits.firm && !firmBaseline.length ? 'skipped-budget' : 'searched' }
}

function buildOpponentOutput({ counselName, lawFirm, cause, courtName, court, judgeName, bindings, slices, nameHitCount, verified, multiSource, rejectedReasons, unverifiedForBudget, firmBaseline, firmOmitted, firmBaselineStatus, failures, spent, limits }) {
  const resolveSide = (c, name) => { const p = resolveCounselSide(c.partySection, name); if (p.sideGroup !== 'unknown') return p; const n = resolveCounselSideFromTrialNarrative(c.trialNarrative, name); return n.sideGroup !== 'unknown' ? n : p }
  const records = verified.map((e) => {
    const side = resolveSide(e.candidate, e.counsel.name), srcs = [...(multiSource.get(e.candidate.caseNumber) ?? new Set([e.candidate.source]))]
    return { caseNumber: e.candidate.caseNumber, caseNumberRaw: e.candidate.caseNumberRaw, title: e.candidate.title, judgmentDate: e.candidate.judgmentDate, court: e.candidate.court, cause: e.candidate.cause, documentType: e.candidate.documentType, pool: classifyDocumentPool(e.candidate.documentType), counsel: e.counsel, matchLevel: e.matchLevel, allAgents: (e.candidate.agents?.length ? e.candidate.agents : e.candidate.parsedAgents)?.slice(0, 12), sideGroup: side.sideGroup, sideRole: side.sideRole, sideEvidence: clip(side.evidence, 200), judges: e.candidate.judges, claimText: e.candidate.claimText, defenseText: e.candidate.defenseText, disputeText: e.candidate.disputeText, reasoningText: e.candidate.reasoningText, outcome: clip(e.candidate.outcome, TEXT_BUDGET.outcome), statutes: e.candidate.statutes?.slice(0, 8), url: e.candidate.url, source: e.candidate.source, sources: srcs.length > 1 ? srcs : undefined }
  }).sort(byDateDesc)
  const own = records.filter((i) => i.matchLevel === 'lawyer'), firmOnly = records.filter((i) => i.matchLevel === 'firm')
  const judgments = own.filter((i) => i.pool === 'judgment'), rulings = own.filter((i) => i.pool === 'ruling')
  const sameCause = judgments.filter((i) => causeMatches(cause, i.cause))
  const courtEncounters = courtName ? own.filter((r) => matchesCourt(court, r.court)).map((r) => {
    const mj = judgeName ? r.judges?.find((i) => normalizeName(i.name) === normalizeName(judgeName)) : undefined
    return { caseNumber: r.caseNumber, caseNumberRaw: r.caseNumberRaw, title: r.title, judgmentDate: r.judgmentDate, cause: r.cause, documentType: r.documentType, sideGroup: r.sideGroup, sideRole: r.sideRole, outcome: r.outcome, url: r.url, sameJudge: Boolean(mj), matchedJudgeName: mj?.name }
  }).sort((a, b) => (a.sameJudge !== b.sameJudge ? (a.sameJudge ? -1 : 1) : byDateDesc(a, b))) : []
  const sameCauseOut = sameCause.slice(0, LAYER_LIMITS.sameCause).map((r) => ({ ...r, claimText: r.sideGroup === 'respondent' ? undefined : clip(r.claimText, r.sideGroup === 'claimant' ? TEXT_BUDGET.sameCauseOwn : TEXT_BUDGET.unknownSide), defenseText: r.sideGroup === 'claimant' ? undefined : clip(r.defenseText, r.sideGroup === 'respondent' ? TEXT_BUDGET.sameCauseOwn : TEXT_BUDGET.unknownSide), disputeText: clip(r.disputeText, TEXT_BUDGET.sameCauseDispute), reasoningText: clip(r.reasoningText, TEXT_BUDGET.sameCauseReasoning) }))
  const jCap = Math.ceil(LAYER_LIMITS.counselOverall * 0.65)
  const overallOut = [...judgments.slice(0, jCap), ...rulings.slice(0, LAYER_LIMITS.counselOverall - jCap)].sort(byDateDesc).map((r) => ({ ...r, claimText: r.sideGroup === 'respondent' ? undefined : clip(r.claimText, TEXT_BUDGET.overallOwn), defenseText: r.sideGroup === 'claimant' ? undefined : clip(r.defenseText, TEXT_BUDGET.overallOwn), disputeText: clip(r.disputeText, TEXT_BUDGET.overallDispute), reasoningText: undefined }))
  const firmOut = firmBaseline.slice(0, LAYER_LIMITS.firmBaseline).map((r) => ({ ...r, claimText: undefined, defenseText: undefined, disputeText: undefined, reasoningText: clip(r.reasoningText, TEXT_BUDGET.firmReasoning) }))
  const omittedCount = Math.max(0, sameCause.length - sameCauseOut.length) + Math.max(0, own.length - overallOut.length) + Math.max(0, firmBaseline.length - firmOut.length) + unverifiedForBudget + firmOmitted
  const dates = own.map((i) => ({ raw: i.judgmentDate, key: comparableDate(i.judgmentDate) })).filter((i) => Boolean(i.raw)).sort((a, b) => a.key.localeCompare(b.key))
  const coverage = { counselName, lawFirm, causeOfAction: cause, courtName, judgeName, sources: bindings.map((b) => b.displayName), slices, nameHitCount, verifiedCount: own.length, firmOnlyCount: firmOnly.length, rejectedCount: Object.values(rejectedReasons).reduce((s, v) => s + v, 0), rejectedReasons, judgmentCount: judgments.length, rulingCount: rulings.length, sideResolvedCount: own.filter((i) => i.sideGroup !== 'unknown').length, sideUnknownCount: own.filter((i) => i.sideGroup === 'unknown').length, earliestDate: dates[0]?.raw, latestDate: dates.at(-1)?.raw, omittedCount, fetched: slices.reduce((s, sl) => s + sl.fetched, 0), failures: failures.length ? failures : undefined, firmBaselineStatus }
  console.log(`[OpponentResearch] counsel=${counselName}@${lawFirm} calls(list=${spent.list}/${limits.list} detail=${spent.detail}/${limits.detail} side=${spent.sideDetail}/${limits.sideDetail} firm=${spent.firm}/${limits.firm}) nameHits=${nameHitCount} own=${own.length} firmOnly=${firmOnly.length} rejected=${coverage.rejectedCount} omitted=${omittedCount} failures=${failures.length} firmStatus=${firmBaselineStatus}`)
  return { version: 1, coverage, sameCause: sameCauseOut, counselOverall: overallOut, firmBaseline: firmOut, courtEncounters }
}

export async function runOpponentCaseResearch(params) {
  const counselName = params.counselName.trim(), lawFirm = params.lawFirm.trim(), firm = lawFirmKeywords(lawFirm)
  if (!counselName || !firm.keyword) throw new OpponentResearchMissingFirmError()
  const bindings = params.bindings
  if (!bindings.length) throw new OpponentResearchNoSourceError()
  const courtName = params.courtName?.trim() || null, court = courtKeywords(courtName ?? ''), judgeName = params.judgeName?.trim() || null, cause = params.causeOfAction?.trim() || null
  const slices = [], failures = [], candidates = new Map(), multiSource = new Map()
  const spent = { list: 0, detail: 0, sideDetail: 0, firm: 0, firmDetail: 0 }, limits = { list: MAX_LIST_CALLS, detail: MAX_DETAIL_CALLS, sideDetail: MAX_SIDE_DETAIL_CALLS, firm: MAX_FIRM_CALLS, firmDetail: MAX_FIRM_DETAIL_CALLS }
  const recordFailure = (source, message) => { const e = failures.find((i) => i.source === source && i.message === message); if (e) e.count += 1; else failures.push({ source, message, count: 1 }) }
  const call = async (binding, tool, args, phase) => {
    if (spent[phase] >= limits[phase]) return null
    assertNotAborted(params.signal); spent[phase] += 1
    try {
      const result = await callResearchToolVia(params, binding, tool, args)
      if (result.isError) { if (phase === 'list' || phase === 'firm') recordFailure(binding.displayName, '数据源返回错误'); return null }
      return result.data ?? null
    } catch (err) { recordFailure(binding.displayName, isUnauthorizedError(err) ? '授权已失效，需要重新授权' : String(err?.message ?? err).slice(0, 120)); return null }
  }
  const remember = (c) => {
    if (!c) return
    const ex = candidates.get(c.caseNumber), srcs = multiSource.get(c.caseNumber) ?? new Set()
    srcs.add(c.source); multiSource.set(c.caseNumber, srcs)
    candidates.set(c.caseNumber, !ex ? c : { ...c, ...ex, yuandianId: ex.yuandianId ?? c.yuandianId, agents: ex.agents?.length ? ex.agents : c.agents, parsedAgents: ex.parsedAgents?.length ? ex.parsedAgents : c.parsedAgents, judges: ex.judges?.length ? ex.judges : c.judges, partySection: ex.partySection ?? c.partySection, trialNarrative: ex.trialNarrative ?? c.trialNarrative, claimText: ex.claimText ?? c.claimText, defenseText: ex.defenseText ?? c.defenseText, disputeText: ex.disputeText ?? c.disputeText, reasoningText: ex.reasoningText ?? c.reasoningText, outcome: ex.outcome ?? c.outcome, statutes: ex.statutes ?? c.statutes, url: ex.url ?? c.url, snippet: ex.snippet ?? c.snippet })
  }
  await collectWindowedCandidates({
    bindings, windows: buildYearWindows(MAX_LOOKBACK_YEARS), call, remember, slices, scope: 'counsel', onProgress: params.onProgress,
    summaryText: `检索 ${counselName}（${lawFirm}）代理的公开文书`, yuandianArgs: { lawyer: counselName, law_firm: firm.keyword },
    pkulawArgs: { fulltext: `${counselName} ${firm.keyword}`, fulltext_match: 'exact', page_size: PKULAW_PAGE_SIZE },
    toYuandian: (item, b) => yuandianItemToCandidate(item, b.displayName, b.connectorId, 'snippet'),
    toPkulaw: (row, b) => pkulawRowToCandidate(row, b.displayName, b.connectorId, 'opponent'),
  })
  const nameHitCount = candidates.size
  const { verified, rejectedReasons, unverifiedForBudget } = await fetchOpponentDetailsAndSides({ params, bindings, candidates, counselName, lawFirm, firm, cause, call, spent, limits })
  const ownRecords = verified.filter((e) => e.matchLevel === 'lawyer').map((e) => ({ caseNumber: e.candidate.caseNumber }))
  const firmOnlyRecords = verified.filter((e) => e.matchLevel === 'firm').map((e) => ({ ...e.candidate, pool: classifyDocumentPool(e.candidate.documentType), counsel: e.counsel, matchLevel: 'firm', allAgents: (e.candidate.agents?.length ? e.candidate.agents : e.candidate.parsedAgents)?.slice(0, 12), sideGroup: 'unknown', outcome: clip(e.candidate.outcome, TEXT_BUDGET.outcome), statutes: e.candidate.statutes?.slice(0, 8) }))
  const { firmBaseline, firmOmitted, firmBaselineStatus } = await fetchFirmBaseline({ params, bindings, lawFirm, firm, courtName, court, cause, ownRecords, firmOnlyRecords, slices, call, spent, limits })
  return buildOpponentOutput({ counselName, lawFirm, cause, courtName, court, judgeName, bindings, slices, nameHitCount, verified, multiSource, rejectedReasons, unverifiedForBudget, firmBaseline, firmOmitted, firmBaselineStatus, failures, spent, limits })
}
