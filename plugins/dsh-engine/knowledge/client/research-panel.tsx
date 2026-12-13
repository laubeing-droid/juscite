import React,{useState,useEffect,useRef} from 'react'
import './research-panel.css'

const labels={review:'待审阅',pending:'本步已保存，可继续',running:'推理中',interrupted:'已中断',cancelled:'已取消',exhausted:'预算耗尽，未完成',completed:'已完成',failed:'本步失败，可核查后恢复'}
const done=['completed','cancelled','exhausted']
export default function ResearchPanel({api,initialCase,verifyQuote,activeThreadId}){
  const [caseId,changeCase]=useState(initialCase||''),[items,setItems]=useState([]),[recent,setRecent]=useState([])
  const [sources,select]=useState([]),[question,ask]=useState(''),[model,setModel]=useState('')
  const [asOf,asAt]=useState(''),[stance,setStance]=useState(''),[limit,budget]=useState(3)
  const [task,update]=useState(null),[lookup,show]=useState(null),[original,view]=useState(null)
  const [busy,pending]=useState(false),[message,error]=useState(''),[checked,confirm]=useState(false)
  const sequence=useRef(0)
  useEffect(()=>()=>{sequence.current++},[])
  const request=(action,args)=>api('/research/'+action,{caseId,...args})
  const invoke=async fn=>{
    const index=++sequence.current
    pending(true);error('');confirm(false)
    try{
      const save=await fn()
      if(index===sequence.current)save()
    }catch(e){
      if(index===sequence.current){
        show(null);view(null);update(null)
        error(e.message+'。若已启动，请刷新任务核对进度。')
      }
    }finally{if(index===sequence.current)pending(false)}
  }
  function refresh(){
    return invoke(async()=>{
      const list=await request('status',{op:'library'})
      const history=await request('status',{op:'recent'})
      return ()=>{setItems(list.items);setRecent(history.items);select([]);show(null);view(null);update(null)}
    })
  }
  function get(id){
    return invoke(async()=>{
      const result=await request('status',{id})
      return ()=>{update(result);view(null)}
    })
  }
  function operate(action,body){
    return invoke(async()=>{
      let result=await request(action,body)
      if(result.state==='completed'||result.state==='exhausted')result=await request('status',{id:result.id})
      return ()=>{update(result);view(null);show(null)}
    })
  }
  const start=mode=>operate('start',{mode,question,sources,model,stance,asOf,max_steps:limit})
  const detail=(chunkId,id?,quote?)=>invoke(async()=>{
    const {chunk}=await request('status',{op:'chunk',chunkId,...(id?{id}:{sources})})
    return ()=>view({...chunk,match:quote?verifyQuote(chunk.content,quote).status:null})
  })
  function download(){
    return invoke(async()=>{
      const file=await request('report',{id:task.id})
      return ()=>{
        const a=document.createElement('a')
        a.download=file.filename
        a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.content),v=>v.charCodeAt(0))]))
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      }
    })
  }
  return <details className="kb-study">
    <summary>深度研究与派生检索</summary>
    <label>案件编号<input value={caseId} disabled={busy} onChange={e=>{
      changeCase(e.target.value);setItems([]);setRecent([]);update(null);show(null);view(null);select([]);ask('');asAt('');setStance('')
    }}/></label>
    <button disabled={!caseId||busy} onClick={refresh}>加载材料和近期任务</button>
    <div>{recent.map(row=><button key={row.id} disabled={busy} onClick={()=>get(row.id)}>
      {new Date(row.updated).toLocaleString()} · {row.id.slice(0,8)}</button>)}</div>
    <fieldset disabled={busy}>
      <legend>仅使用明确勾选的原件</legend>
      {items.map(row=><label key={row.documentId}>
        <input type="checkbox" checked={sources.includes(row)} onChange={e=>{
          select(e.target.checked?[...sources,row]:sources.filter(s=>s!==row));show(null);view(null)
        }}/>{row.wiki||'案卷'} · {row.title} · {row.revision} · {row.documentId.slice(-8)}</label>)}
      <label>研究问题或检索词<textarea value={question} onChange={e=>ask(e.target.value)}/></label>
      <label>立场<input value={stance} onChange={e=>setStance(e.target.value)}/></label>
      <label>核对时点<input value={asOf} onChange={e=>asAt(e.target.value)}/></label>
      <label>模型 ID<input value={model} onChange={e=>setModel(e.target.value)}/></label>
      <label>研究调用上限<input type="number" min="1" max="20" value={limit} onChange={e=>budget(+e.target.value)}/></label>
      <button disabled={!sources.length||!question.trim()} onClick={()=>start('research')}>拟订研究任务</button>
      <button disabled={sources.length!==1} onClick={()=>start('overview')}>生成层级概览</button>
      <button disabled={sources.length!==1} onClick={()=>start('graph')}>提取候选关联</button>
      <button disabled={!sources.length} onClick={()=>invoke(async()=>{
        const result=await request('status',{op:'lookup',sources,query:question})
        return ()=>{show(result);view(null)}
      })}>打开层级概览与原文检索</button>
    </fieldset>
    {task&&<section>
      <p>{task.id} · {labels[task.state]} {task.error} · 模型 {task.model||'未配置'} · 已调用 {task.used}，余 {task.remaining} 次</p>
      <p>{task.pin?.map(d=>d.title+' · '+(d.wiki_id||d.documentId)+' · '+d.revision).join('，')}</p>
      {task.estimate&&<p>预计分组 {task.estimate.groups}，本层最多两组同时执行。概览可能只读每块开头。</p>}
      {task.question&&<p>{task.question} · {task.stance} · {task.asOf}</p>}
      {task.plan&&<p>计划 {task.plan}</p>}{task.notes&&<p>私有笔记 {task.notes}</p>}
      {task.log&&<details><summary>检索和原件读取 {task.log.length} 次</summary><pre>{JSON.stringify(task.log,null,2)}</pre></details>}
      {task.preview&&<fieldset disabled={busy}>
        <legend>核对本步全部发送内容</legend>
        <pre>{JSON.stringify(task.preview.messages,null,2)}</pre>
        <label><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/>已逐项检查脱敏内容，同意本次发送</label>
        <button disabled={!checked} onClick={()=>operate('resume',{id:task.id,token:task.preview.token,confirm:true})}>执行本步</button>
        <button disabled={!checked||!activeThreadId} onClick={()=>operate('resume',{id:task.id,token:task.preview.token,threadId:activeThreadId,arm:true})}>授权当前会话工具执行本步</button>
      </fieldset>}
      {!done.includes(task.state)&&<>
        <button disabled={busy} onClick={()=>operate('resume',{id:task.id})}>恢复并预览下一步</button>
        <button onClick={()=>operate('cancel',{id:task.id})}>取消任务</button>
      </>}
      <button disabled={busy} onClick={()=>get(task.id)}>刷新任务</button>
      {task.report&&<><pre>{task.report.body}</pre>
        {task.report.references.map((r,i)=><button key={i} onClick={()=>detail(r.id,task.id,r.quote)}>回看脚注 {i+1}</button>)}
        {task.state==='completed'&&<button disabled={busy} onClick={download}>下载研究报告</button>}</>}
    </section>}
    {lookup&&<section>
      <p>{lookup.priority==='original'?'原文优先':'概览辅助'} · 关系和摘要仅作线索</p>
      {lookup.errors.map((e,i)=><p key={i}>{e.code} · 可选中来源重新生成</p>)}
      {lookup.hits.map(h=><details key={h.id}><summary>{h.title} · {h.content.slice(0,70)}</summary>
        <button onClick={()=>detail(h.id)}>查看原段</button></details>)}
      {lookup.tree.map(n=><details key={n.id}><summary>第 {n.level} 层 · {n.summary}</summary>
        <p>{n.ranges.map(r=>r.id+' 读取 '+r.end+'/'+r.total+(r.truncated?'（截断）':'')).join('；')}</p>
        {n.sourceChunkIds.map(id=><button key={id} onClick={()=>detail(id)}>回查 {id}</button>)}</details>)}
      <h4>候选关联 · 原段共现</h4>
      {lookup.svg&&<img alt="未核实的共现关系图" src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(lookup.svg)}/>}
      {lookup.graphCitationChains.map((chain,i)=><details key={chain.map(s=>s.chunkId).join()+i}><summary>{chain.length} 跳来源线索</summary>
        {chain.map((s,j)=><p key={j}>{s.from} → {s.to} · {s.caution?'含否认或引述，不能认定关系':'共现候选'}
          <button onClick={()=>detail(s.chunkId)}>回查原段</button>
          <label><input type="checkbox"/>我已核对本段（仅本页，不写案件事实）</label></p>)}</details>)}
    </section>}
    {original&&<section><p>{original.title} · 版本 {original.revision} · {original.id} {original.match}</p>
      <pre>{JSON.stringify(original.position)}{'\n'}{original.content}</pre></section>}
    <p role="status">{busy?'处理中…':message}</p>
  </details>
}
