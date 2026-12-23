import {readFileSync} from 'node:fs'
import {NamedApiError} from './index.js'

const templates=JSON.parse(readFileSync(new URL('./upstream/transactional-mail/compiled.json',import.meta.url)))
const error=(code,message,status=400)=>new NamedApiError(code,message,status)
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const templateList=Object.entries(templates).map(([id,{title,fields,url,revision}])=>({id,title,fields,url,revision,referenceOnly:id==='waiting_list_join'}))
export function renderMailTemplate(id,context={}) {
  if(!Object.hasOwn(templates,id))throw error('mail_template_invalid','邮件模板不存在')
  const {title,fields,url,html,revision}=templates[id]
  const target=url?context[url]:''
  if(url&&(!URL.canParse(target)||new URL(target).protocol!=='https:'||new URL(target).username||new URL(target).password))
    throw error('template_link_invalid','请提供已有授权的 HTTPS 链接')
  const values=fields.map(k=>context[k]).filter(v=>typeof v==='string'&&v.trim())
  if(context.expires_at)values.push('有效期至 '+context.expires_at)
  return {subject:title,text:[title,...values,target].filter(Boolean).join('\n'),html:html.replace(/\{\{(body|url)\}\}/g,
    (_,key)=>key==='url'?escape(target):values.map(escape).join('<br/>')),template_revision:revision}
}

const graph='https://graph.microsoft.com/v1.0'
const encode=encodeURIComponent
const check=async response=>{
  if(response.status===429)throw error('graph_throttled','Graph 请求受限，请等待 '+(Number(response.headers.get('retry-after'))||60)+' 秒',429)
  if(response.status===401)throw error('graph_unauthorized','Graph 认证失效，请重新登录',401)
  if(!response.ok)throw error('graph_rejected','Graph 拒绝请求 HTTP '+response.status,502)
  return response
}
export function createGraphClient(account,secret,http) {
  const root=graph+'/users/'+encode(account.graph_user)
  let token,expires=0
  async function request(url,init={}) {
    const target=new URL(url)
    if(target.origin!=='https://graph.microsoft.com'||!target.href.startsWith(root+'/'))throw error('graph_cursor_invalid','Graph 分页地址不属于当前账号')
    if(!token||Date.now()>=expires){
      const body=new URLSearchParams({client_id:account.graph_client_id,client_secret:secret,grant_type:'client_credentials',scope:'https://graph.microsoft.com/.default'})
      const response=await check(await http('https://login.microsoftonline.com/'+encode(account.graph_tenant)+'/oauth2/v2.0/token',{method:'POST',body:body.toString(),headers:{'content-type':'application/x-www-form-urlencoded'}}))
      const result=await response.json()
      token=result.access_token
      if(!token)throw error('graph_unauthorized','Graph 未签发访问令牌',401)
      expires=Date.now()+Math.max(0,Number(result.expires_in||0)-60)*1000
    }
    const response=await http(target.href,{...init,headers:{...init.headers,authorization:'Bearer '+token}})
    if(response.status===401)token=null
    return response
  }
  async function page(path,{cursor,limit=10,onPage}={}) {
    const items=[]
    let next=cursor||root+path
    for(let n=0;n<Math.min(100,Math.max(1,Number(limit)||1))&&next;n++){
      try {
        if(new URL(next).pathname!==new URL(root+path).pathname)throw error('graph_cursor_invalid','分页文件夹不匹配')
        const payload=await (await check(await request(next))).json()
        if(!Array.isArray(payload.value))throw error('graph_incomplete','Graph 返回内容不完整')
        if(onPage)await onPage(payload.value)
        items.push(...payload.value)
        next=payload['@odata.nextLink']||null
      }catch(e){
        if(!items.length)throw e
        return {items,cursor:next,partial:true,code:e.code||'graph_incomplete',error:e instanceof NamedApiError?e.message:'Graph 下页未读取'}
      }
    }
    return {items,cursor:next,partial:!!next}
  }
  return {
    listFolders:options=>page('/mailFolders',options),
    listMessages:(folder,options)=>page('/mailFolders/'+encode(folder)+'/messages',options),
    async readRaw(id) {
      const res=await check(await request(root+'/messages/'+encode(id)+'/$value'))
      return Buffer.from(await res.arrayBuffer())
    },
    async send(message) {
      return request(root+'/sendMail',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message}),attempt:true})
    },
  }
}

export async function sendHttpMail(account,password,draft,addresses,http) {
  const headers={'content-type':'application/json',authorization:'Bearer '+password}
  const attachments=draft.attachments||[]
  let response
  if(account.transport==='graph'){
    const asGraph=list=>list.map(address=>({emailAddress:{address}}))
    response=await createGraphClient(account,password,http).send({
      subject:draft.subject,body:{contentType:draft.html?'HTML':'Text',content:draft.html||draft.text},
      toRecipients:asGraph(addresses.to),ccRecipients:asGraph(addresses.cc),bccRecipients:asGraph(addresses.bcc),replyTo:asGraph(addresses.reply_to),
      attachments:attachments.map(a=>({'@odata.type':'#microsoft.graph.fileAttachment',name:a.name,contentBytes:a.base64,contentType:a.content_type})),
    })
  } else if(account.transport==='sendgrid'){
    const personal={},asGrid=email=>({email})
    for(const k of ['to','cc','bcc'])if(addresses[k].length)personal[k]=addresses[k].map(asGrid)
    const payload={personalizations:[personal],from:asGrid(draft.from),subject:draft.subject,content:[{type:'text/plain',value:draft.text}]}
    if(addresses.reply_to.length)payload.reply_to_list=addresses.reply_to.map(asGrid)
    if(draft.html)payload.content.push({type:'text/html',value:draft.html})
    if(attachments.length)payload.attachments=attachments.map(a=>({filename:a.name,content:a.base64,type:a.content_type}))
    response=await http('https://api.sendgrid.com/v3/mail/send',{method:'POST',headers,body:JSON.stringify(payload),attempt:true})
  } else if(account.transport==='mailgun'){
    const form=new FormData()
    for(const k of ['from','subject','text','html'])if(draft[k])form.set(k,draft[k])
    for(const k of ['to','cc','bcc'])for(const value of addresses[k])form.append(k,value)
    if(addresses.reply_to.length)form.set('h:Reply-To',addresses.reply_to.join(', '))
    for(const a of attachments)form.append('attachment',new Blob([Buffer.from(a.base64,'base64')],{type:a.content_type}),a.name)
    response=await http('https://api.mailgun.net/v3/'+encode(draft.from.split('@')[1])+'/messages',
      {method:'POST',headers:{authorization:'Basic '+Buffer.from('api:'+password).toString('base64')},body:form,attempt:true})
  } else throw error('mail_transport_invalid','未配置发信渠道')
  const ok=account.transport==='mailgun'?response.status===200&&!!(await response.json()).id:response.status===202
  if(!ok)return {ok:false,code:account.transport==='graph'&&response.status===401?'graph_unauthorized':'provider_rejected',delivery_unknown:response.status>=500||response.ok}
  return {ok:true,result:{accepted:[...addresses.to,...addresses.cc,...addresses.bcc],rejected:[],provider_accepted:true}}
}
