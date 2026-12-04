import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatState, ChatStoreGet, ChatStoreSet } from './chat-store-types'

const registryMock = vi.hoisted(() => ({
  getProvider: vi.fn()
}))

const runtimeClientMock = vi.hoisted(() => ({
  getSettings: vi.fn()
}))

vi.mock('../agent/registry', () => ({
  getProvider: registryMock.getProvider
}))

vi.mock('../agent/runtime-client', () => ({
  rendererRuntimeClient: runtimeClientMock
}))

import { createThreadActions } from './chat-store-thread-actions'
import { clearBusyWatchdog, stopTurnCompletionPoll } from './chat-store-schedulers'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function firstMessageFixture() {
  const thread = (id: string, workspace = '/workspace') => ({
    id, workspace, title: 'New conversation',
    createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z'
  })
  const details = new Map<string, { blocks: ChatState['blocks']; latestSeq: number; threadStatus: string }>()
  let sequence = 0
  const provider = {
    createThread: vi.fn(async ({ workspace }: { workspace: string }) => thread('thr_' + ++sequence, workspace)),
    getThreadDetail: vi.fn(async (id: string) => details.get(id) ?? { blocks: [], latestSeq: 0, threadStatus: 'idle' }),
    subscribeThreadEvents: vi.fn(() => new Promise<void>(() => undefined)),
    renameThread: vi.fn(async () => undefined),
    sendUserMessage: vi.fn(async (id: string, text: string) => {
      const userMessageItemId = 'user-' + id
      details.set(id, { latestSeq: 2, threadStatus: 'idle', blocks: [
        { kind: 'user', id: userMessageItemId, text },
        { kind: 'assistant', id: 'reply-' + id, text: 'Reply to ' + text, status: 'completed' }
      ] as ChatState['blocks'] })
      return { turnId: 'turn-' + id, userMessageItemId }
    })
  }
  registryMock.getProvider.mockReturnValue(provider)
  runtimeClientMock.getSettings.mockResolvedValue({ workspaceRoot: '/workspace' })
  const state = {
    route: 'chat', runtimeConnection: 'ready', activeThreadId: null,
    activeThreadGoal: null, activeThreadTodos: null, blocks: [], busy: false,
    codeWorkspaceRoots: ['/workspace'], threads: [], clawChannels: [],
    watchTurnCompletion: {}, unreadThreadIds: {}, currentTurnId: null,
    currentTurnUserId: null, error: null, lastSeq: 0, liveAssistant: '',
    liveReasoning: '', queuedMessages: [], composerModel: '',
    turnStartedAtByUserId: {}, turnDurationByUserId: {},
    turnReasoningFirstAtByUserId: {}, turnReasoningLastAtByUserId: {},
    inspectorSelectedId: null, refreshThreads: vi.fn(async () => undefined),
    probeRuntime: vi.fn(async () => undefined)
  } as unknown as ChatState
  const get: ChatStoreGet = () => state
  const set: ChatStoreSet = partial => Object.assign(state, typeof partial === 'function' ? partial(state) : partial)
  const actions = createThreadActions({ set, get, sseAbortRef: { current: null } })
  Object.assign(state, actions)
  return { state, actions, provider, thread }
}

describe('createThreadActions recovery', () => {
  beforeEach(() => {
    registryMock.getProvider.mockReset()
    runtimeClientMock.getSettings.mockReset()
    stopTurnCompletionPoll()
  })
  afterEach(() => {
    clearBusyWatchdog()
    stopTurnCompletionPoll()
  })

  it('sends the immediate first message to the pending new conversation and keeps its reply selected', async () => {
    const { state, actions, provider, thread } = firstMessageFixture()
    const pending = deferred<ReturnType<typeof thread>>()
    const entered = deferred<void>()
    provider.createThread.mockImplementationOnce(() => { entered.resolve(); return pending.promise })
    const creating = actions.createThread({ forceNew: true })
    await entered.promise
    const sending = actions.sendMessage('first message')
    // Drain runnable promise continuations, with only the controlled create held.
    await new Promise<void>(done => setImmediate(done))
    pending.resolve(thread('thr_clicked'))
    await creating
    expect(await sending).toBe(true)
    await actions.recoverActiveTurn()
    expect(state.activeThreadId).toBe(provider.sendUserMessage.mock.calls[0][0])
    expect(provider.createThread).toHaveBeenCalledTimes(1)
    expect(provider.sendUserMessage).toHaveBeenCalledWith('thr_clicked', 'first message', expect.any(Object))
    expect(state.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'user', text: 'first message' }),
      expect.objectContaining({ kind: 'assistant', text: 'Reply to first message' })
    ]))
  })

  it('preserves explicit forceNew and a different workspace instead of deduplicating their creation', async () => {
    const { actions, provider } = firstMessageFixture()
    await actions.createThread({ forceNew: true })
    await actions.createThread({ forceNew: true })
    await actions.createThread({ workspaceRoot: '/other-workspace' })
    expect(provider.createThread.mock.calls.map(([options]) => options.workspace)).toEqual([
      '/workspace', '/workspace', '/other-workspace'
    ])
  })

  it('keeps the pending first input unsent when its requested conversation cannot be created', async () => {
    const { state, actions, provider, thread } = firstMessageFixture()
    const pending = deferred<ReturnType<typeof thread>>()
    const entered = deferred<void>()
    provider.createThread.mockImplementationOnce(() => { entered.resolve(); return pending.promise })
    const creating = actions.createThread({ forceNew: true, workspaceRoot: '/requested-workspace' })
    await entered.promise
    const sending = actions.sendMessage('keep this first message')
    await new Promise<void>(done => setImmediate(done))
    pending.reject(new Error('synthetic create failure'))
    await creating
    expect(await sending).toBe(false)
    expect(provider.createThread).toHaveBeenCalledTimes(1)
    expect(provider.sendUserMessage).not.toHaveBeenCalled()
    expect(state.activeThreadId).toBeNull()
    expect(state.busy).toBe(false)
    expect(state.blocks).toEqual([])
    expect(state.error).toContain('synthetic create failure')
  })

  it('shows a blank conversation immediately while the previous turn keeps running', async () => {
    const previousAbort = new AbortController()
    const previousThread = {
      id: 'thr_running',
      title: 'Running task',
      workspace: '/workspace',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z'
    }
    const createdThread = {
      id: 'thr_new',
      title: 'New conversation',
      workspace: '/workspace',
      createdAt: '2026-08-01T00:00:01.000Z',
      updatedAt: '2026-08-01T00:00:01.000Z'
    }
    let resolveCreate!: (thread: typeof createdThread) => void
    const createResult = new Promise<typeof createdThread>((resolve) => {
      resolveCreate = resolve
    })
    const provider = {
      createThread: vi.fn(() => createResult),
      getThreadDetail: vi.fn(async (threadId: string) =>
        threadId === previousThread.id
          ? {
              blocks: [{ kind: 'user' as const, id: 'user_1', text: 'keep working' }],
              latestSeq: 1,
              threadStatus: 'running'
            }
          : { blocks: [], latestSeq: 0, threadStatus: 'idle' }
      ),
      subscribeThreadEvents: vi.fn(async () => undefined)
    }
    registryMock.getProvider.mockReturnValue(provider)
    runtimeClientMock.getSettings.mockResolvedValue({ workspaceRoot: '/workspace' })

    const refreshThreads = vi.fn(async () => undefined)
    const state = {
      runtimeConnection: 'ready',
      activeThreadId: previousThread.id,
      activeThreadGoal: null,
      activeThreadTodos: null,
      blocks: [{ kind: 'user', id: 'user_1', text: 'keep working' }],
      busy: true,
      codeWorkspaceRoots: ['/workspace'],
      threads: [previousThread],
      clawChannels: [],
      watchTurnCompletion: {},
      unreadThreadIds: {},
      currentTurnId: 'turn_1',
      currentTurnUserId: 'user_1',
      error: null,
      lastSeq: 1,
      liveAssistant: '',
      liveReasoning: '',
      queuedMessages: [],
      turnStartedAtByUserId: {},
      turnDurationByUserId: {},
      turnReasoningFirstAtByUserId: {},
      turnReasoningLastAtByUserId: {},
      inspectorSelectedId: null,
      refreshThreads,
      probeRuntime: vi.fn(async () => undefined)
    } as unknown as ChatState
    const get: ChatStoreGet = () => state
    const set: ChatStoreSet = (partial) => {
      const update = typeof partial === 'function' ? partial(state) : partial
      Object.assign(state, update)
    }
    const sseAbortRef = { current: previousAbort as AbortController | null }
    const actions = createThreadActions({ set, get, sseAbortRef })
    state.createThread = actions.createThread
    state.selectThread = actions.selectThread

    const creating = actions.createThread()

    expect(state.activeThreadId).toBeNull()
    expect(state.blocks).toEqual([])
    expect(state.busy).toBe(false)
    expect(state.watchTurnCompletion).toEqual({ [previousThread.id]: true })
    expect(previousAbort.signal.aborted).toBe(true)
    expect(provider.createThread).not.toHaveBeenCalled()

    resolveCreate(createdThread)
    await creating

    expect(state.activeThreadId).toBe(createdThread.id)
    expect(provider.createThread).toHaveBeenCalledTimes(1)
    expect(refreshThreads).toHaveBeenCalledTimes(1)
    stopTurnCompletionPoll()
  })

  it('shares one active-turn recovery request across concurrent callers', async () => {
    let resolveDetail!: (value: {
      blocks: []
      latestSeq: number
      threadStatus: string
    }) => void
    const detail = new Promise<{
      blocks: []
      latestSeq: number
      threadStatus: string
    }>((resolve) => {
      resolveDetail = resolve
    })
    const provider = {
      getThreadDetail: vi.fn(() => detail),
      subscribeThreadEvents: vi.fn(() => new Promise<void>(() => undefined))
    }
    registryMock.getProvider.mockReturnValue(provider)

    const drainQueuedMessages = vi.fn(async () => undefined)
    const state = {
      activeThreadId: 'thr_1',
      activeThreadGoal: null,
      activeThreadTodos: null,
      blocks: [],
      busy: true,
      currentTurnId: 'turn_1',
      currentTurnUserId: 'user_1',
      drainQueuedMessages,
      error: null,
      lastSeq: 0,
      liveAssistant: '',
      liveReasoning: '',
      queuedMessages: [{ id: 'q-1', text: 'next' }],
      turnDurationByUserId: {}
    } as unknown as ChatState
    const get: ChatStoreGet = () => state
    const set: ChatStoreSet = (partial) => {
      const update = typeof partial === 'function' ? partial(state) : partial
      Object.assign(state, update)
    }
    const actions = createThreadActions({
      set,
      get,
      sseAbortRef: { current: null }
    })
    state.recoverActiveTurn = actions.recoverActiveTurn

    const first = actions.recoverActiveTurn()
    const second = actions.recoverActiveTurn()

    expect(first).toBe(second)
    expect(provider.getThreadDetail).toHaveBeenCalledTimes(1)
    resolveDetail({ blocks: [], latestSeq: 7, threadStatus: 'idle' })
    await Promise.all([first, second])

    expect(state.busy).toBe(false)
    expect(state.error).toBeNull()
    expect(drainQueuedMessages).toHaveBeenCalledTimes(1)
  })

  it('keeps background event-stream recovery silent while the snapshot is pending', async () => {
    vi.useFakeTimers()
    try {
      let resolveDetail!: (value: {
        blocks: []
        latestSeq: number
        threadStatus: string
      }) => void
      const detail = new Promise<{
        blocks: []
        latestSeq: number
        threadStatus: string
      }>((resolve) => {
        resolveDetail = resolve
      })
      const provider = {
        getThreadDetail: vi.fn(() => detail),
        subscribeThreadEvents: vi.fn(() => new Promise<void>(() => undefined))
      }
      registryMock.getProvider.mockReturnValue(provider)

      const state = {
        activeThreadId: 'thr_slow_recovery',
        activeThreadGoal: null,
        activeThreadTodos: null,
        blocks: [],
        busy: true,
        currentTurnId: 'turn_1',
        currentTurnUserId: 'user_1',
        drainQueuedMessages: vi.fn(async () => undefined),
        error: null,
        lastSeq: 0,
        liveAssistant: '',
        liveReasoning: '',
        queuedMessages: [],
        turnDurationByUserId: {}
      } as unknown as ChatState
      const get: ChatStoreGet = () => state
      const set: ChatStoreSet = (partial) => {
        const update = typeof partial === 'function' ? partial(state) : partial
        Object.assign(state, update)
      }
      const actions = createThreadActions({
        set,
        get,
        sseAbortRef: { current: null }
      })

      const recovery = actions.recoverActiveTurn()
      await vi.advanceTimersByTimeAsync(5_000)

      expect(state.error).toBeNull()

      resolveDetail({ blocks: [], latestSeq: 5, threadStatus: 'idle' })
      await recovery
    } finally {
      vi.useRealTimers()
    }
  })

  it('settles residual running blocks when threadStatus is not running (recovery loop guard)', async () => {
    const provider = {
      getThreadDetail: vi.fn(async () => ({
        blocks: [
          { kind: 'user', id: 'user_1', text: 'run research' },
          {
            kind: 'tool',
            id: 'tool_1',
            summary: 'Searching',
            status: 'running',
            toolKind: 'command_execution'
          }
        ],
        latestSeq: 9,
        threadStatus: 'idle'
      })),
      subscribeThreadEvents: vi.fn(async () => undefined)
    }
    registryMock.getProvider.mockReturnValue(provider)

    const state = {
      activeThreadId: 'thr_1',
      activeThreadGoal: null,
      activeThreadTodos: null,
      blocks: [
        { kind: 'user', id: 'user_1', text: 'run research' },
        {
          kind: 'tool',
          id: 'tool_1',
          summary: 'Searching',
          status: 'running',
          toolKind: 'command_execution'
        }
      ],
      busy: true,
      currentTurnId: 'turn_1',
      currentTurnUserId: 'user_1',
      error: null,
      lastSeq: 0,
      liveAssistant: '',
      liveReasoning: '',
      queuedMessages: [],
      turnDurationByUserId: {}
    } as unknown as ChatState
    const get: ChatStoreGet = () => state
    const set: ChatStoreSet = (partial) => {
      const update = typeof partial === 'function' ? partial(state) : partial
      Object.assign(state, update)
    }
    const actions = createThreadActions({
      set,
      get,
      sseAbortRef: { current: null }
    })
    state.recoverActiveTurn = actions.recoverActiveTurn

    const recovered = await actions.recoverActiveTurn()

    // 服务端 thread 已 idle，但本地有残留 running 块：应结算为 error 而非误判仍在跑。
    expect(recovered).toBe(false)
    expect(state.busy).toBe(false)
    expect(state.blocks.find((block) => block.id === 'tool_1')).toMatchObject({
      status: 'error'
    })
  })
})
