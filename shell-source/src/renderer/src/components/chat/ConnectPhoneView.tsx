import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ClawImAgentProfileV1, ClawImChannelV1, ClawImPlatformCredentialV1,
  ClawImProvider, ClawImSettingsV1, ClawModel
} from '@shared/app-settings'
import type { ClawImInstallPollResult } from '@shared/ds-gui-api'
import { type ClawInstallTarget, clawInstallTargetLabel, formatClawInstallError } from './SidebarClawDialogHelpers'
import { ClawProviderLogo } from './SidebarClaw'
import { SidebarTitlebarToggleButton } from '../sidebar/SidebarPrimitives'
import { AstryxSegmentedControl } from '../astryx/AstryxSegmentedControl'
import {
  ConnectPhoneConnectedCard, ConnectPhoneMockup, ConnectPhoneQrGraphic,
  ConnectPhoneQrStatus, ConnectPhoneScanMeta, RegionalProviderSetup,
  type RegionalInstallTarget, createRegionalConnectPhoneCredential
} from './connect-phone-parts'
import { INITIAL_CLAW_QR_STATE, useClawInstallQr } from './use-claw-install-qr'

export { createRegionalConnectPhoneCredential }

type AddClawPhoneChannel = (
  provider: ClawImProvider, agentProfile: ClawImAgentProfileV1, platformCredential: ClawImPlatformCredentialV1,
  options: { model: ClawModel; enabled: boolean; im: Partial<ClawImSettingsV1>; preserveRoute?: boolean }
) => Promise<void>

type Props = { channels: ClawImChannelV1[]; onAddProvider: AddClawPhoneChannel; leftSidebarCollapsed: boolean; onToggleSidebar: () => void }
type ConnectPhoneInstallRequest = { provider: 'feishu'; options: { isLark: boolean } } | { provider: 'weixin'; options?: { isLark?: boolean } }

const CONNECT_PHONE_TARGETS: readonly ClawInstallTarget[] = ['feishu', 'lark', 'weixin', 'qq', 'dingtalk', 'wecom']

export function connectPhoneProviderForTarget(target: ClawInstallTarget): ClawImProvider {
  return target === 'weixin' || target === 'qq' || target === 'dingtalk' || target === 'wecom' ? target : 'feishu'
}

export function isRegionalInstallTarget(target: ClawInstallTarget): target is RegionalInstallTarget {
  return target === 'qq' || target === 'dingtalk' || target === 'wecom'
}

export function hasEnabledClawPhoneChannel(channels: ClawImChannelV1[], provider?: ClawImProvider): boolean {
  return channels.some((c) => (provider ? c.provider === provider : true) && c.enabled)
}

export function hasClawPhoneChannel(channels: ClawImChannelV1[], provider?: ClawImProvider): boolean {
  return provider ? channels.some((c) => c.provider === provider) : channels.length > 0
}

export function connectPhoneInstallRequestOptions(target: ClawInstallTarget): ConnectPhoneInstallRequest {
  return target === 'weixin' ? { provider: 'weixin' } : { provider: 'feishu', options: { isLark: target === 'lark' } }
}

export function createConnectPhoneAgentProfile(): ClawImAgentProfileV1 {
  return { name: 'juscite', description: '', identity: '', personality: '', userContext: '', replyRules: '' }
}

export function createConnectPhoneChannelOptions(provider: ClawImProvider = 'feishu'): { model: ClawModel; enabled: boolean; im: Partial<ClawImSettingsV1> } {
  return { model: 'auto', enabled: true, im: { enabled: true, provider } }
}

export function createConnectPhoneCredential(
  poll: Extract<ClawImInstallPollResult, { done: true; kind: 'feishu' | 'weixin' }>,
  createdAt: string = new Date().toISOString()
): ClawImPlatformCredentialV1 {
  if (poll.kind === 'weixin') return { kind: poll.kind, accountId: poll.accountId, sessionKey: poll.sessionKey, createdAt }
  return { kind: poll.kind, appId: poll.appId, appSecret: poll.appSecret, domain: poll.domain, createdAt }
}

export function formatConnectPhoneUserCode(userCode: string, deviceCode: string): string {
  const compact = (userCode.trim() || deviceCode).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8)
  return compact.length <= 4 ? compact : `${compact.slice(0, 4)}-${compact.slice(4)}`
}

function useConnectPhoneChannel(channels: ClawImChannelV1[], onAddProvider: AddClawPhoneChannel, preserveRoute: boolean) {
  const { t } = useTranslation('common')
  const [target, setTarget] = useState<ClawInstallTarget>('feishu')
  const [saving, setSaving] = useState(false)
  const targetProvider = connectPhoneProviderForTarget(target)
  const connectedChannel = channels.find((c) => c.provider === targetProvider) ?? null
  const hasExistingChannel = Boolean(connectedChannel)
  const alreadyConnectedError = (provider: ClawImProvider): string =>
    t('connectPhoneProviderAlreadyConnected', { provider: provider === 'weixin' ? clawInstallTargetLabel(t, 'weixin') : 'Feishu / Lark' })

  const qr = useClawInstallQr({
    t,
    getRequest: () => connectPhoneInstallRequestOptions(target),
    beforeStart: () => (hasExistingChannel ? alreadyConnectedError(targetProvider) : null),
    guardBusy: () => saving,
    onBeforeLoading: () => setSaving(false),
    onPollDone: async (poll) => {
      if (poll.kind === 'managed') return
      if (hasClawPhoneChannel(channels, poll.kind)) { qr.setInstallQr({ ...INITIAL_CLAW_QR_STATE, status: 'error', error: alreadyConnectedError(poll.kind) }); return }
      setSaving(true)
      try {
        const opts = createConnectPhoneChannelOptions(poll.kind)
        await onAddProvider(poll.kind, createConnectPhoneAgentProfile(), createConnectPhoneCredential(poll), preserveRoute ? { ...opts, preserveRoute: true } : opts)
      } catch (e) {
        qr.setInstallQr((cur) => ({ ...cur, status: 'error', error: formatClawInstallError(e instanceof Error ? e.message : String(e), t) }))
      } finally { setSaving(false) }
    }
  })

  useEffect(() => { setSaving(false); qr.resetInstallQr() }, [target])
  useEffect(() => { if (hasExistingChannel) { setSaving(false); qr.resetInstallQr() } }, [hasExistingChannel])

  const connectRegionalChannel = async (credential: ClawImPlatformCredentialV1): Promise<void> => {
    const opts = createConnectPhoneChannelOptions(credential.kind)
    await onAddProvider(credential.kind, createConnectPhoneAgentProfile(), credential, preserveRoute ? { ...opts, preserveRoute: true } : opts)
  }

  return {
    t, target, setTarget, saving, targetProvider, connectedChannel, hasExistingChannel,
    regionalTarget: isRegionalInstallTarget(target) ? target : null,
    displayUserCode: targetProvider === 'weixin' ? '' : formatConnectPhoneUserCode(qr.installQr.userCode, qr.installQr.deviceCode),
    installQr: qr.installQr, startOfficialInstallQr: qr.startOfficialInstallQr, connectRegionalChannel
  }
}

export function ConnectPhoneView({ channels, onAddProvider, leftSidebarCollapsed, onToggleSidebar }: Props): ReactElement {
  const s = useConnectPhoneChannel(channels, onAddProvider, false)
  const hasDisabledChannels = s.hasExistingChannel && !hasEnabledClawPhoneChannel(channels, s.targetProvider)

  return (
    <section className="ds-no-drag relative flex min-h-0 flex-1 overflow-hidden bg-transparent">
      {leftSidebarCollapsed ? (
        <div className="absolute left-4 top-4 z-20">
          <SidebarTitlebarToggleButton onClick={onToggleSidebar} title={s.t('sidebarExpand')} ariaLabel={s.t('sidebarExpand')} />
        </div>
      ) : null}
      <div className="grid min-h-0 w-full grid-cols-1 gap-8 px-5 py-4 lg:grid-cols-[minmax(520px,1fr)_minmax(430px,0.76fr)] lg:px-4">
        <div className="flex min-h-0 items-center justify-center pb-4 pt-2">
          <div className="w-full max-w-[560px] text-center">
            <h1 className="text-[28px] font-semibold tracking-normal text-ds-ink">{s.t('connectPhoneTitle')}</h1>
            <p className="mx-auto mt-2 max-w-[460px] text-[14px] leading-6 text-[#9299a3] dark:text-white/40">{s.t('connectPhoneSubtitle')}</p>
            <AstryxSegmentedControl
              value={s.target} onChange={s.setTarget} ariaLabel={s.t('connectPhoneTitle')}
              items={CONNECT_PHONE_TARGETS.map((item) => ({ value: item, label: clawInstallTargetLabel(s.t, item), icon: <ClawProviderLogo provider={connectPhoneProviderForTarget(item)} className="h-4 w-4" /> }))}
              className="mx-auto mt-7 grid max-w-[430px] grid-cols-3 gap-1 rounded-[16px] bg-[#f0f1ef] p-1 shadow-inner dark:bg-white/[0.08]"
              buttonClassName="inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-[11px] px-2 text-[12.5px] font-semibold"
              indicatorClassName="rounded-[11px] bg-white shadow-sm dark:bg-white/[0.14]" activeClassName="text-ds-ink dark:text-white" inactiveClassName="text-[#727985] hover:text-ds-ink dark:hover:text-white"
            />
            {s.regionalTarget ? (
              <div className="mt-7">
                <RegionalProviderSetup target={s.regionalTarget} disabled={s.hasExistingChannel} onConnect={s.connectRegionalChannel} />
                {hasDisabledChannels ? <div className="mt-2 text-[12px] text-ds-faint">{s.t('connectPhoneDisabledConnectionHint')}</div> : null}
              </div>
            ) : (
              <>
                <div className="mx-auto mt-9 flex h-[226px] w-[226px] flex-col items-center justify-center rounded-[14px] border border-[#ececea] bg-white p-3 shadow-[0_18px_38px_rgba(32,37,43,0.05)]">
                  <ConnectPhoneQrGraphic installQr={s.installQr} compact={false} disabled={s.hasExistingChannel} onStart={() => void s.startOfficialInstallQr()} />
                  <ConnectPhoneQrStatus installQr={s.installQr} saving={s.saving} hasExistingChannel={s.hasExistingChannel} onStart={() => void s.startOfficialInstallQr()} />
                </div>
                <ConnectPhoneScanMeta target={s.target} targetProvider={s.targetProvider} displayUserCode={s.displayUserCode} hasDisabledChannels={hasDisabledChannels} />
              </>
            )}
          </div>
        </div>
        <ConnectPhoneMockup />
      </div>
    </section>
  )
}

export function ConnectPhoneSidebarPanel({ channels, onAddProvider, onDisconnect, onOpenSettings }: {
  channels: ClawImChannelV1[]; onAddProvider: AddClawPhoneChannel; onDisconnect: (id: string) => Promise<void>; onOpenSettings: () => void
}): ReactElement {
  const s = useConnectPhoneChannel(channels, onAddProvider, true)
  const [disconnecting, setDisconnecting] = useState(false)
  const [disconnectError, setDisconnectError] = useState('')
  useEffect(() => { setDisconnectError('') }, [s.target])

  const disconnectChannel = async (): Promise<void> => {
    if (!s.connectedChannel || disconnecting || !window.confirm(s.t('connectPhoneDisconnectConfirm', { name: s.connectedChannel.label }))) return
    setDisconnectError(''); setDisconnecting(true)
    try { await onDisconnect(s.connectedChannel.id) } catch (e) { setDisconnectError(e instanceof Error ? e.message : String(e)) } finally { setDisconnecting(false) }
  }

  return (
    <div className="ds-no-drag flex min-h-0 flex-1 flex-col px-2 pt-2">
      <div className="px-1 pb-3">
        <div className="flex items-center gap-2 text-[12px] font-normal text-[#9aa5b5] dark:text-white/35">
          <ClawProviderLogo provider={s.targetProvider} className="h-4 w-4" /><span>{s.t('claw')}</span>
        </div>
        <AstryxSegmentedControl
          value={s.target} onChange={s.setTarget} ariaLabel={s.t('connectPhoneTitle')}
          items={CONNECT_PHONE_TARGETS.map((item) => ({ value: item, label: clawInstallTargetLabel(s.t, item), icon: <ClawProviderLogo provider={connectPhoneProviderForTarget(item)} className="h-3.5 w-3.5" /> }))}
          className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-ds-border bg-ds-card p-1"
          buttonClassName="inline-flex min-h-[28px] items-center justify-center gap-1 rounded-lg px-2 text-[11.5px] font-semibold"
          indicatorClassName="rounded-lg bg-[color-mix(in_srgb,var(--ds-accent)_12%,transparent)]" activeClassName="text-accent" inactiveClassName="text-ds-faint hover:text-ds-ink"
        />
      </div>
      {s.connectedChannel ? (
        <ConnectPhoneConnectedCard channel={s.connectedChannel} disconnecting={disconnecting} disconnectError={disconnectError} onOpenSettings={onOpenSettings} onDisconnect={() => void disconnectChannel()} />
      ) : s.regionalTarget ? (
        <div className="mx-1"><RegionalProviderSetup target={s.regionalTarget} disabled={false} compact onConnect={s.connectRegionalChannel} /></div>
      ) : (
        <div className="mx-1 flex flex-col items-center rounded-[12px] border border-ds-border bg-ds-card px-3 py-4 shadow-sm">
          <div className="flex h-[168px] w-full items-center justify-center rounded-[10px] border border-[#ececea] bg-white p-2">
            <ConnectPhoneQrGraphic installQr={s.installQr} compact disabled={false} onStart={() => void s.startOfficialInstallQr()} />
          </div>
          <ConnectPhoneQrStatus installQr={s.installQr} saving={s.saving} hasExistingChannel={s.hasExistingChannel} onStart={() => void s.startOfficialInstallQr()} />
          <ConnectPhoneScanMeta target={s.target} targetProvider={s.targetProvider} displayUserCode={s.displayUserCode} compact />
        </div>
      )}
    </div>
  )
}
