#!/usr/bin/env node
/** Real workspace customer factory; the native bridge is an explicit synthetic protocol double.
 * Actual native IPC/private Node/Python restore is independently owned by probe-164-native-bridge.mjs.
 */
import{spawn,spawnSync}from'node:child_process'
import{once}from'node:events'
import{createServer}from'node:http'
import{createRequire}from'node:module'
import{mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync}from'node:fs'
import{join,dirname,resolve,basename}from'node:path'
import{tmpdir}from'node:os'
import{fileURLToPath}from'node:url'
const REPO=fileURLToPath(new URL('..',import.meta.url)),SELF=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-164-ui-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH||join(process.env.LOCALAPPDATA,'ms-playwright')});status=spawnSync(process.execPath,[SELF,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:180000}).status??1}
 finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-164-ui-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],artifacts=join(REPO,'.local/data-recovery');mkdirSync(artifacts,{recursive:true})
const archive=join(root,'synthetic-backup.zip');writeFileSync(archive,'SYNTHETIC-NO-FILE-BYTES-IN-JSON')
const output=join(root,'exports'),points=[1,2,3].map(n=>join(root,'rollback-points','rollback-170000000000'+n+'-abcdef0'+n,'Juscite-backup.zip'))
let origin,maintenance={busy:false,blocked:false,phase:'idle',code:''},pickerCancelled=false,stepUpAllowed=true,nextFailure='',pendingFinish,stateReads=0,runtimeRequests=0,statusDuringMaintenance=0,jobSequence=0
const actions=[],jobs=new Map(),require=createRequire(join(REPO,'shell-source/package.json')),esbuild=require('esbuild')
const bootstrap=String.raw`
import React from'react';import{createRoot}from'react-dom/client';import{QRCodeSVG}from'qrcode.react';const declarations=[];
const ctx={slots:{register(meta,component){declarations.push({...meta,component})}},effect(setup){setup()}};
async function rpc(path,payload){const response=await fetch(path,{method:payload===undefined?'GET':'POST',headers:{'content-type':'application/json'},...(payload===undefined?{}:{body:JSON.stringify(payload)})});return response.json()}
window.dsGui={getMaintenanceState:()=>rpc('/native/state'),backupAction:value=>rpc('/native/action',value),getLocalFilePath:()=>window.__archive,runtimeRequest:async()=>{await rpc('/native/runtime',{});throw Error('backup-page-must-not-poll-runtime')}};
window.jusciteEnsureStepUp=()=>rpc('/native/step-up',{});
window.__ModuleLoader__={load(bundle){const pkg=bundle.factory(id=>id==='react'?React:id==='qrcode.react'?{QRCodeSVG}:(()=>{throw Error('unknown-fixture-module')})());pkg.apply(ctx);window.__fixtureSlots=declarations.map(({component,...meta})=>meta);const page=declarations.find(row=>row.key==='workspace-backup');function App(){const[mode,setMode]=React.useState('normal');return React.createElement(React.Fragment,null,React.createElement('header',{className:'fixture-header'},'合成桌面原生桥协议',React.createElement('button',{onClick:()=>setMode('recovery')},'切换安全维护入口')),page.component({mode:mode==='normal'?undefined:'recovery'}));}createRoot(document.getElementById('root')).render(React.createElement(App))}};
`
const bundled=await esbuild.build({stdin:{contents:bootstrap,resolveDir:join(REPO,'shell-source'),loader:'js'},bundle:true,platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'}})
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--ds-text:#202124;--ds-text-muted:#666;--ds-border:#ddd;--ds-surface-card:#fff;--ds-surface-subtle:#eee;--ds-danger:#b52d2d}*{box-sizing:border-box}body{margin:0;background:#f7f7f7;font:14px MiSans,'Microsoft YaHei',sans-serif}.fixture-header{padding:14px 24px;border-bottom:1px solid #ddd;background:white;display:flex;justify-content:space-between}</style><div id="root"></div><script>window.__archive=${JSON.stringify(archive)}</script><script src="/fixture.js"></script><script src="/client.js"></script></html>`
const server=createServer(async(req,res)=>{
 const send=value=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(value))}
 try{const path=new URL(req.url,origin).pathname
  if(path==='/'){res.setHeader('content-type','text/html; charset=utf-8');res.end(html);return}
  if(path==='/fixture.js'||path==='/client.js'){res.setHeader('content-type','text/javascript');res.end(path==='/fixture.js'?bundled.outputFiles[0].text:readFileSync(join(REPO,'plugins/dsh-engine/workspace/client/workspace-client.js')));return}
  let raw='';for await(const chunk of req)raw+=chunk;const input=raw?JSON.parse(raw):{}
  if(path==='/native/state'){stateReads++;return send(maintenance)}
  if(path==='/native/runtime'){runtimeRequests++;return send({ok:false})}
  if(path==='/native/step-up'){actions.push({action:'step-up'});return send(stepUpAllowed)}
  if(path==='/__fixture/state')return send({maintenance,actions,jobs:[...jobs.values()],output,archive,points,stateReads,runtimeRequests,statusDuringMaintenance})
  if(path==='/__fixture/control'){
    if(input.pickerCancelled!==undefined)pickerCancelled=input.pickerCancelled;if(input.stepUpAllowed!==undefined)stepUpAllowed=input.stepUpAllowed;if(input.nextFailure!==undefined)nextFailure=input.nextFailure
    if(input.maintenance)maintenance={...maintenance,...input.maintenance}
    if(input.completeJob){const job=[...jobs.values()].findLast(row=>row.status==='running');if(job){job.status=input.jobStatus||(input.failCode?'failed':'completed');if(input.failCode)job.code=input.failCode;else job.result=job.operation==='export'?{ok:true,archive:join(output,'Juscite-backup.zip'),files:42}:{ok:true,plan:join(root,job.id,'restore-plan.json'),restartRequired:true,mode:job.mode}}}
    if(input.finishMaintenance&&pendingFinish){const finish=pendingFinish;pendingFinish=null;finish()}
    return send({ok:true})
  }
  if(path==='/native/action'){
    actions.push(input);const action=input.action
    if(action==='pick-output-directory')return send({ok:true,result:pickerCancelled?{cancelled:true}:{cancelled:false,directory:output}})
    if(action==='rollback-list')return send({ok:true,result:{ok:true,keep:3,items:points}})
    if(action==='export'||action==='prepare'){const job={id:'synthetic-backup-'+(++jobSequence),operation:action,status:'running',...(action==='prepare'?{mode:input.mode}:{}),target:join(root,'job-'+jobSequence)};jobs.set(job.id,job);return send({ok:true,result:{ok:true,job:job.id,target:job.target}})}
    if(action==='status'){if(maintenance.busy)statusDuringMaintenance++;return send({ok:true,result:{ok:true,job:jobs.get(input.job)}})}
    if(action==='cancel'){jobs.get(input.job).status='cancelled';return send({ok:true,result:{ok:true}})}
    if(['apply','rollback','recover'].includes(action)){
      maintenance={busy:true,blocked:true,phase:action==='recover'?'recovering':'restoring',code:''};await new Promise(done=>{pendingFinish=done})
      if(nextFailure){const code=nextFailure;nextFailure='';maintenance={busy:false,blocked:true,phase:'recovery_required',code};return send({ok:false,code,details:{restartAllowed:false}})}
      maintenance={busy:false,blocked:false,phase:'completed',code:''};return send({ok:true,result:{ok:true,restarted:true}})
    }
    return send({ok:false,code:'backup_action_invalid'})
  }
  res.writeHead(404);res.end()
 }catch{res.writeHead(500);res.end('{"ok":false,"code":"synthetic_fixture_error"}')}
})
let status=1
try{await new Promise(done=>server.listen(0,'127.0.0.1',done));origin='http://127.0.0.1:'+server.address().port;const child=spawn('py',['-3',join(REPO,'probes/probe-164-backup-browser.py'),origin,artifacts,archive],{windowsHide:true,stdio:'inherit',env:{...process.env,PYTHONIOENCODING:'utf-8'}});status=(await once(child,'exit'))[0]??1}
finally{server.closeAllConnections();await new Promise(done=>server.close(done))}
console.log('SCOPE actual P client with declared synthetic native bridge and isolated browser; actual native IPC/Node/Python proof is separately owned; no production data or native candidate claim');process.exitCode=status
