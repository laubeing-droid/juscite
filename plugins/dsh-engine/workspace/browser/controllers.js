import { randomUUID } from 'node:crypto'
import { browserError, connect } from './cdp-proxy.mjs'

function createRestClient(session, userId) {
  return async (method, path, body, signal) => {
    const response = await session.request(path, {
      method, body: body && JSON.stringify({ userId, ...body }),
      headers: { 'content-type': 'application/json' }, signal, redirect: 'error',
    })
    if (!response.ok) throw browserError('browser_controller_failed')
    return path.includes('/screenshot?')
      ? { data: Buffer.from(await response.arrayBuffer()).toString('base64') }
      : response.status === 204 ? {} : response.json()
  }
}

function createControllerRunner({ backend, session, scope, targetId, userId, rest }) {
  const base = '/tabs/' + targetId
  return async function run(input, signal) {
    if (input.targetId && input.targetId !== targetId) throw browserError('browser_target_mismatch')
    const { action, url, text, ref, direction, key } = input
    let result
    if (backend === 'extension') {
      result = await session.dispatch({ scope, targetId, input, signal })
      if (result?.targetId !== targetId || result.scope !== scope) throw browserError('browser_controller_scope')
    } else if (action === 'screenshot' || action === 'snapshot' || action === 'visionMap') {
      result = await rest('GET', base + '/' + (action === 'visionMap' ? 'snapshot' : action) + '?userId=' + userId, null, signal)
    } else if (action === 'info' || action === 'targets') result = {}
    else {
      if (!['navigate', 'click', 'type', 'scroll', 'back', 'press'].includes(action)) throw browserError('browser_unsupported_action')
      result = await rest('POST', base + '/' + action, { url, text, ref: ref?.replace(/^@/, ''), direction, key }, signal)
    }
    return { ...result, targetId }
  }
}

// Optional engines are provisioned by the host. They must enforce the same allowlist
// for every subrequest, including redirects, before advertising a scoped session.
export async function openBrowser(options) {
  const { backend, controllers, scope, origins, signal, disconnected } = options
  if (['cdp', 'chrome', 'edge'].includes(backend)) return connect(options)
  const provider = controllers?.[backend]
  if (!provider?.open) throw browserError('browser_controller_unavailable')
  const session = await provider.open({ backend, scope, origins: [...origins], signal })
  if (session?.scope !== scope || !session.isolated || !session.enforcesOrigins || !session.close)
    throw browserError('browser_controller_scope')
  if (backend === 'lightpanda') {
    if (!session.transport) throw browserError('browser_controller_unavailable')
    const tab = await connect({ ...options, transport: () => session.transport })
    return { ...tab, close: async () => { try { await tab.close() } finally { await session.close() } } }
  }
  if (backend === 'extension' && (!session.laneRegistered || !session.targetId || !session.dispatch))
    throw browserError('browser_lane_unregistered')
  const userId = randomUUID()
  const rest = createRestClient(session, userId)
  let targetId = session.targetId
  if (backend === 'camofox') {
    if (!session.request) throw browserError('browser_controller_unavailable')
    targetId = (await rest('POST', '/tabs', { listItemId: userId, url: 'about:blank' }, signal)).tabId
    if (!/^[\w-]{1,160}$/.test(targetId)) throw browserError('browser_target_missing')
  }
  let closed
  const close = () => (closed ??= (async () => {
    try { if (backend === 'camofox') await rest('DELETE', '/sessions/' + userId, undefined, AbortSignal.timeout(4000)) }
    finally { await session.close(); disconnected() }
  })())
  session.onDisconnect?.(disconnected)
  return { targetId, run: createControllerRunner({ backend, session, scope, targetId, userId, rest }), close }
}
