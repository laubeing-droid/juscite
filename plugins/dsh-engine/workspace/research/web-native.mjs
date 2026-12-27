import { WebSearchToolError } from './web-public.js'
import { publicWebUrl } from '../web-network.mjs'

const MAX_SOURCES = 12
const SUMMARY_LIMIT = 32 * 1024
const DEEPSEEK_BASE_URLS = new Set([
  'https://api.deepseek.com', 'https://api.deepseek.com/',
  'https://api.deepseek.com/v1', 'https://api.deepseek.com/v1/',
])
const SEARCH_TOOL = 'deepseek_web_search'

const asRecord = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
const asList = (value) => (Array.isArray(value) ? value : [])
const asString = (value) => (typeof value === 'string' ? value : '')
const tokenCount = (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)

export function searchSourceUrl(raw, base) {
  try { return publicWebUrl(new URL(String(raw ?? ''), base).href).href } catch { return null }
}

export function statusError(status) {
  if (status === 429) return new WebSearchToolError('rate_limited', '搜索服务限流（HTTP 429）。')
  if (status === 401 || status === 403) return new WebSearchToolError('access_denied', `搜索服务拒绝访问（HTTP ${status}）。`)
  return new WebSearchToolError('failed', `搜索服务返回 HTTP ${status}。`)
}

export function isDeepSeekSearchModel(model) {
  return model?.api === 'openai-completions' && model?.id === 'deepseek-flash' && DEEPSEEK_BASE_URLS.has(model?.baseUrl)
}

export function deepSeekSearchPayload(payload) {
  const body = asRecord(payload)
  if (!Object.keys(body).length) throw new WebSearchToolError('invalid_response', 'deepseek search payload invalid')
  const { tool_choice, web_search_options, reasoning_effort, ...params } = body
  return {
    ...params, tools: [{ type: SEARCH_TOOL }], thinking: { type: 'disabled' },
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
      for (const step of asList(delta.server_tool_calls)) {
        for (const call of asList(asRecord(step).calls)) this.#searchCall(call)
      }
    }
  }

  #searchCall(value) {
    const call = asRecord(value)
    if (call.type !== SEARCH_TOOL || call.status !== 'completed' || asRecord(call.action).type !== 'search') return
    this.#executed = true
    for (const item of asList(call.sources)) {
      if (this.#sources.size === MAX_SOURCES) break
      const source = asRecord(item)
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
  if (!family || family === 'deepseek' || model.api === 'openai-codex-responses') {
    throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'configured model does not support native search request.')
  }
  const headers = new Headers(model.headers ?? {})
  for (const [k, v] of Object.entries(auth?.auth?.headers ?? {})) {
    if (v === null) headers.delete(k)
    else headers.set(k, v)
  }
  headers.set('content-type', 'application/json')
  headers.set('accept', 'text/event-stream')
  const base = String(auth?.auth?.baseUrl || model.baseUrl || '').replace(/\/+$/, '')
  const key = auth?.auth?.apiKey
  const prompt = `Search the web for the following query. Use the web search tool and cite sources. Keep any generated summary brief.\n\n${query}`
  if (family === 'google') {
    if (key) headers.set('x-goog-api-key', key)
    return {
      url: `${base}/models/${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse`, headers,
      body: { contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 2048 } },
    }
  }
  if (family === 'anthropic') {
    if (key?.includes('sk' + '-ant-oat')) throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'OAuth token is not usable for native search.')
    if (key && !headers.has('authorization')) headers.set('x-api-key', key)
    headers.set('anthropic-version', '2023-06-01')
    return {
      url: `${base.endsWith('/v1') ? base : `${base}/v1`}/messages`, headers,
      body: { model: model.id, max_tokens: 2048, stream: true, messages: [{ role: 'user', content: prompt }], tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }], tool_choice: { type: 'tool', name: 'web_search' } },
    }
  }
  if (key && !headers.has('authorization')) headers.set('authorization', `Bearer ${key}`)
  return {
    url: `${base}/responses`, headers,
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
  #sources = new Map(); #executed = false; #completed = false; #summary = ''
  #inputTokens; #outputTokens; #cacheRead = 0; #cacheWrite = 0; #cacheWrite1h = 0; #reasoning
  constructor(family) { this.family = family }
  accept(value) {
    const event = asRecord(value)
    const type = asString(event.type)
    if (this.family === 'openai') this.#readOpenAiUsage(event)
    if (type === 'error' || type === 'response.failed' || type === 'response.incomplete' || event.error) {
      throw new WebSearchToolError('invalid_response', 'Native search stream reported an error event.')
    }
    if (this.family === 'openai') this.#acceptOpenAi(event, type)
    else if (this.family === 'anthropic') this.#acceptAnthropic(event, type)
    else this.#acceptGoogle(event)
    if (this.#summary.length > SUMMARY_LIMIT) throw new WebSearchToolError('WEB_RESPONSE_TOO_LARGE', 'Native search summary exceeded 32KiB.')
    return this.#completed && this.family !== 'google'
  }
  #readOpenAiUsage(event) {
    const usage = asRecord(asRecord(event.response).usage)
    this.#usage(usage.input_tokens, usage.output_tokens)
    this.#cacheRead = tokenCount(asRecord(usage.input_tokens_details).cached_tokens) ?? this.#cacheRead
    this.#cacheWrite = tokenCount(asRecord(usage.input_tokens_details).cache_write_tokens) ?? this.#cacheWrite
    this.#reasoning = tokenCount(asRecord(usage.output_tokens_details).reasoning_tokens) ?? this.#reasoning
  }
  #acceptOpenAi(event, type) {
    if (type === 'response.output_text.delta') this.#summary += asString(event.delta)
    if (type === 'response.output_text.annotation.added') this.#source(asRecord(event.annotation))
    this.#openAiItem(asRecord(event.item))
    if (type === 'response.completed' || type === 'response.done') {
      const response = asRecord(event.response)
      if (response.status !== 'completed') throw new WebSearchToolError('invalid_response', 'Native search completion status invalid.')
      for (const item of asList(response.output)) this.#openAiItem(asRecord(item))
      this.#completed = true
    }
  }
  #acceptAnthropic(event, type) {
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
  }
  #acceptGoogle(event) {
    const candidate = asRecord(asList(event.candidates)[0])
    for (const part of asList(asRecord(candidate.content).parts)) {
      if (!asRecord(part).thought) this.#summary += asString(asRecord(part).text)
    }
    const grounding = asRecord(candidate.groundingMetadata)
    if (asList(grounding.webSearchQueries).some((q) => typeof q === 'string' && q.length > 0)) this.#executed = true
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
      for (const content of asList(item.content)) for (const c of asList(asRecord(content).annotations)) this.#source(asRecord(c))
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

export async function piNativeSearch(fetchImpl, models, model, query, signal, collector, onPayload, onUsage) {
  let failure
  let requested = false
  try {
    const message = await models.completeSimple(model, {
      systemPrompt: 'Use web search for the supplied query. Cite sources and keep the summary brief.',
      messages: [{ role: 'user', content: query, timestamp: Date.now() }],
    }, {
      signal, transport: 'sse', cacheRetention: 'none', maxRetries: 0,
      maxTokens: Math.min(model?.maxTokens ?? 2048, 2048), onPayload,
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
      onResponse: ({ status }) => { try { if (status < 200 || status >= 300) throw statusError(status) } catch (error) { failure ??= error } },
      onProviderStreamEvent: (event) => { try { collector.accept(event) } catch (error) { failure ??= error; throw error } },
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

function codexSearchPayload(payload) {
  const body = asRecord(payload)
  return { ...body, tools: [{ type: 'web_search' }], tool_choice: 'required', include: [...new Set([...asList(body.include), 'web_search_call.action.sources'])] }
}

async function consumeNativeSseStream(body, collector) {
  const reader = body.getReader()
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
        const data = frame.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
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
  }
}

export async function nativeWebSearch(fetchImpl, models, model, query, signal, onUsage) {
  const family = nativeSearchFamily(model)
  if (!family) throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'configured model does not support native search.')
  if (family === 'deepseek') return piNativeSearch(fetchImpl, models, model, query, signal, new DeepSeekSearchCollector(), deepSeekSearchPayload, onUsage)
  if (model.api === 'openai-codex-responses') return piNativeSearch(fetchImpl, models, model, query, signal, new NativeSearchResultCollector('openai'), codexSearchPayload, onUsage)
  const auth = await models.getAuth?.(model, { signal })
  if (!auth) throw new WebSearchToolError('WEB_PROVIDER_UNAVAILABLE', 'native search auth unavailable.')
  const request = buildNativeSearchRequest(model, auth, query)
  const response = await fetchImpl(request.url, { method: 'POST', headers: request.headers, body: JSON.stringify(request.body), signal })
  if (!response.ok) { await response.body?.cancel?.().catch?.(() => {}); throw statusError(response.status) }
  if (!response.body || !String(response.headers.get('content-type') ?? '').includes('text/event-stream')) {
    await response.body?.cancel?.().catch?.(() => {})
    throw new WebSearchToolError('invalid_response', 'Native search response is not an event stream.')
  }
  const collector = new NativeSearchResultCollector(family)
  try {
    return await consumeNativeSseStream(response.body, collector)
  } finally {
    const usage = collector.modelUsage?.(model)
    if (usage) onUsage?.(usage)
  }
}
