/** 类案来源硬约束 + 先例核验登记簿（P05-W04 / A0405+A0404）。 */
export const CASE_REFS_NO_SOURCE_CODE = 'case_refs_no_source'
export const CASE_REFS_PARTIAL_SOURCE_CODE = 'case_refs_partial_source'
export const CASE_REFS_NO_SOURCE_MESSAGE = '未取得类案来源，已忽略类案卡片。'
export const CASE_REFS_PARTIAL_SOURCE_TEMPLATE = '部分类案卡片未取得类案库来源，已忽略 {n} 条。'
export const CONTEXT_WINDOW_CHARS = 2500
export const MAX_CONTEXT_CHARS_PER_CASE = 24000
export const MAX_OUTPUT_CHARS = 65536
export const MAX_RESULT_ITEMS = 8

const ASCII_ALNUM = /[0-9a-z]/
const NO_SOURCE_LIMITATION = { code: CASE_REFS_NO_SOURCE_CODE, message: CASE_REFS_NO_SOURCE_MESSAGE, recoveryAction: '请确认类案检索可用后重试，或改用其他检索方式' }

export function normalizeCaseNo(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, '').toLowerCase()
}

export const normalizeEvidenceText = (value) => normalizeCaseNo(value)

export function containsCaseNoWithBoundary(haystack, needle) {
  if (!haystack || !needle) return false
  for (let from = 0;;) {
    const index = haystack.indexOf(needle, from)
    if (index === -1) return false
    const before = index > 0 ? haystack[index - 1] : ''
    const after = index + needle.length < haystack.length ? haystack[index + needle.length] : ''
    if (!ASCII_ALNUM.test(before) && !ASCII_ALNUM.test(after)) return true
    from = index + 1
  }
}

const removeCaseRefs = (appendix) => { const next = { ...appendix }; delete next.caseRefs; return next }

export function applyCaseRefsSourceGuard({ appendix, status, evidence }) {
  const items = appendix?.caseRefs?.items ?? []
  if (!appendix || !appendix.caseRefs || items.length === 0) return { appendix, droppedCount: 0, keptCount: 0, unverifiedOnTruncated: 0, limitations: [] }
  if (status !== 'completed') return { appendix: removeCaseRefs(appendix), droppedCount: items.length, keptCount: 0, unverifiedOnTruncated: 0, limitations: [] }
  const normalizedOutputs = (evidence?.outputs ?? []).map((o) => ({ text: normalizeEvidenceText(o.text), truncated: o.truncated }))
  const anyTruncated = evidence?.anyTruncated === true
  if (normalizedOutputs.length === 0) return { appendix: removeCaseRefs(appendix), droppedCount: items.length, keptCount: 0, unverifiedOnTruncated: 0, limitations: [{ ...NO_SOURCE_LIMITATION }] }
  const kept = []
  let unverifiedOnTruncated = 0
  for (const item of items) {
    const caseNo = normalizeCaseNo(item.caseNo ?? '')
    if (caseNo.length > 0 && normalizedOutputs.some((o) => containsCaseNoWithBoundary(o.text, caseNo))) kept.push(item)
    else if (anyTruncated) unverifiedOnTruncated += 1
  }
  const droppedCount = items.length - kept.length
  if (kept.length === 0) return { appendix: removeCaseRefs(appendix), droppedCount, keptCount: 0, unverifiedOnTruncated, limitations: [{ ...NO_SOURCE_LIMITATION }] }
  return {
    appendix: { ...appendix, caseRefs: { items: kept } }, droppedCount, keptCount: kept.length, unverifiedOnTruncated,
    limitations: droppedCount > 0 ? [{ code: CASE_REFS_PARTIAL_SOURCE_CODE, message: CASE_REFS_PARTIAL_SOURCE_TEMPLATE.replace('{n}', String(droppedCount)), recoveryAction: '请复核未展示的类案来源' }] : [],
  }
}

const EXTRACT_PATTERNS = [
  /[（(〔[]\s*(?:19|20)\d{2}\s*[）)〕\]]\s*[一-龥A-Za-z0-9]{0,24}?第?\s*\d+\s*号/g,
  /指导性?案例\s*第?\s*\d+\s*号/g,
  /(?:公报|典型|参考|入库)案例\s*(?:第\s*)?\d+\s*号/g,
  /第\s*\d+\s*号案例/g,
]

export function normalizeCaseNumber(raw) {
  return raw.replace(/\s+/g, '').replace(/[（〔[]/g, '(').replace(/[）〕\]]/g, ')').replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 65248)).toLowerCase()
}

export function normalizeForMatch(raw) {
  return raw.replace(/\\[nrt]/g, '').replace(/\s+/g, '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 65248)).replace(/[（〔［【]/g, '(').replace(/[）〕］】]/g, ')').replace(/[“”‘’「」『』"']/g, '"').replace(/[，、]/g, ',').replace(/[。．]/g, '.').replace(/[；]/g, ';').replace(/[：]/g, ':').replace(/[—–－‐-]/g, '-').replace(/[*`#>~|]/g, '').toLowerCase()
}

export function extractCaseNumberContexts(text) {
  const contexts = new Map()
  if (!text) return contexts
  for (const pattern of EXTRACT_PATTERNS) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const normalized = normalizeCaseNumber(match[0])
      if (!normalized) continue
      const idx = match.index ?? 0
      const slice = text.slice(Math.max(0, idx - CONTEXT_WINDOW_CHARS), idx + match[0].length + CONTEXT_WINDOW_CHARS)
      const prev = contexts.get(normalized)
      contexts.set(normalized, prev ? `${prev}\n${slice}` : slice)
    }
  }
  return contexts
}

export const extractCaseNumbers = (text) => new Set(extractCaseNumberContexts(text).keys())

const KNOWN_CASE_DETAIL_TOOLS = { 'yuandian-case': new Set(['yuandian_rh_case_details']) }

export class McpCaseRegistry {
  contexts = new Map()
  sources = new Map()
  slugs = new Map()
  detailed = new Set()
  detailCapableSlugs = new Set()
  resultCount = 0

  record(text, sourceLabel, origin) {
    if (!text) return
    this.resultCount += 1
    const slug = origin?.connectorSlug?.trim(), detailTools = slug ? KNOWN_CASE_DETAIL_TOOLS[slug] : undefined
    if (slug && detailTools) this.detailCapableSlugs.add(slug)
    const fromDetailTool = Boolean(detailTools && origin?.toolName && detailTools.has(origin.toolName))
    const label = sourceLabel?.trim()
    for (const [caseNumber, context] of extractCaseNumberContexts(text)) {
      const prev = this.contexts.get(caseNumber) ?? ''
      if (prev.length < MAX_CONTEXT_CHARS_PER_CASE) this.contexts.set(caseNumber, (prev + normalizeForMatch(context)).slice(0, MAX_CONTEXT_CHARS_PER_CASE))
      if (label && !this.sources.has(caseNumber)) this.sources.set(caseNumber, label)
      if (slug && !this.slugs.has(caseNumber)) this.slugs.set(caseNumber, slug)
      if (fromDetailTool) this.detailed.add(caseNumber)
    }
  }

  detailStateOf(caseNumber) {
    const key = normalizeCaseNumber(caseNumber)
    if (this.detailed.has(key)) return 'verified'
    const slug = this.slugs.get(key)
    return slug && this.detailCapableSlugs.has(slug) ? 'summary-only' : 'unknown'
  }

  has(caseNumber) { return this.contexts.has(normalizeCaseNumber(caseNumber)) }
  supports(caseNumber, snippet) { const ctx = this.contexts.get(normalizeCaseNumber(caseNumber)); const needle = normalizeForMatch(snippet); return Boolean(ctx && needle.length > 0 && ctx.includes(needle)) }
  matchesContext(caseNumber, pattern) { const ctx = this.contexts.get(normalizeCaseNumber(caseNumber)); return ctx ? pattern.test(ctx) : false }
  sourceOf(caseNumber) { return this.sources.get(normalizeCaseNumber(caseNumber)) }
  get size() { return this.contexts.size }
  get calls() { return this.resultCount }
}

export const TIER_EVIDENCE = { guiding: /指导性?案例/, library: /(?:人民法院案例库|入库|参考案例)/, gazette: /公报/, typical: /典型案例/ }
const VALID_TIERS = new Set(['guiding', 'library', 'gazette', 'typical', 'ordinary'])

export function verifyHolding(registry, caseNumber, holding) {
  if (registry.supports(caseNumber, holding)) return true
  const segments = holding.split(/[。；;\n．.！!？?]/).map((s) => s.trim()).filter((s) => normalizeForMatch(s).length > 0)
  return segments.length > 0 && segments.every((s) => registry.supports(caseNumber, s))
}

export function filterResearchPrecedents(raw, registry) {
  const stats = { kept: [], dropped: 0, droppedNumbers: [], unverifiedHoldings: 0, downgradedFields: 0 }
  if (!Array.isArray(raw)) return stats
  const seen = new Set()
  const noteDrop = (key, text) => { if (!seen.has(key) && stats.droppedNumbers.length < 10) { seen.add(key); stats.droppedNumbers.push(text) } }
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const caseNumber = typeof item.caseNumber === 'string' ? item.caseNumber.trim() : ''
    const holding = typeof item.holding === 'string' ? item.holding.trim() : ''
    const reportedTier = typeof item.tier === 'string' && VALID_TIERS.has(item.tier) ? item.tier : 'ordinary'
    if (!caseNumber || !holding) { stats.dropped += 1; continue }
    if (!registry.has(caseNumber)) { stats.dropped += 1; noteDrop(caseNumber, caseNumber); continue }
    if (!verifyHolding(registry, caseNumber, holding)) { stats.dropped += 1; stats.unverifiedHoldings += 1; noteDrop(caseNumber, `${caseNumber}(要点未命中)`); continue }
    const normalized = normalizeCaseNumber(caseNumber)
    if (seen.has(normalized)) continue
    seen.add(normalized)
    const rawUrl = typeof item.url === 'string' ? item.url.trim() : '', url = /^https?:\/\//i.test(rawUrl) && registry.supports(caseNumber, rawUrl) ? rawUrl : ''
    const rawTitle = typeof item.title === 'string' ? item.title.trim() : '', title = rawTitle && registry.supports(caseNumber, rawTitle) ? rawTitle : ''
    const tierEvidence = reportedTier === 'ordinary' ? null : TIER_EVIDENCE[reportedTier]
    const tier = !tierEvidence || registry.matchesContext(caseNumber, tierEvidence) ? reportedTier : 'ordinary'
    if (rawUrl && !url) stats.downgradedFields += 1
    if (rawTitle && !title) stats.downgradedFields += 1
    if (tier !== reportedTier) stats.downgradedFields += 1
    const detailState = registry.detailStateOf(caseNumber)
    stats.kept.push({ caseNumber, ...(url ? { url } : {}), ...(title ? { title } : {}), tier, holding, source: registry.sourceOf(caseNumber) ?? '已连接数据源', ...(detailState === 'unknown' ? {} : { detailVerified: detailState === 'verified' }) })
  }
  return stats
}

export function collectCaseEvidence(toolResults, allowedSourceTools) {
  const allowed = allowedSourceTools instanceof Set ? allowedSourceTools : new Set(allowedSourceTools ?? [])
  const outputs = []
  for (const result of Array.isArray(toolResults) ? toolResults : []) {
    if (!result || typeof result !== 'object' || (!allowed.has(result.toolId) && !allowed.has(result.serverId))) continue
    const text = typeof result.text === 'string' ? result.text : ''
    const itemCount = Number.isFinite(result.itemCount) ? result.itemCount : undefined
    const truncated = result.truncated === true || text.length > MAX_OUTPUT_CHARS || (itemCount !== undefined && itemCount > MAX_RESULT_ITEMS)
    outputs.push({ callId: result.callId ?? null, toolId: result.toolId ?? null, text, truncated })
  }
  return { outputs, anyTruncated: outputs.some((o) => o.truncated) }
}
