import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  getJusciteRuntimeSettings,
  isJusciteModelAuthConfigured,
  jusciteSettingsPatch,
  resolveActiveModelProviderProfile,
  type AppSettingsV1
} from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { mergeSettings, updateModelProviderProfilePatch } from './settings-utils'

export type SetupTranslate = (key: string, options?: Record<string, unknown>) => string

export const SETUP_FIELD_CLASS =
  'w-full rounded-xl border border-slate-300/75 bg-white/88 px-4 py-3 text-[15px] text-slate-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.72)] outline-none transition focus:border-[#1388ff]/70 focus:ring-2 focus:ring-[#1388ff]/15 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 dark:shadow-none dark:focus:border-[#3aa0ff]/70 dark:focus:ring-[#3aa0ff]/15 dark:placeholder:text-slate-500'

export const SETUP_LABEL_CLASS = 'text-sm font-semibold text-slate-700 dark:text-slate-200'

export function setupChoiceButtonClass(active: boolean): string {
  return [
    'flex min-h-10 min-w-0 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-all duration-200 sm:min-h-11 sm:px-4',
    active
      ? 'border-[#1388ff] bg-[#1388ff]/[0.07] text-[#1377df] shadow-[0_0_0_1px_rgba(19,136,255,0.12),0_8px_18px_rgba(19,136,255,0.07)] dark:border-[#3aa0ff] dark:bg-[#3aa0ff]/[0.12] dark:text-[#88c8ff]'
      : 'border-slate-300/80 bg-white/72 text-slate-600 hover:border-slate-400/80 hover:bg-white dark:border-white/10 dark:bg-white/[0.035] dark:text-slate-300 dark:hover:border-white/16 dark:hover:bg-white/[0.055]'
  ].join(' ')
}

export function handleSetupDialogKeyDown(
  event: ReactKeyboardEvent<HTMLElement>,
  onClose: () => void
): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    onClose()
    return
  }
  if (event.key !== 'Tab') return
  const nodes = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]')]
  if (!nodes.length) return
  const first = nodes[0]
  const last = nodes.at(-1)
  if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget.querySelector('h1'))) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

export async function saveInitialSetupForm(options: {
  form: AppSettingsV1
  busy: boolean
  t: SetupTranslate
  applyI18n: (locale: AppSettingsV1['locale']) => Promise<void>
  reloadUiSettings: () => Promise<void>
  probeRuntime: (mode: 'background') => Promise<void> | void
}): Promise<AppSettingsV1> {
  const { form, busy, t, applyI18n, reloadUiSettings, probeRuntime } = options
  if (!isJusciteModelAuthConfigured(form)) throw new Error(t('firstRunApiKeyValidation'))
  const runtime = getJusciteRuntimeSettings(form)
  let activeProvider = resolveActiveModelProviderProfile(form)
  let baseForm = form
  if (!activeProvider.models.length) {
    if (typeof window.dsGui?.fetchEndpointModels !== 'function') {
      throw new Error(t('firstRunModelListFetchFailed', { provider: activeProvider.name, message: t('modelListFetchFailed') }))
    }
    const result = await window.dsGui.fetchEndpointModels(
      activeProvider.baseUrl.trim(),
      activeProvider.apiKey.trim(),
      { providerId: activeProvider.id, endpointFormat: activeProvider.endpointFormat }
    )
    if (!result.ok || result.modelIds.length === 0) {
      throw new Error(t('firstRunModelListFetchFailed', {
        provider: activeProvider.name,
        message: result.ok ? t('modelListFetchFailed') : result.message.trim()
      }))
    }
    baseForm = mergeSettings(form, updateModelProviderProfilePatch(form, activeProvider.id, { models: result.modelIds }))
    activeProvider = resolveActiveModelProviderProfile(baseForm)
  }
  const formWithRuntimeModel = mergeSettings(baseForm, {
    agents: jusciteSettingsPatch({
      providerId: activeProvider.id,
      apiKey: activeProvider.apiKey.trim(),
      baseUrl: activeProvider.baseUrl.trim(),
      endpointFormat: activeProvider.endpointFormat ?? '',
      model: activeProvider.models.includes(runtime.model)
        ? runtime.model
        : activeProvider.models[0] || runtime.model
    })
  })
  const next = await rendererRuntimeClient.setSettings(formWithRuntimeModel)
  await applyI18n(next.locale)
  void reloadUiSettings()
  if (!busy) await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
  void probeRuntime('background')
  return next
}
