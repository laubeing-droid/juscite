/** #136: workspace-owned local access protection. No business data or secrets in this file's store. */
import { createHash, createHmac, pbkdf2, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

export const ACCESS_COOKIE = 'juscite_access'
export const ACCESS_ROUTES = ['status', 'authorize', 'setup', 'login', 'logout', 'step-up', 'password', 'username', 'questions',
  'totp-start', 'totp-confirm', 'totp-disable', 'recovery-policy', 'recovery-challenge', 'recover', 'disable',
  'sms-setup', 'sms-setup-confirm', 'sms-verify', 'sms-disable', 'revoke-sessions']
export const RECOVERY_POLICIES = ['offline', 'questions', 'questions-recovery-code', 'questions-totp', 'questions-totp-recovery-code']
const PREFIX = '/api/juscite-workspace/access/'
const SESSION_TTL = 12 * 60 * 60 * 1000
const SESSION_IDLE_TTL = 30 * 60 * 1000
const SESSION_MAX = 64
const STEP_UP_TTL = 15 * 60 * 1000
const OTP_TTL = 10 * 60_000
const OTP_RESEND = 60_000
const OTP_MAX_ATTEMPTS = 5
const ITERATIONS = 600_000
const derive = promisify(pbkdf2)
const hash = value => createHash('sha256').update(value).digest('hex')
const token = () => randomBytes(32).toString('base64url')
const answer = value => String(value ?? '').trim().toLowerCase()
const recoveryCode = value => String(value ?? '').replace(/[-\s]/g, '').toUpperCase()
const secretName = account => 'workspace.access.totp.' + account.id
export const accessAccountPath = dataDir => join(resolve(dataDir), 'access-protection', 'account.json')
class AccessError extends Error {
  constructor(code, status = 400) { super(code); this.status = status }
}
const fail = (code, status) => { throw new AccessError(code, status) }
const equal = (a, b) => {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
const validHash = value => value?.algorithm === 'pbkdf2-sha256' && Number.isInteger(value.iterations)
  && value.iterations >= ITERATIONS && value.iterations <= 2_000_000
  && /^[a-f0-9]{32}$/.test(value.salt) && /^[a-f0-9]{64}$/.test(value.digest)
async function makeHash(value) {
  const salt = randomBytes(16).toString('hex')
  return { algorithm: 'pbkdf2-sha256', iterations: ITERATIONS, salt,
    digest: (await derive(value, Buffer.from(salt, 'hex'), ITERATIONS, 32, 'sha256')).toString('hex') }
}
async function matches(value, record) {
  const actual = await derive(value, Buffer.from(record.salt, 'hex'), record.iterations, 32, 'sha256')
  return equal(actual, Buffer.from(record.digest, 'hex'))
}
function passwordFields(body) {
  if (typeof body.password !== 'string' || [...body.password].length < 8 || Buffer.byteLength(body.password) > 1024) fail('access_password_invalid')
  if (body.password !== body.confirmPassword) fail('access_password_confirmation_mismatch')
  return body.password
}
function usernameField(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{3,32}$/.test(value)) fail('access_username_invalid')
  return value
}
function decodeBase32(secret) {
  let bits = ''
  for (const char of secret.toUpperCase().replace(/=+$/, '')) {
    const value = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char)
    if (value < 0) fail('access_totp_secret_invalid', 503)
    bits += value.toString(2).padStart(5, '0')
  }
  return Buffer.from((bits.match(/.{8}/g) ?? []).map(b => parseInt(b, 2)))
}
function encodeBase32(bytes) {
  const bits = [...bytes].map(byte => byte.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{1,5}/g) ?? []).map(chunk => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(chunk.padEnd(5, '0'), 2)]).join('')
}
/** RFC 6238 SHA-1; optional digit count permits the published eight-digit vectors. */
export function totpCode(secret, time, digits = 6) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30_000)))
  const digest = createHmac('sha1', decodeBase32(secret)).update(counter).digest()
  const offset = digest[digest.length - 1] & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0')
}
function totpCounter(secret, code, time, previous = -1) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) fail('access_totp_required', 401)
  const current = Math.floor(time / 30_000)
  for (const offset of [0, -1, 1]) {
    const counter = current + offset
    if (counter >= 0 && counter > previous && equal(totpCode(secret, counter * 30_000), code)) return counter
  }
  fail('access_credentials_invalid', 401)
}
/** A0456（SMS 第二步）与 P14-W06（sso/资源 OTP）共用的六位码挑战原语：Map 里只存
 * sha256(码+key) 摘要与元数据，明文码只在返回值出现一次；过期清扫沿 recovery-challenge 样式。 */
export function issueOtpChallenge(challenges, key, now) {
  for (const [id, entry] of challenges) if (entry.expiresAt <= now) challenges.delete(id)
  while (challenges.size >= 16) challenges.delete(challenges.keys().next().value)
  const previous = challenges.get(key)
  if (previous && previous.lastSentAt + OTP_RESEND > now) fail('access_otp_resend_too_early', 429)
  const code = String(randomInt(100000, 1000000))
  const expiresAt = now + OTP_TTL
  challenges.set(key, { digest: hash(code + key), expiresAt, attempts: 0, lastSentAt: now, consumed: false })
  return { code, expiresAt }
}
export function verifyOtpChallenge(challenges, key, code, now) {
  const entry = challenges.get(key)
  if (!entry || entry.consumed) fail('access_otp_invalid', 401)
  if (entry.expiresAt <= now) { challenges.delete(key); fail('access_otp_expired', 401) }
  if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !equal(Buffer.from(hash(code + key)), Buffer.from(entry.digest))) {
    entry.attempts++
    if (entry.attempts >= OTP_MAX_ATTEMPTS) challenges.delete(key)
    fail('access_otp_invalid', 401)
  }
  entry.consumed = true
  return { expiresAt: entry.expiresAt }
}

export function createAccessService({ dataDir, keychain, sendSms, team, securityEvents, now = Date.now }) {
  if (!dataDir) throw new Error('access_data_dir_required')
  const directory = join(resolve(dataDir), 'access-protection')
  const accountPath = accessAccountPath(dataDir)
  const sessions = new Map()
  const challenges = new Map()
  let pendingTotp = null
  let tail = Promise.resolve()
  let failures = 0, blockedUntil = 0, closed = false
  // Rejections still reach the caller; only the serialization tail is recovered.
  const serial = work => { const result = tail.then(work); tail = result.catch(() => undefined); return result }
  const checkPaths = () => {
    if (existsSync(directory) && (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())) fail('access_account_path_invalid', 503)
    if (existsSync(accountPath) && (!lstatSync(accountPath).isFile() || lstatSync(accountPath).isSymbolicLink())) fail('access_account_path_invalid', 503)
  }
  const read = () => {
    if (closed) fail('access_service_closed', 503)
    checkPaths()
    if (!existsSync(accountPath)) return null
    let account
    try {
      if (lstatSync(accountPath).size > 65_536) fail('access_account_corrupt', 503)
      account = JSON.parse(readFileSync(accountPath, 'utf8'))
    } catch { fail('access_account_corrupt', 503) }
    if (account?.version !== 1 || account.enabled !== true || !/^[a-f0-9]{32}$/.test(account.id)
      || !/^[A-Za-z0-9._-]{3,32}$/.test(account.username) || !validHash(account.password)
      || !RECOVERY_POLICIES.includes(account.recoveryPolicy) || typeof account.totpEnabled !== 'boolean'
      || !Number.isInteger(account.lastTotpCounter) || account.lastTotpCounter < -1
      || !Array.isArray(account.questions) || ![0, 3].includes(account.questions.length)
      || account.questions.some(q => typeof q.question !== 'string' || !q.question.trim() || q.question.length > 200 || !validHash(q.answer))
      || !Array.isArray(account.recoveryHashes) || account.recoveryHashes.length > 8
      || account.recoveryHashes.some(h => !/^[a-f0-9]{64}$/.test(h))
      || (account.recoveryPolicy !== 'offline' && account.questions.length !== 3)
      || (account.recoveryPolicy.includes('totp') && !account.totpEnabled)
      || (account.smsMfaEnabled !== undefined && typeof account.smsMfaEnabled !== 'boolean')
      || (account.smsPhone !== undefined && (typeof account.smsPhone !== 'string' || account.smsPhone.length > 32))) fail('access_account_corrupt', 503)
    // A0456：SMS 第二步字段为可选增量；旧 account.json（version 1，无 sms 字段）缺省视为 false/''。
    return { smsMfaEnabled: false, smsPhone: '', ...account }
  }
  const save = account => {
    if (account.member) return team.save(account)
    checkPaths()
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const temporary = join(directory, 'account.' + randomBytes(8).toString('hex') + '.tmp')
    try {
      writeFileSync(temporary, JSON.stringify(account), { flag: 'wx', mode: 0o600 })
      renameSync(temporary, accountPath)
    } catch {
      if (existsSync(temporary)) unlinkSync(temporary)
      fail('access_storage_unavailable', 503)
    }
  }
  const secret = async (op, name, value) => {
    if (!keychain || typeof keychain[op] !== 'function') fail('access_keychain_unavailable', 503)
    try { return await keychain[op](name, value) } catch { fail('access_keychain_unavailable', 503) }
  }
  const cookieToken = request => {
    const entries = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(ACCESS_COOKIE + '='))
    if (entries.length !== 1) return null
    const value = entries[0].slice(ACCESS_COOKIE.length + 1)
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
  }
  const sessionAccount = request => {
    const primary = read()
    const token = cookieToken(request)
    const id = token && sessions.get(hash(token))?.accountId
    if (!primary || !id || id === primary.id) return primary
    return team?.account('id',id) ?? primary
  }
  const identity = account => ({principalId:account.id,localOwner:!account.member,teamRole:team?.role(account.id)})
  const isSessionExpired = entry => !entry || entry.expiresAt <= now() || ((entry.lastSeen ?? entry.createdAt ?? 0) + SESSION_IDLE_TTL <= now())
  const session = (request, account, { touch = false } = {}) => {
    const value = cookieToken(request)
    const id = value && hash(value)
    const found = id && sessions.get(id)
    if (!found || found.accountId !== account?.id || isSessionExpired(found)) {
      if (id) sessions.delete(id)
      return null
    }
    if (touch) found.lastSeen = now()
    return { ...found, id }
  }
  const authorize = (request, { stepUp = false, enrolledMfa = false, touch } = {}) => {
    const account = sessionAccount(request)
    if (!account) return { ok: true, enabled: false, authenticated: false, stepUp: false }
    const shouldTouch = touch !== undefined ? Boolean(touch) : (
      request.headers.get('x-juscite-background') !== '1'
      && request.headers.get('x-juscite-poll') !== '1'
    )
    const current = session(request, account, { touch: shouldTouch })
    if (!current) return { ok: false, status: 401, error: 'access_login_required' }
    // A1008：调用方要求 MFA 保证且账户已登记任一第二步因子而未升阶时拦截；未登记账户不受影响。
    if ((account.totpEnabled || account.smsMfaEnabled) && enrolledMfa && current.stepUpUntil <= now())
      return { ok: false, status: 403, error: 'access_step_up_required' }
    if (stepUp && current.stepUpUntil <= now()) return { ok: false, status: 403, error: 'access_step_up_required' }
    return { ok: true, enabled: true, authenticated: true, ...identity(account), username: account.username, stepUp: current.stepUpUntil > now(), sessionLastSeen: current.lastSeen, sessionExpiresAt: current.expiresAt }
  }
  const requireSession = (request, account, stepUp = false) => {
    const current = account && session(request, account)
    if (!current) fail('access_login_required', 401)
    if (stepUp && current.stepUpUntil <= now()) fail('access_step_up_required', 403)
    return current
  }
  const throttle = () => { if (blockedUntil > now()) fail('access_rate_limited', 429); if (blockedUntil) { failures = 0; blockedUntil = 0 } }
  const revokeOthers = current => { for (const [id,s] of sessions) if (s.accountId === current.accountId && id !== current.id) sessions.delete(id) }
  const cookie = (request, value, maxAge) => ACCESS_COOKIE + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + (new URL(request.url).protocol === 'https:' ? '; Secure' : '')
  const login = (request, account, elevated = false) => {
    // P10-W05 (A0498): sweep both absolute-expired and idle-expired sessions first;
    // reject capacity overflow with named 429 instead of silently evicting oldest session.
    for (const [id, value] of sessions) if (isSessionExpired(value)) sessions.delete(id)
    if (sessions.size >= SESSION_MAX) fail('access_session_capacity', 429)
    const value = token(), id = hash(value), ts = now()
    sessions.set(id, { accountId: account.id, principalId: account.id, createdAt: ts, lastSeen: ts, expiresAt: ts + SESSION_TTL, stepUpUntil: elevated ? ts + STEP_UP_TTL : 0 })
    return { setCookie: cookie(request, value, SESSION_TTL / 1000), expiresAt: ts + SESSION_TTL }
  }
  const credential = async (account, supplied, current, requireTotp = true) => {
    throttle()
    if (typeof supplied.currentPassword !== 'string' || Buffer.byteLength(supplied.currentPassword) > 1024 || !await matches(supplied.currentPassword, account.password)) fail('access_credentials_invalid', 401)
    if (requireTotp && account.totpEnabled && (!current || current.stepUpUntil <= now())) {
      const stored = await secret('get', secretName(account))
      if (!stored) fail('access_keychain_unavailable', 503)
      const counter = totpCounter(stored, supplied.totpCode, now(), account.lastTotpCounter)
      save({ ...account, lastTotpCounter: counter })
      account.lastTotpCounter = counter
    }
  }
  // A0456：短信发送经注入的 sendSms；未注入具名 503，发送失败同样具名并经 catch 计入 failures 节流。
  const smsCodeMessage = code => 'Juscite 验证码 ' + code
  const sendSmsOr = async (phone, text) => {
    if (typeof sendSms !== 'function') fail('access_sms_unavailable', 503)
    try { await sendSms(phone, text) } catch { fail('access_sms_send_failed', 503) }
  }
  const smsPhoneField = value => {
    if (typeof value !== 'string' || !/^\+?[0-9]([0-9\s-]{2,18})[0-9]$/.test(value.trim())) fail('access_sms_phone_invalid')
    return value.trim()
  }
  const publicState = (request, account) => {
    const current = account && session(request, account)
    return { initialized: !!account, enabled: !!account, authenticated: !!current, stepUp: !!current && current.stepUpUntil > now(),
      ...(current ? { ...identity(account), username: account.username, totpEnabled: account.totpEnabled,
        smsMfaEnabled: !!account.smsMfaEnabled, smsPhone: account.smsMfaEnabled ? account.smsPhone.slice(-4) : '',
        questions: account.questions.map(q => q.question), recoveryPolicy: account.recoveryPolicy,
        recoveryCodesRemaining: account.recoveryHashes.length, sessionExpiresAt: current.expiresAt,
        stepUpExpiresAt: current.stepUpUntil } : {}) }
  }
  const json = (body, status = 200, setCookie) => Response.json(body, { status,
    headers: { 'cache-control': 'no-store', ...(setCookie ? { 'set-cookie': setCookie } : {}) } })

  const handle = async request => {
    const path = new URL(request.url).pathname.replace(/^\/v1\/dsh\/plugin-api/, '')
    if (!path.startsWith(PREFIX) || !ACCESS_ROUTES.includes(path.slice(PREFIX.length))) return null
    const action = path.slice(PREFIX.length)
    let account
    const secure=(actor,commit,undo)=>securityEvents?
      securityEvents.change({eventType:'access.'+action,actor},commit,undo):commit()
    const persist=updated=>secure(updated.id,()=>save(updated),()=>{
      if(!updated.member){if(account)save(account);else unlinkSync(accountPath)}
    })
    const methods = ['status', 'authorize'].includes(action) ? ['GET', 'HEAD'] : ['POST']
    if (!methods.includes(request.method)) return new Response(null, { status: 405, headers: { allow: methods.join(', ') } })
    try {
      if ((request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin)
        || request.headers.get('sec-fetch-site') === 'cross-site') fail('access_origin_rejected', 403)
      account = ['login','sms-verify','recover','recovery-challenge','setup','revoke-sessions'].includes(action) ? read() : sessionAccount(request)
      if (account?.member && !['status','authorize','logout','password','step-up','totp-start','totp-confirm','totp-disable'].includes(action)) fail('team_forbidden',403)
      if (action==='disable' && team?.config()) fail('team_enabled',409)
      if (action === 'status') return request.method === 'HEAD' ? new Response(null, { headers: { 'cache-control': 'no-store' } }) : json({ ok: true, ...publicState(request, account) })
      if (action === 'authorize') {
        const result = authorize(request, { stepUp: request.headers.get('x-juscite-step-up') === '1',
          enrolledMfa: request.headers.get('x-juscite-assurance') === 'mfa' })
        return json(result, result.ok ? 200 : result.status)
      }
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) fail('access_json_required')
      const text = await request.text()
      if (Buffer.byteLength(text) > 65_536) fail('access_body_too_large', 413)
      let body
      try { body = JSON.parse(text) } catch { fail('access_json_invalid') }
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail('access_json_invalid')
      if (action === 'setup') {
        if (account) fail('access_already_initialized', 409)
        const username = usernameField(body.username)
        const password = await makeHash(passwordFields(body))
        const id = randomBytes(16).toString('hex')
        const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g).join('-'))
        const created = { version: 1, id, enabled: true, username, password, questions: [],
          totpEnabled: false, lastTotpCounter: -1, recoveryPolicy: 'offline',
          recoveryHashes: recoveryCodes.map(code => hash(id + ':' + recoveryCode(code))) }
        persist(created)
        const logged = login(request, created)
        return json({ ok: true, ...publicState(new Request(request.url, { headers: { cookie: logged.setCookie.split(';')[0] } }), created), recoveryCodes }, 200, logged.setCookie)
      }
      if (action === 'revoke-sessions') {
        if (body.confirmFullClear !== true || body.fullClearCompleted !== true) fail('access_revoke_guard_failed', 403)
        sessions.clear(); challenges.clear()
        return json({ ok: true, revokedAll: true, accessEnabled: Boolean(account) }, 200, cookie(request, '', 0))
      }
      if (!account) fail('access_not_initialized', 409)
      if (action === 'login') {
        throttle()
        if (typeof body.username !== 'string') fail('access_credentials_invalid', 401)
        if (body.username.toLowerCase() !== account.username.toLowerCase()) {
          account = team?.account('username',body.username)
          if (!account) fail('access_credentials_invalid',401)
        }
        await credential(account, { currentPassword: body.password, totpCode: body.totpCode }, null)
        if (account.member && !team.role(account.id)) fail('access_credentials_invalid',401)
        failures = 0
        // A0456：绑定短信验证后登录改两段——口令通过先发短信挑战，sms-verify 通过才建会话。
        if (account.smsMfaEnabled) {
          const challengeId = token()
          const key = hash(account.id + ':login:' + challengeId)
          const issued = issueOtpChallenge(challenges, key, now())
          try { await sendSmsOr(account.smsPhone, smsCodeMessage(issued.code)) }
          catch (error) { challenges.delete(key); throw error }
          return json({ ok: true, smsRequired: true, challengeId, expiresAt: issued.expiresAt })
        }
        securityEvents?.recordSecurityEvent({eventType:'access.'+action,actor:account.id})
        const logged = login(request, account)
        return json({ ok: true, authenticated: true, username: account.username, sessionExpiresAt: logged.expiresAt }, 200, logged.setCookie)
      }
      if (action === 'sms-verify') {
        // 登录第二段：无会话，凭 challengeId+短信码换会话；key 绑定账户 id 防跨账户使用。
        throttle()
        if (typeof body.challengeId !== 'string' || body.challengeId.length > 128) fail('access_otp_invalid', 401)
        verifyOtpChallenge(challenges, hash(account.id + ':login:' + body.challengeId), body.smsCode, now())
        failures = 0
        securityEvents?.recordSecurityEvent({eventType:'access.'+action,actor:account.id})
        const logged = login(request, account)
        return json({ ok: true, authenticated: true, username: account.username, sessionExpiresAt: logged.expiresAt }, 200, logged.setCookie)
      }
      if (action === 'recovery-challenge') {
        throttle()
        if (account.recoveryPolicy === 'offline') fail('access_recovery_offline', 403)
        if (typeof body.username !== 'string' || body.username.toLowerCase() !== account.username.toLowerCase()) fail('access_credentials_invalid', 401)
        for (const [id, entry] of challenges) if (entry.expiresAt <= now()) challenges.delete(id)
        while (challenges.size >= 16) challenges.delete(challenges.keys().next().value)
        const challengeId = token(), expiresAt = now() + 5 * 60_000
        challenges.set(hash(challengeId), { accountId: account.id, expiresAt })
        return json({ ok: true, challengeId, expiresAt, questions: account.questions.map(q => q.question),
          policy: account.recoveryPolicy, requiresTotp: account.recoveryPolicy.includes('totp'), requiresRecoveryCode: account.recoveryPolicy.includes('recovery-code') })
      }
      if (action === 'recover') {
        throttle()
        if (account.recoveryPolicy === 'offline') fail('access_recovery_offline', 403)
        const challenge = typeof body.challengeId === 'string' && challenges.get(hash(body.challengeId))
        if (!challenge || challenge.accountId !== account.id || challenge.expiresAt <= now()) fail('access_recovery_challenge_invalid', 401)
        if (!Array.isArray(body.answers) || body.answers.length !== 3 || body.answers.some(v => typeof v !== 'string' || v.length > 1024)) fail('access_credentials_invalid', 401)
        const verified = await Promise.all(account.questions.map((q, i) => matches(answer(body.answers[i]), q.answer)))
        if (!verified.every(Boolean)) fail('access_credentials_invalid', 401)
        let hashes = account.recoveryHashes, counter = account.lastTotpCounter
        if (account.recoveryPolicy.includes('recovery-code')) {
          const candidate = hash(account.id + ':' + recoveryCode(body.recoveryCode))
          const index = hashes.findIndex(stored => equal(candidate, stored))
          if (index < 0) fail('access_credentials_invalid', 401)
          hashes = hashes.filter((_, i) => i !== index)
        }
        if (account.recoveryPolicy.includes('totp')) {
          const stored = await secret('get', secretName(account))
          if (!stored) fail('access_keychain_unavailable', 503)
          counter = totpCounter(stored, body.totpCode, now(), counter)
        }
        const updated = { ...account, password: await makeHash(passwordFields(body)), recoveryHashes: hashes, lastTotpCounter: counter }
        persist(updated)
        sessions.clear(); challenges.clear(); failures = 0
        const logged = login(request, updated, true)
        return json({ ok: true, authenticated: true, recoveryCodesRemaining: hashes.length, stepUpExpiresAt: now() + STEP_UP_TTL }, 200, logged.setCookie)
      }
      const current = requireSession(request, account)
      if (action === 'logout') {
        secure(account.id,()=>sessions.delete(current.id),()=>sessions.set(current.id,current))
        return json({ ok: true }, 200, cookie(request, '', 0))
      }
      if (action === 'step-up') {
        // Always reverify the password AND active TOTP, even if already elevated.
        await credential(account, body, null)
        const before=current.stepUpUntil
        secure(account.id,()=>{sessions.get(current.id).stepUpUntil=now()+STEP_UP_TTL},()=>{sessions.get(current.id).stepUpUntil=before})
        failures = 0
        return json({ ok: true, stepUpExpiresAt: now() + STEP_UP_TTL })
      }
      if (action === 'sms-setup') {
        // A0456 绑定流程：升阶会话+口令复核 → 向新号码发挑战 → 发送成功才暂存号码；
        // confirm 通过且号码一致才绑定。发送失败不留挑战、不暂存、不绑定。
        const elevated = requireSession(request, account, true)
        await credential(account, body, current, false)
        const phone = smsPhoneField(body.phone)
        const pendingKey = 'workspace.access.sms.pending.' + elevated.id
        const key = hash(account.id + ':sms-setup')
        const issued = issueOtpChallenge(challenges, key, now())
        try { await sendSmsOr(phone, smsCodeMessage(issued.code)) }
        catch (error) { challenges.delete(key); throw error }
        await secret('set', pendingKey, phone)
        return json({ ok: true, expiresAt: issued.expiresAt })
      }
      if (action === 'sms-setup-confirm') {
        const elevated = requireSession(request, account, true)
        const pendingPhone = await secret('get', 'workspace.access.sms.pending.' + elevated.id)
        if (typeof body.phone !== 'string' || body.phone.trim() !== String(pendingPhone ?? '')) fail('access_sms_phone_mismatch')
        verifyOtpChallenge(challenges, hash(account.id + ':sms-setup'), body.smsCode, now())
        persist({ ...account, smsMfaEnabled: true, smsPhone: String(pendingPhone) })
        await secret('delete', 'workspace.access.sms.pending.' + elevated.id)
        return json({ ok: true, smsMfaEnabled: true })
      }
      if (action === 'sms-disable') {
        const elevated = requireSession(request, account, true)
        persist({ ...account, smsMfaEnabled: false, smsPhone: '' })
        challenges.delete(hash(account.id + ':sms-setup'))
        await secret('delete', 'workspace.access.sms.pending.' + elevated.id)
        return json({ ok: true, smsMfaEnabled: false })
      }
      if (action === 'username') {
        const username = usernameField(body.username)
        if (team?.account('username',username)) fail('team_username_in_use',409)
        await credential(account, body, current, false)
        persist({ ...account, username })
        return json({ ok: true, username })
      }
      if (action === 'password') {
        const next = passwordFields(body)
        await credential(account, body, current)
        persist({ ...account, password: await makeHash(next) })
        revokeOthers(current)
        return json({ ok: true })
      }
      if (action === 'questions') {
        if (!Array.isArray(body.questions) || body.questions.length !== 3
          || body.questions.some(q => typeof q?.question !== 'string' || !q.question.trim() || q.question.length > 200
            || typeof q.answer !== 'string' || !answer(q.answer) || q.answer.length > 1024)
          || new Set(body.questions.map(q => q.question.trim().toLowerCase())).size !== 3) fail('access_questions_invalid')
        await credential(account, body, current)
        const questions = await Promise.all(body.questions.map(async q => ({ question: q.question.trim(), answer: await makeHash(answer(q.answer)) })))
        persist({ ...account, questions })
        return json({ ok: true, questions: questions.map(q => q.question) })
      }
      requireSession(request, account, true)
      if (action === 'recovery-policy') {
        if (!RECOVERY_POLICIES.includes(body.policy)) fail('access_recovery_policy_invalid')
        if (body.policy !== 'offline' && account.questions.length !== 3) fail('access_questions_required', 409)
        if (body.policy.includes('totp') && !account.totpEnabled) fail('access_totp_not_enabled', 409)
        persist({ ...account, recoveryPolicy: body.policy })
        revokeOthers(current); challenges.clear()
        return json({ ok: true, recoveryPolicy: body.policy })
      }
      if (action === 'totp-start') {
        if (account.totpEnabled) fail('access_totp_already_enabled', 409)
        const value = encodeBase32(randomBytes(20))
        await secret('set', secretName(account) + '.pending', value)
        pendingTotp = { sessionId: current.id, expiresAt: now() + 10 * 60_000, key: secretName(account) + '.pending' }
        return json({ ok: true, secret: value, expiresAt: pendingTotp.expiresAt,
          otpauthUrl: 'otpauth://totp/' + encodeURIComponent('Juscite:' + account.username)
            + '?secret=' + value + '&issuer=Juscite&algorithm=SHA1&digits=6&period=30' })
      }
      if (action === 'totp-confirm') {
        if (account.totpEnabled) fail('access_totp_already_enabled', 409)
        if (!pendingTotp || pendingTotp.sessionId !== current.id || pendingTotp.expiresAt <= now()) fail('access_totp_setup_expired', 409)
        const value = await secret('get', secretName(account) + '.pending')
        if (!value) fail('access_keychain_unavailable', 503)
        const counter = totpCounter(value, body.totpCode, now())
        await secret('set', secretName(account), value)
        try {
          await secret('delete', secretName(account) + '.pending')
          persist({ ...account, totpEnabled: true, lastTotpCounter: counter })
        } catch (error) {
          try { await secret('delete', secretName(account)); await secret('set', secretName(account) + '.pending', value) }
          catch { fail('access_rollback_failed', 503) }
          throw error
        }
        pendingTotp = null; revokeOthers(current)
        return json({ ok: true, totpEnabled: true })
      }
      if (action === 'totp-disable' || action === 'disable') {
        if (action === 'totp-disable' && account.recoveryPolicy.includes('totp')) fail('access_recovery_policy_requires_totp', 409)
        if (pendingTotp) { await secret('delete', pendingTotp.key); pendingTotp = null }
        let stored
        if (account.totpEnabled) {
          stored = await secret('get', secretName(account))
          if (!stored) fail('access_keychain_unavailable', 503)
        }
        try {
          if (stored) await secret('delete', secretName(account))
          if (action === 'disable') secure(account.id,()=>unlinkSync(accountPath),()=>save(account))
          else persist({ ...account, totpEnabled: false, lastTotpCounter: -1 })
        } catch (error) {
          if (stored) { try { await secret('set', secretName(account), stored) } catch { fail('access_rollback_failed', 503) } }
          throw error
        }
        if (action === 'disable') { sessions.clear(); challenges.clear(); return json({ ok: true, enabled: false }, 200, cookie(request, '', 0)) }
        revokeOthers(current)
        return json({ ok: true, totpEnabled: false })
      }
      fail('access_route_unavailable', 404)
    } catch (error) {
      const status = error instanceof AccessError ? error.status : 503
      if ((status === 401 && ['access_credentials_invalid', 'access_totp_required', 'access_recovery_challenge_invalid', 'access_otp_invalid', 'access_otp_expired'].includes(error.message))
        || error.message === 'access_sms_send_failed') { failures++; if (failures >= 5) blockedUntil = now() + 30_000 }
      if(securityEvents&&status===401&&['login','sms-verify','recover','step-up'].includes(action)){
        try{securityEvents.recordSecurityEvent({eventType:'access.'+action,actor:action==='login'?null:account?.id,outcome:'denied',reason:error.message})}
        catch(failure){return json({ok:false,error:failure.code},503)}
      }
      return json({ ok: false, error: error instanceof AccessError ? error.message : error.code==='security_event_write_failed'?error.code:'access_operation_failed',
        ...(status === 429 ? { retryAfter: Math.ceil((blockedUntil - now()) / 1000) } : {}) }, status)
    }
  }
  return {
    accountPath,
    isLocalOwner: id => !!id && read()?.id === id,
    prepareMember: body => serial(async () => {
      const username = usernameField(body.username)
      const owner = read()
      if (!owner || owner.username.toLowerCase()===username.toLowerCase()) fail('team_username_in_use',409)
      return {version:1,id:randomBytes(16).toString('hex'),member:true,enabled:true,username,
        password:await makeHash(passwordFields(body)),questions:[],totpEnabled:false,lastTotpCounter:-1,
        recoveryPolicy:'offline',recoveryHashes:[],smsMfaEnabled:false,smsPhone:''}
    }),
    revokePrincipal: principalId => {
      for (const [id,s] of sessions) if (s.accountId===principalId) sessions.delete(id)
    },
    revokeAllSessions: () => {
      sessions.clear(); challenges.clear()
      return { ok: true, revokedAll: true }
    },
    authorizeRequest: (request, options) => serial(() => {
      try { return authorize(request, options) }
      catch (error) { return { ok: false, status: 503, error: error instanceof AccessError ? error.message : 'access_operation_failed' } }
    }),
    handle: request => serial(() => handle(request)),
    close: () => serial(async () => {
      sessions.clear(); challenges.clear(); closed = true
      if (pendingTotp) { await secret('delete', pendingTotp.key); pendingTotp = null }
    }),
  }
}

/** Root host retains the SAME service instance for its direct authorize hook. */
export function mountAccessRoutes(ctx, options) {
  const service = options?.authorizeRequest ? options : createAccessService(options)
  for (const action of ACCESS_ROUTES) ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + action, methods: ['status', 'authorize'].includes(action) ? ['GET', 'HEAD'] : ['POST'],
    requestBody: 'buffered', fetch: async request => {
      // The root guard passes its ORIGINAL business Request here. Do not parse
      // that URL as an access route or consume the business request body.
      if (action === 'authorize') {
        const result = await service.authorizeRequest(request, {
          stepUp: request.headers.get('x-juscite-step-up') === '1',
          enrolledMfa: request.headers.get('x-juscite-assurance') === 'mfa' })
        return Response.json(result, { status: result.ok ? 200 : result.status, headers: { 'cache-control': 'no-store' } })
      }
      return service.handle(request)
    },
  }))
  ctx.effect(() => () => service.close())
  return service
}
