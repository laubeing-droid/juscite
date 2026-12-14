import React,{useEffect,useState,useRef} from 'react'
const h=React.createElement
const service={gotenberg:'Gotenberg',cloudconvert:'CloudConvert',convertapi:'ConvertAPI'}
const button=(name,fn,disabled=false)=>h('button',{type:'button',onClick:fn,disabled},name)
function download(name,data){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))]))
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),2000)
}
export function Conversion({current,api}){
  const [result,set]=useState(),[order,select]=useState([]),[checked,check]=useState(false)
  const [busy,lock]=useState(false),[notice,msg]=useState(''),[backend,choose]=useState('cloudconvert')
  const active=useRef(),secret=useRef()
  const payload={documentId:current.id,caseId:current.case_id,revision:current.revision,target:'pdf'}
  const cancel=()=>active.current&&api('convert',{...payload,action:'cancel',requestId:active.current}).catch(e=>msg(e.message))
  useEffect(()=>()=>{void cancel()},[])
  async function invoke(q={}){
    if(active.current)return
    active.current=crypto.randomUUID()
    lock(true);msg('');set(null);check(false)
    try{
      const r=await api('convert',{...payload,requestId:active.current,...q})
      if(r.configured)msg('已更新 · 可用 '+(r.configured.map(k=>service[k]).join('、')||'无'))
      else{set(r);select([])}
    }catch(e){msg(e.message)}
    finally{lock(false);active.current=null}
  }
  return h('section',{'aria-label':'文书转换',className:'jd-stage'},h('h2',null,'文书转换 · 已保存版本 r'+current.revision),
    h('p',null,'只转换当前已保存的原件，不含尚未保存的编辑。PDF 不会覆盖 DOCX。'),
    button('本机转 PDF',()=>invoke(),busy),busy&&button('停止转换',cancel),
    notice&&h('p',{role:'alert'},notice),
    result&&h('div',null,h('p',{role:'status'},({completed:'已生成',cancelled:'已取消',review:'核对待发原件',failed:'转换未完成'})[result.status]),
      result.attempts.map((r,i)=>h('p',{key:i},[r.backend,r.status||'',r.ok?'成功':r.error,r.classification].filter(Boolean).join(' · '))),
      result.base64&&button('下载转换 PDF',()=>download('已转换-r'+current.revision+'.pdf',result.base64)),
      result.available&&h('div',null,h('p',null,'按点击顺序选择服务，仅瞬态失败会换下一项。'),
        result.available.map(k=>h('label',{key:k},h('input',{type:'checkbox',checked:order.includes(k),
          onChange:e=>select(e.target.checked?[...order,k]:order.filter(v=>v!==k))}),service[k])),
        h('p',null,order.map(k=>service[k]).join(' → ')),
        button('预检所选云服务',()=>invoke({action:'review',ticket:result.ticket,cloud:order}),!order.length)),
      result.original&&h('div',null,h('p',null,'原件未经自动脱敏，包含正文、批注及隐藏信息。将按序发往 '+result.cloud.map(k=>service[k]).join(' → ')+'。'),
        button('下载并核对本次待发原件',()=>download(result.filename,result.original)),
        h('p',null,'SHA256 '+result.sha),
        h('label',null,h('input',{type:'checkbox',checked,onChange:e=>check(e.target.checked)}),'已核对完整原件并获准本次外发'),
        button('使用已配置的云后端重试',()=>invoke({ticket:result.ticket,cloud:result.cloud,allowCloud:true,confirmed:true}),!checked))),
    result?.status!=='completed'&&h('details',null,h('summary',null,'云转换凭据 · 本机所有者'),
      h('select',{value:backend,onChange:e=>{choose(e.target.value);secret.current.value=''}},
        Object.entries(service).map(([value,label])=>h('option',{value,key:value},label))),
      h('input',{type:'password',ref:secret,autoComplete:'off',placeholder:backend==='gotenberg'?'用户名:密码（地址由管理员配置）':'服务令牌'}),
      button('保存凭据',()=>{const credential=secret.current.value;secret.current.value='';if(credential)invoke({action:'configure',credential,backend})},busy),
      button('删除凭据',()=>{secret.current.value='';invoke({action:'configure',credential:'',backend})},busy)))
}
