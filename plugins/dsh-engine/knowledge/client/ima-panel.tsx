import React,{useEffect,useRef,useState} from 'react'

export default function ImaPanel({api,threadId}){
  const [available,ready]=useState(false),[sources,show]=useState([]),[ids,select]=useState([])
  const [question,edit]=useState(''),[review,setReview]=useState(null),[job,update]=useState(null)
  const [busy,wait]=useState(false),[error,notice]=useState(''),[now,tick]=useState(Date.now())
  const live=useRef(true)
  useEffect(()=>{
    live.current=true
    if(threadId)api('/ima/sources',{threadId}).then(result=>{
      if(live.current)ready(result.available===true)
    },()=>ready(false))
    return ()=>{live.current=false}
  },[threadId])
  const run=async fn=>{
    wait(true);notice('')
    try{
      const apply=await fn()
      if(live.current)apply()
    }catch(e){
      if(live.current){show([]);select([]);setReview(null);update(null);notice(e.message)}
    }finally{if(live.current)wait(false)}
  }
  useEffect(()=>{
    if(job?.state!=='running')return
    let active=true
    const poll=setTimeout(async()=>{
      try{
        const value=await api('/ima/research',{threadId,requestId:job.requestId,op:'status'})
        if(active){tick(Date.now());update(value)}
      }catch(e){if(active){notice(e.message);update(null);show([]);select([])}}
    },700)
    return ()=>{active=false;clearTimeout(poll)}
  },[job])
  if(!available)return null
  const action=(op,body)=>api('/ima/research',{threadId,op,selected:true,...body})
  const clear=()=>{setReview(null);update(null)}
  return <details className="kb-study" data-ima-source="">
    <summary>可选资料源 · IMA</summary>
    <p>默认仅检索本地。读取云端授权目录后，选库并核对本次纯文本。不会附带文档或对话。</p>
    <fieldset disabled={busy||job?.state==='running'}>
      <button onClick={()=>run(async()=>{
        const data=await api('/ima/sources',{threadId,selected:true,confirm:true})
        return ()=>{clear();show(data.sources);select([]);notice(data.reason||(!data.sources.length?'无授权资料库':''))}
      })}>选择 IMA 并读取授权目录</button>
      {sources.map(row=><label key={row.id}>
        <input type="checkbox" checked={ids.includes(row.id)} onChange={e=>{
          clear();select(e.target.checked?[...ids,row.id]:ids.filter(v=>v!==row.id))
        }}/>{row.name} · {row.description}</label>)}
      {sources.length>0&&<>
        <label>本次纯文本问题<textarea value={question} onChange={e=>{clear();edit(e.target.value)}}/></label>
        <button disabled={!question.trim()||!ids.length} onClick={()=>run(async()=>{
          const requestId=crypto.randomUUID()
          const result=await action('preview',{requestId,question,libraryIds:ids})
          return ()=>{update(null);setReview({...result,requestId})}
        })}>预览本次发送内容</button>
      </>}
      {review&&<>
        <p>{review.ready?'请再次核对脱敏内容':'自动脱敏未就绪，请逐字检查后再确认'}</p>
        <pre>{review.question}</pre>
        <p>{sources.filter(s=>review.selected.includes(s.id)).map(s=>s.name).join('，')||'目录无匹配，将仅查本地'}</p>
        <button onClick={()=>run(async()=>{
          const result=await action('start',{requestId:review.requestId,token:review.token,confirm:true})
          return ()=>{tick(Date.now());update(result);setReview(null)}
        })}>{review.selected.length?'确认仅发送本问题一次（最多 210 秒）':'仅查本地'}</button>
      </>}
    </fieldset>
    {job?.state==='running'&&<>
      <p>剩余 {Math.max(0,Math.ceil((job.deadlineAt-now)/1000))} 秒</p>
      <button onClick={()=>run(async()=>{
        const value=await action('cancel',{requestId:job.requestId})
        return ()=>update(value)
      })}>本地取消</button>
    </>}
    {job?.state==='cancelled'&&<p>本地已取消，远端未确认</p>}
    {job?.state==='completed'&&<>
      <h4>云端回答</h4><pre>{job.answer}</pre>
      <h4>原返回出处 · {job.verification}</h4>
      {job.references.map((r,i)=><p key={i}>{r.title} · {r.libraryId} · {r.location}</p>)}
    </>}
    {job?.error&&<p>云查询未完成 · {job.error}</p>}
    {job?.local&&<><h4>本地知识库结果</h4>{job.local.map(row=><div key={row.wiki_id}>
      {row.name} · {row.state}{row.hits.map((hit,i)=><pre key={i}>{hit.title} {hit.path} {hit.snippet}</pre>)}
    </div>)}</>}
    <p role="status">{busy?'处理中…':error}</p>
  </details>
}
