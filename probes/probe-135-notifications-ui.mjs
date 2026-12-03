#!/usr/bin/env node
/** Actual P client + SQLite backend in an isolated browser fixture; no native IPC claim. */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openTasksBoardDatabase } from '../plugins/dsh-engine/butler/tasks.js'
import { createNotificationService, notificationToday } from '../plugins/dsh-engine/butler/notifications.js'

const repo = fileURLToPath(new URL('..', import.meta.url)), root = mkdtempSync(join(tmpdir(), 'juscite-135-browser-'))
const artifacts = join(repo, '.local/data-recovery'); mkdirSync(artifacts, { recursive: true })
const db = openTasksBoardDatabase(join(root, 'tasks.db')), notifications = createNotificationService(db)
const today = notificationToday(), sources = [], titles = { deadline:'合成期限',hearing:'合成开庭',intake:'合成材料',lead:'合成案源',advance:'合成垫付款',mail:'合成邮件（不可用来源定位）' }
for(let i=1;i<=102;i++){
  const id='task'+String(i).padStart(3,'0'),title='合成待办 '+String(i).padStart(3,'0')
  db.prepare("INSERT INTO tasks(id,title,status,due,case_id,source,created_at,updated_at) VALUES(?,?,'queued',?,'synthetic-case','manual',1,1)").run(id,title,today)
  sources.push({kind:'todo',title,detail:today,route:'butler-tasks',target:{sourceId:id,caseId:'synthetic-case'}})
}
for(const[kind,title]of Object.entries(titles))sources.push({kind,title,detail:today,route:kind==='mail'?'missing-page':'synthetic-'+kind,target:{sourceId:kind+'1',caseId:null}})
notifications.refresh(sources)
let refreshes=0, failRefresh=false
const require=createRequire(join(repo,'shell-source/package.json')), esbuild=require('esbuild')
const bootstrap=`
import React from 'react';import{createRoot}from'react-dom/client';
const entries=[];let root;const disposers=[];
window.dsGui={runtimeRequest:async(path,method,body)=>{const r=await fetch(path,{method,headers:{'content-type':'application/json'},...(body===undefined?{}:{body})});return{ok:r.ok,status:r.status,body:await r.text()}}};
window.__ModuleLoader__={load({factory}){const plugin=factory(name=>{if(name==='react')return React;throw Error('unexpected fixture import')});plugin.apply({effect(fn){disposers.push(fn())},slots:{register(decl,component){entries.push({decl,component});return()=>{}}}});window.fixtureDeclarations=entries.map(e=>e.decl);root=createRoot(document.getElementById('root'));root.render(React.createElement(Fixture));}};
function Fixture(){const[view,setView]=React.useState('home'),[selected,setSelected]=React.useState(null);const toolbar=entries.find(e=>e.decl.name==='application.toolbar'),page=entries.find(e=>e.decl.name==='sidebar.pages');const navigate=(id,target)=>{if(!['butler-tasks',...['deadline','hearing','intake','lead','advance'].map(k=>'synthetic-'+k),'case-mail'].includes(id))return false;window.fixtureNavigation={id,target};setSelected({id,target});setView('source');return true};const props={onNavigateApplication:navigate};return React.createElement(React.Fragment,null,React.createElement('header',{className:'fixture-header'},React.createElement('strong',null,'合成工作台'),toolbar.component(props)),React.createElement('aside',null,React.createElement('button',{onClick:()=>setView('reminders')},'主动服务 / 提醒中心')),React.createElement('main',null,view==='reminders'?page.component(props):view==='source'?React.createElement('section',null,React.createElement('h1',null,'合成来源定位'),React.createElement('p',{id:'selected-source'},selected.id+':'+selected.target.sourceId)):React.createElement('section',null,React.createElement('h1',null,'合成案件工作区'),React.createElement('p',null,'这是隔离浏览器夹具；业务来源均为合成数据。'))));}
`
const bundled=await esbuild.build({stdin:{contents:bootstrap,resolveDir:join(repo,'shell-source'),loader:'js'},bundle:true,platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'}})
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>合成提醒测试</title><style>:root{--ds-text:#202124;--ds-text-muted:#666;--ds-border:#ddd;--ds-border-muted:#e8e8e8;--ds-surface-card:#fff;--ds-surface-elevated:#fff;--ds-surface-hover:#f1f2f3;--ds-accent:#2f6a93;--ds-accent-soft:#e8f1f7;--ds-danger:#bd3232}*{box-sizing:border-box}body{margin:0;background:#f6f6f6;font:14px MiSans,'Microsoft YaHei',sans-serif}.fixture-header{height:52px;background:white;border-bottom:1px solid #ddd;display:flex;align-items:center;justify-content:space-between;padding:0 18px}aside{padding:16px;float:left;width:180px}aside button{padding:10px}main{padding:24px;margin-left:180px}main h1{font-size:20px}@media(max-width:540px){aside{float:none;width:auto}main{margin-left:0;padding:16px}}</style><div id="root"></div><script src="/fixture.js"></script><script src="/client.js"></script></html>`
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1')
    if(url.pathname==='/'){res.setHeader('content-type','text/html;charset=utf-8');res.end(html);return}
    if(url.pathname==='/fixture.js'){res.setHeader('content-type','text/javascript');res.end(bundled.outputFiles[0].text);return}
    if(url.pathname==='/client.js'){res.setHeader('content-type','text/javascript');res.end(readFileSync(join(repo,'plugins/dsh-engine/butler/client/butler-client.js')));return}
    let body='';for await(const part of req)body+=part
    const input=body?JSON.parse(body):{}
    let value,status=200
    if(url.pathname==='/__fixture/control'){if(input.failRefresh!==undefined)failRefresh=input.failRefresh;if(input.addMail){sources.push({kind:'mail',title:'轮询新增合成邮件',detail:today,route:'case-mail',target:{sourceId:'polled-mail',caseId:null}})}value={ok:true}}
    else if(url.pathname==='/__fixture/state')value={refreshes,task:db.prepare('SELECT * FROM tasks WHERE id=?').get(url.searchParams.get('id')||'task001')}
    else if(url.pathname.endsWith('/notifications/refresh')){refreshes++;if(failRefresh){status=503;value={ok:false,error:'合成刷新暂不可用，请重试'}}else{notifications.refresh(sources);value={...notifications.list(),available:{todo:true,deadline:true,hearing:true,intake:false,lead:true,advance:true,mail:true},sourceStatus:{todo:{state:'available'},deadline:{state:'available'},hearing:{state:'available'},intake:{state:'not_implemented'},lead:{state:'available'},advance:{state:'available',completeness:'PARTIAL',partial:{missing_due_on:2,missing_paid_on:1}},mail:{state:'available'}}}}}
    else if(url.pathname.endsWith('/notifications/read'))value=notifications.markRead(input)
    else if(url.pathname.endsWith('/notifications')){notifications.refreshTodos();value=notifications.list(Object.fromEntries(url.searchParams))}
    else {status=404;value={ok:false}}
    res.writeHead(status,{'content-type':'application/json;charset=utf-8'});res.end(JSON.stringify(value))
  }catch(error){res.writeHead(error.status||500,{'content-type':'application/json'});res.end(JSON.stringify({ok:false,error:error.message}))}
})
let status=1
try{
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  const url='http://127.0.0.1:'+server.address().port
  const child=spawn('py',['-3',join(repo,'probes/probe-135-notifications-browser.py'),url,artifacts],{stdio:'inherit',windowsHide:true,env:{...process.env,PYTHONIOENCODING:'utf-8'}})
  const[code]=await once(child,'exit');status=code??1
}finally{
  await new Promise(done=>server.close(done));db.close()
  if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-135-browser-'))throw new Error('probe_root_invalid')
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
console.log('SCOPE: actual plugin client + SQLite browser fixture; native toolbar/IPC/candidate integration NOT_RUN')
process.exit(status)
