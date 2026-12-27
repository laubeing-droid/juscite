import type { ReactElement, ReactNode } from 'react'
import { Check, Copy, ExternalLink, FolderOpen, Info, Loader2, MoreHorizontal, PlayCircle, Plus, RefreshCw, Settings, Upload, X } from 'lucide-react'
import { AssistantMarkdown } from './chat/AssistantMarkdown'
import type { McpMarketplaceOverlay, McpMarketplaceOverlayStatus } from './plugin-marketplace-runtime'
import { IMA_KB_ID, groupedMcpServerIds } from './plugin-marketplace-mcp-config'
import {
  CATEGORY_ICONS, groupMarketplaceItemsByCategory, inferMarketplaceCategory, itemDescription, itemTitle,
  marketplaceCategoryLabel, storageKey, type MarketplaceItem, type PluginCategory, type SkillRootOption
} from './plugin-marketplace-catalog'
import type { SkillRootId } from '../lib/skill-root-preference'

const RUNTIME_STATUS_KEY: Record<McpMarketplaceOverlayStatus, string> = {
  connected: 'pluginMcpRuntimeConnected', configured: 'pluginMcpRuntimeConfigured', drift: 'pluginMcpRuntimeDrifted',
  error: 'pluginMcpRuntimeError', disabled: 'pluginMcpRuntimeDisabled', offline: 'pluginMcpRuntimeOffline'
}
const RUNTIME_STATUS_TONE: Record<McpMarketplaceOverlayStatus, string> = {
  connected: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-200',
  configured: 'bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-200',
  drift: 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-200',
  error: 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-200',
  disabled: 'bg-ds-subtle text-ds-muted', offline: 'bg-ds-subtle text-ds-muted'
}
const SOURCE_TONE: Record<NonNullable<MarketplaceItem['statusTone']>, string> = {
  success: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-200',
  warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-200',
  error: 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300',
  default: 'bg-ds-subtle text-ds-muted'
}

export function McpRuntimeOverlayPanel({ overlay, loading, error, onRefresh, t }: {
  overlay: McpMarketplaceOverlay; loading: boolean; error: string; onRefresh: () => void; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const displayServerIds = groupedMcpServerIds(overlay.serverIds)
  return (
    <section className="mt-4 rounded-[var(--lg-radius-selection)] border border-ds-border bg-[var(--ds-card-soft)] px-4 py-3.5 shadow-sm">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-[color-mix(in_srgb,var(--ds-accent)_7%,transparent)] text-[color-mix(in_srgb,var(--ds-accent)_68%,var(--ds-muted))]"><Info className="h-[17px] w-[17px]" strokeWidth={1.8} /></span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-semibold text-ds-ink">{t('pluginMcpRuntimeOverlay')}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${RUNTIME_STATUS_TONE[overlay.status]}`}>{t(RUNTIME_STATUS_KEY[overlay.status])}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ds-muted">
              <span>{t('pluginMcpRuntimeServers', { connected: overlay.connectedServers, configured: overlay.configuredServers })}</span>
              <span>{t('pluginMcpRuntimeTools', { count: overlay.toolCount })}</span>
              <span>{t('pluginMcpRuntimeSearch', { mode: overlay.searchMode, status: overlay.searchActive ? t('pluginMcpRuntimeSearchActive') : t('pluginMcpRuntimeSearchInactive'), indexed: overlay.indexedToolCount, advertised: overlay.advertisedToolCount })}</span>
              {overlay.driftCount > 0 ? <span>{t('pluginMcpRuntimeDrift', { count: overlay.driftCount })}</span> : null}
            </div>
            {displayServerIds.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">{displayServerIds.map((id) => <span key={id} className="rounded-full border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-subtle)_80%,transparent)] px-2.5 py-1 text-[11.5px] font-medium tracking-[-0.006em] text-ds-muted">{id}</span>)}</div>
            ) : null}
            {error || overlay.lastError ? <div className="mt-2 truncate text-[12px] text-red-700 dark:text-red-300">{error || t('pluginMcpRuntimeLastError', { message: overlay.lastError })}</div> : null}
          </div>
        </div>
        <button type="button" onClick={onRefresh} disabled={loading} className="inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-[8px] border border-ds-border bg-[var(--ds-card-soft)] px-3 text-[11.5px] font-semibold text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-60">
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}{t('pluginMcpRuntimeRefresh')}
        </button>
      </div>
    </section>
  )
}

function PluginItemCard({ item, installed, busy, configuring, onAdd, onPreview, renderConfig, t }: {
  item: MarketplaceItem; installed: boolean; busy: boolean; configuring: boolean
  onAdd: (item: MarketplaceItem) => Promise<void>; onPreview?: (item: MarketplaceItem) => void
  renderConfig?: (item: MarketplaceItem) => ReactNode; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const needsCfg = installed && item.configurable && (item.needsToken || item.id === 'pkulaw' || item.id === 'yuandian' || item.id === IMA_KB_ID)
  const previewable = item.kind === 'skill' && Boolean(onPreview) && !item.incompatibleNotice
  const statusLabel = item.sourceLabel ?? (item.systemManaged ? t('pluginBuiltIn') : installed ? t('pluginAdded') : t('pluginRecommended'))
  const statusTone = item.sourceLabel ? SOURCE_TONE[item.statusTone ?? 'default'] : item.systemManaged ? 'bg-ds-subtle text-ds-muted' : installed ? 'bg-ds-success-soft text-ds-success' : 'bg-accent-soft text-accent'
  const btnCls = needsCfg ? 'border border-ds-border bg-ds-card text-ds-ink shadow-sm hover:bg-ds-hover' : installed ? 'cursor-default bg-ds-success-soft text-ds-success' : 'bg-accent text-white shadow-[0_7px_16px_rgba(0,122,255,0.2)] hover:brightness-105 disabled:opacity-60'

  return (
    <div
      role={previewable ? 'button' : undefined} tabIndex={previewable ? 0 : undefined}
      onClick={previewable ? () => onPreview?.(item) : undefined}
      onKeyDown={previewable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPreview?.(item) } } : undefined}
      className={`group flex min-h-[126px] flex-col rounded-[var(--lg-radius-selection)] border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-card-soft)_82%,transparent)] p-4 outline-none transition duration-150 hover:border-ds-border hover:bg-[var(--ds-card-soft)] hover:shadow-sm ${previewable ? 'cursor-pointer focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]' : ''} ${configuring ? 'md:col-span-2' : ''}`}
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-ds-ink">{itemTitle(item, t)}</span>
            <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${statusTone}`}>{statusLabel}</span>
          </div>
          <p className="mt-1.5 line-clamp-2 text-[13px] leading-5 text-ds-muted">{itemDescription(item, t)}</p>
          {item.kind === 'mcp' && installed ? <p className="mt-1 text-xs text-ds-muted">停用影响仅限本服务 · 工具 {item.toolCount ?? '未登记'} · 作业未登记</p> : null}
        </div>
        {!item.incompatibleNotice ? (
          <button type="button" disabled={(installed && !needsCfg) || busy} onClick={(e) => { e.stopPropagation(); void onAdd(item) }} title={needsCfg ? t('pluginConfigureToken') : installed ? t('pluginAdded') : t('pluginAdd')} className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-[8px] px-2.5 text-[11.5px] font-semibold transition ${btnCls}`}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} /> : needsCfg ? <><Settings className="h-3.5 w-3.5" strokeWidth={1.9} /><span>{t('pluginConfigure')}</span></> : installed ? <><Check className="h-3.5 w-3.5" strokeWidth={2} /><span>{t('pluginAdded')}</span></> : <><Plus className="h-3.5 w-3.5" strokeWidth={2} /><span>{t('pluginAdd')}</span></>}
          </button>
        ) : null}
      </div>
      {configuring && renderConfig ? <div className="mt-4 w-full border-t border-ds-border-muted pt-4">{renderConfig(item)}</div> : null}
    </div>
  )
}

export function PluginSection({ title, emptyText, items, busyId, isInstalled, onAdd, onPreview, configuringItemId, renderConfig, headerAction, toolbar, flat = false, t }: {
  title: string; emptyText: string; items: MarketplaceItem[]; busyId: string | null
  isInstalled: (item: Pick<MarketplaceItem, 'kind' | 'id'>) => boolean; onAdd: (item: MarketplaceItem) => Promise<void>
  onPreview?: (item: MarketplaceItem) => void; configuringItemId?: string | null; renderConfig?: (item: MarketplaceItem) => ReactNode
  headerAction?: ReactNode; toolbar?: ReactNode; flat?: boolean; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const groups = flat ? [{ category: 'other' as PluginCategory, items }] : groupMarketplaceItemsByCategory(items)
  return (
    <section className="mt-7">
      <div className="mb-3 flex items-center justify-between px-1">
        <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-ds-ink">{title}</h2>
        <div className="flex items-center gap-2">
          {headerAction}
          {items.length > 0 ? <span className="rounded-full bg-ds-subtle px-2.5 py-1 text-[11px] font-semibold text-ds-muted">{t('pluginItemCount', { count: items.length })}</span> : null}
        </div>
      </div>
      {toolbar}
      {items.length === 0 ? (
        <div className="rounded-[var(--lg-radius-selection)] border border-dashed border-ds-border bg-[var(--ds-card-soft)] px-5 py-10 text-center text-[14px] text-ds-faint">{emptyText}</div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => {
            const Icon = CATEGORY_ICONS[g.category]
            return (
              <div key={g.category} className="rounded-[var(--lg-radius-selection)] border border-ds-border bg-[var(--ds-card-soft)] p-3 shadow-sm md:p-4">
                {!flat ? (
                  <div className="mb-3 flex items-center gap-3 px-1">
                    <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[color-mix(in_srgb,var(--ds-accent)_6%,transparent)] text-[var(--ds-muted)]"><Icon className="h-[18px] w-[18px]" strokeWidth={1.8} /></span>
                    <div className="min-w-0"><h3 className="text-[14px] font-semibold text-ds-ink">{marketplaceCategoryLabel(g.category, t)}</h3><p className="text-[11.5px] text-ds-faint">{t('pluginCategoryItemCount', { count: g.items.length })}</p></div>
                  </div>
                ) : null}
                <div className="grid gap-3 md:grid-cols-2">
                  {g.items.map((item) => <PluginItemCard key={storageKey(item.kind, item.id)} item={item} installed={isInstalled(item)} busy={busyId === storageKey(item.kind, item.id)} configuring={configuringItemId === item.id} onAdd={onAdd} onPreview={onPreview} renderConfig={renderConfig} t={t} />)}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

export function SkillToolbarRow({ skillRootOptions, selectedSkillRootId, onSelectRoot, onOpenLocation, onImport, onRefresh, importing, refreshing, error, count, t }: {
  skillRootOptions: SkillRootOption[]; selectedSkillRootId: string; onSelectRoot: (id: SkillRootId) => void
  onOpenLocation: () => void; onImport: () => void; onRefresh: () => void; importing: boolean; refreshing: boolean
  error: string; count: number; t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  return (
    <div data-control-hover-root className="mt-4 flex flex-col gap-2 md:flex-row md:items-center">
      <select value={selectedSkillRootId} onChange={(e) => onSelectRoot(e.target.value as SkillRootId)} className="h-10 rounded-xl border border-ds-border bg-ds-card px-3 text-[13px] text-ds-ink shadow-sm outline-none focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_30%,transparent)]">
        {skillRootOptions.map((o) => <option key={o.id} value={o.id} disabled={!o.available}>{o.available ? o.label : `${o.label} · ${t('pluginSkillRootNeedsWorkspace')}`}</option>)}
      </select>
      <button type="button" onClick={onOpenLocation} className="inline-flex h-10 items-center gap-2 rounded-xl border border-ds-border bg-ds-card px-3 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover"><FolderOpen className="h-4 w-4" />{t('pluginOpenLocation')}</button>
      <button type="button" onClick={onImport} disabled={importing} className="inline-flex h-10 items-center gap-2 rounded-xl bg-ds-userbubble px-3 text-[13px] font-semibold text-ds-userbubbleFg shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60">{importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{t('pluginSkillImport')}</button>
      <button type="button" onClick={onRefresh} disabled={refreshing} className="inline-flex h-10 items-center gap-2 rounded-xl border border-ds-border bg-ds-card px-3 text-[13px] font-medium text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-60">{refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{t('pluginSkillRefresh')}</button>
      {error ? <span className="text-[12px] text-red-700 dark:text-red-300">{error}</span> : <span className="text-[12px] text-ds-faint">{t('pluginSkillDiscoveredCount', { count })}</span>}
    </div>
  )
}

export function SkillPreviewDialog({ item, markdown, loading, error, installed, busy, onClose, onAdd, onTry, onCopy, onOpenLocation, t }: {
  item: MarketplaceItem; markdown: string; loading: boolean; error: string; installed: boolean; busy: boolean
  onClose: () => void; onAdd: () => void; onTry: () => void; onCopy: () => void; onOpenLocation: () => void
  t: (k: string, v?: Record<string, unknown>) => string
}): ReactElement {
  const title = itemTitle(item, t), description = itemDescription(item, t)
  const source = item.sourceLabel || marketplaceCategoryLabel(inferMarketplaceCategory(item), t)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/18 px-4 py-8 backdrop-blur-[1px]" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[88vh] w-full max-w-[760px] flex-col overflow-hidden rounded-[22px] border border-ds-border bg-ds-card shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 px-6 pt-6">
          <div className="flex min-w-0 items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-ds-border bg-ds-subtle text-ds-ink shadow-sm"><span className="text-[18px] font-semibold">{title.slice(0, 1).toUpperCase()}</span></div>
            <div className="min-w-0 pt-1">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1"><h2 className="truncate text-[24px] font-semibold leading-tight text-ds-ink">{title}</h2><span className="text-[20px] font-medium text-ds-faint">Skill</span></div>
              {description ? <p className="mt-2 max-w-[620px] text-[16px] leading-7 text-ds-muted">{description}</p> : null}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${SOURCE_TONE[item.statusTone ?? 'default']}`}>{source}</span>
                <span className="rounded-md border border-ds-border-muted bg-ds-subtle px-2 py-0.5 text-[11.5px] font-medium tracking-[-0.006em] text-ds-muted">/skill:{item.id}</span>
              </div>
            </div>
          </div>
          <div data-control-hover-root className="flex shrink-0 items-center gap-2">
            <button type="button" data-control-hover-ignore onClick={installed ? undefined : onAdd} disabled={installed || busy} title={installed ? t('pluginAdded') : t('pluginAdd')} className={`relative h-7 w-[48px] rounded-full transition ${installed ? 'bg-accent' : 'bg-ds-subtle hover:bg-ds-hover'} disabled:cursor-default`}>
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow-sm transition ${installed ? 'left-[22px]' : 'left-1'}`} />
              {busy ? <Loader2 className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 animate-spin text-ds-ink" /> : null}
            </button>
            <button type="button" onClick={onOpenLocation} title={t('pluginSkillPreviewOpenLocation')} className="flex h-9 w-9 items-center justify-center rounded-xl text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"><MoreHorizontal className="h-4 w-4" strokeWidth={1.8} /></button>
            <button type="button" onClick={onClose} title={t('pluginSkillPreviewClose')} className="flex h-9 w-9 items-center justify-center rounded-xl text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"><X className="h-4 w-4" strokeWidth={1.9} /></button>
          </div>
        </div>
        <div className="mx-6 mt-6 min-h-0 flex-1 overflow-y-auto rounded-2xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_40%,transparent)] px-5 py-4">
          {loading ? <div className="flex items-center gap-2 py-8 text-[13px] text-ds-muted"><Loader2 className="h-4 w-4 animate-spin" />{t('pluginSkillPreviewLoading')}</div> : <AssistantMarkdown text={markdown || t('pluginSkillPreviewEmpty')} streaming={false} className="ds-markdown ds-chat-answer max-w-none break-words text-[14px] leading-6 text-ds-ink" />}
          {error ? <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700 dark:border-red-900/60 dark:bg-red-950/20 dark:text-red-300">{error}</div> : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
          <button type="button" onClick={onOpenLocation} className="inline-flex h-10 items-center gap-2 rounded-xl bg-red-50 px-3 text-[13px] font-semibold text-red-600 transition hover:bg-red-100 dark:bg-red-950/20 dark:text-red-300 dark:hover:bg-red-950/35"><ExternalLink className="h-4 w-4" strokeWidth={1.8} />{t('pluginSkillPreviewOpenLocation')}</button>
          <div data-control-hover-root className="flex items-center gap-2">
            {!installed ? <button type="button" onClick={onAdd} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl border border-ds-border bg-ds-card px-3 text-[13px] font-semibold text-ds-ink shadow-sm transition hover:bg-ds-hover disabled:cursor-not-allowed disabled:opacity-60">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}{t('pluginAdd')}</button> : null}
            <button type="button" onClick={onTry} className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--ds-text)] px-4 text-[13px] font-semibold text-[var(--ds-bg-main)] shadow-sm transition hover:opacity-90"><PlayCircle className="h-4 w-4" strokeWidth={1.8} />{t('pluginSkillPreviewTry')}</button>
            <button type="button" onClick={onCopy} title={t('pluginSkillPreviewCopyCommand')} className="flex h-10 w-10 items-center justify-center rounded-xl border border-ds-border bg-ds-card text-ds-muted shadow-sm transition hover:bg-ds-hover hover:text-ds-ink"><Copy className="h-4 w-4" strokeWidth={1.8} /></button>
          </div>
        </div>
      </section>
    </div>
  )
}
