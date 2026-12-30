// Extra check of the bundled review-state-v0 over HTTP. Shares the existing #175 isolated fixture.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join,dirname,resolve,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
const self=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const engine=process.argv[2];if(!engine)throw Error('Explicit legal stage required')
 const root=mkdtempSync(join(tmpdir(),'juscite-175-scopes-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1'});console.log('SCOPE_ROOT '+root);const worker=spawnSync(process.execPath,[self,'--worker',root,engine],{env,stdio:'inherit',windowsHide:true,timeout:180000});console.log('WORKER_EXIT '+JSON.stringify({pid:worker.pid,status:worker.status,signal:worker.signal,error:worker.error?.code||null}));status=worker.status??1}
 finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-175-scopes-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],engine=process.argv[4],dataDir=join(root,'data'),configuration={anonymizerRoot:engine,vaultDir:join(root,'vault'),rulesFile:join(root,'global-rules.json'),nodeExecutable:process.execPath};mkdirSync(dataDir)
const{createPrivacyService,PRIVACY_PREFIX}=await import(resolve('plugins/dsh-engine/workspace/privacy.js')),{createPrivacySourceService}=await import(resolve('plugins/dsh-engine/workspace/privacy-sources.js')),{createPrivacyControl}=await import(resolve('plugins/dsh-engine/workspace/privacy-control.js'))
const privacy=createPrivacyService({documentReview:configuration,requestOwner:()=>async path=>path.includes('airplane.gate')?{enabled:true}:{configured:true,engine:'local'}}),request=new Request('http://127.0.0.1',{headers:{cookie:'synthetic=scope-owner'}}),keys=new Map();let control
const invokePrivacy=async(action,input,request,options)=>{if(options?.rulesSnapshot)return privacy.submitReview(input,request,{textReview:action==='review-submit',rulesSnapshot:options.rulesSnapshot});const response=await privacy.handle(new Request('http://127.0.0.1'+PRIVACY_PREFIX+action,{method:'POST',body:JSON.stringify(input)})),value=await response.json();if(!response.ok){const failure=Error(value.error);failure.code=value.error;throw failure}return value}
const sources=createPrivacySourceService({
 dataDir,invokePrivacy,getRuleSnapshot:(source,input,request)=>control.scopes.snapshot(source,input,request),
 readOwner:async(path,request)=>{if(request.headers.get('cookie')!=='synthetic=scope-owner')throw Error('synthetic-identity-missing');return{case:{id:new URL(path,'http://127.0.0.1').searchParams.get('id')}}},
})
// Case verification follows the same local authenticated owner path. This fixture answers only the synthetic case lookup.
const fetchOriginal=globalThis.fetch;globalThis.fetch=async(url,options)=>{if(String(url).includes('/api/juscite-cases/workbench/case')){if(options.headers.cookie!=='synthetic=scope-owner')return Response.json({ok:false,error:'access_login_required'},{status:401});return Response.json({case:{id:new URL(url).searchParams.get('id')}})}return fetchOriginal(url,options)}
control=createPrivacyControl({dataDir,keychain:{get:async key=>keys.get(key)||null,set:async(key,value)=>keys.set(key,value)},documentReview:configuration,invokePrivacy,sources,privacyService:privacy})
const terms={global:'全局独有甲乙丙词',contextA:'甲域独有庚辛壬词',contextB:'乙域独有癸子丑词',sourceA:'甲件独有寅卯辰词',sourceB:'乙件独有巳午未词',later:'后改独有申酉戌词'},text=Object.values(terms).join('；')
async function stateOf(source, context) {
 await sources.review({id:source.id,ruleContextId:context.id,restart:true},request)
 const deadline=Date.now()+30000
 while(Date.now()<deadline) {
  const {review}=await sources.status({id:source.id},request)
  assert.notEqual(review?.status,'failed')
  if(review?.status==='review_required') {
   const url=new URL(review.reviewUrl)
   assert.equal(url.hostname,'127.0.0.1')
   assert.equal(url.protocol,'http:')
   const read=async()=>{
    const result=await fetchOriginal(new URL('/api/state',url),{redirect:'error'})
    assert.equal(result.status,200)
    const value=await result.json()
    assert.equal(value.schemaVersion,'review-state-v0')
    assert.ok(value.text.includes(terms.contextA)&&value.text.includes(terms.contextB))
    assert.ok(value.spans.every(row=>row.action==='redact' && row.surface===value.text.slice(row.start,row.end)))
    return value.spans.map(item=>item.surface).sort()
   }
   return read
  }
  await new Promise(done=>setTimeout(done,80))
 }
 throw Error('review startup timeout')
}
try{
 const contextA=(await control.scopes.saveContext({name:'合成甲案件域',kind:'case',caseId:'case-A'},request)).context,contextB=(await control.scopes.saveContext({name:'合成乙案件域',kind:'case',caseId:'case-B'},request)).context
 const a=(await sources.register({fileName:'甲.txt',caseId:'case-A',contentBase64:Buffer.from(text).toString('base64')},request)).source,b=(await sources.register({fileName:'乙.txt',caseId:'case-B',contentBase64:Buffer.from(text).toString('base64')},request)).source
 await control.applyRules({revision:0,blacklist:{add:[terms.global]}})
 const ca=await control.scopes.save({scope:'context',contextId:contextA.id,expectedRevision:1,type:'blacklist',value:terms.contextA}),cb=await control.scopes.save({scope:'context',contextId:contextB.id,expectedRevision:1,type:'blacklist',value:terms.contextB}),sa=await control.scopes.save({scope:'source',sourceId:a.id,expectedRevision:0,type:'blacklist',value:terms.sourceA}),sb=await control.scopes.save({scope:'source',sourceId:b.id,expectedRevision:0,type:'blacklist',value:terms.sourceB})
 const n=control.vault.store.ruleCount()
 await assert.rejects(control.scopes.save({scope:'context',contextId:contextA.id,expectedRevision:ca.revision,type:'regex',pattern:'[',track:'mask'}),{code:'rules_bad_pattern'})
 assert.equal(control.vault.store.ruleCount(),n)
 console.log('PASS invalid expression denied with rules_bad_pattern, no DB insert')
 const left=await stateOf(a,contextA),right=await stateOf(b,contextB)
 const expected=[terms.global,terms.contextA,terms.sourceA].sort()
 assert.deepEqual(await left(),expected)
 assert.deepEqual(await right(),[terms.global,terms.contextB,terms.sourceB].sort())
 console.log('PASS same input, separate cases, exact three candidates each, all pending redaction')
 await control.applyRules({revision:1,blacklist:{add:[terms.later]}})
 assert.deepEqual(await left(),expected)
 await sources.cancel({id:a.id},request)
 assert.deepEqual(await (await stateOf(a,contextA))(),[...expected,terms.later].sort())
 console.log('PASS review snapshot immutable, new review observes changes')
 const fresh=(await sources.register({fileName:'extra.txt',caseId:'case-A',contentBase64:Buffer.from(text+'extra').toString('base64')},request)).source
 await assert.rejects(sources.review({id:fresh.id,ruleContextId:contextB.id},request),{code:'privacy_rule_context_case_mismatch'})
 assert.equal(sources.item(fresh.id).source.reviewRef,null)
 console.log('PASS foreign context cannot start job')
 const path=join(dataDir,'modules/juscite.privacy.vault.db')
 assert.ok(existsSync(path))
 const bytes=Buffer.concat([path,path+'-wal'].filter(existsSync).map(file=>readFileSync(file)))
 for(const value of [terms.contextA,terms.contextB,terms.sourceA,terms.sourceB])assert.ok(!bytes.includes(Buffer.from(value)))
 console.log('PASS four scoped test markers absent in plaintext from vault DB and WAL')
}finally{await control.close();await sources.close();await privacy.close();globalThis.fetch=fetchOriginal}
