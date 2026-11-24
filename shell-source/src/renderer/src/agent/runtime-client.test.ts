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
})
