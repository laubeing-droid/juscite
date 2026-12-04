/** Scoped rule facts stay in the existing encrypted privacy tables. Public CLI primitives own rule validation. */
import {randomUUID} from 'node:crypto'
import {PrivacyRulesError,validatePrivacyRules} from './privacy-rules.js'
import {encryptRulePackage,decryptRulePackage,PRIVACY_HIGH_RISK_TYPES} from './privacy-vault.js'

const fail=(code,status=400)=>{throw new PrivacyRulesError(code,status)}
const modernKind='public-scoped-v1',migrationKind='public-migration-reference-v1'
const persistenceUnavailable=new Set(['privacy_document_not_configured','privacy_document_cli_unavailable','privacy_document_node26_required','privacy_rules_not_configured','privacy_rules_process_unavailable','privacy_rules_closed','privacy_rules_timeout'])
const empty=()=>({schemaVersion:'custom-rules-v1',revision:0,rules:[],blacklist:[],whitelist:[]})
const literalPattern=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
// Existing F5g fifteen-type contract; current public canon keys map only where explicit.
export const PRIVACY_REVIEW_RULE_TYPES=['person_name','organization','case_number','id_card','mobile','landline','bank_card','email','address','passport','credit_code','vehicle_plate','secret','face','seal']
export const PRIVACY_REVIEW_TYPE_MAP={name:'person_name',org_suffix:'organization',case_no:'case_number',id_card:'id_card',phone:'mobile',landline:'landline',bank_card:'bank_card',email:'email',address_label:'address',passport:'passport',uscc:'credit_code',plate:'vehicle_plate',face_detect:'face',seal:'seal'}
export function assertPrivacyWhitelistType(entityType){
 if(!entityType)fail('privacy_whitelist_type_required')
 if(!PRIVACY_REVIEW_RULE_TYPES.includes(entityType))fail('privacy_rule_entity_type_invalid')
 if(PRIVACY_HIGH_RISK_TYPES.includes(entityType))fail('privacy_review_high_risk_whitelist_forbidden',409)
}

export function createPrivacyScopes({vault,rules,configuration,sources,readCase}){
 const{store,cipher,audit}=vault,db=store.db
 if(!db.prepare('PRAGMA table_info(privacy_context)').all().some(row=>row.name==='archived'))db.exec('ALTER TABLE privacy_context ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
 if(!db.prepare('PRAGMA table_info(privacy_rule)').all().some(row=>row.name==='migration_source_id'))db.exec('ALTER TABLE privacy_rule ADD COLUMN migration_source_id TEXT')
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS privacy_rule_migration_once ON privacy_rule(migration_source_id) WHERE migration_source_id IS NOT NULL')
 let tail=Promise.resolve(),closed=false
 const serial=operation=>{if(closed)fail('privacy_scopes_closed',503);const current=tail.then(operation);tail=current.then(()=>undefined,()=>undefined);return current}
 const context=id=>{const row=db.prepare('SELECT * FROM privacy_context WHERE id=?').get(String(id||''));if(!row||row.kind==='source')fail('privacy_context_not_found',404);return row}
 const contextDto=row=>({id:row.id,name:row.name,kind:row.kind,caseId:row.case_id,revision:row.rule_version,archived:row.archived===1})
 const decode=async row=>{try{return JSON.parse((await cipher.decrypt(Buffer.from(row.value_cipher,'base64'),'privacy-rule:'+row.id)).toString('utf8'))}catch(failure){fail(failure.code||'privacy_cipher_unavailable',503)}}
 const bucket=input=>{
  if(input.scope==='context'){const row=context(input.contextId);if(row.archived)fail('privacy_context_archived',409);return{id:row.id,row,scope:'context',contextId:row.id,sourceId:null,caseId:row.case_id}}
  if(input.scope==='source'){const source=sources.item(input.sourceId).source,id='source:'+source.id,row=db.prepare('SELECT * FROM privacy_context WHERE id=?').get(id);return{id,row,scope:'source',contextId:id,sourceId:source.id,caseId:source.caseId,name:source.displayName}}
  fail('privacy_rule_scope_invalid')
 }
 const revision=group=>group.row?.rule_version??0
 const assertRevision=(group,input)=>{if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision!==revision(group))fail('privacy_scope_revision_conflict',409)}
 const rows=group=>db.prepare('SELECT * FROM privacy_rule WHERE kind=? AND context_id=? AND scope=? ORDER BY created_at,id').all(modernKind,group.id,group.scope)
 const ensureBucket=group=>{if(!group.row)db.prepare('INSERT INTO privacy_context(id,kind,case_id,name,rule_version,mapping_version,created_at,updated_at)VALUES(?,?,?,?,0,1,?,?)').run(group.id,'source',group.caseId||null,group.name,Date.now(),Date.now())}
 const changeRevision=group=>db.prepare('UPDATE privacy_context SET rule_version=rule_version+1,updated_at=? WHERE id=?').run(Date.now(),group.id)
 const transact=operation=>{db.exec('BEGIN IMMEDIATE');try{const result=operation();db.exec('COMMIT');return result}catch(failure){db.exec('ROLLBACK');throw failure}}
 const contribution=(document,row,payload)=>{if(row.enabled!==1)return;if(payload.type==='regex')document.rules.push({id:row.id,pattern:payload.pattern,label:payload.label||'',track:payload.track,enabled:true});else if(payload.type==='blacklist'||payload.type==='whitelist')document[payload.type].push(payload.value);else fail('privacy_rule_type_unsupported',409)}
 const validatePayload=payload=>{
  if(!payload||!['regex','blacklist','whitelist'].includes(payload.type))fail('privacy_rule_type_unsupported')
  if(payload.entityType!==undefined&&!PRIVACY_REVIEW_RULE_TYPES.includes(payload.entityType))fail('privacy_rule_entity_type_invalid')
  if(payload.type==='whitelist')assertPrivacyWhitelistType(payload.entityType)
 }
 const validateCollection=async records=>{
  const document=await rules.list(),disabled=[]
  for(const record of records){if(record.enabled===1)contribution(document,record,record.payload);else{const individual=empty();contribution(individual,{...record,enabled:1},record.payload);disabled.push(individual)}}
  document.blacklist=[...new Set(document.blacklist)];document.whitelist=[...new Set(document.whitelist)];await validatePrivacyRules(configuration,[...disabled,document])
 }
 const password=input=>{if(typeof input.password!=='string'||input.password.length<8||input.password.length>128)fail('privacy_rule_password_invalid');return input.password}
 const missingLegacy=(where,args)=>db.prepare(`SELECT id FROM privacy_rule r WHERE enabled=1 AND kind NOT IN (?,?) AND ${where} AND NOT EXISTS(SELECT 1 FROM privacy_rule migrated WHERE migrated.migration_source_id=r.id)`).all(modernKind,migrationKind,...args)
 const reviewSource=async(input,request)=>{
  const source=sources.item(input.id,input).source
  if(source.legacy||source.reviewKind!=='document'||!source.reviewRef)fail('privacy_review_required',409)
  if(source.caseId){const owner=await readCase(source.caseId,request);if(owner.case?.id!==source.caseId)fail('privacy_context_case_not_found',404)}
  return source
 }
 const candidateDto=span=>({index:span.index,start:span.start,end:span.end,type:span.type,entityType:PRIVACY_REVIEW_TYPE_MAP[span.type]||null,status:span.status,action:span.action})
 const service={
  async reviewCandidates(input,request,owner){
   const source=await reviewSource(input,request),state=await owner.reviewState(source.reviewRef,request),availability=rules.state();let global,persistenceError=availability.closed?'privacy_rules_closed':!availability.configured?'privacy_rules_not_configured':null
   if(!persistenceError)try{global=await rules.list()}catch(failure){if(!persistenceUnavailable.has(failure.code))throw failure;persistenceError=failure.code}
   return{sourceId:source.id,reviewRef:source.reviewRef,eventCount:state.eventCount,candidates:state.spans.map(candidateDto),revisions:{global:global?.revision??null,source:revision(bucket({scope:'source',sourceId:source.id})),context:source.ruleContextId?revision(bucket({scope:'context',contextId:source.ruleContextId})):null},contextId:source.ruleContextId,persistenceAvailable:!persistenceError,...(persistenceError?{persistenceError}:{})}
  },
  reviewDecision:(input,request,owner)=>serial(async()=>{
   if(input.confirmReviewed!==true||!Number.isSafeInteger(input.index)||input.index<0||!['occurrence','source','context','global'].includes(input.ruleScope))fail('privacy_review_decision_invalid')
   const source=await reviewSource(input,request)
   if(input.expectedReviewRef!==source.reviewRef)fail('privacy_review_reference_conflict',409)
   const state=await owner.reviewState(source.reviewRef,request),span=state.spans.find(row=>row.index===input.index)
   if(!span||span.status!=='active'||typeof span.surface!=='string'||!span.surface.length)fail('privacy_review_candidate_unavailable',409)
   const entityType=PRIVACY_REVIEW_TYPE_MAP[span.type]||null,scope=input.ruleScope
   if(scope!=='occurrence'&&(!rules.state().configured||rules.state().closed))fail('privacy_rule_persistence_unavailable',503)
   if(scope!=='occurrence'&&!entityType)fail('privacy_review_type_occurrence_only',409)
   if(scope!=='occurrence'&&PRIVACY_HIGH_RISK_TYPES.includes(entityType))fail('privacy_review_high_risk_whitelist_forbidden',409)
   if(scope!=='occurrence'&&state.spans.some(row=>row.surface===span.surface&&PRIVACY_HIGH_RISK_TYPES.includes(PRIVACY_REVIEW_TYPE_MAP[row.type])))fail('privacy_review_high_risk_whitelist_forbidden',409)
   const group=scope==='source'?bucket({scope,sourceId:source.id}):scope==='context'?bucket({scope,contextId:source.ruleContextId}):null
   const value=span.surface,payload={type:'whitelist',value,entityType},hash=scope==='occurrence'?null:await cipher.digest(JSON.stringify(payload),'public-scoped:'+scope+':'+(group?.id||'global'))
   const prior=hash?db.prepare('SELECT * FROM privacy_rule WHERE kind=? AND scope=? AND COALESCE(context_id,\'\')=? AND value_hash=?').get(modernKind,scope,group?.id||'',hash):null
   if(input.expectedEventCount!==state.eventCount&&!(prior&&span.action==='keep'))fail('privacy_review_revision_conflict',409)
   let global=null
   try{if(scope==='global')global=await rules.list();else if(prior&&persistenceUnavailable.has(rules.state().lastErrorCode))await rules.list();if(scope!=='occurrence'&&!prior){if(input.expectedRevision!==(global?.revision??revision(group)))fail('privacy_scope_revision_conflict',409);validatePayload(payload);if(group){const records=[];for(const row of rows(group))records.push({...row,payload:await decode(row)});records.push({id:'review-validation',enabled:1,payload});await validateCollection(records)}}}catch(failure){if(persistenceUnavailable.has(failure.code))fail('privacy_rule_persistence_unavailable',503);throw failure}
   // Validation may await public CLI processes. Re-read after it, before any human decision.
   if(sources.item(source.id).source.reviewRef!==source.reviewRef)fail('privacy_review_reference_conflict',409)
   const currentState=await owner.reviewState(source.reviewRef,request),currentSpan=currentState.spans.find(row=>row.index===span.index)
   if(!currentSpan||currentSpan.start!==span.start||currentSpan.end!==span.end||currentSpan.type!==span.type||currentSpan.surface!==value||currentSpan.status!=='active')fail('privacy_review_candidate_unavailable',409)
   if(input.expectedEventCount!==currentState.eventCount&&!(prior&&currentSpan.action==='keep'))fail('privacy_review_revision_conflict',409)
   if(currentSpan.action!=='keep'){
    const changed=await owner.keepReviewSpan(source.reviewRef,span.index,request),kept=changed.spans.find(row=>row.index===span.index)
    // The public endpoint has no atomic CAS. Report an interleaving honestly; never persist a rule from it.
    if(changed.eventCount!==currentState.eventCount+1){await owner.cancelReview(source.reviewRef);audit('privacy.review.concurrent.pause',source.id,{reviewRef:source.reviewRef,index:span.index});return{decisionApplied:true,ruleSaved:false,scope,partial:true,reviewPaused:true,restartReviewRequired:true,error:'privacy_review_concurrent_decision',deliveryAvailable:false}}
    if(!kept||kept.start!==span.start||kept.end!==span.end||kept.type!==span.type||kept.surface!==value||kept.action!=='keep')fail('privacy_review_decision_unconfirmed',409)
   }
   if(scope==='occurrence'){audit('privacy.review.occurrence',source.id,{reviewRef:source.reviewRef,index:span.index});return{decisionApplied:true,ruleSaved:false,scope,deliveryAvailable:false}}
   if(prior){audit('privacy.rule.review_sink',prior.id,{scope,sourceId:source.id,reviewRef:source.reviewRef,index:span.index,entityType,valueHash:hash,deduped:true});return{decisionApplied:true,ruleSaved:true,scope,privacyRuleId:prior.id,deduped:true,ruleActive:global?global.whitelist.includes(value):prior.enabled===1,revision:global?.revision??revision(group),deliveryAvailable:false}}
   let ruleApplied=false
   try{
    const id='rsc_'+randomUUID(),encrypted=(await cipher.encrypt(Buffer.from(JSON.stringify(payload)),'privacy-rule:'+id)).toString('base64')
    let globalRevision=global?.revision
    if(global&&!global.whitelist.includes(value))globalRevision=(await rules.apply({revision:global.revision,whitelist:{add:[value]}})).revision
    ruleApplied=!!global
    transact(()=>{if(group){const current=bucket(scope==='source'?{scope,sourceId:source.id}:{scope,contextId:source.ruleContextId});assertRevision(current,input);ensureBucket(current)}db.prepare('INSERT INTO privacy_rule(id,context_id,source_id,scope,kind,entity_type,value_hash,value_cipher,note,treatment,enabled,version,created_at,updated_at)VALUES(?,?,?,?,?,?,?,?,?,?,1,1,?,?)').run(id,group?.id||null,scope==='source'?source.id:null,scope,modernKind,'public-whitelist',hash,encrypted,'public review decision','keep',Date.now(),Date.now());if(group)changeRevision(group);audit('privacy.rule.review_sink',id,{scope,sourceId:source.id,reviewRef:source.reviewRef,index:span.index,entityType,valueHash:hash,deduped:false})})
    return{decisionApplied:true,ruleSaved:true,scope,privacyRuleId:id,deduped:false,revision:globalRevision??revision(bucket(scope==='source'?{scope,sourceId:source.id}:{scope,contextId:source.ruleContextId})),deliveryAvailable:false}
   }catch(failure){return{decisionApplied:true,ruleSaved:false,ruleApplied,scope,partial:true,error:failure instanceof PrivacyRulesError?failure.code:'privacy_review_rule_save_failed',deliveryAvailable:false}}
  }),
  contexts:()=>({contexts:db.prepare("SELECT * FROM privacy_context WHERE kind<>'source' ORDER BY updated_at DESC,id").all().map(contextDto),readonly:false}),
  saveContext:(input,request)=>serial(async()=>{
   if(typeof input.name!=='string'||!input.name.trim()||input.name.length>160)fail('privacy_context_name_invalid')
   if(!['project','case'].includes(input.kind))fail('privacy_context_kind_invalid')
   const caseId=input.caseId||null;if(caseId){const owner=await readCase(caseId,request);if(owner.case?.id!==caseId)fail('privacy_context_case_not_found',404)}else if(input.kind==='case')fail('privacy_context_case_required')
   const previous=input.id?context(input.id):null;if(previous&&(input.expectedRevision!==previous.rule_version))fail('privacy_scope_revision_conflict',409)
   if(previous&&(previous.case_id!==caseId||previous.kind!==input.kind))fail('privacy_context_identity_immutable',409)
   const id=previous?.id||'ctx_'+randomUUID(),now=Date.now()
   transact(()=>{if(previous&&context(id).rule_version!==input.expectedRevision)fail('privacy_scope_revision_conflict',409);if(previous)db.prepare('UPDATE privacy_context SET name=?,archived=?,rule_version=rule_version+1,updated_at=? WHERE id=?').run(input.name.trim(),input.archived===true?1:0,now,id);else db.prepare('INSERT INTO privacy_context(id,kind,case_id,name,rule_version,mapping_version,created_at,updated_at,archived)VALUES(?,?,?,?,1,1,?,?,0)').run(id,input.kind,caseId,input.name.trim(),now,now);audit('privacy.context.save',id,{archived:input.archived===true})})
   return{context:contextDto(context(id))}
  }),
  async list(input){const group=bucket(input),result=[];for(const row of rows(group)){const payload=await decode(row);result.push({id:row.id,version:row.version,...payload,enabled:row.enabled===1,migratedFrom:row.migration_source_id})}return{scope:group.scope,contextId:group.scope==='context'?group.contextId:null,sourceId:group.sourceId,revision:revision(group),rules:result,entityTypes:PRIVACY_REVIEW_RULE_TYPES}},
  save:input=>serial(async()=>{
   let group=bucket(input);assertRevision(group,input)
   const previous=input.id?db.prepare('SELECT * FROM privacy_rule WHERE id=? AND kind=?').get(input.id,modernKind):null
   if(input.id&&!previous)fail('privacy_scoped_rule_not_found',404);if(previous&&(previous.context_id!==group.id||previous.scope!==group.scope))fail('privacy_rule_scope_mismatch',403)
   const entityType=input.entityType??(previous?(await decode(previous)).entityType:undefined),payload={type:input.type,...(input.type==='regex'?{pattern:input.pattern,label:input.label||'',track:input.track||'mask'}:{value:input.value}),...(entityType===undefined?{}:{entityType})};validatePayload(payload)
   if(previous&&previous.enabled===(input.enabled===false?0:1)&&JSON.stringify(await decode(previous))===JSON.stringify(payload))return{...await service.list(input),created:false,unchanged:true}
   const id=previous?.id||'rsc_'+randomUUID(),records=[];for(const row of rows(group))if(row.id!==previous?.id)records.push({...row,payload:await decode(row)});records.push({id,enabled:input.enabled===false?0:1,payload});await validateCollection(records)
   const hash=await cipher.digest(JSON.stringify(payload),'public-scoped:'+group.scope+':'+group.id),duplicate=db.prepare('SELECT id FROM privacy_rule WHERE kind=? AND context_id=? AND scope=? AND entity_type=? AND value_hash=?').get(modernKind,group.id,group.scope,'public-'+payload.type,hash)
   if(duplicate&&duplicate.id!==id){if(!input.id)return{...await service.list(input),created:false};fail('privacy_scope_rule_duplicate',409)}
   const encrypted=(await cipher.encrypt(Buffer.from(JSON.stringify(payload)),'privacy-rule:'+id)).toString('base64'),now=Date.now()
   transact(()=>{group=bucket(input);assertRevision(group,input);ensureBucket(group);if(previous)db.prepare('UPDATE privacy_rule SET value_cipher=?,value_hash=?,entity_type=?,treatment=?,enabled=?,version=version+1,updated_at=? WHERE id=?').run(encrypted,hash,'public-'+payload.type,payload.track||'mask',input.enabled===false?0:1,now,id);else db.prepare('INSERT INTO privacy_rule(id,context_id,source_id,scope,kind,entity_type,value_hash,value_cipher,note,treatment,enabled,version,created_at,updated_at)VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?,?)').run(id,group.contextId,group.sourceId,group.scope,modernKind,'public-'+payload.type,hash,encrypted,'public owner scoped rule',payload.track||'mask',input.enabled===false?0:1,now,now);changeRevision(group);audit('privacy.scope.rule.save',id,{scope:group.scope,contextId:group.scope==='context'?group.contextId:null,sourceId:group.sourceId})})
   return service.list(input)
  }),
  delete:input=>serial(async()=>{let group=bucket(input);assertRevision(group,input);const row=db.prepare('SELECT * FROM privacy_rule WHERE id=? AND kind=?').get(String(input.id||''),modernKind);if(!row||row.context_id!==group.id||row.scope!==group.scope)fail('privacy_scoped_rule_not_found',404);transact(()=>{group=bucket(input);assertRevision(group,input);if(row.migration_source_id)db.prepare('UPDATE privacy_rule SET kind=?,enabled=0,value_hash=NULL,updated_at=? WHERE id=?').run(migrationKind,Date.now(),row.id);else db.prepare('DELETE FROM privacy_rule WHERE id=?').run(row.id);changeRevision(group);audit('privacy.scope.rule.delete',row.id,{scope:group.scope})});return service.list(input)}),
  async export(input){const current=await service.list(input),contentBase64=encryptRulePackage({schema:'juscite-scoped-rules-v1',scope:current.scope,contextId:current.contextId,sourceId:current.sourceId,revision:current.revision,records:current.rules},password(input)).toString('base64');audit('privacy.scope.rule.export',current.contextId||current.sourceId,{scope:current.scope,count:current.rules.length});return{format:'lvrules',contentBase64,count:current.rules.length,scope:current.scope}},
  import:input=>serial(async()=>{
   password(input);if(input.confirmTarget!==true||!['merge','replace'].includes(input.mode))fail('privacy_scope_import_confirmation_required')
   if(typeof input.contentBase64!=='string'||input.contentBase64.length>8*1024*1024)fail('privacy_scope_package_invalid')
   let pack;try{pack=decryptRulePackage(Buffer.from(input.contentBase64,'base64'),input.password)}catch{fail('privacy_scope_package_invalid')}
   if(pack.schema!=='juscite-scoped-rules-v1'||!Array.isArray(pack.records))fail('privacy_scope_package_invalid')
   let group=bucket(input);assertRevision(group,input);const existing=rows(group),prepared=[],seen=new Set();let ignored=0
   if(input.mode==='merge')for(const row of existing)seen.add(JSON.stringify(await decode(row)))
   for(const record of pack.records){if(!record||Object.keys(record).some(key=>!['id','version','migratedFrom','type','pattern','label','track','value','enabled','entityType'].includes(key)))fail('privacy_scope_package_invalid');const payload={type:record.type,...(record.type==='regex'?{pattern:record.pattern,label:record.label||'',track:record.track||'mask'}:{value:record.value}),...((record.entityType??(record.type==='whitelist'?input.whitelistEntityType:undefined))===undefined?{}:{entityType:record.entityType??input.whitelistEntityType})};validatePayload(payload);const identity=JSON.stringify(payload);if(seen.has(identity)){ignored++;continue}seen.add(identity);const id='rsc_'+randomUUID();prepared.push({id,payload,enabled:record.enabled===false?0:1,cipher:(await cipher.encrypt(Buffer.from(identity),'privacy-rule:'+id)).toString('base64'),hash:await cipher.digest(identity,'public-scoped:'+group.scope+':'+group.id)})}
   const effective=input.mode==='merge'?await Promise.all(existing.map(async row=>({...row,payload:await decode(row)}))):[];await validateCollection([...effective,...prepared])
   transact(()=>{group=bucket(input);assertRevision(group,input);ensureBucket(group);if(input.mode==='replace')for(const row of existing){if(row.migration_source_id)db.prepare('UPDATE privacy_rule SET kind=?,enabled=0,value_hash=NULL,updated_at=? WHERE id=?').run(migrationKind,Date.now(),row.id);else db.prepare('DELETE FROM privacy_rule WHERE id=?').run(row.id)}for(const record of prepared)db.prepare('INSERT INTO privacy_rule(id,context_id,source_id,scope,kind,entity_type,value_hash,value_cipher,note,treatment,enabled,version,created_at,updated_at)VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?,?)').run(record.id,group.contextId,group.sourceId,group.scope,modernKind,'public-'+record.payload.type,record.hash,record.cipher,'explicit scoped import',record.payload.track||'mask',record.enabled,Date.now(),Date.now());if(prepared.length||input.mode==='replace'){changeRevision(group);audit('privacy.scope.rule.import',group.id,{scope:group.scope,mode:input.mode,count:prepared.length,ignored})}})
   return{...await service.list(input),imported:prepared.length,ignored}
  }),
  snapshot:(source,input={},request)=>serial(async()=>{
   const caseId=source?.caseId||input.caseId||null
   if(caseId&&request){const owner=await readCase(caseId,request);if(owner.case?.id!==caseId)fail('privacy_context_case_not_found',404)}
   let selected=input.ruleContextId===undefined?source?.ruleContextId:input.ruleContextId
   if(!selected&&caseId){const available=db.prepare("SELECT id FROM privacy_context WHERE case_id=? AND kind<>'source' AND archived=0 ORDER BY id").all(caseId);if(available.length>1)fail('privacy_rule_context_selection_required',409);selected=available[0]?.id||null}
   const selectedContext=selected?context(selected):null
   if(selectedContext?.archived)fail('privacy_context_archived',409)
   if(selectedContext?.case_id&&selectedContext.case_id!==caseId)fail('privacy_rule_context_case_mismatch',403)
   const inherited=source?.legacySourceId?sources.item(source.legacySourceId).source:null;if(inherited&&inherited.caseId!==source.caseId)fail('privacy_rule_source_case_mismatch',403)
   const global=await rules.list(),document={...global,rules:global.rules.map(row=>({...row})),blacklist:[...global.blacklist],whitelist:[...global.whitelist]},groups=[...(source?[bucket({scope:'source',sourceId:source.id})]:[]),...(inherited?[bucket({scope:'source',sourceId:inherited.id})]:[]),...(selectedContext?[bucket({scope:'context',contextId:selectedContext.id})]:[])]
   const legacy=missingLegacy("r.scope='global'",[]);for(const group of groups)legacy.push(...missingLegacy(group.scope==='source'?"r.scope='source' AND r.source_id=?":"r.scope='context' AND r.context_id=?",[group.scope==='source'?group.sourceId:group.id]))
   if(legacy.length)fail('privacy_legacy_rule_migration_required',409)
   for(const group of groups)for(const row of rows(group))contribution(document,row,await decode(row))
   document.blacklist=[...new Set(document.blacklist)];document.whitelist=[...new Set(document.whitelist)];await validatePrivacyRules(configuration,document)
   return{document,lineage:{globalRevision:global.revision,contextId:selectedContext?.id||null,contextRevision:selectedContext?.rule_version||0,sourceRevision:source?revision(groups[0]):0,...(inherited?{inheritedSourceId:inherited.id,inheritedSourceRevision:revision(groups[1])}:{}),ruleCount:document.rules.length,blacklistCount:document.blacklist.length,whitelistCount:document.whitelist.length}}
  }),
  migrate: (input,request)=>serial(async()=>{
   if(input.confirmMigration!==true||!['blacklist','whitelist','regex'].includes(input.targetType))fail('privacy_legacy_migration_confirmation_required')
   const row=db.prepare('SELECT * FROM privacy_rule WHERE id=?').get(String(input.id||''));if(!row||[modernKind,migrationKind].includes(row.kind))fail('privacy_legacy_rule_not_found',404)
   if(input.targetType==='whitelist'&&PRIVACY_HIGH_RISK_TYPES.includes(row.entity_type))fail('privacy_review_high_risk_whitelist_forbidden',409)
   const existing=db.prepare('SELECT id FROM privacy_rule WHERE migration_source_id=?').get(row.id);if(existing)return{migrated:true,id:existing.id,created:false}
   if(!['global','context','source'].includes(row.scope))fail('privacy_legacy_rule_scope_invalid',409)
   const value=(await cipher.decrypt(Buffer.from(row.value_cipher,'base64'),'privacy-rule:'+row.id)).toString('utf8'),payload=input.targetType==='regex'?{type:'regex',pattern:literalPattern(value),label:'已确认迁入的旧规则',track:input.track||'replace'}:{type:input.targetType,value,...(input.targetType==='whitelist'?{entityType:row.entity_type}:{})};validatePayload(payload)
   const id='rmig_'+row.id,now=Date.now(),encrypted=(await cipher.encrypt(Buffer.from(JSON.stringify(payload)),'privacy-rule:'+id)).toString('base64')
   if(row.scope==='global'){
    if(row.enabled!==1&&payload.type!=='regex'&&input.enable!==true)fail('privacy_legacy_disabled_rule_requires_explicit_enable',409)
    const current=await rules.list();if(input.expectedRevision!==current.revision)fail('rules_revision_conflict',409)
    const prior=payload.type==='regex'?current.rules.find(rule=>rule.id===id):null
    if(prior&&(prior.pattern!==payload.pattern||prior.track!==payload.track||prior.enabled!==(row.enabled===1)))fail('privacy_migration_target_conflict',409)
    const already=payload.type==='regex'?!!prior:current[payload.type].includes(value),change=payload.type==='regex'?{add:[{id,pattern:payload.pattern,label:payload.label,track:payload.track,enabled:row.enabled===1}]}:{[payload.type]:{add:[value]}}
    const applied=already?{revision:current.revision}:await rules.apply({revision:current.revision,...change})
    try{transact(()=>{db.prepare('INSERT INTO privacy_rule(id,scope,kind,entity_type,value_cipher,note,treatment,enabled,version,created_at,updated_at,migration_source_id)VALUES(?,?,?,?,?,?,?,0,1,?,?,?)').run(id,'global',migrationKind,'public-global-reference',encrypted,'explicit legacy migration reference',payload.track||'mask',now,now,row.id);audit('privacy.legacy.rule.migrate',row.id,{scope:'global',globalRevision:applied.revision})})}catch{fail('privacy_migration_record_pending',503)}
    return{migrated:true,created:true,id,scope:'global',globalRevision:applied.revision}
   }
   let group=bucket(row.scope==='source'?{scope:'source',sourceId:row.source_id}:{scope:'context',contextId:row.context_id});assertRevision(group,input)
   const effective=[];for(const item of rows(group))effective.push({...item,payload:await decode(item)});effective.push({id,enabled:row.enabled,payload});await validateCollection(effective)
   transact(()=>{group=bucket(row.scope==='source'?{scope:'source',sourceId:row.source_id}:{scope:'context',contextId:row.context_id});assertRevision(group,input);ensureBucket(group);db.prepare('INSERT INTO privacy_rule(id,context_id,source_id,scope,kind,entity_type,value_cipher,note,treatment,enabled,version,created_at,updated_at,migration_source_id)VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?)').run(id,group.contextId,group.sourceId,group.scope,modernKind,'public-'+payload.type,encrypted,'explicit legacy migration',payload.track||'mask',row.enabled,now,now,row.id);changeRevision(group);audit('privacy.legacy.rule.migrate',row.id,{scope:group.scope,contextId:group.scope==='context'?group.id:null,sourceId:group.sourceId})})
   return{migrated:true,created:true,id,scope:group.scope,revision:revision(bucket(group.scope==='source'?{scope:'source',sourceId:group.sourceId}:{scope:'context',contextId:group.id}))}
  }),
  async close(){closed=true;await tail},
 };return service
}
