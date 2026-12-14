import React from 'react'

const {createElement:h,useState,useEffect,useRef}=React
const templates={'刑事':['询问笔录','物证','书证'],'经济纠纷':['合同','银行流水','书证'],'金融犯罪':['银行流水','审计报告','询问笔录','电子数据']}
const checks=t=>templates[t].map(label=>({label,status:'',enabled:true}))
const button=(name,click,disabled=false)=>h('button',{type:'button',disabled,onClick:click},name)
const select=(value,items,change)=>h('select',{value,onChange:e=>change(e.target.value)},items.map(v=>h('option',{value:v,key:v},v||'按名称与文本提示')))
const row=(...content)=>h('div',{style:{display:'flex',flexWrap:'wrap',alignItems:'center',gap:8,marginBlock:6}},...content)
const box={padding:10,border:'1px solid var(--ds-border)',borderRadius:8,marginBlock:8,overflowWrap:'anywhere'}
const statusNames={blank:'空白',failed:'失败',cancelled:'已取消',unread:'未解析'}

export function GapPanel(props){
  return h(Panel,{...props,key:JSON.stringify([props.caseId,props.files.map(f=>[f.fid,f.sha256,f.hasText])])})
}
function Panel({caseId,api,files,onPage}){
  const [fids,pick]=useState([]),[template,setTemplate]=useState('经济纠纷'),[checklist,edit]=useState(checks(template))
  const [days,setDays]=useState('60'),[preview,show]=useState(),[selected,choose]=useState([]),[runs,list]=useState([])
  const [busy,setBusy]=useState(false),[notice,tell]=useState(''),[progress,report]=useState(''),generation=useRef(0)
  const names=new Map(files.map(f=>[f.fid,f.name]))
  const post=(op,body)=>api('/evidence-gaps/'+op,{...body,caseId})
  function reset(){show(null);choose([]);report('');tell('')}
  async function execute(fn){
    const n=++generation.current
    setBusy(true);tell('')
    try{await fn(()=>generation.current===n)}
    catch(e){if(generation.current===n)tell(e.message)}
    finally{if(generation.current===n)setBusy(false)}
  }
  const refresh=async live=>{
    const data=await post('preview',{action:'list'})
    if(live())list(data.runs)
  }
  useEffect(()=>{execute(refresh);return ()=>{generation.current++}},[caseId])
  const analyze=batched=>execute(async live=>{
    reset()
    const scope={fids,template,days:Number(days),batched,checklist:checklist.filter(c=>c.enabled)}
    let token
    if(batched){
      for(let part=1;;part++){
        const info=await post('preview',{...scope,part,token})
        if(!live())return
        token=info.token
        report('已核对 '+part+' / '+info.batches+' 批，本批可读 '+info.readPages+' / '+info.records+' 页')
        if(part===info.batches)break
      }
    }
    const data=await post('preview',{...scope,token})
    if(live())show(data)
  })
  const save=()=>execute(async live=>{
    const result=await post('save',{...preview.scope,token:preview.token,candidateIds:selected})
    if(!live())return
    tell('新增 '+result.inserted+' 项，已有 '+result.duplicates+' 项')
    choose([])
    await refresh(live)
  })
  const mutate=(run,c,fields)=>execute(async live=>{
    try{
      const result=await post('save',{id:run.id,candidateId:c.candidateId,expectedRevision:c.revision,...fields})
      if(live())tell(result.partial?.task||'已更新')
    }finally{if(live())await refresh(live)}
  })
  const change=(i,fields)=>{reset();edit(checklist.map((r,j)=>i===j?{...r,...fields}:r))}
  function links(items,stale=false){
    return items?.length?h('details',null,h('summary',null,'页线索（'+items.length+'）'),
      h('div',{style:{maxHeight:180,overflow:'auto'}},items.map(({fid,page,quote,status},i)=>
        h('button',{type:'button',key:i,disabled:stale||!names.has(fid),onClick:()=>onPage(fid,page)},
          (names.get(fid)||fid)+' · 第'+page+'页 '+(quote||statusNames[status]||''))))):null
  }
  function view(run){
    const {coverage:v,stale,id}=run
    return h('div',{style:box,key:id||run.token},
      h('strong',null,(id?'已保存 · '+new Date(run.createdAt).toLocaleString():'预览 · 尚未保存')+(stale?' · 来源已变化，请重新分析':'')),
      h('p',null,run.scope.template+' · '+run.rulesVersion+' · '+v.batches+' 批 · '+(v.pageCount===null?'总页数未知，已列 '+v.pageRecords+' 个页记录':v.pageCount+' 页')+' · 未读或空白 '+v.unread.length+' 项'),
      links(v.unread,stale),
      h('details',null,h('summary',null,'核对范围与版本'),run.sources.map(s=>h('p',{key:s.fid},s.name+' · '+s.fid+' · '+s.revision)),
        h('p',null,run.scope.days+' 天 · '+run.scope.checklist.map(c=>c.label+' '+c.status).join('、'))),
      !run.candidates.length&&h('p',null,'未发现符合所选规则的候选，仍须人工核对。'),
      run.candidates.map(c=>h('article',{style:box,key:c.candidateId},
        h('strong',null,c.strength+' · '+c.description),
        h('p',null,c.suggestion),links(c.refs,stale),
        c.possibleSupport?.length>0&&h('div',null,'可能对应的记录',links(c.possibleSupport,stale)),
        id?h(Disposition,{key:c.revision,c,busy:busy||stale,send:data=>mutate(run,c,data)}):
          h('label',null,h('input',{type:'checkbox',checked:selected.includes(c.candidateId),onChange:e=>choose(e.target.checked?[...selected,c.candidateId]:selected.filter(x=>x!==c.candidateId))}),'保留此候选'))),
      !id&&button('保存所选候选',save,busy||!selected.length))
  }
  return h('section',{style:box},h('h3',null,'证据缺口分析'),
    h('p',null,'按所选材料逐页核对，不调用模型。关键词、日期和金额只提供线索，材料数量不代表证明责任已满足。'),
    h('fieldset',{disabled:busy},h('legend',null,'核对范围'),
      row(button('全选材料',()=>{reset();pick([...names.keys()])}),button('清空选择',()=>{reset();pick([])})),
      files.map(f=>h('label',{key:f.fid,style:{display:'block'}},
        h('input',{type:'checkbox',checked:fids.includes(f.fid),onChange:e=>{reset();pick(e.target.checked?[...fids,f.fid]:fids.filter(x=>x!==f.fid))}}),f.name+(f.hasText?'':' · 待读页'))),
      row('模板',select(template,Object.keys(templates),v=>{reset();setTemplate(v);edit(checks(v))}),'时距大于',
        h('input',{type:'number',min:1,max:36500,value:days,style:{width:80},onChange:e=>{reset();setDays(e.target.value)}}),'天提示'),
      checklist.map((c,i)=>h('div',{key:i},row(
        h('input',{type:'checkbox','aria-label':'启用 '+c.label,checked:c.enabled,onChange:e=>change(i,{enabled:e.target.checked})}),
        h('input',{value:c.label,'aria-label':'核对项 '+(i+1),onChange:e=>change(i,{label:e.target.value})}),
        select(c.status,['','缺材料','未收件','未核验','证明目的未覆盖','已核对'],status=>change(i,{status}))))),
      button('添加核对项',()=>{reset();edit([...checklist,{enabled:true,label:'',status:''}])}),
      row(button('全页分析',()=>analyze(false),!fids.length),button('分批分析',()=>analyze(true),!fids.length),'每批最多 2,000 页，合并后统一计算')),
    h('div',{role:'status'},busy?'正在核对… ':'',progress,' ',notice),
    preview&&view(preview),
    row(h('strong',null,'本案已存候选'),button('刷新候选',()=>execute(refresh),busy)),
    runs.map(view))
}

function Disposition({c,busy,send}){
  const [kind,pick]=useState('律师判断'),[note,write]=useState(''),[status,set]=useState(c.status)
  return h('div',null,
    h('p',null,'处置 · '+c.status),
    c.history.map((event,i)=>event.kind&&h('p',{key:i},event.kind+' · '+event.status+' · '+event.note)),
    row(select(kind,['回答','法院认定','律师判断'],pick),select(status,['待复核','待补证','已核销','不适用'],set)),
    h('textarea',{value:note,placeholder:'填写出处与核对意见，不自动确认事实',onChange:e=>write(e.target.value)}),
    row(button('记录处置',()=>send({action:'dispose',kind,note,status}),busy||!note.trim()),
      c.taskId?'同案待办 · '+c.taskId:button(c.nodeId?'重试关联待办':'建立本案补证节点与待办',()=>send({action:'task',confirm:true}),busy)))
}
