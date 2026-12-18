import type { ReactElement, SetStateAction } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BalanceSnapshot } from '@shared/ds-gui-api'
import {
  jusciteSettingsPatch,
  type AppSettingsPatch,
  getActiveAgentApiKey,
  getJusciteRuntimeSettings,
  getModelProviderSettings,
  isJusciteModelAuthConfigured,
  isJusciteRuntimeInsecure,
  type AppSettingsV1,
} from '@shared/app-settings'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { ensureStepUp } from '../agent/runtime-request'
import { getProvider } from '../agent/registry'
import type {
  CoreMemoryRecordJson,
  CoreRuntimeInfoJson,
  CoreRuntimeToolDiagnosticsJson
} from '../agent/juscite-contract'
import { applyTheme, applyUiFontScale } from '../lib/apply-theme'
import { formatWorkspacePickerError } from '../lib/format-workspace-picker-error'
import {
  joinFsPath,
  loadPreferredSkillRootId,
  savePreferredSkillRootId,
  type SkillRootId
} from '../lib/skill-root-preference'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'
import { useChatStore, type SettingsRouteSection } from '../store/chat-store'
import { SlotOutlet, useSlotEntries } from '../slots/SlotOutlet'
import { useSettingsGuiUpdate } from './use-settings-gui-update'
import {
  DEFAULT_WORKSPACE_ROOT,
  coerceRendererSettings,
  hasValidPort,
  listSettingsText,
  mergeSettings,
  splitSettingsList
} from './settings-utils'
import { loadJusciteDiagnostics } from '../lib/load-juscite-diagnostics'
import { emitRendererSettingsChanged } from '../lib/keyboard-shortcut-settings'
import {
  AgentsSettingsSection,
  ClawSettingsSection,
  GeneralSettingsSection,
  GuiUpdateSettingsSection,
  KeyboardShortcutsSettingsSection,
  PersonalisationSection,
  ModelGatewaySettingsSection
} from './settings-sections'

type SettingsCategory = 'personalisation' | 'license' | 'cache' | 'logs' | 'legal' | 'general' | 'model' | 'agents' | 'memory' | 'claw' | 'shortcuts' | 'guiUpdate'
import { AppearanceSettingsSection } from './settings-section-appearance'
import { LegalSettingsSection } from './settings-section-legal'
import { CacheSettingsSection, OperationLogsSettingsSection } from './settings-section-maintenance'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'partial' | 'error'
type SettingsPatch = AppSettingsPatch
type SkillRootOption = {
  id: SkillRootId
  label: string
  path: string
  available: boolean
}
type InlineNotice = {
  tone: 'success' | 'error' | 'info'
  message: string
}
// P13-W38 A0441：DeepSeek 余额卡（仅消费主进程去密钥快照；Key 永不进此面）。
const BALANCE_REASON_LABELS: Record<string, string> = {
  non_official_endpoint: '仅官方 DeepSeek 端点支持余额显示',
  balance_parse_failed: '余额响应格式异常（balance_parse_failed）',
  outbound_blocked: '隐私保护已开启或联网许可未确认，未发送余额请求',
  missing_api_key: '未配置 DeepSeek API Key',
  balance_fetch_failed: '余额查询失败（网络不可达）',
  balance_timeout: '余额查询超时',
  balance_redirect_refused: '余额接口重定向已拒绝',
  balance_http_error: '余额接口返回错误状态',
  balance_snapshot_write_failed: '余额快照写入失败',
  balance_unavailable: '余额服务暂不可用',
  no_snapshot: '尚未查询余额，点击刷新获取快照',
  bridge_unavailable: '本机余额通道不可用',
  access_login_required: '访问保护要求先重新验证身份',
  access_denied: '访问保护要求先重新验证身份',
  access_protection_unavailable: '访问保护暂不可用，请稍后重试'
}

export function balanceErrorLabel(code: string): string {
  return BALANCE_REASON_LABELS[code] ?? `余额不可用（${code}）`
}

function formatBalanceAmount(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : '—'
}

function formatBalanceTime(timestamp: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).format(new Date(timestamp))
  } catch {
    return new Date(timestamp).toISOString()
  }
}

export function BalanceCard(): ReactElement {
  const { i18n } = useTranslation('settings')
  const mounted = useRef(true)
  const [state, setState] = useState<{
    snapshot: BalanceSnapshot | null
    stale: boolean
    errorCode: string | null
    busy: boolean
  }>({ snapshot: null, stale: false, errorCode: null, busy: false })

  useEffect(() => {
    mounted.current = true
    const bridge = typeof window !== 'undefined' ? window.dsGui : undefined
    if (!bridge || typeof bridge.getBalance !== 'function') {
      setState({ snapshot: { ok: false, code: 'bridge_unavailable' }, stale: false, errorCode: null, busy: false })
      return () => { mounted.current = false }
    }
    void bridge.getBalance().then((value) => {
      if (!mounted.current) return
      setState({ snapshot: value, stale: false, errorCode: null, busy: false })
    }).catch(() => {
      if (!mounted.current) return
      setState({ snapshot: { ok: false, code: 'balance_unavailable' }, stale: false, errorCode: 'balance_unavailable', busy: false })
    })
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
      if (!mounted.current) return
      setState((prev) => ({ ...prev, busy: false, errorCode: 'balance_unavailable', stale: prev.snapshot?.ok === true ? true : prev.stale }))
    }
  }

  const snapshot = state.snapshot
  const ok = snapshot?.ok === true ? snapshot : null
  const failure = snapshot && snapshot.ok === false ? snapshot : null
  const deltaText = ok
    ? ok.deltaToday === null
      ? '今天尚未建立基线'
      : `${ok.deltaToday >= 0 ? '+' : ''}${formatBalanceAmount(ok.deltaToday)}`
    : ''

  return (
    <section
      aria-label="DeepSeek 余额"
      data-balance-card
      data-balance-code={failure?.code}
      data-balance-stale={state.stale ? 'true' : 'false'}
      className="mb-6 rounded-2xl border border-ds-border bg-ds-card px-5 py-4 text-ds-ink shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold">DeepSeek 余额快照</h2>
          {state.stale ? (
            <span data-balance-stale-badge className="rounded-full border border-amber-400/60 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-200">
              已过期
            </span>
          ) : null}
        </div>
        <button
          type="button"
          data-balance-refresh
          disabled={state.busy}
          onClick={() => void refresh()}
          className="rounded-lg border border-ds-border bg-ds-card px-3 py-1.5 text-[12.5px] font-medium text-ds-ink hover:bg-ds-hover disabled:opacity-50"
        >
          {state.busy ? '刷新中…' : '刷新余额'}
        </button>
      </div>
      {ok ? (
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-[13px] sm:grid-cols-4">
          <div><span className="text-ds-muted">币种 </span><span data-balance-currency>{ok.currency}</span></div>
          <div><span className="text-ds-muted">当前余额 </span><span data-balance-current>{formatBalanceAmount(ok.current)}</span></div>
          <div><span className="text-ds-muted">赠送余额 </span><span data-balance-granted>{formatBalanceAmount(ok.granted)}</span></div>
          <div><span className="text-ds-muted">充值余额 </span><span data-balance-topup>{formatBalanceAmount(ok.topup)}</span></div>
          <div className="col-span-2"><span className="text-ds-muted">查询时间 </span><span data-balance-fetched-at>{formatBalanceTime(ok.fetchedAt, i18n.language)}</span></div>
          <div className="col-span-2">
            <span className="text-ds-muted">本日首次查询以来余额变化 </span>
            <span data-balance-delta>{deltaText}</span>
            {ok.baseline === null ? <span className="ml-1 text-[12px] text-ds-faint">（今天尚未建立基线）</span> : null}
          </div>
        </div>
      ) : failure ? (
        <p role="status" data-balance-reason className="mt-3 text-[13px] text-ds-muted">
          {balanceErrorLabel(failure.code)}
        </p>
      ) : (
        <p role="status" className="mt-3 text-[13px] text-ds-muted">正在读取余额快照…</p>
      )}
      {state.errorCode ? (
        <p role="alert" data-balance-error className="mt-2 text-[12.5px] text-ds-danger">
          {balanceErrorLabel(state.errorCode)}
        </p>
      ) : null}
      <p data-balance-freshness className="mt-2 text-[12px] text-ds-faint">
        缓存时效：显示最近一次成功查询的快照（非实时）；刷新失败保留旧值并标记已过期。
      </p>
    </section>
  )
}

export function SettingsView(): ReactElement {
  const { t } = useTranslation('settings')
  const { t: tCommon } = useTranslation('common')
  const setRoute = useChatStore((s) => s.setRoute)
  const settingsReturnRoute = useChatStore((s) => s.settingsReturnRoute)
  const settingsSection = useChatStore((s) => s.settingsSection)
  const mcpThreadId = useChatStore((s) => s.activeThreadId)
  const openCode = useChatStore((s) => s.openCode)
  const openIm = useChatStore((s) => s.openIm)
  const openSchedule = useChatStore((s) => s.openSchedule)
  const openInitialSetup = useChatStore((s) => s.openInitialSetup)
  const openPlugins = useChatStore((s) => s.openPlugins)
  const applyI18n = useChatStore((s) => s.applyI18nFromSettings)
  const reloadUiSettings = useChatStore((s) => s.reloadUiSettings)
  const probeRuntime = useChatStore((s) => s.probeRuntime)
  // P01-W54：判定「当前是否有活动回合」用现 chat-store 运行状态面（busy），不新增 R 契约。
  const busy = useChatStore((s) => s.busy)
  const [category, setCategory] = useState<SettingsCategory>('general')
  const [pluginSettingsKey, setPluginSettingsKey] = useState<string | null>(null)
  const pluginSettings = useSlotEntries('sidebar.pages').filter(entry => entry.decl.settingsTab)
  // P15-W02：memory 类目正文改走 memory 插件注册的 sidebar.pages 槽入口（key='memory-library'，
  // 与工作台应用页同一 SlotOutlet 通道）；无插件时显示具名提示，不渲染旧内嵌面板。
  const hasMemoryLibraryPage = useSlotEntries('sidebar.pages').some(entry => entry.decl.key === 'memory-library')
  const [form, setForm] = useState<AppSettingsV1 | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [workspacePickerError, setWorkspacePickerError] = useState<string | null>(null)
  const [clawWorkspacePickerError, setClawWorkspacePickerError] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  // P01-W54：保存模型/MCP 配置时有活动回合则不静默杀回合——置「待重连生效」，由「立即重连」按钮显式应用。
  const [pendingRuntimeReconnect, setPendingRuntimeReconnect] = useState(false)
  const [showApiKey, setShowApiKey] = useState(false)
  const [showRuntimeToken, setShowRuntimeToken] = useState(false)
  const [logPath, setLogPath] = useState('')
  const [logDirOpenError, setLogDirOpenError] = useState<string | null>(null)
  const [skillRootId, setSkillRootId] = useState<SkillRootId>(() => loadPreferredSkillRootId())
  const [skillNotice, setSkillNotice] = useState<InlineNotice | null>(null)
  const [mcpConfigPath, setMcpConfigPath] = useState('~/.juscite/mcp.json')
  const [mcpConfigText, setMcpConfigText] = useState('')
  const [mcpConfigExists, setMcpConfigExists] = useState(false)
  const [mcpLoading, setMcpLoading] = useState(false)
  const [mcpLoaded, setMcpLoaded] = useState(false)
  const [mcpBusy, setMcpBusy] = useState(false)
  const [mcpNotice, setMcpNotice] = useState<InlineNotice | null>(null)
  const [mcpConfigDirty, setMcpConfigDirty] = useState(false)
  const [runtimeInfo, setRuntimeInfo] = useState<CoreRuntimeInfoJson | null>(null)
  const [toolDiagnostics, setToolDiagnostics] = useState<CoreRuntimeToolDiagnosticsJson | null>(null)
  const [memoryRecords, setMemoryRecords] = useState<CoreMemoryRecordJson[]>([])
  const [runtimeDiagnosticsBusy, setRuntimeDiagnosticsBusy] = useState(false)
  const [runtimeDiagnosticsNotice, setRuntimeDiagnosticsNotice] = useState<InlineNotice | null>(null)
  const initializedCategory = useRef(false)
  const saveTimer = useRef<number | null>(null)
  const statusTimer = useRef<number | null>(null)
  const draftVersion = useRef(0)
  const agentsSectionRef = useRef<HTMLDivElement | null>(null)
  const skillSectionRef = useRef<HTMLDivElement | null>(null)
  const mcpSectionRef = useRef<HTMLDivElement | null>(null)
  const permissionsSectionRef = useRef<HTMLDivElement | null>(null)
  const formTheme = form?.theme
  const formUiFontScale = form?.uiFontScale
  const formWorkspaceRoot = form?.workspaceRoot
  const formJuscite = form ? getJusciteRuntimeSettings(form) : null
  const formPort = formJuscite?.port
  const formGuiUpdateChannel = form?.guiUpdate?.channel
  const {
    checkingGuiUpdate,
    checkGuiUpdate,
    downloadingGuiUpdate,
    downloadGuiUpdate,
    guiUpdateDownloaded,
    guiUpdateError,
    guiUpdateInfo,
    guiUpdateProgress,
    installingGuiUpdate,
    installGuiUpdate,
    resetGuiUpdateState
  } = useSettingsGuiUpdate({
    category: ['personalisation', 'legal', 'cache', 'logs', 'license'].includes(category) ? 'general' : category as Exclude<SettingsCategory, 'personalisation' | 'legal' | 'cache' | 'logs' | 'license'>,
    channel: formGuiUpdateChannel,
    form,
    t
  })

  useEffect(() => {
    let cancelled = false
    if (typeof window.dsGui === 'undefined') {
      setLoadError('PRELOAD_BRIDGE')
      return
    }
    void rendererRuntimeClient
      .getSettings({ forceRefresh: true })
      .then((s) => {
        if (!cancelled) setForm(coerceRendererSettings(s))
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!formTheme || !formUiFontScale) return
    applyTheme(formTheme)
    applyUiFontScale(formUiFontScale)
  }, [formTheme, formUiFontScale])

  useEffect(() => {
    const refreshed = (): void => {
      const version = draftVersion.current
      void rendererRuntimeClient.getSettings({ forceRefresh: true }).then(value => {
        if (version !== draftVersion.current) return
        const next = coerceRendererSettings(value)
        setForm(next)
        if (next.credentialsRedacted) { setShowApiKey(false); setShowRuntimeToken(false) }
      }).catch(error => setSaveError(error instanceof Error ? error.message : '无法刷新访问状态'))
    }
    window.addEventListener('juscite:access-state-refreshed', refreshed)
    window.addEventListener('juscite:access-changed', refreshed)
    return () => { window.removeEventListener('juscite:access-state-refreshed', refreshed); window.removeEventListener('juscite:access-changed', refreshed) }
  }, [])

  const revealSecret = (kind: 'apiKey' | 'runtimeToken', next: SetStateAction<boolean>): void => {
    const value = typeof next === 'function' ? next(kind === 'apiKey' ? showApiKey : showRuntimeToken) : next
    if (value && form?.credentialsRedacted) {
      void ensureStepUp().then(async allowed => {
        if (!allowed) return
        const next = coerceRendererSettings(await rendererRuntimeClient.getSettings({ forceRefresh: true }))
        if (next.credentialsRedacted) throw new Error('未能取得有效提权，凭据保持隐藏。')
        setForm(next)
        if (kind === 'apiKey') setShowApiKey(true)
        else setShowRuntimeToken(true)
      }).catch(error => setSaveError(error instanceof Error ? error.message : '无法重新验证身份'))
      return
    }
    if (kind === 'apiKey') setShowApiKey(value)
    else setShowRuntimeToken(value)
  }

  useEffect(() => {
    if (typeof window.dsGui?.getLogPath !== 'function') return
    void window.dsGui.getLogPath().then((p) => setLogPath(p)).catch(() => undefined)
  }, [category])

  useEffect(() => {
    if (!form || initializedCategory.current) return
    initializedCategory.current = true
    if (!isJusciteModelAuthConfigured(form)) {
      setCategory('general')
    }
  }, [form])

  useEffect(() => {
    if (settingsSection === 'general') {
      setCategory('general')
      return
    }
    if (settingsSection === 'claw') {
      setCategory('claw')
      return
    }
    if (settingsSection === 'shortcuts') {
      setCategory('shortcuts')
      return
    }
    if (settingsSection === 'mcp') {
      setCategory('model')
      return
    }
    setCategory('agents')
  }, [settingsSection])

  useEffect(() => {
    if (!form) return
    if (
      settingsSection === 'general' ||
      settingsSection === 'claw' ||
      settingsSection === 'shortcuts' ||
      settingsSection === 'guiUpdate' ||
      category !== 'agents'
    ) {
      return
    }
    const refs: Record<Exclude<SettingsRouteSection, 'general' | 'claw' | 'shortcuts' | 'guiUpdate'>, HTMLDivElement | null> = {
      agents: agentsSectionRef.current,
      skill: skillSectionRef.current,
      mcp: mcpSectionRef.current
    }
    const target = refs[settingsSection]
    if (!target) return
    window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }, [category, form, settingsSection])

  useEffect(() => {
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current)
      if (statusTimer.current) window.clearTimeout(statusTimer.current)
    }
  }, [])

  const portError = useMemo(() => {
    if (!form || typeof formPort !== 'number') return null
    if (!hasValidPort(form)) return t('portInvalid')
    return null
  }, [form, formPort, t])

  const skillRootOptions = useMemo<SkillRootOption[]>(() => {
    const workspaceRoot = normalizeWorkspaceRoot(formWorkspaceRoot)
    const hasWorkspace = !!workspaceRoot
    return [
      {
        id: 'workspace-agents',
        label: tCommon('pluginSkillRootWorkspaceAgents'),
        path: workspaceRoot ? joinFsPath(workspaceRoot, '.agents/skills') : '',
        available: hasWorkspace
      },
      {
        id: 'workspace-skills',
        label: tCommon('pluginSkillRootWorkspaceSkills'),
        path: workspaceRoot ? joinFsPath(workspaceRoot, 'skills') : '',
        available: hasWorkspace
      },
      {
        id: 'global-agents',
        label: tCommon('pluginSkillRootGlobalAgents'),
        path: '~/.agents/skills',
        available: true
      },
      {
        id: 'global-deepseek',
        label: tCommon('pluginSkillRootGlobalDeepseek'),
        path: '~/.juscite/skills',
        available: true
      }
    ]
  }, [formWorkspaceRoot, tCommon])

  const selectedSkillRoot =
    skillRootOptions.find((option) => option.id === skillRootId && option.available) ??
    skillRootOptions.find((option) => option.available)

  useEffect(() => {
    const selectedOption = skillRootOptions.find((option) => option.id === skillRootId && option.available)
    if (selectedOption) {
      savePreferredSkillRootId(skillRootId)
      return
    }
    const fallback = skillRootOptions.find((option) => option.available)
    if (fallback && fallback.id !== skillRootId) {
      setSkillRootId(fallback.id)
    }
  }, [skillRootId, skillRootOptions])

  const loadMcpConfig = async (): Promise<void> => {
    if (typeof window.dsGui?.getDeepseekConfigFile !== 'function') return
    setMcpLoading(true)
    setMcpNotice(null)
    try {
      const config = await window.dsGui.getDeepseekConfigFile()
      setMcpConfigPath(config.path)
      setMcpConfigText(config.content)
      setMcpConfigExists(config.exists)
      setMcpLoaded(true)
      setMcpConfigDirty(false)
    } catch (e) {
      setMcpNotice({
        tone: 'error',
        message: e instanceof Error ? e.message : String(e)
      })
    } finally {
      setMcpLoading(false)
    }
  }

  useEffect(() => {
    if (category !== 'agents' || mcpLoaded || mcpLoading) return
    void loadMcpConfig()
  }, [category, mcpLoaded, mcpLoading])

  const updateMcpConfigText = useCallback((content: string): void => {
    setMcpConfigText(content)
    setMcpConfigDirty(true)
  }, [])

  const openSkillRoot = async (): Promise<void> => {
    if (!selectedSkillRoot?.path || !selectedSkillRoot.available) {
      setSkillNotice({ tone: 'error', message: t('skillsRootUnavailable') })
      return
    }
    if (typeof window.dsGui?.openSkillRoot !== 'function') return
    setSkillNotice(null)
    const result = await window.dsGui.openSkillRoot(selectedSkillRoot.path)
    if (!result.ok) {
      setSkillNotice({ tone: 'error', message: result.message ?? t('applyFailed') })
    }
  }

  const saveMcpConfig = async (content = mcpConfigText): Promise<boolean> => {
    if (typeof window.dsGui?.setDeepseekConfigFile !== 'function') { setMcpNotice({ tone: 'error', message: '本机连接配置通道尚未装配。' }); return false }
    setMcpBusy(true)
    setMcpNotice(null)
    try {
      if (!await ensureStepUp()) throw new Error('请完成身份验证后保存连接配置。')
      const result = await window.dsGui.setDeepseekConfigFile(content)
      setMcpConfigPath(result.path)
      setMcpConfigExists(true)
      setMcpConfigText(content)
      setMcpConfigDirty(false)
      // P01-W54：MCP 保存照常写入，但有活动回合时不静默杀回合——置「待重连生效」由「立即重连」应用；无回合保持现状直接重连。
      if (busy) {
        setPendingRuntimeReconnect(true)
      } else {
        const connected = await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
        if (!connected.ready) throw new Error('配置已保存，运行时尚未连接；请在连接状态中重试。')
      }
      void refreshJusciteDiagnostics()
      await loadMcpConfig()
      setMcpNotice({
        tone: result.nativeAudit?.recorded === false ? 'info' : 'success',
        message: t('mcpSaved', { path: result.path }) + (result.nativeAudit?.recorded === false ? ' 部分完成：配置已保存，但操作审计未写入（' + (result.nativeAudit.code || '审计不可达') + '）。' : '') + ' 访问保护开启时，请重新登录后测试。'
      })
      return true
    } catch (e) {
      setMcpNotice({
        tone: 'error',
        message: e instanceof Error ? e.message : String(e)
      })
      return false
    } finally {
      setMcpBusy(false)
    }
  }

  const openMcpConfigDir = async (): Promise<void> => {
    if (typeof window.dsGui?.openDeepseekConfigDir !== 'function') return
    const result = await window.dsGui.openDeepseekConfigDir()
    if (!result.ok) {
      setMcpNotice({ tone: 'error', message: result.message ?? t('applyFailed') })
    }
  }

  const refreshJusciteDiagnostics = useCallback(async (): Promise<void> => {
    const provider = getProvider()
    setRuntimeDiagnosticsBusy(true)
    setRuntimeDiagnosticsNotice(null)
    try {
      const loaded = await loadJusciteDiagnostics(provider, {
        workspace: normalizeWorkspaceRoot(formWorkspaceRoot)
      })
      if (loaded.runtimeInfo !== undefined) setRuntimeInfo(loaded.runtimeInfo)
      if (loaded.toolDiagnostics !== undefined) setToolDiagnostics(loaded.toolDiagnostics)
      if (loaded.memoryRecords !== undefined) setMemoryRecords(loaded.memoryRecords)
      if (loaded.errors.length > 0) {
        setRuntimeDiagnosticsNotice({
          tone: 'error',
          message: loaded.errors.join(' | ')
        })
      }
    } catch (error) {
      setRuntimeDiagnosticsNotice({
        tone: 'error',
        message: error instanceof Error ? error.message : String(error)
      })
    } finally {
      setRuntimeDiagnosticsBusy(false)
    }
  }, [formWorkspaceRoot])

  useEffect(() => {
    if (category !== 'agents') return
    void refreshJusciteDiagnostics()
  }, [category, refreshJusciteDiagnostics])

  useEffect(() => {
    const refreshAgentCapabilities = (): void => {
      if (category !== 'agents') return
      if (!mcpConfigDirty) void loadMcpConfig()
      void refreshJusciteDiagnostics()
    }
    window.addEventListener('focus', refreshAgentCapabilities)
    return () => window.removeEventListener('focus', refreshAgentCapabilities)
  }, [category, mcpConfigDirty, refreshJusciteDiagnostics])

  const disableMemoryRecord = async (memoryId: string): Promise<void> => {
    const provider = getProvider()
    if (typeof provider.updateMemory !== 'function') return
    try {
      const memory = await provider.updateMemory(memoryId, { disabled: true })
      setMemoryRecords((records) => records.map((record) => record.id === memoryId ? memory : record))
    } catch (error) {
      setRuntimeDiagnosticsNotice({
        tone: 'error',
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }

  const deleteMemoryRecord = async (memoryId: string): Promise<void> => {
    const provider = getProvider()
    if (typeof provider.deleteMemory !== 'function') return
    try {
      await provider.deleteMemory(memoryId)
      setMemoryRecords((records) => records.filter((record) => record.id !== memoryId))
    } catch (error) {
      setRuntimeDiagnosticsNotice({
        tone: 'error',
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }

  const scrollToAgentSection = (target: 'agents' | 'skill' | 'mcp' | 'permissions'): void => {
    const refs = {
      agents: agentsSectionRef.current,
      skill: skillSectionRef.current,
      mcp: mcpSectionRef.current,
      permissions: permissionsSectionRef.current
    }
    refs[target]?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const persistSettings = async (snapshot: AppSettingsV1, version: number): Promise<void> => {
    if (!hasValidPort(snapshot)) return
    setSaveStatus('saving')
    setSaveError(null)

    try {
      const next = coerceRendererSettings(await rendererRuntimeClient.setSettings(snapshot))
      if (version !== draftVersion.current) return

      setForm(next)
      emitRendererSettingsChanged(next)
      await applyI18n(next.locale)
      void reloadUiSettings()
      void probeRuntime('background')
      if (version !== draftVersion.current) return

      if (next.nativeAudit?.recorded === false) setSaveError('设置已保存在本机，但操作审计未写入：' + (next.nativeAudit.code || '审计通道不可用'))
      setSaveStatus(next.nativeAudit?.recorded === false ? 'partial' : 'saved')
      if (statusTimer.current) window.clearTimeout(statusTimer.current)
      statusTimer.current = window.setTimeout(() => {
        if (version === draftVersion.current && next.nativeAudit?.recorded !== false) setSaveStatus('idle')
        statusTimer.current = null
      }, 1500)
    } catch (e) {
      if (version !== draftVersion.current) return
      setSaveError(e instanceof Error ? e.message : String(e))
      setSaveStatus('error')
    }
  }

  const scheduleSave = (next: AppSettingsV1): void => {
    draftVersion.current += 1
    const version = draftVersion.current

    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    if (statusTimer.current) window.clearTimeout(statusTimer.current)
    statusTimer.current = null
    setSaveError(null)

    if (!hasValidPort(next)) {
      setSaveStatus('idle')
      return
    }

    setSaveStatus('saving')
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      void persistSettings(next, version)
    }, 450)
  }

  const flushPendingSave = async (): Promise<void> => {
    if (!form || !hasValidPort(form)) return
    draftVersion.current += 1
    const version = draftVersion.current

    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    if (statusTimer.current) {
      window.clearTimeout(statusTimer.current)
      statusTimer.current = null
    }

    await persistSettings(form, version)
  }

  const goBack = (): void => {
    void (async () => {
      await flushPendingSave()
      await reloadUiSettings()
      if (settingsReturnRoute === 'claw') {
        openIm()
        return
      }
      if (settingsReturnRoute === 'schedule') {
        openSchedule()
        return
      }
      if (settingsReturnRoute === 'plugins') {
        setRoute('plugins')
        return
      }
      await openCode()
    })()
  }

  const openOnboardingPreview = (): void => {
    void (async () => {
      await flushPendingSave()
      openInitialSetup('preview')
    })()
  }

  if (loadError) {
    const msg =
      loadError === 'PRELOAD_BRIDGE' ? t('preloadBridgeError') : t('loadFailed', { message: loadError })
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-ds-main p-6 text-center">
        <p className="max-w-md text-sm text-red-700 dark:text-red-300">{msg}</p>
        <button
          type="button"
          className="rounded-xl bg-ds-userbubble px-4 py-2 text-sm font-medium text-ds-userbubbleFg"
          onClick={goBack}
        >
          {t('back')}
        </button>
      </div>
    )
  }

  if (!form) {
    return (
      <div className="flex h-full items-center justify-center bg-ds-main text-ds-faint">
        {t('loading')}
      </div>
    )
  }

  const juscite = getJusciteRuntimeSettings(form)
  const provider = getModelProviderSettings(form)
  const activeApiKey = getActiveAgentApiKey(form)
  const modelAuthConfigured = isJusciteModelAuthConfigured(form)

  const update = (partial: SettingsPatch): void => {
    const next = mergeSettings(form, partial)
    setForm(next)
    if (partial.locale) void applyI18n(partial.locale)
    if (partial.guiUpdate?.channel && partial.guiUpdate.channel !== form.guiUpdate.channel) {
      resetGuiUpdateState()
    }
    scheduleSave(next)
  }

  const saveModelSettings = async (partial: SettingsPatch, reconnect: boolean): Promise<AppSettingsV1> => {
    if (saveTimer.current) { window.clearTimeout(saveTimer.current); saveTimer.current = null }
    const version = ++draftVersion.current
    const next = coerceRendererSettings(await rendererRuntimeClient.setSettings(mergeSettings(form, partial)))
    if (version !== draftVersion.current) throw new Error('设置已再次修改，请保存当前内容后应用模型。')
    setForm(next); emitRendererSettingsChanged(next); setSaveStatus(next.nativeAudit?.recorded === false ? 'partial' : 'saved')
    setSaveError(next.nativeAudit?.recorded === false ? '设置已保存在本机，但操作审计未写入：' + (next.nativeAudit.code || '审计通道不可用') : null)
    if (reconnect) {
      // P01-W54（A0952 裁定）：保存照常写入设置但不静默杀活动回合——有回合只置「待重连生效」，
      // 由「立即重连」显式应用（点击才调现有 forceRestart 重连）；无活动回合保持现状直接重连。
      // 判定用现 chat-store busy 面，不加新状态库/定时器；崩溃与用户明确重启仍走现 watchdog。
      if (busy) {
        setPendingRuntimeReconnect(true)
      } else {
        const connected = await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
        if (!connected.ready) throw new Error('设置已保存，运行时尚未连接；请在连接状态中重试。')
      }
    }
    void probeRuntime('background')
    return next
  }

  const applyPendingRuntimeReconnect = async (): Promise<void> => {
    try {
      const connected = await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })
      // P01-W54 必补场景「失败」：重连失败保提示可重试，不清待生效状态。
      if (!connected.ready) return
      setPendingRuntimeReconnect(false)
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e))
    }
  }

  const sharedApiKey = provider.apiKey
  const sharedBaseUrl = provider.baseUrl
  const updateSharedCredential = (patch: { apiKey?: string; baseUrl?: string }): void => {
    update({ provider: patch })
  }

  const updateJuscite = (patch: Partial<AppSettingsV1['agents']['juscite']>): void => {
    update({ agents: jusciteSettingsPatch(patch) })
  }

  const pickWorkspace = async (): Promise<void> => {
    try {
      setWorkspacePickerError(null)
      if (typeof window.dsGui?.pickWorkspaceDirectory !== 'function') {
        throw new Error('workspace:pick-directory unavailable')
      }
      const picked = await window.dsGui.pickWorkspaceDirectory(form.workspaceRoot || undefined)
      if (!picked.canceled && picked.path) {
        update({ workspaceRoot: picked.path })
      }
    } catch (e) {
      setWorkspacePickerError(formatWorkspacePickerError(e))
    }
  }

  const resetWorkspaceToDefault = (): void => {
    setWorkspacePickerError(null)
    update({ workspaceRoot: DEFAULT_WORKSPACE_ROOT })
  }

  const pickClawWorkspace = async (): Promise<void> => {
    try {
      setClawWorkspacePickerError(null)
      if (typeof window.dsGui?.pickWorkspaceDirectory !== 'function') {
        throw new Error('workspace:pick-directory unavailable')
      }
      const picked = await window.dsGui.pickWorkspaceDirectory(
        form.claw.im.workspaceRoot || form.workspaceRoot || undefined
      )
      if (!picked.canceled && picked.path) {
        update({ claw: { im: { workspaceRoot: picked.path } } })
      }
    } catch (e) {
      setClawWorkspacePickerError(formatWorkspacePickerError(e))
    }
  }

  const resetClawWorkspaceToDefault = (): void => {
    setClawWorkspacePickerError(null)
    update({ claw: { im: { workspaceRoot: '' } } })
  }

  const selectControlClass =
    'w-full min-w-0 rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[14px] text-ds-ink shadow-sm focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]'

  const settingsSectionContext = {
    t,
    tCommon,
    form,
    provider,
    juscite,
    activeApiKey,
    update,
    saveModelSettings,
    updateJuscite,
    updateSharedCredential,
    sharedApiKey,
    sharedBaseUrl,
    showApiKey,
    setShowApiKey: (next: SetStateAction<boolean>) => revealSecret('apiKey', next),
    showRuntimeToken,
    setShowRuntimeToken: (next: SetStateAction<boolean>) => revealSecret('runtimeToken', next),
    portError,
    selectControlClass,
    openOnboardingPreview,
    pickWorkspace,
    resetWorkspaceToDefault,
    workspacePickerError,
    guiUpdateInfo,
    checkingGuiUpdate,
    downloadingGuiUpdate,
    installingGuiUpdate,
    guiUpdateDownloaded,
    guiUpdateProgress,
    guiUpdateError,
    checkGuiUpdate,
    downloadGuiUpdate,
    installGuiUpdate,
    logPath,
    logDirOpenError,
    setLogDirOpenError,
    scrollToAgentSection,
    agentsSectionRef,
    skillSectionRef,
    mcpSectionRef,
    permissionsSectionRef,
    selectedSkillRoot,
    skillRootOptions,
    skillRootId,
    setSkillRootId,
    skillNotice,
    openSkillRoot,
    openPlugins,
    settingsSection,
    mcpThreadId,
    mcpConfigDirty,
    canRestartMcp: async () => (await ensureStepUp()) && !useChatStore.getState().busy,
    getMcpThreadId: () => useChatStore.getState().activeThreadId,
    mcpConfigPath,
    mcpConfigExists,
    mcpConfigText,
    setMcpConfigText: updateMcpConfigText,
    mcpLoading,
    mcpBusy,
    mcpNotice,
    saveMcpConfig,
    loadMcpConfig,
    openMcpConfigDir,
    runtimeInfo,
    toolDiagnostics,
    memoryRecords,
    runtimeDiagnosticsBusy,
    runtimeDiagnosticsNotice,
    refreshJusciteDiagnostics,
    disableMemoryRecord,
    deleteMemoryRecord,
    openMemorySettings: () => setCategory('memory'),
    pickClawWorkspace,
    resetClawWorkspaceToDefault,
    clawWorkspacePickerError,
    splitSettingsList,
    listSettingsText
  }

  return (
    <div className="ds-drag flex h-full min-h-0 w-full min-w-0 flex-col bg-ds-main">
      <header className="ds-no-drag flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-ds-border px-5 py-3">
        <div className="flex items-center gap-4"><button type="button" onClick={goBack} className="rounded-md px-2 py-1.5 text-[13px] text-ds-muted hover:bg-ds-hover">← {t('back')}</button><span className="font-medium text-ds-ink">{t('title')}</span></div>
      </header>
      <nav role="tablist" aria-label="设置分类" className="ds-no-drag flex shrink-0 items-center gap-1 overflow-x-auto border-b border-ds-border px-5 py-2" onKeyDown={event => {
        if ((event.target as HTMLElement).getAttribute('role') !== 'tab') return
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')].filter(button => button.offsetParent !== null)
        const current = buttons.indexOf(event.target as HTMLButtonElement)
        const target = event.key === 'ArrowRight' ? (current + 1) % buttons.length : event.key === 'ArrowLeft' ? (current + buttons.length - 1) % buttons.length : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1
        if (target >= 0) { event.preventDefault(); buttons[target].focus(); buttons[target].scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
      }}>
        {(() => {
          const entries = pluginSettings.map(entry => ({ key: entry.decl.key!, label: typeof entry.decl.label === 'function' ? entry.decl.label() : entry.decl.label, plugin: true }))
          const native = [
            ['model', '模型网关'], ['personalisation', '个性化'], ['license', '授权激活'], ['general', '外观'], ['cache', '数据与缓存'], ['logs', '操作日志'], ['legal', '用户协议与免责'],
            ['agents', t('agents')], ['memory', t('memory')], ['shortcuts', t('keyboardShortcuts')], ['claw', t('claw')], ['guiUpdate', t('guiUpdate')]
          ].map(([key, label]) => ({ key, label, plugin: false }))
          const all = [...entries, ...native], order = ['juscite-workspace-profile', 'model', 'personalisation', 'license', 'general', 'workspace-backup', 'cache', 'logs', 'legal']
          const renderTab = (item: typeof all[number]): ReactElement => {
            const active = item.plugin ? pluginSettingsKey === item.key : !pluginSettingsKey && category === item.key
            return <button key={item.key} id={`settings-tab-${item.key}`} aria-controls="settings-panel" type="button" role="tab" tabIndex={active ? 0 : -1} aria-selected={active} onClick={() => { setPluginSettingsKey(item.plugin ? item.key : null); if (!item.plugin) setCategory(item.key as SettingsCategory) }} className={`shrink-0 rounded-md px-3 py-2 text-[13px] ${active ? 'bg-ds-subtle font-medium text-ds-ink' : 'text-ds-muted hover:bg-ds-hover'}`}>{item.key === 'workspace-backup' ? '数据备份' : item.label}</button>
          }
          return <>{order.map(key => all.find(item => item.key === key)).filter(item => !!item).map(renderTab)}<details className="shrink-0"><summary className="cursor-pointer rounded-md px-3 py-2 text-[13px] text-ds-muted">更多设置</summary><div className="flex flex-wrap gap-1">{all.filter(item => !order.includes(item.key)).map(renderTab)}</div></details></>
        })()}
      </nav>

      <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${pluginSettingsKey || category}`} className="ds-no-drag min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-8">
        <div className="mx-auto w-full min-w-0 max-w-3xl">
          {!modelAuthConfigured && !pluginSettingsKey && category === 'model' ? (
            <div className="mb-6 rounded-2xl border border-amber-300/80 bg-amber-50/95 px-5 py-4 text-amber-950 shadow-sm dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100">
              <div className="text-[15px] font-semibold">{t('apiKeyRequiredTitle')}</div>
              <p className="mt-1 text-[13px] leading-6 text-amber-900/90 dark:text-amber-100/90">
                {t('apiKeyRequiredBody')}
              </p>
            </div>
          ) : null}

          {!pluginSettingsKey ? <div className="mb-8 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-ds-ink">{t('title')}</h1>
              <p className="mt-1 text-[14px] text-ds-muted">{t('subtitle')}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                title={saveStatus === 'error' && saveError ? saveError : undefined}
                className={`rounded-full px-3 py-1 text-[12px] font-medium ${
                  portError
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-200'
                    : saveStatus === 'saved'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-200'
                      : saveStatus === 'error'
                        ? 'bg-red-500/15 text-red-700 dark:text-red-200'
                        : 'bg-ds-subtle text-ds-muted'
                }`}
              >
                {portError
                  ? t('autoApplyBlocked')
                  : saveStatus === 'saving'
                    ? t('applying')
                    : saveStatus === 'saved'
                      ? t('applied')
                      : saveStatus === 'partial' ? '已保存，审计未记录' : saveStatus === 'error'
                        ? t('applyFailed')
                        : t('autoApplyHint')}
              </span>
              {/* P01-W54：有活动回合时保存只置待生效——保存状态旁显示提示与显式重连按钮（点击才调现有 forceRestart 重连）。 */}
              {pendingRuntimeReconnect ? (
                <span className="flex items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1 text-[12px] font-medium text-amber-700 dark:bg-amber-950/35 dark:text-amber-200">
                  已保存·待重连生效
                  <button
                    type="button"
                    className="rounded-full border border-amber-500/40 px-2 py-0.5 text-[12px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-200"
                    onClick={() => void applyPendingRuntimeReconnect()}
                  >
                    立即重连
                  </button>
                </span>
              ) : null}
            </div>
          </div> : null}

          {saveError && <p role="alert" className="mb-4 rounded-md border border-ds-border p-3 text-[13px] text-ds-ink">{saveStatus === 'partial' ? '部分完成：' : '设置操作未完成：'}{saveError}</p>}
          {!pluginSettingsKey && (category === 'model' || category === 'agents') ? <BalanceCard /> : null}
          {pluginSettingsKey ? <SlotOutlet slot="sidebar.pages" keyedValue={pluginSettingsKey} /> : <>
          {category === 'general' ? <AppearanceSettingsSection ctx={settingsSectionContext} /> : null}
          {category === 'legal' ? <LegalSettingsSection ctx={settingsSectionContext} /> : null}
          {category === 'license' ? <div className="space-y-4"><h2 className="text-lg font-semibold text-ds-ink">授权激活</h2><p className="text-[13px] leading-6 text-ds-muted">当前没有装配商业机器码或激活码通道。产品开源许可证待业主定稿，第三方组件各按其随附许可证使用。草案阅读记录不代表产品授权。</p><button className="rounded-md border border-ds-border px-3 py-2 text-[13px]" onClick={() => setCategory('legal')}>查看协议草案与随附许可</button></div> : null}
          {category === 'cache' ? <CacheSettingsSection /> : null}
          {category === 'logs' ? <OperationLogsSettingsSection /> : null}
          {category === 'personalisation' ? <PersonalisationSection onModels={() => setCategory('model')} /> : null}
          {category === 'model' ? <ModelGatewaySettingsSection ctx={settingsSectionContext} /> : null}
          {category === 'agents' ? <AgentsSettingsSection ctx={settingsSectionContext} /> : null}
          {category === 'memory' ? (
            hasMemoryLibraryPage ? (
              <SlotOutlet slot="sidebar.pages" keyedValue="memory-library" />
            ) : (
              <div className="rounded-xl border border-ds-border px-4 py-6 text-[13px] leading-6 text-ds-muted" data-memory-plugin-missing role="status">
                记忆插件未启用：记忆库页面由 memory 插件提供，当前未挂载或已禁用。请在插件管理中启用 juscite-memory 后重试。
              </div>
            )
          ) : null}
          {category === 'shortcuts' ? <KeyboardShortcutsSettingsSection ctx={settingsSectionContext} /> : null}
          {category === 'claw' ? <ClawSettingsSection ctx={settingsSectionContext} /> : null}
          {category === 'guiUpdate' ? <GuiUpdateSettingsSection ctx={settingsSectionContext} /> : null}
          </>}
        </div>
      </div>
    </div>
  )
}
