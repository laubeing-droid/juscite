import React from 'react'
const {createElement:h,useState,useEffect,useRef}=React

export function BrowserControls({threadId,request}){
  const [value,setValue]=useState({state:'off',available:[]})
  const [persistent,persist]=useState(false)
  const [sites,setSites]=useState(''),[engine,setEngine]=useState('cdp')
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const live=useRef(false)
  async function run(action){
    setBusy(true)
    try{
      const result=await request('juscite-workspace/browser',{threadId,action,backend:engine,persistent:persistent&&['cdp','edge','chrome'].includes(engine),
        origins:sites.trim().split(/\s+/).filter(Boolean).map(s=>s.replace(/\/$/,''))})
      if(live.current){setValue(result);setError('')}
    }catch(e){if(live.current)setError(e.message)}
    finally{if(live.current)setBusy(false)}
  }
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  const button=(text,action)=>h('button',{type:'button',disabled:busy,onClick:()=>run(action)},text)
  return h('details',{className:'juscite-home-sources',onToggle:e=>{if(e.currentTarget.open)void run('status')}},
    h('summary',null,'本会话浏览器'),
    h('p',null,'独立浏览器仅开放下列网站的读取操作。不转发登录 Cookie，不自动登录。登录、验证码、签署和提交请由本人另行完成。'),
    error&&h('p',{role:'alert'},error),
    h('p',{role:'status'},value.paused?'已交由人工处理':({off:'未授权',ready:'等待首次操作',connected:'已连接',disconnected:'连接已断开，请解除后重新授权'})[value.state],
      value.persistent&&' · 独立站点数据保留，登录状态未知',value.backend&&' · '+value.backend,value.targetId&&' · 标签 '+value.targetId),
    value.state==='off'?h('div',null,
      h('label',null,'控制器 ',h('select',{value:engine,onChange:e=>setEngine(e.target.value)},
        Object.entries({cdp:'Chrome / Edge（自动发现）',chrome:'Chrome',edge:'Edge',extension:'授权扩展',camofox:'Camofox',lightpanda:'Lightpanda'})
          .map(([id,label])=>h('option',{key:id,value:id,disabled:!value.available.includes(id)},label+(value.available.includes(id)?'':'（未部署）'))))),
      h('label',null,'网站来源，每行一个 ',h('textarea',{placeholder:'https://example.org',value:sites,onChange:e=>setSites(e.target.value)})),
      ['cdp','edge','chrome'].includes(engine)&&h('label',null,h('input',{type:'checkbox',checked:persistent,onChange:e=>persist(e.target.checked)}),
        '仅为本人本案本会话和这些网站保留独立站点数据。解除会关闭窗口，再次授权相同范围可恢复。'),
      button('仅授权这些网站','bind')):
      h('div',null,h('p',null,value.origins.join(' · ')),
        value.state!=='disconnected'&&(value.paused?button('恢复控制','resume'):button('转人工处理','pause')),
        button('解除授权并关闭','release')),button('刷新连接','status'))
}
