#!/usr/bin/env node
/** Actual SettingsView + native IPC + RuntimeSupervisor + P skills + Pi SDK, synthetic local providers.
 * Electron transport/safeStorage are doubles. Installed candidate and real Ollama NOT_RUN.
 * @cat: 视觉
 */
import assert from 'node:assert/strict';import Module,{createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {dirname,join,resolve} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
const repo=fileURLToPath(new URL('..',import.meta.url)),self=fileURLToPath(import.meta.url);
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-137-gateway-')),env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
 // Browser executable is discovered before replacing LOCALAPPDATA, never its user profile.
 const sourceRequire=createRequire(join(repo,'..','.tools/package.json')),{chromium}=sourceRequire('playwright-core');
 const cache=join(process.env.LOCALAPPDATA,'ms-playwright'),browserExe=existsSync(chromium.executablePath())?chromium.executablePath():readdirSync(cache).filter(name=>/^chromium_headless_shell-\d+$/.test(name)).sort((a,b)=>Number(b.split('-').at(-1))-Number(a.split('-').at(-1))).map(name=>join(cache,name,'chrome-headless-shell-win64/chrome-headless-shell.exe')).find(existsSync);
 assert.ok(browserExe,'existing isolated Chromium executable');
 Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'data'),JUSCITE_SKIP_LOCAL_ENV:'1',JUSCITE_DELEGATE:'pi',JUSCITE_TEST_BROWSER:browserExe});
 try{const r=spawnSync(process.execPath,[self,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:180000});if(r.error)throw r.error;process.exitCode=r.status??1}
 finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true,maxRetries:10})}
}else{
 const root=process.argv[3],shell=join(repo,'shell-source'),data=join(root,'data'),artifacts=mkdtempSync(join(repo,'probes/out/p137-gateway-'));
 console.log('ARTIFACTS='+artifacts);
 const require=createRequire(join(shell,'package.json')),{buildSync,build}=require('esbuild'),{chromium}=createRequire(join(repo,'..','.tools/package.json'))('playwright-core');
 const {makeChecks}=await import('./rig.mjs'),{check,finish}=makeChecks(),handlers=new Map(),logs=[],hits=[];
 let browser,native,server,holdModel=false;const oldLoad=Module._load;
 try{
  for(const name of ['ipc','settings','runtime-client','mcp-configuration'])buildSync({entryPoints:[join(shell,'src/main',name+'.ts')],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:join(root,name+'.cjs'),logLevel:'error'});
  Module._load=function(name,parent,main){return name==='electron'?{app:{getPath:()=>root,getVersion:()=> 'synthetic-137'},ipcMain:{handle:(name,action)=>handlers.set(name,action)},safeStorage:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from('synthetic-fixture:'+v),decryptString:v=>v.toString().slice('synthetic-fixture:'.length)}}:oldLoad.call(this,name,parent,main)};
  const {registerIpc}=require(join(root,'ipc.cjs')),{SettingsStore}=require(join(root,'settings.cjs')),{RuntimeSupervisor}=require(join(root,'runtime-client.cjs')),{McpConfigurationOwner}=require(join(root,'mcp-configuration.cjs'));
  Module._load=oldLoad;
  const settings=new SettingsStore(root,v=>logs.push(v));settings.prepareSecrets();settings.patch({locale:'zh',theme:'light'});
  const skills=join(root,'native-skills','synthetic-gateway');mkdirSync(skills,{recursive:true});writeFileSync(join(skills,'skill.json'),JSON.stringify({name:'synthetic-gateway',description:'合成网关技能说明',triggers:{commands:['/synthetic-gateway']}}));writeFileSync(join(skills,'SKILL.md'),'# 合成网关技能\nSYNTHETIC-GATEWAY-137');
  Object.assign(process.env,{JUSCITE_SKILL_ROOTS:dirname(skills),JUSCITE_NATIVE_SKILL_ROOTS:dirname(skills),JUSCITE_USER_SKILL_ROOT:join(root,'custom-skills')});
  const manifest=join(root,'plugins.json');writeFileSync(manifest,JSON.stringify({version:1,plugins:['workspace','skills'].map(name=>({source:join(repo,'plugins/dsh-engine',name)}))}));
  const appRoot=join(root,'app');mkdirSync(join(appRoot,'juscite/dist/cli'),{recursive:true});writeFileSync(join(appRoot,'juscite/package.json'),'{"type":"module"}');
  writeFileSync(join(appRoot,'juscite/dist/cli/serve-entry.js'),`await import(${JSON.stringify(pathToFileURL(join(repo,'runtime/dist/cli/serve-entry.js')).href)})`);
  const mcp=new McpConfigurationOwner(join(root,'config','mcp.json'));
  native=new RuntimeSupervisor({appRoot,nodeExecutable:join(repo,'vendor/node-runtime/node.exe'),pluginsManifestPath:()=>manifest,mcpConfigurationPath:()=>mcp.ensure(),dataDir:data,preferredPort:0,approvalPolicy:'auto',
   provider:()=>{const s=settings.get(),a=s.agents.juscite;return{apiKey:a.apiKey||'',baseUrl:a.baseUrl||'',model:a.model||'',endpointFormat:a.endpointFormat||'chat_completions',imageInput:Array.isArray(s.provider.providers)&&s.provider.providers.some(p=>p.id===a.providerId&&p.imageInput===true)}},onChildMessage:async()=>null,onLog:v=>logs.push(v)});
  registerIpc({settings,mcpConfiguration:mcp,runtime:native,logs:{append:v=>logs.push(v),getPath:()=>''},diagnostics:{record:()=>{}},getMainWindow:()=>null,broadcast:()=>{}});
  const ipc=(channel,payload)=>handlers.get(channel)({},payload),request=async(path,body)=>{const r=await native.request(path,body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body));assert.ok(r.ok,r.body);return JSON.parse(r.body)};
  const css=readdirSync(join(shell,'out/renderer/assets')).filter(name=>name.endsWith('.css')).map(name=>readFileSync(join(shell,'out/renderer/assets',name),'utf8')).join('\n');
  server=createServer(async(req,res)=>{try{
   const url=new URL(req.url,'http://127.0.0.1');let chunks=[];for await(const c of req)chunks.push(c);const raw=Buffer.concat(chunks).toString('utf8');
   if(url.pathname==='/ipc'){const {channel,payload}=JSON.parse(raw);let value;try{value={value:await ipc(channel,payload)}}catch(e){value={error:e.message}}res.setHeader('content-type','application/json');return res.end(JSON.stringify(value))}
   if(url.pathname.endsWith('/models')){hits.push({path:url.pathname,authorization:req.headers.authorization});res.setHeader('content-type','application/json');return res.end(JSON.stringify({data:[{id:url.pathname.startsWith('/ollama')?'synthetic-ollama-137':'synthetic-custom-137'}]}))}
   if(url.pathname.endsWith('/chat/completions')){const body=JSON.parse(raw);hits.push({path:url.pathname,authorization:req.headers.authorization,body});res.writeHead(200,{'content-type':'text/event-stream'});if(holdModel){res.flushHeaders();return}for(const[delta,finish_reason]of[[{role:'assistant'},null],[{content:'SYNTHETIC-GATEWAY-REPLY-137'},null],[{},'stop']])res.write('data: '+JSON.stringify({id:'synthetic',object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n');return res.end('data: [DONE]\n\n')}
   if(url.pathname==='/entry.js'){res.setHeader('content-type','text/javascript');return res.end(readFileSync(join(artifacts,'entry.js')))}
   if(url.pathname==='/skills.js'){res.setHeader('content-type','text/javascript');return res.end(readFileSync(join(repo,'plugins/dsh-engine/skills/client.js')))}
   if(url.pathname==='/theme.css'){res.setHeader('content-type','text/css');return res.end(css)}
   res.setHeader('content-type','text/html;charset=utf-8');res.end('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/theme.css"><style>html,body,#root{height:100%;margin:0}button,input,select,textarea{font:inherit}</style><div id="root"></div><script src="/entry.js"></script></html>');
  }catch(e){res.writeHead(500);res.end(e.message)}});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;
  const renderer=join(shell,'src/renderer/src').replaceAll('\\','/');
  await build({stdin:{resolveDir:shell,loader:'tsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import '${renderer}/i18n.ts';import {SettingsView} from '${renderer}/components/SettingsView.tsx';import {registerSlot} from '${renderer}/slots/slot-registry.ts';
   const invoke=async(channel,payload)=>{const r=await(await fetch('/ipc',{method:'POST',body:JSON.stringify({channel,payload})})).json();if(r.error)throw Error(r.error);return r.value};
   window.dsGui={getSettings:()=>invoke('settings:get'),setSettings:p=>invoke('settings:set',p),getLogPath:()=>invoke('log:get-path'),runtimeRequest:(path,method,body)=>invoke('runtime:request',{path,method,body}),reconnectRuntime:p=>invoke('runtime:reconnect',p),fetchUpstreamModels:()=>invoke('upstream:models'),fetchEndpointModels:(baseUrl,apiKey,options)=>invoke('upstream:models-for-endpoint',{baseUrl,apiKey,...options}),getDeepseekConfigFile:()=>invoke('deepseek:config:read'),setDeepseekConfigFile:content=>invoke('deepseek:config:write',content)};
   window.__ModuleLoader__={load:({factory})=>factory(id=>{if(id==='react')return React;throw Error(id)}).apply({slots:{register:(decl,component)=>registerSlot(decl.name,'skills-fixture',decl,component)},effect:fn=>fn()})};
   const script=document.createElement('script');script.src='/skills.js';script.onload=()=>createRoot(document.getElementById('root')).render(<SettingsView/>);document.head.append(script);`},bundle:true,outfile:join(artifacts,'entry.js'),platform:'browser',format:'iife',jsx:'automatic',alias:{'@shared':join(shell,'src/shared')},nodePaths:[join(shell,'node_modules')],logLevel:'warning'});
  await native.start();assert.ok(native.isReady(),logs.slice(-8).join('\n'));
  for(let i=0;i<120;i++){const r=await native.request('/v1/dsh/client-bundles','GET');if(r.ok&&JSON.parse(r.body).phase==='final')break;await new Promise(done=>setTimeout(done,100))}
  browser=await chromium.launch({headless:true,executablePath:process.env.JUSCITE_TEST_BROWSER});const page=await browser.newPage({viewport:{width:1280,height:950}}),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('BROWSER ERROR',e.message)});page.setDefaultTimeout(15000);await page.goto(origin);await page.getByRole('tab',{name:'模型网关',exact:true}).click();
  check('normal-settings-entry','the ordinary settings navigation opens the three gateway panels',await page.getByRole('tab',{name:'模型',exact:true}).count()===1&&await page.getByRole('tab',{name:'法律数据 MCP',exact:true}).count()===1&&await page.getByRole('tab',{name:'技能',exact:true}).count()===1);
  await page.getByRole('button',{name:/^自定义/}).click();
  check('custom-empty','an unconfigured custom provider starts without another vendor key',(await page.locator('[data-model-gateway-models] input[type=password]').inputValue())===''&&(await page.getByLabel('接口地址',{exact:true}).inputValue())==='');
  await page.locator('[data-model-gateway-models] input[type=password]').fill('synthetic-custom-key-137');await page.getByLabel('接口地址',{exact:true}).fill(origin+'/v1');await page.getByRole('button',{name:'测试连接并拉取清单',exact:true}).click();await page.getByText('已读取实际模型清单；选择模型并应用后生效。',{exact:true}).waitFor();
  check('actual-model-list','native discovery reads the synthetic local HTTP service using this vendor key',hits.some(hit=>hit.path==='/v1/models'&&hit.authorization==='Bearer synthetic-custom-key-137')&&await page.getByLabel('默认对话模型',{exact:true}).inputValue()==='synthetic-custom-137');
  const oldPid=native.processId();await page.getByRole('button',{name:'使用此模型并重新连接',exact:true}).click();await page.getByText(/模型设置已应用/).waitFor();
  let catalog=await request('/v1/runtime/models');check('real-native-reconnect','applying settings actually replaces the owned private Node process and Pi catalog',native.processId()!==oldPid&&catalog.configured===true&&JSON.stringify(catalog).includes('synthetic-custom-137'));
  const thread=await request('/v1/threads',{title:'合成网关测试',mode:'agent'}),turn=await request('/v1/threads/'+thread.id+'/turns',{prompt:'仅返回合成测试结果',toolPolicy:'none',clientRequestId:'synthetic-137',mode:'agent'});let result;
  for(let i=0;i<160;i++){result=await request('/v1/threads/'+thread.id+'/turns/'+turn.turnId);if(['completed','failed','aborted'].includes(result.status))break;await new Promise(done=>setTimeout(done,100))}
  check('actual-Pi-default-model','the real Pi SDK sends the selected model and isolated provider credential',result.status==='completed'&&hits.some(hit=>hit.body?.model==='synthetic-custom-137'&&hit.authorization==='Bearer synthetic-custom-key-137'));
  await page.getByRole('button',{name:/^硅基流动 SiliconFlow/}).click();check('vendor-key-isolation','changing vendor does not copy the active custom key',await page.locator('[data-model-gateway-models] input[type=password]').inputValue()==='');
  await page.getByRole('button',{name:/^本地 Ollama/}).click();check('honest-local-preset','the local provider displays its loopback endpoint and no downloadable model promise',(await page.getByLabel('接口地址',{exact:true}).inputValue())==='http://127.0.0.1:11434/v1'&&await page.locator('[data-model-gateway-models] input[type=password]').count()===0);
  await page.getByLabel('接口地址',{exact:true}).fill(origin+'/ollama/v1');await page.getByRole('button',{name:'测试连接并拉取清单',exact:true}).click();await page.getByText('已读取实际模型清单；选择模型并应用后生效。',{exact:true}).waitFor();
  check('Ollama-compatible-protocol','Ollama mode uses its explicit placeholder against a local compatible protocol fixture',hits.some(hit=>hit.path==='/ollama/v1/models'&&hit.authorization==='Bearer ollama')&&await page.getByLabel('默认对话模型',{exact:true}).inputValue()==='synthetic-ollama-137');
  await page.getByRole('tab',{name:'技能',exact:true}).click();const toggle=page.getByLabel('启用synthetic-gateway',{exact:true});await toggle.waitFor();await toggle.click();await page.getByText('已关闭',{exact:true}).waitFor();check('real-P-skill-toggle','normal gateway checkbox writes the existing P skill configuration',JSON.parse(readFileSync(join(data,'skills/custom/.activation.json'),'utf8')).disabled.length===1);
  await page.getByRole('tab',{name:'模型',exact:true}).click();await page.getByRole('tab',{name:'技能',exact:true}).click();await page.getByText('已关闭',{exact:true}).waitFor();check('skill-reopen','returning to the gateway reopens the same persisted skill state',!(await page.getByLabel('启用synthetic-gateway',{exact:true}).isChecked()));
  const mcpScript=join(root,'synthetic-mcp.cjs'),marker=join(root,'mcp-connected');
  writeFileSync(mcpScript,`require('node:fs').writeFileSync(${JSON.stringify(marker)},'connected');require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const p=JSON.parse(line);if(p.id===undefined)return;const result=p.method==='initialize'?{protocolVersion:p.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'synthetic-137',version:'1'}}:p.method==='tools/list'?{tools:[{name:'synthetic_echo',annotations:{readOnlyHint:true,openWorldHint:false,destructiveHint:false},description:'Synthetic gateway fixture',inputSchema:{type:'object',properties:{}}}]}:p.method==='tools/call'?{content:[{type:'text',text:'SYNTHETIC-MCP-137'}]}:{};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:p.id,result})+'\\n')});`);
  const mcpDocument={enabled:true,servers:{synthetic:{enabled:false,transport:'stdio',command:process.execPath,args:[mcpScript],trustScope:'user'}}};
  await page.getByRole('tab',{name:'法律数据 MCP',exact:true}).click();await page.locator('summary').filter({hasText:'外部工具高级设置'}).click();const editor=page.getByLabel('MCP 配置 JSON',{exact:true});await editor.waitFor();await page.waitForFunction(()=>document.querySelector('textarea[aria-label="MCP 配置 JSON"]')?.value.includes('servers'));
  await editor.fill(JSON.stringify(mcpDocument));await page.getByRole('button',{name:'保存并重新连接',exact:true}).click();await page.getByText(/已保存并重新连接：/).waitFor();check('MCP-disabled-no-spawn','saving a disabled MCP server does not start its process',!existsSync(marker)&&JSON.parse(readFileSync(mcp.path,'utf8')).servers.synthetic.enabled===false);
  mcpDocument.servers.synthetic.enabled=true;await editor.fill(JSON.stringify(mcpDocument));await page.getByRole('button',{name:'保存并重新连接',exact:true}).click();await page.getByText(/已保存并重新连接：/).waitFor();let mcpCatalog;
  for(let i=0;i<120;i++){mcpCatalog=await request('/v1/runtime/mcp/catalog');if(JSON.stringify(mcpCatalog).includes('synthetic_echo'))break;await new Promise(done=>setTimeout(done,100))}
  check('MCP-enable-reloads-real-SDK','normal settings save restarts into the real SDK-backed server catalog',existsSync(marker)&&JSON.stringify(mcpCatalog).includes('synthetic_echo'));
  holdModel=true;const mcpThread=await request('/v1/threads',{title:'合成 MCP 网关测试',mode:'agent'}),heldTurn=await request('/v1/threads/'+mcpThread.id+'/turns',{prompt:'合成进行中回合供工具审批归属',mode:'agent',clientRequestId:'synthetic-mcp-137'});
  const called=await request('/v1/runtime/mcp/call',{threadId:mcpThread.id,toolId:'synthetic/synthetic_echo',arguments:{}});check('MCP-real-tool-call','the reloaded server executes through the existing runtime MCP pipeline in a real running turn',JSON.stringify(called).includes('SYNTHETIC-MCP-137'));await request('/v1/threads/'+mcpThread.id+'/turns/'+heldTurn.turnId+'/interrupt',{});holdModel=false;
  await page.getByRole('tab',{name:'模型',exact:true}).click();await page.getByRole('button',{name:/^自定义/}).click();await page.getByRole('button',{name:'删除并停用',exact:true}).click();await page.getByText(/密钥已删除，旧模型连接已停用/).waitFor();catalog=await request('/v1/runtime/models');check('delete-stops-old-key','deleting the active key restarts the runtime with no inherited provider credential',catalog.configured===false&&settings.get().agents.juscite.apiKey==='');
  await page.screenshot({path:join(artifacts,'gateway-wide.png'),fullPage:true});await page.setViewportSize({width:520,height:850});check('narrow-no-overflow','normal gateway has no horizontal overflow at 520px',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:join(artifacts,'gateway-narrow.png'),fullPage:true});if(errors.length)console.error('BROWSER ERRORS',errors);check('no-browser-errors','the ordinary settings and P client produce no browser exceptions',errors.length===0);
 }catch(e){console.error('NATIVE LOGS',logs.slice(-10));throw e}
 finally{Module._load=oldLoad;await browser?.close();await native?.stop();if(server){server.closeAllConnections();await new Promise(done=>server.close(done))}}
 process.exitCode=finish('PROBE-137-GATEWAY');
}


