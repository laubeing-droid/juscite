import {
  DEFAULT_MODEL_PROVIDER_ID,
  DEFAULT_GUI_UPDATE_CHANNEL,
  normalizeUiFontScale,
  getBuiltinModelProviderPreset,
  getModelProviderProfile,
  getModelProviderSettings,
  inferEndpointFormatFromBaseUrl,
  jusciteSettingsPatch,
  defaultJusciteRuntimeSettings,
  applyJusciteRuntimePatch,
  computeJusciteRuntimeCredentialPatch,
  getJusciteRuntimeSettings,
  jusciteSettingsEnvelope,
  mergeJusciteRuntimeSettings,
  mergeClawSettings,
  mergeModelProviderSettings,
  mergeScheduleSettings,
  mergeWriteSettings,
  normalizeAppBehaviorSettings,
  normalizeClawSettings,
  normalizeGuiUpdateChannel,
  normalizeKeyboardShortcuts,
  normalizeModelProviderSettings,
  normalizeScheduleSettings,
  normalizeWriteSettings,
  type AppSettingsPatch,
  type AppSettingsV1,
  type ModelProviderProfileV1
} from '@shared/app-settings'
import type { GuiUpdateInfo } from '@shared/gui-update'

type RendererSettingsShape = AppSettingsPatch
type SettingsPatch = AppSettingsPatch

export const DEFAULT_WORKSPACE_ROOT = '~/Desktop'

// getCodexQuotaRemainingPercent 退役注记（2026-11-24 #100）：GPT 额度显示面
// 随 A04 ChatGPT/Codex 登录面砍除，本函数随之出册（唯一消费方
// settings-section-model 的额度卡同步退役）。

export function splitSettingsList(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

export function listSettingsText(values: string[]): string {
  return values.join('\n')
}

export function hasValidPort(settings: AppSettingsV1): boolean {
  const port = getJusciteRuntimeSettings(settings).port
  return Number.isFinite(port) && port >= 1 && port <= 65535
}

export function mergeSettings(current: AppSettingsV1, patch: SettingsPatch): AppSettingsV1 {
  const safeCurrent = coerceRendererSettings(current)
  const { agents: agentsPatch, provider: providerPatch, ...restPatch } = patch
  const agentsPatchWithCredentials = computeJusciteRuntimeCredentialPatch(safeCurrent, {
    agents: agentsPatch,
    provider: providerPatch
  })
  return {
    ...applyJusciteRuntimePatch(safeCurrent, agentsPatchWithCredentials.juscite),
    ...restPatch,
    provider: mergeModelProviderSettings(safeCurrent.provider, providerPatch),
    log: {
      ...safeCurrent.log,
      ...(patch.log ?? {})
    },
    notifications: {
      ...safeCurrent.notifications,
      ...(patch.notifications ?? {})
    },
    appBehavior: normalizeAppBehaviorSettings({
      ...safeCurrent.appBehavior,
      ...(patch.appBehavior ?? {})
    }),
    keyboardShortcuts: normalizeKeyboardShortcuts({
      bindings: {
        ...safeCurrent.keyboardShortcuts.bindings,
        ...(patch.keyboardShortcuts?.bindings ?? {})
      }
    }),
    write: mergeWriteSettings(safeCurrent.write, patch.write),
    claw: mergeClawSettings(safeCurrent.claw, patch.claw),
    schedule: mergeScheduleSettings(safeCurrent.schedule, patch.schedule),
    guiUpdate: {
      ...safeCurrent.guiUpdate,
      ...(patch.guiUpdate ?? {})
    }
  }
}

export function modelProviderProfilePatch(
  settings: AppSettingsV1,
  nextProvider: ModelProviderProfileV1
): AppSettingsPatch {
  const provider = getModelProviderSettings(settings)
  const providers = provider.providers.some((item) => item.id === nextProvider.id)
    ? provider.providers.map((item) => item.id === nextProvider.id ? nextProvider : item)
    : [...provider.providers, nextProvider]

  return {
    provider: nextProvider.id === DEFAULT_MODEL_PROVIDER_ID
      ? {
          apiKey: nextProvider.apiKey,
          baseUrl: nextProvider.baseUrl,
          providers
        }
      : { providers }
  }
}

export function updateModelProviderProfilePatch(
  settings: AppSettingsV1,
  providerId: string,
  patch: Partial<ModelProviderProfileV1>
): AppSettingsPatch {
  const activeProvider = getModelProviderProfile(settings, providerId)
  return modelProviderProfilePatch(settings, { ...activeProvider, ...patch })
}

export function updateModelProviderBaseUrlPatch(
  settings: AppSettingsV1,
  providerId: string,
  nextBaseUrl: string
): AppSettingsPatch {
  const activeProvider = getModelProviderProfile(settings, providerId)
  const inferredFromPrevious = inferEndpointFormatFromBaseUrl(
    activeProvider.baseUrl,
    activeProvider.id
  )
  const userPickedManually = Boolean(
    activeProvider.endpointFormat &&
    activeProvider.endpointFormat !== inferredFromPrevious
  )

  return updateModelProviderProfilePatch(settings, providerId, {
    baseUrl: nextBaseUrl,
    ...(userPickedManually ? {} : {
      endpointFormat: inferEndpointFormatFromBaseUrl(nextBaseUrl, activeProvider.id)
    })
  })
}

export function selectModelProviderPatch(
  settings: AppSettingsV1,
  providerId: string
): AppSettingsPatch {
  const juscite = getJusciteRuntimeSettings(settings)
  const preset = getBuiltinModelProviderPreset(providerId)
  const current = getModelProviderProfile(settings, providerId)
  const nextProvider: ModelProviderProfileV1 = {
    ...current,
    id: preset?.id ?? current.id,
    name: preset?.name ?? current.name,
    baseUrl: current.baseUrl || preset?.baseUrl || '',
    endpointFormat: current.endpointFormat || preset?.endpointFormat || 'chat_completions',
    models: current.models.length > 0 ? current.models : preset?.models ?? []
  }

  const providerPatch = modelProviderProfilePatch(settings, nextProvider)
  return {
    ...providerPatch,
    agents: jusciteSettingsPatch({
      providerId: nextProvider.id,
      model: nextProvider.models[0] || juscite.model,
      endpointFormat: nextProvider.endpointFormat ?? ''
    })
  }
}

export function coerceRendererSettings(settings: AppSettingsV1): AppSettingsV1 {
  const raw = settings as RendererSettingsShape
  const theme =
    raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark'
      ? raw.theme
      : 'system'
  const uiFontScale = normalizeUiFontScale(raw.uiFontScale)
  return {
    nativeAudit: raw.nativeAudit,
    credentialsRedacted: raw.credentialsRedacted,
    credentialStatus: raw.credentialStatus,
    accessProtectionConfigured: raw.accessProtectionConfigured,
    version: 1,
    locale: raw.locale === 'zh' ? 'zh' : 'en',
    theme,
    uiFontScale,
    documentLayoutEngine: raw.documentLayoutEngine === 'classic' ? 'classic' : 'modern',
    legalConsent: raw.legalConsent ?? null,
    provider: normalizeModelProviderSettings(raw.provider),
    agents: jusciteSettingsEnvelope(mergeJusciteRuntimeSettings(defaultJusciteRuntimeSettings(), getJusciteRuntimeSettings(settings))),
    workspaceRoot: typeof raw.workspaceRoot === 'string' ? raw.workspaceRoot : DEFAULT_WORKSPACE_ROOT,
    log: {
      enabled: raw.log?.enabled !== false,
      retentionDays: typeof raw.log?.retentionDays === 'number' ? raw.log.retentionDays : 2
    },
    notifications: {
      turnComplete: raw.notifications?.turnComplete !== false
    },
    appBehavior: normalizeAppBehaviorSettings(raw.appBehavior),
    keyboardShortcuts: normalizeKeyboardShortcuts(raw.keyboardShortcuts),
    write: normalizeWriteSettings(raw.write),
    claw: normalizeClawSettings(raw.claw),
    schedule: normalizeScheduleSettings(raw.schedule),
    guiUpdate: {
      channel: normalizeGuiUpdateChannel(raw.guiUpdate?.channel ?? DEFAULT_GUI_UPDATE_CHANNEL)
    }
  }
}

export function guiUpdateFailureMessage(
  info: Extract<GuiUpdateInfo, { ok: false }>,
  t: (key: string, values?: Record<string, unknown>) => string
): string {
  switch (info.code) {
    case 'not_configured':
      return t('guiUpdateErrNotConfigured')
    case 'unsupported':
      return t('guiUpdateErrUnsupported')
    case 'download_failed':
      return t('guiUpdateErrDownloadFailed', { message: info.message.trim() })
    case 'install_failed':
      return t('guiUpdateErrInstallFailed', { message: info.message.trim() })
    case 'github_repo_not_found':
      return t('guiUpdateErrRepoNotFound', { repo: info.repo?.trim() || 'owner/repo' })
    case 'github_forbidden':
      return t('guiUpdateErrForbidden')
    case 'github_rate_limited':
      return t('guiUpdateErrRateLimit')
    case 'no_stable_version':
      return t('guiUpdateErrNoStableVersion', { repo: info.repo?.trim() || '—' })
    default:
      return info.message.trim() || t('guiUpdateCheckFailed')
  }
}
