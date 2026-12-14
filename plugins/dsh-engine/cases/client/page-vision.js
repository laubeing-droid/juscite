import React from 'react'
const {createElement:h,useState,useEffect,useRef}=React
const labels={ok:'已识别 · 待核对',blank:'空白 · 待确认',failed:'失败 · 未读',cancelled:'已取消'}
const states={running:'正在识别',done:'完成',partial:'部分失败',cancelled:'已取消',interrupted:'上次中断',failed:'作业失败'}
const errors={python_missing:'缺少随包 Python',renderer_missing:'缺少 PDF 渲染组件',engine_missing:'缺少 OCR 引擎',
  engine_load_failed:'OCR 引擎加载失败',language_missing_chi_sim:'缺少简体中文语言包',language_missing_eng:'缺少英文语言包',
  language_load_failed:'识别语言包无法加载',self_test_failed:'微样识别未通过',timeout:'识别超时',unreadable:'内容不可读',page_too_large:'页面像素超出上限'}
const row={display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}
const button=(name,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},name)
const size=25

export function PageVisionPanel({caseId,evidenceId,api,onPage}){
  return caseId&&evidenceId?h(Pages,{key:caseId+'/'+evidenceId,caseId,evidenceId,api,onPage}):null
}
function Pages({caseId,evidenceId,api,onPage}){
  const [result,setResult]=useState(null),[offset,setOffset]=useState(0),[dpi,choose]=useState(300)
  const [ready,setReady]=useState(null),[busy,setBusy]=useState(false),[message,notice]=useState('')
  const epoch=useRef(0),client=useRef(api)
  client.current=api
  const job=result?.job,running=job?.status==='running'
  async function refresh(start=offset){
    const ticket=++epoch.current
    const params=new URLSearchParams({caseId,evidenceId,offset:start,limit:size})
    try{
      const data=await client.current('/page-vision/pages?'+params)
      if(ticket!==epoch.current)return
      setResult(data);setOffset(start);notice('')
    }catch(error){if(ticket===epoch.current){notice(error.message);setResult(null)}}
  }
  useEffect(()=>{void refresh(0);return ()=>{epoch.current++}},[])
  useEffect(()=>{
    if(!running)return
    const timer=setTimeout(()=>void refresh(),900)
    return ()=>clearTimeout(timer)
  },[result])
  async function act(action,extra={}){
    setBusy(true);notice('')
    try{
      if(action==='readiness')setReady(await api('/page-vision/readiness'))
      else {
        await api('/page-vision/'+action,{caseId,evidenceId,sourceSha256:result?.sourceSha256,dpi,...extra})
        await refresh(action==='start'?0:offset)
      }
    }catch(e){notice(e.message)}
    finally{setBusy(false)}
  }
  const retry=(result?.cards||[]).filter(c=>c.status==='failed'||c.status==='cancelled').map(c=>c.page)
  const badge=ready?(ready.ready?'就绪 · '+ready.engine+' · 中英':'未就绪 · '+(errors[ready.error]||ready.error)):'尚未自检'
  return h('section',{'aria-label':'本地页卡',style:{padding:12,border:'1px solid var(--ds-border)',borderRadius:8,margin:'12px 0'}},
    h('div',{style:row},h('strong',null,'本地页卡'),h('span',null,badge),button('运行微样自检',()=>act('readiness'),busy||running)),
    h('p',null,'只识别本案登记的 PDF 副本，文字与来源须对照原页人工核实。'),
    h('div',{style:row},
      h('select',{'aria-label':'渲染精度',value:dpi,disabled:busy||running,onChange:e=>choose(Number(e.target.value))},
        ...[200,300].map(n=>h('option',{key:n,value:n},n+' DPI'))),
      button(job&&['interrupted','cancelled','partial'].includes(job.status)?'继续整卷识别':'整卷识别',()=>act('start'),busy||running),
      button('刷新进度',()=>refresh(),busy),
      running&&job.canCancel&&button('取消作业',()=>act('cancel',{jobId:job.id}),busy),
      retry.length>0&&button('补扫本段失败或取消页',()=>act('rescan',{pages:retry}),busy||running)),
    message&&h('p',{role:'alert'},message),
    job&&h('p',{role:'status'},states[job.status]+' · 本次 '+job.processed+'/'+job.requested+' 页 · 已缓存 '+job.cached+
      ' · OCR '+job.ocrCalls+' · 空白 '+job.blank+' · 失败 '+job.failed+' · 取消 '+job.cancelled+
      (job.currentPage?' · 当前原页 '+job.currentPage:'')+(job.error?' · '+job.error:'')),
    !!result?.totalPages&&h('div',{style:row},button('上一段',()=>refresh(offset-size),busy||offset===0),
      h('span',null,'原页 '+(offset+1)+'–'+Math.min(offset+size,result.totalPages)+' / '+result.totalPages),
      button('下一段',()=>refresh(offset+size),busy||offset+size>=result.totalPages)),
    result?.cards.map(card=>h('article',{key:card.page,style:{marginTop:10,paddingTop:8,borderTop:'1px solid var(--ds-border)'}},
      h('div',{style:row},button('查看原页 '+card.page,()=>onPage(card.page)),h('strong',null,labels[card.status]),
        h('span',null,card.dpi+' DPI'),card.error&&h('span',null,errors[card.error]||card.error),
        button('补扫第 '+card.page+' 页',()=>act('rescan',{pages:[card.page]}),busy||running)),
      card.text&&h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:190,overflow:'auto'}},card.text))))
}
