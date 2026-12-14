import React from 'react'

const {createElement:h,useState,useRef,useEffect}=React
const button=(text,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},text)
async function fileData(file){
  if(!file||file.size>32*1024*1024)throw Error('请选取 32 MiB 内的文件')
  const bytes=new Uint8Array(await file.arrayBuffer())
  let binary=''
  for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return {name:file.name,content:btoa(binary)}
}
function download(result){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.content),c=>c.charCodeAt(0))],{type:result.filename.endsWith('.pdf')?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}))
  a.download=result.filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
export function PdfAssembly({api,documents,current}){
  const [items,setItems]=useState([]),[fields,setFields]=useState([]),[values,setValues]=useState({})
  const [pdfa,setPdfa]=useState(false)
  const [flat,flatten]=useState(false),[toc,setToc]=useState(true),[overlay,stamp]=useState(),[pages,range]=useState('all')
  const [result,setResult]=useState(),[error,warn]=useState(''),[job,setJob]=useState('')
  const [signature,confirm]=useState(false),[signatures,setImages]=useState({}),[sha,setSha]=useState(''),[progress,stage]=useState('')
  const secret=useRef(),output=useRef(),live=useRef(true),active=useRef('')
  const stop=()=>{if(active.current)api('pdf-tools/cancel',{requestId:active.current}).catch(e=>{if(live.current)warn(e.message)})}
  useEffect(()=>{live.current=true;return()=>{live.current=false;stop()}},[])
  function change(rows){
    setItems(rows);setFields([]);setValues({});setImages({});setResult();setSha('');warn('');confirm(false)
  }
  function move(from,to){
    const copy=items.slice()
    copy.splice(to,0,copy.splice(from,1)[0]);change(copy)
  }
  async function run(mode,rows=items){
    if(active.current)return
    const requestId=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    active.current=requestId;setJob(requestId);warn('');stage('读取材料');setResult()
    const passwords=secret.current.value.split('\n').filter(Boolean)
    const outputPassword=output.current.value
    secret.current.value='';output.current.value=''
    try{
      const files=[]
      for(const item of rows)files.push(item.file?await fileData(item.file):{documentId:item.id,revision:item.revision,caseId:item.case_id})
      const q={passwords,requestId,confirmSignature:signature}
      let route='pdf/assemble'
      if(mode==='extract'||mode==='fill'){
        route='pdf/acroform'
        Object.assign(q,{file:files[0],mode,expected_revision:sha})
        if(mode==='fill'){
          const identity=i=>({field_id:fields[i].name,page:fields[i].page,widget:fields[i].widget})
          q.flatten=flat
          q.values=Object.entries(values).map(([i,value])=>({...identity(i),value}))
          q.signatures=[]
          for(const [i,file] of Object.entries(signatures))if(file){
            if(!window.confirm('将所选图片放入 '+fields[i].name+' 第 '+fields[i].page+' 页，仅作图像印记。继续吗？'))return
            q.signatures.push({...identity(i),file:await fileData(file),confirmed:true})
          }
        }
      }else{
        q.items=files;q.includeToc=mode==='preview'?false:toc
        if(mode==='preview')q.derivative=true
        if(mode==='docx')q.output='docx'
        if(mode==='pdf'){
          if(overlay)q.overlay={file:await fileData(overlay),pages}
          if(pdfa)q.pdfa=true
          if(outputPassword)q.outputPassword=outputPassword
        }
      }
      if(!live.current||active.current!==requestId)return
      stage(({extract:'读取表单',fill:'生成填写副本',pdf:'转换并合卷',docx:'合并 Word',preview:'生成文书预览'})[mode])
      const response=await api(route,q)
      if(!live.current)return
      if(response.fields){setFields(response.fields);setSha(response.sha256);setValues({});setImages({})}
      setResult(response)
    }catch(e){if(live.current)warn(e.message)}
    finally{active.current='';setJob('');stage('')}
  }
  function fieldControl(field,i){
    const update=value=>{
      const copy={...values}
      if(field.type==='radio')for(const n of Object.keys(copy))if(fields[n].name===field.name)delete copy[n]
      copy[i]=value;setValues(copy)
    }
    const value=values[i]??field.value
    if(field.readOnly||field.signed||field.type==='push')return '只读或已签署'
    if(field.type==='signature')return h('input',{type:'file',accept:'.png,.jpg,.jpeg',onChange:e=>setImages({...signatures,[i]:e.target.files[0]})})
    if(field.type==='checkbox'||field.type==='radio'){
      const selected=Object.keys(values).find(n=>fields[n].name===field.name)
      return h('input',{type:field.type,name:field.name,checked:selected===undefined?field.options.includes(value):selected===String(i)&&field.options.includes(value),
        onChange:e=>update(e.target.checked?field.options[0]:'Off')})
    }
    if(field.type==='choice'||field.type==='multi')return h('select',{multiple:field.type==='multi',value:value||'',onChange:e=>update(field.type==='multi'?Array.from(e.target.selectedOptions,o=>o.value):e.target.value)},field.options.map(o=>h('option',{key:o},o)))
    return h(field.multiline?'textarea':'input',{value:value||'',onChange:e=>update(e.target.value)})
  }
  return h('details',{style:{flexShrink:0,maxHeight:'62vh',overflow:'auto'}},h('summary',null,'表单填写与有序合卷'),
    h('fieldset',{disabled:!!job},
      h('label',null,'添加本机材料',h('input',{type:'file',multiple:true,accept:'.pdf,.doc,.docx,.png,.jpg,.jpeg,.tif,.bmp,.webp',onChange:e=>{change(items.concat(Array.from(e.target.files,file=>({file,name:file.name}))));e.target.value=''}})),
      h('select',{'aria-label':'添加文书版本',value:'',onChange:e=>{const doc=documents.find(d=>d.id===e.target.value);if(doc)change([...items,doc])}},
        h('option',{value:''},'添加文书版本'),documents.map(d=>h('option',{key:d.id,value:d.id},d.title+' · r'+d.revision))),
      current&&button('生成当前版 PDF 预览',()=>run('preview',[current])),
      h('ol',null,items.map((item,i)=>h('li',{key:i,draggable:!job,onDragStart:e=>e.dataTransfer.setData('text/plain',String(i)),onDragOver:e=>e.preventDefault(),onDrop:e=>{e.preventDefault();const from=Number(e.dataTransfer.getData('text/plain'));if(!job&&items[from])move(from,i)}},
        item.name||item.title+' · r'+item.revision,button('上移',()=>move(i,i-1),!i),button('下移',()=>move(i,i+1),i===items.length-1),button('移除',()=>change(items.filter((_,n)=>n!==i)))))),
      h('label',null,'原件口令（每次填写，提交后清除）',h('input',{type:'password',ref:secret,autoComplete:'new-password'})),
      h('label',null,h('input',{type:'checkbox',checked:signature,onChange:e=>confirm(e.target.checked)}),'允许修改已签署副本，签名可能失效'),
      h('p',null,button('读取表单字段',()=>run('extract'),items.length!==1)),
      fields.map((f,i)=>h('p',{key:i},h('label',null,f.name+' · '+f.type+' · 第 '+f.page+' 页 · '+(f.filled?'已有值':'未填')+' ',fieldControl(f,i)))),
      fields.length>0&&h('div',null,h('label',null,h('input',{type:'checkbox',checked:flat,onChange:e=>flatten(e.target.checked)}),'展平（副本将不能继续填表）'),button('生成填写副本',()=>run('fill'))),
      h('p',null,h('label',null,h('input',{type:'checkbox',checked:toc,onChange:e=>setToc(e.target.checked)}),'生成目录与书签')),
      h('label',null,'叠印 PDF',h('input',{type:'file',accept:'.pdf',onChange:e=>stamp(e.target.files[0])})),
      overlay&&h('label',null,'输出页含目录，可填 all、odd、even、first、last 或 2-3,5',h('input',{value:pages,onChange:e=>range(e.target.value)})),
      h('label',null,h('input',{type:'checkbox',checked:pdfa,onChange:e=>{setPdfa(e.target.checked);output.current.value=''}}),'归档 PDF/A-2b（不可加密，需本地 Ghostscript、RGB ICC 和 veraPDF）'),
      h('label',null,'输出 PDF 口令（可选）',h('input',{type:'password',disabled:pdfa,ref:output,autoComplete:'new-password'})),
      h('p',null,button('按序合卷',()=>run('pdf'),!items.length),button('仅合并 Word',()=>run('docx'),!items.length))),
    job&&h('p',{role:'status'},progress,button('停止合卷任务',stop)),
    error&&h('p',{role:'alert'},error),
    result?.pdfa&&h('p',{role:'status'},result.pdfa+' 已通过 '+result.validator+' 校验'),
    result?.warning&&h('p',null,result.warning),
    result?.status==='cancelled'&&h('p',null,'任务已停止'),
    result?.results?.map(r=>h('p',{key:r.index},(r.index+1)+' · '+(r.error||r.name+' 已处理'),r.error&&items[r.index]&&button('单件重试',()=>run('pdf',[items[r.index]])))),
    result?.content&&button((result.status==='partial'?'仅含成功件 · ':'')+'下载 '+result.filename,()=>download(result)))
}

