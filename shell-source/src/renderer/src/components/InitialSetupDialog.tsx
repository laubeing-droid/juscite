import { type CSSProperties, type ReactElement, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BUILTIN_MODEL_PROVIDER_PRESETS,
  DEFAULT_MODEL_PROVIDER_ID,
  getBuiltinModelProviderPreset,
  getJusciteRuntimeSettings,
  isJusciteModelAuthConfigured,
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

type ThemePref = AppSettingsV1['theme']
type SetupFormPatch = AppSettingsPatch
type MaskedInputStyle = CSSProperties & { WebkitTextSecurity?: 'disc' }

const themeOptions: { value: ThemePref; icon: typeof Sun; labelKey: string }[] = [
  { value: 'system', icon: Monitor, labelKey: 'themeSystem' },
  { value: 'light', icon: Sun, labelKey: 'themeLight' },
  { value: 'dark', icon: Moon, labelKey: 'themeDark' }
]
const DEEPSEEK_USAGE_URL = 'https://platform.deepseek.com/usage'

export function InitialSetupDialog(): ReactElement {
  const { t } = useTranslation('settings')
  const initialSetupMode = useChatStore((s) => s.initialSetupMode)
  const closeInitialSetup = useChatStore((s) => s.closeInitialSetup)
  const setRoute = useChatStore((s) => s.setRoute)
  const applyI18n = useChatStore((s) => s.applyI18nFromSettings)
  const reloadUiSettings = useChatStore((s) => s.reloadUiSettings)
  const probeRuntime = useChatStore((s) => s.probeRuntime)
  // #193：保存后的「应用到运行中 runtime」判定与设置页同一把 busy 旗标（A0952：
  // 有活动回合不静默杀回合；首配 required 模式不可能有回合，预览模式可能从设置页带回合打开）。
  const busy = useChatStore((s) => s.busy)

  const [form, setForm] = useState<AppSettingsV1 | null>(null)
  const [showApiKey, setShowApiKey] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isPreview = initialSetupMode === 'preview'
  const runtime = form ? getJusciteRuntimeSettings(form) : null
  // #132（#165 S2）：生效厂商 profile 读唯一归属来源（与设置页模型段、运行
  // 时凭据解析共用同一判定）；缺省跟随旧顶层键值对的端点归属厂商。
  const activeProvider = form ? resolveActiveModelProviderProfile(form) : null
  const activeProviderId = activeProvider?.id ?? DEFAULT_MODEL_PROVIDER_ID
  const activeProviderPreset = activeProvider ? getBuiltinModelProviderPreset(activeProvider.id) : null

  useEffect(() => {
    let cancelled = false
    void rendererRuntimeClient
      .getSettings({ forceRefresh: true })
      .then((s) => {
        if (!cancelled) setForm(s)
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
    return () => { cancelled = true }
  }, [])

  // #196：aria-modal 遮罩语义（对照 settings-section-legal.tsx LegalConsentBoundary
  // 同款实现）——表单就绪向导真正成形时把焦点移入对话框标题，键盘 Tab 从此在遮
  // 罩内圈闭，不再落到被遮罩盖住的底层控件/窗口标题栏（基线 blind-1 S5.2 实测第
  // 9 步逃到「最小化」）；向导随 initialSetupOpen 卸载时还原焦点到打开前元素。
  // 依赖用布尔面不用 form 对象本身——每次键入都会 setForm，不能跟着重跑。
  const dialogRef = useRef<HTMLElement>(null)
  const hasForm = form !== null
  useEffect(() => {
    if (!hasForm) return
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.querySelector<HTMLElement>('h1')?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [hasForm])

  const updateForm = (patch: SetupFormPatch) => {
    if (!form) return
    setForm(mergeSettings(form, patch))
  }

  const updateActiveProvider = (patch: Parameters<typeof updateModelProviderProfilePatch>[2]): void => {
    if (!form || !activeProvider) return
    updateForm(updateModelProviderProfilePatch(form, activeProvider.id, patch))
  }

  const selectModelProvider = (providerId: string): void => {
    if (!form) return
    updateForm(selectModelProviderPatch(form, providerId))
  }

  const updateActiveProviderModels = (models: string[]): void => {
    if (!form || !activeProvider || !runtime) return
    const providerPatch = updateModelProviderProfilePatch(form, activeProvider.id, { models })
    const nextModel = models.includes(runtime.model) ? runtime.model : models[0]
    updateForm({
      ...providerPatch,
      ...(nextModel ? { agents: jusciteSettingsPatch({ model: nextModel }) } : {})
    })
  }

  const handleThemeChange = (theme: ThemePref) => {
    if (!form) return
    updateForm({ theme })
    applyTheme(theme)
  }

  const handleClose = () => {
    setError(null)
    closeInitialSetup()
    void reloadUiSettings()
  }

  const handleOpenOfficialApiPage = () => {
    if (typeof window.dsGui?.openExternal !== 'function') return
    void window.dsGui.openExternal(DEEPSEEK_USAGE_URL).catch(() => undefined)
  }

  const handleSave = async () => {
    if (!form) return
    if (!isJusciteModelAuthConfigured(form)) {
      setError(t('firstRunApiKeyValidation'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const runtime = getJusciteRuntimeSettings(form)
      // #132：保存走同一归属来源（选择/保存/重开一致；显式 providerId 随保
      // 存落盘——后续重开/首请求读同一 profile）。
      let activeProvider = resolveActiveModelProviderProfile(form)
      let baseForm = form
      // #194：ollama/custom/google/siliconflow 预设不带模型清单——保存若不落
      // profile.models，composer 模型组为空（loadComposerModels 只收非空清单）、
      // 发送守卫对一切发送具名拒绝且选择器无从选择、零出路（基线 flow-F
      // run-guard-proof 实录）。保存时现场拉取端点真实清单（与模型清单选择器
      // /设置页「测试连接」同一 IPC 通道），成功才落盘；失败具名抛出、向导保持
      // 打开可改可重试（#193 同款失败面）——绝不落一份保存即死端的配置。清单
      // 在手（预设自带或已在选择器中拉取/手填）时跳过，既有保存路径零改动。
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
      setForm(next)
      await applyI18n(next.locale)
      void reloadUiSettings()
      // #193：端点/凭据只经 runtime spawn env 注入（runtime-client providerEnv），
      // settings:set 只落盘不触运行中进程——健康旧进程会带着保存前的空端点 env
      // 继续跑，首次生成被阻断。保存后必须走一次显式 forceRestart 重连（与模型
      // 切换 chat-store-app-actions、设置页 SettingsView 同一条既有通道）让新 env
      // 真正进子进程；重连失败（如 byok_invalid_base_url）在此处具名抛出，向导
      // 保持打开可改可重试，而不是关掉后让首次生成去撞失败。无活动回合才重启，
      // 有回合（仅预览模式可能）保持现状，留给下次重连/重启生效（A0952 同款纪律）。
      if (!busy) {
        await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
      }
      void probeRuntime('background')
      closeInitialSetup()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const localPrivacyEntry = (
    <button type="button" onClick={() => { handleClose(); setRoute('desensitize') }} className="mt-4 w-full rounded-lg bg-ds-ink px-4 py-3 text-sm font-semibold text-ds-main transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-ink">
      {t('firstRunLocalPrivacy')}
    </button>
  )

  if (!form) {
    return (
      <div className="ds-no-drag fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4 backdrop-blur-md dark:bg-black/70">
        <div className="rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] px-5 py-4 text-sm text-ds-muted shadow-panel backdrop-blur-xl">
          {t('loading')}
          {localPrivacyEntry}
        </div>
      </div>
    )
  }

  const selectedTheme = form.theme
  const choiceButtonClass = (active: boolean): string =>
    [
      'flex min-h-10 min-w-0 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-all duration-200 sm:min-h-11 sm:px-4',
      active
        ? 'border-[#1388ff] bg-[#1388ff]/[0.07] text-[#1377df] shadow-[0_0_0_1px_rgba(19,136,255,0.12),0_8px_18px_rgba(19,136,255,0.07)] dark:border-[#3aa0ff] dark:bg-[#3aa0ff]/[0.12] dark:text-[#88c8ff]'
        : 'border-slate-300/80 bg-white/72 text-slate-600 hover:border-slate-400/80 hover:bg-white dark:border-white/10 dark:bg-white/[0.035] dark:text-slate-300 dark:hover:border-white/16 dark:hover:bg-white/[0.055]'
    ].join(' ')
  const fieldClass =
    'w-full rounded-xl border border-slate-300/75 bg-white/88 px-4 py-3 text-[15px] text-slate-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.72)] outline-none transition focus:border-[#1388ff]/70 focus:ring-2 focus:ring-[#1388ff]/15 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 dark:shadow-none dark:focus:border-[#3aa0ff]/70 dark:focus:ring-[#3aa0ff]/15 dark:placeholder:text-slate-500'
  const labelClass = 'text-sm font-semibold text-slate-700 dark:text-slate-200'
  const apiKeyMaskStyle: MaskedInputStyle | undefined =
    !showApiKey && activeProvider?.apiKey ? { WebkitTextSecurity: 'disc' } : undefined

  return (
    <div className="ds-no-drag fixed inset-0 z-50 overflow-y-auto bg-[#eef2fb]/45 p-3 backdrop-blur-[18px] dark:bg-black/62 dark:backdrop-blur-[22px] sm:p-6">
      <div className="flex min-h-full items-center justify-center">
        <section
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="initial-setup-title"
          onKeyDown={(event) => {
            // #196：Escape 关闭（等价「关闭」按钮）＋ Tab 焦点圈闭（同
            // settings-section-legal.tsx LegalConsentBoundary 实现；选择器含
            // select——本向导有三个下拉停点）。圈闭只拦首尾两端，中间停点
            // 照常走原生 Tab。
            if (event.key === 'Escape') {
              event.preventDefault()
              handleClose()
            } else if (event.key === 'Tab') {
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
          }}
          className="flex h-[calc(100dvh-24px)] max-h-[calc(100dvh-24px)] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-white/75 bg-[rgba(255,255,255,0.94)] text-slate-900 shadow-[0_28px_86px_rgba(88,105,136,0.22)] backdrop-blur-2xl dark:border-white/10 dark:bg-[rgba(18,21,28,0.96)] dark:text-white dark:shadow-[0_28px_92px_rgba(0,0,0,0.55)] sm:h-auto sm:max-h-[calc(100dvh-48px)]"
        >
        <div className="shrink-0 border-b border-slate-200/72 bg-[linear-gradient(180deg,rgba(255,255,255,0.96),rgba(248,250,253,0.9))] px-5 py-4 dark:border-white/10 dark:bg-[linear-gradient(180deg,rgba(27,31,40,0.98),rgba(19,22,29,0.96))] sm:px-7 sm:py-6">
          <div className="flex items-start justify-between gap-3">
            <div className="inline-flex min-w-0 items-center gap-2 rounded-lg border border-[#1388ff]/22 bg-[#1388ff]/[0.06] px-3 py-1.5 text-[12.5px] font-semibold text-[#1377df] dark:border-[#3aa0ff]/22 dark:bg-[#3aa0ff]/[0.12] dark:text-[#88c8ff]">
              <Sparkles className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span className="min-w-0 truncate">{t(isPreview ? 'firstRunPreviewBadge' : 'firstRunBadge')}</span>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label={t('firstRunClose')}
              title={t('firstRunClose')}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-300/80 bg-white/72 text-slate-500 transition hover:border-slate-400 hover:text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400 dark:hover:border-white/18 dark:hover:text-slate-200"
            >
              <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
            </button>
          </div>
          <h1 id="initial-setup-title" tabIndex={-1} className="mt-3 text-xl font-semibold leading-tight text-slate-900 outline-none dark:text-white sm:mt-4 sm:text-[22px]">
            {t('firstRunTitle')}
          </h1>
          <p className="mt-2.5 text-sm leading-6 text-slate-500 dark:text-slate-400 sm:text-[15px]">
            {t('firstRunSubtitle')}
          </p>
          {localPrivacyEntry}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:space-y-5 sm:px-7 sm:py-6">
          <div className="space-y-2.5 sm:space-y-3.5">
            <label className={labelClass}>
              {t('theme')}
            </label>
            <div className="grid grid-cols-1 gap-2 sm:gap-2.5 sm:grid-cols-3">
              {themeOptions.map(({ value, icon: Icon, labelKey }) => {
                const isActive = selectedTheme === value
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => handleThemeChange(value)}
                    className={choiceButtonClass(isActive)}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="min-w-0 text-center leading-tight">{t(labelKey)}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-2.5 sm:space-y-3.5">
            <label className={labelClass}>
              {t('language')}
            </label>
            <div className="grid grid-cols-1 gap-2 sm:gap-2.5 min-[440px]:grid-cols-2">
              {(['en', 'zh'] as const).map((lang) => {
                const isActive = form.locale === lang
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => {
                      updateForm({ locale: lang })
                      void applyI18n(lang)
                    }}
                    className={choiceButtonClass(isActive)}
                  >
                    <span className="min-w-0 text-center leading-tight">{lang === 'en' ? 'English' : '简体中文'}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* A04 ChatGPT/Codex 登录面已砍（2026-11-24 #100，业主终裁）：原
              「API Key / ChatGPT 账号」认证方式选择器与账号登录卡随
              codex:auth-* 三通道整体退役；首配向导只余 API Key 流程。 */}
          {activeProvider ? <>
            <div className="space-y-2.5 sm:space-y-3.5">
              <label className={labelClass}>{t('modelProvider')}</label>
              <select
                value={activeProvider.id}
                onChange={(e) => selectModelProvider(e.target.value)}
                className={fieldClass}
              >
                {BUILTIN_MODEL_PROVIDER_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>{preset.name}</option>
                ))}
              </select>
              <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('modelProviderDesc')}</p>
            </div>

            <div className="space-y-2.5 sm:space-y-3.5">
              <label className={labelClass}>{t('apiKey')}</label>
              <div className="relative">
                <input
                  type="text"
                  value={activeProvider.apiKey}
                  onChange={(e) => updateActiveProvider({ apiKey: e.target.value })}
                  placeholder={activeProviderPreset?.apiKeyPlaceholder ?? 'sk-...'}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  style={apiKeyMaskStyle}
                  className={`${fieldClass} pr-12 font-mono placeholder:font-sans`}
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:text-slate-500 dark:hover:bg-white/[0.06] dark:hover:text-slate-300"
                >
                  {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <div className="grid gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-4 py-3 text-[13px] text-slate-500 dark:border-white/10 dark:bg-white/[0.035] dark:text-slate-400 min-[560px]:grid-cols-[1fr_auto] min-[560px]:items-center">
                <p className="min-w-0 leading-6">{t('firstRunBuyApiHint')}</p>
                {activeProvider.id === DEFAULT_MODEL_PROVIDER_ID ? (
                  <button
                    type="button"
                    onClick={handleOpenOfficialApiPage}
                    className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#1388ff]/24 bg-[#1388ff]/[0.06] px-3 py-1.5 text-[12.5px] font-semibold text-[#1377df] transition hover:bg-[#1388ff]/[0.1] dark:border-[#3aa0ff]/22 dark:bg-[#3aa0ff]/[0.12] dark:text-[#88c8ff] dark:hover:bg-[#3aa0ff]/[0.18]"
                  >
                    <span className="min-w-0 text-center leading-tight">{t('firstRunBuyApiAction')}</span>
                    <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="space-y-2.5 sm:space-y-3.5">
              <label className={labelClass}>{t('baseUrl')}</label>
              <input
                type="text"
                value={activeProvider.baseUrl}
                onChange={(e) => updateForm(updateModelProviderBaseUrlPatch(form, activeProvider.id, e.target.value))}
                placeholder={activeProviderPreset?.baseUrl ?? t('baseUrlPlaceholder')}
                className={fieldClass}
              />
            </div>

            <div className="space-y-2.5 sm:space-y-3.5">
              <label className={labelClass}>{t('endpointFormat')}</label>
              <select
                value={activeProvider.endpointFormat || 'chat_completions'}
                onChange={(e) => updateActiveProvider({ endpointFormat: e.target.value })}
                className={fieldClass}
              >
                <option value="chat_completions">{t('endpointFormatChat')}</option>
                <option value="responses">{t('endpointFormatResponses')}</option>
                <option value="messages">{t('endpointFormatMessages')}</option>
              </select>
              <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('endpointFormatDesc')}</p>
            </div>

            <div className="space-y-2.5 sm:space-y-3.5">
              <label className={labelClass}>{t('modelProviderModels')}</label>
              <ModelListPicker
                providerId={activeProvider.id}
                endpointFormat={activeProvider.endpointFormat}
                baseUrl={activeProvider.baseUrl}
                apiKey={activeProvider.apiKey}
                models={activeProvider.models}
                onChange={updateActiveProviderModels}
                t={t}
              />
              <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('modelProviderModelsDesc')}</p>
            </div>

            <div className="space-y-2.5 sm:space-y-3.5">
              <label className={labelClass}>{t('jusciteModel')}</label>
              <select
                value={runtime?.model ?? ''}
                onChange={(e) => updateForm({ agents: jusciteSettingsPatch({ model: e.target.value }) })}
                className={fieldClass}
              >
                {runtime?.model && !activeProvider.models.includes(runtime.model) ? (
                  <option value={runtime.model}>{runtime.model}</option>
                ) : null}
                {activeProvider.models.map((model) => (
                  <option key={model} value={model}>{model}</option>
                ))}
              </select>
              <p className="text-[12.5px] leading-5 text-slate-500 dark:text-slate-400">{t('jusciteModelDesc')}</p>
            </div>
          </> : null}
        </div>

        <div className="shrink-0 space-y-3 border-t border-slate-200/72 bg-white/70 px-5 pb-4 pt-3.5 dark:border-white/10 dark:bg-white/[0.025] sm:space-y-4 sm:px-7 sm:pb-6 sm:pt-4">
          {error && (
            <div className="rounded-xl border border-red-500/18 bg-red-500/[0.08] px-4 py-3 text-[13px] text-red-700 dark:border-red-500/20 dark:bg-red-500/[0.12] dark:text-red-200">
              {error}
            </div>
          )}

          <div className="flex flex-col-reverse gap-3 sm:grid sm:grid-cols-[0.85fr_1fr]">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-11 rounded-xl border border-slate-300/80 bg-white/75 px-4 py-2 text-[15px] font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200 dark:hover:border-white/16 dark:hover:bg-white/[0.06]"
            >
              {t('firstRunClose')}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="min-h-11 rounded-xl bg-[linear-gradient(180deg,#2392ff_0%,#0e7df0_100%)] px-4 py-2 text-[15px] font-semibold text-white shadow-[0_14px_30px_rgba(19,136,255,0.22)] transition hover:opacity-95 disabled:opacity-50 dark:bg-[linear-gradient(180deg,#2c9dff_0%,#1584f6_100%)] dark:shadow-[0_14px_30px_rgba(21,132,246,0.2)]"
            >
              {saving ? t('firstRunSaving') : t('firstRunSave')}
            </button>
          </div>

          <p className="text-center text-[12.5px] leading-6 text-slate-400 dark:text-slate-500">
            {t(isPreview ? 'firstRunPreviewHint' : 'firstRunChangeLater')}
          </p>
        </div>
        </section>
      </div>
    </div>
  )
}
