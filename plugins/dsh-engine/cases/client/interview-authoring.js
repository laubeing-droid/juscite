import {daNewEditor,daStartNewSearch,undo} from './vendor/docassemble/cm6.js'
const React=require('react')
const {useState,useRef,useEffect}=React,h=React.createElement
const row={display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',marginBlock:'0.65rem'}
const wrap={whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:240,overflow:'auto'}
const example="question: 基本情况\nfields:\n  - 姓名: name\n  - 金额: amount\n    datatype: currency\n  - 序号: index\n    datatype: integer\n  - 日期: when\n    datatype: date\n  - 已确认: yesno\n    datatype: threestate\n---\nevent: final\nquestion: 合成成品\nsubquestion: |\n  ${name} ${currency(amount)} ${ordinal(index)} ${format_date(when)} ${yesno}\n  ${device()} ${current_context()} ${get_chat_log()} ${chat_partners_available()}\n  ${url_action(\"name\")} ${qr_code(name)}"
const encode=value=>btoa(Array.from(new TextEncoder().encode(value),b=>String.fromCharCode(b)).join(''))
function body(file){
  if(!file)return ''
  if(!/\.(yml|yaml|py|md|json|txt|css|js|html|csv|xml)$/i.test(file.path))return null
  try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0)))}
  catch{return null}
}
async function read(file){
  if(!file||file.size>9000000)throw Error('请选择有效文件')
  return new Promise((ok,fail)=>{
    const r=new FileReader()
    r.onerror=()=>fail(r.error)
    r.onload=()=>ok(r.result.split(',')[1])
    r.readAsDataURL(file)
  })
}
const toggle=(arr,k)=>arr.includes(k)?arr.filter(x=>x!==k):[...arr,k]
const choice=(label,on,change)=>h('label',null,h('input',{type:'checkbox',checked:on,onChange:change}),label)
const box=(label,value,change)=>h('label',null,label,' ',h('input',{'aria-label':label,value,onChange:e=>change(e.target.value)}))
const group=(...items)=>h('div',{style:row},...items)
const section=(title,...items)=>h('details',{style:{marginBlock:12}},h('summary',{style:{cursor:'pointer'}},title),...items)
export function InterviewAuthoringPanel({caseId,api,button,download,activeThreadId,FieldControl}){
  const [projects,setProjects]=useState([]),[name,rename]=useState('我的问卷'),[id,setId]=useState('')
  const [project,setProject]=useState({}),[meta,setMeta]=useState({}),[paths,select]=useState([])
  const [path,open]=useState(''),[target,setTarget]=useState('data/questions/主问卷.yml')
  const [term,search]=useState(''),[entry,setEntry]=useState(''),[allow,authorize]=useState(false)
  const [current,setSession]=useState(),[answers,answer]=useState({}),[confirm,confirmDelete]=useState('')
  const [notice,report]=useState(''),[busy,setBusy]=useState(''),[inventory,show]=useState()
  const [diff,setDiff]=useState(),[chosen,mark]=useState([]),[include,setInclude]=useState(false)
  const [pairs,setPairs]=useState([]),[pair,setPair]=useState(0)
  const [remote,bind]=useState({repo:'',branch:'main',commit:'',message:''})
  const [label,setLabel]=useState('1'),[input,setInput]=useState('{"类别":"合同","地区":"甲"}')
  const [training,train]=useState({trainingRevision:0,samples:[]}),[prediction,predict]=useState()
  const files=project.files||[],file=files.find(f=>f.path===path)
  const questions=files.filter(f=>/^data\/questions\/.*\.ya?ml$/i.test(f.path))
  const directory=useRef(null),view=useRef(null),request=useRef(null)
  const call=(op,q={})=>api('/interview-authoring/'+op,{caseId,projectId:id,expectedRevision:project.revision,requestId:request.current,...q})
  useEffect(()=>{
    const text=body(file)
    if(!id||text===null)return
    const bundle=daNewEditor(directory.current,text,path.endsWith('.py')?'py':'yaml','default',true)
    bundle.ev.contentDOM.setAttribute('aria-label','项目正文')
    view.current=bundle.ev
    return ()=>{bundle.ev.destroy();view.current=null}
  },[file,id])
  useEffect(()=>{train({trainingRevision:0,samples:[]});predict(null)},[entry,id])
  const execute=async fn=>{
    if(request.current)return
    request.current=crypto.randomUUID()
    setBusy(request.current);report('')
    try{await fn()}catch(e){report(e.message)}finally{setBusy('');request.current=null}
  }
  const btn=(s,fn,disabled=false,key=s)=>button(s,()=>execute(fn),!!busy||disabled,{key})
  const refresh=async()=>{const {items}=await call('projects',{action:'list'});setProjects(items);return items}
  const load=async(projectId,preferred=path)=>{
    const items=await refresh()
    setDiff(null);confirmDelete('')
    if(id!==projectId){setSession(null);show(null);authorize(false);setPairs([]);bind({repo:'',branch:'main',commit:'',message:''})}
    if(!projectId){setId('');setProject({});return}
    const result=await call('files/list',{projectId})
    const next=result.files.some(f=>f.path===preferred)?preferred:result.files[0]?.path||''
    const qs=result.files.filter(f=>/^data\/questions\/.*\.ya?ml$/i.test(f.path))
    setId(projectId);rename(items.find(p=>p.id===projectId)?.name||'')
    setProject(result);setMeta({...result.meta,deps:result.meta.dependencies.join(',')})
    setEntry(qs.some(f=>f.path===entry)?entry:qs[0]?.path||'')
    select(result.files.map(f=>f.path));open(next);setTarget(next||'data/questions/主问卷.yml')
    if(result.settings)bind(r=>({...r,repo:result.settings.repo,branch:result.settings.branch,commit:result.settings.lastCommit||''}))
  }
  const update=async(op,q,next)=>{
    const r=await call(op,q)
    if(r.available===false){report(r.reason);return}
    await load(r.deleted?'':r.projectId,next)
    report(r.commit?'远端已提交 '+r.commit:r.deleted?'项目已删除':'已保存 · 版本 '+r.revision)
  }
  const create=sample=>update('projects',{action:'create',name,files:sample?[{path:'data/questions/示例.yml',base64:encode(example)}]:undefined})
  const upload=(label,fn)=>h('label',null,label,h('input',{type:'file',disabled:!!busy,onChange:e=>{
    const f=e.target.files[0];e.target.value='';if(f)execute(async()=>fn(await read(f),f.name))
  }}))
  const save=base64=>update('files/save',{path:target,base64,fileRevision:files.find(f=>f.path===target)?.revision||0},target)
  const edit=(action)=>update('files/save',{action,path,target,fileRevision:file.revision},target)
  const session={sessionId:current?.sessionId,sessionRevision:current?.sessionRevision}
  const run=async(action,q={})=>{
    const next=await call('run',{...session,action,entry,...q})
    setSession(next);answer({})
    const {sessions}=await call('files/list')
    setProject(p=>({...p,sessions}))
  }
  const review=async(op,data)=>{
    const result=await call(op,{action:'preview',...data})
    if(result.available===false){report(result.reason);return}
    setDiff({...result,op,threadId:data.threadId});mark(result.files.map(f=>f.path));setInclude(false)
  }
  const ml=async(change,sampleId)=>{
    const data={action:'ml',group:'default',entry,trainingRevision:training.trainingRevision,confirmed:true,sampleId}
    if(change==='predict')data.input=JSON.parse(input)
    else if(change){
      data.change=change
      if(change==='add')data.samples=[{input:JSON.parse(input),label:JSON.parse(label)}]
      if(change==='relabel')data.label=JSON.parse(label)
    }
    const r=await call('run',data)
    if(change==='predict')predict(r)
    else{train(r);predict(null)}
  }
  const remoteInput=(text,k)=>box(text,remote[k],value=>bind({...remote,[k]:value}))
  return h('details',{style:{marginBlock:16}},h('summary',{style:{cursor:'pointer',fontWeight:600}},'问卷项目与模板'),
    h('p',null,'草稿和试答存于本案。发布版本保留当时的文件，后续修改不影响原会话。'),
    group(box('项目名',name,rename),btn('读取本案项目',refresh),btn('新建空项目',()=>create(false)),btn('新建示例项目',()=>create(true))),
    group(...projects.map(p=>btn(p.name+' · v'+p.revision,()=>load(p.id),false,p.id))),
    notice&&h('p',{role:'status',style:wrap},notice),
    busy&&group('正在处理…',button('停止本次运行',()=>call('run',{action:'stop',requestId:busy}).catch(e=>report(e.message)))),
    id&&h('fieldset',{disabled:!!busy,style:{minWidth:0}},
      group(btn('项目改名',()=>update('projects',{action:'rename',name})),
        box('作者',meta.author,v=>setMeta({...meta,author:v})),box('依赖声明（逗号分隔）',meta.deps,v=>setMeta({...meta,deps:v})),
        btn('保存项目资料',()=>update('projects',{action:'settings',author:meta.author,dependencies:meta.deps.split(',').map(s=>s.trim()).filter(Boolean)})),
        btn(confirm==='project'?'确认删除项目及全部会话':'删除此项目',()=>confirm==='project'?update('projects',{action:'delete',confirmed:true}):confirmDelete('project'))),
      h('p',null,'可用目录 data/questions、data/templates、data/static、data/sources 和 modules。Python 模块只支持常量赋值，依赖仅登记。'),
      files.map(f=>h('div',{key:f.path},choice('导出',paths.includes(f.path),()=>select(toggle(paths,f.path))),' ',
        btn((f.path===path?'● ':'')+f.path+' · '+f.size+' B',()=>{open(f.path);setTarget(f.path);confirmDelete('')}))),
      group(box('写入路径',target,setTarget),upload('上传至此路径',save),
        btn('新建文本',()=>save(''),files.some(f=>f.path===target)),
        file&&btn('复制到此路径',()=>edit('copy')),file&&btn('改名至此路径',()=>edit('rename')),
        file&&btn(confirm==='file'?'确认删除选中文件':'删除文件',()=>confirm==='file'?update('files/delete',{path,fileRevision:file.revision,confirmed:true}):confirmDelete('file'))),
      file&&group(h('strong',null,path),btn('下载原件',()=>download({filename:path.split('/').pop(),base64:file.base64,contentType:'application/octet-stream'}))),
      h('div',{ref:directory,style:{maxHeight:350,overflow:'auto'}}),
      file&&body(file)!==null&&group(box('项目查找',term,search),btn('在当前文件查找',()=>daStartNewSearch(view.current,term),!term),
        btn('撤销编辑',()=>undo(view.current)),btn('保存当前草稿',()=>update('files/save',{path,fileRevision:file.revision,base64:encode(view.current.state.doc.toString())},path))),
      group(btn('导出勾选文件 ZIP',async()=>download(await call('export',{paths})),!paths.length),
        upload('导入 ZIP 并预览',base64=>review('import',{base64}))),
      group(h('label',null,'入口 ',h('select',{value:entry,onChange:e=>setEntry(e.target.value)},questions.map(f=>h('option',{key:f.path},f.path)))),
        activeThreadId&&choice('允许本次模板读取本案当前对话',allow,()=>authorize(!allow)),
        btn('试运行草稿',()=>run('start',{threadId:allow?activeThreadId:null}),!entry),
        btn('发布本地版本并作答',()=>run('publish',{threadId:allow?activeThreadId:null}),!entry),
        btn('核对本机函数',async()=>show(await call('run',{action:'inventory'})))),
      inventory&&section('函数状态 · '+inventory.functions.length+' 项',h('pre',{style:wrap},inventory.functions.map(f=>f.name+' · '+f.status).join('\n'))),
      section('恢复会话',...project.sessions.map(s=>btn(s.entry+' · v'+s.definition+' · '+new Date(s.created).toLocaleString(),()=>run('resume',{sessionId:s.id}),false,s.id))),
      current&&h('section',null,h('h4',null,(current.published?'发布版':'草稿试答')+' v'+current.definition+' · '+current.screen.title),
        h('p',{style:wrap},current.screen.subtitle),current.images?.map((svg,i)=>h('img',{alt:'二维码 '+(i+1),width:192,key:i,
          src:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg.replace('<svg ','<svg xmlns="http://www.w3.org/2000/svg" '))})),
        current.screen.fields.map(f=>h('label',{key:f.key,style:row},f.label,h(FieldControl,{f,value:answers[f.key],
          set:v=>answer(prev=>({...prev,[f.key]:v})),error:e=>report(e.message)}))),
        group(!current.finished&&btn('提交本题',()=>run('answer',{values:answers})),btn('返回上一题',()=>run('back')),
          current.actions?.map(a=>btn('回看 '+a.field,()=>run('action',{token:a.token}),false,a.token)),
          current.hasOutput&&['docx','pdf'].map(format=>btn('下载已成 '+format.toUpperCase(),async()=>download(await call('run',{...session,action:'download',format})))))),
      section('训练与预测 · 仅作建议',h('p',null,'样本按入口保留。只有手动确认的变更会用于训练。'),
        group(box('特征 JSON',input,setInput),box('标签 JSON',label,setLabel),
          btn('读取样本',()=>ml()),btn('确认新增训练样本',()=>ml('add')),btn('预测本次输入',()=>ml('predict'))),
        h('div',null,'训练版本 '+training.trainingRevision,training.samples.map(s=>h('div',{key:s.id},JSON.stringify(s.input)+' → '+JSON.stringify(s.label),
          btn('确认改为输入标签',()=>ml('relabel',s.id)),btn('确认删除样本',()=>ml('delete',s.id))))),
        prediction&&h('pre',{style:wrap},prediction.available?'预测建议 '+JSON.stringify(prediction,null,2):'unavailable · 需两类已确认样本')),
      section('GitHub · 仅通过已配置的 MCP 工具',h('p',null,'拉取和发布需要当前案件会话。请核对目标与选定文件，切勿填写密钥。'),
        btn('查找匹配工具',async()=>{const r=await call('github/status');setPairs(r.pairs||[]);setPair(0);if(!r.available)report(r.reason)}),
        pairs.length>0&&group(h('select',{'aria-label':'MCP 工具组合',value:pair,onChange:e=>setPair(+e.target.value)},
          pairs.map((p,i)=>h('option',{value:i,key:i},p.read+' / '+p.write))),
          remoteInput('仓库','repo'),remoteInput('分支','branch'),btn('绑定此工具与仓库',()=>update('github/bind',{repo:remote.repo,branch:remote.branch,...pairs[pair]}))),
        project.settings&&h('div',null,h('strong',null,project.settings.repo+' · '+project.settings.branch+' · '+(project.settings.lastCommit||'尚未拉取')),
          group(remoteInput('目标提交 SHA','commit'),btn('预览拉取',()=>review('github/pull',{threadId:activeThreadId,commit:remote.commit}),!activeThreadId),
            remoteInput('提交说明','message'),btn('预览发布勾选文件',()=>review('github/publish',{threadId:activeThreadId,paths,message:remote.message}),!activeThreadId)))),
      diff&&h('section',null,h('h4',null,'核对差异 · '+[diff.repo,diff.branch,diff.commit,diff.message].filter(Boolean).join(' ')),
        diff.diff.map((r,i)=>h('details',{key:r.path},h('summary',null,diff.op==='github/publish'?r.path:
          choice(r.path,chosen.includes(r.path),()=>mark(toggle(chosen,r.path))),' · '+r.status),
          h('pre',{style:wrap},(r.before||'新增')+' → '+r.after+'\n'+(body(diff.files[i])??'二进制文件')))),
        diff.meta&&choice('一并更新 '+JSON.stringify(diff.meta),include,()=>setInclude(!include)),
        diff.bundle&&btn('下载待发 ZIP',()=>download({...diff.bundle,filename:'待发布.zip',contentType:'application/zip'})),
        btn(diff.op==='github/publish'?'确认发布以上文件到远端':'确认并入选中文件',()=>update(diff.op,{threadId:activeThreadId,action:'apply',token:diff.token,paths:chosen,includeMeta:include,confirmed:true}),!chosen.length),
        btn('放弃本次操作',()=>setDiff(null)))))
}
