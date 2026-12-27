import type { GuiUpdateChannel } from './gui-update'
import type { KeyboardShortcutsConfigV1 } from './keyboard-shortcuts'
import type { ApprovalPolicy, SandboxMode } from './contracts/policy.js'
import type {
  AppBehaviorConfigV1, ClawSettingsPatchV1, ClawSettingsV1, LogConfigV1, NotificationConfigV1,
  ScheduleSettingsPatchV1, ScheduleSettingsV1, WriteSettingsPatchV1, WriteSettingsV1
} from './app-settings-feature-types'

export { DEFAULT_GUI_UPDATE_CHANNEL, normalizeGuiUpdateChannel, type GuiUpdateChannel } from './gui-update'
export { DEFAULT_APPROVAL_POLICY, DEFAULT_SANDBOX_MODE, type ApprovalPolicy, type SandboxMode } from './contracts/policy.js'
export * from './app-settings-feature-types'

export const UI_FONT_SCALES = ['94', '100', '108', '116', '125', '140'] as const
export type UiFontScale = 'small' | 'medium' | 'large' | typeof UI_FONT_SCALES[number]
export type DocumentLayoutEngine = 'modern' | 'classic'
export type LegalConsent = { version: string; acceptedAt: string; kind: 'draft-read' | 'accepted' }
export const DEFAULT_UI_FONT_SCALE: UiFontScale = '100'

export function normalizeUiFontScale(value: unknown): UiFontScale {
  if (value === 'small' || value === 'medium' || value === 'large') return value
  return UI_FONT_SCALES.find(scale => scale === value) ?? DEFAULT_UI_FONT_SCALE
}

export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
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
  searchMode?: string
  pricing?: ModelPricingV1
  models: string[]
}
export type ModelProviderSettingsV1 = { apiKey: string; baseUrl: string; providers: ModelProviderProfileV1[] }
export type ModelProviderProfilePatchV1 = Partial<ModelProviderProfileV1>
export type ModelProviderSettingsPatchV1 = Partial<Omit<ModelProviderSettingsV1, 'providers'>> & {
  providers?: ModelProviderProfilePatchV1[]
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
export type JusciteStorageSettingsV1 = { backend: JusciteStorageBackend; sqlitePath: string }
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
export type JusciteToolStormSettingsV1 = { enabled: boolean; windowSize: number; threshold: number }
export type JusciteToolArgumentRepairSettingsV1 = { maxStringBytes: number }
export type JusciteRuntimeTuningSettingsV1 = {
  toolStorm: JusciteToolStormSettingsV1
  toolArgumentRepair: JusciteToolArgumentRepairSettingsV1
}

export type JusciteRuntimeSettingsV1 = {
  binaryPath: string
  port: number
  autoStart: boolean
  codexBinaryPath: string
  apiKey: string
  baseUrl: string
  endpointFormat: string
  providerId: string
  runtimeToken: string
  dataDir: string
  model: string
  approvalPolicy: ApprovalPolicy
  sandboxMode: SandboxMode
  restrictFileAccessToWorkspace: boolean
  tokenEconomyMode: boolean
  tokenEconomy: JusciteTokenEconomySettingsV1
  insecure: boolean
  mcpSearch: JusciteMcpSearchSettingsV1
  storage: JusciteStorageSettingsV1
  contextCompaction: JusciteContextCompactionSettingsV1
  runtimeTuning: JusciteRuntimeTuningSettingsV1
}

export type JusciteSettingsEnvelopeV1 = { juscite: JusciteRuntimeSettingsV1 }
/** @deprecated Use `JusciteSettingsEnvelopeV1`. */
export type AgentRuntimeSettingsMapV1 = JusciteSettingsEnvelopeV1

export type JusciteRuntimeTuningSettingsPatchV1 = {
  toolStorm?: Partial<JusciteToolStormSettingsV1>
  toolArgumentRepair?: Partial<JusciteToolArgumentRepairSettingsV1>
}
export type JusciteTokenEconomySettingsPatchV1 = Partial<Omit<JusciteTokenEconomySettingsV1, 'historyHygiene'>> & {
  historyHygiene?: Partial<JusciteHistoryHygieneSettingsV1>
}
export type JusciteRuntimeSettingsPatchV1 = Partial<
  Omit<JusciteRuntimeSettingsV1, 'mcpSearch' | 'storage' | 'contextCompaction' | 'runtimeTuning' | 'tokenEconomy'>
> & {
  mcpSearch?: Partial<JusciteMcpSearchSettingsV1>
  tokenEconomy?: JusciteTokenEconomySettingsPatchV1
  storage?: Partial<JusciteStorageSettingsV1>
  contextCompaction?: Partial<JusciteContextCompactionSettingsV1>
  runtimeTuning?: JusciteRuntimeTuningSettingsPatchV1
}
export type JusciteSettingsEnvelopePatchV1 = { juscite?: JusciteRuntimeSettingsPatchV1 }
export type GuiUpdateConfigV1 = { channel: GuiUpdateChannel }

export type AppSettingsV1 = {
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
