// Verbatim quote normalization and MCP quote_back_verify bridge for matrix citations.

const MAX_ECHOED_QUOTE_CHARS = 160

const PUNCT_FOLD = new Map([
  ['，', ','], ['、', ','], ['。', '.'], ['；', ';'], ['：', ':'],
  ['（', '('], ['）', ')'], ['！', '!'], ['？', '?'],
  ['《', '<'], ['》', '>'], ['【', '['], ['】', ']'], ['〔', '['], ['〕', ']'],
  ['「', '"'], ['」', '"'], ['『', '"'], ['』', '"'], ['“', '"'], ['”', '"'], ['‘', "'"], ['’', "'"],
  ['－', '-'], ['～', '~'], ['　', ''],
])

function foldChar(ch) {
  if (PUNCT_FOLD.has(ch)) return PUNCT_FOLD.get(ch)
  const code = ch.codePointAt(0)
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0)
  return ch
}

/** 与 flow quote-back 同口径归一：全半角/中文标点折算后剔空白（仅用于定位，不改原值）。 */
export function normalizeQuoteText(text) {
  let out = ''
  for (const ch of String(text ?? '')) {
    const c = foldChar(ch)
    if (/\s/u.test(c) || c === '') continue
    out += c
  }
  return out
}

function normalizeWithMap(text) {
  let norm = ''
  const map = []
  let index = 0
  for (const ch of String(text ?? '')) {
    const c = foldChar(ch)
    if (!(/\s/u.test(c) || c === '')) {
      norm += c
      map.push(index)
    }
    index += ch.length
  }
  return { norm, map }
}

/**
 * 从格 summary 原文取逐字匹配摘录：先直接子串；否则归一定位后映射回原文切片。
 * 找不到返回 null（错引文不自动修成真引文）。
 */
export function matchedExcerptOf(sourceText, quote) {
  const source = String(sourceText ?? '')
  const rawQuote = String(quote ?? '')
  if (!rawQuote.trim()) return null
  const direct = source.indexOf(rawQuote)
  if (direct >= 0) return source.slice(direct, direct + rawQuote.length)
  const trimmed = rawQuote.trim()
  const trimmedAt = source.indexOf(trimmed)
  if (trimmedAt >= 0) return source.slice(trimmedAt, trimmedAt + trimmed.length)
  const { norm, map } = normalizeWithMap(source)
  const nq = normalizeQuoteText(rawQuote)
  if (!nq) return null
  const at = norm.indexOf(nq)
  if (at < 0) return null
  return source.slice(map[at], map[at + nq.length - 1] + 1)
}

function citationError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

export function echoQuote(quote) {
  const value = String(quote ?? '')
  return value.length > MAX_ECHOED_QUOTE_CHARS ? `${value.slice(0, MAX_ECHOED_QUOTE_CHARS)}…` : value
}

function unwrapToolResult(reply) {
  if (!reply || typeof reply !== 'object') return null
  if (Array.isArray(reply.results)) return reply
  const inner = reply.result ?? reply
  if (Array.isArray(inner?.results)) return inner
  if (Array.isArray(inner?.structuredContent?.results)) return inner.structuredContent
  if (Array.isArray(inner?.content)) {
    const text = inner.content.find(part => part?.type === 'text')?.text
    if (typeof text === 'string') {
      try { const parsed = JSON.parse(text); if (Array.isArray(parsed?.results)) return parsed } catch { /* ignore */ }
    }
  }
  return null
}

function scoreVerifiedPairs(sendable, parsed, results, counts) {
  const byRef = new Map()
  if (parsed.results.every(item => item && item.ref !== undefined)) {
    for (const item of parsed.results) byRef.set(item.ref, item)
  }
  sendable.forEach((pair, index) => {
    const raw = byRef.get(pair.ref) ?? parsed.results[index] ?? null
    if (raw?.verdict === 'pass') {
      const excerpt = matchedExcerptOf(pair.source_excerpt, pair.model_quote)
      if (excerpt !== null) {
        results.push({ ref: pair.ref, verified: true, status: 'verified', code: null, model_quote: pair.model_quote, matched_excerpt: excerpt, reason: raw?.reason ?? '' })
        counts.verified += 1
        return
      }
    }
    results.push({
      ref: pair.ref, verified: false, status: 'not_found', code: 'not_found',
      model_quote: pair.model_quote, matched_excerpt: null,
      reason: raw?.reason ?? '引文未在格内逐字找到（不自动替换）',
    })
    counts.not_found += 1
  })
}

/** 逐字引文回验：pairs=[{ref, model_quote, source_excerpt}] → {results, counts}。 */
export async function verifyQuoteBack(pairs, options = {}) {
  const list = Array.isArray(pairs) ? pairs : []
  const results = [], counts = { verified: 0, not_found: 0 }
  if (!list.length) return { results, counts }
  const sendable = []
  for (const pair of list) {
    const modelQuote = String(pair?.model_quote ?? '')
    if (!modelQuote.trim()) {
      results.push({ ref: pair?.ref ?? null, verified: false, status: 'not_found', code: 'not_found', model_quote: modelQuote, matched_excerpt: null, reason: '模型引文为空，按未找到处理（不自动替换）' })
      counts.not_found += 1
    } else {
      sendable.push({ ref: pair.ref, model_quote: modelQuote, source_excerpt: String(pair?.source_excerpt ?? '') })
    }
  }
  if (sendable.length) {
    const callTool = typeof options.callTool === 'function' ? options.callTool : createMcpQuoteBackCaller(options)
    const reply = await callTool(sendable.map(item => ({ value: item.model_quote, quote: item.source_excerpt, ref: item.ref })))
    const parsed = unwrapToolResult(reply)
    if (!parsed || !Array.isArray(parsed.results)) {
      throw citationError('quote_back_verify_invalid_response', 'quote_back_verify 返回不可解析（缺 results 数组）')
    }
    scoreVerifiedPairs(sendable, parsed, results, counts)
  }
  results.sort((a, b) => (a.ref ?? 0) - (b.ref ?? 0))
  return { results, counts }
}

/** MCP 桥默认调用器：POST /v1/runtime/mcp/call toolId=juscite-dsh/quote_back_verify。 */
export function createMcpQuoteBackCaller(options = {}) {
  return async entries => {
    const base = options.runtimeUrl || process.env.JUSCITE_RUNTIME_URL || ''
    if (!base) throw citationError('quote_back_verify_unavailable', '本机 runtime 接口未接通（JUSCITE_RUNTIME_URL 缺失），无法回验引文')
    let url
    try { url = new URL('/v1/runtime/mcp/call', base) } catch { throw citationError('quote_back_verify_unavailable', 'runtime 地址无效，无法回验引文') }
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw citationError('quote_back_verify_unavailable', '逐字回验仅允许本机 127.0.0.1')
    if (!options.threadId) throw citationError('quote_back_verify_unavailable', '缺少线程上下文（threadId），无法回验引文')
    const headers = { 'content-type': 'application/json' }
    const cookie = new Headers(options.requestHeaders || undefined).get('cookie')
    if (cookie) headers.cookie = cookie
    if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
    const response = await fetch(url, {
      method: 'POST', headers, signal: options.signal ?? undefined, redirect: 'error',
      body: JSON.stringify({
        toolId: 'juscite-dsh/quote_back_verify', threadId: options.threadId,
        ...(options.turnId ? { turnId: options.turnId } : {}),
        ...(options.callId ? { callId: options.callId } : {}),
        arguments: { entries },
      }),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok) {
      const detail = typeof body?.error === 'string' ? body.error : body?.error?.message || body?.message || `HTTP ${response.status}`
      throw citationError('quote_back_verify_unavailable', `quote_back_verify 调用失败：${detail}`)
    }
    if (body?.isError || body?.result?.isError) throw citationError('quote_back_verify_unavailable', 'quote_back_verify 返回错误，不能按已核验放行')
    return body
  }
}
