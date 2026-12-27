import type { ReactElement } from 'react'
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Copy, Eye, EyeOff } from 'lucide-react'
import type { ClawRunMode } from '@shared/app-settings'

const FIELD_CLASS =
  'mt-1.5 w-full rounded-xl border border-ds-border bg-ds-card px-3 py-2.5 text-[13px] text-ds-ink outline-none transition focus:border-[color-mix(in_srgb,var(--ds-accent)_60%,transparent)]'

export function ClawSwitchToggle({
  label,
  checked,
  enabledText,
  disabledText,
  onToggle
}: {
  label: string
  checked: boolean
  enabledText: string
  disabledText: string
  onToggle: () => void
}): ReactElement {
  return (
    <label className="block min-w-0">
      <span className="text-[12px] font-semibold text-ds-muted">{label}</span>
      <div className="mt-1.5 flex min-h-[46px] items-center justify-between rounded-xl border border-ds-border bg-ds-card px-3 text-[13px] text-ds-ink">
        <span>{checked ? enabledText : disabledText}</span>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          onClick={onToggle}
          className={`relative h-6 w-11 rounded-full transition ${
            checked ? 'bg-[color-mix(in_srgb,var(--ds-accent)_80%,transparent)]' : 'bg-ds-border'
          }`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition ${checked ? 'left-[22px]' : 'left-0.5'}`} />
        </button>
      </div>
    </label>
  )
}

function WebhookConfigCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const {
    imEnabled, imPath, imPort, responseTimeoutSec, runMode, secret, showSecret,
    setEndpoint, setImEnabled, setImPath, setImPort, setResponseTimeoutSec, setRunMode, setSecret, setShowSecret, t
  } = ctx
  const syncEndpoint = (port: number, path: string): void => setEndpoint(`http://127.0.0.1:${port}${path.startsWith('/') ? path : `/${path}`}`)

  return (
    <div className="rounded-[20px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_70%,transparent)] p-4">
      <div className="text-[13px] font-semibold text-ds-ink">{t('clawImWebhook')}</div>
      <p className="mt-1 text-[12.5px] leading-5 text-ds-faint">{t('clawWebhookEnabledDesc')}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <ClawSwitchToggle label={t('clawWebhookEnabled')} checked={imEnabled} enabledText={t('clawImEnabled')} disabledText={t('clawImDisabled')} onToggle={() => setImEnabled((v: boolean) => !v)} />
        <label className="block min-w-0">
          <span className="text-[12px] font-semibold text-ds-muted">{t('clawRunMode')}</span>
          <select value={runMode} onChange={(e) => setRunMode(e.target.value as ClawRunMode)} className={FIELD_CLASS}>
            <option value="agent">agent</option><option value="plan">plan</option>
          </select>
        </label>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className="text-[12px] font-semibold text-ds-muted">{t('clawWebhookPort')}</span>
          <input type="number" min={1024} max={65535} value={imPort} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) { setImPort(v); syncEndpoint(v, imPath) } }} className={FIELD_CLASS} />
        </label>
        <label className="block min-w-0">
          <span className="text-[12px] font-semibold text-ds-muted">{t('clawWebhookPath')}</span>
          <input value={imPath} onChange={(e) => { setImPath(e.target.value); syncEndpoint(imPort, e.target.value) }} className={FIELD_CLASS} />
        </label>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <label className="block min-w-0">
          <span className="text-[12px] font-semibold text-ds-muted">{t('clawResponseTimeout')}</span>
          <input type="number" min={5} max={600} value={responseTimeoutSec} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setResponseTimeoutSec(v) }} className={FIELD_CLASS} />
        </label>
        <label className="block min-w-0">
          <span className="text-[12px] font-semibold text-ds-muted">{t('clawWebhookSecret')}</span>
          <div className="mt-1.5 flex items-center rounded-xl border border-ds-border bg-ds-card">
            <input type={showSecret ? 'text' : 'password'} value={secret} onChange={(e) => setSecret(e.target.value)} className="w-full bg-transparent px-3 py-2.5 text-[13px] text-ds-ink outline-none" />
            <button type="button" onClick={() => setShowSecret((v: boolean) => !v)} className="mr-2 rounded-md p-1 text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label={showSecret ? t('hideSecret') : t('showSecret')} title={showSecret ? t('hideSecret') : t('showSecret')}>
              {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </label>
      </div>
    </div>
  )
}

function BindingInfoCard({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { bindingPayload, copied, copyBindingPayload, endpoint, secret, t } = ctx
  return (
    <div className="rounded-[20px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_70%,transparent)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-ds-ink">{t('clawAddImBindingInfo')}</div>
          <p className="mt-1 text-[12.5px] leading-5 text-ds-faint">{t('clawAddImPayloadHint')}</p>
        </div>
        <button type="button" onClick={() => void copyBindingPayload()} className="inline-flex items-center gap-2 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover">
          {copied ? <CheckCircle2 className="h-4 w-4 text-emerald-500" strokeWidth={1.9} /> : <Copy className="h-4 w-4 text-ds-faint" strokeWidth={1.9} />}
          {copied ? t('clawAddImCopied') : t('clawAddImCopyBinding')}
        </button>
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-ds-faint">{t('clawAddImEndpoint')}</div>
          <div className="truncate rounded-xl border border-ds-border bg-ds-card px-3 py-2.5 font-mono text-[12.5px] text-ds-ink">{endpoint}</div>
          <div className="mt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-ds-faint">{t('clawAddImPayloadTitle')}</div>
          <textarea readOnly value={bindingPayload} className="mt-1.5 min-h-[210px] w-full resize-none rounded-2xl border border-ds-border bg-ds-card px-4 py-3 font-mono text-[12px] leading-6 text-ds-ink outline-none" />
        </div>
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-xl bg-ds-subtle px-3 py-2 text-[12px] leading-5 text-ds-faint">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
            <span>{secret ? t('clawAddImSecretIncluded') : t('clawAddImSecretEmpty')}</span>
          </div>
          <div className="flex items-start gap-2 rounded-xl bg-ds-subtle px-3 py-2 text-[12px] leading-5 text-ds-faint">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
            <span>{t('clawWebhookEnabledDesc')}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

export function ClawAdvancedSettingsDisclosure({ ctx }: { ctx: Record<string, any> }): ReactElement {
  const { advancedSettingsOpen, setAdvancedSettingsOpen, t } = ctx
  return (
    <div className="rounded-[24px] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_45%,transparent)] p-5">
      <button
        type="button"
        aria-expanded={advancedSettingsOpen}
        onClick={() => setAdvancedSettingsOpen((value: boolean) => !value)}
        className="flex w-full items-center justify-between gap-3 rounded-2xl bg-[color-mix(in_srgb,var(--ds-surface-card)_75%,transparent)] px-4 py-3 text-left transition hover:bg-ds-card"
      >
        <span className="min-w-0">
          <span className="block text-[13px] font-semibold text-ds-ink">{t('clawAddImAdvancedTitle')}</span>
          <span className="mt-1 block text-[12.5px] leading-5 text-ds-faint">{t('clawAddImAdvancedDesc')}</span>
        </span>
        {advancedSettingsOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.9} /> : <ChevronRight className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.9} />}
      </button>
      {advancedSettingsOpen ? (
        <div className="mt-4 space-y-5">
          <WebhookConfigCard ctx={ctx} />
          <BindingInfoCard ctx={ctx} />
        </div>
      ) : null}
    </div>
  )
}
