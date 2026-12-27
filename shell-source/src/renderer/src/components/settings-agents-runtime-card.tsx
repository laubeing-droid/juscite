import type { ReactElement } from 'react'
import {
  DEFAULT_JUSCITE_DATA_DIR,
  DEFAULT_MODEL_PROVIDER_ID,
  defaultModelProviderSettings,
  inferEndpointFormatFromBaseUrl,
  isJusciteRuntimeInsecure,
  type ModelProviderProfileV1
} from '@shared/app-settings'
import { Plus, Trash2 } from 'lucide-react'
import { formatCompactNumber, formatCost } from '../hooks/use-thread-usage'
import { SETTINGS_INPUT_CLASS } from '../lib/ui-constants'
import { SecretInput, SettingsCard, SettingRow, Toggle } from './settings-controls'
import { AdvancedSettingsDisclosure, NumericSettingField, modelContextProfileSummary } from './settings-agents-helpers'

export type TokenEconomySavingsSummary = {
  tokens: number
  costUsd: number
  costCny: number | null
}

export type TokenEconomySavingsState = {
  loading: boolean
  loaded: boolean
  summary: TokenEconomySavingsSummary | null
}

export const TOKEN_ECONOMY_DEFAULTS = {
  enabled: false,
  compressToolDescriptions: true,
  compressToolResults: true,
  conciseResponses: true,
  historyHygiene: {
    maxToolResultLines: 320,
    maxToolResultBytes: 32768,
    maxToolResultTokens: 8000,
    maxToolArgumentStringBytes: 8192,
    maxToolArgumentStringTokens: 2000,
    maxArrayItems: 80
  }
}

const HISTORY_HYGIENE_FIELDS = [
  ['maxToolResultLines', 'jusciteHistoryMaxResultLines', 1, 100000, undefined],
  ['maxToolResultBytes', 'jusciteHistoryMaxResultBytes', 512, 8388608, 1024],
  ['maxToolResultTokens', 'jusciteHistoryMaxResultTokens', 128, 256000, 128],
  ['maxToolArgumentStringBytes', 'jusciteHistoryMaxArgumentBytes', 512, 8388608, 1024],
  ['maxToolArgumentStringTokens', 'jusciteHistoryMaxArgumentTokens', 128, 64000, 128],
  ['maxArrayItems', 'jusciteHistoryMaxArrayItems', 1, 10000, undefined]
] as const

function ModelProviderEditor({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, form, provider: providerFromContext, juscite, update, updateJuscite, showApiKey, setShowApiKey, selectControlClass } = ctx
  const provider = providerFromContext ?? form.provider ?? defaultModelProviderSettings()
  const modelProviders = provider.providers as ModelProviderProfileV1[]
  const activeProviderId = juscite.providerId?.trim() || DEFAULT_MODEL_PROVIDER_ID
  const activeProvider = modelProviders.find((item) => item.id === activeProviderId) ?? modelProviders[0]

  const updateModelProviders = (providers: ModelProviderProfileV1[]): void => {
    const def = providers.find((item) => item.id === DEFAULT_MODEL_PROVIDER_ID)
    update({ provider: { apiKey: def?.apiKey ?? provider.apiKey, baseUrl: def?.baseUrl ?? provider.baseUrl, providers } })
  }
  const updateModelProvider = (id: string, patch: Partial<ModelProviderProfileV1>): void =>
    updateModelProviders(modelProviders.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  const addModelProvider = (): void => {
    let index = modelProviders.length + 1
    const used = new Set(modelProviders.map((item) => item.id))
    while (used.has(`custom-provider-${index}`)) index += 1
    const id = `custom-provider-${index}`
    updateModelProviders([...modelProviders, { id, name: t('modelProviderNewName', { index }), apiKey: '', baseUrl: 'https://api.example.com/v1', endpointFormat: inferEndpointFormatFromBaseUrl('https://api.example.com/v1'), models: [] }])
    updateJuscite({ providerId: id })
  }
  const removeModelProvider = (id: string): void => {
    if (id === DEFAULT_MODEL_PROVIDER_ID) return
    updateModelProviders(modelProviders.filter((item) => item.id !== id))
    if (activeProviderId === id) updateJuscite({ providerId: DEFAULT_MODEL_PROVIDER_ID })
  }

  return (
    <SettingRow
      title={t('jusciteProvider')}
      description={t('jusciteProviderDesc')}
      wideControl
      control={
        <div className="grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
          <div className="space-y-2">
            <select className={selectControlClass} value={activeProvider?.id ?? DEFAULT_MODEL_PROVIDER_ID} onChange={(e) => updateJuscite({ providerId: e.target.value })}>
              {modelProviders.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <button type="button" onClick={addModelProvider} className="inline-flex h-9 items-center gap-2 rounded-full border border-ds-border bg-ds-card px-3 text-[12.5px] font-medium text-ds-muted shadow-sm transition hover:bg-ds-hover hover:text-ds-ink">
              <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />{t('modelProviderAdd')}
            </button>
          </div>
          {activeProvider ? <ActiveProviderFields activeProvider={activeProvider} showApiKey={showApiKey} setShowApiKey={setShowApiKey} selectControlClass={selectControlClass} onUpdate={updateModelProvider} onRemove={removeModelProvider} t={t} /> : null}
        </div>
      }
    />
  )
}

function ActiveProviderFields({
  activeProvider, showApiKey, setShowApiKey, selectControlClass, onUpdate, onRemove, t
}: {
  activeProvider: ModelProviderProfileV1
  showApiKey: boolean
  setShowApiKey: (fn: (v: boolean) => boolean) => void
  selectControlClass: string
  onUpdate: (id: string, patch: Partial<ModelProviderProfileV1>) => void
  onRemove: (id: string) => void
  t: (k: string) => string
}): ReactElement {
  return (
    <div className="grid gap-3 rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_35%,transparent)] p-3">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="grid gap-1.5 text-[12px] font-semibold text-ds-muted">{t('modelProviderName')}
          <input className={`${SETTINGS_INPUT_CLASS} font-normal`} value={activeProvider.name} onChange={(e) => onUpdate(activeProvider.id, { name: e.target.value })} />
        </label>
        <label className="grid gap-1.5 text-[12px] font-semibold text-ds-muted">{t('modelProviderId')}
          <input className="w-full min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] font-normal text-ds-faint shadow-sm" value={activeProvider.id} readOnly />
        </label>
      </div>
      <label className="grid gap-1.5 text-[12px] font-semibold text-ds-muted">{t('modelProviderApiKey')}
        <SecretInput value={activeProvider.apiKey} onChange={(value) => onUpdate(activeProvider.id, { apiKey: value })} visible={showApiKey} onToggleVisibility={() => setShowApiKey((v) => !v)} placeholder={t('jusciteApiKeyPlaceholder')} autoComplete="off" showLabel={t('showSecret')} hideLabel={t('hideSecret')} />
      </label>
      <label className="grid gap-1.5 text-[12px] font-semibold text-ds-muted">{t('modelProviderBaseUrl')}
        <input className={`${SETTINGS_INPUT_CLASS} font-normal`} value={activeProvider.baseUrl} placeholder={t('baseUrlPlaceholder')} onChange={(e) => {
          const nextBaseUrl = e.target.value
          const inferredPrev = inferEndpointFormatFromBaseUrl(activeProvider.baseUrl, activeProvider.id)
          const manual = activeProvider.endpointFormat && activeProvider.endpointFormat !== inferredPrev
          onUpdate(activeProvider.id, { baseUrl: nextBaseUrl, ...(manual ? {} : { endpointFormat: inferEndpointFormatFromBaseUrl(nextBaseUrl, activeProvider.id) }) })
        }} />
      </label>
      <label className="grid gap-1.5 text-[12px] font-semibold text-ds-muted">{t('modelProviderModels')}
        <textarea className="min-h-24 w-full min-w-0 resize-y rounded-xl border border-ds-border bg-ds-card px-3 py-2 font-mono text-[12.5px] font-normal text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]" value={activeProvider.models.join('\n')} placeholder={'deepseek-v4-pro\ndeepseek-flash'} onChange={(e) => onUpdate(activeProvider.id, { models: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} />
      </label>
      <label className="grid gap-1.5 text-[12px] font-semibold text-ds-muted">{t('endpointFormat')}
        <select className={selectControlClass} value={activeProvider.endpointFormat || 'chat_completions'} onChange={(e) => onUpdate(activeProvider.id, { endpointFormat: e.target.value })}>
          <option value="chat_completions">{t('endpointFormatChat')}</option>
          <option value="responses">{t('endpointFormatResponses')}</option>
          <option value="messages">{t('endpointFormatMessages')}</option>
        </select>
      </label>
      {activeProvider.id !== DEFAULT_MODEL_PROVIDER_ID ? (
        <button type="button" onClick={() => onRemove(activeProvider.id)} className="inline-flex h-9 w-fit items-center gap-2 rounded-full border border-red-200/70 bg-red-50 px-3 text-[12.5px] font-medium text-red-700 transition hover:bg-red-100 dark:border-red-900/70 dark:bg-red-950/25 dark:text-red-200 dark:hover:bg-red-950/40">
          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />{t('modelProviderRemove')}
        </button>
      ) : null}
    </div>
  )
}

function AssistantConnectionRows({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, juscite, updateJuscite, sharedApiKey, sharedBaseUrl, showApiKey, setShowApiKey, portError } = ctx
  return (
    <>
      <SettingRow title={t('jusciteApiKey')} description={t('jusciteApiKeyDesc')} control={
        <div className="w-full min-w-0 md:max-w-md">
          <SecretInput value={juscite.apiKey} onChange={(value) => updateJuscite({ apiKey: value })} visible={showApiKey} onToggleVisibility={() => setShowApiKey((v: boolean) => !v)} placeholder={t('jusciteApiKeyPlaceholder')} autoComplete="off" showLabel={t('showSecret')} hideLabel={t('hideSecret')} />
          <p className="mt-2 text-[12px] text-ds-muted">{juscite.apiKey.trim() ? t('jusciteApiKeyOverride') : sharedApiKey.trim() ? t('jusciteApiKeyInherited') : t('jusciteApiKeyMissing')}</p>
        </div>
      } />
      <SettingRow title={t('jusciteBaseUrl')} description={t('jusciteBaseUrlDesc')} control={
        <div className="w-full min-w-0 md:max-w-md">
          <input className={SETTINGS_INPUT_CLASS} value={juscite.baseUrl} placeholder={t('jusciteBaseUrlPlaceholder')} onChange={(e) => updateJuscite({ baseUrl: e.target.value })} />
          <p className="mt-2 text-[12px] text-ds-muted">{juscite.baseUrl.trim() ? t('jusciteBaseUrlOverride', { value: juscite.baseUrl.trim() }) : t('jusciteBaseUrlInherited', { value: sharedBaseUrl.trim() || t('jusciteBaseUrlOfficial') })}</p>
        </div>
      } />
      <SettingRow title={t('port')} description={t('portDesc')} control={
        <div>
          <input type="number" min={1} max={65535} className={`w-28 rounded-xl border bg-ds-card px-3 py-2 text-[14px] text-ds-ink shadow-sm focus:outline-none focus:ring-1 ${portError ? 'border-red-400 focus:ring-red-300' : 'border-ds-border focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]'}`} value={juscite.port} onChange={(e) => updateJuscite({ port: Number(e.target.value) })} />
          {portError ? <p role="alert" className="mt-1 text-[12px] text-red-700 dark:text-red-300">{portError}</p> : null}
        </div>
      } />
      <SettingRow title={t('jusciteBinary')} description={t('jusciteBinaryDesc')} control={<input className={`${SETTINGS_INPUT_CLASS} md:max-w-md`} placeholder={t('jusciteBinaryPlaceholder')} value={juscite.binaryPath} onChange={(e) => updateJuscite({ binaryPath: e.target.value })} />} />
      <SettingRow title={t('jusciteDataDir')} description={t('jusciteDataDirDesc')} control={<input className={`${SETTINGS_INPUT_CLASS} md:max-w-md`} placeholder={DEFAULT_JUSCITE_DATA_DIR} value={juscite.dataDir} onChange={(e) => updateJuscite({ dataDir: e.target.value })} />} />
    </>
  )
}

function TokenEconomyAdvancedBlock({
  ctx, tokenEconomy, updateTokenEconomy
}: {
  ctx: Record<string, any>
  tokenEconomy: typeof TOKEN_ECONOMY_DEFAULTS
  updateTokenEconomy: (patch: Record<string, unknown>) => void
}): ReactElement {
  const { t, juscite, updateJuscite, showRuntimeToken, setShowRuntimeToken } = ctx
  const updateHygiene = (patch: Record<string, unknown>): void =>
    updateTokenEconomy({ historyHygiene: { ...tokenEconomy.historyHygiene, ...patch } })
  const toggleItems = [
    ['compressToolDescriptions', 'jusciteCompressToolDescriptions'],
    ['compressToolResults', 'jusciteCompressToolResults'],
    ['conciseResponses', 'jusciteConciseResponses']
  ] as const

  return (
    <div className="px-3 py-4">
      <AdvancedSettingsDisclosure title={t('jusciteTokenEconomyAdvanced')} description={t('jusciteTokenEconomyAdvancedDesc')}>
        <div className="divide-y divide-ds-border-muted">
          <SettingRow title={t('jusciteTokenEconomyOptions')} description={t('jusciteTokenEconomyOptionsDesc')} wideControl control={
            <div className="grid gap-3 sm:grid-cols-3">
              {toggleItems.map(([key, labelKey]) => (
                <label key={key} className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-muted">
                  <span>{t(labelKey)}</span>
                  <Toggle checked={tokenEconomy[key]} disabled={!tokenEconomy.enabled} onChange={(v) => updateTokenEconomy({ [key]: v })} />
                </label>
              ))}
            </div>
          } />
          <SettingRow title={t('jusciteHistoryHygiene')} description={t('jusciteHistoryHygieneDesc')} wideControl control={
            <div className="grid gap-3 sm:grid-cols-3">
              {HISTORY_HYGIENE_FIELDS.map(([key, labelKey, min, max, step]) => (
                <NumericSettingField key={key} label={t(labelKey)} value={tokenEconomy.historyHygiene[key]} min={min} max={max} step={step} onChange={(v) => updateHygiene({ [key]: v })} />
              ))}
            </div>
          } />
          <SettingRow title={t('runtimeToken')} description={t('runtimeTokenDesc')} control={
            <SecretInput value={juscite.runtimeToken} onChange={(value) => updateJuscite({ runtimeToken: value })} visible={showRuntimeToken} onToggleVisibility={() => setShowRuntimeToken((v: boolean) => !v)} showLabel={t('showSecret')} hideLabel={t('hideSecret')} className="md:max-w-md" />
          } />
          <SettingRow title={t('jusciteInsecure')} description={juscite.runtimeToken.trim() ? t('jusciteInsecureDesc') : t('jusciteInsecureForcedDesc')} control={
            <Toggle checked={isJusciteRuntimeInsecure(juscite)} disabled={!juscite.runtimeToken.trim()} onChange={(v) => updateJuscite({ insecure: v })} />
          } />
        </div>
      </AdvancedSettingsDisclosure>
    </div>
  )
}

export function AgentsBaseCard({
  ctx, tokenEconomy, tokenEconomySavingsState, updateTokenEconomy
}: {
  ctx: Record<string, any>
  tokenEconomy: typeof TOKEN_ECONOMY_DEFAULTS
  tokenEconomySavingsState: TokenEconomySavingsState
  updateTokenEconomy: (patch: Record<string, unknown>) => void
}): ReactElement {
  const { t, form, juscite, updateJuscite, agentsSectionRef } = ctx
  const savings = tokenEconomySavingsState.summary
  const locale = typeof form?.locale === 'string' ? form.locale : undefined
  return (
    <div ref={agentsSectionRef}>
      <SettingsCard title={t('agents')}>
        <SettingRow title={t('autoStart')} description={t('autoStartDesc')} control={<Toggle checked={juscite.autoStart} onChange={(v) => updateJuscite({ autoStart: v })} />} />
        <div className="px-3 py-4">
          <AdvancedSettingsDisclosure title={t('jusciteAssistantAdvanced')} description={t('jusciteAssistantAdvancedDesc')}>
            <div className="divide-y divide-ds-border-muted">
              <ModelProviderEditor ctx={ctx} />
              <AssistantConnectionRows ctx={ctx} />
            </div>
          </AdvancedSettingsDisclosure>
        </div>
        <SettingRow title={t('jusciteTokenEconomy')} description={t('jusciteTokenEconomyDesc')} control={
          <div className="flex min-w-0 flex-col items-start gap-2 sm:items-end">
            <Toggle checked={tokenEconomy.enabled} onChange={(enabled) => updateTokenEconomy({ enabled })} />
            {tokenEconomy.enabled ? (
              <div role="status" className="max-w-full rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1.5 text-[12px] font-medium leading-5 text-emerald-700 dark:text-emerald-200">
                {savings ? <span>{t('jusciteTokenEconomySavings', { tokens: formatCompactNumber(savings.tokens), cost: formatCost(savings.costUsd, locale, savings.costCny) })}</span>
                  : tokenEconomySavingsState.loading ? <span>{t('jusciteTokenEconomySavingsLoading')}</span> : <span>{t('jusciteTokenEconomySavingsEmpty')}</span>}
              </div>
            ) : null}
          </div>
        } />
        <TokenEconomyAdvancedBlock ctx={ctx} tokenEconomy={tokenEconomy} updateTokenEconomy={updateTokenEconomy} />
      </SettingsCard>
    </div>
  )
}

function CompactionAndToolGuardRows({
  t, compaction, tuning, selectControlClass, patchCompaction, patchToolStorm, onMaxStringBytes
}: {
  t: (k: string) => string
  compaction: Record<string, any>
  tuning: Record<string, any>
  selectControlClass: string
  patchCompaction: (p: Record<string, unknown>) => void
  patchToolStorm: (p: Record<string, unknown>) => void
  onMaxStringBytes: (v: number) => void
}): ReactElement {
  return (
    <>
      <SettingRow title={t('jusciteCompactionThresholds')} description={t('jusciteCompactionThresholdsDesc')} wideControl control={
        <div className="grid gap-3 sm:grid-cols-2">
          <NumericSettingField label={t('jusciteCompactionSoftThreshold')} value={compaction.defaultSoftThreshold} min={1024} step={1024} onChange={(v) => patchCompaction({ defaultSoftThreshold: v })} />
          <NumericSettingField label={t('jusciteCompactionHardThreshold')} value={compaction.defaultHardThreshold} min={1024} step={1024} onChange={(v) => patchCompaction({ defaultHardThreshold: v })} />
        </div>
      } />
      <SettingRow title={t('jusciteCompactionSummary')} description={t('jusciteCompactionSummaryDesc')} wideControl control={
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="flex min-w-0 flex-col gap-1.5 text-[12px] font-medium text-ds-muted">{t('jusciteCompactionSummaryMode')}
            <select className={selectControlClass} value={compaction.summaryMode} onChange={(e) => patchCompaction({ summaryMode: e.target.value })}>
              <option value="heuristic">{t('jusciteCompactionSummaryHeuristic')}</option>
              <option value="model">{t('jusciteCompactionSummaryModel')}</option>
            </select>
          </label>
          <NumericSettingField label={t('jusciteCompactionSummaryTimeout')} value={compaction.summaryTimeoutMs} min={1000} max={120000} step={1000} onChange={(v) => patchCompaction({ summaryTimeoutMs: v })} />
          <NumericSettingField label={t('jusciteCompactionSummaryMaxTokens')} value={compaction.summaryMaxTokens} min={64} max={16000} step={64} onChange={(v) => patchCompaction({ summaryMaxTokens: v })} />
          <NumericSettingField label={t('jusciteCompactionSummaryInputBytes')} value={compaction.summaryInputMaxBytes} min={1024} max={8388608} step={1024} onChange={(v) => patchCompaction({ summaryInputMaxBytes: v })} />
        </div>
      } />
      <SettingRow title={t('jusciteToolStorm')} description={t('jusciteToolStormDesc')} control={<Toggle checked={tuning.toolStorm.enabled} onChange={(enabled) => patchToolStorm({ enabled })} />} />
      <SettingRow title={t('jusciteToolStormLimits')} description={t('jusciteToolStormLimitsDesc')} wideControl control={
        <div className="grid gap-3 sm:grid-cols-2">
          <NumericSettingField label={t('jusciteToolStormWindowSize')} value={tuning.toolStorm.windowSize} min={1} max={128} disabled={!tuning.toolStorm.enabled} onChange={(v) => patchToolStorm({ windowSize: v })} />
          <NumericSettingField label={t('jusciteToolStormThreshold')} value={tuning.toolStorm.threshold} min={2} max={128} disabled={!tuning.toolStorm.enabled} onChange={(v) => patchToolStorm({ threshold: v })} />
        </div>
      } />
      <SettingRow title={t('jusciteToolArgumentRepair')} description={t('jusciteToolArgumentRepairDesc')} control={
        <input type="number" min={1024} max={16777216} step={1024} className={`w-40 ${SETTINGS_INPUT_CLASS}`} value={tuning.toolArgumentRepair.maxStringBytes} onChange={(e) => onMaxStringBytes(Number(e.target.value))} />
      } />
    </>
  )
}

export function AgentsAdvancedCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { t, juscite, updateJuscite, selectControlClass } = ctx
  const storage = juscite.storage ?? { backend: 'hybrid', sqlitePath: '' }
  const compaction = juscite.contextCompaction ?? { defaultSoftThreshold: 16000, defaultHardThreshold: 24000, summaryMode: 'heuristic', summaryTimeoutMs: 15000, summaryMaxTokens: 1200, summaryInputMaxBytes: 98304 }
  const tuning = juscite.runtimeTuning ?? { toolStorm: { enabled: true, windowSize: 8, threshold: 3 }, toolArgumentRepair: { maxStringBytes: 524288 } }
  const profile = modelContextProfileSummary({ model: juscite.model, fallbackSoftThreshold: compaction.defaultSoftThreshold, fallbackHardThreshold: compaction.defaultHardThreshold })
  const patchStorage = (patch: Record<string, unknown>): void => updateJuscite({ storage: { ...storage, ...patch } })
  const patchCompaction = (patch: Record<string, unknown>): void => updateJuscite({ contextCompaction: { ...compaction, ...patch } })
  const patchToolStorm = (patch: Record<string, unknown>): void => updateJuscite({ runtimeTuning: { ...tuning, toolStorm: { ...tuning.toolStorm, ...patch } } })

  return (
    <div className="mt-6">
      <SettingsCard title={t('jusciteAdvanced')}>
        <div className="px-3 py-4">
          <AdvancedSettingsDisclosure title={t('jusciteAdvancedDetails')} description={t('jusciteAdvancedDetailsDesc')}>
            <div className="divide-y divide-ds-border-muted">
              <SettingRow title={t('jusciteModelContextProfile')} description={t('jusciteModelContextProfileDesc')} wideControl control={
                <div className="grid gap-3 sm:grid-cols-4">
                  {[[t('jusciteModelContextModel'), profile.modelLabel, t(profile.sourceLabelKey)], [t('jusciteModelContextWindow'), profile.contextWindowLabel, ''], [t('jusciteModelContextSoft'), profile.softThresholdLabel, ''], [t('jusciteModelContextHard'), profile.hardThresholdLabel, '']].map(([title, value, sub]) => (
                    <div key={title} className="min-w-0 rounded-xl border border-ds-border-muted bg-ds-card px-3 py-2">
                      <div className="text-[11px] font-medium uppercase text-ds-faint">{title}</div>
                      <div className="mt-1 truncate text-[13px] font-semibold text-ds-ink">{value}</div>
                      {sub ? <div className="mt-1 text-[11px] leading-4 text-ds-muted">{sub}</div> : null}
                    </div>
                  ))}
                </div>
              } />
              <SettingRow title={t('jusciteStorageBackend')} description={t('jusciteStorageBackendDesc')} control={
                <select className={selectControlClass} value={storage.backend} onChange={(e) => patchStorage({ backend: e.target.value })}>
                  <option value="hybrid">{t('jusciteStorageHybrid')}</option><option value="file">{t('jusciteStorageFile')}</option>
                </select>
              } />
              <SettingRow title={t('jusciteStorageSqlitePath')} description={t('jusciteStorageSqlitePathDesc')} control={
                <input className={`${SETTINGS_INPUT_CLASS} md:max-w-md`} value={storage.sqlitePath} disabled={storage.backend !== 'hybrid'} placeholder={t('jusciteStorageSqlitePathPlaceholder')} onChange={(e) => patchStorage({ sqlitePath: e.target.value })} />
              } />
              <CompactionAndToolGuardRows t={t} compaction={compaction} tuning={tuning} selectControlClass={selectControlClass} patchCompaction={patchCompaction} patchToolStorm={patchToolStorm} onMaxStringBytes={(v) => updateJuscite({ runtimeTuning: { ...tuning, toolArgumentRepair: { ...tuning.toolArgumentRepair, maxStringBytes: v } } })} />
            </div>
          </AdvancedSettingsDisclosure>
        </div>
      </SettingsCard>
    </div>
  )
}
