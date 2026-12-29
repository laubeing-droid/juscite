import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import type { BalanceSnapshot } from '@shared/ds-gui-api'
import {
  jusciteSettingsPatch, getActiveAgentApiKey, getJusciteRuntimeSettings,
  getModelProviderSettings, isJusciteModelAuthConfigured,
  type AppSettingsPatch, type AppSettingsV1
} from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { ensureStepUp } from '../agent/runtime-request'
import { applyTheme, applyUiFontScale } from '../lib/apply-theme'
import { emitRendererSettingsChanged } from '../lib/keyboard-shortcut-settings'
import { SETTINGS_INPUT_CLASS } from '../lib/ui-constants'
import { useChatStore, type SettingsRouteSection } from '../store/chat-store'
import { useSlotEntries } from '../slots/SlotOutlet'
import { useSettingsGuiUpdate } from './use-settings-gui-update'
import { coerceRendererSettings, hasValidPort, listSettingsText, mergeSettings, splitSettingsList } from './settings-utils'
import type { InlineNotice } from './settings-controls'
import { BalanceCardView, balanceErrorLabel } from './settings-balance-helpers'
import { SettingsCategoryBody, SettingsStatusHeader, SettingsTabsNav, type SaveStatus, type SettingsCategory } from './settings-view-chrome'
import { createWorkspacePickers, useSettingsDiagnostics, useSettingsSecrets, useSettingsSkillRoots } from './settings-view-hooks'

export { balanceErrorLabel }

export function BalanceCard(): ReactElement {
  const { i18n } = useTranslation('settings')
  const mounted = useRef(true)
  const [state, setState] = useState<{ snapshot: BalanceSnapshot | null; stale: boolean; errorCode: string | null; busy: boolean }>({
    snapshot: null, stale: false, errorCode: null, busy: false
  })

  useEffect(() => {
    mounted.current = true
    const bridge = typeof window !== 'undefined' ? window.dsGui : undefined
    if (!bridge || typeof bridge.getBalance !== 'function') {
      setState({ snapshot: { ok: false, code: 'bridge_unavailable' }, stale: false, errorCode: null, busy: false })
      return () => { mounted.current = false }
    }
    void bridge.getBalance().then(
      (value) => { if (mounted.current) setState({ snapshot: value, stale: false, errorCode: null, busy: false }) },
      () => { if (mounted.current) setState({ snapshot: { ok: false, code: 'balance_unavailable' }, stale: false, errorCode: 'balance_unavailable', busy: false }) }
    )
    return () => { mounted.current = false }
  }, [])

  const refresh = async (): Promise<void> => {
    const bridge = typeof window !== 'undefined' ? window.dsGui : undefined
    if (!bridge || typeof bridge.refreshBalance !== 'function') {
      setState((prev) => ({ ...prev, errorCode: 'bridge_unavailable', stale: prev.snapshot?.ok === true ? true : prev.stale }))
      return
    }
    setState((prev) => ({ ...prev, busy: true, errorCode: null }))
    try {
      const value = await bridge.refreshBalance()
      if (!mounted.current) return
      setState((prev) => value.ok
        ? { snapshot: value, stale: false, errorCode: null, busy: false }
        : { ...prev, busy: false, errorCode: value.code, stale: prev.snapshot?.ok === true ? true : prev.stale })
    } catch {
      if (mounted.current) setState((prev) => ({ ...prev, busy: false, errorCode: 'balance_unavailable', stale: prev.snapshot?.ok === true ? true : prev.stale }))
    }
  }

  return <BalanceCardView snapshot={state.snapshot} stale={state.stale} errorCode={state.errorCode} busy={state.busy} locale={i18n.language} onRefresh={() => void refresh()} />
}

function useSettingsMcpState(
  category: SettingsCategory, busy: boolean, t: (k: string, o?: Record<string, unknown>) => string,
  setPendingRuntimeReconnect: (v: boolean) => void, refreshJusciteDiagnostics: () => Promise<void>
) {
  const [mcpConfigPath, setMcpConfigPath] = useState('~/.juscite/mcp.json')
  const [mcpConfigText, setMcpConfigText] = useState('')
  const [mcpConfigExists, setMcpConfigExists] = useState(false)
  const [mcpLoading, setMcpLoading] = useState(false)
  const [mcpLoaded, setMcpLoaded] = useState(false)
  const [mcpBusy, setMcpBusy] = useState(false)
  const [mcpNotice, setMcpNotice] = useState<InlineNotice | null>(null)
  const [mcpConfigDirty, setMcpConfigDirty] = useState(false)

  const loadMcpConfig = async (): Promise<void> => {
    if (typeof window.dsGui?.getDeepseekConfigFile !== 'function') return
    setMcpLoading(true); setMcpNotice(null)
    try {
      const cfg = await window.dsGui.getDeepseekConfigFile()
      setMcpConfigPath(cfg.path); setMcpConfigText(cfg.content); setMcpConfigExists(cfg.exists); setMcpLoaded(true); setMcpConfigDirty(false)
    } catch (e) { setMcpNotice({ tone: 'error', message: e instanceof Error ? e.message : String(e) }) }
    finally { setMcpLoading(false) }
  }
  useEffect(() => { if (category === 'agents' && !mcpLoaded && !mcpLoading) void loadMcpConfig() }, [category, mcpLoaded, mcpLoading])
  useEffect(() => {
    const onFocus = (): void => { if (category === 'agents') { if (!mcpConfigDirty) void loadMcpConfig(); void refreshJusciteDiagnostics() } }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [category, mcpConfigDirty, refreshJusciteDiagnostics])
  const updateMcpConfigText = useCallback((content: string): void => { setMcpConfigText(content); setMcpConfigDirty(true) }, [])

  const saveMcpConfig = async (content = mcpConfigText): Promise<boolean> => {
    if (typeof window.dsGui?.setDeepseekConfigFile !== 'function') { setMcpNotice({ tone: 'error', message: '本机连接配置通道尚未装配。' }); return false }
    setMcpBusy(true); setMcpNotice(null)
    try {
      if (!await ensureStepUp()) throw new Error('请完成身份验证后保存连接配置。')
      const result = await window.dsGui.setDeepseekConfigFile(content)
      setMcpConfigPath(result.path); setMcpConfigExists(true); setMcpConfigText(content); setMcpConfigDirty(false)
      if (busy) { setPendingRuntimeReconnect(true) }
      else { const connected = await rendererRuntimeClient.reconnectRuntime({ forceRestart: true }); if (!connected.ready) throw new Error('配置已保存，运行时尚未连接；请在连接状态中重试。') }
      void refreshJusciteDiagnostics(); await loadMcpConfig()
      setMcpNotice({ tone: result.nativeAudit?.recorded === false ? 'info' : 'success', message: t('mcpSaved', { path: result.path }) + (result.nativeAudit?.recorded === false ? ' 部分完成：配置已保存，但操作审计未写入（' + (result.nativeAudit.code || '审计不可达') + '）。' : '') + ' 访问保护开启时，请重新登录后测试。' })
      return true
    } catch (e) { setMcpNotice({ tone: 'error', message: e instanceof Error ? e.message : String(e) }); return false }
    finally { setMcpBusy(false) }
  }
  const openMcpConfigDir = async (): Promise<void> => {
    if (typeof window.dsGui?.openDeepseekConfigDir !== 'function') return
    const result = await window.dsGui.openDeepseekConfigDir()
    if (!result.ok) setMcpNotice({ tone: 'error', message: result.message ?? t('applyFailed') })
  }
  return { mcpConfigPath, mcpConfigExists, mcpConfigText, setMcpConfigText: updateMcpConfigText, mcpLoading, mcpBusy, mcpNotice, mcpConfigDirty, saveMcpConfig, loadMcpConfig, openMcpConfigDir }
}

function useSettingsFormPersistence(
  form: AppSettingsV1 | null, setForm: (next: AppSettingsV1) => void, busy: boolean,
  applyI18n: (l: AppSettingsV1['locale']) => Promise<void>, reloadUiSettings: () => Promise<void>, probeRuntime: (m: 'background') => void
) {
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [pendingRuntimeReconnect, setPendingRuntimeReconnect] = useState(false)
  const pendingModel = useRef<{ model: string; providerId: string } | null>(null)
  const applyConnectedModel = (): void => {
    const selected = pendingModel.current
    pendingModel.current = null
    if (selected) useChatStore.getState().setComposerModel(selected.model, selected.providerId)
  }
  const saveTimer = useRef<number | null>(null), statusTimer = useRef<number | null>(null), draftVersion = useRef(0)
  useEffect(() => () => { if (saveTimer.current) window.clearTimeout(saveTimer.current); if (statusTimer.current) window.clearTimeout(statusTimer.current) }, [])

  const persistSettings = async (snapshot: AppSettingsV1, version: number): Promise<void> => {
    if (!hasValidPort(snapshot)) return
    setSaveStatus('saving'); setSaveError(null)
    try {
      const next = coerceRendererSettings(await rendererRuntimeClient.setSettings(snapshot))
      if (version !== draftVersion.current) return
      setForm(next); emitRendererSettingsChanged(next); await applyI18n(next.locale); void reloadUiSettings(); void probeRuntime('background')
      if (version !== draftVersion.current) return
      if (next.nativeAudit?.recorded === false) setSaveError('设置已保存在本机，但操作审计未写入：' + (next.nativeAudit.code || '审计通道不可用'))
      setSaveStatus(next.nativeAudit?.recorded === false ? 'partial' : 'saved')
      if (statusTimer.current) window.clearTimeout(statusTimer.current)
      statusTimer.current = window.setTimeout(() => { if (version === draftVersion.current && next.nativeAudit?.recorded !== false) setSaveStatus('idle'); statusTimer.current = null }, 1500)
    } catch (e) { if (version === draftVersion.current) { setSaveError(e instanceof Error ? e.message : String(e)); setSaveStatus('error') } }
  }
  const scheduleSave = (next: AppSettingsV1): void => {
    const version = ++draftVersion.current
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    if (statusTimer.current) { window.clearTimeout(statusTimer.current); statusTimer.current = null }
    setSaveError(null)
    if (!hasValidPort(next)) { setSaveStatus('idle'); return }
    setSaveStatus('saving')
    saveTimer.current = window.setTimeout(() => { saveTimer.current = null; void persistSettings(next, version) }, 450)
  }
  const flushPendingSave = async (): Promise<void> => {
    if (!form || !hasValidPort(form)) return
    draftVersion.current += 1
    if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null }
    if (statusTimer.current) { window.clearTimeout(statusTimer.current); statusTimer.current = null }
    await persistSettings(form, draftVersion.current)
  }
  const saveModelSettings = async (partial: AppSettingsPatch, reconnect: boolean): Promise<AppSettingsV1> => {
    if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null }
    const version = ++draftVersion.current
    const next = coerceRendererSettings(await rendererRuntimeClient.setSettings(mergeSettings(form!, partial)))
    if (version !== draftVersion.current) throw new Error('设置已再次修改，请保存当前内容后应用模型。')
    setForm(next); emitRendererSettingsChanged(next); setSaveStatus(next.nativeAudit?.recorded === false ? 'partial' : 'saved')
    setSaveError(next.nativeAudit?.recorded === false ? '设置已保存在本机，但操作审计未写入：' + (next.nativeAudit.code || '审计通道不可用') : null)
    if (reconnect) {
      // Only an explicit model activation replaces the current composer selection.
      const { model, providerId } = next.agents.juscite
      pendingModel.current = partial.agents?.juscite?.model && providerId ? { model, providerId } : null
      if (busy) { setPendingRuntimeReconnect(true) }
      else {
        const connected = await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
        if (!connected.ready) throw new Error('设置已保存，运行时尚未连接；请在连接状态中重试。')
        if (version === draftVersion.current) applyConnectedModel()
      }
    }
    void probeRuntime('background'); return next
  }
  const applyPendingRuntimeReconnect = async (): Promise<void> => {
    try { const connected = await rendererRuntimeClient.reconnectRuntime({ forceRestart: true }); if (connected.ready) { applyConnectedModel(); setPendingRuntimeReconnect(false) } }
    catch (e) { setSaveError(e instanceof Error ? e.message : String(e)) }
  }
  const sharedApiKey = form ? getModelProviderSettings(form).apiKey : ''
  return { saveStatus, saveError, setSaveError, pendingRuntimeReconnect, setPendingRuntimeReconnect, draftVersion, scheduleSave, flushPendingSave, saveModelSettings, applyPendingRuntimeReconnect, sharedApiKey }
}

function useSettingsRouteSync(
  form: AppSettingsV1 | null, category: SettingsCategory, setCategory: (c: SettingsCategory) => void,
  settingsSection: SettingsRouteSection, sectionRefs: Record<'agents' | 'skill' | 'mcp' | 'permissions', React.RefObject<HTMLDivElement | null>>
) {
  const initializedCategory = useRef(false)
  useEffect(() => { if (form && !initializedCategory.current) { initializedCategory.current = true; if (!isJusciteModelAuthConfigured(form)) setCategory('general') } }, [form, setCategory])
  useEffect(() => {
    if (settingsSection === 'general') { setCategory('general'); return }
    if (settingsSection === 'claw') { setCategory('claw'); return }
    if (settingsSection === 'shortcuts') { setCategory('shortcuts'); return }
    if (settingsSection === 'mcp') { setCategory('model'); return }
    setCategory('agents')
  }, [settingsSection, setCategory])
  useEffect(() => {
    if (!form || category !== 'agents' || ['general', 'claw', 'shortcuts', 'guiUpdate'].includes(settingsSection)) return
    const target = sectionRefs[settingsSection as 'agents' | 'skill' | 'mcp']?.current
    if (target) window.requestAnimationFrame(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }, [category, form, settingsSection, sectionRefs])
}

function useSettingsStoreSlice() {
  return {
    setRoute: useChatStore((s) => s.setRoute), settingsReturnRoute: useChatStore((s) => s.settingsReturnRoute),
    settingsSection: useChatStore((s) => s.settingsSection), mcpThreadId: useChatStore((s) => s.activeThreadId),
    openCode: useChatStore((s) => s.openCode), openIm: useChatStore((s) => s.openIm), openSchedule: useChatStore((s) => s.openSchedule),
    openInitialSetup: useChatStore((s) => s.openInitialSetup), openPlugins: useChatStore((s) => s.openPlugins),
    applyI18n: useChatStore((s) => s.applyI18nFromSettings), reloadUiSettings: useChatStore((s) => s.reloadUiSettings),
    probeRuntime: useChatStore((s) => s.probeRuntime), busy: useChatStore((s) => s.busy)
  }
}

function useSettingsBootstrap(category: SettingsCategory) {
  const [form, setForm] = useState<AppSettingsV1 | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [logPath, setLogPath] = useState('')
  const [logDirOpenError, setLogDirOpenError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    if (typeof window.dsGui === 'undefined') { setLoadError('PRELOAD_BRIDGE'); return }
    void rendererRuntimeClient.getSettings({ forceRefresh: true }).then(
      (s) => { if (!cancelled) setForm(coerceRendererSettings(s)) },
      (e: unknown) => { if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e)) }
    )
    return () => { cancelled = true }
  }, [])
  useEffect(() => { if (form?.theme && form?.uiFontScale) { applyTheme(form.theme); applyUiFontScale(form.uiFontScale) } }, [form?.theme, form?.uiFontScale])
  useEffect(() => { if (typeof window.dsGui?.getLogPath === 'function') void window.dsGui.getLogPath().then(setLogPath).catch(() => undefined) }, [category])
  return { form, setForm, loadError, logPath, logDirOpenError, setLogDirOpenError }
}

function buildSectionContext(args: Record<string, any>): Record<string, any> {
  const { form, update, store, persist, secrets, pickers, guiUpdate, sectionRefs, skillRoots, mcp, diag, setCategory } = args
  const juscite = getJusciteRuntimeSettings(form), provider = getModelProviderSettings(form)
  return {
    t: args.t, tCommon: args.tCommon, form, provider, juscite, activeApiKey: getActiveAgentApiKey(form), update,
    saveModelSettings: persist.saveModelSettings, updateJuscite: (patch: Partial<AppSettingsV1['agents']['juscite']>) => update({ agents: jusciteSettingsPatch(patch) }),
    updateSharedCredential: (patch: { apiKey?: string; baseUrl?: string }) => update({ provider: patch }),
    sharedApiKey: provider.apiKey, sharedBaseUrl: provider.baseUrl,
    showApiKey: secrets.showApiKey, setShowApiKey: (n: SetStateAction<boolean>) => secrets.revealSecret('apiKey', n),
    showRuntimeToken: secrets.showRuntimeToken, setShowRuntimeToken: (n: SetStateAction<boolean>) => secrets.revealSecret('runtimeToken', n),
    portError: args.portError, selectControlClass: SETTINGS_INPUT_CLASS,
    openOnboardingPreview: () => void persist.flushPendingSave().then(() => store.openInitialSetup('preview')),
    ...pickers, workspacePickerError: args.workspacePickerError, clawWorkspacePickerError: args.clawWorkspacePickerError, ...guiUpdate,
    logPath: args.logPath, logDirOpenError: args.logDirOpenError, setLogDirOpenError: args.setLogDirOpenError,
    scrollToAgentSection: (target: 'agents' | 'skill' | 'mcp' | 'permissions') => sectionRefs[target]?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    ...sectionRefs, ...skillRoots, openPlugins: store.openPlugins, settingsSection: store.settingsSection, mcpThreadId: store.mcpThreadId,
    canRestartMcp: async () => (await ensureStepUp()) && !useChatStore.getState().busy,
    getMcpThreadId: () => useChatStore.getState().activeThreadId,
    ...mcp, ...diag, openMemorySettings: () => setCategory('memory'), splitSettingsList, listSettingsText
  }
}

export function SettingsView(): ReactElement {
  const { t } = useTranslation('settings'), { t: tCommon } = useTranslation('common'), store = useSettingsStoreSlice()
  const [category, setCategory] = useState<SettingsCategory>('general'), [pluginSettingsKey, setPluginSettingsKey] = useState<string | null>(null)
  const [workspacePickerError, setWorkspacePickerError] = useState<string | null>(null), [clawWorkspacePickerError, setClawWorkspacePickerError] = useState<string | null>(null)
  const agentsSectionRef = useRef<HTMLDivElement | null>(null), skillSectionRef = useRef<HTMLDivElement | null>(null), mcpSectionRef = useRef<HTMLDivElement | null>(null), permissionsSectionRef = useRef<HTMLDivElement | null>(null)
  const sectionRefs = useMemo(() => ({ agents: agentsSectionRef, skill: skillSectionRef, mcp: mcpSectionRef, permissions: permissionsSectionRef }), [])
  const slotPages = useSlotEntries('sidebar.pages'), boot = useSettingsBootstrap(category)
  const persist = useSettingsFormPersistence(boot.form, boot.setForm, store.busy, store.applyI18n, store.reloadUiSettings, store.probeRuntime)
  const secrets = useSettingsSecrets(boot.form, persist.draftVersion, boot.setForm, persist.setSaveError)
  const diag = useSettingsDiagnostics(boot.form?.workspaceRoot, category)
  const mcp = useSettingsMcpState(category, store.busy, t, persist.setPendingRuntimeReconnect, diag.refreshJusciteDiagnostics)
  const skillRoots = useSettingsSkillRoots(boot.form?.workspaceRoot, tCommon, t)
  const guiUpdate = useSettingsGuiUpdate({ category: ['personalisation', 'legal', 'cache', 'logs', 'license'].includes(category) ? 'general' : category as Exclude<SettingsCategory, 'personalisation' | 'legal' | 'cache' | 'logs' | 'license'>, channel: boot.form?.guiUpdate?.channel, form: boot.form, t })
  useSettingsRouteSync(boot.form, category, setCategory, store.settingsSection, sectionRefs)
  const portError = useMemo(() => (boot.form && typeof getJusciteRuntimeSettings(boot.form).port === 'number' && !hasValidPort(boot.form) ? t('portInvalid') : null), [boot.form, t])

  const goBack = (): void => { void (async () => { await persist.flushPendingSave(); await store.reloadUiSettings(); if (store.settingsReturnRoute === 'claw') { store.openIm(); return } if (store.settingsReturnRoute === 'schedule') { store.openSchedule(); return } if (store.settingsReturnRoute === 'plugins') { store.setRoute('plugins'); return } await store.openCode() })() }
  if (boot.loadError) return <div className="flex h-full flex-col items-center justify-center gap-4 bg-ds-main p-6 text-center"><p role="alert" className="max-w-md text-sm text-red-700 dark:text-red-300">{boot.loadError === 'PRELOAD_BRIDGE' ? t('preloadBridgeError') : t('loadFailed', { message: boot.loadError })}</p><button type="button" className="rounded-xl bg-ds-userbubble px-4 py-2 text-sm font-medium text-ds-userbubbleFg" onClick={goBack}>{t('back')}</button></div>
  if (!boot.form) return <div role="status" className="flex h-full items-center justify-center bg-ds-main text-ds-faint">{t('loading')}</div>

  const update = (partial: AppSettingsPatch): void => {
    const next = mergeSettings(boot.form!, partial); boot.setForm(next)
    if (partial.locale) void store.applyI18n(partial.locale)
    if (partial.guiUpdate?.channel && partial.guiUpdate.channel !== boot.form!.guiUpdate.channel) guiUpdate.resetGuiUpdateState()
    persist.scheduleSave(next)
  }
  const ctx = buildSectionContext({ t, tCommon, form: boot.form, update, store, persist, secrets, pickers: createWorkspacePickers(boot.form, update, setWorkspacePickerError, setClawWorkspacePickerError), guiUpdate, sectionRefs, skillRoots, mcp, diag, setCategory, portError, workspacePickerError, clawWorkspacePickerError, logPath: boot.logPath, logDirOpenError: boot.logDirOpenError, setLogDirOpenError: boot.setLogDirOpenError })
  const pluginEntries = slotPages.filter((e) => e.decl.settingsTab).map((e) => ({ key: e.decl.key!, label: (typeof e.decl.label === 'function' ? e.decl.label() : e.decl.label) ?? e.decl.id, plugin: true }))

  return (
    <div className="ds-drag flex h-full min-h-0 w-full min-w-0 flex-col bg-ds-main">
      <header className="ds-no-drag flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-ds-border px-5 py-3">
        <div className="flex items-center gap-4"><button type="button" onClick={goBack} className="rounded-md px-2 py-1.5 text-[13px] text-ds-muted hover:bg-ds-hover">← {t('back')}</button><span className="font-medium text-ds-ink">{t('title')}</span></div>
      </header>
      <SettingsTabsNav pluginEntries={pluginEntries} category={category} pluginSettingsKey={pluginSettingsKey} onSelectPlugin={setPluginSettingsKey} onSelectCategory={(cat) => { setPluginSettingsKey(null); setCategory(cat) }} t={t} />
      <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${pluginSettingsKey || category}`} className="ds-no-drag min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-8">
        <div className="mx-auto w-full min-w-0 max-w-3xl">
          {!isJusciteModelAuthConfigured(boot.form) && !pluginSettingsKey && category === 'model' ? <div className="mb-6 rounded-2xl border border-amber-300/80 bg-amber-50/95 px-5 py-4 text-amber-950 shadow-sm dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100"><div className="text-[15px] font-semibold">{t('apiKeyRequiredTitle')}</div><p className="mt-1 text-[13px] leading-6 text-amber-900/90 dark:text-amber-100/90">{t('apiKeyRequiredBody')}</p></div> : null}
          {!pluginSettingsKey ? (
            <SettingsStatusHeader t={t} portError={portError} saveStatus={persist.saveStatus} saveError={persist.saveError} reconnectBadge={persist.pendingRuntimeReconnect ? <span role="status" className="flex items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1 text-[12px] font-medium text-amber-700 dark:bg-amber-950/35 dark:text-amber-200">已保存·待重连生效<button type="button" className="rounded-full border border-amber-500/40 px-2 py-0.5 text-[12px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-200" onClick={() => void persist.applyPendingRuntimeReconnect()}>立即重连</button></span> : null} />
          ) : null}
          {persist.saveError && <p role="alert" className="mb-4 rounded-md border border-ds-border p-3 text-[13px] text-ds-ink">{persist.saveStatus === 'partial' ? '部分完成：' : '设置操作未完成：'}{persist.saveError}</p>}
          {!pluginSettingsKey && (category === 'model' || category === 'agents') ? <BalanceCard /> : null}
          <SettingsCategoryBody category={category} pluginSettingsKey={pluginSettingsKey} hasMemoryLibraryPage={slotPages.some((e) => e.decl.key === 'memory-library')} ctx={ctx} onSelectCategory={setCategory} />
        </div>
      </div>
    </div>
  )
}
