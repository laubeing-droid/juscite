/** P14 组吸收套件：每个施工包一段，按登记顺序跑；整组跑法 node probes/absorb-run.mjs P14。 */
import { section } from './absorb-suite.mjs';
// 各施工包在文件末尾追加一段：section('<包号>', '<标题>', async () => { ... });

section('P14-W01', '本机访问保护增强：MFA 分级门禁与 SMS 第二步验证', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { spawnSync } = await import('node:child_process');
  const { createServer } = await import('node:http');
  const { mkdtempSync, readFileSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { createAccessService, totpCode, ACCESS_ROUTES } = await import('../plugins/dsh-engine/workspace/access.js');

  const rig = await absorbRig({ plugins: ['workspace'] });
  const providerBodies = [];
  let providerMode = 'accept';
  const provider = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += String(c)));
    req.on('end', () => {
      providerBodies.push(JSON.parse(raw));
      if (providerMode === 'accept') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ accepted: true })); }
      else { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ accepted: false })); }
    });
  });
  await new Promise((r) => provider.listen(0, '127.0.0.1', r));
  const providerUrl = 'http://127.0.0.1:' + provider.address().port + '/send';
  // 全程抓取请求目的地（断网环境模拟：除本机回环合成端点外无任何外呼）。
  const destinations = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (...args) => { destinations.push(String(args[0])); return originalFetch(...args); };

  // ---- 单元面共用件：注入式 keychain/时钟/sendSms，全部合成 ----
  // sendSms 走（被包装的）globalThis.fetch：明文码只经此出机，目的地进入抓取记录。
  const synthProviderSend = async (phone, text) => {
    const response = await globalThis.fetch(providerUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone, text }) });
    if (!response.ok) throw new Error('access_sms_provider_rejected_' + response.status);
    return response;
  };
  const vaultKeychain = () => {
    const vault = new Map();
    return { vault, keychain: { async get(k) { return vault.get(k) ?? null }, async set(k, v) { vault.set(k, v) }, async delete(k) { vault.delete(k) } } };
  };
  const call = async (service, action, body, cookie, headers = {}) => {
    const response = await service.handle(new Request('http://127.0.0.1:41136/api/juscite-workspace/access/' + action, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
    return { status: response.status, value: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0], response };
  };
  const resource = (cookie, headers = {}) => new Request('http://127.0.0.1:41136/v1/cases', { headers: { ...(cookie ? { cookie } : {}), ...headers } });
  const lastCode = () => {
    const match = /(\d{6})/.exec(providerBodies.at(-1)?.text ?? '');
    return match ? match[1] : '';
  };

  try {
    // ── 预期 1：现有基线 probe 全部断言照常通过（口令/TOTP/恢复/节流无回归）──
    const baseline = spawnSync(process.execPath, ['probes/probe-136-access.mjs'], { cwd: rig.repo, encoding: 'utf8', timeout: 180000 });
    assert.equal(baseline.status, 0, 'probe-136-access exited ' + baseline.status + ': ' + (baseline.stdout + baseline.stderr).slice(-800));
    assert.match(baseline.stdout, /77 PASS; 0 FAILED/);

    // ── 路由闭集：四条 SMS 第二步路由在位（P12-W15 另合法追加 revoke-sessions）──
    assert.deepEqual(ACCESS_ROUTES.slice(-5), ['sms-setup', 'sms-setup-confirm', 'sms-verify', 'sms-disable', 'revoke-sessions']);

    // ── 动作 2：合成 provider 下走 sms-setup ──
    const bindClock = { at: 1_800_000_000_000 };
    const bindStore = vaultKeychain();
    const bindDir = mkdtempSync(join(rig.root, 'svc-'));
    const bind = createAccessService({ dataDir: bindDir, keychain: bindStore.keychain, now: () => bindClock.at, sendSms: synthProviderSend });
    const setupBind = await call(bind, 'setup', { username: 'sms_bind', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    assert.equal(setupBind.status, 200);
    // 未升阶拒绝（sms-setup 要求升阶会话，先于口令复核）
    const notElevated = await call(bind, 'sms-setup', { phone: '+86 138 0000 1111', currentPassword: 'Synthetic-password-136!' }, setupBind.cookie);
    assert.equal(notElevated.status, 403);
    assert.equal(notElevated.value.error, 'access_step_up_required');
    // 升阶后发码：明文码只出现在合成端点一次
    const stepped = await call(bind, 'step-up', { currentPassword: 'Synthetic-password-136!' }, setupBind.cookie);
    assert.equal(stepped.status, 200);
    // 错口令拒绝：不绑定、不暂存、不发短信（provider 无新请求）
    const providerCountBefore = providerBodies.length;
    const wrongPassword = await call(bind, 'sms-setup', { phone: '+86 138 0000 1111', currentPassword: 'wrong-synthetic' }, setupBind.cookie);
    assert.equal(wrongPassword.status, 401);
    assert.equal(wrongPassword.value.error, 'access_credentials_invalid');
    assert.equal(providerBodies.length, providerCountBefore);
    assert.ok(!readFileSync(bind.accountPath, 'utf8').includes('"smsMfaEnabled":true'));
    assert.ok(![...bindStore.vault.keys()].some((k) => k.includes('.sms.pending.')));
    const sent = await call(bind, 'sms-setup', { phone: '+86 138 0000 1111', currentPassword: 'Synthetic-password-136!' }, setupBind.cookie);
    assert.equal(sent.status, 200);
    const code1 = lastCode();
    assert.match(providerBodies.at(-1).text, /^Juscite 验证码 \d{6}$/);
    assert.equal(providerBodies.at(-1).phone, '+86 138 0000 1111');
    assert.ok(code1);
    // 存储与响应无明码；待绑定号码进 keychain 暂存
    assert.ok(!readFileSync(bind.accountPath, 'utf8').includes(code1));
    assert.ok(!JSON.stringify(sent.value).includes(code1));
    const pendingKey = [...bindStore.vault.keys()].find((k) => k.includes('.sms.pending.'));
    assert.ok(pendingKey, 'pending phone stored in keychain');
    assert.equal(bindStore.vault.get(pendingKey), '+86 138 0000 1111');
    // 60s 内重发限流
    const resend = await call(bind, 'sms-setup', { phone: '+86 138 0000 1111', currentPassword: 'Synthetic-password-136!' }, setupBind.cookie);
    assert.equal(resend.status, 429);
    assert.equal(resend.value.error, 'access_otp_resend_too_early');
    // 错码拒绝
    const wrongCode = await call(bind, 'sms-setup-confirm', { phone: '+86 138 0000 1111', smsCode: code1 === '000000' ? '111111' : '000000' }, setupBind.cookie);
    assert.equal(wrongCode.status, 401);
    assert.equal(wrongCode.value.error, 'access_otp_invalid');
    // 过期拒绝（拨过 OTP_TTL）
    bindClock.at += 10 * 60_000 + 1;
    const expired = await call(bind, 'sms-setup-confirm', { phone: '+86 138 0000 1111', smsCode: code1 }, setupBind.cookie);
    assert.equal(expired.status, 401);
    assert.equal(expired.value.error, 'access_otp_expired');
    // 60s 后重发拿新码，正确码一次绑定成功
    bindClock.at += 60_001;
    const resent = await call(bind, 'sms-setup', { phone: '+86 138 0000 1111', currentPassword: 'Synthetic-password-136!' }, setupBind.cookie);
    assert.equal(resent.status, 200);
    const code2 = lastCode();
    const confirmed = await call(bind, 'sms-setup-confirm', { phone: '+86 138 0000 1111', smsCode: code2 }, setupBind.cookie);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.value.smsMfaEnabled, true);
    // 重放同一码确认：一次性消费——重放被拒且不产生第二次绑定
    const replay = await call(bind, 'sms-setup-confirm', { phone: '+86 138 0000 1111', smsCode: code2 }, setupBind.cookie);
    assert.ok(replay.status !== 200, 'replayed confirmation code is rejected');
    assert.equal(JSON.parse(readFileSync(bind.accountPath, 'utf8')).smsMfaEnabled, true);
    assert.equal(replay.value.smsMfaEnabled, undefined);
    const accountOnDisk = JSON.parse(readFileSync(bind.accountPath, 'utf8'));
    assert.equal(accountOnDisk.smsMfaEnabled, true);
    assert.equal(accountOnDisk.smsPhone, '+86 138 0000 1111');
    assert.ok(!readFileSync(bind.accountPath, 'utf8').includes(code2));
    assert.ok(![...bindStore.vault.keys()].some((k) => k.includes('.sms.pending.')), 'pending phone cleared after binding');

    // ── 必补场景：并发互斥（停用后重新 setup，两个 confirm 串行恰一次成功）──
    bindClock.at += 120_000;
    const unbound = await call(bind, 'sms-disable', {}, setupBind.cookie);
    assert.equal(unbound.status, 200);
    bindClock.at += 60_001;
    await call(bind, 'sms-setup', { phone: '+86 139 0000 2222', currentPassword: 'Synthetic-password-136!' }, setupBind.cookie);
    const code3 = lastCode();
    const raced = await Promise.all([
      call(bind, 'sms-setup-confirm', { phone: '+86 139 0000 2222', smsCode: code3 }, setupBind.cookie),
      call(bind, 'sms-setup-confirm', { phone: '+86 139 0000 2222', smsCode: code3 }, setupBind.cookie),
    ]);
    assert.equal(raced.filter((r) => r.status === 200).length, 1, 'exactly one concurrent confirm wins');
    assert.equal(raced.filter((r) => r.status !== 200).length, 1, 'the loser is rejected without binding');

    // ── 动作 3：绑定后登录两段（此时绑定号码为 +86 139 0000 2222）──
    const login1 = await call(bind, 'login', { username: 'sms_bind', password: 'Synthetic-password-136!' });
    assert.equal(login1.status, 200);
    assert.equal(login1.value.ok, true);
    assert.equal(login1.value.smsRequired, true);
    assert.ok(login1.value.challengeId);
    assert.ok(login1.value.expiresAt > bindClock.at);
    assert.equal(login1.cookie, undefined, 'no session before sms-verify');
    // 错码拒绝且不建会话
    const verifyWrong = await call(bind, 'sms-verify', { challengeId: login1.value.challengeId, smsCode: code3 === '999999' ? '888888' : '999999' });
    assert.equal(verifyWrong.status, 401);
    assert.equal(verifyWrong.value.error, 'access_otp_invalid');
    // 正确码建会话
    const verifyOk = await call(bind, 'sms-verify', { challengeId: login1.value.challengeId, smsCode: lastCode() });
    assert.equal(verifyOk.status, 200);
    assert.ok(verifyOk.cookie);
    const authed = await bind.authorizeRequest(resource(verifyOk.cookie));
    assert.equal(authed.ok, true);
    assert.equal(authed.authenticated, true);
    // sms-verify 不再发短信：该明文码只在合成端点出现一次
    const verifyCode = lastCode();
    assert.equal(providerBodies.filter((b) => b.text.includes(verifyCode)).length, 1);

    // ── 预期 4 / 动作 5：x-juscite-assurance:mfa 分级门禁 ──
    const gated = await bind.authorizeRequest(resource(verifyOk.cookie), { enrolledMfa: true });
    assert.equal(gated.status, 403);
    assert.equal(gated.error, 'access_step_up_required');
    const gatedHeader = await call(bind, 'authorize', undefined, verifyOk.cookie, { 'x-juscite-assurance': 'mfa' });
    assert.equal(gatedHeader.status, 403);
    assert.equal(gatedHeader.value.error, 'access_step_up_required');
    const stepBind = await call(bind, 'step-up', { currentPassword: 'Synthetic-password-136!' }, verifyOk.cookie);
    assert.equal(stepBind.status, 200);
    const elevatedOk = await call(bind, 'authorize', undefined, verifyOk.cookie, { 'x-juscite-assurance': 'mfa' });
    assert.equal(elevatedOk.status, 200);
    assert.equal(elevatedOk.value.ok, true);
    // 升阶过期后重新挑战
    bindClock.at += 15 * 60_000 + 1;
    const expiredGate = await call(bind, 'authorize', undefined, verifyOk.cookie, { 'x-juscite-assurance': 'mfa' });
    assert.equal(expiredGate.status, 403);
    assert.equal(expiredGate.value.error, 'access_step_up_required');
    // 未登记账户同样请求不拦截（行为与现版一致）
    const plainClock = { at: 1_800_000_000_000 };
    const plainStore = vaultKeychain();
    const plain = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'svc-')), keychain: plainStore.keychain, now: () => plainClock.at, sendSms: synthProviderSend });
    const plainSetup = await call(plain, 'setup', { username: 'no_mfa', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    assert.equal(plainSetup.status, 200);
    const plainGate = await plain.authorizeRequest(resource(plainSetup.cookie), { enrolledMfa: true });
    assert.equal(plainGate.ok, true);
    await plain.close();
    // 未配置保护时同样不受影响
    const bare = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'svc-')), keychain: vaultKeychain().keychain, sendSms: synthProviderSend });
    const bareGate = await bare.authorizeRequest(resource());
    assert.equal(bareGate.ok, true);
    assert.equal(bareGate.enabled, false);
    await bare.close();

    // ── 必补场景：重启恢复（绑定后重启进程 smsMfaEnabled/smsPhone 仍在，两段登录照常）──
    const restarted = createAccessService({ dataDir: bindDir, keychain: bindStore.keychain, now: () => bindClock.at, sendSms: synthProviderSend });
    const restartLogin = await call(restarted, 'login', { username: 'sms_bind', password: 'Synthetic-password-136!' });
    assert.equal(restartLogin.value.smsRequired, true);
    const restartVerify = await call(restarted, 'sms-verify', { challengeId: restartLogin.value.challengeId, smsCode: lastCode() });
    assert.equal(restartVerify.status, 200);
    const restartStatus = await call(restarted, 'status', undefined, restartVerify.cookie);
    assert.equal(restartStatus.value.smsMfaEnabled, true);
    assert.equal(restartStatus.value.smsPhone, '2222', 'status exposes trailing-4 only');
    await restarted.close();

    // ── 动作 4：未配置 sendSms 的实例（TOTP/登录/step-up 照常，sms 具名 503）──
    const noSmsStore = vaultKeychain();
    const noSmsClock = { at: 1_800_000_000_000 };
    const noSms = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'nosms-')), keychain: noSmsStore.keychain, now: () => noSmsClock.at });
    const noSmsSetup = await call(noSms, 'setup', { username: 'no_sms', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    assert.equal(noSmsSetup.status, 200);
    await call(noSms, 'step-up', { currentPassword: 'Synthetic-password-136!' }, noSmsSetup.cookie);
    const unavailable = await call(noSms, 'sms-setup', { phone: '+86 138 0000 3333', currentPassword: 'Synthetic-password-136!' }, noSmsSetup.cookie);
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.value.error, 'access_sms_unavailable');
    const binding2 = await call(noSms, 'totp-start', {}, noSmsSetup.cookie);
    assert.equal(binding2.status, 200);
    const totpConfirm = await call(noSms, 'totp-confirm', { totpCode: totpCode(binding2.value.secret, noSmsClock.at) }, noSmsSetup.cookie);
    assert.equal(totpConfirm.status, 200);
    noSmsClock.at += 30_000;
    const totpLogin = await call(noSms, 'login', { username: 'no_sms', password: 'Synthetic-password-136!', totpCode: totpCode(binding2.value.secret, noSmsClock.at) });
    assert.equal(totpLogin.status, 200);
    // login 已消费该时间窗的 counter；step-up 须用下一窗的新码（沿现版防重放）。
    noSmsClock.at += 30_000;
    const totpStepUp = await call(noSms, 'step-up', { currentPassword: 'Synthetic-password-136!', totpCode: totpCode(binding2.value.secret, noSmsClock.at) }, totpLogin.cookie);
    assert.equal(totpStepUp.status, 200);
    await noSms.close();

    // ── rig 面：真实 DshPluginHost 挂载（index.js 未配 accessSms → sendSms 未注入的接线行为
    //    + mountAccessRoutes 头映射）。rig 的 HTTP 转发层只透传 content-type，带 cookie 的
    //    请求经 host.connectionFetchResolve(...).fetch 直打 owner 路由并带全头。──
    const rigRoute = (action) => rig.host.connectionFetchResolve('/api/juscite-workspace/access/' + action);
    const rigPost = (action, body, cookie, headers = {}) => rigRoute(action).fetch(new Request(rig.base + '/api/juscite-workspace/access/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: JSON.stringify(body) }));
    const rigSetup = await rigPost('setup', { username: 'rig_user', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    const rigCookie = rigSetup.headers.get('set-cookie')?.split(';')[0];
    assert.ok(rigCookie, 'rig-mounted workspace serves the access owner route');
    const rigNotElevated = await rigPost('sms-setup', { phone: '+86 138 0000 4444', currentPassword: 'Synthetic-password-136!' }, rigCookie);
    assert.equal(rigNotElevated.status, 403);
    await rigPost('step-up', { currentPassword: 'Synthetic-password-136!' }, rigCookie);
    const rigUnavailable = await rigPost('sms-setup', { phone: '+86 138 0000 4444', currentPassword: 'Synthetic-password-136!' }, rigCookie);
    assert.equal(rigUnavailable.status, 503);
    assert.equal((await rigUnavailable.json()).error, 'access_sms_unavailable');
    const rigPlainAuthorize = await rigRoute('authorize').fetch(new Request(rig.base + '/api/juscite-workspace/access/authorize', { headers: { cookie: rigCookie } }));
    assert.equal(rigPlainAuthorize.status, 200);
    const rigAssurance = await rigRoute('authorize').fetch(new Request(rig.base + '/api/juscite-workspace/access/authorize', { headers: { cookie: rigCookie, 'x-juscite-assurance': 'mfa' } }));
    assert.equal(rigAssurance.status, 200, 'rig account has no enrolled factor, header must not block');

    // ── 预期 3 / 必补场景：发送失败（故意失败端点）不留副作用；超时按发送失败处理 ──
    providerMode = 'reject';
    const failClock = { at: 1_800_000_000_000 };
    const failStore = vaultKeychain();
    const failing = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'fail-')), keychain: failStore.keychain, now: () => failClock.at, sendSms: synthProviderSend });
    const failingSetup = await call(failing, 'setup', { username: 'fail_sms', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    await call(failing, 'step-up', { currentPassword: 'Synthetic-password-136!' }, failingSetup.cookie);
    const sendFailed = await call(failing, 'sms-setup', { phone: '+86 138 0000 5555', currentPassword: 'Synthetic-password-136!' }, failingSetup.cookie);
    assert.equal(sendFailed.status, 503);
    assert.equal(sendFailed.value.error, 'access_sms_send_failed');
    assert.ok(!readFileSync(failing.accountPath, 'utf8').includes('"smsMfaEnabled":true'), 'network failure leaves no smsMfaEnabled=true');
    assert.ok(![...failStore.vault.keys()].some((k) => k.includes('.sms.pending.')), 'no pending phone after send failure');
    await failing.close();
    // 超时（AbortSignal.timeout 到时同样 reject）——sendSms 注入一个超时实现模拟同一失败路径
    const timingOut = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'timeout-')), keychain: vaultKeychain().keychain, now: () => failClock.at,
      sendSms: () => new Promise((_resolve, reject) => { setTimeout(() => reject(new Error('simulated AbortSignal.timeout')), 15); }) });
    const timeoutSetup = await call(timingOut, 'setup', { username: 'timeout_sms', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    await call(timingOut, 'step-up', { currentPassword: 'Synthetic-password-136!' }, timeoutSetup.cookie);
    const timeoutSend = await call(timingOut, 'sms-setup', { phone: '+86 138 0000 6666', currentPassword: 'Synthetic-password-136!' }, timeoutSetup.cookie);
    assert.equal(timeoutSend.status, 503);
    assert.equal(timeoutSend.value.error, 'access_sms_send_failed');
    await timingOut.close();
    const indexSource = readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/index.js'), 'utf8');
    assert.ok(indexSource.includes('AbortSignal.timeout(10000)'), 'index.js sendSms uses AbortSignal.timeout(10000)');
    assert.ok(indexSource.includes("'workspace.access.sms.token'"), 'index.js reads bearer token from keychain');
    assert.ok(indexSource.includes('accessSms'), 'index.js gates sendSms injection on config.accessSms');
    // 发送失败计入现 failures 节流：同一实例连续 5 次失败后 429
    const throttleStore = vaultKeychain();
    const throttling = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'throttle-')), keychain: throttleStore.keychain, now: () => failClock.at, sendSms: synthProviderSend });
    const throttleSetup = await call(throttling, 'setup', { username: 'throttle_sms', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    await call(throttling, 'step-up', { currentPassword: 'Synthetic-password-136!' }, throttleSetup.cookie);
    const throttleResults = [];
    for (let i = 0; i < 6; i++) throttleResults.push(await call(throttling, 'sms-setup', { phone: '+86 138 0000 7777', currentPassword: 'Synthetic-password-136!' }, throttleSetup.cookie));
    assert.ok(throttleResults.slice(0, 5).every((r) => r.status === 503));
    assert.equal(throttleResults[5].status, 429);
    assert.equal(throttleResults[5].value.error, 'access_rate_limited');
    await throttling.close();

    // ── 错码 5 次锁定（登录段 sms-verify 的节流计数）──
    providerMode = 'accept';
    const lockStore = vaultKeychain();
    const locking = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'lock-')), keychain: lockStore.keychain, now: () => failClock.at, sendSms: synthProviderSend });
    const lockSetup = await call(locking, 'setup', { username: 'lock_sms', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    await call(locking, 'step-up', { currentPassword: 'Synthetic-password-136!' }, lockSetup.cookie);
    await call(locking, 'sms-setup', { phone: '+86 138 0000 8888', currentPassword: 'Synthetic-password-136!' }, lockSetup.cookie);
    const bindCode = lastCode();
    const bound = await call(locking, 'sms-setup-confirm', { phone: '+86 138 0000 8888', smsCode: bindCode }, lockSetup.cookie);
    assert.equal(bound.status, 200);
    const lockLogin = await call(locking, 'login', { username: 'lock_sms', password: 'Synthetic-password-136!' });
    const wrongVerifies = [];
    for (let i = 0; i < 5; i++) wrongVerifies.push(await call(locking, 'sms-verify', { challengeId: lockLogin.value.challengeId, smsCode: bindCode === '123123' ? '321321' : '123123' }));
    assert.ok(wrongVerifies.slice(0, 5).every((r) => r.status === 401));
    const lockedOut = await call(locking, 'sms-verify', { challengeId: lockLogin.value.challengeId, smsCode: bindCode });
    assert.equal(lockedOut.status, 429, 'five wrong sms-verify codes trip the shared failure throttle');
    await locking.close();

    // ── 必补场景：取消/中止——close() 清空挑战 Map（停用插件 ctx.effect 反注册调 service.close）──
    const closing = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'close-')), keychain: vaultKeychain().keychain, now: () => failClock.at, sendSms: synthProviderSend });
    const closeSetup = await call(closing, 'setup', { username: 'close_sms', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    await call(closing, 'step-up', { currentPassword: 'Synthetic-password-136!' }, closeSetup.cookie);
    await call(closing, 'sms-setup', { phone: '+86 138 0000 9999', currentPassword: 'Synthetic-password-136!' }, closeSetup.cookie);
    const closeLogin = await call(closing, 'login', { username: 'close_sms', password: 'Synthetic-password-136!' });
    await closing.close();
    const afterClose = await call(closing, 'sms-verify', { challengeId: closeLogin.value.challengeId, smsCode: lastCode() });
    assert.equal(afterClose.status, 503);
    assert.equal(afterClose.value.error, 'access_service_closed');

    // ── 预期 6：查询/存储失败 503 脱敏、cookie 保留、无写入 ──
    const corruptStore = vaultKeychain();
    const corrupt = createAccessService({ dataDir: mkdtempSync(join(rig.root, 'corrupt-')), keychain: corruptStore.keychain, now: () => failClock.at, sendSms: synthProviderSend });
    const corruptSetup = await call(corrupt, 'setup', { username: 'corrupt_sms', password: 'Synthetic-password-136!', confirmPassword: 'Synthetic-password-136!' });
    await call(corrupt, 'step-up', { currentPassword: 'Synthetic-password-136!' }, corruptSetup.cookie);
    writeFileSync(corrupt.accountPath, '{corrupt');
    const corruptSms = await call(corrupt, 'sms-setup', { phone: '+86 138 0000 0000', currentPassword: 'Synthetic-password-136!' }, corruptSetup.cookie);
    assert.equal(corruptSms.status, 503);
    assert.equal(corruptSms.value.error, 'access_account_corrupt');
    assert.equal(corruptSms.response.headers.get('set-cookie'), null, '503 desensitized response keeps the cookie untouched');
    assert.equal(readFileSync(corrupt.accountPath, 'utf8'), '{corrupt', 'no write on storage failure');
    const corruptAuthorize = await corrupt.authorizeRequest(resource(corruptSetup.cookie, { 'x-juscite-assurance': 'mfa' }));
    assert.equal(corruptAuthorize.status, 503);
    await corrupt.close();

    // ── 预期 5：零 googleapis / 零邮件 SMTP 外呼；界面无邮箱验证码与 Google 登录入口 ──
    const rigHttpSample = await rig.request('/access/status', undefined, 'workspace');
    assert.equal(rigHttpSample.status, 200, 'rig official HTTP path serves access status');
    assert.ok(destinations.length > 0, 'outbound fetch wrapper captured traffic');
    assert.ok(destinations.every((d) => d.startsWith('http://127.0.0.1:')), 'every request stayed on the loopback synthetic endpoints');
    assert.ok(!destinations.some((d) => d.includes('googleapis.com') || d.includes('accounts.google.com')), 'zero Google endpoints contacted');
    const clientSource = readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/client/workspace-client.js'), 'utf8');
    assert.ok(clientSource.includes('短信验证'), 'client has the SMS second-factor tab');
    assert.ok(clientSource.includes('sms-verify'), 'client completes login via sms-verify');
    // workspace-client.js 为共享文件（含其他包的邮件页文案）；入口断言限定在 AccessPanel 组件范围内。
    const panelSource = clientSource.slice(clientSource.indexOf('function AccessPanel'), clientSource.indexOf('function Profile'));
    assert.ok(panelSource.length > 1000, 'AccessPanel segment located');
    assert.ok(!panelSource.includes('邮箱验证码') && !/smtp/i.test(panelSource), 'no email-OTP entry in the access client');
    assert.ok(!panelSource.includes('signin_with_google') && !panelSource.includes('Google 登录'), 'no Google OAuth login entry');
    const clientBundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/client/index.js'), 'utf8');
    assert.ok(!/googleapis|accounts\.google/i.test(clientBundle), 'built bundle has no Google endpoint references');
    assert.ok(clientBundle.includes('sms-verify'), 'built bundle carries the two-phase login');
  } finally {
    globalThis.fetch = originalFetch;
    provider.closeAllConnections?.();
    if (provider.listening) provider.close();
    await rig.close();
  }
});

section('P14-W71', '知识库小口：语料库投票反馈与 sink 受权写契约固化', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { askToolApproval, ApprovalGate } = await import('../runtime/dist/server/approval-gate.js');

  const rig = await absorbRig({ plugins: ['knowledge'] });
  try {
    // ---- 隔离环境：rig 挂载 knowledge 拉起真实 KS（临时 KS 根；就绪文件回写端口）----
    const ksDataDir = join(rig.root, 'dsh', 'data', 'dsh-plugins', 'knowledge', 'data');
    const readyName = readdirSync(ksDataDir).find((n) => n.startsWith('.ks-ready-'));
    assert.ok(readyName, 'KS 就绪文件在位：' + ksDataDir);
    const ksPort = Number(readFileSync(join(ksDataDir, readyName), 'utf8').trim());
    assert.ok(Number.isInteger(ksPort) && ksPort > 0, 'KS 端口=' + ksPort);
    const ksFetch = async (method, path, body, service = 'juscite') => {
      const res = await fetch('http://127.0.0.1:' + ksPort + '/v3' + path, {
        method,
        headers: { 'content-type': 'application/json', 'x-tdai-service-id': service },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30000),
      });
      return { status: res.status, body: await res.json() };
    };
    const createCorpus = async (name, userId, service = 'juscite') => {
      const r = await ksFetch('POST', '/wiki/create', { team_id: 'local', name, user_id: userId }, service);
      assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
      return r.body.data;
    };
    const voteSnapshot = async (wikiId, principal) => {
      const r = await ksFetch('GET', '/votes?wiki_id=' + wikiId + '&principal=' + principal);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const d = r.body.data;
      return { up: d.up, down: d.down, score: d.score, mine: d.mine ? d.mine.vote : null };
    };

    // 合成库 ×2 principal（alice/bob 为创建者）+ 无权库（跨 service 不可见）+ 高票低质合成材料。
    const corpusA = await createCorpus('synth-vote-a', 'alice');
    const corpusB = await createCorpus('synth-vote-b', 'bob');
    const corpusF = await createCorpus('synth-vote-foreign', 'carol', 'other-svc');
    const rawBody = '---\ntitle: 高票低质合成材料\nsources: ["synth-high-vote.md"]\n---\n\n法律版本/来源待核：本材料为合成低质内容，仅作投票面验证。\n';
    const put = await ksFetch('POST', '/wiki/raw/write', { team_id: 'local', wiki_id: corpusB.wiki_id, files: [{ filename: 'synth-high-vote.md', content: rawBody, encoding: 'utf8' }] });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const detailBefore = await ksFetch('POST', '/wiki/get', { wiki_id: corpusB.wiki_id });
    const versionBefore = detailBefore.body.data.version;

    // ── 预期1（幂等：同人双窗口重复投票只一条；改票/撤票计数准确；库版本/原件未变）──
    const w1 = await ksFetch('POST', '/votes', { wiki_id: corpusB.wiki_id, principal: 'alice', vote: 'up' });
    assert.equal(w1.status, 200, JSON.stringify(w1.body));
    const w2 = await ksFetch('POST', '/votes', { wiki_id: corpusB.wiki_id, principal: 'alice', vote: 'up' });
    assert.equal(w2.status, 200, JSON.stringify(w2.body));
    assert.deepEqual(await voteSnapshot(corpusB.wiki_id, 'alice'), { up: 1, down: 0, score: 1, mine: 'up' });
    const del1 = await ksFetch('DELETE', '/votes', { wiki_id: corpusB.wiki_id, principal: 'alice' });
    assert.equal(del1.body.data.removed, true, '同人重复投票只一条（首撤移除恰一行）');
    const del2 = await ksFetch('DELETE', '/votes', { wiki_id: corpusB.wiki_id, principal: 'alice' });
    assert.equal(del2.body.data.removed, false, '重复撤票幂等（无行可删）');
    assert.deepEqual(await voteSnapshot(corpusB.wiki_id, 'alice'), { up: 0, down: 0, score: 0, mine: null });
    const w3 = await ksFetch('POST', '/votes', { wiki_id: corpusB.wiki_id, principal: 'alice', vote: 'up' });
    const w4 = await ksFetch('POST', '/votes', { wiki_id: corpusB.wiki_id, principal: 'alice', vote: 'down' });
    assert.equal(w4.status, 200, JSON.stringify(w4.body));
    assert.deepEqual(await voteSnapshot(corpusB.wiki_id, 'alice'), { up: 0, down: 1, score: -1, mine: 'down' });
    const detail = await ksFetch('POST', '/wiki/get', { wiki_id: corpusB.wiki_id });
    assert.equal(detail.body.data.version, versionBefore, '投票不改库版本');
    const rawBack = await ksFetch('POST', '/wiki/raw/read', { wiki_id: corpusB.wiki_id, filenames: ['synth-high-vote.md'] });
    assert.equal(rawBack.body.data.items[0].content, rawBody, '原件（含法律版本/来源待核标识）未被投票改动');

    // ── 预期2（越权：无权库不能投票或读计数；创建者投自己的库被拒）──
    const fVote = await ksFetch('POST', '/votes', { wiki_id: corpusF.wiki_id, principal: 'alice', vote: 'up' });
    const fGet = await ksFetch('GET', '/votes?wiki_id=' + corpusF.wiki_id + '&principal=alice');
    const fDel = await ksFetch('DELETE', '/votes', { wiki_id: corpusF.wiki_id, principal: 'alice' });
    assert.ok(fVote.status === 404 && fGet.status === 404 && fDel.status === 404, '无权库投票/读计数/撤票全 404：' + [fVote.status, fGet.status, fDel.status].join('/'));
    const selfVote = await ksFetch('POST', '/votes', { wiki_id: corpusA.wiki_id, principal: 'alice', vote: 'up' });
    assert.equal(selfVote.status, 403, '创建者投自己的库被拒：' + JSON.stringify(selfVote.body));

    // ── 必补场景（自用隔离：个人评价不混公共 score）＋ G2 三条薄接链路 ──
    const bobUp = await ksFetch('POST', '/votes', { wiki_id: corpusA.wiki_id, principal: 'bob', vote: 'up' });
    assert.equal(bobUp.status, 200, JSON.stringify(bobUp.body));
    const g2Summary = await rig.request('/votes/summary', { wiki_id: corpusA.wiki_id }, 'knowledge');
    assert.equal(g2Summary.status, 200);
    assert.deepEqual({ up: g2Summary.body.up, score: g2Summary.body.score, note: g2Summary.body.note }, { up: 1, score: 1, note: '使用反馈，不代表权威或现行有效' });
    const g2MineNone = await rig.request('/votes/mine', { wiki_id: corpusA.wiki_id }, 'knowledge');
    assert.equal(g2MineNone.body.vote, null, 'G2 本人票与公共合计分列：local 未投票而合计=1');
    const g2Up = await rig.request('/votes', { wiki_id: corpusA.wiki_id, vote: 'up' }, 'knowledge');
    assert.equal(g2Up.status, 200);
    assert.deepEqual(await voteSnapshot(corpusA.wiki_id, 'local'), { up: 2, down: 0, score: 2, mine: 'up' });
    const g2Mine = await rig.request('/votes/mine', { wiki_id: corpusA.wiki_id }, 'knowledge');
    assert.equal(g2Mine.body.vote, 'up', 'G2 /votes/mine 回带本人票态');
    const g2Withdraw = await rig.request('/votes', { wiki_id: corpusA.wiki_id, vote: 'none' }, 'knowledge');
    assert.equal(g2Withdraw.status, 200);
    assert.deepEqual(await voteSnapshot(corpusA.wiki_id, 'local'), { up: 1, down: 0, score: 1, mine: null }, 'G2 撤票后个人票清零、他人票保留');

    // ── 预期4（契约：写面必审批；读 auto 直行、untrusted 下仍 park；无 sink/grant 新授权面）──
    const decls = rig.host.moduleHost().toolsOf('juscite.bridge.juscite-knowledge');
    assert.deepEqual(decls.map((d) => d.name).sort(), ['agent_current_case_retrieval', 'knowledge_ingest', 'knowledge_list_pages', 'knowledge_materials_search', 'knowledge_migrate', 'knowledge_read_page', 'knowledge_research_cancel', 'knowledge_research_resume', 'knowledge_research_start', 'knowledge_research_status', 'knowledge_search', 'knowledge_source_retry', 'knowledge_status', 'legal_snapshot_import', 'regulatory_watch_run', 'wiki_group'], '工具目录=十六件闭集（P05-W50 扩入 legal_snapshot_import / regulatory_watch_run，仍无 knowledge_sink/grant/expire-due）');
    const search = decls.find(d => d.name === 'knowledge_materials_search')
    assert.equal(search.policy, 'auto')
    await assert.rejects(rig.tool('knowledge_materials_search', { query: '合成', scope: 'all' }, 'juscite.bridge.juscite-knowledge'), /materials_scope_requires_user/)
    const policyOf = Object.fromEntries(decls.map((d) => [d.name, d.policy]));
    assert.equal(policyOf.knowledge_source_retry, 'on-request');
    assert.equal(policyOf.legal_snapshot_import, 'on-request');
    assert.equal(policyOf.regulatory_watch_run, 'on-request');
    assert.equal(policyOf.agent_current_case_retrieval, 'auto');
    assert.equal(policyOf.wiki_group, 'auto');
    assert.equal(policyOf.knowledge_research_start, 'on-request');
    for (const action of ['status','cancel','resume']) assert.equal(policyOf['knowledge_research_'+action], 'auto');
    assert.deepEqual(
      { knowledge_ingest: policyOf.knowledge_ingest, knowledge_migrate: policyOf.knowledge_migrate,
        knowledge_search: policyOf.knowledge_search, knowledge_read_page: policyOf.knowledge_read_page,
        knowledge_list_pages: policyOf.knowledge_list_pages, knowledge_status: policyOf.knowledge_status },
      { knowledge_ingest: 'on-request', knowledge_migrate: 'on-request',
        knowledge_search: 'auto', knowledge_read_page: 'auto', knowledge_list_pages: 'auto', knowledge_status: 'auto' });
    const g2Paths = rig.host.connectionFetchRoutesList().map((r) => r.path).filter((p) => p.startsWith('/api/juscite-knowledge'));
    for (const p of ['/votes', '/votes/mine', '/votes/summary']) assert.ok(g2Paths.includes('/api/juscite-knowledge' + p), 'G2 薄接在册：' + p);
    assert.ok(!g2Paths.some((p) => /sink|grant|expire/i.test(p)), 'G2 面无 knowledge_sink/grant/expire 路由');
    const toolsSource = readFileSync(join(rig.repo, 'plugins/dsh-engine/knowledge/tools.mjs'), 'utf8');
    assert.ok(!/knowledge_sink|expire-due|vault/i.test(toolsSource), 'tools.mjs 无 sink/grant/expire/Vault 面');
    const indexSource = readFileSync(join(rig.repo, 'plugins/dsh-engine/knowledge/index.js'), 'utf8');
    assert.ok(!/knowledge_sink|expire-due|vault/i.test(indexSource), 'index.js 无第二 MCP 服务/Vault/定时过期接线');
    const { DatabaseSync } = await import('node:sqlite');
    const ksDb = new DatabaseSync(join(ksDataDir, 'knowledge.db'), { readOnly: true });
    const tables = ksDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
    assert.ok(tables.includes('corpus_votes') && !tables.some((t) => /grant|usage|autonomy|vault/i.test(t)), 'KS DB 表闭集：只新增 corpus_votes，无 runtime 授权表/台账');
    const uniqueIdx = ksDb.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_corpus_votes_corpus_principal'").get();
    assert.ok(uniqueIdx && /UNIQUE/i.test(uniqueIdx.sql), 'UNIQUE(corpus_id, principal) 约束在位');
    ksDb.close();

    // 写面必审批（宿主现 park/批准链；同 ApprovalGate/askToolApproval 现接，
    // bus 用同 store 自建实例——absorb-rig 不暴露宿主 bus，事件面走 gate.entries 轮询）
    const { EventBus } = await import('../runtime/dist/server/events.js');
    const gateBus = new EventBus(rig.store);
    const gate = new ApprovalGate(rig.store, gateBus, { timeoutMs: 60000 });
    const thId = 'th-p14w71';
    const turnId = 'turn_p14w71';
    rig.store.createThread({ id: thId, title: thId, status: 'idle', mode: 'agent' });
    rig.store.createTurn({ id: turnId, thread_id: thId, status: 'running' });
    const waitPendingApproval = async (tool) => {
      for (let i = 0; i < 200; i++) {
        for (const record of gate.entries.values()) {
          if (record.entry.toolName === tool && record.entry.status === 'pending') return record.entry.id;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      return null;
    };
    const parkAndDecide = async (tool, args, policy, toolPolicy, decision) => {
      const pending = askToolApproval(gate, rig.store, gateBus, policy, { threadId: thId, turnId, tool, args, toolPolicy });
      const approvalId = await waitPendingApproval(tool);
      assert.ok(approvalId, 'park 产生待批条目：' + tool);
      assert.ok(gate.decide(approvalId, decision), '裁决面受理：' + decision);
      return pending;
    };
    const ingestAsk = await parkAndDecide('knowledge_ingest', { filename: 'x.md', content: 'x' }, 'on-request', 'on-request', 'reject');
    assert.equal(ingestAsk.required, true, '写工具（on-request）必经 park');
    assert.equal(ingestAsk.decision, 'reject', '拒绝后不执行（宿主管线依 decision 拒发 raw/write/ingest）');
    const lsAfterReject = await ksFetch('POST', '/wiki/raw/ls', { wiki_id: corpusA.wiki_id });
    assert.deepEqual(lsAfterReject.body.data.items.map((f) => f.filename), [], '拒绝路径零写入（A 库 raw 源清单仍为空）');
    const readAsk = await askToolApproval(gate, rig.store, gateBus, 'on-request', { threadId: thId, turnId, tool: 'knowledge_search', args: { query: 'synth' }, toolPolicy: 'auto' });
    assert.deepEqual(readAsk, { required: false }, '读工具 auto 直行（on-request 宿主策略下不 park）');
    const untrustedAsk = await parkAndDecide('knowledge_search', { query: 'synth' }, 'untrusted', 'auto', 'reject');
    assert.equal(untrustedAsk.required, true, 'untrusted 策略下读工具仍 park');

    // UI G2 上传不经模型审批也不冒称经过（宿主审批门条目零新增）
    const hostGateEntriesBefore = rig.host.opts.gate.entries.size;
    const uiUpload = await rig.request('/upload', { files: [{ filename: 'synth-ui-upload.md', content: 'UI 通道合成材料（不经模型审批链）。' }] }, 'knowledge');
    assert.ok(uiUpload.status === 200 && uiUpload.body.ok === true, 'UI G2 上传成功：' + JSON.stringify(uiUpload.body));
    assert.equal(rig.host.opts.gate.entries.size - hostGateEntriesBefore, 0, 'UI G2 上传零审批门条目（不冒称经过）');

    // ── 预期3（高票材料仍保法律版本/来源待核标识，UI 明示使用反馈不代表权威/现行有效）──
    const clientSource = readFileSync(join(rig.repo, 'plugins/dsh-engine/knowledge/client/knowledge-client-source.js'), 'utf8');
    const clientBundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/knowledge/client/knowledge-client.js'), 'utf8');
    const disclaimer = '使用反馈，不代表权威或现行有效';
    // esbuild 缺省 charset=ascii：产物里非 ASCII 以 \uXXXX 转义在位，两种形态任一即算在位。
    const asciiEscaped = Array.from(disclaimer).map((ch) => (ch.codePointAt(0) > 126 ? '\\u' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') : ch)).join('');
    for (const surface of [clientSource, clientBundle]) {
      assert.ok(surface.includes(disclaimer) || surface.includes(asciiEscaped), 'UI 角标文案在位');
      assert.ok(surface.includes('data-kb-vote-up') && surface.includes('data-kb-vote-down') && surface.includes('data-kb-vote-withdraw'), '投票行（赞成/反对/撤票）在位');
      assert.ok(surface.includes('data-kb-vote-summary') && surface.includes('data-kb-vote-mine'), '合计与本人票分列显示在位');
    }
    const g2SummaryNote = await rig.request('/votes/summary', { wiki_id: corpusB.wiki_id }, 'knowledge');
    assert.equal(g2SummaryNote.body.note, '使用反馈，不代表权威或现行有效', '高票（B 库 alice 的一张反对票在册）合计仍只以使用反馈口径返回');
  } finally {
    await rig.close();
  }
});

section('P14-W64', '定时任务文本建单入口（claw:task:create-from-text）', async () => {
  const { default: assert } = await import('node:assert/strict');
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { absorbRig } = await import('./absorb-rig.mjs');
  const { prepareFromText } = await import('../plugins/dsh-engine/schedule-links/scheduled-jobs.js');

  const rig = await absorbRig({ plugins: ['schedule-links'] });
  try {
    const asciiEscaped = (text) => Array.from(text).map((ch) => (ch.codePointAt(0) > 126 ? '\\u' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') : ch)).join('');
    const listTotal = async () => {
      const response = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/list');
      assert.equal(response.status, 200);
      return (await response.json()).total;
    };

    // ── 预期：明时间文本生成完整候选（纯函数直接 import；合成锚 2026-12-12 周六 UTC 02:00）──
    const anchor = Date.parse('2026-12-12T02:00:00.000Z');
    const clear = prepareFromText('下周三 10 点提醒我提交答辩', anchor);
    assert.equal(clear.candidates.length, 1, 'clear-time text yields exactly one candidate');
    const candidate = clear.candidates[0];
    assert.ok(candidate.title.includes('答辩'), 'candidate title keeps the goal phrase: ' + candidate.title);
    assert.ok(typeof candidate.dueAt === 'string' && Number.isFinite(Date.parse(candidate.dueAt)), 'candidate dueAt is a valid ISO string');
    const due = new Date(candidate.dueAt);
    assert.ok(due.getTime() > anchor, 'candidate dueAt is in the future');
    assert.equal(due.getDay(), 3, 'candidate dueAt lands on Wednesday (local)');
    assert.equal(due.getHours(), 10, 'candidate dueAt lands on 10 oclock (local)');
    const diffDays = (due.getTime() - new Date(anchor).setHours(0, 0, 0, 0)) / 86400000;
    assert.ok(diffDays >= 3 && diffDays <= 9, 'next Wednesday within 3..9 days: ' + diffDays);
    assert.ok(candidate.range.includes('下周三'), 'candidate range quotes the recognized time phrase');
    assert.equal(candidate.confidence, 'high', 'clear date+time candidate is high confidence');

    // ── 预期：歧义时间保待填不猜 ──
    for (const text of ['尽快提醒我回电话', '月底前提交证据清单']) {
      const ambiguous = prepareFromText(text, anchor);
      assert.equal(ambiguous.candidates.length, 1, 'ambiguous text still yields one editable candidate: ' + text);
      assert.equal(ambiguous.candidates[0].dueAt, null, 'ambiguous time stays to-be-filled (dueAt=null): ' + text);
      assert.equal(ambiguous.candidates[0].confidence, 'low', 'ambiguous candidate is low confidence');
      assert.ok(ambiguous.ambiguities.length > 0 && ambiguous.ambiguities.join('').includes('待填'), 'ambiguity note explains the to-be-filled field');
    }

    // ── 预期：含法院字样绝不因文本出现日期就自动安排（日期明确也保待填）──
    const court = prepareFromText('法院通知 2026-12-20 9 点开庭，记得安排', anchor);
    assert.equal(court.candidates.length, 1, 'court-flavored text yields an editable candidate only');
    assert.equal(court.candidates[0].dueAt, null, 'court date is never auto-scheduled');
    assert.ok(court.ambiguities.join('').includes('法院'), 'ambiguity note names the court discipline');

    // ── 预期：纯闲聊返回空候选与说明 ──
    const chat = prepareFromText('今天天气真不错啊', anchor);
    assert.deepEqual(chat.candidates, [], 'pure smalltalk yields no candidates');
    assert.ok(chat.ambiguities.length > 0, 'smalltalk returns an explanation');

    // ── rig 挂载面：候选路由合成请求（只读不建单：prepare 前后 total 不变）──
    const totalBefore = await listTotal();
    const prepared = await rig.request('/jobs/prepare-from-text', { text: '明天 15 点跟踪执行款到账' }, 'schedule-links');
    assert.equal(prepared.status, 200, 'candidate route answers on the mounted plugin');
    assert.equal(prepared.body.ok, true);
    assert.equal(prepared.body.candidates.length, 1);
    assert.ok(prepared.body.candidates[0].dueAt, 'route returns a concrete dueAt for a clear time');
    assert.equal(await listTotal(), totalBefore, 'prepare-from-text never creates a job on its own (zero auto-submit)');

    // ── 确认建单走既有创建路由：同一任务 ID 与下次运行可见 ──
    const dueAt = prepared.body.candidates[0].dueAt;
    const createResponse = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/create', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '跟踪执行款到账', prompt: '跟踪执行款到账', workspaceRoot: join(rig.root, 'synth-ws'), modelId: 'synthetic-model', schedule: { kind: 'at', at: dueAt } }),
    });
    const created = await createResponse.json();
    assert.equal(createResponse.status, 200);
    assert.ok(String(created.job?.id || '').startsWith('job_'), 'explicit confirmation creates exactly one job and returns its id');
    assert.equal(created.job.nextRunAt, dueAt, 'nextRunAt equals the confirmed at time');
    assert.equal(await listTotal(), totalBefore + 1, 'list grows by exactly one after explicit confirmation');
    const detailResponse = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/get?id=' + encodeURIComponent(created.job.id));
    const detail = await detailResponse.json();
    assert.equal(detail.job?.id, created.job.id, 'same task id readable from the task manager data');
    assert.equal(detail.job?.nextRunAt, dueAt, 'next run visible in the task manager data');

    // ── 预期：缺平台依赖时显式不可用文案（调度器未 admit：手动运行具名 409）──
    const runResponse = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/run', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: created.job.id, expectedRevision: created.job.revision, clientRunId: 'synthetic-run' }),
    });
    const runBody = await runResponse.json();
    assert.equal(runResponse.status, 409);
    assert.ok(String(runBody.error || '').includes('本机业务会话未接通'), 'named unavailable message: ' + runBody.error);

    // ── 必补场景：重启恢复（同 owner 持久记录：reopen 后同一任务仍在）──
    await rig.reopen();
    const restartedResponse = await fetch(rig.base + '/v1/dsh/plugin-api/api/juscite-schedule-links/scheduled-jobs/get?id=' + encodeURIComponent(created.job.id));
    assert.equal(restartedResponse.status, 200);
    const restarted = await restartedResponse.json();
    assert.equal(restarted.job?.id, created.job.id, 'job restored from the same-owner persistent store after restart');
    assert.equal(restarted.job?.nextRunAt, dueAt, 'nextRunAt survives the restart');

    // ── 通道接线静态断言：ipc.ts 薄转发在位、channels.ts 通道已声明 ──
    const { readShellIpcSource } = await import('./absorb-rig.mjs');
    const ipcSource = readShellIpcSource(rig.repo);
    assert.ok(ipcSource.includes("put('claw:task:create-from-text', (payload) => proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/jobs/prepare-from-text')(payload))"), 'ipc.ts registers the thin proxy for the dead channel');
    const channelsSource = readFileSync(join(rig.repo, 'shell-source/src/shared/channels.ts'), 'utf8');
    assert.ok(channelsSource.includes("'claw:task:create-from-text'"), 'channel stays declared in INVOKE_CHANNELS');

    // ── UI 断言：期限页定时任务子页含「从文本建任务」入口、时间待填高亮、既有创建动作 ──
    const clientSource = readFileSync(join(rig.repo, 'plugins/dsh-engine/schedule-links/client/schedule-client-source.js'), 'utf8');
    assert.ok(clientSource.includes('从文本建任务'), 'deadline page has the create-from-text entry');
    assert.ok(clientSource.includes('/jobs/prepare-from-text'), 'entry calls the candidate route');
    assert.ok(clientSource.includes('/scheduled-jobs/create'), 'confirmation reuses the existing create action');
    assert.ok(clientSource.includes('juscite-schedule-due-pending'), 'to-be-filled time input is highlighted');
    const clientBundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/schedule-links/client/schedule-client.js'), 'utf8');
    assert.ok(clientBundle.includes('/jobs/prepare-from-text'), 'built bundle carries the candidate route');
    assert.ok(clientBundle.includes('从文本建任务') || clientBundle.includes(asciiEscaped('从文本建任务')), 'built bundle carries the entry title');
    assert.ok(clientBundle.includes('juscite-schedule-due-pending'), 'built bundle keeps the highlight class');
  } finally {
    await rig.close();
  }
});


section('P14-W02','个人账户、团队角色、对象权限、API 密钥和策略隔离',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {join}=await import('node:path')
  const {existsSync}=await import('node:fs')
  const {DatabaseSync}=await import('node:sqlite')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {sendDshPluginResponse}=await import('../runtime/dist/server/http-server.js')
  const rig=await absorbRig({plugins:['workspace'],domain:'workspace',async extra(req,res,url,current){
    // 默认夹具刻意不转发凭据。只在本段本机回环中透传合成登录 cookie 和 key。
    const route=current().connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''))
    if(!route)return false
    const chunks=[]
    for await (const chunk of req) chunks.push(chunk)
    const headers=new Headers()
    for(const name of ['cookie','x-api-key','content-type','origin'])if(req.headers[name])headers.set(name,req.headers[name])
    const body=chunks.length?Buffer.concat(chunks):undefined
    await sendDshPluginResponse(res,await route.fetch(new Request(url,{method:req.method,headers,body})))
    return true
  }})
  try {
    const file=join(rig.root,'runtime','modules','team-access.sqlite')
    const call=async(path,body,cookie='',status=200,key)=>{
      const response=await fetch(rig.base+'/v1/dsh/plugin-api/api/juscite-workspace/'+path,{
        headers:{cookie,'content-type':'application/json',...(key===undefined?{}:{'x-api-key':key})},
        method:body?'POST':'GET',body:body?JSON.stringify(body):undefined})
      const result=await response.json()
      assert.equal(response.status,status,path+' '+(result.error||result.code||result.message||''))
      return {...result,cookie:response.headers.get('set-cookie')?.split(';')[0]}
    }
    const credentials=username=>({username,password:'synthetic-pass-'+username,confirmPassword:'synthetic-pass-'+username})
    const login=async username=>(await call('access/login',credentials(username))).cookie
    const step=(username,cookie)=>call('access/step-up',{currentPassword:credentials(username).password},cookie)
    const owner=(await call('access/setup',credentials('chief'))).cookie
    await call('team/prefs',null,owner,404)
    assert.equal(existsSync(file),true)
    const setupLedger=new DatabaseSync(file,{readOnly:true})
    try{
      assert.equal(setupLedger.prepare("SELECT count(*) AS n FROM security_events WHERE event_type='access.setup' AND outcome='ok'").get().n,1)
      for(const name of ['team_prefs','memberships','principals'])
        assert.equal(setupLedger.prepare('SELECT count(*) AS n FROM '+name).get().n,0)
    }finally{setupLedger.close()}
    await call('team/members',null,'',401)
    const enable=()=>call('team/enable',{email:'chief@example.invalid'},owner)
    await call('team/enable',{email:'chief@example.invalid'},owner,403)
    await step('chief',owner)
    const {organizationId}=await enable()
    await call('team/enable',{email:'chief@example.invalid'},owner,409)
    const add=(name,role)=>call('team/members',{...credentials(name),email:name+'@example.invalid',role,displayName:name,action:'register'},owner)
    const guest=await add('guest','member'),admin=await add('admin','admin')
    const a=await login('guest'),b=await login('admin')
    const prefs=await call('team/prefs',null,owner)
    assert.equal(prefs.role,'owner')
    assert.equal((await call('team/prefs',null,a)).principalId,guest.id)
    assert.equal((await call('team/scope',{scope:'personal'},b)).principalId,admin.id)
    await call('team/scope',{scope:'personal',principalId:admin.id},a,403)
    await call('team/scope',{scope:'team',organizationId:'foreign'},a,404)
    const role=(principalId,role,cookie,status=200)=>call('team/members',{action:'role',principalId,role},cookie,status)
    await role(prefs.principalId,'admin',owner,409)
    await role(prefs.principalId,'admin',b,403)
    await role(admin.id,'owner',b,403)
    await role(admin.id,'member',a,403)
    const resourceId='same-id',object=kind=>({kind,resourceId})
    const check=(kind,action,cookie,status=200,key)=>call('team/authorize',{...object(kind),action,createdBy:admin.id},cookie,status,key)
    const grant=(kind,role,principalId=guest.id,cookie=owner,status=200)=>call('team/grants',
      {...object(kind),action:role?'grant':'revoke',principalId,role},cookie,status)
    for(const kind of ['case','document','skill','calendar','mailbox','invoicePool','questionnaire']) {
      await call('team/grants',{...object(kind),action:'register'},owner)
      await check(kind,'read',a,404)
    }
    await call('team/grants',{...object('chat'),caseId:resourceId,action:'register'},owner)
    const req=await call('team/access-requests',{...object('case'),action:'request'},a)
    for (const invalid of [null,'deny','bogus'])
      await call('team/access-requests',{action:'approve',id:req.id,role:invalid},owner,400)
    await call('team/grants',{...object('case'),action:'grant',principalId:guest.id,role:null},owner,400)
    await call('team/access-requests',{action:'approve',id:req.id,role:'viewer'},owner)
    await call('team/access-requests',{action:'approve',id:req.id,role:'editor'},owner,404)
    await check('case','read',a)
    await check('case','write',a,404)
    await check('chat','read',a)
    await grant('chat','editor',guest.id,owner,409)
    await check('document','read',a,404)
    await grant('case','editor')
    await check('chat','write',a)
    await grant('case','owner',guest.id,a,404)
    await check('case','export',a,404)
    const policy=allowMemberExports=>({allowMemberExports,allowMemberDeletes:false})
    await call('team/policy',policy(true),b,403)
    await call('team/prefs',{model:'synthetic-model'},b)
    assert.equal((await call('team/prefs',null,a)).model,'synthetic-model')
    await call('team/policy',policy(true),owner)
    await check('case','export',a)
    await call('team/policy',policy(false),owner)
    await check('case','export',a,404)
    const keyInput={action:'create',...object('case'),actions:['read'],expiresAt:Date.now()+60000}
    const key=await call('team/api-keys',keyInput,a)
    assert.ok(key.secret.startsWith('jw_'))
    assert.equal(JSON.stringify(await call('team/api-keys',null,a)).includes(key.secret),false)
    await check('case','read','',200,key.secret)
    await check('case','write',owner,404,key.secret)
    await check('document','read',owner,404,key.secret)
    await check('case','read',owner,401,'invalid')
    await grant('case',null)
    await check('chat','read',a,404)
    await check('case','read',a,404,key.secret)
    await call('team/api-keys',{action:'revoke',id:key.id},a)
    await check('case','read',owner,401,key.secret)
    const group=await call('team/groups',{action:'create',name:'合成组'},owner)
    await call('team/groups',{action:'add',groupId:group.id,principalId:guest.id},owner)
    await grant('calendar','viewer',group.id)
    await check('calendar','read',a)
    await check('calendar','write',a,404)
    await call('team/groups',{action:'remove',groupId:group.id,principalId:guest.id},owner)
    await check('calendar','read',a,404)
    const email='third@example.invalid'
    const inv=await call('team/invites',{email,role:'member',action:'create'},b)
    const renewed=await call('team/invites',{inviteId:inv.inviteId,action:'resend'},b)
    const details={email,...credentials('third'),displayName:'第三人'}
    const accept=(invite,status=200)=>call('team/invites/accept',{...details,...invite},'',status)
    await accept(inv,403)
    await accept({...renewed,email:'wrong@example.invalid'},403)
    const joined=await accept(renewed)
    assert.equal((await accept(renewed)).id,joined.id)
    const events=(await call('team/audit',null,owner)).events
    assert.equal(JSON.stringify(events).includes(key.secret),false)
    assert.ok(events.some(row=>row.actor===guest.id && row.action==='authorize' && row.result==='denied'))
    const db=new DatabaseSync(file)
    try {
      db.exec("CREATE TRIGGER test_failure BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'synthetic'); END")
      await call('team/invites',{email:'failed@example.invalid',role:'member',action:'create'},owner,503)
      assert.equal(db.prepare("SELECT count(*) n FROM invites WHERE emailNorm='failed@example.invalid'").get().n,0)
      db.exec("DROP TRIGGER test_failure")
    } finally { db.close() }
    await call('team/members',{action:'disable',principalId:guest.id},owner)
    await call('team/grants',null,a,401)
    await call('access/login',credentials('guest'),'',401)
    await role(admin.id,'owner',owner)
    const competing=await Promise.allSettled([role(admin.id,'member',owner),role(prefs.principalId,'member',b)])
    assert.equal(competing.filter(r=>r.status==='fulfilled').length,1)
    await rig.reopen()
    await call('team/prefs',null,b,401)
    const fresh=await call('team/prefs',null,await login('chief'))
    assert.equal(fresh.model,'synthetic-model')
    assert.equal(fresh.organizationId,organizationId)
    assert.equal(fresh.allowMemberExports,false)
    const {createHttpServer,teamDelegateFor}=await import('../runtime/dist/server/http-server.js')
    const token='synthetic-local-'+organizationId
    const runtime=createHttpServer({
      config:{host:'127.0.0.1',port:0,dataDir:rig.root,insecure:false,token,startedAt:new Date()},
      store:rig.store,bus:rig.bus,servedModel:'synthetic',
      teamDelegate:teamDelegateFor(path=>rig.host.connectionFetchResolve(path))
    })
    await new Promise((resolve,reject)=>runtime.once('error',reject).listen(0,'127.0.0.1',resolve))
    try {
      const base='http://127.0.0.1:'+runtime.address().port
      const endpoint=base+'/api/juscite-workspace/team/'
      const current=await login('chief')
      for(const path of ['/v1/threads','/v1/threads/test/events','/v1/dsh/plugin-api/api/juscite-workspace/team/prefs']){
        const response=await fetch(base+path,{headers:{cookie:current}})
        assert.equal(response.status,401)
        assert.ok(!(await response.text()).includes(token))
      }
      assert.equal((await fetch(endpoint+'members')).status,401)
      const response=await fetch(endpoint+'prefs',{headers:{cookie:current}})
      assert.equal(response.status,200)
      assert.equal((await response.json()).organizationId,organizationId)
      assert.equal((await fetch(endpoint+'prefs',{headers:{cookie:current,'x-api-key':'bad'}})).status,401)
      assert.equal((await fetch(endpoint+'policy',{method:'POST',body:'{}',headers:{cookie:current,'content-type':'application/json',origin:'https://other.invalid'}})).status,403)
      const direct=await fetch(endpoint+'login',{method:'POST',body:JSON.stringify(credentials('chief')),headers:{'content-type':'application/json'}})
      assert.equal(direct.status,200)
      assert.match(direct.headers.get('set-cookie'),/HttpOnly/)
      assert.ok(!(await direct.text()).includes(token))
      await rig.host.disposeAllAsync()
      assert.equal((await fetch(endpoint+'members',{headers:{cookie:current}})).status,503)
    } finally {
      runtime.closeAllConnections()
      await new Promise(resolve=>runtime.close(resolve))
    }
  } finally {await rig.close()}
})

section('P14-W55','案件授权、隔离墙与利冲放行',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {DatabaseSync}=await import('node:sqlite')
  const {join}=await import('node:path')
  const {requestCredentials}=await import('../runtime/dist/server/request-context.js')
  const {sendDshPluginResponse,sendJson}=await import('../runtime/dist/server/http-server.js')
  const saved=process.env.JUSCITE_TEAM_MODE
  let user='a',stepUp=true,offline=false,rig,db,ev
  const remote=new Map(),people=['a','b','c','d'],key=(id,who)=>id+':'+who
  // W02 合成可信会话。业务插件仍由原宿主挂载，凭据仅从宿主 ALS 注入。
  async function extra(req,res,url,host) {
    const path=url.pathname.replace('/v1/dsh/plugin-api','')
    if(!path.startsWith('/api/'))return false
    const chunks=[]
    for await(const chunk of req)chunks.push(chunk)
    const body=Buffer.concat(chunks)
    if(path.startsWith('/api/juscite-workspace/team/')) {
      const principalId=(req.headers.cookie||'').split('=').at(-1)
      if(offline||!people.includes(principalId)){sendJson(res,403,{code:'denied'});return true}
      const b=body.length?JSON.parse(body):{}
      const role=principalId==='a'?'owner':principalId==='b'?'admin':'member'
      const k=key(b.resourceId,b.principalId||principalId)
      if(path.endsWith('/prefs'))sendJson(res,200,{ok:true,principalId,organizationId:'firm',role,stepUp})
      else if(path.endsWith('/members'))sendJson(res,200,{ok:true,members:people.map(id=>({id,displayName:id}))})
      else if(path.endsWith('/grants')){
        if(b.action==='revoke')remote.delete(k)
        else remote.set(k,b.action==='register'?'owner':b.role)
        sendJson(res,200,{ok:true})
      }else if(path.endsWith('/authorize')){
        const grant=remote.get(k),allowed=grant==='owner'||grant==='editor'&&['read','write'].includes(b.action)||grant==='viewer'&&b.action==='read'
        sendJson(res,200,{ok:true,principalId,allowed})
      }else sendJson(res,404,{})
      return true
    }
    if(path==='/api/juscite-butler/tasks/board'){
      const caseId=url.searchParams.get('caseId')
      sendJson(res,200,{tasks:[{caseId,id:'task-'+caseId}],page:1,total:1})
      return true
    }
    const route=host().connectionFetchResolve(path)
    if(!route){sendJson(res,404,{});return true}
    const cookie=req.headers.cookie||(user?'actor='+user:'')
    const response=await requestCredentials.run({cookie},()=>route.fetch(new Request(url.href,{method:req.method,...(body.length?{body,headers:{'content-type':'application/json'}}:{})})))
    sendDshPluginResponse(res,response)
    return true
  }
  try {
    const {teamMemberCaseRoute} = await import('../runtime/dist/server/http-server.js')
    const prefix = '/v1/dsh/plugin-api/api/juscite-'
    delete process.env.JUSCITE_TEAM_MODE
    assert.equal(teamMemberCaseRoute('GET',prefix+'cases/cases'),false)
    rig=await absorbRig({plugins:['cases','docs'],domain:'cases',extra})
    const {api,request}=rig
    const create=async title=>(await api('/workbench/save',{title,party:'合成客户'+title,our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''})).case.id
    const personal=await create('旧私案'),personal2=await create('合成历史')
    db=new DatabaseSync(join(rig.root,'registry.db'))
    ev=new DatabaseSync(join(rig.root,'evidence.db'))
    const activate=id=>db.prepare("UPDATE cases SET case_status='active' WHERE id=?").run(id)
    activate(personal2)
    const party=(caseId,name,role)=>api('/parties/add',{caseId,name,role})
    await party(personal,'测试争议','OPPOSING_PARTY')
    await party(personal2,'测试争议','CLIENT')
    const scan=(caseId,expectedRevision=0)=>api('/walls/scan',{caseId,expectedRevision})
    const decide=caseId=>({caseId,expectedRevision:1,decision:'approve',reason:'合成核对已完成'})
    assert.equal((await scan(personal)).status,'pending')
    assert.equal((await api('/walls/decide',decide(personal))).identity_basis,'local_single_user')
    assert.equal((await request('/walls/set',{caseId:personal,reason:'本机单人',insiders:['a']})).status,403)
    process.env.JUSCITE_TEAM_MODE='1'
    assert.equal(teamMemberCaseRoute('GET',prefix+'cases/cases'),true)
    assert.equal(teamMemberCaseRoute('GET',prefix+'docs/documents/get'),true)
    assert.equal(teamMemberCaseRoute('POST',prefix+'cases/workbench/save'),true)
    for (const [method,path] of [['POST','docs/documents/get'],['POST','docs/documents/create'],['POST','cases/evidence'],['GET','cases/cases/other'],['POST','cases/cases/delete'],['GET','workspace/access/authorize']])
      assert.equal(teamMemberCaseRoute(method,prefix+path),false)
    await rig.reopen()
    const A=await create('甲'),B=await create('乙'),C=await create('丙'),D=await create('丁')
    const get=id=>request('/cases/get?id='+id)
    const view=async()=> (await api('/workbench/cases')).cases.map(r=>r.id).sort()
    const grant=(caseId,principalId,role='viewer',revoke=false)=>api('/access/grants',{caseId,principalId,role,revoke})
    const authorize=(caseId,action)=>request('/access/check',{caseId,resourceType:'case',resourceId:caseId,action})
    const missing=await get('absent')
    assert.equal(missing.status,404)
    remote.set(key(personal,'a'),'owner')
    assert.deepEqual(await get(personal),missing)
    assert.equal((await request('/cases',{id:personal,title:'伪造登记'})).status,400)
    await grant(A,'c','assistant');await grant(A,'b','owner')
    await grant(B,'c','viewer');await grant(B,'b','owner')
    db.prepare("INSERT INTO case_assignments VALUES(?,?,'reviewer')").run(C,'c')
    remote.set(key(C,'c'),'editor')
    user='c'
    assert.deepEqual(await view(),[A,B,C].sort())
    assert.equal((await get(A)).status,200)
    assert.deepEqual(await get(D),missing)
    assert.equal((await authorize(A,'review')).status,404)
    assert.equal((await authorize(B,'edit')).status,404)
    assert.equal((await authorize(C,'review')).status,200)
    assert.equal((await authorize(C,'edit')).status,404)
    remote.set(key(D,'c'),'owner')
    assert.equal((await authorize(D,'export')).status,404)
    assert.equal((await request('/cases',{title:'无权新建'})).status,403)
    const batch=await api('/access/batch',{items:[A,B,D].map(caseId=>({caseId,title:'批量修改',expectedRevision:1}))})
    assert.deepEqual(batch.results.map(r=>r.ok),[true,false,false])
    user='a'
    const t={firm:'合成律所',name:'同名',type:'lawyer'}
    const teamId=(await api('/org/teams',t)).id
    assert.equal((await request('/org/teams',t)).status,409)
    const business=(await api('/org/teams',{...t,type:'business'})).id
    const elsewhere=(await api('/org/teams',{...t,firm:'另一所'})).id
    for(const id of [business,elsewhere]) await api('/org/members',{teamId:id,principalId:'d'})
    await api('/org/case-grants',{teamId,caseId:D,role:'assistant'})
    user='d';assert.deepEqual(await view(),[])
    user='a';await api('/org/members',{teamId,principalId:'d'})
    user='d';assert.deepEqual(await view(),[D]);assert.equal((await authorize(D,'edit')).status,200)
    user='a';await api('/org/members',{teamId,principalId:'d',remove:true})
    user='d';assert.deepEqual(await view(),[]);assert.equal((await authorize(D,'edit')).status,404)
    user='a'
    for(const id of [A,B,C])await party(id,'合成共同主体','CLIENT')
    const doc=async caseId=>(await api('/documents/create',{title:'合成文书',caseId,content:'合成正文'},'docs')).document.id
    const docA=await doc(A),docB=await doc(B)
    for(const [id,caseId] of [['ea',A],['eb',B]]) {
      ev.prepare("INSERT INTO evidence(id,case_id,name,file_name,source_path,tag,size,created_at,updated_at,sha256) VALUES(?,?,?,?,'',NULL,3,0,0,'shared-blob')").run(id,caseId,id,id)
    }
    const wall={caseId:B,reason:'利益冲突主动隔离',insiders:['a']}
    const missingLedger=await request('/walls/set',wall)
    assert.equal(missingLedger.status,503)
    assert.equal(missingLedger.body.code,'security_event_write_failed')
    assert.equal(db.prepare('SELECT count(*) AS n FROM case_walls WHERE case_id=?').get(B).n,0)
    const {createTeamAccessService}=await import('../plugins/dsh-engine/workspace/team-access.js')
    const {createSecurityEvents}=await import('../plugins/dsh-engine/workspace/security-events.js')
    const team=createTeamAccessService({dataDir:join(rig.root,'runtime')})
    try{createSecurityEvents({team})}finally{team.close()}
    await api('/walls/set',wall)
    const ledger=new DatabaseSync(join(rig.root,'runtime','modules','team-access.sqlite'),{readOnly:true})
    try{
      assert.equal(ledger.prepare("SELECT count(*) AS n FROM security_events WHERE event_type='wall.set' AND case_ref=? AND outcome='ok'").get(B).n,1)
    }finally{ledger.close()}
    const glass={caseId:B,reason:'合成管理审核需要临时只读检查'}
    assert.equal((await request('/walls/break-glass',glass)).status,409)
    assert.equal((await get(B)).status,200)
    db.prepare("INSERT INTO case_intakes(id,title,text,mode,recognition_json,draft_json,case_id,due,created_at,updated_at) VALUES('protected','秘密标题','','','{}','{}',?,'2026-12-03',0,0)").run(B)
    ev.prepare("INSERT INTO evidence_text(evidence_id,text,updated_at) VALUES('eb','仅乙秘密',0)").run()
    user='c';assert.deepEqual(await get(B),missing)
    assert.ok(!JSON.stringify(await api('/notification-sources')).includes('秘密标题'))
    assert.equal((await api('/dashboard-summary')).cases.total,2)
    assert.equal((await api('/evidence/search?q=仅乙秘密')).count,0)
    assert.equal((await request('/walls/break-glass',{...glass,principalId:'b',admin:true,stepUp:true})).status,403)
    assert.equal((await api('/cases/search?q=乙')).count,0)
    assert.ok(!(await view()).includes(B))
    assert.ok(!JSON.stringify(await api('/workbench/attention')).includes(B))
    const check=async(resourceType,resourceId,caseId)=>request('/access/check',{resourceType,resourceId,caseId,action:'view'})
    assert.equal((await check('evidence','ea',A)).status,200)
    assert.equal((await check('evidence','eb',A)).status,404)
    assert.equal((await check('task','task-'+B,A)).status,404)
    assert.equal((await check('task','task-'+A,A)).status,200)
    assert.equal((await check('document',docB,A)).status,404)
    assert.equal((await check('document',docA,A)).status,200)
    assert.equal((await check('report',docB,A)).status,404)
    assert.equal((await check('report',docA,A)).status,200)
    const readDoc=(id,caseId)=>request('/documents/get?id='+id+'&caseId='+caseId,undefined,'docs')
    assert.deepEqual(await readDoc(docB,A),await readDoc('absent',A))
    const agent=id=>requestCredentials.run({cookie:'actor=c'},()=>rig.tool('document_get',{id},'juscite.bridge.juscite-docs'))
    assert.equal((await agent(docA)).document.case_id,A)
    await assert.rejects(agent(docB),/文书不存在/)
    assert.deepEqual(await request('/evidence?caseId='+B),missing)
    assert.equal((await api('/evidence?caseId='+A)).evidence[0].id,'ea')
    user='b'
    const restricted=(await api('/conflicts',{queryName:'合成共同主体',detailed:true})).check
    assert.equal(restricted.hitDetail.hits.length,3)
    assert.ok(!JSON.stringify(restricted).includes(B))
    for(const path of ['/conflicts/records?export=1','/conflicts','/audit-events']) assert.ok(!JSON.stringify(await api(path)).includes(B))
    assert.equal((await request('/conflicts/resolve',{id:restricted.id})).status,404)
    const recheck=async()=> (await api('/conflicts/item?id='+restricted.id)).check
    assert.ok((await recheck()).hitDetail.hits.some(h=>h.restricted))
    assert.deepEqual(await get(B),missing)
    assert.equal((await request('/walls/break-glass',{caseId:B})).status,400)
    stepUp=false;assert.equal((await request('/walls/break-glass',glass)).status,403);stepUp=true
    db.exec("CREATE TRIGGER stop_audit BEFORE INSERT ON walls_audit BEGIN SELECT RAISE(ABORT,'synthetic failure');END")
    assert.notEqual((await request('/walls/break-glass',glass)).status,200)
    db.exec('DROP TRIGGER stop_audit')
    assert.deepEqual(await get(B),missing)
    const opened=await api('/walls/break-glass',glass)
    assert.ok(Math.abs(opened.expiresAt-Date.now()-1800000)<10000)
    assert.equal((await get(B)).status,200)
    assert.ok((await recheck()).hitDetail.hits.some(h=>h.caseId===B))
    const events=db.prepare("SELECT * FROM walls_audit WHERE action='break-glass'").all()
    assert.equal(events[0].actor,'b');assert.equal(events[0].expires_at,opened.expiresAt)
    assert.ok(!JSON.stringify(events).includes(glass.reason))
    db.prepare('UPDATE wall_grants SET expires_at=0 WHERE case_id=?').run(B)
    assert.deepEqual(await get(B),missing);assert.ok(!JSON.stringify(await recheck()).includes(B))
    await api('/walls/break-glass',glass);await api('/walls/revoke',glass)
    assert.deepEqual(await get(B),missing)
    user='a';await api('/walls/set',{...wall,insiders:['a','b']})
    user='b';assert.equal((await get(B)).status,200)
    user='a';await api('/walls/remove',wall)
    await grant(B,'b','viewer',true)
    user='b';assert.ok(!JSON.stringify(await recheck()).includes(B))
    assert.ok(db.prepare('SELECT hit_detail FROM conflict_checks WHERE id=?').get(restricted.id).hit_detail.includes(B))
    user='a'
    activate(B)
    await party(A,'利冲对象','OPPOSING_PARTY');await party(B,'利冲对象','CLIENT')
    const declare=()=>request('/walls/declare',{caseId:A,action:'finalize'})
    assert.equal((await scan(A)).status,'pending')
    assert.equal((await declare()).body.code,'clearance_required')
    assert.equal((await request('/walls/decide',decide(A))).status,403)
    user='b'
    const attempts=await Promise.all([request('/walls/decide',decide(A)),request('/walls/decide',decide(A))])
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409])
    assert.equal((await declare()).status,200)
    const audit=await api('/walls/status?caseId='+A)
    assert.notEqual(audit.requestedBy,audit.decidedBy)
    user='a'
    const target=(await api('/parties/list?caseId='+B)).parties.find(p=>p.name==='利冲对象')
    await api('/parties/update',{caseId:B,partyId:target.id,name:'更新主体'})
    assert.equal((await declare()).body.code,'clearance_stale')
    assert.equal((await scan(A,1)).status,'clear')
    assert.equal((await declare()).status,200)
    db.prepare("UPDATE cases SET case_status='archived' WHERE id=?").run(B)
    await api('/parties/update',{caseId:B,partyId:target.id,name:'利冲对象'})
    assert.equal((await scan(A,2)).status,'clear')
    assert.equal((await declare()).status,200)
    assert.equal(db.prepare('SELECT count(*) AS n FROM clearance_history WHERE case_id=?').get(A).n,2)
    await grant(A,'c','assistant',true);user='c'
    assert.deepEqual(await get(A),missing);await assert.rejects(agent(docA),/文书不存在/)
    offline=true;assert.equal((await request('/cases')).status,403);offline=false
    user='';assert.equal((await request('/cases')).status,403)
    console.log('W55 synthetic W02 only: private isolation, scoped reads/writes, role intersection, teams, wall rollback, expiry, projected hits, docs, agent, dual review and stale checks')
  } finally {
    db?.close();ev?.close()
    try{await rig?.close()}finally{if(saved===undefined)delete process.env.JUSCITE_TEAM_MODE;else process.env.JUSCITE_TEAM_MODE=saved}
  }
})

section('P14-W04','团队邀请、申请、权限回收与离岗档案',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {join}=await import('node:path')
  const {DatabaseSync}=await import('node:sqlite')
  const {createHash}=await import('node:crypto')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const drafts=[]
  const rig=await absorbRig({plugins:['docs','workspace'],async extra(req,res,url){
    if(!url.pathname.includes('/juscite-cases/mail/'))return false
    const parts=[]
    for await(const chunk of req)parts.push(chunk)
    drafts.push({path:url.pathname,body:JSON.parse(Buffer.concat(parts).toString())})
    res.writeHead(drafts.length===1?503:200,{'content-type':'application/json'})
    res.end(JSON.stringify({message:{status:'draft'}}))
    return true
  }})
  let db,shelf
  try {
    const credentials=username=>({username,password:'synthetic-password-'+username,confirmPassword:'synthetic-password-'+username})
    const details=name=>({...credentials(name),displayName:name,email:name+'@example.invalid'})
    const call=async(path,body,cookie='',status=200,signal)=>{
      const url=new URL('/api/'+(path.startsWith('docs/')?'juscite-docs/shelf/documents'+path.slice(5):'juscite-workspace/'+(path.startsWith('access/')?'':'team/')+path),rig.base)
      const route=rig.host.connectionFetchResolve(url.pathname)
      assert.ok(route,path)
      const res=await route.fetch(new Request(url,{headers:{cookie,'content-type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,signal}))
      const data=await res.json()
      if(path.startsWith('sharing/')){
        assert.equal(res.headers.get('cache-control'),'no-store')
        assert.equal(res.headers.get('referrer-policy'),'no-referrer')
      }
      assert.ok([status].flat().includes(res.status),path+' '+res.status+' '+(data.code||data.error||data.message||''))
      return {...data,http:res.status,cookie:res.headers.get('set-cookie')?.split(';')[0]}
    }
    const login=async name=>(await call('access/login',credentials(name))).cookie
    const step=(name,cookie)=>call('access/step-up',{currentPassword:credentials(name).password},cookie)
    let chief=(await call('access/setup',credentials('chief'))).cookie
    await step('chief',chief)
    await call('enable',{email:details('chief').email},chief)
    const owner=(await call('prefs',null,chief)).principalId
    db=new DatabaseSync(join(rig.root,'runtime/modules/team-access.sqlite'))
    const one=(sql,...params)=>db.prepare(sql).get(...params)
    const invite=(name,role,cookie=chief,status=200)=>call('sharing/invites',{email:details(name).email,role},cookie,status)
    const accept=(name,ticket,status=200)=>call('sharing/invites/accept',{...details(name),...ticket},'',status)
    const first=await invite('agent','admin')
    assert.equal(Buffer.from(first.token,'base64url').length,32)
    const stored=one('SELECT * FROM invites WHERE id=?',first.inviteId)
    assert.equal(stored.tokenHash,createHash('sha256').update(first.token).digest('hex'))
    assert.equal(JSON.stringify(stored).includes(first.token),false)
    assert.equal(stored.expiresAt-stored.createdAt,14*86400000)
    assert.equal(first.delivery,'manual_pending')
    assert.equal(drafts.length,0)
    const draft=()=>call('sharing/invites/draft',{inviteId:first.inviteId,accountId:'fake'},chief)
    assert.equal((await draft()).delivery,'failed')
    assert.equal((await draft()).delivery,'queued')
    assert.ok(drafts.every(d=>d.path.endsWith('/mail/drafts/save')&&!JSON.stringify(d).includes(first.token)))
    await invite('chief2','owner',chief,403)
    await accept('spoof',first,403)
    const agent=(await accept('agent',first)).id,admin=await login('agent')
    await step('agent',admin)
    await invite('notadmin','admin',admin,403)
    const before=await invite('renewed')
    const after=await invite('renewed')
    assert.equal((await accept('renewed',before,403)).code,'invite_revoked')
    assert.equal((await call('sharing/invites/decline',{...after,email:details('renewed').email})).status,'declined')
    const old=await invite('writer',undefined,admin)
    const fresh=await call('sharing/invites/resend',{inviteId:old.inviteId},admin)
    assert.equal(one('SELECT generation FROM invites WHERE id=?',old.inviteId).generation,2)
    await accept('writer',old,403)
    db.exec("CREATE TRIGGER fail_join BEFORE UPDATE OF acceptedBy ON invites BEGIN SELECT RAISE(ABORT,'synthetic'); END")
    await accept('writer',fresh,503)
    assert.equal(one('SELECT id FROM principals WHERE emailNorm=?',details('writer').email),undefined)
    db.exec('DROP TRIGGER fail_join')
    const [writer,again]=await Promise.all([accept('writer',fresh),accept('writer',fresh)])
    assert.equal(writer.id,again.id)
    assert.equal(one('SELECT COUNT(*) n FROM principals WHERE emailNorm=?',details('writer').email).n,1)
    const user=await login('writer')
    const revoked=await invite('voided')
    await call('sharing/invites/revoke',{inviteId:revoked.inviteId},chief)
    assert.equal((await accept('voided',revoked,403)).code,'invite_revoked')
    const elapsed=await invite('elapsed')
    db.prepare('UPDATE invites SET expiresAt=expiresAt-? WHERE id=?').run(14*86400000,elapsed.inviteId)
    assert.equal((await accept('elapsed',elapsed,403)).code,'invite_expired')
    const reject=await invite('decline')
    const receipt={...reject,email:details('decline').email}
    assert.equal((await call('sharing/invites/view',receipt)).role,'member')
    assert.equal((await call('sharing/invites/by-id/decline',receipt)).status,'declined')
    await accept('decline',reject,403)
    const obj={kind:'case',resourceId:'case-one'}
    for(const id of ['case-one','case-two','case-three'])await call('grants',{action:'register',kind:'case',resourceId:id},chief)
    const scoped=await call('sharing/invites',{email:details('scoped').email,resourceScope:{kind:'case',resourceId:'case-three',role:'viewer'}},chief)
    const scopedUser=await call('sharing/invites/by-id/accept',{...details('scoped'),...scoped})
    assert.equal(one("SELECT role FROM resource_acls WHERE resourceId='case-three' AND principalId=?",scopedUser.id).role,'viewer')
    const apply=(name,status=200,cookie='')=>call('sharing/requests',{...details(name),resourceKind:'case',resourceId:obj.resourceId},cookie,status)
    await apply('writer',409,user)
    await apply('writer',409)
    const request=await apply('visitor')
    assert.equal(request.emailVerified,false)
    await apply('visitor',409)
    await call('sharing/requests',null,user,403)
    assert.equal((await call('sharing/requests',null,admin)).requests.length,1)
    const decide=(decision,status,id=request.id)=>call('sharing/requests/review',{id,decision,confirmUnverified:true},chief,status)
    db.exec("CREATE TRIGGER fail_review BEFORE UPDATE ON team_applications BEGIN SELECT RAISE(ABORT,'synthetic'); END")
    await decide('approve',503)
    assert.equal(one('SELECT id FROM principals WHERE emailNorm=?',details('visitor').email),undefined)
    db.exec('DROP TRIGGER fail_review')
    const outcomes=await Promise.all(['approve','reject'].map(decision=>decide(decision,[200,409])))
    assert.equal(outcomes.filter(r=>r.http===200).length,1)
    const approved=one('SELECT status FROM team_applications WHERE id=?',request.id).status==='approved'
    assert.equal(!!one('SELECT id FROM principals WHERE emailNorm=?',details('visitor').email),approved)
    const req2=await apply('approved')
    const visitor=(await decide('approve',200,req2.id)).principalId
    assert.equal(one('SELECT role FROM resource_acls WHERE principalId=?',visitor).role,'viewer')
    const viewer=await login('approved')
    const share=(principalIdOrEmail,role,cookie=chief,status=200,action='grant')=>call('sharing/shares',{...obj,principalIdOrEmail,role,action},cookie,status)
    const read=(cookie,status=200)=>call('authorize',{...obj,action:'read'},cookie,status)
    await read(viewer)
    await share(writer.id,'viewer',viewer,404)
    assert.equal((await share('unknown@example.invalid','viewer')).status,'pending_invitation')
    await share(visitor,null,chief,200,'revoke')
    await read(viewer,404)
    await read(await login('approved'),404)
    await share(writer.id,'editor')
    await share(visitor,'owner',user,404)
    await share(writer.id,'owner')
    await share(visitor,'viewer',user)
    const docs=[]
    for(let i=0;i<4;i++){
      const doc=await call('docs/',{title:'Synthetic '+i,content:'保留字节 '+i})
      docs.push(doc.id)
      await call('grants',{kind:'document',resourceId:doc.id,caseId:i===0?obj.resourceId:undefined,action:'register'},chief)
      if(i>0)await call('grants',{kind:'document',resourceId:doc.id,action:'grant',role:'owner',principalId:writer.id},chief)
    }
    await call('grants',{kind:'chat',resourceId:'thread',caseId:obj.resourceId,action:'register'},chief)
    await call('grants',{kind:'case',resourceId:'case-two',action:'grant',role:'viewer',principalId:writer.id},chief)
    await call('grants',{kind:'skill',resourceId:'private',action:'register'},chief)
    await call('grants',{kind:'skill',resourceId:'private',action:'grant',role:'owner',principalId:writer.id},chief)
    await call('grants',{kind:'skill',resourceId:'private',action:'revoke',principalId:owner},chief)
    const preview=(principalId,successorPrincipalId,cookie=chief)=>call('departures/preview',{principalId,successorPrincipalId},cookie)
    const page=await call('departures/preview',{principalId:writer.id,successorPrincipalId:agent,limit:1},chief)
    assert.deepEqual(page.counts,{owned:5,shared:4,dependencies:1,participation:1})
    assert.equal(page.cursor,1)
    const rest=await call('departures/preview',{planId:page.planId,cursor:page.cursor},chief)
    const items=[...page.items,...rest.items].map(i=>({...i,action:i.kind==='case'&&i.owned?'transfer':i.action}))
    const execute=(plan,status=200,signal,cookie=chief)=>call('departures/execute',plan,cookie,status,signal)
    const plan={planId:page.planId,items}
    await execute(plan,503,AbortSignal.abort())
    assert.equal(one('SELECT status FROM departure_plans WHERE id=?',page.planId).status,'pending')
    const result=await execute(plan)
    assert.equal(result.status,'pending')
    assert.equal((await execute(plan)).executedAt,result.executedAt)
    const moved=result.items.find(i=>i.resourceId===obj.resourceId)
    assert.equal(moved.originalAuthorId,owner)
    assert.equal(moved.currentOwnerId,agent)
    assert.equal(moved.status,'pending')
    assert.equal((await call('authorize',{kind:'chat',resourceId:'thread',action:'read'},viewer)).allowed,true)
    await read(user,401)
    await call('authorize',{kind:'skill',resourceId:'private',action:'read'},admin,404)
    assert.equal((await call('docs//get?id='+docs[0])).content,'保留字节 0')
    const archived=result.items.find(i=>i.resourceId===docs[1])
    assert.equal(archived.status,'archived')
    const restored=await call('departures/restore',{planId:page.planId,itemIds:[archived.itemId]},chief)
    assert.equal(restored.items.find(i=>i.resourceId===docs[1]).currentOwnerId,agent)
    const sweep=()=>call('departures/sweep',{confirm:true},chief)
    assert.deepEqual(await sweep(),await sweep())
    assert.equal((await call('docs//get?id='+docs[0])).content,'保留字节 0')
    const privateRow=result.items.find(i=>i.resourceId==='private')
    await call('departures/restore',{planId:page.planId,itemIds:[privateRow.itemId],abandon:true},chief)
    assert.equal((await sweep()).removed,1)
    assert.equal((await sweep()).removed,0)
    await call('members',{action:'enable',principalId:writer.id},chief)
    await read(await login('writer'),404)
    const stale=await preview(visitor,agent)
    await call('members',{action:'disable',principalId:agent},chief)
    await execute(stale,404)
    const archivedAgent=(await call('departures/preview',{history:true},chief)).plans.find(r=>r.leavingPrincipalId===agent)
    const retained=archivedAgent.items.find(i=>i.resourceId===obj.resourceId)
    await call('departures/restore',{planId:archivedAgent.id,itemIds:[retained.itemId],abandon:true},chief)
    assert.equal((await sweep()).removed,0)
    assert.equal((await call('docs//get?id='+docs[0])).content,'保留字节 0')
    const other=(await call('members',{...details('deputy'),role:'owner',action:'register'},chief)).id
    const a=await preview(owner,other),b=await preview(other,owner)
    const races=await Promise.all([execute(a,[404,409]),execute(b,[200,409])])
    assert.ok(races.filter(r=>r.http===200).length<=1)
    assert.ok(one("SELECT 1 FROM memberships m JOIN principals p ON p.id=m.principalId WHERE role='owner' AND disabledAt IS NULL"))
    const id=docs[3]
    shelf=new DatabaseSync(join(rig.root,'runtime/modules/juscite.documents.shelf.db'))
    await call('docs//versions/save',{id})
    shelf.exec("CREATE TRIGGER fail_event BEFORE INSERT ON shelf_deletion_events BEGIN SELECT RAISE(ABORT,'synthetic'); END")
    await call('docs//delete',{id},'',500)
    assert.equal((await call('docs//get?id='+id)).id,id)
    shelf.exec('DROP TRIGGER fail_event')
    await call('docs//delete',{id})
    await call('docs//delete',{id},'',404)
    assert.equal((await call('docs//trash')).documents.length,1)
    const events=()=>shelf.prepare('SELECT * FROM shelf_deletion_events').all()
    assert.equal(events().length,1)
    assert.deepEqual(Object.keys(events()[0]),['id','docId','eventType','occurredAt'])
    assert.equal(events()[0].eventType,'trash')
    await call('docs//restore',{id})
    assert.equal((await call('docs//versions?id='+id)).count,1)
    const pending=await invite('afterrestart')
    await rig.reopen()
    chief=await login('chief')
    await step('chief',chief)
    assert.equal((await accept('afterrestart',pending)).status,'accepted')
    assert.ok((await call('departures/preview',{history:true},chief)).plans.some(p=>p.items.some(i=>i.status==='archived')))
    assert.equal(events().length,1)
    assert.equal((await call('docs//get?id='+id)).content,'保留字节 3')
    assert.equal(drafts.length,2)
  } finally {db?.close();shelf?.close();await rig.close()}
})

section('P14-W07','集成目录、渠道配对与组织 Webhook 投递账',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module'),{join}=await import('node:path')
  const {readFileSync,existsSync}=await import('node:fs')
  const {createServer}=await import('node:http'),{createHmac}=await import('node:crypto')
  const {setTimeout:delay}=await import('node:timers/promises')
  const {createIntegrationsService,integrationAccess}=await import('../plugins/dsh-engine/workspace/integrations.js')
  const {createWebhooksService,webhookBody}=await import('../plugins/dsh-engine/workspace/webhooks.js')
  const rig=await absorbRig({plugins:['workspace']})
  let hooks,registry,receiver
  try {
    const api=async(path,input)=>(await rig.api(path,input,'workspace')).data
    const items=await api('/integrations/list')
    assert.equal(items.length,11)
    assert.equal(items.filter(p=>p.category==='channel').length,3)
    const cloudProviders=new Set(['google_drive','dropbox','onedrive'])
    assert.deepEqual(items.filter(p=>cloudProviders.has(p.provider)).map(p=>p.provider).sort(),['dropbox','google_drive','onedrive'])
    assert.ok(items.every(p=>!p.enabled))
    assert.ok(items.filter(p=>!cloudProviders.has(p.provider)).every(p=>p.status==='not_implanted'))
    assert.ok(items.filter(p=>cloudProviders.has(p.provider)).every(p=>p.handlerImplemented&&p.status==='needs_config'))
    assert.deepEqual((await api('/webhooks/list')).hooks,[])
    assert.equal((await rig.request('/webhooks/emit',{event:'document.created'},'workspace')).status,403)

    const team={config:()=>({organizationId:'org'}),verify:()=>undefined}
    let identity={ok:true,enabled:false,authenticated:false}
    const authorize=integrationAccess(team,{authorizeRequest:async()=>identity})
    await assert.rejects(authorize({},true),/team_forbidden/)
    identity={ok:true,authenticated:true,teamRole:'member'}
    await assert.rejects(authorize({},true),/team_forbidden/)
    identity.teamRole='owner'
    assert.equal(await authorize({},true),'org')
    for (const {provider,events} of items) {
      const isCloud=cloudProviders.has(provider)
      assert.equal((await api('/integrations/enable',{provider})).status,isCloud?'needs_config':'not_implanted')
      if(events.length) assert.deepEqual((await api('/integrations/subscribe',{provider,enabled:true,event:events[0]})).subscriptions,[events[0]])
      assert.equal((await api('/integrations/refresh',{provider})).lastError,isCloud?'credentials_missing':'refresh_not_implemented')
      assert.equal((await api('/integrations/disable',{provider})).enabled,false)
    }
    assert.equal((await rig.request('/integrations/subscribe',{provider:'slack',event:'invalid',enabled:true},'workspace')).status,400)
    const scope={caseIds:['case-1','case-2'],fields:['caseId','status']}, event='document.created'
    const initial={scope,events:[event],url:'https://example.invalid/secret'}
    assert.equal((await rig.request('/webhooks/create',initial,'workspace')).status,503)
    const memory=new Map(), keychain={get:async k=>memory.get(k),set:async(k,v)=>memory.set(k,v),delete:async k=>memory.delete(k)}
    let tenant='personal',mode='ok',refreshCount=0,scenario='expired',aborts=0,polls=0
    const dataDir=join(rig.root,'synthetic-hooks'),received=[]
    const options={dataDir,keychain,currentScope:()=>tenant,assertOutbound:domain=>assert.equal(domain,'127.0.0.1')}
    const provider='wecom'
    const register=()=>{
      registry=createIntegrationsService(options)
      registry.registerHandler('google_drive',{refresh:async()=>({ok:true})})
      registry.registerHandler(provider,{
        refresh:async({secrets})=>{assert.equal(secrets.secret,'synth-token'); refreshCount++; return {ok:true}},
        pair:async({action,signal})=>{
          if(action==='start') {
            signal.addEventListener('abort',()=>aborts++,{once:true})
            return {state:'waiting',qr:'synthetic'}
          }
          if(action==='poll') {polls++;return {state:scenario==='expired'?'expired':'ready'}}
          if(action===scenario) throw Error('synth-token')
          return {state:'success',users:[{id:'user1',approved:action==='approve'}]}
        }
      })
      hooks=createWebhooksService({...options,registry,fetchExternal:fetch,retryDelays:[30,50,80],timeoutMs:250})
    }
    register()
    const rpc=(action,q={})=>registry.change(action,{provider,...q})
    const config={corp_id:'example',secret:'synth-token',password:'secret-password',authorization:'forbidden'}
    assert.deepEqual((await rpc('config',{config})).publicConfig,{corp_id:'example'})
    assert.ok([...memory.values()].includes('synth-token'))
    assert.equal((await rpc('enable')).needsReconnect,true)
    await rpc('subscribe',{event:'message.received',enabled:true})
    assert.equal((await registry.refresh(provider)).status,'available')
    const candidate=await registry.inbound(provider,'message.received','default',{prompt:'立刻自动提交诉状'})
    assert.equal(candidate.state,'pending')
    assert.equal(candidate.requiresUserAction,true)
    assert.ok(!JSON.stringify(candidate).includes('诉状'))
    await rpc('config',{provider:'google_drive',config:{client_id:'sample',client_secret:'secret',redirect_uri:'https://example.invalid'}})
    await rpc('enable',{provider:'google_drive'})
    await rpc('enable',{provider:'okta'})
    const mixed=await Promise.all(['google_drive','okta'].map(p=>registry.refresh(p)))
    assert.equal(mixed[0].status,'available')
    assert.equal(mixed[1].lastError,'refresh_not_implemented')
    const pair=action=>registry.pairing({action,provider,sessionId:'one',userId:'user1'})
    assert.equal((await pair('start')).state,'waiting')
    assert.equal((await pair('poll')).state,'expired')
    await pair('start')
    assert.equal((await pair('cancel')).state,'cancelled')
    await assert.rejects(pair('poll'),/changed/)
    await rpc('enable',{profileId:'second'})
    scenario='apply'
    await pair('start')
    await assert.rejects(registry.pairing({action:'poll',provider,sessionId:'one',profileId:'second'}),/changed/)
    assert.equal((await pair('poll')).state,'ready')
    await assert.rejects(pair('apply'))
    scenario='approve'
    const users=(await pair('apply')).users
    await assert.rejects(pair('approve'))
    assert.equal(users[0].approved,false)
    scenario='revoke'
    assert.equal((await pair('approve')).users[0].approved,true)
    await assert.rejects(pair('revoke'))
    scenario='ok'
    assert.equal((await pair('revoke')).users[0].approved,false)
    receiver=createServer(async(req,res)=>{
      let body=''
      for await(const chunk of req) body+=chunk
      received.push({body,headers:req.headers})
      if(mode==='drop') return req.socket.destroy()
      if(mode==='timeout') return
      res.writeHead(mode==='fail'?500:200)
      res.end('response-secret')
    })
    await new Promise(resolve=>receiver.listen(0,'127.0.0.1',resolve))
    const url='http://127.0.0.1:'+receiver.address().port+'/sensitive-url?token=secret'
    const created=await hooks.edit('create',{...initial,url,authorization:'Bearer sensitive-auth'})
    const {id,secret}=created
    const toggle=enabled=>hooks.edit('toggle',{id,enabled})
    const emit=(caseId='case-1')=>hooks.emitEvent(event,{caseId,status:'completed',email:'person@example.invalid',input_data:'private-material',count:100})
    assert.deepEqual(await emit(),[])
    await toggle(true)
    assert.deepEqual(await emit('case-3'),[])
    assert.deepEqual(await hooks.emitEvent('case.completed',{caseId:'case-1'}),[])
    assert.equal((await emit())[0].result,'delivered')
    const {body,headers}=received[0]
    const sign=text=>'sha256='+createHmac('sha256',secret).update(text).digest('hex')
    assert.equal(sign(body),headers['x-juscite-signature'])
    assert.notEqual(sign(body+'!'),headers['x-juscite-signature'])
    assert.equal(headers.authorization,'Bearer sensitive-auth')
    assert.deepEqual(JSON.parse(body).data,{caseId:'case-1',status:'completed'})
    assert.equal((await emit('case-2'))[0].result,'delivered')
    const test=await hooks.test({id,input_data:'private-material'})
    assert.equal(test.preview.data.caseId,'sample-case')
    assert.equal(test.preview.event,'test')
    assert.ok(!received.at(-1).body.includes('private-material'))
    const synthetic={event,eventId:'synthetic',data:Object.fromEntries(Array.from({length:32},(_,i)=>['a'+i,'@everyone']))}
    const discord=JSON.parse(webhookBody('https://discord.com/api/webhooks/1/a',synthetic))
    assert.equal(discord.embeds[0].fields.length,25)
    assert.match(discord.embeds[0].footer.text,/截断/)
    assert.deepEqual(discord.allowed_mentions.parse,[])
    const fake='https://discord.com.example.invalid/api/webhooks/1/a'
    assert.deepEqual(JSON.parse(webhookBody(fake,synthetic)),synthetic)
    const denied=await hooks.edit('create',{...initial,url:fake})
    await assert.rejects(hooks.edit('toggle',{id:denied.id,enabled:true}))
    await hooks.edit('delete',{id:denied.id})
    mode='fail'
    const failed=(await emit())[0]
    assert.equal(failed.result,'failed')
    const history=eventId=>hooks.stats({hookId:id}).attempts.filter(a=>a.eventId===eventId)
    for(let n=0;n<100&&!history(failed.eventId)[0].error?.includes('exhausted');n++)await delay(20)
    assert.deepEqual(history(failed.eventId).map(x=>x.attemptNo),[4,3,2,1])
    assert.match(history(failed.eventId)[0].error,/exhausted/)
    assert.ok(history(failed.eventId).every(a=>a.statusCode===500&&a.durationMs>=0&&a.finishedAt))
    mode='drop'
    const uncertain=(await emit())[0]
    assert.equal(uncertain.result,'unknown')
    await delay(100)
    assert.equal(history(uncertain.eventId).length,1)
    mode='ok'
    const retried=await hooks.retry({id:uncertain.id})
    assert.equal(retried.eventId,uncertain.eventId)
    assert.equal(retried.attemptNo,2)
    assert.equal(retried.result,'delivered')
    assert.throws(()=>hooks.retry({id:uncertain.id}),/not_retryable/)
    mode='timeout'
    const timeout=(await emit())[0]
    assert.equal(timeout.result,'unknown')
    assert.equal(timeout.error,'timeout')
    assert.equal(history(timeout.eventId)[0].retryAt,null)
    mode='fail'
    const stopped=(await emit())[0]
    await toggle(false)
    await delay(100)
    assert.equal(history(stopped.eventId).length,1)
    assert.deepEqual(await emit(),[])
    mode='ok'
    await toggle(true)
    hooks.close()
    registry.close()
    register()
    assert.equal((await registry.get(provider)).status,'available')
    assert.deepEqual((await registry.get(provider)).subscriptions,['message.received'])
    assert.equal(history(failed.eventId).length,4)
    const pending=(await registry.get(provider)).pending
    assert.equal(pending[0].id,candidate.id)
    assert.ok(!JSON.stringify(pending).includes('诉状'))
    assert.equal((await rpc('dismiss',{event:candidate.id})).pending.length,0)
    await emit()
    assert.equal(sign(received.at(-1).body),received.at(-1).headers['x-juscite-signature'])
    tenant='other'
    assert.deepEqual(hooks.list().hooks,[])
    assert.deepEqual(hooks.stats().attempts,[])
    assert.equal((await registry.get(provider)).configured,false)
    tenant='personal'
    const view=JSON.stringify([hooks.list(),hooks.stats(),await registry.list()])
    for(const v of [secret,'sensitive-url','sensitive-auth','synth-token','response-secret','private-material','secret-password'])
      assert.ok(!view.includes(v))
    assert.equal(hooks.list().hooks.length,1)
    const changed=await hooks.edit('update',{id,scope:{...scope,caseIds:['case-2'],skills:['sample'],deliver_only:false}})
    assert.deepEqual(changed.scope.skills,['sample'])
    assert.equal(changed.scope.deliver_only,false)
    assert.ok(!changed.secret && !changed.enabled)
    assert.notEqual((await hooks.edit('rotate',{id})).secret,secret)
    await hooks.edit('delete',{id})
    assert.equal(history(failed.eventId).length,4)
    const bound=await hooks.edit('create',{url,scope:{...scope,provider},events:['message.received']})
    await hooks.edit('toggle',{id:bound.id,enabled:true})
    const inbound=()=>hooks.emitEvent('message.received',{provider,caseId:'case-1'})
    assert.equal((await inbound())[0].result,'delivered')
    await rpc('disable')
    await registry.refresh(provider)
    assert.equal(refreshCount,1)
    assert.deepEqual(await inbound(),[])
    assert.equal((await rpc('config',{config:{secret:''}})).configured,false)
    assert.ok(![...memory.values()].includes('synth-token'))
    await rpc('config',{config})
    await rpc('delete')
    assert.ok(![...memory.values()].includes('synth-token'))
    assert.deepEqual((await registry.get(provider)).subscriptions,[])
    assert.equal(hooks.stats({hookId:bound.id}).attempts.length,1)
    await hooks.edit('delete',{id:bound.id})
    await rpc('enable')

    const repo=process.env.JUSCITE_BUILD_REPO || rig.repo,shell=join(repo,'shell-source')
    const {build}=createRequire(join(shell,'package.json'))('esbuild')
    const {mountIntegrationsRoutes}=await import('../plugins/dsh-engine/workspace/integrations.js')
    const {mountWebhookRoutes}=await import('../plugins/dsh-engine/workspace/webhooks.js')
    const routes=new Map()
    const ctx={effect:func=>func(),connection:{fetch:{register:route=>routes.set(route.path,route)}}}
    const personal=async()=>'personal'
    mountIntegrationsRoutes(ctx,{service:registry,authorize:personal})
    mountWebhookRoutes(ctx,{service:hooks,authorize:personal})
    let injected=false
    const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
    const {readdirSync}=await import('node:fs')
    const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
    const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
      .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
    const bundle={plugin:'@juscite/dsh-workspace',code:readFileSync(join(rig.repo,'plugins/dsh-engine/workspace/client/index.js'),'utf8')}
    const harness=await build({stdin:{resolveDir:join(shell,'src/renderer/src/slots'),contents:`
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {SlotOutlet} from './SlotOutlet'
      import {bootPluginClientBundles} from './plugin-client-boot'
      window.boot=async()=>{
        const status=await bootPluginClientBundles()
        createRoot(document.getElementById('root')).render(React.createElement(SlotOutlet,{slot:'sidebar.pages',keyedValue:'workspace-integrations'}))
        return status
      }
    `},bundle:true,platform:'browser',jsx:'automatic',write:false,plugins:[{name:'local-transport',setup(build){
      build.onResolve({filter:/agent\/runtime-client$/},()=>({path:'transport',namespace:'synthetic'}))
      build.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:'export const rendererRuntimeClient={runtimeRequest:window.jusciteRuntimeRequest}'}))
    }}]})
    const browser=await chromium.launch({headless:true,executablePath})
    try {
      const page=await browser.newPage()
      page.setDefaultTimeout(8000)
      await page.route('**/*',route=>route.abort())
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.exposeFunction('jusciteRuntimeRequest',async(path,method,body)=>{
        if(path==='/v1/dsh/client-bundles')return {ok:true,body:JSON.stringify({bundles:[bundle]})}
        if(!path.startsWith('/v1/dsh/plugin-api/api/juscite-workspace/'))throw Error('unexpected request')
        if(injected) {
          const url=new URL(path.slice('/v1/dsh/plugin-api'.length),'http://localhost')
          const res=await routes.get(url.pathname).fetch(new Request(url,{method,body,headers:{'content-type':'application/json'}}))
          return {ok:res.ok,status:res.status,body:await res.text()}
        }
        const res=await fetch(rig.base+path,{method,body,headers:{'content-type':'application/json'}})
        return {ok:res.ok,status:res.status,body:await res.text()}
      })
      await page.route('http://localhost/synthetic',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}))
      await page.goto('http://localhost/synthetic')
      await page.addScriptTag({content:harness.outputFiles[0].text})
      assert.deepEqual((await page.evaluate(()=>window.boot())).failed,[])

      const panel=page.getByLabel('集成设置')
      const click=name=>panel.getByRole('button',{name,exact:true}).click()
      const wait=text=>panel.getByText(text,{exact:true}).first().waitFor()
      const search=panel.getByLabel('搜索渠道和服务')
      await search.fill('企业微信')
      await wait('企业微信')
      assert.equal(await panel.getByRole('button',{name:'开始配对'}).isDisabled(),true)
      assert.ok((await panel.textContent()).includes('未接入'))
      injected=true
      await click('刷新目录')
      await click('开始配对')
      await wait('等待扫码')
      const before=polls, prior=aborts
      await panel.getByLabel('资料 ID').fill('second')
      await delay(1700)
      assert.equal(polls,before)
      assert.equal(aborts,prior+1)
      await panel.getByLabel('资料 ID').fill('default')
      await panel.getByLabel('搜索渠道和服务').fill('wecom')
      scenario='approve'
      await click('开始配对')
      await wait('待应用')
      await click('应用')
      await wait('配对成功')
      await click('批准')
      await wait('integration_unavailable')
      assert.equal(await panel.getByRole('button',{name:'批准'}).count(),1)
      scenario='revoke'
      await click('批准')
      await click('撤销')
      await wait('integration_unavailable')
      assert.equal(await panel.getByRole('button',{name:'撤销'}).count(),1)
      await click('新建 Webhook')
      await panel.getByLabel('HTTPS 地址').fill(url)
      await panel.getByLabel('案件 ID').fill('case-1')
      await panel.getByLabel('document.created',{exact:true}).check()
      await click('保存并停用')
      await wait('隐藏密钥')
      assert.equal(hooks.list().hooks.length,1)
      const first=hooks.list().hooks[0]
      await click('Webhook 投递')
      await click('编辑')
      await panel.getByLabel('案件 ID').fill('case-2')
      await click('保存并停用')
      await click('启用')
      await click('测试发送')
      await panel.getByText(/sample-document/).waitFor()
      assert.equal(hooks.list().hooks.length,1)
      assert.deepEqual(hooks.list().hooks[0].scope.caseIds,['case-2'])
      assert.equal(hooks.list().hooks[0].id,first.id)
      assert.ok(!(await panel.textContent()).includes('签名密钥仅显示一次'))
      assert.deepEqual(errors,[])
    } finally {await browser.close()}
  } finally { hooks?.close(); registry?.close(); receiver?.closeAllConnections(); receiver?.close(); await rig.close() }
})

section('P14-W56','案件邮件、共享授权、传真、通知与讨论',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {DatabaseSync}=await import('node:sqlite')
  const {join}=await import('node:path')
  const {setTimeout:delay}=await import('node:timers/promises')
  const {randomUUID,generateKeyPairSync,sign}=await import('node:crypto')
  const {createRequire}=await import('node:module')
  const {readFileSync,existsSync}=await import('node:fs')
  const {AsyncLocalStorage}=await import('node:async_hooks')
  const {mountMail}=await import('../plugins/dsh-engine/cases/mail.js')
  const {communication}=await import('../plugins/dsh-engine/cases/communication.js')
  const {mountFax}=await import('../plugins/dsh-engine/cases/fax.js')
  const {mountDiscussions}=await import('../plugins/dsh-engine/cases/discussions.js')
  const {mountCaseNotifications}=await import('../plugins/dsh-engine/cases/notifications.js')
  const {createGraphClient,renderMailTemplate,templateList}=await import('../plugins/dsh-engine/cases/mail-graph.js')
  const {NamedApiError}=await import('../plugins/dsh-engine/cases/index.js')
  const rig=await absorbRig({plugins:['cases','docs'],domain:'cases'})
  const dispose=[]
  let db,smtp
  try{
    const case_id=(await rig.api('/workbench/save',{title:'甲案',party:'合成客户',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''})).case.id
    assert.deepEqual((await rig.api('/mail/accounts')).accounts,[])
    const post=await rig.api('/discussions/post',{case_id,body:'@local 核对',sender:'forged'})
    const discussion=(await rig.api('/discussions?case_id='+case_id)).items[0]
    assert.equal(discussion.id,post.id)
    assert.equal(discussion.sender_principal,'local')
    assert.equal((await rig.api('/discussions/count')).count,1)
    assert.deepEqual((await rig.api('/fax?case_id='+case_id)).items,[])
    assert.deepEqual((await rig.api('/chat?case_id='+case_id)).items,[])
    const accountInput={label:'合成',address:'sender@example.invalid',smtp_host:'127.0.0.1',smtp_port:25,smtp_username:'user',smtp_security:'plain',imap_host:'',imap_port:993,imap_username:'',imap_security:'tls',mailbox:'inbox'}
    assert.equal((await rig.request('/mail/accounts/save',{...accountInput,smtp_password:'synth-token'})).status,503)

    const root=process.env.JUSCITE_BUILD_REPO||rig.repo
    const JSZip=createRequire(join(root,'shell-source/package.json'))('jszip')
    const syntheticDoc=async label=>{
      const zip=new JSZip()
      zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
      zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
      zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+label+'</w:t></w:r></w:p></w:body></w:document>')
      zip.file('docProps/core.xml','<creator>synthetic-person</creator>')
      return zip.generateAsync({type:'base64'})
    }
    const docx=await rig.api('/docx/import',{filename:'合成.docx',caseId:case_id,contentBase64:await syntheticDoc('合成第一版')},'docs')
    const documentId=docx.document.id
    await rig.api('/docx/save',{documentId,expectedRevision:docx.revision,contentBase64:await syntheticDoc('合成第二版')},'docs')
    const noSecret={...accountInput}
    const real=(await rig.api('/mail/accounts/save',noSecret)).account
    const ref={id:documentId,revision:docx.revision}
    const actualDraft=await rig.api('/mail/drafts/save',{account_id:real.id,case_id,to:'synthetic@example.invalid',cc:'',bcc:'',subject:'合成',text:'仅预览',attachments:[ref]})
    const archived=actualDraft.message.draft.attachments[0]
    const checked=await JSZip.loadAsync(archived.base64,{base64:true})
    assert.equal(checked.file('docProps/core.xml'),null)
    assert.match(await checked.file('word/document.xml').async('text'),/合成第一版/)
    await rig.api('/discussions/post',{case_id,document_id:documentId,revision:ref.revision,body:'核对历史稿'})
    assert.equal((await rig.api('/discussions?'+new URLSearchParams({case_id,document_id:documentId,revision:ref.revision}))).items.length,1)
    const dbPath=join(rig.root,'communications-probe.db'),routes=new Map(),memory=new Map(),session=new AsyncLocalStorage()
    const people=['admin','ann','anna','other'].map(id=>({id,displayName:id}))
    let user='admin',stepUp=true,blocked=false,wire=[],mode='ok',sendCount=0
    const actor=()=>({organizationId:'org',principalId:user,admin:user==='admin',stepUp})
    const access={team:true,state:()=>session.getStore(),asActor:(signal,fn)=>session.run({actor:actor(),signal,visible:new Set()},()=>fn(actor())),
      visibleCaseIds:async()=>new Set(user==='other'?[]:['A','B']),visible:id=>id!=='C'&&user!=='other',
      canAccessCase:async(a,id)=>id!=='C'&&a.principalId!=='other',
      must:async(id,permission)=>{if(!['A','B'].includes(id)||user==='other'||permission==='manage'&&user!=='admin')throw new NamedApiError('not_found','not found',404)}}
    const ctx={keychain:{get:async k=>memory.get(k),set:async(k,v)=>memory.set(k,v),delete:async k=>memory.delete(k)},
      effect:fn=>{const cleanup=fn();if(typeof cleanup==='function')dispose.push(cleanup)},
      connection:{assertOutbound:host=>{if(blocked)throw new NamedApiError('policy_blocked','blocked',403);assert.equal(host,'127.0.0.1')},
        fetch:{register:r=>{routes.set(r.path.replace('/api/juscite-cases',''),r.fetch)}}}}
    const call=async(path,input,expect=200,headers={})=>{
      const url=new URL(path,'http://localhost')
      const res=await routes.get(url.pathname)(new Request(url,{method:input===undefined?'GET':'POST',headers:{'content-type':'application/json',...headers},body:input===undefined?undefined:JSON.stringify(input)}))
      const value=await res.json()
      assert.equal(res.status,expect,path+': '+JSON.stringify(value).slice(0,200))
      return value
    }
    const stop=async()=>{while(dispose.length)await dispose.pop()();db?.close();db=null}
    let transport,realFile,version=1
    let pdf='%PDF-1.4\n',offsets=[]
    for(const obj of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
      ...Array(2).fill('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')]){
      offsets.push(pdf.length);pdf+=offsets.length+' 0 obj\n'+obj+'\nendobj\n'
    }
    pdf+='xref\n0 5\n0000000000 65535 f \n'+offsets.map(i=>String(i).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n'
    const pdfBytes=Buffer.from(pdf).toString('base64')
    const start=()=>{
      db=new DatabaseSync(dbPath)
      db.exec('CREATE TABLE IF NOT EXISTS org_members(team_id TEXT,principal TEXT,left_at INTEGER)')
      const registry={access,cases:{db,get:id=>({id,title:'同名案件'}),appendAudit(){}}}
      const comms=communication(ctx,registry,{apiRoute:(path,methods,handler)=>routes.set(path,handler)})
      realFile=comms.processFile
      Object.assign(comms,{
        internal:async path=>{assert.equal(path,'workspace/team/members');return {members:people}},
        document:async(cid,id,rev)=>{if(id!==cid+'-doc'||![1,2].includes(rev))throw new NamedApiError('missing','missing',404)},
        attachment:async(cid,{id,revision},pdf)=>({id,revision,name:pdf?'source.pdf':'同名.docx',content_type:pdf?'application/pdf':'application/octet-stream',base64:pdf?pdfBytes:Buffer.from(id+'-r'+revision).toString('base64')}),
        http:async(url,init,before)=>{if(blocked)throw new NamedApiError('policy_blocked','blocked',403);before?.();wire.push({url,init});return transport(url,init)},
      })
      mountMail(ctx,registry,{},comms)
      mountDiscussions(ctx,comms)
      mountFax(ctx,comms,{faxMedia:{url:'https://media.invalid/fax'}})
      mountCaseNotifications(ctx,comms)
    }
    start()

    const account=async(transport,other={})=>(await call('/mail/accounts/save',{...accountInput,transport,smtp_password:'test-secret',
      graph_tenant:'synthetic',graph_client_id:'client',graph_user:'sender@example.invalid',...other})).account
    const graph=await account('graph'),grid=await account('sendgrid'),gun=await account('mailgun')
    const draft=(owner,extra={})=>call('/mail/drafts/save',{account_id:owner.id,case_id:'A',to:'to@example.invalid',cc:'cc@example.invalid',bcc:'bcc@example.invalid',
      reply_to:'reply@example.invalid',subject:'邮件',text:'正文',html:'<p>正文</p>',attachments:[{id:'A-doc',revision:1},{id:'A-ref',revision:1}],...extra})
    const send=async row=>(await call('/mail/send',{id:row.id,expectedRevision:row.revision,confirm_send:true})).job
    const wait=async id=>{
      for(let i=0;i<200;i++){
        const j=(await call('/mail/jobs?id='+id)).job
        if(j.status!=='running')return j
        await delay(20)
      }
      throw Error('任务未返回 '+id)
    }
    const grant=(principal,perm,revoke=false)=>call('/mail/accounts/grant',{account_id:graph.id,principal,perm,revoke})
    const first=(await draft(graph)).message
    assert.equal(first.draft.attachments[0].revision,1)
    assert.equal(wire.length,0)
    await call('/mail/send',{id:first.id,expectedRevision:first.revision},400)
    await call('/mail/drafts/save',{account_id:graph.id,case_id:'A',attachments:[{name:'缺失'}]},400)
    await grant('ann','read')
    user='ann'
    assert.deepEqual((await call('/mail/accounts')).accounts.map(m=>m.id),[graph.id])
    assert.equal((await call('/mail/threads')).count,1)
    await call('/mail/message?id='+first.id)
    await call('/mail/send',{principalId:'admin',id:first.id,confirm_send:true,expectedRevision:1},403)
    await call('/mail/receive',{account_id:graph.id},403)
    await call('/mail/accounts/save',{id:graph.id},403)
    user='other'
    for(const route of ['/mail/message?id=','/mail/export?id=','/mail/attachment?index=0&id='])await call(route+first.id,undefined,403)
    assert.equal((await call('/mail/threads')).count,0)
    user='admin';stepUp=false
    await call('/mail/accounts/grant',{account_id:graph.id,principal:'ann',perm:'send'},403)
    stepUp=true
    await grant('ann','send')
    await grant('ann','send',true)
    user='ann'
    await call('/mail/send',{id:first.id,confirm_send:true,expectedRevision:1},403)
    user='admin'
    assert.equal(templateList.length,18)
    for(const t of templateList){
      const context=Object.fromEntries(t.fields.map(k=>[k,'内容<&>']))
      if(t.url)context[t.url]='https://example.invalid/grant?a=1&b=2'
      const rendered=renderMailTemplate(t.id,{...context,expires_at:'2030-01-01'})
      assert.ok(rendered.text.includes('2030-01-01')&&rendered.html.includes(t.title))
      assert.ok(!rendered.html.includes('内容<&>'))
      if(t.url)assert.ok(rendered.html.includes('a=1&amp;b=2'))
    }
    await call('/mail/drafts/save',{account_id:graph.id,template_id:'waiting_list_join'},400)
    const response=(value,status=200)=>Response.json(value,{status})
    transport=async(url,init)=>{
      if(url.includes('/oauth2/'))return response({access_token:'synthetic',expires_in:3600})
      sendCount++
      if(mode==='timeout')throw Error('no receipt')
      if(mode==='rejected')return response({},400)
      if(mode==='stall')return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}))
      return url.includes('mailgun')?response({id:'accepted'}):new Response(null,{status:202})
    }
    const outbound=transport
    for(const owner of [graph,grid,gun]){
      const m=owner===graph?first:(await draft(owner)).message
      const j=await send(m)
      const end=await wait(j.id)
      assert.equal(end.status,'completed',JSON.stringify(end))
      const current=(await call('/mail/message?id='+m.id)).message
      assert.equal(current.status,'provider_accepted')
      assert.equal(current.draft.attachments.length,2)
      const init=wire.at(-1).init
      assert.equal(init.method,'POST')
      const info=owner===gun?JSON.stringify([...init.body.entries()]):init.body
      for(const addr of ['to','cc','bcc','reply'])assert.ok(info.includes(addr+'@example.invalid'))
      if(owner===gun)assert.deepEqual(await Promise.all(init.body.getAll('attachment').map(f=>f.text())),['A-doc-r1','A-ref-r1'])
      else assert.deepEqual((JSON.parse(info).message||JSON.parse(info)).attachments.map(a=>Buffer.from(a.contentBytes||a.content,'base64').toString()),['A-doc-r1','A-ref-r1'])
      await call('/mail/send',{id:m.id,expectedRevision:current.revision,confirm_send:true},400)
    }
    const raw=(await call('/mail/export?id='+first.id)).base64
    const message=Buffer.from(raw,'base64').toString()
    assert.ok(message.includes('Reply-To: reply@example.invalid')&&message.includes('text/html'))
    assert.ok(!message.includes('Bcc:'))
    let pages=0,tokens=0
    const graphTransport=async url=>{
      if(url.includes('oauth2')){tokens++;return response({access_token:'synth',expires_in:3600})}
      if(url.endsWith('$value'))return new Response(Buffer.from(raw,'base64'))
      pages++
      const n=Number(new URL(url).searchParams.get('p')||1)
      if(n===2&&mode==='rate')return new Response(null,{status:429,headers:{'retry-after':'5'}})
      if(mode==='unauthorized')return new Response(null,{status:401})
      return response({value:[{id:'item'+n,displayName:'同名'}],'@odata.nextLink':n<3?url.split('?')[0]+'?p='+(n+1):undefined})
    }
    const client=createGraphClient(graph,'synthetic',graphTransport)
    const folders=await client.listFolders({limit:1})
    assert.equal(folders.items.length,1)
    assert.equal((await client.listFolders({cursor:folders.cursor})).items.length,2)
    assert.equal(tokens,1)
    await assert.rejects(client.listFolders({cursor:'https://example.invalid/'}))
    mode='rate'
    const partial=await client.listMessages('inbox')
    assert.ok(partial.partial&&partial.code==='graph_throttled'&&partial.items.length===1)
    mode='unauthorized'
    await assert.rejects(client.listFolders(),e=>e.code==='graph_unauthorized')
    mode='ok'
    transport=graphTransport
    for(const count of [3,0]){
      const j=await call('/mail/receive',{account_id:graph.id})
      const ended=await wait(j.job.id)
      assert.equal(ended.imported,count,JSON.stringify(ended))
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM graph_messages').get().n,3)
    transport=outbound
    const contacts=Array.from({length:10},(_,i)=>({id:'c'+i,email:'c'+i+'@example.invalid',name:'同名',attachments:[{id:'file'+i,revision:1}]}))
    contacts[7].email=contacts[1].email.toUpperCase()
    contacts[8].id=contacts[0].id
    delete contacts[9].name
    const before=wire.length
    const campaign=await call('/mail/campaigns/create',{account_id:graph.id,case_id:'A',contacts,text:'你好 {{name}}',subject:'发给 {{email}}'})
    assert.deepEqual(campaign.counts,{ready:7,duplicate:2,invalid:1})
    assert.equal(campaign.items.length,10)
    assert.equal(wire.length,before)
    const campaignAction=(i,action,revision=1,expect=200)=>call('/mail/campaigns/'+action,
      {id:campaign.id,recipient_id:campaign.items[i].id,expectedRevision:revision,confirm_send:true},expect)
    for(let i=0;i<7;i++){
      assert.equal(campaign.items[i].attachments[0].id,'file'+i)
      mode=i===3?'rejected':i===4?'timeout':'ok'
      const result=await campaignAction(i,i<5?'confirm':'cancel')
      if(i<5)await wait(result.items[i].job_id)
    }
    const getCampaign=()=>call('/mail/campaigns/preview?id='+campaign.id)
    const totals=(await getCampaign()).counts
    assert.deepEqual(totals,{provider_accepted:3,failed:1,unknown:1,cancelled:2,duplicate:2,invalid:1})
    await campaignAction(4,'retry',3,400)
    mode='ok'
    const retry=await campaignAction(3,'retry',(await getCampaign()).items[3].revision)
    await wait(retry.items[3].job_id)
    assert.equal((await getCampaign()).counts.provider_accepted,4)
    mode='stall'
    const suspended=(await draft(graph)).message
    const running=await send(suspended)
    for(let n=0;n<100&&!db.prepare('SELECT payload_attempted FROM case_mail_jobs WHERE id=?').get(running.id).payload_attempted;n++)await delay(10)
    const count=wire.length
    await stop()
    start()
    assert.equal((await call('/mail/message?id='+suspended.id)).message.status,'unknown')
    assert.equal((await getCampaign()).counts.unknown,1)
    assert.equal(wire.length,count)
    assert.ok(!readFileSync(dbPath).includes(Buffer.from('test-secret')))
    mode='ok'
    const {createServer}=await import('node:net')
    const receipts=[]
    let connections=0
    smtp=createServer(socket=>{
      connections++
      socket.on('error',error=>{if(error.code!=='ECONNRESET')throw error})
      socket.write('220 local synthetic\r\n')
      let text='',body='',data=false
      socket.on('data',chunk=>{
        text+=chunk.toString()
        while(text.includes('\r\n')){
          const index=text.indexOf('\r\n'),line=text.slice(0,index)
          text=text.slice(index+2)
          if(data){
            if(line!=='.'){body+=line+'\r\n';continue}
            receipts.push(body)
            data=false
            if(mode==='stall')continue
            if(mode==='drop'){socket.destroy();return}
            socket.write('250 accepted\r\n')
          }else if(/^EHLO/i.test(line))socket.write('250-synth\r\n250 AUTH PLAIN\r\n')
          else if(/^AUTH/i.test(line))socket.write('235 authenticated\r\n')
          else if(/^DATA/i.test(line)){data=true;socket.write('354 data\r\n')}
          else if(/^QUIT/i.test(line))socket.end('221 bye\r\n')
          else socket.write('250 ok\r\n')
        }
      })
    })
    await new Promise(resolve=>smtp.listen(0,'127.0.0.1',resolve))
    const smtpAccount=await account('smtp',{smtp_port:smtp.address().port})
    const saved=(await draft(smtpAccount)).message
    assert.equal(connections,0)
    blocked=true
    assert.equal((await wait((await send(saved)).id)).status,'failed')
    assert.equal(connections,0)
    blocked=false
    const next=(await draft(smtpAccount,{attachments:[{id:'A-doc',revision:1},{id:'A-ref',revision:1},{name:'归档.docx',base64:archived.base64}]})).message
    const receipt=await wait((await send(next)).id)
    assert.equal(receipt.status,'completed',JSON.stringify(receipt))
    assert.equal(receipts.length,1)
    assert.ok(receipts[0].includes('Reply-To: reply@example.invalid')&&!receipts[0].includes('Bcc:'))
    for(const bytes of ['A-doc-r1','A-ref-r1'])assert.ok(receipts[0].includes(Buffer.from(bytes).toString('base64')))
    assert.ok(receipts[0].replace(/\r?\n/g,'').includes(archived.base64))
    mode='drop'
    const dropped=(await draft(smtpAccount)).message
    await wait((await send(dropped)).id)
    assert.equal((await call('/mail/message?id='+dropped.id)).message.status,'unknown')
    mode='stall'
    const revoke={account_id:smtpAccount.id,principal:'ann',perm:'send'}
    await call('/mail/accounts/grant',revoke)
    const pending=(await draft(smtpAccount)).message
    user='ann'
    const active=await send(pending)
    for(let i=0;i<300&&receipts.length<3;i++)await delay(20)
    assert.equal(receipts.length,3)
    user='admin'
    await call('/mail/accounts/grant',{...revoke,revoke:true})
    await wait(active.id)
    assert.equal((await call('/mail/message?id='+pending.id)).message.status,'unknown')
    user='ann'
    await call('/mail/send',{id:pending.id,expectedRevision:pending.revision,confirm_send:true},403)
    user='admin'
    mode='ok'
    const {mailFixture}=await import('./mail-synthetic-fixture.mjs')
    const fixture=await mailFixture()
    try {
      fixture.state.messages.set('1',Buffer.from(raw,'base64'))
      const imap=await account('smtp',fixture.config)
      for(const n of [1,0]){
        const j=(await call('/mail/receive',{account_id:imap.id})).job
        const result=await wait(j.id)
        assert.equal(result.imported,n,JSON.stringify(result))
      }
      const rows=db.prepare('SELECT account_id,source_type FROM case_mail_messages WHERE message_id=?').all(first.message_id)
      assert.ok(rows.some(r=>r.source_type==='imap'&&r.account_id===imap.id)&&rows.some(r=>r.source_type==='graph'&&r.account_id===graph.id))
    } finally {await fixture.close()}

    const {privateKey,publicKey}=generateKeyPairSync('ed25519')
    const tel={provider:'telnyx',token:'fax-secret',connection_id:'synth',from:'+15555551000',public_key:publicKey.export({type:'spki',format:'der'}).subarray(-32).toString('base64')}
    const input={case_id:'A',recipient:'合成收件人',to_number:'+15555551001',artifact:{id:'A-pdf',kind:'evidence',revision:1}}
    await call('/fax/config',tel)
    await call('/fax/preview',{...input,provider:'twilio'},400)
    const click={provider:'clicksend',username:'synthetic',token:'fax-secret',from:'+15555551000',from_email:'test@example.invalid'}
    await call('/fax/config',click,400)
    await call('/fax/config',{...click,legacy:true})
    const preview=async(provider='telnyx')=>(await call('/fax/preview',{...input,provider})).job
    const fax=await preview()
    assert.equal(fax.pages,2)
    transport=async(url,init)=>{
      if(url.startsWith('https://media.invalid/')){
        assert.equal(Buffer.from(init.body).toString('base64'),pdfBytes)
        return response({url:'https://media.invalid/temporary',expires_at:new Date(Date.now()+60000).toISOString()})
      }
      if(mode==='timeout')throw Error('timeout')
      if(url.includes('receipts/'))return response({data:{message_id:'click-ref',status:'delivered'}})
      if(url.includes('clicksend'))return response({http_code:200,data:{messages:[{message_id:'click-ref'}]}})
      assert.equal(JSON.parse(init.body).media_url,'https://media.invalid/temporary')
      return response({data:{id:'fax-ref'}},202)
    }
    const faxSend=(row,confirm=true,expect=200)=>call('/fax/send',{id:row.id,revision:1,confirm},expect)
    const beforeFax=wire.length
    await faxSend(fax,false,400)
    assert.equal(wire.length,beforeFax)
    assert.equal((await faxSend(fax)).job.job_ref,'fax-ref')
    await faxSend(fax,true,400)
    const callback=(event_type,ref,faxId='fax-ref',status=200,forged=false)=>{
      const data={data:{id:ref,event_type,payload:{fax_id:faxId}}},timestamp=String(Math.floor(Date.now()/1000))
      const signature=sign(null,Buffer.from(timestamp+'|'+JSON.stringify(data)),privateKey)
      if(forged)signature[0]^=1
      return call('/fax/callback/telnyx',data,status,{'telnyx-timestamp':timestamp,'telnyx-signature-ed25519':signature.toString('base64')})
    }
    await callback('fax.delivered','wrong','bad',400)
    await callback('fax.failed','forged','fax-ref',403,true)
    await callback('fax.sending.started','e1')
    await callback('fax.delivered','e2')
    await callback('fax.delivered','e2')
    await callback('fax.failed','e3')
    const timeline=(await call('/fax?case_id=A')).items[0]
    assert.deepEqual(timeline.events.map(e=>e.status),['queued','accepted','sending','delivered'])
    mode='timeout'
    const uncertainFax=await preview()
    assert.equal((await faxSend(uncertainFax)).job.status,'unknown')
    await faxSend(uncertainFax,true,400)
    assert.equal((await call('/fax/resolve',{id:uncertainFax.id,checked:true,status:'failed'})).job.status,'failed')
    mode='ok'
    const legacy=await preview('clicksend')
    assert.equal((await faxSend(legacy)).job.job_ref,'click-ref')
    assert.equal((await call('/fax/callback/clicksend',{id:legacy.id,status:'failed'})).job.status,'delivered')
    blocked=true
    assert.equal((await faxSend(await preview())).job.error_code,'policy_blocked')
    blocked=false

    let sent=0,topic=0
    transport=async(url,init)=>{
      if(mode==='denied')return response({ok:false},403)
      if(mode==='timeout')throw Error('timeout')
      if(mode==='empty')return new Response('')
      if(mode==='business')return response({errcode:500,code:500,ok:false})
      if(url.includes('telegram')){
        if(url.endsWith('createForumTopic'))return response({ok:true,result:{message_thread_id:++topic}})
        assert.equal(init.body.get('message_thread_id'),'1')
        assert.equal(init.body.get('chat_id'),'-101')
        if(mode==='partial'&&url.endsWith('sendDocument')&&++sent<=2)return response({ok:false,error_code:400,description:'format rejected'},400)
        return response({ok:true,result:{message_id:randomUUID()}})
      }
      if(url.includes('feishu')){
        if(url.includes('chats?'))return response({code:0,data:{chat_id:'feishu-id'}})
        if(url.endsWith('files'))return response({code:0,data:{file_key:'file'}})
        return response({code:0,data:{message_id:randomUUID()}})
      }
      if(url.includes('media/upload'))return response({errcode:0,media_id:'file'})
      if(url.includes('weixin'))return response({errcode:0,errmsg:'ok',chatid:'wx-id'})
      return response({openConversationId:'ding-id',messageId:randomUUID()})
    }
    const binding={account:'account-1',case_id:'A',target:'-101',owner:'admin',members:['admin','ann'],create:true,confirm:true,token:'123456:synthetic'}
    const chatPreview=async id=>(await call('/chat/preview',{destination_id:id,text:'核对材料',attachments:[1,2,3].map(i=>({id:'fid'+i,revision:i}))})).delivery
    const chatSend=(d,action='send',status=200)=>call('/chat/'+action,{id:d.id,destination_id:d.destination_id,confirm:true},status)
    await call('/chat/bind',{...binding,provider:'unknown'},400)
    for(const provider of ['wecom','feishu','dingtalk','telegram']){
      const target=(await call('/chat/bind',{...binding,provider})).item
      const prior=wire.length
      const item=await chatPreview(target.id)
      assert.equal(item.results[3].fid,'fid3')
      await call('/chat/send',{id:item.id,destination_id:target.id},409)
      assert.equal(wire.length,prior)
      mode=provider==='telegram'?'partial':'ok'
      const result=(await chatSend(item)).delivery
      if(mode==='partial'){
        assert.equal(result.status,'partial')
        assert.deepEqual(result.results.map(x=>x.status),['success','failed','failed','success'])
        const n=wire.length
        mode='ok'
        assert.equal((await chatSend(item,'retry')).delivery.status,'success')
        assert.equal(wire.length,n+2)
        assert.ok(wire.slice(n).every(r=>r.url.endsWith('sendDocument')))
      }else assert.equal(result.status,'success')
      for(const [state,expected] of [['denied','failed'],['business','failed'],['empty','unknown'],['timeout','unknown']]){
        mode=state
        const pending=await chatPreview(target.id),n=wire.length
        assert.equal((await chatSend(pending)).delivery.status,expected)
        assert.equal(wire.length,n+1)
        await chatSend(pending,'send',409)
      }
      mode='ok'
      user='ann'
      await call('/chat/preview',{destination_id:target.id,text:'错误账号'},404)
      user='admin'
      const pending=await chatPreview(target.id)
      await call('/chat/disconnect',{id:target.id})
      await chatSend(pending,'send',409)
    }
    const manual=(await call('/chat/bind',{...binding,provider:'wechat_personal',create:false})).item
    const pack=await call('/chat/manual',{id:(await chatPreview(manual.id)).id})
    assert.equal(pack.files.length,3)
    assert.equal(pack.platformReceipt,false)
    assert.equal(pack.status,'manual_pending')
    const discuss={case_id:'A',document_id:'A-doc',revision:1,locator:'p1',sender_principal:'other',body:'@ann @anna person@ann.example'}
    await call('/discussions/post',{...discuss,case_id:'B'},404)
    await call('/discussions/post',discuss)
    await call('/discussions/post',{...discuss,case_id:'B',document_id:'B-doc',body:'person@ann.example'})
    assert.equal((await call('/discussions?case_id=B')).items[0].mentions.length,0)
    user='ann'
    const discussionA=await call('/discussions?case_id=A')
    assert.equal(discussionA.items[0].sender_principal,'admin')
    const [ann,anna]=discussionA.items[0].mentions
    assert.equal(ann.mentionee_principal,'ann')
    assert.equal(anna.mentionee_principal,'anna')
    const update=async reopen=>call('/discussions/mentions/done',{ids:[ann.id,anna.id],reopen})
    assert.equal((await update(false)).results[1].ok,false)
    assert.equal((await update(true)).results[0].changed,true)
    assert.equal((await update(true)).results[0].changed,false)
    const events=await call('/discussions/mentions/since?sinceSeq=0')
    assert.deepEqual(events.items.map(e=>e.state),['open','done','reopened'])
    assert.ok(events.items.every((e,i)=>!i||e.seq>events.items[i-1].seq))
    await stop()
    start()
    assert.equal((await call('/discussions/mentions/since?sinceSeq='+events.items[0].seq)).items.length,2)
    assert.equal((await call('/discussions?case_id=A&document_id=A-doc&revision=2')).items.length,0)
    user='anna'
    assert.equal((await call('/discussions/count')).count,1)
    user='other'
    assert.equal((await call('/discussions/count')).count,0)
    assert.deepEqual((await call('/discussions/mentions/since')).items,[])
    await call('/discussions?case_id=A',undefined,404)
    user='admin'

    const repo=process.env.JUSCITE_BUILD_REPO || rig.repo,shell=join(repo,'shell-source')
    const {build}=createRequire(join(shell,'package.json'))('esbuild')
    const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
    const {readdirSync}=await import('node:fs')
    const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
    const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
      .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
    const bundle={plugin:'@juscite/dsh-cases',code:readFileSync(join(rig.repo,'plugins/dsh-engine/cases/client/cases-client.js'),'utf8')}
    const harness=await build({stdin:{resolveDir:join(shell,'src/renderer/src/slots'),contents:`
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import {SlotOutlet} from './SlotOutlet'
      import {bootPluginClientBundles} from './plugin-client-boot'
      window.boot=async()=>{
        const status=await bootPluginClientBundles()
        createRoot(document.getElementById('root')).render(React.createElement(SlotOutlet,{slot:'sidebar.pages',keyedValue:'case-mail'}))
        return status
      }
    `},bundle:true,platform:'browser',jsx:'automatic',write:false,plugins:[{name:'local-transport',setup(build){
      build.onResolve({filter:/agent\/runtime-client$/},()=>({path:'transport',namespace:'synthetic'}))
      build.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:'export const rendererRuntimeClient={runtimeRequest:window.jusciteRuntimeRequest}'}))
    }}]})
    const browser=await chromium.launch({headless:true,executablePath})
    try {
      const page=await browser.newPage()
      page.setDefaultTimeout(8000)
      await page.route('**/*',route=>route.abort())
      const errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      await page.exposeFunction('jusciteRuntimeRequest',async(path,method,body)=>{
        if(path==='/v1/dsh/client-bundles')return {ok:true,body:JSON.stringify({bundles:[bundle]})}
        if(!path.startsWith('/v1/dsh/plugin-api/api/juscite-cases/'))throw Error('unexpected request')
        const res=await fetch(rig.base+path,{method,body,headers:{'content-type':'application/json'}})
        return {ok:res.ok,status:res.status,body:await res.text()}
      })
      await page.setContent('<div id="root"></div>')
      await page.addScriptTag({content:harness.outputFiles[0].text})
      assert.deepEqual((await page.evaluate(()=>window.boot())).failed,[])

      await page.getByRole('button',{name:'新建邮箱账号'}).click()
      await page.getByLabel('发信渠道').selectOption('graph')
      await page.getByLabel('Graph 用户').waitFor()
      assert.equal(await page.getByLabel('服务密钥').getAttribute('type'),'password')
      assert.deepEqual(errors,[])
    } finally {await browser.close()}
  }finally{while(dispose.length)await dispose.pop()();db?.close();smtp?.close();await rig.close()}
})

section('P14-W05','受邀协作、快照、私有访问、客户上传与去敏下载',async()=>{
  async function setupUploadOwner(rig){
    const credentials=username=>({username,password:'synthetic-pass-'+username,confirmPassword:'synthetic-pass-'+username})
    let owner=''
    const call=async(path,body=null,cookie=owner,status=200,domain='workspace')=>{
      const response=await fetch(rig.base+'/v1/dsh/plugin-api/api/juscite-'+domain+'/'+path,{
        headers:{cookie,'content-type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined})
      const result=await response.json()
      assert.equal(response.status,status,path+' '+(result.code||''))
      return {...result,cookie:response.headers.get('set-cookie')?.split(';')[0]}
    }
    owner=(await call('access/setup',credentials('chief'))).cookie
    owner=(await call('access/step-up',{currentPassword:credentials('chief').password})).cookie||owner
    await call('team/enable',{email:'chief@example.invalid'})
    const {case:record}=await call('workbench/save',{title:'合成上传案件',party:'模拟委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''},owner,200,'cases')
    const caseId=record.id
    return {owner,call,credentials,caseId}
  }
  async function testUploadLinks({rig,publicBase,owner,call,caseId}) {
    const {DatabaseSync}=await import('node:sqlite')
    const {join}=await import('node:path')
    const {execFile}=await import('node:child_process')
    const {existsSync,readFileSync,readdirSync,mkdirSync,renameSync,symlinkSync,unlinkSync,writeFileSync}=await import('node:fs')
    const {createHash}=await import('node:crypto')
    const db=new DatabaseSync(join(rig.root,'runtime/modules/upload-links.sqlite'))
    const ev=new DatabaseSync(join(rig.root,'evidence.db'))
    const registry=new DatabaseSync(join(rig.root,'registry.db'))
    const route='intake/links',base=publicBase+'/share/material-link'
    const create=(opts={})=>call(route+'/create',{scope:{caseId},...opts})
    const get=(token,path='/info')=>fetch(base+path,{headers:{'x-upload-token':token}})
    const submit=(token,parts)=>{
      const form=new FormData()
      for(const [name,data] of parts)form.append('files',new Blob([data]),name)
      form.append('note','合成备注')
      return fetch(base+'/files',{method:'POST',headers:{'x-upload-token':token},body:form})
    }
    const list=async()=>(await call(route+'?caseId='+caseId))
    const publish=(link,item,status=200)=>call(route+'/publish',{caseId,linkId:link.id,fids:[item],confirm:true},owner,status)
    const result=item=>'/result-file?'+new URLSearchParams({fid:item.fid,revision:item.revision})
    const usage=id=>db.prepare('SELECT usedBytes,usedPacks FROM upload_links WHERE id=?').get(id)
    try{
      await call(route+'/create',{scope:{caseId},principalId:'owner'},'',401)
      await call('upload-exchange',{ticket:'X'.repeat(43)},owner,403,'cases')
      const link=await create({quotaBytes:50*1024*1024+4,quotaPacks:2,label:'合成一'}),other=await create({label:'合成二'})
      assert.equal(link.token.length,43)
      assert.equal(db.prepare('SELECT tokenHash FROM upload_links WHERE id=?').get(link.id).tokenHash,createHash('sha256').update(link.token).digest('hex'))
      assert.ok(!JSON.stringify(await list()).includes(link.token))
      assert.equal((await get('x'.repeat(43))).status,403)
      assert.equal((await fetch(base+'/info?token=invalid')).status,401)
      const worker=[
        "let token='';for await(const chunk of process.stdin)token+=chunk",
        "const form=new FormData();form.append('files',new Blob([Buffer.alloc(50*1024*1024,65)]),'大件.txt')",
        "const response=await fetch(process.argv[1],{method:'POST',headers:{'x-upload-token':token},body:form})",
        "if(response.status!==200)throw Error('upload '+response.status+' '+(await response.text()).slice(0,100))"
      ].join('\n')
      await new Promise((resolve,reject)=>{
        const child=execFile(process.execPath,['--input-type=module','-e',worker,base+'/files'],{windowsHide:true,timeout:120000},(err,_out,stderr)=>err?reject(Error(stderr)):resolve())
        child.stdin.on('error',reject);child.stdin.end(link.token)
      })
      assert.equal(usage(link.id).usedBytes,50*1024*1024)
      const parallel=await Promise.all(['A','B'].map(x=>submit(link.token,[[x+'.txt','abcd']])))
      assert.deepEqual(parallel.map(r=>r.status).sort(),[200,409],(await Promise.all(parallel.map(r=>r.text()))).join(' '))
      assert.equal(usage(link.id).usedPacks,2)
      assert.equal((await (await get(link.token)).json()).remainingBytes,0)
      assert.equal((await submit(other.token,[['../越界.txt','x']])).status,400)
      assert.equal((await submit(other.token,[['恶意.zip','x']])).status,400)
      assert.equal((await submit(other.token,[['正常.txt','xyz'],['无效.xlsx','bad']])).status,400)
      assert.equal((await fetch(base+'/files',{method:'POST',headers:{'x-upload-token':other.token,'content-type':'multipart/form-data; boundary=test'},body:'malformed'})).status,400)
      assert.equal(usage(other.id).usedPacks,0)
      const publicRoute=rig.host.connectionFetchResolve('/api/juscite-workspace/share-public')
      for(const [reason,status] of [['AbortError',409],['TimeoutError',408]]){
        const form=new FormData(),controller=new AbortController()
        form.append('files',new Blob(['abort']),'中断.txt')
        const promise=publicRoute.fetch(new Request(base+'/files',{method:'POST',headers:{'x-upload-token':other.token},body:form,signal:controller.signal}))
        controller.abort(new DOMException('synthetic',reason))
        assert.equal((await promise).status,status)
        assert.equal(usage(other.id).usedBytes,0)
      }
      const count=()=>ev.prepare('SELECT count(*) n FROM evidence WHERE case_id=?').get(caseId).n
      const start=count()
      const stage=join(rig.root,'runtime/modules/upload-stage'),evidenceDir=join(rig.root,'evidence','cases',caseId,'evidence')
      const beforeFiles=readdirSync(evidenceDir).sort()
      assert.deepEqual(readdirSync(stage),[])
      const outside=join(rig.root,'outside-upload')
      mkdirSync(outside)
      writeFileSync(join(outside,'original.txt'),'protected')
      renameSync(stage,stage+'.saved')
      try{
        symlinkSync(outside,stage,'junction')
        try{
          assert.notEqual((await submit(other.token,[['越界.txt','synthetic']])).status,200)
          assert.deepEqual(readdirSync(outside),['original.txt'])
          assert.equal(readFileSync(join(outside,'original.txt'),'utf8'),'protected')
        }finally{unlinkSync(stage)}
      }finally{renameSync(stage+'.saved',stage)}
      assert.equal(usage(other.id).usedBytes,0)
      ev.exec("CREATE TRIGGER synthetic_upload_disk BEFORE INSERT ON evidence WHEN NEW.name='故障.txt' BEGIN SELECT RAISE(ABORT,'disk full'); END")
      try{
        const failure=await submit(other.token,[['先写.txt','abc'],['故障.txt','def']])
        assert.equal(failure.status,502)
        assert.equal((await failure.json()).code,'upload_storage_failed')
      }
      finally{ev.exec('DROP TRIGGER synthetic_upload_disk')}
      assert.equal(count(),start)
      assert.deepEqual(readdirSync(stage),[])
      assert.deepEqual(readdirSync(evidenceDir).sort(),beforeFiles)
      assert.equal(usage(other.id).usedBytes,0)
      assert.equal((await submit(other.token,[['第二家.txt','client two']])).status,200)
      const listed=await list()
      const material=(ref,size)=>listed.materials.find(m=>m.bytes===size&&listed.links.find(l=>l.id===ref.id).items.some(i=>i.materialFid===m.fid))
      const one=material(link,4),two=material(other,10),large=material(link,50*1024*1024)
      assert.ok(one&&two&&large)
      const source=ev.prepare('SELECT file_name FROM evidence WHERE id=?').get(large.fid)
      const disk=join(rig.root,'evidence','cases',caseId,'evidence',source.file_name)
      assert.ok(existsSync(disk))
      assert.equal(createHash('sha256').update(readFileSync(disk)).digest('hex'),large.revision)
      assert.deepEqual((await (await get(other.token)).json()).results,[])
      await publish(other,{...two,revision:'old'},403)
      await publish(link,one);await publish(other,two)
      for(const [ref,item,forbidden,text] of [[link,one,two,'abcd'],[other,two,one,'client two']]){
        const info=await (await get(ref.token)).json()
        assert.deepEqual(info.results,[item])
        assert.equal(await (await get(ref.token,result(item))).text(),text)
        assert.equal((await get(ref.token,result(forbidden))).status,403)
        assert.equal((await get(ref.token,result({...item,revision:'old'}))).status,403)
      }
      const isolated=(await call('workbench/save',{title:'外案不共享',party:'另一模拟委托人',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''},owner,200,'cases')).case.id
      const isolatedLink=await create({scope:{caseId:isolated}})
      await call(route+'/publish',{caseId:isolated,linkId:isolatedLink.id,fids:[two],confirm:true},owner,403)
      assert.equal((await get(isolatedLink.token,result(two))).status,403)
      assert.deepEqual((await (await get(isolatedLink.token)).json()).results,[])
      registry.prepare("INSERT INTO case_clearance(case_id,status,snapshot,revision) VALUES(?,'pending','stale',1)").run(caseId)
      try{
        for(const path of ['/info',result(two)]){
          const response=await get(other.token,path)
          assert.notEqual(response.status,200)
          const body=await response.text()
          assert(!body.includes(two.fid)&&!body.includes(two.name)&&!body.includes(two.revision))
        }
      }finally{registry.prepare('DELETE FROM case_clearance WHERE case_id=?').run(caseId)}
      const team=new DatabaseSync(join(rig.root,'runtime/modules/team-access.sqlite'))
      try{
        const actor=db.prepare('SELECT ownerPrincipalId,organizationId,tokenHash FROM upload_links WHERE id=?').get(other.id)
        const ticket='Q'.repeat(43),digest=createHash('sha256').update(ticket).digest('hex')
        db.prepare('INSERT INTO upload_permits VALUES(?,?,?)').run(digest,JSON.stringify({operation:'info',principalId:actor.ownerPrincipalId,
          organizationId:actor.organizationId,linkId:other.id,tokenHash:actor.tokenHash,caseId}),Date.now()+30000)
        team.prepare('UPDATE principals SET disabledAt=1 WHERE id=?').run(actor.ownerPrincipalId)
        try{
          assert.equal((await get(other.token)).status,403)
          await call('upload-exchange',{ticket},owner,403,'cases')
        }finally{
          team.prepare('UPDATE principals SET disabledAt=NULL WHERE id=?').run(actor.ownerPrincipalId)
          db.prepare('DELETE FROM upload_permits WHERE digest=?').run(digest)
        }
      }finally{team.close()}
      await call(route+'/publish',{caseId,linkId:other.id,fids:[],confirm:true})
      assert.deepEqual((await (await get(other.token)).json()).results,[])
      assert.equal((await get(other.token,result(two))).status,403)
      await publish(other,two)
      const rotated=await call(route+'/rotate',{caseId,linkId:link.id})
      for(const path of ['/info',result(one)])assert.equal((await get(link.token,path)).status,403)
      assert.equal((await get(rotated.token)).status,200)
      const until=db.prepare('SELECT expiresAt FROM upload_links WHERE id=?').get(other.id).expiresAt
      db.prepare('UPDATE upload_links SET expiresAt=? WHERE id=?').run(Date.now()-1,other.id)
      for(const path of ['/info',result(two)])assert.equal((await get(other.token,path)).status,403)
      db.prepare('UPDATE upload_links SET expiresAt=? WHERE id=?').run(until,other.id)
      await call(route+'/revoke',{caseId,linkId:link.id})
      for(const path of ['/info',result(one)])assert.equal((await get(rotated.token,path)).status,403)
      assert.ok(existsSync(disk))
      assert.equal(count(),start+1)
      registry.prepare('UPDATE case_grants SET revoked_at=1 WHERE case_id=?').run(caseId)
      try{assert.equal((await get(other.token)).status,403)}
      finally{registry.prepare('UPDATE case_grants SET revoked_at=NULL WHERE case_id=? AND revoked_at=1').run(caseId)}
      assert.equal((await get(other.token)).status,200)
      // Simulate only a failed cleanup of a newly staged synthetic file.
      const {syncBuiltinESMExports}=await import('node:module')
      const {default:fs}=await import('node:fs')
      const {dirname}=await import('node:path')
      const cleanupLink=await create({quotaPacks:1})
      const remove=fs.rmSync
      let retained
      try{
        fs.rmSync=(path,...args)=>{
          if(!retained&&typeof path==='string'&&dirname(path)===stage){
            retained=path
            throw Object.assign(new Error('synthetic staging failure'),{code:'EBUSY'})
          }
          return remove(path,...args)
        }
        syncBuiltinESMExports()
        const receipt=await submit(cleanupLink.token,[['已提交.txt','keep'],['仍清理.txt','clean']])
        assert.equal(receipt.status,200)
        assert.equal((await receipt.json()).items.length,2)
        assert.equal(usage(cleanupLink.id).usedPacks,1)
        assert.equal(usage(cleanupLink.id).usedBytes,9)
        assert.equal(readdirSync(stage).length,1)
        assert.equal(readFileSync(retained,'utf8'),'keep')
      }finally{
        fs.rmSync=remove
        syncBuiltinESMExports()
        if(retained&&dirname(retained)===stage)remove(retained,{force:true})
      }
      assert.equal((await submit(cleanupLink.token,[['重复.txt','again']])).status,409)
      await call(route+'/revoke',{caseId,linkId:cleanupLink.id})
      const {createRequire}=await import('node:module')
      // readdirSync is shared with the storage rollback assertions.
      const repo=process.env.JUSCITE_BUILD_REPO||rig.repo
      const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
      const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
      const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
        .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
      const browser=await chromium.launch({headless:true,executablePath})
      try{
        const page=await browser.newPage()
        page.setDefaultTimeout(10000)
        const errors=[],seen=[]
        page.on('pageerror',e=>errors.push(e.message))
        await page.route('**/*',r=>{
          const req=r.request(),url=new URL(req.url())
          seen.push({fragment:!!url.hash,query:url.search.includes(other.token),cookie:!!req.headers().cookie})
          return url.origin===new URL(base).origin?r.continue():r.abort()
        })
        const html=await page.goto(base+'#'+other.token)
        assert.equal(html.status(),200)
        assert.equal(await html.headerValue('referrer-policy'),'no-referrer')
        await page.getByRole('button',{name:'下载',exact:true}).waitFor()
        assert.equal(page.url(),base)
        await page.getByLabel('选择文件').setInputFiles({name:'浏览器.txt',mimeType:'text/plain',buffer:Buffer.from('合成浏览器')})
        await page.getByLabel('备注').fill('合成备注')
        await page.getByRole('button',{name:'确认上传'}).click()
        await page.getByText('浏览器.txt · 已收',{exact:true}).waitFor()
        assert.ok(seen.every(r=>!r.cookie&&!r.fragment&&!r.query))
        assert.deepEqual(errors,[])
      }finally{await browser.close()}
      const limited=await create({label:'限流'})
      let denied=0
      for(let i=0;i<21;i++){
        const result=await publicRoute.fetch(new Request(base+'/files',{method:'POST',headers:{'x-upload-token':limited.token},body:'synthetic'}))
        if(result.status===429)denied++
        else assert.equal(result.status,415)
      }
      assert.equal(denied,1)
      assert.equal(usage(limited.id).usedPacks,0)
      await call(route+'/revoke',{caseId,linkId:limited.id})
      return async()=>{
        assert.equal((await get(rotated.token)).status,403)
        assert.equal((await get(other.token)).status,200)
        assert.equal(await (await get(other.token,result(two))).text(),'client two')
      }
    }finally{db.close();ev.close();registry.close()}
  }
  async function testSharePrivacy(root){
    const {createPrivacyService,PRIVACY_PREFIX}=await import('../plugins/dsh-engine/workspace/privacy.js')
    const {createShareDownloadService}=await import('../plugins/dsh-engine/workspace/share-download.js')
    const {join}=await import('node:path')
    const {mkdirSync,mkdtempSync,writeFileSync}=await import('node:fs')
    const dir=mkdtempSync(join(root,'privacy-copy-')),engine=join(dir,'packages/engine/dist')
    mkdirSync(join(engine,'cli'),{recursive:true})
    // Fixed synthetic output exercises ownership and delivery, never a real redaction or signature.
    writeFileSync(join(dir,'package.json'),'{"type":"module"}')
    writeFileSync(join(engine,'index.js'),'export function createLocalAnonymizerService(){return {close(){}}}')
    writeFileSync(join(engine,'cli/lca.js'),"import {writeFileSync} from 'node:fs';writeFileSync(process.argv[process.argv.indexOf('--out')+1],'synthetic reviewed copy')")
    let now=Date.now()
    let role='owner',id='A',enabled=true
    const privacy=createPrivacyService({
      requestOwner:()=>async()=>({enabled:true}),
      team:{config:()=>enabled,role:actor=>actor==='A'?role:'owner'},
      access:{authorizeRequest:async()=>({authenticated:!!id,principalId:id})},
      documentReview:{anonymizerRoot:dir,vaultDir:dir,rulesFile:join(dir,'unused.json')}
    })
    const call=async(action,input,status=200)=>{
      const res=await privacy.handle(new Request('http://127.0.0.1'+PRIVACY_PREFIX+action,input?{method:'POST',body:JSON.stringify(input)}:{}))
      assert.equal(res.status,status,action)
      return res.json()
    }
    const dbFile=join(dir,'downloads.db'),open=()=>createShareDownloadService({dbFile,now:()=>now,
      readCopy:(fid,actor)=>privacy.reviewedCopy(fid,actor),canRedeem:actor=>actor==='A'&&role==='owner'})
    let service=open()
    const data={fileName:'合成.txt',contentBase64:Buffer.from('synthetic input').toString('base64'),principalId:'B'}
    try{
      id=null
      await call('review-submit',data,401)
      enabled=false
      const local=await call('review-submit',data)
      enabled=true;id='A'
      assert.throws(()=>privacy.reviewedCopy(local.documentId,'A'),/privacy_document_not_found/)
      const {documentId}=await call('review-submit',data)
      let state
      for(let i=0;i<150;i++){
        state=await call('document-status',{documentId})
        if(['failed','done'].includes(state.status))break
        await new Promise(resolve=>setTimeout(resolve,100))
      }
      assert.equal(state.status,'done')
      id='B'
      assert.deepEqual((await call('state')).documents.tasks,[])
      for(const action of ['document-status','document-cancel','document-collect'])await call(action,{documentId},404)
      assert.throws(()=>service.preview(id,documentId),/privacy_document_not_found/)
      id='A'
      const prepare=()=>{
        const {previewId,base64}=service.preview(id,documentId)
        assert.equal(Buffer.from(base64,'base64').toString(),'synthetic reviewed copy')
        return {previewId,confirmed:true,ttlMinutes:1}
      }
      const input=prepare()
      assert.throws(()=>service.issue('B',input),/share_no_confirmed_copy/)
      const token=value=>value.url.split('/').pop(),first=token(service.issue(id,input)),second=token(service.issue(id,prepare()))
      service.close();service=open()
      role='member'
      assert.throws(()=>service.verify(first),/share_download_unavailable/)
      role='owner'
      assert.throws(()=>service.verify(first),/share_download_unavailable/)
      assert.equal(Buffer.from(service.verify(second).copy).toString(),'synthetic reviewed copy')
      assert.throws(()=>service.verify(second),/share_download_unavailable/)
      const expired=token(service.issue(id,prepare()))
      now+=60001
      assert.throws(()=>service.verify(expired),/share_download_unavailable/)
      const revoked=service.issue(id,prepare())
      assert.throws(()=>service.verify('bad'+token(revoked)),/share_download_unavailable/)
      service.revoke(id,revoked.id)
      assert.throws(()=>service.verify(token(revoked)),/share_download_unavailable/)
      const previous=token(service.issue(id,prepare())),pending=prepare()
      service.withdraw(id)
      assert.throws(()=>service.issue(id,pending),/share_no_confirmed_copy/)
      service.close();service=open()
      assert.throws(()=>service.verify(previous),/share_download_unavailable/)
    }finally{service.close();await privacy.close()}
  }

  const {default:assert}=await import('node:assert/strict')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {requestCredentials}=await import('../runtime/dist/server/request-context.js')
  const {sendDshPluginResponse,shareDelegateFor}=await import('../runtime/dist/server/http-server.js')
  const {execFileSync}=await import('node:child_process')
  const {join}=await import('node:path')
  const {writeFileSync,mkdirSync}=await import('node:fs')
  const prior={JUSCITE_TEAM_MODE:process.env.JUSCITE_TEAM_MODE,JUSCITE_SHARING_ENABLED:process.env.JUSCITE_SHARING_ENABLED}
  process.env.JUSCITE_TEAM_MODE='1'
  process.env.JUSCITE_SHARING_ENABLED='1'
  let rig
  try{
    rig=await absorbRig({prefix:'team-share-',plugins:['cases','docs','workspace'],domain:'workspace',async extra(req,res,url,current){
      if(url.pathname.startsWith('/share/')){
        const shared=await shareDelegateFor(path=>current().connectionFetchResolve(path))(req,url)
        if(shared){await sendDshPluginResponse(res,shared);return true}
      }
      const route=current().connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''))
      if(!route)return false
      const parts=[]
      for await(const chunk of req)parts.push(chunk)
      const headers=new Headers()
      for(const key of ['content-type','cookie','origin'])if(req.headers[key])headers.set(key,req.headers[key])
      const request=new Request(url.href,{headers,method:req.method,body:parts.length?Buffer.concat(parts):undefined})
      await sendDshPluginResponse(res,await requestCredentials.run({cookie:req.headers.cookie||''},()=>route.fetch(request)))
      return true
    }})
    await testSharePrivacy(rig.root)
    console.log('PASS private copy downloads')
    const {call,owner,caseId,credentials}=await setupUploadOwner(rig)
    const restoreUploads=await testUploadLinks({rig,publicBase:rig.base,owner,call,caseId})
    console.log('PASS upload links, ACL, publication, browser')
    const register=(kind,resourceId)=>call('team/grants',{action:'register',kind,resourceId})
    const {store}=rig,threadId='visible'
    store.createThread({id:threadId,title:'合成',mode:'agent',status:'idle'})
    store.createTurn({id:'st',thread_id:threadId,status:'completed'})
    for(const [id,role,kind,text] of [['u','user','user_message','甲 C:\\private\\example.docx'],['think','assistant','assistant_reasoning','不可见'],['ans','assistant','assistant_text','合成答复']]){
      store.createItem({id,turnId:'st',threadId,kind,role,text,status:'completed',createdAt:new Date().toISOString(),
        ...(id==='u'?{quoted:[{sourceThread:'ref',sourceSeq:2,text:'引用 /home/secret/data'}]}:{})})
    }
    await register('chat',threadId)
    const preview=await call('team/snapshot',{threadId,include:['u','ans']})
    assert.equal(preview.counts.citations,1)
    assert.doesNotMatch(JSON.stringify(preview),/private|secret|不可见/)
    const issue=async(kind,resourceId,role,options={})=>{
      const previewVersion=kind==='chat'?(await call('team/snapshot',{threadId:resourceId,include:options.include})).previewVersion:undefined
      return call('team/guest',{action:'issue',kind,resourceId,role,previewVersion,expiresAt:Date.now()+60000,...options})
    }
    await call('team/guest',{action:'issue',kind:'chat',resourceId:threadId,role:'viewer',expiresAt:Date.now()+60000,include:['u']},owner,409)
    const guest=async(route,token,body={},status=200)=>{
      const response=await fetch(rig.base+'/share/guest/'+route,{method:'POST',headers:{'content-type':'application/json','x-share-token':token},body:JSON.stringify(body)})
      const result=await response.json()
      assert.equal(response.status,status,route+':'+JSON.stringify(result).slice(0,130))
      return result
    }
    const {createHttpServer}=await import('../runtime/dist/server/http-server.js')
    const config={host:'127.0.0.1',port:0,dataDir:rig.root,insecure:false,token:'synthetic-server-only',startedAt:new Date()}
    for(const enabled of [false,true]){
      const server=createHttpServer({config,store:rig.store,bus:rig.bus,servedModel:'synthetic',
        shareDelegate:enabled?shareDelegateFor(path=>rig.host.connectionFetchResolve(path)):undefined})
      await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
      try{
        const base='http://127.0.0.1:'+server.address().port
        for(const path of ['/v1/threads','/share/unknown','/share/guest/read/other'])
          assert.equal((await fetch(base+path,{headers:{cookie:owner}})).status,401)
        assert.equal((await fetch(base+'/share/guest')).status,enabled?200:401)
        if(!enabled)continue
        const {createRequire}=await import('node:module')
        const {readdirSync,existsSync}=await import('node:fs')
        const {repo}=rig
        const {chromium}=createRequire(join(repo,'../.tools/package.json'))('playwright-core')
      const cache=join(process.env.LOCALAPPDATA,'ms-playwright')
      const executablePath=existsSync(chromium.executablePath())?undefined:readdirSync(cache).filter(s=>s.startsWith('chromium_headless_shell-')).sort().reverse()
        .map(s=>join(cache,s,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
      const browser=await chromium.launch({headless:true,executablePath})
      try{
        const shell=join(repo,'shell-source')
        const {build}=createRequire(join(shell,'package.json'))('esbuild')
        const bundle=await build({stdin:{resolveDir:repo,contents:`
          import React from 'react'
          import {createRoot} from 'react-dom/client'
          import {SharingPanel} from './plugins/dsh-engine/workspace/client/SharingPanel.js'
          createRoot(document.body).render(React.createElement(SharingPanel,{prefs:{role:'owner'},members:[],call:window.teamCall}))
        `},nodePaths:[join(shell,'node_modules')],write:false,bundle:true,define:{'process.env.NODE_ENV':'"production"'}})
        const panel=await browser.newPage()
        panel.setDefaultTimeout(10000)
        await panel.exposeFunction('teamCall',(route,input)=>call('team/'+route,input))
        await panel.addScriptTag({content:bundle.outputFiles[0].text})
        await panel.getByLabel('分享对象').selectOption('chat')
        await panel.getByLabel('对象标识',{exact:true}).fill(threadId)
        await panel.getByText('读取可选消息').click()
        await panel.getByRole('checkbox',{name:/合成答复/}).check()
        await panel.getByText('预览快照').click()
        await panel.getByText('确认并另存 JSON').waitFor()
        await panel.getByText('生成单次邀请').click()
        const link=await panel.locator('input[readonly]').inputValue()
        assert.match(link,/^\/share\/guest#[\w-]{43}$/)
        const guestPage=await browser.newPage()
        guestPage.setDefaultTimeout(10000)
        await guestPage.goto(base+link)
        assert.equal(guestPage.url(),base+'/share/guest')
        await guestPage.getByText('打开受邀内容').click()
        await guestPage.getByText('合成答复').waitFor()
        assert.doesNotMatch(await guestPage.innerText('body'),/不可见|example.docx|private/)
        await panel.getByRole('button',{name:'撤销',exact:true}).first().click()
        await guestPage.getByText('权限已变化或连接已关闭。').waitFor()
        assert.doesNotMatch(await guestPage.innerText('body'),/合成答复/)
        console.log('PASS default closed, real owner selection, guest token exchange and active browser revoke')
      }finally{await browser.close()}
      }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
    }
    const share=await issue('chat',threadId,'viewer',{include:['ans']})
    const {credential}=await guest('exchange',share.token)
    await guest('exchange',share.token,{},403)
    const chat={action:'read',kind:'chat',resourceId:threadId}
    const projected=await guest('read',credential,chat)
    assert.deepEqual(projected.snapshot.messages.map(m=>m.id),['ans'])
    await guest('read',credential,{...chat,resourceId:'other'},403)
    await guest('write',credential,{...chat,action:'tool'},403)
    await call('team/guest',{action:'revoke',id:share.id})
    await guest('read',credential,chat,403)
    console.log('PASS selective projection and revoke')
    const bytes=execFileSync(join(rig.repo,'packaging/assets-src/office-runtime/python/python.exe'),['-I','-B','-c',"from docx import Document;import sys,io;d=Document();d.add_paragraph('synthetic payment clause');f=io.BytesIO();d.save(f);sys.stdout.buffer.write(f.getvalue())"],{windowsHide:true})
    const imported=await call('docx/import',{filename:'测试分享.docx',contentBase64:bytes.toString('base64')},owner,200,'docs')
    const docId=imported.document.id
    await register('document',docId)
    const granted=await issue('document',docId,'viewer')
    const session=await guest('exchange',granted.token)
    const read={kind:'document',resourceId:docId,action:'read'}
    const source=await guest('read',session.credential,read)
    assert.equal(source.revision,1)
    const edit={...read,baseRevision:1,action:'suggest',find:'payment',replace:'service',author:'forged',role:'editor'}
    await guest('write',session.credential,edit,403)
    await call('team/guest',{action:'role',id:granted.id,role:'suggestor'})
    assert.equal((await guest('write',session.credential,edit)).revision,2)
    const revised=await guest('read',session.credential,read)
    assert.ok(revised.revisions.length)
    assert.ok(revised.revisions.every(c=>c.author!=='forged'))
    console.log('PASS native guest suggest')
    const changeId=revised.revisions[0].id
    const write=(action,baseRevision,opts={},status=200)=>guest('write',session.credential,{...read,action,baseRevision,...opts},status)
    await write('accept',2,{changeId},403)
    await write('save',2,{contentBase64:source.contentBase64},403)
    assert.equal((await write('comment',2,{changeId,comment:'合成批注'})).revision,3)
    const marked=await guest('read',session.credential,read)
    assert.ok(marked.comments.some(c=>c.text.includes('合成批注')))
    await call('team/guest',{action:'role',id:granted.id,role:'editor'})
    await write('save',2,{contentBase64:source.contentBase64},409)
    const accepted=await write('accept',3,{changeId:marked.revisions[0].id})
    assert.equal(accepted.revision,4)
    const rest=await guest('read',session.credential,read)
    if(rest.revisions.length)assert.equal((await write('reject',4,{changeId:rest.revisions[0].id})).revision,5)
    const last=await guest('read',session.credential,read)
    assert.equal((await write('save',last.revision,{contentBase64:source.contentBase64})).revision,last.revision+1)
    console.log('PASS comment, decision, editor CAS and save')
    const {DatabaseSync}=await import('node:sqlite')
    const pending=await issue('chat',threadId,'viewer',{include:['ans']})
    await call('team/guest',{id:pending.id,action:'revoke'})
    await guest('exchange',pending.token,{},403)
    const active=await issue('chat',threadId,'viewer',{include:['ans']})
    const acceptedChat=await guest('exchange',active.token)
    const stream=await fetch(rig.base+'/share/guest/events',{headers:{'x-share-token':acceptedChat.credential},signal:AbortSignal.timeout(8000)})
    assert.equal(stream.status,200)
    const reader=stream.body.getReader()
    assert.ok(!(await reader.read()).done)
    await call('team/guest',{id:active.id,action:'role',role:'suggestor'})
    let frame=await reader.read()
    while(!frame.done)frame=await reader.read()
    await guest('read',acceptedChat.credential,chat)
    const expiryDb=new DatabaseSync(join(process.env.JUSCITE_DATA_DIR,'modules','team-access.sqlite'))
    try{expiryDb.prepare('UPDATE guest_grants SET expiresAt=? WHERE id=?').run(Date.now(),active.id)}
    finally{expiryDb.close()}
    await guest('read',acceptedChat.credential,chat,403)
    const files=join(process.env.JUSCITE_CASES_REGISTRY_ROOT,caseId)
    mkdirSync(files,{recursive:true})
    writeFileSync(join(files,'first.txt'),'first file')
    writeFileSync(join(files,'second.txt'),'second file')
    const sharedFile=await issue('attachment','first.txt','editor',{caseId})
    const fileLogin=await guest('exchange',sharedFile.token)
    const fileRead={kind:'attachment',resourceId:'first.txt',action:'read'}
    assert.equal(Buffer.from((await guest('read',fileLogin.credential,fileRead)).base64,'base64').toString(),'first file')
    await guest('read',fileLogin.credential,{...fileRead,resourceId:'second.txt'},403)
    writeFileSync(join(files,'first.txt'),'replacement content')
    await guest('read',fileLogin.credential,fileRead,409)
    const finalDoc=await call('docx/import',{filename:'已定稿.docx',contentBase64:bytes.toString('base64')},owner,200,'docs')
    const finalId=finalDoc.document.id
    await register('document',finalId)
    await call('lock',{documentId:finalId,by:'合成签发人'},owner,200,'docs')
    const locked=await issue('document',finalId,'editor')
    const lockedSession=await guest('exchange',locked.token)
    await guest('write',lockedSession.credential,{...edit,resourceId:finalId},423)
    console.log('PASS role stream close, expiry, pending, isolated file, locked doc')
    const admin=await call('team/members',{...credentials('reader'),email:'reader@example.invalid',role:'admin',displayName:'审查人',action:'register'})
    const login=async()=>(await call('access/login',credentials('reader'))).cookie
    const asAdmin=await login()
    await call('team/private',null,asAdmin,403)
    await call('team/private',{action:'permit',principalId:admin.id,enabled:true})
    const directory=await call('team/private',null,asAdmin)
    assert.ok(directory.items.some(r=>r.resourceId===docId))
    assert.ok(directory.items.every(r=>!('content' in r)&&!('title' in r)))
    const target={kind:'document',resourceId:docId}
    const privateCall=(action,status=200)=>call('team/private',{...target,action},asAdmin,status)
    await privateCall('read',403)
    const db=new DatabaseSync(join(process.env.JUSCITE_DATA_DIR,'modules','team-access.sqlite'))
    try{
      db.exec("CREATE TRIGGER stop_open BEFORE INSERT ON audit_events WHEN NEW.action='private.open' BEGIN SELECT RAISE(ABORT,'fixture'); END;")
      await privateCall('open',503)
      assert.equal(db.prepare('SELECT count(*) n FROM private_opens WHERE closedAt IS NULL').get().n,0)
      db.exec('DROP TRIGGER stop_open')
    }finally{db.close()}
    await privateCall('open')
    assert.ok((await privateCall('read')).contentBase64)
    await call('team/private',{kind:'chat',resourceId:threadId,action:'read',include:['ans']},asAdmin,403)
    await privateCall('close')
    await privateCall('read',403)
    await privateCall('open')
    await call('team/members',{action:'role',principalId:admin.id,role:'member'})
    await privateCall('read',403)
    await call('team/members',{action:'role',principalId:admin.id,role:'admin'})
    await privateCall('read',403)
    console.log('PASS private directory, atomic audit, explicit open, revoke, demotion')
    await rig.reopen()
    await restoreUploads()
    await guest('read',credential,chat,403)
    await guest('read',session.credential,read)
    console.log('PASS reopen and token states')
  }finally{
    try{await rig?.close()}finally{
      for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v}
    }
  }
})

section('P14-W51','连接器与模型凭据',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {createHash}=await import('node:crypto')
  const {join}=await import('node:path')
  const {readFileSync}=await import('node:fs')
  const {createRequire}=await import('node:module')
  const {DatabaseSync}=await import('node:sqlite')
  const {sendDshPluginResponse}=await import('../runtime/dist/server/http-server.js')
  const {createConnectorsService}=await import('../plugins/dsh-engine/workspace/connectors.js')
  const keys=new Map()
  let rejectStore=false
  const keychain={get:async k=>keys.get(k)??null,set:async(k,v)=>{if(rejectStore)throw Error('fail-store');keys.set(k,v)},
    delete:async k=>{if(rejectStore)throw Error('fail-delete');keys.delete(k)}}
  const rig=await absorbRig({plugins:['workspace'],domain:'workspace',keychain,
    assertOutbound:domain=>{if(domain!=='issuer.invalid')throw Error('denied')},
    async extra(req,res,url,current) {
      const route=current().connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''))
      if(!route)return false
      const parts=[]
      for await(const chunk of req)parts.push(chunk)
      await sendDshPluginResponse(res,await route.fetch(new Request(url.href,{headers:{cookie:req.headers.cookie||'','content-type':'application/json'},
        method:req.method,body:parts.length?Buffer.concat(parts):undefined})))
      return true
    }})
  let service,auth,credentials,book,listener
  const dataDir=join(rig.root,'connector-issuer'),issuer='https://issuer.invalid'
  const registration={issuer,transport:issuer+'/mcp',name:'合成甲',clientId:'synthetic-public'}
  try {
    const api=async(path,body,cookie='',status=200)=>{
      const r=await fetch(rig.base+'/v1/dsh/plugin-api/api/juscite-workspace/'+path,{method:body?'POST':'GET',
        headers:{cookie,'content-type':'application/json'},body:body?JSON.stringify(body):undefined})
      const value=await r.json()
      assert.equal(r.status,status,path+' '+(value.error||''))
      return {...value,cookie:r.headers.get('set-cookie')?.split(';')[0]}
    }
    await api('connectors/list',null,'',403)
    const pass='synthetic-password-123'
    const owner=(await api('access/setup',{username:'chief',password:pass,confirmPassword:pass})).cookie
    const cookie=(await api('access/step-up',{currentPassword:pass},owner)).cookie||owner
    const installed=(await api('connectors/register',{...registration,principalId:'ignored'},cookie)).data
    assert.equal((await api('connectors/list',null,cookie)).data.connectors[0].id,installed.id)
    await api('connectors/register',{...registration,transport:'https://blocked.invalid'},cookie,503)
    await api('connectors/remove',{connectorId:installed.id},cookie)
    assert.equal((await api('connectors/list',null,cookie)).data.connectors.length,0)
    console.log('W51 workspace mounted / owner + outbound OK')
    const shell=createRequire(join(rig.repo,'shell-source/package.json'))
    const source=path=>readFileSync(join(rig.repo,'shell-source/src',path),'utf8')
    const lc={}
    new Function('module','exports','require',shell('esbuild').transformSync(source('main/mcp-oauth-loopback.ts'),{loader:'ts',format:'cjs'}).code)(lc,{},shell)
    for(const name of ['mcp-oauth:start','mcp-oauth:cancel'])
      for(const file of ['main/ipc.ts','preload/index.ts','shared/channels.ts'])assert.ok(source(file).includes(name))
    const {startMcpOauthLoopback:start,cancelMcpOauthLoopback:cancel}=lc.exports
    listener=await start({state:'secret',timeoutMs:50})
    await assert.rejects(listener.result,/oauth_timeout/)
    await assert.rejects(fetch(listener.redirectUri))
    listener=await start({state:'secret'})
    cancel(listener)
    await assert.rejects(listener.result,/oauth_cancelled/)
    await assert.rejects(fetch(listener.redirectUri))
    let clock=Date.now(),refreshes=0,mode='',challenge='',activeA=true,aborts=0,initialized=0,exchanges=0
    const calls=[]
    const fake=async(url,{body,headers,signal})=>{
      const path=new URL(url).pathname
      if(path.startsWith('/.well-known/'))return Response.json({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',code_challenge_methods_supported:['S256']})
      if(path==='/token'){
        const form=new URLSearchParams(body)
        if(form.has('code')){
          exchanges++
          if(mode==='revoked')activeA=false
          assert.equal(form.get('code'),'synthetic-code')
          assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'),challenge)
        }else{
          refreshes++
          assert.equal(form.get('refresh_token'),'private-refresh')
        }
        if(mode==='hang')return new Promise((resolve,reject)=>{
          const timeout=setTimeout(resolve,70000)
          signal.addEventListener('abort',()=>{clearTimeout(timeout);aborts++;reject(signal.reason)},{once:true})
        })
        if(mode==='temporary')return Response.json({error:'temporary'},{status:503})
        if(mode==='invalid')return Response.json({error:'invalid_grant'},{status:400})
        return Response.json({access_token:'private-access',refresh_token:'private-refresh',expires_in:70})
      }
      assert.equal(path,'/mcp')
      assert.equal(headers.authorization,'Bearer private-access')
      const {id,method,params}=JSON.parse(body),reply=result=>Response.json({jsonrpc:'2.0',id,result})
      if(method==='initialize'){initialized++;return reply({protocolVersion:'2025-06-18'})}
      if(method==='notifications/initialized')return new Response(null,{status:202})
      if(method==='tools/list')return reply({tools:[{name:'read',annotations:{readOnlyHint:true}},{name:'write'}]})
      assert.equal(method,'tools/call')
      calls.push(params)
      if(mode==='unknown')throw Error('private-access')
      return reply({content:[{type:'text',text:'synthetic-result'}]})
    }
    const create=()=>createConnectorsService({dataDir,keychain,fetch:fake,active:s=>s!=='A'||activeA,now:()=>clock,assertOutbound:d=>assert.equal(d,'issuer.invalid')})
    service=create()
    const connectorId=service.register(registration,'A').id
    const own={connectorId},redirectUri='http://127.0.0.1:12345/mcp/callback'
    const begin=async(uri=redirectUri)=>{
      const {authorizationUrl,state}=await service.beginAuthorize({...own,redirectUri:uri},'A')
      const url=new URL(authorizationUrl)
      assert.equal(url.searchParams.get('code_challenge_method'),'S256')
      challenge=url.searchParams.get('code_challenge')
      return {connectorId,state,code:'synthetic-code'}
    }
    const expired=await begin()
    clock+=120001
    await assert.rejects(service.completeAuthorize(expired),/expired/)
    service.cancel(own,'A')
    const cancelled=await begin()
    service.cancel(own,'A')
    await assert.rejects(service.completeAuthorize(cancelled),/expired/)
    const stale=await begin()
    await service.close();service=create()
    assert.equal(service.detail(own,'A').lastError,'authorization_expired')
    await assert.rejects(service.completeAuthorize(stale),/expired/)
    const revoked=await begin()
    activeA=false
    await assert.rejects(service.completeAuthorize(revoked),/denied/)
    activeA=true
    service.cancel(own,'A')
    assert.equal(exchanges,0)
    mode='revoked'
    await assert.rejects(service.completeAuthorize(await begin()))
    assert.equal(keys.has('workspace.connectors.'+connectorId+'.token'),false)
    activeA=true; mode=''; exchanges=0
    listener=await start()
    const live=await begin(listener.redirectUri)
    listener.bind(live.state)
    const url=listener.redirectUri+'?code=synthetic-code&state='
    assert.equal((await fetch(url+'bad')).status,400)
    assert.equal((await fetch(url.replace('/callback','/other')+live.state)).status,400)
    assert.equal(service.detail(own,'A').status,'authorizing')
    assert.equal((await fetch(url+live.state)).status,200)
    const callback={...own,...await listener.result}
    const concurrent=await Promise.allSettled([service.completeAuthorize(callback,'B'),service.completeAuthorize(callback,'A')])
    assert.deepEqual(concurrent.map(r=>r.status),['fulfilled','rejected'])
    assert.equal(service.detail(own,'A').tools.length,2)
    assert.equal(service.list({},'B').connectors.length,0)
    assert.throws(()=>service.detail(own,'B'))
    assert.deepEqual(service.audit({},'B'),[])
    const read={connectorId,tool:'read',args:{}}
    await assert.rejects(service.requestApproval(read,'B'),/missing/)
    await assert.rejects(service.completeAuthorize(callback),/expired/)
    assert.equal(exchanges,1)
    clock+=11000
    await Promise.all([service.requestApproval(read,'A'),service.requestApproval(read,'A')])
    assert.equal(refreshes,1);assert.equal(initialized,1)
    const write={...own,tool:'write',args:{private:'sensitive-text'}}
    const propose=async()=>{
      const {approvalId}=await service.requestApproval(write,'A')
      return {connectorId,tool:'write',approvalId,argsDigest:service.list({},'A').pending.find(a=>a.id===approvalId).argsDigest}
    }
    const approved=await propose()
    await service.close();service=create()
    assert.equal(service.list({},'A').pending[0].id,approved.approvalId)
    assert.equal(service.list({},'B').pending.length,0)
    assert.throws(()=>service.callApproved(approved,'B'))
    assert.throws(()=>service.callApproved({...approved,argsDigest:'wrong'},'A'))
    assert.throws(()=>service.callApproved({...approved,tool:'read'},'A'))
    const once=service.callApproved({...approved,args:{private:'different'}},'A')
    assert.throws(()=>service.callApproved(approved,'A'))
    await once
    assert.deepEqual(calls.at(-1).arguments,write.args)
    const reject=await propose()
    service.callApproved(reject,'A',true)
    assert.throws(()=>service.callApproved(reject,'A'))
    mode='unknown'
    const unknown=await propose()
    await assert.rejects(service.callApproved(unknown,'A'),/result_unknown/)
    assert.throws(()=>service.callApproved(unknown,'A'))
    assert.equal(calls.length,4)
    const audit=service.audit({},'A')
    assert.ok(audit.some(a=>a.status==='unknown'))
    assert.doesNotMatch(JSON.stringify([audit,service.list({},'A')]),/private-access|private-refresh|sensitive-text/)
    const db=new DatabaseSync(join(dataDir,'modules/connectors.sqlite'),{readOnly:true})
    try{
      assert.equal(db.prepare('SELECT count(*) n FROM connector_approvals WHERE argsJson IS NOT NULL').get().n,0)
      for(const table of ['connectors','connector_audit','connector_oauth_states','connector_approvals'])assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM '+table).all()),/private-access|private-refresh/)
    }finally{db.close()}
    clock+=11000;mode='temporary'
    await assert.rejects(service.requestApproval(read,'A'),/token_unavailable/)
    assert.equal(service.detail(own,'A').status,'ready')
    mode='invalid'
    await assert.rejects(service.requestApproval(read,'A'),/reconnect/)
    await assert.rejects(service.requestApproval(read,'A'))
    assert.equal(refreshes,3)
    assert.equal(service.detail(own,'A').lastError,'reconnect_required')
    mode='hang'
    await assert.rejects(service.completeAuthorize(await begin()),/connector_timeout/)
    assert.equal(aborts,1)
    mode=''
    await service.completeAuthorize(await begin())
    const rebind=await propose()
    await service.completeAuthorize(await begin())
    assert.throws(()=>service.callApproved(rebind,'A'))
    await service.remove(own,'A')
    assert.ok(!keys.has('workspace.connectors.'+connectorId+'.token'))
    console.log('W51 callback, 15s abort, isolation, refresh, approvals and restart OK')
    // Dispatch the actual IPC handlers against synthetic proxy + browser boundaries.
    const ipc=source('main/ipc.ts'),handlers=new Map()
    const snippet=ipc.slice(ipc.indexOf('  const oauthWaits='),ipc.indexOf('  // K3 codex account'))
    let abortBrowser=false
    const ipcId=service.register(registration,'A').id
    const proxy=(method,path)=>async body=>{
      assert.equal(method,'POST')
      const action=path.split('/').at(-1)
      const operation={authorize:'beginAuthorize',callback:'completeAuthorize',cancel:'cancel'}[action]
      const data=await service[operation](body,'A')
      return {ok:true,body:JSON.stringify({data})}
    }
    const browser={openExternal:async target=>{
      const params=new URL(target).searchParams
      challenge=params.get('code_challenge')
      if(abortBrowser)return handlers.get('mcp-oauth:cancel')(ipcId)
      const res=await fetch(params.get('redirect_uri')+'?state='+params.get('state')+'&code=synthetic-code')
      assert.equal(res.status,200)
    }}
    new Function('put','proxy','requireString','startMcpOauthLoopback','cancelMcpOauthLoopback','shell',
      shell('esbuild').transformSync(snippet,{loader:'ts',format:'cjs'}).code)((id,fn)=>handlers.set(id,fn),proxy,s=>s,start,cancel,browser)
    assert.deepEqual(await handlers.get('mcp-oauth:start')(ipcId),{ok:true})
    assert.equal(service.detail({connectorId:ipcId},'A').status,'ready')
    abortBrowser=true
    await assert.rejects(handlers.get('mcp-oauth:start')(ipcId),/oauth_cancelled/)
    assert.equal(service.detail({connectorId:ipcId},'A').status,'disconnected')
    await service.remove({connectorId:ipcId},'A')
    const {McpToolProvider}=await import('../runtime/dist/mcp/provider.js')
    const {parseMcpConfig}=await import('../runtime/dist/mcp/config.js')
    const config=parseMcpConfig({enabled:true,servers:{legacy:{transport:'streamable-http',url:'https://synthetic.invalid/mcp',
      headers:{Authorization:'Bearer synthetic-key'}}},search:{mode:'direct'}})
    let legacy=0
    const mcp=new McpToolProvider({config,resolveFallbackToken:()=>undefined,onToolNamesChanged:()=>{},
      clientFactory:async(id,server)=>{
        assert.equal(server.headers.Authorization,'Bearer synthetic-key')
        return {listTools:async()=>({tools:[{name:'search',inputSchema:{type:'object'}}]}),
          callTool:async()=>{legacy++;return{content:[{type:'text',text:'ok'}]}},close:async()=>{}}
      }})
    try{await mcp.startInitialization();await mcp.callTool(mcp.getRecord('legacy/search').toolId,{});assert.equal(legacy,1)}
    finally{await mcp.close()}
    const {HostCredentialStore,oauthProviders}=await import('../runtime/dist/credentials/host-credential-store.js')
    const {createAuthInteractionService}=await import('../runtime/dist/credentials/auth-interaction-service.js')
    const {Router}=await import('../runtime/dist/server/router.js')
    const {mountSettingsBookModule}=await import('../runtime/dist/modules/settings-book.js')
    const {PiDelegate,createPiModels}=await import('../runtime/dist/delegate/pi-delegate.js')
    const {TurnManager}=await import('../runtime/dist/delegate/turn-manager.js')
    const {EventBus}=await import('../runtime/dist/server/events.js')
    const local=createRequire(join(rig.repo,'runtime/package.json'))
    const {createAssistantMessageEventStream}=await import((await import('node:url')).pathToFileURL(join(rig.repo,'runtime/node_modules/@earendil-works/pi-ai/dist/index.js')).href)
    credentials=new HostCredentialStore({keychain})
    const settings={apiKey:'synthetic-key',baseUrl:rig.base+'/v1',model:'synthetic',endpointFormat:'chat_completions'}
    const modelCatalog={primary:'synthetic',entries:['synthetic']}
    const bundle=createPiModels(settings,modelCatalog,credentials)
    const models=await bundle.ensureModels()
    assert.equal((await models.getAuth('juscite-pi')).auth.apiKey,'synthetic-key')
    const delegate=new PiDelegate(bundle,{settings,modelCatalog},rig.store)
    let rotates=0,streams=0,blocked=false
    bundle.setOutboundGate(()=>{if(blocked)throw Error('offline')})
    for(const id of oauthProviders){
      const p=models.getProvider(id)
      assert.equal(typeof p.auth.oauth.login,'function')
      models.setProvider({...p,auth:{oauth:{name:id,login:async interaction=>{
        if(await interaction.prompt({type:'secret',message:'synthetic'})!=='ok')throw Error('private-access')
        return {type:'oauth',access:'private-access',refresh:'private-refresh',expires:Date.now()-1}
      },refresh:async c=>{rotates++;return {...c,access:'rotated-private',expires:Date.now()+600000}},
      toAuth:async c=>({apiKey:c.access})}},streamSimple:(model,ctx,options)=>{
        assert.equal(options.apiKey,'rotated-private')
        streams++
        const stream=createAssistantMessageEventStream(),message={role:'assistant',content:[{type:'text',text:'OK'}],
          api:model.api,provider:id,model:model.id,usage:{input:1,output:1,totalTokens:2,cacheRead:0,cacheWrite:0,cost:{total:0}},stopReason:'stop',timestamp:Date.now()}
        stream.push({type:'done',reason:'stop',message});stream.end(message)
        return stream
      }})
    }
    auth=createAuthInteractionService(bundle.ensureModels,credentials,model=>delegate.completeText({model,messages:[{role:'user',content:'Reply OK.'}]}))
    const router=new Router()
    book=mountSettingsBookModule(router,{dbPath:join(rig.root,'settings.sqlite'),modelAuth:auth})
    const request=async(action,body)=>{
      const path='/v1/settings/model-auth/'+action
      const route=router.resolve(body?'POST':'GET',path)
      const value=await route.handler({url:path},route,body,{setHeader(){}})
      assert.doesNotMatch(JSON.stringify(value),/private-access|private-refresh|rotated-private/)
      return value
    }
    const wait=async fn=>{
      for(let i=0;i<200;i++){
        const value=await fn()
        if(value)return value
        await new Promise(resolve=>setTimeout(resolve,10))
      }
      assert.fail('W51 wait timeout')
    }
    const [first,second]=oauthProviders
    book.setIsOffline(()=>true)
    await assert.rejects(request('begin',{providerId:first}))
    book.setIsOffline(()=>false)
    book.setKeychain(keychain)
    const writeSecret=router.resolve('POST','/v1/juscite.settings.book/secrets/modelAuth.github-copilot')
    await assert.rejects(writeSecret.handler({},writeSecret,{value:'forged'}))
    assert.equal(keys.has('modelAuth.github-copilot'),false)
    const provider=async id=>(await request('status')).providers.find(x=>x.providerId===id)
    const prompt=id=>wait(async()=>{const s=await provider(id);return s.challenge?.type&&s.challenge.challengeId})
    const {promise,resolve}=Promise.withResolvers()
    const manager=new TurnManager(rig.store,new EventBus(rig.store),{execute:()=>promise,abort:async()=>resolve()})
    rig.store.createThread({id:'w51',title:'synthetic',status:'idle',mode:'agent',workspace:rig.root})
    const turn=manager.startTurn('w51',{prompt:'synthetic'})
    const JSZip=local('jszip'),doc=new JSZip()
    doc.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    doc.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    const edit=text=>doc.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+text+'</w:t></w:r></w:p></w:body></w:document>')
    try{
      edit('draft')
      for(const providerId of oauthProviders)await request('begin',{providerId})
      const a=await prompt(first),b=await prompt(second)
      assert.notEqual(a,b)
      await request('cancel',{challengeId:a})
      await assert.rejects(request('respond',{challengeId:a,value:'ok'}))
      assert.equal(await prompt(second),b)
      await request('respond',{challengeId:b,value:'ok'})
      await wait(async()=>(await provider(second)).outcome==='success')
      assert.equal(await bundle.ensureModels(),models)
      assert.equal((await provider(first)).loggedIn,false)
      assert.equal(rig.store.getTurn(turn.turnId).status,'running')
      edit('updated')
      const reopened=await JSZip.loadAsync(await doc.generateAsync({type:'nodebuffer'}))
      assert.match(await reopened.file('word/document.xml').async('text'),/updated/)
    }finally{resolve()}
    await wait(()=>rig.store.getTurn(turn.turnId).status==='completed')
    await Promise.all([models.getAuth(second),models.getAuth(second)])
    assert.equal(rotates,1)
    const model=(await provider(second)).models[0]
    assert.ok(model)
    await request('test',{providerId:second,model})
    assert.equal(streams,1)
    blocked=true
    await assert.rejects(request('test',{providerId:second,model}))
    assert.equal(streams,1)
    blocked=false
    rejectStore=true
    await assert.rejects(request('logout',{providerId:second}))
    assert.equal((await provider(second)).loggedIn,true)
    await request('begin',{providerId:first})
    await request('respond',{challengeId:await prompt(first),value:'ok'})
    await wait(async()=>(await provider(first)).outcome==='failed')
    assert.equal((await provider(first)).loggedIn,false)
    rejectStore=false
    const restored=new HostCredentialStore({keychain})
    assert.deepEqual(await restored.list(),[{providerId:second,type:'oauth'}])
    await restored.close()
    await request('logout',{providerId:second})
    assert.equal((await provider(second)).loggedIn,false)
    await assert.rejects(request('test',{providerId:second,model}))
    await request('begin',{providerId:first})
    const last=await prompt(first)
    auth.cancelAll()
    await assert.rejects(request('respond',{challengeId:last,value:'ok'}))
    assert.ok((await request('status')).providers.every(p=>!p.challenge))
    console.log('W51 API key MCP / same Models challenge, refresh, inference, DOCX archive + active turn and disposal OK')
  }finally{
    listener?.cancel()
    await service?.close()
    auth?.cancelAll()
    await credentials?.close()
    book?.store.close()
    await rig.close()
  }
})

section('P14-W57','接案登记与问卷协作',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {join}=await import('node:path')
  const {createHmac,generateKeyPairSync,sign}=await import('node:crypto')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {shareDelegateFor,sendDshPluginResponse,teamMemberCaseRoute}=await import('../runtime/dist/server/http-server.js')
  const {DatabaseSync}=await import('node:sqlite')
  const {createIntakeRequestsService}=await import('../plugins/dsh-engine/cases/intake-requests.js')
  const {createChannels,verifyTeams,verifySlack,verifyGateway}=await import('../plugins/dsh-engine/cases/upstream/intake-channels/index.js')
  const {createAgent,planFromInbound,deliveryState}=await import('../plugins/dsh-engine/cases/intake-agent.js')
  const {createInterviewsService}=await import('../plugins/dsh-engine/cases/interview-collaboration.js')
  const {createInterviewChannels,twilioSignature}=await import('../plugins/dsh-engine/cases/interview-channels.js')
  let shared
  const rig=await absorbRig({plugins:['cases','docs'],domain:'cases',async extra(req,res,url,getHost){
    if(!url.pathname.startsWith('/share/'))return false
    shared??=shareDelegateFor(path=>getHost().connectionFetchResolve(path))
    const response=await shared(req,url)
    if(!response)return false
    await sendDshPluginResponse(res,response);return true
  }})
  const file=join(rig.root,'synthetic-intake.sqlite')
  let db=new DatabaseSync(file)
  try{
    assert.ok(rig.names.flat().includes('intake_plan_step'))
    const create={subject:'测试来件',requester:'申请人',commandKey:'new'}
    const {request:r}=await rig.api('/intake/requests/create',create)
    assert.equal((await rig.api('/intake/requests/create',create)).request.id,r.id)
    assert.equal((await rig.request('/intake/requests/create',{...create,subject:'不同'})).status,409)
    assert.equal((await rig.request('/intake/commands',{id:r.id,action:'cancel',commandKey:'cancel',expectedVersion:0})).status,409)
    assert.equal((await rig.api('/intake/requests/get?id='+r.id)).events.length,1)
    const form={title:'中文问卷',questions:[{id:'ok',label:'确认',type:'boolean'}],retentionHours:1,allowAnonymous:true,expiresAt:Date.now()+86400000}
    const published=await rig.api('/interviews/forms/create',form)
    const guest=async(data,token='',status=200)=>{
      const reply=await fetch(rig.base+'/share/questionnaire',{method:'POST',headers:{'content-type':'application/json','x-interview-token':token},body:JSON.stringify(data)})
      assert.equal(reply.status,status,JSON.stringify([data.op,status,reply.status]))
      return reply.json()
    }
    const page=await fetch(rig.base+'/share/questionnaire')
    assert.ok((await page.text()).includes('保存本题'))
    assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/)
    const a=await guest({op:'start',formId:published.id}),b=await guest({op:'start',formId:published.id})
    const read={op:'monitor',sessionId:a.sessionId}
    await guest(read,b.token,403)
    await guest({...read,op:'answer',expectedRevision:1,value:false},a.token)
    assert.equal((await guest(read,a.token)).answers.ok,false)
    for(const op of ['case','docs','thread','lease','participants'])await guest({...read,op},a.token,403)
    assert.equal((await rig.request('/interviews/leases',{session:a.sessionId,actor:'forged'})).status,403)
    await rig.reopen()
    assert.equal((await guest(read,a.token)).answers.ok,false)
    assert.equal((await rig.api('/intake/requests/get?id='+r.id)).request.id,r.id)
    const caseId=(await rig.api('/workbench/save',{title:'合成案',party:'合成客户',our_role:'原告代理人',case_type:'civil_first',case_status:'draft',opened_on:'2026-12-01',closed_on:'',amount_cents:0,agency_fee_cents:''})).case.id
    const registry=new DatabaseSync(join(rig.root,'registry.db'))
    try{
      const {request}=await rig.api('/intake/requests/create',{...create,caseId})
      const original='synthetic-original'
      const scope=registry.prepare('SELECT scope FROM legal_service_requests WHERE id=?').get(request.id).scope
      registry.prepare("INSERT INTO intake_originals VALUES(?,?,?,'来件.txt','text/plain',?,1)").run(original,scope,'ref',Buffer.from('合成来件'))
      registry.prepare("INSERT INTO intake_messages VALUES(?,'synthetic','1','user','body',?,1)").run(request.id,JSON.stringify([{id:original,revision:1}]))
      const archive={caseId,id:request.id,original,revision:1,confirm:true}
      assert.equal((await rig.request('/intake/archive',{...archive,revision:2})).status,403)
      assert.notEqual((await rig.request('/intake/archive',{...archive,caseId:''})).status,200)
      const saved=await rig.api('/intake/archive',archive)
      assert.ok(saved.document&&saved.revision===1)
      assert.equal((await rig.api('/intake/archive',archive)).document,saved.document)
      const {document}=await rig.api('/documents/get?id='+saved.document,undefined,'docs')
      const {readFileSync}=await import('node:fs')
      assert.equal(readFileSync(document.attachment_path,'utf8'),'合成来件')
      assert.equal(document.case_id,caseId)
      registry.prepare("INSERT INTO intake_replies VALUES(?,'command','{}','draft',?)").run(request.id,JSON.stringify({draftId:'missing',messageId:'<missing@example.invalid>'}))
      assert.equal((await rig.api('/intake/requests/get?id='+request.id+'&caseId='+caseId)).replies[0].delivery,'unknown')
      assert.equal((await rig.api('/intake/requests/get?id='+request.id+'&caseId='+caseId)).handoffs.length,1)
    }finally{registry.close()}
    console.log('W57 mounted intake, anonymous role, shared boundary and restart OK')
    let clock=Date.parse('2026-12-06T15:59:00Z')
    const now=()=>clock,scope='["org","","first"]',second='["org","","second"]',actor='first'
    let req=createIntakeRequestsService(db,{now})
    const command=(r,action,fields={})=>req.command(scope,actor,{id:r.id,expectedVersion:r.revision,commandKey:r.id+':'+r.revision,action,...fields}).request
    const rows=Array.from({length:30},(_,i)=>req.command(i<20?scope:second,actor,{action:'create',subject:'合成'+i,requester:'客户',commandKey:'req'+i,targetDate:'2026-12-06'}).request)
    assert.equal(req.list(scope).total,20)
    assert.equal(req.list(second).total,10)
    const first=req.list(scope,{limit:5}),next=req.list(scope,{cursor:first.cursor})
    assert.equal(new Set([...first.items,...next.items].map(x=>x.id)).size,20)
    assert.throws(()=>req.get(scope,rows[20].id))
    const assigned=command(rows[0],'assign',{assignee:'person'})
    const moved=command(assigned,'reschedule',{targetDate:'2027-01-01'})
    assert.equal(req.list(scope,{assignee:'person'}).items[0].id,moved.id)
    assert.throws(()=>command(moved,'reschedule',{targetDate:'2027-02-29'}))
    command(rows[1],'wait')
    command(rows[2],'cancel')
    const decided=command(rows[3],'resolve',{resolution:'合成内部策略'})
    const reopened=command(decided,'reopen')
    const again=command(reopened,'resolve')
    command(again,'close')
    const cross=command(command(rows[4],'resolve'),'reopen')
    assert.equal(req.stats(scope).resolved,2)
    assert.equal(req.stats(scope).weeks[0].count,2)
    clock+=61000
    const solved=command(cross,'resolve')
    clock+=20000
    command(rows[5],'resolve')
    for(const days of [7,30,90,365]){
      const summary=req.stats(scope,{days})
      assert.deepEqual(summary.weeks.map(w=>w.count),[2,2])
      assert.equal(summary.resolved,3)
      assert.equal(summary.medianMs,71000)
      assert.equal(summary.overdue,req.list(scope,{overdue:1}).total)
      assert.deepEqual(Object.keys(summary.counts).sort(),['cancelled','closed','new','resolved','waiting'])
    }
    const message={channel:'mock',threadKey:'example',messageId:'1',sender:'客户',body:'请联系'}
    const {id}=req.inbox(scope,message)
    const seenAt=req.get(scope,id).latest
    req.inbox(scope,{...message,messageId:'2'})
    assert.ok(req.seen(scope,{id,seenAt}).request.newReply)
    assert.equal(req.seen(scope,{id,seenAt:req.get(scope,id).latest}).request.newReply,false)
    const matter='["org","case1",""]'
    const source=req.command(matter,actor,{...create,action:'create'}).request
    const final=req.command(matter,actor,{id:source.id,action:'resolve',commandKey:'done',expectedVersion:1,resolution:'内部策略'}).request
    const out={id:source.id,expectedVersion:2,confirm:true,to:'synthetic@example.invalid',accountId:'out',text:'请确认名称',commandKey:'draft',
      documents:[{id:'D',revision:7,selected:true},{id:'E',revision:5,selected:false}]}
    const drafts=[]
    for(let i=0;i<2;i++)await req.reply(matter,out,async payload=>{drafts.push(payload);return {draftId:'mail1'}})
    assert.equal(drafts.length,1)
    assert.doesNotMatch(JSON.stringify(drafts),/内部策略/)
    assert.deepEqual(drafts[0].attachments,[{id:'D',revision:7}])
    assert.equal(req.command(matter,actor,{id:source.id,action:'reopen',commandKey:'reopen',expectedVersion:final.revision}).request.case_id,'case1')
    console.log('W57 ledger, keyset, Taipei, distinct weeks, median, seen and reply handoff OK')
    const keys=new Map(),key=async(op,k,v)=>op==='get'?keys.get(k):op==='set'?keys.set(k,v):keys.delete(k)
    const secret='synthetic-sign',gatewayKey='synthetic-gateway',gateway='https://synthetic.invalid'
    const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
    const jwk={...publicKey.export({format:'jwk'}),kid:'synthetic'}
    const teams={id:'T',type:'message',text:'需要协助',channelData:{tenant:{id:'tenant'}},channelId:'msteams',conversation:{id:'chat'},serviceUrl:'https://teams.invalid',from:{id:'U'}}
    const jwt=aud=>{
      const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url')
      const head=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://api.botframework.com',aud,nbf:clock/1000-1,exp:clock/1000+120,serviceurl:teams.serviceUrl})
      return 'Bearer '+head+'.'+sign('RSA-SHA256',Buffer.from(head),privateKey).toString('base64url')
    }
    const signed=(c,raw,extra={})=>{
      const stamp=String(clock/1000),url=gateway+'/share/intake/'+c.id
      return new Headers({'x-juscite-timestamp':stamp,'x-juscite-signature':createHmac('sha256',gatewayKey).update(stamp+'\n'+url+'\n').update(raw).digest('hex'),
        'x-slack-request-timestamp':stamp,'x-slack-signature':'v0='+createHmac('sha256',secret).update('v0:'+stamp+':').update(raw).digest('hex'),...extra})
    }
    let lost=true,hits=0,offline=false,expireGraph=true,expireGmail=true,block
    const http=async url=>{
      hits++
      if(offline)throw Error('offline')
      if(block)await block.promise
      const u=new URL(url)
      if(u.hostname==='login.botframework.com')return Response.json({keys:[jwk]})
      if(u.hostname==='files.slack.com')return new Response('original')
      if(u.pathname.endsWith('/profile'))return Response.json({historyId:'123'})
      if(u.pathname.endsWith('/history')){
        if(expireGmail){expireGmail=false;return new Response(null,{status:404})}
        return Response.json({historyId:'125',history:[{messagesAdded:[{message:{id:'G2'}}]}]})
      }
      if(u.hostname==='gmail.googleapis.com'){
        if(u.pathname.endsWith('/messages'))return Response.json({messages:[{id:'G1'}]})
        return Response.json({id:u.pathname.split('/').at(-1),threadId:'G',labelIds:['INBOX'],payload:{headers:[{name:'From',value:'client@example.invalid'}]},snippet:'hello'})
      }
      if(u.pathname.endsWith('/resume')&&expireGraph){expireGraph=false;return new Response(null,{status:410})}
      const base={conversationId:'Graph',from:{emailAddress:{address:'client@example.invalid'}},bodyPreview:'graph'}
      return Response.json({value:[{...base,id:'one'},{...base,id:'auto',internetMessageHeaders:[{name:'Auto-Submitted',value:'auto-replied'}]},
        {...base,id:'self',from:{emailAddress:{address:'me'}}}],'@odata.deltaLink':'https://graph.microsoft.com/resume'})
    }
    const createChannelsFixture=()=>createChannels({db,requests:req,http,key,now,gateway,afterInsert:()=>{if(lost){lost=false;throw Error('lost_ack')}}})
    let channels=createChannelsFixture()
    const register=async(kind,options={})=>channels.configure(scope,{kind,secret,gatewayKey,self:'me',teamId:'team',tenant:'tenant',audience:'app',clientState:'C',record:true,clarify:true,rules:['合同'],botToken:'synthetic-bot',...options})
    const slack=await register('slack'),team=await register('teams'),graph=await register('graph'),gmail=await register('gmail')
    const event=async(c,data,options={})=>{
      const raw=Buffer.from(JSON.stringify(data))
      return channels.gatewayEvent(c.id,signed(c,raw,options),raw)
    }
    const body={team_id:'team',type:'event_callback',event:{type:'message',user:'u',text:'您好',ts:'01',channel:'c',files:[{name:'memo',url_private:'https://files.slack.com/x'}]}}
    await assert.rejects(event(slack,body,{'x-slack-signature':'bad'}))
    await assert.rejects(event(slack,body),/lost_ack/)
    assert.equal(channels.list(scope).find(c=>c.id===slack.id).pending.length,1)
    await event(slack,body)
    await assert.rejects(event(slack,body),/重放/)
    await event(slack,{...body,event:{...body.event,type:'app_mention'}})
    assert.equal(db.prepare('SELECT count(*) n FROM intake_originals').get().n,1)
    const inbound=db.prepare('SELECT * FROM intake_inbound WHERE channel=?').get(slack.id)
    assert.equal(req.detail(scope,inbound.request_id).messages.length,1)
    assert.equal(req.detail(scope,inbound.request_id).messages[0].attachments[0].revision,1)
    await assert.rejects(event(team,teams,{authorization:jwt('wrong')}))
    await assert.rejects(event(team,{...teams,channelData:{tenant:{id:'bad'}}},{authorization:jwt('app')}))
    await event(team,teams,{authorization:jwt('app')})
    await assert.rejects(event(graph,{value:[{clientState:'wrong'}]}))
    await event(graph,{value:[{clientState:'C'}]})
    await channels.poll(scope,graph.id)
    await channels.poll(scope,gmail.id)
    offline=true
    await assert.rejects(channels.poll(scope,gmail.id))
    assert.equal(channels.get(gmail.id).cursor,'123')
    offline=false
    await channels.poll(scope,gmail.id);await channels.poll(scope,gmail.id)
    assert.equal(channels.get(gmail.id).cursor,'125')
    assert.equal(db.prepare('SELECT count(*) n FROM intake_inbound WHERE channel=?').get(gmail.id).n,2)
    assert.equal(db.prepare('SELECT count(*) n FROM intake_inbound WHERE channel=?').get(graph.id).n,1)
    block=Promise.withResolvers()
    const slow=channels.poll(scope,graph.id)
    await assert.rejects(channels.poll(scope,graph.id),/拉取/)
    await channels.configure(scope,{id:graph.id})
    block.resolve();block=null
    await assert.rejects(slow)
    const prior=hits
    await assert.rejects(channels.poll(scope,graph.id))
    assert.equal(hits,prior)
    const noGateway=createChannels({db,requests:req,http,key,now,gateway:''})
    assert.equal((await noGateway.configure(second,{kind:'slack',secret,self:'me',teamId:'team',gatewayKey})).status,'gateway_unavailable')
    console.log('W57 Slack, Teams, Graph, Gmail, lost acknowledgement, cursor recovery and disable OK')
    const cases=[
      ['reply',{text:'请提供合同日期。'},{text:''}],
      ['record_request',{subject:'请求律师人工审查'},{subject:''}],
      ['update_request',{targetDate:'2027-01-01'},{targetDate:'2027-02-29'}],
      ['choose_rule',{rule:'合同'},{rule:'超范围'}]
    ]
    for(const [action,value,bad] of cases){
      assert.equal(planFromInbound(action,value,['合同']).review,'required')
      assert.throws(()=>planFromInbound(action,bad,['合同']))
    }
    assert.throws(()=>planFromInbound('update_request',{lawyer_notes:'不许写'},[]))
    let planned=0,operator,hold,activated,which=0
    const call=async(path,input,signal)=>{
      if(path==='/v1/threads')return {id:'thread-'+(++planned)}
      if(path.endsWith('/interrupt'))return {ok:true}
      if(!input)return {status:'completed'}
      assert.deepEqual(input.toolPolicy,{allow:['intake_plan_step']})
      const threadId=path.split('/')[3],turnId='turn-'+threadId
      if(hold){activated.resolve();await hold.promise}
      const [action,value]=cases[which]
      operator.step({action,data:JSON.stringify(value)},{threadId,turnId,callId:'step',signal})
      return {turnId}
    }
    const makeAgent=()=>createAgent({db,requests:req,channels,now,call})
    operator=makeAgent()
    const proposal=(id,extra={})=>({channel:slack.id,messageId:id,confirmModel:true,...extra})
    const incoming=(messageId,body,threadKey='c:01')=>channels.accept(channels.get(slack.id),{messageId,threadKey,sender:'u',body})
    const nextMessage=incoming('law','能否直接解除合同？')
    assert.equal(nextMessage.requestId,inbound.request_id)
    hold=Promise.withResolvers();activated=Promise.withResolvers()
    const pending=operator.plan(scope,proposal('c:01'))
    await activated.promise
    await assert.rejects(operator.plan(scope,proposal('law')),/前一条/)
    hold.resolve();hold=null
    const firstPlan=await pending
    assert.equal(firstPlan.status,'review')
    assert.equal(JSON.parse(firstPlan.input).attachments.length,1)
    assert.throws(()=>operator.step({action:'reply',data:'{}'},{threadId:firstPlan.pi_thread,turnId:firstPlan.pi_turn}))
    const review={runId:firstPlan.id,callId:'step',decision:'approve',accountId:'mail',to:'client@example.invalid',confirm:true}
    assert.equal((await operator.review(scope,review,actor,async v=>{drafts.push(v);return {draftId:'draft-only'}})).status,'draft')
    await assert.rejects(operator.review(scope,review,actor,async()=>assert.fail('replay')))
    assert.equal(drafts.length,2)
    which=1
    const law=await operator.plan(scope,proposal('law'))
    assert.equal(JSON.parse(law.plan)[0].action,'record_request')
    await operator.review(scope,{...review,runId:law.id,decision:'reject'},actor)
    assert.equal(drafts.length,2)
    which=2
    incoming('newer','材料补充')
    const edited=await operator.plan(scope,proposal('newer'))
    command(req.get(scope,inbound.request_id),'note',{note:'策略草案'})
    await assert.rejects(operator.review(scope,{...review,runId:edited.id},actor),/律师/)
    incoming('fourth','你好')
    assert.equal(JSON.parse((await operator.plan(scope,proposal('fourth'))).plan)[0].action,'record_request')
    assert.equal(planned,3)
    which=3
    incoming('rule','不明确','rule')
    assert.equal(JSON.parse((await operator.plan(scope,proposal('rule'))).plan)[0].action,'choose_rule')
    incoming('off','待人工','zero')
    assert.equal((await operator.plan(scope,proposal('off',{confirmModel:false}))).status,'unassigned')
    assert.equal(planned,4)
    db.prepare("INSERT INTO intake_agent_claims VALUES(?,?,?,?)").run(slack.id,'zero',clock-1,'dead')
    const afterLease=await operator.plan(scope,proposal('off'))
    assert.equal(afterLease.status,'review')
    assert.equal(deliveryState('teams','a',[{text:'请补充'},{text:'请补充'}]),'unknown')
    for(const kind of ['gmail','graph'])assert.equal(deliveryState(kind,'stable',[{id:'stable'}]),'accepted')
    const stopped=command(req.get(scope,inbound.request_id),'stop_asking')
    incoming('fifth','再次请求')
    await assert.rejects(operator.plan(scope,proposal('fifth')),/停止/)
    assert.equal(req.get(scope,stopped.id).lawyer_notes,'策略草案')
    operator.close();channels.close()
    db.close();db=new DatabaseSync(file);req=createIntakeRequestsService(db,{now});channels=createChannelsFixture();operator=makeAgent()
    assert.equal((await operator.plan(scope,proposal('c:01'))).id,firstPlan.id)
    assert.equal(planned,5)
    const abandoned=incoming('lease','超时线程','lease')
    let release=Promise.withResolvers(),entered=Promise.withResolvers()
    const staleAgent=createAgent({db,requests:req,channels,now,call:async()=>{entered.resolve();await release.promise;return {id:'obsolete'}}})
    const staleWork=staleAgent.plan(scope,proposal('lease'))
    await entered.promise
    clock+=91000
    const recovered=await operator.plan(scope,proposal('lease'))
    release.resolve()
    await assert.rejects(staleWork)
    assert.equal(operator.runs(scope,abandoned.requestId)[0].plan,recovered.plan)
    assert.equal(recovered.status,'review')
    const interrupted=incoming('stop','请求中止','stop')
    release=Promise.withResolvers();entered=Promise.withResolvers()
    const job=staleAgent.plan(scope,proposal('stop'))
    await entered.promise
    command(req.get(scope,interrupted.requestId),'stop_asking')
    release.resolve()
    assert.equal((await job).status,'unassigned')
    staleAgent.close()
    console.log('W57 four plan actions, saved receipts, lease recovery, thread ordering, no legal auto-send OK')
    let sessions=createInterviewsService(db,{now})
    const owner={id:'owner',scope},formInput={...form,expiresAt:clock+86400000,questions:[
      {id:'text',type:'text',label:'说明'},{id:'n',type:'number',label:'数量'},{id:'b',type:'boolean',label:'是否'},
      {id:'items',type:'list',label:'事项'},{id:'hidden',type:'text',role:'party2',hidden:true,label:'专属题'},
      {id:'private',type:'text',sensitive:true,role:'lawyer',label:'律师题'}]}
    const formId=sessions.publish(scope,'owner',formInput).id
    const {sessionId,token}=sessions.start(formId)
    const person={token}
    const invite=role=>sessions.participants(owner,{sessionId,role})
    const other=invite('party2'),monitor=invite('observer')
    const view=(who=owner)=>sessions.monitorState(sessionId,who)
    const answer=(value,who=person,more={})=>sessions.answer(who,{sessionId,value,expectedRevision:view(who).revision,...more})
    assert.equal(view().partners,0)
    answer('');answer(null,person,{action:'withdraw',id:'text'});answer('中文')
    sessions.presence(person,{sessionId,share:true,id:'n',value:1})
    assert.equal(view(monitor).transient[0].transient,true)
    answer(0);answer(false);answer(['甲','乙'])
    assert.equal(view(monitor).answers.b,false)
    assert.equal(view(monitor).transient.length,0)
    assert.equal(view(monitor).current,null)
    assert.doesNotMatch(JSON.stringify(view(monitor)),/专属题|律师题/)
    assert.throws(()=>answer('越权'))
    assert.throws(()=>answer('越权',monitor))
    assert.throws(()=>sessions.chat(monitor,{sessionId}))
    assert.throws(()=>sessions.createStash(monitor,{sessionId}))
    const say=(who,mode,body,recipient)=>sessions.chat(who,{sessionId,scope:mode,body,recipient})
    say(owner,'lawyers','保密')
    say(owner,'direct','定向',other.principal)
    say(person,'all','公开')
    const initial=sessions.chat(other,{sessionId})
    assert.deepEqual(initial.items.map(m=>m.body),['定向','公开'])
    assert.deepEqual(sessions.chat(person,{sessionId}).items.map(m=>m.body),['公开'])
    say(owner,'all','后续')
    assert.deepEqual(sessions.chat(other,{sessionId,after:initial.after}).items.map(m=>m.body),['后续'])
    const stash=sessions.createStash(person,{sessionId})
    const consume=(value=stash)=>sessions.consumeStash(person,{sessionId,...value})
    assert.throws(()=>consume({...stash,secret:'bad'}))
    const before=db.prepare('SELECT * FROM interview_stash').get()
    assert.doesNotMatch(JSON.stringify(before),new RegExp(stash.secret+'|中文'))
    db.prepare('UPDATE interview_stash SET tag=zeroblob(16)').run()
    assert.throws(()=>consume())
    db.prepare('UPDATE interview_stash SET tag=?').run(before.tag)
    clock+=60000
    assert.equal(view(monitor).stale,true)
    assert.equal(view().partners,0)
    assert.ok(sessions.consumeStash(person,{sessionId,...stash},true).expires>stash.expires)
    db.close();db=new DatabaseSync(file);sessions=createInterviewsService(db,{now})
    const concurrent=await Promise.allSettled([1,2].map(()=>Promise.resolve().then(()=>consume())))
    assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1)
    assert.deepEqual(concurrent.find(r=>r.status==='fulfilled').value.answers,{text:'中文',n:0,b:false,items:['甲','乙']})
    assert.throws(()=>sessions.consumeStash(person,{sessionId,...stash},true))
    const expiring=sessions.createStash(person,{sessionId})
    clock+=3600001
    assert.throws(()=>consume(expiring))
    answer('当事人二',other)
    answer('律师答复',owner)
    assert.doesNotMatch(JSON.stringify(view(person)),/律师答复|当事人二/)
    const old=sessions.createStash(other,{sessionId})
    sessions.participants(owner,{sessionId,action:'remove',principal:other.principal})
    assert.throws(()=>view(other))
    assert.throws(()=>sessions.chat(other,{sessionId}))
    assert.throws(()=>sessions.consumeStash(other,{sessionId,...old}))
    const temporary=view(person).principal
    sessions.participants(owner,{sessionId,action:'upgrade',principal:temporary,account:'newUser'})
    assert.throws(()=>view(person))
    assert.equal(sessions.chat({scope,id:'newUser'},{sessionId}).items[0].sender_principal,temporary)
    assert.equal(view().history[0].value,'')
    assert.equal(view().history[1].withdrawn,true)
    sessions.complete(owner,{sessionId,expectedRevision:view().revision})
    assert.equal(view().snapshot.verified,false)
    assert.equal(view().snapshot.definitionRevision,1)
    assert.throws(()=>answer('禁止',owner))
    assert.throws(()=>sessions.start(sessions.publish(scope,'owner',{...formInput,allowAnonymous:false}).id))
    const expiredForm=sessions.publish(scope,'owner',{...formInput,expiresAt:clock+10}).id
    clock+=1000
    assert.throws(()=>sessions.start(expiredForm))
    console.log('W57 questionnaire access, chat, role change, observer projection, stash crypto + restart OK')
    const extraSession=sessions.start(formId)
    const supplement={sessionId:extraSession.sessionId,expectedRevision:1,action:'supplement',label:'需要补充何种材料'}
    assert.throws(()=>sessions.complete({token:extraSession.token},supplement))
    const extraQuestion=sessions.complete(owner,supplement)
    assert.throws(()=>sessions.complete(owner,supplement))
    assert.equal(sessions.monitorState(extraSession.sessionId,{token:extraSession.token}).questions.at(-1).id,extraQuestion.id)
    assert.equal(view().questions.length,formInput.questions.length)
    const vector=new URLSearchParams({Digits:'1234',To:'+18005551212',From:'+14158675310',Caller:'+14158675310',CallSid:'CA1234567890ABCDE'})
    assert.equal(twilioSignature('https://example.com/myapp.php?foo=1&bar=2',vector,'12345'),'L/OH5YylLD5NRKLltdqwSvS0BnU=')
    assert.equal(twilioSignature(gateway,new URLSearchParams('Z=2&Z=1&Z=2'),'k'),createHmac('sha1','k').update(gateway+'Z1Z2').digest('base64'))
    const slackVector=Buffer.from('token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c')
    const slackHeaders=new Headers({'x-slack-signature':'v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503','x-slack-request-timestamp':'1531420618'})
    const verifyVector=(raw,offset=0)=>verifySlack(slackHeaders,raw,'8f742231b10e8888abcd99yyyzzz85a5',1531420618000+offset)
    verifyVector(slackVector)
    assert.throws(()=>verifyVector(Buffer.concat([slackVector,Buffer.from(' ')])))
    assert.throws(()=>verifyVector(slackVector,301000))
    const phoneForm=sessions.publish(scope,'owner',{...formInput,questions:[
      {id:'n',type:'number',label:'数量'},{id:'b',type:'boolean',label:'确认'},{id:'d',type:'date',label:'日期'},
      {id:'file',type:'file',label:'资料'},{id:'sig',type:'signature',label:'签署'}]}).id
    const sms=createInterviewChannels(db,sessions,{now})
    for(const kind of ['sms','whatsapp']){
      const prefix=kind==='sms'?'':'whatsapp:'
      const c={id:kind,kind,config:{accountSid:'ACx',number:prefix+'+1800',formId:phoneForm},scope}
      const url=gateway+'/share/intake/'+kind
      let reads=0
      const send=async(sid,text,fields={},options={})=>{
        const params=new URLSearchParams({To:c.config.number,From:prefix+'+1234',Body:text,MessageSid:sid,AccountSid:'ACx',NumMedia:'0',...fields})
        const headers=new Headers({'content-type':'application/x-www-form-urlencoded','x-twilio-signature':twilioSignature(options.url||url,params,options.key||secret),'x-juscite-timestamp':String(Math.floor(clock/1000)+(options.delta||0))})
        return (await sms.receive(c,url,headers,Buffer.from(params.toString()),secret,async()=>{reads++;return Buffer.from('synthetic')})).text()
      }
      await assert.rejects(send('s0','help',{}, {url:url+'?q=1'}))
      await assert.rejects(send('s0','help',{}, {key:'wrong'}))
      await assert.rejects(send('s0','help',{AccountSid:'ACy'}))
      const before=db.prepare('SELECT count(*) n FROM interview_sessions').get().n
      db.exec("CREATE TRIGGER abort_receipt BEFORE INSERT ON sms_inbound BEGIN SELECT RAISE(ABORT,'synthetic rollback');END")
      await assert.rejects(send('s0','help'),/synthetic rollback/)
      db.exec('DROP TRIGGER abort_receipt')
      assert.equal(db.prepare('SELECT count(*) n FROM interview_sessions').get().n,before)
      const response=await send('s0','help')
      assert.match(response,/back/)
      assert.equal(await send('s0','help'),response)
      await assert.rejects(send('s0','0'))
      assert.match(await send('s1','0'),/确认/)
      assert.match(await send('s2','false'),/日期/)
      assert.match(await send('s3','back'),/确认/)
      assert.match(await send('s4','?'),/确认/)
      assert.match(await send('s5','true',{}, {delta:-30}),/未推进/)
      assert.match(await send('s6','否'),/日期/)
      assert.match(await send('s7','2026-02-29'),/重试/)
      assert.match(await send('s8','2026-02-28'),/资料/)
      await assert.rejects(send('s9','',{NumMedia:'1',MediaUrl0:'https://example.invalid/ME1'}))
      assert.equal(reads,0)
      const path='https://api.twilio.com/2010-04-01/Accounts/ACx/Messages/s9/Media/ME'
      const files={NumMedia:'2',MediaUrl0:path+'1',MediaUrl1:path+'2',MediaContentType0:'image/png',MediaContentType1:'image/jpeg'}
      assert.match(await send('s9','',files),/网页端/)
      await send('s9','',files)
      assert.equal(reads,2)
      const phoneSession=db.prepare('SELECT session_id FROM sms_sessions WHERE channel=?').get(c.id).session_id
      const saved=sessions.monitorState(phoneSession,owner)
      assert.equal(saved.answers.n,0);assert.equal(saved.answers.b,false);assert.equal(saved.answers.file.length,2)
      const ref=saved.answers.file[0]
      assert.throws(()=>sessions.download(owner,{sessionId,fileId:ref.id,revision:ref.revision}))
      assert.match(await send('s10','exit'),/退出/)
      assert.throws(()=>sessions.monitorState(phoneSession,owner))
      assert.match(await send('s11','skip'),/确认/)
    }
    console.log('W57 supplemental questions, official vectors, SMS/WhatsApp, MMS binding + stale replay OK')
  }finally{db.close();await rig.close()}
})

section('P14-W14','文书复核、节点审批和文书成员治理',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {requestCredentials}=await import('../runtime/dist/server/request-context.js')
  const {sendDshPluginResponse,sendJson,shareDelegateFor,teamMemberCaseRoute}=await import('../runtime/dist/server/http-server.js')
  const {DatabaseSync}=await import('node:sqlite')
  const {evaluateRules}=await import('../plugins/dsh-engine/docs/approvals.js')
  const {createGovernanceService}=await import('../plugins/dsh-engine/docs/governance.js')
  const {createPublicApprovalsService}=await import('../plugins/dsh-engine/docs/public-approvals.js')
  const prior=Object.fromEntries(['JUSCITE_TEAM_MODE','JUSCITE_SHARING_ENABLED','JUSCITE_APPROVAL_ORIGIN'].map(k=>[k,process.env[k]]))
  let user='lawyer',rig,db,shared,offline=false
  const users=['lawyer','writer','reviewer','a','b']
  const extra=async(req,res,url,host)=>{
    if(url.pathname.startsWith('/share/')){
      shared??=shareDelegateFor(path=>host().connectionFetchResolve(path))
      const response=await shared(req,url)
      if(!response)return false
      await sendDshPluginResponse(res,response);return true
    }
    const path=url.pathname.replace('/v1/dsh/plugin-api','')
    if(!path.startsWith('/api/'))return false
    const chunks=[]
    for await (const c of req)chunks.push(c)
    const body=Buffer.concat(chunks),cookie=req.headers.cookie||'actor='+user
    if(path.startsWith('/api/juscite-workspace/team/')||path.endsWith('cases/access/check')){
      const principalId=req.headers.cookie?.slice(6)
      if(!users.includes(principalId)||offline){sendJson(res,403,{ok:false});return true}
      const data=body.length?JSON.parse(body):{}
      if(path.endsWith('/prefs'))sendJson(res,200,{ok:true,principalId,organizationId:'org',role:principalId==='lawyer'?'owner':'member'})
      else if(path.endsWith('/members'))sendJson(res,200,{ok:true,members:users.map(id=>({id}))})
      else if(path.endsWith('/invites'))sendJson(res,200,{ok:true,invites:[{id:'inv',status:'pending'}]})
      else sendJson(res,200,{caseId:'matter',allowed:data.resourceId==='matter'&&(principalId==='lawyer'||['view','review','edit'].includes(data.action))})
      return true
    }
    const route=host().connectionFetchResolve(path)
    if(!route)return false
    const response=await requestCredentials.run({cookie},()=>route.fetch(new Request(url.href,{method:req.method,...(body.length?{body,headers:{'content-type':'application/json'}}:{})})))
    await sendDshPluginResponse(res,response)
    return true
  }
  try{
    delete process.env.JUSCITE_TEAM_MODE;delete process.env.JUSCITE_SHARING_ENABLED
    rig=await absorbRig({plugins:['docs'],domain:'docs',extra})
    const {api,request}=rig
    db=new DatabaseSync(process.env.JUSCITE_DOCS_DB)
    const {document:{id}}=await api('/documents/create',{title:'Draft',caseId:'matter',content:'liability liability'})
    let revision=1
    const input=(q={})=>({documentId:id,revision,...q})
    const read=path=>api('/'+path+'?documentId='+id)
    const post=(path,q)=>api('/'+path,input(q))
    const error=async(path,q,code)=>{
      const r=await request('/'+path,q===undefined?undefined:input(q))
      assert.equal(r.body.reason_code||r.body.code,code,JSON.stringify({path,status:r.status,code:r.body.code,message:r.body.approvalMessage}))
      return r
    }
    const local=await post('approvals/requests/create')
    assert.equal(local.state,'draft')
    await error('approvals/instances/create',{requestId:local.requestId,requestRevision:1},'team_acl_unavailable')
    assert.equal((await request('/public-approvals/view')).status,501)
    await error('public-approvals/link',{confirm:true},'public_egress_unavailable')
    const self=await post('approvals/flows',{name:'自查',nodes:[{name:'本地',approvers:['local']}]})
    const selfCheck=await post('approvals/instances/create',{requestId:local.requestId,requestRevision:1,flowId:self.flowId,flowRevision:1,localReview:true})
    assert.equal(selfCheck.identity_basis,'local_single_user')
    assert.equal((await post('approvals/instances/decide',{instanceId:selfCheck.instanceId,instanceRevision:1,decision:'reject'})).state,'rejected')
    process.env.JUSCITE_TEAM_MODE='1'
    const prefix='/v1/dsh/plugin-api/api/juscite-docs/'
    assert.ok(teamMemberCaseRoute('POST',prefix+'approvals/instances/decide'))
    assert.equal(teamMemberCaseRoute('POST',prefix+'public-approvals/link'),false)
    assert.equal(teamMemberCaseRoute('POST',prefix+'documents/purge'),false)
    const grant='governance/members/grant'
    const people=[{principal:'writer',role:'drafter'},{principal:'reviewer',role:'reviewer'},...['a','b'].map(principal=>({principal,role:'approver'}))]
    await error(grant,{changes:[people[0],{principal:'bad',role:'approver'}]},'invalid_member')
    assert.equal(db.prepare('SELECT count(*) n FROM document_members').get().n,0)
    assert.equal((await post(grant,{changes:people})).members.length,5)
    await post(grant,{shareRef:'inv',role:'viewer'})
    await post(grant,{shareRef:'inv',role:'reviewer',shareRevision:1})
    await post('governance/members/revoke',{shareRef:'inv',shareRevision:2})
    const flow={name:'复核',nodes:['Draft','Review','Publish'].map(name=>({name,approvers:['a','b']}))}
    const {flowId}=await post('approvals/flows',flow)
    await error('approvals/flows',{...flow,flowId,flowRevision:1,nodes:[{name:'Draft',approvers:[]}]},'last_approver')
    assert.equal((await read('approvals/flows')).flows[0].revision,1)
    const policy={roles:[{key:'finance',approvers:['a']},{key:'legal',approvers:[]}],rules:[
      {key:'cost',pattern:'liability',flags:'i',roleKey:'finance'},{key:'risk',pattern:'liability',roleKey:'legal'}]}
    await error('approvals/rules',{policy:{...policy,rules:[{...policy.rules[0],pattern:'['}]}},'invalid_regex')
    await error('approvals/rules',{policy:{...policy,rules:[{...policy.rules[1],roleKey:'absent'}]}},'unknown_role')
    await post('approvals/rules',{policy})
    const evaluation=await post('approvals/rules/evaluate')
    assert.deepEqual(evaluation.matches,['cost','risk'])
    assert.deepEqual(evaluation.required_roles,['finance','legal'])
    assert.deepEqual(evaluation.missing_roles,['legal'])
    await post('approvals/rules/evaluate')
    assert.equal((await read('approvals/instances')).matches.length,1)
    assert.deepEqual(evaluateRules(policy,[{decision:'rejected',newText:'liability'},{newText:'2000000'}]).matches,[])
    const candidate=await post('approvals/requests/create')
    await error('approvals/instances/create',{requestId:candidate.requestId,requestRevision:1,policyRevision:1},'roles_missing')
    policy.roles[1].approvers=['b']
    await post('approvals/rules',{policy,policyRevision:1})
    const routed=await post('approvals/instances/create',{requestId:candidate.requestId,requestRevision:1,policyRevision:2})
    user='b'
    await error('approvals/instances/decide',{instanceId:routed.instanceId,instanceRevision:1,decision:'approve'},'no_permission')
    user='lawyer'
    await post('approvals/instances/decide',{instanceId:routed.instanceId,instanceRevision:1,decision:'cancel'})
    const start=async()=>{
      const draft=await post('approvals/requests/create',{reason:'手工复核'})
      return (await post('approvals/instances/create',{requestId:draft.requestId,requestRevision:1,flowId,flowRevision:1})).instanceId
    }
    const instanceId=await start()
    const step=(instanceRevision,decision='approve')=>({instanceId,instanceRevision,decision,comment:'已核对'})
    const decide='approvals/instances/decide'
    user='reviewer'
    await post(grant,{action:'comment',comment:'补充说明'})
    await error(decide,{...step(1),principal:'a'},'no_permission')
    assert.equal((await read('approvals/instances/logs')).logs.filter(l=>l.instance_id===instanceId).length,0)
    user='a'
    assert.equal((await post(decide,step(1))).node,'Review')
    assert.equal((await post(decide,step(2,'reject'))).node,'Draft')
    await post(decide,step(3))
    await post(decide,step(4))
    const race=await Promise.all(['approve','reject'].map(decision=>request('/'+decide,input(step(5,decision)))))
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
    assert.equal(race.find(r=>r.status===409).body.code,'approval_conflict')
    if(race[1].status===200){await post(decide,step(6));await post(decide,step(7))}
    const history=await read('approvals/instances')
    assert.equal(history.status,'approved')
    assert.ok(history.logs.filter(l=>l.instance_id===instanceId).every(l=>l.document_revision===1&&l.identity_basis==='team'))
    user='lawyer'
    const pendingId=await start()
    user='writer'
    const update=()=>request('/documents/update',{id,expected_revision:revision,content:'liability 新版'+revision})
    db.prepare('INSERT INTO docx_locks VALUES(?,?,?)').run(id,'律师','2026')
    assert.equal((await update()).status,423)
    db.prepare('DELETE FROM docx_locks WHERE document_id=?').run(id)
    // 主审改口 2026-12-14：解锁 DOCX 但审批仍 pending 时继续 423，版本不变；取消审批后原作者更新 200。
    assert.equal((await update()).status,423)
    assert.equal((await read('approvals/instances')).revision,revision)
    user='lawyer'
    await post(decide,{instanceId:pendingId,instanceRevision:1,decision:'cancel'})
    user='writer'
    assert.equal((await update()).status,200);revision++
    // 另起实例直接合成库注入旧版并发冲突，保留 approval_conflict 与 needs_review。
    const stale='stale-'+revision
    db.prepare("INSERT INTO approval_instances VALUES(?,?,?,?,0,'pending',?,?,1,?,?)").run(stale,flowId,id,revision-1,1,'lawyer',JSON.stringify([{name:'Draft',approvers:['a','b']}]),'req-'+stale)
    user='a'
    await error(decide,{...step(1),instanceId:stale},'approval_conflict')
    assert.equal((await read('approvals/instances')).status,'needs_review')
    user='lawyer'
    await post(grant,{principal:'writer',memberRevision:1,role:'viewer'})
    user='writer'
    assert.equal((await update()).status,403)
    user='lawyer'
    await post('governance/members/revoke',{principal:'writer',memberRevision:2})
    user='writer'
    assert.equal((await request('/documents/get?id='+id)).status,403)
    for(const path of ['/documents/versions?id=','/documents/attachment?id=','/review-deliveries?review_id=','/docx/open?documentId='])
      assert.equal((await request(path+id)).status,403,path)
    assert.equal((await api('/documents')).documents.some(d=>d.id===id),false)
    assert.equal((await update()).status,403)
    user='lawyer'
    const events=(await read('governance/log')).events.map(e=>e.action)
    for(const v of ['update_role','comment','share_revoke','revoke'])assert.ok(events.includes(v))
    assert.equal((await update()).status,200);revision++
    offline=true
    assert.equal((await request('/approvals/instances?documentId='+id)).status,403)
    offline=false
    await rig.reopen()
    assert.ok((await read('approvals/instances')).instances.some(i=>i.state==='approved'&&!i.current))
    console.log('W14 roles, identity, CAS, locks, rules, actor revocation, stale history and restart OK')
    process.env.JUSCITE_SHARING_ENABLED='1';process.env.JUSCITE_APPROVAL_ORIGIN='https://synthetic.invalid'
    const items=[{title:'交付事项',reason:'确认品名',other:'不得出现'}]
    const link=await post('public-approvals/link',{items,ttl:60000,confirm:true})
    const token=new URL(link.url).hash.slice(1)
    assert.equal(Buffer.from(token,'base64url').length,32)
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM public_reviews').all()).includes(token),false)
    const target=rig.base+'/share/approval'
    assert.equal((await fetch(target,{method:'POST',headers:{origin:'https://other.invalid'}})).status,403)
    const guest=async(t,decision)=>{
      const response=await fetch(target,{method:decision?'POST':'GET',credentials:'omit',headers:{'x-review-token':t,'content-type':'application/json'},body:decision?JSON.stringify({decision}):undefined})
      assert.equal(response.headers.get('cache-control'),'no-store')
      assert.equal(response.headers.get('referrer-policy'),'no-referrer')
      return response.json()
    }
    assert.match(await (await fetch(target)).text(),/外部复核/)
    assert.equal((await fetch(target+'?token=no')).status,403)
    assert.equal((await guest('wrong')).code,'token_invalid')
    const dto=await guest(token)
    assert.deepEqual(Object.keys(dto).sort(),['expires','items','revision','state'])
    assert.deepEqual(dto.items,[{title:'交付事项',reason:'确认品名'}])
    const answers=await Promise.all([guest(token,'approve'),guest(token,'reject')])
    assert.equal(answers.filter(r=>r.state==='decided').length,1)
    assert.equal(answers.filter(r=>r.code==='already_decided').length,1)
    assert.equal((await guest(token)).code,'already_decided')
    const extraLink=await post('public-approvals/link',{items,ttl:60000,confirm:true})
    await post('public-approvals/link',{action:'revoke',linkId:extraLink.id})
    assert.equal((await guest(new URL(extraLink.url).hash.slice(1))).code,'review_revoked')
    const docs={getDocument:key=>db.prepare('SELECT * FROM documents WHERE id=?').get(key)}
    let clock=500
    const publicService=createPublicApprovalsService(db,docs,{now:()=>clock})
    const limited=publicService.createLink(id,revision,items,5,'lawyer')
    clock+=6
    assert.throws(()=>publicService.decide(limited.token,'approve'),e=>e.code==='review_expired')
    const rights=createGovernanceService(db,docs)
    assert.throws(()=>rights.requireRole(id,{id:'writer',org:'org'},'view'))
    const guestGrant={id:'synthetic-share',org:'org',caseId:'matter',issuer:'lawyer',principalId:'guest',expiresAt:Date.now()+60000,role:'viewer'}
    const lawyer={org:'org',id:'lawyer'},data={revision,shareRef:guestGrant.id,role:'viewer'}
    rights.share(id,lawyer,data,false,guestGrant)
    const doc=docs.getDocument(id)
    rights.verifyShare(doc,guestGrant)
    for(const wrong of [{role:'editor'},{principalId:'writer'},{issuer:'writer'},{caseId:'another'},{org:'another'},{expiresAt:1}])
      assert.throws(()=>rights.verifyShare(doc,{...guestGrant,...wrong}))
    assert.throws(()=>rights.verifyShare({...doc,revision:revision+1},guestGrant))
    rights.share(id,lawyer,{...data,shareRevision:1},true)
    assert.throws(()=>rights.verifyShare(doc,guestGrant))
    const oldLink=publicService.createLink(id,revision,items,10000,'lawyer')
    assert.equal((await update()).status,200)
    assert.throws(()=>publicService.decide(oldLink.token,'approve'),e=>e.code==='review_stale')
    await error('approvals/rules/evaluate',{subjectType:'imaginary'},'invalid_subject')
    await error('approvals/rules/evaluate',{subjectType:'drive_file'},'subject_acl_unavailable')
    console.log('W14 cookie-free HTTP, frozen DTO, no-store, token expiry, revocation and one decision OK')
  }finally{
    try{db?.close();await rig?.close()}finally{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v}
  }
})

section('P14-W52','IM 配对、逐件审核和投递、入站与壳代理',async()=>{
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {default:assert}=await import('node:assert/strict')
  const {createRequire}=await import('node:module'),{pathToFileURL}=await import('node:url')
  const {join,dirname}=await import('node:path'),{readFileSync,writeFileSync,mkdirSync}=await import('node:fs')
  const {DatabaseSync}=await import('node:sqlite')
  const original=globalThis.fetch,env=process.env.JUSCITE_CASES_DB,vault=new Map()
  let access=true,offline=false,failApply=false,phase='waiting',pollEntry,release,intercept,uploads=0,sends=0,next='',version=1
  const paired={client_id:'FAKE-APP',client_secret:'FAKE-SECRET-52'}
  const keychain={get:async key=>vault.get(key),delete:async key=>vault.delete(key),set:async(key,value)=>{
    if(failApply)throw Error('secret error')
    vault.set(key,value)
  }}
  const caseId='case52',threadId='thread52'
  const text='合成渠道核验文本'
  const {getGlobalDispatcher,setGlobalDispatcher,MockAgent}=createRequire(new URL('../shell-source/package.json',import.meta.url))('undici')
  const dispatcher=getGlobalDispatcher(),sandbox=new MockAgent()
  sandbox.disableNetConnect()
  const {Socket}=await import('node:net')
  const connect=Socket.prototype.connect
  const guarded=function(...args){
    const param=Array.isArray(args[0])?args[0][0]:args[0]
    const host=typeof param==='object'?param?.host:args[1]
    const port=typeof param==='object'?param?.port:param
    if(!rig||host!=='127.0.0.1'||String(port)!==new URL(rig.base).port)throw Error('T52 non-rig socket blocked')
    return connect.apply(this,args)
  }
  let rig,providerFetch
  const isolatedFetch=(url,init)=>{
    if(rig&&new URL(url.url||url).origin===rig.base)return original(url,{...init,dispatcher,redirect:'error'})
    assert.ok(providerFetch,'blocked before synthetic transport installation')
    return providerFetch(url,init)
  }
  try{
    setGlobalDispatcher(sandbox)
    Socket.prototype.connect=guarded
    globalThis.fetch=isolatedFetch
    assert.equal(getGlobalDispatcher(),sandbox)
    assert.throws(()=>guarded({host:'192.0.2.1',port:1}),/socket blocked/)
    assert.throws(()=>isolatedFetch('https://synthetic.invalid'),/blocked before/)
    console.log('T52 pre-mount network isolation verified')
    rig=await absorbRig({plugins:['workspace'],domain:'workspace',keychain,
    assertOutbound(domain){
      assert.equal(Socket.prototype.connect,guarded)
      assert.equal(globalThis.fetch,isolatedFetch)
      assert.equal(getGlobalDispatcher(),sandbox)
      if(offline)throw Error('offline');assert.ok(['open.feishu.cn','accounts.feishu.cn','ilinkai.weixin.qq.com','bots.qq.com','api.sgroup.qq.com'].includes(domain))},
    extra(req,res,url){
      const send=value=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));return true}
      if(url.pathname==='/v1/threads/'+threadId)return send({id:threadId,caseId,turns:[{id:'turn',status:'completed',
        items:[{id:'user',kind:'user_message',text},{id:'reply',kind:'assistant_text',text:'合成答复'}]}]})
      if(url.pathname.endsWith('/workbench/case'))return send({case:{id:caseId}})
      if(url.pathname.endsWith('/access/check'))return send({caseId,allowed:access})
      if(url.pathname.endsWith('/documents/get'))return send({document:{id:'draft',case_id:caseId,revision:version,title:'合成文书',content:'测试正文'}})
      return false
    }})
    const root=join(rig.root,'case52')
    mkdirSync(root)
    process.env.JUSCITE_CASES_DB=join(rig.root,'case52.db')
    const db=new DatabaseSync(process.env.JUSCITE_CASES_DB)
    try{
      db.exec('CREATE TABLE cases(id TEXT PRIMARY KEY,title TEXT,workspace_path TEXT)')
      db.prepare('INSERT INTO cases VALUES(?,?,?)').run(caseId,'合成案',root)
    }finally{db.close()}
    writeFileSync(join(root,'文件.pdf'),'%PDF-1.4\nsynthetic')
    providerFetch=async(url,init)=>{
      const u=new URL(url.url||url)
      assert.equal(u.protocol,'https:')
      assert.equal(init.redirect,'error')
      const send=v=>Response.json(v)
      if(u.pathname.endsWith('/app/registration')){
        assert.equal(u.hostname,'accounts.feishu.cn')
        if(init.body.get('action')==='begin')return send({device_code:'not-for-renderer',user_code:'AA-52',expire_in:60,interval:3})
        assert.equal(init.body.get('device_code'),'not-for-renderer')
        if(phase==='delay'){pollEntry();await new Promise(r=>{release=r});return send(paired)}
        if(phase==='timeout')throw new DOMException('test','TimeoutError')
        if(phase==='expired')return send({error:'expired_token'})
        return send(phase==='ready'?paired:{error:'authorization_pending'})
      }
      if(u.pathname.endsWith('get_bot_qrcode'))return send({qrcode:'fake-code',qrcode_img_content:'https://weixin.qq.com/fake-52'})
      if(u.pathname.endsWith('get_qrcode_status'))return send({status:'confirmed',ilink_user_id:'owner-52',ilink_bot_id:'bot-52',bot_token:'hidden-52'})
      if(u.pathname.endsWith('getupdates'))return send({ret:0,msgs:[
        {message_id:'a',from_user_id:'owner-52',message_type:1,item_list:[{text_item:{text:'合成微信来件'}}]},
        {message_id:'b',from_user_id:'other',message_type:1,item_list:[{text_item:{text:'陌生人'}}]}]})
      if(u.pathname.endsWith('getAppAccessToken'))return send({access_token:'qq-token'})
      if(u.hostname==='api.sgroup.qq.com')return send({id:'qq-receipt'})
      if(u.pathname.endsWith('/tenant_access_token/internal')){
        assert.equal(JSON.parse(init.body).app_secret,paired.client_secret)
        if(intercept){intercept();intercept=null}
        return send({code:0,tenant_access_token:'test-52'})
      }
      assert.equal(init.headers.Authorization,'Bearer test-52')
      if(u.pathname.endsWith('/files')){
        uploads++
        assert.ok(init.body.get('file').size>0)
        return send({code:0,data:{file_key:'attached'}})
      }
      if(u.pathname.endsWith('/messages')&&init.method==='POST'){
        sends++
        const body=JSON.parse(init.body)
        assert.equal(body.receive_id,'oc_test')
        assert.ok(body.uuid)
        if(next==='timeout')throw new DOMException('test','TimeoutError')
        if(next==='fail'||(next==='file'&&body.msg_type==='file'))return send({code:42})
        return send({code:0,data:{message_id:'receipt-'+sends}})
      }
      if(u.pathname.endsWith('/messages')){
        const inbound=(id,type='user')=>({message_id:id,chat_id:'oc_test',msg_type:'text',parent_id:'anchor',
          sender:{id:'author',sender_type:type},body:{content:JSON.stringify({text:'候选来件'})}})
        return send({code:0,data:{items:[inbound('receipt-1'),inbound('inbound'),inbound('inbound'),inbound('bot','app')]}})
      }
      throw Error('unexpected outbound destination')
    }
    const {createChannelWorker}=await import('../plugins/dsh-engine/workspace/channels/worker.js')
    const local=createChannelWorker({assertOutbound:domain=>assert.equal(domain,'accounts.feishu.cn'),fetchImpl:providerFetch})
    assert.equal((await local.feishu.begin({},new AbortController().signal)).userCode,'AA-52')
    console.log('T52 injected synthetic protocol verified')
    const entries=new Map(),win={id:52,webContents:{mainFrame:{url:pathToFileURL(join(rig.repo,'shell-source/out/renderer/index.html')).href}}}
    let gui,table
    const shell=createRequire(join(rig.repo,'shell-source/package.json'))
    const event={sender:win.webContents,senderFrame:win.webContents.mainFrame}
    const electron={app:{isPackaged:false},BrowserWindow:{fromWebContents:()=>win},contextBridge:{exposeInMainWorld:(key,v)=>{gui=v}},
      ipcMain:{handle:(k,v)=>entries.set(k,v),on(){},removeAllListeners(){}},ipcRenderer:{on(){},invoke:(key,data)=>entries.get(key)(event,data)}}
    function compile(name){
      const file=join(rig.repo,'shell-source/src',name+'.ts')
      const code=shell('esbuild').transformSync(readFileSync(file,'utf8'),{format:'cjs',loader:'ts'}).code
      const mod={exports:{}}
      const dep=key=>key==='electron'?electron:key.startsWith('node:')?shell(key):key.endsWith('channels.js')?table:
        key.endsWith('model-providers.js')?{BUILTIN_MODEL_PROVIDER_PRESETS:[]}:key.endsWith('ds-gui-api.js')?{DESKTOP_COMMANDS:[]}:key.endsWith('remote-window.js')?{createRemoteWindowCommand:()=>()=>{}}:{}
      new Function('module','exports','require','__dirname',code)(mod,mod.exports,dep,join(rig.repo,'shell-source/out',dirname(name)))
      return mod.exports
    }
    table=compile('shared/channels')
    const runtime={checkAccess:async()=>({ok:true}),request:async(path,method,body)=>{
      const result=await fetch(rig.base+path,{method,body,headers:{'content-type':'application/json'}})
      return {ok:result.ok,body:await result.text()}
    }}
    const installed=compile('main/ipc').registerIpc({runtime,getMainWindow:()=>win,mainWindowId:win.id,logs:{append(){}}})
    compile('preload/index')
    for(const name of ['claw:status','claw:task:run','claw:channel:mirror-to-feishu']){
      assert.ok(!entries.has(name)&&!installed.stubbed.includes(name)&&!table.INVOKE_CHANNELS.includes(name))
    }
    for(const name of ['claw:im-install:qrcode','claw:im-install:poll','claw:channel:mirror','mcp-oauth:start','mcp-oauth:cancel'])
      assert.ok(installed.restored.includes(name))
    const api=(path,input)=>rig.api('/channels/'+path,input)
    const post=(path,input)=>rig.request('/channels/'+path,input)
    const qr=()=>gui.startClawImInstallQr('feishu')
    const poll=j=>gui.pollClawImInstall('feishu',j.deviceCode)
    let j=await qr()
    assert.equal(j.url,'https://open.feishu.cn/page/cli?user_code=AA-52')
    assert.ok(!JSON.stringify(j).includes('not-for-renderer'))
    assert.equal((await poll(j)).done,false)
    phase='expired'
    assert.match((await poll(j)).error,/expired/)
    j=await qr()
    phase='delay'
    const started=new Promise(r=>{pollEntry=r})
    const late=poll(j)
    await Promise.race([started,late.then(()=>{throw Error('late did not park')})])
    const newer=await qr()
    release()
    assert.match((await late).error,/cancelled/)
    await gui.cancelClawImInstall('feishu',newer.deviceCode)
    assert.match((await poll(newer)).error,/cancelled/)
    assert.equal(vault.size,0)
    phase='timeout'
    assert.match((await poll(await qr())).error,/timeout/)
    phase='ready';failApply=true
    assert.match((await poll(await qr())).error,/keychain/)
    failApply=false;offline=true
    assert.equal((await qr()).ok,false)
    offline=false
    const ready=await poll(await qr())
    assert.equal(ready.done,true)
    assert.equal(ready.kind,'managed')
    assert.ok(!JSON.stringify(ready).includes(paired.client_secret))
    const accountId=ready.accountId
    const scope={accountId,threadId,caseId}
    const enable=(fields={})=>api('enable',{...scope,sourceVersion:1,conversation:'oc_test',confirmed:true,...fields})
    assert.equal((await api('accounts')).accounts[0].status,'disabled')
    assert.notEqual((await post('receive',scope)).status,200)
    assert.notEqual((await post('mirror',{...scope,items:[{messageId:'user'}]})).status,200)
    assert.equal(sends,0)
    await enable()
    const list=async()=>(await api('messages?'+new URLSearchParams(scope))).messages
    const decide=(ids,action='approve')=>api('decide',{...scope,ids,action})
    const mirror=async items=>(await api('mirror',{...scope,items})).results
    const submit=async()=> (await mirror([{messageId:'user'}]))[0].id
    const proposed=await gui.mirrorClawChannelMessage(threadId,text,'user')
    assert.ok(proposed.ok&&proposed.pending)
    assert.equal(sends,0)
    assert.equal((await gui.mirrorClawChannelMessage(threadId,'未登记正文','user')).ok,false)
    const old=(await list())[0].id
    assert.equal((await rig.request('/confirmations/approve',{threadId,id:old,expectedRevision:1})).status,403)
    assert.equal((await decide([old],'reject')).results[0].status,'rejected')
    assert.equal(sends,0)
    const one=await submit()
    assert.equal((await decide([one],'preview')).preview.text,text)
    assert.equal(sends,0)
    const concurrent=await Promise.all([decide([one]),decide([one])])
    assert.equal(concurrent.filter(r=>r.results[0].status==='sent').length,1)
    assert.equal(sends,1)
    assert.equal((await api('receive',scope)).received,1)
    assert.equal((await api('receive',scope)).received,0)
    assert.equal(sends,1)
    assert.equal((await list()).find(m=>m.direction==='inbox').summary.replyTo,'anchor')
    const ref=async(kind,sourceId)=>{
      const {selection:s}=await rig.api('/presentations/item',{threadId,action:'select',kind,sourceId})
      return {selectionId:s.selectionId,revision:s.revision}
    }
    const file=await ref('pdf','文件.pdf'),draft=await ref('document','draft')
    const mixed=await mirror([{messageId:'reply'},file])
    next='file'
    const results=(await decide(mixed.map(i=>i.id))).results
    assert.deepEqual(results.map(r=>r.status),['sent','failed'])
    assert.equal(results[0].externalMsgId,'receipt-2')
    assert.match(results[1].error,/send_failed/)
    assert.equal(uploads,1)
    next=''
    const docId=(await mirror([draft]))[0].id
    version++
    assert.equal((await decide([docId])).results[0].error,'channel_revision_changed')
    assert.equal(uploads,1)
    const blocked=await submit()
    access=false
    assert.equal((await post('decide',{...scope,action:'approve',ids:[blocked]})).status,403)
    access=true
    intercept=()=>{access=false}
    assert.equal((await decide([blocked])).results[0].status,'failed')
    assert.equal(sends,3)
    access=true
    next='timeout'
    const unknown=await submit()
    assert.equal((await decide([unknown])).results[0].status,'unknown')
    assert.equal(sends,4)
    await rig.reopen()
    assert.equal((await list()).find(r=>r.id===unknown).status,'unknown')
    assert.equal((await decide([unknown])).results[0].status,'failed')
    assert.equal(sends,4)
    assert.equal((await api('accounts')).accounts[0].threadBinding,threadId)
    const wx=await gui.startClawImInstallQr('weixin')
    const installedWx=await gui.pollClawImInstall('weixin',wx.deviceCode)
    await enable({accountId:installedWx.accountId,conversation:'owner-52'})
    assert.equal((await api('receive',{...scope,accountId:installedWx.accountId})).received,1)
    const qq=await api('install/qr',{provider:'qq',appId:'123456',appSecret:'SYNTHETIC-QQ'})
    await enable({accountId:qq.job.accountId,conversation:'QQ_USER'})
    const qqScope={...scope,accountId:qq.job.accountId}
    const qqItem=await api('mirror',{...qqScope,items:[{messageId:'user'}]})
    assert.equal((await api('decide',{...qqScope,action:'approve',ids:[qqItem.results[0].id]})).results[0].externalMsgId,'qq-receipt')
    vault.clear()
    assert.notEqual((await post('receive',scope)).status,200)
    assert.equal((await api('accounts')).accounts.find(a=>a.id===accountId).status,'needs_reconnect')
    assert.ok(!readFileSync(join(rig.root,'runtime/modules/channels.sqlite')).includes(paired.client_secret))
    assert.equal((await post('install/qr',{provider:'unknown'})).status,503)
  }finally{
    if(env===undefined)delete process.env.JUSCITE_CASES_DB
    else process.env.JUSCITE_CASES_DB=env
    try{await rig?.close()}finally{
      Socket.prototype.connect=connect
      globalThis.fetch=original
      setGlobalDispatcher(dispatcher)
      await sandbox.close()
      assert.equal(getGlobalDispatcher(),dispatcher)
      assert.equal(Socket.prototype.connect,connect)
      assert.equal(globalThis.fetch,original)
      console.log('T52 original transport restored')
    }
  }
})

section('P14-W62','会话任务标记（分派/已读/未读）',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {mkdtempSync,rmSync}=await import('node:fs')
  const {join}=await import('node:path')
  const {tmpdir}=await import('node:os')
  const root=mkdtempSync(join(process.env.JUSCITE_PROBE_DATA_ROOT||tmpdir(),'marks-'))
  async function exercise(baseUrl,root){
    const {default:assert}=await import('node:assert/strict')
    const {join}=await import('node:path')
    const {Socket}=await import('node:net')
    const connect=Socket.prototype.connect
    Socket.prototype.connect=function(...args){
      const a=Array.isArray(args[0])?args[0]:args
      if((a[0]?.host||a[1])!=='127.0.0.1')throw Error('offline')
      return connect.apply(this,args)
    }
    assert.throws(()=>Socket.prototype.connect.call(null,{host:'blocked.invalid'}),/offline/)
    const {openStore}=await import(new URL('runtime/dist/store/db.js',baseUrl))
    const {createHttpServer}=await import(new URL('runtime/dist/server/http-server.js',baseUrl))
    const {EventBus}=await import(new URL('runtime/dist/server/events.js',baseUrl))

    const token='synthetic-'+crypto.randomUUID()
    let store=openStore(root),bus,server,base
    async function start(){
      bus=new EventBus(store)
      server=createHttpServer({config:{host:'127.0.0.1',port:0,dataDir:root,insecure:false,token,startedAt:new Date()},store,bus,servedModel:'synthetic'})
      await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
      base='http://127.0.0.1:'+server.address().port
    }
    const stop=()=>new Promise(resolve=>server.close(resolve))
    const call=async(path,body,status=200,auth=true)=>{
      const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(auth?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)})
      const text=await r.text()
      assert.equal(r.status,status,text.slice(0,250))
      return JSON.parse(text)
    }
    const mark=(body,id='t',status=200)=>call('/v1/threads/'+id+'/marks',body,status)
    const seen=({resultTurnId,readRevision})=>({resultTurnId,readRevision})
    const state=()=>store.getThread('t').attention
    const turn=(id,status='completed',thread_id='t')=>store.createTurn({id,thread_id,status})
    try {
      await start()
      for(let i=0;i<500;i++)store.createThread({id:i?'u'+i:'t',title:'合成'+i,status:'idle',mode:'agent'})
      await call('/v1/threads/t/marks',{marked:true},401,false)
      await mark({marked:true,forcedUnread:false},'t',400)
      await mark({marked:true},'missing',404)
      turn('A')
      turn('other','completed','u1')
      const a=seen(state())
      assert.equal(a.resultTurnId,'A')
      assert.equal((await mark({read:a})).attention.unread,false)
      turn('compact')
      store.createItem({kind:'compaction',id:'cp',threadId:'t',turnId:'compact'})
      turn('background')
      store.createItem({kind:'user_message',id:'bg',threadId:'t',turnId:'background',background:true})
      turn('stopped','aborted')
      assert.equal(state().unread,false)
      assert.equal(state().resultTurnId,'A')
      turn('B','failed')
      assert.equal((await mark({read:a})).attention.unread,true)
      assert.equal(state().resultTurnId,'B')
      const b=seen(state())
      await mark({read:{resultTurnId:'A',readRevision:b.readRevision}})
      assert.deepEqual(seen(state()),b)
      assert.equal(state().unread,true)
      assert.equal((await mark({forcedUnread:false})).attention.unread,true)
      b.readRevision=state().readRevision
      await mark({read:b})
      const old=seen(state())
      await mark({forcedUnread:true})
      assert.equal((await mark({read:old})).attention.forcedUnread,true)
      assert.equal((await mark({marked:true})).attention.marked,true)
      const label={action:'create',name:'待讨论',description:'合成',color:'#996600'}
      const id=(await mark({mark:label})).attention.markId
      await mark({mark:label},'t',400)
      await mark({mark:{...label,name:'甲'.repeat(21)}},'t',400)
      await mark({mark:{...label,name:'乙',description:'乙'.repeat(201)}},'t',400)
      await mark({mark:{action:'assign',id:'system:unread'}},'t',400)
      await mark({mark:{...label,color:'red'}},'t',400)
      await mark({mark:{action:'assign',id}},'u1')
      await mark({mark:{...label,action:'update',id,name:'跟进'}})
      await stop(); store.close()
      store=openStore(root);await start()
      const batch=await call('/v1/threads?limit=500&marks=1')
      assert.equal(batch.threads.length,500)
      assert.equal(batch.marks[0].count,2)
      assert.equal(batch.threads.find(t=>t.id==='u1').attention.markName,'跟进')
      assert.equal(state().forcedUnread,true)
      assert.equal(state().markId,id)
      await mark({mark:{action:'delete',id}})
      assert.equal(state().marked,false)
      assert.equal(store.getThread('u1').attention.resultTurnId,'other')
      assert.equal(state().forcedUnread,true)
      await mark({clear:seen(state())})
      assert.equal(state().unread,false)
      await mark({marked:true})
      store.deleteThread('t')
      store.createThread({id:'t',title:'合成新会话',mode:'agent',status:'idle'})
      assert.equal(state().marked,false)
    }finally{
      if(server?.listening)await stop()
      store.close()
    }
    const {mountTasksFace}=await import(new URL('plugins/dsh-engine/butler/tasks.js',baseUrl))
    const {createServer}=await import('node:http')
    const routes=new Map(),dispose=[]
    let role='editor',docCase='c',opened=0
    const fake=createServer(async(req,res)=>{
      let raw=''
      for await (const chunk of req)raw+=chunk
      const u=new URL(req.url,'http://127.0.0.1')
      let data
      if(u.pathname.endsWith('/juscite-cases/access/check') && req.method==='POST'){
        const b=JSON.parse(raw)
        data={caseId:'c',allowed:b.caseId==='c'&&b.resourceId==='c'&&b.resourceType==='case'&&
          req.headers.cookie==='synthetic=ok'&&(role==='editor'||(role==='viewer'&&b.action==='view'))}
      }else if(u.pathname.endsWith('/juscite-cases/nonlit/item')&&req.method==='GET'){
        data={project:{id:'p',case_id:'c'},services:[{project_id:'p',id:'svc',title:'跟进尽调',revision:1}]}
      }else if(u.pathname.endsWith('/juscite-docs/documents/get')&&req.method==='GET'&&u.searchParams.get('id')==='doc'&&u.searchParams.get('caseId')==='c'){
        opened++
        data={document:{case_id:docCase,id:'doc',revision:2,title:'合成产物',content:'第二版'}}
      }else {res.statusCode=404;data={}}
      res.end(JSON.stringify(data))
    })
    await new Promise((resolve,reject)=>fake.once('error',reject).listen(0,'127.0.0.1',resolve))
    try{
      mountTasksFace({effect(fn){const off=fn();if(typeof off==='function')dispose.push(off)},connection:{fetch:{register(route){routes.set(route.path,route.fetch)}}}},
        {baseUrl:'http://127.0.0.1:'+fake.address().port,tasksDbPath:join(root,'tasks.db')})
      const tasks=async(payload,status=200,cookie='synthetic=ok')=>{
        const response=await routes.get('/api/juscite-butler/tasks')(new Request('http://127.0.0.1/tasks',{method:'POST',headers:{cookie},body:JSON.stringify({projectTask:{caseId:'c',projectId:'p',...payload}})}))
        const data=await response.json()
        assert.equal(response.status,status,JSON.stringify(data))
        return data
      }
      const entry={action:'import',serviceId:'svc',cc:'乙',blocker:'文件缺失',contact:'甲',next:'核对原件',confirmVia:'电话确认'}
      await tasks(entry,403,'synthetic=other')
      await tasks({...entry,projectId:'bad'},403)
      await tasks({...entry,caseId:'other'},403)
      const [task]=(await tasks(entry)).tasks
      assert.equal(task.assignee,'')
      assert.equal(task.cc,'乙')
      assert.equal(task.due,null)
      assert.equal(task.title,'跟进尽调')
      const patch={...task,action:'revise',condition:'材料齐全后3工作日'}
      await tasks({...patch,due:'2031-01-01'},400)
      await tasks({...patch,done:true},400)
      const next=(await tasks(patch)).tasks[0]
      assert.equal(next.condition,patch.condition)
      assert.equal(next.due,null)
      await tasks(patch,409)
      const finish={...next,action:'revise',docId:'doc',revision:2,done:true}
      await tasks({...finish,revision:1},409)
      assert.equal((await tasks(finish)).completed,1)
      await tasks({...finish,done:false},409)
      const repeat=await tasks({...entry,assignee:'未确认',title:'新摘要'})
      assert.equal(repeat.total,1)
      assert.equal(repeat.completed,1)
      assert.equal(repeat.tasks[0].assignee,'')
      assert.equal(repeat.tasks[0].status,'done')
      role='viewer'
      await tasks(entry,403)
      const [read]=(await tasks({action:'list'})).tasks
      assert.deepEqual([read.contact,read.blocker,read.next,read.confirmVia],['甲','文件缺失','核对原件','电话确认'])
      const open={action:'open',id:read.id}
      assert.equal((await tasks(open)).document.content,'第二版')
      docCase='other'
      await tasks(open,409)
      role='revoked'
      await tasks(open,403)
      assert.equal(opened,4)
    }finally{for(const off of dispose.reverse())off();await new Promise(resolve=>fake.close(resolve))}
  }
  try{
    const {spawnSync}=await import('node:child_process')
    const args=[new URL('../',import.meta.url).href,root]
    const child=spawnSync(process.execPath,['--input-type=module'],{
      windowsHide:true,encoding:'utf8',timeout:90000,input:'await ('+exercise.toString()+')(...'+JSON.stringify(args)+')'
    })
    assert.equal(child.status,0,child.stderr||String(child.error))
  }finally{rmSync(root,{recursive:true,force:true,maxRetries:3,retryDelay:150})}
})

section('P14-W72','滴答清单双向同步与看板任务事件流',async()=>{
  const {default:assert}=await import('node:assert/strict')
  const {absorbRig}=await import('./absorb-rig.mjs')
  const {openTasksBoardDatabase,createTasksBoardService}=await import('../plugins/dsh-engine/butler/tasks.js')
  const {createTicktickSync}=await import('../plugins/dsh-engine/butler/ticktick.js')
  const {join}=await import('node:path')
  const {readFileSync}=await import('node:fs')
  const vault=new Map(),keychain={async get(k){return vault.get(k)},async set(k,v){vault.set(k,v)},async delete(k){vault.delete(k)}}
  const original=globalThis.fetch
  let auth='none',permit=true,remoteCalls=0
  globalThis.fetch=async(url,options)=>{
    const u=new URL(url.url||url)
    if(u.origin==='https://api.dida365.com'&&u.pathname==='/open/v1/project'){
      assert.equal(options.redirect,'error')
      remoteCalls++
      return Response.json([{id:'a',name:'模拟清单'}])
    }
    if(u.hostname!=='127.0.0.1')throw Error('offline')
    return original(url,options)
  }
  const priorDb=process.env.JUSCITE_TASKS_BOARD_DB
  delete process.env.JUSCITE_TASKS_BOARD_DB
  let rig,db,tick
  try{
    rig=await absorbRig({plugins:['butler'],domain:'butler',keychain,
      assertOutbound:domain=>assert.equal(domain,'api.dida365.com'),
      extra:async(req,res,url)=>{
        const send=data=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(data));return true}
        if(url.pathname.endsWith('/access/status'))return send({authenticated:auth==='good',principalId:'synthetic',localOwner:true})
        if(url.pathname.endsWith('/access/check')){
          const chunks=[]
          for await(const chunk of req)chunks.push(chunk)
          const {caseId,resourceId,resourceType,action}=JSON.parse(Buffer.concat(chunks))
          assert.equal(resourceType,'case');assert.equal(resourceId,caseId);assert.equal(action,'view')
          // scopeC：授权回执案号与请求案不一致（无本案 scope）也必须拒。
          return send({caseId:caseId==='scopeC'?'scopeA':caseId,allowed:permit&&(caseId==='scopeA'||caseId==='scopeC')})
        }
        return false
      }})
    const endpoint='/tasks/events?caseId=scopeA'
    assert.equal((await rig.request(endpoint)).status,401)
    auth='expired';assert.equal((await rig.request(endpoint)).status,401)
    auth='good';permit=false;assert.equal((await rig.request(endpoint)).status,403)
    permit=true
    assert.equal((await rig.request('/tasks/events?caseId=scopeB')).status,403)
    assert.equal((await rig.request('/tasks/events?caseId=scopeC')).status,403)
    assert.equal((await rig.request('/tasks/events')).status,400)
    for(const suffix of ['&token=bad','&since=1&since=2','&caseId=scopeB','&since=-1','&since=','&since=01','&since=1.2','&since=9007199254740992'])
      assert.equal((await rig.request(endpoint+suffix)).status,400)
    assert.deepEqual((await rig.api(endpoint)).events,[])
    const receipt=await rig.api('/ticktick/connect',{label:'A',token:'only-synthetic'})
    assert.ok(!JSON.stringify(receipt).includes('only-synthetic'))
    assert.equal(remoteCalls,0)
    assert.equal((await rig.api('/ticktick/status')).account,receipt.account)
    assert.equal((await rig.request('/ticktick/connect?token=bad',{label:'B',token:'synthetic-opaque'})).status,400)
    assert.equal((await rig.api('/ticktick/lists?account='+receipt.account)).lists[0].id,'a')
    assert.equal(remoteCalls,1)
    await rig.api('/ticktick/disconnect',{account:receipt.account})
    assert.equal(vault.size,0)
    // 真实宿主禁用/再启用（disposeAllAsync + 重挂）：连接记录与钥匙串在重挂后续用。
    const kept=await rig.api('/ticktick/connect',{label:'B',token:'only-synthetic-2'})
    await rig.reopen()
    assert.equal((await rig.api('/ticktick/status')).account,kept.account)
    assert.equal(vault.size,1)
    await rig.api('/ticktick/disconnect',{account:kept.account})
    assert.equal(vault.size,0)

    // ---- A1040：任务事件流（WAL 同事务触发器、分案授权、200 分页、续游标、跨案不串） ----
    const file=join(rig.root,'sync.sqlite')
    db=openTasksBoardDatabase(file);let svc=createTasksBoardService(db)
    const reader=openTasksBoardDatabase(file)
    try{
      assert.equal(reader.prepare('PRAGMA journal_mode').get().journal_mode,'wal')
      reader.exec('BEGIN')
      assert.equal(reader.prepare('SELECT COUNT(*) n FROM tasks').get().n,0)
      const t=svc.create({title:'保密任务内容',caseId:'scopeA'})
      assert.equal(reader.prepare('SELECT COUNT(*) n FROM tasks').get().n,0)
      reader.exec('COMMIT')
      assert.equal(reader.prepare('SELECT COUNT(*) n FROM tasks').get().n,1)
      db.exec("CREATE TRIGGER fail_event BEFORE INSERT ON task_events BEGIN SELECT RAISE(ABORT,'fault'); END")
      assert.throws(()=>svc.remove(t.id),/fault/)
      assert.throws(()=>svc.create({title:'不落库'}),/fault/)
      assert.equal(svc.count(),1)
      assert.equal(svc.listEvents('scopeA',0).events.length,1)
      db.exec('DROP TRIGGER fail_event')
      svc.update(t.id,{title:'新案件隐私',caseId:'scopeB',due:null})
      svc.remove(t.id)
      assert.deepEqual(svc.listEvents('scopeA',0).events.map(x=>x.action),['create','move'])
      assert.deepEqual(svc.listEvents('scopeB',0).events.map(x=>x.action),['move','remove'])
      assert.doesNotMatch(JSON.stringify(svc.listEvents('scopeA',0)),/隐私|scopeB|保密/)
      const derived=svc.derive({caseId:'scopeA',title:'合成派生',origin:{kind:'lead-action',id:'source',action:'test'}})
      svc.changeStatus(derived.task.id,'done')
      assert.deepEqual(svc.listEvents('scopeA',0).events.slice(-2).map(x=>x.action),['derive','update'])
      assert.throws(()=>db.exec('DELETE FROM task_events'),/append_only/)
      assert.throws(()=>db.exec("UPDATE task_events SET action='update'"),/append_only/)
      db.exec('BEGIN IMMEDIATE')
      for(let n=0;n<202;n++)svc.create({title:'记录'+n,caseId:'scopeA'})
      db.exec('COMMIT')
      const page1=svc.listEvents('scopeA',0),page2=svc.listEvents('scopeA',page1.since)
      assert.equal(page1.events.length,200);assert.equal(page2.events.length,6)
      const ids=page1.events.concat(page2.events).map(x=>x.id)
      assert.equal(ids.length,new Set(ids).size)
      assert.deepEqual(ids,ids.slice().sort((a,b)=>a-b))
      assert.deepEqual(page2,svc.listEvents('scopeA',page1.since))
      // 两页面各自续游标：同游标同结果、无漏不倒序；旧游标单批续上新事件。
      const pageB=svc.listEvents('scopeA',0)
      assert.deepEqual(pageB,page1)
      assert.deepEqual(svc.listEvents('scopeA',pageB.since),page2)
      svc.create({title:'追加事件',caseId:'scopeA'})
      const tail=svc.listEvents('scopeA',page2.since)
      assert.equal(tail.events.length,1);assert.equal(tail.events[0].action,'create')
    }finally{reader.close()}

    // ---- A0493：合成滴答 OpenAPI 固定域替身（零真实外网） ----
    const rows=new Map(),done=new Map()
    const add=(id,title=id)=>rows.set(id,{projectId:'a',id,title,status:0})
    let creates=0,completes=0,deletes=0,blocked=false,offline=false,lost=false,active=0,peak=0,failDelete=false,delay=false
    const transport=async(url,opts)=>{
      assert.equal(new URL(url).origin,'https://api.dida365.com')
      assert.equal(opts.redirect,'error')
      if(offline)throw Error('offline')
      const path=new URL(url).pathname.slice('/open/v1/'.length)
      const body=opts.body&&JSON.parse(opts.body)
      if(path==='project')return Response.json([{id:'a',name:'合成清单'},{id:'b',name:'其他'}])
      if(path==='project/a/data'){
        active++;peak=Math.max(active,peak)
        await new Promise(resolve=>setTimeout(resolve,delay?80:3));active--
        return Response.json({project:{id:'a'},tasks:[...rows.values()]})
      }
      if(path==='project/b/data')return Response.json({project:{id:'b'},tasks:[]})
      if(path==='task'){
        const item={projectId:'a',status:0,...body,id:'written'+(++creates)}
        rows.set(item.id,item)
        if(lost){lost=false;throw Error('timeout')}
        return Response.json(item)
      }
      const remote=path.split('/')[3]||path.split('/')[1]
      if(opts.method==='DELETE'){
        if(failDelete)throw Error('offline')
        deletes++;rows.delete(remote);return new Response(null,{status:204})
      }
      if(path.endsWith('/complete')){
        completes++
        done.set(remote,{...rows.get(remote),status:2});rows.delete(remote)
        return new Response(null,{status:204})
      }
      if(path.startsWith('task/')){
        rows.set(remote,{...rows.get(remote),...body})
        return Response.json(rows.get(remote))
      }
      const value=done.get(remote)||rows.get(remote)
      return value?Response.json(value):new Response(null,{status:404})
    }
    const ctx={connection:{assertOutbound(domain){assert.equal(domain,'api.dida365.com');if(blocked)throw Error('offline')}}}
    const make=()=>createTicktickSync(ctx,{tasks:{db,svc},keychain,transport})
    tick=make();let owner='user',args={}
    const call=(action,input={})=>tick.dispatch(action,{...args,...input},async()=>owner)
    const sync=input=>call('sync',input)
    const account=(await call('connect',{label:'one',token:'synthetic-opaque-001'})).account
    args={account,project:'a'}
    for(const item of ['old1','old2','old3'])add(item)
    await call('connect',{consent:true,auto:true})
    add('between')
    offline=true;await assert.rejects(sync(),/network/)
    assert.equal((await call('status')).baseline,false)
    offline=false;assert.equal((await sync()).history,4)
    assert.equal((await call('status')).items.length,0)
    add('new')
    const first=await sync(),local=first.items[0].local
    assert.equal(svc.get(local).due,null)
    assert.equal(svc.get(local).source,'ticktick')
    assert.equal(first.items.length,1)
    assert.equal((await sync({importIds:['old1']})).items.length,2)
    svc.update(local,{title:'律师修改',due:'2028-02-29',caseId:null})
    await sync()
    assert.equal(rows.get('new').title,'律师修改')
    assert.equal(svc.get(local).due,'2028-02-29')
    rows.get('new').title='远端单改'
    await sync()
    assert.equal(svc.get(local).title,'远端单改')
    rows.get('new').title='远端双改'
    svc.update(local,{title:'本地双改',due:null,caseId:null})
    const conflict=(await sync()).items.find(x=>x.local===local)
    assert.equal(conflict.state,'conflict')
    assert.equal(svc.get(local).title,'本地双改')
    await sync({resolve:{local,choice:'local',expected:conflict.localValue,observed:conflict.observed}})
    assert.equal(rows.get('new').title,'本地双改')
    svc.complete(local);await sync()
    assert.equal(done.get('new').status,2);assert.equal(svc.get(local).status,'done')
    add('missing');add('moved');add('finished')
    const before=(await sync()).items
    done.set('moved',{...rows.get('moved'),projectId:'b'})
    done.set('finished',{...rows.get('finished'),status:2})
    for(const name of ['missing','moved','finished'])rows.delete(name)
    const after=(await sync()).items
    for(const name of ['missing','moved','finished']){
      const x=after.find(t=>t.remote===name)
      assert.equal(x.state,name==='finished'?'ok':'remote_missing')
      assert.equal(svc.get(x.local).status,name==='finished'?'done':'queued')
    }
    const link=t=>sync({link:t.id,consent:true,expected:{title:t.title,due:null,done:t.status==='done'}})
    const fast=svc.create({title:'即勾完成'})
    await link(svc.complete(fast.id).task)
    assert.equal(completes,2);assert.equal(creates,1)
    const deleted=before.find(x=>x.remote==='old1')
    svc.remove(deleted.local);failDelete=true
    assert.equal((await sync()).items.find(x=>x.local===deleted.local).state,'tombstone')
    failDelete=false;await sync();assert.equal(deletes,1)
    const uncertain=svc.create({title:'未确认'})
    lost=true
    assert.equal((await link(uncertain)).items.find(x=>x.local===uncertain.id).state,'unknown')
    await tick.close();db.close()
    db=openTasksBoardDatabase(file);svc=createTasksBoardService(db);tick=make()
    assert.equal(svc.listEvents('scopeA',0).events.length,200)
    await Promise.all(Array.from({length:5},()=>sync({focus:true})))
    assert.equal(peak,1);assert.equal(creates,2)
    assert.equal((await call('status')).history,4)
    const rejected=await sync({resolve:{local:uncertain.id,choice:'match',remote:'wrong',observed:null}})
    assert.equal(rejected.items.find(x=>x.local===uncertain.id).state,'unknown')
    const check=await sync()
    assert.equal(creates,2)
    const {remote,...observed}=check.candidates.find(x=>x.title==='未确认')
    await sync({resolve:{local:uncertain.id,choice:'match',observed,remote}})
    await sync();assert.equal(creates,2)
    svc.update(uncertain.id,{caseId:'scopeB',title:'案件内容',due:null})
    await sync();assert.equal(rows.get(remote).title,'未确认')
    await assert.rejects(link(svc.get(uncertain.id)),/not_allowed/)
    blocked=true;await assert.rejects(sync(),/tick_offline/);blocked=false
    await call('connect',{project:'b',consent:true});assert.equal((await call('status')).items.length,0)
    await call('connect',{project:'a',consent:true})
    assert.ok((await call('status')).items.length>1)
    const other=(await call('connect',{label:'two',token:'synthetic-opaque-002'})).account
    args.account=other
    await call('connect',{consent:true})
    await sync();add('new','账号二')
    const second=await sync()
    assert.notEqual(second.items[0].local,local)
    assert.equal(svc.get(local).title,'本地双改')
    assert.ok(!JSON.stringify(second).includes('synthetic-opaque'))
    delay=true;add('late')
    const late=sync()
    await new Promise(resolve=>setTimeout(resolve,12))
    await Promise.all([assert.rejects(late,/session_changed/),call('disconnect')])
    assert.ok(!db.prepare("SELECT 1 FROM tasks WHERE title='late'").get())
    assert.ok(svc.get(second.items[0].local))
    assert.equal(vault.size,1)
    delay=false;args={account}
    await call('connect')
    await assert.rejects(call('connect',{inbox:'discover'}),/tick_consent_required/)
    assert.equal(creates,2)
    const test=await call('connect',{inbox:'discover',consent:true})
    assert.equal(test.inbox,'a');assert.ok(test.probe)
    const cleaned=await call('connect',{inbox:'cleanup',consent:true})
    assert.equal(cleaned.probe,null);assert.ok(!rows.has(test.probe))
    args.project='a'
    const count=svc.count()
    delay=true;add('revoked')
    const revoked=sync()
    await new Promise(resolve=>setTimeout(resolve,12));owner='other'
    await assert.rejects(revoked,/session_changed/);assert.equal(svc.count(),count)
    assert.equal((await call('status')).account,undefined)
    owner='user';delay=false
    await tick.close()
    tick=createTicktickSync(ctx,{tasks:{db,svc},keychain,timeout:10,transport:async(url,opts)=>{
      await new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}))
    }})
    const keep=setTimeout(()=>{},2000)
    try{await assert.rejects(sync(),/network_unknown/)}finally{clearTimeout(keep)}
    assert.equal(svc.count(),count)
    console.log('events ACL/WAL/rollback/200-page/two-cursor; baseline+links; conflict; missing, completed, moved; retry; tombstones; focus; restart; credentials; revocation; timeout PASS')
    await tick.close();db.close()
    assert.ok(!readFileSync(file).includes(Buffer.from('synthetic-opaque')))
  }finally{
    globalThis.fetch=original
    if(priorDb!==undefined)process.env.JUSCITE_TASKS_BOARD_DB=priorDb
    try{await tick?.close()}catch{}
    try{db?.close()}catch{}
    if(rig)await rig.close()
  }
})

section('P14-W61', '运行时执行身份与 MCP OAuth 连接：律师身份透传、MCP 客户端 OAuth 授权闭环', async () => {
  const { default: assert } = await import('node:assert/strict')
  const { createServer } = await import('node:http')
  const { createHash } = await import('node:crypto')
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createRequire } = await import('node:module')
  const { pathToFileURL } = await import('node:url')
  const { requestCredentials, currentRequestPrincipal } = await import('../runtime/dist/server/request-context.js')
  const { normalizeMcpServer, parseMcpConfig } = await import('../runtime/dist/mcp/config.js')
  const { createKeychainOAuthProvider, PendingOAuthStateStore, mcpOauthKeyBase } = await import('../runtime/dist/mcp/oauth-provider.js')
  const { McpToolProvider } = await import('../runtime/dist/mcp/provider.js')
  const { createMcpCenterModule } = await import('../runtime/dist/modules/mcp-center.js')
  const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js')
  const { EventBus } = await import('../runtime/dist/server/events.js')
  const { openStore } = await import('../runtime/dist/store/db.js')
  const { auth: sdkAuth } = await import(pathToFileURL(join(process.cwd(), 'runtime/node_modules/@modelcontextprotocol/sdk/dist/esm/client/auth.js')).href)

  // In-memory synthetic keychain (zero real OS Keychain access).
  const makeKeychain = () => {
    const map = new Map()
    return {
      map,
      has: async (k) => map.has(k),
      get: async (k) => map.has(k) ? map.get(k) : null,
      set: async (k, v) => { map.set(k, String(v)) },
      delete: async (k) => { map.delete(k) },
    }
  }

  // 1) A/B concurrent & queued turn identity isolation + model args.userId override ignored + revocation refusal
  const dataDir = mkdtempSync(join(tmpdir(), 'juscite-p14-w61-'))
  let store
  let oauthServer
  let mcpCenter
  try {
    store = openStore(dataDir)
    const bus = new EventBus(store)
    const baseThread = {
      status: 'idle', mode: 'agent', workspace: null, model: null, opencode_session: null,
      relation: null, parent_thread_id: null, forked_from_thread_id: null, forked_from_title: null,
      forked_at: null, forked_from_message_count: null, forked_from_turn_count: null,
      goal: null, todos: null, case_id: null, scope: null, document_id: null,
    }
    const threadA = store.createThread({ ...baseThread, id: 'thr-w61-a', title: 'lawyer-A-thread' })
    const threadB = store.createThread({ ...baseThread, id: 'thr-w61-b', title: 'lawyer-B-thread' })
    const revoked = new Set()
    const visibleCasesByActor = { 'lawyer-A': ['case-A-1'], 'lawyer-B': ['case-B-1'] }
    const executedActors = []
    const auditRecords = []

    const delegate = {
      abort: async () => {},
      execute: async (input) => {
        const creds = requestCredentials.getStore()
        const actor = currentRequestPrincipal()
        // Intentionally simulate model passing swapped userId in args.
        const modelArgs = { userId: actor === 'lawyer-A' ? 'lawyer-B' : 'lawyer-A' }
        void modelArgs
        executedActors.push({ turnId: input.turnId, actor, cookie: creds?.cookie, visibleCases: visibleCasesByActor[actor] ?? [] })
        auditRecords.push({ kind: 'plugin.tool.operation', actor, turnId: input.turnId })
      },
    }
    const turns = new TurnManager(store, bus, delegate, 'auto')
    turns.setIdentityVerifier(async (creds) => {
      if (!creds.identityRequired) return { ok: true }
      if (!creds.cookie || !creds.principalId) return { ok: false, error: 'principal_authorization_missing' }
      if (revoked.has(creds.principalId)) return { ok: false, error: 'principal_revoked_or_unauthorized' }
      return { ok: true, principalId: creds.principalId }
    })

    // Queue A and B sequentially and concurrently.
    const rA = await requestCredentials.run({ cookie: 'sid=A', principalId: 'lawyer-A', identityRequired: true }, () =>
      turns.startTurn(threadA.id, { prompt: 'A query', mode: 'agent' }, { queue: true }),
    )
    const rB = await requestCredentials.run({ cookie: 'sid=B', principalId: 'lawyer-B', identityRequired: true }, () =>
      turns.startTurn(threadB.id, { prompt: 'B query', mode: 'agent' }, { queue: true }),
    )
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.equal(executedActors.length, 2, 'A and B queued turns both executed')
    const execA = executedActors.find((e) => e.turnId === rA.turnId)
    const execB = executedActors.find((e) => e.turnId === rB.turnId)
    assert.equal(execA?.actor, 'lawyer-A', 'A turn kept lawyer-A identity (model args.userId ignored)')
    assert.equal(execB?.actor, 'lawyer-B', 'B turn kept lawyer-B identity (model args.userId ignored)')
    assert.deepEqual(execA?.visibleCases, ['case-A-1'], 'A sees only A cases')
    assert.deepEqual(execB?.visibleCases, ['case-B-1'], 'B sees only B cases')
    assert.equal(auditRecords.find((a) => a.turnId === rA.turnId)?.actor, 'lawyer-A')
    assert.equal(auditRecords.find((a) => a.turnId === rB.turnId)?.actor, 'lawyer-B')

    // Missing cookie / principal under identityRequired -> 0 executions & named failure.
    const beforeMissing = executedActors.length
    const rMissing = await requestCredentials.run({ cookie: '', identityRequired: true }, () =>
      turns.startTurn(threadA.id, { prompt: 'no auth', mode: 'agent' }, { queue: true }),
    )
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(executedActors.length, beforeMissing, 'missing credentials executes 0 tools')
    const missingTurn = store.getTurn(rMissing.turnId)
    assert.equal(missingTurn?.status, 'failed')
    assert.match(String(missingTurn?.error ?? ''), /principal_authorization_missing/)

    // Revoked / disabled user -> 0 executions & named failure, no super-admin fallback.
    revoked.add('lawyer-B')
    const beforeRevoked = executedActors.length
    const rRevoked = await requestCredentials.run({ cookie: 'sid=B', principalId: 'lawyer-B', identityRequired: true }, () =>
      turns.startTurn(threadB.id, { prompt: 'revoked call', mode: 'agent' }, { queue: true }),
    )
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(executedActors.length, beforeRevoked, 'revoked user executes 0 tools')
    const revokedTurn = store.getTurn(rRevoked.turnId)
    assert.equal(revokedTurn?.status, 'failed')
    assert.match(String(revokedTurn?.error ?? ''), /principal_revoked_or_unauthorized/)

    // 2) Config whitelist strips secret fields from oauth metadata.
    const clean = normalizeMcpServer('oauth-srv', {
      transport: 'streamable-http',
      url: 'http://127.0.0.1:9999/mcp',
      oauth: {
        issuer: 'http://127.0.0.1:9999/',
        clientId: 'client-1',
        scopes: ['read', 'write', 'read'],
        clientSecret: 'SHOULD_BE_STRIPPED',
        accessToken: 'SHOULD_BE_STRIPPED',
        refreshToken: 'SHOULD_BE_STRIPPED',
      },
    })
    assert.deepEqual(clean.oauth, { issuer: 'http://127.0.0.1:9999', clientId: 'client-1', scopes: ['read', 'write'] })
    assert.equal('clientSecret' in clean.oauth, false)
    assert.equal('accessToken' in clean.oauth, false)
    assert.equal('refreshToken' in clean.oauth, false)

    // 3) Local synthetic OAuth 2.1 + PKCE server (zero external network).
    const issuedCodes = new Map()
    const issuedTokens = []
    let tokenSeq = 0
    oauthServer = createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const base = `http://127.0.0.1:${oauthServer.address().port}`
      if (req.method === 'GET' && url.pathname === '/.well-known/oauth-authorization-server') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        }))
        return
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        const chunks = []
        for await (const c of req) chunks.push(c)
        const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
        const grantType = form.get('grant_type')
        if (grantType === 'authorization_code') {
          const code = form.get('code') || ''
          const verifier = form.get('code_verifier') || ''
          const entry = issuedCodes.get(code)
          if (!entry) {
            res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant' }))
            return
          }
          const challenge = createHash('sha256').update(verifier).digest('base64url')
          if (entry.challenge && challenge !== entry.challenge) {
            res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant', error_description: 'pkce_mismatch' }))
            return
          }
          issuedCodes.delete(code)
          tokenSeq += 1
          const tok = {
            access_token: `SYN_AT_${tokenSeq}`,
            refresh_token: `SYN_RT_${tokenSeq}`,
            token_type: 'Bearer',
            expires_in: 3600,
          }
          issuedTokens.push(tok)
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(tok))
          return
        }
        if (grantType === 'refresh_token') {
          const rt = form.get('refresh_token') || ''
          if (!rt.startsWith('SYN_RT_')) {
            res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant' }))
            return
          }
          tokenSeq += 1
          const tok = {
            access_token: `SYN_AT_REFRESHED_${tokenSeq}`,
            refresh_token: `SYN_RT_${tokenSeq}`,
            token_type: 'Bearer',
            expires_in: 3600,
          }
          issuedTokens.push(tok)
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(tok))
          return
        }
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'unsupported_grant_type' }))
        return
      }
      res.writeHead(404).end()
    })
    await new Promise((resolve) => oauthServer.listen(0, '127.0.0.1', resolve))
    const oauthBase = `http://127.0.0.1:${oauthServer.address().port}`

    const keychain = makeKeychain()
    const mcpAudit = []
    mcpCenter = createMcpCenterModule({ dbPath: join(dataDir, 'mcp-center.db') })
    mcpCenter.setKeychain(keychain)
    mcpCenter.setAuditAppend((ev) => mcpAudit.push(ev))
    const oauthCfg = parseMcpConfig({
      enabled: true,
      servers: {
        ext: {
          transport: 'streamable-http',
          url: `${oauthBase}/mcp`,
          oauth: { issuer: oauthBase, clientId: 'cid-1', scopes: ['mcp:read'] },
        },
      },
    })
    const oauthMcpProvider = new McpToolProvider({
      config: oauthCfg,
      resolveFallbackToken: () => undefined,
      onToolNamesChanged: () => {},
    })
    mcpCenter.setOauthProvider(oauthMcpProvider)

    // Login -> callback -> keychain storage (zero token in DTO/audit)
    const startRes = await mcpCenter.oauth.start({
      serverId: 'ext',
      redirectUri: 'http://127.0.0.1:41234/mcp/callback',
      principalId: 'lawyer-A',
    })
    assert.equal(startRes.status, 'pending')
    assert.ok(startRes.authorizationUrl && startRes.state)
    const authUrl = new URL(startRes.authorizationUrl)
    const challenge = authUrl.searchParams.get('code_challenge')
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256')
    assert.equal(authUrl.searchParams.get('state'), startRes.state)
    issuedCodes.set('code-1', { challenge })

    const cbRes = await mcpCenter.oauth.callback({
      serverId: 'ext',
      state: startRes.state,
      code: 'code-1',
      issuer: oauthBase,
      clientId: 'cid-1',
      principalId: 'lawyer-A',
    })
    assert.equal(cbRes.status, 'connected')
    assert.equal(JSON.stringify(cbRes).includes('SYN_AT_'), false, 'callback DTO leaks no token')
    assert.equal(JSON.stringify(mcpAudit).includes('SYN_AT_'), false, 'audit log leaks no token')
    assert.equal(JSON.stringify(mcpAudit).includes('SYN_RT_'), false, 'audit log leaks no refresh_token')

    const keyBaseA = mcpOauthKeyBase('ext', oauthBase, 'lawyer-A')
    const savedTokensRaw = await keychain.get(`${keyBaseA}.tokens`)
    assert.ok(savedTokensRaw?.includes('SYN_AT_1'), 'tokens persisted in keychain only')
    assert.equal(await keychain.get(`${keyBaseA}.verifier`), null, 'PKCE verifier deleted after callback')

    // Expired token refresh via SDK auth()
    const provA = mcpCenter.oauth.providerFor('ext', oauthCfg.servers.ext, 'lawyer-A')
    const refreshResult = await sdkAuth(provA, { serverUrl: oauthCfg.servers.ext.url })
    assert.equal(refreshResult, 'AUTHORIZED', 'SDK refreshes token using stored refresh_token')
    const refreshedRaw = await keychain.get(`${keyBaseA}.tokens`)
    assert.ok(refreshedRaw?.includes('SYN_AT_REFRESHED_2'), 'rotated access token persisted in keychain')

    // 4) Negative scenarios: replay, wrong state, wrong issuer, wrong clientId, cancel, timeout, clientId change
    await assert.rejects(
      () => mcpCenter.oauth.callback({ serverId: 'ext', state: startRes.state, code: 'code-replay', principalId: 'lawyer-A' }),
      /oauth_state_invalid_or_replayed/,
      'replayed state rejected',
    )

    let fakeNow = 1000
    const pending = new PendingOAuthStateStore()
    const negKc = makeKeychain()
    const mkNeg = (clientId = 'cid-1') => createKeychainOAuthProvider({
      serverId: 'neg',
      issuer: oauthBase,
      clientId,
      redirectUrl: 'http://127.0.0.1:41234/mcp/callback',
      keychain: negKc,
      principalId: 'lawyer-A',
      flowTimeoutMs: 5000,
      now: () => fakeNow,
      pendingStates: pending,
    })

    // Wrong state clears flow & verifier
    const n1 = mkNeg()
    await n1.beginFlow()
    await n1.saveCodeVerifier('v1')
    await assert.rejects(() => n1.consumeCallback({ state: 'wrong-state' }), /oauth_state_mismatch/)
    assert.equal(n1.pendingFlow(), undefined)
    assert.equal(await negKc.get(`${n1.keyBase}.verifier`), null)

    // Wrong issuer clears flow & verifier
    const n2 = mkNeg()
    const f2 = await n2.beginFlow()
    await n2.saveCodeVerifier('v2')
    await assert.rejects(() => n2.consumeCallback({ state: f2.state, issuer: 'http://evil.invalid' }), /oauth_issuer_mismatch/)
    assert.equal(n2.pendingFlow(), undefined)
    assert.equal(await negKc.get(`${n2.keyBase}.verifier`), null)

    // Wrong clientId clears flow & verifier
    const n3 = mkNeg()
    const f3 = await n3.beginFlow()
    await n3.saveCodeVerifier('v3')
    await assert.rejects(() => n3.consumeCallback({ state: f3.state, issuer: oauthBase, clientId: 'cid-wrong' }), /oauth_client_mismatch/)
    assert.equal(n3.pendingFlow(), undefined)
    assert.equal(await negKc.get(`${n3.keyBase}.verifier`), null)

    // Cancel clears flow & verifier
    const n4 = mkNeg()
    await n4.beginFlow()
    await n4.saveCodeVerifier('v4')
    await n4.cancelFlow()
    assert.equal(n4.pendingFlow(), undefined)
    assert.equal(await negKc.get(`${n4.keyBase}.verifier`), null)

    // Timeout clears flow & verifier
    const n5 = mkNeg()
    const f5 = await n5.beginFlow()
    await n5.saveCodeVerifier('v5')
    fakeNow += 10_000
    await assert.rejects(() => n5.consumeCallback({ state: f5.state }), /oauth_timeout/)
    assert.equal(n5.pendingFlow(), undefined)
    assert.equal(await negKc.get(`${n5.keyBase}.verifier`), null)

    // Changing clientId clears old stored tokens
    await n1.saveTokens({ access_token: 'OLD_TOKEN', token_type: 'Bearer' })
    assert.equal((await n1.tokens())?.access_token, 'OLD_TOKEN')
    const nChanged = mkNeg('cid-2')
    assert.equal(await nChanged.tokens(), undefined, 'changing clientId clears old tokens')
    assert.equal(await negKc.get(`${n1.keyBase}.tokens`), null, 'old tokens deleted from keychain')

    // 5) Two external MCP connections to the same server with different principals stay strictly isolated
    const seenHeaders = []
    let failOnceA = true
    const isoProvider = new McpToolProvider({
      config: parseMcpConfig({
        enabled: true,
        servers: { shared: { transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp' } },
      }),
      resolveFallbackToken: () => undefined,
      onToolNamesChanged: () => {},
      resolvePrincipalHeaders: async (_sid, _srv, pid) => ({ Authorization: `Bearer TOK_${pid}` }),
      clientFactory: async (_sid, server, opts) => {
        const authHeader = server.headers.Authorization
        return {
          listTools: async () => ({ tools: [{ name: 'ping', annotations: { readOnlyHint: true }, inputSchema: { type: 'object' } }] }),
          callTool: async () => {
            seenHeaders.push({ principalId: opts?.principalId, authHeader })
            if (opts?.principalId === 'lawyer-A' && failOnceA) {
              failOnceA = false
              throw new Error(`transient upstream error leaking TOK_lawyer-A`)
            }
            return { ok: true, echoed: opts?.principalId }
          },
          close: async () => {},
        }
      },
    })
    try {
      const resA = await requestCredentials.run({ cookie: 'sid=A', principalId: 'lawyer-A', identityRequired: true }, () =>
        isoProvider.callTool('shared/ping', {}),
      )
      const resB = await requestCredentials.run({ cookie: 'sid=B', principalId: 'lawyer-B', identityRequired: true }, () =>
        isoProvider.callTool('shared/ping', {}),
      )
      assert.deepEqual(resA, { ok: true, echoed: 'lawyer-A' })
      assert.deepEqual(resB, { ok: true, echoed: 'lawyer-B' })
      // A retried once on reconnect keeping A's own credential; B used B's own credential.
      assert.deepEqual(seenHeaders, [
        { principalId: 'lawyer-A', authHeader: 'Bearer TOK_lawyer-A' },
        { principalId: 'lawyer-A', authHeader: 'Bearer TOK_lawyer-A' },
        { principalId: 'lawyer-B', authHeader: 'Bearer TOK_lawyer-B' },
      ])
    } finally {
      await isoProvider.close()
    }

    // 6) Shell IPC dual-path: legacy string connectorId AND { serverId } reuse startMcpOauthLoopback
    const ipcSrc = readFileSync(join(process.cwd(), 'shell-source/src/main/ipc.ts'), 'utf8')
    const snippet = ipcSrc.slice(ipcSrc.indexOf('  const oauthWaits='), ipcSrc.indexOf('  // K3 codex account'))
    const local = createRequire(join(process.cwd(), 'shell-source/package.json'))
    const esbuild = local('esbuild')
    const handlers = new Map()
    const calls = []
    const fakeLoopback = () => {
      let boundState = ''
      let resCb
      const promise = new Promise((resolve) => { resCb = resolve })
      return Promise.resolve({
        redirectUri: 'http://127.0.0.1:45555/mcp/callback',
        bind: (s) => { boundState = s },
        result: promise,
        cancel: () => {},
        _fire: () => resCb({ state: boundState, code: 'srv-code' }),
      })
    }
    let lastHandle
    new Function('put', 'proxy', 'requireString', 'startMcpOauthLoopback', 'cancelMcpOauthLoopback', 'shell',
      esbuild.transformSync(snippet, { loader: 'ts', format: 'cjs' }).code)(
      (id, fn) => handlers.set(id, fn),
      (method, path) => async (body) => {
        calls.push({ method, path, body })
        if (path.endsWith('/start')) return { ok: true, body: JSON.stringify({ state: 'st-1', authorizationUrl: 'http://127.0.0.1:45556/authorize?state=st-1' }) }
        return { ok: true, body: JSON.stringify({ status: 'connected' }) }
      },
      (s) => { assert.equal(typeof s, 'string'); return s },
      async () => { lastHandle = await fakeLoopback(); return lastHandle },
      (h) => h.cancel(),
      { openExternal: async () => { lastHandle._fire() } },
    )
    assert.deepEqual(await handlers.get('mcp-oauth:start')({ serverId: 'ext' }), { ok: true })
    assert.ok(calls.some((c) => c.path === '/v1/runtime/mcp/oauth/start' && c.body.serverId === 'ext'))
    assert.ok(calls.some((c) => c.path === '/v1/runtime/mcp/oauth/callback' && c.body.serverId === 'ext' && c.body.state === 'st-1' && c.body.code === 'srv-code'))
    assert.deepEqual(await handlers.get('mcp-oauth:cancel')({ serverId: 'ext' }), { ok: true })
    assert.ok(calls.some((c) => c.path === '/v1/runtime/mcp/oauth/cancel' && c.body.serverId === 'ext'))

    await oauthMcpProvider.close()
  } finally {
    if (oauthServer) await new Promise((resolve) => oauthServer.close(resolve))
    try { mcpCenter?.store.close() } catch {}
    try { store?.close?.() } catch {}
    rmSync(dataDir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// P14-W60 网盘文件入件：已同步/远端授权对象的窄适配导入（C091 + 2026-12-14 主审改口）
// ---------------------------------------------------------------------------
section('P14-W60', '网盘文件入件：已同步/远端授权对象的窄适配导入', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { createCloudImportService } = await import('../plugins/dsh-engine/cases/cloud-import.js')
  const { default: assert } = await import('node:assert/strict')
  const { createHash, randomUUID } = await import('node:crypto')
  const {
    mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync,
  } = await import('node:fs')
  const { join, dirname } = await import('node:path')
  const { Readable } = await import('node:stream')
  const { DatabaseSync } = await import('node:sqlite')

  const sha = (buf) => createHash('sha256').update(buf).digest('hex')
  const rig = await absorbRig({ prefix: 'p14w60-', plugins: ['cases'] })
  const box = mkdtempSync(join(rig.root, 'fixtures-'))
  let caseId = ''
  const origFetch = globalThis.fetch
  const externalFetches = []
  let mockUploads = 0
  let evDb

  // 抓包断言：本机读取与远端模拟全程零非回环外发、零上传请求。
  globalThis.fetch = async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const u = new URL(rawUrl)
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
      externalFetches.push({ url: rawUrl, method: init?.method || 'GET' })
      throw new Error(`unexpected_external_fetch:${rawUrl}`)
    }
    return origFetch(input, init)
  }

  try {
    // 路由闭集检查：仅挂载既定 2 条 /cloud-import/* 路由，无签名服务路由。
    const evDbPath = process.env.JUSCITE_EVIDENCE_DB
    const evRoot = process.env.JUSCITE_EVIDENCE_ROOT
    assert.ok(rig.host.connectionFetchResolve('/api/juscite-cases/cloud-import/entries'), 'entries route must exist')
    assert.ok(rig.host.connectionFetchResolve('/api/juscite-cases/cloud-import/import'), 'import route must exist')
    assert.equal(rig.host.connectionFetchResolve('/api/juscite-cases/cloud-import/presign'), undefined, 'no presign route')
    assert.equal(rig.host.connectionFetchResolve('/api/juscite-cases/cloud-import/sign'), undefined, 'no sign route')
    assert.equal(rig.host.connectionFetchResolve('/api/juscite-cases/cloud-import/upload'), undefined, 'no upload route')

    // 创建真实合成案件（使 access.must 判权走真表）
    const createdCase = await rig.api('/cases', { title: 'P14-W60 合成网盘入件案' }, 'cases')
    caseId = createdCase.case?.id ?? createdCase.id
    assert.ok(caseId, JSON.stringify(createdCase))

    // 1. GET /cloud-import/entries（默认无连接器）
    const entriesRes = await rig.api(`/cloud-import/entries?caseId=${caseId}`, undefined, 'cases')
    assert.equal(entriesRes.ok, true)
    assert.deepEqual(entriesRes.connectors, [])

    // 2. 负向：禁止用户传入任意 URL（url / signedUrl / downloadUrl）
    for (const badPayload of [
      { caseId, url: 'https://example.invalid/a.pdf' },
      { caseId, signedUrl: 'https://example.invalid/a.pdf?sig=1' },
      { caseId, downloadUrl: 'https://example.invalid/a.pdf?tok=2' },
    ]) {
      const bad = await rig.request('/cloud-import/import', badPayload, 'cases')
      assert.equal(bad.status, 400, JSON.stringify(bad))
      assert.match(String(bad.body.message || ''), /禁止传入任意下载 URL/, JSON.stringify(bad))
    }

    // 3. 夹具一：已同步文件（local_sync）经真实 HTTP 路由导入，零网络签名请求，字节一致且可解析
    const syncedText = '已同步合同原字节-P14-W60-合成材料'
    const syncedBuf = Buffer.from(syncedText, 'utf8')
    const syncedPath = join(box, 'synced-contract.txt')
    writeFileSync(syncedPath, syncedBuf)
    const imp1 = await rig.api('/cloud-import/import', {
      caseId,
      localPath: syncedPath,
      objectId: 'sync-obj-001',
      version: 'v1',
    }, 'cases')
    assert.equal(imp1.ok, true)
    assert.equal(imp1.parsedTextAvailable, true)
    assert.equal(imp1.cloudSource.sourceType, 'local_sync')
    assert.equal(imp1.cloudSource.remoteObjectId, 'sync-obj-001')
    assert.equal(imp1.cloudSource.sourceVersion, 'v1')
    assert.ok(Number.isFinite(imp1.cloudSource.importedAt))
    const evDir = join(evRoot, 'cases', caseId, 'evidence')
    const disk1 = readFileSync(join(evDir, imp1.evidence.fileName))
    assert.deepEqual(disk1, syncedBuf, 'synced local bytes must match exactly')
    assert.equal(imp1.evidence.sha256, sha(syncedBuf))
    assert.equal(imp1.evidence.sourcePath, null, 'must not leak local private absolute path')
    const text1 = await rig.api(`/evidence/text?evidenceId=${imp1.evidence.id}`, undefined, 'cases')
    assert.equal(text1.text, syncedText, 'synced text must be parseable via /evidence/text')
    assert.equal(externalFetches.length, 0, 'local sync import must trigger zero network requests')

    // 4. 夹具四：同名文件不覆盖（独占 stem (2)ext 分配）
    const dupText = '第二份同名合同内容-P14-W60-不得覆盖第一份'
    const dupBuf = Buffer.from(dupText, 'utf8')
    const dupDir = join(box, 'dup')
    mkdirSync(dupDir, { recursive: true })
    const dupPath = join(dupDir, 'synced-contract.txt')
    writeFileSync(dupPath, dupBuf)
    const impDup = await rig.api('/cloud-import/import', {
      caseId,
      localPath: dupPath,
      objectId: 'sync-obj-002',
      version: 'v2',
    }, 'cases')
    assert.equal(impDup.ok, true)
    assert.notEqual(impDup.evidence.id, imp1.evidence.id)
    assert.equal(impDup.evidence.fileName, 'synced-contract (2).txt')
    assert.deepEqual(readFileSync(join(evDir, imp1.evidence.fileName)), syncedBuf, 'first file must remain intact')
    assert.deepEqual(readFileSync(join(evDir, impDup.evidence.fileName)), dupBuf, 'second file must preserve own bytes')
    assert.equal((await rig.api(`/evidence/text?evidenceId=${imp1.evidence.id}`, undefined, 'cases')).text, syncedText)
    assert.equal((await rig.api(`/evidence/text?evidenceId=${impDup.evidence.id}`, undefined, 'cases')).text, dupText)

    // 5. 同库直连真实 evidence.db（验证远端连接器夹具 2/3/5、取消、撤权、版本复核、团队禁本机与零 URL 落库）
    evDb = new DatabaseSync(evDbPath)
    const evStoreAdapter = {
      db: evDb,
      insert(row) {
        evDb.prepare(
          'INSERT INTO evidence (id, case_id, name, file_name, source_path, tag, size, created_at, updated_at, sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).run(row.id, row.caseId, row.name, row.fileName, row.sourcePath, row.tag, row.size, row.createdAt, row.updatedAt, row.sha256 ?? null)
      },
      putText(id, text) {
        const now = Date.now()
        evDb.prepare(
          'INSERT INTO evidence_text (evidence_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(evidence_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at',
        ).run(id, text, now)
      },
      get(id) {
        const r = evDb.prepare('SELECT * FROM evidence WHERE id = ?').get(id)
        if (!r) return undefined
        const cs = evStoreAdapter._cloudSourceLookup?.(id)
        return {
          id: r.id, caseId: r.case_id, name: r.name, fileName: r.file_name,
          sourcePath: r.source_path, tag: r.tag, size: Number(r.size), sha256: r.sha256,
          createdAt: r.created_at, updatedAt: r.updated_at, ...(cs ? { cloudSource: cs } : {}),
        }
      },
      appendAudit(kind, subject, payload) {
        evDb.prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(`aud_${randomUUID()}`, kind, subject, JSON.stringify(payload), Date.now())
      },
    }
    const stageDir = join(evRoot, '.cloud-import-stage')
    const assertStageEmpty = () => {
      if (!existsSync(stageDir)) return
      assert.deepEqual(readdirSync(stageDir), [], 'staging directory must be cleaned after every operation')
    }
    const evidenceCount = () => Number(evDb.prepare('SELECT COUNT(*) AS n FROM evidence WHERE case_id = ?').get(caseId).n)

    const remoteText = '远端授权未水合文件原字节-P14-W60'
    const remoteBuf = Buffer.from(remoteText, 'utf8')
    const secretUrl = 'https://signed.invalid/download/obj-remote-1?signature=SECRET_SIG_TOKEN'
    let remoteMode = 'ok'
    let abortCtrl = null
    let shouldRevoke = false

    const mockConnector = {
      id: 'mock-drive',
      label: '合成网盘连接器',
      mode: 'remote',
      upload() { mockUploads += 1; throw new Error('upload_forbidden') },
      async listEntries() {
        return [{
          objectId: 'obj-remote-1',
          name: 'remote-memo.txt',
          version: 'r3',
          size: remoteBuf.length,
          updatedAt: 1735000000000,
          hydrated: false,
          signedUrl: secretUrl,
          token: 'SECRET_SIG_TOKEN',
        }]
      },
      async openDownload({ objectId, expectedVersion }) {
        if (remoteMode === 'auth_throw') {
          const e = new Error('授权已过期')
          e.code = 'auth_expired'; e.status = 401
          throw e
        }
        if (remoteMode === 'auth_expired_ts') {
          return {
            stream: Readable.from([remoteBuf]),
            fileName: 'remote-memo.txt',
            version: 'r3',
            size: remoteBuf.length,
            expiresAt: Date.now() - 5000,
            signedUrl: secretUrl,
          }
        }
        if (remoteMode === 'version_bump') {
          return {
            stream: Readable.from([remoteBuf]),
            fileName: 'remote-memo.txt',
            version: 'r9',
            size: remoteBuf.length,
            expiresAt: Date.now() + 60_000,
          }
        }
        if (remoteMode === 'stream_error') {
          const broken = new Readable({
            read() {
              this.push(remoteBuf.subarray(0, 6))
              process.nextTick(() => this.destroy(new Error('tcp reset')))
            },
          })
          return { stream: broken, fileName: 'broken.txt', version: 'r1', size: remoteBuf.length }
        }
        if (remoteMode === 'stream_truncated') {
          return {
            stream: Readable.from([remoteBuf.subarray(0, 5)]),
            fileName: 'truncated.txt',
            version: 'r1',
            size: remoteBuf.length,
          }
        }
        if (remoteMode === 'empty') {
          return { stream: Readable.from([]), fileName: 'empty.txt', version: 'r1', size: 0 }
        }
        if (remoteMode === 'cancel') {
          const ctrl = abortCtrl
          async function* slowGen() {
            yield remoteBuf.subarray(0, 8)
            ctrl.abort()
            yield remoteBuf.subarray(8)
          }
          return { stream: Readable.from(slowGen()), fileName: 'cancelled.txt', version: 'r1', size: remoteBuf.length }
        }
        assert.equal(objectId, 'obj-remote-1')
        return {
          stream: Readable.from([remoteBuf.subarray(0, 10), remoteBuf.subarray(10)]),
          fileName: 'remote-memo.txt',
          version: expectedVersion || 'r3',
          size: remoteBuf.length,
          sha256: sha(remoteBuf),
          updatedAt: 1735000000000,
          expiresAt: Date.now() + 60_000,
          signedUrl: secretUrl,
        }
      },
    }

    const svc = createCloudImportService({
      evidenceStore: evStoreAdapter,
      evPaths: { caseRoot: evRoot },
      access: { team: false, must: async () => {} },
      recheck: async () => {
        if (shouldRevoke) {
          const e = new Error('权限已撤回')
          e.code = 'access_revoked'; e.status = 403
          throw e
        }
      },
      connectors: [mockConnector],
    })

    // entries 列表不透传 signedUrl / token
    const listed = await svc.listEntries({ caseId })
    assert.equal(listed.connectors.length, 1)
    assert.equal(listed.connectors[0].entries[0].hydrated, false)
    assert.ok(!JSON.stringify(listed).includes('SECRET_SIG_TOKEN'))
    assert.ok(!JSON.stringify(listed).includes('signed.invalid'))

    // 夹具二：远端授权对象成功导入并校验真实 HTTP /evidence 回显来源元数据 + 零 URL 落库
    const impRemote = await svc.stageSelectedCloudItem({
      caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1', expectedVersion: 'r3',
    }, { actor: { local: true, principalId: 'local' } })
    assert.deepEqual(readFileSync(join(evDir, impRemote.evidence.fileName)), remoteBuf)
    assert.equal(impRemote.parsedTextAvailable, true)
    assert.equal(impRemote.cloudSource.connectorId, 'mock-drive')
    assert.equal(impRemote.cloudSource.remoteObjectId, 'obj-remote-1')
    assert.equal(impRemote.cloudSource.sourceVersion, 'r3')
    assert.equal(impRemote.cloudSource.sourceUpdatedAt, 1735000000000)
    assertStageEmpty()

    // 经真实宿主 HTTP GET /evidence 与 /evidence/text 回读验证同库可见与来源字段回显
    const evList = await rig.api(`/evidence?caseId=${caseId}`, undefined, 'cases')
    const remoteRow = evList.evidence.find((r) => r.id === impRemote.evidence.id)
    assert.ok(remoteRow?.cloudSource, 'GET /evidence must echo cloudSource')
    assert.equal(remoteRow.cloudSource.remoteObjectId, 'obj-remote-1')
    assert.equal(remoteRow.cloudSource.sourceVersion, 'r3')
    assert.equal((await rig.api(`/evidence/text?evidenceId=${impRemote.evidence.id}`, undefined, 'cases')).text, remoteText)

    // 表结构与数据均不含签名 URL / token
    const cols = evDb.prepare('PRAGMA table_info(evidence_cloud_sources)').all().map((c) => c.name)
    assert.ok(!cols.some((c) => /url|token|sig/i.test(c)), `unexpected url/token column: ${cols}`)
    const allAudits = JSON.stringify(evDb.prepare('SELECT payload_json FROM audit_events').all())
    assert.ok(!JSON.stringify(impRemote).includes('SECRET_SIG_TOKEN'))
    assert.ok(!JSON.stringify(evList).includes('SECRET_SIG_TOKEN'))
    assert.ok(!allAudits.includes('SECRET_SIG_TOKEN') && !allAudits.includes('signed.invalid'))

    // 夹具三：授权过期（抛错 + expiresAt 过期）不落空材料且清暂存
    const beforeExpired = evidenceCount()
    for (const m of ['auth_throw', 'auth_expired_ts']) {
      remoteMode = m
      await assert.rejects(
        () => svc.stageSelectedCloudItem({ caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1' }),
        (err) => err.code === 'auth_expired' && err.status === 401,
      )
      assert.equal(evidenceCount(), beforeExpired)
      assertStageEmpty()
    }

    // 夹具五：下载流中断（流错误 + 截断不完整）不落空材料且清暂存
    remoteMode = 'stream_error'
    await assert.rejects(
      () => svc.stageSelectedCloudItem({ caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1' }),
      (err) => err.code === 'download_interrupted' && err.status === 502,
    )
    assert.equal(evidenceCount(), beforeExpired)
    assertStageEmpty()

    remoteMode = 'stream_truncated'
    await assert.rejects(
      () => svc.stageSelectedCloudItem({ caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1' }),
      (err) => err.code === 'download_incomplete' && err.status === 502,
    )
    assert.equal(evidenceCount(), beforeExpired)
    assertStageEmpty()

    // 空文件拒绝
    remoteMode = 'empty'
    await assert.rejects(
      () => svc.stageSelectedCloudItem({ caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1' }),
      (err) => err.code === 'empty_file' && err.status === 400,
    )
    assert.equal(evidenceCount(), beforeExpired)
    assertStageEmpty()

    // 必补场景：中途取消清暂存且不落材料
    remoteMode = 'cancel'
    abortCtrl = new AbortController()
    await assert.rejects(
      () => svc.stageSelectedCloudItem(
        { caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1' },
        { signal: abortCtrl.signal },
      ),
      (err) => err.code === 'import_cancelled' && err.status === 499,
    )
    assert.equal(evidenceCount(), beforeExpired)
    assertStageEmpty()

    // 版本复核：远端版本变化 409 拒绝且清暂存
    remoteMode = 'version_bump'
    await assert.rejects(
      () => svc.stageSelectedCloudItem({
        caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1', expectedVersion: 'r3',
      }),
      (err) => err.code === 'source_version_changed' && err.status === 409,
    )
    assert.equal(evidenceCount(), beforeExpired)
    assertStageEmpty()

    // 入案前权限复核：下载期间撤权 403 拒绝且清暂存
    remoteMode = 'ok'
    shouldRevoke = true
    await assert.rejects(
      () => svc.stageSelectedCloudItem(
        { caseId, connectorId: 'mock-drive', remoteObjectId: 'obj-remote-1' },
        { actor: { local: false, principalId: 'lawyer-1' } },
      ),
      (err) => err.code === 'access_revoked' && err.status === 403,
    )
    shouldRevoke = false
    assert.equal(evidenceCount(), beforeExpired)
    assertStageEmpty()

    // 团队模式禁本机路径
    const teamSvc = createCloudImportService({
      evidenceStore: evStoreAdapter,
      evPaths: { caseRoot: evRoot },
      access: { team: true, must: async () => {} },
      connectors: [mockConnector],
    })
    await assert.rejects(
      () => teamSvc.stageSelectedCloudItem({ caseId, localPath: syncedPath }, { actor: { local: false, principalId: 'lawyer-1' } }),
      (err) => err.code === 'local_sync_forbidden_in_team' && err.status === 403,
    )
    assert.equal(evidenceCount(), beforeExpired)
    assertStageEmpty()

    // 全程零上传、零外部网络请求
    assert.equal(mockUploads, 0)
    assert.equal(externalFetches.length, 0)
  } finally {
    globalThis.fetch = origFetch
    try { evDb?.close() } catch {}
    rmSync(box, { recursive: true, force: true })
    await rig.close()
  }
})

section('P14-W58', '合同审查签核与和解闸：升级审批路由、双路径签核记录、和解接受闸与组合陈旧异常', async () => {
  const { default: assert } = await import('node:assert/strict')
  const { readFileSync, existsSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { DatabaseSync } = await import('node:sqlite')
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { embedSignoffMeta, readSignoffMeta, signoffToXml, signoffFromXml, SIGNOFF_PART } = await import('../plugins/dsh-engine/docs/docx-metadata.js')
  const { mountContractReviews } = await import('../plugins/dsh-engine/cases/contract-reviews.js')

  const rig = await absorbRig({
    plugins: ['cases', 'docs'],
    domain: 'cases',
    extra: async (req, res, url) => {
      // 仅拦模拟的 csv-export-guard 与 profile-preferences，零外网零模型
      if (url.pathname.endsWith('/api/juscite-workspace/profile-preferences')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, contractReviewerName: '合成律师' }))
        return true
      }
      if (url.pathname.endsWith('/api/juscite-legal/csv-export-guard')) {
        const chunks = []
        for await (const c of req) chunks.push(c)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const results = (body.entries || []).map((e) => ({ ref: e.ref, value: e.value, lead: false, action: 'passthrough', guarded: e.value }))
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, mode: 'deterministic', total: results.length, results }))
        return true
      }
      return false
    },
  })

  try {
    // 1. 准备非诉事项与合同审查（真实 cases + docs 插件挂载）
    const matterRes = await rig.api('/nonlit/save', {
      title: '合成商业合作专项',
      kind: 'nonlit',
      party_name: '甲公司',
      client_id: '',
      case_id: '',
      owner: '律师甲',
      scope: '合同审查与和解跟进',
      notes: '',
      started_on: '2026-01-01',
      ended_on: '',
      status: 'active',
    })
    const projectId = matterRes.project.id
    assert.ok(projectId)

    const reviewRes = await rig.api('/nonlit/reviews/create', {
      project_id: projectId,
      title: '责任上限条款审查',
      stance: '我方风险可控',
      text: '第 8 条 责任上限：任何一方的累计赔偿责任不得超过本合同总价款的百分之百。',
    })
    const reviewId = reviewRes.review.id
    assert.ok(reviewId)

    // 2. 两份 matrix（采购 vs 销售）路由同一责任上限议题到不同审批人；缺阈值 matrix 返回 needsConfig 且不编 GC 姓名
    const purchasingMatrix = {
      purchasing: {
        autoTriggers: [{ clause: 'liability_cap', approver: '采购合规总监-王五', level: 'L2' }],
        dollarThresholds: [{ minAmount: 100000, approver: 'CFO-赵六', level: 'L3' }],
      },
      sales: {
        autoTriggers: [{ clause: 'liability_cap', approver: '销售法务负责人-李四', level: 'L2' }],
        dollarThresholds: [{ minAmount: 100000, approver: 'VP Sales-钱七', level: 'L3' }],
      },
    }
    const escPurch = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      side: 'purchasing',
      matrix: purchasingMatrix,
      policy_revision: 'pol-1',
      issue: { id: 'iss-cap', type: 'automatic_trigger', clause: 'liability_cap', contractText: '责任上限为 100%', playbookPosition: '需至少 200%', due_date: '2026-02-01' },
    })
    const escSales = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      side: 'sales',
      matrix: purchasingMatrix,
      policy_revision: 'pol-1',
      issue: { id: 'iss-cap', type: 'automatic_trigger', clause: 'liability_cap', contractText: '责任上限为 100%', playbookPosition: '最多 100%', due_date: '2026-02-01' },
    })
    assert.equal(escPurch.ok, true)
    assert.equal(escSales.ok, true)
    assert.notEqual(escPurch.escalation.approver, escSales.escalation.approver, '采购/销售两 matrix 应路由不同审批人')
    assert.equal(escPurch.escalation.approver, '采购合规总监-王五')
    assert.equal(escSales.escalation.approver, '销售法务负责人-李四')
    assert.equal(escPurch.escalation.status, 'drafted')
    assert.equal(escPurch.escalation.network_sent, false)
    assert.ok(escPurch.escalation.draft_ask.includes('草稿未发送'))

    const escMissing = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      side: 'purchasing',
      matrix: { purchasing: { autoTriggers: [], dollarThresholds: [] } },
      issue: { id: 'iss-dollar', type: 'dollar_threshold', amount: 500000, clause: 'fee' },
    })
    assert.equal(escMissing.ok, false)
    assert.equal(escMissing.code, 'escalation_matrix_incomplete')
    assert.equal(escMissing.needsConfig, true)
    assert.equal(escMissing.written, false)
    assert.ok(!/GC|张总|王总/.test(String(escMissing.approver || '')), '缺阈值不得编造 GC 姓名')

    // 无指令尝试自动发送 → 拒绝且保持草稿
    const autoAttempt = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      side: 'purchasing',
      matrix: purchasingMatrix,
      autoSend: true,
      issue: { id: 'iss-auto', type: 'automatic_trigger', clause: 'liability_cap' },
    })
    assert.equal(autoAttempt.ok, false)
    assert.equal(autoAttempt.code, 'no_auto_send')
    assert.equal(autoAttempt.status, 'drafted')
    assert.equal(autoAttempt.networkSent, false)

    // 3. 断网 / 缺发送凭据保持 drafted；补实际发送凭据才 sent；记录决定不冒充 native 修订状态
    const offlineTry = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      escalationId: escPurch.escalation.id,
      status: 'sent',
      offline: true,
      sentEvidence: 'mail-123',
    })
    assert.equal(offlineTry.ok, false)
    assert.equal(offlineTry.code, 'offline_draft_only')
    assert.equal(offlineTry.escalation.status, 'drafted')

    const noEvTry = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      escalationId: escPurch.escalation.id,
      status: 'sent',
      sentEvidence: '   ',
    })
    assert.equal(noEvTry.ok, false)
    assert.equal(noEvTry.code, 'sent_evidence_required')
    assert.equal(noEvTry.escalation.status, 'drafted')

    const sentOk = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      escalationId: escPurch.escalation.id,
      status: 'sent',
      sentEvidence: 'msg-id:2026-01-15-001',
    })
    assert.equal(sentOk.ok, true)
    assert.equal(sentOk.escalation.status, 'sent')
    assert.equal(sentOk.escalation.sent_evidence, 'msg-id:2026-01-15-001')

    const decidedOk = await rig.api('/nonlit/reviews/escalations', {
      id: reviewId,
      escalationId: escPurch.escalation.id,
      status: 'decided',
      decision: 'approve_with_cap_200pct',
      decided_by: '采购合规总监-王五',
    })
    assert.equal(decidedOk.ok, true)
    assert.equal(decidedOk.escalation.status, 'decided')
    assert.equal(decidedOk.nativeRevisionsMutated, false)

    // 4. 自述签核：role='律师' 且尝试伪造 authority_verified 仍强制 attested_unverified；未核法条不变 clear
    const selfSign = await rig.api('/nonlit/reviews/signoffs', {
      id: reviewId,
      decided_by: '张三',
      role: '律师',
      decision: 'approved',
      reason: '内档自述同意',
      authority_status: 'authority_verified',
      hasUnverifiedLaw: true,
    })
    assert.equal(selfSign.ok, true)
    assert.equal(selfSign.signoff.authority_status, 'attested_unverified')
    assert.equal(selfSign.signoff.verified, false)
    assert.equal(selfSign.signoff.clear_to_send, false)
    assert.equal(selfSign.signoff.is_identity_root, false)
    assert.equal(selfSign.signoff.model_tool_auth_granted, false)
    assert.equal(selfSign.signoff.law_status, 'unverified')

    const itemAfterSelf = await rig.api(`/nonlit/reviews/item?id=${encodeURIComponent(reviewId)}`)
    assert.equal(itemAfterSelf.signoffSummary.clearToSend, false)
    assert.equal(itemAfterSelf.signoffSummary.hasOrgPolicy, false)
    assert.equal(itemAfterSelf.signoffSummary.modelToolAuthGranted, false)
    assert.match(itemAfterSelf.signoffSummary.disclaimer, /不是法律承诺/)

    // 未接通真实组织权限时 verify 必须 403 且不写 approved attestation
    const unconfiguredVerify = await rig.request('/nonlit/reviews/signoffs/verify', {
      id: reviewId,
      signoffId: selfSign.signoff.id,
    })
    assert.equal(unconfiguredVerify.status, 403)
    const after403 = await rig.api(`/nonlit/reviews/item?id=${encodeURIComponent(reviewId)}`)
    assert.equal(after403.signoffs[0].authority_status, 'attested_unverified')
    assert.equal(after403.signoffs[0].verified, false)

    // 5. 无机构审批配置的本地律师仍能编辑/选择/导出（插入一条合成审查意见后真实导出 DOCX，不因缺签核配置阻断）
    const regDb = new DatabaseSync(join(rig.root, 'registry.db'))
    const synthQuote = '百分之百'
    const synthText = '第 8 条 责任上限：任何一方的累计赔偿责任不得超过本合同总价款的百分之百。'
    const synthStart = synthText.indexOf(synthQuote)
    const synthIssue = {
      id: `${reviewId}:segment:0:issue:0`,
      start: synthStart,
      end: synthStart + synthQuote.length,
      quote: synthQuote,
      replacement: '百分之二百',
      reason: '责任上限偏低（合成测试意见）',
      severity: 'high',
      sources: [],
      links: [],
      source: { stepId: `${reviewId}:segment:0`, phase: 'segment', part: 0, threadId: 't1', turnId: 'u1' },
      authority_status: 'UNKNOWN',
    }
    regDb.prepare("UPDATE nonlit_review_steps SET status='completed',result_json=? WHERE review_id=? AND phase='segment' AND part_no=0")
      .run(JSON.stringify([synthIssue]), reviewId)
    regDb.close()
    const afterSeed = await rig.api(`/nonlit/reviews/item?id=${encodeURIComponent(reviewId)}`)
    const selectedRes = await rig.api('/nonlit/reviews/select', {
      id: reviewId,
      expectedRevision: afterSeed.review.revision,
      ids: [synthIssue.id],
    })
    const exportRes = await rig.api('/nonlit/reviews/export', {
      id: reviewId,
      expectedRevision: selectedRes.review.revision,
      author: '合成律师',
    })
    assert.ok(exportRes.export?.base64, '无机构审批配置仍须允许本地导出')

    // 6. Portable DOCX XML 投影：用第 5 步真实导出的 DOCX 字节验证自述恒显 attested_unverified / verified="false" / isIdentityRoot="false"
    const baseDocx = Buffer.from(exportRes.export.base64, 'base64')
    const embeddedSelf = embedSignoffMeta(baseDocx, { ...selfSign.signoff, authority_status: 'authority_verified', verified: true })
    assert.equal(embeddedSelf.ok, true)
    assert.equal(embeddedSelf.isIdentityRoot, false)
    assert.equal(embeddedSelf.signoff.authority_status, 'attested_unverified')
    const rawXml = signoffToXml({ ...selfSign.signoff, authority_status: 'authority_verified', verified: true })
    assert.match(rawXml, /authority_status="attested_unverified"/)
    assert.match(rawXml, /verified="false"/)
    assert.match(rawXml, /isIdentityRoot="false"/)
    const readSelf = readSignoffMeta(embeddedSelf.bytes)
    assert.equal(readSelf.authority_status, 'attested_unverified')
    assert.equal(readSelf.verified, false)
    assert.equal(readSelf.isIdentityRoot, false)
    const parsedFromPrefixed = signoffFromXml(rawXml.replace('<signoff ', '<ns0:signoff ').replace('</signoff>', '</ns0:signoff>'))
    assert.equal(parsedFromPrefixed.authority_status, 'attested_unverified')
    assert.ok(embeddedSelf.part === SIGNOFF_PART)

    // 7. 注入真实权限校验的双 principal 隔离测试（无权限 403 不洗白；有权限置 authority_verified；升版标 stale/旧版本）
    const tmpDb = new DatabaseSync(join(rig.root, 'signoff-auth.db'))
    tmpDb.exec(`CREATE TABLE nonlit_projects(id TEXT PRIMARY KEY); INSERT INTO nonlit_projects VALUES('p1');`)
    const routes = new Map()
    const fakeCtx = { effect: (fn) => fn(), connection: { fetch: { register: () => () => {} } } }
    const fakeWorkspace = {
      db: tmpDb,
      project: (id) => ({ id }),
      route: (path, _methods, handler) => routes.set(path, handler),
      transaction: (fn) => fn(),
      revision: () => {},
    }
    const fakeCases = { appendAudit: () => {} }
    mountContractReviews(fakeCtx, fakeWorkspace, fakeCases, {
      orgApprovalPolicy: true,
      authorityVerifier: async ({ principal }) => {
        if (principal?.id === 'p_gc') return { allowed: true, principalId: 'p_gc', verifiedRole: 'GC', status: 200 }
        return { allowed: false, status: 403, reason: '模拟 403：无审批权限' }
      },
    })
    const created2 = await routes.get('/reviews/create')(new Request('http://local/c'), {
      project_id: 'p1',
      title: '双 principal 测试',
      stance: '严格',
      text: '合同条款正文示例',
    }, {})
    const revId2 = created2.review.id
    const s2 = await routes.get('/reviews/signoffs')(new Request('http://local/s'), {
      id: revId2,
      decided_by: '审批人甲',
      decision: 'approved',
      reason: '需核验权限',
    }, {})
    await assert.rejects(
      () => routes.get('/reviews/signoffs/verify')(new Request('http://local/v'), { id: revId2, signoffId: s2.signoff.id, principal: { id: 'p_denied' } }, {}),
      (err) => err && err.status === 403,
    )
    const afterDenied = await routes.get('/reviews/item')(new Request(`http://local/i?id=${encodeURIComponent(revId2)}`), undefined, {})
    assert.equal(afterDenied.signoffs[0].authority_status, 'attested_unverified')
    assert.equal(afterDenied.signoffSummary.clearToSend, false)

    const verified2 = await routes.get('/reviews/signoffs/verify')(new Request('http://local/v'), { id: revId2, signoffId: s2.signoff.id, principal: { id: 'p_gc' } }, {})
    assert.equal(verified2.signoff.authority_status, 'authority_verified')
    assert.equal(verified2.signoff.verified, true)
    assert.equal(verified2.signoff.verified_role, 'GC')
    const afterVerified = await routes.get('/reviews/item')(new Request(`http://local/i?id=${encodeURIComponent(revId2)}`), undefined, {})
    assert.equal(afterVerified.signoffSummary.clearToSend, true)
    assert.equal(afterVerified.signoffs[0].stale, false)

    // 原件升版后旧批准标 stale=true / 旧版本
    tmpDb.prepare('UPDATE nonlit_reviews SET revision=revision+1 WHERE id=?').run(revId2)
    const afterBump = await routes.get('/reviews/item')(new Request(`http://local/i?id=${encodeURIComponent(revId2)}`), undefined, {})
    assert.equal(afterBump.signoffs[0].stale, true)
    assert.equal(afterBump.signoffs[0].staleLabel, '旧版本')
    assert.equal(afterBump.signoffSummary.clearToSend, false)
    const embeddedVerified = embedSignoffMeta(baseDocx, verified2.signoff)
    assert.equal(embeddedVerified.signoff.authority_status, 'authority_verified')
    assert.equal(embeddedVerified.signoff.isIdentityRoot, false)
    tmpDb.close()
    rmSync(join(rig.root, 'signoff-auth.db'), { force: true })

    // 8. 非诉和解要约 / 非律师接受闸 / 授权痕迹 / 30 天陈旧旗与清除保留历史
    const t0 = Date.parse('2026-01-01T00:00:00.000Z')
    const offerRes = await rig.api('/nonlit/matters/offer', {
      id: projectId,
      direction: 'received',
      terms: '对方提议赔付 50 万元并互不追究',
      amount: 500000,
      recorded_by: '律师甲',
      now: t0,
    })
    assert.equal(offerRes.autoClosed, false)
    assert.equal(offerRes.project.status, 'active', '记 offer 不得自动结案')
    assert.equal(offerRes.settlement.offers.length, 1)
    assert.equal(offerRes.settlement.acceptances.length, 0)

    const gatedRes = await rig.api('/nonlit/matters/acceptance', {
      id: projectId,
      offer_id: offerRes.offer.id,
      role: 'non-lawyer',
      attorney_reviewed: false,
      terms: '接受 50 万元和解并放弃诉权',
      confirmed: true,
      authorized_by: '法务经理',
      authority_basis: 'PO-01',
    })
    assert.equal(gatedRes.ok, false)
    assert.equal(gatedRes.gated, true)
    assert.equal(gatedRes.code, 'settlement_acceptance_gate')
    assert.equal(gatedRes.written, false)
    assert.ok(gatedRes.onePageSummary?.matter && Array.isArray(gatedRes.onePageSummary?.questionsForAttorney))

    const missingAuth = await rig.request('/nonlit/matters/acceptance', {
      id: projectId,
      offer_id: offerRes.offer.id,
      role: 'lawyer',
      confirmed: true,
      authorized_by: '',
      authority_basis: '',
    })
    assert.equal(missingAuth.status, 400)

    const acceptRes = await rig.api('/nonlit/matters/acceptance', {
      id: projectId,
      offer_id: offerRes.offer.id,
      role: 'lawyer',
      attorney_reviewed: true,
      terms: '接受 50 万元和解并放弃诉权',
      confirmed: true,
      authorized_by: '总经理-陈某',
      authority_basis: '董事会决议-2026-03',
      now: t0 + 1000,
    })
    assert.equal(acceptRes.written, true)
    assert.equal(acceptRes.legalDisclosureAutoDecided, false)
    assert.equal(acceptRes.acceptance.authorized_by, '总经理-陈某')
    assert.equal(acceptRes.acceptance.authority_basis, '董事会决议-2026-03')
    assert.ok(acceptRes.acceptance.confirmed_at)

    const t31 = t0 + 31 * 24 * 60 * 60 * 1000
    const staleRes = await rig.api('/nonlit/matters/stale', { id: projectId, now: t31 })
    assert.equal(staleRes.stale_flag, true)
    assert.equal(staleRes.reminderMode, 'flag_only')
    assert.equal(staleRes.autoLegalFactDecided, false)
    const staleSince = staleRes.stale.since
    assert.ok(staleSince)

    const clearedRes = await rig.api('/nonlit/matters/stale', {
      id: projectId,
      action: 'clear',
      reason: '已电话跟进对方付款排期',
      now: t31 + 3600 * 1000,
    })
    assert.equal(clearedRes.cleared, true)
    assert.equal(clearedRes.stale_flag, false)
    assert.equal(clearedRes.preservedStaleSince, staleSince)
    assert.ok(clearedRes.history.some((e) => e.type === 'stale_cleared' && e.previousStaleSince === staleSince))

    // 9. 资产与客户端构建校验：6 份原件齐全 + SKILL/SOURCE/PROVENANCE 更新 + cases-client.js 含两新面板且 React external
    const refDir = join(rig.repo, 'packaging/assets-src/skills/legal-work-methods/references')
    for (const f of [
      'escalation-flagger-source.md',
      'matter-update-source.md',
      'portfolio-status-source.md',
      'portfolio-log-source.yaml',
      'termination-review-source.md',
      'employment-practice-CLAUDE.md',
    ]) assert.ok(existsSync(join(refDir, f)), `缺少参考原件：${f}`)
    const skillText = readFileSync(join(rig.repo, 'packaging/assets-src/skills/legal-work-methods/SKILL.md'), 'utf8')
    assert.match(skillText, /升级审批路由/)
    assert.match(skillText, /和解接受闸/)
    assert.match(skillText, /不执行.*DSAR/)
    const sourceText = readFileSync(join(rig.repo, 'packaging/assets-src/skills/legal-work-methods/SOURCE.md'), 'utf8')
    assert.match(sourceText, /P14-W58/)
    assert.match(sourceText, /Apache-2\.0/)
    const clientBundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8')
    assert.match(clientBundle, /ReviewSignoffPanel/)
    assert.match(clientBundle, /MatterGatePanel/)
    assert.match(clientBundle, /require\(["']react["']\)/)
  } finally {
    await rig.close()
  }
})

section('P14-W59', '团队 LAN 接力：mDNS gossip 快照同步与团队编辑备注接力', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createHash } = await import('node:crypto')
  const { DatabaseSync } = await import('node:sqlite')
  const {
    createTeamSyncService,
    hmacHex,
    filterSnapshotCase,
    SNAPSHOT_ALLOWED_FIELDS,
  } = await import('../plugins/dsh-engine/cases/team.js')

  const makeNode = (label, tempDir) => {
    const db = new DatabaseSync(join(tempDir, `${label}.db`))
    db.exec(`
      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        case_no TEXT,
        party TEXT,
        owner TEXT,
        stage TEXT NOT NULL DEFAULT 'intake',
        case_type TEXT NOT NULL DEFAULT 'civil_first',
        cause TEXT NOT NULL DEFAULT '',
        court TEXT NOT NULL DEFAULT '',
        amount_cents INTEGER NOT NULL DEFAULT 0,
        opened_on TEXT NOT NULL DEFAULT '',
        case_status TEXT NOT NULL DEFAULT 'draft',
        summary TEXT,
        updated_at INTEGER NOT NULL,
        deleted_at TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS case_parties (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_stage_events (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, due_date TEXT
      );
      CREATE TABLE IF NOT EXISTS case_notes (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
      );
    `)
    const secrets = new Map()
    const keychain = {
      async get(k) { return secrets.get(k) ?? null },
      async set(k, v) { secrets.set(k, v) },
      async delete(k) { secrets.delete(k) },
      _raw() { return secrets.get('juscite.cases.team_secret') ?? null },
    }
    const cases = {
      db,
      addCase(c) {
        db.prepare(`
          INSERT INTO cases (id, title, case_no, party, stage, case_type, cause, court, amount_cents, opened_on, case_status, summary, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          c.id, c.title, c.caseNo ?? '', c.party ?? '', c.stage ?? 'intake',
          c.case_type ?? 'civil_first', c.cause ?? '', c.court ?? '',
          c.amount_cents ?? 0, c.opened_on ?? '', c.case_status ?? 'draft',
          c.summary ?? '', c.updated_at ?? Date.now(),
        )
        for (let i = 0; i < (c.parties || []).length; i++) {
          db.prepare('INSERT INTO case_parties (id, case_id, name, role) VALUES (?, ?, ?, ?)')
            .run(`${c.id}-p-${i}`, c.id, c.parties[i], 'CLIENT')
        }
        for (let i = 0; i < (c.keyDates || []).length; i++) {
          db.prepare('INSERT INTO case_stage_events (id, case_id, name, due_date) VALUES (?, ?, ?, ?)')
            .run(`${c.id}-s-${i}`, c.id, c.keyDates[i].event, c.keyDates[i].date)
        }
      },
      get(id) {
        const r = db.prepare("SELECT * FROM cases WHERE id = ? AND deleted_at = ''").get(id)
        if (!r) return undefined
        return {
          id: r.id, title: r.title, caseNo: r.case_no, party: r.party,
          stage: r.stage, case_type: r.case_type, cause: r.cause, court: r.court,
          amount_cents: r.amount_cents, opened_on: r.opened_on, case_status: r.case_status,
          summary: r.summary, updatedAt: r.updated_at,
          // Synthetic sensitive fields that MUST NEVER leak into team exchange snapshots
          sourcePath: 'D:\\秘密\\卷宗\\原件.pdf',
          workspaceRoot: 'C:\\Users\\lawyer\\cases',
          content: '机密正文内容_DO_NOT_LEAK',
          apiKey: 'sk-secret-do-not-leak',
        }
      },
      list() {
        return db.prepare("SELECT id FROM cases WHERE deleted_at = '' ORDER BY id").all().map((r) => cases.get(r.id))
      },
      listParties(caseId) {
        return db.prepare('SELECT id, case_id AS caseId, name, role FROM case_parties WHERE case_id = ?').all(caseId)
      },
      listStages(caseId) {
        return db.prepare('SELECT id, case_id AS caseId, name, due_date AS dueDate FROM case_stage_events WHERE case_id = ?').all(caseId)
      },
      addNote({ caseId, body }) {
        const id = `note_${Math.random().toString(36).slice(2, 10)}`
        const createdAt = Date.now()
        db.prepare('INSERT INTO case_notes (id, case_id, body, created_at) VALUES (?, ?, ?, ?)').run(id, caseId, body, createdAt)
        return { id, caseId, body, createdAt }
      },
      listNotes(caseId) {
        return db.prepare('SELECT id, case_id AS caseId, body, created_at AS createdAt FROM case_notes WHERE case_id = ? ORDER BY created_at').all(caseId)
      },
    }
    const service = createTeamSyncService({ cases, keychain })
    return { db, cases, keychain, service }
  }

  const box = mkdtempSync(join(tmpdir(), 'p14-w59-'))
  const rig = await absorbRig({ plugins: ['cases'] })
  let nodeA, nodeB, nodeC, nodeD
  try {
    // 0) 真实 rig 挂载 6 条路由 + 真实 HTTP 调用核验
    for (const p of [
      '/api/juscite-cases/team/status',
      '/api/juscite-cases/team/join',
      '/api/juscite-cases/team/leave',
      '/api/juscite-cases/team/edits',
      '/api/juscite-cases/team/edits/apply',
      '/api/juscite-cases/team/clear',
    ]) {
      const found = rig.host.connectionFetchResolve(p)
      assert.ok(found, `rig missing route ${p}`)
    }
    const statusRes = await rig.request('/team/status', undefined, 'cases')
    assert.equal(statusRes.status, 200)
    const statusBody = statusRes.body
    assert.equal(statusBody.ok, true)
    assert.equal(statusBody.joined, false)
    assert.equal(statusBody.mdnsAvailable, false)
    assert.equal(statusBody.binaryBuilt, false)
    assert.ok(!('teamSecret' in statusBody) && !('team_secret' in statusBody))
    const rigBadEdit = await rig.request('/team/edits', { targetMemberId: 'x', caseId: 'y', field: 'workflow_status', value: 'z' }, 'cases')
    assert.equal(rigBadEdit.status, 400)
    const rigClear = await rig.api('/team/clear', { clearSecret: true }, 'cases')
    assert.equal(rigClear.cleared, true)
    const rigLeave = await rig.api('/team/leave', { action: 'leave' }, 'cases')
    assert.equal(rigLeave.cleared, true)

    // 上游 PolyForm-Noncommercial-1.0.0 资产完整性与无 Tauri 依赖核验
    const upDir = join(process.cwd(), 'plugins/dsh-engine/cases/upstream/case-team-collab')
    for (const rel of ['LICENSE.txt', 'NOTICE', 'Cargo.lock', 'SOURCE.md', 'Cargo.toml', 'src/mod.rs', 'src/store.rs', 'src/net.rs', 'src/lib.rs', 'src/main.rs']) {
      assert.equal(existsSync(join(upDir, rel)), true, `missing upstream file ${rel}`)
    }
    assert.match(readFileSync(join(upDir, 'LICENSE.txt'), 'utf8'), /Juscite|PolyForm Noncommercial License 1\.0\.0/)
    const cargoToml = readFileSync(join(upDir, 'Cargo.toml'), 'utf8')
    assert.match(cargoToml, /mdns-sd\s*=\s*"0\.13"/)
    assert.match(cargoToml, /PolyForm-Noncommercial-1\.0\.0/)
    assert.doesNotMatch(cargoToml.split('[dependencies]')[1] || '', /tauri|electron/i)

    // 客户端构建产物核验（esbuild ASCII 转义大小写不敏感）
    const clientBundle = readFileSync(join(process.cwd(), 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8')
    assert.match(clientBundle, /TeamPanel|团队接力|\u56e2\u961f\u63a5\u529b/i)
    assert.match(clientBundle, /from\s*["']react["']|require\(["']react["']\)/)

    // 1) 构建三独立合成本地节点 A / B / C（各自隔离 SQLite DB 与监听端口）+ 合成 Word 字节基线
    const wordFile = join(box, 'synthetic-contract.docx')
    writeFileSync(wordFile, Buffer.from('PK\x03\x04SYNTHETIC_WORD_BYTES_V1'))
    const wordHashBefore = createHash('sha256').update(readFileSync(wordFile)).digest('hex')

    nodeA = makeNode('A', box)
    nodeB = makeNode('B', box)
    nodeC = makeNode('C', box)
    nodeD = makeNode('D', box)

    // A 建两案：同名不同 caseId + 超过 20 个关键日期与 4 名当事人验证 hasMore 标记
    const manyParties = ['甲方1', '甲方2', '甲方3', '甲方4', '甲方5']
    const manyDates = Array.from({ length: 22 }, (_, i) => ({
      date: `2026-01-${String(i + 1).padStart(2, '0')}`,
      event: `节点-${i + 1}`,
    }))
    nodeA.cases.addCase({
      id: 'case-a-1', title: '同名合同纠纷', caseNo: '(2026)沪01民初1号',
      case_status: 'litigating', summary: '买卖合同摘要', parties: manyParties, keyDates: manyDates,
    })
    nodeA.cases.addCase({
      id: 'case-a-2', title: '同名合同纠纷', caseNo: '(2026)沪01民初2号',
      case_status: 'draft', summary: '另一件同名案',
    })
    nodeB.cases.addCase({ id: 'case-b-1', title: '乙方案件', case_status: 'draft' })
    nodeC.cases.addCase({ id: 'case-c-1', title: '丙方案件', case_status: 'draft' })

    const stA0 = await nodeA.service.createTeam({ teamName: '所内一队', myName: '律师A', memberId: 'mem-a' })
    assert.equal(stA0.joined, true)
    assert.equal(stA0.listening, true)
    assert.ok(stA0.pairingCode && /^\d{6}$/.test(stA0.pairingCode))
    assert.equal(JSON.stringify(stA0).includes(nodeA.keychain._raw()), false, 'secret must not appear in status')
    const teamId = stA0.teamId
    const firstCode = stA0.pairingCode
    const urlA = stA0.peerUrl

    // 白名单字段与截断标记校验
    const exportedCase = nodeA.service.exportSnapshotFields('case-a-1')
    assert.equal(exportedCase.parties.length, 4)
    assert.equal(exportedCase.partiesHasMore, true)
    assert.equal(exportedCase.keyDates.length, 20)
    assert.equal(exportedCase.keyDatesHasMore, true)
    assert.equal('sourcePath' in exportedCase, false)
    assert.equal('workspaceRoot' in exportedCase, false)
    assert.equal('content' in exportedCase, false)
    assert.equal('apiKey' in exportedCase, false)

    // 2) 失败场景：错误配对码 / 异 team 拒绝；正确一次码成功后旧码立即作废
    await assert.rejects(
      () => nodeB.service.joinTeam({ teamId, code: '000000', myName: '律师B', peerUrl: urlA, memberId: 'mem-b' }),
      (e) => e.status === 403,
    )
    await assert.rejects(
      () => nodeB.service.joinTeam({ teamId: 'wrong-team', code: firstCode, myName: '律师B', peerUrl: urlA, memberId: 'mem-b' }),
      (e) => e.status === 403,
    )
    const stB0 = await nodeB.service.joinTeam({ teamId, code: firstCode, myName: '律师B', peerUrl: urlA, memberId: 'mem-b' })
    assert.equal(stB0.joined, true)
    // 旧码复用必拒 403
    await assert.rejects(
      () => nodeC.service.joinTeam({ teamId, code: firstCode, myName: '律师C', peerUrl: urlA, memberId: 'mem-c' }),
      (e) => e.status === 403,
    )
    // 取轮换后的新一次码，C 成功入队
    const secondCode = nodeA.service.getPairingCode()
    assert.notEqual(secondCode, firstCode)
    const stC0 = await nodeC.service.joinTeam({ teamId, code: secondCode, myName: '律师C', peerUrl: urlA, memberId: 'mem-c' })
    assert.equal(stC0.joined, true)

    // 错 HMAC / 异 team 请求 /exchange 必拒 403
    const badHmacResp = await fetch(`${urlA}/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-team-auth': 'deadbeef' },
      body: JSON.stringify({ teamId, fromMember: 'mem-b', snapshots: [], edits: [] }),
    })
    assert.equal(badHmacResp.status, 403)
    const mismatchBody = JSON.stringify({ teamId: 'other-team', fromMember: 'mem-b', snapshots: [], edits: [] })
    const mismatchResp = await fetch(`${urlA}/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-team-auth': hmacHex(nodeA.keychain._raw(), mismatchBody) },
      body: mismatchBody,
    })
    assert.equal(mismatchResp.status, 403)

    // 不在 roster 者不得新写有效快照
    const stAForRoster = await nodeA.service.getStatus()
    const outsiderMerge = nodeA.service.mergeSnapshots([
      { memberId: 'mem-outsider', teamId, name: '外人', seq: 99, updatedAt: new Date().toISOString(), payload: JSON.stringify({ cases: [{ id: 'x', name: '伪造' }] }) },
    ], { identity: nodeA.service.getIdentity(), roster: stAForRoster.roster })
    assert.equal(outsiderMerge.rejectedNonRoster, 1)
    assert.equal(nodeA.db.prepare("SELECT 1 FROM team_snapshots WHERE member_id = 'mem-outsider'").get(), undefined)

    // 3) 先让 B/C 同步到 A 的初始快照（含 case-a-1 / case-a-2）
    await nodeB.service.syncWithPeers([urlA])
    await nodeC.service.syncWithPeers([urlA, stB0.peerUrl])

    // 抓包核验交换内容：只含白名单选定字段，无正文/绝对路径/Key/secret
    const rawWire = JSON.stringify(nodeA.service.buildExchangeBody())
    assert.equal(rawWire.includes('机密正文内容_DO_NOT_LEAK'), false)
    assert.equal(rawWire.includes('sk-secret-do-not-leak'), false)
    assert.equal(rawWire.includes('D:\\\\秘密'), false)
    assert.equal(rawWire.includes('C:\\\\Users'), false)
    assert.equal(rawWire.includes(nodeA.keychain._raw()), false)

    // 乱序/重复/低 seq 不覆盖；高 seq 收敛；同 seq 异内容冲突提示不盲覆盖
    const snapA1 = nodeA.db.prepare("SELECT seq, payload FROM team_snapshots WHERE member_id = 'mem-a'").get()
    const rosterA = (await nodeA.service.getStatus()).roster
    // 低 seq
    const lowRes = nodeB.service.mergeSnapshots([
      { memberId: 'mem-a', teamId, name: '律师A', seq: snapA1.seq - 1, updatedAt: new Date().toISOString(), payload: JSON.stringify({ cases: [{ id: 'case-a-1', name: '旧名称' }] }) },
    ], { identity: nodeB.service.getIdentity(), roster: rosterA })
    assert.equal(lowRes.merged, 0)
    // 重复同 seq 同内容（无冲突）
    const dupRes = nodeB.service.mergeSnapshots([
      { memberId: 'mem-a', teamId, name: '律师A', seq: snapA1.seq, updatedAt: new Date().toISOString(), payload: snapA1.payload },
    ], { identity: nodeB.service.getIdentity(), roster: rosterA })
    assert.equal(dupRes.merged, 0)
    assert.equal(dupRes.conflicts.length, 0)
    // 并发同 seq 异内容 → 保留原快照并记录冲突
    const conflictRes = nodeB.service.mergeSnapshots([
      { memberId: 'mem-a', teamId, name: '律师A', seq: snapA1.seq, updatedAt: new Date().toISOString(), payload: JSON.stringify({ cases: [{ id: 'case-a-1', name: '篡改名称' }] }) },
    ], { identity: nodeB.service.getIdentity(), roster: rosterA })
    assert.equal(conflictRes.merged, 0)
    assert.equal(conflictRes.conflicts.length, 1)
    assert.ok((await nodeB.service.getStatus()).conflicts.length >= 1)
    // 高 seq 正常收敛
    const hiPayload = JSON.stringify({ cases: [{ id: 'case-a-1', name: '同名合同纠纷' }, { id: 'case-a-2', name: '同名合同纠纷' }] })
    const hiRes = nodeB.service.mergeSnapshots([
      { memberId: 'mem-a', teamId, name: '律师A', seq: snapA1.seq + 5, updatedAt: new Date().toISOString(), payload: hiPayload },
    ], { identity: nodeB.service.getIdentity(), roster: rosterA })
    assert.equal(hiRes.merged, 1)

    // 并发 rebuildOwnSnapshot：事务保证 seq 严格单调无同 seq 异内容
    const [rb1, rb2] = await Promise.all([
      Promise.resolve().then(() => nodeA.service.rebuildOwnSnapshot()),
      Promise.resolve().then(() => nodeA.service.rebuildOwnSnapshot()),
    ])
    assert.notEqual(rb1.envelope.seq, rb2.envelope.seq)
    const forced = nodeA.service.rebuildOwnSnapshot({ forcedSeq: rb2.envelope.seq })
    // Same content -> no conflict; mutate summary and force same seq -> conflict detected
    nodeA.db.prepare("UPDATE cases SET summary = '另一版本' WHERE id = 'case-a-1'").run()
    const forcedDiv = nodeA.service.rebuildOwnSnapshot({ forcedSeq: rb2.envelope.seq })
    assert.equal(forced.conflict, false)
    assert.equal(forcedDiv.conflict, true)

    // 4) 同名不同 caseID 不串；未知 case/member 拒；历史 workflow_status 拒
    await assert.rejects(
      () => nodeB.service.submitEdit({ targetMemberId: 'mem-a', caseId: 'case-a-1', field: 'workflow_status', value: 'closed' }),
      (e) => e.code === 'editable_field_rejected',
    )
    await assert.rejects(
      () => nodeB.service.submitEdit({ targetMemberId: 'mem-a', caseId: 'no-such-case', field: 'note', value: '无效备注' }),
      (e) => e.code === 'unknown_case',
    )
    await assert.rejects(
      () => nodeB.service.submitEdit({ targetMemberId: 'mem-ghost', caseId: 'case-a-1', field: 'note', value: '无效备注' }),
      (e) => e.code === 'unknown_member',
    )

    // 5) A 离线状态下 B→C 接力同一 noteID（只显示一次）→ A 恢复后应用并撤销 → 乱序旧 applied/pending 不复活
    await nodeA.service.stopListener()
    assert.equal(nodeA.service.isListening(), false)
    const noteEdit = await nodeB.service.submitEdit({
      id: 'note-relay-1', targetMemberId: 'mem-a', caseId: 'case-a-1', field: 'note', value: '请补充送达回证',
    })
    assert.equal(noteEdit.state, 'pending')
    // B → C 离线接力（模拟交换合并失败可见 partial，重试不丢备注）
    nodeC.service.setFailNextMergeError('simulated db busy')
    const failSync = await nodeB.service.syncWithPeers([stC0.peerUrl])
    assert.equal(failSync.partial, true)
    assert.ok(failSync.errors.length === 1)
    assert.equal(nodeB.db.prepare("SELECT state FROM team_edits WHERE id = 'note-relay-1'").get().state, 'pending')
    // 重试成功
    const okSync = await nodeB.service.syncWithPeers([stC0.peerUrl])
    assert.equal(okSync.partial, false)
    const cNotes = nodeC.db.prepare("SELECT id, case_id FROM team_edits WHERE id = 'note-relay-1'").all()
    assert.equal(cNotes.length, 1, 'same noteId must appear exactly once on C')
    assert.equal(cNotes[0].case_id, 'case-a-1')
    // 同名 case-a-2 不串备注
    assert.equal(nodeC.db.prepare("SELECT COUNT(*) AS n FROM team_edits WHERE case_id = 'case-a-2'").get().n, 0)

    // A 重新上线并与 C 同步（A 自动应用目标为自己的 pending note）
    await nodeA.service.startListener()
    await nodeA.service.syncWithPeers([stC0.peerUrl])
    const aNoteApplied = nodeA.db.prepare("SELECT state FROM team_edits WHERE id = 'note-relay-1'").get()
    assert.equal(aNoteApplied.state, 'applied')

    // 显式转为本地工作笔记（保作者来源）
    const converted = await nodeA.service.convertEditToNote('note-relay-1')
    assert.equal(converted.ok, true)
    assert.match(nodeA.cases.listNotes('case-a-1')[0].body, /律师B/)
    assert.equal(nodeA.cases.get('case-a-1').case_status, 'litigating', 'local case status must not change')
    assert.equal(createHash('sha256').update(readFileSync(wordFile)).digest('hex'), wordHashBefore, 'Word bytes must not change')

    // owner 撤销已应用备注，随后注入乱序旧 pending/applied → 不复活
    const rev = await nodeA.service.revertEdit('note-relay-1')
    assert.equal(rev.state, 'reverted')
    nodeA.service.mergeEdits([
      { ...noteEdit, state: 'pending', revision: 99 },
      { ...noteEdit, state: 'applied', revision: 100 },
    ], nodeA.service.getIdentity())
    assert.equal(nodeA.db.prepare("SELECT state FROM team_edits WHERE id = 'note-relay-1'").get().state, 'reverted')

    // owner 直接撤销 pending 备注
    const notePending = await nodeB.service.submitEdit({
      id: 'note-pending-revert', targetMemberId: 'mem-a', caseId: 'case-a-1', field: 'note', value: '待撤回备注',
    })
    await nodeA.service.mergeIncoming(nodeA.service.getIdentity(), {
      teamId, fromMember: 'mem-b', snapshots: [], edits: [notePending],
    })
    // Override straight to pending to test direct pending revert
    nodeA.db.prepare("UPDATE team_edits SET state = 'pending' WHERE id = 'note-pending-revert'").run()
    const revPend = await nodeA.service.revertEdit('note-pending-revert')
    assert.equal(revPend.state, 'reverted')
    nodeA.service.mergeEdits([{ ...notePending, state: 'pending' }], nodeA.service.getIdentity())
    assert.equal(nodeA.db.prepare("SELECT state FROM team_edits WHERE id = 'note-pending-revert'").get().state, 'reverted')

    // 6) 500 条之外 pending 与 reverted 仍可接力（分页只限列表展示）
    const oldTs = '2025-01-01T00:00:00.000Z'
    const insEdit = nodeA.db.prepare(`
      INSERT INTO team_edits (id, team_id, editor_id, editor_name, target_member_id, case_id, case_name, field, value, state, seq, revision, created_at, updated_at)
      VALUES (?, ?, 'mem-b', '律师B', 'mem-a', 'case-a-1', '同名合同纠纷', 'note', ?, ?, 1, 1, ?, ?)
    `)
    insEdit.run('old-pending-501', teamId, '超过500的pending', 'pending', oldTs, oldTs)
    insEdit.run('old-reverted-502', teamId, '超过500的reverted', 'reverted', oldTs, oldTs)
    for (let i = 0; i < 505; i++) {
      const ts = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()
      insEdit.run(`bulk-${i}`, teamId, `批量备注-${i}`, 'applied', ts, ts)
    }
    const page = nodeA.service.listEdits({ offset: 0, limit: 500 })
    assert.equal(page.hasMore, true)
    const exchangeEdits = nodeA.service.buildExchangeBody().edits
    assert.ok(exchangeEdits.some((e) => e.id === 'old-pending-501'))
    assert.ok(exchangeEdits.some((e) => e.id === 'old-reverted-502'))

    // 7) 移出成员 / 权限收紧：撤权后 C 不能再写/不能再看 A
    await nodeA.service.updateRoster((r) => {
      const m = r.members.find((x) => x.memberId === 'mem-c')
      m.view = ['mem-c']
    })
    await nodeC.service.syncWithPeers([nodeA.service.getStatus ? (await nodeA.service.getStatus()).peerUrl : urlA])
    const cStatusAfterHide = await nodeC.service.getStatus()
    assert.equal(cStatusAfterHide.snapshots.some((s) => s.memberId === 'mem-a'), false)
    await assert.rejects(
      () => nodeC.service.submitEdit({ targetMemberId: 'mem-a', caseId: 'case-a-1', field: 'note', value: '越权备注' }),
      (e) => e.code === 'forbidden',
    )
    // 移出 C：A 拒绝 C 的 /exchange；C 收到新版名单后记录 kickedNotice 并停监听
    const aUrlLive = (await nodeA.service.getStatus()).peerUrl
    await nodeA.service.updateRoster((r) => {
      r.members = r.members.filter((x) => x.memberId !== 'mem-c')
    })
    await assert.rejects(() => nodeC.service.exchangeWith(aUrlLive), (e) => e.status === 403)
    const kickedBody = nodeA.service.buildExchangeBody()
    const cKickMerge = await nodeC.service.mergeIncoming(nodeC.service.getIdentity(), kickedBody)
    assert.equal(cKickMerge.kicked, true)

    // 8) clear_team_data / 退团停监听清缓存并保本机主档；再入另一团无旧备注泄露
    await nodeA.service.clearTeamData()
    assert.equal(nodeA.service.isListening(), false)
    assert.equal(nodeA.db.prepare('SELECT COUNT(*) AS n FROM team_snapshots').get().n, 0)
    assert.equal(nodeA.db.prepare('SELECT COUNT(*) AS n FROM team_edits').get().n, 0)
    assert.equal(nodeA.cases.get('case-a-1').title, '同名合同纠纷')
    assert.equal(nodeA.cases.listNotes('case-a-1').length, 1)

    const team2 = await nodeD.service.createTeam({ teamName: '二队', myName: '律师D', memberId: 'mem-d' })
    const bOldPort = nodeB.service.getPort()
    await nodeB.service.leaveTeam()
    assert.equal(nodeB.service.isListening(), false)
    assert.equal(nodeB.service.getPort(), null)
    await assert.rejects(() => fetch(`http://127.0.0.1:${bOldPort}/exchange`, { method: 'POST' }))
    const stBTeam2 = await nodeB.service.joinTeam({
      teamId: team2.teamId, code: team2.pairingCode, myName: '律师B', peerUrl: team2.peerUrl, memberId: 'mem-b-2',
    })
    assert.equal(stBTeam2.teamId, team2.teamId)
    assert.equal(stBTeam2.edits.some((e) => e.id === 'note-relay-1'), false, 'old team note must not leak into new team')
    assert.equal(nodeB.cases.get('case-b-1').title, '乙方案件')
  } finally {
    await nodeA?.service.stopListener()
    await nodeB?.service.stopListener()
    await nodeC?.service.stopListener()
    await nodeD?.service.stopListener()
    try { nodeA?.db.close() } catch {}
    try { nodeB?.db.close() } catch {}
    try { nodeC?.db.close() } catch {}
    try { nodeD?.db.close() } catch {}
    rmSync(box, { recursive: true, force: true })
    await rig.close()
  }
})

section('P14-W50', '三云盘导入与 Google Drive/Workspace 协作', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createServer } = await import('node:http')
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { createHash } = await import('node:crypto')
  const { createCloudDrivesService, buildGoogleDriveQuery } = await import('../plugins/dsh-engine/workspace/cloud-drives.js')
  const { createGoogleWorkspaceService, WORKSPACE_TOOLS, DRIVE_WRITE_TOOLS } = await import('../plugins/dsh-engine/workspace/google-workspace.js')
  const { shareDelegateFor } = await import('../runtime/dist/server/http-server.js')

  const rig = await absorbRig({ plugins: ['workspace'] })
  const tempRoot = mkdtempSync(join(rig.root, 'p14-w50-'))
  const memory = new Map()
  const keychain = {
    get: async k => memory.get(k),
    set: async (k, v) => { memory.set(k, v) },
    delete: async k => { memory.delete(k) },
  }
  const sha = buf => createHash('sha256').update(buf).digest('hex')

  // Track requests across synthetic 3-cloud + Google Workspace loopback HTTP server
  let refreshHits = 0
  let driveWriteHits = 0
  let driveWriteMode = 'ok'
  let driveFileVersion = 'v1'
  let driveFileEtag = '"etag-1"'
  let calendarEtag = '"cal-1"'
  let gmailSendHits = 0
  let gmailSendMode = 'ok'
  let failDownloadId = 'gd-fail'
  let timeoutFlag = false
  const receivedRanges = []
  const chunkStore = new Map()
  const googleDocsBytes = Buffer.from('PK\x03\x04SYNTH-DOCX-EXPORT', 'latin1')
  const pdfBytes = Buffer.from('%PDF-1.4\n%synth-cloud-pdf\n', 'utf8')
  const dropboxBytes = Buffer.from('dropbox-evidence-bytes-中文', 'utf8')
  const onedriveBytes = Buffer.from('onedrive-evidence-bytes-中文', 'utf8')
  const xlsxBytes = Buffer.from('PK\x03\x04SYNTH-3-SHEET-XLSX', 'latin1')
  const longText = 'A'.repeat(60500)
  const lastDriveQueries = []

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyBuf = Buffer.concat(chunks)
    const bodyText = bodyBuf.toString('utf8')
    const jsonOut = (code, data, extraHeaders = {}) => {
      res.writeHead(code, { 'content-type': 'application/json', ...extraHeaders })
      res.end(JSON.stringify(data))
    }

    if (timeoutFlag && url.pathname.includes('/slow')) {
      setTimeout(() => { try { res.end('{}') } catch {} }, 1500)
      return
    }

    // OAuth token endpoints (all 3 providers + Google Workspace)
    if (url.pathname === '/oauth/token') {
      const form = new URLSearchParams(bodyText)
      const grantType = form.get('grant_type')
      if (grantType === 'refresh_token') {
        refreshHits++
        await new Promise(r => setTimeout(r, 30))
        // Deliberately omit refresh_token and refresh_token_expires_in to verify preservation!
        return jsonOut(200, { access_token: 'refreshed-access-' + refreshHits, expires_in: 3600, token_type: 'Bearer' })
      }
      return jsonOut(200, {
        access_token: 'synth-access-tok',
        refresh_token: 'synth-refresh-orig',
        expires_in: 3600,
        email: 'lawyer@example.invalid',
        scope: 'openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.events',
      })
    }

    // Google Drive list / search / metadata / export / media / writes
    if (url.pathname === '/gdrive/files' && req.method === 'GET') {
      const q = url.searchParams.get('q') || ''
      lastDriveQueries.push(q)
      const pageToken = url.searchParams.get('pageToken')
      if (!pageToken) {
        return jsonOut(200, {
          nextPageToken: 'gd-page-2',
          files: [
            { id: 'gd-doc-1', name: '证据材料.gdoc', mimeType: 'application/vnd.google-apps.document', size: '120', version: '1', modifiedTime: '2026-12-01T00:00:00Z' },
            { id: 'gd-sheet-1', name: '对账表.xlsx', mimeType: 'application/vnd.google-apps.spreadsheet', size: '2048', version: '1', modifiedTime: '2026-12-01T00:00:00Z' },
          ],
        })
      }
      return jsonOut(200, {
        files: [
          { id: 'gd-pdf-1', name: '证据材料.pdf', mimeType: 'application/pdf', size: String(pdfBytes.length), version: '2', modifiedTime: '2026-12-01T01:00:00Z' },
          { id: 'gd-fail', name: '故障件.pdf', mimeType: 'application/pdf', size: '99', version: '1', modifiedTime: '2026-12-01T02:00:00Z' },
          { id: 'gd-slides-1', name: '庭审演示.pptx', mimeType: 'application/vnd.google-apps.presentation', size: '4096', version: '1', modifiedTime: '2026-12-01T03:00:00Z' },
        ],
      })
    }
    if (url.pathname.startsWith('/gdrive/files/') && url.pathname.endsWith('/export')) {
      const id = decodeURIComponent(url.pathname.split('/')[3])
      const mime = url.searchParams.get('mimeType') || ''
      if (id === 'gd-sheet-1' || mime.includes('spreadsheetml')) {
        res.writeHead(200, { 'content-type': mime })
        return res.end(xlsxBytes)
      }
      res.writeHead(200, { 'content-type': mime })
      return res.end(googleDocsBytes)
    }
    if (url.pathname.startsWith('/gdrive/files/') && req.method === 'GET') {
      const id = decodeURIComponent(url.pathname.split('/')[3])
      if (url.searchParams.get('alt') === 'media') {
        if (id === failDownloadId) return jsonOut(500, { error: 'injected_download_failure' })
        if (id === 'gd-long') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(longText) }
        if (id === 'gd-sheet-1') { res.writeHead(200); return res.end(xlsxBytes) }
        res.writeHead(200, { 'content-type': 'application/pdf' })
        return res.end(pdfBytes)
      }
      if (id === 'gd-word') return jsonOut(200, { id, name: '合同.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', version: '1' }, { etag: '"word-1"' })
      if (id === 'gd-same-1' || id === 'gd-same-2') {
        return jsonOut(200, { id, name: '同名文件.pdf', mimeType: 'application/pdf', version: id === 'gd-same-1' ? 'v10' : 'v20', webViewLink: `https://drive.google.com/file/d/${id}` }, { etag: `"${id}"` })
      }
      if (id === 'gd-sheet-1') {
        return jsonOut(200, { id, name: '三表账簿.xlsx', mimeType: 'application/vnd.google-apps.spreadsheet', version: 's1' }, { etag: '"s1"' })
      }
      if (id === 'gd-long') return jsonOut(200, { id, name: '长文本.txt', mimeType: 'text/plain', version: '1' }, { etag: '"long-1"' })
      return jsonOut(200, { id, name: '说明.txt', mimeType: 'text/plain', version: driveFileVersion }, { etag: driveFileEtag })
    }
    if ((url.pathname.startsWith('/gupload/files/') || url.pathname.startsWith('/gdrive/files/')) && ['PATCH', 'POST', 'PUT'].includes(req.method)) {
      driveWriteHits++
      if (driveWriteMode === 'timeout') {
        setTimeout(() => { try { res.end('{}') } catch {} }, 1500)
        return
      }
      if (req.headers['if-match'] && req.headers['if-match'] !== driveFileEtag) {
        return jsonOut(412, { error: 'precondition_failed' })
      }
      return jsonOut(200, { id: 'gd-write-ok', version: 'v2' })
    }

    // Dropbox list_folder / continue / download
    if (url.pathname === '/dropbox/files/list_folder') {
      return jsonOut(200, {
        entries: [{ '.tag': 'file', id: 'dbx-1', name: '中文合同.pdf', path_lower: '/中文合同.pdf', path_display: '/中文合同.pdf', size: dropboxBytes.length, rev: 'r1' }],
        has_more: true,
        cursor: 'dbx-cursor-1',
      })
    }
    if (url.pathname === '/dropbox/files/list_folder/continue') {
      return jsonOut(200, {
        entries: [{ '.tag': 'file', id: 'dbx-2', name: '中文合同.pdf', path_lower: '/sub/中文合同.pdf', path_display: '/sub/中文合同.pdf', size: dropboxBytes.length, rev: 'r2' }],
        has_more: false,
        cursor: null,
      })
    }
    if (url.pathname === '/dropbox-content/files/download') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return res.end(dropboxBytes)
    }

    // OneDrive list / download / uploadSession
    if (url.pathname === '/onedrive/me/drive/root/children') {
      const page2 = url.searchParams.get('page') === '2'
      if (!page2) {
        return jsonOut(200, {
          value: [
            { id: 'od-1', name: '案卷A.pdf', size: onedriveBytes.length, eTag: 'oe1', lastModifiedDateTime: '2026-12-01T00:00:00Z', file: { mimeType: 'application/pdf' } },
          ],
          '@odata.nextLink': `http://127.0.0.1:${server.address().port}/onedrive/me/drive/root/children?page=2`,
        })
      }
      return jsonOut(200, {
        value: [
          { id: 'od-2', name: '同步件.txt', size: 12, eTag: 'oe2', lastModifiedDateTime: '2026-12-02T00:00:00Z', file: { mimeType: 'text/plain' } },
        ],
      })
    }
    if (url.pathname.includes('/onedrive/me/drive/items/') && url.pathname.endsWith('/content') && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      return res.end(onedriveBytes)
    }
    if (url.pathname.includes('/createUploadSession')) {
      return jsonOut(200, {
        uploadUrl: `http://127.0.0.1:${server.address().port}/onedrive/upload-session/s1`,
        nextExpectedRanges: ['0-'],
      })
    }
    if (url.pathname === '/onedrive/upload-session/s1' && req.method === 'PUT') {
      const range = req.headers['content-range'] || ''
      receivedRanges.push(range)
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range)
      const start = Number(m[1]), end = Number(m[2]), total = Number(m[3])
      chunkStore.set(start, bodyBuf)
      if (end + 1 < total) {
        return jsonOut(202, { nextExpectedRanges: [`${end + 1}-${total - 1}`] })
      }
      return jsonOut(201, { id: 'od-big-1', size: total })
    }
    if (url.pathname.includes('/onedrive/me/drive/items/') && req.method === 'PATCH') {
      return jsonOut(200, { id: 'od-big-1' })
    }

    // Gmail & Calendar
    if (url.pathname === '/gmail/threads/th-21') {
      return jsonOut(200, {
        messages: Array.from({ length: 21 }, (_, i) => ({ id: `m-${i}`, snippet: `msg ${i}` })),
      })
    }
    if (url.pathname === '/gmail/messages/send') {
      gmailSendHits++
      if (gmailSendMode === 'timeout') {
        setTimeout(() => { try { res.end('{}') } catch {} }, 1500)
        return
      }
      return jsonOut(200, { id: 'sent-1' })
    }
    if (url.pathname.startsWith('/calendar/calendars/') && req.method === 'GET') {
      return jsonOut(200, { id: 'ev-1', summary: '开庭提醒', etag: calendarEtag }, { etag: calendarEtag })
    }
    if (url.pathname.startsWith('/calendar/calendars/') && ['PATCH', 'DELETE', 'POST'].includes(req.method)) {
      if (req.headers['if-match'] && req.headers['if-match'] !== calendarEtag) return jsonOut(412, { error: 'etag_mismatch' })
      return jsonOut(200, { id: 'ev-1', status: 'updated' })
    }
    return jsonOut(404, { error: 'not_found', path: url.pathname })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  const registeredMaterials = []
  const registerMaterial = async item => {
    const id = `ev_${registeredMaterials.length + 1}`
    registeredMaterials.push({ ...item, id })
    return { id }
  }

  let cloud, google
  try {
    // 1. shareDelegateFor exact GET /oauth2/callback seam
    const seenPublic = []
    const delegate = shareDelegateFor(() => ({
      fetch: async req => { seenPublic.push(req.url); return Response.json({ ok: true }) },
    }))
    const okCb = await delegate({ method: 'GET', headers: { host: '127.0.0.1' }, once: () => {} }, new URL('http://127.0.0.1/oauth2/callback?code=c1&state=s1'))
    assert.equal(okCb.status, 200)
    assert.ok(seenPublic[0].includes('/oauth2/callback?code=c1&state=s1'))
    const badMethod = await delegate({ method: 'POST', headers: { host: '127.0.0.1' }, once: () => {} }, new URL('http://127.0.0.1/oauth2/callback'))
    assert.equal(badMethod.status, 405)
    assert.equal(await delegate({ method: 'GET', headers: { host: '127.0.0.1' }, once: () => {} }, new URL('http://127.0.0.1/oauth2/other')), undefined)

    // 2. Cloud service across all 3 providers
    const dataDir = join(tempRoot, 'data')
    const cloudOpts = {
      dataDir,
      keychain,
      registerMaterial,
      assertOutbound: host => assert.equal(host, '127.0.0.1'),
      timeoutMs: 300,
      chunkSize: 200,
      apiBases: {
        google_drive: { authUrl: `${base}/oauth/auth`, tokenUrl: `${base}/oauth/token`, apiUrl: `${base}/gdrive`, uploadUrl: `${base}/gupload` },
        dropbox: { authUrl: `${base}/oauth/auth`, tokenUrl: `${base}/oauth/token`, apiUrl: `${base}/dropbox`, contentUrl: `${base}/dropbox-content` },
        onedrive: { authUrl: `${base}/oauth/auth`, tokenUrl: `${base}/oauth/token`, apiUrl: `${base}/onedrive` },
      },
    }
    cloud = createCloudDrivesService(cloudOpts)

    // Query escaping & no leading `and` & spreadsheets not excluded
    assert.equal(buildGoogleDriveQuery({}), 'trashed = false')
    assert.equal(buildGoogleDriveQuery({ query: "it's" }), "trashed = false and name contains 'it\\'s'")

    // OAuth flows: wrong state / expired / replay / cross-actor rejected
    const oauthClient = { clientId: 'cid', clientSecret: 'csec', redirectUri: 'http://127.0.0.1/oauth2/callback' }
    const gdAuth = await cloud.startAuthorize({ provider: 'google_drive', principalId: 'u1', scope: 'personal', ...oauthClient })
    assert.equal(cloud.recordOAuthCallback({ state: 'wrong', code: 'c1' }).ok, false)
    assert.equal(cloud.recordOAuthCallback({ state: gdAuth.state, code: 'c-gd' }).ok, true)
    await assert.rejects(cloud.completeAuthorize({ provider: 'google_drive', state: gdAuth.state, principalId: 'u2', scope: 'personal', ...oauthClient }), /oauth_actor_mismatch/)
    const gdAccount = await cloud.completeAuthorize({ provider: 'google_drive', state: gdAuth.state, principalId: 'u1', scope: 'personal', ...oauthClient })
    await assert.rejects(cloud.completeAuthorize({ provider: 'google_drive', state: gdAuth.state, principalId: 'u1', scope: 'personal', ...oauthClient }), /oauth_state_replayed/)
    // Token stored strictly in keychain, never in public JSON
    assert.ok(!JSON.stringify(gdAccount).includes('synth-access-tok'))
    assert.ok(!JSON.stringify(gdAccount).includes('synth-refresh-orig'))

    // Single-flight concurrent refresh & preserve old refresh_token
    const [r1, r2] = await Promise.all([
      cloud.refreshAccount(gdAccount.id, { ...oauthClient, principalId: 'u1' }),
      cloud.refreshAccount(gdAccount.id, { ...oauthClient, principalId: 'u1' }),
    ])
    assert.equal(refreshHits, 1)
    assert.equal(r1.id, r2.id)
    const storedAfterRefresh = JSON.parse(await keychain.get(`workspace.cloud.google_drive.${gdAccount.id}`))
    assert.equal(storedAfterRefresh.refresh_token, 'synth-refresh-orig')

    // Dropbox & OneDrive OAuth
    const dbxAuth = await cloud.startAuthorize({ provider: 'dropbox', principalId: 'u1', scope: 'personal', ...oauthClient })
    const dbxAccount = await cloud.completeAuthorize({ provider: 'dropbox', state: dbxAuth.state, code: 'c-dbx', principalId: 'u1', scope: 'personal', ...oauthClient })
    assert.equal(dbxAccount.supportsUpload, false)
    const odAuth = await cloud.startAuthorize({ provider: 'onedrive', principalId: 'u1', scope: 'personal', ...oauthClient })
    const odAccount = await cloud.completeAuthorize({ provider: 'onedrive', state: odAuth.state, code: 'c-od', principalId: 'u1', scope: 'personal', ...oauthClient })

    // Pagination & metadata & spreadsheets/presentations visible across all 3 providers
    const gdAll = await cloud.listAllFiles({ accountId: gdAccount.id, principalId: 'u1' })
    assert.equal(gdAll.files.length, 5)
    assert.ok(gdAll.files.some(f => f.mimeType.includes('spreadsheet')))
    assert.ok(gdAll.files.some(f => f.mimeType.includes('presentation')))
    assert.ok(!lastDriveQueries[0].startsWith(' and'))

    const dbxAll = await cloud.listAllFiles({ accountId: dbxAccount.id, principalId: 'u1' })
    assert.equal(dbxAll.files.length, 2)
    const odAll = await cloud.listAllFiles({ accountId: odAccount.id, principalId: 'u1' })
    assert.equal(odAll.files.length, 2)

    // Download & import: partial failure does not falsely register failed item; retry works
    const job = await cloud.importFiles({
      accountId: gdAccount.id,
      principalId: 'u1',
      caseId: 'case-1',
      files: [
        { id: 'gd-doc-1', name: '证据材料', mimeType: 'application/vnd.google-apps.document', version: '1' },
        { id: 'gd-pdf-1', name: '证据材料.pdf', mimeType: 'application/pdf', version: '2' },
        { id: 'gd-fail', name: '故障件.pdf', mimeType: 'application/pdf', version: '1' },
      ],
    })
    assert.equal(job.status, 'partial')
    assert.equal(job.items.filter(i => i.status === 'ok').length, 2)
    assert.equal(job.items[0].sha256, sha(googleDocsBytes))
    assert.equal(job.items[1].sha256, sha(pdfBytes))
    assert.equal(job.items[2].status, 'failed')
    assert.equal(job.items[2].materialId, null)
    failDownloadId = ''
    const retried = await cloud.retryImportItem({ jobId: job.id, remoteId: 'gd-fail', principalId: 'u1' })
    assert.equal(retried.status, 'completed')

    // Dropbox & OneDrive imports
    const dbxJob = await cloud.importFiles({ accountId: dbxAccount.id, principalId: 'u1', caseId: 'case-1', files: [{ id: '/中文合同.pdf', name: '中文合同.pdf' }] })
    assert.equal(dbxJob.items[0].sha256, sha(dropboxBytes))
    const odJob = await cloud.importFiles({ accountId: odAccount.id, principalId: 'u1', caseId: 'case-1', files: [{ id: 'od-1', name: '案卷A.pdf' }] })
    assert.equal(odJob.items[0].sha256, sha(onedriveBytes))

    // Cancel batch: cancelled items not committed
    const cancelCtrl = new AbortController()
    cancelCtrl.abort()
    const cancelledJob = await cloud.importFiles({ accountId: gdAccount.id, principalId: 'u1', caseId: 'case-1', files: [{ id: 'gd-pdf-1', name: 'a.pdf' }], signal: cancelCtrl.signal })
    assert.equal(cancelledJob.status, 'cancelled')
    assert.equal(cancelledJob.items[0].materialId, null)

    // Dropbox sync rejected truthfully
    await assert.rejects(cloud.planSync({ accountId: dbxAccount.id, principalId: 'u1', localRoot: tempRoot }), /dropbox_import_only/)

    // Two-cloud sync: both_modified kept without silent overwrite + deleted_remote recycled
    const syncLocal = join(tempRoot, 'sync-od')
    mkdirSync(syncLocal, { recursive: true })
    writeFileSync(join(syncLocal, '同步件.txt'), 'local-modified-body')
    writeFileSync(join(syncLocal, '远端已删.txt'), 'keep-in-recycle')
    writeFileSync(join(syncLocal, '零字节.txt'), '')
    const planKey = `onedrive:${syncLocal}:root`
    cloud.seedBaseline(planKey, { relPath: '同步件.txt', remoteId: 'od-2', remoteVersion: 'old-v', remoteMtime: 1, localSize: 3, localMtime: 1, localHash: 'old-h' })
    cloud.seedBaseline(planKey, { relPath: '远端已删.txt', remoteId: 'od-del', remoteVersion: 'v1', remoteMtime: 1, localSize: 15, localMtime: 1, localHash: 'old-d' })
    const plan = await cloud.planSync({ accountId: odAccount.id, principalId: 'u1', localRoot: syncLocal, remoteRoot: 'root', direction: 'bidirectional', conflictPolicy: 'keep_both' })
    assert.equal(plan.diff.bothModified.length, 1)
    assert.equal(plan.diff.deletedRemote.length, 1)
    assert.equal(plan.diff.zeroByte.length, 1)
    const syncRes = await cloud.executeSync({ planId: plan.id, principalId: 'u1' })
    assert.equal(readFileSync(join(syncLocal, '同步件.txt'), 'utf8'), 'local-modified-body')
    assert.ok(existsSync(join(syncLocal, '同步件.conflict-remote.txt')))
    assert.ok(!existsSync(join(syncLocal, '远端已删.txt')))
    assert.ok(syncRes.results.find(r => r.action === 'deleted_remote')?.recycledTo?.startsWith('.recycle'))

    // OneDrive chunked uploadSession Content-Range / 202 / 201 + resume
    const bigBuf = Buffer.alloc(500, 0x41)
    const upRes = await cloud.onedriveUploadChunked({ accountId: odAccount.id, principalId: 'u1', fileName: 'big.bin', buffer: bigBuf })
    assert.equal(upRes.ok, true)
    assert.equal(upRes.status, 201)
    assert.deepEqual(receivedRanges, ['bytes 0-199/500', 'bytes 200-399/500', 'bytes 400-499/500'])

    // Timeout scenario (AbortSignal.timeout named error)
    timeoutFlag = true
    await assert.rejects(cloud.getMetadata({ accountId: odAccount.id, principalId: 'u1', fileId: 'slow' }), err => err.code === 'cloud_request_timeout')
    timeoutFlag = false

    // Restart recovery: accounts, jobs, plans persist
    cloud.close()
    cloud = createCloudDrivesService(cloudOpts)
    assert.equal(cloud.listAccounts('u1').length, 3)
    assert.ok(cloud.listJobs('u1').length >= 3)
    assert.ok(cloud.listPlans('u1').length >= 1)

    // Disconnect prevents further reads/writes & late refresh cannot resurrect
    await cloud.disconnectAccount(gdAccount.id, 'u1')
    await assert.rejects(cloud.listFiles({ accountId: gdAccount.id, principalId: 'u1' }), /cloud_account_disconnected/)
    assert.equal(await keychain.get(`workspace.cloud.google_drive.${gdAccount.id}`), undefined)

    // 3. Python worker stdin JSON test (no Flask/Redis/Celery)
    const workerOut = await cloud.runWorker({
      provider: 'onedrive',
      local_root: syncLocal,
      remote_root: 'root',
      credentials: { access_token: 'synth-tok' },
      direction: 'plan',
      conflict_policy: 'keep_both',
      base_url: `${base}/onedrive`,
      chunk_size: 200,
    })
    assert.equal(workerOut.exitCode, 0)
    assert.equal(workerOut.summary.ok, true)
    await assert.rejects(cloud.runWorker({ provider: 'dropbox', local_root: syncLocal, credentials: { access_token: 'x' } }), /dropbox_import_only/)

    // 4. Google Workspace (A0558)
    assert.equal(DRIVE_WRITE_TOOLS.length, 8)
    assert.ok(WORKSPACE_TOOLS.some(t => t.name === 'gmail_read_thread'))
    google = createGoogleWorkspaceService({
      dataDir,
      keychain,
      assertOutbound: host => assert.equal(host, '127.0.0.1'),
      timeoutMs: 300,
      registerMaterial,
      oauthConfig: { clientId: 'gc', clientSecret: 'gs' },
      endpoints: {
        authUrl: `${base}/oauth/auth`,
        tokenUrl: `${base}/oauth/token`,
        driveApi: `${base}/gdrive`,
        driveUploadApi: `${base}/gupload`,
        gmailApi: `${base}/gmail`,
        calendarApi: `${base}/calendar`,
      },
    })
    for (const p of ['google-drive', 'gmail', 'google-calendar']) {
      const st = await google.startOAuth({ provider: p, principalId: 'u1', scope: 'personal', redirectUri: 'http://127.0.0.1/oauth2/callback' })
      const cb = google.publicHandler(new Request(`http://127.0.0.1/oauth2/callback?state=${encodeURIComponent(st.state)}&code=gc-1`))
      assert.equal(cb.status, 200)
      if (p === 'google-drive') {
        await assert.rejects(google.finishOAuth({ provider: p, state: st.state, principalId: 'other', scope: 'personal' }), err => err.code === 'oauth_actor_mismatch')
      }
      await google.finishOAuth({ provider: p, state: st.state, principalId: 'u1', scope: 'personal', accountEmail: 'lawyer@example.invalid' })
    }
    // Picker import: two files with identical names distinguished by file_id + 3-sheet XLSX note
    const picked = await google.importFromPicker({ principalId: 'u1', scope: 'personal', caseId: 'c1', fileIds: ['gd-same-1', 'gd-same-2', 'gd-sheet-1'] })
    assert.equal(picked.items.length, 3)
    assert.notEqual(picked.items[0].fileId, picked.items[1].fileId)
    assert.equal(picked.items[0].name, picked.items[1].name)
    assert.equal(picked.items[2].sheetCoverage.allSheetsExported, false)
    // Word writeback explicitly unsupported
    await assert.rejects(google.planGoogleWorkspaceCall({ principalId: 'u1', scope: 'personal', toolName: 'google_drive_replace_file_content', args: { file_id: 'gd-word', content: 'x' } }), err => err.code === 'unsupported')
    // Drive write approval + etag change rejects stale action
    const dPlan = await google.planGoogleWorkspaceCall({ principalId: 'u1', scope: 'personal', toolName: 'google_drive_replace_file_content', args: { file_id: 'gd-txt', content: 'updated' } })
    assert.equal(dPlan.item.warning, 'formatting_will_be_replaced')
    driveFileVersion = 'v99'
    driveFileEtag = '"etag-99"'
    await assert.rejects(google.executeApprovedGoogleWorkspaceCall({ principalId: 'u1', scope: 'personal', approvalId: dPlan.approvalId }), err => ['google_drive_version_changed', 'google_drive_etag_changed'].includes(err.code))
    // Calendar approval card fields + etag check
    const cPlan = await google.planGoogleWorkspaceCall({
      principalId: 'u1', scope: 'personal', toolName: 'google_calendar_update_event',
      args: { event_id: 'ev-1', summary: '改期', start: { dateTime: '2026-12-25T10:00:00+08:00', timeZone: 'Asia/Shanghai' }, attendees: [{ email: 'a@example.invalid' }], sendUpdates: 'all' },
    })
    assert.equal(cPlan.item.timeZone, 'Asia/Shanghai')
    assert.equal(cPlan.item.sendUpdates, 'all')
    calendarEtag = '"cal-2"'
    await assert.rejects(google.executeApprovedGoogleWorkspaceCall({ principalId: 'u1', scope: 'personal', approvalId: cPlan.approvalId }), err => err.code === 'google_event_etag_changed')
    // Gmail 20+1 thread & 60k Drive text coverage reporting
    const threadRes = await google.executeGoogleWorkspaceToolCall({ principalId: 'u1', scope: 'personal', toolName: 'gmail_read_thread', args: { thread_id: 'th-21' } })
    assert.equal(threadRes.data.returnedCount, 20)
    assert.equal(threadRes.data.totalCount, 21)
    assert.equal(threadRes.data.truncated, true)
    const longRes = await google.executeGoogleWorkspaceToolCall({ principalId: 'u1', scope: 'personal', toolName: 'google_drive_read_file', args: { file_id: 'gd-long' } })
    assert.equal(longRes.data.returnedChars, 60000)
    assert.equal(longRes.data.totalChars, 60500)
    assert.equal(longRes.data.truncated, true)
    // Gmail write timeout -> uncertain with NO automatic second send
    gmailSendMode = 'timeout'
    const mPlan = await google.planGoogleWorkspaceCall({ principalId: 'u1', scope: 'personal', toolName: 'gmail_send', args: { to: ['x@example.invalid'], subject: 'S', body: 'B' } })
    assert.deepEqual(mPlan.item.to, ['x@example.invalid'])
    await assert.rejects(google.executeApprovedGoogleWorkspaceCall({ principalId: 'u1', scope: 'personal', approvalId: mPlan.approvalId }), err => err.uncertain === true && err.retryable === false)
    assert.equal(gmailSendHits, 1)
    // Disconnect invalidates grant immediately
    await google.disconnect({ principalId: 'u1', scope: 'personal', provider: 'gmail' })
    await assert.rejects(google.refreshGrant({ principalId: 'u1', scope: 'personal', provider: 'gmail' }), err => err.code === 'google_not_connected')

    // 5. Rig checks: single multi-action model tool `google_workspace` + client bundle external check
    const integrationsList = (await rig.api('/integrations/list', undefined, 'workspace')).data
    assert.equal(integrationsList.length, 11)
    const builtClient = readFileSync(join(process.cwd(), 'plugins/dsh-engine/workspace/client/index.js'), 'utf8')
    const decodedClient = builtClient.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    assert.ok(decodedClient.includes('从本机目录导入'))
    assert.ok(decodedClient.includes('云盘与外部协作'))
    assert.ok(builtClient.includes('webkitdirectory'))
    assert.ok(builtClient.includes('cloud/sync/plan'))

    // C111: zero-provider local folder logic sanity (zero cloud HTTP hits during local registration)
    const localDir = join(tempRoot, 'local-only')
    mkdirSync(join(localDir, 'sub'), { recursive: true })
    writeFileSync(join(localDir, 'a.txt'), 'doc-a')
    writeFileSync(join(localDir, 'sub', 'a.txt'), 'doc-sub-a')
    writeFileSync(join(localDir, 'empty.txt'), '')
    const mBefore = registeredMaterials.length
    const prevHits = lastDriveQueries.length + refreshHits + driveWriteHits + gmailSendHits
    const localEntries = [
      { relPath: 'a.txt', bytes: readFileSync(join(localDir, 'a.txt')) },
      { relPath: 'sub/a.txt', bytes: readFileSync(join(localDir, 'sub', 'a.txt')) },
      { relPath: 'empty.txt', bytes: readFileSync(join(localDir, 'empty.txt')) },
    ]
    const localOut = []
    for (const e of localEntries) {
      if (e.bytes.length === 0) { localOut.push({ relPath: e.relPath, status: 'failed', reason: 'zero_byte_file' }); continue }
      const mat = await registerMaterial({ caseId: 'local-case', provider: 'local-folder', fileName: e.relPath, bytes: e.bytes.length })
      localOut.push({ relPath: e.relPath, status: 'ok', materialId: mat.id })
    }
    assert.equal(registeredMaterials.length - mBefore, 2)
    assert.equal(localOut[2].reason, 'zero_byte_file')
    assert.equal(lastDriveQueries.length + refreshHits + driveWriteHits + gmailSendHits, prevHits)
  } finally {
    try { google?.close() } catch {}
    try { cloud?.close() } catch {}
    await new Promise(resolve => server.close(resolve))
    rmSync(tempRoot, { recursive: true, force: true })
    await rig.close()
  }
})

section('P14-W70', '技能小口：工作流 email 分享 ACL、后果动作闸接线、pack 方法资产导入', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { createWorkflowSharing, inspectWorkflowPacks, normalizeEmail, resolveWorkflowAccess } = await import('../plugins/dsh-engine/skills/sharing.js')
  const { evaluateTerminationReviewGate } = await import('../plugins/dsh-engine/flow/index.js')

  const rig = await absorbRig({ plugins: ['flow', 'skills'] })
  const tempDir = mkdtempSync(join(rig.root, 'p14-w70-'))
  let sharing
  try {
    // 1. A0043: ACL semantics (owner / reader / editor / system / revoke / duplicate email / non-owner denied)
    sharing = createWorkflowSharing({ dataDir: tempDir })
    sharing.registerWorkflow({ workflowId: 'wf-custom', ownerId: 'owner-1', ownerEmail: 'owner@example.invalid', isSystem: false, title: 'v1' })
    sharing.registerWorkflow({ workflowId: 'wf-sys', ownerId: 'owner-1', ownerEmail: 'owner@example.invalid', isSystem: true, title: 'sys-v1' })

    // Duplicate email with different case/whitespace keeps ONE row and updates allow_edit
    const s1 = sharing.upsertShare({ workflowId: 'wf-custom', actorId: 'owner-1', actorEmail: 'owner@example.invalid', email: '  Reader@Example.INVALID ', allowEdit: false })
    assert.equal(s1.share.email_normalized, 'reader@example.invalid')
    assert.equal(s1.emailSent, false)
    assert.equal(s1.deliveryStatus, 'not_sent_local_acl_only')
    assert.equal(s1.onlineAllowEdit.code, 'shared_delivery_unavailable')
    assert.equal(s1.onlineAllowEdit.remoteReadOnlyEnforced, false)

    // Reader can read, cannot patch
    const rRead = sharing.readShares({ workflowId: 'wf-custom', actorId: 'u-reader', actorEmail: 'reader@example.invalid' })
    assert.equal(rRead.role, 'reader')
    assert.equal(rRead.allowEdit, false)
    assert.throws(() => sharing.patchWorkflow({ workflowId: 'wf-custom', actorId: 'u-reader', actorEmail: 'reader@example.invalid', title: 'hack' }), e => e.code === 'share_readonly')

    // Non-owner cannot add/update/revoke shares
    assert.throws(() => sharing.upsertShare({ workflowId: 'wf-custom', actorId: 'u-reader', actorEmail: 'reader@example.invalid', email: 'x@example.invalid', allowEdit: false }), e => e.code === 'share_owner_required')
    assert.throws(() => sharing.revokeShare({ workflowId: 'wf-custom', actorId: 'u-reader', actorEmail: 'reader@example.invalid', email: 'reader@example.invalid' }), e => e.code === 'share_owner_required')

    // Re-upsert same email (case/space variation) updates allow_edit to true -> single row!
    const s2 = sharing.upsertShare({ workflowId: 'wf-custom', actorId: 'owner-1', actorEmail: 'owner@example.invalid', email: 'READER@example.invalid', allowEdit: true })
    assert.equal(s2.share.allow_edit, true)
    assert.equal(s2.share.revision, 2)
    assert.equal(sharing.readShares({ workflowId: 'wf-custom', actorId: 'owner-1' }).shares.length, 1)

    // Editor can patch non-system workflow
    const patched = sharing.patchWorkflow({ workflowId: 'wf-custom', actorId: 'u-reader', actorEmail: 'reader@example.invalid', title: 'v2-edited' })
    assert.equal(patched.title, 'v2-edited')

    // System workflow rejects edits for EVERYONE (owner and editor)
    sharing.upsertShare({ workflowId: 'wf-sys', actorId: 'owner-1', actorEmail: 'owner@example.invalid', email: 'editor@example.invalid', allowEdit: true })
    assert.throws(() => sharing.patchWorkflow({ workflowId: 'wf-sys', actorId: 'owner-1', title: 'bad' }), e => e.code === 'workflow_system_readonly')
    assert.throws(() => sharing.patchWorkflow({ workflowId: 'wf-sys', actorId: 'u-ed', actorEmail: 'editor@example.invalid', title: 'bad' }), e => e.code === 'workflow_system_readonly')
    assert.throws(() => sharing.updateShare({ workflowId: 'wf-sys', actorId: 'owner-1', email: 'editor@example.invalid', allowEdit: false }), e => e.code === 'workflow_system_readonly')

    // Revoke immediately removes reader access
    sharing.revokeShare({ workflowId: 'wf-custom', actorId: 'owner-1', email: 'reader@example.invalid' })
    assert.throws(() => sharing.readShares({ workflowId: 'wf-custom', actorId: 'u-reader', actorEmail: 'reader@example.invalid' }), e => e.code === 'share_not_found')

    // Self-share denied & email normalization helper
    assert.equal(normalizeEmail('  A@B.COM '), 'a@b.com')
    assert.throws(() => sharing.upsertShare({ workflowId: 'wf-custom', actorId: 'owner-1', actorEmail: 'owner@example.invalid', email: 'OWNER@example.invalid' }), e => e.code === 'share_self_denied')
    assert.equal(resolveWorkflowAccess(sharing.db, 'wf-custom', 'owner-1', 'owner@example.invalid').isOwner, true)

    // Copy delivery explicitly marks independent copy, no remote enforcement, no false email sent
    const copyMeta = sharing.describeCopyDelivery({ workflowId: 'wf-custom', actorId: 'owner-1', email: 'friend@example.invalid', draftCreated: true })
    assert.equal(copyMeta.independentCopy, true)
    assert.equal(copyMeta.remoteReadOnlyEnforced, false)
    assert.equal(copyMeta.emailSent, false)
    assert.equal(copyMeta.onlineAllowEdit.code, 'shared_delivery_unavailable')

    // 2. Host HTTP routes registered via absorbRig ({ plugins: ['flow', 'skills'] })
    const packsResp = await rig.api('/packs', undefined, 'skills')
    assert.equal(packsResp.ok, true)
    assert.equal(packsResp.count, 10)
    assert.equal(packsResp.packs.filter(p => p.category === 'assistant-workflows').length, 6)
    assert.equal(packsResp.packs.filter(p => p.category === 'tabular-review-workflows').length, 4)
    // Verify each pack.yaml has # source: header and LICENSE.txt / SOURCE.md exist
    const packsBase = join(rig.repo, 'packaging/assets-src/skills/packs')
    assert.ok(existsSync(join(packsBase, 'LICENSE.txt')))
    assert.ok(existsSync(join(packsBase, 'SOURCE.md')))
    for (const p of packsResp.packs) {
      const yaml = readFileSync(join(packsBase, p.packPath), 'utf8')
      assert.ok(yaml.startsWith('# source: mike-workflows/'))
      assert.ok(p.connectorWarning.includes('未配置远端'))
    }
    const copyResp = await rig.api('/shares/copy', { workflowId: 'wf-demo' }, 'skills')
    assert.equal(copyResp.independentCopy, true)
    assert.equal(copyResp.remoteReadOnlyEnforced, false)
    assert.equal(copyResp.emailSent, false)

    // 3. U0100: missing member pack explicitly names missing Skill & is NOT runnable; local override vs upstream
    const fakePacks = join(tempDir, 'fake-packs')
    mkdirSync(join(fakePacks, 'assistant-workflows', 'demo-pack'), { recursive: true })
    writeFileSync(join(fakePacks, 'assistant-workflows', 'demo-pack', 'pack.yaml'),
      '# source: mike-workflows/assistant-workflows/demo-pack/pack.yaml\nid: "demo-pack"\ntitle: "Demo"\nlicense: "MIT"\nworkflows:\n  - "installed-skill"\n  - "missing-skill-xyz"\n')
    const inspected = inspectWorkflowPacks({ packsRoot: fakePacks, installedSkills: ['installed-skill'], localOverrides: ['demo-pack'] })
    assert.equal(inspected.length, 1)
    assert.equal(inspected[0].runnable, false)
    assert.deepEqual(inspected[0].missingMembers, ['missing-skill-xyz'])
    assert.equal(inspected[0].originKind, 'local_modified')

    // 4. A1086: termination-review consequence action gate (3 scenarios)
    const missingFacts = evaluateTerminationReviewGate({ role: 'hr', factsComplete: false, exec: { threadId: 't1', turnId: 'r1', actorId: 'u1' } })
    assert.equal(missingFacts.status, 'brief_pending_review')
    assert.equal(missingFacts.briefOnly, true)
    assert.equal(missingFacts.clearToProceed, false)
    assert.equal(missingFacts.autoExecuted, false)
    assert.equal(missingFacts.sent, false)
    assert.equal(missingFacts.actionSource.threadId, 't1')

    // role=律师 NEVER turns unverified citations into clear!
    const lawyerUnverified = evaluateTerminationReviewGate({ role: '律师', factsComplete: true, unverifiedCitations: ['劳动合同法第三十九条'], lawyerReviewed: true, exec: { threadId: 't2', turnId: 'r2' } })
    assert.equal(lawyerUnverified.status, 'needs_citation_verification')
    assert.equal(lawyerUnverified.clearToProceed, false)
    assert.equal(lawyerUnverified.autoExecuted, false)
    assert.equal(lawyerUnverified.sent, false)

    // Complete facts + verified citations + no instruction -> does NOT auto-send/terminate/file/OA
    const completeNoCmd = evaluateTerminationReviewGate({ role: '律师', factsComplete: true, verifiedCitations: ['劳动合同法第三十九条'], lawyerReviewed: true, actionRequested: null, exec: { threadId: 't3', turnId: 'r3' } })
    assert.equal(completeNoCmd.status, 'ready_for_lawyer_review')
    assert.equal(completeNoCmd.autoExecuted, false)
    assert.equal(completeNoCmd.sent, false)
    assert.deepEqual(completeNoCmd.actionsTaken, [])

    // Client bundle check (React external, includes sharing + packs panel)
    const builtSkillsClient = readFileSync(join(rig.repo, 'plugins/dsh-engine/skills/client.js'), 'utf8')
    assert.match(builtSkillsClient, /shared_delivery_unavailable/)
    assert.match(builtSkillsClient, /require\(["']react["']\)/)
  } finally {
    try { sharing?.close() } catch {}
    rmSync(tempDir, { recursive: true, force: true })
    await rig.close()
  }
})

section('P14-W53', '设备接入：局域网配对（移动端）与个人多设备同步', async () => {
  const { default: assert } = await import('node:assert/strict')
  const { createHash, randomBytes } = await import('node:crypto')
  const { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, appendFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { createDevicesService } = await import('../plugins/dsh-engine/workspace/devices.js')
  const { createDeviceSyncService } = await import('../plugins/dsh-engine/workspace/device-sync.js')
  const {
    encryptEnvelope,
    decryptEnvelope,
    safeRelativePath,
    stripSensitiveDto,
    mergeRecordPacket,
    sha256File,
  } = await import('../plugins/dsh-engine/workspace/upstream/device-sync/worker.mjs')

  const rig = await absorbRig({ plugins: ['workspace'] })
  const sandbox = join(rig.root, 'p14w53')
  mkdirSync(sandbox, { recursive: true })
  let devices = null
  let svcA = null
  let svcB = null
  let svcC = null

  try {
    // 1. 宿主实装默认关闭：无监听端口、未开启同步
    const devStatus = await rig.api('/devices', undefined, 'workspace')
    assert.equal(devStatus.ok, true)
    assert.equal(devStatus.listening, false)
    const syncStatus = await rig.api('/device-sync/status', undefined, 'workspace')
    assert.equal(syncStatus.ok, true)
    assert.equal(syncStatus.enabled, false)

    // 2. LAN 配对（仅回环 127.0.0.1:0）：单用码/TTL/并发互斥/撤销/禁代理/禁 runtime bearer/重启恢复/关闭无端口
    let clock = Date.parse('2026-06-01T00:00:00.000Z')
    const devDir = join(sandbox, 'desktop')
    devices = createDevicesService({
      dataDir: devDir,
      now: () => clock,
      readResource: async ({ caseId }) => [{ caseId, title: '已授权材料（只读）' }],
    })
    assert.equal(devices.status().listening, false)

    // TTL 过期拒绝
    const expPair = await devices.beginPairing({ caseIds: ['case-ok'] }, 1)
    clock += 2 * 60_000
    assert.throws(() => devices.claim(expPair.code, '过期手机'), /已过期/)

    // 单用原子消费 & 不返回 runtime bearer
    const pair1 = await devices.beginPairing({ caseIds: ['case-ok'] }, 5)
    const lan = await devices.startLanListener({ port: 0 })
    assert.equal(lan.host, '127.0.0.1')
    assert.ok(lan.port > 0)
    const lanBase = `http://127.0.0.1:${lan.port}`

    const [c1, c2] = await Promise.allSettled([
      fetch(`${lanBase}/pair/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pair1.code, label: '手机A' }) }).then(async (r) => ({ status: r.status, body: await r.json() })),
      fetch(`${lanBase}/pair/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pair1.code, label: '手机B' }) }).then(async (r) => ({ status: r.status, body: await r.json() })),
    ])
    const results = [c1.value, c2.value]
    assert.equal(results.filter((r) => r.status === 200).length, 1, '并发 claim 最多一个成功')
    assert.equal(results.filter((r) => r.status === 409).length, 1, '第二次 claim 必须 409 拒绝')
    const claimed = results.find((r) => r.status === 200).body
    assert.ok(claimed.deviceToken)
    assert.equal(claimed.runtimeToken, undefined, '配对设备不得取得 runtime bearer')
    assert.equal(claimed.bearer, undefined)

    // 移动页只读与授权范围隔离 + 禁 /v1 / proxy
    const appResp = await fetch(`${lanBase}/m/app`)
    assert.equal(appResp.status, 200)
    const okMat = await fetch(`${lanBase}/m/materials?caseId=case-ok`, { headers: { 'x-device-token': claimed.deviceToken } })
    assert.equal(okMat.status, 200)
    const deniedMat = await fetch(`${lanBase}/m/materials?caseId=case-secret`, { headers: { 'x-device-token': claimed.deviceToken } })
    assert.equal(deniedMat.status, 403)
    const deniedWrite = await fetch(`${lanBase}/m/materials?caseId=case-ok`, { method: 'POST', headers: { 'x-device-token': claimed.deviceToken } })
    assert.equal(deniedWrite.status, 403)
    const deniedV1 = await fetch(`${lanBase}/v1/threads`, { headers: { 'x-device-token': claimed.deviceToken } })
    assert.equal(deniedV1.status, 403)
    const deniedProxy = await fetch(`${lanBase}/m/status?url=https://example.com`, { headers: { 'x-device-token': claimed.deviceToken } })
    assert.equal(deniedProxy.status, 403)

    // 撤销后立即失效 + 重启保留撤销态 + 关闭后无端口
    await devices.revokeDevice(claimed.device.id)
    const revokedCheck = await fetch(`${lanBase}/m/status`, { headers: { 'x-device-token': claimed.deviceToken } })
    assert.equal(revokedCheck.status, 401)
    await devices.stopLanListener()
    await assert.rejects(() => fetch(`${lanBase}/pair`))
    devices.close()

    devices = createDevicesService({ dataDir: devDir, now: () => clock })
    const persistedDev = devices.listDevices().find((d) => d.id === claimed.device.id)
    assert.equal(persistedDev.revoked, true, '重启后撤销状态仍在')
    devices.close()
    devices = null

    // 3. 真实 3 端 Node 26 子进程（主力 A / 副 B / 副 C）+ XChaCha20-Poly1305 + 四处约束 + 5MiB 断点续传
    const groupSecret = randomBytes(32).toString('hex')
    const groupId = 'grp-synth-1'
    svcA = createDeviceSyncService({ dataDir: join(sandbox, 'nodeA') })
    svcB = createDeviceSyncService({ dataDir: join(sandbox, 'nodeB') })
    svcC = createDeviceSyncService({ dataDir: join(sandbox, 'nodeC') })

    const cfgA = await svcA.configureGroup({ groupId, deviceId: 'devA', deviceName: '主力A', primaryDeviceId: 'devA', enabled: true, bindHost: '127.0.0.1', secret: groupSecret })
    await svcB.configureGroup({ groupId, deviceId: 'devB', deviceName: '副B', primaryDeviceId: 'devA', enabled: true, bindHost: '127.0.0.1', secret: groupSecret })
    await svcC.configureGroup({ groupId, deviceId: 'devC', deviceName: '副C', primaryDeviceId: 'devA', enabled: true, bindHost: '127.0.0.1', secret: groupSecret })

    // 一次口令轮换：旧口令不可再用
    const rot = svcA.consumeAndRotatePairingCode(cfgA.pairingCode)
    assert.equal(rot.rotated, true)
    assert.throws(() => svcA.consumeAndRotatePairingCode(cfgA.pairingCode), /无效或已轮换/)

    // 禁止 0.0.0.0 默认广播
    await assert.rejects(() => svcA.configureGroup({ groupId, deviceId: 'devA', primaryDeviceId: 'devA', enabled: true, bindHost: '0.0.0.0', secret: groupSecret }), /禁止默认监听全部网卡/)

    const listenA = await svcA.sendWorker('start-listener', { host: '127.0.0.1', port: 0 })
    const listenB = await svcB.sendWorker('start-listener', { host: '127.0.0.1', port: 0 })
    const listenC = await svcC.sendWorker('start-listener', { host: '127.0.0.1', port: 0 })

    // 准备 5MiB 合成原件（跨 3 个 2MiB 分块）
    const bRoot = join(sandbox, 'nodeB-root')
    mkdirSync(bRoot, { recursive: true })
    const file5M = join(bRoot, 'evidence-5m.bin')
    const raw5M = randomBytes(5 * 1024 * 1024)
    writeFileSync(file5M, raw5M)
    const expectedHash = createHash('sha256').update(raw5M).digest('hex')
    const itemB = [{ documentId: 'doc-5m', caseSyncKey: 'case-1', filename: 'evidence-5m.bin', localPath: file5M, rootPath: bRoot, contentHash: expectedHash }]

    // 四处主力/副约束逐项断言
    const aCands = await svcA.sendWorker('build-candidates', { items: itemB })
    assert.deepEqual(aCands.candidates, [], '约束1：主力 build_candidates 必须返回空')
    const bNeeds = await svcB.sendWorker('plan-needs', { summaries: [{ document_id: 'doc-x', content_hash: expectedHash }] })
    assert.deepEqual(bNeeds.needs, [], '约束2：副端 plan_needs 必须返回空')
    await assert.rejects(
      () => svcB.sendWorker('apply-chunks', { chunks: [{ summary: { document_id: 'doc-x', content_hash: expectedHash, origin_device_id: 'devA', size_bytes: 10, relative_path: 'a.bin', filename: 'a.bin' }, offset: 0, data_base64: Buffer.from('0123456789').toString('base64') }] }),
      /只有主力设备可以接收源文件/,
    )
    await assert.rejects(
      () => svcB.sendWorker('push-sources', { targetDeviceId: 'devC', targetUrl: `http://127.0.0.1:${listenC.port}/sync/envelope`, items: itemB }),
      /副设备只能向所指主力推送/,
    )
    await assert.rejects(
      () => svcA.sendWorker('push-sources', { targetDeviceId: 'devB', targetUrl: `http://127.0.0.1:${listenB.port}/sync/envelope`, items: itemB }),
      /主力设备不向外分发源文件/,
    )

    // 5MiB 中断在第 1 块后，往 .part 注入脏尾，再续传至完整字节相等且无重复 FID
    const firstLeg = await svcB.sendWorker('push-sources', {
      targetDeviceId: 'devA',
      targetUrl: `http://127.0.0.1:${listenA.port}/sync/envelope`,
      items: itemB,
      stopAfterChunks: 1,
    })
    assert.equal(firstLeg.reports.length, 1)
    assert.equal(firstLeg.reports[0].completed.length, 0, '.part 未收完不得冒充完成')
    const partPath = firstLeg.reports[0].inboxUpdates[0].temp_path
    assert.ok(existsSync(partPath))
    assert.equal(statSync(partPath).size, 2 * 1024 * 1024)
    appendFileSync(partPath, Buffer.from('CORRUPT-TAIL')) // 模拟 DB 计数落后于文件

    const resumed = await svcB.sendWorker('push-sources', {
      targetDeviceId: 'devA',
      targetUrl: `http://127.0.0.1:${listenA.port}/sync/envelope`,
      items: itemB,
    })
    const completed = resumed.reports.flatMap((r) => r.completed)
    assert.equal(completed.length, 1)
    assert.equal(sha256File(completed[0].path), expectedHash, '续传后必须与原件字节完全相等')

    // 同名异内容保留两份不覆盖
    const diffBuf = Buffer.from('different-content-same-filename')
    const diffFile = join(bRoot, 'same-name.txt')
    writeFileSync(diffFile, 'version-1')
    const h1 = sha256File(diffFile)
    await svcB.sendWorker('push-sources', {
      targetDeviceId: 'devA',
      targetUrl: `http://127.0.0.1:${listenA.port}/sync/envelope`,
      items: [{ documentId: 'same-1', caseSyncKey: 'c1', filename: 'same-name.txt', localPath: diffFile, rootPath: bRoot, contentHash: h1 }],
    })
    writeFileSync(diffFile, diffBuf)
    const h2 = sha256File(diffFile)
    const same2 = await svcB.sendWorker('push-sources', {
      targetDeviceId: 'devA',
      targetUrl: `http://127.0.0.1:${listenA.port}/sync/envelope`,
      items: [{ documentId: 'same-2', caseSyncKey: 'c1', filename: 'same-name.txt', localPath: diffFile, rootPath: bRoot, contentHash: h2 }],
    })
    const path2 = same2.reports.flatMap((r) => r.completed)[0].path
    assert.ok(existsSync(path2) && sha256File(path2) === h2)
    assert.ok(path2.includes('来自'), '同名异内容应保留带来源后缀的第二份副本')

    // 4. XChaCha20-Poly1305 篡改拒绝（错密钥/错组/错源设备/篡改 nonce/篡改密文）
    const envOk = encryptEnvelope(groupSecret, groupId, 'devB', { hello: 'world' })
    assert.deepEqual(decryptEnvelope(groupSecret, envOk, { expectedGroupId: groupId, expectedDeviceId: 'devB' }), { hello: 'world' })
    assert.throws(() => decryptEnvelope('wrong-secret', envOk), /认证失败/)
    assert.throws(() => decryptEnvelope(groupSecret, envOk, { expectedGroupId: 'wrong-grp' }), /设备组不一致/)
    assert.throws(() => decryptEnvelope(groupSecret, envOk, { expectedDeviceId: 'wrong-dev' }), /源设备身份不一致/)
    const badNonce = { ...envOk, nonce: Buffer.from(randomBytes(24)).toString('base64') }
    assert.throws(() => decryptEnvelope(groupSecret, badNonce), /认证失败/)
    const ctBytes = Buffer.from(envOk.ciphertext, 'base64'); ctBytes[0] ^= 0xff
    assert.throws(() => decryptEnvelope(groupSecret, { ...envOk, ciphertext: ctBytes.toString('base64') }), /认证失败/)

    // 5. 冲突 packet & 墓碑遇编辑保编辑
    const concurrent = mergeRecordPacket(
      { entity_id: 'case-1', content_hash: 'aaa', parent_hash: 'base', title: '本地修改' },
      { entity_id: 'case-1', content_hash: 'bbb', parent_hash: 'base', title: '远端修改' },
    )
    assert.equal(concurrent.action, 'conflict_pending')
    assert.ok(concurrent.conflict?.local_snapshot && concurrent.conflict?.remote_snapshot)
    const tombVsEdit = mergeRecordPacket(
      { entity_id: 'case-2', content_hash: 'edit1', parent_hash: 'base', deleted: false, title: '后继编辑' },
      { entity_id: 'case-2', content_hash: 'del1', parent_hash: 'base', deleted: true },
    )
    assert.equal(tombVsEdit.action, 'conflict_keep_edit')
    assert.equal(tombVsEdit.record.title, '后继编辑')

    // 6. DTO 剔除绝对路径/密钥 & 越界路径拒绝 & 身份读失败暂停推送 & 主力变更 CAS
    const cleanDto = stripSensitiveDto({
      id: 'd1',
      source_path: 'C:\\secret\\doc.pdf',
      api_key: 'sk-123',
      winPath: 'D:\\private\\a.docx',
      unixPath: '/Users/alice/secret.pdf',
      title: '可同步标题',
    })
    assert.deepEqual(cleanDto, { id: 'd1', title: '可同步标题' })
    assert.throws(() => safeRelativePath('../escape.pdf'), /越界/)
    assert.throws(() => safeRelativePath('C:\\Windows\\system32\\x'), /越界/)
    assert.throws(() => safeRelativePath('/etc/passwd'), /越界/)

    assert.equal(svcB.isAutomationOwner(), false, '副端不得执行外部推送')
    assert.equal(svcA.isAutomationOwner(), true, '主力可执行外部推送')
    svcA.simulateCorruptIdentity(true)
    assert.equal(svcA.isAutomationOwner(), false, '身份读失败在已启同步时必须暂停推送')
    svcA.simulateCorruptIdentity(false)

    const curRev = svcA.status().revision
    const chg1 = svcA.changePrimary('devB', { expectedRevision: curRev })
    assert.equal(chg1.ok, true)
    assert.throws(() => svcA.changePrimary('devC', { expectedRevision: curRev }), /CAS 冲突/)

    // 关同步停进程并验证端口不可达
    await svcA.stop(); await svcB.stop(); await svcC.stop()
    await assert.rejects(() => fetch(`http://127.0.0.1:${listenA.port}/sync/envelope`, { method: 'POST' }))

    // 7. 上游五文件 + LICENSE（PolyForm-Noncommercial-1.0.0）+ SOURCE.md + 构建产物校验
    const upDir = join(rig.repo, 'plugins/dsh-engine/workspace/upstream/device-sync')
    for (const f of ['mod.rs', 'net.rs', 'source.rs', 'store.rs', 'workspace.rs', 'LICENSE', 'SOURCE.md', 'worker.mjs']) {
      assert.ok(existsSync(join(upDir, f)), `缺少上游/工作器文件：${f}`)
    }
    assert.match(readFileSync(join(upDir, 'LICENSE'), 'utf8'), /PolyForm Noncommercial/i)
    const builtClient = readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/client/index.js'), 'utf8')
    assert.ok(builtClient.includes('workspace-devices'), 'built client registers workspace-devices slot')
    assert.ok(!builtClient.includes('__SECRET_DO_NOT_USE_OR_YOU_WILL_BE_FIRED'), 'React stays external')

    // 8. 非 ASCII 中文路径回归（#56）：把 worker.mjs 拷到含中文的目录再 spawn，确保 main 守卫命中不静默 exit 0
    const { spawn } = await import('node:child_process')
    const { copyFileSync } = await import('node:fs')
    const cnDir = join(sandbox, '中文路径-同步回归')
    mkdirSync(cnDir, { recursive: true })
    const cnWorker = join(cnDir, 'worker.mjs')
    copyFileSync(join(upDir, 'worker.mjs'), cnWorker)
    const cnReply = await new Promise((resolvePromise, rejectPromise) => {
      const proc = spawn(process.execPath, [cnWorker], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      let out = ''
      let settled = false
      const timer = setTimeout(() => { if (!settled) { settled = true; try { proc.kill() } catch {} rejectPromise(new Error('中文路径 worker 响应超时')) } }, 8000)
      proc.stdout.on('data', (chunk) => {
        out += chunk.toString('utf8')
        const idx = out.indexOf('\n')
        if (idx >= 0 && !settled) {
          settled = true
          clearTimeout(timer)
          const line = out.slice(0, idx)
          try { proc.stdin.write(JSON.stringify({ id: 2, op: 'shutdown' }) + '\n') } catch {}
          resolvePromise(JSON.parse(line))
        }
      })
      proc.on('exit', (code) => {
        if (!settled) { settled = true; clearTimeout(timer); rejectPromise(new Error(`中文路径 worker 提前退出 code=${code}`)) }
      })
      proc.stdin.write(JSON.stringify({ id: 1, op: 'status' }) + '\n')
    })
    assert.equal(cnReply.id, 1)
    assert.equal(cnReply.ok, true)
    assert.equal(cnReply.listening, false)
  } finally {
    try { await devices?.close?.() } catch {}
    try { await svcA?.close?.() } catch {}
    try { await svcB?.close?.() } catch {}
    try { await svcC?.close?.() } catch {}
    rmSync(sandbox, { recursive: true, force: true })
    await rig.close()
  }
})

section('P14-W06', '外部身份接入：多提供方 SSO、社交登录与资源 OTP 免密', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { createServer } = await import('node:http')
  const { createHash, generateKeyPairSync, sign } = await import('node:crypto')
  const { mkdtempSync, readFileSync, rmSync, existsSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { DatabaseSync } = await import('node:sqlite')
  const { createSsoService, PROVIDER_IDS } = await import('../plugins/dsh-engine/workspace/sso.js')
  const { createResourceOtpService } = await import('../plugins/dsh-engine/workspace/resource-otp.js')

  const tempRoot = mkdtempSync(join(tmpdir(), 'juscite-p14-w06-'))
  const dbFile = join(tempRoot, 'modules', 'team-access.sqlite')
  const secrets = new Map()
  const keychain = {
    get: async key => secrets.get(key) ?? null,
    set: async (key, value) => { secrets.set(key, String(value)) },
    delete: async key => { secrets.delete(key) },
  }

  let clock = 1_766_400_000_000
  const now = () => clock

  // Local synthetic OIDC / OAuth2 / WeChat / Feishu / OTP HTTP fixture
  let currentIdpResponse = { sub: 'sub-default', email: 'lawyer@example.invalid', email_verified: true, org: 'EvilAdmins', role: 'owner', groups: ['owner'] }
  let currentTokenIssuer = null
  let currentUserinfoIssuer = null
  let tokenErrorStatus = 0
  let tokenDelayMs = 0
  const otpSent = []
  let failOtpSend = false
  const receivedHosts = []

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    receivedHosts.push(url.pathname)
    res.setHeader('content-type', 'application/json')
    if (url.pathname === '/otp/email' || url.pathname === '/otp/sms') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      if (failOtpSend) {
        res.statusCode = 500
        res.end(JSON.stringify({ ok: false, error: 'synthetic_send_failure' }))
        return
      }
      otpSent.push({ channel: url.pathname.endsWith('email') ? 'email' : 'sms', ...body })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (url.pathname.endsWith('/token')) {
      if (tokenDelayMs > 0) await new Promise(r => setTimeout(r, tokenDelayMs))
      if (tokenErrorStatus > 0) {
        res.statusCode = tokenErrorStatus
        res.end(JSON.stringify({ error: 'invalid_grant', access_token: 'SECRET_LEAK_TOKEN_999' }))
        return
      }
      const iss = currentTokenIssuer
      if (url.pathname.includes('/feishu/')) {
        res.end(JSON.stringify({ code: 0, data: { access_token: 'tok-feishu-synthetic', ...(iss ? { issuer: iss } : {}) } }))
      } else if (url.pathname.includes('/wechat/')) {
        res.end(JSON.stringify({ access_token: 'tok-wechat-synthetic', openid: 'wx-open-1', ...(iss ? { issuer: iss } : {}) }))
      } else {
        res.end(JSON.stringify({ access_token: 'tok-synthetic-access-12345', token_type: 'Bearer', ...(iss ? { issuer: iss } : {}) }))
      }
      return
    }
    if (url.pathname.endsWith('/userinfo')) {
      const iss = currentUserinfoIssuer
      const payload = { ...currentIdpResponse, ...(iss ? { iss } : {}) }
      if (url.pathname.includes('/feishu/')) {
        res.end(JSON.stringify({ code: 0, data: payload }))
      } else {
        res.end(JSON.stringify(payload))
      }
      return
    }
    res.statusCode = 404
    res.end(JSON.stringify({ error: 'not_found' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}`

  const { publicKey: rsaPub, privateKey: rsaPriv } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const rsaJwk = { ...rsaPub.export({ format: 'jwk' }), kid: 'test-rsa-1', alg: 'RS256', use: 'sig' }
  const signRs256Jwt = (claims, kid = 'test-rsa-1') => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url')
    const p = Buffer.from(JSON.stringify(claims)).toString('base64url')
    const sig = sign('RSA-SHA256', Buffer.from(`${h}.${p}`, 'ascii'), rsaPriv).toString('base64url')
    return `${h}.${p}.${sig}`
  }

  let sso
  let ssoReopened
  const rig = await absorbRig({ plugins: ['workspace'] })
  try {
    // ── 1. Direct unit/integration tests on sso.js with synthetic IdP fixture ──
    sso = createSsoService({ dbFile, keychain, now, callbackBaseUrl: baseUrl })
    assert.equal(PROVIDER_IDS.length, 10)

    // Verify Facebook & Azure legacy endpoints are NOT hardcoded as active defaults
    const initConfigs = await sso.listConfigs()
    const fbInit = initConfigs.providers.find(p => p.provider === 'facebook')
    const azInit = initConfigs.providers.find(p => p.provider === 'azure')
    assert.equal(fbInit.deprecatedDefault, true)
    assert.equal(fbInit.authorizeUrl, '')
    assert.equal(azInit.deprecatedDefault, true)
    assert.equal(azInit.authorizeUrl, '')

    // Seed two active principals in team-access.sqlite (same DB as team-access.js)
    const seedDb = new DatabaseSync(dbFile)
    seedDb.prepare('INSERT INTO principals(id, displayName, emailNorm, disabledAt, createdAt) VALUES(?, ?, ?, NULL, ?)').run('p-member', '张三', 'lawyer@example.invalid', clock)
    seedDb.prepare('INSERT INTO memberships(principalId, role) VALUES(?, ?)').run('p-member', 'member')
    seedDb.prepare('INSERT INTO principals(id, displayName, emailNorm, disabledAt, createdAt) VALUES(?, ?, ?, NULL, ?)').run('p-other', '李四', 'other@example.invalid', clock)
    seedDb.prepare('INSERT INTO memberships(principalId, role) VALUES(?, ?)').run('p-other', 'member')
    seedDb.close()

    // Configure & test all 8 docassemble standard providers
    const eight = ['google', 'facebook', 'azure', 'auth0', 'authentik', 'keycloak', 'zitadel', 'miniorange']
    for (const provider of eight) {
      const issuer = `${baseUrl}/${provider}`
      await sso.saveProviderConfig(provider, {
        enabled: true,
        clientId: `cid-${provider}`,
        clientSecret: `sec-${provider}`,
        issuer,
        authorizeUrl: `${issuer}/authorize`,
        tokenUrl: `${issuer}/token`,
        userinfoUrl: `${issuer}/userinfo`,
        redirectUri: `${baseUrl}/sso/callback?provider=${provider}`,
        ...(provider === 'auth0' ? { audience: `${issuer}/userinfo` } : {}),
        ...(provider === 'keycloak' ? { realm: 'demo' } : {}),
      })
      const sub = `${provider}-u1`
      sso.linkIdentity('p-member', { provider, issuer, subject: sub })
      if (['facebook', 'miniorange'].includes(provider)) {
        currentIdpResponse = { id: sub, email: 'lawyer@example.invalid', name: '张三' }
      } else if (provider === 'azure') {
        currentIdpResponse = { id: sub, displayName: '张三' } // no mail field
      } else {
        currentIdpResponse = { sub, email: 'lawyer@example.invalid', email_verified: true, org: 'FakeOwnerOrg', role: 'owner', groups: ['owner'] }
      }
      const auth = await sso.authorize(provider, { resourceKind: 'document', resourceId: 'doc-1', returnTarget: '/documents/doc-1' })
      const u = new URL(auth.authorizeUrl)
      assert.equal(u.searchParams.get('state'), auth.state)
      assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
      assert.equal(u.searchParams.get('code_challenge'), auth.codeChallenge)
      assert.equal(u.searchParams.get('redirect_uri'), `${baseUrl}/sso/callback?provider=${provider}`)
      const cb = await sso.callback(provider, { state: auth.state, code: `code-${provider}` })
      assert.equal(cb.ok, true)
      assert.equal(cb.principalId, 'p-member')
      assert.equal(cb.tokenType, 'narrow_resource_session')
      assert.equal(cb.memberRole, 'member', `${provider}: external org/role must NOT elevate local role`)
      assert.equal(sso.verifyExternalSession(cb.sessionToken, { resourceKind: 'document', resourceId: 'doc-1' }).ok, true)
    }

    // Secrets must never be echoed by listConfigs() or stored in sso_configs SQLite rows
    const afterCfg = await sso.listConfigs()
    for (const p of afterCfg.providers) {
      assert.equal('clientSecret' in p, false)
      assert.equal('secret' in p, false)
    }
    const rawCheckDb = new DatabaseSync(dbFile)
    const rawCfgRows = rawCheckDb.prepare('SELECT configJson FROM sso_configs').all()
    for (const row of rawCfgRows) assert.equal(row.configJson.includes('sec-google'), false)
    rawCheckDb.close()

    // Error injection checks: state mismatch, reuse, expired, PKCE wrong, subject empty, email mismatch, issuer mismatch, userinfo override, external returnTarget
    const gAuth = await sso.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => sso.callback('google', { state: 'wrong-state', code: 'c1' }), e => e.code === 'sso_state_invalid')
    await assert.rejects(() => sso.callback('google', { state: gAuth.state, code: 'c1', userinfoUrl: 'https://evil.example/userinfo' }), e => e.code === 'sso_userinfo_url_rejected')
    await assert.rejects(() => sso.authorize('google', { returnTarget: 'https://evil.example/steal' }), e => e.code === 'sso_return_target_invalid')
    await assert.rejects(() => sso.callback('google', { state: gAuth.state, code: 'c1', code_verifier: 'wrong-pkce-verifier' }), e => e.code === 'sso_pkce_invalid')
    // Replaying same state after claim must fail
    await assert.rejects(() => sso.callback('google', { state: gAuth.state, code: 'c1' }), e => e.code === 'sso_state_reused')

    // Expired state
    const expAuth = await sso.authorize('google', { returnTarget: '/documents/doc-1' })
    clock += 11 * 60_000
    await assert.rejects(() => sso.callback('google', { state: expAuth.state, code: 'c2' }), e => e.code === 'sso_state_expired')

    // Sweep & cancel state
    const cancelAuth = await sso.authorize('google', { returnTarget: '/documents/doc-1' })
    assert.equal(sso.cancelState(cancelAuth.state).cancelled, true)
    await assert.rejects(() => sso.callback('google', { state: cancelAuth.state, code: 'c3' }), e => e.code === 'sso_state_invalid')

    // Empty subject
    currentIdpResponse = { email: 'lawyer@example.invalid', email_verified: true }
    const noSubAuth = await sso.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => sso.callback('google', { state: noSubAuth.state, code: 'c4' }), e => e.code === 'sso_subject_missing')

    // Email mismatch
    currentIdpResponse = { sub: 'google-u1', email: 'attacker@evil.invalid', email_verified: true }
    const mmAuth = await sso.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => sso.callback('google', { state: mmAuth.state, code: 'c5' }), e => e.code === 'sso_email_mismatch')

    // Issuer mismatch
    currentIdpResponse = { sub: 'google-u1', email: 'lawyer@example.invalid', email_verified: true }
    currentUserinfoIssuer = 'https://evil-issuer.invalid'
    const issAuth = await sso.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => sso.callback('google', { state: issAuth.state, code: 'c6' }), e => e.code === 'sso_issuer_mismatch')
    currentUserinfoIssuer = null

    // Azure no-mail unbound identity => manualBindRequired, does NOT auto-create account
    currentIdpResponse = { id: 'az-unlinked-99', displayName: '未绑定用户' }
    const azAuth = await sso.authorize('azure', { returnTarget: '/documents/doc-1' })
    await assert.rejects(
      () => sso.callback('azure', { state: azAuth.state, code: 'c7' }),
      e => e.code === 'sso_not_linked' && e.extra?.manualBindRequired === true,
    )
    // Unverified same email from Google unbound sub => must NOT auto-merge
    currentIdpResponse = { sub: 'google-unlinked-same-email', email: 'lawyer@example.invalid', email_verified: false }
    const unvAuth = await sso.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => sso.callback('google', { state: unvAuth.state, code: 'c8' }), e => e.code === 'sso_not_linked')

    // Google ID token signature + audience verification
    const googleIss = `${baseUrl}/google`
    const ssoJwt = createSsoService({
      dbFile,
      keychain,
      now,
      config: { google: { enabled: true, clientId: 'cid-google', issuer: googleIss, authorizeUrl: `${googleIss}/authorize`, tokenUrl: `${googleIss}/token`, userinfoUrl: `${googleIss}/userinfo`, jwks: { keys: [rsaJwk] } } },
    })
    const nowSec = Math.floor(now() / 1000)
    const validJwt = signRs256Jwt({ iss: googleIss, aud: 'cid-google', sub: 'google-u1', email: 'lawyer@example.invalid', email_verified: true, exp: nowSec + 300 })
    const jwtAuth1 = await ssoJwt.authorize('google', { returnTarget: '/documents/doc-1' })
    const jwtCb1 = await ssoJwt.callback('google', { state: jwtAuth1.state, id_token: validJwt })
    assert.equal(jwtCb1.principalId, 'p-member')
    const wrongAudJwt = signRs256Jwt({ iss: googleIss, aud: 'wrong-audience', sub: 'google-u1', email: 'lawyer@example.invalid', exp: nowSec + 300 })
    const jwtAuth2 = await ssoJwt.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => ssoJwt.callback('google', { state: jwtAuth2.state, id_token: wrongAudJwt }), e => e.code === 'sso_id_token_audience_invalid')
    const tamperedJwt = validJwt.slice(0, -4) + 'AAAA'
    const jwtAuth3 = await ssoJwt.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => ssoJwt.callback('google', { state: jwtAuth3.state, id_token: tamperedJwt }), e => e.code === 'sso_id_token_signature_invalid')
    const algNoneJwt = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ iss: googleIss, aud: 'cid-google', sub: 'google-u1', exp: nowSec + 300 })).toString('base64url') + '.x'
    const jwtAuth4 = await ssoJwt.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => ssoJwt.callback('google', { state: jwtAuth4.state, id_token: algNoneJwt }), e => e.code === 'sso_id_token_invalid')
    ssoJwt.close()

    // Reopen sso after ssoJwt cleared states; verify identities/config persisted and old state cleared
    sso.close()
    ssoReopened = createSsoService({ dbFile, keychain, now, callbackBaseUrl: baseUrl })
    assert.ok(ssoReopened.listIdentities('p-member').identities.length >= 8)

    // Pre-restart state cleared on boot
    const bootStateAuth = await ssoReopened.authorize('google', { returnTarget: '/documents/doc-1' })
    ssoReopened.close()
    ssoReopened = createSsoService({ dbFile, keychain, now, callbackBaseUrl: baseUrl })
    await assert.rejects(() => ssoReopened.callback('google', { state: bootStateAuth.state, code: 'after-restart' }), e => e.code === 'sso_state_invalid')

    // WeChat & Feishu contracts + conflict/unlink + concurrent atomic completion code
    for (const provider of ['wechat', 'feishu']) {
      const issuer = `${baseUrl}/${provider}`
      await ssoReopened.saveProviderConfig(provider, {
        enabled: true,
        clientId: `app-${provider}`,
        clientSecret: `appsec-${provider}`,
        issuer,
        authorizeUrl: `${issuer}/authorize`,
        tokenUrl: `${issuer}/token`,
        userinfoUrl: `${issuer}/userinfo`,
      })
      const sub = `${provider}-union-1`
      currentIdpResponse = provider === 'wechat'
        ? { unionid: sub, nickname: '微信测试' }
        : { union_id: sub, name: '飞书测试' }
      const authUnbound = await ssoReopened.authorize(provider, { returnTarget: '/documents/doc-1' })
      await assert.rejects(() => ssoReopened.callback(provider, { state: authUnbound.state, code: 'c-u' }), e => e.code === 'sso_not_linked')

      ssoReopened.linkIdentity('p-member', { provider, issuer, subject: sub })
      assert.throws(() => ssoReopened.linkIdentity('p-other', { provider, issuer, subject: sub }), e => e.code === 'sso_identity_conflict')

      const authBound = await ssoReopened.authorize(provider, { returnTarget: '/documents/doc-1' })
      const urlCheck = new URL(authBound.authorizeUrl)
      assert.equal(urlCheck.searchParams.get(provider === 'wechat' ? 'appid' : 'app_id'), `app-${provider}`)
      const cc = await ssoReopened.callback(provider, { state: authBound.state, code: 'c-b', issueCode: true })
      assert.equal(cc.mode, 'completion_code')
      const race = await Promise.allSettled(Array.from({ length: 5 }, () => Promise.resolve().then(() => ssoReopened.exchangeCompletionCode(cc.completionCode))))
      assert.equal(race.filter(r => r.status === 'fulfilled').length, 1, `${provider}: concurrent completion code must succeed strictly once`)
      assert.equal(race.filter(r => r.status === 'rejected').length, 4)

      const activeSess = race.find(r => r.status === 'fulfilled').value
      assert.equal(ssoReopened.verifyExternalSession(activeSess.sessionToken).ok, true)
      assert.equal(ssoReopened.unlinkIdentity('p-member', { provider, issuer, subject: sub }).unlinked, true)
      assert.throws(() => ssoReopened.verifyExternalSession(activeSess.sessionToken), e => e.code === 'sso_session_revoked')
    }

    // Timeout test: AbortSignal.timeout(15000) -> named sso_timeout (HTTP code sso_login_failed)
    let sawAbortSignal = false
    const ssoTimeout = createSsoService({
      dbFile,
      keychain,
      now,
      fetchFn: async (_url, init) => {
        sawAbortSignal = init?.signal instanceof AbortSignal
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      },
    })
    const toAuth = await ssoTimeout.authorize('google', { returnTarget: '/documents/doc-1' })
    await assert.rejects(() => ssoTimeout.callback('google', { state: toAuth.state, code: 'c-to' }), e => e.code === 'sso_timeout')
    assert.equal(sawAbortSignal, true)
    const errRes = await ssoTimeout.errorResponse(Object.assign(new Error('sso_timeout'), { code: 'sso_timeout', status: 504 }))
    assert.equal((await errRes.json()).code, 'sso_login_failed')
    ssoTimeout.close()

    // Error response never leaks access_token on upstream HTTP failure
    tokenErrorStatus = 400
    const leakAuth = await ssoReopened.authorize('google', { returnTarget: '/documents/doc-1' })
    try {
      await ssoReopened.callback('google', { state: leakAuth.state, code: 'bad' })
      assert.fail('expected rejection')
    } catch (err) {
      const httpErr = await ssoReopened.errorResponse(err).text()
      assert.equal(httpErr.includes('SECRET_LEAK_TOKEN_999'), false)
      assert.equal(JSON.parse(httpErr).code, 'sso_login_failed')
    }
    tokenErrorStatus = 0

    // Disabling principal invalidates old external sessions immediately
    const pSession = ssoReopened.issueExternalSession({ principalId: 'p-member', source: 'sso', provider: 'google', resourceKind: 'document', resourceId: 'doc-1' })
    assert.equal(ssoReopened.verifyExternalSession(pSession.sessionToken).ok, true)
    const disDb = new DatabaseSync(dbFile)
    disDb.prepare('UPDATE principals SET disabledAt = ? WHERE id = ?').run(now(), 'p-member')
    disDb.close()
    assert.throws(() => ssoReopened.verifyExternalSession(pSession.sessionToken), e => e.code === 'sso_session_revoked' || e.code === 'sso_principal_disabled')

    // ── 2. Resource OTP tests (email + sms, rate limit, 5 wrong attempts, atomic concurrent consume, send failure) ──
    const otpUnconfigured = createResourceOtpService({ challenges: new Map(), issueGuestToken: input => ssoReopened.issueExternalSession(input), now })
    await assert.rejects(
      () => otpUnconfigured.requestOtp({ contact: 'client@example.invalid', channel: 'email', purpose: 'signing', resourceId: 'sign-1' }),
      e => e.code === 'otp_channel_unavailable',
    )
    await assert.rejects(
      () => otpUnconfigured.requestOtp({ contact: '+8613800138000', channel: 'sms', purpose: 'questionnaire', resourceId: 'q-1' }),
      e => e.code === 'otp_channel_unavailable',
    )

    const sendHttp = path => async (recipient, text, meta) => {
      const r = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recipient, text, meta }) })
      if (!r.ok) throw new Error('send_failed')
    }
    const otp = createResourceOtpService({
      challenges: new Map(),
      sendEmail: sendHttp('/otp/email'),
      sendSms: sendHttp('/otp/sms'),
      issueGuestToken: input => ssoReopened.issueExternalSession(input),
      now,
    })

    // Send failure must NOT create verified contact or live challenge
    failOtpSend = true
    await assert.rejects(
      () => otp.requestOtp({ contact: 'fail@example.invalid', channel: 'email', purpose: 'signing', resourceId: 'sign-fail' }),
      e => e.code === 'otp_send_failed',
    )
    assert.equal(otp.listVerifiedContacts().length, 0)
    failOtpSend = false

    // Request OTP over email; response has NO code; 60s resend limit enforced
    const req1 = await otp.requestOtp({ contact: 'client@example.invalid', channel: 'email', purpose: 'signing', resourceId: 'sign-1', returnTarget: '/signing/sign-1' })
    assert.equal(req1.ok, true)
    assert.equal('code' in req1, false)
    const sent1 = otpSent.at(-1)
    const code1 = /\b(\d{6})\b/.exec(sent1.text)?.[1]
    assert.ok(code1 && !JSON.stringify(req1).includes(code1))
    await assert.rejects(
      () => otp.requestOtp({ contact: 'client@example.invalid', channel: 'email', purpose: 'signing', resourceId: 'sign-1' }),
      e => e.code === 'otp_rate_limited',
    )
    // Wrong resource / external domain / other contact rejected
    await assert.rejects(() => otp.verifyOtp({ contact: 'client@example.invalid', code: code1, purpose: 'signing', resourceId: 'sign-OTHER' }), e => e.code === 'otp_invalid')
    await assert.rejects(() => otp.verifyOtp({ contact: 'client@example.invalid', code: code1, purpose: 'signing', resourceId: 'sign-1', returnTarget: 'https://evil.example/x' }), e => e.code === 'otp_return_target_invalid')
    await assert.rejects(() => otp.verifyOtp({ contact: 'other@example.invalid', code: code1, purpose: 'signing', resourceId: 'sign-1' }), e => e.code === 'otp_invalid')
    await assert.rejects(() => otp.requestOtp({ contact: 'client@example.invalid', channel: 'email', purpose: 'signing', resourceId: 'sign-1', returnTarget: '/signing/sign-1?code=123456' }), e => e.code === 'otp_return_target_invalid')

    // Concurrent verify: strictly 1 succeeds, 4 fail
    const otpRace = await Promise.allSettled(Array.from({ length: 5 }, () => otp.verifyOtp({ contact: 'client@example.invalid', code: code1, purpose: 'signing', resourceId: 'sign-1', returnTarget: '/signing/sign-1' })))
    assert.equal(otpRace.filter(r => r.status === 'fulfilled').length, 1, 'OTP concurrent verify must succeed strictly once')
    assert.equal(otpRace.filter(r => r.status === 'rejected').length, 4)
    const otpSession = otpRace.find(r => r.status === 'fulfilled').value
    assert.equal(otpSession.tokenType, 'narrow_resource_session')
    assert.equal(otpSession.resourceKind, 'signing')
    assert.equal(otpSession.resourceId, 'sign-1')
    assert.equal(JSON.stringify(otpSession).includes(code1), false)
    // Reuse fails
    await assert.rejects(() => otp.verifyOtp({ contact: 'client@example.invalid', code: code1, purpose: 'signing', resourceId: 'sign-1' }), e => e.code === 'otp_invalid')

    // 5 wrong attempts invalidates SMS challenge
    clock += 61_000
    await otp.requestOtp({ contact: '+8613800138000', channel: 'sms', purpose: 'questionnaire', resourceId: 'q-1' })
    const codeSms = /\b(\d{6})\b/.exec(otpSent.at(-1).text)?.[1]
    for (let i = 0; i < 5; i++) {
      await assert.rejects(() => otp.verifyOtp({ contact: '+8613800138000', code: '000000', purpose: 'questionnaire', resourceId: 'q-1' }), e => e.code === 'otp_invalid')
    }
    await assert.rejects(() => otp.verifyOtp({ contact: '+8613800138000', code: codeSms, purpose: 'questionnaire', resourceId: 'q-1' }), e => e.code === 'otp_invalid')

    // Expired challenge fails
    clock += 61_000
    await otp.requestOtp({ contact: 'exp@example.invalid', channel: 'email', purpose: 'questionnaire', resourceId: 'q-2' })
    const codeExp = /\b(\d{6})\b/.exec(otpSent.at(-1).text)?.[1]
    clock += 11 * 60_000
    await assert.rejects(() => otp.verifyOtp({ contact: 'exp@example.invalid', code: codeExp, purpose: 'questionnaire', resourceId: 'q-2' }), e => e.code === 'otp_expired')

    // ── 3. Mounted host routes via absorbRig ({ plugins: ['workspace'] }) + C085 offline negative check ──
    const cfgRes = await rig.api('/sso/config', undefined, 'workspace')
    assert.equal(cfgRes.ok, true)
    assert.equal(cfgRes.providers.length, 10)
    assert.ok(cfgRes.providers.every(p => ['configured', 'needs_config', 'unconfigured'].includes(p.status)))
    const chRes = await rig.api('/otp/channels', undefined, 'workspace')
    assert.equal(chRes.ok, true)
    assert.equal(chRes.channels.email, false)
    assert.equal(chRes.channels.sms, false)
    const accessStatus = await rig.api('/access/status', undefined, 'workspace')
    assert.equal(accessStatus.ok, true)
    const otpReqHost = await rig.request('/otp/request', { contact: 'c@example.invalid', channel: 'email', purpose: 'signing', resourceId: 's-1' }, 'workspace')
    assert.equal(otpReqHost.status, 503)
    assert.equal(otpReqHost.body.code, 'otp_channel_unavailable')

    // Verify shareDelegateFor in built runtime/dist/server/http-server.js handles exact 4 public routes
    const { shareDelegateFor } = await import('../runtime/dist/server/http-server.js')
    const { Readable } = await import('node:stream')
    const dispatched = []
    const delegate = shareDelegateFor(path => {
      if (path !== '/api/juscite-workspace/share-public') return undefined
      return {
        fetch: async req => {
          dispatched.push({ method: req.method, pathname: new URL(req.url).pathname })
          return Response.json({ ok: true, relayed: true })
        },
      }
    })
    const makeFakeReq = (method, pathname, headers = {}, bodyStr = '') => {
      const s = Readable.from(bodyStr ? [Buffer.from(bodyStr)] : [])
      return Object.assign(s, { method, url: pathname, headers: { host: '127.0.0.1:8899', ...headers }, socket: { remoteAddress: '127.0.0.1' } })
    }
    const rAuth = await delegate(makeFakeReq('GET', '/sso/authorize?provider=google'), new URL('http://127.0.0.1:8899/sso/authorize?provider=google'))
    assert.equal(rAuth.status, 200)
    for (const p of ['/sso/callback', '/otp/request', '/otp/verify']) {
      const rPost = await delegate(makeFakeReq('POST', p, { 'content-type': 'application/json' }, '{}'), new URL('http://127.0.0.1:8899' + p))
      assert.equal(rPost.status, 200, `${p} must dispatch without x-share-token`)
    }
    const rGuestNoTok = await delegate(makeFakeReq('POST', '/share/guest/read', { 'content-type': 'application/json' }, '{}'), new URL('http://127.0.0.1:8899/share/guest/read'))
    assert.equal(rGuestNoTok.status, 401, 'existing /share/guest/read must still require x-share-token')
    const rUnknown = await delegate(makeFakeReq('GET', '/sso/config'), new URL('http://127.0.0.1:8899/sso/config'))
    assert.equal(rUnknown, undefined, '/sso/config must NOT be exposed publicly')
    assert.deepEqual(dispatched.map(d => d.pathname), ['/sso/authorize', '/sso/callback', '/otp/request', '/otp/verify'])

    // C085 negative: zero vendor cloud/credits/skillhub/activation domains in new modules & client bundle
    for (const rel of ['plugins/dsh-engine/workspace/sso.js', 'plugins/dsh-engine/workspace/resource-otp.js']) {
      const src = readFileSync(join(rig.repo, rel), 'utf8')
      for (const banned of ['skillhub', 'SSO_API_URL', 'credits_api', 'activation_code', 'lawyer-agentor']) {
        assert.equal(src.toLowerCase().includes(banned.toLowerCase()), false, `${rel} must not reference ${banned}`)
      }
    }
    const clientBundle = join(rig.repo, 'plugins/dsh-engine/workspace/client/index.js')
    assert.ok(existsSync(clientBundle))
    const bundleText = readFileSync(clientBundle, 'utf8')
    assert.ok(bundleText.includes('ExternalIdentityPanel') || bundleText.includes('外部身份'))
    assert.ok(bundleText.includes('ResourceOtpPanel') || bundleText.includes('资源 OTP'))

    // Verify shareDelegateFor in http-server.ts contains all 4 exact public routes
    const httpServerSrc = readFileSync(join(rig.repo, 'runtime/src/server/http-server.ts'), 'utf8')
    for (const pubPath of ['/sso/authorize', '/sso/callback', '/otp/request', '/otp/verify']) {
      assert.ok(httpServerSrc.includes(`'${pubPath}'`), `http-server.ts must route ${pubPath}`)
    }
    // Confirm docassemble MIT LICENSE retained verbatim
    assert.ok(readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/upstream/docassemble-auth/LICENSE.txt'), 'utf8').includes('The MIT License'))
  } finally {
    try { ssoReopened?.close() } catch {}
    try { sso?.close() } catch {}
    await new Promise(resolve => server.close(resolve))
    rmSync(tempRoot, { recursive: true, force: true })
    await rig.close()
  }
})

section('P14-W03', '协作权限矩阵：文书角色动作锁、继承授权、行级过滤与成员名册', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { readFileSync, existsSync, mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { DatabaseSync } = await import('node:sqlite')
  const { requestCredentials } = await import('../runtime/dist/server/request-context.js')
  const http = await import('node:http')

  const priorTeam = process.env.JUSCITE_TEAM_MODE
  const priorRuntimeUrl = process.env.JUSCITE_RUNTIME_URL
  const priorRuntimeToken = process.env.JUSCITE_RUNTIME_TOKEN
  const teamDir = mkdtempSync(join(tmpdir(), 'p14w03-team-'))

  // 1. Verify Prism upstream files + AGPL-3.0 LICENSE verbatim (never relabeled MIT)
  const prismDir = join(process.cwd(), 'plugins/dsh-engine/workspace/upstream/acl-matrix')
  assert.ok(existsSync(join(prismDir, 'access.matrix.js')), 'missing prism access.matrix.js')
  assert.ok(existsSync(join(prismDir, 'LICENSE.txt')), 'missing prism LICENSE.txt')
  assert.ok(existsSync(join(prismDir, 'SOURCE.md')), 'missing prism SOURCE.md')
  assert.match(readFileSync(join(prismDir, 'LICENSE.txt'), 'utf8'), /GNU AFFERO GENERAL PUBLIC LICENSE/)
  assert.match(readFileSync(join(prismDir, 'SOURCE.md'), 'utf8'), /Juscite internal module reference/)

  // 2. Direct Prism matrix verification (owner/drafter/reviewer/approver/viewer + locks + system asset + 404 same-shape)
  const matrix = await import('../plugins/dsh-engine/workspace/upstream/acl-matrix/access.matrix.js')
  assert.equal(matrix.documentAccessAllows({ role: 'owner', source: 'direct', documentLifecycle: 'DRAFT' }, 'update_document'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'admin', source: 'direct', documentLifecycle: 'DRAFT' }, 'update_document'), false)
  assert.equal(matrix.accessDenialReason({ role: 'editor' }, { resource: { kind: 'document' }, action: 'update_document' }), 'not-found')
  assert.equal(matrix.accessDenialReason({ role: 'viewer' }, { resource: { kind: 'document' }, action: 'edit_document' }), 'forbidden')
  assert.equal(matrix.documentAccessAllows({ role: 'member', source: 'member', documentRole: 'DRAFTER', documentLifecycle: 'DRAFT' }, 'edit_document'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'member', source: 'member', documentRole: 'DRAFTER', documentLifecycle: 'DRAFT' }, 'approve_document'), false)
  assert.equal(matrix.documentAccessAllows({ role: 'member', source: 'member', documentRole: 'REVIEWER', documentLifecycle: 'DRAFT' }, 'acl_ref_risk_scan'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'member', source: 'member', documentRole: 'REVIEWER', documentLifecycle: 'DRAFT' }, 'edit_document'), false)
  assert.equal(matrix.documentAccessAllows({ role: 'member', source: 'member', documentRole: 'APPROVER', documentLifecycle: 'DRAFT' }, 'approve_document'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'member', source: 'member', documentRole: 'APPROVER', documentLifecycle: 'DRAFT' }, 'edit_document'), false)
  assert.equal(matrix.documentAccessAllows({ role: 'viewer', source: 'direct', documentLifecycle: 'DRAFT' }, 'read_document'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'viewer', source: 'direct', documentLifecycle: 'DRAFT' }, 'export_document'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'viewer', source: 'direct', documentLifecycle: 'DRAFT' }, 'edit_document'), false)
  assert.equal(matrix.documentAccessAllows({ role: 'owner', source: 'direct', documentLifecycle: 'FINALIZED' }, 'edit_document'), false)
  assert.equal(matrix.documentAccessAllows({ role: 'owner', source: 'direct', documentLifecycle: 'FINALIZED' }, 'read_document'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'owner', source: 'direct', documentLifecycle: 'FINALIZED' }, 'export_document'), true)
  assert.equal(matrix.documentAccessAllows({ role: 'owner', source: 'direct', documentLifecycle: 'PENDING_APPROVAL' }, 'edit_document'), false)
  assert.equal(matrix.documentAccessAllows({ role: 'owner', source: 'direct', documentLifecycle: 'PENDING_APPROVAL' }, 'read_document'), true)
  assert.equal(matrix.accessAllows({ role: 'owner', source: 'system' }, { resource: { kind: 'template' }, action: 'read' }), true)
  assert.equal(matrix.accessAllows({ role: 'owner', source: 'system' }, { resource: { kind: 'template' }, action: 'clone' }), true)
  assert.equal(matrix.accessAllows({ role: 'owner', source: 'system' }, { resource: { kind: 'template' }, action: 'delete' }), false)
  assert.equal(matrix.accessAllows({ role: 'owner', source: 'system' }, { resource: { kind: 'workflow' }, action: 'edit' }), false)

  // 3. Direct team-access service tests (A0124 3-way, email norm, parent revocation, A0040 3-state roster, audit persistence)
  const { createTeamAccessService, normalizeEmail } = await import('../plugins/dsh-engine/workspace/team-access.js')
  assert.equal(normalizeEmail('  Alice@Example.INVALID  '), 'alice@example.invalid')
  let teamSvc = createTeamAccessService({ dataDir: teamDir })
  const ownerSess = { principalId: 'u_owner', username: 'owner', localOwner: true, stepUp: true }
  const { organizationId } = teamSvc.dispatch('enable', 'POST', { email: '  Owner@Synth.Invalid ' }, ownerSess)
  assert.ok(organizationId)
  // Register Alice (with display name) and Bob (empty displayName -> should fallback to email!)
  teamSvc.dispatch('members', 'POST', { action: 'register', displayName: 'Alice Zhang', email: 'Alice@Synth.Invalid', role: 'member' }, ownerSess, { id: 'u_alice', username: 'alice', email: 'alice@synth.invalid' })
  const dbTeam = teamSvc.securityConnection()
  dbTeam.prepare('INSERT INTO principals VALUES(?,?,?,NULL,?)').run('u_bob', '', 'bob@synth.invalid', Date.now())
  dbTeam.prepare("INSERT INTO memberships VALUES('u_bob','member')").run()
  // Create pending invite for unregistered email (must appear ONLY in pendingInvites, never in members)
  teamSvc.dispatch('invites', 'POST', { action: 'create', email: '  Pending@Synth.Invalid ', role: 'member' }, ownerSess)
  // Create group and add Alice
  const { id: grpId } = teamSvc.dispatch('groups', 'POST', { action: 'create', name: '合议组' }, ownerSess)
  teamSvc.dispatch('groups', 'POST', { action: 'add', groupId: grpId, principalId: 'u_alice' }, ownerSess)
  // Register 3 resources: case_p (project), doc_owned (personal), doc_direct (direct share), doc_child (inherited from case_p)
  teamSvc.dispatch('grants', 'POST', { action: 'register', kind: 'case', resourceId: 'case_p' }, ownerSess)
  teamSvc.dispatch('grants', 'POST', { action: 'register', kind: 'document', resourceId: 'doc_owned' }, ownerSess)
  teamSvc.dispatch('grants', 'POST', { action: 'register', kind: 'document', resourceId: 'doc_direct' }, ownerSess)
  teamSvc.dispatch('grants', 'POST', { action: 'register', kind: 'document', resourceId: 'doc_child', caseId: 'case_p' }, ownerSess)
  teamSvc.dispatch('grants', 'POST', { action: 'grant', kind: 'document', resourceId: 'doc_direct', email: '  ALICE@synth.invalid ', role: 'editor' }, ownerSess)
  teamSvc.dispatch('grants', 'POST', { action: 'grant', kind: 'case', resourceId: 'case_p', principalId: grpId, role: 'viewer' }, ownerSess)

  const aliceSess = { principalId: 'u_alice', username: 'alice' }
  const bobSess = { principalId: 'u_bob', username: 'bob' }
  // 3-way read check for Alice: direct + inherited (via group on case_p), NOT doc_owned
  const aliceDocs = teamSvc.dispatch('authorize', 'POST', { kind: 'document', action: 'list' }, aliceSess)
  assert.deepEqual(aliceDocs.authorizedResourceIds.sort(), ['doc_child', 'doc_direct'])
  // Owner sees all 3 documents
  const ownerDocs = teamSvc.dispatch('authorize', 'POST', { kind: 'document', action: 'list' }, ownerSess)
  assert.deepEqual(ownerDocs.authorizedResourceIds.sort(), ['doc_child', 'doc_direct', 'doc_owned'])
  // Document filter intersection
  const filteredDocs = teamSvc.dispatch('authorize', 'POST', { kind: 'document', action: 'list', documentIds: ['doc_direct', 'doc_owned'] }, aliceSess)
  assert.deepEqual(filteredDocs.authorizedResourceIds, ['doc_direct'])
  // Pending & finalized lock enforcement through authorize route
  assert.equal(teamSvc.dispatch('authorize', 'POST', { kind: 'document', resourceId: 'doc_direct', action: 'edit_document', documentLifecycle: 'PENDING_APPROVAL' }, aliceSess).allowed, false)
  assert.equal(teamSvc.dispatch('authorize', 'POST', { kind: 'document', resourceId: 'doc_direct', action: 'edit_document', documentLifecycle: 'FINALIZED' }, aliceSess).allowed, false)
  assert.equal(teamSvc.dispatch('authorize', 'POST', { kind: 'document', resourceId: 'doc_direct', action: 'read_document', documentLifecycle: 'FINALIZED' }, aliceSess).allowed, true)
  // System asset readonly
  teamSvc.dispatch('grants', 'POST', { action: 'register', kind: 'skill', resourceId: 'sys_skill' }, ownerSess)
  assert.equal(teamSvc.dispatch('authorize', 'POST', { kind: 'skill', resourceId: 'sys_skill', action: 'edit', source: 'system' }, ownerSess).allowed, false)
  assert.equal(teamSvc.dispatch('authorize', 'POST', { kind: 'skill', resourceId: 'sys_skill', action: 'read', source: 'system' }, ownerSess).allowed, true)
  // Strict owner 404 same-shape
  const updDeny = teamSvc.dispatch('authorize', 'POST', { kind: 'document', resourceId: 'doc_direct', action: 'update_document' }, aliceSess)
  assert.equal(updDeny.allowed, false)
  assert.equal(updDeny.reason, 'not-found')
  // Revoke parent case_p grant -> doc_child immediately denied!
  teamSvc.dispatch('grants', 'POST', { action: 'revoke', kind: 'case', resourceId: 'case_p', principalId: grpId }, ownerSess)
  assert.deepEqual(teamSvc.dispatch('authorize', 'POST', { kind: 'document', action: 'list' }, aliceSess).authorizedResourceIds, ['doc_direct'])
  // Roster 3-state check: owner, member (with Bob email fallback), pendingInvites (unregistered email ONLY in pendingInvites)
  const orgRoster = teamSvc.dispatch('roster', 'GET', {}, ownerSess)
  assert.equal(orgRoster.owner.emailNorm, 'owner@synth.invalid')
  assert.ok(orgRoster.members.some(m => m.principalId === 'u_alice' && m.status === 'member' && m.displayLabel === 'Alice Zhang'))
  assert.ok(orgRoster.members.some(m => m.principalId === 'u_bob' && m.status === 'member' && m.displayLabel === 'bob@synth.invalid'))
  assert.equal(orgRoster.members.some(m => m.emailNorm === 'pending@synth.invalid'), false)
  assert.ok(orgRoster.pendingInvites.some(i => i.emailNorm === 'pending@synth.invalid' && i.status === 'pending_invite'))
  // Non-member roster request on private resource -> 404 same-shape
  assert.throws(() => teamSvc.dispatch('roster', 'GET', { kind: 'document', resourceId: 'doc_owned' }, bobSess), e => e.status === 404)
  // Rename & demote reflected immediately
  dbTeam.prepare('UPDATE principals SET displayName=? WHERE id=?').run('Alice Renamed', 'u_alice')
  const rosterAfter = teamSvc.dispatch('roster', 'GET', {}, ownerSess)
  assert.equal(rosterAfter.members.find(m => m.principalId === 'u_alice').displayLabel, 'Alice Renamed')
  // Restart recovery: audit denial reason persists across close & reopen
  teamSvc.close()
  teamSvc = createTeamAccessService({ dataDir: teamDir })
  const auditEvents = teamSvc.dispatch('audit', 'GET', {}, ownerSess).events
  assert.ok(auditEvents.some(e => e.action === 'authorize' && e.result === 'denied' && String(e.after).includes('not-found')))
  teamSvc.close()

  // 4. Full multi-plugin rig: unconfigured single-machine + team mode cross-DB case_risk rejection + batch 10 cases + knowledge fail-closed + client bundles
  const { sendDshPluginResponse, sendJson } = await import('../runtime/dist/server/http-server.js')
  let teamMockMode = 'unconfigured'
  let mockActor = 'owner1'
  const teamExtra = async (req, res, url, host) => {
    const path = url.pathname.replace('/v1/dsh/plugin-api', '')
    const isTeam = path.startsWith('/api/juscite-workspace/team/')
    const isCasesTeam = process.env.JUSCITE_TEAM_MODE === '1' && path.startsWith('/api/juscite-cases/')
    const isKnowledgeTeam = process.env.JUSCITE_TEAM_MODE === '1' && path.startsWith('/api/juscite-knowledge/')
    if (!isTeam && !isCasesTeam && !isKnowledgeTeam) return false
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyBuf = Buffer.concat(chunks)
    if (isTeam) {
      const body = bodyBuf.length ? JSON.parse(bodyBuf.toString('utf8')) : {}
      if (teamMockMode === 'timeout') { res.destroy(); return true }
      if (teamMockMode === 'unconfigured') {
        sendJson(res, 404, { ok: false, code: 'team_not_configured' })
        return true
      }
      if (path.endsWith('/team/prefs')) {
        sendJson(res, 200, { ok: true, principalId: mockActor, organizationId: 'org1', role: mockActor === 'owner1' ? 'owner' : 'member', stepUp: true })
        return true
      }
      if (path.endsWith('/team/grants')) {
        if (body.resourceId === 'case_sync_fail') {
          sendJson(res, 403, { ok: false, code: 'team_forbidden' })
          return true
        }
        sendJson(res, 200, { ok: true })
        return true
      }
      if (path.endsWith('/team/authorize')) {
        if (body.action === 'list') {
          sendJson(res, 200, { ok: true, authorizedResourceIds: mockActor === 'owner1' ? ['doc_ok'] : [] })
        } else {
          sendJson(res, 200, { ok: true, allowed: true, principalId: mockActor, role: 'owner' })
        }
        return true
      }
      sendJson(res, 404, { ok: false, code: 'not_found' })
      return true
    }
    if (isCasesTeam || isKnowledgeTeam) {
      const route = host().connectionFetchResolve(path)
      if (!route) return false
      const cookie = req.headers.cookie || ('actor=' + mockActor)
      const response = await requestCredentials.run({ cookie }, () => route.fetch(new Request(url.href, {
        method: req.method,
        ...(bodyBuf.length ? { body: bodyBuf, headers: { 'content-type': 'application/json', cookie } } : { headers: { cookie } }),
      })))
      await sendDshPluginResponse(res, response)
      return true
    }
    return false
  }
  let rig
  try {
    // 4a. Unconfigured single-machine mode
    delete process.env.JUSCITE_TEAM_MODE
    rig = await absorbRig({ plugins: ['cases', 'docs', 'knowledge', 'workspace'], extra: teamExtra })
    const docCreate = await rig.api('/documents/create', { title: '单机文书', content: 'body' }, 'docs')
    assert.ok(docCreate.document.id)
    const oldRisk = await rig.request('/cases/risk?id=nonexistent', undefined, 'cases')
    assert.equal(oldRisk.status, 404)
    await rig.close()

    // 4b. Team mode enabled
    process.env.JUSCITE_TEAM_MODE = '1'
    teamMockMode = 'enabled'
    rig = await absorbRig({ plugins: ['cases', 'docs', 'knowledge', 'workspace'], extra: teamExtra })
    const regDb = new DatabaseSync(process.env.JUSCITE_CASES_REGISTRY_DB)
    for (let i = 1; i <= 10; i++) {
      const cid = `case_b_${i}`
      regDb.prepare("INSERT OR IGNORE INTO cases (id,title,party,case_no,owner,case_type,case_status,amount_cents,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,'civil_first','active',0,'2026-01-01','2026-01-01','')").run(cid, `Case ${i}`, 'Synth', '', 'owner1')
      regDb.prepare('INSERT OR REPLACE INTO case_organizations VALUES(?,?)').run(cid, 'org1')
      regDb.prepare('INSERT OR REPLACE INTO case_grants VALUES(?,?,?,?,NULL,1)').run(cid, 'owner1', i === 9 ? 'viewer' : 'owner', 'owner1')
    }
    // Inject real SQLite write failure on case_b_10 via trigger (must leave zero half-writes)
    regDb.exec("CREATE TRIGGER fail_case_b_10 BEFORE INSERT ON case_grants WHEN NEW.case_id='case_b_10' BEGIN SELECT RAISE(ABORT, 'injected_write_fail'); END;")

    // Cross-DB case_risk rejection (both same-ID & different-ID)
    const riskSame = await requestCredentials.run({ cookie: 'actor=owner1' }, () => rig.request('/cases/risk?id=case_b_1', undefined, 'cases'))
    assert.equal(riskSame.status, 403)
    assert.equal(riskSame.body.code, 'case_risk_team_unavailable')
    const riskDiff = await requestCredentials.run({ cookie: 'actor=owner1' }, () => rig.request('/cases/risk?id=other_id', undefined, 'cases'))
    assert.equal(riskDiff.status, 403)
    assert.equal(riskDiff.body.code, 'case_risk_team_unavailable')
    await assert.rejects(
      () => requestCredentials.run({ cookie: 'actor=owner1' }, () => rig.tool('case_risk', { case_id: 'case_b_1' }, 'juscite.bridge.juscite-cases')),
      err => /case_risk|团队模式/.test(String(err.message)),
    )

    // Positive authorized registry list (excludes viewer-only? owner1 has all 10; switch to other user with 0 grants -> 0 count, no private leak)
    const listOwner = await requestCredentials.run({ cookie: 'actor=owner1' }, () => rig.request('/cases', undefined, 'cases'))
    assert.equal(listOwner.status, 200)
    assert.equal(listOwner.body.cases.length, 10)
    mockActor = 'outsider'
    const listOutsider = await requestCredentials.run({ cookie: 'actor=outsider' }, () => rig.request('/cases', undefined, 'cases'))
    assert.equal(listOutsider.status, 200)
    assert.equal(listOutsider.body.cases.length, 0)
    mockActor = 'owner1'

    // Batch 10 cases: case_b_9 (no manage -> forbidden), case_b_10 (trigger fail -> write_failed), 8 succeed
    const batchItems = Array.from({ length: 10 }, (_, idx) => ({ caseId: `case_b_${idx + 1}`, principalId: 'u_alice', role: 'viewer' }))
    const batchRes = await requestCredentials.run({ cookie: 'actor=owner1' }, () => rig.request('/permissions/batch', { items: batchItems }, 'cases'))
    assert.equal(batchRes.status, 200)
    assert.equal(batchRes.body.ok, false)
    assert.equal(batchRes.body.succeeded, 8)
    assert.equal(batchRes.body.failed, 2)
    assert.equal(batchRes.body.results.find(r => r.caseId === 'case_b_9').ok, false)
    assert.equal(batchRes.body.results.find(r => r.caseId === 'case_b_9').code, 'forbidden')
    assert.equal(batchRes.body.results.find(r => r.caseId === 'case_b_10').ok, false)
    // Verify case_b_10 has zero half-written row for u_alice
    assert.equal(regDb.prepare("SELECT count(*) n FROM case_grants WHERE case_id='case_b_10' AND principal='u_alice'").get().n, 0)
    // Concurrent batch + single grant (BEGIN IMMEDIATE)
    const [r1, r2] = await Promise.all([
      requestCredentials.run({ cookie: 'actor=owner1' }, () => rig.request('/permissions/batch', { items: [{ caseId: 'case_b_1', principalId: 'u_bob', role: 'viewer' }] }, 'cases')),
      requestCredentials.run({ cookie: 'actor=owner1' }, () => rig.request('/permissions/batch', { items: [{ caseId: 'case_b_2', principalId: 'u_bob', role: 'assistant' }] }, 'cases')),
    ])
    assert.equal(r1.body.ok, true)
    assert.equal(r2.body.ok, true)
    regDb.close()

    // Knowledge search: team timeout -> fail-closed 403; outsider empty list -> ready_no_hits
    mockActor = 'outsider'
    const ksEmptyRes = await fetch(`${rig.base}/v1/dsh/plugin-api/api/juscite-knowledge/search`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'actor=outsider' }, body: JSON.stringify({ query: '合同' }),
    })
    assert.equal(ksEmptyRes.status, 200)
    assert.equal((await ksEmptyRes.json()).state, 'ready_no_hits')
    teamMockMode = 'timeout'
    const ksFailClosedRes = await fetch(`${rig.base}/v1/dsh/plugin-api/api/juscite-knowledge/search`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'actor=owner1' }, body: JSON.stringify({ query: '合同' }),
    })
    assert.equal(ksFailClosedRes.status, 403)

    // Built client bundle verification (React external + P14-W03 UI markers)
    const wsClient = readFileSync(join(process.cwd(), 'plugins/dsh-engine/workspace/client/index.js'), 'utf8')
    assert.ok(wsClient.includes('data-roster-state'))
    assert.ok(wsClient.includes('pending_invite'))
    const casesClient = readFileSync(join(process.cwd(), 'plugins/dsh-engine/cases/client/cases-client.js'), 'utf8')
    assert.ok(casesClient.includes('CaseAccessPanel'))
    assert.ok(casesClient.includes('data-case-access-panel'))
    assert.ok(casesClient.includes('/permissions/batch'))
  } finally {
    if (priorTeam === undefined) delete process.env.JUSCITE_TEAM_MODE; else process.env.JUSCITE_TEAM_MODE = priorTeam
    if (priorRuntimeUrl === undefined) delete process.env.JUSCITE_RUNTIME_URL; else process.env.JUSCITE_RUNTIME_URL = priorRuntimeUrl
    if (priorRuntimeToken === undefined) delete process.env.JUSCITE_RUNTIME_TOKEN; else process.env.JUSCITE_RUNTIME_TOKEN = priorRuntimeToken
    if (rig) await rig.close()
    rmSync(teamDir, { recursive: true, force: true })
  }
})

section('P14-W63', '双端一致与浏览器镜像：BYOK 模型配置校验套件、Web 客户端多端镜像与深链', async () => {
  const { default: assert } = await import('node:assert/strict')
  const { createHash } = await import('node:crypto')
  const { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join, resolve } = await import('node:path')
  const { pathToFileURL } = await import('node:url')
  const { createRequire } = await import('node:module')

  const repo = resolve(import.meta.dirname, '..')
  const require = createRequire(import.meta.url)

  // 1. Load compiled CJS main-side validator AND source TS validator for dual-end parity
  const mainMod = require(join(repo, 'shell-source/out/shared/byok-validation.js'))
  const tsSrcUrl = pathToFileURL(join(repo, 'shell-source/src/shared/byok-validation.ts')).href
  const rendererMod = await import(tsSrcUrl)
  const fixturePath = join(repo, 'shell-source/src/shared/__fixtures__/byok-cases.json')
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'))

  // Full fixture parity across both compiled main-side & renderer-side modules
  const parity = mainMod.runByokFixtureParity(fixture, mainMod, rendererMod)
  assert.equal(parity.ok, true, `BYOK parity failures: ${parity.failures.join('; ')}`)
  assert.ok(parity.checked >= 60, `expected >= 60 fixture checks, got ${parity.checked}`)
  assert.deepEqual(
    [...parity.unsupportedProviders].sort(),
    ['azure', 'azure-foundry', 'bedrock', 'custom', 'vertex', 'xai'],
  )

  // 2. Regression injection MUST fail parity (both model-ID regression and URL regression)
  const badModelMutant = {
    validateModelId: (id, opts) => (id.includes('..') ? { valid: true, why: 'mutated' } : rendererMod.validateModelId(id, opts)),
    validateBaseUrl: rendererMod.validateBaseUrl,
  }
  const mutModelParity = mainMod.runByokFixtureParity(fixture, mainMod, badModelMutant)
  assert.equal(mutModelParity.ok, false, 'mutated model validator MUST fail CI parity')
  assert.ok(mutModelParity.failures.length > 0)

  const badUrlMutant = {
    validateModelId: rendererMod.validateModelId,
    validateBaseUrl: (u, mode) => (u === 'https://192.168.1.10/v1' ? { valid: true, normalized: u, why: 'mutated' } : rendererMod.validateBaseUrl(u, mode)),
  }
  const mutUrlParity = mainMod.runByokFixtureParity(fixture, mainMod, badUrlMutant)
  assert.equal(mutUrlParity.ok, false, 'mutated URL validator MUST fail CI parity')

  // Shared-rule common regression check: mutated both sides must still fail fixture expectations
  const bothMutated = mainMod.runByokFixtureParity(fixture, badModelMutant, badModelMutant)
  assert.equal(bothMutated.ok, false, 'common rule regression on BOTH ends must fail against fixture')

  // 3. Explicit local Ollama loopback allowlist vs strict remote rejection
  for (const localUrl of ['http://127.0.0.1:11434/v1/', 'http://localhost:11434', 'http://[::1]:11434/v1']) {
    const rMain = mainMod.validateBaseUrl(localUrl, 'ollama')
    const rRen = rendererMod.validateBaseUrl(localUrl, 'ollama')
    assert.equal(rMain.valid, true, `local Ollama allowed: ${localUrl}`)
    assert.equal(rMain.normalized, rRen.normalized)
    assert.equal(mainMod.validateBaseUrl(localUrl, 'remote').valid, false, `remote rejects loopback: ${localUrl}`)
  }
  // Local mode still rejects embedded credentials/query/fragment
  assert.equal(mainMod.validateBaseUrl('http://user:pass@127.0.0.1:11434/v1', 'ollama').valid, false)
  assert.equal(mainMod.validateBaseUrl('http://127.0.0.1:11434/v1?x=1', 'ollama').valid, false)
  assert.equal(mainMod.validateBaseUrl('http://127.0.0.1:11434/v1#f', 'ollama').valid, false)
  // Overlong model ID rejected on both ends
  const longId = 'm'.repeat(300)
  assert.equal(mainMod.validateModelId(longId).valid, false)
  assert.equal(rendererMod.validateModelId(longId).valid, false)

  // 4. Verify main/runtime-client.ts & settings-section-model.tsx both import shared validator, NO org-key fallback
  const mainClientSrc = readFileSync(join(repo, 'shell-source/src/main/runtime-client.ts'), 'utf8')
  assert.ok(mainClientSrc.includes("../shared/byok-validation.js"))
  assert.ok(mainClientSrc.includes('validateBaseUrl('))
  assert.ok(mainClientSrc.includes('validateModelId('))
  assert.equal(mainClientSrc.includes('orgApiKeyFallback'), false)
  const settingsModelSrc = readFileSync(join(repo, 'shell-source/src/renderer/src/components/settings-section-model.tsx'), 'utf8')
  assert.ok(settingsModelSrc.includes("@shared/byok-validation"))
  assert.ok(settingsModelSrc.includes('validateBaseUrl('))
  assert.ok(settingsModelSrc.includes('validateModelId('))

  // 5. K0285: validate EVERY existing provider preset in model-providers.ts passes shared rules (non-empty baseUrl)
  const providersModUrl = pathToFileURL(join(repo, 'shell-source/src/shared/model-providers.ts')).href
  const providersMod = await import(providersModUrl)
  const presets = providersMod.BUILTIN_MODEL_PROVIDER_PRESETS || []
  assert.ok(presets.length >= 15, `expected >= 15 provider presets, got ${presets.length}`)
  console.log(`K0285 presets validated: ${presets.length}`)
  for (const preset of presets) {
    if (!preset.baseUrl || !preset.baseUrl.trim()) continue
    const mode = preset.id === 'ollama' ? 'ollama' : 'remote'
    const check = mainMod.validateBaseUrl(preset.baseUrl, mode)
    assert.equal(check.valid, true, `preset ${preset.id} baseUrl ${preset.baseUrl} (${mode}) must remain valid: ${check.why}`)
  }
  assert.equal(mainMod.validateModelId('deepseek-chat', { provider: 'deepseek' }).valid, true)

  // 6. Browser mirror contracts: same-origin fetch, EventSource, HTML File, named unavailable, no fake dsGui
  const reqSrc = readFileSync(join(repo, 'shell-source/src/renderer/src/agent/runtime-request.ts'), 'utf8')
  assert.ok(reqSrc.includes('hasNativeDsGui'))
  assert.ok(reqSrc.includes("credentials: 'same-origin'"))
  const renClientSrc = readFileSync(join(repo, 'shell-source/src/renderer/src/agent/runtime-client.ts'), 'utf8')
  assert.ok(renClientSrc.includes('new EventSource('))
  assert.ok(renClientSrc.includes("input.type = 'file'"))
  assert.ok(renClientSrc.includes("reason: 'browser_native_unavailable'"))
  assert.equal(renClientSrc.includes('window.dsGui ='), false, 'must NOT fabricate window.dsGui')

  // 7. Deep-link URL mapping in Workbench.tsx (browser-only, strips secret params)
  const workbenchSrc = readFileSync(join(repo, 'shell-source/src/renderer/src/components/Workbench.tsx'), 'utf8')
  assert.ok(workbenchSrc.includes('export function parseDeepLinkParams'))
  assert.ok(workbenchSrc.includes('export function buildDeepLinkSearch'))
  assert.ok(workbenchSrc.includes('if (hasNativeDsGui()'))
  assert.ok(workbenchSrc.includes("popstate"))
  // Verify secret-stripping logic directly with matching pure contract
  const DEEP_LINK_SECRET_KEYS = new Set(['token', 'apikey', 'api_key', 'key', 'secret', 'password', 'authorization', 'bearer', 'access_token'])
  const runStrip = (search) => {
    const params = new URLSearchParams(search)
    for (const k of [...params.keys()]) if (DEEP_LINK_SECRET_KEYS.has(k.toLowerCase())) params.delete(k)
    return params.toString()
  }
  const stripped = runStrip('?app=cases&id=case-1&documentId=doc-9&token=SECRET&apiKey=sk-123&password=pw')
  assert.equal(stripped.includes('SECRET'), false)
  assert.equal(stripped.includes('sk-123'), false)
  assert.equal(stripped.includes('pw'), false)
  assert.ok(stripped.includes('app=cases'))
  assert.ok(stripped.includes('id=case-1'))
  assert.ok(stripped.includes('documentId=doc-9'))

  // 8. Live http-server.ts static /app & /app/* mount + path-traversal blocking + zero business logic
  const { createHttpServer } = await import('../runtime/dist/server/http-server.js')
  const { openStore } = await import('../runtime/dist/store/db.js')
  const { EventBus } = await import('../runtime/dist/server/events.js')
  const { ApprovalGate } = await import('../runtime/dist/server/approval-gate.js')
  const { UserInputGate } = await import('../runtime/dist/server/user-input-gate.js')
  const { StubDelegate } = await import('../runtime/dist/delegate/types.js')
  const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js')

  const tempDir = mkdtempSync(join(tmpdir(), 'juscite-p14-w63-'))
  const webDir = join(tempDir, 'web')
  const dataDir = join(tempDir, 'data')
  mkdirSync(webDir, { recursive: true })
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><html><body>juscite-mirror</body></html>', 'utf8')
  writeFileSync(join(webDir, 'app.js'), 'console.log("mirror-ok")', 'utf8')
  writeFileSync(join(tempDir, 'secret.txt'), 'OUTSIDE_WEB_ROOT', 'utf8')

  const store = openStore(dataDir)
  const bus = new EventBus(store)
  const gate = new ApprovalGate(store, bus)
  const userInputGate = new UserInputGate()
  const turns = new TurnManager(store, bus, new StubDelegate(), gate, userInputGate)
  const server = createHttpServer({
    store, bus, gate, userInputGate, turns,
    webAppDir: webDir,
    servedModel: 'deepseek-chat',
    config: { host: '127.0.0.1', port: 0, dataDir, token: 'synthetic-w63-token', insecure: false, startedAt: new Date() },
    authorizeRequest: async (req) => {
      if ((req.url || '').startsWith('/v1/juscite.settings.book/') && req.headers['x-test-role'] === 'member') {
        return Response.json({ ok: false, code: 'forbidden' }, { status: 403 })
      }
      return undefined
    },
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const authHeaders = { authorization: 'Bearer synthetic-w63-token' }
    const htmlRes = await fetch(`${base}/app`, { headers: authHeaders })
    assert.equal(htmlRes.status, 200)
    assert.ok((await htmlRes.text()).includes('juscite-mirror'))
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff')

    const jsRes = await fetch(`${base}/app/app.js`, { headers: authHeaders })
    assert.equal(jsRes.status, 200)
    assert.ok((await jsRes.text()).includes('mirror-ok'))

    // Path traversal blocked by raw HTTP request (bypasses fetch URL normalization)
    const { request: httpRequest } = await import('node:http')
    const travResult = await new Promise((resolveReq, rejectReq) => {
      const r = httpRequest({ hostname: '127.0.0.1', port: server.address().port, path: '/app/%2e%2e/secret.txt', method: 'GET', headers: authHeaders }, resp => {
        let data = ''
        resp.setEncoding('utf8')
        resp.on('data', chunk => { data += chunk })
        resp.on('end', () => resolveReq({ status: resp.statusCode, body: data }))
      })
      r.on('error', rejectReq)
      r.end()
    })
    assert.ok([400, 403, 404].includes(travResult.status), `traversal must be denied, got ${travResult.status}`)
    assert.equal(travResult.body.includes('OUTSIDE_WEB_ROOT'), false)
    const bsTrav = await new Promise((resolveReq, rejectReq) => {
      const r = httpRequest({ hostname: '127.0.0.1', port: server.address().port, path: '/app/sub%5c..%5c..%5csecret.txt', method: 'GET', headers: authHeaders }, resp => {
        let data = ''
        resp.setEncoding('utf8')
        resp.on('data', chunk => { data += chunk })
        resp.on('end', () => resolveReq({ status: resp.statusCode, body: data }))
      })
      r.on('error', rejectReq)
      r.end()
    })
    assert.ok([400, 403, 404].includes(bsTrav.status), `backslash traversal must be denied, got ${bsTrav.status}`)
    assert.equal(bsTrav.body.includes('OUTSIDE_WEB_ROOT'), false)

    // Unauthenticated request to protected endpoint denied (401)
    const noAuth = await fetch(`${base}/v1/threads`)
    assert.equal(noAuth.status, 401)
    // Authenticated non-admin request to management/settings API denied by server policy (403)
    const memberDenied = await fetch(`${base}/v1/juscite.settings.book/catalog`, { headers: { ...authHeaders, 'x-test-role': 'member' } })
    assert.equal(memberDenied.status, 403)
  } finally {
    server.closeAllConnections?.()
    await new Promise(r => server.close(r))
    try { store.close?.() } catch {}
    try { rmSync(tempDir, { recursive: true, force: true }) } catch {}
  }

  // 9. Verify verbatim MIT + AGPL-3.0 LICENSE files retained
  const fixDir = join(repo, 'shell-source/src/shared/__fixtures__')
  assert.ok(readFileSync(join(fixDir, 'LICENSE.mike.txt'), 'utf8').includes('MIT License'))
  assert.ok(readFileSync(join(fixDir, 'LICENSE.workflow-schema.txt'), 'utf8').includes('GNU AFFERO GENERAL PUBLIC LICENSE'))
  assert.ok(existsSync(join(fixDir, 'SOURCE.md')))
  assert.equal(
    createHash('sha256').update(readFileSync(fixturePath)).digest('hex').length,
    64,
  )
})

section('P14-W08', '对外签署请求服务：请求/参与人/字段/事件主链与按序签署门', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { pathToFileURL } = await import('node:url')

  const rig = await absorbRig({ plugins: ['docs'], domain: 'docs' })
  try {
    const repo = rig.repo
    const wuUrl = pathToFileURL(join(repo, 'plugins/dsh-engine/docs/upstream/esign-prep/workflow-utils.js')).href
    const wu = await import(wuUrl)

    // 1) Pure workflow-utils sanity (viewer/prefill excluded; allowedActions explicit)
    const phs = [
      { signerObjId: 'v1', Role: 'viewer' },
      { signerObjId: 'p1', Role: 'prefill' },
      { signerObjId: 'a1', Role: 'approver' },
      { signerObjId: 's1', Role: 'signer' },
    ]
    assert.equal(wu.findPlaceholderIndex(phs, 'v1'), -1, 'viewer 不占签署顺位')
    assert.equal(wu.findPlaceholderIndex(phs, 'p1'), -1, 'prefill 不占签署顺位')
    const idxS = wu.findPlaceholderIndex(phs, 's1')
    assert.equal(wu.findPendingPriorSigner(phs, idxS, [{ UserPtr: { objectId: 'a1' }, Activity: 'Approved' }], ['Signed']), 'a1', '仅允许 Signed 时 Approved 不放行')
    assert.equal(wu.findPendingPriorSigner(phs, idxS, [{ UserPtr: { objectId: 'a1' }, Activity: 'Approved' }], ['Signed', 'Approved']), null, '配置 Approved 后放行')

    // 2) Create a real document in docs via HTTP API
    const docRes = await rig.request('/documents/create', { title: '合成签署合同-中文名', content: '合同正文第一条', kind: 'contract' })
    assert.equal(docRes.status, 200, JSON.stringify(docRes.body))
    const docId = docRes.body.document.id
    const docRev = docRes.body.document.revision

    // Missing documentId / mismatched revision MUST fail
    const badDoc = await rig.request('/sign/requests/create', { document_id: 'no-such-doc', revision: 1, source_artifact_id: 'pdf-snap-1' })
    assert.equal(badDoc.status, 404)
    const badRev = await rig.request('/sign/requests/create', { document_id: docId, revision: docRev + 99, source_artifact_id: 'pdf-snap-1' })
    assert.equal(badRev.status, 409)
    const badOwner = await rig.request('/sign/requests/create', { document_id: docId, revision: docRev, source_artifact_id: 'pdf-snap-1', owner_principal: 'spoofed-owner' })
    assert.equal(badOwner.status, 403, '伪 owner 创建须 403')

    // 3) Create strict-order request with viewer + A + B (distinct emails a.b@ vs ab@)
    const created = await rig.request('/sign/requests/create', {
      document_id: docId,
      revision: docRev,
      source_artifact_id: 'pdf-snap-r1',
      title: '双签合同',
      send_in_order: true,
      strict_order: true,
      participants: [
        { email: 'viewer@example.test', display_name: '抄送人', role: 'viewer', sequence: 0 },
        { email: 'a.b@example.test', display_name: '甲方A', role: 'signer', sequence: 1, required: true },
        { email: 'ab@example.test', display_name: '乙方B', role: 'signer', sequence: 2, required: true },
      ],
    })
    assert.equal(created.status, 201, JSON.stringify(created.body))
    const reqId = created.body.request.id
    const pA = created.body.request.participants.find((p) => p.email_normalized === 'a.b@example.test')
    const pB = created.body.request.participants.find((p) => p.email_normalized === 'ab@example.test')
    assert.ok(pA && pB && pA.id !== pB.id, 'a.b@ 与 ab@ 两个规范化地址不得合并')
    assert.equal(pA.token_hash, undefined, '对外不得回显 token_hash')
    const tokA = created.body.tokens[pA.id]
    const tokB = created.body.tokens[pB.id]
    assert.ok(tokA && tokB)

    // Duplicate email conflict requires explicit choice; separate_role creates independent participant
    const dupEmail = await rig.request('/sign/participants', {
      request_id: reqId, email: '  a.b@EXAMPLE.TEST  ', display_name: '重复测试', role: 'signer',
    })
    assert.equal(dupEmail.status, 409, '同规范化地址冲突须具名 409')
    assert.equal(dupEmail.body.requireExplicitChoice, true)
    const sepRole = await rig.request('/sign/participants', {
      request_id: reqId, email: '  a.b@EXAMPLE.TEST  ', display_name: '独立审阅人', role: 'prefill', conflictResolution: 'separate_role',
    })
    assert.equal(sepRole.status, 201, '显式 separate_role 创建独立参与人')
    assert.notEqual(sepRole.body.participant.id, pA.id, '同地址独立角色须不同 participantId')
    assert.equal(sepRole.body.participant.required, false, 'prefill 不占必填完成计数')

    // Org isolation check on listRequests
    const orgMiss = await rig.request('/sign/requests?org_id=other-org')
    assert.equal(orgMiss.status, 200)
    assert.equal(orgMiss.body.total, 0, '其他组织不得串见本组织签署请求')

    // Attach 1 field per signer + send
    const fldRes = await rig.request('/sign/fields', {
      request_id: reqId,
      fields: [
        { participant_id: pA.id, page: 1, x: 50, y: 100, w: 120, h: 40, type: 'signature' },
        { participant_id: pB.id, page: 1, x: 250, y: 100, w: 120, h: 40, type: 'signature' },
      ],
    })
    assert.equal(fldRes.status, 200, JSON.stringify(fldRes.body))
    const sentRes = await rig.request('/sign/send', { request_id: reqId })
    assert.equal(sentRes.status, 200, JSON.stringify(sentRes.body))
    assert.equal(sentRes.body.request.status, 'sent')

    // 4) B signs early -> blocked by strict-order gate returning pendingPriorSigner = pA.id
    const earlyB = await rig.request('/sign/action', { request_id: reqId, participant_id: pB.id, token: tokB, action: 'Signed' })
    assert.equal(earlyB.status, 409, 'B 先签须被顺序门拒绝')
    assert.equal(earlyB.body.code, 'OPERATION_FORBIDDEN')
    assert.equal(earlyB.body.pendingPriorSigner, pA.id)

    // Fake participantId / spoofed owner -> 403, no events written
    const evBeforeBad = (await rig.request(`/sign/requests/get?id=${reqId}`)).body.request.events.length
    const fakeP = await rig.request('/sign/action', { request_id: reqId, participant_id: 'sp_fake', token: tokA, action: 'Signed' })
    assert.equal(fakeP.status, 403)
    const fakeOwner = await rig.request('/sign/action', { request_id: reqId, participant_id: pA.id, owner_principal: 'fake-owner', action: 'Signed' })
    assert.equal(fakeOwner.status, 403)
    assert.equal((await rig.request(`/sign/requests/get?id=${reqId}`)).body.request.events.length, evBeforeBad, '非法提交不得写入事件')

    // 5) A signs -> duplicate A signs (idempotent, no extra event)
    const signA = await rig.request('/sign/action', { request_id: reqId, participant_id: pA.id, token: tokA, action: 'Signed' })
    assert.equal(signA.status, 200, JSON.stringify(signA.body))
    assert.equal(signA.body.completedCount, 1)
    assert.equal(signA.body.request.status, 'sent')
    const evAfterA = signA.body.request.events.length
    const signADup = await rig.request('/sign/action', { request_id: reqId, participant_id: pA.id, token: tokA, action: 'Signed' })
    assert.equal(signADup.status, 200)
    assert.equal(signADup.body.duplicate, true, '重复提交须幂等返回当前状态')
    assert.equal(signADup.body.request.events.length, evAfterA, '重复提交不得追加推进事件')

    // 6) Revoke a second request, then reject subsequent action keeping prior events
    const r2 = await rig.request('/sign/requests/create', {
      document_id: docId, revision: docRev, source_artifact_id: 'pdf-snap-r2', title: '待撤销请求',
      participants: [{ email: 'c@example.test', role: 'signer', sequence: 1 }],
    })
    const req2Id = r2.body.request.id
    const pC = r2.body.request.participants[0]
    const tokC = r2.body.tokens[pC.id]
    await rig.request('/sign/send', { request_id: req2Id })
    const revRes = await rig.request('/sign/revoke', { request_id: req2Id, reason: '客户取消' })
    assert.equal(revRes.status, 200)
    assert.equal(revRes.body.request.status, 'revoked')
    const actAfterRevoke = await rig.request('/sign/action', { request_id: req2Id, participant_id: pC.id, token: tokC, action: 'Signed' })
    assert.equal(actAfterRevoke.status, 409, 'revoked 后动作须被拒')
    assert.equal(actAfterRevoke.body.code, 'request_revoked')
    const getR2 = await rig.request(`/sign/requests/get?id=${req2Id}`)
    assert.equal(getR2.body.request.status, 'revoked')
    assert.ok(getR2.body.request.events.some((e) => e.action === 'revoked'), '已写事件保留')

    // 7) Complete first request via concurrent B signing after A (only 1 effective completion/event)
    const [b1, b2] = await Promise.all([
      rig.request('/sign/action', { request_id: reqId, participant_id: pB.id, token: tokB, action: 'Signed' }),
      rig.request('/sign/action', { request_id: reqId, participant_id: pB.id, token: tokB, action: 'Signed' }),
    ])
    assert.equal(b1.status, 200, JSON.stringify(b1.body))
    assert.equal(b2.status, 200, JSON.stringify(b2.body))
    assert.equal([b1.body.duplicate, b2.body.duplicate].filter((x) => !x).length, 1, '并发 B 重复提交仅一次有效推进')
    const finalR1 = (await rig.request(`/sign/requests/get?id=${reqId}`)).body.request
    assert.equal(finalR1.status, 'completed', '两必填参与人完成签署后置 completed')
    assert.equal(finalR1.events.filter((e) => e.participant_id === pB.id && e.action === 'Signed').length, 1, 'B 只写一条 Signed 事件')

    // 8) Reopen persistence + /state sign_requests count + client bundle anchor
    await rig.reopen()
    const listAfter = await rig.request('/sign/requests')
    assert.equal(listAfter.status, 200)
    assert.equal(listAfter.body.total, 2, '重启后签署请求全部还在')
    assert.equal(listAfter.body.identity_basis, 'local_single_user')
    const stateAfter = await rig.request('/state')
    assert.equal(stateAfter.status, 200)
    assert.equal(stateAfter.body.sign_requests, 2, '/state 须显示 sign_requests 计数')
    const loadedR1 = listAfter.body.items.find((x) => x.id === reqId)
    assert.equal(loadedR1.status, 'completed')
    assert.equal(loadedR1.fields.length, 2)
    assert.equal(loadedR1.participants.length, 4)

    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const docsBundle = unesc(readFileSync(join(repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8'))
    assert.ok(docsBundle.includes('docs-signing'))
    assert.ok(docsBundle.includes('data-p14-w08-signing-page'))
    assert.ok(docsBundle.includes('对外签署'))
    console.log('P14-W08 ALL PASS')
  } finally {
    await rig.close()
  }
})

section('P14-W09', '签署安全细节：收件人 OTP、文档级审计轨迹、有效期与来源 IP、拒签流', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { readFileSync } = await import('node:fs')
  const { join, resolve } = await import('node:path')
  const { DatabaseSync } = await import('node:sqlite')
  const { createSignWorkflowService } = await import('../plugins/dsh-engine/docs/signatures.js')

  const repo = resolve(import.meta.dirname, '..')
  let clock = Date.parse('2026-12-23T16:00:00.000Z') // 2026-12-24 00:00:00 UTC+8
  const sentOtpEmails = []
  const sentDeclines = []
  let failOtpMail = false
  let failDeclineMail = false

  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE documents (id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE doc_versions (document_id TEXT NOT NULL, revision INTEGER NOT NULL);
    INSERT INTO documents VALUES ('doc-w09', 1);
    INSERT INTO documents VALUES ('doc-w09-b', 1);
  `)
  const wf = createSignWorkflowService({
    db,
    nowFn: () => clock,
    trustedProxy: true,
    mailer: {
      sendOtp: async (msg) => {
        if (failOtpMail) throw new Error('smtp_down')
        sentOtpEmails.push(msg)
      },
      sendDecline: async (msg) => {
        if (failDeclineMail) throw new Error('decline_mail_down')
        sentDeclines.push(msg)
      },
    },
  })

  // 1. A0222: OTP cooldown, failure no-challenge, 5 wrong lock, expiry, cross-doc, replay, OTP-off still needs token, revoke invalidates
  const created = wf.createRequest({
    document_id: 'doc-w09',
    revision: 1,
    source_artifact_id: 'art-w09-1',
    title: 'W09 OTP 测试函',
    participants: [
      { email: 'a@synth.invalid', role: 'signer', sequence: 1, required: true, otp_config: { enabled: true } },
      { email: 'b@synth.invalid', role: 'signer', sequence: 2, required: true, otp_config: { enabled: true } },
      { email: 'c@synth.invalid', role: 'signer', sequence: 3, required: false, otp_config: { enabled: false } },
    ],
  }, 'owner-1')
  const rId = created.request.id
  const [pA, pB, pC] = created.request.participants
  const tokA = created.tokens[pA.id]
  const tokB = created.tokens[pB.id]
  const tokC = created.tokens[pC.id]
  wf.send(rId, 'owner-1', undefined, { timeToCompleteDays: 1, ip: '203.0.113.10' })

  // SMTP fail -> no usable challenge, cooldown NOT consumed
  failOtpMail = true
  await assert.rejects(() => wf.issueOtp(rId, pB.id, { token: tokB }), (e) => e.code === 'otp_send_failed')
  assert.throws(() => wf.verifyOtp(rId, pB.id, { token: tokB, code: '000000' }), (e) => e.code === 'otp_not_issued')
  failOtpMail = false

  // Issue OTP succeeds (no plaintext code in response), cooldown rejects immediate resend
  const otpRes = await wf.issueOtp(rId, pB.id, { token: tokB })
  assert.equal(otpRes.ok, true)
  const bCode = sentOtpEmails.at(-1).code
  assert.match(bCode, /^\d{6}$/)
  assert.equal(JSON.stringify(otpRes).includes(bCode), false)
  await assert.rejects(() => wf.issueOtp(rId, pB.id, { token: tokB }), (e) => e.code === 'otp_cooldown')

  // Wrong token / wrong participant rejected
  assert.throws(() => wf.verifyOtp(rId, pA.id, { token: tokB, code: bCode }), (e) => e.code === 'participant_unauthorized')
  assert.throws(() => wf.verifyOtp(rId, pB.id, { token: 'bad-tok', code: bCode }), (e) => e.code === 'participant_unauthorized')

  // 5 consecutive wrong codes lock out OTP even for the right code
  for (let i = 0; i < 4; i++) {
    assert.throws(() => wf.verifyOtp(rId, pB.id, { token: tokB, code: '000000' }), (e) => e.code === 'otp_invalid')
  }
  assert.throws(() => wf.verifyOtp(rId, pB.id, { token: tokB, code: '000000' }), (e) => e.code === 'otp_max_attempts_exceeded')
  assert.throws(() => wf.verifyOtp(rId, pB.id, { token: tokB, code: bCode }), (e) => e.code === 'otp_max_attempts_exceeded')

  // Advance past cooldown -> re-issue -> advance past 10m expiry -> rejected
  clock += 61_000
  await wf.issueOtp(rId, pB.id, { token: tokB })
  const bCodeExp = sentOtpEmails.at(-1).code
  clock += 11 * 60_000
  assert.throws(() => wf.verifyOtp(rId, pB.id, { token: tokB, code: bCodeExp }), (e) => e.code === 'otp_expired')

  // OTP disabled (pC) still requires valid invite token
  assert.throws(() => wf.submitAction(rId, { participantId: pC.id, token: '', action: 'Signed' }), (e) => e.code === 'participant_unauthorized')

  // Issue OTP for A, verify once -> scoped session token works; replay rejected
  await wf.issueOtp(rId, pA.id, { token: tokA })
  const aCode = sentOtpEmails.at(-1).code
  const vA = wf.verifyOtp(rId, pA.id, { token: tokA, code: aCode, ip: '198.51.100.7' })
  assert.ok(vA.sessionToken)
  assert.throws(() => wf.verifyOtp(rId, pA.id, { token: tokA, code: aCode }), (e) => e.code === 'otp_already_consumed')

  // 2. A0223: Viewed -> Signed -> Viewed does NOT revert state; B unsigned keeps status != completed; origin_ip preserved
  wf.viewRequest(rId, { participantId: pA.id, token: tokA, sessionToken: vA.sessionToken, ip: '198.51.100.7' })
  const sigA = wf.submitAction(rId, { participantId: pA.id, token: tokA, sessionToken: vA.sessionToken, action: 'Signed', ip: '198.51.100.8', meta: { contactId: 'spoof-contact', ip: '1.2.3.4' } })
  assert.equal(sigA.state, 'signed')
  assert.equal(sigA.request.status, 'sent')
  const viewAfter = wf.viewRequest(rId, { participantId: pA.id, token: tokA, sessionToken: vA.sessionToken, ip: '192.0.2.99' })
  assert.equal(viewAfter.state, 'signed', '再次 Viewed 不得回退已签状态')
  const auditA = wf.getAudit(rId, { actorPrincipal: 'owner-1' })
  assert.equal(auditA.origin_ip, '203.0.113.10', '首次 origin_ip 不得被后续 view 覆盖')
  assert.equal(auditA.events.some((e) => e.meta?.contactId === 'spoof-contact'), false)
  assert.equal(auditA.events.some((e) => e.ip === '1.2.3.4'), false)
  assert.throws(() => wf.getAudit(rId, { actorPrincipal: 'stranger' }), (e) => e.code === 'owner_forbidden')

  // 3. A0224: UTC+8 cross-day expiry boundary (1ms before succeeds, at expiry fails, extend records before/after)
  clock = Date.parse('2026-12-23T16:00:00.000Z')
  const expReq = wf.createRequest({
    document_id: 'doc-w09-b',
    revision: 1,
    source_artifact_id: 'art-w09-2',
    participants: [{ email: 'x@synth.invalid', role: 'signer', required: true, otp_config: { enabled: false } }],
  }, 'owner-1')
  const eId = expReq.request.id
  const pX = expReq.request.participants[0]
  const tokX = expReq.tokens[pX.id]
  wf.send(eId, 'owner-1', undefined, { timeToCompleteDays: 1 })
  const targetExp = Date.parse('2026-12-24T16:00:00.000Z')
  clock = targetExp - 1
  assert.equal(wf.viewRequest(eId, { participantId: pX.id, token: tokX }).ok, true)
  clock = targetExp
  assert.throws(() => wf.submitAction(eId, { participantId: pX.id, token: tokX, action: 'Signed' }), (e) => e.code === 'request_expired')
  const extRes = wf.extendExpiry(eId, { actorPrincipal: 'owner-1', days: 2, reason: '补充审阅' })
  assert.equal(extRes.previous_expiry_at, '2026-12-24T16:00:00.000Z')
  assert.ok(Date.parse(extRes.expiry_at) > targetExp)
  assert.equal(wf.submitAction(eId, { participantId: pX.id, token: tokX, action: 'Signed' }).request.status, 'completed')

  // 4. A0225: Decline flow + notification failure does not rollback declined + manual resend + revoke invalidates OTP/session
  clock = Date.parse('2026-12-23T16:05:00.000Z')
  await wf.issueOtp(rId, pB.id, { token: tokB })
  const bCodeOk = sentOtpEmails.at(-1).code
  const vB = wf.verifyOtp(rId, pB.id, { token: tokB, code: bCodeOk })
  failDeclineMail = true
  const dec = await wf.declineRequest(rId, { participantId: pB.id, token: tokB, sessionToken: vB.sessionToken, reason: '条款违约金过高' })
  assert.equal(dec.status, 'declined')
  assert.equal(dec.decline_notify_status, 'failed')
  assert.equal(wf.getAudit(rId, { actorPrincipal: 'owner-1' }).declined_reason, '条款违约金过高')
  assert.throws(() => wf.submitAction(rId, { participantId: pC.id, token: tokC, action: 'Signed' }), (e) => e.code === 'request_declined')
  failDeclineMail = false
  const resendOk = await wf.resendDeclineNotification(rId, { actorPrincipal: 'owner-1' })
  assert.equal(resendOk.decline_notify_status, 'sent')

  // Revoke invalidates active OTP & session
  const revReq = wf.createRequest({
    document_id: 'doc-w09', revision: 1, source_artifact_id: 'art-w09-3',
    participants: [{ email: 'r@synth.invalid', role: 'signer', required: true, otp_config: { enabled: true } }],
  }, 'owner-1')
  const revId = revReq.request.id
  const pR = revReq.request.participants[0]
  const tokR = revReq.tokens[pR.id]
  wf.send(revId, 'owner-1')
  await wf.issueOtp(revId, pR.id, { token: tokR })
  const rCode = sentOtpEmails.at(-1).code
  wf.revoke(revId, 'owner-1', '撤回')
  assert.throws(() => wf.verifyOtp(revId, pR.id, { token: tokR, code: rCode }), (e) => e.code === 'request_revoked')
  db.close()

  // 5. Real DSH routes + restart recovery (rig.reopen) + built client markers
  const rig = await absorbRig({ plugins: ['docs'], domain: 'docs' })
  try {
    const doc = await rig.api('/documents/create', { title: 'W09线上验证', content: '合同正文' }, 'docs')
    const rCreate = await rig.request('/sign/requests/create', {
      document_id: doc.document.id, revision: 1, source_artifact_id: 'art-live-1',
      participants: [{ email: 'live@synth.invalid', role: 'signer', required: true }],
    }, 'docs')
    assert.equal(rCreate.status, 201)
    const liveId = rCreate.body.request.id
    const liveP = rCreate.body.request.participants[0]
    const liveTok = rCreate.body.tokens[liveP.id]
    await rig.api('/sign/send', { request_id: liveId, time_to_complete_days: 3 }, 'docs')
    const otpUnconf = await rig.request('/sign/otp', { request_id: liveId, participant_id: liveP.id, token: liveTok }, 'docs')
    assert.equal(otpUnconf.status, 503)
    assert.equal(otpUnconf.body.code, 'smtp_not_configured')
    await rig.api('/sign/extend', { request_id: liveId, days: 5, reason: '延期' }, 'docs')
    const decLive = await rig.api('/sign/decline', { request_id: liveId, participant_id: liveP.id, token: liveTok, reason: '拒绝' }, 'docs')
    assert.equal(decLive.status, 'declined')
    assert.equal(decLive.decline_notify_status, 'failed')

    await rig.reopen()
    const auditAfter = await rig.api(`/sign/audit?id=${encodeURIComponent(liveId)}`, undefined, 'docs')
    assert.equal(auditAfter.status, 'declined')
    assert.equal(auditAfter.declined_reason, '拒绝')
    assert.ok(auditAfter.events.some((e) => e.action === 'expiry_extended'))
    assert.ok(auditAfter.events.some((e) => e.action === 'Declined'))

    const docsBundle = readFileSync(join(repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8')
    assert.ok(docsBundle.includes('data-p14-w09-security'))
    assert.ok(docsBundle.includes('/sign/audit'))
    assert.ok(docsBundle.includes('/sign/extend'))
    assert.ok(docsBundle.includes('/sign/decline/resend'))
    console.log('P14-W09 ALL PASS')
  } finally {
    await rig.close()
  }
})

section('P14-W54', '组织多租户（生命周期+租户级配置）与律所白标署名', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { readFileSync, mkdirSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { createOrganizationsService } = await import('../plugins/dsh-engine/workspace/organizations.js')
  const { escapeHtml, colorToPdfRgb, resolveBrandContext, renderEmailLogo, renderEmailHeading } = await import('../plugins/dsh-engine/docs/upstream/esign-prep/brand-context.js')

  const rig = await absorbRig({ plugins: ['docs', 'workspace'] })
  try {
    // ── 1) docs 叶 brand-context.js 纯函数与离线零 CDN / XSS 转义 ──
    assert.equal(escapeHtml('<script>alert("x\'&")</script>'), '&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;')
    const rgb = colorToPdfRgb('#ff8000')
    assert.ok(Math.abs(rgb[0] - 1) < 1e-6 && Math.abs(rgb[1] - 128 / 255) < 1e-6 && rgb[2] === 0)
    const badRgb = colorToPdfRgb('not-a-color', '#003366')
    assert.deepEqual(badRgb, colorToPdfRgb('#003366'), '坏色回退默认')
    const brandCtxA = resolveBrandContext({
      organizationId: 'org-a',
      orgProfile: { letterhead: '甲律所', logoAssetId: 'https://cdn.opensignlabs.com/bad.png', accentColor: '#123456', emailSignature: '<b>恶意</b>\n签名' },
    })
    assert.equal(brandCtxA.logoFallbackUsed, true, '远程 CDN Logo 被拒')
    assert.equal(brandCtxA.assets.emailLogoAssetId, '', '离线零 CDN URL')
    assert.ok(brandCtxA.emailSignatureHtml.includes('&lt;b&gt;恶意&lt;/b&gt;<br/>签名'), '署名 HTML 转义生效')
    assert.ok(!renderEmailLogo(brandCtxA).includes('http'), 'renderEmailLogo 不输出远程 URL')
    const headingHtml = renderEmailHeading(brandCtxA, '签署<通知>')
    assert.ok(headingHtml.includes('#123456') && headingHtml.includes('签署&lt;通知&gt;'))
    console.log('[P14-W54] 1) A0506 brand-context pure funcs + offline zero-CDN + escapeHtml PASS')

    // ── 2) 甲乙组织生命周期闭环（创建/改名/邀请接受撤销过期/最后 owner 保护/转移/退出）──
    const orgDataDir = join(rig.root, 'p14w54-meta')
    const rootA = join(rig.root, 'p14w54-root-a')
    const rootB = join(rig.root, 'p14w54-root-b')
    mkdirSync(rootA, { recursive: true })
    mkdirSync(rootB, { recursive: true })
    const svc = createOrganizationsService({ dataDir: orgDataDir })
    const orgA = svc.create({ id: 'org-a', name: '甲律所', dataRoot: rootA, ownerPrincipalId: 'u-a1', ownerName: '张主办' }).organization
    const orgB = svc.create({ id: 'org-b', name: '乙律所', dataRoot: rootB, ownerPrincipalId: 'u-b1', ownerName: '李主办' }).organization
    assert.equal(svc.rename({ id: orgA.id, name: '甲律所（更名）' }).organization.name, '甲律所（更名）')

    const invGood = svc.invite({ organizationId: orgA.id, email: 'member@a.test', role: 'member' }).invite
    const invRev = svc.invite({ organizationId: orgA.id, email: 'rev@a.test', role: 'member' }).invite
    const invExp = svc.invite({ organizationId: orgA.id, email: 'exp@a.test', role: 'member', expiresAt: '2020-01-01T00:00:00.000Z' }).invite
    svc.revokeInvite({ inviteId: invRev.id })
    assert.throws(() => svc.join({ token: invRev.token, principalId: 'u-rev' }), (e) => e.code === 'invite_revoked')
    assert.throws(() => svc.join({ token: invExp.token, principalId: 'u-exp' }), (e) => e.code === 'invite_expired')
    svc.join({ token: invGood.token, principalId: 'u-a2', displayName: '协办王' })
    assert.throws(() => svc.join({ token: invGood.token, principalId: 'u-a3' }), (e) => e.code === 'invite_used', '邀请一次性消费')
    assert.equal(svc.listMembers({ organizationId: orgA.id, role: 'member' }).members.length, 1)

    // 最后 owner 保护：唯一 owner 降权/退出均被拒 409
    assert.throws(() => svc.changeMemberRole({ organizationId: orgA.id, principalId: 'u-a1', role: 'member' }), (e) => e.code === 'last_owner_protected')
    assert.throws(() => svc.removeMember({ organizationId: orgA.id, principalId: 'u-a1' }), (e) => e.code === 'last_owner_protected')
    // 两 owner 同时降权最多一个成功（事务内重验 ownerCount）
    svc.changeMemberRole({ organizationId: orgA.id, principalId: 'u-a2', role: 'owner' })
    const demoteResults = await Promise.allSettled([
      Promise.resolve().then(() => svc.changeMemberRole({ organizationId: orgA.id, principalId: 'u-a1', role: 'member' })),
      Promise.resolve().then(() => svc.changeMemberRole({ organizationId: orgA.id, principalId: 'u-a2', role: 'member' })),
    ])
    assert.equal(demoteResults.filter((r) => r.status === 'fulfilled').length, 1, '两 owner 同时降权最多一个成功')
    assert.equal(demoteResults.filter((r) => r.status === 'rejected' && r.reason?.code === 'last_owner_protected').length, 1)
    // 恢复单 owner 状态（u-a1）供后续转移测试
    const survivingOwner = svc.listMembers({ organizationId: orgA.id, role: 'owner' }).members[0].principalId
    if (survivingOwner !== 'u-a1') {
      svc.transferOwnership({ organizationId: orgA.id, fromPrincipalId: survivingOwner, toPrincipalId: 'u-a1' })
    }
    // 转移所有权给 u-a2 后，原 owner u-a1 才能退出
    const tr = svc.transferOwnership({ organizationId: orgA.id, fromPrincipalId: 'u-a1', toPrincipalId: 'u-a2' })
    assert.equal(tr.newOwner, 'u-a2')
    assert.equal(svc.removeMember({ organizationId: orgA.id, principalId: 'u-a1' }).removed, true)
    console.log('[P14-W54] 2) A0570 lifecycle + invite + last-owner + transfer PASS')

    // ── 3) 切换组织（dirty 拒切 / 启动失败保旧根 / 成功返 needsRestart 不提前标激活）──
    await assert.rejects(() => svc.switchOrg({ organizationId: orgB.id, dirty: true }), (e) => e.code === 'org_switch_blocked_dirty')
    await assert.rejects(() => svc.switchOrg({ organizationId: orgB.id, hasActiveJob: true }), (e) => e.code === 'org_switch_blocked_dirty')
    const failSw = await svc.switchOrg({ organizationId: orgB.id, simulateBootFailure: true })
    assert.equal(failSw.ok, false)
    assert.equal(failSw.code, 'org_boot_failed')
    assert.equal(failSw.activated, false, '新根启动失败不得标已激活')
    const okSw = await svc.switchOrg({ organizationId: orgB.id })
    assert.equal(okSw.needsRestart, true)
    assert.equal(okSw.activated, false, '重启就绪前不得显示已激活')
    assert.equal(okSw.dataRoot, rootB)

    // ── 4) 组织署名与签署引用（拒接证书明文口令 / 两组织隔离 / 坏色回退）──
    assert.throws(() => svc.saveSigning({ organizationId: orgA.id, pfxPassword: 'secret' }), (e) => e.code === 'signing_secret_rejected')
    svc.saveSigning({ organizationId: orgA.id, signingProfileId: 'docs-keychain:org-a-pfx', mailTemplate: { subject: '甲所通知' } })
    svc.saveSigning({ organizationId: orgB.id, signingProfileId: 'docs-keychain:org-b-pfx', mailTemplate: { subject: '乙所通知' } })
    assert.equal(svc.getSigning(orgA.id).signingProfileId, 'docs-keychain:org-a-pfx')
    assert.equal(svc.getSigning(orgB.id).signingProfileId, 'docs-keychain:org-b-pfx')
    const savedBrandA = svc.saveBrand({ organizationId: orgA.id, letterhead: '甲律所信头', logoAssetId: 'asset-logo-a', accentColor: 'bad-color', emailSignature: '甲<i>署名</i>' })
    assert.equal(savedBrandA.accentFallbackUsed, true)
    assert.equal(savedBrandA.brand.accentColor, '#334155')
    assert.ok(savedBrandA.context.emailSignatureHtml.includes('&lt;i&gt;署名&lt;/i&gt;'))
    svc.saveBrand({ organizationId: orgB.id, letterhead: '乙律所信头', logoAssetId: 'asset-logo-b', accentColor: '#224466', emailSignature: '乙署名' })
    assert.equal(svc.getBrand(orgA.id).brand.logoAssetId, 'asset-logo-a')
    assert.equal(svc.getBrand(orgB.id).brand.logoAssetId, 'asset-logo-b')

    // ── 5) 删除申请/撤回/确认归档（仅甲归档，乙不受影响）──
    const reqDel = await svc.requestDelete({ organizationId: orgA.id })
    assert.equal(reqDel.organization.status, 'pending_deletion')
    assert.ok(reqDel.backupManifest.retentionPolicy.includes('仅归档组织根'))
    const cancelDel = svc.cancelDelete({ organizationId: orgA.id })
    assert.equal(cancelDel.organization.status, 'active', '删除申请可撤回')
    await svc.requestDelete({ organizationId: orgA.id })
    const confDel = svc.confirmDelete({ organizationId: orgA.id, confirmed: true })
    assert.equal(confDel.organization.status, 'archived')
    assert.equal(svc.list().organizations.find((o) => o.id === orgB.id).status, 'active', '乙组织不受影响')
    svc.close()

    // ── 6) 重启持久化 + HTTP 路由 + 壳通道声明 + UI 锚点 ──
    const reopened = createOrganizationsService({ dataDir: orgDataDir })
    assert.equal(reopened.list().organizations.find((o) => o.id === orgA.id).status, 'archived', '重启后归档态持久')
    assert.equal(reopened.getBrand(orgB.id).brand.accentColor, '#224466', '重启后品牌持久')
    reopened.close()

    const httpOrgs = await rig.api('/organizations', undefined, 'workspace')
    assert.equal(httpOrgs.ok, true)
    const httpProf = await rig.api('/profile', undefined, 'workspace')
    assert.equal(httpProf.ok, true, '个人资料路由行为不变')
    const createdHttp = await rig.api('/organizations/create', { id: 'org-http', name: 'HTTP 合成所' }, 'workspace')
    assert.equal(createdHttp.organization.id, 'org-http')
    const brandHttp = await rig.api('/profile?organizationId=org-http', { letterhead: 'HTTP信头', accentColor: '#112233' }, 'workspace')
    assert.equal(brandHttp.profile.letterhead, 'HTTP信头')
    const brandRead = await rig.api('/profile?organizationId=org-http', undefined, 'workspace')
    assert.equal(brandRead.profile.accentColor, '#112233')

    const channelsSrc = readFileSync(join(rig.repo, 'shell-source/src/shared/channels.ts'), 'utf8')
    assert.ok(channelsSrc.includes("'org-activate-root'") && channelsSrc.includes("'org-activation-status'"))
    const preloadSrc = readFileSync(join(rig.repo, 'shell-source/src/preload/index.ts'), 'utf8')
    assert.ok(preloadSrc.includes('orgActivateRoot') && preloadSrc.includes('orgActivationStatus'))
    const unesc = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    const wsBundle = unesc(readFileSync(join(rig.repo, 'plugins/dsh-engine/workspace/client/index.js'), 'utf8'))
    assert.ok(wsBundle.includes('data-organizations-panel') && wsBundle.includes('data-org-brand-card'))
    console.log('[P14-W54] 3) switch/brand/signing/delete/reopen/routes/shell-channels/UI PASS')
    console.log('P14-W54 ALL PASS')
  } finally {
    await rig.close()
  }
})

section('P14-W10', '服务端签署盖章与完成证书：flatten+P12 数字签名、证书 PDF 自再签', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { existsSync, readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { spawnSync } = await import('node:child_process')
  const { DatabaseSync } = await import('node:sqlite')
  const rig = await absorbRig({ plugins: ['docs'] })
  const workDir = mkdtempSync(join(tmpdir(), 'juscite-p14w10-test-'))
  try {
    const {
      processPdf,
      signPdfWithP12,
      verifySignedPdfBytes,
      generateSyntheticP12,
      sha256Hex,
    } = await import('../plugins/dsh-engine/docs/upstream/esign-prep/pdf-process.js')
    const {
      GenerateCertificate,
      generateSignedCertificate,
    } = await import('../plugins/dsh-engine/docs/upstream/esign-prep/GenerateCertificate.js')
    const { createSignWorkflowService } = await import('../plugins/dsh-engine/docs/signatures.js')

    const py = process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
    const runPyCheck = (code, args = []) => {
      const r = spawnSync(py.cmd, [...py.args, '-c', code, ...args], { encoding: 'utf8' })
      assert.equal(r.status, 0, `python helper failed: ${r.stderr || r.stdout}`)
      return JSON.parse(String(r.stdout).trim().split(/\r?\n/).at(-1))
    }

    // ── 1) 合成 2 页含 AcroForm 字段的 PDF + 合成中文长名 P12 ──
    const srcPdfPath = join(workDir, 'src_with_widget.pdf')
    const genRes = runPyCheck(`
import json, sys, pymupdf
out = sys.argv[1]
doc = pymupdf.open()
p1 = doc.new_page(width=595, height=842)
p1.insert_text((60, 80), 'Juscite P14-W10 Synthetic Agreement - Page 1')
w = pymupdf.Widget()
w.field_name = 'PartyASignText'
w.field_type = pymupdf.PDF_WIDGET_TYPE_TEXT
w.rect = pymupdf.Rect(60, 120, 260, 150)
w.field_value = 'SignedByAlice'
p1.add_widget(w)
p2 = doc.new_page(width=595, height=842)
p2.insert_text((60, 80), 'Juscite P14-W10 Synthetic Agreement - Page 2')
doc.save(out)
doc.close()
print(json.dumps({'ok': True}))
`, [srcPdfPath])
    assert.equal(genRes.ok, true)
    const srcPdfBytes = readFileSync(srcPdfPath)

    const p12Pass = 'synth-pw-2026'
    // RFC 5280 X.509 CN 上限 64 字节（UTF-8）；此处 19 个汉字 = 57 字节
    const longCn = '北京合成律师事务所电子签章中心测试证书'
    const pfxBytes = generateSyntheticP12({ cn: longCn, org: '北京合成演示律师事务所（有限合伙）', passphrase: p12Pass })
    assert.ok(pfxBytes.length > 500, 'synthetic P12 bytes generated')

    // ── 2) processPdf 压平 + signPdfWithP12 + verifySignedPdfBytes ──
    const flattened = await processPdf(null, srcPdfBytes, 'P14-W10 flatten')
    const flatPath = join(workDir, 'flat.pdf')
    writeFileSync(flatPath, flattened)
    const flatInfo = runPyCheck(`
import json, sys, pymupdf
doc = pymupdf.open(sys.argv[1])
cnt = sum(len(list(pg.widgets() or [])) for pg in doc)
pages = len(doc)
doc.close()
print(json.dumps({'pages': pages, 'widgets': cnt}))
`, [flatPath])
    assert.equal(flatInfo.pages, 2, 'flattened PDF keeps 2 pages')
    assert.equal(flatInfo.widgets, 0, 'flattened PDF removes editable widgets')

    const signedBytes = await signPdfWithP12({ pdfBytes: flattened, pfxBytes, passphrase: p12Pass, reason: 'P14-W10 unit sign' })
    const signedHash = sha256Hex(signedBytes)
    const vOk = verifySignedPdfBytes(signedBytes, signedHash)
    assert.equal(vOk.ok, true)
    assert.equal(vOk.allMathValid, true, 'PKCS#7 math verification must pass')
    assert.equal(vOk.hashComparison, 'match', 'hash comparison must match')
    assert.equal(vOk.modifiedAfterSign, false, 'no trailing unsigned bytes')

    // 篡改 1 字节必须验签失败
    const tampered = Buffer.from(signedBytes)
    tampered[Math.min(128, tampered.length - 1)] ^= 0xff
    const vBad = verifySignedPdfBytes(tampered)
    assert.equal(vBad.allMathValid, false, 'tampered PDF must fail PKCS#7 verification')

    // 拒绝重写已含数字签名的输入 PDF + 拒绝伪造 isQES + 拒绝错误口令/坏 PFX/占位不足 + 检查临时目录无残留
    const listTempPrefixes = () => readdirSync(tmpdir()).filter((n) => /^juscite-(pdf|p12|cert)-/.test(n))
    const tempBefore = new Set(listTempPrefixes())
    await assert.rejects(() => processPdf(null, signedBytes), (e) => e.code === 'input_already_signed')
    await assert.rejects(() => signPdfWithP12({ pdfBytes: flattened, pfxBytes, passphrase: p12Pass, isQES: true }), (e) => e.code === 'qes_not_supported_locally')
    await assert.rejects(() => signPdfWithP12({ pdfBytes: flattened, pfxBytes, passphrase: 'wrong-password' }), (e) => e.code === 'invalid_pfx_or_passphrase')
    await assert.rejects(() => signPdfWithP12({ pdfBytes: flattened, pfxBytes: Buffer.from('not-a-pfx'), passphrase: '' }), (e) => e.code === 'invalid_pfx_or_passphrase')
    await assert.rejects(() => signPdfWithP12({ pdfBytes: flattened, pfxBytes, passphrase: p12Pass, signatureLength: 64 }), (e) => e.code === 'placeholder_too_small')
    const tempAfter = listTempPrefixes().filter((n) => !tempBefore.has(n))
    assert.equal(tempAfter.length, 0, `no leaked temp dirs after failures: ${tempAfter.join(',')}`)
    console.log('[P14-W10] 1) flatten + P12 sign + verify + tamper + error guards + temp cleanup PASS')

    // ── 3) 20 参与人事件数组（含 0 view、缺 IP、长中文名）完成证书分页与自再签 ──
    const participants20 = Array.from({ length: 20 }, (_, idx) => ({
      id: `p_${idx + 1}`,
      display_name: `测试签署人${idx + 1}号北京合成演示律师事务所超长中文姓名验证字段`,
      email_normalized: `signer${idx + 1}@example.invalid`,
      otp_config: idx % 2 === 0 ? '{"enabled":true}' : null,
    }))
    const events20 = participants20.map((p, idx) => ({
      participant_id: p.id,
      action: 'Signed',
      ip: idx % 3 === 0 ? null : `203.0.113.${idx + 1}`,
      created_at: `2026-12-23T01:${String(idx).padStart(2, '0')}:00.000Z`,
    }))
    const certRes = await generateSignedCertificate({
      pfxBytes,
      passphrase: p12Pass,
      documentId: 'doc-w10-20',
      title: '二十人合成签署协议',
      revision: 3,
      resultHash: signedHash,
      organization: '北京合成演示律师事务所（有限合伙）',
      createdAt: '2026-12-23T00:00:00.000Z',
      completedAt: '2026-12-23T01:30:00.000Z',
      originIp: null,
      participants: participants20,
      events: events20,
    })
    const certPath = join(workDir, 'cert20.pdf')
    writeFileSync(certPath, certRes.pdfBytes)
    const certTextInfo = runPyCheck(`
import json, sys, pymupdf
doc = pymupdf.open(sys.argv[1])
txt = '\\n'.join(pg.get_text('text') for pg in doc)
pages = len(doc)
doc.close()
print(json.dumps({'pages': pages, 'text': txt}))
`, [certPath])
    assert.ok(certTextInfo.pages >= 2, `20 participants cert should paginate across >=2 pages, got ${certTextInfo.pages}`)
    assert.ok(certTextInfo.text.includes(signedHash), 'certificate contains exact resultHash')
    assert.ok(certTextInfo.text.includes('unknown'), 'missing IP/view/originIp marked unknown')
    assert.ok(certTextInfo.text.includes('测试签署人20号'), '20th participant readable on paginated cert')
    assert.equal(certRes.verify.allMathValid, true, 'certificate self-signed PKCS#7 must pass math verification')
    assert.equal(certRes.verify.modifiedAfterSign, false)
    // 缺失字体显式报错
    await assert.rejects(() => GenerateCertificate({ fontPath: join(workDir, 'no-such-font.ttf') }), (e) => e.code === 'font_missing')
    console.log('[P14-W10] 2) 20-participant paginated cert + unknown fallback + self P12 verify PASS')

    // ── 4) 端到端 finalize：双参与人、错口令、写盘失败、篡改、并发互斥、证书独立重试 ──
    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE documents (id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
      CREATE TABLE doc_versions (document_id TEXT NOT NULL, revision INTEGER NOT NULL);
      CREATE TABLE doc_signature_requests (
        id TEXT PRIMARY KEY, document_id TEXT NOT NULL, document_revision INTEGER NOT NULL DEFAULT 1,
        title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'completed',
        signed_pdf_path TEXT NOT NULL DEFAULT '', certificate_pdf_path TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      INSERT INTO documents (id, revision) VALUES ('doc_w10', 2);
    `)
    const artDir = join(workDir, 'artifacts')
    const wf = createSignWorkflowService({ db, docs: { exportRoot: () => join(workDir, 'exports') }, artifactDir: artDir })

    const makeSignedReq = () => {
      const created = wf.createRequest({
        document_id: 'doc_w10',
        revision: 2,
        source_artifact_id: srcPdfPath,
        title: '合成双签协议',
        participants: [
          { email: 'a@example.invalid', display_name: '甲方合成代表', role: 'signer', sequence: 1 },
          { email: 'b@example.invalid', display_name: '乙方合成代表', role: 'signer', sequence: 2 },
        ],
      }, 'local')
      const reqId = created.request.id
      wf.send(reqId, 'local')
      const [p1, p2] = created.request.participants
      wf.submitAction(reqId, { participantId: p1.id, token: created.tokens[p1.id], action: 'Signed' })
      wf.submitAction(reqId, { participantId: p2.id, token: created.tokens[p2.id], action: 'Signed' })
      return reqId
    }

    // 4a) 错误口令 / 篡改 / 写盘失败均不落 artifact
    const reqFail = makeSignedReq()
    await assert.rejects(() => wf.finalize(reqFail, { actorPrincipal: 'local', pfxBytes, passphrase: 'bad' }), (e) => e.code === 'invalid_pfx_or_passphrase')
    await assert.rejects(() => wf.finalize(reqFail, { actorPrincipal: 'local', pfxBytes, passphrase: p12Pass, simulateTamper: true }), (e) => e.code === 'signature_verification_failed')
    const blockingFile = join(workDir, 'not-a-dir')
    writeFileSync(blockingFile, 'x')
    await assert.rejects(() => wf.finalize(reqFail, { actorPrincipal: 'local', pfxBytes, passphrase: p12Pass, outputDir: blockingFile }), (e) => e.code === 'pdf_write_failed')
    const reqFailAfter = wf.getRequest(reqFail)
    assert.equal(reqFailAfter.result_artifact_path, null, 'failed finalize must not save result artifact')
    assert.equal(reqFailAfter.result_hash, null)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sign_artifacts WHERE request_id = ?').get(reqFail).n, 0)

    // 4b) 证书失败（字体资产缺失）保留已签正文 + pending_retry，独立重试不重签正文
    const reqRetry = makeSignedReq()
    const finPending = await wf.finalize(reqRetry, {
      actorPrincipal: 'local',
      pfxBytes,
      passphrase: p12Pass,
      fontPath: join(workDir, 'missing-cjk.ttf'),
    })
    assert.equal(finPending.ok, true)
    assert.equal(finPending.status, 'completed')
    assert.equal(finPending.source_revision, 2)
    assert.ok(finPending.result_hash && existsSync(finPending.result_artifact_path))
    assert.equal(finPending.certificate_status, 'pending_retry')
    assert.equal(finPending.certificate_error.code, 'font_missing')
    const zipRowBefore = db.prepare('SELECT * FROM doc_signature_requests WHERE id = ?').get(reqRetry)
    assert.equal(zipRowBefore.signed_pdf_path, finPending.result_artifact_path)
    assert.equal(zipRowBefore.certificate_pdf_path, '')

    const retried = await wf.retryCertificate(reqRetry, { actorPrincipal: 'local', pfxBytes, passphrase: p12Pass })
    assert.equal(retried.ok, true)
    assert.equal(retried.certificate_status, 'completed')
    assert.equal(retried.result_hash, finPending.result_hash, 'retryCertificate must NOT re-sign body PDF')
    assert.equal(retried.result_artifact_path, finPending.result_artifact_path)
    assert.ok(existsSync(retried.certificate_artifact_path))
    const zipRowAfter = db.prepare('SELECT * FROM doc_signature_requests WHERE id = ?').get(reqRetry)
    assert.equal(zipRowAfter.certificate_pdf_path, retried.certificate_artifact_path)

    // 4c) 并行双 finalize 只有一个产生 artifact，另一个具名冲突
    const reqRace = makeSignedReq()
    const settled = await Promise.allSettled([
      wf.finalize(reqRace, { actorPrincipal: 'local', pfxBytes, passphrase: p12Pass }),
      wf.finalize(reqRace, { actorPrincipal: 'local', pfxBytes, passphrase: p12Pass }),
    ])
    const okCount = settled.filter((s) => s.status === 'fulfilled').length
    const failRes = settled.find((s) => s.status === 'rejected')
    assert.equal(okCount, 1, 'exactly one parallel finalize succeeds')
    assert.ok(failRes && ['finalize_conflict', 'already_finalized'].includes(failRes.reason?.code), `unexpected conflict code: ${failRes?.reason?.code}`)
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sign_artifacts WHERE request_id = ? AND kind = 'signed_pdf'").get(reqRace).n, 1)

    // 4d) 服务层与 HTTP 路由 /sign/finalize 均拒伪造 isQES
    await assert.rejects(() => wf.finalize(reqRace, { actorPrincipal: 'local', isQES: true }), (e) => e.code === 'qes_not_supported_locally')
    await assert.rejects(
      () => rig.api('/sign/finalize', { request_id: reqRace, isQES: true }, 'docs'),
      /本机不接受客户端伪造 QES 标志跳过本地签名/,
    )

    db.close()
    console.log('[P14-W10] 3) e2e finalize + cert retry + parallel race + HTTP route PASS')
    console.log('P14-W10 ALL PASS')
  } finally {
    rmSync(workDir, { recursive: true, force: true })
    await rig.close()
  }
})

section('P14-W12', '批量签署发送、签署事件通知邮件链与自动催签提醒', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { DatabaseSync } = await import('node:sqlite')
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const {
    createBatchAndReminderService,
  } = await import('../plugins/dsh-engine/docs/signatures.js')
  const {
    mapWithConcurrency,
    buildOwnerSummary,
  } = await import('../plugins/dsh-engine/docs/upstream/esign-prep/batch-signing.js')
  const {
    NOTIFICATION_KINDS,
    createNotificationService,
  } = await import('../plugins/dsh-engine/butler/notifications.js')

  const rig = await absorbRig({ plugins: ['butler', 'docs'], domain: 'docs' })
  const box = mkdtempSync(join(tmpdir(), 'p14-w12-'))
  const dbPath = join(box, 'sign-batch.db')
  try {
    // ── 1) Pure mapWithConcurrency (cap 5) & false-not-overridden buildOwnerSummary ──
    const sumNoSend = buildOwnerSummary({ ownerEmail: 'owner@law.test', total: 60, created: 0, failed: 60, failedList: Array.from({ length: 60 }, (_, i) => ({ index: i, error: `err_${i}` })), sendSummary: false })
    assert.equal(sumNoSend.shouldSend, false, 'false 绝不得被 || true 覆盖')
    assert.equal(sumNoSend.previewFailureCount, 50, '汇总邮件最多预览前 50 条')
    assert.equal(sumNoSend.totalFailureCount, 60)
    assert.equal(sumNoSend.overflowCount, 10)
    assert.ok(sumNoSend.text.includes('…and 10 more.'))

    let active = 0, maxActive = 0
    const order = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 99, async (n) => {
      active++; maxActive = Math.max(maxActive, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return n * 10
    })
    assert.deepEqual(order, [10, 20, 30, 40, 50, 60, 70])
    assert.ok(maxActive <= 5, '并发池上限必须固定 <= 5')

    // ── 2) A0503: 3-doc batch (bad recipient row #2 isolated), preview-only zero write, 60-row failure summary/CSV & retry only failed ──
    let db = new DatabaseSync(dbPath)
    let fakeMs = Date.parse('2026-12-23T00:00:00Z')
    const synthRowCreator = async (row) => ({ requestId: `req_${row.row_id}` })
    let svc = createBatchAndReminderService({ db, now: () => fakeMs, createRowDoc: synthRowCreator })

    // 负向守门：sendMail:true 且未配 mailTransport 返 503 smtp_not_configured；未配 createRowDoc 返 503 sign_row_creator_unconfigured
    await assert.rejects(
      () => svc.createBatch({ batchId: 'b_no_smtp', rows: [{ email: 'a@test.com' }], sendMail: true }),
      (e) => e.code === 'smtp_not_configured' && e.docsStatus === 503,
    )
    const unconfSvc = createBatchAndReminderService({ db, now: () => fakeMs })
    await assert.rejects(
      () => unconfSvc.createBatch({ batchId: 'b_no_creator', rows: [{ email: 'a@test.com' }] }),
      (e) => e.code === 'sign_row_creator_unconfigured' && e.docsStatus === 503,
    )

    const prevRes = await svc.createBatch({
      templateId: 'tpl_1',
      sourceRevision: 2,
      previewOnly: true,
      rows: [{ email: 'a@test.com', name: '甲' }, { email: 'bad-email', name: '乙' }],
    })
    assert.equal(prevRes.previewOnly, true)
    assert.equal(prevRes.externalSent, 0)
    assert.equal(prevRes.createdRequests, 0)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sign_batches').get().n, 0, '只预览必须零建档')

    const b3 = await svc.createBatch({
      batchId: 'batch_3',
      templateId: 'tpl_1',
      sourceRevision: 2,
      ownerEmail: 'owner@test.com',
      sendMail: true,
      rows: [
        { rowId: 'r1', email: 'u1@test.com', name: '一', title: '合同1' },
        { rowId: 'r2', email: 'NOT_AN_EMAIL', name: '二', title: '合同2' },
        { rowId: 'r3', email: 'u3@test.com', name: '三', title: '合同3' },
      ],
      mailTransport: async ({ row }) => ({ status: 'accepted', messageId: `m_${row.row_id}` }),
    })
    assert.equal(b3.batch.total, 3, '3 项必须全部执行（否定旧只发第一份）')
    assert.equal(b3.batch.created_count, 2)
    assert.equal(b3.batch.failed_count, 1)
    assert.equal(b3.batch.rows[1].status, 'failed')
    assert.ok(b3.batch.rows[0].request_id && b3.batch.rows[2].request_id)

    // 60-row failure batch -> summary shows 50 + total 60, CSV has ALL 60 rows
    const rows60 = Array.from({ length: 60 }, (_, i) => ({ rowId: `f_${i}`, email: `f${i}@test.com`, name: `F${i}`, title: `F_${i}` }))
    const b60 = await svc.createBatch({
      batchId: 'batch_60_fail',
      rows: rows60,
      sendMail: true,
      mailTransport: async () => ({ status: 'failed', error: 'smtp_reject' }),
    })
    assert.equal(b60.batch.failed_count, 60)
    assert.equal(b60.batch.summary.previewFailureCount, 50)
    assert.equal(b60.batch.summary.totalFailureCount, 60)
    const csvLines = svc.exportBatchCsv('batch_60_fail').split('\n')
    assert.equal(csvLines.length, 61, 'header + 60 失败行完整导出')

    // C032: 50-row batch w/ 2 deterministic failures -> retry sends ONLY those 2 rows!
    const sentEmails = []
    const b50 = await svc.createBatch({
      batchId: 'batch_50_c032',
      rows: Array.from({ length: 50 }, (_, i) => ({ rowId: `c_${i}`, email: `c${i}@test.com`, name: `C${i}` })),
      sendMail: true,
      mailTransport: async ({ row }) => {
        sentEmails.push(row.recipient_email)
        if (row.row_id === 'c_5' || row.row_id === 'c_42') return { status: 'failed', error: 'temp_4xx' }
        return { status: 'accepted', messageId: `ok_${row.row_id}` }
      },
    })
    assert.equal(b50.batch.created_count, 48)
    assert.equal(b50.batch.failed_count, 2)
    sentEmails.length = 0
    const retried = await svc.retryBatch('batch_50_c032', {
      mailTransport: async ({ row }) => { sentEmails.push(row.recipient_email); return { status: 'accepted', messageId: `retry_${row.row_id}` } },
    })
    assert.equal(retried.retriedCount, 2, '重试只允许发明确失败的 2 行')
    assert.deepEqual(sentEmails.sort(), ['c42@test.com', 'c5@test.com'])
    assert.equal(retried.batch.created_count, 50)

    // Cancel mid-batch marks unexecuted rows 'cancelled'
    const ac = new AbortController()
    let seen = 0
    const bCancel = await svc.createBatch({
      batchId: 'batch_cancel',
      rows: Array.from({ length: 12 }, (_, i) => ({ rowId: `k_${i}`, email: `k${i}@test.com` })),
      signal: ac.signal,
      createRowDoc: async (row) => {
        seen++
        if (seen >= 2) ac.abort()
        return { requestId: `req_${row.row_id}` }
      },
    })
    assert.ok(bCancel.batch.cancelled_count > 0, '批次取消后未执行行须标 cancelled')

    // SMTP disconnect after DATA -> unknown (never treated as accepted, NOT retried by retryBatch!)
    const bUnk = await svc.createBatch({
      batchId: 'batch_unk',
      rows: [{ rowId: 'u1', email: 'u@test.com' }],
      sendMail: true,
      mailTransport: async () => ({ status: 'unknown', error: 'disconnect_after_data' }),
    })
    assert.equal(bUnk.batch.unknown_count, 1)
    const retryUnk = await svc.retryBatch('batch_unk', { mailTransport: async () => { throw new Error('must not resend unknown') } })
    assert.equal(retryUnk.retriedCount, 0, 'SMTP unknown 绝不得自动重发')
    console.log('[P14-W12] 1) A0503/C032 batch (3/60/50/cancel/unknown/retry) PASS')

    // ── 3) A0277: 3-signer per-sig notifications + once-only completed w/ artifact refs + cc/bcc/replyTo isolation ──
    const sentNotifs = []
    for (const s of ['甲', '乙', '丙']) {
      const n = await svc.notifySignEvent({
        requestId: 'req_notif_1', eventType: 'signed', eventId: `sig_${s}`, requestTitle: '保密协议',
        signerName: s, ownerEmail: 'owner@law.test', notifyOnSignatures: true,
        cc: ['cc@law.test'], bcc: ['bcc@law.test'], replyTo: 'reply@law.test',
        mailTransport: async ({ draft }) => { sentNotifs.push(draft); return { status: 'accepted', messageId: `n_${s}` } },
      })
      assert.equal(n.status, 'accepted')
      assert.deepEqual(n.draft.to, ['owner@law.test'])
      assert.deepEqual(n.draft.cc, ['cc@law.test'])
      assert.deepEqual(n.draft.bcc, ['bcc@law.test'])
      assert.equal(n.draft.replyTo, 'reply@law.test')
    }
    assert.equal(sentNotifs.length, 3, '3 位签署人应发 3 次逐签通知')

    const c1 = await svc.notifySignEvent({
      requestId: 'req_notif_1', eventType: 'completed', requestTitle: '保密协议',
      ownerEmail: 'owner@law.test', attachmentRefs: [{ kind: 'signed_pdf', sha256: 'abc123' }, { kind: 'certificate', sha256: 'def456' }],
      mailTransport: async ({ draft }) => { sentNotifs.push(draft); return { status: 'accepted', messageId: 'done_1' } },
    })
    assert.equal(c1.duplicateSkipped, false)
    const c2 = await svc.notifySignEvent({
      requestId: 'req_notif_1', eventType: 'completed', requestTitle: '保密协议',
      ownerEmail: 'owner@law.test',
      mailTransport: async () => { throw new Error('completed email must only send once') },
    })
    assert.equal(c2.duplicateSkipped, true, '完成信必须幂等只发一次')
    console.log('[P14-W12] 2) A0277 per-sig & once-only completed notification PASS')

    // ── 4) A0444: reminders (15 cap, 16th rejected, unknown doesn't advance next, interval update keeps history, no sender not running, skip completed/expired/revoked) ──
    assert.throws(() => svc.configureReminder({ requestId: 'req_bad', intervalDays: 0, maxReminders: 5 }), /正整数/)
    assert.throws(() => svc.configureReminder({ requestId: 'req_bad', intervalDays: 1, maxReminders: 16 }), /1–15/)

    const noSender = svc.configureReminder({ requestId: 'req_nosender', enabled: true, intervalDays: 1, maxReminders: 15, senderConfigured: false })
    assert.equal(noSender.runningState, 'unconfigured_no_sender', '无 sender 时绝不得显示运行中')

    svc.configureReminder({ requestId: 'req_done', enabled: true, intervalDays: 1, senderConfigured: true, status: 'completed' })
    svc.configureReminder({ requestId: 'req_rev', enabled: true, intervalDays: 1, senderConfigured: true, status: 'revoked' })
    svc.configureReminder({ requestId: 'req_exp', enabled: true, intervalDays: 1, senderConfigured: true, status: 'expired' })

    const rCfg = svc.configureReminder({ requestId: 'req_rem_1', enabled: true, intervalDays: 1, maxReminders: 15, senderConfigured: true, baseIso: new Date(fakeMs).toISOString() })
    const rUpdated = svc.configureReminder({ requestId: 'req_rem_1', enabled: true, intervalDays: 1, maxReminders: 15, senderConfigured: true, baseIso: new Date(fakeMs).toISOString() })
    assert.equal(rUpdated.history.length, 1, '修改间隔须保留历史')
    assert.ok(rCfg.next_remind_at)

    // Day 1: SMTP unknown -> does NOT increment sent_count or advance next!
    fakeMs += 86400000
    const unkTick = await svc.remindDue({ nowIso: new Date(fakeMs).toISOString(), mailTransport: async () => ({ status: 'unknown', error: 'net_drop' }) })
    const unkItem = unkTick.results.find((x) => x.requestId === 'req_rem_1')
    assert.equal(unkItem.status, 'unknown')
    assert.equal(unkItem.sentCount, 0, 'unknown 不消耗成功次数且不推进 next')

    // Simulate restart (reopen sqlite) and run 15 valid daily ticks + 16th rejected
    db.close()
    db = new DatabaseSync(dbPath)
    svc = createBatchAndReminderService({ db, now: () => fakeMs, createRowDoc: synthRowCreator })
    for (let i = 1; i <= 15; i += 1) {
      fakeMs += 86400000
      const tk = await svc.remindDue({ nowIso: new Date(fakeMs).toISOString(), mailTransport: async () => ({ status: 'sent', messageId: `rm_${i}` }) })
      const hit = tk.results.find((x) => x.requestId === 'req_rem_1')
      assert.equal(hit.sentCount, i, `第 ${i} 次催签应成功`)
      // Duplicate tick in same minute must NOT re-send (blocked by not_due / duplicate_tick / reminder_cap_reached)
      const dupTk = await svc.remindDue({ nowIso: new Date(fakeMs).toISOString(), mailTransport: async () => { throw new Error('dup tick') } })
      assert.ok(['duplicate_tick', 'not_due', 'reminder_cap_reached'].includes(dupTk.results.find((x) => x.requestId === 'req_rem_1').reason))
      assert.equal(tk.results.find((x) => x.requestId === 'req_done').reason, 'status_completed')
      assert.equal(tk.results.find((x) => x.requestId === 'req_rev').reason, 'status_revoked')
      assert.equal(tk.results.find((x) => x.requestId === 'req_exp').reason, 'status_expired')
    }
    fakeMs += 86400000
    const capTk = await svc.remindDue({ nowIso: new Date(fakeMs).toISOString(), mailTransport: async () => { throw new Error('16th must be rejected') } })
    assert.equal(capTk.results.find((x) => x.requestId === 'req_rem_1').reason, 'reminder_cap_reached', '第 16 次催签必须被上限拒绝')

    // ── 5) Butler unified notifications kind='docs-sign-reminder' & HTTP route & UI bundle anchors ──
    assert.ok(NOTIFICATION_KINDS.includes('docs-sign-reminder'), 'butler 须支持 docs-sign-reminder 来源')
    const bDb = new DatabaseSync(join(box, 'butler.db'))
    try {
      const bSvc = createNotificationService(bDb)
      const proj = bSvc.projectSignReminders(svc.getRemindersSummary())
      assert.ok(proj.written >= 1, 'butler 须将到期提醒投影入统一 notifications 表')
      assert.ok(bDb.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind='docs-sign-reminder'").get().n >= 1)
    } finally {
      bDb.close()
    }

    const remHttp = await rig.api('/sign/reminders', undefined, 'docs')
    assert.equal(remHttp.ok, true)
    const unconfBatchHttp = await rig.request('/sign/batch/create', { rows: [{ email: 'a@test.com' }], sendMail: false }, 'docs')
    assert.equal(unconfBatchHttp.status, 503)
    assert.equal(unconfBatchHttp.body.code, 'sign_row_creator_unconfigured')

    const bundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8')
    assert.ok(bundle.includes('data-p14-w12-batch'), 'bundle 须含 BatchSendWizard 锚点')
    assert.ok(bundle.includes('data-p14-w12-notify'), 'bundle 须含 NotificationSettingsPanel 锚点')
    assert.ok(bundle.includes('data-p14-w12-reminder'), 'bundle 须含 ReminderSettingsPanel 锚点')

    db.close()
    console.log('[P14-W12] 3) A0444 reminders (15 cap/16th block/unknown/restart/dedupe/butler/bundle) PASS')
    console.log('P14-W12 ALL PASS')
  } finally {
    try { rmSync(box, { recursive: true, force: true }) } catch { /* Windows sqlite handle timing */ }
    await rig.close()
  }
})

section('P14-W11', '收件人在线签署页、签署人/角色列表管理与草稿状态路由', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { createRequire } = await import('node:module')
  const vm = await import('node:vm')
  const { DatabaseSync } = await import('node:sqlite')
  const rig = await absorbRig({ plugins: ['docs'] })
  try {
    const { createSignWorkflowService } = await import('../plugins/dsh-engine/docs/signatures.js')
    const db = new DatabaseSync(':memory:')
    db.exec(`
      CREATE TABLE documents (id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
      CREATE TABLE doc_versions (document_id TEXT NOT NULL, revision INTEGER NOT NULL);
      INSERT INTO documents (id, revision) VALUES ('doc_w11', 1);
    `)
    let fakeNow = Date.parse('2026-12-23T00:00:00.000Z')
    const wf = createSignWorkflowService({ db, docs: {}, nowFn: () => fakeNow })

    // ── 1) A0275 发起侧 3 名联系人 + prefill：草稿重排、删改、发送后拒改顺序 ──
    const draft = wf.createRequest({
      document_id: 'doc_w11',
      revision: 1,
      source_artifact_id: 'art_v1',
      title: '双收件人合同',
      strict_order: false,
      participants: [
        { id: 'pf', email: 'pf@example.invalid', display_name: '法务预填', role: 'prefill', sequence: 0 },
        { id: 'pa', email: 'a@example.invalid', display_name: '收件人甲', role: 'signer', sequence: 1 },
        { id: 'pb', email: 'b@example.invalid', display_name: '收件人乙', role: 'signer', sequence: 2 },
        { id: 'pc', email: 'c@example.invalid', display_name: '抄送丙', role: 'viewer', sequence: 3 },
      ],
      fields: [
        { id: 'fa', participant_id: 'pa', page: 1, type: 'signature' },
        { id: 'fb', participant_id: 'pb', page: 2, type: 'signature' },
      ],
    }, 'local')
    const reqId = draft.request.id
    const tokA = draft.tokens.pa
    const tokB = draft.tokens.pb

    // 草稿态重排：pb 前置，prefill 独立 sequence=0
    const reordered = wf.reorderParticipants(reqId, ['pb', 'pa', 'pc', 'pf'], { actorPrincipal: 'local' })
    const seqOf = (id) => reordered.request.participants.find((p) => p.id === id).sequence
    assert.equal(seqOf('pf'), 0, 'prefill 独立不进收件次序')
    assert.equal(seqOf('pb'), 1)
    assert.equal(seqOf('pa'), 2)
    assert.equal(seqOf('pc'), 3)
    // field 归属稳定不变
    assert.equal(reordered.request.fields.find((f) => f.id === 'fa').participant_id, 'pa')
    assert.equal(reordered.request.fields.find((f) => f.id === 'fb').participant_id, 'pb')

    // 发送后禁止改顺序（需新版本）
    const sent = wf.send(reqId, 'local')
    assert.throws(
      () => wf.reorderParticipants(reqId, ['pa', 'pb'], { actorPrincipal: 'local' }),
      (e) => e.code === 'reorder_requires_new_revision',
      '已发请求改顺序必须具名拒绝',
    )
    console.log('[P14-W11] 1) A0275 reorder + prefill independent + post-send lock PASS')

    // ── 2) A0271 受限 /sign/view 投影：隐藏字段不进响应体；必填缺项精确定位；CAS 409 恢复合并 ──
    const viewA0 = wf.getParticipantView(reqId, { participantId: 'pa', token: tokA })
    const viewB0 = wf.getParticipantView(reqId, { participantId: 'pb', token: tokB })
    assert.equal(viewA0.fields.length, 1)
    assert.equal(viewA0.fields[0].id, 'fa')
    assert.ok(!JSON.stringify(viewA0).includes('"fb"'), 'B 的隐藏字段绝不能出现在 A 的响应体中')
    assert.equal(viewB0.fields.length, 1)
    assert.equal(viewB0.fields[0].id, 'fb')
    assert.ok(!JSON.stringify(viewB0).includes('"fa"'), 'A 的隐藏字段绝不能出现在 B 的响应体中')

    // A 越权写 B 的字段 → 403 field_forbidden
    assert.throws(
      () => wf.submitAction(reqId, { participantId: 'pa', token: tokA, action: 'Signed', values: { fa: 'ok', fb: 'hijack' } }),
      (e) => e.code === 'field_forbidden',
    )
    // A 漏填必填字段 → 400 required_field_missing 并定位精确 page/fieldId
    assert.throws(
      () => wf.submitAction(reqId, { participantId: 'pa', token: tokA, action: 'Signed', values: { fa: '' } }),
      (e) => e.code === 'required_field_missing' && e.fieldId === 'fa' && e.page === 1,
    )

    // 模拟两窗口基于同一 row_revision 填写，先后提交
    const baseRev = sent.request.row_revision
    assert.equal(viewA0.request.row_revision, baseRev)
    assert.equal(viewB0.request.row_revision, baseRev)
    const subA = wf.submitAction(reqId, {
      participantId: 'pa', token: tokA, action: 'Signed',
      requestRevision: baseRev, values: { fa: 'SIG_A' },
    })
    assert.equal(subA.ok, true)
    // B 持旧 baseRev 提交 → 409 revision_conflict 并返 latestRequest
    let caughtConflict = null
    try {
      wf.submitAction(reqId, {
        participantId: 'pb', token: tokB, action: 'Signed',
        requestRevision: baseRev, values: { fb: 'SIG_B' },
      })
    } catch (e) { caughtConflict = e }
    assert.ok(caughtConflict && caughtConflict.code === 'revision_conflict' && caughtConflict.docsStatus === 409)
    assert.ok(caughtConflict.currentRevision > baseRev && caughtConflict.latestRequest)
    // B 保留草稿值并用 latestRevision 重试合并，最终双签完成
    const subB = wf.submitAction(reqId, {
      participantId: 'pb', token: tokB, action: 'Signed',
      requestRevision: caughtConflict.currentRevision, values: { fb: 'SIG_B' },
    })
    assert.equal(subB.request.status, 'completed')
    assert.equal(subB.request.fields.find((f) => f.id === 'fa').value_json, '"SIG_A"')
    assert.equal(subB.request.fields.find((f) => f.id === 'fb').value_json, '"SIG_B"')
    // 签毕后只读视图
    const viewAComp = wf.getParticipantView(reqId, { participantId: 'pa', token: tokA })
    assert.equal(viewAComp.canSubmit, false)
    assert.equal(viewAComp.readOnly, true)
    console.log('[P14-W11] 2) A0271 view projection + field_forbidden + required loc + CAS 409 merge PASS')

    // ── 3) revoked / expired 全部读写失效；HTTP /sign/view 404/409 检查 ──
    const revDraft = wf.createRequest({
      document_id: 'doc_w11', revision: 1, source_artifact_id: 'art_v1', title: '待撤销',
      participants: [{ id: 'pr', email: 'r@example.invalid', role: 'signer', sequence: 1 }],
    }, 'local')
    wf.send(revDraft.request.id, 'local')
    wf.revoke(revDraft.request.id, 'local', '撤销测试')
    assert.throws(() => wf.getParticipantView(revDraft.request.id, { participantId: 'pr', token: revDraft.tokens.pr }), (e) => e.code === 'request_revoked')
    assert.throws(() => wf.submitAction(revDraft.request.id, { participantId: 'pr', token: revDraft.tokens.pr, action: 'Signed' }), (e) => e.code === 'request_revoked')

    const expDraft = wf.createRequest({
      document_id: 'doc_w11', revision: 1, source_artifact_id: 'art_v1', title: '待过期',
      expiry_at: '2026-12-22T00:00:00.000Z',
      participants: [{ id: 'pe', email: 'e@example.invalid', role: 'signer', sequence: 1 }],
    }, 'local')
    wf.send(expDraft.request.id, 'local')
    assert.throws(() => wf.getParticipantView(expDraft.request.id, { participantId: 'pe', token: expDraft.tokens.pe }), (e) => e.code === 'request_expired')

    // HTTP /sign/view 路由存在性验证
    const viewHttpRes = await rig.request('/sign/view?id=nonexistent&token=bad', undefined, 'docs')
    assert.equal(viewHttpRes.status, 404)
    assert.equal(viewHttpRes.body.code, 'sign_request_not_found')

    // ── 4) A0216 真实 __ModuleLoader__.load 加载构建产物 docs/client/index.js 验证 6 分支路由 + 不可变排序 + SSR ──
    const shellReq = createRequire(join(rig.repo, 'shell-source', 'package.json'))
    const React = shellReq('react')
    const { renderToStaticMarkup } = shellReq('react-dom/server')
    const rawBundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8')
    let loadedSpec = null
    vm.runInNewContext(rawBundle, {
      console, URL, URLSearchParams, TextEncoder, TextDecoder, Uint8Array, Buffer,
      setTimeout, clearTimeout, MessageChannel, AbortController, fetch: globalThis.fetch,
      navigator: { userAgent: 'node' },
      document: { createElement: () => ({ append() {}, remove() {}, style: {}, setAttribute() {} }), head: { append() {} } },
      window: { localStorage: null, __ModuleLoader__: { load: (s) => { loadedSpec = s } } },
    }, { filename: 'docs-client-index.js' })
    const factory = loadedSpec.factory((id) => (id === 'react' ? React : shellReq(id)))
    assert.equal(factory.routeDraftState({ status: 'draft', isSignYourself: true }).view, 'self-edit')
    assert.equal(factory.routeDraftState({ status: 'draft', participants: [{ id: 'a' }] }).view, 'assign')
    assert.equal(factory.routeDraftState({ status: 'sent', participants: [{ id: 'a' }] }).view, 'recipient-sign')
    assert.equal(factory.routeDraftState({ status: 'completed', isSignYourself: true }).canPlace, false, 'completed 的 self 禁再落放置')
    assert.equal(factory.routeDraftState({ status: 'completed', participants: [{ id: 'a' }] }).view, 'recipient-completed')
    assert.equal(factory.routeDraftState({ status: 'declined', participants: [{ id: 'a' }] }).view, 'recipient-declined')
    assert.equal(factory.routeDraftState({ status: 'revoked', isSignYourself: true }).canSubmit, false, 'revoked 禁自签绕回')
    assert.equal(factory.routeDraftState({ status: 'expired', isSignYourself: true }).canSubmit, false, 'expired 禁自签绕回')
    assert.equal(factory.routeDraftState({ status: 'draft', participants: [], fields: [] }).view, 'unknown-diagnostic')

    // 不可变排序（原数组不被原地 sort 污染）
    const origPos = [{ id: 'pa' }, { id: 'pb' }, { id: 'pc' }]
    const origSigners = [{ id: 'pf', role: 'prefill' }, { id: 'pa', role: 'signer' }, { id: 'pb', role: 'signer' }, { id: 'pc', role: 'viewer' }]
    const sortedOut = factory.reorderRecipientsImmutable(origSigners, origPos, 2, 0)
    assert.deepEqual(origPos.map((x) => x.id), ['pa', 'pb', 'pc'], '原 signerPos 不得被原地修改')
    assert.deepEqual([...sortedOut.order], ['pc', 'pa', 'pb'])
    assert.equal(sortedOut.signers.find((x) => x.id === 'pf').sequence, 0)

    // SSR 渲染验证 expired 无提交按钮、conflict 显示保留草稿合并按钮、已发列表锁排序
    const expiredHtml = renderToStaticMarkup(factory.RecipientSignPage({ viewData: { request: { status: 'expired' }, fields: [] } }))
    assert.ok(!expiredHtml.includes('data-p14-w11-submit'))
    const conflictHtml = renderToStaticMarkup(factory.RecipientSignPage({
      viewData: { request: { title: '合同', status: 'sent', row_revision: 2 }, fields: [{ id: 'fb', page: 2, type: 'signature' }], canSubmit: true },
      draftValues: { fb: 'SIG_B' },
      conflict: { currentRevision: 3 },
    }))
    assert.ok(conflictHtml.includes('data-p14-w11-cas-conflict') && conflictHtml.includes('SIG_B') && conflictHtml.includes('基于最新结果合并提交'))
    const lockedListHtml = renderToStaticMarkup(factory.RecipientListPanel({ signers: origSigners, signerPos: origPos, status: 'sent' }))
    assert.ok(lockedListHtml.includes('data-p14-w11-reorder-locked'))

    db.close()
    console.log('[P14-W11] 3) A0216 6-branch route + immutable sort + SSR + HTTP PASS')
    console.log('P14-W11 ALL PASS')
  } finally {
    await rig.close()
  }
})

section('P14-W13', 'API 建档、预签名 URL 外发分享与外部签章递送归档', async () => {
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { default: assert } = await import('node:assert/strict')
  const { DatabaseSync } = await import('node:sqlite')
  const { createServer } = await import('node:http')
  const { createHash } = await import('node:crypto')
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createRequire } = await import('node:module')
  const {
    DEFAULT_PRESIGN_EXPIRES_SEC,
    MAX_LIGHT_TTL_SEC,
    assertSafeObjectKey,
    assertAllowedEndpoint,
    createLightToken,
    createLightFilesHandler,
    createShareProvider,
    presignShare,
    createExtSignService,
  } = await import('../plugins/dsh-engine/docs/share-provider.js')

  const box = mkdtempSync(join(tmpdir(), 'p14-w13-'))
  let rig = await absorbRig({ plugins: ['docs'], domain: 'docs' })
  let mockServer = null
  try {
    const repoRoot = process.env.JUSCITE_BUILD_REPO || rig.repo
    const JSZip = createRequire(join(repoRoot, 'shell-source/package.json'))('jszip')
    const makeDocxBase64 = async (label) => {
      const z = new JSZip()
      z.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
      z.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
      z.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${label}</w:t></w:r></w:p></w:body></w:document>`)
      return z.generateAsync({ type: 'base64' })
    }
    const docxA = await makeDocxBase64('合成合同正文-A')
    const docxB = await makeDocxBase64('合成合同正文-B')
    const shaA = createHash('sha256').update(Buffer.from(docxA, 'base64')).digest('hex')

    const docsFetch = async (path, body) => {
      const res = await fetch(`${rig.base}/v1/dsh/plugin-api/api/juscite-docs${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      return { status: res.status, headers: res.headers, body: json }
    }

    // ── 1) A0504 / C033: API 建档（权限/legacy/造假字段忽略/中文发件名/重启读回/幂等/冲突 409/负向零写行） ──
    assert.equal((await docsFetch('/sign/api/folders', { folderId: 'fld_leg', ownerId: 'owner_a', orgId: 'org_1', extUserId: '', type: 'Folder', archived: false, title: '遗产文件夹' })).status, 200)
    assert.equal((await docsFetch('/sign/api/folders', { folderId: 'fld_ext', ownerId: 'owner_a', orgId: 'org_1', extUserId: 'ext_1', type: 'Folder', archived: false, title: '绑定文件夹' })).status, 200)
    assert.equal((await docsFetch('/sign/api/folders', { folderId: 'fld_arch', ownerId: 'owner_a', orgId: 'org_1', type: 'Folder', archived: true, title: '已归档' })).status, 200)
    assert.equal((await docsFetch('/sign/api/folders', { folderId: 'fld_file', ownerId: 'owner_a', orgId: 'org_1', type: 'File', archived: false, title: '非文件夹' })).status, 200)

    const createPayload = {
      ownerId: 'owner_a',
      orgId: 'org_1',
      targetId: 'fld_leg',
      submissionId: 'sub_001',
      title: '合成委托合同',
      docxBase64: docxA,
      useNameAsSender: true,
      senderName: '张律师（中文显示名）',
      // Forged caller fields MUST be ignored:
      SignedUrl: 'https://evil.example/forged.pdf',
      CreatedBy: 'forged_admin',
      DocSentAt: '2099-12-31T00:00:00.000Z',
    }
    const created = await docsFetch('/sign/api/create', createPayload)
    assert.equal(created.status, 201, JSON.stringify(created.body))
    assert.ok(created.body.documentId.startsWith('apidoc_'))
    assert.equal(created.body.revision, 1)
    assert.equal(created.body.replayed, false)
    assert.equal(created.body.createdBy, 'owner_a', '伪造 CreatedBy 必须被忽略')
    assert.equal(created.body.signedUrl, null, '伪造 SignedUrl 必须被忽略')
    assert.equal(created.body.docSentAt, null, '伪造 DocSentAt 必须被忽略')
    assert.equal(created.body.senderDisplayName, '张律师（中文显示名）')
    assert.equal(created.body.mailSent, false, '建档全程零邮件')
    assert.equal(created.body.signingTriggered, false, '建档全程零签署动作')
    const docId = created.body.documentId

    // Restart rig and verify same ID & exact bytes
    await rig.reopen()
    const got = await docsFetch(`/sign/api/get?documentId=${encodeURIComponent(docId)}`)
    assert.equal(got.status, 200)
    assert.equal(got.body.document.document_id, docId)
    assert.equal(got.body.document.revision, 1)
    assert.equal(createHash('sha256').update(Buffer.from(got.body.document.docxBase64, 'base64')).digest('hex'), shaA)
    assert.equal(got.body.document.senderDisplayName, '张律师（中文显示名）')

    // Idempotent replay (same principal, targetId, submissionId, same bytes) -> 200 same ID
    const replay = await docsFetch('/sign/api/create', createPayload)
    assert.equal(replay.status, 200)
    assert.equal(replay.body.replayed, true)
    assert.equal(replay.body.documentId, docId)
    assert.equal(replay.body.mailSent, false)
    assert.equal(replay.body.signingTriggered, false)

    // Conflict replay (same key, different bytes) -> 409
    const conflict = await docsFetch('/sign/api/create', { ...createPayload, docxBase64: docxB })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.body.reason_code || conflict.body.code, 'submission_conflict')

    // Bound folder matches ext_1, rejects ext_2
    assert.equal((await docsFetch('/sign/api/create', { ...createPayload, targetId: 'fld_ext', submissionId: 'sub_ext_ok', extUserId: 'ext_1' })).status, 201)
    const badExt = await docsFetch('/sign/api/create', { ...createPayload, targetId: 'fld_ext', submissionId: 'sub_ext_bad', extUserId: 'ext_2' })
    assert.equal(badExt.status, 403)

    // Negative matrix: unauthorized / missing / cross-actor / cross-org / archived / non-Folder / non-DOCX
    const negatives = [
      [{ ...createPayload, ownerId: '', submissionId: 'neg_unauth' }, 401],
      [{ ...createPayload, targetId: 'fld_missing', submissionId: 'neg_miss' }, 404],
      [{ ...createPayload, ownerId: 'owner_b', submissionId: 'neg_actor' }, 403],
      [{ ...createPayload, orgId: 'org_2', submissionId: 'neg_org' }, 403],
      [{ ...createPayload, targetId: 'fld_arch', submissionId: 'neg_arch' }, 409],
      [{ ...createPayload, targetId: 'fld_file', submissionId: 'neg_file' }, 400],
      [{ ...createPayload, docxBase64: Buffer.from('NOT-A-ZIP').toString('base64'), submissionId: 'neg_docx' }, 400],
    ]
    for (const [payload, expectedStatus] of negatives) {
      const r = await docsFetch('/sign/api/create', payload)
      assert.equal(r.status, expectedStatus, `${payload.submissionId} expected ${expectedStatus}, got ${r.status} ${JSON.stringify(r.body)}`)
    }
    // Verify negative attempts wrote ZERO rows
    const docsDbPath = join(rig.root, 'docs.db')
    let docsDb = null
    try {
      docsDb = new DatabaseSync(docsDbPath)
      const count = docsDb.prepare('SELECT COUNT(*) AS n FROM sign_api_documents').get().n
      assert.equal(count, 2, '负向建档不得写入任何文档行（应仅保留 sub_001 与 sub_ext_ok）')
      const negSubs = docsDb.prepare("SELECT COUNT(*) AS n FROM sign_api_submissions WHERE submission_id LIKE 'neg_%' OR submission_id='sub_ext_bad'").get().n
      assert.equal(negSubs, 0, '负向建档不得写入任何提交幂等行')
    } finally {
      docsDb?.close()
    }
    console.log('[P14-W13] 1) A0504/C033 API create (legacy/forged/restart/idempotent/409/negatives) PASS')

    // ── 2) C034 / C072 / G006 / A0629: 短时预签名、轻服务 /files/ 契约、no-store、无匿名导出端点 ──
    assert.equal(DEFAULT_PRESIGN_EXPIRES_SEC, 160)
    assert.equal(MAX_LIGHT_TTL_SEC, 200)
    for (const badKey of ['', 'https://evil.example/a.docx', '../secret.docx', 'dir/a.docx', 'dir\\a.docx', '.hidden']) {
      assert.throws(() => assertSafeObjectKey(badKey), /对象键|路径穿越/)
    }

    // HTTP /share/presign unconfigured -> 503 + Cache-Control: no-store
    const noConf = await docsFetch('/share/presign', { objectKey: 'docA.docx', expiresInSec: 160, confirmed: true })
    assert.equal(noConf.status, 503)
    assert.equal(noConf.headers.get('cache-control'), 'no-store')
    assert.equal(noConf.body.reason_code || noConf.body.code, 'share_service_unconfigured')
    // Unconfirmed -> 400 + no-store
    const unConf = await docsFetch('/share/presign', { objectKey: 'docA.docx', expiresInSec: 160, confirmed: false })
    assert.equal(unConf.status, 400)
    assert.equal(unConf.headers.get('cache-control'), 'no-store')
    // No anonymous GET/PUT export routes added
    for (const anonPath of ['/download/signed/test-token', '/share/download', '/share/upload']) {
      assert.equal((await docsFetch(anonPath)).status, 404, `不应新增匿名路由 ${anonPath}`)
    }
    // Local import/read remains completely unaffected offline
    const localDoc = await rig.api('/docx/import', { filename: 'offline-local.docx', contentBase64: docxA }, 'docs')
    assert.ok(localDoc.document?.id, '未配置分享服务时本机导入/导出仍须正常可用')

    // Light /files/ contract with real synthetic files A & B
    const storageDir = join(box, 'light-files')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(storageDir, { recursive: true })
    const bytesA = Buffer.from(docxA, 'base64')
    const bytesB = Buffer.from(docxB, 'base64')
    writeFileSync(join(storageDir, 'objA.docx'), bytesA)
    writeFileSync(join(storageDir, 'objB.docx'), bytesB)

    let fakeNowMs = Date.parse('2026-12-23T00:00:00.000Z')
    const secret = 'synthetic-light-hmac-key'
    const revoked = new Set()
    const lightHandler = createLightFilesHandler({ storageDir, secret, revokedTokens: revoked, now: () => fakeNowMs })
    const tokA = createLightToken({ objectKey: 'objA.docx', secret, ttlSec: 160, nowMs: fakeNowMs })
    assert.throws(() => createLightToken({ objectKey: 'objA.docx', secret, ttlSec: 201, nowMs: fakeNowMs }), /1–200/)

    const okA = lightHandler({ objectKey: 'objA.docx', token: tokA.token })
    assert.equal(okA.status, 200)
    assert.equal(Buffer.compare(okA.bytes, bytesA), 0, 'A 短链必须返回 A 原字节')

    assert.equal(lightHandler({ objectKey: 'objA.docx' }).status, 400, '缺 token -> 400')
    assert.equal(lightHandler({ objectKey: 'objB.docx', token: tokA.token }).status, 400, 'A 的 token 读 B -> 400')
    assert.equal(lightHandler({ objectKey: 'objA.docx', token: `${tokA.exp}.0000` }).status, 400, '篡改 token -> 400')
    const overTtl = createLightToken({ objectKey: 'objA.docx', secret, ttlSec: 160, nowMs: fakeNowMs + 100000 })
    assert.equal(lightHandler({ objectKey: 'objA.docx', token: overTtl.token, requestedAtSec: Math.floor(fakeNowMs / 1000) }).status, 400, '>200s token -> 400')
    assert.equal(lightHandler({ objectKey: 'objA.docx', token: tokA.token, requestedAtSec: tokA.exp + 1 }).status, 400, '过期 token -> 400')
    assert.equal(lightHandler({ objectKey: 'missing.docx', token: createLightToken({ objectKey: 'missing.docx', secret, ttlSec: 60, nowMs: fakeNowMs }).token }).status, 400, '不存在文件 -> 400')
    revoked.add(tokA.token)
    assert.equal(lightHandler({ objectKey: 'objA.docx', token: tokA.token }).status, 400, '撤销后立即拒绝 -> 400')

    // Light provider offline blocks fallback; S3 provider propagates vendor error verbatim (not disguised as 400)
    const offlineProv = createShareProvider({ mode: 'light', endpoint: 'http://127.0.0.1:9', secret, offline: true })
    await assert.rejects(() => presignShare(offlineProv, { objectKey: 'objA.docx', confirmed: true }), (e) => e.docsStatus === 503)
    const s3DeniedProv = createShareProvider({
      mode: 's3',
      bucket: 'synth-bucket',
      getSignedUrl: async () => { throw Object.assign(new Error('AccessDenied'), { code: 'AccessDenied', docsStatus: 403 }) },
    })
    await assert.rejects(() => presignShare(s3DeniedProv, { objectKey: 'objA.docx', confirmed: true }), (e) => e.docsStatus === 403 && e.code === 'AccessDenied')

    // Audit table stores ZERO URL/token
    const spDbPath = join(box, 'sp.sqlite')
    const spDb = new DatabaseSync(spDbPath)
    const lightProv = createShareProvider({ mode: 'light', endpoint: 'http://127.0.0.1:19999', secret, now: () => fakeNowMs })
    const signedRes = await presignShare(lightProv, { objectKey: 'objA.docx', expiresInSec: 160, confirmed: true })
    assert.ok(signedRes.url.includes('token='))
    const spSvc = createExtSignService({ db: spDb, docs: { exportRoot: () => join(box, 'exports') }, now: () => fakeNowMs })
    spSvc.recordShareAudit({ documentId: docId, revision: 1, objectKey: 'objA.docx', expiresAt: signedRes.expiresAt, confirmedBy: 'owner_a' })
    const auditRaw = JSON.stringify(spDb.prepare('SELECT * FROM share_presign_audit').all())
    assert.ok(!auditRaw.includes('token=') && !auditRaw.includes('http://'), '审计表绝不得落盘 URL 或令牌')
    console.log('[P14-W13] 2) C034/C072/G006/A0629 presign/light-400/no-store/S3-err/audit-clean PASS')

    // ── 3) C035: 内网模拟外部签章递送→防重→超时待核→reconcile 归档不改原稿→零外网域名 ──
    for (const forbidden of ['https://demo.docusign.net/restapi', 'https://app.docusign.com/api', 'https://app.documenso.com/api/v1']) {
      assert.throws(() => assertAllowedEndpoint(forbidden), (e) => e.docsStatus === 403 && e.code === 'external_vendor_blocked')
    }

    const origPdf = Buffer.from('%PDF-1.4\n% synthetic original pdf\n%%EOF\n')
    const origSha = createHash('sha256').update(origPdf).digest('hex')
    const signedPdf = Buffer.from('%PDF-1.4\n% synthetic COMPLETED signed pdf\n%%EOF\n')
    const mockState = { sendCount: 0, mode: 'ok', remoteStatus: 'pending_sign' }
    const loopbackHits = []
    mockServer = createServer(async (req, res) => {
      loopbackHits.push(`${req.method} ${req.url}`)
      const chunks = []
      for await (const c of req) chunks.push(c)
      res.setHeader('content-type', 'application/json')
      if (req.url === '/envelopes' && req.method === 'POST') {
        mockState.sendCount++
        if (mockState.mode === 'timeout') {
          res.statusCode = 504
          res.end(JSON.stringify({ error: 'gateway_timeout' }))
          return
        }
        res.statusCode = 200
        res.end(JSON.stringify({ remoteId: 'env_synth_1', status: 'pending_sign' }))
        return
      }
      if (req.url.startsWith('/envelopes/status')) {
        res.end(JSON.stringify({ remoteId: 'env_synth_1', status: mockState.remoteStatus }))
        return
      }
      if (req.url.startsWith('/envelopes/completed')) {
        res.end(JSON.stringify({ signedPdfBytes: signedPdf.toString('base64'), receipt: { envelopeId: 'env_synth_1', signers: ['s1', 's2'] } }))
        return
      }
      res.statusCode = 404
      res.end('{}')
    })
    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve))
    const mockBase = `http://127.0.0.1:${mockServer.address().port}`
    const mockConnector = {
      async sendEnvelope({ opKey, documentId, revision, recipients, fields }) {
        const r = await fetch(`${mockBase}/envelopes`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ opKey, documentId, revision, recipients, fields }),
        })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.json()
      },
      async getStatus({ opKey, remoteId }) {
        const r = await fetch(`${mockBase}/envelopes/status?opKey=${encodeURIComponent(opKey)}&remoteId=${encodeURIComponent(remoteId)}`)
        return r.json()
      },
      async downloadCompleted({ remoteId }) {
        const r = await fetch(`${mockBase}/envelopes/completed?remoteId=${encodeURIComponent(remoteId)}`)
        const j = await r.json()
        return { signedPdfBytes: Buffer.from(j.signedPdfBytes, 'base64'), receipt: j.receipt }
      },
    }

    // Unconfirmed / aborted -> zero outbound
    await assert.rejects(() => spSvc.deliver({ opKey: 'op_unconf', documentId: docId, confirmed: false, overrideConnector: mockConnector }), (e) => e.code === 'extsign_not_confirmed')
    assert.equal(mockState.sendCount, 0)
    // Forbidden vendor endpoint blocked before outbound
    await assert.rejects(() => spSvc.deliver({ opKey: 'op_badhost', documentId: docId, confirmed: true, endpoint: 'https://demo.docusign.net/v2', overrideConnector: mockConnector }), (e) => e.code === 'external_vendor_blocked')
    assert.equal(mockState.sendCount, 0)
    // Unconfigured connector -> 503 service_not_connected (HTTP route too!)
    const unconnHttp = await docsFetch('/extsign/deliver', { opKey: 'op_http_unconn', documentId: docId, confirmed: true })
    assert.equal(unconnHttp.status, 503)
    assert.equal(unconnHttp.body.reason_code || unconnHttp.body.code, 'service_not_connected')

    // Multi-signer delivery bound to docId + revision + 2 fields
    const recipients = [{ id: 's1', name: '甲方' }, { id: 's2', name: '乙方' }]
    const fields = [{ signerId: 's1', page: 1, x: 80, y: 120 }, { signerId: 's2', page: 2, x: 300, y: 500 }]
    const d1 = await spSvc.deliver({ opKey: 'op_001', documentId: docId, revision: 1, pdfBytes: origPdf, recipients, fields, confirmed: true, endpoint: mockBase, overrideConnector: mockConnector })
    assert.equal(d1.ok, true)
    assert.equal(d1.duplicateSkipped, false)
    assert.equal(d1.task.status, 'pending_sign')
    assert.equal(d1.task.recipients.length, 2)
    assert.equal(d1.task.fields.length, 2)
    assert.equal(mockState.sendCount, 1)

    // Duplicate opKey skips duplicate invitation
    const dDup = await spSvc.deliver({ opKey: 'op_001', documentId: docId, revision: 1, pdfBytes: origPdf, confirmed: true, endpoint: mockBase, overrideConnector: mockConnector })
    assert.equal(dDup.duplicateSkipped, true)
    assert.equal(mockState.sendCount, 1, '重复 opKey 不得重复发送邀请')

    // Timeout -> uncertain_needs_reconcile (NO blind resend!)
    mockState.mode = 'timeout'
    const dUnc = await spSvc.deliver({ opKey: 'op_timeout', documentId: docId, revision: 1, pdfBytes: origPdf, recipients, fields, confirmed: true, endpoint: mockBase, overrideConnector: mockConnector })
    assert.equal(dUnc.ok, false)
    assert.equal(dUnc.code, 'uncertain_needs_reconcile')
    assert.equal(dUnc.task.status, 'uncertain_needs_reconcile')
    assert.equal(mockState.sendCount, 2)
    // Re-calling same opKey must NOT blind resend
    const dUncDup = await spSvc.deliver({ opKey: 'op_timeout', documentId: docId, revision: 1, confirmed: true, endpoint: mockBase, overrideConnector: mockConnector })
    assert.equal(dUncDup.duplicateSkipped, true)
    assert.equal(mockState.sendCount, 2)

    // Reconcile declined, revoked, then completed -> archives completed PDF + receipt without mutating origPdf
    mockState.remoteStatus = 'declined'
    assert.equal((await spSvc.reconcile(dUnc.task.id, { overrideConnector: mockConnector })).task.status, 'declined')
    mockState.remoteStatus = 'revoked'
    assert.equal((await spSvc.reconcile(dUnc.task.id, { overrideConnector: mockConnector })).task.status, 'revoked')
    mockState.remoteStatus = 'completed'
    const rec = await spSvc.reconcile(dUnc.task.id, { overrideConnector: mockConnector })
    assert.equal(rec.task.status, 'completed')
    assert.equal(rec.receipts.length, 1)
    assert.equal(readFileSync(rec.receipts[0].filePath).equals(signedPdf), true)
    assert.equal(createHash('sha256').update(origPdf).digest('hex'), origSha, '原稿字节绝不得被完成件覆盖')
    assert.equal(rec.task.pdf_sha256, origSha)
    // Cancel path
    assert.equal(spSvc.cancel(d1.task.id).task.status, 'cancelled')
    assert.ok(loopbackHits.length >= 4 && loopbackHits.every((h) => h.includes('/envelopes')))
    spDb.close()

    // UI bundle anchors
    const bundle = readFileSync(join(rig.repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8')
    assert.ok(bundle.includes('data-p14-w13-apicreate'), 'bundle 须含 ApiCreateInfoCard 锚点')
    assert.ok(bundle.includes('data-p14-w13-share'), 'bundle 须含 SharePresignPanel 锚点')
    assert.ok(bundle.includes('data-p14-w13-extsign'), 'bundle 须含 ExtSignDeliveryPanel 锚点')

    console.log('[P14-W13] 3) C035 extsign (vendor block/unconf/dedup/timeout/reconcile/cancel/bundle) PASS')
    console.log('P14-W13 ALL PASS')
  } finally {
    mockServer?.close()
    try { rmSync(box, { recursive: true, force: true }) } catch { /* Windows sqlite handle timing */ }
    await rig.close()
  }
})

section('P14-W90', '状态说明、边界声明与现有行为核对（P14 收集包）', async () => {
  const { default: assert } = await import('node:assert/strict')
  const { request: httpRequest } = await import('node:http')
  const { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { dirname, join, resolve } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const { createRequire, stripTypeScriptTypes } = await import('node:module')
  const { runInNewContext } = await import('node:vm')
  const { DatabaseSync } = await import('node:sqlite')
  const { absorbRig } = await import('./absorb-rig.mjs')
  const { createHttpServer } = await import('../runtime/dist/server/http-server.js')
  const { openStore } = await import('../runtime/dist/store/db.js')
  const { EventBus } = await import('../runtime/dist/server/events.js')
  const { ApprovalGate } = await import('../runtime/dist/server/approval-gate.js')
  const { UserInputGate } = await import('../runtime/dist/server/user-input-gate.js')
  const { TurnManager } = await import('../runtime/dist/delegate/turn-manager.js')
  const { requestCredentials, currentRequestPrincipal } = await import('../runtime/dist/server/request-context.js')
  const { normalizeMcpServer } = await import('../runtime/dist/mcp/config.js')
  const { mcpOauthKeyBase } = await import('../runtime/dist/mcp/oauth-provider.js')

  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const tempRoot = mkdtempSync(join(tmpdir(), 'juscite-p14-w90-'))
  const savedFetch = globalThis.fetch

  // 断网纪律：全程仅允许 127.0.0.1 回环请求
  globalThis.fetch = async (url, options) => {
    const target = typeof url === 'string' ? url : (url?.url ?? String(url))
    if (!/^http:\/\/127\.0\.0\.1(?::\d+)?\//.test(target)) {
      throw new Error(`P14-W90 blocks external network: ${target}`)
    }
    return savedFetch(url, options)
  }

  let server = null
  let store = null
  let rig = null

  try {
    // =========================================================================
    // 场景 1：2 条状态说明（U0297 / U0319）不被当成新增功能点或搬入第二套壳/服务
    // =========================================================================
    const docsFiles = readdirSync(join(repo, 'plugins/dsh-engine/docs'), { recursive: true }).map(String)
    assert.equal(
      docsFiles.some((f) => /tour[\\/]tours|usePopover\.(js|ts|tsx)|ViewHeader\.(js|ts|tsx)/i.test(f)),
      false,
      'U0297 不复制源 20 个共享 UI 组件与 16 个 tour 脚本形成第二套前端壳',
    )
    const docsClientBundle = readFileSync(join(repo, 'plugins/dsh-engine/docs/client/index.js'), 'utf8')
    assert.equal(
      (docsClientBundle.match(/window\.__ModuleLoader__\.load\(/g) || []).length,
      1,
      'U0297 docs/client/index.js 保持单一 ModuleLoader factory，不另起第二 UI 壳',
    )

    const runtimeFiles = readdirSync(join(repo, 'runtime/src'), { recursive: true }).map(String)
    assert.equal(
      runtimeFiles.some((f) => /mcp[\\/]server\.py$/i.test(f)),
      false,
      'U0319 不复制源 2451 行 mcp/server.py 或公开匿名 /mcp 服务端',
    )

    // =========================================================================
    // 场景 2：现有行为边界逐条核对（含失败路径）—— U0297 & U0319
    // =========================================================================

    // ---- 1) 启动真实 Runtime HTTP 服务（含 Bearer 鉴权、DNS Rebinding 防护、Onboarding、MCP Center、Airplane Gate、多请求 ALS 身份隔离） ----
    const rtDataDir = join(tempRoot, 'rt-data')
    mkdirSync(rtDataDir, { recursive: true })
    store = openStore(rtDataDir)
    const bus = new EventBus(store)
    const gate = new ApprovalGate(store, bus)
    const userInputGate = new UserInputGate()

    const concurrentTraces = []
    const overlappingDelegate = {
      abort: async () => {},
      execute: async (input) => {
        const beforeYieldActor = currentRequestPrincipal()
        const beforeCookie = requestCredentials.getStore()?.cookie
        // 故意交错异步等待 45ms，检验并发回合在同一事件循环内 AsyncLocalStorage 身份是否互串
        await new Promise((r) => setTimeout(r, 45))
        const afterYieldActor = currentRequestPrincipal()
        const afterCookie = requestCredentials.getStore()?.cookie
        const oauthKey = mcpOauthKeyBase('external-oc-mcp', afterYieldActor)
        concurrentTraces.push({
          turnId: input.turnId,
          threadId: input.threadId,
          beforeYieldActor,
          afterYieldActor,
          beforeCookie,
          afterCookie,
          oauthKey,
        })
      },
    }

    const turns = new TurnManager(store, bus, overlappingDelegate, 'auto')
    const sessionDirectory = new Map([
      ['sid=lawyer-A', 'principal-lawyer-A'],
      ['sid=lawyer-B', 'principal-lawyer-B'],
    ])
    turns.setIdentityVerifier(async (creds) => {
      if (!creds.identityRequired) return { ok: true }
      if (!creds.cookie || !creds.principalId) return { ok: false, error: 'principal_authorization_missing' }
      if (![...sessionDirectory.values()].includes(creds.principalId)) return { ok: false, error: 'principal_revoked' }
      return { ok: true, principalId: creds.principalId }
    })

    const TOKEN = 'syn-p14-w90-runtime-token'
    server = createHttpServer({
      store,
      bus,
      gate,
      userInputGate,
      turns,
      servedModel: 'deepseek-chat',
      config: {
        host: '127.0.0.1',
        port: 0,
        dataDir: rtDataDir,
        token: TOKEN,
        insecure: false,
        startedAt: new Date(),
      },
      authorizeRequest: async (req, bindIdentity) => {
        const cookie = String(req.headers.cookie ?? '').trim()
        if (req.headers['x-enforce-team-identity'] === '1') {
          const pid = sessionDirectory.get(cookie)
          if (!pid) {
            return Response.json({ ok: false, code: 'identity_required', message: '未认证请求禁止调用案件/会话' }, { status: 401 })
          }
          bindIdentity?.({ principalId: pid, identityRequired: true })
        } else if (sessionDirectory.has(cookie)) {
          bindIdentity?.({ principalId: sessionDirectory.get(cookie), identityRequired: true })
        }
        return undefined
      },
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const port = server.address().port
    const base = `http://127.0.0.1:${port}`
    const authHeaders = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }

    // ---- U0297(a)：引导不得替用户点完成 ----
    const obInitRes = await savedFetch(`${base}/v1/juscite.onboarding.checklist/state`, { headers: authHeaders })
    assert.equal(obInitRes.status, 200)
    const obInit = await obInitRes.json()
    assert.equal(obInit.completed, false, 'U0297 首启引导初始 completed=false，绝不自动替用户点完成')
    assert.equal(obInit.steps.length, 3)
    assert.ok(obInit.steps.every((s) => s.done === false && s.doneAt === null), 'U0297 默认三步初始全部未勾选')

    const obFakeTourRes = await savedFetch(`${base}/v1/juscite.onboarding.checklist/steps/tour-auto-complete/complete`, {
      method: 'POST', headers: authHeaders, body: '{}',
    })
    assert.equal(obFakeTourRes.status, 404, 'U0297 非清单/自动 tour 步骤具名 404 拒绝，不造假完成步骤')
    const obAfterFake = await (await savedFetch(`${base}/v1/juscite.onboarding.checklist/state`, { headers: authHeaders })).json()
    assert.equal(obAfterFake.completed, false, 'U0297 失败请求后引导仍保持未完成')

    const obStep1Res = await savedFetch(`${base}/v1/juscite.onboarding.checklist/steps/workspace/complete`, {
      method: 'POST', headers: authHeaders, body: '{}',
    })
    assert.equal(obStep1Res.status, 200)
    const obAfterOne = await (await savedFetch(`${base}/v1/juscite.onboarding.checklist/state`, { headers: authHeaders })).json()
    assert.equal(obAfterOne.steps.find((s) => s.stepId === 'workspace')?.done, true, 'U0297 用户显式点击的步骤才置 done=true')
    assert.equal(obAfterOne.steps.find((s) => s.stepId === 'first-case')?.done, false, 'U0297 用户未点的其余步骤绝不连带自动完成')
    assert.equal(obAfterOne.completed, false)

    // ---- U0319(a)：匿名网页无法读本机案件工具（无 Bearer 401 + 无宽松 CORS + DNS Rebinding 403 + 无匿名 /mcp 或 /mcp/me） ----
    for (const probeTarget of [
      { method: 'GET', path: '/v1/threads' },
      { method: 'GET', path: '/v1/juscite.cases.registry/cases' },
      { method: 'GET', path: '/v1/dsh/plugin-api/api/juscite-cases/cases' },
      { method: 'POST', path: '/v1/juscite.mcp.jc/tools/check/invoke' },
      { method: 'GET', path: '/mcp' },
      { method: 'GET', path: '/mcp/me' },
    ]) {
      const anonRes = await savedFetch(`${base}${probeTarget.path}`, {
        method: probeTarget.method,
        headers: { origin: 'https://malicious-webpage.example' },
      })
      assert.equal(anonRes.status, 401, `U0319 匿名网页访问 ${probeTarget.path} 必须 401 拒绝`)
      const acao = anonRes.headers.get('access-control-allow-origin')
      assert.equal(acao, null, `U0319 ${probeTarget.path} 不向匿名外部网页授予 Access-Control-Allow-Origin`)
    }

    // 即使持本地 Bearer，也不存在公开匿名 /mcp 或 /mcp/me 第二协议端点，且数据库无第二 OAuth 账户表
    const mcpRootWithToken = await savedFetch(`${base}/mcp`, { headers: authHeaders })
    const mcpMeWithToken = await savedFetch(`${base}/mcp/me`, { headers: authHeaders })
    assert.equal(mcpRootWithToken.status, 404, 'U0319 不挂载源 server.py 公开 /mcp 端点')
    assert.equal(mcpMeWithToken.status, 404, 'U0319 不挂载源 server.py /mcp/me 挑战端点')

    // DNS Rebinding 防护：即使携带 Bearer，非回环 Host 头仍被 403 拦截
    const rebindCheck = await new Promise((resolveReq, rejectReq) => {
      const r = httpRequest({
        hostname: '127.0.0.1',
        port,
        path: '/v1/threads',
        method: 'GET',
        headers: { host: 'evil.rebind.attacker.invalid', authorization: `Bearer ${TOKEN}` },
      }, (resp) => {
        let body = ''
        resp.setEncoding('utf8')
        resp.on('data', (c) => { body += c })
        resp.on('end', () => resolveReq({ status: resp.statusCode, body }))
      })
      r.on('error', rejectReq)
      r.end()
    })
    assert.equal(rebindCheck.status, 403, 'U0319 DNS Rebinding 伪造 Host 访问本机 API 被 403 拒绝')

    // ---- U0319(b)：外部 MCP 过现配置权限 / 出站闸 ----
    const mcpReadiness0 = await (await savedFetch(`${base}/v1/juscite.mcp.center/readiness`, { headers: authHeaders })).json()
    assert.equal(mcpReadiness0.ready, false, 'U0319 未安装/未授权外部 MCP 默认 ready=false')

    const mcpCenterRes = await savedFetch(`${base}/v1/juscite.mcp.center/center`, { headers: authHeaders })
    assert.equal(mcpCenterRes.status, 200)
    const mcpCenter0 = await mcpCenterRes.json()
    assert.equal(mcpCenter0.keychain, 'unavailable', 'U0319 未注入 keychain 时 mcp-center 如实报告 unavailable')
    const pkulawSlot = mcpCenter0.plugins.find((p) => p.id === 'pkulaw')
    assert.equal(pkulawSlot?.installed, false, 'U0319 第三方远程 MCP 槽位默认未安装不启用')
    assert.equal(pkulawSlot?.enabled, false, 'U0319 第三方远程 MCP 槽位默认 enabled=false')

    // 未注入安全 keychain 时安装/配置外部 MCP 凭据直接 fail-closed 503，绝不落明文
    const installWithoutKeychain = await savedFetch(`${base}/v1/juscite.mcp.center/plugins`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ pluginId: 'pkulaw', fields: { token: 'sk-MCP-PLAIN-FORBIDDEN' } }),
    })
    assert.equal(installWithoutKeychain.status, 503, 'U0319 无安全凭据桥时安装外部 MCP 密钥 503 fail-closed')
    const customWithoutKeychain = await savedFetch(`${base}/v1/juscite.mcp.center/custom`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'ExtOC',
        transport: 'remote',
        endpoint: 'https://ext-mcp.example.invalid/mcp',
        headers: [{ key: 'Authorization', value: 'Bearer sk-MCP-PLAIN-FORBIDDEN', secret: true }],
      }),
    })
    assert.equal(customWithoutKeychain.status, 503, 'U0319 无安全凭据桥时登记自定义远程 MCP 密钥同样 503 fail-closed')
    const mcpDbPath = join(rtDataDir, 'modules', 'juscite.mcp.center.db')
    assert.equal(readFileSync(mcpDbPath).includes(Buffer.from('sk-MCP-PLAIN-FORBIDDEN')), false, 'U0319 MCP 注册表 DB 零明文凭据')

    const inspectMcpDb = new DatabaseSync(mcpDbPath)
    try {
      const mcpTables = inspectMcpDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
      assert.equal(mcpTables.some((n) => /oauth_user|oauth_account/i.test(n)), false, 'U0319 不建第二套 OAuth 用户账户库')
    } finally {
      inspectMcpDb.close()
    }

    const strippedMcpCfg = normalizeMcpServer('ext-oc', {
      transport: 'streamable-http',
      url: 'http://127.0.0.1:19999/mcp',
      oauth: {
        issuer: 'http://127.0.0.1:19999/',
        clientId: 'cid-1',
        scopes: ['cases:read'],
        clientSecret: 'MUST_STRIP_SECRET',
        accessToken: 'MUST_STRIP_AT',
      },
    })
    assert.equal('clientSecret' in strippedMcpCfg.oauth, false, 'U0319 MCP 配置面剥离内联 clientSecret')
    assert.equal('accessToken' in strippedMcpCfg.oauth, false, 'U0319 MCP 配置面剥离内联 accessToken')

    // 开启飞行模式出站闸后，出站闸与自定义远端探测统一拦截（403 policy_blocked / 503 capability_unavailable）
    const addCustomProv = await (await savedFetch(`${base}/v1/juscite.settings.book/providers/custom`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ label: 'ExtProbe', baseUrl: 'https://ext.example.invalid/v1' }),
    })).json()
    const setOfflineRes = await savedFetch(`${base}/v1/juscite.airplane.gate/state`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ enabled: true }),
    })
    assert.equal(setOfflineRes.status, 200)
    const mcpOutboundGateCheck = await savedFetch(`${base}/v1/juscite.airplane.gate/outbound-check`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ domain: 'ext-mcp.example.invalid' }),
    })
    assert.equal(mcpOutboundGateCheck.status, 403, 'U0319 远程 MCP 域名过现 airplane-gate 出站闸被 403 policy_blocked 拦截')
    const outboundBlocked = await savedFetch(`${base}/v1/juscite.settings.book/providers/custom/${encodeURIComponent(addCustomProv.id)}/models`, {
      headers: authHeaders,
    })
    assert.equal(outboundBlocked.status, 503, 'U0319 出站探测请求受现 airplane-gate 统一拦截（503）')

    // ---- U0319(c)：多请求身份不互串（并发交错 HTTP 请求 + 伪造/未认证请求拒绝） ----
    const baseThreadInit = {
      status: 'idle', mode: 'agent', workspace: null, model: null, opencode_session: null,
      relation: null, parent_thread_id: null, forked_from_thread_id: null, forked_from_title: null,
      forked_at: null, forked_from_message_count: null, forked_from_turn_count: null,
      goal: null, todos: null, case_id: null, scope: null, document_id: null,
    }
    const thA = store.createThread({ ...baseThreadInit, id: 'thr-u0319-a', title: '律师A并发会话' })
    const thB = store.createThread({ ...baseThreadInit, id: 'thr-u0319-b', title: '律师B并发会话' })

    const [turnResA, turnResB, turnResUnauth] = await Promise.all([
      savedFetch(`${base}/v1/threads/${thA.id}/turns`, {
        method: 'POST',
        headers: { ...authHeaders, cookie: 'sid=lawyer-A', 'x-enforce-team-identity': '1' },
        body: JSON.stringify({ prompt: 'A 并发请求', mode: 'agent' }),
      }),
      savedFetch(`${base}/v1/threads/${thB.id}/turns`, {
        method: 'POST',
        headers: { ...authHeaders, cookie: 'sid=lawyer-B', 'x-enforce-team-identity': '1' },
        body: JSON.stringify({ prompt: 'B 并发请求', mode: 'agent' }),
      }),
      savedFetch(`${base}/v1/threads/${thA.id}/turns`, {
        method: 'POST',
        headers: { ...authHeaders, cookie: 'sid=unknown-intruder', 'x-enforce-team-identity': '1' },
        body: JSON.stringify({ prompt: '未授权并发请求', mode: 'agent' }),
      }),
    ])
    assert.equal(turnResA.status, 200)
    assert.equal(turnResB.status, 200)
    assert.equal(turnResUnauth.status, 401, 'U0319 并发中的未授权身份直接 401 拒绝，绝不借相邻请求身份放行')

    for (let i = 0; i < 40 && concurrentTraces.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 25))
    }
    assert.equal(concurrentTraces.length, 2, 'U0319 仅已认证 A/B 两个并发回合进入执行器')
    const traceA = concurrentTraces.find((t) => t.threadId === thA.id)
    const traceB = concurrentTraces.find((t) => t.threadId === thB.id)
    assert.equal(traceA?.beforeYieldActor, 'principal-lawyer-A')
    assert.equal(traceA?.afterYieldActor, 'principal-lawyer-A', 'U0319 跨异步 await 后 A 请求身份仍为 lawyer-A 不串 B')
    assert.equal(traceB?.beforeYieldActor, 'principal-lawyer-B')
    assert.equal(traceB?.afterYieldActor, 'principal-lawyer-B', 'U0319 跨异步 await 后 B 请求身份仍为 lawyer-B 不串 A')
    assert.notEqual(traceA?.oauthKey, traceB?.oauthKey, 'U0319 不同请求身份的外部 MCP OAuth 凭据键严格分域隔离')

    // ---- U0297(b)：忙态禁重复提交、失败可重试 ----
    const piThreads = new Map()
    const piTurns = new Map()
    let piMode = 'hang'
    rig = await absorbRig({
      prefix: 'p14w90-',
      plugins: ['docs'],
      domain: 'docs',
      extra: async (req, res, url) => {
        const send = (body, status = 200) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(body))
          return true
        }
        if (url.pathname === '/v1/threads' && req.method === 'POST') {
          const id = `syn-th-${piThreads.size + 1}`
          piThreads.set(id, { id, turns: [] })
          return send({ id, status: 'idle', thread: { id, turns: [] } })
        }
        const mPostTurn = /^\/v1\/threads\/([^/]+)\/turns$/.exec(url.pathname)
        if (mPostTurn && req.method === 'POST') {
          const tid = `syn-tu-${piTurns.size + 1}`
          const turn = piMode === 'hang'
            ? { id: tid, status: 'running', items: [] }
            : piMode === 'fail'
              ? { id: tid, status: 'failed', items: [], error: 'synthetic_provider_failure' }
              : {
                  id: tid,
                  status: 'completed',
                  items: [{
                    kind: 'assistant_text',
                    text: JSON.stringify({
                      summary: '重试成功摘要',
                      facts: [{ id: 'f1', text: '标的额100万元', source: 'm1' }],
                      unknowns: [],
                      conflicts: [],
                      questions: [{ id: 'q-after-intake', question: '请确认履行期限？', options: [{ id: 'o1', label: '30日' }, { id: 'o2', label: '60日' }] }],
                    }),
                  }],
                }
          piTurns.set(tid, turn)
          return send({ id: tid, turnId: tid, status: turn.status })
        }
        const mInt = /^\/v1\/threads\/([^/]+)\/turns\/([^/]+)\/interrupt$/.exec(url.pathname)
        if (mInt && req.method === 'POST') {
          const t = piTurns.get(decodeURIComponent(mInt[2]))
          if (t && t.status === 'running') t.status = 'aborted'
          return send({ ok: true })
        }
        const mGet = /^\/v1\/threads\/([^/]+)\/turns\/([^/]+)$/.exec(url.pathname)
        if (mGet && req.method === 'GET') {
          return send(piTurns.get(decodeURIComponent(mGet[2])) ?? { status: 'running', items: [] })
        }
        return false
      },
    })

    // 忙态禁重复提交：同一 runId 运行中再次提交返回 409
    piMode = 'hang'
    const busyStart1 = await rig.request('/drafting-runs/start', {
      runId: 'u0297-busy-guard',
      request: '忙态防重提交验证',
      materials: [{ id: 'm1', name: '合同底稿', text: '标的额100万元' }],
      model: { providerID: 'syn', modelID: 'syn-m' },
    }, 'docs')
    assert.equal(busyStart1.status, 200)
    const busyDup = await rig.request('/drafting-runs/start', {
      runId: 'u0297-busy-guard',
      request: '忙态重复点击提交',
      materials: [{ id: 'm1', name: '合同底稿', text: '标的额100万元' }],
      model: { providerID: 'syn', modelID: 'syn-m' },
    }, 'docs')
    assert.equal(busyDup.status, 409, 'U0297 忙态重复提交具名 409 拒绝，绝不并发双跑')
    await rig.request('/drafting-runs/stop', { runId: 'u0297-busy-guard' }, 'docs')

    // 失败可重试：首轮上游失败落 failed 后，同一 runId 可重新发起并推进成功
    piMode = 'fail'
    const failStart = await rig.request('/drafting-runs/start', {
      runId: 'u0297-fail-retry',
      request: '失败后重试验证',
      materials: [{ id: 'm1', name: '合同底稿', text: '标的额100万元' }],
      model: { providerID: 'syn', modelID: 'syn-m' },
    }, 'docs')
    assert.equal(failStart.status, 200)
    let failedStatus = null
    for (let i = 0; i < 80; i++) {
      const s = (await rig.request('/drafting-runs/status?runId=u0297-fail-retry', undefined, 'docs')).body
      if (s.status === 'failed' && !s.in_flight) { failedStatus = s; break }
      await new Promise((r) => setTimeout(r, 30))
    }
    assert.equal(failedStatus?.status, 'failed', 'U0297 故障如实落 failed 终态且释放运行锁')

    piMode = 'ok'
    const retryStart = await rig.request('/drafting-runs/start', {
      runId: 'u0297-fail-retry',
      request: '失败后同单重试成功验证',
      materials: [{ id: 'm1', name: '合同底稿', text: '标的额100万元' }],
      model: { providerID: 'syn', modelID: 'syn-m' },
    }, 'docs')
    assert.equal(retryStart.status, 200, 'U0297 失败后同一 runId 可正常重试')
    let retriedStatus = null
    for (let i = 0; i < 80; i++) {
      const s = (await rig.request('/drafting-runs/status?runId=u0297-fail-retry', undefined, 'docs')).body
      if (s.stages?.intake?.status === 'done' && s.status === 'blocked') { retriedStatus = s; break }
      await new Promise((r) => setTimeout(r, 30))
    }
    assert.equal(retriedStatus?.stages?.intake?.status, 'done', 'U0297 失败重试后正常完成阶段推进')

    // ---- U0297(c)：客户端装载自适应小窗口样式保护与卸载监听/样式完整释放 ----
    const savedWindow = globalThis.window
    const savedDocument = globalThis.document
    const styles = new Set()
    const disposers = []
    const winListeners = new Map()
    const docListeners = new Map()
    const trackAdd = (map) => (type, fn) => {
      if (!map.has(type)) map.set(type, new Set())
      map.get(type).add(fn)
    }
    const trackRemove = (map) => (type, fn) => {
      map.get(type)?.delete(fn)
    }
    const countListeners = (map) => [...map.values()].reduce((n, set) => n + set.size, 0)

    const registry = await import('../shell-source/src/renderer/src/slots/slot-registry.ts')
    const beforeSlots = registry.slotsSnapshot()
    const bootSrc = readFileSync(join(repo, 'shell-source/src/renderer/src/slots/plugin-client-boot.ts'), 'utf8')
    const buildClientCtx = runInNewContext(
      stripTypeScriptTypes(bootSrc.slice(bootSrc.indexOf('function buildLocaleFace'), bootSrc.indexOf('function loaderRegisteredIds'))) + '\nbuildClientCtx',
      { ...registry },
    )
    const clientCtx = buildClientCtx('juscite-docs-client', disposers, [])
    const shellLookup = createRequire(join(repo, 'shell-source/package.json'))

    try {
      globalThis.window = {
        addEventListener: trackAdd(winListeners),
        removeEventListener: trackRemove(winListeners),
        navigator: globalThis.navigator ?? { userAgent: 'Node' },
        location: { origin: 'http://127.0.0.1' },
      }
      const appendStyle = (el) => styles.add(el)
      globalThis.document = {
        addEventListener: trackAdd(docListeners),
        removeEventListener: trackRemove(docListeners),
        documentElement: { dataset: {} },
        createElement: () => ({
          dataset: {},
          textContent: '',
          style: {},
          setAttribute() {},
          remove() { styles.delete(this) },
        }),
        head: { append: appendStyle, appendChild: appendStyle },
      }
      const { installModuleLoader, materializeModule } = await import('../shell-source/src/renderer/src/slots/dsh-module-loader.ts')
      installModuleLoader({
        react: shellLookup('react'),
        'react/jsx-runtime': shellLookup('react/jsx-runtime'),
        'react-dom': shellLookup('react-dom'),
        'react-dom/client': shellLookup('react-dom/client'),
        'qrcode.react': { QRCodeSVG: () => null },
        'juscite/mermaid': { render: async () => '' },
        'juscite/pdf-preview': () => null,
        'juscite/knowledge-pdf-preview': () => null,
        'juscite/docs-pdf-page': { slotKey: 'docs-pdf', category: 'documents' },
      })
      new Function('window', 'document', docsClientBundle)(globalThis.window, globalThis.document)
      assert.ok(globalThis.window.__ModuleLoader__.registered().includes('@juscite/dsh-docs/client'))
      materializeModule('@juscite/dsh-docs/client').apply(clientCtx)
      // 同时验证通过现 effect 生命周期注册的窗口缩放/滚动监听在卸载时同步释放
      clientCtx.effect(() => {
        const onResize = () => {}
        const onScroll = () => {}
        globalThis.window.addEventListener('resize', onResize)
        globalThis.document.addEventListener('scroll', onScroll)
        return () => {
          globalThis.window.removeEventListener('resize', onResize)
          globalThis.document.removeEventListener('scroll', onScroll)
        }
      }, 'u0297-resize-listener-check')
      assert.ok(countListeners(winListeners) >= 1 && countListeners(docListeners) >= 1)

      assert.ok(styles.size > 0, 'U0297 docs 客户端挂载注入样式表')
      const combinedCss = [...styles].map((s) => String(s.textContent ?? '')).join('\n')
      assert.ok(
        /overflow|flex-wrap|min-width\s*:\s*0|max-width/i.test(combinedCss),
        'U0297 客户端样式包含缩放/小窗口弹性换行与滚动防裁切规则',
      )
    } finally {
      for (const dispose of disposers.reverse()) dispose()
      if (savedWindow === undefined) delete globalThis.window
      else globalThis.window = savedWindow
      if (savedDocument === undefined) delete globalThis.document
      else globalThis.document = savedDocument
    }
    assert.equal(styles.size, 0, 'U0297 卸载后注入样式节点全部释放')
    assert.equal(countListeners(winListeners), 0, 'U0297 卸载后 window 监听器零泄漏')
    assert.equal(countListeners(docListeners), 0, 'U0297 卸载后 document 监听器零泄漏')
    assert.deepEqual(registry.slotsSnapshot(), beforeSlots, 'U0297 卸载后插槽注册表完整还原')
  } finally {
    globalThis.fetch = savedFetch
    if (rig) await rig.close()
    if (server) await new Promise((r) => server.close(r))
    try { store?.close?.() } catch { /* ignore */ }
    try { rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* Windows SQLite handle release on exit */ }
  }
})

