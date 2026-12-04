#!/usr/bin/env node
/** Actual public validators and the existing P SQL/cipher owner. No model, review or signature requests.
 * @cat: 守卫
 */
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {validatePrivacyRules,createPrivacyRulesOwner,privacyCliRuntime} from '../plugins/dsh-engine/workspace/privacy-rules.js'
import {createPrivacyVaultCompatibility} from '../plugins/dsh-engine/workspace/privacy-vault.js'
import {createPrivacyScopes} from '../plugins/dsh-engine/workspace/privacy-scopes.js'

const engine=process.argv[2];if(!engine)throw Error('Explicit public stage required')
const parent=resolve(tmpdir()),root=mkdtempSync(join(parent,'juscite-rule-validation-')),keys=new Map(),configuration={anonymizerRoot:resolve(engine),vaultDir:join(root,'vault'),rulesFile:join(root,'rules.json'),nodeExecutable:process.execPath}
for(const key of Object.keys(process.env))if(!['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].includes(key))delete process.env[key]
Object.assign(process.env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'AppData/Roaming'),LOCALAPPDATA:join(root,'AppData/Local'),JUSCITE_SKIP_LOCAL_ENV:'1'})
mkdirSync(configuration.vaultDir);const vault=createPrivacyVaultCompatibility({dataDir:root,keychain:{get:async name=>keys.get(name)||null,set:async(name,value)=>keys.set(name,value)}}),rules=createPrivacyRulesOwner(configuration),scopes=createPrivacyScopes({vault,rules,configuration,sources:{item(){throw Error('unexpected source lookup')}},readCase(){throw Error('unexpected case lookup')}})
const empty=()=>({schemaVersion:'custom-rules-v1',revision:0,rules:[],blacklist:[],whitelist:[]}),refused=async(fn,code)=>{try{await fn();return false}catch(error){if(error.code!==code)throw error;return true}}
let passed=0,failed=0;const check=(id,ok)=>{console.log((ok?'PASS ':'FAIL ')+id);ok?passed++:failed++}
try{
 process.env.LCA_RELEASE_CHANNEL=join(root,'unselected-font-channel');check('font-channel-is-not-inherited-from-parent',!('LCA_RELEASE_CHANNEL'in privacyCliRuntime(configuration).env))
 const releaseChannel=join(root,'selected-font-channel');check('only-explicit-font-channel-and-independent-vault-pass-to-child',privacyCliRuntime({...configuration,releaseChannel}).env.LCA_RELEASE_CHANNEL===releaseChannel&&privacyCliRuntime({...configuration,releaseChannel}).env.LCA_VAULT_ROOT===configuration.vaultDir);delete process.env.LCA_RELEASE_CHANNEL
 await validatePrivacyRules(configuration,empty());check('existing-scalar-validator-contract',true)
 await validatePrivacyRules(configuration,[{...empty(),rules:[{id:'disabled-valid',pattern:'safe',track:'mask',enabled:false}]},empty()]);check('one-public-worker-validates-multiple-documents',true)
 const context=(await scopes.saveContext({kind:'project',name:'合成校验边界'})).context,target={scope:'context',contextId:context.id},saved=await scopes.save({...target,expectedRevision:1,type:'regex',pattern:'safe',track:'mask',enabled:false});check('valid-disabled-payload-is-retained',saved.revision===2&&saved.rules.length===1&&saved.rules[0].enabled===false)
 const count=vault.store.ruleCount();check('disabled-malformed-regex-still-has-public-error',await refused(()=>scopes.save({...target,expectedRevision:2,type:'regex',pattern:'[',enabled:false}),'rules_bad_rule')&&vault.store.ruleCount()===count&&(await scopes.list(target)).revision===2)
 check('disabled-empty-literal-still-has-public-error',await refused(()=>scopes.save({...target,expectedRevision:2,type:'whitelist',value:'',entityType:'email',enabled:false}),'rules_bad_document')&&vault.store.ruleCount()===count)
 await rules.apply({revision:0,blacklist:{add:['synthetic-list-conflict']}});check('complete-proposed-collection-still-rejects-list-conflict',await refused(()=>scopes.save({...target,expectedRevision:2,type:'whitelist',value:'synthetic-list-conflict',entityType:'email'}),'rules_list_conflict')&&vault.store.ruleCount()===count)
 let policy=await refused(()=>scopes.save({...target,expectedRevision:2,type:'whitelist',value:'synthetic'}),'privacy_whitelist_type_required');for(const entityType of ['id_card','bank_card','passport','credit_code','face','seal','secret'])policy=await refused(()=>scopes.save({...target,expectedRevision:2,type:'whitelist',value:'synthetic',entityType}),'privacy_review_high_risk_whitelist_forbidden')&&policy;check('typed-policy-and-all-seven-high-risk-refusals-remain',policy&&vault.store.ruleCount()===count)
}catch(error){console.log('RUN_ERROR '+(error.code||error.message));failed++}
finally{await scopes.close();await rules.close();vault.close();assert.equal(dirname(resolve(root)),parent);rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})}
console.log(`RESULT ${passed}/9 PASS; ${failed} FAIL; ${Math.max(0,9-passed-failed)} NOT_RUN; public validation and explicit child environment only`);process.exitCode=failed?1:0
