export * from './provider-types'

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
  locator: { kind: 'page' | 'sheet-cell' | 'unpaginated' | 'unknown'; page?: number; endPage?: number; printPage?: number; sheet?: string; cell?: string; mergedRange?: string }
  quote?: string
  sourceRead?: boolean
  verifyStatus?: string
  reason?: string
  legalEffect?: string
}

export type WebCitationSource = { sourceId?: string; url?: string; title?: string; retrievedAt?: string }
export type QuotedRef = { sourceThread: string; sourceSeq: number; text: string; comment?: string }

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

export type UserInputOption = { label: string; description: string }
export type UserInputQuestionKind = 'choice' | 'multi_choice' | 'text' | 'documents'
export type UserInputQuestion = {
  header: string
  id: string
  question: string
  options: UserInputOption[]
  kind?: UserInputQuestionKind
  accept?: string[]
  note?: string
}
export type UserInputAnswer = {
  id: string
  label: string
  value: string
  values?: string[]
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

export type ThreadGoalStatus = 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete'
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
export type ThreadTodoSource = { kind: 'plan'; planId: string; relativePath: string; ordinal: number; contentHash: string }
export type ThreadTodoItem = {
  id: string
  content: string
  status: ThreadTodoStatus
  source?: ThreadTodoSource
  createdAt: string
  updatedAt: string
}
export type ThreadTodoList = { threadId: string; items: ThreadTodoItem[]; updatedAt: string }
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
  detail?: string
  filePath?: string
  meta?: Record<string, unknown> & { refs?: DocumentCitationSource[] }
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
  codeLocation: { absoluteFilePath: string; lineRange: { start: number; end: number } }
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

export type ChatBlock =
  | { kind: 'user'; id: string; createdAt?: string; text: string; modelLabel?: string; managedBy?: 'claw'; meta?: RuntimeDisclosureMetadata }
  | { kind: 'assistant'; id: string; createdAt?: string; text: string; rawBody?: string; cleanBody?: string; refs?: DocumentCitationSource[] }
  | { kind: 'reasoning'; id: string; createdAt?: string; text: string }
  | ToolBlock
  | CompactionBlock
  | ReviewBlock
  | { kind: 'system'; id: string; createdAt?: string; text: string; code?: string; detail?: string; severity?: RuntimeErrorSeverity }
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
      meta?: Record<string, unknown>
    }
