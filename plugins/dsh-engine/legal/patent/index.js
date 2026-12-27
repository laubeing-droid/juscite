/** #131 clean-room patent capability hosted under legal. All persistent rows are drafts or user-imported bibliography. */
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {API_PREFIX,WAL_PRAGMAS,codedError as fail,dshHome,jsonResponse as json} from '../lib/shared.js'
import {KINDS,TYPES,FIELDS,invalid,object,text,date,normalizeDraft,auditClaims,renderDraft} from './drafts.js'
import {calculatePatent,calculationCatalog,FEE_SOURCE,VERIFIED_ON} from './calculations.js'

const pageValue=(raw,fallback,max)=>{if(raw===null)return fallback;const n=Number(raw);if(!Number.isSafeInteger(n)||n<1||n>max)throw invalid('分页参数无效');return n}
const SCHEMA=`${WAL_PRAGMAS}
  CREATE TABLE IF NOT EXISTS patent_documents(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL,patent_type TEXT NOT NULL,title TEXT NOT NULL,input_json TEXT NOT NULL,body TEXT NOT NULL,report_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'draft',revision INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS patent_versions(document_id TEXT NOT NULL,revision INTEGER NOT NULL,snapshot_json TEXT NOT NULL,reason TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(document_id,revision));
  CREATE TABLE IF NOT EXISTS patent_imports(id TEXT PRIMARY KEY,title TEXT NOT NULL,url TEXT NOT NULL,coverage TEXT NOT NULL,source_total INTEGER,pages_read INTEGER,total_pages INTEGER,record_count INTEGER NOT NULL,created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS patent_bibliography(id TEXT PRIMARY KEY,publication_no TEXT NOT NULL UNIQUE,title TEXT NOT NULL,applicants TEXT NOT NULL,inventors TEXT NOT NULL,ipc TEXT NOT NULL,application_date TEXT NOT NULL,publication_date TEXT NOT NULL,abstract TEXT NOT NULL,source_url TEXT NOT NULL,import_id TEXT NOT NULL REFERENCES patent_imports(id));`

async function verifyCaseReference(id,headers,signal){
  if(!id)return
  if(!process.env.JUSCITE_RUNTIME_URL)throw fail('案件来源未装配，未保存不明关联','case_source_unavailable',503)
  const url=new URL(`${API_PREFIX.pluginApi}/api/juscite-data-provider/cases?id=${encodeURIComponent(id)}`,process.env.JUSCITE_RUNTIME_URL)
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')throw fail('案件来源仅限本机既有数据面','case_source_unavailable',503)
  const cookie=new Headers(headers).get('cookie'),result=await fetch(url,{headers:{accept:'application/json',...(cookie?{cookie}:{}),...(process.env.JUSCITE_RUNTIME_TOKEN?{authorization:'Bearer '+process.env.JUSCITE_RUNTIME_TOKEN}:{})},redirect:'error',signal}),value=await result.json()
  if(!result.ok||value.case?.id!==id)throw fail('案件来源无法确认：'+(value.message||result.status),'case_source_unavailable',result.status===404?404:503)
}

function createPatentStore(db){
  const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value}catch(error){db.exec('ROLLBACK');throw error}}
  const document=id=>{const row=db.prepare('SELECT * FROM patent_documents WHERE id=?').get(String(id??''));if(!row)throw fail('专利草稿不存在','not_found',404);return row}
  const dto=row=>{const{input_json,report_json,...rest}=row;return{...rest,input:JSON.parse(input_json),report:JSON.parse(report_json)}}
  const detail=id=>({document:dto(document(id)),versions:db.prepare('SELECT revision,reason,created_at FROM patent_versions WHERE document_id=? ORDER BY revision DESC').all(id)})
  const revision=(row,value)=>{if(!Number.isSafeInteger(value)||value<1)throw invalid('修改须携带expectedRevision');if(row.revision!==value)throw fail('资料已被另一窗口修改，请刷新核对','revision_conflict',409)}
  const snapshot=(row,reason)=>db.prepare('INSERT INTO patent_versions(document_id,revision,snapshot_json,reason,created_at) VALUES(?,?,?,?,?)').run(row.id,row.revision,JSON.stringify(dto(row)),reason,Date.now())
  const search=params=>{
    const field=params.get('field')||'all',q=(params.get('q')||'').trim(),page=pageValue(params.get('page'),1,1000000),pageSize=pageValue(params.get('pageSize'),30,100),columns={publication_no:['publication_no'],title:['title'],applicant:['applicants'],inventor:['inventors'],ipc:['ipc'],abstract:['abstract'],all:['publication_no','title','applicants','inventors','ipc','abstract']}[field]
    if(!columns)throw invalid('检索字段无效')
    const clauses=columns.map(col=>`instr(lower(${col}),lower(?))>0`).join(' OR '),bindings=columns.map(()=>q),where=q?' WHERE ('+clauses+')':'',total=Number(db.prepare('SELECT COUNT(*) n FROM patent_bibliography'+where).get(...(q?bindings:[])).n),rows=db.prepare('SELECT * FROM patent_bibliography'+where+' ORDER BY publication_no LIMIT ? OFFSET ?').all(...(q?bindings:[]),pageSize,(page-1)*pageSize),imports=db.prepare('SELECT * FROM patent_imports ORDER BY created_at DESC,id').all()
    return{ok:true,records:rows,total,page,pageSize,q,field,scope:'user-imported-local-bibliography',complete:page*pageSize>=total,coverage:{localRecords:Number(db.prepare('SELECT COUNT(*) n FROM patent_bibliography').get().n),batches:imports,officialDatabaseComplete:false},legalIdentity:'UNVERIFIED'}
  }
  return{transaction,document,dto,detail,revision,snapshot,search}
}

function importCatalog(db,transaction,rawInput){
  const input=object(rawInput),source=object(input.source);if(input.version!==1||!Array.isArray(input.records)||!input.records.length)throw invalid('需版本1著录记录与具名来源')
  const coverage=text(source.coverage,'导入覆盖'),sourceTitle=text(source.title,'来源名称',true),sourceUrl=text(source.url,'来源链接');if(!['partial','complete'].includes(coverage))throw invalid('来源覆盖只能partial或complete')
  const numeric=(value,label)=>{if(value===undefined)return null;if(!Number.isSafeInteger(value)||value<0)throw invalid(label+'须为非负整数');return value},total=numeric(source.total,'来源声明总数'),pages=numeric(source.pagesRead,'已读页数'),totalPages=numeric(source.totalPages,'来源总页数')
  if(coverage==='complete'&&(total!==input.records.length||pages===null||totalPages===null||pages!==totalPages))throw invalid('声明完整须有总数/总页数且与本次导入分母一致；未读完保持partial')
  const seen=new Set(),records=input.records.map(raw=>{const row=object(raw),publication_no=text(row.publication_no,'公布/公告号',true).normalize('NFKC').replace(/\s/g,'').toUpperCase();if(seen.has(publication_no))throw invalid('导入包公布号重复');seen.add(publication_no);const result={publication_no,title:text(row.title,'专利名称',true)};for(const key of ['applicants','inventors','ipc','abstract','source_url'])result[key]=text(row[key],key);for(const key of ['application_date','publication_date'])result[key]=date(row[key],key);return result})
  return transaction(()=>{const existing=records.filter(row=>db.prepare('SELECT id FROM patent_bibliography WHERE publication_no=?').get(row.publication_no));if(existing.length)throw fail('已有公布号，未覆盖既有来源：'+existing[0].publication_no,'duplicate_publication',409);const id='patent-import_'+randomUUID();db.prepare('INSERT INTO patent_imports VALUES(?,?,?,?,?,?,?,?,?)').run(id,sourceTitle,sourceUrl,coverage,total,pages,totalPages,records.length,Date.now());for(const row of records)db.prepare('INSERT INTO patent_bibliography VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('patent-record_'+randomUUID(),row.publication_no,row.title,row.applicants,row.inventors,row.ipc,row.application_date,row.publication_date,row.abstract,row.source_url,id);return{importId:id,count:records.length,coverage:'caller_declared_'+coverage,legalIdentity:'UNVERIFIED'}})
}

function registerPatentTools(ctx,search){
  const tool=(name,description,parameters,execute)=>ctx.tools.register(defineTool({name,description,parameters,policy:'auto',execute:args=>Promise.resolve(execute(args)),presentCall:()=>({card:'generic',title:description.split('。')[0],kind:'read'})}))
  for(const [kind,toolName]of Object.entries({disclosure:'patent_disclosure',application:'patent_application',response:'patent_response'}))tool(toolName,KINDS[kind]+'草稿。仅编排明确登记技术材料与逐字来源，返回缺口及结构回验；无自动提交、联网或入库，不认证可专利性或法律正确性。',{title:{type:'string',required:true},patentType:{type:'string',required:true,enum:Object.keys(TYPES)},input:{type:'object',additionalProperties:true,required:true,description:'技术字段technicalField/background/problem/solution/effects/embodiments/drawings/applicant/inventors/abstract/notice；sources:[{id,title,text,url?}]；claims:[{number,text,refs:[],support:[{sourceId,quote}]}]；responses:[{id,objection,position,support}]'}},args=>renderDraft({...args,kind}))
  tool('patent_claim_audit','权利要求结构与逐字来源回验。仅序号/在前引用/多项引用和字面引文，不将机械通过当说明书支持、可专利性或侵权结论。',{input:{type:'object',additionalProperties:true,required:true,description:'同patent_application.input'}},args=>auditClaims(normalizeDraft(args.input)))
  tool('patent_search','检索用户导入的本地著录记录。按名称/公布号/申请人/发明人/IPC/摘要字段分页，显式返回覆盖；不调用远端官方或商业通道，不称全库。',{q:{type:'string'},field:{type:'string'},page:{type:'integer'},pageSize:{type:'integer'}},args=>search(new URLSearchParams(Object.entries(args||{}).filter(([,v])=>v!==undefined).map(([k,v])=>[k,String(v)]))))
  tool('patent_calculate','专利费/人工估值/文字映射试算。整数分，官费限已核时间范围且需人工确认资格；五维/Jaccard为启发式，不是法定标准。',{input:{type:'object',additionalProperties:true,required:true,description:'method fees|valuation|mapping；具体字段见/api/juscite-patent/state与README，不自动推定期限或费减。'}},args=>calculatePatent(args.input))
}

export function mountPatent(ctx,config={}){
  const dbPath=(config||{}).dbPath||process.env.JUSCITE_PATENT_DB||join(dshHome(),'data/juscite-patent/patent.db')
  mkdirSync(dirname(dbPath),{recursive:true});const db=new DatabaseSync(dbPath);db.exec(SCHEMA)
  const {transaction,document,dto,detail,revision,snapshot,search}=createPatentStore(db)
  let closing=false;const active=new Set(),controllers=new Set()
  const route=(path,methods,fn)=>ctx.effect(()=>ctx.connection.fetch.register({path:API_PREFIX.patent+path,methods,requestBody:'buffered',fetch(request){
    const headers={...ctx.connection.requestHeaders?.()??{}},controller=new AbortController();controllers.add(controller)
    const result=(async()=>{try{if(closing)throw fail('专利工作台正在退出','service_closing',503);if(request.signal.aborted)throw invalid('操作已取消');const value=await fn(request,headers,AbortSignal.any([controller.signal,request.signal]));return value instanceof Response?value:json({ok:true,...value})}catch(error){return json({ok:false,code:error.code||'internal_error',message:error.message},error instanceof SyntaxError?400:error.status||500)}})()
    active.add(result);result.finally(()=>{active.delete(result);controllers.delete(controller)});return result
  }}))
  route('/state',['GET','HEAD'],()=>({kinds:KINDS,patentTypes:TYPES,fields:FIELDS,calculations:calculationCatalog,feeSource:FEE_SOURCE,feeVerifiedOn:VERIFIED_ON,storage:{owner:'patent-db'},externalSearch:{available:false,reason:'未装配获准的远端专利检索源；本地检索仅覆盖明确导入记录'},counts:{documents:Number(db.prepare('SELECT COUNT(*) n FROM patent_documents').get().n),bibliography:Number(db.prepare('SELECT COUNT(*) n FROM patent_bibliography').get().n)}}))
  route('/documents',['GET','HEAD'],request=>{const p=new URL(request.url).searchParams,q=(p.get('q')||'').trim(),caseId=p.get('caseId')||'',status=p.get('status')||'active';if(!['active','archived','all'].includes(status))throw invalid('草稿状态筛选无效');const rows=db.prepare('SELECT * FROM patent_documents ORDER BY updated_at DESC,id').all().filter(row=>(!caseId||row.case_id===caseId)&&(!q||[row.title,row.body].some(v=>v.toLocaleLowerCase().includes(q.toLocaleLowerCase())))&&(status==='all'||(status==='archived'?row.status==='archived':row.status!=='archived')));return{documents:rows.map(dto),total:rows.length}})
  route('/document',['GET','HEAD'],request=>detail(new URL(request.url).searchParams.get('id')))
  route('/documents/save',['POST'],async(request,headers,signal)=>{
    const input=object(await request.json()),caseId=text(input.case_id,'案件ID'),rendered=renderDraft({kind:input.kind,patentType:input.patent_type,title:input.title,input:input.input}),body=input.body===undefined?rendered.body:text(input.body,'草稿正文',true)
    await verifyCaseReference(caseId,headers,signal);if(signal.aborted)throw invalid('保存已取消')
    return transaction(()=>{
      const now=Date.now();let id=input.id
      if(id){const before=document(id);revision(before,input.expectedRevision);if(before.status==='archived')throw invalid('请先恢复归档草稿再编辑');snapshot(before,'edit');db.prepare('UPDATE patent_documents SET case_id=?,kind=?,patent_type=?,title=?,input_json=?,body=?,report_json=?,status=\'draft\',revision=revision+1,updated_at=? WHERE id=?').run(caseId,input.kind,input.patent_type,rendered.title,JSON.stringify(rendered.input),body,JSON.stringify({...rendered.report,bodyEdited:body!==rendered.body}),now,id)}
      else{id='patent_'+randomUUID();db.prepare('INSERT INTO patent_documents(id,case_id,kind,patent_type,title,input_json,body,report_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,caseId,input.kind,input.patent_type,rendered.title,JSON.stringify(rendered.input),body,JSON.stringify({...rendered.report,bodyEdited:body!==rendered.body}),now,now)}
      return detail(id)
    })
  })
  route('/documents/state',['POST'],async request=>{const input=object(await request.json());if(!['draft','reviewed','archived'].includes(input.status))throw invalid('草稿状态无效');if(input.status==='reviewed'&&input.confirm_review!==true)throw invalid('人工复核状态须明确确认；不等同官方审定');return transaction(()=>{const row=document(input.id);revision(row,input.expectedRevision);if(row.status!==input.status){snapshot(row,'state:'+input.status);db.prepare('UPDATE patent_documents SET status=?,revision=revision+1,updated_at=? WHERE id=?').run(input.status,Date.now(),row.id)}return detail(row.id)})})
  route('/documents/restore',['POST'],async(request,headers,signal)=>{const input=object(await request.json()),before=document(input.id);revision(before,input.expectedRevision);const version=db.prepare('SELECT snapshot_json FROM patent_versions WHERE document_id=? AND revision=?').get(before.id,input.version);if(!version)throw fail('历史版本不存在','not_found',404);const old=JSON.parse(version.snapshot_json);await verifyCaseReference(old.case_id,headers,signal);if(signal.aborted)throw invalid('恢复已取消');return transaction(()=>{const row=document(input.id);revision(row,input.expectedRevision);snapshot(row,'restore:'+input.version);db.prepare('UPDATE patent_documents SET case_id=?,kind=?,patent_type=?,title=?,input_json=?,body=?,report_json=?,status=\'draft\',revision=revision+1,updated_at=? WHERE id=?').run(old.case_id,old.kind,old.patent_type,old.title,JSON.stringify(old.input),old.body,JSON.stringify(old.report),Date.now(),row.id);return detail(row.id)})})
  route('/documents/export',['GET','HEAD'],request=>{const p=new URL(request.url).searchParams,row=dto(document(p.get('id'))),format=p.get('format')||'md';if(!['md','json'].includes(format))throw invalid('导出格式无效');return new Response(format==='md'?row.body:JSON.stringify({format:'juscite-patent-document',version:1,document:row,history:db.prepare('SELECT * FROM patent_versions WHERE document_id=? ORDER BY revision').all(row.id)},null,2),{headers:{'content-type':format==='md'?'text/markdown; charset=utf-8':'application/json; charset=utf-8','content-disposition':'attachment; filename="'+row.id+'.'+format+'"','cache-control':'no-store'}})})
  route('/catalog/import',['POST'],async request=>importCatalog(db,transaction,await request.json()))
  route('/search',['GET','HEAD'],request=>search(new URL(request.url).searchParams))
  route('/catalog/item',['GET','HEAD'],request=>{const row=db.prepare('SELECT * FROM patent_bibliography WHERE id=?').get(new URL(request.url).searchParams.get('id'));if(!row)throw fail('著录来源不存在','not_found',404);return{record:row,source:db.prepare('SELECT * FROM patent_imports WHERE id=?').get(row.import_id),legalIdentity:'UNVERIFIED'}})
  route('/calculate',['POST'],async request=>({result:calculatePatent(await request.json())}))
  route('/audit',['POST'],async request=>({report:auditClaims(normalizeDraft(await request.json()))}))
  registerPatentTools(ctx,search)
  ctx.effect(()=>async()=>{closing=true;for(const controller of controllers)controller.abort();await Promise.allSettled([...active]);db.close()})
}
