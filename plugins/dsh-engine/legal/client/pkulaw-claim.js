/** The native allowlist owns the fixed site addresses and the remote document. */
export const sourceProfiles = Object.freeze({
  pkulaw: '北大法宝', yuandian: '元典', wk: '威科先行', qcc: '企查查', tyc: '天眼查',
})

export async function openSourceConsole(nativeCommand, source, signal) {
  if (!Object.hasOwn(sourceProfiles, source)) throw new Error('remote_window_source_denied')
  signal?.throwIfAborted()
  const { id, reused } = await nativeCommand({ op: 'open', source })
  let closing
  const close = () => closing ??= closeWindow(nativeCommand, id)
  const onAbort = () => { if (!reused) void close().catch(() => undefined) }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    signal?.throwIfAborted()
    await nativeCommand({ op: 'wait-load', id })
    signal?.throwIfAborted()
    await nativeCommand({ op: 'show', id })
  } catch (error) {
    if (!reused) await close()
    throw error
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

async function closeWindow(nativeCommand, id) {
  try { await nativeCommand({ op: 'close', id }) }
  catch (error) {
    if (!String(error.message).includes('remote_window_closed')) throw error
  }
}

function pause(clock, signal) {
  return new Promise((resolve, reject) => {
    const aborted = () => {
      clock.clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = clock.setTimeout(() => {
      signal.removeEventListener('abort', aborted)
      resolve()
    }, 2500)
    signal.addEventListener('abort', aborted, { once: true })
  })
}

export async function claimDailyToken(nativeCommand, signal, clock = globalThis, statusOnly = false) {
  signal.throwIfAborted()
  const { id } = await nativeCommand({ op: 'open', source: 'pkulaw', mode: 'claim' })
  let closing
  const close = () => closing ??= closeWindow(nativeCommand, id)
  const onAbort = () => { void close().catch(() => undefined) }
  signal.addEventListener('abort', onAbort, { once: true })
  const run = async action => {
    signal.throwIfAborted()
    return (await nativeCommand({ op: 'evaluate', id, action })).status
  }
  try {
    signal.throwIfAborted()
    await nativeCommand({ op: 'wait-load', id })
    signal.throwIfAborted()
    await pause(clock, signal)
    if (statusOnly) return await run('verify')
    const initial = await run('status')
    if (initial !== 'ready') return initial
    const submit = await run('claim')
    if (submit !== 'clicked') return submit
    signal.throwIfAborted()
    await pause(clock, signal)
    const result = await run('verify')
    return result === 'already' ? 'claimed' : result
  } finally {
    signal.removeEventListener('abort', onAbort)
    await close()
  }
}
