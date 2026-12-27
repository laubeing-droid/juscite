/**
 * ACP runtime event & SSE stream mapping helpers (split from acp/stdio.mjs).
 * Adapted from @deepseek-ai/dsh-acp 0.2.2-rc.5 (MIT, Copyright (c) 2026 DeepSeek).
 */
import { toAcpContent } from '../../acp/content.mjs'

export function turnEndToStopReason(reason) {
  if (reason === 'max-tokens' || reason === 'max_tokens') return 'max_tokens'
  if (reason === 'aborted' || reason === 'turn_aborted' || reason === 'interrupted' || reason === 'cancelled') return 'cancelled'
  return 'end_turn'
}

export function formatToolResultContent(data) {
  const content = []
  const text = typeof data?.output === 'string' ? data.output : (typeof data?.text === 'string' ? data.text : '')
  if (text) content.push({ type: 'content', content: { type: 'text', text } })
  const docId = data?.documentId ?? data?.result?.documentId ?? data?.document?.id
  const rev = data?.revision ?? data?.result?.revision ?? data?.document?.revision
  const artifactPath = data?.filePath ?? data?.path ?? data?.result?.filePath
  if (docId !== undefined || rev !== undefined || artifactPath !== undefined) {
    const meta = {}
    if (docId !== undefined) meta.documentId = docId
    if (rev !== undefined) meta.revision = rev
    if (artifactPath !== undefined) meta.filePath = artifactPath
    content.push({ type: 'content', content: { type: 'text', text: `[artifact ${JSON.stringify(meta)}]` } })
  }
  return content
}

const toolCallUpdate = (id, d) => ({
  sessionUpdate: 'tool_call_update',
  toolCallId: id,
  status: d.isError === true || d.status === 'failed' ? 'failed' : 'completed',
  content: formatToolResultContent(d),
})

export function mapRuntimeEventToAcpUpdates(ev) {
  if (!ev || typeof ev !== 'object') return []
  const d = ev.data || {}
  if (ev.kind === 'assistant_text_delta') {
    const content = toAcpContent(d.delta ?? d.text ?? '')
    return content ? [{ sessionUpdate: 'agent_message_chunk', content }] : []
  }
  if (ev.kind === 'assistant_reasoning_delta') {
    const content = toAcpContent(d.delta ?? d.text ?? '')
    return content ? [{ sessionUpdate: 'agent_thought_chunk', content }] : []
  }
  if (ev.kind === 'item_completed') {
    if (d.kind === 'assistant_text' && typeof d.text === 'string' && d.text.length > 0) {
      return [{ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: d.text } }]
    }
    return d.kind === 'tool_result' ? [toolCallUpdate(d.toolCallId ?? d.callId ?? d.id ?? ev.itemId, d)] : []
  }
  if (ev.kind === 'tool_call_started') {
    return [{
      sessionUpdate: 'tool_call',
      toolCallId: d.callId ?? d.toolCallId ?? d.id ?? ev.itemId,
      title: d.toolName ?? d.name ?? 'tool',
      kind: 'other',
      status: 'in_progress',
      rawInput: d.args ?? d.arguments ?? d.input ?? {},
    }]
  }
  if (ev.kind === 'tool_call_finished') return [toolCallUpdate(d.callId ?? d.toolCallId ?? d.id ?? ev.itemId, d)]
  if (ev.kind === 'approval_resolved') {
    const suffix = d.reason ? ` reason=${d.reason}` : ''
    return [{
      sessionUpdate: 'tool_call_update',
      toolCallId: d.callId ?? d.approvalId ?? ev.itemId,
      status: d.status === 'allowed' ? 'in_progress' : 'failed',
      content: [{ type: 'content', content: { type: 'text', text: `[approval:${d.approvalId ?? ''} status=${d.status ?? 'unknown'}${suffix}]` } }],
    }]
  }
  return []
}

export function historyItemsToAcpUpdates(thread) {
  const updates = []
  for (const turn of Array.isArray(thread?.turns) ? thread.turns : []) {
    for (const item of Array.isArray(turn?.items) ? turn.items : []) {
      if (item.kind === 'user_message' && typeof item.text === 'string') {
        updates.push({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: item.text } })
      } else if (item.kind === 'assistant_text' && typeof item.text === 'string') {
        updates.push({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: item.text } })
      } else if (item.kind === 'assistant_reasoning' && typeof item.text === 'string') {
        updates.push({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: item.text } })
      } else if (item.kind === 'tool_call') {
        updates.push({
          sessionUpdate: 'tool_call',
          toolCallId: item.callId ?? item.toolCallId ?? item.id,
          title: item.toolName ?? 'tool',
          kind: 'other',
          status: 'in_progress',
          rawInput: item.args ?? {},
        })
      } else if (item.kind === 'tool_result') {
        updates.push(toolCallUpdate(item.callId ?? item.toolCallId ?? item.id, item))
      }
    }
  }
  return updates
}

export async function consumeSseStream(response, onEvent, signal) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  const onAbort = () => { try { reader.cancel().catch(() => {}) } catch {} }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let idx
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const rawFrame = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        const dataLine = rawFrame.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
        if (!dataLine) continue
        let ev
        try { ev = JSON.parse(dataLine) } catch { continue }
        await onEvent(ev)
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    try { reader.releaseLock() } catch {}
  }
}
