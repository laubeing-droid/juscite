import { h, useEffect, useRef, useState, btn as button } from './helpers/ui.js'
import {SessionGovernance} from './governance.js'
const split=text=>[...new Set(text.split(/[，,\n]/).map(v=>v.trim()).filter(Boolean))]
const row={display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'}
const card={padding:12,border:'1px solid var(--ds-border)',borderRadius:8,marginBlock:8}

function SessionDetailPanel({panel,root,caseId,request,onNavigateApplication,onSelectThread,slots,busy,mutate,save,kind,setKind,term,setTerm,hits,setHits,detail,setDetail,search,read}){
  return h('section',{style:card},
    h('h3',null,panel.thread.title+' · 上下文'),
    h(ImageReview,{key:'review-'+root,threadId:root,caseId,request}),
    h(AgentChanges,{key:'changes-'+root,threadId:root,caseId,request,onNavigateApplication}),
    h(SessionGovernance,{key:root,threadId:root,caseId,request,onNavigateApplication,slots}),
    h('form',{style:row,onSubmit:save,key:root+'-'+panel.meta.revision},
      ...[['tags','标签'],['scope','材料 ID 范围'],['context','固定上下文']].map(([key,title])=>
        h('label',{key},title,h('input',{name:key,defaultValue:panel.meta[key].join('，'),disabled:key==='scope'&&!!panel.meta.locked}))),
      h('label',null,h('input',{name:'locked',type:'checkbox',defaultChecked:!!panel.meta.locked,disabled:!!panel.meta.locked}),'永久锁定材料范围'),
      h('button',{disabled:busy},'保存设置')),
    h('p',null,'显式引用仅开放关联时已存在的消息。资源名命中不表示读过文件正文。'),
    panel.refs.truncated&&h('p',null,'引用范围达到上限，仅展示部分会话。'),
    panel.refs.threads.map(t=>h('p',{key:t.id},t.title,' · 经 ',t.via,' ',t.via===root&&button('撤销引用',()=>mutate('unlink',root,{targetId:t.id}),busy))),
    panel.snaps.map(s=>h('p',{key:s.referenceId},s.sourceThread,' · ',s.length,' 字符 ',
      button('读取冻结引用',()=>read('snapshot',{referenceId:s.referenceId,sourceRevision:s.sourceRevision}),busy))),
    h('div',{style:row},h('select',{value:kind,onChange:e=>{setKind(e.target.value);setHits(null);setDetail(null)}},
      h('option',{value:'search'},'引用消息'),h('option',{value:'resources'},'引用资源名'),h('option',{value:'history'},'本案历史正文')),
      h('input',{value:term,placeholder:'检索词',onChange:e=>{setTerm(e.target.value);setHits(null)}}),button('检索',()=>search(),busy||!term.trim())),
    hits?.hits.map(hit=>h('div',{key:hit.threadId+hit.messageId+(hit.resourceId??'')},hit.kind==='resource_name_only'?'仅资源名称 · ':'',hit.text,
      button('查看',()=>kind==='history'?onSelectThread(hit.threadId):read('read',{targetId:hit.threadId,messageId:hit.messageId}),busy))),
    hits?.truncated&&h('p',null,'检索范围已截断。'),
    (hits?.next||hits?.nextOffset!=null)&&button('继续检索',()=>search(hits.next,hits.nextOffset),busy),
    detail&&h('article',{style:card},h('p',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},detail.text),
      detail.nextOffset!=null&&button('下一段',()=>read(detail.action,detail.params,detail.nextOffset),busy),
      detail.context?.map(item=>h('p',{key:item.messageId},item.kind,' · ',item.text))),
    h('h3',null,'时间线'),
    panel.events.map((e,i)=>h('p',{key:i},[e.at,e.action,e.status].join(' · '),
      e.turnId&&button('回到会话',()=>onSelectThread(root),busy),e.documentId&&button('打开文书版本 '+e.revision,()=>onNavigateApplication('docs-writing',{caseId},
        {id:crypto.randomUUID(),kind:'draft',payload:{docId:e.documentId,revision:e.revision}}),busy))))
}

function SessionThreadList({page,view,selected,setSelected,busy,root,panel,perform,inspect,onSelectThread,mutate,setMenu,menu,request,caseId,load,preview,batch,cleanup,stop}){
  return h('div',null,
    page?.threads.map(t=>h('div',{key:t.id,style:{...row,...card},onContextMenu:e=>{e.preventDefault();setMenu(t.id)}},
      view==='deleted'&&h('input',{type:'checkbox','aria-label':'选择 '+t.title,checked:selected.includes(t.id),disabled:busy,
        onChange:e=>setSelected(e.target.checked?[...selected,t.id]:selected.filter(id=>id!==t.id))}),
      h('strong',null,(t.pin?'置顶 · ':'')+t.title),h('span',null,t.tags.join(' · ')),
      view!=='deleted'&&button('上下文与时间线',()=>perform(current=>inspect(current,t.id)),busy),
      view==='active'&&button('打开',()=>onSelectThread(t.id),busy),
      view==='active'&&button(t.pin?'取消置顶':'置顶',()=>mutate('metadata',t.id,{revision:t.revision,pinned:!t.pin}),busy),
      view!=='deleted'&&root&&root!==t.id&&button('让「'+panel.thread.title+'」引用此会话',()=>mutate('link',root,{targetId:t.id}),busy),
      view==='active'?button('归档',()=>mutate('archive',t.id),busy):button('恢复',()=>mutate('restore',t.id),busy),
      view==='archived'&&button('移入回收站',()=>mutate('trash',t.id),busy))),
    menu&&h('div',{role:'menu','data-task-menu':menu,style:{...card,background:'var(--ds-surface-card)'}},
      button('停止该案任务',()=>perform(async current=>{await request('juscite-workspace/research/cancel-case',{caseId});setMenu(null);if(current())await load(current)}),busy||!caseId),
      button('关闭',()=>setMenu(null))),
    page?.next&&button('下一页',()=>perform(current=>load(current,page.next)),busy),
    view==='deleted'&&button('预览清理',preview,busy||!selected.length),
    batch&&h('section',{style:card},h('strong',null,'仅清理会话及草稿，保留文书和案件文件'),
      batch.results.map(v=>h('p',{key:v.threadId},[v.threadId,v.status,v.reason].join(' '))),
      button('确认永久清理',()=>cleanup(false),busy),button('只重试失败项',()=>cleanup(true),busy),
      button('停止后续清理',()=>{stop.current=true},!busy)))
}

function SessionFilterBar({busy,caseId,setCase,cases,view,setView,query,setQuery,tag,setTag,onFilter}){
  return h('div',{style:row},
    h('select',{'aria-label':'案件',disabled:busy,value:caseId,onChange:e=>setCase(e.target.value)},
      h('option',{value:''},'未关联案件'),cases.map(c=>h('option',{key:c.id,value:c.id},c.title))),
    h('select',{'aria-label':'会话状态',disabled:busy,value:view,onChange:e=>setView(e.target.value)},
      ...[['active','使用中'],['archived','已归档'],['deleted','回收站']].map(([value,label])=>h('option',{key:value,value},label))),
    h('input',{placeholder:'标题或标签',value:query,onChange:e=>setQuery(e.target.value)}),
    h('input',{placeholder:'精确标签',value:tag,onChange:e=>setTag(e.target.value)}),
    button('筛选',onFilter,busy))
}

export function SessionLibrary({request,slots=[],activeThreadId,onSelectThread,onNavigateApplication,navigationTarget}){
  const [cases,setCases]=useState([]),[caseId,setCase]=useState(navigationTarget?.caseId??''),[view,setView]=useState('active')
  const [tag,setTag]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(),[selected,setSelected]=useState([])
  const [batch,setBatch]=useState(),[panel,setPanel]=useState(),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [term,setTerm]=useState(''),[kind,setKind]=useState('search'),[hits,setHits]=useState(),[detail,setDetail]=useState(),[menu,setMenu]=useState(null)
  const generation=useRef(0),stop=useRef(false),call=(action,body={})=>request('juscite-workspace/sessions/'+action,{...body,caseId})
  const perform=async work=>{
    const key=++generation.current;setBusy(true);setError('')
    try{await work(()=>generation.current===key)}catch(e){if(generation.current===key)setError(e.message)}finally{if(generation.current===key)setBusy(false)}
  }
  const load=async(current,cursor)=>{const next=await call('list',{view,tag,query,cursor});if(current()){setPage(next);setSelected([])}}
  useEffect(()=>{
    let live=true
    request('juscite-cases/cases?limit=1000').then(v=>{if(live)setCases(v.cases)},e=>{if(live)setError(e.message)})
    return()=>{live=false;stop.current=true;generation.current++}
  },[])
  useEffect(()=>{
    setPanel(null);setHits(null);setDetail(null);setBatch(null);setPage(null)
    void perform(async current=>{await load(current);if(view==='deleted'){const r=await call('pending');if(current())setBatch(r.batch)}})
  },[caseId,view])
  const inspect=async(current,threadId)=>{
    const [info,refs,snaps,timeline]=await Promise.all(['info','references','snapshots','timeline'].map(action=>call(action,{threadId})))
    if(!current()||info.thread.caseId!==caseId)return
    setPanel({...info,refs,snaps:snaps.snapshots,events:timeline.events});setHits(null);setDetail(null)
  }
  const mutate=(action,threadId,data={})=>perform(async current=>{
    await call(action,{threadId,...data});if(!current())return
    if(['link','unlink','metadata'].includes(action)&&panel?.thread.id===threadId)await inspect(current,threadId);else setPanel(null)
    await load(current)
  })
  const root=panel?.thread.id
  const search=(cursor,offset)=>perform(async current=>{const v=await call(kind==='history'?'history':'search',{threadId:root,kind,query:term,view,cursor,offset});if(current()){setHits(v);setDetail(null)}})
  const read=(action,params,offset=0)=>perform(async current=>{const v=await call(action,{threadId:root,...params,offset});if(current())setDetail({...v,params,action})})
  const preview=()=>perform(async current=>{const v=await call('cleanup',{threadIds:selected});if(current())setBatch(v)})
  const cleanup=onlyFailed=>perform(async current=>{
    stop.current=false
    for(const item of batch.results){
      if(stop.current||!current())break
      if(item.status==='deleted'||item.status==='blocked'||(onlyFailed&&item.status!=='failed'))continue
      const value=await call('cleanup',{batchId:batch.batchId,onlyThread:item.threadId,confirm:true,onlyFailed});if(current())setBatch(value)
    }
    if(current())await load(current)
  })
  const save=e=>{
    e.preventDefault();const data=new FormData(e.currentTarget)
    mutate('metadata',root,{revision:panel.meta.revision,tags:split(data.get('tags')),scope:panel.meta.locked?panel.meta.scope:split(data.get('scope')),
      context:split(data.get('context')),locked:!!panel.meta.locked||data.has('locked')})
  }
  return h('section',{style:{padding:18,overflow:'auto',height:'100%'},'aria-label':'会话管理'},
    h('h2',null,'会话管理'),
    h(SessionFilterBar,{busy,caseId,setCase,cases,view,setView,query,setQuery,tag,setTag,onFilter:()=>perform(current=>load(current))}),
    error&&h('p',{role:'alert'},error),
    h('p',{role:'status'},busy?'处理中…':'共 '+(page?.total??0)+' 条 · 默认不自动清理'),
    h(SessionThreadList,{page,view,selected,setSelected,busy,root,panel,perform,inspect,onSelectThread,mutate,setMenu,menu,request,caseId,load,preview,batch,cleanup,stop}),
    panel&&h(SessionDetailPanel,{panel,root,caseId,request,onNavigateApplication,onSelectThread,slots,busy,mutate,save,kind,setKind,term,setTerm,hits,setHits,detail,setDetail,search,read}))
}

function AgentChanges({caseId,threadId,request,onNavigateApplication}){
  const [rows,setRows]=useState([]),[detail,setDetail]=useState(),[error,warn]=useState(''),[busy,lock]=useState(false)
  const revision=value=>onNavigateApplication('docs-writing',{caseId},
    {id:crypto.randomUUID(),kind:'draft',payload:{docId:value.documentId,revision:value.revision}})
  async function load(id){
    lock(true);warn('');setDetail()
    try{
      const reply=await request('juscite-workspace/changes/'+(id?'detail':'list'),{caseId,threadId,id})
      if(id)setDetail(reply.row)
      else setRows(reply.rows)
    }catch(e){warn(e.message);setRows([])}finally{lock(false)}
  }
  return h('details',{onToggle:e=>{if(e.currentTarget.open)void load()}},
    h('summary',null,'AI 文件变更'),button('刷新变更',()=>load(),busy),
    h('p',null,'partial 只记录已知路径，可能包含其他程序的改动。不会回滚或改写原件。'),
    error&&h('p',{role:'alert'},error),
    rows.map((r,i)=>h('div',{key:r.id||i,style:card},
      [r.turn_id,r.call_id,r.path||'未跟踪路径',r.status,r.kind==='conflict'?'写入冲突':r.settlement].join(' · '),
      r.id&&button('前后对照',()=>load(r.id),busy),
      r.documentId&&button('技术储备原型本 '+r.base,()=>revision({...r,revision:r.base}),busy),
      r.documentId&&button('文书版本 '+r.revision,()=>revision(r),busy),
      detail&&detail.id===r.id&&h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},
        ['修改前',detail.before.text??detail.before.state,'修改后',detail.after.text??detail.after.state,detail.diff].join('\n')))))
}

function ImageReview({caseId,threadId,request}){
  const [profile,setProfile]=useState(),[message,warn]=useState(''),[busy,lock]=useState(false)
  const [prompt,setPrompt]=useState('')
  const path='juscite-workspace/images/settings'
  async function review(action){
    lock(true);warn('')
    try{
      const result=await request(path,action?{action,endpoint:profile.endpoint,model:profile.model,caseId,threadId,prompt}:undefined)
      setProfile(result)
      if(action==='authorize'){setPrompt('');warn('已核准一次，限 2 分钟。请使用相同提示词，生成结果未知时切勿重复付费。')}
      if(action==='revoke')warn('已撤销待用授权。')
    }catch(error){warn(error.message)}finally{lock(false)}
  }
  return h('details',{onToggle:e=>{if(e.currentTarget.open)void review()}},
    h('summary',null,'图像生成 · 逐次授权'),
    profile?.configured?h('div',null,
      h('p',null,'请核对脱敏后的完整提示词。只发送提示词，可能产生费用。目的地址 '+profile.endpoint+' · '+profile.model),
      h('textarea',{'aria-label':'本次允许发送的图像提示词',value:prompt,maxLength:4000,onChange:e=>setPrompt(e.target.value)}),
      button('允许本会话发送一次',()=>review('authorize'),busy||!prompt.trim()),
      button('撤销待用授权',()=>review('revoke'),busy)):h('p',null,'请先在我的资料中配置图像服务。'),
    h('p',{role:'status'},message))
}
