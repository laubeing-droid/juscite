import net from 'node:net'
import dns from 'node:dns/promises'
import { extractFile } from '../extract.mjs'
import reader from '../vendor/web-reader/reader.cjs'

const { fetch: undiciFetch, Agent, parseHTML, Defuddle } = reader

const blockedIpv4 = new net.BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blockedIpv4.addSubnet(network, prefix, 'ipv4')

const blockedIpv6 = new net.BlockList()
for (const [network, prefix] of [
  ['2001::', 32], ['2001:2::', 48], ['2001:10::', 28], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
]) blockedIpv6.addSubnet(network, prefix, 'ipv6')

function isPrivateIpv4(ip) {
  return net.isIP(ip) !== 4 || blockedIpv4.check(ip, 'ipv4')
}

function expandIpv6Groups(ip) {
  let s = ip.toLowerCase()
  const zone = s.indexOf('%')
  if (zone !== -1) s = s.slice(0, zone)
  const dotted = s.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (dotted) {
    const octets = dotted.slice(1, 5).map((o) => Number.parseInt(o, 10))
    if (octets.some((o) => o > 255)) return null
    s = s.slice(0, dotted.index) + `${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const groups = halves.length === 2
    ? (8 - head.length - tail.length < 0 ? null : [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail])
    : head
  if (!groups || groups.length !== 8) return null
  const nums = groups.map((g) => Number.parseInt(g || '0', 16))
  return nums.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff) ? null : nums
}

function isPrivateIpv6(ip) {
  const normalized = ip.toLowerCase().split('%', 1)[0]
  if (net.isIP(normalized) !== 6) return true
  const groups = expandIpv6Groups(normalized)
  if (!groups) return true
  if (groups.slice(0, 6).every((g) => g === 0)) return true
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) return true
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
    return isPrivateIpv4(`${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`)
  }
  if ((groups[0] & 0xe000) !== 0x2000) return true
  return blockedIpv6.check(normalized, 'ipv6')
}

/** True if `ip` is private/reserved/unsafe. Non-IP input fails closed. */
export function isBlockedIp(ip) {
  const family = net.isIP(ip)
  if (family === 4) return isPrivateIpv4(ip)
  if (family === 6) return isPrivateIpv6(ip)
  return true
}

export class BlockedDestinationError extends Error {
  constructor(message, options) {
    super(message)
    this.name = 'BlockedDestinationError'
    this.cause = options?.cause
  }
}

export const isBlockedDestinationError = (error) =>
  error instanceof BlockedDestinationError || (error instanceof Error && error.name === 'BlockedDestinationError')

function isBlockedHostname(hostname) {
  const literal = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  if (net.isIP(literal)) return isBlockedIp(literal)
  const base = hostname.replace(/\.+$/, '')
  return base === 'localhost' || base.endsWith('.localhost') || base.endsWith('.local') || base.endsWith('.internal') || base.endsWith('.home.arpa')
}

/** 前置校验（协议/凭据/主机名/DNS 解析结果）并返回标准化 URL。 */
export async function validateWebUrl(rawUrl, label = 'Web page URL', { allowHttp = false } = {}) {
  let url
  try { url = new URL(rawUrl) } catch { throw new Error(`${label} must be a valid URL.`) }
  const allowed = url.protocol === 'https:' || (allowHttp === true && url.protocol === 'http:')
  if (!allowed) throw new Error(`${label} must use ${allowHttp ? 'HTTP or HTTPS' : 'HTTPS'}.`)
  url.username = ''
  url.password = ''
  url.hash = ''
  const hostname = url.hostname.toLowerCase()
  if (isBlockedHostname(hostname)) throw new BlockedDestinationError(`${label} points to a blocked host.`)
  const literalHost = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  const addresses = net.isIP(literalHost) ? [{ address: literalHost }] : await dns.lookup(hostname, { all: true, verbatim: true })
  if (!addresses.length || addresses.some(({ address }) => isBlockedIp(address))) {
    throw new BlockedDestinationError(`${label} resolves to a blocked network address.`)
  }
  return url.toString()
}

const guardedAgent = new Agent({
  connect: {
    lookup: (hostname, _options, callback) => {
      dns.lookup(hostname, { all: true, verbatim: true })
        .then((addresses) => {
          if (!addresses.length || addresses.some(({ address }) => isBlockedIp(address))) {
            callback(new BlockedDestinationError('Destination resolves to a blocked network address.'), [])
            return
          }
          callback(null, addresses)
        })
        .catch((err) => callback(err instanceof Error ? err : new Error(String(err)), []))
    },
  },
})

const MAX_PAGE_REDIRECTS = 5

async function guardedFetch(url, init, { label = 'Web page URL', allowHttp = true, fetchExternal, fetchImpl } = {}) {
  let target = await validateWebUrl(url, label, { allowHttp })
  let headers = new Headers(init?.headers)
  const doFetch = fetchImpl ?? undiciFetch
  let response
  for (let hop = 0; hop <= MAX_PAGE_REDIRECTS; hop += 1) {
    if (typeof fetchExternal === 'function') await fetchExternal(target)
    response = await doFetch(target, {
      ...init, headers: Object.fromEntries(headers.entries()), redirect: 'manual', dispatcher: guardedAgent,
    })
    if (response.status < 300 || response.status > 399) return response
    const location = response.headers.get('location')
    if (!location) return response
    let next
    try { next = await validateWebUrl(new URL(location, target).toString(), label, { allowHttp }) } catch { return response }
    await response.body?.cancel().catch(() => undefined)
    if (new URL(next).origin !== new URL(target).origin) {
      const safeHeaders = new Headers()
      for (const name of ['accept', 'accept-language', 'user-agent']) {
        const value = headers.get(name)
        if (value !== null) safeHeaders.set(name, value)
      }
      headers = safeHeaders
    }
    target = next
  }
  return response
}

export class WebPageUnreadableError extends Error {
  constructor(message, options) {
    super(message)
    this.name = 'WebPageUnreadableError'
    this.cause = options?.cause
  }
}

const REQUEST_HEADERS = {
  'user-agent': 'Mozilla/5.0 (compatible; JusciteBot/1.0)',
  'accept-language': 'en-US,en;q=0.9',
  accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5',
}
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_PDF_BYTES = 5 * 1024 * 1024
const REQUEST_TIMEOUT_MS = 20000

const isPdf = (contentType, body) => contentType === 'application/pdf' || new TextDecoder().decode(body.slice(0, 5)) === '%PDF-'
const tooLarge = () => new WebPageUnreadableError('The page is too large to read.')
const isText = (contentType) => contentType.startsWith('text/') || contentType === 'application/xhtml+xml'

async function readCapped(response, maxBytes) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw tooLarge()
  }
  const reader = response.body?.getReader()
  if (!reader) return new ArrayBuffer(0)
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) { await reader.cancel().catch(() => undefined); throw tooLarge() }
    chunks.push(value)
  }
  return new Blob(chunks).arrayBuffer()
}

async function htmlToMarkdown(html, url) {
  const { document } = parseHTML(html)
  const page = await Defuddle(document, url, { markdown: true })
  return { title: page.title?.trim() || null, text: page.content ?? '' }
}

function metaCharset(body) {
  const head = new TextDecoder('latin1').decode(body.slice(0, 1024))
  return /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(head)?.[1] ?? null
}

function decodeText(body, charset) {
  try { return new TextDecoder(charset ?? 'utf-8').decode(body) } catch { return new TextDecoder().decode(body) }
}

async function fetchPage(url, signal, fetchExternal, fetchImpl) {
  try {
    const response = await guardedFetch(url, {
      headers: REQUEST_HEADERS,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }, { label: 'Web page URL', allowHttp: true, fetchExternal, fetchImpl })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new WebPageUnreadableError(`The page answered with HTTP ${response.status}.`)
    }
    const header = response.headers.get('content-type') ?? ''
    const contentType = header.split(';')[0].trim().toLowerCase()
    return {
      finalUrl: response.url || url, contentType,
      charset: /;\s*charset\s*=\s*"?([^";\s]+)/i.exec(header)?.[1] ?? null,
      body: await readCapped(response, isText(contentType) ? MAX_TEXT_BYTES : MAX_PDF_BYTES),
    }
  } catch (error) {
    if (signal?.aborted || error instanceof WebPageUnreadableError) throw error
    if (isBlockedDestinationError(error)) throw new WebPageUnreadableError('That address is not a public web page.', { cause: error })
    throw new WebPageUnreadableError('The page could not be reached.', { cause: error })
  }
}

async function readDirectly(url, signal, fetchExternal, fetchImpl) {
  const { finalUrl, contentType, charset, body } = await fetchPage(url, signal, fetchExternal, fetchImpl)
  if (isPdf(contentType, body)) {
    const extracted = await extractFile(Buffer.from(body), 'web-page.pdf')
    return { url: finalUrl, title: null, text: String(extracted.text ?? '') }
  }
  if (contentType === 'text/html' || contentType === 'application/xhtml+xml') {
    return { url: finalUrl, ...(await htmlToMarkdown(decodeText(body, charset ?? metaCharset(body)), finalUrl)) }
  }
  if (contentType.startsWith('text/')) return { url: finalUrl, title: null, text: decodeText(body, charset) }
  throw new WebPageUnreadableError('This kind of file cannot be read as a web page.')
}

/** Fetches a public web page and returns its main text (HTML markdown or PDF text). */
export async function readWebPage(url, { signal, fetchExternal, fetchImpl } = {}) {
  const page = await readDirectly(url, signal, fetchExternal, fetchImpl)
  const text = page.text.trim()
  if (!text) throw new WebPageUnreadableError('The page has no readable text.')
  return { ...page, text }
}
