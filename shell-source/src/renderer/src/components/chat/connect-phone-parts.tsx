import type { ReactElement } from 'react'
import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  AtSign, Battery, CheckCircle2, ChevronLeft, ExternalLink, Image as ImageIcon, Loader2, LogOut,
  Maximize2, Mic, MoreHorizontal, PlusCircle, QrCode, RefreshCw, Settings, Smile, Wifi
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ClawImChannelV1, ClawImPlatformCredentialV1, ClawImProvider } from '@shared/app-settings'
import { type ClawInstallQrState, type ClawInstallTarget, clawInstallTargetLabel } from './SidebarClawDialogHelpers'
import { ClawProviderLogo } from './SidebarClaw'

export type RegionalInstallTarget = Extract<ClawInstallTarget, 'qq' | 'dingtalk' | 'wecom'>

const REGIONAL_SETUP: Record<RegionalInstallTarget, { url: string; firstKey: string; secondKey: string }> = {
  qq: { url: 'https://q.qq.com/qqbot/', firstKey: 'connectPhoneQqAppId', secondKey: 'connectPhoneQqAppSecret' },
  dingtalk: { url: 'https://open-dev.dingtalk.com/', firstKey: 'connectPhoneDingTalkClientId', secondKey: 'connectPhoneDingTalkClientSecret' },
  wecom: { url: 'https://work.weixin.qq.com/wework_admin/frame#apps', firstKey: 'connectPhoneWeComBotId', secondKey: 'connectPhoneWeComSecret' }
}

const REGIONAL_INPUT_CLS = 'h-9 w-full rounded-[8px] border border-ds-border bg-ds-main px-3 text-[12.5px] text-ds-ink outline-none transition placeholder:text-ds-faint focus:border-accent'

export function createRegionalConnectPhoneCredential(
  target: RegionalInstallTarget, firstValue: string, secondValue: string,
  createdAt: string = new Date().toISOString(), qqMarkdown?: { templateId?: string; templateKey?: string }
): ClawImPlatformCredentialV1 {
  if (target === 'qq') {
    const markdownTemplateId = qqMarkdown?.templateId?.trim() ?? ''
    return {
      kind: 'qq', appId: firstValue.trim(), appSecret: secondValue.trim(),
      ...(markdownTemplateId ? { markdownTemplateId, markdownTemplateKey: qqMarkdown?.templateKey?.trim() || 'content' } : {}),
      createdAt
    }
  }
  if (target === 'dingtalk') return { kind: 'dingtalk', clientId: firstValue.trim(), clientSecret: secondValue.trim(), createdAt }
  return { kind: 'wecom', botId: firstValue.trim(), secret: secondValue.trim(), createdAt }
}

function QqMarkdownInputs({ templateId, templateKey, disabled, onTemplateId, onTemplateKey }: {
  templateId: string; templateKey: string; disabled: boolean
  onTemplateId: (v: string) => void; onTemplateKey: (v: string) => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <>
      <input value={templateId} onChange={(e) => onTemplateId(e.target.value)} placeholder={t('connectPhoneQqMarkdownTemplateId')} autoComplete="off" disabled={disabled} className={REGIONAL_INPUT_CLS} />
      {templateId.trim() ? <input value={templateKey} onChange={(e) => onTemplateKey(e.target.value)} placeholder={t('connectPhoneQqMarkdownTemplateKey')} autoComplete="off" disabled={disabled} className={REGIONAL_INPUT_CLS} /> : null}
      <div className="text-[10.5px] leading-4 text-ds-faint">{t('connectPhoneQqMarkdownTemplateHint', { template: '{{.content}}' })}</div>
    </>
  )
}

export function RegionalProviderSetup({ target, disabled, compact = false, onConnect }: {
  target: RegionalInstallTarget; disabled: boolean; compact?: boolean; onConnect: (c: ClawImPlatformCredentialV1) => Promise<void>
}): ReactElement {
  const { t } = useTranslation('common')
  const [firstValue, setFirstValue] = useState('')
  const [secondValue, setSecondValue] = useState('')
  const [qqTemplateId, setQqTemplateId] = useState('')
  const [qqTemplateKey, setQqTemplateKey] = useState('content')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const setup = REGIONAL_SETUP[target]

  const submit = async (): Promise<void> => {
    if (disabled || submitting) return
    if (!firstValue.trim() || !secondValue.trim()) { setError(t('connectPhoneCredentialRequired')); return }
    setError(''); setSubmitting(true)
    try {
      await onConnect(createRegionalConnectPhoneCredential(target, firstValue, secondValue, undefined, target === 'qq' ? { templateId: qqTemplateId, templateKey: qqTemplateKey } : undefined))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setSubmitting(false) }
  }

  return (
    <div className={`mx-auto w-full rounded-[14px] border border-ds-border bg-ds-card text-left shadow-sm ${compact ? 'p-3' : 'max-w-[420px] p-5'}`}>
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-ds-main"><ClawProviderLogo provider={target} className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold text-ds-ink">{t('connectPhoneRegionalSetupTitle', { provider: clawInstallTargetLabel(t, target) })}</span>
          <span className="mt-0.5 block text-[11.5px] leading-4 text-ds-faint">{t('connectPhoneRegionalSetupDesc')}</span>
        </span>
      </div>
      <button type="button" onClick={() => void window.dsGui?.openExternal?.(setup.url)} className="mt-3 inline-flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_55%,transparent)] px-3 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
        <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />{t('connectPhoneOpenPlatform')}
      </button>
      <div className="mt-3 grid gap-2">
        <input value={firstValue} onChange={(e) => setFirstValue(e.target.value)} placeholder={t(setup.firstKey)} autoComplete="off" disabled={disabled || submitting} className={REGIONAL_INPUT_CLS} />
        <input value={secondValue} onChange={(e) => setSecondValue(e.target.value)} placeholder={t(setup.secondKey)} type="password" autoComplete="new-password" disabled={disabled || submitting} className={REGIONAL_INPUT_CLS} />
        {target === 'qq' ? <QqMarkdownInputs templateId={qqTemplateId} templateKey={qqTemplateKey} disabled={disabled || submitting} onTemplateId={setQqTemplateId} onTemplateKey={setQqTemplateKey} /> : null}
      </div>
      {error ? <div className="mt-2 text-[11.5px] leading-4 text-red-600 dark:text-red-300">{error}</div> : null}
      <button type="button" onClick={() => void submit()} disabled={disabled || submitting} className="mt-3 inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-[8px] bg-[#222323] px-3 text-[12.5px] font-semibold text-white transition hover:bg-black disabled:cursor-not-allowed disabled:opacity-55 dark:bg-white dark:text-black">
        {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        {submitting ? t('connectPhoneBinding') : t('connectPhoneSaveAndConnect')}
      </button>
      <div className="mt-2 text-[10.5px] leading-4 text-ds-faint">{t('connectPhoneCredentialSecurity')}</div>
    </div>
  )
}

export function ConnectPhoneQrStatus({ installQr, saving, hasExistingChannel, onStart }: {
  installQr: ClawInstallQrState; saving: boolean; hasExistingChannel: boolean; onStart: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <>
      {installQr.status === 'showing' ? <div className="mt-3 text-center text-[12px] text-[#8d95a1]">{t('clawAddImOfficialQrTimeLeft', { seconds: installQr.timeLeft })}</div> : null}
      {installQr.status === 'success' ? (
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1.5 text-[12px] font-semibold text-emerald-600 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.9} />{saving ? t('connectPhoneBinding') : '已配对。请在集成页绑定会话并启用。'}
        </div>
      ) : null}
      {installQr.status === 'error' ? (
        <div className="mt-3 grid justify-items-center gap-2">
          <div className="max-w-[220px] text-center text-[12px] leading-5 text-red-600 dark:text-red-300">{installQr.error || t('clawAddImOfficialQrFailed')}</div>
          {!hasExistingChannel ? (
            <button type="button" onClick={onStart} className="inline-flex items-center gap-1.5 rounded-lg border border-ds-border bg-ds-card px-2.5 py-1.5 text-[12px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} />{t('clawAddImOfficialQrRetry')}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

export function ConnectPhoneQrGraphic({ installQr, compact, disabled, onStart }: {
  installQr: ClawInstallQrState; compact: boolean; disabled: boolean; onStart: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  const isImage = installQr.url.startsWith('data:image/')
  const size = compact ? 148 : 204
  return (
    <>
      {installQr.status === 'idle' ? (
        <div className={`grid justify-items-center ${compact ? 'gap-3' : 'gap-4'}`}>
          <div className={`flex items-center justify-center bg-[#f3f4f2] text-[#9aa2ad] ${compact ? 'h-14 w-14 rounded-[14px]' : 'h-20 w-20 rounded-[18px]'}`}>
            <QrCode className={compact ? 'h-7 w-7' : 'h-9 w-9'} strokeWidth={1.7} />
          </div>
          <button type="button" onClick={onStart} disabled={disabled} className={`inline-flex items-center justify-center bg-[#222323] font-semibold text-white shadow-sm transition hover:bg-black disabled:cursor-not-allowed disabled:opacity-55 dark:bg-white dark:text-black ${compact ? 'min-h-[32px] gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px]' : 'min-h-[36px] gap-2 rounded-xl px-3.5 py-2 text-[12.5px]'}`}>
            {t('connectPhoneGenerateQr')}
          </button>
        </div>
      ) : null}
      {installQr.status === 'loading' ? (
        <div className="grid justify-items-center gap-2 text-ds-faint">
          <Loader2 className={`${compact ? 'h-5 w-5' : 'h-6 w-6'} animate-spin`} strokeWidth={2} />
          <span className="text-[12px]">{t('connectPhoneQrLoading')}</span>
        </div>
      ) : null}
      {installQr.url && installQr.status !== 'loading' ? (
        isImage ? <img src={installQr.url} alt={t('connectPhoneGenerateQr')} style={{ width: size, height: size }} className="object-contain" />
          : <QRCodeSVG value={installQr.url} size={size} marginSize={1} />
      ) : null}
    </>
  )
}

export function ConnectPhoneConnectedCard({ channel, disconnecting, disconnectError, onOpenSettings, onDisconnect }: {
  channel: ClawImChannelV1; disconnecting: boolean; disconnectError: string; onOpenSettings: () => void; onDisconnect: () => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="mx-1 rounded-[12px] border border-ds-border bg-ds-card px-3 py-3 shadow-sm">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" strokeWidth={1.9} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-ds-ink">{channel.label}</span>
          <span className="mt-1 block truncate text-[12px] text-ds-faint">{channel.enabled ? t('clawManageImConnected') : t('clawImDisabledSidebar')}</span>
        </span>
      </div>
      <div className="mt-3 grid gap-2">
        <button type="button" onClick={onOpenSettings} className="inline-flex min-h-[30px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_55%,transparent)] px-2.5 py-1.5 text-[12.5px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
          <Settings className="h-3.5 w-3.5" strokeWidth={1.8} />{t('clawSettings')}
        </button>
        <button type="button" onClick={onDisconnect} disabled={disconnecting} className="inline-flex min-h-[30px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[12.5px] font-medium text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/15">
          {disconnecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} /> : <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />}
          {disconnecting ? t('connectPhoneDisconnecting') : t('connectPhoneDisconnect')}
        </button>
      </div>
      {disconnectError ? <div className="mt-2 rounded-[8px] bg-red-500/10 px-2.5 py-2 text-[12px] leading-relaxed text-red-600 dark:text-red-300">{disconnectError}</div> : null}
    </div>
  )
}

export function ConnectPhoneMockup(): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="hidden min-h-0 items-stretch justify-center lg:flex">
      <div className="flex h-full max-h-[860px] w-full items-center justify-center rounded-[24px] border border-white/70 bg-[#98cef0] px-8 py-7 shadow-[inset_0_1px_0_rgba(255,255,255,0.55),0_22px_48px_rgba(71,117,151,0.12)]">
        <div className="relative aspect-[0.54] h-[min(80vh,720px)] min-h-[560px] rounded-[48px] border-[7px] border-[#151718] bg-[#151718] shadow-[0_26px_52px_rgba(26,38,50,0.22)]">
          <div className="absolute -left-[11px] top-[156px] h-10 w-[5px] rounded-l-full bg-[#25282c]" />
          <div className="absolute -left-[11px] top-[216px] h-12 w-[5px] rounded-l-full bg-[#25282c]" />
          <div className="absolute -right-[11px] top-[210px] h-20 w-[5px] rounded-r-full bg-[#25282c]" />
          <div className="absolute left-1/2 top-[13px] z-20 h-[30px] w-[92px] -translate-x-1/2 rounded-full bg-black" />
          <div className="absolute right-[74px] top-[20px] z-30 h-3 w-3 rounded-full bg-[#151a1f]" />
          <div className="flex h-full flex-col overflow-hidden rounded-[40px] bg-[#fffefa]">
            <div className="flex h-[54px] shrink-0 items-end justify-between px-6 pb-2 text-[#111827]">
              <span className="text-[13px] font-semibold">9:41</span>
              <span className="flex items-center gap-1.5"><Wifi className="h-4 w-4" strokeWidth={2} /><Battery className="h-4 w-4" strokeWidth={2} /></span>
            </div>
            <div className="relative flex h-12 shrink-0 items-center justify-between border-b border-[#f0f1ef] px-4 text-[#111827]">
              <ChevronLeft className="h-6 w-6" strokeWidth={1.8} />
              <div className="absolute left-1/2 flex -translate-x-1/2 items-center gap-1.5 text-[14px] font-semibold">
                <span>juscite</span><span className="rounded-[4px] bg-[#eee7ff] px-1.5 py-0.5 text-[10px] font-semibold text-[#8b5cf6]">AI</span>
              </div>
              <MoreHorizontal className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-h-0 flex-1 bg-[#fffefa] px-5 pt-6">
              <div className="ml-auto flex max-w-[248px] items-start gap-2">
                <div className="rounded-[8px] bg-[#d6ebfb] px-4 py-3 text-left text-[13px] font-medium leading-5 text-[#1f2937]">{t('connectPhonePreviewUser')}</div>
                <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f6d75d] text-[12px] font-bold text-[#695000]">K</div>
              </div>
              <div className="mt-5 flex max-w-[274px] items-start gap-2">
                <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#dbeafe] bg-[#f1f7fd] text-[12px] font-bold text-[#2563eb]">K</span>
                <div className="overflow-hidden rounded-[8px] border border-[#dfe6e9] bg-[#fffefa] text-left shadow-sm">
                  <div className="flex items-center gap-2 bg-[#d2f5db] px-3 py-2">
                    <span className="text-[12px] font-semibold text-[#15803d]">juscite</span>
                    <span className="rounded-[4px] bg-[#bff0cf] px-1.5 py-0.5 text-[10px] font-semibold text-[#15803d]">{t('connectPhonePreviewDone')}</span>
                  </div>
                  <div className="px-3 py-3 text-[13px] font-medium leading-5 text-[#3f4147]">{t('connectPhonePreviewAssistant')}</div>
                </div>
              </div>
            </div>
            <div className="shrink-0 bg-[#f3f4f2] px-3 pb-3 pt-2">
              <div className="mb-2 flex h-10 items-center gap-2 rounded-[7px] bg-[#fffefa] px-3 text-[13px] text-[#a3a3a3] shadow-sm">
                <span className="flex-1">{t('connectPhonePreviewInput')}</span><Maximize2 className="h-4 w-4 text-[#777]" strokeWidth={1.8} />
              </div>
              <div className="flex h-8 items-center justify-between px-1 text-[#70757a]">
                <Smile className="h-5 w-5" strokeWidth={1.8} /><AtSign className="h-5 w-5" strokeWidth={1.8} /><Mic className="h-5 w-5" strokeWidth={1.8} /><ImageIcon className="h-5 w-5" strokeWidth={1.8} /><span className="text-[15px] font-semibold">Aa</span><PlusCircle className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div className="mx-auto mt-2 h-1 w-24 rounded-full bg-black" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function ConnectPhoneScanMeta({ target, targetProvider, displayUserCode, hasDisabledChannels, compact }: {
  target: ClawInstallTarget; targetProvider: ClawImProvider; displayUserCode: string; hasDisabledChannels?: boolean; compact?: boolean
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className={`mt-4 text-center leading-5 ${compact ? 'text-[12px] text-[#8d95a1]' : 'text-[12.5px] text-[#a1a7af]'}`}>
      <div className="inline-flex items-center justify-center gap-1.5 font-medium text-[#68707c] dark:text-white/55">
        <ClawProviderLogo provider={targetProvider} className="h-4 w-4" />
        {compact ? clawInstallTargetLabel(t, target) : t(targetProvider === 'weixin' ? 'connectPhoneScanHintWeixin' : 'connectPhoneScanHint')}
      </div>
      <div className="mt-1">{t('connectPhoneAutoBindHint')}</div>
      {displayUserCode ? <div className={`${compact ? 'mt-2' : 'mt-3'} font-mono text-[13px] tracking-normal text-ds-ink`}>{t('connectPhoneUserCode', { code: displayUserCode })}</div> : null}
      {hasDisabledChannels ? <div className="mt-1">{t('connectPhoneDisabledConnectionHint')}</div> : null}
    </div>
  )
}
