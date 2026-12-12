#!/usr/bin/env node
/** #165 real Pi1.7/SQLite/HTTP, synthetic127 SSE only; no product main or installation. */
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const repo=fileURLToPath(new URL('..',import.meta.url))
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-165-pi-'))
 try{
  const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
  for(const name of['roaming','local','tmp'])mkdirSync(join(root,name))
  Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),JUSCITE_SKIP_LOCAL_ENV:'1',JUSCITE_MODEL_STREAM_CONCURRENCY:'4'})
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--worker',root],{env,cwd:repo,stdio:'inherit',windowsHide:true,timeout:60000});if(child.error)throw child.error;process.exitCode=child.status??1
 }finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));rmSync(root,{recursive:true,force:true,maxRetries:10})}
}else{
 const root=process.argv[3],dist=join(repo,'runtime/dist'),imp=name=>import(pathToFileURL(join(dist,name+'.js')).href)
 const [{PiDelegate,createPiModels},{TurnManager},{openStore},{EventBus},{createHttpServer},{ApprovalGate},{UserInputGate},{registerExternalToolNames}]=await Promise.all(['delegate/pi-delegate','delegate/turn-manager','store/db','server/events','server/http-server','server/approval-gate','server/user-input-gate','server/tool-allowlist'].map(imp))
 const {requestCredentials}=await imp('server/request-context')
 let passed=0,failed=0;const check=(name,ok,detail='')=>{ok?passed++:failed++;console.log((ok?'PASS ':'FAIL ')+name+(detail?' :: '+detail:''))}
 const wait=async(predicate,label,ms=6000)=>{const until=Date.now()+ms;while(Date.now()<until){if(await predicate())return true;await new Promise(r=>setTimeout(r,10))}console.log('WAIT_TIMEOUT '+label);return false}
 const requests=[],writes=[],holding=new Set(),pending=new Map(),waveMax={};let inFlight=0,serial=0,activeWave=''
 const contentText=body=>body.messages.map(m=>typeof m.content==='string'?m.content:JSON.stringify(m.content)).join('\n')
 const provider=createServer(async(req,res)=>{
  try{
   assert.equal(req.url,'/chat/completions');const chunks=[];for await(const c of req)chunks.push(c);const bytes=Buffer.concat(chunks),body=JSON.parse(bytes),text=contentText(body),matches=[...text.matchAll(/SYNTHETIC-165 group=(\w+) thread=(\w+) round=(\d+)/g)],marker=matches.at(-1),summary=text.includes('会话压缩助手')
   const group=marker?.[1]||'compact',thread=marker?.[2]||'compact',round=Number(marker?.[3]||0),id='req-'+ ++serial,record={id,group,thread,round,summary,bytes:bytes.length,body};requests.push(record)
   inFlight++;waveMax[activeWave]=Math.max(waveMax[activeWave]||0,inFlight);let settled=false
   res.on('close',()=>{if(!settled){settled=true;inFlight--}pending.delete(id)})
   const reply=()=>{
    if(res.destroyed)return
    const last=body.messages.at(-1),needsTool=!summary&&group!=='compact'&&last.role!=='tool',toolId='shared-call-round-'+round
    const delta=needsTool?{role:'assistant',tool_calls:[{index:0,id:toolId,type:'function',function:{name:'synthetic_write_165',arguments:JSON.stringify({group,thread,round})}}]}:{role:'assistant',content:summary?'FACT-165-HARD：必须逐条引用，原件i0可回查；已核工具结果。':'完成 '+group+'/'+thread+'/'+round}
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'})
    const frame=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',created:1,model:'synthetic-165',choices:[{index:0,delta,finish_reason}]})+'\n\n')
    frame(delta);frame({},needsTool?'tool_calls':'stop');res.write('data: [DONE]\n\n');res.end()
   }
   if(holding.has(thread))pending.set(id,{record,reply});else setTimeout(reply,60)
  }catch(error){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:error.message}}))}
 })
 await new Promise(done=>provider.listen(0,'127.0.0.1',done))
 const settings={baseUrl:'http://127.0.0.1:'+provider.address().port,apiKey:'SYNTHETIC-NOT-A-REAL-KEY',model:'synthetic-165',endpointFormat:'chat_completions'},catalog={primary:settings.model,pro:settings.model,flash:settings.model,entries:[settings.model]}
 registerExternalToolNames(['synthetic_write_165'])
 const store=openStore(join(root,'store')),bus=new EventBus(store),bundle=createPiModels(settings,catalog)
 const delegate=new PiDelegate(bundle,{settings,modelCatalog:catalog,toolDirectory:async context=>[{name:'synthetic_write_165',description:'Synthetic local receipt',parameters:{type:'object',properties:{group:{type:'string'},thread:{type:'string'},round:{type:'number'}},required:['group','thread','round']},execute:async(callId,args)=>{writes.push({callId,...args,owner:context.threadId,turn:context.turnId,cookie:requestCredentials.getStore()?.cookie});return{content:'本机合成写回执 '+context.threadId}}}]},store)
 const turns=new TurnManager(store,bus,delegate,'auto'),server=createHttpServer({config:{host:'127.0.0.1',port:0,dataDir:root,insecure:true,token:'',startedAt:new Date()},store,bus,turns,servedModel:settings.model,modelCatalog:catalog,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),compaction:{schedule(){throw Error('this probe tests idle manual compaction only')},summarizer:delegate.summarizeItems.bind(delegate)}})
 await new Promise(done=>server.listen(0,'127.0.0.1',done))
 const req=async(path,body,cookie='')=>{const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method:body===undefined?'GET':'POST',...(body===undefined?{}:{headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)})});return{status:r.status,json:await r.json()}}
 const create=async id=>{store.createThread({id,title:'同名合成案件',status:'idle',mode:'agent',case_id:'case-'+id,workspace:join(root,id)});return id}
 const start=(id,round,group)=>req('/v1/threads/'+id+'/turns',{prompt:`SYNTHETIC-165 group=${group} thread=${id} round=${round}`,queue:true,clientRequestId:id+'-'+round},'juscite-access=SYNTHETIC-'+id)
 const terminal=id=>!['running','queued'].includes(store.getTurn(id)?.status),interrupt=(thread,turn)=>req('/v1/threads/'+thread+'/turns/'+turn+'/interrupt',{reason:'user-stop'})
 try{
  check('actual-installed-Pi-1.7',JSON.parse(readFileSync(join(repo,'runtime/node_modules/@earendil-works/pi-agent-core/package.json'))).version==='1.7.0'&&JSON.parse(readFileSync(join(repo,'runtime/node_modules/@earendil-works/pi-ai/package.json'))).version==='1.7.0'&&delegate.versionFace().core.includes('1.7.0'))
  const restored=await create('restored');store.createTurn({id:'cold-queued',thread_id:restored,status:'queued',created_at:1});store.createItem({id:'cold-user',threadId:restored,turnId:'cold-queued',role:'user',status:'completed',kind:'user_message',createdAt:new Date(0).toISOString(),text:'SYNTHETIC-165 group=restore thread=restored round=0'})
  for(const count of[1,4,12]){
   const group='wave'+count;activeWave=group;const ids=await Promise.all(Array.from({length:count},(_,i)=>create(group+'t'+i))),first=await Promise.all(ids.map(id=>start(id,1,group))),second=await Promise.all(ids.map(id=>start(id,2,group))),all=[...first,...second]
   check(group+'-accepts-two-rounds',all.every(r=>r.status===200)&&second.every(r=>r.json.queued===true),'accepted='+all.length)
   const dup=await start(ids[0],2,group);check(group+'-idempotent-original-turn',dup.json.duplicate===true&&dup.json.turnId===second[0].json.turnId)
   const settled=await wait(()=>all.every(r=>terminal(r.json.turnId)),group)
   const statuses=all.map(r=>store.getTurn(r.json.turnId)?.status);check(group+'-all-drain',settled&&statuses.every(s=>s==='completed'),JSON.stringify(statuses))
   check(group+'-four-model-stream-limit',waveMax[group]===Math.min(4,count),'peak='+waveMax[group])
   check(group+'-same-callId-write-isolation',writes.filter(w=>w.group===group).length===count*2&&ids.every(id=>writes.filter(w=>w.owner===id).map(w=>w.round).join(',')==='1,2')&&writes.filter(w=>w.group===group).every(w=>w.owner===w.thread&&w.callId==='shared-call-round-'+w.round))
   check(group+'-queued-session-cookie-kept-in-memory',writes.filter(w=>w.group===group).every(w=>w.cookie==='juscite-access=SYNTHETIC-'+w.owner)&&readdirSync(join(root,'store')).filter(name=>/\.db(?:-wal|-shm)?$/.test(name)).every(name=>!readFileSync(join(root,'store',name)).includes(Buffer.from('juscite-access=SYNTHETIC-'))))
   check(group+'-actual-request-context-isolation',requests.filter(r=>r.group===group).every(r=>[...contentText(r.body).matchAll(/SYNTHETIC-165 group=\w+ thread=(\w+) round=\d+/g)].every(m=>m[1]===r.thread)))
   check(group+'-single-terminal-and-monotone-events',ids.every(id=>{const events=store.eventsSince(id,0),seqs=events.map(e=>e.seq);return seqs.every((n,i)=>i===0||n>seqs[i-1])&&all.filter(r=>r.json.threadId===id).every(r=>events.filter(e=>e.turnId===r.json.turnId&&['turn_completed','turn_failed','turn_aborted'].includes(e.kind)).length===1)}))
   if(!settled){for(const r of all)if(!terminal(r.json.turnId))await interrupt(r.json.threadId,r.json.turnId);await wait(()=>turns.activeRuns.size===0,'failed-wave-cleanup');break}
  }
  activeWave='cancel';const a=await create('cancelA'),b=await create('cancelB');holding.add(a);holding.add(b);const ar=await start(a,1,'cancel'),br=await start(b,1,'cancel')
  await wait(()=>[...pending.values()].some(x=>x.record.thread===a)&&[...pending.values()].some(x=>x.record.thread===b),'two-live-network-streams')
  const aq=await start(a,2,'cancel');await interrupt(a,aq.json.turnId);check('queued-stop-removes-cookie-and-never-executes',store.getTurn(aq.json.turnId)?.status==='aborted'&&!turns.queuedCookies.has(aq.json.turnId)&&!requests.some(r=>r.thread===a&&r.round===2))
  const cancelled=await interrupt(a,ar.json.turnId);check('stop-A-retains-live-B',cancelled.status===200&&store.getTurn(ar.json.turnId)?.status==='aborted'&&store.getTurn(br.json.turnId)?.status==='running'&&[...pending.values()].some(x=>x.record.thread===b))
  holding.delete(b);for(const x of pending.values())if(x.record.thread===b)x.reply();await wait(()=>terminal(br.json.turnId),'B-continues');check('B-completes-after-A-stop',store.getTurn(br.json.turnId)?.status==='completed'&&writes.filter(w=>w.owner===a).length===0&&writes.filter(w=>w.owner===b).length===1)
  await wait(()=>turns.activeRuns.size===0&&inFlight===0,'no-residual-streams');check('all-active-turn-and-network-slots-released',turns.activeRuns.size===0&&inFlight===0)
  check('unrelated-recovered-queue-never-auto-runs',store.getTurn('cold-queued')?.status==='queued'&&!requests.some(r=>r.thread===restored))
  const continued=await start(restored,1,'restore');await wait(()=>terminal('cold-queued')&&terminal(continued.json.turnId),'explicit-resume')
  check('explicit-owner-continues-restored-FIFO',store.getTurn('cold-queued')?.status==='completed'&&store.getTurn(continued.json.turnId)?.status==='completed'&&writes.filter(w=>w.owner===restored).map(w=>w.round).join(',')==='0,1'&&writes.filter(w=>w.owner===restored).every(w=>w.cookie==='juscite-access=SYNTHETIC-'+restored))
  // Same committed history/model/input, actual Pi HTTP request before and after idle manual compression.
  activeWave='compact';const id=await create('compact'),iso=i=>new Date(Date.UTC(2026,11,4,0,0,i)).toISOString()
  for(let i=0;i<6;i++){
   const turn='history'+i;store.createTurn({id:turn,thread_id:id,status:'completed',created_at:i+1})
   store.createItem({id:'i'+i,turnId:turn,threadId:id,role:'user',status:'completed',kind:'user_message',createdAt:iso(i*3),text:(i===0?'FACT-165-HARD：必须逐条引用。':'合成历史'+i)+'长'.repeat(1600)})
   if(i===4){store.createItem({id:'tool-call',turnId:turn,threadId:id,role:'tool',status:'completed',kind:'tool_call',createdAt:iso(i*3+1),toolName:'synthetic_write_165',callId:'prior-call',arguments:{}});store.createItem({id:'tool-result',turnId:turn,threadId:id,role:'tool',status:'completed',kind:'tool_result',createdAt:iso(i*3+1),toolName:'synthetic_write_165',callId:'prior-call',output:'原工具回执',isError:false})}
   store.createItem({id:'a'+i,turnId:turn,threadId:id,role:'assistant',status:'completed',kind:'assistant_text',createdAt:iso(i*3+2),text:'合成答复'+i+'答'.repeat(1600)})
  }
  const next=async label=>{const fresh=new PiDelegate(bundle,{settings,modelCatalog:catalog,tools:[]},store),n=requests.length;await fresh.execute({threadId:id,turnId:label,prompt:'CURRENT-INPUT-165-ONCE',signal:new AbortController().signal,approvalPolicy:'auto',toolPolicy:'none',emit(){},createItem:item=>item});return requests.slice(n).find(r=>!r.summary)}
  const before=await next('before'),compressed=await req('/v1/runtime/compress-context',{threadId:id,mode:'aggressive',keep_recent:2}),after=await next('after'),summaries=requests.filter(r=>r.summary),compact=store.listItemsOfThread(id).find(i=>i.kind==='compaction'),afterText=contentText(after.body)
  check('manual-HTTP-compaction-real-Pi-summary',compressed.status===200&&compressed.json.replaced_tokens>0&&compact.summarySource==='pi-stream'&&summaries.length===1&&!(summaries[0].body.tools||[]).length)
  check('actual-serialized-request-shorter',after.bytes<before.bytes/2,'before='+before.bytes+'B after='+after.bytes+'B summary='+summaries[0]?.bytes+'B')
  check('actual-summary-tail-and-current-input-once',afterText.includes('FACT-165-HARD')&&afterText.includes('合成历史5')&&afterText.split('CURRENT-INPUT-165-ONCE').length===2&&!afterText.includes('合成历史1'))
  check('paired-tools-covered-and-originals-retrievable',compact.sourceItemIds.includes('tool-call')&&compact.sourceItemIds.includes('tool-result')&&store.getItem('tool-call')?.callId==='prior-call'&&store.getItem('tool-result')?.output==='原工具回执'&&store.getItem('i0')?.text.includes('FACT-165-HARD'))
  check('real-summary-and-dialogue-use-same-local-provider',requests.every(r=>r.body.model==='synthetic-165')&&summaries.length===1)
  console.log('METRICS '+JSON.stringify({waves:waveMax,requests:requests.length,writes:writes.length,compressed:{before:before.bytes,after:after.bytes},activeRuns:turns.activeRuns.size,inFlight}))
  console.log('NOT_RUN actual vendor capacity/quotas, old/new installed30 cold starts, installed UI and cross-account migration; idle manual compression only, scheduled/automatic compaction remains existing S4 scope')
 }finally{
  holding.clear();for(const x of pending.values())x.reply()
  for(const thread of store.listThreads(1000))for(const turn of store.listTurnsOfThread(thread.id))if(['running','queued'].includes(turn.status))await interrupt(thread.id,turn.id)
  await wait(()=>turns.activeRuns.size===0,'final-cleanup');server.closeAllConnections();provider.closeAllConnections();await Promise.all([new Promise(done=>server.close(done)),new Promise(done=>provider.close(done))])
 }
 console.log('PROBE-165-PI-INTERNAL: '+passed+'/'+(passed+failed)+' PASS');process.exitCode=failed?1:0
}
