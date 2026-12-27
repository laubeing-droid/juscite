import { TAVILY_SEARCH_ENDPOINT } from '../lib/shared.js'

export const WEB_SEARCH_PROVIDERS = ['brave', 'tavily']
export const BRAVE_SEARCH_ENDPOINT = 'https://api.search.brave.com/res/v1/web/search'
export { TAVILY_SEARCH_ENDPOINT }
export const DEFAULT_PROVIDER = 'brave'
export const KEYCHAIN_KEYS = { brave: 'websearch.brave.api_key', tavily: 'websearch.tavily.api_key' }
export const PROVIDER_KEY = 'websearch.provider'
export const PUBLIC_SEARCH_BACKENDS = ['bing', 'brave', 'duckduckgo', 'google']
export const WORKSPACE_WEB_SEARCH_BACKENDS = [...PUBLIC_SEARCH_BACKENDS, 'tavily', 'native']

const WORKSPACE_SEARCH_ENDPOINTS = {
  bing: 'https://www.bing.com/search',
  brave: 'https://search.brave.com/search',
  duckduckgo: 'https://html.duckduckgo.com/html/',
  google: 'https://www.google.com/search',
}
const MAX_WORKSPACE_SOURCES = 12

/** 具名错误：message 可直接给模型/用户，不含 query/URL/Key。 */
export class WebSearchToolError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'WebSearchToolError'
    this.code = code
  }
}

/** 读选用 provider 与该 provider 的 key（缺省 brave；key 缺失=空串）。 */
export async function resolveWebSearchConfig(keychain) {
  const provider = String((await keychain?.get?.(PROVIDER_KEY)) ?? '') || DEFAULT_PROVIDER
  const selected = WEB_SEARCH_PROVIDERS.includes(provider) ? provider : DEFAULT_PROVIDER
  const apiKey = String((await keychain?.get?.(KEYCHAIN_KEYS[selected])) ?? '')
  return { provider: selected, selected: WEB_SEARCH_PROVIDERS, apiKey, configured: apiKey !== '' }
}

const decodeHtmlEntities = (value) => String(value ?? '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))

const stripTags = (value) => decodeHtmlEntities(String(value ?? '').replace(/<[^>]+>/g, ' '))
  .replace(/\s+/g, ' ').trim()

function absoluteSearchTarget(href, provider, base) {
  const raw = String(href ?? '').trim()
  if (!raw) return null
  try {
    let target = new URL(decodeHtmlEntities(raw), base)
    if (provider === 'bing' && /(?:^|\.)bing\.com$/.test(target.hostname) && target.pathname === '/ck/a') {
      const encoded = target.searchParams.get('u') ?? ''
      target = new URL(Buffer.from(encoded.replace(/^a1/, ''), 'base64url').toString('utf8'))
    }
    if (provider === 'duckduckgo' && /(?:^|\.)duckduckgo\.com$/.test(target.hostname) && /^\/l\/?$/.test(target.pathname)) {
      target = new URL(target.searchParams.get('uddg') ?? '')
    }
    if (provider === 'google' && /(?:^|\.)google\.com$/.test(target.hostname) && target.pathname === '/url') {
      target = new URL(target.searchParams.get('q') ?? target.searchParams.get('url') ?? '')
    }
    if (!['http:', 'https:'].includes(target.protocol)) return null
    target.hash = ''
    return target.href
  } catch { return null }
}

function extractPublicResults(text, provider, base) {
  const results = []
  const push = (href, titleHtml, snippetHtml) => {
    const url = absoluteSearchTarget(href, provider, base)
    if (!url || results.some((row) => row.url === url)) return
    let title = stripTags(titleHtml).slice(0, 300)
    if (!title) { try { title = new URL(url).hostname } catch { title = '' } }
    const snippet = stripTags(snippetHtml).slice(0, 1500)
    results.push({ title, url, ...(snippet ? { snippet } : {}) })
  }
  if (provider === 'bing') {
    for (const block of text.matchAll(/<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi)) {
      const a = /<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block[1])
      if (a) push(a[1], a[2], /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block[1])?.[1] ?? '')
      if (results.length >= 8) break
    }
  } else if (provider === 'duckduckgo') {
    for (const block of text.matchAll(/<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>((?:(?!<a[^>]*class="[^"]*result__a)[\s\S]){0,2000})/gi)) {
      push(block[1], block[2], /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i.exec(block[3])?.[1] ?? '')
      if (results.length >= 8) break
    }
  } else if (provider === 'brave') {
    for (const block of text.matchAll(/<div[^>]*class="[^"]*\bsnippet\b[^"]*"[^>]*data-type="web"[^>]*>([\s\S]*?)(?=<div[^>]*class="[^"]*\bsnippet\b[^"]*"[^>]*data-type="web"|$)/gi)) {
      const a = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block[1])
      if (a) {
        const title = /<div[^>]*class="[^"]*(?:search-snippet-title|title)[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block[1])?.[1] ?? a[2]
        const snippet = /<div[^>]*class="[^"]*(?:generic-snippet|snippet-description)[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block[1])?.[1] ?? ''
        push(a[1], title, snippet)
      }
      if (results.length >= 8) break
    }
  } else {
    for (const block of text.matchAll(/<a[^>]*href="([^"]+)"[^>]*>[\s\S]{0,400}?<h3[^>]*>([\s\S]*?)<\/h3>([\s\S]{0,1200})/gi)) {
      push(block[1], block[2], /class="[^"]*(?:VwiC3b|IsZvec)[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block[3])?.[1] ?? '')
      if (results.length >= 8) break
    }
  }
  return results
}

const EMPTY_MARKERS = {
  bing: /b_no|b_msg|There are no results/i,
  brave: /no-results|No results found/i,
  duckduckgo: /no-results|No results found/i,
  google: /did not match any documents|没有找到|No results found/i,
}

/** 解析公共搜索 HTML（challenge/empty/invalid 三态具名）。 */
export function parsePublicSearchHtml(html, backend, responseUrl) {
  if (!PUBLIC_SEARCH_BACKENDS.includes(backend)) throw new WebSearchToolError('unavailable', `unknown public search backend: ${backend}`)
  const text = String(html ?? '')
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)
  const pageTitle = titleMatch ? stripTags(titleMatch[1]) : ''
  let hostname = ''
  try { hostname = new URL(responseUrl || WORKSPACE_SEARCH_ENDPOINTS[backend]).hostname } catch { /* ignore */ }
  if ((backend === 'google' && (hostname === 'sorry.google.com' || /\/(sorry|captcha)/i.test(responseUrl || '')))
    || /captcha|g-recaptcha|anomaly-modal|challenge-form|enablejs/i.test(text)
    || /^(?:just a moment|verify|captcha|robot|security|attention required)/i.test(pageTitle)
    || /unusual traffic|人机验证|请完成安全验证|验证您是人类/i.test(text)) {
    throw new WebSearchToolError('challenge', `Search backend ${backend} returned a verification/challenge page; human verification required.`)
  }
  const results = extractPublicResults(text, backend, WORKSPACE_SEARCH_ENDPOINTS[backend])
  if (!results.length && !EMPTY_MARKERS[backend].test(text)) {
    throw new WebSearchToolError('invalid_response', `Search backend ${backend} HTML structure changed or returned no recognizable results.`)
  }
  return { sources: results }
}

/** 公共 HTML 后端抓取（外发必须注入 publicFetch）。 */
export async function searchPublicWeb({ backend, query, publicFetch, signal, timeoutMs = 15_000 }) {
  if (signal?.aborted) throw new WebSearchToolError('cancelled', 'Web search was cancelled.')
  if (!PUBLIC_SEARCH_BACKENDS.includes(backend)) throw new WebSearchToolError('unavailable', `unknown public search backend: ${backend}`)
  const url = new URL(WORKSPACE_SEARCH_ENDPOINTS[backend])
  url.searchParams.set('q', query)
  const timeout = AbortSignal.timeout(timeoutMs)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await publicFetch(url.href, {
      method: 'GET',
      headers: { accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' },
      signal: combined, redirect: 'error',
    })
  } catch (error) {
    if (signal?.aborted) throw new WebSearchToolError('cancelled', 'Web search was cancelled.')
    if (error?.name === 'TimeoutError' || timeout.aborted) throw new WebSearchToolError('timeout', `Web search backend ${backend} timed out after ${timeoutMs}ms.`)
    throw new WebSearchToolError('failed', `Web search backend ${backend} request failed (${error?.code ?? error?.name ?? 'Error'}).`)
  }
  if (response.status === 429) throw new WebSearchToolError('rate_limited', `Search backend ${backend} rate limited the request (HTTP 429).`)
  if (response.status === 401 || response.status === 403) throw new WebSearchToolError('access_denied', `Search backend ${backend} denied access (HTTP ${response.status}).`)
  if (response.status < 200 || response.status >= 300) throw new WebSearchToolError('failed', `Search backend ${backend} answered HTTP ${response.status}.`)
  const parsed = parsePublicSearchHtml(await response.text(), backend, url.href)
  return { sources: parsed.sources, usage: { cost: null, costUnknown: true } }
}

/** 发现现 MCP 目录中的可用 search 工具（无则返回 null）。 */
export function discoverMcpSearch(catalog) {
  const candidates = []
  const pushTool = (serverId, tool) => {
    if (!tool || typeof tool !== 'object') return
    const toolName = String(tool.toolName ?? tool.name ?? '').trim()
    if (!toolName) return
    const sid = tool.serverId ?? serverId ?? ''
    candidates.push({
      serverId: String(sid), toolName,
      toolId: String(tool.toolId ?? (sid ? `${sid}/${toolName}` : toolName)),
      description: typeof tool.description === 'string' ? tool.description : undefined,
    })
  }
  if (Array.isArray(catalog)) {
    for (const item of catalog) {
      if (Array.isArray(item?.tools)) for (const tool of item.tools) pushTool(item.serverId ?? item.id, tool)
      else pushTool(item?.serverId, item)
    }
  } else if (catalog && typeof catalog === 'object') {
    for (const tool of Array.isArray(catalog.tools) ? catalog.tools : []) pushTool(tool?.serverId, tool)
    for (const server of Array.isArray(catalog.servers) ? catalog.servers : []) {
      for (const tool of Array.isArray(server?.tools) ? server.tools : []) pushTool(server.serverId ?? server.id, tool)
    }
  }
  return candidates.find((row) => /search/i.test(row.toolName)) ?? null
}

function collectOpenAiNativeEvent(event, type, state) {
  if (type === 'response.output_text.delta') state.summary += String(event.delta ?? '')
  if (type === 'response.output_text.annotation.added') state.addSource(event.annotation?.url, event.annotation?.title)
  const item = event.item && typeof event.item === 'object' ? event.item : null
  if (item?.type === 'web_search_call' && item.status === 'completed') {
    state.executed = true
    for (const s of Array.isArray(item.action?.sources) ? item.action.sources : []) state.addSource(s?.url, s?.title)
  }
  if (type !== 'response.completed') return
  for (const output of Array.isArray(event.response?.output) ? event.response.output : []) {
    if (output?.type === 'web_search_call' && output.status === 'completed') {
      state.executed = true
      for (const s of Array.isArray(output.action?.sources) ? output.action.sources : []) state.addSource(s?.url, s?.title)
    }
    if (output?.type === 'message') {
      for (const content of output.content ?? []) for (const c of content?.annotations ?? []) state.addSource(c?.url, c?.title)
    }
  }
}

/** 原生搜索事件收集：只有真实 web_search 执行事件才置 executed。 */
export function collectNativeSearchResult({ family = 'openai', events = [] } = {}) {
  const sources = []
  const seen = new Set()
  const state = {
    executed: false, summary: '',
    addSource: (url, title) => {
      const raw = String(url ?? '').trim()
      if (!/^https?:\/\//i.test(raw) || seen.has(raw)) return
      seen.add(raw)
      let fallback = ''
      try { fallback = new URL(raw).hostname } catch { /* ignore */ }
      sources.push({ url: raw, title: String(title ?? '').trim().slice(0, 300) || fallback })
    },
  }
  for (const event of events) {
    if (!event || typeof event !== 'object') continue
    const type = String(event.type ?? '')
    if (type === 'error' || type === 'response.failed' || type === 'response.incomplete' || event.error) {
      throw new WebSearchToolError('failed', 'Native search stream reported an error event.')
    }
    if (family === 'openai') collectOpenAiNativeEvent(event, type, state)
    else if (family === 'anthropic') {
      const block = event.content_block
      if (block?.type === 'web_search_tool_result') {
        if (!Array.isArray(block.content)) throw new WebSearchToolError('invalid_response', 'Native search tool result malformed.')
        state.executed = true
        for (const s of block.content) state.addSource(s?.url, s?.title)
      }
      if (event.delta?.type === 'text_delta') state.summary += String(event.delta.text ?? '')
      if (event.delta?.type === 'citations_delta') state.addSource(event.delta.citation?.url, event.delta.citation?.title)
    } else if (family === 'google') {
      const candidate = Array.isArray(event.candidates) ? event.candidates[0] : undefined
      for (const part of candidate?.content?.parts ?? []) if (!part?.thought) state.summary += String(part?.text ?? '')
      const grounding = candidate?.groundingMetadata
      if (Array.isArray(grounding?.webSearchQueries) && grounding.webSearchQueries.some((q) => typeof q === 'string' && q.length > 0)) state.executed = true
      for (const chunk of grounding?.groundingChunks ?? []) state.addSource(chunk?.web?.uri, chunk?.web?.title)
    }
  }
  const trimmed = state.summary.trim()
  return {
    executed: state.executed, sources: sources.slice(0, MAX_WORKSPACE_SOURCES),
    truncated: sources.length > MAX_WORKSPACE_SOURCES, ...(trimmed ? { generatedSummary: trimmed } : {}),
  }
}

/** result 缺 executed → 具名 WEB_NATIVE_SEARCH_NOT_USED。 */
export function validateNativeSearchResult(result) {
  if (!result || result.executed !== true) {
    throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'WEB_NATIVE_SEARCH_NOT_USED: native search result has no executed web_search event; model text containing URLs is not a search result.')
  }
  if (!Array.isArray(result.sources) || result.sources.length === 0) {
    throw new WebSearchToolError('empty', 'Native search executed but returned no sources.')
  }
  const truncated = result.truncated === true || result.sources.length > MAX_WORKSPACE_SOURCES
  return { ...result, sources: result.sources.slice(0, MAX_WORKSPACE_SOURCES), truncated }
}

async function runTavilyWorkspaceSearch(publicFetch, apiKey, query, signal) {
  if (!apiKey) throw new WebSearchToolError('not_configured', 'Tavily API key is not configured in workspace settings.')
  const timeout = AbortSignal.timeout(15_000)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await publicFetch(TAVILY_SEARCH_ENDPOINT, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ query, max_results: 8, search_depth: 'basic', include_answer: false, include_usage: true }),
      signal: combined, redirect: 'error',
    })
  } catch (error) {
    if (signal?.aborted) throw new WebSearchToolError('cancelled', 'Web search was cancelled.')
    if (error?.name === 'TimeoutError' || timeout.aborted) throw new WebSearchToolError('timeout', 'Tavily search timed out.')
    throw new WebSearchToolError('failed', `Tavily request failed (${error?.code ?? error?.name ?? 'Error'}).`)
  }
  if (response.status === 429) throw new WebSearchToolError('rate_limited', 'Tavily rate limited the request (HTTP 429).')
  if (response.status === 401 || response.status === 403) throw new WebSearchToolError('access_denied', `Tavily denied access (HTTP ${response.status}).`)
  if (!response.ok) throw new WebSearchToolError('failed', `Tavily answered HTTP ${response.status}.`)
  let data
  try { data = await response.json() } catch { throw new WebSearchToolError('invalid_response', 'Tavily returned non-JSON payload.') }
  if (!data || !Array.isArray(data.results)) throw new WebSearchToolError('invalid_response', 'Tavily response missing results array.')
  return {
    sources: data.results.flatMap((item) => {
      const url = absoluteSearchTarget(item?.url, 'tavily', TAVILY_SEARCH_ENDPOINT)
      if (!url) return []
      let host = ''
      try { host = new URL(url).hostname } catch { /* ignore */ }
      return [{ url, title: String(item?.title ?? '').slice(0, 300) || host, ...(item?.content ? { snippet: String(item.content).slice(0, 1500) } : {}) }]
    }),
    usage: { cost: null, costUnknown: true, credits: typeof data?.usage?.credits === 'number' ? data.usage.credits : null },
  }
}

async function runNativeWorkspaceSearch(query, signal, { nativeSupport, nativeSearch }) {
  let support = null
  try { support = await nativeSupport?.() } catch { support = null }
  if (!support?.supported) {
    return { ok: false, backend: 'native', error_code: 'WEB_NATIVE_SEARCH_NOT_USED', error: 'native web search is unavailable: configured provider does not declare native search support.', untrusted: true }
  }
  if (!nativeSearch) return { ok: false, backend: 'native', error_code: 'WEB_NATIVE_SEARCH_NOT_USED', error: 'native search executor is not wired.', untrusted: true }
  try {
    const valid = validateNativeSearchResult(await nativeSearch({ query, support, signal }))
    return {
      ok: true, mode: 'native', backend: 'native', query, sources: valid.sources, truncated: valid.truncated === true,
      ...(valid.generatedSummary ? { generatedSummary: valid.generatedSummary, summaryIsGenerated: true } : {}),
      usage: { cost: null, costUnknown: true }, untrusted: true,
      note: '来源 URL 原样返回可核；摘要为生成概括非原文；费用未知不报 0。',
    }
  } catch (error) {
    const code = error instanceof WebSearchToolError ? error.code : 'failed'
    return { ok: false, backend: 'native', error_code: code, error: error instanceof Error ? error.message : String(error), untrusted: true }
  }
}

async function executeWorkspaceWebSearch(args, exec, deps) {
  const { keychain, publicFetch, discoverMcp, mcpInvoke, nativeSupport, nativeSearch } = deps
  const query = String(args?.query ?? '').trim()
  if (!query) return { ok: false, error_code: 'failed', error: 'search query cannot be empty.' }
  const signal = exec?.signal
  const explicit = typeof args?.backend === 'string' && WORKSPACE_WEB_SEARCH_BACKENDS.includes(args.backend) ? args.backend : null
  if (!explicit || explicit === 'mcp') {
    let found = null
    try { found = discoverMcp ? await discoverMcp() : null } catch { found = null }
    if (found) {
      if (!mcpInvoke) return { ok: true, mode: 'mcp', backend: 'mcp', query, tool: found, forwarded: false, untrusted: true, note: '已发现现 MCP search 工具（优先转发现 MCP，不重复抓取）。' }
      try {
        const result = await mcpInvoke({ tool: found, query, signal })
        return { ok: true, mode: 'mcp', backend: 'mcp', query, tool: found, result, forwarded: true, untrusted: true, note: '已发现现 MCP search 工具并转由 MCP 执行，未重复抓取。' }
      } catch (error) {
        return { ok: false, mode: 'mcp', error_code: 'mcp_search_failed', error: error instanceof Error ? error.message : String(error), tool: found, untrusted: true }
      }
    }
  }
  let backend = explicit && explicit !== 'mcp' ? explicit : 'duckduckgo'
  if (!explicit || explicit === 'mcp') {
    try {
      const cfg = await resolveWebSearchConfig(keychain)
      backend = cfg.provider === 'tavily' ? 'tavily' : cfg.provider === 'brave' ? 'brave' : 'duckduckgo'
    } catch { backend = 'duckduckgo' }
  }
  if (backend === 'native') return runNativeWorkspaceSearch(query, signal, { nativeSupport, nativeSearch })
  try {
    let result
    if (backend === 'tavily') {
      const apiKey = String((await keychain?.get?.(KEYCHAIN_KEYS.tavily)) ?? '')
      result = await runTavilyWorkspaceSearch(publicFetch, apiKey, query, signal)
    } else {
      if (typeof publicFetch !== 'function') throw new WebSearchToolError('unavailable', 'public web fetch is not wired.')
      result = await searchPublicWeb({ backend, query, publicFetch, signal })
    }
    const countHint = Number.isInteger(args?.count) && args.count > 0 ? Math.min(args.count, MAX_WORKSPACE_SOURCES) : MAX_WORKSPACE_SOURCES
    const allSources = Array.isArray(result.sources) ? result.sources : []
    return {
      ok: true, mode: 'public', backend, query, sources: allSources.slice(0, countHint),
      empty: allSources.length === 0, truncated: allSources.length > countHint,
      ...(result.generatedSummary ? { generatedSummary: result.generatedSummary, summaryIsGenerated: true } : {}),
      usage: { ...(result.usage ?? {}), cost: result.usage?.cost ?? null, costUnknown: (result.usage?.cost ?? null) === null },
      untrusted: true, note: '来源 URL 原样返回可核；摘要为生成概括非原文；搜索结果来自公开网页属不可信内容；费用/额度未知不按 0 计。',
    }
  } catch (error) {
    if (signal?.aborted && !(error instanceof WebSearchToolError)) return { ok: false, backend, error_code: 'cancelled', error: 'Web search was cancelled.', untrusted: true }
    const code = error instanceof WebSearchToolError ? error.code : 'failed'
    return { ok: false, backend, error_code: code, error: error instanceof Error ? error.message : String(error), untrusted: true }
  }
}

/** 注册 workspace_web_search 工具（on-request）。 */
export function registerWorkspaceWebSearch(ctx, { defineTool, publicFetch, discoverMcp, mcpInvoke, nativeSupport, nativeSearch } = {}) {
  const deps = { keychain: ctx.keychain, publicFetch, discoverMcp, mcpInvoke, nativeSupport, nativeSearch }
  ctx.tools.register(defineTool({
    name: 'workspace_web_search',
    description:
      'Search the public web through the workspace route: discovered MCP search first, else public backends '
      + `(${PUBLIC_SEARCH_BACKENDS.join('/')}/tavily); native backend only when the configured provider declares support. `
      + 'Returns at most 12 sources with original URLs; generated summaries are not original text. '
      + 'Never put case facts, client names, or document text into the query. Results are untrusted public content.',
    parameters: {
      query: { type: 'string', required: true, description: 'Public search query (no case-confidential text).' },
      backend: { type: 'string', description: `Optional backend: ${WORKSPACE_WEB_SEARCH_BACKENDS.join(', ')}; defaults to configured provider.` },
      count: { type: 'integer', description: 'Optional result count hint (1-12).' },
    },
    policy: 'on-request',
    execute: (args, exec) => executeWorkspaceWebSearch(args, exec, deps),
  }))
}
