#!/usr/bin/env node
/** Actual vendored KS child + parent M21 authority, using synthetic local model traffic. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-private-ks-'));
  try {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
    Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), DSH_HOME: root, JUSCITE_DATA_DIR: root, JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_KS_NODE: process.execPath });
    const result = spawnSync(process.execPath, [self, '--worker', root], { env, stdio: 'inherit', windowsHide: true, timeout: 180000 });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(root.includes('juscite-private-ks-'));
    rmSync(root, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 });
  }
} else {
  const root = process.argv[3]; mkdirSync(root, { recursive: true });
  const { AirplaneGateStore } = await import('../runtime/dist/modules/airplane-gate.js');
  const { KsHost, normalizeKsConfig } = await import('../plugins/dsh-engine/knowledge/ks-host.mjs');
  const gate = new AirplaneGateStore(join(root, 'gate.db'));
  let requests = 0, checks = 0, unknown = false;
  const model = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString(); requests++;
    const content = /output FILE blocks/i.test(text) ? '<<<FILE path="wiki/sources/synthetic.md">>>\n---\ntype: source\ntitle: Synthetic privacy fixture\ndescription: synthetic\nsources: ["synthetic.md"]\n---\n# Synthetic\nSynthetic privacy fixture.\n<<<END>>>' : 'Synthetic extraction plan.';
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ id: 'synthetic', object: 'chat.completion', model: 'synthetic', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  });
  // This synthetic loopback address deliberately exercises the non-exempt network branch.
  await new Promise(done => model.listen(0, '127.0.0.2', done));
  const ks = new KsHost(normalizeKsConfig({ dataDir: join(root, 'ks'), llm: { baseUrl: 'http://127.0.0.2:' + model.address().port + '/v1', apiKey: 'synthetic', model: 'synthetic' } }), domain => {
    checks++; assert.equal(domain, 'knowledge:127.0.0.2');
    if (unknown) throw new Error('synthetic_policy_unavailable');
    gate.assertOutboundAllowed(domain);
  });
  let passed = 0, disconnectedHost;
  const check = (label, ok) => { assert.ok(ok, label); passed++; console.log('PASS ' + label); };
  async function ingest(name) {
    const wiki = await ks.call('/wiki/create', { team_id: 'local', name });
    await ks.call('/wiki/raw/write', { team_id: 'local', wiki_id: wiki.wiki_id, files: [{ filename: 'synthetic.md', content: '# Synthetic\nSynthetic privacy fixture.', encoding: 'utf8' }] });
    await ks.call('/wiki/ingest', { team_id: 'local', wiki_id: wiki.wiki_id });
    const until = Date.now() + 45000;
    while (Date.now() < until) {
      const state = await ks.call('/wiki/get', { team_id: 'local', wiki_id: wiki.wiki_id });
      if (['ready', 'failed'].includes(state.status)) return state;
      await new Promise(done => setTimeout(done, 250));
    }
    throw new Error('synthetic_ingest_timeout');
  }
  try {
    await ks.start(); check('actual-child-ready', ks.ready && ks.child.pid > 0);
    gate.set({ enabled: true });
    let state = await ingest('protected');
    check('live-protection-blocks-child-before-transport', state.status === 'failed' && checks > 0 && requests === 0);
    gate.set({ enabled: false });
    state = await ingest('online');
    check('same-child-allows-model-after-toggle', state.status === 'ready' && requests >= 2);
    const before = requests; unknown = true;
    state = await ingest('unknown');
    check('missing-authority-fails-closed', state.status === 'failed' && requests === before);
    const child = ks.child; await ks.stop(); check('owned-child-exited-before-dispose-resolves', child.exitCode !== null || child.signalCode !== null);
    disconnectedHost = new KsHost(ks.cfg, () => {});
    await disconnectedHost.start(); const disconnected = disconnectedHost.child; disconnected.disconnect();
    const disconnectErrors = []; disconnected.stderr.on('data', chunk => disconnectErrors.push(String(chunk)));
    let timeout;
    try { await Promise.race([disconnectedHost.closed, new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('synthetic disconnect cleanup timeout: exit=' + disconnected.exitCode + ' signal=' + disconnected.signalCode + ' connected=' + disconnected.connected + ' stderrClosed=' + disconnected.stderr.closed + ' ' + disconnectErrors.join('').slice(-2000))), 15000); })]); }
    finally { clearTimeout(timeout); }
    check('parent-disconnect-closes-actual-ks', disconnected.exitCode === 0);
    console.log('PRIVACY-KNOWLEDGE: ALL PASS (' + passed + ' checks)');
  } finally {
    await disconnectedHost?.stop(); await ks.stop(); model.closeAllConnections(); await new Promise(done => model.close(done)); gate.close();
  }
}
