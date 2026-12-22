import type {
  AppSettingsPatch,
  AppSettingsV1,
  ClawTaskFromTextResult,
  ScheduleRunResult,
  ScheduleRuntimeStatus
} from './app-settings'
import type { RuntimeCrashNotice } from './channels'
import type { EditorListResult, EditorOpenResult, OpenEditorPathOptions } from './editor'
// 批6-02（issue #16）白名单诊断包：闭集契约（共享，renderer 清单页同用）。
import type { DiagnosticExportResult, DiagnosticProfileCommand, DiagnosticProfileResult, DiagnosticSummary } from './diagnostics-contract'
// 【批6-04（issue #18）H3 退役注记：GitBranchesResult 类型（./git-branches）
// 与 getGitBranches / switchGitBranch / createAndSwitchGitBranch 三方法随业主
// 圈定砍（issue #7 评论 7046232837）于 2026-11-21 退役。】
import type {
  GuiUpdateChannel,
  GuiUpdateDownloadResult,
  GuiUpdateInfo,
  GuiUpdateInstallResult,
  GuiUpdateState
} from './gui-update'
import type {
  ClipboardImageReadResult,
  WorkspaceClipboardImageSavePayload,
  WorkspaceClipboardImageSaveResult,
  WorkspaceFileReadResult,
  WorkspaceBinaryReadResult,
  WorkspaceImageReadResult,
  WorkspaceDirectoryCreatePayload,
  WorkspaceDirectoryCreateResult,
  WorkspaceDirectoryListResult,
  WorkspaceDirectoryTarget,
  WorkspaceEntryRenamePayload,
  WorkspaceEntryRenameResult,
  WorkspaceEntryDeletePayload,
  WorkspaceEntryDeleteResult,
  WorkspaceFileChangePayload,
  WorkspaceFileCreatePayload,
  WorkspaceFileCreateResult,
  WorkspaceFileResolveResult,
  WorkspaceFileTarget,
  WorkspaceFileWatchPayload,
  WorkspaceFileWatchResult,
  WorkspaceFileWritePayload,
  WorkspaceFileWriteResult
} from './workspace-file'
import type {
  WriteInlineCompletionDebugEntry,
  WriteInlineCompletionRequest,
  WriteInlineCompletionResult
} from './write-inline-completion'
// #116 D08 死按钮清退（2026-11-24）：DocumentGenerationRequest/Result（./document-generation）
// 与 TemplateLearningRequest/Result 随 generateDocument / learnTemplateFromFile /
// generateDocumentFromTemplate 三死面退役；TemplateGenerateWithMaterials* 保留——
// 文书写作 agent 内联管线（document-writing-agent）仍在消费。
import type {
  UserTemplate
} from './user-templates'
import type {
  DocumentHistoryRecord,
  DocumentHistorySummary,
  HistoryActionResult
} from './document-history'
import type {
  WriteExportPayload,
  WriteExportResult,
  WriteRichClipboardPayload,
  WriteRichClipboardResult
} from './write-export'

export type RuntimeRequestResult = { ok: boolean; status: number; body: string }
// P13-W38 A0441：去密钥的 DeepSeek 余额快照（settings 余额卡与顶栏同读
// 这一份 IPC 结果；Key 值不在结果与快照文件中）。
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
// #97 全局离线开关（2026-11-24）：M21 出站闸 state 路由回执（body 原文由调用方
// JSON.parse——runtime:request 同一纪律）。闸 on = 运行时全出站具名拒绝
// （policy_blocked）；off = 恢复放行。持久真源在 runtime 模块库，壳零第二份。
export type AirplaneState = { enabled: boolean; reason: string | null; updatedAt: number }
export type AirplaneStateResult = RuntimeRequestResult
// A04 ChatGPT/Codex 登录面砍除（2026-11-24 #100）：CodexAuthStatus/CodexAuth
// ActionResult 类型与 window.dsGui 三个 codex 账户方法随 codex:auth-* 三通道
// 整体退役。
export type DataComplianceStatus =
  | {
      ok: true
      running: boolean
      installing: boolean
      baseUrl: string
      message?: string
    }
  | {
      ok: false
      running: false
      installing: boolean
      baseUrl: string
      message: string
    }

// #123 空错误横幅修复（业主 2026-11-25 实测：两页错误横幅只剩感叹号图标）：
// data-compliance:status 此前裸转发 RuntimeRequestResult，renderer 按
// DataComplianceStatus 读 message → 引擎 503/404 时 message=undefined → 空横幅。
// 整形函数放 shared 纯函数层（main 侧消费 + vitest 直测，零 electron 依赖）。
// 错误必具名分级文案（引擎不可达/未初始化/具体错误），禁空横幅。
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
    : raw
      ? `数据合规服务启动失败：${raw}`
      : '数据合规服务启动失败。'
}

export type DataComplianceInstallProgress = {
  step: 'detecting' | 'venv' | 'installing' | 'done' | 'error'
  percent: number
  message: string
}
export type DataComplianceRequestResult = {
  ok: boolean
  status: number
  body: string
  contentType?: string
}
export type DataComplianceSubmitPayload = {
  mode: 'review' | 'desensitize'
  documentName?: string
  inputText?: string
  reviewType?: 'document' | 'code'
  outputDir?: string
  outputFormat?: 'md' | 'docx' | 'pdf' | 'txt'
  redactionMode?: 'standard' | 'agent_enhanced'
  file?: {
    name: string
    type?: string
    dataBase64?: string
    filePath?: string
  }
  files?: Array<{
    name: string
    type?: string
    dataBase64?: string
    filePath?: string
  }>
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
  'undo',
  'redo',
  'cut',
  'copy',
  'paste',
  'selectAll',
  'reload',
  'zoomIn',
  'zoomOut',
  'resetZoom',
  'toggleDevTools',
  'minimize',
  'toggleMaximize',
  'close',
  'quit'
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
  | {
      ok: true
      userSkillRoot: string
      installed: Array<{ name: string; path: string; replaced: boolean }>
      issues?: string[]
    }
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
export type TurnCompleteNotificationPayload = {
  threadId?: string
  title: string
  body: string
}
export type SystemNotificationResult =
  | { ok: true; shown: boolean; reason?: string }
  | { ok: false; message: string }
// P11-W51（A0924/A0574/A0575）：路径嗅探候选与授权确认结果（与 ipc.ts 实现同形）。
export type LocalPathHintCandidate = { path: string; kind: 'file' | 'dir'; inside: boolean }
export type LocalPathHintResult = {
  candidates: LocalPathHintCandidate[]
  /** true＝只给建议（外根/根内未命中），不给可点击候选；零读取/上传/切根。 */
  suggestionOnly: boolean
  /** 嗅探是否命中本机路径（区分「外根/未命中出建议」与「没有路径不出提示」）。 */
  detected: boolean
  /** 嗅到的原始路径串（即用户本轮输入里的原文，回传给「手动选择根」走 hintRoot）。 */
  rawPath?: string
}
export type HintRootResult = { admitted: boolean; path?: string; reason?: string }

// ---- P11-W52：终端 / 打印 / 下载 reveal / 截图 类型面（与 IPC 同形）--------

/** PTY 会话启动结果：cwd 如实可空（Windows 无廉价查询=null，不捏造）。 */
export type TerminalStartResult = { id: string; cwd: string | null; shell: string; error?: string }
export type TerminalDataPayload = { id: string; data: string }
export type TerminalExitPayload = { id: string; code: number | null; signal: string | null }
/** 系统打印请求/结果：探测失败具名 printer_probe_failed，诊断只整数/布尔。 */
export type PrintSystemRequest = { path: string; deviceName?: string; copies?: number }
export type PrintSystemResult =
  | { ok: true; printed: boolean; printers: number | null }
  | { ok: false; error: 'printer_probe_failed' | 'NO_PRINTER_AVAILABLE'; message?: string; diagnostic: { code: number; hasDefault?: boolean } }
export type DownloadRevealResult =
  | { ok: true; path: string }
  | { ok: false; error: 'download_not_found' | 'open_failed'; message?: string }
/** 区域截图：pinned=已置顶；cancelled=用户取消不出图；预算/权限拒绝在 error 面。 */
export type ScreenshotRequestResult = { status: 'pinned' | 'cancelled' | string; error?: string }
export type ClawChannelActivityPayload = {
  channelId: string
  threadId: string
}
export type ClawChannelMirrorResult =
  | { ok: true; pending?: boolean }
  | { ok: false; message: string }
export type UpstreamModelsResult =
  | { ok: true; modelIds: string[]; modelGroups?: ModelProviderModelGroup[] }
  | { ok: false; message: string }
export type EndpointModelsResult =
  | { ok: true; modelIds: string[] }
  | { ok: false; message: string }
export type EndpointModelsOptions = {
  providerId?: string
  endpointFormat?: string
}
export type ModelProviderModelGroup = {
  providerId: string
  label: string
  modelIds: string[]
}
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

export type DocumentMaterialExtractionPayload = {
  fileName: string
  mimeType?: string
  dataBase64: string
}

export type DocumentMaterialExtractionResult =
  | { ok: true; content: string }
  | { ok: false; message: string }

/** PIT #55 (RV-08)：`runtime:reconnect` 的真实回执形状（main runtime-client
 * `reconnect()` 返回 `{ready, port}`）。与设置对象是两种类型——renderer 侧
 * 绝不把这张回执当 AppSettingsV1 缓存（曾经该声明，重连回执被写进
 * cachedSettings，普通设置读取读 agents.juscite 即 TypeError）。
 * #165 S1 延伸：generation=运行时进程代数（每次成功启动 +1，健康重连不变代）
 * ——健康进程点击重连不再杀进程，代数区分「同一 runtime」与「重启后的新代」，
 * 回合侧时间点记录以它做进程归属关联。可选字段（旧回执 {ready,port} 兼容）。 */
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

export type MaintenanceDataScopeItem = {
  id: string
  label: string
  path: string
  retainedOnUninstall: boolean
}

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

export type DsGuiApi = {
  platform: string
  getSettings: () => Promise<AppSettingsV1>
  setSettings: (partial: AppSettingsPatch) => Promise<AppSettingsV1>
  /** P13-W38 A0441：读余额快照缓存（不发网络请求）。 */
  getBalance: () => Promise<BalanceSnapshot>
  /** P13-W38 A0441：显式刷新官方 DeepSeek 余额快照（仅官方端点发 GET /user/balance）。 */
  refreshBalance: () => Promise<BalanceSnapshot>
  getCacheState: () => Promise<{ bytes: number; scope: 'electron-http-cache'; lastClearedAt?: string }>
  clearHttpCache: () => Promise<{ bytesBefore: number; bytesAfter: number; clearedAt: string; audit: NativeAuditResult }>
  getBundledNotices: () => Promise<{ text: string; source: string }>
  recordSensitiveAction: (action: 'credential-reveal') => Promise<NativeAuditResult>
  getLocalFilePath: (file: File) => string
  mcpOauthStart(target: string | { serverId: string }): Promise<unknown>;
  mcpOauthCancel(target: string | { serverId: string }): Promise<unknown>;
  runtimeRequest: (path: string, method?: string, body?: string) => Promise<RuntimeRequestResult>
  /** #165 S1：缺省健康优先（不杀健康进程）；{forceRestart:true}=设置变更后
   * 显式强制重启（模型切换拿新 env，S2 设置权威快照后退役）。 */
  reconnectRuntime: (options?: { forceRestart?: boolean }) => Promise<RuntimeReconnectResult>
  getMaintenanceState: () => Promise<{ busy: boolean; blocked: boolean; phase: string; code: string }>
  /** P13-W37（A1038）：维护页真实版本/数据范围/运行状态摘要。 */
  maintenanceSummary: () => Promise<MaintenanceSummary>
  /** P13-W37（A1038）：仅打开 Windows 应用卸载管理（ms-settings:appsfeatures），零删除。 */
  openUninstall: () => Promise<{ ok: boolean; target?: string; reason?: string }>
  /** P13-W37（A1038）：两段式重启；false=健康重连，true=空闲检查后才强制重启。 */
  restartRuntime: (confirmed: boolean) => Promise<MaintenanceRestartResult>
  backupAction: (payload: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown; code?: string; details?: unknown }>
  // #97 全局离线开关（跑路版 A26 交互正本）：get=读 M21 闸状态；set=切闸
  // （on→运行时全出站具名拒绝，off→恢复；持久在 runtime 模块库，重启保持）。
  getAirplaneState: () => Promise<AirplaneStateResult>
  setAirplaneState: (payload: { enabled: boolean; reason?: string }) => Promise<AirplaneStateResult>
  getDataComplianceStatus: () => Promise<DataComplianceStatus>
  dataComplianceRequest: (
    path: string,
    method?: 'GET' | 'POST' | 'DELETE',
    body?: string
  ) => Promise<DataComplianceRequestResult>
  submitDataComplianceTask: (
    payload: DataComplianceSubmitPayload
  ) => Promise<DataComplianceRequestResult>
  downloadDataComplianceFile: (
    taskId: string,
    fileKey: string
  ) => Promise<DataComplianceDownloadResult>
  downloadDocumentZip: (caseId: string, downloadId: string) => Promise<{ ok: boolean; canceled?: boolean }>
  fetchUpstreamModels: () => Promise<UpstreamModelsResult>
  fetchEndpointModels: (
    baseUrl: string,
    apiKey: string,
    options?: EndpointModelsOptions
  ) => Promise<EndpointModelsResult>
  getScheduleStatus: () => Promise<ScheduleRuntimeStatus>
  runScheduleTask: (taskId: string) => Promise<ScheduleRunResult>
  startClawImInstallQr: (
    provider: 'feishu' | 'weixin',
    options?: { isLark?: boolean }
  ) => Promise<ClawImInstallQrResult>
  cancelClawImInstall: (provider: string, deviceCode: string) => Promise<void>
  pollClawImInstall: (
    provider: 'feishu' | 'weixin',
    deviceCode: string
  ) => Promise<ClawImInstallPollResult>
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
  createWorkspaceDirectory: (
    payload: WorkspaceDirectoryCreatePayload
  ) => Promise<WorkspaceDirectoryCreateResult>
  saveWorkspaceClipboardImage: (
    payload: WorkspaceClipboardImageSavePayload
  ) => Promise<WorkspaceClipboardImageSaveResult>
  /** #152 U3 产物下载：工作区文件另存（保存对话框；canceled=false 且 ok=false 仅在取消）。 */
  saveWorkspaceFileAs: (
    payload: WorkspaceFileTarget & { suggestedName?: string }
  ) => Promise<{ ok: boolean; path?: string; savedAt?: string; message?: string; canceled?: boolean }>
  readClipboardImage: () => Promise<ClipboardImageReadResult>
  renameWorkspaceEntry: (
    payload: WorkspaceEntryRenamePayload
  ) => Promise<WorkspaceEntryRenameResult>
  deleteWorkspaceEntry: (
    payload: WorkspaceEntryDeletePayload
  ) => Promise<WorkspaceEntryDeleteResult>
  watchWorkspaceFile: (payload: WorkspaceFileWatchPayload) => Promise<WorkspaceFileWatchResult>
  unwatchWorkspaceFile: (watchId: string) => Promise<boolean>
  onWorkspaceFileChanged: (handler: (payload: WorkspaceFileChangePayload) => void) => () => void
  requestWriteInlineCompletion: (
    payload: WriteInlineCompletionRequest
  ) => Promise<WriteInlineCompletionResult>
  // #116 D08 死按钮清退：generateDocument / learnTemplateFromFile /
  // generateDocumentFromTemplate 三面已退役（零 handler 桩面清退，
  // 能力走 docs 插件 learn_template 等模型工具）。
  /** List all user-created templates */
  listUserTemplates: () => Promise<UserTemplate[]>
  /** Save a user template (create or update) */
  saveUserTemplate: (template: UserTemplate) => Promise<{ ok: true } | { ok: false; message: string }>
  /** Delete a user template */
  deleteUserTemplate: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>
  /** Extract plain text from an uploaded case material */
  extractDocumentMaterial: (
    payload: DocumentMaterialExtractionPayload
  ) => Promise<DocumentMaterialExtractionResult>
  /** List document generation history summaries */
  listDocumentHistory: () => Promise<DocumentHistorySummary[]>
  /** Get a full history record by id */
  getDocumentHistoryRecord: (id: string) => Promise<DocumentHistoryRecord | null>
  /** Save a new generation history record */
  saveDocumentHistoryRecord: (record: DocumentHistoryRecord) => Promise<HistoryActionResult>
  /** Delete a history record */
  deleteDocumentHistoryRecord: (id: string) => Promise<HistoryActionResult>
  /** Clear all history */
  clearDocumentHistory: () => Promise<HistoryActionResult>
  listWriteInlineCompletionDebugEntries: () => Promise<WriteInlineCompletionDebugEntry[]>
  clearWriteInlineCompletionDebugEntries: () => Promise<boolean>
  exportWriteDocument: (payload: WriteExportPayload) => Promise<WriteExportResult>
  copyWriteDocumentAsRichText: (
    payload: WriteRichClipboardPayload
  ) => Promise<WriteRichClipboardResult>
  // #103 D04 旧导出按钮清退（2026-11-24）：exportLegalResearchToWord /
  // exportMarkdownDocument 方法类型随两死通道退役移除（main 从无 handler）。
  startSse: (threadId: string, sinceSeq: number, streamId?: string) => Promise<{ streamId: string }>
  stopSse: (streamId: string) => Promise<boolean>
  onSseEvent: (handler: (payload: SseEventPayload) => void) => () => void
  onSseEnd: (handler: (payload: SseEndPayload) => void) => () => void
  onSseError: (handler: (payload: SseErrorPayload) => void) => () => void
  onRuntimeCrashes: (handler: (notices: RuntimeCrashNotice[]) => void) => () => void
  onClawChannelActivity: (handler: (payload: ClawChannelActivityPayload) => void) => () => void
  mirrorClawChannelMessage: (
    threadId: string,
    text: string,
    direction: 'user' | 'assistant'
  ) => Promise<ClawChannelMirrorResult>
  createClawTaskFromText: (
    text: string,
    options?: { channelId?: string; modelHint?: string; mode?: 'agent' | 'plan' }
  ) => Promise<ClawTaskFromTextResult>
  // P08-W01 D016：「从文本创建定时任务」类型声明随零调用死通道删除。
  runDesktopCommand: (command: DesktopCommand) => Promise<void>
  getZoom: () => Promise<ZoomState>
  onZoomChanged: (handler: (state: ZoomState) => void) => () => void
  onQuickEntryDeliver: (handler: (draft: QuickEntryDraft) => void) => () => void
  acknowledgeQuickEntry: (id: string) => Promise<boolean>
  openExternal: (url: string) => Promise<void>
  openLocalPath: (path: string) => Promise<PathOpenResult>
  uploadAttachmentFile: (file: File, payload: AttachmentFileUploadPayload) => Promise<RuntimeRequestResult>
  showTurnCompleteNotification: (
    payload: TurnCompleteNotificationPayload
  ) => Promise<SystemNotificationResult>
  // ---- P11-W51：路径嗅探 / 授权确认 / 未保存编辑上报 ----------------------
  /** 用户本轮输入的本地路径嗅探（服务端 FilesService 真实 containment；只回受控
   * JSON 候选，不交 fs 对象；不读取/不上传/不切根）。文本 8KB 截断在 preload 侧。 */
  localPathHint: (text: string) => Promise<LocalPathHintResult>
  /** 页面建议路径的主进程授权入口：realpath+范围闸+OS 级确认；确认才生效，
   * 拒绝/取消保旧设置（渲染层任何 confirmed 字段都不跳过该框）。 */
  hintRoot: (path: string) => Promise<HintRootResult>
  /** 未保存编辑状态上报（按发送窗口记录；关闭确认协调的唯一 dirty 事实源）。 */
  reportDirty: (dirty: boolean) => void
  // ---- P11-W52：内嵌终端 / 系统打印 / 下载 reveal / 区域截图 ----------------
  /** 启动一个本机 PTY 会话（cwd 缺省=主目录；cwd 如实可空——Windows 无廉价
   * per-process cwd 查询时 TerminalStartResult.cwd 为 null，不捏造查询）。 */
  terminalStart: (payload?: { cwd?: string; cols?: number; rows?: number }) => Promise<TerminalStartResult>
  terminalWrite: (id: string, data: string) => Promise<boolean>
  terminalResize: (id: string, cols: number, rows: number) => Promise<boolean>
  /** 关闭面板即释放 PTY 并清订阅（归属窗口销毁同样回收）。 */
  terminalKill: (id: string) => Promise<boolean>
  /** 终端数据/退出按回发 payload 的 id 分发；返回取消函数（成对暴露）。 */
  onTerminalData: (handler: (payload: TerminalDataPayload) => void) => () => void
  onTerminalExit: (handler: (payload: TerminalExitPayload) => void) => () => void
  /** 系统打印对话框（授权工作区内 PDF/图片/文本原件；探测失败具名
   * printer_probe_failed 且诊断只含整数/布尔，不伪装零打印机）。 */
  printSystem: (payload: PrintSystemRequest) => Promise<PrintSystemResult>
  /** 下载完成件按登记 ID 回查后 openPath / showItemInFolder（页面无绝对路径面）。 */
  revealDownload: (id: string, options?: { showItem?: boolean }) => Promise<DownloadRevealResult>
  /** 区域截图置顶（token+sender 校验/预算在主进程原件内；结果只回调用方窗口）。 */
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
  // 批6-02（issue #16）白名单诊断包：闭集文档（应用版本/系统类型/经清理错误摘要）。
  collectDiagnostics: () => Promise<DiagnosticSummary>
  sampleDiagnosticCpu: (command: DiagnosticProfileCommand) => Promise<DiagnosticProfileResult>
  exportDiagnostics: () => Promise<DiagnosticExportResult>
  /** P13-W37（U0148）：把同一份白名单 DiagnosticSummary 另存为纯文本 TXT。 */
  saveDiagnosticsText: () => Promise<DiagnosticTextSaveResult>

  // IMA 知识库认证
  imaAuthStatus: () => Promise<{ kind: string; auth?: { clientId?: string; apiKey?: string } }>
  imaLogin: () => Promise<{ ok: boolean; message?: string }>
  imaRelogin: () => Promise<{ ok: boolean; message?: string }>
  nativeWindowCommand: (command: NativeWindowCommand) => Promise<{ id?: string; reused?: boolean; status?: string }>
  // 批6-04（issue #18）J3 退役：openYuandianConsole/openWkConsole/
  // openTycConsole/openQccConsole 类型已撤（死桩无 handler；2026-11-21）。
  imaLogout: () => Promise<void>
  imaGetConfig: () => Promise<{
    cookie: boolean
    bkn: boolean
    loggedIn: boolean
    status: 'valid' | 'expired' | 'unverified' | 'network_error' | 'not_configured'
    message?: string
    knowledgeBaseCount: number
  }>
  imaGetMcpConfig: () => Promise<Record<string, unknown> | { error: string }>
  imaRefresh: () => Promise<{ ok: boolean; changed?: boolean; message?: string; status: string }>
  // P14-W54（A0570）：组织切换数据根激活与重启状态桥。
  orgActivateRoot: (params: { dataRoot: string }) => Promise<{ relaunching: boolean }>
  orgActivationStatus: () => Promise<{ dataRoot: string; pendingRoot: string | null }>
}

export type NativeWindowCommand =
  | { op: 'open'; source: 'pkulaw' | 'yuandian' | 'wk' | 'qcc' | 'tyc'; mode?: 'claim' }
  | { op: 'wait-load' | 'show' | 'close'; id: string }
  | { op: 'evaluate'; id: string; action: 'status' | 'claim' | 'verify' }
