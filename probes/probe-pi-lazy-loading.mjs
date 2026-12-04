#!/usr/bin/env node
// @cat: 守卫
/** Real Pi SDK; only a synthetic TLA scheduling pause is appended in memory to its root module.
 * No SDK export/Agent/stream is replaced; this is not a startup performance measurement.
 * node probes/probe-pi-lazy-loading.mjs --runtime-dist <fresh absolute dist> --node <private Node>
 */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createServer} from 'node:http'
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {dirname,isAbsolute,join,parse} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const args=process.argv.slice(2),arg=name=>args[args.indexOf(name)+1],dist=arg('--runtime-dist'),node=arg('--node')
assert.ok(args.includes('--runtime-dist')&&isAbsolute(dist),'explicit compiled --runtime-dist required')
assert.ok(args.includes('--node')&&isAbsolute(node),'explicit private --node required')
const plans={cancel:['module-import-does-not-load-sdk','unconfigured-rejects-without-sdk','configured-catalog-does-not-load-sdk','pending-initialization-single-flight','cancel-during-held-sdk-initialization','cancelled-turn-no-agent-or-network','direct-stream-cancel-encoded-by-real-sdk'],concurrent:['concurrent-turns-share-pending-initialization','no-agent-or-network-before-sdk-release','first-executions-use-real-protocol','thread-agent-and-item-ownership','real-model-instance-and-catalog-retained','subsequent-turn-retains-own-history']}
const self=fileURLToPath(import.meta.url)
if(!args.includes('--worker')){
 const repo=fileURLToPath(new URL('..',import.meta.url));mkdirSync(join(repo,'probes/out'),{recursive:true})
 const root=mkdtempSync(join(repo,'probes/out/pi-lazy-')),rounds=[]
 console.log('ARTIFACTS='+root)
 for(const mode of Object.keys(plans)){
  const own=join(root,mode),home=join(own,'home'),roaming=join(home,'AppData/Roaming'),local=join(home,'AppData/Local')
  for(const path of [roaming,local,join(own,'tmp'),join(own,'program-data'),join(own,'data'),join(own,'dsh')])mkdirSync(path,{recursive:true})
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
  Object.assign(env,{HOME:home,USERPROFILE:home,HOMEDRIVE:parse(home).root.slice(0,2),HOMEPATH:home.slice(2),APPDATA:roaming,LOCALAPPDATA:local,ProgramData:join(own,'program-data'),TEMP:join(own,'tmp'),TMP:join(own,'tmp'),DSH_CONFIG_HOME:join(own,'dsh'),JUSCITE_DATA_ROOT:join(own,'data'),JUSCITE_RUNTIME_DATA_DIR:join(own,'data'),JUSCITE_SKIP_LOCAL_ENV:'1'})
  const result=spawnSync(node,[self,'--worker',mode,'--root',own,'--runtime-dist',dist,'--node',node],{env,cwd:own,stdio:'inherit',windowsHide:true,timeout:60000})
  const path=join(own,'result.json'),receipt=(()=>{try{return JSON.parse(readFileSync(path,'utf8'))}catch{return{results:plans[mode].map(id=>({id,status:'NOT_RUN'}))}}})()
  rounds.push({mode,pid:result.pid,exitCode:result.status,signal:result.signal,error:result.error?.message,...receipt})
 }
 const results=rounds.flatMap(x=>x.results),counts=Object.fromEntries(['PASS','FAIL','NOT_RUN'].map(status=>[status,results.filter(x=>x.status===status).length]))
 writeFileSync(join(root,'result.json'),JSON.stringify({scope:'synthetic scheduling and real SDK behavior; not startup performance',runtimeDist:dist,node,planned:13,counts,rounds},null,2))
 console.log('RESULT '+JSON.stringify({planned:13,...counts}))
 if(rounds.some(x=>x.exitCode!==0)||counts.FAIL||counts.NOT_RUN)process.exitCode=1
}else{
 const mode=args[args.indexOf('--worker')+1],root=arg('--root'),results=[],pending=[],controllers=[],delegates=[],hits=[]
 const check=(id,work)=>{work();results.push({id,status:'PASS'});console.log('PASS '+id)}
 const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve}}
 const entered=deferred(),release=deferred(),key=Symbol.for('juscite.synthetic.pi.lazy.hold')
 let aiLoads=0,coreLoads=0,aiRootLoads=0,fetchCalls=0,held=false,holdEnabled=false,server,origin
 const nativeFetch=globalThis.fetch
 globalThis[key]=()=>{if(!holdEnabled)return;held=true;entered.resolve();return release.promise}
 const hook=registerHooks({load(url,context,next){
  const result=next(url,context),path=url.replaceAll('\\','/')
  if(path.includes('/@earendil-works/pi-ai/'))aiLoads++
  if(path.includes('/@earendil-works/pi-agent-core/'))coreLoads++
  if(path.endsWith('/@earendil-works/pi-ai/dist/index.js')){
   aiRootLoads++
   return{...result,source:Buffer.from(result.source).toString('utf8')+'\nawait globalThis[Symbol.for("juscite.synthetic.pi.lazy.hold")]();\n'}
  }
  return result
 }})
 const collect=(threadId,prompt)=>{
  const controller=new AbortController(),events=[],items=new Map();controllers.push(controller)
  return{controller,events,items,input:{threadId,turnId:threadId+'-'+prompt,toolPolicy:'none',prompt,signal:controller.signal,approvalPolicy:'auto',emit:(kind,fields)=>{events.push({kind,fields});if(fields?.item)items.set(fields.item.id,fields.item)},createItem:item=>{items.set(item.id,item);return item}}}
 }
 const text=body=>JSON.stringify(body.messages)
 try{
  const {PiDelegate,createPiModels}=await import(pathToFileURL(join(dist,'delegate/pi-delegate.js')).href)
  if(mode==='cancel')check(plans.cancel[0],()=>assert.equal(aiLoads+coreLoads,0))
  server=createServer(async(req,res)=>{
   try{
    const chunks=[];for await(const chunk of req)chunks.push(chunk)
    const body=JSON.parse(Buffer.concat(chunks)),last=[...body.messages].reverse().find(x=>x.role==='user'),marker=['PI-LAZY-B1','PI-LAZY-C1','PI-LAZY-B2'].find(x=>JSON.stringify(last).includes(x))
    assert.ok(marker,'unexpected synthetic prompt');hits.push({path:req.url,body,marker,authorizationPresent:Boolean(req.headers.authorization)})
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
    for(const[delta,finish_reason]of[[{role:'assistant'},null],[{content:'reply-'+marker},null],[{},'stop']])res.write('data: '+JSON.stringify({id:'synthetic-'+marker,object:'chat.completion.chunk',created:1,model:body.model,choices:[{index:0,delta,finish_reason}]})+'\n\n')
    res.end('data: [DONE]\n\n')
   }catch(error){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:error.message}}))}
  })
  await new Promise(done=>server.listen(0,'127.0.0.1',done));origin='http://127.0.0.1:'+server.address().port
  globalThis.fetch=(input,init)=>{assert.equal(new URL(input instanceof Request?input.url:String(input)).origin,origin,'only owned loopback fixture permitted');fetchCalls++;return nativeFetch(input,init)}
  const model='synthetic-pi-lazy',settings={model,baseUrl:origin+'/v1',apiKey:'SYNTHETIC-NOT-A-REAL-KEY',endpointFormat:'chat_completions'},catalog={primary:model,pro:model,flash:model,entries:[model]}
  if(mode==='cancel'){
   const empty=new PiDelegate(undefined,{unconfiguredReason:'model_not_configured: synthetic'});delegates.push(empty)
   const c=collect('empty','EMPTY');let error
   try{await empty.execute(c.input)}catch(value){error=value}
   check(plans.cancel[1],()=>{assert.match(error?.message??'',/model_not_configured/);assert.equal(empty.providersFace(),undefined);assert.equal(aiLoads+coreLoads,0)})
  }
  const bundle=createPiModels(settings,catalog),delegate=new PiDelegate(bundle,{settings,modelCatalog:catalog,tools:[]});delegates.push(delegate)
  if(mode==='cancel')check(plans.cancel[2],()=>{assert.deepEqual(bundle.catalogModels.map(x=>x.id),[model]);assert.deepEqual(delegate.providersFace(),{configured:true,providers:[{id:'juscite-pi',name:'Juscite (Pi)',models:[model]}]});assert.equal(aiLoads+coreLoads,0)})
  holdEnabled=true
  const a=collect('A','PI-LAZY-A-CANCEL'),b=collect('B','PI-LAZY-B1'),c=collect('C','PI-LAZY-C1')
  if(mode==='cancel')pending.push(delegate.execute(a.input))
  else pending.push(delegate.execute(b.input),delegate.execute(c.input))
  const first=bundle.ensureModels(),second=bundle.ensureModels();let settled=false;first.then(()=>settled=true)
  await entered.promise
  if(mode==='cancel'){
   check(plans.cancel[3],()=>{assert.equal(first,second);assert.equal(settled,false);assert.equal(aiRootLoads,1)})
   a.controller.abort()
   check(plans.cancel[4],()=>{assert.equal(held,true);assert.equal(settled,false);assert.equal(fetchCalls,0);assert.equal(coreLoads,0)})
   release.resolve();await Promise.all(pending)
   check(plans.cancel[5],()=>{assert.equal(delegate.agents.size,0);assert.equal(delegate.live.size,0);assert.equal(delegate.steerBuffer.size,0);assert.equal(coreLoads,0);assert.equal(fetchCalls,0);assert.equal(hits.length,0)})
   const stopped=new AbortController();stopped.abort()
   const stream=await bundle.streamFn(bundle.catalogModels[0],{messages:[{role:'user',content:'synthetic already cancelled',timestamp:1}]},{signal:stopped.signal}),final=await stream.result()
   check(plans.cancel[6],()=>{assert.equal(final.stopReason,'aborted');assert.equal(fetchCalls,0);assert.equal(coreLoads,0)})
  }else{
   check(plans.concurrent[0],()=>{assert.equal(first,second);assert.equal(settled,false);assert.equal(aiRootLoads,1)})
   check(plans.concurrent[1],()=>{assert.equal(coreLoads,0);assert.equal(delegate.agents.size,0);assert.equal(fetchCalls,0)})
   release.resolve();await Promise.all(pending)
   check(plans.concurrent[2],()=>{assert.equal(hits.length,2);assert.deepEqual(hits.map(x=>x.marker).sort(),['PI-LAZY-B1','PI-LAZY-C1']);assert.ok(hits.every(x=>x.path==='/v1/chat/completions'&&x.body.model===model&&x.authorizationPresent))})
   check(plans.concurrent[3],()=>{assert.equal(delegate.agents.size,2);assert.notEqual(delegate.agents.get('B').agent,delegate.agents.get('C').agent);for(const col of[b,c]){assert.ok(col.items.size>0);assert.ok([...col.items.values()].every(x=>x.threadId===col.input.threadId));assert.ok([...col.items.values()].some(x=>x.kind==='assistant_text'&&x.text==='reply-'+col.input.prompt));assert.ok(col.events.some(x=>x.kind==='assistant_text_delta'))}})
   const sdkModels=await first,sdkModelsAgain=await bundle.ensureModels()
   check(plans.concurrent[4],()=>{assert.equal(sdkModels,sdkModelsAgain);assert.equal(aiRootLoads,1);assert.equal(settled,true);assert.deepEqual(sdkModels.getModels().map(x=>x.id),bundle.catalogModels.map(x=>x.id))})
   const next=collect('B','PI-LAZY-B2');await delegate.execute(next.input)
   check(plans.concurrent[5],()=>{assert.equal(hits.length,3);const body=text(hits[2].body);assert.ok(body.includes('PI-LAZY-B1')&&body.includes('reply-PI-LAZY-B1')&&body.includes('PI-LAZY-B2'));assert.ok(!body.includes('PI-LAZY-C1'));assert.ok([...next.items.values()].some(x=>x.kind==='assistant_text'&&x.text==='reply-PI-LAZY-B2'))})
  }
 }catch(error){results.push({id:plans[mode][results.length]??'infrastructure',status:'FAIL',error:error.stack??String(error)});console.log('FAIL '+error.message);process.exitCode=1}
 finally{
  for(const controller of controllers)controller.abort();release.resolve();await Promise.allSettled(pending)
  for(const delegate of delegates)clearInterval(delegate.evictTimer)
  globalThis.fetch=nativeFetch;hook.deregister();delete globalThis[key]
  if(server){server.closeAllConnections();await new Promise(done=>server.close(done))}
  const all=plans[mode].map(id=>results.find(x=>x.id===id)??{id,status:'NOT_RUN'})
  writeFileSync(join(root,'result.json'),JSON.stringify({results:all,sdk:{aiLoads,aiRootLoads,coreLoads},fetchCalls,requests:hits.map(x=>({path:x.path,marker:x.marker,model:x.body.model})),scheduling:'real SDK source plus appended in-memory TLA; no export replacement; not performance'},null,2))
 }
}
