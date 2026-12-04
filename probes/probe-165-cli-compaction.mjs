#!/usr/bin/env node
/** Actual CLI/Pi wiring; synthetic loopback provider and histories only. No full-P/UI claim. */
// @cat: 守卫
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const repo=fileURLToPath(new URL('..',import.meta.url)),app=resolve(process.argv[2]||''),dist=resolve(process.argv[3]||join(app,'resources/app.asar.unpacked/juscite/dist'))
const hotAgent=process.argv.includes('--hot-agent'),hotChecks=[]
assert.ok(process.argv[2],'usage: probe-165-cli-compaction.mjs <app-dir> [runtime-dist]')
mkdirSync(join(repo,'probes/out'),{recursive:true});const root=mkdtempSync(join(repo,'probes/out/p165-cli-'))
console.log('ARTIFACTS='+root)
const {openStore}=await import(pathToFileURL(join(dist,'store/db.js')).href),store=openStore(join(root,'data'))
const {LEGAL_RESEARCH_WORKFLOW_GUIDANCE,primaryLegalSourceInstruction}=await import(pathToFileURL(join(dist,'mcp/research-workflow.js')).href)
const guidance=[LEGAL_RESEARCH_WORKFLOW_GUIDANCE,primaryLegalSourceInstruction('pkulaw')].join('\n')
writeFileSync(join(root,'data/mcp.json'),JSON.stringify({enabled:false,servers:{},primaryLegalSource:'pkulaw'}))
const requests=[],pending=new Map(),summaryText='FACT-165-PRESERVE：原件可回查，不删除原始记录。'
let passed=0,failed=0,sequence=0,guidancePassed=false
const check=(name,ok,detail='')=>{ok?passed++:failed++;console.log((ok?'PASS ':'FAIL ')+name+(detail?' :: '+detail:''))}
const checkHot=(name,ok,detail='')=>{hotChecks.push({name,ok});console.log((ok?'PASS ':'FAIL ')+name+(detail?' :: '+detail:''))}
const text=body=>body.messages.map(m=>typeof m.content==='string'?m.content:JSON.stringify(m.content)).join('\n')
const wait=async(fn,label,ms=12000)=>{const deadline=Date.now()+ms;while(Date.now()<deadline){if(await fn())return;await new Promise(r=>setTimeout(r,25))}throw Error('timeout '+label)}
for(const id of ['auto','manual','busy','model','input',...(hotAgent?['hot']:[])]){
 store.createThread({id,title:'合成压缩 '+id,status:'idle',mode:'agent'})
 for(let i=0;i<6;i++){
  const turn=id+'-h'+i;store.createTurn({id:turn,thread_id:id,status:'completed',created_at:i+1})
  for(const role of ['user','assistant'])store.createItem({id:turn+'-'+role,threadId:id,turnId:turn,role,status:'completed',kind:role==='user'?'user_message':'assistant_text',createdAt:new Date(Date.UTC(2026,11,4,0,0,i*2+(role==='assistant'?1:0))).toISOString(),text:`THREAD=${id} HISTORY=${i} FACT-165-PRESERVE `+'合'.repeat(id==='auto'?14000:id==='input'?9000:1600)})
 }
}
const provider=createServer(async(req,res)=>{
 try{
  assert.equal(req.url,'/chat/completions');const chunks=[];for await(const chunk of req)chunks.push(chunk)
  const bytes=Buffer.concat(chunks),body=JSON.parse(bytes),content=text(body),id=[...content.matchAll(/THREAD=(auto|manual|busy|model|input|hot)/g)].at(-1)?.[1],summary=content.includes('会话压缩助手'),record={id,summary,bytes:bytes.length,body,guidanceOccurrences:content.split(guidance).length-1,guidanceLeading:['system','developer'].includes(body.messages[0]?.role)&&body.messages[0]?.content===guidance,systemMessages:body.messages.filter(m=>['system','developer'].includes(m.role)).length,guidanceLF:body.messages[0]?.content.includes('\n')===true};requests.push(record)
  const reply=()=>{
   if(res.destroyed)return
   const tool=!summary&&id==='model'&&body.messages.at(-1)?.role!=='tool'&&!requests.slice(0,-1).some(r=>r.id==='model'&&!r.summary)
   const delta=tool?{role:'assistant',tool_calls:[{index:0,id:'synthetic-compress-call',type:'function',function:{name:'compress_context',arguments:JSON.stringify({mode:'aggressive',keep_recent:2})}}]}:{role:'assistant',content:summary?summaryText:'合成完成'}
   res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'})
   const frame=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'req-'+ ++sequence,object:'chat.completion.chunk',created:1,model:'synthetic-cli-compaction',choices:[{index:0,delta,finish_reason}]})+'\n\n')
   frame(delta);frame({},tool?'tool_calls':'stop');res.end('data: [DONE]\n\n')
  }
  if(id==='busy'&&!summary&&!pending.has('released'))pending.set('reply',reply);else reply()
 }catch(error){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:error.message}}))}
})
await new Promise(done=>provider.listen(0,'127.0.0.1',done))
const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
for(const dir of ['roaming','local','tmp','dsh'])mkdirSync(join(root,dir))
const manifest=join(root,'plugins.json');writeFileSync(manifest,JSON.stringify({version:1,plugins:[]}))
Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),TEMP:join(root,'tmp'),TMP:join(root,'tmp'),DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'data'),JUSCITE_SKIP_LOCAL_ENV:'1',JUSCITE_PLUGINS_MANIFEST:manifest,JUSCITE_API_KEY:'SYNTHETIC-NOT-A-REAL-KEY',JUSCITE_BASE_URL:'http://127.0.0.1:'+provider.address().port,JUSCITE_MODEL:'synthetic-cli-compaction',JUSCITE_ENDPOINT_FORMAT:'chat_completions',JUSCITE_RUNTIME_TOKEN:'synthetic-cli-compaction-token'})
const child=spawn(join(app,'resources/node-runtime/node.exe'),[join(dist,'cli/serve-entry.js'),'--host','127.0.0.1','--port','0','--data-dir',env.JUSCITE_DATA_DIR],{cwd:dirname(join(dist,'cli/serve-entry.js')),env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']})
let stdout='',stderr='',ready
child.stdout.on('data',chunk=>{stdout+=chunk;const line=stdout.split('\n').find(l=>l.startsWith('JUSCITE_READY '));if(line)ready=JSON.parse(line.slice(14))})
child.stderr.on('data',chunk=>stderr+=chunk)
const secrets=new Map();child.on('message',m=>{if(m?.jusciteKeychain!==1)return;if(m.op==='set')secrets.set(m.name,m.value);if(m.op==='delete')secrets.delete(m.name);child.send({jusciteKeychain:1,id:m.id,ok:true,...(m.op==='get'?{value:secrets.get(m.name)??null}:{})})})
const closed=once(child,'close')
try{
 await wait(()=>ready,'normal CLI ready',10000)
 const health=await fetch('http://127.0.0.1:'+ready.port+'/health',{redirect:'error',signal:AbortSignal.timeout(2000)})
 assert.equal(health.status,200);await health.arrayBuffer()
 await new Promise((resolve,reject)=>child.send({type:'juscite-runtime-started'},error=>error?reject(error):resolve()))
 const api=async(path,body)=>{const r=await fetch('http://127.0.0.1:'+ready.port+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+env.JUSCITE_RUNTIME_TOKEN,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});return{status:r.status,json:await r.json()}}
 const start=async(id,suffix)=>{const response=await api('/v1/threads/'+id+'/turns',{prompt:`THREAD=${id} CURRENT=${suffix}`+(id==='input'?'入'.repeat(40000):''),clientRequestId:id+'-'+suffix});assert.equal(response.status,200,JSON.stringify(response.json));return response.json.turnId}
 const terminal=async turn=>await wait(()=>!['queued','running'].includes(store.getTurn(turn)?.status),'turn '+turn)
 const comps=id=>store.listItemsOfThread(id).filter(item=>item.kind==='compaction')
 const rows=id=>requests.filter(r=>r.id===id),summaryRows=id=>rows(id).filter(r=>r.summary)
 const models=(await api('/v1/runtime/models')).json
 check('actual-production-Pi',models.delegate==='pi'&&models.configured===true&&models.source==='pi-models')
 let turn=await start('auto','first');await terminal(turn)
 check('automatic-before-first-model-request',comps('auto').length===1&&summaryRows('auto').length===1&&rows('auto')[0]?.summary===true)
 check('automatic-model-sees-summary-and-recent-tail',rows('auto').some(r=>!r.summary&&text(r.body).includes(summaryText)&&!text(r.body).includes('HISTORY=0')&&text(r.body).includes('HISTORY=5')))
 turn=await start('auto','second');await terminal(turn)
 check('covered-originals-do-not-retrigger-auto-summary',summaryRows('auto').length===1&&store.getItem('auto-h0-user')?.text.includes('HISTORY=0'))
 turn=await start('input','large-current');await terminal(turn)
 check('current-input-counts-without-being-folded',comps('input').length===1&&summaryRows('input').length===1&&text(rows('input').at(-1).body).includes('入'.repeat(40000))&&!comps('input')[0].sourceItemIds.includes(store.listItemsOfTurn(turn).find(i=>i.kind==='user_message')?.id))
 if(hotAgent){
  // SQL-seeded cold Agents cannot reveal a stale in-memory view. Keep two
  // actual Agents alive before both idle HTTP compaction paths.
  turn=await start('manual','warm');await terminal(turn)
  turn=await start('hot','warm');await terminal(turn)
  const beforeHot=rows('hot').at(-1)
  const hot=await api('/v1/threads/hot/compact',{reason:'synthetic hot Agent compact'})
  checkHot('idle-hot-thread-route-persists-Pi-summary',hot.status===200&&hot.json.replacedTokens>0&&comps('hot')[0]?.summarySource==='pi-stream'&&summaryRows('hot').length===1)
  turn=await start('hot','after');await terminal(turn)
  const afterHot=rows('hot').at(-1),afterText=text(afterHot.body)
  checkHot('idle-hot-next-wire-replaces-folded-prefix',afterHot.bytes<beforeHot.bytes&&afterText.includes(summaryText)&&!afterText.includes('HISTORY=0')&&afterText.includes('HISTORY=5'),JSON.stringify({beforeBytes:beforeHot.bytes,afterBytes:afterHot.bytes,summary:afterText.includes(summaryText),oldPrefix:afterText.includes('HISTORY=0')}))
  checkHot('idle-hot-current-once-originals-retained',afterText.split('CURRENT=after').length-1===1&&store.getItem('hot-h0-user')?.text.includes('HISTORY=0'))
  turn=await start('manual','unaffected');await terminal(turn)
  checkHot('other-hot-thread-remains-uncompacted',text(rows('manual').at(-1).body).includes('HISTORY=0')&&!text(rows('manual').at(-1).body).includes(summaryText)&&summaryRows('manual').length===0)
 }
 const manual=await api('/v1/runtime/compress-context',{threadId:'manual',mode:'aggressive',keep_recent:2})
 turn=await start('manual','after');await terminal(turn)
 check('idle-manual-uses-real-CLI-Pi-summary',manual.status===200&&manual.json.replaced_tokens>0&&comps('manual')[0]?.summarySource==='pi-stream'&&summaryRows('manual').length===1&&text(rows('manual').at(-1).body).includes(summaryText))
 turn=await start('busy','held');await wait(()=>pending.has('reply'),'held model request')
 const scheduled=await api('/v1/runtime/compress-context',{threadId:'busy'})
 check('busy-receipt-is-scheduled-zero-savings',scheduled.json.scheduled===true&&scheduled.json.replaced_tokens===0&&summaryRows('busy').length===0)
 pending.set('released',true);pending.get('reply')();await terminal(turn)
 turn=await start('busy','next');await terminal(turn)
 check('scheduled-executes-at-next-request-boundary',comps('busy').length===1&&summaryRows('busy').length===1&&text(rows('busy').at(-1).body).includes(summaryText))
 turn=await start('model','invoke');await terminal(turn)
 const modelItems=store.listItemsOfThread('model'),call=modelItems.find(i=>i.kind==='tool_call'&&i.toolName==='compress_context'),result=modelItems.find(i=>i.kind==='tool_result'&&i.callId===call?.callId)
 check('model-compression-tool-is-advertised',rows('model')[0]?.body.tools.some(t=>t.function?.name==='compress_context'))
 check('model-tool-real-dispatch-and-same-turn-boundary',Boolean(call&&result)&&comps('model').length===1&&summaryRows('model').length===1&&rows('model').filter(r=>!r.summary).length===2&&text(rows('model').at(-1).body).includes(summaryText))
 check('all-summaries-use-same-provider-without-tools',requests.filter(r=>r.summary).every(r=>r.body.model==='synthetic-cli-compaction'&&!(r.body.tools||[]).length))
 check('all-turns-are-complete',store.listThreads(20).every(t=>store.listTurnsOfThread(t.id).every(r=>r.status==='completed')))
 guidancePassed=guidance.includes('\n')&&requests.some(r=>!r.summary)&&requests.filter(r=>!r.summary).every(r=>r.guidanceLeading&&r.guidanceOccurrences===1&&r.systemMessages===1&&r.guidanceLF)
 console.log((guidancePassed?'PASS ':'FAIL ')+'system-guidance-leads-each-real-wire-once')
}finally{
 pending.set('released',true);pending.get('reply')?.()
 if(child.connected)child.send({type:'juscite-runtime-shutdown'})
 let timer;try{await Promise.race([closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('owned CLI shutdown exceeded 10s')),10000)})])}catch(error){child.kill();await closed;throw error}finally{clearTimeout(timer);provider.closeAllConnections();await new Promise(done=>provider.close(done));writeFileSync(join(root,'runtime.stdout.log'),stdout);writeFileSync(join(root,'runtime.stderr.log'),stderr);writeFileSync(join(root,'requests.json'),JSON.stringify(requests.map(({body,...row})=>row),null,2))}
}
check('normal-async-shutdown',child.exitCode===0)
console.log(`PROBE-165-CLI-COMPACTION: ${passed}/${passed+failed} PASS`)
if(hotAgent)console.log(`PROBE-165-HOT-AGENT: ${hotChecks.filter(row=>row.ok).length}/${hotChecks.length} PASS`)
console.log(`PROBE-165-SYSTEM-GUIDANCE: ${guidancePassed?1:0}/1 PASS`)
process.exitCode=failed||hotChecks.some(row=>!row.ok)||!guidancePassed?1:0
