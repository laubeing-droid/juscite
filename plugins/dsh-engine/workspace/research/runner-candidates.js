import { parseFencedJson, walkJsonTree, normalizeQueryKey } from './core-utils.js'
import { LEGAL_RESEARCH_MAX_CANDIDATES, legalEvidenceTargetsFromCandidateChunk } from './runner-extract.js'

const DERIVED_LOCAL_QUERY_GENERIC_TERMS = new Set([
  '适用范围', '适用情形', '条件', '例外', '程序', '期限', '证据', '记录', '责任', '救济',
  '规定', '规则', '办法', '条例', '实施', '地方', '省', '省级', '市', '主体责任', '实施规定',
  '相关', '管理', '监督', '法律责任', '适用条件',
])
export const DERIVED_LOCAL_RECALL_MAX_QUERIES = 30
const DERIVED_LOCAL_STRUCTURAL_SIBLING_MAX_QUERIES = 4
const DERIVED_LOCAL_SAME_REGIME_MAX_LOCALITIES = 9
const DERIVED_LOCAL_CROSS_BRANCH_MAX_LOCALITIES = 4
export const DERIVED_LOCAL_RECALL_BATCH_SIZE = 4
export const DERIVED_LOCAL_RECALL_REVIEW_ADDITIONS_MAX_QUERIES = 4
const DERIVED_LOCAL_RECALL_POST_REVIEW_MIN_QUERIES = 4

export function derivedLocalRecallPostReviewBudget(initialQueryCount) {
  const used = Number.isFinite(initialQueryCount) ? Math.max(0, Math.floor(initialQueryCount)) : 0
  return Math.max(DERIVED_LOCAL_RECALL_POST_REVIEW_MIN_QUERIES, DERIVED_LOCAL_RECALL_MAX_QUERIES - used)
}

export function buildLegalScopeReviewEvidence(scope, candidates) {
  const queryRows = scope.queries.map((query, index) => [`Q${index + 1}`, scope.queryRoles?.[query] ?? '', query])
  const laws = new Map()
  for (const [queryRef, , query] of queryRows) {
    const matches = new Map()
    candidates
      .filter((c) => normalizeQueryKey(c.query) === normalizeQueryKey(query))
      .sort((l, r) => l.rank - r.rank || r.matchScore - l.matchScore)
      .forEach((c) => { const key = c.id || c.title; if (!matches.has(key)) matches.set(key, c) })
    for (const c of matches.values()) {
      const key = c.id || c.title
      let law = laws.get(key)
      if (!law) {
        law = [c.id, c.title, c.documentNumber, c.status, c.applicabilityWarning || null, []]
        laws.set(key, law)
      }
      law[5].push([queryRef, c.rank + 1])
    }
  }
  return JSON.stringify({
    format: 'research-scope-evidence-v2',
    queryColumns: ['queryRef', 'role', 'query'],
    lawColumns: ['lawId', 'title', 'documentNumber', 'status', 'applicabilityWarning', 'hits'],
    queries: queryRows,
    laws: [...laws.values()],
  })
}

function localPrefixFromLegalTitle(value) {
  if (typeof value !== 'string') return ''
  const normalized = value.normalize('NFKC').replace(/^[《〈]/u, '').trim()
  const match = normalized.match(/^([\p{Script=Han}]{2,8}?)(?:经济特区|特别行政区|自治区|自治州|省|(?<!城)市)(?!场)/u)
  return match?.[1]?.trim() ?? ''
}

function buildBranchAnchors(scope) {
  return new Map(scope.branches.map((branch) => {
    const scored = new Map()
    branch.queries.forEach((query, queryIndex) => {
      const seen = new Set()
      query.split(/[\s,，。；;、/|]+/u).forEach((raw) => {
        const cleaned = raw.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').trim()
        const words = [...new Intl.Segmenter('zh-CN', { granularity: 'word' }).segment(cleaned)]
          .filter((i) => i.isWordLike).map((i) => i.segment).filter(Boolean)
        const displays = [cleaned, ...words, ...words.slice(0, -1).map((w, i) => `${w}${words[i + 1]}`)]
        displays.forEach((display) => {
          const key = normalizeQueryKey(display)
          const len = Array.from(display).length
          if (len < 2 || len > 12 || DERIVED_LOCAL_QUERY_GENERIC_TERMS.has(display) || seen.has(key)) return
          seen.add(key)
          const current = scored.get(key)
          scored.set(key, { display, count: (current?.count ?? 0) + 1, first: current?.first ?? queryIndex })
        })
      })
    })
    const ordered = [...scored.values()]
      .filter((i) => Array.from(i.display).length >= 3 || i.count >= 2)
      .sort((l, r) => r.count - l.count || l.first - r.first || Array.from(r.display).length - Array.from(l.display).length)
    const select = (vals) => vals.map((i) => i.display)
      .filter((v, idx, all) => !all.slice(0, idx).some((e) => e.includes(v) || v.includes(e))).slice(0, 2)
    return [branch.id, { broad: select(ordered), specific: select(ordered.filter((i) => Array.from(i.display).length >= 4)) }]
  }))
}

function collectLocalityEvidence(batchResults, scope, branchAnchors) {
  const localityEvidence = new Map()
  const structuralSiblingCandidates = []
  const seenEvidence = new Set()
  for (const batch of batchResults) {
    for (const [itemIndex, item] of batch.items.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const roles = Array.isArray(item.matched_roles) ? item.matched_roles.filter((v) => typeof v === 'string') : []
      const relationTypes = Array.isArray(item.relation_types) ? item.relation_types.filter((v) => typeof v === 'string') : []
      const directLocal = Number(item.query_hit_count) > 0
      const structuralLocal = relationTypes.some((type) => type !== 'role_context')
      if ((!directLocal && !structuralLocal) || !roles.includes('local')) continue
      const locality = localPrefixFromLegalTitle(item.title)
      if (!locality) continue
      const selectionRank = Number(item.selection_rank)
      const rank = Number.isFinite(selectionRank) && selectionRank >= 0 ? selectionRank : itemIndex
      if (!directLocal && structuralLocal && typeof item.title === 'string') {
        const title = item.title.normalize('NFKC').replace(/^[《〈]|[》〉]$/gu, '').trim()
        if (/条例$/u.test(title)) {
          const stem = title.replace(new RegExp(`^${locality}(?:市)?`), '').trim()
          const query = `${locality} ${stem} 实施细则`.replace(/\s+/gu, ' ').trim()
          if (stem && Array.from(query).length <= 80) structuralSiblingCandidates.push({ query, rank, locality })
        }
      }
      const groups = Array.isArray(item.matched_groups) ? item.matched_groups.filter((v) => typeof v === 'string') : []
      const matchedQueries = new Set(Array.isArray(item.matched_queries) ? item.matched_queries.filter((v) => typeof v === 'string').map(normalizeQueryKey) : [])
      let related = scope.branches.filter((b) => groups.includes(`${b.id}-local-recall`) || b.queries.some((q) => scope.queryRoles?.[q] === 'local' && matchedQueries.has(normalizeQueryKey(q))))
      if (!related.length) related = scope.branches
      const itemKey = `${String(item.id ?? '')}\0${String(item.title ?? '')}\0${groups.join(' ')}\0${[...matchedQueries].join(' ')}`
      if (seenEvidence.has(itemKey)) continue
      seenEvidence.add(itemKey)
      const evidence = localityEvidence.get(locality) ?? { locality, itemKeys: new Set(), branches: new Map(), firstRank: rank }
      evidence.itemKeys.add(itemKey)
      evidence.firstRank = Math.min(evidence.firstRank, rank)
      for (const branch of related) {
        if (!branchAnchors.get(branch.id)?.broad.length) continue
        const cur = evidence.branches.get(branch.id)
        evidence.branches.set(branch.id, { branchId: branch.id, hits: (cur?.hits ?? 0) + 1, firstRank: Math.min(cur?.firstRank ?? rank, rank) })
      }
      localityEvidence.set(locality, evidence)
    }
  }
  return { localityEvidence, structuralSiblingCandidates }
}

function assembleDerivedLocalQueries(localityEvidence, structuralSiblingCandidates, scope, branchAnchors) {
  const branchOrder = new Map(scope.branches.map((b, idx) => [b.id, idx]))
  const rankedLocalities = [...localityEvidence.values()]
    .filter((e) => e.branches.size > 0)
    .sort((l, r) => r.itemKeys.size - l.itemKeys.size || l.firstRank - r.firstRank || r.branches.size - l.branches.size || l.locality.localeCompare(r.locality, 'zh-CN'))
  const rankedByLocality = rankedLocalities.map((evidence) => ({
    evidence,
    branches: [...evidence.branches.values()].sort((l, r) => r.hits - l.hits || l.firstRank - r.firstRank || (branchOrder.get(l.branchId) ?? Number.MAX_SAFE_INTEGER) - (branchOrder.get(r.branchId) ?? Number.MAX_SAFE_INTEGER)),
  }))
  const siblings = [...new Map(structuralSiblingCandidates
    .sort((l, r) => l.rank - r.rank || l.query.localeCompare(r.query, 'zh-CN'))
    .map((i) => [normalizeQueryKey(i.query), i])).values()]
    .filter((item, idx, rows) => rows.findIndex((o) => o.locality === item.locality) === idx)
    .slice(0, DERIVED_LOCAL_STRUCTURAL_SIBLING_MAX_QUERIES).map((i) => i.query)
  const derived = new Set(siblings)
  const append = (locality, branchEvidence) => {
    const branch = scope.branches.find((i) => i.id === branchEvidence.branchId)
    const anchors = branchAnchors.get(branchEvidence.branchId)
    if (!branch || !anchors?.broad.length) return
    for (const vals of [anchors.broad, anchors.specific]) {
      if (!vals.length) continue
      const query = `${locality} ${vals.join(' ')}`.replace(/\s+/gu, ' ').trim()
      if (Array.from(query).length <= 80 && !branch.queries.some((e) => normalizeQueryKey(e) === normalizeQueryKey(query))) derived.add(query)
    }
  }
  for (const { evidence, branches } of rankedByLocality.slice(0, DERIVED_LOCAL_SAME_REGIME_MAX_LOCALITIES)) {
    for (const branch of branches.slice(0, 1)) append(evidence.locality, branch)
  }
  const primaryBranch = scope.branches[0]
  const primaryBranchId = primaryBranch?.id
  const primaryText = normalizeQueryKey([primaryBranch?.relationship ?? '', ...(primaryBranch?.queries ?? [])].join(' '))
  const primaryLocalBranchId = scope.branches
    .filter((b) => b.queries.some((q) => scope.queryRoles?.[q] === 'local'))
    .map((b, index) => {
      const a = branchAnchors.get(b.id)
      const score = [...(a?.broad ?? []), ...(a?.specific ?? [])].reduce((t, x) => t + (primaryText.includes(normalizeQueryKey(x)) ? Array.from(x).length : 0), 0)
      return { id: b.id, score, index }
    }).sort((l, r) => r.score - l.score || l.index - r.index)[0]?.id ?? primaryBranchId
  for (const { evidence } of rankedByLocality.filter((r) => primaryLocalBranchId && r.evidence.branches.has(primaryLocalBranchId)).slice(0, DERIVED_LOCAL_CROSS_BRANCH_MAX_LOCALITIES)) {
    const evidenced = new Set(evidence.branches.keys())
    const alt = scope.branches
      .filter((b) => !evidenced.has(b.id) && b.id !== primaryBranchId && Boolean(branchAnchors.get(b.id)?.broad.length))
      .sort((l, r) => (branchOrder.get(l.id) ?? Number.MAX_SAFE_INTEGER) - (branchOrder.get(r.id) ?? Number.MAX_SAFE_INTEGER))[0]
    if (alt) append(evidence.locality, { branchId: alt.id, hits: 0, firstRank: evidence.firstRank })
  }
  for (const { evidence, branches } of rankedByLocality) {
    for (const branch of branches.slice(1)) append(evidence.locality, branch)
  }
  return [...derived].slice(0, DERIVED_LOCAL_RECALL_MAX_QUERIES)
}

export function extractDerivedLocalRecallQueries(tool, output, scope) {
  if (tool !== 'search_laws_batch') return []
  const batchResults = []
  walkJsonTree(parseFencedJson(output), (record) => {
    if (Array.isArray(record.items) && Array.isArray(record.results)) batchResults.push(record)
  })
  const branchAnchors = buildBranchAnchors(scope)
  const { localityEvidence, structuralSiblingCandidates } = collectLocalityEvidence(batchResults, scope, branchAnchors)
  return assembleDerivedLocalQueries(localityEvidence, structuralSiblingCandidates, scope, branchAnchors)
}

export function buildContinuousAuditRepairDelta(semanticAudits, candidateAudits, matrix, riskClaims) {
  const asRec = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  const issueChanges = new Map(), ruleChanges = new Map(), claimChanges = new Map()
  const currentIssues = new Map(matrix.map((i) => [i.issueId, i]))
  const claims = new Map(riskClaims.map((c) => [c.claimId, c]))
  for (const audit of semanticAudits) {
    const raw = asRec(audit.raw)
    for (const [id, v] of Object.entries(asRec(raw.issues))) { const row = asRec(v); if (typeof row.status === 'string' && row.status !== currentIssues.get(id)?.status) issueChanges.set(id, row) }
    for (const [id, v] of Object.entries(asRec(raw.rules))) { const row = asRec(v); if (row.decision !== 'supported') ruleChanges.set(id, row) }
    for (const [id, v] of Object.entries(asRec(raw.claims))) { const row = asRec(v); if (row.decision !== 'supported') claimChanges.set(id, { ...claims.get(id), ...row }) }
  }
  const candidateReads = new Map()
  for (const audit of candidateAudits) {
    for (const [id, v] of Object.entries(asRec(asRec(audit.raw).candidates))) { const row = asRec(v); if (row.decision === 'read') candidateReads.set(id, row) }
  }
  const parts = [...semanticAudits, ...candidateAudits]
  const readMap = new Map()
  for (const read of parts.flatMap((p) => p.reads)) {
    const key = JSON.stringify([read.law_id, [...read.article_nos].sort(), [...read.queries].sort()])
    const prev = readMap.get(key)
    readMap.set(key, { ...read, issueIds: [...new Set([...(prev?.issueIds ?? []), ...(read.issueIds ?? [])])] })
  }
  const searchMap = new Map(parts.flatMap((p) => p.searches).map((s) => [JSON.stringify([s.issueId, s.query]), s]))
  return {
    issueChanges: Object.fromEntries(issueChanges), ruleChanges: Object.fromEntries(ruleChanges),
    claimChanges: Object.fromEntries(claimChanges), candidateReads: Object.fromEntries(candidateReads),
    executedReads: [...readMap.values()], executedSearches: [...searchMap.values()],
  }
}

function candidateGroupKey(candidate) {
  if (candidate.id.trim()) return `id:${candidate.id.trim()}`
  const docNo = candidate.documentNumber.replace(/\s+/gu, '').normalize('NFKC')
  return `unresolved:${candidate.title.replace(/\s+/gu, '').normalize('NFKC')}|${docNo}|${candidate.sourceUrl}`
}

function groupLegalCandidates(candidates) {
  const grouped = new Map()
  candidates.forEach((candidate, firstSeen) => {
    const key = candidateGroupKey(candidate)
    if (!key) return
    const existing = grouped.get(key)
    if (!existing) {
      grouped.set(key, {
        ...candidate, queries: new Set(candidate.query ? [candidate.query] : []),
        articles: new Set(candidate.articleNos), firstSeen, bestRank: candidate.rank, bestMatchScore: candidate.matchScore,
      })
      return
    }
    if (candidate.query) existing.queries.add(candidate.query)
    candidate.articleNos.forEach((a) => existing.articles.add(a))
    existing.bestRank = Math.min(existing.bestRank, candidate.rank)
    existing.bestMatchScore = Math.max(existing.bestMatchScore, candidate.matchScore)
    if (!existing.documentNumber && candidate.documentNumber) existing.documentNumber = candidate.documentNumber
    if (!existing.sourceUrl && candidate.sourceUrl) existing.sourceUrl = candidate.sourceUrl
    if (existing.status === 'unknown' && candidate.status !== 'unknown') existing.status = candidate.status
  })
  return grouped
}

export function buildLegalSearchCandidateInventory(candidates, maxLaws = 64, priorityQueries = []) {
  const grouped = groupLegalCandidates(candidates)
  const normalizedPriority = new Set(priorityQueries.map(normalizeQueryKey))
  const score = (c) => {
    const priorityHits = [...c.queries].filter((q) => normalizedPriority.has(normalizeQueryKey(q))).length
    return c.queries.size * 20 + priorityHits * 20 + Math.max(0, 20 - c.bestRank) * 20 + Math.min(1200, Math.max(0, c.bestMatchScore) / 2)
  }
  const ranked = [...grouped.values()].sort((l, r) => score(r) - score(l) || l.firstSeen - r.firstSeen || l.title.localeCompare(r.title, 'zh-CN'))
  const selected = []
  const selectedKeys = new Set()
  if (normalizedPriority.size) {
    const queues = [...normalizedPriority].map((q) => [...new Set(
      candidates.filter((c) => normalizeQueryKey(c.query) === q)
        .sort((l, r) => l.rank - r.rank || r.matchScore - l.matchScore)
        .map((c) => grouped.get(candidateGroupKey(c))).filter(Boolean),
    )])
    for (let round = 0; round < 2 && selected.length < maxLaws; round += 1) {
      for (const queue of queues) {
        if (selected.length >= maxLaws) break
        const candidate = queue.find((item) => !selectedKeys.has(item))
        if (candidate) { selected.push(candidate); selectedKeys.add(candidate) }
      }
    }
  }
  for (const candidate of ranked) {
    if (selected.length >= Math.max(1, maxLaws)) break
    if (selectedKeys.has(candidate)) continue
    selected.push(candidate); selectedKeys.add(candidate)
  }
  return selected.map((c) => `- 《${c.title}》｜ID：${c.id || '待核验'}｜文号：${c.documentNumber || '待核验'}｜效力：${c.status || 'unknown'}｜正文：${c.contentAvailability || 'full_text'}｜检索命中条号：${[...c.articles].slice(0, 20).join('、') || '无'}｜命中查询：${[...c.queries].slice(0, 4).join('；') || '未记录'}｜来源：${c.sourceUrl || '待核验'}${c.applicabilityWarning ? `｜适用提示：${c.applicabilityWarning}` : ''}`).join('\n')
}

export function selectLegalCandidateWorksetIds(candidates, maxLaws = LEGAL_RESEARCH_MAX_CANDIDATES, priorityQueries = [], branchQueryGroups = []) {
  const bounded = Math.max(1, Math.floor(maxLaws))
  const idsFromInventory = (inv) => legalEvidenceTargetsFromCandidateChunk(inv).flatMap((i) => (i.lawId ? [i.lawId] : []))
  const globalIds = idsFromInventory(buildLegalSearchCandidateInventory(candidates, Math.max(bounded, new Set(candidates.map((c) => c.id).filter(Boolean)).size), priorityQueries))
  const globalRank = new Map(globalIds.map((id, index) => [id, index]))
  const branchLeaders = new Set()
  for (const group of branchQueryGroups) {
    const normalized = new Set(group.map(normalizeQueryKey))
    if (!normalized.size) continue
    const branchCandidates = candidates.filter((c) => normalized.has(normalizeQueryKey(c.query)))
    const leader = idsFromInventory(buildLegalSearchCandidateInventory(branchCandidates, 1, [...group]))[0]
    if (leader) branchLeaders.add(leader)
  }
  const required = [...branchLeaders].sort((l, r) => (globalRank.get(l) ?? Number.MAX_SAFE_INTEGER) - (globalRank.get(r) ?? Number.MAX_SAFE_INTEGER)).slice(0, bounded)
  const selected = [...required]
  for (const id of globalIds) {
    if (selected.length >= bounded) break
    if (!branchLeaders.has(id)) selected.push(id)
  }
  return selected.sort((l, r) => (globalRank.get(l) ?? Number.MAX_SAFE_INTEGER) - (globalRank.get(r) ?? Number.MAX_SAFE_INTEGER))
}

function legalCandidateRetrievalTerms(value) {
  const generic = new Set(['规定', '办法', '条例', '法律', '规则', '相关', '适用', '实施', '主体', '项目', '程序', '责任', '条件', '要求', '进行', '以及', '或者', '可以', '应当', '二次', '检索', '核验'])
  const normalized = value.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const terms = new Set()
  for (const chunk of normalized.split(/\s+/u).filter(Boolean)) {
    const len = Array.from(chunk).length
    if (len >= 2 && len <= 18 && !generic.has(chunk)) terms.add(chunk)
  }
  for (const seg of new Intl.Segmenter('zh-CN', { granularity: 'word' }).segment(normalized)) {
    const term = seg.segment.trim()
    const len = Array.from(term).length
    if (seg.isWordLike && len >= 2 && len <= 12 && !generic.has(term)) terms.add(term)
  }
  return [...terms]
}

function containsPositiveTerm(text, term) {
  let offset = text.indexOf(term)
  while (offset >= 0) {
    if (offset === 0 || text.slice(Math.max(0, offset - 1), offset) !== '非') return true
    offset = text.indexOf(term, offset + term.length)
  }
  return false
}

export function searchExistingLegalCandidateIds(candidates, refinementQueries, excludedIds = new Set(), maxLaws = 16) {
  const grouped = new Map()
  candidates.forEach((c, firstSeen) => {
    const id = c.id.trim()
    if (!id || excludedIds.has(id)) return
    const row = grouped.get(id) ?? { id, text: new Set(), queries: new Set(), bestRank: c.rank, bestMatchScore: c.matchScore, firstSeen }
    ;[c.title, c.documentNumber, c.applicabilityWarning ?? ''].map((v) => v.normalize('NFKC').toLocaleLowerCase('zh-CN')).filter(Boolean).forEach((v) => row.text.add(v))
    if (c.query) row.queries.add(c.query)
    row.bestRank = Math.min(row.bestRank, c.rank)
    row.bestMatchScore = Math.max(row.bestMatchScore, c.matchScore)
    grouped.set(id, row)
  })
  const queryTerms = refinementQueries.map(legalCandidateRetrievalTerms).filter((t) => t.length)
  if (!queryTerms.length) return []
  const ranked = [...grouped.values()].map((row) => {
    const haystack = [...row.text].join(' ')
    const queryHaystack = [...row.queries].join(' ').normalize('NFKC').toLocaleLowerCase('zh-CN')
    const sourceMatches = queryTerms.map((terms) => terms.filter((t) => containsPositiveTerm(haystack, t)))
    const assocMatches = queryTerms.map((terms, qi) => terms.filter((t) => !sourceMatches[qi].includes(t) && containsPositiveTerm(queryHaystack, t)))
    const matches = queryTerms.map((_, qi) => [...sourceMatches[qi], ...assocMatches[qi]])
    const matchedQueries = matches.filter((t) => t.length).length
    const lexScore = (src, assoc) => src.reduce((s, t) => s + Math.min(16, Array.from(t).length) * 120, 0) + assoc.reduce((s, t) => s + Math.min(16, Array.from(t).length) * 12, 0)
    const lexicalScore = sourceMatches.reduce((sum, src, qi) => sum + lexScore(src, assocMatches[qi]), 0)
    const baseScore = row.queries.size * 16 + Math.max(0, 20 - row.bestRank) * 4.5 + Math.min(50, Math.max(0, row.bestMatchScore) / 40)
    const perQueryScores = matches.map((t, qi) => (t.length ? 1e3 + lexScore(sourceMatches[qi], assocMatches[qi]) + baseScore : 0))
    return { ...row, score: matchedQueries * 1e3 + lexicalScore + baseScore, matchedQueries, perQueryScores }
  }).filter((r) => r.matchedQueries > 0).sort((l, r) => r.score - l.score || l.firstSeen - r.firstSeen || l.id.localeCompare(r.id))
  const bounded = Math.max(1, Math.floor(maxLaws))
  const leaders = new Set()
  const perQueryRanked = queryTerms.map((_, qi) => ranked.filter((r) => r.perQueryScores[qi] > 0).sort((l, r) => r.perQueryScores[qi] - l.perQueryScores[qi] || l.firstSeen - r.firstSeen || l.id.localeCompare(r.id)))
  for (let seat = 0; seat < 2 && leaders.size < bounded; seat += 1) {
    for (const rows of perQueryRanked) {
      if (leaders.size >= bounded) break
      if (rows[seat]) leaders.add(rows[seat].id)
    }
  }
  const selected = [...leaders]
  for (const row of ranked) { if (selected.length >= bounded) break; if (!leaders.has(row.id)) selected.push(row.id) }
  const globalRank = new Map(ranked.map((r, idx) => [r.id, idx]))
  return selected.sort((l, r) => (globalRank.get(l) ?? Number.MAX_SAFE_INTEGER) - (globalRank.get(r) ?? Number.MAX_SAFE_INTEGER))
}
