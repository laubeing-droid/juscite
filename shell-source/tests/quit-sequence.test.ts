import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_QUIT_BUDGETS, runBoundedBeforeQuitSequence } from '../src/main/quit-sequence'
import { retireChildProcess, type RuntimeChild } from '../src/main/runtime-ipc'

describe('bounded graceful quit sequence (#230)', () => {
  it('keeps total worst-case default stage budgets well under 15s (<= 8s)', () => {
    const worstCase =
      DEFAULT_QUIT_BUDGETS.maintenanceMs +
      DEFAULT_QUIT_BUDGETS.runtimeBootJoinMs +
      DEFAULT_QUIT_BUDGETS.runtimeStopMs +
      DEFAULT_QUIT_BUDGETS.logsCloseMs
    expect(worstCase).toBeLessThanOrEqual(8_000)
  })

  it('destroys open SSE streams immediately, completes cleanly, and logs [quit-metrics]', async () => {
    const logged: Array<{ category: string; message: string }> = []
    const order: string[] = []
    const destroyAllSseStreams = vi.fn(() => { order.push('sse'); return 2 })
    const cancelCurrentGeneration = vi.fn(() => { order.push('cancel-boot'); return true })
    const close = vi.fn(async () => { order.push('maintenance-close') })
    const runExitBackup = vi.fn(async () => { order.push('exit-backup'); return 'backup_exit_skipped' })
    const stop = vi.fn(async () => { order.push('runtime-stop') })
    const closeActiveSession = vi.fn(async () => { order.push('logs-close') })

    const metrics = await runBoundedBeforeQuitSequence({
      maintenance: { close, runExitBackup },
      runtimeBoot: Promise.resolve(),
      runtime: { stop, destroyAllSseStreams, cancelCurrentGeneration },
      logs: {
        append: (entry) => { logged.push(entry) },
        closeActiveSession
      }
    })

    expect(order).toEqual(['cancel-boot', 'sse', 'maintenance-close', 'exit-backup', 'runtime-stop', 'logs-close'])
    expect(metrics.timedOutStages).toEqual([])
    expect(metrics.totalMs).toBeLessThan(1_000)
    const metricsLine = logged.find((l) => l.message.startsWith('[quit-metrics]'))
    expect(metricsLine).toBeDefined()
    expect(metricsLine?.message).toMatch(/^\[quit-metrics\] sse=\d+ms runtime=\d+ms maintenance=\d+ms total=\d+ms$/)
  })

  it('bounds hanging maintenance, runtimeBoot, runtime.stop, and logs close cleanly without hanging quit', async () => {
    const logged: Array<{ category: string; message: string }> = []
    const never = (): Promise<never> => new Promise<never>(() => undefined)
    const startedAt = Date.now()

    const metrics = await runBoundedBeforeQuitSequence(
      {
        maintenance: { close: never, runExitBackup: never },
        runtimeBoot: never(),
        runtime: {
          stop: never,
          destroyAllSseStreams: () => 1,
          cancelCurrentGeneration: () => true
        },
        logs: {
          append: (entry) => { logged.push(entry) },
          closeActiveSession: never
        }
      },
      { maintenanceMs: 40, runtimeBootJoinMs: 30, runtimeStopMs: 50, logsCloseMs: 25 }
    )

    const elapsed = Date.now() - startedAt
    expect(elapsed).toBeLessThan(1_000)
    expect(metrics.timedOutStages).toEqual(
      expect.arrayContaining(['maintenance-close', 'runtime-boot-join', 'runtime-stop', 'logs-close'])
    )
    expect(logged.some((l) => /^\[quit-metrics\] sse=\d+ms runtime=\d+ms maintenance=\d+ms total=\d+ms$/.test(l.message))).toBe(true)
  })

  it('retireChildProcess force-kills an unresponsive child after bounded graceMs', async () => {
    const emitter = new EventEmitter()
    const signals: string[] = []
    const fakeChild = Object.assign(emitter, {
      pid: 999_999,
      connected: false,
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: vi.fn((sig: NodeJS.Signals) => {
        signals.push(sig)
        if (sig === 'SIGKILL') {
          fakeChild.signalCode = 'SIGKILL'
          queueMicrotask(() => emitter.emit('exit', null, 'SIGKILL'))
        }
        return true
      })
    }) as unknown as RuntimeChild

    const startedAt = Date.now()
    await retireChildProcess(fakeChild, 40)
    const elapsed = Date.now() - startedAt

    expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(elapsed).toBeGreaterThanOrEqual(30)
    expect(elapsed).toBeLessThan(1_000)
  })
})
