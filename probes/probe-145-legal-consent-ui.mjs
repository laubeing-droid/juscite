#!/usr/bin/env node
/** Real startup consent boundary + permanent legal page + native SettingsStore.
 * Approved publications and all desktop/IPC transport are explicit synthetic fixtures.
 * The product publication was explicitly approved; browser profiles remain synthetic.
 */
// @cat: 视觉
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const repo = fileURLToPath(new URL('..', import.meta.url)), self = fileURLToPath(import.meta.url), shell = join(repo, 'shell-source')
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-145-consent-')), cache = join(process.env.LOCALAPPDATA, 'ms-playwright')
  const { chromium } = createRequire(join(repo, '../.tools/package.json'))('playwright-core')
  const executable = existsSync(chromium.executablePath()) ? chromium.executablePath() : readdirSync(cache).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1))).map(name => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync)
  assert.ok(executable)
  const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
  Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), DSH_HOME: join(root, 'dsh'), JUSCITE_DATA_DIR: join(root, 'data'), JUSCITE_SKIP_LOCAL_ENV: '1', JUSCITE_TEST_BROWSER: executable })
  try { const result = spawnSync(process.execPath, [self, '--worker', root], { env, windowsHide: true, stdio: 'inherit', timeout: 120000 }); if (result.error) throw result.error; process.exitCode = result.status ?? 1 } finally { assert.equal(dirname(resolve(root)), resolve(tmpdir())); rmSync(root, { recursive: true, force: true, maxRetries: 10 }) }
} else {
  const root = process.argv[3], require = createRequire(join(shell, 'package.json')), { build, buildSync } = require('esbuild'), { chromium } = createRequire(join(repo, '../.tools/package.json'))('playwright-core')
  const { makeChecks } = await import('./rig.mjs'), { check, finish } = makeChecks()
  mkdirSync(join(repo, 'probes/out'), { recursive: true }); const artifacts = mkdtempSync(join(repo, 'probes/out/p145-consent-')); console.log('ARTIFACTS=' + artifacts)
  let browser, server, failSave = false, failRead = false, partialAudit = false, writes = 0, oldLoad = Module._load
  try {
    buildSync({ entryPoints: [join(shell, 'src/main/settings.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['electron'], outfile: join(root, 'settings.cjs'), logLevel: 'error' })
    Module._load = function (name, parent, main) { return name === 'electron' ? { app: { getPath: () => root }, safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => value.toString() } } : oldLoad.call(this, name, parent, main) }
    const { SettingsStore } = require(join(root, 'settings.cjs')); Module._load = oldLoad
    let store = new SettingsStore(root)
    const cssDir = join(shell, 'out/renderer/assets'), css = readdirSync(cssDir).filter(name => name.endsWith('.css')).map(name => readFileSync(join(cssDir, name), 'utf8')).join('\n')
    server = createServer(async (request, response) => {
      try {
        const url = new URL(request.url, 'http://127.0.0.1'), send = value => { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(value)) }
        if (url.pathname === '/settings') {
          if ((request.method === 'POST' && failSave) || (request.method === 'GET' && failRead)) { response.statusCode = 503; return send({ error: request.method === 'POST' ? 'synthetic_consent_write_failed' : 'synthetic_consent_read_failed' }) }
          if (request.method === 'POST') { let body = ''; for await (const chunk of request) body += chunk; store.patch(JSON.parse(body)); writes++ }
          return send({ ...store.get(), ...(request.method === 'POST' && partialAudit ? { nativeAudit: { recorded: false, code: 'synthetic_consent_audit_offline' } } : {}) })
        }
        if (url.pathname === '/entry.js') { response.setHeader('content-type', 'text/javascript'); return response.end(readFileSync(join(artifacts, 'entry.js'))) }
        if (url.pathname === '/theme.css') { response.setHeader('content-type', 'text/css'); return response.end(css) }
        response.setHeader('content-type', 'text/html;charset=utf-8'); response.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/entry.js"></script>')
      } catch (error) { response.statusCode = 500; response.end(error.message) }
    })
    await new Promise(done => server.listen(0, '127.0.0.1', done)); const origin = 'http://127.0.0.1:' + server.address().port, renderer = join(shell, 'src/renderer/src').replaceAll('\\', '/')
    await build({ stdin: { resolveDir: shell, loader: 'tsx', contents: `import React,{useState,useEffect}from'react';import{createRoot}from'react-dom/client';import{LegalConsentBoundary,LegalSettingsSection}from'${renderer}/components/settings-section-legal.tsx';import{LEGAL_PUBLICATION}from'${join(shell, 'src/shared/legal-documents.ts').replaceAll('\\', '/')}';
      const call=async(value)=>{const r=await fetch('/settings',{method:value===undefined?'GET':'POST',body:value===undefined?undefined:JSON.stringify(value)}),data=await r.json();if(!r.ok)throw Error(data.error);return data};window.dsGui={getSettings:()=>call(),setSettings:call,getAppVersion:async()=>'synthetic-consent',getBundledNotices:async()=>({text:'synthetic',source:'fixture'})};
      const query=new URLSearchParams(location.search),publication=query.has('approved')?{status:'approved',version:query.get('version')||'synthetic-approved-1',sections:[{title:'产品性质与专业边界',body:'合成协议全文：仅作首次确认机制测试，绝非获法务批准的产品条款。',kind:'normal'}],disclaimerSections:[{title:'合成免责条款',body:'合成免责声明全文：不生成法律或责任豁免结论。',kind:'normal'}],privacyText:'合成隐私说明全文。'}:LEGAL_PUBLICATION;
      function Business(){const[form,setForm]=useState(null),[error,setError]=useState('');useEffect(()=>{void call().then(setForm).catch(error=>setError(error.message))},[]);return error?<main data-business><p role="alert">{error}</p></main>:form?<main data-business><h1>合成正常作业入口</h1><LegalSettingsSection publication={publication} ctx={{form,update:value=>{void call(value).then(setForm)},saveModelSettings:async(value,reconnect)=>{if(reconnect)throw Error('unexpected reconnect');const saved=await call(value);setForm(saved);return saved}}}/></main>:null}createRoot(document.getElementById('root')).render(<LegalConsentBoundary publication={publication}><Business/></LegalConsentBoundary>);` }, bundle: true, outfile: join(artifacts, 'entry.js'), format: 'iife', platform: 'browser', jsx: 'automatic', alias: { '@shared': join(shell, 'src/shared') }, nodePaths: [join(shell, 'node_modules')], logLevel: 'error' })
    browser = await chromium.launch({ headless: true, executablePath: process.env.JUSCITE_TEST_BROWSER }); const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } }), errors = []; page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(10000)
    const dialog = () => page.getByRole('dialog', { name: '当前版本用户协议与免责' }), approved = version => origin + '/?approved=1&version=' + version
    const accept = async () => { await page.getByLabel('同意当前版本协议', { exact: true }).check(); await page.getByRole('button', { name: '同意并保存', exact: true }).click() }
    await page.goto(origin); await dialog().waitFor()
    check('production-approved', 'approved product texts require explicit first-start acceptance without manufacturing a record', store.get().legalConsent === null && writes === 0 && (await dialog().innerText()).includes('2026-12-06.1') && (await dialog().innerText()).includes('本机数据与联网处理'))
    await accept(); await page.locator('[data-business]').waitFor()
    const actualConsent = new SettingsStore(root).get().legalConsent
    check('production-persistence', 'the product version persists only after explicit acceptance', actualConsent?.kind === 'accepted' && actualConsent.version === '2026-12-06.1' && Number.isFinite(Date.parse(actualConsent.acceptedAt)))
    store = new SettingsStore(root); await page.reload(); await page.locator('[data-business]').waitFor()
    check('production-restart', 'actual approved same-version acceptance survives native reopening without another prompt', await dialog().count() === 0 && store.get().legalConsent.acceptedAt === actualConsent.acceptedAt)
    // Independent synthetic publications below retain the original zero-write baseline.
    store.patch({ legalConsent: null }); writes = 0
    await page.goto(approved('synthetic-approved-1')); await dialog().waitFor()
    check('first-start', 'synthetic approved first start shows full texts and an unchecked explicit choice', !(await page.getByLabel('同意当前版本协议').isChecked()) && (await dialog().innerText()).includes('合成免责声明全文') && await page.getByRole('button', { name: '同意并保存' }).isDisabled())
    await page.waitForFunction(() => document.activeElement?.tagName === 'H2'); await page.keyboard.press('Shift+Tab'); const lastFocused = await page.getByRole('button', { name: '暂不确认', exact: true }).evaluate(node => node === document.activeElement); await page.keyboard.press('Tab')
    check('keyboard-cycle', 'keyboard focus cycles within the current confirmation panel', lastFocused && await page.getByLabel('同意当前版本协议').evaluate(node => node === document.activeElement))
    await page.getByRole('button', { name: '暂不确认', exact: true }).click(); await page.locator('[data-business]').waitFor()
    check('defer-no-write', 'deferring writes no consent or timestamp', store.get().legalConsent === null && writes === 0)
    await page.reload(); await dialog().waitFor(); check('deferred-restart', 'fresh startup after deferral prompts again', await dialog().count() === 1 && store.get().legalConsent === null)
    failSave = true; await accept(); await page.getByRole('alert').filter({ hasText: 'synthetic_consent_write_failed' }).waitFor()
    check('write-failure', 'failed native write remains visible and cannot dismiss or fabricate acceptance', await dialog().count() === 1 && store.get().legalConsent === null && writes === 0)
    failSave = false; await page.getByRole('button', { name: '同意并保存', exact: true }).click(); await page.locator('[data-business]').waitFor(); const v1 = new SettingsStore(root).get().legalConsent
    check('explicit-persistence', 'explicit action persists actual version timestamp and accepted kind through native owner', v1?.kind === 'accepted' && v1.version === 'synthetic-approved-1' && Number.isFinite(Date.parse(v1.acceptedAt)) && writes === 1)
    store = new SettingsStore(root); await page.reload(); await page.locator('[data-business]').waitFor()
    check('same-version-restart', 'new native reader and full browser restart do not repeat accepted same-version prompt', await dialog().count() === 0 && (await page.locator('[data-business]').innerText()).includes('已同意此版本协议'))
    await page.getByRole('tab', { name: '免责声明', exact: true }).click()
    check('permanent-text', 'the normal permanent settings page still exposes the complete same-version disclaimer', (await page.getByText('合成免责声明全文：不生成法律或责任豁免结论。', { exact: true }).innerText()).length > 0)
    await page.goto(approved('synthetic-approved-2')); await dialog().waitFor()
    check('version-upgrade', 'new publication prompts while preserving the actual previous record', store.get().legalConsent.version === 'synthetic-approved-1' && store.get().legalConsent.acceptedAt === v1.acceptedAt)
    await page.getByRole('button', { name: '暂不确认', exact: true }).click(); await page.locator('[data-business]').waitFor(); await accept(); await page.getByText('已同意此版本协议', { exact: false }).waitFor()
    check('settings-immediate-save', 'permanent settings page explicitly persists new version through existing immediate save action', new SettingsStore(root).get().legalConsent.version === 'synthetic-approved-2' && writes === 2)
    store.patch({ legalConsent: { version: 'synthetic-approved-3', acceptedAt: v1.acceptedAt, kind: 'draft-read' } }); await page.goto(approved('synthetic-approved-3')); await dialog().waitFor()
    check('draft-not-promoted', 'matching draft reading never counts as formal acceptance', store.get().legalConsent.kind === 'draft-read' && await dialog().count() === 1)
    partialAudit = true; await accept(); await page.locator('[data-business]').waitFor(); await page.getByRole('status').filter({ hasText: '审计记录未写入' }).waitFor()
    check('audit-partial', 'persisted consent and unavailable audit are reported separately', store.get().legalConsent.kind === 'accepted' && store.get().legalConsent.version === 'synthetic-approved-3')
    await page.screenshot({ path: join(artifacts, 'synthetic-approved-partial.png'), fullPage: true })
    partialAudit = false; failRead = true; await page.reload(); await page.getByRole('alert').filter({ hasText: 'synthetic_consent_read_failed' }).waitFor()
    check('read-failure', 'unreadable existing consent is explicit rather than assumed accepted', await dialog().count() === 1 && await page.getByLabel('同意当前版本协议').count() === 0)
    await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'hidden' })
    check('read-error-escape', 'an unreadable record still permits keyboard deferral without changing the saved version', store.get().legalConsent.version === 'synthetic-approved-3' && writes === 3)
    await page.reload(); await page.getByRole('alert').filter({ hasText: 'synthetic_consent_read_failed' }).waitFor()
    failRead = false; await page.getByRole('button', { name: '重试读取' }).click(); await page.locator('[data-business]').waitFor()
    check('read-retry', 'native read retry recognizes the previously persisted acceptance without writing again', writes === 3 && await dialog().count() === 0)
    await page.goto(approved('synthetic-approved-4')); await dialog().waitFor(); await page.keyboard.press('Escape'); await page.locator('[data-business]').waitFor()
    check('escape-no-write', 'keyboard deferral leaves the previous accepted version unchanged', store.get().legalConsent.version === 'synthetic-approved-3' && writes === 3)
    check('renderer', 'actual consent components have no unhandled renderer failure', errors.length === 0, errors.join(';'))
  } finally { Module._load = oldLoad; await browser?.close(); server?.closeAllConnections(); if (server?.listening) await new Promise(done => server.close(done)) }
  process.exitCode = finish('PROBE-145-LEGAL-CONSENT-UI')
}
