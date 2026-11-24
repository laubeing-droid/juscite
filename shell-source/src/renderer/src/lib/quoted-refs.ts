import type { ChatBlock, QuotedRef } from '../agent/types'

/**
 * #101 会话引用批注 - composer/timeline 共用面：
 * - sourceSeq 口径=源会话 user/assistant 消息的 1-based 序位（时间线顺序，
 *   与工具/审批块无关）；选片段、溯源定位两侧都按同一口径计算。
 * - 上限与 runtime validateQuotedRefs 门同源（超限=壳侧拒收，不假发送）。
 */

export const QUOTED_MAX_REFS = 10
export const QUOTED_MAX_TEXT_CHARS = 4000
export const QUOTED_MAX_COMMENT_CHARS = 1000

export type ComposerQuotedRef = QuotedRef & {
  /** 源会话标题（仅展示；发送前剥离，不进 wire schema）。 */
  sourceTitle?: string
}

/** user/assistant 消息（引用与溯源认这两类为「消息」）。 */
export function isMessageBlock(block: ChatBlock): boolean {
  return block.kind === 'user' || block.kind === 'assistant'
}

/** 1-based seq map: blockId -> 源会话内 user/assistant 序位。 */
export function messageSeqMap(blocks: ChatBlock[]): Map<string, number> {
  const map = new Map<string, number>()
  let seq = 0
  for (const block of blocks) {
    if (!isMessageBlock(block)) continue
    seq += 1
    map.set(block.id, seq)
  }
  return map
}

/** seq -> blockId（溯源定位用；越界/空返回 null）。 */
export function blockIdAtMessageSeq(blocks: ChatBlock[], seq: number): string | null {
  let count = 0
  for (const block of blocks) {
    if (!isMessageBlock(block)) continue
    count += 1
    if (count === seq) return block.id
  }
  return null
}

/** 发送前剥离展示字段，得到 wire schema 形（顺序保持用户编排）。 */
export function wireQuotedRefs(refs: ComposerQuotedRef[]): QuotedRef[] {
  return refs.map(({ sourceTitle: _sourceTitle, ...ref }) => ref)
}

/** 壳侧预检（与 runtime validateQuotedRefs 同口径；问题返回具名串，null=可发）。 */
export function quotedRefsIssue(refs: ComposerQuotedRef[]): string | null {
  if (refs.length > QUOTED_MAX_REFS) return `quotedTooMany|${QUOTED_MAX_REFS}`
  for (let index = 0; index < refs.length; index += 1) {
    const ref = refs[index]
    if (!ref.sourceThread.trim()) return `quotedMissingSource|${index}`
    if (!Number.isInteger(ref.sourceSeq) || ref.sourceSeq < 1) return `quotedBadSeq|${index}`
    if (!ref.text.trim()) return `quotedEmptyText|${index}`
    if (ref.text.length > QUOTED_MAX_TEXT_CHARS) return `quotedTextTooLong|${index}`
    if ((ref.comment?.length ?? 0) > QUOTED_MAX_COMMENT_CHARS) return `quotedCommentTooLong|${index}`
  }
  return null
}
