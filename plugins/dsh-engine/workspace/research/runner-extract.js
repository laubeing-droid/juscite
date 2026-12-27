import { parseFencedJson, walkJsonTree, normalizeQueryKey } from './core-utils.js'

export const LOCAL_LEGAL_DATA_TOOLS = [
  'search_laws',
  'search_laws_batch',
  'refine_research_candidates',
  'get_law',
  'get_law_article',
  'get_law_articles_batch',
  'get_law_history',
]
export const LOCAL_RESEARCH_RECORD_TOOLS = ['read_research_record', 'update_research_record']
export const LEGAL_RESEARCH_MAX_CANDIDATES = 40
export const LEGAL_RESEARCH_LOCAL_REFINEMENT_MAX_CANDIDATES = 16

/** 案例 MCP 尾注改读当次就绪门真实结果。 */
export function buildCaseReadinessNote(readiness, request) {
  const caseIntent = /判例|裁判|类案|司法案例|裁判文书/u.test(request)
  if (!readiness) {
    return caseIntent
      ? '案例检索就绪门未确认（本轮未读取 /v1/juscite.mcp.center/readiness）；本次未执行判例检索，不能把法规结果冒充判例检索。'
      : '本轮未读取案例检索就绪门；未执行真实判例检索。'
  }
  const providers = Array.isArray(readiness.providers)
    ? readiness.providers.map((item) => `${item.name}（${item.status}）`).join('；') : ''
  if (readiness.ready && readiness.caseSearchExecuted) {
    return `判例检索说明：案例 MCP 已连接${providers ? `（${providers}）` : ''}，本轮已执行真实案例检索；来源与结果以实际工具执行记录为准。`
  }
  if (readiness.ready) {
    return `判例检索说明：案例 MCP 已连接${providers ? `（${providers}）` : ''}，但本轮未执行真实案例检索；不得宣称已检索真实类案。`
  }
  const issueTitle = readiness.title ?? readiness.issue ?? '案例检索能力不可用'
  return `判例检索说明：就绪门判定「${issueTitle}」${providers ? `；当前状态：${providers}` : ''}。本次未执行判例检索，不能凭记忆生成案号，也不能把法规结果冒充判例检索。`
}

export function extractExplicitLegalMechanism(request) {
  const normalized = request.replace(/\s+/gu, ' ').trim()
  const match = normalized.match(/(?:通过|采用|以)\s*([^，。；;！？!?\n]{2,30}?)(?:的)?方式(?:进行|实施|选定|确定|采购|交易|处理)?/u)
  if (!match?.[1]) return ''
  return match[1].replace(/^(?:一种|某种)/u, '').replace(/的$/u, '').trim().slice(0, 24)
}

export function onlySelectedTools(tools, allowed) {
  if (!tools) return tools
  const allow = new Set(allowed)
  return Object.fromEntries(Object.keys(tools).map((name) => [name, allow.has(name)]))
}

export function withoutAllTools(tools) {
  if (!tools) return tools
  return Object.fromEntries(Object.keys(tools).map((name) => [name, false]))
}

export function minimumLegalDiscoverySearches(request) {
  const cleaned = request.replace(/\[当前技能：[^\]]+\]/gu, '').replace(/\s+/gu, '').trim()
  const namedLaws = cleaned.match(/《[^》]{2,80}》/gu) || []
  const exactArticle = /第[零〇一二三四五六七八九十百千万两\d]+条/u.test(cleaned)
  const asksForBroaderAnalysis = /相关|有关|适用|分析|研究|依据|体系|全部|哪些|如何|是否|争议/u.test(cleaned)
  if (namedLaws.length === 1 && exactArticle && !asksForBroaderAnalysis && cleaned.length <= 50) return 1
  const separators = cleaned.match(/[，,；;、/]/gu)?.length || 0
  return cleaned.length >= 30 || separators >= 2 ? 3 : 2
}

export function normalizedLegalTitle(value) {
  return value.replace(/[\s\u200B-\u200D\uFEFF]+/gu, '').normalize('NFKC')
}

export function legalEvidenceTitleMatches(actual, expected) {
  const left = normalizedLegalTitle(actual)
  const right = normalizedLegalTitle(expected)
  return Boolean(left && right && (left === right || left.includes(right) || right.includes(left)))
}

export function legalSearchQueryFromToolInput(input) {
  let value = input
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return '' }
  }
  if (!value || typeof value !== 'object') return ''
  return typeof value.query === 'string' ? value.query.replace(/\s+/gu, ' ').trim().toLocaleLowerCase('zh-CN') : ''
}

export function legalSearchQueriesFromToolInput(input) {
  let value = input
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return [] }
  }
  if (!value || typeof value !== 'object') return []
  const grouped = Array.isArray(value.query_groups)
    ? value.query_groups.flatMap((g) => (g && typeof g === 'object' && !Array.isArray(g) && Array.isArray(g.queries) ? g.queries : []))
    : []
  const queries = grouped.length ? grouped : Array.isArray(value.queries) ? value.queries : [value.query]
  return [...new Set(queries.filter((q) => typeof q === 'string').map((q) => q.replace(/\s+/gu, ' ').trim().toLocaleLowerCase('zh-CN')).filter(Boolean))]
}

export function legalCandidateLineTitles(line) {
  if (!/^\s*(?:[-*]|\d+[.、．])\s*/u.test(line)) return []
  const titles = []
  for (let start = 0; start < line.length; start += 1) {
    if (line[start] !== '《') continue
    let depth = 0
    for (let end = start; end < line.length; end += 1) {
      if (line[end] === '《') depth += 1
      if (line[end] !== '》') continue
      depth -= 1
      if (depth !== 0) continue
      const title = line.slice(start + 1, end).replace(/\s+/gu, ' ').trim()
      if (title.length >= 2 && title.length <= 180) titles.push(title)
      start = end
      break
    }
  }
  return titles
}

export function legalEvidenceTargetsFromCandidateChunk(candidateChunk) {
  const targets = []
  for (const line of candidateChunk.split(/\r?\n/u)) {
    const titles = legalCandidateLineTitles(line)
    if (!titles.length) continue
    const lawId = line.match(/ID[:：]\s*([^｜|\n]+)/u)?.[1]?.trim()
    const hint = line.match(/检索命中条号[:：]\s*([^｜|\n]+)/u)?.[1] ?? ''
    const articleNos = [...new Set(hint.match(/第[零〇一二三四五六七八九十百千万两\d]+条/gu) ?? [])]
    const queryHint = line.match(/命中查询[:：]\s*([^｜|\n]+)/u)?.[1] ?? ''
    const queries = [...new Set(queryHint.split(/[；;、]/u)
      .map((q) => q.replace(/^[“”"']+|[“”"']+$/gu, '').replace(/\s+/gu, ' ').trim())
      .filter((q) => q && q !== '未记录'))].slice(0, 4)
    const requireFullText = /正文[:：]\s*full_text/iu.test(line)
    for (const title of titles) {
      targets.push({ title, lawId: lawId && lawId !== '待核验' ? lawId : undefined, requireFullText, articleNos, queries })
    }
  }
  return targets
}

export function extractLegalSearchCandidates(tool, output, input, maxPerSearch = 10) {
  if (tool !== 'search_laws' && tool !== 'search_laws_batch') return []
  const queryFromInput = legalSearchQueryFromToolInput(input)
  const resultSets = []
  walkJsonTree(parseFencedJson(output), (record) => { if (Array.isArray(record.items)) resultSets.push(record) })
  const candidates = []
  for (const rs of resultSets) {
    const query = typeof rs.query === 'string' && rs.query.trim() ? rs.query.replace(/\s+/gu, ' ').trim() : queryFromInput
    const itemLimit = tool === 'search_laws_batch' ? Number.POSITIVE_INFINITY : Math.max(1, Math.min(20, maxPerSearch))
    const items = Array.isArray(rs.items) ? rs.items.slice(0, itemLimit) : []
    items.forEach((item, rank) => {
      if (!item || typeof item !== 'object') return
      const title = typeof item.title === 'string' ? item.title.trim() : ''
      if (!title) return
      const matchedArticles = Array.isArray(item.matched_articles) ? item.matched_articles : []
      const articleNos = [
        typeof item.article_no === 'string' ? item.article_no.trim() : '',
        ...matchedArticles.flatMap((a) => (a && typeof a === 'object' && typeof a.article_no === 'string' ? [String(a.article_no).trim()] : [])),
      ].filter(Boolean)
      const matchedQueries = Array.isArray(item.matched_queries)
        ? item.matched_queries.filter((q) => typeof q === 'string').map((q) => q.replace(/\s+/gu, ' ').trim()).filter(Boolean) : []
      const candidateQueries = matchedQueries.length ? matchedQueries : [query]
      candidateQueries.forEach((candidateQuery) => candidates.push({
        id: typeof item.id === 'string' ? item.id : '',
        title,
        documentNumber: typeof item.document_number === 'string' ? item.document_number : '',
        contentAvailability: typeof item.content_availability === 'string' ? item.content_availability : 'full_text',
        status: typeof item.status === 'string' ? item.status : 'unknown',
        sourceUrl: typeof item.source_url === 'string' ? item.source_url : '',
        applicabilityWarning: typeof item.applicability_warning === 'string' ? item.applicability_warning : undefined,
        query: candidateQuery,
        rank,
        matchScore: Number.isFinite(Number(item.match_score)) ? Number(item.match_score) : 0,
        articleNos: [...new Set(articleNos)],
      }))
    })
  }
  return candidates
}

function collectInputQueriesByLawId(input) {
  const map = new Map()
  if (!input || typeof input !== 'object' || Array.isArray(input)) return map
  const requests = Array.isArray(input.requests) ? input.requests : [input]
  for (const row of requests) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue
    const lawId = typeof row.law_id === 'string' ? row.law_id.trim() : ''
    if (!lawId) continue
    const queries = Array.isArray(row.queries)
      ? row.queries.filter((q) => typeof q === 'string' && q.trim()).map((q) => q.normalize('NFKC').replace(/\s+/gu, ' ').trim()) : []
    if (queries.length) map.set(lawId, [...new Set([...map.get(lawId) ?? [], ...queries])])
  }
  return map
}

function parseArticleDetails(articles) {
  return articles.flatMap((article) => {
    if (Array.isArray(article)) {
      const content = typeof article[1] === 'string' ? article[1].trim() : ''
      if (!content) return []
      return [{ articleNo: (typeof article[0] === 'string' ? article[0].trim() : '') || '未分条正文', content }]
    }
    if (!article || typeof article !== 'object' || typeof article.content !== 'string' || !article.content.trim()) return []
    return [{ articleNo: (typeof article.article_no === 'string' ? article.article_no.trim() : '') || '未分条正文', content: article.content.trim() }]
  })
}

function cleanStringList(value, collapseSpaces = false) {
  if (!Array.isArray(value)) return []
  return value.filter((v) => typeof v === 'string' && v.trim())
    .map((v) => (collapseSpaces ? v.replace(/\s+/gu, ' ').trim() : v.trim()))
}

export function extractCitableLegalEvidence(tool, output, input) {
  if (!/^(?:get_law|get_law_article|get_law_articles_batch)$/.test(tool)) return []
  const inputQueriesByLawId = collectInputQueriesByLawId(input)
  const found = []
  walkJsonTree(parseFencedJson(output), (record) => {
    if (record.citation_allowed === false || ['metadata_only', 'ocr_text'].includes(String(record.content_availability || ''))) return false
    const articles = Array.isArray(record.articles) ? record.articles : []
    const articleDetails = parseArticleDetails(articles)
    const articleNos = articleDetails.map((a) => a.articleNo).filter(Boolean)
    const preamble = typeof record.preamble === 'string' ? record.preamble.trim() : ''
    const hasFullText = articleDetails.length > 0 || preamble.length >= 80
    if (hasFullText && typeof record.title === 'string' && record.title.trim()) {
      const id = typeof record.id === 'string' ? record.id : ''
      found.push({
        id, title: record.title.trim(),
        documentNumber: typeof record.document_number === 'string' ? record.document_number : '',
        sourceUrl: typeof record.source_url === 'string' ? record.source_url : '',
        category: typeof record.category === 'string' ? record.category : '',
        issuingAuthority: typeof record.issuing_authority === 'string' ? record.issuing_authority : '',
        publicationDate: typeof record.publication_date === 'string' ? record.publication_date : '',
        effectiveDate: typeof record.effective_date === 'string' ? record.effective_date : '',
        articleNos: [...new Set(articleNos)], hasFullText,
        status: typeof record.status === 'string' ? record.status : 'unknown',
        requestedArticleNos: cleanStringList(record.requested_article_nos),
        requestedQueries: [...new Set([...cleanStringList(record.requested_queries, true), ...(inputQueriesByLawId.get(id.trim()) ?? [])])],
        priorityArticleNos: cleanStringList(record.priority_article_nos),
        applicabilityWarning: typeof record.applicability_warning === 'string' ? record.applicability_warning : undefined,
        temporalArticleNos: Array.isArray(record.temporal_article_nos) ? record.temporal_article_nos.filter((v) => typeof v === 'string' && articleNos.includes(v)) : [],
        articles: articleDetails, preamble,
      })
    }
  })
  return [...new Map(found.map((item) => [`${item.id}|${item.title}|${item.articleNos.join(',')}`, item])).values()]
}

export function extractVerifiedLegalReadIds(tool, output) {
  if (!/^(?:get_law|get_law_article|get_law_articles_batch)$/.test(tool)) return []
  const ids = new Set()
  walkJsonTree(parseFencedJson(output), (record) => {
    if (typeof record.id === 'string' && record.id.trim() && typeof record.title === 'string' && record.title.trim()) {
      ids.add(record.id.trim())
    }
  }, 6)
  return [...ids]
}

export function buildMechanicalLegalEvidenceIndex(evidence) {
  const grouped = new Map()
  for (const item of evidence) {
    if (!item.hasFullText || !item.title.trim()) continue
    const key = item.id || `${normalizedLegalTitle(item.title)}|${item.documentNumber}|${item.sourceUrl}`
    const existing = grouped.get(key)
    if (!existing) { grouped.set(key, { ...item, articleNos: [...new Set(item.articleNos)] }); continue }
    existing.articleNos = [...new Set([...existing.articleNos, ...item.articleNos])]
    if (!existing.documentNumber && item.documentNumber) existing.documentNumber = item.documentNumber
    if (!existing.sourceUrl && item.sourceUrl) existing.sourceUrl = item.sourceUrl
  }
  if (!grouped.size) return ''
  const lines = [...grouped.values()].map((item, index) => {
    const source = item.sourceUrl ? `[官方来源](${item.sourceUrl})` : '官方来源未结构化返回'
    const statusLabel = `${item.status || 'unknown'}${!item.status || item.status === 'unknown' ? '（效力待核验）' : ''}`
    return `${index + 1}. 《${item.title}》｜文号：${item.documentNumber || '工具未记载'}｜效力：${statusLabel}｜本轮实读条号：${item.articleNos.join('、') || '未分条全文'}｜${source}`
  })
  return `## 附录一：Research 工具核验索引\n\n以下法规全称、文号、来源和条号由程序直接汇总本轮本机法规工具结果，不依赖模型简称或转述。\n\n${lines.join('\n')}`
}

export function buildMissingLegalReadRetryRequest(request, actualArticleNos) {
  const actual = new Set(actualArticleNos)
  return { ...request, article_nos: request.article_nos.filter((articleNo) => !actual.has(articleNo)) }
}

export function splitLegalCandidateInventory(inventory, targetChars = 8e3, maxLaws = 8) {
  const chunks = []
  let current = [], size = 0, lawCount = 0
  for (const line of inventory.split(/\r?\n/u)) {
    const addition = line.length + 1
    const beginsLaw = /^\s*(?:[-*]|\d+[.、．])\s*(?:\*\*)?《/u.test(line)
    if (current.length && ((beginsLaw && lawCount >= maxLaws) || size + addition > targetChars)) {
      chunks.push(current.join('\n'))
      current = []; size = 0; lawCount = 0
    }
    current.push(line)
    size += addition
    if (beginsLaw) lawCount += 1
  }
  if (current.length) chunks.push(current.join('\n'))
  return chunks.filter((c) => c.trim())
}

export async function mapLegalResearchConcurrent(items, concurrency, worker) {
  const results = new Array(items.length)
  const controller = new AbortController()
  let firstError, failed = false, next = 0
  const runners = Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, async () => {
    for (;;) {
      if (controller.signal.aborted) return
      const index = next++
      if (index >= items.length) return
      try {
        results[index] = await worker(items[index], index, controller.signal)
      } catch (error) {
        if (!failed) firstError = error
        failed = true
        controller.abort('disposed')
        return
      }
    }
  })
  await Promise.all(runners)
  if (failed) throw firstError
  return results
}

export { normalizeQueryKey }
