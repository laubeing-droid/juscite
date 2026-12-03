#!/usr/bin/env node
/** Actual generic fetch/native adapters + the existing M21 store; synthetic traffic only. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeChecks, REPO_ROOT } from './rig.mjs';
import { AirplaneGateStore } from '../runtime/dist/modules/airplane-gate.js';
const root = mkdtempSync(join(tmpdir(), 'juscite-privacy-egress-')), { check, finish } = makeChecks();
const require = createRequire(join(REPO_ROOT, 'shell-source/package.json')), { buildSync } = require('esbuild');
for (const [name, path] of [['fetch', 'runtime/src/server/outbound-fetch.ts'], ['native', 'shell-source/src/main/outbound-policy.ts']]) {
  buildSync({ entryPoints: [join(REPO_ROOT, path)], platform: 'node', format: 'cjs', bundle: true, outfile: join(root, name + '.cjs'), logLevel: 'error' });
}
const { installOutboundFetchGate } = require(join(root, 'fetch.cjs')), { assertRuntimeOutbound } = require(join(root, 'native.cjs'));
const gate = new AirplaneGateStore(join(root, 'gate.db')), original = globalThis.fetch;
let calls = 0, lastOptions, restore, redirectServer, targetServer, targetCalls = 0;
try {
  globalThis.fetch = async (_input, options) => { calls++; lastOptions = options; return Response.json({ ok: true }); };
  restore = installOutboundFetchGate(domain => gate.assertOutboundAllowed(domain));
  gate.set({ enabled: true });
  await assert.rejects(fetch('https://synthetic.invalid/model', { method: 'POST', body: 'synthetic text' }), /airplane mode/);
  check('remote-blocked', 'M21 prevents a plugin fetch from reaching its network transport', calls === 0);
  await fetch('http://127.0.0.1:1234/private', { headers: { cookie: 'synthetic-only' } });
  check('local-redirect', 'local owner requests remain usable and cannot follow network redirects', calls === 1 && lastOptions.redirect === 'error');
  await fetch(new Request('http://127.0.0.1:1234/private', { redirect: 'manual' }));
  check('manual-redirect', 'explicit manual redirect inspection remains non-following', lastOptions.redirect === 'manual');
  gate.set({ enabled: false }); await fetch('https://synthetic.invalid/model');
  check('online', 'the same authoritative switch permits transport after protection is disabled', calls === 3);
  restore(); globalThis.fetch = original;
  targetServer = createServer((_req, res) => { targetCalls++; res.end('synthetic'); }); await new Promise(done => targetServer.listen(0, '127.0.0.1', done));
  redirectServer = createServer((_req, res) => { res.writeHead(302, { location: 'http://127.0.0.1:' + targetServer.address().port }); res.end(); }); await new Promise(done => redirectServer.listen(0, '127.0.0.1', done));
  restore = installOutboundFetchGate(domain => gate.assertOutboundAllowed(domain)); gate.set({ enabled: true });
  await assert.rejects(fetch('http://127.0.0.1:' + redirectServer.address().port), /fetch failed/);
  check('real-redirect', 'a real HTTP redirect never reaches its second target', targetCalls === 0);
  let requests = 0, response = { ok: false, status: 403, body: '{}' };
  const runtime = { request: async path => { requests++; assert.equal(path, '/v1/juscite.airplane.gate/outbound-check'); return response; } };
  await assert.rejects(assertRuntimeOutbound(runtime, 'https://synthetic.invalid'), /隐私保护/);
  check('native-refusal', 'the native network adapter denies an authoritative refusal', requests === 1);
  response = { ok: true, status: 200, body: '{"allowed":false}' }; await assert.rejects(assertRuntimeOutbound(runtime, 'wss://synthetic.invalid'), /联网许可/);
  check('native-unknown', 'a malformed permission result cannot authorize a WebSocket', requests === 2);
  response = { ok: true, status: 200, body: '{"allowed":true}' }; await assertRuntimeOutbound(runtime, 'https://synthetic.invalid');
  check('native-allowed', 'the same existing owner grants explicit desktop requests', requests === 3);
  await assertRuntimeOutbound(runtime, 'http://127.0.0.1:1234'); await assertRuntimeOutbound(runtime, 'file:///synthetic/index.html');
  check('native-local', 'native local application and review views do not recurse into their gate', requests === 3);
} finally {
  restore?.(); globalThis.fetch = original; gate.close();
  for (const server of [redirectServer, targetServer]) if (server?.listening) { server.closeAllConnections(); await new Promise(done => server.close(done)); }
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exitCode = finish('PRIVACY-EGRESS');
