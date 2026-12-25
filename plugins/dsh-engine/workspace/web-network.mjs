// ── P13-W10（K0311 主项 + U0193 并入）：per-host 网络授权运输与 DNS 重绑定防护 ──
// ── P13-W06（A1121 并入差异）：resolvedAddressFetch 公网抓取统一 pinning ──
// 授权权威仍是装配处注入的 ctx.connection.assertOutbound 前置闸（index.js 不改其语义）；
// 本文件只加运输层防护，URL/字节/地址 guard 全部复用技术储备
// upstream/transport-core/apps/buddy/platform/network/publicWebTransport.ts（publicWebUrl /
// readResponseBytes / WebError），不另设第二份地址表。
//
// guardedFetch / createWebNetwork（P13-W10 面，行为保持）：URL 规整 → DNS 全地址
//   → 私网/loopback 策略（127.0.0.1 的 R/P 端口白名单，其余需 allowPrivate）→
//   已解析 IP 建连（SNI/Host 用原主机名）→ 8MiB 有界读体；3xx 不跟随具名
//   web_redirect_blocked。
// resolvedAddressFetch（P13-W06 / A1121 面）：所有公共网页抓取的统一 pinning
//   入口（web-search.js / 就绪探针 / 网页抓取）：
//   1) 每跳按 publicWebUrl 同口径校验 http(s)/无凭据/端口/公网名；
//   2) DNS 解析拿全部 A+AAAA 地址：任一非公网（私网/loopback/link-local/
//      169.254/IPv6 私网/保留段）→ 具名 dns_rebind_blocked（含「先公网后内网」
//      的混合应答），建连前拒绝、零字节发出；
//   3) 按已批准 IP 建连（直连；若显式配置本机 HTTP/CONNECT 代理则 CONNECT
//      目标用已批准 IP:port，TLS SNI 与 Host 头仍用原主机名，绝不把原主机名
//      交代理重新解析）；
//   4) 3xx 逐跳重查：重定向目标重新校验并重新解析（每一跳重新判定），
//      跳转到 169.254/127/IPv6 私网或解析到非公网具名 dns_rebind_blocked；
//      重定向上限超限具名 web_redirect_limit；字节上限 8MiB + 超时/取消；
//   5) 显式配置的模型 endpoint / WebDAV 属独立 authority（pi-delegate 与
//      guardedBackupFetch 各自直接接线），不经本闸误封 localhost 模型。
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { publicWebUrl, readResponseBytes, WebError } from './upstream/transport-core/apps/buddy/platform/network/publicWebTransport.ts'

export { publicWebUrl, readResponseBytes, WebError }

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const MAX_REDIRECTS = 5
const PUBLIC_PORTS = new Set(['80', '443'])
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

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
// BlockList 全表判定），不重抄地址段。P13-W06 导出供 web-search.js 结果 URL 复核。
export function isPublicWebAddress(address) {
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

/** 请求体归一（string/Buffer/TypedArray/ArrayBuffer/FormData/Blob/WebStream），
 *  preserved from P13-W10。 */
async function normalizeRequestBody(rawBody) {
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
  } else if (rawBody !== null && rawBody !== undefined) {
    throw namedError('web_body_unsupported')
  }
  return { contentType, pipeSource, bodyBytes }
}

function wireAbort(request, signal) {
  if (!signal) return
  const onAbort = () => request.destroy(signal.reason instanceof Error ? signal.reason : namedError('web_cancelled'))
  if (signal.aborted) onAbort()
  else signal.addEventListener('abort', onAbort, { once: true })
}

function dispatchRequest(request, pipeSource, bodyBytes) {
  return new Promise((resolve, reject) => {
    request.on('error', reject)
    request.on('response', resolve)
    if (pipeSource) {
      const input = Readable.fromWeb(pipeSource)
      input.on('error', error => request.destroy(error))
      request.once('close', () => input.destroy())
      input.pipe(request)
    } else if (bodyBytes) request.end(bodyBytes)
    else request.end()
  })
}

// 公网/受权私网路径：按已解析 IP 建连，TLS SNI（servername）、证书校验与 Host 头均用原主机名。
async function pinnedConnect(target, ip, init, limit, backupStream, connection, manualRedirect = false, rejectUnauthorized = true) {
  const secure = target.protocol === 'https:'
  const port = target.port ? Number(target.port) : secure ? 443 : 80
  const { contentType, pipeSource, bodyBytes } = await normalizeRequestBody(init.body)
  const headers = {}
  for (const [key, value] of new Headers(init.headers || {})) headers[key.toLowerCase()] = value
  if (contentType) headers['content-type'] = contentType
  if (bodyBytes) headers['content-length'] = String(bodyBytes.byteLength)
  headers.host = target.host
  const requestOptions = {
    host: ip,
    port,
    path: (target.pathname || '/') + (target.search || ''),
    method: init.method || 'GET',
    headers,
    ...(secure ? { servername: target.hostname } : {}),
    ...(secure && rejectUnauthorized === false ? { rejectUnauthorized: false } : {}),
  }
  let request
  if (connection) {
    // 显式本机 CONNECT 代理通道：已批准 IP:port 交给代理；socket 已建立（TLS 终结在本地），
    // 只发 HTTP 语义层请求，Host 头保持原主机名。自定义 Agent 强制复用该 socket，
    // 绝不让 http.request 再按原主机名独立解析。
    const tunnelAgent = new http.Agent({ keepAlive: false })
    tunnelAgent.createConnection = () => connection
    request = http.request({ ...requestOptions, host: target.hostname, agent: tunnelAgent })
  } else {
    request = (secure ? https : http).request(requestOptions)
  }
  wireAbort(request, init.signal)
  const upstream = await dispatchRequest(request, pipeSource, bodyBytes)
  if (!manualRedirect && !connection && upstream.statusCode >= 300 && upstream.statusCode <= 399 && upstream.headers.location) {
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

// ---------------------------------------------------------------------------
// P13-W06（A1121）：resolvedAddressFetch —— 公共网页抓取统一解析地址 pinning
// ---------------------------------------------------------------------------

function validatePublicTarget(raw, options) {
  let target
  try {
    target = new URL(typeof raw === 'string' ? raw : raw instanceof URL ? raw.href : String(raw))
  } catch { throw namedError('web_url_blocked') }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw namedError('web_url_blocked')
  target.hash = ''
  const hostname = target.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!hostname) throw namedError('web_url_blocked')
  const allowedPorts = options.allowedPorts instanceof Set ? options.allowedPorts : PUBLIC_PORTS
  if (!allowedPorts.has(target.port || (target.protocol === 'https:' ? '443' : '80'))) throw namedError('web_url_blocked')
  if (isIP(hostname) === 0) {
    // 原件 publicWebUrl 的公网主机名校验（localhost/.local/.internal/lan/home.arpa/metadata 等拒绝）
    try { publicWebUrl(`${target.protocol}//${target.hostname}/`) } catch { throw namedError('web_url_blocked') }
  }
  return target
}

async function resolvePinnedTarget(target, options) {
  const hostname = target.hostname.replace(/^\[|\]$/g, '')
  if (isIP(hostname) !== 0) {
    if (!isPublicWebAddress(hostname) && options.allowPrivate !== true) throw namedError('dns_rebind_blocked')
    return { target, address: hostname, addresses: [hostname] }
  }
  const addresses = await (options.resolve || defaultResolve)(hostname)
  if (!Array.isArray(addresses) || !addresses.length) throw namedError('web_dns_failed')
  // 任一地址非公网（含「先公网后内网」混合应答 / 169.254 / 127 / IPv6 私网）即拒绝。
  if (addresses.some(address => !isPublicWebAddress(address)) && options.allowPrivate !== true)
    throw namedError('dns_rebind_blocked')
  return { target, address: addresses[0], addresses }
}

/** 仅支持本机显式 HTTP CONNECT 代理（默认读 HTTPS_PROXY/HTTP_PROXY；非回环或非
 *  http: 代理忽略 —— 后续其他代理协议须另适配）。 */
function connectProxyFor(options) {
  const raw = options.proxy ?? process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy
  if (!raw) return undefined
  let url
  try { url = new URL(raw) } catch { return undefined }
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) return undefined
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80) }
}

function openProxyTunnel(proxy, address, port, signal) {
  return new Promise((resolve, reject) => {
    // CONNECT 目标 = 已批准 IP:port（绝不把原主机名交代理再解析）
    const target = `${isIP(address) === 6 ? '[' + address + ']' : address}:${port}`
    const request = http.request({ host: proxy.host, port: proxy.port, method: 'CONNECT', path: target, headers: { host: target } })
    wireAbort(request, signal)
    request.once('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy()
        reject(namedError('web_proxy_failed'))
        return
      }
      resolve(socket)
    })
    request.once('error', error => reject(error))
    request.end()
  })
}

async function requestThroughTunnel(target, address, options, init, limit) {
  const secure = target.protocol === 'https:'
  const port = target.port ? Number(target.port) : secure ? 443 : 80
  const proxy = connectProxyFor(options)
  if (!proxy) return pinnedConnect(target, address, init, limit, false, undefined, true, options.rejectUnauthorized !== false)
  const socket = await openProxyTunnel(proxy, address, port, init.signal)
  let connection = socket
  if (secure) {
    connection = tls.connect({
      socket,
      servername: target.hostname,
      rejectUnauthorized: options.rejectUnauthorized !== false,
    })
    await new Promise((resolve, reject) => {
      connection.once('secureConnect', resolve)
      connection.once('error', error => { socket.destroy(); reject(error) })
    })
  }
  return pinnedConnect(target, address, init, limit, false, connection, true)
}

/**
 * 公共网页抓取统一出口：解析地址 pinning + 每一跳重定向重查 + 字节/超时/取消有界。
 * @param {string|URL} url
 * @param {RequestInit} [init]
 * @param {{resolve?: (host: string) => Promise<string[]>, maxRedirects?: number,
 *   maxResponseBytes?: number, timeoutMs?: number, proxy?: string,
 *   allowedPorts?: Set<string>, allowPrivate?: boolean, rejectUnauthorized?: boolean}} [options]
 *   测试/显式 authority 才用 options；生产调用用 (url, init) 两参。
 */
export async function resolvedAddressFetch(url, init = {}, options = {}) {
  const limit = options.maxResponseBytes ?? MAX_RESPONSE_BYTES
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS
  let method = (init.method || 'GET').toUpperCase()
  let body = init.body
  let signal = init.signal
  let cleanup
  if (!signal && options.timeoutMs !== undefined) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(namedError('web_timeout')), options.timeoutMs)
    signal = controller.signal
    cleanup = () => clearTimeout(timer)
  }
  try {
    let current = typeof url === 'string' ? url : url instanceof URL ? url.href : String(url)
    for (let hop = 0; ; hop += 1) {
      let target = validatePublicTarget(current, options)
      const pinned = await resolvePinnedTarget(target, options)
      const hopInit = { ...init, method, ...(body !== undefined ? { body } : {}), ...(signal ? { signal } : {}) }
      const response = await requestThroughTunnel(pinned.target, pinned.address, options, hopInit, limit)
      if (response.status < 300 || response.status > 399) return response
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => {})
      if (!location) return response
      if (hop >= maxRedirects) throw namedError('web_redirect_limit')
      let next
      try { next = new URL(location, target.href) } catch { throw namedError('web_url_blocked') }
      // 重定向目标逐跳校验：字面量/域名非公网或随后解析到非公网 → dns_rebind_blocked
      // （allowPrivate 只服务显式初始 authority / 同源合成夹具测试缝；其余重定向
      //  目标恒按公网规则复查，跳转到 169.254/127/IPv6 私网一律拒绝）
      try {
        validatePublicTarget(next, options)
        const allowedRedirectHost = options.allowRedirectHosts instanceof Set && options.allowRedirectHosts.has(next.hostname.toLowerCase())
        await resolvePinnedTarget(next, { ...options, allowPrivate: allowedRedirectHost })
      } catch (error) {
        if (error?.code === 'dns_rebind_blocked' || error?.code === 'web_url_blocked') throw namedError('dns_rebind_blocked')
        throw error
      }
      if (method !== 'GET' && method !== 'HEAD') { method = 'GET'; body = undefined }
      current = next.href
    }
  } finally {
    cleanup?.()
  }
}
