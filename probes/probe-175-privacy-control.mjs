#!/usr/bin/env node
/** Real P/Dsh/SQLite/owned CLI lifecycle; synthetic unsigned and separately prearranged delivery fixtures. */
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs'
import {join,dirname,resolve,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {createHash,createCipheriv,randomBytes} from 'node:crypto'
const self=fileURLToPath(import.meta.url),repo=fileURLToPath(new URL('..',import.meta.url))
if(process.argv[2]!=='--worker'){
 const root=mkdtempSync(join(tmpdir(),'juscite-175-control-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1'});status=spawnSync(process.execPath,[self,'--worker',root],{env,stdio:'inherit',windowsHide:true,timeout:120000}).status??1}
 finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-175-control-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:15,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],dataDir=join(root,'data'),engine=join(root,'synthetic-public-protocol'),vaultDir=join(root,'vault'),rulesFile=join(root,'one-rules-file.json'),original='SYNTHETIC-PRIVATE-NAME-175',cookies=[]
mkdirSync(join(engine,'packages/engine/dist/cli'),{recursive:true});mkdirSync(join(dataDir,'modules'),{recursive:true})
writeFileSync(join(engine,'package.json'),'{"type":"module"}')
writeFileSync(join(engine,'packages/engine/dist/index.js'),`import{mkdirSync}from'node:fs';export function createLocalAnonymizerService({vaultDir}){mkdirSync(vaultDir,{recursive:true});return{async close(){}}}export const applyRulesChange=(store,change)=>({store:{...store,revision:1,rules:change.add||[],blacklist:change.blacklist?.add||[],whitelist:change.whitelist?.add||[]}});export const compileCustomRules=()=>({});`)
writeFileSync(rulesFile,JSON.stringify({schemaVersion:'custom-rules-v1',revision:3,rules:[],blacklist:[],whitelist:[]}))
writeFileSync(join(engine,'packages/engine/dist/cli/lca.js'),String.raw`
import{createServer}from'node:http';import{readFileSync,writeFileSync,appendFileSync,mkdirSync,existsSync}from'node:fs';import{join}from'node:path';
const args=process.argv.slice(2),arg=key=>args[args.indexOf(key)+1];
if(process.env.OPENAI_API_KEY||process.env.JUSCITE_RUNTIME_TOKEN)throw Error('synthetic-env-leak');
if(args[0]==='doctor'){
 const root=process.env.LCA_VAULT_ROOT;mkdirSync(root,{recursive:true});const mode=JSON.parse(readFileSync(join(root,'doctor-mode.json'),'utf8'));
 appendFileSync(join(root,'doctor-starts.jsonl'),JSON.stringify({pid:process.pid,fail:mode.fail,available:mode.available})+'\n');
 while(!existsSync(join(root,'doctor-release')))await new Promise(done=>setTimeout(done,10));
 if(mode.fail){console.log('synthetic invalid doctor report');process.exit(2)}
 console.log(JSON.stringify({schemaVersion:'doctor-report-v0',nerModel:{integrity:mode.available?'ok':'absent',origin:mode.available?'master':'none'},ep:{onnxruntimeNode:'present'}}));process.exit(0)
}
if(args[0]==='rules'){if(args[1]==='list'){console.log(readFileSync(arg('--rules'),'utf8'));process.exit(0)}let text='';for await(const chunk of process.stdin)text+=chunk;const change=JSON.parse(text);writeFileSync(arg('--rules'),JSON.stringify({schemaVersion:'custom-rules-v1',revision:1,rules:change.add||[],blacklist:change.blacklist?.add||[],whitelist:change.whitelist?.add||[]}));console.log('{"revision":1}');process.exit(0)}
if(args[0]!=='review'||!arg('--rules')||JSON.parse(readFileSync(arg('--rules'))).revision!==1)throw Error('same-effective-rules-file-required');
const input=readFileSync(arg('--in'),'utf8');
if(input.startsWith('PREARRANGED-SYNTHETIC-DELIVERY')){writeFileSync(arg('--out'),'SYNTHETIC-REDACTED-OUTPUT');console.log('prearranged fixture; not human signing evidence');}
else{const server=createServer((req,res)=>{res.end('synthetic unsigned review');if(req.url==='/api/shutdown')server.close()});server.listen(0,'127.0.0.1',()=>console.log('review panel: http://127.0.0.1:'+server.address().port+'/'));}
`)
const api=createServer((request,response)=>{cookies.push({url:request.url,cookie:request.headers.cookie});response.setHeader('content-type','application/json');if(request.url.includes('airplane.gate'))response.end('{"enabled":true}');else if(request.url.includes('legal-cn-anonymizer/state'))response.end('{"configured":true,"engine":"local"}');else if(request.url.includes('shelf/documents/get'))response.end(JSON.stringify({id:'document-175',title:'合成文书',content:original,caseId:'case-A'}));else if(request.url.includes('workbench/case'))response.end(JSON.stringify({ok:true,case:{id:new URL(request.url,'http://127.0.0.1').searchParams.get('id')}}));else{response.statusCode=404;response.end('{"ok":false,"error":"not_found"}')}})
await new Promise(done=>api.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+api.address().port;process.env.JUSCITE_RUNTIME_URL=origin;process.env.JUSCITE_RUNTIME_TOKEN='synthetic-runtime-bearer';process.env.OPENAI_API_KEY='synthetic-never-pass-to-cli'
const{DshPluginHost}=await import('../runtime/dist/host/dsh/host.js'),{EventBus}=await import('../runtime/dist/server/events.js'),{ApprovalGate}=await import('../runtime/dist/server/approval-gate.js'),{UserInputGate}=await import('../runtime/dist/server/user-input-gate.js')
const fixture=join(root,'fixture');mkdirSync(fixture);writeFileSync(join(fixture,'package.json'),JSON.stringify({name:'@juscite/privacy-control-fixture',version:'0.1.0',type:'module',main:'index.js',dsh:{channel:'public',bundle:{patch:'./cordis.patch.yml'}}}));writeFileSync(join(fixture,'cordis.patch.yml'),'- insert:\n    - id: privacy-control-fixture\n      name: "@juscite/privacy-control-fixture"\n')
writeFileSync(join(fixture,'index.js'),`import{mountPrivacyRoutes}from${JSON.stringify(pathToFileURL(join(repo,'plugins/dsh-engine/workspace/privacy.js')).href)};import{mountPrivacyControlRoutes}from${JSON.stringify(pathToFileURL(join(repo,'plugins/dsh-engine/workspace/privacy-control.js')).href)};export const name='juscite-workspace';export const inject=['connection','keychain'];export function apply(ctx){const options=${JSON.stringify({dataDir,documentReview:{anonymizerRoot:engine,vaultDir,rulesFile,nodeExecutable:process.execPath}})};const privacyService=mountPrivacyRoutes(ctx,options);mountPrivacyControlRoutes(ctx,{...options,privacyService})}`)
let host,passed=0,failed=0;const check=(name,value)=>{console.log((value?'PASS ':'FAIL ')+name);value?passed++:failed++},keys=new Map(),makeHost=()=>{const store={},bus=new EventBus(store);return new DshPluginHost({dataDir,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto',keychain:{get:async name=>keys.get(name)||null,set:async(name,value)=>keys.set(name,value)}})}
const call=async(action,input,extra={})=>{const path='/api/juscite-workspace/privacy/'+action,route=host.connectionFetchResolve(path.split('?')[0]),response=await route.fetch(new Request(origin+path,{method:input===undefined?'GET':'POST',headers:{cookie:'synthetic=owner',...extra},...(input===undefined?{}:{body:JSON.stringify(input)})}));return{status:response.status,...await response.json()}}
const upload=(text,extra={})=>call('source-register',{fileName:'合成.txt',contentBase64:Buffer.from(text).toString('base64'),...extra})
const poll=async(id,wanted='review_required')=>{const deadline=Date.now()+12000;let state;while(Date.now()<deadline){state=await call('job-review',{id});if(state.review?.status===wanted)return state;await new Promise(done=>setTimeout(done,40))}throw Error('synthetic-poll-timeout:'+state?.review?.status)}
try{
 host=makeHost();check('normal-P-owner-mount',(await host.mountPackage(fixture))[0].status==='started')
 check('actual-privacy-exact-route-denominator-47',host.connectionFetchRoutesList().length===47)
 // Real private-Node CLI children with controlled protocol-only metadata. No
 // model, original vault, human signature or inference is used by this fixture.
 mkdirSync(vaultDir,{recursive:true})
 const doctorMode=join(vaultDir,'doctor-mode.json'),doctorRelease=join(vaultDir,'doctor-release'),doctorLog=join(vaultDir,'doctor-starts.jsonl')
 const doctorStarts=()=>existsSync(doctorLog)?readFileSync(doctorLog,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse):[]
 const mode=value=>{rmSync(doctorRelease,{force:true});writeFileSync(doctorMode,JSON.stringify(value))}
 const started=async(count,finished=()=>false)=>{const deadline=Date.now()+12000;while(doctorStarts().length<count&&!finished()){if(Date.now()>deadline)throw Error('synthetic doctor did not start');await new Promise(done=>setTimeout(done,10))}}
 mode({fail:true,available:false});const manual=call('engine-readiness',{});await started(1)
 const automatic=call('state'),modeState=call('mode',{enabled:true});let observationTimer
 const beforeRelease=await Promise.race([Promise.all([automatic,modeState]),new Promise(done=>{observationTimer=setTimeout(()=>done(null),12000)})]);clearTimeout(observationTimer)
 console.log('READONLY_BLOCKED_DOCTOR='+JSON.stringify({returnedBeforeRelease:beforeRelease!==null,doctorChildren:doctorStarts().length,releaseExists:existsSync(doctorRelease)}))
 writeFileSync(doctorRelease,'release');const [unverified,changed,failedDoctor]=await Promise.all([automatic,modeState,manual])
 check('doctor-state-and-mode-return-while-explicit-child-blocked',beforeRelease!==null&&beforeRelease.every(value=>value.ok&&value.enabled===true&&value.documents?.readiness?.readiness==='unverified'&&value.documents.readiness.reason==='privacy_engine_not_checked'&&value.documents.readiness.nerAvailable===null&&!value.documents.readiness.deliveryPrerequisitesAvailable)&&changed.ok&&doctorStarts().length===1)
 check('doctor-failure-remains-unverified',unverified.documents?.readiness?.readiness==='unverified'&&failedDoctor.status===503&&(await call('state')).documents?.readiness?.nerAvailable===null&&doctorStarts().length===1)
 mode({fail:false,available:false});const beforeRetry=doctorStarts().length;const retry=call('engine-readiness',{});await started(beforeRetry+1);writeFileSync(doctorRelease,'release');const unavailable=await retry
 check('doctor-failure-retries-next-explicit-check',doctorStarts().length===beforeRetry+1&&unavailable.reason==='model_unavailable')
 const count=doctorStarts().length,cached=await call('state')
 check('doctor-state-reuses-valid-owner-report-without-new-child',doctorStarts().length===count&&cached.documents?.readiness?.reason==='model_unavailable'&&cached.engine.deliveryReady===false)
 mode({fail:false,available:true});const refreshed=call('engine-readiness',{});await started(count+1)
 const sharedManual=call('engine-readiness',{}),sharedState=call('state');await new Promise(setImmediate);writeFileSync(doctorRelease,'release')
 const fresh=await Promise.all([refreshed,sharedManual,sharedState])
 check('doctor-manual-refresh-shares-inflight-child',doctorStarts().length===count+1&&fresh[0].deliveryPrerequisitesAvailable&&fresh[1].deliveryPrerequisitesAvailable)
 const current=await call('state')
 check('doctor-manual-success-updates-state-without-inferring-signature',current.documents?.readiness?.deliveryPrerequisitesAvailable&&current.engine.deliveryReady===false&&current.manualReviewRequired===true&&doctorStarts().length===count+1)
 console.log('SYNTHETIC_DOCTOR_CHILDREN='+JSON.stringify(doctorStarts()))
 const registered=await upload(original,{caseId:'case-A'}),id=registered.source.id
 check('source-fact-stored-in-existing-DB',registered.ok&&existsSync(join(dataDir,'modules/juscite.redaction.anonymizer.db')))
 check('same-case-content-dedupes',(await upload(original,{caseId:'case-A'})).source.id===id)
 check('different-case-content-does-not-share-source',(await upload(original,{caseId:'case-B'})).source.id!==id)
 check('source-DTO-never-returns-original-path-or-content',!JSON.stringify(registered).includes(original)&&!JSON.stringify(registered).includes(root))
 const document=await call('source-document',{documentId:'document-175',caseId:'case-A'});check('documents-read-via-real-owner-contract',document.source.documentId==='document-175')
 check('foreign-case-document-rejected',(await call('source-document',{documentId:'document-175',caseId:'case-B'})).status===403)
 const concurrent=await Promise.all([call('source-review',{id}),call('source-review',{id})]);check('concurrent-review-retries-reference-one-owned-process',concurrent[0].review.documentId===concurrent[1].review.documentId)
 let state=await poll(id);check('unsigned-public-contract-has-local-human-review',state.review.reviewUrl?.startsWith('http://127.0.0.1:')&&state.review.deliveryAvailable===false)
 const collected=await call('job-collect',{id});check('unsigned-source-cannot-collect',collected.delivery.deliveryAvailable===false&&!collected.delivery.downloadUrl)
 check('case-scope-guard-applies-to-source-action',(await call('source-review',{id,caseId:'case-B'})).status===403)
 check('active-review-must-cancel-before-restart',(await call('source-review',{id,restart:true})).error==='privacy_review_cancel_required')
 check('cancel-awaits-real-child-exit',(await call('job-cancel',{id})).review.status==='cancelled')
 await call('source-review',{id,restart:true});await poll(id)
 check('case-and-doc-reads-capture-current-cookie',cookies.filter(item=>item.url.includes('juscite-cases')||item.url.includes('juscite-docs')).every(item=>item.cookie==='synthetic=owner'))
 check('cross-origin-POST-rejected',(await call('source-register',{fileName:'x.txt',contentBase64:'WA=='},{origin:'https://invalid.example'})).status===403)
 const pending=await call('pending-save',{scope:'chat',prompt:original,sourceIds:[id]}),pendingId=pending.pending.id
 check('encrypted-pending-DTO-is-not-ready-or-plaintext',pending.ok&&!JSON.stringify(pending).includes(original)&&pending.pending.deliveryAvailable===false)
 let value=await call('pending-review',{id:pendingId});check('pending-original-only-enters-current-CLI-review',value.review.documentId&&!JSON.stringify(value).includes(original))
 value=await call('pending-resume',{id:pendingId});check('pending-resume-never-unlocks-unsigned-original',!value.ready&&!JSON.stringify(value).includes(original))
 check('pending-edit-after-review-is-refused',(await call('pending-save',{id:pendingId,expectedRevision:2,scope:'chat',prompt:'changed',sourceIds:[]})).error==='privacy_pending_review_locked')
 check('pending-delete-cancels-owned-review',(await call('pending-delete',{id:pendingId,expectedRevision:2})).deleted===true)
 const recoverable=await call('pending-save',{scope:'chat',prompt:original,sourceIds:[]}),recoveryId=recoverable.pending.id,previousReview=(await call('pending-review',{id:recoveryId})).review.documentId
 const legacyId='pending-legacy-175',legacyPrompt='合成旧待发原文，迁入时不经前端回传',legacyDb=new DatabaseSync(join(dataDir,'modules/juscite.privacy.vault.db')),key=Buffer.from([...keys.values()][0],'base64'),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from('pending-ai:'+legacyId));const ciphertext=Buffer.concat([cipher.update(JSON.stringify({prompt:legacyPrompt,attachments:[{sourceId:'historical-unavailable-source',name:'historical.txt'}]}),'utf8'),cipher.final()]),legacyCipher=Buffer.concat([Buffer.from('LVRD1'),iv,cipher.getAuthTag(),ciphertext]).toString('base64');legacyDb.prepare('INSERT INTO pending_ai_request(id,scope,prompt_cipher,selections_json,policy_version,created_at,updated_at)VALUES(?,?,?,?,?,?,?)').run(legacyId,'chat',legacyCipher,'["historical-unavailable-source"]','document-redaction-v1',1,1)
 check('legacy-pending-migration-needs-attachment-reselection-confirmation',(await call('pending-save',{scope:'chat',legacyId,confirmMigration:true,sourceIds:[]})).error==='privacy_pending_attachment_reselection_required')
 const migrated=await call('pending-save',{scope:'chat',legacyId,confirmMigration:true,confirmAttachmentReplacement:true,sourceIds:[]});check('legacy-pending-migrates-inside-same-cipher-owner-without-original-return',migrated.created&&migrated.pending.migratedFrom===legacyId&&!JSON.stringify(migrated).includes(legacyPrompt))
 const repeated=await call('pending-save',{scope:'chat',legacyId,confirmMigration:true,confirmAttachmentReplacement:true,sourceIds:[id]});check('legacy-migration-retry-does-not-duplicate-or-overwrite-human-selection',repeated.created===false&&repeated.pending.id===migrated.pending.id&&legacyDb.prepare('SELECT selections_json FROM pending_ai_request WHERE id=?').get(migrated.pending.id).selections_json==='[]')
 check('legacy-pending-source-row-and-cipher-remain-unchanged',legacyDb.prepare('SELECT prompt_cipher,policy_version FROM pending_ai_request WHERE id=?').get(legacyId).prompt_cipher===legacyCipher)
 const oldReview=await call('pending-review',{id:legacyId}),oldAgain=await call('pending-review',{id:legacyId});check('legacy-review-projection-reuses-one-current-owned-process',oldReview.review.documentId===oldAgain.review.documentId&&oldReview.requiresAttachmentReview===true&&!JSON.stringify(oldReview).includes(legacyPrompt))
 await call('pending-delete',{id:legacyId});check('legacy-delete-cancels-its-current-owned-review',(await call('document-status',{documentId:oldReview.review.documentId})).status==='cancelled')
 const migratedReview=await call('pending-review',{id:migrated.pending.id});check('migrated-pending-can-enter-current-signed-review-contract',!!migratedReview.review.documentId&&!migratedReview.review.deliveryAvailable);await call('pending-delete',{id:migrated.pending.id,expectedRevision:2});legacyDb.close()
 check('legacy-prompt-not-in-raw-SQL-WAL-after-migration',!readFileSync(join(dataDir,'modules/juscite.privacy.vault.db')+'-wal').includes(Buffer.from(legacyPrompt)))
 const pendingBytes=readFileSync(join(dataDir,'modules/juscite.privacy.vault.db')+'-wal');check('pending-SQL-WAL-does-not-contain-original',!pendingBytes.includes(Buffer.from(original)))
 const signedFixture=await upload('PREARRANGED-SYNTHETIC-DELIVERY '+original);await call('source-review',{id:signedFixture.source.id});await poll(signedFixture.source.id,'done');value=await call('job-collect',{id:signedFixture.source.id});check('separately-prearranged-delivery-uses-local-download-not-raw',value.delivery.downloadUrl?.startsWith('http://127.0.0.1:')&&!JSON.stringify(value).includes(original))
 const sql=new DatabaseSync(join(dataDir,'modules/juscite.redaction.anonymizer.db'));const audit=sql.prepare('SELECT * FROM audit_events').all();check('source-audit-has-no-original-or-cookie',!JSON.stringify(audit).includes(original)&&!JSON.stringify(audit).includes('synthetic=owner'));sql.close()
 await host.disposeAllAsync();host=makeHost();check('existing-DB-reopens-without-schema-reset',(await host.mountPackage(fixture))[0].status==='started'&&(await call('sources')).total>=3)
 value=await call('job-review',{id});check('restart-does-not-infer-signed-from-previous-files',value.review.status==='interrupted'&&!value.review.deliveryAvailable)
 value=await call('pending-review',{id:recoveryId});check('encrypted-pending-after-restart-is-interrupted-not-unlocked',value.review.status==='interrupted'&&!value.review.deliveryAvailable)
 value=await call('pending-review',{id:recoveryId,restart:true});check('encrypted-pending-explicitly-restarts-current-human-review',value.review.documentId&&value.review.documentId!==previousReview);await call('pending-delete',{id:recoveryId,expectedRevision:3})
 await call('source-review',{id,restart:true});await poll(id);check('interrupted-source-can-start-real-new-review',true)
 const path=join(dataDir,'modules/juscite.redaction.anonymizer/sources',id,'input.txt');writeFileSync(path,'synthetic tamper');check('tampered-source-cannot-collect',(await call('job-collect',{id})).error==='privacy_source_changed')
 check('all-reviews-pin-global-revision-to-effective-file',state.review.status==='review_required'&&state.source.ruleLineage.globalRevision===3)
 const backup=await call('backup-scope');check('backup-scope-excludes-private-vault-and-derived-job-cache',backup.ok&&Object.keys(backup.databases).length===2&&backup.derivedRules.include===false&&backup.excluded.some(item=>item.domain==='independent-engine-vault'))
}catch(failure){check('completed-without-unexpected-error',false);console.log('exception='+failure.message)}
finally{if(host)await host.disposeAllAsync();await new Promise(done=>api.close(done))}
console.log('NOT_RUN real-human-signature, NER accuracy, OS safeStorage and installed candidate; fixture delivery is separately prearranged')
console.log(`RESULT ${passed}/${passed+failed} PASS; ${failed} FAIL`);process.exitCode=failed?1:0
