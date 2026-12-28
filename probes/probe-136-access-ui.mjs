#!/usr/bin/env node
/** #136 browser integration: actual SettingsView/SlotOutlet/workspace client + mounted plugin.
 * Source UI evidence only; does not certify an installed NSIS/portable candidate.
 * @cat: 视觉
 */
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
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
const root = mkdtempSync(join(tmpdir(), 'juscite-136-ui-'));
const artifacts = mkdtempSync(join(repo, 'probes/out/p136-ui-'));
console.log('ARTIFACTS=' + artifacts);
process.env.JUSCITE_DATA_DIR = root; process.env.JUSCITE_DOCS_DB = join(root, 'docs.db');
const store = {}, bus = new EventBus(store);
const syntheticSecrets = new Map();
const host = new DshPluginHost({ dataDir: root, store, bus, gate: new ApprovalGate(store, bus), userInputGate: new UserInputGate(), approvalPolicy: 'auto', keychain: {get:async k=>syntheticSecrets.get(k)??null,set:async(k,v)=>{syntheticSecrets.set(k,v)},delete:async k=>{syntheticSecrets.delete(k)}} });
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
        headers: { ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}), ...(body.length ? { 'content-type': 'application/json' } : {}) },
        ...(body.length ? { body } : {}) })));
    }
    if (url.pathname === '/fixture-settings') return sendJson(res,200,{configured:existsSync(join(root,'access-protection/account.json'))});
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
    import {AccessBoundary} from '${renderer}/components/AccessBoundary.tsx';
    import {installRuntimeAccess} from '${renderer}/agent/runtime-request.ts';
    import {SettingsView} from '${renderer}/components/SettingsView.tsx';
    import {coerceRendererSettings} from '${renderer}/components/settings-utils.ts';
    import {SlotOutlet} from '${renderer}/slots/SlotOutlet.tsx';
    import {registerSlot} from '${renderer}/slots/slot-registry.ts';
    let settings=coerceRendererSettings({locale:'zh',theme:'light'});
    installRuntimeAccess();
    window.dsGui={getSettings:async()=>({...settings,accessProtectionConfigured:(await(await fetch('/fixture-settings')).json()).configured}),setSettings:async(patch)=>settings={...settings,...patch},getLogPath:async()=>'',
      runtimeRequest:async(path,method,body)=>{const r=await fetch(path,{method,body,headers:body?{'content-type':'application/json'}:{}});return{ok:r.ok,status:r.status,body:await r.text()}}};
    window.__ModuleLoader__={load:({factory})=>factory((id)=>{if(id==='react')return React;if(id==='react/jsx-runtime')return ReactJsx;if(id==='qrcode.react')return{QRCodeSVG};if(id==='juscite/pdf-preview')return ()=>null;throw Error(id)}).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'profile-fixture',decl,component)},effect:(fn)=>fn()})};
    function Harness(){return <div style={{height:'100%',display:'flex',flexDirection:'column'}}><aside data-profile-identity><SlotOutlet slot="sidebar.identity"/></aside><AccessBoundary><SettingsView/></AccessBoundary></div>}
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
  await page.getByRole('tab', {name:'我的资料',exact:true}).click();
  await page.getByRole('button', {name:'设置访问保护',exact:true}).waitFor();
  check('same-profile-tab', 'profile and safety cards share the existing settings page', await page.locator('[data-professional-profile] [data-access-panel]').count()===1);
  await page.getByRole('button', {name:'设置访问保护',exact:true}).click();
  await page.getByLabel('用户名（3–32位字母、数字或 . _ -）',{exact:true}).fill('synthetic-ui');
  await page.getByLabel('密码（至少8位）',{exact:true}).fill('synthetic-ui-password');
  await page.getByLabel('再次输入密码',{exact:true}).fill('synthetic-ui-password');
  await page.getByRole('button',{name:'提交',exact:true}).click();
  const codes=page.getByLabel('一次性恢复码',{exact:true}); await codes.waitFor();
  const values=(await codes.inputValue()).trim().split('\n');
  check('setup', 'setup logs in and displays eight distinct one-time recovery codes', values.length===8&&new Set(values).size===8);
  await page.getByRole('button',{name:'已保存恢复码',exact:true}).click();
  await page.getByRole('button',{name:'退出登录',exact:true}).click();
  await page.getByRole('heading',{name:'Juscite 访问保护',exact:true}).waitFor();
  await page.getByLabel('登录用户名',{exact:true}).waitFor();
  check('lock', 'real shell boundary hides the workbench after logout', await page.getByLabel('登录用户名',{exact:true}).count()===1);
  await page.getByLabel('登录用户名',{exact:true}).fill('synthetic-ui'); await page.getByLabel('登录密码',{exact:true}).fill('synthetic-ui-password');
  await page.getByRole('button',{name:'提交',exact:true}).click();
  await page.getByRole('tab',{name:'我的资料',exact:true}).waitFor(); await page.getByRole('tab',{name:'我的资料',exact:true}).click();
  await page.getByRole('button',{name:'账户与安全',exact:true}).waitFor();
  check('login-ui', 'login returns to the existing settings route', await page.getByRole('button',{name:'账户与安全',exact:true}).count()===1);
  await page.evaluate(()=>{window.__stepUpRun=window.jusciteRuntimeRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/recovery-policy','POST',JSON.stringify({policy:'offline'}));});
  let stepDialog=page.getByRole('dialog',{name:'重新验证身份',exact:true}); await stepDialog.waitFor(); await stepDialog.getByRole('button',{name:'取消',exact:true}).click();
  const cancelled=await page.evaluate(async()=>await window.__stepUpRun);
  check('step-up-cancel', 'cancelling the generic re-verification leaves the protected operation unexecuted', cancelled.status===403);
  await page.evaluate(()=>{window.__stepUpRun=window.jusciteRuntimeRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/recovery-policy','POST',JSON.stringify({policy:'offline'}));});
  stepDialog=page.getByRole('dialog',{name:'重新验证身份',exact:true}); await stepDialog.getByLabel('当前密码（重新验证）',{exact:true}).fill('synthetic-ui-password');
  await stepDialog.getByRole('button',{name:'提交',exact:true}).click(); const resumed=await page.evaluate(async()=>await window.__stepUpRun);
  check('step-up-resume', 'generic dialog verifies with the owner before retrying the original operation', resumed.ok===true);
  await page.getByRole('button',{name:'账户与安全',exact:true}).click();
  let dialog=page.getByRole('dialog',{name:'账户与安全',exact:true});
  check('six-tabs', 'account dialog has all six functional tabs (P14-W01 adds the SMS second-factor tab)', await dialog.getByRole('tab').count()===6);
  await dialog.getByRole('tab',{name:'用户名',exact:true}).click();
  await dialog.getByLabel('新用户名',{exact:true}).fill('synthetic-renamed');
  await dialog.getByLabel('当前密码（重新验证）',{exact:true}).fill('synthetic-ui-password'); await dialog.getByRole('button',{name:'提交',exact:true}).click();
  await page.getByText(/当前账户：synthetic-renamed/).waitFor();
  check('username', 'username change persists from the real dialog', true);
  await page.getByRole('button',{name:'账户与安全',exact:true}).click(); dialog=page.getByRole('dialog',{name:'账户与安全',exact:true});
  await dialog.getByRole('tab',{name:'登录口令',exact:true}).click();
  await dialog.getByLabel('当前密码（重新验证）',{exact:true}).fill('synthetic-ui-password');
  await dialog.getByLabel('新密码（至少8位）',{exact:true}).fill('synthetic-ui-password-2'); await dialog.getByLabel('确认新密码',{exact:true}).fill('synthetic-ui-password-2');
  await dialog.getByRole('button',{name:'提交',exact:true}).click(); await dialog.waitFor({state:'hidden'});
  check('password', 'password form completes without logging out its own session', await page.getByRole('button',{name:'账户与安全',exact:true}).count()===1);
  await page.getByRole('button',{name:'账户与安全',exact:true}).click(); dialog=page.getByRole('dialog',{name:'账户与安全',exact:true});
  await dialog.getByRole('tab',{name:'密保找回',exact:true}).click();
  for(let i=1;i<=3;i++){await dialog.getByLabel('密保问题'+i,{exact:true}).fill('合成问题'+i);await dialog.getByLabel('密保答案'+i,{exact:true}).fill('Synthetic Answer '+i)}
  await dialog.getByLabel('当前密码（重新验证）',{exact:true}).fill('synthetic-ui-password-2'); await dialog.getByRole('button',{name:'提交',exact:true}).click(); await dialog.waitFor({state:'hidden'});
  check('questions', 'three-question form saves through the owning service', !readFileSync(join(root,'access-protection/account.json'),'utf8').toLowerCase().includes('synthetic answer'));
  await page.getByRole('button',{name:'账户与安全',exact:true}).click(); dialog=page.getByRole('dialog',{name:'账户与安全',exact:true});
  await dialog.getByRole('tab',{name:'找回策略',exact:true}).click(); await dialog.getByLabel('找回要求',{exact:true}).selectOption('questions-recovery-code');
  await dialog.getByLabel('当前密码（重新验证）',{exact:true}).fill('synthetic-ui-password-2'); await dialog.getByRole('button',{name:'提交',exact:true}).click(); await dialog.waitFor({state:'hidden'});
  check('policy-step-up', 'policy form performs the required real step-up', JSON.parse(readFileSync(join(root,'access-protection/account.json'),'utf8')).recoveryPolicy==='questions-recovery-code');
  await page.getByRole('button',{name:'账户与安全',exact:true}).click(); dialog=page.getByRole('dialog',{name:'账户与安全',exact:true});
  await dialog.getByRole('tab',{name:'二次验证',exact:true}).click(); await dialog.getByRole('button',{name:'开启二次验证',exact:true}).click();
  await dialog.getByText(/^手工绑定密钥：/).waitFor();
  check('qr-local', 'local standard QR is rendered without sending the secret to a web service', await dialog.locator('svg').count()===1);
  const secret=(await dialog.getByText(/^手工绑定密钥：/).innerText()).split('：')[1];
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits=[...secret].map(c=>alphabet.indexOf(c).toString(2).padStart(5,'0')).join('');
  const key=Buffer.from((bits.match(/.{8}/g)||[]).map(x=>parseInt(x,2))),counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const digest=createHmac('sha1',key).update(counter).digest(), offset=digest.at(-1)&15;
  const code=String((digest.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
  await dialog.getByLabel('绑定验证码',{exact:true}).fill(code); await dialog.getByRole('button',{name:'确认绑定',exact:true}).click(); await dialog.waitFor({state:'hidden'});
  check('totp-bind', 'QR binding accepts an independently generated current RFC6238 code', JSON.parse(readFileSync(join(root,'access-protection/account.json'),'utf8')).totpEnabled===true);
  check('secret-storage', 'TOTP secret stays out of the account file', !readFileSync(join(root,'access-protection/account.json'),'utf8').includes(secret));
  await page.getByRole('button',{name:'账户与安全',exact:true}).click();dialog=page.getByRole('dialog',{name:'账户与安全',exact:true});await dialog.getByRole('tab',{name:'二次验证',exact:true}).click();
  await page.screenshot({ path: join(artifacts, 'access-light.png'), fullPage: true });
  await page.evaluate(() => { document.documentElement.classList.add('dark'); document.documentElement.dataset.theme = 'dark'; document.documentElement.style.colorScheme = 'dark'; });
  await page.screenshot({ path: join(artifacts, 'access-dark.png'), fullPage: true });
  await page.setViewportSize({ width: 860, height: 720 }); await page.screenshot({ path: join(artifacts, 'access-narrow.png'), fullPage: true });
  check('render-errors', 'actual settings and plugin have no uncaught renderer error', errors.length === 0, errors.join(';'));
} catch (error) {
  if (page) { await page.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true }); writeFileSync(join(artifacts, 'failure.html'), await page.content()); }
  throw error;
} finally {
  await browser?.close(); server.closeAllConnections(); if (server.listening) await new Promise((r) => server.close(r)); await host.disposeAllAsync();
  syntheticSecrets.clear();
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep + 'juscite-136-ui-')); rmSync(root, { recursive: true, force: true });
}
process.exitCode = finish('PROBE-136-UI');
