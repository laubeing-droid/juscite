import React,{useState,useEffect,useRef} from 'react'
const h=React.createElement
const labels={auto:'升级旧 Office，其他保留',docx:'DOC → DOCX',xlsx:'XLS → XLSX',pptx:'PPT → PPTX',pdf:'转换为 PDF',
  png:'转 PNG',jpg:'转 JPEG',webp:'转 WebP',extract:'仅展开 ZIP / RAR'}
const status={queued:'等待',running:'转换中',completed:'已完成',partial:'部分完成',failed:'失败',cancelled:'已停止'}
const button=(name,fn,disabled=false)=>h('button',{type:'button',onClick:fn,disabled},name)
const line={display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',marginBlock:6}
export function BatchConvert({items,call,scope,disabled}){
  const [selected,select]=useState([]),[target,setTarget]=useState('auto'),[jobs,setJobs]=useState([])
  const [limits,setLimits]=useState({}),[message,report]=useState(''),[busy,lock]=useState(false)
  const passwords=useRef({}),seq=useRef(0)
  const files=items.filter(item=>item.originalSaved&&item.target===scope.target)
  const meta={caseId:scope.caseId,storage:scope.storage,...(scope.threadId?{threadId:scope.threadId}:{})}
  const statusCall=data=>call('/material-jobs/status?'+new URLSearchParams({...meta,...data}))
  async function refresh(){
    const version=++seq.current
    try{
      const result=await statusCall({})
      if(seq.current===version){setJobs(result.jobs);setLimits(result)}
    }catch(e){
      if(seq.current===version){report(e.message);setJobs([])}
    }
  }
  useEffect(()=>{void refresh();return()=>{seq.current++}},[])
  useEffect(()=>{
    if(!jobs.some(j=>j.status==='running'||j.status==='queued'))return
    const timer=setTimeout(refresh,850)
    return()=>clearTimeout(timer)
  },[jobs])
  async function run(op){
    report('');lock(true)
    try{await op();await refresh()}
    catch(e){
      const value=e.payload
      report(e.code==='queue_full'?'队列已满 · 运行 '+value.active+' / 等待 '+value.queued:e.code||e.message)
    }finally{lock(false)}
  }
  const download=(job,item)=>run(async()=>{
    const r=await statusCall({id:job.id,outputFid:item.outputFid})
    const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0))]))
    try{
      const link=document.createElement('a')
      link.href=url;link.download=r.filename;link.click()
    }finally{setTimeout(()=>URL.revokeObjectURL(url),2000)}
  })
  const start=(fids,retry)=>run(async()=>{
    const secrets={}
    for(const fid of fids){
      const input=passwords.current[fid]
      if(input?.value){secrets[fid]=input.value;input.value=''}
    }
    const versions=Object.fromEntries(files.map(f=>[f.itemId,f.version]))
    await call('/material-jobs/start',{...meta,target,fids,versions:retry?undefined:versions,passwords:secrets,retry})
    select([])
  })
  function render(item,job){
    return h('div',{style:line},h('span',null,item.name+' → '+(item.targetKind||job.targetKind)),h('span',null,status[item.status]),
      item.error&&h('span',null,item.error==='needs_password'?'需解压口令，请在上方填写后重试':item.error==='pdf_unlock_required'?'请先使用批量解锁/解密，再转换解锁副本':item.error),
      item.outputFid&&button('领取 '+item.outputName,()=>download(job,item),busy))
  }
  return h('section',{'aria-label':'批量转换'},h('h3',null,'批量转换'),
    h('p',null,'仅在本机处理已保存的同案原件。单件上限 50 MiB，输出合计 100 MiB。压缩包最多 250 项。旧 DOC 可能丢失末尾表格结构，请对照原件核查。'),
    h('div',{style:line},button('全选原件',()=>select(files.map(i=>i.itemId))),button('清空选择',()=>select([])),
      h('select',{'aria-label':'目标格式',value:target,onChange:e=>setTarget(e.target.value)},
        Object.entries(labels).map(([k,label])=>h('option',{key:k,value:k},label))),
      button('开始批量转换',()=>start(selected),disabled||busy||!selected.length),
      button('刷新转换任务',refresh,busy),h('span',null,'运行 '+(limits.active??'—')+' / 等待 '+(limits.queued??'—'))),
    !files.length&&h('p',null,'请先向所选案卷上传原件。'),
    files.map(i=>h('div',{key:i.itemId,style:line},h('label',null,
      h('input',{type:'checkbox',checked:selected.includes(i.itemId),onChange:e=>select(e.target.checked?[...selected,i.itemId]:selected.filter(id=>id!==i.itemId))}),
      i.fileName+' · '+i.itemId.slice(0,8)),/\.(zip|rar)$/i.test(i.fileName)&&h('input',{ref:el=>passwords.current[i.itemId]=el,
        type:'password',autoComplete:'off',placeholder:'本次解压口令','aria-label':i.fileName+' 本次解压口令'}))),
    message&&h('p',{role:'alert'},message),
    jobs.map(j=>h('details',{key:j.id,open:true},
      h('summary',null,j.id.slice(0,8)+' · '+status[j.status]+' · '+j.progress+'% · '+j.items.length+' 件'),
      h('div',{style:line},j.error&&h('span',null,j.error),
        ['running','queued'].includes(j.status)?button('停止转换',()=>run(()=>call('/material-jobs/convert-cancel',{...meta,id:j.id})),busy):
          j.status!=='completed'&&button('继续未完成件',()=>start(j.items.filter(i=>i.status!=='completed').map(i=>i.fid),j.id),busy),
        j.bundle&&button('下载 ZIP · '+j.bundle.count+' 件',()=>download(j,j.bundle),busy)),
      j.items.map(i=>h('div',{key:i.fid,style:{marginInlineStart:12}},
        h('small',null,'FID '+i.fid+' · 原件 '+i.sourceRevision.slice(0,12)),render(i,j),
        i.children?.map(c=>h('div',{key:c.index,style:{marginInlineStart:20}},render(c,j))),
        ['failed','cancelled'].includes(i.status)&&button('单件重试 '+i.name,()=>start([i.fid],j.id),busy))))))
}
