/**
 * P14-W06 (A0453): Resource OTP passwordless entry for questionnaire & signing resources.
 *
 * Adapted from docassemble phone_login / phone_login_verify (MIT), reusing ./access.js
 * issueOtpChallenge / verifyOtpChallenge primitives (6-digit crypto.randomInt, SHA-256
 * digest storage, 10-min TTL, 5 max attempts, 60s resend limit, single-use).
 */
import { issueOtpChallenge, verifyOtpChallenge } from './access.js'
import { sha256Hex, trimStr } from './lib/shared.js'
import { STRICT_HEADERS, noStoreJson } from './infra/auth/utils.js'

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
const challengeKey = (purpose, resourceId, contactNorm) => sha256Hex(`${purpose}:${resourceId}:${contactNorm}`)
const resendKey = (purpose, contactNorm) => sha256Hex(`resend:${purpose}:${contactNorm}`)

function normalizeContact(channel, contact) {
  const raw = trimStr(contact)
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
  const p = trimStr(purpose)
  if (!OTP_PURPOSES.includes(p)) fail('otp_purpose_invalid', 400)
  return p
}

function validateResourceId(resourceId) {
  const id = trimStr(resourceId)
  if (!RESOURCE_ID_RE.test(id)) fail('otp_resource_invalid', 400)
  return id
}

function validateReturnTarget(returnTarget, purpose, resourceId) {
  const raw = trimStr(returnTarget)
  if (!raw) return `/${purpose}/${encodeURIComponent(resourceId)}`
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\0\r\n]/.test(raw)) fail('otp_return_target_invalid', 400)
  let parsed
  try { parsed = new URL(raw, 'http://127.0.0.1') } catch { fail('otp_return_target_invalid', 400) }
  if (parsed.origin !== 'http://127.0.0.1') fail('otp_return_target_invalid', 400)
  const { pathname, searchParams } = parsed
  const expectedPrefix = `/${purpose}/${encodeURIComponent(resourceId)}`
  const sharePath = purpose === 'questionnaire' ? '/share/questionnaire' : '/share/approval'
  const matchesResourcePrefix = pathname === expectedPrefix || pathname.startsWith(expectedPrefix + '/')
  const matchesSharePath = pathname === sharePath && (searchParams.get('resourceId') === resourceId || searchParams.get('id') === resourceId)
  if (!matchesResourcePrefix && !matchesSharePath) fail('otp_return_target_invalid', 400)
  if (searchParams.has('code') || searchParams.has('otp')) fail('otp_return_target_invalid', 400)
  return pathname + parsed.search
}

function mapAccessOtpError(error) {
  const msg = String(error?.message || '')
  if (msg === 'access_otp_resend_too_early') return new ResourceOtpError('otp_rate_limited', 429)
  if (msg === 'access_otp_expired') return new ResourceOtpError('otp_expired', 401)
  if (msg === 'access_otp_invalid') return new ResourceOtpError('otp_invalid', 401)
  return error
}

function otpErrorResponse(error) {
  if (error instanceof ResourceOtpError) return noStoreJson({ ok: false, code: error.code }, error.status, STRICT_HEADERS)
  return noStoreJson({ ok: false, code: 'otp_operation_failed' }, 500, STRICT_HEADERS)
}

async function requestOtpImpl(state, { contact, channel, purpose, resourceId, returnTarget } = {}) {
  const validPurpose = validatePurpose(purpose)
  const validResourceId = validateResourceId(resourceId)
  const validChannel = trimStr(channel)
  if (!OTP_CHANNELS.includes(validChannel)) fail('otp_channel_invalid', 400)
  const contactNorm = normalizeContact(validChannel, contact)
  const validReturn = validateReturnTarget(returnTarget, validPurpose, validResourceId)

  const sender = validChannel === 'email' ? state.sendEmail : state.sendSms
  if (typeof sender !== 'function') fail('otp_channel_unavailable', 503)

  const ts = state.now()
  for (const [k, expiresAt] of state.resendWindows) if (expiresAt <= ts) state.resendWindows.delete(k)
  const rKey = resendKey(validPurpose, contactNorm)
  const blockedUntil = state.resendWindows.get(rKey)
  if (blockedUntil && blockedUntil > ts) fail('otp_rate_limited', 429)

  const key = challengeKey(validPurpose, validResourceId, contactNorm)
  let issued
  try { issued = issueOtpChallenge(state.challenges, key, ts) } catch (error) { throw mapAccessOtpError(error) }
  const text = `Juscite ${validPurpose === 'signing' ? '签署' : '问卷'}访问验证码：${issued.code}（10 分钟内有效，请勿转发）。`
  try {
    await sender(contactNorm, text, { purpose: validPurpose, resourceId: validResourceId, expiresAt: issued.expiresAt })
  } catch {
    state.challenges.delete(key)
    state.resendWindows.delete(rKey)
    fail('otp_send_failed', 503)
  }
  state.resendWindows.set(rKey, ts + OTP_RESEND_MS)
  return {
    ok: true, sent: true, channel: validChannel, purpose: validPurpose,
    resourceId: validResourceId, returnTarget: validReturn, expiresAt: issued.expiresAt,
  }
}

async function verifyOtpImpl(state, { contact, code, channel, purpose, resourceId, returnTarget } = {}) {
  const validPurpose = validatePurpose(purpose)
  const validResourceId = validateResourceId(resourceId)
  const rawContact = trimStr(contact)
  const inferredChannel = trimStr(channel) || (rawContact.includes('@') ? 'email' : 'sms')
  const contactNorm = normalizeContact(inferredChannel, rawContact)
  const validReturn = validateReturnTarget(returnTarget, validPurpose, validResourceId)
  const key = challengeKey(validPurpose, validResourceId, contactNorm)
  try { verifyOtpChallenge(state.challenges, key, trimStr(code), state.now()) } catch (error) { throw mapAccessOtpError(error) }
  const principalId = `otp:${sha256Hex(contactNorm).slice(0, 16)}`
  if (typeof state.issueGuestToken !== 'function') fail('otp_session_issuer_unavailable', 503)
  const session = state.issueGuestToken({
    principalId, source: 'otp', resourceKind: validPurpose,
    resourceId: validResourceId, role: 'viewer', returnTarget: validReturn,
  })
  state.verifiedContacts.set(`${validPurpose}:${validResourceId}:${principalId}`, {
    principalId, purpose: validPurpose, resourceId: validResourceId, channel: inferredChannel, verifiedAt: state.now(),
  })
  return {
    ok: true, verified: true, principalId, resourceKind: validPurpose, resourceId: validResourceId,
    role: 'viewer', returnTarget: validReturn, tokenType: 'narrow_resource_session',
    sessionToken: session.sessionToken, expiresAt: session.expiresAt,
  }
}

async function publicHandlerImpl(state, request) {
  const url = new URL(request.url)
  try {
    if (request.method === 'POST' && url.pathname === '/otp/request') {
      return noStoreJson(await requestOtpImpl(state, (await request.json()) ?? {}), 200, STRICT_HEADERS)
    }
    if (request.method === 'POST' && url.pathname === '/otp/verify') {
      return noStoreJson(await verifyOtpImpl(state, (await request.json()) ?? {}), 200, STRICT_HEADERS)
    }
    return noStoreJson({ ok: false, code: 'otp_route_not_found' }, 404, STRICT_HEADERS)
  } catch (error) {
    return otpErrorResponse(error)
  }
}

export function createResourceOtpService({
  challenges = new Map(),
  sendEmail,
  sendSms,
  issueGuestToken,
  now = Date.now,
} = {}) {
  const state = { challenges, sendEmail, sendSms, issueGuestToken, now, resendWindows: new Map(), verifiedContacts: new Map() }
  return {
    purposes: OTP_PURPOSES,
    channels: () => ({ email: typeof state.sendEmail === 'function', sms: typeof state.sendSms === 'function' }),
    requestOtp: (params) => requestOtpImpl(state, params),
    verifyOtp: (params) => verifyOtpImpl(state, params),
    listVerifiedContacts: () => [...state.verifiedContacts.values()],
    publicHandler: (request) => publicHandlerImpl(state, request),
    errorResponse: otpErrorResponse,
  }
}

export function mountResourceOtpRoutes(ctx, options = {}) {
  const service = options.service || createResourceOtpService(options)
  ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + 'channels', methods: ['GET'], requestBody: 'buffered',
    fetch: async () => noStoreJson({ ok: true, channels: service.channels(), purposes: service.purposes }, 200, STRICT_HEADERS),
  }))
  for (const [suffix, fn] of [['request', (b) => service.requestOtp(b)], ['verify', (b) => service.verifyOtp(b)]]) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: PREFIX + suffix, methods: ['POST'], requestBody: 'buffered',
      fetch: async (request) => {
        try { return noStoreJson(await fn((await request.json()) ?? {}), 200, STRICT_HEADERS) }
        catch (error) { return service.errorResponse(error) }
      },
    }))
  }
  return service
}
