import type { ReactElement, RefObject } from 'react'
import { useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatBlock, RuntimeConnectionStatus } from '../../agent/types'
import { brandForModel } from '../../lib/model-brand'
import { MessageTimelineEmptyHero, ThreadForkBanner, ThreadForkPoint } from './message-timeline-empty'
import { groupTurns } from './message-timeline-turns'
import { computeTurnDurations, useTurnTimings } from './tl-turn-helpers'
import { MemoMessageTurn, TimelineTurnList } from './tl-turn-row'
import { useQuoteTrace } from './use-quote-trace'
import { useTimelineScroll } from './use-timeline-scroll'
import { useTimelineStores } from './use-timeline-stores'

export { summarizeToolBlock } from './message-timeline-process'

type Props = {
  blocks: ChatBlock[]
  liveReasoning: string
  live: string
  activeThreadId: string | null
  runtimeConnection: RuntimeConnectionStatus
  runtimeError?: string | null
  onRetryConnection: () => void
  onOpenSettings: () => void
  onSelectSuggestion?: (prompt: string) => void
  devPreviewCard?: ReactElement | null
  /** Disables the inline Review Plan card's Build action while a turn runs. */
  planActionsBusy?: boolean
  /** Runs the active plan (Build button on the inline Review Plan card). */
  onBuildPlan?: () => void
  /** Opens/focuses the Plan panel (Open button on the inline card). */
  onOpenPlan?: () => void
}

const TURN_PAGE_SIZE = 18
const AUTO_COLLAPSE_THRESHOLD = 24

function TimelinePagingButton(p: { label: string; className: string; onClick: () => void }): ReactElement {
  return (
    <div className="flex items-center justify-center">
      <button type="button" onClick={p.onClick} className={p.className}>{p.label}</button>
    </div>
  )
}

function TimelineEmptyHeroSlot({
  props,
  stores,
  modelBrand
}: {
  props: Props
  stores: ReturnType<typeof useTimelineStores>
  modelBrand: ReturnType<typeof brandForModel>
}): ReactElement {
  const { runtimeConnection, runtimeError } = props
  return (
    <MessageTimelineEmptyHero
      route={stores.route === 'claw' ? 'claw' : 'chat'}
      ready={runtimeConnection === 'ready'}
      showRuntimeWake={runtimeConnection === 'idle' || runtimeConnection === 'checking' || Boolean(runtimeError?.trim())}
      idle={runtimeConnection === 'idle'}
      hasWorkspace={!!stores.workspaceRoot}
      runtimeError={runtimeError}
      activeClawChannel={stores.activeClawChannel}
      onPickWorkspace={() => void stores.chooseWorkspace()}
      onRetry={props.onRetryConnection}
      onOpenSettings={props.onOpenSettings}
      onSelectSuggestion={props.onSelectSuggestion}
      modelBrand={modelBrand}
    />
  )
}

type FooterSlotProps = {
  props: Props
  stores: ReturnType<typeof useTimelineStores>
  timings: ReturnType<typeof useTurnTimings>
  turnsCount: number
  hiddenTurnCount: number
  hasContent: boolean
  forkBoundaryTurnCount?: number
  forkedFromTitle: string
  collapseEarlierTurns: () => void
  containerRef: RefObject<HTMLDivElement | null>
  modelBrand: ReturnType<typeof brandForModel>
}

function TimelineFooterSlot(p: FooterSlotProps): ReactElement {
  const { t } = useTranslation('common')
  const liveOnlyDurations = computeTurnDurations(p.stores.currentTurnUserId ?? undefined, p.timings, true)
  const showCollapse = p.hiddenTurnCount === 0 && p.turnsCount > TURN_PAGE_SIZE && p.turnsCount > AUTO_COLLAPSE_THRESHOLD && !p.stores.busy

  return (
    <>
      {p.forkBoundaryTurnCount !== undefined && p.forkBoundaryTurnCount === p.turnsCount && p.hasContent ? (
        <ThreadForkPoint parentTitle={p.forkedFromTitle} />
      ) : null}
      {showCollapse ? (
        <TimelinePagingButton
          label={t('timelineCollapseEarlierTurns')}
          className="rounded-full px-3 py-1.5 text-[12.5px] font-medium text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
          onClick={() => p.collapseEarlierTurns()}
        />
      ) : null}
      {p.props.blocks.length === 0 && (p.props.live || p.props.liveReasoning) ? (
        <MemoMessageTurn
          turn={{ blocks: [] }} isProcessing={p.stores.busy} liveReasoning={p.props.liveReasoning} live={p.props.live}
          devPreviewCard={p.props.devPreviewCard} viewportRef={p.containerRef} modelBrand={p.modelBrand}
          durationMs={liveOnlyDurations.durationMs} reasoningDurationMs={liveOnlyDurations.reasoningDurationMs}
        />
      ) : null}
    </>
  )
}

export function MessageTimeline(props: Props): ReactElement {
  const { blocks, liveReasoning, live, activeThreadId } = props
  const { t } = useTranslation('common')
  const stores = useTimelineStores(activeThreadId)
  const modelBrand = brandForModel(stores.composerModel, stores.composerModelGroups)
  const hasContent = Boolean(blocks.length > 0 || live || liveReasoning)
  const endRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const turns = useMemo(() => groupTurns(blocks), [blocks])
  const { hiddenTurnCount, loadEarlierTurns, collapseEarlierTurns } = useTimelineScroll({
    containerRef, endRef, activeThreadId, pageSize: TURN_PAGE_SIZE,
    autoCollapseThreshold: AUTO_COLLAPSE_THRESHOLD, totalTurns: turns.length,
    busy: stores.busy, scrollDeps: { blocks, live, liveReasoning }
  })
  const visibleTurns = useMemo(() => (hiddenTurnCount > 0 ? turns.slice(hiddenTurnCount) : turns), [hiddenTurnCount, turns])
  useQuoteTrace({ containerRef, activeThreadId, blocks, turns, hiddenTurnCount, loadEarlierTurns })

  const forkedFromTitle = stores.activeThread?.forkedFromTitle?.trim() ?? ''
  const forkBoundaryTurnCount =
    typeof stores.activeThread?.forkedFromTurnCount === 'number' ? Math.max(0, stores.activeThread.forkedFromTurnCount) : undefined
  const timings = useTurnTimings(stores)

  return (
    <div ref={containerRef} className="ds-no-drag flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
      <div className="ds-message-timeline-content ds-chat-column-inset mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-8 pb-10 pt-8">
        {!hasContent || !activeThreadId ? <TimelineEmptyHeroSlot props={props} stores={stores} modelBrand={modelBrand} /> : null}
        {stores.activeThread?.forkedFromThreadId ? <ThreadForkBanner parentTitle={forkedFromTitle} /> : null}
        {hiddenTurnCount > 0 ? (
          <TimelinePagingButton
            label={t('timelineShowEarlierTurns', { count: Math.min(hiddenTurnCount, TURN_PAGE_SIZE) })}
            className="ds-chip rounded-full px-4 py-2 text-[13px] font-medium text-ds-muted transition hover:text-ds-ink"
            onClick={() => loadEarlierTurns({ userInitiated: true })}
          />
        ) : null}
        <TimelineTurnList
          visibleTurns={visibleTurns} hiddenTurnCount={hiddenTurnCount} timings={timings} busy={stores.busy}
          liveReasoning={liveReasoning} live={live} forkBoundaryTurnCount={forkBoundaryTurnCount}
          forkedFromTitle={forkedFromTitle} devPreviewCard={props.devPreviewCard} planActionsBusy={props.planActionsBusy}
          onBuildPlan={props.onBuildPlan} onOpenPlan={props.onOpenPlan} viewportRef={containerRef} modelBrand={modelBrand}
        />
        <TimelineFooterSlot
          props={props} stores={stores} timings={timings} turnsCount={turns.length}
          hiddenTurnCount={hiddenTurnCount} hasContent={hasContent} forkBoundaryTurnCount={forkBoundaryTurnCount}
          forkedFromTitle={forkedFromTitle} collapseEarlierTurns={collapseEarlierTurns}
          containerRef={containerRef} modelBrand={modelBrand}
        />
        <div ref={endRef} aria-hidden className="h-px w-full shrink-0" />
      </div>
    </div>
  )
}
