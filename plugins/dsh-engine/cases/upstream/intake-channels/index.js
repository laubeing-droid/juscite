import {createHmac,createPublicKey,randomUUID,timingSafeEqual,verify} from 'node:crypto'
import {fail,transaction,scopeFor} from '../../intake-requests.js'
import {manager} from '../../communication.js'

export function equal(a,b){
  if(typeof a!=='string'||!a||typeof b!=='string')return false
  const x=Buffer.from(a),y=Buffer.from(b)
  return x.length===y.length&&timingSafeEqual(x,y)
}
const hmac=(key,data)=>createHmac('sha256',key).update(data).digest('hex')
const checkTime=(stamp,time)=>{
  if(!/^\d{10}$/.test(stamp)||Math.abs(Number(stamp)*1000-time)>300000)fail('签名时间已过期',403)
}
export function verifyGateway(url,headers,raw,key,now){
  const stamp=headers.get('x-juscite-timestamp')
  checkTime(stamp,now)
  if(!key||!equal(hmac(key,Buffer.concat([Buffer.from(stamp+'\n'+url+'\n'),raw])),headers.get('x-juscite-signature')))fail('网关验签失败',403)
}
export function verifySlack(headers,raw,key,now){
  const stamp=headers.get('x-slack-request-timestamp')
  checkTime(stamp,now)
  if(!equal('v0='+hmac(key,Buffer.concat([Buffer.from('v0:'+stamp+':'),raw])),headers.get('x-slack-signature')))fail('Slack 验签失败',403)
}
export function verifyTeams(authorization,body,keys,config,now){
  const [a,b,c,extra]=authorization?.match(/^Bearer ([\w.-]+)$/)?.[1].split('.')||[]
  if(!c||extra!==undefined)fail('Teams 凭据缺失',403)
  const head=JSON.parse(Buffer.from(a,'base64url')),payload=JSON.parse(Buffer.from(b,'base64url'))
  const key=keys.find(k=>k.kid===head.kid&&k.kty==='RSA'&&(!k.endorsements||k.endorsements.includes('msteams')))
  if(head.alg!=='RS256'||!key||!verify('RSA-SHA256',Buffer.from(a+'.'+b),createPublicKey({key,format:'jwk'}),Buffer.from(c,'base64url'))
    ||payload.iss!=='https://api.botframework.com'||!config.audience||payload.aud!==config.audience
    ||!Number.isFinite(payload.exp)||payload.exp*1000<=now||!Number.isFinite(payload.nbf)||payload.nbf*1000>now
    ||!config.tenant||body.channelData?.tenant?.id!==config.tenant||body.channelId!=='msteams'
    ||!body.serviceUrl||payload.serviceurl!==body.serviceUrl)fail('Teams 身份校验失败',403)
}
const root={gmail:'https://gmail.googleapis.com/gmail/v1/users/me',graph:'https://graph.microsoft.com/v1.0/me'}
const enc=encodeURIComponent
const headersOf=items=>Object.fromEntries((items||[]).map(h=>[h.name.toLowerCase(),h.value]))
const safeName=s=>String(s||'attachment').split(/[\\/]/).at(-1).replace(/[\x00-\x1f]/g,'').slice(0,200)
async function readLimited(response){
  if(!response.ok)throw Object.assign(Error('channel_http'),{status:response.status})
  const parts=[]
  let total=0
  for await(const bytes of response.body){
    if((total+=bytes.length)>16*1024*1024)fail('渠道原件超过 16 MiB',413)
    parts.push(bytes)
  }
  return Buffer.concat(parts)
}
export function createChannels({db,requests,http,key,now=Date.now,mail,gateway=process.env.JUSCITE_INTAKE_GATEWAY,afterInsert}){
  db.exec(`CREATE TABLE IF NOT EXISTS intake_channels(
    id TEXT PRIMARY KEY,scope TEXT,kind TEXT,config TEXT,enabled INTEGER,cursor TEXT,revision INTEGER,status TEXT,updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS intake_inbound(channel TEXT,message_id TEXT,thread_key TEXT,payload TEXT,status TEXT,
      request_id TEXT,created_at INTEGER,PRIMARY KEY(channel,message_id));
    CREATE TABLE IF NOT EXISTS intake_gateway_receipts(channel TEXT,signature TEXT,created_at INTEGER,PRIMARY KEY(channel,signature));`)
  const running=new Map()
  const origin=gateway&&/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(gateway)?gateway:''
  const callback=id=>origin&&origin+'/share/intake/'+id
  const get=(id,scope)=>{
    const c=db.prepare('SELECT * FROM intake_channels WHERE id=?').get(id)
    if(!c||scope!==undefined&&scope!==c.scope)fail('渠道不存在',404)
    return {...c,config:JSON.parse(c.config)}
  }
  const live=c=>{
    const row=get(c.id,c.scope)
    if(!row.enabled||row.revision!==c.revision)fail('渠道已停用或版本已变',409)
  }
  const secretName=id=>'intake.channel.'+id
  const secrets=async c=>JSON.parse(await key('get',secretName(c.id))||'{}')
  async function configure(scope,q){
    if(q.id){
      const c=get(q.id,scope)
      running.get(c.id)?.abort()
      db.prepare("UPDATE intake_channels SET enabled=0,status='disabled',revision=revision+1 WHERE id=?").run(c.id)
      await key('delete',secretName(c.id))
      return {disabled:true}
    }
    if(!['imap','graph','gmail','slack','teams','sms','whatsapp'].includes(q.kind))fail('不支持的渠道')
    const id=randomUUID(),kind=q.kind
    if(kind==='imap'&&!mail.intakeMailAccounts().some(m=>m.id===q.accountId))fail('需要已验证的 IMAP 账号')
    if(kind!=='imap'&&!q.secret)fail('缺少凭据')
    if(['sms','whatsapp'].includes(kind)&&(!q.accountSid||!q.number||!q.formId))fail('须指定号码、AccountSid 与表单')
    if(kind==='teams'&&(!q.audience||!q.tenant))fail('缺少 Teams 应用或租户')
    if(['gmail','graph','slack','teams'].includes(kind)&&!q.self)fail('请填写自身地址或机器人 ID')
    const config={self:q.self,number:q.number,accountSid:q.accountSid,formId:q.formId,accountId:q.accountId,tenant:q.tenant,audience:q.audience,
      teamId:q.teamId,record:q.record===true,clarify:q.clarify===true,rules:Array.isArray(q.rules)?q.rules.filter(s=>typeof s==='string'):[]}
    const status=origin&&q.gatewayKey||['imap','graph','gmail'].includes(kind)?'untested':'gateway_unavailable'
    if(kind!=='imap')await key('set',secretName(id),JSON.stringify({token:q.secret,clientState:q.clientState,gatewayKey:q.gatewayKey,botToken:q.botToken}))
    try{db.prepare("INSERT INTO intake_channels VALUES(?,?,?,?,1,'',1,?,?)").run(id,scope,kind,JSON.stringify(config),status,now())}
    catch(e){if(!db.prepare('SELECT 1 FROM intake_channels WHERE id=?').get(id))await key('delete',secretName(id));throw e}
    return {id,status,callback:callback(id)}
  }
  function list(scope){
    return db.prepare('SELECT id FROM intake_channels WHERE scope=?').all(scope).map(({id})=>({...get(id,scope),cursor:undefined,callback:callback(id),
      pending:db.prepare("SELECT message_id,status FROM intake_inbound WHERE channel=? AND status='pending'").all(id)}))
  }
  async function request(c,url,token,raw=false){
    live(c)
    const u=new URL(url)
    const allowed={graph:['graph.microsoft.com'],gmail:['gmail.googleapis.com'],teams:['login.botframework.com','graph.microsoft.com'],slack:['files.slack.com'],sms:['api.twilio.com'],whatsapp:['api.twilio.com']}
    if(u.protocol!=='https:'||u.port||u.username||u.password||!allowed[c.kind]?.includes(u.hostname))fail('渠道端点未获允许',403)
    const headers=token?{Authorization:token}:{}
    const bytes=await readLimited(await http(u.href,{headers,signal:running.get(c.id)?.signal}))
    live(c)
    return raw?bytes:JSON.parse(bytes)
  }
  function accept(c,m){
    live(c)
    if(!m.messageId||!m.threadKey||!m.sender)fail('缺少原消息标识')
    if(m.automatic||m.sender.toLowerCase()===c.config.self?.toLowerCase())return {ignored:true}
    const payload=transaction(db,()=>{
      const old=db.prepare('SELECT * FROM intake_inbound WHERE channel=? AND message_id=?').get(c.id,m.messageId)
      if(old)return old.status==='pending'?JSON.parse(old.payload):null
      const attachments=(m.attachments||[]).map((item,i)=>{
        const resource=JSON.stringify([c.id,m.messageId,i]),id=randomUUID()
        if(!item.bytes?.length||item.bytes.length>16*1024*1024)fail('附件不可用',413)
        db.prepare('INSERT INTO intake_originals VALUES(?,?,?,?,?,?,1)').run(id,c.scope,resource,safeName(item.name),item.mime||'application/octet-stream',item.bytes)
        return {id,revision:1,name:safeName(item.name)}
      })
      const data={...m,attachments,channel:c.id}
      db.prepare("INSERT INTO intake_inbound VALUES(?,?,?,?,'pending',NULL,?)").run(c.id,m.messageId,m.threadKey,JSON.stringify(data),now())
      return data
    })
    if(!payload)return {duplicate:true}
    afterInsert?.()
    if(!c.config.record)return {pending:true}
    return record(c,payload)
  }
  function record(c,payload){
    live(c)
    const {id}=requests.inbox(c.scope,payload)
    db.prepare("UPDATE intake_inbound SET status='recorded',request_id=? WHERE channel=? AND message_id=?").run(id,c.id,payload.messageId)
    return {requestId:id}
  }
  function retry(scope,id,messageId){
    const c=get(id,scope)
    const row=db.prepare("SELECT * FROM intake_inbound WHERE channel=? AND message_id=? AND status='pending'").get(id,messageId)
    if(!row)fail('没有待处理的消息',404)
    return record(c,JSON.parse(row.payload))
  }
  async function receiveMail(c,item,token){
    const base=root[c.kind]+'/messages/'+enc(item.id)
    if(c.kind==='graph'){
      if(item['@removed']||item.isDraft)return
      const head=headersOf(item.internetMessageHeaders)
      const attachments=[]
      if(item.hasAttachments){
        let url=base+'/attachments'
        do{
          const page=await request(c,url,token)
          for(const f of page.value){
            if(!f.contentBytes)fail('不支持的 Graph 附件')
            attachments.push({name:f.name,mime:f.contentType,bytes:Buffer.from(f.contentBytes,'base64')})
          }
          url=page['@odata.nextLink']
        }while(url)
      }
      return accept(c,{messageId:item.internetMessageId||item.id,threadKey:item.conversationId||item.id,subject:item.subject,
        sender:item.from?.emailAddress?.address,body:item.body?.content||item.bodyPreview||'',attachments,
        automatic:!!head['auto-submitted']&&head['auto-submitted']!=='no'})
    }
    const full=await request(c,base+'?format=full',token)
    if(!full.labelIds?.includes('INBOX')||full.labelIds?.includes('SENT'))return
    const head=headersOf(full.payload.headers),attachments=[],texts=[]
    async function visit(part){
      if(part.filename){
        const b=part.body.attachmentId?await request(c,base+'/attachments/'+enc(part.body.attachmentId),token):part.body
        attachments.push({name:part.filename,mime:part.mimeType,bytes:Buffer.from(b.data,'base64url')})
      }else if(part.mimeType==='text/plain'&&part.body?.data)texts.push(Buffer.from(part.body.data,'base64url').toString())
      for(const p of part.parts||[])await visit(p)
    }
    await visit(full.payload)
    return accept(c,{messageId:full.id,threadKey:full.threadId,subject:head.subject,sender:head.from?.match(/<([^>]+)>/)?.[1]||head.from,
      body:texts.join('\n')||full.snippet||'',attachments,automatic:!!head['auto-submitted']&&head['auto-submitted']!=='no'})
  }
  async function poll(scope,id){
    const c=get(id,scope)
    live(c)
    if(running.has(id))fail('渠道正在拉取',409)
    if(!['graph','gmail','imap'].includes(c.kind))fail('此渠道须等待已签名的网关事件',409)
    const ctl=new AbortController()
    running.set(id,ctl)
    const timeout=setTimeout(()=>ctl.abort(),90000)
    try{
      let cursor=c.cursor
      if(c.kind==='imap'){
        const messages=await mail.intakeBatch(c.config.accountId,JSON.parse(scope)[1])
        for(const m of messages)accept(c,m)
      }else{
        const token='Bearer '+(await secrets(c)).token
        const graph=c.kind==='graph'
        const initial=graph?root.graph+'/mailFolders/inbox/messages/delta?$select=id,from,conversationId,body,subject,hasAttachments,isDraft,internetMessageHeaders,internetMessageId':root.gmail+'/messages?labelIds=INBOX'
        let history=!graph&&!!cursor,url=cursor?(graph?cursor:root.gmail+'/history?historyTypes=messageAdded&startHistoryId='+enc(cursor)):initial
        for(let page=0;url;page++){
          if(page>=500)fail('分页超过上限，请核对邮箱',409)
          if(!graph&&!history&&url===initial)cursor=String((await request(c,root.gmail+'/profile',token)).historyId)
          let data
          try{data=await request(c,url,token)}catch(e){
            if(c.cursor&&[404,410].includes(e.status)&&url!==initial&&(graph||history)){url=initial;history=false;continue}
            throw e
          }
          const messages=graph?data.value:history?(data.history||[]).flatMap(h=>(h.messagesAdded||[]).map(m=>m.message)):data.messages||[]
          for(const m of messages)await receiveMail(c,m,token)
          if(graph){url=data['@odata.nextLink'];if(!url)cursor=data['@odata.deltaLink']}
          else{
            if(history)cursor=data.historyId||cursor
            url=data.nextPageToken?url.split('&pageToken=')[0]+'&pageToken='+enc(data.nextPageToken):''
          }
        }
        if(!cursor||!graph&&!/^\d+$/.test(cursor)||!graph&&c.cursor&&BigInt(cursor)<BigInt(c.cursor))fail('游标异常',409)
      }
      live(c)
      if(!db.prepare("UPDATE intake_channels SET cursor=?,revision=revision+1,status='connected',updated_at=? WHERE id=? AND revision=? AND enabled=1").run(cursor,now(),id,c.revision).changes)fail('游标冲突',409)
      return {status:'connected'}
    }catch(e){
      db.prepare("UPDATE intake_channels SET status='retry' WHERE id=? AND revision=? AND enabled=1").run(id,c.revision)
      throw e
    }finally{clearTimeout(timeout);running.delete(id)}
  }
  async function gatewayEvent(id,headers,raw,sms){
    const c=get(id)
    live(c)
    if(!origin||raw.length>1048576)fail('网关未配置或请求过大',403)
    const secret=await secrets(c)
    verifyGateway(callback(id),headers,raw,secret.gatewayKey,now())
    const sig=headers.get('x-juscite-signature')
    if(db.prepare('SELECT 1 FROM intake_gateway_receipts WHERE channel=? AND signature=?').get(id,sig))fail('网关消息重放',409)
    const kind=c.kind
    let response
    if(kind==='sms'||kind==='whatsapp'){
      response=await sms(c,callback(id),headers,raw,secret.token,async url=>request(c,url,'Basic '+Buffer.from(c.config.accountSid+':'+secret.token).toString('base64'),true))
    }else{
      if(kind==='slack')verifySlack(headers,raw,secret.token,now())
      const data=JSON.parse(raw)
      if(kind==='slack'){
        if(data.type==='url_verification')return Response.json({challenge:data.challenge})
        const e=data.event
        if(!c.config.teamId||data.team_id!==c.config.teamId)fail('Slack 工作区不符',403)
        if(['message','app_mention'].includes(e?.type)&&!e.bot_id&&!e.subtype&&e.user&&e.ts&&e.channel){
          const attachments=[]
          for(const f of e.files||[]){
            if(!secret.botToken)fail('缺少附件授权')
            attachments.push({name:f.name,mime:f.mimetype,bytes:await request(c,f.url_private_download||f.url_private,'Bearer '+secret.botToken,true)})
          }
          accept(c,{threadKey:e.channel+':'+(e.thread_ts||e.ts),messageId:e.channel+':'+e.ts,body:e.text||'',sender:e.user,attachments})
        }
      }else if(kind==='teams'){
        const {keys}=await request(c,'https://login.botframework.com/v1/.well-known/keys')
        verifyTeams(headers.get('authorization'),data,keys,c.config,now())
        if(data.type==='message'&&data.from?.role!=='bot'){
          const attachments=[]
          for(const f of data.attachments||[]){
            if(f.contentType==='text/html')continue
            if(!f.contentUrl||new URL(f.contentUrl).hostname!=='graph.microsoft.com')fail('Teams 附件须使用已授权 Graph 地址')
            attachments.push({name:f.name,mime:f.contentType,bytes:await request(c,f.contentUrl,'Bearer '+secret.token,true)})
          }
          accept(c,{messageId:data.id,threadKey:data.conversation?.id,sender:data.from?.id,body:data.text||'',attachments})
        }
      }else if(kind==='graph'){
        if(!data.value?.length||!data.value.every(e=>equal(e.clientState,secret.clientState)))fail('Graph clientState 不符',403)
        await poll(c.scope,id)
      }else fail('该渠道不支持事件推送',403)
      response=Response.json({ok:true})
    }
    db.prepare('DELETE FROM intake_gateway_receipts WHERE created_at<?').run(now()-600000)
    db.prepare('INSERT OR IGNORE INTO intake_gateway_receipts VALUES(?,?,?)').run(id,sig,now())
    db.prepare("UPDATE intake_channels SET status='connected',updated_at=? WHERE id=? AND enabled=1").run(now(),id)
    return response
  }
  return {configure,list,get,accept,retry,poll,gatewayEvent,close(){for(const ctl of running.values())ctl.abort()}}
}

export function mountChannels(ctx,comms,requests,mail,sms){
  const channels=createChannels({...comms,requests,mail})
  comms.route('/intake/channels','GET',async(q,a)=>{
    const scope=await scopeFor(comms,q,a)
    return {items:channels.list(scope),accounts:mail.intakeMailAccounts(),sms:sms.history(scope)}
  })
  comms.route('/intake/channels/configure','POST',async(q,a)=>{
    manager(a)
    const scope=await scopeFor(comms,q,a,'manage')
    if(['sms','whatsapp'].includes(q.kind))sms.form(scope,q.formId,a.principalId)
    return channels.configure(scope,q)
  })
  comms.route('/intake/channels/poll','POST',async(q,a)=>{
    manager(a)
    const scope=await scopeFor(comms,q,a,'edit')
    return q.messageId?channels.retry(scope,q.id,q.messageId):channels.poll(scope,q.id)
  })
  const callback=async req=>{
    try{
      const id=new URL(req.url).pathname.split('/').at(-1)
      return await channels.gatewayEvent(id,req.headers,Buffer.from(await req.arrayBuffer()),sms.receive)
    }catch(e){return Response.json({code:'callback_denied'},{status:[400,403,404,409,413].includes(e.status)?e.status:503})}
  }
  for(const suffix of ['','/whatsapp'])comms.apiRoute('/interviews/sms/callback'+suffix,['POST'],callback)
  ctx.effect(()=>()=>channels.close())
  return channels
}
