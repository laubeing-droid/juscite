import {
  applyContinuousCandidateAudit, applyResearchScopeQueryExpansions, applyResearchScopeQuestionRepair,
  compactCandidateAuditInventory, continuousCandidateAuditPrompt, extendResearchScope,
  localRecallQueryGroups, actorHierarchyRecallQueryGroups, competitionRecallQueryGroups,
  parseResearchScope, researchOutputSchema, researchScopeDiscoveryPrompt,
  researchScopeQueryExpansionPrompt, researchScopeQuestionRepairRequest,
  researchScopeReviewPrompt, researchScopeSeedPrompt,
} from './upstream/legalResearchGraph.mjs'
import { normalizeQueryKey } from './core-utils.js'
import {
  extractExplicitLegalMechanism, legalEvidenceTargetsFromCandidateChunk, splitLegalCandidateInventory,
} from './runner-extract.js'
import {
  DERIVED_LOCAL_RECALL_REVIEW_ADDITIONS_MAX_QUERIES, derivedLocalRecallPostReviewBudget,
  buildLegalScopeReviewEvidence, buildLegalSearchCandidateInventory,
  selectLegalCandidateWorksetIds, searchExistingLegalCandidateIds,
} from './runner-candidates.js'
import {
  boundedStageSession, boundedFirstContentControl, queryCompleted, invokeStage,
  executeMandatorySearches, executeMandatoryReads, executeDerivedLocalRecallSearches, updateResearchSection,
} from './runner-invoke.js'

async function planInitialScope(state) {
  let scope = null
  for (let attempt = 0; attempt < 2 && !scope; attempt++) {
    const scopePrompt = researchScopeSeedPrompt(state.options.request)
      + (attempt ? '\n\n上次范围 JSON 未通过校验。请保留全部合理事实分支、用户明确地域与核心机制，严格按指定 schema 重新输出；不要调用工具。' : '')
    const invalidScopeTexts = []
    let scopeText = ''
    try {
      const text = await invokeStage(state, scopePrompt, state.noTools, researchOutputSchema('scope'), {
        agent: 'research-statute-retrieval', sessionId: boundedStageSession(state, `scope-plan-${attempt + 1}`),
        firstContentTimeoutMs: state.options.scopePlannerFirstContentTimeoutMs, firstContentTimeoutLabel: '范围规划',
      })
      const parsed = parseResearchScope(text, '', state.options.request)
      if (!parsed) { invalidScopeTexts.push(text); throw new Error('法规研究范围规划结果未通过完整解析') }
      scopeText = text
      scope = parsed
    } catch { scopeText = invalidScopeTexts[0] ?? '' }
    if (!scope && attempt === 0) {
      const repair = researchScopeQuestionRepairRequest(scopeText, '', state.options.request)
      if (repair) {
        state.options.log?.(`scope plan is otherwise valid but missing ${repair.keys.length} issue question(s); using bounded field repair before full retry`)
        const repairText = await invokeStage(state, repair.prompt, state.noTools, repair.outputSchema, {
          agent: 'research-statute-retrieval', sessionId: boundedStageSession(state, 'scope-question-repair'),
          ...boundedFirstContentControl(state, '范围字段修复'),
        })
        scope = applyResearchScopeQuestionRepair(scopeText, repairText, '', state.options.request)
      }
    }
  }
  if (!scope) throw new Error('法规研究范围规划未完整覆盖事实分支，未开始不完整检索')
  return scope
}

export async function planAndExpandScope(state) {
  const requiredConcept = extractExplicitLegalMechanism(state.options.request)
  const scope = await planInitialScope(state)
  const groupSize = Math.max(1, Math.ceil(scope.branches.length / 4))
  const groups = Array.from({ length: Math.ceil(scope.branches.length / groupSize) }, (_, i) =>
    scope.branches.slice(i * groupSize, (i + 1) * groupSize).map((b) => b.id))
  let expandedScope = null
  let previousTexts = []
  for (let attempt = 0; attempt < 2 && !expandedScope; attempt++) {
    const texts = await Promise.all(groups.map((branchIds, idx) => invokeStage(
      state,
      researchScopeQueryExpansionPrompt(state.options.request, scope, branchIds)
        + (attempt ? `\n\n上次该组查询 JSON 未通过完整范围校验。只修复同一组 branchId 的查询，不得改写分支或争点。\n<previous-output>${previousTexts[idx] ?? ''}</previous-output>` : ''),
      state.noTools, researchOutputSchema('scope-queries'),
      { agent: 'research-statute-retrieval', sessionId: boundedStageSession(state, `scope-queries-${attempt + 1}-${idx + 1}`), ...boundedFirstContentControl(state, '分支查询展开') },
    )))
    previousTexts = texts
    expandedScope = applyResearchScopeQueryExpansions(scope, texts, requiredConcept, state.options.request)
  }
  if (!expandedScope) throw new Error('法规研究分支查询未完整展开，未开始不完整检索')
  state.scope = expandedScope
  state.initialBranchIds = new Set(expandedScope.branches.map((b) => b.id))
}

export async function runScopeDiscoveryAndReview(state) {
  const initialScopeQueries = [...state.scope.queries]
  await invokeStage(state, researchScopeDiscoveryPrompt(state.options.request, state.scope), state.searchTools, undefined, {
    agent: 'research-statute-retrieval', sessionId: boundedStageSession(state, 'initial-scope-search'),
    stopAfterToolResult: (tool) => tool === 'search_laws_batch' && initialScopeQueries.every((q) => queryCompleted(state, q)),
  })
  await executeDerivedLocalRecallSearches(state, 'initial')
  const initialDerivedCount = state.derivedLocalRecallQueries.size
  await executeMandatorySearches(state, 'scope', state.scope.queries, state.scope.queryRoles)
  const initialEvidence = buildLegalScopeReviewEvidence(state.scope, state.candidates)
  let reviewedScope = null, previousText = ''
  for (let attempt = 0; attempt < 2 && !reviewedScope; attempt++) {
    const reviewText = await invokeStage(
      state,
      researchScopeReviewPrompt(state.options.request, state.scope, initialEvidence)
        + (attempt ? `\n\n上次补充范围 JSON 未通过校验。请对照上一轮原样输出修复，而不是重新盲猜。只输出 additions 数组；fact 必须逐字取自所关联争点的 applicabilityFacts，或同一原分支 premise 中的共享待明事实短语。没有遗漏时输出空数组，不得删除原计划。\n<previous-output>${previousText}</previous-output>` : ''),
      state.noTools, researchOutputSchema('scope-review'),
      { agent: 'research-statute-reviewer', sessionId: boundedStageSession(state, `scope-review-${attempt + 1}`), ...boundedFirstContentControl(state, '范围反查') },
    )
    previousText = reviewText
    reviewedScope = extendResearchScope(state.scope, reviewText)
  }
  if (!reviewedScope) throw new Error('法规研究范围反查未能形成可执行计划，首轮检索记录已保留但未交付不完整报告')
  state.scope = reviewedScope
  const reviewedOutputStart = state.mcpOutputs.length
  await executeMandatorySearches(state, 'scope', state.scope.queries, state.scope.queryRoles)
  const recallGroups = [
    ...localRecallQueryGroups(state.scope),
    ...actorHierarchyRecallQueryGroups(state.scope),
    ...competitionRecallQueryGroups(state.scope),
  ]
  const recallQueries = recallGroups.flatMap((g) => g.queries)
  if (recallQueries.length) {
    await executeMandatorySearches(state, 'scope', recallQueries, Object.fromEntries(recallGroups.flatMap((g) => g.queries.map((q) => [q, g.role]))))
  }
  const reviewedAdditions = state.scope.branches.filter((b) => !state.initialBranchIds.has(b.id))
  await executeDerivedLocalRecallSearches(
    state, 'reviewed-scope-evidence', state.scope,
    Math.max(derivedLocalRecallPostReviewBudget(initialDerivedCount), reviewedAdditions.length ? DERIVED_LOCAL_RECALL_REVIEW_ADDITIONS_MAX_QUERIES : 0),
    reviewedOutputStart, reviewedAdditions.length ? { branches: reviewedAdditions, queryRoles: state.scope.queryRoles } : undefined,
  )
  writeInitialWorkspaceSections(state)
}

export function candidateIdentityRows(state) {
  const rows = new Map()
  for (const c of state.candidates) {
    const id = c.id.trim()
    if (!id) continue
    const prev = rows.get(id)
    if (!prev) {
      rows.set(id, { id, title: c.title, status: c.status, articleNos: new Set(c.articleNos), queryCount: c.query ? 1 : 0, bestRank: c.rank })
      continue
    }
    c.articleNos.forEach((no) => prev.articleNos.add(no))
    prev.queryCount += c.query ? 1 : 0
    prev.bestRank = Math.min(prev.bestRank, c.rank)
    if (prev.status === 'unknown' && c.status !== 'unknown') prev.status = c.status
  }
  return [...rows.values()]
}

export function renderCandidateWorkspace(state, heading) {
  const lines = candidateIdentityRows(state).map((row) => {
    const disp = state.candidateDispositions.get(row.id)
    const tag = disp?.decision === 'read' ? '读取' : disp?.decision === 'defer' ? '暂缓' : state.candidateWorksetIds.has(row.id) ? '待审' : '候选池'
    const reason = disp?.reason ? `｜理由：${disp.reason.replace(/\s+/gu, ' ').slice(0, 140)}` : ''
    return `- [${tag}] ${row.id}｜《${row.title}》｜效力：${row.status || 'unknown'}｜命中 ${row.queryCount} 次｜最佳位次 ${row.bestRank + 1}｜提示条号：${[...row.articleNos].slice(0, 12).join('、') || '无'}${reason}`
  })
  const unresolved = [...new Set(state.candidates.filter((c) => !c.id.trim()).map((c) => c.title).filter(Boolean))]
  const readCount = [...state.candidateDispositions.values()].filter((i) => i.decision === 'read').length
  const deferCount = [...state.candidateDispositions.values()].filter((i) => i.decision === 'defer').length
  return [
    `# ${heading}`,
    `候选版本数：${lines.length}；模型工作集：${state.candidateWorksetIds.size}；已决定读取：${readCount}；已记录暂缓：${deferCount}；留存候选池：${lines.length - state.candidateWorksetIds.size}。`,
    `完整检索工具返回保存在本研究记录的真实工具事件中；模型只审查评分靠前的有界工作集（当前阈值 ${state.candidateWorkingSetLimit}），其余结果留在候选池。二次检索只在该候选池内执行，不再次查询全库。`,
    ...lines,
    ...(unresolved.length ? ['', `未取得可执行 LAW_ID 的候选线索：${unresolved.join('、')}。这些线索不能引用为正文，保留为待核缺口。`] : []),
  ].join('\n')
}

function writeInitialWorkspaceSections(state) {
  const { scope, options, queries, candidateWorkingSetLimit } = state
  updateResearchSection(state, 'facts', [
    `用户原始问题：${options.request}`, `地域：${scope.jurisdictions.join('、') || '未明确'}`,
    `地方比较依据：${scope.localComparisonBasis || '未明确'}`, '未知事实继续保留为条件分支，不在检索阶段替用户作事实认定。',
  ].join('\n'))
  updateResearchSection(state, 'issues', scope.issues.map((issue) => [
    `- ${issue.issueId}｜${issue.question}`,
    issue.branch ? `  - 分支：${issue.branch.premise}；关系：${issue.branch.relationship}` : '',
    issue.applicabilityFacts.length ? `  - 待明事实：${issue.applicabilityFacts.join('、')}` : '',
  ].filter(Boolean).join('\n')).join('\n'))
  updateResearchSection(state, 'plan', [
    `已执行去重法规检索式 ${queries.size} 条。`,
    `全部原始结果已经留存；程序先按查询命中数、真实排名和匹配分选取前 ${candidateWorkingSetLimit} 部作为模型工作集，阈值待真实样本校准。`,
    '候选过多时的二次检索只在已留存候选池内执行，不重新查询全库；只有工作集中的 read 候选进入正文读取。',
    '正文核验后再成稿；法规版本、条号、效力和连续逐字引文仍由程序校验。',
  ].join('\n'))
  updateResearchSection(state, 'findings', renderCandidateWorkspace(state, '首轮 MCP 搜索候选台账（全部待审）'))
  updateResearchSection(state, 'gaps', '候选尚未完成 read/defer 收敛；尚未读取的标题和摘要不能作为法律结论或引文。判例检索能力如未连接，最终报告必须明确披露。')
}

export function writeFinalWorkspaceSections(state) {
  updateResearchSection(state, 'findings', [
    renderCandidateWorkspace(state, '候选法源最终处置台账'), '', '# 已读取正文索引',
    ...[...new Map(state.evidence.map((i) => [i.id, i])).values()].map((i) => `- ${i.id}｜《${i.title}》｜文号：${i.documentNumber || '未提供'}｜效力：${i.status || 'unknown'}｜已读条号：${i.articleNos.slice(0, 40).join('、') || '未分条正文'}｜官方来源：${i.sourceUrl || '未提供'}`),
  ].join('\n\n'))
  const rows = candidateIdentityRows(state)
  updateResearchSection(state, 'gaps', [
    ...rows.filter((r) => state.candidateDispositions.get(r.id)?.decision === 'defer').map((r) => `- 暂缓《${r.title}》（${r.id}）：${state.candidateDispositions.get(r.id)?.reason}`),
    ...state.candidatePoolSearchGaps.map((s) => `- 候选池内二次检索未命中（${s.issueId}）：${s.query}；${s.reason}`),
    ...rows.filter((r) => !state.candidateWorksetIds.has(r.id)).slice(0, 80).map((r) => `- 原始候选池保留、未进入本轮模型工作集：《${r.title}》（${r.id}）。`),
    ...(state.evidence.length ? [] : ['- 尚未取得任何可引用正文，不能形成实质报告。']),
    ...(state.caseReadinessNote ? ['- ' + state.caseReadinessNote] : []),
  ].join('\n') || '当前候选和正文工作集已经收敛，待最终成稿与独立审计。')
  if (!state.evidence.length) throw new Error('法规研究候选台账未选出任何可核验正文，未交付')
}

async function auditCandidateChunk(state, item, { label, round, maxRounds, chunkIndex, chunkCount }) {
  const issueMatrix = state.scope.issues.map((i) => ({ ...i, status: 'gap', reason: '候选法源尚待研究台账筛选和逐条正文核验。', rules: [] }))
  const compact = compactCandidateAuditInventory(item.chunk)
  const basePrompt = `[Research 研究 Markdown：候选收敛]\n这是研究记录 ${state.record.id} 的候选台账第 ${chunkIndex + 1}/${chunkCount} 页、收敛轮次 ${round + 1}/${maxRounds}。本页是从已持久化的完整 MCP 结果池中评分选出的工作集，不是法规正文。请结合全部争点，为每个 LAW_ID 决定 read 或 defer；read 必须给出真实命中条号或法规内短查询及关联争点，defer 必须给出可复核的主体、地域、时点或调整对象理由。不得因为其他候选可能更好就省略本页任何一行。searches 只用于在已有候选池内二次检索，不会再次查询全库。\n\n<research-markdown-candidate-page>\n${item.chunk}\n</research-markdown-candidate-page>\n\n${continuousCandidateAuditPrompt(state.options.request, issueMatrix, compact.inventory, item.ids, compact.queryDictionary)}`
  let checked = null, previous = ''
  for (let attempt = 0; attempt < 2 && !checked; attempt++) {
    const answer = await invokeStage(
      state,
      basePrompt + (attempt ? `\n\n上一输出未完整逐项覆盖候选或字段不合规。保持同一候选清单，只修复 JSON：<previous-invalid-output>${previous}</previous-invalid-output>` : '') + '\n\n直接在正文输出完整 JSON，不使用 Markdown 代码块，不调用工具。',
      state.noTools, undefined,
      { agent: 'research-statute-reviewer', sessionId: boundedStageSession(state, `workspace-${label}-${round + 1}-${chunkIndex + 1}-${attempt + 1}`), ...boundedFirstContentControl(state, `研究台账候选收敛 ${chunkIndex + 1}/${chunkCount}`), recoverJsonTextOnUnknownFinish: true },
    )
    previous = answer
    checked = applyContinuousCandidateAudit(answer, issueMatrix, item.ids)
  }
  if (!checked) throw new Error(`法规研究候选台账第 ${chunkIndex + 1}/${chunkCount} 页未形成完整 read/defer 决定，未交付`)
  const rawCandidates = checked.raw && typeof checked.raw === 'object' && !Array.isArray(checked.raw) ? checked.raw.candidates : null
  if (!rawCandidates || typeof rawCandidates !== 'object' || Array.isArray(rawCandidates)) {
    throw new Error('法规研究候选台账缺少可持久化的逐项决定，未交付')
  }
  for (const id of item.ids) {
    const row = rawCandidates[id]
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`法规研究候选 ${id} 决定缺失，未交付`)
    const decision = String(row.decision ?? '')
    if (decision !== 'read' && decision !== 'defer') throw new Error(`法规研究候选 ${id} 决定无效，未交付`)
    state.candidateDispositions.set(id, {
      decision, reason: String(row.reason ?? ''),
      articleNos: Array.isArray(row.article_nos) ? row.article_nos.map(String) : [],
      queries: Array.isArray(row.queries) ? row.queries.map(String) : [],
      issueIds: Array.isArray(row.issueIds) ? row.issueIds.map(String) : [],
    })
  }
  return checked
}

export async function convergeResearchWorkspace(state, label, maxRounds = 4, seedIds) {
  const allReads = []
  const seedSet = seedIds ? new Set(seedIds.filter(Boolean)) : null
  let activeIds = selectLegalCandidateWorksetIds(
    state.candidates.filter((c) => !state.candidateDispositions.has(c.id) && (!seedSet || seedSet.has(c.id))),
    state.candidateWorkingSetLimit, [...state.queries], state.scope.branches.map((b) => b.queries),
  )
  for (let round = 0; round < maxRounds; round++) {
    const pendingIds = activeIds.filter((id) => !state.candidateDispositions.has(id))
    if (!pendingIds.length) break
    pendingIds.forEach((id) => state.candidateWorksetIds.add(id))
    const pendingSet = new Set(pendingIds)
    const inventory = buildLegalSearchCandidateInventory(state.candidates.filter((c) => pendingSet.has(c.id)), pendingIds.length, [...state.queries])
    const chunks = splitLegalCandidateInventory(inventory, 24e3, 28)
      .map((chunk) => ({ chunk, ids: [...new Set(legalEvidenceTargetsFromCandidateChunk(chunk).flatMap((i) => (i.lawId ? [i.lawId] : [])))] }))
      .filter((i) => i.ids.length)
    const roundSearches = new Map()
    for (const [chunkIndex, item] of chunks.entries()) {
      const checked = await auditCandidateChunk(state, item, { label, round, maxRounds, chunkIndex, chunkCount: chunks.length })
      allReads.push(...checked.reads)
      checked.searches.forEach((s) => roundSearches.set(normalizeQueryKey(s.query), s))
    }
    updateResearchSection(state, 'findings', renderCandidateWorkspace(state, `候选法源研究台账（${label}，第 ${round + 1} 轮）`))
    const refinementSearches = [...roundSearches.values()]
    if (!refinementSearches.length) break
    if (round + 1 >= maxRounds) { state.candidatePoolSearchGaps.push(...refinementSearches); break }
    activeIds = searchExistingLegalCandidateIds(state.candidates, refinementSearches.map((s) => s.query), new Set(state.candidateDispositions.keys()), state.candidateLocalRefinementLimit)
    state.options.log?.(`candidate pool refinement label=${label} round=${round + 1} matches=${activeIds.length} queries=${refinementSearches.length}`)
    if (!activeIds.length) { state.candidatePoolSearchGaps.push(...refinementSearches); break }
  }
  const stillPending = [...state.candidateWorksetIds].filter((id) => !state.candidateDispositions.has(id))
  if (stillPending.length) throw new Error(`法规研究候选台账达到收敛轮次后仍有 ${stillPending.length} 个候选未决定，未交付`)
  const selectedReads = allReads.filter((r) => state.candidateDispositions.get(r.law_id)?.decision === 'read')
  if (selectedReads.length) {
    await executeMandatoryReads(state, `workspace-${label}`, selectedReads.map((r) => ({ law_id: r.law_id, article_nos: r.article_nos, queries: r.queries, limit: 5, include_all_if_short: true })))
  }
  state.options.log?.(`research workspace converged label=${label} pool=${candidateIdentityRows(state).length} workset=${state.candidateWorksetIds.size} decided=${state.candidateDispositions.size} reads=${selectedReads.length} evidence=${state.evidence.length}`)
}

export function currentEvidenceCatalogue(state) {
  return [...state.evidence.reduce((grouped, item) => {
    const prev = grouped.get(item.id)
    const hasPriority = Boolean(item.requestedArticleNos?.length || item.priorityArticleNos?.length || item.temporalArticleNos?.length)
    const indexed = [...new Set([
      ...(item.requestedArticleNos ?? []), ...(item.priorityArticleNos ?? []),
      ...(item.temporalArticleNos ?? []), ...(hasPriority ? [] : item.articleNos.slice(0, 20)),
    ])].slice(0, 40)
    grouped.set(item.id, {
      id: item.id, title: prev?.title || item.title, documentNumber: prev?.documentNumber || item.documentNumber,
      status: prev?.status && prev.status !== 'unknown' ? prev.status : item.status,
      priorityArticleNos: [...new Set([...(prev?.priorityArticleNos ?? []), ...indexed])].slice(0, 40),
      articleCount: Math.max(prev?.articleCount ?? 0, item.articleNos.length),
    })
    return grouped
  }, new Map()).values()]
}
