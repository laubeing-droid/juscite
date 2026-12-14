import React from 'react'
const {createElement:h,useState,useEffect,useRef}=React
const button=(text,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},text)
export function MaterialVolume({api,caseId}){
  const [items,setItems]=useState([]),[order,sort]=useState([]),[prior,list]=useState([])
  const [out,show]=useState(),[view,setView]=useState(),[status,update]=useState(''),[job,active]=useState('')
  const [title,name]=useState('材料合卷'),[allow,confirm]=useState(false),password=useRef(),request=useRef('')
  const send=(action,more)=>api('/materials/volume',{action,caseId,...more})
  const act=async fn=>{try{await fn()}catch(e){update(e.message)}}
  const load=async()=>{
    const data=await api('/evidence-lists',{action:'read',caseId})
    setItems(data.materials);sort([]);list((await send('list')).volumes)
  }
  useEffect(()=>()=>{if(request.current)act(()=>send('cancel',{requestId:request.current}))},[])
  const build=async selection=>{
    const requestId=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    active(requestId);request.current=requestId;show();setView();update('正在核对材料')
    const timer=setInterval(()=>act(async()=>{
      const result=await send('status',{requestId})
      if(request.current===requestId&&result.status!=='idle')update('已核对 '+result.checked+' 件 · '+(result.status==='merging'?'正在生成目录和合卷':'正在读取材料'))
    }),700)
    try{
      const passwords=[password.current.value].filter(Boolean);password.current.value=''
      const result=await send('create',{requestId,title,confirmSignature:allow,passwords,
        items:selection.map(row=>({materialFid:row.id,revision:row.revision}))})
      show({...result,selected:selection});update(({partial:'仅部分合成，请核对失败件',cancelled:'已停止',failed:'无可合并材料',done:'已生成'})[result.status])
      if(result.id)list((await send('list')).volumes)
    }finally{clearInterval(timer);active('');request.current=''}
  }
  const locate=page=>act(async()=>setView(await send('page',{id:out.id,page})))
  const move=(i,offset)=>{const next=order.slice();next.splice(i+offset,0,next.splice(i,1)[0]);sort(next)}
  function download(){
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(out.content),c=>c.charCodeAt(0))],{type:'application/pdf'}))
    a.download=out.title+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
  }
  return h('details',null,h('summary',null,'合成一卷'),
    h('fieldset',{disabled:!!job},button('读取本案材料和历史卷',()=>act(load)),
      h('label',null,'卷名',h('input',{value:title,onChange:e=>name(e.target.value)})),
      items.map(row=>h('p',{key:row.id},h('label',null,h('input',{type:'checkbox',checked:order.includes(row),onChange:e=>sort(e.target.checked?[...order,row]:order.filter(r=>r!==row))}),row.name))),
      h('ol',null,order.map((row,i)=>h('li',{key:row.id},row.name,button('上移',()=>move(i,-1),!i),button('下移',()=>move(i,1),i===order.length-1)))),
      h('label',null,'加密件口令',h('input',{type:'password',autoComplete:'new-password',ref:password})),
      h('label',null,h('input',{type:'checkbox',checked:allow,onChange:e=>confirm(e.target.checked)}),'确认已签名副本可能失效'),
      button('按选择顺序合卷',()=>act(()=>build(order)),!order.length),
      prior.map(v=>h('p',{key:v.id},button(v.title+' · '+new Date(v.created).toLocaleString(),()=>act(async()=>{show(await send('read',{id:v.id}));setView()}))))),
    job&&button('停止合卷',()=>act(()=>send('cancel',{requestId:job}))),
    h('p',{role:'status'},status),
    out?.results?.map(r=>h('p',{key:r.index},(r.index+1)+' · '+(r.error||r.name+' 已处理'),out.selected&&r.error&&button('单件重试',()=>act(()=>build([out.selected[r.index]])),!!job))),
    out?.content&&h('div',null,button('下载卷 PDF',download),out.entries.map(e=>h('p',{key:e.start},button(e.title+' · 第 '+e.printed_page+' 页',()=>locate(e.printed_page)))),
      view&&h('figure',null,button('上一页',()=>locate(view.page-1),view.page<=1),' '+view.page+' / '+out.page_count+' ',button('下一页',()=>locate(view.page+1),view.page>=out.page_count),
        h('img',{src:'data:image/png;base64,'+view.image,style:{display:'block',maxWidth:'100%'},alt:'合卷第 '+view.page+' 页'}))))
}

