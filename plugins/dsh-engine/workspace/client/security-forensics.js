import React from 'react'
const {createElement:h,useEffect,useState}=React

export function SecurityEvents({request,expiresAt}){
  const [filter,setFilter]=useState(''),[page,setPage]=useState(null),[error,setError]=useState('')
  const [expired,setExpired]=useState(false)
  useEffect(()=>{
    const timer=setTimeout(()=>{setExpired(true);setPage(null)},Math.max(0,expiresAt-Date.now()))
    return ()=>clearTimeout(timer)
  },[expiresAt])
  async function read(before){
    const q=new URLSearchParams()
    if(filter.trim())q.set('caseId',filter.trim())
    if(before)q.set('before',before)
    try{setPage(await request('juscite-workspace/security-events?'+q));setError('')}
    catch(e){setPage(null);setError(e.code||e.message)}
  }
  if(expired)return null
  return h('details',{onToggle:e=>{if(e.currentTarget.open)void read()}},h('summary',null,'安全事件'),
    h('label',null,'案件编号 ',h('input',{value:filter,onChange:e=>{setFilter(e.target.value);setPage(null)}})),
    h('button',{onClick:()=>read()},'筛选事件'),
    error&&h('p',{role:'alert'},error),
    page&&h('table',null,h('thead',null,h('tr',null,['时间','类型','结果','主体','案件 / 资源','原因'].map(label=>h('th',{key:label},label)))),
      h('tbody',null,page.events.map(row=>h('tr',{key:row.id},[new Date(row.time).toLocaleString(),row.event_type,row.outcome,row.actor,row.case_ref||row.resource_id,row.reason_short]
        .map((value,i)=>h('td',{key:i},value||'—')))))),
    page?.before&&h('button',{onClick:()=>read(page.before)},'下一页'))
}

export function Forensics({api}){
  const [kind,setKind]=useState('video'),[frames,setFrames]=useState(6),[file,setFile]=useState(null)
  const [jobs,setJobs]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [open,setOpen]=useState(false)
  const refresh=async()=>setJobs((await api('forensics/jobs')).jobs)
  async function run(work){
    setBusy(true);setError('')
    try{await work();if(work!==refresh)await refresh()}catch(e){setError(e.message)}finally{setBusy(false)}
  }
  useEffect(()=>{
    if(!open)return
    let live=true,timer
    async function poll(){
      try{
        const value=await api('forensics/jobs')
        if(!live)return
        setJobs(value.jobs)
        if(value.jobs.some(j=>j.status==='running'))timer=setTimeout(poll,1000)
      }catch(e){if(live)setError(e.message)}
    }
    void poll()
    return()=>{live=false;clearTimeout(timer)}
  },[open,busy])
  const button=(label,action,disabled=busy)=>h('button',{type:'button',disabled,onClick:()=>run(action)},label)
  async function download(job,ref,index){
    const bytes=[]
    let offset=0,total
    do{
      const part=await api('forensics/file?id='+job.runId+'&offset='+offset+(index==null?'':'&index='+index))
      const chunk=Uint8Array.from(atob(part.data),c=>c.charCodeAt(0))
      if(!chunk.length||total&&total!==part.total)throw Error('取证文件已改变')
      total=part.total;bytes.push(chunk);offset+=chunk.length
    }while(offset<total)
    const a=document.createElement('a'),url=URL.createObjectURL(new Blob(bytes))
    a.href=url;a.download=ref.file;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return h('details',{onToggle:e=>setOpen(e.currentTarget.open)},h('summary',null,'取证检测'),
    h('p',null,'先保全原件。视频按解码帧序号均匀采样，检测仅供复核，不判定真伪。'),
    h('label',null,'媒体类别 ',h('select',{value:kind,onChange:e=>{setKind(e.target.value);setFile(null)}},
      h('option',{value:'video'},'视频 · 200 MiB'),h('option',{value:'audio'},'音频 · 50 MiB'),h('option',{value:'image'},'图片 · 20 MiB'))),
    h('input',{type:'file',key:kind,accept:kind+'/*','aria-label':'取证原件',onChange:e=>setFile(e.target.files?.[0])}),
    kind==='video'&&h('label',null,'采样帧 ',h('select',{value:frames,onChange:e=>setFrames(Number(e.target.value))},[6,12,24].map(n=>h('option',{key:n},n)))),
    button('开始取证',async()=>api('forensics/start',{kind,frames,filePath:await window.dsGui.getLocalFilePath(file)}),busy||!file),
    button('刷新取证',refresh),
    error&&h('p',{role:'alert'},error),
    jobs.map(job=>h('article',{key:job.runId},h('strong',null,job.source?.name||job.runId),
      h('p',null,[job.status,job.error,job.kind==='video'?'采样 '+job.frames+' 帧':'',job.decoded?'已解码 '+job.decoded+' 帧':''].filter(Boolean).join(' · ')),
      job.status==='running'&&button('取消取证',()=>api('forensics/cancel',{id:job.runId})),
      job.source&&button('领取原件',()=>download(job,job.source)),
      job.artifacts.map((a,i)=>h('p',{key:i},button('派生件 '+a.file+(a.timeMs==null?'':' · '+a.timeMs+' ms'),()=>download(job,a,i)),
        job.scores?.[i]!=null?' 技术候选值 '+job.scores[i]:'')))))
}
