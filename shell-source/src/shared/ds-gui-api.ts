import type { AppSettingsPatch, AppSettingsV1, ClawTaskFromTextResult, ScheduleRunResult, ScheduleRuntimeStatus } from './app-settings'
import type { RuntimeCrashNotice } from './channels'
import type { EditorListResult, EditorOpenResult, OpenEditorPathOptions } from './editor'
import type { DiagnosticExportResult, DiagnosticProfileCommand, DiagnosticProfileResult, DiagnosticSummary } from './diagnostics-contract'
import type { GuiUpdateChannel, GuiUpdateDownloadResult, GuiUpdateInfo, GuiUpdateInstallResult, GuiUpdateState } from './gui-update'
import type {
  ClipboardImageReadResult, WorkspaceBinaryReadResult, WorkspaceClipboardImageSavePayload,
  WorkspaceClipboardImageSaveResult, WorkspaceDirectoryCreatePayload, WorkspaceDirectoryCreateResult,
  WorkspaceDirectoryListResult, WorkspaceDirectoryTarget, WorkspaceEntryDeletePayload, WorkspaceEntryDeleteResult,
  WorkspaceEntryRenamePayload, WorkspaceEntryRenameResult, WorkspaceFileChangePayload, WorkspaceFileCreatePayload,
  WorkspaceFileCreateResult, WorkspaceFileReadResult, WorkspaceFileResolveResult, WorkspaceFileTarget,
  WorkspaceFileWatchPayload, WorkspaceFileWatchResult, WorkspaceFileWritePayload, WorkspaceFileWriteResult,
  WorkspaceImageReadResult
} from './workspace-file'
import type { WriteInlineCompletionDebugEntry, WriteInlineCompletionRequest, WriteInlineCompletionResult } from './write-inline-completion'
import type { UserTemplate } from './user-templates'
import type { DocumentHistoryRecord, DocumentHistorySummary, HistoryActionResult } from './document-history'
import type { WriteExportPayload, WriteExportResult, WriteRichClipboardPayload, WriteRichClipboardResult } from './write-export'
import type {
  AirplaneStateResult, AttachmentFileUploadPayload, BalanceSnapshot, ClawChannelActivityPayload,
  ClawChannelMirrorResult, ClawImInstallPollResult, ClawImInstallQrResult, DataComplianceDownloadResult,
  DataComplianceInstallProgress, DataComplianceRequestResult, DataComplianceStatus, DataComplianceSubmitPayload,
  DesktopCommand, DiagnosticTextSaveResult, DocumentMaterialExtractionPayload, DocumentMaterialExtractionResult,
  DownloadRevealResult, EndpointModelsOptions, EndpointModelsResult, HintRootResult, JusciteConfigFileResult,
  JusciteConfigSaveResult, LocalPathHintResult, MaintenanceRestartResult, MaintenanceSummary, NativeAuditResult,
  NativeWindowCommand, OptionalMcpInstallResult, PathOpenResult, PrintSystemRequest, PrintSystemResult,
  QuickEntryDraft, RuntimeReconnectResult, RuntimeRequestResult, ScreenshotRequestResult, SkillImportResult,
  SkillListResult, SkillReadResult, SkillSaveResult, SseEndPayload, SseErrorPayload, SseEventPayload,
  SystemNotificationResult, TerminalDataPayload, TerminalExitPayload, TerminalStartResult,
  TurnCompleteNotificationPayload, UpstreamModelsResult, WorkspacePickResult, ZoomState
} from './ds-gui-api-types'

export * from './ds-gui-api-types'

// #123 空错误横幅修复：整形函数放 shared 纯函数层（main 消费 + vitest 直测，零 electron 依赖）。
export function shapeDataComplianceStatus(res: RuntimeRequestResult): DataComplianceStatus {
  let body: Record<string, unknown> = {}
  try { body = JSON.parse(res.body) as Record<string, unknown> } catch { /* 非 JSON 体走下方分级文案 */ }
  if (res.ok) {
    return {
      ok: true,
      running: body.running === undefined ? true : body.running === true,
      installing: body.installing === true,
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
      message: typeof body.message === 'string' ? body.message : ''
    }
  }
  const detail = [body.error, body.reason, body.message].find((v): v is string => typeof v === 'string' && v.length > 0) ?? ''
  const fix = typeof body.fix === 'string' && body.fix ? body.fix : ''
  const message = detail
    ? (fix ? `${detail}（修复建议：${fix}）` : detail)
    : res.status === 503
      ? '脱敏引擎环境未初始化：Python 环境不可用（HTTP 503）。'
      : res.status === 404
        ? '脱敏引擎后台未装配：runtime 无 /data-compliance/environment 路由（HTTP 404）。'
        : `脱敏引擎后台错误（HTTP ${res.status}）。`
  return { ok: false, running: false, installing: body.installing === true, baseUrl: '', message }
}

/** runtime:request 通道异常（runtime 未运行/端口未就绪）→ 具名不可达文案。 */
export function describeDataComplianceUnreachable(raw: string): string {
  return /offline|not running|ECONNREFUSED|fetch failed/i.test(raw)
    ? '脱敏引擎后台不可达：runtime 服务未运行或端口未就绪。'
    : raw ? `数据合规服务启动失败：${raw}` : '数据合规服务启动失败。'
}

export type DsGuiApi = {
  platform: string
  getSettings: () => Promise<AppSettingsV1>
  setSettings: (partial: AppSettingsPatch) => Promise<AppSettingsV1>
  getBalance: () => Promise<BalanceSnapshot>
  refreshBalance: () => Promise<BalanceSnapshot>
  getCacheState: () => Promise<{ bytes: number; scope: 'electron-http-cache'; lastClearedAt?: string }>
  clearHttpCache: () => Promise<{ bytesBefore: number; bytesAfter: number; clearedAt: string; audit: NativeAuditResult }>
  getBundledNotices: () => Promise<{ text: string; source: string }>
  recordSensitiveAction: (action: 'credential-reveal') => Promise<NativeAuditResult>
  getLocalFilePath: (file: File) => string
  mcpOauthStart(target: string | { serverId: string }): Promise<unknown>
  mcpOauthCancel(target: string | { serverId: string }): Promise<unknown>
  runtimeRequest: (path: string, method?: string, body?: string) => Promise<RuntimeRequestResult>
  reconnectRuntime: (options?: { forceRestart?: boolean }) => Promise<RuntimeReconnectResult>
  getMaintenanceState: () => Promise<{ busy: boolean; blocked: boolean; phase: string; code: string }>
  maintenanceSummary: () => Promise<MaintenanceSummary>
  openUninstall: () => Promise<{ ok: boolean; target?: string; reason?: string }>
  restartRuntime: (confirmed: boolean) => Promise<MaintenanceRestartResult>
  backupAction: (payload: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown; code?: string; details?: unknown }>
  getAirplaneState: () => Promise<AirplaneStateResult>
  setAirplaneState: (payload: { enabled: boolean; reason?: string }) => Promise<AirplaneStateResult>
  getDataComplianceStatus: () => Promise<DataComplianceStatus>
  dataComplianceRequest: (path: string, method?: 'GET' | 'POST' | 'DELETE', body?: string) => Promise<DataComplianceRequestResult>
  submitDataComplianceTask: (payload: DataComplianceSubmitPayload) => Promise<DataComplianceRequestResult>
  downloadDataComplianceFile: (taskId: string, fileKey: string) => Promise<DataComplianceDownloadResult>
  downloadDocumentZip: (caseId: string, downloadId: string) => Promise<{ ok: boolean; canceled?: boolean }>
  fetchUpstreamModels: () => Promise<UpstreamModelsResult>
  fetchEndpointModels: (baseUrl: string, apiKey: string, options?: EndpointModelsOptions) => Promise<EndpointModelsResult>
  getScheduleStatus: () => Promise<ScheduleRuntimeStatus>
  runScheduleTask: (taskId: string) => Promise<ScheduleRunResult>
  startClawImInstallQr: (provider: 'feishu' | 'weixin', options?: { isLark?: boolean }) => Promise<ClawImInstallQrResult>
  cancelClawImInstall: (provider: string, deviceCode: string) => Promise<void>
  pollClawImInstall: (provider: 'feishu' | 'weixin', deviceCode: string) => Promise<ClawImInstallPollResult>
  pickWorkspaceDirectory: (defaultPath?: string) => Promise<WorkspacePickResult>
  listSkills: (workspaceRoot?: string) => Promise<SkillListResult>
  readSkillFile: (rootPath: string, entryPath: string) => Promise<SkillReadResult>
  saveSkillFile: (rootPath: string, skillName: string, content: string) => Promise<SkillSaveResult>
  importSkill: () => Promise<SkillImportResult>
  openSkillRoot: (rootPath: string) => Promise<PathOpenResult>
  getDeepseekConfigFile: () => Promise<JusciteConfigFileResult>
  getAnonymizerConfiguration: () => Promise<{ readonly: boolean; configured: boolean; documentReview: { anonymizerRoot: string; vaultDir: string; rulesFile: string; nodeExecutable: string; engineRoot?: string; releaseChannel?: string }; policy: 'light' | 'balanced' | 'max'; restartRequired: boolean; reason?: string; nativeAudit?: NativeAuditResult }>
  setAnonymizerConfiguration: (patch: { engineRoot?: string; vaultDir?: string; rulesFile?: string; policy?: 'light' | 'balanced' | 'max' }) => ReturnType<DsGuiApi['getAnonymizerConfiguration']>
  pickAnonymizerDirectory: (defaultPath?: string) => Promise<WorkspacePickResult>
  setDeepseekConfigFile: (content: string | { preset: 'cua-driver'; enabled: boolean }) => Promise<JusciteConfigSaveResult>
  installOptionalMcpPackage: (packageId: 'flint-chart') => Promise<OptionalMcpInstallResult>
  openDeepseekConfigDir: () => Promise<PathOpenResult>
  listEditors: () => Promise<EditorListResult>
  openEditorPath: (options: OpenEditorPathOptions) => Promise<EditorOpenResult>
  listWorkspaceDirectory: (options: WorkspaceDirectoryTarget) => Promise<WorkspaceDirectoryListResult>
  resolveWorkspaceFile: (options: WorkspaceFileTarget) => Promise<WorkspaceFileResolveResult>
  readWorkspaceFile: (options: WorkspaceFileTarget) => Promise<WorkspaceFileReadResult>
  readWorkspaceBinary: (options: WorkspaceFileTarget) => Promise<WorkspaceBinaryReadResult>
  readWorkspaceImage: (options: WorkspaceFileTarget) => Promise<WorkspaceImageReadResult>
  writeWorkspaceFile: (payload: WorkspaceFileWritePayload) => Promise<WorkspaceFileWriteResult>
  createWorkspaceFile: (payload: WorkspaceFileCreatePayload) => Promise<WorkspaceFileCreateResult>
  createWorkspaceDirectory: (payload: WorkspaceDirectoryCreatePayload) => Promise<WorkspaceDirectoryCreateResult>
  saveWorkspaceClipboardImage: (payload: WorkspaceClipboardImageSavePayload) => Promise<WorkspaceClipboardImageSaveResult>
  saveWorkspaceFileAs: (payload: WorkspaceFileTarget & { suggestedName?: string }) => Promise<{ ok: boolean; path?: string; savedAt?: string; message?: string; canceled?: boolean }>
  readClipboardImage: () => Promise<ClipboardImageReadResult>
  renameWorkspaceEntry: (payload: WorkspaceEntryRenamePayload) => Promise<WorkspaceEntryRenameResult>
  deleteWorkspaceEntry: (payload: WorkspaceEntryDeletePayload) => Promise<WorkspaceEntryDeleteResult>
  watchWorkspaceFile: (payload: WorkspaceFileWatchPayload) => Promise<WorkspaceFileWatchResult>
  unwatchWorkspaceFile: (watchId: string) => Promise<boolean>
  onWorkspaceFileChanged: (handler: (payload: WorkspaceFileChangePayload) => void) => () => void
  requestWriteInlineCompletion: (payload: WriteInlineCompletionRequest) => Promise<WriteInlineCompletionResult>
  listUserTemplates: () => Promise<UserTemplate[]>
  saveUserTemplate: (template: UserTemplate) => Promise<{ ok: true } | { ok: false; message: string }>
  deleteUserTemplate: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>
  extractDocumentMaterial: (payload: DocumentMaterialExtractionPayload) => Promise<DocumentMaterialExtractionResult>
  listDocumentHistory: () => Promise<DocumentHistorySummary[]>
  getDocumentHistoryRecord: (id: string) => Promise<DocumentHistoryRecord | null>
  saveDocumentHistoryRecord: (record: DocumentHistoryRecord) => Promise<HistoryActionResult>
  deleteDocumentHistoryRecord: (id: string) => Promise<HistoryActionResult>
  clearDocumentHistory: () => Promise<HistoryActionResult>
  listWriteInlineCompletionDebugEntries: () => Promise<WriteInlineCompletionDebugEntry[]>
  clearWriteInlineCompletionDebugEntries: () => Promise<boolean>
  exportWriteDocument: (payload: WriteExportPayload) => Promise<WriteExportResult>
  copyWriteDocumentAsRichText: (payload: WriteRichClipboardPayload) => Promise<WriteRichClipboardResult>
  startSse: (threadId: string, sinceSeq: number, streamId?: string) => Promise<{ streamId: string }>
  stopSse: (streamId: string) => Promise<boolean>
  onSseEvent: (handler: (payload: SseEventPayload) => void) => () => void
  onSseEnd: (handler: (payload: SseEndPayload) => void) => () => void
  onSseError: (handler: (payload: SseErrorPayload) => void) => () => void
  onRuntimeCrashes: (handler: (notices: RuntimeCrashNotice[]) => void) => () => void
  onClawChannelActivity: (handler: (payload: ClawChannelActivityPayload) => void) => () => void
  mirrorClawChannelMessage: (threadId: string, text: string, direction: 'user' | 'assistant') => Promise<ClawChannelMirrorResult>
  createClawTaskFromText: (text: string, options?: { channelId?: string; modelHint?: string; mode?: 'agent' | 'plan' }) => Promise<ClawTaskFromTextResult>
  runDesktopCommand: (command: DesktopCommand) => Promise<void>
  getZoom: () => Promise<ZoomState>
  onZoomChanged: (handler: (state: ZoomState) => void) => () => void
  onQuickEntryDeliver: (handler: (draft: QuickEntryDraft) => void) => () => void
  acknowledgeQuickEntry: (id: string) => Promise<boolean>
  openExternal: (url: string) => Promise<void>
  openLocalPath: (path: string) => Promise<PathOpenResult>
  uploadAttachmentFile: (file: File, payload: AttachmentFileUploadPayload) => Promise<RuntimeRequestResult>
  showTurnCompleteNotification: (payload: TurnCompleteNotificationPayload) => Promise<SystemNotificationResult>
  localPathHint: (text: string) => Promise<LocalPathHintResult>
  hintRoot: (path: string) => Promise<HintRootResult>
  reportDirty: (dirty: boolean) => void
  terminalStart: (payload?: { cwd?: string; cols?: number; rows?: number }) => Promise<TerminalStartResult>
  terminalWrite: (id: string, data: string) => Promise<boolean>
  terminalResize: (id: string, cols: number, rows: number) => Promise<boolean>
  terminalKill: (id: string) => Promise<boolean>
  onTerminalData: (handler: (payload: TerminalDataPayload) => void) => () => void
  onTerminalExit: (handler: (payload: TerminalExitPayload) => void) => () => void
  printSystem: (payload: PrintSystemRequest) => Promise<PrintSystemResult>
  revealDownload: (id: string, options?: { showItem?: boolean }) => Promise<DownloadRevealResult>
  requestScreenshot: () => Promise<ScreenshotRequestResult>
  getAppVersion: () => Promise<string>
  getGuiUpdateState: () => Promise<GuiUpdateState>
  checkGuiUpdate: (channel?: GuiUpdateChannel) => Promise<GuiUpdateInfo>
  downloadGuiUpdate: (channel?: GuiUpdateChannel) => Promise<GuiUpdateDownloadResult>
  installGuiUpdate: () => Promise<GuiUpdateInstallResult>
  onGuiUpdateState: (handler: (payload: GuiUpdateState) => void) => () => void
  onDataComplianceInstallProgress: (handler: (payload: DataComplianceInstallProgress) => void) => () => void
  logError: (category: string, message: string, detail?: unknown) => Promise<void>
  getLogPath: () => Promise<string>
  openLogDir: () => Promise<{ ok: boolean; message?: string }>
  collectDiagnostics: () => Promise<DiagnosticSummary>
  sampleDiagnosticCpu: (command: DiagnosticProfileCommand) => Promise<DiagnosticProfileResult>
  exportDiagnostics: () => Promise<DiagnosticExportResult>
  saveDiagnosticsText: () => Promise<DiagnosticTextSaveResult>
  imaAuthStatus: () => Promise<{ kind: string; auth?: { clientId?: string; apiKey?: string } }>
  imaLogin: () => Promise<{ ok: boolean; message?: string }>
  imaRelogin: () => Promise<{ ok: boolean; message?: string }>
  nativeWindowCommand: (command: NativeWindowCommand) => Promise<{ id?: string; reused?: boolean; status?: string }>
  imaLogout: () => Promise<void>
  imaGetConfig: () => Promise<{ cookie: boolean; bkn: boolean; loggedIn: boolean; status: 'valid' | 'expired' | 'unverified' | 'network_error' | 'not_configured'; message?: string; knowledgeBaseCount: number }>
  imaGetMcpConfig: () => Promise<Record<string, unknown> | { error: string }>
  imaRefresh: () => Promise<{ ok: boolean; changed?: boolean; message?: string; status: string }>
  orgActivateRoot: (params: { dataRoot: string }) => Promise<{ relaunching: boolean }>
  orgActivationStatus: () => Promise<{ dataRoot: string; pendingRoot: string | null }>
}
