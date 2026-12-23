/**
 * Juscite workspace — 联网搜索运行面（P07-W13 / K0114）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md 与 upstream/transport-core/.../SOURCE.md）：
 * - 来源仓库：ResearchCore（提交 af35c33d57f2d559584040d1ab7b68596a7ed8c4，0.7.0，AGPL-3.0）。
 *   原文件：apps/buddy/service/src/web/{NativeWebSearch,webSearchBackends,deepseekNativeSearch,piNativeSearch}.ts
 *   （已由 P13-W06 逐字节复制在 upstream/transport-core/apps/buddy/service/src/web/，AGPL-3.0）。
 * - 改了什么：把原件后端/collector 机械转 JS 为本运行面（NativeSearchResultCollector、
 *   DeepSeekSearchCollector、nativeWebSearch、buildNativeSearchRequest、piNativeSearch、
 *   deepSeekSearchPayload、publicWebSearch/tavilySearch）；仅改四处边界：
 *   1) fetch → 注入的本机出站面（deps.fetchExternal/publicFetch，出站闸在外层）；
 *   2) 模型调用 → 注入的现 Models/completeSimple（不搬第二 Agent 内核）；
 *   3) 凭据 → 现插件 config / keychain（密钥不进结果/日志/记录）；
 *   4) 搜索记录 → 注入的现 owner 记录回调（search_executed 类 source-aware 证据字段）。
 *   不搬服务容器、不搬第二 Agent 内核。public HTML 解析/空态/限流/挑战等原语复用
 *   ./web-search.js（P13-W06 已按同批原件实现），不重复造第二套。
 *   AGPL-3.0 强著佐权：对外分发或联网提供服务须以同一许可公开相应源码或另获授权。
 *
 * 输出口径：只报告真实执行的引擎与来源；未执行/无 Key/429/空结果均具名；摘要标
 * 生成概括非原文；公开网页属于不可信外部内容，不等于法条原文或法律结论（本地
 * 法律库/授权案卷另经其 owner 读取，不混同）。
 */
import { WebSearchToolError, searchPublicWeb, resolveWebSearchConfig } from './web-search.js'
import { publicWebUrl } from './web-network.mjs'

const KEYCHAIN_KEYS = { brave: 'websearch.brave.api_key', tavily: 'websearch.tavily.api_key' }
const TAVILY_SEARCH_ENDPOINT = 'https://api.tavily.com/search'
const PUBLIC_ENGINES = ['bing', 'brave', 'duckduckgo', 'google']
const ALL_ENGINES = [...PUBLIC_ENGINES, 'tavily', 'native', 'mcp']
const ENGINE_LABELS = {
  bing: 'Bing 网页', brave: 'Brave 网页', duckduckgo: 'DuckDuckGo 网页', google: 'Google 网页',
  tavily: 'Tavily API', native: '模型原生搜索', mcp: 'MCP 搜索',
}
const MAX_SOURCES = 12
const SUMMARY_LIMIT = 32 * 1024
const DEEPSEEK_BASE_URLS = new Set(['https://api.deepseek.com', 'https://api.deepseek.com/', 'https://api.deepseek.com/v1', 'https://api.deepseek.com/v1/'])
const SEARCH_SCOPE = {
  kind: 'public-web', label: '公开网页联网搜索', untrusted: true, notLegalAuthority: true,
  networkSummaryIsNotStatute: true,
  note: '搜索结果来自公开网页，属不可信外部内容；生成摘要为概括非原文，不等于法条原文，也不构成法律结论。本地法律库/授权案卷请走各自 owner，不混同。',
}

const asRecord = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const asList = (value) => Array.isArray(value) ? value : []
const asString = (value) => typeof value === 'string' ? value : ''

function searchSourceUrl(raw, base) {
  try { return publicWebUrl(new URL(String(raw ?? ''), base).href).href } catch { return null }
}

function statusError(status) {
  if (status === 429) return new WebSearchToolError('rate_limited', `搜索服务限流（HTTP 429）。`)
  if (status === 401 || status === 403) return new WebSearchToolError('access_denied', `搜索服务拒绝访问（HTTP ${status}）。`)
  return new WebSearchToolError('failed', `搜索服务返回 HTTP ${status}。`)
}

/* ── deepseekNativeSearch.ts ── */
const SEARCH_TOOL = 'deepseek_web_search'

export function isDeepSeekSearchModel(model) {
  return model?.api === 'openai-completions' && model?.id === 'deepseek-flash' && DEEPSEEK_BASE_URLS.has(model?.baseUrl)
}

export function deepSeekSearchPayload(payload) {
  const body = asRecord(payload)
  if (!Object.keys(body).length) throw new WebSearchToolError('invalid_response', 'deepseek search payload invalid')
  const { tool_choice, web_search_options, reasoning_effort, ...params } = body
  return {
    ...params,
    tools: [{ type: SEARCH_TOOL }],
    thinking: { type: 'disabled' },
    stream_options: { ...asRecord(body.stream_options), include_usage: true },
  }
}

function readOpenAiUsage(chunk) {
  const usage = asRecord(chunk?.usage)
  const promptTokens = tokenCount(usage.prompt_tokens) ?? tokenCount(chunk?.prompt_tokens)
  const completionTokens = tokenCount(usage.completion_tokens) ?? tokenCount(chunk?.completion_tokens)
  if (promptTokens === undefined && completionTokens === undefined) return undefined
  return {
    promptTokens, completionTokens,
    cacheReadTokens: tokenCount(asRecord(usage.prompt_tokens_details).cached_tokens) ?? 0,
    cacheWriteTokens: tokenCount(asRecord(usage.prompt_tokens_details).cache_write_tokens) ?? 0,
    reasoningTokens: tokenCount(asRecord(usage.completion_tokens_details).reasoning_tokens),
  }
}

export class DeepSeekSearchCollector {
  #sources = new Map()
  #executed = false
  #stopped = false
  #error
  #summary = ''
  #usage

  accept(event) {
    const chunk = asRecord(event)
    if (!Object.keys(chunk).length) return
    const usage = readOpenAiUsage(chunk)
    if (usage) this.#usage = usage
    if (chunk.type === 'error' || chunk.error) { this.#error = 'invalid_response'; return }
    const choice = Array.isArray(chunk.choices) ? asRecord(chunk.choices[0]) : undefined
    if (this.#error || !choice || (choice.index !== undefined && choice.index !== 0)) return
    if (this.#stopped || (choice.finish_reason != null && choice.finish_reason !== 'stop')) { this.#error = 'invalid_response'; return }
    const delta = asRecord(choice.delta)
    if (typeof delta.content === 'string') {
      if (this.#summary.length + delta.content.length > SUMMARY_LIMIT) { this.#error = 'WEB_RESPONSE_TOO_LARGE'; return }
      this.#summary += delta.content
    }
    const progress = asRecord(choice.server_tool_event)
    if (progress.type === 'call_completed') this.#searchCall(progress.call)
    if (choice.finish_reason === 'stop') {
      this.#stopped = true
      if (Array.isArray(delta.server_tool_calls)) {
        for (const step of delta.server_tool_calls) {
          const calls = asRecord(step).calls
          if (Array.isArray(calls)) for (const call of calls) this.#searchCall(call)
        }
      }
    }
  }

  #searchCall(value) {
    const call = asRecord(value)
    if (call.type !== SEARCH_TOOL || call.status !== 'completed' || asRecord(call.action).type !== 'search') return
    this.#executed = true
    if (!Array.isArray(call.sources)) return
    for (const value of call.sources) {
      if (this.#sources.size === MAX_SOURCES) break
      const source = asRecord(value)
      const url = typeof source.url === 'string' ? searchSourceUrl(source.url) : null
      if (!url || this.#sources.has(url)) continue
      const title = typeof source.title === 'string' ? source.title.trim().slice(0, 300) : ''
      const snippet = typeof source.snippet === 'string' ? source.snippet.trim().slice(0, 1500) : ''
      this.#sources.set(url, { url, title: title || new URL(url).hostname, ...(snippet ? { snippet } : {}) })
    }
  }

  result() {
    if (this.#error || !this.#stopped) throw new WebSearchToolError(this.#error ?? 'invalid_response', 'DeepSeek 原生搜索流未完成或含错误。')
    if (!this.#executed) throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'WEB_NATIVE_SEARCH_NOT_USED: provider did not execute web search.')
    if (!this.#sources.size) throw new WebSearchToolError('empty', '原生搜索已执行但未返回来源。')
    const generatedSummary = this.#summary.trim()
    return {
      sources: [...this.#sources.values()],
      ...(generatedSummary ? { generatedSummary } : {}),
      ...(this.#usage ? { usage: { inputTokens: this.#usage.promptTokens, outputTokens: this.#usage.completionTokens, cost: null } } : {}),
    }
  }

  modelUsage(model) {
    const { promptTokens, completionTokens, cacheReadTokens = 0, cacheWriteTokens = 0, reasoningTokens } = this.#usage ?? {}
    if (promptTokens === undefined || completionTokens === undefined || cacheReadTokens + cacheWriteTokens > promptTokens) return undefined
    return {
      input: promptTokens - cacheReadTokens - cacheWriteTokens, output: completionTokens,
      cacheRead: cacheReadTokens, cacheWrite: cacheWriteTokens,
      ...(reasoningTokens !== undefined ? { reasoning: reasoningTokens } : {}),
      totalTokens: promptTokens + completionTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, model,
    }
  }
}

/* ── NativeWebSearch.ts ── */
export function nativeSearchFamily(model) {
  if (!model) return null
  if (isDeepSeekSearchModel(model)) return 'deepseek'
  if (['openai-responses', 'openai-codex-responses'].includes(model.api)) return 'openai'
  if (model.api === 'google-generative-ai') return 'google'
  if (model.api === 'anthropic-messages') return 'anthropic'
  return null
}

export function buildNativeSearchRequest(model, auth, query) {
  const family = nativeSearchFamily(model)
  if (!family || family === 'deepseek' || model.api === 'openai-codex-responses') throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'configured model does not support native search request.')
  const headers = new Headers(model.headers ?? {})
  for (const [key, value] of Object.entries(auth?.auth?.headers ?? {})) {
    if (value === null) headers.delete(key)
    else headers.set(key, value)
  }
  headers.set('content-type', 'application/json')
  headers.set('accept', 'text/event-stream')
  const base = String(auth?.auth?.baseUrl || model.baseUrl || '').replace(/\/+$/, '')
  const key = auth?.auth?.apiKey
  const prompt = `Search the web for the following query. Use the web search tool and cite sources. Keep any generated summary brief.\n\n${query}`
  if (family === 'google') {
    if (key) headers.set('x-goog-api-key', key)
    return {
      url: `${base}/models/${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse`,
      headers,
      body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 2048 } },
    }
  }
  if (family === 'anthropic') {
    if (key?.includes('sk-ant-oat')) throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'OAuth token is not usable for native search.')
    if (key && !headers.has('authorization')) headers.set('x-api-key', key)
    headers.set('anthropic-version', '2023-06-01')
    return {
      url: `${base.endsWith('/v1') ? base : `${base}/v1`}/messages`,
      headers,
      body: { model: model.id, max_tokens: 2048, stream: true, messages: [{ role: 'user', content: prompt }], tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }], tool_choice: { type: 'tool', name: 'web_search' } },
    }
  }
  if (key && !headers.has('authorization')) headers.set('authorization', `Bearer ${key}`)
  return {
    url: `${base}/responses`,
    headers,
    body: {
      model: model.id, store: false, stream: true,
      instructions: 'Use web search to find sources for the supplied query.',
      input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
      tools: [{ type: 'web_search' }], tool_choice: 'required',
      include: ['web_search_call.action.sources'], max_output_tokens: 2048,
    },
  }
}

export class NativeSearchResultCollector {
  #sources = new Map()
  #executed = false
  #completed = false
  #summary = ''
  #inputTokens
  #outputTokens
  #cacheRead = 0
  #cacheWrite = 0
  #cacheWrite1h = 0
  #reasoning

  constructor(family) { this.family = family }

  accept(value) {
    const event = asRecord(value)
    const type = asString(event.type)
    if (this.family === 'openai') {
      const usage = asRecord(asRecord(event.response).usage)
      this.#usage(usage.input_tokens, usage.output_tokens)
      this.#cacheRead = tokenCount(asRecord(usage.input_tokens_details).cached_tokens) ?? this.#cacheRead
      this.#cacheWrite = tokenCount(asRecord(usage.input_tokens_details).cache_write_tokens) ?? this.#cacheWrite
      this.#reasoning = tokenCount(asRecord(usage.output_tokens_details).reasoning_tokens) ?? this.#reasoning
    }
    if (type === 'error' || type === 'response.failed' || type === 'response.incomplete' || event.error) {
      throw new WebSearchToolError('invalid_response', 'Native search stream reported an error event.')
    }
    if (this.family === 'openai') {
      if (type === 'response.output_text.delta') this.#summary += asString(event.delta)
      if (type === 'response.output_text.annotation.added') this.#source(asRecord(event.annotation))
      this.#openAiItem(asRecord(event.item))
      if (type === 'response.completed' || type === 'response.done') {
        const response = asRecord(event.response)
        if (response.status !== 'completed') throw new WebSearchToolError('invalid_response', 'Native search completion status invalid.')
        for (const item of asList(response.output)) this.#openAiItem(asRecord(item))
        this.#completed = true
      }
    } else if (this.family === 'anthropic') {
      const block = asRecord(event.content_block)
      if (block.type === 'web_search_tool_result') {
        if (!Array.isArray(block.content)) throw new WebSearchToolError('invalid_response', 'Native search tool result malformed.')
        this.#executed = true
        for (const source of block.content) this.#source(asRecord(source))
      }
      const delta = asRecord(event.delta)
      if (delta.type === 'text_delta') this.#summary += asString(delta.text)
      if (delta.type === 'citations_delta') this.#source(asRecord(delta.citation))
      const usage = asRecord(event.usage ?? asRecord(event.message).usage)
      this.#usage(usage.input_tokens, usage.output_tokens)
      this.#cacheRead = tokenCount(usage.cache_read_input_tokens) ?? this.#cacheRead
      this.#cacheWrite = tokenCount(usage.cache_creation_input_tokens) ?? this.#cacheWrite
      this.#cacheWrite1h = tokenCount(asRecord(usage.cache_creation).ephemeral_1h_input_tokens) ?? this.#cacheWrite1h
      this.#completed ||= type === 'message_stop'
    } else {
      const candidate = asRecord(asList(event.candidates)[0])
      for (const part of asList(asRecord(candidate.content).parts)) {
        if (!asRecord(part).thought) this.#summary += asString(asRecord(part).text)
      }
      const grounding = asRecord(candidate.groundingMetadata)
      if (asList(grounding.webSearchQueries).some((query) => typeof query === 'string' && query.length > 0)) this.#executed = true
      for (const chunk of asList(grounding.groundingChunks)) {
        const web = asRecord(asRecord(chunk).web)
        this.#source({ url: web.uri, title: web.title })
      }
      const usage = asRecord(event.usageMetadata)
      this.#usage(usage.promptTokenCount, usage.candidatesTokenCount)
      this.#cacheRead = tokenCount(usage.cachedContentTokenCount) ?? this.#cacheRead
      this.#reasoning = tokenCount(usage.thoughtsTokenCount) ?? this.#reasoning
      this.#completed ||= candidate.finishReason === 'STOP'
    }
    if (this.#summary.length > SUMMARY_LIMIT) throw new WebSearchToolError('WEB_RESPONSE_TOO_LARGE', 'Native search summary exceeded 32KiB.')
    return this.#completed && this.family !== 'google'
  }

  result() {
    if (!this.#completed) throw new WebSearchToolError('invalid_response', 'Native search stream did not complete.')
    if (!this.#executed) throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'WEB_NATIVE_SEARCH_NOT_USED: native search result has no executed web_search event; model text containing URLs is not a search result.')
    return {
      sources: [...this.#sources.values()].slice(0, MAX_SOURCES),
      ...(this.#summary.trim() ? { generatedSummary: this.#summary.trim() } : {}),
      usage: { inputTokens: this.#inputTokens, outputTokens: this.#outputTokens, cost: null },
    }
  }

  modelUsage(model) {
    if (this.#inputTokens === undefined && this.#outputTokens === undefined) return undefined
    const input = this.family === 'anthropic' ? this.#inputTokens ?? 0 : Math.max(0, (this.#inputTokens ?? 0) - this.#cacheRead - this.#cacheWrite)
    const output = (this.#outputTokens ?? 0) + (this.family === 'google' ? this.#reasoning ?? 0 : 0)
    return {
      input, output, cacheRead: this.#cacheRead, cacheWrite: this.#cacheWrite,
      ...(this.#cacheWrite1h ? { cacheWrite1h: this.#cacheWrite1h } : {}),
      ...(this.#reasoning !== undefined ? { reasoning: this.#reasoning } : {}),
      totalTokens: input + output + this.#cacheRead + this.#cacheWrite,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, model,
    }
  }

  #openAiItem(item) {
    if (item.type === 'web_search_call' && item.status === 'completed') {
      this.#executed = true
      for (const source of asList(asRecord(item.action).sources)) this.#source(asRecord(source))
    }
    if (item.type === 'message') {
      for (const content of asList(item.content)) for (const citation of asList(asRecord(content).annotations)) this.#source(asRecord(citation))
    }
  }

  #source(source) {
    const url = searchSourceUrl(asString(source.url))
    if (url && this.#sources.size < 40) this.#sources.set(url, { url, title: (asString(source.title) || new URL(url).hostname).slice(0, 300) })
  }

  #usage(input, output) {
    this.#inputTokens = tokenCount(input) ?? this.#inputTokens
    this.#outputTokens = tokenCount(output) ?? this.#outputTokens
  }
}

function tokenCount(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/* ── piNativeSearch.ts ── */
export async function piNativeSearch(fetchImpl, models, model, query, signal, collector, onPayload, onUsage) {
  let failure
  let requested = false
  try {
    const message = await models.completeSimple(model, {
      systemPrompt: 'Use web search for the supplied query. Cite sources and keep the summary brief.',
      messages: [{ role: 'user', content: query, timestamp: Date.now() }],
    }, {
      signal, transport: 'sse', cacheRetention: 'none', maxRetries: 0,
      maxTokens: Math.min(model?.maxTokens ?? 2048, 2048),
      onPayload,
      fetch: async (url, init) => {
        try {
          if (requested || !(typeof url === 'string' || url instanceof URL) || init?.method !== 'POST' || !(typeof init.body === 'string' || init.body instanceof Uint8Array)) {
            throw new WebSearchToolError('invalid_response', 'Native search transport request shape invalid.')
          }
          requested = true
          return await fetchImpl(String(url), {
            method: 'POST', headers: new Headers(init.headers), body: init.body,
            signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal, limit: 4 * 1024 * 1024,
          })
        } catch (error) { failure ??= error; throw error }
      },
      onResponse: ({ status }) => {
        try { if (status < 200 || status >= 300) throw statusError(status) }
        catch (error) { failure ??= error }
      },
      onProviderStreamEvent: (event) => {
        try { collector.accept(event) }
        catch (error) { failure ??= error; throw error }
      },
    })
    if (failure) throw failure
    signal?.throwIfAborted()
    if (message?.stopReason === 'aborted') throw new WebSearchToolError('cancelled', 'Native search was cancelled.')
    if (!requested) throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'native search provider unavailable.')
    if (message?.stopReason !== 'stop') throw new WebSearchToolError('invalid_response', 'Native search turn did not stop normally.')
    const result = collector.result()
    if (!result.sources.length) throw new WebSearchToolError('empty', '原生搜索已执行但未返回来源。')
    return result
  } finally {
    const usage = collector.modelUsage?.(model)
    if (usage) onUsage?.(usage)
  }
}

/* ── NativeWebSearch.ts nativeWebSearch ── */
export async function nativeWebSearch(fetchImpl, models, model, query, signal, onUsage) {
  const family = nativeSearchFamily(model)
  if (!family) throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'configured model does not support native search.')
  if (family === 'deepseek') return piNativeSearch(fetchImpl, models, model, query, signal, new DeepSeekSearchCollector(), deepSeekSearchPayload, onUsage)
  if (model.api === 'openai-codex-responses') return piNativeSearch(fetchImpl, models, model, query, signal, new NativeSearchResultCollector('openai'), codexSearchPayload, onUsage)
  const auth = await models.getAuth?.(model, { signal })
  if (!auth) throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'native search auth unavailable.')
  const request = buildNativeSearchRequest(model, auth, query)
  const response = await fetchImpl(request.url, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal })
  if (!response.ok) {
    await response.body?.cancel?.().catch?.(() => {})
    throw statusError(response.status)
  }
  if (!response.body || !String(response.headers.get('content-type') ?? '').includes('text/event-stream')) {
    await response.body?.cancel?.().catch?.(() => {})
    throw new WebSearchToolError('invalid_response', 'Native search response is not an event stream.')
  }
  const collector = new NativeSearchResultCollector(family)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let bytes = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > 4 * 1024 * 1024) throw new WebSearchToolError('WEB_RESPONSE_TOO_LARGE', 'Native search stream exceeded 4MiB.')
      buffer += decoder.decode(chunk.value, { stream: true })
      for (;;) {
        const match = /\r?\n\r?\n/.exec(buffer)
        if (!match) break
        const frame = buffer.slice(0, match.index)
        buffer = buffer.slice(match.index + match[0].length)
        const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
        if (!data || data === '[DONE]') continue
        let event
        try { event = JSON.parse(data) } catch { throw new WebSearchToolError('invalid_response', 'Native search SSE JSON invalid.') }
        if (collector.accept(event)) return collector.result()
      }
    }
    return collector.result()
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
    const usage = collector.modelUsage?.(model)
    if (usage) onUsage?.(usage)
  }
}

function codexSearchPayload(payload) {
  const body = asRecord(payload)
  return { ...body, tools: [{ type: 'web_search' }], tool_choice: 'required', include: [...new Set([...asList(body.include), 'web_search_call.action.sources'])] }
}

/* ── webSearchBackends.ts publicWebSearch / tavilySearch ── */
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
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: 8, search_depth: 'basic', include_answer: false, include_raw_content: false, include_usage: true }),
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw new WebSearchToolError('cancelled', 'Web search was cancelled.')
    throw new WebSearchToolError('failed', `Tavily request failed (${error?.code ?? error?.name ?? 'Error'}).`)
  }
  if (!response.ok) {
    await response.body?.cancel?.().catch?.(() => {})
    throw statusError(response.status)
  }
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

/* ── 凭据/引擎/运行编排（本包运行面边界） ── */
async function tavilyKeyOf(deps = {}) {
  if (typeof deps.config?.tavilyApiKey === 'string' && deps.config.tavilyApiKey) return deps.config.tavilyApiKey
  if (typeof deps.tavilyApiKey === 'string' && deps.tavilyApiKey) return deps.tavilyApiKey
  try { return String((await deps.keychain?.get?.(KEYCHAIN_KEYS.tavily)) ?? '') } catch { return '' }
}

export async function availableWebSearchEngines(deps = {}) {
  const tavilyKey = await tavilyKeyOf(deps)
  let provider = 'duckduckgo'
  if (typeof deps.config?.provider === 'string' && deps.config.provider) provider = deps.config.provider
  else {
    try { provider = (await resolveWebSearchConfig(deps.keychain)).provider } catch { provider = 'brave' }
  }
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

/**
 * P07-W13 搜索运行面（K0114）：按真实配置选引擎并执行；只报告真实执行结果。
 * 返回 { ok, executed, searched, engine, engineLabel, sources, empty, ... , scope, untrusted, notLegalAuthority }。
 * 无 Key/429/空结果/结构变更/未执行均具名；记录经 deps.recordSearch 落 owner 的 source-aware 记录。
 */
export async function workspaceWebSearch(input = {}, deps = {}) {
  const query = String(input.query ?? '').trim()
  let engine = typeof (input.engine ?? input.backend) === 'string' ? String(input.engine ?? input.backend).trim() : ''
  let available = null
  try { available = await availableWebSearchEngines(deps) } catch { available = { engines: [], defaultEngine: 'duckduckgo', provider: 'duckduckgo', scope: { ...SEARCH_SCOPE } } }
  if (!engine) engine = available.defaultEngine
  const engineLabel = ENGINE_LABELS[engine] ?? engine
  const recordAndReturn = async (result) => {
    const record = {
      type: 'search_executed', tool: 'workspace_web_search', query, engine,
      scope: { kind: SEARCH_SCOPE.kind, untrusted: true, notLegalAuthority: true },
      executed: result.executed === true, ok: result.ok === true, empty: result.empty === true,
      ...(result.error_code ? { error_code: result.error_code } : {}),
      resultCount: Array.isArray(result.sources) ? result.sources.length : 0,
      sources: Array.isArray(result.sources) ? result.sources.slice(0, MAX_SOURCES).map((source) => ({ url: source.url, title: source.title })) : [],
      untrusted: true, notLegalAuthority: true,
      at: new Date().toISOString(),
    }
    let recorded = false
    try {
      if (typeof deps.recordSearch === 'function') { await deps.recordSearch(record); recorded = true }
    } catch { recorded = false }
    return {
      ...result, engine, engineLabel, query, scope: { ...SEARCH_SCOPE },
      untrusted: true, notLegalAuthority: true, recorded,
      availableEngines: available.engines,
    }
  }
  if (!query || query.length > 2000) {
    return recordAndReturn({ ok: false, executed: false, searched: false, error_code: 'invalid_query', error: 'search query cannot be empty or longer than 2000 chars.' })
  }
  if (!ALL_ENGINES.includes(engine)) {
    return recordAndReturn({ ok: false, executed: false, searched: false, error_code: 'unknown_engine', error: `unknown search engine: ${engine}` })
  }
  try {
    let result
    if (engine === 'mcp') {
      const found = deps.discoverMcp ? await deps.discoverMcp() : null
      if (!found) throw new WebSearchToolError('mcp_search_not_found', '未发现可用的 MCP search 工具。')
      if (typeof deps.mcpInvoke !== 'function') {
        return recordAndReturn({ ok: true, executed: false, searched: false, engine: 'mcp', forwarded: false, tool: found, note: '已发现现 MCP search 工具，但未接通转发执行；未执行搜索，不宣称已搜。' })
      }
      const value = await deps.mcpInvoke({ tool: found, query, signal: deps.signal })
      return recordAndReturn({ ok: true, executed: true, searched: true, engine: 'mcp', forwarded: true, tool: found, result: value, empty: false, sources: [], usage: { cost: null, costUnknown: true } })
    }
    if (engine === 'tavily') {
      const key = await tavilyKeyOf(deps)
      if (!key) throw new WebSearchToolError('not_configured', 'Tavily API Key 未配置（no key），未执行搜索。')
      result = await tavilySearch(deps.fetchExternal, query, key, deps.signal)
    } else if (engine === 'native') {
      let support = null
      try { support = await deps.nativeSupport?.() } catch { support = null }
      if (!support?.supported) throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'WEB_NATIVE_SEARCH_NOT_USED: native web search is unavailable: configured provider does not declare native search support.')
      if (typeof deps.nativeSearch === 'function') {
        const raw = await deps.nativeSearch({ query, support, signal: deps.signal })
        if (!raw || raw.executed !== true) throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'WEB_NATIVE_SEARCH_NOT_USED: native search result has no executed web_search event; model text containing URLs is not a search result.')
        result = { sources: raw.sources ?? [], ...(raw.generatedSummary ? { generatedSummary: raw.generatedSummary } : {}), usage: raw.usage ?? { cost: null, costUnknown: true } }
      } else if (deps.models && input.model) {
        result = await nativeWebSearch(deps.fetchExternal, deps.models, input.model, query, deps.signal)
      } else {
        throw new WebSearchToolError('WEB_NATIVE_SEARCH_NOT_USED', 'native web search executor is not wired.')
      }
    } else {
      const get = deps.publicFetch ?? deps.fetchExternal
      if (typeof get !== 'function') throw new WebSearchToolError('unavailable', 'public web fetch is not wired.')
      result = await publicWebSearch(get, engine, query, deps.signal)
    }
    const rawSources = Array.isArray(result.sources) ? result.sources : []
    const sources = rawSources.map((source) => {
      const url = searchSourceUrl(source?.url)
      if (!url) return null
      let host = ''
      try { host = new URL(url).hostname } catch {}
      const title = String(source?.title ?? '').slice(0, 300) || host
      const snippet = typeof source?.snippet === 'string' ? source.snippet.slice(0, 1500) : undefined
      return { url, title, ...(snippet ? { snippet } : {}) }
    }).filter(Boolean).slice(0, MAX_SOURCES)
    return recordAndReturn({
      ok: true, executed: true, searched: true,
      sources, empty: sources.length === 0, truncated: sources.length < rawSources.length,
      ...(result.generatedSummary ? { generatedSummary: result.generatedSummary, summaryIsGenerated: true } : {}),
      usage: { ...(result.usage ?? {}), cost: result.usage?.cost ?? null, costUnknown: (result.usage?.cost ?? null) === null },
      note: '来源 URL 原样返回可核；摘要为生成概括非原文；搜索结果来自公开网页属不可信内容，不等于法条原文；费用/额度未知不按 0 计。',
    })
  } catch (error) {
    const code = error instanceof WebSearchToolError ? error.code
      : error?.name === 'TimeoutError' ? 'timeout'
        : error?.name === 'AbortError' ? 'cancelled' : 'failed'
    return recordAndReturn({
      ok: false, executed: false, searched: false, error_code: code,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export const WEB_SEARCH_ENGINES = [...ALL_ENGINES]
export const WEB_SEARCH_SCOPE = { ...SEARCH_SCOPE }
