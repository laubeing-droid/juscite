import { useEffect, useRef, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, FolderPlus, GitFork, Loader2, MoreHorizontal, PencilLine, RotateCcw, Trash2 } from 'lucide-react'
import type { NormalizedThread } from '../../agent/types'
import { ThreadMarks } from './ThreadMarks'
import { useChatStore } from '../../store/chat-store'
import { formatRelativeTime } from '../../lib/format-relative-time'
import { SidebarIconButton, SidebarTreeRow } from '../sidebar/SidebarPrimitives'

export type TranslateFn = (k: string, opts?: Record<string, unknown>) => string
export type ThreadContextMenuState = { thread: NormalizedThread; x: number; y: number }
export type RenameThreadDialogState = { thread: NormalizedThread; value: string; submitting: boolean }

export function workspaceContextLabel(workspacePath: string, folderName: string): string {
  const parts = workspacePath.replace(/[/\\]+$/, '').split(/[/\\]/).filter(Boolean)
  if (parts.length < 2) return ''
  const parent = parts[parts.length - 2] ?? ''
  return parent && parent.toLowerCase() !== folderName.toLowerCase() ? parent : ''
}

function ThreadActivityDot({ running, unread, runningLabel, unreadLabel }: { running: boolean; unread: boolean; runningLabel: string; unreadLabel: string }): ReactElement | null {
  if (running) {
    return (
      <span role="status" aria-label={runningLabel} title={runningLabel} className="inline-flex shrink-0 items-center">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" strokeWidth={2} aria-hidden="true" />
        <span className="sr-only">{runningLabel}</span>
      </span>
    )
  }
  if (unread) {
    return (
      <span role="status" aria-label={unreadLabel} title={unreadLabel} className="inline-flex shrink-0 items-center">
        <span className="block h-2 w-2 rounded-full bg-accent shadow-[0_0_0_1px_color-mix(in_srgb,var(--ds-accent)_20%,transparent)]" aria-hidden="true" />
        <span className="sr-only">{unreadLabel}</span>
      </span>
    )
  }
  return null
}

type ThreadRowProps = {
  thread: NormalizedThread
  active: boolean
  deleting: boolean
  locale: string
  showRunning: boolean
  showUnread: boolean
  menuOpen?: boolean
  onSelect: () => void
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>) => void
  onOpenMenu?: (event: ReactMouseEvent<HTMLButtonElement>) => void
  onRename: () => void
  onArchive: () => void
  onDelete: () => void
  onRestore: () => void
}

export function ThreadRow({
  thread, active, deleting, locale, showRunning, showUnread, menuOpen = false,
  onSelect, onContextMenu, onOpenMenu, onRename, onArchive, onDelete, onRestore
}: ThreadRowProps): ReactElement {
  const { t } = useTranslation('common')
  const showUnreadDot = showUnread && !showRunning
  const archived = thread.archived === true
  const forked = Boolean(thread.forkedFromThreadId)
  const forkedFromTitle = thread.forkedFromTitle?.trim() ?? ''
  const forkLabel = forked ? (forkedFromTitle ? t('sidebarThreadForkedFrom', { title: forkedFromTitle }) : t('sidebarThreadForked')) : ''
  const updatedLabel = formatRelativeTime(thread.updatedAt, locale)
  const ariaLabel = [thread.title, updatedLabel, showRunning ? t('sidebarThreadRunning') : '', showUnreadDot ? t('sidebarThreadUnread') : '', forkLabel].filter(Boolean).join(' — ')

  return (
    <SidebarTreeRow
      active={active}
      actionsVisibility={deleting ? 'visible' : 'hidden'}
      actionsLayout="overlay"
      actions={
        <>
          {!deleting && <ThreadMarks key={thread.id} thread={thread} refresh={() => useChatStore.getState().refreshThreads()} />}
          {onOpenMenu ? (
            <SidebarIconButton onClick={onOpenMenu} disabled={deleting} title="更多操作" ariaLabel="更多操作" ariaHaspopup="menu" ariaExpanded={menuOpen} stopPropagation>
              <MoreHorizontal className="h-3 w-3" strokeWidth={1.9} />
            </SidebarIconButton>
          ) : null}
          <SidebarIconButton onClick={onRename} disabled={deleting} title={t('sidebarThreadRename')} ariaLabel={t('sidebarThreadRename')} stopPropagation><PencilLine className="h-3 w-3" strokeWidth={1.9} /></SidebarIconButton>
          <SidebarIconButton onClick={archived ? onRestore : onArchive} disabled={deleting} tone="accent" title={archived ? t('sidebarThreadRestore') : t('sidebarThreadArchive')} ariaLabel={archived ? t('sidebarThreadRestore') : t('sidebarThreadArchive')} stopPropagation>
            {deleting ? <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} /> : archived ? <RotateCcw className="h-3 w-3" strokeWidth={1.9} /> : <Archive className="h-3 w-3" strokeWidth={1.9} />}
          </SidebarIconButton>
          <SidebarIconButton onClick={onDelete} disabled={deleting} tone="danger" title={t('sidebarThreadDelete')} ariaLabel={t('sidebarThreadDelete')} stopPropagation><Trash2 className="h-3 w-3" strokeWidth={1.9} /></SidebarIconButton>
        </>
      }
      className="min-h-[34px]" buttonClassName="items-center gap-2 px-2.5 py-1.5" disabled={deleting}
      ariaLabel={ariaLabel} title={forkLabel ? `${thread.title}\n${forkLabel}` : thread.title} onClick={onSelect} onContextMenu={onContextMenu}
    >
      {forked ? <GitFork className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-accent' : 'text-[color-mix(in_srgb,var(--ds-text-faint)_90%,transparent)]'}`} strokeWidth={1.8} /> : null}
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span title={thread.title} className={`min-w-0 flex-1 truncate text-[13.5px] leading-5 ${showUnreadDot && !active ? 'font-semibold text-ds-ink' : 'text-ds-ink'}`}>
          {thread.attention?.marked && <span style={{ color: thread.attention.markColor }}>★ {thread.attention.markName} </span>}{thread.title}
        </span>
        {forked ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--ds-accent)_15%,transparent)] bg-[color-mix(in_srgb,var(--ds-accent)_8%,transparent)] px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-accent"><GitFork className="h-2.5 w-2.5" strokeWidth={1.8} />{t('sidebarThreadForkBadge')}</span> : null}
        <span className={`ml-auto flex shrink-0 items-center gap-1.5 transition ${deleting ? 'opacity-0' : 'group-hover:opacity-0 group-focus-within:opacity-0'}`}>
          <span className="shrink-0 text-right text-[12px] leading-4 text-ds-faint tabular-nums">{updatedLabel}</span>
          <ThreadActivityDot running={showRunning} unread={showUnreadDot} runningLabel={t('sidebarThreadRunning')} unreadLabel={t('sidebarThreadUnread')} />
        </span>
      </span>
    </SidebarTreeRow>
  )
}

export function ThreadRenameDialog({
  state, onClose, onValueChange, onSubmit, t
}: {
  state: RenameThreadDialogState
  onClose: () => void
  onValueChange: (value: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  t: TranslateFn
}): ReactElement {
  const nextTitle = state.value.trim()
  const canSubmit = Boolean(nextTitle) && nextTitle !== state.thread.title && !state.submitting

  useEffect(() => {
    if (state.submitting) return
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, state.submitting])

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="thread-rename-dialog-title" className="ds-no-drag fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/18 px-4 backdrop-blur-[2px] dark:bg-black/35" onMouseDown={onClose}>
      <form onSubmit={onSubmit} onMouseDown={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-[24px] border border-ds-border bg-ds-card p-5 shadow-[0_24px_72px_rgba(15,23,42,0.22)]">
        <h2 id="thread-rename-dialog-title" className="text-[18px] font-semibold tracking-[-0.035em] text-ds-ink">{t('sidebarThreadRename')}</h2>
        <p className="mt-2 text-[13px] leading-6 text-ds-muted">{t('sidebarThreadRenamePrompt')}</p>
        <input autoFocus aria-label={t('sidebarThreadRenamePrompt')} disabled={state.submitting} value={state.value} onChange={(e) => onValueChange(e.target.value)} onFocus={(e) => e.currentTarget.select()} className="mt-4 w-full rounded-xl border border-ds-border bg-[color-mix(in_srgb,var(--ds-bg-main)_65%,transparent)] px-3 py-2 text-[14px] text-ds-ink outline-none transition focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:ring-1 focus:ring-[color-mix(in_srgb,var(--ds-accent)_25%,transparent)] disabled:cursor-wait disabled:opacity-70" />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" disabled={state.submitting} onClick={onClose} className="rounded-xl border border-ds-border bg-ds-card px-3 py-2 text-[13px] font-medium text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink disabled:cursor-wait disabled:opacity-60">{t('cancel')}</button>
          <button type="submit" disabled={!canSubmit} className="rounded-xl bg-accent px-3 py-2 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55">{state.submitting ? t('loading') : t('confirm')}</button>
        </div>
      </form>
    </div>
  )
}

function ThreadContextMenuItem({ icon, label, disabled, danger = false, onClick }: { icon: ReactElement; label: string; disabled: boolean; danger?: boolean; onClick: () => void }): ReactElement {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} title={label} className={`flex min-h-[30px] w-full items-center gap-2 rounded-md px-2 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${danger ? 'text-red-600 hover:bg-red-500/10 dark:text-red-300' : 'text-ds-ink hover:bg-[var(--ds-sidebar-row-hover)]'}`}>
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-current opacity-80">{icon}</span>
      <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
    </button>
  )
}

export function ThreadContextMenu({
  state, busy, onClose, onRename, onArchive, onDelete, onRestore, t
}: {
  state: ThreadContextMenuState
  busy: boolean
  onClose: () => void
  onRename: () => void
  onArchive: () => void
  onDelete: () => void
  onRestore: () => void
  t: TranslateFn
}): ReactElement {
  const menuRef = useRef<HTMLDivElement>(null)
  const archived = state.thread.archived === true
  const run = (action: () => void): void => { onClose(); action() }

  useEffect(() => {
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')
    first?.focus()
  }, [state.thread.id])

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])]
    if (items.length === 0) return
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowDown') { event.preventDefault(); items[(idx + 1) % items.length]?.focus() }
    else if (event.key === 'ArrowUp') { event.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus() }
    else if (event.key === 'Home') { event.preventDefault(); items[0]?.focus() }
    else if (event.key === 'End') { event.preventDefault(); items[items.length - 1]?.focus() }
    else if (event.key === 'Escape') { event.preventDefault(); onClose() }
  }

  return (
    <div ref={menuRef} role="menu" aria-label={state.thread.title} onKeyDown={onMenuKeyDown} className="ds-thread-context-menu ds-no-drag fixed z-50 min-w-[168px] rounded-lg border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_98%,transparent)] p-1 text-[13px] text-ds-ink shadow-[0_16px_42px_rgba(15,23,42,0.16)] backdrop-blur-xl dark:bg-ds-card" style={{ left: state.x, top: state.y }} onPointerDown={(e) => e.stopPropagation()}>
      <ThreadContextMenuItem icon={<PencilLine className="h-3.5 w-3.5" strokeWidth={1.9} />} label={t('sidebarThreadRename')} disabled={busy} onClick={() => run(onRename)} />
      <ThreadContextMenuItem icon={archived ? <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.9} /> : <Archive className="h-3.5 w-3.5" strokeWidth={1.9} />} label={archived ? t('sidebarThreadRestore') : t('sidebarThreadArchive')} disabled={busy} onClick={() => run(archived ? onRestore : onArchive)} />
      <div className="my-1 h-px bg-ds-border-muted" />
      <ThreadContextMenuItem icon={<Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />} label={t('sidebarThreadDelete')} disabled={busy} danger onClick={() => run(onDelete)} />
    </div>
  )
}

export function SidebarEmpty({ runtimeReady, hasWorkspace, onPickWorkspace, t }: { runtimeReady: boolean; hasWorkspace: boolean; onPickWorkspace: () => void; t: TranslateFn }): ReactElement {
  if (!hasWorkspace && runtimeReady) {
    return (
      <button type="button" onClick={onPickWorkspace} className="mx-1 mt-1 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ds-muted transition hover:bg-[var(--ds-sidebar-row-hover)] hover:text-ds-ink">
        <FolderPlus className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{t('selectWorkspace')}</span>
      </button>
    )
  }
  return (
    <div className="mx-2 mt-2 rounded-lg px-2 py-2">
      <p className="text-[15px] font-medium text-ds-muted">{t('sidebarEmptyTitle')}</p>
      <p className="mt-1 text-[13px] leading-5 text-ds-faint">{runtimeReady ? t('sidebarEmptySub') : t('sidebarEmptySubOffline')}</p>
    </div>
  )
}
