#!/usr/bin/env node
/** Actual CLI bootstrap, synthetic .env interception. The real .env is never opened. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeChecks, REPO_ROOT } from './rig.mjs';
const { check, finish } = makeChecks(), root = mkdtempSync(join(tmpdir(), 'juscite-env-isolation-'));
const entry = join(REPO_ROOT, 'runtime/dist/cli/serve-entry.js'), wrapper = join(root, 'entry.mjs'), manifest = join(root, 'plugins.json');
writeFileSync(manifest, JSON.stringify({ version: 1, plugins: [] }));
writeFileSync(wrapper, `import fs from 'node:fs';import{syncBuiltinESMExports}from'node:module';
const originalRead=fs.readFileSync,originalExists=fs.existsSync;let reads=0;
const isEnv=path=>String(path).replaceAll('\\\\','/').endsWith('/.env');
fs.existsSync=(path,...args)=>isEnv(path)?true:originalExists(path,...args);
fs.readFileSync=(path,...args)=>{if(isEnv(path)){reads++;return 'JUSCITE_SYNTHETIC_ENV_MARKER=synthetic-intercept-only';}return originalRead(path,...args)};
syncBuiltinESMExports();await import(${JSON.stringify(pathToFileURL(entry).href)});
process.stdout.write('ENV_RESULT '+JSON.stringify({reads,marker:process.env.JUSCITE_SYNTHETIC_ENV_MARKER??null})+'\\n');
`);
async function run(skip) {
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  Object.assign(env, { USERPROFILE: root, APPDATA: join(root, 'appdata'), LOCALAPPDATA: join(root, 'local'), JUSCITE_PLUGINS_MANIFEST: manifest,
    JUSCITE_DELEGATE: 'stub', JUSCITE_SKIP_LOCAL_ENV: skip ? '1' : '0', JUSCITE_API_KEY: 'synthetic-isolation', JUSCITE_BASE_URL: 'http://127.0.0.1:1', JUSCITE_MODEL: 'synthetic', JUSCITE_ENDPOINT_FORMAT: 'chat_completions' });
  const child = spawn(process.execPath, [wrapper, '--port', '0', '--data-dir', join(root, skip ? 'skip' : 'legacy'), '--insecure'], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
  let output = '', errors = '', timer, settled = false, observation, ready, healthStarted = false;
  try {
    return await new Promise((resolve, reject) => {
      const finish = (error, result) => { if (settled) return; settled = true; error ? reject(error) : resolve(result); };
      const admit = async () => {
        if (settled || !observation || !ready || healthStarted) return;
        healthStarted = true;
        try {
          await new Promise((done, fail) => {
            const req = get({ host: '127.0.0.1', port: ready.port, path: '/health', timeout: 2000 }, response => {
              response.resume(); response.once('error', fail); response.once('end', () => response.statusCode === 200 ? done() : fail(Error('bootstrap health HTTP ' + response.statusCode)));
            });
            req.once('timeout', () => req.destroy(Error('bootstrap health timeout'))); req.once('error', fail);
          });
          if (settled) return;
          await new Promise((done, fail) => child.send({ type: 'juscite-runtime-started' }, error => error ? fail(error) : done()));
          finish(null, observation);
        } catch (error) { finish(error); }
      };
      timer = setTimeout(() => finish(new Error('environment bootstrap did not settle in 12s; stderr=' + errors.slice(-500))), 12000);
      child.stderr.on('data', bytes => { errors += bytes; });
      child.stdout.on('data', bytes => {
        output += bytes;
        try { for (const line of output.split('\n').slice(0, -1)) { if (line.startsWith('ENV_RESULT ')) observation = JSON.parse(line.slice(11)); if (line.startsWith('JUSCITE_READY ')) { ready = JSON.parse(line.slice(14)); assert.ok(ready.service === 'juscite' && ready.mode === 'serve' && Number.isInteger(ready.port) && ready.port > 0); } } }
        catch (error) { finish(error); return; }
        void admit();
      });
      child.once('error', error => finish(error)); child.once('exit', code => { if (!settled) finish(new Error('bootstrap exited ' + code + ': ' + errors.slice(-500))); });
    });
  } finally {
    settled = true; clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.send({ type: 'juscite-runtime-shutdown' });
      const stop = setTimeout(() => child.kill('SIGKILL'), 3000); await exited; clearTimeout(stop);
    }
  }
}
try {
  const skipped = await run(true); check('skip-before-read', 'isolated bootstrap skips adjacent .env before even opening it', skipped.reads === 0 && skipped.marker === null);
  const legacy = await run(false); check('legacy-explicit', 'standalone CLI retains its explicit legacy loading behavior using only intercepted synthetic input', legacy.reads === 1 && legacy.marker === 'synthetic-intercept-only');
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 10 }); }
finish('ENV-ISOLATION');
