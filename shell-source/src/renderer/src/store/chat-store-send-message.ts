import type { AgentProvider } from '../agent/types'
import { getProvider } from '../agent/registry'
import { rendererRuntimeClient } from '../agent/runtime-client'
import i18n from '../i18n'
import { formatRuntimeError } from '../lib/format-runtime-error'
import { deriveThreadTitleFromPrompt, shouldAutoTitleThread } from '../lib/thread-title'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'
import { buildClawRuntimePrompt } from '@shared/app-settings'
import type { ChatState, ChatStoreGet, ChatStoreSet, SendMessageOverrides } from './chat-store-types'
import {
  activeClawChannel, hydrateBlockModelLabels, optimisticUserModelLabel,
  rememberCodeWorkspaceRoots, rememberTurnModel
} from './chat-store-helpers'
import {
  findReusableEmptyThreadId, hasPendingRuntimeWork, reconcileOptimisticUserBlock
} from './chat-store-runtime-helpers'
import { clearBusyWatchdog, resetBusyRecoveryAttempts } from './chat-store-schedulers'
import {
  armBusyWatchdog, buildThreadEventSink, isCodeThread, looksLikeActiveTurnError,
  rememberPendingClawFeishuMirror, shouldOpenSettingsForError
} from './chat-store-runtime'
import { ensureRuntimeReadyForAction, subscribeThreadEventsWithRecovery, type ThreadActionCtx } from './chat-store-thread-actions'

function rekeyRecord<T>(record: Record<string, T>, oldKey: string, newKey: string): Record<string, T> {
  if (record[oldKey] === undefined) return record
  const next = { ...record, [newKey]: record[oldKey] }
  delete next[oldKey]
  return next
}

function captureSendSnapshot(s: ChatState) {
  return {
    activeThreadId: s.activeThreadId, blocks: s.blocks, lastSeq: s.lastSeq,
    currentTurnId: s.currentTurnId, currentTurnUserId: s.currentTurnUserId,
    turnStartedAtByUserId: s.turnStartedAtByUserId, turnDurationByUserId: s.turnDurationByUserId,
    turnReasoningFirstAtByUserId: s.turnReasoningFirstAtByUserId,
    turnReasoningLastAtByUserId: s.turnReasoningLastAtByUserId, queuedMessages: s.queuedMessages
  }
}

type SendSnapshot = ReturnType<typeof captureSendSnapshot>

function reconcileSentUserBlock(
  set: ChatStoreSet,
  threadId: string,
  userBlockId: string,
  userMessageItemId: string | undefined,
  displayText: string,
  userModelChip: string | undefined
): void {
  if (userMessageItemId && userModelChip) rememberTurnModel(threadId, userMessageItemId, userModelChip)
  if (userMessageItemId && userMessageItemId !== userBlockId) {
    set((s) => ({
      blocks: hydrateBlockModelLabels(threadId, reconcileOptimisticUserBlock(s.blocks, userBlockId, userMessageItemId, displayText, userModelChip)),
      currentTurnUserId: s.currentTurnUserId === userBlockId ? userMessageItemId : s.currentTurnUserId,
      turnStartedAtByUserId: rekeyRecord(s.turnStartedAtByUserId, userBlockId, userMessageItemId),
      turnDurationByUserId: rekeyRecord(s.turnDurationByUserId, userBlockId, userMessageItemId),
      turnReasoningFirstAtByUserId: rekeyRecord(s.turnReasoningFirstAtByUserId, userBlockId, userMessageItemId),
      turnReasoningLastAtByUserId: rekeyRecord(s.turnReasoningLastAtByUserId, userBlockId, userMessageItemId)
    }))
  } else if (userMessageItemId && userModelChip) {
    set((s) => {
      const hydrated = hydrateBlockModelLabels(threadId, s.blocks)
      return hydrated === s.blocks ? {} : { blocks: hydrated }
    })
  }
}

async function resolveOrCreateSendThread(
  ctx: ThreadActionCtx,
  p: AgentProvider,
  snap: SendSnapshot,
  mode: string | undefined,
  generatedTitle: string,
  shouldAutoRename: boolean
): Promise<{ threadId: string; shouldRename: boolean } | null> {
  const { set, get } = ctx
  try {
    const settings = await rendererRuntimeClient.getSettings()
    const workspaceRoot = normalizeWorkspaceRoot(settings.workspaceRoot)
    if (!workspaceRoot) {
      set({ ...snap, busy: false, error: i18n.t('common:workspaceRequiredToCreateThread') })
      return null
    }
    set({ codeWorkspaceRoots: rememberCodeWorkspaceRoots(get().codeWorkspaceRoots, [workspaceRoot]) })
    const reusableId = await findReusableEmptyThreadId(get(), p, workspaceRoot, (t) => isCodeThread(t, get().clawChannels))
    const reusableThread = reusableId ? get().threads.find((t) => t.id === reusableId) ?? null : null
    const created = reusableId == null ? await p.createThread({ workspace: workspaceRoot, title: generatedTitle, mode: mode ?? 'agent' }) : null
    const threadId = reusableId ?? created?.id ?? null
    if (!threadId) throw new Error('Failed to resolve target thread id.')
    set((s) => ({
      activeThreadId: threadId,
      codeWorkspaceRoots: rememberCodeWorkspaceRoots(s.codeWorkspaceRoots, [workspaceRoot, created?.workspace]),
      lastSeq: 0, inspectorSelectedId: null,
      threads: created && !s.threads.some((t) => t.id === created.id) ? [created, ...s.threads] : s.threads
    }))
    void get().refreshThreads()
    return { threadId, shouldRename: shouldAutoRename && reusableId != null && shouldAutoTitleThread(reusableThread) }
  } catch (e) {
    void window.dsGui.logError('create-thread', 'Failed to create thread', { message: e instanceof Error ? e.message : String(e) }).catch(() => undefined)
    set({
      ...snap, busy: false, error: formatRuntimeError(e),
      ...(shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {})
    })
    return null
  }
}

function resolveComposerWireModel(get: ChatStoreGet, set: ChatStoreSet, overrides?: SendMessageOverrides): { wireModel: string; composerModel: string } | null {
  const queued = overrides?.queued
  const clawModel = activeClawChannel(get())?.model
  const overrideModel = overrides?.model?.trim()
  const composerModel = queued?.model ?? overrideModel ?? (get().route === 'claw' && clawModel ? clawModel : get().composerModel.trim())
  const { route, composerProviderId, composerModelGroups } = get()
  const scoped = route !== 'claw' && !queued && !overrideModel && composerProviderId && composerModel && composerModel !== 'auto'
  if (scoped && !composerModelGroups.some((g) => g.providerId === composerProviderId && g.modelIds.includes(composerModel))) {
    set({ error: '所选模型已失效，请重新选择模型或选择自动。', runtimeErrorDetail: null })
    return null
  }
  return { composerModel, wireModel: scoped ? `${composerProviderId}::${composerModel}` : composerModel }
}

async function finalizeAcceptedSend(
  ctx: ThreadActionCtx,
  p: AgentProvider,
  params: { activeThreadId: string; trimmedText: string; displayText: string; userBlockId: string; userModelChip?: string; shouldRename: boolean; generatedTitle: string },
  turnId: string,
  userMessageItemId: string | undefined,
  channel: ReturnType<typeof activeClawChannel>
): Promise<void> {
  const { set } = ctx
  reconcileSentUserBlock(set, params.activeThreadId, params.userBlockId, userMessageItemId, params.displayText, params.userModelChip)
  if (channel && typeof window.dsGui?.mirrorClawChannelMessage === 'function') {
    const mirror = await window.dsGui.mirrorClawChannelMessage(params.activeThreadId, params.trimmedText, 'user')
    if (mirror.ok) rememberPendingClawFeishuMirror(turnId, { threadId: params.activeThreadId, userBlockId: userMessageItemId ?? params.userBlockId, userText: params.trimmedText })
  }
  if (params.shouldRename) {
    const renamed = await p.renameThread(params.activeThreadId, params.generatedTitle).then(() => true).catch(() => false)
    if (renamed) set((s) => ({ threads: s.threads.map((t) => t.id === params.activeThreadId ? { ...t, title: params.generatedTitle } : t) }))
  }
}

async function dispatchSendRequest(
  ctx: ThreadActionCtx,
  p: AgentProvider,
  params: {
    activeThreadId: string; trimmedText: string; displayText: string; userDisplayText?: string
    mode?: string; wireModel: string; reasoningEffort?: string; userBlockId: string
    userModelChip?: string; attachmentIds: string[]; quoted: NonNullable<SendMessageOverrides['quoted']>
    threadBusyAtSend: boolean; now: number; shouldRename: boolean; generatedTitle: string
    overrides?: SendMessageOverrides; snap: SendSnapshot
  }
): Promise<boolean> {
  const { set, get, sseAbortRef } = ctx
  const { activeThreadId, trimmedText, displayText, userDisplayText, overrides, snap } = params
  sseAbortRef.current?.abort(); sseAbortRef.current = null; clearBusyWatchdog()
  try {
    const seqAtSend = get().lastSeq
    const channel = get().route === 'claw' ? activeClawChannel(get()) : null
    const runtimeText = channel ? buildClawRuntimePrompt(await rendererRuntimeClient.getSettings(), trimmedText, { channel }) : trimmedText
    const runtimeDisplayText = channel ? displayText : userDisplayText
    const guiPlan = overrides?.queued?.guiPlan ?? overrides?.guiPlan
    const { turnId, userMessageItemId } = await p.sendUserMessage(activeThreadId, runtimeText, {
      mode: params.mode, ...(params.wireModel ? { model: params.wireModel } : {}),
      ...(params.reasoningEffort ? { reasoningEffort: params.reasoningEffort } : {}),
      ...(runtimeDisplayText ? { displayText: runtimeDisplayText } : {}), ...(guiPlan ? { guiPlan } : {}),
      ...(params.attachmentIds.length ? { attachmentIds: params.attachmentIds } : {}),
      ...(params.quoted.length ? { quoted: params.quoted } : {}),
      ...(params.threadBusyAtSend ? { queue: true, clientRequestId: `q-${params.now}-${Math.random().toString(36).slice(2, 10)}` } : {})
    })
    if (userMessageItemId && turnId) overrides?.onAccepted?.({ threadId: activeThreadId, turnId, messageId: userMessageItemId })
    await finalizeAcceptedSend(ctx, p, params, turnId, userMessageItemId, channel)
    set({ currentTurnId: turnId })
    const ac = new AbortController()
    sseAbortRef.current = ac
    subscribeThreadEventsWithRecovery(p, activeThreadId, seqAtSend, buildThreadEventSink(set, get, { threadId: activeThreadId, signal: ac.signal }), ac.signal, get)
    armBusyWatchdog(set, get)
    await get().refreshThreads()
    return true
  } catch (e) {
    clearBusyWatchdog()
    void window.dsGui.logError('send-message', 'Failed to send message', { message: e instanceof Error ? e.message : String(e), threadId: activeThreadId }).catch(() => undefined)
    if (looksLikeActiveTurnError(e)) {
      set({ ...snap, activeThreadId: get().activeThreadId, lastSeq: get().lastSeq, busy: false, error: i18n.t('common:runtimeActiveTurn') })
      await get().recoverActiveTurn(); await get().refreshThreads()
      return false
    }
    set({
      error: formatRuntimeError(e), busy: false, currentTurnId: null, queuedMessages: snap.queuedMessages,
      ...(shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {})
    })
    await get().refreshThreads()
    return false
  }
}

export async function runSendMessage(
  ctx: ThreadActionCtx,
  text: string,
  mode?: string,
  overrides?: SendMessageOverrides
): Promise<boolean> {
  const { set, get } = ctx
  const trimmedText = text.trim()
  if (!trimmedText || !(await ensureRuntimeReadyForAction(set, get))) return false
  await ctx.waitForPendingThreadCreation()
  if (ctx.hadPendingThreadCreation() && !get().activeThreadId) return false
  const p = getProvider()
  const threadBusyAtSend = get().busy || get().blocks.some(hasPendingRuntimeWork)
  const now = Date.now(), queued = overrides?.queued, userBlockId = queued?.id ?? `u-${now}`
  const attachmentIds = queued?.attachmentIds ?? overrides?.attachmentIds?.filter((id) => id.trim().length > 0) ?? []
  const attachments = queued?.attachments ?? overrides?.attachments?.filter((a) => a.id.trim().length > 0) ?? []
  const quoted = queued?.quoted ?? overrides?.quoted?.filter((ref) => ref.text.trim().length > 0) ?? []
  let activeThreadId = get().activeThreadId
  if (overrides?.expectedThreadId && overrides.expectedThreadId !== activeThreadId) return false
  const displayText = queued?.displayText ?? overrides?.displayText?.trim() ?? trimmedText
  const userDisplayText = displayText !== trimmedText ? displayText : undefined
  const generatedTitle = deriveThreadTitleFromPrompt(displayText)
  const shouldAutoRename = get().route === 'chat'
  const activeThread = activeThreadId ? get().threads.find((t) => t.id === activeThreadId) ?? null : null
  let shouldRename = shouldAutoRename && !!activeThreadId && get().blocks.every((b) => b.kind !== 'user') && shouldAutoTitleThread(activeThread)
  const modelRes = resolveComposerWireModel(get, set, overrides)
  if (!modelRes) return false
  const userModelChip = queued?.modelLabel ?? overrides?.modelLabel ?? optimisticUserModelLabel(modelRes.composerModel, activeThread?.model)
  const snap = captureSendSnapshot(get())
  resetBusyRecoveryAttempts()
  const meta = userDisplayText || attachmentIds.length || attachments.length || quoted.length
    ? { ...(userDisplayText ? { displayText: userDisplayText } : {}), ...(attachmentIds.length ? { attachmentIds } : {}), ...(attachments.length ? { attachments } : {}), ...(quoted.length ? { quoted } : {}) }
    : undefined
  set((s) => ({
    busy: true, liveReasoning: '', liveAssistant: '', error: null, runtimeErrorDetail: null, currentTurnUserId: userBlockId,
    turnStartedAtByUserId: { ...s.turnStartedAtByUserId, [userBlockId]: now },
    queuedMessages: queued ? s.queuedMessages.filter((m) => m.id !== queued.id) : s.queuedMessages,
    blocks: [...s.blocks, { kind: 'user' as const, id: userBlockId, createdAt: new Date(now).toISOString(), text: displayText, ...(userModelChip ? { modelLabel: userModelChip } : {}), ...(meta ? { meta } : {}) }]
  }))
  if (!activeThreadId) {
    const resolved = await resolveOrCreateSendThread(ctx, p, snap, mode, generatedTitle, shouldAutoRename)
    if (!resolved) return false
    activeThreadId = resolved.threadId; shouldRename = resolved.shouldRename
  }
  return dispatchSendRequest(ctx, p, {
    activeThreadId, trimmedText, displayText, userDisplayText, mode, wireModel: modelRes.wireModel,
    reasoningEffort: queued?.reasoningEffort ?? overrides?.reasoningEffort?.trim(), userBlockId, userModelChip,
    attachmentIds, quoted, threadBusyAtSend, now, shouldRename, generatedTitle, overrides, snap
  })
}
