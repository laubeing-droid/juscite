#!/usr/bin/env node
/** #162: actual HTTP dispatcher + synthetic mounted plugin error contracts.
 * @cat: 守卫
 * Run after npm run build --prefix runtime; no keys or production data.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { makeChecks, spawnRt, waitReady, req } from './rig.mjs';
const { check, finish } = makeChecks();
const root = mkdtempSync(join(tmpdir(), 'juscite-162-'));
const pkg = join(root, 'fixture'); mkdirSync(pkg);
writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'error-fixture', version: '1.0.0', type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }));
writeFileSync(join(pkg, 'cordis.patch.yml'), "- insert:\n    - id: error-fixture\n      name: 'error-fixture'\n");
writeFileSync(join(pkg, 'index.js'), `
  export const name = 'error-fixture'; export const inject = ['connection'];
  export function apply(ctx) {
    for (const kind of ['request', 'engine', 'conflict']) ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/error-fixture/' + kind, methods: ['GET'], requestBody: 'buffered',
      async fetch() {
        const body = kind === 'request' ? { code: 'invalid_request', message: '备份路径为空' }
          : kind === 'conflict' ? { ok:false, error:'案件版本冲突', conflict:{current:3,submitted:2} }
          : { code:'internal_error', message:'缺少期限规则 C:\\\\internal\\\\private.txt Bearer synthetic-token-12345\\n    at privateHandler', stack:'private-stack' };
        return new Response(JSON.stringify(body), { status:kind === 'request' ? 400 : kind === 'conflict' ? 409 : 500, headers:{'content-type':'application/json','x-fixture':'retained'} });
      }
    }));
  }
`);
const manifest = join(root, 'plugins.json');
writeFileSync(manifest, JSON.stringify({ version: 1, plugins: [{ source: pkg }] }));
const reserve = createServer(); await new Promise((r) => reserve.listen(0, '127.0.0.1', r));
const port = reserve.address().port; await new Promise((r) => reserve.close(r));
const rt = spawnRt({ port, dataDir: join(root, 'data'), extraEnv: { JUSCITE_PLUGINS_MANIFEST: manifest } });
try {
  const ready = await waitReady(rt);
  assert.ok(ready, JSON.stringify({ stdout: rt.stdout, stderr: rt.stderr, exitCode: rt.child.exitCode, dead: rt.dead }));
  const deadline = Date.now() + 10000;
  let request;
  do { request = await req(rt, '/v1/dsh/plugin-api/api/error-fixture/request'); if (request.status === 400) break; await new Promise((r) => setTimeout(r, 20)); } while (Date.now() < deadline);
  check('plugin-request', 'request failure has actionable five fields', request.status === 400 && request.json.ok === false && request.json.code === 'invalid_request' && typeof request.json.error === 'string' && request.json.retryable === false && request.json.action === 'check_request');
  const engine = await req(rt, '/v1/dsh/plugin-api/api/error-fixture/engine');
  check('plugin-engine', 'downstream failure becomes 502 and retains the cause', engine.status === 502 && engine.json.error.message.includes('缺少期限规则'));
  check('error-redaction', 'internal paths, stacks and bearer values stay out of response', !/private\.txt|privateHandler|private-stack|synthetic-token-12345|C:/.test(engine.text));
  const conflict = await req(rt, '/v1/dsh/plugin-api/api/error-fixture/conflict');
  check('conflict', '409 conflict retains its independent payload', conflict.status === 409 && conflict.json.conflict.current === 3 && conflict.json.conflict.submitted === 2 && conflict.json.error === '案件版本冲突');
  const unknown = await req(rt, '/route-does-not-exist');
  check('unknown-path', '404 identifies original method and request path', unknown.status === 404 && unknown.json.error.message.includes('GET /route-does-not-exist'));
  const denied = await req(rt, '/v1/threads', { token: false });
  check('authentication', '401 preserves shell detection and adds guidance', denied.status === 401 && denied.json.ok === false && /bearer token required/i.test(denied.json.error) && denied.json.code === 'unauthorized');
  const malformed = await req(rt, '/v1/threads', { method: 'POST', body: '{', raw: true, headers: { 'content-type': 'application/json' } });
  check('core-request', 'malformed core body stays 400 with legacy code and action', malformed.status === 400 && malformed.json.code === 'validation_error' && malformed.json.action === 'check_request' && malformed.json.retryable === false);
  const method = await req(rt, '/v1/threads', { method: 'PUT', body: {} });
  check('method', 'method mismatch stays in the request tier', method.status === 400 && method.json.ok === false && method.json.action === 'check_request');
  const header = await fetch(rt.base + '/v1/dsh/plugin-api/api/error-fixture/request', { headers: { authorization: `Bearer ${rt.token}` } });
  await header.arrayBuffer();
  check('headers', 'projected plugin error keeps response headers', header.headers.get('x-fixture') === 'retained');
} finally {
  if (!rt.dead) { const exited = once(rt.child, 'exit'); rt.child.kill(); await exited; }
  rmSync(root, { recursive: true, force: true });
}
process.exitCode = finish('PROBE-162');
