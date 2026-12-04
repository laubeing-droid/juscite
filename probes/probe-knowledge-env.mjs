#!/usr/bin/env node
/** Real KS child, synthetic parent secrets/dotenv and local model; refuses unsafe spawn before execution. */
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import {createServer} from 'node:http'
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,rmSync} from 'node:fs'
import {tmpdir,devNull} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-knowledge-env-'))
 try{
  for(const dir of['roaming','local','tmp'])mkdirSync(join(root,dir))
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))
  Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),JUSCITE_SKIP_LOCAL_ENV:'1'})
  const result=childProcess.spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:90000});if(result.error)throw result.error;process.exitCode=result.status??1
 }finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true,maxRetries:15})}
}else{
 const root=process.argv[3],poison=join(root,'synthetic.env'),marker=join(root,'node-options-executed'),preload=join(root,'synthetic-preload.cjs')
 writeFileSync(poison,'KNOWLEDGE_SERVICE_KEY=SYNTHETIC-DOTENV-POISON\nAPI_PREFIX=/poison\n')
 writeFileSync(preload,'require("node:fs").writeFileSync('+JSON.stringify(marker)+',"synthetic");')
 Object.assign(process.env,{DOTENV_CONFIG_PATH:poison,NODE_OPTIONS:'--require '+JSON.stringify(preload),LANGFUSE_SECRET_KEY:'SYNTHETIC-PARENT-LANGFUSE',KNOWLEDGE_CLICKHOUSE_ENABLED:'true',KNOWLEDGE_CLICKHOUSE_URL:'https://synthetic.invalid',KNOWLEDGE_SERVICE_KEY:'SYNTHETIC-PARENT-SERVICE',JUSCITE_API_KEY:'SYNTHETIC-PARENT-PROVIDER',OTHER_PROVIDER_API_KEY:'SYNTHETIC-OTHER-PROVIDER',LLM_API_KEY:'SYNTHETIC-PARENT-LLM',LLM_MODEL:'SYNTHETIC-PARENT-MODEL'})
 let passed=0,requests=0,capturedEnv;const check=(name,ok)=>{assert.ok(ok,name);passed++;console.log('PASS '+name)}
 const model=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);const text=Buffer.concat(chunks).toString();requests++
  assert.equal(req.headers.authorization,'Bearer SYNTHETIC-CFG-ONLY')
  const content=/output FILE blocks/i.test(text)?'<<<FILE path="wiki/sources/isolation.md">>>\n---\ntype: source\ntitle: Synthetic isolation\ndescription: Synthetic only\nsources: ["isolation.md"]\n---\n# Isolation\nSYNTHETIC ISOLATION.\n<<<END>>>':'Synthetic extraction plan.'
  res.setHeader('content-type','application/json');res.end(JSON.stringify({id:'synthetic',object:'chat.completion',model:'synthetic-model',choices:[{index:0,message:{role:'assistant',content},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}))
 })
 await new Promise(done=>model.listen(0,'127.0.0.1',done))
 const original=childProcess.spawn
 childProcess.spawn=function(executable,args,options){
  capturedEnv=options.env
  check('parent-provider-telemetry-service-and-Node-options-not-in-child',['NODE_OPTIONS','LANGFUSE_SECRET_KEY','KNOWLEDGE_CLICKHOUSE_ENABLED','KNOWLEDGE_CLICKHOUSE_URL','KNOWLEDGE_SERVICE_KEY','JUSCITE_API_KEY','OTHER_PROVIDER_API_KEY'].every(key=>!(key in capturedEnv)))
  check('dotenv-forced-to-platform-null-device',capturedEnv.DOTENV_CONFIG_PATH===devNull)
  check('existing-cfg-LLM-and-path-contract-kept',capturedEnv.LLM_API_KEY==='SYNTHETIC-CFG-ONLY'&&capturedEnv.LLM_MODEL==='synthetic-model'&&capturedEnv.LLM_MODE==='custom'&&capturedEnv.PORT==='0'&&capturedEnv.KNOWLEDGE_DATA_DIR===join(root,'data')&&capturedEnv.KNOWLEDGE_DB_PATH===join(root,'data/knowledge.db'))
  check('required-OS-and-synthetic-homes-kept',['SystemRoot','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP'].filter(key=>process.env[key]).every(key=>capturedEnv[key]===process.env[key]))
  return original.call(this,executable,args,options)
 };syncBuiltinESMExports()
 const {KsHost,normalizeKsConfig}=await import('../plugins/dsh-engine/knowledge/ks-host.mjs')
 const ks=new KsHost(normalizeKsConfig({dataDir:join(root,'data'),llm:{baseUrl:'http://127.0.0.1:'+model.address().port+'/v1',apiKey:'SYNTHETIC-CFG-ONLY',model:'synthetic-model'}}),()=>{throw Error('synthetic-no-external-egress')})
 try{
  await ks.start();check('actual-KS-ready-with-poison-parent',ks.ready&&await ks.health())
  const wiki=await ks.ensureWiki();check('actual-API-ignores-poison-dotenv-and-service-auth',typeof wiki==='string'&&wiki.length>0&&!existsSync(marker))
  await ks.call('/wiki/raw/write',{team_id:'local',wiki_id:wiki,files:[{filename:'isolation.md',content:'SYNTHETIC ISOLATION.',encoding:'utf8'}]});await ks.call('/wiki/ingest',{team_id:'local',wiki_id:wiki})
  const until=Date.now()+45000;let state
  do{state=await ks.call('/wiki/get',{team_id:'local',wiki_id:wiki});if(['ready','failed'].includes(state.status))break;await new Promise(done=>setTimeout(done,100))}while(Date.now()<until)
  check('actual-two-stage-local-model-keeps-only-cfg-key',state.status==='ready'&&requests>=2&&!existsSync(marker))
  const child=ks.child;await ks.stop();check('actual-child-exit-and-no-preload-side-effect',(child.exitCode!==null||child.signalCode!==null)&&!existsSync(marker))
  console.log('PROBE-KNOWLEDGE-ENV: '+passed+'/'+passed+' PASS')
 }finally{await ks.stop();childProcess.spawn=original;syncBuiltinESMExports();model.closeAllConnections();await new Promise(done=>model.close(done))}
}
