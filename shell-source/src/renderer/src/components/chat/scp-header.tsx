import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactElement } from 'react'
import type { TFunction } from 'i18next'
import { useShallow } from 'zustand/react/shallow'
import { ArrowDownToLine, ChevronDown, MessageCircleMore, Minus, MoreHorizontal, Plus, Trash2, X } from 'lucide-react'
import { useChatStore } from '../../store/chat-store'
import type { SideConversation } from '../../store/chat-store-types'
import { compactSideTitle, sideOrdinalMap } from './scp-parts'

export function useSideStoreData() {
  return useChatStore(
    useShallow((s) => ({
      sides: s.sideConversations,
      panel: s.sidePanel,
      parentThreadId: s.activeThreadId,
      threads: s.threads,
      runtimeConnection: s.runtimeConnection,
      spawnSideConversation: s.spawnSideConversation,
      sendSideMessage: s.sendSideMessage,
      recoverBackgroundSides: s.recoverBackgroundSides,
      refreshBackgroundSide: s.refreshBackgroundSide,
      interruptSide: s.interruptSide,
      setSideInput: s.setSideInput,
      selectSideConversation: s.selectSideConversation,
      setSidePanelOpen: s.setSidePanelOpen,
      setSideCarryContext: s.setSideCarryContext,
      openSideConversationDraft: s.openSideConversationDraft,
      discardSideConversation: s.discardSideConversation,
      promoteSideConversation: s.promoteSideConversation,
      stopComparisonLane: s.stopComparisonLane,
      adoptComparisonLane: s.adoptComparisonLane
    }))
  )
}

export type SideStoreData = ReturnType<typeof useSideStoreData>

function useSideBackgroundEffects(
  sideData: SideStoreData,
  shouldRender: boolean,
  activeId: string | null,
  activeSide: SideConversation | null,
  setClock: (now: number) => void
): void {
  const activeBg = Boolean(activeSide?.backgroundTurns?.some((turn) => turn.status === 'queued' || turn.status === 'running' || turn.status === 'waiting'))
  const waitingBg = Boolean(activeSide?.backgroundTurns?.some((turn) => turn.status === 'waiting'))

  useEffect(() => {
    if (sideData.panel.open && sideData.parentThreadId && sideData.runtimeConnection === 'ready') {
      void sideData.recoverBackgroundSides?.(sideData.parentThreadId)
    }
  }, [sideData.panel.open, sideData.parentThreadId, sideData.recoverBackgroundSides, sideData.runtimeConnection])

  useEffect(() => {
    if (!shouldRender || !activeId || !activeBg) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async (): Promise<void> => {
      await sideData.refreshBackgroundSide?.(activeId)
      if (!stopped) timer = setTimeout(() => void refresh(), 3000)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [shouldRender, activeId, activeBg, sideData.refreshBackgroundSide])

  useEffect(() => {
    if (!shouldRender || !waitingBg) return
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [shouldRender, waitingBg, setClock])
}

function useSidePanelDismissEffects(
  panelOpen: boolean,
  shouldRender: boolean,
  embedded: boolean,
  switchMenuOpen: boolean,
  moreMenuOpen: boolean,
  switchMenuRef: MutableRefObject<HTMLDivElement | null>,
  moreMenuRef: MutableRefObject<HTMLDivElement | null>,
  setMinimized: (value: boolean) => void,
  setSwitchMenuOpen: (value: boolean) => void,
  setMoreMenuOpen: (value: boolean) => void,
  setSidePanelOpen: (open: boolean) => void
): void {
  const prevOpenRef = useRef(false)
  useEffect(() => {
    if (panelOpen && !prevOpenRef.current) setMinimized(false)
    prevOpenRef.current = panelOpen
  }, [panelOpen, setMinimized])

  useEffect(() => {
    if (!shouldRender) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setSwitchMenuOpen(false); setMoreMenuOpen(false)
      if (embedded) return
      setMinimized(false); setSidePanelOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [shouldRender, embedded, setMinimized, setSwitchMenuOpen, setMoreMenuOpen, setSidePanelOpen])

  useEffect(() => {
    if (!switchMenuOpen && !moreMenuOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Node && (switchMenuRef.current?.contains(target) || moreMenuRef.current?.contains(target))) return
      setSwitchMenuOpen(false); setMoreMenuOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [switchMenuOpen, moreMenuOpen, switchMenuRef, moreMenuRef, setSwitchMenuOpen, setMoreMenuOpen])
}

export function useSidePanelController(embedded: boolean) {
  const [draftInput, setDraftInput] = useState('')
  const [background, setBackground] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const [minimized, setMinimized] = useState(false)
  const [switchMenuOpen, setSwitchMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const switchMenuRef = useRef<HTMLDivElement | null>(null)
  const moreMenuRef = useRef<HTMLDivElement | null>(null)
  const sideData = useSideStoreData()

  const currentSides = useMemo(
    () => Object.values(sideData.sides)
      .filter((side) => side.parentThreadId === sideData.parentThreadId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [sideData.parentThreadId, sideData.sides]
  )
  const comparisonLanes = useMemo(() => {
    const comparison = sideData.panel.comparison
    if (!comparison) return []
    const laneSides = comparison.lanes.map((lane) => sideData.sides[lane.threadId]).filter((s): s is NonNullable<typeof s> => Boolean(s))
    const laneOrdinals = sideOrdinalMap(laneSides, comparison.parentThreadId)
    return [...comparison.lanes].sort((a, b) => (laneOrdinals.get(a.threadId) ?? 999) - (laneOrdinals.get(b.threadId) ?? 999))
  }, [sideData.panel.comparison, sideData.sides])

  const activeId = sideData.panel.activeSideId && currentSides.some((s) => s.threadId === sideData.panel.activeSideId) ? sideData.panel.activeSideId : null
  const activeSide = activeId ? sideData.sides[activeId] : null
  const shouldRender = Boolean(sideData.parentThreadId && sideData.panel.open)

  useSideBackgroundEffects(sideData, shouldRender, activeId, activeSide, setClock)
  useSidePanelDismissEffects(sideData.panel.open, shouldRender, embedded, switchMenuOpen, moreMenuOpen, switchMenuRef, moreMenuRef, setMinimized, setSwitchMenuOpen, setMoreMenuOpen, sideData.setSidePanelOpen)

  return {
    sideData, currentSides, comparisonLanes, activeSide, shouldRender,
    draftInput, setDraftInput, background, setBackground, clock,
    minimized, setMinimized, switchMenuOpen, setSwitchMenuOpen, moreMenuOpen, setMoreMenuOpen,
    switchMenuRef, moreMenuRef
  }
}

export type SidePanelController = ReturnType<typeof useSidePanelController>

function SideSwitchMenu({ currentSides, activeSideId, ordinalByThreadId, onSelect, t }: {
  currentSides: SideConversation[]
  activeSideId: string | undefined
  ordinalByThreadId: Map<string, number>
  onSelect: (threadId: string) => void
  t: TFunction<'common'>
}): ReactElement {
  return (
    <div className="absolute left-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-[12px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_98%,transparent)] p-1 shadow-[0_18px_46px_rgba(15,23,42,0.18)] backdrop-blur-xl">
      {currentSides.map((side) => {
        const selected = side.threadId === activeSideId
        const sideOrdinal = ordinalByThreadId.get(side.threadId) ?? 1
        return (
          <button
            key={side.threadId}
            type="button"
            onClick={() => onSelect(side.threadId)}
            className={`flex min-h-[34px] w-full items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition ${
              selected ? 'bg-ds-hover text-ds-ink' : 'text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
            }`}
          >
            <span className="min-w-0 flex-1 truncate" title={side.title}>
              {t('sidePanelTabTitle', { ordinal: sideOrdinal })} · {compactSideTitle(side.title)}
            </span>
            {side.busy ? <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" /> : null}
          </button>
        )
      })}
    </div>
  )
}

const iconBtnClass = 'flex h-7 w-7 items-center justify-center rounded-md text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink'

export function SidePanelHeader({ ctrl, embedded, t }: { ctrl: SidePanelController; embedded: boolean; t: TFunction<'common'> }): ReactElement {
  const { sideData, currentSides, activeSide, switchMenuOpen, moreMenuOpen, switchMenuRef, moreMenuRef } = ctrl
  const parentThread = sideData.parentThreadId ? sideData.threads.find((thread) => thread.id === sideData.parentThreadId) ?? null : null
  const title = `${t('sidePanelTitle')}${currentSides.length > 0 ? ` · ${currentSides.length}` : ''}`
  const subtitle = parentThread ? t('sidePanelParentLabel', { title: parentThread.title }) : t('sidePanelParentMissing')
  const ordinalByThreadId = sideOrdinalMap(currentSides, sideData.parentThreadId)

  return (
    <header className="flex shrink-0 items-start gap-2 border-b border-ds-border-muted px-3 py-2.5">
      <MessageCircleMore className="mt-0.5 h-4 w-4 shrink-0 text-accent" strokeWidth={1.85} />
      <div ref={switchMenuRef} className="relative min-w-0 flex-1">
        <button
          type="button"
          onClick={() => currentSides.length > 0 && ctrl.setSwitchMenuOpen((open) => !open)}
          className="flex max-w-full items-center gap-1 rounded-md text-left text-[13px] font-semibold text-ds-ink transition hover:text-accent disabled:hover:text-ds-ink"
          disabled={currentSides.length === 0}
          aria-expanded={switchMenuOpen}
          title={title}
        >
          <span className="min-w-0 truncate">{title}</span>
          {currentSides.length > 0 ? <ChevronDown className="h-3 w-3 shrink-0 text-ds-faint" strokeWidth={1.9} /> : null}
        </button>
        <div className="truncate text-[11.5px] leading-4 text-ds-faint" title={subtitle}>{subtitle}</div>
        {switchMenuOpen ? (
          <SideSwitchMenu currentSides={currentSides} activeSideId={activeSide?.threadId} ordinalByThreadId={ordinalByThreadId} onSelect={(id) => { sideData.selectSideConversation(id); ctrl.setSwitchMenuOpen(false) }} t={t} />
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button type="button" onClick={() => { ctrl.setSwitchMenuOpen(false); ctrl.setMoreMenuOpen(false); sideData.openSideConversationDraft() }} className={iconBtnClass} aria-label={t('sidePanelNew')} title={t('sidePanelNew')}>
          <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        {activeSide ? (
          <button type="button" onClick={() => { ctrl.setMoreMenuOpen(false); void sideData.discardSideConversation(activeSide.threadId) }} className="flex h-7 w-7 items-center justify-center rounded-md text-ds-faint transition hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-300" aria-label={t('sidePanelDiscardTitle')} title={t('sidePanelDiscardTitle')}>
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
        ) : null}
        <div ref={moreMenuRef} className="relative">
          <button type="button" onClick={() => ctrl.setMoreMenuOpen((open) => !open)} disabled={!activeSide} className={`${iconBtnClass} disabled:cursor-not-allowed disabled:opacity-35`} aria-label={t('sidePanelMore')} title={t('sidePanelMore')} aria-expanded={moreMenuOpen}>
            <MoreHorizontal className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
          {moreMenuOpen && activeSide ? (
            <div className="absolute right-0 top-full z-50 mt-2 w-44 overflow-hidden rounded-[12px] border border-ds-border bg-[color-mix(in_srgb,var(--ds-surface-card)_98%,transparent)] p-1 text-[12.5px] shadow-[0_18px_46px_rgba(15,23,42,0.18)] backdrop-blur-xl">
              <button type="button" onClick={() => { ctrl.setMoreMenuOpen(false); void sideData.promoteSideConversation(activeSide.threadId) }} className="flex min-h-[32px] w-full items-center gap-2 rounded-lg px-2 text-left text-ds-muted transition hover:bg-ds-hover hover:text-ds-ink">
                <ArrowDownToLine className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">{t('sidePanelPromote')}</span>
              </button>
            </div>
          ) : null}
        </div>
        <button type="button" onClick={() => ctrl.setMinimized(true)} className={embedded ? 'hidden' : iconBtnClass} aria-label={t('sidePanelMinimize')} title={t('sidePanelMinimize')}>
          <Minus className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
        <button type="button" onClick={() => { ctrl.setMinimized(false); ctrl.setSwitchMenuOpen(false); ctrl.setMoreMenuOpen(false); sideData.setSidePanelOpen(false) }} className={iconBtnClass} aria-label={t('sidePanelHide')} title={t('sidePanelHide')}>
          <X className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
      </div>
    </header>
  )
}
