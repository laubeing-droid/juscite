// P13-W152 A1298：SSE 增量解析与默认传输（经已鉴权 docs 路由，不带 runtime 凭据）。
import { DOCS_API_PREFIX } from '../../shared/constants.js'

export const revErr = (code, message) => { const e = new Error(message); e.code = code; return e }

/** 极简 SSE 增量解析：按空行分帧，注释行丢弃；解析 {id,event,data}。 */
export function createSseParser(onFrame) {
  let buffer = ''
  const emitBlock = (block) => {
    const frame = {}, dataLines = []
    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue
      const idx = line.indexOf(':')
      const field = idx < 0 ? line : line.slice(0, idx)
      let value = idx < 0 ? '' : line.slice(idx + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'data') dataLines.push(value)
      else if (field === 'id') frame.id = value
      else if (field === 'event') frame.event = value
    }
    if (!dataLines.length) return
    frame.data = dataLines.join('\n')
    onFrame(frame)
  }
  return {
    push(chunk) {
      buffer += String(chunk ?? '')
      let match = /\r?\n\r?\n/.exec(buffer)
      while (match) {
        emitBlock(buffer.slice(0, match.index))
        buffer = buffer.slice(match.index + match[0].length)
        match = /\r?\n\r?\n/.exec(buffer)
      }
    },
    end() { if (buffer.trim()) emitBlock(buffer); buffer = '' },
  }
}

function subscribeSseStream(doFetch, url, handlers) {
  const controller = new AbortController()
  let closed = false
  const parser = createSseParser((frame) => handlers.onFrame(frame))
  doFetch(url, { method: 'GET', headers: { accept: 'text/event-stream' }, signal: controller.signal })
    .then(async (response) => {
      if (!response.ok) { handlers.onError?.(revErr('revision_run_stream_failed', `事件流失败 HTTP ${response.status}`)); return }
      if (!response.body) return
      const reader = response.body.getReader(), decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done || closed) break
        parser.push(decoder.decode(value, { stream: true }))
      }
      parser.end()
    })
    .catch((error) => { if (!closed && error?.name !== 'AbortError') handlers.onError?.(error) })
    .finally(() => { if (!closed) handlers.onClose?.() })
  return () => { closed = true; controller.abort(); handlers.onClose?.() }
}

/** 默认 transport：用已鉴权 docs 插件路由（SSE 或 JSON 回放 GET）；不带 runtime 凭据。 */
export function createRevisionRunTransport({ basePath = `/v1/dsh/plugin-api${DOCS_API_PREFIX}`, fetchImpl, requestJson, query = 'docx/chat/events' } = {}) {
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null)
  const eventUrl = ({ documentId, threadId, turnId, sinceSeq, format }) => {
    const params = new URLSearchParams()
    if (documentId) params.set('documentId', documentId)
    params.set('threadId', threadId)
    if (turnId) params.set('turnId', turnId)
    params.set('since_seq', String(Math.max(0, Number(sinceSeq ?? 1) - 1)))
    if (format) params.set('format', format)
    return `${basePath}/${query}?${params.toString()}`
  }
  return {
    async fetchEvents(binding) {
      const path = eventUrl({ ...binding, format: 'json' })
      if (requestJson) return requestJson(path, 'GET')
      if (!doFetch) throw revErr('revision_run_transport_missing', '缺少事件回放传输（fetch/requestJson）')
      const response = await doFetch(path, { method: 'GET', headers: { accept: 'application/json' } })
      if (!response.ok) throw revErr('revision_run_replay_failed', `事件回放失败 HTTP ${response.status}`)
      return response.json()
    },
    subscribe(binding, handlers) {
      if (doFetch) return subscribeSseStream(doFetch, eventUrl(binding), handlers)
      if (!requestJson) throw revErr('revision_run_transport_missing', '缺少事件订阅传输')
      let stopped = false
      const timer = setInterval(async () => {
        if (stopped) return
        try {
          const page = await requestJson(eventUrl({ ...binding, format: 'json' }), 'GET')
          for (const ev of page?.events ?? page?.frames ?? []) handlers.onFrame(ev)
        } catch (error) { handlers.onError?.(error) }
      }, binding.pollMs ?? 500)
      return () => { stopped = true; clearInterval(timer); handlers.onClose?.() }
    },
  }
}
