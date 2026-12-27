/**
 * Juscite workspace — 联网搜索运行面（P07-W13 / K0114）。
 * AGPL-3.0 来源详见 PROVENANCE.md。public HTML 原语复用 ./web-search.js。
 */
import { WebSearchToolError, searchPublicWeb, resolveWebSearchConfig, TAVILY_SEARCH_ENDPOINT } from './web-search.js'
import {
  searchSourceUrl, statusError, isDeepSeekSearchModel, deepSeekSearchPayload,
  DeepSeekSearchCollector, nativeSearchFamily, buildNativeSearchRequest,
  NativeSearchResultCollector, piNativeSearch, nativeWebSearch,
} from './research/web-native.mjs'

export {
  isDeepSeekSearchModel, deepSeekSearchPayload, DeepSeekSearchCollector,
  nativeSearchFamily, buildNativeSearchRequest, NativeSearchResultCollector,
  piNativeSearch, nativeWebSearch,
}

const KEYCHAIN_KEYS = { brave: 'websearch.brave.api_key', tavily: 'websearch.tavily.api_key' }
const PUBLIC_ENGINES = ['bing', 'brave', 'duckduckgo', 'google']
const ALL_ENGINES = [...PUBLIC_ENGINES, 'tavily', 'native', 'mcp']
const ENGINE_LABELS = {
  bing: 'Bing 网页', brave: 'Brave 网页', duckduckgo: 'DuckDuckGo 网页', google: 'Google 网页',
  tavily: 'Tavily API', native: '模型原生搜索', mcp: 'MCP 搜索',
}
const MAX_SOURCES = 12
const SEARCH_SCOPE = {
  kind: 'public-web', label: '公开网页联网搜索', untrusted: true, notLegalAuthority: true,
  networkSummaryIsNotStatute: true,
  note: '搜索结果来自公开网页，属不可信外部内容；生成摘要为概括非原文，不等于法条原文，也不构成法律结论。本地法律库/授权案卷请走各自 owner，不混同。',
}

export async function publicWebSearch(get, provider, query, signal) {
  const response = await searchPublicWeb({ backend: provider, query, publicFetch: get, signal })
  const sources = (Array.isArray(response.sources) ? response.sources : [])
    .map((source) => ({ ...source, url: searchSourceUrl(source.url) }))
    .filter((source) => source.url)
  return { sources, usage: response.usage ?? { cost: null, costUnknown: true } }
}

export async function tavilySearch(fetchImpl, query, key, signal) {
  if (typeof fetchImpl !== 'function') throw new WebSearchToolError('unavailable', 'outbound fetch is not wired.')
  let response
  try {
    response = await fetchImpl(TAVILY_SEARCH_ENDPOINT, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: 8, search_depth: 'basic', include_answer: false, include_raw_content: false, include_usage: true }),
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw new WebSearchToolError('cancelled', 'Web search was cancelled.')
    throw new WebSearchToolError('failed', `Tavily request failed (${error?.code ?? error?.name ?? 'Error'}).`)
  }
  if (!response.ok) { await response.body?.cancel?.().catch?.(() => {}); throw statusError(response.status) }
  let data
  try { data = await response.json() } catch { throw new WebSearchToolError('invalid_response', 'Tavily returned non-JSON payload.') }
  if (!data || !Array.isArray(data.results)) throw new WebSearchToolError('invalid_response', 'Tavily response missing results array.')
  const sources = data.results.flatMap((source) => {
    const url = searchSourceUrl(source?.url)
    if (!url) return []
    const title = String(source?.title ?? '').slice(0, 300) || new URL(url).hostname
    const snippet = typeof source?.content === 'string' ? source.content.slice(0, 1500) : undefined
    return [{ url, title, ...(snippet ? { snippet } : {}) }]
  })
  return { sources, usage: { cost: null, costUnknown: true, ...(typeof data.usage?.credits === 'number' ? { credits: data.usage.credits } : {}) } }
}

async function tavilyKeyOf(deps = {}) {
  if (typeof deps.config?.tavilyApiKey === 'string' && deps.config.tavilyApiKey) return deps.config.tavilyApiKey
  if (typeof deps.tavilyApiKey === 'string' && deps.tavilyApiKey) return deps.tavilyApiKey
  try { return String((await deps.keychain?.get?.(KEYCHAIN_KEYS.tavily)) ?? '') } catch { return '' }
}

export async function availableWebSearchEngines(deps = {}) {
  const tavilyKey = await tavilyKeyOf(deps)
  let provider = 'duckduckgo'
  if (typeof deps.config?.provider === 'string' && deps.config.provider) provider = deps.config.provider
  else { try { provider = (await resolveWebSearchConfig(deps.keychain)).provider } catch { provider = 'brave' } }
  let nativeSupported = false
  try { nativeSupported = (await deps.nativeSupport?.())?.supported === true } catch { nativeSupported = false }
  let mcpFound = null
  try { mcpFound = deps.discoverMcp ? await deps.discoverMcp() : null } catch { mcpFound = null }
  const engines = [
    ...PUBLIC_ENGINES.map((id) => ({ id, label: ENGINE_LABELS[id], requiresKey: false, available: true, reason: '' })),
    { id: 'tavily', label: ENGINE_LABELS.tavily, requiresKey: true, available: Boolean(tavilyKey), reason: tavilyKey ? '' : 'not_configured' },
    { id: 'native', label: ENGINE_LABELS.native, requiresKey: false, available: nativeSupported, reason: nativeSupported ? '' : 'WEB_NATIVE_SEARCH_NOT_USED' },
    { id: 'mcp', label: ENGINE_LABELS.mcp, requiresKey: false, available: Boolean(mcpFound), reason: mcpFound ? '' : 'mcp_search_not_discovered' },
  ]
  const defaultEngine = provider === 'tavily' && tavilyKey ? 'tavily' : mcpFound ? 'mcp' : 'duckduckgo'
  return { engines, defaultEngine, provider, scope: { ...SEARCH_SCOPE } }
}

async function recordSearchOutcome({ query, engine, engineLabel, available, deps }, result) {
  const record = {
    type: 'search_executed', tool: 'workspace_web_search', query, engine,
    scope: { kind: SEARCH_SCOPE.kind, untrusted: true, notLegalAuthority: true },
    executed: result.executed === true, ok: result.ok === true, empty: result.empty === true,
    ...(result.error_code ? { error_code: result.error_code } : {}),
    resultCount: Array.isArray(result.sources) ? result.sources.length : 0,
    sources: Array.isArray(result.sources) ? result.sources.slice(0, MAX_SOURCES).map((s) => ({ url: s.url, title: s.title })) : [],
    untrusted: true, notLegalAuthority: true, at: new Date().toISOString(),
  }
  let recorded = false
  try { if (typeof deps.recordSearch === 'function') { await deps.recordSearch(record); recorded = true } } catch { recorded = false }
  return {
    ...result, engine, engineLabel, query, scope: { ...SEARCH_SCOPE },
    untrusted: true, notLegalAuthority: true, recorded, availableEngines: available.engines,
  }
}

async function runWorkspaceEngine(engine, query, input, deps) {
  if (engine === 'mcp') {
    const found = deps.discoverMcp ? await deps.discoverMcp() : null
    if (!found) throw new WebSearchToolError('mcp_search_not_found', '未发现可用的 MCP search 工具。')
    if (typeof deps.mcpInvoke !== 'function') {
      return { direct: { ok: true, executed: false, searched: false, engine: 'mcp', forwarded: false, tool: found, note: '已发现现 MCP search 工具，但未接通转发执行；未执行搜索，不宣称已搜。' } }
    }
    const value = await deps.mcpInvoke({ tool: found, query, signal: deps.signal })
    return { direct: { ok: true, executed: true, searched: true, engine: 'mcp', forwarded: true, tool: found, result: value, empty: false, sources: [], usage: { cost: null, costUnknown: true } } }
  }
  if (engine === 'tavily') {
    const key = await tavilyKeyOf(deps)
    if (!key) throw new WebSearchToolError('not_configured', 'Tavily API Key 未配置（no key），未执行搜索。')
    return { result: await tavilySearch(deps.fetchExternal, query, key, deps.signal) }
  }
  if (engine === 'native') {
    let support = null
    try { support = await deps.nativeSupport?.() } catch { support = null }
    if (!support?.supported) throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'WEB_NATIVE_SEARCH_NOT_USED: native web search is unavailable: configured provider does not declare native search support.')
    if (typeof deps.nativeSearch === 'function') {
      const raw = await deps.nativeSearch({ query, support, signal: deps.signal })
      if (!raw || raw.executed !== true) throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'WEB_NATIVE_SEARCH_NOT_USED: native search result has no executed web_search event; model text containing URLs is not a search result.')
      return { result: { sources: raw.sources ?? [], ...(raw.generatedSummary ? { generatedSummary: raw.generatedSummary } : {}), usage: raw.usage ?? { cost: null, costUnknown: true } } }
    }
    if (deps.models && input.model) return { result: await nativeWebSearch(deps.fetchExternal, deps.models, input.model, query, deps.signal) }
    throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'native web search executor is not wired.')
  }
  const get = deps.publicFetch ?? deps.fetchExternal
  if (typeof get !== 'function') throw new WebSearchToolError('unavailable', 'public web fetch is not wired.')
  return { result: await publicWebSearch(get, engine, query, deps.signal) }
}

/** P07-W13 搜索运行面（K0114）：按真实配置选引擎并执行；只报告真实执行结果。 */
export async function workspaceWebSearch(input = {}, deps = {}) {
  const query = String(input.query ?? '').trim()
  let engine = typeof (input.engine ?? input.backend) === 'string' ? String(input.engine ?? input.backend).trim() : ''
  let available
  try { available = await availableWebSearchEngines(deps) } catch { available = { engines: [], defaultEngine: 'duckduckgo', provider: 'duckduckgo', scope: { ...SEARCH_SCOPE } } }
  if (!engine) engine = available.defaultEngine
  const meta = { query, engine, engineLabel: ENGINE_LABELS[engine] ?? engine, available, deps }
  if (!query || query.length > 2000) {
    return recordSearchOutcome(meta, { ok: false, executed: false, searched: false, error_code: 'invalid_query', error: 'search query cannot be empty or longer than 2000 chars.' })
  }
  if (!ALL_ENGINES.includes(engine)) {
    return recordSearchOutcome(meta, { ok: false, executed: false, searched: false, error_code: 'unknown_engine', error: `unknown search engine: ${engine}` })
  }
  try {
    const outcome = await runWorkspaceEngine(engine, query, input, deps)
    if (outcome.direct) return recordSearchOutcome(meta, outcome.direct)
    const rawSources = Array.isArray(outcome.result.sources) ? outcome.result.sources : []
    const sources = rawSources.map((s) => {
      const url = searchSourceUrl(s?.url)
      if (!url) return null
      let host = ''
      try { host = new URL(url).hostname } catch { /* ignore */ }
      const title = String(s?.title ?? '').slice(0, 300) || host
      const snippet = typeof s?.snippet === 'string' ? s.snippet.slice(0, 1500) : undefined
      return { url, title, ...(snippet ? { snippet } : {}) }
    }).filter(Boolean).slice(0, MAX_SOURCES)
    return recordSearchOutcome(meta, {
      ok: true, executed: true, searched: true, sources, empty: sources.length === 0, truncated: sources.length < rawSources.length,
      ...(outcome.result.generatedSummary ? { generatedSummary: outcome.result.generatedSummary, summaryIsGenerated: true } : {}),
      usage: { ...(outcome.result.usage ?? {}), cost: outcome.result.usage?.cost ?? null, costUnknown: (outcome.result.usage?.cost ?? null) === null },
      note: '来源 URL 原样返回可核；摘要为生成概括非原文；搜索结果来自公开网页属不可信内容，不等于法条原文；费用/额度未知不按 0 计。',
    })
  } catch (error) {
    const code = error instanceof WebSearchToolError ? error.code : error?.name === 'TimeoutError' ? 'timeout' : error?.name === 'AbortError' ? 'cancelled' : 'failed'
    return recordSearchOutcome(meta, { ok: false, executed: false, searched: false, error_code: code, error: error instanceof Error ? error.message : String(error) })
  }
}

export const WEB_SEARCH_ENGINES = [...ALL_ENGINES]
export const WEB_SEARCH_SCOPE = { ...SEARCH_SCOPE }
