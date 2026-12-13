import React from 'react'
const {createElement:h,useState,useEffect,useRef}=React
const row=(...children)=>h('div',{style:{display:'flex',gap:8,marginBlock:8,alignItems:'center',flexWrap:'wrap'}},...children)
const button=(label,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},label)
const field=(label,value,change,type='text')=>h('label',null,label,' ',h('input',{value,type,onChange:e=>change(e.target.value)}))
const check=(label,checked,change)=>h('label',null,h('input',{type:'checkbox',checked,onChange:e=>change(e.target.checked)}),label)
const pre=text=>h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:260,overflow:'auto'}},text)
const detail=(label,...children)=>h('details',null,h('summary',null,label),...children)
const prefix='juscite-workspace/'
const displayError=error=>error.message
function download(file){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.contentBase64),ch=>ch.charCodeAt(0))]))
  link.download=file.name;link.click()
  queueMicrotask(()=>URL.revokeObjectURL(link.href))
}
export function StrictText({api,enabled}){
  const [items,list]=useState([]),[model,setModel]=useState(''),[preview,set]=useState(null)
  const [error,fail]=useState(''),[answer,show]=useState(''),[busy,block]=useState(false)
  async function run(fn){
    block(true);fail('')
    try{await fn()}catch(e){fail(displayError(e))}finally{block(false)}
  }
  return detail('严格发送 · 仅已签署的待发纯文本',
    h('p',null,'普通对话未审。此处不载入附件、文件名、记忆和工具。请在本机完成签署并核对编号，确认后才会发送。不能强制复核普通对话。'),
    row(field('模型 ID',model,value=>{set(null);setModel(value)}),button('列出待发记录',()=>run(async()=>list((await api('pending')).items)),busy)),
    items.filter(i=>!i.legacy).map(item=>h('div',{key:item.id},
      button('预览 '+item.id,()=>run(async()=>{
        set(null);show('')
        const result=await api('preflight',{pendingId:item.id,expectedRevision:item.revision,model,strict:true})
        set({...result,id:item.id,model})
      }),busy||!model))),
    preview&&h('div',null,pre(preview.texts.join('\n')),pre(JSON.stringify(preview.aliases)),
      button('确认按预览发送至 '+preview.model,()=>run(async()=>{
        set(null)
        show((await api('send-strict',{confirm:true,id:preview.id,ticket:preview.ticket,model:preview.model})).text)
      }),busy||enabled||model!==preview.model),enabled&&h('p',null,'本机保护仍开启，不会发送。')),
    error&&h('p',{role:'alert'},error),answer&&pre(answer))
}

export function McpSettings({request}){
  const [tools,set]=useState(null),[notice,show]=useState(''),[busy,block]=useState(false)
  async function load(row,exposure){
    block(true);show('')
    try{
      const value=await request(prefix+'governance/exposure',row?{serverId:row.serverId,toolName:row.toolName,exposure}:{})
      set(value.tools)
    }catch(error){show(error.message)}finally{block(false)}
  }
  return detail('MCP 工具暴露设置',h('p',null,'设置只影响目录和搜索结果，调用仍需授权。按服务和原始工具名生效。'),
    button('读取当前目录',()=>load(),busy),notice&&h('output',null,notice),
    tools?.length===0&&h('p',null,'未登记已连接的工具'),
    tools?.map(item=>h('div',{key:JSON.stringify([item.serverId,item.toolName])},
      h('label',null,item.serverId+' / '+item.toolName+' · '+item.policy+' ',
        h('select',{value:item.exposure,disabled:busy,onChange:e=>load(item,e.target.value)},
          h('option',{value:'direct'},'直接可见'),h('option',{value:'on_demand'},'按需搜索'),h('option',{value:'hidden'},'隐藏'))))))
}

export function SessionGovernance({threadId,caseId,request,onNavigateApplication,slots}){
  const [tools,setTools]=useState(),[auth,setAuth]=useState([]),[enabled,toggle]=useState(false),[answers,setAnswers]=useState([])
  const [state,set]=useState({cards:[]}),[busy,block]=useState(false),[notice,show]=useState(''),[remember,keep]=useState(false)
  const [form,write]=useState({text:'',title:'本机副本'}),[editing,edit]=useState(null)
  const call=(action,fields)=>request(prefix+action,{threadId,caseId,...fields})
  const list=async()=>set(await call('confirmations/list'))
  const grants=async input=>{
    const current=await call('governance/tools',{snapshot:true,...input})
    setTools(current);setAuth(current.scope.grants.map(r=>r.name));toggle(current.scope.enabled)
  }
  const run=async action=>{
    show('');block(true)
    try{await action()}catch(e){show(e.message)}finally{block(false)}
  }
  const decide=(action,card,kind)=>run(async()=>{
    try{
      const value=await call('confirmations/'+action,{id:card?.id,expectedRevision:card?.revision,kind,remember,
        payload:{...form,revision:card?.payload?.revision??state.draft?.revision}})
      if(value.file)download(value.file)
      edit(null);keep(false)
    }finally{await list()}
  })
  const reload=()=>run(async()=>{await list();setAnswers((await call('sessions/envelopes')).answers)})
  useEffect(()=>{if(caseId)reload()},[threadId,caseId])
  if(!threadId||!caseId)return h('p',null,'未选案内会话 · no_context')
  return h('section',{'aria-label':'本会话授权与回查'},
    row(button('刷新确认卡与回答',reload,busy),notice&&h('output',{role:'alert'},notice)),
    detail('本会话工具授权与停用影响',
      h('p',null,'仅收紧工作区工具。执行受当前工具定义与运行时审批限制，不代表文件系统沙箱或外发许可。'),
      button('读取生效工具',()=>run(()=>grants()),busy),
      !tools?h('p',null,'尚未请求 · not_requested'):h(React.Fragment,null,
        h('p',null,tools.condition+' · 仅本工作区插件，其他提供者未登记。界面 '+slots.join('、')),
        h('p',null,'运行作业 '+(tools.running.join('、')||'未登记')+'。请先到对应任务取消或等待完成。'),
        check('默认拒绝未指定的工作区工具',enabled,toggle),
        h('div',{style:{maxHeight:260,overflow:'auto'}},tools.tools.map(t=>h('div',{key:t.name},
          check(t.name+' · '+t.policy,auth.includes(t.name),v=>setAuth(v?[...auth,t.name]:auth.filter(n=>n!==t.name)))))),
        button('保存本会话授权',()=>run(()=>grants({action:'save',revision:tools.scope.revision,names:auth,enabled})),busy))),
    detail('业务确认卡 · 本地草稿与表格副本',
      row(field('副本标题',form.title,title=>write({...form,title})),button('载入当前草稿',()=>{write({...form,text:state.draft.text});edit(null)},busy||!state.draft)),
      h('textarea',{value:form.text,onChange:e=>write({...form,text:e.target.value}),rows:4,style:{width:'100%'},'aria-label':'确认正文'}),
      editing?row(button('保存修改，等待再批准',()=>decide('modify',editing),busy),button('取消编辑',()=>edit(null))):
      row(button('提出替换草稿',()=>decide('create',null,'save_draft'),busy||!state.draft),
        button(state.remember?'按本会话偏好直接导出 XLSX':'提出导出 XLSX',()=>decide('create',null,'export_xlsx'),busy),
        state.remember?button('撤销免确认',()=>decide('forget'),busy):check('仅批准表格导出时记住本会话偏好',remember,keep)),
      state.cards.map(card=>h('article',{key:card.id,style:{borderTop:'1px solid var(--ds-border)',paddingBlock:8}},
        row(card.kind==='save_draft'?'替换本会话草稿 · 版本 '+card.payload.revision:card.payload.title,card.state,'有效至 '+new Date(card.expiresAt).toLocaleString()),
        pre(card.payload.text),card.receipt&&pre(JSON.stringify(card.receipt)),
        card.state==='pending'?row(button('批准',()=>decide('approve',card),busy||!!editing),
          button('修改',()=>{edit(card);write({title:'本机副本',...card.payload})},busy),
          button('拒绝',()=>decide('reject',card),busy),button('取消',()=>decide('cancel',card),busy)):
          button('复制为新提案',()=>{edit(null);write({title:'本机副本',...card.payload})},busy)))),
    detail('回答、依据与局限',answers.length===0&&h('p',null,'暂无回答'),
      answers.map(a=>h('article',{key:a.messageId},h('strong',null,a.turnStatus+' · '+({structured:'结构化候选',plain:'普通回答',unparsed:'待整理，保留原文',incomplete:'未完成'}[a.status])),
        pre(a.answerMarkdown),
        a.citations?.map((c,i)=>h('div',{key:i},c.marker+' '+(c.text||'未核实'),
          c.refId&&button('回查原文',()=>onNavigateApplication('workspace-quote',{caseId},{id:crypto.randomUUID(),kind:'quote',payload:{refId:c.refId}})))),
        a.claims?.map((c,i)=>h('p',{key:i},c.layer+' · '+c.support+' · '+c.text)),
        a.limitations?.map((c,i)=>h('p',{key:i},'局限 · '+c.message)),
        a.suggestedActions?.map((c,i)=>h('p',{key:i},'仅供参考 · '+c.label)),
        a.structuredAppendix&&detail('结构化附录（只读）',pre(JSON.stringify(a.structuredAppendix,null,2)),a.uiSpec&&pre(JSON.stringify(a.uiSpec,null,2))),
        button('保存回答与来源',()=>download({name:'answer-'+a.version+'.json',contentBase64:btoa(unescape(encodeURIComponent(JSON.stringify(a,null,2))))}))))))
}


export function SelectionBox({items,threadId,request,insertApplicationDraft,onNavigateApplication}){
  const [id,select]=useState(''),[position,at]=useState(''),[source,load]=useState(),[quotes,list]=useState([]),[note,show]=useState('')
  const ref=useRef(null),ticket=useRef(0)
  const call=(url,fields)=>request(prefix+'selected-materials/quotes/'+url,{...fields,threadId})
  const rowItem=items.find(r=>r.selectionId===id)
  const clear=()=>{ticket.current++;load(null);show('')}
  useEffect(()=>()=>{ticket.current++},[threadId])
  async function run(action){
    const token=++ticket.current
    try{
      const result=await action()
      if(token===ticket.current)result()
    }catch(error){if(token===ticket.current)show(error.message)}
  }
  function record(){
    const start=ref.current.selectionStart,end=ref.current.selectionEnd
    run(async()=>{
      const {quote}=await call('record',{selectionId:id,sourceRevision:source.selection.revision,...source.anchor,
        text:source.text.slice(start,end),start,end})
      return ()=>{
        list([quote,...quotes])
        const accepted=insertApplicationDraft?.('【选区:'+quote.refId+'】'+quote.text,threadId)
        show(accepted?'选区已进入本次草稿':'对话已切换，未写入草稿')
      }
    })
  }
  return detail('从已选材料截取原文',
    row(h('select',{value:id,onChange:e=>{clear();select(e.target.value);at('')}},
      h('option',{value:''},'选取已登记来源'),items.map(r=>h('option',{key:r.selectionId,value:r.selectionId},r.title+' · '+r.revision))),
    ['video','pdf'].includes(rowItem?.kind)&&field(rowItem.kind==='pdf'?'页码':'音轨段起始毫秒',position,v=>{clear();at(v)},'number'),
    button('读取选区来源',()=>{clear();run(async()=>{
      const result=await call('source',{selectionId:id,sourceRevision:rowItem.revision,
        ...(rowItem.kind==='video'?{timeMs:Number(position)}:rowItem.kind==='pdf'?{page:Number(position)}:{})})
      return ()=>load(result)
    })},!rowItem||['pdf','video'].includes(rowItem?.kind)&&!position)),
    source&&id===rowItem?.selectionId&&h('div',null,h('textarea',{ref,readOnly:true,value:source.text,rows:8,'aria-label':'可选原文',style:{width:'100%'}}),
      button('将选区加入草稿',record)),
    button('查看本会话选区',()=>run(async()=>{const result=await call('list');return ()=>list(result.quotes)})),
    quotes.map(q=>h('article',{key:q.refId},pre(q.text),button('定位来源',()=>onNavigateApplication('workspace-quote',{},{
      id:crypto.randomUUID(),kind:'quote',payload:{refId:q.refId}})))),
    note&&h('output',null,note))
}

export function QuotePage({request,activeThreadId,pendingIntent,onNavigateApplication}){
  const [result,set]=useState(null),target=useRef(null)
  useEffect(()=>{
    let live=true
    set(null)
    const payload=pendingIntent?.payload
    if(!payload?.refId||!activeThreadId){set({error:'请从本会话引用卡打开'});return}
    request(prefix+'selected-materials/quotes/resolve',{threadId:activeThreadId,refId:payload.refId,messageId:payload.messageId})
      .then(value=>{if(live)set(value)},error=>{if(live)set({error:error.message})})
    return()=>{live=false}
  },[activeThreadId,pendingIntent?.id])
  useEffect(()=>{if(target.current)target.current.scrollIntoView?.({block:'center'})},[result])
  if(!result||result.error)return h('p',{role:'status'},result?.error||'核对来源中…')
  const {quote,selection,text}=result
  const {start,end,timeMs,page}=quote.anchor
  if(result.state!=='available')return h('article',null,h('p',null,'当前来源已变化或不可用 · '+result.reason),pre(quote.text))
  async function openVideo(){
    const value=await request(prefix+'presentations/item',{action:'reference',threadId:activeThreadId,selectionId:quote.selectionId,timeMs})
    onNavigateApplication('workspace-video',{caseId:quote.caseId,jobId:selection.sourceId,revision:quote.sourceRevision,selectionId:value.locator.selectionId,timeMs})
  }
  return h('article',{style:{padding:20,overflow:'auto',height:'100%'}},h('h2',null,selection.title),
    row('版本 '+quote.sourceRevision,
      quote.kind==='document'&&button('在文书中选中原文',()=>onNavigateApplication('docs-writing',{caseId:quote.caseId},{
        id:crypto.randomUUID(),kind:'draft',payload:{docId:selection.sourceId,revision:Number(quote.sourceRevision),quote:quote.text}})),
      quote.kind==='video'&&button('回看 '+timeMs+' 毫秒',()=>openVideo().catch(error=>set({error:error.message})))),
    h('div',{style:{whiteSpace:'pre-wrap'}},text.slice(0,start),h('mark',{ref:target},quote.text),text.slice(end)),
    quote.kind==='pdf'&&h(React.Suspense,{fallback:h('p',null,'读取原页…')},
      h(window.__ModuleLoader__.require('juscite/pdf-preview'),{base64Content:result.bytes,fileName:selection.title,pageNumber:page})))
}

