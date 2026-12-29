// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeConnectionStatus } from '../agent/types'

const getSettingsMock = vi.hoisted(() => vi.fn())
vi.mock('../agent/runtime-client', () => ({
  rendererRuntimeClient: { getSettings: getSettingsMock }
}))

import { UpstreamOfflineBanner } from './UpstreamOfflineBanner'
import { useUpstreamReachability } from './use-upstream-reachability'

function ReachabilityHarness(props: {
  runtimeConnection: RuntimeConnectionStatus
  hasLiveOutput?: boolean
  assistantBlockCount?: number
}) {
  const reachability = useUpstreamReachability({
    runtimeConnection: props.runtimeConnection,
    hasLiveOutput: props.hasLiveOutput ?? false,
    assistantBlockCount: props.assistantBlockCount ?? 0
  })
  return createElement(
    'div',
    null,
    reachability.status === 'unreachable'
      ? createElement(UpstreamOfflineBanner, {
          checking: reachability.checking,
          onRetry: reachability.retry
        })
      : createElement('div', { 'data-probe-status': reachability.status })
  )
}

async function flushPromises(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('UpstreamOfflineBanner and cold-restart reachability (#220)', () => {
  let host: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    getSettingsMock.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    host.remove()
    delete (window as unknown as { dsGui?: unknown }).dsGui
  })

  it('shows non-blocking offline banner on cold restart before sending, supports retry, and auto-clears on recovery', async () => {
    const fetchEndpointModels = vi.fn()
      .mockResolvedValueOnce({ ok: false, reachable: false, message: 'The operation was aborted due to timeout' })
      .mockResolvedValueOnce({ ok: true, reachable: true, modelIds: [] })
    ;(window as unknown as { dsGui: unknown }).dsGui = { fetchEndpointModels }
    getSettingsMock.mockResolvedValue({
      agents: { juscite: { baseUrl: 'http://127.0.0.1:11434/v1', providerId: 'ollama', endpointFormat: 'chat_completions', apiKey: 'placeholder-key-must-not-be-sent' } }
    })

    act(() => {
      root.render(createElement(ReachabilityHarness, { runtimeConnection: 'ready' }))
    })
    await flushPromises()

    expect(fetchEndpointModels).toHaveBeenCalledTimes(1)
    // Verify probe never sends API keys and uses probeOnly + short 3s timeout
    expect(fetchEndpointModels).toHaveBeenCalledWith('http://127.0.0.1:11434/v1', '', {
      providerId: 'ollama',
      endpointFormat: 'chat_completions',
      probeOnly: true,
      timeoutMs: 3_000
    })

    const banner = host.querySelector('[data-offline-banner="true"]')
    expect(banner).not.toBeNull()
    expect(banner?.getAttribute('role')).toBe('status')
    expect(banner?.textContent).toContain('当前无法连接模型服务，发送消息可能失败或长时间等待')

    // Click quick retry button -> upstream is now reachable -> banner disappears
    const retryBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('重新检测'))
    expect(retryBtn).toBeDefined()
    act(() => { retryBtn!.click() })
    await flushPromises()

    expect(fetchEndpointModels).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[data-offline-banner="true"]')).toBeNull()
  })

  it('auto-clears the offline banner when live output arrives from a successful turn', async () => {
    const fetchEndpointModels = vi.fn().mockResolvedValue({ ok: false, reachable: false, message: 'fetch failed' })
    ;(window as unknown as { dsGui: unknown }).dsGui = { fetchEndpointModels }
    getSettingsMock.mockResolvedValue({
      agents: { juscite: { baseUrl: 'https://api.deepseek.com', providerId: 'deepseek' } }
    })

    act(() => {
      root.render(createElement(ReachabilityHarness, { runtimeConnection: 'ready', hasLiveOutput: false }))
    })
    await flushPromises()
    expect(host.querySelector('[data-offline-banner="true"]')).not.toBeNull()

    act(() => {
      root.render(createElement(ReachabilityHarness, { runtimeConnection: 'ready', hasLiveOutput: true }))
    })
    await flushPromises()
    expect(host.querySelector('[data-offline-banner="true"]')).toBeNull()
  })

  it('skips probing gracefully when unconfigured or when dsGui bridge is absent', async () => {
    getSettingsMock.mockResolvedValue({ agents: { juscite: { baseUrl: '' } } })
    act(() => {
      root.render(createElement(ReachabilityHarness, { runtimeConnection: 'ready' }))
    })
    await flushPromises()
    expect(host.querySelector('[data-offline-banner="true"]')).toBeNull()

    const fetchEndpointModels = vi.fn()
    ;(window as unknown as { dsGui: unknown }).dsGui = { fetchEndpointModels }
    act(() => {
      root.render(createElement(ReachabilityHarness, { runtimeConnection: 'ready' }))
    })
    await flushPromises()
    expect(fetchEndpointModels).not.toHaveBeenCalled()
    expect(host.querySelector('[data-offline-banner="true"]')).toBeNull()
  })
})
