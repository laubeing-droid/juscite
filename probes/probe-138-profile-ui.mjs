#!/usr/bin/env node
/** #138 browser integration: actual SettingsView/SlotOutlet/workspace client + mounted plugin.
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
const shellRequire = createRequire(join(shell, 'package.json'));
const toolsRequire = createRequire(join(repo, '..', '.tools', 'package.json'));
const { build } = shellRequire('esbuild');
const { chromium } = toolsRequire('playwright-core');
const root = mkdtempSync(join(tmpdir(), 'juscite-138-ui-'));
const artifacts = mkdtempSync(join(repo, 'probes/out/p138-ui-'));
console.log('ARTIFACTS=' + artifacts);
process.env.JUSCITE_DATA_DIR = root; process.env.JUSCITE_DOCS_DB = join(root, 'docs.db');
const store = {}, bus = new EventBus(store);
const host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
const { check, finish } = makeChecks();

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
    if (url.pathname === '/workspace-client.js') { res.setHeader('content-type', 'text/javascript'); return res.end(readFileSync(join(repo, 'plugins/dsh-engine/workspace/client/index.js'))); }
    if (url.pathname === '/theme.css') { res.setHeader('content-type', 'text/css'); return res.end(theme); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html lang="zh"><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}button,input,select,textarea{font:inherit}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid currentColor;outline-offset:2px}</style><div id="root"></div><script src="/entry.js"></script></html>');
  } catch (error) { sendJson(res, 502, { message: error.message }); }
});
const cssDir = join(shell, 'out/renderer/assets');
const theme = readdirSync(cssDir).filter((name) => name.endsWith('.css')).map((name) => readFileSync(join(cssDir, name), 'utf8')).join('\n');
const renderer = join(shell, 'src/renderer/src').replaceAll('\\', '/');
try {
  const mounted = await host.mountPackage(join(repo, 'plugins/dsh-engine/workspace'));
  assert.equal(mounted[0].status, 'started', mounted[0].reason);
  await build({ stdin: { resolveDir: shell, loader: 'tsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import * as ReactJsx from 'react/jsx-runtime';
    import {QRCodeSVG} from 'qrcode.react';
    import '${renderer}/i18n.ts';
    import {SettingsView} from '${renderer}/components/SettingsView.tsx';
    import {coerceRendererSettings} from '${renderer}/components/settings-utils.ts';
    import {SlotOutlet} from '${renderer}/slots/SlotOutlet.tsx';
    import {registerSlot} from '${renderer}/slots/slot-registry.ts';
    let settings=coerceRendererSettings({locale:'zh',theme:'light'});
    window.dsGui={getSettings:async()=>settings,setSettings:async(patch)=>settings={...settings,...patch},getLogPath:async()=>'',
      runtimeRequest:async(path,method,body)=>{const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}});return{ok:r.ok,status:r.status,body:await r.text()}}};
    window.__ModuleLoader__={load:({factory})=>factory((id)=>{if(id==='react')return React;if(id==='react/jsx-runtime')return ReactJsx;if(id==='qrcode.react')return{QRCodeSVG};if(id==='juscite/pdf-preview')return ()=>null;throw Error(id)}).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'profile-fixture',decl,component)},effect:(fn)=>fn()})};
    function Harness(){return <div style={{height:'100%',display:'flex',flexDirection:'column'}}><aside data-profile-identity><SlotOutlet slot="sidebar.identity"/></aside><SettingsView/></div>}
    const script=document.createElement('script');script.src='/workspace-client.js';script.onload=()=>createRoot(document.getElementById('root')).render(<Harness/>);document.head.append(script);
  ` }, bundle: true, outfile: join(artifacts, 'entry.js'), platform: 'browser', format: 'iife', jsx: 'automatic', alias: { '@shared': join(shell, 'src/shared') }, nodePaths: [join(shell, 'node_modules')], logLevel: 'warning' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cache = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'ms-playwright') : '';
  const installedBrowser = existsSync(chromium.executablePath()) ? undefined : (cache && existsSync(cache) ? readdirSync(cache)
    .filter((name) => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1)))
    .map((name) => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync) : undefined);
  browser = await chromium.launch({ headless: true, ...(installedBrowser ? { executablePath: installedBrowser } : {}) });
  console.log('BROWSER=' + browser.version());
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(12000);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`); await page.waitForLoadState('networkidle');
  await page.getByRole('tab', { name: '我的资料', exact: true }).click();
  await page.getByRole('button', { name: '编辑资料', exact: true }).waitFor();
  check('settings-entry', 'actual settings top tabs open plugin-owned profile', await page.locator('[data-professional-profile]').count() === 1);
  check('retired-login-copy', 'model setup does not direct users to retired account login', !(await page.locator('body').innerText()).includes('ChatGPT'));
  check('incomplete', 'empty profile shows missing-data badge', await page.getByText('资料未补全', {exact:true}).count() === 1);
  await page.getByRole('button', { name: '编辑资料', exact: true }).click();
  const profileForm = page.locator('[data-professional-profile] form').filter({ hasText: '编辑我的资料' });
  await profileForm.getByLabel('姓名', {exact:true}).fill('合成界面律师');
  await profileForm.getByLabel('身份', {exact:true}).selectOption('实习律师');
  check('license-label', 'identity selection changes the license label', await profileForm.getByLabel('实习证号', {exact:true}).count() === 1);
  await profileForm.getByLabel('律师事务所或单位', {exact:true}).fill('合成界面律所');
  await profileForm.getByLabel('实习证号', {exact:true}).fill('合成界面证号');
  await profileForm.getByLabel('所在城市', {exact:true}).fill('合成界面城市');
  await profileForm.getByRole('button', {name:'保存资料', exact:true}).click();
  await page.getByText('资料已保存', {exact:true}).waitFor();
  check('save', 'saved core fields remove the incomplete badge', await page.getByText('资料未补全', {exact:true}).count() === 0);
  await page.locator('[data-profile-identity]').getByText(/合成界面律师.*合成界面律所.*合成界面城市/).waitFor();
  check('identity-live', 'the actual identity slot receives the profile change immediately', true);
  await page.getByRole('button', {name:'编辑资料', exact:true}).click();
  await profileForm.getByLabel('姓名', {exact:true}).fill('取消的姓名');
  await profileForm.getByRole('button', {name:'取消', exact:true}).click();
  check('cancel', 'cancel retains saved identity', !(await page.locator('[data-professional-profile]').innerText()).includes('取消的姓名'));
  await page.reload(); await page.getByRole('tab', { name: '我的资料', exact: true }).click();
  await page.getByText('合成界面律师', {exact:true}).waitFor();
  check('reopen', 'profile survives reloading actual settings', true);
  await page.screenshot({ path: join(artifacts, 'profile-light.png'), fullPage: true });
  await page.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; });
  await page.screenshot({ path: join(artifacts, 'profile-dark.png'), fullPage: true });
  await page.setViewportSize({ width: 860, height: 720 }); await page.screenshot({ path: join(artifacts, 'profile-narrow.png'), fullPage: true });
  check('render-errors', 'actual settings and plugin have no uncaught renderer error', errors.length === 0, errors.join(';'));
} catch (error) {
  if (page) { await page.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true }); writeFileSync(join(artifacts, 'failure.html'), await page.content()); }
  throw error;
} finally {
  await browser?.close(); server.closeAllConnections(); if (server.listening) await new Promise((r) => server.close(r)); await host.disposeAllAsync();
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-138-ui-')); rmSync(root, { recursive: true, force: true });
}
process.exitCode = finish('PROBE-138-UI');
