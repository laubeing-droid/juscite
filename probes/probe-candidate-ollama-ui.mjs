#!/usr/bin/env node
/** Real portable Ollama + normal candidate main. Synthetic profiles only; no downloads. */
// @cat: 守卫
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { createServer } from 'node:net';
import { isAbsolute, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { withCandidatePage, waitForCandidateClients } from './candidate-product-rig.mjs';

assert.ok(process.argv[2] && process.argv[3] && isAbsolute(process.argv[2]) && isAbsolute(process.argv[3]),
  'usage: node probes/probe-candidate-ollama-ui.mjs <absolute-app-dir> <absolute-verified-ollama-asset-root> [--cpu-only]');
const appDir = resolve(process.argv[2]), assets = realpathSync(process.argv[3]);
const cpuOnly = process.argv.includes('--cpu-only');
const selection = JSON.parse(readFileSync(join(assets, 'selection.json'), 'utf8'));
const model = 'qwen2.5:0.5b', executable = realpathSync(join(assets, 'portable/ollama.exe'));
assert.equal(selection.model.name, model);
assert.ok(existsSync(join(assets, 'models/manifests/registry.ollama.ai/library/qwen2.5/0.5b')), 'previously verified real model required; never pull here');
const out = fileURLToPath(new URL('./out/', import.meta.url)); mkdirSync(out, { recursive: true });
const root = mkdtempSync(join(out, 'candidate-ollama-'));
const planned = ['owned-ollama-model', 'normal-ollama-settings', 'normal-local-chat', 'privacy-one-click', 'privacy-local-chat', 'real-local-wire', 'owned-ollama-closed'];
const checks = new Map(), chats = [], networkSamples = [];
let child, closePromise, identity, candidateRoot, stdout = '', stderr = '', failure, current;
const osEnv = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
const env = { ...osEnv };
for (const [key, part] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'home/AppData/Roaming', LOCALAPPDATA: 'home/AppData/Local', PROGRAMDATA: 'program-data', TEMP: 'tmp', TMP: 'tmp' })) {
  env[key] = join(root, part); mkdirSync(env[key], { recursive: true });
}
const ps = command => {
  const result = spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from("$ErrorActionPreference='Stop';[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding;" + command, 'utf16le').toString('base64')],
    { env, cwd: root, windowsHide: true, encoding: 'utf8', timeout: 15000 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const sample = phase => networkSamples.push({ phase, at: new Date().toISOString(), scope: 'only sampled owned Ollama PID; not a full-network capture',
  connections: JSON.parse(ps(`@((Get-NetTCPConnection -OwningProcess ${child.pid} -ErrorAction SilentlyContinue) | Select-Object State,LocalAddress,LocalPort,RemoteAddress,RemotePort) | ConvertTo-Json -Compress`) || '[]') });
const check = (id, ok, detail) => { checks.set(id, { id, status: ok ? 'PASS' : 'FAIL', detail }); console.log((ok ? 'PASS ' : 'FAIL ') + id); assert.ok(ok, id); current = null; };
const failCurrent = error => { if (current && !checks.has(current)) { checks.set(current, { id: current, status: 'FAIL', detail: error.message }); console.log('FAIL ' + current); } };
const reservation = createServer(); await new Promise(done => reservation.listen(0, '127.0.0.1', done));
const port = reservation.address().port; await new Promise(done => reservation.close(done));
const origin = 'http://127.0.0.1:' + port;
Object.assign(env, { OLLAMA_HOST: '127.0.0.1:' + port, OLLAMA_MODELS: join(assets, 'models'), OLLAMA_NO_CLOUD: '1', OLLAMA_CONTEXT_LENGTH: '32768' });
// Official GPU selection controls affect only this owned server, never Juscite.
if (cpuOnly) Object.assign(env, { CUDA_VISIBLE_DEVICES: '-1', OLLAMA_VULKAN: '0' });
const get = path => new Promise((done, reject) => {
  // Node http is direct loopback, ignores parent proxy variables, and never follows redirects.
  const req = httpGet(origin + path, { timeout: 2000 }, response => {
    let text = ''; response.setEncoding('utf8'); response.on('data', chunk => { text += chunk; }); response.on('error', reject);
    response.on('end', () => { try { assert.equal(response.statusCode, 200, path); done(JSON.parse(text)); } catch (error) { reject(error); } });
  });
  req.on('timeout', () => req.destroy(new Error('local Ollama metadata timeout'))); req.on('error', reject);
});
try {
  current = 'owned-ollama-model';
  child = spawn(executable, ['serve'], { cwd: join(assets, 'portable'), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  closePromise = new Promise(done => child.once('close', (code, signal) => done({ code, signal })));
  child.once('error', error => { failure ||= error; });
  child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
  console.log('OLLAMA_ARTIFACTS=' + root + '\nOLLAMA_PID=' + child.pid + '\nOLLAMA_URL=' + origin);
  identity = JSON.parse(ps(`$p=[Diagnostics.Process]::GetProcessById(${child.pid}); @{pid=$p.Id;startTicks=$p.StartTime.ToUniversalTime().Ticks.ToString();exe=$p.MainModule.FileName} | ConvertTo-Json -Compress`));
  assert.equal(realpathSync(identity.exe).toLowerCase(), executable.toLowerCase());
  let version, lastReadyError; const started = performance.now();
  while (performance.now() - started < 60000) {
    assert.ok(child.exitCode === null && child.signalCode === null && !failure, 'owned Ollama remains alive');
    try { version = await get('/api/version'); break; } catch (error) { lastReadyError = error.message; }
    await new Promise(done => setTimeout(done, 250));
  }
  assert.ok(version, lastReadyError);
  const owner = JSON.parse(ps(`@(Get-NetTCPConnection -State Listen -LocalPort ${port} | Select-Object LocalAddress,OwningProcess) | ConvertTo-Json -Compress`));
  const listeners = Array.isArray(owner) ? owner : [owner];
  assert.ok(listeners.length === 1 && listeners[0].LocalAddress === '127.0.0.1' && listeners[0].OwningProcess === child.pid);
  const tags = await get('/api/tags'), tag = tags.models.find(row => row.name === model);
  writeFileSync(join(root, 'ollama-identity-model.json'), JSON.stringify({ identity, origin, version, tag, selectedDigest: selection.model.manifestSha256 }, null, 2));
  check('owned-ollama-model', version.version === selection.tag.replace(/^v/, '') && tag?.digest.replace(/^sha256:/, '') === selection.model.manifestSha256, { version: version.version, digest: tag?.digest });
  sample('before-ui');
  current = 'normal-ollama-settings';
  await withCandidatePage(appDir, async ({ page, root: uiRoot }) => {
    candidateRoot = uiRoot;
    const request = path => page.evaluate(async path => { const reply = await window.dsGui.runtimeRequest(path, 'GET'); if (!reply.ok) throw new Error(reply.body); return JSON.parse(reply.body); }, path);
    const dialog = page.getByRole('dialog').filter({ has: page.locator('#initial-setup-title') });
    if (await dialog.isVisible()) await dialog.getByRole('button', { name: '关闭', exact: true }).first().click();
    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('tablist', { name: '设置分类', exact: true }).getByRole('tab', { name: '模型网关', exact: true }).click();
    await page.getByRole('button', { name: /^本地 Ollama/ }).click();
    assert.equal(await page.locator('[data-model-gateway-models] input[type=password]').count(), 0, 'no vendor API key needed');
    await page.getByLabel('接口地址', { exact: true }).fill(origin + '/v1');
    await page.getByRole('button', { name: '测试连接并拉取清单', exact: true }).click();
    await page.getByText('已读取实际模型清单；选择模型并应用后生效。', { exact: true }).waitFor();
    await page.getByLabel('默认对话模型', { exact: true }).selectOption(model);
    await page.getByRole('button', { name: '使用此模型并重新连接', exact: true }).click();
    await page.getByText(/模型设置已应用/).waitFor(); await waitForCandidateClients(page);
    const settings = await page.evaluate(() => window.dsGui.getSettings()), profile = settings.provider.providers.find(row => row.id === 'ollama');
    check('normal-ollama-settings', settings.agents.juscite.providerId === 'ollama' && settings.agents.juscite.model === model && profile.baseUrl === origin + '/v1' && profile.endpointFormat === 'chat_completions' && (await request('/v1/runtime/models')).configured === true);
    await page.getByRole('button', { name: /^← / }).click();
    await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '工作台', exact: true }).waitFor();
    const chat = async phase => {
      current = phase === 'normal' ? 'normal-local-chat' : 'privacy-local-chat';
      await page.locator('[data-u6-activity-rail]').getByRole('button', { name: '工作台', exact: true }).click();
      await page.evaluate(() => {
        window.__ollamaProbe = { events: [], started: performance.now() };
        window.__ollamaProbe.off = window.dsGui.onSseEvent(({ data }) => {
          for (const event of Array.isArray(data) ? data : [data]) {
            if (!['assistant_text_delta', 'usage', 'turn_completed', 'turn_failed', 'error'].includes(event?.kind)) continue;
            const payload = event.data || event;
            window.__ollamaProbe.events.push({ kind: event.kind, seq: event.seq, threadId: event.threadId, turnId: event.turnId,
              ms: performance.now() - window.__ollamaProbe.started, text: payload.item?.text, usage: payload.usage, tokens: payload.tokens });
          }
        });
      });
      await page.locator('.ds-chat-stage textarea').last().fill('这是本机隔离合成测试。请只用中文回答一句简短问候，不要调用工具。轮次：' + phase);
      await page.evaluate(() => { window.__ollamaProbe.started = performance.now(); window.__ollamaProbe.events = []; });
      const sent = performance.now();
      await page.getByRole('button', { name: '发送', exact: true }).click();
      try {
        await page.waitForFunction(() => window.__ollamaProbe.events.some(row => row.kind === 'assistant_text_delta' && row.text), undefined, { timeout: Math.max(1, 60000 - (performance.now() - sent)) });
        await page.waitForFunction(() => window.__ollamaProbe.events.some(row => ['turn_completed', 'turn_failed', 'error'].includes(row.kind)), undefined, { timeout: Math.max(1, 60000 - (performance.now() - sent)) });
        await page.getByRole('button', { name: '发送', exact: true }).waitFor({ timeout: Math.max(1, 60000 - (performance.now() - sent)) });
        const events = await page.evaluate(() => window.__ollamaProbe.events), delta = events.find(row => row.kind === 'assistant_text_delta' && row.text);
        const text = await page.locator('[data-message-anchor] .ds-chat-answer').last().innerText();
        const usage = events.filter(row => row.kind === 'usage');
        const loadedModels = await get('/api/ps');
        if (cpuOnly) assert.ok(loadedModels.models.some(row => row.name === model && row.size_vram === 0), 'explicit CPU-only condition uses zero model VRAM');
        const proof = { phase, firstAssistantDeltaMs: delta.ms, events, assistantText: text, usage, loadedModels, physicalOffline: 'NOT_RUN' }; chats.push(proof);
        check(phase === 'normal' ? 'normal-local-chat' : 'privacy-local-chat', text.trim().length > 0 && events.some(row => row.kind === 'turn_completed') && !events.some(row => ['turn_failed', 'error'].includes(row.kind)) && usage.some(row => row.usage?.completionTokens > 0), { firstAssistantDeltaMs: delta.ms, assistantChars: text.length, actualUsage: usage.map(row => row.usage) });
      } finally {
        const captured = await page.evaluate(() => { window.__ollamaProbe.off(); return { events: window.__ollamaProbe.events, elapsedMs: performance.now() - window.__ollamaProbe.started }; });
        writeFileSync(join(root, 'ollama-' + phase + '-sse.json'), JSON.stringify(captured, null, 2));
      }
      await page.screenshot({ path: join(root, 'ollama-' + phase + '.png') }); sample('after-' + phase);
    };
    assert.equal((await request('/v1/juscite.airplane.gate/state')).enabled, false);
    await chat('normal');
    current = 'privacy-one-click';
    await page.getByRole('button', { name: '打开本机脱敏', exact: true }).first().click();
    await page.getByRole('heading', { name: '本机隐私保护', exact: true }).waitFor();
    await page.getByRole('button', { name: '一键开启隐私保护', exact: true }).click();
    await page.getByRole('button', { name: '关闭隐私保护', exact: true }).waitFor();
    check('privacy-one-click', (await request('/v1/juscite.airplane.gate/state')).enabled === true);
    await chat('privacy');
    assert.equal((await request('/v1/juscite.airplane.gate/state')).enabled, true);
  });
  current = 'real-local-wire';
  assert.ok(child.exitCode === null && child.signalCode === null, 'the same owned local server handled both chats');
  check('real-local-wire', /GET\s+"\/v1\/models"/.test(stdout + stderr) && ((stdout + stderr).match(/POST\s+"\/v1\/chat\/completions"/g) || []).length >= 2 && !/POST\s+"\/api\/chat"/.test(stdout + stderr), { configuredProtocol: 'OpenAI chat_completions', model });
  sample('before-close');
} catch (error) { failure ||= error; failCurrent(error); console.error(error.stack); }
finally {
  try {
    current = 'owned-ollama-closed';
    if (child && child.exitCode === null && child.signalCode === null) {
      if (identity) ps(`$p=[Diagnostics.Process]::GetProcessById(${identity.pid}); if($p.StartTime.ToUniversalTime().Ticks.ToString() -ne ${quote(identity.startTicks)} -or $p.MainModule.FileName -ne ${quote(identity.exe)}){throw 'owned process identity changed'}; if(!$p.HasExited){& (Join-Path $env:SystemRoot 'System32/taskkill.exe') /PID $p.Id /T /F; if($LASTEXITCODE -ne 0 -and !$p.HasExited){throw 'owned taskkill failed'}}; $p.WaitForExit()`);
      else child.kill(); // Retained launch handle only; never an unverified historical PID.
    }
    if (child) {
      let closeTimer;
      try { await Promise.race([closePromise, new Promise((_, reject) => { closeTimer = setTimeout(() => reject(new Error('owned Ollama stdio did not close within15s')), 15000); })]); }
      finally { clearTimeout(closeTimer); }
      assert.ok(child.exitCode !== null || child.signalCode !== null, 'owned Ollama exit was observed');
      const listeners = JSON.parse(ps(`@(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | Select-Object OwningProcess) | ConvertTo-Json -Compress`) || '[]');
      check('owned-ollama-closed', (Array.isArray(listeners) ? listeners : [listeners]).length === 0, { code: child.exitCode, signal: child.signalCode, termination: 'identity-checked owned taskkill /PID /T /F + WaitForExit; not graceful0' });
    }
  } catch (error) { failure ||= error; failCurrent(error); console.error(error.stack); }
  writeFileSync(join(root, 'ollama.stdout.log'), stdout); writeFileSync(join(root, 'ollama.stderr.log'), stderr);
  writeFileSync(join(root, 'results.json'), JSON.stringify({ root, candidateRoot, appDir, assets, identity, origin, model, selectedDigest: selection.model.manifestSha256, executionCondition: cpuOnly ? 'cpu-only-explicit' : 'default-gpu-discovery', ownedServerOverrides: cpuOnly ? { CUDA_VISIBLE_DEVICES: '-1', OLLAMA_VULKAN: '0' } : {},
    physicalOffline: 'NOT_RUN', networkCapture: 'periodic snapshots of only owned Ollama server PID; children and intervening connections not covered', networkSamples, chats,
    checks: planned.map(id => checks.get(id) || { id, status: 'NOT_RUN' }), error: failure?.message }, null, 2));
  console.log('OLLAMA-CANDIDATE PASS=' + [...checks.values()].filter(row => row.status === 'PASS').length + ' FAIL=' + [...checks.values()].filter(row => row.status === 'FAIL').length + ' NOT_RUN=' + (planned.length - checks.size) + '/' + planned.length + '; ARTIFACTS=' + root);
}
process.exitCode = failure || checks.size !== planned.length ? 1 : 0;
