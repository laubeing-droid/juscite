/**
 * 法条外部回查与引用归一化（P05-W01/A0299）。
 * 外部解析与 MCP 归一拆至 lib/article-parsers.js，本文件保留公开导出、绑定选择、缓存与编排。
 */
import {
  normalizeLawName, normalizeArticleNo, chineseArticleNoToIndex,
  normalizeMcpRaw, parseExternalSearchResult, EXTERNAL_SEARCH_STRUCTURAL_ANOMALY,
} from './lib/article-parsers.js'

export {
  normalizeLawName, normalizeArticleNo, chineseArticleNoToIndex,
  normalizeMcpRaw, parseExternalSearchResult, EXTERNAL_SEARCH_STRUCTURAL_ANOMALY,
}

export const LAW_ARTICLE_SOURCE_ID_PREFIX = 'law_article'
export const YUANDIAN_ARTICLE_DETAIL_TOOL = 'yuandian_get_legal_article_detail'
export const ARTICLE_LOOKUP_TIMEOUT_MS = 30_000
export const ARTICLE_LOOKUP_CACHE_MAX = 100

const PKULAW_LAW_AGG_ENDPOINT = 'pkulaw-law-agg'
const PKULAW_LAW_SEARCH_ENDPOINT = 'pkulaw-law-search'
const PKULAW_GET_ARTICLE_TOOL = 'get_article'
const PKULAW_SEARCH_ARTICLE_TOOL = 'search_article'
const PKULAW_LAW_ITEM_KEYWORD_ENDPOINT = 'pkulaw-law-item-keyword'
const PKULAW_GET_LAW_ITEM_CONTENT_TOOL = 'get_law_item_content'
const PKULAW_LAW_KEYWORD_ENDPOINT = 'pkulaw-law-keyword'
const PKULAW_GET_LAW_LIST_TOOL = 'get_law_list'
const YUANDIAN_UNIFIED_ENDPOINT = 'yuandian'
const YUANDIAN_LAW_ENDPOINT = 'yuandian-law'
const YUANDIAN_SEMANTIC_SEARCH_TOOL = 'yuandian_semantic_search_legal_articles'
const YUANDIAN_LAW_SEARCH_TOOL = 'yuandian_search_laws_and_regulations'

const MODE_ENDPOINT_CANDIDATES = {
  lookup: [
    { endpointId: PKULAW_LAW_SEARCH_ENDPOINT, toolName: PKULAW_GET_ARTICLE_TOOL, source: 'pkulaw' },
    { endpointId: PKULAW_LAW_AGG_ENDPOINT, toolName: PKULAW_GET_ARTICLE_TOOL, source: 'pkulaw' },
    { endpointId: PKULAW_LAW_ITEM_KEYWORD_ENDPOINT, toolName: PKULAW_GET_LAW_ITEM_CONTENT_TOOL, source: 'pkulaw' },
    { endpointId: YUANDIAN_LAW_ENDPOINT, toolName: YUANDIAN_ARTICLE_DETAIL_TOOL, source: 'yuandian' },
    { endpointId: YUANDIAN_UNIFIED_ENDPOINT, toolName: YUANDIAN_ARTICLE_DETAIL_TOOL, source: 'yuandian' },
  ],
  search_articles: [
    { endpointId: PKULAW_LAW_SEARCH_ENDPOINT, toolName: PKULAW_SEARCH_ARTICLE_TOOL, source: 'pkulaw' },
    { endpointId: PKULAW_LAW_AGG_ENDPOINT, toolName: PKULAW_SEARCH_ARTICLE_TOOL, source: 'pkulaw' },
    { endpointId: YUANDIAN_LAW_ENDPOINT, toolName: YUANDIAN_SEMANTIC_SEARCH_TOOL, source: 'yuandian' },
    { endpointId: YUANDIAN_UNIFIED_ENDPOINT, toolName: YUANDIAN_SEMANTIC_SEARCH_TOOL, source: 'yuandian' },
  ],
  search_laws: [
    { endpointId: PKULAW_LAW_KEYWORD_ENDPOINT, toolName: PKULAW_GET_LAW_LIST_TOOL, source: 'pkulaw' },
    { endpointId: PKULAW_LAW_AGG_ENDPOINT, toolName: PKULAW_GET_LAW_LIST_TOOL, source: 'pkulaw' },
    { endpointId: YUANDIAN_LAW_ENDPOINT, toolName: YUANDIAN_LAW_SEARCH_TOOL, source: 'yuandian' },
    { endpointId: YUANDIAN_UNIFIED_ENDPOINT, toolName: YUANDIAN_LAW_SEARCH_TOOL, source: 'yuandian' },
  ],
}

const LAW_SEARCH_ENDPOINT_POOL = [...new Set(Object.values(MODE_ENDPOINT_CANDIDATES).flat().map((b) => b.endpointId))]

export function buildLawArticleSourceId(key) {
  const lawKey = normalizeLawName(String(key?.lawKey ?? ''))
  if (lawKey === '' || lawKey.includes('|')) return null
  const cleanedArticleNo = String(key?.articleNo ?? '').replace(/[《》\s]/g, '')
  const articleNo = normalizeArticleNo(cleanedArticleNo).articleNo ?? cleanedArticleNo
  if (articleNo === '' || articleNo.includes('|')) return null
  const articleIndex = typeof key?.articleIndex === 'number' && Number.isFinite(key.articleIndex) ? String(key.articleIndex) : ''
  return `${LAW_ARTICLE_SOURCE_ID_PREFIX}|${lawKey}|${articleNo}|${articleIndex}`
}

export function parseLawArticleSourceId(sourceId) {
  if (typeof sourceId !== 'string' || sourceId === '') return null
  const segments = sourceId.split('|')
  if (segments.length !== 4 || segments[0] !== LAW_ARTICLE_SOURCE_ID_PREFIX || !segments[1] || !segments[2]) return null
  return { lawKey: segments[1], articleNo: segments[2] }
}

export function lawArticleKey(articleNo) {
  const raw = String(articleNo ?? '').normalize('NFKC').replace(/[《》\s]/g, '')
  if (raw === '') return ''
  const subMatch = /之(.+)$/.exec(raw)
  if (subMatch) {
    const main = chineseArticleNoToIndex(raw.slice(0, subMatch.index + 1))
    const sub = chineseArticleNoToIndex(`第${subMatch[1]}条`)
    return main === null || sub === null ? `t:${raw}` : `i:${main}-s:${sub}`
  }
  const idx = chineseArticleNoToIndex(raw)
  return idx !== null ? `i:${idx}` : `t:${normalizeArticleNo(raw).articleNo ?? raw}`
}

export const candidateBindingsForMode = (mode) => MODE_ENDPOINT_CANDIDATES[mode]
export const pickModeBinding = (mode, isAvailable) => MODE_ENDPOINT_CANDIDATES[mode].find(isAvailable)

export function buildExternalSearchInput(binding, query) {
  if (binding.source === 'yuandian') {
    if (binding.toolName === YUANDIAN_ARTICLE_DETAIL_TOOL) return { regulation_name: query.lawName, article_number: query.articleNo }
    if (binding.toolName === YUANDIAN_SEMANTIC_SEARCH_TOOL) return { query: query.keyword, limit: query.limit }
    if (binding.toolName === YUANDIAN_LAW_SEARCH_TOOL) return { regulation_name: query.lawName, top_k: query.limit }
    return {}
  }
  if (binding.toolName === PKULAW_GET_ARTICLE_TOOL) return { title: query.lawName, number: query.articleNo }
  if (binding.toolName === PKULAW_GET_LAW_ITEM_CONTENT_TOOL) return { title: query.lawName, tiao_num: chineseArticleNoToIndex(query.articleNo) ?? query.articleNo }
  if (binding.toolName === PKULAW_SEARCH_ARTICLE_TOOL) return { text: query.keyword, size: query.limit }
  if (binding.toolName === PKULAW_GET_LAW_LIST_TOOL) return { title: query.lawName }
  return {}
}

export function createArticleLookupCache(maxSize) {
  const store = new Map()
  return {
    get: (key) => store.get(key),
    set: (key, article) => {
      if (store.has(key)) store.delete(key)
      store.set(key, article)
      while (store.size > maxSize) {
        const oldest = store.keys().next()
        if (oldest.done) break
        store.delete(oldest.value)
      }
    },
    size: () => store.size,
  }
}

function withTimeout(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('external article lookup timeout')), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    promise.then((v) => { clearTimeout(timer); resolve(v) }, (e) => { clearTimeout(timer); reject(e) })
  })
}

async function resolveLookupEndpoint(deps) {
  for (const binding of candidateBindingsForMode('lookup')) {
    const tools = await deps.listEndpointTools(binding.endpointId)
    if (tools.some((c) => c.name === binding.toolName)) {
      return { binding, call: (input) => deps.callTool(binding.endpointId, binding.toolName, input, deps.signal) }
    }
  }
  for (const endpointId of LAW_SEARCH_ENDPOINT_POOL) {
    if ((await deps.listEndpointTools(endpointId)).length > 0) return { failure: '当前已启用的外部法规数据源不支持条文回查' }
  }
  return null
}

export async function resolveExternalArticleLookup(query, deps) {
  if (typeof deps.foreignLookup === 'function') {
    deps.signal?.throwIfAborted()
    const article = await deps.foreignLookup(query, deps.signal)
    deps.signal?.throwIfAborted()
    return article ? { kind: 'hit', article } : { kind: 'miss' }
  }
  const resolved = await resolveLookupEndpoint(deps)
  if (!resolved) return { kind: 'inactive' }
  if (resolved.failure) return { kind: 'failure', reason: resolved.failure }
  const { binding } = resolved
  const cacheKey = [binding.source, binding.endpointId, binding.toolName, deps.sourceVersion ?? '', deps.asOf ?? '', query.sourceId].join('|')
  const cached = deps.cache.get(cacheKey)
  if (cached) return { kind: 'hit', article: cached }
  let raw
  try {
    const input = buildExternalSearchInput(binding, { lawName: query.lawName, articleNo: query.articleNo, keyword: '', limit: 1 })
    raw = await withTimeout(resolved.call(input), deps.timeoutMs ?? ARTICLE_LOOKUP_TIMEOUT_MS)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    deps.onCallFailure?.(message)
    return { kind: 'failure', reason: message.includes('timeout') ? '外部法规数据源回查超时' : '外部法规数据源回查失败' }
  }
  const parsed = parseExternalSearchResult(raw, binding, 'lookup')
  if (!parsed.ok) return { kind: 'failure', reason: '外部法规数据源返回结构异常' }
  if (!parsed.articles[0]) return { kind: 'not_found' }
  const snapshot = { ...parsed.articles[0], collectedAt: new Date().toISOString() }
  deps.cache.set(cacheKey, snapshot)
  return { kind: 'hit', article: snapshot }
}
