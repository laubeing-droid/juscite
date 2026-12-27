// This routine runs in the customer's browser with no host API, cookie or library.
async function customerSend(el,call,status,refresh,state){
  const files=[...el('files').files]
  if(!files.length||state.upload)return
  if(files.length>32||files.reduce((n,f)=>n+f.size,0)>63*1048576)return status(files,'本批过大，请拆分上传')
  const body=new FormData()
  for(const file of files)body.append('files',file,file.name)
  body.append('note',el('note').value)
  el('send').disabled=true;el('cancel').disabled=false;el('files').disabled=true
  state.upload=new AbortController()
  const timer=setTimeout(()=>state.upload.abort(),60000)
  status(files,'传输中')
  try{
    const data=await (await call('/files',{method:'POST',body,signal:state.upload.signal})).json()
    if(data.items?.length!==files.length)throw Error('请核对已收清单')
    status(files,'已收');el('files').value='';el('note').value=''
  }catch(error){status(files,error.name==='AbortError'?'停止或超时，请核对已收清单后再试':'失败 · '+error.message)}
  finally{clearTimeout(timer);state.upload=null;el('cancel').disabled=true;el('files').disabled=false;await refresh()}
}

function customerScript(sendFiles){
  const token=location.hash.slice(1),root='/share/material-link',el=id=>document.getElementById(id),state={upload:null}
  history.replaceState(null,'',root)
  const errorLabel={upload_rate_limited:'请求太频繁，请稍后再试',upload_denied:'无有效授权或所选版本不可用',upload_token_required:'链接缺少凭据，请重新打开原链接',upload_unavailable:'链接已过期、轮换或撤销',
    upload_quota_exhausted:'剩余额度不足',upload_conflict:'版本或额度冲突，请刷新',upload_multipart_invalid:'材料包无效',
    upload_file_invalid:'有文件为空或类型不符',upload_filename_invalid:'文件名或类型不支持',upload_timeout:'传输超时，请先核对已收清单',upload_storage_failed:'存储失败，请稍后核对'}
  async function call(path,options={}){
    const response=await fetch(root+path,{...options,headers:{'x-upload-token':token},credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'})
    if(response.ok)return response
    const result=await response.json()
    throw Error(errorLabel[result.error]||errorLabel[result.code]||'请求未完成，请核对链接及文件大小')
  }
  const append=(id,text)=>{const li=document.createElement('li');li.textContent=text;el(id).append(li);return li}
  const refresh=async()=>{
    el('sent').replaceChildren();el('replies').replaceChildren()
    el('send').disabled=true;el('quota').textContent='正在查验…'
    try{
      const data=await (await call('/info')).json()
      el('quota').textContent='可用 '+(data.remainingBytes/1048576).toFixed(2)+' MiB，剩余 '+data.remainingPacks+' 批。到期 '+new Date(data.expiresAt).toLocaleString()
      for(const item of data.items)append('sent',item.name+' · '+item.bytes+' 字节 · 已收')
      for(const item of data.results){
        const line=append('replies',item.name+' · '+item.revision.slice(0,12)+' '),button=document.createElement('button')
        button.textContent='下载'
        button.onclick=async()=>{
          try{
            const res=await call('/result-file?'+new URLSearchParams({fid:item.fid,revision:item.revision}))
            const url=URL.createObjectURL(await res.blob()),a=document.createElement('a')
            a.href=url;a.download=item.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)
          }catch(error){el('notice').textContent=error.message}
        }
        line.append(button)
      }
      if(!data.results.length)append('replies','暂无已发布的回复')
      el('send').disabled=!!state.upload||!data.remainingPacks||!data.remainingBytes
    }catch(error){el('quota').textContent=error.message}
  }
  const status=(files,text)=>{el('queue').replaceChildren();for(const file of files)append('queue',file.name+' · '+text)}
  el('files').onchange=()=>status(el('files').files,'排队')
  el('refresh').onclick=refresh
  el('cancel').onclick=()=>state.upload?.abort()
  el('send').onclick=()=>sendFiles(el,call,status,refresh,state)
  refresh()
}

export function customerUploadHtml(nonce){
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>材料交接</title><style nonce="'+nonce+'">body{margin:0;background:#f4f6f7;color:#183239;font:16px/1.6 system-ui,sans-serif}main{max-width:680px;margin:auto;padding:3vw}section{padding:22px;margin:18px 0;background:white;border:1px solid #dde3e5;border-radius:12px}h1,h2{line-height:1.25}h2{font-size:19px;margin:0 0 12px}button,input,textarea{font:inherit;max-width:100%;box-sizing:border-box}button{border:1px solid #c2d1d0;background:#fff;color:#12665d;border-radius:7px;padding:7px 16px;cursor:pointer;margin:4px}button:disabled{opacity:.55;cursor:default}#send{background:#146257;color:#fff}textarea{display:block;width:100%;margin:8px 0;padding:10px;border-radius:7px;border:1px solid #bbcbca}li{overflow-wrap:anywhere}p,label{color:#425861}</style></head>'+
    '<body><main><h1>材料交接</h1><p role="status" id="quota"></p><section><h2>提交材料</h2><label>选择文件 <input type="file" multiple id="files" accept=".txt,.pdf,.csv,.jpg,.jpeg,.png,.docx,.xlsx,.pptx"></label>'+
    '<p>每批最多 32 件、63 MiB。请勿上传压缩包或可执行文件。收件后由律师核对。</p><label>备注<textarea id="note" rows="3" maxlength="2000"></textarea></label>'+
    '<button id="send" disabled>确认上传</button><button id="cancel" disabled>停止上传</button><ul id="queue" aria-live="polite"></ul></section>'+
    '<section><h2>本链接已收材料</h2><ul id="sent"></ul><button id="refresh">刷新清单</button></section>'+
    '<section><h2>律师回复</h2><p id="notice" role="alert"></p><ul id="replies"></ul></section></main>'+
    '<script nonce="'+nonce+'">('+customerScript.toString()+')('+customerSend.toString()+')</script></body></html>'
}

function renderUploadLink(h,link,{materials,choices,pick,busy,button,change}){
  const off=!link.enabled||link.expiresAt<=Date.now(),ids=choices[link.id]||[]
  return h('article',{key:link.id,style:{borderTop:'1px solid var(--ds-border)',paddingBlock:14}},
    h('h3',null,link.scope.label||link.id),
    h('p',null,(!link.enabled?'已撤销':off?'已过期':'有效')+' · '+new Date(link.expiresAt).toLocaleString()+' · '+link.usedPacks+'/'+link.quotaPacks+' 批 · '+link.usedBytes+'/'+link.quotaBytes+' 字节'),
    button('轮换并作废旧链接',()=>change('rotate',{linkId:link.id}),off),
    button('撤销链接，保留原件',()=>change('revoke',{linkId:link.id}),!link.enabled),
    h('ul',null,...link.items.map(r=>h('li',{key:r.materialFid},r.fileName+' · '+r.bytes+' 字节 · '+r.note))),
    h('details',null,h('summary',null,'选择发布版本 · 已下载的副本无法收回'),
      ...materials.map(item=>h('label',{key:item.fid,style:{display:'block'}},h('input',{type:'checkbox',checked:ids.includes(item.fid),disabled:busy||off,
        onChange:e=>pick({...choices,[link.id]:e.target.checked?[...ids,item.fid]:ids.filter(id=>id!==item.fid)})}),
        item.name+' · '+item.fid+' · '+item.revision.slice(0,12))),
      button('确认替换发布清单',()=>change('publish',{linkId:link.id,confirm:true,fids:materials.filter(m=>ids.includes(m.fid)).map(({fid,revision})=>({fid,revision}))}),off)))
}

export function PublicUploadPage({caseId=''}={}){
  const React=require('react'),h=React.createElement,{useState,useEffect,useRef}=React
  const [cases,setCases]=useState([]),[selected,select]=useState(caseId),[state,set]=useState(null),[error,report]=useState('')
  const [secret,show]=useState(''),[form,edit]=useState({label:'',days:7,mib:2048,packs:100}),[choices,pick]=useState({})
  const [busy,lock]=useState(false),sequence=useRef(0)
  async function call(path,body){
    const req=window.jusciteRuntimeRequest||window.dsGui.runtimeRequest
    const response=await req('/v1/dsh/plugin-api/api/juscite-workspace/intake/links'+path,body?'POST':'GET',body?JSON.stringify(body):undefined)
    const value=JSON.parse(response.body||'{}')
    if(!response.ok)throw Error(value.code||value.error?.message||value.error||'请求未完成')
    return value
  }
  async function load(id){
    const current=++sequence.current
    report('');lock(true)
    try{
      const result=await call(id?'?caseId='+encodeURIComponent(id):'')
      if(current!==sequence.current)return
      if(!id)setCases(result.cases)
      else{set(result);pick(Object.fromEntries(result.links.map(link=>[link.id,link.results.filter(f=>result.materials.some(m=>m.fid===f.fid&&m.revision===f.revision)).map(f=>f.fid)])))}
    }catch(e){if(current===sequence.current)report(e.message)}
    finally{if(current===sequence.current)lock(false)}
  }
  useEffect(()=>{select(caseId);set(null);show('');load(caseId);return()=>{sequence.current++}},[caseId])
  async function change(action,body){
    const current=sequence.current
    report('');show('');lock(true)
    try{
      const result=await call('/'+action,{caseId:selected,...body})
      if(current!==sequence.current)return
      if(result.token)show('/share/material-link#'+result.token)
      await load(selected)
    }catch(e){if(current===sequence.current){report(e.message);lock(false)}}
  }
  const field=(key,label,type='number')=>h('label',{key},label,h('input',{type,value:form[key],disabled:busy,onChange:e=>edit({...form,[key]:e.target.value})}))
  const button=(label,fn,disabled)=>h('button',{type:'button',disabled:busy||disabled,onClick:fn},label)
  return h('section',{'aria-label':'客户上传链接'},h('h2',null,'客户上传链接'),
    !caseId&&h('label',null,'所属案件',h('select',{disabled:busy,value:selected,onChange:e=>{select(e.target.value);set(null);show('');load(e.target.value)}},
      h('option',{value:''},'请选择'),...cases.map(c=>h('option',{key:c.id,value:c.id},c.title)))),
    error&&h('p',{role:'alert'},'请核对创建者权限、案件归属和额度。'+error),
    state&&h('div',null,
      !state.enabled&&h('p',null,'当前仅可配置，公开入口未启用。'),
      h('p',null,'默认仅本机可访问。上传件按客户提交材料入案，使用前需核实。仅向客户提供已核准的分享地址。'),
      h('div',{style:{display:'flex',flexWrap:'wrap',gap:12}},field('label','内部备注','text'),field('days','有效天数'),field('mib','总额度 MiB'),field('packs','批数'),
        button('生成链接',()=>change('create',{label:form.label,ttlDays:Number(form.days),quotaBytes:Number(form.mib)*1048576,quotaPacks:Number(form.packs)})),
        button('刷新',()=>{show('');load(selected)})),
      secret&&h('div',null,
        state.localOrigin&&h('label',null,'本机访问地址（异机不可用）',h('input',{readOnly:true,value:state.localOrigin+secret,onFocus:e=>e.target.select()})),
        h('label',null,'分享路径（仅本次显示，拼接至已核准的分享站点）',h('input',{readOnly:true,value:secret,onFocus:e=>e.target.select()})),button('收起',()=>show(''))),
      ...state.links.map(link=>renderUploadLink(h,link,{materials:state.materials,choices,pick,busy,button,change}))))
}
