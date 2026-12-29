import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Search, X } from 'lucide-react'
import { useChatStore } from '../store/chat-store'

export type CommandPaletteItem = {
  id: string
  label: string
  description: string
  keywords: string[]
  shortcut?: string
  run: () => void
}

export const COMMAND_PALETTE_OPEN_EVENT = 'juscite:open-command-palette'

function hasOtherOpenModal(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]:not([data-command-palette])') !== null
}

export function buildCommandPaletteItems(): CommandPaletteItem[] {
  const s = useChatStore.getState()
  return [
    { id: 'new-chat', label: '新建对话 / 开始办案', description: '开启一个新的案件或对话会话', keywords: ['chat', 'case', 'new', '办案', '对话', '新建'], shortcut: 'Ctrl+N', run: () => { void s.createThread({ forceNew: true }) } },
    { id: 'doc-writing', label: '起草文书', description: '打开文书起草与模板工作区', keywords: ['doc', 'write', 'draft', '文书', '起草', '模板'], run: () => s.openDocumentWriting() },
    { id: 'legal-research', label: '查法规与案例', description: '打开法规检索与类案研究面板', keywords: ['law', 'research', 'statute', '法规', '案例', '检索'], run: () => s.openLegalResearch() },
    { id: 'desensitize', label: '本地脱敏', description: '在本机对文书或案卷材料进行脱敏处理', keywords: ['privacy', 'redact', '脱敏', '隐私'], run: () => s.setRoute('desensitize') },
    { id: 'data-compliance', label: '数据合规', description: '打开数据合规检查工作区', keywords: ['compliance', '合规', '审查'], run: () => s.setRoute('dataCompliance') },
    { id: 'schedule', label: '日程与任务', description: '查看或新建开庭、期限与待办日程', keywords: ['schedule', 'calendar', 'task', '日程', '期限', '任务'], run: () => s.openSchedule() },
    { id: 'side-chat', label: '新建侧栏对话', description: '在右侧打开一条独立并行问答', keywords: ['side', '侧栏', '并行'], run: () => s.openSideConversationDraft() },
    { id: 'workspace', label: '切换工作区目录', description: '选择案件或文书所在本地文件夹', keywords: ['workspace', 'folder', '工作区', '目录'], shortcut: 'Ctrl+O', run: () => { void s.chooseWorkspace() } },
    { id: 'plugins', label: '外部工具与技能', description: '管理本地技能与已挂载扩展', keywords: ['plugin', 'skill', '插件', '技能'], run: () => s.openPlugins('chat') },
    { id: 'settings-model', label: '模型网关设置', description: '配置模型服务商、密钥与外部数据源', keywords: ['model', 'gateway', 'mcp', '模型', '网关', '密钥'], run: () => s.openSettings('mcp') },
    { id: 'settings-general', label: '打开设置', description: '调整外观、离线隐私保护与通用选项', keywords: ['settings', 'appearance', '设置', '外观'], shortcut: 'Ctrl+,', run: () => s.openSettings('general') },
    { id: 'settings-shortcuts', label: '快捷键设置', description: '查看或自定义键盘快捷键', keywords: ['shortcut', 'keyboard', 'help', '快捷键', '键盘', '帮助'], shortcut: 'Ctrl+/', run: () => s.openSettings('shortcuts') }
  ]
}

export function filterCommandPaletteItems(items: CommandPaletteItem[], rawQuery: string): CommandPaletteItem[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return items
  const tokens = query.split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const haystack = `${item.label} ${item.description} ${item.keywords.join(' ')}`.toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

function CommandPaletteList({ items, activeIndex, onSelect, onHover }: {
  items: CommandPaletteItem[]
  activeIndex: number
  onSelect: (item: CommandPaletteItem) => void
  onHover: (index: number) => void
}): ReactElement {
  if (items.length === 0) return <p className="px-4 py-8 text-center text-[13px] text-ds-muted">未找到匹配的功能入口</p>
  return (
    <ul id="command-palette-listbox" role="listbox" aria-label="可用命令" className="max-h-[340px] overflow-y-auto p-1.5">
      {items.map((item, index) => (
        <li key={item.id} role="presentation">
          <button
            id={`command-palette-option-${item.id}`}
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            onMouseEnter={() => onHover(index)}
            onClick={() => onSelect(item)}
            className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition ${index === activeIndex ? 'bg-ds-subtle text-ds-ink' : 'text-ds-ink hover:bg-ds-hover'}`}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium" title={item.label}>{item.label}</span>
              <span className="mt-0.5 block truncate text-[12px] text-ds-muted" title={item.description}>{item.description}</span>
            </span>
            {item.shortcut ? <kbd className="shrink-0 rounded-md border border-ds-border bg-ds-card px-1.5 py-0.5 font-mono text-[11px] text-ds-muted">{item.shortcut}</kbd> : null}
          </button>
        </li>
      ))}
    </ul>
  )
}

function useCommandPaletteState(initialOpen: boolean, inputRef: RefObject<HTMLInputElement | null>) {
  const [open, setOpen] = useState(initialOpen)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const previousFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const openPalette = (): void => {
      if (hasOtherOpenModal()) return
      previousFocusRef.current = document.activeElement as HTMLElement | null
      setQuery(''); setActiveIndex(0); setOpen(true)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        if (hasOtherOpenModal()) return
        event.preventDefault()
        if (open) setOpen(false)
        else openPalette()
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === '/') {
        if (hasOtherOpenModal()) return
        event.preventDefault()
        useChatStore.getState().openSettings('shortcuts')
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, openPalette)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, openPalette)
    }
  }, [open])

  useEffect(() => {
    if (open) { inputRef.current?.focus(); return }
    if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus()
  }, [open, inputRef])

  useEffect(() => { setActiveIndex(0) }, [query])
  return { open, setOpen, query, setQuery, activeIndex, setActiveIndex }
}

function CommandPaletteDialog({
  inputRef, query, setQuery, filtered, activeIndex, setActiveIndex, onClose, onExecute
}: {
  inputRef: RefObject<HTMLInputElement | null>
  query: string
  setQuery: (q: string) => void
  filtered: CommandPaletteItem[]
  activeIndex: number
  setActiveIndex: (fn: number | ((i: number) => number)) => void
  onClose: () => void
  onExecute: (item: CommandPaletteItem | undefined) => void
}): ReactElement {
  const dialogRef = useRef<HTMLDivElement>(null)
  const activeOption = filtered[activeIndex]
  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
    if (event.key === 'Tab') {
      const container = dialogRef.current
      if (!container) return
      const focusables = [...container.querySelectorAll<HTMLElement>(
        'input:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )].filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true')
      event.preventDefault()
      if (focusables.length === 0) return
      const active = document.activeElement as HTMLElement | null
      const currentIndex = active ? focusables.indexOf(active) : -1
      const nextIndex = event.shiftKey
        ? (currentIndex <= 0 ? focusables.length - 1 : currentIndex - 1)
        : (currentIndex < 0 || currentIndex >= focusables.length - 1 ? 0 : currentIndex + 1)
      focusables[nextIndex].focus()
      return
    }
    if (!filtered.length) return
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((i) => (i + 1) % filtered.length); return }
    if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length); return }
    if (event.key === 'Home') { event.preventDefault(); setActiveIndex(0); return }
    if (event.key === 'End') { event.preventDefault(); setActiveIndex(filtered.length - 1); return }
    if (event.key === 'Enter' && (event.target as HTMLElement | null)?.tagName !== 'BUTTON') {
      event.preventDefault(); onExecute(filtered[activeIndex])
    }
  }
  return (
    <div className="ds-no-drag fixed inset-0 z-[110] flex items-start justify-center bg-slate-950/35 px-4 pt-[12vh] backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="command-palette-title" data-command-palette="true" onKeyDown={onDialogKeyDown} className="w-full max-w-[540px] overflow-hidden rounded-2xl border border-ds-border bg-ds-card shadow-[0_26px_80px_rgba(15,23,42,0.28)]">
        <div className="flex items-center gap-2.5 border-b border-ds-border-muted px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-ds-muted" aria-hidden="true" />
          <label id="command-palette-title" htmlFor="command-palette-input" className="sr-only">命令面板</label>
          <input ref={inputRef} id="command-palette-input" type="text" role="combobox" aria-expanded="true" aria-controls="command-palette-listbox" aria-activedescendant={activeOption ? `command-palette-option-${activeOption.id}` : undefined} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索功能入口，如起草文书、查法规、脱敏、设置…" className="min-w-0 flex-1 bg-transparent py-1 text-[14px] text-ds-ink outline-none placeholder:text-ds-faint" />
          <button type="button" onClick={onClose} aria-label="关闭命令面板" title="关闭命令面板" className="rounded-lg p-1 text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink"><X className="h-4 w-4" strokeWidth={1.8} /></button>
        </div>
        <div role="status" aria-live="polite" className="sr-only">{filtered.length > 0 ? `找到 ${filtered.length} 个匹配功能` : '未找到匹配的功能入口'}</div>
        <CommandPaletteList items={filtered} activeIndex={activeIndex} onSelect={onExecute} onHover={setActiveIndex} />
        <div className="flex items-center justify-between border-t border-ds-border-muted px-3.5 py-2 text-[11.5px] text-ds-faint"><span>↑↓ 选择 · Enter 打开 · Esc 关闭</span><span>Ctrl+K</span></div>
      </div>
    </div>
  )
}

export function CommandPalette({ initialOpen = false }: { initialOpen?: boolean }): ReactElement | null {
  const inputRef = useRef<HTMLInputElement>(null)
  const state = useCommandPaletteState(initialOpen, inputRef)
  const items = useMemo(() => (state.open ? buildCommandPaletteItems() : []), [state.open])
  const filtered = useMemo(() => filterCommandPaletteItems(items, state.query), [items, state.query])
  if (!state.open || typeof document === 'undefined') return null
  return createPortal(
    <CommandPaletteDialog
      inputRef={inputRef}
      query={state.query}
      setQuery={state.setQuery}
      filtered={filtered}
      activeIndex={state.activeIndex}
      setActiveIndex={state.setActiveIndex}
      onClose={() => state.setOpen(false)}
      onExecute={(item) => { if (!item) return; state.setOpen(false); item.run() }}
    />,
    document.body
  )
}
