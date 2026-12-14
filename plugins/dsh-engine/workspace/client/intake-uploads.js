import React,{useState,useEffect,useRef} from 'react'
import {BatchConvert} from './batch-convert.js'
import {WatermarkPanel} from './WatermarkPanel.js'
const h=React.createElement,chunkSize=1048576
const key='juscite:intake-uploads'
const identity=file=>[file.name,file.size,file.lastModified]
const payload=(session)=>({uploadId:session.uploadId,target:session.target})
const toBase64=bytes=>{
  let binary=''
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(binary)
}
export async function transferMaterial(file,session,call,progress,signal){
  if(file.name!==session.fileName||file.size!==session.totalSize||file.lastModified!==session.mtime)throw Object.assign(Error('material_version_changed'),{code:'material_version_changed'})
  const input=payload(session)
  let current=await call('/uploads/status',input)
  if(current.status==='COMPLETED')return current
  if(current.status==='FAILED')current=await call('/uploads/retry',input)
  const local=session.target==='intake'?'':file.path||await window.dsGui?.getLocalFilePath?.(file)
  signal.throwIfAborted()
  if(local&&!current.received.length){
    try{return await call('/uploads/local',{...input,path:local})}
    catch(error){if(error.code!=='upload_forbidden')throw error}
  }
  const received=new Set(current.received)
  for(let index=0;index<session.totalChunks;index++){
    signal.throwIfAborted()
    const bytes=await file.slice(index*chunkSize,(index+1)*chunkSize).arrayBuffer()
    if(received.has(index)){
      const version=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
      if(version!==current.partVersions[index])throw Object.assign(Error('material_version_changed'),{code:'material_version_changed'})
      continue
    }
    const dataBase64=toBase64(new Uint8Array(bytes))
    await call('/uploads/part',{...input,index,dataBase64})
    progress(index+1)
  }
  signal.throwIfAborted()
  return call('/uploads/complete',input)
}
export function UploadItem({item,retry,download,cancel,apply,call,refresh}){
  const changed=item.previousGeneration&&item.readiness==='unavailable'
  return h('li',null,h('strong',null,item.fileName),' · ',
    h('span',null,item.originalSaved?'已保存':'未保存'),' · ',
    item.quality?.warning&&h('p',null,item.quality.warning),
    item.reading?.notice&&h('p',null,item.reading.notice),
    item.readiness==='deferred'&&h('p',null,item.admission.notice),
    item.textReady&&!changed&&h('span',null,item.truncated?'已解析（截断，非全文） · ':'已解析 · '),
    !item.preview.ready&&h('span',null,'预览未就绪 · '),
    item.status==='pending'?'解析中':item.status==='cancelled'?'已取消':item.readiness==='failed'?'解析失败':'',
    changed&&h('p',null,item.error==='material_config_changed'?'解析配置已变更，旧结果不可用':'原件已更新，结果待重算'),item.error&&h('code',null,item.error),
    h('div',null,h('small',null,'版本 ',item.generation)),
    h('button',{type:'button',onClick:()=>download()},'下载原件'),
    item.originalSaved&&/\.pdf$/i.test(item.fileName)&&h(WatermarkPanel,{item,call,refresh,download}),
    item.textReady&&!changed&&h('button',{type:'button',onClick:apply},'载入已解析文字'),
    item.status==='pending'&&h('button',{type:'button',onClick:cancel},'取消解析'),
    (item.readiness!=='deferred'||item.error==='material_memory_low')&&(!changed||item.error==='material_config_changed')&&item.error&&h('button',{type:'button',onClick:retry},item.error==='material_config_changed'?'按新配置解析':'仅重试失败阶段'))
}
function BatchDecrypt({items,call,refresh,disabled}){
  const [selected,setSelected]=useState([]),[running,setRunning]=useState(''),[summary,setSummary]=useState(null),[error,setError]=useState('')
  const password=useRef(null),confirmSignature=useRef(null)
  const pdfs=items.filter(f=>f.originalSaved&&!f.derivedFrom&&/\.pdf$/i.test(f.fileName))
  if(!pdfs.length)return null
  async function start(){
    const requestId=crypto.randomUUID()
    setRunning(requestId);setSummary(null);setError('')
    const passwords=password.current.value?[password.current.value]:[]
    password.current.value=''
    try{
      const files=pdfs.filter(f=>selected.includes(f.itemId)).map(f=>({batchId:f.batchId,materialFid:f.itemId,sourceRevision:f.version}))
      const consent=confirmSignature.current.checked
      confirmSignature.current.checked=false
      setSummary(await call('/materials/jobs/pdf-decrypt',{files,passwords,requestId,confirmSignature:consent}))
      await refresh()
    }catch(e){setError(e.message)}finally{setRunning('')}
  }
  return h('details',null,h('summary',null,'批量解锁/解密'),
    h('fieldset',{disabled:disabled||!!running},
      h('legend',null,'仅选择有权处理的原件。案卷副本写入本案目录并送本机 OCR，个人来件副本进入本机解析。修改副本会影响签名。'),
      pdfs.map(item=>h('label',{key:item.itemId},h('input',{type:'checkbox',checked:selected.includes(item.itemId),
        onChange:e=>setSelected(e.target.checked?[...selected,item.itemId]:selected.filter(i=>i!==item.itemId))}),item.fileName+' · '+item.itemId.slice(0,8))),
      h('label',null,h('input',{type:'checkbox',ref:confirmSignature}),'若有签名，已知修改后必须重新验证，确认继续'),
      h('label',null,'本批口令',h('input',{type:'password',ref:password,autoComplete:'off'})),
      h('button',{type:'button',disabled:!selected.length,onClick:start},'解锁所选副本')),
    running&&h('button',{type:'button',onClick:()=>call('/materials/jobs/pdf-decrypt',{requestId:running,action:'cancel'}).catch(e=>setError(e.message))},'停止解锁'),
    error&&h('p',{role:'alert'},error),
    summary&&h('div',null,h('p',{role:'status'},(summary.status==='cancelled'?'已取消 · ':'')+'锁定 '+summary.locked+' · 已解锁 '+summary.unlocked+' · 失败 '+summary.failed+' · 待 OCR '+summary.pendingOcr),
      summary.results.map((row,i)=>h('p',{key:i},(pdfs.find(f=>f.itemId===row.itemId)?.fileName||'材料')+' · '+row.status+' '+(row.error||row.ocrId||row.fid||'')+(row.signatureStatus==='modified_not_validated'?' · 副本签名未经验证':'')))))
}

export function IntakeUploads({request,disabled,onText,caseId,batchPicker,activeThreadId}){
  const [items,setItems]=useState([]),[target,setTarget]=useState(caseId||''),[message,setMessage]=useState('')
  const [active,setActive]=useState(false),[pending,setPending]=useState(()=>JSON.parse(localStorage.getItem(key)||'null'))
  const [batches,setBatches]=useState(()=>JSON.parse(localStorage.getItem(key+':batches')||'[]'))
  const [storage,setStorage]=useState(caseId?'registry':'legacy')
  const matter=target.trim()
  const uploadTarget=matter?(storage==='registry'?'registry:'+matter:matter):'intake'
  const [plan,setPlan]=useState(null)
  const controller=useRef(null)
  const call=(path,body)=>request('juscite-workspace'+path,body)
  const invoke=async fn=>{try{setMessage('');await fn()}catch(e){setMessage(e.code==='material_version_changed'?'原件已更新，结果待重算，请取消旧上传后重新选择。':e.code||'intake_upload_interrupted')}}
  const remember=value=>{
    if(value)localStorage.setItem(key,JSON.stringify(value));else localStorage.removeItem(key)
    setPending(value)
  }
  async function refresh(ids=batches){
    const rows=[]
    for(const batchId of ids){
      try{
        const batch=await call('/materials/jobs/list',{batchId})
        rows.push(...batch.items.map(item=>({...item,batchId,target:batch.target})))
      }catch(error){if(!['material_not_found','upload_forbidden'].includes(error.code))throw error}
    }
    setItems(rows)
  }
  useEffect(()=>{
    void invoke(()=>refresh())
  },[batches])
  useEffect(()=>{
    if(!items.some(item=>item.status==='pending'))return
    const timer=setTimeout(()=>void invoke(()=>refresh()),700)
    return()=>clearTimeout(timer)
  },[items])
  async function transfer(files,loadText=false,approved=false){
    if(!files.length)return
    if(!pending&&!approved){
      setActive(true)
      try{
        const rows=files.map(({name,size})=>({name,size}))
        const result=await call('/uploads/start',{preview:true,files:rows,target:uploadTarget})
        setPlan({...result,files,loadText})
      }finally{setActive(false)}
      return
    }
    setPlan(null)
    const abort=new AbortController()
    controller.current=abort
    setActive(true)
    try{
      let batchId=pending?.batchId,ids=batches
      for(const file of files){
        abort.signal.throwIfAborted()
        const [fileName,totalSize,mtime]=identity(file)
        const session=pending&&pending.fileName===fileName?pending:await call('/uploads/start',{
          fileName,totalSize,mtime,chunkSize,archiveOnly:approved&&totalSize>500*chunkSize,totalChunks:Math.ceil(totalSize/chunkSize),target:uploadTarget,batchId})
        remember(session)
        batchId=session.batchId
        if(!ids.includes(batchId)){
          ids=[batchId,...ids]
          localStorage.setItem(key+':batches',JSON.stringify(ids))
          setBatches(ids)
        }
        const result=await transferMaterial(file,session,call,n=>setMessage(file.name+' · '+n+'/'+session.totalChunks),abort.signal)
        remember(null)
        await refresh(ids)
        setMessage('原件已保存。解析状态以逐件结果为准。')
        if(loadText){
          const items=await call('/materials/jobs/list',{batchId})
          const item=items.items.find(s=>s.itemId===result.itemId)
          if(item?.textReady){
            const parsed=await call('/materials/jobs/original',{batchId,itemId:item.itemId,text:true,generation:item.generation})
            onText(parsed.text)
          }
        }
      }
    }finally{controller.current=null;setActive(false)}
  }
  useEffect(()=>{
    batchPicker.current=file=>{
      if(active||plan||pending&&pending.fileName!==file.name)throw Error('请先完成或取消当前上传')
      return invoke(()=>transfer([file],true))
    }
    return()=>{batchPicker.current=null}
  })
  async function download(item,derivedId){
    const chunks=[]
    let offset=0
    do{
      const value=await call('/materials/jobs/original',{batchId:item.batchId,itemId:item.itemId,offset,derivedId})
      chunks.push(Uint8Array.from(atob(value.dataBase64),c=>c.charCodeAt(0)))
      offset=value.nextOffset
    }while(offset!==null)
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob(chunks));link.download=derivedId?item.fileName.slice(0,-4)+".净化-"+derivedId.slice(0,8)+".pdf":item.fileName
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000)
  }
  return h('section',{className:'juscite-home-card','aria-label':'可续传材料批次'},
    h('h2',null,'批量保存原件与断点续传'),
    h('p',null,'每件最多 512 MiB，20 MiB 以内可尝试本机解析。超限仍可保存、取回原件。'),
    h('label',null,'案卷来源 ',h('select',{value:storage,disabled:active||!!pending||!!plan,onChange:e=>setStorage(e.target.value)},
      h('option',{value:'registry'},'案件工作台'),h('option',{value:'legacy'},'旧工作区'))),
    h('label',null,'案卷编号（留空存入个人来件区）',h('input',{value:target,disabled:active||!!pending||!!plan,onChange:e=>setTarget(e.target.value)})),
    h('input',{type:'file',multiple:!pending,disabled:disabled||active||!!plan,onChange:e=>{
      const files=Array.from(e.target.files);e.target.value=''
      if(pending&&files[0]?.name!==pending.fileName){setMessage('请选择原来的文件，或取消此次上传');return}
      void invoke(()=>transfer(files))
    }}),
    plan&&h('div',{'aria-label':'导入前核对'},
      h('p',null,'预计解析约 ',plan.estimateSeconds,' 秒，累计 ',plan.caseFileCount,' 份，约 ',plan.occupiedTextChars,' 字。'),
      h('ol',null,plan.items.map((row,i)=>h('li',{key:i},row.name,' · ',row.notice||'可解析',' · 累计 ',row.caseFileCount,' 份'))),
      h('button',{type:'button',disabled:disabled||active||!plan.items.some(r=>r.code!=='material_case_limit'),
        onClick:()=>void invoke(()=>transfer(plan.files.filter((_,i)=>plan.items[i].code!=='material_case_limit'),plan.loadText,true))},
        plan.items.some(r=>r.kind==='confirm-archive')?'确认大件仅归档并导入可接收项':'导入可接收项'),
      h('button',{type:'button',onClick:()=>setPlan(null)},'取消导入')),
    pending&&h('p',null,'待续传 ',pending.fileName,' · 重选同一版本继续 ',
      h('button',{type:'button',onClick:()=>void invoke(async()=>{
        controller.current?.abort()
        await call('/uploads/cancel',payload(pending))
        remember(null)
      })},'取消上传')),
    matter&&h(BatchConvert,{items,call,disabled:disabled||active,key:uploadTarget+'|'+(activeThreadId||''),
      scope:{caseId:matter,target:uploadTarget,storage,threadId:storage==='registry'?activeThreadId:undefined}}),
    h(BatchDecrypt,{items,call,refresh,disabled:disabled||active}),
    message&&h('p',{role:'status'},message),
    h('ul',null,items.map(item=>{
      const ids={itemId:item.itemId,batchId:item.batchId}
      const act=(verb,body={})=>invoke(async()=>{await call('/materials/jobs/'+verb,{...ids,...body});await refresh()})
      return h(UploadItem,{key:item.itemId,item,call,refresh,download:id=>invoke(()=>download(item,id)),
        retry:()=>act('retry',{version:item.version,size:item.size,mtime:item.mtime}),
        cancel:()=>act('cancel'),apply:()=>invoke(async()=>{
          if(disabled)return
          const value=await call('/materials/jobs/original',{...ids,text:true,generation:item.generation})
          onText(value.text)
        })})
    })))
}
