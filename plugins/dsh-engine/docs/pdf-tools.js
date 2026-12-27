import {dirname,basename,join,resolve,relative,isAbsolute,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {mountPdfAssembly} from './pdf.js'
import {convertDocxToPdf} from './docx-pdf.js'
import {mkdtempSync,existsSync,mkdirSync,writeFileSync,readFileSync,realpathSync,lstatSync,rmSync} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'

async function pdfRunner(){
  const executable=dirname(process.execPath)
  const packaged=basename(executable)==='node-runtime'?dirname(executable):join(executable,'resources')
  const candidates=[packaged]
  if(basename(executable)!=='node-runtime'&&!existsSync(join(packaged,'app.asar'))){
    if(process.env.JUSCITE_OFFICE_PYTHON)candidates.push(resolve(process.env.JUSCITE_OFFICE_PYTHON,'../../..'))
    for(let dir=import.meta.dirname;dir&&dir!==dirname(dir);dir=dirname(dir))candidates.push(join(dir,'packaging/assets-src'))
  }
  for(const dir of candidates){
    const file=join(dir,'skills/legal_document_formatting/scripts/pdf-bridge.mjs')
    if(existsSync(file))return (await import(pathToFileURL(file).href)).runPdf
  }
  throw Object.assign(new Error('PDF_ENGINE_UNAVAILABLE'),{code:'PDF_ENGINE_UNAVAILABLE'})
}

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const check=(ok,code='PDF_INVALID_ARGUMENT')=>{if(!ok)throw Object.assign(new Error(code),{code})}
const operations=['merge-supplement','cert-crop','inspect','images-to-pdf','decrypt','form-inspect','form-fill','merge','split','rotate','preview','overlay','compress']
const pdfCode=e=>/^(?:PDF_[A-Z_]+|EMPTY_PDF|PASSWORD_REQUIRED|IMAGE_[A-Z_]+|no_fillable_form)$/.test(e.code)?e.code:'PDF_PROCESS_FAILED'

async function authorizeRequest(businessRequest,headers,signal,caseId){
  const read=(path,body)=>businessRequest('/v1/dsh/plugin-api/api/juscite-'+path,body,headers,signal)
  const auth=await read('workspace/access/authorize')
  const owner=auth.ok&&auth.authenticated?auth.principalId:auth.ok&&auth.enabled===false&&process.env.JUSCITE_TEAM_MODE!=='1'?'local':null
  check(owner,'PDF_ACCESS_DENIED')
  if(caseId){
    const access=await read('cases/access/check',{resourceType:'case',caseId,resourceId:caseId,action:'export'})
    check(access.allowed&&access.caseId===caseId,'PDF_ACCESS_DENIED')
  }
  return owner+'@'+digest(new Headers(headers).get('cookie')||'')
}

async function resolveThreadScope(businessRequest,id,headers,signal){
  check(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,180}$/.test(id),'PDF_ACCESS_DENIED')
  const thread=await businessRequest('/v1/threads/'+encodeURIComponent(id),undefined,headers,signal)
  check(thread.id===id&&thread.workspace&&isAbsolute(thread.workspace),'PDF_ACCESS_DENIED')
  return {workspace:realpathSync(thread.workspace),caseId:thread.caseId||null}
}

function loadSourceFile(db,file,actor,workspace){
  if(workspace){
    const name=file.name
    check(typeof name==='string'&&name&&!isAbsolute(name)&&!name.includes(':')&&!name.includes('\0'),'PDF_PATH_INVALID')
    let path=workspace
    for(const segment of name.split(/[\\/]/)){
      check(segment&&segment!=='.'&&segment!=='..','PDF_PATH_INVALID')
      path=join(path,segment)
      check(!lstatSync(path).isSymbolicLink(),'PDF_PATH_INVALID')
    }
    const stat=lstatSync(path)
    check(stat.isFile()&&stat.size<=32*1024*1024&&stat.nlink===1&&!relative(workspace,realpathSync(path)).startsWith('..'+sep),'PDF_PATH_INVALID')
    return {name:basename(name),bytes:readFileSync(path)}
  }
  if(file.materialId){
    check(file.caseId&&file.wiki_id&&Number.isInteger(file.sourceRevision),'PDF_SOURCE_CHANGED')
    const owner=actor.slice(0,actor.lastIndexOf('@'))
    const row=db.prepare("SELECT filename,revision,bytes FROM original_material WHERE id=? AND owner=? AND case_id=? AND wiki=? AND kind='original' ORDER BY revision DESC LIMIT 1")
      .get(file.materialId,owner,file.caseId,file.wiki_id)
    check(row&&row.revision===file.sourceRevision,'PDF_SOURCE_CHANGED')
    return {name:row.filename,bytes:Buffer.from(row.bytes)}
  }
  check(typeof file.name==='string'&&file.name&&!/[\\/:\x00-\x1f]/.test(file.name)&&typeof file.content==='string'&&file.content.length<=44*1024*1024)
  const bytes=Buffer.from(file.content,'base64')
  check(bytes.length&&bytes.toString('base64')===file.content)
  return {name:file.name,bytes}
}

async function convertPagesIfNeeded(operation,options,inputs,run,signal){
  if(operation!=='merge-supplement'&&!(operation==='inspect'&&options.evidence))return inputs
  const pages=[]
  for(const file of inputs){
    signal.throwIfAborted()
    let bytes=file.bytes
    if(/\.(png|jpe?g|webp|tiff?|bmp)$/i.test(file.name)){
      bytes=(await run('images-to-pdf',[file],{},signal)).bytes
    }else if(/\.docx$/i.test(file.name)){
      const dir=mkdtempSync(join(tmpdir(),'case-volume-'))
      try{
        const input=join(dir,'source.docx'),output=join(dir,'result.pdf')
        writeFileSync(input,bytes,{flag:'wx',mode:0o600})
        check((await convertDocxToPdf({input,output,signal})).status==='ok','PDF_DOCX_FAILED')
        bytes=readFileSync(output)
      }finally{rmSync(dir,{recursive:true,force:true})}
    }
    pages.push({name:file.name,bytes})
  }
  return pages
}

function writePdfOutput({operation,input,files,revision,actor,caseId,workspace,exportsDir,info,bytes,visible}){
  if(!bytes||operation==='compress'&&info.status!=='compressed')return visible
  const fid=randomUUID()
  const derivedFrom=files.map((f,i)=>({materialId:f.materialId||revision[i],sourceRevision:f.materialId?f.sourceRevision:revision[i],sha256:revision[i]}))
  const dir=workspace||join(exportsDir,'pdf-tools',digest(actor))
  if(!workspace){
    for(const path of [exportsDir,dirname(dir),dir]){
      if(!existsSync(path))mkdirSync(path,{recursive:true})
      check(!lstatSync(path).isSymbolicLink(),'PDF_PATH_INVALID')
    }
  }
  const name='PDF-'+fid+'.pdf',output=join(dir,name)
  const receipt={fid,derivedFrom,name,resultRevision:info.resultRevision,operation,...(input.scopeCaseId?{scopeCaseId:caseId}:{})}
  writeFileSync(output,bytes,{flag:'wx',mode:0o600})
  try{if(!workspace)writeFileSync(join(dir,fid+'.json'),JSON.stringify(receipt),{flag:'wx'})}
  catch(error){rmSync(output,{force:true});throw error}
  return {...visible,...receipt,...(workspace?{output:name}:{content:bytes.toString('base64')})}
}

async function processPdfFiles(env,operation,input,headers,signal,exec){
  const {db,exportsDir,grants,reviews,authorize,threadScope,source}=env
  const {files,options={}}=input
  check(Array.isArray(files)&&files.length>=1&&files.length<=100)
  check(!('passwords' in options)&&!('password' in options),'PDF_PASSWORD_UI_ONLY')
  const caseId=input.scopeCaseId||files.find(f=>f.materialId)?.caseId
  check(files.every(f=>!f.materialId||f.caseId===caseId))
  const grant=exec&&operation==='decrypt'?grants.get(exec.threadId):null
  if(grant)grants.delete(exec.threadId)
  const thread=exec?await threadScope(exec.threadId,headers,signal):null
  const actor=await authorize(headers,signal,thread?.caseId||caseId)
  const workspace=exec&&exec.workspace&&realpathSync(exec.workspace)
  if(exec)check(workspace&&workspace===thread.workspace&&exec.threadId&&!input.passwords&&!caseId,'PDF_PATH_INVALID')
  const inputs=files.map(f=>source(f,actor,workspace)),revision=inputs.map(f=>digest(f.bytes)),now=Date.now()
  for(const cache of [reviews,grants])for(const [id,entry] of cache)if(entry.expires<now)cache.delete(id)
  if(exec&&operation==='decrypt')check(!files.some(f=>f.content),'PDF_PASSWORD_UI_ONLY')
  let passwords=input.passwords||[]
  if(exec){
    passwords=grant&&grant.expires>now&&grant.binding===JSON.stringify([actor,thread,revision])?[grant.password]:[]
    check(!options.confirmSignature,'PDF_SIGNATURE_CONFIRM_REQUIRED')
  }
  const overlay=digest(JSON.stringify([actor,revision,options.page,options.boxes,exec?.threadId]))
  if(operation==='overlay'){
    const prior=reviews.get(input.previewId);reviews.delete(input.previewId)
    check(prior?.overlay===overlay&&options.boxes?.length&&options.boxes.every(box=>box.page===options.page),'PDF_PREVIEW_REQUIRED')
  }
  const run=await pdfRunner(),pages=await convertPagesIfNeeded(operation,options,inputs,run,signal)
  const {info,bytes}=await run(operation,pages,{...options,passwords},signal).catch(error=>{
    if(operation!=='compress'||!['PDF_INSPECT_FAILED','PDF_PROCESS_FAILED'].includes(error.code))throw error
    return {info:{ok:true,status:'failed_use_original',code:error.code,page_count:'未知'}}
  })
  if(exec)check(JSON.stringify(await threadScope(exec.threadId,headers,signal))===JSON.stringify(thread),'PDF_ACCESS_DENIED')
  check(actor===await authorize(headers,signal,thread?.caseId||caseId),'PDF_ACCESS_DENIED')
  for(const [i,f] of files.entries())if(workspace||f.materialId)check(digest(source(f,actor,workspace).bytes)===revision[i],'PDF_SOURCE_CHANGED')
  signal?.throwIfAborted()
  const {passwordIndex,...visible}=info
  if(!exec&&input.allowTool===true&&operation==='inspect'&&Number.isInteger(passwordIndex)&&passwordIndex>=0){
    check(typeof input.threadId==='string'&&input.threadId.trim()&&!caseId)
    const scope=await threadScope(input.threadId,headers,signal)
    check(actor===await authorize(headers,signal,scope.caseId),'PDF_ACCESS_DENIED')
    check(grants.size<32,'PDF_BUSY')
    const key=input.threadId,timer=setTimeout(()=>{if(grants.get(key)?.timer===timer)grants.delete(key)},60000)
    timer.unref()
    grants.set(key,{owner:actor,requestId:input.requestId,binding:JSON.stringify([actor,scope,revision]),password:passwords[passwordIndex],expires:Date.now()+60000,timer})
    visible.authorized=true;visible.requestId=input.requestId
  }
  if(operation==='preview'&&options.boxes?.length){check(reviews.size<100,'PDF_BUSY');const id=randomUUID();reviews.set(id,{overlay,expires:Date.now()+300000});visible.previewId=id}
  if(exec&&visible.image){const name='校验-'+randomUUID()+'.png';writeFileSync(join(workspace,name),Buffer.from(visible.image,'base64'),{flag:'wx',mode:0o600});delete visible.image;visible.output=name}
  void db
  return writePdfOutput({operation,input,files,revision,actor,caseId,workspace,exportsDir,info,bytes,visible})
}

async function readStoredPdf({exportsDir,actor,action,input,headers,signal,authorize,json}){
  const fid=input.readFid
  check(typeof fid==='string'&&/^[0-9a-f-]{36}$/.test(fid),'PDF_SOURCE_CHANGED')
  const dir=join(exportsDir,'pdf-tools',digest(actor)),receiptFile=join(dir,fid+'.json'),file=join(dir,'PDF-'+fid+'.pdf')
  for(const path of [exportsDir,dirname(dir),dir,receiptFile,file])check(existsSync(path)&&!lstatSync(path).isSymbolicLink(),'PDF_SOURCE_CHANGED')
  const receipt=JSON.parse(readFileSync(receiptFile,'utf8'))
  check(receipt.fid===fid&&receipt.operation===action&&receipt.name===basename(file),'PDF_SOURCE_CHANGED')
  if(receipt.scopeCaseId){
    check(receipt.scopeCaseId===input.scopeCaseId,'PDF_ACCESS_DENIED')
    check(actor===await authorize(headers,signal,receipt.scopeCaseId),'PDF_ACCESS_DENIED')
  }
  const bytes=readFileSync(file)
  check(digest(bytes)===receipt.resultRevision,'PDF_SOURCE_CHANGED')
  return json({...receipt,ok:true,content:bytes.toString('base64')})
}

async function handlePdfToolRoute(ctx,env,action,request){
  const {json,exportsDir,pending,grants,authorize}=env
  const headers=new Headers(ctx.connection.requestHeaders?.()||request.headers)
  if(!headers.has('cookie')&&request.headers.has('cookie'))headers.set('cookie',request.headers.get('cookie'))
  let key,controller
  try{
    check(!request.headers.has('origin')||request.headers.get('origin')===new URL(request.url).origin,'PDF_ACCESS_DENIED')
    const input=await request.json(),actor=await authorize(headers,request.signal)
    check(/^[a-zA-Z0-9_-]{8,96}$/.test(input.requestId||''))
    key=actor+':'+input.requestId
    if(input.readFid!==undefined&&['cert-crop','merge-supplement'].includes(action)){
      return await readStoredPdf({exportsDir,actor,action,input,headers,signal:request.signal,authorize,json})
    }
    if(action==='cancel'){
      if(input.revoke===true){for(const [id,entry] of grants)if(entry.owner===actor&&entry.requestId===input.requestId)grants.delete(id);return json({ok:true,status:'revoked'})}
      const running=pending.get(key);check(running,'PDF_NOT_RUNNING');running.abort();return json({ok:true,status:'cancelling'})
    }
    check(!pending.has(key)&&pending.size<8,'PDF_BUSY')
    controller=new AbortController();pending.set(key,controller)
    return json(await processPdfFiles(env,action,input,headers,AbortSignal.any([request.signal,controller.signal])))
  }catch(e){
    if(controller?.signal.aborted||request.signal.aborted)return json({ok:false,status:'cancelled',code:'PDF_CANCELLED',error:'PDF_CANCELLED'})
    const code=pdfCode(e)
    return json({ok:false,code,error:code},code==='PDF_TIMEOUT'?503:code==='PDF_ACCESS_DENIED'?403:400)
  }finally{if(controller)pending.delete(key)}
}

export function mountPdfTools(ctx,{apiRoute,json,db,exportsDir,businessRequest,documents,documentSkillExecute}){
  const pending=new Map(),grants=new Map(),reviews=new Map()
  ctx.effect(()=>()=>{for(const entry of pending.values())entry.abort();grants.clear();reviews.clear()})
  const authorize=(headers,signal,caseId)=>authorizeRequest(businessRequest,headers,signal,caseId)
  const threadScope=(id,headers,signal)=>resolveThreadScope(businessRequest,id,headers,signal)
  const source=(file,actor,workspace)=>loadSourceFile(db,file,actor,workspace)
  const env={json,db,exportsDir,pending,grants,reviews,authorize,threadScope,source}
  mountPdfAssembly(ctx,{apiRoute,json,db,exportsDir,businessRequest,documents,documentSkillExecute,pending,authorize,threadScope,source,check,digest,pdfRunner,convertDocxToPdf})
  for(const action of [...operations,'cancel'])apiRoute('/pdf-tools/'+action,['POST'],request=>handlePdfToolRoute(ctx,env,action,request))
  return async(args,exec)=>{
    try{
      check(operations.includes(args.operation)&&args.args?.length===2&&args.args[0]==='--request')
      const input=JSON.parse(args.args[1])
      check(!input.passwords&&!input.allowTool,'PDF_PASSWORD_UI_ONLY')
      return {output:await processPdfFiles(env,args.operation,input,ctx.connection.requestHeaders?.()||{},exec.signal||new AbortController().signal,exec)}
    }catch(e){return {isError:true,output:exec.signal?.aborted?{status:'cancelled'}:{code:pdfCode(e)}}}
  }
}
