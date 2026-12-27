import type { ThreadGoal, ThreadGoalStatus, ThreadTodoItem, ThreadTodoList, ThreadTodoSource, ThreadTodoStatus } from './types'
import type { CoreTurnJson } from './juscite-contract-events'

export * from './juscite-contract-events'

export type CoreThreadStatus = 'idle' | 'running' | 'archived' | 'deleted'
export type CoreTurnStatus = 'queued' | 'running' | 'completed' | 'failed' | 'aborted'
export type CoreItemStatus = 'pending' | 'running' | 'completed' | 'failed' | 'aborted' | 'allowed' | 'denied' | 'expired' | string

export type CoreThreadGoalStatusJson = ThreadGoalStatus
export type CoreThreadGoalJson = ThreadGoal
export type CoreThreadGoalResponseJson = { goal: CoreThreadGoalJson | null }
export type CoreClearThreadGoalResponseJson = { cleared: boolean }
export type CoreThreadTodoStatusJson = ThreadTodoStatus
export type CoreThreadTodoSourceJson = ThreadTodoSource
export type CoreThreadTodoItemJson = ThreadTodoItem
export type CoreThreadTodoListJson = ThreadTodoList
export type CoreThreadTodosResponseJson = { todos: CoreThreadTodoListJson | null }
export type CoreClearThreadTodosResponseJson = { cleared: boolean }

export type CoreThreadSummaryJson = {
  attention?: { marked: boolean; unread: boolean; forcedUnread: boolean; resultTurnId: string; readRevision: number; markId?: string; markName?: string; markColor?: string }
  id: string
  title: string
  workspace?: string
  model: string
  mode: string
  status: CoreThreadStatus
  relation?: 'primary' | 'fork' | 'side'
  parentThreadId?: string
  forkedFromThreadId?: string
  forkedFromTitle?: string
  forkedAt?: string
  forkedFromMessageCount?: number
  forkedFromTurnCount?: number
  goal?: CoreThreadGoalJson | null
  todos?: CoreThreadTodoListJson | null
  createdAt: string
  updatedAt: string
}

export type CoreThreadJson = CoreThreadSummaryJson & { turns?: CoreTurnJson[]; latestSeq?: number }

export type CoreAttachmentTextFallbackJson = {
  dataBase64: string
  mimeType: string
  byteSize: number
  width?: number
  height?: number
  wasCompressed?: boolean
}

export type CoreAttachmentMetadataJson = {
  id: string
  name: string
  mimeType: string
  byteSize: number
  hash: string
  width?: number
  height?: number
  textFallback?: CoreAttachmentTextFallbackJson
  threadIds?: string[]
  workspaces?: string[]
  createdAt: string
  updatedAt: string
}

export type CoreAttachmentDiagnosticsJson = { enabled: boolean; rootDir: string; count: number; totalBytes: number }

export type CoreMemoryRecordJson = {
  taskType?: 'documentGenerate'
  id: string
  content: string
  scope: 'user' | 'workspace' | 'project'
  category: 'profile' | 'preference' | 'workflow' | 'project' | 'interest' | 'matter' | 'other'
  recallPolicy: 'always' | 'relevant'
  captureSource: 'automatic' | 'explicit' | 'confirmed' | 'manual' | 'legacy'
  workspace?: string
  project?: string
  sourceThreadId?: string
  sourceTurnId?: string
  tags?: string[]
  confidence?: number
  revision?: number
  createdAt: string
  updatedAt: string
  disabledAt?: string
  deletedAt?: string
}

export type CoreMemoryDiagnosticsJson = {
  enabled: boolean
  rootDir: string
  activeCount: number
  tombstoneCount: number
  lastInjectedIds?: string[]
}

export type CoreRuntimeCapabilityStateJson = {
  status: 'available' | 'disabled' | 'unavailable'
  enabled: boolean
  available: boolean
  reason?: string
}

export type CoreRuntimeCapabilityManifestJson = {
  contractVersion: number
  model: {
    id: string
    inputModalities: Array<'text' | 'image'>
    outputModalities: Array<'text' | 'image'>
    supportsToolCalling: boolean
    contextWindowTokens?: number
    messageParts: Array<'text' | 'image_url' | 'input_image'>
  }
  cli: Record<'serve' | 'run' | 'chat' | 'exec', CoreRuntimeCapabilityStateJson>
  mcp: CoreRuntimeCapabilityStateJson & {
    configuredServers: number
    connectedServers: number
    toolCount: number
    search?: {
      enabled: boolean
      mode: 'direct' | 'search' | 'auto'
      active: boolean
      indexedToolCount: number
      advertisedToolCount: number
    }
  }
  web: CoreRuntimeCapabilityStateJson & {
    fetch: CoreRuntimeCapabilityStateJson
    search: CoreRuntimeCapabilityStateJson
    provider?: string
  }
  skills: CoreRuntimeCapabilityStateJson & { configuredRoots: number; discoveredSkills: number }
  subagents: CoreRuntimeCapabilityStateJson & { maxParallel: number; maxChildRuns: number }
  attachments: CoreRuntimeCapabilityStateJson & {
    maxImageBytes: number
    maxImageDimension: number
    allowedMimeTypes: string[]
    textFallbackMaxBase64Bytes?: number
    textFallbackMaxImageDimension?: number
    textFallbackPreferredMimeType?: string
  }
  memory: CoreRuntimeCapabilityStateJson & { scopes: Array<'user' | 'workspace' | 'project'>; maxInjectedRecords: number }
}

export type CoreRuntimeInfoJson = {
  host: string
  port: number
  dataDir: string
  configPath?: string
  model?: string
  approvalPolicy?: string
  sandboxMode?: string
  tokenEconomyMode?: boolean
  insecure?: boolean
  startedAt: string
  pid?: number
  capabilities: CoreRuntimeCapabilityManifestJson
}

export type CoreRuntimeToolDiagnosticsJson = {
  providers?: Array<Record<string, unknown>>
  mcpServers?: Array<Record<string, unknown>>
  mcpSearch?: {
    enabled?: boolean; mode?: 'direct' | 'search' | 'auto'; active?: boolean
    indexedToolCount?: number; advertisedToolCount?: number; topKDefault?: number; topKMax?: number
    minScore?: number; lastRefreshedAt?: string; lastError?: string; catalogFingerprint?: string; catalogDrift?: boolean
  }
  webProviders?: Array<Record<string, unknown>>
  skills?: {
    enabled?: boolean; roots?: Array<Record<string, unknown>>; skills?: Array<Record<string, unknown>>
    validationErrors?: Array<Record<string, unknown> | string>; lastActivations?: Array<Record<string, unknown>>
  }
  attachments?: CoreAttachmentDiagnosticsJson
  memory?: CoreMemoryDiagnosticsJson
  subagents?: { enabled?: boolean; active?: number; childRuns?: Array<Record<string, unknown>> }
}

export type CoreRuntimeSkillJson = {
  id: string
  name: string
  description?: string
  version?: string
  root?: string
  scope?: 'project' | 'global' | 'builtin'
  legacy?: boolean
  triggers?: { commands?: string[]; promptPatterns?: string[]; fileTypes?: string[] }
  allowedTools?: string[]
}

export type CoreRuntimeSkillsResponseJson = {
  enabled?: boolean
  roots?: string[]
  skills?: CoreRuntimeSkillJson[]
  validationErrors?: Array<Record<string, unknown> | string>
}
