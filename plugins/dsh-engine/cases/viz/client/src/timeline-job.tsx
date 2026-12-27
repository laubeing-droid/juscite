import {SourcePages} from './source-pages'
import React,{useState,useEffect,useRef} from 'react'

const sheets=['verdicts','parts','skeleton','items']
const material=()=>({id:crypto.getRandomValues(new Uint32Array(4)).join('-'),name:'',version:'',medium:'text',locator:'',text:''})
const format=(x)=>JSON.stringify(x,null,2)
const numbers=s=>{if(!s.trim())throw Error('请填写序号或明确选择全部');return s.trim()==='全部'?'all':s.split(/[,，]/).map(Number)}

function TimelineMaterialsEditor({sources,setSources,job,run,btn,input,start}){
  return <details open={!job}><summary>新建任务 · 录入原件版本和原文</summary>
    {sources.map((s,i)=>{
      const change=(field,value)=>setSources(all=>all.map(row=>row.id===s.id?{...row,[field]:value}:row))
      return <fieldset key={s.id}><legend>材料 {i+1}</legend>
        <input type="file" accept=".txt,.md" onChange={e=>{const f=e.target.files[0];if(f)run(async()=>{if(f.size>1200000)throw Error('请分段导入');change('text',new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()));change('name',f.name)})}}/>
        {input('材料名称',s.name,v=>change('name',v))}{input('版本',s.version,v=>change('version',v))}{input('原页或段落',s.locator,v=>change('locator',v))}
        <select value={s.medium} aria-label="原件介质" onChange={e=>change('medium',e.target.value)}><option value="text">文字</option><option value="image">图片转写</option><option value="ocr">OCR 待核</option></select>
        <textarea aria-label="材料原文" value={s.text} onChange={e=>change('text',e.target.value)}/>
        {sources.length>1&&btn('移除本项',()=>setSources(sources.filter(a=>a!==s)))}
      </fieldset>
    })}
    {btn('添加材料',()=>setSources([...sources,material()]))}{btn('确认新建并读取',start)}
  </details>
}

function TimelineSheetsPanel({job,st,sheetsText,setText,parts,setParts,title,setTitle,mark,setMark,model,setModel,btn,input,step}){
  return <details open><summary>人工核对与更正 · 保留原句号</summary>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,260px),1fr))',gap:16}}>
      <aside style={{whiteSpace:'pre-wrap',maxHeight:'60vh',overflow:'auto'}}>
        {job.scope.map(i=>{
          const loc=st.anchors?.[i],source=st.bindings[st.origin[i]], block=loc&&source.blocks.find(b=>b.page===loc.page&&b.block===loc.block)
          return <div key={i}><p>{source?.name} · 句{i} · {st.sentences[i]}</p>
            {block&&<details><summary>{source.unit} {loc.page} · 块 {loc.block} · 同文第 {loc.occurrence} 次 · {loc.unverified?'读图待核':'原文'}</summary>{block.raw}</details>}
          </div>
        })}
      </aside>
      <div>{sheets.map((name,i)=><div key={name}>
        <label className="jv-field">{['逐句判定，每句须有布尔值与理由','事实分段','时间骨架，不补日','标题卡片，只可删减'][i]}
          <textarea value={sheetsText[name]||''} rows={6} onChange={e=>setText({...sheetsText,[name]:e.target.value})}/>
        </label>
        {btn('查看 '+name+' 格式',()=>step('shape',{name}))}
        {i===1&&<>{btn('律师核对判定和分段，生成清单',()=>step('offer',{checked:true,verdicts:JSON.parse(sheetsText.verdicts),parts:JSON.parse(sheetsText.parts)}))}
          {job.parts.length===1?'仅一部分':input('纳入部分序号（全部或用逗号分隔）',parts,setParts)}
          <p>只在确认计算预算时采用上述部分选择。</p>
          {btn('计算预算',()=>step('budget',{selection:job.parts.length===1?'all':numbers(parts)}))}</>}
        {i===2&&<>{btn('核对时间并计算容量',()=>step('capacity',{checked:true,skeleton:JSON.parse(sheetsText.skeleton)}))}
          <p>每卡上限 {st.cap||'待计算'} · 标题上限 {st.cap_title||'待计算'}</p>
          {input('时间轴标题',title,setTitle)}{btn('确认标题',()=>step('title',{title}))}
          {st.style==='奇川风'&&<><label>强调事项<select value={mark} onChange={e=>setMark(e.target.value)}><option value="">未回答</option><option value="0">不强调</option>
            {job.skeleton.map(row=><option key={row.id} value={row.id}>{row.id} · {row.raw}</option>)}</select></label>
            {btn('确认强调选择',()=>step('mark',{selection:mark==='0'?'none':mark}))}
            {input('建议模型 provider/model',model,setModel)}
            <p>仅发送已选骨架的编号和时间原文。请先检查保密范围，建议要经人工确认。</p>
            {btn('授权发送以上时间原文，交模型建议强调',()=>step('mark',{generate:true,confirmModel:true,model}))}
            {job.markProposal&&<p>建议 {job.markProposal.id} · {job.markProposal.reason}{btn('核对后采用强调建议',()=>step('mark',{selection:job.markProposal.id,acceptSuggestion:true}))}</p>}
            <p>当前强调 · {st.emphasis||'无'} · {st.emphasis_source||'未确认'}</p></>}</>}
        {i===3&&btn('核对卡片并生成预览',()=>step('render',{checked:true,items:JSON.parse(sheetsText.items)}))}
      </div>)}</div>
    </div>
  </details>
}

function TimelineRenderOutput({job,st,preview,jump,setJump,location,latest,btn,step,download}){
  return <>
    {job.render&&<>
      {btn('查看 SVG 预览',()=>download(job.render,'timeline.svg',true))}
      {preview&&<img src={preview} alt="时间轴预览" style={{maxWidth:'100%'}}/>}
      <h3>原文索引</h3>
      {job.render.trace.rows.map(row=><div key={row.eventId}><strong>{row.no}. {row.head}（{row.eventId}）</strong>
        {row.sources.map(ref=><button key={ref.sid} onClick={()=>setJump(ref)}>定位 · {ref.name} {ref.locator} 句{ref.sid}</button>)}</div>)}
      {jump&&<aside ref={location} tabIndex={-1} aria-label="引用原文">{jump.name} · {jump.sourceId} · {jump.version} · {jump.locator} · {jump.medium!=='text'?'待原件复核':'原文'}
        <p><mark>{jump.quote}</mark></p>{jump.raw&&<><pre style={{whiteSpace:'pre-wrap'}}>{jump.raw}</pre><p>派生句 · {jump.derived}</p></>}</aside>}
      <h3>删减与限制核对</h3><pre style={{whiteSpace:'pre-wrap'}}>{format(job.render.trace.omissions)}</pre>
      {!st.omission_review?.acked&&btn('已逐条核对删减与限制',()=>step('ack',{reviewed:true}))}
      {job.ready&&job.render.files.map(f=><span key={f}>{btn('下载 '+f,()=>download(job.render,f))}</span>)}
    </>}
    <details><summary>历史图 · 已过期，不作当前版本</summary>{job.history.map(v=><p key={v.runId}>版本 {v.revision} {v.files.map(f=><span key={f}>{btn(f,()=>download(v,f))}</span>)}</p>)}</details>
    {btn('检查下一步',()=>step('next'))}{btn('查看步骤',()=>step('steps'))}{btn('计时',()=>step('time'))}
    <details><summary>逐阶段记录</summary>{job.runs.map(r=><details key={r.revision}><summary>{r.revision} · {r.command} · {r.status}</summary><pre style={{whiteSpace:'pre-wrap'}}>{r.error} {r.stdoutTail}{r.stderrTail}</pre></details>)}</details>
    {latest&&<pre style={{whiteSpace:'pre-wrap'}}>{latest.command} · {latest.status}{'\n'}{latest.stderrTail}{latest.stdoutTail}</pre>}
  </>
}

function TimelineOptionsPanel({job,st,busy,files,setFiles,spans,setSpans,style,setStyle,formats,setFormats,setParts,model,setModel,command,setCommand,picked,btn,input,step,apply}){
  return <>
    <fieldset disabled={busy}><legend>合并选择 · 重新应用会作废下游底稿并保留历史图</legend>
      {job.materials.map((m,i)=><p key={m.id}>{i+1}. {m.name} · {m.version} · {m.locator}</p>)}
      {job.materials.length>1?input('材料序号，以逗号分隔',files,setFiles):'单材料已选'}
      <p>{st.pick_r2?.map(v=>v.id+'. '+v.label).join(' / ')}</p>
      {st.pick_r2?.length===1?'只有一个时间档，默认全选':input('时间档序号，先选材料可查看编号',spans,setSpans)}
      {btn('先选材料并查看时间档',()=>step('pick',{selection:job.materials.length===1?'all':numbers(files)}))}
      <label>受众<select value={style} onChange={e=>setStyle(e.target.value)}><option value="">未回答 · 草稿</option><option value="1">法庭或内部 · 奇川风（采用默认）</option><option value="2">对外分享 · 歸藏风</option><option value="3">印刷 · 白描</option></select></label>
      {['svg','png','drawio','pptx','vsdx'].map(f=><label key={f}><input type="checkbox" checked={formats.includes(f)} onChange={e=>setFormats(e.target.checked?[...formats,f]:formats.filter(k=>k!==f))}/>{f}</label>)}
      <button type="button" onClick={()=>{setFiles('全部');setSpans('全部');setStyle('1');setFormats(['svg','pptx']);setParts('全部')}}>采用默认选项 · 全部材料、时间和部分，奇川风，SVG 与 PPTX</button>
      {btn('按以上选择执行并列出所选原文',apply)}
      <p>已记录受众风格 {st.style||'未确认'} · {st.formats?.join(' / ')}</p>
    </fieldset>
    <details><summary>模型辅助 · 逐句生成待核候选</summary>
      {input('模型 provider/model',model,setModel)}
      <select value={command} onChange={e=>setCommand(e.target.value)} aria-label="模型阶段"><option value="offer">逐句判定</option><option value="capacity">时间精度和骨架</option><option value="render">卡片删减</option></select>
      <p>将逐句发送以下编号与原文，仅补缺口。单句错误重试两次。请先审查保密范围和目标模型。</p>
      {picked?.map(i=><p key={i}>{i} · {st.sentences[i]}</p>)}
      {job.failed.map(row=><p key={row.i}>句 {row.i} · {row.error} · 尝试 {row.attempts} 次</p>)}
      {btn(job.failed.length?'确认外发并重试该段':'确认外发，生成待核候选',()=>step(command,{generate:true,confirmModel:true,model}))}
    </details>
  </>
}

export function TimelineJob({api,threadId,attachSourcePage}){
  const [job,setJob]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [sources,setSources]=useState(()=>[material()]),[files,setFiles]=useState(''),[spans,setSpans]=useState('')
  const [parts,setParts]=useState(''),[style,setStyle]=useState(''),[title,setTitle]=useState(''),[mark,setMark]=useState('')
  const [formats,setFormats]=useState([]),[model,setModel]=useState(''),[command,setCommand]=useState('offer')
  const [sheetsText,setText]=useState({}),[preview,setPreview]=useState(''),[jump,setJump]=useState(null)
  const location=useRef(null),current=useRef(null),stopped=useRef(false), key='viz-timeline:'+threadId
  const send=(path,payload)=>api('viz-timeline/'+path,{threadId,...payload}), st=job?.state||{}, latest=job?.runs.at(-1)
  function receive(j){
    const prev=current.current
    if(prev?.jobId!==j.jobId){setFiles('');setSpans('');setStyle('');setFormats([]);setParts('');setMark('')}
    current.current=j;setJob(j);localStorage.setItem(key,j.jobId)
    setText(old=>Object.fromEntries(sheets.map(n=>[n,prev?.jobId===j.jobId&&format(prev[n])===format(j[n])&&old[n]!==undefined?old[n]:format(j[n])])))
    setPreview('');setJump(null); if(j.runs.at(-1)?.status==='failed')setError(j.runs.at(-1).error); return j
  }
  const run=async fn=>{stopped.current=false;setBusy(true);setError('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
  const refresh=async id=>receive(await send('status',{jobId:id}))
  useEffect(()=>{const id=localStorage.getItem(key);if(id&&threadId)run(()=>refresh(id))},[threadId])
  useEffect(()=>{if(jump)location.current?.focus()},[jump])
  const step=async(cmd,params={})=>{if(stopped.current)throw Error('已取消');const j=current.current,u=await send('command',{jobId:j.jobId,expectedRevision:j.revision,confirmed:true,command:cmd,params});receive(u);const r=u.runs.at(-1);if(!['candidate','done'].includes(r.status))throw Error(r.error||r.status)}
  const cancel=async()=>{stopped.current=true;const id=current.current.jobId,v=await send('status',{jobId:id});if(v.active)receive(await send('command',{jobId:id,expectedRevision:v.revision,cancel:true}))}
  const start=async()=>{receive(await send('start',{materials:sources}));await step('read')}
  const apply=async()=>{if(!style||!formats.length)throw Error('请明确选择受众和格式，或选择采用默认');await step('pick',{selection:job.materials.length===1?'all':numbers(files)});await step('span',{selection:current.current.state.pick_r2?.length===1?'all':numbers(spans)});await step('style',{audience:Number(style)});await step('formats',{formats});await step('scope')}
  const btn=(text,fn)=><button type="button" disabled={busy||!threadId} onClick={()=>run(fn)}>{text}</button>
  const input=(label,value,change)=><label className="jv-field">{label}<input value={value} onChange={e=>change(e.target.value)}/></label>
  const picked=command==='offer'?job?.scope:command==='capacity'?st.picked_sids:job?.skeleton.map(it=>it.src_sids[0])
  const download=async(result,name,show=false)=>{const data=await send('artifact',{jobId:job.jobId,runId:result.runId,name,encoding:'base64'});if(show){setPreview('data:image/svg+xml;base64,'+data.contentBase64);return}const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(data.contentBase64),x=>x.charCodeAt(0))])),l=document.createElement('a');l.href=url;l.download=name;l.click();setTimeout(()=>URL.revokeObjectURL(url),1200)}
  return <details className="jv-page">
    <summary>材料时间轴 · 逐句核对与溯源</summary>
    {job?.materials[0]?.readingGaps?.map((gap,i)=><p key={i}>原件缺口 · {gap}</p>)}
    {!threadId&&<p>请先打开已授权的工作区会话。</p>}
    <p>仅所选句经确认后送至指定模型，其余步骤本机执行随包脚本。工作目录和参数受限，脚本没有独立系统沙箱。</p>
    {error&&<p role="alert">{error}</p>}
    <SourcePages threadId={threadId} api={api} disabled={busy} attachSourcePage={attachSourcePage} adopt={async readRunId=>{receive(await send('start',{readRunId}));await step('read')}}/>
    <TimelineMaterialsEditor sources={sources} setSources={setSources} job={job} run={run} btn={btn} input={input} start={start}/>
    {job&&<>
      <p>版本 {job.revision} · {job.ready?'已核对，可下载':'草稿 / 待确认'} · 下一步 {job.next||'核对产物'} {job.stale.join(' ')}</p>
      {btn('刷新底稿',()=>refresh(job.jobId))}{(busy||job.active)&&<button onClick={()=>cancel().catch(e=>setError(e.message))}>取消当前段</button>}
      <TimelineOptionsPanel job={job} st={st} busy={busy} files={files} setFiles={setFiles} spans={spans} setSpans={setSpans} style={style} setStyle={setStyle} formats={formats} setFormats={setFormats} setParts={setParts} model={model} setModel={setModel} command={command} setCommand={setCommand} picked={picked} btn={btn} input={input} step={step} apply={apply}/>
      <TimelineSheetsPanel job={job} st={st} sheetsText={sheetsText} setText={setText} parts={parts} setParts={setParts} title={title} setTitle={setTitle} mark={mark} setMark={setMark} model={model} setModel={setModel} btn={btn} input={input} step={step}/>
      <TimelineRenderOutput job={job} st={st} preview={preview} jump={jump} setJump={setJump} location={location} latest={latest} btn={btn} step={step} download={download}/>
    </>}
  </details>
}
