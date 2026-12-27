import type { ReactElement } from 'react'
import {
  DEFAULT_WRITE_INLINE_COMPLETION_BASE_URL,
  DEFAULT_WRITE_INLINE_COMPLETION_MODEL,
  WRITE_INLINE_COMPLETION_MODEL_IDS
} from '@shared/app-settings'
import { PencilLine } from 'lucide-react'
import { SETTINGS_BUTTON_CLASS, SETTINGS_INPUT_CLASS } from '../lib/ui-constants'
import { SecretInput, SettingsCard, SettingRow, Toggle } from './settings-controls'

function WriteWorkspaceCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, form, update, showApiKey, setShowApiKey, pickWriteWorkspace, resetWriteWorkspaceToDefault, writeWorkspacePickerError, writeInlineApiKeyInherited, effectiveWriteInlineApiKey } = ctx
  return (
    <SettingsCard title={t('sectionWrite')}>
      <SettingRow title={t('writeWorkspaceRoot')} description={t('writeWorkspaceRootDesc')} control={
        <div className="w-full min-w-[200px] md:max-w-xl">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input className={SETTINGS_INPUT_CLASS} value={form.write.defaultWorkspaceRoot} placeholder={t('writeWorkspaceRootPlaceholder')} onChange={(e) => update({ write: { defaultWorkspaceRoot: e.target.value, activeWorkspaceRoot: e.target.value, workspaces: [e.target.value, ...form.write.workspaces] } })} />
            <button type="button" onClick={resetWriteWorkspaceToDefault} className={SETTINGS_BUTTON_CLASS}>{t('restoreWorkspaceDefault')}</button>
            <button type="button" onClick={() => void pickWriteWorkspace()} className={SETTINGS_BUTTON_CLASS}>{t('browse')}</button>
          </div>
          {writeWorkspacePickerError ? <p role="alert" className="mt-2 text-[13px] leading-5 text-amber-700 dark:text-amber-300">{writeWorkspacePickerError}</p> : null}
        </div>
      } />
      <SettingRow title={t('writeInlineCompletionApiKey')} description={t('writeInlineCompletionApiKeyDesc')} control={
        <div className="w-full min-w-0 md:max-w-md">
          <SecretInput value={form.write.inlineCompletion.apiKey} onChange={(value) => update({ write: { inlineCompletion: { apiKey: value } } })} visible={showApiKey} onToggleVisibility={() => setShowApiKey((value: boolean) => !value)} placeholder={t('writeInlineCompletionApiKeyPlaceholder')} autoComplete="off" showLabel={t('showSecret')} hideLabel={t('hideSecret')} />
          <p className="mt-2 text-[12px] text-ds-muted">{writeInlineApiKeyInherited ? (effectiveWriteInlineApiKey ? t('writeInlineCompletionApiKeyInherited') : t('writeInlineCompletionApiKeyMissing')) : t('writeInlineCompletionApiKeyOverride')}</p>
        </div>
      } />
    </SettingsCard>
  )
}

function WriteInlineEndpointRows({
  t, ic, writeInlineBaseUrlInherited, effectiveWriteInlineBaseUrl, writeInlineModelInherited, effectiveWriteInlineModel, patchInline
}: {
  t: (key: string, opts?: Record<string, unknown>) => string
  ic: Record<string, any>
  writeInlineBaseUrlInherited: boolean
  effectiveWriteInlineBaseUrl: string
  writeInlineModelInherited: boolean
  effectiveWriteInlineModel: string
  patchInline: (patch: Record<string, unknown>) => void
}): ReactElement {
  return (
    <>
      <SettingRow title={t('writeInlineCompletionBaseUrl')} description={t('writeInlineCompletionBaseUrlDesc')} control={
        <div className="w-full min-w-0 md:max-w-md">
          <input className={SETTINGS_INPUT_CLASS} value={ic.baseUrl} placeholder={DEFAULT_WRITE_INLINE_COMPLETION_BASE_URL} onChange={(e) => patchInline({ baseUrl: e.target.value })} />
          <p className="mt-2 text-[12px] text-ds-muted">{t(writeInlineBaseUrlInherited ? 'writeInlineCompletionBaseUrlInherited' : 'writeInlineCompletionBaseUrlOverride', { value: effectiveWriteInlineBaseUrl })}</p>
        </div>
      } />
      <SettingRow title={t('writeInlineCompletionModel')} description={t('writeInlineCompletionModelDesc')} control={
        <div className="w-full min-w-0 md:max-w-md">
          <input list="write-inline-completion-model-options" className={SETTINGS_INPUT_CLASS} value={writeInlineModelInherited ? '' : ic.model} placeholder={t('writeInlineCompletionModelPlaceholder')} onChange={(e) => { const value = e.target.value.trim(); patchInline({ inheritModel: !value, model: value || DEFAULT_WRITE_INLINE_COMPLETION_MODEL }) }} />
          <datalist id="write-inline-completion-model-options">
            {WRITE_INLINE_COMPLETION_MODEL_IDS.map((model) => <option key={model} value={model} label={t(model === DEFAULT_WRITE_INLINE_COMPLETION_MODEL ? 'writeInlineCompletionModelFlash' : 'writeInlineCompletionModelPro')} />)}
          </datalist>
          <p className="mt-2 text-[12px] text-ds-muted">{t(writeInlineModelInherited ? 'writeInlineCompletionModelInherited' : 'writeInlineCompletionModelOverride', { value: effectiveWriteInlineModel })}</p>
        </div>
      } />
    </>
  )
}

function WriteInlineTimingRows({ t, ic, selectControlClass, patchInline }: { t: (key: string) => string; ic: Record<string, any>; selectControlClass: string; patchInline: (patch: Record<string, unknown>) => void }): ReactElement {
  return (
    <>
      <SettingRow title={t('writeInlineCompletionDebounce')} description={t('writeInlineCompletionDebounceDesc')} control={
        <select className={selectControlClass} value={ic.debounceMs} onChange={(e) => patchInline({ debounceMs: Number(e.target.value) })}>
          <option value={300}>{t('writeInlineCompletionDelayFast')}</option>
          <option value={650}>{t('writeInlineCompletionDelayBalanced')}</option>
          <option value={1000}>{t('writeInlineCompletionDelayCalm')}</option>
          <option value={1500}>{t('writeInlineCompletionDelaySlow')}</option>
        </select>
      } />
      <SettingRow title={t('writeInlineCompletionThreshold')} description={t('writeInlineCompletionThresholdDesc')} control={
        <select className={selectControlClass} value={ic.minAcceptScore} onChange={(e) => patchInline({ minAcceptScore: Number(e.target.value) })}>
          <option value={0.38}>{t('writeInlineCompletionThresholdCreative')}</option>
          <option value={0.52}>{t('writeInlineCompletionThresholdBalanced')}</option>
          <option value={0.68}>{t('writeInlineCompletionThresholdStrict')}</option>
          <option value={0.82}>{t('writeInlineCompletionThresholdVeryStrict')}</option>
        </select>
      } />
      <SettingRow title={t('writeInlineLongCompletion')} description={t('writeInlineLongCompletionDesc')} control={<Toggle checked={ic.longCompletionEnabled} onChange={(longCompletionEnabled) => patchInline({ longCompletionEnabled })} />} />
    </>
  )
}

function WriteInlineCompletionCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, form, update, selectControlClass, writeInlineBaseUrlInherited, effectiveWriteInlineBaseUrl, writeInlineModelInherited, effectiveWriteInlineModel } = ctx
  const ic = form.write.inlineCompletion
  const patchInline = (patch: Record<string, unknown>): void => update({ write: { inlineCompletion: patch } })
  return (
    <SettingsCard title={t('writeInlineCompletion')} className="mt-5">
      <SettingRow title={t('writeInlineCompletionEnabled')} description={t('writeInlineCompletionEnabledDesc')} control={<Toggle checked={ic.enabled} onChange={(enabled) => patchInline({ enabled })} />} />
      <SettingRow title={t('writeInlineCompletionRetrieval')} description={t('writeInlineCompletionRetrievalDesc')} control={<Toggle checked={ic.retrievalEnabled} onChange={(retrievalEnabled) => patchInline({ retrievalEnabled })} />} />
      <WriteInlineEndpointRows t={t} ic={ic} writeInlineBaseUrlInherited={writeInlineBaseUrlInherited} effectiveWriteInlineBaseUrl={effectiveWriteInlineBaseUrl} writeInlineModelInherited={writeInlineModelInherited} effectiveWriteInlineModel={effectiveWriteInlineModel} patchInline={patchInline} />
      <WriteInlineTimingRows t={t} ic={ic} selectControlClass={selectControlClass} patchInline={patchInline} />
      <div className="px-3 py-3 text-[12.5px] leading-5 text-ds-muted">{t('writeInlineCompletionApiNote')}</div>
    </SettingsCard>
  )
}

export function WriteSettingsSection({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, setWriteDebugModalOpen, loadWriteDebugEntries } = ctx
  return (
    <>
      <WriteWorkspaceCard ctx={ctx} />
      <WriteInlineCompletionCard ctx={ctx} />
      <SettingsCard title={t('writeDebugLogTitle')} className="mt-5">
        <SettingRow title={t('writeDebugLogOpen')} description={t('writeDebugLogDesc')} control={
          <button type="button" onClick={() => { setWriteDebugModalOpen(true); void loadWriteDebugEntries() }} className="inline-flex items-center gap-2 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">
            <PencilLine className="h-4 w-4" strokeWidth={1.75} />{t('writeDebugLogOpenButton')}
          </button>
        } />
      </SettingsCard>
    </>
  )
}
