import { useEffect, useState } from 'react'
import type { ChatBlock } from '../../agent/types'
import { extractPlanMetadataFromBlock } from '../../plan/plan-tool'

export type ExtractedPlanMetadata = NonNullable<ReturnType<typeof extractPlanMetadataFromBlock>>

export type TurnTimingMaps = {
  currentTurnUserId: string | null
  turnStartedAtByUserId: Record<string, number>
  turnDurationByUserId: Record<string, number>
  turnReasoningFirstAtByUserId: Record<string, number>
  turnReasoningLastAtByUserId: Record<string, number>
  tickNow: number
}

export function useTurnTick(busy: boolean, currentTurnUserId: string | null): number {
  const [tickNow, setTickNow] = useState(() => Date.now())
  useEffect(() => {
    if (!busy || !currentTurnUserId) return
    setTickNow(Date.now())
    const id = window.setInterval(() => setTickNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [busy, currentTurnUserId])
  return tickNow
}

export function useTurnTimings(
  stores: Omit<TurnTimingMaps, 'tickNow'> & { busy: boolean }
): TurnTimingMaps {
  const tickNow = useTurnTick(stores.busy, stores.currentTurnUserId)
  return {
    currentTurnUserId: stores.currentTurnUserId,
    turnStartedAtByUserId: stores.turnStartedAtByUserId,
    turnDurationByUserId: stores.turnDurationByUserId,
    turnReasoningFirstAtByUserId: stores.turnReasoningFirstAtByUserId,
    turnReasoningLastAtByUserId: stores.turnReasoningLastAtByUserId,
    tickNow
  }
}

export function computeTurnDurations(
  userId: string | undefined,
  timings: TurnTimingMaps,
  skipRecorded = false
): { durationMs?: number; reasoningDurationMs?: number } {
  if (!userId) return {}
  const isLive = timings.currentTurnUserId === userId
  const startedAt = timings.turnStartedAtByUserId[userId]
  const recorded = skipRecorded ? undefined : timings.turnDurationByUserId[userId]
  const durationMs =
    recorded ?? (isLive && typeof startedAt === 'number' ? Math.max(0, timings.tickNow - startedAt) : undefined)
  const first = timings.turnReasoningFirstAtByUserId[userId]
  const last = timings.turnReasoningLastAtByUserId[userId]
  const reasoningDurationMs =
    typeof first === 'number' && typeof last === 'number' ? Math.max(0, last - first) : undefined
  return { durationMs, reasoningDurationMs }
}

export function findLatestPlanResult(blocks: ChatBlock[], isProcessing: boolean): ExtractedPlanMetadata | null {
  if (isProcessing) return null
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (block.kind !== 'tool' || block.status !== 'success') continue
    const meta = extractPlanMetadataFromBlock(block)
    if (meta) return meta
  }
  return null
}
