#!/usr/bin/env node
/** Actual source Electron/preload/IPC/safeStorage and private Node/P/Python backup.
 * Isolated miniature app only; no product main, production installation or profile.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundleRuntimeCli } from '../packaging/scripts/bundle-runtime-cli.mjs';
const repo = fileURLToPath(new URL('..', import.meta.url)), root = mkdtempSync(join(tmpdir(), 'juscite-164-electron-'));
const runtimeBuild = join(repo, 'runtime', '.probe-build-164-electron-' + process.pid);
const shell = join(repo, 'shell-source'), executable = join(shell, 'node_modules/electron/dist/electron.exe');
const wire = readFileSync(executable), sentinel = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'), at = wire.indexOf(sentinel);
assert.ok(at >= 0 && wire[at + sentinel.length] === 1 && wire[at + sentinel.length + 2] === 49);
async function runFixture(config) {
  const { app, BrowserWindow, safeStorage, session } = require('electron');
  const { join } = require('node:path'), fs = require('node:fs');
  app.setPath('userData', join(config.root, 'profile')); app.setPath('crashDumps', join(config.root, 'crashes')); app.disableHardwareAcceleration();
  fs.mkdirSync(join(config.root, 'session')); app.setPath('sessionData', join(config.root, 'session'));
  let native, bridge, window, cacheServer, passed = 0;
  const check = (name, value) => { if (!value) throw new Error(name); passed++; console.log('PASS ' + name); };
  try {
    await app.whenReady();
    check('actual-current-Electron', process.versions.electron === config.electronVersion && process.versions.node.startsWith('24.'));
    const { RuntimeSupervisor } = require(join(config.compiled, 'main/runtime-client.js'));
    const { PluginManifestOwner } = require(join(config.compiled, 'main/plugin-manifest.js'));
    const { SettingsStore } = require(join(config.compiled, 'main/settings.js'));
    const { SecretStore } = require(join(config.compiled, 'main/secure-store.js'));
    const { createBackupBridge, backupRecoveryPath } = require(join(config.compiled, 'main/backup-bridge.js'));
    const { registerIpc } = require(join(config.compiled, 'main/ipc.js'));
    check('actual-Windows-encryption', safeStorage.isEncryptionAvailable());
    const settings = new SettingsStore(join(config.root, 'profile')); settings.prepareSecrets();
    settings.patch({ theme: 'light', agents: { juscite: { dataDir: config.dataDir, apiKey: 'SYNTHETIC-ELECTRON-164-KEY' } } });
    const secrets = new SecretStore(join(config.root, 'profile'));
    const manifest = new PluginManifestOwner({ dataDir: config.dataDir, bundledPath: config.manifest });
    native = new RuntimeSupervisor({ appRoot: config.appRoot, nodeExecutable: config.nodeExecutable, dataDir: config.dataDir,
      officePython: config.officePython,
      pluginsManifestPath: () => manifest.ensure(), maintenanceBlocked: () => fs.existsSync(backupRecoveryPath(config.dataDir)),
      preferredPort: 0, approvalPolicy: 'auto', provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: 'chat_completions' }), onChildMessage: async () => null, onLog() {} });
    bridge = createBackupBridge({ dataDir: config.dataDir, pluginRoot: config.pluginRoot, python: config.officePython, runtime: native, manifest,
      getSettings: () => settings.get(), applySettings: value => { settings.patch(value); }, chooseOutputDirectory: async () => null,
      keychain: { get: async name => secrets.get('runtime.plugins.juscite.bridge.juscite-workspace.' + name) ?? null,
        set: async (name, value) => { secrets.set('runtime.plugins.juscite.bridge.juscite-workspace.' + name, value); },
        delete: async name => { secrets.delete('runtime.plugins.juscite.bridge.juscite-workspace.' + name); } } });
    registerIpc({ settings, secrets, runtime: native, maintenance: bridge, httpCache: session.defaultSession, noticesPath: config.noticesPath, logs: { append() {} }, diagnostics: { record() {} }, getMainWindow: () => window, broadcast() {} });
    await native.start();
    for (let i = 0; i < 120; i++) {
      const response = await native.request('/v1/dsh/plugin-api/api/juscite-workspace/access/status', 'GET');
      if (response.ok) break;
      await new Promise(done => setTimeout(done, 100));
    }
    window = new BrowserWindow({ show: false, webPreferences: { preload: join(config.compiled, 'preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    cacheServer = require('node:http').createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'public, max-age=3600' }); response.end('<!doctype html><title>Synthetic HTTP cache</title>' + 'synthetic-cache-only '.repeat(4096)); });
    await new Promise(done => cacheServer.listen(0, '127.0.0.1', done));
    await window.loadURL('http://127.0.0.1:' + cacheServer.address().port + '/synthetic-cache');
    await window.loadFile(config.html);
    const rendererResult = await window.webContents.executeJavaScript(`(async () => {
      const api = window.dsGui;
      const request = async (path, body) => { const reply = await api.runtimeRequest(path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body)); if(!reply.ok) throw Error('owner HTTP ' + reply.status); return JSON.parse(reply.body); };
      const action = async payload => { const reply = await api.backupAction(payload); if(!reply.ok)throw Error(reply.code); return reply.result; };
      const wait = async id => { for(let i=0;i<500;i++){const value=await action({action:'status',job:id});if(value.job.status!=='running'){if(value.job.status!=='completed')throw Error(value.job.code||value.job.status);return value.job;}await new Promise(r=>setTimeout(r,30));}throw Error('job timeout'); };
      if(typeof api.backupAction!=='function'||typeof api.getMaintenanceState!=='function')throw Error('preload API missing');
      let cache;for(let i=0;i<30;i++){cache=await api.getCacheState();if(cache.bytes>0)break;await new Promise(r=>setTimeout(r,50));}
      const cleared=await api.clearHttpCache(), notices=await api.getBundledNotices();
      const profile = name => ({name,role:'执业律师',firm:'',license:'',phone:'',city:'',email:'',wechat:''});
      const path='/v1/dsh/plugin-api/api/juscite-workspace/profile';
      await request(path,profile('SYNTHETIC-ELECTRON-ARCHIVE'));
      const exported=await action({action:'export',outputDirectory:${JSON.stringify(join(config.root, 'exports'))}}), archive=await wait(exported.job);
      await request(path,profile('SYNTHETIC-ELECTRON-LOCAL'));await api.setSettings({theme:'dark'});
      const prepared=await action({action:'prepare',archivePath:archive.result.archive,mode:'replace'});await wait(prepared.job);
      const restored=await action({action:'apply',job:prepared.job});
      for(let i=0;i<120;i++){try{const response=await api.runtimeRequest(path,'GET');if(response.ok){const value=JSON.parse(response.body);return {preload:api.platform,restored,profile:value.profile,theme:(await api.getSettings()).theme,maintenance:await api.getMaintenanceState(),cache,cleared,notices};}}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('restored owner not ready');
    })()`);
    check('actual-sandbox-preload-and-IPC', rendererResult.preload === 'win32');
    check('actual-isolated-HTTP-cache', rendererResult.cache.scope === 'electron-http-cache' && rendererResult.cache.bytes > 0 && app.getPath('sessionData') === join(config.root, 'session'));
    check('actual-cache-clear-and-M19', rendererResult.cleared.bytesBefore > 0 && rendererResult.cleared.bytesAfter === 0 && rendererResult.cleared.audit.recorded === true);
    check('actual-bundled-notices', rendererResult.notices.text === fs.readFileSync(config.noticesPath, 'utf8'));
    check('actual-IPC-P-Python-restore', rendererResult.restored.restarted && rendererResult.restored.configurationPending === false && rendererResult.profile.name === 'SYNTHETIC-ELECTRON-ARCHIVE');
    check('actual-settings-owner', rendererResult.theme === 'light' && settings.runtime().apiKey === 'SYNTHETIC-ELECTRON-164-KEY');
    check('actual-secret-at-rest', !fs.readFileSync(join(config.root, 'profile/juscite-settings.json'), 'utf8').includes('SYNTHETIC-ELECTRON-164-KEY'));
    check('actual-maintenance-settled', !rendererResult.maintenance.blocked && !rendererResult.maintenance.busy);
    check('isolated-source-profile', app.getPath('userData') === join(config.root, 'profile'));
    await window.webContents.executeJavaScript("window.dsGui.runDesktopCommand('zoomOut')");
    check('actual-preload-zoom-out', window.webContents.getZoomLevel() === -0.5);
    await window.webContents.executeJavaScript("window.dsGui.runDesktopCommand('zoomIn')");
    check('actual-preload-zoom-in', window.webContents.getZoomLevel() === 0);
    window.webContents.setZoomLevel(1);
    await window.webContents.executeJavaScript("window.dsGui.runDesktopCommand('resetZoom')");
    check('actual-preload-reset-zoom', window.webContents.getZoomLevel() === 0);
    console.log('PROBE-164-ELECTRON-BRIDGE: ALL PASS (' + passed + ' checks)');
  } catch (error) { console.error(error.stack); process.exitCode = 1; }
  finally {
    try { await bridge?.close(); await native?.stop(); } catch (error) { console.error(error.stack); process.exitCode = 1; }
    if (cacheServer) await new Promise(done => cacheServer.close(done));
    window?.destroy(); app.exit(process.exitCode || 0);
  }
}
try {
  const runtimeCompile = spawnSync(process.execPath, [join(repo, 'runtime/node_modules/typescript/bin/tsc'), '-p', join(repo, 'runtime/tsconfig.json'), '--outDir', runtimeBuild], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  assert.equal(runtimeCompile.status, 0, runtimeCompile.stdout + runtimeCompile.stderr);
  const runtimeEntry = join(runtimeBuild, 'cli/serve-entry.bundle.js');
  await bundleRuntimeCli({ entryPoint: join(runtimeBuild, 'cli/serve-entry.js'), outfile: runtimeEntry });
  const buildRoot = join(root, 'shell'), compiled = join(buildRoot, 'out');
  mkdirSync(join(buildRoot, 'scripts'), { recursive: true });
  const compile = spawnSync(process.execPath, [join(shell, 'node_modules/typescript/bin/tsc'), '-p', join(shell, 'tsconfig.node.json'), '--outDir', compiled], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
  copyFileSync(join(shell, 'scripts/build-preload.mjs'), join(buildRoot, 'scripts/build-preload.mjs'));
  const preload = spawnSync(process.execPath, [join(buildRoot, 'scripts/build-preload.mjs')], { encoding: 'utf8', windowsHide: true });
  assert.equal(preload.status, 0, preload.stdout + preload.stderr);
  const dataDir = join(root, 'runtime'), appRoot = join(root, 'app');
  mkdirSync(join(appRoot, 'juscite/dist/cli'), { recursive: true }); mkdirSync(join(root, 'crashes'));
  writeFileSync(join(appRoot, 'juscite/package.json'), '{"type":"module"}');
  writeFileSync(join(appRoot, 'juscite/dist/cli/serve-entry.js'), `await import(${JSON.stringify(pathToFileURL(runtimeEntry).href)});`);
  const manifest = join(root, 'plugins.json'); writeFileSync(manifest, JSON.stringify({ version: 1, plugins: [{ source: join(repo, 'plugins/dsh-engine/workspace') }] }));
  const html = join(root, 'fixture.html'); writeFileSync(html, '<!doctype html><meta charset="utf-8"><title>Synthetic maintenance probe</title><p>Synthetic local backup</p>');
  const config = { root, compiled, dataDir, appRoot, manifest, html, noticesPath: join(repo, 'packaging/THIRD-PARTY-NOTICES.md'), nodeExecutable: join(repo, 'vendor/node-runtime/node.exe'), officePython: join(repo, 'packaging/assets-src/office-runtime/python/python.exe'), pluginRoot: join(repo, 'plugins/dsh-engine/workspace'), electronVersion: JSON.parse(readFileSync(join(shell, 'node_modules/electron/package.json'), 'utf8')).version };
  const script = join(root, 'probe.cjs'); writeFileSync(script, '(' + runFixture.toString() + ')(' + JSON.stringify(config) + ');');
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT', 'PROGRAMFILES', 'ProgramFiles(x86)'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_DELEGATE: 'stub', DSH_HOME: join(root, 'dsh'),
    JUSCITE_DATA_DIR: dataDir, JUSCITE_CALC_DB: join(root, 'calc.db'), JUSCITE_DOCS_DB: join(root, 'docs.db'), JUSCITE_CASES_DB: join(root, 'cases.db'), JUSCITE_CASES_DIR: join(root, 'cases'), JUSCITE_CASES_REGISTRY_DB: join(dataDir, 'modules/cases.db'), JUSCITE_CASES_REGISTRY_ROOT: join(root, 'case-files'), JUSCITE_CLIENTS_BOOK_DB: join(dataDir, 'modules/clients.db'), JUSCITE_EVIDENCE_DB: join(dataDir, 'modules/evidence.db'), JUSCITE_EVIDENCE_ROOT: join(root, 'evidence') });
  const result = spawnSync(executable, [script, '--user-data-dir=' + join(root, 'profile')], { env, cwd: root, windowsHide: true, encoding: 'utf8', timeout: 120000 });
  console.log(result.stdout);
  if (result.error || result.status !== 0) { console.error(result.stderr); throw result.error || new Error('isolated_source_electron_failed:' + result.status); }
  console.log('NOT_RUN installed candidate, clean-account install/upgrade, or product-main quit; no production profile loaded');
} finally {
  assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(root.includes('juscite-164-electron-'));
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  assert.equal(dirname(resolve(runtimeBuild)), resolve(repo, 'runtime'));
  rmSync(runtimeBuild, { recursive: true, force: true, maxRetries: 10 });
}
