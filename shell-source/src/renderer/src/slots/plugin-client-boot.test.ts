import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bootPluginClientBundles, type SlotsBootDebug } from './plugin-client-boot'

const runtimeRequest = vi.hoisted(() => vi.fn())
vi.mock('../agent/runtime-client', () => ({ rendererRuntimeClient: { runtimeRequest } }))

beforeEach(() => {
  vi.stubGlobal('window', {})
  vi.useFakeTimers()
  vi.setSystemTime(0)
  runtimeRequest.mockReset()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const face = (body: unknown) => ({ ok: true, status: 200, body: JSON.stringify(body) })

describe('client adoption while the real plugin owner is still starting', () => {
  it('adopts the final snapshot after a valid 25-second startup instead of the partial one', async () => {
    runtimeRequest.mockImplementation(async () => face(Date.now() < 25_000
      ? { phase: 'mounting', bundles: [{ plugin: 'partial', error: 'not-final' }] }
      : { phase: 'final', bundles: [{ plugin: 'final-row', error: 'synthetic-row-error' }] }))
    const boot = bootPluginClientBundles()
    await vi.advanceTimersByTimeAsync(26_000)
    const result = await boot
    expect(result.status).toBe('done')
    expect(result.bundles).toBe(1)
    expect(result.failed).toEqual([{ plugin: 'final-row', error: 'synthetic-row-error' }])
  })

  it('remains pending at 25 seconds but names a mounting timeout at the bounded whole-pool limit', async () => {
    runtimeRequest.mockResolvedValue(face({ phase: 'mounting', bundles: [] }))
    const boot = bootPluginClientBundles()
    await vi.advanceTimersByTimeAsync(25_000)
    expect((window as unknown as { __JUSCITE_SLOTS_DEBUG__: SlotsBootDebug }).__JUSCITE_SLOTS_DEBUG__.status).toBe('running')
    await vi.advanceTimersByTimeAsync(70_000)
    expect((await boot).failed).toEqual([{ plugin: '<boot>', error: expect.stringContaining('phase=mounting') }])
  })

  it('recovers when a reconnecting runtime becomes available after 25 seconds', async () => {
    runtimeRequest.mockImplementation(async () => Date.now() < 25_000
      ? { ok: false, status: 503, body: '' }
      : face({ phase: 'final', bundles: [] }))
    const boot = bootPluginClientBundles()
    await vi.advanceTimersByTimeAsync(26_000)
    expect(await boot).toMatchObject({ status: 'done', bundles: 0, failed: [] })
  })
})
