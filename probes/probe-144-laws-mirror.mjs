#!/usr/bin/env node
/** #144/D7: actual distributed CSV + existing laws reader + normal calc page.
 * Public statute text is real; amounts/cases/user homes are synthetic.
 * This in-process proof does not replace the packaged CLI default-path test.
 */
// @cat: 守卫
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const repo = fileURLToPath(new URL('..', import.meta.url)), self = fileURLToPath(import.meta.url)
if (process.argv[2] !== '--worker') {
  mkdirSync(join(repo, 'probes/out'), { recursive: true })
  const root = mkdtempSync(join(repo, 'probes/out/p144-laws-'))
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
  Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_CALC_DB: join(root, 'calc.db'), JUSCITE_CASES_REGISTRY_DB: join(root, 'cases.db'), JUSCITE_CLIENTS_BOOK_DB: join(root, 'clients.db'), JUSCITE_EVIDENCE_DB: join(root, 'evidence.db'), JUSCITE_SKIP_LOCAL_ENV: '1' })
  console.log('ARTIFACTS=' + root)
  const result = spawnSync(process.execPath, [self, '--worker', root, '--browser-cache', join(process.env.LOCALAPPDATA, 'ms-playwright'), ...process.argv.slice(2)], { env, stdio: 'inherit', windowsHide: true, timeout: 180000 })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} else {
  const root = process.argv[3], appIndex = process.argv.indexOf('--app-dir'), appDir = appIndex < 0 ? null : resolve(process.argv[appIndex + 1])
  const runtimeRoot = appDir ? join(appDir, 'resources/app.asar.unpacked/juscite/dist') : join(repo, 'runtime/dist')
  const packageRoot = appDir ? join(appDir, 'resources/app.asar.unpacked/juscite/plugins/dsh-engine') : join(repo, 'plugins/dsh-engine')
  console.log('RUNTIME=' + runtimeRoot + '\nPACKAGES=' + packageRoot)
  const imp = rel => import(pathToFileURL(join(runtimeRoot, rel)).href)
  const [{ EventBus }, { ApprovalGate }, { UserInputGate }, { DshPluginHost }, { sendDshPluginResponse, sendJson }, { calcRpc }, { Router }, { mountLawLibraryModule }, { makeChecks }] = await Promise.all(['server/events.js', 'server/approval-gate.js', 'server/user-input-gate.js', 'host/dsh/host.js', 'server/http-server.js', 'modules/legal-calc.js', 'server/router.js', 'modules/law-library.js'].map(imp).concat(import('./rig.mjs')))
  const { check, finish } = makeChecks(), title = '诉讼费用交纳办法', id = '1.2.156.3005.6-0400000000300020061219048100000'
  const archive = join(repo, 'packaging/laws-subset/law-data-subset.zip'), manifest = JSON.parse(readFileSync(join(repo, 'packaging/laws-subset/law-data-subset-manifest.json'), 'utf8'))
  const mirror = appDir ? join(appDir, 'resources/law-data-subset') : join(root, 'law-data-subset')
  if (!appDir) {
    const extracted = spawnSync('py', ['-3', '-c', "import sys,zipfile,pathlib\nwith zipfile.ZipFile(sys.argv[1]) as z:\n for name in ['legal_documents.csv','legal_contents.csv','legal_relations.csv','legal_sources.csv','SHA256SUMS']:\n  target=pathlib.Path(sys.argv[2])/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(z.read('law-data-subset/'+name))", archive, mirror], { encoding: 'utf8', windowsHide: true })
    assert.equal(extracted.status, 0, extracted.stderr)
  }
  check('resource', 'actual ZIP or candidate supplies all four CSVs and SHA256SUMS', ['legal_documents.csv', 'legal_contents.csv', 'legal_relations.csv', 'legal_sources.csv', 'SHA256SUMS'].every(name => existsSync(join(mirror, name))))
  if (!existsSync(join(mirror, 'legal_documents.csv'))) { process.exitCode = finish('PROBE-144-LAWS-MIRROR'); process.exit(process.exitCode) }
  check('resource-bytes', 'four CSV bytes match the existing distributed manifest without reanchoring', Object.entries(manifest.files).every(([name, value]) => createHash('sha256').update(readFileSync(join(mirror, name))).digest('hex') === value.sha256))
  const router = new Router(), law = mountLawLibraryModule(router, { dbPath: join(root, 'laws.db'), mirrorRoot: mirror })
  const reader = async path => { const url = new URL(path, 'http://127.0.0.1'), route = router.resolve('GET', url.pathname); assert.ok(route && route !== 'method_mismatch'); return route.handler({}, { params: route.params, query: url.searchParams }) }
  const doc = await reader('/v1/juscite.law.library/documents/' + encodeURIComponent(title))
  check('registered-law', 'exact title resolves to the real GB identifier and promulgation/effective dates', doc.WJBS === id && doc.GBRQ === '20061219' && doc.SXRQ === '20070401' && doc.SXX === '01')
  const search = await reader('/v1/juscite.law.library/search?q=' + encodeURIComponent(title))
  check('search', 'existing laws search locates the distributed document', search.items.some(row => row.WJBS === id))
  const effect = async asOf => reader('/v1/juscite.law.library/effectivity?wjbs=' + encodeURIComponent(id) + '&as_of=' + asOf)
  check('before-effective', 'the existing date window does not put the statute in force before 2007-04-01', (await effect('20070331')).in_force_window === 'no')
  check('as-of', 'the mirror resolves its explicit current date window', (await effect('20261204')).in_force_window === 'yes')
  check('no-implicit-date', 'missing applicable date remains unknown', (await effect('')).in_force_window === 'unknown')
  const store = {}, bus = new EventBus(store), host = new DshPluginHost({ dataDir: join(root, 'data'), store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async (url, options) => { if (!/^http:\/\/127\.0\.0\.1(?::\d+)?\//.test(String(url))) throw Error('probe blocks external network'); return nativeFetch(url, options) }
  let browser, page
  const themeDir = join(repo, '../juscite/shell-source/out/renderer/assets'), theme = readdirSync(themeDir).filter(name => name.endsWith('.css')).map(name => readFileSync(join(themeDir, name), 'utf8')).join('\n')
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1')
      if (url.pathname.startsWith('/v1/dsh/plugin-api')) { const route = host.connectionFetchResolve(url.pathname.slice('/v1/dsh/plugin-api'.length)); assert.ok(route); const chunks = []; for await (const chunk of request) chunks.push(chunk); const body = Buffer.concat(chunks); return sendDshPluginResponse(response, await route.fetch(new Request(url.href, { method: request.method, ...(body.length ? { body, headers: { 'content-type': 'application/json' } } : {}) }))) }
      if (url.pathname === '/v1/juscite.legal.calc/rpc') { let text = ''; for await (const chunk of request) text += chunk; const input = JSON.parse(text); return sendJson(response, 200, calcRpc(input.method, input.params)) }
      if (url.pathname.startsWith('/v1/juscite.law.library/')) return sendJson(response, 200, await reader(request.url))
      if (url.pathname === '/entry.js') { response.setHeader('content-type', 'text/javascript'); return response.end(readFileSync(join(root, 'entry.js'))) }
      if (url.pathname === '/client.js') { response.setHeader('content-type', 'text/javascript'); return response.end(readFileSync(host.clientBundles().find(row => row.plugin === '@juscite/dsh-calc').file)) }
      if (url.pathname === '/theme.css') { response.setHeader('content-type', 'text/css'); return response.end(theme) }
      if (/^\/assets\/[^/]+\.(woff2?|ttf|otf)$/.test(url.pathname)) return response.end(readFileSync(join(themeDir, url.pathname.split('/').at(-1))))
      response.setHeader('content-type', 'text/html; charset=utf-8'); response.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/entry.js"></script>')
    } catch (error) { sendJson(response, error.status || 400, { message: error.message }) }
  })
  try {
    for (const name of ['cases', 'calc']) assert.equal((await host.mountPackage(join(packageRoot, name)))[0].status, 'started')
    await new Promise(done => server.listen(0, '127.0.0.1', done)); process.env.JUSCITE_RUNTIME_URL = 'http://127.0.0.1:' + server.address().port
    const calculate = async (method, params) => { const response = await nativeFetch(process.env.JUSCITE_RUNTIME_URL + '/v1/dsh/plugin-api/api/juscite-calc/calculate', { method: 'POST', body: JSON.stringify({ method, params }) }); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value }
    const fee = await calculate('court_fee.court_fee', { amount_yuan: '100000.00' }), ref = fee.result.law_references[0]
    check('fee', 'synthetic 100000 yuan claim reaches the existing calculator (2300 yuan)', fee.result.total_yuan === '2300.00')
    check('applicability', 'calculation does not certify factual/legal applicability', ref.legal_applicability_verified === false)
    const article13 = await reader(ref.local_path), text13 = article13.articles.map(row => row.text).join('\n')
    check('article-13-complete', 'citation reads all 23 actual paragraph rows of article 13 without truncation', article13.WJBS === id && article13.articles.length === 23 && !article13.capped && (article13.missing || []).length === 0)
    check('last-tier', 'the tenth property fee tier and final provincial rule are present', text13.includes('超过2000万元的部分') && text13.includes('0.5%') && text13.includes('省、自治区、直辖市人民政府'))
    const preservation = await calculate('court_fee.preservation', { amount_yuan: '1000000.00' }), application = await reader(preservation.result.law_references[0].local_path), applicationText = application.articles.map(row => row.text).join('\n')
    check('article-14-complete', 'application-fee backlink includes article 14 and its real preservation ceiling', !application.capped && applicationText.includes('第十四条') && applicationText.includes('最多不超过5000元'))
    check('payment-order-source', 'the actual payment-order one-third clause is available', applicationText.includes('标准的1/3交纳'))
    const shell = join(repo, 'shell-source'), require = createRequire(join(shell, 'package.json')), { build } = require('esbuild'), { chromium } = createRequire(join(repo, '../.tools/package.json'))('playwright-core')
    const renderer = join(shell, 'src/renderer/src').replaceAll('\\', '/')
    await build({ stdin: { resolveDir: shell, loader: 'tsx', contents: `import React,{useState}from'react';import{createRoot}from'react-dom/client';import '${renderer}/i18n.ts';import{AppDrawer}from'${renderer}/components/AppDrawer.tsx';import{SlotOutlet}from'${renderer}/slots/SlotOutlet.tsx';import{registerSlot}from'${renderer}/slots/slot-registry.ts';window.dsGui={runtimeRequest:async(path,method,body)=>{const r=await fetch(path,{method,body});return{ok:r.ok,status:r.status,body:await r.text()}}};window.__ModuleLoader__={load:({factory})=>factory(id=>{if(id==='react')return React;throw Error(id)}).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'d7',decl,component)},effect:fn=>fn()})};function App(){const[open,setOpen]=useState(true),[page,setPage]=useState(null);return <><AppDrawer open={open} entries={[]} onClose={()=>setOpen(false)} onOpenPluginPage={setPage}/>{page&&<SlotOutlet slot="sidebar.pages" keyedValue={page}/>}</>}const script=document.createElement('script');script.src='/client.js';script.onload=()=>createRoot(document.getElementById('root')).render(<App/>);document.head.append(script);` }, outfile: join(root, 'entry.js'), bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', nodePaths: [join(shell, 'node_modules')], logLevel: 'warning' })
    const cache = process.argv[process.argv.indexOf('--browser-cache') + 1]
    const browsers = existsSync(cache) ? readdirSync(cache).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1))) : []
    const browserPath = browsers.map(name => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
    browser = await chromium.launch({ headless: true, ...(browserPath ? { executablePath: browserPath } : {}) }); page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.goto(process.env.JUSCITE_RUNTIME_URL); await page.locator('[data-app-drawer-row="plugin:juscite-calculators"]').first().click(); await page.getByLabel('诉讼标的额（元）', { exact: true }).fill('100000'); await page.getByRole('button', { name: '试算并保存', exact: true }).click(); await page.getByRole('status').filter({ hasText: '试算已保存' }).waitFor()
    await page.getByRole('button', { name: '本机法条 · ' + title, exact: true }).click(); await page.getByLabel('本机法条原文').waitFor()
    const shown = await page.getByLabel('本机法条原文').innerText()
    check('normal-page-law', 'normal AppDrawer calculator opens the actual final fee tier and provincial clause', shown.includes('超过2000万元的部分') && shown.includes('省、自治区、直辖市人民政府') && !shown.includes('合成镜像'))
    await page.getByLabel('本机法条原文').screenshot({ path: join(root, 'actual-fee-law.png') })
  } finally { await browser?.close(); server.closeAllConnections(); if (server.listening) await new Promise(done => server.close(done)); await host.disposeAllAsync(); law.host.disposeAll(); globalThis.fetch = nativeFetch }
  process.exitCode = finish('PROBE-144-LAWS-MIRROR')
}
