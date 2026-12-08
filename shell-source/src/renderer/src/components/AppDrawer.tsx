import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Briefcase, Clock3, FileText, Pin, PinOff, Puzzle, Scale, Search, ShieldCheck, Sparkles, X } from 'lucide-react'
import { useSlotEntries } from '../slots/SlotOutlet'
import { readBrowserStorageItem, removeBrowserStorageItem, writeBrowserStorageItem } from '../lib/browser-storage'

/**
 * #155 U6 应用抽屉（32rem 覆盖第二列；窄屏覆盖主区）。
 * - 顶部 36px「搜索应用」：按显示名与常用叫法筛选；方向键选项、回车打开、
 *   Esc 关闭；中文输入法组字（isComposing）期间回车/Esc 交还输入法。
 * - 常用项：固定（≤6，用户排序持久）+ 最近（≤6，按打开时间倒序），重复项
 *   优先保留在固定组，空组省去标题。
 * - 分类八域：仅显示有可用入口的组；插件页经既有 sidebar.pages 槽（不新立
 *   注册面，DSH 铁律 1）。
 */

const PINNED_KEY = 'juscite.appDrawer.pinned'
const RECENT_KEY = 'juscite.appDrawer.recent'
const MAX_PINNED = 6
const MAX_RECENT = 6

export type AppDrawerEntry = {
  /** 稳定 id（内置页路由或插件 decl.key）。 */
  id: string
  label: string
  category: AppCategory
  enabled: boolean
  disabledHint?: string
  open: () => void
}

export type AppCategory =
  | 'cases'
  | 'documents'
  | 'research'
  | 'deadlines'
  | 'materials'
  | 'knowledge'
  | 'desktop'
  | 'proactive'

export const CATEGORY_LABELS: Record<AppCategory, string> = {
  documents: '文书作业',
  cases: '案件作业',
  research: '法规作业',
  deadlines: '期限与费用',
  materials: '材料与合规',
  knowledge: '对话资产',
  desktop: '桌面体验与入口',
  proactive: '主动服务'
}

const CATEGORY_ICONS: Record<AppCategory, typeof Briefcase> = {
  cases: Briefcase,
  documents: FileText,
  research: Scale,
  deadlines: Clock3,
  materials: ShieldCheck,
  knowledge: Sparkles,
  desktop: Puzzle,
  proactive: Sparkles
}

function readIdList(key: string): string[] {
  const raw = readBrowserStorageItem(key)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function persistIdList(key: string, ids: string[]): void {
  if (ids.length === 0) removeBrowserStorageItem(key)
  else writeBrowserStorageItem(key, JSON.stringify(ids))
}

/** 常用叫法别名（搜索「算利息」命中「金额计算」类入口）。 */
const SEARCH_ALIASES: ReadonlyArray<{ pattern: RegExp; category: AppCategory }> = [
  { pattern: /利息|算钱|计算|金额/, category: 'deadlines' },
  { pattern: /文书|合同|起诉|函/, category: 'documents' },
  { pattern: /法条|法规|检索|查法/, category: 'research' },
  { pattern: /脱敏|证据|材料|原件/, category: 'materials' },
  { pattern: /巡检|期限|日程|提醒/, category: 'proactive' },
  { pattern: /知识|蒸馏|库/, category: 'knowledge' }
]

function entryMatchesQuery(entry: AppDrawerEntry, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (entry.label.toLowerCase().includes(q)) return true
  return SEARCH_ALIASES.some(
    (alias) => alias.category === entry.category && alias.pattern.test(q)
  )
}

type Props = {
  open: boolean
  entries: AppDrawerEntry[]
  onClose: () => void
  onOpenPluginPage?: (key: string) => void
}

export function AppDrawer({ open, entries, onClose, onOpenPluginPage }: Props): ReactElement | null {
  const { t } = useTranslation('common')
  const [query, setQuery] = useState('')
  const [pinned, setPinned] = useState<string[]>(() => readIdList(PINNED_KEY))
  const [recent, setRecent] = useState<string[]>(() => readIdList(RECENT_KEY))
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const pluginPages = useSlotEntries('sidebar.pages')

  // 关闭时复位搜索（下次打开从空态开始）。
  useEffect(() => {
    if (open) {
      setActiveIndex(0)
      // 聚焦后可直接打字（v3 搜索行规范）。
      const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 30)
      return () => window.clearTimeout(focusTimer)
    }
    setQuery('')
  }, [open])

  const allEntries = useMemo(() => {
    // 插件页入口（sidebar.pages 槽）并入抽屉清单：label 取 decl 声明。
    const pluginEntries: AppDrawerEntry[] = pluginPages.filter(entry => !entry.decl.settingsTab).map((slotEntry) => {
      let label = String(slotEntry.decl.id)
      try {
        label = typeof slotEntry.decl.label === 'function' ? slotEntry.decl.label() : (slotEntry.decl.label ?? label)
      } catch {
        label = String(slotEntry.decl.id)
      }
      return {
        id: `plugin:${slotEntry.decl.key ?? slotEntry.decl.id}`,
        label,
        category: Object.hasOwn(CATEGORY_LABELS, slotEntry.decl.category ?? '') ? slotEntry.decl.category as AppCategory : 'knowledge',
        enabled: Boolean(onOpenPluginPage),
        open: () => onOpenPluginPage?.(slotEntry.decl.key ?? slotEntry.decl.id)
      }
    })
    return [...entries, ...pluginEntries]
  }, [entries, pluginPages, onOpenPluginPage])

  const filtered = useMemo(() => {
    return allEntries.filter((entry) => entry.enabled && entryMatchesQuery(entry, query))
  }, [allEntries, query])

  const pinnedEntries = useMemo(
    () => pinned.map((id) => allEntries.find((entry) => entry.id === id)).filter((entry): entry is AppDrawerEntry => Boolean(entry) && entryMatchesQuery(entry as AppDrawerEntry, query)).slice(0, MAX_PINNED),
    [allEntries, pinned, query]
  )
  const recentEntries = useMemo(
    () =>
      recent
        .filter((id) => !pinned.includes(id))
        .map((id) => allEntries.find((entry) => entry.id === id))
        .filter((entry): entry is AppDrawerEntry => Boolean(entry))
        .filter((entry) => entryMatchesQuery(entry, query))
        .slice(0, MAX_RECENT),
    [allEntries, pinned, query, recent]
  )
  const categorized = useMemo(() => {
    const pinnedIds = new Set(pinnedEntries.map((entry) => entry.id))
    const recentIds = new Set(recentEntries.map((entry) => entry.id))
    const rest = filtered.filter((entry) => !pinnedIds.has(entry.id) && !recentIds.has(entry.id))
    const groups = new Map<AppCategory, AppDrawerEntry[]>()
    for (const entry of rest) {
      const list = groups.get(entry.category) ?? []
      list.push(entry)
      groups.set(entry.category, list)
    }
    return (Object.keys(CATEGORY_LABELS) as AppCategory[]).filter(category => groups.has(category)).map(category => [category, groups.get(category)!] as const)
  }, [categorizedKey(filtered, pinnedEntries, recentEntries), filtered, pinnedEntries, recentEntries])

  const flatList = useMemo(
    () => [...pinnedEntries, ...recentEntries, ...categorized.flatMap(([, list]) => list)],
    [pinnedEntries, recentEntries, categorized]
  )

  if (!open) return null

  const openEntry = (entry: AppDrawerEntry): void => {
    const nextRecent = [entry.id, ...recent.filter((id) => id !== entry.id)].slice(0, 12)
    setRecent(nextRecent)
    persistIdList(RECENT_KEY, nextRecent)
    entry.open()
    onClose()
  }

  const togglePin = (entry: AppDrawerEntry): void => {
    const next = pinned.includes(entry.id)
      ? pinned.filter((id) => id !== entry.id)
      : [...pinned, entry.id].slice(-MAX_PINNED * 2)
    setPinned(next)
    persistIdList(PINNED_KEY, next)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    // 中文输入法组字期间回车/Esc 交还输入法（v3 键盘规范）。
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, Math.max(flatList.length - 1, 0)))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const target = flatList[activeIndex]
      if (target) openEntry(target)
    }
  }

  const renderRow = (entry: AppDrawerEntry, index: number, section: 'pinned' | 'recent' | 'category'): ReactElement => {
    const active = index === activeIndex
    const Icon = CATEGORY_ICONS[entry.category]
    return (
      <div
        key={`${section}:${entry.id}`}
        role="option"
        aria-selected={active}
        data-app-drawer-row={entry.id}
        tabIndex={-1}
        onMouseEnter={() => setActiveIndex(index)}
        onClick={() => openEntry(entry)}
        className={`group/row flex min-h-[32px] cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1 text-[13px] transition-colors duration-150 ${
          active ? 'bg-[color-mix(in_srgb,var(--ds-text)_8%,transparent)] text-ds-ink' : 'text-ds-muted hover:bg-ds-hover'
        }`}
      >
        <Icon className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.7} />
        <span className="min-w-0 flex-1 truncate">{entry.label}</span>
        <span className="shrink-0 text-[11px] text-ds-faint">{CATEGORY_LABELS[entry.category]}</span>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            togglePin(entry)
          }}
          aria-label={pinned.includes(entry.id) ? t('appDrawerUnpin') : t('appDrawerPin')}
          title={pinned.includes(entry.id) ? t('appDrawerUnpin') : t('appDrawerPin')}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ds-faint opacity-0 transition group-hover/row:opacity-100 focus-visible:opacity-100"
        >
          {pinned.includes(entry.id) ? (
            <PinOff className="h-3.5 w-3.5" strokeWidth={1.7} />
          ) : (
            <Pin className="h-3.5 w-3.5" strokeWidth={1.7} />
          )}
        </button>
      </div>
    )
  }

  let renderIndex = -1

  return (
    <div
      className="ds-no-drag absolute inset-y-0 left-0 z-40 flex w-[32rem] max-w-[calc(100vw-48px)] flex-col border-r border-ds-border bg-ds-sidebar shadow-[0_4px_6px_-1px_rgb(0_0_0/10%),0_2px_4px_-2px_rgb(0_0_0/10%)]"
      role="dialog"
      aria-label={t('railApps')}
      data-u6-app-drawer="true"
      onKeyDown={onKeyDown}
    >
      <div className="flex items-center gap-2 border-b border-ds-border-muted px-3 py-2.5">
        <Search className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActiveIndex(0)
          }}
          placeholder={t('appDrawerSearch')}
          aria-label={t('appDrawerSearch')}
          className="h-9 min-w-0 flex-1 bg-transparent text-[14px] text-ds-ink outline-none placeholder:text-ds-faint"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label={t('appDrawerClose')}
          title={t('appDrawerClose')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
        >
          <X className="h-4 w-4" strokeWidth={1.8} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-1.5 py-1.5" role="listbox" aria-label={t('appDrawerSearch')}>
        {flatList.length === 0 ? (
          <div className="px-4 py-10 text-center text-[12.5px] leading-6 text-ds-faint">
            {query ? t('appDrawerNoResults') : t('appDrawerEmpty')}
          </div>
        ) : (
          <>
            {pinnedEntries.length > 0 ? (
              <div className="mb-2">
                <div className="px-2 py-1 text-[11px] font-medium text-ds-faint">{t('appDrawerPinned')}</div>
                {pinnedEntries.map((entry) => {
                  renderIndex += 1
                  return renderRow(entry, renderIndex, 'pinned')
                })}
              </div>
            ) : null}
            {recentEntries.length > 0 ? (
              <div className="mb-2">
                <div className="px-2 py-1 text-[11px] font-medium text-ds-faint">{t('appDrawerRecent')}</div>
                {recentEntries.map((entry) => {
                  renderIndex += 1
                  return renderRow(entry, renderIndex, 'recent')
                })}
              </div>
            ) : null}
            {categorized.map(([category, list]) => (
              <div key={category} className="mb-2">
                <div className="px-2 py-1 text-[11px] font-medium text-ds-faint">{CATEGORY_LABELS[category]}</div>
                {list.map((entry) => {
                  renderIndex += 1
                  return renderRow(entry, renderIndex, 'category')
                })}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

/** categorized useMemo 依赖键（扁平清单身份稳定化——防每次渲染重算分组）。 */
function categorizedKey(
  filtered: AppDrawerEntry[],
  pinnedEntries: AppDrawerEntry[],
  recentEntries: AppDrawerEntry[]
): string {
  return `${filtered.map((entry) => entry.id).join(',')}|${pinnedEntries.map((entry) => entry.id).join(',')}|${recentEntries.map((entry) => entry.id).join(',')}`
}
