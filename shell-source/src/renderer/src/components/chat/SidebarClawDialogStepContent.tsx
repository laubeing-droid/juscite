import type { ReactElement } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { AlertCircle, CheckCircle2, Loader2, QrCode, RadioTower } from 'lucide-react'
import {
  CLAW_AGENT_TABS,
  clawConnectionHintKey,
  clawConnectionModeLabelKey,
  clawCredentialLabelKey,
  clawInstallTargetLabel,
  clawPayloadQrTitleKey
} from './SidebarClawDialogHelpers'
import { ClawAdvancedSettingsDisclosure, ClawSwitchToggle } from './SidebarClawDialogAdvancedStep'

const FIELD_CLASS =
  'mt-1.5 w-full rounded-xl border border-ds-border bg-ds-card px-3 py-2.5 text-[13px] text-ds-ink outline-none transition focus:border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)]'

function ClawDefaultsStep({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const {
    agentProfile, channelEnabled, channelModel, channelWorkspaceRoot,
    defaultWorkspacePreview, officialInstallTarget, setChannelEnabled,
    setChannelModel, setChannelWorkspaceRoot, t, updateAgentProfile
  } = ctx
  return (
    <div className="mt-5 space-y-4">
      <div className="rounded-[24px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] p-5">
        <div className="text-[13px] font-semibold text-ds-ink">{t('clawAddImProfileBasics')}</div>
        <p className="mt-1 text-[12.5px] leading-5 text-ds-faint">{t('clawAddImProfileBasicsDesc')}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block min-w-0">
            <span className="text-[12px] font-semibold text-ds-muted">{t('clawAddImAgentName')}</span>
            <input
              value={agentProfile.name}
              onChange={(e) => updateAgentProfile({ name: e.target.value })}
              placeholder={t('clawAddImAgentNamePlaceholder', { provider: clawInstallTargetLabel(t, officialInstallTarget) })}
              className={FIELD_CLASS}
            />
          </label>
          <label className="block min-w-0">
            <span className="text-[12px] font-semibold text-ds-muted">{t('clawAddImAgentDescription')}</span>
            <input value={agentProfile.description} onChange={(e) => updateAgentProfile({ description: e.target.value })} placeholder={t('clawAddImAgentDescriptionPlaceholder')} className={FIELD_CLASS} />
          </label>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block min-w-0">
            <span className="text-[12px] font-semibold text-ds-muted">{t('clawModel')}</span>
            <select value={channelModel} onChange={(e) => setChannelModel(e.target.value)} className={FIELD_CLASS}>
              <option value="auto">auto</option>
              <option value="deepseek-v4-pro">deepseek-v4-pro</option>
              <option value="deepseek-flash">deepseek-flash</option>
            </select>
          </label>
          <ClawSwitchToggle
            label={t('clawImConnectionEnabled')}
            checked={channelEnabled}
            enabledText={t('clawImEnabled')}
            disabledText={t('clawImDisabled')}
            onToggle={() => setChannelEnabled((value: boolean) => !value)}
          />
        </div>
        <label className="mt-4 block min-w-0">
          <span className="text-[12px] font-semibold text-ds-muted">{t('clawWorkspaceOverride')}</span>
          <input value={channelWorkspaceRoot} onChange={(e) => setChannelWorkspaceRoot(e.target.value)} placeholder={t('clawWorkspaceOverrideHint')} className={FIELD_CLASS} />
          <span className="mt-1.5 block text-[12px] leading-5 text-ds-faint">{t('clawWorkspaceOverrideDesc')}</span>
          <span className="mt-1 block break-all rounded-xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_55%,transparent)] px-3 py-2 font-mono text-[11.5px] leading-5 text-ds-muted" title={defaultWorkspacePreview}>
            {defaultWorkspacePreview}
          </span>
        </label>
      </div>
    </div>
  )
}

function ClawPromptStep({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { agentProfile, t, updateAgentProfile } = ctx
  return (
    <div className="mt-5 space-y-4">
      <div className="rounded-[24px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] p-5">
        <div className="text-[13px] font-semibold text-ds-ink">{t('clawAddImPersonaTitle')}</div>
        <p className="mt-1 text-[12.5px] leading-5 text-ds-faint">{t('clawAddImPersonaDesc')}</p>
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {CLAW_AGENT_TABS.map((tab) => (
            <label key={tab.id} className="block rounded-2xl border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_80%,transparent)] p-4">
              <span className="block text-[13px] font-semibold text-ds-ink">{t(tab.labelKey)}</span>
              <span className="mt-1 block text-[12.5px] leading-5 text-ds-faint">{t(tab.helperKey)}</span>
              <textarea
                value={agentProfile[tab.id]}
                onChange={(e) => updateAgentProfile({ [tab.id]: e.target.value })}
                placeholder={t(tab.placeholderKey)}
                className="mt-3 min-h-[170px] w-full resize-y rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_50%,transparent)] px-4 py-3 text-[13px] leading-6 text-ds-ink outline-none transition focus:border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)]"
              />
            </label>
          ))}
        </div>
      </div>
    </div>
  )
}

function ClawConnectionGuideCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { effectiveProvider, officialInstallTarget, requiresOfficialInstall, selectedCredentialHints, selectedOption, setOfficialInstallTarget, t } = ctx
  const installTargets = effectiveProvider === 'weixin' ? (['weixin'] as const) : (['feishu', 'lark'] as const)
  return (
    <div className="rounded-[24px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] p-5">
      <div className="text-[13px] font-semibold text-ds-ink">{t('clawAddImConnectionMethod')}</div>
      <p className="mt-1 text-[12.5px] leading-5 text-ds-faint">{t(clawConnectionHintKey(selectedOption.connectionMode))}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <span className="rounded-full border border-ds-border bg-ds-card px-2.5 py-1 text-[11.5px] font-semibold text-ds-muted">
          {t(clawConnectionModeLabelKey(selectedOption.connectionMode))}
        </span>
        {selectedCredentialHints.map((hint: string) => (
          <span key={hint} className="rounded-full bg-ds-card px-2.5 py-1 font-mono text-[11.5px] text-ds-muted">
            {t(clawCredentialLabelKey(hint))}
          </span>
        ))}
      </div>
      {requiresOfficialInstall ? (
        <div className="mt-4">
          <div className="text-[12px] font-semibold text-ds-muted">{t('clawAddImInstallTarget')}</div>
          <p className="mt-1 text-[12px] leading-5 text-ds-faint">{t('clawAddImInstallTargetHint')}</p>
          <div className="mt-2 inline-flex rounded-xl border border-ds-border bg-ds-card p-1">
            {installTargets.map((target) => (
              <button
                key={target}
                type="button"
                aria-pressed={officialInstallTarget === target}
                onClick={() => setOfficialInstallTarget(target)}
                className={`rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition ${
                  officialInstallTarget === target ? 'bg-[color-mix(in_srgb,var(--ds-accent)_12%,transparent)] text-accent' : 'text-ds-faint hover:bg-ds-hover hover:text-ds-ink'
                }`}
              >
                {clawInstallTargetLabel(t, target)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <ol className="mt-4 grid gap-2">
        {selectedOption.guideStepKeys.map((stepKey: string, index: number) => (
          <li key={stepKey} className="flex gap-2 text-[12.5px] leading-5 text-ds-muted">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ds-card text-[11px] font-semibold text-ds-faint">{index + 1}</span>
            <span className="min-w-0 break-words">{t(stepKey)}</span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex items-start gap-2 rounded-xl bg-ds-subtle px-3 py-2 text-[12px] leading-5 text-ds-faint">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
        <span>{requiresOfficialInstall ? t('clawAddImOfficialBindingHint') : t('clawAddImPayloadHint')}</span>
      </div>
    </div>
  )
}

function ClawQrPanel({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { installQr, qrValue, requiresOfficialInstall, selectedOption, startOfficialInstallQr, t } = ctx
  const qrValueIsImage = typeof qrValue === 'string' && qrValue.startsWith('data:image/')
  return (
    <div className="flex flex-col items-center justify-center rounded-[24px] border border-dashed border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] p-5">
      {!requiresOfficialInstall ? (
        <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ds-subtle text-accent"><RadioTower className="h-5 w-5" strokeWidth={1.8} /></span>
          <div className="text-[13px] font-semibold text-ds-ink">{t('clawAddImRelayOnlyTitle')}</div>
          <p className="max-w-[210px] text-[12px] leading-5 text-ds-faint">{t('clawAddImRelayOnlyHint')}</p>
        </div>
      ) : null}
      {requiresOfficialInstall && installQr.status === 'idle' ? (
        <button type="button" onClick={() => void startOfficialInstallQr()} className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-ds-userbubble px-4 py-2.5 text-[13px] font-semibold text-ds-userbubbleFg shadow-sm transition hover:opacity-90">
          <QrCode className="h-4 w-4" strokeWidth={1.9} />{t('clawAddImGenerateOfficialQr')}
        </button>
      ) : null}
      {requiresOfficialInstall && installQr.status === 'loading' ? (
        <div role="status" className="flex min-h-[220px] flex-col items-center justify-center gap-2 text-ds-faint">
          <Loader2 className="h-6 w-6 animate-spin" strokeWidth={2} /><span className="text-[12px]">{t('clawAddImGeneratingOfficialQr')}</span>
        </div>
      ) : null}
      {requiresOfficialInstall && installQr.url && installQr.status !== 'loading' ? (
        <div className="rounded-2xl bg-white p-4 shadow-sm">
          {qrValueIsImage ? <img src={qrValue} alt={t('clawAddImOfficialQrTitle')} className="h-48 w-48 object-contain" /> : <QRCodeSVG value={qrValue} size={192} marginSize={1} />}
        </div>
      ) : null}
      {requiresOfficialInstall ? <div className="mt-4 text-center text-[12px] font-medium text-ds-muted">{t(clawPayloadQrTitleKey(selectedOption.connectionMode))}</div> : null}
      {requiresOfficialInstall && installQr.status === 'showing' ? (
        <div role="status" className="mt-1 grid justify-items-center gap-1 text-center text-[11.5px] text-ds-faint">
          <span>{t('clawAddImOfficialQrTimeLeft', { seconds: installQr.timeLeft })}</span>
          {installQr.userCode ? <span className="font-mono text-ds-muted">{t('connectPhoneUserCode', { code: installQr.userCode })}</span> : null}
          <span>{t('connectPhoneAutoBindHint')}</span>
        </div>
      ) : null}
      {requiresOfficialInstall && installQr.status === 'success' ? (
        <div role="status" className="mt-2 flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11.5px] font-medium text-emerald-600 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.9} />已配对。请在集成页绑定会话并启用。
        </div>
      ) : null}
      {requiresOfficialInstall && installQr.status === 'error' ? (
        <div role="alert" className="mt-3 grid justify-items-center gap-2">
          <div className="max-w-[220px] text-center text-[11.5px] leading-4 text-red-600 dark:text-red-300">{installQr.error || t('clawAddImOfficialQrFailed')}</div>
          <button type="button" onClick={() => void startOfficialInstallQr()} className="rounded-lg border border-ds-border bg-ds-card px-2.5 py-1.5 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">{t('clawAddImOfficialQrRetry')}</button>
        </div>
      ) : null}
    </div>
  )
}

export function ClawStepContent({ ctx }: { ctx: Record<string, any> }): ReactElement {
  if (ctx.activeStep === 'defaults') return <ClawDefaultsStep ctx={ctx} />
  if (ctx.activeStep === 'prompt') return <ClawPromptStep ctx={ctx} />
  return (
    <div className="mt-5 space-y-4">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <ClawConnectionGuideCard ctx={ctx} />
        <ClawQrPanel ctx={ctx} />
      </div>
      <ClawAdvancedSettingsDisclosure ctx={ctx} />
    </div>
  )
}
