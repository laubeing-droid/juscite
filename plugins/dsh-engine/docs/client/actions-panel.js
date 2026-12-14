const React = require('react')
const { createElement:h, useState, useRef, useEffect } = React
const status = {skipped:'重复已跳过',queued:'排队中',running:'运行中',cancelling:'正在中断',cancelled:'已取消',completed:'已完成',
  failed:'失败',partial:'部分完成',awaiting_import:'等待导入',withdrawn:'已撤回'}
const events = {manual:'仅手动',document_imported:'文档入库',document_saved:'文档保存',thread_message:'已绑定会话的新帖和消息'}
const initial = {name:'',event:'manual',task:'agent',instructions:'',roles:'文书助理',enabled:false,tool:false}
const format = value => JSON.stringify(value,null,2)
export function ActionsPanel({api,libraryId,documents,refresh,open}) {
  const [data,setData] = useState({actions:[],batches:[],analyses:[]})
  const [form,setForm] = useState(initial)
  const [selected,setSelected] = useState([])
  const [notice,setNotice] = useState('')
  const [busy,setBusy] = useState(false)
  const [inspected,setInspected] = useState(null)
  const [exchange,setExchange] = useState('')
  const [preview,setPreview] = useState(null)
  const [analyzer,setAnalyzer] = useState({name:'',toolId:'',labels:'风险',description:''})
  const [expanded,setExpanded] = useState(false)
  const [all,setAll] = useState(false)
  const [pi,setPi] = useState(false)
  const [external,setExternal] = useState(false)
  const alive = useRef(false)
  const query = (path,input={})=>api(path,{...input,libraryId})
  const reload = async()=>{
    const next = await query('actions/state')
    if (alive.current) setData(next)
  }
  useEffect(()=>{ alive.current=true; return ()=>{alive.current=false} },[])
  useEffect(()=>{
    if (!expanded || busy) return
    let active = true
    const poll = ()=>query('actions/state').then(result=>{
      if (active) setData(result)
    }).catch(error=>{if(active){setData({actions:[],batches:[],analyses:[]});setNotice(error.message)}})
    poll()
    const timer = setInterval(poll,4000)
    return ()=>{active=false;clearInterval(timer)}
  },[expanded,busy])
  const run = async fn=>{
    setBusy(true);setNotice('')
    try {
      await fn()
      if (!alive.current) return
      await reload()
      await refresh()
    } catch(error) { if(alive.current) setNotice(error.message) }
    finally { if(alive.current) setBusy(false) }
  }
  const button = (title,fn,disabled=false)=>h('button',{type:'button',disabled:busy||disabled,onClick:()=>run(fn)},title)
  const field = (label,key,source=form,write=setForm,large=false)=>h('label',{style:{display:'block'}},label,
    h(large?'textarea':'input',{value:source[key]||'',onChange:e=>write({...source,[key]:e.target.value})}))
  const check = (label,value,change)=>h('label',{style:{display:'block'}},
    h('input',{type:'checkbox',checked:value,onChange:e=>change(e.target.checked)}),label)
  const choose = (title,key,choices)=>h('label',null,title,h('select',{value:form[key]||'',onChange:e=>setForm({...form,[key]:e.target.value})},
    Object.entries(choices).map(([value,label])=>h('option',{value,key:value},label))))
  const input = {documentIds:selected,wholeLibrary:all}
  const inspect = async(documentId,revision,page)=>{
    const row = await query('actions/read',{documentId,revision})
    setInspected({...row,page,documentId})
  }
  const register = async()=>{
    const labels = analyzer.labels.split(/[,，]/).map(label=>({id:label.trim(),text:label.trim()}))
    await query('analyzer/register',{...analyzer,labels})
  }
  const configure = async()=>{
    const roles = form.roles.split(/[,，]/).map(r=>r.trim())
    await query('actions/define',{...input,...form,roles,confirmAutomatic:form.enabled,
      toolScope:form.tool?['evidence_list']:[],confirmPi:pi})
    setForm(initial)
  }
  const actions = data.actions.filter(a=>a.kind==='action')
  const analyzers = data.actions.filter(a=>a.kind==='analyzer')
  const readout = obj=>h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:260,overflow:'auto'}},format(obj))
  return h('details',{'data-document-actions':'1',onToggle:e=>{if(e.target===e.currentTarget)setExpanded(e.target.open)}},
    h('summary',null,'文书动作与分析'),
    h('p',null,libraryId?'当前案卷 '+libraryId:'仅本机未归案库',' · 应用关闭时暂停。异常中断的模型回合请先核对再重试。'),
    notice && h('p',{role:'alert'},notice),
    button('刷新任务',reload),button('检查绑定消息并恢复排队项',()=>query('actions/resume')),
    h('fieldset',null,h('legend',null,'选定文书'),
      documents.filter(d=>d.case_id===libraryId).map(d=>h('div',{key:d.id},
        check(d.title+' · V'+d.revision,selected.includes(d.id),on=>setSelected(on?[...selected,d.id]:selected.filter(id=>id!==d.id))))),
      check('整库处理（含未列出项）',all,setAll)),
    check('同意将本次材料交给当前 Pi 模型；自动规则持续生效至关闭',pi,setPi),
    h('fieldset',null,h('legend',null,form.id?'编辑动作 V'+form.version:'新动作'),
      field('动作名称','name'),choose('任务','task',{agent:'会话外任务',extract:'判决书要素抽取',analysis:'人工交换分析'}),
      choose('触发条件','event',events),
      form.event==='thread_message' && field('同案会话 ID','threadId'),
      form.event!=='manual' && check('明确启用此库自动触发（单机）',form.enabled,v=>setForm({...form,enabled:v})),
      form.task==='agent' && h(React.Fragment,null,field('指令','instructions',form,setForm,true),
        field('角色（逗号分隔）','roles'),check('仅允许文书证据清单工具；不勾选时无工具',form.tool,v=>setForm({...form,tool:v}))),
      form.task==='analysis' && choose('分析器','analyzerId',{'':'请选择',...Object.fromEntries(analyzers.filter(a=>!a.toolId).map(a=>[a.id,a.name]))}),
      button('保存动作',configure),button('重置',()=>setForm(initial))),
    actions.map(a=>h('article',{key:a.id,className:'jd-change'},
      h('strong',null,a.name+' · V'+a.version+' · '+events[a.event]+(a.enabled?' · 已启用':' · 不自动触发')),
      button('编辑',()=>{setForm({...a,roles:a.roles?.join('，')||'文书助理',tool:!!a.toolScope?.length,analyzerId:a.analyzer?.id})
        if(a.documentIds){setAll(false);setSelected(a.documentIds)}}),
      button('复制模板',()=>query('actions/define',{cloneId:a.id,name:a.name+' 副本'})),
      button('执行所选',()=>query('actions/run',{...input,actionId:a.id,version:a.version,eventId:crypto.randomUUID(),confirmPi:pi}),!all&&!selected.length))),
    data.batches.map(b=>h('details',{key:b.id},h('summary',null,b.action.name+' V'+b.action.version+' · '+status[b.status]+' · '+b.createdAt),
      b.items.map(i=>h('article',{key:i.id,className:'jd-change'},
        h('strong',null,i.role+' · '+status[i.status]),
        button('来源 V'+i.sourceRevision,()=>inspect(i.documentId,i.sourceRevision)),
        ['queued','running'].includes(i.status) && button('取消此项',()=>query('actions/cancel',{batchId:b.id,itemId:i.id})),
        ['partial','failed'].includes(i.status) && button('重试此版本',()=>query('actions/retry',{batchId:b.id,itemId:i.id,confirmPi:pi})),
        i.attempts.map(a=>h('details',{key:a.runId},h('summary',null,'第 '+a.number+' 次 · '+(a.error||status[a.status]||'执行中')),
          a.reportDocId && button('打开结果稿 V'+a.reportRevision,()=>inspect(a.reportDocId,a.reportRevision)),readout(a))))))),
    h('fieldset',null,h('legend',null,'登记分析器（无公网回调）'),
      field('分析器名称','name',analyzer,setAnalyzer),field('说明','description',analyzer,setAnalyzer),
      field('文本标签（逗号分隔）','labels',analyzer,setAnalyzer),
      field('已登记 MCP toolId，留空人工交换','toolId',analyzer,setAnalyzer),
      button('登记分析器',register),check('同意向所选 MCP 工具发送本批文书全文',external,setExternal)),
    analyzers.map(a=>h('article',{key:a.id},a.name+' · '+(a.toolId||'人工交换')+' '+a.description,
      button('分析所选',async()=>{
        const result=await query('analyzer/run',{...input,analyzerId:a.id,version:a.version,confirmExternal:external})
        setExternal(false);setPreview(result.rows?result:null)
      },!all&&!selected.length))),
    h('label',null,'交换 JSON（返回 annotations 数组，每行含 documentId、revision、labelId、page、text）',
      h('textarea',{value:exchange,onChange:e=>{setExchange(e.target.value);setPreview(null)}})),
    data.analyses.map(a=>h('article',{key:a.analysisId,className:'jd-change'},
      h('strong',null,a.name+' · '+status[a.status]+' · '+a.analysisId),
      button('导出交换 JSON',async()=>setExchange(format(await query('analyzer/export',{analysisId:a.analysisId})))),
      !['cancelled','withdrawn'].includes(a.status) && h(React.Fragment,null,
        button('预览返回',async()=>setPreview(await query('analyzer/preview',{analysisId:a.analysisId,result:JSON.parse(exchange)}))),
        button('取消或撤回分析',async()=>{await query('analyzer/cancel',{analysisId:a.analysisId});setPreview(null)})),
      a.errors.length>0 && readout(a.errors),
      preview?.analysisId===a.analysisId && h(React.Fragment,null,readout(preview.rows),
        button('确认导入有效行',async()=>{await query('analyzer/confirm',{analysisId:a.analysisId,previewId:preview.previewId});setPreview(null)})),
      a.annotations.map(row=>h('div',{key:row.id},button(row.payload.label.text+' · 第 '+row.page+' 页',()=>inspect(row.document_id,row.revision,row.page)),row.payload.text)))),
    inspected && h('article',{className:'jd-change'},h('strong',null,inspected.title+' · V'+inspected.revision),
      button('关闭查看',()=>setInspected(null)),
      documents.find(d=>d.id===inspected.documentId && d.source_mode!=='text_only') &&
        button('打开原稿',()=>open(inspected.documentId,false,inspected.revision)),
      readout(inspected.page?inspected.content.split('\f')[inspected.page-1]:inspected.content)))
}
