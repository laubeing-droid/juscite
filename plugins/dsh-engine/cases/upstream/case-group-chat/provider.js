export const platforms=['wecom','dingtalk','feishu','telegram']
export const chatName=record=>[record.title||record.name,record.stage,record.case_type].filter(Boolean).join(' · ').slice(0,60)
export async function chatProvider({provider,token,target,threadId,owner,members,name,robotCode},http,action,input){
  const tg=provider==='telegram',wx=provider==='wecom',fs=provider==='feishu'
  const headers=tg||wx?{}:fs?{authorization:'Bearer '+token}:{'x-acs-dingtalk-access-token':token}
  const feishu='https://open.feishu.cn/open-apis/im/v1/',wecom='https://qyapi.weixin.qq.com/cgi-bin/',ding='https://api.dingtalk.com/v1.0/'
  const telegram='https://api.telegram.org/bot'+token+'/',query='?access_token='+encodeURIComponent(token)
  if(!platforms.includes(provider)||!token||tg&&!/^[0-9]+:[\w-]+$/.test(token))return {status:'failed',code:'connection_required'}
  async function post(url,body,extra=headers){
    const form=body instanceof FormData
    const res=await http(url,{method:'POST',headers:form?extra:{...extra,'content-type':'application/json'},body:form?body:JSON.stringify(body)})
    if(res.status===403)return {status:'failed',code:'permission_denied'}
    if(res.status>=500)return {status:'unknown',code:'provider_uncertain'}
    let data
    try{data=await res.json()}catch{return {status:'unknown',code:'empty_response'}}
    const missing=tg&&res.status===400&&/chat not found|topic not found|message thread not found/i.test(data.description)
      ||fs&&data.code===230002||!wx&&!fs&&!tg&&['invalidParameter.chatId','invalidChatId'].includes(data.code)
      ||wx&&data.errcode===86215
    if(missing)return {status:'failed',code:'target_missing'}
    if(!res.ok||!data||(tg?data.ok!==true:wx?data.errcode!==0:fs?data.code!==0:data.errcode!==undefined&&data.errcode!==0||data.code&&data.code!==0))
      return {status:'failed',code:'provider_rejected'}
    return {data:tg?data.result:fs?data.data:data}
  }
  const receipt=(response,id)=>response.status?response:id?{status:'success',id:String(id)}:{status:'unknown',code:'missing_receipt'}
  if(action==='create'){
    const r=tg?await post(telegram+'createForumTopic',{chat_id:target,name}):
      wx?await post(wecom+'appchat/create'+query,{name,owner,userlist:members}):
      fs?await post(feishu+'chats?user_id_type=open_id',{name,owner_id:owner,user_id_list:members}):
      await post(ding+'chat/groups',{title:name,ownerUserId:owner,userIdlist:members})
    return receipt(r,tg?r.data?.message_thread_id:wx?r.data?.chatid:fs?r.data?.chat_id:r.data?.openConversationId||r.data?.chatId)
  }
  const file=action==='file'
  if(tg){
    const body=new FormData()
    body.set('chat_id',target)
    if(threadId)body.set('message_thread_id',String(threadId))
    if(file)body.set('document',new Blob([Buffer.from(input.base64,'base64')]),input.name)
    else body.set('text',input)
    const r=await post(telegram+(file?'sendDocument':'sendMessage'),body)
    return receipt(r,r.data?.message_id)
  }
  let media
  if(file){
    const form=new FormData()
    if(fs){form.set('file_type','stream');form.set('file_name',input.name)}
    form.set(fs?'file':'media',new Blob([Buffer.from(input.base64,'base64')]),input.name)
    const upload=await post(fs?feishu+'files':(wx?wecom:'https://oapi.dingtalk.com/')+'media/upload'+query+'&type=file',form,fs?headers:{})
    if(upload.status)return upload
    media=fs?upload.data?.file_key:upload.data?.media_id
    if(!media)return {status:'failed',code:'missing_media'}
  }
  if(fs){
    const r=await post(feishu+'messages?receive_id_type=chat_id',{receive_id:target,msg_type:file?'file':'text',
      content:JSON.stringify(file?{file_key:media}:{text:input})})
    return receipt(r,r.data?.message_id)
  }
  if(wx){
    const r=await post(wecom+'appchat/send'+query,{chatid:target,...(file?{msgtype:'file',file:{media_id:media}}:{msgtype:'text',text:{content:input}})})
    return receipt(r,r.data?.msgid||r.data?.errmsg==='ok'&&('accepted:'+target))
  }
  const r=file?await post(ding+'chat/fileMessages',{chatId:target,mediaId:media,fileName:input.name}):
    await post(ding+'robot/groupMessages/send',{openConversationId:target,robotCode,msgKey:'sampleText',msgParam:JSON.stringify({content:input})})
  return receipt(r,r.data?.processQueryKey||r.data?.messageId||r.data?.taskId)
}
