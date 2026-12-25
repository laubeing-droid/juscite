#!/usr/bin/env node
/** Real SDK transports; synthetic homes/accounts and127.0.0.1 only. */
// @cat: 守卫
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
const repo=fileURLToPath(new URL('..',import.meta.url)),root=mkdtempSync(join(repo,'probes/out/mcp-lazy-sdk-'));
const require=createRequire(join(repo,'runtime/package.json')),sdk=rel=>pathToFileURL(join(repo,'runtime/node_modules/@modelcontextprotocol/sdk/dist/esm',rel)).href;
const pause=ms=>new Promise(done=>setTimeout(done,ms)),cases=[];
const planned=['zero-or-deferred-does-not-load-SDK','zero-or-deferred-does-not-load-Ajv','import-consumes-deadline-before-spawn','M21-changed-during-import-blocks-stdio','close-during-import-never-spawns','closed-provider-does-not-reopen','real-stdio-list-and-call','real-stdio-close-reaps-owned-child',...['sse','streamable-http'].flatMap(transport=>['real-'+transport+'-list-and-call','M21-connected-'+transport+'-denied','real-'+transport+'-cancel-signal']),...['sse','streamable-http'].map(transport=>'close-pending-'+transport+'-under-original5s'),...['sse','streamable-http'].map(transport=>'whole-startup-short-deadline-'+transport),'real-handshake-failure-is-named','preaborted-factory-has-no-child'];
const check=(id,ok)=>{cases.push({id,status:ok?'PASS':'FAIL'});console.log((ok?'PASS ':'FAIL ')+id);assert.ok(ok,id);};
const until=async(predicate,label,ms=5000)=>{const end=performance.now()+ms;while(performance.now()<end){if(await predicate())return;await pause(20);}throw Error(label+' not settled');};
const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
for(const part of ['home/AppData/Roaming','home/AppData/Local','tmp','dsh','coverage'])mkdirSync(join(root,part),{recursive:true});
Object.assign(env,{HOME:join(root,'home'),USERPROFILE:join(root,'home'),APPDATA:join(root,'home/AppData/Roaming'),LOCALAPPDATA:join(root,'home/AppData/Local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),DSH_HOME:join(root,'dsh'),JUSCITE_SKIP_LOCAL_ENV:'1'});
console.log('ARTIFACTS='+root);
const zero=join(root,'zero.mjs');
writeFileSync(zero,`import {McpToolProvider} from ${JSON.stringify(pathToFileURL(join(repo,'runtime/dist/mcp/provider.js')).href)};\nimport {parseMcpConfig} from ${JSON.stringify(pathToFileURL(join(repo,'runtime/dist/mcp/config.js')).href)};\nfor(const raw of [{enabled:false,servers:{}},{enabled:true,servers:{deferred:{enabled:true,transport:'stdio',command:'synthetic-not-run',args:[],prewarm:false}}}]){const p=new McpToolProvider({config:parseMcpConfig(raw),resolvePkulawFallbackToken:()=>undefined});await p.startInitialization();await p.close();}\n`);
const zeroRun=spawnSync(process.execPath,[zero],{cwd:root,env:{...env,NODE_V8_COVERAGE:join(root,'coverage')},encoding:'utf8',windowsHide:true,timeout:20000});
assert.equal(zeroRun.status,0,zeroRun.stderr);
const coverage=readdirSync(join(root,'coverage')).filter(name=>name.endsWith('.json')).flatMap(name=>JSON.parse(readFileSync(join(root,'coverage',name),'utf8')).result.map(row=>row.url));
check('zero-or-deferred-does-not-load-SDK',!coverage.some(url=>/node_modules\/@modelcontextprotocol\/sdk\//.test(url)));
check('zero-or-deferred-does-not-load-Ajv',!coverage.some(url=>/node_modules\/ajv(?:-formats)?\//.test(url)));
const {McpToolProvider,createSdkMcpClient}=await import(pathToFileURL(join(repo,'runtime/dist/mcp/provider.js')).href);
const {parseMcpConfig}=await import(pathToFileURL(join(repo,'runtime/dist/mcp/config.js')).href);
const providers=[],stdioPids=[],transports=[],servers=[],sockets=new Set();let failure;
const config=server=>parseMcpConfig({enabled:true,servers:{synthetic:{enabled:true,timeoutMs:30000,...server}}});
const provider=(server,extra={})=>{const p=new McpToolProvider({config:config(server),resolvePkulawFallbackToken:()=>undefined,...extra});providers.push(p);return p;};
const marker=join(root,'stdio-start.json'),fixture=join(root,'stdio.mjs');
writeFileSync(fixture,`import{writeFileSync}from'node:fs';import{createRequire}from'node:module';import{McpServer}from ${JSON.stringify(sdk('server/mcp.js'))};import{StdioServerTransport}from ${JSON.stringify(sdk('server/stdio.js'))};const require=createRequire(${JSON.stringify(join(repo,'runtime/package.json'))});const{z}=require('zod');writeFileSync(process.argv[2],JSON.stringify({pid:process.pid,ppid:process.ppid}));const server=new McpServer({name:'synthetic-stdio',version:'1'});server.registerTool('echo',{inputSchema:{text:z.string()},annotations:{readOnlyHint:true}},async({text})=>({content:[{type:'text',text}]}));await server.connect(new StdioServerTransport());`);
const stdio={transport:'stdio',command:process.execPath,args:[fixture,marker],env};
try{
 await assert.rejects(createSdkMcpClient('short-import',{...config(stdio).servers.synthetic,timeoutMs:1}),/startup timed out/);check('import-consumes-deadline-before-spawn',!existsSync(marker));
 let firstGate=0;const late=provider(stdio,{assertOutbound:()=>{firstGate++;}}),lateStart=late.startInitialization();
 late.setAssertOutbound(()=>{throw Error('synthetic privacy_outbound_blocked');});await lateStart;
 check('M21-changed-during-import-blocks-stdio',firstGate===1&&!existsSync(marker)&&late.snapshot().servers[0].status==='error'&&/privacy_outbound_blocked/.test(late.snapshot().servers[0].lastError));await late.close();
 const cancelledImport=provider(stdio),initializing=cancelledImport.startInitialization(),closedAt=performance.now();await cancelledImport.close();await initializing;
 check('close-during-import-never-spawns',!existsSync(marker)&&performance.now()-closedAt<5000);await cancelledImport.ensureToolRecord('synthetic/echo');check('closed-provider-does-not-reopen',!existsSync(marker));
 const {McpServer}=await import(sdk('server/mcp.js')),{SSEServerTransport}=await import(sdk('server/sse.js')),{StreamableHTTPServerTransport}=await import(sdk('server/streamableHttp.js'));
 const {z}=require('zod');let slowEntered=0,slowCancelled=0,hangHttp=0,hangSse=0,closedHangs=0;
 const makeServer=()=>{const s=new McpServer({name:'synthetic-http',version:'1'});s.registerTool('echo',{inputSchema:{text:z.string()},annotations:{readOnlyHint:true}},async({text})=>({content:[{type:'text',text}]}));s.registerTool('slow',{inputSchema:{},annotations:{readOnlyHint:true}},async(_,extra)=>{slowEntered++;await new Promise(done=>{if(extra.signal.aborted){slowCancelled++;done();}else extra.signal.addEventListener('abort',()=>{slowCancelled++;done();},{once:true});});return{content:[{type:'text',text:'synthetic cancelled'}]};});servers.push(s);return s;};
 let sseTransport;const httpSessions=new Map();
 const http=createServer(async(req,res)=>{try{
  if(req.url==='/hang-http'){hangHttp++;res.once('close',()=>closedHangs++);return;}
  if(req.url==='/hang-sse'){hangSse++;res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();res.once('close',()=>closedHangs++);return;}
  if(req.url==='/bad'){res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:'synthetic handshake rejected'}));return;}
  if(req.method==='GET'&&req.url==='/sse'){sseTransport=new SSEServerTransport('/messages',res);transports.push(sseTransport);await makeServer().connect(sseTransport);return;}
  if(req.method==='POST'&&req.url.startsWith('/messages')){await sseTransport.handlePostMessage(req,res);return;}
  if(req.url==='/http'){const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString('utf8')):undefined;let transport=httpSessions.get(req.headers['mcp-session-id']);if(body?.method==='initialize'){const session='synthetic-mcp-session-'+transports.length;transport=new StreamableHTTPServerTransport({sessionIdGenerator:()=>session,enableJsonResponse:true});transports.push(transport);httpSessions.set(session,transport);await makeServer().connect(transport);}if(!transport){res.writeHead(404);res.end();return;}await transport.handleRequest(req,res,body);return;}
  res.writeHead(404);res.end();
 }catch(error){if(!res.headersSent)res.writeHead(500);res.end(String(error));}});
 http.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));});await new Promise(done=>http.listen(0,'127.0.0.1',done));const base='http://127.0.0.1:'+http.address().port;
 try{
  const serial=provider(stdio);await serial.startInitialization();check('real-stdio-list-and-call',(await serial.callTool('synthetic/echo',{text:'合成stdio'})).content[0].text==='合成stdio');stdioPids.push(JSON.parse(readFileSync(marker,'utf8')).pid);await serial.close();
  check('real-stdio-close-reaps-owned-child',stdioPids.every(pid=>{try{process.kill(pid,0);return false;}catch(error){return error.code==='ESRCH';}}));
  for(const [transport,path]of [['sse','/sse'],['streamable-http','/http']]){
   let allowed=true;const p=provider({transport,url:base+path,headers:{Authorization:'Bearer synthetic-only'},env:{}},{assertOutbound:()=>{if(!allowed)throw Error('synthetic privacy_outbound_blocked');}});await p.startInitialization();
   check('real-'+transport+'-list-and-call',(await p.callTool('synthetic/echo',{text:'合成'+transport})).content[0].text==='合成'+transport);
   allowed=false;await assert.rejects(p.callTool('synthetic/echo',{text:'not sent'}),/privacy_outbound_blocked/);check('M21-connected-'+transport+'-denied',true);allowed=true;
   const controller=new AbortController(),entered=slowEntered,interrupted=p.callTool('synthetic/slow',{}, {signal:controller.signal}).then(value=>({value,error:undefined}),error=>({error}));await until(()=>slowEntered>entered,'actual tool start');controller.abort();assert.ok((await interrupted).error);await until(()=>slowCancelled>=slowEntered,'actual SDK cancellation');check('real-'+transport+'-cancel-signal',true);await p.close();
  }
  for(const [transport,path,counter]of [['sse','/hang-sse',()=>hangSse],['streamable-http','/hang-http',()=>hangHttp]]){
   const p=provider({transport,url:base+path,headers:{},env:{}}),init=p.startInitialization();await until(()=>counter()>0,'actual pending handshake');const began=performance.now(),before=closedHangs;await p.close();await init;await until(()=>closedHangs>before,'owned handshake socket close');check('close-pending-'+transport+'-under-original5s',performance.now()-began<5000);
  }
  for(const [transport,path]of [['sse','/hang-sse'],['streamable-http','/hang-http']]){const before=closedHangs,p=provider({transport,url:base+path,headers:{},env:{},timeoutMs:160});await p.startInitialization();await until(()=>closedHangs>before,'timed-out SDK socket close');check('whole-startup-short-deadline-'+transport,p.snapshot().servers[0].status==='error'&&/startup timed out after 160ms/.test(p.snapshot().servers[0].lastError));await p.close();}
  const failing=provider({transport:'streamable-http',url:base+'/bad',headers:{},env:{}});await failing.startInitialization();check('real-handshake-failure-is-named',failing.snapshot().servers[0].status==='error');await failing.close();
  const already=new AbortController();already.abort();await assert.rejects(createSdkMcpClient('cancelled',config(stdio).servers.synthetic,undefined,already.signal));check('preaborted-factory-has-no-child',stdioPids.every(pid=>{try{process.kill(pid,0);return false;}catch(error){return error.code==='ESRCH';}}));
 }finally{await Promise.all(providers.map(p=>p.close()));await Promise.all(servers.map(s=>s.close()));await Promise.all(transports.map(t=>t.close()));for(const socket of sockets)socket.destroy();http.closeAllConnections();await new Promise(done=>http.close(done));}
}catch(error){failure=error;console.error(error.stack);process.exitCode=1;}
finally{await Promise.all(providers.map(p=>p.close()));writeFileSync(join(root,'receipt.json'),JSON.stringify({syntheticOnly:true,cases:planned.map(id=>cases.find(row=>row.id===id)||{id,status:'NOT_RUN'}),stdioPids,failure:failure?.message},null,2));}
console.log('MCP-SDK-LAZY '+cases.filter(row=>row.status==='PASS').length+'/'+planned.length+' PASS; '+(planned.length-cases.length)+' NOT_RUN');
