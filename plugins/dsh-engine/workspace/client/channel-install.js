import { h, useEffect, useRef, useState, line as row, WS_ROOT } from './helpers/ui.js'
import {QRCodeSVG} from 'qrcode.react'

const label={feishu:'飞书 / Lark',weixin:'微信 iLink 机器人账号',qq:'QQ 机器人',qqbot:'QQ 独立 SDK 机器人',yuanbao:'腾讯元宝「派」'}
const states={turned:'已转回合',replaced:'已另建待核件',partial:'部分完成',ready:'已启用',disabled:'未启用',needs_reconnect:'需重新连接',starting:'正在申请二维码',waiting:'等待扫码',applying:'正在保存凭据',expired:'二维码已过期',cancelled:'已取消',error:'配对失败',unknown:'发送结果未知，请先在平台核对',pending:'待审批',candidate:'待处理来件',sent:'平台已收件',failed:'失败',rejected:'已拒绝',sending:'发送中'}
async function call(path,input){
  const res=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(WS_ROOT+'/channels/'+path,
    input?'POST':'GET',input?JSON.stringify(input):undefined)
  const data=JSON.parse(res.body)
  if(!res.ok||!data.ok)throw Error(data.error||'channel_unavailable')
  return data
}

function ChannelPairingBar({provider,choose,lark,region,app,secret,pin,busy,waiting,seconds,job,cancel,setJob,run,install,button}){
  return h('div',null,
    row(h('select',{'aria-label':'选择平台',disabled:busy,value:provider,onChange:e=>{cancel();choose(e.target.value);setJob(null)}},
      Object.entries(label).map(([key,name])=>h('option',{key,value:key},name))),
      provider==='feishu'&&h('label',null,h('input',{type:'checkbox',checked:lark,disabled:busy||waiting,onChange:e=>region(e.target.checked)}),'国际版 Lark'),
      (provider==='qq'||provider==='qqbot')&&h('label',null,'QQ 开放平台 AppID ',h('input',{ref:app,autoComplete:'off'})),
      (provider==='qq'||provider==='qqbot')&&h('label',null,'AppSecret ',h('input',{ref:secret,type:'password',autoComplete:'new-password'})),
      provider==='yuanbao'&&h('label',null,'元宝 BotID ',h('input',{ref:app,autoComplete:'off'})),
      provider==='yuanbao'&&h('label',null,'AUTH_BIND Token ',h('input',{ref:secret,type:'password',autoComplete:'new-password'})),
      button(provider==='qq'||provider==='qqbot'?'核验 QQ 凭据':provider==='yuanbao'?'核验元宝配置':waiting?'更换二维码':'安装配对',()=>run(()=>install(true))),
      waiting&&button('查询配对状态',()=>run(()=>install(false))),
      (waiting||job?.status==='starting')&&h('button',{type:'button',onClick:()=>{cancel();setJob({status:'cancelled'})}},'取消配对')),
    waiting&&seconds>0&&row(h(QRCodeSVG,{value:job.url,size:168,marginSize:3}),
      h('span',null,label[provider]+' · 仅本人扫码 · '+(job.userCode||'')+' · '+seconds+' 秒后过期'),
      job.needsPin&&h('label',null,'手机验证码 ',h('input',{ref:pin,type:'password',autoComplete:'off'}))),
    job&&h('p',{role:'status'},job.status==='ready'?'配对完成，须绑定并启用':states[job.status],job.error&&' · '+job.error))
}

function ChannelInboxBox({selected,threadId,box,busy,items,pick,preview,act,button,onSelectThread}){
  return h('div',null,
    selected.provider==='weixin'&&h('div',null,
      h('p',null,'本人单聊 · '+selected.peer+' → '+threadId+' · '+(box.mode==='direct'?'手动收件后生成无工具回合':'仅存草稿')),
      box.mode==='direct'?button('改为仅存草稿',()=>act('bindings',{mode:'draft',confirmed:true,chatType:'private',chatId:selected.peer,sender:selected.peer})):
        button('授权本人来件转回合',()=>{
          if(window.confirm('确认此微信号属于本人。今后主动收取的本人文字将交给当前案件会话的模型拟稿，不使用工具，不自动回复。'))
            return act('bindings',{mode:'direct',confirmed:true,chatType:'private',chatId:selected.peer,sender:selected.peer})
        })),
    h('fieldset',{disabled:busy},h('legend',null,'本轮明确选件'),
      [...(selected.provider!=='qq'?box.files:[]),...box.texts].map(item=>h('label',{style:{display:'block'},key:item.selectionId||item.messageId},
        h('input',{type:'checkbox',checked:items.includes(item),onChange:e=>pick(e.target.checked?[...items,item]:items.filter(i=>i!==item))}),
        item.title,item.revision&&' · '+item.revision)),
      button('提交逐件审核',()=>act('mirror',{items}),!items.length)),
    box.messages.map(m=>h('article',{key:m.id,style:{borderTop:'1px solid #8885',paddingBlock:8}},
      h('strong',null,states[m.status]||m.status),' · ',m.summary.title||m.summary.author,
      m.summary.file&&' · '+m.summary.file,m.summary.revision&&' · '+m.summary.revision,
      m.summary.size&&' · '+m.summary.size+' 字节',m.summary.error,m.externalMsgId&&' · '+m.externalMsgId,
      m.summary.receipt==='accepted'&&h('span',null,'平台已受理，未返回消息编号'),
      m.status==='failed'&&m.direction==='outbox'&&button('重新提交本件审核',()=>act('outbox',{action:'retry',id:m.id})),
      m.direction==='inbox'&&h('div',null,h('pre',{style:{whiteSpace:'pre-wrap'}},m.summary.text,m.summary.truncated?'…':''),
        m.turnId&&h('span',null,'回合 '+m.turnId),
        !m.turnId&&m.inboundStatus&&m.summary.text?.trim()&&button('转回合拟稿',()=>{
          if(window.confirm('将这条来件提交给绑定会话的模型拟稿？不启用工具，不自动外发。'))return act('inbox',{sourceId:m.id,confirmed:true})
        }),
        button('打开关联会话',()=>onSelectThread(threadId),!onSelectThread)),
      m.status==='pending'&&row(h('span',null,'原件将发往 '+selected.peer+'，请确认内容与版本。'),
        button('核对本件',()=>act('decide',{ids:[m.id],action:'preview'})),
        preview?.id===m.id&&(preview.bytes?h('a',{download:preview.title,href:'data:application/octet-stream;base64,'+preview.bytes},'下载核对 '+preview.title):h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},preview.text)),
        button('批准并发送本件',()=>act('outbox',{ids:[m.id],action:'approve'}),preview?.id!==m.id),button('拒绝本件',()=>act('decide',{ids:[m.id],action:'reject'}))))))
}

function ChannelAccountBind({selected,peer,target,consent,agree,threadId,bound,act,button}){
  return h('div',null,
    h('p',null,selected.provider==='qq'?'仅发送至已知 QQ 用户 OpenID。':selected.provider==='weixin'?'仅接收本人微信来件。':'绑定机器人已加入的飞书会话，支持历史收取与文本、文件投递。'),
    selected.status==='disabled'&&row(
      h('input',{'aria-label':'平台会话标识',placeholder:selected.provider==='feishu'?'oc_ 开头的 chat_id':'平台对方 ID',value:peer,
        readOnly:selected.provider==='weixin',onChange:e=>{target(e.target.value);agree(false)}}),
      h('label',null,h('input',{type:'checkbox',checked:consent,onChange:e=>agree(e.target.checked)}),'授权此账号绑定当前会话 '+(threadId||'（请先打开案件会话）')),
      button('绑定并启用',()=>act('enable',{conversation:peer,confirmed:consent}),!consent||!threadId||!peer)),
    selected.status==='ready'&&row(h('span',null,'案件 '+selected.caseId+' · 会话 '+selected.threadBinding+' · 目标 '+selected.peer),
      button('停用渠道',()=>act('disable')),bound&&selected.provider!=='qq'&&button('收取待处理消息',()=>act('receive'))))
}

export function ChannelInstall({activeThreadId:threadId,onSelectThread}){
  const [provider,choose]=useState('feishu'),[job,setJob]=useState(null),[busy,lock]=useState(false),[accounts,list]=useState([])
  const [id,select]=useState(''),[peer,target]=useState(''),[box,show]=useState(null),[items,pick]=useState([])
  const [error,warn]=useState(''),[results,report]=useState([]),[tick,update]=useState(Date.now())
  const [lark,region]=useState(false),[consent,agree]=useState(false),[preview,inspect]=useState(null)
  const app=useRef(null),secret=useRef(null),pin=useRef(null),epoch=useRef(0),current=useRef(null)
  const selected=accounts.find(a=>a.id===id),bound=selected&&selected.threadBinding===threadId&&selected.status==='ready'
  const waiting=job&&['waiting','applying'].includes(job.status),seconds=waiting?Math.max(0,Math.ceil((job.expiresAt-tick)/1000)):0
  const button=(name,onClick,off=false)=>h('button',{type:'button',onClick,disabled:busy||off},name)
  const scope={threadId,accountId:id,sourceVersion:selected?.sourceVersion}
  const run=async fn=>{lock(true);warn('');try{await fn()}catch(e){warn(e.message)}finally{lock(false)}}
  const reset=()=>{inspect(null);show(null);pick([]);report([]);agree(false)}
  async function refresh(accountId=id){
    const data=await call('accounts');list(data.accounts)
    const item=data.accounts.find(a=>a.id===accountId)
    if(item?.status==='ready'&&threadId&&threadId===item.threadBinding)show(await call('messages?'+new URLSearchParams({threadId,accountId})))
  }
  function cancel(){
    ++epoch.current;const j=current.current;current.current=null
    if(j)void call('install/cancel',{provider:j.provider,jobId:j.id}).catch(e=>warn(e.message))
  }
  useEffect(()=>{void run(()=>refresh());return cancel},[])
  useEffect(()=>{if(!waiting)return;const timer=setInterval(()=>update(Date.now()),1000);return ()=>clearInterval(timer)},[job?.id,waiting])
  useEffect(()=>{if(waiting&&seconds===0){cancel();setJob({...job,status:'expired'})}},[seconds,waiting])
  async function install(start){
    if(start){cancel();setJob({status:'starting'});reset()}
    const attempt=epoch.current
    const data=start?{provider,isLark:lark,appId:app.current?.value,botId:app.current?.value,appSecret:secret.current?.value,token:secret.current?.value}:
      {provider,jobId:job.id,pin:pin.current?.value}
    if(secret.current)secret.current.value=''
    if(pin.current)pin.current.value=''
    const {job:next}=await call(start?'install/qr':'install/poll',data)
    if(epoch.current!==attempt){if(next.status==='waiting')await call('install/cancel',{provider,jobId:next.id});return}
    current.current=['waiting','applying'].includes(next.status)?next:null
    update(Date.now());setJob(next)
    if(next.status==='ready'){select(next.accountId);await refresh(next.accountId);target((await call('accounts')).accounts.find(a=>a.id===next.accountId)?.peer||'')}
  }
  const act=(action,body={})=>run(async()=>{
    const result=await call(action,{...scope,...body})
    inspect(result.preview||null);report(result.results||[])
    if(action==='disable'||action==='enable')reset()
    pick([]);await refresh()
  })
  return h('section',{style:{borderBlock:'1px solid #8885',paddingBlock:10},'aria-label':'会话渠道'},
    h('h3',null,'会话渠道与逐件外发审核'),
    h('p',null,'配对后默认关闭。绑定当前案件会话后可手动取件。来件默认只作候选。微信仅限明确配对的 iLink 机器人账号，不读取个人历史，不承诺群聊支持。'),
    h(ChannelPairingBar,{provider,choose,lark,region,app,secret,pin,busy,waiting,seconds,job,cancel,setJob,run,install,button}),
    row(h('select',{'aria-label':'渠道账号',value:id,disabled:busy,onChange:e=>{
      const next=e.target.value;reset();select(next);target(accounts.find(a=>a.id===next)?.peer||'');void run(()=>refresh(next))
    }},h('option',{value:''},'选择已配对账号'),accounts.map(a=>h('option',{value:a.id,key:a.id},a.label+' · '+states[a.status]))),
    button('刷新渠道',()=>run(()=>refresh()))),
    selected&&h(ChannelAccountBind,{selected,peer,target,consent,agree,threadId,bound,act,button}),
    bound&&box&&h(ChannelInboxBox,{selected,threadId,box,busy,items,pick,preview,act,button,onSelectThread}),
    results.map((r,i)=>h('p',{key:i,role:'status'},(r.title||r.id||'')+' · '+(states[r.status]||r.status)+' '+(r.error||r.externalMsgId||''))),
    error&&h('p',{role:'alert'},'渠道操作未完成 · '+error))
}
