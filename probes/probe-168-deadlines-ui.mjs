#!/usr/bin/env node
/** Actual P bundle/SQL + actual annual-calendar HTTP owner; synthetic browser/IPC/cases only. */
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs'
import { join, dirname, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
const REPO=fileURLToPath(new URL('..',import.meta.url)),SELF=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
  const root=mkdtempSync(join(tmpdir(),'juscite-168-ui-'));let status=1
  try{
    const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))
    Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH||join(process.env.LOCALAPPDATA,'ms-playwright')})
    status=spawnSync(process.execPath,[SELF,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:240000}).status??1
  }finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-168-ui-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}
  process.exit(status)
}
const root=process.argv[3],build=join(REPO,'runtime','.probe-build-168-ui-'+process.pid)
let pass=0,fail=0
const check=(name,ok)=>{console.log((ok?'PASS ':'FAIL ')+name);ok?pass++:fail++}
const compiled=spawnSync(process.execPath,[join(REPO,'runtime/node_modules/typescript/bin/tsc'),'-p',join(REPO,'runtime/tsconfig.json'),'--outDir',build],{encoding:'utf8',windowsHide:true,timeout:150000})
check('fresh-runtime-compile',compiled.status===0)
if(compiled.status!==0){console.error(compiled.stdout?.slice(0,2000));process.exit(1)}
const imp=name=>import(pathToFileURL(join(build,name+'.js')).href)
const {Router}=await imp('server/router'),{mountDeadlineLawModule}=await imp('modules/deadline-law'),{openStore}=await imp('store/db'),{EventBus}=await imp('server/events'),{ApprovalGate}=await imp('server/approval-gate'),{UserInputGate}=await imp('server/user-input-gate'),{DshPluginHost}=await imp('host/dsh/host')
const {openScheduleBoardDatabase,createDeadlineService,createScheduleBoardService}=await import('../plugins/dsh-engine/schedule-links/board.js')
const {openTasksBoardDatabase}=await import('../plugins/dsh-engine/butler/tasks.js'),{createNotificationService,aggregateNotifications}=await import('../plugins/dsh-engine/butler/notifications.js')
const router=new Router(),calendar=mountDeadlineLawModule(router),store=openStore(join(root,'host-data')),bus=new EventBus(store)
const host=new DshPluginHost({dataDir:join(root,'host-data'),store,bus,gate:new ApprovalGate(store,bus,{timeoutMs:1000}),userInputGate:new UserInputGate(),approvalPolicy:'auto'})
const dbPath=join(root,'schedule.db'),db=openScheduleBoardDatabase(dbPath),svc=createDeadlineService(db),board=createScheduleBoardService(db)
const tasksDb=openTasksBoardDatabase(join(root,'tasks.db')),notices=createNotificationService(tasksDb)
const cases=[{id:'case-a',title:'合成甲案'},{id:'case-b',title:'合成乙案'}]
const today=svc.list().asOf;let origin,failRead=false,denyWrite=false
const cookie='juscite_access=synthetic-deadline-ui'
const fixture=join(root,'owner');mkdirSync(join(fixture,'client'),{recursive:true})
const productionPackage=JSON.parse(readFileSync(join(REPO,'plugins/dsh-engine/schedule-links/package.json'),'utf8'))
// Production manifest remains root-owned: only the isolated fixture adds its proposed client metadata.
writeFileSync(join(fixture,'package.json'),JSON.stringify({...productionPackage,main:'index.js',exports:{...productionPackage.exports,'./client':'./client/schedule-client.js'},dsh:{...productionPackage.dsh,client:{platform:'web'},bundle:{patch:'./cordis.patch.yml'}}}))
writeFileSync(join(fixture,'cordis.patch.yml'),'- insert:\n    - id: schedule-ui-probe\n      name: "'+productionPackage.name+'"\n')
writeFileSync(join(fixture,'index.js'),`import{mountBoardFace}from${JSON.stringify(pathToFileURL(join(REPO,'plugins/dsh-engine/schedule-links/board.js')).href)};export const name='schedule-ui-probe';export const inject=['connection'];export function apply(ctx,config){mountBoardFace(ctx,config)}`)
copyFileSync(join(REPO,'plugins/dsh-engine/schedule-links/client/schedule-client.js'),join(fixture,'client/schedule-client.js'))
const artifacts=join(REPO,'.local/data-recovery');mkdirSync(artifacts,{recursive:true})
const requireShell=createRequire(join(REPO,'shell-source/package.json')),esbuild=requireShell('esbuild')
const bootstrap=String.raw`
import React from'react';import{createRoot}from'react-dom/client';const slots=[];let count=0;
const ctx={slots:{register(meta,component){slots.push({...meta,component})}},effect(setup){setup()}};
window.dsGui={async runtimeRequest(path,method='GET',body){const res=await fetch(path,{method,headers:{'content-type':'application/json'},...(body?{body}:{})});return{ok:res.ok,status:res.status,body:await res.text()}}};
window.__ModuleLoader__={load(bundle){bundle.factory(id=>{if(id==='react')return React;throw Error('unknown-fixture-module')}).apply(ctx);if(++count!==2)return;const page=slots.find(s=>s.key==='butler-deadlines'),bell=slots.find(s=>s.id==='butler-notification-bell');window.__fixtureSlots=slots.map(({component,...meta})=>meta);function App(){const[target,setTarget]=React.useState(null),[source,setSource]=React.useState(null);const props={navigationTarget:target,onNavigateApplication(id,value){if(id==='butler-deadlines'){setTarget(value);return true}if(id!=='juscite-cases-workbench'&&id!=='hearing-calendar')return false;setSource({id,value});return true}};return React.createElement(React.Fragment,null,React.createElement('header',{className:'fixture-header'},React.createElement('strong',null,'合成工作台'),bell.component(props)),React.createElement('aside',null,React.createElement('p',null,'期限管理'),React.createElement('button',{onClick(){setTarget({caseId:'case-a',sourceId:'node-a'})}},'定位同案节点'),React.createElement('button',{onClick(){setTarget({caseId:'case-b',sourceId:'node-a'})}},'拒绝异案节点')),React.createElement('main',null,page.component(props),source&&React.createElement('p',{id:'source-target'},JSON.stringify(source))));}createRoot(document.getElementById('root')).render(React.createElement(App))}};
`
const bundled=await esbuild.build({stdin:{contents:bootstrap,resolveDir:join(REPO,'shell-source'),loader:'js'},bundle:true,platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'}})
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--ds-text:#202124;--ds-text-muted:#666;--ds-border:#ddd;--ds-border-muted:#eee;--ds-surface-card:#fff;--ds-surface-elevated:#fff;--ds-surface-hover:#f1f2f3;--ds-accent:#2f6a93;--ds-accent-soft:#e8f1f7;--ds-danger:#bd3232}*{box-sizing:border-box}body{margin:0;background:#f6f6f6;font:14px MiSans,'Microsoft YaHei',sans-serif}.fixture-header{height:52px;background:white;border-bottom:1px solid #ddd;display:flex;align-items:center;justify-content:space-between;padding:0 18px}aside{float:left;width:160px;padding:16px}aside button{display:block;margin:12px 0}main{margin-left:160px}@media(max-width:640px){aside{float:none;width:auto;display:flex;gap:12px;padding:8px 16px}main{margin-left:0}}</style><div id="root"></div><script src="/fixture.js"></script><script src="/schedule.js"></script><script src="/butler.js"></script></html>`
const server=createServer(async(req,res)=>{
  const send=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value))}
  try{
    const url=new URL(req.url,origin)
    if(url.pathname==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8','set-cookie':cookie+'; HttpOnly; SameSite=Strict; Path=/'});res.end(html);return}
    if(['/fixture.js','/schedule.js','/butler.js'].includes(url.pathname)){res.setHeader('content-type','text/javascript');const bundle=host.clientBundles().find(row=>row.plugin===productionPackage.name);res.end(url.pathname==='/fixture.js'?bundled.outputFiles[0].text:readFileSync(url.pathname==='/schedule.js'?bundle.file:join(REPO,'plugins/dsh-engine/butler/client/butler-client.js')));return}
    let raw='';for await(const chunk of req)raw+=chunk;const input=raw?JSON.parse(raw):{}
    if(url.pathname==='/__fixture/state')return send({today,deadlines:svc.list({status:'all'}).deadlines,notifications:notices.list()})
    if(url.pathname==='/__fixture/control'){if(input.failRead!==undefined)failRead=!!input.failRead;if(input.denyWrite!==undefined)denyWrite=!!input.denyWrite;if(input.conflict){const value=svc.get(input.conflict);await svc.save({id:value.id,expectedRevision:value.revision,title:'并发合成修改',mode:'manual',dueDate:today})}return send({ok:true})}
    if(req.headers.cookie!==cookie)return send({error:'access_login_required'},401)
    if(url.pathname.endsWith('/juscite-cases/workbench/cases'))return send({cases})
    if(url.pathname.endsWith('/juscite-cases/workbench/case')){const id=url.searchParams.get('id'),item=cases.find(row=>row.id===id);return send({case:item,nodes:id==='case-a'?[{id:'node-a',caseId:id,name:'合成程序节点',status:'open',dueDate:'1999-01-01'}]:[]},item?200:404)}
    const annual=router.resolve(req.method,url.pathname);if(annual&&annual!=='method_mismatch')return send(await annual.handler(req,{params:annual.params,query:url.searchParams},undefined,res))
    if(url.pathname.includes('/juscite-butler/notifications')){
      const source=host.connectionFetchResolve('/api/juscite-schedule-links/notification-sources'),reply=await source.fetch(new Request(origin+req.url,{headers:req.headers})),facts=await reply.json();notices.refresh(aggregateNotifications(facts,today),facts.available)
      return send(url.pathname.endsWith('/read')?notices.markRead(input):{...notices.list(Object.fromEntries(url.searchParams)),sourceStatus:{deadline:{state:'available'}}})
    }
    if(failRead&&url.pathname.endsWith('/deadlines'))return send({message:'合成期限列表不可用'},503)
    if(denyWrite&&req.method==='POST')return send({message:'合成权限拒绝'},403)
    const found=host.connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''));if(!found)return send({error:'not_found'},404)
    const reply=await found.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(raw?{body:raw}:{})}));return send(await reply.json(),reply.status)
  }catch(error){send({error:error.message},error.status??500)}
})
let browserStatus=1
try{
  await new Promise(done=>server.listen(0,'127.0.0.1',done));origin='http://127.0.0.1:'+server.address().port;process.env.JUSCITE_RUNTIME_URL=origin;process.env.JUSCITE_RUNTIME_TOKEN='synthetic-only'
  const report=await host.mountPackage(fixture,{config:{boardDbPath:dbPath,baseUrl:origin}})
  check('actual-owner-G2-mounted',report[0]?.status==='started')
  const bundle=host.clientBundles().find(row=>row.plugin===productionPackage.name)
  check('real-host-client-bundle-readable',bundle?.platform==='web'&&readFileSync(bundle.file,'utf8')===readFileSync(join(REPO,'plugins/dsh-engine/schedule-links/client/schedule-client.js'),'utf8'))
  const child=spawn('py',['-3',join(REPO,'probes/probe-168-deadlines-browser.py'),origin,artifacts],{windowsHide:true,stdio:'inherit',env:{...process.env,PYTHONIOENCODING:'utf-8'}})
  browserStatus=(await once(child,'exit'))[0]??1
}finally{
  server.closeAllConnections();await new Promise(done=>server.close(done));if(typeof host.disposeAllAsync==='function')await host.disposeAllAsync();else await host.disposeAll();calendar.host.disposeAll();db.close();tasksDb.close()
  if(dirname(resolve(build))!==resolve(join(REPO,'runtime'))||!basename(build).startsWith('.probe-build-168-ui-'))throw Error('build_root_invalid');rmSync(build,{recursive:true,force:true,maxRetries:10,retryDelay:100})
}
console.log('SCOPE actual host client discovery and P SQL/UI; fixture-only manifest client metadata; native IPC/cases owner end-to-end NOT_RUN')
console.log(`HOST RESULT ${pass}/${pass+fail} PASS; ${fail} FAIL`);process.exitCode=fail||browserStatus?1:0
