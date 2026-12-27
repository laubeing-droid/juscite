import { randomUUID } from 'node:crypto'
import { factChunk } from './r-fact-intent.js'
import {
  applyEvaluations, caseHitId, checkCaseAbort, createCaseRetrievalState,
  evaluateCaseIds, ingestRecall, invokeCaseTool, runCaseExpansionLoop,
} from './r-case-eval.js'

function buildCaseLedgerAndFinalView(s, stopReason) {
  const ledger = s.order.map((id) => s.candidates.get(id))
  const acceptedAll = ledger.filter((c) => c.status === 'accepted')
  const rejectedAll = ledger.filter((c) => c.status === 'rejected')
  const pendingAll = ledger.filter((c) => c.status === 'pending')
  const orderedAccepted = [...acceptedAll].sort((l, r) => (r.evaluation?.score ?? -Infinity) - (l.evaluation?.score ?? -Infinity) || l.seq - r.seq)
  const highCount = acceptedAll.filter((c) => (c.evaluation?.score ?? 0) >= 4).length
  const featured = highCount === 0 ? [] : orderedAccepted.slice(0, s.featuredCount)
  const highCountWarning = highCount === 0 ? 'high_count=0：不硬凑精选弱例，精选列表为空（合格项仍按入库线保留）' : null
  const featuredIds = featured.map((c) => c.id), featuredSet = new Set(featuredIds)
  for (const c of ledger) c.featured = featuredSet.has(c.id)
  const plannedAll = [...featuredIds, ...orderedAccepted.filter((c) => !featuredSet.has(c.id)).map((c) => c.id)]
  const plannedIds = plannedAll.slice(0, s.maxLimit)
  const overflow = plannedAll.slice(s.maxLimit).map((id) => ({ id, caseNo: s.candidates.get(id)?.caseNo ?? '', reason: 'limit_reached' }))
  for (const id of plannedIds) { const c = s.candidates.get(id); if (c) { c.included = true; c.includedReason = 'planned' } }
  for (const row of overflow) { const c = s.candidates.get(row.id); if (c) { c.included = false; c.includedReason = 'limit_reached' } }
  for (const c of ledger) {
    if (c.status !== 'accepted') { c.included = false; c.includedReason = c.status }
    else if (!c.included && !c.includedReason) c.includedReason = 'limit_reached'
  }
  const stats = {
    reviewed: ledger.length, accepted: acceptedAll.length, qualified: acceptedAll.length, featured: featuredIds.length,
    qualifiedOther: acceptedAll.length - featuredIds.length, rejected: rejectedAll.length, pending: pendingAll.length,
    highCount, extraCalls: s.extraCalls, unparsed: s.unparsed.length, mismatches: s.mismatches.length,
  }
  const finalView = {
    query: s.frozenQuery, filters: s.frozenFilters, targetCount: s.targetCount, maxLimit: s.maxLimit,
    expandBudget: s.expandBudget, sourceSize: s.sourceSize, featured_case_ids: featuredIds, case_ids: plannedIds,
    accepted_case_ids: orderedAccepted.map((c) => c.id), rejected_case_ids: rejectedAll.map((c) => c.id),
    pending_case_ids: pendingAll.map((c) => c.id), overflow, highCount,
    ...(highCountWarning ? { warning: highCountWarning } : {}), stopReason, stats,
    rationale: orderedAccepted.map((c) => ({
      id: c.id, caseNo: c.caseNo, score: c.evaluation?.score ?? null, dims: c.evaluation?.dims ?? null,
      gap: c.evaluation?.gap ?? null, reason: c.evaluation?.reason ?? '', callId: c.scoreCallId,
      featured: featuredSet.has(c.id), included: c.included,
    })),
  }
  return { ledger, featuredIds, featuredSet, plannedIds, stats, finalView }
}

async function saveCaseResultsImpl(s, plannedIds, cancelled) {
  const saved = { called: false, ok: false, reason: null, fetch_id: null, total: null, case_ids: null, top_case_ids: null, missing: [], error: null, reconciled: null, callId: null, raw: null }
  if (!plannedIds.length) { saved.reason = cancelled ? 'cancelled' : 'no_qualified'; return saved }
  if (cancelled) { saved.reason = 'cancelled'; return saved }
  if (typeof s.tools.saveResults !== 'function') { saved.reason = 'save_tool_unavailable'; saved.error = 'saveResults 通道不可用'; s.channels.saveResults = 'unavailable'; return saved }
  const saveRes = await invokeCaseTool(s, 'saveResults', { query: s.frozenQuery, case_ids: plannedIds }, { phase: 'final' })
  saved.called = true; saved.callId = saveRes.callId
  if (!saveRes.ok) { saved.error = saveRes.error; saved.reason = 'save_failed'; saved.raw = saveRes.result ?? null; return saved }
  const res = saveRes.result ?? {}
  const actualIds = Array.isArray(res.case_ids) ? res.case_ids.map(String) : null
  const topIds = Array.isArray(res.top_case_ids) ? res.top_case_ids.map(String) : null
  const missing = Array.isArray(res.missing) ? res.missing.map(String) : []
  const total = Number.isFinite(Number(res.total)) ? Number(res.total) : null
  const expected = plannedIds.filter((id) => !missing.includes(id))
  const extra = actualIds ? actualIds.filter((id) => !plannedIds.includes(id)) : []
  const omitted = actualIds ? expected.filter((id) => !actualIds.includes(id)) : []
  const orderMatches = actualIds ? JSON.stringify(actualIds) === JSON.stringify(expected) : null
  const duplicates = actualIds ? actualIds.filter((id, i) => actualIds.indexOf(id) !== i) : []
  const totalMatches = actualIds && total !== null ? total === actualIds.length : null
  const topMatches = actualIds && topIds ? JSON.stringify(topIds) === JSON.stringify(actualIds.slice(0, 5)) : null
  const mismatchCodes = [
    ...(!actualIds ? ['full_case_ids_not_returned'] : []), ...(extra.length ? ['extra_ids'] : []), ...(omitted.length ? ['omitted_ids'] : []),
    ...(orderMatches === false ? ['order_differs'] : []), ...(duplicates.length ? ['duplicate_ids'] : []),
    ...(totalMatches === false ? ['total_differs'] : []), ...(topMatches === false ? ['top_case_ids_differ'] : []), ...(missing.length ? ['missing_ids'] : []),
  ]
  Object.assign(saved, {
    ok: true, raw: res, fetch_id: typeof res.fetch_id === 'string' ? res.fetch_id : null, total, case_ids: actualIds, top_case_ids: topIds, missing,
    error: typeof res.error === 'string' ? res.error : null,
    reconciled: {
      plannedIds, expected, actualIds, topIds, missing, total, savedCount: actualIds ? actualIds.length : total,
      completeIdsReturned: actualIds !== null, verifiable: actualIds !== null, extra, omitted, orderMatches, duplicates, totalMatches, topMatches, mismatches: mismatchCodes,
      note: actualIds !== null ? '按返回完整 case_ids 逐 ID 核对计划清单（missing/顺序/额外/遗漏/总数）' : '工具未返回完整 case_ids：只报实际 total 与 top_case_ids，不拿前 5 条推断其余已入库',
    },
  })
  if (!saved.fetch_id || saved.error) { saved.ok = false; saved.reason = 'save_failed' }
  if (saved.missing.length) s.notices.push(`保存 missing ${saved.missing.length} 条：以返回 total/实际清单为准，不反复建任务凑数`)
  if (mismatchCodes.length) s.notices.push('保存响应与计划清单存在差异：' + mismatchCodes.join(','))
  return saved
}

async function buildGuardedCaseCard(s, { featuredIds, featuredSet, plannedIds, saved, cancelled }) {
  let sourceGuard = { status: 'unavailable', notice: 'A0405 来源硬约束未就位，卡片标注来源未核' }, guardModule = null
  try { guardModule = await import('../../legal/case-source-guard.js') } catch { guardModule = null }
  const actualSavedIds = saved.reconciled?.actualIds ?? null, cardIds = actualSavedIds ?? plannedIds, featuredItems = []
  if (!cancelled && featuredIds.length > 0 && typeof s.tools.getCaseDetails === 'function') {
    const needIds = featuredIds.filter((id) => cardIds.includes(id))
    if (needIds.length) {
      const dRes = await invokeCaseTool(s, 'getCaseDetails', { case_ids: needIds, top_k: needIds.length, fields: ['case_id', 'case_code', 'case_name', 'court_name', 'reason', 'overview', 'content', 'parties', 'casecause'], max_length: 4000 }, { phase: 'final' })
      for (const row of Array.isArray(dRes.result?.cases) ? dRes.result.cases : []) {
        const id = caseHitId(row), content = typeof row.content === 'string' ? row.content : ''
        if (id) featuredItems.push({ id, caseNo: row.case_code ?? row.caseNo ?? '', court: row.court_name ?? '', courtName: row.court_name ?? '', title: row.case_name ?? '', runReason: row.reason ?? '', overview: row.overview ?? '', fullTextAvailable: content.trim() !== '', originalExcerpt: content.trim() ? [...content.trim()].slice(0, 300).join('') : null, excerptCallId: content.trim() ? dRes.callId : null })
      }
    }
  }
  const detailById = new Map(featuredItems.map((r) => [r.id, r]))
  const rawCardItems = cardIds.map((id) => {
    const c = s.candidates.get(id), d = detailById.get(id) ?? null
    const rawNo = d?.caseNo || c?.caseNo || c?.evaluation?.caseNo || ''
    return {
      docId: id, caseNo: guardModule?.normalizeCaseNo ? guardModule.normalizeCaseNo(rawNo) : rawNo, title: d?.title || c?.title || '',
      score: c?.evaluation?.score ?? null, dims: c?.evaluation?.dims ?? null, gap: c?.evaluation?.gap ?? null,
      modelReason: c?.evaluation?.reason ?? '', reasonIsModelOpinion: true, sourceCallIds: c?.sourceCalls ?? [],
      scoreCallId: c?.scoreCallId ?? null, detailCallId: d?.excerptCallId ?? null, fullTextAvailable: d ? d.fullTextAvailable : false,
      originalExcerpt: d?.originalExcerpt ?? null, quoted: Boolean(d?.originalExcerpt), featured: featuredSet.has(id),
    }
  })
  let guardedItems = rawCardItems.map((i) => ({ ...i, sourceVerified: guardModule ? false : null }))
  if (typeof guardModule?.collectCaseEvidence === 'function' && typeof guardModule?.applyCaseRefsSourceGuard === 'function') {
    const allowed = new Set(s.callLog.filter((r) => ['getCaseDetails', 'evaluateCases', 'conceptSearch', 'searchMilvus'].includes(r.name)).map((r) => `retrieval:${r.name}`))
    const evidence = guardModule.collectCaseEvidence(s.callLog.map((r) => ({ toolId: `retrieval:${r.name}`, callId: r.callId, text: r.result ? JSON.stringify(r.result).slice(0, 60000) : '', truncated: false })), allowed)
    const guarded = guardModule.applyCaseRefsSourceGuard({ appendix: { caseRefs: { items: rawCardItems.filter((i) => i.caseNo).map((i) => ({ caseNo: i.caseNo, docId: i.docId, callId: i.scoreCallId ?? i.sourceCallIds[0] ?? null })) } }, status: cancelled ? 'cancelled' : 'completed', evidence })
    const kept = new Set((guarded.appendix?.caseRefs?.items ?? []).map((r) => r.docId))
    guardedItems = rawCardItems.map((i) => ({ ...i, sourceVerified: Boolean(i.caseNo) && kept.has(i.docId) }))
    sourceGuard = { status: 'applied', keptCount: guarded.keptCount, droppedCount: guarded.droppedCount, limitations: guarded.limitations ?? [], unverifiedOnTruncated: guarded.unverifiedOnTruncated ?? 0, note: 'A0405 来源硬约束已应用：案号归一 + 工具账逐案号核对' }
  }
  if (!s.jobId) s.jobId = s.rrId ?? randomUUID()
  return {
    guardedItems, actualSavedIds,
    card: { jobId: s.jobId, fetchId: saved.fetch_id, saved: saved.ok, total: saved.total, ids: actualSavedIds ?? [], plannedIds, missing: saved.missing, topCaseIds: saved.top_case_ids, featuredIds, stored: actualSavedIds ? actualSavedIds.length : null, items: guardedItems, sourceGuard, ...(cancelled ? { cancelled: true } : {}) },
  }
}

async function persistCaseStageEvents(s, { ledger, finalView, savedView, saved, actualSavedIds, plannedIds, featuredIds, guardedItems, countDiagnostic, stopReason, cancelled }) {
  if (cancelled && !s.store && typeof s.appendResearchEvent !== 'function') return
  const appendEvent = async (stage, input, output) => {
    if (!s.store && typeof s.appendResearchEvent !== 'function') return null
    if (s.store && !s.rrId) s.rrId = s.store.createResearchRecord(s.frozenQuery, s.caseId).id
    try {
      const ev = { tool: 'case-retrieval', input: { stage, ...input }, output }
      return s.store ? s.store.appendResearchEvent(s.rrId, ev) : s.appendResearchEvent(s.rrId, ev)
    } catch (err) { s.recordErrors.push(`${stage}:${err instanceof Error ? err.message : String(err)}`); return null }
  }
  const ledgerView = ledger.map((c) => ({
    id: c.id, caseNo: c.caseNo, title: c.title, status: c.status, pendingReason: c.pendingReason, reason: c.reason,
    score: c.evaluation?.score ?? null, reasonText: c.evaluation?.reason ?? '', dims: c.evaluation?.dims ?? null,
    gap: c.evaluation?.gap ?? null, sections: c.evaluation?.sections ?? null, hasContent: c.evaluation?.hasContent ?? null,
    sourceCalls: c.sourceCalls, scoreCallId: c.scoreCallId, recallPaths: c.recallPaths, featured: c.featured,
    included: c.included, includedReason: c.includedReason, history: c.history, mismatch: c.mismatch ?? null,
    ...(c.previousEvaluations ? { previousEvaluations: c.previousEvaluations } : {}),
  }))
  await appendEvent('candidates', { query: s.frozenQuery, filters: s.frozenFilters, targetCount: s.targetCount, maxLimit: s.maxLimit, expandBudget: s.expandBudget, sourceSize: s.sourceSize, paths: s.paths, batches: s.batches }, { candidates: ledgerView, unparsed: s.unparsed, mismatches: s.mismatches, calls: s.callLog.map((r) => ({ callId: r.callId, name: r.name, phase: r.phase, round: r.round, ok: r.ok })), channels: s.channels, diagnostics: { countPhrase: countDiagnostic, summaries: s.toolSummaries } })
  await appendEvent('final', { query: s.frozenQuery, filters: s.frozenFilters, stopReason }, finalView)
  await appendEvent('saved', { query: s.frozenQuery, filters: s.frozenFilters, stopReason }, savedView)
  if (typeof s.store?.saveDeliveryCardPage === 'function' && !cancelled && saved.called && saved.ok) {
    const ids = actualSavedIds ?? plannedIds, pages = factChunk(ids, s.pageSize)
    const bodyRefs = Object.fromEntries(guardedItems.map((i) => [i.docId, { caseNo: i.caseNo, score: i.score, callId: i.scoreCallId, detailCallId: i.detailCallId, fullTextAvailable: i.fullTextAvailable }]))
    try {
      for (let i = 0; i < pages.length; i++) {
        await s.store.saveDeliveryCardPage(s.jobId, { ids, missing: saved.missing, order: plannedIds, page: i + 1, pageSize: s.pageSize, topN: featuredIds.length, total: saved.total ?? ids.length, truncated: Boolean(saved.reconciled && !saved.reconciled.verifiable), bodyRefs })
      }
    } catch (err) { s.recordErrors.push('card:' + (err instanceof Error ? err.message : String(err))) }
  }
}

export async function runCaseRetrievalStage(query, options = {}) {
  const s = createCaseRetrievalState(query, options)
  let stopReason = null, cancelled = false
  let countDiagnostic = { tool: 'countPhrase', status: 'unavailable', count: null }
  try {
    if (typeof s.tools.countPhrase === 'function') {
      const cRes = await invokeCaseTool(s, 'countPhrase', { phrase: s.frozenQuery, field: 'content' }, { phase: 'initial' })
      countDiagnostic = cRes.ok ? { tool: 'countPhrase', status: 'ok', count: typeof cRes.result?.count === 'number' ? cRes.result.count : null, callId: cRes.callId, raw: cRes.result } : { tool: 'countPhrase', status: 'failed', count: null, callId: cRes.callId ?? null, error: cRes.error }
      if (countDiagnostic.count === null) countDiagnostic.note = '工具未返回 count：不以外观 len 冒充总数'
    }
    const initialRecall = []
    for (const p of s.paths) {
      checkCaseAbort(s)
      const res = p.kind === 'semantic'
        ? await invokeCaseTool(s, 'searchMilvus', { query: p.query, top_k: p.size ?? s.sourceSize, use_rerank: false, threshold: 0.0, return_scores: true, ...s.filterArgs }, { phase: 'initial', pathName: p.name })
        : await invokeCaseTool(s, 'conceptSearch', { must: p.must ?? [p.query], ...(p.should ? { should: p.should } : {}), ...s.filterArgs, size: p.size ?? s.sourceSize }, { phase: 'initial', pathName: p.name })
      initialRecall.push({ path: p.name, kind: p.kind, callId: res.callId ?? null, added: ingestRecall(s, p, res).length, ok: res.ok, unavailable: res.unavailable === true })
    }
    const initialIds = s.order.filter((id) => s.candidates.get(id) && !s.candidates.get(id).evaluated)
    const initialEval = await evaluateCaseIds(s, initialIds, { phase: 'initial', currentRound: 1 })
    s.batches.push({ round: 1, initial: true, paths: initialRecall, added: initialIds.length, evaluated: initialIds.length, newAccepted: initialEval.accepted })
    const canExpand = typeof s.tools.conceptSearch === 'function' || typeof s.tools.searchMilvus === 'function'
    const acc = s.order.filter((id) => s.candidates.get(id)?.status === 'accepted').length
    const initStop = !s.order.length ? (canExpand ? 'no_candidates' : 'no_channel') : acc >= s.targetCount ? 'target_reached' : acc >= s.maxLimit ? 'limit_reached' : !canExpand ? 'no_channel' : null
    stopReason = await runCaseExpansionLoop(s, initStop)
  } catch (error) {
    if (error?.cancelled || s.signal?.aborted) { cancelled = true; stopReason = 'cancelled'; s.notices.push('扩量预算中取消：保留已评分候选与台账，不假装已完成保存') }
    else { stopReason = 'failed'; s.notices.push('类案检索编排失败：' + (error instanceof Error ? error.message : String(error))) }
  }
  const { ledger, featuredIds, featuredSet, plannedIds, stats, finalView } = buildCaseLedgerAndFinalView(s, stopReason)
  const saved = await saveCaseResultsImpl(s, plannedIds, cancelled)
  const { guardedItems, actualSavedIds, card } = await buildGuardedCaseCard(s, { featuredIds, featuredSet, plannedIds, saved, cancelled })
  await persistCaseStageEvents(s, { ledger, finalView, savedView: saved, saved, actualSavedIds, plannedIds, featuredIds, guardedItems, countDiagnostic, stopReason, cancelled })
  const status = cancelled ? 'cancelled' : (stopReason === 'failed' || stopReason === 'no_channel') ? 'failed' : (s.recordErrors.length || (saved.called && !saved.ok) || (plannedIds.length && !saved.called)) ? 'partial' : 'completed'
  if (s.recordErrors.length) s.notices.push('研究记录/卡片写入失败：' + s.recordErrors.join('；'))
  return {
    status, jobId: s.jobId, rrId: s.rrId, query: s.frozenQuery, filters: s.frozenFilters, targetCount: s.targetCount, maxLimit: s.maxLimit,
    expandBudget: s.expandBudget, sourceSize: s.sourceSize, featuredCount: s.featuredCount, paths: s.paths, batches: s.batches, stopReason,
    stats, channels: s.channels, diagnostics: { countPhrase: countDiagnostic, summaries: s.toolSummaries }, calls: s.callLog,
    extraCalls: s.extraCalls, unparsed: s.unparsed, mismatches: s.mismatches, candidates: ledger, final: finalView, saved, card, notices: s.notices, recordErrors: s.recordErrors,
  }
}
