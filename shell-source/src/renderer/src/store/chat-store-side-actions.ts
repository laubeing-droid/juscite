import type { NormalizedThread } from '../agent/types'
import { DEFAULT_JUSCITE_MODEL } from '@shared/app-settings'
import { upsertApprovalBlock } from '../agent/juscite-mapper'
import type { ChatState, SideConversation, SidePanelState } from './chat-store-types'
import {
  buildSideSink, MAX_ANSWERS, patchSide, runAdoptComparisonLane, runSpawnComparisonPanel,
  runStopComparisonLane, setSidePanel, type SideContext
} from './chat-store-side-sink'

export { MAX_ANSWERS }

const sideAbortControllers = new Map<string, AbortController>()

function defaultSideTitle(parentTitle: string, parentThreadId: string): string {
  const trimmed = parentTitle.trim()
  return trimmed ? `${Array.from(trimmed).slice(0, 5).join('')} · side` : `${parentThreadId.slice(0, 8)} · side`
}

function defaultSideModel(state: ChatState, parentThreadId: string): string {
  return state.threads.find((t) => t.id === parentThreadId)?.model || state.composerModel || DEFAULT_JUSCITE_MODEL
}

function sideReasoningEffortRequestValue(value: string): string | undefined {
  const n = value.trim().toLowerCase()
  return n === 'low' ? 'off' : (n === 'medium' || n === 'high' || n === 'max') ? n : undefined
}

export function stripSideTitleSuffix(value: string): string {
  return value.replace(/\s*·\s*side$/i, '').trim()
}

function teardownSideSubscription(sideId: string): void {
  const ac = sideAbortControllers.get(sideId)
  if (ac) { ac.abort(); sideAbortControllers.delete(sideId) }
}

function startSideSubscription(sideId: string, sinceSeq: number, ctx: SideContext): void {
  teardownSideSubscription(sideId)
  const ac = new AbortController()
  sideAbortControllers.set(sideId, ac)
  void ctx.getProvider().subscribeThreadEvents(sideId, sinceSeq, buildSideSink(sideId, ctx), ac.signal)
}

function removeSideFromState(ctx: SideContext, sideId: string, closingSide: SideConversation | null | undefined): void {
  teardownSideSubscription(sideId)
  ctx.set((s) => {
    const next = { ...s.sideConversations }
    delete next[sideId]
    const nextActiveId = s.sidePanel.activeSideId === sideId && closingSide
      ? Object.values(next).find((c) => c.parentThreadId === closingSide.parentThreadId)?.threadId ?? null
      : s.sidePanel.activeSideId
    const nextPanel: SidePanelState = { ...s.sidePanel, open: nextActiveId ? s.sidePanel.open : false, activeSideId: nextActiveId }
    return { sideConversations: next, sidePanel: nextPanel }
  })
}

async function createSideThread(ctx: SideContext, parentId: string, title: string, carryContext: boolean): Promise<NormalizedThread | null> {
  const provider = ctx.getProvider()
  try {
    if (carryContext) return await provider.forkThread!(parentId, { relation: 'side', title })
    const created = await provider.createThread({ title, sideParentId: parentId })
    if (created.relation !== 'side') {
      const patch = await window.dsGui.runtimeRequest(`/v1/threads/${encodeURIComponent(created.id)}`, 'PATCH', JSON.stringify({ relation: 'side' }))
      if (!patch.ok) throw new Error(patch.body || 'side relation patch failed')
    }
    return created
  } catch (e) {
    ctx.set({
      error: ctx.formatRuntimeError(e),
      ...(ctx.shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {})
    })
    return null
  }
}

async function runSpawnSideConversation(
  ctx: SideContext,
  sendSideMessage: (sideId: string, text: string, background?: boolean) => Promise<boolean>,
  seedText?: string,
  options?: { carryContext?: boolean; background?: boolean }
): Promise<string | null> {
  const state = ctx.get(), parentId = state.activeThreadId
  if (!parentId) { ctx.set({ error: ctx.t('common:sideConversationNeedsActiveThread') }); return null }
  if (state.runtimeConnection !== 'ready') { ctx.set({ error: ctx.t('common:runtimeActionNeedsConnection') }); return null }
  const carryContext = options?.carryContext ?? state.sidePanel.carryContext === true
  if (carryContext && typeof ctx.getProvider().forkThread !== 'function') {
    ctx.set({ error: ctx.t('common:runtimeFeatureUnsupported') }); return null
  }
  const title = defaultSideTitle(state.threads.find((t) => t.id === parentId)?.title ?? '', parentId)
  const forked = await createSideThread(ctx, parentId, title, carryContext)
  if (!forked) return null
  const now = new Date().toISOString()
  const side: SideConversation = {
    threadId: forked.id, parentThreadId: parentId, title: forked.title ?? title, createdAt: now, inheritedAt: now,
    inherited: carryContext, blocks: [], liveReasoning: '', liveAssistant: '', lastSeq: 0, input: '',
    model: defaultSideModel(state, parentId), reasoningEffort: 'max', busy: false, turnId: null, userItemId: null, error: null
  }
  ctx.set((s) => ({
    sideConversations: { ...s.sideConversations, [forked.id]: side },
    sidePanel: setSidePanel(s.sidePanel, { open: true, activeSideId: forked.id, carryContext: false })
  }))
  startSideSubscription(forked.id, 0, ctx)
  if (seedText?.trim()) await sendSideMessage(forked.id, seedText.trim(), options?.background)
  return forked.id
}

async function runSendSideMessage(ctx: SideContext, sideId: string, text: string, background?: boolean): Promise<boolean> {
  const side = ctx.get().sideConversations[sideId]
  const trimmed = text.trim()
  if (!side || side.busy || !trimmed) return false
  const reasoningEffort = sideReasoningEffortRequestValue(side.reasoningEffort)
  try {
    const { turnId } = await ctx.getProvider().sendUserMessage(sideId, trimmed, {
      model: side.model, ...(background ? { background: true } : {}), ...(reasoningEffort ? { reasoningEffort } : {})
    })
    ctx.set((s) => patchSide(s, sideId, (cur) => ({
      ...cur, input: '', busy: true, turnId, error: null,
      ...(background ? { backgroundTurns: [...(cur.backgroundTurns ?? []), { id: turnId, status: 'running' as const }] } : {})
    })))
    startSideSubscription(sideId, side.lastSeq, ctx)
    return true
  } catch (e) {
    ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, error: ctx.formatRuntimeError(e) })))
    return false
  }
}

async function runRecoverBackgroundSides(ctx: SideContext, parentId: string): Promise<void> {
  const provider = ctx.getProvider()
  try {
    const threads = await provider.listThreads({ sideParentId: parentId })
    for (const thread of threads) {
      const state = ctx.get()
      if (state.activeThreadId !== parentId || !state.sidePanel.open) return
      if (thread.relation !== 'side' || thread.parentThreadId !== parentId || thread.archived || state.sideConversations[thread.id]) continue
      const detail = await provider.getThreadDetail(thread.id)
      if (!detail.backgroundTurns?.length) continue
      const next = ctx.get()
      if (next.activeThreadId !== parentId || !next.sidePanel.open || next.sideConversations[thread.id]) continue
      const createdAt = detail.blocks[0]?.createdAt ?? new Date().toISOString()
      const side: SideConversation = {
        threadId: thread.id, parentThreadId: parentId, title: thread.title, createdAt,
        inheritedAt: thread.forkedAt ?? createdAt, inherited: Boolean(thread.forkedFromThreadId),
        blocks: detail.blocks, backgroundTurns: detail.backgroundTurns, liveReasoning: '', liveAssistant: '',
        lastSeq: detail.latestSeq, input: '', model: defaultSideModel(next, parentId), reasoningEffort: 'max',
        busy: detail.threadStatus === 'running' || detail.threadStatus === 'queued',
        turnId: detail.latestTurnId ?? null, userItemId: detail.latestUserMessageId ?? null, error: null
      }
      ctx.set((s) => ({
        sideConversations: { ...s.sideConversations, [thread.id]: side },
        sidePanel: setSidePanel(s.sidePanel, { activeSideId: s.sidePanel.activeSideId ?? thread.id })
      }))
      if (side.busy) startSideSubscription(thread.id, detail.latestSeq, ctx)
    }
  } catch (error) {
    if (ctx.get().activeThreadId === parentId) ctx.set({ error: ctx.formatRuntimeError(error) })
  }
}

async function runRefreshBackgroundSide(ctx: SideContext, sideId: string): Promise<void> {
  try {
    const detail = await ctx.getProvider().getThreadDetail(sideId)
    ctx.set((s) => patchSide(s, sideId, (side) => {
      if (detail.latestSeq < side.lastSeq) return side
      const busy = detail.threadStatus === 'running' || detail.threadStatus === 'queued'
      const blocks = busy
        ? detail.blocks.reduce((acc, block) => block.kind === 'approval'
          ? upsertApprovalBlock(acc, { ...block, background: true, status: block.status === 'error' ? undefined : block.status })
          : acc, side.blocks)
        : detail.blocks
      return { ...side, blocks, backgroundTurns: detail.backgroundTurns ?? [], ...(busy ? {} : { liveAssistant: '', liveReasoning: '' }), busy }
    }))
  } catch (error) {
    ctx.set((s) => patchSide(s, sideId, (side) => ({ ...side, error: ctx.formatRuntimeError(error) })))
  }
}

type SideActions = Pick<
  ChatState,
  'spawnSideConversation' | 'setSideCarryContext' | 'openSideConversationDraft' | 'sendSideMessage' |
  'recoverBackgroundSides' | 'refreshBackgroundSide' | 'interruptSide' | 'setSideInput' | 'setSideModel' |
  'setSideReasoningEffort' | 'selectSideConversation' | 'setSidePanelOpen' | 'closeSideConversation' |
  'discardSideConversation' | 'promoteSideConversation' | 'spawnComparisonPanel' | 'stopComparisonLane' | 'adoptComparisonLane'
>

export function createSideActions(ctx: SideContext): SideActions {
  const sendSideMessage = (sideId: string, text: string, background?: boolean) => runSendSideMessage(ctx, sideId, text, background)
  const closeSideConversation = async (sideId: string) => removeSideFromState(ctx, sideId, ctx.get().sideConversations[sideId])
  const interruptSide = async (sideId: string) => {
    const side = ctx.get().sideConversations[sideId]
    if (!side?.turnId) return
    try { await ctx.getProvider().interruptTurn(sideId, side.turnId, { reason: 'user-stop' }); ctx.set((s) => patchSide(s, sideId, (c) => ({ ...c, busy: false }))) }
    catch (e) { ctx.set((s) => patchSide(s, sideId, (c) => ({ ...c, error: ctx.formatRuntimeError(e) }))) }
  }
  const spawnSideConversation = (seedText?: string, options?: { carryContext?: boolean; background?: boolean }) =>
    runSpawnSideConversation(ctx, sendSideMessage, seedText, options)
  return {
    setSideCarryContext: (on) => ctx.set((s) => ({ sidePanel: setSidePanel(s.sidePanel, { carryContext: on }) })),
    spawnSideConversation,
    openSideConversationDraft: () => ctx.set((s) => ({ sidePanel: setSidePanel(s.sidePanel, { open: true, activeSideId: null, carryContext: false }) })),
    sendSideMessage,
    recoverBackgroundSides: (parentId) => runRecoverBackgroundSides(ctx, parentId),
    refreshBackgroundSide: (sideId) => runRefreshBackgroundSide(ctx, sideId),
    interruptSide,
    setSideInput: (sideId, text) => ctx.set((s) => patchSide(s, sideId, (c) => ({ ...c, input: text }))),
    setSideModel: (sideId, model) => ctx.set((s) => patchSide(s, sideId, (c) => ({ ...c, model }))),
    setSideReasoningEffort: (sideId, effort) => ctx.set((s) => patchSide(s, sideId, (c) => ({ ...c, reasoningEffort: effort }))),
    selectSideConversation: (sideId) => ctx.set((s) => s.sideConversations[sideId] ? { sidePanel: setSidePanel(s.sidePanel, { activeSideId: sideId, open: true }) } : {}),
    setSidePanelOpen: (open) => ctx.set((s) => ({ sidePanel: setSidePanel(s.sidePanel, { open }) })),
    closeSideConversation,
    discardSideConversation: async (sideId) => {
      const side = ctx.get().sideConversations[sideId]
      removeSideFromState(ctx, sideId, side)
      if (!side) return
      try { await ctx.getProvider().deleteThread(sideId) }
      catch (e) { ctx.set({ error: ctx.formatRuntimeError(e), ...(ctx.shouldOpenSettingsForError(e) ? { route: 'settings' as const, settingsSection: 'agents' as const } : {}) }) }
    },
    promoteSideConversation: async (sideId) => {
      const side = ctx.get().sideConversations[sideId]
      if (!side) return
      try {
        const res = await window.dsGui.runtimeRequest(`/v1/threads/${encodeURIComponent(sideId)}`, 'PATCH', JSON.stringify({ relation: 'primary', title: stripSideTitleSuffix(side.title) }))
        if (!res.ok) { ctx.set({ error: ctx.formatRuntimeError(new Error(res.body || 'promote failed')) }); return }
      } catch (e) { ctx.set({ error: ctx.formatRuntimeError(e) }); return }
      await ctx.get().refreshThreads(); await closeSideConversation(sideId)
    },
    spawnComparisonPanel: (seedText, models) => runSpawnComparisonPanel(ctx, seedText, models, {
      spawnSide: spawnSideConversation, startSub: (id, seq) => startSideSubscription(id, seq, ctx), sendSide: sendSideMessage
    }),
    stopComparisonLane: (laneThreadId) => runStopComparisonLane(ctx, laneThreadId, interruptSide),
    adoptComparisonLane: (laneThreadId, targetPath) => runAdoptComparisonLane(ctx, laneThreadId, targetPath)
  }
}

export function teardownAllSideSubscriptions(): void {
  for (const ac of sideAbortControllers.values()) ac.abort()
  sideAbortControllers.clear()
}
