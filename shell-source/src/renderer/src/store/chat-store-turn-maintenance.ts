import { getProvider } from '../agent/registry'
import i18n from '../i18n'
import { formatRuntimeError, getRuntimeErrorCode } from '../lib/format-runtime-error'
import { markThreadFork, readThreadForkRegistry, saveThreadForkRegistry } from '../lib/thread-fork-registry'
import type { ChatState, ChatStoreGet, ChatStoreSet } from './chat-store-types'
import { settlePendingRuntimeWorkAfterInterrupt } from './chat-store-runtime-helpers'
import { clearBusyWatchdog, resetBusyRecoveryAttempts } from './chat-store-schedulers'
import {
  armBusyWatchdog, buildFollowupMessageFromUserInput, finalizeTurnTiming, flushLiveBlocks,
  forkedMessageCount, forkedTurnCount, shouldOpenSettingsForError
} from './chat-store-runtime'

export type MaintenanceCtx = { set: ChatStoreSet; get: ChatStoreGet; sseAbortRef: { current: AbortController | null } }

const INTERRUPT_PENDING_SEND_WAIT_MS = 15_000
const INTERRUPT_PENDING_SEND_POLL_MS = 25

export function setMaintenanceError(set: ChatStoreSet, error: unknown): void {
  set({
    error: formatRuntimeError(error),
    ...(shouldOpenSettingsForError(error) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {})
  })
}

export function settleInterruptedTurn(set: ChatStoreSet): void {
  resetBusyRecoveryAttempts()
  clearBusyWatchdog()
  set((s) => {
    const out = flushLiveBlocks(s, {
      ...finalizeTurnTiming(s), busy: false, currentTurnId: null, currentTurnUserId: null, error: null
    })
    return { ...out, blocks: settlePendingRuntimeWorkAfterInterrupt(out.blocks ?? s.blocks) }
  })
}

export async function runRewindAndResend({ set, get }: MaintenanceCtx, userBlockId: string, newText: string): Promise<void> {
  const trimmed = newText.trim()
  if (!trimmed) return
  const state = get()
  if (state.busy) { set({ error: i18n.t('common:rewindBusyError') }); return }
  const idx = state.blocks.findIndex((b) => b.id === userBlockId && b.kind === 'user')
  if (idx < 0) return
  const activeThreadId = state.activeThreadId, p = getProvider()
  const sourceTurnId = userBlockId.startsWith('item_') && userBlockId.endsWith('_user')
    ? userBlockId.slice('item_'.length, userBlockId.length - '_user'.length) : null
  if (!sourceTurnId || !activeThreadId || typeof p.forkThread !== 'function') {
    set({ error: i18n.t('common:rewindBusyError') }); return
  }
  try {
    const parentThread = state.threads.find((t) => t.id === activeThreadId) ?? { id: activeThreadId, title: activeThreadId.slice(0, 8) }
    const forked = await p.forkThread(activeThreadId, { beforeTurnId: sourceTurnId })
    saveThreadForkRegistry(markThreadFork(forked.id, parentThread, {
      createdAt: forked.forkedAt ?? new Date().toISOString(),
      forkedFromMessageCount: forked.forkedFromMessageCount ?? forkedMessageCount(state.blocks.slice(0, idx)),
      forkedFromTurnCount: forked.forkedFromTurnCount ?? forkedTurnCount(state.blocks.slice(0, idx))
    }, readThreadForkRegistry()))
    await get().refreshThreads()
    await get().selectThread(forked.id)
    await get().sendMessage(trimmed)
  } catch (e) { setMaintenanceError(set, e) }
}

export async function runResolveApproval(
  { set, get }: MaintenanceCtx,
  blockId: string,
  decision: 'allow' | 'deny',
  reason?: string
): Promise<void> {
  const { blocks, activeThreadId, sidePanel, sideConversations } = get()
  const side = sidePanel.activeSideId ? sideConversations[sidePanel.activeSideId] : undefined
  const mainBlock = blocks.find((b) => b.id === blockId)
  const sideBlock = side?.parentThreadId === activeThreadId ? side?.blocks.find((b) => b.id === blockId) : undefined
  const block = mainBlock ?? sideBlock
  const sideId = mainBlock ? undefined : side?.threadId
  if (!block || block.kind !== 'approval' || block.status !== 'pending') return
  const p = getProvider()
  if (typeof p.submitApprovalDecision !== 'function') { set({ error: i18n.t('common:runtimeFeatureUnsupported') }); return }
  try {
    await p.submitApprovalDecision(block.approvalId, decision, false, typeof reason === 'string' && reason.trim() ? reason.trim() : undefined)
    set((s) => {
      const status: 'allowed' | 'denied' = decision === 'allow' ? 'allowed' : 'denied'
      const update = (b: (typeof s.blocks)[number]) => b.id === blockId && b.kind === 'approval' && b.status === 'pending' ? { ...b, status } : b
      const current = sideId ? s.sideConversations[sideId] : undefined
      return sideId
        ? (current ? { sideConversations: { ...s.sideConversations, [sideId]: { ...current, blocks: current.blocks.map(update) } } } : {})
        : { blocks: s.blocks.map(update) }
    })
  } catch (e) {
    const msg = formatRuntimeError(e)
    void window.dsGui.logError('approval', 'Failed to submit approval decision', { message: msg, blockId }).catch(() => undefined)
    set((s) => {
      const current = sideId ? s.sideConversations[sideId] : undefined
      return {
        error: msg, ...(shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {}),
        ...(sideId
          ? (current ? { sideConversations: { ...s.sideConversations, [sideId]: { ...current, error: msg } } } : {})
          : { blocks: s.blocks.map((b) => b.id === blockId && b.kind === 'approval' && b.status === 'pending' ? { ...b, status: 'error' as const, errorMessage: msg } : b) })
      }
    })
  }
}

async function submitUserInputWithFallback(
  { set, get }: MaintenanceCtx,
  blockId: string,
  block: Extract<ChatState['blocks'][number], { kind: 'user_input' }>,
  action: Extract<Parameters<ChatState['resolveUserInput']>[1], { kind: 'submit' }>
): Promise<void> {
  const p = getProvider(), state = get()
  if (typeof p.submitUserInputResponse !== 'function') throw new Error(i18n.t('common:runtimeUserInputUnsupported'))
  try {
    await p.submitUserInputResponse(block.requestId, action.answers, action.skipped)
  } catch (err) {
    if (getRuntimeErrorCode(err) === 'runtime_request_user_input_unsupported'
      && typeof p.interruptTurn === 'function' && state.activeThreadId && state.currentTurnId) {
      const followupText = buildFollowupMessageFromUserInput(block.questions, action.answers)
      set((s) => ({
        queuedMessages: [...s.queuedMessages, { id: `q-${Date.now()}-${s.queuedMessages.length}`, text: followupText }],
        blocks: s.blocks.map((b) => b.id === blockId && b.kind === 'user_input' ? { ...b, status: 'submitted' as const, answers: action.answers } : b)
      }))
      await p.interruptTurn(state.activeThreadId, state.currentTurnId, { reason: 'replaced' })
      settleInterruptedTurn(set)
      void get().refreshThreads(); void get().drainQueuedMessages()
      return
    }
    throw err
  }
  if (get().busy) armBusyWatchdog(set, get)
  set((s) => ({ blocks: s.blocks.map((b) => b.id === blockId && b.kind === 'user_input' ? { ...b, status: 'submitted' as const, answers: action.answers } : b) }))
}

export async function runResolveUserInput(
  ctx: MaintenanceCtx,
  blockId: string,
  action: Parameters<ChatState['resolveUserInput']>[1]
): Promise<void> {
  const { set, get } = ctx
  const block = get().blocks.find((b) => b.id === blockId)
  if (!block || block.kind !== 'user_input' || block.status !== 'pending') return
  const p = getProvider(), originalThreadId = get().activeThreadId
  try {
    if (action.kind === 'submit') { await submitUserInputWithFallback(ctx, blockId, block, action); return }
    if (typeof p.cancelUserInput !== 'function') throw new Error(i18n.t('common:runtimeUserInputUnsupported'))
    await p.cancelUserInput(block.requestId)
    set((s) => ({ blocks: s.blocks.map((b) => b.id === blockId && b.kind === 'user_input' ? { ...b, status: 'cancelled' as const } : b) }))
  } catch (e) {
    if (originalThreadId && typeof p.getThreadDetail === 'function') {
      const detail = await p.getThreadDetail(originalThreadId).catch(() => null)
      if (get().activeThreadId !== originalThreadId) return
      const item = detail?.blocks.find((b) => b.kind === 'user_input' && b.requestId === block.requestId)
      if (item?.kind === 'user_input' && (item.status === 'submitted' || item.status === 'cancelled')) {
        set((s) => ({ blocks: s.blocks.map((b) => b.id === blockId ? { ...item, id: b.id } : b) }))
        return
      }
    }
    const msg = formatRuntimeError(e)
    void window.dsGui.logError('user-input', `Failed to resolve user input: ${msg}`, { blockId }).catch(() => undefined)
    set((s) => ({
      error: msg, ...(shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {}),
      blocks: s.blocks.map((b) => b.id === blockId && b.kind === 'user_input' ? { ...b, status: 'error' as const, errorMessage: msg } : b)
    }))
  }
}

export async function runInterrupt({ set, get, sseAbortRef }: MaintenanceCtx, options?: { discard?: boolean }): Promise<void> {
  const { activeThreadId } = get()
  if (!activeThreadId) return
  const p = getProvider()
  let currentTurnId = get().currentTurnId
  if (!currentTurnId) {
    const deadline = Date.now() + INTERRUPT_PENDING_SEND_WAIT_MS
    while (!currentTurnId && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, INTERRUPT_PENDING_SEND_POLL_MS))
      if (get().activeThreadId !== activeThreadId || !get().busy) return
      currentTurnId = get().currentTurnId
    }
    if (!currentTurnId) { settleInterruptedTurn(set); await get().recoverActiveTurn(); return }
  }
  const activeAbort = sseAbortRef.current
  sseAbortRef.current = null
  settleInterruptedTurn(set)
  // Fire POST /interrupt immediately with zero serial awaits before it, then abort SSE non-blockingly.
  const interruptPromise = p.interruptTurn(activeThreadId, currentTurnId, { discard: options?.discard === true, reason: 'user-stop' })
  activeAbort?.abort()
  try {
    await interruptPromise
  } catch (e) {
    const msg = formatRuntimeError(e)
    void window.dsGui.logError('interrupt', 'Failed to interrupt turn', { message: msg }).catch(() => undefined)
    setMaintenanceError(set, e)
  }
  void get().refreshThreads()
  if (get().activeThreadId === activeThreadId && sseAbortRef.current === null) await get().recoverActiveTurn()
}
