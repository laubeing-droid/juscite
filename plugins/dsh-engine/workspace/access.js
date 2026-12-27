/** #136: workspace-owned local access protection. No business data or secrets in this file's store. */
import { createHmac, pbkdf2, randomBytes, randomInt } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { sha256Hex } from './lib/shared.js'
import { timingSafeStrEqual } from './infra/common.js'
import { noStoreJson, opaqueToken } from './infra/auth/utils.js'
import { handleAccessRequest } from './infra/auth/access-actions.js'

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

export const accessAccountPath = (dataDir) => join(resolve(dataDir), 'access-protection', 'account.json')
class AccessError extends Error {
  constructor(code, status = 400) { super(code); this.status = status }
}
const fail = (code, status) => { throw new AccessError(code, status) }
const validHash = (v) => v?.algorithm === 'pbkdf2-sha256' && Number.isInteger(v.iterations)
  && v.iterations >= ITERATIONS && v.iterations <= 2_000_000
  && /^[a-f0-9]{32}$/.test(v.salt) && /^[a-f0-9]{64}$/.test(v.digest)

async function makeHash(value) {
  const salt = randomBytes(16).toString('hex')
  return { algorithm: 'pbkdf2-sha256', iterations: ITERATIONS, salt,
    digest: (await derive(value, Buffer.from(salt, 'hex'), ITERATIONS, 32, 'sha256')).toString('hex') }
}
async function matches(value, record) {
  const actual = await derive(value, Buffer.from(record.salt, 'hex'), record.iterations, 32, 'sha256')
  return timingSafeStrEqual(actual, Buffer.from(record.digest, 'hex'))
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
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)))
}
function encodeBase32(bytes) {
  const bits = [...bytes].map((b) => b.toString(2).padStart(8, '0')).join('')
  return (bits.match(/.{1,5}/g) ?? []).map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(c.padEnd(5, '0'), 2)]).join('')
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
    if (counter >= 0 && counter > previous && timingSafeStrEqual(totpCode(secret, counter * 30_000), code)) return counter
  }
  fail('access_credentials_invalid', 401)
}

/** A0456（SMS 第二步）与 P14-W06（sso/资源 OTP）共用的六位码挑战原语。 */
export function issueOtpChallenge(challenges, key, now) {
  for (const [id, entry] of challenges) if (entry.expiresAt <= now) challenges.delete(id)
  while (challenges.size >= 16) challenges.delete(challenges.keys().next().value)
  const previous = challenges.get(key)
  if (previous && previous.lastSentAt + OTP_RESEND > now) fail('access_otp_resend_too_early', 429)
  const code = String(randomInt(100000, 1000000))
  const expiresAt = now + OTP_TTL
  challenges.set(key, { digest: sha256Hex(code + key), expiresAt, attempts: 0, lastSentAt: now, consumed: false })
  return { code, expiresAt }
}
export function verifyOtpChallenge(challenges, key, code, now) {
  const entry = challenges.get(key)
  if (!entry || entry.consumed) fail('access_otp_invalid', 401)
  if (entry.expiresAt <= now) { challenges.delete(key); fail('access_otp_expired', 401) }
  if (typeof code !== 'string' || !/^\d{6}$/.test(code) || !timingSafeStrEqual(Buffer.from(sha256Hex(code + key)), Buffer.from(entry.digest))) {
    entry.attempts++
    if (entry.attempts >= OTP_MAX_ATTEMPTS) challenges.delete(key)
    fail('access_otp_invalid', 401)
  }
  entry.consumed = true
  return { expiresAt: entry.expiresAt }
}

function checkAccountPaths(s) {
  if (existsSync(s.directory) && (!lstatSync(s.directory).isDirectory() || lstatSync(s.directory).isSymbolicLink())) fail('access_account_path_invalid', 503)
  if (existsSync(s.accountPath) && (!lstatSync(s.accountPath).isFile() || lstatSync(s.accountPath).isSymbolicLink())) fail('access_account_path_invalid', 503)
}

function readAccount(s) {
  if (s.closed) fail('access_service_closed', 503)
  checkAccountPaths(s)
  if (!existsSync(s.accountPath)) return null
  let a
  try {
    if (lstatSync(s.accountPath).size > 65_536) fail('access_account_corrupt', 503)
    a = JSON.parse(readFileSync(s.accountPath, 'utf8'))
  } catch { fail('access_account_corrupt', 503) }
  if (a?.version !== 1 || a.enabled !== true || !/^[a-f0-9]{32}$/.test(a.id)
    || !/^[A-Za-z0-9._-]{3,32}$/.test(a.username) || !validHash(a.password)
    || !RECOVERY_POLICIES.includes(a.recoveryPolicy) || typeof a.totpEnabled !== 'boolean'
    || !Number.isInteger(a.lastTotpCounter) || a.lastTotpCounter < -1
    || !Array.isArray(a.questions) || ![0, 3].includes(a.questions.length)
    || a.questions.some((q) => typeof q.question !== 'string' || !q.question.trim() || q.question.length > 200 || !validHash(q.answer))
    || !Array.isArray(a.recoveryHashes) || a.recoveryHashes.length > 8
    || a.recoveryHashes.some((h) => !/^[a-f0-9]{64}$/.test(h))
    || (a.recoveryPolicy !== 'offline' && a.questions.length !== 3)
    || (a.recoveryPolicy.includes('totp') && !a.totpEnabled)
    || (a.smsMfaEnabled !== undefined && typeof a.smsMfaEnabled !== 'boolean')
    || (a.smsPhone !== undefined && (typeof a.smsPhone !== 'string' || a.smsPhone.length > 32))) fail('access_account_corrupt', 503)
  return { smsMfaEnabled: false, smsPhone: '', ...a }
}

function saveAccount(s, account) {
  if (account.member) return s.team.save(account)
  checkAccountPaths(s)
  mkdirSync(s.directory, { recursive: true, mode: 0o700 })
  const temporary = join(s.directory, 'account.' + randomBytes(8).toString('hex') + '.tmp')
  try {
    writeFileSync(temporary, JSON.stringify(account), { flag: 'wx', mode: 0o600 })
    renameSync(temporary, s.accountPath)
  } catch {
    if (existsSync(temporary)) unlinkSync(temporary)
    fail('access_storage_unavailable', 503)
  }
}

function cookieToken(request) {
  const entries = (request.headers.get('cookie') ?? '').split(';').map((p) => p.trim()).filter((p) => p.startsWith(ACCESS_COOKIE + '='))
  if (entries.length !== 1) return null
  const value = entries[0].slice(ACCESS_COOKIE.length + 1)
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
}

function attachAccessSessionMethods(s) {
  s.sessionAccount = (req) => {
    const primary = s.read(), tok = cookieToken(req), id = tok && s.sessions.get(sha256Hex(tok))?.accountId
    return (!primary || !id || id === primary.id) ? primary : (s.team?.account('id', id) ?? primary)
  }
  s.session = (req, account, { touch = false } = {}) => {
    const tok = cookieToken(req), id = tok && sha256Hex(tok), found = id && s.sessions.get(id)
    if (!found || found.accountId !== account?.id || s.isExpired(found)) { if (id) s.sessions.delete(id); return null }
    if (touch) found.lastSeen = s.now()
    return { ...found, id }
  }
  s.requireSession = (req, account, stepUp = false) => {
    const cur = account && s.session(req, account)
    if (!cur) fail('access_login_required', 401)
    if (stepUp && cur.stepUpUntil <= s.now()) fail('access_step_up_required', 403)
    return cur
  }
  s.login = (req, account, elevated = false) => {
    for (const [id, val] of s.sessions) if (s.isExpired(val)) s.sessions.delete(id)
    if (s.sessions.size >= SESSION_MAX) fail('access_session_capacity', 429)
    const val = opaqueToken(), ts = s.now()
    s.sessions.set(sha256Hex(val), { accountId: account.id, principalId: account.id, createdAt: ts, lastSeen: ts, expiresAt: ts + SESSION_TTL, stepUpUntil: elevated ? ts + STEP_UP_TTL : 0 })
    return { setCookie: s.cookie(req, val, SESSION_TTL / 1000), expiresAt: ts + SESSION_TTL }
  }
  s.credential = async (account, supplied, current, requireTotp = true) => {
    s.throttle()
    if (typeof supplied.currentPassword !== 'string' || Buffer.byteLength(supplied.currentPassword) > 1024 || !await matches(supplied.currentPassword, account.password)) fail('access_credentials_invalid', 401)
    if (requireTotp && account.totpEnabled && (!current || current.stepUpUntil <= s.now())) {
      const stored = await s.secret('get', 'workspace.access.totp.' + account.id)
      if (!stored) fail('access_keychain_unavailable', 503)
      const counter = totpCounter(stored, supplied.totpCode, s.now(), account.lastTotpCounter)
      s.save({ ...account, lastTotpCounter: counter })
      account.lastTotpCounter = counter
    }
  }
  s.authorize = (req, { stepUp = false, enrolledMfa = false, touch } = {}) => {
    const account = s.sessionAccount(req)
    if (!account) return { ok: true, enabled: false, authenticated: false, stepUp: false }
    const shouldTouch = touch !== undefined ? Boolean(touch) : (req.headers.get('x-juscite-background') !== '1' && req.headers.get('x-juscite-poll') !== '1')
    const cur = s.session(req, account, { touch: shouldTouch })
    if (!cur) return { ok: false, status: 401, error: 'access_login_required' }
    if (((account.totpEnabled || account.smsMfaEnabled) && enrolledMfa || stepUp) && cur.stepUpUntil <= s.now()) return { ok: false, status: 403, error: 'access_step_up_required' }
    return { ok: true, enabled: true, authenticated: true, ...s.identity(account), username: account.username, stepUp: cur.stepUpUntil > s.now(), sessionLastSeen: cur.lastSeen, sessionExpiresAt: cur.expiresAt }
  }
  s.publicState = (req, account) => {
    const cur = account && s.session(req, account)
    return { initialized: !!account, enabled: !!account, authenticated: !!cur, stepUp: !!cur && cur.stepUpUntil > s.now(),
      ...(cur ? { ...s.identity(account), username: account.username, totpEnabled: account.totpEnabled,
        smsMfaEnabled: !!account.smsMfaEnabled, smsPhone: account.smsMfaEnabled ? account.smsPhone.slice(-4) : '',
        questions: account.questions.map((q) => q.question), recoveryPolicy: account.recoveryPolicy,
        recoveryCodesRemaining: account.recoveryHashes.length, sessionExpiresAt: cur.expiresAt, stepUpExpiresAt: cur.stepUpUntil } : {}) }
  }
  return s
}

function buildAccessState({ dataDir, keychain, sendSms, team, securityEvents, now = Date.now }) {
  const s = {
    directory: join(resolve(dataDir), 'access-protection'),
    accountPath: accessAccountPath(dataDir),
    keychain, sendSms, team, securityEvents, now,
    sessions: new Map(), challenges: new Map(), pendingTotp: null,
    tail: Promise.resolve(), failures: 0, blockedUntil: 0, closed: false,
    PREFIX, ACCESS_ROUTES, RECOVERY_POLICIES, STEP_UP_TTL, AccessError,
    fail, equal: timingSafeStrEqual, makeHash, matches, passwordFields, usernameField,
    encodeBase32, totpCounter, issueOtpChallenge, verifyOtpChallenge,
    read: () => readAccount(s),
    save: (account) => saveAccount(s, account),
    secret: async (op, name, value) => {
      if (!s.keychain || typeof s.keychain[op] !== 'function') fail('access_keychain_unavailable', 503)
      try { return await s.keychain[op](name, value) } catch { fail('access_keychain_unavailable', 503) }
    },
    identity: (a) => ({ principalId: a.id, localOwner: !a.member, teamRole: s.team?.role(a.id) }),
    isExpired: (e) => !e || e.expiresAt <= s.now() || ((e.lastSeen ?? e.createdAt ?? 0) + SESSION_IDLE_TTL <= s.now()),
    cookie: (req, val, maxAge) => `${ACCESS_COOKIE}=${val}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`,
    json: (body, status = 200, setCookie) => noStoreJson(body, status, setCookie ? { 'set-cookie': setCookie } : undefined),
    throttle: () => { if (s.blockedUntil > s.now()) fail('access_rate_limited', 429); if (s.blockedUntil) { s.failures = 0; s.blockedUntil = 0 } },
    revokeOthers: (cur) => { for (const [id, x] of s.sessions) if (x.accountId === cur.accountId && id !== cur.id) s.sessions.delete(id) },
  }
  return attachAccessSessionMethods(s)
}

export function createAccessService(opts) {
  if (!opts?.dataDir) throw new Error('access_data_dir_required')
  const s = buildAccessState(opts)
  const serial = (work) => { const result = s.tail.then(work); s.tail = result.catch(() => undefined); return result }
  return {
    accountPath: s.accountPath,
    isLocalOwner: (id) => !!id && s.read()?.id === id,
    prepareMember: (body) => serial(async () => {
      const username = usernameField(body.username), owner = s.read()
      if (!owner || owner.username.toLowerCase() === username.toLowerCase()) fail('team_username_in_use', 409)
      return { version: 1, id: randomBytes(16).toString('hex'), member: true, enabled: true, username,
        password: await makeHash(passwordFields(body)), questions: [], totpEnabled: false, lastTotpCounter: -1,
        recoveryPolicy: 'offline', recoveryHashes: [], smsMfaEnabled: false, smsPhone: '' }
    }),
    revokePrincipal: (pid) => { for (const [id, x] of s.sessions) if (x.accountId === pid) s.sessions.delete(id) },
    revokeAllSessions: () => { s.sessions.clear(); s.challenges.clear(); return { ok: true, revokedAll: true } },
    authorizeRequest: (request, options) => serial(() => {
      try { return s.authorize(request, options) }
      catch (error) { return { ok: false, status: 503, error: error instanceof AccessError ? error.message : 'access_operation_failed' } }
    }),
    handle: (request) => serial(() => handleAccessRequest(s, request)),
    close: () => serial(async () => {
      s.sessions.clear(); s.challenges.clear(); s.closed = true
      if (s.pendingTotp) { await s.secret('delete', s.pendingTotp.key); s.pendingTotp = null }
    }),
  }
}

/** Root host retains the SAME service instance for its direct authorize hook. */
export function mountAccessRoutes(ctx, options) {
  const service = options?.authorizeRequest ? options : createAccessService(options)
  for (const action of ACCESS_ROUTES) ctx.effect(() => ctx.connection.fetch.register({
    path: PREFIX + action, methods: ['status', 'authorize'].includes(action) ? ['GET', 'HEAD'] : ['POST'],
    requestBody: 'buffered', fetch: async (request) => {
      if (action === 'authorize') {
        const result = await service.authorizeRequest(request, {
          stepUp: request.headers.get('x-juscite-step-up') === '1',
          enrolledMfa: request.headers.get('x-juscite-assurance') === 'mfa',
        })
        return noStoreJson(result, result.ok ? 200 : result.status)
      }
      return service.handle(request)
    },
  }))
  ctx.effect(() => () => service.close())
  return service
}
