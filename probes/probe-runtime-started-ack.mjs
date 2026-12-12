#!/usr/bin/env node
/** Actual private Node/R plus real native supervisor. No GUI, provider or whole pool.
 * The existing boot-artifact22/freshness probe is unchanged and remains separate.
 */
// @cat: 守卫
import assert from 'node:assert/strict';
import Module, { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const repo = fileURLToPath(new URL('..', import.meta.url)), self = fileURLToPath(import.meta.url);
const arg = (name, fallback) => process.argv.includes(name) ? resolve(process.argv[process.argv.indexOf(name) + 1]) : fallback;
if (process.argv[2] !== '--worker') {
  const dist = arg('--runtime-dist', join(repo, 'runtime/dist')), node = arg('--node', join(repo, 'vendor/node-runtime/node.exe'));
  const shell = arg('--shell-source', join(repo, 'shell-source/src/main/runtime-client.ts'));
  assert.ok(existsSync(node) && existsSync(join(dist, 'cli/serve-entry.js')) && existsSync(shell), 'explicit fresh R/private Node/S source required');
  const out = join(repo, 'probes/out'); mkdirSync(out, { recursive: true }); const root = mkdtempSync(join(out, 'runtime-started-ack-'));
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  for (const [key, part] of Object.entries({ HOME: 'home', USERPROFILE: 'home', APPDATA: 'home/AppData/Roaming', LOCALAPPDATA: 'home/AppData/Local', PROGRAMDATA: 'program-data', TEMP: 'tmp', TMP: 'tmp', DSH_HOME: 'dsh' })) {
    env[key] = join(root, part); mkdirSync(env[key], { recursive: true });
  }
  Object.assign(env, { JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_DELEGATE: 'stub' });
  console.log('ARTIFACTS=' + root);
  const child = spawn(node, [self, '--worker', root, dist, shell], { env, cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = ''; child.stdout.on('data', chunk => { stdout += chunk; process.stdout.write(chunk); }); child.stderr.on('data', chunk => { stderr += chunk; process.stderr.write(chunk); });
  child.once('error', error => { throw error; });
  const code = await new Promise(done => child.once('close', done));
  writeFileSync(join(root, 'stdout.log'), stdout); writeFileSync(join(root, 'stderr.log'), stderr); process.exitCode = code ?? 1;
} else {
  const [root, dist, shell] = process.argv.slice(3), entry = join(dist, 'cli/serve-entry.js');
  const planned = ['private-node26', 'ipc-before-ack-no-apply', 'ipc-before-ack-mounting', 'ipc-health-before-ack', 'ipc-ack-heavy-final', 'ipc-duplicate-ack-once', 'ipc-normal-exit', 'abort-before-ack-no-apply', 'standalone-auto-mount', 'standalone-owned-exit', 'native-real-r-healthy', 'native-real-r-heavy-final', 'native-real-r-exit', 'near-budget-health-before-ack', 'near-budget-native10s', 'near-budget-heavy-after-ready', 'near-budget-native-exit', 'late-health-timeout', 'late-health-no-ack-or-port', 'late-health-owned-exit', 'native10s-unchanged'];
  const checks = new Map(), runs = [], secrets = new Map(); let failure;
  const check = (id, ok, detail) => { checks.set(id, { id, status: ok ? 'PASS' : 'FAIL', detail }); console.log((ok ? 'PASS ' : 'FAIL ') + id); assert.ok(ok, id); };
  const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const until = async (condition, ms = 20000) => { const end = performance.now() + ms; while (performance.now() < end) { if (await condition()) return; await pause(30); } throw Error('bounded ACK fixture wait expired'); };
  const lines = path => existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').filter(Boolean) : [];
  const http = (port, path, timeoutMs = 2000) => new Promise((done, reject) => {
    const req = request({ host: '127.0.0.1', port, path, timeout: timeoutMs }, res => { let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; }); res.on('end', () => { try { done({ status: res.statusCode, value: JSON.parse(body) }); } catch (error) { reject(error); } }); res.on('error', reject); });
    req.on('timeout', () => req.destroy(Error('owned HTTP timeout'))); req.on('error', reject); req.end();
  });
  const ipc = (child, type) => new Promise((done, reject) => child.send({ type }, error => error ? reject(error) : done()));
  const fixture = name => {
    const dir = join(root, name), marker = join(dir, 'heavy.log'), source = join(dir, 'heavy-p'), manifest = join(dir, 'plugins.json');
    put(join(source, 'package.json'), JSON.stringify({ name: '@synthetic/ack-heavy', version: '1.0.0', type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }));
    put(join(source, 'cordis.patch.yml'), '- insert:\n    - id: ack-heavy\n      name: "@synthetic/ack-heavy"\n');
    put(join(source, 'index.js'), `import{appendFileSync}from'node:fs';export const name='@synthetic/ack-heavy';export function apply(ctx){appendFileSync(${JSON.stringify(marker)},'start\\n');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,3200);appendFileSync(${JSON.stringify(marker)},'end\\n');ctx.effect(()=>()=>appendFileSync(${JSON.stringify(marker)},'dispose\\n'));}`);
    put(manifest, JSON.stringify({ version: 1, plugins: [{ source }] })); return { name, dir, marker, manifest };
  };
  const raw = (name, withIpc) => {
    const f = fixture(name), run = { name, actualR: true, events: [], stdout: '', stderr: '' }, start = performance.now(); runs.push(run);
    const child = spawn(process.execPath, [entry, '--host', '127.0.0.1', '--port', '0', '--data-dir', join(f.dir, 'data'), '--insecure'], { cwd: f.dir, env: { ...process.env, JUSCITE_PLUGINS_MANIFEST: f.manifest }, windowsHide: true, stdio: withIpc ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'] });
    run.pid = child.pid; const closed = new Promise(done => child.once('close', (code, signal) => { run.exit = { code, signal, ms: performance.now() - start }; done(); }));
    child.once('error', error => { run.error = error.message; });
    child.stdout.on('data', chunk => { run.stdout += chunk; const line = run.stdout.split('\n').slice(0, -1).find(line => line.startsWith('JUSCITE_READY ')); if (line && !run.ready) { run.ready = JSON.parse(line.slice(14)); run.readyMs = performance.now() - start; } });
    child.stderr.on('data', chunk => { run.stderr += chunk; });
    if (withIpc) child.on('message', message => { if (message?.jusciteKeychain !== 1) return; if (message.op === 'set') secrets.set(message.name, message.value); if (message.op === 'delete') secrets.delete(message.name); if (child.connected) child.send({ jusciteKeychain: 1, id: message.id, ok: true, ...(message.op === 'get' ? { value: secrets.get(message.name) ?? null } : {}) }); });
    const stop = async () => {
      if (!run.exit && child.connected) { try { await ipc(child, 'juscite-runtime-shutdown'); } catch (error) { run.shutdownSendError = error.message; } }
      else if (!run.exit) { run.standaloneOwnedTermination = true; child.kill(); }
      const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { run.forcedStop = true; child.kill(); } }, 5000);
      try { await closed; } finally { clearTimeout(timer); }
    };
    return { f, run, child, closed, stop };
  };
  const final = async c => { let state; await until(async () => { state = await http(c.run.ready.port, '/v1/dsh/client-bundles', 15000); return state.value.phase === 'final'; }); return state.value; };
  try {
    check('private-node26', Number(process.versions.node.split('.')[0]) >= 26 && !process.versions.electron, { executable: process.execPath, version: process.versions.node });
    const c = raw('ipc', true);
    try {
      await until(() => c.run.ready || c.run.exit, 10000); assert.ok(c.run.ready, c.run.stderr); await pause(300);
      check('ipc-before-ack-no-apply', !existsSync(c.f.marker));
      check('ipc-before-ack-mounting', (await http(c.run.ready.port, '/v1/dsh/client-bundles')).value.phase === 'mounting');
      check('ipc-health-before-ack', (await http(c.run.ready.port, '/health')).status === 200);
      await ipc(c.child, 'juscite-runtime-started'); await final(c);
      await until(() => /started=1, failed=0, skipped=0/.test(c.run.stderr));
      check('ipc-ack-heavy-final', lines(c.f.marker).filter(row => row === 'end').length === 1 && /started=1, failed=0, skipped=0/.test(c.run.stderr));
      await ipc(c.child, 'juscite-runtime-started'); await ipc(c.child, 'juscite-runtime-started'); await pause(100);
      check('ipc-duplicate-ack-once', lines(c.f.marker).filter(row => row === 'start').length === 1 && (c.run.stderr.match(/dsh plugins ready: phase=final/g) || []).length === 1);
    } finally { await c.stop(); }
    check('ipc-normal-exit', c.run.exit.code === 0 && lines(c.f.marker).includes('dispose'), c.run.exit);
    const aborted = raw('aborted', true);
    try { await until(() => aborted.run.ready || aborted.run.exit, 10000); assert.ok(aborted.run.ready); await ipc(aborted.child, 'juscite-runtime-shutdown'); if (aborted.child.connected) aborted.child.send({ type: 'juscite-runtime-started' }, error => { aborted.run.lateAckSendError = error?.code; }); await aborted.stop(); }
    finally { if (!aborted.run.exit) await aborted.stop(); }
    check('abort-before-ack-no-apply', aborted.run.exit.code === 0 && !existsSync(aborted.f.marker), aborted.run);
    const standalone = raw('standalone', false);
    try { await until(() => standalone.run.ready || standalone.run.exit, 10000); assert.ok(standalone.run.ready); await final(standalone); check('standalone-auto-mount', lines(standalone.f.marker).filter(row => row === 'end').length === 1); }
    finally { await standalone.stop(); }
    check('standalone-owned-exit', !!standalone.run.exit, { ...standalone.run.exit, note: 'Windows no-IPC standalone is stopped with retained child handle; not graceful0 evidence' });

    const require = createRequire(join(repo, 'shell-source/package.json')), { transformSync } = require('esbuild');
    const module = new Module(join(root, 'runtime-client.cjs')); module.require = name => name === 'electron' ? { app: {} } : require(name);
    module._compile(transformSync(readFileSync(shell, 'utf8'), { loader: 'ts', format: 'cjs', target: 'node26' }).code, join(root, 'runtime-client.cjs'));
    const { RuntimeSupervisor, STARTUP_BUDGET_MS } = module.exports;
    const native = (name, appRoot, manifest) => { const run = { name, actualS: true, logs: [] }; runs.push(run); return { run, instance: new RuntimeSupervisor({ appRoot, nodeExecutable: process.execPath, dataDir: join(root, name, 'native-data'), preferredPort: 0, approvalPolicy: 'auto', pluginsManifestPath: () => manifest, provider: () => ({ apiKey: '', baseUrl: '', model: '', endpointFormat: 'chat_completions' }), onChildMessage: async () => null, onLog: line => run.logs.push({ ms: performance.now(), line }) }) }; };
    const f = fixture('native-real'), appRoot = join(f.dir, 'app');
    // Only entry location is adapted; the imported CLI and its loader are the real compiled R.
    put(join(appRoot, 'juscite/boot/serve-entry.js'), `import ${JSON.stringify(pathToFileURL(entry).href)};`); put(join(appRoot, 'juscite/package.json'), '{"type":"module"}');
    const real = native('native-real', appRoot, f.manifest), nativeStart = performance.now();
    try {
      await real.instance.start(); real.run.readyMs = performance.now() - nativeStart;
      check('native-real-r-healthy', real.instance.isReady() && real.run.readyMs <= 10000, { readyMs: real.run.readyMs });
      await until(() => lines(f.marker).includes('end'));
      check('native-real-r-heavy-final', JSON.parse((await real.instance.request('/v1/dsh/client-bundles', 'GET')).body).phase === 'final' && lines(f.marker).filter(row => row === 'start').length === 1);
    } finally { await real.instance.stop(); }
    check('native-real-r-exit', !real.instance.processId() && lines(f.marker).includes('dispose'));
    const synthetic = (name, readyDelay, healthDelay, mountDelay) => {
      const dir = join(root, name), marker = join(dir, 'wire.jsonl'), clock = join(dir, 'clock.json'), app = join(dir, 'app');
      put(join(app, 'juscite/package.json'), '{"type":"module"}');
      put(join(app, 'juscite/boot/serve-entry.js'), `import{createServer}from'node:http';import{appendFileSync,readFileSync}from'node:fs';const wall=JSON.parse(readFileSync(${JSON.stringify(clock)},'utf8')).start;const mark=x=>appendFileSync(${JSON.stringify(marker)},JSON.stringify({kind:x,at:Date.now()})+'\\n');let mounted=false;const server=createServer((req,res)=>{if(req.url==='/health'){mark('health-request');setTimeout(()=>{mark('health200');res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({status:'ok',service:'juscite',mode:'serve'}))},${healthDelay < 0 ? 'Math.max(0,wall+10200-Date.now())' : healthDelay})}else{res.writeHead(404);res.end()}});setTimeout(()=>server.listen(0,'127.0.0.1',()=>process.stdout.write('JUSCITE_READY '+JSON.stringify({port:server.address().port})+'\\n')),Math.max(0,wall+${readyDelay}-Date.now()));process.on('message',m=>{if(m?.type==='juscite-runtime-started'){mark('ack');if(!mounted){mounted=true;mark('heavy-start');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${mountDelay});mark('heavy-end')}}if(m?.type==='juscite-runtime-shutdown')setTimeout(()=>{server.closeAllConnections();server.close(()=>process.exit(0))},1000)});`);
      return { marker, clock, ...native(name, app, f.manifest) };
    };
    const near = synthetic('near-budget', 7400, 0, 3200);
    try {
      put(near.clock, JSON.stringify({ start: Date.now() }));
      const nearStart = performance.now();
      await near.instance.start(); near.run.readyMs = performance.now() - nearStart;
      await until(() => lines(near.marker).some(line => JSON.parse(line).kind === 'ack'));
      const events = lines(near.marker).map(JSON.parse);
      check('near-budget-health-before-ack', events.findIndex(e => e.kind === 'health200') >= 0 && events.findIndex(e => e.kind === 'ack') > events.findIndex(e => e.kind === 'health200'), events);
      check('near-budget-native10s', near.run.readyMs < 10000, { readyMs: near.run.readyMs, peerReadyTargetSinceOwnControlClockMs: 7400 });
      await until(() => lines(near.marker).some(line => JSON.parse(line).kind === 'heavy-end'));
      check('near-budget-heavy-after-ready', lines(near.marker).filter(line => JSON.parse(line).kind === 'heavy-end').length === 1);
    } finally { await near.instance.stop(); }
    check('near-budget-native-exit', !near.instance.processId());
    const late = synthetic('late-health', 0, -1, 0); let lateError;
    try { put(late.clock, JSON.stringify({ start: Date.now() })); await late.instance.start(); } catch (error) { lateError = error; } finally { await late.instance.stop(); }
    check('late-health-timeout', lateError?.code === 'runtime_startup_timeout', { code: lateError?.code });
    const lateEvents = lines(late.marker).map(JSON.parse);
    check('late-health-no-ack-or-port', lateEvents.some(e => e.kind === 'health200') && !lateEvents.some(e => e.kind === 'ack') && late.instance.port === 0 && !late.instance.isReady(), lateEvents);
    check('late-health-owned-exit', !late.instance.processId());
    check('native10s-unchanged', STARTUP_BUDGET_MS === 10000);
  } catch (error) { failure = error; console.error(error.stack); }
  finally { const cases = planned.map(id => checks.get(id) || { id, status: 'NOT_RUN' }); writeFileSync(join(root, 'receipt.json'), JSON.stringify({ dist, entry, shell, privateNode: process.execPath, scope: 'real R ACK ordering plus real S attributed health; synthetic heavy P and near/deadline HTTP peers are explicit fixtures; not whole-pool/native GUI performance', cases, runs, failure: failure?.message }, null, 2)); console.log(`STARTED-ACK ${cases.filter(row => row.status === 'PASS').length}/${planned.length} PASS; ${cases.filter(row => row.status === 'NOT_RUN').length} NOT_RUN`); }
  process.exitCode = failure ? 1 : 0;
}
