import {
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_MODEL_PROVIDER_ID,
  type AppSettingsPatch,
  type AppSettingsV1,
  type JusciteRuntimeSettingsPatchV1,
  type JusciteRuntimeSettingsV1,
  type ModelProviderProfilePatchV1,
  type ModelProviderProfileV1,
  type ModelPricingV1,
  type ModelProviderSettingsPatchV1,
  type ModelProviderSettingsV1
} from './app-settings-types'
import { getJusciteRuntimeSettings, mergeJusciteRuntimeSettings } from './app-settings-juscite'
import { normalizeDeepseekBaseUrl } from './app-settings-normalizers'
import { DEFAULT_COMPOSER_MODEL_IDS } from './default-composer-models'
import {
  BUILTIN_MODEL_PROVIDER_PRESETS,
  getBuiltinModelProviderPreset,
  inferEndpointFormatFromBaseUrl,
  normalizeModelProviderId
} from './model-providers'

const DEFAULT_MODEL_PROVIDER_NAME = 'DeepSeek'

export function defaultModelProviderSettings(): ModelProviderSettingsV1 {
  const defaultPreset = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID)
  const defaultProvider = defaultModelProviderProfile(
    '',
    DEFAULT_DEEPSEEK_BASE_URL,
    DEFAULT_MODEL_PROVIDER_ID,
    defaultPreset?.name ?? DEFAULT_MODEL_PROVIDER_NAME,
    defaultPreset?.models,
    defaultPreset?.endpointFormat
  )
  return {
    apiKey: defaultProvider.apiKey,
    baseUrl: defaultProvider.baseUrl,
    providers: BUILTIN_MODEL_PROVIDER_PRESETS.map((preset) =>
      preset.id === DEFAULT_MODEL_PROVIDER_ID
        ? defaultProvider
        : defaultModelProviderProfile('', preset.baseUrl, preset.id, preset.name, preset.models, preset.endpointFormat)
    )
  }
}

export function normalizeModelProviderSettings(
  input: ModelProviderSettingsPatchV1 | undefined
): ModelProviderSettingsV1 {
  const defaults = defaultModelProviderSettings()
  const apiKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : defaults.apiKey
  const baseUrl =
    typeof input?.baseUrl === 'string' && input.baseUrl.trim()
      ? normalizeDeepseekBaseUrl(input.baseUrl)
      : defaults.baseUrl
  const rawProviders = Array.isArray(input?.providers) ? input.providers : []
  const providersById = new Map<string, ModelProviderProfileV1>()
  // #132 首启错配修复（2026-11-29，#165 S2）：旧顶层 `provider.apiKey/baseUrl`
  // 是厂商 profile 出现之前的遗留键。旧归一把这对键值无条件塞进默认
  // （deepseek）profile——旧顶层 GLM coding 默认地址因此污染 DeepSeek 行，
  // DeepSeek 显示 GLM coding 地址、保存后首次模型请求走错端点（原 #132 实测）。
  // 修正：厂商 profile 是端点和凭据的归属来源。顶层键值对按「端点所属厂商」
  // 归属——可明确识别 = baseUrl 与某个非 deepseek 内置预设端点精确匹配（旧配
  // 置里的 GLM coding 地址归 GLM 行，凭据随行）；不可识别（deepseek 自身地址
  // /自定义网关）维持既有默认归属 deepseek。只对可明确识别的历史错配做迁移。
  const legacyAttribution = legacyProviderAttribution(baseUrl)
  const attributionIsDefault = legacyAttribution === DEFAULT_MODEL_PROVIDER_ID
  const defaultProvider = attributionIsDefault
    ? defaultModelProviderProfile(apiKey, baseUrl)
    : defaultModelProviderProfile('', presetBaseUrlOf(DEFAULT_MODEL_PROVIDER_ID) ?? defaults.baseUrl)
  for (const preset of BUILTIN_MODEL_PROVIDER_PRESETS) {
    if (preset.id === legacyAttribution && !attributionIsDefault) {
      // 顶层遗留键值对归到端点所属厂商行（可明确识别的旧配置归属迁移）
      providersById.set(
        preset.id,
        defaultModelProviderProfile(apiKey, baseUrl, preset.id, preset.name, preset.models, preset.endpointFormat)
      )
      continue
    }
    providersById.set(
      preset.id,
      preset.id === DEFAULT_MODEL_PROVIDER_ID
        ? defaultProvider
        : defaultModelProviderProfile('', preset.baseUrl, preset.id, preset.name, preset.models, preset.endpointFormat)
    )
  }
  for (const rawProvider of rawProviders) {
    const provider = normalizeModelProviderProfile(rawProvider)
    if (!provider) continue
    providersById.set(provider.id, provider.id === DEFAULT_MODEL_PROVIDER_ID
      ? attributionIsDefault
        ? {
            ...defaultProvider,
            ...provider,
            apiKey,
            baseUrl
          }
        : provider
      : provider)
  }
  const providers = [...providersById.values()]
  return {
    apiKey,
    baseUrl,
    providers
  }
}

/**
 * #132：旧顶层 baseUrl 的厂商归属判定。精确匹配（normalize 后逐字比对）某个
 * 内置预设端点 → 归属该厂商；否则（deepseek 预设地址、自定义网关、无法识别）
 * 归属默认 deepseek = 既有行为。fuzzy matching 不做（误伤面：自定义网关地址
 * 常以厂商端点为前缀）。
 */
function legacyProviderAttribution(baseUrl: string): string {
  const normalized = normalizeDeepseekBaseUrl(baseUrl)
  if (normalized === 'https://api.minimax.chat/v1') return 'minimax'
  if (normalized === presetBaseUrlOf(DEFAULT_MODEL_PROVIDER_ID)) return DEFAULT_MODEL_PROVIDER_ID
  for (const preset of BUILTIN_MODEL_PROVIDER_PRESETS) {
    if (preset.id === DEFAULT_MODEL_PROVIDER_ID) continue
    if (preset.baseUrl && preset.baseUrl === normalized) return preset.id
  }
  return DEFAULT_MODEL_PROVIDER_ID
}

function presetBaseUrlOf(id: string): string | undefined {
  return BUILTIN_MODEL_PROVIDER_PRESETS.find((preset) => preset.id === id)?.baseUrl
}

export function mergeModelProviderSettings(
  current: ModelProviderSettingsV1,
  patch: ModelProviderSettingsPatchV1 | undefined
): ModelProviderSettingsV1 {
  return normalizeModelProviderSettings({
    ...current,
    ...(patch ?? {})
  })
}

export function getModelProviderSettings(settings: AppSettingsV1): ModelProviderSettingsV1 {
  return normalizeModelProviderSettings((settings as { provider?: ModelProviderSettingsPatchV1 }).provider)
}

export function modelProviderSettingsPatch(
  provider: ModelProviderSettingsPatchV1 | undefined
): ModelProviderSettingsPatchV1 {
  return provider ? { ...provider } : {}
}

export function resolveModelProviderApiKey(settings: AppSettingsV1): string {
  return getDefaultModelProviderProfile(settings).apiKey.trim()
}

export function resolveModelProviderBaseUrl(settings: AppSettingsV1): string {
  return normalizeDeepseekBaseUrl(getDefaultModelProviderProfile(settings).baseUrl)
}

export function getDefaultModelProviderProfile(settings: AppSettingsV1): ModelProviderProfileV1 {
  return getModelProviderProfile(settings, DEFAULT_MODEL_PROVIDER_ID)
}

/**
 * #132：生效厂商 profile 的归属来源（唯一判定点，两处模型 UI 与运行时凭据
 * 解析共用）。显式 `agents.juscite.providerId` 优先；缺省（空/未知）跟随旧
 * 顶层键值对的端点归属厂商——旧配置顶层 GLM coding 键值对归属 GLM 行，运行
 * 时选择跟随其端点/凭据归属厂商，不再错落默认 DeepSeek 行。
 */
export function resolveActiveModelProviderId(settings: AppSettingsV1): string {
  const runtime = getJusciteRuntimeSettings(settings)
  const explicit = normalizeProviderId(runtime.providerId || '')
  if (explicit) return explicit
  return legacyProviderAttribution(normalizeDeepseekBaseUrl(getModelProviderSettings(settings).baseUrl))
}

export function resolveActiveModelProviderProfile(settings: AppSettingsV1): ModelProviderProfileV1 {
  return getModelProviderProfile(settings, resolveActiveModelProviderId(settings))
}

export function getModelProviderProfile(
  settings: AppSettingsV1,
  providerId: string | undefined
): ModelProviderProfileV1 {
  const provider = getModelProviderSettings(settings)
  const id = normalizeProviderId(providerId || DEFAULT_MODEL_PROVIDER_ID)
  return provider.providers.find((profile) => profile.id === id) ?? { id, name: id, apiKey: '', baseUrl: '', models: [] }
}

export function listModelProviderModelIds(settings: AppSettingsV1): string[] {
  const ids = new Set<string>()
  for (const provider of getModelProviderSettings(settings).providers) {
    for (const model of provider.models) {
      const trimmed = model.trim()
      if (trimmed) ids.add(trimmed)
    }
  }
  return [...ids].sort((a, b) => a.localeCompare(b))
}

export function resolveJusciteRuntimeSettings(settings: AppSettingsV1): JusciteRuntimeSettingsV1 {
  const runtime = getJusciteRuntimeSettings(settings)
  // #132：生效 profile = 厂商归属来源（显式 providerId 优先；缺省跟随旧顶层
  // 键值对的端点归属厂商，GLM coding 旧配置不再错落 DeepSeek 行）。
  const provider = resolveActiveModelProviderProfile(settings)
  const runtimeApiKey = runtime.apiKey?.trim() ?? ''
  const runtimeBaseUrl = runtime.baseUrl?.trim() ?? ''
  const providerBaseUrl = provider.baseUrl.trim()
  const baseUrl =
    runtimeBaseUrl && runtimeBaseUrl !== DEFAULT_DEEPSEEK_BASE_URL
      ? normalizeDeepseekBaseUrl(runtimeBaseUrl)
      : providerBaseUrl ? normalizeDeepseekBaseUrl(providerBaseUrl) : ''
  const preset = getBuiltinModelProviderPreset(runtime.providerId || provider.id)
  const configuredEndpointFormat =
    runtime.endpointFormat?.trim() || provider.endpointFormat?.trim() || preset?.endpointFormat || 'chat_completions'
  const endpointFormat = shouldUseOpenAiResponses(provider.id, baseUrl, configuredEndpointFormat)
    ? 'responses'
    : configuredEndpointFormat

  return {
    ...runtime,
    apiKey: baseUrl ? runtimeApiKey || provider.apiKey.trim() : '',
    baseUrl,
    endpointFormat
  }
}

export type JusciteRuntimeCredentialPatch = {
  juscite: JusciteRuntimeSettingsPatchV1 & {
    apiKey?: string
    baseUrl?: string
  }
}

/**
 * Compute the Juscite runtime credential patch that should accompany a settings
 * patch. The runtime override inherits the active provider profile's credentials
 * unless the user explicitly edited the override in Settings > Agents.
 */
export function computeJusciteRuntimeCredentialPatch(
  prev: AppSettingsV1,
  partial: Pick<AppSettingsPatch, 'agents' | 'provider'>
): JusciteRuntimeCredentialPatch {
  const { agents: agentsPatch, provider: providerPatch } = partial
  const mergedProvider = mergeModelProviderSettings(prev.provider, providerPatch)
  const runtimeBeforePatch = getJusciteRuntimeSettings(prev)
  const patchedRuntime = agentsPatch?.juscite
    ? mergeJusciteRuntimeSettings(runtimeBeforePatch, agentsPatch.juscite)
    : runtimeBeforePatch
  // #132：生效 profile = 同一归属来源（显式 providerId 优先；缺省跟随端点
  // 归属厂商）——补丁继承链与解析链共用同一判定。
  const activeProviderProfile = resolveActiveModelProviderProfile({
    ...prev,
    provider: mergedProvider,
    agents: { ...prev.agents, juscite: patchedRuntime }
  })

  const juscitePatch = agentsPatch?.juscite
  const agentKeyValue = juscitePatch && 'apiKey' in juscitePatch ? juscitePatch.apiKey : undefined
  const agentBaseUrlValue = juscitePatch && 'baseUrl' in juscitePatch ? juscitePatch.baseUrl : undefined
  const agentEndpointFormatValue = juscitePatch && 'endpointFormat' in juscitePatch
    ? juscitePatch.endpointFormat
    : undefined

  // The renderer often sends the full settings object as a patch, so a present
  // agents.juscite.apiKey does not by itself mean the user edited it. Treat the
  // field as user-edited only when its value differs from what is already stored.
  const userEditedAgentKey = agentKeyValue !== undefined && agentKeyValue !== runtimeBeforePatch.apiKey
  const userEditedAgentBaseUrl = agentBaseUrlValue !== undefined && agentBaseUrlValue !== runtimeBeforePatch.baseUrl
  const userEditedAgentEndpointFormat =
    agentEndpointFormatValue !== undefined && agentEndpointFormatValue !== runtimeBeforePatch.endpointFormat

  const activeProviderBefore = resolveActiveModelProviderProfile(prev)
  const syncProviderKey = activeProviderProfile.id !== activeProviderBefore.id || activeProviderProfile.apiKey !== activeProviderBefore.apiKey
  const inheritedAgentKey = userEditedAgentKey
    ? (agentKeyValue ?? '').trim()
    : activeProviderProfile.apiKey.trim()

  const inheritedAgentBaseUrl = userEditedAgentBaseUrl
    ? (agentBaseUrlValue ?? '').trim()
    : activeProviderProfile.baseUrl.trim()
  const inheritedAgentEndpointFormat = userEditedAgentEndpointFormat
    ? (agentEndpointFormatValue ?? '').trim()
    : activeProviderProfile.endpointFormat?.trim() ?? ''

  return {
    juscite: {
      ...(juscitePatch ?? {}),
      ...(userEditedAgentKey || !syncProviderKey && !inheritedAgentKey ? {} : { apiKey: inheritedAgentKey }),
      ...(userEditedAgentBaseUrl || !inheritedAgentBaseUrl ? {} : { baseUrl: inheritedAgentBaseUrl }),
      ...(userEditedAgentEndpointFormat || !inheritedAgentEndpointFormat ? {} : { endpointFormat: inheritedAgentEndpointFormat })
    }
  }
}

function defaultModelProviderProfile(
  apiKey: string,
  baseUrl: string,
  id = DEFAULT_MODEL_PROVIDER_ID,
  name = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID)?.name ?? DEFAULT_MODEL_PROVIDER_NAME,
  models: readonly string[] = getBuiltinModelProviderPreset(DEFAULT_MODEL_PROVIDER_ID)?.models
    ?? DEFAULT_COMPOSER_MODEL_IDS.filter((modelId) => modelId !== 'auto'),
  endpointFormat = getBuiltinModelProviderPreset(id)?.endpointFormat ?? 'chat_completions'
): ModelProviderProfileV1 {
  return {
    id,
    name,
    apiKey: apiKey.trim(),
    baseUrl: id === 'custom' ? baseUrl.trim() : normalizeDeepseekBaseUrl(baseUrl),
    endpointFormat,
    models: [...models]
  }
}

export function normalizeModelPricing(value: unknown): ModelPricingV1 | undefined {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  const text = (field: unknown) => typeof field === 'string' ? field.trim() : ''
  const decimal = /^\d+(?:\.\d+)?$/
  const modelId = text(row.modelId)
  const baseUrlKey = text(row.baseUrlKey).replace(/\/+$/, '')
  try {
    const endpoint = new URL(baseUrlKey)
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return undefined
  } catch {
    return undefined
  }
  const currency = text(row.currency)
  const inputPerMillion = text(row.inputPerMillion)
  const outputPerMillion = text(row.outputPerMillion)
  const cacheRead = text(row.cacheReadPerMillion)
  const source = text(row.source)
  const version = text(row.version)
  const effectiveAt = text(row.effectiveAt)
  if (!modelId || !baseUrlKey || !/^[A-Z]{3}$/.test(currency)
    || !decimal.test(inputPerMillion) || !decimal.test(outputPerMillion)
    || (row.cacheReadPerMillion !== undefined && !decimal.test(cacheRead))
    || typeof row.unitTokens !== 'number' || !Number.isSafeInteger(row.unitTokens) || row.unitTokens <= 0
    || !source || !version || !Number.isFinite(Date.parse(effectiveAt))) return undefined
  return {
    modelId, baseUrlKey, currency, inputPerMillion, outputPerMillion,
    ...(cacheRead ? { cacheReadPerMillion: cacheRead } : {}),
    unitTokens: row.unitTokens, source, version, effectiveAt
  }
}

function normalizeModelProviderProfile(
  input: ModelProviderProfilePatchV1 | undefined
): ModelProviderProfileV1 | null {
  const id = normalizeProviderId(input?.id)
  if (!id) return null
  const preset = getBuiltinModelProviderPreset(id)
  const name = typeof input?.name === 'string' && input.name.trim() ? input.name.trim() : preset?.name ?? id
  const baseUrl =
    typeof input?.baseUrl === 'string' && input.baseUrl.trim()
      ? normalizeDeepseekBaseUrl(input.baseUrl)
      : preset?.baseUrl ?? DEFAULT_DEEPSEEK_BASE_URL
  const models = normalizeProviderModels(input?.models, preset?.models, id)
  const configuredEndpointFormat = typeof input?.endpointFormat === 'string' && input.endpointFormat.trim()
    ? input.endpointFormat.trim()
    : preset?.endpointFormat ?? inferEndpointFormatFromBaseUrl(baseUrl, id)
  const endpointFormat = shouldUseOpenAiResponses(id, baseUrl, configuredEndpointFormat)
    ? 'responses'
    : configuredEndpointFormat
  const pricing = normalizeModelPricing(input?.pricing)
  return {
    id,
    name,
    apiKey: typeof input?.apiKey === 'string' ? input.apiKey.trim() : '',
    baseUrl,
    endpointFormat,
    models,
    ...(input?.imageInput === true ? { imageInput: true } : {}),
    ...(pricing ? { pricing } : {})
  }
}

function shouldUseOpenAiResponses(id: string, baseUrl: string, endpointFormat: string): boolean {
  if (id !== 'openai' || endpointFormat !== 'chat_completions') return false
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.openai.com'
  } catch {
    return false
  }
}

function normalizeProviderModels(
  models: unknown,
  fallback: readonly string[] = [],
  providerId = ''
): string[] {
  if (!Array.isArray(models)) return [...fallback]
  const ids = new Set<string>()
  for (const model of models) {
    if (typeof model !== 'string') continue
    let trimmed = model.trim()
    if (providerId === 'deepseek') {
      const normalized = trimmed.toLowerCase()
      if (
        normalized === 'deepseek-v4-flash' ||
        normalized === 'deepseek-chat' ||
        normalized === 'deepseek-reasoner'
      ) {
        trimmed = 'deepseek-flash'
      }
    }
    if (trimmed) ids.add(trimmed)
  }
  return [...ids].sort((a, b) => a.localeCompare(b))
}

function normalizeProviderId(value: unknown): string {
  return normalizeModelProviderId(value)
}
