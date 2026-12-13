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

    // ── 路由闭集：四条 SMS 第二步路由进 owner 数组 ──
    assert.deepEqual(ACCESS_ROUTES.slice(-4), ['sms-setup', 'sms-setup-confirm', 'sms-verify', 'sms-disable']);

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
    assert.deepEqual(decls.map((d) => d.name).sort(), ['knowledge_ingest', 'knowledge_list_pages', 'knowledge_materials_search', 'knowledge_migrate', 'knowledge_read_page', 'knowledge_search', 'knowledge_status'], '工具目录=七件闭集（无 knowledge_sink/grant/expire-due）');
    const search = decls.find(d => d.name === 'knowledge_materials_search')
    assert.equal(search.policy, 'auto')
    await assert.rejects(rig.tool('knowledge_materials_search', { query: '合成', scope: 'all' }, 'juscite.bridge.juscite-knowledge'), /materials_scope_requires_user/)
    const policyOf = Object.fromEntries(decls.map((d) => [d.name, d.policy]));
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
    const ipcSource = readFileSync(join(rig.repo, 'shell-source/src/main/ipc.ts'), 'utf8');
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
    assert.equal(existsSync(file),false)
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
