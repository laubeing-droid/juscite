import React,{useState,useEffect,useRef} from 'react'
const h=React.createElement
const flow={display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBlock:8}
const row=(...children)=>h('div',{style:flow},...children)
const btn=(label,onClick,disabled=false)=>h('button',{onClick,disabled,type:'button'},label)
const edit=(label,value,set,type='text')=>h('label',null,label,' ',h('input',{type,value,onChange:e=>set(e.target.value)}))
const select=(label,value,set,items)=>h('label',null,label,' ',h('select',{value,onChange:e=>set(e.target.value)},items.map(i=>h('option',{key:i.id??i,value:i.id??i},i.name??i))))
const area=(label,value,set)=>h('textarea',{'aria-label':label,placeholder:label,value,onChange:e=>set(e.target.value),style:{width:'100%',minHeight:86}})
const pre=s=>h('pre',{style:{whiteSpace:'pre-wrap',maxHeight:320,overflow:'auto',font:'inherit'}},s)
const file=({contentBase64,filename})=>{
  const a=document.createElement('a')
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(contentBase64),c=>c.charCodeAt(0))]))
  a.download=filename;a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
const date=t=>new Date(t).toLocaleString()
function Logs({run,request}){
  const [rows,setRows]=useState([]),[body,write]=useState(''),[current,setCurrent]=useState(null)
  const [model,choose]=useState(''),[review,show]=useState(null),[checked,check]=useState(false)
  const now=new Date()
  const [when,time]=useState(()=>new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,16))
  const call=(action,args={})=>request('/workbench/logs',{action,...args})
  const refresh=async()=>setRows((await call('list')).rows)
  useEffect(()=>{run(refresh)},[])
  const source=r=>({id:r.id,expectedRevision:r.revision})
  const save=(action,p)=>run(async()=>{await call(action,p);show(null);check(false);if(action!=='task'){write('');setCurrent(null)}await refresh()})
  return h('div',null,
    area('律师原话，整理失败仍保留',body,write),
    row(!current&&edit('实际工作时间',when,time,'datetime-local'),
      current?btn('保存修订',()=>save('edit',{...source(current),body})):btn('登记原话',()=>save('save',{body,occurred:+new Date(when)}),!body.trim()),
      current&&btn('放弃修订',()=>{write('');setCurrent(null)}),btn('刷新日志',()=>run(refresh))),
    row(edit('指定整理模型',model,m=>{choose(m);show(null)}),'只用该条及另五条最近工作日志，每条截取前 300 字。'),
    review&&h('article',null,review.result?h('div',null,h('b',null,'整理建议 · 未入库'),pre(JSON.stringify(review.result,null,2)),
      btn('人工采纳为独立日志',()=>save('adopt',{...review.ref,token:review.token,confirm:true}))):
      h('div',null,h('b',null,review.ready?'核对发送内容':'脱敏未就绪，请人工逐字检查，必要时先修改日志'),
        pre(review.system+'\n'+review.input),row(h('label',null,h('input',{type:'checkbox',checked,onChange:e=>check(e.target.checked)}),'我已审阅并同意本次向 '+review.model+' 发送以上内容'),
          btn('本次整理',()=>run(async()=>{check(false);show({...await call('organize',{...review.ref,token:review.token,confirm:true}),ref:review.ref})}),!checked))),
      btn('放弃本次建议',()=>show(null))),
    rows.map(r=>h('details',{key:r.id},h('summary',null,date(r.occurred)+' · '+(r.originId?'采纳稿':'人工原话')+' v'+r.revision+' · '+r.body.slice(0,40)),
      pre('记录于 '+date(r.createdAt)+'\n'+r.body+'\n原话快照：'+r.raw),
      row(btn('修订',()=>{setCurrent(r);write(r.body);show(null)}),
        !r.originId&&btn('查看本次发送范围',()=>run(async()=>{check(false);show({...await call('review',{...source(r),model}),model,ref:source(r)})}),!model.trim())),
      r.candidate?.todos.map((t,i)=>h('div',{key:i},r.tasks.find(x=>x.position===i)?.taskId?'已创建 · '+t:
        btn('确认建待办 · '+t,()=>save('task',{...source(r),position:i,confirm:true}),r.revision!==1))))))
}
function History({run,request}){
  const [q,set]=useState({}),[data,result]=useState(null)
  const seq=useRef(0)
  const call=(action,args)=>request('/workbench/history',{action,...args})
  function load(page){
    const ticket=++seq.current
    run(async()=>{
      try{
        const r=await (page?call('page',{token:data.token,page}):call('query',{...q,from:q.from?+new Date(q.from):0,to:q.to?+new Date(q.to):Date.now()}))
        if(seq.current===ticket)result(r)
      }catch(e){if(seq.current===ticket)throw e}
    })
  }
  function print({data}){
    const frame=document.createElement('iframe')
    frame.style.display='none'
    document.body.appendChild(frame)
    const doc=frame.contentDocument
    const table=doc.createElement('table')
    doc.body.appendChild(table)
    for(const line of data){
      const tr=table.insertRow()
      for(const s of line)tr.insertCell().textContent=s
    }
    frame.contentWindow.addEventListener('afterprint',()=>frame.remove(),{once:true})
    frame.contentWindow.print()
  }
  return h('div',null,row(...Object.entries({subject:'主体',operator:'操作者',kind:'事件类别',text:'历史关键字',from:'起始',to:'截至'}).map(([k,v])=>edit(v,q[k]||'',s=>{set({...q,[k]:s});result(null);seq.current++},['from','to'].includes(k)?'datetime-local':'text')),btn('查询历史',()=>load())),
    data&&h('div',null,
      row(date(data.at)+' · '+data.count+' 条'+(data.truncated?'（截断至 5000 条）':''),btn('上一页',()=>load(data.page-1),data.page<=1),'第 '+data.page+' 页',btn('下一页',()=>load(data.page+1),data.count<=100*data.page),
        ...['print','pdf','xlsx'].map(action=>btn(action==='print'?'打印筛选结果':action.toUpperCase(),()=>run(async()=>{const output=await call(action,{token:data.token});if(action==='print')print(output);else file(output)})))),
      data.rows.map((r,i)=>h('div',{key:r.id},(!i||date(r.time).split(' ')[0]!==date(data.rows[i-1].time).split(' ')[0])&&h('h4',null,new Date(r.time).toLocaleDateString()),
        h('details',null,h('summary',null,date(r.time)+' · '+r.actor+' · '+r.kind+' · '+r.subject),pre(r.id+'\n'+r.detail))))))
}

function Memo({request,run,evidence,open}){
  const [parts,set]=useState([]),[template,style]=useState('litigation'),[scale,level]=useState('逐页核读')
  const [tasks,list]=useState([]),[value,show]=useState(null)
  const call=(action,body={})=>request('/review-memo/tasks',{action,...body})
  const load=async()=>list((await call('list')).tasks)
  useEffect(()=>{run(load)},[])
  const seq=useRef(0)
  const {task,blocks}=value||{}
  const active=['running','pausing','assembling'].includes(task?.status)
  const send=(action,args={id:task?.id})=>{
    const i=++seq.current
    run(async()=>{const next=await call(action,args);if(i===seq.current){show(next);if(action==='start')await load()}})
  }
  useEffect(()=>{if(active){const t=setTimeout(()=>send('status'),1100);return ()=>clearTimeout(t)}},[value])
  const modify=(index,p)=>set(parts.map((v,i)=>i===index?{...v,...p}:v))
  return h('div',null,
    h('p',null,'从卷目添加材料，逐件确认类型。言词原话取自页卡转录，摘要与修订请在原页核对后登记。'),
    row(...evidence.map(v=>btn('添加 · '+v.name,()=>run(async()=>{
      const {items}=await request('/materials/catalog',{volumeId:v.id})
      set(old=>old.concat(items.filter(m=>!old.some(x=>x.materialId===m.id)).map(m=>({volume:v.id,materialId:m.id,name:v.name+' · 第'+m.pages.join('、')+'页',type:''}))))
    })))),
    parts.map((v,i)=>h('div',{key:v.materialId,style:flow},v.name,select('类型',v.type,s=>modify(i,{type:s}),[{id:'',name:'请选择'},'文书','表格','图片','言词']),
      h('label',null,h('input',{type:'checkbox',checked:!!v.images,onChange:e=>modify(i,{images:e.target.checked})}),'插入原页图'),btn('移除',()=>set(parts.filter(x=>x!==v))))),
    row(select('模板',template,style,[{id:'litigation',name:'诉讼'},{id:'legal-default',name:'法律通用'},{id:'academic',name:'学术'}]),
      select('审查尺度',scale,level,['逐页核读','争点核对','证据审查']),btn('生成阅卷笔录',()=>send('start',{materials:parts,template,scale}),active||!parts.length||parts.some(v=>!v.type))),
    row(btn('刷新任务',()=>run(load)),...tasks.map(t=>btn(date(t.created)+' · '+t.id.slice(0,6),()=>send('status',{id:t.id})))),
    task&&h('article',null,
      row(({running:'核读中',paused:'暂停',assembling:'装配中',completed:'已生成',pausing:'正在暂停',cancelled:'已取消',stale:'来源已变更，请重建',failed:'生成失败',partial:'存在缺页'})[task.status],
        task.completed+' / '+task.volumes.length,task.error,btn('重查',()=>send('status')),task.status==='running'&&btn('暂停',()=>send('pause')),
        ['running','paused','pausing','assembling'].includes(task.status)&&btn('取消任务',()=>send('cancel')),
        ['paused','cancelled','failed'].includes(task.status)&&btn('恢复',()=>send('resume')),
        task.document&&btn('下载笔录 DOCX',()=>run(async()=>file(await call('download',{id:task.id}))))),
      pre('来源版本 '+task.sourceRevision+'\n'+JSON.stringify(task.coverage||{})),
      blocks.map(b=>h('details',{key:b.materialId},h('summary',null,task.volumes.find(v=>v.materialId===b.materialId).name),
        row(...b.sources.map(s=>btn('打开原页 '+s.page,()=>open(s.volume,s.page)))),
        pre(b.body.map(r=>r.text||r.rows?.map(a=>a.join(' | ')).join('\n')).join('\n'))))))
}
function Closing({request,run,evidence,open}){
  const [data,show]=useState(null),[q,set]=useState({}),[preview,read]=useState('')
  const call=(action,args={})=>request('/cases/closing-materials',{action,...args})
  async function load(){
    const d=await call('read')
    show(d)
    const p=d.prior
    if(p)set({partyId:p.partyId,opponentId:p.opponentId,paper:p.paper,followups:p.sources,doc:p.final?.id,rev:p.final?.revision})
    read(p?.markdown||'')
  }
  useEffect(()=>{run(load)},[])
  if(!data)return null
  const {prior:p,parties,history}=data
  const revision={expectedRevision:p?.document.revision||0,expectedActions:history.length}
  const update=v=>{set({...q,...v});read('')}
  const people=[{id:'',name:'未指定，待补'},...parties.map(r=>({id:r.id,name:r.name+' · '+r.role+' · '+r.id}))]
  const options=[{id:'',name:'选择原件'},...evidence]
  const sources=q.followups||[]
  const clause=(index,d)=>update({followups:sources.map((v,i)=>i===index?{...v,...d}:v)})
  const body={...q,...revision,final:q.doc?{id:q.doc,revision:Number(q.rev)}:null}
  const perform=action=>run(async()=>{await call(action,body);await load()})
  const archived=history.at(-1)?.action==='archive'
  return h('article',null,
    row(select('委托方',q.partyId||'',v=>update({partyId:v}),people),select('对方',q.opponentId||'',v=>update({opponentId:v}),people)),
    row(edit('纸本原件位置',q.paper||'',v=>update({paper:v})),edit('终稿文书 ID',q.doc||'',v=>update({doc:v})),edit('终稿版本',q.rev||'',v=>update({rev:v}),'number')),
    sources.map((s,i)=>h('div',{key:i,style:flow},select('持续义务依据',s.volume,v=>clause(i,{volume:v}),options),edit('原页',s.page,v=>clause(i,{page:Number(v)}),'number'),
      edit('条款原话',s.text,v=>clause(i,{text:v})),btn('打开条款原页',()=>open(s.volume,s.page)),btn('移除此项',()=>update({followups:sources.filter(x=>x!==s)})))),
    row(btn('增加质保或跟进项',()=>update({followups:[...sources,{volume:'',page:1,text:''}]})),btn('预览四块',()=>run(async()=>read((await call('preview',body)).markdown))),
      btn('登记结案稿至文书库',()=>perform('generate'))),
    pre(preview),p&&btn('下载本版 Markdown',()=>file({filename:'结案材料.md',contentBase64:btoa(Array.from(new TextEncoder().encode(p.markdown),v=>String.fromCharCode(v)).join(''))})),
    p&&row('文书 '+p.document.id+' v'+p.document.revision,btn('下载交接清单',()=>run(async()=>file(await call('download',revision)))),
      btn('下载可接手索引',()=>run(async()=>file(await call('index',revision)))),btn(archived?'撤销归档并恢复':'仅归档此索引',()=>perform(archived?'restore':'archive'))),
    pre(history.map(x=>date(x.at)+' '+x.principal+' '+x.action+' v'+x.version).join('\n')))
}
const pages={'阅卷笔录':Memo,'工作日志':Logs,'结案交接':Closing,'历史报告':History}
export function WorkProducts({caseId,api,evidence}){
  const [panel,set]=useState(''),[err,fail]=useState(''),[page,show]=useState(null)
  const live=useRef(true)
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  async function request(path,args){
    const result=await api(path,{...args,caseId})
    if(!live.current)throw Error('已切换案件')
    return result
  }
  const run=async fn=>{fail('');try{await fn()}catch(e){if(live.current)fail(e.message)}}
  const open=(volumeId,page_start)=>run(async()=>{
    const {rows}=await request('/materials/pages',{volumeId,page_start,page_end:page_start})
    show('当前原页 '+page_start+' · '+volumeId+'\n'+rows[0].layers.transcript.text)
  })
  return h('section',{'data-work-products':true,style:{border:'1px solid var(--ds-border)',padding:12,borderRadius:8,marginBlock:12,overflowWrap:'anywhere'}},
    row(...Object.keys(pages).map(k=>btn(k,()=>{set(k===panel?'':k);show(null);fail('')}))),
    err&&h('p',{role:'alert'},err),page&&h('article',null,btn('关闭原页',()=>show(null)),pre(page)),
    panel&&h(pages[panel],{request,run,open,evidence:evidence||[]}))
}
