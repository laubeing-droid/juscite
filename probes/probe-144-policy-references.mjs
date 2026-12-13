#!/usr/bin/env node
// @cat: 守卫
/** Actual Plegal + Calc owners over local HTTP, entirely synthetic writable roots. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const repo = fileURLToPath(new URL('..', import.meta.url)), args = process.argv.slice(2)
const dist = args.includes('--runtime-dir') ? resolve(args[args.indexOf('--runtime-dir') + 1]) : join(repo, 'runtime/dist')
if (!args.includes('--worker')) {
  mkdirSync(join(repo, 'probes/out'), { recursive: true }); const root = mkdtempSync(join(repo, 'probes/out/p144-policies-'))
  for (const part of ['home/AppData/Roaming', 'home/AppData/Local', 'tmp', 'dsh']) mkdirSync(join(root, part), { recursive: true })
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
  Object.assign(env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home/AppData/Roaming'), LOCALAPPDATA: join(root, 'home/AppData/Local'),
    TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_CALC_DB: join(root, 'calc.db'), JUSCITE_SKIP_LOCAL_ENV: '1' })
  console.log('ARTIFACTS=' + root)
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', root, '--runtime-dir', dist], { cwd: root, env, windowsHide: true, stdio: 'inherit', timeout: 60000 })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
} else {
  const root = args[args.indexOf('--worker') + 1], imp = name => import(pathToFileURL(join(dist, name + '.js')).href)
  const [{ DshPluginHost }, { EventBus }, { ApprovalGate }, { UserInputGate }, { sendDshPluginResponse, sendJson }, { calcRpc }] = await Promise.all(
    ['host/dsh/host', 'server/events', 'server/approval-gate', 'server/user-input-gate', 'server/http-server', 'modules/legal-calc'].map(imp))
  const store = {}, bus = new EventBus(store), host = new DshPluginHost({ dataDir: join(root, 'data'), store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
  const results = [], check = async (id, work) => { try { await work(); results.push({ id, status: 'PASS' }); console.log('PASS ' + id) } catch (error) { results.push({ id, status: 'FAIL', error: error.message }); console.log('FAIL ' + id + ': ' + error.message) } }
  const nativeFetch = globalThis.fetch; let outbound = 0
  globalThis.fetch = (url, options) => { if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(String(url))) { outbound++; throw Error('outbound test request forbidden') } return nativeFetch(url, options) }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1'), chunks = []; for await (const chunk of req) chunks.push(chunk)
      if (url.pathname === '/v1/juscite.legal.calc/rpc') { const input = JSON.parse(Buffer.concat(chunks)); return sendJson(res, 200, calcRpc(input.method, input.params)) }
      const path = url.pathname.replace(/^\/v1\/dsh\/plugin-api/, ''), face = host.connectionFetchResolve(path)
      assert.ok(face, 'actual owner route: ' + path)
      await sendDshPluginResponse(res, await face.fetch(new Request(url.href, { method: req.method, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) })))
    } catch (error) { sendJson(res, 500, { error: error.message }) }
  })
  try {
    for (const name of ['legal', 'calc']) assert.equal((await host.mountPackage(join(repo, 'plugins/dsh-engine', name)))[0].status, 'started')
    await new Promise(done => server.listen(0, '127.0.0.1', done)); const base = 'http://127.0.0.1:' + server.address().port
    process.env.JUSCITE_RUNTIME_URL = base
    const raw = (path, body, method = body === undefined ? 'GET' : 'POST') => fetch(base + path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const call = async (path, body) => { const response = await raw(path, body), value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value }
    const policy = '/v1/dsh/plugin-api/api/juscite-legal/reference-materials'
    const nonCompeteId = 'mohrss-non-compete-2025-40', feesId = 'moj-lawyer-fees-2021-87'
    await check('full-noncompete-official-reference', async () => { const value = await call(policy + '?id=' + nonCompeteId); assert.equal(value.articles.length, 38); assert.equal(value.articles.filter(row => /^第[一二三四五六七八九十]+条 /.test(row.text)).length, 25); assert.equal(value.lcccEncoded, false); assert.equal(value.legalApplicabilityVerified, false); assert.equal(value.WJBS, undefined); assert.equal(value.kind, 'policy_reference') })
    await check('exact-thirteenth-both-paragraphs', async () => { const value = await call(policy + '?id=' + nonCompeteId + '&paragraphs=p023,p024'); assert.deepEqual(value.articles.map(row => row.contentCode), ['p023', 'p024']); assert.ok(value.articles[0].text.startsWith('第十三条 ')); assert.match(value.articles[0].text, /30%/); assert.match(value.articles[1].text, /50%/); assert.deepEqual(value.missing, []); assert.equal(value.capped, false) })
    await check('separate-issue-republication-dates', async () => { const value = await call(policy + '?id=' + nonCompeteId); assert.equal(value.source.issuedOn, '2025-09-04'); assert.equal(value.source.publishedOn, '2025-09-13'); assert.equal(value.source.provenance, 'OFFICIAL_REPUBLICATION'); assert.equal(value.source.url, 'https://app.www.gov.cn/govdata/gov/202509/13/536638/article.html'); assert.equal(value.effectiveOn, undefined) })
    await check('full-fees-official-republication', async () => { const value = await call(policy + '?id=' + feesId); assert.equal(value.articles.length, 25); assert.equal(value.articles.filter(row => /^（[一二三四五六七八九十]+）/.test(row.text)).length, 16); assert.equal(value.source.issuedOn, '2021-12-28'); assert.equal(value.source.publishedOn, '2022-04-05'); assert.match(value.source.publisher, /会宁县/); assert.match(value.source.originalUrl, /moj\.gov\.cn/); assert.equal(value.lcccEncoded, false) })
    await check('actual-sixth-clause-all-five-tiers', async () => { const value = await call(policy + '?id=' + feesId + '&paragraphs=p011'); assert.equal(value.articles.length, 1); assert.ok(value.articles[0].text.startsWith('（六）')); for (const percent of [18, 15, 12, 9, 6]) assert.ok(value.articles[0].text.includes(percent + '%')); assert.match(value.articles[0].text, /最终实现的债权或者减免的债务金额/) })
    await check('unknown-material-named-refusal', async () => { const response = await raw(policy + '?id=not-owned'), value = await response.json(); assert.equal(response.status, 404); assert.equal(value.error.message, 'reference_material_not_found'); assert.equal(value.articles, undefined) })
    await check('unknown-paragraph-never-other-text', async () => { const response = await raw(policy + '?id=' + feesId + '&paragraphs=p011,p999'); assert.equal(response.status, 404); assert.equal((await response.json()).error.message, 'reference_paragraph_not_found') })
    await check('duplicate-query-and-path-not-filesystem', async () => { assert.equal((await raw(policy + '?id=' + feesId + '&id=' + feesId)).status, 400); assert.equal((await raw(policy + '?id=' + feesId + '&path=C:/synthetic')).status, 400); assert.equal((await raw(policy + '?id=../../outside')).status, 404) })
    await check('head-and-no-store', async () => { const response = await raw(policy + '?id=' + feesId, undefined, 'HEAD'); assert.equal(response.status, 200); assert.equal(await response.text(), ''); assert.equal(response.headers.get('cache-control'), 'no-store') })
    const calculate = async (method, params) => (await call('/v1/dsh/plugin-api/api/juscite-calc/calculate', { method, params })).result
    await check('calc-noncompete-same-arithmetic-new-source', async () => { const result = await calculate('labor.non_compete', { monthly_wage_yuan: '8000', minimum_wage_yuan: '2500', minimum_wage_yuan_source: '合成地区人工依据', months: 12, compensation_percent: '30' }); const ref = result.law_references[0]; assert.equal(ref.local_reference.id, nonCompeteId); assert.equal(ref.local_missing, null); assert.equal(ref.local_document, null); assert.equal(ref.lccc_encoded, false); assert.equal(ref.legal_applicability_verified, false); const value = await call(ref.local_path); assert.equal(value.articles.length, 2); assert.equal(ref.url, 'https://app.www.gov.cn/govdata/gov/202509/13/536638/article.html'); assert.equal(result.monthly_yuan, '2500.00') })
    await check('calc-fee-tier-same-arithmetic-new-source', async () => { const result = await calculate('lawyer.contingency_fee', { amount_yuan: '1000000', case_type: '财产争议' }); assert.equal(result.cap_total_yuan, '180000.00'); const ref = result.law_references[0]; assert.equal(ref.local_reference.id, feesId); assert.equal(ref.legal_applicability_verified, false); assert.match(ref.url, /moj\.gov\.cn/); assert.equal((await call(ref.local_path)).articles[0].contentCode, 'p011') })
    await check('lccc-civil-reference-stays-encoded', async () => { const result = await calculate('civil.penalty', { base_yuan: '100000', per: 'day', day_rate_percent: '0.01', days: 30 }), ref = result.law_references[0]; assert.equal(result.total_yuan, '300.00'); assert.equal(ref.article_codes.length, 3); assert.equal(ref.local_reference, undefined); assert.ok(ref.local_path.startsWith('/v1/juscite.law.library/documents/')); assert.equal(ref.local_document.promulgated_on, '20200528') })
    await check('no-request-to-official-network', () => assert.equal(outbound, 0))
  } finally { await host.disposeAllAsync(); server.closeAllConnections(); await new Promise(done => server.close(done)) }
  const passed = results.filter(row => row.status === 'PASS').length
  writeFileSync(join(root, 'results.json'), JSON.stringify({ planned: 13, passed, failed: results.length - passed, notRun: 13 - results.length, results, dist }, null, 2))
  console.log('PROBE-144-POLICY-REFERENCES ' + passed + '/13 PASS'); process.exitCode = passed === 13 ? 0 : 1
}
