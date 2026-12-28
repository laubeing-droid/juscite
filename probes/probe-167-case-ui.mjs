#!/usr/bin/env node
/** #167 browser integration: actual AppDrawer/SlotOutlet/client + mounted plugin.
 * Source UI evidence only; does not certify an installed NSIS/portable candidate.
 * @cat: 视觉
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../runtime/dist/server/events.js';
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js';
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js';
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js';
import { sendDshPluginResponse, sendJson } from '../runtime/dist/server/http-server.js';
import { makeChecks } from './rig.mjs';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shell = join(repo, 'shell-source');
const installedShell = shell;
const shellRequire = createRequire(join(installedShell, 'package.json'));
const toolsRequire = createRequire(join(repo, '..', '.tools', 'package.json'));
const { build } = shellRequire('esbuild');
const { chromium } = toolsRequire('playwright-core');
const root = mkdtempSync(join(tmpdir(), 'juscite-167-ui-'));
const artifacts = mkdtempSync(join(repo, 'probes/out/p167-ui-'));
console.log('ARTIFACTS=' + artifacts);
process.env.JUSCITE_DATA_DIR = root; process.env.JUSCITE_CASES_DIR = join(root, 'engine');
Object.assign(process.env, { JUSCITE_CASES_REGISTRY_DB: join(root,'registry.db'), JUSCITE_CASES_REGISTRY_ROOT: join(root,'files'), JUSCITE_CLIENTS_BOOK_DB: join(root,'clients.db'), JUSCITE_EVIDENCE_DB: join(root,'evidence.db'), JUSCITE_EVIDENCE_ROOT: join(root,'evidence') });
const store = {}, bus = new EventBus(store);
const host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
const { check, finish } = makeChecks();
const sourceFile = join(root, '合成证据.txt'); writeFileSync(sourceFile, '仅用于隔离界面验收的合成材料。');
let browser, page;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/v1/dsh/plugin-api')) {
      const route = host.connectionFetchResolve(url.pathname.slice('/v1/dsh/plugin-api'.length));
      if (!route) return sendJson(res, 404, { message: 'fixture route missing' });
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      return await sendDshPluginResponse(res, await route.fetch(new Request(url.href, { method: req.method,
        ...(body.length ? { body, headers: { 'content-type': 'application/json' } } : {}) })));
    }
    if (url.pathname === '/entry.js') { res.setHeader('content-type', 'text/javascript'); return res.end(readFileSync(join(artifacts, 'entry.js'))); }
    if (url.pathname === '/cases-client.js') { res.setHeader('content-type', 'text/javascript'); return res.end(readFileSync(join(repo, 'plugins/dsh-engine/cases/client/cases-client.js'))); }
    if (url.pathname === '/theme.css') { res.setHeader('content-type', 'text/css'); return res.end(theme); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html lang="zh"><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}button,input,select,textarea{font:inherit}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid currentColor;outline-offset:2px}</style><div id="root"></div><script src="/entry.js"></script></html>');
  } catch (error) { sendJson(res, 502, { message: error.message }); }
});
const cssDir = join(installedShell, 'out/renderer/assets');
const theme = readdirSync(cssDir).filter((name) => name.endsWith('.css')).map((name) => readFileSync(join(cssDir, name), 'utf8')).join('\n');
const renderer = join(shell, 'src/renderer/src').replaceAll('\\', '/');
try {
  const mounted = await host.mountPackage(join(repo, 'plugins/dsh-engine/cases'));
  assert.equal(mounted[0].status, 'started', mounted[0].reason);
  await build({ stdin: { resolveDir: installedShell, loader: 'tsx', contents: `
    import React, {useState} from 'react'; import {createRoot} from 'react-dom/client';
    import * as ReactJsx from 'react/jsx-runtime';
    import '${renderer}/i18n.ts';
    import {AppDrawer} from '${renderer}/components/AppDrawer.tsx';
    import {SlotOutlet} from '${renderer}/slots/SlotOutlet.tsx';
    import {registerSlot,clearSessionScope} from '${renderer}/slots/slot-registry.ts';
    window.dsGui={runtimeRequest:async(path,method,body)=>{const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}});return{ok:r.ok,status:r.status,body:await r.text()}}};
    window.__ModuleLoader__={load:({factory})=>factory((id)=>{if(id==='react')return React;if(id==='react/jsx-runtime')return ReactJsx;throw Error(id)}).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'cases-fixture',decl,component)},effect:(fn)=>fn()})};
    function Harness(){const[drawer,setDrawer]=useState(true),[page,setPage]=useState(null),[target,setTarget]=useState(null);window.__caseFilters=filters=>{setTarget({filters});setPage('juscite-cases-workbench')};return <div style={{height:'100%',display:'flex',flexDirection:'column'}}>
      <nav style={{padding:8,borderBottom:'1px solid var(--ds-border)'}}><button onClick={()=>setDrawer(true)}>应用</button><button onClick={()=>{clearSessionScope();setDrawer(true);setPage(null)}}>切换会话</button></nav>
      <AppDrawer open={drawer} entries={[]} onClose={()=>setDrawer(false)} onOpenPluginPage={setPage}/>
      <main style={{flex:1,minHeight:0}}>{page&&<SlotOutlet slot="sidebar.pages" keyedValue={page} ownerProps={{navigationTarget:target}}/>}</main></div>}
    const script=document.createElement('script');script.src='/cases-client.js';script.onload=()=>createRoot(document.getElementById('root')).render(<Harness/>);document.head.append(script);
  ` }, bundle: true, outfile: join(artifacts, 'entry.js'), platform: 'browser', format: 'iife', jsx: 'automatic', nodePaths: [join(installedShell, 'node_modules')], logLevel: 'warning' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cache = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'ms-playwright') : '';
  const installedBrowser = existsSync(chromium.executablePath()) ? undefined : (cache && existsSync(cache) ? readdirSync(cache)
    .filter((name) => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1)))
    .map((name) => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync) : undefined);
  browser = await chromium.launch({ headless: true, ...(installedBrowser ? { executablePath: installedBrowser } : {}) });
  console.log('BROWSER=' + browser.version());
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`); await page.waitForLoadState('networkidle');
  await page.screenshot({ path: join(artifacts, 'drawer.png') });
  const entry = page.locator('[data-app-drawer-row="plugin:juscite-cases-workbench"]').first();
  check('drawer-category', 'actual drawer classifies case page in the authorized eight-domain map', (await entry.innerText()).includes('案件作业'));
  await entry.click(); await page.getByRole('button', { name: '新建案件', exact: true }).waitFor();
  check('open', 'actual drawer opens the real plugin component', await page.locator('[data-cases-workbench]').count() === 1);
  await page.getByRole('button', { name: '新建案件', exact: true }).click();
  await page.getByLabel('案名').fill('合成案件UI甲'); await page.getByLabel('委托人', { exact: false }).fill('合成委托方甲');
  await page.getByLabel('案号', { exact: true }).fill('(2026)示民初101号'); await page.getByLabel('我方角色').fill('原告代理人');
  await page.getByRole('button',{name:'保存案件',exact:true}).click();check('amount-required','unknown amount is not silently recorded as zero before explicit human entry',await page.getByLabel('标的额（元）').evaluate(input=>input.validity.valueMissing)&&await page.evaluate(async()=>{const r=await fetch('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases');return(await r.json()).cases.length===0}));
  await page.getByLabel('标的额（元）').fill('500000.00'); await page.getByRole('button', { name: '保存案件', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '案件已保存' }).waitFor();
  check('create-ui', 'form persists correct amount and exposes 23 work nodes', await page.getByText('500000.00', { exact: true }).count() === 1 && await page.locator('[data-case-node-id] input[type=checkbox]').count() === 23);
  await page.screenshot({ path: join(artifacts, 'case-created.png'), fullPage: true });
  const targetNodeId=await page.locator('[data-case-node-id]').first().getAttribute('data-case-node-id'),node=page.locator('[data-case-node-id="'+targetNodeId+'"] input[type=checkbox]'); await node.click(); await page.waitForLoadState('networkidle');
  await page.waitForFunction(id=>{const node=document.querySelector('[data-case-node-id="'+id+'"] input[type=checkbox]');return node?.checked&&!node?.disabled},targetNodeId);
  check('complete-node', 'node completion is saved through existing case API', await node.isChecked());
  await page.getByRole('tab', { name: '办案笔记', exact: true }).click(); await page.getByLabel('新增办案笔记').fill('仅属于UI甲的合成笔记');
  await page.getByRole('button', { name: '保存笔记', exact: true }).click(); await page.getByText('仅属于UI甲的合成笔记', { exact: true }).waitFor();
  check('note-ui', 'note created from business page', true);
  await page.getByRole('tab', { name: '证据材料', exact: true }).click(); await page.getByLabel('证据原件路径').fill(sourceFile);
  await page.getByRole('button', { name: '登记原件', exact: true }).click(); await page.getByText(/合成证据.txt.*完整性已记录/).first().waitFor();
  check('evidence-ui', 'original registration and integrity feedback work', true);
  await page.getByRole('button', { name: '新建案件', exact: true }).click(); await page.getByRole('button', { name: '取消', exact: true }).click();
  check('cancel', 'cancelling a new form does not create a second case', await page.getByText('合成案件UI甲', { exact: true }).count() === 2);
  await page.getByRole('button', { name: '切换会话', exact: true }).click(); await page.locator('[data-app-drawer-row="plugin:juscite-cases-workbench"]').first().click();
  await page.getByText('500000.00', { exact: true }).waitFor();
  check('session-switch', 'application entry survives session reset', true);
  await page.getByRole('button', { name: '打开', exact: true }).click(); await page.getByRole('tab', { name: '办案笔记', exact: true }).click();
  await page.getByText('仅属于UI甲的合成笔记', { exact: true }).waitFor();
  check('reopen', 'reopening reads saved note and case', true);
  await page.screenshot({ path: join(artifacts, 'case-light.png'), fullPage: true });
  await page.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; });
  await page.screenshot({ path: join(artifacts, 'case-dark.png'), fullPage: true });
  await page.setViewportSize({ width: 860, height: 720 }); await page.screenshot({ path: join(artifacts, 'case-narrow.png'), fullPage: true });
  await page.evaluate(async()=>{const body={title:'合成筛选目标乙',party:'合成筛选委托乙',case_type:'civil_first',case_status:'draft',our_role:'合成目标角色',court:'合成精确法院乙',amount_cents:0,opened_on:''};const r=await fetch('/v1/dsh/plugin-api/api/juscite-cases/workbench/save',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw Error(await r.text())});await page.locator('header').getByRole('button',{name:'刷新',exact:true}).click();await page.getByText('合成筛选目标乙',{exact:true}).waitFor();
  await page.evaluate(()=>window.__caseFilters({court:'合成精确法院乙'}));await page.getByLabel('按受诉法院精确筛选',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('input[aria-label="按受诉法院精确筛选"]').value==='合成精确法院乙');await page.getByText('合成筛选目标乙',{exact:true}).waitFor();
  check('court-navigation','normal ownerProps court filter shows exactly the registered court',await page.getByText('合成筛选目标乙',{exact:true}).count()===1&&await page.getByText('合成案件UI甲',{exact:true}).count()===0);
  await page.evaluate(()=>window.__caseFilters({ourRole:'合成目标角色'}));await page.waitForFunction(()=>document.querySelector('input[aria-label="按我方角色精确筛选"]').value==='合成目标角色');await page.getByText('合成筛选目标乙',{exact:true}).waitFor();check('role-navigation','normal ownerProps role filter clears previous court and detail state',await page.getByLabel('按受诉法院精确筛选',{exact:true}).inputValue()===''&&await page.getByText('合成筛选目标乙',{exact:true}).count()===1);
  await page.getByLabel('按我方角色精确筛选',{exact:true}).fill('目标角色');await page.waitForFunction(()=>!document.body.innerText.includes('合成筛选目标乙'));check('exact-role','role filter uses exact registered text rather than substring',await page.getByText('合成筛选目标乙',{exact:true}).count()===0);await page.getByRole('button',{name:'清除法院与角色筛选',exact:true}).click();await page.getByText('合成案件UI甲',{exact:true}).waitFor();await page.getByText('合成筛选目标乙',{exact:true}).waitFor();check('clear-filters','clearing filters restores the complete live case list',await page.getByText('合成筛选目标乙',{exact:true}).count()===1&&await page.getByText('合成案件UI甲',{exact:true}).count()===1);
  check('render-errors', 'real React page has no uncaught renderer error', errors.length === 0, errors.join(';'));
} catch (error) {
  if (page) { await page.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true }); writeFileSync(join(artifacts, 'failure.html'), await page.content()); }
  throw error;
} finally {
  await browser?.close(); server.closeAllConnections(); if (server.listening) await new Promise((r) => server.close(r)); host.disposeAll();
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-167-ui-')); rmSync(root, { recursive: true, force: true });
}
process.exitCode = finish('PROBE-167-UI');
