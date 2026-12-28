#!/usr/bin/env node
/** Native MCP owner + actual IPC registry and runtime parser; synthetic credentials only.
 * Electron transport and OS encryption are doubles; installed application NOT_RUN.
 * @cat: 守卫
 */
import assert from 'node:assert/strict';
import Module,{createRequire} from 'node:module';
import {mkdtempSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {makeChecks,REPO_ROOT} from './rig.mjs';
import {loadMcpConfig} from '../runtime/dist/mcp/config.js';
const root=mkdtempSync(join(tmpdir(),'juscite-137-mcp-')),require=createRequire(join(REPO_ROOT,'shell-source/package.json'));
const {buildSync}=require('esbuild'),{check,finish}=makeChecks(),handlers=new Map();
const original=Module._load;
let SettingsStore,McpConfigurationOwner,registerIpc,SECRET_MASK;
try{
 for(const name of ['settings','mcp-configuration','ipc'])buildSync({entryPoints:[join(REPO_ROOT,'shell-source/src/main',name+'.ts')],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:join(root,name+'.cjs'),logLevel:'error'});
 Module._load=function(name,parent,main){return name==='electron'?{app:{getPath:()=>root},ipcMain:{handle:(name,handler)=>handlers.set(name,handler),on(){},removeAllListeners(){}},safeStorage:{isEncryptionAvailable:()=>false}}:original.call(this,name,parent,main)};
 ({SettingsStore,SECRET_MASK}=require(join(root,'settings.cjs')));({McpConfigurationOwner}=require(join(root,'mcp-configuration.cjs')));({registerIpc}=require(join(root,'ipc.cjs')));
}finally{Module._load=original}
const path=join(root,'private','mcp.json'),owner=new McpConfigurationOwner(path),settings=new SettingsStore(root,()=>{});settings.prepareSecrets();
let login=true,elevated=false;
registerIpc({settings,mcpConfiguration:owner,runtime:{protectionConfigured:()=>true,checkAccess:async step=>({ok:login&&(!step||elevated),error:login?'access_step_up_required':'access_login_required'})},logs:{append:()=>{}},getMainWindow:()=>null,broadcast:()=>{}});
const invoke=(name,body)=>handlers.get(name)({},body);
try{
 check('default-off','missing configuration is an honest disabled document',JSON.parse((await invoke('deepseek:config:read')).content).enabled===false&&!existsSync(path));
 const config={enabled:true,servers:{synthetic:{enabled:false,transport:'streamable-http',url:'http://127.0.0.1:1/mcp',headers:{Authorization:'Bearer synthetic-137-mcp'},env:{SYNTHETIC_KEY:'synthetic-137-env'}}}};
 login=false;
 await assert.rejects(invoke('deepseek:config:write',JSON.stringify(config)),/access_login_required/);check('login-guard','unauthenticated configuration writes cannot create the file',!existsSync(path));
 login=true;await assert.rejects(invoke('deepseek:config:write',JSON.stringify(config)),/access_step_up_required/);check('step-up','ordinary login cannot replace MCP execution or credentials',!existsSync(path));
 elevated=true;const saved=await invoke('deepseek:config:write',JSON.stringify(config));check('actual-owner-write','the existing preload string payload reaches the native file owner',saved.ok&&saved.path===path&&JSON.parse(readFileSync(path,'utf8')).servers.synthetic.headers.Authorization==='Bearer synthetic-137-mcp');
 const parsed=loadMcpConfig({dataDir:root,env:{JUSCITE_MCP_CONFIG:path}});check('same-runtime-parser','the actual runtime parser consumes this one file and preserves default-off server state',!parsed.error&&parsed.config.enabled&&parsed.config.servers.synthetic.enabled===false);
 elevated=false;const redacted=await invoke('deepseek:config:read');check('masked-read','expired step-up masks both header and environment values',!redacted.content.includes('synthetic-137-mcp')&&!redacted.content.includes('synthetic-137-env')&&JSON.parse(redacted.content).servers.synthetic.headers.Authorization==='Bearer '+SECRET_MASK);
 elevated=true;const preserved=JSON.parse(redacted.content);preserved.servers.synthetic.enabled=true;await invoke('deepseek:config:write',JSON.stringify(preserved));check('masked-toggle','editing a bound server preserves its existing private credentials',JSON.parse(readFileSync(path,'utf8')).servers.synthetic.headers.Authorization==='Bearer synthetic-137-mcp');
 const old=readFileSync(path,'utf8');preserved.servers.synthetic.url='http://127.0.0.1:2/mcp';await assert.rejects(invoke('deepseek:config:write',JSON.stringify(preserved)),/原服务器/);check('no-rebinding','masked credentials cannot move to a changed endpoint',readFileSync(path,'utf8')===old);
 const wrong={enabled:true,servers:{synthetic:{transport:'streamable-http',url:'file:///synthetic'}}};await assert.rejects(invoke('deepseek:config:write',JSON.stringify(wrong)),/HTTP/);check('invalid-no-overwrite','invalid external configuration leaves the current file intact',readFileSync(path,'utf8')===old);
 await assert.rejects(invoke('deepseek:config:write','not JSON'),/JSON/);check('parse-failure','invalid JSON fails visibly without partial writes',readFileSync(path,'utf8')===old);
 const fresh=new McpConfigurationOwner(path);check('fresh-reopen','a fresh native owner reopens the persisted state',JSON.parse(fresh.get(true).content).servers.synthetic.enabled===true);
 const revealed=await invoke('deepseek:config:read');check('verified-read','renewed verification exposes the exact saved credential through its owner',JSON.parse(revealed.content).servers.synthetic.env.SYNTHETIC_KEY==='synthetic-137-env');
}finally{rmSync(root,{recursive:true,force:true,maxRetries:5})}
process.exitCode=finish('PROBE-137-MCP-OWNER');
