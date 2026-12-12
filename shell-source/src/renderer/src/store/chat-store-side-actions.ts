import type {
  AgentProvider,
  ChatBlock,
  CompactionBlock,
  NormalizedThread,
  ThreadEventSink,
  ToolBlock,
  ToolEventPayload
} from '../agent/types'
import { DEFAULT_JUSCITE_MODEL } from '@shared/app-settings'
import { upsertApprovalBlock } from '../agent/juscite-mapper'
import type { ChatState, SideConversation, SidePanelState } from './chat-store-types'
import { upsertUserBlock } from './chat-store-runtime-helpers'

type SideContext = {
  set: (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void
  get: () => ChatState
  getProvider: () => AgentProvider
  /** i18n reference (kept loose; the host already imports the default). */
  t: (key: string) => string
  formatRuntimeError: (error: unknown) => string
  shouldOpenSettingsForError: (error: unknown) => boolean
}

type ActiveSideAbort = {
  sideId: string
  abort: AbortController
}

const sideAbortControllers = new Map<string, AbortController>()

function compactTitlePrefix(value: string): string {
  return Array.from(value.trim()).slice(0, 5).join('')
}

function defaultSideTitle(parentTitle: string, parentThreadId: string): string {
  const trimmed = parentTitle.trim()
  if (trimmed) return `${compactTitlePrefix(trimmed)} · side`
  return `${parentThreadId.slice(0, 8)} · side`
}

function defaultSideModel(state: ChatState, parentThreadId: string): string {
  const parent = state.threads.find((thread) => thread.id === parentThreadId)
  if (parent?.model) return parent.model
  if (state.composerModel) return state.composerModel
  return DEFAULT_JUSCITE_MODEL
}

function sideReasoningEffortRequestValue(value: string): string | undefined {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'low') return 'off'
  if (normalized === 'medium' || normalized === 'high' || normalized === 'max') return normalized
  return undefined
}

/** #98 转正：剥掉旁支标题尾标（与面板 compactSideTitle 同一条正则，双处漂移防=
 * 本文件为正本，面板读同一形态）。 */
export function stripSideTitleSuffix(value: string): string {
  return value.replace(/\s*·\s*side$/i, '').trim()
}

function patchSide(
  state: ChatState,
  sideId: string,
  patch: (side: SideConversation) => SideConversation
): Partial<ChatState> {
  const current = state.sideConversations[sideId]
  if (!current) return {}
  return { sideConversations: { ...state.sideConversations, [sideId]: patch(current) } }
}

function setSidePanel(panel: SidePanelState, patch: Partial<SidePanelState>): SidePanelState {
  return { ...panel, ...patch }
}

function flushSideLiveBlocks(side: SideConversation): { side: SideConversation; blocks: ChatBlock[] } {
  let nextBlocks = side.blocks
  let nextLiveReasoning = side.liveReasoning
  let nextLiveAssistant = side.liveAssistant
  if (nextLiveReasoning) {
    const id = `live_reasoning_${side.lastSeq || Date.now()}`
    nextBlocks = [
      ...nextBlocks,
      { kind: 'reasoning', id, createdAt: new Date().toISOString(), text: nextLiveReasoning }
    ]
    nextLiveReasoning = ''
  }
  if (nextLiveAssistant) {
    const id = `live_assistant_${side.lastSeq || Date.now()}`
    nextBlocks = [
      ...nextBlocks,
      { kind: 'assistant', id, createdAt: new Date().toISOString(), text: nextLiveAssistant }
    ]
    nextLiveAssistant = ''
  }
  if (nextBlocks === side.blocks) return { side, blocks: nextBlocks }
  return {
    side: { ...side, blocks: nextBlocks, liveReasoning: nextLiveReasoning, liveAssistant: nextLiveAssistant },
    blocks: nextBlocks
  }
}

function buildSideSink(sideId: string, ctx: SideContext): ThreadEventSink {
  return {
    onSeq: (seq) => {
      ctx.set((s) => patchSide(s, sideId, (side) => ({ ...side, lastSeq: Math.max(side.lastSeq, seq) })))
    },
    onUserMessage: (ev) => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side)
          const blocks = upsertUserBlock(flushed.blocks, ev)
          return {
            ...flushed.side,
            blocks,
            busy: true,
            turnId: ev.turnId ?? side.turnId,
            userItemId: ev.itemId
          }
        })
      )
    },
    onDeltas: (deltas) => {
      if (deltas.length === 0) return
      ctx.set((s) =>
        patchSide(s, sideId, (side) => {
          const seqs = deltas
            .map((delta) => delta.seq)
            .filter((value): value is number => typeof value === 'number')
          const lastSeq = seqs.length > 0 ? Math.max(side.lastSeq, ...seqs) : side.lastSeq
          let liveReasoning = side.liveReasoning
          let liveAssistant = side.liveAssistant
          for (const delta of deltas) {
            if (delta.kind === 'agent_reasoning') liveReasoning += delta.text
            else liveAssistant += delta.text
          }
          return {
            ...side,
            lastSeq,
            liveReasoning,
            liveAssistant,
            busy: true
          }
        })
      )
    },
    onTool: (ev: ToolEventPayload) => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side)
          const idx = flushed.blocks.findIndex((b) => b.kind === 'tool' && b.id === ev.itemId)
          let blocks: ChatBlock[]
          if (idx >= 0) {
            const cur = flushed.blocks[idx]
            if (cur.kind !== 'tool') return flushed.side
            const next: ToolBlock = {
              ...cur,
              summary: ev.summary || cur.summary,
              status: ev.status,
              toolKind: ev.toolKind ?? cur.toolKind,
              detail: ev.detail ?? cur.detail,
              filePath: ev.filePath ?? cur.filePath,
              meta: ev.meta ?? cur.meta
            }
            blocks = [...flushed.blocks]
            blocks[idx] = next
          } else {
            const block: ToolBlock = {
              kind: 'tool',
              id: ev.itemId,
              createdAt: new Date().toISOString(),
              summary: ev.summary,
              status: ev.status,
              toolKind: ev.toolKind,
              detail: ev.detail,
              filePath: ev.filePath,
              meta: ev.meta
            }
            blocks = [...flushed.blocks, block]
          }
          return { ...flushed.side, blocks, busy: true }
        })
      )
    },
    onCompaction: (ev) => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side)
          const block: CompactionBlock = {
            kind: 'compaction',
            id: ev.itemId,
            createdAt: ev.createdAt ?? new Date().toISOString(),
            summary: ev.summary,
            status: ev.status,
            detail: ev.detail,
            auto: ev.auto
          }
          return { ...flushed.side, blocks: [...flushed.blocks, block] }
        })
      )
    },
    onApproval: (req) => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => ({
          ...side,
          blocks: upsertApprovalBlock(side.blocks, req)
        }))
      )
    },
    onUserInput: (req) => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => ({
          ...side,
          blocks: [
            ...side.blocks,
            {
              kind: 'user_input',
              id: `ui_${Date.now()}`,
              createdAt: new Date().toISOString(),
              requestId: req.requestId,
              questions: req.questions,
              status: 'pending'
            }
          ]
        }))
      )
    },
    onUserInputStatus: (ev) => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => ({
          ...side,
          blocks: side.blocks.map((block) =>
            block.kind === 'user_input' && block.requestId === ev.itemId
              ? { ...block, status: ev.status }
              : block
          )
        }))
      )
    },
    onGoal: () => {
      // Side conversations do not render goal chips yet.
    },
    onTodos: () => {
      // Side conversations do not render runtime todo chips yet.
    },
    onTurnComplete: () => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => {
          const flushed = flushSideLiveBlocks(side)
          return { ...flushed.side, busy: false, turnId: null }
        })
      )
    },
    onError: (err) => {
      ctx.set((s) =>
        patchSide(s, sideId, (side) => ({
          ...side,
          busy: false,
          error: ctx.formatRuntimeError(err)
        }))
      )
    },
    onUsage: (usage) => {
      // Side usage is reported only to keep lastSeq cursors consistent;
      // a per-thread usage counter can be wired here in the future.
      void usage
    }
  }
}

function teardownSideSubscription(sideId: string): void {
  const ac = sideAbortControllers.get(sideId)
  if (ac) {
    ac.abort()
    sideAbortControllers.delete(sideId)
  }
}

function startSideSubscription(sideId: string, sinceSeq: number, ctx: SideContext): void {
  teardownSideSubscription(sideId)
  const ac = new AbortController()
  sideAbortControllers.set(sideId, ac)
  const sink = buildSideSink(sideId, ctx)
  const provider = ctx.getProvider()
  void provider.subscribeThreadEvents(sideId, sinceSeq, sink, ac.signal)
}

export const MAX_ANSWERS = 5

export function createSideActions(ctx: SideContext): Pick<
  ChatState,
  | 'spawnSideConversation'
  | 'setSideCarryContext'
  | 'openSideConversationDraft'
  | 'sendSideMessage'
  | 'recoverBackgroundSides'
  | 'refreshBackgroundSide'
  | 'interruptSide'
  | 'setSideInput'
  | 'setSideModel'
  | 'setSideReasoningEffort'
  | 'selectSideConversation'
  | 'setSidePanelOpen'
  | 'closeSideConversation'
  | 'discardSideConversation'
  | 'promoteSideConversation'
  | 'spawnComparisonPanel'
  | 'stopComparisonLane'
  | 'adoptComparisonLane'
> {
  const actions: Pick<
    ChatState,
    | 'spawnSideConversation'
    | 'setSideCarryContext'
    | 'openSideConversationDraft'
    | 'sendSideMessage'
    | 'recoverBackgroundSides'
    | 'refreshBackgroundSide'
    | 'interruptSide'
    | 'setSideInput'
    | 'setSideModel'
    | 'setSideReasoningEffort'
    | 'selectSideConversation'
    | 'setSidePanelOpen'
    | 'closeSideConversation'
    | 'discardSideConversation'
    | 'promoteSideConversation'
    | 'spawnComparisonPanel'
    | 'stopComparisonLane'
    | 'adoptComparisonLane'
  > = {
    setSideCarryContext: (on) => {
      ctx.set((s) => ({ sidePanel: setSidePanel(s.sidePanel, { carryContext: on }) }))
    },

    spawnSideConversation: async (seedText, options) => {
      const state = ctx.get()
      const parentId = state.activeThreadId
      if (!parentId) {
        ctx.set({ error: ctx.t('common:sideConversationNeedsActiveThread') })
        return null
      }
      if (state.runtimeConnection !== 'ready') {
        ctx.set({ error: ctx.t('common:runtimeActionNeedsConnection') })
        return null
      }
      // #98 业主边界①：默认空白独立；开关 on（或调用方显式 carryContext，如
      // /btw 既有语义）才 fork 主会话（kernel session fork+历史克隆=带上下文）。
      const carryContext = options?.carryContext ?? state.sidePanel.carryContext === true
      const provider = ctx.getProvider()
      if (carryContext && typeof provider.forkThread !== 'function') {
        ctx.set({ error: ctx.t('common:runtimeFeatureUnsupported') })
        return null
      }
      const parentThread = state.threads.find((thread) => thread.id === parentId)
      const title = defaultSideTitle(parentThread?.title ?? '', parentId)
      let forked: NormalizedThread
      if (carryContext) {
        try {
          forked = await provider.forkThread!(parentId, { relation: 'side', title })
        } catch (e) {
          ctx.set({
            error: ctx.formatRuntimeError(e),
            ...(ctx.shouldOpenSettingsForError(e)
              ? { route: 'settings' as const, settingsSection: 'agents' as const }
              : {})
          })
          return null
        }
      } else {
        // 空白独立路保存原主会话归属，便于浏览器窗口重建后恢复后台回合。
        let created
        try {
          created = await provider.createThread({ title, sideParentId: parentId })
          if (created.relation !== 'side') {
            const patch = await window.dsGui.runtimeRequest(
              `/v1/threads/${encodeURIComponent(created.id)}`,
              'PATCH',
              JSON.stringify({ relation: 'side' })
            )
            if (!patch.ok) throw new Error(patch.body || 'side relation patch failed')
          }
        } catch (e) {
          ctx.set({
            error: ctx.formatRuntimeError(e),
            ...(ctx.shouldOpenSettingsForError(e)
              ? { route: 'settings' as const, settingsSection: 'agents' as const }
              : {})
          })
          return null
        }
        forked = created
      }
      const now = new Date().toISOString()
      const inheritedAt = new Date().toISOString()
      const side: SideConversation = {
        threadId: forked.id,
        parentThreadId: parentId,
        title: forked.title ?? title,
        createdAt: now,
        inheritedAt,
        inherited: carryContext,
        blocks: [],
        liveReasoning: '',
        liveAssistant: '',
        lastSeq: 0,
        input: '',
        model: defaultSideModel(state, parentId),
        reasoningEffort: 'max',
        busy: false,
        turnId: null,
        userItemId: null,
        error: null
      }
      ctx.set((s) => ({
        sideConversations: { ...s.sideConversations, [forked.id]: side },
        // 下一条侧会话归位默认空白（业主边界①「默认」语义）
        sidePanel: setSidePanel(s.sidePanel, {
          open: true,
          activeSideId: forked.id,
          carryContext: false
        })
      }))
      // Start a dedicated SSE subscription for this side thread. The
      // main `activeThreadId` and main subscription are untouched.
      startSideSubscription(forked.id, 0, ctx)
      if (seedText && seedText.trim()) {
        // Call the side action directly through the closure we are
        // currently building so store-level `state.sendSideMessage`
        // shims (e.g. test harnesses) cannot swallow the seed send.
        const started = await actions.sendSideMessage(forked.id, seedText.trim(), options?.background)
        if (!started) return forked.id
      }
      return forked.id
    },

    openSideConversationDraft: () => {
      ctx.set((s) => ({
        sidePanel: setSidePanel(s.sidePanel, { open: true, activeSideId: null, carryContext: false })
      }))
    },

    sendSideMessage: async (sideId, text, background) => {
      const state = ctx.get()
      const side = state.sideConversations[sideId]
      if (!side) return false
      if (side.busy) return false
      const trimmed = text.trim()
      if (!trimmed) return false
      const provider = ctx.getProvider()
      const reasoningEffort = sideReasoningEffortRequestValue(side.reasoningEffort)
      try {
        const { turnId } = await provider.sendUserMessage(sideId, trimmed, {
          model: side.model,
          ...(background ? { background: true } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {})
        })
        ctx.set((s) =>
          patchSide(s, sideId, (cur) => ({
            ...cur,
            input: '',
            busy: true,
            turnId,
            ...(background ? { backgroundTurns: [...(cur.backgroundTurns ?? []), { id: turnId, status: 'running' as const }] } : {}),
            error: null
          }))
        )
        // Re-attach the subscription from the last seen seq so we don't
        // miss items emitted between the previous reconnect and the new
        // turn creation.
        startSideSubscription(sideId, side.lastSeq, ctx)
        return true
      } catch (e) {
        ctx.set((s) =>
          patchSide(s, sideId, (cur) => ({
            ...cur,
            error: ctx.formatRuntimeError(e)
          }))
        )
        return false
      }
    },

    recoverBackgroundSides: async (parentId) => {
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
            threadId: thread.id,
            parentThreadId: parentId,
            title: thread.title,
            createdAt,
            inheritedAt: thread.forkedAt ?? createdAt,
            inherited: Boolean(thread.forkedFromThreadId),
            blocks: detail.blocks,
            backgroundTurns: detail.backgroundTurns,
            liveReasoning: '',
            liveAssistant: '',
            lastSeq: detail.latestSeq,
            input: '',
            model: defaultSideModel(next, parentId),
            reasoningEffort: 'max',
            busy: detail.threadStatus === 'running' || detail.threadStatus === 'queued',
            turnId: detail.latestTurnId ?? null,
            userItemId: detail.latestUserMessageId ?? null,
            error: null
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
    },

    refreshBackgroundSide: async (sideId) => {
      try {
        const detail = await ctx.getProvider().getThreadDetail(sideId)
        ctx.set((s) => patchSide(s, sideId, (side) => {
          if (detail.latestSeq < side.lastSeq) return side
          const busy = detail.threadStatus === 'running' || detail.threadStatus === 'queued'
          const blocks = busy
            ? detail.blocks.reduce((blocks, block) => block.kind === 'approval'
              ? upsertApprovalBlock(blocks, { ...block, background: true, status: block.status === 'error' ? undefined : block.status })
              : blocks, side.blocks)
            : detail.blocks
          return {
            ...side,
            blocks,
            backgroundTurns: detail.backgroundTurns ?? [],
            ...(busy ? {} : { liveAssistant: '', liveReasoning: '' }),
            busy
          }
        }))
      } catch (error) {
        ctx.set((s) => patchSide(s, sideId, (side) => ({ ...side, error: ctx.formatRuntimeError(error) })))
      }
    },

    interruptSide: async (sideId) => {
      const state = ctx.get()
      const side = state.sideConversations[sideId]
      if (!side || !side.turnId) return
      const provider = ctx.getProvider()
      try {
        await provider.interruptTurn(sideId, side.turnId, { reason: 'user-stop' })
        ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, busy: false })))
      } catch (e) {
        ctx.set((s) =>
          patchSide(s, sideId, (cur) => ({
            ...cur,
            error: ctx.formatRuntimeError(e)
          }))
        )
      }
    },

    setSideInput: (sideId, text) => {
      ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, input: text })))
    },

    setSideModel: (sideId, model) => {
      ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, model })))
    },

    setSideReasoningEffort: (sideId, effort) => {
      ctx.set((s) => patchSide(s, sideId, (cur) => ({ ...cur, reasoningEffort: effort })))
    },

    selectSideConversation: (sideId) => {
      ctx.set((s) => {
        if (!s.sideConversations[sideId]) return {}
        return { sidePanel: setSidePanel(s.sidePanel, { activeSideId: sideId, open: true }) }
      })
    },

    setSidePanelOpen: (open) => {
      ctx.set((s) => ({ sidePanel: setSidePanel(s.sidePanel, { open }) }))
    },

    closeSideConversation: async (sideId) => {
      const state = ctx.get()
      const closingSide = state.sideConversations[sideId] ?? null
      teardownSideSubscription(sideId)
      ctx.set((s) => {
        const next = { ...s.sideConversations }
        delete next[sideId]
        const nextActiveId =
          s.sidePanel.activeSideId === sideId && closingSide
            ? Object.values(next).find((side) => side.parentThreadId === closingSide.parentThreadId)?.threadId ?? null
            : s.sidePanel.activeSideId
        const nextPanel: SidePanelState = {
          ...s.sidePanel,
          open: nextActiveId ? s.sidePanel.open : false,
          activeSideId: nextActiveId
        }
        return { sideConversations: next, sidePanel: nextPanel }
      })
    },

    discardSideConversation: async (sideId) => {
      const state = ctx.get()
      const side = state.sideConversations[sideId]
      teardownSideSubscription(sideId)
      ctx.set((s) => {
        const next = { ...s.sideConversations }
        delete next[sideId]
        const nextActiveId =
          s.sidePanel.activeSideId === sideId && side
            ? Object.values(next).find((candidate) => candidate.parentThreadId === side.parentThreadId)?.threadId ?? null
            : s.sidePanel.activeSideId
        const nextPanel: SidePanelState = {
          ...s.sidePanel,
          open: nextActiveId ? s.sidePanel.open : false,
          activeSideId: nextActiveId
        }
        return { sideConversations: next, sidePanel: nextPanel }
      })
      if (side) {
        const provider = ctx.getProvider()
        try {
          await provider.deleteThread(sideId)
        } catch (e) {
          ctx.set({
            error: ctx.formatRuntimeError(e),
            ...(ctx.shouldOpenSettingsForError(e)
              ? { route: 'settings' as const, settingsSection: 'agents' as const }
              : {})
          })
        }
      }
    },

    promoteSideConversation: async (sideId) => {
      const state = ctx.get()
      const side = state.sideConversations[sideId]
      if (!side) return
      // #98 转正（业主边界③）：PATCH relation='primary' 让该 thread 升入 A05
      // 会话列表（侧栏过滤按 relation 放行）；同一次 PATCH 顺带剥掉「· side」
      // 尾标=正式会话标题。零新路由（既有 PATCH /v1/threads/:id body 扩展）。
      try {
        const response = await window.dsGui.runtimeRequest(
          `/v1/threads/${encodeURIComponent(sideId)}`,
          'PATCH',
          JSON.stringify({ relation: 'primary', title: stripSideTitleSuffix(side.title) })
        )
        if (!response.ok) {
          ctx.set({ error: ctx.formatRuntimeError(new Error(response.body || 'promote failed')) })
          return
        }
      } catch (e) {
        ctx.set({ error: ctx.formatRuntimeError(e) })
        return
      }
      await ctx.get().refreshThreads()
      // Closing is a structural teardown; call directly so a stubbed
      // `state.closeSideConversation` (e.g. in tests) cannot swallow it.
      await actions.closeSideConversation(sideId)
    },

    spawnComparisonPanel: async (seedText, models) => {
      const trimmed = seedText.trim()
      if (!trimmed) {
        ctx.set({ error: 'comparison_empty_prompt: 对照问题不能为空' })
        return null
      }
      if (!Array.isArray(models) || models.length === 0) {
        ctx.set({ error: 'comparison_models_required: 请至少选择一个已配置模型' })
        return null
      }
      if (models.length > MAX_ANSWERS) {
        ctx.set({ error: `comparison_max_answers_exceeded: 最多同时对照 ${MAX_ANSWERS} 个模型` })
        return null
      }
      const state = ctx.get()
      const configuredModels = new Set<string>()
      for (const group of state.composerModelGroups ?? []) {
        for (const id of group.modelIds ?? []) configuredModels.add(id)
      }
      if (state.composerModel) configuredModels.add(state.composerModel)
      if (configuredModels.size > 0) {
        const unknown = models.filter((m) => !configuredModels.has(m))
        if (unknown.length > 0) {
          ctx.set({ error: `comparison_unknown_model: 未配置模型 ${unknown.join(', ')}` })
          return null
        }
      }
      // 建对照父线程（空白独立，不污染主线程 busy/输入）
      const parentSideId = await actions.spawnSideConversation(undefined, { carryContext: false })
      if (!parentSideId) return null

      const provider = ctx.getProvider()
      const lanes: Array<{ threadId: string; runId?: string; modelId: string; status: 'streaming' | 'done' | 'error' | 'cancelled'; usage?: unknown }> = []

      for (let i = 0; i < models.length; i++) {
        const modelId = models[i]
        try {
          const forked = typeof provider.forkThread === 'function'
            ? await provider.forkThread(parentSideId, { relation: 'side', title: `${modelId} · 对照 ${i + 1}` })
            : await provider.createThread({ title: `${modelId} · 对照 ${i + 1}` })
          const laneThreadId = forked.id
          const createdAt = new Date(Date.now() + i).toISOString()
          ctx.set((s) => ({
            sideConversations: {
              ...s.sideConversations,
              [laneThreadId]: {
                threadId: laneThreadId,
                parentThreadId: parentSideId,
                title: forked.title ?? `${modelId} · 对照 ${i + 1}`,
                createdAt,
                inheritedAt: createdAt,
                inherited: false,
                blocks: [],
                liveReasoning: '',
                liveAssistant: '',
                lastSeq: 0,
                input: '',
                model: modelId,
                reasoningEffort: '',
                busy: true,
                turnId: null,
                userItemId: null,
                error: null
              }
            }
          }))
          startSideSubscription(laneThreadId, 0, ctx)
          lanes.push({ threadId: laneThreadId, modelId, status: 'streaming' })
          // 各栏独立发送，单栏失败不取消他栏；对照运行仅候选不落库（toolPolicy: none）
          void actions.sendSideMessage(laneThreadId, trimmed).then(
            () => {
              ctx.set((s) => {
                const cmp = s.sidePanel.comparison
                if (!cmp || cmp.parentThreadId !== parentSideId) return {}
                const side = s.sideConversations[laneThreadId]
                const nextStatus = side?.error ? 'error' : cmp.lanes.find((l) => l.threadId === laneThreadId)?.status === 'cancelled' ? 'cancelled' : 'done'
                return {
                  sidePanel: {
                    ...s.sidePanel,
                    comparison: {
                      ...cmp,
                      lanes: cmp.lanes.map((l) => (l.threadId === laneThreadId ? { ...l, status: nextStatus } : l))
                    }
                  }
                }
              })
            },
            () => {
              ctx.set((s) => {
                const cmp = s.sidePanel.comparison
                if (!cmp || cmp.parentThreadId !== parentSideId) return {}
                return {
                  sidePanel: {
                    ...s.sidePanel,
                    comparison: {
                      ...cmp,
                      lanes: cmp.lanes.map((l) => (l.threadId === laneThreadId ? { ...l, status: 'error' } : l))
                    }
                  }
                }
              })
            }
          )
        } catch {
          lanes.push({ threadId: `error-${parentSideId}-${i}`, modelId, status: 'error' })
        }
      }

      const comparison = { parentThreadId: parentSideId, lanes }
      ctx.set((s) => ({
        sidePanel: {
          ...s.sidePanel,
          open: true,
          activeSideId: parentSideId,
          comparison
        }
      }))
      return comparison
    },

    stopComparisonLane: async (laneThreadId) => {
      await actions.interruptSide(laneThreadId)
      ctx.set((s) => {
        const cmp = s.sidePanel.comparison
        if (!cmp) return {}
        return {
          sidePanel: {
            ...s.sidePanel,
            comparison: {
              ...cmp,
              lanes: cmp.lanes.map((l) => (l.threadId === laneThreadId ? { ...l, status: 'cancelled' } : l))
            }
          }
        }
      })
    },

    adoptComparisonLane: async (laneThreadId, targetPath) => {
      const state = ctx.get()
      const side = state.sideConversations[laneThreadId]
      if (!side) return { ok: false, error: 'comparison_lane_not_found' }
      const content = side.liveAssistant || side.blocks.filter((b) => b.kind === 'assistant').map((b) => ('text' in b ? String(b.text ?? '') : '')).join('\n').trim()
      if (!content) return { ok: false, error: 'comparison_lane_empty' }
      const res = await window.dsGui.runtimeRequest(
        '/v1/dsh/plugin-api/api/juscite-docs/adopt-candidate',
        'POST',
        JSON.stringify({ threadId: laneThreadId, content, targetPath })
      )
      return res.ok ? { ok: true } : { ok: false, error: res.body || 'adopt_failed' }
    }
  }
  return actions
}

/**
 * Internal helper: tear down all side subscriptions. Used by the
 * `boot`/`unmount` path to avoid dangling SSE streams on app shutdown.
 */
export function teardownAllSideSubscriptions(): void {
  for (const ac of sideAbortControllers.values()) ac.abort()
  sideAbortControllers.clear()
}
