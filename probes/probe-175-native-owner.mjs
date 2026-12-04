#!/usr/bin/env node
/** Current-source R + actual native IPC/Supervisor + mounted workspace P. Synthetic roots and report bytes.
 * Electron transport/safeStorage are doubles; no installed candidate, real credentials or signature claim.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';import Module,{createRequire}from'node:module';import{spawnSync}from'node:child_process';
import{mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync}from'node:fs';import{tmpdir}from'node:os';import{join,dirname,resolve}from'node:path';import{fileURLToPath,pathToFileURL}from'node:url';
const repo=fileURLToPath(new URL('..',import.meta.url)),self=fileURLToPath(import.meta.url);
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-175-native-')),env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'runtime'),LCA_VAULT_ROOT:join(root,'vault'),JUSCITE_SKIP_LOCAL_ENV:'1',JUSCITE_DELEGATE:'stub'});
 try{const r=spawnSync(process.execPath,[self,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:180000});if(r.error)throw r.error;process.exitCode=r.status??1}finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true,maxRetries:10})}
}else{
 const root=process.argv[3],build=join(repo,'runtime','.probe-build-175-native-'+process.pid),require=createRequire(join(repo,'shell-source/package.json')),{buildSync}=require('esbuild'),handlers=new Map(),logs=[];let native,oldLoad=Module._load,count=0;
 const check=(name,value)=>{assert.ok(value,name);count++;console.log('PASS '+name)};
 try{
  const compiled=spawnSync(process.execPath,[join(repo,'runtime/node_modules/typescript/bin/tsc'),'-p',join(repo,'runtime/tsconfig.json'),'--outDir',build],{encoding:'utf8',windowsHide:true,timeout:90000});assert.equal(compiled.status,0,compiled.stdout+compiled.stderr);
  for(const name of['ipc','settings','runtime-client','plugin-manifest','anonymizer-configuration'])buildSync({entryPoints:[join(repo,'shell-source/src/main',name+'.ts')],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:join(root,name+'.cjs'),logLevel:'error'});
  Module._load=function(name,parent,main){return name==='electron'?{app:{getPath:()=>root,getVersion:()=> 'synthetic-175'},ipcMain:{handle:(name,handler)=>handlers.set(name,handler)},safeStorage:{isEncryptionAvailable:()=>false}}:oldLoad.call(this,name,parent,main)};
  const{registerIpc}=require(join(root,'ipc.cjs')),{SettingsStore}=require(join(root,'settings.cjs')),{RuntimeSupervisor}=require(join(root,'runtime-client.cjs')),{PluginManifestOwner}=require(join(root,'plugin-manifest.cjs')),{AnonymizerConfigurationOwner}=require(join(root,'anonymizer-configuration.cjs'));Module._load=oldLoad;
  const settings=new SettingsStore(join(root,'settings'),()=>{});settings.prepareSecrets();
  const manifestPath=join(root,'bundle.json');writeFileSync(manifestPath,JSON.stringify({version:1,plugins:['workspace','cases'].map(name=>({source:join(repo,'plugins/dsh-engine',name)}))}));const dataDir=join(root,'runtime'),manifest=new PluginManifestOwner({dataDir,bundledPath:manifestPath});
  const owner=new AnonymizerConfigurationOwner({manifest,dataDir,root:join(repo,'vendor/anonymizer-runtime'),nodeExecutable:join(repo,'vendor/node-runtime/node.exe'),compliance:{webRoot:join(repo,'packaging/assets-src/vendor/data-compliance-review-codex/data-compliance-web'),pythonExecutable:join(repo,'packaging/assets-src/office-runtime/python/python.exe')}});
  const appRoot=join(root,'app'),table=join(root,'routes.json');mkdirSync(join(appRoot,'juscite/dist/cli'),{recursive:true});writeFileSync(join(appRoot,'juscite/package.json'),'{"type":"module"}');
  writeFileSync(join(appRoot,'juscite/dist/cli/serve-entry.js'),`import fs from 'node:fs';const {Router}=await import(${JSON.stringify(pathToFileURL(join(build,'server/router.js')).href)});const routes=[],add=Router.prototype.add;Router.prototype.add=function(method,path,handler){routes.push(method+' '+path);return add.call(this,method,path,handler)};await import(${JSON.stringify(pathToFileURL(join(build,'cli/serve-entry.js')).href)});fs.writeFileSync(${JSON.stringify(table)},JSON.stringify(routes));`);
  native=new RuntimeSupervisor({appRoot,nodeExecutable:join(repo,'vendor/node-runtime/node.exe'),pluginsManifestPath:()=>{owner.ensure();return manifest.ensure()},dataDir,preferredPort:0,approvalPolicy:'auto',provider:()=>({apiKey:'',baseUrl:'',model:'',endpointFormat:'chat_completions'}),onChildMessage:async()=>null,onLog:line=>logs.push(line)});
  registerIpc({settings,anonymizerConfiguration:owner,runtime:native,logs:{append:value=>logs.push(value)},diagnostics:{record:()=>{}},getMainWindow:()=>null,broadcast:()=>{}});const invoke=(name,payload)=>handlers.get(name)({},payload),api=async(path,body)=>{const r=await native.request(path,body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body));return{...r,value:JSON.parse(r.body)}};
  await native.start();for(let i=0;i<120;i++){const response=await api('/v1/dsh/client-bundles');if(response.ok&&response.value.phase==='final')break;await new Promise(done=>setTimeout(done,100))}
  check('actual-private-runtime-ready',native.isReady()&&existsSync(table));const routes=JSON.parse(readFileSync(table,'utf8'));
  check('all-42-old-routes-retired',routes.length===120&&!routes.some(line=>/juscite\.redaction\.anonymizer|juscite\.privacy\.vault|\/data-compliance\//.test(line)));
  for(const path of['/v1/juscite.redaction.anonymizer/history','/v1/juscite.privacy.vault/profiles','/data-compliance/environment','/v1/runtime/data-compliance/tasks/synthetic'])check('old-face-404-'+path,(await native.request(path,'GET')).status===404);
  const state=await api('/v1/dsh/plugin-api/api/juscite-workspace/privacy/state'),environment=await api('/v1/dsh/plugin-api/api/juscite-workspace/compliance/environment');check('normal-shipped-P-leaves',state.ok&&environment.ok&&environment.value.provisioning==='explicit-offline-runtime');
  const catalog=await api('/v1/runtime/mcp/catalog');const names=(catalog.value.tools||catalog.value.records||[]).filter(row=>row.name==='data_compliance'||row.toolName==='data_compliance');check('one-P-compliance-tool',names.length===1&&JSON.stringify(names).includes('juscite-dsh'));
  const ready=await api('/v1/dsh/plugin-api/api/juscite-workspace/privacy/engine-readiness',{});check('staged-engine-honest-model-boundary',ready.ok&&ready.value.nerAvailable===false&&ready.value.deliveryPrerequisitesAvailable===false&&ready.value.reason==='model_unavailable');
  const id='a175abcdef',directory=join(dataDir,'data-compliance/tasks',id),bytes=Buffer.from([0x25,0x50,0x44,0x46,0,0xff,0x80,0xe4,0xb8,0xad,0x0a]);mkdirSync(directory,{recursive:true});writeFileSync(join(directory,'synthetic.pdf'),bytes);writeFileSync(join(directory,'task_state.json'),JSON.stringify({id,owner:'juscite-workspace-v1',status:'completed',product_type:'review',document_name:'合成二进制报告',created_at:'2026-12-01T00:00:00Z',completed_at:'2026-12-01T00:00:01Z',progress:{step:1,total_steps:1},result:{report:'synthetic.pdf'},input_files:[]}));
  const access='/v1/dsh/plugin-api/api/juscite-workspace/access/';assert.ok((await api(access+'setup',{username:'synthetic175',password:'synthetic175-password',confirmPassword:'synthetic175-password'})).ok);
  const savedSettings=await invoke('settings:set',{theme:'dark'});check('actual-native-M19-receipt',savedSettings.nativeAudit.recorded===true);
  const ledger=await api('/v1/juscite.audit.ledger/entries?limit=200');
  check('P-write-in-same-M19',ledger.ok&&ledger.value.entries.some(row=>row.kind==='plugin.http.operation'&&row.payload?.path==='/api/juscite-workspace/access/setup'&&row.payload.method==='POST'&&row.payload.status===200));
  check('native-write-in-same-M19',ledger.value.entries.some(row=>row.kind==='shell.settings.changed'&&row.subject==='settings'));
  check('audit-metadata-no-private-values',!JSON.stringify(ledger.value).includes('synthetic175-password')&&!JSON.stringify(ledger.value).includes('合成二进制报告'));
  const toolThread=await api('/v1/threads',{title:'合成插件审计'}),toolInput={case_id:'synthetic-audit-175',topic:'SYNTHETIC-PRIVATE-TOOL-PAYLOAD-175'};
  await api('/v1/threads/'+toolThread.value.id+'/turns',{prompt:'合成运行中回合，只供现有工具审批归属',mode:'agent',clientRequestId:'synthetic-audit-175'});
  const toolSaved=await api('/v1/runtime/mcp/call',{toolId:'juscite-dsh/case_research_save',threadId:toolThread.value.id,arguments:toolInput});
  const toolRead=await api('/v1/runtime/mcp/call',{toolId:'juscite-dsh/case_research_get',threadId:toolThread.value.id,arguments:{case_id:toolInput.case_id}});
  if(!toolSaved.ok||!toolRead.ok)console.error('SYNTHETIC TOOL DIAGNOSTIC',JSON.stringify({thread:toolThread.value,saved:toolSaved.value,read:toolRead.value}));
  check('actual-P-tool-write-read',toolSaved.ok&&!toolSaved.value.isError&&toolRead.ok&&JSON.stringify(toolRead.value.result).includes(toolInput.topic));
  const failedTool=await api('/v1/runtime/mcp/call',{toolId:'juscite-dsh/case_research_save',threadId:toolThread.value.id,arguments:{}}),toolLedger=await api('/v1/juscite.audit.ledger/entries?limit=200');
  check('common-tool-M19-return-and-throw',!failedTool.ok&&toolLedger.value.entries.some(row=>row.kind==='plugin.tool.operation'&&row.threadId===toolThread.value.id&&row.payload?.tool==='case_research_save'&&row.payload.phase==='returned')&&toolLedger.value.entries.some(row=>row.kind==='plugin.tool.operation'&&row.payload?.tool==='case_research_save'&&row.payload.phase==='threw'));
  check('tool-audit-no-input-or-result',!JSON.stringify(toolLedger.value).includes(toolInput.topic)&&!JSON.stringify(toolLedger.value).includes(toolInput.case_id));
  const direct=await fetch(native.baseUrl()+'/v1/dsh/plugin-api/api/juscite-workspace/compliance/file?id='+id+'&key=report');await direct.arrayBuffer();check('HTTP-download-needs-same-login',direct.status===401);
  await assert.rejects(invoke('data-compliance:request',{path:'../threads',method:'GET'}),/compliance_route_retired_use_workspace/);check('native-compliance-subtree-boundary',true);
  const downloaded=await invoke('data-compliance:download-file',{taskId:id,fileKey:'report'});check('native-real-binary-contract',downloaded.ok&&downloaded.filename==='report.pdf'&&downloaded.contentType==='application/pdf'&&Buffer.from(downloaded.dataBase64,'base64').equals(bytes));
  await assert.rejects(invoke('data-compliance:download-file',{taskId:id,fileKey:'mapping'}),/compliance_file_unavailable/);check('mapping-not-a-download-key',true);
  await api(access+'logout',{});await assert.rejects(invoke('data-compliance:download-file',{taskId:id,fileKey:'report'}),/access_login_required/);check('native-download-refuses-logged-out',true);
  console.log('RESULT '+count+'/'+count+' PASS; source/Supervisor evidence only, no installed/signature certification');
 }catch(error){console.error('NATIVE DIAGNOSTIC',logs.slice(-12));throw error}
 finally{Module._load=oldLoad;await native?.stop();assert.equal(dirname(build),join(repo,'runtime'));assert.ok(build.includes('.probe-build-175-native-'));rmSync(build,{recursive:true,force:true,maxRetries:10})}
}
