import type {
  ChatBlock, CompactionBlock, CompactionEventPayload, ReviewBlock, ReviewEventPayload,
  RuntimeErrorEventPayload, RuntimeStatusEventPayload, ThreadDeltaEvent, ThreadEventSink,
  ToolBlock, ToolEventPayload, UserInputRequestPayload, UserInputStatusPayload, UserMessageEventPayload
} from '../agent/types'
import { upsertApprovalBlock } from '../agent/juscite-mapper'
import i18n from '../i18n'
import { describeRuntimeError } from '../lib/format-runtime-error'
import type { ChatState, ChatStoreGet, ChatStoreSet } from './chat-store-types'
import { rememberTurnModel } from './chat-store-helpers'
import {
  collectAssistantTextForTurn, reconcileOptimisticUserBlock,
  settlePendingRuntimeWorkAfterInterrupt, upsertUserBlock
} from './chat-store-runtime-helpers'
import { clearBusyWatchdog, resetBusyRecoveryAttempts } from './chat-store-schedulers'
import {
  armBusyWatchdog, clearRuntimeStreamRecoveringError, clearWatchedCompletionNotification,
  finalizeTurnTiming, flushLiveBlocks, goalTimelineText, isInsufficientBalanceError,
  isInterruptSettledError, isTerminalTurnFailure, isUserInputInterruptError, notifyTurnComplete,
  rememberCompletionNotificationKey, runtimeErrorDetail, runtimeErrorPayloadToError,
  runtimeEventStartedAt, runtimeStatusText, syncTurnCompletionPoll, takePendingClawFeishuMirror,
  upsertRuntimeErrorBlock
} from './chat-store-runtime'

export type ThreadEventSinkBinding = { threadId?: string; signal?: AbortSignal }
type SinkCtx = { set: ChatStoreSet; get: ChatStoreGet; boundThreadId: string; isCurrent: () => boolean }

function handleUserMessage(ctx: SinkCtx, ev: UserMessageEventPayload): void {
  const snap = ctx.get()
  const optId = snap.currentTurnUserId
  const optBlock = optId ? snap.blocks.find((b): b is Extract<ChatBlock, { kind: 'user' }> => b.kind === 'user' && b.id === optId) : undefined
  const chipThreadId = ctx.boundThreadId || snap.activeThreadId || ''
  if (optBlock?.modelLabel && ev.itemId && chipThreadId) rememberTurnModel(chipThreadId, ev.itemId, optBlock.modelLabel)
  ctx.set((s) => {
    if (!ctx.isCurrent()) return {}
    resetBusyRecoveryAttempts()
    const flushed = flushLiveBlocks(s)
    const baseBlocks = flushed.blocks ?? s.blocks
    const curOptId = s.currentTurnUserId
    const reconciled = curOptId && curOptId !== ev.itemId && baseBlocks.some((b) => b.kind === 'user' && b.id === curOptId)
      ? reconcileOptimisticUserBlock(baseBlocks, curOptId, ev.itemId, ev.text, ev.modelLabel)
      : baseBlocks
    armBusyWatchdog(ctx.set, ctx.get)
    return {
      ...flushed, blocks: upsertUserBlock(reconciled, ev), busy: true,
      currentTurnId: ev.turnId ?? s.currentTurnId, currentTurnUserId: ev.itemId,
      turnStartedAtByUserId: { ...s.turnStartedAtByUserId, [ev.itemId]: s.turnStartedAtByUserId[ev.itemId] ?? runtimeEventStartedAt(ev.createdAt) },
      error: null, runtimeErrorDetail: null
    }
  })
}

function collectFreshDeltas(s: ChatState, deltas: ThreadDeltaEvent[]): { fresh: ThreadDeltaEvent[]; nextAppliedSeq: number } {
  const seenSeqs = new Set<number>()
  let maxAppliedSeq = s.appliedSeq
  const fresh: ThreadDeltaEvent[] = []
  for (const delta of deltas) {
    if (typeof delta.seq === 'number') {
      if (delta.seq <= s.appliedSeq || seenSeqs.has(delta.seq)) continue
      seenSeqs.add(delta.seq)
      if (delta.seq > maxAppliedSeq) maxAppliedSeq = delta.seq
    }
    fresh.push(delta)
  }
  return { fresh, nextAppliedSeq: maxAppliedSeq }
}

function handleDeltas(ctx: SinkCtx, deltas: ThreadDeltaEvent[]): void {
  ctx.set((s) => {
    if (!ctx.isCurrent() || deltas.length === 0) return {}
    resetBusyRecoveryAttempts()
    const { fresh, nextAppliedSeq } = collectFreshDeltas(s, deltas)
    const base: Partial<ChatState> = {
      error: clearRuntimeStreamRecoveringError(s.error),
      ...(nextAppliedSeq !== s.appliedSeq ? { appliedSeq: nextAppliedSeq } : {})
    }
    if (!s.busy) { base.busy = true; armBusyWatchdog(ctx.set, ctx.get) }
    let liveReasoning = s.liveReasoning
    let liveAssistant = s.liveAssistant
    let firstAt = s.turnReasoningFirstAtByUserId
    let lastAt = s.turnReasoningLastAtByUserId
    const userId = s.currentTurnUserId
    for (const delta of fresh) {
      if (delta.kind === 'agent_reasoning') {
        liveReasoning += delta.text
        if (userId) {
          const now = Date.now()
          if (typeof firstAt[userId] !== 'number') firstAt = { ...firstAt, [userId]: now }
          lastAt = { ...lastAt, [userId]: now }
        }
      } else {
        liveAssistant += delta.text
      }
    }
    return {
      ...base,
      ...(liveReasoning !== s.liveReasoning ? { liveReasoning } : {}),
      ...(liveAssistant !== s.liveAssistant ? { liveAssistant } : {}),
      ...(firstAt !== s.turnReasoningFirstAtByUserId ? { turnReasoningFirstAtByUserId: firstAt } : {}),
      ...(lastAt !== s.turnReasoningLastAtByUserId ? { turnReasoningLastAtByUserId: lastAt } : {})
    }
  })
}

function handleTool(ctx: SinkCtx, ev: ToolEventPayload): void {
  if (!ctx.isCurrent()) return
  ctx.set((s) => {
    resetBusyRecoveryAttempts()
    const base: Partial<ChatState> = {}
    if (!s.busy) { base.busy = true; armBusyWatchdog(ctx.set, ctx.get) }
    const idx = s.blocks.findIndex((b) => b.kind === 'tool' && b.id === ev.itemId)
    if (idx >= 0) {
      const cur = s.blocks[idx]
      if (cur.kind !== 'tool') return { ...base }
      const blocks = [...s.blocks]
      blocks[idx] = {
        ...cur, summary: ev.summary || cur.summary, status: ev.status,
        toolKind: ev.toolKind ?? cur.toolKind, detail: ev.detail ?? cur.detail,
        filePath: ev.filePath ?? cur.filePath, meta: ev.meta ?? cur.meta
      }
      return { ...base, blocks, error: clearRuntimeStreamRecoveringError(s.error) }
    }
    const flushed = flushLiveBlocks(s)
    const block: ToolBlock = {
      kind: 'tool', id: ev.itemId, createdAt: new Date().toISOString(), summary: ev.summary,
      status: ev.status, toolKind: ev.toolKind, detail: ev.detail, filePath: ev.filePath, meta: ev.meta
    }
    return { ...base, ...flushed, blocks: [...(flushed.blocks ?? s.blocks), block], error: clearRuntimeStreamRecoveringError(s.error) }
  })
}

function handleCompaction(ctx: SinkCtx, ev: CompactionEventPayload): void {
  if (!ctx.isCurrent()) return
  ctx.set((s) => {
    resetBusyRecoveryAttempts()
    const base: Partial<ChatState> = {}
    if (!s.busy && ev.status === 'running') { base.busy = true; armBusyWatchdog(ctx.set, ctx.get) }
    const idx = s.blocks.findIndex((b) => b.kind === 'compaction' && b.id === ev.itemId)
    if (idx >= 0) {
      const cur = s.blocks[idx]
      if (cur.kind !== 'compaction') return { ...base }
      const blocks = [...s.blocks]
      blocks[idx] = {
        ...cur, summary: ev.summary || cur.summary, status: ev.status, detail: ev.detail ?? cur.detail,
        auto: ev.auto ?? cur.auto, messagesBefore: ev.messagesBefore ?? cur.messagesBefore,
        messagesAfter: ev.messagesAfter ?? cur.messagesAfter, createdAt: cur.createdAt ?? ev.createdAt
      }
      return { ...base, blocks, error: clearRuntimeStreamRecoveringError(s.error) }
    }
    const flushed = flushLiveBlocks(s)
    const block: CompactionBlock = {
      kind: 'compaction', id: ev.itemId, createdAt: ev.createdAt ?? new Date().toISOString(), summary: ev.summary,
      status: ev.status, detail: ev.detail, auto: ev.auto, messagesBefore: ev.messagesBefore, messagesAfter: ev.messagesAfter
    }
    return { ...base, ...flushed, blocks: [...(flushed.blocks ?? s.blocks), block], error: clearRuntimeStreamRecoveringError(s.error) }
  })
}

function handleReview(ctx: SinkCtx, ev: ReviewEventPayload): void {
  if (!ctx.isCurrent()) return
  ctx.set((s) => {
    resetBusyRecoveryAttempts()
    const base: Partial<ChatState> = {}
    if (!s.busy && ev.status === 'running') { base.busy = true; armBusyWatchdog(ctx.set, ctx.get) }
    const idx = s.blocks.findIndex((b) => b.kind === 'review' && b.id === ev.itemId)
    if (idx >= 0) {
      const cur = s.blocks[idx]
      if (cur.kind !== 'review') return { ...base }
      const blocks = [...s.blocks]
      blocks[idx] = {
        ...cur, title: ev.title || cur.title, status: ev.status, target: ev.target ?? cur.target,
        reviewText: ev.reviewText ?? cur.reviewText, output: ev.output ?? cur.output, createdAt: cur.createdAt ?? ev.createdAt
      }
      return { ...base, blocks, error: clearRuntimeStreamRecoveringError(s.error) }
    }
    const flushed = flushLiveBlocks(s)
    const block: ReviewBlock = {
      kind: 'review', id: ev.itemId, createdAt: ev.createdAt ?? new Date().toISOString(),
      title: ev.title, status: ev.status, target: ev.target, reviewText: ev.reviewText, output: ev.output
    }
    return { ...base, ...flushed, blocks: [...(flushed.blocks ?? s.blocks), block], error: clearRuntimeStreamRecoveringError(s.error) }
  })
}

function handleUserInput(ctx: SinkCtx, req: UserInputRequestPayload): void {
  if (!ctx.isCurrent()) return
  resetBusyRecoveryAttempts()
  clearBusyWatchdog()
  ctx.set((s) => {
    if (s.blocks.some((b) => b.kind === 'user_input' && b.requestId === req.requestId)) return {}
    const flushed = flushLiveBlocks(s)
    return {
      ...flushed,
      blocks: [...(flushed.blocks ?? s.blocks), {
        kind: 'user_input', id: req.itemId, createdAt: new Date().toISOString(),
        requestId: req.requestId, questions: req.questions, status: 'pending' as const
      }],
      error: clearRuntimeStreamRecoveringError(s.error)
    }
  })
}

function handleUserInputStatus(ctx: SinkCtx, ev: UserInputStatusPayload): void {
  if (!ctx.isCurrent()) return
  resetBusyRecoveryAttempts()
  if (ev.status === 'submitted' && ctx.get().busy) armBusyWatchdog(ctx.set, ctx.get)
  ctx.set((s) => ({
    error: clearRuntimeStreamRecoveringError(s.error),
    blocks: s.blocks.map((b) =>
      b.kind === 'user_input' && b.id === ev.itemId
        ? b.status === 'submitted' && ev.status === 'error' && isUserInputInterruptError(ev.errorMessage)
          ? b : { ...b, status: ev.status, answers: ev.answers ?? b.answers, errorMessage: ev.errorMessage ?? b.errorMessage }
        : b
    )
  }))
}

function handleRuntimeStatus(ctx: SinkCtx, ev: RuntimeStatusEventPayload): void {
  if (!ctx.isCurrent()) return
  ctx.set((s) => {
    resetBusyRecoveryAttempts()
    const base: Partial<ChatState> = {}
    if (!s.busy) { base.busy = true; armBusyWatchdog(ctx.set, ctx.get) }
    const flushed = flushLiveBlocks(s)
    const baseBlocks = flushed.blocks ?? s.blocks
    const block: ChatBlock = {
      kind: 'system', id: ev.itemId, createdAt: ev.createdAt ?? new Date().toISOString(), text: runtimeStatusText(ev),
      ...(ev.kind === 'upstream_silent_waiting' ? { code: 'upstream_silent_waiting', severity: 'warning' as const } : {})
    }
    const idx = baseBlocks.findIndex((c) => c.kind === 'system' && c.id === ev.itemId)
    const blocks = [...baseBlocks]
    if (idx >= 0) blocks[idx] = block
    else blocks.push(block)
    return { ...base, ...flushed, blocks, error: clearRuntimeStreamRecoveringError(s.error) }
  })
}

function handleRuntimeError(ctx: SinkCtx, ev: RuntimeErrorEventPayload): void {
  if (!ctx.isCurrent()) return
  resetBusyRecoveryAttempts()
  ctx.set((s) => {
    const flushed = flushLiveBlocks(s)
    const view = describeRuntimeError(runtimeErrorPayloadToError(ev))
    const block: Extract<ChatBlock, { kind: 'system' }> = {
      kind: 'system', id: ev.itemId, createdAt: ev.createdAt ?? new Date().toISOString(), text: view.summary,
      ...(view.code ? { code: view.code } : {}), ...(view.detail ? { detail: view.detail } : {}), severity: ev.severity ?? 'error'
    }
    return { ...flushed, blocks: upsertRuntimeErrorBlock(flushed.blocks ?? s.blocks, block), error: clearRuntimeStreamRecoveringError(s.error) }
  })
}

function handleGoal(ctx: SinkCtx, ev: Parameters<ThreadEventSink['onGoal']>[0]): void {
  if (!ctx.isCurrent() || !ev.threadId) return
  resetBusyRecoveryAttempts()
  ctx.set((s) => {
    const updatedAt = ev.goal?.updatedAt ?? ev.createdAt ?? new Date().toISOString()
    const nextThreads = s.threads.map((t) => t.id === ev.threadId ? { ...t, goal: ev.goal, updatedAt } : t)
    if (s.activeThreadId !== ev.threadId) return { threads: nextThreads }
    const flushed = flushLiveBlocks(s)
    const block: ChatBlock = {
      kind: 'system', id: `goal-${ev.threadId}-${updatedAt}-${ev.goal?.status ?? 'cleared'}`,
      createdAt: updatedAt, text: goalTimelineText(ev.goal, ev.cleared)
    }
    return { ...flushed, activeThreadGoal: ev.goal, threads: nextThreads, blocks: [...(flushed.blocks ?? s.blocks), block], error: clearRuntimeStreamRecoveringError(s.error) }
  })
}

function handleTodos(ctx: SinkCtx, ev: Parameters<NonNullable<ThreadEventSink['onTodos']>>[0]): void {
  if (!ctx.isCurrent() || !ev.threadId) return
  resetBusyRecoveryAttempts()
  ctx.set((s) => {
    const todos = ev.cleared ? null : ev.todos
    const updatedAt = todos?.updatedAt ?? ev.createdAt ?? new Date().toISOString()
    const nextThreads = s.threads.map((t) => t.id === ev.threadId ? { ...t, todos, updatedAt } : t)
    return s.activeThreadId === ev.threadId
      ? { activeThreadTodos: todos, threads: nextThreads, error: clearRuntimeStreamRecoveringError(s.error) }
      : { threads: nextThreads }
  })
}

function handleTurnComplete(ctx: SinkCtx): void {
  if (!ctx.isCurrent()) return
  resetBusyRecoveryAttempts()
  clearBusyWatchdog()
  const snap = ctx.get()
  const completedKey = snap.currentTurnId ? `turn:${snap.currentTurnId}` : `active:${snap.activeThreadId ?? 'unknown'}:${snap.lastSeq}`
  const pendingMirror = takePendingClawFeishuMirror(snap.currentTurnId)
  const mirrorText = pendingMirror ? collectAssistantTextForTurn(snap.blocks, pendingMirror.userBlockId, snap.liveAssistant) : ''
  ctx.set((s) => {
    const base = flushLiveBlocks(s, { ...finalizeTurnTiming(s), error: null, runtimeErrorDetail: null, currentTurnId: null })
    if (s.busy) base.busy = false
    if (s.activeThreadId) {
      const w = { ...s.watchTurnCompletion }; delete w[s.activeThreadId]; clearWatchedCompletionNotification(s.activeThreadId); base.watchTurnCompletion = w
      const u = { ...s.unreadThreadIds }; delete u[s.activeThreadId]; base.unreadThreadIds = u
    }
    return base
  })
  if (pendingMirror && mirrorText && typeof window.dsGui?.mirrorClawChannelMessage === 'function') {
    void window.dsGui.mirrorClawChannelMessage(pendingMirror.threadId, mirrorText, 'assistant').catch(() => undefined)
  }
  notifyTurnComplete(snap.activeThreadId, snap, completedKey)
  syncTurnCompletionPoll(ctx.set, ctx.get)
  void ctx.get().refreshThreads()
  void ctx.get().drainQueuedMessages()
}

function handleError(ctx: SinkCtx, err: Error): void {
  if (!ctx.isCurrent()) return
  resetBusyRecoveryAttempts()
  clearBusyWatchdog()
  const state = ctx.get()
  const view = describeRuntimeError(err)
  const message = view.summary
  const detail = runtimeErrorDetail(err)
  const interrupted = isInterruptSettledError(err, message)
  const insufficientBalance = isInsufficientBalanceError(err)
  const terminalTurnFailure = isTerminalTurnFailure(err)
  takePendingClawFeishuMirror(state.currentTurnId)
  if (!interrupted && typeof window !== 'undefined' && typeof window.dsGui?.logError === 'function') {
    void window.dsGui.logError('turn-error', err.message || message, {
      code: view.code, threadId: state.activeThreadId, turnId: state.currentTurnId, detail
    }).catch(() => undefined)
  }
  ctx.set((s) => {
    const out = flushLiveBlocks(s, {
      ...finalizeTurnTiming(s),
      error: interrupted || (terminalTurnFailure && !insufficientBalance) ? null : message,
      runtimeErrorDetail: interrupted || (terminalTurnFailure && !insufficientBalance) ? null : detail || null
    })
    if (terminalTurnFailure && !interrupted && !insufficientBalance) {
      out.blocks = upsertRuntimeErrorBlock(out.blocks ?? s.blocks, {
        kind: 'system', id: `turn-error-${s.currentTurnId ?? s.currentTurnUserId ?? 'current'}`,
        createdAt: new Date().toISOString(), text: message,
        ...(view.code ? { code: view.code } : {}), ...(detail ? { detail } : {}), severity: 'error'
      })
    }
    if (!s.busy || interrupted || insufficientBalance || terminalTurnFailure) {
      out.busy = false; out.currentTurnId = null; out.currentTurnUserId = null
      out.blocks = settlePendingRuntimeWorkAfterInterrupt(out.blocks ?? s.blocks)
    }
    return out
  })
  if (insufficientBalance && state.activeThreadId && typeof window.dsGui?.showTurnCompleteNotification === 'function'
    && rememberCompletionNotificationKey(`insufficient_balance:${state.activeThreadId}`)) {
    void window.dsGui.showTurnCompleteNotification({
      threadId: state.activeThreadId,
      title: i18n.t('common:runtimeInsufficientBalanceNotificationTitle'),
      body: i18n.t('common:runtimeInsufficientBalanceNotificationBody')
    }).catch(() => undefined)
  }
  if (ctx.get().busy) armBusyWatchdog(ctx.set, ctx.get)
}

export function buildThreadEventSink(set: ChatStoreSet, get: ChatStoreGet, binding: ThreadEventSinkBinding = {}): ThreadEventSink {
  const boundThreadId = binding.threadId?.trim() ?? ''
  const isCurrent = (): boolean => !binding.signal?.aborted && (!boundThreadId || get().activeThreadId === boundThreadId)
  const ctx: SinkCtx = { set, get, boundThreadId, isCurrent }
  return {
    onSeq: (seq) => { if (!isCurrent()) return; resetBusyRecoveryAttempts(); set((s) => ({ lastSeq: seq, error: clearRuntimeStreamRecoveringError(s.error) })) },
    onUserMessage: (ev) => handleUserMessage(ctx, ev),
    onDeltas: (deltas) => handleDeltas(ctx, deltas),
    onTool: (ev) => handleTool(ctx, ev),
    onCompaction: (ev) => handleCompaction(ctx, ev),
    onReview: (ev) => handleReview(ctx, ev),
    onApproval: (req) => set((s) => {
      if (!isCurrent()) return {}
      resetBusyRecoveryAttempts()
      const flushed = flushLiveBlocks(s)
      return { ...flushed, blocks: upsertApprovalBlock(flushed.blocks ?? s.blocks, req), error: clearRuntimeStreamRecoveringError(s.error) }
    }),
    onUserInput: (req) => handleUserInput(ctx, req),
    onUserInputStatus: (ev) => handleUserInputStatus(ctx, ev),
    onRuntimeStatus: (ev) => handleRuntimeStatus(ctx, ev),
    onRuntimeError: (ev) => handleRuntimeError(ctx, ev),
    onGoal: (ev) => handleGoal(ctx, ev),
    onTodos: (ev) => handleTodos(ctx, ev),
    onTurnComplete: () => handleTurnComplete(ctx),
    onError: (err) => handleError(ctx, err),
    onUsage: () => { if (isCurrent()) set((s) => ({ usageRefreshKey: s.usageRefreshKey + 1 })) }
  }
}
