#!/usr/bin/env node
/** Real fee ledger/revenue/statistics browser integration, synthetic data only.
 * Source browser evidence; installed candidate validation remains separate.
 */
// @cat:视觉
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { EventBus } from '../runtime/dist/server/events.js'
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js'
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js'
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js'
import { sendDshPluginResponse, sendJson } from '../runtime/dist/server/http-server.js'
import { calcRpc } from '../runtime/dist/modules/legal-calc.js'
import { Router } from '../runtime/dist/server/router.js'
import { mountLawLibraryModule } from '../runtime/dist/modules/law-library.js'
import { LPR_SOURCE_URL, rateData } from '../plugins/dsh-engine/legal/calc/rates.js'
import { makeChecks } from './rig.mjs'
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..'), shell = join(repo, 'shell-source')
const installedShell = shell
const shellRequire = createRequire(join(installedShell, 'package.json'))
const loadPlaywright = () => {
  const nodeRoot = join(dirname(dirname(process.execPath)), 'lib', 'node_modules')
  for (const base of [join(repo, '..', '.tools', 'package.json'), join(nodeRoot, 'playwright', 'package.json'), join(installedShell, 'package.json')]) {
    if (!existsSync(base)) continue
    for (const pkg of ['playwright-core', 'playwright']) { try { return createRequire(base)(pkg) } catch {} }
  }
  return createRequire(import.meta.url)('playwright')
}
const { build } = shellRequire('esbuild'), { chromium } = loadPlaywright()
mkdirSync(join(repo, 'probes/out'), { recursive: true })
const root = mkdtempSync(join(repo, 'probes/out/p144-finance-ui-'))
console.log('ARTIFACTS=' + root)
const environment = { JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_CASES_DIR: join(root, 'case-engine'), DSH_HOME: join(root, 'dsh'), JUSCITE_CALC_DB: join(root, 'calc.db'), JUSCITE_DOCS_DB: join(root, 'docs.db'), JUSCITE_RUNTIME_TOKEN: 'synthetic-p144-token' }
Object.assign(environment, { JUSCITE_CASES_REGISTRY_DB: join(root, 'registry.db'), JUSCITE_CASES_REGISTRY_ROOT: join(root, 'case-files'), JUSCITE_CLIENTS_BOOK_DB: join(root, 'clients.db'), JUSCITE_EVIDENCE_DB: join(root, 'evidence.db'), JUSCITE_EVIDENCE_ROOT: join(root, 'evidence-files'), JUSCITE_SCHEDULE_LINKS_DB: join(root, 'schedule-links.db'), JUSCITE_SCHEDULE_BOARD_DB: join(root, 'schedule-board.db') })
const saved = new Map([...Object.keys(environment), 'JUSCITE_RUNTIME_URL'].map((key) => [key, process.env[key]])); Object.assign(process.env, environment)
const store = {}, bus = new EventBus(store), host = new DshPluginHost({ dataDir: environment.JUSCITE_DATA_DIR, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
const { check, finish } = makeChecks()
const mirror = join(root, 'synthetic-law-mirror'); mkdirSync(mirror)
writeFileSync(join(mirror, 'legal_documents.csv'), 'WJBS,BT\nsynthetic-fee,诉讼费用交纳办法\n')
writeFileSync(join(mirror, 'legal_contents.csv'), 'DE_01001,DE_02001,DE_02002\nsynthetic-fee,000003000013010000,第十三条 合成镜像管道验收记录，不是实际法律条文。\nsynthetic-fee,000003000014010000,第十四条 合成镜像管道验收记录，不是实际法律条文。\n')
const router = new Router(), lawModule = mountLawLibraryModule(router, { dbPath: join(root, 'laws.db'), mirrorRoot: mirror })
const nativeFetch = globalThis.fetch
globalThis.fetch = async (url, options) => String(url) === LPR_SOURCE_URL ? Response.json({ head: { rep_code: '200' }, records: rateData.records.filter((row) => row.era === 'LPR').slice(-12).map((row) => ({ showDateCN: row.published_on, '1Y': row.rates_percent['1y'], '5Y': row.rates_percent.over_5y })) }) : nativeFetch(url, options)
let browser, page
const themeDir = join(installedShell, 'out/renderer/assets')
const theme = readdirSync(themeDir).filter((name) => name.endsWith('.css')).map((name) => readFileSync(join(themeDir, name), 'utf8')).join('\n')
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1')
    if (url.pathname.startsWith('/v1/dsh/plugin-api')) {
      const route = host.connectionFetchResolve(url.pathname.slice('/v1/dsh/plugin-api'.length)); if (!route) return sendJson(response, 404, { message: 'synthetic fixture route missing' })
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      return await sendDshPluginResponse(response, await route.fetch(new Request(url.href, { method: request.method, ...(body.length ? { body, headers: { 'content-type': 'application/json' } } : {}) })))
    }
    if (url.pathname === '/v1/juscite.legal.calc/rpc') { let body = ''; for await (const part of request) body += part; const input = JSON.parse(body); return sendJson(response, 200, calcRpc(input.method, input.params)) }
    if (url.pathname.startsWith('/v1/juscite.law.library/')) { const route = router.resolve(request.method, url.pathname); assert.ok(route && route !== 'method_mismatch'); return sendJson(response, 200, await route.handler(request, { params: route.params, query: url.searchParams }, undefined, response)) }
    if (url.pathname === '/entry.js') { response.setHeader('content-type', 'text/javascript'); return response.end(readFileSync(join(root, 'entry.js'))) }
    if (url.pathname === '/client.js') { response.setHeader('content-type', 'text/javascript'); return response.end(readFileSync(host.clientBundles().find((entry) => entry.plugin === '@juscite/dsh-legal').file)) }
    if (url.pathname === '/theme.css') { response.setHeader('content-type', 'text/css'); return response.end(theme) }
    response.setHeader('content-type', 'text/html; charset=utf-8'); response.end('<!doctype html><html lang="zh"><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}button,input,select,textarea{font:inherit}</style><div id="root"></div><script src="/entry.js"></script></html>')
  } catch (error) { sendJson(response, error.status || 400, { message: error.message }) }
})
try {
  for (const name of ['workspace', 'cases', 'schedule-links', 'docs', 'legal']) assert.equal((await host.mountPackage(join(repo, 'plugins/dsh-engine', name)))[0].status, 'started')
  check('client-bundle', 'calc web client is discovered through actual legal package manifest', host.clientBundles().some((row) => row.plugin === '@juscite/dsh-legal' && row.platform === 'web'))
  const renderer = join(shell, 'src/renderer/src').replaceAll('\\', '/')
  await build({ stdin: { resolveDir: installedShell, loader: 'tsx', contents: `
    import React,{useState} from 'react';import * as jsxRuntime from 'react/jsx-runtime';import {createRoot} from 'react-dom/client';import '${renderer}/i18n.ts';
    import {AppDrawer} from '${renderer}/components/AppDrawer.tsx';import {SlotOutlet} from '${renderer}/slots/SlotOutlet.tsx';import {registerSlot,clearSessionScope} from '${renderer}/slots/slot-registry.ts';
    window.dsGui={runtimeRequest:async(path,method,body)=>{const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}});return{ok:r.ok,status:r.status,body:await r.text()}}};
    window.__ModuleLoader__={load:({factory})=>factory((id)=>{if(id==='react')return React;if(id==='react/jsx-runtime')return jsxRuntime;throw Error(id)}).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'calc-fixture',decl,component)},effect:(fn)=>fn()})};
    function Harness(){const[drawer,setDrawer]=useState(true),[page,setPage]=useState(null);return <div style={{height:'100%',display:'flex',flexDirection:'column'}}><nav><button onClick={()=>setDrawer(true)}>应用</button><button onClick={()=>{clearSessionScope();setDrawer(true);setPage(null)}}>切换会话</button></nav><AppDrawer open={drawer} entries={[]} onClose={()=>setDrawer(false)} onOpenPluginPage={setPage}/><main style={{flex:1,minHeight:0}}>{page&&<SlotOutlet slot="sidebar.pages" keyedValue={page}/>}</main></div>}
    const script=document.createElement('script');script.src='/client.js';script.onload=()=>createRoot(document.getElementById('root')).render(<Harness/>);document.head.append(script);
  ` }, bundle: true, outfile: join(root, 'entry.js'), platform: 'browser', format: 'iife', jsx: 'automatic', nodePaths: [join(installedShell, 'node_modules')], logLevel: 'warning' })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); process.env.JUSCITE_RUNTIME_URL = `http://127.0.0.1:${server.address().port}`
  const createCase = async (title) => { const response = await nativeFetch(`${process.env.JUSCITE_RUNTIME_URL}/v1/dsh/plugin-api/api/juscite-cases/workbench/save`, { method: 'POST', body: JSON.stringify({ title, party: title + '委托方', our_role: '代理人', case_type: 'civil_first', case_status: 'active', opened_on: String(new Date().getFullYear()-1)+'-01-01', owner: '合成承办律师', opponent: title+'合成对方', conflictReviewed: true, conflictReason: '合成界面测试确认，无真实案卷', amount_cents: 0 }) }); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value.case.id }
  const caseA = await createCase('合成营收案件甲'), caseB = await createCase('合成营收案件乙')
  const cache = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'ms-playwright') : ''
  const installedBrowser = existsSync(chromium.executablePath()) ? undefined : (cache && existsSync(cache) ? readdirSync(cache).filter((name) => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1))).map((name) => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync) : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync))
  browser = await chromium.launch({ headless: true, ...(installedBrowser ? { executablePath: installedBrowser } : {}) }); console.log('BROWSER=' + browser.version())
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  const errors = []; page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(process.env.JUSCITE_RUNTIME_URL); await page.waitForLoadState('networkidle')
  const amount = async (label) => page.getByText(label, { exact: true }).locator('..').locator('strong').innerText()
  const open = async (key) => { await page.getByRole('button', { name: '应用', exact: true }).click(); await page.locator(`[data-app-drawer-row="plugin:${key}"]`).first().click() }
  const today = new Date().toLocaleDateString('sv-SE'), currentYear = today.slice(0,4), priorYear = String(Number(currentYear)-1)
  await page.locator('[data-app-drawer-row="plugin:juscite-revenue"]').first().click(); await page.locator('[data-revenue-workbench]').waitFor(); await page.getByLabel('营收案件范围', { exact: true }).selectOption(caseA)
  await page.getByText('还没有费用记录。', { exact: false }).waitFor()
  check('empty', 'real revenue page gives a useful empty state', true)
  await page.getByRole('button', { name: '登记费用', exact: true }).click(); await page.getByLabel('费用名目', { exact: true }).fill('合成咨询费500'); await page.getByLabel('费用金额（元）', { exact: true }).fill('500'); await page.getByLabel('费用发生日', { exact: true }).fill(priorYear+'-11-20'); await page.getByLabel('收付状态', { exact: true }).selectOption('received'); await page.getByRole('button', { name: '保存费用', exact: true }).click(); await page.getByRole('status').filter({ hasText: '费用已保存' }).waitFor()
  check('500-receipt', '500yuan receipt matches month/year cards', await amount('本月已收（元）') === '500.00' && await amount('本年已收（元）') === '500.00')
  check('trend-point', 'same ledger produces actual monthly income chart', await page.getByRole('img', { name: '月度实收趋势', exact: true }).count() === 1)
  await page.getByRole('tab', { name: '费用台账', exact: true }).click(); await page.getByRole('button', { name: '改为待收', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已改为待收付' }).waitFor()
  check('revert-cards', 'received to pending reverses both cards and waiting balance', await amount('本月已收（元）') === '0.00' && await amount('待收（元）') === '500.00')
  await page.getByRole('tab', { name: '实收趋势', exact: true }).click()
  check('revert-trend', 'no phantom income point remains after reversal', await page.getByRole('img', { name: '月度实收趋势', exact: true }).count() === 0)
  await page.getByLabel('营收案件范围', { exact: true }).selectOption(caseB); await page.getByRole('tab', { name: '费用台账', exact: true }).click(); await page.getByText('当前范围没有费用记录', { exact: false }).waitFor()
  check('case-boundary', 'case B cannot display A fee or waiting balance', await amount('待收（元）') === '0.00')
  await page.getByLabel('营收案件范围', { exact: true }).selectOption(caseA); await page.getByRole('button', { name: '登记到账', exact: true }).click(); await page.getByRole('dialog', { name: '确认实际收付' }).waitFor(); await page.getByLabel('实际收付日期', { exact: true }).fill(today); await page.getByRole('button', { name: '确认收付', exact: true }).click(); await page.getByRole('status').filter({ hasText: '实际收付已登记' }).waitFor()
  check('pending-received', 'date-confirmed receipt returns to actual-income cards', await amount('本月已收（元）') === '500.00')
  await page.getByRole('button', { name: '登记费用', exact: true }).click(); await page.getByLabel('费用名目', { exact: true }).fill('合成垫付款200'); await page.getByLabel('费用金额（元）', { exact: true }).fill('200'); await page.getByLabel('费用类别', { exact: true }).selectOption('advance'); await page.getByLabel('费用发生日', { exact: true }).fill(priorYear+'-12-01'); await page.getByLabel('约定垫付回收日（可留空）', { exact: true }).fill(currentYear+'-12-20'); await page.getByRole('button', { name: '保存费用', exact: true }).click(); await page.getByRole('status').filter({ hasText: '费用已保存' }).waitFor()
  check('advance-separate', 'advance is waiting plus paid, not income', await amount('待收（元）') === '200.00' && await amount('已付（元）') === '200.00' && await amount('本月已收（元）') === '500.00')
  const advanceSources = await (await nativeFetch(process.env.JUSCITE_RUNTIME_URL+'/v1/dsh/plugin-api/api/juscite-calc/notification-sources')).json()
  check('advance-notification-source', 'normal saved due date is consumed from the single fee ledger source', advanceSources.advance.length === 1 && advanceSources.advance[0].caseId === caseA && advanceSources.advance[0].due === currentYear+'-12-20' && advanceSources.advance[0].paid && !advanceSources.advance[0].recovered)
  await page.getByRole('button', { name: '登记费用', exact: true }).click(); await page.getByLabel('费用名目', { exact: true }).fill('合成支出100'); await page.getByLabel('费用金额（元）', { exact: true }).fill('100'); await page.getByLabel('费用类别', { exact: true }).selectOption('expense'); await page.getByLabel('收付状态', { exact: true }).selectOption('paid'); await page.getByRole('button', { name: '保存费用', exact: true }).click(); await page.getByRole('status').filter({ hasText: '费用已保存' }).waitFor()
  check('paid-card', 'actual expenses and advances reconcile to 300yuan paid', await amount('已付（元）') === '300.00')
  await page.reload(); await page.locator('[data-app-drawer-row="plugin:juscite-revenue"]').first().click(); await page.getByLabel('营收案件范围', { exact: true }).selectOption(caseA); await page.getByRole('tab', { name: '费用台账', exact: true }).click(); await page.getByRole('table', { name: '费用台账', exact: true }).waitFor()
  check('reload', 'all three ledger rows survive full page reload', await page.getByRole('table', { name: '费用台账' }).getByRole('row').count() === 4)
  await page.getByRole('table', { name: '费用台账' }).getByRole('row').filter({ hasText: '合成垫付款200' }).getByRole('button', { name: '编辑', exact: true }).click()
  check('advance-due-reopen', 'actual promised recovery date survives reopen for editing', await page.getByLabel('约定垫付回收日（可留空）', { exact: true }).inputValue() === currentYear+'-12-20')
  await page.getByRole('button', { name: '取消登记', exact: true }).click()
  await page.screenshot({ path: join(root,'revenue-light.png'), fullPage: true })
  await open('juscite-statistics'); await page.locator('[data-statistics-workbench]').waitFor(); await page.getByLabel('统计案件范围', { exact: true }).selectOption(caseA); await page.getByRole('tab', { name: '历年趋势', exact: true }).click(); await page.getByRole('table', { name: '年度业务明细' }).waitFor()
  check('five-tabs', 'all five requested statistical tabs are navigable', await page.getByRole('tablist', { name: '统计维度' }).getByRole('tab').count() === 5)
  await page.getByLabel('统计年份', { exact: true }).selectOption(currentYear); await page.getByRole('table', { name: '年度业务明细' }).waitFor()
  check('arrival-year', 'income belongs to current arrival year rather than previous occurrence year', await amount('实收律师费等（元）') === '500.00' && await amount('垫付款待收（元）') === '0.00')
  await page.getByLabel('统计年份', { exact: true }).selectOption(priorYear); await page.getByRole('table', { name: '年度业务明细' }).waitFor()
  check('occurrence-year', 'outstanding advance belongs to its previous occurrence year', await amount('实收律师费等（元）') === '0.00' && await amount('垫付款待收（元）') === '200.00')
  check('year-filters-table-and-charts', 'selected year drives both annual rows and chart series', await page.getByRole('table', { name: '年度业务明细' }).getByRole('row').count() === 2 && (await page.getByRole('table', { name: '年度业务明细' }).innerText()).includes(priorYear))
  check('boundary', 'snapshot/missing-date boundary remains visible', await page.getByText(/并非历史年末快照/).count() === 1)
  await page.getByRole('tab', { name: '案件结构', exact: true }).click(); await page.getByRole('heading', { name: '程序分布', exact: true }).waitFor()
  check('case-structure', 'case structure uses real registered case fields', await page.getByText('民事一审', { exact: true }).count() === 1)
  await page.getByRole('tab', { name: '工作负荷', exact: true }).click(); await page.getByText('合成承办律师', { exact: true }).waitFor()
  check('workload', 'active cases are grouped by recorded owner', true)
  await page.getByRole('tab', { name: '案源转化', exact: true }).click()
  check('conversion-zero-denominator', 'actual source is available but zero denominator never invents a rate', await page.getByText('当前范围尚无线索记录，不计算转化率', { exact: false }).count() === 1 && await page.getByText('—', { exact: true }).count() >= 1)
  await page.getByRole('tab', { name: '历年趋势', exact: true }).click(); await page.screenshot({ path: join(root,'statistics-light.png'), fullPage: true })
  await page.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.dataset.theme='dark'; document.documentElement.style.colorScheme='dark' }); await page.screenshot({ path: join(root,'statistics-dark.png'), fullPage: true }); await page.setViewportSize({width:860,height:720}); await page.screenshot({ path: join(root,'statistics-narrow.png'), fullPage: true })
  await open('juscite-revenue'); await page.getByLabel('营收案件范围', { exact: true }).selectOption(caseA); await page.getByRole('tab', { name: '费用台账', exact: true }).click(); const expense=page.getByRole('row').filter({hasText:'合成支出100'}); await expense.getByRole('button',{name:'删除',exact:true}).click(); await page.getByRole('dialog',{name:'确认删除费用'}).getByRole('button',{name:'取消',exact:true}).click()
  check('delete-cancel', 'cancelling deletion leaves fee and aggregate unchanged', await amount('已付（元）') === '300.00')
  await expense.getByRole('button',{name:'删除',exact:true}).click(); await page.getByLabel('营收案件范围',{exact:true}).selectOption(caseB); await page.getByText('当前范围没有费用记录',{exact:false}).waitFor();
  check('case-switch-cancels-pending-delete', 'switching cases removes the previous case deletion dialog', await page.getByRole('dialog',{name:'确认删除费用'}).count() === 0);
  await page.getByLabel('营收案件范围',{exact:true}).selectOption(caseA); await expense.waitFor();
  await expense.getByRole('button',{name:'删除',exact:true}).click(); await page.getByRole('button',{name:'确认删除费用',exact:true}).click(); await page.getByRole('status').filter({hasText:'费用已删除'}).waitFor()
  check('delete-reconciles', 'deleting expense removes it from paid aggregate', await amount('已付（元）') === '200.00')
  await page.getByRole('button',{name:'登记费用',exact:true}).click(); await page.getByLabel('费用名目',{exact:true}).fill('不能保存的输入'); await page.getByLabel('费用金额（元）',{exact:true}).fill('1.234'); await page.getByRole('button',{name:'保存费用',exact:true}).click(); await page.getByRole('alert').waitFor()
  check('validation', 'too-precise amount is rejected visibly', (await page.getByRole('alert').innerText()).includes('最多两位小数'))
  await page.getByRole('button',{name:'取消登记',exact:true}).click()
  check('cancel-new', 'cancelling unsaved fee leaves two existing records', await page.getByRole('table',{name:'费用台账'}).getByRole('row').count() === 3)
  check('renderer', 'actual React page has no unhandled renderer error', errors.length === 0, errors.join(';'))
} catch (error) { if (page) { await page.screenshot({ path: join(root, 'failure.png'), fullPage: true }); writeFileSync(join(root, 'failure.html'), await page.content()) } throw error }
finally { await browser?.close(); server.closeAllConnections(); if (server.listening) await new Promise((resolve) => server.close(resolve)); await host.disposeAll(); lawModule.host.disposeAll(); globalThis.fetch = nativeFetch; for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value } }
process.exit(finish('PROBE-144-FINANCE-UI'))
