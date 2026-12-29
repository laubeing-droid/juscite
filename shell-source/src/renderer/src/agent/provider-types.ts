import type {
  CoreAttachmentContentResponseJson, CoreAttachmentMetadataJson, CoreAttachmentTextFallbackJson,
  CoreMemoryRecordJson, CoreRuntimeInfoJson, CoreRuntimeSkillJson, CoreRuntimeToolDiagnosticsJson
} from './juscite-contract'
import type {
  ApprovalRisk, ApprovalStatus, BackgroundTurn, ChatBlock, NormalizedThread, QuotedRef,
  ReviewOutput, ReviewTarget, RuntimeDisclosureMetadata, RuntimeErrorSeverity, ThreadGoal,
  ThreadGoalStatus, ThreadListOptions, ThreadTodoList, ThreadTodoSource, ThreadTodoStatus,
  ToolItemKind, UserInputAnswer, UserInputQuestion
} from './types'

export type ApprovalRequestPayload = {
  approvalId: string
  status?: ApprovalStatus
  background?: boolean
  risk?: ApprovalRisk | string
  expiresAt?: number
  source?: string
  lane?: string
  reason?: string
  preview?: string
  summary: string
  toolName?: string
  meta?: RuntimeDisclosureMetadata
}

export type ToolEventPayload = {
  itemId: string
  summary: string
  status: 'running' | 'success' | 'error'
  toolKind?: ToolItemKind
  detail?: string
  filePath?: string
  meta?: Record<string, unknown>
}

export type RuntimeStatusEventPayload = {
  kind: 'tool_result_upload_wait' | 'tool_catalog_changed' | 'tool_storm_suppressed' | 'compaction_summary_fallback' | 'upstream_silent_waiting'
  itemId: string
  turnId?: string
  createdAt?: string
  message?: string
  toolResultCount?: number
  changeKind?: 'additive' | 'breaking'
  toolName?: string
  callId?: string
}

export type RuntimeErrorEventPayload = {
  itemId: string
  createdAt?: string
  message: string
  code?: string
  details?: unknown
  severity?: RuntimeErrorSeverity
}

export type CompactionEventPayload = {
  itemId: string
  summary: string
  status: 'running' | 'success' | 'error'
  detail?: string
  auto?: boolean
  messagesBefore?: number
  messagesAfter?: number
  createdAt?: string
}

export type ReviewEventPayload = {
  itemId: string
  createdAt?: string
  title: string
  status: 'running' | 'success' | 'error'
  target?: ReviewTarget
  reviewText?: string
  output?: ReviewOutput
}

export type UserInputRequestPayload = { itemId: string; requestId: string; questions: UserInputQuestion[] }
export type UserInputStatusPayload = {
  itemId: string
  status: 'submitted' | 'cancelled' | 'error'
  answers?: UserInputAnswer[]
  errorMessage?: string
}
export type UserMessageEventPayload = {
  itemId: string
  turnId?: string
  createdAt?: string
  text: string
  modelLabel?: string
  managedBy?: 'claw'
  meta?: RuntimeDisclosureMetadata
}
export type ThreadDeltaEvent = {
  text: string
  kind: 'agent_message' | 'agent_reasoning'
  itemId?: string
  seq?: number
}

export type ThreadUsageSnapshot = {
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cachedTokens: number
  cacheMissTokens: number
  cacheHitRate: number | null
  totalTokens: number
  costUsd: number | null
  costCny: number | null
  usageKnown?: boolean
  usagePartial?: boolean
  priceSource?: { currency: string; source: string; version: string } | null
  estimatedCost?: { currency: string; amount: string } | null
  cacheSavingsUsd: number
  cacheSavingsCny: number | null
  tokenEconomySavingsTokens: number
  tokenEconomySavingsUsd: number
  tokenEconomySavingsCny: number | null
  turns: number
}

export type ThreadEventSink = {
  onSeq(seq: number): void
  onDeltas(deltas: ThreadDeltaEvent[]): void
  onUserMessage(ev: UserMessageEventPayload): void
  onTool(ev: ToolEventPayload): void
  onCompaction(ev: CompactionEventPayload): void
  onReview?(ev: ReviewEventPayload): void
  onApproval(req: ApprovalRequestPayload): void
  onUserInput(req: UserInputRequestPayload): void
  onUserInputStatus(ev: UserInputStatusPayload): void
  onRuntimeStatus?(ev: RuntimeStatusEventPayload): void
  onRuntimeError?(ev: RuntimeErrorEventPayload): void
  onGoal(ev: { threadId: string; goal: ThreadGoal | null; cleared?: boolean; createdAt?: string }): void
  onTodos?(ev: { threadId: string; todos: ThreadTodoList | null; cleared?: boolean; createdAt?: string }): void
  onTurnComplete(status: 'completed' | 'aborted', reason?: InterruptReason): void
  onError(err: Error): void
  onUsage?(usage: ThreadUsageSnapshot): void
}

export type InterruptReason = 'user-stop' | 'disposed' | 'guardrail-timeout' | 'replaced'
export interface InterruptTurnOptions { reason: InterruptReason; discard?: boolean }

export interface AgentProvider {
  readonly id: 'juscite'
  readonly displayName: string
  getCapabilities(): { interrupt: boolean; stream: boolean; approvals: boolean; attachFiles: boolean; review?: boolean }
  connect(): Promise<void>
  listThreads(options?: ThreadListOptions): Promise<NormalizedThread[]>
  createThread(input: { workspace?: string; title?: string; mode?: string; model?: string; sideParentId?: string }): Promise<NormalizedThread>
  getThreadDetail(threadId: string): Promise<{
    blocks: ChatBlock[]; latestSeq: number; threadStatus?: string; latestTurnId?: string
    backgroundTurns?: BackgroundTurn[]; latestUserMessageId?: string; turnDurationByUserId?: Record<string, number>
    usage?: ThreadUsageSnapshot; goal?: ThreadGoal | null; todos?: ThreadTodoList | null
  }>
  sendUserMessage(
    threadId: string,
    text: string,
    options?: {
      mode?: string; model?: string; reasoningEffort?: string; displayText?: string; background?: boolean
      toolPolicy?: 'none'; memoryPolicy?: 'none'
      guiPlan?: { operation: 'draft' | 'refine'; workspaceRoot: string; relativePath: string; planId: string; sourceRequest?: string; title?: string }
      attachmentIds?: string[]; quoted?: QuotedRef[]
    }
  ): Promise<{ turnId: string; threadId: string; userMessageItemId?: string }>
  getRuntimeInfo?(): Promise<CoreRuntimeInfoJson>
  getToolDiagnostics?(): Promise<CoreRuntimeToolDiagnosticsJson>
  listSkills?(): Promise<CoreRuntimeSkillJson[]>
  uploadAttachment?(input: {
    name: string; mimeType?: string; dataBase64: string; textFallback?: CoreAttachmentTextFallbackJson; threadId?: string; workspace?: string
  }): Promise<CoreAttachmentMetadataJson>
  uploadAttachmentFile?(file: File, input: { name: string; mimeType?: string; threadId?: string; workspace?: string }): Promise<CoreAttachmentMetadataJson>
  getAttachmentMetadata?(attachmentId: string): Promise<CoreAttachmentMetadataJson>
  getAttachmentContent?(attachmentId: string, options?: { threadId?: string; workspace?: string }): Promise<CoreAttachmentContentResponseJson>
  listMemories?(options?: {
    workspace?: string; includeDeleted?: boolean; query?: string
    scope?: CoreMemoryRecordJson['scope']; category?: CoreMemoryRecordJson['category']; state?: 'active' | 'disabled' | 'deleted'
  }): Promise<CoreMemoryRecordJson[]>
  listDraftPreferences?(project?: string): Promise<CoreMemoryRecordJson[]>
  listDraftCases?(): Promise<{ id: string; title: string }[]>
  createMemory?(input: {
    taskType?: 'documentGenerate'; confirmed?: true; expectedRevision?: number; content: string
    scope: CoreMemoryRecordJson['scope']; category: CoreMemoryRecordJson['category']; recallPolicy: CoreMemoryRecordJson['recallPolicy']
    workspace?: string; project?: string; tags?: string[]; confidence?: number
  }): Promise<CoreMemoryRecordJson>
  updateMemory?(
    memoryId: string,
    patch: {
      taskType?: 'documentGenerate'; confirmed?: true; content?: string
      scope?: CoreMemoryRecordJson['scope']; category?: CoreMemoryRecordJson['category']; recallPolicy?: CoreMemoryRecordJson['recallPolicy']
      workspace?: string; project?: string; tags?: string[]; confidence?: number; disabled?: boolean; restore?: true; expectedRevision?: number
    }
  ): Promise<CoreMemoryRecordJson>
  deleteMemory?(memoryId: string, options?: { expectedRevision?: number }): Promise<CoreMemoryRecordJson>
  purgeMemory?(memoryId: string, options?: { expectedRevision?: number }): Promise<void>
  steerUserMessage?(threadId: string, turnId: string, text: string): Promise<void>
  interruptTurn(threadId: string, turnId: string, options: InterruptTurnOptions): Promise<void>
  renameThread(threadId: string, title: string): Promise<void>
  archiveThread?(threadId: string, archived: boolean): Promise<void>
  deleteThread(threadId: string): Promise<void>
  compactThread?(threadId: string, reason?: string): Promise<void>
  getThreadGoal?(threadId: string): Promise<ThreadGoal | null>
  setThreadGoal?(threadId: string, patch: { objective?: string; status?: ThreadGoalStatus; tokenBudget?: number | null }): Promise<ThreadGoal>
  clearThreadGoal?(threadId: string): Promise<boolean>
  getThreadTodos?(threadId: string): Promise<ThreadTodoList | null>
  setThreadTodos?(threadId: string, todos: Array<{ id?: string; content: string; status: ThreadTodoStatus; source?: ThreadTodoSource }>): Promise<ThreadTodoList>
  clearThreadTodos?(threadId: string): Promise<boolean>
  forkThread?(threadId: string, options?: { relation?: 'primary' | 'fork' | 'side'; title?: string; beforeTurnId?: string }): Promise<NormalizedThread>
  resumeSession?(sessionId: string, options?: { model?: string; mode?: string }): Promise<{ threadId: string; sessionId: string }>
  subscribeThreadEvents(threadId: string, sinceSeq: number, sink: ThreadEventSink, signal: AbortSignal): Promise<void>
  submitApprovalDecision?(approvalId: string, decision: 'allow' | 'deny', remember?: boolean, reason?: string): Promise<void>
  submitUserInputResponse?(requestId: string, answers: UserInputAnswer[], skipped?: string[]): Promise<void>
  cancelUserInput?(requestId: string): Promise<void>
}
