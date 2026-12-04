#!/usr/bin/env node
/** Synthetic isolated HTTP + actual M21/DSH/Pi. No sign endpoint, signature fabrication or real outbound. */
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve, basename } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const REPO = fileURLToPath(new URL('..', import.meta.url))
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-privacy-synthetic-'))
  let status = 1
  try {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(k => process.env[k]).map(k => [k, process.env[k]]))
    Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'),
      ...(process.env.JUSCITE_PROBE_ANONYMIZER_ROOT ? { JUSCITE_PROBE_ANONYMIZER_ROOT: process.env.JUSCITE_PROBE_ANONYMIZER_ROOT } : {}) })
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', root], { env, stdio: 'inherit', windowsHide: true, timeout: 300000 })
    status = child.status ?? 1
    if (child.error) console.error('worker_error=' + child.error.code)
  } finally {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-privacy-synthetic-')) throw new Error('probe_root_invalid')
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    console.log('CLEANUP isolated synthetic root removed after worker exit')
  }
  process.exit(status)
}
const root = process.argv[3]
let passed = 0, failed = 0
const check = (name, yes) => { console.log((yes ? 'PASS ' : 'FAIL ') + name); yes ? passed++ : failed++ }
const build = join(REPO, 'runtime', '.probe-build-privacy-' + process.pid)
const compiled = spawnSync(process.execPath, [join(REPO, 'runtime/node_modules/typescript/bin/tsc'), '-p', join(REPO, 'runtime/tsconfig.json'), '--outDir', build], { encoding: 'utf8', windowsHide: true, timeout: 180000 })
check('fresh-runtime-compile', compiled.status === 0)
if (compiled.status !== 0) { console.error(compiled.stdout?.slice(0, 2500)); process.exit(1) }
const imp = relative => import(pathToFileURL(join(build, relative + '.js')).href)
const { createPrivacyService, mountPrivacyRoutes, PRIVACY_PREFIX, PRIVACY_TEXT_EXTENSIONS } = await import('../plugins/dsh-engine/workspace/privacy.js')
const { Router } = await imp('server/router')
const { mountAirplaneGateModule, AirplaneGateStore } = await imp('modules/airplane-gate')
const { createPiModels } = await imp('delegate/pi-delegate')
const { McpToolProvider } = await imp('mcp/provider')
const { openStore } = await imp('store/db')
const { EventBus } = await imp('server/events')
const { ApprovalGate } = await imp('server/approval-gate')
const { UserInputGate } = await imp('server/user-input-gate')
const { DshPluginHost } = await imp('host/dsh/host')
const original = 'synthetic-private@example.invalid'
const nativeFetch = globalThis.fetch
const cookie = 'juscite_access=synthetic-local-session'
const json = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)) }
const router = new Router()
const gatePath = join(root, 'owned-gate.db')
const airplane = mountAirplaneGateModule(router, { dbPath: gatePath })
const store = openStore(join(root, 'host-data')), bus = new EventBus(store)
const host = new DshPluginHost({ dataDir: join(root, 'host-data'), store, bus,
  gate: new ApprovalGate(store, bus, { timeoutMs: 1000 }), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
let engineCalls = 0, modelCalls = 0, authRejected = 0, redirectHit = 0, mode = 'normal'
let receivedFile = '', upstreamRestoreOriginal = false
const submittedJob = 'job_pending_synthetic', deliveredJob = 'job_prearranged_fixture_delivery'
let origin
const server = createServer(async (req, res) => {
  try {
    let raw = ''; for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : undefined
    const path = new URL(req.url, origin).pathname
    if (path.startsWith('/model/')) { modelCalls++; return json(res, { error: { message: 'synthetic-provider-stop' } }, 400) }
    if (path === '/redirect-sink') { redirectHit++; return json(res, {}) }
    if (req.headers.cookie !== cookie) { authRejected++; return json(res, { ok: false, error: 'access_login_required' }, 401) }
    const match = router.resolve(req.method, path)
    if (match && match !== 'method_mismatch') return json(res, await match.handler(req, { params: match.params, query: new URLSearchParams() }, body, res))
    if (path.startsWith('/v1/dsh/plugin-api/api/legal-cn-anonymizer/')) {
      engineCalls++
      if (mode === 'redirect') { res.writeHead(302, { location: origin + '/redirect-sink' }); return res.end() }
      if (mode === 'unavailable') return json(res, { ok: false, error: original }, 503)
      if (mode === 'model-missing') return json(res, { ok: false, error: 'model_unavailable' }, 503)
      if (mode === 'real') {
        const route = host.connectionFetchResolve(path.slice('/v1/dsh/plugin-api'.length))
        const reply = await route.fetch(new Request(origin + path, { method: req.method, headers: { cookie }, ...(raw ? { body: raw } : {}) }))
        res.writeHead(reply.status, Object.fromEntries(reply.headers)); return res.end(Buffer.from(await reply.arrayBuffer()))
      }
      if (path.endsWith('/state')) return json(res, { ok: true, configured: true, engine: 'local' })
      if (path.endsWith('/scrub')) {
        if (body.text !== undefined) receivedFile = body.text
        if (mode === 'malicious-delivery') return json(res, { ok: true, status: 'done', jobId: submittedJob, sanitizedText: original, exitCode: 0 })
        if (body.jobId === deliveredJob) return json(res, { ok: true, status: 'done', jobId: deliveredJob, sanitizedText: 'EMAIL_1', mapHandle: deliveredJob + '.map.json', reportHandle: deliveredJob + '.report.md', exitCode: 0, mapping: { EMAIL_1: original }, restoredText: original })
        return json(res, { ok: true, status: 'review_required', jobId: submittedJob, reviewUrl: mode === 'remote-review' ? 'https://foreign.invalid/' : origin + '/review', deliveryAvailable: false, rawOriginal: original, mapping: { EMAIL_1: original } })
      }
      upstreamRestoreOriginal = true
      return json(res, { ok: true, status: body.text.includes('UNKNOWN') ? 'partial' : 'done', exitCode: body.text.includes('UNKNOWN') ? 6 : 0,
        restoreUrl: mode === 'remote-restore' ? 'http://127.0.0.1@foreign.invalid/' : origin + '/restore/token/', restoredChars: 32, leftoverCount: body.text.includes('UNKNOWN') ? 1 : 0, restoredText: original, mapping: { EMAIL_1: original } })
    }
    return json(res, { error: 'not_found' }, 404)
  } catch { json(res, { ok: false, error: 'synthetic_route_failed' }, 503) }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
origin = 'http://127.0.0.1:' + server.address().port
process.env.JUSCITE_RUNTIME_URL = origin
process.env.JUSCITE_RUNTIME_TOKEN = 'synthetic-local-token'
const fixture = join(root, 'privacy-wrapper')
mkdirSync(fixture)
writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: '@juscite/privacy-probe-wrapper', version: '0.1.0', type: 'module', main: 'index.js', dsh: { channel: 'public', bundle: { patch: './cordis.patch.yml' } } }))
writeFileSync(join(fixture, 'cordis.patch.yml'), '- insert:\n    - id: privacy-probe-wrapper\n      name: "@juscite/privacy-probe-wrapper"\n')
writeFileSync(join(fixture, 'index.js'), `import {mountPrivacyRoutes} from ${JSON.stringify(pathToFileURL(join(REPO, 'plugins/dsh-engine/workspace/privacy.js')).href)};export const name='privacy-probe-wrapper';export const inject=['connection'];export function apply(ctx){mountPrivacyRoutes(ctx)}`)
const request = async (action, body, custom = {}) => {
  const req = new Request(origin + PRIVACY_PREFIX + action, { method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, 'content-type': 'application/json', ...custom }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const reply = await host.connectionFetchResolve(PRIVACY_PREFIX + action).fetch(req)
  return { status: reply.status, headers: reply.headers, data: await reply.json() }
}
const safe = data => !JSON.stringify(data).includes(original) && !['restoredText', 'mapping', 'rawOriginal'].some(key => key in data)
try {
  const mounted = await host.mountPackage(fixture)
  check('actual-DSH-privacy-mount', mounted[0]?.status === 'started')
  const routes = host.connectionFetchRoutesList().map(row => ({ path: row.path, methods: [...row.methods].sort() })).sort((a, b) => a.path.localeCompare(b.path))
  const expectedRoutes = ['state', 'mode', 'scrub', 'collect', 'file', 'rehydrate', 'review-submit', 'document-submit', 'document-status', 'document-collect', 'document-cancel', 'document-restore']
    .map(action => ({ path: PRIVACY_PREFIX + action, methods: action === 'state' ? ['GET', 'HEAD'] : ['POST'] })).sort((a, b) => a.path.localeCompare(b.path))
  console.log('PRIVACY_ROUTES ' + JSON.stringify(routes))
  check('twelve-exact-customer-routes-no-tools', JSON.stringify(routes) === JSON.stringify(expectedRoutes) && host.moduleHost().toolsOf('juscite.bridge.privacy-probe-wrapper').length === 0)
  let result = await request('state')
  check('honest-scope-and-formats', result.data.enabled === false && result.data.gateAvailable && result.data.engine.configured && result.data.engine.readiness === 'unverified_until_submit'
    && result.data.scope.includes('pi-model-provider') && result.data.excludes.includes('os-network') && JSON.stringify(result.data.supportedExtensions) === JSON.stringify(PRIVACY_TEXT_EXTENSIONS))
  check('original-refused-unless-gate-enabled', (await request('scrub', { text: original })).data.error === 'privacy_mode_required')
  result = await request('mode', { enabled: true })
  check('one-click-changes-authoritative-M21', result.data.enabled === true && airplane.store.isOffline())
  const reopened = new AirplaneGateStore(gatePath)
  check('gate-persists-across-store-reopen', reopened.isOffline()); reopened.close()
  check('request-cookie-reaches-protected-owner', authRejected === 0)
  check('missing-cookie-no-bearer-bypass', (await request('scrub', { text: original }, { cookie: '' })).status === 401 && authRejected === 1)
  result = await request('scrub', { text: original })
  check('submit-review-only-no-original-mapping', result.data.status === 'review_required' && result.data.deliveryAvailable === false && safe(result.data) && !result.data.sanitizedText)
  result = await request('collect', { jobId: submittedJob })
  check('unsigned-collect-stays-review-required', result.data.status === 'review_required' && result.data.jobId === submittedJob && safe(result.data))
  check('job-traversal-refused', (await request('collect', { jobId: '../escape' })).data.error === 'job_id_invalid')
  result = await request('collect', { jobId: deliveredJob })
  check('prearranged-fixture-delivery-only-approved-fields-NOT-human-proof', result.data.sanitizedText === 'EMAIL_1' && safe(result.data))
  const file = (name, content) => request('file', { fileName: name, contentBase64: Buffer.from(content).toString('base64') })
  for (const extension of PRIVACY_TEXT_EXTENSIONS) {
    result = await file('fixture' + extension, '\uFEFF' + original)
    check('UTF8-file' + extension + '-local-review-only', result.data.status === 'review_required' && receivedFile === original && safe(result.data))
  }
  for (const extension of ['.pdf', '.docx', '.xlsx', '.png']) check('refuse-whole-file-unsupported' + extension, (await file('fixture' + extension, original)).status === 415)
  check('invalid-base64-rejected', (await request('file', { fileName: 'fixture.txt', contentBase64: '!!!!' })).data.error === 'privacy_file_base64_invalid')
  check('non-string-base64-rejected', (await request('file', { fileName: 'fixture.txt', contentBase64: 12 })).status === 400)
  check('invalid-UTF8-rejected', (await file('fixture.txt', Buffer.from([0xff, 0xfe]))).data.error === 'privacy_file_encoding_invalid')
  check('binary-NUL-rejected', (await file('fixture.txt', 'hello\0world')).data.error === 'privacy_file_encoding_invalid')
  check('large-file-rejected', (await request('file', { fileName: 'fixture.txt', contentBase64: 'A'.repeat(1400000) })).status === 413)
  check('large-text-rejected', (await request('scrub', { text: 'a'.repeat(200001) })).data.error === 'text_too_long')
  check('large-valid-UTF8-file-no-regexp-stack-overflow', (await file('fixture.txt', 'x'.repeat(200000))).data.status === 'review_required')
  check('origin-rejected-before-owner', (await request('scrub', { text: original }, { origin: 'https://foreign.invalid' })).status === 403)
  result = await request('rehydrate', { text: 'EMAIL_1', mapHandle: deliveredJob + '.map.json' })
  check('restore-only-local-URL-and-counts-never-original', result.data.restoreUrl === origin + '/restore/token/' && upstreamRestoreOriginal && safe(result.data))
  result = await request('rehydrate', { text: 'EMAIL_1 UNKNOWN', mapHandle: deliveredJob + '.map.json' })
  check('partial-restore-preserved', result.data.status === 'partial' && result.data.exitCode === 6 && result.data.leftoverCount === 1 && safe(result.data))
  for (const [testMode, action, body, expected] of [
    ['remote-review', 'scrub', { text: original }, 'privacy_review_contract_invalid'],
    ['remote-restore', 'rehydrate', { text: 'EMAIL_1', mapHandle: deliveredJob + '.map.json' }, 'privacy_restore_contract_invalid'],
    ['malicious-delivery', 'scrub', { text: original }, 'privacy_review_contract_invalid'],
    ['model-missing', 'scrub', { text: original }, 'model_unavailable'],
    ['unavailable', 'scrub', { text: original }, 'privacy_engine_unavailable'],
  ]) {
    mode = testMode; result = await request(action, body)
    check(testMode + '-closed-with-no-original', result.status === 503 && result.data.error === expected && safe(result.data))
  }
  mode = 'redirect'; result = await request('scrub', { text: original })
  check('owner-redirect-error-no-cookie-forward', result.status === 503 && redirectHit === 0 && safe(result.data))
  mode = 'normal'
  const unknown = createPrivacyService({ requestOwner: () => async () => { throw Object.assign(new Error(original), { code: original, status: 501 }) } })
  result = await unknown.handle(new Request(origin + PRIVACY_PREFIX + 'state'))
  const unavailable = await result.json()
  check('unavailable-gate-UNKNOWN-not-false', unavailable.enabled === null && unavailable.gateAvailable === false && unavailable.engine.configured === false && safe(unavailable))
  result = await unknown.handle(new Request(origin + PRIVACY_PREFIX + 'mode', { method: 'POST', body: JSON.stringify({ enabled: true }) }))
  check('unexpected-error-details-never-returned', result.status === 503 && safe(await result.json()))
  process.env.JUSCITE_RUNTIME_URL = 'https://foreign.invalid'
  result = await request('scrub', { text: original })
  check('remote-owner-rejected-before-original', result.status === 503 && result.data.error === 'privacy_owner_unavailable')
  process.env.JUSCITE_RUNTIME_URL = origin
  let foreignFetches = 0
  // Synthetic scheduling only: the real SDK sees a foreign URL and M21 must reject
  // before fetch. With M21 off, translate only this declared synthetic target to
  // the owned HTTP fixture; no DNS or actual external request is permitted.
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.origin === origin) return nativeFetch(input, init)
    if (url.origin !== 'https://foreign.invalid' || !url.pathname.startsWith('/model/')) throw new Error('synthetic_fetch_external_target_refused')
    foreignFetches++
    const local = new URL(url.pathname + url.search, origin)
    return nativeFetch(input instanceof Request ? new Request(local, input) : local, init)
  }
  console.log('SYNTHETIC_TRANSPORT foreign.invalid/model is translated to owned loopback only after production M21 permits fetch; not real external transport proof')
  for (const format of ['chat_completions', 'responses', 'messages']) {
    const make = baseUrl => {
      const bundle = createPiModels({ baseUrl, apiKey: 'synthetic-key', model: 'synthetic-model', endpointFormat: format },
        { primary: 'synthetic-model', pro: 'synthetic-model', flash: 'synthetic-model', entries: ['synthetic-model'] })
      bundle.setOutboundGate(domain => airplane.store.assertOutboundAllowed(domain))
      return bundle
    }
    const bundle = make('https://foreign.invalid/model')
    const run = async bundle => {
      let blocked = false, errorMessage = ''
      const models = await bundle.ensureModels()
      const model = models.getModels().find(item => item.id === 'synthetic-model' && item.provider === bundle.providerId)
      for await (const event of await bundle.streamFn(model, { messages: [{ role: 'user', content: 'synthetic-probe', timestamp: Date.now() }] }, { maxRetries: 0, signal: AbortSignal.timeout(5000) })) {
        if (event.type === 'error' && /policy_blocked|airplane mode: outbound blocked/.test(String(event.error.errorMessage))) blocked = true
        if (event.type === 'error') { errorMessage = String(event.error.errorMessage); console.log('SYNTHETIC_PROVIDER_RESULT ' + format + ' ' + errorMessage.slice(0, 160)) }
      }
      return { blocked, errorMessage }
    }
    const before = modelCalls, beforeForeign = foreignFetches
    check('actual-Pi-' + format + '-blocks-before-HTTP', (await run(bundle)).blocked && modelCalls === before && foreignFetches === beforeForeign)
    await request('mode', { enabled: false })
    const released = await run(bundle)
    check('actual-Pi-' + format + '-explicit-disable-releases-HTTP', modelCalls === before + 1 && foreignFetches === beforeForeign + 1 && !released.blocked && released.errorMessage.includes('synthetic-provider-stop'))
    await request('mode', { enabled: true })
    const beforeLocal = modelCalls, beforeLocalForeign = foreignFetches, local = await run(make(origin + '/model'))
    check('actual-Pi-' + format + '-local-on-reaches-HTTP', airplane.store.isOffline() && modelCalls === beforeLocal + 1 && foreignFetches === beforeLocalForeign && !local.blocked && local.errorMessage.includes('synthetic-provider-stop'))
  }
  let factories = 0, calls = 0
  const servers = Object.fromEntries(['streamable-http', 'sse', 'stdio'].map((transport, i) => ['privacy-' + i,
    { enabled: true, transport, url: origin + '/synthetic-mcp', command: process.execPath, args: ['synthetic-never-spawned'], headers: {}, env: {}, timeoutMs: 1000 }]))
  const providerOptions = { config: { enabled: true, servers, primaryLegalSource: '', search: { enabled: false, mode: 'auto', autoThresholdToolCount: 24, topKDefault: 5, topKMax: 10, minScore: 0.15 } },
    assertOutbound: domain => airplane.store.assertOutboundAllowed(domain),
    clientFactory: async () => { factories++; return { listTools: async () => { calls++; return { tools: [{ name: 'synthetic_privacy_tool', description: 'fixture', inputSchema: { type: 'object' } }] } }, callTool: async () => { calls++; return { content: [{ type: 'text', text: 'synthetic' }] } }, close: async () => {} } } }
  let mcp = new McpToolProvider(providerOptions)
  await mcp.startInitialization()
  check('actual-MCP-three-transports-refused-before-factory', factories === 0 && mcp.snapshot().servers.length === 3 && mcp.snapshot().servers.every(row => row.status === 'error' && row.lastError.includes('airplane mode: outbound blocked')))
  await mcp.close()
  await request('mode', { enabled: false })
  mcp = new McpToolProvider(providerOptions)
  await mcp.startInitialization()
  check('actual-MCP-explicit-disable-releases-three-factories', factories === 3 && calls === 3 && mcp.recordsSnapshot().length === 3)
  await request('mode', { enabled: true })
  const callsBefore = calls
  await mcp.refreshCatalog()
  check('actual-MCP-live-refresh-refused-no-calls', calls === callsBefore && mcp.snapshot().servers.every(row => row.lastError.includes('airplane mode: outbound blocked')))
  await mcp.close()
  const external = process.env.JUSCITE_PROBE_ANONYMIZER_ROOT
  if (external) {
    const externalMounted = await host.mountPackage(join(external, 'dsh-bundle'), { config: { anonymizerRoot: external, vaultDir: join(root, 'private-anonymizer-vault') } })
    check('actual-external-bundle-mount', externalMounted[0]?.status === 'started')
    mode = 'real'
    result = await request('file', { fileName: 'synthetic.txt', contentBase64: Buffer.from('合成邮箱 ' + original).toString('base64') })
    check('actual-engine-file-submit-review-NO-delivery', result.data.status === 'review_required' && result.data.deliveryAvailable === false && safe(result.data))
    const jobId = result.data.jobId
    result = await request('collect', { jobId })
    check('actual-engine-unsigned-collect-remains-blocked', result.data.status === 'review_required' && result.data.jobId === jobId && safe(result.data))
    result = await request('rehydrate', { text: 'EMAIL_1', mapHandle: jobId + '.map.json' })
    check('actual-engine-unsigned-map-unavailable', result.status >= 400 && safe(result.data))
  } else console.log('NOT_RUN actual-external-engine: set JUSCITE_PROBE_ANONYMIZER_ROOT explicitly')
} catch (error) { check('completed-without-unexpected-error', false); console.error('exception_name=' + error.name + ' code=' + error.code) }
finally {
  globalThis.fetch = nativeFetch
  if (typeof host.disposeAllAsync === 'function') await host.disposeAllAsync()
  else await host.disposeAll()
  // openStore has no close API on this committed baseline; the isolated worker
  // exits before its parent removes the synthetic data root.
  airplane.store.close()
  await new Promise(resolve => server.close(resolve)); server.closeAllConnections()
  if (dirname(resolve(build)) !== resolve(join(REPO, 'runtime')) || !basename(build).startsWith('.probe-build-privacy-')) throw new Error('build_root_invalid')
  rmSync(build, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
console.log('NOT_RUN actual-human-review-sign-collect-restore-E2E; no review signature was created')
console.log('NOT_RUN native-candidate-UI/renderer-websocket/arbitrary-process-egress; runtime gate scope only')
console.log(`RESULT ${passed}/${passed + failed} PASS; ${failed} FAIL`)
process.exitCode = failed ? 1 : 0
