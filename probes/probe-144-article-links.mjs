#!/usr/bin/env node
/** #144 A5: real Calc/Plegal HTTP -> actual laws/codes or official policy paragraphs.
 * Current 22 = original eight behavior checks (three missing references now
 * resolved) + fourteen real document bindings. Historical 21/failed logs stay.
 */
// @cat: 守卫
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const repo = fileURLToPath(new URL('..', import.meta.url)), args = process.argv.slice(2)
const option = (name, fallback) => args.includes(name) ? resolve(args[args.indexOf(name) + 1]) : fallback
const dist = option('--runtime-dir', join(repo, '../juscite/runtime/dist')), calc = option('--calc-root', join(repo, 'plugins/dsh-engine/calc'))
const legal = option('--legal-root', join(repo, 'plugins/dsh-engine/legal'))
const mirror = option('--mirror-root', join(repo, '../juscite-candidate-20261204/packaging/out/app-dir/resources/law-data-subset'))
if (!args.includes('--worker')) {
  mkdirSync(join(repo, 'probes/out'), { recursive: true }); const root = mkdtempSync(join(repo, 'probes/out/p144-article-links-'))
  for (const sub of ['home/AppData/Roaming', 'home/AppData/Local', 'tmp', 'dsh']) mkdirSync(join(root, sub), { recursive: true })
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'].filter(k => process.env[k]).map(k => [k, process.env[k]]))
  Object.assign(env, { HOME: join(root, 'home'), USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home/AppData/Roaming'), LOCALAPPDATA: join(root, 'home/AppData/Local'), TEMP: join(root, 'tmp'), TMP: join(root, 'tmp'), DSH_HOME: join(root, 'dsh'), JUSCITE_CALC_DB: join(root, 'calc.db'), JUSCITE_SKIP_LOCAL_ENV: '1' })
  console.log('ARTIFACTS=' + root)
  // Same public CSV reader budget as probe-144-laws-mirror; not an R startup budget.
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', root, '--runtime-dir', dist, '--calc-root', calc, '--legal-root', legal, '--mirror-root', mirror], { cwd: root, env, windowsHide: true, stdio: 'inherit', timeout: 180000 })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 1
} else {
  const root = args[args.indexOf('--worker') + 1], imp = p => import(pathToFileURL(join(dist, p + '.js')).href)
  const [{ DshPluginHost }, { EventBus }, { ApprovalGate }, { UserInputGate }, { Router }, { mountLawLibraryModule }, { calcRpc }, { sendDshPluginResponse, sendJson }] = await Promise.all(['host/dsh/host', 'server/events', 'server/approval-gate', 'server/user-input-gate', 'server/router', 'modules/law-library', 'modules/legal-calc', 'server/http-server'].map(imp))
  assert.ok(['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS'].every(name => existsSync(join(mirror, name))), 'real default five-file mirror required')
  const router = new Router(); mountLawLibraryModule(router, { dbPath: join(root, 'laws.db'), mirrorRoot: mirror })
  const store = {}, bus = new EventBus(store), host = new DshPluginHost({ dataDir: join(root, 'data'), store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
  let passed = 0, failed = 0; const results = []
  const check = async (name, action) => { try { await action(); passed++; results.push({ name, status: 'PASS' }); console.log('PASS ' + name) } catch (error) { failed++; results.push({ name, status: 'FAIL', error: error.message }); console.log('FAIL ' + name + ': ' + error.message) } }
  const nativeFetch = globalThis.fetch
  globalThis.fetch = (url, opts) => { assert.ok(/^http:\/\/127\.0\.0\.1(?::\d+)?\//.test(String(url)), 'no outbound test requests'); return nativeFetch(url, opts) }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1'); const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = Buffer.concat(chunks)
      if (url.pathname.startsWith('/v1/dsh/plugin-api/')) { const face = host.connectionFetchResolve(url.pathname.slice('/v1/dsh/plugin-api'.length)); assert.ok(face); return sendDshPluginResponse(res, await face.fetch(new Request(url.href, { method: req.method, ...(body.length ? { body, headers: { 'content-type': 'application/json' } } : {}) }))) }
      if (url.pathname === '/v1/juscite.legal.calc/rpc') { const input = JSON.parse(body); return sendJson(res, 200, calcRpc(input.method, input.params)) }
      const route = router.resolve('GET', url.pathname); assert.ok(route && route !== 'method_mismatch'); return sendJson(res, 200, await route.handler(req, { params: route.params, query: url.searchParams }))
    } catch (error) { sendJson(res, error.status || 400, { message: error.message }) }
  })
  try {
    assert.equal((await host.mountPackage(legal))[0].status, 'started'); assert.equal((await host.mountPackage(calc))[0].status, 'started'); await new Promise(done => server.listen(0, '127.0.0.1', done)); process.env.JUSCITE_RUNTIME_URL = 'http://127.0.0.1:' + server.address().port
    const call = async (path, body) => { const response = await fetch(process.env.JUSCITE_RUNTIME_URL + path, { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}) }); const data = await response.json(); assert.equal(response.status, 200, JSON.stringify(data)); return data }
    const calculate = async (method, params) => (await call('/v1/dsh/plugin-api/api/juscite-calc/calculate', { method, params })).result
    const penalty = await calculate('civil.penalty', { base_yuan: '100000', per: 'day', day_rate_percent: '0.01', days: 30 }), ref = penalty.law_references[0]
    await check('unchanged-penalty-arithmetic', () => assert.equal(penalty.total_yuan, '300.00'))
    await check('high585-exact-all-three-paragraphs', async () => { assert.equal(ref.article_codes?.length, 3); const text = await call(ref.local_path); assert.equal(text.WJBS, '1.2.156.3005.6-0100000000100020200528000300000'); assert.equal(text.articles.length, 3); assert.equal(text.capped, false); assert.deepEqual(text.missing, []); assert.match(text.articles[0].text, /^第五百八十五条/); assert.ok(text.articles.at(-1).text.includes('迟延履行')); assert.equal(ref.legal_applicability_verified, false) })
    const sources = JSON.parse(readFileSync(join(calc, 'sources.json'), 'utf8'))
    await check('all-ref-inventory-has-explicit-version-bindings', () => assert.equal(Object.keys(sources.local_articles || {}).length, 14))
    for (const [title, item] of Object.entries(sources.local_articles || {})) await check('real-mirror-codes:' + title, async () => {
      const codes = title === '诉讼费用交纳办法' ? [...sources.court_fee.local_article_codes['13'], ...sources.court_fee.local_article_codes['14']] : Object.values(item.articles).flat()
      const data = await call('/v1/juscite.law.library/documents/' + encodeURIComponent(item.document_code) + '/articles?limit=50&codes=' + encodeURIComponent(codes.join(',')))
      const metadata = await call('/v1/juscite.law.library/documents/' + encodeURIComponent(item.document_code))
      assert.equal(data.WJBS, item.document_code); assert.equal(metadata.GBRQ, item.promulgated_on); assert.equal(metadata.SXRQ, item.effective_on); assert.equal(data.articles.length, codes.length); assert.equal(data.capped, false); assert.deepEqual(data.missing, [])
      for (const label of Object.keys(item.articles)) assert.ok(data.articles.some(row => row.text.startsWith(label) || label === '税率表一' && row.text.startsWith('个人所得税税率表一')), label)
    })
    await check('loan-same-ref-resolves-2020-second-amendment', async () => { const value = await calculate('loan.lpr_four_times', { principal_yuan: '100000', contract_date: '2020-04-20', days: 365 }); const r = value.law_references[0]; assert.equal(r.local_document?.promulgated_on, '20201229'); const text = await call(r.local_path); assert.equal(text.articles.length, 9); assert.ok(text.articles[0].text.includes('四倍')); assert.ok(!text.articles.some(row => row.text.includes('年利率24%'))) })
    await check('delay-actual-citation-retains-all-eight-paragraphs', async () => { const value = await calculate('interest.delay', { principal_yuan: '100000', days: 100 }); assert.equal(value.total_yuan, '1750.00'); const text = await call(value.law_references[0].local_path); assert.equal(text.articles.length, 8); assert.ok(text.articles[0].text.startsWith('第一条')); assert.ok(text.articles.at(-1).text.startsWith('第四条')) })
    await check('annual-law-and-implementation-exact-links', async () => { const value = await calculate('annual_leave', { cumulative_years: 8 }); const [law, implementation] = value.law_references; assert.ok(law.local_path.includes('codes=')); assert.ok(implementation.local_path.includes('codes=')); assert.equal(implementation.local_missing, null); assert.equal(implementation.title, '企业职工带薪年休假实施办法'); const text = await call(implementation.local_path); assert.equal(text.WJBS, '1.2.156.3005.6-1300000000356120080918000000000'); assert.equal(text.articles.length, 4); assert.deepEqual(text.missing, []); assert.ok(text.articles[0].text.startsWith('第五条')); assert.ok(text.articles.at(-1).text.startsWith('第十二条')); assert.equal(implementation.legal_applicability_verified, false) })
    await check('non-compete-local-policy-no-first50-substitute', async () => { const value = await calculate('labor.non_compete', { monthly_wage_yuan: '8000', minimum_wage_yuan: '2500', minimum_wage_yuan_source: '合成地区2026公告', months: 12, compensation_percent: '30' }); const r = value.law_references[0]; assert.equal(r.local_missing, null); assert.equal(r.local_document, null); assert.equal(r.local_reference.id, 'mohrss-non-compete-2025-40'); assert.equal(r.legal_applicability_verified, false); const text = await call(r.local_path); assert.equal(text.lcccEncoded, false); assert.equal(text.WJBS, undefined); assert.equal(text.articles.length, 2); assert.ok(text.articles[0].text.startsWith('第十三条')); assert.match(text.articles[0].text, /30%/); assert.match(text.articles[1].text, /50%/) })
    await check('lawyer-local-policy-actual-sixth-clause', async () => { const value = await calculate('lawyer.contingency_fee', { amount_yuan: '1000000', case_type: '财产争议' }); const r = value.law_references[0]; assert.equal(r.local_missing, null); assert.equal(r.local_document, null); assert.equal(r.local_reference.id, 'moj-lawyer-fees-2021-87'); assert.equal(r.legal_applicability_verified, false); const text = await call(r.local_path); assert.equal(text.lcccEncoded, false); assert.equal(text.articles.length, 1); assert.ok(text.articles[0].text.startsWith('（六）')); for (const percent of [18, 15, 12, 9, 6]) assert.ok(text.articles[0].text.includes(percent + '%')); assert.equal(text.source.provenance, 'OFFICIAL_REPUBLICATION') })
  } finally { await host.disposeAllAsync(); server.closeAllConnections(); await new Promise(done => server.close(done)) }
  writeFileSync(join(root, 'results.json'), JSON.stringify({ expected: 22, passed, failed, results, mirror, calc, legal, dist }, null, 2)); console.log('PROBE-144-ARTICLE-LINKS ' + passed + '/' + (passed + failed) + ' PASS'); process.exitCode = failed || results.length !== 22 ? 1 : 0
}
