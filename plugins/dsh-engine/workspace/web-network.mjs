// ── P13-W10（K0311 主项 + U0193 并入）：per-host 网络授权运输与 DNS 重绑定防护 ──
// 授权权威仍是装配处注入的 ctx.connection.assertOutbound 前置闸（index.js 不改其语义）；
// 本文件只加运输层防护，URL/字节/地址 guard 全部复用上游原件
// upstream/doc-bridge/apps/buddy/platform/network/publicWebTransport.ts（publicWebUrl /
// readResponseBytes / WebError），不另设第二份地址表。guardedFetch 固定顺序：
//   (1) publicWebUrl 规整并拒绝非 http(s)/含凭据 URL（私网/loopback 字面量原件必拒，
//       在此之前先做同口径 scheme/凭据检查再进私网策略分支，拒绝具名 web_url_blocked）；
//   (2) DNS 拿全部地址（默认 dns.promises.resolve A+AAAA，options.resolve 可注入），
//       任一命中非公网段（私网/loopback/保留段，判据=原件地址面）即按策略分支：
//       loopback 白名单（127.0.0.1 的 R/P 端口，默认取 JUSCITE_RUNTIME_URL 端口，同
//       client/workspace-client.js localPrivacyUrl「只放行 127.0.0.1」口径）放行，
//       其余私网需 options.allowPrivate 为 true，否则建连前具名 web_private_blocked
//       ——未发出任何字节；解析后换 IP（重绑定）按已解析 IP 拒；
//   (3) 公网主机按已解析 IP 建连（node:http/https.request），TLS SNI/证书校验与
//       Host 头均用原主机名，调用方伪造 Host 头拒（web_url_blocked）；3xx 不跟随
//       （redirect:'error' 契约），具名 web_redirect_blocked；
//   (4) 响应体经原件 readResponseBytes 限 8MiB，超限具名 web_response_too_large，
//       重构为标准 Response 返回（.ok/.status/.json()/.text() 与原 fetch 面一致）。
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { publicWebUrl, readResponseBytes, WebError } from './upstream/doc-bridge/apps/buddy/platform/network/publicWebTransport.ts'

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024

function namedError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

// 只把原件的字节超限换名为 web_response_too_large；原件其余 guard 拒绝（如
// WEB_URL_BLOCKED）原样传播，不遮蔽原件语义。
function wrapGuardError(error) {
  if (error instanceof WebError && error.code === 'WEB_RESPONSE_TOO_LARGE') return namedError('web_response_too_large')
  return error
}

// 原件地址面的复用入口：publicWebUrl 对 IP 字面量放行 ⇔ 该地址是公网地址（原件内
// BlockList 全表判定），不重抄地址段。
function isPublicWebAddress(address) {
  try {
    publicWebUrl(`http://${isIP(address) === 6 ? '[' + address + ']' : address}/`)
    return true
  } catch { return false }
}

function defaultLoopbackPorts() {
  const root = process.env.JUSCITE_RUNTIME_URL
  if (!root) return new Set()
  try {
    const port = new URL(root).port
    return port ? new Set([Number(port)]) : new Set()
  } catch { return new Set() }
}

async function defaultResolve(hostname) {
  const settled = await Promise.allSettled([dns.promises.resolve(hostname), dns.promises.resolve(hostname, 'AAAA')])
  const addresses = settled.flatMap(item => item.status === 'fulfilled' ? item.value : [])
  if (!addresses.length) throw namedError('web_dns_failed')
  return addresses
}

async function readCappedBody(upstream, limit, signal) {
  try {
    return await readResponseBytes({ body: upstream.body }, limit, signal)
  } catch (error) {
    throw wrapGuardError(error)
  }
}

function reconstructedResponse(bytes, status, statusText, headers) {
  return new Response(bytes.length ? bytes : undefined, { status, statusText, headers })
}

// 公网/受权私网路径：按已解析 IP 建连，TLS SNI（servername）、证书校验与 Host 头均用原主机名。
async function pinnedConnect(target, ip, init, limit, backupStream) {
  const secure = target.protocol === 'https:'
  const port = target.port ? Number(target.port) : secure ? 443 : 80
  const rawBody = init.body ?? null
  let contentType = null
  let pipeSource = null
  let bodyBytes = null
  if (rawBody instanceof FormData) {
    const encoded = new Response(rawBody)
    contentType = encoded.headers.get('content-type')
    bodyBytes = Buffer.from(await encoded.arrayBuffer())
  } else if (rawBody instanceof Blob) {
    bodyBytes = Buffer.from(await rawBody.arrayBuffer())
  } else if (typeof rawBody === 'string') {
    bodyBytes = Buffer.from(rawBody, 'utf8')
  } else if (rawBody instanceof ArrayBuffer) {
    bodyBytes = Buffer.from(rawBody)
  } else if (ArrayBuffer.isView(rawBody)) {
    bodyBytes = Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength)
  } else if (rawBody && typeof rawBody.getReader === 'function') {
    pipeSource = rawBody
  } else if (rawBody !== null) {
    throw namedError('web_body_unsupported')
  }
  const headers = {}
  for (const [key, value] of new Headers(init.headers || {})) headers[key.toLowerCase()] = value
  if (contentType) headers['content-type'] = contentType
  if (bodyBytes) headers['content-length'] = String(bodyBytes.byteLength)
  headers.host = target.host
  const request = (secure ? https : http).request({
    host: ip,
    port,
    path: (target.pathname || '/') + (target.search || ''),
    method: init.method || 'GET',
    headers,
    ...(secure ? { servername: target.hostname } : {}),
  })
  if (init.signal) {
    const onAbort = () => request.destroy(init.signal.reason instanceof Error ? init.signal.reason : namedError('web_cancelled'))
    if (init.signal.aborted) onAbort()
    else init.signal.addEventListener('abort', onAbort, { once: true })
  }
  const upstream = await new Promise((resolve, reject) => {
    request.on('error', reject)
    request.on('response', resolve)
    if (pipeSource) {
      const input = Readable.fromWeb(pipeSource)
      input.on('error', error => request.destroy(error))
      request.once('close', () => input.destroy())
      input.pipe(request)
    }
    else if (bodyBytes) request.end(bodyBytes)
    else request.end()
  })
  if (upstream.statusCode >= 300 && upstream.statusCode <= 399 && upstream.headers.location) {
    upstream.destroy()
    throw namedError('web_redirect_blocked')
  }
  if (backupStream && upstream.statusCode === 200 && init.method === 'GET')
    return new Response(Readable.toWeb(upstream), { headers: upstream.headers })
  const bytes = await readCappedBody({ body: Readable.toWeb(upstream) }, limit, init.signal)
  const responseHeaders = new Headers()
  for (const [key, value] of Object.entries(upstream.headers)) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value)
  return reconstructedResponse(bytes, upstream.statusCode, upstream.statusMessage, responseHeaders)
}

async function guardedRequest(url, init = {}, options = {}) {
  const limit = options.maxResponseBytes ?? MAX_RESPONSE_BYTES
  const target = new URL(typeof url === 'string' ? url : url instanceof URL ? url.href : String(url))
  // (1) 两支共用的 URL 面 guard（原件 publicWebUrl 同口径）：非 http(s)、含凭据、
  // 调用方伪造 Host 头一律具名拒。
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
    throw namedError('web_url_blocked')
  if ([...new Headers(init.headers || {})].some(([key]) => key.toLowerCase() === 'host'))
    throw namedError('web_url_blocked')
  // (2) 地址面：IP 字面量直接用；域名先过原件 publicWebUrl 全量 guard（公网名、
  // 端口 80/443、剥 hash），再拿全部解析地址。
  let targetUrl = target
  let addresses
  if (isIP(target.hostname) !== 0) {
    addresses = [target.hostname]
  } else {
    try {
      targetUrl = publicWebUrl(target.href)
    } catch (error) {
      throw wrapGuardError(error) // 原件 guard 拒（WEB_URL_BLOCKED 等）原样传播
    }
    addresses = await (options.resolve || defaultResolve)(targetUrl.hostname)
  }
  const nonPublic = addresses.filter(address => !isPublicWebAddress(address))
  if (nonPublic.length) {
    // 私网/loopback 策略分支：白名单=127.0.0.1 字面量 + R/P 端口（同客户端口径）；
    // 其余（含解析后换到私网/loopback 的重绑定形态）需 options.allowPrivate，
    // 否则建连前具名 web_private_blocked（未发出任何字节）。
    const whitelisted = targetUrl.hostname === '127.0.0.1'
      && (options.loopbackPorts || defaultLoopbackPorts()).has(targetUrl.port ? Number(targetUrl.port) : 80)
    if (!whitelisted && options.allowPrivate !== true) throw namedError('web_private_blocked')
    if (whitelisted) {
      // 127.0.0.1 白名单：本机直连（字面量，无重绑定面），body 形态交给标准 fetch
      const upstream = await fetch(targetUrl.href, { ...init, redirect: 'error' })
      const bytes = await readCappedBody({ body: upstream.body }, limit, init.signal)
      return reconstructedResponse(bytes, upstream.status, upstream.statusText, upstream.headers)
    }
  }
  // (3)+(4) 公网主机或受权私网：按已解析 IP 建连、限 8MiB 读体
  return pinnedConnect(targetUrl, addresses[0], init, limit, options.backupStream)
}

export function guardedBackupFetch(url, init) {
  return guardedRequest(url, init, { loopbackPorts: new Set(), backupStream: true })
}

/** 运输实例工厂：options = { loopbackPorts?: number[], allowPrivate?: boolean, resolve?: (host) => Promise<string[]>, maxResponseBytes?: number } */
export function createWebNetwork(options = {}) {
  return { options, fetch: (url, init) => guardedRequest(url, init, options) }
}

/** 默认出口（index.js registerVideo 的 fetchExternal 调此）：loopback 白名单端口默认取 JUSCITE_RUNTIME_URL。 */
export async function guardedFetch(url, init) {
  return guardedRequest(url, init, {})
}
