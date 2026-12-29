import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Briefcase, Clock3, FileText, Pin, PinOff, Puzzle, Scale, Search, ShieldCheck, Sparkles, X } from 'lucide-react'
import { useSlotEntries } from '../slots/SlotOutlet'
import { getPluginBootStatus, subscribePluginBootStatus, type PluginBootStatus } from '../slots/plugin-client-boot'
import { readBrowserStorageItem, removeBrowserStorageItem, writeBrowserStorageItem } from '../lib/browser-storage'

const PINNED_KEY = 'juscite.appDrawer.pinned', RECENT_KEY = 'juscite.appDrawer.recent', MAX_PINNED = 6, MAX_RECENT = 6

export type AppCategory = 'cases' | 'documents' | 'research' | 'deadlines' | 'materials' | 'knowledge' | 'desktop' | 'proactive'
export type AppDrawerEntry = { id: string; label: string; category: AppCategory; enabled: boolean; disabledHint?: string; open: () => void }

export const CATEGORY_LABELS: Record<AppCategory, string> = {
  documents: '文书作业', cases: '案件作业', research: '法规作业', deadlines: '期限与费用',
  materials: '材料与合规', knowledge: '对话资产', desktop: '桌面体验与入口', proactive: '主动服务'
}
const CATEGORY_ICONS: Record<AppCategory, typeof Briefcase> = {
  cases: Briefcase, documents: FileText, research: Scale, deadlines: Clock3,
  materials: ShieldCheck, knowledge: Sparkles, desktop: Puzzle, proactive: Sparkles
}
const SEARCH_ALIASES: ReadonlyArray<{ pattern: RegExp; category: AppCategory }> = [
  { pattern: /利息|算钱|计算|金额/, category: 'deadlines' }, { pattern: /文书|合同|起诉|函/, category: 'documents' },
  { pattern: /法条|法规|检索|查法/, category: 'research' }, { pattern: /脱敏|证据|材料|原件/, category: 'materials' },
  { pattern: /巡检|期限|日程|提醒/, category: 'proactive' }, { pattern: /知识|蒸馏|库/, category: 'knowledge' }
]

function readIdList(key: string): string[] {
  try { const p = JSON.parse(readBrowserStorageItem(key) || '[]') as unknown; return Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string') : [] }
  catch { return [] }
}
const persistIdList = (key: string, ids: string[]): void => { if (!ids.length) removeBrowserStorageItem(key); else writeBrowserStorageItem(key, JSON.stringify(ids)) }
const entryMatchesQuery = (entry: AppDrawerEntry, query: string): boolean => {
  const q = query.trim().toLowerCase()
  return !q || entry.label.toLowerCase().includes(q) || SEARCH_ALIASES.some((a) => a.category === entry.category && a.pattern.test(q))
}

function useAppDrawerEntries(entries: AppDrawerEntry[], query: string, pinned: string[], recent: string[], onOpenPluginPage?: (k: string) => void) {
  const rawPluginPages = useSlotEntries('sidebar.pages')
  const safeEntries = useMemo(() => (Array.isArray(entries) ? entries : []), [entries])
  const safePinned = useMemo(() => (Array.isArray(pinned) ? pinned : []), [pinned])
  const safeRecent = useMemo(() => (Array.isArray(recent) ? recent : []), [recent])
  const allEntries = useMemo(() => {
    const pluginPages = Array.isArray(rawPluginPages) ? rawPluginPages : []
    const pluginEntries: AppDrawerEntry[] = pluginPages.filter((e) => e?.decl && !e.decl.settingsTab).map((se) => {
      let label = String(se.decl.id)
      try { label = typeof se.decl.label === 'function' ? se.decl.label() : (se.decl.label ?? label) } catch { label = String(se.decl.id) }
      return {
        id: `plugin:${se.decl.key ?? se.decl.id}`, label,
        category: Object.hasOwn(CATEGORY_LABELS, se.decl.category ?? '') ? se.decl.category as AppCategory : 'knowledge',
        enabled: Boolean(onOpenPluginPage), open: () => onOpenPluginPage?.(se.decl.key ?? se.decl.id)
      }
    })
    return [...safeEntries, ...pluginEntries]
  }, [safeEntries, rawPluginPages, onOpenPluginPage])

  const filtered = useMemo(() => allEntries.filter((e) => e.enabled && entryMatchesQuery(e, query)), [allEntries, query])
  const pinnedEntries = useMemo(() => safePinned.map((id) => allEntries.find((e) => e.id === id)).filter((e): e is AppDrawerEntry => Boolean(e) && entryMatchesQuery(e!, query)).slice(0, MAX_PINNED), [allEntries, safePinned, query])
  const recentEntries = useMemo(() => safeRecent.filter((id) => !safePinned.includes(id)).map((id) => allEntries.find((e) => e.id === id)).filter((e): e is AppDrawerEntry => Boolean(e) && entryMatchesQuery(e!, query)).slice(0, MAX_RECENT), [allEntries, safePinned, query, safeRecent])
  const categorized = useMemo(() => {
    const used = new Set([...pinnedEntries, ...recentEntries].map((e) => e.id))
    const groups = new Map<AppCategory, AppDrawerEntry[]>()
    for (const e of filtered) if (!used.has(e.id)) groups.set(e.category, [...(groups.get(e.category) ?? []), e])
    return (Object.keys(CATEGORY_LABELS) as AppCategory[]).filter((c) => groups.has(c)).map((c) => [c, groups.get(c)!] as const)
  }, [filtered, pinnedEntries, recentEntries])
  const flatList = useMemo(() => [...pinnedEntries, ...recentEntries, ...(Array.isArray(categorized) ? categorized : []).flatMap(([, list]) => (Array.isArray(list) ? list : []))], [pinnedEntries, recentEntries, categorized])
  return { pinnedEntries, recentEntries, categorized, flatList }
}

function DrawerRow({ entry, active, isPinned, onHover, onOpen, onTogglePin, pinLabel }: {
  entry: AppDrawerEntry; active: boolean; isPinned: boolean; onHover: () => void; onOpen: () => void; onTogglePin: () => void; pinLabel: string
}): ReactElement {
  const Icon = CATEGORY_ICONS[entry.category]
  return (
    <div role="option" aria-selected={active} data-app-drawer-row={entry.id} tabIndex={-1} onMouseEnter={onHover} onClick={onOpen} className={`group/row flex min-h-[32px] cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1 text-[13px] transition-colors duration-150 ${active ? 'bg-[color-mix(in_srgb,var(--ds-text)_8%,transparent)] text-ds-ink' : 'text-ds-muted hover:bg-ds-hover'}`}>
      <Icon className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.7} />
      <span className="min-w-0 flex-1 truncate" title={entry.label}>{entry.label}</span>
      <span className="shrink-0 text-[11px] text-ds-faint">{CATEGORY_LABELS[entry.category]}</span>
      <button type="button" onClick={(e) => { e.stopPropagation(); onTogglePin() }} aria-label={pinLabel} title={pinLabel} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ds-faint opacity-0 transition group-hover/row:opacity-100 focus-visible:opacity-100">
        {isPinned ? <PinOff className="h-3.5 w-3.5" strokeWidth={1.7} /> : <Pin className="h-3.5 w-3.5" strokeWidth={1.7} />}
      </button>
    </div>
  )
}

export function AppDrawer({ open, entries, onClose, onOpenPluginPage, pluginBootStatus }: { open: boolean; entries: AppDrawerEntry[]; onClose: () => void; onOpenPluginPage?: (key: string) => void; pluginBootStatus?: PluginBootStatus }): ReactElement | null {
  const { t } = useTranslation('common')
  const subscribedBootStatus = useSyncExternalStore(subscribePluginBootStatus, getPluginBootStatus, () => 'idle' as PluginBootStatus)
  const effectiveBootStatus = pluginBootStatus ?? subscribedBootStatus
  const [query, setQuery] = useState(''), [pinned, setPinned] = useState<string[]>(() => readIdList(PINNED_KEY)), [recent, setRecent] = useState<string[]>(() => readIdList(RECENT_KEY)), [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const { pinnedEntries, recentEntries, categorized, flatList } = useAppDrawerEntries(entries, query, pinned, recent, onOpenPluginPage)

  useEffect(() => {
    if (!open) { setQuery(''); return }
    setActiveIndex(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [open])

  if (!open) return null
  const openEntry = (e: AppDrawerEntry): void => { const next = [e.id, ...recent.filter((id) => id !== e.id)].slice(0, 12); setRecent(next); persistIdList(RECENT_KEY, next); e.open(); onClose() }
  const togglePin = (e: AppDrawerEntry): void => { const next = pinned.includes(e.id) ? pinned.filter((id) => id !== e.id) : [...pinned, e.id].slice(-MAX_PINNED * 2); setPinned(next); persistIdList(PINNED_KEY, next) }
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex((i) => Math.min(i + 1, Math.max(flatList.length - 1, 0))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); const target = flatList[activeIndex]; if (target) openEntry(target) }
  }

  let idx = -1
  const sections: Array<{ key: string; title: string; list: AppDrawerEntry[] }> = [
    ...(pinnedEntries.length ? [{ key: 'pinned', title: t('appDrawerPinned'), list: pinnedEntries }] : []),
    ...(recentEntries.length ? [{ key: 'recent', title: t('appDrawerRecent'), list: recentEntries }] : []),
    ...categorized.map(([cat, list]) => ({ key: cat, title: CATEGORY_LABELS[cat], list }))
  ]

  return (
    <div id="app-drawer-dialog" className="ds-no-drag absolute inset-y-0 left-[48px] z-40 flex w-[32rem] max-w-[calc(100vw-96px)] flex-col border-r border-ds-border bg-ds-sidebar shadow-[0_4px_6px_-1px_rgb(0_0_0/10%),0_2px_4px_-2px_rgb(0_0_0/10%)]" role="dialog" aria-modal="false" aria-label={t('railApps')} data-u6-app-drawer="true" onKeyDown={onKeyDown}>
      <div className="flex items-center gap-2 border-b border-ds-border-muted px-3 py-2.5">
        <Search className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
        <input ref={inputRef} value={query} onChange={(e) => { setQuery(e.target.value); setActiveIndex(0) }} placeholder={t('appDrawerSearch')} aria-label={t('appDrawerSearch')} className="h-9 min-w-0 flex-1 bg-transparent text-[14px] text-ds-ink outline-none placeholder:text-ds-faint" />
        <button type="button" onClick={onClose} aria-label={t('appDrawerClose')} title={t('appDrawerClose')} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"><X className="h-4 w-4" strokeWidth={1.8} /></button>
      </div>
      {effectiveBootStatus === 'running' ? (
        <div role="status" aria-live="polite" data-plugin-boot-status="running" className="flex items-center gap-2 border-b border-ds-border-muted bg-ds-subtle/60 px-3 py-2 text-[12px] text-ds-muted">
          <span className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-ds-faint border-t-ds-ink" aria-hidden="true" />
          <span>正在加载扩展应用…</span>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto px-1.5 py-1.5" role="listbox" aria-label={t('appDrawerSearch')}>
        {!flatList.length ? <div className="px-4 py-10 text-center text-[12.5px] leading-6 text-ds-faint">{query ? t('appDrawerNoResults') : t('appDrawerEmpty')}</div> : sections.map((sec) => (
          <div key={sec.key} className="mb-2">
            <div className="px-2 py-1 text-[11px] font-medium text-ds-faint">{sec.title}</div>
            {sec.list.map((entry) => { const rowIdx = ++idx; const isPinned = pinned.includes(entry.id); return <DrawerRow key={`${sec.key}:${entry.id}`} entry={entry} active={rowIdx === activeIndex} isPinned={isPinned} onHover={() => setActiveIndex(rowIdx)} onOpen={() => openEntry(entry)} onTogglePin={() => togglePin(entry)} pinLabel={isPinned ? t('appDrawerUnpin') : t('appDrawerPin')} /> })}
          </div>
        ))}
      </div>
    </div>
  )
}
