#!/usr/bin/env node
/** #134: real hub mount/keychain/events and HTTP streaming; synthetic data only.
 * @cat: 守卫
 * Run after npm run build --prefix runtime. No shell/production roots touched.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { ensureAbiCompatibleNode, makeChecks, REPO_ROOT } from './rig.mjs';
ensureAbiCompatibleNode();
const imp = (p) => import(pathToFileURL(join(REPO_ROOT, 'runtime/dist', p)).href);
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');
const { sendDshPluginResponse } = await imp('server/http-server.js');
const { requestCredentials } = await imp('server/request-context.js');
const { check, finish } = makeChecks();
const root = mkdtempSync(join(tmpdir(), 'juscite-134-'));
// This probe owns hub semantics, not SQLite. Keep the event-store fixture in
// memory so no open native DB handle survives cleanup on Windows.
const eventRows = [];
const store = {
  getThread(id) { return ['thread-a', 'thread-b'].includes(id) ? { id } : undefined; },
  appendEvent(ev) { eventRows.push(ev); },
  maxSeqOf(id) { return Math.max(0, ...eventRows.filter((e) => e.threadId === id).map((e) => e.seq)); },
  eventsSince(id, seq) { return eventRows.filter((e) => e.threadId === id && e.seq > seq); },
};
const bus = new EventBus(store);
const secrets = new Map();
let outboundAllowed = true, outboundChecks = 0;
const host = new DshPluginHost({
  assertOutbound: () => { outboundChecks++; if (!outboundAllowed) throw new Error('synthetic_outbound_blocked'); },
  dataDir: join(root, 'data'), store, bus, gate: new ApprovalGate(store, bus),
  userInputGate: new UserInputGate(), approvalPolicy: 'auto',
  keychain: { async get(k) { return secrets.get(k) ?? null; }, async set(k, v) { secrets.set(k, v); }, async delete(k) { secrets.delete(k); } },
});
const streamAudits = [];
let releaseStream;
let cancelled = false;
const server = createServer((req, res) => {
  const type = req.url === '/ndjson' ? 'application/x-ndjson' : 'text/event-stream';
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('data: first\n\n'));
      releaseStream = () => { c.enqueue(new TextEncoder().encode('data: last\n\n')); c.close(); };
    },
    cancel() { cancelled = true; },
  });
  void sendDshPluginResponse(res, new Response(stream, { headers: { 'content-type': type } }), (outcome) => streamAudits.push(outcome));
});
try {
  for (const name of ['fixture-a', 'fixture-b']) {
    const dir = join(root, name); mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, type: 'module', version: '1.0.0', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }));
    writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${name}\n      name: '${name}'\n`);
    writeFileSync(join(dir, 'index.js'), `
      export const name = '${name}';
      export const inject = ['emit', 'keychain', 'connection'];
      export function apply(ctx) { (globalThis.__juscite134 ??= {})['${name}'] = ctx; }
    `);
    const reports = await host.mountPackage(dir);
    check(`mount-${name}`, 'real host accepts new declared service keys', reports[0]?.status === 'started', reports[0]?.reason);
  }
  const a = globalThis.__juscite134['fixture-a'];
  const b = globalThis.__juscite134['fixture-b'];
  const dependencyCases = [
    ['locked-deps', { 'ical.js': '2.2.1', 'lunar-javascript': '1.7.8', tsdav: '2.5.2' }, true],
    ['missing-dep', { 'juscite-synthetic-missing-dependency': '1.0.0' }, false],
    ['wrong-dep-version', { 'ical.js': '999.0.0' }, false],
    ['dependency-path-escape', { '../outside': '1.0.0' }, false],
  ];
  for (const [name, dependencies, accepted] of dependencyCases) {
    const dir = join(root, name); mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, type: 'module', version: '1.0.0', main: 'index.js', dependencies, dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }));
    writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${name}\n      name: '${name}'\n`);
    writeFileSync(join(dir, 'index.js'), `import * as ical from 'ical.js';import * as lunar from 'lunar-javascript';import * as dav from 'tsdav';export const name='${name}';export function apply(){globalThis.__juscite134deps=Object.keys(ical).length>0&&Object.keys(lunar).length>0&&Object.keys(dav).length>0}`);
    const report = (await host.mountPackage(dir))[0];
    check(name, accepted ? 'real staged imports resolve the three locked host dependencies' : 'unavailable, incompatible or escaping dependency cannot mount', accepted ? report.status === 'started' && globalThis.__juscite134deps === true : report.status === 'failed' && /dependency/.test(report.reason));
  }
  a.connection.assertOutbound('synthetic.invalid'); outboundAllowed = false;
  assert.throws(() => a.connection.assertOutbound('synthetic.invalid'), /synthetic_outbound_blocked/);
  check('outbound-authority', 'the same plugin face reads the current host policy on every call', outboundChecks === 2);
  check('credential-no-ambient', 'outside an admitted request no account cookie is projected', Object.keys(a.connection.requestHeaders()).length === 0);
  const projected = await Promise.all(['A', 'B'].map((name, index) => requestCredentials.run({ cookie: 'synthetic-cookie-134-' + name }, async () => {
    await new Promise(resolve => setTimeout(resolve, index ? 5 : 15)); return a.connection.requestHeaders().cookie;
  })));
  check('credential-isolation', 'concurrent requests retain distinct cookies in the same plugin face', projected[0] === 'synthetic-cookie-134-A' && projected[1] === 'synthetic-cookie-134-B');
  const secret = 'synthetic-bearer-value-134';
  await a.keychain.set('mapping-key', secret);
  check('keychain-roundtrip', 'same plugin reads its secret through the bridge', await a.keychain.get('mapping-key') === secret);
  check('keychain-isolation', 'another plugin cannot read the same local key name', await b.keychain.get('mapping-key') === null);
  await assert.rejects(a.keychain.get('../escape'), /invalid plugin keychain key/);
  check('keychain-traversal', 'key namespace escape rejected', true);
  await a.keychain.delete('mapping-key');
  check('keychain-delete', 'delete uses the same bridge namespace', await a.keychain.get('mapping-key') === null);
  a.emit('pipeline_stage', { stage: 'extract', kind: 'turn_completed', seq: 999, threadId: 'thread-b' }, 'thread-a');
  const ev = store.eventsSince('thread-a', 0).at(-1);
  check('event-attribution', 'directory progress carries plugin namespace and authoritative envelope', ev?.kind === 'pipeline_stage' && ev.eventName === 'juscite.bridge.fixture-a.pipeline_stage' && ev.threadId === 'thread-a' && ev.seq !== 999);
  check('event-isolation', 'payload cannot redirect to another thread', store.eventsSince('thread-b', 0).length === 0);
  assert.throws(() => a.emit('juscite.bridge.fixture-b.pipeline_stage', {}, 'thread-a'), /bridge_unsupported_event/);
  assert.throws(() => a.emit('turn_completed', {}, 'thread-a'), /bridge_unsupported_event/);
  assert.throws(() => a.emit('pipeline_stage'), /scope/);
  assert.throws(() => a.emit('pipeline_stage', {}, 'missing-thread'), /does not exist/);
  check('event-refusals', 'foreign namespace/lifecycle/no owner/missing thread refused', true);
  assert.throws(() => a.unregisteredKey, /bridge_unsupported_service/);
  check('unknown-key', 'unknown service remains fail-closed', true);
  const audit = host.auditLogList();
  check('audit-keys', 'successful and refused new key calls are audited', ['emit', 'keychain'].every((k) => audit.some((r) => r.key === k && r.outcome === 'ok') && audit.some((r) => r.key === k && r.outcome === 'error')));
  check('audit-secret', 'keychain values and request cookies never enter the audit', !JSON.stringify(audit).includes(secret) && !JSON.stringify(audit).includes('mapping-key') && !JSON.stringify(audit).includes('synthetic-cookie-134-'));
  const unavailable = new DshPluginHost({ dataDir: join(root, 'unavailable'), store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
  try {
    await unavailable.mountPackage(join(root, 'fixture-a'));
    await assert.rejects(globalThis.__juscite134['fixture-a'].keychain.get('local'), /bridge unavailable/);
    check('keychain-unavailable', 'missing shell bridge refuses access', true);
    assert.throws(() => globalThis.__juscite134['fixture-a'].connection.assertOutbound('synthetic.invalid'), /outbound policy unavailable/);
    check('outbound-unavailable', 'missing host outbound authority refuses access', true);
  } finally { unavailable.disposeAll(); }

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/sse', '/ndjson']) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await fetch(base + path, { signal: controller.signal });
      const reader = response.body.getReader();
      const first = await reader.read();
      check(`stream-first-${path}`, 'first chunk arrives before producer closes', new TextDecoder().decode(first.value).includes('first') && !first.done);
      releaseStream();
      let rest = ''; for (;;) { const r = await reader.read(); if (r.done) break; rest += new TextDecoder().decode(r.value); }
      check(`stream-last-${path}`, 'tail arrives without changing bytes', rest === 'data: last\n\n');
    } finally { clearTimeout(timer); }
  }
  const response = await fetch(base + '/cancel');
  const reader = response.body.getReader(); await reader.read(); await reader.cancel();
  const deadline = Date.now() + 2000;
  while ((!cancelled || !streamAudits.includes('error')) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  check('stream-cancel', 'client disconnect cancels producer and audits failure', cancelled && streamAudits.includes('error'));
  check('stream-audit', 'completed streams audited successfully', streamAudits.filter((x) => x === 'ok').length === 2);
  globalThis.__juscite134Close = [];
  for (const mode of ['ordered', 'failed-mount', 'failed-close']) {
    const name = 'fixture-close-' + mode, dir = join(root, name); mkdirSync(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }));
    writeFileSync(join(dir, 'cordis.patch.yml'), `- insert:\n    - id: ${name}\n      name: '${name}'\n`);
    writeFileSync(join(dir, 'index.js'), `export const name='${name}';export function apply(ctx){
      ctx.effect(()=>async()=>{await new Promise(r=>setTimeout(r,20));globalThis.__juscite134Close.push('${mode}-first')});
      ctx.effect(()=>async()=>{await new Promise(r=>setTimeout(r,10));globalThis.__juscite134Close.push('${mode}-last');${mode === 'failed-close' ? "throw Error('synthetic close failure')" : ''}});
      ${mode === 'failed-mount' ? "throw Error('synthetic apply failure')" : ''}}
    `);
    const closer = new DshPluginHost({ dataDir: join(root, name + '-data'), store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
    const report = await closer.mountPackage(dir);
    if (mode === 'failed-mount') {
      check('async-mount-rollback', 'failed mount waits for all reverse-order async cleanup before reporting', report[0].status === 'failed' && globalThis.__juscite134Close.slice(-2).join(',') === mode + '-last,' + mode + '-first');
      await closer.disposeAllAsync();
    } else if (mode === 'failed-close') {
      await assert.rejects(closer.disposeAllAsync(), /bridge_cleanup_failed/);
      check('async-close-error', 'close failure is surfaced after remaining cleanup completes', globalThis.__juscite134Close.at(-1) === mode + '-first');
    } else {
      await closer.disposeAllAsync();
      check('async-close-order', 'shutdown waits for asynchronous resources in reverse registration order', globalThis.__juscite134Close.slice(-2).join(',') === mode + '-last,' + mode + '-first');
    }
  }
} finally {
  server.closeAllConnections(); if (server.listening) { server.close(); await once(server, 'close'); }
  await host.disposeAllAsync(); delete globalThis.__juscite134; delete globalThis.__juscite134Close;
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-134-'));
  rmSync(root, { recursive: true, force: true });
}
process.exitCode = finish('PROBE-134');
