import {createElement as h,useState,useEffect,useRef} from 'react'
export const box={padding:14,marginBlock:10,border:'1px solid var(--ds-border)',borderRadius:10,overflowWrap:'anywhere'}
export const line=(...children)=>h('div',{style:{display:'flex',flexWrap:'wrap',gap:8,alignItems:'center',marginBlock:9}},...children)
export const button=(label,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled,style:{padding:'6px 10px',borderRadius:6,cursor:'pointer'}},label)
export const field=(name,label,type='text',defaultValue='')=>h('label',{key:name},label,' ',h('input',{name,type,defaultValue,autoComplete:'off',style:{maxWidth:200,padding:6}}))
export const select=(name,options,onChange,value)=>h('select',{name,'aria-label':name,onChange,value},options.map(([k,label])=>h('option',{key:k,value:k},label)))
export const form=(onSubmit,...children)=>h('form',{onSubmit:e=>{e.preventDefault();onSubmit(Object.fromEntries(new window.FormData(e.currentTarget)),e.currentTarget)}},...children)
const states={new:'新建',waiting:'等待',resolved:'已解决',closed:'关闭',cancelled:'取消'}
const query=q=>new URLSearchParams(Object.entries(q).filter(([,v])=>!!v))
const key=()=>window.crypto.randomUUID()
function ChannelPanel({items,accounts,sms,send}){
  const [kind,setKind]=useState('imap')
  return h('details',{style:box},h('summary',null,'录单策略与接收渠道'),
    h('p',null,'仅登记待审服务请求，不自动建案或答复。网关须由管理员启用 HTTPS 原样转发和签名。未收到已验消息前不显示已连接。'),
    form((q,f)=>send('channels/configure',{...q,record:!!q.record,clarify:!!q.clarify,rules:q.rules.split('，').filter(Boolean)},()=>f.reset()),
      line(select('kind',['imap','graph','gmail','slack','teams','sms','whatsapp'].map(v=>[v,v.toUpperCase()]),e=>setKind(e.target.value),kind),
        kind==='imap'?select('accountId',accounts.map(m=>[m.id,m.label])):field('secret',kind==='slack'?'Slack 签名密钥':'服务令牌','password'),
        ['sms','whatsapp'].includes(kind)?line(field('accountSid','AccountSid'),field('number','服务号码'),field('formId','问卷 ID')):
          kind!=='imap'&&field('self','自身邮箱或机器人 ID'),
        kind==='teams'&&line(field('audience','应用 ID'),field('tenant','租户')),
        kind==='graph'&&field('clientState','clientState','password'),
        kind==='slack'&&line(field('teamId','工作区 ID'),field('botToken','附件令牌','password')),
        !['imap','gmail'].includes(kind)&&field('gatewayKey','网关验签密钥','password')),
      line(field('rules','规则名称（中文逗号分隔）'),field('record','自动建待审请求','checkbox'),field('clarify','允许生成澄清草稿','checkbox'),h('button',null,'登记渠道'))),
    items.map(c=>h('article',{style:box,key:c.id},line(c.kind,c.status,c.enabled?'启用':'已停用',c.id,
      !!c.enabled&&['imap','graph','gmail'].includes(c.kind)&&button('拉取 / 重试',()=>send('channels/poll',{id:c.id})),
      !!c.enabled&&button('停用',()=>send('channels/configure',{id:c.id}))),
      c.callback&&h('small',null,c.callback),c.pending.map(v=>h('div',{key:v.message_id},v.message_id,button('登记待审请求',()=>send('channels/poll',{id:c.id,messageId:v.message_id}),!c.enabled))))),
    sms.map(m=>h('details',{key:m.message_sid},h('summary',null,m.provider+' · '+m.message_sid+' → '+m.session_id),h('p',null,m.payload))))
}
function RequestDetails({row,send,openMail}){
  const r=row.request
  const [selected,choose]=useState([])
  const [mail,setMail]=useState({accountId:'',to:r.requester})
  const [draftKey]=useState(key)
  const [confirmed,confirm]=useState(false)
  const command=(action,fields={})=>send('commands',{id:r.id,expectedVersion:r.revision,action,commandKey:key(),...fields})
  const reply={id:r.id,expectedVersion:r.revision,commandKey:draftKey,confirm:confirmed,...mail,originals:selected}
  return h('section',{style:box},
    line(h('h3',null,r.subject),states[r.state],r.requester,'版本 '+r.revision),
    line(...({new:['wait','resolve','cancel'],waiting:['resume','resolve','cancel'],resolved:['close','reopen'],closed:['reopen'],cancelled:['reopen']}[r.state]||[]).filter(a=>a!=='resolve')
      .map(a=>button(({wait:'等待',cancel:'取消',resume:'恢复',close:'关闭',reopen:'重开'})[a],()=>command(a))),
      button('停止追问',()=>command('stop_asking'),!!r.stop_asking),
      button('标记已读',()=>send('seen',{id:r.id,seenAt:r.latest}),!r.newReply)),
    line(form(q=>command('assign',q),field('assignee','负责人','text',r.assignee),h('button',null,'指派')),
      form(q=>command('reschedule',q),field('targetDate','目标日','date',r.target_date),h('button',null,'改期'))),
    form(q=>command('note',q),field('note','律师笔记（内部）','text',r.lawyer_notes),h('button',null,'保存笔记')),
    form(q=>command('resolve',q),field('resolution','处理意见（内部）','text',r.resolution),h('button',{disabled:!['new','waiting'].includes(r.state)},'结案')),
    h('h4',null,'来件与原件'),
    row.messages.map(m=>h('article',{key:m.channel+m.message_id},h('strong',null,m.sender+' · '+m.message_id),h('p',null,m.body),
      m.attachments.map(a=>h('div',{key:a.id},line(h('label',null,h('input',{type:'checkbox',checked:selected.some(v=>v.id===a.id),onChange:e=>choose(e.target.checked?[...selected,{...a,selected:true}]:selected.filter(v=>v.id!==a.id))}),'附入原件 '+a.name+' r'+a.revision),
        r.case_id&&button('归档至案件文书',()=>send('archive',{id:r.id,original:a.id,revision:a.revision,confirm:true}))))),
      button('同意将本条原文与附件名交模型生成计划',()=>send('agent/plan',{channel:m.channel,messageId:m.message_id,confirmModel:true}),!!r.stop_asking))),
    row.handoffs.map(v=>h('p',{key:v.original},'文书回执 '+(v.document||'待核')+' r'+v.revision)),
    h('h4',null,'外部回复（邮件草稿，须在邮件页再次确认发送）'),
    line(...[['accountId','发件账号 ID'],['to','收件人']].map(([name,label])=>h('label',{key:name},label,h('input',{value:mail[name],onChange:e=>setMail({...mail,[name]:e.target.value})})))),
    h('label',null,h('input',{type:'checkbox',checked:confirmed,onChange:e=>confirm(e.target.checked)}),'已核对收件人和勾选原件，允许创建草稿'),
    form(q=>send('reply',{...reply,text:q.text,documents:q.doc?[{id:q.doc,revision:Number(q.rev),selected:true}]:[]}),
      line(field('doc','附指定文书 ID'),field('rev','文书版本','number')),h('textarea',{name:'text',placeholder:'仅对外正文，不带内部意见'}),h('button',{disabled:!confirmed},'保存外部答复草稿')),
    row.replies.map((v,i)=>h('div',{key:i},v.result?button(({draft:'草稿',sent:'服务器已接纳',provider_accepted:'服务商已接纳',partially_sent:'部分接纳'}[v.delivery]||'状态待核，勿重发')+' '+JSON.parse(v.result).draftId,()=>openMail(JSON.parse(v.result).draftId)):'邮件状态待核，勿重复提交')),
    row.runs.map(run=>h('article',{key:run.id,style:box},line('澄清计划',run.status,run.pi_turn||'未分析',
      run.status==='running'&&button('中止计划',()=>send('agent/claims',{id:r.id,runId:run.id,cancel:true}))),
      run.steps.map(s=>h('div',{key:s.call_id},h('p',null,s.proposal+' · '+s.status),
        s.status==='pending'&&!!run.plan&&line(...['approve','reject'].map(decision=>button(decision==='approve'?'批准此项':'拒绝此项',
          ()=>send('agent/claims',{...reply,runId:run.id,callId:s.call_id,decision}),decision==='approve'&&JSON.parse(s.proposal).action==='reply'&&!confirmed))))))),
    h('details',null,h('summary',null,'操作记录'),row.events.map(e=>h('p',{key:e.id},e.action+' · '+e.actor+' · '+new Date(e.created_at).toLocaleString()))))
}

export function IntakeBoard({api,navigationTarget,onNavigateApplication}){
  const [caseId,bind]=useState(navigationTarget?.caseId||''),[filters,filter]=useState({days:30}),[data,show]=useState(null)
  const [id,pick]=useState(navigationTarget?.id||''),[error,warn]=useState(''),[board,toggle]=useState(true)
  const version=useRef(0)
  const load=async()=>{
    const stamp=++version.current
    const read=(path,q={})=>api('/intake/'+path+'?'+query({caseId,...q}))
    try{
      const [list,stats,detail,plans,channels]=await Promise.all([read('requests',filters),read('stats',{days:filters.days}),
        id&&read('requests/get',{id}),id&&read('agent/runs',{id}),read('channels').catch(()=>null)])
      if(stamp===version.current)show({...list,stats,channels,row:detail&&{...detail,runs:plans.items}})
    }catch(e){if(stamp===version.current){show(null);warn(e.message)}}
  }
  useEffect(()=>{show(null);warn('');load();return()=>{version.current++}},[id,caseId,filters])
  async function send(path,q,done){
    const generation=version.current
    warn('')
    try{
      const result=await api('/intake/'+path,{caseId,...q})
      if(generation!==version.current)return
      done?.()
      if(result.request)pick(result.request.id)
      if(result.run?.status==='unassigned')warn('没有已完成的模型结果，原文已留存，待人工分派。')
      await load()
    }catch(e){if(generation===version.current)warn(e.message)}
  }
  const card=r=>h('div',{key:r.id,style:box},button(r.subject,()=>pick(r.id)),h('div',null,r.requester,' · ',r.assignee||'待分派'),h('small',null,r.target_date||'未定目标日',r.overdue?' · 已过期':'',r.newReply?' · 未读':''))
  return h('section',{style:box},h('h2',null,'接案台账'),
    form(q=>{pick('');bind(q.caseId)},field('caseId','案件 ID（留空为个人）','text',caseId),h('button',null,'切换范围')),
    error&&h('p',{role:'alert'},error,button('刷新重试',load)),
    h('details',null,h('summary',null,'登记服务请求'),form((q,f)=>send('requests/create',{...q,commandKey:key()},()=>f.reset()),
      line(field('subject','主题'),field('requester','请求人'),field('targetDate','工作目标（非法定期限）','date'),field('issueRef','项目问题编号'),field('sourceId','来件 ID'),h('button',null,'登记')))),
    data?.channels?h(ChannelPanel,{...data.channels,send}):h('p',null,'渠道配置不可用，需管理员权限。'),
    form(q=>filter({...q,days:filters.days}),line(field('search','搜索'),field('requester','请求人'),field('assignee','负责人'),
      select('state',[['','全部状态'],...Object.entries(states)]),select('sort',[['updated_at','最近更新'],['target_date','目标日'],['created_at','创建时间']]),field('newReply','仅未读','checkbox'),h('button',null,'应用筛选'))),
    data&&h('div',null,line(button(board?'列表':'看板',()=>toggle(!board)),button('刷新',load),
      select('days',[7,30,90,365].map(n=>[n,n+' 天']),e=>filter({...filters,days:e.target.value}),filters.days),
      button('过期 '+data.stats.overdue,()=>filter({days:filters.days,overdue:1})),
      '结案 '+data.stats.resolved+' · 中位时长 '+(data.stats.medianMs===null?'—':(data.stats.medianMs/3600000).toFixed(1)+' 小时')),
      data.stats.weeks.map(w=>h('div',{key:w.week},line(w.week,h('meter',{min:0,max:Math.max(1,data.stats.resolved),value:w.count}),w.count))),
      board?h('div',{style:{display:'grid',gridTemplateColumns:'repeat(5,minmax(140px,1fr))',gap:8,overflowX:'auto'}},
        Object.entries(states).map(([k,v])=>h('div',{key:k},h('h3',null,v+' '+(data.stats.counts[k]||0)),data.items.filter(r=>r.state===k).map(card)))):data.items.map(card),
      line('共 '+data.total+' 条',button('首页',()=>filter({...filters,cursor:''}),!filters.cursor),button('下一页',()=>filter({...filters,cursor:data.cursor}),!data.cursor)),
      data.row&&h(RequestDetails,{key:id+':'+data.row.request.revision,row:data.row,send,openMail:draftId=>onNavigateApplication?.('case-mail',{messageId:draftId})})))
}
