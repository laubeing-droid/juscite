#!/usr/bin/env node
/** Normal AppDrawer/SlotOutlet + actual P routes and bundled Office exporter. Synthetic materials only. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { EventBus } from '../runtime/dist/server/events.js'
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js'
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js'
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js'
import { sendDshPluginResponse, sendJson } from '../runtime/dist/server/http-server.js'
import { makeChecks, REPO_ROOT as repo } from './rig.mjs'
import {sceneFromSvg} from '../plugins/dsh-engine/cases/viz/scene.js'
const shell = join(repo, 'shell-source'), require = createRequire(join(shell, 'package.json')), { build } = require('esbuild')
const { chromium } = createRequire(join(repo, '../.tools/package.json'))('playwright-core')
const root = mkdtempSync(join(process.env.TEMP, 'juscite-128-ui-')), artifacts = mkdtempSync(join(repo, 'probes/out/p128-ui-'))
console.log('ARTIFACTS=' + artifacts)
Object.assign(process.env, { JUSCITE_VIZ_DIR: join(root, 'artifacts'), JUSCITE_DATA_DIR: root, DSH_HOME: root,
  JUSCITE_OFFICE_PYTHON: join(repo, 'packaging/assets-src/office-runtime/python/python.exe') })
const store = {}, bus = new EventBus(store), host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' })
const { check, finish } = makeChecks(), errors = [], external = [], requests = []
const assetsDir = process.env.JUSCITE_PROBE_RENDERER_ASSETS || join(shell, 'out/renderer/assets'), css = readdirSync(assetsDir).filter(file => file.endsWith('.css')).map(file => readFileSync(join(assetsDir, file), 'utf8')).join('\n')
let browser, page, origin
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, origin || 'http://127.0.0.1')
    if (url.pathname.startsWith('/v1/dsh/plugin-api/')) {
      const route = host.connectionFetchResolve(url.pathname.slice('/v1/dsh/plugin-api'.length)); assert.ok(route)
      const chunks = []; for await (const chunk of request) chunks.push(chunk); const body = Buffer.concat(chunks)
      if (body.length) requests.push(JSON.parse(body))
      return sendDshPluginResponse(response, await route.fetch(new Request(url, { method: request.method, ...(body.length ? { body, headers: { 'content-type': 'application/json' } } : {}) })))
    }
    if (url.pathname === '/entry.js') { response.setHeader('content-type', 'text/javascript'); return response.end(readFileSync(join(artifacts, 'entry.js'))) }
    if (url.pathname === '/client.js') { response.setHeader('content-type', 'text/javascript'); return response.end(readFileSync(join(repo, 'plugins/dsh-engine/cases/client/cases-client.js'))) }
    if (url.pathname === '/theme.css') { response.setHeader('content-type', 'text/css'); return response.end(css) }
    if (url.pathname.endsWith('.ttf')) { response.setHeader('content-type', 'font/ttf'); return response.end(readFileSync(join(assetsDir, basename(url.pathname)))) }
    response.setHeader('content-type', 'text/html;charset=utf-8'); response.end('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}body{font-family:MiSans,"Microsoft YaHei",sans-serif}*{box-sizing:border-box}</style><div id="root"></div><script src="/entry.js"></script></html>')
  } catch (error) { sendJson(response, 500, { message: error.message }) }
})
try {
  const report = await host.mountPackage(join(repo, 'plugins/dsh-engine/cases'))
  check('real-host-and-client', 'actual P host and customer bundle are staged', report[0].status === 'started' && host.clientBundles().some(row => row.plugin === '@juscite/dsh-cases'))
  const renderer = join(shell, 'src/renderer/src').replaceAll('\\', '/')
  await build({ stdin: { resolveDir: shell, loader: 'tsx', contents: `
    import React,{useState}from'react';import * as ReactJsx from 'react/jsx-runtime';import * as ReactDOM from 'react-dom';import{createRoot}from'react-dom/client';import'${renderer}/i18n.ts';import{AppDrawer}from'${renderer}/components/AppDrawer.tsx';import{SlotOutlet}from'${renderer}/slots/SlotOutlet.tsx';import{registerSlot}from'${renderer}/slots/slot-registry.ts';
    window.dsGui={runtimeRequest:async(path,method,body)=>{const response=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}});return{ok:response.ok,status:response.status,body:await response.text()}}};
    const hostRequire=id=>{if(id==='react')return React;if(id==='react/jsx-runtime')return ReactJsx;if(id==='react-dom')return ReactDOM;throw Error(id)};
    const regIds=[];
    window.__ModuleLoader__={require:hostRequire,registered:()=>[...regIds],load:({id,factory})=>{regIds.push(id);if(id==='@juscite/dsh-cases/client')factory(hostRequire).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'cases-fixture',decl,component)},effect:fn=>fn()})}};
    function Harness(){const[drawer,setDrawer]=useState(true),[page,setPage]=useState(null);return <div style={{height:'100%',display:'flex',flexDirection:'column'}}><nav><button onClick={()=>setDrawer(true)}>应用</button></nav><AppDrawer open={drawer} entries={[]} onClose={()=>setDrawer(false)} onOpenPluginPage={setPage}/><section style={{flex:1,minHeight:0,overflow:'auto'}}>{page&&<SlotOutlet slot="sidebar.pages" keyedValue={page}/>}</section></div>}
    const script=document.createElement('script');script.src='/client.js';script.onload=()=>createRoot(document.getElementById('root')).render(<Harness/>);document.head.append(script);
  ` }, bundle: true, outfile: join(artifacts, 'entry.js'), platform: 'browser', format: 'iife', jsx: 'automatic', alias: { '@shared': join(shell, 'src/shared') }, logLevel: 'warning' })
  await new Promise(done => server.listen(0, '127.0.0.1', done)); origin = 'http://127.0.0.1:' + server.address().port
  const cache = join(process.env.LOCALAPPDATA, 'ms-playwright'), executablePath = existsSync(chromium.executablePath()) ? undefined : readdirSync(cache).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1))).map(name => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) }); page = await browser.newPage({ viewport: { width: 1380, height: 960 }, acceptDownloads: true }); page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(origin)) external.push(request.url()) })
  const open = async () => { await page.locator('[data-app-drawer-row="plugin:case-visualization"]').first().click(); await page.getByRole('heading', { name: '案件可视化', exact: true }).waitFor() }
  await page.goto(origin); await open()
  check('normal-entry', 'the actual eight-domain drawer opens the registered visualization page', await page.getByRole('heading', { name: '案件可视化', exact: true }).isVisible())
  check('plan-required', 'timeline generation waits for its first capacity pass', await page.getByRole('button', { name: '生成本机图件', exact: true }).isDisabled())
  await page.getByLabel('图题', { exact: true }).fill('合成履约图'); await page.getByLabel('来源1材料名', { exact: true }).fill('合成合同'); await page.getByLabel('来源1页码或位置', { exact: true }).fill('第1页')
  await page.getByLabel('来源1原文', { exact: true }).fill('双方签订合同，交付设备，支付款项。')
  await page.getByLabel('事项1日期（不明可留空）', { exact: true }).fill('2026-01-01'); await page.getByLabel('事项1卡片文字', { exact: true }).fill('签订合同')
  await page.getByRole('group', { name: '事项 1', exact: true }).getByRole('checkbox').check()
  await page.getByRole('button', { name: '添加事项', exact: true }).click()
  await page.getByLabel('事项2日期（不明可留空）', { exact: true }).fill('2026-01-11'); await page.getByLabel('事项2卡片文字', { exact: true }).fill('支付款项')
  await page.getByRole('group', { name: '事项 2', exact: true }).getByRole('checkbox').check()
  await page.getByRole('button', { name: '先计算版面与容量', exact: true }).click(); await page.getByText('本轮容量：卡片文字最多26字，附注最多56字；只删减原文，不添写事实。', { exact: true }).first().waitFor()
  const planned = requests.find(row => row.args?.action === 'plan')
  check('real-first-pass', 'actual HTTP planning receives two unique items and returns visible capacities', new Set(planned.args.events.map(row => row.id)).size === 2 && await page.getByText(/已按数据选择日期比例轴/).isVisible())
  await page.getByLabel('事项2卡片文字', { exact: true }).fill('编造事实'); await page.getByRole('button', { name: '生成本机图件', exact: true }).click(); await page.getByRole('alert').filter({ hasText: '子序列' }).waitFor()
  check('real-fidelity-error', 'the real owner refuses rewritten source wording in the normal page', await page.getByRole('alert').isVisible())
  await page.getByLabel('事项2卡片文字', { exact: true }).fill('支付款项'); await page.getByRole('button', { name: '生成本机图件', exact: true }).click(); await page.getByRole('img', { name: '合成履约图 本机图件预览', exact: true }).waitFor()
  check('real-preview', 'the preview is the actual generated SVG', (await page.getByRole('img').getAttribute('src')).startsWith('data:image/svg+xml;base64,'))
  check('seven-real-downloads', 'all seven generated artifacts are available', await page.getByRole('button', { name: /^下载 / }).count() === 7)
  const downloadable = page.waitForEvent('download'); await page.getByRole('button', { name: '下载 可编辑 PowerPoint', exact: true }).click(); const download = await downloadable, downloaded = join(root, 'download.pptx'); await download.saveAs(downloaded)
  const checked = spawnSync(process.env.JUSCITE_OFFICE_PYTHON, ['-I', '-B', '-X', 'utf8', '-c', 'import sys;from pptx import Presentation;p=Presentation(sys.argv[1]);assert "签订合同" in "".join(s.text for s in p.slides[0].shapes if s.has_text_frame)', downloaded], { encoding: 'utf8', windowsHide: true })
  check('actual-PowerPoint-download', 'browser download reopens as an editable PPTX with intact Chinese source text', checked.status === 0, checked.stderr)
  await page.getByRole('button', { name: '放大预览', exact: true }).click(); check('zoom', 'preview zoom changes the displayed master without regenerating data', (await page.getByRole('img').getAttribute('style')).includes('125%'))
  await page.screenshot({ path: join(artifacts, 'viz-wide.png'), fullPage: true })
  await page.reload(); await open(); await page.getByLabel('已保存图件', { exact: true }).selectOption({ label: '合成履约图' }); await page.getByRole('button', { name: '打开图件与输入', exact: true }).click()
  await page.getByRole('img', { name: '合成履约图 本机图件预览', exact: true }).waitFor()
  check('reopen-source-and-input', 'saved graph, source quote and item structure survive page reload', await page.getByLabel('事项1卡片文字', { exact: true }).inputValue() === '签订合同' && await page.getByLabel('来源1原文', { exact: true }).inputValue() === '双方签订合同，交付设备，支付款项。')
  await page.getByLabel('事项2日期（不明可留空）', { exact: true }).fill('')
  check('structure-invalidates-plan', 'date changes invalidate the old capacity handshake', await page.getByRole('button', { name: '生成本机图件', exact: true }).isDisabled())
  await page.getByRole('button', { name: '先计算版面与容量', exact: true }).click(); await page.getByText(/已按数据选择等距编号轴/).waitFor()
  check('numbered-page', 'missing dates visibly switch to the numbered form', await page.getByText(/不会补造缺失日期/).isVisible())
  await page.getByRole('button',{name:'流程图',exact:true}).click();await page.getByLabel('图题',{exact:true}).fill('合成回接流程');await page.getByLabel('步骤1标题',{exact:true}).fill('受理');await page.getByRole('button',{name:'添加步骤',exact:true}).click();await page.getByLabel('步骤2标题',{exact:true}).fill('人工复核');await page.getByLabel('步骤2类型',{exact:true}).selectOption('decision');await page.getByRole('button',{name:'添加步骤',exact:true}).click();await page.getByLabel('步骤3标题',{exact:true}).fill('完成');await page.getByLabel('步骤3类型',{exact:true}).selectOption('end')
  await page.getByLabel('明确连接流程步骤',{exact:true}).check();await page.getByRole('button',{name:'添加流程连接',exact:true}).click();await page.getByLabel('连接3起点',{exact:true}).selectOption('step2');await page.getByLabel('连接3终点',{exact:true}).selectOption('step1');await page.getByLabel('连接3说明',{exact:true}).fill('补正返回');await page.getByRole('button',{name:'生成本机图件',exact:true}).click();await page.getByRole('img',{name:'合成回接流程 本机图件预览',exact:true}).waitFor();const submitted=requests.filter(row=>row.args?.edges).at(-1)
  check('normal-explicit-flow','normal form submits three real connections including the return edge to the existing owner',submitted.args.edges.length===3&&submitted.args.edges[2].source==='step2'&&submitted.args.edges[2].target==='step1'&&await page.getByRole('button',{name:/^下载 /}).count()===6)
  const mmdDownload=page.waitForEvent('download');await page.getByRole('button',{name:'下载 Mermaid 源码',exact:true}).click();const mmdFile=await mmdDownload;check('normal-loop-export','normal download retains the chosen return direction in actual Mermaid',readFileSync(await mmdFile.path(),'utf8').includes('S1 -->|"补正返回"| S0'))
  await page.screenshot({path:join(artifacts,'viz-cycle-wide.png'),fullPage:true});await page.reload();await open();await page.getByLabel('已保存图件',{exact:true}).selectOption({label:'合成回接流程'});await page.getByRole('button',{name:'打开图件与输入',exact:true}).click();await page.getByRole('img',{name:'合成回接流程 本机图件预览',exact:true}).waitFor();check('normal-graph-reopen','explicit topology and return labels survive real persisted input reload',await page.getByLabel('明确连接流程步骤',{exact:true}).isChecked()&&await page.getByLabel('连接3说明',{exact:true}).inputValue()==='补正返回')
  await page.getByRole('button',{name:'关系图',exact:true}).click();await page.getByLabel('图题',{exact:true}).fill('合成长标签关系');const nameA='WWW合成当事人甲'.padEnd(40,'甲'),nameB='合成机构乙'.padEnd(40,'乙'),relation='合成关联说明'.padEnd(40,'述');await page.getByLabel('实体1名称',{exact:true}).fill(nameA);await page.getByRole('button',{name:'添加实体',exact:true}).click();await page.getByLabel('实体2名称',{exact:true}).fill(nameB);await page.getByRole('button',{name:'添加关系',exact:true}).click();await page.getByLabel('关系1说明',{exact:true}).fill(relation);await page.getByRole('button',{name:'生成本机图件',exact:true}).click();await page.getByRole('img',{name:'合成长标签关系 本机图件预览',exact:true}).waitFor();const displayed=Buffer.from((await page.getByRole('img').getAttribute('src')).split(',')[1],'base64').toString('utf8'),texts=sceneFromSvg(displayed).filter(row=>row.tag==='text').map(row=>row.text).join('');check('normal-long-relation','full40-character entity and relation values are retained by the real SVG preview',texts.includes(nameA)&&texts.includes(nameB)&&texts.includes(relation))
  const measured=await page.evaluate(async svg=>{await document.fonts.ready;const frame=document.createElement('div');frame.style.cssText='position:absolute;left:-100000px;top:0';frame.innerHTML=svg;document.body.append(frame);const groups=[...frame.querySelectorAll('[data-viz-group]')],boxes=groups.filter(node=>node.tagName==='rect');const bad=groups.filter(node=>node.tagName==='text').some(node=>{const box=boxes.find(item=>item.getAttribute('data-viz-group')===node.getAttribute('data-viz-group'));if(!box)return true;const a=node.getBBox(),b=box.getBBox();return a.x<b.x-1||a.y<b.y-1||a.x+a.width>b.x+b.width+1||a.y+a.height>b.y+b.height+1});frame.remove();return!bad},displayed);check('normal-font-bounds','actual browser glyph bounds fit the multiline node and label boxes',measured)
  const drawDownload=page.waitForEvent('download');await page.getByRole('button',{name:'下载 可编辑 draw.io',exact:true}).click();const drawFile=await drawDownload;check('normal-long-editable-download','editable download preserves the full wrapped identity and relation text',readFileSync(await drawFile.path(),'utf8').includes('WWW合成当事人甲')&&readFileSync(await drawFile.path(),'utf8').includes('e-r0'))
  await page.screenshot({path:join(artifacts,'viz-long-relation-wide.png'),fullPage:true})
  await page.setViewportSize({ width: 760, height: 980 }); await page.screenshot({ path: join(artifacts, 'viz-narrow.png'), fullPage: true })
  check('narrow-layout', 'normal controls and preview remain within the narrow viewport', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  check('no-external-material', 'the full page and export use no external request', external.length === 0)
  check('no-render-errors', 'actual customer UI emits no unhandled renderer error', errors.length === 0, errors.join(';'))
} catch (error) {
  console.error('SYNTHETIC UI DIAGNOSTIC', errors, await page?.locator('body').innerText())
  if (page) await page.screenshot({ path: join(artifacts, 'viz-failure.png'), fullPage: true })
  throw error
} finally {
  await browser?.close(); await host.disposeAllAsync(); server.closeAllConnections(); if (server.listening) await new Promise(done => server.close(done))
  assert.equal(dirname(resolve(root)), resolve(process.env.TEMP)); rmSync(root, { recursive: true, force: true, maxRetries: 10 })
}
console.log('SCOPE real browser + normal drawer/slot + actual P/Office export; native IPC/auth transport is a declared fixture, installed candidate NOT_RUN')
process.exitCode = finish('PROBE-128-VIZ-UI')
