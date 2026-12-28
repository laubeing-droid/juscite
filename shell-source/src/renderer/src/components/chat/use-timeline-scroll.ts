import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react'
import type { ChatBlock } from '../../agent/types'

const TOP_LOAD_TRIGGER_PX = 120
const STICK_TO_BOTTOM_PX = 96

type UseTimelineScrollOptions = {
  containerRef: RefObject<HTMLDivElement | null>
  endRef: RefObject<HTMLDivElement | null>
  activeThreadId: string | null
  pageSize: number
  autoCollapseThreshold: number
  totalTurns: number
  busy: boolean
  scrollDeps: { blocks: ChatBlock[]; live: string; liveReasoning: string }
}

type TimelineScrollRefs = {
  stickToBottomRef: MutableRefObject<boolean>
  historyExpansionRequestedRef: MutableRefObject<boolean>
  pendingPrependRef: MutableRefObject<{ scrollHeight: number; scrollTop: number } | null>
  prependInFlightRef: MutableRefObject<boolean>
  scrollFrameRef: MutableRefObject<number | null>
}

export type UseTimelineScrollResult = {
  visibleTurnCount: number
  hiddenTurnCount: number
  loadEarlierTurns: (options?: { userInitiated?: boolean }) => void
  collapseEarlierTurns: () => void
}

export function deriveTimelineVisibleTurnCount({
  currentVisibleTurnCount,
  totalTurns,
  pageSize,
  shouldCollapseHistory,
  historyExpansionRequested
}: {
  currentVisibleTurnCount: number
  totalTurns: number
  pageSize: number
  shouldCollapseHistory: boolean
  historyExpansionRequested: boolean
}): number {
  const latestPageCount = Math.min(pageSize, totalTurns)
  if (!shouldCollapseHistory) return totalTurns
  if (historyExpansionRequested) {
    return Math.min(totalTurns, Math.max(currentVisibleTurnCount, latestPageCount))
  }
  return latestPageCount
}

function useTimelineScrollRefs(): TimelineScrollRefs {
  const stickToBottomRef = useRef(true)
  const historyExpansionRequestedRef = useRef(false)
  const pendingPrependRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null)
  const prependInFlightRef = useRef(false)
  const scrollFrameRef = useRef<number | null>(null)
  return useRef<TimelineScrollRefs>({
    stickToBottomRef,
    historyExpansionRequestedRef,
    pendingPrependRef,
    prependInFlightRef,
    scrollFrameRef
  }).current
}

function useTimelineViewportEffects(
  containerRef: RefObject<HTMLDivElement | null>,
  endRef: RefObject<HTMLDivElement | null>,
  scrollDeps: UseTimelineScrollOptions['scrollDeps'],
  hiddenTurnCount: number,
  loadEarlierTurns: UseTimelineScrollResult['loadEarlierTurns'],
  refs: TimelineScrollRefs
): void {
  const { blocks, live, liveReasoning } = scrollDeps
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onScroll = (): void => {
      const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
      refs.stickToBottomRef.current = distanceToBottom < STICK_TO_BOTTOM_PX
      if (hiddenTurnCount > 0 && el.scrollTop <= TOP_LOAD_TRIGGER_PX) loadEarlierTurns({ userInitiated: true })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [containerRef, hiddenTurnCount, loadEarlierTurns, refs.stickToBottomRef])

  useEffect(() => {
    if (!refs.stickToBottomRef.current) return
    if (refs.scrollFrameRef.current !== null) window.cancelAnimationFrame(refs.scrollFrameRef.current)
    refs.scrollFrameRef.current = window.requestAnimationFrame(() => {
      refs.scrollFrameRef.current = null
      endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' })
    })
  }, [blocks, endRef, live, liveReasoning, refs.scrollFrameRef, refs.stickToBottomRef])
}

function useTimelineResetAndCleanup(
  activeThreadId: string | null,
  endRef: RefObject<HTMLDivElement | null>,
  refs: TimelineScrollRefs
): void {
  useEffect(() => {
    refs.stickToBottomRef.current = true
    refs.historyExpansionRequestedRef.current = false
    refs.pendingPrependRef.current = null
    refs.prependInFlightRef.current = false
    if (refs.scrollFrameRef.current !== null) {
      window.cancelAnimationFrame(refs.scrollFrameRef.current)
      refs.scrollFrameRef.current = null
    }
    endRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' })
  }, [activeThreadId, endRef, refs])

  useEffect(
    () => () => {
      if (refs.scrollFrameRef.current !== null) window.cancelAnimationFrame(refs.scrollFrameRef.current)
    },
    [refs.scrollFrameRef]
  )
}

function useTimelineVisibleCountSync(
  opts: { activeThreadId: string | null; pageSize: number; shouldCollapseHistory: boolean; totalTurns: number; busy: boolean },
  historyExpansionRequestedRef: MutableRefObject<boolean>,
  setVisibleTurnCount: Dispatch<SetStateAction<number>>
): void {
  const { activeThreadId, pageSize, shouldCollapseHistory, totalTurns, busy } = opts
  const syncCount = useCallback(
    () =>
      setVisibleTurnCount((count) =>
        deriveTimelineVisibleTurnCount({
          currentVisibleTurnCount: count,
          totalTurns,
          pageSize,
          shouldCollapseHistory,
          historyExpansionRequested: historyExpansionRequestedRef.current
        })
      ),
    [historyExpansionRequestedRef, pageSize, setVisibleTurnCount, shouldCollapseHistory, totalTurns]
  )
  useEffect(() => { syncCount() }, [activeThreadId, syncCount])
  useEffect(() => { if (busy) syncCount() }, [busy, syncCount])
}

function useTimelinePrependEffects(
  containerRef: RefObject<HTMLDivElement | null>,
  visibleTurnCount: number,
  hiddenTurnCount: number,
  loadEarlierTurns: UseTimelineScrollResult['loadEarlierTurns'],
  refs: TimelineScrollRefs
): void {
  useEffect(() => {
    const snapshot = refs.pendingPrependRef.current
    const el = containerRef.current
    if (!snapshot || !el) return
    refs.pendingPrependRef.current = null
    refs.prependInFlightRef.current = false
    requestAnimationFrame(() => {
      const addedHeight = el.scrollHeight - snapshot.scrollHeight
      el.scrollTop = snapshot.scrollTop + Math.max(0, addedHeight)
    })
  }, [containerRef, refs.pendingPrependRef, refs.prependInFlightRef, visibleTurnCount])

  useEffect(() => {
    const el = containerRef.current
    if (!el || hiddenTurnCount === 0 || refs.prependInFlightRef.current || !refs.historyExpansionRequestedRef.current) return
    if (el.scrollHeight <= el.clientHeight + TOP_LOAD_TRIGGER_PX) loadEarlierTurns()
  }, [containerRef, hiddenTurnCount, loadEarlierTurns, refs.historyExpansionRequestedRef, refs.prependInFlightRef, visibleTurnCount])
}

export function useTimelineScroll(opts: UseTimelineScrollOptions): UseTimelineScrollResult {
  const { containerRef, endRef, activeThreadId, pageSize, autoCollapseThreshold, totalTurns, busy, scrollDeps } = opts
  const shouldCollapseHistory = totalTurns > autoCollapseThreshold
  const [visibleTurnCount, setVisibleTurnCount] = useState(() =>
    deriveTimelineVisibleTurnCount({
      currentVisibleTurnCount: 0, totalTurns, pageSize, shouldCollapseHistory, historyExpansionRequested: false
    })
  )
  const hiddenTurnCount = Math.max(0, totalTurns - visibleTurnCount)
  const refs = useTimelineScrollRefs()

  const loadEarlierTurns = useCallback(
    (options?: { userInitiated?: boolean }): void => {
      if (hiddenTurnCount === 0 || refs.prependInFlightRef.current) return
      if (options?.userInitiated) refs.historyExpansionRequestedRef.current = true
      const el = containerRef.current
      if (el) refs.pendingPrependRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop }
      refs.prependInFlightRef.current = true
      setVisibleTurnCount((count) => Math.min(totalTurns, count + pageSize))
    },
    [containerRef, hiddenTurnCount, pageSize, refs, totalTurns]
  )
  const collapseEarlierTurns = useCallback((): void => {
    refs.historyExpansionRequestedRef.current = false
    setVisibleTurnCount(pageSize)
  }, [pageSize, refs])

  useTimelineViewportEffects(containerRef, endRef, scrollDeps, hiddenTurnCount, loadEarlierTurns, refs)
  useTimelineResetAndCleanup(activeThreadId, endRef, refs)
  useTimelineVisibleCountSync(
    { activeThreadId, pageSize, shouldCollapseHistory, totalTurns, busy },
    refs.historyExpansionRequestedRef,
    setVisibleTurnCount
  )
  useTimelinePrependEffects(containerRef, visibleTurnCount, hiddenTurnCount, loadEarlierTurns, refs)

  return { visibleTurnCount, hiddenTurnCount, loadEarlierTurns, collapseEarlierTurns }
}
