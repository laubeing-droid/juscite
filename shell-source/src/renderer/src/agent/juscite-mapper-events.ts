import type {
  CompactionEventPayload, InterruptReason, ReviewEventPayload, RuntimeStatusEventPayload,
  ThreadDeltaEvent, ThreadEventSink, ToolEventPayload
} from './types'
import type { CoreChildRuntimeMetadataJson, CoreRuntimeEventJson, CoreTurnItemJson } from './juscite-contract'
import { itemCreatedAt, toolBlockFromItem } from './juscite-mapper-tools'
import {
  optionalApprovalText, reviewBlockFromItem, userInputRequestFromCore, userMessageEventFromItem
} from './juscite-mapper-blocks'
import { goalFromCore, todosFromCore, usageFromCore } from './juscite-mapper'

const INTERRUPT_REASONS = new Set<InterruptReason>(['user-stop', 'disposed', 'guardrail-timeout', 'replaced'])
const RESOLVED_APPROVAL_STATUSES = new Set(['allowed', 'denied', 'expired', 'cancelled'])

function terminalTurnError(message: string): Error {
  const error = new Error(message) as Error & { terminalTurnFailure: true }
  error.terminalTurnFailure = true
  return error
}

function toolEventFromItem(item: CoreTurnItemJson, child?: CoreChildRuntimeMetadataJson): ToolEventPayload {
  const b = toolBlockFromItem(item, child)
  return { itemId: b.id, summary: b.summary, status: b.status, toolKind: b.toolKind, detail: b.detail, filePath: b.filePath, meta: b.meta }
}

function compactionFromItem(item: CoreTurnItemJson): CompactionEventPayload {
  return {
    itemId: item.id, summary: item.summary?.trim() || 'Context compacted',
    status: item.status === 'failed' ? 'error' : item.status === 'running' ? 'running' : 'success',
    createdAt: itemCreatedAt(item), messagesBefore: item.replacedTokens,
    detail: item.pinnedConstraints?.length ? item.pinnedConstraints.join('\n') : undefined
  }
}

function reviewFromItem(item: CoreTurnItemJson): ReviewEventPayload {
  const b = reviewBlockFromItem(item)
  return { itemId: b.id, createdAt: b.createdAt, title: b.title, status: b.status, target: b.target, reviewText: b.reviewText, output: b.output }
}

function emitItem(item: CoreTurnItemJson, sink: ThreadEventSink, child?: CoreChildRuntimeMetadataJson): void {
  switch (item.kind) {
    case 'user_message': sink.onUserMessage(userMessageEventFromItem(item)); return
    case 'tool_call':
    case 'tool_result': sink.onTool(toolEventFromItem(item, child)); return
    case 'compaction': sink.onCompaction(compactionFromItem(item)); return
    case 'review': sink.onReview?.(reviewFromItem(item)); return
    case 'error':
      if (item.code === 'tool_catalog_changed' || item.code === 'tool_storm_suppressed') return
      if (item.code === 'upstream_silent_waiting') {
        sink.onRuntimeStatus?.({
          kind: 'upstream_silent_waiting',
          itemId: `runtime_status_${item.turnId || item.threadId || item.id}_upstream_silent_waiting`,
          turnId: item.turnId,
          createdAt: item.createdAt,
          message: item.message
        })
        return
      }
      sink.onError(terminalTurnError(item.message ?? 'Juscite item failed'))
      return
  }
}

function emitDelta(event: CoreRuntimeEventJson, sink: ThreadEventSink, kind: ThreadDeltaEvent['kind']): void {
  const text = event.item?.text ?? ''
  if (!text) return
  sink.onDeltas([{ text, kind, itemId: event.item?.id ?? event.itemId, seq: event.seq }])
}

function compactionFromEvent(event: CoreRuntimeEventJson, status: CompactionEventPayload['status']): CompactionEventPayload {
  return {
    itemId: event.itemId ?? `compaction_${event.seq ?? Date.now()}`,
    summary: event.summary ?? 'Context compacted', status, createdAt: event.timestamp,
    messagesBefore: event.replacedTokens, detail: event.pinnedConstraints?.join('\n')
  }
}

function toolReadyFromEvent(event: CoreRuntimeEventJson): ToolEventPayload | null {
  const callId = typeof event.callId === 'string' ? event.callId.trim() : ''
  const toolName = typeof event.toolName === 'string' ? event.toolName.trim() : ''
  if (!callId || !toolName) return null
  return {
    itemId: `tool_${callId}`, summary: toolName, status: 'running', toolKind: 'tool_call',
    meta: {
      ...(event.itemId ? { sourceItemId: event.itemId } : {}), callId, toolName,
      ...(typeof event.readyCount === 'number' ? { readyCount: event.readyCount } : {}),
      runtimeStatus: 'tool_call_ready'
    }
  }
}

function runtimeStatusFromEvent(event: CoreRuntimeEventJson): RuntimeStatusEventPayload | null {
  const turnKey = event.turnId ?? event.threadId ?? event.seq ?? Date.now()
  if (event.kind === 'upstream_silent_waiting' || event.code === 'upstream_silent_waiting') {
    return {
      kind: 'upstream_silent_waiting',
      itemId: `runtime_status_${turnKey}_upstream_silent_waiting`,
      turnId: event.turnId,
      createdAt: event.timestamp,
      message: event.message ?? event.text
    }
  }
  if (event.kind === 'error' && event.code === 'compaction_summary_fallback') {
    return { kind: 'compaction_summary_fallback', itemId: `runtime_status_${turnKey}_compaction_summary_fallback`, turnId: event.turnId, createdAt: event.timestamp, message: event.message }
  }
  if (event.kind === 'tool_result_upload_wait') {
    return { kind: 'tool_result_upload_wait', itemId: `runtime_status_${turnKey}_tool_upload_wait`, turnId: event.turnId, createdAt: event.timestamp, toolResultCount: typeof event.toolResultCount === 'number' ? event.toolResultCount : 0 }
  }
  if (event.kind === 'tool_catalog_changed') {
    return { kind: 'tool_catalog_changed', itemId: `runtime_status_tool_catalog_${event.fingerprint ?? event.seq ?? Date.now()}`, turnId: event.turnId, createdAt: event.timestamp, ...(event.changeKind ? { changeKind: event.changeKind } : {}), message: event.message }
  }
  if (event.kind === 'tool_storm_suppressed') {
    const callId = typeof event.callId === 'string' ? event.callId.trim() : ''
    const toolName = typeof event.toolName === 'string' ? event.toolName.trim() : ''
    if (!callId || !toolName) return null
    return { kind: 'tool_storm_suppressed', itemId: event.itemId ?? `runtime_status_tool_storm_${callId}`, turnId: event.turnId, createdAt: event.timestamp, message: event.message, toolName, callId }
  }
  return null
}

function handleApprovalResolved(event: CoreRuntimeEventJson, sink: ThreadEventSink): void {
  if (!event.approvalId || !event.status || !RESOLVED_APPROVAL_STATUSES.has(event.status)) return
  const source = optionalApprovalText(event.source), lane = optionalApprovalText(event.lane)
  const reason = optionalApprovalText(event.reason), preview = optionalApprovalText(event.preview)
  sink.onApproval({
    approvalId: event.approvalId, summary: event.summary ?? '', toolName: event.toolName,
    status: event.status as 'allowed' | 'denied' | 'expired' | 'cancelled',
    background: event.background, risk: event.risk, expiresAt: event.expiresAt,
    ...(source ? { source } : {}), ...(lane ? { lane } : {}), ...(reason ? { reason } : {}), ...(preview ? { preview } : {})
  })
}

function handleTerminalOrStatusEvent(event: CoreRuntimeEventJson, sink: ThreadEventSink): boolean {
  if (event.kind === 'turn_completed') { sink.onTurnComplete('completed'); return true }
  if (event.kind === 'turn_aborted') {
    const r = event.reason as InterruptReason | undefined
    if (r && INTERRUPT_REASONS.has(r)) sink.onTurnComplete('aborted', r)
    else sink.onTurnComplete('aborted')
    return true
  }
  if (event.kind === 'upstream_silent_waiting' || event.code === 'upstream_silent_waiting') {
    const status = runtimeStatusFromEvent(event)
    if (status) sink.onRuntimeStatus?.(status)
    return true
  }
  if (event.kind === 'turn_failed' || event.kind === 'error') {
    if (event.code === 'compaction_summary_fallback') {
      const status = runtimeStatusFromEvent(event)
      if (status) sink.onRuntimeStatus?.(status)
    } else {
      sink.onError(terminalTurnError(event.message ?? event.text ?? 'Juscite turn failed'))
    }
    return true
  }
  return false
}

export async function dispatchJusciteRuntimeEvent(
  event: CoreRuntimeEventJson,
  sink: ThreadEventSink,
  handleApprovalRequest: (event: CoreRuntimeEventJson, sink: ThreadEventSink) => Promise<void>
): Promise<void> {
  if (handleTerminalOrStatusEvent(event, sink)) return
  switch (event.kind) {
    case 'assistant_text_delta': emitDelta(event, sink, 'agent_message'); return
    case 'assistant_reasoning_delta': emitDelta(event, sink, 'agent_reasoning'); return
    case 'item_created': case 'item_updated': case 'item_completed': case 'tool_call_started': case 'tool_call_finished':
      if (event.item) emitItem(event.item, sink, event.child); return
    case 'tool_call_ready': { const tool = toolReadyFromEvent(event); if (tool) sink.onTool(tool); return }
    case 'tool_result_upload_wait': case 'tool_catalog_changed': case 'tool_storm_suppressed': case 'upstream_silent_waiting': {
      const status = runtimeStatusFromEvent(event); if (status) sink.onRuntimeStatus?.(status); return
    }
    case 'approval_requested': await handleApprovalRequest(event, sink); return
    case 'approval_resolved': handleApprovalResolved(event, sink); return
    case 'user_input_requested': sink.onUserInput(userInputRequestFromCore(event)); return
    case 'user_input_resolved':
      sink.onUserInputStatus({ itemId: event.itemId ?? event.inputId ?? `input_${event.seq ?? Date.now()}`, status: event.status === 'cancelled' ? 'cancelled' : 'submitted' }); return
    case 'compaction_started': sink.onCompaction(compactionFromEvent(event, 'running')); return
    case 'compaction_completed': sink.onCompaction(compactionFromEvent(event, 'success')); return
    case 'goal_updated': sink.onGoal({ threadId: event.threadId ?? event.goal?.threadId ?? '', goal: event.goal ? goalFromCore(event.goal) : null, createdAt: event.timestamp }); return
    case 'goal_cleared': sink.onGoal({ threadId: event.threadId ?? '', goal: null, cleared: true, createdAt: event.timestamp }); return
    case 'todos_updated': sink.onTodos?.({ threadId: event.threadId ?? event.todos?.threadId ?? '', todos: event.todos ? todosFromCore(event.todos) : null, createdAt: event.timestamp }); return
    case 'todos_cleared': sink.onTodos?.({ threadId: event.threadId ?? '', todos: null, cleared: true, createdAt: event.timestamp }); return
    case 'usage': if (event.usage) sink.onUsage?.(usageFromCore(event.usage)); return
  }
}
