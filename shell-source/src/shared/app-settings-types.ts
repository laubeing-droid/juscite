import type { GuiUpdateChannel } from './gui-update'
import type { KeyboardShortcutsConfigV1 } from './keyboard-shortcuts'
import type { ApprovalPolicy, SandboxMode } from './contracts/policy.js'
export { DEFAULT_GUI_UPDATE_CHANNEL, normalizeGuiUpdateChannel, type GuiUpdateChannel } from './gui-update'
export {
  DEFAULT_APPROVAL_POLICY,
  DEFAULT_SANDBOX_MODE,
  type ApprovalPolicy,
  type SandboxMode
} from './contracts/policy.js'
export const UI_FONT_SCALES = ['94', '100', '108', '116', '125', '140'] as const
export type UiFontScale = 'small' | 'medium' | 'large' | typeof UI_FONT_SCALES[number]
export type DocumentLayoutEngine = 'modern' | 'classic'
export type LegalConsent = { version: string; acceptedAt: string; kind: 'draft-read' | 'accepted' }
export const DEFAULT_UI_FONT_SCALE: UiFontScale = '100'
export function normalizeUiFontScale(value: unknown): UiFontScale {
  if (value === 'small' || value === 'medium' || value === 'large') return value
  return UI_FONT_SCALES.find(scale => scale === value) ?? DEFAULT_UI_FONT_SCALE
}
export type ScheduleRunMode = 'agent' | 'plan'
export type ScheduleKind = 'manual' | 'interval' | 'daily' | 'at'
export type ScheduleTaskStatus = 'idle' | 'running' | 'success' | 'error'
export type ScheduleModel = string
export type ScheduleReasoningEffort = 'off' | 'low' | 'medium' | 'high' | 'max'
export type ClawRunMode = ScheduleRunMode
export type ClawImProvider = 'feishu' | 'weixin' | 'qq' | 'dingtalk' | 'wecom'
export type ClawScheduleKind = ScheduleKind
export type ClawTaskStatus = ScheduleTaskStatus
export type ClawModel = ScheduleModel

export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
// DS 模型默认用 deepseek-flash：'auto' 会让界面显示"自动"、实际落到哪个模型
// 要看运行时，用户希望默认就是明确的 flash。'auto' 仍保留为可选值。
export const DEFAULT_CLAW_MODEL = 'deepseek-flash'
export const CLAW_MODEL_IDS = ['auto', 'deepseek-v4-pro', 'deepseek-flash'] as const
export const DEFAULT_SCHEDULE_MODEL = DEFAULT_CLAW_MODEL
export const SCHEDULE_MODEL_IDS = CLAW_MODEL_IDS
export const DEFAULT_SCHEDULE_REASONING_EFFORT = 'medium'
export const SCHEDULE_REASONING_EFFORT_IDS = ['off', 'low', 'medium', 'high', 'max'] as const
export const DEFAULT_SCHEDULE_INTERNAL_PORT = 8788
export const DEFAULT_WRITE_WORKSPACE_ROOT = '~/.juscite/write_workspace'
export const DEFAULT_JUSCITE_DATA_DIR = '~/.juscite/juscite'
export const DEFAULT_JUSCITE_MODEL = 'deepseek-flash'
export const DEFAULT_WRITE_INLINE_COMPLETION_BASE_URL = 'https://api.deepseek.com/beta'
export const DEFAULT_WRITE_INLINE_COMPLETION_MODEL = 'deepseek-flash'
export const WRITE_INLINE_COMPLETION_MODEL_IDS = ['deepseek-v4-pro', 'deepseek-flash'] as const
export const DEFAULT_WRITE_INLINE_COMPLETION_DEBOUNCE_MS = 650
export const DEFAULT_WRITE_INLINE_COMPLETION_MIN_ACCEPT_SCORE = 0.52
export const DEFAULT_WRITE_INLINE_COMPLETION_MAX_TOKENS = 96
export const DEFAULT_WRITE_INLINE_LONG_COMPLETION_DEBOUNCE_MS = 2_800
export const DEFAULT_WRITE_INLINE_LONG_COMPLETION_MIN_ACCEPT_SCORE = 0.36
export const DEFAULT_WRITE_INLINE_LONG_COMPLETION_MAX_TOKENS = 256
export const DEFAULT_JUSCITE_PORT = 8899
export const DEFAULT_WEIXIN_BRIDGE_RPC_URL = 'http://127.0.0.1:18790/api/v1/admin/rpc'
export const DEFAULT_MODEL_PROVIDER_ID = 'deepseek'
// JusciteModelAuthMode（'api_key'|'chatgpt'）退役注记（2026-11-24 #100）：认证
// 方式字段随 A04 ChatGPT/Codex 登录面砍除；旧设置文件里的 authMode 键在
// main/settings.ts 载荷时丢弃（learningIteration 先例）。
export type ModelPricingV1 = {
  modelId: string
  baseUrlKey: string
  currency: string
  inputPerMillion: string
  outputPerMillion: string
  cacheReadPerMillion?: string
  unitTokens: number
  source: string
  version: string
  effectiveAt: string
}

export type ModelProviderProfileV1 = {
  id: string
  name: string
  apiKey: string
  baseUrl: string
  endpointFormat?: string
  imageInput?: boolean
  /** P05-W21（A0625）：网络搜索档位 Off（默认）/provider-native/existing-tool。 */
  searchMode?: string
  pricing?: ModelPricingV1
  models: string[]
}
export type ModelProviderSettingsV1 = {
  apiKey: string
  baseUrl: string
  providers: ModelProviderProfileV1[]
}

export type ModelProviderProfilePatchV1 = Partial<ModelProviderProfileV1>
export type ModelProviderSettingsPatchV1 = Partial<
  Omit<ModelProviderSettingsV1, 'providers'>
> & {
  providers?: ModelProviderProfilePatchV1[]
}

export type JusciteRuntimeSettingsV1 = {
  binaryPath: string
  port: number
  autoStart: boolean
  /** Optional Codex executable override. Empty means auto-detect. */
  codexBinaryPath: string
  /** Optional override. Leave empty to inherit the General model provider API key. */
  apiKey: string
  /** Optional override. Leave empty to inherit the General model provider Base URL. */
  baseUrl: string
  /** Compatible request/response protocol. Defaults to chat_completions. */
  endpointFormat: string
  /** Selected General model provider profile. Empty or missing means the default provider. */
  providerId: string
  runtimeToken: string
  dataDir: string
  model: string
  approvalPolicy: ApprovalPolicy
  sandboxMode: SandboxMode
  /** When true, agent file access is restricted to the selected project/workspace. Defaults to false. */
  restrictFileAccessToWorkspace: boolean
  /** Compress safe tool context before each model call. */
  tokenEconomyMode: boolean
  /** Detailed token-saving behavior used when building Juscite model requests. */
  tokenEconomy: JusciteTokenEconomySettingsV1
  /** When true, the runtime skips bearer-token auth. Local dev only. */
  insecure: boolean
  /** GUI-managed MCP progressive discovery/search settings written into Juscite config.json. */
  mcpSearch: JusciteMcpSearchSettingsV1
  /** Persistent store backend used by Juscite. */
  storage: JusciteStorageSettingsV1
  /** Fallback compaction thresholds and summary behavior. Per-model thresholds live in Juscite config models.profiles. */
  contextCompaction: JusciteContextCompactionSettingsV1
  /** Low-level loop guards and model argument repair tuning. */
  runtimeTuning: JusciteRuntimeTuningSettingsV1
}

export type JusciteMcpSearchMode = 'direct' | 'search' | 'auto'

export type JusciteMcpSearchSettingsV1 = {
  enabled: boolean
  mode: JusciteMcpSearchMode
  autoThresholdToolCount: number
  topKDefault: number
  topKMax: number
  minScore: number
}

export type JusciteStorageBackend = 'hybrid' | 'file'

export type JusciteStorageSettingsV1 = {
  backend: JusciteStorageBackend
  sqlitePath: string
}

export type JusciteCompactionSummaryMode = 'heuristic' | 'model'

export type JusciteHistoryHygieneSettingsV1 = {
  maxToolResultLines: number
  maxToolResultBytes: number
  maxToolResultTokens: number
  maxToolArgumentStringBytes: number
  maxToolArgumentStringTokens: number
  maxArrayItems: number
}

export type JusciteTokenEconomySettingsV1 = {
  enabled: boolean
  compressToolDescriptions: boolean
  compressToolResults: boolean
  conciseResponses: boolean
  historyHygiene: JusciteHistoryHygieneSettingsV1
}

export type JusciteContextCompactionSettingsV1 = {
  defaultSoftThreshold: number
  defaultHardThreshold: number
  summaryMode: JusciteCompactionSummaryMode
  summaryTimeoutMs: number
  summaryMaxTokens: number
  summaryInputMaxBytes: number
}

export type JusciteToolStormSettingsV1 = {
  enabled: boolean
  windowSize: number
  threshold: number
}

export type JusciteToolArgumentRepairSettingsV1 = {
  maxStringBytes: number
}

export type JusciteRuntimeTuningSettingsV1 = {
  toolStorm: JusciteToolStormSettingsV1
  toolArgumentRepair: JusciteToolArgumentRepairSettingsV1
}

/**
 * Compatibility shell kept because persisted settings still use the
 * `agents.juscite` envelope. Prefer operating on the contained
 * `JusciteRuntimeSettingsV1` directly in new code.
 */
export type JusciteSettingsEnvelopeV1 = {
  juscite: JusciteRuntimeSettingsV1
}

/** @deprecated Use `JusciteSettingsEnvelopeV1`. */
export type AgentRuntimeSettingsMapV1 = JusciteSettingsEnvelopeV1

export type JusciteRuntimeTuningSettingsPatchV1 = {
  toolStorm?: Partial<JusciteToolStormSettingsV1>
  toolArgumentRepair?: Partial<JusciteToolArgumentRepairSettingsV1>
}

export type JusciteTokenEconomySettingsPatchV1 = Partial<
  Omit<JusciteTokenEconomySettingsV1, 'historyHygiene'>
> & {
  historyHygiene?: Partial<JusciteHistoryHygieneSettingsV1>
}

export type JusciteRuntimeSettingsPatchV1 = Partial<
  Omit<
    JusciteRuntimeSettingsV1,
    'mcpSearch' | 'storage' | 'contextCompaction' | 'runtimeTuning' | 'tokenEconomy'
  >
> & {
  mcpSearch?: Partial<JusciteMcpSearchSettingsV1>
  tokenEconomy?: JusciteTokenEconomySettingsPatchV1
  storage?: Partial<JusciteStorageSettingsV1>
  contextCompaction?: Partial<JusciteContextCompactionSettingsV1>
  runtimeTuning?: JusciteRuntimeTuningSettingsPatchV1
}

export type JusciteSettingsEnvelopePatchV1 = {
  juscite?: JusciteRuntimeSettingsPatchV1
}

export type LogConfigV1 = {
  enabled: boolean
  retentionDays: number
}

export type NotificationConfigV1 = {
  turnComplete: boolean
}

export type AppBehaviorConfigV1 = {
  openAtLogin: boolean
  startMinimized: boolean
  closeToTray: boolean
}

export type ScheduleSkillSettingsV1 = {
  defaultNames: string[]
  extraDirs: string[]
}

export type ScheduledTaskScheduleV1 = {
  kind: ScheduleKind
  everyMinutes: number
  timeOfDay: string
  atTime: string
}

export type ScheduledTaskV1 = {
  id: string
  title: string
  enabled: boolean
  prompt: string
  workspaceRoot: string
  model: string
  reasoningEffort: ScheduleReasoningEffort
  mode: ScheduleRunMode
  schedule: ScheduledTaskScheduleV1
  createdAt: string
  updatedAt: string
  lastRunAt: string
  nextRunAt: string
  lastStatus: ScheduleTaskStatus
  lastMessage: string
  lastThreadId: string
}

export type ScheduleInternalSettingsV1 = {
  port: number
  secret: string
}

export type ScheduleSettingsV1 = {
  enabled: boolean
  defaultWorkspaceRoot: string
  model: string
  mode: ScheduleRunMode
  promptPrefix: string
  skills: ScheduleSkillSettingsV1
  keepAwake: boolean
  internal: ScheduleInternalSettingsV1
  tasks: ScheduledTaskV1[]
}

export type ClawSkillSettingsV1 = {
  defaultNames: string[]
  extraDirs: string[]
  promptPrefix: string
}

export type ClawImSettingsV1 = {
  enabled: boolean
  provider: ClawImProvider
  port: number
  path: string
  secret: string
  weixinBridgeUrl: string
  workspaceRoot: string
  model: string
  mode: ClawRunMode
  responseTimeoutMs: number
}

export type ClawTaskScheduleV1 = {
  kind: ClawScheduleKind
  everyMinutes: number
  timeOfDay: string
  atTime: string
}

export type ClawTaskV1 = ScheduledTaskV1

export type ClawImAgentProfileV1 = {
  name: string
  description: string
  identity: string
  personality: string
  userContext: string
  replyRules: string
}

export type ClawImFeishuPlatformCredentialV1 = {
  kind: 'feishu'
  appId: string
  appSecret: string
  domain: string
  createdAt: string
}

export type ClawImWeixinPlatformCredentialV1 = {
  kind: 'weixin'
  accountId: string
  sessionKey: string
  createdAt: string
}

export type ClawImQqPlatformCredentialV1 = {
  kind: 'qq'
  appId: string
  appSecret: string
  markdownTemplateId?: string
  markdownTemplateKey?: string
  createdAt: string
}

export type ClawImDingTalkPlatformCredentialV1 = {
  kind: 'dingtalk'
  clientId: string
  clientSecret: string
  createdAt: string
}

export type ClawImWeComPlatformCredentialV1 = {
  kind: 'wecom'
  botId: string
  secret: string
  createdAt: string
}

export type ClawImPlatformCredentialV1 =
  | ClawImFeishuPlatformCredentialV1
  | ClawImWeixinPlatformCredentialV1
  | ClawImQqPlatformCredentialV1
  | ClawImDingTalkPlatformCredentialV1
  | ClawImWeComPlatformCredentialV1

export type ClawImRemoteSessionV1 = {
  chatId: string
  messageId: string
  threadId: string
  senderId: string
  senderName: string
  updatedAt: string
}

export type ClawImConversationV1 = {
  id: string
  chatId: string
  remoteThreadId: string
  latestMessageId: string
  senderId: string
  senderName: string
  /** Juscite thread id this conversation maps to. */
  localThreadId: string
  workspaceRoot: string
  createdAt: string
  updatedAt: string
}

export type ClawImChannelV1 = {
  id: string
  provider: ClawImProvider
  label: string
  enabled: boolean
  model: string
  /** Juscite thread id this channel maps to. */
  threadId: string
  workspaceRoot: string
  agentProfile: ClawImAgentProfileV1
  platformCredential?: ClawImPlatformCredentialV1
  remoteSession?: ClawImRemoteSessionV1
  conversations: ClawImConversationV1[]
  createdAt: string
  updatedAt: string
}

export type ClawSettingsV1 = {
  enabled: boolean
  skills: ClawSkillSettingsV1
  im: ClawImSettingsV1
  channels: ClawImChannelV1[]
  tasks: ClawTaskV1[]
}

export type WriteInlineCompletionSettingsV1 = {
  enabled: boolean
  retrievalEnabled: boolean
  longCompletionEnabled: boolean
  apiKey: string
  baseUrl: string
  /** When true, Write inherits Juscite's runtime model instead of using `model` as an override. */
  inheritModel: boolean
  model: string
  debounceMs: number
  longDebounceMs: number
  minAcceptScore: number
  longMinAcceptScore: number
  maxTokens: number
  longMaxTokens: number
}

export type WriteSettingsV1 = {
  defaultWorkspaceRoot: string
  activeWorkspaceRoot: string
  workspaces: string[]
  inlineCompletion: WriteInlineCompletionSettingsV1
}

export type ClawSettingsPatchV1 = Partial<Omit<ClawSettingsV1, 'skills' | 'im' | 'channels' | 'tasks'>> & {
  skills?: Partial<ClawSkillSettingsV1>
  im?: Partial<ClawImSettingsV1>
  channels?: Array<Partial<ClawImChannelV1>>
  tasks?: Array<Partial<ClawTaskV1>>
}

export type ScheduleSettingsPatchV1 = Partial<
  Omit<ScheduleSettingsV1, 'skills' | 'internal' | 'tasks'>
> & {
  skills?: Partial<ScheduleSkillSettingsV1>
  internal?: Partial<ScheduleInternalSettingsV1>
  tasks?: Array<Partial<ScheduledTaskV1>>
}

export type WriteSettingsPatchV1 = Partial<Omit<WriteSettingsV1, 'inlineCompletion'>> & {
  inlineCompletion?: Partial<WriteInlineCompletionSettingsV1>
}

export type ClawGeneratedFileV1 = {
  path: string
  relativePath?: string
  fileName: string
}

export type ClawRunResult =
  | { ok: true; threadId: string; turnId?: string; text?: string; message?: string; files?: ClawGeneratedFileV1[] }
  | { ok: false; message: string }

export type ScheduleRunResult = ClawRunResult

export type ScheduleTaskFromTextResult =
  | { kind: 'noop' }
  | { kind: 'created'; taskId: string; title: string; scheduleAt: string; confirmationText: string }
  | { kind: 'error'; message: string }

export type ClawTaskFromTextResult = ScheduleTaskFromTextResult

export type ClawRuntimeStatus = {
  imServerRunning: boolean
  imUrl: string
  runningTaskIds: string[]
}

export type ScheduleRuntimeStatus = {
  internalServerRunning: boolean
  internalUrl: string
  runningTaskIds: string[]
  powerSaveBlockerActive: boolean
}

export type GuiUpdateConfigV1 = {
  channel: GuiUpdateChannel
}

export type AppSettingsV1 = {
  /** Read-only shell projections; never persisted as user configuration. */
  nativeAudit?: { recorded: boolean; code?: string }
  credentialsRedacted?: boolean
  credentialStatus?: Record<string, { configured: boolean; redacted: boolean }>
  accessProtectionConfigured?: boolean
  version: 1
  locale: 'en' | 'zh'
  theme: 'system' | 'light' | 'dark'
  uiFontScale: UiFontScale
  documentLayoutEngine?: DocumentLayoutEngine
  legalConsent?: LegalConsent | null
  provider: ModelProviderSettingsV1
  agents: JusciteSettingsEnvelopeV1
  workspaceRoot: string
  log: LogConfigV1
  notifications: NotificationConfigV1
  appBehavior: AppBehaviorConfigV1
  keyboardShortcuts: KeyboardShortcutsConfigV1
  write: WriteSettingsV1
  claw: ClawSettingsV1
  schedule: ScheduleSettingsV1
  guiUpdate: GuiUpdateConfigV1
}

export type AppSettingsPatch = Partial<
  Omit<AppSettingsV1, 'provider' | 'agents' | 'log' | 'notifications' | 'appBehavior' | 'keyboardShortcuts' | 'write' | 'claw' | 'schedule' | 'guiUpdate'>
> & {
  provider?: ModelProviderSettingsPatchV1
  agents?: JusciteSettingsEnvelopePatchV1
  log?: Partial<LogConfigV1>
  notifications?: Partial<NotificationConfigV1>
  appBehavior?: Partial<AppBehaviorConfigV1>
  keyboardShortcuts?: Partial<KeyboardShortcutsConfigV1>
  write?: WriteSettingsPatchV1
  claw?: ClawSettingsPatchV1
  schedule?: ScheduleSettingsPatchV1
  guiUpdate?: Partial<GuiUpdateConfigV1>
}
