/** Existing vault facts plus one public CLI rules owner; no review/signature is invented here. */
import {randomUUID} from 'node:crypto'
import {join,isAbsolute,parse} from 'node:path'
import {existsSync,writeFileSync} from 'node:fs'
import {createPrivacyRulesOwner,PrivacyRulesError,parseRulesMd,renderRulesMd} from './privacy-rules.js'
import {createPrivacyVaultCompatibility,encryptRulePackage,decryptRulePackage,PRIVACY_PENDING_PROMPT_MAX,PRIVACY_MAX_SOURCES} from './privacy-vault.js'
import {mountPrivacySourceRoutes} from './privacy-sources.js'
import {PRIVACY_PREFIX,privacyRequestOwner} from './privacy.js'
import {createPrivacyScopes,PRIVACY_REVIEW_RULE_TYPES,assertPrivacyWhitelistType} from './privacy-scopes.js'

const fail=(code,status=400)=>{throw new PrivacyRulesError(code,status)}
const parseIds=value=>{if(!Array.isArray(value)||value.length>PRIVACY_MAX_SOURCES||value.some(id=>typeof id!=='string'||!id))fail('privacy_sources_invalid');return[...new Set(value)]}
const passwordOf=input=>{if(typeof input.password!=='string'||input.password.length<8||input.password.length>128)fail('privacy_rule_password_invalid');return input.password}
const safeFailure=failure=>failure.code||(['privacy_data_key_conflict'].includes(failure.message)?failure.message:'privacy_control_operation_failed')

export function sanitizeTexts(parts){
 if(!Array.isArray(parts)||parts.some(p=>typeof p!=='string')||parts.join('').length>200000)fail('privacy_text_invalid')
 const seen=new Map(),aliases={},counts=new Map()
 const occupied=parts.join('\n')
 const token=(kind,raw)=>{
  if(!raw)return raw
  const key=kind+'|'+raw
  if(!seen.has(key)){
   let n=counts.get(kind)||0
   do{n++}while(occupied.includes('['+kind+'-'+n+']'))
   counts.set(kind,n)
   const tag='['+kind+'-'+n+']'
   seen.set(key,tag)
   if(kind==='姓名')aliases[tag]='当事人'+n
  }
  return seen.get(key)
 }
 const roles=/(原告|被告|被申请人|申请人|委托人|当事人|甲方|乙方|上诉人|法定代表人)([：:\s]*)([\p{Script=Han}]{2,4}?)(?=$|[\s，。；、：,;:.！？的向将与和诉于系在已称因对及为])|(?<![A-Za-z0-9])([0-9]{17}[\dXx]|[0-9]{15,19}|1[3-9]\d{9})(?!\d)|([\w.+-]+@[\w.-]+\.\w+)/gu
 const tagged=parts.map(part=>part.replace(roles,(_,role,gap,name,num,email)=>name?role+gap+token('姓名',name):token(email?'邮箱':'号码',email||num)))
 const known=[...seen].filter(([key])=>key.startsWith('姓名|')).map(([key,tag])=>[key.slice(3),tag]).sort((a,b)=>b[0].length-a[0].length)
 const texts=tagged.map(text=>known.reduce((out,[name,tag])=>out.replaceAll(name,tag),text))
 return {texts,aliases}
}

export function createPrivacyControl({dataDir,keychain,documentReview,invokePrivacy,sources,privacyService,modelText}){
 const shutdown=new AbortController(),prepared=new Map()

 const rules=createPrivacyRulesOwner(documentReview),vault=createPrivacyVaultCompatibility({dataDir,keychain}),{store,cipher,audit}=vault,pendingReview=new Map(),legacyReviews=new Map()
 if(!store.db.prepare('PRAGMA table_info(pending_ai_request)').all().some(column=>column.name==='revision'))store.db.exec('ALTER TABLE pending_ai_request ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
 if(!store.db.prepare('PRAGMA table_info(pending_ai_request)').all().some(column=>column.name==='migration_source_id'))store.db.exec('ALTER TABLE pending_ai_request ADD COLUMN migration_source_id TEXT')
 store.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS pending_migration_once ON pending_ai_request(migration_source_id) WHERE migration_source_id IS NOT NULL')
 const readCase=(id,request)=>{const path='/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id='+encodeURIComponent(id);return privacyRequestOwner(request,[path])(path)}
 const scopes=createPrivacyScopes({vault,rules,configuration:documentReview,sources,readCase})
 const authorizePending=async(payload,request)=>{
  if(payload.caseId&&(await readCase(payload.caseId,request)).case?.id!==payload.caseId)fail('privacy_context_case_not_found',404)
 }
 const reviewOwner=()=>{if(!privacyService)fail('privacy_review_owner_unavailable',503);return privacyService}
 // This column is an optimistic revision on the existing pending row, not another task ledger.
 const row=id=>{const value=store.db.prepare('SELECT * FROM pending_ai_request WHERE id=?').get(String(id||''));if(!value)fail('privacy_pending_not_found',404);return value}
 const current=row=>row.policy_version==='public-review-v1'
 const decode=async value=>{try{return JSON.parse((await cipher.decrypt(Buffer.from(value.prompt_cipher,'base64'),'pending-ai:'+value.id)).toString('utf8'))}catch(failure){fail(safeFailure(failure),503)}}
 const dto=value=>({id:value.id,scope:value.scope,sessionId:value.session_id,modelId:value.model_id,revision:value.revision,createdAt:value.created_at,updatedAt:value.updated_at,legacy:!current(value),migratedFrom:value.migration_source_id||null,migratedTo:store.db.prepare('SELECT id FROM pending_ai_request WHERE migration_source_id=?').get(value.id)?.id||null,deliveryAvailable:false,requiresCurrentReview:true})
 const savePayload=async(value,payload,kind)=>{const encrypted=(await cipher.encrypt(Buffer.from(JSON.stringify(payload)),'pending-ai:'+value.id)).toString('base64');store.db.exec('BEGIN IMMEDIATE');try{const changed=store.db.prepare('UPDATE pending_ai_request SET prompt_cipher=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(encrypted,Date.now(),value.id,value.revision);if(!changed.changes)fail('privacy_pending_revision_conflict',409);audit(kind,value.id,{attachmentCount:payload.attachments.length});store.db.exec('COMMIT')}catch(failure){store.db.exec('ROLLBACK');throw failure}return dto(row(value.id))}
 const service={
  rules,vault,scopes,
  reviewCandidates:(input,request)=>scopes.reviewCandidates(input,request,reviewOwner()),
  reviewDecision:(input,request)=>scopes.reviewDecision(input,request,reviewOwner()),
  backupScope:()=>({owner:'juscite-workspace',version:1,
   databases:{'privacy-sources':{kind:'database',path:join(dataDir,'modules/juscite.redaction.anonymizer.db')},'privacy-vault':{kind:'database',path:join(dataDir,'modules/juscite.privacy.vault.db')}},
   directories:{'privacy-source-files':{kind:'directory',path:join(dataDir,'modules/juscite.redaction.anonymizer/sources')},'compliance-tasks':{kind:'directory',path:join(dataDir,'data-compliance/tasks')}},
   files:isAbsolute(documentReview?.rulesFile||'')?{'privacy-global-rules':{kind:'file',path:documentReview.rulesFile,optional:true,exists:existsSync(documentReview.rulesFile)}}:{},
   derivedRules:isAbsolute(documentReview?.vaultDir||'')?{path:join(documentReview.vaultDir,'gateway/juscite-document-review'),include:false,rebuildable:true,contains:'per-owned-job effective-rules.json and transient input/output'}:{include:false,rebuildable:true},
   excluded:[{domain:'OS-keychain',reason:'never-archive-data-key; old ciphertext without its key stays unavailable'},{domain:'independent-engine-vault',...(isAbsolute(documentReview?.vaultDir||'')?{path:documentReview.vaultDir}:{}),reason:'no-public-backup-contract; no private vault scan or whole-root copy'}],
   restoredReferences:{status:'requires-owner-validation',unavailable:'interrupted/current-review-required',automaticOriginalRecovery:false}}),
  state:()=>({rules:rules.state(),vault:vault.state(),legacyRulesApplied:false,contexts:'encrypted-scoped-rules',ruleScopes:['global','context','source'],pendingResume:'signed-local-deliveries-only',automaticCloudSend:false}),
  readiness:()=>reviewOwner().readiness(true),
  async listRules(){return{...await rules.list(),scope:'global',legacy:await vault.legacyRules(),dshTextRules:false,entityTypes:PRIVACY_REVIEW_RULE_TYPES}},
  async applyRules(input){
   const{whitelistEntityType,...change}=input
   if(change.whitelist?.add?.length)assertPrivacyWhitelistType(whitelistEntityType)
   const result=await rules.apply(change)
   audit('privacy.rules.apply','public-cli',{revision:result.revision})
   if(isAbsolute(documentReview?.rulesFile||'')){
    const {dir,name}=parse(documentReview.rulesFile)
    const copy=join(dir,name+'.md')
    if(copy!==documentReview.rulesFile){
     try{writeFileSync(copy,renderRulesMd(result),{flag:'wx',mode:0o600})}
     catch(failure){if(failure.code!=='EEXIST')audit('privacy.rules.copy.failed','public-cli',{revision:result.revision,code:failure.code||'privacy_rules_copy_failed'})}
    }
   }
   return result
  },
  async sendStrict(input,request){
   if(input.global===true)fail('privacy_global_reviewer_unavailable',409)
   const entry=prepared.get(input.ticket)
   if(!entry||entry.expires<Date.now()||input.confirm!==true||entry.id!==input.id||entry.model!==input.model)fail('privacy_preview_required',409)
   prepared.delete(input.ticket)
   const signal=AbortSignal.any([shutdown.signal,request.signal,AbortSignal.timeout(60000)])
   signal.throwIfAborted()
   const latest=row(entry.id),payload=await decode(latest)
   await authorizePending(payload,request)
   const gate=await privacyRequestOwner(request)('/v1/juscite.airplane.gate/state')
   if(gate.enabled!==false)fail('privacy_outbound_disabled',403)
   if(!current(latest)||latest.revision!==entry.revision||payload.review?.documentId!==entry.documentId)fail('privacy_pending_revision_conflict',409)
   const signed=await privacyService.signedText(entry.documentId,request)
   signal.throwIfAborted()
   if(entry.expires<Date.now()||row(entry.id).revision!==entry.revision||signed!==entry.signed)fail('privacy_pending_revision_conflict',409)
   const messages=[{role:'user',content:entry.texts.join('\n')}]
   const result=await modelText.complete({messages,model:entry.model,timeoutMs:60000,signal})
   signal.throwIfAborted()
   const text=String(result.text).replace(/\[姓名-\d+\]/g,tag=>entry.aliases[tag]||tag)
   return {text,model:entry.model,review:'signed-text-only'}
  },
  async preflight(input,request){
   if(input.global===true)fail('privacy_global_reviewer_unavailable',409)
   if(input.texts!==undefined)return {...sanitizeTexts(input.texts),ready:false,review:'unreviewed',automaticCloudSend:false}
   if(input.strict===true){
    const value=row(input.pendingId),payload=await decode(value)
    if(!current(value)||input.expectedRevision!==value.revision||!payload.review?.documentId||payload.attachments.length||
      typeof input.model!=='string'||!input.model.trim()||input.model.length>160)fail('privacy_signed_text_only',409)
    await authorizePending(payload,request)
    const documentId=payload.review.documentId,signed=await privacyService.signedText(documentId,request)
    const {texts,aliases}=sanitizeTexts(signed.split('\n'))
    const ticket=randomUUID()
    for(const [id,p] of prepared)if(p.expires<Date.now()||p.id===value.id)prepared.delete(id)
    if(prepared.size>=20)fail('privacy_preview_limit',429)
    prepared.set(ticket,{id:value.id,expires:Date.now()+300000,revision:value.revision,model:input.model,documentId,signed,texts,aliases})
    return {ticket,texts,aliases,ready:true,automaticCloudSend:false,review:'signed-text-only'}
   }
   const attachments=input.pendingId?(await decode(row(input.pendingId))).attachments:parseIds(input.sourceIds||[]).map(sourceId=>({sourceId})),items=[]
   for(const {sourceId,lineage} of attachments){
    let item
    try{item=await sources.collect({id:sourceId},request)}
    catch(failure){
     if(failure.code!=='source_revision_changed')throw failure
     item={...sources.item(sourceId),delivery:{reason:failure.code}}
    }
    if(item.delivery.reason==='source_revision_changed'||lineage&&JSON.stringify(lineage)!==JSON.stringify(item.source.lineage))
     item.delivery={...item.delivery,status:'stale_source',deliveryAvailable:false,reason:'source_revision_changed'}
    items.push(item)
   }
   return{ready:items.length>0&&items.every(item=>item.delivery.status==='done'&&item.delivery.deliveryAvailable===true),items,manualReviewRequired:true,automaticCloudSend:false}
  },
  async exportRules(input){
   const document=await rules.list()
   if(input.format==='markdown'){
    audit('privacy.rules.export','markdown',{revision:document.revision})
    return{format:'markdown',content:renderRulesMd(document),revision:document.revision}
   }
   passwordOf(input);audit('privacy.rules.export','encrypted-package',{revision:document.revision})
   return{format:'lvrules',contentBase64:encryptRulePackage({schema:'juscite-public-rules-v1',document},input.password).toString('base64'),revision:document.revision}
  },
  async importRules(input){
   let next
   if(input.format==='markdown'){
    if(typeof input.content!=='string'||!input.content.trim()||input.content.length>6*1024*1024)fail('privacy_rule_package_invalid')
    const {document,errors}=parseRulesMd(input.content)
    if(errors.length)throw Object.assign(new PrivacyRulesError('privacy_rules_md_invalid',400),{errors})
    next=document
   }else{
    passwordOf(input);if(typeof input.contentBase64!=='string'||input.contentBase64.length>8*1024*1024)fail('privacy_rule_package_invalid')
    let document;try{document=decryptRulePackage(Buffer.from(input.contentBase64,'base64'),input.password)}catch{fail('privacy_rule_package_invalid')}
    if(document.schema!=='juscite-public-rules-v1')fail('privacy_legacy_rule_package_requires_explicit_migration',409)
    next=document.document
   }
   if(input.confirmReplace!==true)fail('privacy_rule_replace_confirmation_required')
   const previous=await rules.list()
   if(!next||next.schemaVersion!=='custom-rules-v1'||!Array.isArray(next.rules)||!Array.isArray(next.blacklist)||!Array.isArray(next.whitelist))fail('privacy_rule_package_invalid')
   const remove=previous.rules.filter(old=>!next.rules.some(item=>item.id===old.id)).map(item=>item.id),add=next.rules.filter(item=>!previous.rules.some(old=>old.id===item.id)),update=next.rules.filter(item=>previous.rules.some(old=>old.id===item.id))
   return service.applyRules({revision:input.revision,whitelistEntityType:input.whitelistEntityType,remove,add,update,blacklist:{add:next.blacklist.filter(item=>!previous.blacklist.includes(item)),remove:previous.blacklist.filter(item=>!next.blacklist.includes(item))},whitelist:{add:next.whitelist.filter(item=>!previous.whitelist.includes(item)),remove:previous.whitelist.filter(item=>!next.whitelist.includes(item))},...(next.spreadsheetHeaderSearchRows!==undefined?{spreadsheetHeaderSearchRows:next.spreadsheetHeaderSearchRows}:{})})
  },
  contexts:()=>scopes.contexts(),
  pending:()=>({items:store.db.prepare('SELECT * FROM pending_ai_request ORDER BY created_at DESC').all().map(dto),count:store.pendingCount()}),
  async savePending(input){
   let prompt=input.prompt,legacySource
   if(input.legacyId){
    if(input.confirmMigration!==true||!Array.isArray(input.sourceIds))fail('privacy_pending_migration_confirmation_required')
    const prior=store.db.prepare('SELECT * FROM pending_ai_request WHERE migration_source_id=?').get(String(input.legacyId));if(prior)return{pending:dto(prior),created:false}
    legacySource=row(input.legacyId);if(current(legacySource))fail('privacy_pending_migration_source_invalid')
    const legacy=await decode(legacySource);if(!Array.isArray(legacy.attachments))fail('privacy_cipher_invalid',409)
    if(legacy.attachments.length&&input.confirmAttachmentReplacement!==true)fail('privacy_pending_attachment_reselection_required')
    prompt=legacy.prompt
   }
   if(typeof prompt!=='string'||!prompt.length||prompt.length>PRIVACY_PENDING_PROMPT_MAX)fail('privacy_pending_prompt_invalid')
   if(!['chat','document'].includes(input.scope))fail('privacy_pending_scope_invalid')
   if(input.ruleContextId!==undefined&&input.ruleContextId!==null&&typeof input.ruleContextId!=='string'||input.caseId!==undefined&&input.caseId!==null&&typeof input.caseId!=='string')fail('privacy_context_invalid')
   const attachments=parseIds(input.sourceIds||[]),sourceRows=attachments.map(id=>sources.item(id).source),caseIds=[...new Set(sourceRows.map(row=>row.caseId).filter(Boolean))],caseId=input.caseId||(caseIds.length===1?caseIds[0]:null)
   if(caseId&&sourceRows.some(row=>row.caseId&&row.caseId!==caseId))fail('privacy_pending_case_mismatch',403)
   const payload={prompt,attachments:sourceRows.map(source=>({sourceId:source.id,...(source.lineage?{lineage:source.lineage}:{})})),caseId,ruleContextId:input.ruleContextId||null,review:null}
   if(input.id){const value=row(input.id);if(!current(value))fail('privacy_legacy_pending_readonly',409);if(input.expectedRevision!==value.revision)fail('privacy_pending_revision_conflict',409);if(pendingReview.has(value.id)||(await decode(value)).review)fail('privacy_pending_review_locked',409);return{pending:await savePayload(value,payload,'privacy.pending.update')}}
   const id='pending_'+randomUUID(),promptCipher=(await cipher.encrypt(Buffer.from(JSON.stringify(payload)),'pending-ai:'+id)).toString('base64'),now=Date.now()
   store.db.exec('BEGIN IMMEDIATE');try{store.db.prepare('INSERT INTO pending_ai_request(id,scope,session_id,model_id,prompt_cipher,selections_json,policy_version,created_at,updated_at,migration_source_id)VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,input.scope,typeof input.sessionId==='string'?input.sessionId:null,typeof input.modelId==='string'?input.modelId:null,promptCipher,JSON.stringify(attachments),'public-review-v1',now,now,legacySource?.id||null);audit(legacySource?'privacy.pending.migrate':'privacy.pending.save',id,{attachmentCount:attachments.length,...(legacySource?{legacyId:legacySource.id}:{})});store.db.exec('COMMIT')}catch(failure){store.db.exec('ROLLBACK');if(legacySource){const prior=store.db.prepare('SELECT * FROM pending_ai_request WHERE migration_source_id=?').get(legacySource.id);if(prior)return{pending:dto(prior),created:false}}throw failure}return{pending:dto(row(id)),created:true}
  },
  async reviewPending(input,request){
   if(pendingReview.has(input.id))return pendingReview.get(input.id)
   const operation=(async()=>{const value=row(input.id),payload=await decode(value);if(!current(value)){
    const prior=legacyReviews.get(value.id)
    if(prior){let review;try{review=await invokePrivacy('document-status',{documentId:prior.documentId},request)}catch(failure){if(failure.code!=='privacy_document_not_found')throw failure;review={status:'interrupted',deliveryAvailable:false,restartReviewRequired:true}}if(!input.restart)return{pending:dto(value),review,requiresAttachmentReview:prior.requiresAttachmentReview};if(['preparing','review_required'].includes(review.status))fail('privacy_review_cancel_required',409)}
    const receipt=await vault.startLegacyPendingReview(input.id,async old=>({requiresAttachmentReview:old.attachments.length>0,...await invokePrivacy('review-submit',{fileName:'pending.txt',contentBase64:Buffer.from(old.text).toString('base64')},request,{rulesSnapshot:await scopes.snapshot(null,{},request)})}));legacyReviews.set(value.id,{documentId:receipt.documentId,requiresAttachmentReview:receipt.requiresAttachmentReview});return{pending:dto(value),review:receipt,requiresAttachmentReview:receipt.requiresAttachmentReview}
   }
    if(input.ruleContextId!==undefined&&input.ruleContextId!==payload.ruleContextId)fail('privacy_pending_context_locked',409)
    if(payload.review){
     let review
     try{review=await invokePrivacy('document-status',{documentId:payload.review.documentId},request)}catch(failure){if(failure.code!=='privacy_document_not_found')throw failure;review={status:'interrupted',deliveryAvailable:false,restartReviewRequired:true}}
     if(!input.restart)return{pending:dto(value),review}
     if(['preparing','review_required','reviewing'].includes(review.status))fail('privacy_review_cancel_required',409)
    }
    const rulesSnapshot=await scopes.snapshot(null,{ruleContextId:payload.ruleContextId,caseId:payload.caseId},request),review=await invokePrivacy('review-submit',{fileName:'pending.txt',contentBase64:Buffer.from(payload.prompt).toString('base64')},request,{rulesSnapshot});if(!review.documentId)fail('privacy_review_contract_invalid',503)
    payload.review={documentId:review.documentId};await savePayload(value,payload,'privacy.pending.review');return{pending:dto(row(value.id)),review}
   })();pendingReview.set(input.id,operation);try{return await operation}finally{pendingReview.delete(input.id)}
  },
  async resumePending(input,request){
   const value=row(input.id);if(!current(value))fail('privacy_legacy_pending_requires_current_review',409)
   const payload=await decode(value);if(!payload.review?.documentId)fail('privacy_review_required',409)
   const review=await invokePrivacy('document-collect',{documentId:payload.review.documentId},request);if(review.status!=='done'||!review.deliveryAvailable||!review.downloadUrl)return{pending:dto(value),review,ready:false}
   const checked=payload.attachments.length?await service.preflight({pendingId:value.id},request):{ready:true,items:[]}
   const attachments=checked.items.map(({source,delivery})=>({sourceId:source.id,delivery}))
   if(!checked.ready||attachments.some(({delivery})=>!delivery.downloadUrl))return{pending:dto(value),review,attachments,ready:false,requiresAttachmentReview:true}
   audit('privacy.pending.local-delivery',value.id,{attachmentCount:attachments.length});return{pending:dto(value),review,attachments,ready:true,automaticCloudSend:false}
  },
  async deletePending(input,request){const value=row(input.id);if(current(value)){if(input.expectedRevision!==value.revision)fail('privacy_pending_revision_conflict',409);const payload=await decode(value);if(payload.review?.documentId){try{await invokePrivacy('document-cancel',{documentId:payload.review.documentId},request)}catch(failure){if(failure.code!=='privacy_document_not_found')throw failure}}}else if(legacyReviews.has(value.id)){try{await invokePrivacy('document-cancel',{documentId:legacyReviews.get(value.id).documentId},request)}catch(failure){if(failure.code!=='privacy_document_not_found')throw failure}legacyReviews.delete(value.id)}if(pendingReview.has(input.id))fail('privacy_pending_review_busy',409);store.deletePending(value.id);audit('privacy.pending.delete',value.id);return{deleted:true}},
  audits:()=>({items:store.db.prepare('SELECT id,kind,subject,created_at AS createdAt,payload_json AS counts FROM audit_events ORDER BY created_at DESC LIMIT 500').all()}),
  async close(){shutdown.abort();prepared.clear();await Promise.allSettled([...pendingReview.values()]);await sources.drain?.();await scopes.close();await rules.close();vault.close()},
 };return service
}

/** Root mounts this next to the existing privacy service; every operation reuses the same owner. */
export function mountPrivacyControlRoutes(ctx,{dataDir=process.env.JUSCITE_DATA_DIR,documentReview,privacyService}={}){
 const invokePrivacy=async(action,input,request,options)=>{if(options?.rulesSnapshot)return privacyService.submitReview(input,request,{textReview:action==='review-submit',rulesSnapshot:options.rulesSnapshot});const response=await privacyService.handle(new Request(new URL(PRIVACY_PREFIX+action,request.url),{method:'POST',headers:request.headers,body:JSON.stringify(input)})),value=await response.json();if(!response.ok||value.ok===false)throw Object.assign(new PrivacyRulesError(value.error||'privacy_operation_failed',response.status),{running:value.running});return value}
 let service
 const sources=mountPrivacySourceRoutes(ctx,{dataDir,privacyService,getRuleSnapshot:(source,input,request)=>service.scopes.snapshot(source,input,request)});service=createPrivacyControl({dataDir,keychain:ctx.keychain,modelText:ctx.modelText,documentReview,invokePrivacy,sources,privacyService})
 const routes=[['control-state','GET',()=>service.state()],['engine-readiness','POST',()=>service.readiness()],['rules','GET',()=>service.listRules()],['rules-apply','POST',input=>service.applyRules(input)],['rules-export','POST',input=>service.exportRules(input)],['rules-import','POST',input=>service.importRules(input)],['legacy-rules-export','POST',input=>service.vault.exportLegacyRules(input.ids,input.password)],['contexts','GET',()=>service.contexts()],['preflight','POST',(input,request)=>service.preflight(input,request)],['pending','GET',()=>service.pending()],['pending-save','POST',input=>service.savePending(input)],['pending-review','POST',(input,request)=>service.reviewPending(input,request)],['pending-resume','POST',(input,request)=>service.resumePending(input,request)],['pending-delete','POST',(input,request)=>service.deletePending(input,request)],['audit','GET',()=>service.audits()]]
 routes.push(['backup-scope','GET',()=>service.backupScope()],['context-save','POST',(input,request)=>service.scopes.saveContext(input,request)],['scope-rules','GET',input=>service.scopes.list(input)],['scope-rule-save','POST',input=>service.scopes.save(input)],['scope-rule-delete','POST',input=>service.scopes.delete(input)],['scope-rule-migrate','POST',(input,request)=>service.scopes.migrate(input,request)],['scope-rules-export','POST',input=>service.scopes.export(input)],['scope-rules-import','POST',input=>service.scopes.import(input)])
 routes.push(['send-strict','POST',(input,request)=>service.sendStrict(input,request)],['review-candidates','POST',(input,request)=>service.reviewCandidates(input,request)],['review-decision','POST',(input,request)=>service.reviewDecision(input,request)])
 for(const[action,method,handler]of routes)ctx.effect(()=>ctx.connection.fetch.register({path:PRIVACY_PREFIX+action,methods:method==='GET'?['GET','HEAD']:['POST'],requestBody:'buffered',fetch:async request=>{try{if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)fail('privacy_origin_rejected',403);const input=method==='GET'?Object.fromEntries(new URL(request.url).searchParams):await request.json();if(!input||typeof input!=='object'||Array.isArray(input))fail('privacy_request_invalid');return Response.json({ok:true,...await handler(input,request)},{headers:{'cache-control':'no-store'}})}catch(failure){return Response.json({ok:false,error:safeFailure(failure),...(failure.errors?{errors:failure.errors}:{}),...(failure.running?{running:failure.running.map(slot=>slot.split(':')[0])}:{})},{status:failure.status||400,headers:{'cache-control':'no-store'}})}}}))
 ctx.effect(()=>()=>service.close());return{service,sources}
}
