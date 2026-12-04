#!/usr/bin/env node
/** Real HTTP regression: a client directory snapshot and its phase share one turn. */
// @cat: 守卫
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2), index = args.indexOf('--runtime-dir');
assert.ok(index >= 0 && args[index + 1] && isAbsolute(args[index + 1]), 'required --runtime-dir <absolute compiled dist>');
const dist = resolve(args[index + 1]), script = fileURLToPath(import.meta.url);
assert.ok(existsSync(join(dist, 'server/http-server.js')), 'compiled real HTTP handler required; no build fallback');
if (!args.includes('--worker')) {
  const root = mkdtempSync(join(tmpdir(), 'juscite-client-snapshot-'));
  try {
    for (const sub of ['home/AppData/Roaming', 'home/AppData/Local', 'tmp', 'dsh']) mkdirSync(join(root, sub), { recursive: true });
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    Object.assign(env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home/AppData/Roaming'), LOCALAPPDATA: join(root, 'home/AppData/Local'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), DSH_HOME: join(root, 'dsh'), JUSCITE_SKIP_LOCAL_ENV: '1' });
    const child = spawnSync(process.execPath, [script, '--worker', root, '--runtime-dir', dist], { cwd: root, env, windowsHide: true, stdio: 'inherit', timeout: 30000 });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(root.startsWith(join(tmpdir(), 'juscite-client-snapshot-')));
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  }
} else {
  const root = args[args.indexOf('--worker') + 1], imp = name => import(pathToFileURL(join(dist, name + '.js')).href);
  const [{ openStore }, { EventBus }, { TurnManager }, { StubDelegate }, { createHttpServer }, { ApprovalGate }, { UserInputGate }] = await Promise.all(['store/db', 'server/events', 'delegate/turn-manager', 'delegate/types', 'server/http-server', 'server/approval-gate', 'server/user-input-gate'].map(imp));
  const store = openStore(join(root, 'store')), bus = new EventBus(store), turns = new TurnManager(store, bus, new StubDelegate(), 'auto');
  const context = { config: { host: '127.0.0.1', port: 0, dataDir: root, insecure: true, token: '', startedAt: new Date() }, store, bus, turns, servedModel: 'synthetic', modelCatalog: { primary: 'synthetic', pro: 'synthetic', flash: 'synthetic', entries: ['synthetic'] }, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate() };
  const a = { plugin: 'synthetic-A', file: join(root, 'a.js') }, b = { plugin: 'synthetic-B', file: join(root, 'b.js') };
  writeFileSync(a.file, '// synthetic A'); writeFileSync(b.file, '// synthetic B');
  let phase = 'mounting', entries = [a], advanced = false, passed = 0, failed = 0;
  const check = (name, ok, detail) => { ok ? passed++ : failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + ' ' + JSON.stringify(detail)); };
  const server = createHttpServer({ ...context, dshClientBundlesPhase: () => phase, dshClientBundles: () => {
    const snapshot = entries.map(row => ({ ...row }));
    if (!advanced) { advanced = true; queueMicrotask(() => { phase = 'final'; entries = [a, b]; }); }
    return snapshot;
  } });
  let empty;
  const listen = value => new Promise(done => value.listen(0, '127.0.0.1', done));
  const request = async value => { const res = await fetch('http://127.0.0.1:' + value.address().port + '/v1/dsh/client-bundles', { signal: AbortSignal.timeout(3000) }); assert.equal(res.status, 200); return res.json(); };
  const names = body => body.bundles.map(row => row.plugin).join(',');
  try {
    await listen(server);
    const first = await request(server);
    check('earlier-A-snapshot-retains-mounting', first.phase === 'mounting' && names(first) === 'synthetic-A' && first.bundles[0].code === '// synthetic A', { phase: first.phase, plugins: names(first) });
    const second = await request(server);
    check('next-final-snapshot-contains-A-and-B', second.phase === 'final' && names(second) === 'synthetic-A,synthetic-B' && second.bundles.every(row => row.error === null), { phase: second.phase, plugins: names(second) });
    entries = [a, b, { plugin: 'synthetic-missing', file: join(root, 'missing.js') }];
    const missing = await request(server), row = missing.bundles.at(-1);
    check('missing-client-is-named-without-hiding-good-rows', missing.phase === 'final' && missing.bundles.length === 3 && row.plugin === 'synthetic-missing' && row.code === null && row.error.includes('cannot read client entry') && missing.bundles.slice(0, 2).every(item => item.error === null), { phase: missing.phase, plugins: names(missing), namedError: row.error?.includes('missing.js') });
    empty = createHttpServer(context); await listen(empty);
    const absent = await request(empty);
    check('existing-absent-face-remains-empty-final', absent.phase === 'final' && absent.bundles.length === 0, absent);
  } finally {
    for (const value of [server, empty].filter(Boolean)) { value.closeAllConnections(); await new Promise(done => value.close(done)); }
  }
  console.log('CLIENT-BUNDLES-SNAPSHOT ' + passed + '/' + (passed + failed) + ' PASS; failed=' + failed);
  process.exitCode = failed ? 1 : 0;
}
