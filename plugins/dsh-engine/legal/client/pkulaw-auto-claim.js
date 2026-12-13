function localToday(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

const settingsPath = '/v1/dsh/plugin-api/api/juscite-legal/source-settings'

export async function getAutoClaimState(request, enabled) {
  const isRead = enabled === undefined
  const response = await request(settingsPath, isRead ? 'GET' : 'POST', isRead ? undefined : JSON.stringify({ enabled }))
  if (!response.ok) throw new Error(isRead ? 'source_settings_read_failed' : 'source_settings_write_failed')
  return JSON.parse(response.body)
}

export function setAutoClaimEnabled(request, enabled) {
  return getAutoClaimState(request, enabled)
}

export function startAutoClaim({ read, claim, report, saveError, clock = globalThis, today = localToday }) {
  const controller = new AbortController()
  const { signal } = controller
  let timer = clock.setTimeout(tick, 45_000)
  let stoppedDay

  async function tick() {
    let delay
    try {
      const state = await read()
      if (signal.aborted || !state.enabled) return
      if (state.lastClaimDate === today()) {
        report('already', state)
        delay = 3_600_000
        return
      }
      if (stoppedDay === today()) { delay = 3_600_000; return }
      let result
      try { result = await claim(signal, state.lastAttemptDate === today()) }
      catch (error) {
        if (signal.aborted) return
        result = 'failed'
      }
      if (signal.aborted) return
      if (result !== 'already' && result !== 'claimed') {
        if (result !== 'unknown') stoppedDay = today()
        await saveError?.(result)
      }
      if (signal.aborted) return
      const updated = await read()
      if (signal.aborted) return
      report(result, updated)
      delay = 3_600_000
    } catch {
      if (!signal.aborted) report('failed')
    } finally {
      if (!signal.aborted && delay !== undefined) timer = clock.setTimeout(tick, delay)
    }
  }

  return () => {
    clock.clearTimeout(timer)
    controller.abort()
  }
}
