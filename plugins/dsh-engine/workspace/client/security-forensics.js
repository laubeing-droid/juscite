import React from 'react'
import scenarios from './media-scenarios.json' with {type:'json'}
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

function Report({job,button,download,api,stale}){
  const [note,setNote]=useState('')
  const report=job.report
  function exportFile(format){
    return async()=>{
      const {ref}=await api('forensics/export',{id:job.runId,format,note})
      await download(job,ref,null,format)
    }
  }
  return h('section',null,
    h('h4',null,'技术线索 · 未校准'),
    stale&&h('strong',{role:'alert'},'输入已变化，旧报告已过期。以下仅对应历史原件。'),
    h('p',null,'材料缺口 · 权属、授权和传播证据待人工核对。仅检测本件，未覆盖的来源仍待核。'),
    h('p',null,report.limits,' 未在用户内容上验证准确率，不判定真伪或侵权。'),
    h('p',null,({uncertain:'模型分歧或分值居中，需复核',high:'通用模型均偏高',low:'通用模型均偏低',
      review:'请逐段核对',insufficient:'没有可计入的语音段'})[report.agreement]),
    report.kind==='audio'&&h('p',null,'覆盖 '+report.coveredMs+' / '+report.durationMs+' ms，未覆盖区间未知'),
    h('details',null,h('summary',null,'模型与预处理版本'),
      ...Object.entries(report.models).map(([name,m])=>h('p',{key:name,style:{overflowWrap:'anywhere'}},
        name+' · '+m.source+' @ '+m.revision+' · 权重 '+m.sha256+(m['preprocessor_config.json']?' · 预处理 '+m['preprocessor_config.json']:'')))),
    h('ol',{style:{maxHeight:260,overflow:'auto'}},...report.samples.map((s,i)=>h('li',{key:i},s.scores?
      (job.kind==='image'?'原图':'派生帧 '+s.frameIndex+' · '+s.timeMs+' ms')+
      ' · 通用 '+s.scores.general+' / '+s.scores.community+(report.faceApplicable?' · 人脸模型线索 '+s.scores.face:' · 未核实人脸适用性'):
      s.startMs+' – '+s.endMs+' ms · '+(s.excluded?'排除 · '+s.excluded:'线索值 '+s.score)+(s.repeatedPadding?' · 短音重复补齐':'')))),
    h('h4',null,'人工采纳记录'),
    h('textarea',{value:note,maxLength:4000,'aria-label':'人工采纳记录',placeholder:'记录采纳或排除的理由，导出时保存',onChange:e=>setNote(e.target.value)}),
    h('h4',null,'成品'),
    button('导出核验报告 PDF',exportFile('pdf')),button('导出完整记录 ZIP',exportFile('zip')),
    ...Object.entries(job.exports||{}).map(([format,ref])=>h('p',{key:format},ref.createdAt+' · '+(ref.note||'无人工意见'),
      button('下载已存 '+format.toUpperCase(),()=>download(job,ref,null,format)))))
}

export function Forensics({api,selection,materials=[]}){
  const [scenario,setScenario]=useState(scenarios[0]),[link,setLink]=useState(false)
  useEffect(()=>setLink(false),[selection?.jobId,selection?.revision])
  const [kind,setKind]=useState('video'),[frames,setFrames]=useState(6),[file,setFile]=useState(null)
  const [jobs,setJobs]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [face,setFace]=useState(false)
  const [open,setOpen]=useState(false)
  function outOfDate(job){
    return job.sourceIds.some(id=>String(materials.find(m=>m.id===id)?.updatedAt)!==job.revision)||
      jobs.some(other=>other.createdAt>job.createdAt&&other.caseId===job.caseId&&other.source?.sha256&&
        other.source.name===job.source.name&&other.source.sha256!==job.source.sha256)
  }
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
  async function download(job,ref,index,format){
    const bytes=[]
    let offset=0,total
    do{
      const part=await api('forensics/file?id='+job.runId+'&offset='+offset+(format?'&format='+format:index==null?'':'&index='+index))
      const chunk=Uint8Array.from(atob(part.data),c=>c.charCodeAt(0))
      if(!chunk.length||total&&total!==part.total)throw Error('取证文件已改变')
      total=part.total;bytes.push(chunk);offset+=chunk.length
    }while(offset<total)
    const a=document.createElement('a'),url=URL.createObjectURL(new Blob(bytes))
    a.href=url;a.download=ref.file;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return h('details',{onToggle:e=>setOpen(e.currentTarget.open)},h('summary',null,'取证检测'),
    h('p',null,'先保全原件。视频按解码帧序号均匀采样，检测仅供复核，不判定真伪。'),
    h('label',null,'核验场景 ',h('select',{value:scenario.id,onChange:e=>{
      const next=scenarios.find(s=>s.id===e.target.value)
      setScenario(next);setKind(next.kind);setFile(null);setFace(false)
    }},...scenarios.map(s=>h('option',{key:s.id,value:s.id},s.title)))),
    h('ul',null,...scenario.materials.map(text=>h('li',{key:text},text))),
    h('p',null,scenario.output+' 参考案例索引 '+scenario.reference),
    selection&&h('label',null,h('input',{type:'checkbox',checked:link,onChange:e=>setLink(e.target.checked)}),'关联当前材料 '+selection.caseId+' / '+selection.jobId),
    h('label',null,'媒体类别 ',h('select',{value:kind,onChange:e=>{setKind(e.target.value);setFile(null);setFace(false)}},
      h('option',{value:'video'},'视频 · 200 MiB'),h('option',{value:'audio'},'音频 · 50 MiB'),h('option',{value:'image'},'图片 · 20 MiB'))),
    h('input',{type:'file',key:kind+scenario.id,accept:kind+'/*','aria-label':'取证原件',onChange:e=>{setFile(e.target.files?.[0]);setFace(false)}}),
    scenario.id==='face-misuse'&&h('label',null,h('input',{type:'checkbox',checked:face,onChange:e=>setFace(e.target.checked)}),'已人工确认素材含人脸，显示人脸模型线索'),
    kind==='video'&&h('label',null,'采样帧 ',h('select',{value:frames,onChange:e=>setFrames(Number(e.target.value))},[6,12,24].map(n=>h('option',{key:n},n)))),
    button('开始取证',async()=>api('forensics/start',{kind,frames,filePath:await window.dsGui.getLocalFilePath(file)}),busy||!file),
    button('本机检测',async()=>api('forensics/start',{kind,frames,scenario:scenario.id,
      ...(link&&selection?{caseId:selection.caseId,sourceIds:[selection.jobId],revision:selection.revision}:{}),
      detect:kind==='audio'?'audio-forensics':'aigc-'+kind,faceApplicable:face,filePath:await window.dsGui.getLocalFilePath(file)}),
      busy||!file||!(kind===scenario.kind||scenario.id==='face-misuse'&&kind==='video')),
    button('刷新取证',refresh),
    error&&h('p',{role:'alert'},error),
    jobs.map(job=>h('article',{key:job.runId},h('strong',null,job.source?.name||job.runId),
      h('p',null,[job.status,job.error,job.kind==='video'?'采样 '+job.frames+' 帧':'',job.decoded?'已解码 '+job.decoded+' 帧':''].filter(Boolean).join(' · ')),
      job.status==='running'&&button('取消取证',()=>api('forensics/cancel',{id:job.runId})),
      job.source&&h('h4',null,'原件'),
      job.source&&button('领取原件',()=>download(job,job.source)),
      job.report&&h(Report,{key:job.runId,job,api,download,button,stale:outOfDate(job)}),
      job.artifacts.map((a,i)=>h('p',{key:i},button('派生件 '+a.file+(a.timeMs==null?'':' · '+a.timeMs+' ms'),()=>download(job,a,i)),
        job.scores?.[i]!=null?' 技术候选值 '+job.scores[i]:'')))))
}
