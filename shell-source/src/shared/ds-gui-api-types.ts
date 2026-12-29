import type { DiagnosticSummary } from './diagnostics-contract'

export type RuntimeRequestResult = { ok: boolean; status: number; body: string }

export type BalanceSnapshot =
  | {
      ok: true
      currency: string
      current: number
      granted: number
      topup: number
      fetchedAt: number
      baseline: { value: number; date: string } | null
      deltaToday: number | null
    }
  | { ok: false; code: string }

export type AirplaneState = { enabled: boolean; reason: string | null; updatedAt: number }
export type AirplaneStateResult = RuntimeRequestResult

export type DataComplianceStatus =
  | { ok: true; running: boolean; installing: boolean; baseUrl: string; message?: string }
  | { ok: false; running: false; installing: boolean; baseUrl: string; message: string }

export type DataComplianceInstallProgress = {
  step: 'detecting' | 'venv' | 'installing' | 'done' | 'error'
  percent: number
  message: string
}
export type DataComplianceRequestResult = { ok: boolean; status: number; body: string; contentType?: string }
export type DataComplianceSubmitFile = { name: string; type?: string; dataBase64?: string; filePath?: string }
export type DataComplianceSubmitPayload = {
  mode: 'review' | 'desensitize'
  documentName?: string
  inputText?: string
  reviewType?: 'document' | 'code'
  outputDir?: string
  outputFormat?: 'md' | 'docx' | 'pdf' | 'txt'
  redactionMode?: 'standard' | 'agent_enhanced'
  file?: DataComplianceSubmitFile
  files?: DataComplianceSubmitFile[]
}
export type DataComplianceDownloadResult =
  | { ok: true; dataBase64: string; filename: string; contentType: string }
  | { ok: false; message: string }

export type WorkspacePickResult = { canceled: boolean; path: string | null }
export type PathOpenResult = { ok: boolean; message?: string }
export type AttachmentFileUploadPayload = {
  name: string
  mimeType?: string
  threadId?: string
  workspace?: string
}

export const DESKTOP_COMMANDS = [
  'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll',
  'reload', 'zoomIn', 'zoomOut', 'resetZoom', 'toggleDevTools',
  'minimize', 'toggleMaximize', 'close', 'quit'
] as const
export type DesktopCommand = typeof DESKTOP_COMMANDS[number]
export type ZoomState = { level: number; percent: number }
export type QuickEntryDraft = { id: string; text: string }
export type QuickEntryResult = { accepted: boolean; reason?: string }
export type QuickEntryApi = {
  submit(draft: QuickEntryDraft): Promise<QuickEntryResult>
  dismiss(): Promise<void>
}

export type SkillSaveResult = { ok: true; path: string } | { ok: false; message: string }
export type SkillReadResult = { ok: true; path: string; content: string } | { ok: false; message: string }
export type SkillImportResult =
  | { ok: true; userSkillRoot: string; installed: Array<{ name: string; path: string; replaced: boolean }>; issues?: string[] }
  | { ok: false; canceled?: boolean; message: string }
export type SkillListItem = {
  id: string
  name: string
  description?: string
  root: string
  entryPath: string
  scope: 'project' | 'global' | 'builtin'
  legacy: boolean
  userInstalled?: boolean
}
export type SkillListResult =
  | { ok: true; skills: SkillListItem[]; validationErrors: Array<{ root: string; message: string }> }
  | { ok: false; message: string }

export type JusciteConfigFileResult = { path: string; content: string; exists: boolean }
export type NativeAuditResult = { recorded: boolean; code?: string }
export type JusciteConfigSaveResult = { ok: true; path: string; nativeAudit?: NativeAuditResult }
export type OptionalMcpInstallResult =
  | { ok: true; packageId: 'flint-chart'; version: string }
  | { ok: false; message: string }

export type TurnCompleteNotificationPayload = { threadId?: string; title: string; body: string }
export type SystemNotificationResult = { ok: true; shown: boolean; reason?: string } | { ok: false; message: string }
export type LocalPathHintCandidate = { path: string; kind: 'file' | 'dir'; inside: boolean }
export type LocalPathHintResult = {
  candidates: LocalPathHintCandidate[]
  suggestionOnly: boolean
  detected: boolean
  rawPath?: string
}
export type HintRootResult = { admitted: boolean; path?: string; reason?: string }

export type TerminalStartResult = { id: string; cwd: string | null; shell: string; error?: string }
export type TerminalDataPayload = { id: string; data: string }
export type TerminalExitPayload = { id: string; code: number | null; signal: string | null }
export type PrintSystemRequest = { path: string; deviceName?: string; copies?: number }
export type PrintSystemResult =
  | { ok: true; printed: boolean; printers: number | null }
  | { ok: false; error: 'printer_probe_failed' | 'NO_PRINTER_AVAILABLE'; message?: string; diagnostic: { code: number; hasDefault?: boolean } }
export type DownloadRevealResult =
  | { ok: true; path: string }
  | { ok: false; error: 'download_not_found' | 'open_failed'; message?: string }
export type ScreenshotRequestResult = { status: 'pinned' | 'cancelled' | string; error?: string }

export type ClawChannelActivityPayload = { channelId: string; threadId: string }
export type ClawChannelMirrorResult = { ok: true; pending?: boolean } | { ok: false; message: string }
export type ModelProviderModelGroup = { providerId: string; label: string; modelIds: string[] }
export type UpstreamModelsResult =
  | { ok: true; modelIds: string[]; modelGroups?: ModelProviderModelGroup[] }
  | { ok: false; message: string }
export type EndpointModelsResult = { ok: true; modelIds: string[]; reachable?: boolean } | { ok: false; message: string; reachable?: boolean }
export type EndpointModelsOptions = { providerId?: string; endpointFormat?: string; probeOnly?: boolean; timeoutMs?: number }
export type ClawImInstallQrResult =
  | { ok: true; url: string; deviceCode: string; userCode: string; interval: number; expireIn: number }
  | { ok: false; message: string }
export type ClawImInstallPollResult =
  | { done: true; kind: 'managed'; accountId: string }
  | { done: true; kind: 'feishu'; appId: string; appSecret: string; domain: string }
  | { done: true; kind: 'weixin'; accountId: string; sessionKey: string }
  | { done: false; error?: string }

export type SseEventPayload = { streamId: string; data: unknown }
export type SseEndPayload = { streamId: string }
export type SseErrorPayload = { streamId: string; status?: number; message?: string }
export type DocumentMaterialExtractionPayload = { fileName: string; mimeType?: string; dataBase64: string }
export type DocumentMaterialExtractionResult = { ok: true; content: string } | { ok: false; message: string }

export type DiagnosticTextSaveResult =
  | { ok: true; saved: true; path: string; summary: DiagnosticSummary }
  | { ok: false; saved: false; canceled: true }
  | { ok: false; saved: false; message: string }

export type FallbackReason = 'runtime_unreachable' | 'runtime_start_failed' | 'frontend_load_failed'
export type FallbackInfo = { reason: FallbackReason; errorId: string }
export type FallbackAction = 'retry' | 'cancel' | 'return'
export type FallbackBridgeApi = {
  retry: (action?: FallbackAction) => Promise<{ ok: boolean; action: FallbackAction; ready?: boolean; port?: number; generation?: number; canceled?: boolean }>
  copySummary: () => Promise<{ ok: boolean; summary: DiagnosticSummary; text: string }>
  saveSummary: (format?: 'txt' | 'zip') => Promise<DiagnosticTextSaveResult & { format?: 'txt' | 'zip' }>
  quit: () => Promise<{ ok: boolean }>
}

export type MaintenanceDataScopeItem = { id: string; label: string; path: string; retainedOnUninstall: boolean }
export type MaintenanceRuntimeStatus = {
  state: 'not_configured' | 'not_started' | 'configured_unprobed' | 'probe_failed' | 'ready'
  modelConfigured: boolean
  generation: number
  lastProbedAt: string | null
  lastError: string
  availabilityHistory: null
}
export type MaintenanceSummary = {
  appVersion: string
  userDataDir: string
  runtimeVersion: string
  backupState: { busy: boolean; blocked: boolean; phase: string; code: string }
  dataScope: MaintenanceDataScopeItem[]
  runtimeStatus: MaintenanceRuntimeStatus
}
export type MaintenanceRestartResult = {
  ok: boolean
  ready: boolean
  port: number
  generation: number
  activeTurn?: boolean
  restarted: boolean
  reason?: string
}
export type RuntimeReconnectResult = { ready: boolean; port: number; generation?: number }

export type NativeWindowCommand =
  | { op: 'open'; source: 'pkulaw' | 'yuandian' | 'wk' | 'qcc' | 'tyc'; mode?: 'claim' }
  | { op: 'wait-load' | 'show' | 'close'; id: string }
  | { op: 'evaluate'; id: string; action: 'status' | 'claim' | 'verify' }
