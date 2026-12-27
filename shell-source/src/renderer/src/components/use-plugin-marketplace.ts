import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { joinFsPath, loadPreferredSkillRootId, savePreferredSkillRootId, type SkillRootId } from '../lib/skill-root-preference'
import { normalizeWorkspaceRoot } from '../lib/workspace-path'
import { getProvider } from '../agent/registry'
import { rendererRuntimeClient } from '../agent/runtime-client'
import { ensureStepUp } from '../agent/runtime-request'
import type { SkillListItem } from '@shared/ds-gui-api'
import type { CoreRuntimeInfoJson, CoreRuntimeToolDiagnosticsJson } from '../agent/juscite-contract'
import { useChatStore } from '../store/chat-store'
import type { MarketplaceNotice } from './PluginMarketplaceParts'
import type { ComposerSkillSelection } from './chat/composer-skill-selection'
import { buildMcpMarketplaceOverlay } from './plugin-marketplace-runtime'
import { PRODUCT_MCP_CARDS, buildProductMcpServerConfig } from '../lib/product-mcp-catalog'
import {
  ANYSEARCH_ID, IMA_KB_ID, JUSCITE_SCHEDULE_MCP_SERVER_ID, PKULAW_MCP_ENDPOINTS, PKULAW_MCP_GROUP_ID,
  QCC_MCP_ENDPOINTS, QCC_MCP_GROUP_ID, TOLARIA_BRIDGE_SERVER_ID, TYC_MCP_ENDPOINTS, TYC_MCP_GROUP_ID,
  WK_MCP_ENDPOINTS, WK_MCP_GROUP_ID, buildAnysearchMcpConfig, buildMcpConfig, buildPkulawMcpConfig,
  buildQccMcpConfig, buildTycMcpConfig, buildWkMcpConfig, customMcpConfigFragment, mcpConfigHasServer,
  mergeMcpJsonConfig, mergeTolariaBridgeConfig, parseMcpJsonConfig, readPrimaryLegalSourceFromConfig,
  readTokenFromMcpConfig, upsertMcpJsonConfig, type JsonRecord
} from './plugin-marketplace-mcp-config'
import {
  RECOMMENDED_ITEMS, buildSkillContent, categoryRank, inferMarketplaceCategory, itemDescription, itemTitle,
  loadInstalledPlugins, marketplaceCategoryLabel, mcpMarketplaceItemsFromConfigAndDiagnostics,
  mergeMarketplaceCatalogItems, normalizePluginId, previewMarkdownFromSkillItem, saveInstalledPlugins,
  skillMarketplaceItemsFromDiscoveredSkills, storageKey, type ImaConnectionStatus, type MarketplaceItem,
  type PluginFilter, type PluginKind, type SkillRootOption
} from './plugin-marketplace-catalog'

const TOKEN_ENDPOINTS: Record<string, string> = {
  [PKULAW_MCP_GROUP_ID]: PKULAW_MCP_ENDPOINTS[0].url, [WK_MCP_GROUP_ID]: WK_MCP_ENDPOINTS[0].url,
  [QCC_MCP_GROUP_ID]: QCC_MCP_ENDPOINTS[0].url, [TYC_MCP_GROUP_ID]: TYC_MCP_ENDPOINTS[0].url,
  [ANYSEARCH_ID]: 'https://api.anysearch.com/mcp'
}
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const auditSuffix = (audit?: { recorded: boolean; code?: string }): string =>
  audit?.recorded === false ? ` 配置已保存并重连，但审计未记录：${audit.code || '审计不可达'}` : ''

async function persistMcpDoc(content: string) {
  if (!await ensureStepUp()) throw new Error('请完成身份验证后保存连接配置。')
  const saved = await window.dsGui.setDeepseekConfigFile(content)
  if (!(await rendererRuntimeClient.reconnectRuntime({ forceRestart: true })).ready) throw new Error('配置已保存在本机，运行时尚未重新连接。')
  return { path: saved.path, content: (await window.dsGui.getDeepseekConfigFile()).content, nativeAudit: saved.nativeAudit }
}

function useSkillCatalog(workspaceRoot: string, activeKind: PluginKind, t: (k: string, v?: Record<string, unknown>) => string) {
  const [skillRootId, setSkillRootId] = useState<SkillRootId>(() => loadPreferredSkillRootId())
  const [discoveredSkills, setDiscoveredSkills] = useState<SkillListItem[]>([])
  const [skillListLoading, setSkillListLoading] = useState(false)
  const [skillListError, setSkillListError] = useState('')
  const skillRootOptions = useMemo<SkillRootOption[]>(() => [
    { id: 'global-deepseek', label: t('pluginSkillRootGlobalDeepseek'), path: '~/.juscite/skills', available: true },
    { id: 'workspace-agents', label: t('pluginSkillRootWorkspaceAgents'), path: workspaceRoot ? joinFsPath(workspaceRoot, '.agents/skills') : '', available: Boolean(workspaceRoot) },
    { id: 'workspace-skills', label: t('pluginSkillRootWorkspaceSkills'), path: workspaceRoot ? joinFsPath(workspaceRoot, 'skills') : '', available: Boolean(workspaceRoot) },
    { id: 'global-agents', label: t('pluginSkillRootGlobalAgents'), path: '~/.agents/skills', available: true }
  ], [t, workspaceRoot])
  const selectedSkillRoot = skillRootOptions.find((o) => o.id === skillRootId && o.available) ?? skillRootOptions.find((o) => o.available)

  useEffect(() => {
    if (skillRootOptions.some((o) => o.id === skillRootId && o.available)) savePreferredSkillRootId(skillRootId)
    else { const fb = skillRootOptions.find((o) => o.available); if (fb && fb.id !== skillRootId) setSkillRootId(fb.id) }
  }, [skillRootId, skillRootOptions])

  const refreshSkillList = useCallback(async (): Promise<void> => {
    if (typeof window.dsGui?.listSkills !== 'function') { setDiscoveredSkills([]); setSkillListError(t('pluginSkillScanUnavailable')); return }
    setSkillListLoading(true); setSkillListError('')
    try {
      const res = await window.dsGui.listSkills(workspaceRoot || undefined)
      if (!res.ok) { setDiscoveredSkills([]); setSkillListError(res.message); return }
      setDiscoveredSkills(res.skills)
      if (res.validationErrors.length) setSkillListError(res.validationErrors[0]?.message ?? t('pluginSkillScanPartial'))
    } catch (e) { setDiscoveredSkills([]); setSkillListError(errMsg(e)) }
    finally { setSkillListLoading(false) }
  }, [t, workspaceRoot])

  useEffect(() => { if (activeKind === 'skill') void refreshSkillList() }, [activeKind, refreshSkillList])
  return { skillRootOptions, selectedSkillRoot, setSkillRootId, discoveredSkills, skillListLoading, skillListError, refreshSkillList }
}

function useMcpRuntimeState(activeKind: PluginKind, t: (k: string, v?: Record<string, unknown>) => string, setNotice: (n: MarketplaceNotice | null) => void) {
  const [mcpConfigText, setMcpConfigText] = useState(''), [mcpLoaded, setMcpLoaded] = useState(false)
  const [runtimeInfo, setRuntimeInfo] = useState<CoreRuntimeInfoJson | null>(null)
  const [toolDiagnostics, setToolDiagnostics] = useState<CoreRuntimeToolDiagnosticsJson | null>(null)
  const [runtimeOverlayLoading, setRuntimeOverlayLoading] = useState(false), [runtimeOverlayError, setRuntimeOverlayError] = useState('')

  const readMcpConfig = useCallback(async (): Promise<string> => {
    if (typeof window.dsGui?.getDeepseekConfigFile !== 'function') return mcpConfigText
    const file = await window.dsGui.getDeepseekConfigFile()
    setMcpConfigText(file.content); setMcpLoaded(true); return file.content
  }, [mcpConfigText])

  const refreshMcpRuntimeOverlay = useCallback(async (): Promise<void> => {
    const provider = getProvider()
    if (typeof window.dsGui?.runtimeRequest !== 'function' || (!provider.getRuntimeInfo && !provider.getToolDiagnostics)) {
      setRuntimeInfo(null); setToolDiagnostics(null); setRuntimeOverlayError(t('pluginMcpRuntimeUnavailable')); return
    }
    setRuntimeOverlayLoading(true); setRuntimeOverlayError('')
    try {
      const [rt, diag] = await Promise.allSettled([provider.getRuntimeInfo?.(), provider.getToolDiagnostics?.()])
      if (rt.status === 'fulfilled' && rt.value) setRuntimeInfo(rt.value)
      if (diag.status === 'fulfilled' && diag.value) setToolDiagnostics(diag.value)
      const firstErr = [rt, diag].find((r): r is PromiseRejectedResult => r.status === 'rejected')
      if (firstErr) {
        const msg = errMsg(firstErr.reason)
        setRuntimeOverlayError(/runtimeRequest|dsGui|Cannot read properties/i.test(msg) ? t('pluginMcpRuntimeUnavailable') : msg)
      }
    } finally { setRuntimeOverlayLoading(false) }
  }, [t])

  useEffect(() => { if (activeKind === 'mcp' && !mcpLoaded) void readMcpConfig().catch((e) => setNotice({ tone: 'error', message: errMsg(e) })) }, [activeKind, mcpLoaded, readMcpConfig, setNotice])
  useEffect(() => { if (activeKind === 'mcp') void refreshMcpRuntimeOverlay() }, [activeKind, refreshMcpRuntimeOverlay])
  const mcpRuntimeOverlay = useMemo(() => buildMcpMarketplaceOverlay({ runtimeInfo, toolDiagnostics, managedServers: [{ id: JUSCITE_SCHEDULE_MCP_SERVER_ID, toolCount: 4 }] }), [runtimeInfo, toolDiagnostics])
  return { mcpConfigText, setMcpConfigText, mcpLoaded, setMcpLoaded, toolDiagnostics, runtimeOverlayLoading, runtimeOverlayError, mcpRuntimeOverlay, readMcpConfig, refreshMcpRuntimeOverlay }
}

function useImaState(setNotice: (n: MarketplaceNotice | null) => void) {
  const [loggedIn, setLoggedIn] = useState(false), [status, setStatus] = useState<ImaConnectionStatus>('not_configured')
  const [statusMessage, setStatusMessage] = useState(''), [knowledgeBaseCount, setKnowledgeBaseCount] = useState(0)
  const [loggingIn, setLoggingIn] = useState(false), [reloggingIn, setReloggingIn] = useState(false)

  const syncIma = async (fallbackMsg?: string): Promise<void> => {
    const cfg = await window.dsGui.imaGetConfig().catch(() => ({ loggedIn: false, status: 'network_error' as const, message: fallbackMsg ?? '', knowledgeBaseCount: 0 }))
    setLoggedIn(Boolean(cfg.loggedIn)); setStatus(cfg.status); setStatusMessage(cfg.message || ''); setKnowledgeBaseCount(cfg.knowledgeBaseCount)
  }
  const changeIma = async (action: 'imaLogin' | 'imaRelogin' | 'imaLogout' | 'imaRefresh'): Promise<void> => {
    const setBusy = action === 'imaRelogin' ? setReloggingIn : setLoggingIn
    setBusy(true); setNotice(null)
    try {
      const res = await window.dsGui[action]()
      await syncIma()
      if (res && !res.ok) setNotice({ tone: 'error', message: res.message || '授权未生效' })
    } catch { setLoggedIn(false); setNotice({ tone: 'error', message: '无法完成 IMA 操作，请核对权限和连接状态。' }) }
    finally { setBusy(false) }
  }
  return { loggedIn, status, statusMessage, knowledgeBaseCount, loggingIn, reloggingIn, syncIma, changeIma }
}

function useMarketplaceDerivedLists(params: {
  activeKind: PluginKind; query: string; filter: PluginFilter; installed: string[]; mcpConfigText: string
  discoveredSkills: SkillListItem[]; toolDiagnostics: CoreRuntimeToolDiagnosticsJson | null; t: (k: string, v?: Record<string, unknown>) => string
}) {
  const { activeKind, query, filter, installed, mcpConfigText, discoveredSkills, toolDiagnostics, t } = params
  const discoveredSkillIds = useMemo(() => new Set(discoveredSkills.map((s) => s.id)), [discoveredSkills])
  const discoveredSkillItems = useMemo(() => skillMarketplaceItemsFromDiscoveredSkills(discoveredSkills, { project: t('pluginSkillSourceProject'), global: t('pluginSkillSourceGlobal'), builtin: t('pluginSkillSourceBuiltin'), userInstalled: t('pluginSkillSourceUserInstalled') }), [discoveredSkills, t])
  const discoveredMcpItems = useMemo(() => mcpMarketplaceItemsFromConfigAndDiagnostics(mcpConfigText, toolDiagnostics, {
    configured: t('pluginMcpSourceConfigured'), connected: t('pluginMcpSourceConnected'), connecting: t('pluginMcpSourceConnecting'), error: t('pluginMcpSourceError'), network: t('pluginMcpSourceNetwork'), disabled: t('pluginMcpSourceDisabled'),
    statusSummary: (s) => t('pluginMcpDescriptionStatus', { status: s }), toolsSummary: (c) => t('pluginMcpDescriptionTools', { count: c }), errorSummary: (m) => t('pluginMcpDescriptionError', { message: m }),
    tokenRequired: t('pluginMcpSourceTokenRequired'), tokenRequiredSummary: t('pluginMcpTokenRequiredSummary'),
    pkulawTitle: t('pluginMcpPkulawTitle'), pkulawSummary: (v) => t('pluginMcpPkulawSummary', v), yuandianTitle: t('pluginMcpYuandianTitle'), yuandianSummary: (v) => t('pluginMcpYuandianSummary', v),
    wkTitle: t('pluginMcpWkTitle'), wkSummary: (v) => t('pluginMcpWkSummary', v), qccTitle: t('pluginMcpQccTitle'), qccSummary: (v) => t('pluginMcpQccSummary', v), tycTitle: t('pluginMcpTycTitle'), tycSummary: (v) => t('pluginMcpTycSummary', v)
  }).filter((it) => it.id !== JUSCITE_SCHEDULE_MCP_SERVER_ID), [mcpConfigText, t, toolDiagnostics])
  const discoveredMcpIds = useMemo(() => new Set(discoveredMcpItems.map((i) => i.id)), [discoveredMcpItems])
  const isInstalled = useCallback((item: Pick<MarketplaceItem, 'kind' | 'id'>): boolean => {
    if ('userInstalled' in item && item.userInstalled) return true
    if ('group' in item && item.group === 'personal') return true
    if (RECOMMENDED_ITEMS.find((c) => c.kind === item.kind && c.id === item.id)?.systemManaged) return true
    if ((item.kind === 'skill' && discoveredSkillIds.has(item.id)) || (item.kind === 'mcp' && discoveredMcpIds.has(item.id))) return true
    return installed.includes(storageKey(item.kind, item.id)) || (item.kind === 'mcp' && mcpConfigHasServer(mcpConfigText, item.id))
  }, [discoveredMcpIds, discoveredSkillIds, installed, mcpConfigText])

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = activeKind === 'skill' ? mergeMarketplaceCatalogItems(discoveredSkillItems) : discoveredMcpItems
    return base.filter((it) => it.kind === activeKind)
      .filter((it) => !q || itemTitle(it, t).toLowerCase().includes(q) || itemDescription(it, t).toLowerCase().includes(q) || marketplaceCategoryLabel(inferMarketplaceCategory(it), t).toLowerCase().includes(q) || (it.sourceLabel?.toLowerCase() ?? '').includes(q) || it.id.includes(q))
      .filter((it) => filter === 'recommended' ? it.group === 'recommended' : filter === 'installed' ? isInstalled(it) : true)
      .sort((l, r) => (Boolean(l.userInstalled) !== Boolean(r.userInstalled) ? (l.userInstalled ? -1 : 1) : categoryRank(inferMarketplaceCategory(l)) - categoryRank(inferMarketplaceCategory(r)) || itemTitle(l, t).localeCompare(itemTitle(r, t))))
  }, [activeKind, discoveredMcpItems, discoveredSkillItems, filter, isInstalled, query, t])

  return {
    isInstalled,
    mcpUninstalledItems: activeKind === 'mcp' ? mergeMarketplaceCatalogItems(visibleItems).filter((i) => !i.systemManaged && !isInstalled(i)) : [],
    mcpInstalledItems: activeKind === 'mcp' ? mergeMarketplaceCatalogItems(visibleItems).filter((i) => !i.systemManaged && isInstalled(i)) : [],
    userInstalledItems: activeKind === 'skill' ? visibleItems.filter((i) => i.kind === 'skill' && i.userInstalled) : [],
    personalItems: visibleItems.filter((i) => !i.userInstalled && (i.group === 'personal' || (!i.systemManaged && isInstalled(i) && !discoveredSkillIds.has(i.id) && !discoveredMcpIds.has(i.id))))
  }
}

function useSkillPreviewActions(selectedSkillRoot: SkillRootOption | undefined, onTrySkill: ((s: ComposerSkillSelection) => void) | undefined, setNotice: (n: MarketplaceNotice | null) => void, t: (k: string, v?: Record<string, unknown>) => string) {
  const [previewItem, setPreviewItem] = useState<MarketplaceItem | null>(null)
  const [previewMarkdown, setPreviewMarkdown] = useState(''), [previewLoading, setPreviewLoading] = useState(false), [previewError, setPreviewError] = useState('')
  const closeSkillPreview = (): void => { setPreviewItem(null); setPreviewMarkdown(''); setPreviewError(''); setPreviewLoading(false) }
  const openSkillPreview = async (item: MarketplaceItem): Promise<void> => {
    if (item.kind !== 'skill') return
    setPreviewItem(item); setPreviewMarkdown(previewMarkdownFromSkillItem(item, t)); setPreviewError(''); setPreviewLoading(false)
    if (!item.skillRoot || !item.skillEntryPath || typeof window.dsGui?.readSkillFile !== 'function') return
    setPreviewLoading(true)
    try {
      const res = await window.dsGui.readSkillFile(item.skillRoot, item.skillEntryPath)
      if (!res.ok) setPreviewError(res.message); else setPreviewMarkdown(previewMarkdownFromSkillItem(item, t, res.content))
    } catch (e) { setPreviewError(errMsg(e)) } finally { setPreviewLoading(false) }
  }
  const copySkillPrompt = async (item: MarketplaceItem): Promise<void> => {
    const prompt = `/skill:${item.id} `
    try { await navigator.clipboard.writeText(prompt); setNotice({ tone: 'success', message: t('pluginSkillTryCopied', { command: prompt }) }) }
    catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) }
  }
  const trySkill = (item: MarketplaceItem): void => {
    if (!onTrySkill) { void copySkillPrompt(item); return }
    const desc = itemDescription(item, t)
    onTrySkill({ id: item.id, name: itemTitle(item, t), ...(desc ? { description: desc } : {}) }); closeSkillPreview()
  }
  const openSkillLocation = async (item: MarketplaceItem): Promise<void> => {
    const rootPath = item.skillRoot || selectedSkillRoot?.path
    if (!rootPath) { setNotice({ tone: 'error', message: t('pluginSkillRootMissing') }); return }
    try { const r = await window.dsGui.openSkillRoot(rootPath); if (!r.ok) setNotice({ tone: 'error', message: r.message ?? t('pluginActionFailed') }) }
    catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) }
  }
  return { previewItem, previewMarkdown, previewLoading, previewError, openSkillPreview, closeSkillPreview, copySkillPrompt, trySkill, openSkillLocation }
}

function useMcpMutationActions(params: {
  mcp: ReturnType<typeof useMcpRuntimeState>; markInstalled: (k: string) => void; setBusyId: (v: string | null) => void
  setNotice: (n: MarketplaceNotice | null) => void; setConfiguringItemId: (v: string | null) => void
  setPrimaryLegalSource: (s: 'pkulaw' | 'yuandian' | 'wk') => void; setTokens: React.Dispatch<React.SetStateAction<Record<string, string>>>
  t: (k: string, v?: Record<string, unknown>) => string
}) {
  const { mcp, markInstalled, setBusyId, setNotice, setConfiguringItemId, setPrimaryLegalSource, setTokens, t } = params
  const appendMcpConfig = async (id: string, config: JsonRecord): Promise<void> => {
    const merged = mergeMcpJsonConfig(mcp.mcpLoaded ? mcp.mcpConfigText : await mcp.readMcpConfig(), config)
    if (merged.alreadyExists) { markInstalled(storageKey('mcp', id)); setNotice({ tone: 'info', message: t('pluginAlreadyAdded') }); return }
    const res = await persistMcpDoc(merged.text)
    mcp.setMcpConfigText(res.content); mcp.setMcpLoaded(true); markInstalled(storageKey('mcp', id))
    setNotice({ tone: res.nativeAudit?.recorded === false ? 'info' : 'success', message: t('pluginMcpAdded', { path: res.path }) + auditSuffix(res.nativeAudit) })
  }
  const saveMcpToken = async (id: string, token: string): Promise<void> => {
    const trimmed = token.trim(), card = PRODUCT_MCP_CARDS.find((c) => c.id === id)
    const reqErr = card ? (card.needsToken && !trimmed ? card.authPrompt ?? '请先配置凭据。' : null)
      : id === WK_MCP_GROUP_ID && !trimmed ? t('pluginMcpWkKeyRequired')
      : id === QCC_MCP_GROUP_ID && !trimmed ? t('pluginMcpQccKeyRequired')
      : id === TYC_MCP_GROUP_ID && !trimmed ? t('pluginMcpTycKeyRequired') : null
    if (reqErr) { setNotice({ tone: 'error', message: reqErr }); return }
    const cfg = card ? buildProductMcpServerConfig(card, trimmed)
      : id === PKULAW_MCP_GROUP_ID ? buildPkulawMcpConfig(trimmed) : id === WK_MCP_GROUP_ID ? buildWkMcpConfig(trimmed)
      : id === QCC_MCP_GROUP_ID ? buildQccMcpConfig(trimmed) : id === TYC_MCP_GROUP_ID ? buildTycMcpConfig(trimmed)
      : buildAnysearchMcpConfig(trimmed)
    setBusyId(storageKey('mcp', id)); setNotice(null)
    try {
      const res = await persistMcpDoc(upsertMcpJsonConfig(mcp.mcpLoaded ? mcp.mcpConfigText : await mcp.readMcpConfig(), cfg))
      mcp.setMcpConfigText(res.content); mcp.setMcpLoaded(true); markInstalled(storageKey('mcp', id))
      setConfiguringItemId(null); setTokens((c) => ({ ...c, [id]: '' }))
      setNotice({ tone: res.nativeAudit?.recorded === false ? 'info' : 'success', message: t('pluginMcpTokenUpdated', { path: res.path }) + auditSuffix(res.nativeAudit) })
    } catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) } finally { setBusyId(null) }
  }
  const applyPrimaryLegalSource = async (source: 'pkulaw' | 'yuandian' | 'wk'): Promise<void> => {
    if (useChatStore.getState().busy && !window.confirm(t('pluginMcpPrimaryBusyConfirm'))) return
    try {
      const parsed = parseMcpJsonConfig(mcp.mcpLoaded ? mcp.mcpConfigText : await mcp.readMcpConfig())
      const saved = await persistMcpDoc(`${JSON.stringify({ ...parsed, primaryLegalSource: source }, null, 2)}\n`)
      mcp.setMcpConfigText(saved.content); mcp.setMcpLoaded(true); setPrimaryLegalSource(source)
      if (saved.nativeAudit?.recorded === false) { setNotice({ tone: 'info', message: auditSuffix(saved.nativeAudit).trim() }); return }
      setNotice({ tone: 'success', message: t(source === 'pkulaw' ? 'pluginMcpPrimarySetPkulaw' : source === 'yuandian' ? 'pluginMcpPrimarySetYuandian' : 'pluginMcpPrimarySetWk') })
    } catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) }
  }
  const registerTolariaBridge = async (command: string, args: string, enabled: boolean): Promise<void> => {
    setNotice(null); setBusyId('custom:mcp-tolaria')
    try {
      const merged = mergeTolariaBridgeConfig(mcp.mcpLoaded ? mcp.mcpConfigText : await mcp.readMcpConfig(), { command: command.trim(), args, enabled })
      if (!merged.changed) { setNotice({ tone: 'info', message: 'Tolaria 桥已登记且命令一致（未改写既有配置）' }); return }
      const res = await persistMcpDoc(merged.text)
      mcp.setMcpConfigText(res.content); mcp.setMcpLoaded(true); markInstalled(storageKey('mcp', TOLARIA_BRIDGE_SERVER_ID))
      setNotice({ tone: 'success', message: `已登记 Tolaria 桥（默认${enabled ? '启用' : '禁用'}）· ${res.path}` })
    } catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) } finally { setBusyId(null) }
  }
  return { appendMcpConfig, saveMcpToken, applyPrimaryLegalSource, registerTolariaBridge }
}

type ItemCustomActionParams = {
  activeKind: PluginKind; workspaceRoot: string; skills: ReturnType<typeof useSkillCatalog>; mcp: ReturnType<typeof useMcpRuntimeState>
  ima: ReturnType<typeof useImaState>; mcpMut: ReturnType<typeof useMcpMutationActions>; markInstalled: (k: string) => void
  setBusyId: (v: string | null) => void; setNotice: (n: MarketplaceNotice | null) => void; setCustomOpen: (v: boolean) => void
  setConfiguringItemId: (v: string | null) => void; setPrimaryLegalSource: (s: 'pkulaw' | 'yuandian' | 'wk') => void
  setTokens: React.Dispatch<React.SetStateAction<Record<string, string>>>
  custom: { name: string; desc: string; cmd: string; args: string; config: string; body: string }
  setCustom: (c: { name: string; desc: string; cmd: string; args: string; config: string; body: string }) => void
  t: (k: string, v?: Record<string, unknown>) => string
}

function useItemAndCustomActions(params: ItemCustomActionParams) {
  const { activeKind, workspaceRoot, skills, mcp, ima, mcpMut, markInstalled, setBusyId, setNotice, setCustomOpen, setConfiguringItemId, setPrimaryLegalSource, setTokens, custom, setCustom, t } = params
  const addItem = async (item: MarketplaceItem): Promise<void> => {
    if (item.incompatibleNotice) { setNotice({ tone: 'info', message: item.incompatibleNotice }); return }
    if (item.configurable) {
      if (item.id === IMA_KB_ID) { await ima.syncIma(t('pluginMcpImaStatusNetworkError')); setConfiguringItemId(item.id); return }
      if (item.id === PKULAW_MCP_GROUP_ID || item.id === WK_MCP_GROUP_ID) setPrimaryLegalSource(readPrimaryLegalSourceFromConfig(mcp.mcpConfigText))
      const url = PRODUCT_MCP_CARDS.find((c) => c.id === item.id)?.transportUrl ?? TOKEN_ENDPOINTS[item.id]
      if (url) setTokens((c) => ({ ...c, [item.id]: readTokenFromMcpConfig(mcp.mcpConfigText, url) }))
      setConfiguringItemId(item.id); return
    }
    setBusyId(storageKey(item.kind, item.id)); setNotice(null)
    try {
      if (item.kind === 'mcp') { if (item.mcpConfig) await mcpMut.appendMcpConfig(item.id, item.mcpConfig(workspaceRoot)); return }
      if (!skills.selectedSkillRoot?.path) { setNotice({ tone: 'error', message: t('pluginSkillRootMissing') }); return }
      if (item.group === 'personal') return
      const res = await window.dsGui.saveSkillFile(skills.selectedSkillRoot.path, item.id, buildSkillContent(item.id, itemTitle(item, t), itemDescription(item, t), item.skillInstructions ?? itemDescription(item, t)))
      if (!res.ok) { setNotice({ tone: 'error', message: res.message }); return }
      markInstalled(storageKey('skill', item.id)); await skills.refreshSkillList(); setNotice({ tone: 'success', message: t('pluginSkillAdded', { path: res.path }) })
    } catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) } finally { setBusyId(null) }
  }
  const addCustom = async (): Promise<void> => {
    const id = normalizePluginId(custom.name); if (!id) { setNotice({ tone: 'error', message: t('pluginCustomNameRequired') }); return }
    setBusyId(`custom:${activeKind}`); setNotice(null)
    try {
      if (activeKind === 'mcp') await mcpMut.appendMcpConfig(id, customMcpConfigFragment(id, custom.config, buildMcpConfig(id, custom.cmd.trim(), custom.args.split('\n').map((s) => s.trim()).filter(Boolean))))
      else {
        if (!skills.selectedSkillRoot?.path) { setNotice({ tone: 'error', message: t('pluginSkillRootMissing') }); return }
        const res = await window.dsGui.saveSkillFile(skills.selectedSkillRoot.path, id, buildSkillContent(id, custom.name.trim() || id, custom.desc.trim() || t('pluginCustomFallbackDesc'), custom.body.trim() || t('pluginCustomSkillFallbackBody')))
        if (!res.ok) { setNotice({ tone: 'error', message: res.message }); return }
        markInstalled(storageKey('skill', id)); await skills.refreshSkillList(); setNotice({ tone: 'success', message: t('pluginSkillAdded', { path: res.path }) })
      }
      setCustom({ name: '', desc: '', cmd: '', args: '', config: '', body: '' }); setCustomOpen(false)
    } catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) } finally { setBusyId(null) }
  }
  const importSkill = async (): Promise<void> => {
    setBusyId('skill:import'); setNotice(null)
    try {
      const res = await window.dsGui.importSkill()
      if (!res.ok) { if (!res.canceled) setNotice({ tone: 'error', message: res.message }); return }
      await skills.refreshSkillList()
      setNotice(res.issues?.length ? { tone: 'error', message: `已安装 ${res.installed.length} 个。${res.issues.join('；')}` }
        : { tone: 'success', message: t('pluginSkillImported', { count: res.installed.length, names: res.installed.map((i) => i.name).join(', ') || res.userSkillRoot }) })
    } catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) } finally { setBusyId(null) }
  }
  const openManageTarget = async (): Promise<void> => {
    try {
      if (activeKind === 'mcp') { const r = await window.dsGui.openDeepseekConfigDir(); if (!r.ok) setNotice({ tone: 'error', message: r.message ?? t('pluginActionFailed') }); return }
      if (!skills.selectedSkillRoot?.path) { setNotice({ tone: 'error', message: t('pluginSkillRootMissing') }); return }
      const r = await window.dsGui.openSkillRoot(skills.selectedSkillRoot.path); if (!r.ok) setNotice({ tone: 'error', message: r.message ?? t('pluginActionFailed') })
    } catch (e) { setNotice({ tone: 'error', message: errMsg(e) }) }
  }
  return { addItem, addCustom, importSkill, openManageTarget }
}

export function usePluginMarketplace(onTrySkill?: (skill: ComposerSkillSelection) => void) {
  const { t } = useTranslation('common')
  const workspaceRoot = normalizeWorkspaceRoot(useChatStore((s) => s.workspaceRoot))
  const [activeKind, setActiveKind] = useState<PluginKind>('skill'), [query, setQuery] = useState(''), [filter, setFilter] = useState<PluginFilter>('all')
  const [installed, setInstalled] = useState<string[]>(() => loadInstalledPlugins()), [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<MarketplaceNotice | null>(null), [customOpen, setCustomOpen] = useState(false)
  const [custom, setCustom] = useState({ name: '', desc: '', cmd: '', args: '', config: '', body: '' })
  const [tolaria, setTolaria] = useState({ command: '', args: '', enabled: false })
  const [configuringItemId, setConfiguringItemId] = useState<string | null>(null), [primaryLegalSource, setPrimaryLegalSource] = useState<'pkulaw' | 'yuandian' | 'wk'>('pkulaw')
  const [tokens, setTokens] = useState<Record<string, string>>({})

  const skills = useSkillCatalog(workspaceRoot, activeKind, t)
  const mcp = useMcpRuntimeState(activeKind, t, setNotice)
  const ima = useImaState(setNotice)
  const preview = useSkillPreviewActions(skills.selectedSkillRoot, onTrySkill, setNotice, t)
  const markInstalled = (k: string): void => setInstalled((p) => { const n = [...new Set([...p, k])]; saveInstalledPlugins(n); return n })
  const mcpMut = useMcpMutationActions({ mcp, markInstalled, setBusyId, setNotice, setConfiguringItemId, setPrimaryLegalSource, setTokens, t })
  const lists = useMarketplaceDerivedLists({ activeKind, query, filter, installed, mcpConfigText: mcp.mcpConfigText, discoveredSkills: skills.discoveredSkills, toolDiagnostics: mcp.toolDiagnostics, t })
  const itemActions = useItemAndCustomActions({ activeKind, workspaceRoot, skills, mcp, ima, mcpMut, markInstalled, setBusyId, setNotice, setCustomOpen, setConfiguringItemId, setPrimaryLegalSource, setTokens, custom, setCustom, t })

  useEffect(() => {
    const onFocus = (): void => { if (activeKind === 'mcp') { void mcp.readMcpConfig().catch(() => undefined); void mcp.refreshMcpRuntimeOverlay() } else void skills.refreshSkillList() }
    window.addEventListener('focus', onFocus); return () => window.removeEventListener('focus', onFocus)
  }, [activeKind, mcp.readMcpConfig, mcp.refreshMcpRuntimeOverlay, skills.refreshSkillList])
  useEffect(() => { setNotice(null); setCustomOpen(false); setConfiguringItemId(null); setTokens((c) => ({ ...c, [PKULAW_MCP_GROUP_ID]: '' })); preview.closeSkillPreview() }, [activeKind])

  return { t, activeKind, setActiveKind, query, setQuery, filter, setFilter, busyId, notice, customOpen, setCustomOpen, custom, setCustom, tolaria, setTolaria, configuringItemId, setConfiguringItemId, primaryLegalSource, tokens, setTokens, skills, mcp, ima, preview, lists, ...itemActions, ...mcpMut }
}
