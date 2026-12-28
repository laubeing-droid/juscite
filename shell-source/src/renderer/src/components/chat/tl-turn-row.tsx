import type { ReactElement, RefObject } from 'react'
import { Fragment, memo, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatBlock, ToolBlock } from '../../agent/types'
import { citationBody } from '../../lib/citation-content'
import { brandForModel } from '../../lib/model-brand'
import { planDisplayNameFromRelativePath } from '../../plan/plan-path'
import { useChatStore } from '../../store/chat-store'
import { deriveTurnSections } from './derive-turn-sections'
import { MessageBubble } from './message-timeline-bubbles'
import { ReviewPlanCard, ReviewSummaryCard, TurnChangeSummary, WorkMetaRow } from './message-timeline-cards'
import { ThreadForkPoint } from './message-timeline-empty'
import { ProcessSectionRow, groupProcessSections } from './message-timeline-process'
import { defaultWorkExpanded, processBlockNeedsAttention, summarizeProcessBlocks } from './message-timeline-process-summary'
import { splitThink, turnHasPendingRuntimeWork, type Turn } from './message-timeline-turns'
import { activeToolOrbState, resolveOrbState, type OrbState } from './orb-state'
import { ThinkingOrbStatus } from './ThinkingOrbStatus'
import { computeTurnDurations, findLatestPlanResult, type ExtractedPlanMetadata, type TurnTimingMaps } from './tl-turn-helpers'

type MessageTurnProps = {
  turn: Turn
  isProcessing: boolean
  liveReasoning: string
  live: string
  durationMs?: number
  reasoningDurationMs?: number
  devPreviewCard?: ReactElement | null
  planActionsBusy?: boolean
  onBuildPlan?: () => void
  onOpenPlan?: () => void
  viewportRef: RefObject<HTMLDivElement | null>
  modelBrand: ReturnType<typeof brandForModel>
}

function LiveTurnProgressRow(p: { processBlocks: ChatBlock[]; liveReasoning: string; waitingForUserInput: boolean }): ReactElement {
  const { t } = useTranslation('common')
  const orbState: OrbState = p.waitingForUserInput
    ? 'listening'
    : activeToolOrbState(p.processBlocks) ?? resolveOrbState({ busy: true, liveReasoning: p.liveReasoning, waitingForUserInput: false })
  const labelKey = p.waitingForUserInput
    ? 'waitingForUserInput'
    : orbState === 'solving' || p.processBlocks.length === 0
      ? 'thinkingNow'
      : 'working'

  return (
    <div className={`flex w-fit max-w-full items-center gap-2 py-0.5 text-[14px] font-medium ${p.waitingForUserInput ? 'text-accent' : 'text-ds-muted'}`}>
      <span className="ds-work-logo-slot ds-work-logo-slot-sm mr-0.5">
        {p.waitingForUserInput ? <span className="block h-2.5 w-2.5 rounded-full bg-accent" /> : <ThinkingOrbStatus state={orbState} size={20} />}
      </span>
      <span className={p.waitingForUserInput ? '' : 'ds-shiny-text'}>{t(labelKey)}</span>
    </div>
  )
}

type WorkProcessProps = {
  processBlocks: ChatBlock[]
  isProcessing: boolean
  workAutoExpanded: boolean
  workExpanded: boolean
  onToggle: () => void
  durationMs?: number
  reasoningDurationMs?: number
  viewportRef: RefObject<HTMLDivElement | null>
}

function TurnWorkProcess(p: WorkProcessProps): ReactElement {
  const { t } = useTranslation('common')
  const sections = useMemo(() => (p.workExpanded ? groupProcessSections(p.processBlocks) : []), [p.processBlocks, p.workExpanded])
  const attentionBlocks = useMemo(
    () => (p.workExpanded ? [] : p.processBlocks.filter(processBlockNeedsAttention)),
    [p.processBlocks, p.workExpanded]
  )
  const summary = useMemo(() => summarizeProcessBlocks(p.processBlocks, (k, o) => t(k, o)), [p.processBlocks, t])
  const reasoningCount = useMemo(() => sections.filter((s) => s.kind === 'reasoning').length, [sections])

  return (
    <div className="flex flex-col gap-1 pb-2">
      <WorkMetaRow
        processing={p.isProcessing}
        stepCount={p.processBlocks.length}
        summary={p.processBlocks.length > 0 ? summary : undefined}
        durationMs={p.durationMs}
        reasoningDurationMs={p.reasoningDurationMs}
        expanded={p.workExpanded}
        onToggle={() => { if (!p.workAutoExpanded) p.onToggle() }}
      />
      {!p.workExpanded && attentionBlocks.length > 0 ? (
        <div className="mt-1 flex flex-col gap-2">
          {attentionBlocks.map((block) => <MessageBubble key={block.id} block={block} nested />)}
        </div>
      ) : null}
      {p.workExpanded && sections.length > 0 ? (
        <div className="flex flex-col gap-1">
          {sections.map((section) => (
            <ProcessSectionRow
              key={section.id} section={section} processing={p.isProcessing}
              reasoningDurationMs={p.reasoningDurationMs} singleReasoningSection={reasoningCount === 1} viewportRef={p.viewportRef}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

type FooterExtrasProps = {
  isProcessing: boolean
  processBlocks: ChatBlock[]
  liveReasoning: string
  waitingForUserInput: boolean
  devPreviewCard?: ReactElement | null
  planResult: ExtractedPlanMetadata | null
  planActionsBusy?: boolean
  onOpenPlan?: () => void
  onBuildPlan?: () => void
  turnFileChanges: ToolBlock[]
  viewportRef: RefObject<HTMLDivElement | null>
}

function TurnFooterExtras(p: FooterExtrasProps): ReactElement {
  return (
    <>
      {p.isProcessing ? (
        <LiveTurnProgressRow processBlocks={p.processBlocks} liveReasoning={p.liveReasoning} waitingForUserInput={p.waitingForUserInput} />
      ) : null}
      {!p.isProcessing && p.devPreviewCard ? p.devPreviewCard : null}
      {p.planResult ? (
        <ReviewPlanCard
          title={p.planResult.title?.trim() || planDisplayNameFromRelativePath(p.planResult.relativePath)}
          relativePath={p.planResult.relativePath}
          busy={p.planActionsBusy === true}
          onOpen={p.onOpenPlan}
          onBuild={p.onBuildPlan}
        />
      ) : null}
      {!p.isProcessing && p.turnFileChanges.length > 0 ? (
        <TurnChangeSummary changes={p.turnFileChanges} viewportRef={p.viewportRef} />
      ) : null}
    </>
  )
}

function MessageTurn(props: MessageTurnProps): ReactElement {
  const { turn, isProcessing, liveReasoning, live, durationMs, reasoningDurationMs, viewportRef } = props
  const workspaceRoot = useChatStore((s) => s.workspaceRoot)
  const planResult = useMemo(() => findLatestPlanResult(turn.blocks, isProcessing), [turn.blocks, isProcessing])
  const { think: liveThink, content: liveContent } = splitThink(live)
  const liveProcessText = [liveReasoning, liveThink].filter(Boolean).join('\n\n')
  const [workExpandedByUser, setWorkExpandedByUser] = useState(false)
  const { processBlocks, assistantContentBlocks, turnFileChanges } = useMemo(
    () => deriveTurnSections({ turn, isProcessing, liveProcessText, liveContent, workspaceRoot }),
    [turn, isProcessing, liveProcessText, liveContent, workspaceRoot]
  )
  const reviewBlocks = useMemo(() => turn.blocks.filter((block) => block.kind === 'review'), [turn.blocks])
  const waitingForUserInput = processBlocks.some((b) => b.kind === 'user_input' && b.status === 'pending')
  const waitingForApproval = processBlocks.some((b) => b.kind === 'approval' && b.status === 'pending')
  const workAutoExpanded = defaultWorkExpanded(isProcessing, waitingForUserInput || waitingForApproval)

  useEffect(() => {
    if (workAutoExpanded) setWorkExpandedByUser(false)
  }, [workAutoExpanded])

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {turn.user ? <MessageBubble block={turn.user} /> : null}
      {isProcessing || processBlocks.length > 0 ? (
        <TurnWorkProcess
          processBlocks={processBlocks} isProcessing={isProcessing} workAutoExpanded={workAutoExpanded}
          workExpanded={workAutoExpanded || workExpandedByUser} onToggle={() => setWorkExpandedByUser((v) => !v)}
          durationMs={durationMs} reasoningDurationMs={reasoningDurationMs} viewportRef={viewportRef}
        />
      ) : null}
      {assistantContentBlocks.map((block) => <MessageBubble key={block.id} block={block} />)}
      {!isProcessing && liveContent.trim() ? (
        <MessageBubble block={{ kind: 'assistant', id: 'live-assistant', ...citationBody(turn.blocks, liveContent) }} />
      ) : null}
      {reviewBlocks.map((review) => <ReviewSummaryCard key={review.id} review={review} />)}
      <TurnFooterExtras
        isProcessing={isProcessing} processBlocks={processBlocks} liveReasoning={liveReasoning}
        waitingForUserInput={waitingForUserInput} devPreviewCard={props.devPreviewCard} planResult={planResult}
        planActionsBusy={props.planActionsBusy} onOpenPlan={props.onOpenPlan} onBuildPlan={props.onBuildPlan}
        turnFileChanges={turnFileChanges} viewportRef={viewportRef}
      />
    </div>
  )
}

export const MemoMessageTurn = memo(MessageTurn, (prev, next) => (
  prev.turn === next.turn &&
  prev.isProcessing === next.isProcessing &&
  prev.liveReasoning === next.liveReasoning &&
  prev.live === next.live &&
  prev.durationMs === next.durationMs &&
  prev.reasoningDurationMs === next.reasoningDurationMs &&
  prev.devPreviewCard === next.devPreviewCard &&
  prev.planActionsBusy === next.planActionsBusy &&
  prev.onBuildPlan === next.onBuildPlan &&
  prev.onOpenPlan === next.onOpenPlan &&
  prev.viewportRef === next.viewportRef &&
  prev.modelBrand === next.modelBrand
))

type TurnListProps = {
  visibleTurns: Turn[]
  hiddenTurnCount: number
  timings: TurnTimingMaps
  busy: boolean
  liveReasoning: string
  live: string
  forkBoundaryTurnCount?: number
  forkedFromTitle: string
  devPreviewCard?: ReactElement | null
  planActionsBusy?: boolean
  onBuildPlan?: () => void
  onOpenPlan?: () => void
  viewportRef: RefObject<HTMLDivElement | null>
  modelBrand: ReturnType<typeof brandForModel>
}

export function TimelineTurnList(p: TurnListProps): ReactElement {
  return (
    <>
      {p.visibleTurns.map((turn, index) => {
        const userId = turn.user?.id
        const { durationMs, reasoningDurationMs } = computeTurnDurations(userId, p.timings)
        const isLatestTurn = index === p.visibleTurns.length - 1
        const hasLiveStream = isLatestTurn && !!(p.liveReasoning.trim() || p.live.trim())
        const showForkPoint = p.forkBoundaryTurnCount !== undefined && p.hiddenTurnCount + index === p.forkBoundaryTurnCount
        return (
          <Fragment key={userId ?? `turn-${index}`}>
            {showForkPoint ? <ThreadForkPoint parentTitle={p.forkedFromTitle} /> : null}
            <MemoMessageTurn
              turn={turn}
              isProcessing={(p.busy && isLatestTurn) || turnHasPendingRuntimeWork(turn) || hasLiveStream}
              liveReasoning={isLatestTurn ? p.liveReasoning : ''}
              live={isLatestTurn ? p.live : ''}
              durationMs={durationMs}
              reasoningDurationMs={reasoningDurationMs}
              devPreviewCard={isLatestTurn ? p.devPreviewCard : null}
              planActionsBusy={p.planActionsBusy}
              onBuildPlan={p.onBuildPlan}
              onOpenPlan={p.onOpenPlan}
              viewportRef={p.viewportRef}
              modelBrand={p.modelBrand}
            />
          </Fragment>
        )
      })}
    </>
  )
}
