#!/usr/bin/env node
/**
 * #134/#159: current review_required contract on the REAL DshPluginHost.
 * S1: independently written synthetic provider/bundle; no external repository.
 * S2a (explicit env): actual external bundle + synthetic provider responses.
 * S2b (explicit env): actual bundle/engine, unsigned submission stays blocked.
 * A prearranged fixture delivery is protocol evidence, NEVER a human signature.
 * Real human review -> signing -> collect -> restoreUrl remains NOT_RUN here.
 * No source/mapping/original surfaces are printed. Writes stay in one temp root.
 * Correction of f817621d: review-decision-events.json under a job-id directory
 * is NOT the current engine contract; neither that path nor restoredText is used.
 */
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureAbiCompatibleNode, makeChecks } from './rig.mjs';

ensureAbiCompatibleNode();
const SELF = fileURLToPath(import.meta.url);
const REPO = fileURLToPath(new URL('..', import.meta.url));
const ANONYMIZER_ROOT = process.env.JUSCITE_PROBE_ANONYMIZER_ROOT ?? '';
// Store has no close API: child exit releases SQLite before parent cleanup.
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-b10-review-'));
  let status = 1;
  try {
    const child = spawnSync(process.execPath, [SELF, '--worker', root], {
      stdio: 'inherit', windowsHide: true, timeout: 240_000,
    });
    status = child.status ?? 1;
    if (child.error) console.error('[worker failure]', child.error.code ?? child.error.name);
  } finally {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-b10-review-')) throw new Error('probe_root_invalid');
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    console.log('CLEANUP: isolated synthetic root removed after worker exit');
  }
  process.exit(status);
}

const root = process.argv[3];
const { check, finish, results } = makeChecks();
const imp = p => import(pathToFileURL(join(REPO, 'runtime/dist', p)).href);
const { openStore } = await imp('store/db.js');
const { EventBus } = await imp('server/events.js');
const { ApprovalGate } = await imp('server/approval-gate.js');
const { UserInputGate } = await imp('server/user-input-gate.js');
const { DshPluginHost } = await imp('host/dsh/host.js');
const ORIGINAL = 'synthetic-review@example.invalid';
const DELIVERED_JOB = 'job_fixture_delivered';
const API = '/api/legal-cn-anonymizer/';
const localUrl = value => {
  try { const u = new URL(value); return u.protocol === 'http:' && u.hostname === '127.0.0.1' && !u.username && !u.password; }
  catch { return false; }
};
const safeResult = value => !JSON.stringify(value).includes(ORIGINAL)
  && !['restoredText', 'mapping', 'rawOriginal'].some(k => k in value);
const awaitingReview = value => value?.status === 'review_required'
  && /^job_[A-Za-z0-9_-]{1,80}$/.test(value.jobId) && localUrl(value.reviewUrl)
  && value.deliveryAvailable === false && safeResult(value)
  && !['sanitizedText', 'mapHandle', 'reportHandle'].some(k => k in value);
const codes = async action => { try { await action(); return ''; } catch (error) { return String(error?.message ?? error); } };

// Prearranged delivery is separate from the pending job. No approve/sign endpoint
// exists, and no fabricated review record is written to the actual engine.
const PROVIDER = String.raw`
import { createServer } from 'node:http';
export function createLocalAnonymizerService() {
  const server = createServer((req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    res.end(req.url === '/restore/fixture-token/' ? 'synthetic-review@example.invalid' : 'Synthetic review fixture: no signing endpoint.');
  });
  const ready = new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let closed = false;
  const url = async path => { await ready; return 'http://127.0.0.1:' + server.address().port + path; };
  const fail = (code, status = 400) => { throw Object.assign(new Error(code), { code, anonymizerStatus: status }); };
  return {
    status() { return { configured: !closed, engine: 'synthetic-protocol-fixture' }; },
    async scrub({ text, jobId } = {}) {
      if (closed) fail('service_closed', 503);
      if ((text !== undefined) === (jobId !== undefined)) fail('scrub_text_or_job_required');
      if (text !== undefined && (typeof text !== 'string' || !text.length)) fail('text_required');
      if (jobId !== undefined && !/^job_[A-Za-z0-9_-]{1,80}$/.test(jobId)) fail('job_id_invalid');
      if (jobId === 'job_fixture_delivered') return { status: 'done', jobId, sanitizedText: 'EMAIL_1', mapHandle: jobId + '.map.json', reportHandle: jobId + '.report.md', exitCode: 0 };
      if (jobId && jobId !== 'job_fixture_pending') fail('job_not_found', 404);
      return { status: 'review_required', jobId: 'job_fixture_pending', reviewUrl: await url('/review/'), deliveryAvailable: false };
    },
    async rehydrate({ text, mapHandle } = {}) {
      if (typeof text !== 'string' || !text.length) fail('text_required');
      if (typeof mapHandle !== 'string' || !/^[A-Za-z0-9_-]+\.map\.json$/.test(mapHandle)) fail('map_handle_invalid');
      if (mapHandle !== 'job_fixture_delivered.map.json') fail('map_unavailable', 409);
      const partial = text.includes('UNKNOWN_1');
      // Private extras test the real adapter's public field whitelist.
      return { status: partial ? 'partial' : 'done', exitCode: partial ? 6 : 0,
        restoreUrl: await url('/restore/fixture-token/'), restoredChars: 32, leftoverCount: partial ? 1 : 0,
        restoredText: 'synthetic-review@example.invalid', mapping: { private: true } };
    },
    async close() { if (closed) return; closed = true; await ready; await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())); },
  };
}
`;
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const fixtureEngine = join(root, 'synthetic-engine');
write(join(fixtureEngine, 'package.json'), '{"type":"module"}');
write(join(fixtureEngine, 'packages/engine/dist/index.js'), PROVIDER);
const fixtureBundle = join(root, 'fixture-bundle');
write(join(fixtureBundle, 'package.json'), JSON.stringify({
  name: '@juscite/anonymizer-review-fixture', version: '0.2.0', private: true, type: 'module', main: 'index.js',
  exports: { '.': './index.js', './client': './client.js' },
  dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
}));
write(join(fixtureBundle, 'cordis.patch.yml'), '- insert:\n    - id: legal-cn-anonymizer\n      name: "@juscite/anonymizer-review-fixture"\n');
write(join(fixtureBundle, 'client.js'), 'window.__ModuleLoader__.load({id:"legal-cn-anonymizer",factory:()=>({name:"legal-cn-anonymizer",inject:["slots"],apply(){}})});');
// Independently authored shape fixture; NOT a shipped anonymizer engine.
write(join(fixtureBundle, 'index.js'), String.raw`
import { defineTool } from '@deepseek-ai/dsh-tools';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
export const name = 'legal-cn-anonymizer';
export const inject = ['tools', 'connection'];
export async function apply(ctx, config) {
  const { createLocalAnonymizerService } = await import(pathToFileURL(join(config.anonymizerRoot, 'packages/engine/dist/index.js')).href);
  const service = createLocalAnonymizerService();
  ctx.effect(() => () => service.close());
  const scrub = args => service.scrub(args);
  const restore = async args => {
    const { status, exitCode, restoreUrl, restoredChars, leftoverCount } = await service.rehydrate(args);
    return { status, exitCode, restoreUrl, restoredChars, leftoverCount, ...(status === 'partial' ? { error: 'unrestored_tokens' } : {}) };
  };
  ctx.tools.register(defineTool({ name: 'pii_scrub_text', description: 'Synthetic review protocol',
    parameters: { text: { type: 'string', required: false }, jobId: { type: 'string', required: false } }, execute: scrub }));
  ctx.tools.register(defineTool({ name: 'pii_rehydrate_text', description: 'Synthetic local restore view',
    parameters: { text: { type: 'string', required: true }, mapHandle: { type: 'string', required: true } }, execute: restore }));
  for (const [path, methods, action] of [['state', ['GET', 'HEAD'], () => service.status()], ['scrub', ['POST'], scrub], ['rehydrate', ['POST'], restore]]) {
    ctx.effect(() => ctx.connection.fetch.register({ path: '/api/legal-cn-anonymizer/' + path, methods, requestBody: 'buffered', fetch: async request => {
      try {
        if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) return Response.json({ ok: false, error: 'anonymizer_origin_rejected' }, { status: 403 });
        return Response.json({ ok: true, ...await action(path === 'state' ? {} : await request.json()) });
      } catch (error) { return Response.json({ ok: false, error: error.message }, { status: error.anonymizerStatus ?? 503 }); }
    } }));
  }
}
`);

async function exercise(label, bundle, engine, synthetic) {
  const dir = join(root, label);
  const dataDir = join(dir, 'juscite-data');
  const vaultDir = join(dir, 'anonymizer-private-vault');
  mkdirSync(vaultDir, { recursive: true });
  const store = openStore(dataDir);
  const bus = new EventBus(store);
  const host = new DshPluginHost({ dataDir, store, bus,
    gate: new ApprovalGate(store, bus, { timeoutMs: 30_000 }), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
  const urls = [];
  const c = (id, desc, ok) => check(label + '/' + id, desc, Boolean(ok));
  try {
    const reports = await host.mountPackage(bundle, { config: { anonymizerRoot: engine, vaultDir } });
    c('mount', 'actual DshPluginHost starts tools+connection bundle', reports[0]?.status === 'started' && reports[0]?.module === 'juscite.bridge.legal-cn-anonymizer');
    if (reports[0]?.status !== 'started') throw new Error('bundle_mount_failed: ' + reports[0]?.reason);
    const threadId = 'thread_' + label;
    store.createThread({ id: threadId, title: 'synthetic contract probe', status: 'idle', mode: 'agent' });
    store.createTurn({ id: 'turn_' + threadId, thread_id: threadId, status: 'running' });
    const tools = host.moduleHost().toolsOf('juscite.bridge.legal-cn-anonymizer');
    c('tools', 'exact two tool names', tools.map(t => t.name).sort().join(',') === 'pii_rehydrate_text,pii_scrub_text');
    const scrub = tools.find(t => t.name === 'pii_scrub_text');
    const restore = tools.find(t => t.name === 'pii_rehydrate_text');
    const schema = scrub.inputSchema;
    c('schema', 'text/jobId optional fields allow submit OR collect', schema?.properties?.text?.type === 'string' && schema?.properties?.jobId?.type === 'string' && !schema.required?.includes('text') && !schema.required?.includes('jobId'));
    let callId = 0;
    const run = (tool, args) => tool.run(args, { threadId, turnId: 'turn_' + threadId, mode: 'agent', callId: label + '_' + ++callId });
    const request = (path, body, origin) => host.connectionFetchResolve(API + path).fetch(new Request('http://127.0.0.1' + API + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(origin ? { origin } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    c('routes', 'three exact G2 routes registered; no connection skip', host.connectionFetchRoutesList().map(r => r.path).sort().join(',') === ['rehydrate', 'scrub', 'state'].map(p => API + p).sort().join(','));
    const state = await (await request('state')).json();
    c('state', 'G2 state reports configured local provider', state.ok === true && state.configured === true);
    const submitted = await run(scrub, { text: '合成联系邮箱 ' + ORIGINAL });
    c('submit', 'submit yields local review URL and NO delivery/map/report', awaitingReview(submitted));
    urls.push(submitted.reviewUrl);
    const view = await fetch(submitted.reviewUrl, { signal: AbortSignal.timeout(10_000) });
    await view.arrayBuffer();
    c('review-view', 'local review viewer responds without caching', view.status === 200 && view.headers.get('cache-control')?.includes('no-store'));
    const pending = await run(scrub, { jobId: submitted.jobId });
    c('unsigned', 'unsigned collect remains review_required for same job', awaitingReview(pending) && pending.jobId === submitted.jobId);
    const httpPending = await (await request('scrub', { jobId: submitted.jobId })).json();
    c('G2-pending', 'G2 collect retains same unsigned delivery barrier', httpPending.ok === true && awaitingReview(httpPending) && httpPending.jobId === submitted.jobId);
    c('xor', 'submit+collect together rejected', (await codes(() => run(scrub, { text: 'synthetic', jobId: submitted.jobId }))).includes('scrub_text_or_job_required'));
    c('empty', 'missing submit and collect rejected', (await codes(() => run(scrub, {}))).includes('scrub_text_or_job_required'));
    c('job-path', 'job-id path traversal rejected', (await codes(() => run(scrub, { jobId: '../escape' }))).includes('job_id_invalid'));
    c('map-path', 'map-handle traversal rejected', (await codes(() => run(restore, { text: 'EMAIL_1', mapHandle: '../escape.map.json' }))).includes('map_handle_invalid'));
    c('no-map', 'unsigned job cannot supply a usable map', /job_not_ready|map_unavailable|signed_plan_required|delivery_blocked/.test(await codes(() => run(restore, { text: 'EMAIL_1', mapHandle: submitted.jobId + '.map.json' }))));
    const foreign = await request('scrub', { jobId: submitted.jobId }, 'https://foreign.invalid');
    c('origin', 'foreign-origin G2 request denied', foreign.status === 403 && (await foreign.json()).error === 'anonymizer_origin_rejected');
    c('client', 'actual client export collected for staging', host.clientBundles().length === 1 && existsSync(host.clientBundles()[0].file));
    if (synthetic) {
      const collected = await run(scrub, { jobId: DELIVERED_JOB });
      c('fixture-collect', 'PREARRANGED provider delivery translates handles; NOT human-sign evidence', collected.status === 'done' && collected.jobId === DELIVERED_JOB && collected.sanitizedText === 'EMAIL_1' && collected.mapHandle === DELIVERED_JOB + '.map.json' && collected.reportHandle === DELIVERED_JOB + '.report.md' && safeResult(collected));
      for (const partial of [false, true]) {
        const back = await run(restore, { text: partial ? 'EMAIL_1 UNKNOWN_1' : 'EMAIL_1', mapHandle: collected.mapHandle });
        c(partial ? 'fixture-partial' : 'fixture-restore', 'provider restore emits URL/counts and strips private keys', back.status === (partial ? 'partial' : 'done') && back.exitCode === (partial ? 6 : 0) && localUrl(back.restoreUrl) && Number.isInteger(back.restoredChars) && back.leftoverCount === (partial ? 1 : 0) && (!partial || back.error === 'unrestored_tokens') && safeResult(back));
        urls.push(back.restoreUrl);
        const privateView = await fetch(back.restoreUrl, { signal: AbortSignal.timeout(10_000) });
        const privateText = await privateView.text();
        c(partial ? 'fixture-partial-view' : 'fixture-private-view', 'synthetic original visible only via local viewer, never printed', privateView.status === 200 && privateText === ORIGINAL && privateView.headers.get('cache-control') === 'no-store');
      }
      const httpBack = await (await request('rehydrate', { text: 'EMAIL_1', mapHandle: collected.mapHandle })).json();
      c('G2-restore', 'G2 restore also emits URL/counts with no original keys', httpBack.ok === true && localUrl(httpBack.restoreUrl) && safeResult(httpBack));
    }
  } finally {
    // The awaitable host path keeps staged plugin code until its services close.
    await host.disposeAllAsync();
    c('routes-disposed', 'plugin G2 routes removed on host disposal', host.connectionFetchRoutesList().length === 0);
    let alive = true;
    for (let n = 0; n < 30; n++) {
      const responses = await Promise.allSettled([...new Set(urls)].map(url => fetch(url, { signal: AbortSignal.timeout(1000) })));
      await Promise.all(responses.filter(r => r.status === 'fulfilled').map(r => r.value.arrayBuffer()));
      alive = responses.some(r => r.status === 'fulfilled');
      if (!alive) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    c('eventual-close', 'local review/restore ports eventually close (not async-await proof)', !alive);
  }
}

try {
  await exercise('S1', fixtureBundle, fixtureEngine, true);
  if (ANONYMIZER_ROOT) {
    const bundle = join(ANONYMIZER_ROOT, 'dsh-bundle');
    await exercise('S2a', bundle, fixtureEngine, true);
    await exercise('S2b', bundle, ANONYMIZER_ROOT, false);
  } else {
    console.log('NOT_RUN S2a/S2b: set JUSCITE_PROBE_ANONYMIZER_ROOT explicitly for actual external bundle/engine');
  }
} catch (error) {
  check('fatal', 'probe completed without an unexpected exception', false, String(error?.message ?? error));
}
console.log('NOT_RUN manual-sign-E2E: actual local human review/sign -> collect -> restoreUrl; no signature/approval fabricated');
console.log('SCOPE: executed contract checks=' + results.length + '; human-sign acceptance excluded and remains NOT_RUN');
process.exit(finish('probe-b10/current-review-contract'));
