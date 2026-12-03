#!/usr/bin/env node
/** #136: real runtime HTTP gate + actual native supervisor cookie bridge; synthetic roots only.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, REPO_ROOT } from './rig.mjs';
const { check, finish } = makeChecks();
const root = mkdtempSync(join(tmpdir(), 'juscite-136-native-'));
const require = createRequire(join(REPO_ROOT, 'shell-source/package.json'));
const { transformSync, buildSync } = require('esbuild');
const compiled = transformSync(readFileSync(join(REPO_ROOT, 'shell-source/src/main/runtime-client.ts'), 'utf8'), { loader: 'ts', format: 'cjs', target: 'node26' }).code;
writeFileSync(join(root, 'runtime-client.cjs'), compiled);
let RuntimeSupervisor;
const originalLoad = Module._load;
try {
  // Only the unused Electron app symbol is stubbed; HTTP, processes and SQLite are real.
  Module._load = function (name, parent, isMain) { return name === 'electron' ? { app: {} } : originalLoad.call(this, name, parent, isMain); };
  ({ RuntimeSupervisor } = createRequire(import.meta.url)(join(root, 'runtime-client.cjs')));
} finally { Module._load = originalLoad; }
const runtimeData = join(root, 'runtime'), appRoot = join(root, 'app');
mkdirSync(join(appRoot, 'juscite/dist/cli'), { recursive: true });
writeFileSync(join(appRoot, 'juscite/package.json'), JSON.stringify({ type: 'module' }));
// Intercept every .env read with a synthetic marker; no real credential file is opened.
writeFileSync(join(appRoot, 'juscite/dist/cli/serve-entry.js'), `import fs from 'node:fs';import{syncBuiltinESMExports}from'node:module';
let reads=0;const read=fs.readFileSync,exists=fs.existsSync,isEnv=path=>String(path).replaceAll('\\\\','/').endsWith('/.env');
fs.existsSync=(path,...args)=>isEnv(path)?true:exists(path,...args);fs.readFileSync=(path,...args)=>{if(isEnv(path)){reads++;return 'JUSCITE_SYNTHETIC_ENV_MARKER=synthetic-intercept-only';}return read(path,...args)};
syncBuiltinESMExports();await import(${JSON.stringify(pathToFileURL(join(REPO_ROOT, 'runtime/dist/cli/serve-entry.js')).href)});
process.stdout.write('SYNTHETIC_ENV_READS='+reads+'\\n');process.stdout.write('SYNTHETIC_RUNTIME_NODE='+process.versions.node+';electron='+(process.versions.electron||'none')+'\\n');process.stdout.write('SYNTHETIC_PLUGINS_MANIFEST='+process.env.JUSCITE_PLUGINS_MANIFEST+'\\n');process.stdout.write('SYNTHETIC_OFFICE_PYTHON='+process.env.JUSCITE_OFFICE_PYTHON+'\\n');`);
const manifest = join(root, 'plugins.json');
writeFileSync(manifest, JSON.stringify({ version: 1, plugins: ['workspace', 'cases', 'data-provider', 'calc'].map(name => ({ source: join(REPO_ROOT, 'plugins/dsh-engine', name) })) }));
Object.assign(process.env, { JUSCITE_DELEGATE: 'stub', JUSCITE_PLUGINS_MANIFEST: manifest, DSH_HOME: join(root, 'dsh'),
  JUSCITE_CASES_DB: join(root, 'case-engine.db'), JUSCITE_CASES_DIR: join(root, 'engine'),
  JUSCITE_CASES_REGISTRY_DB: join(runtimeData, 'modules/cases.db'), JUSCITE_CASES_REGISTRY_ROOT: join(root, 'case-files'),
  JUSCITE_CALC_DB: join(root, 'calc.db'),
  JUSCITE_CLIENTS_BOOK_DB: join(runtimeData, 'modules/clients.db'), JUSCITE_EVIDENCE_DB: join(runtimeData, 'modules/evidence.db'), JUSCITE_EVIDENCE_ROOT: join(root, 'evidence') });
const logs = [];
buildSync({ entryPoints: [join(REPO_ROOT, 'shell-source/src/main/plugin-manifest.ts')], platform: 'node', format: 'cjs', bundle: true, outfile: join(root, 'plugin-manifest.cjs'), logLevel: 'error' });
const { PluginManifestOwner } = createRequire(import.meta.url)(join(root, 'plugin-manifest.cjs'));
const manifestOwner = new PluginManifestOwner({ dataDir: runtimeData, bundledPath: manifest });
const native = new RuntimeSupervisor({ appRoot, nodeExecutable: join(REPO_ROOT, 'vendor/node-runtime/node.exe'), officePython: 'py', pluginsManifestPath: () => manifestOwner.ensure(), dataDir: runtimeData, preferredPort: 0, approvalPolicy: 'auto',
  provider: () => ({ apiKey: 'synthetic-native-136', baseUrl: 'http://127.0.0.1:1/v1', model: 'synthetic-native-136', endpointFormat: 'chat_completions', imageInput: true }),
  onChildMessage: async () => null, onLog: line => logs.push(line) });
const prefix = '/v1/dsh/plugin-api/api/juscite-workspace/access/';
const api = async (action, body) => {
  const response = await native.request(prefix + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body));
  return { ...response, data: JSON.parse(response.body) };
};
let base;
try {
  await native.start(); base = native.baseUrl();
  check('native-start', 'actual supervisor starts isolated runtime', native.isReady() && native.processId() > 0);
  check('private-node', 'the native supervisor uses the actual pinned private Node channel', logs.some(line => line.includes('SYNTHETIC_RUNTIME_NODE=26.13.1;electron=none')));
  check('office-python-authority', 'the private Node child receives the native Office interpreter authority', logs.some(line => line.includes('SYNTHETIC_OFFICE_PYTHON=py')));
  check('native-manifest-owner', 'the real child consumes the same private manifest used by the native owner', manifestOwner.path !== manifest && logs.some(line => line.includes('SYNTHETIC_PLUGINS_MANIFEST=' + manifestOwner.path)));
  check('native-env-isolation', 'the actual native launcher skips adjacent .env before reading it', logs.some(line => line.includes('SYNTHETIC_ENV_READS=0')) && !logs.some(line => /SYNTHETIC_ENV_READS=[1-9]/.test(line)));
  const modelInput = JSON.parse((await native.request('/v1/runtime/models', 'GET')).body);
  check('native-image-authority', 'the actual private Node child reads the explicitly configured image capability from the native owner', modelInput.imageInput === true && modelInput.configured === false);
  let initial;
  for (let i = 0; i < 120; i++) {
    initial = await api('status');
    const bundles = await native.request('/v1/dsh/client-bundles', 'GET');
    if (initial.ok && JSON.parse(bundles.body).phase === 'final') break;
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(initial.ok, logs.slice(-8).join('\n'));
  check('default-off', 'uninitialized access protection preserves existing behavior', !initial.data.enabled && (await native.request('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', 'GET')).ok);
  const setup = await api('setup', { username: 'synthetic-lawyer', password: 'synthetic-password-136', confirmPassword: 'synthetic-password-136' });
  assert.ok(setup.ok, setup.body);
  check('setup-cookie', 'setup cookie is captured inside the native main-process bridge', setup.data.recoveryCodes.length === 8 && (await api('status')).data.authenticated);
  check('private-cookie', 'cookie is not exposed through the renderer-facing result', Object.keys(setup).sort().join(',') === 'body,data,ok,status');
  check('native-allowed', 'native calls carry authenticated cookie to existing case API', (await native.request('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', 'GET')).ok);
  const selfRead = await native.request('/v1/dsh/plugin-api/api/juscite-data-provider/cases', 'GET');
  const intake = await native.request('/v1/dsh/plugin-api/api/juscite-workspace/intake/state', 'GET');
  check('normal-intake-owner-mounted', 'the shipped workspace mounts the actual recognition leaf through its declared package files', intake.ok && JSON.parse(intake.body).configured === false && JSON.parse(intake.body).storageOwner === 'juscite-cases');
  check('native-self-read', 'an admitted plugin loopback preserves the same session instead of bypassing authentication', selfRead.ok && Array.isArray(JSON.parse(selfRead.body).cases));
  for (const path of ['/v1/dsh/plugin-api/api/juscite-cases/workbench/cases', '/v1/threads', '/v1/threads/synthetic/events']) {
    const response = await fetch(base + path); await response.arrayBuffer();
    check('direct-denied-' + path, 'direct HTTP cannot read business data without login, including SSE', response.status === 401);
  }
  const bootCode = await fetch(base + '/v1/dsh/client-bundles');
  check('login-bootstrap', 'only static plugin bootstrap stays available to render login UI', bootCode.ok && Array.isArray((await bootCode.json()).bundles));
  const elevated = await native.checkAccess(true);
  check('setup-separate-step-up', 'setup creates a login while sensitive operations retain their separate step-up requirement', !elevated.ok);
  await api('logout', {});
  check('logout', 'logout clears native cookie and blocks further business calls', !(await native.checkAccess()).ok && (await native.request('/v1/threads', 'GET')).status === 401);
  const login = await api('login', { username: 'synthetic-lawyer', password: 'synthetic-password-136' });
  check('login', 'login creates a new cookie and preserves ordinary access', login.ok && (await native.checkAccess()).ok);
  check('step-up-required', 'a plain login cannot reveal secrets or restore data', !(await native.checkAccess(true)).ok);
  check('financial-step-up', 'plain login cannot clear financial calculation records', (await native.request('/v1/dsh/plugin-api/api/juscite-calc/history-clear', 'POST', JSON.stringify({ confirm: true }))).status === 403);
  const step = await api('step-up', { currentPassword: 'synthetic-password-136' });
  check('step-up', 'password re-verification activates native sensitive-operation guard', step.ok && (await native.checkAccess(true)).ok);
  check('financial-verified', 'renewed verification reaches the actual calculator history owner', (await native.request('/v1/dsh/plugin-api/api/juscite-calc/history-clear', 'POST', JSON.stringify({ confirm: true }))).ok);
  const failedLogin = await api('login', { username: 'synthetic-lawyer', password: 'wrong-synthetic-password' });
  check('wrong-password', 'invalid login is rejected by the actual HTTP owner', failedLogin.status === 401);
  const pid = native.processId(); await native.stop();
  check('native-stop', 'native stop waits for owned runtime exit', !native.isReady() && native.processId() === undefined && pid > 0);
  await native.start();
  for (let i = 0; i < 120; i++) { const status = await api('status'); if (status.ok) break; await new Promise(r => setTimeout(r, 100)); }
  check('restart-relogin', 'persisted protection survives restart while login sessions expire', native.protectionConfigured() && !(await native.checkAccess()).ok && (await native.request('/v1/threads', 'GET')).status === 401);
} catch (error) {
  console.error('RUNTIME DIAGNOSTIC', logs.slice(-8).join('\n')); throw error;
} finally {
  await native.stop();
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-136-native-'));
  rmSync(root, { recursive: true, force: true });
}
process.exitCode = finish('PROBE-136-NATIVE');
