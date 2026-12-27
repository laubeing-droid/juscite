import { type ReactElement, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BUILTIN_MODEL_PROVIDER_PRESETS,
  DEFAULT_MODEL_PROVIDER_ID,
  getBuiltinModelProviderPreset,
  getJusciteRuntimeSettings,
  jusciteSettingsPatch,
  resolveActiveModelProviderProfile,
  type AppSettingsPatch,
  type AppSettingsV1
} from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { applyTheme } from '../lib/apply-theme'
import { useChatStore } from '../store/chat-store'
import { Eye, EyeOff, ExternalLink, Sparkles, Sun, Moon, Monitor, X } from 'lucide-react'
import { ModelListPicker } from './settings-model-list-picker'
import {
  mergeSettings,
  selectModelProviderPatch,
  updateModelProviderBaseUrlPatch,
  updateModelProviderProfilePatch
} from './settings-utils'
import {
  SETUP_FIELD_CLASS,
  SETUP_LABEL_CLASS,
  handleSetupDialogKeyDown,
  saveInitialSetupForm,
  setupChoiceButtonClass,
  type SetupTranslate
} from './initial-setup-helpers'

type ThemePref = AppSettingsV1['theme']

const THEME_OPTIONS: { value: ThemePref; icon: typeof Sun; labelKey: string }[] = [
  { value: 'system', icon: Monitor, labelKey: 'themeSystem' },
  { value: 'light', icon: Sun, labelKey: 'themeLight' },
  { value: 'dark', icon: Moon, labelKey: 'themeDark' }
]
const DEEPSEEK_USAGE_URL = 'https://platform.deepseek.com/usage'

function SetupAppearanceFields({
  form,
  t,
  onThemeChange,
  onLocaleChange
}: {
  form: AppSettingsV1
  t: SetupTranslate
  onThemeChange: (theme: ThemePref) => void
  onLocaleChange: (locale: 'en' | 'zh') => void
}): ReactElement {
  return (
    <>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label className={SETUP_LABEL_CLASS}>{t('theme')}</label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-2.5">
          {THEME_OPTIONS.map(({ value, icon: Icon, labelKey }) => (
            <button key={value} type="button" onClick={() => onThemeChange(value)} className={setupChoiceButtonClass(form.theme === value)}>
              <Icon className="h-4 w-4 shrink-0" />
              <span className="min-w-0 text-center leading-tight">{t(labelKey)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label className={SETUP_LABEL_CLASS}>{t('language')}</label>
        <div className="grid grid-cols-1 gap-2 sm:gap-2.5 min-[440px]:grid-cols-2">
          {(['en', 'zh'] as const).map((lang) => (
            <button key={lang} type="button" onClick={() => onLocaleChange(lang)} className={setupChoiceButtonClass(form.locale === lang)}>
              <span className="min-w-0 text-center leading-tight">{lang === 'en' ? 'English' : '简体中文'}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

type SetupProviderCredentialProps = {
  activeProvider: ReturnType<typeof resolveActiveModelProviderProfile>
  showApiKey: boolean
  onToggleShowApiKey: () => void
  onUpdateProvider: (patch: Parameters<typeof updateModelProviderProfilePatch>[2]) => void
  onSelectProvider: (providerId: string) => void
  onBaseUrlChange: (baseUrl: string) => void
  onOpenOfficialApiPage: () => void
  t: SetupTranslate
}

function SetupProviderCredentialFields({
  activeProvider, showApiKey, onToggleShowApiKey, onUpdateProvider, onSelectProvider, onBaseUrlChange, onOpenOfficialApiPage, t
}: SetupProviderCredentialProps): ReactElement {
  const preset = getBuiltinModelProviderPreset(activeProvider.id)
  return (
    <>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label htmlFor="initial-setup-provider" className={SETUP_LABEL_CLASS}>{t('modelProvider')}</label>
        <select id="initial-setup-provider" value={activeProvider.id} onChange={(e) => onSelectProvider(e.target.value)} className={SETUP_FIELD_CLASS}>
          {BUILTIN_MODEL_PROVIDER_PRESETS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('modelProviderDesc')}</p>
      </div>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label className={SETUP_LABEL_CLASS}>{t('apiKey')}</label>
        <div className="relative">
          <input type={showApiKey ? 'text' : 'password'} value={activeProvider.apiKey} onChange={(e) => onUpdateProvider({ apiKey: e.target.value })} placeholder={preset?.apiKeyPlaceholder ?? 'sk-...'} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} className={`${SETUP_FIELD_CLASS} pr-12 font-mono placeholder:font-sans`} />
          <button type="button" onClick={onToggleShowApiKey} aria-label={showApiKey ? t('hideSecret') : t('showSecret')} title={showApiKey ? t('hideSecret') : t('showSecret')} className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-300">
            {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <div className="grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-4 py-3 text-[13px] text-slate-500 dark:border-white/10 dark:bg-white/[0.035] dark:text-slate-400 min-[560px]:grid-cols-[1fr_auto] min-[560px]:items-center">
          <p className="min-w-0 leading-6">{t('firstRunBuyApiHint')}</p>
          {activeProvider.id === DEFAULT_MODEL_PROVIDER_ID ? (
            <button type="button" onClick={onOpenOfficialApiPage} className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#1388ff]/24 bg-[#1388ff]/[0.06] px-3 py-1.5 text-[12.5px] font-semibold text-[#1377df] transition hover:bg-[#1388ff]/[0.1] dark:border-[#3aa0ff]/22 dark:bg-[#3aa0ff]/[0.12] dark:text-[#88c8ff] dark:hover:bg-[#3aa0ff]/[0.18]">
              <span className="min-w-0 text-center leading-tight">{t('firstRunBuyApiAction')}</span><ExternalLink className="h-3.5 w-3.5" strokeWidth={1.9} />
            </button>
          ) : null}
        </div>
      </div>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label className={SETUP_LABEL_CLASS}>{t('baseUrl')}</label>
        <input type="text" value={activeProvider.baseUrl} onChange={(e) => onBaseUrlChange(e.target.value)} placeholder={preset?.baseUrl ?? t('baseUrlPlaceholder')} className={SETUP_FIELD_CLASS} />
      </div>
    </>
  )
}

function SetupProviderModelFields({
  activeProvider, runtimeModel, onUpdateProvider, onUpdateModels, onSelectModel, t
}: {
  activeProvider: ReturnType<typeof resolveActiveModelProviderProfile>; runtimeModel: string
  onUpdateProvider: (patch: Parameters<typeof updateModelProviderProfilePatch>[2]) => void
  onUpdateModels: (models: string[]) => void; onSelectModel: (model: string) => void; t: SetupTranslate
}): ReactElement {
  return (
    <>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label htmlFor="initial-setup-endpoint-format" className={SETUP_LABEL_CLASS}>{t('endpointFormat')}</label>
        <select id="initial-setup-endpoint-format" value={activeProvider.endpointFormat || 'chat_completions'} onChange={(e) => onUpdateProvider({ endpointFormat: e.target.value })} className={SETUP_FIELD_CLASS}>
          <option value="chat_completions">{t('endpointFormatChat')}</option>
          <option value="responses">{t('endpointFormatResponses')}</option>
          <option value="messages">{t('endpointFormatMessages')}</option>
        </select>
        <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('endpointFormatDesc')}</p>
      </div>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label className={SETUP_LABEL_CLASS}>{t('modelProviderModels')}</label>
        <ModelListPicker providerId={activeProvider.id} endpointFormat={activeProvider.endpointFormat} baseUrl={activeProvider.baseUrl} apiKey={activeProvider.apiKey} models={activeProvider.models} onChange={onUpdateModels} t={t} />
        <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('modelProviderModelsDesc')}</p>
      </div>
      <div className="space-y-2.5 sm:space-y-3.5">
        <label htmlFor="initial-setup-runtime-model" className={SETUP_LABEL_CLASS}>{t('jusciteModel')}</label>
        <select id="initial-setup-runtime-model" value={runtimeModel} onChange={(e) => onSelectModel(e.target.value)} className={SETUP_FIELD_CLASS}>
          {runtimeModel && !activeProvider.models.includes(runtimeModel) ? <option value={runtimeModel}>{runtimeModel}</option> : null}
          {activeProvider.models.map((model) => <option key={model} value={model}>{model}</option>)}
        </select>
        <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('jusciteModelDesc')}</p>
      </div>
    </>
  )
}

function renderSetupBody(options: {
  form: AppSettingsV1; showApiKey: boolean; setShowApiKey: (fn: (v: boolean) => boolean) => void
  updateForm: (patch: AppSettingsPatch) => void; applyI18n: (l: 'en' | 'zh') => Promise<void>; t: SetupTranslate
}): ReactElement {
  const { form, showApiKey, setShowApiKey, updateForm, applyI18n, t } = options
  const runtime = getJusciteRuntimeSettings(form)
  const activeProvider = resolveActiveModelProviderProfile(form)
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:space-y-5 sm:px-7 sm:py-6">
      <SetupAppearanceFields form={form} t={t} onThemeChange={(theme) => { updateForm({ theme }); applyTheme(theme) }} onLocaleChange={(locale) => { updateForm({ locale }); void applyI18n(locale) }} />
      {activeProvider ? (
        <>
          <SetupProviderCredentialFields
            activeProvider={activeProvider} showApiKey={showApiKey} onToggleShowApiKey={() => setShowApiKey((v) => !v)}
            onUpdateProvider={(patch) => updateForm(updateModelProviderProfilePatch(form, activeProvider.id, patch))}
            onSelectProvider={(providerId) => updateForm(selectModelProviderPatch(form, providerId))}
            onBaseUrlChange={(baseUrl) => updateForm(updateModelProviderBaseUrlPatch(form, activeProvider.id, baseUrl))}
            onOpenOfficialApiPage={() => { if (typeof window.dsGui?.openExternal === 'function') void window.dsGui.openExternal(DEEPSEEK_USAGE_URL).catch(() => undefined) }}
            t={t}
          />
          <SetupProviderModelFields
            activeProvider={activeProvider} runtimeModel={runtime.model}
            onUpdateProvider={(patch) => updateForm(updateModelProviderProfilePatch(form, activeProvider.id, patch))}
            onUpdateModels={(models) => {
              const providerPatch = updateModelProviderProfilePatch(form, activeProvider.id, { models })
              const nextModel = models.includes(runtime.model) ? runtime.model : models[0]
              updateForm({ ...providerPatch, ...(nextModel ? { agents: jusciteSettingsPatch({ model: nextModel }) } : {}) })
            }}
            onSelectModel={(model) => updateForm({ agents: jusciteSettingsPatch({ model }) })}
            t={t}
          />
        </>
      ) : null}
    </div>
  )
}

function renderSetupDialogChrome(p: {
  dialogRef: React.RefObject<HTMLElement | null>; isPreview: boolean; saving: boolean; error: string | null
  localPrivacyEntry: ReactElement; body: ReactElement; onClose: () => void; onSave: () => void; t: SetupTranslate
}): ReactElement {
  return (
    <div className="ds-no-drag fixed inset-0 z-50 overflow-y-auto bg-[#eef2fb]/45 p-3 backdrop-blur-[18px] dark:bg-black/62 dark:backdrop-blur-[22px] sm:p-6">
      <div className="flex min-h-full items-center justify-center">
        <section ref={p.dialogRef} role="dialog" aria-modal="true" aria-labelledby="initial-setup-title" onKeyDown={(e) => handleSetupDialogKeyDown(e, p.onClose)} className="flex h-[calc(100dvh-24px)] max-h-[calc(100dvh-24px)] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-white/75 bg-[rgba(255,255,255,0.94)] text-slate-900 shadow-[0_28px_86px_rgba(88,105,136,0.22)] backdrop-blur-2xl dark:border-white/10 dark:bg-[rgba(18,21,28,0.96)] dark:text-white dark:shadow-[0_28px_92px_rgba(0,0,0,0.55)] sm:h-auto sm:max-h-[calc(100dvh-48px)]">
          <div className="shrink-0 border-b border-slate-200/72 bg-[linear-gradient(180deg,rgba(255,255,255,0.96),rgba(248,250,253,0.9))] px-5 py-4 dark:border-white/10 dark:bg-[linear-gradient(180deg,rgba(27,31,40,0.98),rgba(19,22,29,0.96))] sm:px-7 sm:py-6">
            <div className="flex items-start justify-between gap-3">
              <div className="inline-flex min-w-0 items-center gap-2 rounded-lg border border-[#1388ff]/22 bg-[#1388ff]/[0.06] px-3 py-1.5 text-[12.5px] font-semibold text-[#1377df] dark:border-[#3aa0ff]/22 dark:bg-[#3aa0ff]/[0.12] dark:text-[#88c8ff]">
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.9} /><span className="min-w-0 truncate">{p.t(p.isPreview ? 'firstRunPreviewBadge' : 'firstRunBadge')}</span>
              </div>
              <button type="button" onClick={p.onClose} aria-label={p.t('firstRunClose')} title={p.t('firstRunClose')} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-300/80 bg-white/72 text-slate-500 transition hover:border-slate-400 hover:text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400 dark:hover:border-white/18 dark:hover:text-slate-200">
                <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </button>
            </div>
            <h1 id="initial-setup-title" tabIndex={-1} className="mt-3 text-xl font-semibold leading-tight text-slate-900 outline-none dark:text-white sm:mt-4 sm:text-[22px]">{p.t('firstRunTitle')}</h1>
            <p className="mt-2.5 text-sm leading-6 text-slate-500 dark:text-slate-400 sm:text-[15px]">{p.t('firstRunSubtitle')}</p>
            {p.localPrivacyEntry}
          </div>
          {p.body}
          <div className="shrink-0 space-y-3 border-t border-slate-200/72 bg-white/70 px-5 pb-4 pt-3.5 dark:border-white/10 dark:bg-white/[0.025] sm:space-y-4 sm:px-7 sm:pb-6 sm:pt-4">
            {p.error && <div role="alert" className="rounded-xl border border-red-500/18 bg-red-500/[0.08] px-4 py-3 text-[13px] text-red-700 dark:border-red-500/20 dark:bg-red-500/[0.12] dark:text-red-200">{p.error}</div>}
            <div className="flex flex-col-reverse gap-3 sm:grid sm:grid-cols-[0.85fr_1fr]">
              <button type="button" onClick={p.onClose} className="min-h-11 rounded-xl border border-slate-300/80 bg-white/75 px-4 py-2 text-[15px] font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:border-white/16 dark:hover:bg-white/[0.06]">{p.t('firstRunClose')}</button>
              <button type="button" disabled={p.saving} onClick={p.onSave} className="min-h-11 rounded-xl bg-[linear-gradient(180deg,#2392ff_0%,#0e7df0_100%)] px-4 py-2 text-[15px] font-semibold text-white shadow-[0_14px_30px_rgba(19,136,255,0.22)] transition hover:opacity-95 disabled:opacity-50 dark:bg-[linear-gradient(180deg,#2c9dff_0%,#1584f6_100%)] dark:shadow-[0_14px_30px_rgba(21,132,246,0.2)]">{p.saving ? p.t('firstRunSaving') : p.t('firstRunSave')}</button>
            </div>
            <p className="text-center text-[12.5px] leading-6 text-slate-400 dark:text-slate-500">{p.t(p.isPreview ? 'firstRunPreviewHint' : 'firstRunChangeLater')}</p>
          </div>
        </section>
      </div>
    </div>
  )
}

export function InitialSetupDialog(): ReactElement {
  const { t } = useTranslation('settings')
  const initialSetupMode = useChatStore((s) => s.initialSetupMode)
  const closeInitialSetup = useChatStore((s) => s.closeInitialSetup)
  const setRoute = useChatStore((s) => s.setRoute)
  const applyI18n = useChatStore((s) => s.applyI18nFromSettings)
  const reloadUiSettings = useChatStore((s) => s.reloadUiSettings)
  const probeRuntime = useChatStore((s) => s.probeRuntime)
  const busy = useChatStore((s) => s.busy)

  const [form, setForm] = useState<AppSettingsV1 | null>(null)
  const [showApiKey, setShowApiKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const hasForm = form !== null

  useEffect(() => {
    let cancelled = false
    void rendererRuntimeClient.getSettings({ forceRefresh: true }).then((s) => { if (!cancelled) setForm(s) }, (e: unknown) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!hasForm) return
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.querySelector<HTMLElement>('h1')?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [hasForm])

  const updateForm = (patch: AppSettingsPatch): void => { if (form) setForm(mergeSettings(form, patch)) }
  const handleClose = (): void => { setError(null); closeInitialSetup(); void reloadUiSettings() }
  const handleSave = async (): Promise<void> => {
    if (!form) return
    setSaving(true); setError(null)
    try { setForm(await saveInitialSetupForm({ form, busy, t, applyI18n, reloadUiSettings, probeRuntime })); closeInitialSetup() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setSaving(false) }
  }
  const localPrivacyEntry = (
    <button type="button" onClick={() => { handleClose(); setRoute('desensitize') }} className="mt-4 w-full rounded-lg bg-ds-ink px-4 py-3 text-sm font-semibold text-ds-main transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-ink">
      {t('firstRunLocalPrivacy')}
    </button>
  )
  if (!form) {
    return (
      <div className="ds-no-drag fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4 backdrop-blur-md dark:bg-black/70">
        <div className="rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] px-5 py-4 text-sm text-ds-muted shadow-panel backdrop-blur-xl">{t('loading')}{localPrivacyEntry}</div>
      </div>
    )
  }
  return renderSetupDialogChrome({
    dialogRef, isPreview: initialSetupMode === 'preview', saving, error, localPrivacyEntry,
    body: renderSetupBody({ form, showApiKey, setShowApiKey, updateForm, applyI18n, t }),
    onClose: handleClose, onSave: handleSave, t
  })
}
