import type { MutableRefObject, ReactElement, RefObject } from 'react'
import type { TFunction } from 'i18next'
import {
  File as FileIcon, FileText, ListTodo, Loader2, MessageSquareQuote,
  PauseCircle, Pencil, PlayCircle, Target, Trash2, X
} from 'lucide-react'
import { formatComposerFileMentionToken, type ComposerFileReference } from '../../lib/composer-file-references'
import type { SlashCommand, SlashCommandId } from './floating-composer-commands'

type ActiveGoal = { objective: string; status: string }

function MenuToggleSwitch({ checked }: { checked: boolean }): ReactElement {
  return (
    <span
      role="switch"
      aria-checked={checked}
      className={`relative h-5 w-9 shrink-0 rounded-full ring-1 transition ${
        checked
          ? 'bg-accent ring-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] shadow-[inset_0_1px_0_rgba(255,255,255,0.24)]'
          : 'bg-ds-border-muted ring-ds-border-muted'
      }`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white ring-1 ring-black/5 transition ${
          checked ? 'translate-x-[17px]' : 'translate-x-0.5'
        } shadow-[0_1px_4px_rgba(15,23,42,0.28)]`}
      />
    </span>
  )
}

export function FcGoalBanner({
  goal, bannerLabel, elapsedLabel, onEdit, onToggleStatus, onClear, t
}: {
  goal: ActiveGoal; bannerLabel: string; elapsedLabel: string
  onEdit: () => void; onToggleStatus: () => void; onClear: () => void; t: TFunction
}): ReactElement {
  const active = goal.status === 'active'
  const btnCls = 'ds-no-drag flex h-7 w-7 items-center justify-center rounded-full text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink'
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-full z-20 mb-2 flex justify-center">
      <div className="pointer-events-auto flex min-h-11 w-full max-w-[46rem] items-center gap-2 rounded-full border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] px-3 py-1.5 text-ds-muted shadow-[0_12px_34px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:bg-[color-mix(in_srgb,var(--ds-surface-card)_90%,transparent)]">
        <Target className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.9} />
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] leading-5">
          <span className="shrink-0 font-semibold text-ds-ink">{bannerLabel}</span>
          <span className="min-w-0 truncate text-ds-muted">{goal.objective}</span>
          <span className="shrink-0 text-ds-faint">· {elapsedLabel}</span>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={onEdit} className={btnCls} aria-label={t('goalActionEdit')} title={t('goalActionEdit')}>
            <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
          <button
            type="button" onClick={onToggleStatus} className={btnCls}
            aria-label={active ? t('goalActionPause') : t('goalActionResume')}
            title={active ? t('goalActionPause') : t('goalActionResume')}
          >
            {active ? <PauseCircle className="h-3.5 w-3.5" strokeWidth={1.9} /> : <PlayCircle className="h-3.5 w-3.5" strokeWidth={1.9} />}
          </button>
          <button type="button" onClick={onClear} className={btnCls} aria-label={t('goalActionClear')} title={t('goalActionClear')}>
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
        </div>
      </div>
    </div>
  )
}

export function FcActionMenu({
  panelRef, attachmentUploadEnabled, canPickAttachment, hasPickHandler, attachmentUploadBusy,
  onAttachmentClick, quoteFaceEnabled, canOpenQuotePicker, onQuoteClick,
  canTogglePlanMode, planMode, onPlanClick, canOpenGoalPanel, goalMenuChecked, onGoalClick, t
}: {
  panelRef: RefObject<HTMLDivElement | null>
  attachmentUploadEnabled: boolean; canPickAttachment: boolean; hasPickHandler: boolean; attachmentUploadBusy: boolean
  onAttachmentClick: () => void; quoteFaceEnabled: boolean; canOpenQuotePicker: boolean; onQuoteClick: () => void
  canTogglePlanMode: boolean; planMode: boolean; onPlanClick: () => void
  canOpenGoalPanel: boolean; goalMenuChecked: boolean; onGoalClick: () => void; t: TFunction
}): ReactElement {
  const itemCls = 'ds-no-drag mx-1.5 flex h-8 w-[calc(100%_-_0.75rem)] items-center gap-2 rounded-[12px] px-3 text-left transition hover:bg-ds-hover hover:text-ds-ink disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-ds-muted'
  return (
    <div
      ref={panelRef}
      data-control-hover-root
      className="ds-composer-action-menu absolute bottom-12 left-1 z-40 w-48 overflow-hidden rounded-[18px] border border-ds-border bg-white py-1.5 text-[13px] text-ds-muted shadow-[0_18px_48px_rgba(15,23,42,0.16)] dark:bg-ds-card"
    >
      {attachmentUploadEnabled ? (
        <>
          <button type="button" disabled={!canPickAttachment || !hasPickHandler} onClick={onAttachmentClick} className={itemCls}>
            {attachmentUploadBusy
              ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" strokeWidth={1.9} />
              : <FileIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />}
            <span className="min-w-0 flex-1 truncate">{t('composerUploadFile')}</span>
          </button>
          <div className="my-1 h-px bg-[color-mix(in_srgb,var(--ds-border-muted)_70%,transparent)]" />
        </>
      ) : null}
      {quoteFaceEnabled ? (
        <button type="button" data-101-quote-menu-item disabled={!canOpenQuotePicker} onClick={onQuoteClick} className={itemCls}>
          <MessageSquareQuote className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
          <span className="min-w-0 flex-1 truncate">{t('quoteMenuItem')}</span>
        </button>
      ) : null}
      <button type="button" disabled={!canTogglePlanMode} onClick={onPlanClick} className={itemCls}>
        <ListTodo className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
        <span className="min-w-0 flex-1 truncate">{t('composerMenuPlanMode')}</span>
        <MenuToggleSwitch checked={planMode} />
      </button>
      <button type="button" disabled={!canOpenGoalPanel} onClick={onGoalClick} className={itemCls}>
        <Target className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
        <span className="min-w-0 flex-1 truncate">{t('composerMenuPursueGoal')}</span>
        <MenuToggleSwitch checked={goalMenuChecked} />
      </button>
    </div>
  )
}

export function FcSlashMenu({
  commands, highlightedId, listRef, itemRefs, onSelectIndex, onApply, t
}: {
  commands: SlashCommand[]; highlightedId: SlashCommandId | null
  listRef: RefObject<HTMLDivElement | null>
  itemRefs: MutableRefObject<Map<SlashCommandId, HTMLButtonElement>>
  onSelectIndex: (index: number) => void; onApply: (id: SlashCommandId) => void; t: TFunction
}): ReactElement {
  return (
    <div className="ds-card-strong absolute bottom-full left-1/2 z-30 mb-2 w-[calc(100%_-_1rem)] max-w-[760px] -translate-x-1/2 overflow-hidden rounded-[16px] p-1.5 shadow-[0_18px_46px_rgba(15,23,42,0.14)]">
      <div className="flex h-7 items-center px-2.5 text-[11.5px] font-semibold text-ds-muted">{t('slashCommandMenuTitle')}</div>
      {commands.length > 0 ? (
        <div ref={listRef} data-composer-suggestion-root className="flex max-h-[min(300px,calc(100vh-260px))] flex-col gap-0.5 overflow-y-auto pr-1">
          <span aria-hidden data-composer-suggestion-indicator />
          {commands.map((command, index) => {
            const active = highlightedId === command.id && !command.disabled
            return (
              <button
                key={command.id}
                ref={(node) => { if (node) itemRefs.current.set(command.id, node); else itemRefs.current.delete(command.id) }}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => { if (!command.disabled) onSelectIndex(index) }}
                onClick={() => onApply(command.id)}
                disabled={command.disabled}
                className={`flex min-h-[52px] w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  active ? 'text-ds-ink' : 'text-ds-muted hover:text-ds-ink disabled:hover:text-ds-muted'
                }`}
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] transition ${active ? 'bg-white text-accent shadow-sm dark:bg-ds-card' : 'bg-ds-hover text-ds-muted'}`}>
                  {command.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold leading-5 text-inherit">{command.title}</span>
                  <span className="mt-0.5 block truncate text-[12px] leading-4 text-ds-faint">{command.description}</span>
                </span>
                <span className="hidden min-w-[106px] shrink-0 flex-col items-end gap-1 sm:flex">
                  {command.typeLabel ? <span className="text-[10.5px] font-semibold leading-none text-ds-muted">{command.typeLabel}</span> : null}
                  <span className="max-w-[150px] truncate rounded-full border border-ds-border-muted px-2 py-0.5 text-[10.5px] font-semibold leading-4 text-ds-faint">
                    {command.badge ?? `/${command.id}`}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="rounded-[12px] border border-dashed border-ds-border-muted px-3 py-3 text-[12px] text-ds-faint">{t('slashCommandEmpty')}</div>
      )}
    </div>
  )
}

export function FcFileMentionMenu({
  suggestions, loading, highlightedPath, listRef, itemRefs, onSelectIndex, onApply, t
}: {
  suggestions: ComposerFileReference[]; loading: boolean; highlightedPath: string | null
  listRef: RefObject<HTMLDivElement | null>
  itemRefs: MutableRefObject<Map<string, HTMLButtonElement>>
  onSelectIndex: (index: number) => void; onApply: (ref: ComposerFileReference) => void; t: TFunction
}): ReactElement {
  return (
    <div className="ds-card-strong absolute bottom-full left-1/2 z-30 mb-2 w-[calc(100%_-_1rem)] max-w-[680px] -translate-x-1/2 overflow-hidden rounded-[16px] p-1.5 shadow-[0_18px_46px_rgba(15,23,42,0.14)]">
      <div className="flex h-7 items-center gap-2 px-2.5 text-[11.5px] font-semibold text-ds-muted">
        <FileText className="h-3.5 w-3.5 text-ds-faint" strokeWidth={1.9} />
        <span>{t('composerFileMentionMenuTitle')}</span>
        {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-ds-faint" strokeWidth={1.9} /> : null}
      </div>
      {suggestions.length > 0 ? (
        <div ref={listRef} data-composer-suggestion-root className="flex max-h-[min(280px,calc(100vh-260px))] flex-col gap-0.5 overflow-y-auto pr-1">
          <span aria-hidden data-composer-suggestion-indicator />
          {suggestions.map((reference, index) => {
            const active = highlightedPath === reference.relativePath
            return (
              <button
                key={reference.relativePath}
                ref={(node) => { if (node) itemRefs.current.set(reference.relativePath, node); else itemRefs.current.delete(reference.relativePath) }}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onSelectIndex(index)}
                onClick={() => onApply(reference)}
                className={`flex min-h-[46px] w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition ${active ? 'text-ds-ink' : 'text-ds-muted hover:text-ds-ink'}`}
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] transition ${active ? 'bg-white text-accent shadow-sm dark:bg-ds-card' : 'bg-ds-hover text-ds-muted'}`}>
                  <FileText className="h-4 w-4" strokeWidth={1.8} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold leading-5 text-inherit">{reference.name}</span>
                  <span className="mt-0.5 block truncate text-[12px] leading-4 text-ds-faint">{reference.relativePath}</span>
                </span>
                <span className="hidden max-w-[170px] shrink-0 truncate rounded-full border border-ds-border-muted px-2 py-0.5 text-[10.5px] font-semibold leading-4 text-ds-faint sm:block">
                  {formatComposerFileMentionToken(reference.relativePath)}
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="rounded-[12px] border border-dashed border-ds-border-muted px-3 py-3 text-[12px] text-ds-faint">
          {loading ? t('composerFileMentionLoading') : t('composerFileMentionEmpty')}
        </div>
      )}
    </div>
  )
}

export function FcGoalPanel({
  panelRef, goal, canSetDraft, onSetDraft, onSetStatus, onClear, onClose, t
}: {
  panelRef: RefObject<HTMLDivElement | null>; goal: ActiveGoal | null; canSetDraft: boolean
  onSetDraft: () => void; onSetStatus: (status: 'active' | 'paused') => void; onClear: () => void; onClose: () => void; t: TFunction
}): ReactElement {
  const iconBtnCls = 'inline-flex h-8 w-8 items-center justify-center rounded-full border border-ds-border bg-ds-card text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink'
  return (
    <div
      ref={panelRef}
      className="absolute inset-x-2 bottom-full z-30 mb-3 overflow-hidden rounded-[24px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_95%,transparent)] p-3 shadow-[0_18px_52px_rgba(15,23,42,0.14)] backdrop-blur-xl dark:bg-[color-mix(in_srgb,var(--ds-surface-card)_90%,transparent)]"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-ds-border-muted text-ds-muted">
          <Target className="h-4 w-4" strokeWidth={1.9} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <div className="truncate text-[14px] font-semibold text-ds-ink">{goal ? goal.objective : t('goalNoActiveTitle')}</div>
            {goal ? (
              <span className="shrink-0 rounded-lg border border-ds-border-muted bg-ds-card px-2 py-0.5 text-[11px] font-semibold text-ds-muted">
                {t(`goalStatusShort.${goal.status}`)}
              </span>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {canSetDraft ? (
              <button type="button" onClick={onSetDraft} className="rounded-full border border-ds-border bg-ds-card px-3 py-1.5 text-[12px] font-semibold text-ds-ink transition hover:bg-ds-hover">
                {t('goalSetCurrentInput')}
              </button>
            ) : null}
            {goal ? (
              <>
                <button
                  type="button" onClick={() => onSetStatus(goal.status === 'active' ? 'paused' : 'active')} className={iconBtnCls}
                  aria-label={goal.status === 'active' ? t('goalActionPause') : t('goalActionResume')}
                  title={goal.status === 'active' ? t('goalActionPause') : t('goalActionResume')}
                >
                  {goal.status === 'active' ? <PauseCircle className="h-4 w-4" strokeWidth={1.9} /> : <PlayCircle className="h-4 w-4" strokeWidth={1.9} />}
                </button>
                <button type="button" onClick={onClear} className={iconBtnCls} aria-label={t('goalActionClear')} title={t('goalActionClear')}>
                  <Trash2 className="h-4 w-4" strokeWidth={1.9} />
                </button>
              </>
            ) : null}
          </div>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink" aria-label={t('close')} title={t('close')}>
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>
    </div>
  )
}

export function FcOverlays({
  props, derived, store, draft, slash, mention, submit, handlers, goalElapsed,
  goalPanelOpen, setGoalPanelOpen, composerMenuOpen, setComposerMenuOpen, refs, t
}: any): ReactElement {
  const goal = store.activeThreadGoal
  const bannerLabel = goal ? (goal.status === 'active' ? t('goalActiveHeading') : t(`goalStatusShort.${goal.status}`)) : ''
  const onPlanClick = (): void => {
    if (!derived.canTogglePlanMode) return
    setComposerMenuOpen(false)
    if (props.mode === 'plan') props.setMode('agent')
    else { props.setMode('plan'); props.onPlanCommand?.() }
    draft.focusComposer()
  }
  const onGoalClick = (): void => {
    if (!derived.canOpenGoalPanel) return
    setComposerMenuOpen(false)
    if (goal?.status === 'active') void store.setActiveThreadGoalStatus('paused')
    else if (goal) void store.setActiveThreadGoalStatus('active')
    else setGoalPanelOpen(true)
    draft.focusComposer()
  }
  return (
    <>
      {!derived.compact && goal && slash.slashQuery == null && !goalPanelOpen && !composerMenuOpen ? (
        <FcGoalBanner
          goal={goal} bannerLabel={bannerLabel} elapsedLabel={goalElapsed}
          onEdit={() => { setGoalPanelOpen(true); draft.focusComposer() }}
          onToggleStatus={() => { void store.setActiveThreadGoalStatus(goal.status === 'active' ? 'paused' : 'active') }}
          onClear={() => { void store.clearActiveThreadGoal() }} t={t}
        />
      ) : null}
      {composerMenuOpen && slash.slashQuery == null ? (
        <FcActionMenu
          panelRef={refs.menuPanelRef} attachmentUploadEnabled={Boolean(props.attachmentUploadEnabled)}
          canPickAttachment={derived.canPickAttachment} hasPickHandler={Boolean(props.onPickAttachments)}
          attachmentUploadBusy={Boolean(props.attachmentUploadBusy)}
          onAttachmentClick={() => { if (!derived.canPickAttachment || !props.onPickAttachments) return; setComposerMenuOpen(false); refs.fileInputRef.current?.click(); draft.focusComposer() }}
          quoteFaceEnabled={derived.quoteFaceEnabled} canOpenQuotePicker={derived.canOpenQuotePicker}
          onQuoteClick={() => { if (!derived.canOpenQuotePicker) return; setComposerMenuOpen(false); props.onOpenQuotePicker?.(); draft.focusComposer() }}
          canTogglePlanMode={derived.canTogglePlanMode} planMode={props.mode === 'plan'} onPlanClick={onPlanClick}
          canOpenGoalPanel={derived.canOpenGoalPanel} goalMenuChecked={goal?.status === 'active'} onGoalClick={onGoalClick} t={t}
        />
      ) : null}
      {slash.slashQuery != null ? (
        <FcSlashMenu commands={slash.filtered} highlightedId={slash.highlighted?.id ?? null} listRef={refs.slashListRef} itemRefs={refs.slashItemRefs} onSelectIndex={slash.setSelectedIndex} onApply={submit.applySlashCommand} t={t} />
      ) : null}
      {mention.showMenu ? (
        <FcFileMentionMenu suggestions={mention.suggestions} loading={mention.loading} highlightedPath={mention.highlighted?.relativePath ?? null} listRef={refs.mentionListRef} itemRefs={refs.mentionItemRefs} onSelectIndex={mention.setSelectedIndex} onApply={handlers.applyFileMention} t={t} />
      ) : null}
      {goalPanelOpen && slash.slashQuery == null ? (
        <FcGoalPanel
          panelRef={refs.goalPanelRef} goal={goal} canSetDraft={submit.canSetGoalPanelDraft} onSetDraft={submit.setGoalFromComposerInput}
          onSetStatus={(s) => { setGoalPanelOpen(false); void store.setActiveThreadGoalStatus(s) }}
          onClear={() => { setGoalPanelOpen(false); void store.clearActiveThreadGoal() }} onClose={() => setGoalPanelOpen(false)} t={t}
        />
      ) : null}
    </>
  )
}
