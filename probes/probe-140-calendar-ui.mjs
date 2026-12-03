#!/usr/bin/env node
/** Actual schedule/Butler clients, real G2 SQL/M21/annual owner, isolated browser/IPC/case fixture. */
import{spawn,spawnSync}from'node:child_process'
import{once}from'node:events'
import{createServer}from'node:http'
import{createRequire}from'node:module'
import{mkdtempSync,mkdirSync,writeFileSync,readFileSync,copyFileSync,rmSync}from'node:fs'
import{join,dirname,resolve,basename}from'node:path'
import{tmpdir}from'node:os'
import{fileURLToPath,pathToFileURL}from'node:url'
const REPO=fileURLToPath(new URL('..',import.meta.url)),SELF=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-140-ui-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH||join(process.env.LOCALAPPDATA,'ms-playwright')});status=spawnSync(process.execPath,[SELF,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:240000}).status??1}
 finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-140-ui-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],build=join(REPO,'runtime','.probe-build-140-ui-'+process.pid),compiled=spawnSync(process.execPath,[join(REPO,'runtime/node_modules/typescript/bin/tsc'),'-p',join(REPO,'runtime/tsconfig.json'),'--outDir',build],{encoding:'utf8',windowsHide:true,timeout:150000})
let pass=0,fail=0;const check=(name,ok)=>{console.log((ok?'PASS ':'FAIL ')+name);ok?pass++:fail++};check('fresh-runtime-compile',compiled.status===0);if(compiled.status!==0){console.log(compiled.stdout?.slice(0,2000));process.exit(1)}
const imp=name=>import(pathToFileURL(join(build,name+'.js')).href)
const {Router}=await imp('server/router'),{mountDeadlineLawModule}=await imp('modules/deadline-law'),{openStore}=await imp('store/db'),{EventBus}=await imp('server/events'),{ApprovalGate}=await imp('server/approval-gate'),{UserInputGate}=await imp('server/user-input-gate'),{DshPluginHost}=await imp('host/dsh/host'),{AirplaneGateStore}=await imp('modules/airplane-gate')
const {openScheduleBoardDatabase,createHearingService,createDeadlineService,createScheduleBoardService}=await import('../plugins/dsh-engine/schedule-links/board.js'),{openTasksBoardDatabase,createTasksBoardService}=await import('../plugins/dsh-engine/butler/tasks.js'),{createNotificationService,aggregateNotifications}=await import('../plugins/dsh-engine/butler/notifications.js')
const router=new Router(),annual=mountDeadlineLawModule(router),store=openStore(join(root,'host')),bus=new EventBus(store),gate=new AirplaneGateStore(join(root,'gate.db')),secrets=new Map(),keychain={get:async key=>secrets.get(key)||null,set:async(key,value)=>secrets.set(key,value),delete:async key=>secrets.delete(key)}
const host=new DshPluginHost({dataDir:join(root,'host'),store,bus,gate:new ApprovalGate(store,bus,{timeoutMs:1000}),userInputGate:new UserInputGate(),approvalPolicy:'auto',keychain,assertOutbound:domain=>gate.assertOutboundAllowed(domain)})
const dbPath=join(root,'schedule.db'),db=openScheduleBoardDatabase(dbPath),hearings=createHearingService(db),deadline=createDeadlineService(db),tasksDbPath=join(root,'tasks.db'),tasksDb=openTasksBoardDatabase(tasksDbPath),tasks=createTasksBoardService(tasksDb),notices=createNotificationService(tasksDb)
const task=tasks.create({title:'合成明日待办',due:'2026-11-27'});await deadline.save({title:'合成后日期限',mode:'manual',dueDate:'2026-11-28'});createScheduleBoardService(db).create({title:'合成历史日程',start:'2026-11-26T15:00:00+08:00'})
const cases=[{id:'case-a',title:'合成甲案',caseNo:'合成A号',party:'合成甲方'},{id:'case-b',title:'合成乙案',caseNo:'合成B号',party:'合成乙方'}]
const fixture=join(root,'fixture');mkdirSync(join(fixture,'client'),{recursive:true});const pkg=JSON.parse(readFileSync(join(REPO,'plugins/dsh-engine/schedule-links/package.json'),'utf8'))
writeFileSync(join(fixture,'package.json'),JSON.stringify({...pkg,files:['index.js','board.js','calendar.js','period.js','client','cordis.patch.yml'],dsh:{...pkg.dsh,bundle:{patch:'./cordis.patch.yml'}}}))
writeFileSync(join(fixture,'cordis.patch.yml'),'- insert:\n    - id: calendar-ui\n      name: "'+pkg.name+'"\n')
for(const file of ['board.js','calendar.js','period.js','client/schedule-client.js'])copyFileSync(join(REPO,'plugins/dsh-engine/schedule-links',file),join(fixture,file))
writeFileSync(join(fixture,'index.js'),`import{mountBoardFace}from'./board.js';import{mountTasksFace}from${JSON.stringify(pathToFileURL(join(REPO,'plugins/dsh-engine/butler/tasks.js')).href)};export const name='calendar-ui';export const inject=['connection','keychain'];export function apply(ctx,config){mountBoardFace(ctx,config,{now:()=>new Date('2026-11-26T01:00:00Z')});mountTasksFace(ctx,config)}`)
const require=createRequire(join(REPO,'shell-source/package.json')),esbuild=require('esbuild'),artifacts=join(REPO,'.local/data-recovery');mkdirSync(artifacts,{recursive:true})
const bootstrap=String.raw`
import React from'react';import{createRoot}from'react-dom/client';const slots=[];let loaded=0;const ctx={slots:{register(meta,component){slots.push({...meta,component})}},effect(setup){setup()}};
window.dsGui={async runtimeRequest(path,method='GET',body){const response=await fetch(path,{method,headers:{'content-type':'application/json'},...(body?{body}:{})});return{ok:response.ok,status:response.status,body:await response.text()}}};
window.__ModuleLoader__={load(bundle){bundle.factory(id=>{if(id==='react')return React;throw Error('unknown-fixture-module')}).apply(ctx);if(++loaded!==2)return;window.__fixtureSlots=slots.map(({component,...meta})=>meta);const calendar=slots.find(row=>row.key==='hearing-calendar'),bell=slots.find(row=>row.id==='butler-notification-bell');function App(){const[target,setTarget]=React.useState(null),[source,setSource]=React.useState(null);const props={navigationTarget:target,onNavigateApplication(key,value){if(key==='hearing-calendar'){setTarget(value);return true}if(!['butler-tasks','butler-deadlines','juscite-cases-workbench'].includes(key))return false;setSource({key,value});return true}};return React.createElement(React.Fragment,null,React.createElement('header',{className:'fixture-header'},React.createElement('strong',null,'合成工作台'),bell.component(props)),React.createElement('main',null,calendar.component(props),source&&React.createElement('p',{id:'source-target'},JSON.stringify(source))));}createRoot(document.getElementById('root')).render(React.createElement(App))}};
`
const built=await esbuild.build({stdin:{contents:bootstrap,resolveDir:join(REPO,'shell-source'),loader:'js'},bundle:true,platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'}})
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--ds-text:#202124;--ds-text-muted:#666;--ds-border:#ddd;--ds-border-muted:#eee;--ds-surface-card:#fff;--ds-surface-elevated:#fff;--ds-surface-hover:#f1f2f3;--ds-accent:#2f6a93;--ds-accent-soft:#e8f1f7;--ds-danger:#bd3232}*{box-sizing:border-box}body{margin:0;background:#f6f6f6;font:14px MiSans,'Microsoft YaHei',sans-serif}.fixture-header{height:52px;background:white;border-bottom:1px solid #ddd;display:flex;align-items:center;justify-content:space-between;padding:0 22px}main{max-width:1540px;margin:auto}</style><div id="root"></div><script src="/fixture.js"></script><script src="/schedule.js"></script><script src="/butler.js"></script></html>`
let origin,remoteCalls=0,denyWrite=false,failRead=false
const remoteObjects=new Map(),xmlEscape=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
const cookie='juscite_access=synthetic-calendar-ui-session'
const server=createServer(async(req,res)=>{
 const send=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value))}
 try{const url=new URL(req.url,origin)
  if(url.pathname==='/'){res.writeHead(200,{'content-type':'text/html; charset=utf-8','set-cookie':cookie+'; HttpOnly; SameSite=Strict; Path=/'});res.end(html);return}
  if(['/fixture.js','/schedule.js','/butler.js'].includes(url.pathname)){res.setHeader('content-type','text/javascript');res.end(url.pathname==='/fixture.js'?built.outputFiles[0].text:readFileSync(url.pathname==='/schedule.js'?host.clientBundles().find(row=>row.plugin===pkg.name).file:join(REPO,'plugins/dsh-engine/butler/client/butler-client.js')));return}
  let raw='';for await(const chunk of req)raw+=chunk;const input=raw&&req.headers['content-type']?.includes('application/json')?JSON.parse(raw):{}
  if(url.pathname==='/__fixture/state')return send({hearings:hearings.list({status:'all'}).hearings,external:Number(db.prepare("SELECT count(*) n FROM schedule_event WHERE kind='external'").get().n),remoteCalls,remoteObjects:remoteObjects.size,taskId:task.id})
  if(url.pathname==='/__fixture/control'){if(input.privacy!==undefined)gate.set({enabled:input.privacy});if(input.denyWrite!==undefined)denyWrite=input.denyWrite;if(input.failRead!==undefined)failRead=input.failRead;return send({ok:true})}
  if(url.pathname==='/subscription.ics'){remoteCalls++;if(req.headers.cookie)throw Error('remote-cookie-leak');res.setHeader('content-type','text/calendar');res.end('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Synthetic//Calendar//ZH\r\nBEGIN:VEVENT\r\nUID:synthetic-ui-external\r\nDTSTAMP:20261126T010000Z\r\nDTSTART:20261129T020000Z\r\nSUMMARY:合成外部订阅\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');return}
  if(url.pathname.startsWith('/dav/')||url.pathname.startsWith('/principals/')||url.pathname.startsWith('/calendars/')){
    remoteCalls++;if(req.headers.cookie)throw Error('remote-cookie-leak')
    const xml=rows=>{res.writeHead(207,{'content-type':'application/xml'});res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">'+rows.map(row=>'<d:response><d:href>'+xmlEscape(row.href)+'</d:href><d:propstat><d:prop>'+row.props+'</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join('')+'</d:multistatus>')}
    if(req.method==='PROPFIND'){if(url.pathname==='/dav/')return xml([{href:'/dav/',props:'<d:current-user-principal><d:href>/principals/test/</d:href></d:current-user-principal>'}]);if(url.pathname==='/principals/test/')return xml([{href:url.pathname,props:'<c:calendar-home-set><d:href>/calendars/test/</d:href></c:calendar-home-set>'}]);return xml(['work','archive'].map(name=>({href:'/calendars/test/'+name+'/',props:'<d:displayname>合成'+name+'</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>'})))}
    if(req.method==='REPORT')return xml([...remoteObjects].filter(([path])=>path.startsWith(url.pathname)).map(([path,row])=>({href:path,props:'<d:getetag>'+xmlEscape(row.etag)+'</d:getetag><c:calendar-data>'+xmlEscape(row.text)+'</c:calendar-data>'})))
    if(req.method==='PUT'){const etag='"ui-'+remoteObjects.size+'"';remoteObjects.set(url.pathname,{text:raw,etag});res.writeHead(201,{etag});res.end();return}res.writeHead(404);res.end();return
  }
  if(req.headers.cookie!==cookie)return send({error:'access_login_required'},401)
  if(url.pathname.endsWith('/juscite-workspace/access/authorize'))return send({ok:true,enabled:true,authenticated:true,stepUp:true})
  if(url.pathname.endsWith('/juscite-cases/workbench/cases'))return send({cases})
  if(url.pathname.endsWith('/juscite-cases/workbench/case')){const item=cases.find(row=>row.id===url.searchParams.get('id'));return send({case:item,nodes:[]},item?200:404)}
  const annualRoute=router.resolve(req.method,url.pathname);if(annualRoute&&annualRoute!=='method_mismatch')return send(await annualRoute.handler(req,{params:annualRoute.params,query:url.searchParams},undefined,res))
  if(url.pathname.includes('/juscite-butler/notifications')){const route=host.connectionFetchResolve('/api/juscite-schedule-links/notification-sources'),reply=await route.fetch(new Request(origin+req.url,{headers:req.headers})),facts=await reply.json();notices.refresh(aggregateNotifications(facts,'2026-11-26'),facts.available);notices.refreshTodos('2026-11-26');return send(url.pathname.endsWith('/read')?notices.markRead(input):{...notices.list(Object.fromEntries(url.searchParams)),sourceStatus:{deadline:{state:'available'},hearing:{state:'available'},todo:{state:'available'}}})}
  if(failRead&&url.pathname.endsWith('/calendar'))return send({message:'合成月历暂不可读取'},503)
  if(denyWrite&&req.method==='POST')return send({message:'合成权限拒绝'},403)
  const route=host.connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''));if(!route)return send({error:'not_found'},404);const reply=await route.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(raw?{body:raw}:{})}));return send(await reply.json(),reply.status)
 }catch(error){send({error:error.message},error.status||500)}
})
let browserStatus=1
try{
 await new Promise(done=>server.listen(0,'127.0.0.1',done));origin='http://127.0.0.1:'+server.address().port;process.env.JUSCITE_RUNTIME_URL=origin;process.env.JUSCITE_RUNTIME_TOKEN='synthetic-only'
 const mounted=await host.mountPackage(fixture,{config:{boardDbPath:dbPath,tasksDbPath:tasksDbPath,baseUrl:origin}});check('actual-owner-G2-mounted',mounted[0]?.status==='started');const bundle=host.clientBundles().find(row=>row.plugin===pkg.name);check('real-host-client-bundle-readable',bundle?.platform==='web'&&readFileSync(bundle.file,'utf8')===readFileSync(join(REPO,'plugins/dsh-engine/schedule-links/client/schedule-client.js'),'utf8'))
 const child=spawn('py',['-3',join(REPO,'probes/probe-140-calendar-browser.py'),origin,artifacts],{windowsHide:true,stdio:'inherit',env:{...process.env,PYTHONIOENCODING:'utf-8'}});browserStatus=(await once(child,'exit'))[0]??1
}finally{server.closeAllConnections();await new Promise(done=>server.close(done));await host.disposeAllAsync();annual.host.disposeAll();gate.close();db.close();tasksDb.close();if(dirname(resolve(build))!==resolve(join(REPO,'runtime'))||!basename(build).startsWith('.probe-build-140-ui-'))throw Error('build_root_invalid');rmSync(build,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
console.log(`HOST RESULT ${pass}/${pass+fail} PASS; ${fail} FAIL`);console.log('SCOPE actual staged client/SQL/M21/R annual calendar; browser IPC/access/cases are declared fixtures; native candidate NOT_RUN');process.exitCode=fail||browserStatus?1:0
