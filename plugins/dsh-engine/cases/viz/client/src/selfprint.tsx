import React,{useState,useEffect} from 'react'

const forms={'quick-map':'事件表',timeline:'时间轴',graph:'关系边表',outline:'提纲'}
const material=()=>({id:crypto.getRandomValues(new Uint32Array(4)).join('-'),version:'',name:'',locator:'',medium:'text',text:'',chosen:true})
const json=x=>JSON.stringify(x,null,2)

function SelfprintJobView({job,busy,txt,items,setTxt,setItems,button,cancel,open,download}){
  return <section>
    <h4>当前 {forms[job.template.slice(10)]} · v{job.revision} · {job.ready?'已人工复核':'草稿'} · 下一步 {job.next}</h4>
    {busy||job.active?<button onClick={cancel}>取消当前阶段</button>:button('核验当前版本','next')}
    <button disabled={busy} onClick={()=>open(job.jobId)}>刷新进度</button>
    <details><summary>来源与阶段记录</summary><pre style={{whiteSpace:'pre-wrap'}}>{json(job.materials)}{'\n'}{json(job.runs.map(r=>[r.revision,r.command,r.status,r.error]))}</pre></details>
    {job.stale.length>0&&<p role="alert">需重新读取：{job.stale.join('、')}</p>}
    {job.redo?.map((r,i)=><p key={i} role="alert">{r.field} · {r.reason} {r.detail?.join(' ')}</p>)}
    {job.state.sentences?.map((s,i)=><p id={'n24-sid-'+i} key={i}><b>{i}</b> · {job.state.origin[i]} · {s}</p>)}
    <label>逐句填写「句号 Y或N 理由」<textarea style={{width:'100%'}} rows={6} value={txt} onChange={e=>setTxt(e.target.value)}/></label>
    {button('确认判定并检查','offer',()=>({checked:true,txt}))}
    <label>事项 JSON 数组<textarea rows={8} style={{width:'100%'}} value={items} onChange={e=>setItems(e.target.value)}/></label>
    {button('检查并生成草稿','render',()=>({checked:true,items:JSON.parse(items)}))}
    {job.render&&!job.ready&&button('原文逐项核对完成','ack',()=>({reviewed:true}))}
    {[job.render,...job.history].filter(Boolean).map(r=><details key={r.runId} open={!r.invalidated}><summary>v{r.revision} · {r.invalidated?'历史快照，当前已失效':r.checked?'已复核':'待复核'}</summary>
      {r.files.map(name=><button key={name} onClick={()=>download(r,name)}>下载 {name}</button>)}
      {r.trace.rows.map(x=><details key={x.eventId}><summary>{x.eventId} · {x.name} · {x.sourceId} / {x.version} · {x.locator} {x.unverified?'影像待核':''}</summary><p>{x.label}</p><blockquote>{x.raw}</blockquote>
        {!r.invalidated&&<button onClick={()=>document.getElementById('n24-sid-'+x.i)?.scrollIntoView({block:'center'})}>定位到第 {x.i} 句</button>}</details>)}
    </details>)}
  </section>
}

export function SelfprintPanel({api,threadId}){
  const [form,F]=useState('quick-map'),[job,J]=useState(null),[shape,S]=useState(null)
  const [sources,rows]=useState(()=>[material()]),[busy,B]=useState(false),[message,M]=useState('')
  const [txt,T]=useState(''),[items,I]=useState(''),[ids,remember]=useState([]), store='selfprint-'+threadId
  const send=(path,body)=>api('viz-timeline/'+path,{threadId,...body})
  const run=async fn=>{M('');B(true);try{await fn()}catch(e){M(e.message)}finally{B(false)}}
  const receive=value=>{
    J(value);S(value.shape);F(value.template.slice(10))
    const last=value.runs.at(-1)
    if(last?.status==='failed'||last?.status==='cancelled')M(last.error)
    if(job?.jobId!==value.jobId||(last?.status==='done'&&last.command==='read')){
      T(value.verdicts.map(x=>x.i+' '+(x.is_event?'Y':'N')+' '+x.why).join('\n')||value.state.sentences?.map((_,i)=>i+'  ').join('\n')||'')
      I(value.items.length?json(value.items):'')
    }
  }
  const open=id=>run(async()=>{receive(await send('status',{jobId:id}));rows([material()])})
  useEffect(()=>{const keys=(localStorage.getItem(store)||'').split(',').filter(Boolean);remember(keys);if(threadId&&keys[0])open(keys[0])},[threadId])
  const command=(j,cmd,params={})=>send('command',{jobId:j.jobId,expectedRevision:j.revision,confirmed:true,command:cmd,params})
  const chosen=()=>sources.filter(x=>x.chosen)
  const start=()=>run(async()=>{
    const created=await send('start',{type:'selfprint-'+form,materials:chosen()}); receive(created)
    const keys=[created.jobId,...ids].slice(0,40); remember(keys);localStorage.setItem(store,keys.join(',')); receive(await command(created,'read'))
  })
  const button=(title,cmd,params=()=>({}))=><button disabled={busy} onClick={()=>run(async()=>receive(await command(job,cmd,params())))}>{title}</button>
  const cancel=async()=>{try{const now=await send('status',{jobId:job.jobId});if(now.active)receive(await send('command',{jobId:now.jobId,expectedRevision:now.revision,cancel:true}));else M('尚无运行中阶段，请刷新进度')}catch(e){M(e.message)}}
  const download=(rev,name)=>run(async()=>{
    const data=await send('artifact',{jobId:job.jobId,runId:rev.runId,name,encoding:'base64'}), a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(data.contentBase64),c=>c.charCodeAt(0))])); a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  })
  return <details className="jv-page"><summary>四模板工作台 · 逐句判定与来源复核</summary>
    {!threadId?<p>请先打开工作区会话</p>:<>
      <p>仅在本机处理。Y 代表已发生的具体事项，N 保留未纳入理由。只查看格式不会创建作业或调用模型。</p>
      <select aria-label="新任务模板" disabled={busy} value={form} onChange={e=>{F(e.target.value);S(null)}}>{Object.entries(forms).map(([id,l])=><option key={id} value={id}>{l}</option>)}</select>
      <button disabled={busy} onClick={()=>run(async()=>S((await send('command',{type:'selfprint-'+form,command:'shape',confirmed:true})).shape))}>查看阶段字段和判据</button>
      {shape&&<section><strong>{shape.title} · 字段与判据</strong><pre style={{whiteSpace:'pre-wrap'}}>{json(shape.stages)}{'\n'}{json(shape.example)}</pre><details><summary>原时间线四份 JSON 规程</summary><pre style={{whiteSpace:'pre-wrap'}}>{json(shape.reference)}</pre></details></section>}
      <fieldset disabled={busy}><legend>本次材料 · 重开后换源请重新输入，保留原 ID 可追踪版本</legend>
        {sources.map((s,i)=>{const change=(k,v)=>rows(old=>old.map((x,j)=>i===j?{...x,[k]:v}:x)); return <div key={i}><label><input type="checkbox" checked={s.chosen} onChange={e=>change('chosen',e.target.checked)}/>选用 {i+1}</label>
          {Object.entries({id:'材料 ID',name:'名称',version:'版本',locator:'页码或定位'}).map(([k,l])=><label key={k}>{l}<input value={s[k]} onChange={e=>change(k,e.target.value)}/></label>)}
          <label>来源<select value={s.medium} onChange={e=>change('medium',e.target.value)}><option value="text">原文</option><option value="ocr">转写待核</option></select></label>
          <textarea aria-label="材料正文" style={{width:'100%'}} value={s.text} onChange={e=>change('text',e.target.value)}/></div>})}
        <button onClick={()=>rows([...sources,material()])}>增加来源</button><button onClick={start}>新建并读入</button>
        {job&&button('以勾选材料替换当前来源','read',()=>({materials:chosen()}))}
      </fieldset>
      {ids.map(id=><button key={id} disabled={busy} onClick={()=>open(id)}>继续 {id.slice(0,8)}</button>)}
      {message&&<p role="alert">{message}</p>}
      {job&&<SelfprintJobView job={job} busy={busy} txt={txt} items={items} setTxt={T} setItems={I} button={button} cancel={cancel} open={open} download={download}/>}
    </>}
  </details>
}
