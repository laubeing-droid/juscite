import { type ReactElement } from 'react'
import {
  BUILTIN_MODEL_PROVIDER_PRESETS,
  getBuiltinModelProviderPreset,
  resolveActiveModelProviderProfile
} from '@shared/app-settings'
import {
  SettingsCard,
  SettingRow,
  SecretInput
} from './settings-controls'
import { ModelListPicker } from './settings-model-list-picker'
import {
  selectModelProviderPatch,
  updateModelProviderBaseUrlPatch,
  updateModelProviderProfilePatch
} from './settings-utils'

/**
 * Model configuration: the active provider, its credentials/endpoint/protocol/
 * model list, and the model used by the composer. Centralizes everything
 * model-related that used to live split across "通用" and "AI 助手".
 *
 * A04 ChatGPT/Codex 登录面已砍（2026-11-24 #100，业主终裁）：原「认证方式
 * API Key vs ChatGPT 账号」选择器、登录/刷新/退出按钮、账号状态与 GPT 额度
 * 显示随 codex:auth-* 三通道整体退役；本段只余 API Key 模式（模型/提供方
 * 选择 = A03 面，不动）。
 *
 * #132（#165 S2）：生效厂商 profile 读唯一归属来源 resolveActiveModelProvider
 * Profile（显式 providerId 优先；缺省跟随旧顶层键值对的端点归属厂商）——
 * 与 InitialSetupDialog、运行时凭据解析共用同一判定，不再各自默认回退。
 */
export function ModelSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const {
    t,
    form,
    juscite,
    update,
    updateJuscite,
    showApiKey,
    setShowApiKey,
    selectControlClass
  } = ctx

  const activeProvider = resolveActiveModelProviderProfile(form)
  const activeProviderId = activeProvider.id
  const activeProviderPreset = getBuiltinModelProviderPreset(activeProvider.id)

  const updateActiveProviderProfile = (patch: Partial<typeof activeProvider>): void => {
    update(updateModelProviderProfilePatch(form, activeProvider.id, patch))
  }
  const selectModelProvider = (providerId: string): void => {
    update(selectModelProviderPatch(form, providerId))
  }

  return (
    <div className="mx-auto max-w-3xl">
      <SettingsCard title={t('sectionModelConfig')}>
        {/* Provider */}
        <SettingRow
          title={t('modelProvider')}
          description={t('modelProviderDesc')}
          control={
            <div className="w-full min-w-0 md:max-w-md">
              <select
                className={selectControlClass}
                value={activeProvider.id}
                onChange={(e) => selectModelProvider(e.target.value)}
              >
                {BUILTIN_MODEL_PROVIDER_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {BUILTIN_MODEL_PROVIDER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => selectModelProvider(preset.id)}
                    className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition ${
                      activeProvider.id === preset.id
                        ? 'border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_10%,transparent)] text-accent'
                        : 'border-ds-border bg-ds-card text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
                    }`}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>
          }
        />

        {/* API key + base URL + protocol */}
        <SettingRow
          title={t('apiKey')}
          description={t('apiKeySharedDesc')}
          control={
            <SecretInput
              value={activeProvider.apiKey}
              onChange={(value) => updateActiveProviderProfile({ apiKey: value })}
              visible={showApiKey}
              onToggleVisibility={() => setShowApiKey((value: boolean) => !value)}
              placeholder={activeProviderPreset?.apiKeyPlaceholder ?? 'sk-...'}
              autoComplete="off"
              showLabel={t('showSecret')}
              hideLabel={t('hideSecret')}
              className="md:max-w-md"
            />
          }
        />
        <SettingRow
          title={t('baseUrl')}
          description={t('baseUrlSharedDesc')}
          control={
            <input
              className="w-full min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)] md:max-w-md"
              placeholder={t('baseUrlPlaceholder')}
              value={activeProvider.baseUrl}
              onChange={(e) => {
                update(updateModelProviderBaseUrlPatch(form, activeProvider.id, e.target.value))
              }}
            />
          }
        />
        <SettingRow
          title={t('endpointFormat')}
          description={t('endpointFormatDesc')}
          control={
            <select
              className={selectControlClass}
              value={activeProvider.endpointFormat || 'chat_completions'}
              onChange={(e) => updateActiveProviderProfile({ endpointFormat: e.target.value })}
            >
              <option value="chat_completions">{t('endpointFormatChat')}</option>
              <option value="responses">{t('endpointFormatResponses')}</option>
              <option value="messages">{t('endpointFormatMessages')}</option>
            </select>
          }
        />

        {/* Model list */}
        <SettingRow
          title={t('modelProviderModels')}
          description={t('modelProviderModelsDesc')}
          control={
            <ModelListPicker
              providerId={activeProvider.id}
              endpointFormat={activeProvider.endpointFormat}
              baseUrl={activeProvider.baseUrl}
              apiKey={activeProvider.apiKey}
              models={activeProvider.models}
              onChange={(models) => updateActiveProviderProfile({ models })}
              t={t}
            />
          }
        />

        {/* Current model (composer) */}
        <SettingRow title="图像输入" description="仅在此厂商所选模型确实支持图片时开启。默认关闭；图片仍需单独确认发送，隐私保护开启时不向远程模型发送。" control={
          <label className="flex items-center gap-2 text-[13px] text-ds-ink"><input type="checkbox" checked={activeProvider.imageInput === true} onChange={event => updateActiveProviderProfile({ imageInput: event.target.checked })} />允许此厂商模型接收图片</label>
        } />
        <SettingRow
          title={t('jusciteModel')}
          description={t('jusciteModelDesc')}
          control={
            <input
              className="w-full min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)] md:max-w-md"
              value={juscite.model}
              onChange={(e) => updateJuscite({ model: e.target.value })}
            />
          }
        />
      </SettingsCard>
    </div>
  )
}
