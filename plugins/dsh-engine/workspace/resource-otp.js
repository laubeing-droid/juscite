/**
 * P14-W06 (A0453): Resource OTP passwordless entry for questionnaire & signing resources.
 *
 * Source adaptation (MIT):
 *   docassemble docassemble_webapp/docassemble/webapp/phonelogin/views.py (phone_login
 *   & phone_login_verify two-step workflow) adapted to Node.js ESM, reusing P14-W01's
 *   issueOtpChallenge / verifyOtpChallenge primitives from ./access.js (6-digit crypto.randomInt,
 *   SHA-256 digest storage, 10-min TTL, 5 max attempts, 60s resend rate limit, single-use).
 *
 * Security invariants:
 *   - Closed purpose set: ['questionnaire', 'signing'].
 *   - Channels: 'email' and 'sms'; unconfigured channel fails with otp_channel_unavailable.
 *   - OTP code is NEVER placed in URLs, HTTP responses, or logs.
 *   - Send failure deletes the challenge and never records a verified contact.
 *   - Verification requires exact (purpose, resourceId, contact) + valid local returnTarget
 *     belonging to that same resourceId (cross-resource / external-domain / other-contact denied).
 *   - Concurrent consume calls are serialized in Node single-threaded verifyOtpChallenge: strictly 1 succeeds.
 *   - Only issues a narrow resource session (never a runtime Bearer token).
 *   - Zero bare npm imports: only node:crypto + ./access.js.
 */
import { createHash } from 'node:crypto'
import { issueOtpChallenge, verifyOtpChallenge } from './access.js'

const PREFIX = '/api/juscite-workspace/otp/'
export const OTP_PURPOSES = Object.freeze(['questionnaire', 'signing'])
export const OTP_CHANNELS = Object.freeze(['email', 'sms'])
const OTP_RESEND_MS = 60_000
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_RE = /^\+?[0-9]([0-9\s-]{2,18})[0-9]$/
const RESOURCE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/

export class ResourceOtpError extends Error {
  constructor(code, status = 400) {
    super(code)
    this.code = code
    this.status = status
  }
}

const fail = (code, status = 400) => { throw new ResourceOtpError(code, status) }
const str = value => typeof value === 'string' ? value.trim() : ''
const sha256Hex = value => createHash('sha256').update(String(value)).digest('hex')

function normalizeContact(channel, contact) {
  const raw = str(contact)
  if (channel === 'email') {
    const email = raw.toLowerCase()
    if (!EMAIL_RE.test(email) || email.length > 254) fail('otp_contact_invalid', 400)
    return email
  }
  if (channel === 'sms') {
    if (!PHONE_RE.test(raw) || raw.length > 32) fail('otp_contact_invalid', 400)
    return raw.replace(/[\s-]/g, '')
  }
  fail('otp_channel_invalid', 400)
}

function validatePurpose(purpose) {
  const p = str(purpose)
  if (!OTP_PURPOSES.includes(p)) fail('otp_purpose_invalid', 400)
  return p
}

function validateResourceId(resourceId) {
  const id = str(resourceId)
  if (!RESOURCE_ID_RE.test(id)) fail('otp_resource_invalid', 400)
  return id
}

function validateReturnTarget(returnTarget, purpose, resourceId) {
  const raw = str(returnTarget)
  if (!raw) return `/${purpose}/${encodeURIComponent(resourceId)}`
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\0\r\n]/.test(raw)) {
    fail('otp_return_target_invalid', 400)
  }
  let parsed
  try { parsed = new URL(raw, 'http://127.0.0.1') } catch { fail('otp_return_target_invalid', 400) }
  if (parsed.origin !== 'http://127.0.0.1') fail('otp_return_target_invalid', 400)
  const pathname = parsed.pathname
  const expectedPrefix = `/${purpose}/${encodeURIComponent(resourceId)}`
  const sharePath = purpose === 'questionnaire' ? '/share/questionnaire' : '/share/approval'
  const matchesResourcePrefix = pathname === expectedPrefix || pathname.startsWith(expectedPrefix + '/')
  const matchesSharePath = pathname === sharePath && (parsed.searchParams.get('resourceId') === resourceId || parsed.searchParams.get('id') === resourceId)
  if (!matchesResourcePrefix && !matchesSharePath) fail('otp_return_target_invalid', 400)
  // Reject any code leaked in URL query string.
  if (parsed.searchParams.has('code') || parsed.searchParams.has('otp')) fail('otp_return_target_invalid', 400)
  return pathname + parsed.search
}

function mapAccessOtpError(error) {
  const msg = String(error?.message || '')
  if (msg === 'access_otp_resend_too_early') return new ResourceOtpError('otp_rate_limited', 429)
  if (msg === 'access_otp_expired') return new ResourceOtpError('otp_expired', 401)
  if (msg === 'access_otp_invalid') return new ResourceOtpError('otp_invalid', 401)
  return error
}

export function createResourceOtpService({
  challenges = new Map(),
  sendEmail,
  sendSms,
  issueGuestToken,
  now = Date.now,
} = {}) {
  const resendWindows = new Map()
  const verifiedContacts = new Map()

  const challengeKey = (purpose, resourceId, contactNorm) => sha256Hex(`${purpose}:${resourceId}:${contactNorm}`)
  const resendKey = (purpose, contactNorm) => sha256Hex(`resend:${purpose}:${contactNorm}`)

  function channelStatus() {
    return {
      email: typeof sendEmail === 'function',
      sms: typeof sendSms === 'function',
    }
  }

  async function requestOtp({ contact, channel, purpose, resourceId, returnTarget } = {}) {
    const validPurpose = validatePurpose(purpose)
    const validResourceId = validateResourceId(resourceId)
    const validChannel = str(channel)
    if (!OTP_CHANNELS.includes(validChannel)) fail('otp_channel_invalid', 400)
    const contactNorm = normalizeContact(validChannel, contact)
    const validReturn = validateReturnTarget(returnTarget, validPurpose, validResourceId)

    const sender = validChannel === 'email' ? sendEmail : sendSms
    if (typeof sender !== 'function') fail('otp_channel_unavailable', 503)

    const ts = now()
    for (const [k, expiresAt] of resendWindows) if (expiresAt <= ts) resendWindows.delete(k)
    const rKey = resendKey(validPurpose, contactNorm)
    const blockedUntil = resendWindows.get(rKey)
    if (blockedUntil && blockedUntil > ts) fail('otp_rate_limited', 429)

    const key = challengeKey(validPurpose, validResourceId, contactNorm)
    let issued
    try {
      issued = issueOtpChallenge(challenges, key, ts)
    } catch (error) {
      throw mapAccessOtpError(error)
    }
    const text = `Juscite ${validPurpose === 'signing' ? '签署' : '问卷'}访问验证码：${issued.code}（10 分钟内有效，请勿转发）。`
    try {
      await sender(contactNorm, text, { purpose: validPurpose, resourceId: validResourceId, expiresAt: issued.expiresAt })
    } catch {
      // Send failure must NOT leave a live challenge or create any verified contact record.
      challenges.delete(key)
      resendWindows.delete(rKey)
      fail('otp_send_failed', 503)
    }
    resendWindows.set(rKey, ts + OTP_RESEND_MS)
    // Never return or log the plaintext OTP code.
    return {
      ok: true,
      sent: true,
      channel: validChannel,
      purpose: validPurpose,
      resourceId: validResourceId,
      returnTarget: validReturn,
      expiresAt: issued.expiresAt,
    }
  }

  async function verifyOtp({ contact, code, channel, purpose, resourceId, returnTarget } = {}) {
    const validPurpose = validatePurpose(purpose)
    const validResourceId = validateResourceId(resourceId)
    const rawContact = str(contact)
    const inferredChannel = str(channel) || (rawContact.includes('@') ? 'email' : 'sms')
    const contactNorm = normalizeContact(inferredChannel, rawContact)
    const validReturn = validateReturnTarget(returnTarget, validPurpose, validResourceId)
    const key = challengeKey(validPurpose, validResourceId, contactNorm)
    try {
      verifyOtpChallenge(challenges, key, str(code), now())
    } catch (error) {
      throw mapAccessOtpError(error)
    }
    const principalId = `otp:${sha256Hex(contactNorm).slice(0, 16)}`
    if (typeof issueGuestToken !== 'function') fail('otp_session_issuer_unavailable', 503)
    const session = issueGuestToken({
      principalId,
      source: 'otp',
      resourceKind: validPurpose,
      resourceId: validResourceId,
      role: 'viewer',
      returnTarget: validReturn,
    })
    const contactKey = `${validPurpose}:${validResourceId}:${principalId}`
    verifiedContacts.set(contactKey, {
      principalId,
      purpose: validPurpose,
      resourceId: validResourceId,
      channel: inferredChannel,
      verifiedAt: now(),
    })
    return {
      ok: true,
      verified: true,
      principalId,
      resourceKind: validPurpose,
      resourceId: validResourceId,
      role: 'viewer',
      returnTarget: validReturn,
      tokenType: 'narrow_resource_session',
      sessionToken: session.sessionToken,
      expiresAt: session.expiresAt,
    }
  }

  function listVerifiedContacts() {
    return [...verifiedContacts.values()]
  }

  function errorResponse(error) {
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
    if (error instanceof ResourceOtpError) {
      return Response.json({ ok: false, code: error.code }, { status: error.status, headers })
    }
    return Response.json({ ok: false, code: 'otp_operation_failed' }, { status: 500, headers })
  }

  async function publicHandler(request) {
    const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
    const url = new URL(request.url)
    try {
      if (url.pathname === '/otp/request' && request.method === 'POST') {
        const body = (await request.json()) ?? {}
        return Response.json(await requestOtp(body), { headers })
      }
      if (url.pathname === '/otp/verify' && request.method === 'POST') {
        const body = (await request.json()) ?? {}
        return Response.json(await verifyOtp(body), { headers })
      }
      return Response.json({ ok: false, code: 'otp_route_not_found' }, { status: 404, headers })
    } catch (error) {
      return errorResponse(error)
    }
  }

  return {
    purposes: OTP_PURPOSES,
    channels: channelStatus,
    requestOtp,
    verifyOtp,
    listVerifiedContacts,
    publicHandler,
    errorResponse,
  }
}

export function mountResourceOtpRoutes(ctx, options = {}) {
  const service = options.service || createResourceOtpService(options)
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }

  ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + 'channels',
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => Response.json({ ok: true, channels: service.channels(), purposes: service.purposes }, { headers }),
  }))

  ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + 'request',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      try {
        const body = (await request.json()) ?? {}
        return Response.json(await service.requestOtp(body), { headers })
      } catch (error) {
        return service.errorResponse(error)
      }
    },
  }))

  ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + 'verify',
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      try {
        const body = (await request.json()) ?? {}
        return Response.json(await service.verifyOtp(body), { headers })
      } catch (error) {
        return service.errorResponse(error)
      }
    },
  }))

  return service
}
