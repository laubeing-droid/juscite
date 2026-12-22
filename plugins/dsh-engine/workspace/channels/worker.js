import {createCipheriv,createHash,randomBytes} from 'node:crypto'
import {createFeishuAdapter} from './feishu.js'

const weixin='https://ilinkai.weixin.qq.com'
const headers={'iLink-App-Id':'bot','iLink-App-ClientVersion':String(0x010000)}
const tenantHost=host=>/^(?:[a-z0-9-]+\.)*ilinkai\.weixin\.qq\.com$/.test(host)

export function createChannelWorker({assertOutbound,fetchImpl=fetch}){
  async function call(url,{json,...init},permitError=false){
    init.signal.throwIfAborted()
    assertOutbound(new URL(url).hostname)
    if(json){
      init.body=JSON.stringify(json)
      init.headers={...init.headers,'Content-Type':'application/json'}
    }
    const response=await fetchImpl(url,{...init,redirect:'error'})
    if(!response.ok&&!(permitError&&response.status===400))throw Error('channel_provider_http_'+response.status)
    const value=await response.json()
    if(!value||typeof value!=='object')throw Error('channel_protocol_error')
    return value
  }
  const base_info={channel_version:'1.0.0',bot_agent:'Juscite'}
  function ilinkHeaders(secret){
    return {...headers,AuthorizationType:'ilink_bot_token',Authorization:'Bearer '+secret.token,
      'X-WECHAT-UIN':Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64')}
  }
  function check(data){
    if(data.errcode===-14||data.ret===-14)throw Error('channel_token_expired')
    if(data.ret!==0||data.errcode)throw Error(data.ret||data.errcode?'channel_send_failed':'channel_receipt_missing')
  }
  async function fileItem(secret,peer,item,signal,recheck) {
    if(!item.bytes?.length||item.bytes.length>50*1024*1024)throw Error('channel_file_size')
    const key=randomBytes(16),filekey=randomBytes(16).toString('hex')
    const cipher=createCipheriv('aes-128-ecb',key,null)
    const encrypted=Buffer.concat([cipher.update(item.bytes),cipher.final()])
    const name=String(item.title).split(/[\\/]/).pop().replace(/[\x00-\x1f]/g,'').trim()
    if(!name||name==='.'||name==='..')throw Error('channel_filename_invalid')
    await recheck(false)
    const upload=await call(secret.host+'/ilink/bot/getuploadurl',{method:'POST',headers:ilinkHeaders(secret),signal,
      json:{base_info,filekey,media_type:3,to_user_id:peer,rawsize:item.bytes.length,
        rawfilemd5:createHash('md5').update(item.bytes).digest('hex'),filesize:encrypted.length,no_need_thumb:true,aeskey:key.toString('hex')}})
    if(upload.errcode===-14||upload.ret===-14)throw Error('channel_token_expired')
    if(upload.ret||upload.errcode||!upload.upload_full_url&&!upload.upload_param)throw Error('channel_upload_failed')
    const target=new URL(upload.upload_full_url||'https://novac2c.cdn.weixin.qq.com/c2c/upload?'+
      new URLSearchParams({encrypted_query_param:upload.upload_param,filekey}))
    if(target.protocol!=='https:'||target.username||target.password||target.port||
      !/^(?:[a-z0-9-]+\.)*cdn\.weixin\.qq\.com$/i.test(target.hostname))throw Error('channel_host_rejected')
    await recheck(false)
    assertOutbound(target.hostname)
    const response=await fetchImpl(target.href,{method:'POST',body:encrypted,headers:{'content-type':'application/octet-stream'},signal,redirect:'error'})
    const param=response.headers.get('x-encrypted-param')
    await response.body?.cancel()
    if(!response.ok||!param)throw Error('channel_upload_failed')
    return {type:4,file_item:{file_name:name,len:String(item.bytes.length),media:{
      encrypt_query_param:param,aes_key:Buffer.from(key.toString('hex')).toString('base64'),encrypt_type:1}}}
  }
  async function qqAuth(secret,signal){
    const value=await call('https://bots.qq.com/app/getAppAccessToken',{method:'POST',signal,
      json:{appId:secret.appId,clientSecret:secret.appSecret}})
    if(typeof value.access_token!=='string'||!value.access_token)throw Error('channel_auth_failed')
    return value.access_token
  }
  return {
    feishu:createFeishuAdapter(call),
    qq:{
      async begin(input,signal){
        if(!/^\d{4,32}$/.test(input.appId)||typeof input.appSecret!=='string'||!input.appSecret.trim())throw Error('channel_credentials_required')
        const secret={appId:input.appId,appSecret:input.appSecret}
        await qqAuth(secret,signal)
        return {secret}
      },
      async send(secret,peer,item,signal,recheck){
        if(item.bytes)throw Error('channel_text_only')
        const token=await qqAuth(secret,signal)
        await recheck()
        const result=await call('https://api.sgroup.qq.com/v2/users/'+encodeURIComponent(peer)+'/messages',{method:'POST',signal,
          headers:{Authorization:'QQBot '+token,'X-Union-Appid':secret.appId},json:{msg_type:0,content:item.text}})
        if(!result.id)throw Error('channel_send_failed')
        return String(result.id)
      }
    },
    weixin:{
      async begin(input,signal){
        const data=await call(weixin+'/ilink/bot/get_bot_qrcode?bot_type=3',{method:'POST',headers,signal,json:{local_token_list:[]}})
        if(!data.qrcode||typeof data.qrcode_img_content!=='string'||!data.qrcode_img_content)throw Error('channel_qr_unavailable')
        return {code:data.qrcode,url:data.qrcode_img_content,expireIn:data.expire_time||180,interval:3,host:weixin}
      },
      async poll(job,signal,pin){
        const q=new URLSearchParams({qrcode:job.code})
        if(pin){
          if(!/^\d{4,10}$/.test(pin))throw Error('channel_pin_invalid')
          q.set('verify_code',pin)
        }
        const data=await call(job.host+'/ilink/bot/get_qrcode_status?'+q,{headers,signal})
        if(data.status==='expired')throw Error('channel_expired')
        if(data.status==='scaned_but_redirect'){
          if(!tenantHost(data.redirect_host))throw Error('channel_host_rejected')
          job.host='https://'+data.redirect_host
        }
        job.needsPin=String(data.status).includes('need_verifycode')
        if(job.needsPin||['wait','scaned','scaned_but_redirect'].includes(data.status))return null
        if(data.status!=='confirmed'||!data.bot_token||!data.ilink_bot_id||!data.ilink_user_id)throw Error('channel_registration_denied')
        if(data.baseurl&&!URL.canParse(data.baseurl))throw Error('channel_host_rejected')
        const url=new URL(data.baseurl||weixin)
        if(url.protocol!=='https:'||url.port||url.username||url.password||!tenantHost(url.hostname))throw Error('channel_host_rejected')
        return {token:data.bot_token,account:data.ilink_bot_id,peer:data.ilink_user_id,host:url.origin}
      },
      async send(secret,peer,item,signal,recheck){
        if(secret.peer!==peer)throw Error('channel_binding_changed')
        const entry=item.bytes?await fileItem(secret,peer,item,signal,recheck):{type:1,text_item:{text:item.text}}
        const msg={from_user_id:'',to_user_id:peer,client_id:item.deliveryId,message_type:2,message_state:2,
          item_list:[entry],...(item.context?{context_token:item.context}:{})}
        await recheck()
        const result=await call(secret.host+'/ilink/bot/sendmessage',{method:'POST',signal,
          headers:ilinkHeaders(secret),json:{msg,base_info}})
        check(result)
        return result.message_id?String(result.message_id):'accepted:'+item.deliveryId
      },
      async receive(secret,peer,signal,cursor){
        if(secret.peer!==peer)throw Error('channel_binding_changed')
        const data=await call(secret.host+'/ilink/bot/getupdates',{method:'POST',signal,
          headers:ilinkHeaders(secret),json:{get_updates_buf:cursor||'',base_info}})
        if(data.errcode===-14||data.ret===-14)throw Error('channel_token_expired')
        if(data.ret!==0||data.errcode||!Array.isArray(data.msgs))throw Error('channel_receive_failed')
        const events=[]
        for(const msg of data.msgs){
          if(msg.from_user_id!==peer||msg.group_id||msg.room_id||msg.message_type!==1||!msg.message_id||!Array.isArray(msg.item_list))continue
          events.push({id:String(msg.message_id),author:peer,kind:'weixin',replyTo:msg.ref_msg?.message_id,
            context:msg.context_token,attachments:msg.item_list.filter(item=>!item.text_item).map(item=>({
              kind:item.type,name:item.file_item?.file_name,size:item.file_item?.len
            })),
            text:msg.item_list.map(i=>i.text_item?.text).filter(Boolean).join('\n'),
            file:msg.item_list.find(i=>i.file_item)?.file_item.file_name})
        }
        return {events,cursor:data.get_updates_buf||cursor||''}
      }
    },
    // P12-W81（A1048/A1049）：QQ 独立 SDK 与元宝账号（一账号一进程，真实 Python worker 见 channels/{qqbot,yuanbao}.py）。
    qqbot:{
      async begin(input,signal){
        if(!/^\d{4,32}$/.test(String(input.appId||''))||typeof input.appSecret!=='string'||!input.appSecret.trim())throw Error('channel_credentials_required')
        const secret={appId:String(input.appId),appSecret:input.appSecret,mode:'qqbot_sdk'}
        await qqAuth(secret,signal)
        return {secret}
      },
      async send(secret,peer,item,signal,recheck){
        if(item.bytes)throw Error('channel_text_only')
        const token=await qqAuth(secret,signal)
        await recheck()
        const result=await call('https://api.sgroup.qq.com/v2/users/'+encodeURIComponent(peer)+'/messages',{method:'POST',signal,
          headers:{Authorization:'QQBot '+token,'X-Union-Appid':secret.appId},json:{msg_type:0,content:item.text}})
        if(!result.id)throw Error('channel_send_failed')
        return String(result.id)
      }
    },
    yuanbao:{
      async begin(input){
        const botId=String(input.botId||input.appId||'').trim()
        const token=String(input.token||input.appSecret||'').trim()
        if(!botId||!token)throw Error('channel_credentials_required')
        return {secret:{botId,token,peer:input.peer||botId,mode:'yuanbao_auth_bind'}}
      },
      async send(){
        // 元宝真实出站须经独立账号 worker（send_ack 双重判定），此处不假发。
        throw Error('channel_yuanbao_worker_required')
      }
    }
  }
}
