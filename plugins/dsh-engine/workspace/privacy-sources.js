/** #175: source facts stay in the existing redaction DB; review/delivery stays with its public owner. */
import {DatabaseSync} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {mkdirSync,existsSync,writeFileSync,readFileSync,lstatSync,realpathSync,rmSync} from 'node:fs'
import {join,dirname,resolve,relative,isAbsolute,extname,basename,sep} from 'node:path'
import {PRIVACY_PREFIX,PRIVACY_TEXT_EXTENSIONS,PRIVACY_DOCUMENT_EXTENSIONS,privacyRequestOwner} from './privacy.js'

import {safeFileName} from './vendor/legaltech-cc/safe-filename.mjs'
import {pdfEncryptedState} from './extract.mjs'

const maxBytes=20*1024*1024,prefix='/v1/dsh/plugin-api/api/'
class SourceError extends Error{constructor(code,status=400){super(code);this.code=code;this.status=status}}
const error=(code,status)=>{throw new SourceError(code,status)}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const owned=(root,path)=>{const pathRelative=relative(root,path);if(pathRelative==='..'||pathRelative.startsWith('..'+sep)||isAbsolute(pathRelative))error('privacy_source_path_invalid',403);for(let current=path;current!==root;current=dirname(current)){if(lstatSync(current).isSymbolicLink())error('privacy_source_path_invalid',403)}if(resolve(realpathSync.native(path))!==resolve(path))error('privacy_source_path_invalid',403);return path}
const sourceDto=row=>({id:row.id,caseId:row.case_id,documentId:row.document_id,displayName:row.display_name,mime:row.mime,sizeBytes:row.size_bytes,sha256:row.source_sha256,createdAt:row.created_at,updatedAt:row.updated_at,legacySourceId:row.origin_source_id||null,ruleContextId:row.rule_context_id||null,...(row.source_lineage_json?{lineage:JSON.parse(row.source_lineage_json)}:{}),...(row.rules_revision_json?{ruleLineage:JSON.parse(row.rules_revision_json)}:{}),...(row.origin.startsWith('workspace-')?{legacy:false,reviewRef:row.latest_job_id,reviewKind:row.engine_ref_kind,deliveryAuthority:'independent-public-review'}:{legacy:true,historicalStatus:row.status,deliveryAvailable:false,requiresCurrentReview:true})})

export function createPrivacySourceService({dataDir,invokePrivacy,readOwner,getRuleSnapshot}) {
 if(!isAbsolute(dataDir||''))error('privacy_storage_unavailable',503)
 const dbPath=join(dataDir,'modules','juscite.redaction.anonymizer.db'),root=join(dataDir,'modules','juscite.redaction.anonymizer'),sourcesRoot=join(root,'sources')
 mkdirSync(dirname(dbPath),{recursive:true});mkdirSync(sourcesRoot,{recursive:true})
 const db=new DatabaseSync(dbPath);db.exec(`PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS redaction_source(id TEXT PRIMARY KEY,origin TEXT NOT NULL,case_id TEXT,document_id TEXT,display_name TEXT NOT NULL,mime TEXT NOT NULL,size_bytes INTEGER NOT NULL,source_sha256 TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'none',latest_job_id TEXT,latest_derivative_id TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS audit_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject TEXT,payload_json TEXT,created_at INTEGER NOT NULL)`)
 const columns=new Set(db.prepare('PRAGMA table_info(redaction_source)').all().map(row=>row.name));for(const[name,type]of[['engine_ref_kind','TEXT'],['snapshot_leaf','TEXT'],['rule_context_id','TEXT'],['rules_revision_json','TEXT'],['origin_source_id','TEXT'],['source_lineage_json','TEXT']])if(!columns.has(name))db.exec('ALTER TABLE redaction_source ADD COLUMN '+name+' '+type)
 const audit=(kind,id,payload={})=>db.prepare('INSERT INTO audit_events(id,kind,subject,payload_json,created_at)VALUES(?,?,?,?,?)').run(randomUUID(),kind,id,JSON.stringify(payload),Date.now())
 const get=(id,scope={})=>{const row=db.prepare('SELECT * FROM redaction_source WHERE id=?').get(String(id||''));if(!row)error('privacy_source_not_found',404);if(scope.caseId&&scope.caseId!==row.case_id||scope.documentId&&scope.documentId!==row.document_id)error('privacy_source_scope_mismatch',403);return row}
 const assertCase=async(caseId,request)=>{if(!caseId)return;const value=await readOwner(prefix+'juscite-cases/workbench/case?id='+encodeURIComponent(caseId),request);if(value.case?.id!==caseId)error('privacy_source_case_not_found',404)}
 const snapshot=row=>{
  const legacyLeaf=basename(row.display_name).replace(/[^\w.\-\u4e00-\u9fff]+/g,'_').replace(/^\.+/,'_').slice(0,120)||'source'
  const path=owned(sourcesRoot,join(sourcesRoot,row.id,row.snapshot_leaf||legacyLeaf)),bytes=readFileSync(path)
  if(bytes.length!==row.size_bytes||digest(bytes)!==row.source_sha256)error('privacy_source_changed',409)
  return bytes
 }
 const readDocument=async(id,request,originKind)=>{
  if(originKind==='docs-docx'){
   const opened=await readOwner(prefix+'juscite-docs/docx/open?documentId='+encodeURIComponent(id),request)
   if(opened.document?.id!==id||opened.document.revision!==opened.revision||
      !Number.isSafeInteger(opened.revision)||typeof opened.contentBase64!=='string')error('privacy_source_document_not_found',404)
   return {caseId:opened.document.case_id||null,fileName:opened.filename||'文书.docx',contentBase64:opened.contentBase64,
    lineage:{originKind,docRevision:opened.revision,parseVersion:null}}
  }
  const document=await readOwner(prefix+'juscite-docs/shelf/documents/get?id='+encodeURIComponent(id),request)
  if(document.id!==id||typeof document.content!=='string')error('privacy_source_document_not_found',404)
  return {caseId:document.caseId||null,fileName:(document.title||'已登记文书')+'.txt',contentBase64:Buffer.from(document.content).toString('base64'),
   lineage:{originKind:'parse',docRevision:document.revision??document.updatedAt??null,parseVersion:document.parseVersion??document.updatedAt??null}}
 }
 const isStale=async(row,request)=>{
  try{snapshot(row)}catch(failure){
   if(['privacy_source_changed','ENOENT'].includes(failure.code))return true
   throw failure
  }
  if(row.origin!=='workspace-document')return false
  if(!row.source_lineage_json)return true
  const expected=JSON.parse(row.source_lineage_json)
  try{
   const current=await readDocument(row.document_id,request,expected.originKind)
   return current.caseId!==row.case_id||current.lineage.originKind!==expected.originKind||
    current.lineage.docRevision!==expected.docRevision||current.lineage.parseVersion!==expected.parseVersion||
    digest(Buffer.from(current.contentBase64,'base64'))!==expected.docSha256
  }catch(failure){
   if([404,409].includes(failure.status))return true
   throw failure
  }
 }
 const store=async(input,request,origin='workspace-upload',sourceLineage)=>{
  if(typeof input.fileName!=='string'||!input.fileName.trim()||typeof input.contentBase64!=='string')error('privacy_source_input_invalid')
  const displayName=safeFileName(input.fileName),extension=extname(displayName).toLowerCase();if(![...PRIVACY_TEXT_EXTENSIONS,...PRIVACY_DOCUMENT_EXTENSIONS].includes(extension))error('privacy_file_format_unsupported',415)
  if(input.contentBase64.length>Math.ceil(maxBytes/3)*4)error('privacy_file_too_large',413)
  const bytes=Buffer.from(input.contentBase64,'base64');if(!bytes.length||bytes.length>maxBytes||bytes.toString('base64')!==input.contentBase64)error('privacy_file_base64_invalid')
  if(input.caseId!==undefined&&input.caseId!==null&&typeof input.caseId!=='string')error('privacy_source_input_invalid');await assertCase(input.caseId,request)
  if(extension==='.pdf'){const state=await pdfEncryptedState(bytes);if(state!=='ok')error('privacy_pdf_'+state)}
  const hash=digest(bytes),lineage=JSON.stringify({...(sourceLineage||{originKind:'upload',docRevision:null,parseVersion:null}),docSha256:hash})
  const prior=origin==='workspace-upload'?null:db.prepare("SELECT * FROM redaction_source WHERE origin=? AND COALESCE(case_id,'')=? AND COALESCE(document_id,'')=? AND COALESCE(origin_source_id,'')=? AND source_sha256=? AND (source_lineage_json=? OR (origin='workspace-legacy-reprocess' AND source_lineage_json IS NULL))").get(origin,input.caseId||'',input.documentId||'',input.originSourceId||'',hash,lineage)
  if(prior)return{source:sourceDto(prior),created:false}
  const id='src_'+randomUUID(),directory=join(sourcesRoot,id),leaf='input'+extension,now=Date.now();mkdirSync(directory)
  try{writeFileSync(join(directory,leaf),bytes,{flag:'wx',mode:0o600});db.exec('BEGIN IMMEDIATE');try{db.prepare('INSERT INTO redaction_source(id,origin,case_id,document_id,display_name,mime,size_bytes,source_sha256,status,latest_job_id,latest_derivative_id,created_at,updated_at,snapshot_leaf,origin_source_id,source_lineage_json)VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,origin,input.caseId||null,input.documentId||null,displayName,PRIVACY_TEXT_EXTENSIONS.includes(extension)?'text/plain':'application/octet-stream',bytes.length,hash,'registered',null,null,now,now,leaf,input.originSourceId||null,lineage);audit('privacy.source.register',id,{bytes:bytes.length,origin});db.exec('COMMIT')}catch(failure){db.exec('ROLLBACK');throw failure}}catch(failure){owned(sourcesRoot,directory);rmSync(directory,{recursive:true,force:true});throw failure}
  return{source:sourceDto(get(id)),created:true}
 }
 const importRecord = row => {
  const stored = db.prepare("SELECT payload_json FROM audit_events WHERE kind='privacy.source.batch-import' AND subject=? ORDER BY created_at DESC,rowid DESC LIMIT 1").get(row.id)
  return stored ? JSON.parse(stored.payload_json) : null
 }
 const pendingReviews=new Map()
 const service={
  db,
  register:(input,request)=>{if(input.documentId||input.originSourceId)error('privacy_source_document_requires_owner_read');return store(input,request)},
  async document(input,request){
   if(typeof input.documentId!=='string'||!input.documentId)error('privacy_source_document_required')
   if(input.originKind!==undefined&&!['parse','docs-docx'].includes(input.originKind))error('privacy_source_input_invalid')
   const source=await readDocument(input.documentId,request,input.originKind)
   if(input.expectedRevision!==undefined&&input.expectedRevision!==source.lineage.docRevision)error('source_revision_changed',409)
   if(input.caseId&&input.caseId!==source.caseId)error('privacy_source_scope_mismatch',403)
   return store({...source,documentId:input.documentId},request,'workspace-document',source.lineage)
  },
  list(options={}){const page=Math.max(1,Number(options.page)||1),pageSize=Math.min(500,Math.max(1,Number(options.pageSize)||50)),where=options.caseId?' WHERE case_id=?':'',args=options.caseId?[options.caseId]:[],total=Number(db.prepare('SELECT count(*) n FROM redaction_source'+where).get(...args).n);return{sources:db.prepare('SELECT * FROM redaction_source'+where+' ORDER BY updated_at DESC,id LIMIT ? OFFSET ?').all(...args,pageSize,(page-1)*pageSize).map(sourceDto),total,page,pageSize}},
  item:(id,scope)=>({source:sourceDto(get(id,scope))}),
  async review(input,request){
   if(pendingReviews.has(input.id)){const pending=pendingReviews.get(input.id);if(pending.contextId!==input.ruleContextId)error('privacy_review_scope_conflict',409);return pending.operation}
   const operation=this.startReview(input,request);pendingReviews.set(input.id,{operation,contextId:input.ruleContextId})
   try{return await operation}finally{pendingReviews.delete(input.id)}
  },
  async startReview(input,request){
   const row=get(input.id,input);await assertCase(row.case_id,request)
   if(!row.origin.startsWith('workspace-')){const bytes=snapshot(row),replacement=await store({fileName:row.display_name,contentBase64:bytes.toString('base64'),caseId:row.case_id,documentId:row.document_id,originSourceId:row.id},request,'workspace-legacy-reprocess');return{...await this.review({...input,id:replacement.source.id},request),legacySourceId:row.id}}
   if(await isStale(row,request))error('source_revision_changed',409)
   if(row.latest_job_id&&!input.restart){if(input.ruleContextId!==undefined&&input.ruleContextId!==row.rule_context_id)error('privacy_review_cancel_required',409);return this.status(input,request)}
   if(input.restart&&row.latest_job_id){const previous=await this.status(input,request);if(['preparing','review_required','reviewing'].includes(previous.review?.status))error('privacy_review_cancel_required',409)}
   const bytes=snapshot(row),extension=extname(row.display_name).toLowerCase(),action=PRIVACY_DOCUMENT_EXTENSIONS.includes(extension)?'document-submit':'review-submit'
   const rulesSnapshot=getRuleSnapshot?await getRuleSnapshot(sourceDto(row),input,request):undefined
   const result=await invokePrivacy(action,{fileName:row.display_name,contentBase64:bytes.toString('base64')},request,{rulesSnapshot}),reference=result.documentId
   if(typeof reference!=='string'||!reference)error('privacy_review_contract_invalid',503)
   db.exec('BEGIN IMMEDIATE');try{db.prepare('UPDATE redaction_source SET latest_job_id=?,engine_ref_kind=?,rule_context_id=?,rules_revision_json=?,updated_at=? WHERE id=?').run(reference,'document',rulesSnapshot?.lineage.contextId||null,rulesSnapshot?JSON.stringify(rulesSnapshot.lineage):null,Date.now(),row.id);audit('privacy.source.review',row.id,{kind:'document',reviewRef:reference,...(rulesSnapshot?{ruleLineage:rulesSnapshot.lineage}:{})});db.exec('COMMIT')}catch(failure){db.exec('ROLLBACK');throw failure}
   return{source:sourceDto(get(row.id)),review:result}
  },
  async status(input,request){
   const row=get(input.id,input)
   const imported=importRecord(row)
   if(!row.engine_ref_kind||!row.latest_job_id)return{source:sourceDto(row),review:null,...(imported?{importedCandidates:imported.candidates}:{})}
   let review
   try{review=await invokePrivacy(row.engine_ref_kind==='document'?'document-status':'collect',row.engine_ref_kind==='document'?{documentId:row.latest_job_id}:{jobId:row.latest_job_id},request)}
   catch(failure){
    if(row.engine_ref_kind==='document'&&failure.code==='privacy_document_not_found')return{source:sourceDto(row),review:{status:'interrupted',deliveryAvailable:false,restartReviewRequired:true}}
    throw failure
   }
   if(review.status==='done'&&review.deliveryAvailable===true&&await isStale(row,request))review={...review,deliveryAvailable:false,reason:'source_revision_changed'}
   return{source:sourceDto(row),review:imported?{...review,importedCandidates:imported.candidates}:review}
  },
  async importBatch(input, request) {
   if (input.schemaVersion !== 'batch-report/v1' || !Array.isArray(input.results) || input.results.length > 500) error('privacy_batch_invalid')
   const results = []
   for (const item of input.results) {
    const file = typeof item?.file === 'string' ? safeFileName(item.file) : ''
    let row
    try {
     if (!file || !['done','failed','skipped'].includes(item.status)) error('privacy_batch_item_invalid')
     if (item.status !== 'done') { results.push({file,status:item.status}); continue }
     const selection=item.selection, report=item.report
     if (selection?.schema!=='juscite-selection/v1' || selection.status!=='pending-human-review' || selection.source!==file ||
       !/^[0-9a-f]{64}$/.test(selection.sourceSha256) || report?.sha256!==selection.sourceSha256 ||
       typeof report.ref!=='string' || !report.ref.endsWith('.report.json') || report.ref.length>512 ||
       report.ref.split('/').length>2 || report.ref.split('/').some(part=>!part||part==='.'||part==='..'||/[\\:\u0000-\u001f]/.test(part)) ||
       !Array.isArray(selection.items) || selection.items.length>20000) error('privacy_batch_provenance_invalid')
     row=get(item.sourceId,item)
     if (row.source_sha256!==selection.sourceSha256 || !row.origin.startsWith('workspace-')) error('privacy_batch_source_mismatch',409)
     await assertCase(row.case_id,request)
     if (await isStale(row,request)) error('source_revision_changed',409)
     const candidates=selection.items.map(candidate=>{
      const [start,end]=Array.isArray(candidate?.offset)?candidate.offset:[]
      if (!/^[A-Z0-9_]{1,80}$/.test(candidate?.type)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start) error('privacy_batch_candidate_invalid')
      return {type:candidate.type,start,end,status:'pending-human-review'}
     })
     const prior=importRecord(row)
     const record={originSourceId:file,reportRef:report.ref,sourceSha256:row.source_sha256,candidates}
     if (JSON.stringify(prior)!==JSON.stringify(record)) audit('privacy.source.batch-import',row.id,record)
     results.push({file,status:'done',sourceId:row.id,reportRef:record.reportRef,pendingCandidates:candidates.length})
    } catch(failure) {
     if (!(failure instanceof SourceError)) throw failure
     results.push({file,status:'failed',reason:failure.code})
    }
   }
   return {results}
  },
  async collect(input,request){
   const row=get(input.id,input);await assertCase(row.case_id,request)
   const stale=await isStale(row,request)
   if(!row.origin.startsWith('workspace-')||!row.engine_ref_kind||!row.latest_job_id)error(stale?'source_revision_changed':'privacy_review_required',409)
   const result=await invokePrivacy(row.engine_ref_kind==='document'?'document-collect':'collect',row.engine_ref_kind==='document'?{documentId:row.latest_job_id}:{jobId:row.latest_job_id},request)
   audit('privacy.source.collect',row.id,{reviewRef:row.latest_job_id,status:result.status})
   return{source:sourceDto(row),...(result.redactedHint?{hint:result.redactedHint}:{}),delivery:stale||await isStale(row,request)?{...result,deliveryAvailable:false,reason:'source_revision_changed'}:result}
  },
  async cancel(input,request){const row=get(input.id,input);if(!row.latest_job_id||!row.engine_ref_kind)error('privacy_review_required',409);if(row.engine_ref_kind==='text')error('privacy_text_cancel_owner_unavailable',409);const result=await invokePrivacy('document-cancel',{documentId:row.latest_job_id},request);audit('privacy.source.cancel',row.id,{reviewRef:row.latest_job_id});return{source:sourceDto(row),review:result}},
  history({kind='jobs',id}={}){
   const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name)),table=kind==='jobs'?'redaction_job':kind==='derivatives'?'redaction_derivative':null
   if(!table)error('privacy_history_kind_invalid');if(!tables.has(table))return{items:[],count:0}
   const rows=id?db.prepare('SELECT * FROM '+table+' WHERE id=?').all(id):db.prepare('SELECT * FROM '+table+' ORDER BY created_at DESC LIMIT 500').all()
   return{items:rows.map(row=>({id:row.id,sourceId:row.source_id||null,jobId:row.job_id||null,historicalStatus:row.status,createdAt:row.created_at,updatedAt:row.updated_at||null,legacy:true,deliveryAvailable:false,requiresCurrentReview:true})),count:rows.length}
  },
  drain:()=>Promise.allSettled([...pendingReviews.values()].map(item=>item.operation)),
  async close(){await this.drain();db.close()},
 };return service
}

export function mountPrivacySourceRoutes(ctx,{dataDir=process.env.JUSCITE_DATA_DIR,privacyService,getRuleSnapshot}={}) {
 const readOwner=(path,request)=>privacyRequestOwner(request,[path])(path)
 const invokePrivacy=async(action,input,request,options)=>{if(!privacyService)error('privacy_engine_unavailable',503);if(options?.rulesSnapshot)return privacyService.submitReview(input,request,{textReview:action==='review-submit',rulesSnapshot:options.rulesSnapshot});const response=await privacyService.handle(new Request(new URL(PRIVACY_PREFIX+action,request.url),{method:'POST',headers:request.headers,body:JSON.stringify(input)})),value=await response.json();if(!response.ok||value.ok===false)error(value.error||'privacy_operation_failed',response.status);return value}
 const service=createPrivacySourceService({dataDir,readOwner,invokePrivacy,getRuleSnapshot})
 for(const[action,methods,handler]of[
  ['sources',['GET','HEAD'],request=>service.list(Object.fromEntries(new URL(request.url).searchParams))],['source',['GET','HEAD'],request=>service.item(new URL(request.url).searchParams.get('id'),Object.fromEntries(new URL(request.url).searchParams))],
  ['source-register',['POST'],async request=>service.register(await request.json(),request)],['source-document',['POST'],async request=>service.document(await request.json(),request)],['source-review',['POST'],async request=>service.review(await request.json(),request)],['job-review',['POST'],async request=>service.status(await request.json(),request)],['job-collect',['POST'],async request=>service.collect(await request.json(),request)],['job-cancel',['POST'],async request=>service.cancel(await request.json(),request)],
  ['batch-import',['POST'],async request=>service.importBatch(await request.json(),request)],
  ['history',['GET','HEAD'],request=>service.history(Object.fromEntries(new URL(request.url).searchParams))],['history-item',['GET','HEAD'],request=>service.history(Object.fromEntries(new URL(request.url).searchParams))],
 ])ctx.effect(()=>ctx.connection.fetch.register({
  path:PRIVACY_PREFIX+action,methods,requestBody:'buffered',
  fetch:async request=>{
   try{if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)error('privacy_origin_rejected',403);return Response.json({ok:true,...await handler(request)},{headers:{'cache-control':'no-store'}})}
   catch(failure){return Response.json({ok:false,error:failure.code||'privacy_source_operation_failed'},{status:failure.status||400})}
  },
 }))
 ctx.effect(()=>()=>service.close());return service
}
