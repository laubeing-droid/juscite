#!/usr/bin/env node
// @cat: 守卫
/** Real Pi SDK HTTP adapters; synthetic loopback only. No product main, real key or remote transport. */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createServer} from 'node:http'
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const repo=fileURLToPath(new URL('..',import.meta.url)),args=process.argv.slice(2),option=args.indexOf('--runtime-dir')
assert.ok(option>=0&&args[option+1],'--runtime-dir must identify the compiled runtime under test')
const dist=resolve(args[option+1])
if(args[0]!=='--worker'){
 mkdirSync(join(repo,'probes/out'),{recursive:true});const root=mkdtempSync(join(repo,'probes/out/pi-local-outbound-'))
 for(const part of ['home/AppData/Roaming','home/AppData/Local','tmp'])mkdirSync(join(root,part),{recursive:true})
 const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
 Object.assign(env,{HOME:join(root,'home'),USERPROFILE:join(root,'home'),APPDATA:join(root,'home/AppData/Roaming'),LOCALAPPDATA:join(root,'home/AppData/Local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),JUSCITE_SKIP_LOCAL_ENV:'1'})
 console.log('ARTIFACTS='+root)
 const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--worker',root,'--runtime-dir',dist],{env,cwd:root,stdio:'inherit',windowsHide:true,timeout:60000})
 if(child.error)throw child.error
 process.exitCode=child.status??1
}else{
 const root=args[1],{createPiModels}=await import(pathToFileURL(join(dist,'delegate/pi-delegate.js')).href)
 const formats=['chat_completions','responses','messages'],entries=['stream','streamSimple'],modelId='synthetic-local-policy',prompt='SYNTHETIC-PI-LOCAL-BOUNDARY',answer='SYNTHETIC-LOCAL-REPLY',key='SYNTHETIC-NOT-A-REAL-KEY'
 const planned=[...formats.map(f=>'loopback-'+f+'-both-entrypoints'),'ipv6-loopback','remote-early-six-requests','non-numeric-loopback-refused','redirect-external','redirect-second-loopback','dynamic-gate-before-send','dynamic-gate-before-retry','abort-signal-preserved']
 const results=[],hits=[],origins=new Set(),servers=[],nativeFetch=globalThis.fetch
 let callerFetch=0,unexpectedRemote=0,unsafeRedirect=0,retryFixture=false,retryTransports=0,held
 const check=async(id,work)=>{try{await work();results.push({id,status:'PASS'});console.log('PASS '+id)}catch(error){results.push({id,status:'FAIL',error:error.message});console.log('FAIL '+id+': '+error.message)}}
 const make=(baseUrl,format='chat_completions',enabled=true)=>{
  const settings={baseUrl,apiKey:key,model:modelId,endpointFormat:format},bundle=createPiModels(settings,{primary:modelId,pro:modelId,flash:modelId,entries:[modelId]}),gate={enabled,calls:0,blocked:0}
  bundle.setOutboundGate(()=>{gate.calls++;if(gate.enabled){gate.blocked++;throw Object.assign(Error('policy_blocked: synthetic outbound disabled'),{code:'policy_blocked'})}})
  return{...bundle,gate}
 }
 const invoke=async(bundle,entry='streamSimple',options={})=>{const models=await bundle.ensureModels();return models[entry](models.getModels()[0],{messages:[{role:'user',content:prompt,timestamp:1}]},{maxRetries:0,timeoutMs:3000,signal:AbortSignal.timeout(4000),headers:{'x-synthetic-header':'retained'},fetch:async()=>{callerFetch++;return new Response('caller fetch must not run')},...options}).result()}
 const text=message=>message.content.filter(row=>row.type==='text').map(row=>row.text).join('')
 const handler=async(req,res)=>{
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks)),record={path:req.url,body,authorization:req.headers.authorization,xApiKey:req.headers['x-api-key'],header:req.headers['x-synthetic-header']};hits.push(record)
   if(req.url.startsWith('/redirect-external/')){res.writeHead(302,{location:'https://synthetic.invalid/redirect-sink'});return res.end()}
   if(req.url.startsWith('/redirect-local/')){res.writeHead(302,{location:secondOrigin+'/redirect-sink'});return res.end()}
   if(req.url.startsWith('/hold/')){res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();held?.();return}
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
   const frame=(type,value)=>res.write((type?'event: '+type+'\n':'')+'data: '+JSON.stringify(value)+'\n\n')
   if(req.url.endsWith('/responses')){
    const item={id:'msg_synthetic',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:answer,annotations:[]}]}
    frame('response.created',{type:'response.created',response:{id:'resp_synthetic'}})
    frame('response.output_item.added',{type:'response.output_item.added',output_index:0,item:{...item,content:[]}})
    frame('response.output_text.delta',{type:'response.output_text.delta',output_index:0,content_index:0,delta:answer})
    frame('response.output_item.done',{type:'response.output_item.done',output_index:0,item})
    frame('response.completed',{type:'response.completed',response:{id:'resp_synthetic',status:'completed',model:modelId,output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}}})
   }else if(req.url.startsWith('/v1/messages')){
    frame('message_start',{type:'message_start',message:{id:'msg_synthetic',type:'message',role:'assistant',model:modelId,content:[],usage:{input_tokens:1,output_tokens:0}}})
    frame('content_block_start',{type:'content_block_start',index:0,content_block:{type:'text',text:''}})
    frame('content_block_delta',{type:'content_block_delta',index:0,delta:{type:'text_delta',text:answer}})
    frame('content_block_stop',{type:'content_block_stop',index:0})
    frame('message_delta',{type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:1}})
    frame('message_stop',{type:'message_stop'})
   }else{
    for(const[delta,finish_reason]of[[{role:'assistant'},null],[{content:answer},null],[{},'stop']])frame('',{id:'chat_synthetic',object:'chat.completion.chunk',created:1,model:modelId,choices:[{index:0,delta,finish_reason}]})
    res.write('data: [DONE]\n\n')
   }
   res.end()
  }catch(error){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:error.message}}))}
 }
 const listen=async(server,host)=>{servers.push(server);await new Promise((done,reject)=>{server.once('error',reject);server.listen(0,host,done)});const origin='http://'+(host==='::1'?'[::1]':host)+':'+server.address().port;origins.add(origin);return origin}
 let secondOrigin,secondHits=0
 try{
  const origin=await listen(createServer(handler),'127.0.0.1')
  secondOrigin=await listen(createServer((req,res)=>{secondHits++;res.end('unexpected redirect destination')}),'127.0.0.1')
  // Observation plus a safety stop: never change arguments or forward an unsafe redirect/remote request.
  globalThis.fetch=async(input,init)=>{
   const url=new URL(input instanceof Request?input.url:String(input))
   if(init?.redirect!=='error'){unsafeRedirect++;throw Error('probe_refused_unsafe_redirect')}
   if(!origins.has(url.origin)){
    if(retryFixture&&url.hostname==='synthetic.invalid'){retryTransports++;return new Response('{"error":{"message":"synthetic retry"}}',{status:429,headers:{'content-type':'application/json','retry-after-ms':'1'}})}
    unexpectedRemote++;throw Error('probe_refused_remote_transport')
   }
   return nativeFetch(input,init)
  }
  for(const format of formats)await check('loopback-'+format+'-both-entrypoints',async()=>{
   const bundle=make(origin,format),before=hits.length,callerBefore=callerFetch
   for(const entry of entries){const result=await invoke(bundle,entry);assert.equal(result.stopReason,'stop',result.errorMessage);assert.equal(text(result),answer)}
   const rows=hits.slice(before);assert.equal(rows.length,2);assert.equal(bundle.gate.calls,0);assert.equal(callerFetch,callerBefore)
   for(const row of rows){assert.equal(row.body.model,modelId);assert.ok(JSON.stringify(row.body).includes(prompt));assert.equal(row.header,'retained');assert.equal(format==='messages'?row.xApiKey:row.authorization,format==='messages'?key:'Bearer '+key)}
  })
  await check('ipv6-loopback',async()=>{const origin6=await listen(createServer(handler),'::1'),bundle=make(origin6);for(const entry of entries){const result=await invoke(bundle,entry);assert.equal(result.stopReason,'stop',result.errorMessage);assert.equal(text(result),answer)}assert.equal(bundle.gate.calls,0)})
  await check('remote-early-six-requests',async()=>{
   const before=unexpectedRemote,callerBefore=callerFetch
   for(const format of formats)for(const entry of entries){const bundle=make('https://synthetic.invalid',format),result=await invoke(bundle,entry);assert.equal(result.stopReason,'error');assert.match(result.errorMessage,/policy_blocked/);assert.equal(bundle.gate.blocked,1)}
   assert.equal(unexpectedRemote,before);assert.equal(callerFetch,callerBefore)
  })
  await check('non-numeric-loopback-refused',async()=>{for(const base of ['http://localhost:9','http://127.0.0.1.synthetic.invalid:9','http://127.0.0.1@synthetic.invalid:9']){const bundle=make(base),result=await invoke(bundle);assert.equal(result.stopReason,'error');assert.equal(bundle.gate.blocked,1)}assert.equal(unexpectedRemote,0)})
  for(const label of ['external','second-loopback'])await check('redirect-'+label,async()=>{
   const before=hits.length,remoteBefore=unexpectedRemote,secondBefore=secondHits,bundle=make(origin+(label==='external'?'/redirect-external':'/redirect-local')),result=await invoke(bundle)
   assert.equal(result.stopReason,'error');assert.equal(hits.length,before+1);assert.equal(secondHits,secondBefore);assert.equal(unexpectedRemote,remoteBefore);assert.equal(unsafeRedirect,0)
  })
  await check('dynamic-gate-before-send',async()=>{const bundle=make('https://synthetic.invalid','chat_completions',false),before=unexpectedRemote,result=await invoke(bundle,'streamSimple',{onPayload:()=>{bundle.gate.enabled=true}});assert.equal(result.stopReason,'error');assert.equal(bundle.gate.blocked,1);assert.equal(unexpectedRemote,before)})
  await check('dynamic-gate-before-retry',async()=>{
   const bundle=make('https://synthetic.invalid','chat_completions',false),before=unexpectedRemote;let saw429=false;retryFixture=true
   try{const result=await invoke(bundle,'streamSimple',{maxRetries:1,onResponse:response=>{if(response.status===429){saw429=true;bundle.gate.enabled=true}}});assert.equal(result.stopReason,'error');assert.equal(saw429,true);assert.equal(retryTransports,1);assert.equal(bundle.gate.blocked,1);assert.equal(unexpectedRemote,before)}finally{retryFixture=false}
  })
  await check('abort-signal-preserved',async()=>{
   const bundle=make(origin+'/hold'),controller=new AbortController(),started=new Promise(done=>{held=done}),pending=invoke(bundle,'streamSimple',{signal:controller.signal})
   const timer=setTimeout(()=>controller.abort(),3000)
   try{await Promise.race([started,pending.then(()=>{throw Error('stream ended before reaching the local hold server')})]);controller.abort();const result=await pending;assert.equal(result.stopReason,'aborted');assert.equal(bundle.gate.calls,0)}finally{clearTimeout(timer);controller.abort();held=undefined}
  })
 }catch(error){console.log('FATAL '+error.message)}finally{
  globalThis.fetch=nativeFetch
  for(const server of servers){server.closeAllConnections();if(server.listening)await new Promise(done=>server.close(done))}
 }
 const passed=results.filter(r=>r.status==='PASS').length,failed=results.length-passed,notRun=planned.filter(id=>!results.some(r=>r.id===id))
 writeFileSync(join(root,'results.json'),JSON.stringify({dist,planned:planned.length,passed,failed,notRun,results,unexpectedRemote,unsafeRedirect,retryTransports,scope:'Real SDK and native loopback HTTP; first retry 429 is an in-memory synthetic transport, never a real remote request.'},null,2))
 console.log(`PI-LOCAL-OUTBOUND ${passed}/${planned.length} PASS; ${failed} FAIL; ${notRun.length} NOT_RUN`)
 process.exitCode=passed===planned.length?0:1
}
