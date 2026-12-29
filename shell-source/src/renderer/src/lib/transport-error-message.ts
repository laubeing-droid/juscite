import type { ChatBlock } from '../agent/types'

export type TransportErrorMatch = {
  code: string
  message: string
}

const TRANSPORT_ERROR_RULES: ReadonlyArray<{
  code: string
  pattern: RegExp
  message: string
}> = [
  {
    code: 'upstream_stream_silent',
    pattern: /event stream silent|stream silent for over/i,
    message: '模型服务长时间未返回内容，本次请求已自动中止，请检查网络或服务状态后重试'
  },
  {
    code: 'connection_reset',
    pattern: /\beconnreset\b|read econnreset|connection reset|socket hang up|other side closed|premature close|terminated:\s*read\b/i,
    message: '与模型服务的连接被中断，请检查网络后重试'
  },
  {
    code: 'connection_refused',
    pattern: /\beconnrefused\b|connection refused/i,
    message: '无法连接到模型服务，请确认服务已启动或检查地址配置后重试'
  },
  {
    code: 'connection_timeout',
    pattern: /\betimedout\b|und_err_(?:connect|headers|body)_timeout|connect_timeout|request timed out|timed out/i,
    message: '连接模型服务超时，请检查网络状况后重试'
  },
  {
    code: 'dns_resolution_failed',
    pattern: /\benotfound\b|\beai_again\b|getaddrinfo/i,
    message: '无法解析模型服务地址，请检查网络连接或服务域名配置'
  },
  {
    code: 'network_unreachable',
    pattern: /\behostunreach\b|\benetunreach\b|network is unreachable/i,
    message: '当前网络不可达，请检查网络连接后重试'
  },
  {
    code: 'fetch_failed',
    pattern: /\bfetch failed\b/i,
    message: '无法连接到模型服务，请检查网络连接后重试'
  }
]

/** Map raw transport/network error text to a natural Chinese user-facing message. */
export function classifyTransportError(raw: string): TransportErrorMatch | null {
  const text = raw.trim()
  if (!text) return null
  for (const rule of TRANSPORT_ERROR_RULES) {
    if (rule.pattern.test(text)) return { code: rule.code, message: rule.message }
  }
  return null
}

export function mapTransportErrorMessage(raw: string): string {
  return classifyTransportError(raw)?.message ?? raw
}

export function canonicalErrorCauseKey(block: { text: string; code?: string; detail?: string }): string {
  const transport = classifyTransportError(block.text) ?? (block.detail ? classifyTransportError(block.detail) : null)
  if (transport) return `transport:${transport.code}`
  const normText = block.text.trim().toLowerCase().replace(/\s+/g, ' ')
  const code = block.code?.trim().toLowerCase()
  return code ? `code:${code}:${normText}` : `text:${normText}`
}

/** Deduplicate identical or same-cause error system blocks within a single turn's block list. */
export function dedupeTurnErrorBlocks(blocks: ChatBlock[]): ChatBlock[] {
  const out: ChatBlock[] = []
  let seenKeys = new Map<string, number>()
  for (const block of blocks) {
    if (block.kind === 'user') {
      seenKeys = new Map<string, number>()
      out.push(block)
      continue
    }
    if (block.kind !== 'system' || block.severity !== 'error') {
      out.push(block)
      continue
    }
    const transport = classifyTransportError(block.text)
    const normalizedBlock = transport
      ? { ...block, text: transport.message, code: block.code ?? transport.code, detail: block.detail ?? block.text }
      : block
    const causeKey = canonicalErrorCauseKey(normalizedBlock)
    const existingIdx = seenKeys.get(causeKey)
    if (existingIdx === undefined) {
      seenKeys.set(causeKey, out.length)
      out.push(normalizedBlock)
      continue
    }
    const existing = out[existingIdx]
    if (existing && existing.kind === 'system') {
      out[existingIdx] = {
        ...existing,
        ...normalizedBlock,
        id: existing.id,
        text: classifyTransportError(existing.text) ? normalizedBlock.text : (existing.text || normalizedBlock.text),
        code: normalizedBlock.code ?? existing.code,
        detail: existing.detail ?? normalizedBlock.detail
      }
    }
  }
  return out
}
