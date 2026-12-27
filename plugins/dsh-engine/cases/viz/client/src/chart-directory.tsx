import {useEffect,useRef,useState} from 'react'
import {GeoMap,offlineHTML} from '../geo-map.tsx'

const pretty=value=>JSON.stringify(value,null,2)
function download(name,data,type){
  const url=URL.createObjectURL(new Blob([data],{type}))
  const link=document.createElement('a')
  link.href=url;link.download=name;link.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}
function Preview({svg}){
  return svg?<img style={{width:'100%',background:'#fff'}} alt="当前图件" src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)}/>:null
}
function useAction(){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const run=async fn=>{
    setBusy(true);setError('')
    try{await fn()}catch(e){setError(e.message||String(e))}finally{setBusy(false)}
  }
  return {run,busy,error:error&&<pre role="alert">{error}</pre>}
}
export function ChartDirectory({threadId,api}){
  const [tab,select]=useState('')
  const props={api,threadId,call:(action,fields={})=>api('charts',{threadId,action,...fields})}
  return <section className="jv-directory jv-page">
    <style>{'.jv-directory{display:grid;gap:10px;min-width:0}.jv-directory section,.jv-directory label{display:grid;gap:6px;min-width:0}.jv-directory textarea,.jv-directory input:not([type=checkbox]),.jv-directory select{width:100%;box-sizing:border-box;font:inherit;color:inherit;background:transparent;border:1px solid #8193a5;border-radius:6px;padding:7px}.jv-directory pre{white-space:pre-wrap;overflow:auto;max-height:360px;overflow-wrap:anywhere}.jv-directory [role=alert]{color:#bc4930}.jv-directory .jv-pin{background:#126495;border:3px solid white;border-radius:50%;box-shadow:0 2px 4px #33445580}.jv-directory .jv-bubble{background:#105b77;color:#fff;text-align:center;border-radius:20px;line-height:18px;font-size:12px}.jv-directory .leaflet-container{z-index:0;color:#253548}'}</style>
    <nav className="jv-tabs" aria-label="更多图表">{Object.entries({catalog:'图表目录',mermaid:'Mermaid 图',geo:'地理标注图'}).map(([id,label])=>
      <button key={id} aria-pressed={tab===id} onClick={()=>select(tab===id?'':id)}>{label}</button>)}</nav>
    {tab&&!threadId?<p>请先选择已绑定工作区的对话。</p>:
      tab==='catalog'?<CatalogSection {...props}/>:tab==='mermaid'?<MermaidSection {...props}/>:tab==='geo'?<GeoSection {...props}/>:null}
  </section>
}
function CatalogSection({threadId,api,call}){
  const [directory,setDirectory]=useState(null),[spec,setSpec]=useState({chart:'bar',title:'',scope:'',source:'',data:{items:[]}})
  const [fields,setFields]=useState({}),[record,setRecord]=useState(null),[svg,setSvg]=useState(''),[agreed,agree]=useState(false)
  const {run,busy,error}=useAction()
  const active=record?.status==='running'
  function load(input){
    setSpec(input)
    setFields(Object.fromEntries(Object.entries(input).map(([k,v])=>[k,typeof v==='string'&&!['emphasis','canvas','accent'].includes(k)?v:pretty(v)])))
    agree(false)
  }
  const query=id=>'?threadId='+encodeURIComponent(threadId)+'&runId='+id
  async function file(id,name){
    const response=await api('viz-run/artifact'+query(id)+'&encoding=base64&name='+encodeURIComponent(name))
    return Uint8Array.from(atob(response.contentBase64),c=>c.charCodeAt(0))
  }
  async function show(job){
    if(job.status==='done')setSvg(new TextDecoder().decode(await file(job.runId,'chart.svg')))
    setRecord(job)
  }
  async function reopen(){
    const {result}=await call('open',{kind:'catalog'})
    if(!result)throw Error('本对话暂无已保存的图表。')
    setSvg('');setRecord(null);load(result.spec);await show(result.record)
  }
  useEffect(()=>{run(async()=>{setDirectory(await call('catalog'));load(spec)})},[])
  useEffect(()=>{
    if(!active)return
    let done=false,timer
    async function poll(){
      try{
        const job=await api('viz-run/status'+query(record.runId))
        if(done)return
        if(job.status==='running')timer=setTimeout(poll,500)
        else await show(job)
      }catch(e){if(!done)setRecord({...record,status:'unknown',error:e.message})}
    }
    poll()
    return ()=>{done=true;clearTimeout(timer)}
  },[active,record?.runId])
  async function submit(){
    setRecord(null);setSvg('')
    const input={chart:spec.chart}
    for(const [k,v] of Object.entries(fields)){
      if(k==='chart'||v==='')continue
      const schema=directory.schema.properties[k]
      try{input[k]=schema.type==='string'||typeof schema.enum?.[0]==='string'?v:JSON.parse(v)}
      catch{throw Error('请检查 '+k+' 的 JSON 格式')}
    }
    await call('validate',{spec:input})
    const {runId}=await api('viz-run/start',{threadId,chartSpec:input,confirmed:agreed})
    agree(false);setSvg('');setRecord({status:'running',runId})
  }
  const names={title:'标题',source:'来源',scope:'样本口径',unit:'单位',n:'样本量',data:'图表数据',dataset:'逐件记录',view:'分组与筛选'}
  function field([k,s]){
    if(k==='chart')return null
    const props={value:fields[k]??'',onChange:e=>{setFields({...fields,[k]:e.target.value});agree(false)}}
    return <label key={k}>{names[k]||k}{directory.schema.required.includes(k)?' *':''}
      <small>{s.description}{['emphasis','canvas','accent'].includes(k)?'（JSON 值，文字需双引号）':''}</small>
      {['object','array'].includes(s.type)||['dataset','view','data'].includes(k)?<textarea rows={7} {...props}/>:<input {...props}/>}</label>
  }
  const props=Object.entries(directory?.schema.properties||{})
  return <section>
    {directory&&<fieldset disabled={active||busy}><legend>说明与逐件来源</legend>
      <label>图种<select value={spec.chart} onChange={e=>{setSpec({...spec,chart:e.target.value});agree(false)}}>
        {Object.entries(directory.charts).map(([k,v])=><option key={k} value={k}>{v} · {k}</option>)}</select></label>
      <label>导入图表说明 JSON<input type="file" accept=".json" onChange={e=>{const file=e.target.files[0];if(file)run(async()=>{
        const value=JSON.parse(await file.text());await call('validate',{spec:value});load(value)
      })}}/></label>
      {props.filter(([k])=>names[k]).map(field)}
      <details><summary>高级字段</summary>{props.filter(([k])=>!names[k]).map(field)}</details>
      <label><span><input type="checkbox" checked={agreed} onChange={e=>agree(e.target.checked)}/>确认在本次工作区运行随包脚本。无操作系统级沙箱，程序可能访问其他目录。</span></label>
      <button disabled={!agreed} onClick={()=>run(submit)}>校验并出图</button>
      <button onClick={()=>run(reopen)}>重开最近图表</button>
    </fieldset>}
    {(active||record?.status==='unknown')&&<button onClick={()=>run(async()=>show(await api('viz-run/cancel',{threadId,runId:record.runId})))}>取消出图</button>}
    {error}<Preview svg={svg}/>
    {record&&<><strong>任务状态 · {record.status}</strong><pre>{pretty(record)}</pre>
      {record.files?.map(name=><button key={name} onClick={()=>run(async()=>download(name,await file(record.runId,name),'application/octet-stream'))}>下载 {name}</button>)}</>}
  </section>
}

function MermaidSection({call}){
  const [source,update]=useState(''),[origin,setOrigin]=useState(''),[result,setResult]=useState(null)
  const {run,error,busy}=useAction()
  const cache=useRef(null)
  const first=source.split('\n').find(s=>s.trim()&&!s.trim().startsWith('%%'))?.trim().split(/\s/)[0]
  const supported=!first||/^(flowchart|graph|LR|TD|TB|RL|BT|sequenceDiagram|classDiagram|gantt|pie|radar-beta|sankey(-beta)?|mindmap|venn-beta)$/.test(first)
  async function draw(input,save){
    setResult(null)
    const checked=await call('mermaid-failfix',input)
    const theme=document.documentElement.dataset.theme
    if(cache.current?.source!==checked.source||cache.current.theme!==theme){
      try{
        const rendered=await require('juscite/mermaid').render(checked.source,'jv'+crypto.randomUUID().replaceAll('-',''))
        const doc=new DOMParser().parseFromString(rendered.svg,'text/html')
        const svg=doc.querySelector('svg')
        if(!svg||svg.querySelector('script,iframe,object,embed,image,img,video,audio,link')||[...svg.querySelectorAll('*')].some(node=>
          [...node.attributes].some(a=>/^on/i.test(a.name)||(/href$/i.test(a.name)&&!a.value.startsWith('#')))))throw Error('不支持外部引用或活动内容')
        cache.current={...rendered,theme,source:checked.source,svg:new XMLSerializer().serializeToString(svg)}
      }catch(error){
        const line=error.hash?.loc?.first_line||error.message?.match(/line\s+(\d+)/i)?.[1]
        throw Error((line?'第 '+line+' 行':'解析位置未提供')+' · '+(error.message||String(error)))
      }
    }
    if(save)await call('mermaid-failfix',{...input,save:true})
    setResult({...cache.current,...checked})
  }
  return <section>
    <label>来源说明<input disabled={busy} value={origin} onChange={e=>{setOrigin(e.target.value);setResult(null)}}/></label>
    <label>Mermaid 源文<textarea rows={10} disabled={busy} value={source} onChange={e=>{update(e.target.value);setResult(null)}}/></label>
    <small>支持流程、时序、类图、甘特、饼、雷达、桑基、思维导图和维恩图。请提供原始数值与交集。</small>
    {!supported&&<p>unsupported · {first}</p>}
    <button disabled={!supported||!source.trim()||!origin.trim()||busy} onClick={()=>run(()=>draw({source,origin},true))}>渲染并保存</button>
    <button disabled={busy} onClick={()=>run(async()=>{
      const {result}=await call('open',{kind:'mermaid'})
      if(!result)throw Error('本对话暂无 Mermaid 图。')
      update(result.source);setOrigin(result.origin);await draw(result,false)
    })}>重开 Mermaid 图</button>
    {error}
    {result&&<><Preview svg={result.svg}/>
      {result.repaired&&<p>原语法未通过，已对预览尝试修复，保留原始源文。</p>}
      <button onClick={()=>download('diagram.svg',result.svg,'image/svg+xml')}>下载 SVG</button>
      <button onClick={()=>download('diagram.mmd',result.source,'text/plain')}>下载原始源文</button>
      <details><summary>完整结果</summary><pre>{pretty(result)}</pre></details></>}
  </section>
}

function GeoSection({call}){
  const [rows,edit]=useState('[]'),[data,show]=useState(null),[selected,focus]=useState(null)
  const [provider,choose]=useState('google'),[tiles,toggle]=useState(false),[confirmed,agree]=useState(false)
  const [message,notify]=useState('')
  const {run,error,busy}=useAction(),secret=useRef(null)
  const change=value=>{edit(value);agree(false)}
  async function submit(){
    const result=await call('geo',{pins:JSON.parse(rows),provider,confirmed,confirmTiles:tiles,tile:tiles?'osm':'offline'})
    agree(false);toggle(false)
    if(result.cancelled){notify('已取消，保留之前的地图。');return}
    focus(null);show(result);notify('')
    if(result.success)edit(pretty(result.pins))
  }
  return <section>
    <form onSubmit={e=>{
      e.preventDefault()
      const form=e.currentTarget
      run(async()=>{
        const value=Object.fromEntries(new FormData(form).entries())
        for(const k of ['lat','lng'])value[k]=value[k]===''?null:Number(value[k])
        change(pretty([...JSON.parse(rows),{...value,source:'manual'}]))
        form.reset()
      })
    }}>
      <fieldset disabled={busy}><legend>新增手动标注</legend>
        <label>地点<input name="name" required/></label>
        <label>文书编号<input name="document" required/></label>
        <label>来源原文<textarea name="quote" required/></label>
        <label>层级<select name="band"><option value="city">城市</option><option value="state">省州</option><option value="country">国家</option></select></label>
        <label>纬度<input type="number" name="lat" step="any" min="-90" max="90"/></label>
        <label>经度<input type="number" name="lng" step="any" min="-180" max="180"/></label>
        <button>加入标注表</button>
      </fieldset>
    </form>
    <label>标注表 JSON · 只导入手填 manual 或已确认 confirmed 的标注
      <textarea rows={8} value={rows} disabled={busy} onChange={e=>change(e.target.value)}/></label>
    <label>导入标注文件<input type="file" accept=".json" disabled={busy} onChange={e=>{const file=e.target.files[0];if(file)run(async()=>change(pretty(JSON.parse(await file.text()))))}}/></label>
    <fieldset disabled={busy}><legend>可选联网设置</legend>
      <label>优先编码服务<select value={provider} onChange={e=>{choose(e.target.value);agree(false);secret.current.value=''}}>
        <option value="google">Google V3</option><option value="azure">Azure Maps</option></select></label>
      <details><summary>管理当前服务密钥</summary>
        <input type="password" aria-label="密钥" autoComplete="off" ref={secret}/>
        <button onClick={()=>run(async()=>{
          const value=secret.current.value;secret.current.value=''
          if(!value.trim())throw Error('请输入密钥')
          await call('credential',{provider,secret:value});notify('已交给系统密钥库。')
        })}>保存密钥</button>
        <button onClick={()=>run(async()=>{await call('credential',{provider,secret:''});notify('已删除密钥。')})}>删除密钥</button>
      </details>
      <label><span><input type="checkbox" checked={confirmed} onChange={e=>agree(e.target.checked)}/>本次允许向 Google 与 Azure 发送未定位的地点名称，首选失败时尝试另一家。</span></label>
      <label><span><input type="checkbox" checked={tiles} onChange={e=>toggle(e.target.checked)}/>本次允许向 OpenStreetMap 请求底图，可能暴露查看区域。</span></label>
    </fieldset>
    <button disabled={busy} onClick={()=>run(submit)}>{confirmed||tiles?'按授权生成地图':'离线保存地图'}</button>
    {busy&&<button onClick={()=>call('cancel').catch(e=>notify(e.message))}>取消编码</button>}
    <button disabled={busy} onClick={()=>run(async()=>{
      const {result}=await call('open',{kind:'geo'})
      if(!result)throw Error('本对话暂无地图。')
      change(pretty(result.pins));show({...result,template:null});focus(null);toggle(false);notify('')
    })}>离线重开地图</button>
    {error}<p role="status">{message}</p>
    {data&&<>
      <strong>成功 {data.success} / 请求 {data.requests} · 未定位 {data.unencoded}</strong>
      <GeoMap data={data} onFocus={focus}/>
      {selected!==null&&<blockquote aria-live="polite">{data.pins[selected].document} · {data.pins[selected].quote}</blockquote>}
      <button onClick={()=>download('map.html',offlineHTML(data),'text/html')}>下载离线地图 HTML</button>
      <details><summary>完整结果</summary><pre>{pretty(data)}</pre></details>
    </>}
  </section>
}
