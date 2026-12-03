#!/usr/bin/env node
/** Real public CLI list/apply, isolated rules/vault and synthetic literals only. */
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join,dirname,resolve,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
const SELF=fileURLToPath(import.meta.url)
if(process.argv[2]!=='--worker'){
 const engine=process.argv[2];if(!engine)throw Error('Explicit public engine root is required; no production path discovery')
 const root=mkdtempSync(join(tmpdir(),'juscite-175-rules-'));let status=1
 try{const env=Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1'});status=spawnSync(process.execPath,[SELF,'--worker',root,engine],{env,stdio:'inherit',windowsHide:true,timeout:90000}).status??1}
 finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));assert.ok(basename(root).startsWith('juscite-175-rules-'));rmSync(root,{recursive:true,force:true,maxRetries:15,retryDelay:100})}process.exit(status)
}
const root=process.argv[3],engine=process.argv[4],{createPrivacyRulesOwner,runPrivacyRulesCli}=await import('../plugins/dsh-engine/workspace/privacy-rules.js'),configuration={anonymizerRoot:engine,vaultDir:join(root,'vault'),nodeExecutable:process.execPath,rulesFile:join(root,'rules','explicit-custom-rules.json')},owner=createPrivacyRulesOwner(configuration)
let passed=0,failed=0;const check=(name,ok)=>{console.log((ok?'PASS ':'FAIL ')+name);ok?passed++:failed++}
try{
 const empty=await owner.list();check('actual-CLI-empty-store',empty.schemaVersion==='custom-rules-v1'&&empty.revision===0&&empty.rules.length===0)
 const first=await owner.apply({revision:0,blacklist:{add:['合成规则机密甲']},add:[{id:'synthetic-rule',pattern:'合成规则测试\\d+',label:'合成自定义匹配',track:'replace',enabled:true}],spreadsheetHeaderSearchRows:[1,2]});const listed=await owner.list()
 check('same-explicit-public-owner-file',listed.revision===1&&listed.blacklist.includes('合成规则机密甲')&&listed.rules[0].id==='synthetic-rule'&&JSON.parse(readFileSync(configuration.rulesFile,'utf8')).revision===1)
 check('public-CLI-preserves-header-rows',listed.spreadsheetHeaderSearchRows.join(',')==='1,2')
 const raced=await Promise.allSettled([owner.apply({revision:1,blacklist:{add:['合成规则机密乙']}}),owner.apply({revision:1,blacklist:{add:['合成规则机密丙']}})])
 check('two-P-writes-one-revision-one-winner',raced.filter(value=>value.status==='fulfilled').length===1&&raced.filter(value=>value.status==='rejected'&&value.reason.code==='rules_revision_conflict').length===1)
 check('failed-revision-has-no-side-effect',(await owner.list()).revision===2&&(await owner.list()).blacklist.length===2)
 let failure;try{await owner.apply({revision:2,add:[{id:'broken-rule',pattern:'(',label:'合成错误规则'}]})}catch(error){failure=error}
 check('real-owner-rejects-malformed-regex',!!failure&&(await owner.list()).revision===2)
 check('error-never-echoes-rule-input',failure&&!failure.message.includes('合成错误规则')&&!failure.message.includes('('))
 try{await owner.apply({revision:2,whitelist:{add:['合成规则机密甲']}})}catch(error){failure=error}
 check('public-owner-detects-black-white-conflict',(await owner.list()).revision===2)
 await owner.apply({revision:2,update:[{id:'synthetic-rule',pattern:'合成规则测试\\d+',enabled:false}]});check('disable-is-owner-operation',(await owner.list()).rules[0].enabled===false)
 await owner.apply({revision:3,enable:['synthetic-rule']});check('enable-is-owner-operation',(await owner.list()).rules[0].enabled===true)
 await owner.apply({revision:4,remove:['synthetic-rule']});check('delete-is-owner-operation',(await owner.list()).rules.length===0&&(await owner.list()).revision===5)
 const reopened=createPrivacyRulesOwner(configuration);check('reopen-keeps-real-owner-revision',(await reopened.list()).revision===5);await reopened.close()
 let missing;try{await createPrivacyRulesOwner({...configuration,rulesFile:undefined}).list()}catch(error){missing=error}check('no-guessing-default-file',missing?.code==='privacy_rules_not_configured')
 const state=owner.state();check('DSH-rule-gap-is-explicit',state.cliReview===true&&state.dshTextRules===false&&state.storage==='independent-public-cli')
 const aborted=new AbortController();aborted.abort();let cancelled;try{await runPrivacyRulesCli(configuration,configuration.rulesFile,'list',undefined,{signal:aborted.signal})}catch(error){cancelled=error}check('owned-process-cancel-waits-close',cancelled?.code==='privacy_rules_cancelled')
 await owner.close();let closed;try{await owner.list()}catch(error){closed=error}check('closed-owner-refuses-new-process',closed?.code==='privacy_rules_closed')
}catch(error){check('completed-without-unexpected-error',false);console.log(error.code||error.name)}finally{await owner.close()}
console.log(`RESULT ${passed}/${passed+failed} PASS; ${failed} FAIL`);console.log('SCOPE real public rules owner only; human review/NER/document effect not asserted by this probe');process.exitCode=failed?1:0
