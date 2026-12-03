#!/usr/bin/env node
/** Actual task P client and owning task SQL routes; synthetic browser/IPC fixture only. */
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
const REPO = fileURLToPath(new URL('..', import.meta.url)), SELF = fileURLToPath(import.meta.url)
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-169-ui-'))
  mkdirSync(join(root, 'roaming')); mkdirSync(join(root, 'local'))
  let status = 1
  try {
    const env = Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT'].filter(key => process.env[key]).map(key => [key, process.env[key]]))
    Object.assign(env, { HOME: root, USERPROFILE: root, APPDATA: join(root, 'roaming'), LOCALAPPDATA: join(root, 'local'), JUSCITE_DATA_DIR: join(root, 'own-data'), JUSCITE_RUNTIME_TOKEN: 'synthetic', JUSCITE_SKIP_LOCAL_ENV: '1',
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || join(process.env.LOCALAPPDATA, 'ms-playwright') })
    status = spawnSync(process.execPath, [SELF, '--worker', root], { env, windowsHide: true, stdio: 'inherit', timeout: 180000 }).status ?? 1
  } finally {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('juscite-169-ui-')) throw Error('probe_root_invalid')
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
  process.exit(status)
}
const root = process.argv[3]
const { mountTasksFace } = await import('../plugins/dsh-engine/butler/tasks.js')
const { createNotificationService, notificationToday } = await import('../plugins/dsh-engine/butler/notifications.js')
const registrations = new Map(), disposers = [], config = { tasksDbPath: join(root, 'tasks.db'), baseUrl: '' }
const ctx = { effect(setup) { const close = setup(); if (typeof close === 'function') disposers.push(close) }, connection: { fetch: { register(route) { registrations.set(route.path, route); return () => registrations.delete(route.path) } } } }
const { svc, db } = mountTasksFace(ctx, config)
const notices = createNotificationService(db), today = notificationToday()
const derived = svc.derive({ title: '合成委托手续', caseId: 'case-a', due: today, origin: { kind: 'lead-action', id: 'lead-a', action: 'retainer' } }).task
const cases = [{ id: 'case-a', title: '合成甲案', caseNo: '合成A' }, { id: 'case-b', title: '合成乙案', caseNo: '合成B' }]
const artifacts = join(REPO, '.local/data-recovery'); mkdirSync(artifacts, { recursive: true })
const requireShell = createRequire(join(REPO, 'shell-source/package.json')), esbuild = requireShell('esbuild')
const bootstrap = String.raw`
import React from 'react';import{createRoot}from'react-dom/client';const slots=[];
const ctx={slots:{register(meta,component){slots.push({...meta,component})}},effect(setup){setup()}};
window.dsGui={async runtimeRequest(path,method='GET',body){const response=await fetch(path,{method,headers:{'content-type':'application/json'},...(body?{body}:{})});return{ok:response.ok,status:response.status,body:await response.text()}}};
window.__ModuleLoader__={load(bundle){bundle.factory(id=>{if(id==='react')return React;throw Error('unknown-fixture-module')}).apply(ctx);const task=slots.find(row=>row.key==='butler-tasks'),bell=slots.find(row=>row.id==='butler-notification-bell');function App(){const[view,setView]=React.useState('tasks'),[target,setTarget]=React.useState(null),[source,setSource]=React.useState(null);const props={navigationTarget:target,onNavigateApplication(id,value){if(id!=='case-leads'&&id!=='juscite-cases-workbench')return false;setSource({id,value});setView('source');return true}};return React.createElement(React.Fragment,null,React.createElement('header',{className:'fixture-header'},React.createElement('strong',null,'合成工作台'),bell.component(props)),React.createElement('aside',null,React.createElement('p',null,'办案作业'),React.createElement('button',{onClick(){setView('tasks');setTarget(null)}},'待办事项'),React.createElement('button',{onClick(){setTarget(window.__derivedTarget);setView('tasks')}},'定位派生任务')),React.createElement('main',null,view==='tasks'?task.component(props):React.createElement('section',null,React.createElement('h1',null,'合成来源定位'),React.createElement('p',{id:'source-target'},source.id+':'+source.value.sourceId+':'+source.value.caseId))));}createRoot(document.getElementById('root')).render(React.createElement(App))}};
`
const bundled = await esbuild.build({ stdin: { contents: bootstrap, resolveDir: join(REPO, 'shell-source'), loader: 'js' }, bundle: true, platform: 'browser', format: 'iife', write: false, define: { 'process.env.NODE_ENV': '"development"' } })
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--ds-text:#202124;--ds-text-muted:#666;--ds-border:#ddd;--ds-border-muted:#eee;--ds-surface-card:#fff;--ds-surface-elevated:#fff;--ds-surface-hover:#f1f2f3;--ds-accent:#2f6a93;--ds-accent-soft:#e8f1f7;--ds-danger:#bd3232}*{box-sizing:border-box}body{margin:0;background:#f6f6f6;font:14px MiSans,'Microsoft YaHei',sans-serif}.fixture-header{height:52px;background:white;border-bottom:1px solid #ddd;display:flex;align-items:center;justify-content:space-between;padding:0 18px}aside{float:left;width:170px;padding:18px}aside button{display:block;margin:10px 0}main{margin-left:170px}main>section{padding:24px}@media(max-width:640px){aside{float:none;width:auto;display:flex;align-items:center;gap:12px;padding:8px 16px}main{margin-left:0}main>section{padding:16px}}</style><div id="root"></div><script>window.__derivedTarget=${JSON.stringify({ sourceId: derived.id, caseId: 'case-a' })}</script><script src="/fixture.js"></script><script src="/client.js"></script></html>`
let origin, denyWrite = false, failRead = false
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, origin)
    if (url.pathname === '/') { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'juscite_access=synthetic-ui-session; HttpOnly; SameSite=Strict; Path=/' }); response.end(html); return }
    if (url.pathname === '/fixture.js' || url.pathname === '/client.js') { response.setHeader('content-type', 'text/javascript'); response.end(url.pathname === '/fixture.js' ? bundled.outputFiles[0].text : readFileSync(join(REPO, 'plugins/dsh-engine/butler/client/butler-client.js'))); return }
    let raw = ''; for await (const chunk of request) raw += chunk
    const input = raw ? JSON.parse(raw) : {}
    let value, status = 200
    if (url.pathname === '/__fixture/control') { if (input.denyWrite !== undefined) denyWrite = !!input.denyWrite; if (input.failRead !== undefined) failRead = !!input.failRead; value = { ok: true } }
    else if (url.pathname === '/__fixture/state') value = { today, tasks: db.prepare('SELECT * FROM tasks ORDER BY title').all(), notifications: notices.list() }
    else if (url.pathname.endsWith('/juscite-cases/workbench/cases')) value = { cases }
    else if (url.pathname.endsWith('/juscite-data-provider/cases')) { const item = cases.find(row => row.id === url.searchParams.get('id')); status = item ? 200 : 404; value = { case: item } }
    else if (url.pathname.includes('/notifications')) { notices.refreshTodos(); value = url.pathname.endsWith('/read') ? notices.markRead(input) : { ...notices.list(Object.fromEntries(url.searchParams)), sourceStatus: { todo: { state: 'available' } } } }
    else {
      if (failRead && url.pathname.endsWith('/tasks/board')) { status = 503; value = { message: '合成列表读取暂不可用' } }
      else if (denyWrite && request.method === 'POST') { status = 403; value = { code: 'synthetic_permission_denied', message: '合成权限拒绝，未写入待办' } }
      else {
        const route = registrations.get(url.pathname.replace('/v1/dsh/plugin-api', ''))
        if (!route) { status = 404; value = { message: 'synthetic route unavailable' } }
        else { const reply = await route.fetch(new Request(origin + request.url, { method: request.method, headers: request.headers, ...(raw ? { body: raw } : {}) })); status = reply.status; value = await reply.json() }
      }
    }
    response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value))
  } catch { response.writeHead(500); response.end('{"message":"synthetic fixture failed"}') }
})
let status = 1
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); origin = 'http://127.0.0.1:' + server.address().port; config.baseUrl = origin
  const child = spawn('py', ['-3', join(REPO, 'probes/probe-169-tasks-browser.py'), origin, artifacts], { windowsHide: true, stdio: 'inherit', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  const [code] = await once(child, 'exit'); status = code ?? 1
} finally {
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
  for (const close of disposers.reverse()) close()
}
console.log('SCOPE actual task client/SQL routes with local IPC fixture; native candidate and real case owner navigation remain NOT_RUN')
process.exitCode = status
