import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_CLAW_MODEL } from '@shared/app-settings'
import type { ClawImAgentProfileV1, ClawImChannelV1, ClawImPlatformCredentialV1, ClawImProvider, ClawRunMode } from '@shared/app-settings'
import { COPY_RESET_MS } from '../../lib/ui-constants'
import {
  CLAW_ADD_PROVIDER_OPTIONS, CLAW_DIALOG_STEPS, clawDefaultAgentName,
  clawDefaultChannelWorkspacePreview, copyTextFallback, isOfficialInstallProvider,
  type ClawAddImDialogProps, type ClawDialogStep, type ClawInstallTarget, type ClawManageStage
} from './SidebarClawDialogHelpers'
import { createConnectPhoneCredential } from './ConnectPhoneView'
import { useClawInstallQr } from './use-claw-install-qr'

function blankAgentProfile(target: ClawInstallTarget): ClawImAgentProfileV1 {
  return { name: clawDefaultAgentName(target), description: '', identity: '', personality: '', userContext: '', replyRules: '' }
}

function resolveChannelProfile(channel: ClawImChannelV1, target: ClawInstallTarget): ClawImAgentProfileV1 {
  const p = channel.agentProfile
  return {
    name: p.name || channel.label || clawDefaultAgentName(target), description: p.description || '',
    identity: p.identity || '', personality: p.personality || '', userContext: p.userContext || '', replyRules: p.replyRules || ''
  }
}

function resolveChannelTarget(channel: ClawImChannelV1): ClawInstallTarget {
  if (channel.provider === 'weixin') return 'weixin'
  return channel.platformCredential?.kind === 'feishu' && channel.platformCredential.domain === 'lark' ? 'lark' : 'feishu'
}

function useImGatewaySettings(setError: (msg: string | null) => void) {
  const [endpoint, setEndpoint] = useState('http://127.0.0.1:8787/claw/im')
  const [imPort, setImPort] = useState(8787)
  const [imPath, setImPath] = useState('/claw/im')
  const [secret, setSecret] = useState('')
  const [imEnabled, setImEnabled] = useState(true)
  const [responseTimeoutSec, setResponseTimeoutSec] = useState(120)
  const [runMode, setRunMode] = useState<ClawRunMode>('agent')
  const [loadingConfig, setLoadingConfig] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (typeof window.dsGui?.getSettings !== 'function') return
    setLoadingConfig(true)
    void window.dsGui.getSettings().then((s) => {
      if (cancelled) return
      const path = s.claw.im.path.startsWith('/') ? s.claw.im.path : `/${s.claw.im.path}`
      setImEnabled(s.claw.im.enabled); setImPort(s.claw.im.port); setImPath(path)
      setEndpoint(`http://127.0.0.1:${s.claw.im.port}${path}`); setSecret(s.claw.im.secret.trim())
      setResponseTimeoutSec(Math.round(s.claw.im.responseTimeoutMs / 1000)); setRunMode(s.claw.im.mode)
    }).catch((e: unknown) => {
      if (!cancelled) setError(e instanceof Error ? e.message : String(e))
    }).finally(() => { if (!cancelled) setLoadingConfig(false) })
    return () => { cancelled = true }
  }, [setError])

  return { endpoint, setEndpoint, imPort, setImPort, imPath, setImPath, secret, setSecret, imEnabled, setImEnabled, responseTimeoutSec, setResponseTimeoutSec, runMode, setRunMode, loadingConfig }
}

function buildBindingPayload(params: {
  effectiveProvider: ClawImProvider; endpoint: string; connectionMode: string; officialInstallTarget: ClawInstallTarget
  credentialHints: string[]; agentProfile: ClawImAgentProfileV1; channelId?: string; secret: string
}): string {
  const payload: Record<string, unknown> = {
    kind: 'juscite.claw-im', provider: params.effectiveProvider, endpoint: params.endpoint, method: 'POST',
    connection: { mode: params.connectionMode, domain: params.officialInstallTarget, nativeQr: false, officialInstallQr: params.connectionMode === 'official-install-qr', credentialHints: params.credentialHints },
    agent: { name: params.agentProfile.name.trim(), description: params.agentProfile.description.trim() },
    body: { provider: params.effectiveProvider, text: '<message>', sender: '<sender>' }
  }
  if (params.channelId) payload.channelId = params.channelId
  if (params.secret) payload.secret = params.secret
  return JSON.stringify(payload)
}

function useClawDialogSelection(props: ClawAddImDialogProps) {
  const { mode, initialProvider, initialChannelId, channels } = props
  const configuredProviders = useMemo(() => new Set(channels.map((c) => c.provider)), [channels])
  const editableChannels = useMemo(() => [...channels].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)), [channels])
  const visibleProviderOptions = mode === 'add' ? CLAW_ADD_PROVIDER_OPTIONS.filter((o) => !configuredProviders.has(o.id)) : CLAW_ADD_PROVIDER_OPTIONS
  const fallbackEditChannelId = (initialChannelId && editableChannels.some((c) => c.id === initialChannelId) ? initialChannelId : editableChannels[0]?.id) ?? ''
  const fallbackProvider = (initialProvider && visibleProviderOptions.some((o) => o.id === initialProvider) ? initialProvider : visibleProviderOptions[0]?.id) ?? CLAW_ADD_PROVIDER_OPTIONS[0].id
  const [selectedChannelId, setSelectedChannelId] = useState(fallbackEditChannelId)
  const [manageStage, setManageStage] = useState<ClawManageStage>('select')
  const [provider, setProvider] = useState<ClawImProvider>(fallbackProvider)

  useEffect(() => {
    if (mode === 'edit') { setSelectedChannelId(fallbackEditChannelId); setManageStage('select'); return }
    setManageStage('configure'); setProvider(fallbackProvider)
  }, [fallbackEditChannelId, fallbackProvider, mode])

  const existingChannel = useMemo(() => (mode === 'edit' ? editableChannels.find((c) => c.id === selectedChannelId) ?? null : null), [editableChannels, mode, selectedChannelId])
  const effectiveProvider = mode === 'edit' ? existingChannel?.provider ?? fallbackProvider : provider
  const selectedOption = visibleProviderOptions.find((o) => o.id === effectiveProvider) ?? CLAW_ADD_PROVIDER_OPTIONS.find((o) => o.id === effectiveProvider) ?? CLAW_ADD_PROVIDER_OPTIONS[0]
  return { configuredProviders, editableChannels, visibleProviderOptions, selectedChannelId, setSelectedChannelId, manageStage, setManageStage, provider, existingChannel, effectiveProvider, selectedOption }
}

function computeDialogDerived(params: {
  mode: ClawAddImDialogProps['mode']; manageStage: ClawManageStage; activeStep: ClawDialogStep; busy: boolean
  noVisibleProvider: boolean; noEditableChannel: boolean; requiresOfficialInstall: boolean
  resolvedPlatformCredential?: ClawImPlatformCredentialV1; secret: string; t: ClawAddImDialogProps['t']
}) {
  const { mode, manageStage, activeStep, busy, noVisibleProvider, noEditableChannel, requiresOfficialInstall, resolvedPlatformCredential, secret, t } = params
  const activeStepConfig = CLAW_DIALOG_STEPS.find((s) => s.id === activeStep) ?? CLAW_DIALOG_STEPS[0]
  const activeStepIndex = CLAW_DIALOG_STEPS.findIndex((s) => s.id === activeStep)
  const lastStepIndex = CLAW_DIALOG_STEPS.length - 1
  const atLastStep = activeStepIndex >= lastStepIndex
  const isManageSelection = mode === 'edit' && manageStage === 'select'
  const credentialStatusText = requiresOfficialInstall
    ? (resolvedPlatformCredential ? t('clawAddImOfficialCredentialReady') : t('clawAddImOfficialCredentialWaiting'))
    : (secret ? t('clawAddImSecretIncluded') : t('clawAddImSecretEmpty'))
  const primaryActionLabel = isManageSelection ? t('clawManageImEditSelected')
    : atLastStep ? (mode === 'edit' ? (busy ? t('clawAddImSaving') : t('clawAddImSave')) : (busy ? t('clawAddImCreating') : t('clawAddImCreate')))
    : t('clawAddImNextStep')
  return {
    activeStepConfig, activeStepIndex, lastStepIndex, atLastStep, isManageSelection, credentialStatusText, primaryActionLabel,
    navigationDisabled: busy || noVisibleProvider || noEditableChannel,
    submitDisabled: busy || noVisibleProvider || noEditableChannel || (requiresOfficialInstall && !resolvedPlatformCredential),
    dialogTitle: mode === 'edit' ? t('clawManageImTitle') : t('clawAddImTitle'),
    dialogSubtitle: mode === 'edit' ? t('clawManageImSubtitle') : t('clawAddImSubtitle'),
    providerListTitle: mode === 'edit' ? t('clawManageImChooseProvider') : t('clawAddImChooseProvider'),
    showEmptyState: mode === 'edit' ? noEditableChannel : noVisibleProvider
  }
}

function useClawDialogActions(params: {
  mode: ClawAddImDialogProps['mode']; busy: boolean; setBusy: (b: boolean) => void; setError: (e: string | null) => void
  setCopied: (c: boolean) => void; bindingPayload: string; existingChannel: ClawImChannelV1 | null
  visibleProviderCount: number; provider: ClawImProvider; connectionMode: string
  resolvedPlatformCredential?: ClawImPlatformCredentialV1; agentProfile: ClawImAgentProfileV1
  channelModel: string; channelWorkspaceRoot: string; channelEnabled: boolean
  gw: ReturnType<typeof useImGatewaySettings>; onAddProvider: ClawAddImDialogProps['onAddProvider']
  onDeleteChannel?: ClawAddImDialogProps['onDeleteChannel']; onClose: () => void; t: ClawAddImDialogProps['t']
}) {
  const { mode, busy, setBusy, setError, setCopied, bindingPayload, existingChannel, visibleProviderCount, provider, connectionMode, resolvedPlatformCredential, agentProfile, channelModel, channelWorkspaceRoot, channelEnabled, gw, onAddProvider, onDeleteChannel, onClose, t } = params
  const copyBindingPayload = async (): Promise<void> => {
    try { setError(null); await navigator.clipboard.writeText(bindingPayload); setCopied(true); window.setTimeout(() => setCopied(false), COPY_RESET_MS) }
    catch (e) {
      try { if (copyTextFallback(bindingPayload)) { setCopied(true); window.setTimeout(() => setCopied(false), COPY_RESET_MS); return } } catch { /* fall through */ }
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const submitChannel = async (): Promise<void> => {
    const isEdit = mode === 'edit'
    if (busy || (isEdit ? !existingChannel : visibleProviderCount === 0)) return
    if (connectionMode === 'official-install-qr' && !resolvedPlatformCredential) { setError(t('clawAddImOfficialCredentialWaiting')); return }
    setBusy(true); setError(null)
    try {
      await onAddProvider(isEdit ? existingChannel!.provider : provider, { ...agentProfile, name: agentProfile.name.trim(), description: agentProfile.description.trim() }, resolvedPlatformCredential, {
        ...(isEdit ? { channelId: existingChannel!.id } : {}),
        model: channelModel, workspaceRoot: channelWorkspaceRoot.trim(), enabled: channelEnabled,
        im: { enabled: gw.imEnabled, port: gw.imPort, path: gw.imPath, secret: gw.secret.trim(), mode: gw.runMode, responseTimeoutMs: gw.responseTimeoutSec * 1000 }
      })
      onClose()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const handleDeleteChannel = async (channel: ClawImChannelV1): Promise<void> => {
    if (busy || typeof onDeleteChannel !== 'function' || !window.confirm(t('clawDeleteImConfirm', { name: channel.label }))) return
    setBusy(true); setError(null)
    try { await onDeleteChannel(channel.id); onClose() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return { copyBindingPayload, submitChannel, handleDeleteChannel }
}

function useClawChannelFields(sel: ReturnType<typeof useClawDialogSelection>, onClose: () => void, resetQr: () => void, cancelQr: () => void, setError: (e: string | null) => void) {
  const [platformCredential, setPlatformCredential] = useState<ClawImPlatformCredentialV1 | undefined>()
  const [activeStep, setActiveStep] = useState<ClawDialogStep>('defaults')
  const [advancedSettingsOpen, setAdvancedSettingsOpen] = useState(false)
  const [officialInstallTarget, setOfficialInstallTarget] = useState<ClawInstallTarget>('feishu')
  const [channelModel, setChannelModel] = useState<string>(DEFAULT_CLAW_MODEL)
  const [channelWorkspaceRoot, setChannelWorkspaceRoot] = useState('')
  const [channelEnabled, setChannelEnabled] = useState(true)
  const [showSecret, setShowSecret] = useState(false)
  const [agentProfile, setAgentProfile] = useState<ClawImAgentProfileV1>(() => blankAgentProfile(sel.effectiveProvider === 'weixin' ? 'weixin' : 'feishu'))

  useEffect(() => {
    resetQr(); setError(null); setActiveStep('defaults'); setAdvancedSettingsOpen(false)
    const ch = sel.existingChannel, target = ch ? resolveChannelTarget(ch) : (sel.provider === 'weixin' ? 'weixin' : 'feishu')
    setOfficialInstallTarget(target); setChannelModel(ch ? ch.model : 'auto'); setChannelWorkspaceRoot(ch?.workspaceRoot || '')
    setChannelEnabled(ch ? ch.enabled : true); setAgentProfile(ch ? resolveChannelProfile(ch, target) : blankAgentProfile(target))
    setPlatformCredential(ch?.platformCredential)
    return cancelQr
  }, [sel.existingChannel, sel.provider])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return {
    platformCredential, setPlatformCredential, activeStep, setActiveStep, advancedSettingsOpen, setAdvancedSettingsOpen,
    officialInstallTarget, setOfficialInstallTarget, channelModel, setChannelModel, channelWorkspaceRoot, setChannelWorkspaceRoot,
    channelEnabled, setChannelEnabled, showSecret, setShowSecret, agentProfile,
    updateAgentProfile: (patch: Partial<ClawImAgentProfileV1>) => setAgentProfile((p) => ({ ...p, ...patch }))
  }
}

export function useClawAddImDialogState(props: ClawAddImDialogProps) {
  const { mode, onClose, onAddProvider, onDeleteChannel, t } = props
  const sel = useClawDialogSelection(props)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const gw = useImGatewaySettings(setError)
  const officialInstallProvider = isOfficialInstallProvider(sel.effectiveProvider) && sel.selectedOption.connectionMode === 'official-install-qr' ? sel.effectiveProvider : null
  const fieldsRef: { target: ClawInstallTarget; setCred: (c: ClawImPlatformCredentialV1 | undefined) => void } = { target: 'feishu', setCred: () => undefined }
  const qr = useClawInstallQr({
    t,
    getRequest: () => (officialInstallProvider ? { provider: officialInstallProvider, options: { isLark: officialInstallProvider === 'feishu' && fieldsRef.target === 'lark' } } : null),
    onBeforeLoading: () => { setError(null); fieldsRef.setCred(undefined) },
    onPollDone: (poll) => { if (poll.kind !== 'managed') fieldsRef.setCred(createConnectPhoneCredential(poll)) }
  })
  const f = useClawChannelFields(sel, onClose, qr.resetInstallQr, qr.cancelInstallAttempt, setError)
  fieldsRef.target = f.officialInstallTarget; fieldsRef.setCred = f.setPlatformCredential
  const resolvedPlatformCredential = f.platformCredential ?? sel.existingChannel?.platformCredential
  const defaultWorkspacePreview = useMemo(() => clawDefaultChannelWorkspacePreview(sel.effectiveProvider, f.officialInstallTarget, resolvedPlatformCredential, sel.existingChannel?.id), [sel.effectiveProvider, sel.existingChannel?.id, f.officialInstallTarget, resolvedPlatformCredential])
  const bindingPayload = useMemo(() => buildBindingPayload({
    effectiveProvider: sel.effectiveProvider, endpoint: gw.endpoint, connectionMode: sel.selectedOption.connectionMode,
    officialInstallTarget: f.officialInstallTarget, credentialHints: sel.selectedOption.credentialHints ?? [], agentProfile: f.agentProfile, channelId: sel.existingChannel?.id, secret: gw.secret
  }), [f.agentProfile, gw.endpoint, gw.secret, f.officialInstallTarget, sel.effectiveProvider, sel.existingChannel?.id, sel.selectedOption])
  const actions = useClawDialogActions({
    mode, busy, setBusy, setError, setCopied, bindingPayload, existingChannel: sel.existingChannel, visibleProviderCount: sel.visibleProviderOptions.length,
    provider: sel.provider, connectionMode: sel.selectedOption.connectionMode, resolvedPlatformCredential, agentProfile: f.agentProfile,
    channelModel: f.channelModel, channelWorkspaceRoot: f.channelWorkspaceRoot, channelEnabled: f.channelEnabled, gw, onAddProvider, onDeleteChannel, onClose, t
  })
  const derived = computeDialogDerived({
    mode, manageStage: sel.manageStage, activeStep: f.activeStep, busy,
    noVisibleProvider: sel.visibleProviderOptions.length === 0, noEditableChannel: mode === 'edit' && sel.editableChannels.length === 0,
    requiresOfficialInstall: sel.selectedOption.connectionMode === 'official-install-qr', resolvedPlatformCredential, secret: gw.secret, t
  })
  const enterManageConfigure = (channelId = sel.selectedChannelId): void => { if (!channelId) return; sel.setSelectedChannelId(channelId); f.setActiveStep('defaults'); sel.setManageStage('configure') }
  const handlePrimaryAction = async (): Promise<void> => {
    if (derived.isManageSelection) { enterManageConfigure(); return }
    if (!derived.atLastStep) { f.setActiveStep(CLAW_DIALOG_STEPS[derived.activeStepIndex + 1].id); return }
    await actions.submitChannel()
  }
  return {
    dialogTitle: derived.dialogTitle, dialogSubtitle: derived.dialogSubtitle, showEmptyState: derived.showEmptyState, isManageSelection: derived.isManageSelection,
    ctx: {
      ...gw, ...derived, ...actions, ...f, bindingPayload, busy, copied, defaultWorkspacePreview, effectiveProvider: sel.effectiveProvider,
      editableChannels: sel.editableChannels, enterManageConfigure, error, existingChannel: sel.existingChannel,
      goToPreviousStep: () => { if (derived.activeStepIndex > 0) f.setActiveStep(CLAW_DIALOG_STEPS[derived.activeStepIndex - 1].id) },
      handlePrimaryAction, installQr: qr.installQr, mode, noEditableChannel: mode === 'edit' && sel.editableChannels.length === 0,
      onClose, onDeleteChannel, providerConfigured: sel.configuredProviders.has(sel.effectiveProvider),
      qrValue: sel.selectedOption.connectionMode === 'official-install-qr' && qr.installQr.url ? qr.installQr.url : bindingPayload,
      requiresOfficialInstall: sel.selectedOption.connectionMode === 'official-install-qr', resolvedPlatformCredential, returnToManageSelection: () => sel.setManageStage('select'),
      selectedChannelId: sel.selectedChannelId, selectedCredentialHints: sel.selectedOption.credentialHints ?? [], selectedOption: sel.selectedOption,
      startOfficialInstallQr: qr.startOfficialInstallQr, t
    }
  }
}
