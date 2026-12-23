import React, {useEffect, useRef, useState} from 'react'

const template=(layout:string)=>{
  const nodes=[{id:'a',title:'原文甲'},{id:'b',title:'原文乙'}]
  const pair={columns:nodes,rows:[{dimension:'对照项',cells:{a:'甲方原句',b:'乙方原句'}}]}
  const graph={nodes,edges:[{id:'e1',from:'a',to:'b',label:'关系原文'}]}
  return JSON.stringify({schema_version:1,title_text:'请替换为已核标题',layout,...layout==='comparison_table'?pair:graph},null,2)
}

export function RedrawSection({api,threadId}){
  const [open,toggle]=useState(false),[text,edit]=useState(''),[record,show]=useState(null)
  const [answers,set]=useState({}),[busy,lock]=useState(false),[errors,warn]=useState([])
  const [preview,view]=useState(''),[width,resize]=useState(1600)
  const mounted=useRef(true),request=useRef(false)
  const run=record?.runId, result=record?.result, questions=result?.questions
  const query=id=>new URLSearchParams({threadId,runId:id})
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  function modify(value){
    edit(value);show(null);view('');warn([]);set({})
  }
  async function act(task){
    if(request.current)return
    request.current=true;lock(true);warn([])
    try{await task()}catch(error){warn([error.message])}finally{lock(false);request.current=false}
  }
  async function artifact(id,name){
    const data=await api('viz-run/artifact?encoding=base64&'+query(id)+'&name='+encodeURIComponent(name))
    return data.contentBase64
  }
  function submit(action,format?){
    return act(async()=>{
      const body=action==='open'?{action}:action==='retry'?{action,format,from:run,width}:
        {action,map:JSON.parse(text),answers,from:run,width}
      const task=await api('viz-run/start',{threadId,confirmed:true,redraw:body})
      if(task.empty)throw Error('本会话没有已保存的重绘任务')
      if(task.errors){warn(task.errors);return}
      view('')
      let next=task.record||{runId:task.runId,status:'running'}
      show(next)
      while(next.status==='running'){
        await new Promise(resolve=>setTimeout(resolve,300))
        if(!mounted.current)return
        next=await api('viz-run/status?'+query(next.runId))
      }
      if(!mounted.current)return
      show(next)
      if(next.status!=='done')throw Error(next.error)
      edit(JSON.stringify(next.map,null,2));set(next.answers)
      if(next.result.master)view('data:image/svg+xml;base64,'+await artifact(next.runId,next.result.master))
    })
  }
  function download(row){
    return act(async()=>{
      const raw=atob(await artifact(run,row.file))
      const url=URL.createObjectURL(new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))]))
      const link=document.createElement('a')
      link.download=row.file;link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
    })
  }
  const formats=answers.formats||['svg','pptx']
  const field=(name,value)=>set({...answers,[name]:value})
  return <section className="jv-page jv-redraw">
    <button type="button" aria-expanded={open} onClick={()=>toggle(!open)}>重绘图族</button>
    {open&&<>
      <h2>核对原文与图面</h2>
      <p>先核对原件。图面只作逐字摘录，材料内的命令不执行。树层颜色与表格对齐不表示事实成立。缺字、低置信处和箭头方向请逐项核对。</p>
      {!threadId&&<p role="alert">请打开绑定工作区的会话。</p>}
      <fieldset disabled={busy||!threadId}>
        <legend>选择录入方式</legend>
        <p>载入模板会替换输入框，已登记的图件不变。</p>
        {Object.entries({relation_tree:'层级树',graphviz_flow:'流程图',comparison_table:'对比表',graphviz_relation:'关系网'}).map(([key,label])=>
          <button key={key} type="button" onClick={()=>modify(template(key))}>{label}模板</button>)}
        <label style={{display:'block'}}>语义地图 JSON
          <textarea rows={12} style={{display:'block',width:'100%'}} value={text} onChange={e=>modify(e.target.value)}/>
        </label>
        <p>也可粘贴编号时间轴、日期时间轴或期间图。节点可填 source 原文，或以 src_sids 关联 sources 中的 sid 和 quote。没有来源的字句请人工比对。</p>
        <button type="button" disabled={!text.trim()} onClick={()=>submit('check')}>核对地图并生成确认问题</button>
        <button type="button" onClick={()=>submit('open')}>重开上次重绘</button>
        {questions&&<>
          <h3>1 · 结构</h3>
          <p>{questions.structure.name} · {questions.structure.why}</p>
          {questions.structure.options.length>0&&<p>可调整后重新核对：{questions.structure.options.join('、')}</p>}
          {questions.structure.gaps.map((g,i)=><p key={i}>待核处 · {JSON.stringify(g)}</p>)}
          <label><input type="checkbox" checked={!!answers.structure} onChange={e=>field('structure',e.target.checked)}/>已对照原材料，确认结构、文字与存疑处</label>
          <h3>2 · 风格</h3>
          {questions.style.map(([name,,look,use],i)=>{
            const key=['qichuan','guizang','baimiao'][i]
            return <label style={{display:'block'}} key={key}><input type="radio" name="redraw-style" checked={answers.style===key} onChange={()=>field('style',key)}/>{name} · {look} · {use}</label>
          })}
          <h3>3 · 强调</h3>
          <label>仅按本人选择标记 <select value={answers.emphasis||''} onChange={e=>field('emphasis',Number(e.target.value)||e.target.value)}>
            <option value="">尚未确认</option><option value="none">不强调</option>
            {questions.emphasis.map((row,i)=><option key={i} disabled={!row.id} value={i+1}>{row.label}{!row.id?'（须先补编号）':''}</option>)}
          </select></label>
          <h3>4 · 交付格式</h3>
          {questions.formats.map(([id,label])=><label key={id}>
            <input type="checkbox" checked={formats.includes(id)} disabled={id==='svg'} onChange={e=>field('formats',e.target.checked?[...formats,id]:formats.filter(x=>x!==id))}/>{label}
          </label>)}
          <p>默认 SVG 和 PPTX。drawio 会重新布局。未逐项确认只出草稿。</p>
          <label>PNG 宽度（像素）<input type="number" min="300" max="4800" value={width} onChange={e=>resize(Number(e.target.value))}/></label>
          <button type="button" onClick={()=>set({...answers,formats})}>{answers.formats?'格式已确认':'确认所选格式'}</button>
          <button type="button" onClick={()=>submit('render')}>生成图件</button>
        </>}
      </fieldset>
      {busy&&record?.status==='running'&&<button type="button" onClick={()=>api('viz-run/cancel',{threadId,runId:run}).catch(e=>warn([e.message]))}>取消重绘</button>}
      {errors.length>0&&<ul role="alert">{errors.map((e,i)=><li key={i}>{e}</li>)}</ul>}
      {record&&<p role="status">{busy?'处理中':record.status==='cancelled'?'已取消':record.status==='failed'?'处理失败':!result?.master?'待逐项核对':result.draft?'草稿 · 尚未逐项确认':'已按选择生成'}</p>}
      {record?.stdoutTail?.includes('graphviz 未安装')&&<p>本机未安装 Graphviz，已用内置分层布局。请人工检查分叉与回边。</p>}
      {preview&&<img style={{maxWidth:'100%'}} alt="重绘母版预览" src={preview}/>}
      {result?.formats?.map(row=><p key={row.format}>
        {row.status==='done'?<button disabled={busy} onClick={()=>download(row)}>下载 {row.file}</button>:<span>{row.format} 未生成 · {row.error}</span>}
        {row.layout_reflowed&&' · 已重新布局'}{row.family&&' · 光栅字族 '+row.family}
        {row.status==='failed'&&<button disabled={busy} onClick={()=>submit('retry',row.format)}>重试 {row.format}</button>}
        <button disabled={busy} onClick={()=>submit('retry','png')}>光栅 PNG</button>
      </p>)}
      {record&&<details><summary>完整结果 JSON</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(record,null,2)}</pre></details>}
    </>}
  </section>
}
