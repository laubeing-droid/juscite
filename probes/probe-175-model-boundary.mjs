#!/usr/bin/env node
/** No mother-tree models: public compiled files copied to a synthetic root; runtime deps only are linked. */
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,cpSync,symlinkSync,rmSync} from 'node:fs'
import {join,dirname,resolve,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
const self=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const source=process.argv[2];if(!source)throw Error('Explicit public engine root required; no discovery')
 const root=mkdtempSync(join(tmpdir(),'juscite-175-no-model-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1'});status=spawnSync(process.execPath,[self,'--worker',root,source,...(process.argv.includes('--staged')?['--staged']:[])],{env,stdio:'inherit',windowsHide:true,timeout:120000}).status??1}
 finally{if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-175-no-model-'))throw Error('probe_root_invalid');rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],source=process.argv[4],staged=process.argv.includes('--staged'),stage=staged?source:join(root,'public-stage'),engineDir=join(stage,'packages/engine'),vault=join(root,'explicit-vault'),rulesFile=join(root,'rules.json')
mkdirSync(vault);if(!staged){mkdirSync(engineDir,{recursive:true});writeFileSync(join(stage,'package.json'),'{"type":"module"}');cpSync(join(source,'packages/engine/package.json'),join(engineDir,'package.json'));cpSync(join(source,'packages/engine/dist'),join(engineDir,'dist'),{recursive:true,filter:path=>{const normal=path.replaceAll('\\','/');return!normal.includes('/dist/release/')&&!normal.endsWith('/dist/release')}});cpSync(join(source,'packages/engine/rules'),join(engineDir,'rules'),{recursive:true});symlinkSync(join(source,'packages/engine/node_modules'),join(engineDir,'node_modules'),'junction')}
const{privacyEngineReadiness,createPrivacyRulesOwner}=await import('../plugins/dsh-engine/workspace/privacy-rules.js'),{createPrivacyService,PRIVACY_PREFIX}=await import('../plugins/dsh-engine/workspace/privacy.js'),configuration={anonymizerRoot:stage,vaultDir:vault,rulesFile,nodeExecutable:process.execPath},rules=createPrivacyRulesOwner(configuration)
const literal='SYNTHETIC_RULE_LITERAL_175',service=createPrivacyService({documentReview:configuration,requestOwner:()=>async path=>path.includes('airplane.gate')?{enabled:true}:{configured:true,engine:'local'}})
let passed=0,failed=0;const check=(name,ok)=>{console.log((ok?'PASS ':'FAIL ')+name);ok?passed++:failed++},call=async(action,input)=>{const response=await service.handle(new Request('http://127.0.0.1'+PRIVACY_PREFIX+action,{method:input===undefined?'GET':'POST',...(input===undefined?{}:{body:JSON.stringify(input)})}));return await response.json()}
try{
 const ready=await privacyEngineReadiness(configuration);check('public-doctor-reports-no-master-or-vault-NER',!ready.nerAvailable&&ready.modelOrigin==='none'&&ready.reason==='model_unavailable'&&!ready.deliveryPrerequisitesAvailable)
 const state=await call('state');check('configured-is-not-deliveryReady',state.documents.configured&&state.engine.deliveryReady===false&&state.documents.readiness.reason==='model_unavailable')
 await rules.apply({revision:0,blacklist:{add:[literal]}})
 let result=await call('review-submit',{fileName:'synthetic.csv',contentBase64:Buffer.from('合成材料 '+literal).toString('base64')}),id=result.documentId
 const deadline=Date.now()+30000;while(Date.now()<deadline){result=await call('document-status',{documentId:id});if(['review_required','failed'].includes(result.status))break;await new Promise(done=>setTimeout(done,100))}
 check('no-model-still-opens-real-manual-review-without-delivery',result.status==='review_required'&&result.deliveryAvailable===false&&result.reviewUrl?.startsWith('http://127.0.0.1:'))
 const review=await(await fetch(new URL('api/state',result.reviewUrl),{redirect:'error'})).json();const matched=review.spans.filter(span=>span.surface===literal);console.log('SYNTHETIC_RULE_MATCH='+JSON.stringify(matched.map(span=>({ruleId:span.ruleId,provenance:span.provenance,type:span.type}))));check('same-explicit-public-rule-file-really-affects-review-spans',matched.some(span=>span.provenance==='ruleOverride'&&span.ruleId==='blacklist'))
 result=await call('document-collect',{documentId:id});check('no-model-unsigned-review-has-no-delivery',!result.deliveryAvailable&&!result.downloadUrl)
 result=await call('document-cancel',{documentId:id});check('real-review-cancel-waits-exit',result.status==='cancelled')
 const input=join(root,'scrub-input.txt'),output=join(root,'must-not-exist.txt');writeFileSync(input,'合成手机 13800138000')
 const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT','HOME','USERPROFILE','APPDATA','LOCALAPPDATA'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));env.LCA_VAULT_ROOT=vault
 const scrub=spawnSync(process.execPath,[join(engineDir,'dist/cli/lca.js'),'scrub','--matter','no-model-synthetic','--in',input,'--out',output,'--mode','alias','--rules',rulesFile],{env,encoding:'utf8',windowsHide:true,timeout:30000});check('public-CLI-refuses-no-model-delivery-without-fake-sign',scrub.status!==0&&!existsSync(output)&&scrub.stderr.includes('delivery_blocked'))
}catch(failure){check('completed-without-unexpected-error',false);console.log('exception='+failure.message)}finally{await service.close();await rules.close()}
console.log('SCOPE '+(staged?'actual supplied offline stage':'temporary public-file stage with source dependency junction')+'; NOT_RUN human signature, private model authorization, installed candidate and recognition accuracy; no decision/apply/sign endpoint invoked')
console.log(`RESULT ${passed}/${passed+failed} PASS; ${failed} FAIL`);process.exitCode=failed?1:0
