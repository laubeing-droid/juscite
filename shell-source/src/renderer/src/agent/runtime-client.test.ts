import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defaultClawSettings,
  defaultKeyboardShortcuts,
  defaultJusciteRuntimeSettings,
  defaultModelProviderSettings,
  defaultScheduleSettings,
  defaultWriteSettings,
  type AppSettingsV1
} from '@shared/app-settings'
import { rendererRuntimeClient } from './runtime-client'

function settings(apiKey: string): AppSettingsV1 {
  return {
    version: 1,
    locale: 'en',
    theme: 'system',
    uiFontScale: 'small',
    provider: defaultModelProviderSettings(),
    agents: {
      juscite: {
        ...defaultJusciteRuntimeSettings(),
        apiKey
      }
    },
    workspaceRoot: '/tmp/workspace',
    log: { enabled: false, retentionDays: 7 },
    notifications: { turnComplete: true },
    appBehavior: { openAtLogin: false, startMinimized: false, closeToTray: false },
    keyboardShortcuts: defaultKeyboardShortcuts(),
    write: defaultWriteSettings(),
    claw: defaultClawSettings(),
    schedule: defaultScheduleSettings(),
    guiUpdate: { channel: 'stable' }
  }
}

function stubDsGui(getSettings: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}): void {
  vi.stubGlobal('window', {
    dsGui: {
      getSettings,
      setSettings: vi.fn(),
      runtimeRequest: vi.fn(),
      startSse: vi.fn(),
      stopSse: vi.fn(),
      onSseEvent: vi.fn(),
      onSseEnd: vi.fn(),
      onSseError: vi.fn(),
      ...extra
    }
  })
}

/** 手控 deferred：让 bridge 调用挂起、由用例决定何时/以何值落定。 */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  rendererRuntimeClient.invalidateSettings()
  vi.unstubAllGlobals()
})

describe('rendererRuntimeClient', () => {
  it('caches settings reads until invalidated', async () => {
    const getSettings = vi.fn(async () => settings('sk-1'))
    vi.stubGlobal('window', {
      dsGui: {
        getSettings,
        setSettings: vi.fn(),
        runtimeRequest: vi.fn(),
        startSse: vi.fn(),
        stopSse: vi.fn(),
        onSseEvent: vi.fn(),
        onSseEnd: vi.fn(),
        onSseError: vi.fn()
      }
    })

    const first = await rendererRuntimeClient.getSettings()
    const second = await rendererRuntimeClient.getSettings()

    expect(first.agents.juscite.apiKey).toBe('sk-1')
    expect(second.agents.juscite.apiKey).toBe('sk-1')
    expect(getSettings).toHaveBeenCalledTimes(1)
  })

  it('refreshes the cache after setSettings', async () => {
    const getSettings = vi.fn(async () => settings('sk-1'))
    const setSettings = vi.fn(async () => settings('sk-2'))
    vi.stubGlobal('window', {
      dsGui: {
        getSettings,
        setSettings,
        runtimeRequest: vi.fn(),
        startSse: vi.fn(),
        stopSse: vi.fn(),
        onSseEvent: vi.fn(),
        onSseEnd: vi.fn(),
        onSseError: vi.fn()
      }
    })

    await rendererRuntimeClient.getSettings()
    const next = await rendererRuntimeClient.setSettings({ workspaceRoot: '/tmp/next' })
    const cached = await rendererRuntimeClient.getSettings()

    expect(next.agents.juscite.apiKey).toBe('sk-2')
    expect(cached.agents.juscite.apiKey).toBe('sk-2')
    expect(getSettings).toHaveBeenCalledTimes(1)
    expect(setSettings).toHaveBeenCalledTimes(1)
  })

  // PIT #55 (RV-08)：重连回执 {ready, port} 不是设置对象——绝不能被写入
  // cachedSettings（旧代码按 AppSettingsV1 声明并缓存，重连后
  // settings.agents.juscite 读链 TypeError）；且重连完成后缓存失效，
  // 下一次 getSettings 必须重新回 main 拉取。
  it('treats the reconnect receipt as {ready, port}, never as settings, and invalidates the cache', async () => {
    const getSettings = vi.fn(async () => settings('sk-1'))
    const reconnectRuntime = vi.fn(async () => ({ ready: true, port: 8899 }))
    vi.stubGlobal('window', {
      dsGui: {
        getSettings,
        setSettings: vi.fn(),
        reconnectRuntime,
        runtimeRequest: vi.fn(),
        startSse: vi.fn(),
        stopSse: vi.fn(),
        onSseEvent: vi.fn(),
        onSseEnd: vi.fn(),
        onSseError: vi.fn()
      }
    })

    // 先建立缓存（第 1 次 getSettings）。
    await rendererRuntimeClient.getSettings()

    // 回执形状逐字段：不是 AppSettingsV1（无 agents 键）。
    const receipt = await rendererRuntimeClient.reconnectRuntime()
    expect(receipt).toEqual({ ready: true, port: 8899 })
    expect('agents' in receipt).toBe(false)

    // 重连前的缓存（sk-1）已被重连失效：下一次 getSettings 重新回 main（第 2 次）。
    await rendererRuntimeClient.getSettings()
    expect(getSettings).toHaveBeenCalledTimes(2)
  })

  // PIT #83 (RV-36)：失败读不得被缓存——首次 bridge 拒绝后，普通 getSettings
  // 消费者（无 forceRefresh，如 DocumentWritingContext.tsx:379）必须能重试。
  // 旧码把 finally 派生 Promise 存进 settingsPromise 却与内层 task 比较（恒
  // false）：连续两次调用底层 calls=1、两次都拿到原错误，且派生 Promise 游离
  // 拒绝=额外 unhandledRejection。
  it('retries with a fresh bridge call after a rejected read and leaves no floating rejection', async () => {
    const getSettings = vi
      .fn()
      .mockRejectedValueOnce(new Error('bridge transient failure'))
      .mockResolvedValueOnce(settings('sk-1'))
    stubDsGui(getSettings)

    const rejections: unknown[] = []
    const onRejection = (reason: unknown): void => {
      rejections.push(reason)
    }
    // web tsconfig 无 node types（TS2591）、vitest DOM 环境的 globalThis 是
    // window——经 globalThis.process 通道挂 unhandledRejection 陷阱（运行时同
    // 一 node process，首跑直用 process 已证可达）
    const proc = (
      globalThis as unknown as {
        process: {
          on: (ev: string, cb: (reason: unknown) => void) => unknown
          off: (ev: string, cb: (reason: unknown) => void) => unknown
        }
      }
    ).process
    proc.on('unhandledRejection', onRejection)
    try {
      await expect(rendererRuntimeClient.getSettings()).rejects.toThrow('bridge transient failure')
      // 失败缓存已清理：下一次调用发起全新 bridge（旧码 calls=1 且复用原错误）
      const second = await rendererRuntimeClient.getSettings()
      expect(second.agents.juscite.apiKey).toBe('sk-1')
      expect(getSettings).toHaveBeenCalledTimes(2)

      // 无游离派生 Promise 拒绝（旧码的 finally 派生 Promise 无人接手）
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(rejections).toEqual([])
    } finally {
      proc.off('unhandledRejection', onRejection)
    }
  })

  // PIT #83 同根：缓存与返回必须是同一个 trackedPromise——并发读者共享一次
  // bridge 调用（旧码返回内层 task、缓存 finally 派生件，去重形状碰巧成立但
  // 清理失效；本用例钉「同一 Promise 引用 + 单次 bridge」的修复面）。
  it('shares one tracked promise across concurrent readers', async () => {
    const gate = deferred<AppSettingsV1>()
    const getSettings = vi.fn(() => gate.promise)
    stubDsGui(getSettings)

    const p1 = rendererRuntimeClient.getSettings()
    const p2 = rendererRuntimeClient.getSettings()
    gate.resolve(settings('sk-shared'))
    const [a, b] = await Promise.all([p1, p2])

    // async 方法各自包一层外层 Promise，身份钉在共享的同一笔 bridge 调用上
    expect(a.agents.juscite.apiKey).toBe('sk-shared')
    expect(b.agents.juscite.apiKey).toBe('sk-shared')
    expect(getSettings).toHaveBeenCalledTimes(1)
  })

  // PIT #83 处置后半（请求代际）：setSettings 落定后，在途旧响应不得把过时
  // 设置写回缓存——旧响应的调用方仍拿到自己的返回值，但缓存保留 setSettings
  // 的新值，下一次 getSettings 零 bridge 直读缓存。
  it('keeps the newer cache when a stale in-flight read lands after setSettings', async () => {
    const gate = deferred<AppSettingsV1>()
    const getSettings = vi.fn(() => gate.promise)
    const setSettings = vi.fn(async () => settings('sk-new'))
    stubDsGui(getSettings, { setSettings })

    const stale = rendererRuntimeClient.getSettings()
    await rendererRuntimeClient.setSettings({ workspaceRoot: '/tmp/next' })
    gate.resolve(settings('sk-stale')) // 旧响应在 setSettings 之后才落定

    expect((await stale).agents.juscite.apiKey).toBe('sk-stale') // 旧调用方拿自己的返回值
    const cached = await rendererRuntimeClient.getSettings()
    expect(cached.agents.juscite.apiKey).toBe('sk-new') // 缓存不被旧响应覆盖
    expect(getSettings).toHaveBeenCalledTimes(1) // 且不因覆盖而失效重拉
  })

  // PIT #83 代际（invalidate 面，重连路径 invalidateSettings 同款）：失效后在
  // 途旧响应也不得回填缓存——下一次 getSettings 必须真正回 main 重拉。
  it('does not repopulate the cache from a stale read after invalidation', async () => {
    const first = deferred<AppSettingsV1>()
    const second = deferred<AppSettingsV1>()
    const gates = [first, second]
    const getSettings = vi.fn(() => gates.shift()!.promise)
    stubDsGui(getSettings)

    const stale = rendererRuntimeClient.getSettings()
    rendererRuntimeClient.invalidateSettings() // 重连等路径的失效
    first.resolve(settings('sk-stale'))
    expect((await stale).agents.juscite.apiKey).toBe('sk-stale') // 旧调用方不受影响

    const next = rendererRuntimeClient.getSettings()
    second.resolve(settings('sk-fresh'))
    const value = await next
    expect(value.agents.juscite.apiKey).toBe('sk-fresh')
    expect(getSettings).toHaveBeenCalledTimes(2) // 真正回 main 重拉（未吃旧响应）
    await rendererRuntimeClient.getSettings() // 落定后读缓存，零新 bridge
    expect(getSettings).toHaveBeenCalledTimes(2)
  })
})
