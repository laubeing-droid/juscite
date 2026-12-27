// Protocols adapted from docassemble 1.10.18 docassemble_base/docassemble/base/pandoc.py
// (MIT). Use the host keychain and outbound gate. No provider body, secret or URL is logged.
import {randomUUID,createHash} from 'node:crypto'
import {existsSync,lstatSync,realpathSync} from 'node:fs'
import {readFile,writeFile,mkdtemp,rm,stat} from 'node:fs/promises'
import {dirname,basename,join,resolve,extname} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {convertDocxToPdf} from './docx-pdf.js'
async function engine(){
  const executable=dirname(process.execPath)
  const shipped=basename(executable)==='node-runtime'?dirname(executable):join(executable,'resources')
  const roots=[shipped]
  if(basename(executable)!=='node-runtime'&&!existsSync(join(shipped,'app.asar'))&&process.env.JUSCITE_OFFICE_PYTHON)
    roots.push(resolve(process.env.JUSCITE_OFFICE_PYTHON,'../../..'))
  for(const root of roots){
    const file=join(root,'skills/legal_document_formatting/scripts/convert-bridge.mjs')
    if(existsSync(file)&&realpathSync(file)===file&&lstatSync(file).isFile())return (await import(pathToFileURL(file).href)).runConversion
  }
  throw Object.assign(Error('unsupported'),{code:'unsupported'})
}

const providers=['gotenberg','cloudconvert','convertapi']
const hash=buf=>createHash('sha256').update(buf).digest('hex')
const error=(code,status=400)=>{throw Object.assign(Error(code),{code,docsStatus:status})}
export const classifyConversionError=(status,code)=>
  code==='timeout'||code==='network'||[408,429].includes(status)||status>=500&&status<600?'transient':'final'
const asFile=({bytes,kind},field,parameters={})=>{
  const form=new FormData()
  for(const [k,v] of Object.entries(parameters))form.append(k,String(v))
  form.append(field,new Blob([bytes]),'source.'+kind)
  return form
}
export function gotenbergToPdf(src,send,key,url){
  if(!key.includes(':'))error('invalid_credentials')
  return send(url+'/forms/libreoffice/convert',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(key).toString('base64')},body:asFile(src,'files')})
}
export async function cloudconvertToPdf(src,send,key){
  const headers={Authorization:'Bearer '+key}
  const created=await send('https://api.cloudconvert.com/v2/jobs',{method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({tasks:{
      'import-1':{operation:'import/upload'},
      'task-1':{operation:'convert',input_format:src.kind,output_format:'pdf',engine:'office',input:['import-1'],optimize_print:true,pdf_a:false,filename:'output.pdf'},
      'export-1':{operation:'export/url',input:['task-1'],inline:false,archive_multiple_files:false}
    }})},'json')
  const job=created.data
  const form=job.tasks.find(t=>t.name==='import-1')?.result?.form
  if(!form||!/^[-\w]{1,128}$/.test(job.id))error('invalid_response')
  await send(form.url,{method:'POST',body:asFile(src,'file',form.parameters)},'upload')
  const result=await send('https://sync.api.cloudconvert.com/v2/jobs/'+job.id,{headers},'json')
  return send(result.data.tasks.find(t=>t.operation==='export/url').result.files[0].url,{})
}
export async function convertapiToPdf(src,send,key){
  const result=await send('https://v2.convertapi.com/convert/'+src.kind+'/to/pdf',
    {method:'POST',headers:{Authorization:'Bearer '+key},body:asFile(src,'File')},'inline')
  if(typeof result.Files?.[0]?.FileData!=='string')error('invalid_response')
  return Buffer.from(result.Files[0].FileData,'base64')
}
async function limited(response,kind){
  const max=kind==='json'||kind==='upload'?1048576:kind==='inline'?140000000:104857600
  const chunks=[]
  let length=0
  for await(const bytes of response.body||[]){
    length+=bytes.length
    if(length>max)error('output_limit')
    chunks.push(bytes)
  }
  const buf=Buffer.concat(chunks)
  return kind==='json'||kind==='inline'?JSON.parse(buf.toString('utf8')):buf
}
const operations={gotenberg:gotenbergToPdf,cloudconvert:cloudconvertToPdf,convertapi:convertapiToPdf}
async function attempt(backend,src,settings,signal,check,ctx,validate){
  let status=0
  const combined=AbortSignal.any([signal,AbortSignal.timeout(60000)])
  try{
    const key=await ctx.keychain.get('convert.'+backend)
    if(!key)error('not_configured')
    const send=async(url,options,kind)=>{
      const target=new URL(url)
      if(target.protocol!=='https:'||target.username||target.password||target.port||
        (backend==='cloudconvert'&&!target.hostname.endsWith('.cloudconvert.com')))error('endpoint_denied')
      await check()
      try{
        if(await ctx.keychain.get('convert.'+backend)!==key)error('credentials_changed')
        await ctx.connection.assertOutbound(target.hostname)
      }catch{error('outbound_denied')}
      combined.throwIfAborted()
      let res
      try{res=await fetch(target,{...options,signal:combined,redirect:'manual'})}
      catch(e){combined.throwIfAborted();error(e.cause?.code==='ETIMEDOUT'?'timeout':'network')}
      status=res.status
      if(!res.ok){
        await res.body?.cancel()
        error(status===401||status===403?'authentication_failed':'provider_error')
      }
      return limited(res,kind)
    }
    const bytes=await operations[backend](src,send,key,settings.gotenberg)
    if(!bytes.length||bytes.length>104857600||bytes.subarray(0,5).toString()!=='%PDF-')error('invalid_pdf')
    await validate(bytes)
    return {record:{backend,status,ok:true},bytes}
  }catch(e){
    const code=signal.aborted?'cancelled':combined.aborted?'timeout':e.docsStatus?e.code:'invalid_response'
    return {record:{backend,status,error:code,classification:classifyConversionError(status,code)}}
  }
}
async function listAvailableBackends(ctx,settings){
  const configured=[]
  for(const backend of providers){
    if(backend==='gotenberg'&&!/^https:\/\/[a-z0-9.-]+$/i.test(settings.gotenberg||''))continue
    try{if(await ctx.keychain.has('convert.'+backend))configured.push(backend)}catch{return []}
  }
  return configured
}

async function readConversionSource({q,ingest,signal,docs,docxService,governance,local,permission,state},recheck=false){
  signal.throwIfAborted()
  if(q.documentId){
    const a=await governance.authorize(q.documentId,'export',signal,{exporting:true})
    const key=JSON.stringify([a.id,a.org])
    if(state.actor&&key!==state.actor)error('access_revoked',403)
    state.actor=key
    const doc=docs.getDocument(q.documentId)
    if(doc.revision!==q.revision||doc.case_id!==q.caseId)error('source_changed',409)
    if(doc.case_id)await permission(doc.case_id)
    const bytes=Buffer.from(docxService.open({documentId:q.documentId,revision:q.revision}).contentBase64,'base64')
    if(!bytes.length||bytes.length>52428800)error('input_limit')
    if(recheck&&hash(bytes)!==state.src.sha)error('source_changed',409)
    return {kind:'docx',bytes,revision:q.revision,sha:hash(bytes)}
  }
  await permission(q.caseId)
  const input={batchId:q.batchId,itemId:q.materialId}
  const list=await local('workspace/materials/jobs/list',input)
  const item=list.items?.find(i=>i.itemId===q.materialId)
  if(!item||list.target!=='registry:'+q.caseId||!item.originalSaved||item.version!==q.revision)error('source_changed',409)
  const kind=extname(item.fileName).slice(1).toLowerCase()
  if(!['doc','odt','docx'].includes(kind)&&!(ingest&&['pdf','txt','md'].includes(kind)))error('unsupported',415)
  if(item.size>52428800)error('input_limit')
  if(recheck&&item.version!==state.src.sha)error('source_changed',409)
  const parts=[];let offset=0
  while(offset!==null){
    const part=await local('workspace/materials/jobs/original',{...input,offset})
    const bytes=Buffer.from(part.dataBase64,'base64')
    if(!bytes.length||offset+bytes.length>item.size||part.nextOffset!==null&&part.nextOffset!==offset+bytes.length)error('source_changed',409)
    parts.push(bytes);offset=part.nextOffset
  }
  const bytes=Buffer.concat(parts)
  if(hash(bytes)!==item.version)error('source_changed',409)
  return {kind,bytes,revision:item.version,sha:item.version}
}

async function runCloudFlow({q,src,frozen,tickets,availableBackends,attempts,permission,check,validate,settings,signal,ctx,json}){
  const selected=q.cloud,ticket=tickets.get(q.ticket)
  tickets.delete(q.ticket)
  if(!ticket||ticket.frozen!==frozen||q.action==='review'&&ticket.order||ticket.expires<Date.now()||!Array.isArray(selected)||!selected.length||
    new Set(selected).size!==selected.length||selected.some(v=>!availableBackends.includes(v)))error('review_required',409)
  attempts.push(ticket.attempt)
  if(q.action==='review'){
    await permission(q.caseId);await check()
    const token=randomUUID()
    tickets.set(token,{...ticket,order:JSON.stringify(selected)})
    return json({ok:true,status:'review',ticket:token,attempts,cloud:selected,sourceRevision:src.revision,sha:src.sha,
      original:src.bytes.toString('base64'),filename:'待核原件.'+src.kind,review:'unreviewed',automaticCloudSend:false})
  }
  if(q.confirmed!==true||ticket.order!==JSON.stringify(selected))error('review_required',409)
  for(const backend of selected){
    signal.throwIfAborted()
    const {record,bytes}=await attempt(backend,src,settings,signal,check,ctx,validate)
    attempts.push(record)
    if(bytes){await check();return json({ok:true,status:'completed',attempts,sourceRevision:src.revision,sha:src.sha,base64:bytes.toString('base64')})}
    if(record.classification!=='transient')break
  }
  return json({ok:true,status:signal.aborted?'cancelled':'failed',attempts,sourceRevision:src.revision})
}

async function runLocalFlow({q,src,folder,input,output,worker,frozen,tickets,availableBackends,attempts,validate,check,signal,json}){
  const record={backend:src.kind==='docx'?'native-lo':'libreoffice',ok:false}
  attempts.push(record)
  try{
    await worker({action:'check',source:input},signal)
    if(src.kind==='docx'){
      const result=await convertDocxToPdf({input,output,signal,isolated:true,timeoutMs:60000})
      if(result.status!=='ok')error(result.detail?.converter_found?'conversion_failed':'unsupported')
    }else{
      const [state]=await worker({action:'office',target:'pdf',work:folder,items:[{source:input,id:'local',output}]},signal)
      if(state.status!=='completed')error(state.error)
    }
    if((await stat(output)).size>104857600)error('output_limit')
    const bytes=await readFile(output,{signal})
    await validate(bytes);await check();record.ok=true
    return json({ok:true,status:'completed',attempts,sourceRevision:src.revision,sha:src.sha,base64:bytes.toString('base64')})
  }catch(e){
    signal.throwIfAborted()
    record.error=e.code==='PDF_TIMEOUT'?'conversion_timeout':e.docsStatus||['invalid_office','conversion_timeout','unsupported'].includes(e.code)?e.code:'conversion_failed'
    await check()
    const result={ok:true,status:'failed',attempts,sourceRevision:src.revision,sha:src.sha}
    if(q.caseId&&availableBackends.length&&['conversion_failed','conversion_timeout','unsupported'].includes(record.error)){
      for(const [id,t] of tickets)if(t.expires<Date.now()||t.frozen===frozen)tickets.delete(id)
      if(tickets.size>=100)tickets.delete(tickets.keys().next().value)
      const ticket=randomUUID()
      tickets.set(ticket,{frozen,attempt:record,expires:Date.now()+300000})
      Object.assign(result,{ticket,available:availableBackends})
    }
    return json(result)
  }
}

async function executeConversionJob({ctx,deps,q,headers,scope,tag,ingest,tickets,active,request}){
  const {json,docs,docxService,governance,businessRequest,settings={}}=deps
  const control=new AbortController()
  active.set(tag,control)
  const signal=AbortSignal.any([request.signal,control.signal])
  const local=(path,body)=>businessRequest('/v1/dsh/plugin-api/api/juscite-'+path,body,headers,signal)
  const permission=async caseId=>{
    if(!caseId)error('case_required',403)
    const r=await local('cases/access/check',{resourceType:'case',resourceId:caseId,caseId,action:'export'})
    if(r?.allowed!==true||r.caseId!==caseId)error('export_denied',403)
  }
  const localOwner=async sig=>{
    const user=await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/status',undefined,headers,sig)
    if(!user?.ok||process.env.JUSCITE_TEAM_MODE==='1'||
      !(user.enabled===false&&user.initialized===false||user.authenticated===true&&user.localOwner===true&&user.stepUp===true))error('owner_step_up_required',403)
    return user.principalId||'local_single_user'
  }
  const state={actor:undefined,src:undefined},attempts=[]
  const read=(recheck=false)=>readConversionSource({q,ingest,signal,docs,docxService,governance,local,permission,state},recheck)
  let folder
  try{
    const src=await read();state.src=src
    if(ingest&&['pdf','txt','docx','md'].includes(src.kind))return json({ok:true,status:'unchanged',kind:src.kind,sourceRevision:src.revision,sha:src.sha,attempts})
    const frozen=JSON.stringify([...scope,src.sha,src.revision,state.actor])
    const check=async()=>{
      await read(true)
      if(q.allowCloud===true||q.action==='review'){
        await localOwner(signal)
        const s=await local('workspace/privacy/preflight',{texts:[src.kind+' · '+src.sha]})
        if(s.ready!==false||s.review!=='unreviewed'||s.automaticCloudSend!==false)error('privacy_unavailable',403)
      }
      signal.throwIfAborted()
    }
    folder=await mkdtemp(join(tmpdir(),'juscite-convert-'))
    const input=join(folder,'source.'+src.kind),output=join(folder,'result.pdf')
    await writeFile(input,src.bytes,{flag:'wx',signal})
    const worker=await engine()
    const validate=async bytes=>{const p=join(folder,randomUUID()+'.pdf');await writeFile(p,bytes,{flag:'wx',signal});try{await worker({action:'pdf',source:p},signal)}catch{error('invalid_pdf')}}
    const availableBackends=q.caseId?(await listAvailableBackends(ctx,settings)).filter(b=>!ingest||b==='gotenberg'):[]
    const flow={q,src,folder,input,output,worker,frozen,tickets,availableBackends,attempts,permission,check,validate,settings,signal,ctx,json}
    return q.allowCloud===true||q.action==='review'?await runCloudFlow(flow):await runLocalFlow(flow)
  }catch(e){
    if(signal.aborted)return json({ok:true,status:'cancelled',attempts})
    const code=e.docsStatus?e.code||'conversion_forbidden':'conversion_unavailable'
    return json({ok:false,code,error:code},e.docsStatus||e.status||503)
  }finally{
    active.delete(tag)
    if(folder)await rm(folder,{recursive:true,force:true,maxRetries:3})
  }
}

export function mountConversion(ctx,deps){
  const {apiRoute,json,businessRequest,settings={}}=deps
  const tickets=new Map(),active=new Map()
  ctx.effect(()=>()=>{tickets.clear();for(const c of active.values())c.abort()})
  apiRoute('/convert',['POST'],async request=>{
    if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin||
      !request.headers.get('content-type')?.includes('application/json'))error('forbidden',403)
    const q=await request.json()
    const headers=new Headers(ctx.connection.requestHeaders?.()||request.headers)
    if(!headers.has('cookie')&&request.headers.has('cookie'))headers.set('cookie',request.headers.get('cookie'))
    if(q.action==='configure'){
      const user=await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/status',undefined,headers,request.signal)
      if(!user?.ok||process.env.JUSCITE_TEAM_MODE==='1'||
        !(user.enabled===false&&user.initialized===false||user.authenticated===true&&user.localOwner===true&&user.stepUp===true))error('owner_step_up_required',403)
      if(!providers.includes(q.backend)||typeof q.credential!=='string'||q.credential.length>4096||/[\r\n]/.test(q.credential))error('invalid_credentials')
      try{if(q.credential)await ctx.keychain.set('convert.'+q.backend,q.credential);else await ctx.keychain.delete('convert.'+q.backend)}catch{error('keychain_unavailable',503)}
      tickets.clear()
      return json({ok:true,configured:await listAvailableBackends(ctx,settings)})
    }
    const owner=hash(headers.get('cookie')||'local_single_user'),ingest=q.action==='ingest'||q.ingest===true
    const scope=[owner,q.caseId,q.documentId,q.batchId,q.materialId,ingest],tag=JSON.stringify([...scope,q.requestId])
    if(q.action==='cancel'){const c=active.get(tag);if(!c)error('conversion_not_running',404);c.abort();return json({ok:true,cancelRequested:true})}
    if(!/^[a-zA-Z0-9_-]{8,100}$/.test(q.requestId||'')||q.target!=='pdf'||!!q.documentId===!!q.materialId)error('invalid_conversion')
    if(active.has(tag)||active.size>=2)error('conversion_busy',409)
    return executeConversionJob({ctx,deps,q,headers,scope,tag,ingest,tickets,active,request})
  })
}
