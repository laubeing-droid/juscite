import { describe, expect, it } from 'vitest'
import type { ChatBlock } from '../agent/types'
import { chatBlockFromItem } from '../agent/juscite-mapper'
import {
  blockIdAtMessageSeq,
  messageSeqMap,
  quotedRefsIssue,
  wireQuotedRefs,
  type ComposerQuotedRef
} from './quoted-refs'

const blocks: ChatBlock[] = [
  { kind: 'user', id: 'u1', text: '第一条' },
  { kind: 'tool', id: 't1', summary: 'tool', status: 'success' },
  { kind: 'assistant', id: 'a1', text: '回答一' },
  { kind: 'user', id: 'u2', text: '第二条' },
  { kind: 'assistant', id: 'a2', text: '回答二' }
]

describe('quoted-refs seq 口径（#101）', () => {
  it('messageSeqMap 只数 user/assistant，1-based 跳过工具块', () => {
    const map = messageSeqMap(blocks)
    expect([...map.entries()]).toEqual([
      ['u1', 1],
      ['a1', 2],
      ['u2', 3],
      ['a2', 4]
    ])
  })

  it('blockIdAtMessageSeq 按同口径定位；越界返回 null', () => {
    expect(blockIdAtMessageSeq(blocks, 1)).toBe('u1')
    expect(blockIdAtMessageSeq(blocks, 2)).toBe('a1')
    expect(blockIdAtMessageSeq(blocks, 4)).toBe('a2')
    expect(blockIdAtMessageSeq(blocks, 5)).toBeNull()
    expect(blockIdAtMessageSeq([], 1)).toBeNull()
  })
})

describe('quoted-refs 发送面（#101）', () => {
  it('wireQuotedRefs 剥离展示字段 sourceTitle，保持 schema 闭集', () => {
    const ref: ComposerQuotedRef = {
      sourceThread: 'thr_a',
      sourceSeq: 2,
      text: '片段',
      comment: '批注',
      sourceTitle: '旧会话'
    }
    expect(wireQuotedRefs([ref])).toEqual([
      { sourceThread: 'thr_a', sourceSeq: 2, text: '片段', comment: '批注' }
    ])
  })

  it('quotedRefsIssue：超上限/缺源/坏序位/空片段/超长各具名', () => {
    const ok: ComposerQuotedRef = { sourceThread: 'thr_a', sourceSeq: 1, text: '片段' }
    expect(quotedRefsIssue([ok])).toBeNull()
    const tooMany = Array.from({ length: 11 }, () => ok)
    expect(quotedRefsIssue(tooMany)?.startsWith('quotedTooMany')).toBe(true)
    expect(quotedRefsIssue([{ ...ok, sourceThread: ' ' }])).toMatch(/^quotedMissingSource/)
    expect(quotedRefsIssue([{ ...ok, sourceSeq: 0 }])).toMatch(/^quotedBadSeq/)
    expect(quotedRefsIssue([{ ...ok, text: '  ' }])).toMatch(/^quotedEmptyText/)
    expect(quotedRefsIssue([{ ...ok, text: 'x'.repeat(4001) }])).toMatch(/^quotedTextTooLong/)
    expect(quotedRefsIssue([{ ...ok, comment: 'x'.repeat(1001) }])).toMatch(/^quotedCommentTooLong/)
  })
})

describe('quoted-refs 回读面（#101 mapper）', () => {
  it('chatBlockFromItem 把 user_message 的 quoted 规范进 meta', () => {
    const block = chatBlockFromItem({
      id: 'item_u1',
      turnId: 'turn_1',
      threadId: 'thr_a',
      role: 'user',
      status: 'completed',
      createdAt: '2026-11-24T00:00:00.000Z',
      kind: 'user_message',
      text: '带引用的消息',
      quoted: [
        { sourceThread: 'thr_b', sourceSeq: 3, text: '历史片段', comment: '看这条' },
        { sourceThread: '', sourceSeq: 0, text: '' }
      ]
    })
    expect(block?.kind).toBe('user')
    if (block?.kind !== 'user') return
    expect(block.meta?.quoted).toEqual([
      { sourceThread: 'thr_b', sourceSeq: 3, text: '历史片段', comment: '看这条' }
    ])
  })

  it('quoted 缺失/坏形不产生 meta.quoted', () => {
    const block = chatBlockFromItem({
      id: 'item_u2',
      turnId: 'turn_1',
      threadId: 'thr_a',
      role: 'user',
      status: 'completed',
      createdAt: '2026-11-24T00:00:00.000Z',
      kind: 'user_message',
      text: '普通消息',
      quoted: [{ sourceThread: 'thr_b', sourceSeq: 0, text: '' }]
    })
    if (block?.kind !== 'user') throw new Error('expected user block')
    expect(block.meta?.quoted).toBeUndefined()
  })
})
