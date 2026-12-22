/**
 * 来源仓库：upstream-doc-tools（PolyForm-Noncommercial-1.0.0，原 LICENSE 见同目录 LICENSE.txt，禁止改标 MIT）
 * 原文件路径：apps/desktop-upstream-doc-tools/upstream-doc-tools/src/loop/legal-research-workflow.ts
 * 改动：去除 TypeScript 类型标注转为 ESM .mjs，保留全部导出函数原语义；
 *       本包 docs/research-report.js 只调用结构/阶段判断函数，
 *       不采用 vendor 名字+160 字符抑制官方检索或引文核验的启发式。
 */

const LEGAL_RESEARCH_PROMPT = /请对以下法律问题进行多源调研[：:]|最终报告必须作为最后一条独立回复/
const PLAN_HEADING = /(?:^|\n)\s*#{1,6}\s*调研规划\s*(?:\n|$)/
const NUMBERED_ITEM = /(?:^|\n)\s*\d{1,2}[.)、．]\s*\S/g

export const REPORT_SECTION_DEFS = Object.freeze([
  { key: 'summary', label: '结论摘要', pattern: /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:结论摘要|结论)(?=\s|[：:]|$)/m },
  { key: 'legal_basis', label: '法律依据', pattern: /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:法律依据|规范依据)(?=\s|[：:]|$)/m },
  { key: 'cases', label: '相关案例', pattern: /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:相关案例|典型案例|案例分析)(?=\s|[：:]|$)/m },
  { key: 'analysis_risk', label: '分析与风险提示', pattern: /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:分析与风险提示|法律分析|风险提示|分析)(?=\s|[：:]|$)/m },
  { key: 'sources', label: '来源', pattern: /(?:^|\n)\s*#{1,6}\s*(?:[一二三四五六七八九十\d]+[、.)．]?\s*)?(?:来源|参考资料|参考文献)(?=\s|[：:]|$)/m },
])

const REPORT_SECTION_PATTERNS = REPORT_SECTION_DEFS.map((d) => d.pattern)

export function isLegalResearchWorkflowPrompt(prompt) {
  return LEGAL_RESEARCH_PROMPT.test(String(prompt ?? ''))
}

export function isPublishedLegalResearchPlan(text) {
  const s = String(text ?? '')
  if (!PLAN_HEADING.test(s)) return false
  return (s.match(NUMBERED_ITEM) ?? []).length >= 3
}

export function isCompleteLegalResearchReport(text) {
  const normalized = String(text ?? '').replace(/\r/g, '').trim()
  if (normalized.length < 300) return false
  const matchedSections = REPORT_SECTION_PATTERNS.filter((pattern) => pattern.test(normalized)).length
  return matchedSections >= 4
}

export function hasPublishedLegalResearchPlan(items, turnId) {
  return (Array.isArray(items) ? items : []).some((item) =>
    item.turnId === turnId &&
    item.kind === 'assistant_text' &&
    isPublishedLegalResearchPlan(item.text),
  )
}

export function hasCompleteLegalResearchReport(items, turnId, currentText = '') {
  const assistantText = (Array.isArray(items) ? items : [])
    .filter((item) => item.turnId === turnId && item.kind === 'assistant_text')
    .map((item) => item.text)
  if (String(currentText ?? '').trim()) assistantText.push(String(currentText))
  return assistantText.some(isCompleteLegalResearchReport)
}

const PRIMARY_LEGAL_DATABASE = /(?:pkulaw|北大法宝|yuandian|元典)/i
const LEGAL_LINK_ENRICHMENT = /(?:doc[_-]?link|link[_-]?(?:enhance|resolve)|citation[_-]?(?:valid|verify)|链接增强|引证核验)/i

function serialized(value) {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function nestedToolFailed(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (value.isError === true) return true
  return nestedToolFailed(value.result)
}

/** A law/case body returned by PKULaw or Yuandian is already primary legal evidence (raw upstream check; NOT used to suppress verification). */
export function hasUsablePrimaryLegalDatabaseEvidence(items, turnId) {
  return (Array.isArray(items) ? items : []).some((item) => {
    if (item.turnId !== turnId || item.kind !== 'tool_result' || item.isError === true) return false
    if (item.toolName === 'mcp_search') return false
    const payload = `${item.toolName}\n${serialized(item.output)}`
    if (!PRIMARY_LEGAL_DATABASE.test(payload) || LEGAL_LINK_ENRICHMENT.test(payload)) return false
    if (nestedToolFailed(item.output)) return false
    return payload.replace(/\s+/g, '').length >= 160
  })
}

/** The final synthesis can begin once a primary database also returned a case. */
export function hasUsablePrimaryLegalCaseEvidence(items, turnId) {
  return (Array.isArray(items) ? items : []).some((item) => {
    if (item.turnId !== turnId || item.kind !== 'tool_result' || item.isError === true) return false
    if (item.toolName === 'mcp_search') return false
    const payload = `${item.toolName}\n${serialized(item.output)}`
    if (!/(?:yuandian-case|pkulaw[^\s"/]*(?:case|al)|北大法宝.{0,12}案例|元典.{0,12}案例)/i.test(payload)) {
      return false
    }
    if (LEGAL_LINK_ENRICHMENT.test(payload) || nestedToolFailed(item.output)) return false
    return payload.replace(/\s+/g, '').length >= 160
  })
}

/** MCP discovery found a concrete PKULaw/Yuandian law or case tool to call. */
export function hasDiscoveredPrimaryLegalDatabaseTool(items, turnId) {
  return (Array.isArray(items) ? items : []).some((item) => {
    if (
      item.turnId !== turnId ||
      item.kind !== 'tool_result' ||
      item.toolName !== 'mcp_search' ||
      item.isError === true
    ) return false
    const payload = serialized(item.output)
    return PRIMARY_LEGAL_DATABASE.test(payload) &&
      /(?:law|statute|regulation|case|法规|法条|案例|裁判)/i.test(payload)
  })
}

/** Calls that add latency but no legal substance once a primary database succeeded (retained from upstream for reference; disabled in Juscite P05-W81). */
export function isRedundantLegalSourceEnrichmentCall(input) {
  if (['web_search', 'web_fetch', 'knowledge_legal_external_sources'].includes(input?.toolName)) {
    return true
  }
  const target = `${input?.toolName ?? ''}\n${serialized(input?.arguments)}`
  return PRIMARY_LEGAL_DATABASE.test(target) && LEGAL_LINK_ENRICHMENT.test(target)
}

export function legalResearchStageInstruction({ planPublished = false, reportComplete = false } = {}) {
  if (!reportComplete) {
    return [
      '<legal_research_advisory>',
      planPublished
        ? '已有调研规划可供参考，无需重复规划。'
        : '可在内部简要规划，但不要把单独规划或阶段播报作为本轮唯一输出。',
      '直接交付最佳可用的完整报告，建议用 Markdown 标题区分：结论、法律依据、相关案例、分析与风险提示、来源。来源不足或工具失败时标注局限并继续，不得编造案例或抑制官方核验。',
      '</legal_research_advisory>',
    ].join('\n')
  }
  return ''
}
