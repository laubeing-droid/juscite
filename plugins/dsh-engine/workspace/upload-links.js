import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {join,resolve,relative,extname} from 'node:path'
import {lstatSync,mkdirSync,realpathSync,rmSync} from 'node:fs'
import {open} from 'node:fs/promises'
import {customerUploadHtml} from './client/public-upload.js'

const publicPath='/share/material-link'
const secret=()=>randomBytes(32).toString('base64url')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff','x-frame-options':'DENY'}
const json=(value,status=200)=>Response.json(value,{status,headers})
const fail=(code,status=400)=>{throw Object.assign(new Error(code),{code,status})}
const respond=error=>{
  const status=error.workspaceStatus===404?403:error.status||error.workspaceStatus
  const known=/^upload_[a-z_]+$/.test(error.code||'')
  const code=known?error.code:error.name==='TimeoutError'?'upload_timeout':error.name==='AbortError'?'upload_cancelled':
    status===409?'upload_conflict':status===403?'upload_denied':'upload_storage_failed'
  return json({ok:false,error:code,code},status||({upload_timeout:408,upload_cancelled:409}[code]??500))
}
const integer=(n,max)=>{if(!Number.isSafeInteger(n)||n<1||n>max)fail('upload_limit_invalid');return n}
function fileName(name) {
  if(typeof name!=='string'||name.length>180||name.trim()!==name||/[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]|\.\.|^[.]|[. ]$/.test(name)||
     /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)||
     !/\.(pdf|txt|csv|png|jpe?g|docx|xlsx|pptx)$/i.test(name))fail('upload_filename_invalid')
  return name
}
function checkFile(file,data) {
  const ext=extname(file.name).toLowerCase(),prefix=data.subarray(0,8).toString('hex')
  if(!data.length||data.length!==file.size)fail('upload_file_invalid')
  if(ext==='.pdf'&&!prefix.startsWith('255044462d')||ext==='.png'&&prefix!=='89504e470d0a1a0a'||
    /^\.jpe?g$/.test(ext)&&!prefix.startsWith('ffd8ff')||
    ['.docx','.xlsx','.pptx'].includes(ext)&&(!prefix.startsWith('504b0304')||!data.includes(Buffer.from('[Content_Types].xml'))||
      !data.subarray(-65557).includes(Buffer.from('504b0506','hex'))))fail('upload_file_invalid')
}

export function createUploadLinkService({dataDir,team,access,loopback,now=Date.now}) {
  const modules=join(resolve(dataDir),'modules'),stage=join(modules,'upload-stage')
  function checkDirectory(path) {
    const stat=lstatSync(path)
    if(!stat.isDirectory()||stat.isSymbolicLink()||relative(path,realpathSync(path))!=='')fail('upload_storage_failed',500)
  }
  mkdirSync(modules,{recursive:true})
  checkDirectory(modules)
  mkdirSync(stage,{recursive:true})
  checkDirectory(stage)
  const db=new DatabaseSync(join(modules,'upload-links.sqlite'))
  db.exec('PRAGMA busy_timeout=4000;'+
    "CREATE TABLE IF NOT EXISTS upload_links(id TEXT PRIMARY KEY,tokenHash TEXT UNIQUE,ownerPrincipalId TEXT,organizationId TEXT,caseId TEXT,scopeJson TEXT,expiresAt INTEGER,quotaBytes INTEGER,quotaPacks INTEGER,usedBytes INTEGER DEFAULT 0,usedPacks INTEGER DEFAULT 0,enabled INTEGER DEFAULT 1,createdAt INTEGER,results TEXT DEFAULT '[]');"+
    "CREATE TABLE IF NOT EXISTS upload_items(id TEXT PRIMARY KEY,linkId TEXT,packId TEXT,fileName TEXT,bytes INTEGER,materialFid TEXT,note TEXT,status TEXT,createdAt INTEGER);"+
    "CREATE TABLE IF NOT EXISTS upload_permits(digest TEXT PRIMARY KEY,command TEXT,expiresAt INTEGER);"+
    "CREATE TABLE IF NOT EXISTS upload_history(linkId TEXT,action TEXT,actor TEXT,createdAt INTEGER)")
  const closed=new AbortController()
  const requests=new Map()
  let windowStart=now()
  function limit(path,token){
    if(now()-windowStart>=60000){requests.clear();windowStart=now()}
    const bucket=(key,cap)=>{
      const next=(requests.get(key)||0)+1
      if(next>cap)fail('upload_rate_limited',429)
      requests.set(key,next)
    }
    // A fixed number of endpoint buckets even for arbitrary invalid credentials.
    const key=path===publicPath+'/files'?'files':path===publicPath+'/result-file'?'download':'info'
    bucket(key,key==='files'?120:600)
    if(token&&/^[A-Za-z0-9_-]{43}$/.test(token)){
      const link=db.prepare('SELECT id FROM upload_links WHERE tokenHash=? AND enabled=1 AND expiresAt>?').get(hash(token),now())
      if(link)bucket(key+':'+link.id,key==='files'?20:60)
    }
  }
  function transaction(action){
    db.exec('BEGIN IMMEDIATE')
    try{const result=action();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}
  }
  const byId=id=>db.prepare('SELECT * FROM upload_links WHERE id=?').get(id)
  function authorize(link,action='write') {
    if(!link||!link.ownerPrincipalId||team.config()?.organizationId!==link.organizationId||team.role(link.ownerPrincipalId)!=='owner')fail('upload_denied',403)
    let result
    try{result=team.dispatch('authorize','GET',{kind:'case',resourceId:link.caseId,action},{principalId:link.ownerPrincipalId})}
    catch(error){if([403,404].includes(error.status))fail('upload_denied',403);throw error}
    if(!result.allowed||result.principalId!==link.ownerPrincipalId||result.role!=='owner')fail('upload_denied',403)
  }
  function resolveToken(token){
    if(!/^[a-zA-Z0-9_-]{43}$/.test(token||''))fail('upload_token_required',401)
    const row=db.prepare('SELECT * FROM upload_links WHERE tokenHash=? AND enabled=1 AND expiresAt>?').get(hash(token),now())
    if(!row)fail('upload_unavailable',403)
    return row
  }
  async function delegate(operation,row,payload,signal){
    signal.throwIfAborted()
    authorize(row,['publish','download','info'].includes(operation)?'export':'write')
    const ticket=secret(),digest=hash(ticket)
    const command={operation,linkId:row.id,tokenHash:row.tokenHash,principalId:row.ownerPrincipalId,
      organizationId:row.organizationId,caseId:row.caseId,...payload}
    db.prepare('DELETE FROM upload_permits WHERE expiresAt<=?').run(now())
    db.prepare('INSERT INTO upload_permits VALUES(?,?,?)').run(digest,JSON.stringify(command),now()+30000)
    try{
      const result=await loopback('/v1/dsh/plugin-api/api/juscite-cases/upload-exchange',{method:'POST',body:{ticket},signal})
      if(!result?.ok)fail('upload_denied',403)
      return result
    }finally{
      // A committed exchange has already consumed its ticket. A housekeeping
      // fault must not invite the customer to retry a pack already charged.
      try{if(db.isOpen)db.prepare('DELETE FROM upload_permits WHERE digest=?').run(digest)}
      catch{process.emitWarning('upload_permit_cleanup_failed')}
    }
  }
  const audit=(link,action)=>db.prepare('INSERT INTO upload_history VALUES(?,?,?,?)').run(link.id,action,link.ownerPrincipalId,now())
  const items=id=>db.prepare('SELECT fileName,bytes,createdAt,packId,note,materialFid,status FROM upload_items WHERE linkId=? ORDER BY createdAt DESC').all(id)
  function createLink(input,scope){
    const ttl=integer(input.ttlDays??7,365)
    const token=secret(),link={...scope,id:randomUUID()}
    const bytes=integer(input.quotaBytes??2147483648,Number.MAX_SAFE_INTEGER),packs=integer(input.quotaPacks??100,100000)
    return transaction(()=>{
      authorize(scope)
      db.prepare('INSERT INTO upload_links(id,tokenHash,ownerPrincipalId,organizationId,caseId,scopeJson,expiresAt,quotaBytes,quotaPacks,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(link.id,hash(token),scope.ownerPrincipalId,scope.organizationId,scope.caseId,JSON.stringify({caseId:scope.caseId,label:String(input.label||'').slice(0,120)}),now()+ttl*86400000,bytes,packs,now())
      audit(link,'create')
      return {id:link.id,token}
    })
  }
  function rotate(row){
    return transaction(()=>{
      const token=secret()
      if(!db.prepare('UPDATE upload_links SET tokenHash=? WHERE id=? AND enabled=1 AND expiresAt>?').run(hash(token),row.id,now()).changes)fail('upload_unavailable',409)
      audit(row,'rotate')
      return {id:row.id,token}
    })
  }
  function revoke(row){
    return transaction(()=>{
      db.prepare("UPDATE upload_links SET enabled=0,results='[]' WHERE id=?").run(row.id)
      audit(row,'revoke')
      return {id:row.id,revoked:true}
    })
  }
  async function publishResults(row,input,signal){
    const fids=input.fids
    if(input.confirm!==true||!Array.isArray(fids)||fids.length>50||!fids.every(f=>typeof f?.fid==='string'&&typeof f.revision==='string')||
      new Set(fids.map(f=>f.fid)).size!==fids.length)fail('upload_selection_invalid')
    return delegate('publish',row,{fids:fids.map(({fid,revision})=>({fid,revision}))},signal)
  }
  async function ownerHandler(request,action){
    try{
      const write=action!=='links',url=new URL(request.url)
      if(request.method!==(write?'POST':'GET')||request.headers.has('x-api-key')||request.headers.get('sec-fetch-site')==='cross-site'||
        request.headers.has('origin')&&request.headers.get('origin')!==url.origin)fail('upload_denied',403)
      if(write&&!/^application\/json\b/i.test(request.headers.get('content-type')||''))fail('upload_json_required',415)
      const identity=await access.authorizeRequest(request)
      if(!identity.authenticated)fail('upload_login_required',401)
      if(team.role(identity.principalId)!=='owner')fail('upload_denied',403)
      const input=write?await request.json():Object.fromEntries(url.searchParams)
      const caseId=input?.scope?.caseId||input?.caseId
      const signal=AbortSignal.any([closed.signal,request.signal,AbortSignal.timeout(30000)])
      if(!caseId&&action==='links'){
        const data=await loopback('/v1/dsh/plugin-api/api/juscite-cases/workbench/cases',{requestHeaders:request.headers,signal})
        return json({ok:true,cases:data.cases.map(({id,title})=>({id,title}))})
      }
      if(typeof caseId!=='string'||!caseId)fail('upload_case_required')
      const scope={caseId,organizationId:team.config().organizationId,ownerPrincipalId:identity.principalId}
      if(action==='links'||action==='create'){
        const {materials}=await delegate('catalog',scope,{},signal)
        if(action==='create')return json({ok:true,...createLink(input,scope)})
        const links=db.prepare('SELECT id,scopeJson,enabled,quotaBytes,quotaPacks,usedBytes,usedPacks,expiresAt,results FROM upload_links WHERE organizationId=? AND ownerPrincipalId=? AND caseId=? ORDER BY createdAt DESC')
          .all(scope.organizationId,scope.ownerPrincipalId,caseId).map(({scopeJson,results,...row})=>({...row,scope:JSON.parse(scopeJson),items:items(row.id),results:JSON.parse(results)}))
        const enabled=process.env.JUSCITE_SHARING_ENABLED==='1'
        const endpoint=enabled&&process.env.JUSCITE_RUNTIME_URL?new URL(process.env.JUSCITE_RUNTIME_URL):null
        const localOrigin=endpoint?.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)?endpoint.origin:null
        return json({ok:true,materials,links,enabled,localOrigin})
      }
      const row=byId(input.linkId)
      if(!row||row.ownerPrincipalId!==scope.ownerPrincipalId||row.organizationId!==scope.organizationId||row.caseId!==caseId)fail('upload_denied',403)
      if(action==='revoke')return json({ok:true,...revoke(row)})
      if(action==='rotate'){
        await delegate('catalog',row,{},signal)
        return json({ok:true,...rotate(row)})
      }
      if(action==='publish')return json(await publishResults(row,input,signal))
      fail('upload_missing',404)
    }catch(error){return respond(error)}
  }
  async function receive(token,request,signal){
    signal.throwIfAborted()
    const row=resolveToken(token)
    authorize(row)
    if(!/^multipart\/form-data\s*;/i.test(request.headers.get('content-type')||''))fail('upload_multipart_required',415)
    const bytes=Buffer.from(await request.arrayBuffer())
    signal.throwIfAborted()
    if(bytes.length>64*1024*1024)fail('upload_too_large',413)
    // FormData normalises directory components. Check the original disposition too.
    const boundary=/;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(request.headers.get('content-type'))
    if(!boundary||(boundary[1]||boundary[2]).length>70)fail('upload_multipart_invalid')
    const delimiter=Buffer.from('--'+(boundary[1]||boundary[2]))
    if(!bytes.subarray(0,delimiter.length).equals(delimiter))fail('upload_multipart_invalid')
    for(let pos=0;pos>=0;){
      const start=pos+delimiter.length
      if(bytes[start]===45&&bytes[start+1]===45)break
      const end=bytes.indexOf('\r\n\r\n',start)
      if(end<0||end-start>8192)fail('upload_multipart_invalid')
      const header=bytes.toString('latin1',start,end)
      if(/filename\s*=\s*(?:"[^"\r\n]*[\\/]|[^"\r\n])|\bfilename\*\s*=/i.test(header))fail('upload_filename_invalid')
      const next=bytes.indexOf('\r\n'+delimiter.toString(),end+4)
      if(next<0)fail('upload_multipart_invalid')
      pos=next+2
    }
    let form
    try{form=await new Response(bytes,{headers:{'content-type':request.headers.get('content-type')}}).formData()}
    catch{fail('upload_multipart_invalid')}
    const files=form.getAll('files'),note=form.get('note')??''
    if(!files.length||files.length>32||files.some(f=>typeof f==='string')||typeof note!=='string'||note.length>2000||form.getAll('note').length>1||
       [...form.keys()].some(k=>!['files','note'].includes(k)))fail('upload_multipart_invalid')
    for(const file of files)fileName(file.name)
    if(files.reduce((n,f)=>n+f.size,0)>row.quotaBytes-row.usedBytes||row.usedPacks>=row.quotaPacks)fail('upload_quota_exhausted',409)
    checkDirectory(stage)
    const staged=[],paths=[]
    try{
      for(const file of files){
        signal.throwIfAborted()
        const data=Buffer.from(await file.arrayBuffer())
        checkFile(file,data)
        const key=randomUUID(),path=join(stage,key)
        checkDirectory(stage)
        const handle=await open(path,'wx',0o600)
        try{
          const {dev,ino}=await handle.stat({bigint:true})
          paths.push({path,dev,ino})
          await handle.writeFile(data,{signal})
        }finally{await handle.close()}
        staged.push({name:file.name,key,bytes:data.length,revision:hash(data)})
      }
      return await delegate('receive',resolveToken(token),{files:staged,note,packId:randomUUID()},signal)
    }finally{
      for(const {path,dev,ino} of paths){
        try{
          checkDirectory(stage)
          const stat=lstatSync(path,{bigint:true})
          if(stat.dev===dev&&stat.ino===ino&&stat.isFile())rmSync(path,{force:true})
          else process.emitWarning('upload_stage_identity_changed')
        }catch(error){if(error.code!=='ENOENT')process.emitWarning('upload_stage_cleanup_failed')}
      }
    }
  }
  async function listResults(token,signal){
    const result=await delegate('info',resolveToken(token),{},signal)
    const live=resolveToken(token)
    authorize(live,'export')
    const published=JSON.parse(live.results)
    const results=result.items.filter(item=>published.some(row=>row.fid===item.fid&&row.revision===item.revision))
    return {ok:true,remainingBytes:live.quotaBytes-live.usedBytes,remainingPacks:live.quotaPacks-live.usedPacks,
      expiresAt:live.expiresAt,results,items:items(live.id).slice(0,200).map(({fileName,bytes,createdAt,status})=>({name:fileName,bytes,createdAt,status}))}
  }
  async function publicHandler(request) {
    try{
      const url=new URL(request.url),path=url.pathname,token=request.headers.get('x-upload-token')
      const signal=AbortSignal.any([request.signal,closed.signal,AbortSignal.timeout(60000)])
      limit(path,token)
      if(path===publicPath&&request.method==='GET'){
        const nonce=secret()
        return new Response(customerUploadHtml(nonce),{headers:{...headers,'content-type':'text/html;charset=utf-8',
          'content-security-policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}})
      }
      if(path===publicPath+'/info'&&request.method==='GET')return json(await listResults(token,signal))
      if(path===publicPath+'/files'&&request.method==='POST')return json(await receive(token,request,signal))
      if(path!==publicPath+'/result-file'||request.method!=='GET')fail('upload_missing',404)
      const row=resolveToken(token)
      const fid=url.searchParams.get('fid'),revision=url.searchParams.get('revision')
      const published=JSON.parse(row.results).find(r=>r.fid===fid&&r.revision===revision)
      if(!published)fail('upload_denied',403)
      const {items:[item]}=await delegate('download',row,{fids:[{fid,revision}]},signal)
      const live=resolveToken(token)
      authorize(live,'export')
      if(!JSON.parse(live.results).some(p=>p.fid===fid&&p.revision===revision))fail('upload_denied',403)
      return new Response(Buffer.from(item.base64,'base64'),{headers:{...headers,'content-type':'application/octet-stream',
        'content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(fileName(item.name)).replaceAll("'","%27")}})
    }catch(error){return respond(error)}
  }
  return {ownerHandler,publicHandler,close(){closed.abort();db.close()}}
}
