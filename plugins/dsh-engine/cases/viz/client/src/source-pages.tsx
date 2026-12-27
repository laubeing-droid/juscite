import React,{useEffect,useState} from 'react'

function SourceReportView({report,task,threadId,busy,running,preview,manual,numbering,setManual,setNumbering,setDirty,btn,get,attachSourcePage,launch,adopt,dirty}){
  return <>
    {report.sources.map(source=>{
      const id=source.sourceId
      return <details key={id}><summary>{source.name} · {source.pages.length}/{source.pageCount??'?'} · {source.error||source.gaps.length+' 项待核'}</summary>
        <p style={{overflowWrap:'anywhere'}}>{id} · {source.version}</p>
        {source.gaps.map((gap,i)=><p key={i}>{gap}</p>)}
        {source.markdown&&btn('下载逐页存档',()=>get(source.markdown))}
        {source.sentences&&btn('下载规范化切句稿',()=>get(source.sentences))}
        {source.pages.map(row=><details key={row.page}><summary>{source.unit} {row.page} · {({text:'文字',unread:'未读',manual:'校正稿',ocr:'本机 OCR'})[row.status]} {row.error||row.previewError}</summary>
          {row.preview&&<>
            {btn('核对页图',()=>get(row.preview,true))}
            {btn('下载页图',()=>get(row.preview))}
            {preview?.name===row.preview&&<>
              <img style={{maxWidth:'100%'}} src={preview.url} alt={source.name+' 第 '+row.page+' 页'}/>
              <p>只把当前页放入对话草稿。发送可能外传材料，请在发送前核查保密范围及模型看图能力。尚未发送或转写。</p>
              {attachSourcePage?btn('确认将此页作为模型读图附件加入草稿',()=>attachSourcePage(threadId,task.runId,row.preview)):<p>当前未开启模型附件</p>}
            </>}
          </>}
          {row.blocks.map(b=><div key={b.block}><p>块 {b.block} · 同文第 {b.occurrence} 次 · {b.unverified?'未经原件逐字核验':'文字层'}</p>
            <pre style={{whiteSpace:'pre-wrap'}}>{b.raw}</pre><p>派生稿 · {b.derived}</p></div>)}
          {row.medium==='image'&&<label className="jv-field">人工校正稿（仍须回原件复核）
            <textarea disabled={busy||running} onInput={()=>setDirty(true)} value={manual[id]?.[row.page]??''} onChange={e=>setManual({...manual,[id]:{...manual[id],[row.page]:e.target.value}})}/>
          </label>}
        </details>)}
        <label className="jv-field">页码及印刷编号核对（可选，单独填原件总数）
          <textarea disabled={busy||running} onInput={()=>setDirty(true)} value={numbering[id]||''} placeholder='{"pages_declared":[{"pages":"1-2","series":"证据","from":1,"to":3}],"series_totals":{"证据":4}}' onChange={e=>setNumbering({...numbering,[id]:e.target.value})}/>
        </label>
      </details>
    })}
    {report.complete&&<>
      {btn('仅生成页图并采用已填校正稿',()=>launch('manual'))}
      {btn('授权本次本机 OCR，优先保留已填校正稿',()=>launch('ocr'))}
      {dirty?<span>先采用校正稿或执行本机 OCR，再导入结果。</span>:btn('确认只将已读内容导入时间轴，保留缺口',()=>adopt(task.runId))}
    </>}
  </>
}

export function SourcePages({threadId,api,attachSourcePage,adopt,disabled}){
  const [paths,setPaths]=useState(''),[task,setTask]=useState(null),[manual,setManual]=useState({})
  const [numbering,setNumbering]=useState({}),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [preview,setPreview]=useState(null),[dirty,setDirty]=useState(false)
  const report=task?.reading, running=task?.status==='running', storageKey='viz-reading:'+threadId
  const perform=async fn=>{setBusy(true);setError('');try{await fn()}catch(e){setError(e.message)}finally{setBusy(false)}}
  const load=runId=>api('viz-run/status?'+new URLSearchParams({threadId,runId}))
  useEffect(()=>{
    let live=true; const id=localStorage.getItem(storageKey)
    if(threadId&&id)load(id).then(v=>{if(live)setTask(v)},()=>{if(live)localStorage.removeItem(storageKey)})
    return ()=>{live=false}
  },[threadId])
  useEffect(()=>{
    if(!running)return
    let live=true
    const timer=setTimeout(()=>load(task.runId).then(v=>{if(live)setTask(v)},e=>{if(live){setError(e.message);setTask(null)}}),600)
    return ()=>{live=false;clearTimeout(timer)}
  },[task])
  async function launch(mode){
    const readSources=mode==='probe'?{mode,paths:paths.split('\n').map(x=>x.trim()).filter(Boolean)}:
      {mode,previousRunId:task.runId,manual,numbering:Object.fromEntries(Object.entries(numbering).filter(([,v])=>v).map(([k,v])=>[k,JSON.parse(String(v))]))}
    const {runId}=await api('viz-run/start',{threadId,confirmed:true,readSources})
    if(mode==='probe'){setManual({});setNumbering({})}
    setDirty(false);setPreview(null);localStorage.setItem(storageKey,runId);setTask({runId,status:'running'})
  }
  async function get(name,view=false){
    const {contentBase64}=await api('viz-run/artifact?'+new URLSearchParams({threadId,runId:task.runId,name,encoding:'base64'}))
    if(view){setPreview({name,url:'data:image/jpeg;base64,'+contentBase64});return}
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(contentBase64),s=>s.charCodeAt(0))])); a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
  }
  const btn=(label,fn)=><button type="button" disabled={busy||running||disabled||!threadId} onClick={()=>perform(fn)}>{label}</button>
  return <details><summary>从工作区读取多份原件 · 逐页核对</summary>
    <label className="jv-field">每行填写一份材料在本会话工作区内的相对路径
      <textarea rows={3} placeholder={'合同/签约.pdf\n证据/付款.docx'} value={paths} onChange={e=>setPaths(e.target.value)}/>
    </label>
    <p>预检仅取可读文字。扫描页先停下，确认后在本机生成 150 DPI 的 PDF 页图。文字与图像并存的页请对照原件核查。</p>
    {btn('确认复制到本次任务并预检',()=>launch('probe'))}
    {running&&<button type="button" onClick={()=>perform(async()=>setTask(await api('viz-run/cancel',{threadId,runId:task.runId})))}>停止读图，保留已成页</button>}
    {task&&<p role="status">{({running:'处理中',done:'处理结束，请检查缺项',cancelled:'已停止',failed:'任务未完成',awaiting_choice:'待选择读图方式'})[task.status]} · {task.stdoutTail?.trim().split('\n').at(-1)} {task.error}</p>}
    {error&&<p role="alert">{error}</p>}
    {report&&<SourceReportView report={report} task={task} threadId={threadId} busy={busy} running={running} preview={preview} manual={manual} numbering={numbering} setManual={setManual} setNumbering={setNumbering} setDirty={setDirty} btn={btn} get={get} attachSourcePage={attachSourcePage} launch={launch} adopt={adopt} dirty={dirty}/>}
  </details>
}
