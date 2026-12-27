import {useState,useEffect} from 'react'

const pretty=value=>JSON.stringify(value,null,2)
const blank={title:'',sources:[{sid:'s1',document:'',locator:'',quote:''}],
  events:[{id:'e1',title:'',date:'',note:'',src_sids:['s1'],factualState:'unreviewed'}],spans:[]}

export function NlvTimelineSection({api,threadId}){
  const [open,toggle]=useState(false),[error,report]=useState(''),[busy,setBusy]=useState(false)
  const [engine,choose]=useState('auto'),[path,setPath]=useState(''),[text,edit]=useState(pretty(blank))
  const [planId,plan]=useState(''),[record,show]=useState(null),[previous,remember]=useState(''),[preview,view]=useState('')
  const [agreed,agree]=useState(false),[checks,check]=useState([])
  const [layout,selectLayout]=useState('figure')
  const running=record?.status==='running',result=record?.result
  const review=result?.review??[],locked=running||busy
  function reset(clearPlan=true){
    if(clearPlan)plan('')
    check([]);report('');view('');show(null);agree(false)
  }
  async function run(fn){
    setBusy(true);report('')
    try{await fn()}catch(e){report(e.message||String(e))}finally{setBusy(false)}
  }
  const query=id=>'?threadId='+encodeURIComponent(threadId)+'&runId='+id
  const submit=workbench=>api('viz-run/start',{threadId,workbench,confirmed:true})
  const source=()=>path?{path}:{map:JSON.parse(text)}
  async function svg(id){
    const file=await api('viz-run/artifact'+query(id)+'&name=timeline.svg&encoding=base64')
    return 'data:image/svg+xml;base64,'+file.contentBase64
  }
  async function launch(action){
    const {runId}=await submit({action,engine,...source(),planId})
    reset(action==='plan');show({runId,status:'running'})
  }
  async function archive(output){
    const {runId}=await submit({action:'archive',id:result.sourceId||record.runId,engine,...source(),layout,output})
    reset();show({runId,status:'running'})
  }
  async function download(name){
    const data=await api('viz-run/artifact'+query(record.runId)+'&encoding=base64&name='+encodeURIComponent(name))
    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(data.contentBase64),c=>c.charCodeAt(0))]))
    const link=document.createElement('a');link.download=name;link.href=url;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),1500)
  }
  async function reopen(id){
    const entry=await submit({action:'open',id})
    reset();choose(entry.engine);edit(pretty(entry.map));setPath(entry.path||'')
    if(entry.record.result.layout)selectLayout(entry.record.result.layout)
    show(entry.record);remember(entry.previous)
    if(['planned','redo'].includes(entry.record.result.status))plan(entry.record.runId)
    if(entry.record.files.includes('timeline.svg'))view(await svg(entry.record.runId))
  }
  useEffect(()=>{
    if(!running)return
    let dead=false,timer
    async function poll(){
      try{
        const next=await api('viz-run/status'+query(record.runId))
        if(dead)return
        show(next)
        if(next.status==='running'){timer=setTimeout(poll,450);return}
        if(next.status!=='done')return
        if(['planned','redo'].includes(next.result.status))plan(next.runId)
        const entry=await submit({action:'open',id:next.runId})
        if(dead)return
        remember(entry.previous)
        if(next.files.includes('timeline.svg')){
          const uri=await svg(next.runId)
          if(!dead)view(uri)
        }
      }catch(e){if(!dead){report(e.message);show({...record,status:'unknown'})}}
    }
    poll()
    return ()=>{dead=true;clearTimeout(timer)}
  },[running,record?.runId])
  async function deliver(){
    const ack=await submit({action:'ack',engine,...source(),id:record.runId,checks:review.map(row=>row.id)})
    show(ack.record)
  }
  return <section className="jv-page jv-workbench">
    <button aria-expanded={open} onClick={()=>toggle(!open)}>时间轴工作台</button>
    {open&&(!threadId?<p>请先选择已绑定工作区的对话。</p>:<>
      <p>按材料填写来源和摘录，发生状态核实后填写 occurred。未知日期请留空。双方泳道按原告、被告排序，逐侧填写 id、label、confirmed 和独立来源 sourceSid。</p>
      <fieldset disabled={locked}>
        <legend>事实清单与版式</legend>
        <label className="jv-field">排版脚本<select value={engine} onChange={e=>{reset();choose(e.target.value)}}>
          <option value="auto">三形态自动 · viz-timeline-master/pipeline.py</option>
          <option value="vertical">纵向多列 · viz-litigation-redraw/render_vcolumns.py</option>
        </select></label>
        <label className="jv-field">工作区 JSON 相对路径（留空时使用下方清单）<input value={path} onChange={e=>{reset();setPath(e.target.value)}}/></label>
        <label className="jv-field">事实清单 JSON<textarea rows={14} value={text} readOnly={!!path}
          onChange={e=>{reset(false);edit(e.target.value)}}/></label>
        <label><input type="checkbox" checked={agreed} onChange={e=>agree(e.target.checked)}/>已核对输入并同意本次运行随包脚本。脚本没有操作系统级沙箱。</label>
        <div><button disabled={!agreed} onClick={()=>run(()=>launch('plan'))}>计算逐项容量</button>
          <button disabled={!agreed||!planId} onClick={()=>run(()=>launch('render'))}>按计划渲染</button>
          <button onClick={()=>run(()=>reopen(undefined))}>重开最近任务</button>
          {previous&&<button onClick={()=>run(()=>reopen(previous))}>查看此前图件</button>}</div>
      </fieldset>
      {(running||record?.status==='unknown')&&<button onClick={()=>run(async()=>show(await api('viz-run/cancel',{threadId,runId:record.runId})))}>取消排版</button>}
      {error&&<p role="alert">{error}</p>}
      {record&&<section><strong role="status">{record.status} · {record.stages?.join(' → ')}</strong>
        {result&&<><p>{result.plan.kind} · {result.plan.form} {result.plan.cols?'每侧 '+result.plan.cols+' 列':''} {result.plan.estimatedPages?'估计 '+result.plan.estimatedPages+' 页，实际交付为连续 SVG':''}</p>
          {result.warnings?.filter(warning=>result.status!=='delivered'||!warning.startsWith('checkpoint 未全部确认')).map((warning,i)=><p key={i}>{warning}</p>)}
          <ul>{Object.entries(result.capacities||{}).map(([id,row])=><li key={id}>{id} · 最多 {row.cap} 字</li>)}</ul>
          {result.redo?.map(row=><p key={row.id} role="alert">{row.id} 已写 {row.length} 字，容量 {row.cap} 字。{row.reason}</p>)}</>}
        {(result?.status==='delivered'||result?.sourceId)&&<fieldset disabled={locked}>
          <legend>落档与溯源</legend>
          <label>排版起始档<select value={layout} onChange={e=>selectLayout(e.target.value)}>
            <option value="figure">自动阶梯 · figure</option><option value="dated_v2">精确时点 · dated_v2</option>
            <option value="spans_v2">期间比例 · spans_v2</option><option value="vcolumns">纵向分页 · vcolumns</option>
          </select></label>
          <p>沿用已逐项核对的输入。日期比例无法容纳时回到编号型，含期间时保留期间图。</p>
          <button onClick={()=>run(()=>archive('pages'))}>分页出图</button>
          <button onClick={()=>run(()=>archive('export'))}>五格式导出</button>
          {result.sourceId&&<>
            <p>本次起始档 {result.layout} · 实际 {result.plan.kind} {result.plan.form} · 成页 {result.pages.length} 页</p>
            <p>{result.screening}</p>
            {result.blocked?<p role="alert">草稿 · 停止交付。{result.alerts.join('、')}。请在工作区制作脱敏副本，复核后重新排版。</p>:<>
              {result.status==='partial'&&<p role="alert">部分交付，未生成项见下表和警告。</p>}
              <button onClick={()=>run(()=>download('timeline.svg'))}>连续 SVG</button>
              {result.pages.map((page,i)=><button key={page.file} onClick={()=>run(()=>download(page.file))}>A4 第 {i+1} 页</button>)}
              <button onClick={()=>run(()=>download('trace.md'))}>溯源 Markdown</button>
              {result.trace.word==='ready'?<button onClick={()=>run(()=>download('trace.docx'))}>溯源索引三线表</button>:<p>Word 未生成，可下载同内容 Markdown。{result.trace.reason}</p>}
            </>}
            {result.formats.map(row=><p key={row.format}>{row.format} · {row.status==='ready'?'已生成':row.status==='draft'?'草稿':'生成失败'} · {row.note}
              {row.layout_reflowed?' · 重新排版，非同版存储':''}
              {row.file&&<button onClick={()=>run(()=>download(row.file))}>下载 {row.format}</button>}</p>)}
          </>}
        </fieldset>}
        {preview&&<img src={preview} style={{width:'100%'}} alt="当前时间轴"/>}
        {review.length>0&&<fieldset disabled={busy}><legend>交付前逐项核对未上图内容</legend>
          <p>图中仅展示所选事项及摘录，请结合原始材料核实。</p>
          {review.map((row,i)=><div key={row.id}>
            <strong>{row.id} · {row.head} {row.note}</strong>
            <blockquote>{row.quote}</blockquote>
            <p>未上图　{row.omitted.join(' / ')||'无另列片段'}</p>
            {row.hits.length>0&&<strong>请核实　{row.hits.map(h=>h.join(' ')).join(' / ')}</strong>}
            <label><input type="checkbox" disabled={result.status==='delivered'} checked={result.status==='delivered'||!!checks[i]}
              onChange={e=>check(Object.assign([...checks],{[i]:e.target.checked}))}/>已核对 {row.id}</label>
          </div>)}
          {result.status==='draft'?<button disabled={!review.every((_,i)=>checks[i])} onClick={()=>run(deliver)}>确认交付</button>:
            <button onClick={()=>run(async()=>{const link=document.createElement('a');link.download='timeline.svg';link.href=await svg(record.runId);link.click()})}>下载已确认时间轴</button>}
        </fieldset>}
        <details><summary>任务日志与完整结果 JSON</summary><pre style={{whiteSpace:'pre-wrap'}}>{pretty(record)}</pre></details>
      </section>}
    </>)}
  </section>
}
