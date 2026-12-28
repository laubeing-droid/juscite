#!/usr/bin/env node
/** Real IPC registry + SettingsStore, synthetic credentials and isolated files.
 * Electron transport/safeStorage are doubles; OS keychain and installed app NOT_RUN.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks, REPO_ROOT } from './rig.mjs';
const root = mkdtempSync(join(tmpdir(), 'juscite-136-ipc-'));
const require = createRequire(join(REPO_ROOT, 'shell-source/package.json'));
const { buildSync } = require('esbuild');
const { check, finish } = makeChecks();
const handlers = new Map(), logs = [];
const electron = { app: { getPath: () => root, getVersion: () => 'synthetic-136' },
  ipcMain: { handle: (name, action) => handlers.set(name, action), on() {}, removeAllListeners() {} },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => value.toString() } };
const load = Module._load;
let SettingsStore, registerIpc, SECRET_MASK;
try {
  for (const name of ['ipc', 'settings']) buildSync({ entryPoints: [join(REPO_ROOT, 'shell-source/src/main', name + '.ts')],
    bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(root, name + '.cjs'), logLevel: 'error' });
  Module._load = function (name, parent, isMain) { return name === 'electron' ? electron : load.call(this, name, parent, isMain); };
  ({ SettingsStore, SECRET_MASK } = require(join(root, 'settings.cjs')));
  ({ registerIpc } = require(join(root, 'ipc.cjs')));
} finally { Module._load = load; }
let authenticated = false, elevated = false, reads = 0, offline = false, networkCalls = 0, upstreamError = false, lastHeaders;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_url, init) => {
  networkCalls++; lastHeaders = init.headers;
  return upstreamError ? new Response('synthetic-ipc-api-key rejected', { status: 401 }) : Response.json({ data: [{ id: 'synthetic-model-136' }] });
};
const settings = new SettingsStore(root, value => logs.push(value));
settings.prepareSecrets();
const id = 'synthetic-provider';
settings.patch({ provider: { providers: [{ id, name: 'Synthetic', baseUrl: 'https://models.synthetic.invalid/v1', endpointFormat: 'chat_completions', apiKey: 'synthetic-ipc-api-key', models: ['synthetic'] }] },
  agents: { juscite: { runtimeToken: 'synthetic-ipc-runtime-token' } } });
registerIpc({ settings, logs: { append: value => logs.push(value) }, runtime: {
  protectionConfigured: () => true, checkAccess: async stepUp => ({ ok: authenticated && (!stepUp || elevated), error: !authenticated ? 'access_login_required' : 'access_step_up_required' })
  , request: async path => {
    assert.equal(path, '/v1/juscite.airplane.gate/outbound-check');
    return { ok: !offline, status: offline ? 403 : 200, body: JSON.stringify(offline ? { code: 'policy_blocked' } : { allowed: true }) };
  }
}, files: { resolvePath: path => join(root, path), readText: () => { reads++; return { content: 'synthetic document', size: 18, truncated: false }; } },
  getMainWindow: () => null, broadcast: () => {} });
const invoke = (channel, body) => handlers.get(channel)({}, body);
try {
  await assert.rejects(invoke('file:read-workspace', { path: 'synthetic.txt' }), /access_login_required/);
  check('file-locked', 'native file handler denies unauthenticated requests before reading', reads === 0);
  const masked = await invoke('settings:get');
  check('masked', 'settings reads mask API credentials and runtime bearer without step-up', masked.provider.providers.find(row => row.id === id).apiKey === SECRET_MASK && masked.agents.juscite.runtimeToken === SECRET_MASK);
  check('metadata', 'masked credential status distinguishes configured keys', masked.accessProtectionConfigured === true && masked.credentialStatus['agents.juscite.runtimeToken'].configured === true);
  await assert.rejects(invoke('settings:set', { theme: 'dark' }), /access_login_required/);
  authenticated = true;
  const modelRequest = { providerId: id, baseUrl: 'https://models.synthetic.invalid/v1', endpointFormat: 'chat_completions', apiKey: SECRET_MASK };
  const models = await invoke('upstream:models-for-endpoint', modelRequest);
  check('opaque-model-key', 'normal model lookup resolves a bound masked credential only inside main', models.ok && models.modelIds.includes('synthetic-model-136') && lastHeaders.authorization === 'Bearer synthetic-ipc-api-key' && !JSON.stringify(models).includes('synthetic-ipc-api-key'));
  const beforeForeign = networkCalls;
  await assert.rejects(invoke('upstream:models-for-endpoint', { ...modelRequest, baseUrl: 'https://other.synthetic.invalid/v1' }), /被遮罩/);
  check('masked-key-bound', 'a masked saved credential cannot be redirected to another endpoint', networkCalls === beforeForeign);
  offline = true;
  const paused = await invoke('upstream:models-for-endpoint', modelRequest);
  check('models-paused', 'privacy protection blocks native model discovery before any network request', paused.ok === false && networkCalls === beforeForeign);
  offline = false; upstreamError = true;
  const rejected = await invoke('upstream:models-for-endpoint', modelRequest); upstreamError = false;
  check('model-error-redaction', 'upstream credential echoes never enter renderer-facing model errors', rejected.ok === false && !JSON.stringify(rejected).includes('synthetic-ipc-api-key'));
  const saved = await invoke('settings:set', { theme: 'dark', provider: masked.provider, agents: { juscite: { runtimeToken: SECRET_MASK } }, credentialStatus: masked.credentialStatus, credentialsRedacted: true, accessProtectionConfigured: false });
  check('ordinary-edit', 'authenticated appearance edits preserve masked secrets', saved.theme === 'dark' && settings.get().provider.providers.find(row => row.id === id).apiKey === 'synthetic-ipc-api-key' && settings.get().agents.juscite.runtimeToken === 'synthetic-ipc-runtime-token');
  const changedEndpoint = settings.get().provider.providers.map(row => row.id === id
    ? { ...row, baseUrl: 'http://127.0.0.1:1' } : { ...row, apiKey: SECRET_MASK });
  await assert.rejects(invoke('settings:set', { provider: { providers: changedEndpoint } }), /access_step_up_required/);
  check('endpoint-gated', 'changing a configured provider endpoint requires renewed verification', true);
  await assert.rejects(invoke('settings:set', { agents: { juscite: { runtimeToken: 'synthetic-new-token' } } }), /access_step_up_required/);
  check('token-gated', 'changing runtime credentials requires renewed verification', true);
  check('file-login', 'authenticated native file read uses the actual registered handler', (await invoke('file:read-workspace', { path: 'synthetic.txt' })).content === 'synthetic document' && reads === 1);
  elevated = true;
  const revealed = await invoke('settings:get');
  check('verified-reveal', 'successful step-up reveals current credentials through their owner', revealed.provider.providers.find(row => row.id === id).apiKey === 'synthetic-ipc-api-key' && revealed.agents.juscite.runtimeToken === 'synthetic-ipc-runtime-token');
  elevated = false;
  check('expiry-remasks', 'expired step-up masks the next credential snapshot', (await invoke('settings:get')).agents.juscite.runtimeToken === SECRET_MASK);
  const disk = readFileSync(join(root, 'juscite-settings.json'), 'utf8');
  check('metadata-off-disk', 'read-only projection fields and placeholders never persist', !['credentialStatus', 'credentialsRedacted', 'accessProtectionConfigured', SECRET_MASK].some(text => disk.includes(text)));
  check('logs-no-secrets', 'logs contain no synthetic credential values', !JSON.stringify(logs).includes('synthetic-ipc-api-key') && !JSON.stringify(logs).includes('synthetic-ipc-runtime-token'));
} finally { globalThis.fetch = originalFetch; rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
process.exitCode = finish('PROBE-136-IPC');
