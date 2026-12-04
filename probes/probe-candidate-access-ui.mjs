#!/usr/bin/env node
// @cat: 守卫
// #136 supplement: actual EXE/preload/R/P, synthetic account only. Independent of native41.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { withCandidatePage, waitForCandidateClients } from './candidate-product-rig.mjs';

const appDir = process.argv[2];
assert.ok(appDir && isAbsolute(appDir), 'usage: probe-candidate-access-ui.mjs <absolute-extracted-portable-appDir>');
const planned = ['initial-default-off', 'setup-username-rule', 'setup-password-rule', 'setup-password-confirmation', 'password-visibility', 'setup-logged-in', 'recovery-codes-once', 'password-hash-at-rest', 'five-normal-tabs', 'peer-cookie-session', 'username-form', 'renamed-login', 'password-current-required', 'password-form', 'password-revokes-peer', 'questions-hash-no-echo', 'policy-requires-stepup', 'policy-form-stepup', 'policy-revokes-peer', 'clear-history-cancel', 'clear-history-stepup', 'clear-history-stepup-reuse', 'totp-default-off', 'totp-local-binding', 'totp-login-required', 'totp-standard-login', 'totp-disable-verification', 'totp-disabled-login', 'recovery-normalized', 'recovery-code-once', 'recovery-code-replay-rejected', 'stale-form-write-denied', 'logged-out-account-disabled', 'no-page-exceptions', 'secret-free-records'];
const results = new Map(), sensitive = [];
let artifact, failure;
const check = (id, ok, facts) => { assert.ok(planned.includes(id) && !results.has(id), 'declared unique scenario'); results.set(id, { id, status: ok ? 'PASS' : 'FAIL', ...(facts ? { facts } : {}) }); console.log((ok ? 'PASS ' : 'FAIL ') + id); assert.ok(ok, id); };
// Same independent RFC6238 SHA1/base32 calculation used by probe-136-access-ui.
function otp(secret, time) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = [...secret].map(c => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map(value => parseInt(value, 2))), counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30000)));
  const digest = createHmac('sha1', key).update(counter).digest(), offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}
try {
  await withCandidatePage(appDir, async ({ page, root }) => {
    artifact = root; page.setDefaultTimeout(12000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const passwordA = 'SYNTHETIC-ACCESS-136-A', passwordB = 'SYNTHETIC-ACCESS-136-B', passwordC = 'SYNTHETIC-ACCESS-136-C', passwordD = 'SYNTHETIC-ACCESS-136-D';
    const username = 'synthetic.access.136', renamed = 'synthetic.renamed.136', accountPath = join(root, 'runtime/access-protection/account.json');
    sensitive.push(passwordA, passwordB, passwordC, passwordD, 'Synthetic Answer 1', 'Synthetic Answer 2', 'Synthetic Answer 3');
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const label = (name, scope = page) => scope.getByLabel(name, { exact: true });
    const request = (path, body) => page.evaluate(async ({ path, body }) => {
      const reply = await window.dsGui.runtimeRequest(path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body));
      return { ok: reply.ok, status: reply.status, value: JSON.parse(reply.body) };
    }, { path, body });
    const prefix = '/v1/dsh/plugin-api/api/juscite-workspace/access/', cases = '/v1/dsh/plugin-api/api/juscite-cases/workbench/cases';
    const state = async () => (await request(prefix + 'status')).value;
    const info = (await request('/v1/runtime/info')).value;
    assert.equal(resolve(info.dataDir).toLowerCase(), join(root, 'runtime').toLowerCase());
    // Real owner fixture precondition before account setup: keep calculator's
    // automatic quote refresh local-only. This is not a M21 normal-UI assertion.
    const localOnly = await request('/v1/juscite.airplane.gate/state', { enabled: true, reason: 'synthetic-access-acceptance' });
    assert.ok(localOnly.ok && localOnly.value.enabled === true);
    const origin = 'http://127.0.0.1:' + info.port;
    // Independent HTTP client, normal /login Set-Cookie only. Never extract the
    // native main-process cookie or use a bearer bypass. Do not print either cookie.
    const peer = async (path, body, cookie) => {
      const reply = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(body === undefined ? 15000 : 60000), headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: reply.status, value: await reply.json(), setCookie: reply.headers.get('set-cookie') || '' };
    };
    const peerLogin = async password => { const reply = await peer(prefix + 'login', { username: renamed, password }); assert.equal(reply.status, 200); return reply.setCookie.split(';')[0]; };
    const dismissSetup = async () => { const dialog = page.getByRole('dialog').filter({ has: page.locator('#initial-setup-title') }); if (await dialog.isVisible()) { await button('关闭', dialog).first().click(); await dialog.waitFor({ state: 'hidden' }); } };
    const profile = async () => { await dismissSetup(); const tabs = page.getByRole('tablist', { name: '设置分类', exact: true }); if (!await tabs.isVisible()) await button('设置', page.locator('[data-u6-activity-rail]')).click(); await tabs.getByRole('tab', { name: '我的资料', exact: true }).click(); await page.locator('[data-access-panel]').waitFor(); };
    const account = async tab => { await button('账户与安全').click(); const dialog = page.getByRole('dialog', { name: '账户与安全', exact: true }); await dialog.getByRole('tab', { name: tab, exact: true }).click(); return dialog; };
    const logout = async () => { await Promise.all([page.waitForEvent('domcontentloaded'), button('退出登录').click()]); await page.getByRole('heading', { name: 'Juscite 访问保护', exact: true }).waitFor(); await label('登录用户名').waitFor(); };
    const loginAttempt = async (user, password, code = '', succeeds = false) => { await label('登录用户名').fill(user); await label('登录密码').fill(password); await label('动态验证码（未开启可留空）').fill(code); if (succeeds) await Promise.all([page.waitForEvent('domcontentloaded'), button('提交').click()]); else await button('提交').click(); };
    // This fixture never configures a model: each real renderer reload must finish
    // its asynchronous first-setup UI before we close it and navigate to settings.
    const loggedIn = async () => { await page.getByRole('heading', { name: 'Juscite 访问保护', exact: true }).waitFor({ state: 'hidden' }); await waitForCandidateClients(page); await page.locator('#initial-setup-title').waitFor(); await profile(); };
    const saved = async dialog => { await button('提交', dialog).click(); await dialog.waitFor({ state: 'hidden' }); await button('账户与安全').waitFor(); };
    await page.locator('#initial-setup-title').waitFor(); await profile();
    check('initial-default-off', !(await state()).enabled && !existsSync(accountPath));
    await button('设置访问保护').click();
    const setup = async (user, password, confirmation = password) => { await label('用户名（3–32位字母、数字或 . _ -）').fill(user); await label('密码（至少8位）').fill(password); await label('再次输入密码').fill(confirmation); await button('提交').click(); };
    await setup('not/valid', passwordA); await page.getByRole('alert').filter({ hasText: 'access_username_invalid' }).waitFor();
    check('setup-username-rule', !existsSync(accountPath) && !(await state()).enabled);
    await setup(username, 'short'); await page.getByRole('alert').filter({ hasText: '密码至少8位' }).waitFor();
    check('setup-password-rule', !existsSync(accountPath));
    await setup(username, passwordA, passwordB); await page.getByRole('alert').filter({ hasText: 'access_password_confirmation_mismatch' }).waitFor();
    check('setup-password-confirmation', !existsSync(accountPath));
    await label('显示本次输入的口令').check();
    const shown = await label('密码（至少8位）').getAttribute('type') === 'text'; await label('显示本次输入的口令').uncheck();
    check('password-visibility', shown && await label('密码（至少8位）').getAttribute('type') === 'password');
    await setup(username, passwordA); const codesField = label('一次性恢复码'); await codesField.waitFor();
    const codes = (await codesField.inputValue()).trim().split(/\s+/); sensitive.push(...codes, ...codes.map(code => code.replaceAll('-', '')));
    const created = await state(), firstAccount = JSON.parse(readFileSync(accountPath, 'utf8'));
    check('setup-logged-in', created.enabled && created.authenticated && !created.stepUp);
    check('totp-default-off', created.totpEnabled === false);
    await button('已保存恢复码').click();
    check('recovery-codes-once', codes.length === 8 && new Set(codes).size === 8 && !await codesField.isVisible());
    check('password-hash-at-rest', firstAccount.password.algorithm === 'pbkdf2-sha256' && firstAccount.password.iterations >= 600000 && /^[a-f0-9]{32}$/.test(firstAccount.password.salt) && !sensitive.some(value => readFileSync(accountPath, 'utf8').includes(value)));
    let dialog = await account('用户名');
    check('five-normal-tabs', await dialog.getByRole('tab').count() === 5);
    const firstPeer = await peer(prefix + 'login', { username, password: passwordA }); let peerCookie = firstPeer.setCookie.split(';')[0];
    check('peer-cookie-session', firstPeer.status === 200 && (await peer(cases, undefined, peerCookie)).status === 200 && firstPeer.setCookie.includes('Max-Age=43200') && firstPeer.setCookie.includes('HttpOnly; SameSite=Strict'));
    await label('新用户名', dialog).fill(renamed); await label('当前密码（重新验证）', dialog).fill(passwordA); await saved(dialog);
    check('username-form', (await state()).username === renamed && JSON.parse(readFileSync(accountPath, 'utf8')).username === renamed);
    await logout(); await loginAttempt(username, passwordA); await page.getByRole('alert').filter({ hasText: '用户名、密码或验证资料不正确' }).waitFor();
    const oldNameRejected = !(await state()).authenticated; await loginAttempt(renamed, passwordA, '', true); await loggedIn();
    check('renamed-login', oldNameRejected && (await state()).authenticated);
    dialog = await account('登录口令'); await label('当前密码（重新验证）', dialog).fill('not-the-current-synthetic-password'); await label('新密码（至少8位）', dialog).fill(passwordB); await label('确认新密码', dialog).fill(passwordB); await button('提交', dialog).click();
    await dialog.getByRole('alert').filter({ hasText: '用户名、密码或验证资料不正确' }).waitFor();
    check('password-current-required', JSON.parse(readFileSync(accountPath, 'utf8')).password.digest === firstAccount.password.digest);
    peerCookie = await peerLogin(passwordA); const passwordPeerBefore = await peer(cases, undefined, peerCookie);
    await label('当前密码（重新验证）', dialog).fill(passwordA); await saved(dialog);
    const changed = JSON.parse(readFileSync(accountPath, 'utf8'));
    check('password-form', (await state()).authenticated && changed.password.salt !== firstAccount.password.salt && !readFileSync(accountPath, 'utf8').includes(passwordB));
    const passwordPeerAfter = await peer(cases, undefined, peerCookie), oldPasswordLogin = await peer(prefix + 'login', { username: renamed, password: passwordA });
    check('password-revokes-peer', passwordPeerBefore.status === 200 && passwordPeerAfter.status === 401 && oldPasswordLogin.status === 401, { beforeStatus: passwordPeerBefore.status, afterStatus: passwordPeerAfter.status, oldPasswordStatus: oldPasswordLogin.status });
    dialog = await account('密保找回');
    for (let i = 1; i <= 3; i++) { await label('密保问题' + i, dialog).fill('合成问题' + i); await label('密保答案' + i, dialog).fill('Synthetic Answer ' + i); }
    await label('当前密码（重新验证）', dialog).fill(passwordB); await saved(dialog);
    dialog = await account('密保找回');
    const questions = JSON.parse(readFileSync(accountPath, 'utf8')).questions;
    check('questions-hash-no-echo', questions.length === 3 && questions.every(row => row.answer.algorithm === 'pbkdf2-sha256' && row.answer.iterations >= 600000) && !(await label('密保答案1', dialog).inputValue()) && !readFileSync(accountPath, 'utf8').toLowerCase().includes('synthetic answer'));
    await dialog.getByRole('tab', { name: '找回策略', exact: true }).click();
    const deniedPolicy = await request(prefix + 'recovery-policy', { policy: 'questions-recovery-code' });
    check('policy-requires-stepup', deniedPolicy.status === 403 && deniedPolicy.value.error === 'access_step_up_required' && (await state()).recoveryPolicy === 'offline');
    peerCookie = await peerLogin(passwordB); const policyPeerBefore = await peer(cases, undefined, peerCookie);
    await label('找回要求', dialog).selectOption('questions-recovery-code'); await label('当前密码（重新验证）', dialog).fill(passwordB); const policyBefore = Date.now(); await saved(dialog);
    const policy = await state();
    check('policy-form-stepup', policy.recoveryPolicy === 'questions-recovery-code' && policy.stepUp && policy.stepUpExpiresAt >= policyBefore + 900000 && policy.stepUpExpiresAt <= Date.now() + 900000);
    const policyPeerAfter = await peer(cases, undefined, peerCookie);
    check('policy-revokes-peer', policyPeerBefore.status === 200 && policyPeerAfter.status === 401, { beforeStatus: policyPeerBefore.status, afterStatus: policyPeerAfter.status });
    await logout(); await loginAttempt(renamed, passwordB, '', true); await loggedIn();
    await button('← 返回').click();
    await page.getByRole('tablist', { name: '设置分类', exact: true }).waitFor({ state: 'hidden' });
    await page.locator('[data-u6-activity-rail]').waitFor();
    await button('应用', page.locator('[data-u6-activity-rail]')).click(); await page.locator('[data-app-drawer-row="plugin:juscite-calculators"]').click();
    const calculate = async () => { await label('诉讼标的额（元）').fill('100000.00'); await button('试算并保存').click(); await page.getByText('试算已保存到本机', { exact: true }).waitFor(); await button('本机历史').click(); };
    const history = async () => (await request('/v1/dsh/plugin-api/api/juscite-calc/history')).value.records;
    await calculate(); const count = (await history()).length;
    await button('清空本机历史').click(); await button('确认清空').click();
    let step = page.getByRole('dialog', { name: '重新验证身份', exact: true }); await step.waitFor(); await button('取消', step).click(); await step.waitFor({ state: 'hidden' });
    check('clear-history-cancel', count > 0 && (await history()).length === count && !(await state()).stepUp);
    await button('确认清空').click(); step = page.getByRole('dialog', { name: '重新验证身份', exact: true }); await step.waitFor(); await label('当前密码（重新验证）', step).fill(passwordB); const verifiedBefore = Date.now(); await button('提交', step).click();
    await page.getByText('计算历史已清空', { exact: true }).waitFor(); const elevated = await state();
    check('clear-history-stepup', !(await history()).length && elevated.stepUp && elevated.stepUpExpiresAt >= verifiedBefore + 900000 && elevated.stepUpExpiresAt <= Date.now() + 900000);
    await button('计算').click(); await calculate(); await button('清空本机历史').click(); await button('确认清空').click(); await page.getByText('计算历史已清空', { exact: true }).waitFor();
    check('clear-history-stepup-reuse', !(await history()).length && !await page.getByRole('dialog', { name: '重新验证身份', exact: true }).isVisible() && (await state()).stepUpExpiresAt === elevated.stepUpExpiresAt);
    await profile(); dialog = await account('二次验证'); await button('开启二次验证', dialog).click(); await dialog.getByText(/^手工绑定密钥：/).waitFor();
    const secret = (await dialog.getByText(/^手工绑定密钥：/).innerText()).split('：')[1].trim(); sensitive.push(secret);
    let usedCounter = -1;
    const freshOtp = async () => { while (Math.floor(Date.now() / 30000) <= usedCounter) await new Promise(done => setTimeout(done, 100)); usedCounter = Math.floor(Date.now() / 30000); return otp(secret, usedCounter * 30000); };
    const qr = await dialog.locator('svg').count() === 1 && /^[A-Z2-7]{32}$/.test(secret);
    await label('绑定验证码', dialog).fill(await freshOtp()); await button('确认绑定', dialog).click(); await dialog.waitFor({ state: 'hidden' });
    check('totp-local-binding', qr && (await state()).totpEnabled && !readFileSync(accountPath, 'utf8').includes(secret));
    await logout(); await loginAttempt(renamed, passwordB); await page.getByRole('alert').filter({ hasText: '请输入有效动态验证码' }).waitFor();
    check('totp-login-required', !(await state()).authenticated && (await peer(cases)).status === 401);
    await loginAttempt(renamed, passwordB, await freshOtp(), true); await loggedIn();
    check('totp-standard-login', (await state()).authenticated && (await state()).totpEnabled);
    dialog = await account('二次验证'); await label('当前密码（重新验证）', dialog).fill(passwordB); await button('关闭二次验证', dialog).click(); await dialog.getByRole('alert').filter({ hasText: '请输入有效动态验证码' }).waitFor();
    const stillEnabled = (await state()).totpEnabled; await label('动态验证码', dialog).fill(await freshOtp()); await button('关闭二次验证', dialog).click(); await dialog.waitFor({ state: 'hidden' });
    check('totp-disable-verification', stillEnabled && !(await state()).totpEnabled);
    await logout(); await loginAttempt(renamed, passwordB, '', true); await loggedIn();
    check('totp-disabled-login', (await state()).authenticated && !(await state()).totpEnabled);
    const recover = async (code, password, succeeds = false) => {
      await button('忘记口令').click(); await label('找回账户的用户名').fill(renamed); await button('提交').click(); await label('合成问题1').waitFor();
      for (let i = 1; i <= 3; i++) await label('合成问题' + i).fill(i === 1 ? '  synthetic answer 1  ' : i === 2 ? 'SYNTHETIC ANSWER 2' : 'Synthetic Answer 3');
      await label('一次性恢复码').fill(code); await label('新密码（至少8位）').fill(password); await label('确认新密码').fill(password); if (succeeds) await Promise.all([page.waitForEvent('domcontentloaded'), button('提交').click()]); else await button('提交').click();
    };
    await logout(); await recover(codes[0], passwordC, true); await loggedIn();
    const recovered = await state();
    check('recovery-normalized', recovered.authenticated && recovered.username === renamed && recovered.stepUp);
    check('recovery-code-once', recovered.recoveryCodesRemaining === 7);
    const recoveredHash = JSON.parse(readFileSync(accountPath, 'utf8')).password.digest;
    await logout(); await recover(codes[0], passwordD); await page.getByRole('alert').filter({ hasText: '用户名、密码或验证资料不正确' }).waitFor();
    check('recovery-code-replay-rejected', !(await state()).authenticated && JSON.parse(readFileSync(accountPath, 'utf8')).password.digest === recoveredHash);
    await button('返回').click(); await loginAttempt(renamed, passwordC, '', true); await loggedIn();
    peerCookie = await peerLogin(passwordC); dialog = await account('用户名'); await label('新用户名', dialog).fill('synthetic.must.not.save'); await label('当前密码（重新验证）', dialog).fill(passwordC);
    const revoked = await peer(prefix + 'password', { currentPassword: passwordC, password: passwordD, confirmPassword: passwordD }, peerCookie); assert.equal(revoked.status, 200);
    await button('提交', dialog).click();
    await page.getByRole('heading', { name: 'Juscite 访问保护', exact: true }).waitFor();
    check('stale-form-write-denied', JSON.parse(readFileSync(accountPath, 'utf8')).username === renamed && (await request(cases)).status === 401 && !(await state()).authenticated);
    const blockedFields = await Promise.all(['新用户名', '密保问题1', '绑定验证码', '找回要求'].map(async name => !await label(name).isVisible()));
    check('logged-out-account-disabled', !await page.getByRole('dialog', { name: '账户与安全', exact: true }).isVisible() && blockedFields.every(Boolean) && !await page.locator('[data-u6-activity-rail]').isVisible() && !await page.getByRole('switch', { name: '本机隐私保护', exact: true }).isVisible() && !await page.getByRole('button', { name: '打开本机脱敏', exact: true }).isVisible());
    await loginAttempt(renamed, passwordD, '', true); await loggedIn(); await page.screenshot({ path: join(root, 'access-final-authenticated.png') });
    check('no-page-exceptions', errors.length === 0, { count: errors.length });
  });
  const stored = ['runtime/access-protection/account.json', 'shell/shell.log', 'candidate.stdout.log', 'candidate.stderr.log'].filter(file => existsSync(join(artifact, file))).map(file => readFileSync(join(artifact, file), 'utf8')).join('\n');
  check('secret-free-records', sensitive.every(value => !stored.includes(value)));
} catch (error) { failure = error; console.error(error.stack || error.message); }
const rows = planned.map(id => results.get(id) || { id, status: 'NOT_RUN' }), counts = Object.fromEntries(['PASS', 'FAIL', 'NOT_RUN'].map(status => [status, rows.filter(row => row.status === status).length]));
const report = { scope: 'actual candidate EXE access supplement; independent HTTP Cookie peer is not a second native UI/browser', appDir, artifact, planned: planned.length, counts, scenarios: rows, originalNative41: 'separate unchanged denominator', clockBoundaries: '15min expiry / 12h expiry remain probe-136-access deterministic-clock checks, not time-travelled in this EXE', ...(failure ? { failure: failure.message } : {}) };
if (artifact) writeFileSync(join(artifact, 'access-ui-acceptance.json'), JSON.stringify(report, null, 2));
console.log('ACCESS_UI_REPORT=' + JSON.stringify(report));
process.exitCode = failure || counts.FAIL || counts.NOT_RUN ? 1 : 0;
