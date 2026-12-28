#!/usr/bin/env node
/** Real native IPC registry, private Node supervisor, P jobs, Python restore and persisted recovery.
 * Electron IPC/safeStorage transport are doubles; every process/file/account is synthetic.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { makeChecks, REPO_ROOT as repo } from './rig.mjs';
const root = mkdtempSync(join(tmpdir(), 'juscite-164-native-'));
const build = join(repo, 'runtime', '.probe-build-164-native-' + process.pid);
const compiled = spawnSync(process.execPath,
  [join(repo, 'runtime/node_modules/typescript/bin/tsc'), '-p', join(repo, 'runtime/tsconfig.json'), '--outDir', build],
  { encoding: 'utf8', windowsHide: true, timeout: 90000 });
assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
const require = createRequire(join(repo, 'shell-source/package.json')), { buildSync } = require('esbuild');
const { check, finish } = makeChecks(), handlers = new Map(), logs = [];
const dataDir = join(root, 'runtime'), profileDir = join(root, 'profile'), appRoot = join(root, 'app');
mkdirSync(join(appRoot, 'juscite/dist/cli'), { recursive: true });
writeFileSync(join(appRoot, 'juscite/package.json'), '{"type":"module"}');
writeFileSync(join(appRoot, 'juscite/dist/cli/serve-entry.js'), `await import(${JSON.stringify(pathToFileURL(join(build, 'cli/serve-entry.js')).href)});`);
const env = {
  JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_DELEGATE: 'stub', JUSCITE_OFFICE_PYTHON: 'py',
  DSH_HOME: join(root, 'dsh'), JUSCITE_CALC_DB: join(root, 'calc.db'), JUSCITE_DOCS_DB: join(root, 'docs.db'),
  JUSCITE_CASES_DB: join(root, 'case-engine.db'), JUSCITE_CASES_DIR: join(root, 'case-engine'),
  JUSCITE_CASES_REGISTRY_DB: join(dataDir, 'modules/cases.db'), JUSCITE_CASES_REGISTRY_ROOT: join(root, 'case-files'),
  JUSCITE_CLIENTS_BOOK_DB: join(dataDir, 'modules/clients.db'), JUSCITE_EVIDENCE_DB: join(dataDir, 'modules/evidence.db'),
  JUSCITE_EVIDENCE_ROOT: join(root, 'evidence'), JUSCITE_DATA_DIR: dataDir,
};
Object.assign(process.env, env);
const load = Module._load, electron = {
  app: { getPath: () => profileDir, getVersion: () => 'synthetic-164' }, ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {}, removeAllListeners() {} },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from('synthetic:' + value), decryptString: value => value.toString().slice(10) },
};
let RuntimeSupervisor, PluginManifestOwner, McpConfigurationOwner, SettingsStore, createBackupBridge, registerIpc, backupRecoveryPath;
try {
  for (const name of ['runtime-client', 'plugin-manifest', 'mcp-configuration', 'settings', 'backup-bridge', 'ipc']) buildSync({
    entryPoints: [join(repo, 'shell-source/src/main', name + '.ts')], platform: 'node', format: 'cjs', bundle: true,
    external: ['electron'], outfile: join(root, name + '.cjs'), logLevel: 'error',
  });
  Module._load = function (name, parent, isMain) { return name === 'electron' ? electron : load.call(this, name, parent, isMain); };
  ({ RuntimeSupervisor } = require(join(root, 'runtime-client.cjs')));
  ({ PluginManifestOwner } = require(join(root, 'plugin-manifest.cjs')));
  ({ McpConfigurationOwner } = require(join(root, 'mcp-configuration.cjs')));
  ({ SettingsStore } = require(join(root, 'settings.cjs')));
  ({ createBackupBridge, backupRecoveryPath } = require(join(root, 'backup-bridge.cjs')));
  ({ registerIpc } = require(join(root, 'ipc.cjs')));
} finally { Module._load = load; }
const bundled = join(root, 'bundled.json');
writeFileSync(bundled, JSON.stringify({ version: 1, plugins: [{ source: join(repo, 'plugins/dsh-engine/workspace'), config: { appearance: 'archive' } }] }));
const manifest = new PluginManifestOwner({ dataDir, bundledPath: bundled });
const settings = new SettingsStore(profileDir); settings.prepareSecrets();
const KEY = 'SYNTHETIC-164-PRIVATE-KEY', PASSWORD = 'Synthetic-164-password';
const MCP_KEY = 'SYNTHETIC-164-MCP-PRIVATE', CURRENT_MCP_KEY = 'SYNTHETIC-164-CURRENT-MCP';
const mcp = new McpConfigurationOwner(join(root, 'private', 'mcp.json'));
const mcpDocument = (key, timeoutMs, port, enabled = true) => ({ enabled: false, search: { mode: 'search', topKMax: 9 }, primaryLegalSource: 'wk', servers: {
  synthetic: { enabled, transport: 'streamable-http', url: `http://127.0.0.1:${port}/mcp?token=${key}`, headers: { Authorization: 'Bearer ' + key }, env: { SYNTHETIC_CREDENTIAL: key }, timeoutMs, prewarm: false, trustedWorkspaceRoots: [join(root, 'trusted')] },
  stdio: { enabled: false, command: process.execPath, args: ['--token', key], env: { SYNTHETIC_CREDENTIAL: key }, timeoutMs },
} });
mcp.set(JSON.stringify(mcpDocument(MCP_KEY, 1200, 1)));
settings.patch({ theme: 'light', agents: { juscite: { dataDir, apiKey: KEY } } });
let native, bridge, setterFailure = false, pickerCancelled = false;
const keychain = new Map();
const mount = () => {
  native = new RuntimeSupervisor({ appRoot, nodeExecutable: join(repo, 'vendor/node-runtime/node.exe'), dataDir, preferredPort: 0, approvalPolicy: 'auto',
    pluginsManifestPath: () => manifest.ensure(), maintenanceBlocked: () => existsSync(backupRecoveryPath(dataDir)),
    provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: 'chat_completions' }), onChildMessage: async () => null, onLog: line => logs.push(line) });
  bridge = createBackupBridge({ dataDir, pluginRoot: join(repo, 'plugins/dsh-engine/workspace'), python: 'py', runtime: native, manifest, mcpConfiguration: mcp,
    getSettings: () => settings.get(), applySettings: value => { settings.patch(value); if (setterFailure) throw new Error('synthetic setter refusal'); },
    chooseOutputDirectory: async () => pickerCancelled ? null : join(root, 'exports'),
    keychain: { get: async name => keychain.get(name) ?? null, set: async (name, value) => { keychain.set(name, value); }, delete: async name => { keychain.delete(name); } } });
  handlers.clear();
  registerIpc({ settings, runtime: native, maintenance: bridge, logs: { append: row => logs.push(JSON.stringify(row)) }, diagnostics: { record() {} },
    getMainWindow: () => null, broadcast() {} });
};
const invoke = (name, payload) => handlers.get(name)({}, payload);
const request = async (path, body) => {
  const response = await invoke('runtime:request', { path, method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { ...response, data: JSON.parse(response.body) };
};
const account = (action, body) => request('/v1/dsh/plugin-api/api/juscite-workspace/access/' + action, body);
const action = async payload => {
  const response = await invoke('backup:action', payload);
  if (!response.ok) throw Object.assign(new Error(response.code), response);
  return response.result;
};
const waitJob = async id => {
  for (let i = 0; i < 500; i++) { const value = await action({ action: 'status', job: id }); if (value.job.status !== 'running') return value.job; await new Promise(r => setTimeout(r, 30)); }
  throw new Error('synthetic job timeout');
};
const ready = async () => {
  for (let i = 0; i < 120; i++) {
    try { if ((await account('status')).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('synthetic owner mount timeout');
};
const login = async () => { assert.ok((await account('login', { username: 'synthetic_164', password: PASSWORD })).ok); };
const stepUp = async () => { assert.ok((await account('step-up', { currentPassword: PASSWORD })).ok); };
const profile = name => Object.fromEntries(['name', 'role', 'firm', 'license', 'phone', 'city', 'email', 'wechat'].map(field => [field, field === 'name' ? name : field === 'role' ? '执业律师' : '']));
const profilePath = '/v1/dsh/plugin-api/api/juscite-workspace/profile';
const prepare = async archivePath => {
  const value = await action({ action: 'prepare', archivePath, mode: 'replace' });
  const job = await waitJob(value.job); assert.equal(job.status, 'completed', JSON.stringify(job)); return job.id;
};
try {
  mount(); await native.start(); await ready();
  assert.ok((await account('setup', { username: 'synthetic_164', password: PASSWORD, confirmPassword: PASSWORD })).ok);
  const workspaceBefore = settings.get().workspaceRoot;
  const chosen = await action({ action: 'pick-output-directory' });
  check('output-picker-no-workspace-change', 'backup directory choice has no workspace-setting side effect', !chosen.cancelled && chosen.directory === join(root, 'exports') && settings.get().workspaceRoot === workspaceBefore);
  pickerCancelled = true;
  check('output-picker-cancel', 'cancelled backup picker returns no replacement directory', (await action({ action: 'pick-output-directory' })).cancelled === true);
  await request(profilePath, profile('SYNTHETIC-ARCHIVED-PROFILE'));
  const exported = await action({ action: 'export', outputDirectory: join(root, 'exports') });
  const exportedJob = await waitJob(exported.job); assert.equal(exportedJob.status, 'completed', JSON.stringify(exportedJob));
  check('ipc-export', 'actual IPC export traverses P async job and real Python ZIP', existsSync(exportedJob.result.archive));
  const zip = require('node:child_process').spawnSync('py', ['-3', '-c', 'import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); b=[z.read(n) for n in z.namelist()]; assert not any(sys.argv[2].encode() in x for x in b); assert any(b"light" in x for x in b)', exportedJob.result.archive, KEY], { windowsHide: true });
  check('native-settings-export', 'native owner includes shell preferences and excludes current credential bytes', zip.status === 0);
  const mcpZip = require('node:child_process').spawnSync('py', ['-3', '-c', 'import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); b=[z.read(n) for n in z.namelist()]; assert not any(sys.argv[2].encode() in x for x in b); p=json.loads(z.read("stores/mcp-settings/snapshot.json")); assert p["servers"]["synthetic"]["timeoutMs"]==1200; assert "url" not in p["servers"]["synthetic"]; assert "args" not in p["servers"]["stdio"]', exportedJob.result.archive, MCP_KEY], { windowsHide: true, encoding: 'utf8' });
  check('MCP-public-export', 'actual ZIP contains MCP preferences without header/env/URL/query/command arguments', mcpZip.status === 0);
  mcp.set(JSON.stringify(mcpDocument(CURRENT_MCP_KEY, 8800, 2, false)));
  await request(profilePath, profile('SYNTHETIC-LOCAL-PROFILE')); settings.patch({ theme: 'dark' });
  const localManifest = manifest.get(); localManifest.plugins[0].config.appearance = 'local'; manifest.set(localManifest);
  const job = await prepare(exportedJob.result.archive), originalPid = native.processId();
  const denied = await invoke('backup:action', { action: 'apply', job });
  check('native-step-up', 'apply refuses a plain login before stopping its runtime', !denied.ok && denied.code === 'access_step_up_required' && native.processId() === originalPid && !bridge.blocked());
  await stepUp();
  const applying = action({ action: 'apply', job });
  for (let i = 0; i < 200 && !bridge.blocked(); i++) await new Promise(r => setTimeout(r, 10));
  await assert.rejects(native.reconnect(), /备份恢复/);
  const state = await invoke('maintenance:state');
  check('maintenance-lock', 'native reconnect cannot reopen stores while maintenance owns them', state.blocked && state.busy && !JSON.stringify(state).includes(root));
  const restored = await applying; await ready();
  check('native-restore-restart', 'real restore settles configuration and audit before one new owned runtime', restored.restarted && restored.configurationPending === false && native.processId() !== originalPid && !bridge.blocked());
  check('relogin', 'restored business data remains locked until a fresh login', (await request(profilePath)).status === 401);
  await login();
  check('data-and-public-config', 'profile, shell appearance and plugin preferences use their actual owners', (await request(profilePath)).data.profile.name === 'SYNTHETIC-ARCHIVED-PROFILE' && settings.get().theme === 'light' && manifest.get().plugins[0].config.appearance === 'archive');
  check('credentials-stay-current', 'restore preserves private credentials and installed source identity', settings.runtime().apiKey === KEY && manifest.get().plugins[0].source === join(repo, 'plugins/dsh-engine/workspace'));
  const restoredMcp = JSON.parse(mcp.get(true).content);
  check('MCP-owner-restore', 'MCP preferences restore through their actual native file owner', restoredMcp.servers.synthetic.timeoutMs === 1200 && restoredMcp.servers.stdio.timeoutMs === 1200);
  check('MCP-authorities-stay-current', 'restoring preferences preserves current credentials, URL, argv, workspace authority and disabled state', restoredMcp.servers.synthetic.headers.Authorization === 'Bearer ' + CURRENT_MCP_KEY && restoredMcp.servers.synthetic.url.includes(':2/') && restoredMcp.servers.stdio.args[1] === CURRENT_MCP_KEY && restoredMcp.servers.synthetic.enabled === false && restoredMcp.enabled === false);
  await stepUp(); await action({ action: 'rollback', path: restored.rollback }); await ready(); await login();
  check('native-manual-rollback', 'manual rollback follows the same native stop/write/configuration/audit/restart path', (await request(profilePath)).data.profile.name === 'SYNTHETIC-LOCAL-PROFILE' && settings.get().theme === 'dark');
  check('MCP-manual-rollback', 'the same rollback point restores prior MCP public preferences', JSON.parse(mcp.get(true).content).servers.synthetic.timeoutMs === 8800);

  const brokenJob = await prepare(exportedJob.result.archive); await stepUp(); setterFailure = true;
  const failed = await invoke('backup:action', { action: 'apply', job: brokenJob });
  check('failure-blocks', 'failed configuration recovery persists a restart lock and leaves owned runtime stopped', !failed.ok && failed.code === 'backup_rollback_failed' && bridge.blocked() && !native.isReady());
  const journal = readFileSync(backupRecoveryPath(dataDir), 'utf8');
  check('journal-no-secrets', 'durable recovery context contains no password, session cookie or API key', !journal.includes(KEY) && !journal.includes(PASSWORD) && !journal.includes('juscite_access'));
  check('MCP-recovery-projection', 'durable recovery keeps MCP public preferences without any old or current credential', !journal.includes(MCP_KEY) && !journal.includes(CURRENT_MCP_KEY) && JSON.parse(journal).mcp.servers.synthetic.timeoutMs === 8800);
  await bridge.close(); await native.stop(); setterFailure = false;
  mount();
  await assert.rejects(native.start(), /备份恢复/);
  check('restart-fail-closed', 'a new native owner refuses automatic startup from the persisted recovery marker', !native.isReady());
  const bootstrap = await request('/v1/dsh/client-bundles');
  check('offline-p-bootstrap', 'same installed P client can render login/recovery without opening any business store', bootstrap.ok && JSON.parse(bootstrap.body).bundles[0].code.includes('juscite-workspace-client'));
  const privateStatus = await action({ action: 'recover' }).then(() => null, error => error.code);
  check('offline-login-required', 'persisted recovery does not bypass the original account', privateStatus === 'access_login_required');
  await login();
  const plain = await invoke('backup:action', { action: 'recover' });
  check('offline-step-up-required', 'offline login still requires renewed verification before repair', !plain.ok && plain.code === 'access_step_up_required');
  await stepUp();
  const recovered = await action({ action: 'recover' }); await ready(); await login();
  check('offline-real-recovery', 'new controller restores the verified pre-operation point through actual worker and owners', recovered.restarted && !bridge.blocked() && (await request(profilePath)).data.profile.name === 'SYNTHETIC-LOCAL-PROFILE' && settings.get().theme === 'dark');
  check('MCP-offline-recovery', 'persisted recovery restores public MCP preferences while keeping current credentials', JSON.parse(mcp.get(true).content).servers.synthetic.timeoutMs === 8800 && mcp.get(true).content.includes(CURRENT_MCP_KEY));
  const verified = await request('/v1/juscite.audit.ledger/verify');
  check('audit-chain', 'actual restored audit chain verifies after native completion and offline repair', verified.ok && verified.data.ok === true);
  check('private-manifest-not-bundle', 'public configuration writes keep the shipped default manifest immutable', JSON.parse(readFileSync(bundled, 'utf8')).plugins[0].config.appearance === 'archive' && manifest.path !== bundled);
  check('native-logs-no-credentials', 'native diagnostics contain neither passwords nor synthetic provider keys', !JSON.stringify(logs).includes(KEY) && !JSON.stringify(logs).includes(PASSWORD));
  const disconnected = native.child, exited = once(disconnected, 'exit'); disconnected.disconnect();
  await exited;
  check('desktop-parent-disconnect', 'actual private runtime drains its owned P services when desktop IPC disappears', disconnected.exitCode === 0);
} catch (error) {
  console.error('LAST NATIVE LOGS', logs.slice(-8)); throw error;
} finally {
  await bridge?.close(); await native?.stop();
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-164-native-'));
  rmSync(root, { recursive: true, force: true, maxRetries: 8 });
  assert.equal(resolve(build, '..'), resolve(repo, 'runtime'));
  rmSync(build, { recursive: true, force: true, maxRetries: 8 });
}
process.exitCode = finish('PROBE-164-NATIVE-BRIDGE');
