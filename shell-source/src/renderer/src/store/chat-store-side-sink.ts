import type {
  AgentProvider, ChatBlock, CompactionBlock, ThreadEventSink, ToolBlock, ToolEventPayload
} from '../agent/types'
import { upsertApprovalBlock } from '../agent/juscite-mapper'
import type { ChatState, SideConversation, SidePanelState } from './chat-store-types'
import { upsertUserBlock } from './chat-store-runtime-helpers'

export type SideContext = {
  set: (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void
  get: () => ChatState
  getProvider: () => AgentProvider
  t: (key: string) => string
  formatRuntimeError: (error: unknown) => string
  shouldOpenSettingsForError: (error: unknown) => boolean
}

export const MAX_ANSWERS = 5

export function patchSide(state: ChatState, sideId: string, patch: (side: SideConversation) => SideConversation): Partial<ChatState> {
  const current = state.sideConversations[sideId]
  return current ? { sideConversations: { ...state.sideConversations, [sideId]: patch(current) } } : {}
}

export function setSidePanel(panel: SidePanelState, patch: Partial<SidePanelState>): SidePanelState {
  return { ...panel, ...patch }
}

function flushSideLiveBlocks(side: SideConversation): { side: SideConversation; blocks: ChatBlock[] } {
  let nextBlocks = side.blocks, nextLiveReasoning = side.liveReasoning, nextLiveAssistant = side.liveAssistant
  if (nextLiveReasoning) {
    nextBlocks = [...nextBlocks, { kind: 'reasoning', id: `live_reasoning_${side.lastSeq || Date.now()}`, createdAt: new Date().toISOString(), text: nextLiveReasoning }]
    nextLiveReasoning = ''
  }
  if (nextLiveAssistant) {
    nextBlocks = [...nextBlocks, { kind: 'assistant', id: `live_assistant_${side.lastSeq || Date.now()}`, createdAt: new Date().toISOString(), text: nextLiveAssistant }]
    nextLiveAssistant = ''
  }
  if (nextBlocks === side.blocks) return { side, blocks: nextBlocks }
  return { side: { ...side, blocks: nextBlocks, liveReasoning: nextLiveReasoning, liveAssistant: nextLiveAssistant }, blocks: nextBlocks }
}

function applySideToolEvent(side: SideConversation, ev: ToolEventPayload): SideConversation {
  const flushed = flushSideLiveBlocks(side)
  const idx = flushed.blocks.findIndex((b) => b.kind === 'tool' && b.id === ev.itemId)
  if (idx >= 0) {
    const cur = flushed.blocks[idx]
    if (cur.kind !== 'tool') return flushed.side
    const blocks = [...flushed.blocks]
    blocks[idx] = {
      ...cur, summary: ev.summary || cur.summary, status: ev.status,
      toolKind: ev.toolKind ?? cur.toolKind, detail: ev.detail ?? cur.detail,
      filePath: ev.filePath ?? cur.filePath, meta: ev.meta ?? cur.meta
    }
    return { ...flushed.side, blocks, busy: true }
  }
  const block: ToolBlock = {
    kind: 'tool', id: ev.itemId, createdAt: new Date().toISOString(), summary: ev.summary,
    status: ev.status, toolKind: ev.toolKind, detail: ev.detail, filePath: ev.filePath, meta: ev.meta
  }
  return { ...flushed.side, blocks: [...flushed.blocks, block], busy: true }
}

export function buildSideSink(sideId: string, ctx: SideContext): ThreadEventSink {
  const update = (fn: (side: SideConversation) => SideConversation) => ctx.set((s) => patchSide(s, sideId, fn))
  return {
    onSeq: (seq) => update((side) => ({ ...side, lastSeq: Math.max(side.lastSeq, seq) })),
    onUserMessage: (ev) => update((side) => {
      const f = flushSideLiveBlocks(side)
      return { ...f.side, blocks: upsertUserBlock(f.blocks, ev), busy: true, turnId: ev.turnId ?? side.turnId, userItemId: ev.itemId }
    }),
    onDeltas: (deltas) => {
      if (deltas.length === 0) return
      update((side) => {
        const seqs = deltas.map((d) => d.seq).filter((v): v is number => typeof v === 'number')
        let liveReasoning = side.liveReasoning, liveAssistant = side.liveAssistant
        for (const d of deltas) { if (d.kind === 'agent_reasoning') liveReasoning += d.text; else liveAssistant += d.text }
        return { ...side, lastSeq: seqs.length ? Math.max(side.lastSeq, ...seqs) : side.lastSeq, liveReasoning, liveAssistant, busy: true }
      })
    },
    onTool: (ev) => update((side) => applySideToolEvent(side, ev)),
    onCompaction: (ev) => update((side) => {
      const f = flushSideLiveBlocks(side)
      const block: CompactionBlock = { kind: 'compaction', id: ev.itemId, createdAt: ev.createdAt ?? new Date().toISOString(), summary: ev.summary, status: ev.status, detail: ev.detail, auto: ev.auto }
      return { ...f.side, blocks: [...f.blocks, block] }
    }),
    onApproval: (req) => update((side) => ({ ...side, blocks: upsertApprovalBlock(side.blocks, req) })),
    onUserInput: (req) => update((side) => ({
      ...side, blocks: [...side.blocks, { kind: 'user_input', id: `ui_${Date.now()}`, createdAt: new Date().toISOString(), requestId: req.requestId, questions: req.questions, status: 'pending' }]
    })),
    onUserInputStatus: (ev) => update((side) => ({
      ...side, blocks: side.blocks.map((b) => b.kind === 'user_input' && b.requestId === ev.itemId ? { ...b, status: ev.status } : b)
    })),
    onGoal: () => {},
    onTodos: () => {},
    onTurnComplete: () => update((side) => ({ ...flushSideLiveBlocks(side).side, busy: false, turnId: null })),
    onError: (err) => update((side) => ({ ...side, busy: false, error: ctx.formatRuntimeError(err) })),
    onUsage: () => {}
  }
}

function updateComparisonLaneStatus(ctx: SideContext, parentSideId: string, laneThreadId: string, status?: 'error' | 'cancelled'): void {
  ctx.set((s) => {
    const cmp = s.sidePanel.comparison
    if (!cmp || (parentSideId && cmp.parentThreadId !== parentSideId)) return {}
    const side = s.sideConversations[laneThreadId]
    const nextStatus = status ?? (side?.error ? 'error' : cmp.lanes.find((l) => l.threadId === laneThreadId)?.status === 'cancelled' ? 'cancelled' : 'done')
    return { sidePanel: { ...s.sidePanel, comparison: { ...cmp, lanes: cmp.lanes.map((l) => l.threadId === laneThreadId ? { ...l, status: nextStatus } : l) } } }
  })
}

function validateComparisonModels(ctx: SideContext, seedText: string, models: string[]): string | null {
  if (!seedText.trim()) return 'comparison_empty_prompt: 对照问题不能为空'
  if (!Array.isArray(models) || models.length === 0) return 'comparison_models_required: 请至少选择一个已配置模型'
  if (models.length > MAX_ANSWERS) return `comparison_max_answers_exceeded: 最多同时对照 ${MAX_ANSWERS} 个模型`
  const state = ctx.get(), configured = new Set<string>()
  for (const g of state.composerModelGroups ?? []) for (const id of g.modelIds ?? []) configured.add(id)
  if (state.composerModel) configured.add(state.composerModel)
  if (configured.size > 0) {
    const unknown = models.filter((m) => !configured.has(m))
    if (unknown.length > 0) return `comparison_unknown_model: 未配置模型 ${unknown.join(', ')}`
  }
  return null
}

async function launchComparisonLane(
  ctx: SideContext,
  parentSideId: string,
  modelId: string,
  index: number,
  prompt: string,
  startSub: (sideId: string, sinceSeq: number) => void,
  sendSide: (sideId: string, text: string) => Promise<boolean>
) {
  const provider = ctx.getProvider()
  try {
    const title = `${modelId} · 对照 ${index + 1}`
    const forked = typeof provider.forkThread === 'function'
      ? await provider.forkThread(parentSideId, { relation: 'side', title })
      : await provider.createThread({ title })
    const laneThreadId = forked.id, createdAt = new Date(Date.now() + index).toISOString()
    ctx.set((s) => ({
      sideConversations: {
        ...s.sideConversations,
        [laneThreadId]: {
          threadId: laneThreadId, parentThreadId: parentSideId, title: forked.title ?? title, createdAt,
          inheritedAt: createdAt, inherited: false, blocks: [], liveReasoning: '', liveAssistant: '',
          lastSeq: 0, input: '', model: modelId, reasoningEffort: '', busy: true, turnId: null, userItemId: null, error: null
        }
      }
    }))
    startSub(laneThreadId, 0)
    void sendSide(laneThreadId, prompt).then(
      () => updateComparisonLaneStatus(ctx, parentSideId, laneThreadId),
      () => updateComparisonLaneStatus(ctx, parentSideId, laneThreadId, 'error')
    )
    return { threadId: laneThreadId, modelId, status: 'streaming' as const }
  } catch {
    return { threadId: `error-${parentSideId}-${index}`, modelId, status: 'error' as const }
  }
}

export async function runSpawnComparisonPanel(
  ctx: SideContext,
  seedText: string,
  models: string[],
  helpers: {
    spawnSide: (seed?: string, opts?: { carryContext?: boolean }) => Promise<string | null>
    startSub: (sideId: string, sinceSeq: number) => void
    sendSide: (sideId: string, text: string) => Promise<boolean>
  }
) {
  const validationErr = validateComparisonModels(ctx, seedText, models)
  if (validationErr) { ctx.set({ error: validationErr }); return null }
  const parentSideId = await helpers.spawnSide(undefined, { carryContext: false })
  if (!parentSideId) return null
  const trimmed = seedText.trim()
  const lanes = []
  for (let i = 0; i < models.length; i++) {
    lanes.push(await launchComparisonLane(ctx, parentSideId, models[i], i, trimmed, helpers.startSub, helpers.sendSide))
  }
  const comparison = { parentThreadId: parentSideId, lanes }
  ctx.set((s) => ({ sidePanel: { ...s.sidePanel, open: true, activeSideId: parentSideId, comparison } }))
  return comparison
}

export async function runStopComparisonLane(
  ctx: SideContext,
  laneThreadId: string,
  interruptSide: (sideId: string) => Promise<void>
): Promise<void> {
  await interruptSide(laneThreadId)
  updateComparisonLaneStatus(ctx, '', laneThreadId, 'cancelled')
}

export async function runAdoptComparisonLane(ctx: SideContext, laneThreadId: string, targetPath?: string) {
  const side = ctx.get().sideConversations[laneThreadId]
  if (!side) return { ok: false, error: 'comparison_lane_not_found' }
  const content = side.liveAssistant || side.blocks.filter((b) => b.kind === 'assistant').map((b) => ('text' in b ? String(b.text ?? '') : '')).join('\n').trim()
  if (!content) return { ok: false, error: 'comparison_lane_empty' }
  const res = await window.dsGui.runtimeRequest(
    '/v1/dsh/plugin-api/api/juscite-docs/adopt-candidate', 'POST',
    JSON.stringify({ threadId: laneThreadId, content, targetPath })
  )
  return res.ok ? { ok: true } : { ok: false, error: res.body || 'adopt_failed' }
}
