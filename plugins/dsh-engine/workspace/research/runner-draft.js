import {
  applyBoundedResearchQuoteRepairs, applyContinuousSemanticAudit, collectResearchRiskClaims,
  continuousSemanticAuditContext, continuousSemanticAuditPrompt, continuousSemanticOutputSchema,
  expandResearchQuotesToContinuousSource, hasResearchMatrixShape, normalizeContinuousDraftTransport,
  parseResearchSections, removeUnboundResearchSectionRules, researchJson,
  researchQuoteRepairContext, researchSynthesisScope, targetedResearchQuoteRepairEvidence,
  validateResearchMatrix,
} from './upstream/legalResearchGraph.mjs'
import { normalizeQueryKey } from './core-utils.js'
import { buildContinuousAuditRepairDelta } from './runner-candidates.js'
import {
  boundedStageSession, rotateSession, boundedFirstContentControl,
  invokeStage, executeMandatorySearches, executeMandatoryReads,
} from './runner-invoke.js'
import { convergeResearchWorkspace, currentEvidenceCatalogue } from './runner-scope.js'

function buildInitialDraftPrompt(state) {
  return `原始要求：${state.options.request}\n\n本次研究记录 ID：${state.record.id}。使用 read_research_record 和 update_research_record 持续维护这份文档；原始问题和真实法规工具结果由程序保存。所有检索、取证、缺口追查和成稿都属于同一逻辑研究任务。程序会在完整阶段之间切换底层模型会话并注入该阶段完整状态，以避免旧报告和旧审计无限占用上下文；不得因此重复已留存的搜索或正文读取，也不得用压缩摘要取代所需原文。\n\n先保存事实、争点和计划，完成必要取证后更新发现与缺口。只读取当前记录；工具返回被外置或截断时，从记录的真实事件索引恢复所需全文，分页要检查 next_offset。未读候选保留待核状态，不能默认为不适用。\n\n最终一次性输出完整 JSON，同时包含全部 issues 与 sections。issues 每项包括 issueId（I1、I2…）、question、applicabilityFacts、status、reason 和 rules；status 只能逐字使用 covered、gap、not_applicable 之一。规则包含真实 lawId、articleNo、连续原文 quote、proposition、relationship；relationship 只能逐字使用 direct、conditional、alternative、excluded 之一，不能用说明性文字代替枚举。无分条正文 articleNo 使用“未分条正文”，不能杜撰条号。sections 每项包含 issueId、analysis 和 rules，每条规则包括 ruleId（程序将该争点通过来源校验的规则按顺序编号为 I1R1、I1R2…）及针对原始问题的完整 analysis。逐个争点作答并逐条解释实际引用规则，不能只列法条或用附录堆数量。每个争点及每条规则恰好出现一次。效力、来源、版本以实际工具结果为准。\n\n程序已经按律师研究顺序建立一份持续更新的 Markdown 研究台账：先执行完整范围关键词检索并保留全部真实结果，再在该结果池内评分排名、形成有界模型工作集；候选过大时的二次检索只在已有结果中执行，不重新查询全库。独立 Agent 只对工作集 LAW_ID 作 read/defer 决定并记录理由，仅对 read 工作集读取正文。候选池中未进入工作集的项目仍完整留档，不等于已证明不适用；defer 也不表示法源不存在。不得恢复旧的“所有正文包分别回答全部争点”方式。研究记录中的历史版本、候选处置和工具事件共同构成可追溯研究过程。verified-scope 完整保留每个事实分支、法律关系、争点 ID、问题和适用事实；其中的 executedQueryCount 是已逐条执行的查询总数。下方目录逐项列出本轮已真实读取并保存的法源身份、版本效力、重点条号索引及实际条文总数，不是待搜索建议。目录仅用于选择法源及条号；发布机关、法源类别、官方来源地址和完整正文必须按 law_ids 从研究记录恢复，不得凭目录、标题或模型记忆补写。首次及后续 read_research_record 调用都必须传 law_ids（每次最多32个、max_chars=40000）；next_offset 非空时继续分页。禁止先调用不带 law_ids 的 read_research_record 遍历已经内联的索引，也不得为目录中已有的 LAW_ID 重复调用法规读取工具。只有正文或台账明确暴露会改变结论的新缺口时才进入单独的证据缺口补证阶段，并用 update_research_record 更新发现和缺口后成稿。\n<verified-scope>${JSON.stringify(researchSynthesisScope(state.scope))}</verified-scope>\n<read-evidence-catalogue>${JSON.stringify(currentEvidenceCatalogue(state))}</read-evidence-catalogue>`
}

async function invokeCompleteDraft(state, draftPrompt, label) {
  rotateSession(state, `complete-draft:${label}`)
  state.options.log?.(`continuous draft raw-json transport ${label}`)
  const issueIds = state.scope.issues.map((i) => i.issueId)
  const transportShape = {
    issueColumns: ['issueId', 'question', 'applicabilityFacts', 'status', 'reason', 'rules'],
    issueRuleColumns: ['lawId', 'articleNo', 'quote', 'proposition', 'relationship'],
    issueRows: [['<ISSUE_ID_FROM_CHECKLIST>', '完整问题', ['待查事实'], 'covered|gap|not_applicable', '具体理由', [['LAW_ID', '条号', '连续官方原文', '完整法律命题', 'direct|conditional|alternative|excluded']]]],
    sectionColumns: ['issueId', 'analysis', 'rules'],
    sectionRuleColumns: ['ruleId', 'analysis'],
    sectionRows: [['<ISSUE_ID_FROM_CHECKLIST>', '完整综合结论', [['I1R1', '该规则在本争点中的完整分析']]]],
  }
  return invokeStage(state, `${draftPrompt}\n\n[最终报告传输要求]\n不要调用 StructuredOutput 或输出解释性前言。完成全部检索、正文读取和研究记录更新后，直接从字符 { 开始、以字符 } 结束，一次性输出一个完整 JSON 对象；不要使用 Markdown 代码块。为避免几十个争点和数百条规则重复输出字段名，顶层必须且只能包含 issueColumns、issueRuleColumns、issueRows、sectionColumns、sectionRuleColumns、sectionRows，并严格使用下方固定列定义；不得再输出 issues、sections 或法规元数据副本。issueRows 与 sectionRows 必须按 issue-id-checklist 原顺序各完整覆盖一次全部 ${state.scope.issues.length} 个争点，第一列显式写对应 issueId。每个 issueRows 行依次为 issueId、question、applicabilityFacts、status、reason、rules；status 只能逐字使用 covered、gap、not_applicable 之一。每个嵌套规则行依次为 lawId、articleNo、quote、proposition、relationship；relationship 只能逐字使用 direct、conditional、alternative、excluded 之一。quote 内只能放同一条文中逐字连续的官方原文：不得跳过中间句再拼接，不得把“效力待核验”、适用评价或其他说明塞进引文；这些说明只能写入 proposition 或 sectionRows.analysis。每个 sectionRows 行依次为 issueId、analysis、rules；analysis 是该争点面向用户的完整综合结论，必须为至少 12 个字符的非空字符串，不能省略。嵌套规则分析行依次为 ruleId、analysis，analysis 同样至少 12 个字符；ruleId 必须逐一对应程序按同一争点 issueRows 规则顺序生成的 I1R1、I1R2… 编号，不得另写没有对应来源规则的额外规则。不得分批、删减、摘要替代或在 JSON 前后追加文字；程序会先逐字核验列定义、争点 ID、顺序、行数、列数及规则编号，再恢复原 issues/sections 结构执行既有完整争点数、连续原文、真实来源、规则对应、分节综合结论和分节唯一性门禁，任何残缺或错引均不会交付。\n<issue-id-checklist>${JSON.stringify(issueIds)}</issue-id-checklist>\n<fixed-row-shape>${JSON.stringify(transportShape)}</fixed-row-shape>`, state.tools)
}

function validateDraft(state, value) {
  const normalizedTransport = normalizeContinuousDraftTransport(value, state.scope.issues.map((i) => i.issueId))
  const expanded = expandResearchQuotesToContinuousSource(normalizedTransport ?? '', state.evidence)
  let validatedValue = expanded.text
  if (expanded.repaired) state.options.log?.(`continuous draft expanded non-contiguous quotes=${expanded.repaired}`)
  let parsed = researchJson(validatedValue)
  const rows = Array.isArray(parsed.issues) ? parsed.issues : []
  const issues = rows.flatMap((row) => (typeof row.issueId === 'string' && typeof row.question === 'string' && row.question.trim() && Array.isArray(row.applicabilityFacts) && row.applicabilityFacts.every((v) => typeof v === 'string') ? [{ issueId: row.issueId, question: row.question, applicabilityFacts: row.applicabilityFacts }] : []))
  const rejected = []
  const validShape = issues.length > 0 && issues.length === rows.length && new Set(issues.map((i) => i.issueId)).size === issues.length && hasResearchMatrixShape(validatedValue, issues)
  const nextMatrix = validShape ? validateResearchMatrix(validatedValue, issues, state.evidence, rejected) : []
  const pruned = validShape ? removeUnboundResearchSectionRules(validatedValue, nextMatrix, rejected.flatMap((r) => (r.repairId ? [r.repairId] : []))) : { text: validatedValue, removed: 0 }
  if (pruned.removed) {
    validatedValue = pruned.text
    parsed = researchJson(validatedValue)
    state.options.log?.(`continuous draft removed unbound section rules=${pruned.removed}`)
  }
  const nextSections = parseResearchSections(validatedValue, nextMatrix)
  const rawSections = Array.isArray(parsed.sections) ? parsed.sections.filter((v) => v && typeof v === 'object' && !Array.isArray(v)) : []
  const missingSec = rawSections.filter((s) => typeof s.analysis !== 'string' || s.analysis.trim().length < 12).flatMap((s) => (typeof s.issueId === 'string' ? [s.issueId] : []))
  const missingRule = rawSections.flatMap((s) => (Array.isArray(s.rules) ? s.rules.flatMap((r) => (r && typeof r === 'object' && !Array.isArray(r) && (typeof r.analysis !== 'string' || r.analysis.trim().length < 12) ? [`${String(s.issueId ?? '?')}/${String(r.ruleId ?? '?')}`] : [])) : []))
  const sectionDiagnostic = [
    rawSections.length !== issues.length ? `sections数量=${rawSections.length}，应为${issues.length}` : '',
    missingSec.length ? `缺少或过短的sections[].analysis=${missingSec.length}项（${missingSec.slice(0, 8).join('、')}${missingSec.length > 8 ? '等' : ''}）` : '',
    missingRule.length ? `缺少或过短的sections[].rules[].analysis=${missingRule.length}项（${missingRule.slice(0, 8).join('、')}${missingRule.length > 8 ? '等' : ''}）` : '',
  ].filter(Boolean).join('；') || '分节字段存在重复、未知规则ID或未完整覆盖规则'
  const rawRuleCount = rows.reduce((sum, r) => sum + (Array.isArray(r.rules) ? r.rules.length : 0), 0)
  const valid = validShape && !rejected.length && nextMatrix.reduce((s, i) => s + i.rules.length, 0) === rawRuleCount && nextSections.length === nextMatrix.length && state.queries.size > 0 && state.evidence.length > 0 && state.records.readResearchRecord(state.record.id).revision > 0
  return { valid, validShape, issues, rejected, matrix: nextMatrix, sections: nextSections, sectionDiagnostic, value: validatedValue }
}

function inlineQuoteRepairEvidence(state, rejected) {
  if (!rejected.length) return ''
  const packet = JSON.stringify(targetedResearchQuoteRepairEvidence(state.evidence, rejected))
  return packet.length <= 12e4 ? `\n<quote-repair-evidence>${packet}</quote-repair-evidence>\n上方仅含被拒规则声明的法源、条文及可唯一定位的精确原文；直接据此修复，不要为这些规则重复调用法规读取工具。` : ''
}

async function tryBoundedQuoteRepair(state, checked, label) {
  if (!checked.validShape || !checked.rejected.length || checked.rejected.some((r) => !r.repairId)) return null
  const repairEvidence = JSON.stringify(targetedResearchQuoteRepairEvidence(state.evidence, checked.rejected))
  if (repairEvidence.length > 12e4) return null
  const context = JSON.stringify(researchQuoteRepairContext(checked.value, checked.rejected))
  const expectedIds = checked.rejected.map((r) => r.repairId)
  const affectedIds = [...new Set(checked.rejected.map((r) => r.issueId))]
  const preservedCount = checked.matrix.reduce((sum, i) => sum + i.rules.length, 0)
  const basePrompt = `[Research 完整草稿的局部引文修复]\n完整草稿已有 ${preservedCount} 条规则通过连续官方原文校验；程序将保持这些规则及所有未受影响争点逐字不变。本轮不得重写完整报告、不得调用工具，只能一对一修复下列 ${expectedIds.length} 个固定规则位置。每个 repairId 必须恰好返回一次，不得删除、合并、改号或增加规则；quote 必须逐字复制同一真实法源同一条文中的连续原文，不得拼接、省略或改写。若旧 LAW_ID/条号错误，依据给出的官方原文显式改成真实 lawId/articleNo。proposition、relationship 与规则 analysis 必须忠实表达修复后的完整条件、例外、主体、地域和时点。每个受影响争点还必须返回一次更新后的综合 analysis，结合已接受规则与修复规则回答原问题。程序只会把这些固定位置合并回原稿，并再次执行与完整成稿相同的来源、数量、编号和分节门禁；任何少项、错引或结构变化都会拒绝。\n\n直接输出一个 JSON 对象，不使用 Markdown。顶层只能包含 repairs、sections。repairs 每项只能包含 repairId、lawId、articleNo、quote、proposition、relationship、analysis；sections 每项只能包含 issueId、analysis。必须完整覆盖 repairId=${JSON.stringify(expectedIds)}，sections 必须完整覆盖 issueId=${JSON.stringify(affectedIds)}。\n<repair-context>${context}</repair-context>\n<quote-repair-evidence>${repairEvidence}</quote-repair-evidence>`
  const repairRaw = await invokeStage(state, basePrompt, state.noTools, undefined, {
    agent: 'research-statute-writer', sessionId: boundedStageSession(state, `quote-repair-${label}-1`),
    ...boundedFirstContentControl(state, '引文修复'),
  })
  const merged = applyBoundedResearchQuoteRepairs(checked.value, repairRaw, state.evidence)
  if (!merged) return null
  const validated = validateDraft(state, merged.text)
  if (!validated.valid) return null
  state.options.log?.(`continuous bounded quote repair label=${label} repaired=${merged.repaired} preserved=${preservedCount}`)
  return validated
}

export async function runInitialDraft(state) {
  const initialDraftPrompt = buildInitialDraftPrompt(state)
  let prompt = initialDraftPrompt
  let draftValid = false
  for (let attempt = 0; attempt < 3 && !draftValid; attempt++) {
    state.raw = await invokeCompleteDraft(state, prompt, `initial attempt=${attempt + 1}`)
    let checked = validateDraft(state, state.raw)
    if (!checked.valid) checked = await tryBoundedQuoteRepair(state, checked, `initial-${attempt + 1}`) ?? checked
    if (checked.valid) {
      state.raw = checked.value
      state.matrix = checked.matrix
      state.sections = checked.sections
      draftValid = true
      break
    }
    prompt = `${initialDraftPrompt}\n\n[上一完整草稿的校验反馈]\n上一完整输出未通过来源或完整性校验：争点结构有效=${checked.validShape}；实读证据数=${state.evidence.length}；最终分节=${checked.sections.length}/${checked.issues.length}；分节字段诊断=${checked.sectionDiagnostic}；拒绝规则=${JSON.stringify(checked.rejected)}。${inlineQuoteRepairEvidence(state, checked.rejected)}请读取研究记录 ${state.record.id}，保留已有研究成果；上方已经给出的被拒规则精确原文不得再重复补读，只有其他实质证据缺口才使用工具。重新一次性输出包含全部 issues 与 sections 的完整 JSON。每个 sections 项必须逐字包含 issueId、analysis、rules，其中 analysis 是至少 12 个字符的争点综合结论，不能只输出 rules。原文必须逐字连续，规则编号与争点对应；不能删除实质问题逃避校验。`
  }
  if (!draftValid) throw new Error('法规报告未通过原文来源或分节完整性校验；研究记录已保留，可继续核验')
}

function withoutNarrativeReasons(value) {
  if (Array.isArray(value)) return value.map(withoutNarrativeReasons)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'reason').sort(([l], [r]) => l.localeCompare(r)).map(([k, v]) => [k, withoutNarrativeReasons(v)]))
}

function evidenceProgress(state) {
  return JSON.stringify({
    queries: [...state.queries].sort(),
    articles: [...new Set(state.evidence.flatMap((i) => (i.articles?.length ? i.articles.map((a) => `${i.id}|${a.articleNo}|${a.content.length}|${a.content.slice(0, 80)}`) : [`${i.id}|${i.title}|${i.hasFullText}`])))].sort(),
  })
}

async function invokeCompleteAudit(state, basePrompt, schema, validate, label, rawTransport = false) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const auditPrompt = basePrompt + (attempt ? '\n\n上次 JSON 未严格使用指定字段或未完整且唯一覆盖本批清单，已被程序拒绝。重新输出本批完整对象；不要复制任何其他字段名，不得删项逃避审计。' : '')
    rotateSession(state, `complete-audit:${label}:attempt=${attempt + 1}`)
    const auditSessionId = state.activeSessionId
    let auditRaw = ''
    try {
      auditRaw = rawTransport
        ? await invokeStage(state, `${auditPrompt}\n\n直接在正文输出上述完整 JSON 对象，不使用 Markdown 代码块。`, state.noTools, undefined, { sessionId: auditSessionId, ...boundedFirstContentControl(state, '语义审计') })
        : await invokeStage(state, auditPrompt, state.noTools, schema, { sessionId: auditSessionId, ...boundedFirstContentControl(state, '语义审计') })
    } catch (error) {
      if (!(error instanceof Error) || !/模型未返回结构化结果/u.test(error.message)) throw error
      state.options.log?.(`continuous audit structured transport fallback ${label} attempt=${attempt + 1}`)
      auditRaw = await invokeStage(state, `${auditPrompt}\n\n结构化传输未返回可读取的结果。本次不要调用任何工具、不要使用 Markdown 代码块，直接在正文输出同一份完整 JSON 对象；字段、逐项覆盖和审计标准全部不变。`, state.noTools, undefined, { sessionId: auditSessionId, ...boundedFirstContentControl(state, '语义审计传输回退') })
    }
    const checked = validate(auditRaw)
    if (checked) return checked
  }
  throw new Error(`法规报告强制语义审计未完整覆盖或字段不合规：${label}，未交付`)
}

async function repairAuditDraft(state, auditRound, repairPrompt) {
  let nextPrompt = repairPrompt
  for (let attempt = 0; attempt < 2; attempt++) {
    state.raw = await invokeCompleteDraft(state, nextPrompt, `audit-repair round=${auditRound} attempt=${attempt + 1}`)
    let checked = validateDraft(state, state.raw)
    if (!checked.valid) checked = await tryBoundedQuoteRepair(state, checked, `audit-${auditRound}-${attempt + 1}`) ?? checked
    if (checked.valid) {
      state.raw = checked.value
      state.matrix = checked.matrix
      state.sections = checked.sections
      return
    }
    nextPrompt = `${repairPrompt}\n\n[上一审计修订稿的校验反馈]\n上一修订稿未通过来源或完整性校验：争点结构有效=${checked.validShape}；实读证据数=${state.evidence.length}；最终分节=${checked.sections.length}/${checked.issues.length}；分节字段诊断=${checked.sectionDiagnostic}；拒绝规则=${JSON.stringify(checked.rejected)}。${inlineQuoteRepairEvidence(state, checked.rejected)}研究记录已保留刚才完成的补搜、补读和法律更正；上方已经给出的被拒规则精确原文不得再重复补读，只有其他实质证据缺口才读取记录。重新一次性输出完整最终 JSON。每个 sections 项必须包含非空的 issueId、analysis、rules，不得回退到审计前文本。`
  }
  throw new Error('法规报告语义审计修订未通过来源或分节完整性校验，未交付')
}

export async function runSemanticAuditLoop(state) {
  let auditRound = 0
  const repeatedUnresolvedWork = new Map()
  for (;;) {
    auditRound += 1
    const riskClaims = collectResearchRiskClaims(state.sections)
    const semanticAudit = await invokeCompleteAudit(
      state,
      continuousSemanticAuditPrompt(state.options.request, state.matrix, state.sections, state.evidence, riskClaims),
      continuousSemanticOutputSchema(state.matrix, riskClaims),
      (v) => applyContinuousSemanticAudit(v, state.matrix, riskClaims),
      `round=${auditRound} semantic=all:${state.matrix.length}`,
      true,
    )
    const mergedReads = new Map()
    for (const r of semanticAudit.reads) {
      const key = JSON.stringify([r.law_id, [...r.article_nos].sort(), [...r.queries].sort()])
      const prev = mergedReads.get(key)
      mergedReads.set(key, { ...r, issueIds: [...new Set([...(prev?.issueIds ?? []), ...(r.issueIds ?? [])])] })
    }
    const mergedSearches = new Map(semanticAudit.searches.map((s) => [JSON.stringify([s.issueId, s.query]), s]))
    const audit = { clean: semanticAudit.clean, reads: [...mergedReads.values()], searches: [...mergedSearches.values()], raw: { semanticBatches: [semanticAudit.raw], candidateBatches: [] } }
    state.options.log?.(`continuous semantic audit round=${auditRound} clean=${audit.clean} risks=${riskClaims.length}`)
    if (audit.clean) break
    const unresolvedKey = JSON.stringify({
      reads: audit.reads.map((r) => ({ law_id: r.law_id, article_nos: [...r.article_nos].sort(), queries: [...r.queries].map(normalizeQueryKey).sort(), issueIds: [...(r.issueIds ?? [])].sort() })).sort((l, r) => JSON.stringify(l).localeCompare(JSON.stringify(r))),
      searches: audit.searches.map((s) => ({ issueId: s.issueId, query: normalizeQueryKey(s.query) })).sort((l, r) => JSON.stringify(l).localeCompare(JSON.stringify(r))),
      dispositions: withoutNarrativeReasons(audit.raw),
    })
    const progress = evidenceProgress(state)
    const prev = repeatedUnresolvedWork.get(unresolvedKey)
    const repeated = prev?.evidenceProgress === progress ? prev.count + 1 : 1
    repeatedUnresolvedWork.set(unresolvedKey, { count: repeated, evidenceProgress: progress })
    if (repeated >= 3) throw new Error('法规报告连续三次审计重复同一未解决工作且没有新增检索或正文证据，已失败关闭，未交付')
    const repairAuditDelta = buildContinuousAuditRepairDelta([semanticAudit], [], state.matrix, riskClaims)
    const auditCandidateStart = state.candidates.length
    await executeMandatorySearches(state, 'audit', audit.searches.map((s) => s.query))
    const auditCandidateIds = [...new Set(state.candidates.slice(auditCandidateStart).map((c) => c.id).filter(Boolean))]
    await convergeResearchWorkspace(state, `audit-${auditRound}`, 3, auditCandidateIds)
    await executeMandatoryReads(state, `audit-directed-round-${auditRound}`, audit.reads.map((r) => ({ law_id: r.law_id, article_nos: r.article_nos, queries: r.queries, limit: 5, include_all_if_short: true })))
    const repairPrompt = `[Research 同一研究任务的审计修订阶段]\n本次研究记录 ID：${state.record.id}。强制语义审计发现当前报告尚不能交付。审计提出的补搜、新搜索结果中的确定性候选正文，以及审计明确要求的补读，均已由程序逐项执行并核验；不要跳过这些新证据，也不要重复已经留存的搜索或读取。修正规则命题、且/或逻辑、全部并列条件、例外、适用主体与地域时点，收窄或删除没有同范围原文支持的绝对结论。不能只加免责声明，不能删去争点或有依据的规则来逃避。下方 read-evidence-catalogue 是当前全部实读法源目录；需要恢复正文时优先用 read_research_record 的 law_ids 参数并设置 max_chars=40000 直接读取，不要遍历完整事件索引。使用 update_research_record 将审计结论、补证和更正写回研究记录。完成后重新一次性输出包含全部 issues 与 sections 的完整最终 JSON；规则引文仍须逐字连续绑定真实原文。下方 audit-delta 只保留需要修改的争点、规则、高风险结论和实际执行的补证；已支持规则与已明确延后的候选已通过审计，程序有意不重复传输。current-matrix-context 是当前完整矩阵的无损只读投影：每个分支前提和法律关系只保存一次，每个争点、规则 ID、LAW_ID、标题、条号、逐字引文、完整命题及关系均保留；法规文号、机关、类别、日期、效力和官方地址由已保存正文及 read-evidence-catalogue 恢复，不得凭记忆补写。\n<audit-delta>${JSON.stringify(repairAuditDelta)}</audit-delta>\n<read-evidence-catalogue>${JSON.stringify(currentEvidenceCatalogue(state))}</read-evidence-catalogue>\n<current-matrix-context>${JSON.stringify(continuousSemanticAuditContext(state.matrix))}</current-matrix-context>\n<current-sections>${JSON.stringify(state.sections)}</current-sections>\n原始要求：${state.options.request}`
    await repairAuditDraft(state, auditRound, repairPrompt)
  }
}
