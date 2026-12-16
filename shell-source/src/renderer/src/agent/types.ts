import type {
  CoreAttachmentContentResponseJson,
  CoreAttachmentMetadataJson,
  CoreAttachmentTextFallbackJson,
  CoreMemoryRecordJson,
  CoreRuntimeInfoJson,
  CoreRuntimeSkillJson,
  CoreRuntimeToolDiagnosticsJson
} from './juscite-contract'

export type ToolItemKind = 'tool_call' | 'command_execution' | 'file_change'
export type RuntimeErrorSeverity = 'info' | 'warning' | 'error'

export type AttachmentReference = {
  id: string
  name?: string
  mimeType?: string
  width?: number
  height?: number
  previewUrl?: string
}

export type RuntimeChildMetadata = {
  parentThreadId: string
  parentTurnId: string
  childId: string
  childLabel?: string
  childStatus: 'queued' | 'running' | 'completed' | 'failed' | 'aborted'
  childSeq: number
}

export type DocumentCitationSource = {
  ref: number
  kind: 'document' | 'law' | 'case' | 'knowledge' | 'unknown'
  sourceId: string
  revision?: string | number
  document_id?: string
  caseId?: string
  title?: string
  articleNo?: string
  asOf?: string
  locator: {kind: 'page'|'sheet-cell'|'unpaginated'|'unknown'; page?: number; endPage?: number; printPage?: number; sheet?: string; cell?: string; mergedRange?: string}
  quote?: string
  sourceRead?: boolean
  verifyStatus?: string
  reason?: string
  legalEffect?: string
}

export type WebCitationSource = {
  sourceId?: string
  url?: string
  title?: string
  retrievedAt?: string
}

/**
 * #101 会话引用批注: one quoted fragment + the user's inline annotation.
 * Schema pinned by ticket #101: quoted: [{sourceThread, sourceSeq, text,
 * comment}] - rides the turn body, persists on the user_message item, and
 * is injected into the kernel prompt at session assembly (zero new channel).
 */
export type QuotedRef = {
  sourceThread: string
  sourceSeq: number
  text: string
  comment?: string
}

export type RuntimeDisclosureMetadata = {
  displayText?: string
  attachmentIds?: string[]
  attachments?: AttachmentReference[]
  activeSkillIds?: string[]
  injectedMemoryIds?: string[]
  skillInjectionBytes?: number
  child?: RuntimeChildMetadata
  sources?: WebCitationSource[]
  refs?: DocumentCitationSource[]
  quoted?: QuotedRef[]
}

export type UserInputOption = {
  label: string
  description: string
}

/** A0634 四型（可选；无 kind = legacy 单选/文本渲染不变）。 */
export type UserInputQuestionKind = 'choice' | 'multi_choice' | 'text' | 'documents'

export type UserInputQuestion = {
  header: string
  id: string
  question: string
  options: UserInputOption[]
  kind?: UserInputQuestionKind
  /** kind="documents" 的所需文件类别（文件名只展示）。 */
  accept?: string[]
  /** P07-W02 / K0340：模型建议/证据反馈参考文本只供展示，不代答。 */
  note?: string
}

export type UserInputAnswer = {
  id: string
  label: string
  value: string
  /** A0634 多选答案数组（选中 label，含 Other 自由文本）；value=同一数组的 JSON 编码。 */
  values?: string[]
  /** documents 项附件引用（immutable attachmentID 必填；文件名只展示）；value=attachmentID 数组的 JSON 编码。 */
  attachments?: Array<{ attachmentId: string; name?: string }>
}

export type NormalizedThread = {
  attention?: { marked: boolean; unread: boolean; forcedUnread: boolean; resultTurnId: string; readRevision: number; markId?: string; markName?: string; markColor?: string }
  id: string
  title: string
  updatedAt: string
  model: string
  mode: string
  workspace?: string
  status?: string
  archived?: boolean
  preview?: string
  latestTurnId?: string
  latestTurnStatus?: string
  relation?: 'primary' | 'fork' | 'side'
  parentThreadId?: string
  forkedFromThreadId?: string
  forkedFromTitle?: string
  forkedAt?: string
  forkedFromMessageCount?: number
  forkedFromTurnCount?: number
  goal?: ThreadGoal | null
  todos?: ThreadTodoList | null
}

export type ThreadGoalStatus =
  | 'active'
  | 'paused'
  | 'blocked'
  | 'usageLimited'
  | 'budgetLimited'
  | 'complete'

export type ThreadGoal = {
  threadId: string
  objective: string
  status: ThreadGoalStatus
  tokenBudget?: number | null
  tokensUsed: number
  timeUsedSeconds: number
  createdAt: string
  updatedAt: string
}

export type ThreadTodoStatus = 'pending' | 'in_progress' | 'completed'

export type ThreadTodoSource = {
  kind: 'plan'
  planId: string
  relativePath: string
  ordinal: number
  contentHash: string
}

export type ThreadTodoItem = {
  id: string
  content: string
  status: ThreadTodoStatus
  source?: ThreadTodoSource
  createdAt: string
  updatedAt: string
}

export type ThreadTodoList = {
  threadId: string
  items: ThreadTodoItem[]
  updatedAt: string
}

export type RuntimeConnectionStatus = 'idle' | 'checking' | 'ready' | 'offline'

export type ThreadListOptions = {
  sideParentId?: string
  limit?: number
  search?: string
  includeArchived?: boolean
  archivedOnly?: boolean
  summary?: boolean
}

export type ToolBlock = {
  kind: 'tool'
  id: string
  createdAt?: string
  summary: string
  status: 'running' | 'success' | 'error'
  toolKind?: ToolItemKind
  /** Full text content from runtime: stdout/stderr or unified patch text */
  detail?: string
  /** Resolved file path for file_change items, when known */
  filePath?: string
  /** Optional structured metadata, e.g. { exit_code, duration_ms, command } */
  meta?: Record<string, unknown> & {refs?: DocumentCitationSource[]}
  /**
   * For error tool results, the runtime error code (e.g. read_before_edit_required).
   * Lets the UI render self-correctable guard errors as warnings instead of red.
   */
  errorCode?: string
}

export type CompactionBlock = {
  kind: 'compaction'
  id: string
  createdAt?: string
  summary: string
  status: 'running' | 'success' | 'error'
  detail?: string
  auto?: boolean
  messagesBefore?: number
  messagesAfter?: number
}

export type ReviewTarget =
  | { kind: 'uncommittedChanges' }
  | { kind: 'baseBranch'; branch: string }
  | { kind: 'commit'; sha: string }
  | { kind: 'custom'; instructions: string }

export type ReviewFinding = {
  title: string
  body: string
  confidenceScore: number
  priority: number
  codeLocation: {
    absoluteFilePath: string
    lineRange: { start: number; end: number }
  }
}

export type ReviewOutput = {
  findings: ReviewFinding[]
  overallCorrectness: 'patch is correct' | 'patch is incorrect'
  overallExplanation: string
  overallConfidenceScore: number
}

export type ReviewBlock = {
  kind: 'review'
  id: string
  createdAt?: string
  title: string
  status: 'running' | 'success' | 'error'
  target?: ReviewTarget
  reviewText?: string
  output?: ReviewOutput
}

export type ChatBlock =
  | {
      kind: 'user'
      id: string
      createdAt?: string
      text: string
      modelLabel?: string
      managedBy?: 'claw'
      meta?: RuntimeDisclosureMetadata
    }
  | { kind: 'assistant'; id: string; createdAt?: string; text: string; rawBody?: string; cleanBody?: string; refs?: DocumentCitationSource[] }
  | { kind: 'reasoning'; id: string; createdAt?: string; text: string }
  | ToolBlock
  | CompactionBlock
  | ReviewBlock
  | {
      kind: 'system'
      id: string
      createdAt?: string
      text: string
      code?: string
      detail?: string
      severity?: RuntimeErrorSeverity
    }
  | {
      kind: 'approval'
      id: string
      createdAt?: string
      approvalId: string
      summary: string
      toolName?: string
      status: ApprovalStatus | 'error'
      risk?: ApprovalRisk | string
      expiresAt?: number
      /** P13-W38 K0189：真实 DTO 透传字段（缺失时不造默认值）。 */
      source?: string
      lane?: string
      reason?: string
      preview?: string
      errorMessage?: string
      meta?: RuntimeDisclosureMetadata
    }
  | {
      kind: 'user_input'
      id: string
      createdAt?: string
      requestId: string
      questions: UserInputQuestion[]
      status: 'pending' | 'submitted' | 'cancelled' | 'error'
      answers?: UserInputAnswer[]
      errorMessage?: string
      /** P02-W57 A0634 透传：skipped=跳过的 question ID；attachments=
       * documents 项答案的 attachmentID 映射（文件名只展示）。 */
      meta?: Record<string, unknown>
    }

export type ApprovalStatus = 'pending' | 'allowed' | 'denied' | 'expired' | 'cancelled'
export type ApprovalRisk = {
  level: 'low' | 'medium' | 'high' | 'critical'
  impact: Array<{ kind: 'count' | 'amount' | 'deadline' | 'status'; path: string; value: string | number }>
}
export type BackgroundTurn = {
  id: string
  status: 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'aborted'
  assistantItemId?: string
  expiresAt?: number
}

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
  kind:
    | 'tool_result_upload_wait'
    | 'tool_catalog_changed'
    | 'tool_storm_suppressed'
    | 'compaction_summary_fallback'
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

export type UserInputRequestPayload = {
  itemId: string
  requestId: string
  questions: UserInputQuestion[]
}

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

/** Cumulative usage/cost for a Juscite thread. */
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
  /** Optional: cumulative usage update for the thread. */
  onUsage?(usage: ThreadUsageSnapshot): void
}

export interface AgentProvider {
  readonly id: 'juscite'
  readonly displayName: string
  getCapabilities(): {
    interrupt: boolean
    stream: boolean
    approvals: boolean
    attachFiles: boolean
    review?: boolean
  }
  connect(): Promise<void>
  listThreads(options?: ThreadListOptions): Promise<NormalizedThread[]>
  createThread(input: { workspace?: string; title?: string; mode?: string; model?: string; sideParentId?: string }): Promise<NormalizedThread>
  getThreadDetail(threadId: string): Promise<{
    blocks: ChatBlock[]
    latestSeq: number
    threadStatus?: string
    latestTurnId?: string
    backgroundTurns?: BackgroundTurn[]
    latestUserMessageId?: string
    turnDurationByUserId?: Record<string, number>
    usage?: ThreadUsageSnapshot
    goal?: ThreadGoal | null
    todos?: ThreadTodoList | null
  }>
  sendUserMessage(
    threadId: string,
    text: string,
    options?: {
      mode?: string
      model?: string
      reasoningEffort?: string
      displayText?: string
      background?: boolean
      /** P13-W38 K0230：空侧回合（AI 标题等）无工具/无跨案记忆。 */
      toolPolicy?: 'none'
      memoryPolicy?: 'none'
      guiPlan?: {
        operation: 'draft' | 'refine'
        workspaceRoot: string
        relativePath: string
        planId: string
        sourceRequest?: string
        title?: string
      }
      attachmentIds?: string[]
      /** #101 会话引用批注: quote blocks riding the turn body
       * (schema: quoted: [{sourceThread, sourceSeq, text, comment}]). */
      quoted?: QuotedRef[]
    }
  ): Promise<{ turnId: string; threadId: string; userMessageItemId?: string }>
  getRuntimeInfo?(): Promise<CoreRuntimeInfoJson>
  getToolDiagnostics?(): Promise<CoreRuntimeToolDiagnosticsJson>
  listSkills?(): Promise<CoreRuntimeSkillJson[]>
  uploadAttachment?(input: {
    name: string
    mimeType?: string
    dataBase64: string
    textFallback?: CoreAttachmentTextFallbackJson
    threadId?: string
    workspace?: string
  }): Promise<CoreAttachmentMetadataJson>
  uploadAttachmentFile?(file: File, input: {
    name: string
    mimeType?: string
    threadId?: string
    workspace?: string
  }): Promise<CoreAttachmentMetadataJson>
  getAttachmentMetadata?(attachmentId: string): Promise<CoreAttachmentMetadataJson>
  getAttachmentContent?(
    attachmentId: string,
    options?: { threadId?: string; workspace?: string }
  ): Promise<CoreAttachmentContentResponseJson>
  listMemories?(options?: {
    workspace?: string
    includeDeleted?: boolean
    query?: string
    scope?: CoreMemoryRecordJson['scope']
    category?: CoreMemoryRecordJson['category']
    state?: 'active' | 'disabled' | 'deleted'
  }): Promise<CoreMemoryRecordJson[]>
  listDraftPreferences?(project?: string): Promise<CoreMemoryRecordJson[]>
  listDraftCases?(): Promise<{ id: string; title: string }[]>
  createMemory?(input: {
    taskType?: 'documentGenerate'
    confirmed?: true
    expectedRevision?: number
    content: string
    scope: CoreMemoryRecordJson['scope']
    category: CoreMemoryRecordJson['category']
    recallPolicy: CoreMemoryRecordJson['recallPolicy']
    workspace?: string
    project?: string
    tags?: string[]
    confidence?: number
  }): Promise<CoreMemoryRecordJson>
  updateMemory?(
    memoryId: string,
    patch: {
      taskType?: 'documentGenerate'
      confirmed?: true
      content?: string
      scope?: CoreMemoryRecordJson['scope']
      category?: CoreMemoryRecordJson['category']
      recallPolicy?: CoreMemoryRecordJson['recallPolicy']
      workspace?: string
      project?: string
      tags?: string[]
      confidence?: number
      disabled?: boolean
      restore?: true
      /* P15-W02：编辑基线版本（CAS；旧客户端不带=服务端跳过比较保兼容）。 */
      expectedRevision?: number
    }
  ): Promise<CoreMemoryRecordJson>
  /* P15-W02：删除/硬删带读取版本（CAS；可选，缺省=服务端跳过比较保兼容）。 */
  deleteMemory?(memoryId: string, options?: { expectedRevision?: number }): Promise<CoreMemoryRecordJson>
  purgeMemory?(memoryId: string, options?: { expectedRevision?: number }): Promise<void>
  steerUserMessage?(threadId: string, turnId: string, text: string): Promise<void>
  interruptTurn(threadId: string, turnId: string, options: InterruptTurnOptions): Promise<void>
  renameThread(threadId: string, title: string): Promise<void>
  archiveThread?(threadId: string, archived: boolean): Promise<void>
  deleteThread(threadId: string): Promise<void>
  compactThread?(threadId: string, reason?: string): Promise<void>
  getThreadGoal?(threadId: string): Promise<ThreadGoal | null>
  setThreadGoal?(
    threadId: string,
    patch: { objective?: string; status?: ThreadGoalStatus; tokenBudget?: number | null }
  ): Promise<ThreadGoal>
  clearThreadGoal?(threadId: string): Promise<boolean>
  getThreadTodos?(threadId: string): Promise<ThreadTodoList | null>
  setThreadTodos?(
    threadId: string,
    todos: Array<{
      id?: string
      content: string
      status: ThreadTodoStatus
      source?: ThreadTodoSource
    }>
  ): Promise<ThreadTodoList>
  clearThreadTodos?(threadId: string): Promise<boolean>
  forkThread?(
    threadId: string,
    options?: {
      relation?: 'primary' | 'fork' | 'side'
      title?: string
      /** #165 S4.2 ⑩：编辑后重发分支锚——只克隆该回合之前的已提交历史。 */
      beforeTurnId?: string
    }
  ): Promise<NormalizedThread>
  resumeSession?(
    sessionId: string,
    options?: { model?: string; mode?: string }
  ): Promise<{ threadId: string; sessionId: string }>
  subscribeThreadEvents(
    threadId: string,
    sinceSeq: number,
    sink: ThreadEventSink,
    signal: AbortSignal
  ): Promise<void>
  /** Runtime HTTP: POST /v1/approvals/{id} */
  submitApprovalDecision?(
    approvalId: string,
    decision: 'allow' | 'deny',
    remember?: boolean,
    reason?: string
  ): Promise<void>
  /** Runtime HTTP compatibility path for request_user_input responses. */
  submitUserInputResponse?(requestId: string, answers: UserInputAnswer[], skipped?: string[]): Promise<void>
  cancelUserInput?(requestId: string): Promise<void>
}

export type InterruptReason = 'user-stop' | 'disposed' | 'guardrail-timeout' | 'replaced'
export interface InterruptTurnOptions {
  reason: InterruptReason
  discard?: boolean
}
