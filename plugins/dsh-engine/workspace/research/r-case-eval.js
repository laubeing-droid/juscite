import { factChunk } from './r-fact-intent.js'

const CASE_FILTER_KEYS = ['court_level', 'province', 'year', 'document_type']
const CASE_TOOL_NAMES = ['countPhrase', 'conceptSearch', 'searchMilvus', 'expandTerms', 'evaluateCases', 'getCaseDetails', 'saveResults']
const CHANNEL_NOTICES = {
  countPhrase: 'countPhrase 通道不可用：未用返回条数冒充匹配总数',
  searchMilvus: 'searchMilvus 通道不可用：语义召回未执行',
  conceptSearch: 'conceptSearch 通道不可用：关键词召回未执行',
  evaluateCases: 'evaluateCases 通道不可用：候选保持未评分的待核状态',
  saveResults: 'saveResults 通道不可用：合格结果未入库',
  expandTerms: 'expandTerms 通道不可用：未做术语扩展',
}

export function caseHitId(hit) {
  for (const key of ['case_id', 'caseId', 'docId', 'documentId', 'id']) {
    if (typeof hit?.[key] === 'string' && hit[key].trim() !== '') return hit[key]
  }
  return ''
}

export function caseConstraintCheck(candidate, filters, row) {
  for (const key of CASE_FILTER_KEYS) {
    const wanted = filters?.[key]
    if (wanted == null || wanted === '' || (Array.isArray(wanted) && !wanted.length)) continue
    const actual = candidate?.meta?.[key] ?? candidate?.meta?.[key === 'document_type' ? 'documentType' : key] ?? row?.[key] ?? null
    if (actual == null || actual === '') return { unknown: true, reason: `constraint_${key}_unverified` }
    if (!(Array.isArray(wanted) ? wanted : [wanted]).map(String).includes(String(actual))) return { ok: false, reason: `constraint_${key}_mismatch` }
  }
  return { ok: true }
}

const pickInt = (...values) => {
  for (const v of values) { if (v != null && v !== '') { const n = Number(v); if (Number.isSafeInteger(n) && n >= 0) return n } }
  return null
}

export function createCaseRetrievalState(query, options = {}) {
  const frozenQuery = typeof query === 'string' ? query : String(query ?? '')
  const b = options.budget && typeof options.budget === 'object' ? options.budget : {}
  const targetCount = pickInt(options.targetCount, b.targetCount, b.target, 30)
  const maxLimit = Math.max(targetCount, pickInt(options.maxLimit, b.maxLimit, b.limit, 50))
  const expandBudget = pickInt(typeof options.budget === 'number' ? options.budget : null, b.expandCalls, b.calls, options.expandCalls, options.expandBudget, 8)
  const sourceSize = Math.max(1, pickInt(options.sourceSize, b.sourceSize, b.source, 30))
  const frozenFilters = options.filters && typeof options.filters === 'object' && !Array.isArray(options.filters) ? JSON.parse(JSON.stringify(options.filters)) : {}
  const tools = options.tools && typeof options.tools === 'object' ? options.tools : {}
  const channels = {}, notices = []
  for (const name of CASE_TOOL_NAMES) {
    channels[name] = typeof tools[name] === 'function' ? 'available' : 'unavailable'
    if (channels[name] === 'unavailable' && CHANNEL_NOTICES[name]) notices.push(CHANNEL_NOTICES[name])
  }
  const alt = typeof (frozenFilters.alternateQuery ?? frozenFilters.alternate) === 'string' ? String(frozenFilters.alternateQuery ?? frozenFilters.alternate).trim() : ''
  const paths = Array.isArray(options.paths) && options.paths.length >= 2
    ? options.paths.map((p, i) => ({ name: String(p?.name ?? `path-${i + 1}`), kind: p?.kind === 'semantic' ? 'semantic' : 'keyword', query: String(p?.query ?? frozenQuery), ...(p?.must ? { must: p.must.map(String) } : {}), ...(p?.should ? { should: p.should.map(String) } : {}), ...(p?.size ? { size: Number(p.size) } : {}) }))
    : [{ name: 'literal', kind: 'keyword', query: frozenQuery, must: [frozenQuery], size: sourceSize }, { name: 'semantic', kind: 'semantic', query: frozenQuery, size: sourceSize }, ...(alt ? [{ name: 'alternate', kind: 'keyword', query: alt, must: [alt], size: sourceSize }] : [])]
  const filterArgs = Object.fromEntries(['court_level', 'province', 'year', 'judgment_only'].filter((k) => frozenFilters[k] !== undefined).map((k) => [k, frozenFilters[k]]))
  return {
    frozenQuery, targetCount, maxLimit, expandBudget, sourceSize,
    featuredCount: Math.max(1, pickInt(options.featuredCount, 5)),
    evaluateBatchSize: Math.max(1, pickInt(options.evaluateBatchSize, 20)),
    maxChars: pickInt(options.maxChars, 6000), pageSize: Math.max(1, pickInt(options.pageSize, options.deliveryPageSize, 10)),
    frozenFilters, filterArgs, tools, channels, notices, paths,
    store: options.store ?? options.recordStore ?? null, appendResearchEvent: options.appendResearchEvent,
    caseId: typeof options.caseId === 'string' ? options.caseId : '', signal: options.signal,
    jobId: options.jobId ?? options.recordId ?? options.rrId ?? null, rrId: options.recordId ?? options.rrId ?? null,
    candidates: new Map(), order: [], unparsed: [], mismatches: [], callLog: [], batches: [],
    unavailable: new Set(), toolSummaries: [], recordErrors: [], callSeq: 0, extraCalls: 0, round: 1,
  }
}

export const checkCaseAbort = (s) => { if (s.signal?.aborted === true) throw Object.assign(new Error('类案检索已取消'), { cancelled: true }) }

export async function invokeCaseTool(s, name, args, { phase = 'initial', pathName = '' } = {}) {
  checkCaseAbort(s)
  const tool = s.tools[name]
  if (typeof tool !== 'function') { s.unavailable.add(name); return { ok: false, unavailable: true, callId: null, result: null, error: `通道不可用：${name} 未接入` } }
  const callId = `case-retrieval-${++s.callSeq}`
  if (phase === 'expansion') s.extraCalls += 1
  try {
    const result = await tool(args, { signal: s.signal })
    checkCaseAbort(s)
    const ok = !(result && result.ok === false) && !(result && typeof result.error === 'string' && result.error !== '')
    s.callLog.push({ callId, name, phase, round: s.round, path: pathName, args: JSON.parse(JSON.stringify(args)), ok, result })
    return { ok, unavailable: false, callId, result, error: ok ? null : String(result?.error ?? 'tool_error') }
  } catch (error) {
    if (error?.cancelled || s.signal?.aborted) throw Object.assign(new Error('类案检索已取消'), { cancelled: true })
    const message = error instanceof Error ? error.message : String(error)
    s.callLog.push({ callId, name, phase, round: s.round, path: pathName, args: JSON.parse(JSON.stringify(args)), ok: false, error: message })
    return { ok: false, unavailable: false, callId, result: null, error: message }
  }
}

const metaOfHit = (hit) => ({
  caseNo: String(hit?.case_code ?? hit?.caseNo ?? hit?.case_number ?? hit?.caseCode ?? ''),
  title: String(hit?.case_name ?? hit?.title ?? hit?.name ?? ''),
  court_level: hit?.court_level ?? hit?.courtLevel ?? null, province: hit?.province ?? null,
  year: hit?.year != null ? String(hit.year) : null, document_type: hit?.document_type ?? hit?.documentType ?? null,
  overview: hit?.overview ?? hit?.overview_snippet ?? '', raw: hit,
})

function addCaseCandidate(s, id, hit, callId, pathName) {
  const existing = s.candidates.get(id), meta = metaOfHit(hit)
  if (existing) {
    if (callId && !existing.sourceCalls.includes(callId)) existing.sourceCalls.push(callId)
    if (pathName && !existing.recallPaths.includes(pathName)) existing.recallPaths.push(pathName)
    for (const k of Object.keys(meta)) if ((existing.meta[k] == null || existing.meta[k] === '') && meta[k] != null && meta[k] !== '') existing.meta[k] = meta[k]
    return false
  }
  s.candidates.set(id, {
    id, seq: s.order.length + 1, caseNo: meta.caseNo, title: meta.title, meta, status: 'pending', pendingReason: 'unscored', reason: '未评分',
    featured: false, included: false, includedReason: null, sourceCalls: callId ? [callId] : [], recallPaths: pathName ? [pathName] : [],
    scoreCallId: null, evaluation: null, history: [],
  })
  s.order.push(id)
  return true
}

export function ingestRecall(s, pathDef, response) {
  if (!response?.ok || !response.result) return []
  const res = response.result, added = []
  if (pathDef.kind === 'semantic') {
    const ids = Array.isArray(res.case_ids) ? res.case_ids.map(String).filter(Boolean) : []
    const samples = Array.isArray(res.sample) ? res.sample : []
    for (const id of ids) if (addCaseCandidate(s, id, samples.find((r) => caseHitId(r) === id) ?? {}, response.callId, pathDef.name)) added.push(id)
    if (!ids.length && Array.isArray(res.hits)) {
      for (const hit of res.hits) { const id = caseHitId(hit); if (!id) s.unparsed.push({ input_id: hit?.input_id ?? null, callId: response.callId, note: '召回结果无可用文书 ID' }); else if (addCaseCandidate(s, id, hit, response.callId, pathDef.name)) added.push(id) }
    }
    s.toolSummaries.push({ callId: response.callId, tool: 'searchMilvus', reportedTotal: res.total ?? null, returnedIds: ids.length, totalSemantics: 'tool_reported' })
  } else {
    const hits = Array.isArray(res.hits) ? res.hits : Array.isArray(res.items) ? res.items : []
    for (const hit of hits) { const id = caseHitId(hit); if (!id) s.unparsed.push({ input_id: hit?.input_id ?? hit?.case_code ?? null, callId: response.callId, note: '召回结果无可用文书 ID' }); else if (addCaseCandidate(s, id, hit, response.callId, pathDef.name)) added.push(id) }
    s.toolSummaries.push({ callId: response.callId, tool: 'conceptSearch', reportedTotal: typeof res.total === 'number' ? res.total : null, returnedIds: hits.length, totalSemantics: 'returned_page_length' })
  }
  return added
}

function applySingleEvaluation(s, row, response, batchSet, handled, currentRound) {
  const inputId = row?.input_id == null ? '' : String(row.input_id), returnedId = row?.case_id == null ? '' : String(row.case_id)
  if (!returnedId) {
    if (inputId && s.candidates.has(inputId)) {
      const c = s.candidates.get(inputId)
      if (!handled.has(inputId) && !c.evaluated) {
        handled.add(inputId)
        c.history.push({ round: currentRound, from: c.status, to: 'pending', reason: 'case_id_missing' })
        c.status = 'pending'; c.pendingReason = 'case_id_missing'; c.reason = '评分返回未解析出文书 ID，保持待核'
      }
    } else if (inputId) s.mismatches.push({ inputId, returnedId: '', caseCode: row?.case_code ?? '', callId: response.callId, round: currentRound })
    return 0
  }
  if (inputId && inputId !== returnedId) {
    s.mismatches.push({ inputId, returnedId, caseCode: row?.case_code ?? '', callId: response.callId, round: currentRound })
    const c = s.candidates.get(inputId)
    if (c) {
      handled.add(inputId)
      c.history.push({ round: currentRound, from: c.status, to: 'pending', reason: `id_mismatch:${inputId}!=${returnedId}` })
      c.status = 'pending'; c.pendingReason = 'id_mismatch'; c.reason = '评分返回 ID 错配，隔离核实'; c.mismatch = { inputId, returnedId, callId: response.callId }
    }
    return 0
  }
  const targetId = returnedId || inputId
  if (!targetId || !s.candidates.has(targetId) || handled.has(targetId)) return 0
  if (!batchSet.has(targetId) && inputId && inputId !== targetId) { s.mismatches.push({ inputId, returnedId, caseCode: row?.case_code ?? '', callId: response.callId, round: currentRound }); return 0 }
  handled.add(targetId)
  const c = s.candidates.get(targetId), score = row?.score, hasScore = score != null && Number.isFinite(Number(score))
  const noContent = row?.has_content === false || row?.content_available === false || row?.no_content === true || row?.use_content === false || (Object.hasOwn(row ?? {}, 'content') && !String(row.content ?? '').trim())
  const con = caseConstraintCheck(c, s.frozenFilters, row), numScore = hasScore ? Number(score) : null
  const [nextStatus, nextReason] = !hasScore ? ['pending', 'unscored'] : noContent ? ['pending', 'no_content'] : con.unknown ? ['pending', con.reason]
    : con.ok === false ? ['rejected', con.reason || 'constraint_mismatch'] : numScore < 3 ? ['rejected', 'low_score'] : ['accepted', numScore >= 4 ? 'high_score' : 'qualified']
  const prevStatus = c.status
  if (c.evaluation) c.previousEvaluations = [...(c.previousEvaluations ?? []), c.evaluation]
  c.evaluation = { score: numScore, relevance: row?.relevance ?? null, reason: row?.reason ?? '', dims: row?.dims ?? null, gap: row?.gap ?? null, sections: row?.sections ?? null, caseNo: row?.case_code ?? c.meta.caseNo ?? '', callId: response.callId, hasContent: !noContent, round: currentRound }
  c.scoreCallId = response.callId; c.evaluated = true; c.lastEvaluatedRound = currentRound; c.status = nextStatus; c.pendingReason = nextStatus === 'pending' ? nextReason : null; c.reason = nextReason
  c.history.push({ round: currentRound, from: prevStatus, to: nextStatus, reason: nextReason, score: numScore, ...(prevStatus === nextStatus && c.history.length ? { refreshed: true } : {}) })
  return nextStatus === 'accepted' ? 1 : 0
}

export function applyEvaluations(s, response, batchIds, currentRound) {
  if (!response?.ok || !response.result) {
    for (const id of batchIds) {
      const c = s.candidates.get(id)
      if (c && !c.evaluation) { c.history.push({ round: currentRound, from: c.status, to: 'pending', reason: `evaluate_failed:${response?.error ?? 'unavailable'}` }); c.pendingReason = 'evaluate_failed' }
    }
    return 0
  }
  const rows = Array.isArray(response.result.evaluations) ? response.result.evaluations : Array.isArray(response.result) ? response.result : []
  const batchSet = new Set(batchIds), handled = new Set()
  let newlyAccepted = 0
  for (const row of rows) newlyAccepted += applySingleEvaluation(s, row, response, batchSet, handled, currentRound)
  for (const id of batchIds) {
    const c = s.candidates.get(id)
    if (c && !handled.has(id) && !c.evaluated) { c.pendingReason = 'evaluation_missing'; c.reason = '评分返回缺失，保持待核'; c.history.push({ round: currentRound, from: c.status, to: 'pending', reason: 'evaluation_missing' }) }
  }
  if (response.result.summary && typeof response.result.summary === 'object') {
    s.toolSummaries.push({ callId: response.callId, tool: 'evaluateCases', highCount: response.result.summary.high_count ?? null, totalEvaluated: response.result.summary.total_evaluated ?? null })
  }
  return newlyAccepted
}

export async function evaluateCaseIds(s, ids, { phase, currentRound }) {
  let accepted = 0, stopForBudget = false
  for (const chunk of factChunk(ids, s.evaluateBatchSize)) {
    if (phase === 'expansion' && s.extraCalls >= s.expandBudget) { stopForBudget = true; break }
    const res = await invokeCaseTool(s, 'evaluateCases', { query: s.frozenQuery, case_ids: chunk, use_content: true, max_chars: s.maxChars }, { phase, round: currentRound })
    if (res.unavailable) { for (const id of chunk) { const c = s.candidates.get(id); if (c && !c.evaluated) c.pendingReason = 'evaluation_unavailable' } break }
    accepted += applyEvaluations(s, res, chunk, currentRound)
  }
  return { accepted, stopForBudget }
}

export async function runCaseExpansionLoop(s, initialStopReason) {
  let stopReason = initialStopReason
  const literalPath = s.paths.find((p) => p.kind === 'keyword') ?? s.paths[0], alternatePath = s.paths.find((p) => p.name === 'alternate')
  const strategies = [
    ...(typeof s.tools.conceptSearch === 'function' ? [{ name: 'concept-expand', kind: 'keyword' }] : []),
    ...(typeof s.tools.searchMilvus === 'function' ? [{ name: 'semantic-expand', kind: 'semantic' }] : []),
    ...(alternatePath && typeof s.tools.conceptSearch === 'function' ? [{ name: 'alternate-expand', kind: 'keyword' }] : []),
  ]
  const acceptedCount = () => s.order.filter((id) => s.candidates.get(id)?.status === 'accepted').length
  let strategyIdx = 0, noNewStreak = 0
  s.round = 1
  while (!stopReason) {
    checkCaseAbort(s)
    if (s.extraCalls >= s.expandBudget) { stopReason = 'budget_exhausted'; break }
    if (!strategies.length) { stopReason = 'no_channel'; break }
    const strategy = strategies[strategyIdx % strategies.length]
    strategyIdx += 1; s.round += 1
    const callStart = s.extraCalls, callIndexStart = s.callLog.length, sz = Math.min(200, s.sourceSize * strategyIdx)
    const isSem = strategy.name === 'semantic-expand', baseP = strategy.name === 'alternate-expand' ? alternatePath : literalPath
    const pathDef = isSem ? { name: strategy.name, kind: 'semantic', query: alternatePath?.query ?? s.frozenQuery } : { name: strategy.name, kind: 'keyword', query: baseP.query, must: baseP.must ?? [baseP.query] }
    const response = isSem
      ? await invokeCaseTool(s, 'searchMilvus', { query: pathDef.query, top_k: sz, use_rerank: false, threshold: 0.0, return_scores: true, ...s.filterArgs }, { phase: 'expansion', pathName: strategy.name })
      : await invokeCaseTool(s, 'conceptSearch', { must: pathDef.must, ...s.filterArgs, size: sz }, { phase: 'expansion', pathName: strategy.name })
    const addedIds = ingestRecall(s, pathDef, response)
    let acceptedNew = 0, evaluated = 0
    if (addedIds.length) {
      let budgetHit = false
      for (const chunk of factChunk(addedIds, s.evaluateBatchSize)) {
        if (s.extraCalls >= s.expandBudget) { budgetHit = true; break }
        const evalRes = await invokeCaseTool(s, 'evaluateCases', { query: s.frozenQuery, case_ids: chunk, use_content: true, max_chars: s.maxChars }, { phase: 'expansion', round: s.round })
        evaluated += chunk.length
        if (!evalRes.unavailable) acceptedNew += applyEvaluations(s, evalRes, chunk, s.round)
      }
      if (budgetHit) s.notices.push(`第 ${s.round} 轮扩量预算用尽：新增候选中未评分部分保持待核`)
    }
    noNewStreak = acceptedNew > 0 ? 0 : noNewStreak + 1
    s.batches.push({ round: s.round, strategy: strategy.name, callIds: s.callLog.slice(callIndexStart).map((r) => r.callId), extraCallsUsed: s.extraCalls - callStart, added: addedIds.length, evaluated, newAccepted: acceptedNew })
    if (acceptedCount() >= s.targetCount) stopReason = 'target_reached'
    else if (acceptedCount() >= s.maxLimit) stopReason = 'limit_reached'
    else if (noNewStreak >= 2) stopReason = 'no_new_after_two_batches'
    else if (s.extraCalls >= s.expandBudget) stopReason = 'budget_exhausted'
  }
  return stopReason
}
