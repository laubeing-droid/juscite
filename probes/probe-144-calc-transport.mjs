#!/usr/bin/env node
/** Synthetic admitted-cookie relay; no actual credential or external request. */
// @cat:守卫
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { runtimeJson } from '../plugins/dsh-engine/legal/calc/transport.js'
const saved = new Map(['JUSCITE_RUNTIME_URL', 'JUSCITE_RUNTIME_TOKEN'].map((key) => [key, process.env[key]]))
const received = []
const server = createServer(async (request, response) => {
  let body = ''; for await (const part of request) body += part
  received.push({ path: request.url, headers: request.headers, method: request.method, body })
  if (request.url === '/redirect') { response.writeHead(302, { location: '/redirect-destination' }); return response.end() }
  response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ ok: true }))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
process.env.JUSCITE_RUNTIME_URL = `http://127.0.0.1:${server.address().port}`
process.env.JUSCITE_RUNTIME_TOKEN = 'synthetic-internal-token'
let count = 0
const check = async (name, action) => { await action(); count++; console.log(`PASS ${name}`) }
try {
  await check('cookie-whitelist', async () => {
    await runtimeJson('/fees', { amount_cents: '50000' }, undefined, { Cookie: 'synthetic-session=A', authorization: 'untrusted-authorization', 'x-untrusted': 'not-forwarded' })
    const row = received.at(-1)
    assert.equal(row.headers.cookie, 'synthetic-session=A'); assert.equal(row.headers.authorization, 'Bearer synthetic-internal-token'); assert.equal(row.headers['x-untrusted'], undefined)
    assert.deepEqual(JSON.parse(row.body), { amount_cents: '50000' })
  })
  await check('parallel-call-context-isolation', async () => {
    await Promise.all(['A', 'B'].map((value) => runtimeJson('/context-' + value, undefined, undefined, { cookie: `synthetic-session=${value}` })))
    for (const value of ['A', 'B']) assert.equal(received.find((row) => row.path === '/context-' + value).headers.cookie, `synthetic-session=${value}`)
  })
  await check('empty-context-no-ambient-cookie', async () => { await runtimeJson('/empty'); assert.equal(received.at(-1).headers.cookie, undefined); assert.equal(received.at(-1).method, 'GET') })
  await check('external-target-refused-before-fetch', async () => { const before = received.length; await assert.rejects(() => runtimeJson('https://example.invalid/', {}, undefined, { cookie: 'synthetic-session=A' }), /仅允许/); assert.equal(received.length, before) })
  await check('redirect-is-an-error', async () => { await assert.rejects(() => runtimeJson('/redirect', undefined, undefined, { cookie: 'synthetic-session=A' }), /fetch failed|redirect/); assert.ok(!received.some((row) => row.path === '/redirect-destination')) })
} finally {
  server.closeAllConnections(); await new Promise((resolve) => server.close(resolve))
  for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
}
console.log(`probe-144-calc-transport: ${count}/${count} PASS`)
