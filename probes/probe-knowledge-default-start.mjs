#!/usr/bin/env node
/** Real candidate private Node/KS startup, isolated synthetic homes; no full pool or model traffic. */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,readdirSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
if(process.argv[2]!=='--worker'){
 const app=resolve(process.argv[2]||'');assert.ok(process.argv[2],'usage: node probe-knowledge-default-start.mjs <candidate-app-dir>')
 const node=join(app,'resources/node-runtime/node.exe'),pkg=join(app,'resources/app.asar.unpacked/juscite/plugins/dsh-engine/knowledge'),root=mkdtempSync(join(tmpdir(),'juscite-ks-default-'))
 try{
  for(const name of['roaming','local','tmp'])mkdirSync(join(root,name))
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))
  Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),DSH_HOME:root,JUSCITE_DATA_DIR:root,JUSCITE_SKIP_LOCAL_ENV:'1',JUSCITE_KS_NODE:node})
  const files=readdirSync(pkg,{recursive:true,withFileTypes:true}).filter(row=>row.isFile()).length;console.log('CANDIDATE_KNOWLEDGE_FILES='+files)
  const child=spawnSync(node,[fileURLToPath(import.meta.url),'--worker',root,pkg],{env,cwd:root,windowsHide:true,stdio:'inherit',timeout:70000});if(child.error)throw child.error;process.exitCode=child.status??1
 }finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true,maxRetries:10})}
}else{
 const root=process.argv[3],pkg=process.argv[4],{KsHost,normalizeKsConfig}=await import(pathToFileURL(join(pkg,'ks-host.mjs')).href)
 let count=0;const check=(name,ok)=>{assert.ok(ok,name);count++;console.log('PASS '+name)}
 const ks=new KsHost(normalizeKsConfig({dataDir:join(root,'ks'),logLevel:'warn'}),()=>{throw Error('synthetic_direct_start_disallows_outbound')})
 try{
  check('actual-candidate-private-Node26',process.versions.node.startsWith('26.')&&process.env.JUSCITE_KS_NODE===process.execPath)
  check('temporary-homes-and-no-model-or-telemetry-credentials',['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP'].every(k=>process.env[k]?.startsWith(root))&&!Object.keys(process.env).some(k=>/API_KEY|LANGFUSE|CLICKHOUSE|NODE_OPTIONS|ELECTRON_RUN_AS_NODE/.test(k)))
  const time=Date.now(),started=ks.start();ks.child.stderr.on('data',chunk=>process.stderr.write(chunk));await started
  console.log('KS_APPLY_READY_MS='+(Date.now()-time))
  check('actual-child-and-ready-file',ks.ready&&ks.child.pid>0&&Number(readFileSync(ks.readyFile,'utf8'))===ks.port)
  check('actual-loopback-health',await ks.health())
  const wiki=await ks.ensureWiki(),list=await ks.call('/wiki/list',{team_id:'local'});check('real-local-read-write-without-model',typeof wiki==='string'&&JSON.stringify(list).includes(wiki))
  const child=ks.child;await ks.stop();check('owned-child-exit-before-stop-resolves',child.exitCode!==null||child.signalCode!==null)
  console.log('PROBE-KNOWLEDGE-DEFAULT-START: '+count+'/'+count+' PASS')
 }finally{await ks.stop()}
}
