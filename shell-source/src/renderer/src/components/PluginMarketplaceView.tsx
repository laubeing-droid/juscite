import type { ReactElement, ReactNode } from 'react'
import { ChevronDown, Plus, RefreshCw, Search, Settings } from 'lucide-react'
import { useChatStore } from '../store/chat-store'
import { NoticeView } from './PluginMarketplaceParts'
import { AstryxSegmentedControl } from './astryx/AstryxSegmentedControl'
import type { ComposerSkillSelection } from './chat/composer-skill-selection'
import { PRODUCT_MCP_CARDS } from '../lib/product-mcp-catalog'
import {
  ANYSEARCH_ID, IMA_KB_ID, PKULAW_MCP_GROUP_ID, QCC_MCP_ENDPOINTS, QCC_MCP_GROUP_ID,
  TOLARIA_BRIDGE_SERVER_ID, TYC_MCP_ENDPOINTS, TYC_MCP_GROUP_ID, WK_MCP_ENDPOINTS, WK_MCP_GROUP_ID,
  buildMcpConfig, buildPkulawMcpConfig, buildQccMcpConfig, buildTolariaBridgeConfig, buildTycMcpConfig,
  buildWkMcpConfig, customMcpConfigFragment, mcpConfigHasServer, mergeMcpJsonConfig,
  mergeTolariaBridgeConfig, upsertMcpJsonConfig
} from './plugin-marketplace-mcp-config'
import {
  inferMarketplaceCategory, mcpMarketplaceItemsFromConfigAndDiagnostics, mergeMarketplaceCatalogItems,
  skillMarketplaceItemsFromDiscoveredSkills, storageKey, type MarketplaceItem, type PluginFilter
} from './plugin-marketplace-catalog'
import {
  CustomPluginPanel, ImaConfigPanel, McpTokenConfigPanel, PkulawConsoleButton,
  PrimaryLegalSourceBadge, ProductMcpConfigPanel, TolariaBridgePanel
} from './plugin-marketplace-config-panels'
import { McpRuntimeOverlayPanel, PluginSection, SkillPreviewDialog, SkillToolbarRow } from './plugin-marketplace-sections'
import { usePluginMarketplace } from './use-plugin-marketplace'

export {
  ImaConfigPanel, ProductMcpConfigPanel, TOLARIA_BRIDGE_SERVER_ID,
  buildMcpConfig, buildPkulawMcpConfig, buildQccMcpConfig, buildTolariaBridgeConfig, buildTycMcpConfig, buildWkMcpConfig,
  customMcpConfigFragment, inferMarketplaceCategory, mcpConfigHasServer, mcpMarketplaceItemsFromConfigAndDiagnostics,
  mergeMarketplaceCatalogItems, mergeMcpJsonConfig, mergeTolariaBridgeConfig, skillMarketplaceItemsFromDiscoveredSkills, upsertMcpJsonConfig
}

const TOKEN_PANEL_SPECS: Record<string, { labelKey: string; placeholderKey: string; hintKey: string; addKey: string; showKey?: string; hideKey?: string; requireToken?: boolean; endpoints?: ReadonlyArray<{ id: string }>; primary?: 'pkulaw' | 'wk'; primarySourceKey?: string }> = {
  [PKULAW_MCP_GROUP_ID]: { labelKey: 'pluginMcpPkulawTokenLabel', placeholderKey: 'pluginMcpPkulawTokenPlaceholder', hintKey: 'pluginMcpPkulawTokenHint', addKey: 'pluginMcpPkulawAdd', primary: 'pkulaw', primarySourceKey: 'pluginMcpSourcePkulaw' },
  [WK_MCP_GROUP_ID]: { labelKey: 'pluginMcpWkKeyLabel', placeholderKey: 'pluginMcpWkKeyPlaceholder', hintKey: 'pluginMcpWkKeyHint', addKey: 'pluginMcpYuandianAdd', requireToken: true, endpoints: WK_MCP_ENDPOINTS, primary: 'wk', primarySourceKey: 'pluginMcpSourceWk' },
  [QCC_MCP_GROUP_ID]: { labelKey: 'pluginMcpQccKeyLabel', placeholderKey: 'pluginMcpQccKeyPlaceholder', hintKey: 'pluginMcpQccKeyHint', addKey: 'pluginMcpPkulawAdd', requireToken: true, endpoints: QCC_MCP_ENDPOINTS },
  [TYC_MCP_GROUP_ID]: { labelKey: 'pluginMcpTycKeyLabel', placeholderKey: 'pluginMcpTycKeyPlaceholder', hintKey: 'pluginMcpTycKeyHint', addKey: 'pluginMcpPkulawAdd', requireToken: true, endpoints: TYC_MCP_ENDPOINTS },
  [ANYSEARCH_ID]: { labelKey: 'pluginMcpAnysearchKeyLabel', placeholderKey: 'pluginMcpAnysearchKeyPlaceholder', hintKey: 'pluginMcpAnysearchKeyHint', addKey: 'pluginMcpAnysearchAdd', showKey: 'pluginMcpAnysearchKeyShow', hideKey: 'pluginMcpAnysearchKeyHide' }
}

function renderMarketplaceConfigPanel(item: MarketplaceItem, m: ReturnType<typeof usePluginMarketplace>): ReactNode {
  const { t } = m
  if (item.id === IMA_KB_ID) {
    return (
      <>
        <ImaConfigPanel loggedIn={m.ima.loggedIn} status={m.ima.status} statusMessage={m.ima.statusMessage} knowledgeBaseCount={m.ima.knowledgeBaseCount} loggingIn={m.ima.loggingIn} reloggingIn={m.ima.reloggingIn} onLogin={() => void m.ima.changeIma('imaLogin')} onRelogin={() => void m.ima.changeIma('imaRelogin')} onCancel={() => m.setConfiguringItemId(null)} t={t} />
        <div className="flex gap-3 text-xs">
          <button disabled={m.ima.loggingIn || m.ima.reloggingIn} onClick={() => void m.ima.changeIma('imaRefresh')}>手动核验授权</button>
          <button onClick={() => void m.ima.changeIma('imaLogout')}>注销并清除授权</button>
        </div>
      </>
    )
  }
  const productCard = PRODUCT_MCP_CARDS.find((c) => c.id === item.id)
  if (productCard) {
    return <ProductMcpConfigPanel card={productCard} token={m.tokens[item.id] ?? ''} onTokenChange={(v) => m.setTokens((c) => ({ ...c, [item.id]: v }))} onAdd={() => void m.saveMcpToken(item.id, m.tokens[item.id] ?? '')} onCancel={() => { m.setConfiguringItemId(null); m.setTokens((c) => ({ ...c, [item.id]: '' })) }} busy={m.busyId === storageKey('mcp', item.id)} t={t} />
  }
  const spec = TOKEN_PANEL_SPECS[item.id]
  if (!spec) return null
  return (
    <McpTokenConfigPanel
      value={m.tokens[item.id] ?? ''} onChange={(v) => m.setTokens((c) => ({ ...c, [item.id]: v }))}
      onAdd={() => void m.saveMcpToken(item.id, m.tokens[item.id] ?? '')}
      onCancel={() => { m.setConfiguringItemId(null); m.setTokens((c) => ({ ...c, [item.id]: '' })) }}
      busy={m.busyId === storageKey('mcp', item.id)} requireToken={spec.requireToken}
      label={t(spec.labelKey)} placeholder={t(spec.placeholderKey)}
      showLabel={t(spec.showKey ?? 'pluginMcpPkulawTokenShow')} hideLabel={t(spec.hideKey ?? 'pluginMcpPkulawTokenHide')}
      submitAddLabel={t(spec.addKey)} submitUpdateLabel={t('pluginMcpPkulawUpdate')} cancelLabel={t('pluginMcpPkulawCancel')}
      extraBody={(
        <>
          <p className="mt-2 text-[12px] leading-5 text-ds-faint">{t(spec.hintKey)}</p>
          {item.id === ANYSEARCH_ID ? <div className="mt-2 space-y-2 text-[12px] leading-5 text-ds-faint"><p><a href="https://anysearch.com" target="_blank" rel="noopener noreferrer" className="text-accent underline hover:opacity-80">https://anysearch.com</a></p><p>{t('pluginMcpAnysearchRegistrationHint')}</p></div> : null}
          {item.id === PKULAW_MCP_GROUP_ID ? <PkulawConsoleButton /> : null}
          {spec.endpoints ? <div className="mt-2 flex flex-wrap gap-1.5">{spec.endpoints.map((ep) => <span key={ep.id} className="rounded-md border border-ds-border-muted bg-ds-subtle px-2 py-0.5 text-[11.5px] font-medium tracking-[-0.006em] text-ds-muted">{ep.id}</span>)}</div> : null}
          {spec.primary ? <PrimaryLegalSourceBadge isPrimary={m.primaryLegalSource === spec.primary} sourceLabel={t('pluginMcpPrimaryCurrent', { source: t(spec.primarySourceKey!) })} setLabel={t('pluginMcpPrimarySet')} hintLabel={t('pluginMcpPrimaryHint')} onSetPrimary={() => void m.applyPrimaryLegalSource(spec.primary!)} /> : null}
        </>
      )}
    />
  )
}

function MarketplaceSearchBar({ activeKind, query, filter, onQueryChange, onFilterChange, t }: {
  activeKind: 'mcp' | 'skill'; query: string; filter: PluginFilter
  onQueryChange: (v: string) => void; onFilterChange: (v: PluginFilter) => void; t: (k: string) => string
}): ReactElement {
  return (
    <div className="mt-6 flex flex-col gap-2 rounded-[var(--lg-radius-selection)] border border-ds-border bg-[var(--ds-card-soft)] p-1.5 shadow-sm md:flex-row md:items-center">
      <label className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ds-faint" />
        <input value={query} onChange={(e) => onQueryChange(e.target.value)} className="h-10 w-full rounded-[9px] border border-transparent bg-transparent pl-11 pr-4 text-[14px] text-ds-ink outline-none transition hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_60%,transparent)] focus:border-ds-border focus:bg-[var(--ds-card-soft)] focus:ring-0" placeholder={activeKind === 'mcp' ? t('pluginSearchMcp') : t('pluginSearchSkill')} />
      </label>
      <label className="relative w-full md:w-[168px]">
        <select value={filter} onChange={(e) => onFilterChange(e.target.value as PluginFilter)} className="h-10 w-full appearance-none rounded-[9px] border border-transparent bg-transparent px-4 pr-9 text-[14px] font-medium text-ds-ink outline-none transition hover:bg-[color-mix(in_srgb,var(--ds-surface-hover)_60%,transparent)] focus:border-ds-border focus:bg-[var(--ds-card-soft)] focus:ring-0">
          <option value="all">{t('pluginFilterAll')}</option><option value="installed">{t('pluginFilterInstalled')}</option>
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ds-faint" />
      </label>
    </div>
  )
}

export function PluginMarketplaceView({ onTrySkill }: { onTrySkill?: (skill: ComposerSkillSelection) => void }): ReactElement {
  const m = usePluginMarketplace(onTrySkill)
  const { t } = m
  const renderCfg = (item: MarketplaceItem): ReactNode => renderMarketplaceConfigPanel(item, m)

  return (
    <div className="ds-no-drag h-full min-h-0 overflow-y-auto px-5 py-6 font-sans md:px-8 lg:px-10">
      <div className="mx-auto max-w-[1120px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <AstryxSegmentedControl
            value={m.activeKind} items={[{ value: 'mcp', label: t('pluginTabMcp') }, { value: 'skill', label: t('pluginTabSkill') }]}
            onChange={(kind) => kind === 'mcp' ? useChatStore.getState().openSettings('mcp') : m.setActiveKind('skill')}
            ariaLabel={`${t('pluginTabMcp')} / ${t('pluginTabSkill')}`}
            className="flex flex-row rounded-[10px] border border-[#d2d7de] bg-[#f3f4f6] p-0.5 shadow-none dark:border-white/[0.12] dark:bg-white/[0.06]"
            buttonClassName="inline-flex min-h-[32px] min-w-fit flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 text-left text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-black/10 dark:focus-visible:ring-white/20"
            indicatorClassName="rounded-[8px] border border-[#d9dde3] bg-white shadow-none transition-transform duration-200 ease-out dark:border-white/[0.10] dark:bg-white/[0.10]"
            activeClassName="font-semibold text-[#1f2937] dark:text-white" inactiveClassName="font-medium text-[#6b7280] hover:text-[#374151] dark:text-white/55 dark:hover:text-white/80"
          />
          <div data-control-hover-root className="flex items-center gap-2">
            <button type="button" onClick={() => void m.openManageTarget()} className="inline-flex min-h-9 items-center gap-2 rounded-[9px] border border-ds-border bg-[var(--ds-card-soft)] px-3 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover"><Settings className="h-4 w-4" strokeWidth={1.75} />{t('pluginManage')}</button>
            <button type="button" onClick={() => m.setCustomOpen((v) => !v)} className="inline-flex min-h-9 items-center gap-2 rounded-[9px] bg-[var(--ds-accent)] px-3 text-[13px] font-semibold text-white shadow-[0_3px_10px_color-mix(in_srgb,var(--ds-accent)_18%,transparent)] transition hover:brightness-105"><Plus className="h-4 w-4" strokeWidth={1.9} />{t('pluginCreate')}</button>
          </div>
        </div>
        <div className="mt-8">
          <h1 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-ds-ink">{m.activeKind === 'mcp' ? t('pluginMcpTitle') : t('pluginSkillTitle')}</h1>
          <p className="mt-1.5 max-w-2xl text-[14px] leading-6 text-ds-muted">{m.activeKind === 'mcp' ? t('pluginMcpSubtitle') : t('pluginSkillSubtitle')}</p>
        </div>
        <MarketplaceSearchBar activeKind={m.activeKind} query={m.query} filter={m.filter} onQueryChange={m.setQuery} onFilterChange={m.setFilter} t={t} />
        {m.activeKind === 'skill' ? <SkillToolbarRow skillRootOptions={m.skills.skillRootOptions} selectedSkillRootId={m.skills.selectedSkillRoot?.id ?? ''} onSelectRoot={m.skills.setSkillRootId} onOpenLocation={() => void m.openManageTarget()} onImport={() => void m.importSkill()} onRefresh={() => void m.skills.refreshSkillList()} importing={m.busyId === 'skill:import'} refreshing={m.skills.skillListLoading} error={m.skills.skillListError} count={m.skills.discoveredSkills.length} t={t} /> : null}
        {m.activeKind === 'mcp' ? (
          <>
            <McpRuntimeOverlayPanel overlay={m.mcp.mcpRuntimeOverlay} loading={m.mcp.runtimeOverlayLoading} error={m.mcp.runtimeOverlayError} onRefresh={() => void m.mcp.refreshMcpRuntimeOverlay()} t={t} />
            <TolariaBridgePanel command={m.tolaria.command} args={m.tolaria.args} enabled={m.tolaria.enabled} busy={m.busyId === 'custom:mcp-tolaria'} onCommandChange={(command) => m.setTolaria((s) => ({ ...s, command }))} onArgsChange={(args) => m.setTolaria((s) => ({ ...s, args }))} onEnabledChange={(enabled) => m.setTolaria((s) => ({ ...s, enabled }))} onRegister={() => void m.registerTolariaBridge(m.tolaria.command, m.tolaria.args, m.tolaria.enabled)} />
          </>
        ) : null}
        {m.customOpen ? <CustomPluginPanel activeKind={m.activeKind} customName={m.custom.name} customDescription={m.custom.desc} customCommand={m.custom.cmd} customArgs={m.custom.args} customConfig={m.custom.config} customSkillBody={m.custom.body} busy={m.busyId === `custom:${m.activeKind}`} onNameChange={(name) => m.setCustom((s) => ({ ...s, name }))} onDescriptionChange={(desc) => m.setCustom((s) => ({ ...s, desc }))} onCommandChange={(cmd) => m.setCustom((s) => ({ ...s, cmd }))} onArgsChange={(args) => m.setCustom((s) => ({ ...s, args }))} onConfigChange={(config) => m.setCustom((s) => ({ ...s, config }))} onSkillBodyChange={(body) => m.setCustom((s) => ({ ...s, body }))} onAdd={() => void m.addCustom()} /> : null}
        {m.notice ? <NoticeView notice={m.notice} /> : null}
        {m.activeKind === 'mcp' ? (
          <>
            <PluginSection title={t('pluginRecommended')} emptyText={t('pluginNoResults')} items={m.lists.mcpUninstalledItems} busyId={m.busyId} isInstalled={m.lists.isInstalled} onAdd={m.addItem} onPreview={(i) => void m.preview.openSkillPreview(i)} configuringItemId={m.configuringItemId} renderConfig={renderCfg} t={t} />
            <PluginSection title={t('pluginPersonal')} emptyText={t('pluginPersonalEmpty')} items={m.lists.mcpInstalledItems} busyId={m.busyId} isInstalled={m.lists.isInstalled} onAdd={m.addItem} onPreview={(i) => void m.preview.openSkillPreview(i)} configuringItemId={m.configuringItemId} renderConfig={renderCfg} t={t} />
            <div className="mt-8 flex items-center gap-2 text-[12px] text-ds-faint"><RefreshCw className="h-3.5 w-3.5" /><span>{t('pluginMcpRestartHint')}</span></div>
          </>
        ) : (
          <>
            <PluginSection title={t('pluginUserInstalled')} emptyText={t('pluginUserInstalledEmpty')} items={m.lists.userInstalledItems} busyId={m.busyId} isInstalled={m.lists.isInstalled} onAdd={m.addItem} onPreview={(i) => void m.preview.openSkillPreview(i)} configuringItemId={m.configuringItemId} renderConfig={renderCfg} t={t} />
            <PluginSection title={t('pluginPersonal')} emptyText={t('pluginPersonalEmpty')} items={m.lists.personalItems} busyId={m.busyId} isInstalled={m.lists.isInstalled} onAdd={m.addItem} onPreview={(i) => void m.preview.openSkillPreview(i)} configuringItemId={m.configuringItemId} renderConfig={renderCfg} t={t} />
          </>
        )}
      </div>
      {m.preview.previewItem ? <SkillPreviewDialog item={m.preview.previewItem} markdown={m.preview.previewMarkdown} loading={m.preview.previewLoading} error={m.preview.previewError} installed={m.lists.isInstalled(m.preview.previewItem)} busy={m.busyId === storageKey(m.preview.previewItem.kind, m.preview.previewItem.id)} onClose={m.preview.closeSkillPreview} onAdd={() => void m.addItem(m.preview.previewItem!)} onTry={() => m.preview.trySkill(m.preview.previewItem!)} onCopy={() => void m.preview.copySkillPrompt(m.preview.previewItem!)} onOpenLocation={() => void m.preview.openSkillLocation(m.preview.previewItem!)} t={t} /> : null}
    </div>
  )
}
