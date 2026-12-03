#!/usr/bin/env node
/** Actual shared toolbar/navigation + P UI/owner + M21; synthetic engine protocol only.
 * The pre-delivered fixture is distinct from the unsigned job. No signature is fabricated.
 * @cat: 视觉
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventBus } from '../runtime/dist/server/events.js';
import { ApprovalGate } from '../runtime/dist/server/approval-gate.js';
import { UserInputGate } from '../runtime/dist/server/user-input-gate.js';
import { DshPluginHost } from '../runtime/dist/host/dsh/host.js';
import { AirplaneGateStore } from '../runtime/dist/modules/airplane-gate.js';
import { sendDshPluginResponse, sendJson } from '../runtime/dist/server/http-server.js';
import { makeChecks } from './rig.mjs';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..'), shell = join(repo, 'shell-source');
const require = createRequire(join(shell, 'package.json')), { build } = require('esbuild');
const { chromium } = createRequire(join(repo, '../.tools/package.json'))('playwright-core');
const root = mkdtempSync(join(tmpdir(), 'juscite-privacy-ui-')), artifacts = mkdtempSync(join(repo, 'probes/out/privacy-ui-'));
console.log('ARTIFACTS=' + artifacts);
process.env.JUSCITE_DATA_DIR = root;
const store = {}, bus = new EventBus(store), host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto' });
const gate = new AirplaneGateStore(join(root, 'gate.db')), { check, finish } = makeChecks();
const ORIGINAL = 'synthetic-private@example.invalid';
const fixture = join(root, 'fixture-engine'), vault = join(root, 'fixture-vault');
mkdirSync(join(fixture, 'packages/engine/dist/cli'), { recursive: true });
writeFileSync(join(fixture, 'package.json'), '{"type":"module"}');
writeFileSync(join(fixture, 'packages/engine/dist/index.js'), `import{mkdirSync}from'node:fs';export function createLocalAnonymizerService({vaultDir}){mkdirSync(vaultDir,{recursive:true});return{async close(){}}}`);
writeFileSync(join(fixture, 'packages/engine/dist/cli/lca.js'), `
 import{readFileSync,writeFileSync}from'node:fs';import{createServer}from'node:http';
 const args=process.argv.slice(2),arg=k=>args[args.indexOf(k)+1],input=readFileSync(arg('--in'),'utf8');
 if(input==='PREARRANGED-FIXTURE-DELIVERY'){writeFileSync(arg('--out'),'SYNTHETIC-OUTPUT-CONTRACT-FIXTURE',{flag:'wx'});}
 else {const server=createServer((req,res)=>{res.end('synthetic unsigned panel');if(req.url==='/api/shutdown'||req.url==='/api/cancel')server.close()});server.listen(0,'127.0.0.1',()=>console.log('review panel: http://127.0.0.1:'+server.address().port+'/'));}
`);
let engineConfigured = true, gateUnavailable = false, engineSubmissions = 0, browser, page;
const cssDir = join(shell, 'out/renderer/assets');
const theme = readdirSync(cssDir).filter(name => name.endsWith('.css')).map(name => readFileSync(join(cssDir, name), 'utf8')).join('\n');
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1:' + server.address().port);
    if (url.pathname === '/entry.js') { res.setHeader('content-type', 'text/javascript'); return res.end(readFileSync(join(artifacts, 'entry.js'))); }
    if (url.pathname === '/client.js') { res.setHeader('content-type', 'text/javascript'); return res.end(readFileSync(join(repo, 'plugins/dsh-engine/workspace/client/workspace-client.js'))); }
    if (url.pathname === '/theme.css') { res.setHeader('content-type', 'text/css'); return res.end(theme); }
    if (url.pathname.endsWith('.ttf')) { res.setHeader('content-type', 'font/ttf'); return res.end(readFileSync(join(cssDir, basename(decodeURIComponent(url.pathname))))); }
    const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = Buffer.concat(chunks);
    const input = body.length ? JSON.parse(body) : {};
    if (url.pathname === '/__fixture') { if ('engineConfigured' in input) engineConfigured = input.engineConfigured; if ('gateUnavailable' in input) gateUnavailable = input.gateUnavailable; return sendJson(res, 200, { ok: true }); }
    if (url.pathname === '/v1/juscite.airplane.gate/state') {
      if (gateUnavailable) return sendJson(res, 503, { error: 'synthetic_gate_unavailable' });
      return sendJson(res, 200, req.method === 'POST' ? gate.set(input) : gate.get());
    }
    if (url.pathname.startsWith('/v1/dsh/plugin-api/api/legal-cn-anonymizer/')) {
      const action = url.pathname.split('/').at(-1);
      if (action === 'state') return sendJson(res, 200, { ok: true, configured: engineConfigured, engine: 'local' });
      if (action === 'rehydrate') return sendJson(res, 200, { ok: true, status: 'done', exitCode: 0, restoreUrl: url.origin + '/restore/synthetic-view/', restoredChars: 32, leftoverCount: 0, restoredText: ORIGINAL });
      if (input.jobId === 'job_fixture_delivered') return sendJson(res, 200, { ok: true, status: 'done', jobId: input.jobId, exitCode: 0, sanitizedText: 'EMAIL_1', mapHandle: input.jobId + '.map.json', reportHandle: input.jobId + '.report.md' });
      if (input.text !== undefined) engineSubmissions++;
      return sendJson(res, 200, { ok: true, status: 'review_required', jobId: 'job_fixture_unsigned', reviewUrl: url.origin + '/review/synthetic-only/', deliveryAvailable: false });
    }
    if (url.pathname.startsWith('/v1/dsh/plugin-api/')) {
      const route = host.connectionFetchResolve(url.pathname.slice('/v1/dsh/plugin-api'.length));
      if (!route) return sendJson(res, 404, { error: 'fixture_route_missing' });
      return sendDshPluginResponse(res, await route.fetch(new Request(url.href, { method: req.method, ...(body.length ? { body, headers: { 'content-type': 'application/json' } } : {}) })));
    }
    res.setHeader('content-type', 'text/html;charset=utf-8');
    res.end('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}body{font-family:MiSans,"Microsoft YaHei UI",sans-serif;font-size:14px}*{box-sizing:border-box}</style><div id="root"></div><script src="/entry.js"></script></html>');
  } catch (error) { sendJson(res, 500, { error: error.message }); }
});
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port; process.env.JUSCITE_RUNTIME_URL = origin;
  const reports = await host.mountPackage(join(repo, 'plugins/dsh-engine/workspace'), { config: { documentReview: { anonymizerRoot: fixture, vaultDir: vault } } }); assert.equal(reports[0].status, 'started', reports[0].reason);
  const renderer = join(shell, 'src/renderer/src').replaceAll('\\', '/');
  await build({ stdin: { resolveDir: shell, loader: 'tsx', contents: `
    import React from 'react';import{createRoot}from'react-dom/client';import{QRCodeSVG}from'qrcode.react';
    import '${renderer}/i18n.ts';import{ApplicationToolbar}from'${renderer}/slots/ApplicationToolbar.tsx';
    import{SlotOutlet}from'${renderer}/slots/SlotOutlet.tsx';import{registerSlot}from'${renderer}/slots/slot-registry.ts';
    import{useChatStore}from'${renderer}/store/chat-store.ts';import{SettingsView}from'${renderer}/components/SettingsView.tsx';
    import{coerceRendererSettings}from'${renderer}/components/settings-utils.ts';
    let settings=coerceRendererSettings({locale:'zh',theme:'light'});window.openedLocalUrls=[];
    window.dsGui={getSettings:async()=>settings,setSettings:async p=>settings={...settings,...p},getLogPath:async()=>'',openExternal:async url=>{window.openedLocalUrls.push(url)},
      runtimeRequest:async(path,method,body)=>{const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}});return{ok:r.ok,status:r.status,body:await r.text()}}};
    useChatStore.setState({route:'settings'});
    window.__ModuleLoader__={load:({factory})=>factory(id=>{if(id==='react')return React;if(id==='qrcode.react')return{QRCodeSVG};throw Error(id)}).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'privacy-fixture',decl,component)},effect:fn=>fn()})};
    function Harness(){const route=useChatStore(s=>s.route),key=useChatStore(s=>s.applicationPage);return route==='settings'?<SettingsView/>:<div style={{height:'100%',display:'flex',flexDirection:'column'}}><header style={{display:'flex',justifyContent:'flex-end',padding:12,borderBottom:'1px solid var(--ds-border)'}}><ApplicationToolbar/></header><div style={{flex:1,minHeight:0}}><SlotOutlet slot="sidebar.pages" keyedValue={key}/></div></div>}
    const s=document.createElement('script');s.src='/client.js';s.onload=()=>createRoot(document.getElementById('root')).render(<Harness/>);document.head.append(s);
  ` }, bundle: true, outfile: join(artifacts, 'entry.js'), platform: 'browser', format: 'iife', jsx: 'automatic', alias: { '@shared': join(shell, 'src/shared') }, logLevel: 'warning' });
  const cache = join(process.env.LOCALAPPDATA, 'ms-playwright');
  const executablePath = existsSync(chromium.executablePath()) ? undefined : readdirSync(cache).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1))).map(name => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync);
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) }); console.log('BROWSER=' + browser.version());
  page = await browser.newPage({ viewport: { width: 1360, height: 900 } }); page.setDefaultTimeout(12000);
  const errors = [], external = []; page.on('pageerror', error => errors.push(error.message)); page.on('request', req => { if (/^https?:/.test(req.url()) && !req.url().startsWith(origin)) external.push(req.url()); });
  await page.goto(origin); const toggle = page.getByRole('switch', { name: '本机隐私保护', exact: true }); await toggle.waitFor(); await page.waitForFunction(() => !document.querySelector('[role=switch]').disabled);
  check('settings-visible', 'privacy control remains visible above actual settings tabs', await toggle.isVisible());
  await toggle.click(); await page.waitForFunction(() => document.querySelector('[role=switch]').getAttribute('aria-checked') === 'true');
  check('one-click-owner', 'one click changes the real persistent M21 owner', gate.get().enabled === true);
  await page.getByRole('button', { name: '打开本机脱敏', exact: true }).click(); await page.locator('[data-local-privacy]').waitFor();
  check('real-navigation', 'actual shared navigation opens the registered P page from settings', await page.getByRole('heading', { name: '本机隐私保护', exact: true }).isVisible());
  await page.evaluate(async () => { await document.fonts.load('14px MiSans', '本机隐私保护'); await document.fonts.load('14px "MiSans L3"', '𠀀'); });
  const cdp = await page.context().newCDPSession(page); await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const { root: dom } = await cdp.send('DOM.getDocument'); const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: dom.nodeId, selector: 'h1' });
  const platformFonts = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  check('actual-font', 'Chromium uses the embedded MiSans glyphs and loads the original L3 fallback', platformFonts.fonts.some(font => font.isCustomFont && /MiSans/.test(font.familyName) && font.glyphCount > 0) && await page.evaluate(() => [...document.fonts].some(font => /MiSans L3/.test(font.family) && font.status === 'loaded')));
  await cdp.detach();
  const chooserPromise = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '选择原格式文件', exact: true }).click();
  await (await chooserPromise).setFiles({ name: 'synthetic.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(ORIGINAL) });
  await page.getByRole('button', { name: '开始本机文件复核', exact: true }).click(); await page.getByRole('heading', { name: '等待人工复核与签署', exact: true }).waitFor();
  check('native-default', 'the default page creates a real owned CLI process and offers no unsigned delivery', await page.getByRole('button', { name: '领取已签署原格式文件', exact: true }).count() === 0);
  await page.getByRole('button', { name: '打开原格式本机复核', exact: true }).click();
  check('native-local-panel', 'the owned CLI review panel is opened only on loopback', /^http:\/\/127\.0\.0\.1:\d+\/$/.test(await page.evaluate(() => openedLocalUrls.at(-1))));
  await page.getByRole('button', { name: '关闭隐私保护', exact: true }).click(); await page.waitForFunction(() => document.querySelector('[role=switch]').getAttribute('aria-checked') === 'false');
  await page.getByRole('button', { name: '刷新文件任务', exact: true }).click(); await page.getByRole('button', { name: '取消当前文件任务', exact: true }).click();
  await page.getByRole('heading', { name: '已取消', exact: true }).waitFor();
  check('native-cancel-offline', 'status and cancellation remain usable when the outbound protection is off', !(await page.getByRole('button', { name: '取消当前文件任务', exact: true }).count()));
  await page.getByRole('button', { name: '一键开启隐私保护', exact: true }).click(); await page.waitForFunction(() => document.querySelector('[role=switch]').getAttribute('aria-checked') === 'true');
  await page.getByLabel('选择原格式脱敏文件', { exact: true }).setInputFiles({ name: 'fixture.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('PREARRANGED-FIXTURE-DELIVERY') });
  await page.getByRole('button', { name: '开始本机文件复核', exact: true }).click(); await page.getByRole('button', { name: '领取已签署原格式文件', exact: true }).waitFor();
  const previousOpenedUrl = await page.evaluate(() => openedLocalUrls.at(-1));
  await page.getByRole('button', { name: '领取已签署原格式文件', exact: true }).click();
  await page.waitForFunction(previous => openedLocalUrls.at(-1) !== previous, previousOpenedUrl);
  const nativeUrl = await page.evaluate(() => openedLocalUrls.at(-1));
  check('native-stream-contract', 'a distinct prearranged CLI fixture is collected through a local stream, not binary JSON', await (await fetch(nativeUrl)).text() === 'SYNTHETIC-OUTPUT-CONTRACT-FIXTURE');
  await page.screenshot({ path: join(artifacts, 'privacy-document.png'), fullPage: true });
  await page.reload(); await page.getByRole('button', { name: '打开本机脱敏', exact: true }).click(); await page.getByRole('heading', { name: '已签署，可领取', exact: true }).waitFor();
  check('native-resume', 'reopening the page projects the same owner handle without storing original bytes', !(await page.evaluate(() => JSON.stringify(localStorage))).includes(ORIGINAL));
  await page.getByRole('button', { name: '粘贴文字', exact: true }).click();
  await page.getByLabel('待脱敏文字', { exact: true }).fill(ORIGINAL); await page.getByRole('button', { name: '创建本机复核任务', exact: true }).click();
  await page.getByRole('heading', { name: '等待复核与签署', exact: true }).waitFor();
  check('unsigned', 'unsigned submission offers review and cannot download a delivery', await page.getByRole('button', { name: '下载脱敏 TXT', exact: true }).count() === 0 && engineSubmissions === 1);
  check('original-cleared', 'submitted original is cleared and only the job handle persists in browser storage', await page.getByLabel('待脱敏文字').inputValue() === '' && !(await page.evaluate(() => JSON.stringify(localStorage))).includes(ORIGINAL));
  await page.getByRole('button', { name: '打开本机复核', exact: true }).click();
  check('local-review', 'review opens a verified local URL', (await page.evaluate(() => openedLocalUrls.at(-1))).startsWith(origin + '/review/'));
  await page.getByRole('button', { name: '领取已签署脱敏稿', exact: true }).click();
  check('still-unsigned', 'an uncompleted review remains unsigned after collection attempt', await page.getByRole('button', { name: '下载脱敏 TXT', exact: true }).count() === 0);
  await page.getByRole('button', { name: '文本文件', exact: true }).click(); await page.getByLabel('选择本机文本文件', { exact: true }).setInputFiles({ name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from('synthetic') });
  await page.getByRole('button', { name: '创建本机复核任务', exact: true }).click(); await page.getByRole('alert').filter({ hasText: '此入口只接收' }).waitFor();
  check('format-honest', 'unsupported PDF is rejected without another engine submission', engineSubmissions === 1);
  await page.evaluate(() => localStorage.setItem('juscite.privacy.jobId', 'job_fixture_delivered')); await page.reload(); await page.getByRole('button', { name: '打开本机脱敏', exact: true }).click();
  await page.getByRole('button', { name: '粘贴文字', exact: true }).click();
  await page.getByRole('button', { name: '恢复最近本机任务', exact: true }).click(); await page.getByLabel('已签署脱敏稿', { exact: true }).waitFor();
  check('separate-delivery', 'a distinct pre-delivered protocol fixture shows only its sanitized text', await page.getByLabel('已签署脱敏稿', { exact: true }).inputValue() === 'EMAIL_1');
  const downloadPromise = page.waitForEvent('download'); await page.getByRole('button', { name: '下载脱敏 TXT', exact: true }).click(); const download = await downloadPromise;
  check('download', 'sanitized export uses an opaque task filename', download.suggestedFilename() === 'sanitized-job_fixture_delivered.txt');
  await page.getByText('在本机还原代号', { exact: true }).click(); await page.getByLabel('需要本机还原的代号文本', { exact: true }).fill('EMAIL_1'); await page.getByRole('button', { name: '打开本机还原稿', exact: true }).click();
  await page.getByText(/本机还原 32 字/).waitFor(); check('local-restore', 'restore opens the local private view without raw text in the workbench DOM', (await page.evaluate(() => openedLocalUrls.at(-1))).startsWith(origin + '/restore/') && !(await page.locator('body').innerText()).includes(ORIGINAL));
  await page.screenshot({ path: join(artifacts, 'privacy-light.png'), fullPage: true });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; document.documentElement.classList.add('dark'); }); await page.screenshot({ path: join(artifacts, 'privacy-dark.png'), fullPage: true });
  await page.setViewportSize({ width: 780, height: 800 }); await page.screenshot({ path: join(artifacts, 'privacy-narrow.png'), fullPage: true });
  check('narrow', 'privacy page has no horizontal overflow at a narrow desktop width', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  gateUnavailable = true; await page.getByRole('button', { name: '刷新状态', exact: true }).click(); await page.waitForFunction(() => document.querySelector('[data-privacy-enabled]').dataset.privacyEnabled === 'unknown');
  check('unknown', 'failed gate reads display unknown and disable switching', await page.getByRole('switch', { name: '本机隐私保护' }).isDisabled());
  check('no-remote', 'all test requests stay on the isolated local origin', external.length === 0);
  check('render', 'shared toolbar and P privacy workflow have no renderer exception', errors.length === 0, errors.join(';'));
} catch (error) { if (page) { await page.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true }); writeFileSync(join(artifacts, 'failure.html'), await page.content()); } throw error; }
finally { await browser?.close(); server.closeAllConnections(); if (server.listening) await new Promise(done => server.close(done)); await host.disposeAllAsync(); gate.close(); assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-privacy-ui-')); rmSync(root, { recursive: true, force: true, maxRetries: 10 }); }
process.exitCode = finish('PRIVACY-SOURCE-UI');
