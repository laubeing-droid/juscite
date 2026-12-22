/**
 * P14-W63 (A1006 / K0285): Shared pure BYOK model-ID & base-URL validation rules
 * used identically by Electron main process and renderer.
 *
 * Sources:
 *   - workflow-schema/packages/client/src/modelCatalog.ts (AGPL-3.0 — LICENSE.workflow-schema.txt retained verbatim)
 *     Adapted: ALLOWED_MODEL_IDS, DEFAULT_MODEL_ID, LEGACY_MODEL_IDS, protocol prefix handling.
 *   - mike/packages/byok-validation/cases.json (MIT — LICENSE.mike.txt retained verbatim)
 *     Shared parity fixture copied to ./__fixtures__/byok-cases.json.
 *
 * Explicitly NOT implemented:
 *   - Organization key fallback (no personal profile sent to org surface).
 *   - Cloud DNS/SSRF resolution (static structural validation only).
 */

export const DEFAULT_MODEL_ID = ''

/** Static catalog model IDs adapted from workflow-schema modelCatalog.ts (AGPL-3.0). */
export const ALLOWED_MODEL_IDS: ReadonlySet<string> = new Set([
  'claude-fable-5-1',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'gemini-3.8-flash',
  'gemini-3.1-pro-preview',
  'gpt-6-astra',
  'gpt-6.1-sol',
  'gpt-6-luna',
  'mistral-large-4',
  'mistral-medium-3-5',
  'mistral-small-2603',
])

/** Account-level providers present in mike cases.json but not supported as native desktop account flows. */
export const UNSUPPORTED_ACCOUNT_PROVIDERS: readonly string[] = [
  'bedrock',
  'azure',
  'azure-foundry',
  'vertex',
  'xai',
  'custom',
]

export function isUnsupportedProvider(provider: string): boolean {
  return UNSUPPORTED_ACCOUNT_PROVIDERS.includes(String(provider ?? '').trim().toLowerCase())
}

export interface ModelIdValidationResult {
  valid: boolean
  why: string
  normalized?: string
  protocol?: string | null
  model?: string
  unsupported?: boolean
}

export interface BaseUrlValidationResult {
  valid: boolean
  normalized: string | null
  why: string
}

const EXPLICIT_PROTOCOL_RE = /^(anthropic|openai|gemini):/
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const WHITESPACE_RE = /\s/
const PERCENT_TRAVERSAL_RE = /%2e|%2f|%5c/i
const MAX_MODEL_ID_LENGTH = 256

/**
 * Pure model-ID validator shared between main and renderer.
 * Rejects dot segments, path traversal, control chars, whitespace, URL metachars,
 * empty segments, backslashes, percent-encoded traversal, and excessive length.
 */
export function validateModelId(
  rawId: string,
  options: { provider?: string } = {}
): ModelIdValidationResult {
  if (typeof rawId !== 'string') {
    return { valid: false, why: 'empty id' }
  }
  const id = rawId
  if (!id.trim()) {
    return { valid: false, why: 'empty id' }
  }
  if (id.length > MAX_MODEL_ID_LENGTH) {
    return { valid: false, why: `model id exceeds ${MAX_MODEL_ID_LENGTH} characters` }
  }
  if (CONTROL_CHAR_RE.test(id)) {
    return { valid: false, why: 'control character' }
  }
  if (WHITESPACE_RE.test(id)) {
    return { valid: false, why: 'whitespace' }
  }
  if (id.includes('?')) {
    return { valid: false, why: 'query string' }
  }
  if (id.includes('#')) {
    return { valid: false, why: 'fragment' }
  }
  if (id.includes('\\')) {
    return { valid: false, why: 'backslash' }
  }
  if (PERCENT_TRAVERSAL_RE.test(id)) {
    return { valid: false, why: 'percent-encoded traversal' }
  }

  let protocol: string | null = null
  let body = id
  const protoMatch = EXPLICIT_PROTOCOL_RE.exec(id)
  if (protoMatch) {
    protocol = protoMatch[1] ?? null
    body = id.slice(protoMatch[0].length)
    if (!body) {
      return { valid: false, why: 'empty model after removing the explicit protocol', protocol }
    }
  }

  if (body.startsWith('/')) {
    return { valid: false, why: 'empty leading segment', protocol }
  }
  if (body.endsWith('/')) {
    return { valid: false, why: 'empty trailing segment', protocol }
  }
  const segments = body.split('/')
  for (const seg of segments) {
    if (!seg) {
      return { valid: false, why: 'empty segment', protocol }
    }
    if (seg === '..') {
      return { valid: false, why: 'dot-dot segment', protocol }
    }
    if (seg === '.') {
      return { valid: false, why: 'dot segment', protocol }
    }
    if (/^\.+$/.test(seg)) {
      return { valid: false, why: 'a segment made only of dots', protocol }
    }
  }

  const provider = String(options.provider ?? '').trim().toLowerCase()
  if (provider === 'vertex') {
    if (segments.length > 2) {
      return { valid: false, why: 'Vertex ids have at most one slash', protocol }
    }
    if (segments.length > 1 && (protocol === 'anthropic' || /^claude-/i.test(body))) {
      return { valid: false, why: 'explicit Anthropic on Vertex needs a single model segment', protocol }
    }
  }

  return {
    valid: true,
    why: 'ok',
    normalized: id,
    protocol,
    model: body,
    ...(provider && isUnsupportedProvider(provider) ? { unsupported: true } : {}),
  }
}

function isLoopbackHostname(host: string): boolean {
  const lower = host.toLowerCase().replace(/\.+$/, '')
  return (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]'
  )
}

function parseIpv4Int(host: string): number | null {
  // Handle single-integer IPv4 (e.g. 2130706433) and short dotted forms (e.g. 10.1)
  if (/^\d+$/.test(host)) {
    const n = Number(host)
    if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) return n >>> 0
    return null
  }
  const parts = host.split('.')
  if (parts.length < 2 || parts.length > 4) return null
  if (!parts.every((p) => /^\d+$/.test(p))) return null
  const nums = parts.map((p) => Number(p))
  if (nums.some((n) => n < 0)) return null
  if (parts.length === 4) {
    if (nums.some((n) => n > 255)) return null
    return (((nums[0]! << 24) | (nums[1]! << 16) | (nums[2]! << 8) | nums[3]!) >>> 0)
  }
  const last = nums[nums.length - 1]!
  if (parts.length === 2) {
    if (nums[0]! > 255 || last > 0xffffff) return null
    return (((nums[0]! << 24) | last) >>> 0)
  }
  // length 3
  if (nums[0]! > 255 || nums[1]! > 255 || last > 0xffff) return null
  return (((nums[0]! << 24) | (nums[1]! << 16) | last) >>> 0)
}

function isDisallowedIpv4(value: number): string | null {
  const a = (value >>> 24) & 0xff
  const b = (value >>> 16) & 0xff
  const c = (value >>> 8) & 0xff
  if (a === 0) return 'unspecified IPv4'
  if (a === 10) return 'RFC 1918 10/8'
  if (a === 100 && b >= 64 && b <= 127) return 'carrier-grade NAT'
  if (a === 127) return 'IPv4 loopback'
  if (a === 169 && b === 254) return 'link-local cloud metadata address'
  if (a === 172 && b >= 16 && b <= 31) return 'RFC 1918 172.16/12'
  if (a === 192 && b === 0 && c === 2) return 'IPv4 documentation range'
  if (a === 192 && b === 168) return 'RFC 1918 192.168/16'
  return null
}

function isDisallowedIpv6(rawHost: string): string | null {
  const inner = rawHost.replace(/^\[|\]$/g, '').toLowerCase()
  if (!inner.includes(':')) return null
  if (inner === '::1') return 'IPv6 loopback'
  if (inner === '::') return 'unspecified IPv6'
  if (/^f[cd][0-9a-f]{2}:/.test(inner)) return 'IPv6 unique-local'
  if (/^fe[89ab][0-9a-f]:/.test(inner)) return 'IPv6 link-local'
  if (inner.startsWith('::ffff:')) return 'IPv4-mapped IPv6'
  if (inner.startsWith('64:ff9b::')) return 'NAT64 address embedding a private IPv4'
  return null
}

/**
 * Pure base-URL validator shared between main and renderer.
 * - mode = 'local' | 'ollama': explicit loopback allowlist (http/https to 127.0.0.1, localhost, ::1),
 *   still rejecting URL credentials, query strings, and fragments.
 * - mode = 'remote' (default): HTTPS only, no credentials/query/fragment, no loopback/private/metadata hosts.
 *   Note: static structural check only — does not perform DNS resolution.
 */
export function validateBaseUrl(
  rawUrl: string,
  mode: 'remote' | 'local' | 'ollama' = 'remote'
): BaseUrlValidationResult {
  if (typeof rawUrl !== 'string') {
    return { valid: false, normalized: null, why: 'empty' }
  }
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { valid: false, normalized: null, why: 'empty' }
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { valid: false, normalized: null, why: 'control character' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { valid: false, normalized: null, why: 'not a URL' }
  }
  if (parsed.username || parsed.password) {
    return { valid: false, normalized: null, why: 'credentials in the URL' }
  }
  if (parsed.search || trimmed.includes('?')) {
    return { valid: false, normalized: null, why: 'query string' }
  }
  if (parsed.hash || trimmed.includes('#')) {
    return { valid: false, normalized: null, why: 'fragment' }
  }

  const isLocalMode = mode === 'local' || mode === 'ollama'
  if (isLocalMode) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, normalized: null, why: 'local endpoint must be http or https' }
    }
    if (!isLoopbackHostname(parsed.hostname)) {
      return { valid: false, normalized: null, why: 'local mode allows loopback only (127.0.0.1/::1/localhost)' }
    }
    const path = parsed.pathname.replace(/\/+$/, '')
    const normalized = `${parsed.origin}${path}`
    return { valid: true, normalized, why: 'ok (local loopback)' }
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, normalized: null, why: 'not https' }
  }

  const rawHost = parsed.hostname.toLowerCase()
  const hostNoTrailingDots = rawHost.replace(/\.+$/, '')
  if (!hostNoTrailingDots) {
    return { valid: false, normalized: null, why: 'empty host' }
  }
  if (hostNoTrailingDots === 'localhost') {
    return { valid: false, normalized: null, why: 'loopback name' }
  }
  if (hostNoTrailingDots.endsWith('.localhost')) {
    return { valid: false, normalized: null, why: '.localhost name' }
  }
  if (hostNoTrailingDots === 'metadata.google.internal') {
    return { valid: false, normalized: null, why: 'cloud metadata name' }
  }
  const v6Reason = isDisallowedIpv6(rawHost)
  if (v6Reason) {
    return { valid: false, normalized: null, why: v6Reason }
  }
  const v4Int = parseIpv4Int(hostNoTrailingDots)
  if (v4Int !== null) {
    const v4Reason = isDisallowedIpv4(v4Int)
    if (v4Reason) {
      return { valid: false, normalized: null, why: v4Reason }
    }
  } else if (!rawHost.startsWith('[') && !hostNoTrailingDots.includes('.')) {
    return { valid: false, normalized: null, why: 'single-label internal name' }
  }

  const path = parsed.pathname.replace(/\/+$/, '')
  const normalized = `${parsed.origin}${path}`
  return { valid: true, normalized, why: 'ok' }
}

export interface ByokFixtureCaseModel {
  id: string
  providers?: string[]
  valid: boolean
  why: string
}

export interface ByokFixtureCaseUrl {
  input: string
  expected: string | null
  why: string
}

export interface ByokFixture {
  accountModelProviders: string[]
  accountModelIds: ByokFixtureCaseModel[]
  customBaseUrls: ByokFixtureCaseUrl[]
}

/**
 * Dual-end parity check against mike's shared cases.json fixture.
 * Any divergence between validatorA (main) and validatorB (renderer) or any
 * mismatch against fixture expectations fails with explicit mismatches.
 */
export function runByokFixtureParity(
  fixture: ByokFixture,
  sideA: { validateModelId: typeof validateModelId; validateBaseUrl: typeof validateBaseUrl },
  sideB: { validateModelId: typeof validateModelId; validateBaseUrl: typeof validateBaseUrl }
): { ok: boolean; checked: number; unsupportedProviders: string[]; failures: string[] } {
  const failures: string[] = []
  let checked = 0
  for (const tc of fixture.accountModelIds) {
    const providers = tc.providers && tc.providers.length > 0 ? tc.providers : ['custom']
    for (const provider of providers) {
      checked++
      const resA = sideA.validateModelId(tc.id, { provider })
      const resB = sideB.validateModelId(tc.id, { provider })
      if (resA.valid !== tc.valid) failures.push(`model[A] ${provider} "${tc.id}": expected valid=${tc.valid}, got ${resA.valid} (${tc.why})`)
      if (resB.valid !== tc.valid) failures.push(`model[B] ${provider} "${tc.id}": expected valid=${tc.valid}, got ${resB.valid} (${tc.why})`)
      if (resA.valid !== resB.valid) failures.push(`model[parity] ${provider} "${tc.id}": A=${resA.valid} vs B=${resB.valid}`)
    }
  }
  for (const tc of fixture.customBaseUrls) {
    checked++
    const resA = sideA.validateBaseUrl(tc.input, 'remote')
    const resB = sideB.validateBaseUrl(tc.input, 'remote')
    if (resA.normalized !== tc.expected) failures.push(`url[A] "${tc.input}": expected ${String(tc.expected)}, got ${String(resA.normalized)} (${tc.why})`)
    if (resB.normalized !== tc.expected) failures.push(`url[B] "${tc.input}": expected ${String(tc.expected)}, got ${String(resB.normalized)} (${tc.why})`)
    if (resA.normalized !== resB.normalized) failures.push(`url[parity] "${tc.input}": A=${String(resA.normalized)} vs B=${String(resB.normalized)}`)
  }
  return {
    ok: failures.length === 0,
    checked,
    unsupportedProviders: fixture.accountModelProviders.filter((p) => isUnsupportedProvider(p)),
    failures,
  }
}
