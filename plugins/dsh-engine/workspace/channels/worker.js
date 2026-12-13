import {randomBytes} from 'node:crypto'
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
        if(data.status==='scaned_but_redirect'&&tenantHost(data.redirect_host))job.host='https://'+data.redirect_host
        job.needsPin=String(data.status).includes('need_verifycode')
        if(job.needsPin||['wait','scaned','scaned_but_redirect'].includes(data.status))return null
        if(data.status!=='confirmed'||!data.bot_token||!data.ilink_bot_id||!data.ilink_user_id)throw Error('channel_registration_denied')
        const url=new URL(data.baseurl||weixin)
        if(url.protocol!=='https:'||url.port||!tenantHost(url.hostname))throw Error('channel_host_rejected')
        return {token:data.bot_token,account:data.ilink_bot_id,peer:data.ilink_user_id,host:url.origin}
      },
      async receive(secret,peer,signal,cursor){
        if(secret.peer!==peer)throw Error('channel_binding_changed')
        const data=await call(secret.host+'/ilink/bot/getupdates',{method:'POST',signal,
          headers:{...headers,AuthorizationType:'ilink_bot_token',Authorization:'Bearer '+secret.token,
            'X-WECHAT-UIN':Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64')},
          json:{get_updates_buf:cursor||'',base_info:{channel_version:'1.0.0',bot_agent:'Juscite'}}})
        if(data.ret!==0||data.errcode||!Array.isArray(data.msgs))throw Error('channel_receive_failed')
        const events=[]
        for(const msg of data.msgs){
          if(msg.from_user_id!==peer||msg.message_type!==1||!msg.message_id||!Array.isArray(msg.item_list))continue
          events.push({id:String(msg.message_id),author:peer,kind:'weixin',replyTo:msg.ref_msg?.message_id,
            text:msg.item_list.map(i=>i.text_item?.text).filter(Boolean).join('\n'),
            file:msg.item_list.find(i=>i.file_item)?.file_item.file_name})
        }
        return {events,cursor:data.get_updates_buf||cursor||''}
      }
    }
  }
}
