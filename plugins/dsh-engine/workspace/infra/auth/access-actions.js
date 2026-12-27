import { randomBytes } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { sha256Hex } from '../../lib/shared.js'
import { assertSameOrigin, opaqueToken } from './utils.js'

const SMS_PHONE_RE = /^\+?[0-9]([0-9\s-]{2,18})[0-9]$/
const MEMBER_ACTIONS = new Set(['status', 'authorize', 'logout', 'password', 'step-up', 'totp-start', 'totp-confirm', 'totp-disable'])
const PUBLIC_READ_ACTIONS = new Set(['login', 'sms-verify', 'recover', 'recovery-challenge', 'setup', 'revoke-sessions'])
const THROTTLED_401 = new Set(['access_credentials_invalid', 'access_totp_required', 'access_recovery_challenge_invalid', 'access_otp_invalid', 'access_otp_expired'])

const answer = (v) => String(v ?? '').trim().toLowerCase()
const recoveryCode = (v) => String(v ?? '').replace(/[-\s]/g, '').toUpperCase()
const secretName = (account) => 'workspace.access.totp.' + account.id

async function parseAccessBody(request, fail) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) fail('access_json_required')
  const text = await request.text()
  if (Buffer.byteLength(text) > 65_536) fail('access_body_too_large', 413)
  let body
  try { body = JSON.parse(text) } catch { fail('access_json_invalid') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('access_json_invalid')
  return body
}

async function sendSmsOr(s, phone, code) {
  if (typeof s.sendSms !== 'function') s.fail('access_sms_unavailable', 503)
  try { await s.sendSms(phone, 'Juscite 验证码 ' + code) } catch { s.fail('access_sms_send_failed', 503) }
}

async function handleSetup(s, ctx) {
  if (ctx.account) s.fail('access_already_initialized', 409)
  const username = s.usernameField(ctx.body.username)
  const password = await s.makeHash(s.passwordFields(ctx.body))
  const id = randomBytes(16).toString('hex')
  const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g).join('-'))
  const created = {
    version: 1, id, enabled: true, username, password, questions: [],
    totpEnabled: false, lastTotpCounter: -1, recoveryPolicy: 'offline',
    recoveryHashes: recoveryCodes.map((code) => sha256Hex(id + ':' + recoveryCode(code))),
  }
  ctx.persist(created)
  const logged = s.login(ctx.request, created)
  const probeReq = new Request(ctx.request.url, { headers: { cookie: logged.setCookie.split(';')[0] } })
  return s.json({ ok: true, ...s.publicState(probeReq, created), recoveryCodes }, 200, logged.setCookie)
}

async function handleLogin(s, ctx) {
  s.throttle()
  if (typeof ctx.body.username !== 'string') s.fail('access_credentials_invalid', 401)
  if (ctx.body.username.toLowerCase() !== ctx.account.username.toLowerCase()) {
    ctx.account = s.team?.account('username', ctx.body.username)
    if (!ctx.account) s.fail('access_credentials_invalid', 401)
  }
  await s.credential(ctx.account, { currentPassword: ctx.body.password, totpCode: ctx.body.totpCode }, null)
  if (ctx.account.member && !s.team.role(ctx.account.id)) s.fail('access_credentials_invalid', 401)
  s.failures = 0
  if (ctx.account.smsMfaEnabled) {
    const challengeId = opaqueToken()
    const key = sha256Hex(ctx.account.id + ':login:' + challengeId)
    const issued = s.issueOtpChallenge(s.challenges, key, s.now())
    try { await sendSmsOr(s, ctx.account.smsPhone, issued.code) } catch (error) { s.challenges.delete(key); throw error }
    return s.json({ ok: true, smsRequired: true, challengeId, expiresAt: issued.expiresAt })
  }
  s.securityEvents?.recordSecurityEvent({ eventType: 'access.' + ctx.action, actor: ctx.account.id })
  const logged = s.login(ctx.request, ctx.account)
  return s.json({ ok: true, authenticated: true, username: ctx.account.username, sessionExpiresAt: logged.expiresAt }, 200, logged.setCookie)
}

function handleSmsVerify(s, ctx) {
  s.throttle()
  if (typeof ctx.body.challengeId !== 'string' || ctx.body.challengeId.length > 128) s.fail('access_otp_invalid', 401)
  s.verifyOtpChallenge(s.challenges, sha256Hex(ctx.account.id + ':login:' + ctx.body.challengeId), ctx.body.smsCode, s.now())
  s.failures = 0
  s.securityEvents?.recordSecurityEvent({ eventType: 'access.' + ctx.action, actor: ctx.account.id })
  const logged = s.login(ctx.request, ctx.account)
  return s.json({ ok: true, authenticated: true, username: ctx.account.username, sessionExpiresAt: logged.expiresAt }, 200, logged.setCookie)
}

function handleRecoveryChallenge(s, ctx) {
  s.throttle()
  const { account, body } = ctx
  if (account.recoveryPolicy === 'offline') s.fail('access_recovery_offline', 403)
  if (typeof body.username !== 'string' || body.username.toLowerCase() !== account.username.toLowerCase()) s.fail('access_credentials_invalid', 401)
  for (const [id, entry] of s.challenges) if (entry.expiresAt <= s.now()) s.challenges.delete(id)
  while (s.challenges.size >= 16) s.challenges.delete(s.challenges.keys().next().value)
  const challengeId = opaqueToken(), expiresAt = s.now() + 5 * 60_000
  s.challenges.set(sha256Hex(challengeId), { accountId: account.id, expiresAt })
  return s.json({
    ok: true, challengeId, expiresAt, questions: account.questions.map((q) => q.question),
    policy: account.recoveryPolicy, requiresTotp: account.recoveryPolicy.includes('totp'),
    requiresRecoveryCode: account.recoveryPolicy.includes('recovery-code'),
  })
}

async function handleRecover(s, ctx) {
  s.throttle()
  const { account, body, request } = ctx
  if (account.recoveryPolicy === 'offline') s.fail('access_recovery_offline', 403)
  const challenge = typeof body.challengeId === 'string' && s.challenges.get(sha256Hex(body.challengeId))
  if (!challenge || challenge.accountId !== account.id || challenge.expiresAt <= s.now()) s.fail('access_recovery_challenge_invalid', 401)
  if (!Array.isArray(body.answers) || body.answers.length !== 3 || body.answers.some((v) => typeof v !== 'string' || v.length > 1024)) s.fail('access_credentials_invalid', 401)
  const verified = await Promise.all(account.questions.map((q, i) => s.matches(answer(body.answers[i]), q.answer)))
  if (!verified.every(Boolean)) s.fail('access_credentials_invalid', 401)
  let hashes = account.recoveryHashes, counter = account.lastTotpCounter
  if (account.recoveryPolicy.includes('recovery-code')) {
    const candidate = sha256Hex(account.id + ':' + recoveryCode(body.recoveryCode))
    const idx = hashes.findIndex((stored) => s.equal(candidate, stored))
    if (idx < 0) s.fail('access_credentials_invalid', 401)
    hashes = hashes.filter((_, i) => i !== idx)
  }
  if (account.recoveryPolicy.includes('totp')) {
    const stored = await s.secret('get', secretName(account))
    if (!stored) s.fail('access_keychain_unavailable', 503)
    counter = s.totpCounter(stored, body.totpCode, s.now(), counter)
  }
  const updated = { ...account, password: await s.makeHash(s.passwordFields(body)), recoveryHashes: hashes, lastTotpCounter: counter }
  ctx.persist(updated)
  s.sessions.clear(); s.challenges.clear(); s.failures = 0
  const logged = s.login(request, updated, true)
  return s.json({ ok: true, authenticated: true, recoveryCodesRemaining: hashes.length, stepUpExpiresAt: s.now() + s.STEP_UP_TTL }, 200, logged.setCookie)
}

async function handleSmsActions(s, ctx) {
  const { action, account, body, current, request } = ctx
  const elevated = s.requireSession(request, account, true)
  const pendingKey = 'workspace.access.sms.pending.' + elevated.id
  const key = sha256Hex(account.id + ':sms-setup')
  if (action === 'sms-setup') {
    await s.credential(account, body, current, false)
    if (typeof body.phone !== 'string' || !SMS_PHONE_RE.test(body.phone.trim())) s.fail('access_sms_phone_invalid')
    const phone = body.phone.trim()
    const issued = s.issueOtpChallenge(s.challenges, key, s.now())
    try { await sendSmsOr(s, phone, issued.code) } catch (error) { s.challenges.delete(key); throw error }
    await s.secret('set', pendingKey, phone)
    return s.json({ ok: true, expiresAt: issued.expiresAt })
  }
  if (action === 'sms-setup-confirm') {
    const pendingPhone = await s.secret('get', pendingKey)
    if (typeof body.phone !== 'string' || body.phone.trim() !== String(pendingPhone ?? '')) s.fail('access_sms_phone_mismatch')
    s.verifyOtpChallenge(s.challenges, key, body.smsCode, s.now())
    ctx.persist({ ...account, smsMfaEnabled: true, smsPhone: String(pendingPhone) })
    await s.secret('delete', pendingKey)
    return s.json({ ok: true, smsMfaEnabled: true })
  }
  ctx.persist({ ...account, smsMfaEnabled: false, smsPhone: '' })
  s.challenges.delete(key)
  await s.secret('delete', pendingKey)
  return s.json({ ok: true, smsMfaEnabled: false })
}

async function handleAccountUpdates(s, ctx) {
  const { action, account, body, current } = ctx
  if (action === 'username') {
    const username = s.usernameField(body.username)
    if (s.team?.account('username', username)) s.fail('team_username_in_use', 409)
    await s.credential(account, body, current, false)
    ctx.persist({ ...account, username })
    return s.json({ ok: true, username })
  }
  if (action === 'password') {
    const next = s.passwordFields(body)
    await s.credential(account, body, current)
    ctx.persist({ ...account, password: await s.makeHash(next) })
    s.revokeOthers(current)
    return s.json({ ok: true })
  }
  if (!Array.isArray(body.questions) || body.questions.length !== 3
    || body.questions.some((q) => typeof q?.question !== 'string' || !q.question.trim() || q.question.length > 200
      || typeof q.answer !== 'string' || !answer(q.answer) || q.answer.length > 1024)
    || new Set(body.questions.map((q) => q.question.trim().toLowerCase())).size !== 3) s.fail('access_questions_invalid')
  await s.credential(account, body, current)
  const questions = await Promise.all(body.questions.map(async (q) => ({ question: q.question.trim(), answer: await s.makeHash(answer(q.answer)) })))
  ctx.persist({ ...account, questions })
  return s.json({ ok: true, questions: questions.map((q) => q.question) })
}

async function handleElevatedActions(s, ctx) {
  const { action, account, body, current, request } = ctx
  s.requireSession(request, account, true)
  if (action === 'recovery-policy') {
    if (!s.RECOVERY_POLICIES.includes(body.policy)) s.fail('access_recovery_policy_invalid')
    if (body.policy !== 'offline' && account.questions.length !== 3) s.fail('access_questions_required', 409)
    if (body.policy.includes('totp') && !account.totpEnabled) s.fail('access_totp_not_enabled', 409)
    ctx.persist({ ...account, recoveryPolicy: body.policy })
    s.revokeOthers(current); s.challenges.clear()
    return s.json({ ok: true, recoveryPolicy: body.policy })
  }
  if (action === 'totp-start') {
    if (account.totpEnabled) s.fail('access_totp_already_enabled', 409)
    const value = s.encodeBase32(randomBytes(20))
    const key = secretName(account) + '.pending'
    await s.secret('set', key, value)
    s.pendingTotp = { sessionId: current.id, expiresAt: s.now() + 10 * 60_000, key }
    return s.json({
      ok: true, secret: value, expiresAt: s.pendingTotp.expiresAt,
      otpauthUrl: 'otpauth://totp/' + encodeURIComponent('Juscite:' + account.username) + '?secret=' + value + '&issuer=Juscite&algorithm=SHA1&digits=6&period=30',
    })
  }
  if (action === 'totp-confirm') return handleTotpConfirm(s, ctx)
  return handleDisableOrTotpOff(s, ctx)
}

async function handleTotpConfirm(s, { account, body, current, persist }) {
  if (account.totpEnabled) s.fail('access_totp_already_enabled', 409)
  if (!s.pendingTotp || s.pendingTotp.sessionId !== current.id || s.pendingTotp.expiresAt <= s.now()) s.fail('access_totp_setup_expired', 409)
  const pendingKey = secretName(account) + '.pending'
  const value = await s.secret('get', pendingKey)
  if (!value) s.fail('access_keychain_unavailable', 503)
  const counter = s.totpCounter(value, body.totpCode, s.now())
  await s.secret('set', secretName(account), value)
  try {
    await s.secret('delete', pendingKey)
    persist({ ...account, totpEnabled: true, lastTotpCounter: counter })
  } catch (error) {
    try { await s.secret('delete', secretName(account)); await s.secret('set', pendingKey, value) }
    catch { s.fail('access_rollback_failed', 503) }
    throw error
  }
  s.pendingTotp = null; s.revokeOthers(current)
  return s.json({ ok: true, totpEnabled: true })
}

async function handleDisableOrTotpOff(s, { action, account, current, request, secure, persist }) {
  if (action === 'totp-disable' && account.recoveryPolicy.includes('totp')) s.fail('access_recovery_policy_requires_totp', 409)
  if (s.pendingTotp) { await s.secret('delete', s.pendingTotp.key); s.pendingTotp = null }
  let stored
  if (account.totpEnabled) {
    stored = await s.secret('get', secretName(account))
    if (!stored) s.fail('access_keychain_unavailable', 503)
  }
  try {
    if (stored) await s.secret('delete', secretName(account))
    if (action === 'disable') secure(account.id, () => unlinkSync(s.accountPath), () => s.save(account))
    else persist({ ...account, totpEnabled: false, lastTotpCounter: -1 })
  } catch (error) {
    if (stored) { try { await s.secret('set', secretName(account), stored) } catch { s.fail('access_rollback_failed', 503) } }
    throw error
  }
  if (action === 'disable') { s.sessions.clear(); s.challenges.clear(); return s.json({ ok: true, enabled: false }, 200, s.cookie(request, '', 0)) }
  s.revokeOthers(current)
  return s.json({ ok: true, totpEnabled: false })
}

async function dispatchPostAction(s, ctx) {
  const { action, body, request } = ctx
  if (action === 'setup') return handleSetup(s, ctx)
  if (action === 'revoke-sessions') {
    if (body.confirmFullClear !== true || body.fullClearCompleted !== true) s.fail('access_revoke_guard_failed', 403)
    s.sessions.clear(); s.challenges.clear()
    return s.json({ ok: true, revokedAll: true, accessEnabled: Boolean(ctx.account) }, 200, s.cookie(request, '', 0))
  }
  if (!ctx.account) s.fail('access_not_initialized', 409)
  if (action === 'login') return handleLogin(s, ctx)
  if (action === 'sms-verify') return handleSmsVerify(s, ctx)
  if (action === 'recovery-challenge') return handleRecoveryChallenge(s, ctx)
  if (action === 'recover') return handleRecover(s, ctx)
  ctx.current = s.requireSession(request, ctx.account)
  if (action === 'logout') {
    ctx.secure(ctx.account.id, () => s.sessions.delete(ctx.current.id), () => s.sessions.set(ctx.current.id, ctx.current))
    return s.json({ ok: true }, 200, s.cookie(request, '', 0))
  }
  if (action === 'step-up') {
    await s.credential(ctx.account, body, null)
    const before = ctx.current.stepUpUntil
    ctx.secure(ctx.account.id, () => { s.sessions.get(ctx.current.id).stepUpUntil = s.now() + s.STEP_UP_TTL }, () => { s.sessions.get(ctx.current.id).stepUpUntil = before })
    s.failures = 0
    return s.json({ ok: true, stepUpExpiresAt: s.now() + s.STEP_UP_TTL })
  }
  if (action.startsWith('sms-')) return handleSmsActions(s, ctx)
  if (['username', 'password', 'questions'].includes(action)) return handleAccountUpdates(s, ctx)
  if (['recovery-policy', 'totp-start', 'totp-confirm', 'totp-disable', 'disable'].includes(action)) return handleElevatedActions(s, ctx)
  s.fail('access_route_unavailable', 404)
}

export async function handleAccessRequest(s, request) {
  const path = new URL(request.url).pathname.replace(/^\/v1\/dsh\/plugin-api/, '')
  if (!path.startsWith(s.PREFIX) || !s.ACCESS_ROUTES.includes(path.slice(s.PREFIX.length))) return null
  const action = path.slice(s.PREFIX.length)
  const methods = ['status', 'authorize'].includes(action) ? ['GET', 'HEAD'] : ['POST']
  if (!methods.includes(request.method)) return new Response(null, { status: 405, headers: { allow: methods.join(', ') } })
  const ctx = { action, request, account: null, body: null, current: null }
  ctx.secure = (actor, commit, undo) => (s.securityEvents ? s.securityEvents.change({ eventType: 'access.' + action, actor }, commit, undo) : commit())
  ctx.persist = (updated) => ctx.secure(updated.id, () => s.save(updated), () => {
    if (!updated.member) { if (ctx.account) s.save(ctx.account); else unlinkSync(s.accountPath) }
  })
  try {
    assertSameOrigin(request, s.fail, 'access_origin_rejected', true)
    ctx.account = PUBLIC_READ_ACTIONS.has(action) ? s.read() : s.sessionAccount(request)
    if (ctx.account?.member && !MEMBER_ACTIONS.has(action)) s.fail('team_forbidden', 403)
    if (action === 'disable' && s.team?.config()) s.fail('team_enabled', 409)
    if (action === 'status') return request.method === 'HEAD' ? new Response(null, { headers: { 'cache-control': 'no-store' } }) : s.json({ ok: true, ...s.publicState(request, ctx.account) })
    if (action === 'authorize') {
      const result = s.authorize(request, { stepUp: request.headers.get('x-juscite-step-up') === '1', enrolledMfa: request.headers.get('x-juscite-assurance') === 'mfa' })
      return s.json(result, result.ok ? 200 : result.status)
    }
    ctx.body = await parseAccessBody(request, s.fail)
    return await dispatchPostAction(s, ctx)
  } catch (error) {
    const isAccess = error instanceof s.AccessError
    const status = isAccess ? error.status : 503
    if ((status === 401 && THROTTLED_401.has(error.message)) || error.message === 'access_sms_send_failed') {
      s.failures++; if (s.failures >= 5) s.blockedUntil = s.now() + 30_000
    }
    if (s.securityEvents && status === 401 && ['login', 'sms-verify', 'recover', 'step-up'].includes(action)) {
      try { s.securityEvents.recordSecurityEvent({ eventType: 'access.' + action, actor: action === 'login' ? null : ctx.account?.id, outcome: 'denied', reason: error.message }) }
      catch (failure) { return s.json({ ok: false, error: failure.code }, 503) }
    }
    return s.json({
      ok: false,
      error: isAccess ? error.message : error.code === 'security_event_write_failed' ? error.code : 'access_operation_failed',
      ...(status === 429 ? { retryAfter: Math.ceil((s.blockedUntil - s.now()) / 1000) } : {}),
    }, status)
  }
}
