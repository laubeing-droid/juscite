import type { AgentProvider, ThreadEventSink } from '../agent/types'
import { getProvider } from '../agent/registry'
import { rendererRuntimeClient } from '../agent/runtime-client'
import i18n from '../i18n'
import { formatRuntimeError } from '../lib/format-runtime-error'
import { getDefaultThreadTitle } from '../lib/thread-title'
import { isInternalTemporaryWorkspace, normalizeWorkspaceRoot } from '../lib/workspace-path'
import type { ChatState, ChatStoreGet, ChatStoreSet } from './chat-store-types'
import { hydrateBlockModelLabels, rememberCodeWorkspaceRoots } from './chat-store-helpers'
import {
  clearedThreadSelection, findLatestUserBlockId, findReusableEmptyThreadId,
  settlePendingRuntimeWorkAfterInterrupt, threadSnapshotLooksRunning
} from './chat-store-runtime-helpers'
import { clearBusyWatchdog, resetBusyRecoveryAttempts } from './chat-store-schedulers'
import {
  armBusyWatchdog, buildThreadEventSink, clearWatchedCompletionNotification, isCodeThread,
  shouldOpenSettingsForError, syncTurnCompletionPoll, watchTurnCompletionNotification
} from './chat-store-runtime'
import { runSendMessage } from './chat-store-send-message'

type SseAbortRef = { current: AbortController | null }
type StoreActionContext = { set: ChatStoreSet; get: ChatStoreGet; sseAbortRef: SseAbortRef }
export type ThreadActionCtx = StoreActionContext & {
  waitForPendingThreadCreation: () => Promise<void>
  hadPendingThreadCreation: () => boolean
}

let drainingQueuedMessages = false
let scheduledStreamRecoveryTimer: ReturnType<typeof setTimeout> | null = null
const STREAM_RECOVERY_RETRY_DELAY_MS = 1200

export async function ensureRuntimeReadyForAction(set: ChatStoreSet, get: ChatStoreGet): Promise<boolean> {
  if (get().runtimeConnection === 'ready') return true
  await get().probeRuntime('user')
  if (get().runtimeConnection === 'ready') return true
  if (!get().error) set({ error: i18n.t('common:runtimeActionNeedsConnection') })
  return false
}

export function subscribeThreadEventsWithRecovery(
  provider: AgentProvider,
  threadId: string,
  sinceSeq: number,
  sink: ThreadEventSink,
  signal: AbortSignal,
  get: ChatStoreGet
): void {
  void provider.subscribeThreadEvents(threadId, sinceSeq, sink, signal)
    .catch(() => undefined)
    .then(() => {
      if (signal.aborted) return
      const state = get()
      if (state.activeThreadId !== threadId || !state.busy) return
      if (scheduledStreamRecoveryTimer) return
      scheduledStreamRecoveryTimer = setTimeout(() => {
        scheduledStreamRecoveryTimer = null
        const cur = get()
        if (cur.activeThreadId === threadId && cur.busy) void cur.recoverActiveTurn()
      }, STREAM_RECOVERY_RETRY_DELAY_MS)
    })
}

async function runCreateThread(
  { set, get, sseAbortRef }: StoreActionContext,
  options: Parameters<ChatState['createThread']>[0] = {}
): Promise<void> {
  const initialState = get()
  const prevThread = initialState.activeThreadId ? initialState.threads.find((t) => t.id === initialState.activeThreadId) ?? null : null
  if (initialState.runtimeConnection === 'ready') {
    const nextWatch = { ...initialState.watchTurnCompletion }
    if (initialState.activeThreadId && initialState.busy) {
      nextWatch[initialState.activeThreadId] = true
      watchTurnCompletionNotification(initialState.activeThreadId)
    }
    sseAbortRef.current?.abort(); sseAbortRef.current = null
    clearBusyWatchdog(); resetBusyRecoveryAttempts()
    set({ ...clearedThreadSelection(), watchTurnCompletion: nextWatch, error: null, runtimeErrorDetail: null })
    syncTurnCompletionPoll(set, get)
  }
  if (!(await ensureRuntimeReadyForAction(set, get))) return
  try {
    const p = getProvider()
    const settings = await rendererRuntimeClient.getSettings()
    const workspaceRoot = normalizeWorkspaceRoot(options.workspaceRoot)
      || (prevThread && !isInternalTemporaryWorkspace(prevThread.workspace) ? normalizeWorkspaceRoot(prevThread.workspace) : '')
      || normalizeWorkspaceRoot(settings.workspaceRoot)
    if (!workspaceRoot) { await get().chooseWorkspace({ createThreadAfter: true }); return }
    set({ codeWorkspaceRoots: rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]) })
    const reusableId = options.forceNew ? null : await findReusableEmptyThreadId(get(), p, workspaceRoot, (t) => isCodeThread(t, get().clawChannels))
    if (reusableId) {
      if (get().activeThreadId !== reusableId) await get().selectThread(reusableId)
      else set({ error: null, runtimeErrorDetail: null })
      return
    }
    const t = await p.createThread({ workspace: workspaceRoot, title: getDefaultThreadTitle(), mode: 'agent' })
    set((s) => ({
      activeThreadId: t.id,
      codeWorkspaceRoots: rememberCodeWorkspaceRoots(s.codeWorkspaceRoots, [workspaceRoot, t.workspace]),
      threads: s.threads.some((item) => item.id === t.id) ? s.threads : [t, ...s.threads]
    }))
    await get().selectThread(t.id)
    await get().refreshThreads()
  } catch (e) {
    set({ error: formatRuntimeError(e), ...(shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {}) })
  }
}

async function runRecoverActiveTurn({ set, get, sseAbortRef }: StoreActionContext, activeThreadId: string): Promise<boolean> {
  const state = get(), p = getProvider()
  sseAbortRef.current?.abort(); sseAbortRef.current = null; clearBusyWatchdog()
  try {
    const detail = await p.getThreadDetail(activeThreadId)
    if (get().activeThreadId !== activeThreadId) return false
    const blocks = hydrateBlockModelLabels(activeThreadId, detail.blocks)
    const busy = threadSnapshotLooksRunning(blocks, detail.threadStatus)
    const settledBlocks = !busy && detail.threadStatus?.trim() ? settlePendingRuntimeWorkAfterInterrupt(blocks) : blocks
    const currentTurnUserId = busy ? state.currentTurnUserId ?? detail.latestUserMessageId ?? findLatestUserBlockId(settledBlocks) : null
    set((s) => ({
      activeThreadId, activeThreadGoal: detail.goal ?? null, activeThreadTodos: detail.todos ?? null,
      blocks: settledBlocks, lastSeq: detail.latestSeq, appliedSeq: 0, liveReasoning: '', liveAssistant: '',
      error: null, busy, currentTurnId: busy ? state.currentTurnId ?? detail.latestTurnId ?? null : null,
      currentTurnUserId, turnDurationByUserId: detail.turnDurationByUserId ?? {}, queuedMessages: s.queuedMessages
    }))
    const ac = new AbortController()
    sseAbortRef.current = ac
    subscribeThreadEventsWithRecovery(p, activeThreadId, detail.latestSeq, buildThreadEventSink(set, get, { threadId: activeThreadId, signal: ac.signal }), ac.signal, get)
    if (busy) armBusyWatchdog(set, get)
    else { resetBusyRecoveryAttempts(); if (get().queuedMessages.length > 0) void get().drainQueuedMessages() }
    return busy
  } catch (e) {
    if (get().activeThreadId !== activeThreadId) return false
    set({ error: formatRuntimeError(e), ...(shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {}) })
    if (state.busy) armBusyWatchdog(set, get)
    return state.busy
  }
}

async function runSelectThread({ set, get, sseAbortRef }: StoreActionContext, id: string): Promise<void> {
  if (!(await ensureRuntimeReadyForAction(set, get))) return
  const prevId = get().activeThreadId, prevBusy = get().busy
  const nextWatch = { ...get().watchTurnCompletion }
  delete nextWatch[id]; clearWatchedCompletionNotification(id)
  if (prevId && prevId !== id && prevBusy) { nextWatch[prevId] = true; watchTurnCompletionNotification(prevId) }
  const nextUnread = { ...get().unreadThreadIds }; delete nextUnread[id]
  sseAbortRef.current?.abort(); sseAbortRef.current = null
  const p = getProvider()
  try {
    resetBusyRecoveryAttempts(); clearBusyWatchdog()
    const detail = await p.getThreadDetail(id)
    const blocks = hydrateBlockModelLabels(id, detail.blocks)
    const busy = threadSnapshotLooksRunning(blocks, detail.threadStatus)
    set({
      watchTurnCompletion: nextWatch, unreadThreadIds: nextUnread, activeThreadId: id,
      activeThreadGoal: detail.goal ?? null, activeThreadTodos: detail.todos ?? null, blocks,
      lastSeq: detail.latestSeq, appliedSeq: 0, liveReasoning: '', liveAssistant: '', error: null,
      runtimeErrorDetail: null, busy, currentTurnId: busy ? detail.latestTurnId ?? null : null,
      currentTurnUserId: busy ? detail.latestUserMessageId ?? findLatestUserBlockId(blocks) : null,
      turnStartedAtByUserId: {}, turnDurationByUserId: detail.turnDurationByUserId ?? {},
      turnReasoningFirstAtByUserId: {}, turnReasoningLastAtByUserId: {}, inspectorSelectedId: null, queuedMessages: []
    })
    syncTurnCompletionPoll(set, get)
    const ac = new AbortController()
    sseAbortRef.current = ac
    subscribeThreadEventsWithRecovery(p, id, detail.latestSeq, buildThreadEventSink(set, get, { threadId: id, signal: ac.signal }), ac.signal, get)
    if (busy) armBusyWatchdog(set, get)
  } catch (e) {
    set({ error: formatRuntimeError(e), ...(shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {}) })
  }
}

export function createThreadActions(
  baseCtx: StoreActionContext
): Pick<ChatState, 'createThread' | 'recoverActiveTurn' | 'selectThread' | 'drainQueuedMessages' | 'removeQueuedMessage' | 'sendMessage'> {
  let activeTurnRecovery: { threadId: string; promise: Promise<boolean> } | null = null
  let pendingThreadCreation: Promise<void> | null = null
  let hadPendingOnLastWait = false
  const ctx: ThreadActionCtx = {
    ...baseCtx,
    hadPendingThreadCreation: () => hadPendingOnLastWait,
    waitForPendingThreadCreation: async () => {
      hadPendingOnLastWait = Boolean(pendingThreadCreation)
      while (pendingThreadCreation) await pendingThreadCreation
    }
  }
  return {
    createThread: (options = {}) => {
      const task = runCreateThread(baseCtx, options)
      pendingThreadCreation = task
      const clear = () => { if (pendingThreadCreation === task) pendingThreadCreation = null }
      void task.then(clear, clear)
      return task
    },
    recoverActiveTurn: () => {
      const activeThreadId = baseCtx.get().activeThreadId
      if (!activeThreadId) return Promise.resolve(false)
      if (activeTurnRecovery?.threadId === activeThreadId) return activeTurnRecovery.promise
      const promise = runRecoverActiveTurn(baseCtx, activeThreadId)
      const entry = { threadId: activeThreadId, promise }
      activeTurnRecovery = entry
      const clear = () => { if (activeTurnRecovery === entry) activeTurnRecovery = null }
      void promise.then(clear, clear)
      return promise
    },
    selectThread: (id) => runSelectThread(baseCtx, id),
    drainQueuedMessages: async () => {
      if (drainingQueuedMessages) return
      drainingQueuedMessages = true
      try {
        while (true) {
          const state = baseCtx.get(), next = state.queuedMessages[0]
          if (!next || state.busy) return
          if (!(await baseCtx.get().sendMessage(next.text, next.mode, { queued: next }))) return
        }
      } finally { drainingQueuedMessages = false }
    },
    removeQueuedMessage: (id) => baseCtx.set((s) => ({ queuedMessages: s.queuedMessages.filter((m) => m.id !== id) })),
    sendMessage: (text, mode, overrides) => runSendMessage(ctx, text, mode, overrides)
  }
}