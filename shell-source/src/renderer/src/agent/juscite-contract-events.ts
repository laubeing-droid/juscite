import { GUI_PLAN_CREATE_PLAN_TOOL_NAME } from '@shared/gui-plan'
import type {
  ApprovalRisk, InterruptReason, QuotedRef, ReviewFinding, ReviewOutput, ReviewTarget,
  RuntimeChildMetadata, UserInputAnswer, UserInputQuestion, WebCitationSource
} from './types'
import type {
  CoreAttachmentMetadataJson, CoreItemStatus, CoreMemoryRecordJson,
  CoreThreadGoalJson, CoreThreadTodoListJson, CoreTurnStatus
} from './juscite-contract'

export type CoreChildRuntimeMetadataJson = RuntimeChildMetadata
export type CoreWebSourceJson = WebCitationSource
export type CoreQuotedRefJson = QuotedRef
export type CoreReviewTargetJson = ReviewTarget
export type CoreReviewFindingJson = ReviewFinding
export type CoreReviewOutputJson = ReviewOutput

export type CoreTurnJson = {
  id: string
  background?: boolean
  threadId: string
  status: CoreTurnStatus
  reason?: InterruptReason
  prompt: string
  model?: string
  createdAt: string
  startedAt?: string
  finishedAt?: string
  items?: CoreTurnItemJson[]
  attachmentIds?: string[]
  activeSkillIds?: string[]
  injectedMemoryIds?: string[]
  skillInjectionBytes?: number
  error?: string
}

export type CoreTurnItemJson = {
  id: string
  turnId: string
  threadId: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  status: CoreItemStatus
  createdAt: string
  finishedAt?: string
  kind: string
  text?: string
  displayText?: string
  quoted?: CoreQuotedRefJson[]
  toolName?: string
  callId?: string
  toolKind?: 'tool_call' | 'command_execution' | 'file_change'
  arguments?: Record<string, unknown>
  output?: unknown
  isError?: boolean
  approvalId?: string
  risk?: ApprovalRisk | string
  expiresAt?: number
  source?: string
  lane?: string
  reason?: string
  preview?: string
  inputId?: string
  prompt?: string
  questions?: UserInputQuestion[]
  skipped?: string[]
  answers?: UserInputAnswer[]
  summary?: string
  replacedTokens?: number
  pinnedConstraints?: string[]
  sourceDigest?: string
  digestMarker?: string
  sourceItemIds?: string[]
  message?: string
  code?: string
  details?: unknown
  severity?: 'info' | 'warning' | 'error'
  attachmentIds?: string[]
  activeSkillIds?: string[]
  injectedMemoryIds?: string[]
  skillInjectionBytes?: number
  target?: CoreReviewTargetJson
  title?: string
  reviewText?: string
}

export type CorePlanToolResultJson = {
  summary?: string
  plan_id: string
  workspace_root: string
  relative_path: string
  absolute_path?: string
  source_request?: string
  title?: string
  operation: 'draft' | 'refine'
  saved_at: string
  content_hash?: string
  byte_size?: number
}

export type CoreStartTurnResponseJson = { threadId: string; turnId: string; userMessageItemId?: string; queued?: boolean }
export type CoreAttachmentUploadResponseJson = { attachment: CoreAttachmentMetadataJson }
export type CoreAttachmentContentResponseJson = { attachment: CoreAttachmentMetadataJson; dataBase64: string }
export type CoreMemoryListResponseJson = { memories: CoreMemoryRecordJson[]; total: number }
export type CoreResumeSessionResponseJson = {
  thread_id?: string; threadId?: string; session_id?: string; sessionId?: string; message_count?: number; summary?: string
}
export type CoreStartTurnPlanContextJson = {
  operation: 'draft' | 'refine'; workspaceRoot: string; relativePath: string; planId: string; sourceRequest?: string; title?: string
}
export const CORE_PLAN_TOOL_NAME = GUI_PLAN_CREATE_PLAN_TOOL_NAME

export type CoreUsageSnapshotJson = {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
  cachedTokens?: number
  cacheHitTokens?: number
  cacheMissTokens?: number
  cacheHitRate?: number
  turns?: number
  costUsd?: number | null
  costCny?: number | null
  usageKnown?: boolean
  usagePartial?: boolean
  priceSource?: { currency: string; source: string; version: string } | null
  estimatedCost?: { currency: string; amount: string } | null
  cacheSavingsUsd?: number
  cacheSavingsCny?: number | null
  tokenEconomySavingsTokens?: number
  tokenEconomySavingsUsd?: number
  tokenEconomySavingsCny?: number | null
}

export type CoreRuntimeEventStage =
  | 'setup' | 'pre_start' | 'post_start' | 'input_received' | 'input_cached'
  | 'input_routed' | 'input_compressed' | 'input_remembered' | 'pre_send' | 'post_send' | 'response_received'

export type CoreRuntimeEventJson = {
  reason?: string
  kind?: string
  seq?: number
  timestamp?: string
  threadId?: string
  turnId?: string
  itemId?: string
  item?: CoreTurnItemJson
  approvalId?: string
  risk?: ApprovalRisk | string
  expiresAt?: number
  source?: string
  lane?: string
  preview?: string
  background?: boolean
  toolName?: string
  callId?: string
  readyCount?: number
  toolResultCount?: number
  fingerprint?: string
  toolCount?: number
  changeKind?: 'additive' | 'breaking'
  toolNames?: string[]
  status?: string
  stage?: CoreRuntimeEventStage
  label?: string
  details?: unknown
  summary?: string
  prompt?: string
  inputId?: string
  questions?: UserInputQuestion[]
  replacedTokens?: number
  pinnedConstraints?: string[]
  sourceDigest?: string
  digestMarker?: string
  sourceItemIds?: string[]
  usage?: CoreUsageSnapshotJson
  goal?: CoreThreadGoalJson | null
  todos?: CoreThreadTodoListJson | null
  cleared?: boolean
  message?: string
  text?: string
  code?: string
  severity?: 'info' | 'warning' | 'error'
  child?: CoreChildRuntimeMetadataJson
}

export type RuntimeErrorJson = {
  code?: string
  error?: string | { message?: string; status?: number }
  message?: string
  details?: unknown
  severity?: 'info' | 'warning' | 'error'
}
