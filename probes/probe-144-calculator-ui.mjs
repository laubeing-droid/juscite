#!/usr/bin/env node
/** Real AppDrawer/SlotOutlet/DSH/Q03/laws integration, synthetic data only.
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
import { CALCULATOR_GROUPS, sources } from '../plugins/dsh-engine/legal/calc/calculators.js'
import { checkCalculatorNavigation } from './calculator-contract.mjs'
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
const root = mkdtempSync(join(repo, 'probes/out/p144-calc-ui-'))
console.log('ARTIFACTS=' + root)
const environment = { JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_CASES_DIR: join(root, 'case-engine'), DSH_HOME: join(root, 'dsh'), JUSCITE_CALC_DB: join(root, 'calc.db'), JUSCITE_RUNTIME_TOKEN: 'synthetic-p144-token' }
Object.assign(environment, { JUSCITE_CASES_REGISTRY_DB: join(root, 'registry.db'), JUSCITE_CASES_REGISTRY_ROOT: join(root, 'case-files'), JUSCITE_CLIENTS_BOOK_DB: join(root, 'clients.db'), JUSCITE_EVIDENCE_DB: join(root, 'evidence.db'), JUSCITE_EVIDENCE_ROOT: join(root, 'evidence-files'), JUSCITE_SCHEDULE_LINKS_DB: join(root, 'schedule-links.db'), JUSCITE_SCHEDULE_BOARD_DB: join(root, 'schedule-board.db') })
const saved = new Map([...Object.keys(environment), 'JUSCITE_RUNTIME_URL'].map((key) => [key, process.env[key]])); Object.assign(process.env, environment)
const store = {}, bus = new EventBus(store), host = new DshPluginHost({ dataDir: environment.JUSCITE_DATA_DIR, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
const { check, finish } = makeChecks()
const mirror = join(root, 'synthetic-law-mirror'); mkdirSync(mirror)
const feeDocCode = sources.local_articles['诉讼费用交纳办法'].document_code
const feeCodes = [...new Set([...sources.court_fee.local_article_codes['13'], ...sources.court_fee.local_article_codes['14']])]
writeFileSync(join(mirror, 'legal_documents.csv'), `WJBS,BT\n${feeDocCode},诉讼费用交纳办法\n`)
writeFileSync(join(mirror, 'legal_contents.csv'), 'DE_01001,DE_02001,DE_02002\n' + feeCodes.map((code, i) => `${feeDocCode},${code},第${i === 0 ? '十三' : '十四'}条 合成镜像管道验收记录（${code}），不是实际法律条文。`).join('\n') + '\n')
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
  for (const name of ['cases', 'schedule-links', 'legal']) assert.equal((await host.mountPackage(join(repo, 'plugins/dsh-engine', name)))[0].status, 'started')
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
  const createCase = async (title) => { const response = await nativeFetch(`${process.env.JUSCITE_RUNTIME_URL}/v1/dsh/plugin-api/api/juscite-cases/workbench/save`, { method: 'POST', body: JSON.stringify({ title, party: title + '委托方', our_role: '代理人', case_type: 'civil_first', case_status: 'draft', amount_cents: 0 }) }); const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value.case.id }
  const caseA = await createCase('合成计算案件甲'), caseB = await createCase('合成计算案件乙')
  const cache = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'ms-playwright') : ''
  const installedBrowser = existsSync(chromium.executablePath()) ? undefined : (cache && existsSync(cache) ? readdirSync(cache).filter((name) => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1))).map((name) => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync) : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync))
  browser = await chromium.launch({ headless: true, ...(installedBrowser ? { executablePath: installedBrowser } : {}) }); console.log('BROWSER=' + browser.version())
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  const errors = []; page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(process.env.JUSCITE_RUNTIME_URL); await page.waitForLoadState('networkidle')
  const entry = page.locator('[data-app-drawer-row="plugin:juscite-calculators"]').first()
  check('category', 'normal drawer classifies calculator under the approved deadlines and fees label', (await entry.innerText()).includes('期限与费用'))
  await entry.click(); await page.locator('[data-calc-workbench]').waitFor(); await page.getByLabel('诉讼标的额（元）', { exact: true }).waitFor()
  const expectedGroups = CALCULATOR_GROUPS.length + 2
  const actualGroups = await page.getByRole('navigation', { name: '计算器分类' }).getByRole('button').count()
  check('groups', `all ${expectedGroups} calculator navigation groups (14 domains + 2 extensions) are real navigation buttons`, actualGroups === expectedGroups, `actual=${actualGroups} expected=${expectedGroups}`)
  const catalog = await nativeFetch(process.env.JUSCITE_RUNTIME_URL + '/v1/dsh/plugin-api/api/juscite-calc/catalog')
  await checkCalculatorNavigation(page, await catalog.json())
  check('lpr-bar', 'same calc source provides both LPR terms and publication date', (await page.getByLabel('LPR最新报价').innerText()).includes('2026-11-20') && (await page.getByLabel('LPR最新报价').innerText()).includes('3.50%'))
  await page.getByLabel('关联案件', { exact: true }).selectOption(caseA)
  await page.getByLabel('诉讼标的额（元）', { exact: true }).fill('100000.00'); await page.getByRole('button', { name: '试算并保存', exact: true }).click(); await page.getByRole('status').filter({ hasText: '试算已保存' }).waitFor()
  check('court-fee', 'normal form reaches actual existing Q03 calculator', await page.getByText('2300.00', { exact: true }).count() === 1)
  await page.getByRole('button', { name: '本机法条 · 诉讼费用交纳办法', exact: true }).click(); await page.getByLabel('本机法条原文').waitFor()
  check('law-domain', 'citation button reads actual laws domain with explicit synthetic mirror', (await page.getByLabel('本机法条原文').innerText()).includes('合成镜像管道验收记录'))
  const downloadEvent = page.waitForEvent('download'); await page.getByRole('button', { name: '导出 XLSX 底稿', exact: true }).click(); const download = await downloadEvent; const workbook = join(root, 'download.xlsx'); await download.saveAs(workbook)
  const pyCmd = process.platform === 'win32' ? ['py', ['-3']] : ['python3', []]
  const zip = spawnSync(pyCmd[0], [...pyCmd[1], '-c', "import sys,zipfile,xml.etree.ElementTree as E\nwith zipfile.ZipFile(sys.argv[1]) as z:\n assert z.testzip() is None\n for n in z.namelist(): E.fromstring(z.read(n))\n assert '2300.00' in z.read('xl/worksheets/sheet1.xml').decode()", workbook], { encoding: 'utf8', windowsHide: true })
  check('xlsx-download', 'normal browser download preserves valid readable XLSX across text-only IPC', zip.status === 0, zip.stderr)
  await page.getByRole('button', { name: '本机历史', exact: true }).click(); await page.getByRole('button', { name: '查看底稿', exact: true }).waitFor()
  check('history', 'one local worksheet saved under case A', await page.getByRole('button', { name: '查看底稿', exact: true }).count() === 1)
  await page.getByLabel('关联案件', { exact: true }).selectOption(caseB); await page.getByText('还没有保存的计算底稿。', { exact: false }).waitFor()
  check('case-isolation', 'case B history cannot show A worksheet', await page.getByRole('button', { name: '查看底稿', exact: true }).count() === 0)
  await page.getByLabel('关联案件', { exact: true }).selectOption(caseA); await page.getByRole('button', { name: '查看底稿', exact: true }).click(); await page.getByText('2300.00', { exact: true }).waitFor()
  check('reopen', 'worksheet reopens saved inputs/result', await page.getByLabel('诉讼标的额（元）', { exact: true }).inputValue() === '100000.00')
  await page.screenshot({ path: join(root, 'calculator-light.png'), fullPage: true })
  await page.getByLabel('诉讼标的额（元）', { exact: true }).fill('200000')
  check('edited-worksheet', 'editing a reopened worksheet removes its stale result and export actions',
    await page.getByLabel('试算结果', { exact: true }).count() === 0 &&
    await page.getByRole('button', { name: /导出 (XLSX|DOCX) 底稿/ }).count() === 0)
  await page.getByRole('button', { name: '民间借贷', exact: true }).click(); await page.getByLabel('计算项目', { exact: true }).selectOption('loan.lpr_four_times')
  for (const [key, value] of [['本金（元）','100000.00'],['合同成立日','2025-05-20'],['试算日数','365']]) await page.getByLabel('第1笔' + key, { exact: true }).fill(value)
  await page.getByRole('button', { name: '增加一笔', exact: true }).click()
  for (const [key, value] of [['本金（元）','200000.00'],['合同成立日','2026-06-22'],['试算日数','365']]) await page.getByLabel('第2笔' + key, { exact: true }).fill(value)
  await page.getByRole('button', { name: '逐笔试算并保存', exact: true }).click(); await page.getByRole('status').filter({ hasText: '已逐笔处理2笔' }).waitFor()
  check('loan-per-contract', 'two contracts show independent principal/rate/interest rows', await page.getByText('112000.00', { exact: true }).count() === 1 && await page.getByText('224000.00', { exact: true }).count() === 1 && await page.getByText(/四倍年率12/).count() === 2)
  await page.reload(); await page.locator('[data-app-drawer-row="plugin:juscite-calculators"]').first().click(); await page.getByLabel('关联案件', { exact: true }).selectOption(caseA); await page.getByRole('button', { name: '本机历史', exact: true }).click(); await page.getByRole('button', { name: '查看底稿', exact: true }).first().waitFor();
  check('reload-history', 'full browser reload preserves all three saved worksheets', await page.getByRole('button', { name: '查看底稿', exact: true }).count() === 3);
  await page.getByRole('button', { name: '本机历史', exact: true }).click(); await page.getByRole('button', { name: '清空本机历史', exact: true }).click(); await page.getByRole('button', { name: '取消', exact: true }).click()
  check('clear-cancel', 'cancelling clear retains all three local worksheets', await page.getByRole('button', { name: '查看底稿', exact: true }).count() === 3)
  await page.evaluate(() => { window.__genericRequests = []; window.jusciteRuntimeRequest = (...args) => { window.__genericRequests.push(args); return window.dsGui.runtimeRequest(...args) } })
  await page.getByRole('button', { name: '清空本机历史', exact: true }).click(); await page.getByRole('button', { name: '确认清空', exact: true }).click(); await page.getByRole('status').filter({ hasText: '计算历史已清空' }).waitFor()
  check('clear', 'confirmed case clear leaves empty history', await page.getByRole('button', { name: '查看底稿', exact: true }).count() === 0)
  check('shell-stepup-wrapper', 'sensitive clear delegates exact request to the shell admission wrapper', await page.evaluate(() => window.__genericRequests.some(([path, method, body]) => path.endsWith('/history-clear') && method === 'POST' && JSON.parse(body).confirm === true)))
  await page.getByRole('button', { name: '计算', exact: true }).click(); await page.getByRole('button', { name: '期间推算', exact: true }).click()
  await page.getByLabel('起算日', { exact: true }).fill('2026-03-02'); await page.getByLabel('期间数量', { exact: true }).fill('15'); await page.getByLabel('已核期间规则依据', { exact: true }).fill('合成规则，仅作界面测试'); await page.getByRole('button', { name: '试算并保存', exact: true }).click(); await page.getByText('2026-03-17', { exact: true }).waitFor()
  check('period-human-form', 'period unit/start/quantity and law use normal form controls', await page.getByText('2026-03-17', { exact: true }).count() === 1)
  await page.getByRole('button', { name: '诉讼费用', exact: true }).click(); await page.getByLabel('计算项目', { exact: true }).selectOption('court_fee.share'); await page.getByLabel('诉讼标的额（元）', { exact: true }).fill('100000'); await page.getByLabel('保全财产数额（元，可留空）', { exact: true }).fill('100000')
  await page.getByLabel('各方承担标的金额第1项分摊方名称', { exact: true }).fill('合成甲'); await page.getByLabel('各方承担标的金额第1项承担标的金额（元）', { exact: true }).fill('60000'); await page.getByRole('button', { name: '增加一项', exact: true }).click(); await page.getByLabel('各方承担标的金额第2项分摊方名称', { exact: true }).fill('合成乙'); await page.getByLabel('各方承担标的金额第2项承担标的金额（元）', { exact: true }).fill('40000'); await page.getByRole('button', { name: '试算并保存', exact: true }).click(); await page.getByText('3320.00', { exact: true }).waitFor()
  check('fee-share-human-form', 'two named parties share court plus preservation fees using row controls', await page.getByText(/分摊费用（元）：1992.00/).count() === 1)
  await page.getByRole('button', { name: '工伤与劳动报酬', exact: true }).click(); await page.getByLabel('计算项目', { exact: true }).selectOption('labor.severance')
  await page.getByLabel('已选法律口径 n/n+1/2n', { exact: true }).fill('n+1'); await page.getByRole('button', { name: '试算并保存', exact: true }).click(); await page.getByRole('alert').waitFor()
  check('notice-not-guessed', 'N+1 refuses to reuse N base without an independent notice wage', (await page.getByRole('alert').innerText()).includes('notice_wage_yuan'))
  for (const [key, value] of [['解除前月平均工资（元）','1000'],['入职日','2019-04-10'],['解除/终止日','2024-04-10'],['补偿最低工资兜底（元，可留空）','2500'],['最低工资地区、年度及公告依据','合成最低工资依据'],['N+1代通知金独立基数（元）','3000'],['上一个月工资及已核代通知金口径依据','合成上月工资单及第四十条适用核验']]) await page.getByLabel(key, { exact: true }).fill(value)
  await page.getByRole('button', { name: '试算并保存', exact: true }).click(); await page.getByText('15500.00', { exact: true }).waitFor()
  check('labor-independent-bases', 'normal form keeps minimum-wage N and previous-month +1 separate', await page.getByText('15500.00', { exact: true }).count() === 1 && await page.getByText('3000.00', { exact: true }).count() === 1)
  await page.getByRole('button', { name: '本机历史', exact: true }).click(); await page.getByRole('button', { name: '查看底稿', exact: true }).first().click()
  check('labor-reopen-bases', 'reopened worksheet preserves independent wage and both evidence notes', await page.getByLabel('N+1代通知金独立基数（元）', { exact: true }).inputValue() === '3000' && (await page.getByLabel('最低工资地区、年度及公告依据', { exact: true }).inputValue()) === '合成最低工资依据')
  await page.screenshot({ path: join(root, 'labor-independent-bases.png'), fullPage: true })
  await page.getByRole('button', { name: '计算', exact: true }).click(); await page.getByRole('button', { name: '诉讼费用', exact: true }).click(); await page.getByLabel('诉讼标的额（元）', { exact: true }).fill('invalid'); await page.getByRole('button', { name: '试算并保存', exact: true }).click(); await page.getByRole('alert').waitFor()
  check('error', 'invalid financial input gives actionable error', (await page.getByRole('alert').innerText()).length > 8)
  await page.getByRole('button', { name: '取消编辑', exact: true }).click(); check('form-cancel', 'cancelled form is cleared without saving', await page.getByLabel('诉讼标的额（元）', { exact: true }).inputValue() === '')
  await page.getByRole('button', { name: '切换会话', exact: true }).click(); await page.locator('[data-app-drawer-row="plugin:juscite-calculators"]').first().click(); await page.getByLabel('计算项目', { exact: true }).waitFor()
  check('persistent-entry', 'application page survives session reset', await page.locator('[data-calc-workbench]').count() === 1)
  await page.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark' }); await page.screenshot({ path: join(root, 'calculator-dark.png'), fullPage: true }); check('dark-action-contrast', 'primary action uses actual theme foreground token', await page.getByRole('button', { name: '试算并保存', exact: true }).evaluate((node) => getComputedStyle(node).color !== getComputedStyle(node).backgroundColor))
  await page.setViewportSize({ width: 860, height: 720 }); await page.screenshot({ path: join(root, 'calculator-narrow.png'), fullPage: true })
  check('renderer', 'actual React page has no unhandled renderer error', errors.length === 0, errors.join(';'))
} catch (error) { if (page) { await page.screenshot({ path: join(root, 'failure.png'), fullPage: true }); writeFileSync(join(root, 'failure.html'), await page.content()) } throw error }
finally { await browser?.close(); server.closeAllConnections(); if (server.listening) await new Promise((resolve) => server.close(resolve)); await host.disposeAll(); lawModule.host.disposeAll(); globalThis.fetch = nativeFetch; for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value } }
process.exit(finish('PROBE-144-CALCULATOR-UI'))
