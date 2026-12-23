#!/usr/bin/env node
/** All data/credentials below are synthetic. No production paths or OS secrets are used. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, symlinkSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createAccessService, accessAccountPath, totpCode, ACCESS_ROUTES } from '../plugins/dsh-engine/workspace/access.js'
import { collectBackupAssets } from '../plugins/dsh-engine/workspace/backup.js'

const root = mkdtempSync(join(tmpdir(), 'juscite-136-synthetic-'))
let passed = 0, failed = 0
const services = []
const check = (name, assertion) => { assertion(); passed++; console.log('PASS ' + name) }
const group = async (name, work) => { try { await work() } catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.name + ' at ' + error.stack?.split('\n').find(line => line.includes('probe-136-access.mjs:'))?.trim()) } }
const api = 'http://127.0.0.1:41136/api/juscite-workspace/access/'
const req = (action, body, cookie, headers = {}) => new Request(api + action, {
  method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const call = async (service, action, body, cookie, headers) => {
  const response = await service.handle(req(action, body, cookie, headers))
  return { status: response.status, value: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0], response }
}
const use = options => { const service = createAccessService(options); services.push(service); return service }
const ok = value => assert.ok(value)
const password0 = 'Synthetic-password-136!'
const password1 = 'Changed-synthetic-136!'
const password2 = 'Recovered-synthetic-136!'
const questions = [1, 2, 3].map(i => ({ question: 'Synthetic question ' + i + '?', answer: '  Synthetic Answer ' + i + '  ' }))

try {
  await group('RFC6238 SHA1 published vectors', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    const samples = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']]
    for (const [seconds, expected] of samples) check('RFC6238 time=' + seconds, () => ok(totpCode(secret, seconds * 1000, 8) === expected))
  })
  await group('account and recovery lifecycle', async () => {
    let clock = 1_800_000_000_000
    const vault = new Map()
    let brokenKeychain = false
    let failAfterDelete = false
    const keychain = {
      async get(key) { if (brokenKeychain) throw new Error('synthetic unavailable'); return vault.get(key) ?? null },
      async set(key, value) { if (brokenKeychain) throw new Error('synthetic unavailable'); vault.set(key, value) },
      async delete(key) { if (brokenKeychain) throw new Error('synthetic unavailable'); vault.delete(key); if (failAfterDelete) { failAfterDelete = false; throw new Error('synthetic lost acknowledgement') } },
    }
    const dataDir = join(root, 'active-data')
    const service = use({ dataDir, keychain, now: () => clock })
    const resource = cookie => new Request('http://127.0.0.1:41136/v1/cases', { headers: cookie ? { cookie } : {} })
    const status0 = await call(service, 'status')
    check('unconfigured status and normal API behavior', () => ok(status0.status === 200 && !status0.value.enabled && !status0.value.authenticated))
    const unprotected = await service.authorizeRequest(resource(), { stepUp: true })
    check('unconfigured authorization allows existing behavior', () => ok(unprotected.ok))
    const foreign = await call(service, 'setup', { username: 'test_136', password: password0, confirmPassword: password0 }, null, { origin: 'https://foreign.invalid' })
    check('foreign-origin setup is denied before any account write', () => ok(foreign.status === 403 && !existsSync(service.accountPath)))
    const badUsername = await call(service, 'setup', { username: '../bad', password: password0, confirmPassword: password0 })
    check('username syntax enforced', () => ok(badUsername.status === 400))
    const shortPassword = await call(service, 'setup', { username: 'test_136', password: 'short', confirmPassword: 'short' })
    const mismatch = await call(service, 'setup', { username: 'test_136', password: password0, confirmPassword: 'different' })
    check('password minimum and confirmation enforced', () => ok(shortPassword.status === 400 && mismatch.status === 400))
    const initial = await call(service, 'setup', { username: 'test_136', password: password0, confirmPassword: password0 })
    const a = initial.cookie
    check('setup creates and logs in; recovery codes returned once', () => ok(initial.status === 200 && initial.value.authenticated && initial.value.enabled && initial.value.recoveryCodes.length === 8 && a))
    check('12h HttpOnly SameSite cookie', () => ok(initial.response.headers.get('set-cookie').includes('Max-Age=43200') && initial.response.headers.get('set-cookie').includes('HttpOnly; SameSite=Strict')))
    const stored = JSON.parse(readFileSync(service.accountPath, 'utf8'))
    check('PBKDF2-SHA256 600000 with random salt; no plaintext password/codes', () => ok(stored.password.algorithm === 'pbkdf2-sha256' && stored.password.iterations >= 600000 && stored.password.salt.length === 32 && !readFileSync(service.accountPath, 'utf8').includes(password0) && initial.value.recoveryCodes.every(code => !readFileSync(service.accountPath, 'utf8').includes(code.replaceAll('-', '')))))
    const repeat = await call(service, 'setup', { username: 'other_136', password: password0, confirmPassword: password0 })
    check('setup cannot replace configured protection', () => ok(repeat.status === 409))
    const anonymous = await service.authorizeRequest(resource())
    check('anonymous direct API is 401', () => ok(anonymous.status === 401))
    const anonymousRoute = await call(service, 'authorize')
    check('same instance exact authorize endpoint rejects anonymous', () => ok(anonymousRoute.status === 401))
    const authA = await call(service, 'authorize', undefined, a)
    check('setup cookie works through owner authorize endpoint', () => ok(authA.status === 200 && authA.value.authenticated && !authA.value.stepUp))
    const needStep = await call(service, 'authorize', undefined, a, { 'x-juscite-step-up': '1' })
    check('step-up header only tightens access', () => ok(needStep.status === 403 && needStep.value.error === 'access_step_up_required'))
    const wrong = await call(service, 'login', { username: 'test_136', password: 'wrong-synthetic' })
    check('wrong password rejected', () => ok(wrong.status === 401))
    const second = await call(service, 'login', { username: 'TEST_136', password: password0 })
    const b = second.cookie
    check('valid case-insensitive username login gets another session', () => ok(second.status === 200 && b && b !== a))
    const beforeStep = await call(service, 'recovery-policy', { policy: 'questions' }, a)
    check('sensitive policy change requires step-up', () => ok(beforeStep.status === 403))
    const elevated = await call(service, 'step-up', { currentPassword: password0 }, a)
    check('step-up verifies password and grants exactly 15min', () => ok(elevated.status === 200 && elevated.value.stepUpExpiresAt === clock + 900000))
    const noQuestions = await call(service, 'recovery-policy', { policy: 'questions' }, a)
    check('online recovery requires all three questions', () => ok(noQuestions.status === 409))
    const savedQuestions = await call(service, 'questions', { currentPassword: password0, questions }, a)
    const afterQuestions = readFileSync(service.accountPath, 'utf8')
    const qHash = JSON.parse(afterQuestions).questions
    check('three answers hashed independently and never returned', () => ok(savedQuestions.status === 200 && savedQuestions.value.questions.length === 3 && !JSON.stringify(savedQuestions.value).includes('Synthetic Answer') && !afterQuestions.includes('synthetic answer') && qHash.every(q => q.answer.iterations === 600000) && new Set(qHash.map(q => q.answer.salt)).size === 3))
    const policy = await call(service, 'recovery-policy', { policy: 'questions-recovery-code' }, a)
    check('policy save succeeds and invalidates other sessions', () => ok(policy.status === 200))
    ok((await service.authorizeRequest(resource(b))).status === 401)
    const b2 = (await call(service, 'login', { username: 'test_136', password: password0 })).cookie
    const changed = await call(service, 'password', { currentPassword: password0, password: password1, confirmPassword: password1 }, a)
    check('password update preserves caller and revokes other session', () => ok(changed.status === 200))
    ok((await service.authorizeRequest(resource(a))).ok && (await service.authorizeRequest(resource(b2))).status === 401)
    const oldPassword = await call(service, 'login', { username: 'test_136', password: password0 })
    const newPassword = await call(service, 'login', { username: 'test_136', password: password1 })
    check('old password rejected and new password accepted', () => ok(oldPassword.status === 401 && newPassword.status === 200))
    const renamed = await call(service, 'username', { username: 'renamed_136', currentPassword: password1 }, a)
    const oldName = await call(service, 'login', { username: 'test_136', password: password1 })
    check('username change requires current password and updates login identity', () => ok(renamed.status === 200 && oldName.status === 401))
    const challenge = await call(service, 'recovery-challenge', { username: 'renamed_136' })
    check('recovery challenge returns three questions, required factors and expiry only', () => ok(challenge.status === 200 && challenge.value.questions.length === 3 && challenge.value.requiresRecoveryCode && !challenge.value.requiresTotp && !JSON.stringify(challenge.value).includes('answer')))
    const recoverBody = { challengeId: challenge.value.challengeId, answers: [' SYNTHETIC ANSWER 1 ', 'synthetic answer 2', 'Synthetic Answer 3'], recoveryCode: initial.value.recoveryCodes[0], password: password2, confirmPassword: password2 }
    const recovered = await call(service, 'recover', recoverBody)
    let r = recovered.cookie
    check('normalized three answers + code recover and grant fresh step-up', () => ok(recovered.status === 200 && recovered.value.recoveryCodesRemaining === 7 && recovered.value.stepUpExpiresAt === clock + 900000 && r))
    const previousA = await service.authorizeRequest(resource(a)), previousNew = await service.authorizeRequest(resource(newPassword.cookie))
    check('successful recovery revokes every previous session', () => ok(previousA.status === 401 && previousNew.status === 401))
    const replayChallenge = await call(service, 'recovery-challenge', { username: 'renamed_136' })
    const replay = await call(service, 'recover', { ...recoverBody, challengeId: replayChallenge.value.challengeId })
    check('consumed recovery code cannot be reused', () => ok(replay.status === 401))
    const c1 = await call(service, 'recovery-challenge', { username: 'renamed_136' })
    const c2 = await call(service, 'recovery-challenge', { username: 'renamed_136' })
    const parallel = await Promise.all([c1, c2].map(c => call(service, 'recover', { ...recoverBody, challengeId: c.value.challengeId, recoveryCode: initial.value.recoveryCodes[1] })))
    const winner = parallel.find(v => v.status === 200)
    r = winner?.cookie
    check('concurrent recovery consumes a code once; other challenge invalidated', () => ok(parallel.filter(v => v.status === 200).length === 1 && parallel.filter(v => v.status === 401).length === 1 && winner.value.recoveryCodesRemaining === 6))
    const expiring = await call(service, 'recovery-challenge', { username: 'renamed_136' })
    clock += 300001
    const expired = await call(service, 'recover', { ...recoverBody, challengeId: expiring.value.challengeId, recoveryCode: initial.value.recoveryCodes[2] })
    check('recovery challenge expires after 5min', () => ok(expired.status === 401))
    const binding = await call(service, 'totp-start', {}, r)
    const totpSecret = binding.value.secret
    check('TOTP enrollment returns standard URI to authenticated elevated UI', () => ok(binding.status === 200 && /^[A-Z2-7]{32}$/.test(totpSecret) && binding.value.otpauthUrl.includes('algorithm=SHA1&digits=6&period=30')))
    check('TOTP secret held only in injected keychain, absent from account', () => ok([...vault.values()].includes(totpSecret) && !readFileSync(service.accountPath, 'utf8').includes(totpSecret)))
    const confirmation = await call(service, 'totp-confirm', { totpCode: totpCode(totpSecret, clock) }, r)
    check('standard six-digit code confirms TOTP and removes pending secret', () => ok(confirmation.status === 200 && JSON.parse(readFileSync(service.accountPath)).totpEnabled && vault.size === 1))
    const missingOtp = await call(service, 'login', { username: 'renamed_136', password: password2 })
    const sameOtp = await call(service, 'login', { username: 'renamed_136', password: password2, totpCode: totpCode(totpSecret, clock) })
    check('enabled TOTP requires code and rejects already accepted time counter', () => ok(missingOtp.status === 401 && sameOtp.status === 401))
    clock += 30000
    const loggedTotp = await call(service, 'login', { username: 'renamed_136', password: password2, totpCode: totpCode(totpSecret, clock) })
    check('next TOTP window logs in normally', () => ok(loggedTotp.status === 200))
    const strictPolicy = await call(service, 'recovery-policy', { policy: 'questions-totp-recovery-code' }, r)
    const cannotDisable = await call(service, 'totp-disable', {}, r)
    check('strict recovery policy requires configured TOTP and protects that factor', () => ok(strictPolicy.status === 200 && cannotDisable.status === 409))
    ok((await service.authorizeRequest(resource(loggedTotp.cookie))).status === 401)
    const strictChallenge = await call(service, 'recovery-challenge', { username: 'renamed_136' })
    const noRecoveryOtp = await call(service, 'recover', { ...recoverBody, challengeId: strictChallenge.value.challengeId, recoveryCode: initial.value.recoveryCodes[2] })
    check('strict recovery requires TOTP as well as questions and code', () => ok(noRecoveryOtp.status === 401))
    clock += 30000
    const strictRecovery = await call(service, 'recover', { ...recoverBody, challengeId: strictChallenge.value.challengeId, recoveryCode: initial.value.recoveryCodes[2], totpCode: totpCode(totpSecret, clock) })
    r = strictRecovery.cookie
    check('strict recovery succeeds with every configured proof', () => ok(strictRecovery.status === 200 && strictRecovery.value.recoveryCodesRemaining === 5))
    clock += 900001
    const sessionValid = await service.authorizeRequest(resource(r)), elevationExpired = await service.authorizeRequest(resource(r), { stepUp: true })
    check('step-up expires at 15min independently of 12h session', () => ok(sessionValid.ok && elevationExpired.status === 403))
    const freshStep = await call(service, 'step-up', { currentPassword: password2, totpCode: totpCode(totpSecret, clock) }, r)
    check('step-up revalidates password plus TOTP', () => ok(freshStep.status === 200))
    const loosen = await call(service, 'recovery-policy', { policy: 'questions-recovery-code' }, r)
    brokenKeychain = true
    const failedDisable = await call(service, 'totp-disable', {}, r)
    check('keychain outage refuses factor removal without changing account', () => ok(loosen.status === 200 && failedDisable.status === 503 && JSON.parse(readFileSync(service.accountPath)).totpEnabled))
    brokenKeychain = false
    failAfterDelete = true
    const uncertainDelete = await call(service, 'totp-disable', {}, r)
    check('lost keychain delete acknowledgement restores active secret before error', () => ok(uncertainDelete.status === 503 && JSON.parse(readFileSync(service.accountPath)).totpEnabled && [...vault.values()].includes(totpSecret)))
    const disabledTotp = await call(service, 'totp-disable', {}, r)
    const loginWithoutTotp = await call(service, 'login', { username: 'renamed_136', password: password2 })
    check('TOTP disable removes encrypted secret and immediately stops requiring OTP', () => ok(disabledTotp.status === 200 && vault.size === 0 && loginWithoutTotp.status === 200))
    const manifest = join(root, 'empty-manifest.json')
    writeFileSync(manifest, '{"version":1,"plugins":[]}')
    const scope = await collectBackupAssets({ dataDir, manifestPath: manifest })
    check('backup whitelist excludes account, hashes and all access material', () => ok(!JSON.stringify(scope).includes('access-protection')))
    clock += 12 * 60 * 60 * 1000 + 1
    const expiredSession = await service.authorizeRequest(resource(loginWithoutTotp.cookie))
    check('12h session expires without sliding renewal', () => ok(expiredSession.status === 401))
    const finalLogin = await call(service, 'login', { username: 'renamed_136', password: password2 })
    const logout = await call(service, 'logout', {}, finalLogin.cookie)
    check('logout clears cookie and revokes server session', () => ok(logout.status === 200 && logout.response.headers.get('set-cookie').includes('Max-Age=0')))
    ok((await service.authorizeRequest(resource(finalLogin.cookie))).status === 401)
    const final2 = await call(service, 'login', { username: 'renamed_136', password: password2 })
    await call(service, 'step-up', { currentPassword: password2 }, final2.cookie)
    const disabled = await call(service, 'disable', {}, final2.cookie)
    check('explicit stepped-up disable only removes protection file', () => ok(disabled.status === 200 && !existsSync(accessAccountPath(dataDir)) && existsSync(dataDir)))
    ok((await service.authorizeRequest(resource())).ok)
  })
  await group('failure boundaries', async () => {
    let clock = 1_800_000_000_000
    const service = use({ dataDir: join(root, 'no-keychain'), now: () => clock })
    const setup = await call(service, 'setup', { username: 'failure_136', password: password0, confirmPassword: password0 })
    await call(service, 'step-up', { currentPassword: password0 }, setup.cookie)
    const missing = await call(service, 'totp-start', {}, setup.cookie)
    check('missing keychain has no plaintext TOTP fallback', () => ok(missing.status === 503 && missing.value.error === 'access_keychain_unavailable' && !JSON.parse(readFileSync(service.accountPath)).totpEnabled))
    const noTotp = await call(service, 'recovery-policy', { policy: 'questions-totp' }, setup.cookie)
    check('cannot enable online recovery without questions/TOTP', () => ok(noTotp.status === 409))
    const nonJson = await service.handle(new Request(api + 'login', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' }))
    const malformed = await service.handle(new Request(api + 'login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' }))
    check('content-type and malformed JSON rejected', () => ok(nonJson.status === 400 && malformed.status === 400))
    const failures = []
    for (let i = 0; i < 6; i++) failures.push(await call(service, 'login', { username: 'failure_136', password: 'wrong-synthetic' }))
    check('credential guessing throttled after five failed attempts', () => ok(failures.slice(0, 5).every(r => r.status === 401) && failures[5].status === 429))
    clock += 30001
    const afterThrottle = await call(service, 'login', { username: 'failure_136', password: password0 })
    check('throttle expires and valid credential can recover access', () => ok(afterThrottle.status === 200))
    const restarted = use({ dataDir: join(root, 'no-keychain'), now: () => clock })
    const afterRestart = await call(restarted, 'authorize', undefined, setup.cookie)
    check('service restart does not resurrect an in-memory session', () => ok(afterRestart.status === 401))
    writeFileSync(service.accountPath, '{corrupt')
    const corrupt = await call(service, 'status')
    check('corrupt existing account fails closed rather than disabling protection', () => ok(corrupt.status === 503 && corrupt.value.error === 'access_account_corrupt'))
    ok((await service.authorizeRequest(req('authorize'))).status === 503)
    const pathRoot = join(root, 'symlink-root'), outside = join(root, 'synthetic-outside')
    mkdirSync(pathRoot); mkdirSync(outside)
    symlinkSync(outside, join(pathRoot, 'access-protection'), process.platform === 'win32' ? 'junction' : 'dir')
    const linked = use({ dataDir: pathRoot })
    const linkedAuthorization = await linked.authorizeRequest(req('authorize'))
    check('account-directory link cannot redirect protection writes', () => ok(linkedAuthorization.status === 503))
    const method = await service.handle(new Request(api + 'setup'))
    check('write endpoint rejects GET', () => ok(method.status === 405))
    await restarted.close()
    const afterClose = await restarted.authorizeRequest(req('authorize'))
    check('closed owner fails closed', () => ok(afterClose.status === 503))
  })
  await group('remaining recovery and enrollment policies', async () => {
    let clock = 1_800_000_000_000
    const vault = new Map()
    const keychain = { async get(k) { return vault.get(k) ?? null }, async set(k, v) { vault.set(k, v) }, async delete(k) { vault.delete(k) } }
    const service = use({ dataDir: join(root, 'policy-matrix'), keychain, now: () => clock })
    const setups = await Promise.all([1, 2].map(() => call(service, 'setup', { username: 'policies_136', password: password0, confirmPassword: password0 })))
    const created = setups.find(v => v.status === 200)
    let cookie = created?.cookie
    check('concurrent setup has exactly one account winner', () => ok(setups.filter(v => v.status === 200).length === 1 && setups.filter(v => v.status === 409).length === 1))
    const offline = await call(service, 'recovery-challenge', { username: 'policies_136' })
    check('default offline policy denies online recovery', () => ok(offline.status === 403 && offline.value.error === 'access_recovery_offline'))
    await call(service, 'questions', { questions, currentPassword: password0 }, cookie)
    await call(service, 'step-up', { currentPassword: password0 }, cookie)
    const missingTotp = await call(service, 'recovery-policy', { policy: 'questions-totp' }, cookie)
    check('TOTP recovery policy cannot be enabled with questions alone', () => ok(missingTotp.status === 409 && missingTotp.value.error === 'access_totp_not_enabled'))
    const plain = await call(service, 'recovery-policy', { policy: 'questions' }, cookie)
    const plainChallenge = await call(service, 'recovery-challenge', { username: 'policies_136' })
    const plainRecovery = await call(service, 'recover', { challengeId: plainChallenge.value.challengeId, answers: questions.map(q => q.answer), password: password0, confirmPassword: password0 })
    cookie = plainRecovery.cookie
    check('questions-only policy recovers with exactly three normalized answers', () => ok(plain.status === 200 && plainRecovery.status === 200 && plainRecovery.value.recoveryCodesRemaining === 8))
    const pending = await call(service, 'totp-start', {}, cookie)
    clock += 10 * 60_000 + 1
    const tooLate = await call(service, 'totp-confirm', { totpCode: totpCode(pending.value.secret, clock) }, cookie)
    check('unconfirmed TOTP enrollment expires after 10min', () => ok(tooLate.status === 409 && tooLate.value.error === 'access_totp_setup_expired'))
    const renewed = await call(service, 'totp-start', {}, cookie)
    const confirmed = await call(service, 'totp-confirm', { totpCode: totpCode(renewed.value.secret, clock - 30_000) }, cookie)
    check('TOTP accepts one previous time step for clock skew', () => ok(confirmed.status === 200))
    const totpPolicy = await call(service, 'recovery-policy', { policy: 'questions-totp' }, cookie)
    const challenge = await call(service, 'recovery-challenge', { username: 'policies_136' })
    const withTotp = await call(service, 'recover', { challengeId: challenge.value.challengeId, answers: questions.map(q => q.answer), totpCode: totpCode(renewed.value.secret, clock), password: password0, confirmPassword: password0 })
    cookie = withTotp.cookie
    check('questions+TOTP policy does not consume a recovery code', () => ok(totpPolicy.status === 200 && withTotp.status === 200 && withTotp.value.recoveryCodesRemaining === 8))
    const disabled = await call(service, 'recovery-policy', { policy: 'offline' }, cookie)
    const cannotOnline = await call(service, 'recovery-challenge', { username: 'policies_136' })
    check('return to offline immediately closes recovery challenges', () => ok(disabled.status === 200 && cannotOnline.status === 403))
    const status = await call(service, 'status', undefined, cookie)
    check('status never reveals hashes, answers, codes or TOTP secret', () => ok(status.value.stepUp && status.value.totpEnabled && !JSON.stringify(status.value).includes(renewed.value.secret) && !JSON.stringify(status.value).includes('digest') && !JSON.stringify(status.value).includes('Synthetic Answer')))
  })
  await group('real DshPluginHost same-instance owner route', async () => {
    const repo = fileURLToPath(new URL('..', import.meta.url))
    const dist = fileURLToPath(new URL('../runtime/dist/', import.meta.url))
    const { DshPluginHost } = await import(pathToFileURL(join(dist, 'host/dsh/host.js')).href)
    const { EventBus } = await import(pathToFileURL(join(dist, 'server/events.js')).href)
    const { ApprovalGate } = await import(pathToFileURL(join(dist, 'server/approval-gate.js')).href)
    const { UserInputGate } = await import(pathToFileURL(join(dist, 'server/user-input-gate.js')).href)
    const pkg = join(root, 'host-fixture'); mkdirSync(pkg)
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@juscite/access-owner-fixture', version: '1.0.0', type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(pkg, 'cordis.patch.yml'), '- insert:\n    - id: access-owner-fixture\n      name: "@juscite/access-owner-fixture"\n')
    writeFileSync(join(pkg, 'index.js'), 'export const name="access-owner-fixture"; export const inject=["connection"]; export async function apply(ctx,config){const {mountAccessRoutes}=await import(config.accessModule);mountAccessRoutes(ctx,{dataDir:config.dataDir});}')
    const store = {}, bus = new EventBus(store)
    const host = new DshPluginHost({ dataDir: join(root, 'host-data'), store, bus,
      gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
    try {
      const mounted = await host.mountPackage(pkg, { config: { dataDir: join(root, 'host-access-data'), accessModule: pathToFileURL(join(repo, 'plugins/dsh-engine/workspace/access.js')).href } })
      check('real host mounts access owner fixture', () => ok(mounted[0]?.status === 'started'))
      // P14-W01 + P10-W05：ACCESS_ROUTES 按 A0456 追加四条 SMS 第二步路由、按 A0474 追加 revoke-sessions（owner 路由闭集扩为 21；仍无 runtime 私加路由）。
      check('exact 21 owner routes registered without adding runtime routes', () => ok(host.connectionFetchRoutesList().length === 21 && ACCESS_ROUTES.length === 21))
      const route = action => host.connectionFetchResolve('/api/juscite-workspace/access/' + action)
      const initial = await route('setup').fetch(req('setup', { username: 'host_136', password: password0, confirmPassword: password0 }))
      const cookie = initial.headers.get('set-cookie')?.split(';')[0]
      const authorized = await route('authorize').fetch(req('authorize', undefined, cookie))
      const denied = await route('authorize').fetch(req('authorize'))
      const authorizedValue = await authorized.json()
      check('root can call owner authorize directly with the cookie from the SAME service', () => ok(initial.status === 200 && authorized.status === 200 && denied.status === 401 && authorizedValue.ok))
      const sensitive = await route('authorize').fetch(req('authorize', undefined, cookie, { 'x-juscite-step-up': '1' }))
      check('direct owner authorize requires step-up for sensitive root operations', () => ok(sensitive.status === 403))
      const originalBusiness = new Request('http://127.0.0.1:41136/v1/cases', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{"synthetic":true}' })
      const originalGuard = await route('authorize').fetch(originalBusiness)
      const untouchedBody = await originalBusiness.text()
      check('root direct guard accepts original business URL/method and leaves body unread', () => ok(originalGuard.status === 200 && untouchedBody === '{"synthetic":true}'))
    } finally {
      await (host.disposeAllAsync ? host.disposeAllAsync() : host.disposeAll())
      check('owner disposal removes all access routes', () => ok(host.connectionFetchRoutesList().length === 0))
    }
  })
} finally {
  const closure = await Promise.allSettled(services.map(service => service.close()))
  if (closure.some(result => result.status === 'rejected')) { failed++; console.error('FAIL owner cleanup') }
  if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-136-synthetic-')) throw new Error('probe_root_invalid')
  rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  console.log('CLEANUP: synthetic data and mock secrets removed')
}
console.log(`probe-136-access: ${passed} PASS; ${failed} FAILED groups; UI/OS-keychain/packaged HTTP acceptance NOT_RUN`)
process.exit(failed ? 1 : 0)
