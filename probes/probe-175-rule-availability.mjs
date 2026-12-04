#!/usr/bin/env node
/** Real public review remains local when only persistent rule service is unavailable. No confirm/apply/sign.
 * @cat: 守卫
 */
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
const self=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const engine=process.argv[2];if(!engine)throw Error('Explicit public stage required')
 const root=mkdtempSync(join(tmpdir(),'juscite-rule-availability-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1'});console.log('SCOPE_ROOT '+root);const child=spawnSync(process.execPath,[self,'--worker',root,engine],{env,stdio:'inherit',windowsHide:true,timeout:180000});console.log('WORKER_EXIT '+JSON.stringify({pid:child.pid,status:child.status,signal:child.signal,error:child.error?.code||null}));status=child.status??1}
 finally{if(dirname(resolve(root))!==resolve(tmpdir()))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],engine=process.argv[4],dataDir=join(root,'data'),configuration={anonymizerRoot:engine,vaultDir:join(root,'vault'),rulesFile:join(root,'rules.json'),nodeExecutable:process.execPath};mkdirSync(dataDir)
const{createPrivacyService,PRIVACY_PREFIX}=await import('../plugins/dsh-engine/workspace/privacy.js'),{createPrivacySourceService}=await import('../plugins/dsh-engine/workspace/privacy-sources.js'),{createPrivacyControl}=await import('../plugins/dsh-engine/workspace/privacy-control.js'),{PrivacyRulesError}=await import('../plugins/dsh-engine/workspace/privacy-rules.js')
const privacy=createPrivacyService({documentReview:configuration,requestOwner:()=>async path=>path.includes('airplane.gate')?{enabled:true}:{configured:true,engine:'local'}}),request=new Request('http://127.0.0.1',{headers:{cookie:'synthetic=availability'}}),keys=new Map(),keychain={get:async name=>keys.get(name)||null,set:async(name,value)=>keys.set(name,value)};let control,missing
const invokePrivacy=async(action,input,req,options)=>{if(options?.rulesSnapshot)return privacy.submitReview(input,req,{textReview:action==='review-submit',rulesSnapshot:options.rulesSnapshot});const response=await privacy.handle(new Request('http://127.0.0.1'+PRIVACY_PREFIX+action,{method:'POST',body:JSON.stringify(input)})),value=await response.json();if(!response.ok)throw Object.assign(Error(value.error),{code:value.error,status:response.status});return value}
const sources=createPrivacySourceService({dataDir,invokePrivacy,getRuleSnapshot:(source,input,req)=>control.scopes.snapshot(source,input,req),readOwner(){throw Error('unexpected case lookup')}})
control=createPrivacyControl({dataDir,keychain,documentReview:configuration,invokePrivacy,sources,privacyService:privacy})
let passed=0,failed=0;const check=(id,ok)=>{console.log((ok?'PASS ':'FAIL ')+id);ok?passed++:failed++},refused=async(fn,code,status)=>{try{await fn();return false}catch(error){if(error.code!==code||error.status!==status)throw error;return true}}
try{
 const context=(await control.scopes.saveContext({kind:'project',name:'合成仅本次复核'})).context,literal='availability@example.com',source=(await sources.register({fileName:'合成不可用边界.txt',contentBase64:Buffer.from(literal+' '+literal).toString('base64')},request)).source
 await sources.review({id:source.id,ruleContextId:context.id},request);let state;const deadline=Date.now()+30000;while(Date.now()<deadline){state=await sources.status({id:source.id},request);if(['review_required','failed'].includes(state.review?.status))break;await new Promise(done=>setTimeout(done,60))}if(state?.review?.status!=='review_required')throw Error('real_public_review_unavailable')
 const ref=state.review.documentId,before=await privacy.reviewState(ref,request),span=before.spans.find(row=>row.type==='email');if(!span)throw Error('synthetic_email_span_missing')
 const listOriginal=control.rules.list;control.rules.list=async()=>{throw new PrivacyRulesError('privacy_rules_contract_invalid',503)};let unknownRejected
 try{unknownRejected=await refused(()=>control.reviewCandidates({id:source.id},request),'privacy_rules_contract_invalid',503)}finally{control.rules.list=listOriginal}
 check('unknown-rule-contract-errors-are-not-downgraded',unknownRejected)
 await control.rules.close();const candidates=await control.reviewCandidates({id:source.id},request)
 check('known-persistence-outage-keeps-opaque-current-candidates',candidates.persistenceAvailable===false&&candidates.persistenceError==='privacy_rules_closed'&&candidates.candidates.some(row=>row.index===span.index)&&!JSON.stringify(candidates).includes(literal)&&candidates.revisions.global===null)
 const input={id:source.id,index:span.index,confirmReviewed:true,expectedReviewRef:ref,expectedEventCount:candidates.eventCount},count=control.vault.store.ruleCount();let wideRejected=true
 for(const ruleScope of ['source','context','global'])wideRejected=await refused(()=>control.reviewDecision({...input,ruleScope,expectedRevision:candidates.revisions[ruleScope]},request),'privacy_rule_persistence_unavailable',503)&&wideRejected
 check('wide-writes-503-before-review-or-rule-mutation',wideRejected&&(await privacy.reviewState(ref,request)).eventCount===before.eventCount&&control.vault.store.ruleCount()===count)
 const result=await control.reviewDecision({...input,ruleScope:'occurrence'},request),after=await privacy.reviewState(ref,request),other=after.spans.find(row=>row.surface===literal&&row.index!==span.index)
 check('only-current-occurrence-remains-usable-without-persistence',result.decisionApplied&&!result.ruleSaved&&!result.privacyRuleId&&after.spans.find(row=>row.index===span.index).action==='keep'&&other.action!=='keep'&&control.vault.store.ruleCount()===count&&!(await sources.collect({id:source.id},request)).delivery.deliveryAvailable)
 const otherDir=join(root,'missing-review');mkdirSync(otherDir);missing=createPrivacyControl({dataDir:otherDir,keychain,documentReview:configuration,invokePrivacy,sources:{item(){throw Error('must reject absent review before source lookup')},drain:async()=>{}},privacyService:undefined})
 check('absent-review-service-is-named-503-for-read-and-decision',await refused(()=>missing.reviewCandidates({id:source.id},request),'privacy_review_owner_unavailable',503)&&await refused(()=>missing.reviewDecision({...input,ruleScope:'occurrence'},request),'privacy_review_owner_unavailable',503))
}catch(error){console.log('RUN_ERROR '+(error.code||error.message));failed++}
finally{if(missing)await missing.close();await control.close();await sources.close();await privacy.close()}
console.log(`RESULT ${passed}/5 PASS; ${failed} FAIL; ${Math.max(0,5-passed-failed)} NOT_RUN; real unsigned public review; no confirm/apply/sign`);process.exitCode=failed?1:0
