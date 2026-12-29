import type { FormEvent, MouseEvent as ReactMouseEvent, ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { Archive, ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Plus, Search, Trash2 } from 'lucide-react'
import type { NormalizedThread } from '../../agent/types'
import { workspaceLabelFromPath } from '../../lib/workspace-label'
import {
  isClawWorkspacePath,
  isInternalDeepSeekGuiWorkspace,
  isInternalTemporaryWorkspace,
  normalizeWorkspaceRoot,
  workspaceRootIdentityKey
} from '../../lib/workspace-path'
import { SidebarIconButton, SidebarSearchField, SidebarTreeRow } from '../sidebar/SidebarPrimitives'
import {
  SidebarEmpty,
  ThreadContextMenu,
  ThreadRenameDialog,
  ThreadRow,
  workspaceContextLabel,
  type RenameThreadDialogState,
  type ThreadContextMenuState,
  type TranslateFn
} from './SidebarProjectsParts'

export { ThreadRenameDialog, type RenameThreadDialogState }
export type SidebarWorkspaceGroup = [workspacePath: string, threads: NormalizedThread[]]

type SidebarProjectsSectionProps = {
  threads: NormalizedThread[]
  activeView: 'chat' | 'write' | 'claw'
  activeThreadId: string | null
  runtimeReady: boolean
  searchQuery: string
  showArchived: boolean
  workspaceRoot: string
  workspaceRoots: string[]
  busy: boolean
  watchTurnCompletion: Record<string, boolean>
  unreadThreadIds: Record<string, boolean>
  locale: string
  onPickWorkspace: () => void
  onRemoveWorkspace: (workspacePath: string) => Promise<void>
  onCreateThreadInWorkspace: (workspacePath: string) => void
  onSelectThread: (threadId: string) => void
  onRenameThread: (threadId: string, title: string) => Promise<void>
  onArchiveThread: (threadId: string) => Promise<void>
  onDeleteThread: (threadId: string) => Promise<void>
  onRestoreThread: (threadId: string) => Promise<void>
  onSearchQueryChange: (query: string) => void
  onShowArchivedChange: (show: boolean) => void
  t: TranslateFn
}

const isHiddenWorkspace = (path: string): boolean =>
  isInternalTemporaryWorkspace(path) || isInternalDeepSeekGuiWorkspace(path) || isClawWorkspacePath(path)

export function buildSidebarWorkspaceGroups(options: {
  threads: NormalizedThread[]
  searchQuery: string
  showArchived: boolean
  workspaceRoot: string
  workspaceRoots: string[]
}): SidebarWorkspaceGroup[] {
  const map = new Map<string, { workspacePath: string; threads: NormalizedThread[] }>()
  const selectedWorkspace = normalizeWorkspaceRoot(options.workspaceRoot)
  const selectedKey = workspaceRootIdentityKey(selectedWorkspace)
  const query = options.searchQuery.trim().toLowerCase()

  const upsert = (workspacePath: string, threads: NormalizedThread[] = []): void => {
    const normalized = normalizeWorkspaceRoot(workspacePath)
    const key = workspaceRootIdentityKey(normalized)
    if (!key) return
    const existing = map.get(key)
    if (existing) {
      existing.threads.push(...threads)
      if (key === selectedKey && normalized === selectedWorkspace) existing.workspacePath = normalized
      return
    }
    map.set(key, { workspacePath: normalized, threads: [...threads] })
  }

  for (const th of options.threads) {
    if (isHiddenWorkspace(th.workspace ?? '') || (th.archived === true) !== options.showArchived) continue
    const key = normalizeWorkspaceRoot(th.workspace)
    if (!key) continue
    if (query && ![th.title, th.preview, key, workspaceLabelFromPath(key)].filter(Boolean).join('\n').toLowerCase().includes(query)) continue
    upsert(key, [th])
  }
  if (selectedWorkspace && !map.has(selectedKey)) upsert(selectedWorkspace)
  if (!query && !options.showArchived) {
    for (const wp of options.workspaceRoots) {
      const key = normalizeWorkspaceRoot(wp)
      if (key && !map.has(workspaceRootIdentityKey(key)) && !isHiddenWorkspace(key)) upsert(key)
    }
  }
  return Array.from(map.values()).map(({ workspacePath, threads }): SidebarWorkspaceGroup => [workspacePath, threads]).sort(([a], [b]) => {
    const aKey = workspaceRootIdentityKey(a), bKey = workspaceRootIdentityKey(b)
    if (aKey === selectedKey && bKey !== selectedKey) return -1
    if (bKey === selectedKey && aKey !== selectedKey) return 1
    return a.localeCompare(b)
  })
}

type SidebarWorkspaceGroupItemProps = {
  workspacePath: string; list: NormalizedThread[]; isCollapsed: boolean; workspaceExpanded: boolean
  activeView: 'chat' | 'write' | 'claw'; activeThreadId: string | null; busy: boolean; openMenuThreadId: string | null
  watchTurnCompletion: Record<string, boolean>; unreadThreadIds: Record<string, boolean>
  deletingThreadIds: Record<string, boolean>; locale: string; searchQuery: string; showArchived: boolean; t: TranslateFn
  onToggleCollapse: () => void; onToggleExpand: () => void; onCreateThread: () => void; onRemoveWorkspace: () => void
  onSelectThread: (id: string) => void; onOpenContextMenu: (e: ReactMouseEvent<HTMLDivElement>, th: NormalizedThread) => void
  onOpenButtonMenu: (e: ReactMouseEvent<HTMLButtonElement>, th: NormalizedThread) => void
  onRename: (th: NormalizedThread) => void; onArchive: (th: NormalizedThread) => void
  onDelete: (th: NormalizedThread) => void; onRestore: (th: NormalizedThread) => void
}

function SidebarWorkspaceGroupItem(p: SidebarWorkspaceGroupItemProps): ReactElement {
  const folderName = workspaceLabelFromPath(p.workspacePath)
  const workspaceContext = workspaceContextLabel(p.workspacePath, folderName)
  const sortedThreads = [...p.list].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const visibleThreads = p.workspaceExpanded ? sortedThreads : sortedThreads.slice(0, 5)
  const groupBodyId = `sidebar-ws-${encodeURIComponent(p.workspacePath).replace(/[^a-zA-Z0-9_-]/g, '').slice(-32)}`
  return (
    <div className="mb-2">
      <SidebarTreeRow title={p.workspacePath} ariaExpanded={!p.isCollapsed} ariaControls={groupBodyId} onClick={p.onToggleCollapse} className="min-h-[36px]" buttonClassName="items-center gap-2 px-2.5 py-2" actionsVisibility="hidden" actionsLayout="overlay" actions={
        <>
          <SidebarIconButton onClick={p.onCreateThread} title={p.t('sidebarWorkspaceNewThread')} ariaLabel={p.t('sidebarWorkspaceNewThread')} className="h-6 w-6" stopPropagation><Plus className="h-3.5 w-3.5" strokeWidth={1.9} /></SidebarIconButton>
          <SidebarIconButton onClick={p.onRemoveWorkspace} title={p.t('sidebarWorkspaceRemove')} ariaLabel={p.t('sidebarWorkspaceRemove')} tone="danger" className="h-6 w-6" stopPropagation><Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} /></SidebarIconButton>
        </>
      }>
        {p.isCollapsed ? <Folder className="h-4 w-4 shrink-0 text-ds-muted" strokeWidth={1.75} /> : <FolderOpen className="h-4 w-4 shrink-0 text-ds-muted" strokeWidth={1.75} />}
        <span className="min-w-0 flex-1 truncate" title={p.workspacePath}>{folderName}</span>
        {workspaceContext ? <span className="min-w-0 max-w-[42%] shrink truncate text-[12.5px] text-ds-faint transition group-hover:opacity-0 group-focus-within:opacity-0" title={workspaceContext}>{workspaceContext}</span> : null}
      </SidebarTreeRow>
      {!p.isCollapsed ? (
        <div id={groupBodyId} className="mt-1 space-y-[3px] pl-4">
          {sortedThreads.length === 0 ? (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
              <div className="text-[12.5px] leading-5 text-ds-faint">{p.searchQuery.trim() ? p.t('sidebarSearchEmpty') : p.showArchived ? p.t('sidebarArchiveEmpty') : p.t('sidebarWorkspaceEmpty')}</div>
              {!p.showArchived && !p.searchQuery.trim() ? <button type="button" onClick={p.onCreateThread} className="shrink-0 rounded-md px-2 py-1 text-[12px] font-medium text-ds-faint transition hover:bg-[var(--ds-sidebar-row-hover)] hover:text-ds-ink">{p.t('sidebarWorkspaceNewThread')}</button> : null}
            </div>
          ) : visibleThreads.map((thread) => (
            <ThreadRow key={thread.id} thread={thread} active={(p.activeView === 'chat' || p.activeView === 'write') && p.activeThreadId === thread.id} deleting={p.deletingThreadIds[thread.id] === true} locale={p.locale} showRunning={thread.status?.trim().toLowerCase() === 'running' || (p.activeThreadId === thread.id && p.busy) || p.watchTurnCompletion[thread.id] === true} showUnread={thread.attention?.unread ?? (p.unreadThreadIds[thread.id] === true && p.activeThreadId !== thread.id)} menuOpen={p.openMenuThreadId === thread.id} onSelect={() => p.onSelectThread(thread.id)} onContextMenu={(e) => p.onOpenContextMenu(e, thread)} onOpenMenu={(e) => p.onOpenButtonMenu(e, thread)} onRename={() => p.onRename(thread)} onArchive={() => p.onArchive(thread)} onDelete={() => p.onDelete(thread)} onRestore={() => p.onRestore(thread)} />
          ))}
          {sortedThreads.length > 5 ? <button type="button" onClick={p.onToggleExpand} className="ml-1 mt-1 rounded-md px-2.5 py-1.5 text-[12.5px] text-ds-faint transition hover:bg-[var(--ds-sidebar-row-hover)] hover:text-ds-ink">{p.workspaceExpanded ? p.t('sidebarWorkspaceShowLess') : p.t('sidebarWorkspaceShowMore', { count: sortedThreads.length - 5 })}</button> : null}
        </div>
      ) : null}
    </div>
  )
}

function useThreadMutations(
  onRenameThread: (id: string, title: string) => Promise<void>,
  onArchiveThread: (id: string) => Promise<void>,
  onDeleteThread: (id: string) => Promise<void>,
  onRestoreThread: (id: string) => Promise<void>,
  t: TranslateFn
) {
  const [deletingThreadIds, setDeletingThreadIds] = useState<Record<string, boolean>>({})
  const [renameThreadDialog, setRenameThreadDialog] = useState<RenameThreadDialogState | null>(null)
  const [lastArchived, setLastArchived] = useState<NormalizedThread | null>(null)
  const setThreadBusy = (id: string, active: boolean): void =>
    setDeletingThreadIds((prev) => { if (active) return { ...prev, [id]: true }; const next = { ...prev }; delete next[id]; return next })

  const runWithLock = async (thread: NormalizedThread, confirmKey: string | null, fn: (id: string) => Promise<void>, onSuccess?: () => void): Promise<void> => {
    const id = thread.id.trim()
    if (!id || deletingThreadIds[id]) return
    if (confirmKey && !window.confirm(t(confirmKey, { title: thread.title }))) return
    setThreadBusy(id, true)
    try { await fn(id); onSuccess?.() } finally { setThreadBusy(id, false) }
  }
  const openRenameThreadDialog = (thread: NormalizedThread): void => {
    const id = thread.id.trim()
    if (id && !deletingThreadIds[id]) setRenameThreadDialog({ thread, value: thread.title, submitting: false })
  }
  const submitRenameThreadDialog = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const dialog = renameThreadDialog
    if (!dialog || dialog.submitting) return
    const id = dialog.thread.id.trim(), nextTitle = dialog.value.trim()
    if (!id || deletingThreadIds[id] || !nextTitle) return
    if (nextTitle === dialog.thread.title) { setRenameThreadDialog(null); return }
    setThreadBusy(id, true)
    setRenameThreadDialog((c) => (c?.thread.id === id ? { ...c, value: nextTitle, submitting: true } : c))
    try { await onRenameThread(id, nextTitle); setRenameThreadDialog(null) }
    catch { setRenameThreadDialog((c) => (c?.thread.id === id ? { ...c, submitting: false } : c)) }
    finally { setThreadBusy(id, false) }
  }
  return {
    deletingThreadIds, renameThreadDialog, setRenameThreadDialog, openRenameThreadDialog, submitRenameThreadDialog,
    lastArchived, dismissUndo: () => setLastArchived(null),
    closeRenameThreadDialog: () => setRenameThreadDialog((c) => (c?.submitting ? c : null)),
    handleDeleteThread: (th: NormalizedThread) => void runWithLock(th, 'sidebarThreadDeleteConfirm', onDeleteThread),
    handleArchiveThread: (th: NormalizedThread) => void runWithLock(th, 'sidebarThreadArchiveConfirm', onArchiveThread, () => setLastArchived(th)),
    handleRestoreThread: (th: NormalizedThread) => void runWithLock(th, null, onRestoreThread, () => setLastArchived((cur) => (cur?.id === th.id ? null : cur)))
  }
}

export function SidebarProjectsSection(props: SidebarProjectsSectionProps): ReactElement {
  const { threads, activeView, activeThreadId, runtimeReady, searchQuery, showArchived, workspaceRoot, workspaceRoots, busy, watchTurnCompletion, unreadThreadIds, locale, onPickWorkspace, onRemoveWorkspace, onCreateThreadInWorkspace, onSelectThread, onRenameThread, onArchiveThread, onDeleteThread, onRestoreThread, onSearchQueryChange, onShowArchivedChange, t } = props
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Record<string, boolean>>({})
  const [searchOpen, setSearchOpen] = useState(false)
  const [threadContextMenu, setThreadContextMenu] = useState<ThreadContextMenuState | null>(null)
  const mut = useThreadMutations(onRenameThread, onArchiveThread, onDeleteThread, onRestoreThread, t)
  const groups = useMemo(() => buildSidebarWorkspaceGroups({ threads, searchQuery, showArchived, workspaceRoot, workspaceRoots }), [searchQuery, showArchived, threads, workspaceRoot, workspaceRoots])
  const searchVisible = searchOpen || searchQuery.trim().length > 0
  const allGroupsCollapsed = groups.length > 0 && groups.every(([wp]) => collapsed[wp] === true)

  useEffect(() => {
    if (!threadContextMenu) return
    const close = (): void => setThreadContextMenu(null)
    const onKeyDown = (e: KeyboardEvent): void => { if (e.key === 'Escape') close() }
    window.addEventListener('pointerdown', close); window.addEventListener('scroll', close, true); window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', onKeyDown) }
  }, [threadContextMenu])

  const openContextMenu = (e: ReactMouseEvent<HTMLDivElement>, thread: NormalizedThread): void => {
    e.preventDefault(); e.stopPropagation()
    setThreadContextMenu({ thread, x: Math.min(e.clientX, window.innerWidth - 180), y: Math.min(e.clientY, window.innerHeight - 150) })
  }
  const openButtonMenu = (e: ReactMouseEvent<HTMLButtonElement>, thread: NormalizedThread): void => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.min(rect.right, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 180)
    const y = Math.min(rect.bottom + 4, (typeof window !== 'undefined' ? window.innerHeight : 768) - 150)
    setThreadContextMenu({ thread, x: Math.max(8, x), y: Math.max(8, y) })
  }

  return (
    <div className="ds-no-drag flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-[38px] items-center justify-between px-2 pb-1.5 pt-3">
        <button type="button" onClick={() => setCollapsed(allGroupsCollapsed ? {} : Object.fromEntries(groups.map(([wp]) => [wp, true])))} className="flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] font-semibold text-ds-muted transition hover:bg-[var(--ds-sidebar-row-hover)] hover:text-ds-ink" title={t('sidebarProjects')} aria-label={t('sidebarProjects')} aria-expanded={!allGroupsCollapsed} aria-controls="sidebar-projects-list">
          <span className="truncate">{t('sidebarProjects')}</span>{allGroupsCollapsed ? <ChevronRight className="h-3 w-3 shrink-0" strokeWidth={2} /> : <ChevronDown className="h-3 w-3 shrink-0" strokeWidth={2} />}
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <SidebarIconButton onClick={() => setSearchOpen((o) => !o)} active={searchVisible} ariaExpanded={searchVisible} ariaControls="sidebar-thread-search" className="h-7 w-7" title={t('sidebarSearchThreads')} ariaLabel={t('sidebarSearchThreads')}><Search className="h-3.5 w-3.5" strokeWidth={1.85} /></SidebarIconButton>
          <SidebarIconButton onClick={() => onShowArchivedChange(!showArchived)} active={showArchived} className="h-7 w-7" title={showArchived ? t('sidebarShowActiveThreads') : t('sidebarShowArchivedThreads')} ariaLabel={showArchived ? t('sidebarShowActiveThreads') : t('sidebarShowArchivedThreads')}><Archive className="h-3.5 w-3.5" strokeWidth={1.85} /></SidebarIconButton>
          <SidebarIconButton onClick={onPickWorkspace} className="h-7 w-7" title={workspaceRoot ? t('changeWorkspace') : t('selectWorkspace')} ariaLabel={workspaceRoot ? t('changeWorkspace') : t('selectWorkspace')}><FolderPlus className="h-3.5 w-3.5" strokeWidth={1.75} /></SidebarIconButton>
        </div>
      </div>
      {searchVisible ? <div className="mb-2 flex items-center gap-1 px-2"><SidebarSearchField id="sidebar-thread-search" value={searchQuery} onChange={onSearchQueryChange} placeholder={t('sidebarSearchThreads')} clearLabel={t('clear')} /></div> : null}
      {mut.lastArchived ? (
        <div role="status" aria-live="polite" data-undo-archive-banner="true" className="mx-2 mb-2 flex items-center justify-between gap-2 rounded-lg border border-ds-border-muted bg-ds-subtle px-2.5 py-1.5 text-[12px] text-ds-muted">
          <span className="min-w-0 flex-1 truncate" title={mut.lastArchived.title}>已归档「{mut.lastArchived.title}」</span>
          <button type="button" onClick={() => mut.handleRestoreThread(mut.lastArchived!)} className="shrink-0 rounded px-1.5 py-0.5 font-medium text-accent hover:bg-ds-hover">撤销</button>
        </div>
      ) : null}
      <div id="sidebar-projects-list" className="min-h-0 flex-1 overflow-y-auto px-1 pb-2 pt-0.5">
        {groups.length === 0 ? <SidebarEmpty runtimeReady={runtimeReady} hasWorkspace={!!workspaceRoot} onPickWorkspace={onPickWorkspace} t={t} /> : null}
        {groups.map(([workspacePath, list]) => (
          <SidebarWorkspaceGroupItem key={workspacePath} workspacePath={workspacePath} list={list} isCollapsed={collapsed[workspacePath] === true} workspaceExpanded={expandedWorkspaces[workspacePath] === true} activeView={activeView} activeThreadId={activeThreadId} busy={busy} openMenuThreadId={threadContextMenu?.thread.id ?? null} watchTurnCompletion={watchTurnCompletion} unreadThreadIds={unreadThreadIds} deletingThreadIds={mut.deletingThreadIds} locale={locale} searchQuery={searchQuery} showArchived={showArchived} t={t} onToggleCollapse={() => setCollapsed((c) => ({ ...c, [workspacePath]: !c[workspacePath] }))} onToggleExpand={() => setExpandedWorkspaces((c) => ({ ...c, [workspacePath]: !c[workspacePath] }))} onCreateThread={() => onCreateThreadInWorkspace(workspacePath)} onRemoveWorkspace={() => { if (window.confirm(t('sidebarWorkspaceRemoveConfirm', { path: workspacePath }))) void onRemoveWorkspace(workspacePath) }} onSelectThread={onSelectThread} onOpenContextMenu={openContextMenu} onOpenButtonMenu={openButtonMenu} onRename={mut.openRenameThreadDialog} onArchive={mut.handleArchiveThread} onDelete={mut.handleDeleteThread} onRestore={mut.handleRestoreThread} />
        ))}
      </div>
      {threadContextMenu ? <ThreadContextMenu state={threadContextMenu} busy={mut.deletingThreadIds[threadContextMenu.thread.id] === true} onClose={() => setThreadContextMenu(null)} onRename={() => mut.openRenameThreadDialog(threadContextMenu.thread)} onArchive={() => mut.handleArchiveThread(threadContextMenu.thread)} onDelete={() => mut.handleDeleteThread(threadContextMenu.thread)} onRestore={() => mut.handleRestoreThread(threadContextMenu.thread)} t={t} /> : null}
      {mut.renameThreadDialog ? <ThreadRenameDialog state={mut.renameThreadDialog} onClose={mut.closeRenameThreadDialog} onValueChange={(value) => mut.setRenameThreadDialog((c) => (c ? { ...c, value } : c))} onSubmit={(e) => void mut.submitRenameThreadDialog(e)} t={t} /> : null}
    </div>
  )
}
