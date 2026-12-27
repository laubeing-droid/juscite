import {
  DEFAULT_APPROVAL_POLICY, DEFAULT_DEEPSEEK_BASE_URL, DEFAULT_JUSCITE_DATA_DIR,
  DEFAULT_JUSCITE_MODEL, DEFAULT_JUSCITE_PORT, DEFAULT_SANDBOX_MODE,
  type AppSettingsV1, type ApprovalPolicy, type JusciteRuntimeSettingsV1,
  type ModelProviderSettingsV1, type SandboxMode
} from './app-settings-types'
import { normalizeModelProviderSettings } from './app-settings-provider'
import {
  defaultJusciteRuntimeSettings, effectiveSandboxModeForFileAccess,
  normalizeJusciteContextCompactionSettings, normalizeJusciteMcpSearchSettings,
  normalizeJusciteRuntimeTuningSettings, normalizeJusciteStorageSettings,
  normalizeJusciteTokenEconomySettings
} from './app-settings-juscite'

const LEGACY_COREAGENT_DATA_DIR = '~/.deepseekgui/coreagent'
const LEGACY_JUSCITE_DEFAULT_MODELS = new Set(['deepseek-chat', 'deepseek-v4-flash'])
const LEGACY_LOCAL_HTTP_DEFAULT_PORT = 7878

type LegacyLocalHttpRuntimeSettingsV1 = {
  binaryPath: string; port: number; autoStart: boolean; apiKey: string; baseUrl: string
  runtimeToken: string; extraCorsOrigins: string[]; approvalPolicy: ApprovalPolicy; sandboxMode: SandboxMode
}
type LegacyReasoningRuntimeSettingsV1 = {
  binaryPath: string; autoStart: boolean; apiKey: string; baseUrl: string
  model: string; reasoningEffort: 'low' | 'medium' | 'high' | 'max'; editMode: 'review' | 'auto' | 'yolo' | 'plan'
}
export type LegacyAppSettingsShape = Partial<Omit<AppSettingsV1, 'agents' | 'provider'>> & {
  agents?: {
    juscite?: Partial<JusciteRuntimeSettingsV1>
    codewhale?: Partial<LegacyLocalHttpRuntimeSettingsV1>
    reasonix?: Partial<LegacyReasoningRuntimeSettingsV1>
  }
  provider?: Partial<ModelProviderSettingsV1>
  deepseek?: Partial<LegacyLocalHttpRuntimeSettingsV1>
  agentProvider?: unknown
}

function legacyLocalHttpRuntimeDefaults(port = 7878): LegacyLocalHttpRuntimeSettingsV1 {
  return {
    binaryPath: '', port, autoStart: true, apiKey: '', baseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    runtimeToken: '', extraCorsOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
    approvalPolicy: DEFAULT_APPROVAL_POLICY, sandboxMode: DEFAULT_SANDBOX_MODE
  }
}

function legacyReasoningRuntimeDefaults(): LegacyReasoningRuntimeSettingsV1 {
  return {
    binaryPath: '', autoStart: true, apiKey: '', baseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    model: 'deepseek-chat', reasoningEffort: 'medium', editMode: 'auto'
  }
}

function nonEmptyStringOrFallback(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback
}

function upgradeLegacyJusciteDefaultDataDir(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_JUSCITE_DATA_DIR
  const trimmed = value.trim()
  const normalized = trimmed.replace(/\\/g, '/').toLowerCase()
  if (!trimmed || normalized === LEGACY_COREAGENT_DATA_DIR || normalized.endsWith('/.deepseekgui/coreagent')) {
    return DEFAULT_JUSCITE_DATA_DIR
  }
  return trimmed
}

function upgradeLegacyJusciteDefaultModel(value: unknown, fallback: string): string {
  const model = nonEmptyStringOrFallback(value, fallback).trim()
  return LEGACY_JUSCITE_DEFAULT_MODELS.has(model.toLowerCase()) ? DEFAULT_JUSCITE_MODEL : model
}

function buildLegacySeed(parsed: LegacyAppSettingsShape, jusciteDefaults: JusciteRuntimeSettingsV1) {
  const isReasoningLegacy = parsed.agentProvider === 'reasonix'
  const legacyLocalHttp = { ...legacyLocalHttpRuntimeDefaults(), ...(parsed.agents?.codewhale ?? {}), ...(parsed.deepseek ?? {}) }
  const legacyReasoning = { ...legacyReasoningRuntimeDefaults(), ...(parsed.agents?.reasonix ?? {}) }
  const legacySource = isReasoningLegacy ? legacyReasoning : legacyLocalHttp
  const port = legacyLocalHttp.port === LEGACY_LOCAL_HTTP_DEFAULT_PORT ? DEFAULT_JUSCITE_PORT : legacyLocalHttp.port
  return {
    binaryPath: jusciteDefaults.binaryPath,
    port: isReasoningLegacy ? jusciteDefaults.port : port,
    autoStart: isReasoningLegacy ? legacyReasoning.autoStart : legacyLocalHttp.autoStart,
    apiKey: legacySource.apiKey,
    baseUrl: legacySource.baseUrl,
    providerId: '',
    runtimeToken: isReasoningLegacy ? jusciteDefaults.runtimeToken : legacyLocalHttp.runtimeToken,
    model: isReasoningLegacy ? legacyReasoning.model : jusciteDefaults.model,
    approvalPolicy: isReasoningLegacy ? jusciteDefaults.approvalPolicy : legacyLocalHttp.approvalPolicy,
    sandboxMode: isReasoningLegacy ? jusciteDefaults.sandboxMode : legacyLocalHttp.sandboxMode
  }
}

function buildMigratedJuscite(
  jusciteDefaults: JusciteRuntimeSettingsV1,
  legacySeed: ReturnType<typeof buildLegacySeed>,
  explicit: Partial<JusciteRuntimeSettingsV1>,
  hasProviderSettings: boolean
): JusciteRuntimeSettingsV1 {
  const tokenEconomyFallback = explicit.tokenEconomyMode ?? jusciteDefaults.tokenEconomyMode
  const restrict = explicit.restrictFileAccessToWorkspace === true
  return {
    ...jusciteDefaults, ...legacySeed, ...explicit,
    apiKey: hasProviderSettings ? explicit.apiKey ?? '' : '',
    baseUrl: hasProviderSettings ? explicit.baseUrl ?? '' : '',
    runtimeToken: nonEmptyStringOrFallback(explicit.runtimeToken, legacySeed.runtimeToken),
    dataDir: upgradeLegacyJusciteDefaultDataDir(explicit.dataDir),
    model: upgradeLegacyJusciteDefaultModel(explicit.model, legacySeed.model),
    tokenEconomyMode: typeof explicit.tokenEconomy?.enabled === 'boolean' ? explicit.tokenEconomy.enabled : tokenEconomyFallback,
    tokenEconomy: normalizeJusciteTokenEconomySettings(explicit.tokenEconomy, tokenEconomyFallback),
    mcpSearch: normalizeJusciteMcpSearchSettings(explicit.mcpSearch),
    storage: normalizeJusciteStorageSettings(explicit.storage),
    contextCompaction: normalizeJusciteContextCompactionSettings(explicit.contextCompaction),
    runtimeTuning: normalizeJusciteRuntimeTuningSettings(explicit.runtimeTuning),
    restrictFileAccessToWorkspace: restrict,
    sandboxMode: effectiveSandboxModeForFileAccess(restrict)
  }
}

export function migrateLegacyAppSettings(parsed: LegacyAppSettingsShape): Partial<AppSettingsV1> {
  const hasProviderSettings = typeof parsed.provider === 'object' && parsed.provider !== null
  const jusciteDefaults = defaultJusciteRuntimeSettings()
  const explicitJuscite: Partial<JusciteRuntimeSettingsV1> = parsed.agents?.juscite ?? {}
  const legacySeed = buildLegacySeed(parsed, jusciteDefaults)
  const provider = normalizeModelProviderSettings({
    apiKey: hasProviderSettings ? parsed.provider?.apiKey : nonEmptyStringOrFallback(explicitJuscite.apiKey, legacySeed.apiKey),
    baseUrl: hasProviderSettings ? parsed.provider?.baseUrl : nonEmptyStringOrFallback(explicitJuscite.baseUrl, legacySeed.baseUrl),
    providers: hasProviderSettings ? parsed.provider?.providers : undefined
  })
  const juscite = buildMigratedJuscite(jusciteDefaults, legacySeed, explicitJuscite, hasProviderSettings)
  const { deepseek: _d, agents: _a, agentProvider: _p, ...rest } = parsed
  void _d; void _a; void _p
  return { ...rest, provider, agents: { juscite } }
}
