import { useEffect, type RefObject } from 'react'
import type { ChatBlock } from '../../agent/types'
import { blockIdAtMessageSeq } from '../../lib/quoted-refs'
import { useChatStore } from '../../store/chat-store'
import type { Turn } from './message-timeline-turns'

/**
 * #101 溯源面：消费 quoteTrace（引用卡片「溯源」按钮设置）——目标会话已打开后，
 * 定位 seq 对应的消息 DOM（[data-message-anchor]），滚入视口并短暂高亮；历史被
 * 折叠时先展开（loadEarlierTurns）。2.5s 内找不到（深历史分页上限等）即放弃并
 * 清 trace，不假定位。
 */
export function useQuoteTrace({
  containerRef,
  activeThreadId,
  blocks,
  turns,
  hiddenTurnCount,
  loadEarlierTurns
}: {
  containerRef: RefObject<HTMLDivElement | null>
  activeThreadId: string | null
  blocks: ChatBlock[]
  turns: Turn[]
  hiddenTurnCount: number
  loadEarlierTurns: (options?: { userInitiated?: boolean }) => void
}): void {
  const quoteTrace = useChatStore((s) => s.quoteTrace)
  const setQuoteTrace = useChatStore((s) => s.setQuoteTrace)

  useEffect(() => {
    if (!quoteTrace) return
    if (quoteTrace.threadId !== activeThreadId) return
    const targetId = blockIdAtMessageSeq(blocks, quoteTrace.seq)
    if (!targetId) {
      setQuoteTrace(null)
      return
    }
    const turnIndex = turns.findIndex(
      (turn) => turn.user?.id === targetId || turn.blocks.some((block) => block.id === targetId)
    )
    if (turnIndex >= 0 && turnIndex < hiddenTurnCount) {
      loadEarlierTurns({ userInitiated: true })
    }
    let raf = 0
    const started = Date.now()
    const poll = (): void => {
      const el = containerRef.current?.querySelector(`[data-message-anchor="${targetId}"]`)
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el.classList.add('ds-quote-trace-flash')
        window.setTimeout(() => el.classList.remove('ds-quote-trace-flash'), 2200)
        setQuoteTrace(null)
        return
      }
      if (Date.now() - started > 2500) {
        setQuoteTrace(null)
        return
      }
      raf = window.requestAnimationFrame(poll)
    }
    raf = window.requestAnimationFrame(poll)
    return () => window.cancelAnimationFrame(raf)
  }, [quoteTrace, activeThreadId, blocks, turns, hiddenTurnCount, loadEarlierTurns, containerRef, setQuoteTrace])
}
