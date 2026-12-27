import {
  DEFAULT_APPROVAL_POLICY, DEFAULT_JUSCITE_DATA_DIR, DEFAULT_JUSCITE_MODEL,
  DEFAULT_JUSCITE_PORT, DEFAULT_SANDBOX_MODE,
  type AppSettingsV1, type JusciteContextCompactionSettingsV1, type JusciteHistoryHygieneSettingsV1,
  type JusciteMcpSearchSettingsV1, type JusciteRuntimeSettingsPatchV1, type JusciteRuntimeSettingsV1,
  type JusciteRuntimeTuningSettingsV1, type JusciteSettingsEnvelopePatchV1, type JusciteSettingsEnvelopeV1,
  type JusciteStorageSettingsV1, type JusciteTokenEconomySettingsV1, type SandboxMode
} from './app-settings-types'
import { resolveJusciteRuntimeSettings } from './app-settings-provider'

export { migrateLegacyAppSettings } from './app-settings-juscite-migration'

export function defaultJusciteRuntimeSettings(port = DEFAULT_JUSCITE_PORT): JusciteRuntimeSettingsV1 {
  return {
    binaryPath: '', port, autoStart: true, codexBinaryPath: '', apiKey: '', baseUrl: '',
    providerId: '', runtimeToken: '', dataDir: DEFAULT_JUSCITE_DATA_DIR, model: DEFAULT_JUSCITE_MODEL,
    approvalPolicy: DEFAULT_APPROVAL_POLICY, sandboxMode: DEFAULT_SANDBOX_MODE,
    restrictFileAccessToWorkspace: false, tokenEconomyMode: false,
    tokenEconomy: defaultJusciteTokenEconomySettings(), insecure: false, endpointFormat: '',
    mcpSearch: defaultJusciteMcpSearchSettings(), storage: defaultJusciteStorageSettings(),
    contextCompaction: defaultJusciteContextCompactionSettings(), runtimeTuning: defaultJusciteRuntimeTuningSettings()
  }
}

export function effectiveSandboxModeForFileAccess(restrictFileAccessToWorkspace: boolean): SandboxMode {
  return restrictFileAccessToWorkspace ? 'workspace-write' : DEFAULT_SANDBOX_MODE
}

export function defaultJusciteMcpSearchSettings(): JusciteMcpSearchSettingsV1 {
  return { enabled: true, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15 }
}

export function defaultJusciteTokenEconomySettings(): JusciteTokenEconomySettingsV1 {
  return {
    enabled: false, compressToolDescriptions: true, compressToolResults: true,
    conciseResponses: true, historyHygiene: defaultJusciteHistoryHygieneSettings()
  }
}

export function defaultJusciteHistoryHygieneSettings(): JusciteHistoryHygieneSettingsV1 {
  return {
    maxToolResultLines: 320, maxToolResultBytes: 32 * 1024, maxToolResultTokens: 8_000,
    maxToolArgumentStringBytes: 8 * 1024, maxToolArgumentStringTokens: 2_000, maxArrayItems: 80
  }
}

export function defaultJusciteStorageSettings(): JusciteStorageSettingsV1 {
  return { backend: 'hybrid', sqlitePath: '' }
}

export function defaultJusciteContextCompactionSettings(): JusciteContextCompactionSettingsV1 {
  return {
    defaultSoftThreshold: 16_000, defaultHardThreshold: 24_000, summaryMode: 'heuristic',
    summaryTimeoutMs: 15_000, summaryMaxTokens: 8_000, summaryInputMaxBytes: 512 * 1024
  }
}

export function defaultJusciteRuntimeTuningSettings(): JusciteRuntimeTuningSettingsV1 {
  return { toolStorm: { enabled: true, windowSize: 8, threshold: 3 }, toolArgumentRepair: { maxStringBytes: 512 * 1024 } }
}

export function getJusciteRuntimeSettings(settings: AppSettingsV1): JusciteRuntimeSettingsV1 {
  const raw = (settings as { agents?: { juscite?: Partial<JusciteRuntimeSettingsV1> } }).agents?.juscite
  return mergeJusciteRuntimeSettings(defaultJusciteRuntimeSettings(), raw)
}

export function jusciteSettingsEnvelope(juscite: JusciteRuntimeSettingsV1): JusciteSettingsEnvelopeV1 {
  return { juscite }
}

export function jusciteSettingsPatch(juscite: JusciteRuntimeSettingsPatchV1 | undefined): JusciteSettingsEnvelopePatchV1 {
  return juscite ? { juscite } : {}
}

function mergeTokenEconomy(
  current: JusciteRuntimeSettingsV1,
  patch: JusciteRuntimeSettingsPatchV1 | undefined
): JusciteTokenEconomySettingsV1 {
  const cur = normalizeJusciteTokenEconomySettings(current.tokenEconomy, current.tokenEconomyMode)
  const patched = normalizeJusciteTokenEconomySettings({
    ...cur, ...(patch?.tokenEconomy ?? {}),
    historyHygiene: { ...cur.historyHygiene, ...(patch?.tokenEconomy?.historyHygiene ?? {}) }
  }, cur.enabled)
  const enabled = typeof patch?.tokenEconomy?.enabled === 'boolean'
    ? patch.tokenEconomy.enabled
    : typeof patch?.tokenEconomyMode === 'boolean' ? patch.tokenEconomyMode : patched.enabled
  return { ...patched, enabled }
}

function mergeRuntimeTuning(
  current: JusciteRuntimeTuningSettingsV1 | undefined,
  patch: JusciteRuntimeSettingsPatchV1['runtimeTuning']
): JusciteRuntimeTuningSettingsV1 {
  const cur = normalizeJusciteRuntimeTuningSettings(current)
  if (!patch) return cur
  return normalizeJusciteRuntimeTuningSettings({
    ...cur,
    toolStorm: { ...cur.toolStorm, ...(patch.toolStorm ?? {}) },
    toolArgumentRepair: { ...cur.toolArgumentRepair, ...(patch.toolArgumentRepair ?? {}) }
  })
}

export function mergeJusciteRuntimeSettings(
  current: JusciteRuntimeSettingsV1,
  patch: JusciteRuntimeSettingsPatchV1 | undefined
): JusciteRuntimeSettingsV1 {
  const nextTokenEconomy = mergeTokenEconomy(current, patch)
  const nextMcpSearch = normalizeJusciteMcpSearchSettings({ ...normalizeJusciteMcpSearchSettings(current.mcpSearch), ...(patch?.mcpSearch ?? {}) })
  const nextStorage = normalizeJusciteStorageSettings({ ...normalizeJusciteStorageSettings(current.storage), ...(patch?.storage ?? {}) })
  const nextContextCompaction = normalizeJusciteContextCompactionSettings({
    ...normalizeJusciteContextCompactionSettings(current.contextCompaction),
    ...(patch?.contextCompaction ?? {})
  })
  const nextRuntimeTuning = mergeRuntimeTuning(current.runtimeTuning, patch?.runtimeTuning)
  const restrictFileAccessToWorkspace = typeof patch?.restrictFileAccessToWorkspace === 'boolean'
    ? patch.restrictFileAccessToWorkspace : current.restrictFileAccessToWorkspace === true
  const { authMode: _cAuth, ...currentWithoutAuthMode } = current as typeof current & { authMode?: unknown }
  const { authMode: _pAuth, ...patchWithoutAuthMode } = (patch ?? {}) as typeof patch & { authMode?: unknown }
  void _cAuth; void _pAuth
  return {
    ...currentWithoutAuthMode, ...patchWithoutAuthMode,
    codexBinaryPath: typeof patch?.codexBinaryPath === 'string' ? patch.codexBinaryPath.trim() : current.codexBinaryPath ?? '',
    restrictFileAccessToWorkspace,
    sandboxMode: effectiveSandboxModeForFileAccess(restrictFileAccessToWorkspace),
    tokenEconomyMode: nextTokenEconomy.enabled, tokenEconomy: nextTokenEconomy,
    mcpSearch: nextMcpSearch, storage: nextStorage,
    contextCompaction: nextContextCompaction, runtimeTuning: nextRuntimeTuning
  }
}

export function normalizeJusciteTokenEconomySettings(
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
  const d = defaultJusciteHistoryHygieneSettings()
  return {
    maxToolResultLines: boundedPositiveInt(input?.maxToolResultLines, d.maxToolResultLines, 100_000),
    maxToolResultBytes: boundedPositiveInt(input?.maxToolResultBytes, d.maxToolResultBytes, 8 * 1024 * 1024),
    maxToolResultTokens: boundedPositiveInt(input?.maxToolResultTokens, d.maxToolResultTokens, 256_000),
    maxToolArgumentStringBytes: boundedPositiveInt(input?.maxToolArgumentStringBytes, d.maxToolArgumentStringBytes, 8 * 1024 * 1024),
    maxToolArgumentStringTokens: boundedPositiveInt(input?.maxToolArgumentStringTokens, d.maxToolArgumentStringTokens, 64_000),
    maxArrayItems: boundedPositiveInt(input?.maxArrayItems, d.maxArrayItems, 10_000)
  }
}

export function normalizeJusciteMcpSearchSettings(input: Partial<JusciteMcpSearchSettingsV1> | undefined): JusciteMcpSearchSettingsV1 {
  const defaults = defaultJusciteMcpSearchSettings()
  const topKMax = positiveInt(input?.topKMax, defaults.topKMax)
  return {
    enabled: input?.enabled === true,
    mode: input?.mode === 'direct' || input?.mode === 'search' || input?.mode === 'auto' ? input.mode : defaults.mode,
    autoThresholdToolCount: positiveInt(input?.autoThresholdToolCount, defaults.autoThresholdToolCount),
    topKDefault: Math.min(positiveInt(input?.topKDefault, defaults.topKDefault), topKMax),
    topKMax,
    minScore: nonNegativeNumber(input?.minScore, defaults.minScore)
  }
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}
function nonNegativeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}
function boundedPositiveInt(value: unknown, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback
  return Math.min(Math.floor(value), max)
}

export function normalizeJusciteStorageSettings(input: Partial<JusciteStorageSettingsV1> | undefined): JusciteStorageSettingsV1 {
  const defaults = defaultJusciteStorageSettings()
  return {
    backend: input?.backend === 'file' || input?.backend === 'hybrid' ? input.backend : defaults.backend,
    sqlitePath: typeof input?.sqlitePath === 'string' ? input.sqlitePath.trim() : defaults.sqlitePath
  }
}

export function normalizeJusciteContextCompactionSettings(
  input: Partial<JusciteContextCompactionSettingsV1> | undefined
): JusciteContextCompactionSettingsV1 {
  const defaults = defaultJusciteContextCompactionSettings()
  const defaultSoftThreshold = boundedPositiveInt(input?.defaultSoftThreshold, defaults.defaultSoftThreshold)
  const requestedHardThreshold = boundedPositiveInt(input?.defaultHardThreshold, defaults.defaultHardThreshold)
  const legacySummaryBudget = input?.summaryMaxTokens === 1_200 ? defaults.summaryMaxTokens : input?.summaryMaxTokens
  const legacySummaryInputBudget = input?.summaryInputMaxBytes === 96 * 1024 ? defaults.summaryInputMaxBytes : input?.summaryInputMaxBytes
  return {
    defaultSoftThreshold,
    defaultHardThreshold: Math.max(defaultSoftThreshold, requestedHardThreshold),
    summaryMode: input?.summaryMode === 'model' || input?.summaryMode === 'heuristic' ? input.summaryMode : defaults.summaryMode,
    summaryTimeoutMs: boundedPositiveInt(input?.summaryTimeoutMs, defaults.summaryTimeoutMs, 120_000),
    summaryMaxTokens: boundedPositiveInt(legacySummaryBudget, defaults.summaryMaxTokens, 16_000),
    summaryInputMaxBytes: boundedPositiveInt(legacySummaryInputBudget, defaults.summaryInputMaxBytes, 8 * 1024 * 1024)
  }
}

export function normalizeJusciteRuntimeTuningSettings(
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
      maxStringBytes: boundedPositiveInt(input?.toolArgumentRepair?.maxStringBytes, defaults.toolArgumentRepair.maxStringBytes, 16 * 1024 * 1024)
    }
  }
}

export function withJusciteRuntimeSettings(settings: AppSettingsV1, juscite: JusciteRuntimeSettingsV1): AppSettingsV1 {
  return { ...settings, agents: jusciteSettingsEnvelope(juscite) }
}

export function applyJusciteRuntimePatch(settings: AppSettingsV1, patch: JusciteRuntimeSettingsPatchV1 | undefined): AppSettingsV1 {
  return withJusciteRuntimeSettings(settings, mergeJusciteRuntimeSettings(getJusciteRuntimeSettings(settings), patch))
}

export function isJusciteRuntimeInsecure(runtime: Pick<JusciteRuntimeSettingsV1, 'insecure' | 'runtimeToken'>): boolean {
  return runtime.insecure || !runtime.runtimeToken.trim()
}

export function getActiveAgentApiKey(settings: AppSettingsV1): string {
  return resolveJusciteRuntimeSettings(settings).apiKey?.trim() ?? ''
}

export function isJusciteModelAuthConfigured(settings: AppSettingsV1): boolean {
  if (settings.credentialsRedacted) return settings.credentialStatus?.['agents.juscite.apiKey']?.configured === true
  const apiKey = resolveJusciteRuntimeSettings(settings).apiKey?.trim() ?? ''
  return apiKey.startsWith('enc:') || Boolean(apiKey)
}

export function mergeAgentRuntimeSettings(
  defaults: JusciteSettingsEnvelopeV1,
  patch: JusciteSettingsEnvelopePatchV1 | undefined
): JusciteSettingsEnvelopeV1 {
  return jusciteSettingsEnvelope(mergeJusciteRuntimeSettings(defaults.juscite, patch?.juscite))
}
