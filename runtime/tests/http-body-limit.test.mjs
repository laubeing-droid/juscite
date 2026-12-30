import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';

const policy = { maxBytes: Math.ceil(20 * 1024 * 1024 / 3) * 4 + 4096, idleTimeoutMs: 30_000, allowTransferEncoding: false };

async function endpoint(t) {
  const server = new Worker(new URL('./fixtures/http-body-limit.mjs', import.meta.url), { workerData: policy });
  t.after(() => server.terminate());
  const [url] = await once(server, 'message');
  return url;
}

test('the client uploading document text sees the rejection, even one byte over the intake cap', async t => {
  const url = await endpoint(t);
  const body = 'A'.repeat(policy.maxBytes + 1);
  const accepted = await fetch(url, { method: 'POST', body: body.slice(1) });
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).bytes, policy.maxBytes);
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { method: 'POST', body });
    assert.equal(res.status, 413);
    assert.equal(res.headers.get('connection'), 'close');
    assert.equal((await res.json()).code, 'body_too_large');
  }
  const next = await fetch(url, { method: 'POST', body: 'ok' });
  assert.equal((await next.json()).bytes, 2);
});

test('oversized Content-Length is rejected without waiting for the upload', { timeout: 5000 }, async t => {
  const url = await endpoint(t);
  const req = request(url, { method: 'POST', headers: { 'content-length': policy.maxBytes + 1 } });
  t.after(() => req.destroy());
  const receipt = once(req, 'response');
  req.flushHeaders();
  const [res] = await receipt;
  assert.equal(res.statusCode, 413);
  assert.equal(res.headers.connection, 'close');
  let json = '';
  for await (const part of res) json += part;
  assert.equal(JSON.parse(json).code, 'body_too_large');
});
