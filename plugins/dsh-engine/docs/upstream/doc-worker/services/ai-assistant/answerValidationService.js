/**
 * 回答校验三件套（P06-W53 / A0986 适配）。
 *
 * 来源仓库：juscite-doc-worker-261205-v1.3.7（无许可文件 / NONE — 未授予复制权，见同目录 SOURCE.md，禁止改标为 MIT）
 * 原路径：out-tests/main/services/ai-assistant/answerValidationService.js（1–285）
 * 修复原三缺陷（对照施工单 A0986）：
 *   1. `checkCitationCoverage`：把全部未覆盖 required（包括 `missing`/`partial`/`uncovered`/`unverified`/空值）
 *      逐项列出为 error，不再漏掉 partial。
 *   2. 确定性校验抛出异常时返回 `overallStatus: 'degraded'` + `reviewRequired: true`，**绝不返回 valid/PASS**。
 *   3. `validateAnswerBundle` 接入 `parseCitationMarkers` + `verifyQuoteBack` 逐字回核：
 *      不存在的 citation ID、错引文、旧 revision 均不得判 supported 或 valid；错引文 `highlight: false`。
 */
import { parseCitationMarkers, verifyQuoteBack } from './citationBindingService.js'

const DEFAULT_SPECULATIVE_PATTERN = /确认无误|已查明|事实上|毫无疑问|肯定是|大约|可能是|据推测|估计/g
const DATE_PATTERN = /\b\d{4}[年/-]\d{1,2}(?:[月/-]\d{1,2}日?)?\b|\b\d{1,2}月\d{1,2}日\b/g
const NUMBER_CONCLUSION_PATTERN = /\d+(?:\.\d+)?\s*(?:元|万元|笔|次|%|％)/g

const PASS_REPORT = {
  overallStatus: 'valid',
  degraded: false,
  issues: [],
  reviewRequired: false,
  reviewReasons: [],
}

function defaultRuleSet(taskType) {
  return {
    taskType,
    assertionPatterns: [DEFAULT_SPECULATIVE_PATTERN],
    requiresClaimCitation: false,
    requiresEvidenceSourceCitation: false,
    checksDatesWithoutCitation: false,
    checksFinancialSqlSource: false,
    sourceInsufficientOnly: false,
  }
}

function relaxedRuleSet(taskType) {
  return {
    taskType,
    assertionPatterns: [],
    requiresClaimCitation: false,
    requiresEvidenceSourceCitation: false,
    checksDatesWithoutCitation: false,
    checksFinancialSqlSource: false,
    sourceInsufficientOnly: true,
  }
}

export const VALIDATION_RULE_SETS = {
  case_summary: {
    taskType: 'case_summary',
    assertionPatterns: [/确认无误|已查明|事实上|毫无疑问|肯定是/g],
    requiresClaimCitation: true,
    requiresEvidenceSourceCitation: false,
    checksDatesWithoutCitation: false,
    checksFinancialSqlSource: false,
    sourceInsufficientOnly: false,
  },
  timeline: {
    taskType: 'timeline',
    assertionPatterns: [/大约|可能是|据推测|估计/g],
    requiresClaimCitation: false,
    requiresEvidenceSourceCitation: false,
    checksDatesWithoutCitation: true,
    checksFinancialSqlSource: false,
    sourceInsufficientOnly: false,
  },
  evidence_catalog: {
    taskType: 'evidence_catalog',
    assertionPatterns: [],
    requiresClaimCitation: false,
    requiresEvidenceSourceCitation: true,
    checksDatesWithoutCitation: false,
    checksFinancialSqlSource: false,
    sourceInsufficientOnly: false,
  },
  financial_query: {
    taskType: 'financial_query',
    assertionPatterns: [],
    requiresClaimCitation: false,
    requiresEvidenceSourceCitation: false,
    checksDatesWithoutCitation: false,
    checksFinancialSqlSource: true,
    sourceInsufficientOnly: false,
  },
  freeform_chat: relaxedRuleSet('freeform_chat'),
  case_context_overview: relaxedRuleSet('case_context_overview'),
  missing_materials: defaultRuleSet('missing_materials'),
  complaint_draft: defaultRuleSet('complaint_draft'),
  defense_draft: defaultRuleSet('defense_draft'),
  representation_outline: defaultRuleSet('representation_outline'),
  lawyer_letter: defaultRuleSet('lawyer_letter'),
  contract_review_opinion: defaultRuleSet('contract_review_opinion'),
  due_diligence_report: defaultRuleSet('due_diligence_report'),
  legal_risk_alert: defaultRuleSet('legal_risk_alert'),
  trial_outline: defaultRuleSet('trial_outline'),
  trial_wakeup: defaultRuleSet('trial_wakeup'),
  current_material_analysis: defaultRuleSet('current_material_analysis'),
  selected_text_analysis: defaultRuleSet('selected_text_analysis'),
  factual_issue_analysis: defaultRuleSet('factual_issue_analysis'),
  draft_revision: defaultRuleSet('draft_revision'),
}

export function detectSpeculativeLanguage(text) {
  return matchPatterns(String(text ?? ''), [DEFAULT_SPECULATIVE_PATTERN])
}

/**
 * 修复缺陷 1：所有未完全覆盖的 required 目标（missing/partial/uncovered/unverified/空）逐项报 error。
 */
export function checkCitationCoverage(_envelope, targets = []) {
  const issues = []
  const list = Array.isArray(targets) ? targets : []
  for (const target of list) {
    const status = String(target?.status ?? '').toLowerCase()
    const isCovered = status === 'covered' || status === 'supported' || status === 'verified'
    if (target?.required && !isCovered && status !== 'conflicting') {
      issues.push({
        claimText: target.name,
        issueType: status === 'partial' ? 'partial_coverage' : 'no_evidence',
        severity: 'error',
        targetStatus: status || 'missing',
        suggestion: `请补充「${target.name}」对应证据（当前状态：${status || 'missing'}），或将相关结论改写为材料不足。`,
      })
    }
    if (status === 'conflicting') {
      issues.push({
        claimText: target.name,
        issueType: 'conflicting_evidence',
        severity: 'error',
        targetStatus: 'conflicting',
        suggestion: `请人工核对「${target.name}」对应来源之间的矛盾后再使用结论。`,
      })
    }
  }
  return issues
}

export function validateByTaskType(envelope, context = {}) {
  const taskType = context.taskType || 'current_material_analysis'
  const ruleSet = VALIDATION_RULE_SETS[taskType] ?? defaultRuleSet(taskType)
  const issues = []
  if (hasSourceInsufficient(envelope)) {
    issues.push({
      claimText: '整体回答',
      issueType: 'no_evidence',
      severity: 'warning',
      suggestion: '当前材料不足，应保留边界说明并由律师复核后使用。',
    })
  }
  if (!ruleSet.sourceInsufficientOnly) {
    issues.push(...checkCitationCoverage(envelope, context.coverageTargets || []))
    issues.push(...checkSpeculativeLanguage(envelope, ruleSet))
    if (ruleSet.requiresClaimCitation) issues.push(...checkClaimCitations(envelope))
    if (ruleSet.requiresEvidenceSourceCitation) issues.push(...checkEvidenceCatalogSources(envelope))
    if (ruleSet.checksDatesWithoutCitation) issues.push(...checkDatesWithoutCitation(envelope))
    if (ruleSet.checksFinancialSqlSource) issues.push(...checkFinancialSqlSource(envelope, context))
  }
  return buildReport(dedupeIssues(issues))
}

function degradedReport(err) {
  const msg = err instanceof Error ? err.message : String(err)
  return {
    overallStatus: 'degraded',
    degraded: true,
    issues: [{
      claimText: '确定性校验引擎',
      issueType: 'validation_degraded',
      severity: 'error',
      suggestion: `校验过程异常（${msg}），已降级为 degraded，请人工复核后使用。`,
    }],
    reviewRequired: true,
    reviewReasons: ['校验引擎异常，结论已降级为 degraded 而非 PASS'],
  }
}

export const answerValidationService = {
  async validate(envelope, context = {}) {
    let deterministicReport
    try {
      if (context.forceError) throw new Error(String(context.forceError))
      deterministicReport = validateByTaskType(envelope, context)
    } catch (err) {
      // 修复缺陷 2：绝不返回 PASS_REPORT
      return degradedReport(err)
    }
    if (!context.llmValidator || !shouldRunLlmEnhancement(context)) {
      return deterministicReport
    }
    try {
      const llmIssues = await context.llmValidator({
        draftMarkdown: envelope.answerMarkdown,
        coverageSummary: (context.coverageTargets || []).map((target) => ({
          name: target.name,
          required: target.required,
          status: target.status,
        })),
      })
      return buildReport(dedupeIssues([...deterministicReport.issues, ...(Array.isArray(llmIssues) ? llmIssues : [])]))
    } catch {
      return {
        ...deterministicReport,
        degraded: true,
        reviewRequired: true,
        reviewReasons: Array.from(new Set([...deterministicReport.reviewReasons, 'LLM 增强校验异常，保留确定性结论'])),
      }
    }
  },
}

/**
 * P06-W53 完整三件套入口：coverage + task rules + speculative + citation marker/ID/revision/逐字回核。
 */
export async function validateAnswerBundle({
  answerMarkdown = '',
  citations = [],
  coverageTargets = [],
  sources = [],
  claims = [],
  limitations = [],
  taskType = 'current_material_analysis',
  docId = null,
  revision = null,
  forceError = null,
  signal,
  llmValidator = null,
} = {}) {
  signal?.throwIfAborted()
  const envelope = {
    answerMarkdown: String(answerMarkdown ?? ''),
    citations: Array.isArray(citations) ? citations : [],
    claims: Array.isArray(claims) ? claims : [],
    limitations: Array.isArray(limitations) ? limitations : [],
  }
  let baseReport
  try {
    if (forceError) throw new Error(String(forceError))
    baseReport = await answerValidationService.validate(envelope, {
      taskType,
      coverageTargets: Array.isArray(coverageTargets) ? coverageTargets : [],
      sourceCandidates: Array.isArray(sources) ? sources : [],
      llmValidator,
    })
  } catch (err) {
    baseReport = degradedReport(err)
  }

  signal?.throwIfAborted()
  const markers = parseCitationMarkers(envelope.answerMarkdown)
  const speculativeMatches = detectSpeculativeLanguage(envelope.answerMarkdown)
  const sourceById = new Map()
  for (const s of Array.isArray(sources) ? sources : []) {
    const sid = String(s?.sourceId ?? s?.id ?? '').trim()
    if (sid) sourceById.set(sid, s)
  }

  const citationChecks = []
  const extraIssues = []
  const uncoveredRequired = (Array.isArray(coverageTargets) ? coverageTargets : [])
    .filter((t) => t?.required && !['covered', 'supported', 'verified'].includes(String(t?.status ?? '').toLowerCase()))
    .map((t) => ({ name: t.name, status: String(t?.status || 'missing') }))

  for (const cit of envelope.citations) {
    const sid = String(cit?.sourceId ?? cit?.id ?? '').trim()
    const src = sid ? sourceById.get(sid) : null
    if (!src) {
      citationChecks.push({
        citationId: cit?.id ?? sid ?? null,
        sourceId: sid || null,
        supported: false,
        matched_excerpt: null,
        highlight: false,
        reason: 'source_not_found',
      })
      extraIssues.push({
        claimText: sid || '未知引用',
        issueType: 'no_evidence',
        severity: 'error',
        suggestion: `引用来源 ID「${sid || '(空)'}」不存在，禁止作为有效支撑。`,
      })
      continue
    }
    const wantRev = cit?.sourceRevision ?? cit?.revision ?? null
    const curRev = src?.revision ?? src?.sourceRevision ?? null
    if (wantRev !== null && curRev !== null && String(wantRev) !== String(curRev)) {
      citationChecks.push({
        citationId: cit?.id ?? sid,
        sourceId: sid,
        supported: false,
        matched_excerpt: null,
        highlight: false,
        reason: 'stale_revision',
        expectedRevision: String(wantRev),
        currentRevision: String(curRev),
      })
      extraIssues.push({
        claimText: sid,
        issueType: 'stale_revision',
        severity: 'error',
        suggestion: `引用绑定版本 r${wantRev} 与当前原文版本 r${curRev} 不一致，请重跑核验。`,
      })
      continue
    }
    const qv = verifyQuoteBack(cit?.quote ?? cit?.snippet ?? '', src?.text ?? src?.content ?? '')
    citationChecks.push({
      citationId: cit?.id ?? sid,
      sourceId: sid,
      supported: qv.supported,
      matched_excerpt: qv.matched_excerpt,
      highlight: qv.highlight,
      reason: qv.reason,
      ...(qv.supported ? { start: qv.start, end: qv.end } : {}),
    })
    if (!qv.supported) {
      extraIssues.push({
        claimText: String(cit?.quote ?? cit?.snippet ?? sid).slice(0, 80),
        issueType: 'unsupported_quote',
        severity: 'error',
        suggestion: `引文未能逐字回核命中来源「${sid}」（${qv.reason}），不高亮、不判 supported。`,
      })
    }
  }

  const mergedIssues = dedupeIssues([...(baseReport.issues || []), ...extraIssues])
  const finalStatus = baseReport.degraded && baseReport.overallStatus === 'degraded'
    ? 'degraded'
    : (mergedIssues.some((i) => i.severity === 'error')
      ? 'insufficient'
      : (mergedIssues.length > 0 ? 'needs_review' : 'valid'))

  return {
    ok: true,
    overallStatus: finalStatus,
    degraded: Boolean(baseReport.degraded),
    reviewRequired: finalStatus !== 'valid',
    reviewReasons: buildReviewReasons(mergedIssues, finalStatus === 'degraded'),
    issues: mergedIssues,
    uncoveredRequired,
    speculativeMatches,
    markers,
    citationChecks,
    docId: docId ?? null,
    revision: revision ?? null,
    validatedAt: new Date().toISOString(),
  }
}

function shouldRunLlmEnhancement(context) {
  return (context.coverageTargets || []).some((target) => target.required && target.status !== 'covered')
}

function hasSourceInsufficient(envelope) {
  return (envelope.limitations || []).some((limitation) => limitation.code === 'source_insufficient')
}

function checkSpeculativeLanguage(envelope, ruleSet) {
  return matchPatterns(envelope.answerMarkdown, ruleSet.assertionPatterns || []).map((fragment) => ({
    claimText: fragment,
    issueType: 'speculative_language',
    severity: 'warning',
    suggestion: `将「${fragment}」改为有条件、需核实的表述，避免无来源确定性结论。`,
  }))
}

function checkClaimCitations(envelope) {
  return (envelope.claims || [])
    .filter((claim) => !Array.isArray(claim.supportingCitationIds) || claim.supportingCitationIds.length === 0)
    .map((claim) => ({
      claimText: claim.text,
      issueType: 'no_evidence',
      severity: 'error',
      suggestion: '案情摘要中的事实结论应绑定至少一个 citation；无法绑定时应降级为待核实。',
    }))
}

function checkEvidenceCatalogSources(envelope) {
  if ((envelope.citations || []).length > 0) return []
  return [{
    claimText: '证据目录',
    issueType: 'no_evidence',
    severity: 'warning',
    suggestion: '证据目录中的每项证据描述应标注来源文件 citation。',
  }]
}

function checkDatesWithoutCitation(envelope) {
  if ((envelope.citations || []).length > 0) return []
  return matchPattern(envelope.answerMarkdown, DATE_PATTERN).map((dateText) => ({
    claimText: dateText,
    issueType: 'no_evidence',
    severity: 'warning',
    suggestion: `时间线日期「${dateText}」缺少来源引用，请补充 citation 或标记为待核实。`,
  }))
}

function checkFinancialSqlSource(envelope, context) {
  const hasNumericConclusion = NUMBER_CONCLUSION_PATTERN.test(envelope.answerMarkdown)
  NUMBER_CONCLUSION_PATTERN.lastIndex = 0
  if (!hasNumericConclusion) return []
  const hasSqlSource = (context.sourceCandidates || []).some((source) =>
    String(source.sourceId || '').startsWith('financial:') || String(source.title || '').includes('财务数据'))
  if (hasSqlSource) return []
  return [{
    claimText: '财务数字结论',
    issueType: 'no_evidence',
    severity: 'error',
    suggestion: '数字结论必须绑定财务 SQL 查询来源；否则应删除或改为无法确认。',
  }]
}

function matchPatterns(text, patterns) {
  const matches = []
  for (const pattern of patterns) matches.push(...matchPattern(text, pattern))
  return Array.from(new Set(matches))
}

function matchPattern(text, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const globalPattern = new RegExp(pattern.source, flags)
  const matches = []
  for (const match of String(text || '').matchAll(globalPattern)) {
    if (match[0]) matches.push(match[0])
  }
  return matches
}

function buildReport(issues) {
  if (issues.length === 0) return { ...PASS_REPORT, issues: [], reviewReasons: [] }
  const hasError = issues.some((issue) => issue.severity === 'error')
  return {
    overallStatus: hasError ? 'insufficient' : 'needs_review',
    degraded: false,
    issues,
    reviewRequired: true,
    reviewReasons: buildReviewReasons(issues, false),
  }
}

function buildReviewReasons(issues, isDegraded) {
  const reasons = new Set()
  if (isDegraded) reasons.add('校验引擎异常，结论已降级为 degraded 而非 PASS')
  for (const issue of issues) {
    if (issue.issueType === 'no_evidence' || issue.issueType === 'partial_coverage') {
      reasons.add('存在无证据支撑或未完全覆盖的结论')
    }
    if (issue.issueType === 'conflicting_evidence') reasons.add('存在相互冲突的证据来源')
    if (issue.issueType === 'speculative_language') reasons.add('存在确定性或推测性表达，建议降级表述')
    if (issue.issueType === 'unsupported_quote') reasons.add('存在未能逐字回核的引文')
    if (issue.issueType === 'stale_revision') reasons.add('存在绑定旧版本修订的引用')
    if (issue.issueType === 'validation_degraded') reasons.add('校验引擎异常，结论已降级为 degraded 而非 PASS')
  }
  return Array.from(reasons)
}

function dedupeIssues(issues) {
  const seen = new Set()
  const result = []
  for (const issue of issues) {
    const key = `${issue.issueType}::${issue.severity}::${issue.claimText}`
    if (!seen.has(key)) {
      seen.add(key)
      result.push(issue)
    }
  }
  return result
}
