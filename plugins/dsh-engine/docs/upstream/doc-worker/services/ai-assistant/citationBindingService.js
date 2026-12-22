/**
 * Citation Binding Service（P06-W53 / A0986 适配）。
 *
 * 来源仓库：juscite-doc-worker-261205-v1.3.7（无许可文件 / NONE — 未授予复制权，见同目录 SOURCE.md，禁止改标为 MIT）
 * 原路径：out-tests/main/services/ai-assistant/citationBindingService.js（1–311）
 * 改了什么：
 *   - 内联 `extractMarkerUrlMap`（移除缺失的 `../../../shared/citationInlineUrl.shared.js` 相对路径依赖）
 *   - 新增 `verifyQuoteBack(quote, sourceText)`：沿 P06-W51 `quote_back_verify` 逐字回核语义，
 *     仅原文精确命中判 `supported: true` + `matched_excerpt`；错引文/空引文判 `supported: false, highlight: false`。
 */

const INLINE_URL_SOURCE = 'https?://[A-Za-z0-9\\-._~:/?#@$&+;=%]+'
const INLINE_URL_TAIL_TRIM = /[.,;:)]}>"'，。；：）]+$/
const MARKDOWN_LINK_FORM = /\[(\d+)\]\((https?:\/\/[^)\s]+)\)/gi
const MARKER_URL_REGEX = new RegExp(`(?<![!\\\\])\\[(\\d+)\\](?!\\(|:)[^\\[\\]\\n<|()\`]*?(${INLINE_URL_SOURCE})`, 'gi')

function maskMarkdownLinkForms(markdown) {
  return String(markdown || '').replace(MARKDOWN_LINK_FORM, (matched) => '['.repeat(matched.length))
}

export function extractMarkerUrlMap(markdown) {
  const map = new Map()
  if (!markdown) return map
  const text = maskMarkdownLinkForms(markdown)
  MARKER_URL_REGEX.lastIndex = 0
  let match
  while ((match = MARKER_URL_REGEX.exec(text)) !== null) {
    const marker = parseInt(match[1], 10)
    if (Number.isNaN(marker) || marker < 1 || map.has(marker)) continue
    const url = match[2].replace(INLINE_URL_TAIL_TRIM, '')
    if (url) map.set(marker, url)
  }
  return map
}

export function parseCitationMarkers(markdown) {
  if (!markdown) return []
  const markerRegex = /\[(\d+)\]/g
  const seen = new Set()
  const markers = []
  let match
  while ((match = markerRegex.exec(String(markdown))) !== null) {
    const index = parseInt(match[1], 10)
    if (Number.isNaN(index) || index < 1 || seen.has(index)) continue
    seen.add(index)
    markers.push({
      index,
      markerText: match[0],
      rawText: match[0],
    })
  }
  return markers
}

function normalizeSourceUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '')
}

export function validateMarkerSource(marker, candidates, caseId) {
  if (!marker || marker.index < 1) return { status: 'invalid_marker' }
  const candidateIndex = marker.index - 1
  if (!Array.isArray(candidates) || candidateIndex >= candidates.length) {
    return { status: 'invalid_marker' }
  }
  const candidate = candidates[candidateIndex]
  if (!candidate) return { status: 'unbound' }
  if (candidate.caseId != null && candidate.caseId !== caseId) {
    return { status: 'case_mismatch' }
  }
  if ('sourceType' in candidate && candidate.sourceType === 'web_page') {
    return { status: 'bound', source: candidate }
  }
  if ('positions' in candidate) {
    const hasPositions = Array.isArray(candidate.positions) && candidate.positions.length > 0
    if (!hasPositions) return { status: 'partial', source: candidate }
  }
  return { status: 'bound', source: candidate }
}

export function enrichCitationAnchor(source) {
  if (!source || source.sourceType === 'web_page') return undefined
  const anchor = {}
  if (source.sourceType === 'attached_file' && source.chunkId) {
    const clauseMatch = String(source.chunkId).match(/^clause-(.+)$/)
    if (clauseMatch) {
      anchor.clauseNumber = clauseMatch[1]
      anchor.locatorType = 'clause'
      return anchor
    }
  }
  if (!Array.isArray(source.positions) || source.positions.length === 0) return undefined
  const pos = source.positions[0]
  if (pos.pageNumber != null) anchor.pageNumber = pos.pageNumber
  if (pos.paragraphIndex != null) anchor.paragraphIndex = pos.paragraphIndex
  if (pos.locatorType) anchor.locatorType = pos.locatorType
  return Object.keys(anchor).length > 0 ? anchor : undefined
}

export function classifySourceType(source) {
  if (source && 'assetType' in source && !('sourceType' in source)) return 'draft_asset'
  switch (source?.sourceType) {
    case 'draft_asset': return 'draft_asset'
    case 'case_material': return 'retrieval_candidate'
    case 'attached_file': return 'attached_file'
    case 'web_page': return 'web_page'
    case 'law_article': return 'law_article'
    default: return 'retrieval_candidate'
  }
}

function buildBoundCitation(marker, source, status) {
  const sourceType = classifySourceType(source)
  const sourceLabel = source.title ?? source.label ?? source.sourceId
  const snippet = source.content ? String(source.content).slice(0, 200) : ''
  const anchor = source.content ? enrichCitationAnchor(source) : undefined
  return {
    sourceId: source.sourceId,
    snippet,
    marker: marker.markerText,
    chunkId: 'chunkId' in source ? source.chunkId : undefined,
    bindingStatus: status,
    sourceType,
    sourceLabel,
    anchor,
  }
}

export function bindCitations(markers, sourceCandidates = [], draftAssets = [], caseId = '', answerMarkdown = '') {
  const filterReasons = new Map()
  const mergedCandidates = [...sourceCandidates, ...draftAssets]
  if (!Array.isArray(markers) || markers.length === 0) {
    return { boundCitations: [], filteredCount: 0, filterReasons }
  }
  if (mergedCandidates.length === 0) {
    for (const marker of markers) filterReasons.set(marker.markerText, '无可用来源候选')
    return { boundCitations: [], filteredCount: markers.length, filterReasons }
  }
  const markerUrlMap = answerMarkdown ? extractMarkerUrlMap(answerMarkdown) : new Map()
  const boundCitations = []
  for (const marker of markers) {
    const explicitUrl = markerUrlMap.get(marker.index)
    if (explicitUrl) {
      const urlCandidate = mergedCandidates.find((c) =>
        'sourceType' in c &&
        c.sourceType === 'web_page' &&
        (c.caseId == null || c.caseId === caseId) &&
        normalizeSourceUrl(c.sourceId) === normalizeSourceUrl(explicitUrl))
      if (urlCandidate) boundCitations.push(buildBoundCitation(marker, urlCandidate, 'bound'))
      else filterReasons.set(marker.markerText, '引用标注的 URL 不在可用来源候选内（按纯文本降级，不做位置猜测绑定）')
      continue
    }
    const { status, source } = validateMarkerSource(marker, mergedCandidates, caseId)
    if (status === 'bound' || status === 'partial') {
      boundCitations.push(buildBoundCitation(marker, source, status))
    } else if (status === 'unbound') {
      filterReasons.set(marker.markerText, '无法追溯到任何来源候选')
    } else if (status === 'case_mismatch') {
      filterReasons.set(marker.markerText, '来源属于其他案件')
    } else {
      filterReasons.set(marker.markerText, `marker 格式异常或索引越界 (index=${marker.index})`)
    }
  }
  return {
    boundCitations,
    filteredCount: markers.length - boundCitations.length,
    filterReasons,
  }
}

export function filterPersistableCitations(citations) {
  return (Array.isArray(citations) ? citations : []).filter((citation) => citation.sourceType !== 'web_page')
}

/**
 * 逐字回核引用文本（对齐 flow quote_back_verify 语义）：
 * 绝不因引文长度或“存在某条 citation”即判 supported，必须原文精确命中。
 */
export function verifyQuoteBack(quote, sourceText) {
  const q = String(quote ?? '')
  const src = String(sourceText ?? '')
  if (!q.trim()) {
    return { supported: false, matched_excerpt: null, highlight: false, reason: 'empty_quote' }
  }
  if (!src) {
    return { supported: false, matched_excerpt: null, highlight: false, reason: 'source_text_unavailable' }
  }
  const idx = src.indexOf(q)
  if (idx >= 0) {
    return {
      supported: true,
      matched_excerpt: src.slice(idx, idx + q.length),
      highlight: true,
      start: idx,
      end: idx + q.length,
      reason: 'exact_match',
    }
  }
  return { supported: false, matched_excerpt: null, highlight: false, reason: 'quote_not_found' }
}
