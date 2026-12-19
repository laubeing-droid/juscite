import {many,media,validate} from '../question-types.js'
import {daNewEditor,daStartNewSearch,undo} from './vendor/docassemble/cm6.js'
import {InterviewTablePanel,MlTrainingPanel} from './questionnaire-tools.js'
const React=require('react')
const {useState,useEffect}=React
const h=React.createElement
const row={display:'flex',flexWrap:'wrap',gap:8,alignItems:'center',marginBlock:10}
const show=value=>value==null?'未填':typeof value==='boolean'?value?'是':'否':String(value)
async function selected(file){
  if(file.size>4500000||!file.size)throw Error('请选非空文件，每件最多 4.5 MB')
  return new Promise((ok,fail)=>{
    const reader=new FileReader()
    reader.onerror=()=>fail(reader.error)
    reader.onload=()=>ok({name:file.name,base64:reader.result.split(',')[1]})
    reader.readAsDataURL(file)
  })
}
function FieldControl({f,value,set,error}){
  const t=f.datatype
  const attrs={'aria-label':f.label||f.key,style:{padding:6,minWidth:180}}
  if(media(t))return h('input',{...attrs,type:'file',multiple:many(t),
    ...(['camera','user','environment'].includes(t)?{accept:'image/*',capture:t==='camera'?'environment':t}:{}),
    onChange:e=>{const files=Array.from(e.target.files);set(Promise.all(files.map(selected)).then(rows=>many(t)?rows:rows[0],e=>{error(e);return e}))}})
  if(t==='settrue')return h('input',{...attrs,type:'checkbox',checked:value===true,onChange:e=>set(e.target.checked)})
  const choices=t==='boolean'||t==='threestate'?[{label:'是',value:f.sign!==-1},{label:'否',value:f.sign===-1},
    ...t==='threestate'?[{label:'不确定',value:null}]:[]]:f.choices
  if(choices){
    if(many(t)||['radio','object_radio'].includes(t))return h('span',null,choices.map(c=>
      h('label',{key:c.value},h('input',{type:many(t)?'checkbox':'radio',name:f.key,
        checked:many(t)?!!value?.includes(c.value):value===c.value,
        onChange:e=>set(!many(t)?c.value:e.target.checked?[...(value||[]),c.value]:value.filter(v=>v!==c.value))}),c.label)))
    return h('select',{...attrs,value:choices.findIndex(c=>c.value===value),onChange:e=>set(choices[e.target.value]?.value)},
      h('option',{value:-1},'请选择'),choices.map((c,i)=>h('option',{key:i,value:i},c.label)))
  }
  const type=({date:'date',datetime:'datetime-local',time:'time',email:'email',password:'password',range:'range'})[t]||'text'
  return h('span',null,h(t==='area'?'textarea':'input',{...attrs,type,value:value??'',onChange:e=>set(e.target.value),
    min:f.min,max:f.max,step:f.step,maxLength:f.maxlength?Number(f.maxlength):undefined,
    inputMode:['integer','number','currency'].includes(t)?'decimal':undefined}),t==='range'&&show(value))
}
function ReviewList({items,act,button}){
  return h('table',{style:{width:'100%',textAlign:'left'}},h('tbody',null,items.map((r,i)=>
    h('tr',{key:i},h('th',null,r.label),h('td',null,r.reason||show(r.value)),
      h('td',null,r.extras&&button(r.remove!=null?'删除此项':'修改',()=>act(r.extras.action)))))))
}
const languages={zh:'中文',en:'English',es:'Español',de:'Deutsch'}
function AuthorEditor({initial,post,run,btn,download,busy,close}){
  const [revision,setRevision]=useState(initial.definitionRevision)
  const [target,setTarget]=useState('en'),[readOnly,lock]=useState(false)
  const [notice,report]=useState(''),[term,search]=useState('')
  const editors=React.useRef({}),container=React.useRef(null)
  useEffect(()=>{
    const views=editors.current
    for(const mode of ['yaml','python']){
      const parent=container.current.querySelector('[data-mode="'+mode+'"]')
      const bundle=daNewEditor(parent,initial[mode],mode==='python'?'py':'yaml','default',true)
      bundle.ev.contentDOM.setAttribute('aria-label',mode+' 草稿')
      views[mode]=bundle
    }
    return ()=>{for(const view of Object.values(views))view.ev.destroy();editors.current={}}
  },[initial])
  const call=(op,data={})=>post(op,{definition:initial.definition,expectedDefinitionRevision:revision,requestId:requestKey(),...data})
  const saved=r=>{
    if(r.errors){report(r.errors.map(x=>'第 '+x.row+' 行 · '+x.reason).join('\n'));return}
    setRevision(r.definitionRevision)
    report('已保存定义 '+r.definitionRevision+'。当前会话保留旧版，重新开始才使用新译本。')
  }
  return h('section',{ref:container,'aria-label':'问卷作者区'},
    h('h4',null,'问卷作者区 · 最新定义 '+revision),
    h('p',null,'只保存草稿，YAML 和 Python 不会执行。翻译使用随包问卷原文。'),
    h('style',null,'.question-code{max-height:18rem;overflow:auto;border:1px solid #8886}.question-code.cm-full-screen{position:fixed;inset:0;max-height:none;z-index:10000;background:Canvas;color:CanvasText}'),
    h('div',{style:row},
      h('input',{'aria-label':'查找内容',placeholder:'查找内容',value:term,onChange:e=>search(e.target.value)}),
      btn(readOnly?'恢复编辑':'切为只读',()=>{
        for(const v of Object.values(editors.current))readOnly?v.enable():v.disable()
        lock(!readOnly)
      })),
    ['yaml','python'].map(mode=>h('div',{key:mode},
      h('div',{style:row},h('strong',null,mode==='yaml'?'YAML':'Python'),
        btn('查找 '+mode,()=>daStartNewSearch(editors.current[mode].ev,term),!term),
        btn('撤销 '+mode,()=>undo(editors.current[mode].ev),readOnly)),
      h('div',{'data-mode':mode,className:'question-code'}))),
    h('div',{style:row},btn('保存草稿',()=>run(async()=>{
      const values=Object.fromEntries(Object.entries(editors.current).map(([key,bundle])=>[key,bundle.ev.state.doc.toString()]))
      saved(await call('definitions/save',values))
    }),readOnly),btn('关闭作者区',close)),
    h('div',{style:row},h('select',{'aria-label':'翻译目标语言',value:target,disabled:busy,onChange:e=>setTarget(e.target.value)},
      ['en','es','de'].map(code=>h('option',{key:code,value:code},languages[code]))),
      btn('导出翻译工作簿',()=>run(async()=>download(await call('translation_export',{language:target})))),
      h('label',null,'导入译文并生成新版 ',h('input',{type:'file',accept:'.xlsx',disabled:busy,onChange:e=>{
        const file=e.target.files[0]
        e.target.value=''
        if(file)run(async()=>saved(await call('translation_import',{language:target,...await selected(file)})))
      }}))),
    notice&&h('p',{role:'status',style:{whiteSpace:'pre-wrap'}},notice))
}

const requestKey=()=>crypto.getRandomValues(new Uint32Array(4)).join('-')

import {InterviewAuthoringPanel} from './interview-authoring.js'
export function InterviewsPanel({api,button,caseId,download,evidence,activeThreadId}){
  const [defs,D]=useState([]),[sessions,S]=useState([]),[current,C]=useState(),[answers,A]=useState({})
  const [history,H]=useState(),[busy,B]=useState(false),[message,M]=useState(''),[requestId,R]=useState()
  const [templates,T]=useState(),[migration,P]=useState(),[selectedDocs,L]=useState([]),[suggestions,G]=useState([])
  const [material,Material]=useState(''),[grant,Grant]=useState()
  const [author,setAuthor]=useState()
  const [role,Role]=useState('party')
  const get=(op,q={})=>api('/interviews/'+op+'?'+new URLSearchParams({caseId,...q}))
  const post=(op,q)=>api('/interviews/'+op,{caseId,sessionId:current?.sessionId,expectedRevision:current?.revision??0,...q})
  const refresh=async()=>S((await get('sessions/list')).items)
  const error=e=>M(e.message)
  const run=async fn=>{M('');B(true);try{await fn()}catch(e){error(e)}finally{B(false);R(null)}}
  const useSnapshot=s=>{
    P(null);C(s);H(null);G([]);Material('')
    A(Object.fromEntries(s.screen.fields.filter(f=>Object.hasOwn(s.answers,f.key)).map(f=>[f.key,s.answers[f.key]])))
  }
  const update=(op,data={})=>run(async()=>{
    const requestId=requestKey()
    R(requestId)
    const next=await post(op,{requestId,...data})
    if(next.preview){P(next);return}
    if(op==='set_language'){C(next);H(null)}
    else{setAuthor(null);useSnapshot(next)}
    await refresh()
  })
  const open=sessionId=>run(async()=>{useSnapshot(await get('sessions/list',{sessionId}));setAuthor(null)})
  useEffect(()=>{run(async()=>{D((await get('definitions')).items);await refresh()})},[caseId])
  const btn=(label,fn,disabled=false,key=label)=>button(label,fn,disabled||busy,{key})
  const screen=current?.screen
  const start=d=>btn(d.title+(d.available===false?'（组件不可用）':''),()=>update('sessions/start',{expectedRevision:0,definition:d.id}),d.available===false,d.id)
  const send=async()=>{
    try{
      const values=Object.fromEntries(await Promise.all(screen.fields.map(async f=>{
        const value=await answers[f.key]
        if(value instanceof Error)throw value
        if(!media(f.datatype))validate(f,value)
        return [f.key,value]
      })))
      const source=evidence.find(e=>e.id===material)
      update('answer',{values,evidence:source&&{id:source.id,sha256:source.sha256}})
    }catch(e){error(e)}
  }
  return h('section',{'aria-label':'要素式问卷',style:{padding:16,border:'1px solid var(--ds-border)',borderRadius:10,marginBottom:20}},
    h('h3',null,'要素式问卷'),
    h(InterviewAuthoringPanel,{FieldControl,caseId,api,button,download,activeThreadId}),
    h('div',{style:row},defs.map(start),btn('选择文书模板',()=>run(async()=>T(await get('templates'))))),
    templates&&h('div',{style:row},templates.items.map(start)),
    sessions.length>0&&h('div',{style:row},h('strong',null,'继续作答'),sessions.map(s=>btn(
      (defs.find(d=>d.id===s.definition)?.title||s.definition)+' · v'+s.revision,()=>open(s.id),false,s.id))),
    busy&&h('p',{role:'status'},'正在处理… ',requestId&&button('停止',()=>post('stop',{requestId}).catch(error))),
    message&&h('p',{role:'alert'},message),
    current?.engine==='docassemble-1.10.18'&&h('div',null,
      h('div',{style:row},h('label',null,'问卷语言 ',h('select',{value:current.locale?.language||'zh',disabled:busy,onChange:e=>update('set_language',{language:e.target.value})},
        Object.entries(languages).map(([code,label])=>h('option',{key:code,value:code},label)))),
        !author&&btn('问卷作者区',()=>run(async()=>setAuthor(await post('author',{requestId:requestKey(),definition:current.definition}))))),
      current.locale?.fallback&&h('p',null,current.locale.fallback),
      current.locale?.translated===false&&h('p',null,'当前定义没有该语言译文，显示原文。'),
      Object.entries(current.locale?.amounts||{}).map(([key,v])=>h('p',{key},(key==='fee'?'费用':'收入')+' · '+v.raw+' '+v.currency+' · '+v.display+'（未换汇）')),
      author&&h(AuthorEditor,{initial:author,post,run,btn,download,busy,close:()=>setAuthor(null)})),
    current&&h('div',{key:current.sessionId+':'+current.revision},
      h('p',null,current.title+' · 定义 '+current.version+' · 第 '+current.revision+' 版'),
      h('h4',null,screen.title),screen.subtitle&&h('p',{style:{whiteSpace:'pre-wrap'}},screen.subtitle),
      screen.fields.map(f=>h('div',{key:f.key,style:row},h('span',null,(f.label||screen.title)+(f.required?' *':'')),
        h(FieldControl,{f,value:answers[f.key],set:v=>A(a=>({...a,[f.key]:v})),error}))),
      current.table?h(InterviewTablePanel,{current,btn,update,run,post,download,busy,requestKey}):screen.review&&h(ReviewList,{items:screen.review,act:token=>update('action',{token}),button:btn}),
      current.deleted?.length>0&&h('details',null,h('summary',null,'查看已删除原行'),current.deleted.map(r=>
        h('p',{key:r.rowItemId},'删除前 v'+r.revision+' · '+r.name+' · '+r.address))),
      h(MlTrainingPanel,{current,btn,busy,post,run,update,download,requestKey,R,answers}),
      h('div',{style:row},btn('回退',()=>update('back'),!current.canBack),
        !screen.complete&&btn(screen.kind==='review'?(screen.resume?'继续访谈':'确认完成'):'保存并继续',send),
        screen.complete&&btn('下载事实表',()=>run(async()=>download(await post('sessions/download')))),
        screen.complete&&btn('确认另存文书',()=>run(async()=>{await post('save',{confirm:true});useSnapshot(await get('sessions/list',{sessionId:current.sessionId}));M('已存入本案文书')}))),
      screen.kind==='review'&&h('select',{'aria-label':'确认材料锚',value:material,onChange:e=>Material(e.target.value)},
        h('option',{value:''},'可选 · 对照本案材料'),evidence.filter(e=>e.sha256).map(e=>h('option',{key:e.id,value:e.id},e.name))),
      current.evidence&&btn('取回对照材料 '+current.evidence.name,()=>run(async()=>download(await post('file',{evidenceId:current.evidence.id})))),
      grant&&btn('撤销本次候选授权',()=>run(async()=>{await post('stop',{token:grant});Grant(null);M('已撤销')})),
      current.files.map(f=>btn('取回 '+f.name,()=>run(async()=>download(await post('file',{fileId:f.id,revision:current.revision}))),false,f.id)),
      Object.keys(current.source||{}).map(key=>btn('核对 '+key+' 的文书原行',()=>run(async()=>{
        const source=await post('source',{key})
        M(source.title+' v'+source.revision+' 第 '+source.line+' 行 · '+source.text)
      }),false,key)),
      current.documents.map(d=>h('p',{key:d.basis},'文书 '+d.document_id+' · 依据第 '+d.basis+' 版'+(d.stale?' · 已过期':''))),
      screen.complete&&h('div',{style:row},h('select',{'aria-label':'主体角色',value:role,onChange:e=>Role(e.target.value)},
        ['party','原告','被告','第三人'].map(role=>h('option',{key:role,value:role},role==='party'?'一般当事人':role))),
        Object.keys(current.answers).filter(k=>k==='name'||k.endsWith('.name.text')).map(key=>btn('确认新增主体 '+current.answers[key],()=>update('party',{key,role,confirm:true}),false,key))),
      current.definition.startsWith('case_form:')&&h('div',null,
        btn('预览定义更新',()=>update('migrate')),
        migration&&h('div',null,h('p',null,'删除、类型变化或需重填字段：'+(migration.diff.map(d=>d.key).join('、')||'无')),btn('确认迁移至 '+migration.version,()=>update('migrate',{confirmVersion:migration.version}))),
        btn('选择两份文书提取候选',()=>run(async()=>T(await get('templates')))),
        templates&&h('div',{style:row},templates.documents.map(d=>h('label',{key:d.id},h('input',{type:'checkbox',
          checked:selectedDocs.some(i=>i.id===d.id),onChange:e=>{L(e.target.checked?[...selectedDocs,d]:selectedDocs.filter(i=>i.id!==d.id));G([])}}),d.title+' v'+d.revision)),
          btn('授权 AI 读取两份文书的候选',()=>run(async()=>{
            const r=await post('suggest',{documents:selectedDocs,shareCandidates:true})
            G(r.candidates);Grant(r.token)
            M('仅限当前受控回合手动提供给 interview_suggest，两分钟内一次有效 · '+JSON.stringify({caseId,sessionId:current.sessionId,expectedRevision:current.revision,token:r.token}))
          }),selectedDocs.length!==2),
          btn('本地提取',()=>run(async()=>G((await post('suggest',{documents:selectedDocs})).candidates)),selectedDocs.length!==2)),
        suggestions.map((c,i)=>h('p',{key:i},c.key+'：'+c.value+' · '+c.documentId+' v'+c.revision+' 第 '+c.line+' 行 ',
          btn('确认此值',()=>update('accept',{...c,confirm:true,documents:selectedDocs}),screen.fields[0]?.key!==c.key)))),
      h('div',{style:row},'查看历史版本',h('select',{'aria-label':'查看历史版本',value:history?.revision||'',onChange:e=>{
        const revision=e.target.value
        if(!revision)H(null)
        else run(async()=>H(await get('history',{sessionId:current.sessionId,revision})))
      }},h('option',{value:''},'选择版本'),Array.from({length:current.revision},(_,i)=>h('option',{key:i,value:i+1},i+1)))),
      history&&history.files.map(f=>btn('取回旧版 '+f.name,()=>run(async()=>download(await post('file',{fileId:f.id,revision:history.revision}))),false,f.id)),
      history&&h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify(history.answers,null,2))))
}

