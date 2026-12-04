#!/usr/bin/env node
/** Current P worker request capture + actual Python public helper -> production bootstrap -> Pi SDK -> synthetic SSE; no credentials. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const self = fileURLToPath(import.meta.url), repo = fileURLToPath(new URL('..', import.meta.url));
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-compliance-pi-'));
  try {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), DSH_HOME: root, JUSCITE_DATA_DIR: root, JUSCITE_SKIP_LOCAL_ENV: '1', PYTHONDONTWRITEBYTECODE: '1' });
    const result = spawnSync(process.execPath, [self, '--worker', root], { env, stdio: 'inherit', windowsHide: true, timeout: 90000 });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(root.includes('juscite-compliance-pi-'));
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
} else {
  const { spawnRt, waitReady, req } = await import('./rig.mjs');
  const root = process.argv[3], hits = [];
  let passed = 0;
  const check = (label, condition) => { assert.ok(condition, label); passed++; console.log('PASS ' + label); };
  const { createComplianceService } = await import('../plugins/dsh-engine/workspace/compliance.js');
  const interpreter = spawnSync('py', ['-3', '-c', 'import sys;print(sys.executable)'], { encoding: 'utf8', windowsHide: true });
  assert.equal(interpreter.status, 0);
  const web = join(root, 'compliance-web'); mkdirSync(web);
  writeFileSync(join(web, 'compliance_worker.py'), "import argparse,json,os,sys\nfrom pathlib import Path\nclass Core:\n tasks={}\n def save_task_state(self,task_id):\n  Path(self.tasks[task_id]['task_path']).write_text(json.dumps(self.tasks[task_id]),encoding='utf-8')\n def set_worker_paths(self,**paths):pass\ncore=Core()\ndef log(message):pass\ndef write_worker_error(out,message,detail):pass\ndef main():\n p=argparse.ArgumentParser();p.add_argument('mode');p.add_argument('--payload');p.add_argument('--output');a=p.parse_args();td=Path(a.output)\n proof={'keys_absent':not any(os.environ.get(k) for k in ['JUSCITE_API_KEY','DEEPSEEK_API_KEY','OPENAI_API_KEY','ANTHROPIC_API_KEY']),'cookie':os.environ.get('JUSCITE_RUNTIME_COOKIE')=='synthetic-worker-cookie','loopback':os.environ.get('JUSCITE_RUNTIME_BASE_URL')=='http://127.0.0.1:12345','no_secret_argv':'synthetic-secret' not in ' '.join(sys.argv)}\n (td/'environment-proof.json').write_text(json.dumps(proof))\n s=json.loads((td/'task_state.json').read_text(encoding='utf-8'));s['task_path']=str(td/'task_state.json');core.tasks[s['id']]=s;s['status']='completed';core.save_task_state(s['id']);return 0\n");
  Object.assign(process.env, { COMPLIANCEAI_PYTHON: interpreter.stdout.trim(), JUSCITE_BUNDLED_COMPLIANCE_RUNTIME: '1', JUSCITE_RUNTIME_URL: 'http://127.0.0.1:12345', JUSCITE_RUNTIME_TOKEN: 'synthetic-local-transport', JUSCITE_API_KEY: 'synthetic-secret', DEEPSEEK_API_KEY: 'synthetic-secret', OPENAI_API_KEY: 'synthetic-secret', ANTHROPIC_API_KEY: 'synthetic-secret' });
  const compliance = createComplianceService({ dataDir: join(root, 'compliance'), compliance: { webRoot: web, pythonExecutable: interpreter.stdout.trim() } });
  const workerRequest = new Request('http://127.0.0.1:12345/api/juscite-workspace/compliance/tasks', { headers: { cookie: 'synthetic-worker-cookie' } });
  let task, proof;
  try {
    const created = await compliance.create({ mode: 'review', inputText: 'Synthetic worker input.' }, workerRequest);
    for (let i = 0; i < 100; i++) { task = (await compliance.task(created.task_id, workerRequest)).task; if (['completed', 'failed'].includes(task.status)) break; await new Promise(done => setTimeout(done, 50)); }
    proof = JSON.parse(readFileSync(join(root, 'compliance/data-compliance/tasks', created.task_id, 'environment-proof.json'), 'utf8'));
  } finally { await compliance.close(); }
  console.log('SYNTHETIC_WORKER_PROOF=' + JSON.stringify({ status: task.status, ...proof }));
  check('worker-provider-keys-removed', task.status === 'completed' && proof.keys_absent && proof.no_secret_argv);
  check('worker-only-local-request-identity', proof.cookie && proof.loopback);
  for (const key of ['JUSCITE_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[key];
  const model = createServer(async (request, response) => {
    let raw = ''; for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw); hits.push({ tools: body.tools || [], cookie: request.headers.cookie || '' });
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [delta, finish_reason] of [[{ role: 'assistant' }, null], [{ content: '{"synthetic":true}' }, null], [{}, 'stop']]) {
      response.write('data: ' + JSON.stringify({ id: 'synthetic', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    }
    response.end('data: [DONE]\n\n');
  });
  await new Promise(done => model.listen(0, '127.0.0.2', done));
  const manifest = join(root, 'plugins.json'); mkdirSync(join(root, 'data'), { recursive: true });
  writeFileSync(manifest, JSON.stringify({ version: 1, plugins: [{ source: join(repo, 'plugins/dsh-engine/workspace') }] }));
  const rt = spawnRt({ port: 0, dataDir: join(root, 'data'), extraEnv: { JUSCITE_DELEGATE: 'pi', JUSCITE_PLUGINS_MANIFEST: manifest, JUSCITE_API_KEY: 'synthetic', JUSCITE_BASE_URL: 'http://127.0.0.2:' + model.address().port + '/v1', JUSCITE_MODEL: 'synthetic-model', JUSCITE_ENDPOINT_FORMAT: 'chat_completions' } });
  let cookie = '';
  const python = (base = rt.base, identity = cookie) => new Promise((resolve, reject) => {
    const child = spawn('py', ['-3', '-c', "import sys;sys.path.insert(0,sys.argv[1]);from juscite_agent_client import generate_model_text;print(generate_model_text('Synthetic system','Synthetic user'))", join(repo, 'packaging/assets-src/vendor/data-compliance-review-codex/data-compliance-web/scripts')], { env: { ...process.env, JUSCITE_RUNTIME_BASE_URL: base, JUSCITE_RUNTIME_TOKEN: rt.token, JUSCITE_RUNTIME_COOKIE: identity }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = ''; const timer = setTimeout(() => child.kill(), 30000);
    child.stdout.on('data', chunk => stdout += chunk); child.stderr.on('data', chunk => stderr += chunk); child.once('error', reject);
    child.once('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
  let redirect;
  try {
    const ready = await waitReady(rt); assert.ok(ready, rt.stderr); rt.base = 'http://127.0.0.1:' + JSON.parse(ready).port;
    const models = (await req(rt, '/v1/runtime/models')).json;
    check('model-capability-live-no-keys', models.configured === true && models.imageInput === false && models.source === 'pi-models' && !JSON.stringify(models).includes('apiKey'));
    const access = '/v1/dsh/plugin-api/api/juscite-workspace/access/';
    for (let i = 0; i < 100; i++) { if ((await req(rt, access + 'status')).status === 200) break; await new Promise(done => setTimeout(done, 100)); }
    const setup = await fetch(rt.base + access + 'setup', { method: 'POST', headers: { authorization: 'Bearer ' + rt.token, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'synthetic', password: 'synthetic-password', confirmPassword: 'synthetic-password' }) });
    assert.equal(setup.status, 200, await setup.text()); cookie = setup.headers.get('set-cookie').split(';')[0];
    let result = await python();
    check('Python-actual-Pi-SSE', result.code === 0 && JSON.parse(result.stdout).synthetic === true);
    check('Python-no-tools-or-provider-cookie', hits.length === 1 && hits[0].tools.length === 0 && hits[0].cookie === '');
    result = await python(rt.base, ''); check('Python-account-required', result.code !== 0 && result.stderr.includes('HTTP 401') && hits.length === 1);
    assert.equal((await req(rt, '/v1/juscite.airplane.gate/state', { method: 'POST', headers: { cookie }, body: { enabled: true } })).status, 200);
    result = await python(); check('Python-live-M21-refusal', result.code !== 0 && result.stderr.includes('generation failed') && hits.length === 1);
    redirect = createServer((_req, res) => { res.writeHead(302, { location: 'http://127.0.0.2:' + model.address().port }); res.end(); }); await new Promise(done => redirect.listen(0, '127.0.0.1', done));
    result = await python('http://127.0.0.1:' + redirect.address().port); check('Python-no-owner-redirect', result.code !== 0 && result.stderr.includes('redirects are refused') && hits.length === 1);
    console.log('COMPLIANCE-PYTHON-PI: ALL PASS (' + passed + ' checks)');
  } finally {
    if (rt.child.exitCode === null) { const closed = new Promise(done => rt.child.once('close', done)); rt.child.kill('SIGTERM'); const timer = setTimeout(() => rt.child.kill('SIGKILL'), 3000); await closed; clearTimeout(timer); }
    for (const server of [model, redirect]) if (server?.listening) { server.closeAllConnections(); await new Promise(done => server.close(done)); }
  }
}
