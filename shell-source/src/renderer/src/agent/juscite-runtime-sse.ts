import type { ThreadDeltaEvent, ThreadEventSink } from './types'
import type { CoreRuntimeEventJson } from './juscite-contract'
import { dispatchJusciteRuntimeEvent } from './juscite-mapper'
import { rendererRuntimeClient } from './runtime-client'

const SSE_DELTA_FLUSH_MS = 16

function createSseStreamId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `sse-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function deltaFromRuntimeEvent(event: CoreRuntimeEventJson): ThreadDeltaEvent | null {
  const text = event.item?.text ?? ''
  if (!text) return null
  if (event.kind === 'assistant_text_delta') {
    return { text, kind: 'agent_message', itemId: event.item?.id ?? event.itemId, seq: event.seq }
  }
  if (event.kind === 'assistant_reasoning_delta') {
    return { text, kind: 'agent_reasoning', itemId: event.item?.id ?? event.itemId, seq: event.seq }
  }
  return null
}

function createDeltaBatcher(sink: ThreadEventSink) {
  let pendingDeltas: ThreadDeltaEvent[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = (): void => {
    if (timer !== null) { clearTimeout(timer); timer = null }
    pendingDeltas = []
  }
  const flush = (): void => {
    if (timer !== null) { clearTimeout(timer); timer = null }
    if (pendingDeltas.length === 0) return
    const batch = pendingDeltas
    pendingDeltas = []
    sink.onDeltas(batch)
  }
  const push = (delta: ThreadDeltaEvent): void => {
    pendingDeltas.push(delta)
    if (timer === null) timer = setTimeout(flush, SSE_DELTA_FLUSH_MS)
  }
  return { push, flush, clear }
}

export async function subscribeJusciteThreadEvents(
  threadId: string,
  sinceSeq: number,
  sink: ThreadEventSink,
  signal: AbortSignal,
  handleApprovalRequest: (event: CoreRuntimeEventJson, eventSink: ThreadEventSink) => Promise<void>
): Promise<void> {
  const streamId = createSseStreamId()
  await runSseStream(streamId, threadId, sinceSeq, sink, signal, handleApprovalRequest)
  void rendererRuntimeClient.stopSse(streamId)
}

function runSseStream(
  streamId: string,
  threadId: string,
  sinceSeq: number,
  sink: ThreadEventSink,
  signal: AbortSignal,
  handleApprovalRequest: (event: CoreRuntimeEventJson, eventSink: ThreadEventSink) => Promise<void>
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false
    const pendingDispatches = new Set<Promise<void>>()
    const batcher = createDeltaBatcher(sink)

    const finish = (aborted = false): void => {
      if (settled) return
      settled = true
      if (aborted) batcher.clear()
      else batcher.flush()
      offData(); offEnd(); offErr()
      signal.removeEventListener('abort', onAbort)
      void Promise.allSettled([...pendingDispatches]).then(() => resolve())
    }

    const handleEvent = (event: CoreRuntimeEventJson): void => {
      const delta = deltaFromRuntimeEvent(event)
      if (delta) { batcher.push(delta); return }
      batcher.flush()
      if (settled) return
      if (typeof event.seq === 'number') sink.onSeq(event.seq)
      const task = dispatchJusciteRuntimeEvent(event, sink, handleApprovalRequest).finally(() => pendingDispatches.delete(task))
      pendingDispatches.add(task)
    }

    const offData = rendererRuntimeClient.onSseEvent(({ streamId: sid, data }) => {
      if (sid !== streamId) return
      if (Array.isArray(data)) {
        for (const item of data) if (item && typeof item === 'object') handleEvent(item as CoreRuntimeEventJson)
        return
      }
      handleEvent(data && typeof data === 'object' ? (data as CoreRuntimeEventJson) : {})
    })
    const offErr = rendererRuntimeClient.onSseError(({ streamId: sid, message, status }) => {
      if (sid !== streamId) return
      batcher.flush()
      if (settled) return
      sink.onError(new Error(message ?? `sse error ${status ?? ''}`))
      finish()
    })
    const offEnd = rendererRuntimeClient.onSseEnd(({ streamId: sid }) => { if (sid === streamId) finish() })
    const onAbort = (): void => { void rendererRuntimeClient.stopSse(streamId); finish(true) }

    if (signal.aborted) { onAbort(); return }
    signal.addEventListener('abort', onAbort, { once: true })
    void rendererRuntimeClient.startSse(threadId, sinceSeq, streamId).catch((error) => {
      sink.onError(error instanceof Error ? error : new Error(String(error)))
      finish()
    })
  })
}
