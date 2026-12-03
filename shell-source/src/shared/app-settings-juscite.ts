import {
  DEFAULT_APPROVAL_POLICY,
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_JUSCITE_DATA_DIR,
  DEFAULT_JUSCITE_MODEL,
  DEFAULT_JUSCITE_PORT,
  DEFAULT_SANDBOX_MODE,
  type AppSettingsV1,
  type JusciteContextCompactionSettingsV1,
  type JusciteHistoryHygieneSettingsV1,
  type JusciteMcpSearchSettingsV1,
  type JusciteRuntimeTuningSettingsV1,
  type JusciteRuntimeSettingsPatchV1,
  type JusciteRuntimeSettingsV1,
  type JusciteSettingsEnvelopePatchV1,
  type JusciteSettingsEnvelopeV1,
  type JusciteStorageSettingsV1,
  type JusciteTokenEconomySettingsV1,
  type ModelProviderSettingsV1,
  type ApprovalPolicy,
  type SandboxMode
} from './app-settings-types'
import {
  normalizeModelProviderSettings,
  resolveJusciteRuntimeSettings
} from './app-settings-provider'

const LEGACY_COREAGENT_DATA_DIR = '~/.deepseekgui/coreagent'
const LEGACY_JUSCITE_DEFAULT_MODELS = new Set(['deepseek-chat', 'deepseek-v4-flash'])
const LEGACY_LOCAL_HTTP_DEFAULT_PORT = 7878

type LegacyLocalHttpRuntimeSettingsV1 = {
  binaryPath: string
  port: number
  autoStart: boolean
  apiKey: string
  baseUrl: string
  runtimeToken: string
  extraCorsOrigins: string[]
  approvalPolicy: ApprovalPolicy
  sandboxMode: SandboxMode
}

type LegacyReasoningEffort = 'low' | 'medium' | 'high' | 'max'
type LegacyReasoningEditMode = 'review' | 'auto' | 'yolo' | 'plan'

type LegacyReasoningRuntimeSettingsV1 = {
  binaryPath: string
  autoStart: boolean
  apiKey: string
  baseUrl: string
  model: string
  reasoningEffort: LegacyReasoningEffort
  editMode: LegacyReasoningEditMode
}

/**
 * Juscite runtime settings. Mirrors the `juscite serve` CLI
 * options. It is the only active agent settings object the GUI
 * stores after legacy settings have been migrated.
 */
function legacyLocalHttpRuntimeDefaults(port = 7878): LegacyLocalHttpRuntimeSettingsV1 {
  return {
    binaryPath: '',
    port,
    autoStart: true,
    apiKey: '',
    baseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    runtimeToken: '',
    extraCorsOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    sandboxMode: DEFAULT_SANDBOX_MODE
  }
}

function legacyReasoningRuntimeDefaults(): LegacyReasoningRuntimeSettingsV1 {
  return {
    binaryPath: '',
    autoStart: true,
    apiKey: '',
    baseUrl: DEFAULT_DEEPSEEK_BASE_URL,
    model: 'deepseek-chat',
    reasoningEffort: 'medium',
    editMode: 'auto'
  }
}

export function defaultJusciteRuntimeSettings(
  port = DEFAULT_JUSCITE_PORT
): JusciteRuntimeSettingsV1 {
  return {
    binaryPath: '',
    port,
    autoStart: true,
    codexBinaryPath: '',
    apiKey: '',
    baseUrl: '',
    providerId: '',
    runtimeToken: '',
    dataDir: DEFAULT_JUSCITE_DATA_DIR,
    model: DEFAULT_JUSCITE_MODEL,
    approvalPolicy: DEFAULT_APPROVAL_POLICY,
    sandboxMode: DEFAULT_SANDBOX_MODE,
    restrictFileAccessToWorkspace: false,
    tokenEconomyMode: false,
    tokenEconomy: defaultJusciteTokenEconomySettings(),
    insecure: false,
    endpointFormat: '',
    mcpSearch: defaultJusciteMcpSearchSettings(),
    storage: defaultJusciteStorageSettings(),
    contextCompaction: defaultJusciteContextCompactionSettings(),
    runtimeTuning: defaultJusciteRuntimeTuningSettings()
  }
}

function effectiveSandboxModeForFileAccess(restrictFileAccessToWorkspace: boolean): SandboxMode {
  return restrictFileAccessToWorkspace ? 'workspace-write' : DEFAULT_SANDBOX_MODE
}

export function defaultJusciteMcpSearchSettings(): JusciteMcpSearchSettingsV1 {
  return {
    enabled: true,
    mode: 'auto',
    autoThresholdToolCount: 24,
    topKDefault: 5,
    topKMax: 10,
    minScore: 0.15
  }
}

export function defaultJusciteTokenEconomySettings(): JusciteTokenEconomySettingsV1 {
  return {
    enabled: false,
    compressToolDescriptions: true,
    compressToolResults: true,
    conciseResponses: true,
    historyHygiene: defaultJusciteHistoryHygieneSettings()
  }
}

export function defaultJusciteHistoryHygieneSettings(): JusciteHistoryHygieneSettingsV1 {
  return {
    maxToolResultLines: 320,
    maxToolResultBytes: 32 * 1024,
    maxToolResultTokens: 8_000,
    maxToolArgumentStringBytes: 8 * 1024,
    maxToolArgumentStringTokens: 2_000,
    maxArrayItems: 80
  }
}

export function defaultJusciteStorageSettings(): JusciteStorageSettingsV1 {
  return {
    backend: 'hybrid',
    sqlitePath: ''
  }
}

export function defaultJusciteContextCompactionSettings(): JusciteContextCompactionSettingsV1 {
  return {
    defaultSoftThreshold: 16_000,
    defaultHardThreshold: 24_000,
    summaryMode: 'heuristic',
    summaryTimeoutMs: 15_000,
    summaryMaxTokens: 8_000,
    summaryInputMaxBytes: 512 * 1024
  }
}

export function defaultJusciteRuntimeTuningSettings(): JusciteRuntimeTuningSettingsV1 {
  return {
    toolStorm: {
      enabled: true,
      windowSize: 8,
      threshold: 3
    },
    toolArgumentRepair: {
      maxStringBytes: 512 * 1024
    }
  }
}

export function getJusciteRuntimeSettings(
  settings: AppSettingsV1
): JusciteRuntimeSettingsV1 {
  const raw = (settings as { agents?: { juscite?: Partial<JusciteRuntimeSettingsV1> } }).agents?.juscite
  return mergeJusciteRuntimeSettings(defaultJusciteRuntimeSettings(), raw)
}

export function jusciteSettingsEnvelope(
  juscite: JusciteRuntimeSettingsV1
): JusciteSettingsEnvelopeV1 {
  return { juscite }
}

export function jusciteSettingsPatch(
  juscite: JusciteRuntimeSettingsPatchV1 | undefined
): JusciteSettingsEnvelopePatchV1 {
  return juscite ? { juscite } : {}
}

export function mergeJusciteRuntimeSettings(
  current: JusciteRuntimeSettingsV1,
  patch: JusciteRuntimeSettingsPatchV1 | undefined
): JusciteRuntimeSettingsV1 {
  const currentMcpSearch = normalizeJusciteMcpSearchSettings(current.mcpSearch)
  const nextMcpSearch = normalizeJusciteMcpSearchSettings({
    ...currentMcpSearch,
    ...(patch?.mcpSearch ?? {})
  })
  const currentTokenEconomy = normalizeJusciteTokenEconomySettings(
    current.tokenEconomy,
    current.tokenEconomyMode
  )
  const patchedTokenEconomy = normalizeJusciteTokenEconomySettings({
    ...currentTokenEconomy,
    ...(patch?.tokenEconomy ?? {}),
    historyHygiene: {
      ...currentTokenEconomy.historyHygiene,
      ...(patch?.tokenEconomy?.historyHygiene ?? {})
    }
  }, currentTokenEconomy.enabled)
  const tokenEconomyEnabled = typeof patch?.tokenEconomy?.enabled === 'boolean'
    ? patch.tokenEconomy.enabled
    : typeof patch?.tokenEconomyMode === 'boolean'
      ? patch.tokenEconomyMode
      : patchedTokenEconomy.enabled
  const nextTokenEconomy = {
    ...patchedTokenEconomy,
    enabled: tokenEconomyEnabled
  }
  const currentStorage = normalizeJusciteStorageSettings(current.storage)
  const nextStorage = normalizeJusciteStorageSettings({
    ...currentStorage,
    ...(patch?.storage ?? {})
  })
  const currentContextCompaction = normalizeJusciteContextCompactionSettings(current.contextCompaction)
  const nextContextCompaction = normalizeJusciteContextCompactionSettings({
    ...currentContextCompaction,
    ...(patch?.contextCompaction ?? {})
  })
  const currentRuntimeTuning = normalizeJusciteRuntimeTuningSettings(current.runtimeTuning)
  const nextRuntimeTuning = normalizeJusciteRuntimeTuningSettings({
    ...currentRuntimeTuning,
    ...(patch?.runtimeTuning
      ? {
          toolStorm: {
            ...currentRuntimeTuning.toolStorm,
            ...(patch.runtimeTuning.toolStorm ?? {})
          },
          toolArgumentRepair: {
            ...currentRuntimeTuning.toolArgumentRepair,
            ...(patch.runtimeTuning.toolArgumentRepair ?? {})
          }
        }
      : {})
  })
  const restrictFileAccessToWorkspace = typeof patch?.restrictFileAccessToWorkspace === 'boolean'
    ? patch.restrictFileAccessToWorkspace
    : current.restrictFileAccessToWorkspace === true
  // A04 登录面砍除（2026-11-24 #100）：authMode 键不再产出，旧值（含 chatgpt）
  // 一律不透传（载荷层 main/settings.ts 同步丢弃，双保险）。
  const { authMode: _retiredCurrentAuthMode, ...currentWithoutAuthMode } =
    current as typeof current & { authMode?: unknown }
  const { authMode: _retiredPatchAuthMode, ...patchWithoutAuthMode } =
    (patch ?? {}) as typeof patch & { authMode?: unknown }
  return {
    ...currentWithoutAuthMode,
    ...patchWithoutAuthMode,
    codexBinaryPath: typeof patch?.codexBinaryPath === 'string'
      ? patch.codexBinaryPath.trim()
      : current.codexBinaryPath ?? '',
    restrictFileAccessToWorkspace,
    sandboxMode: effectiveSandboxModeForFileAccess(restrictFileAccessToWorkspace),
    tokenEconomyMode: nextTokenEconomy.enabled,
    tokenEconomy: nextTokenEconomy,
    mcpSearch: nextMcpSearch,
    storage: nextStorage,
    contextCompaction: nextContextCompaction,
    runtimeTuning: nextRuntimeTuning
  }
}

function normalizeJusciteTokenEconomySettings(
  input: Partial<JusciteTokenEconomySettingsV1> | undefined,
  enabledFallback = false
): JusciteTokenEconomySettingsV1 {
  return {
    enabled: typeof input?.enabled === 'boolean' ? input.enabled : enabledFallback,
    compressToolDescriptions: input?.compressToolDescriptions !== false,
    compressToolResults: input?.compressToolResults !== false,
    conciseResponses: input?.conciseResponses !== false,
    historyHygiene: normalizeJusciteHistoryHygieneSettings(input?.historyHygiene)
  }
}

function normalizeJusciteHistoryHygieneSettings(
  input: Partial<JusciteHistoryHygieneSettingsV1> | undefined
): JusciteHistoryHygieneSettingsV1 {
  const defaults = defaultJusciteHistoryHygieneSettings()
  return {
    maxToolResultLines: boundedPositiveInt(input?.maxToolResultLines, defaults.maxToolResultLines, 100_000),
    maxToolResultBytes: boundedPositiveInt(input?.maxToolResultBytes, defaults.maxToolResultBytes, 8 * 1024 * 1024),
    maxToolResultTokens: boundedPositiveInt(input?.maxToolResultTokens, defaults.maxToolResultTokens, 256_000),
    maxToolArgumentStringBytes: boundedPositiveInt(
      input?.maxToolArgumentStringBytes,
      defaults.maxToolArgumentStringBytes,
      8 * 1024 * 1024
    ),
    maxToolArgumentStringTokens: boundedPositiveInt(
      input?.maxToolArgumentStringTokens,
      defaults.maxToolArgumentStringTokens,
      64_000
    ),
    maxArrayItems: boundedPositiveInt(input?.maxArrayItems, defaults.maxArrayItems, 10_000)
  }
}

function normalizeJusciteMcpSearchSettings(
  input: Partial<JusciteMcpSearchSettingsV1> | undefined
): JusciteMcpSearchSettingsV1 {
  const defaults = defaultJusciteMcpSearchSettings()
  const topKMax = positiveInt(input?.topKMax, defaults.topKMax)
  const topKDefault = Math.min(positiveInt(input?.topKDefault, defaults.topKDefault), topKMax)
  return {
    enabled: input?.enabled === true,
    mode: input?.mode === 'direct' || input?.mode === 'search' || input?.mode === 'auto'
      ? input.mode
      : defaults.mode,
    autoThresholdToolCount: positiveInt(input?.autoThresholdToolCount, defaults.autoThresholdToolCount),
    topKDefault,
    topKMax,
    minScore: nonNegativeNumber(input?.minScore, defaults.minScore)
  }
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback
}

function nonNegativeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback
}

function boundedPositiveInt(value: unknown, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback
  return Math.min(Math.floor(value), max)
}

function normalizeJusciteStorageSettings(
  input: Partial<JusciteStorageSettingsV1> | undefined
): JusciteStorageSettingsV1 {
  const defaults = defaultJusciteStorageSettings()
  return {
    backend: input?.backend === 'file' || input?.backend === 'hybrid'
      ? input.backend
      : defaults.backend,
    sqlitePath: typeof input?.sqlitePath === 'string' ? input.sqlitePath.trim() : defaults.sqlitePath
  }
}

function normalizeJusciteContextCompactionSettings(
  input: Partial<JusciteContextCompactionSettingsV1> | undefined
): JusciteContextCompactionSettingsV1 {
  const defaults = defaultJusciteContextCompactionSettings()
  const defaultSoftThreshold = boundedPositiveInt(input?.defaultSoftThreshold, defaults.defaultSoftThreshold)
  const requestedHardThreshold = boundedPositiveInt(input?.defaultHardThreshold, defaults.defaultHardThreshold)
  const legacySummaryBudget = input?.summaryMaxTokens === 1_200
    ? defaults.summaryMaxTokens
    : input?.summaryMaxTokens
  const legacySummaryInputBudget = input?.summaryInputMaxBytes === 96 * 1024
    ? defaults.summaryInputMaxBytes
    : input?.summaryInputMaxBytes
  return {
    defaultSoftThreshold,
    defaultHardThreshold: Math.max(defaultSoftThreshold, requestedHardThreshold),
    summaryMode: input?.summaryMode === 'model' || input?.summaryMode === 'heuristic'
      ? input.summaryMode
      : defaults.summaryMode,
    summaryTimeoutMs: boundedPositiveInt(input?.summaryTimeoutMs, defaults.summaryTimeoutMs, 120_000),
    summaryMaxTokens: boundedPositiveInt(legacySummaryBudget, defaults.summaryMaxTokens, 16_000),
    summaryInputMaxBytes: boundedPositiveInt(legacySummaryInputBudget, defaults.summaryInputMaxBytes, 8 * 1024 * 1024)
  }
}

function normalizeJusciteRuntimeTuningSettings(
  input: Partial<JusciteRuntimeTuningSettingsV1> | undefined
): JusciteRuntimeTuningSettingsV1 {
  const defaults = defaultJusciteRuntimeTuningSettings()
  return {
    toolStorm: {
      enabled: input?.toolStorm?.enabled !== false,
      windowSize: boundedPositiveInt(input?.toolStorm?.windowSize, defaults.toolStorm.windowSize, 128),
      threshold: Math.max(2, boundedPositiveInt(input?.toolStorm?.threshold, defaults.toolStorm.threshold, 128))
    },
    toolArgumentRepair: {
      maxStringBytes: boundedPositiveInt(
        input?.toolArgumentRepair?.maxStringBytes,
        defaults.toolArgumentRepair.maxStringBytes,
        16 * 1024 * 1024
      )
    }
  }
}

export function withJusciteRuntimeSettings(
  settings: AppSettingsV1,
  juscite: JusciteRuntimeSettingsV1
): AppSettingsV1 {
  return {
    ...settings,
    agents: jusciteSettingsEnvelope(juscite)
  }
}

export function applyJusciteRuntimePatch(
  settings: AppSettingsV1,
  patch: JusciteRuntimeSettingsPatchV1 | undefined
): AppSettingsV1 {
  return withJusciteRuntimeSettings(
    settings,
    mergeJusciteRuntimeSettings(getJusciteRuntimeSettings(settings), patch)
  )
}

export function isJusciteRuntimeInsecure(runtime: Pick<JusciteRuntimeSettingsV1, 'insecure' | 'runtimeToken'>): boolean {
  return runtime.insecure || !runtime.runtimeToken.trim()
}

export function getActiveAgentApiKey(settings: AppSettingsV1): string {
  return resolveJusciteRuntimeSettings(settings).apiKey?.trim() ?? ''
}

export function isJusciteModelAuthConfigured(settings: AppSettingsV1): boolean {
  if (settings.credentialsRedacted) return settings.credentialStatus?.['agents.juscite.apiKey']?.configured === true
  const runtime = resolveJusciteRuntimeSettings(settings)
  const apiKey = runtime.apiKey?.trim() ?? ''
  // B0-R7 业主批 2026-11-19:首配判定加固——密文形态（`enc:` 前缀；落盘真源 =
  // shell src/main/settings.ts 的 ENC_PREFIX 与 persist()，文件里 apiKey 以
  // `enc:<base64(safeStorage blob)>` 落盘）不得误判为未配置：密文一律判已配置，
  // 防首配向导对已配 Key 的装机误弹。明文非空与密文非空均判已配置，空串才判未配置。
  if (apiKey.startsWith('enc:')) return true
  return Boolean(apiKey)
}

export function mergeAgentRuntimeSettings(
  defaults: JusciteSettingsEnvelopeV1,
  patch: JusciteSettingsEnvelopePatchV1 | undefined
): JusciteSettingsEnvelopeV1 {
  return jusciteSettingsEnvelope(
    mergeJusciteRuntimeSettings(defaults.juscite, patch?.juscite)
  )
}

type LegacyAgentsSettingsShape = {
  juscite?: Partial<JusciteRuntimeSettingsV1>
  codewhale?: Partial<LegacyLocalHttpRuntimeSettingsV1>
  reasonix?: Partial<LegacyReasoningRuntimeSettingsV1>
}

type LegacyAppSettingsShape = Partial<Omit<AppSettingsV1, 'agents' | 'provider'>> & {
  agents?: LegacyAgentsSettingsShape
  provider?: Partial<ModelProviderSettingsV1>
  deepseek?: Partial<LegacyLocalHttpRuntimeSettingsV1>
  /** Legacy single-provider discriminator. Read only inside migration. */
  agentProvider?: unknown
}

function nonEmptyStringOrFallback(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback
}

function upgradeLegacyJusciteDefaultDataDir(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_JUSCITE_DATA_DIR
  const trimmed = value.trim()
  const normalized = trimmed.replace(/\\/g, '/').toLowerCase()
  if (
    !trimmed ||
    normalized === LEGACY_COREAGENT_DATA_DIR ||
    normalized.endsWith('/.deepseekgui/coreagent')
  ) {
    return DEFAULT_JUSCITE_DATA_DIR
  }
  return trimmed
}

function upgradeLegacyJusciteDefaultModel(value: unknown, fallback: string): string {
  const model = nonEmptyStringOrFallback(value, fallback).trim()
  return LEGACY_JUSCITE_DEFAULT_MODELS.has(model.toLowerCase()) ? DEFAULT_JUSCITE_MODEL : model
}

function upgradeLegacyJusciteDefaultPort(value: unknown, fallback: number): number {
  return value === LEGACY_LOCAL_HTTP_DEFAULT_PORT ? DEFAULT_JUSCITE_PORT : fallback
}

export function migrateLegacyAppSettings(parsed: LegacyAppSettingsShape): Partial<AppSettingsV1> {
  const rawAgentProvider = parsed.agentProvider
  const isReasoningLegacy = rawAgentProvider === 'reasonix'
  const hasProviderSettings = typeof parsed.provider === 'object' && parsed.provider !== null
  const defaults = legacyLocalHttpRuntimeDefaults()
  const jusciteDefaults = defaultJusciteRuntimeSettings()
  const legacyDeepseek = parsed.deepseek ?? {}
  const legacyLocalHttp = {
    ...defaults,
    ...(parsed.agents?.codewhale ?? {}),
    ...legacyDeepseek
  }
  const legacyReasoning = {
    ...legacyReasoningRuntimeDefaults(),
    ...(parsed.agents?.reasonix ?? {})
  }
  const explicitJuscite: Partial<JusciteRuntimeSettingsV1> = parsed.agents?.juscite ?? {}
  const legacySource = isReasoningLegacy ? legacyReasoning : legacyLocalHttp
  const legacySeed = {
    binaryPath: jusciteDefaults.binaryPath,
    port: isReasoningLegacy
      ? jusciteDefaults.port
      : upgradeLegacyJusciteDefaultPort(legacyLocalHttp.port, legacyLocalHttp.port),
    autoStart: isReasoningLegacy ? legacyReasoning.autoStart : legacyLocalHttp.autoStart,
    apiKey: legacySource.apiKey,
    baseUrl: legacySource.baseUrl,
    providerId: '',
    runtimeToken: isReasoningLegacy ? jusciteDefaults.runtimeToken : legacyLocalHttp.runtimeToken,
    model: isReasoningLegacy ? legacyReasoning.model : jusciteDefaults.model,
    approvalPolicy: isReasoningLegacy ? jusciteDefaults.approvalPolicy : legacyLocalHttp.approvalPolicy,
    sandboxMode: isReasoningLegacy ? jusciteDefaults.sandboxMode : legacyLocalHttp.sandboxMode
  }
  const provider = normalizeModelProviderSettings({
    apiKey: hasProviderSettings
      ? parsed.provider?.apiKey
      : nonEmptyStringOrFallback(explicitJuscite.apiKey, legacySeed.apiKey),
    baseUrl: hasProviderSettings
      ? parsed.provider?.baseUrl
      : nonEmptyStringOrFallback(explicitJuscite.baseUrl, legacySeed.baseUrl),
    providers: hasProviderSettings ? parsed.provider?.providers : undefined
  })
  const juscite = {
    ...jusciteDefaults,
    ...legacySeed,
    ...explicitJuscite,
    apiKey: hasProviderSettings ? explicitJuscite.apiKey ?? '' : '',
    baseUrl: hasProviderSettings ? explicitJuscite.baseUrl ?? '' : '',
    runtimeToken: nonEmptyStringOrFallback(explicitJuscite.runtimeToken, legacySeed.runtimeToken),
    dataDir: upgradeLegacyJusciteDefaultDataDir(explicitJuscite.dataDir),
    model: upgradeLegacyJusciteDefaultModel(explicitJuscite.model, legacySeed.model),
    tokenEconomyMode: typeof explicitJuscite.tokenEconomy?.enabled === 'boolean'
      ? explicitJuscite.tokenEconomy.enabled
      : explicitJuscite.tokenEconomyMode ?? jusciteDefaults.tokenEconomyMode,
    tokenEconomy: normalizeJusciteTokenEconomySettings(
      explicitJuscite.tokenEconomy,
      explicitJuscite.tokenEconomyMode ?? jusciteDefaults.tokenEconomyMode
    ),
    mcpSearch: normalizeJusciteMcpSearchSettings(explicitJuscite.mcpSearch),
    storage: normalizeJusciteStorageSettings(explicitJuscite.storage),
    contextCompaction: normalizeJusciteContextCompactionSettings(explicitJuscite.contextCompaction),
    runtimeTuning: normalizeJusciteRuntimeTuningSettings(explicitJuscite.runtimeTuning),
    restrictFileAccessToWorkspace: explicitJuscite.restrictFileAccessToWorkspace === true,
    sandboxMode: effectiveSandboxModeForFileAccess(explicitJuscite.restrictFileAccessToWorkspace === true)
  }
  // Strip the legacy `agentProvider` discriminator and the legacy
  // per-provider settings from the surfaced migration result. The
  // runtime now has a single agent (Juscite) and we no longer
  // round-trip the legacy value into the new settings shape.
  const { deepseek: _legacyDeepseek, agents: _agents, agentProvider: _agentProvider, ...rest } = parsed
  void _legacyDeepseek
  void _agents
  void _agentProvider
  return {
    ...rest,
    provider,
    agents: {
      juscite
    }
  }
}
