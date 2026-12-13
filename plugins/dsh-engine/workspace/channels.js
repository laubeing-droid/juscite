import {randomUUID} from 'node:crypto'
import {revisionKey} from './extract.mjs'
import {openChannelStore} from './channels/store.js'
import {createChannelWorker} from './channels/worker.js'

function fail(code,status=400){throw Object.assign(Error(code),{workspaceStatus:status})}
const reason=e=>/^channel_[a-z0-9_]+$/.test(e?.message)?e.message:
  e?.name==='TimeoutError'?'channel_timeout':e?.name==='AbortError'?'channel_cancelled':'channel_unavailable'
const terminal=new Set(['ready','error','expired','cancelled'])
const publicJob=j=>({id:j.id,provider:j.provider,status:j.status,accountId:j.accountId,error:j.error,
  ...(!terminal.has(j.status)?{url:j.url,userCode:j.userCode,needsPin:!!j.needsPin,interval:j.interval,expiresAt:j.expiresAt}:{})})

export function createChannelsService({dataDir,keychain,assertOutbound,materials,sessions,auditOutbound,
  requestOwner,authorize,access,worker=createChannelWorker({assertOutbound}),timeoutMs=45000,now=Date.now}){
  const {run,get,all,close}=openChannelStore(dataDir)
  const jobs=new Map(),pending=new Map(),active=new Map()
  const shutdown=new AbortController()
  const authorized=async(req,write)=>{
    const scope=await authorize(req,write)
    const identity=await access.authorizeRequest(req,{enrolledMfa:write})
    if(!identity.ok||identity.enabled&&!identity.principalId)fail('channel_unauthorized',403)
    return JSON.stringify([scope,identity.principalId||'local'])
  }
  const account=(id,owner)=>{
    const row=get('SELECT * FROM channel_accounts WHERE id=? AND owner=?',id,owner)
    if(!row)fail('channel_not_found',404)
    return row
  }
  const assertReady=(row)=>{
    const current=account(row.id,row.owner)
    if(row.status!=='ready'||current.status!=='ready'||current.sourceVersion!==row.sourceVersion)fail('channel_binding_changed',409)
  }
  async function credential(row){
    try{
      const raw=await keychain.get(row.credentialsRef)
      if(raw)return JSON.parse(raw)
    }catch{fail('channel_keychain_unavailable',503)}
    run("UPDATE channel_accounts SET status='needs_reconnect',sourceVersion=sourceVersion+1 WHERE id=? AND sourceVersion=?",row.id,row.sourceVersion)
    fail('channel_credential_missing',409)
  }
  function end(j,status,error){
    if(!terminal.has(j.status)){
      clearTimeout(j.timer)
      j.status=status;j.error=error
      j.controller.abort()
      delete j.code;delete j.url;delete j.userCode
      if(status!=='ready'&&j.accountId)run("UPDATE channel_accounts SET status='needs_reconnect' WHERE id=? AND status='installing'",j.accountId)
      if(jobs.size>128)for(const [id,old] of jobs)if(terminal.has(old.status)&&jobs.size>128)jobs.delete(id)
    }
    return {job:publicJob(j)}
  }
  function checkJob(j){
    if(!terminal.has(j.status)&&now()>=j.expiresAt)end(j,'expired','channel_expired')
    j.controller.signal.throwIfAborted()
  }
  async function apply(j,secret,req){
    checkJob(j)
    j.status='applying'
    const ref='workspace.channels.'+j.provider+'.'+j.accountId
    try{
      await keychain.set(ref,JSON.stringify(secret))
      if(await authorized(req,true)!==j.owner)fail('channel_unauthorized',403)
      checkJob(j)
      run("UPDATE channel_accounts SET status='disabled',credentialsRef=?,peer=? WHERE id=?",ref,secret.peer||null,j.accountId)
    }catch(e){
      try{await keychain.delete(ref)}catch{return end(j,'error','channel_keychain_cleanup_failed')}
      return end(j,'error',e.workspaceStatus?reason(e):'channel_keychain_unavailable')
    }
    return end(j,'ready')
  }
  async function install(action,input,owner,req){
    const {provider}=input
    if(!['feishu','weixin','qq'].includes(provider)||!worker[provider])fail('channel_provider_unavailable',503)
    if(action==='qr'){
      for(const old of jobs.values())if(old.owner===owner&&old.provider===provider&&!terminal.has(old.status))end(old,'cancelled')
      const j={id:randomUUID(),provider,owner,status:'starting',accountId:randomUUID(),controller:new AbortController(),expiresAt:now()+timeoutMs}
      jobs.set(j.id,j)
      run("INSERT INTO channel_accounts(id,owner,provider,label,status,credentialsRef,sourceVersion,createdAt) VALUES(?,?,?,?,'installing','',1,?)",
        j.accountId,owner,provider,provider+' · '+j.accountId.slice(-6),now())
      try{
        const result=await worker[provider].begin(input,AbortSignal.any([req.signal,j.controller.signal,AbortSignal.timeout(timeoutMs)]))
        checkJob(j)
        if(result.secret)return await apply(j,result.secret,req)
        if(!result.code||!result.url||result.url.length>4096)fail('channel_qr_unavailable')
        const ttl=Math.min(900,Math.max(1,Number(result.expireIn)||600))*1000
        Object.assign(j,result,{interval:Math.max(1,Math.min(60,Number(result.interval)||5)),status:'waiting',expiresAt:now()+ttl})
        j.timer=setTimeout(()=>end(j,'expired','channel_expired'),ttl)
        j.timer.unref()
        return {job:publicJob(j)}
      }catch(e){return end(j,'error',reason(e))}
    }
    const j=jobs.get(input.jobId)
    if(!j||j.owner!==owner||provider!==j.provider)fail('channel_job_not_found',404)
    if(action==='cancel')return end(j,'cancelled')
    if(terminal.has(j.status)||j.status==='applying'||j.polling)return {job:publicJob(j)}
    j.polling=true
    try{
      checkJob(j)
      const secret=await worker[provider].poll(j,AbortSignal.any([req.signal,j.controller.signal,AbortSignal.timeout(timeoutMs)]),input.pin)
      checkJob(j)
      if(secret)return await apply(j,secret,req)
      return {job:publicJob(j)}
    }catch(e){return end(j,e.message==='channel_expired'?'expired':'error',reason(e))}
    finally{j.polling=false}
  }
  async function scope(req,threadId,caseId,exporting=false){
    const s=await materials.scope(threadId,req.headers,req.signal)
    if(caseId&&s.caseId!==caseId)fail('channel_scope_denied',403)
    const {meta,thread}=await sessions.perform('info',{threadId},req.headers,req.signal)
    if(meta.deleted||thread.caseId!==s.caseId)fail('channel_scope_denied',403)
    const result=await requestOwner('/v1/dsh/plugin-api/api/juscite-cases/access/check',{
      requestHeaders:req.headers,signal:req.signal,method:'POST',
      body:{resourceType:'case',resourceId:s.caseId,caseId:s.caseId,action:exporting?'export':'view'}})
    if(result.allowed!==true||result.caseId!==s.caseId)fail('channel_scope_denied',403)
    return {...s,meta}
  }
  async function binding(action,input,owner,req){
    const row=account(input.accountId,owner)
    if(!row.credentialsRef||row.sourceVersion!==input.sourceVersion)fail('channel_binding_changed',409)
    if(action==='disable'){
      run("UPDATE channel_accounts SET status='disabled',sourceVersion=sourceVersion+1 WHERE id=?",row.id)
      for(const op of active.values())if(op.accountId===row.id)op.controller.abort()
      return {status:'disabled'}
    }
    if(input.confirmed!==true||typeof input.conversation!=='string'||!/^[\w.@:-]{1,180}$/.test(input.conversation))fail('channel_consent_required')
    const s=await scope(req,input.threadId,input.caseId)
    const secret=await credential(row)
    if(row.provider==='weixin'&&secret.peer!==input.conversation)fail('channel_scope_denied',403)
    if(row.provider==='feishu'&&!/^oc_[\w-]+$/.test(input.conversation))fail('channel_chat_id_required')
    if(await authorized(req,true)!==owner)fail('channel_unauthorized',403)
    if(!run("UPDATE channel_accounts SET status='ready',sourceVersion=sourceVersion+1,threadBinding=?,caseId=?,peer=?,cursor='' WHERE id=? AND sourceVersion=? AND status='disabled'",
      s.threadId,s.caseId,input.conversation,row.id,row.sourceVersion).changes)fail('channel_binding_changed',409)
    return {status:'ready'}
  }
  function attachments(s){
    return materials.list(s).selections.filter(r=>['file','pdf','document'].includes(r.kind)&&
      (!s.meta.locked||s.meta.scope.includes(r.selectionId)||s.meta.scope.includes(r.sourceId)))
  }
  const chat=s=>s.thread.turns.filter(t=>t.status!=='failed'&&t.status!=='aborted'&&!t.background)
    .flatMap(t=>t.items.filter(i=>i.id&&!i.background&&i.status!=='failed'&&['user_message','assistant_text'].includes(i.kind)&&i.text?.trim()))
  async function itemFor(s,ref){
    if(ref.selectionId){
      const row=attachments(s).find(r=>r.selectionId===ref.selectionId)
      if(!row||row.revision!==ref.revision)fail('channel_revision_changed',409)
      const open=await materials.update(s,{action:'open',selectionId:row.selectionId})
      if(open.state!=='available')fail('channel_revision_changed',409)
      let bytes,title=row.title
      if(row.kind==='document'){
        const {document:d}=await s.get('/v1/dsh/plugin-api/api/juscite-docs/documents/get?'+new URLSearchParams({id:row.sourceId,caseId:s.caseId}))
        if(d?.id!==row.sourceId||d.case_id!==s.caseId||String(d.revision)!==row.revision)fail('channel_revision_changed',409)
        bytes=Buffer.from(d.content)
        title=d.title+'.txt'
      }else bytes=Buffer.from(open.bytes,'base64')
      if(!bytes.length||bytes.length>50*1024*1024)fail('channel_file_size')
      return {selectionId:row.selectionId,title,revision:row.revision,bytes,size:bytes.length}
    }
    const message=chat(s).find(i=>i.id===ref.messageId)
    if(!message||message.text.length>16000)fail('channel_message_unavailable')
    return {messageId:message.id,revision:revisionKey(Buffer.from(message.text)),title:message.kind,text:message.text,size:Buffer.byteLength(message.text)}
  }
  async function operation(row,req,fn){
    const id=randomUUID(),controller=new AbortController()
    const signal=AbortSignal.any([req.signal,controller.signal,shutdown.signal,AbortSignal.timeout(timeoutMs)])
    active.set(id,{controller,accountId:row.id})
    try{
      assertReady(row)
      const secret=await credential(row)
      signal.throwIfAborted()
      assertReady(row)
      return await fn(secret,signal)
    }finally{active.delete(id)}
  }
  function receipt(row,id,status,summary,external=null){
    run("INSERT INTO channel_messages VALUES(?,?,'outbox',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,summaryJson=excluded.summaryJson,externalMsgId=excluded.externalMsgId",
      id,row.id,external,row.threadBinding,row.caseId,JSON.stringify(summary),status,now())
  }
  async function mirror(input,owner,req){
    const s=await scope(req,input.threadId,input.caseId,true)
    let refs=input.items
    if(!input.accountId&&typeof input.text==='string'){
      const rows=all("SELECT id FROM channel_accounts WHERE owner=? AND provider='feishu' AND threadBinding=? AND caseId=? AND status='ready'",owner,s.threadId,s.caseId)
      if(rows.length!==1||!['user','assistant'].includes(input.direction))fail('channel_explicit_binding_required')
      const latest=chat(s).findLast(i=>i.kind===(input.direction==='assistant'?'assistant_text':'user_message'))
      if(!latest||latest.text!==input.text)fail('channel_current_message_required')
      input.accountId=rows[0].id
      refs=[{messageId:latest.id}]
    }
    const row=account(input.accountId,owner)
    if(row.threadBinding!==s.threadId||row.caseId!==s.caseId||!worker[row.provider]?.send)fail('channel_scope_denied',403)
    if(!Array.isArray(refs)||!refs.length||refs.length>20)fail('channel_items_required')
    const results=[]
    for(const ref of refs){
      try{
        assertReady(row)
        const {bytes,text,...summary}=await itemFor(s,ref)
        if(bytes&&row.provider==='qq')fail('channel_text_only')
        assertReady(row)
        const payload={...summary,owner,provider:row.provider,accountId:row.id,conversation:row.peer,version:row.sourceVersion}
        const card=auditOutbound.proposeMirror(s,payload)
        receipt(row,card.id,'pending',summary)
        results.push({id:card.id,status:'pending',...summary})
      }catch(e){results.push({status:'failed',error:reason(e)})}
    }
    return {results}
  }
  async function decide(input,owner,req){
    const row=account(input.accountId,owner)
    const s=await scope(req,input.threadId,input.caseId,true)
    if(row.threadBinding!==s.threadId||row.caseId!==s.caseId)fail('channel_scope_denied',403)
    const results=[]
    if(!Array.isArray(input.ids)||!input.ids.length||input.ids.length>20||!['approve','reject','preview'].includes(input.action)||(input.action==='preview'&&input.ids.length!==1))fail('channel_decision_required')
    for(const id of input.ids){
      const card=auditOutbound.mirrorDecision(s,id)
      const p=card.payload
      if(p.owner!==owner||row.id!==p.accountId||row.peer!==p.conversation||row.sourceVersion!==p.version)fail('channel_binding_changed',409)
      if(card.state!=='pending'){results.push({id,status:'failed',error:'channel_already_decided'});continue}
      const summary={title:p.title,size:p.size,revision:p.revision,messageId:p.messageId,selectionId:p.selectionId}
      if(input.action==='reject'){
        auditOutbound.mirrorDecision(s,id,'reject')
        receipt(row,id,'rejected',summary)
        results.push({id,status:'rejected'})
        continue
      }
      let claimed=false,dispatched=false
      async function recheck(){
        if(await authorized(req,true)!==owner)fail('channel_unauthorized',403)
        const current=await scope(req,s.threadId,s.caseId,true)
        const item=await itemFor(current,p)
        assertReady(row)
        if(item.revision!==p.revision||item.title!==p.title||item.size!==p.size)fail('channel_revision_changed',409)
        return item
      }
      try{
        const item=await recheck()
        if(input.action==='preview'){
          if(card.expiresAt<=Date.now())fail('confirmation_expired',409)
          return {preview:{id,...summary,text:item.text,bytes:item.bytes?.toString('base64')}}
        }
        auditOutbound.mirrorDecision(s,id,'approve')
        claimed=true
        receipt(row,id,'sending',summary)
        const external=await operation(row,req,(secret,signal)=>worker[row.provider].send(secret,row.peer,{...item,deliveryId:id},signal,
          async()=>{await recheck();signal.throwIfAborted();dispatched=true}))
        if(typeof external!=='string'||!external.trim())fail('channel_receipt_missing')
        const result={id,status:'sent',externalMsgId:external}
        receipt(row,id,'sent',summary,external)
        auditOutbound.mirrorDecision(s,id,'finish',result)
        results.push(result)
      }catch(e){
        const error=e.code==='confirmation_conflict'?'channel_already_decided':reason(e)
        const status=dispatched&&!['channel_send_failed','channel_upload_failed'].includes(error)?'unknown':'failed'
        const result={id,status,error}
        if(claimed&&!shutdown.signal.aborted){
          receipt(row,id,status,{...summary,error})
          auditOutbound.mirrorDecision(s,id,'fail',result)
        }
        results.push(result)
      }
    }
    return {results}
  }
  async function inbox(input,owner,req){
    const row=account(input.accountId,owner)
    const s=await scope(req,input.threadId,input.caseId)
    if(row.threadBinding!==s.threadId||row.caseId!==s.caseId)fail('channel_scope_denied',403)
    if(!worker[row.provider]?.receive)fail('channel_inbound_unavailable')
    if(pending.has(row.id))fail('channel_busy',409)
    pending.set(row.id,true)
    try{
      const {events,cursor}=await operation(row,req,(secret,signal)=>worker[row.provider].receive(secret,row.peer,signal,row.cursor))
      await scope(req,s.threadId,s.caseId)
      if(await authorized(req,true)!==owner)fail('channel_unauthorized',403)
      assertReady(row)
      let received=0
      for(const event of events){
        if(!event.id||!event.author)continue
        const summary={author:event.author,kind:event.kind,replyTo:event.replyTo,file:event.file,text:String(event.text||'').slice(0,500),truncated:event.text?.length>500}
        received+=Number(run("INSERT OR IGNORE INTO channel_messages VALUES(?,?,'inbox',?,?,?,?,'candidate',?)",
          randomUUID(),row.id,String(event.id),s.threadId,s.caseId,JSON.stringify(summary),now()).changes)
      }
      run('UPDATE channel_accounts SET cursor=? WHERE id=?',cursor||'',row.id)
      return {received}
    }finally{pending.delete(row.id)}
  }
  async function handle(path,input,req){
    if(shutdown.signal.aborted)fail('channel_closed',503)
    const owner=await authorized(req,req.method==='POST')
    if(path==='accounts'){
      const accounts=all("SELECT id,provider,label,status,sourceVersion,createdAt,threadBinding,caseId,peer FROM channel_accounts WHERE owner=? AND credentialsRef<>'' ORDER BY createdAt DESC",owner)
      return {accounts}
    }
    if(path.startsWith('install/'))return install(path.slice(8),input,owner,req)
    if(path==='enable'||path==='disable')return binding(path,input,owner,req)
    if(path==='mirror')return mirror(input,owner,req)
    if(path==='decide')return decide(input,owner,req)
    if(path==='receive')return inbox(input,owner,req)
    if(path==='messages'){
      const s=await scope(req,input.threadId,input.caseId)
      const row=account(input.accountId,owner)
      if(row.threadBinding!==s.threadId||row.caseId!==s.caseId)fail('channel_scope_denied',403)
      assertReady(row)
      const messages=all('SELECT * FROM channel_messages WHERE accountId=? AND threadId=? AND caseId=? ORDER BY rowid DESC LIMIT 200',
        row.id,s.threadId,s.caseId).map(({summaryJson,...m})=>{
          let summary=JSON.parse(summaryJson)
          if(m.status==='pending'){
            const card=auditOutbound.mirrorDecision(s,m.id)
            if(card.payload.version!==row.sourceVersion||now()>=card.expiresAt)m.status='expired'
            else if(card.state!=='pending')m.status=card.state
          }
          return {...m,summary}
        })
      const files=attachments(s).map(({selectionId,title,revision})=>({selectionId,title,revision}))
      const texts=chat(s).slice(-30).map(i=>({messageId:i.id,title:i.kind+' · '+i.text.slice(0,90)}))
      return {messages,files,texts}
    }
    fail('channel_action_unavailable')
  }
  return {handle,close(){
    shutdown.abort()
    for(const job of jobs.values())end(job,'cancelled')
    close()
  }}
}

export function mountChannelRoutes(ctx,{service,apiRoute,json}){
  for(const path of ['accounts','messages','install/qr','install/poll','install/cancel','enable','disable','receive','mirror','decide']){
    apiRoute('/channels/'+path,['accounts','messages'].includes(path)?['GET','HEAD']:['POST'],async request=>{
      try{
        const origin=request.headers.get('origin')
        if(origin&&origin!==new URL(request.url).origin)fail('channel_origin_denied',403)
        const data=await service.handle(path,request.method==='POST'?await request.json():Object.fromEntries(new URL(request.url).searchParams),request)
        return json({ok:true,...data})
      }catch(error){return json({ok:false,error:reason(error)},error.workspaceStatus||error.status||400)}
    })
  }
  ctx.effect(()=>()=>service.close())
}
