// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ChatBlock } from '../agent/types'
import { dispatchJusciteRuntimeEvent } from '../agent/juscite-mapper-events'
import { deriveTurnSections } from '../components/chat/derive-turn-sections'
import { MessageBubble } from '../components/chat/message-timeline-bubbles'
import { describeRuntimeError } from './format-runtime-error'
import { classifyTransportError, dedupeTurnErrorBlocks } from './transport-error-message'
import { buildThreadEventSink } from '../store/chat-store-runtime-sink'
import type { ChatState } from '../store/chat-store-types'

function makeSinkHarness(initial: Partial<ChatState> = {}) {
  let state = {
    activeThreadId: 'thr-1',
    threads: [],
    blocks: [{ kind: 'user', id: 'u-1', text: '测试断网' }],
    busy: true,
    currentTurnId: 'turn-1',
    currentTurnUserId: 'u-1',
    liveAssistant: '',
    liveReasoning: '',
    lastSeq: 0,
    appliedSeq: 0,
    error: null,
    runtimeErrorDetail: null,
    turnStartedAtByUserId: {},
    turnDurationByUserId: {},
    turnReasoningFirstAtByUserId: {},
    turnReasoningLastAtByUserId: {},
    watchTurnCompletion: {},
    unreadThreadIds: {},
    usageRefreshKey: 0,
    refreshThreads: vi.fn(async () => undefined),
    drainQueuedMessages: vi.fn(async () => undefined),
    ...initial
  } as unknown as ChatState

  const set = (partial: Partial<ChatState> | ((s: ChatState) => Partial<ChatState>)): void => {
    const patch = typeof partial === 'function' ? partial(state) : partial
    state = { ...state, ...patch }
  }
  const get = (): ChatState => state
  return { getState: get, set, get }
}

describe('transport error Chinese mapping (#221)', () => {
  it.each([
    ['terminated: read ECONNRESET', 'connection_reset', '与模型服务的连接被中断'],
    ['read ECONNRESET', 'connection_reset', '与模型服务的连接被中断'],
    ['socket hang up', 'connection_reset', '与模型服务的连接被中断'],
    ['connect ECONNREFUSED 127.0.0.1:11434', 'connection_refused', '无法连接到模型服务'],
    ['connect ETIMEDOUT 10.0.0.1:443', 'connection_timeout', '连接模型服务超时'],
    ['getaddrinfo ENOTFOUND api.example.com', 'dns_resolution_failed', '无法解析模型服务地址'],
    ['fetch failed', 'fetch_failed', '无法连接到模型服务'],
    ['event stream silent for over 150s - turn finalized by guardrail', 'upstream_stream_silent', '模型服务长时间未返回内容']
  ])('maps "%s" to %s with natural Chinese message', (raw, expectedCode, expectedSnippet) => {
    const match = classifyTransportError(raw)
    expect(match).not.toBeNull()
    expect(match?.code).toBe(expectedCode)
    expect(match?.message).toContain(expectedSnippet)
  })

  it('preserves raw technical details in describeRuntimeError while presenting natural Chinese summary', () => {
    const view = describeRuntimeError(new Error('terminated: read ECONNRESET'))
    expect(view.code).toBe('connection_reset')
    expect(view.summary).toBe('与模型服务的连接被中断，请检查网络后重试')
    expect(view.detail).toContain('terminated: read ECONNRESET')
  })
})

describe('same-turn error deduplication and silent-waiting status (#221, #219)', () => {
  it('deduplicates item_created error + turn_failed for the same RST drop into a single Chinese error bar and logs raw details', async () => {
    const logError = vi.fn(async () => undefined)
    ;(window as unknown as { dsGui: unknown }).dsGui = { logError }
    try {
      const { getState, set, get } = makeSinkHarness()
      const sink = buildThreadEventSink(set, get, { threadId: 'thr-1' })

      await dispatchJusciteRuntimeEvent({
        kind: 'item_created',
        turnId: 'turn-1',
        item: {
          id: 'item-err-1', turnId: 'turn-1', threadId: 'thr-1', role: 'system',
          status: 'failed', createdAt: new Date().toISOString(), kind: 'error',
          message: 'terminated: read ECONNRESET'
        }
      }, sink, async () => undefined)

      await dispatchJusciteRuntimeEvent({
        kind: 'turn_failed',
        turnId: 'turn-1',
        message: 'terminated: read ECONNRESET'
      }, sink, async () => undefined)

      const errorBlocks = getState().blocks.filter((b) => b.kind === 'system' && b.severity === 'error')
      expect(errorBlocks).toHaveLength(1)
      expect(errorBlocks[0]).toMatchObject({
        kind: 'system',
        severity: 'error',
        code: 'connection_reset',
        text: '与模型服务的连接被中断，请检查网络后重试'
      })
      expect(errorBlocks[0]?.kind === 'system' ? errorBlocks[0].detail : '').toContain('terminated: read ECONNRESET')
      expect(logError).toHaveBeenCalledWith(
        'turn-error',
        'terminated: read ECONNRESET',
        expect.objectContaining({ code: 'connection_reset' })
      )
    } finally {
      delete (window as unknown as { dsGui?: unknown }).dsGui
    }
  })

  it('deduplicates pre-existing duplicate same-cause errors in a turn during timeline rendering while preserving separate turns', () => {
    const blocks: ChatBlock[] = [
      { kind: 'user', id: 'u-1', text: 'first' },
      { kind: 'system', id: 'err-a', text: '与模型服务的连接被中断，请检查网络后重试', code: 'connection_reset', detail: 'terminated: read ECONNRESET', severity: 'error' },
      { kind: 'system', id: 'err-b', text: 'terminated: read ECONNRESET', severity: 'error' },
      { kind: 'user', id: 'u-2', text: 'second' },
      { kind: 'system', id: 'err-c', text: '与模型服务的连接被中断，请检查网络后重试', code: 'connection_reset', severity: 'error' }
    ]
    const deduped = dedupeTurnErrorBlocks(blocks)
    expect(deduped.filter((b) => b.kind === 'system')).toHaveLength(2)

    const sections = deriveTurnSections({
      turn: { user: blocks[0] as Extract<ChatBlock, { kind: 'user' }>, blocks: blocks.slice(1, 3) },
      isProcessing: false,
      liveProcessText: '',
      liveContent: '',
      workspaceRoot: ''
    })
    expect(sections.processBlocks).toHaveLength(1)
    const html = renderToStaticMarkup(createElement(MessageBubble, { block: sections.processBlocks[0]! }))
    expect(html).toContain('与模型服务的连接被中断，请检查网络后重试')
    expect(html).not.toContain('terminated: read ECONNRESET')
  })

  it('routes #219 upstream_silent_waiting SSE status event into a visible warning progress block without ending busy', async () => {
    const { getState, set, get } = makeSinkHarness()
    const sink = buildThreadEventSink(set, get, { threadId: 'thr-1' })

    await dispatchJusciteRuntimeEvent({
      kind: 'error',
      code: 'upstream_silent_waiting',
      turnId: 'turn-1',
      message: '上游模型服务暂未响应，仍在等待中，可随时点击停止'
    }, sink, async () => undefined)

    const state = getState()
    expect(state.busy).toBe(true)
    const statusBlocks = state.blocks.filter((b) => b.kind === 'system')
    expect(statusBlocks).toHaveLength(1)
    expect(statusBlocks[0]).toMatchObject({
      kind: 'system',
      code: 'upstream_silent_waiting',
      severity: 'warning',
      text: '上游模型服务暂未响应，仍在等待中，可随时点击停止'
    })
  })
})
