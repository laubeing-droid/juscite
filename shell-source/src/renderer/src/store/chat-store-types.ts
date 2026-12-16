import type {
  AttachmentReference,
  BackgroundTurn,
  ChatBlock,
  NormalizedThread,
  QuotedRef,
  RuntimeConnectionStatus,
  ThreadGoal,
  ThreadGoalStatus,
  ThreadTodoList,
  ThreadTodoStatus,
  UserInputAnswer
} from '../agent/types'
import type {
  ClawImAgentProfileV1,
  ClawImChannelV1,
  ClawImPlatformCredentialV1,
  ClawImProvider,
  ClawImSettingsV1,
  ClawModel
} from '@shared/app-settings'
import type { ModelProviderModelGroup } from '@shared/ds-gui-api'

export type QueuedUserMessage = {
  id: string
  text: string
  displayText?: string
  mode?: string
  model?: string
  modelLabel?: string
  reasoningEffort?: string
  attachmentIds?: string[]
  attachments?: AttachmentReference[]
  /** #101 会话引用批注: quote blocks riding with the queued message. */
  quoted?: QuotedRef[]
  /**
   * #165 S4.1：服务端排队接纳回执——runtime 稳定回合 id（同 clientRequestId
   * 重试幂等返回原接纳；移除排队卡 = interrupt 该 queued 回合；其 turn_started
   * 到达后本条出队）。
   */
  turnId?: string
  /**
   * Optional GUI plan context forwarded to Juscite. The renderer
   * attaches it for plan/refine turns so the runtime can advertise
   * the native `create_plan` tool and gate the write to the reserved
   * plan artifact.
   */
  guiPlan?: {
    operation: 'draft' | 'refine'
    workspaceRoot: string
    relativePath: string
    planId: string
    sourceRequest?: string
    title?: string
  }
}

/**
 * GUI plan context attached to a send-message call. Mirrors the
 * Juscite `GuiPlanContextSchema` and is forwarded to the runtime
 * request body so plan/refine turns are scoped to a reserved path.
 */
export type GuiPlanMessageContext = {
  operation: 'draft' | 'refine'
  workspaceRoot: string
  relativePath: string
  planId: string
  sourceRequest?: string
  title?: string
}

export type SendMessageOverrides = {
  expectedThreadId?: string
  onAccepted?: (value: { threadId: string; turnId: string; messageId: string }) => void
  queued?: QueuedUserMessage
  model?: string
  modelLabel?: string
  reasoningEffort?: string
  displayText?: string
  guiPlan?: GuiPlanMessageContext
  attachmentIds?: string[]
  attachments?: AttachmentReference[]
  /** #101 会话引用批注: quote blocks riding the send
   * (schema: quoted: [{sourceThread, sourceSeq, text, comment}]). */
  quoted?: QuotedRef[]
}

/**
 * #101 溯源请求: the quote card click asks the timeline to open the source
 * thread and reveal the message at `seq` (1-based user/assistant position).
 * `nonce` re-arms identical requests; null clears the consumed trace.
 */
export type QuoteTrace = {
  threadId: string
  seq: number
  nonce: number
}

export type InitialSetupMode = 'required' | 'preview'
export type SettingsRouteSection = 'general' | 'agents' | 'skill' | 'mcp' | 'claw' | 'shortcuts' | 'guiUpdate'
export type AppRoute =
  | 'chat'
  | 'dataCompliance'
  | 'desensitize'
  | 'settings'
  | 'plugins'
  | 'claw'
  | 'schedule'
  | 'documentWriting'
  | 'legalResearch'
export type PluginHostRoute = 'chat' | 'claw'

/**
 * A side conversation ("by-the-way") running alongside the active
 * thread. It owns its own timeline, composer, busy state, and SSE
 * subscription so it can stream in parallel with the main thread.
 *
 * The slice is namespaced under `sideConversations[threadId]` and
 * MUST NOT mutate any main-thread state (`activeThreadId`, `blocks`,
 * `busy`, etc.) — isolation is structural.
 */
export type SideConversation = {
  threadId: string
  parentThreadId: string
  title: string
  createdAt: string
  /** Timestamp the snapshot was taken from the parent. */
  inheritedAt: string
  /** #98：true=fork 承接主会话上下文（kernel session fork+历史克隆）；
   * false=空白独立会话（新建 thread，未带主会话内容）。 */
  inherited: boolean
  blocks: ChatBlock[]
  liveReasoning: string
  liveAssistant: string
  lastSeq: number
  input: string
  model: string
  reasoningEffort: string
  backgroundTurns?: BackgroundTurn[]
  busy: boolean
  turnId: string | null
  userItemId: string | null
  error: string | null
}

export type ComparisonLaneStatus = 'streaming' | 'done' | 'error' | 'cancelled'

export type ComparisonLane = {
  threadId: string
  runId?: string
  modelId: string
  status: ComparisonLaneStatus
  usage?: unknown
}

export type ComparisonState = {
  parentThreadId: string
  lanes: ComparisonLane[]
}

export type SidePanelState = {
  open: boolean
  activeSideId: string | null
  /** #98 业主边界①：侧会话默认空白独立；true=下一条侧会话带上主会话上下文。
   * 每次 spawn/打开草稿后归位 false（默认空白）。 */
  carryContext: boolean
  /** P04-W51 (A1030)：多栏并答对照视图状态（只存谱系与列状态，不存正文主档）。 */
  comparison?: ComparisonState
}

export type ApplicationNavigationTarget = {
  jobId?: string
  revision?: string
  timeMs?: number
  selectionId?: string
  sourceId?: string
  caseId?: string
  materialAnchor?: { revision: string; page: number; candidate?: boolean }
  filters?: { court?: string; ourRole?: string }
  section?: 'history'
}
export type ApplicationIntent = { id: string; kind: string; payload: Record<string, unknown> }

export type ChatState = {
  route: AppRoute
  applicationPage: string | null
  navigationTarget: ApplicationNavigationTarget | undefined
  pendingIntent?: ApplicationIntent
  openApplicationPage: (pageId: string | null, target?: ApplicationNavigationTarget, intent?: ApplicationIntent) => boolean
  ackApplicationIntent: (intentId: string, pageId: string) => void
  claimApplicationIntent: (intentId: string, pageId: string) => boolean
  settingsReturnRoute: Exclude<AppRoute, 'settings'>
  pluginHostRoute: PluginHostRoute
  settingsSection: SettingsRouteSection
  initialSetupOpen: boolean
  initialSetupMode: InitialSetupMode
  workspaceRoot: string
  workspaceLabel: string
  runtimeConnection: RuntimeConnectionStatus
  codeWorkspaceRoots: string[]
  threads: NormalizedThread[]
  threadSearch: string
  showArchivedThreads: boolean
  activeThreadId: string | null
  activeThreadGoal: ThreadGoal | null
  activeThreadTodos: ThreadTodoList | null
  blocks: ChatBlock[]
  liveReasoning: string
  liveAssistant: string
  lastSeq: number
  /**
   * 实际追加进 liveAssistant/liveReasoning 的最大 delta seq。与 lastSeq 分离：
   * lastSeq 会被 onSeq（心跳/工具事件）推到非 delta 的 seq，若用它做去重阈值
   * 会把边界处后到的合法 delta 误跳过（丢字）。appliedSeq 只随真正 append 的
   * delta 推进，作为去重判断的准确水位。
   */
  appliedSeq: number
  usageRefreshKey: number
  busy: boolean
  error: string | null
  runtimeErrorDetail: string | null
  currentTurnId: string | null
  currentTurnUserId: string | null
  turnStartedAtByUserId: Record<string, number>
  turnDurationByUserId: Record<string, number>
  turnReasoningFirstAtByUserId: Record<string, number>
  turnReasoningLastAtByUserId: Record<string, number>
  inspectorSelectedId: string | null
  composerModel: string
  composerProviderId: string
  composerPickList: string[]
  composerModelGroups: ModelProviderModelGroup[]
  queuedMessages: QueuedUserMessage[]
  watchTurnCompletion: Record<string, boolean>
  unreadThreadIds: Record<string, boolean>
  /**
   * Side conversations opened via `/btw`. The main thread selection
   * and subscription are never touched by these entries.
   */
  sideConversations: Record<string, SideConversation>
  sidePanel: SidePanelState
  /** #101 溯源面: pending quote-card click (open source thread at seq). */
  quoteTrace: QuoteTrace | null
  setQuoteTrace: (trace: QuoteTrace | null) => void
  clawChannels: ClawImChannelV1[]
  activeClawChannelId: string
  appendLocalClawTurn: (userText: string, replyText: string) => void
  setError: (message: string | null) => void
  setComposerModel: (modelId: string, providerId?: string) => void
  loadComposerModels: () => Promise<void>
  setRoute: (r: AppRoute) => void
  openCode: () => Promise<void>
  openSettings: (section?: SettingsRouteSection) => void
  openPlugins: (host?: PluginHostRoute) => void
  openIm: () => void
  openSchedule: () => void
  openDocumentWriting: () => void
  openLegalResearch: () => void
  refreshClawChannels: () => Promise<void>
  addClawChannel: (
    provider: ClawImProvider,
    agentProfile?: Partial<ClawImAgentProfileV1>,
    platformCredential?: ClawImPlatformCredentialV1,
    options?: {
      channelId?: string
      model?: string
      workspaceRoot?: string
      enabled?: boolean
      im?: Partial<ClawImSettingsV1>
      preserveRoute?: boolean
    }
  ) => Promise<void>
  selectClawChannel: (channelId: string) => Promise<void>
  selectClawConversation: (channelId: string, threadId: string) => Promise<void>
  deleteClawChannel: (channelId: string) => Promise<void>
  resetClawChannelSession: (channelId: string) => Promise<void>
  setClawChannelModel: (channelId: string, model: string) => Promise<void>
  openInitialSetup: (mode?: InitialSetupMode) => void
  closeInitialSetup: () => void
  boot: () => Promise<void>
  probeRuntime: (mode?: 'user' | 'background') => Promise<void>
  chooseWorkspace: (options?: { createThreadAfter?: boolean; selectThreadAfter?: boolean }) => Promise<string | null>
  setWorkspaceRoot: (workspaceRoot: string) => Promise<string | null>
  clearWorkspace: () => Promise<void>
  deleteWorkspace: (workspacePath: string) => Promise<void>
  refreshThreads: () => Promise<void>
  setThreadSearch: (query: string) => void
  setShowArchivedThreads: (show: boolean) => void
  createThread: (options?: { workspaceRoot?: string; forceNew?: boolean }) => Promise<void>
  selectThread: (id: string) => Promise<void>
  recoverActiveTurn: () => Promise<boolean>
  sendMessage: (text: string, mode?: string, overrides?: SendMessageOverrides) => Promise<boolean>
  drainQueuedMessages: () => Promise<void>
  removeQueuedMessage: (id: string) => void
  rewindAndResend: (userBlockId: string, newText: string) => Promise<void>
  interrupt: (options?: { discard?: boolean }) => Promise<void>
  renameActiveThread: (title: string) => Promise<void>
  renameThread: (threadId: string, title: string) => Promise<void>
  archiveThread: (threadId: string, archived: boolean) => Promise<void>
  compactActiveThread: (reason?: string) => Promise<void>
  forkActiveThread: () => Promise<void>
  setActiveThreadGoal: (objective: string) => Promise<boolean>
  setActiveThreadGoalStatus: (status: ThreadGoalStatus) => Promise<boolean>
  clearActiveThreadGoal: () => Promise<boolean>
  setActiveThreadTodoStatus: (todoId: string, status: ThreadTodoStatus) => Promise<boolean>
  clearActiveThreadTodos: () => Promise<boolean>
  syncPlanTodosFromMarkdown: (
    plan: { id: string; relativePath: string },
    markdown: string
  ) => Promise<boolean>
  /**
   * Spawn a side conversation from the active thread. Available even
   * while the active thread is running. Does not change `activeThreadId`.
   * If `seedText` is provided, immediately sends it as the first turn.
   * #98 业主边界①：options.carryContext 缺省时读面板开关（默认 false=空白
   * 独立新会话）；true=fork 主会话（kernel session fork+历史克隆，带上下文）。
   */
  spawnSideConversation: (seedText?: string, options?: { carryContext?: boolean; background?: boolean }) => Promise<string | null>
  /** #98：切换「带上主会话上下文」面板开关（只影响下一条侧会话的 spawn 路）。 */
  setSideCarryContext: (on: boolean) => void
  /**
   * Open the side chat surface without creating an underlying side
   * thread. The first draft send will create the side thread.
   */
  openSideConversationDraft: () => void
  sendSideMessage: (sideId: string, text: string, background?: boolean) => Promise<boolean>
  recoverBackgroundSides?: (parentId: string) => Promise<void>
  refreshBackgroundSide?: (sideId: string) => Promise<void>
  interruptSide: (sideId: string) => Promise<void>
  setSideInput: (sideId: string, text: string) => void
  setSideModel: (sideId: string, model: string) => void
  setSideReasoningEffort: (sideId: string, effort: string) => void
  selectSideConversation: (sideId: string) => void
  setSidePanelOpen: (open: boolean) => void
  closeSideConversation: (sideId: string) => Promise<void>
  discardSideConversation: (sideId: string) => Promise<void>
  promoteSideConversation: (sideId: string) => Promise<void>
  spawnComparisonPanel: (seedText: string, models: string[]) => Promise<ComparisonState | null>
  stopComparisonLane: (laneThreadId: string) => Promise<void>
  adoptComparisonLane: (laneThreadId: string, targetPath?: string) => Promise<{ ok: boolean; error?: string }>
  resumeSessionIntoThread: (
    sessionId: string,
    options?: { model?: string; mode?: string }
  ) => Promise<string | null>
  deleteThread: (threadId: string) => Promise<void>
  resolveApproval: (blockId: string, decision: 'allow' | 'deny', reason?: string) => Promise<void>
  resolveUserInput: (
    blockId: string,
    action: { kind: 'submit'; answers: UserInputAnswer[]; skipped?: string[] } | { kind: 'cancel' }
  ) => Promise<void>
  selectInspectorItem: (id: string | null) => void
  applyI18nFromSettings: (locale: 'en' | 'zh') => Promise<void>
  reloadUiSettings: () => Promise<void>
}

export type ChatStoreSet = (
  partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)
) => void

export type ChatStoreGet = () => ChatState
